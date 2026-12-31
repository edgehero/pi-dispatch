/**
 * The Azure DevOps half of the per-job forge dependency: the same four methods every host exposes, against
 * `dev.azure.com/{org}/{project}/_apis`.
 *
 * BRANCH PROTECTION IS THE HARD PART, and it is hard in a way neither other forge prepared us for. Azure
 * has no "protected" flag. It has POLICIES, and "is this branch protected" is a question you answer by
 * evaluating a list:
 *
 *   - a policy counts only when `isEnabled` AND `isBlocking`. A policy that is enabled but advisory does
 *     not stop a push, so reading `isEnabled` alone would report a branch protected that is not;
 *   - each policy carries a `settings.scope[]` of `{ refName, matchKind, repositoryId }`, and `matchKind`
 *     is `Exact` or `Prefix`. A Prefix policy on `refs/heads/releases/` protects `refs/heads/releases/1.0`
 *     WITHOUT naming it -- so comparing refName for equality reports that branch unprotected, which is the
 *     same class of fail-open as carrying GitHub's 404 rule to Forgejo, arrived at from a different
 *     direction;
 *   - a scope entry with `repositoryId: null` applies to EVERY repository in the project, which is how most
 *     organisations write a default-branch policy. Requiring a repository match would miss all of them.
 *
 * A non-2xx is retryable, never `false`. And note the token dependency: this endpoint needs `vso.code` to
 * read. A token that cannot read policies returns 401/403, which must NOT collapse into "unprotected" --
 * that would turn a permissions mistake into a silently disarmed backstop.
 */

import { configError } from "./config.mjs";
import { commentOf, FORGE_COMMENTS_MAX, forgeTimeOf } from "./forge-comments.mjs";
import { PARKED_LABEL } from "./parked.mjs";
import { ForgeRetry } from "./processor.mjs";
import { commentIdOf, isStatusCommentId } from "./status-comment.mjs";
import { fetchFailureReason } from "./gitlab-identity.mjs";
import { isDeterminateFetchFailure } from "./transient.mjs";

const API_VERSION = "7.1";
/** The work item comments API, which Azure DevOps still marks preview at 7.1 (issue #1263). */
const COMMENTS_API_VERSION = "7.1-preview.4";

