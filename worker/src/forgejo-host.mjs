/**
 * The Forgejo/Gitea half of the per-job forge dependency (`DES-FORGE-IS-A-PER-JOB-DEPENDENCY`): the same
 * four methods `makeGitHubHost` and `makeGitLabHost` expose, against Forgejo's `/api/v1`.
 *
 * BRANCH PROTECTION IS THE REASON TO READ THIS FILE. `github-host.mjs` used to treat a 404 from
 * `/repos/{o}/{r}/branches/{b}/protection` as "not protected", which is correct on GitHub, where that
 * endpoint exists and 404 means "no protection rule on this branch". Forgejo has no such endpoint at all, so
 * carrying GitHub's assumption across would make EVERY branch report unprotected. Issue #61 records this, and
 * `REQ-BRANCH-PROTECTION-PRECONDITION` already cites it by number as the failure that ordering exists to avoid.
 * Since issue #876 the GitHub host reads the branch object too, and the branch's active rules, for the reason
 * this file gives below: the dedicated endpoint needed a permission the job's token should not need.
 *
 * The answer is the branch object's own `protected` field, from `GET /repos/{o}/{r}/branches/{branch}`. Forgejo
 * computes it with the GLOB match itself: at v14.0.5 `GetBranch` (routers/api/v1/repo/branch.go) calls
 * `GetFirstMatchProtectedBranchRule`, which loads every rule of the repository and returns the first whose
 * `Match` covers the branch (models/git/protected_branch_list.go, protected_branch.go: a plain name compared
 * case-insensitively, anything else as a glob), and `convert.ToBranch` sets `protected: true` exactly when a rule
 * matched. So a `release/*` rule protects `release/1.0` here as it does in the forge. The route needs only read
 * access to the code (`reqRepoReader(unit.TypeCode)`), which the job's `write` collaborator token has.
 *
 * This used to LIST `/branch_protections` and glob-match the rules here (reusing the GitLab host's
 * `matchesBranch`). That listing is an admin route (`reqAdmin()`), so a job token of a `write` collaborator got
 * 403 `{"message":"user should be an owner or a collaborator with admin write of a repository"}` (measured on
 * Forgejo 14.0.5) and every job failed before spending: the check had quietly required an admin's token, which
 * OQ-043 exists to keep out of jobs. The `protected` field is older than everything the listing supported
 * (Gitea 1.11, and Forgejo is a fork of 1.18 and later), so no fallback to the listing is kept: it could only
 * ever answer for a token that should not be in the job.
 *
 * A non-2xx is retryable, never `false`. Collapsing an error into "unprotected" is the same fail-open in a
 * different costume.
 */

import { configError } from "./config.mjs";
import { commentOf, FORGE_COMMENTS_MAX, forgeTimeOf, newestByLinkPaging, newestOfAll } from "./forge-comments.mjs";
import { MARKER_DESCRIPTIONS, PARKED_LABEL } from "./parked.mjs";
import { ForgeRetry } from "./processor.mjs";
import { commentIdOf, isStatusCommentId } from "./status-comment.mjs";
import { fetchFailureReason } from "./gitlab-identity.mjs";
import { isDeterminateFetchFailure } from "./transient.mjs";

const API_PREFIX = "/api/v1";

/**
 * A branch name as the tail of `/branches/*`. Forgejo routes that path with a wildcard (`m.Get("/*", repo.GetBranch)`),
 * so a branch with a slash is sent with its slashes and each SEGMENT escaped, never as one `%2F`-joined token.
 */
function branchPath(branch) {
	return String(branch).split("/").map(encodeURIComponent).join("/");
}

/** How many pages of repository labels the parked marker's lookup reads before it gives up (50 a page at most). */
const MAX_LABEL_PAGES = 20;

