/**
 * What the merge gate reads from GitLab (issue #1231, `DES-DELEGATED-MERGE`), in the shape merge-gate-reads.mjs gives
 * for GitHub, so the gate's rules stay written once. Reads only: no call here writes, approves or merges anything, and
 * the `no automatic merge` scan holds this file to that.
 *
 * Measured on GitLab CE 19.6.2 (the Free tier) on 2026-12-27 (issue #1250), as Forgejo's were; a Developer's token reads
 * everything here, the protection rules among them.
 *   - A project is named by its whole path, URL-encoded once, which GitLab takes wherever it takes an id. It is never
 *     split: `group/sub/project` has no fixed segment count.
 *   - The run's merge request is found among the project's open ones by source branch, from the project itself (a
 *     fork's has another `source_project_id`).
 *   - The merge base is GitLab's own `repository/merge_base`, computed when asked, never a stored one.
 *   - The checks are the pipelines of the head commit (GitLab files external statuses under a pipeline too) and the
 *     merge request's own head pipeline, which GitLab's "pipelines must succeed" judges and which a merged-results
 *     pipeline (run on the merge ref, so never listed by the head's sha) may be; each by its status, the worst counting.
 *   - What the branch requires is read from its protection rules and the project's settings; GitLab Free has no
 *     required approvals, so readiness is "only the merge identity can land a change, and pipelines must succeed". A
 *     jobs' account at Maintainer or above could change the rules themselves, so it can land a change whatever they say.
 * Every list is read page by page until a page comes back empty.
 *
 * `request(method, path)` answers the JSON body or throws an error carrying the HTTP `status` and nothing of the body.
 * Each read answers a value, or null for "could not be read", and never throws for a 403 or 404 (except where a 404 is
 * itself the answer, as for a user who is no member): anything else throws, and the gate's job retries.
 */
import { matchesBranch } from "./gitlab-host.mjs";
import { MERGE_GATE_READ_MS, readChangeSet as readGitChangeSet, reviewWordOf, tallyChecks } from "./merge-gate-reads.mjs";
import { workLabelsOf, workLoginOf } from "./work-record.mjs";

const SHA = /^[0-9a-f]{40}$/;
const unreadable = (error) => error?.status === 403 || error?.status === 404;
/** How many pages (100 a page) of a list the gate reads; more than that is not known, never absent or passed. */
export const GITLAB_PAGES = 10;
const PAGE = 100;
/** GitLab's Developer role: the least that can push, and so the least the gate counts as write access. */
export const GITLAB_DEVELOPER = 30;
/** GitLab's Maintainer role: the least that can change a branch's protection or the project's merge settings. */
export const GITLAB_MAINTAINER = 40;

const projectPath = (repo) => `/projects/${encodeURIComponent(String(repo))}`;

/**
 * A request against one GitLab's `/api/v4` with one token: `request(method, path, body?)` answers the parsed body (null
 * for an empty one), or throws an error carrying `status` and nothing of the body. Bounded per call, no redirects.
 */
export function makeGitLabRequest({ apiUrl = "https://gitlab.com", token, fetchFn = fetch, timeoutMs = MERGE_GATE_READ_MS }) {
	const root = `${String(apiUrl).replace(/\/+$/, "")}/api/v4`;
	return async function request(method, path, body = undefined) {
		const res = await fetchFn(`${root}${path}`, {
			method,
			headers: { "PRIVATE-TOKEN": token, Accept: "application/json", ...(body !== undefined && { "Content-Type": "application/json" }) },
			...(body !== undefined && { body: JSON.stringify(body) }),
			redirect: "error",
			signal: AbortSignal.timeout(timeoutMs),
		});
		const text = await res.text();
		if (!res.ok) throw Object.assign(new Error(`gitlab ${method} returned ${res.status}`), { status: res.status });
		if (text.trim() === "") return null;
		return JSON.parse(text);
	};
}

/** Every item of a paged list, or `{ incomplete: true }` past `GITLAB_PAGES`. `query` is the list's own filter. */
async function allPages(request, path, query = "") {
	const items = [];
	for (let page = 1; page <= GITLAB_PAGES; page += 1) {
		const data = await request("GET", `${path}?${query === "" ? "" : `${query}&`}per_page=${PAGE}&page=${page}`);
		// A page that is not a list is not the end of one: what follows it is not known.
		if (!Array.isArray(data)) return { incomplete: true };
		if (data.length === 0) return items;
		items.push(...data);
	}
	return { incomplete: true };
}