/** Build the host surface. `orgUrl` is `https://dev.azure.com/<org>`. */
export function makeAzureHost({ orgUrl, fetchFn = fetch, log = () => {} } = {}) {
	const root = String(orgUrl ?? "").replace(/\/+$/, "");

	function authHeader(token) {
		// Azure authenticates a PAT as HTTP Basic with an empty username.
		return `Basic ${Buffer.from(`:${token}`, "utf8").toString("base64")}`;
	}

	async function get(path, token) {
		const url = `${root}${path}`;
		let res;
		try {
			res = await fetchFn(url, { headers: { Authorization: authHeader(token), accept: "application/json" }, redirect: "error" });
		} catch (err) {
			// The one condition where the identity modules and this one now agree, because the issue's
			// acceptance asks for exactly that (#316): a TLS trust failure, a protocol mismatch and a URL
			// that always redirects are the operator's, and retrying them twice before failing tells
			// nobody anything. Everything else here stays unconditionally retryable, which is right for a
			// per-job call behind the queue: a wrong retry costs one more attempt, a wrong refusal costs
			// the delivery and posts publicly that the deployment is misconfigured.
			if (isDeterminateFetchFailure(err)) {
				throw configError(`azure-host: GET ${path} failed (${fetchFailureReason(err)})`);
			}
			throw new ForgeRetry(`azure-host: GET ${path} failed (${fetchFailureReason(err)})`);
		}
		if (!res.ok) {
			// Status only, never the body: an Azure error body can echo the request, and the request carried
			// the token. The status rides the error too, for a caller that tells a gone item from a blip.
			throw Object.assign(new ForgeRetry(`azure-host: GET ${path} returned ${res.status}`), { status: res.status });
		}
		try {
			return await res.json();
		} catch (err) {
			throw new ForgeRetry(`azure-host: GET ${path} returned unparseable JSON (${err?.message ?? "unknown"})`);
		}
	}

	/** The `{ project, repository, repositoryId }` a job names, refusing rather than guessing. */
	function scopeOf(ref) {
		const azure = typeof ref === "object" && ref !== null ? ref.azure : null;
		const project = azure?.project;
		const repository = azure?.repository;
		if (typeof project !== "string" || project === "" || typeof repository !== "string" || repository === "") {
			throw configError(`azure-host: job carries no azure project/repository scope: ${JSON.stringify(ref?.repo ?? ref)}`);
		}
		return { project, repository, repositoryId: azure?.repositoryId ?? null };
	}

	/** The repository record, by id when the delivery carried one and by name when it did not. */
	async function repoOf(ref, token) {
		const { project, repository, repositoryId } = scopeOf(ref);
		const key = repositoryId ?? repository;
		return await get(`/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(key)}?api-version=${API_VERSION}`, token);
	}

	/**
	 * Resolve the default branch and its tip SHA with FRESH API calls only -- never a webhook field.
	 * Azure reports the default branch fully qualified (`refs/heads/main`); the rest of this codebase does
	 * not, so it is stripped here and re-qualified where the API needs it.
	 */
	async function resolveDefaultBranchSha(ref, token) {
		const { project } = scopeOf(ref);
		const repo = await repoOf(ref, token);
		const branch = stripRefsHeads(repo?.defaultBranch);
		if (typeof branch !== "string" || branch === "") {
			throw new ForgeRetry("azure-host: repository reported no defaultBranch");
		}
		const id = repo?.id;
		if (typeof id !== "string" || id === "") {
			throw new ForgeRetry("azure-host: repository reported no id");
		}
		const stats = await get(
			`/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(id)}/stats/branches?name=${encodeURIComponent(branch)}&api-version=${API_VERSION}`,
			token,
		);
		const sha = stats?.commit?.commitId;
		if (typeof sha !== "string" || sha === "") {
			throw new ForgeRetry(`azure-host: branch ${branch} reported no commit id`);
		}
		return { branch, sha };
	}

	/** Whether any enabled, BLOCKING policy covers the default branch. See the module header. */
	async function isDefaultBranchProtected(ref, token) {
		const { project } = scopeOf(ref);
		const repo = await repoOf(ref, token);
		const branch = stripRefsHeads(repo?.defaultBranch);
		if (typeof branch !== "string" || branch === "") return false;
		const repositoryId = repo?.id ?? null;
		// The `git` variant, not `/_apis/policy/configurations`: Microsoft's own reference says the plain
		// one's `scope` parameter is legacy and "does not support hierarchical nesting", which is exactly the
		// nesting a Prefix rule relies on.
		const body = await get(
			`/${encodeURIComponent(project)}/_apis/git/policy/configurations?repositoryId=${encodeURIComponent(repositoryId ?? "")}&refName=${encodeURIComponent(qualify(branch))}&api-version=${API_VERSION}`,
			token,
		);
		const policies = body?.value;
		if (!Array.isArray(policies)) {
			throw new ForgeRetry("azure-host: policy configurations returned no array");
		}
		return policies.some((p) => policyProtects(p, branch, repositoryId));
	}

	/**
	 * Post `text` as a comment on `target`. Content-agnostic: passed through verbatim.
	 *
	 * The two target types use DIFFERENT APIs and different body shapes, and neither resembles the other
	 * three forges' single `POST .../comments`:
	 *   - a pull request comment is a THREAD (`POST .../pullRequests/{id}/threads`), because Azure has no
	 *     bare comment on a pull request -- every comment lives in one;
	 *   - a work item comment is `POST .../wit/workItems/{id}/comments`, on a PREVIEW api-version. That is
	 *     pinned deliberately: a preview API can change, and discovering it changed through a broken status
	 *     comment beats discovering it through a silently unpinned one.
	 */
	async function postStatusComment(ref, target, text, token) {
		const { project } = scopeOf(ref);
		const isPr = target?.type === "pull_request";
		let path;
		let body;
		if (isPr) {
			const repo = await repoOf(ref, token);
			path = `/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repo?.id)}/pullRequests/${encodeURIComponent(target?.number)}/threads?api-version=${API_VERSION}`;
			// commentType 1 is "text"; status 1 is "active". A thread carrying one comment is Azure's
			// equivalent of the single comment every other forge posts.
			body = { comments: [{ parentCommentId: 0, content: text, commentType: 1 }], status: 1 };
		} else {
			path = `/${encodeURIComponent(project)}/_apis/wit/workItems/${encodeURIComponent(target?.number)}/comments?api-version=7.1-preview.4`;
			body = { text };
		}
		let res;
		try {
			res = await fetchFn(`${root}${path}`, {
				method: "POST",
				headers: { Authorization: authHeader(token), "content-type": "application/json" },
				body: JSON.stringify(body),
				redirect: "error",
			});
		} catch (err) {
			// The one condition where the identity modules and this one now agree, because the issue's
			// acceptance asks for exactly that (#316): a TLS trust failure, a protocol mismatch and a URL
			// that always redirects are the operator's, and retrying them twice before failing tells
			// nobody anything. Everything else here stays unconditionally retryable, which is right for a
			// per-job call behind the queue: a wrong retry costs one more attempt, a wrong refusal costs
			// the delivery and posts publicly that the deployment is misconfigured.
			if (isDeterminateFetchFailure(err)) {
				throw configError(`azure-host: POST ${path} failed (${fetchFailureReason(err)})`);
			}
			throw new ForgeRetry(`azure-host: POST ${path} failed (${fetchFailureReason(err)})`);
		}
		if (!res.ok) {
			throw Object.assign(new ForgeRetry(`azure-host: POST ${path} returned ${res.status}`), { status: res.status });
		}
		// The created comment's id, for the status commenter (issue #644), in the form `editStatusComment` routes on:
		// `<threadId>:<commentId>` for a pull request thread (the create answers the thread, its comments inside) and
		// `wi:<commentId>` for a work item comment. Read after the 2xx and never thrown on: the comment exists, and a
		// retry would post a second one.
		const created = await res.json().catch(() => null);
		if (isPr) {
			const threadId = commentIdOf(created?.id);
			const commentId = commentIdOf(Array.isArray(created?.comments) ? created.comments[0]?.id : null);
			return { id: threadId && commentId ? `${threadId}:${commentId}` : null };
		}
		const commentId = commentIdOf(created?.id);
		return { id: commentId ? `wi:${commentId}` : null };
	}

	/**
	 * Replace the text of the status comment `id` this host posted (issue #644, status-comment.mjs). The id says which
	 * API it lives in, in the form `postStatusComment` returns:
	 *   - `<threadId>:<commentId>`: a pull request thread comment, `PATCH .../pullRequests/{pr}/threads/{t}/comments/{c}`
	 *     with `{ content }`;
	 *   - `wi:<commentId>`: a work item comment, `PATCH .../wit/workItems/{w}/comments/{c}` with `{ text }`, on the same
	 *     pinned preview api-version the post uses.
	 * An id whose form disagrees with `target.type` is refused rather than sent: the pull request or work item number
	 * comes from the target, and the wrong pairing would address a different object. The id is checked against
	 * `STATUS_COMMENT_ID_RE` before it reaches a URL. An HTTP failure throws InfraRetry with `status` set, so the
	 * caller can tell a 403/404/429 (stop editing) from a blip.
	 */
	async function editStatusComment(ref, target, id, text, token) {
		const { project } = scopeOf(ref);
		const isPr = target?.type === "pull_request";
		const thread = isStatusCommentId(id) ? /^([0-9]+):([0-9]+)$/.exec(id) : null;
		const workItem = isStatusCommentId(id) ? /^wi:([0-9]+)$/.exec(id) : null;
		if (isPr ? !thread : !workItem) {
			throw configError(`azure-host: malformed status comment id for a ${isPr ? "pull request" : "work item"}: ${JSON.stringify(id)}`);
		}
		let path;
		let body;
		if (isPr) {
			const repo = await repoOf(ref, token);
			path = `/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repo?.id)}/pullRequests/${encodeURIComponent(target?.number)}/threads/${thread[1]}/comments/${thread[2]}?api-version=${API_VERSION}`;
			body = { content: text };
		} else {
			path = `/${encodeURIComponent(project)}/_apis/wit/workItems/${encodeURIComponent(target?.number)}/comments/${workItem[1]}?api-version=7.1-preview.4`;
			body = { text };
		}
		let res;
		try {
			res = await fetchFn(`${root}${path}`, {
				method: "PATCH",
				headers: { Authorization: authHeader(token), "content-type": "application/json" },
				body: JSON.stringify(body),
				redirect: "error",
			});
		} catch (err) {
			if (isDeterminateFetchFailure(err)) {
				throw configError(`azure-host: PATCH ${path} failed (${fetchFailureReason(err)})`);
			}
			throw new ForgeRetry(`azure-host: PATCH ${path} failed (${fetchFailureReason(err)})`);
		}
		if (!res.ok) {
			throw Object.assign(new ForgeRetry(`azure-host: PATCH ${path} returned ${res.status}`), { status: res.status });
		}
	}

	/**
	 * The source branch of a pull request, and whether it lives in this repository.
	 *
	 * Azure's fork test is repository-ID equality -- `forkSource` is present only on a fork, and the PR's
	 * own `repository.id` names where the source branch lives. The gate is answered HERE, in the forge's own
	 * terms, and reported back as the job's own repo label so `session-key.mjs` stays forge-blind.
	 */
	async function resolvePullRequestHead(job, token) {
		const { project } = scopeOf(job);
		const repo = await repoOf(job, token);
		const pr = await get(
			`/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repo?.id)}/pullrequests/${encodeURIComponent(job?.target?.number)}?api-version=${API_VERSION}`,
			token,
		);
		const sameRepo = pr?.forkSource == null && (pr?.repository?.id == null || pr.repository.id === repo?.id);
		return { headRef: stripRefsHeads(pr?.sourceRefName), headRepo: sameRepo ? job?.repo : null };
	}

	/**
	 * Add or remove the parked marker on a work item, as a TAG (issue #625, parked.mjs): Azure work items have
	 * tags, not labels, and the receiver reads `System.Tags` into the same `[{ name }]` shape. A tags field is written
	 * whole, so this reads it, edits the one tag and writes the result; Azure creates a tag the project lacks. The caller treats any throw as fail-open:
	 * the session store's sidecar, not this label, decides whether a reply resumes anything.
	 *
	 * Issue #1508 (the working marker writes the same field, so two writers may now race on one work item): the write first
	 * tests the revision it read (`{ op: "test", path: "/rev" }`), so a tag another writer added in between is never
	 * written over; a refused test (412, Azure's documented answer to a failed test operation, unmeasured here: there is no
	 * live organisation in the tests) reads the work item once more and writes again. A tag set that already says what is
	 * asked is not written at all, so a removal where there is no tag leaves no revision behind.
	 */
	async function setParkedLabel(ref, target, on, token, label = PARKED_LABEL) {
		const { project } = scopeOf(ref);
		const path = `/${encodeURIComponent(project)}/_apis/wit/workitems/${encodeURIComponent(target?.number)}`;
		for (let attempt = 0; attempt < 2; attempt++) {
			const item = await get(`${path}?fields=System.Tags&api-version=${API_VERSION}`, token);
			const current = String(item?.fields?.["System.Tags"] ?? "").split(";").map((tag) => tag.trim()).filter((tag) => tag !== "");
			// Azure keeps a tag's spelling project-wide and matches tags without regard to case, so `PI-Working` is this tag.
			const same = (tag) => tag.toLowerCase() === label.toLowerCase();
			if (current.some(same) === on) return;
			const tags = current.filter((tag) => !same(tag));
			const value = (on ? [...tags, label] : tags).join("; ");
			// An answer without a revision cannot be tested against: written as before, and said (`azure_tags_unversioned`).
			const versioned = Number.isSafeInteger(item?.rev);
			if (!versioned) log("azure_tags_unversioned", { workItem: Number.isSafeInteger(target?.number) ? target.number : null });
			const ops = [...(versioned ? [{ op: "test", path: "/rev", value: item.rev }] : []), { op: "add", path: "/fields/System.Tags", value }];
			let res;
			try {
				res = await fetchFn(`${root}${path}?api-version=${API_VERSION}`, {
					method: "PATCH",
					headers: { Authorization: authHeader(token), "content-type": "application/json-patch+json" },
					body: JSON.stringify(ops),
					redirect: "error",
				});
			} catch (err) {
				throw new ForgeRetry(`azure-host: PATCH ${path} failed (${fetchFailureReason(err)})`);
			}
			if (res.status === 412 && attempt === 0) continue;
			if (!res.ok) throw new ForgeRetry(`azure-host: PATCH ${path} returned ${res.status}`);
			return;
		}
	}

	/**
	 * The item as it is NOW (issue #1126): its tags, title and description, from ONE fresh API call, for a dated request
	 * held to its date. A work item's tags are `System.Tags` (split as the receiver splits them); a pull request carries no
	 * tags here (the receiver reads none), so it answers its title and description with no labels. Throws on any failure,
	 * with the forge's `status` when it answered: a 404 tells the gate the item is gone. Never logs the body or the title.
	 */
	async function readItem(ref, target, token) {
		const { project } = scopeOf(ref);
		if (target?.type === "pull_request") {
			const repo = await repoOf(ref, token);
			const pr = await get(`/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repo?.id)}/pullrequests/${encodeURIComponent(target?.number)}?api-version=${API_VERSION}`, token);
			// Issue #917: a pull request's state for the question sweep, `completed` merged and `abandoned` closed.
			const state = pr?.status === "completed" ? "merged" : pr?.status === "abandoned" ? "closed" : "open";
			// Issue #1309: `closedDate` is when it was completed or abandoned alike.
			return { labels: [], title: typeof pr?.title === "string" ? pr.title : "", body: typeof pr?.description === "string" ? pr.description : "", state, closedAt: state === "open" ? null : forgeTimeOf(pr?.closedDate) };
		}
		// Issue #917: a work item's state is not read (`state: null`): its closed states are a process template's own
		// words, which this host does not know, so the question sweep leaves a work item's questions to expiry (an OQ).
		const item = await get(`/${encodeURIComponent(project)}/_apis/wit/workitems/${encodeURIComponent(target?.number)}?fields=System.Tags,System.Title,System.Description&api-version=${API_VERSION}`, token);
		const fields = item?.fields ?? {};
		const labels = String(fields["System.Tags"] ?? "").split(";").map((tag) => tag.trim()).filter((tag) => tag !== "");
		return { labels, title: typeof fields["System.Title"] === "string" ? fields["System.Title"] : "", body: typeof fields["System.Description"] === "string" ? fields["System.Description"] : "", state: null, closedAt: null };
	}

	/**
	 * Issue #1263: `{ comments, older }`, the item's newest comments (`FORGE_COMMENTS_MAX`, 20), oldest first, each
	 * `{ author, at, body }` with the author's display name, and how many older ones are left out, for a resident its worker reads an item for (resident-forge-read.mjs). A work item's
	 * comments come newest first in one page (`$top`, `order=desc`, the comments API's `7.1-preview.4`), deleted ones left
	 * out, their text HTML as `readItem`'s description is. A pull request's come from its threads, one answer with every
	 * thread: each thread's comments that people wrote (`commentType` `text`), none deleted, newest 20 by when each was
	 * published. Throws as `readItem` does.
	 */
	async function readComments(ref, target, token) {
		const { project } = scopeOf(ref);
		if (target?.type === "pull_request") {
			const repo = await repoOf(ref, token);
			const answer = await get(`/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repo?.id)}/pullRequests/${encodeURIComponent(target?.number)}/threads?api-version=${API_VERSION}`, token);
			if (!Array.isArray(answer?.value)) throw new ForgeRetry("azure-host: a pull request's threads came back without a list");
			const all = answer.value.filter((t) => t?.isDeleted !== true).flatMap((t) => (Array.isArray(t?.comments) ? t.comments : [])).filter((c) => c?.commentType === "text" && c?.isDeleted !== true);
			const when = (c) => (typeof c?.publishedDate === "string" ? Date.parse(c.publishedDate) : NaN);
			all.sort((a, b) => (Number.isFinite(when(a)) ? when(a) : 0) - (Number.isFinite(when(b)) ? when(b) : 0));
			const kept = all.slice(-FORGE_COMMENTS_MAX);
			return { comments: kept.map((c) => commentOf(c?.author?.displayName, c?.publishedDate, c?.content, { by: c?.author?.id, editedAt: c?.lastContentUpdatedDate ?? c?.lastUpdatedDate })), older: all.length - kept.length };
		}
		const answer = await get(`/${encodeURIComponent(project)}/_apis/wit/workItems/${encodeURIComponent(target?.number)}/comments?$top=${FORGE_COMMENTS_MAX}&order=desc&api-version=${COMMENTS_API_VERSION}`, token);
		if (!Array.isArray(answer?.comments)) throw new ForgeRetry("azure-host: a work item's comments came back without a list");
		// Sorted here too, newest first, so the answer's own order is never what picks the 20.
		const when = (c) => (typeof c?.createdDate === "string" && Number.isFinite(Date.parse(c.createdDate)) ? Date.parse(c.createdDate) : 0);
		const live = answer.comments.filter((c) => c?.isDeleted !== true).sort((a, b) => when(b) - when(a));
		const kept = live.slice(0, FORGE_COMMENTS_MAX);
		// Older ones left out: those on this page past the 20, and those its `totalCount` says the page did not hold; where
		// it says no count and hands a continuation, some were left out and it did not say how many.
		const beyond = Number.isSafeInteger(answer.totalCount) ? Math.max(0, answer.totalCount - answer.comments.length) : typeof answer.continuationToken === "string" && answer.continuationToken !== "" ? null : 0;
		return { comments: kept.map((c) => commentOf(c?.createdBy?.displayName, c?.createdDate, c?.text, { by: c?.createdBy?.id, editedAt: c?.modifiedDate })).reverse(), older: beyond === null ? null : beyond + (live.length - kept.length) };
	}

	return { resolveDefaultBranchSha, isDefaultBranchProtected, postStatusComment, editStatusComment, resolvePullRequestHead, setParkedLabel, readItem, readComments };
}

