/**
 * What a test of main asks of a forge (issue #1581): the changes merged since the last look, the open ones, a commit status, the words and
 * the state of the task that fixes main, and the pull request that takes a merge out again. GitHub and Forgejo, `AFTER_MERGE_FORGES`.
 *
 * The reads answer null where the forge did not let us read; anything else that fails throws, and the look is tried again. Written from the
 * two documented REST APIs; Forgejo's are run in the lab, GitHub's against recorded answers.
 */
import { MERGE_GATE_READ_MS } from "./merge-gate-reads.mjs";
import { APPLY_AUTHOR, makeCommit, takeBackTree } from "./protected-apply.mjs";
import { fetchCommits, parseTreeDiff, withScratchRepo } from "./protected-patch.mjs";

/** The name of the status this puts on a pull request. It is no check: no reader of checks counts it (merge-gate-reads.mjs). */
export { MAIN_STATUS_CONTEXT } from "./merge-gate-reads.mjs";
import { MAIN_STATUS_CONTEXT } from "./merge-gate-reads.mjs";

export const MAIN_PULLS_PAGE = 50;
/** What the GitHub App's token must hold for a status; every other write here is a task's (`CLOSE_GITHUB_PERMISSIONS`). */
export const STATUS_GITHUB_PERMISSIONS = Object.freeze({ statuses: "write", metadata: "read" });
export const TASK_GITHUB_PERMISSIONS = Object.freeze({ issues: "write", metadata: "read" });
export const TAKE_OUT_GITHUB_PERMISSIONS = Object.freeze({ contents: "write", pull_requests: "write", metadata: "read" });