/** The open merge request whose source is `branch` in the project itself, in GitHub's read's shape, or null. */
export async function findJobPullRequest({ request, repo, branch }) {
	let list;
	try {
		list = await allPages(request, `${projectPath(repo)}/merge_requests`, `state=opened&source_branch=${encodeURIComponent(branch)}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (!Array.isArray(list)) return { ambiguous: true };
	const own = list.filter((mr) => mr?.source_branch === branch && Number.isSafeInteger(mr?.source_project_id) && mr.source_project_id === mr.target_project_id);
	if (own.length !== 1) return own.length === 0 ? null : { ambiguous: true };
	const mr = own[0];
	if (!Number.isSafeInteger(mr.iid) || !SHA.test(mr.sha ?? "")) return null;
	return { number: mr.iid, head: mr.sha, base: mr.target_branch ?? null, authorId: Number.isSafeInteger(mr.author?.id) ? mr.author.id : null, draft: mr.draft === true || mr.work_in_progress === true };
}

/** The project's default branch, or null. */
export async function defaultBranchOf({ request, repo }) {
	try {
		const data = await request("GET", projectPath(repo));
		return typeof data?.default_branch === "string" && data.default_branch !== "" ? data.default_branch : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** The tip of `branch` (`commit.id`), or null when the branch is gone or cannot be read. */
export async function branchTipOf({ request, repo, branch }) {
	try {
		const data = await request("GET", `${projectPath(repo)}/repository/branches/${encodeURIComponent(branch)}`);
		return SHA.test(data?.commit?.id ?? "") ? data.commit.id : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** How many commits came in on the way from commit `from` to commit `to` (issue #1567), or null where the forge does not say. */
export async function commitsBetweenOf({ request, repo, from, to }) {
	const count = (n) => (Number.isSafeInteger(n) && n > 0 ? n : null);
	try {
		const list = (await request("GET", `${projectPath(repo)}/repository/compare?from=${from}&to=${to}`))?.commits;
		return Array.isArray(list) ? count(list.length) : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** The merge base of the default branch and the head, as GitLab computes it when asked, or null. */
export async function mergeBaseOf({ request, repo, base, head }) {
	try {
		const data = await request("GET", `${projectPath(repo)}/repository/merge_base?refs[]=${encodeURIComponent(base)}&refs[]=${encodeURIComponent(head)}`);
		return SHA.test(data?.id ?? "") ? data.id : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** A pipeline's status as the gate's word: GitLab's own reading of "succeeded", and anything still to run waits. */
const PIPELINE_STATE = Object.freeze({
	success: "passed",
	failed: "failed", canceled: "failed", skipped: "failed",
	created: "pending", waiting_for_resource: "pending", preparing: "pending", pending: "pending", running: "pending", scheduled: "pending",
	// A pipeline blocked on a manual job that may not fail waits for a person: GitLab would not merge it either.
	manual: "pending",
});

/**
 * The head commit's checks: `{ state, names }`, as GitHub's read gives them. Every pipeline of the commit, and with
 * `pullRequest` the merge request's own head pipeline (read only while the merge request stands at `sha`), counts by
 * its status, the worst holding (a failed branch pipeline is not hidden by a passing merge request pipeline); an unknown
 * status fails. GitLab names no required checks, so `required` is never given here.
 */
export async function checksStateOf({ request, repo, sha, pullRequest = null }) {
	const pipelines = new Map();
	try {
		const list = await allPages(request, `${projectPath(repo)}/pipelines`, `sha=${encodeURIComponent(sha)}`);
		if (!Array.isArray(list)) return { state: "unreadable", names: [] };
		for (const p of list) if (Number.isSafeInteger(p?.id)) pipelines.set(p.id, p.status);
		if (Number.isSafeInteger(pullRequest)) {
			const mr = await request("GET", `${projectPath(repo)}/merge_requests/${pullRequest}`);
			if (mr?.sha !== sha) return { state: "unreadable", names: [] };
			const head = mr?.head_pipeline;
			if (head !== null && head !== undefined) {
				if (!Number.isSafeInteger(head.id)) return { state: "unreadable", names: [] };
				pipelines.set(head.id, head.status);
			}
		}
	} catch (error) {
		if (unreadable(error)) return { state: "unreadable", names: [] };
		throw error;
	}
	const states = [...pipelines.values()].map((status) => (Object.hasOwn(PIPELINE_STATE, status ?? "") ? PIPELINE_STATE[status] : "failed"));
	const names = [...pipelines.keys()].map((id) => `pipeline ${id}`).sort();
	const state = states.length === 0 ? "none" : states.includes("failed") ? "failed" : states.includes("pending") ? "pending" : "passed";
	return { state, names };
}

/** A user's access level in the project (inherited membership included), 0 for no member, or null when unread. */
export async function accessLevelOf({ request, repo, userId }) {
	if (!Number.isSafeInteger(userId)) return null;
	try {
		const data = await request("GET", `${projectPath(repo)}/members/all/${userId}`);
		return Number.isSafeInteger(data?.access_level) ? data.access_level : null;
	} catch (error) {
		// GitLab's documented answer for "not a member, directly or through a group".
		if (error?.status === 404) return 0;
		if (error?.status === 403) return null;
		throw error;
	}
}

/** Whether issue `number`'s author may write (Developer or above), or null when unread. */
export async function issueAuthorCanWrite({ request, repo, number }) {
	let issue;
	try {
		issue = await request("GET", `${projectPath(repo)}/issues/${number}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const level = await accessLevelOf({ request, repo, userId: issue?.author?.id });
	return level === null ? null : level >= GITLAB_DEVELOPER;
}

/**
 * A merge request's state for the agreement reads: `{ merged, closed, head, mergeCommit, draft }`, or null. `draft` is
 * read as the merge adapter reads it (`draft`, or the older `work_in_progress`), and null when the answer carries neither
 * as a boolean, so the work look keeps what it knew rather than call it ready (issue #1520).
 */
export async function pullRequestStateOf({ request, repo, number }) {
	let data;
	try {
		data = await request("GET", `${projectPath(repo)}/merge_requests/${number}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const merged = data?.state === "merged";
	const draft = data?.draft === true || data?.work_in_progress === true ? true : typeof data?.draft === "boolean" || typeof data?.work_in_progress === "boolean" ? false : null;
	// GitHub's merged pull request is also closed; a merged merge request reads the same here.
	return { merged, closed: merged || data?.state === "closed", head: SHA.test(data?.sha ?? "") ? data.sha : null, mergeCommit: mergeCommitOf(data), draft };
}

/**
 * What the default branch requires, for `gitlabBranchWord`: `{ protected, jobsCanLand, pipelines }`, each null where
 * unread. `jobsCanLand` says whether the jobs' account (`selfId`) may merge or push to the branch under the rules that
 * match it (GitLab applies the most permissive): true where any merge or push entry admits its access level or names
 * it, null where an entry names a group (whose members are not read here) or its level is unread.
 *
 * THE RULES ARE NOT TAKEN AT THEIR WORD. Measured (GitLab CE 19.6.2): after a rule was removed and made again within a second,
 * `protected_branches` listed it while GitLab still went by the branch having none, and a Developer's merge into a branch for
 * Maintainers went through. The branch's own `protected` says what GitLab goes by, so it is read last and must agree.
 *
 * With `mergerId`, `mergerCanMerge` says whether that account may merge under the same rules (doctor's question).
 */
export async function branchRequirementsOf({ request, repo, branch, selfId, mergerId = null }) {
	let rules;
	let project;
	let now;
	try {
		rules = await allPages(request, `${projectPath(repo)}/protected_branches`);
		project = await request("GET", projectPath(repo));
		now = await request("GET", `${projectPath(repo)}/repository/branches/${encodeURIComponent(branch)}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (!Array.isArray(rules)) return null;
	const pipelines = typeof project?.only_allow_merge_if_pipeline_succeeds === "boolean" ? project.only_allow_merge_if_pipeline_succeeds : null;
	const matching = rules.filter((rule) => matchesBranch(rule?.name, branch));
	const entriesOf = (field) => matching.flatMap((rule) => (Array.isArray(rule[field]) ? rule[field] : []));
	const [merges, pushes] = [entriesOf("merge_access_levels"), entriesOf("push_access_levels")];
	const merger = mergerId === null ? {} : { mergerCanMerge: matching.length === 0 ? null : admits(merges, await accessLevelOf({ request, repo, userId: mergerId }), mergerId) };
	if (matching.length === 0 || now?.protected === false) return { protected: false, jobsCanLand: true, pipelines, ...merger };
	if (now?.protected !== true) return { protected: null, jobsCanLand: null, pipelines, ...merger };
	const level = await accessLevelOf({ request, repo, userId: selfId });
	// A Maintainer can change the rules themselves.
	if (level !== null && level >= GITLAB_MAINTAINER) return { protected: true, jobsCanLand: true, pipelines, ...merger };
	return { protected: true, jobsCanLand: admits([...merges, ...pushes], level, selfId), pipelines, ...merger };
}

/** Whether a rule's entries let an account in, by its level or by name: null where an entry names a group, or the level is unread. */
function admits(entries, level, userId) {
	let may = false;
	for (const entry of entries) {
		if (Number.isSafeInteger(entry?.user_id)) { if (entry.user_id === userId) return true; continue; }
		if (Number.isSafeInteger(entry?.group_id)) { may = null; continue; }
		const needed = entry?.access_level;
		if (!Number.isSafeInteger(needed) || needed === 0) continue;
		if (level === null) { may = null; continue; }
		if (level >= needed) return true;
	}
	return may;
}

/** The change set, read with the host's own git from the GitLab clone URL (`remoteUrl`), as on GitHub. */
export const readChangeSet = (args) => readGitChangeSet(args);