/**
 * Whether one policy configuration protects `branch`.
 *
 * Every clause here is load-bearing; see the module header for what each one being wrong would cost.
 */
export function policyProtects(policy, branch, repositoryId) {
	if (policy?.isEnabled !== true || policy?.isBlocking !== true) return false;
	const scopes = policy?.settings?.scope;
	if (!Array.isArray(scopes)) return false;
	const target = qualify(branch);
	return scopes.some((scope) => {
		// `repositoryId: null` means "every repository in the project" -- how most default-branch policies
		// are written. Requiring a match would miss all of them.
		if (scope?.repositoryId != null && repositoryId != null && scope.repositoryId !== repositoryId) return false;
		const refName = scope?.refName;
		if (typeof refName !== "string" || refName === "") return false;
		const kind = String(scope?.matchKind ?? "Exact").toLowerCase();
		if (kind === "prefix") return target.startsWith(refName);
		return target === refName;
	});
}

/** `main` -> `refs/heads/main`, idempotently. Azure's policy scopes are always fully qualified. */
function qualify(branch) {
	return String(branch).startsWith("refs/") ? String(branch) : `refs/heads/${branch}`;
}

/** `refs/heads/main` -> `main`. Azure qualifies its refs; the rest of this codebase does not. */
export function stripRefsHeads(ref) {
	return typeof ref === "string" ? ref.replace(/^refs\/heads\//, "") : undefined;
}

/**
 * The TOKENLESS HTTPS clone URL for an Azure repository: `<org>/<project>/_git/<repo>`.
 *
 * No credential appears here, by construction. The token reaches git only through the GIT_ASKPASS helper.
 */
export function azureRemoteUrl(orgUrl, job) {
	const root = String(orgUrl ?? "").replace(/\/+$/, "");
	if (root === "") {
		throw configError("azure-host: cannot build a clone URL without AZURE_ORG_URL");
	}
	const project = job?.azure?.project;
	const repository = job?.azure?.repository;
	if (typeof project !== "string" || project === "" || typeof repository !== "string" || repository === "") {
		throw configError(`azure-host: cannot build a clone URL for a job with no azure scope: ${JSON.stringify(job?.repo)}`);
	}
	return `${root}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repository)}`;
}
