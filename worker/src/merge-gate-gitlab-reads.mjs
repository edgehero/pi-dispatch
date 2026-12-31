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
import { saidStampOf, workLabelsOf, workLoginOf } from "./work-record.mjs";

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
 * A merge request's own head pipeline where it tested `sha`, its head, else null. GitLab keeps the one of the commit before until a new
 * one exists, and says so nowhere but in the pipeline's own `sha`: an older commit's says nothing of this one. A merged-results pipeline
 * (a paid edition's, not measured) runs on a commit GitLab makes of the target and the head, so there the head is one of its parents.
 */
async function headPipelineOf({ request, repo, mr, sha }) {
	const p = mr?.head_pipeline;
	if (p === null || p === undefined || !Number.isSafeInteger(p.id)) return null;
	if (p.sha === sha) return p;
	if (p.ref !== `refs/merge-requests/${mr.iid}/merge` || !SHA.test(p.sha ?? "")) return null;
	const made = await request("GET", `${projectPath(repo)}/repository/commits/${p.sha}`);
	return Array.isArray(made?.parent_ids) && made.parent_ids.includes(sha) ? p : null;
}

/**
 * The head commit's checks: `{ state, names }`, as GitHub's read gives them. Every pipeline of the commit, and with
 * `pullRequest` the merge request's own head pipeline (read only while the merge request stands at `sha`, and counted
 * only where it tested that commit: `headPipelineOf`), counts by its status, the worst holding (a failed branch pipeline is not hidden by a passing merge request pipeline); an unknown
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
			if (mr.head_pipeline && !Number.isSafeInteger(mr.head_pipeline.id)) return { state: "unreadable", names: [] };
			const own = await headPipelineOf({ request, repo, mr, sha });
			if (own !== null) pipelines.set(own.id, own.status);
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

/**
 * Whether the account `request` signs for administers the whole GitLab, or null where it was not read or is not `selfId`. An administrator
 * changes any project's rules whatever its level there says, so a jobs' account that is one can land anything. GitLab says `is_admin`
 * only of one that is.
 */
export async function administersOf({ request, selfId }) {
	try {
		const me = await request("GET", "/user");
		return Number.isSafeInteger(me?.id) && me.id === selfId ? me.is_admin === true : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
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

/*
 * Issue #1443, the work look's reads (pr-look.mjs, INT-WORK-RECORD) in the shape merge-gate-reads.mjs gives for GitHub. Measured
 * on GitLab CE 19.6.2 on 2026-12-27 (worker/test/fixtures/work-lab/gitlab.json) with a Developer's token. Every read is whole: the
 * request keeps no header. A 403 or 404 is null, never passed.
 */
const timeOf = (text) => (typeof text === "string" && Number.isFinite(Date.parse(text)) ? Date.parse(text) : null);
const idOf = (user) => (Number.isSafeInteger(user?.id) ? user.id : null);
const isDraft = (mr) => mr.draft === true || mr.work_in_progress === true;
const stateOf = (mr) => (mr.state === "opened" || mr.state === "locked" ? "open" : mr.state === "merged" ? "merged" : mr.state === "closed" ? "closed" : null);
/** The commit a merged merge request left on its target: a merge commit, else the squashed one, else (measured: a fast-forward names neither) its own head. */
const mergeCommitOf = (mr) => (mr?.state === "merged" ? [mr.merge_commit_sha, mr.squash_commit_sha, mr.sha].find((sha) => SHA.test(sha ?? "")) ?? null : null);
/** When it was opened and merged and the commit that merged it, in GitHub's read's shape. `changes_count` is a string, and `1000+` past what GitLab counts. */
const lifeOf = (mr) => ({ openedAt: timeOf(mr.created_at), mergedAt: mr.state === "merged" ? timeOf(mr.merged_at) : null, mergeCommit: mergeCommitOf(mr), changedFiles: /^[0-9]{1,6}$/.test(mr.changes_count ?? "") ? Number(mr.changes_count) : null, said: saidStampOf(mr.user_notes_count, timeOf(mr.updated_at)) });

/**
 * The newest merge request whose source is `branch` in the project itself, open first, else one that ended, in GitHub's read's
 * shape. A fork's stands in the same list under the same branch name and is told by its `source_project_id` (measured).
 * `{ ambiguous: true }` where that list did not say: more than are read, or two open ones on the branch.
 */
export async function findWorkPullRequest({ request, repo, branch, unread = null }) {
	let list;
	try {
		list = await allPages(request, `${projectPath(repo)}/merge_requests`, `state=all&source_branch=${encodeURIComponent(branch)}`);
	} catch (error) {
		if (unreadable(error)) return unread;
		throw error;
	}
	if (!Array.isArray(list)) return { ambiguous: true };
	const own = list.filter((mr) => mr?.source_branch === branch && Number.isSafeInteger(mr.source_project_id) && mr.source_project_id === mr.target_project_id && Number.isSafeInteger(mr.iid) && SHA.test(mr.sha ?? "") && stateOf(mr) !== null);
	const open = own.filter((mr) => stateOf(mr) === "open");
	if (open.length > 1) return { ambiguous: true };
	const mr = open[0] ?? own.sort((a, b) => b.iid - a.iid)[0];
	if (mr === undefined) return null;
	return { number: mr.iid, state: stateOf(mr), draft: isDraft(mr), head: mr.sha, base: mr.target_branch ?? null, authorId: idOf(mr.author), ...lifeOf(mr) };
}

/** How long a merge request GitLab has not settled on is left before it is read once more, and the words that say so. */
export const GITLAB_SETTLE_MS = 1_000;
const SETTLING = Object.freeze(["unchecked", "checking", "cannot_be_merged_recheck"]);

/**
 * One merge request as the look keeps it, in GitHub's read's shape. `mergeable` is `conflict` only where GitLab says both that it
 * cannot be merged and that it has conflicts: measured, 65 ms after main moved its `merge_status` was already `unchecked` or
 * `cannot_be_merged_recheck`, and it settled within a second of being read, which is what makes GitLab work it out. So one that has not
 * settled is read once more after `GITLAB_SETTLE_MS`, and is `unknown` where it still has not: on a repository whose main moves often
 * every look would else come too early. Failing pipelines and open threads leave `merge_status` at `can_be_merged`. `headRepo` names a fork by its project's id, never null: null means nobody said.
 * `pipeline` is the merge request's own head pipeline where it tested this head (`headPipelineOf`), for `checkCountsOf`: a
 * merged-results one runs on a commit of its own, so no list by the head holds it.
 */
export async function lookPullRequestOf({ request, repo, number, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	let mr;
	try {
		mr = await request("GET", `${projectPath(repo)}/merge_requests/${number}`);
		if (mr?.state === "opened" && SETTLING.includes(mr.merge_status)) {
			await wait(GITLAB_SETTLE_MS);
			mr = await request("GET", `${projectPath(repo)}/merge_requests/${number}`);
		}
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const state = mr === null ? null : stateOf(mr);
	if (state === null || !Number.isSafeInteger(mr.iid) || !SHA.test(mr.sha ?? "")) return null;
	const mergeable = state !== "open" ? null : mr.merge_status === "can_be_merged" ? "clean" : mr.merge_status === "cannot_be_merged" && mr.has_conflicts === true ? "conflict" : "unknown";
	const own = Number.isSafeInteger(mr.source_project_id) && mr.source_project_id === mr.target_project_id;
	let run = null;
	try {
		run = state === "open" ? await headPipelineOf({ request, repo, mr, sha: mr.sha }) : null;
	} catch (error) {
		if (!unreadable(error)) throw error;
	}
	return { etag: null, number: mr.iid, state, draft: isDraft(mr), head: mr.sha, branch: typeof mr.source_branch === "string" ? mr.source_branch : null, base: mr.target_branch ?? null, authorId: idOf(mr.author), headRepo: own ? String(repo).toLowerCase() : `project ${mr.source_project_id ?? "unknown"}`, mergeable, closedAt: state === "open" ? null : timeOf(mr.merged_at) ?? timeOf(mr.closed_at), title: typeof mr.title === "string" ? mr.title : null, openedBy: workLoginOf(mr.author?.username), labels: workLabelsOf(mr.labels), ...lifeOf(mr), ...(state === "merged" && { mergedBy: workLoginOf((mr.merge_user ?? mr.merged_by)?.username) }), pipeline: Number.isSafeInteger(run?.id) ? { id: run.id, status: run.status, source: run.source, ref: run.ref, web_url: run.web_url } : null };
}

/**
 * The merge request's review word, `reviewWordOf`'s rule over GitLab's two lists: who approved it (`approvals`, kept over a push on
 * the Free tier, and gone once taken back), and the reviewers asked for, whose `state` is `requested_changes` where they asked for
 * some. A reviewer who approves after that reads `approved` in both (measured).
 */
export async function reviewStateOf({ request, repo, number, exclude = [] }) {
	const mr = `${projectPath(repo)}/merge_requests/${number}`;
	try {
		const approvals = await request("GET", `${mr}/approvals`);
		const reviewers = await request("GET", `${mr}/reviewers`);
		if (!Array.isArray(approvals?.approved_by) || !Array.isArray(reviewers)) return null;
		const said = [...approvals.approved_by.map((a) => ({ by: idOf(a?.user), state: "APPROVED" })), ...reviewers.filter((r) => r?.state === "requested_changes").map((r) => ({ by: idOf(r.user), state: "CHANGES_REQUESTED" }))];
		return { etag: null, review: reviewWordOf(said, exclude) };
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/**
 * Why a job failed, as a conclusion follow-up.mjs knows: its own script, and its own time limit. Every other reason GitLab has (no
 * runner, a runner that broke, a quota, a dependency's artifact gone) says nothing is wrong with the change, and stays the word it is.
 */
const FAILURE_WORD = Object.freeze({ script_failure: "failure", job_execution_timeout: "timed_out" });
/** What a job or an outside status says, as a commit status' word, or null for one that says nothing: skipped after a failure, or a manual job nobody has to run. */
function jobWordOf(job, failed) {
	switch (job?.status) {
		case "success": return "success";
		case "failed": return job.allow_failure === true ? "success" : failed(job);
		case "canceled": return job.allow_failure === true ? null : "cancelled";
		case "skipped": return null;
		case "manual": return job.allow_failure === true ? null : "pending";
		default: return "pending";
	}
}

/**
 * The head's checks with their counts and the failed ones, GitHub's tally over GitLab's jobs. The pipelines counted are the newest of
 * each ref and source: a pipeline somebody ran again replaces the one before it. One of another source on the same ref (a person's Run
 * pipeline after a push) replaces it job by job: a job it ran as well is said by the newer, and one it did not run stands. `pipeline`, the
 * merge request's own (`lookPullRequestOf`), counts beside them where the list does not hold it. A CHECK IS A JOB, NAMED BY ITS STAGE AND NAME
 * (`test / unit`), which is the same from pipeline to pipeline; a pipeline's own number never is, and "never the same failures twice"
 * compares names. What the commit's statuses hold beside those jobs is an outside CI's, or a job that starts another pipeline: by its
 * name alone, since GitLab gives neither a stage there. An outside status belongs to the pipeline that stood when it was posted, and
 * nobody posts it again for the next one, so it counts whichever pipeline it is on.
 *
 * A pipeline none of whose jobs says why it ended as it did is said as one check, `pipeline`. A failed one with no job at all is a CI
 * file GitLab could not read (measured: no job, and `yaml_errors` null), and its own check of the file at that commit has the reason in
 * words: `startup_failure`, GitHub's word for a workflow that did not start. Anything else is `unknown`, a person's.
 */
export async function checkCountsOf({ request, repo, sha, pipeline = null }) {
	const unread = { etags: {}, state: "unreadable", names: [], passed: 0, failed: 0, pending: 0, failing: [] };
	const project = projectPath(repo);
	const statuses = [];
	try {
		const list = await allPages(request, `${project}/pipelines`, `sha=${encodeURIComponent(sha)}`);
		if (!Array.isArray(list)) return { ...unread, tooMany: true };
		const newest = new Map();
		for (const p of list) {
			if (!Number.isSafeInteger(p?.id)) return unread;
			const of = `${p.source} ${p.ref}`;
			if (!(newest.get(of)?.id > p.id)) newest.set(of, p);
		}
		if (Number.isSafeInteger(pipeline?.id) && !list.some((p) => p.id === pipeline.id)) newest.set(`the merge request's own ${pipeline.id}`, pipeline);
		const said = list.length === 0 ? [] : await allPages(request, `${project}/repository/commits/${encodeURIComponent(sha)}/statuses`);
		if (!Array.isArray(said)) return { ...unread, tooMany: true };
		const jobsOf = (p) => allPages(request, `${project}/pipelines/${p.id}/jobs`);
		const outsideOf = (p, jobs) => {
			const known = new Set(jobs.map((j) => j?.id));
			return said.filter((s) => s?.pipeline_id === p.id && !known.has(s.id)).map((s) => ({ context: String(s.name), state: jobWordOf(s, () => "failure"), target_url: s.target_url ?? p.web_url ?? null, description: s.description ?? null })).filter((s) => s.state !== null);
		};
		// What a newer pipeline of the same ref said already: the names of its jobs, and whether it passed as a whole.
		const newer = new Map();
		const outside = new Set();
		for (const p of [...newest.values()].sort((a, b) => b.id - a.id)) {
			const jobs = await jobsOf(p);
			if (!Array.isArray(jobs)) return { ...unread, tooMany: true };
			const own = [
				...jobs.map((j) => ({ context: `${j?.stage} / ${j?.name}`, state: jobWordOf(j, (job) => FAILURE_WORD[job.failure_reason] ?? job.failure_reason ?? "unknown"), target_url: j?.web_url ?? null, description: null })).filter((s) => s.state !== null),
				...outsideOf(p, jobs),
			];
			const word = Object.hasOwn(PIPELINE_STATE, p.status ?? "") ? PIPELINE_STATE[p.status] : "failed";
			const explained = word === "passed" ? own.length > 0 : own.some((s) => (word === "pending" ? s.state === "pending" : s.state !== "pending" && s.state !== "success"));
			const after = newer.get(p.ref) ?? { names: new Set(), passed: false };
			if (!explained && !after.passed) own.push({ context: "pipeline", target_url: p.web_url ?? null, ...(await pipelineItself(p, word, jobs.length === 0 && own.length === 0)) });
			for (const s of own) {
				if (after.names.has(s.context)) continue;
				statuses.push(s);
				outside.add(s.context);
			}
			newer.set(p.ref, { names: new Set([...after.names, ...own.map((s) => s.context)]), passed: after.passed || word === "passed" });
		}
		const counted = new Set([...newest.values()].map((p) => p.id));
		// What an outside CI said on a pipeline that was run again: asked only where something there did not pass.
		for (const p of list.filter((p) => !counted.has(p.id) && said.some((s) => s?.pipeline_id === p.id && s.status !== "success")).sort((a, b) => b.id - a.id)) {
			const jobs = await jobsOf(p);
			if (!Array.isArray(jobs)) return { ...unread, tooMany: true };
			for (const s of outsideOf(p, jobs)) {
				if (outside.has(s.context)) continue;
				statuses.push(s);
				outside.add(s.context);
			}
		}
	} catch (error) {
		if (unreadable(error)) return unread;
		throw error;
	}
	const tally = tallyChecks(null, { statuses });
	// The push's pipeline and the merge request's run the same jobs at the same head: a job that failed alike in both is told once, by the newest.
	const told = new Set();
	const failing = tally.failing.filter((c) => { const as = JSON.stringify([c.name, c.conclusion]); return !told.has(as) && told.add(as); });
	return { etags: {}, ...tally, failing };

	async function pipelineItself(p, word, empty) {
		if (word !== "failed") return { state: word === "passed" ? "success" : "pending", description: null };
		if (p.status !== "failed") return { state: p.status === "canceled" ? "cancelled" : p.status === "skipped" ? "skipped" : "unknown", description: null };
		if (!empty) return { state: "unknown", description: null };
		const file = await request("GET", `${project}/ci/lint?content_ref=${encodeURIComponent(sha)}`);
		const errors = file?.valid === false && Array.isArray(file.errors) ? file.errors.filter((e) => typeof e === "string") : [];
		return errors.length > 0 ? { state: "startup_failure", description: errors.join("\n") } : { state: "unknown", description: null };
	}
}

/** An issue's open or closed state, in GitHub's read's shape. GitLab keeps no reason for a close, so `closedAs` says `closed`. */
export async function itemStateOf({ request, repo, number }) {
	let issue;
	try {
		issue = await request("GET", `${projectPath(repo)}/issues/${number}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const state = issue?.state === "closed" ? "closed" : issue?.state === "opened" ? "open" : null;
	return state === null ? null : { etag: null, state, closedAt: state === "closed" ? timeOf(issue.closed_at) : null, closedAs: state === "closed" ? "closed" : null, labels: workLabelsOf(issue.labels), title: typeof issue.title === "string" ? issue.title : null, openedBy: workLoginOf(issue.author?.username), openedAt: timeOf(issue.created_at), said: saidStampOf(issue.user_notes_count, timeOf(issue.updated_at)) };
}

/** The id of the account that opened an issue, or null where GitLab did not say. */
export async function issueAuthorIdOf({ request, repo, number }) {
	try {
		return idOf((await request("GET", `${projectPath(repo)}/issues/${number}`))?.author);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** How many pages of the project's pushes are read for the last one to a branch; past them it is not known. */
export const GITLAB_PUSH_PAGES = 4;

/**
 * Who pushed the commit `head` to `branch`: the account's id, or null when that is not known. From the project's push events, newest
 * first, forced pushes included; the newest one on the branch must have left it at `head`. Measured: it is there within about half a
 * second of the push. One push that moves more than a few branches at once is filed under no branch, and is then not known.
 */
export async function pushedByOf({ request, repo, branch, head }) {
	try {
		for (let page = 1; page <= GITLAB_PUSH_PAGES; page += 1) {
			const data = await request("GET", `${projectPath(repo)}/events?action=pushed&per_page=${PAGE}&page=${page}`);
			if (!Array.isArray(data) || data.length === 0) return null;
			const last = data.find((e) => e?.push_data?.ref_type === "branch" && e.push_data.ref === branch);
			if (last === undefined) continue;
			return last.push_data.commit_to === head && Number.isSafeInteger(last.author_id) ? last.author_id : null;
		}
		return null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}
