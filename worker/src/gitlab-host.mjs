/**
 * Host-side GitLab reads and writes the worker performs AROUND a job -- the counterpart of
 * github-host.mjs, returning the identical three methods so the processor never learns which forge it is
 * talking to: resolve the default-branch tip, decide whether that branch is protected, and post an outcome
 * note back to the triggering issue or merge request.
 *
 * KEYED ON THE NUMERIC PROJECT ID, never on the path. A GitLab project is `group/subgroup/project` with no
 * fixed segment count, so github-host's `owner/name` split does not merely fail on one -- it SUCCEEDS
 * wrongly, since both halves come back non-empty and the project silently becomes its own parent group.
 * The id is in every webhook payload and rides the job, so the grammar never has to be parsed at all.
 *
 * REQ-BRANCH-PROTECTION-PRECONDITION / CONST-MERGE-NEVER-AUTOMATIC: `isDefaultBranchProtected` is the free
 * gate the processor consults before spending. GitHub answers it from the branch object and its active rules
 * (since issue #876; before that, a 404 from its protection endpoint meant "unprotected"), and
 * issue #61 documents what happens when one forge's answer is carried across a forge boundary -- every
 * branch reports unprotected and the never-merge backstop is silently disarmed. So this reads GitLab's
 * protected-branches LIST, which answers 200 with an array, and treats every non-200 as retryable. There is no code path that turns an error into
 * `false`.
 *
 * CONST-TOKEN-SCOPED-PER-JOB: the token is passed to every method and used for that request only; no
 * client is cached, so one job's credential never bleeds into another's request.
 *
 * `fetchFn` is injected so the module is testable offline. This module calls NO merge API of any kind.
 */

import { configError } from "./config.mjs";
import { commentOf, FORGE_COMMENT_PAGES_MAX, FORGE_COMMENTS_MAX, forgeTimeOf } from "./forge-comments.mjs";
import { PARKED_LABEL } from "./parked.mjs";
import { ForgeRetry } from "./processor.mjs";
import { commentIdOf, isStatusCommentId } from "./status-comment.mjs";
import { fetchFailureReason } from "./gitlab-identity.mjs";
import { isDeterminateFetchFailure } from "./transient.mjs";

const API_PREFIX = "/api/v4";