/** Build the host surface. Returns the same four methods every forge host exposes. */
export function makeForgejoHost({ apiUrl, fetchFn = fetch } = {}) {
	const root = `${String(apiUrl ?? "").replace(/\/+$/, "")}${API_PREFIX}`;

	/**
	 * GET a JSON body, or throw InfraRetry. `notFound` maps a 404 to a value instead of an error. `withHeaders` (issue
	 * #1263) answers `{ body, headers }`, for a caller that follows the forge's paging.
	 */
	async function get(path, token, { notFound, withHeaders = false } = {}) {
		let res;
		try {
			res = await fetchFn(`${root}${path}`, { headers: { Authorization: `token ${token}` }, redirect: "error" });
		} catch (err) {
			// The one condition where the identity modules and this one now agree, because the issue's
			// acceptance asks for exactly that (#316): a TLS trust failure, a protocol mismatch and a URL
			// that always redirects are the operator's, and retrying them twice before failing tells
			// nobody anything. Everything else here stays unconditionally retryable, which is right for a
			// per-job call behind the queue: a wrong retry costs one more attempt, a wrong refusal costs
			// the delivery and posts publicly that the deployment is misconfigured.
			if (isDeterminateFetchFailure(err)) {
				throw configError(`forgejo-host: GET ${path} failed (${fetchFailureReason(err)})`);
			}
			throw new ForgeRetry(`forgejo-host: GET ${path} failed (${fetchFailureReason(err)})`);
		}
		if (res.status === 404 && notFound !== undefined) return notFound;
		if (!res.ok) {
			// Status only, never the body: a Forgejo error body can echo the request, and the request
			// carried the token. The status rides the error too, for a caller that tells a gone item from a blip.
			throw Object.assign(new ForgeRetry(`forgejo-host: GET ${path} returned ${res.status}`), { status: res.status });
		}
		let body;
		try {
			body = await res.json();
		} catch (err) {
			throw new ForgeRetry(`forgejo-host: GET ${path} returned unparseable JSON (${err?.message ?? "unknown"})`);
		}
		return withHeaders ? { body, headers: res.headers } : body;
	}

	/**
	 * Resolve the default branch and its tip SHA with FRESH API calls only -- never a webhook field.
	 * Returns `{ branch, sha }`.
	 */
	async function resolveDefaultBranchSha(ref, token) {
		const [owner, name] = splitRepo(ref);
		const repo = await get(`/repos/${owner}/${name}`, token);
		const branch = repo?.default_branch;
		if (typeof branch !== "string" || branch === "") {
			throw new ForgeRetry(`forgejo-host: ${owner}/${name} reported no default_branch`);
		}
		const info = await get(`/repos/${owner}/${name}/branches/${branchPath(branch)}`, token);
		// Gitea's Branch carries its tip as `commit.id`; some versions and forks also expose `commit.sha`.
		// Both are read, and neither being a string is a hard failure rather than an undefined SHA -- a job
		// that cannot name the commit it is standing on must not proceed to clone something else.
		const sha = info?.commit?.id ?? info?.commit?.sha;
		if (typeof sha !== "string" || sha === "") {
			throw new ForgeRetry(`forgejo-host: branch ${branch} reported no commit id`);
		}
		return { branch, sha };
	}

	/**
	 * Whether the default branch is covered by any protection rule, as Forgejo itself decides it: the branch
	 * object's `protected` (see the module header for why this endpoint, and not the rule listing).
	 *
	 * A non-2xx (a missing branch's 404 included) is retryable through `get`, never `false`, and so is a body whose
	 * `protected` is not a boolean: an instance that stops sending the field must not read as a determinate answer.
	 */
	async function isDefaultBranchProtected(ref, token) {
		const [owner, name] = splitRepo(ref);
		const repo = await get(`/repos/${owner}/${name}`, token);
		const branch = repo?.default_branch;
		if (typeof branch !== "string" || branch === "") return false;
		const info = await get(`/repos/${owner}/${name}/branches/${branchPath(branch)}`, token);
		if (typeof info?.protected !== "boolean") {
			throw new ForgeRetry(`forgejo-host: ${owner}/${name} branch ${branch} reported no boolean protected`);
		}
		return info.protected;
	}

	/**
	 * Post `text` as a comment on `target`. Content-agnostic: passed through verbatim, never inspected,
	 * filtered, or logged.
	 *
	 * `target.type` is NOT read here, unlike on GitLab. Forgejo follows GitHub: a pull request IS an issue
	 * with the same index, so one endpoint serves both and there is no way to comment on the wrong object.
	 */
	async function postStatusComment(ref, target, text, token) {
		const [owner, name] = splitRepo(ref);
		const path = `/repos/${owner}/${name}/issues/${encodeURIComponent(target?.number)}/comments`;
		let res;
		try {
			res = await fetchFn(`${root}${path}`, {
				method: "POST",
				headers: { Authorization: `token ${token}`, "content-type": "application/json" },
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
				throw configError(`forgejo-host: POST ${path} failed (${fetchFailureReason(err)})`);
			}
			throw new ForgeRetry(`forgejo-host: POST ${path} failed (${fetchFailureReason(err)})`);
		}
		if (!res.ok) {
			throw Object.assign(new ForgeRetry(`forgejo-host: POST ${path} returned ${res.status}`), { status: res.status });
		}
		// The created comment's id, for the status commenter (issue #644). Read after the 2xx and never thrown on: the
		// comment exists, and a retry would post a second one.
		const comment = await res.json().catch(() => null);
		return { id: commentIdOf(comment?.id) };
	}

	/**
	 * Replace the body of the status comment `id` this host posted (issue #644, status-comment.mjs):
	 * `PATCH /repos/{o}/{r}/issues/comments/{id}`. The id is the plain comment id, and `target` is unread for the
	 * reason `postStatusComment` gives: a pull request's comments are issue comments. The id is checked against
	 * `STATUS_COMMENT_ID_RE` (and must be numeric, as a comment id is) before it reaches a URL. An HTTP failure throws
	 * InfraRetry with `status` set, so the caller can tell a 403/404/429 (stop editing) from a blip.
	 */
	async function editStatusComment(ref, target, id, text, token) {
		const [owner, name] = splitRepo(ref);
		if (!isStatusCommentId(id) || !/^[0-9]+$/.test(id)) {
			throw configError(`forgejo-host: malformed status comment id: ${JSON.stringify(id)}`);
		}
		const path = `/repos/${owner}/${name}/issues/comments/${id}`;
		let res;
		try {
			res = await fetchFn(`${root}${path}`, {
				method: "PATCH",
				headers: { Authorization: `token ${token}`, "content-type": "application/json" },
				body: JSON.stringify({ body: text }),
				redirect: "error",
			});
		} catch (err) {
			if (isDeterminateFetchFailure(err)) {
				throw configError(`forgejo-host: PATCH ${path} failed (${fetchFailureReason(err)})`);
			}
			throw new ForgeRetry(`forgejo-host: PATCH ${path} failed (${fetchFailureReason(err)})`);
		}
		if (!res.ok) {
			throw Object.assign(new ForgeRetry(`forgejo-host: PATCH ${path} returned ${res.status}`), { status: res.status });
		}
	}

	/**
	 * The head branch of a pull request, and whether it lives in this repository (REQ-RESUMABLE-SESSION).
	 *
	 * The fork gate is answered HERE, in the forge's own terms, and reported back as a repo name -- which
	 * is what keeps `session-key.mjs` forge-blind: it compares two strings and never learns what a fork
	 * means on any particular forge.
	 */
	async function resolvePullRequestHead(job, token) {
		const [owner, name] = splitRepo(job);
		const pr = await get(`/repos/${owner}/${name}/pulls/${encodeURIComponent(job?.target?.number)}`, token);
		return { headRef: pr?.head?.ref, headRepo: pr?.head?.repo?.full_name };
	}

	/**
	 * Add or remove the parked marker on an issue (issue #625, parked.mjs). The caller treats any throw as fail-open: the
	 * session store's sidecar, not this label, decides whether a reply resumes anything.
	 *
	 * BY ID, AFTER A LOOKUP, because Forgejo does not refuse a duplicate label name. Measured on 14.0.5: a second
	 * `POST /repos/{o}/{r}/labels {"name":"pi-awaiting-input",...}` answers 201 and creates ANOTHER repository label of
	 * that name (the repository's labels became ai #1, pi-awaiting-input #2, pi-awaiting-input #3 after the second park);
	 * adding by name then attaches EVERY label of that name (the issue carried #2 and #3, two adds in its timeline); and
	 * removing by name took off only ONE (204, #3 stayed). So the marker outlived the resumed run for good, each park added
	 * a repository label, and every later plain reply was routed, to end as `not-parked`. The 409/422 this used to accept
	 * on the create never happens on Forgejo 14.
	 *
	 * Adding: list the repository's labels, create one only when none has the exact name, and attach the LOWEST id, so a
	 * repository that already holds duplicates stops growing them and the issue gets one marker. Removing: read the
	 * labels the issue actually carries and remove every one of that name by id, so an issue that holds two from before
	 * this fix is cleared too. The duplicate repository labels themselves are left alone: deleting a repository's labels
	 * is the operator's call, and a spare one carried by no issue routes nothing (docs/forgejo.md says how to tidy them).
	 */
	async function setParkedLabel(ref, target, on, token, label = PARKED_LABEL) {
		const [owner, name] = splitRepo(ref);
		const send = async (method, path, body, accept = []) => {
			let res;
			try {
				res = await fetchFn(`${root}${path}`, {
					method,
					headers: { Authorization: `token ${token}`, "content-type": "application/json" },
					...(body !== undefined && { body: JSON.stringify(body) }),
					redirect: "error",
				});
			} catch (err) {
				throw new ForgeRetry(`forgejo-host: ${method} ${path} failed (${fetchFailureReason(err)})`);
			}
			if (!res.ok && !accept.includes(res.status)) throw new ForgeRetry(`forgejo-host: ${method} ${path} returned ${res.status}`);
			return res;
		};
		const issue = `/repos/${owner}/${name}/issues/${encodeURIComponent(target?.number)}/labels`;
		const markers = (labels) => (Array.isArray(labels) ? labels : []).filter((l) => l?.name === label && Number.isSafeInteger(l?.id)).map((l) => l.id);
		if (on) {
			let ids = await repoLabelIds(owner, name, token, markers);
			if (ids.length === 0) {
				const res = await send("POST", `/repos/${owner}/${name}/labels`, { name: label, color: "#fbca04", description: MARKER_DESCRIPTIONS[label] ?? MARKER_DESCRIPTIONS[PARKED_LABEL] }, [409, 422]);
				// A forge that DOES refuse the duplicate (409/422, a Gitea or a later Forgejo) raced another park to it: list
				// again. A 201 hands back the label, so no second read is needed.
				const created = res.ok ? await res.json().catch(() => null) : null;
				ids = Number.isSafeInteger(created?.id) ? [created.id] : await repoLabelIds(owner, name, token, markers);
			}
			if (ids.length === 0) throw new ForgeRetry(`forgejo-host: ${owner}/${name} has no ${label} label after creating it`);
			await send("POST", issue, { labels: [Math.min(...ids)] });
			return;
		}
		// Already gone is success: 404 (no such issue) and, on the removal, 422 -- Forgejo's answer when no such label
		// exists (measured on 14.0.5: {"message":"label does not exist [label_id: 0, repo_id: 1]"}). Matched on the status
		// alone: in 14.0.5's DeleteIssueLabel the only 422 is "label does not exist", the binding's own 422 needs a request
		// body and none is sent, and the message is free to change between versions. A stray 422 read as gone would leave
		// a stale marker, which decides nothing.
		const carried = markers(await get(issue, token, { notFound: [] }));
		for (const id of carried) await send("DELETE", `${issue}/${id}`, undefined, [404, 422]);
	}

	/**
	 * The ids of every repository label of the marker's name (`markers`), in id order. Paged until an EMPTY page rather than until a
	 * short one, because the instance caps the page size (`MAX_RESPONSE_ITEMS`) below what was asked for, and a short page
	 * is then every page. Bounded, so a server that never returns an empty page cannot hold a job's teardown.
	 */
	async function repoLabelIds(owner, name, token, markers) {
		const ids = [];
		for (let page = 1; page <= MAX_LABEL_PAGES; page++) {
			const labels = await get(`/repos/${owner}/${name}/labels?page=${page}&limit=50`, token);
			if (!Array.isArray(labels) || labels.length === 0) return ids.sort((a, b) => a - b);
			ids.push(...markers(labels));
		}
		throw new ForgeRetry(`forgejo-host: ${owner}/${name} lists more than ${MAX_LABEL_PAGES} pages of labels`);
	}

	/**
	 * The item as it is NOW (issue #1126): its label names, title and body, from ONE fresh API call, for a dated request
	 * held to its date, which starts against the item as it is then and ends when its labels say so. An issue and a pull
	 * request alike: Forgejo's issue view of a pull request carries its labels, title and body. Throws on any failure, with the forge's `status` when it answered: a 404 tells the gate the
	 * item is gone, anything else re-reads later. Never logs the body or the title.
	 */
	async function readItem(ref, target, token) {
		const [owner, name] = splitRepo(ref);
		const issue = await get(`/repos/${owner}/${name}/issues/${encodeURIComponent(target?.number)}`, token);
		// Issue #917: the item's state for the question sweep. The issue view of a pull request carries
		// `pull_request.merged`; anything it does not say reads as open, the direction that keeps a question shown. Issue
		// #1309: and when it closed, `closed_at` on the issue view, a merged pull request's too.
		const state = typeof issue?.state !== "string" ? null : issue.state !== "closed" ? "open" : issue?.pull_request?.merged === true ? "merged" : "closed";
		return { labels: labelNames(issue?.labels), title: typeof issue?.title === "string" ? issue.title : "", body: typeof issue?.body === "string" ? issue.body : "", state, closedAt: state === "open" ? null : forgeTimeOf(issue?.closed_at ?? issue?.pull_request?.merged_at), ...(target?.type !== "pull_request" && issue?.pull_request ? { isPullRequest: true } : {}) };
	}

	/**
	 * Issue #1263: `{ comments, older }`, the item's newest comments (`FORGE_COMMENTS_MAX`, 20), oldest first, each
	 * `{ author, at, body }` with the author's login, and how many older ones are left out, for a resident its worker reads
	 * an item for (resident-forge-read.mjs). Forgejo lists an issue's
	 * or a pull request's comments oldest first on one route; where its answer pages them by `Link`, the page `rel="last"`
	 * names is read (and the one before it when short, `newestByLinkPaging`), and where it names no later page the answer
	 * is the whole list (14.0.5 answers whole). Throws as `readItem` does.
	 *
	 * Issue #1383: a pull request's comments on code stand under the review they came with, and what a review says in the
	 * review itself, neither in that list: they are read beside it, the newest 20 of all together, each comment on code with
	 * its file and line. Forgejo has no one route for them, so the newest reviews are asked one by one until they hold 20.
	 */
	async function readComments(ref, target, token) {
		const [owner, name] = splitRepo(ref);
		const path = `/repos/${owner}/${name}/issues/${encodeURIComponent(target?.number)}/comments`;
		const { list, older } = await newestByLinkPaging(async (page) => {
			const { body, headers } = await get(page === 1 ? path : `${path}?page=${page}`, token, { withHeaders: true });
			if (!Array.isArray(body)) throw new ForgeRetry(`forgejo-host: the comments of ${owner}/${name} came back without a list`);
			// Forgejo says its count in `X-Total-Count` where it pages.
			const total = /^[0-9]{1,9}$/.exec(String(headers?.get?.("x-total-count") ?? ""));
			return { list: body, link: headers?.get?.("link") ?? null, ...(total ? { total: Number(total[0]) } : {}) };
		});
		const conversation = { comments: list.map((c) => commentOf(c?.user?.login, c?.created_at, c?.body, { by: c?.user?.id, editedAt: c?.updated_at })), older };
		return target?.type === "pull_request" ? newestOfAll([conversation, ...(await readReviews(`/repos/${owner}/${name}/pulls/${encodeURIComponent(target.number)}/reviews`, token))]) : conversation;
	}

	/** A pull request's reviews as two of `newestOfAll`'s lists: what they say, and their comments on code. */
	async function readReviews(path, token) {
		const { body, headers } = await get(path, token, { withHeaders: true });
		if (!Array.isArray(body)) throw new ForgeRetry("forgejo-host: a pull request's reviews came back without a list");
		const total = Number(headers?.get?.("x-total-count"));
		// Oldest first, so the newest are on the last page, and on the one before it where that is a short one.
		const pages = Number.isSafeInteger(total) && body.length > 0 ? Math.ceil(total / body.length) : 1;
		const ends = [];
		for (let page = pages, held = total - (pages - 1) * body.length; page > 1 && ends.length < 2; page -= 1, held += body.length) {
			ends.push(page);
			if (held >= FORGE_COMMENTS_MAX) break;
		}
		const more = await Promise.all(ends.reverse().map((page) => get(`${path}?page=${page}&limit=${body.length}`, token)));
		if (more.some((list) => !Array.isArray(list))) throw new ForgeRetry("forgejo-host: a pull request's reviews came back without a list");
		const all = [...body, ...more.flat()];
		const reviews = all.filter((r) => r?.state !== "PENDING");
		// A review on a page this did not ask for may hold anything.
		const unread = Number.isSafeInteger(total) && total > all.length;
		const holding = reviews.filter((r) => Number.isSafeInteger(r?.id) && r?.comments_count > 0).reverse();
		const asked = [];
		for (let held = 0; asked.length < holding.length && asked.length < FORGE_COMMENTS_MAX && held < FORGE_COMMENTS_MAX; asked.push(holding[asked.length])) held += holding[asked.length].comments_count;
		const lists = await Promise.all(asked.map((r) => get(`${path}/${r.id}/comments`, token)));
		// No time of a change: Forgejo writes a comment on code again at every push to its branch (measured on 14.0.5).
		const code = lists.reverse().flatMap((l) => (Array.isArray(l) ? l : [])).map((c) => commentOf(c?.user?.login, c?.created_at, c?.body, { by: c?.user?.id, file: c?.path, line: c?.position || c?.original_position }));
		return [
			{ comments: reviews.filter((r) => typeof r?.body === "string" && r.body !== "").map((r) => commentOf(r?.user?.login, r?.submitted_at, r.body, { by: r?.user?.id })), older: unread ? null : 0 },
			{ comments: code, older: unread ? null : holding.slice(asked.length).reduce((n, r) => n + r.comments_count, 0) },
		];
	}

	return { resolveDefaultBranchSha, isDefaultBranchProtected, postStatusComment, editStatusComment, resolvePullRequestHead, setParkedLabel, readItem, readComments };
}

/** An item's label names from Forgejo's `labels` list. */
function labelNames(labels) {
	return Array.isArray(labels) ? labels.map((label) => label?.name).filter((name) => typeof name === "string") : [];
}

/**
 * The `owner/name` a job names. EXACTLY two non-empty segments, for the reason `github-host.mjs` now also
 * enforces: a longer path destructures to its first two segments with both non-empty, so it would pass a
 * looser check and address a different repository.
 */
function splitRepo(ref) {
	const repo = typeof ref === "object" && ref !== null ? ref.repo : ref;
	const segments = String(repo ?? "").split("/");
	const [owner, name] = segments;
	if (segments.length !== 2 || !owner || !name) {
		throw configError(`forgejo-host: malformed repo: ${JSON.stringify(repo)} (expected exactly "owner/name")`);
	}
	return [encodeURIComponent(owner), encodeURIComponent(name)];
}

/**
 * The TOKENLESS HTTPS clone URL for a Forgejo repository: `<instance>/<owner>/<name>.git`.
 *
 * No credential appears here, by construction. The token reaches git only through the GIT_ASKPASS helper
 * (prepare-github.mjs), so it never enters argv, `.git/config`, or a remote URL an agent could read back
 * out of the workspace it is standing in.
 */
export function forgejoRemoteUrl(apiUrl, repo) {
	const root = String(apiUrl ?? "").replace(/\/+$/, "");
	if (root === "") {
		throw configError("forgejo-host: cannot build a clone URL without FORGEJO_URL");
	}
	const path = String(repo ?? "").replace(/^\/+/, "");
	if (path === "") {
		throw configError("forgejo-host: cannot build a clone URL for a job with no repository");
	}
	return `${root}/${path}.git`;
}