const SHA = /^[0-9a-f]{40}$/;
const split = (repo) => { const [owner, name] = String(repo).split("/"); return { owner, name }; };
const unreadable = (error) => error?.status === 403 || error?.status === 404;
const timeOf = (text) => (typeof text === "string" && Number.isFinite(Date.parse(text)) ? Date.parse(text) : null);
const bounded = () => ({ request: { signal: AbortSignal.timeout(MERGE_GATE_READ_MS) } });
const path = (repo) => { const { owner, name } = split(repo); return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`; };

const mergedOf = (list, { branch, since }) => list
	.filter((pr) => Number.isSafeInteger(pr?.number) && pr.base?.ref === branch && timeOf(pr.merged_at) !== null && timeOf(pr.merged_at) >= since)
	.map((pr) => ({ number: pr.number, title: String(pr.title ?? "").replace(/\s+/gu, " ").trim().slice(0, 200), by: typeof pr.user?.login === "string" ? pr.user.login.slice(0, 100) : null, at: timeOf(pr.merged_at), sha: SHA.test(pr.merge_commit_sha ?? "") ? pr.merge_commit_sha : null, changedFiles: Number.isSafeInteger(pr.changed_files) ? pr.changed_files : null }))
	.sort((a, b) => b.at - a.at);
const openOf = (list, branch, repo) => list.filter((pr) => Number.isSafeInteger(pr?.number) && pr.base?.ref === branch && SHA.test(pr.head?.sha ?? "")).map((pr) => ({ number: pr.number, head: pr.head.sha, branch: pr.head.ref ?? null, own: String(pr.head.repo?.full_name ?? "").toLowerCase() === String(repo).toLowerCase(), changedFiles: Number.isSafeInteger(pr.changed_files) ? pr.changed_files : null }));

const github = {
	async pulls(request, repo, state, branch) {
		const { owner, name } = split(repo);
		const { data } = await request("GET /repos/{owner}/{repo}/pulls", { owner, repo: name, state, base: branch, sort: state === "open" ? "created" : "updated", direction: "desc", per_page: MAIN_PULLS_PAGE, ...bounded() });
		return data;
	},
	async commits(request, repo, number) {
		const { owner, name } = split(repo);
		const { data } = await request("GET /repos/{owner}/{repo}/pulls/{pull_number}/commits", { owner, repo: name, pull_number: number, per_page: MAIN_PULLS_PAGE, ...bounded() });
		return data;
	},
	async setStatus(request, repo, sha, body) {
		const { owner, name } = split(repo);
		await request("POST /repos/{owner}/{repo}/statuses/{sha}", { owner, repo: name, sha, ...body });
	},
	async comment(request, repo, number, body) {
		const { owner, name } = split(repo);
		await request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", { owner, repo: name, issue_number: number, body });
	},
	async setOpen(request, repo, number, open) {
		const { owner, name } = split(repo);
		await request("PATCH /repos/{owner}/{repo}/issues/{issue_number}", { owner, repo: name, issue_number: number, ...(open ? { state: "open" } : { state: "closed", state_reason: "completed" }) });
	},
	async openPull(request, repo, { title, body, head, base }) {
		const { owner, name } = split(repo);
		const { data } = await request("POST /repos/{owner}/{repo}/pulls", { owner, repo: name, title, body, head, base });
		return data;
	},
};
const forgejo = {
	async pulls(request, repo, state) {
		return request("GET", `${path(repo)}/pulls?state=${state}&sort=${state === "open" ? "newest" : "recentupdate"}&limit=${MAIN_PULLS_PAGE}`);
	},
	setStatus: (request, repo, sha, body) => request("POST", `${path(repo)}/statuses/${sha}`, body),
	commits: (request, repo, number) => request("GET", `${path(repo)}/pulls/${number}/commits?limit=${MAIN_PULLS_PAGE}&stat=false&files=false&verification=false`),
	comment: (request, repo, number, body) => request("POST", `${path(repo)}/issues/${number}/comments`, { body }),
	setOpen: (request, repo, number, open) => request("PATCH", `${path(repo)}/issues/${number}`, { state: open ? "open" : "closed" }),
	openPull: (request, repo, pull) => request("POST", `${path(repo)}/pulls`, pull),
};
const FORGES = Object.freeze({ github, forgejo });

/** The changes merged into `branch` from `since` on, newest first, or null when unread. */
export async function mergedSince({ kind, request, repo, branch, since }) {
	try {
		const list = await FORGES[kind].pulls(request, repo, "closed", branch);
		return Array.isArray(list) ? mergedOf(list, { branch, since }) : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** The open pull requests into `branch`, the newest page, `[{ number, head, branch, own }]`, or null when unread. `own`: its branch is in this repository. A fork may name its branch as ours. */
export async function openInto({ kind, request, repo, branch }) {
	try {
		const list = await FORGES[kind].pulls(request, repo, "open", branch);
		return Array.isArray(list) ? openOf(list, branch, repo) : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** `state` is `success` or `failure`; `description` one short line. */
export const setMainStatus = ({ kind, request, repo, sha, state, description }) => FORGES[kind].setStatus(request, repo, sha, { state, context: MAIN_STATUS_CONTEXT, description: description.slice(0, 140) });
export const commentOnTask = ({ kind, request, repo, number, body }) => FORGES[kind].comment(request, repo, number, body);
export const setTaskOpen = ({ kind, request, repo, number, open }) => FORGES[kind].setOpen(request, repo, number, open);

/** The branch that takes a merge out: one a merge and a try, under the jobs' own `pi/`. */
export const takeOutBranch = (number, sha) => `pi/take-out-${number}-${sha.slice(0, 7)}`;

/** The commits of pull request `number`, `[{ sha, at, email }]` by who wrote each and when, or null where they could not be read or are more than one page. */
export async function commitsOf({ kind, request, repo, number }) {
	try {
		const list = await FORGES[kind].commits(request, repo, number);
		if (!Array.isArray(list) || list.length === 0 || list.length >= MAIN_PULLS_PAGE) return null;
		return list.map((c) => ({ sha: c?.sha ?? null, at: Date.parse(c?.commit?.author?.date ?? ""), email: c?.commit?.author?.email ?? null }));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/**
 * Push a branch on which the merged change `merge` (`{ number, sha, files }`) is undone on `tip`, each of its files as it was before it:
 * `{ branch, commit }`, or `{ refused }` with why it is a person's to do: `changed-since` where a file changed again after the merge, and
 * `not-one-commit` where that commit is not known to be all the pull request changed. `commits` are the pull request's own (`commitsOf`): one of
 * several that stands on main as it was written was rebased or moved there, so the others are commits of their own. A squash and a merge commit are
 * written by the forge, at the merge.
 */
export async function pushTakeOut({ remoteUrl, token, tip, merge, commits, at, scratch = withScratchRepo }) {
	if (!SHA.test(tip) || !SHA.test(merge.sha ?? "") || !Array.isArray(merge.files) || !Array.isArray(commits)) return { refused: "not-one-commit" };
	return scratch({ remoteUrl, token }, async (repo) => {
		await fetchCommits(repo, [merge.sha], { depth: 2 });
		const parent = await repo.text(["rev-parse", "--verify", `${merge.sha}^1`]);
		const [written, email] = (await repo.text(["show", "-s", "--format=%at%n%ae", merge.sha])).split("\n");
		if (commits.length > 1 && commits.some((c) => c.sha === merge.sha || (c.at === Number(written) * 1000 && c.email === email))) return { refused: "not-one-commit" };
		const files = parseTreeDiff(await repo.git(["diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-abbrev", parent, merge.sha]));
		if (files.length === 0 || files.length !== new Set(merge.files).size || files.some((f) => !merge.files.includes(f.path))) return { refused: "not-one-commit" };
		const tree = await takeBackTree(repo, { tip, parent, files });
		if (tree === null) return { refused: "changed-since" };
		const branch = takeOutBranch(merge.number, merge.sha);
		const commit = await makeCommit(repo, { tree, parent: tip, message: `Take out a merged change\n\nMain fails since it was merged. It undoes ${merge.sha.slice(0, 7)}.\n`, at });
		// The branch must not be there, or be what an earlier try pushed.
		const there = String(await repo.net(["ls-remote", "--refs", remoteUrl, `refs/heads/${branch}`])).trim().split(/\s+/)[0];
		if (there !== commit) await repo.net(["push", "--porcelain", "--no-verify", "--no-follow-tags", "--recurse-submodules=no", `--force-with-lease=refs/heads/${branch}:${there}`, remoteUrl, `${commit}:refs/heads/${branch}`]);
		return { branch, commit, by: APPLY_AUTHOR.name };
	});
}

/** A forge's answer that the task is not there any more. */
export const taskGone = (error) => error?.status === 404 || error?.status === 410;

/** Open the pull request a person merges, its number: the one an earlier try opened from that branch, where it is open still. */
export async function openTakeOut({ kind, request, repo, title, body, head, base }) {
	const there = (await openInto({ kind, request, repo, branch: base }))?.find((pr) => pr.own && pr.branch === head);
	if (there !== undefined) return there.number;
	const made = await FORGES[kind].openPull(request, repo, { title, body, head, base });
	if (!Number.isSafeInteger(made?.number)) throw new Error("the forge named no pull request");
	return made.number;
}

/** Take `merge` out of the branch as `state` last saw it: `{ branch, pullRequest }` for a person to merge, or `{ refused }` (`pushTakeOut`). */
export async function takeOutMerge({ kind, request, repo, remoteUrl, token, state, merge, words }) {
	const commits = await commitsOf({ kind, request, repo, number: merge.number });
	const pushed = await pushTakeOut({ remoteUrl, token, tip: state.seen.sha, merge, commits, at: state.tested.at });
	if (pushed.refused) return pushed;
	return { branch: pushed.branch, pullRequest: await openTakeOut({ kind, request, repo, head: pushed.branch, base: state.branch, ...words }) };
}