/** Build the host surface. Returns `{ resolveDefaultBranchSha, isDefaultBranchProtected, postStatusComment }`. */
export function makeGitLabHost({ apiUrl = "https://gitlab.com", fetchFn = fetch } = {}) {
	const root = `${String(apiUrl).replace(/\/+$/, "")}${API_PREFIX}`;

	/**
	 * GET a JSON body, or throw InfraRetry. `notFound` maps a 404 to a value instead of an error. `withHeaders` (issue
	 * #1263) answers `{ body, headers }`, for a caller that follows the forge's paging.
	 */
	async function get(path, token, { notFound, withHeaders = false } = {}) {
		let res;
		try {
			res = await fetchFn(`${root}${path}`, { headers: { "PRIVATE-TOKEN": token }, redirect: "error" });
		} catch (err) {
			// The one condition where the identity modules and this one now agree, because the issue's
			// acceptance asks for exactly that (#316): a TLS trust failure, a protocol mismatch and a URL
			// that always redirects are the operator's, and retrying them twice before failing tells
			// nobody anything. Everything else here stays unconditionally retryable, which is right for a
			// per-job call behind the queue: a wrong retry costs one more attempt, a wrong refusal costs
			// the delivery and posts publicly that the deployment is misconfigured.
			if (isDeterminateFetchFailure(err)) {
				throw configError(`gitlab-host: GET ${path} failed (${fetchFailureReason(err)})`);
			}
			throw new ForgeRetry(`gitlab-host: GET ${path} failed (${fetchFailureReason(err)})`);
		}
		if (res.status === 404 && notFound !== undefined) return notFound;
		if (!res.ok) {
			// Status only, never the body: a GitLab error body can echo the request, and the request
			// carried the token. The status rides the error too, for a caller that tells a gone item from a blip.
			throw Object.assign(new ForgeRetry(`gitlab-host: GET ${path} returned ${res.status}`), { status: res.status });
		}
		let body;
		try {
			body = await res.json();
		} catch (err) {
			throw new ForgeRetry(`gitlab-host: GET ${path} returned unparseable JSON (${err?.message ?? "unknown"})`);
		}
		return withHeaders ? { body, headers: res.headers } : body;
	}

	/**
	 * Resolve the default branch and its tip SHA with FRESH API calls only -- never a webhook field.
	 * Returns `{ branch, sha }`.
	 */
	async function resolveDefaultBranchSha(projectRef, token) {
		const id = projectId(projectRef);
		const project = await get(`/projects/${id}`, token);
		const branch = project?.default_branch;
		if (typeof branch !== "string" || branch === "") {
			// An empty repository has no default branch, and no commit to clone at. Determinate, not
			// transient -- but there is nothing this method can return that means "there is no tip", so it
			// is a config error rather than a silent undefined sha the fetch would fail on later.
			throw configError(`gitlab-host: project ${id} reports no default branch (an empty repository has no commit to clone)`);
		}
		const data = await get(`/projects/${id}/repository/branches/${encodeURIComponent(branch)}`, token);
		const sha = data?.commit?.id;
		if (typeof sha !== "string" || sha === "") {
			throw new ForgeRetry(`gitlab-host: project ${id} branch ${branch} returned no commit id`);
		}
		return { branch, sha };
	}

	/**
	 * True when the default branch is covered by a protection rule, false when it provably is not.
	 *
	 * Reads the LIST rather than asking for one branch by name, for two reasons that both matter. GitLab
	 * protection entries may be WILDCARDS (`release/*`, `*`), so an exact-name lookup under-reports a
	 * branch that is protected by a pattern -- it would report unprotected and refuse a job that should
	 * have run. And a list answers 200 with `[]` for "nothing is protected", which is a determinate
	 * answer, where a 404 would be indistinguishable from a project that does not exist or a token that
	 * cannot see it.
	 *
	 * A non-200 is retryable, never `false`: collapsing an error to unprotected would silently bypass the
	 * never-merge backstop.
	 */
	async function isDefaultBranchProtected(projectRef, token) {
		const id = projectId(projectRef);
		const project = await get(`/projects/${id}`, token);
		const branch = project?.default_branch;
		if (typeof branch !== "string" || branch === "") return false;
		const rules = await get(`/projects/${id}/protected_branches`, token);
		if (!Array.isArray(rules)) {
			throw new ForgeRetry(`gitlab-host: project ${id} protected_branches returned a non-array`);
		}
		return rules.some((rule) => matchesBranch(rule?.name, branch));
	}

	/**
	 * Post `text` as a note on `target`. Content-agnostic: `text` is passed through as `body` verbatim,
	 * never inspected, filtered, or logged.
	 *
	 * `target.type` IS read here, unlike on GitHub: issues and merge requests are separate endpoints and
	 * separate number sequences, so posting an MR's iid to the issues path comments on a different object
	 * -- or on nothing -- without erroring.
	 */
	async function postStatusComment(projectRef, target, text, token) {
		const id = projectId(projectRef);
		const collection = target?.type === "pull_request" ? "merge_requests" : "issues";
		const path = `/projects/${id}/${collection}/${target?.number}/notes`;
		let res;
		try {
			res = await fetchFn(`${root}${path}`, {
				method: "POST",
				headers: { "PRIVATE-TOKEN": token, "content-type": "application/json" },
				body: JSON.stringify({ body: text }),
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
				throw configError(`gitlab-host: POST ${path} failed (${fetchFailureReason(err)})`);
			}
			throw new ForgeRetry(`gitlab-host: POST ${path} failed (${fetchFailureReason(err)})`);
		}
		if (!res.ok) {
			throw Object.assign(new ForgeRetry(`gitlab-host: POST ${path} returned ${res.status}`), { status: res.status });
		}
		// The created note's id, for the status commenter (issue #644). Read after the 2xx and never thrown on: the
		// note exists, and a retry would post a second one.
		const note = await res.json().catch(() => null);
		return { id: commentIdOf(note?.id) };
	}

	/**
	 * Replace the body of the status note `id` this host posted (issue #644, status-comment.mjs):
	 * `PUT /projects/{id}/issues/{iid}/notes/{note}` or `.../merge_requests/{iid}/notes/{note}`. The id is the plain
	 * note id; the collection comes from `target.type` exactly as `postStatusComment` chose it, so the same target
	 * names the same route both times. The id is checked against `STATUS_COMMENT_ID_RE` (and must be numeric, as a
	 * note id is) before it reaches a URL. An HTTP failure throws InfraRetry with `status` set, so the caller can tell
	 * a 403/404/429 (stop editing) from a blip.
	 */
	async function editStatusComment(projectRef, target, noteId, text, token) {
		const id = projectId(projectRef);
		if (!isStatusCommentId(noteId) || !/^[0-9]+$/.test(noteId)) {
			throw configError(`gitlab-host: malformed status note id: ${JSON.stringify(noteId)}`);
		}
		const collection = target?.type === "pull_request" ? "merge_requests" : "issues";
		const path = `/projects/${id}/${collection}/${encodeURIComponent(target?.number)}/notes/${noteId}`;
		let res;
		try {
			res = await fetchFn(`${root}${path}`, {
				method: "PUT",
				headers: { "PRIVATE-TOKEN": token, "content-type": "application/json" },
				body: JSON.stringify({ body: text }),
				redirect: "error",
			});
		} catch (err) {
			if (isDeterminateFetchFailure(err)) {
				throw configError(`gitlab-host: PUT ${path} failed (${fetchFailureReason(err)})`);
			}
			throw new ForgeRetry(`gitlab-host: PUT ${path} failed (${fetchFailureReason(err)})`);
		}
		if (!res.ok) {
			throw Object.assign(new ForgeRetry(`gitlab-host: PUT ${path} returned ${res.status}`), { status: res.status });
		}
	}

	/**
	 * The source branch of a merge request, and whether it lives in this project (REQ-RESUMABLE-SESSION).
	 *
	 * GitLab's own fork test is project-id equality -- `source_project_id` vs `target_project_id` -- which
	 * is stronger than comparing paths, since a path can be renamed and an id cannot. So the fork gate is
	 * answered here, in the forge's own terms, and reported back as the base repo's name when the source
	 * IS this project. That keeps session-key.mjs forge-blind: it compares two strings and never has to
	 * learn what a project id means.
	 */
	async function resolvePullRequestHead(job, token) {
		const id = projectId(job);
		const mr = await get(`/projects/${id}/merge_requests/${encodeURIComponent(job?.target?.number)}`, token);
		const sameProject = mr?.source_project_id != null && mr.source_project_id === mr.target_project_id;
		return { headRef: mr?.source_branch, headRepo: sameProject ? job?.repo : null };
	}

	/**
	 * Add or remove the parked marker on an issue (issue #625, parked.mjs). `add_labels` creates a
	 * project label the project lacks, and `remove_labels` of one the issue does not carry changes nothing. The caller treats any throw as fail-open:
	 * the session store's sidecar, not this label, decides whether a reply resumes anything.
	 */
	async function setParkedLabel(projectRef, target, on, token, label = PARKED_LABEL) {
		const id = projectId(projectRef);
		const path = `/projects/${id}/issues/${encodeURIComponent(target?.number)}`;
		let res;
		try {
			res = await fetchFn(`${root}${path}`, {
				method: "PUT",
				headers: { "PRIVATE-TOKEN": token, "content-type": "application/json" },
				body: JSON.stringify(on ? { add_labels: label } : { remove_labels: label }),
				redirect: "error",
			});
		} catch (err) {
			throw new ForgeRetry(`gitlab-host: PUT ${path} failed (${fetchFailureReason(err)})`);
		}
		if (!res.ok) throw new ForgeRetry(`gitlab-host: PUT ${path} returned ${res.status}`);
	}

	/**
	 * The item as it is NOW (issue #1126): its label names, title and body, from ONE fresh API call, for a dated request
	 * held to its date, which starts against the item as it is then and ends when its labels say so. An issue and a pull
	 * request alike, each from its own collection: GitLab numbers issues and merge requests apart, and `labels` is a list of names. Throws on any failure, with the forge's `status` when it answered: a 404 tells the gate the
	 * item is gone, anything else re-reads later. Never logs the body or the title.
	 */
	async function readItem(projectRef, target, token) {
		const id = projectId(projectRef);
		const collection = target?.type === "pull_request" ? "merge_requests" : "issues";
		const item = await get(`/projects/${id}/${collection}/${encodeURIComponent(target?.number)}`, token);
		const labels = Array.isArray(item?.labels) ? item.labels.map((label) => (typeof label === "string" ? label : label?.name)).filter((name) => typeof name === "string") : [];
		// Issue #917: the item's state for the question sweep. GitLab says `closed` or `merged` outright; `opened`, `locked`
		// and anything else read as open, the direction that keeps a question shown.
		const state = typeof item?.state !== "string" ? null : item.state === "merged" ? "merged" : item.state === "closed" ? "closed" : "open";
		// Issue #1309: when it closed. A merged merge request says so in `merged_at`, and its `closed_at` stays null.
		const closedAt = state === "open" ? null : forgeTimeOf(state === "merged" ? (item?.merged_at ?? item?.closed_at) : item?.closed_at);
		return { labels, title: typeof item?.title === "string" ? item.title : "", body: typeof item?.description === "string" ? item.description : "", state, closedAt, ...(state === "closed" || state === "merged" ? { closedBy: item?.closed_by?.id ?? item?.merged_by?.id ?? null } : {}) };
	}

	/**
	 * Issue #1263: `{ comments, older }`, the item's newest comments (`FORGE_COMMENTS_MAX`, 20), oldest first, each
	 * `{ author, at, body }` with the author's username, and how many older ones are left out (null where a page that may
	 * hold more was left unread), for a resident its worker reads an item for (resident-forge-read.mjs): the issue's or merge
	 * request's notes, newest first (`sort=desc`, `order_by=created_at`), people's comments only (`activity_filter=
	 * only_comments`, and a note GitLab marks `system` skipped here too, for an instance older than that filter), following
	 * `X-Next-Page` while fewer than 20 are read, at most `FORGE_COMMENT_PAGES_MAX` pages. Throws as `readItem` does.
	 */
	async function readComments(projectRef, target, token) {
		const id = projectId(projectRef);
		const collection = target?.type === "pull_request" ? "merge_requests" : "issues";
		const out = [];
		// People's comments read past the newest 20: older ones left out, counted where every page was read.
		let past = 0;
		let page = 1;
		for (let asked = 0; asked < FORGE_COMMENT_PAGES_MAX && page !== null && out.length < FORGE_COMMENTS_MAX; asked++) {
			const { body, headers } = await get(`/projects/${id}/${collection}/${encodeURIComponent(target?.number)}/notes?activity_filter=only_comments&sort=desc&order_by=created_at&per_page=${NOTES_PER_PAGE}&page=${page}`, token, { withHeaders: true });
			if (!Array.isArray(body)) throw new ForgeRetry(`gitlab-host: project ${id} notes came back without a list`);
			for (const note of body) {
				if (note?.system === true) continue;
				if (out.length < FORGE_COMMENTS_MAX) out.push(commentOf(note?.author?.username, note?.created_at, note?.body, { by: note?.author?.id, editedAt: note?.updated_at, file: note?.position?.new_path ?? note?.position?.old_path, line: note?.position?.new_line ?? note?.position?.old_line }));
				else past += 1;
			}
			const next = /^[1-9][0-9]{0,5}$/.exec(String(headers?.get?.("x-next-page") ?? ""));
			page = next ? Number(next[0]) : null;
		}
		// A page left unread may hold more: then GitLab has not said how many (null).
		return { comments: out.reverse(), older: page === null ? past : null };
	}

	return { resolveDefaultBranchSha, isDefaultBranchProtected, postStatusComment, editStatusComment, resolvePullRequestHead, setParkedLabel, readItem, readComments };
}

/** GitLab's largest page of notes (issue #1263). */
const NOTES_PER_PAGE = 100;

/**
 * A GitLab protection rule name matched against a branch. `*` is GitLab's only wildcard and matches any
 * run of characters, `/` included -- so `release/*` covers `release/1.2/hotfix`.
 *
 * Every other regex metacharacter in the rule is escaped first. A branch protection rule is operator
 * config, but treating it as a pattern would let a stray `.` or `+` silently widen or narrow which
 * branches count as protected, and this answer gates whether a job is allowed to spend.
 */
export function matchesBranch(rule, branch) {
	if (typeof rule !== "string" || rule === "") return false;
	if (rule === branch) return true;
	if (!rule.includes("*")) return false;
	const pattern = rule
		.split("*")
		.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
		.join(".*");
	return new RegExp(`^${pattern}$`).test(branch);
}

/**
 * The numeric project id a job carries. Accepts the id itself or a job-shaped `{ projectId }`; refuses
 * anything else rather than falling back to a path, because a path would have to be URL-encoded and a
 * wrong encoding is a request against a different project.
 */
function projectId(ref) {
	// Issue #834: a cron run on a repository names its project by the path its reviewed entry holds, never by an id. GitLab
	// takes the URL-encoded path wherever it takes an id, so that path, whole and encoded once, is its project reference.
	// Issue #1263: so does a repository a resident's entry names in `reads.repos` (`byPath`), read by its worker.
	if (typeof ref === "object" && ref !== null && (ref.cron === true || ref.byPath === true) && ref.projectId === undefined && typeof ref.repo === "string" && ref.repo !== "") return encodeURIComponent(ref.repo);
	const id = typeof ref === "object" && ref !== null ? ref.projectId : ref;
	if (!Number.isInteger(id)) {
		throw configError(`gitlab-host: expected a numeric project id, got ${JSON.stringify(ref)}`);
	}
	return id;
}

/**
 * The TOKENLESS HTTPS clone URL for a GitLab project: `<instance>/<group>/<sub>/<project>.git`.
 *
 * The path is used whole and never split -- unlike an API call, a clone URL wants exactly the nested path
 * GitLab reports, and reassembling it from parts is how a subgroup gets dropped.
 *
 * No credential appears here, by construction. The token reaches git only through the GIT_ASKPASS helper
 * (prepare-github.mjs), so it never enters argv, `.git/config`, or a remote URL an agent could read back
 * out of the workspace it is standing in.
 */
export function gitlabRemoteUrl(apiUrl, repo) {
	const root = String(apiUrl ?? "https://gitlab.com").replace(/\/+$/, "");
	const path = String(repo ?? "").replace(/^\/+/, "");
	if (path === "") {
		throw configError("gitlab-host: cannot build a clone URL for a job with no project path");
	}
	return `${root}/${path}.git`;
}
