/**
 * What the merge gate reads from GitHub (issue #834, `DES-DELEGATED-MERGE`): the pull request a run opened, what its
 * head changes, what the default branch requires, the head's checks, and whether an issue's author may write. Reads
 * only: no call here writes, approves or merges anything, and the `no automatic merge` scan holds this file to that.
 *
 * Everything is read from the forge, never from the job: the job's workspace is gone, and its agent could have written
 * any file it liked. `request` is an Octokit `request` for one installation token of the run's repository; `git` and
 * the askpass helper are the host clone's (`host-clone.mjs`), so the token reaches git only through the helper's env.
 *
 * Each read answers a value or `null` for "could not be read", and never throws for a forge's 403 or 404: the gate turns
 * a null into a reason word and leaves the pull request for a person. Anything else throws, and the gate's job retries.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAskpassHelper, defaultHostGit, hardenedCloneArgs, hostCloneEnvironment } from "./host-clone.mjs";

const split = (repo) => String(repo).split("/");
/** Each forge read's bound, and git's: a stalled answer must not hold the step, and the worker slot it runs in, for ever. */
export const MERGE_GATE_READ_MS = 30_000;
export const MERGE_GATE_GIT_MS = 120_000;
const bounded = () => ({ request: { signal: AbortSignal.timeout(MERGE_GATE_READ_MS) } });
const unreadable = (error) => error?.status === 403 || error?.status === 404;
const SHA = /^[0-9a-f]{40}$/;

/**
 * The open pull request whose head is `branch` on the run's own repository, or null when there is none, as
 * `{ number, head, base, authorId, draft }`. A fork's pull request of the same branch name is never it.
 */
export async function findJobPullRequest({ request, repo, branch }) {
	const [owner, name] = split(repo);
	let data;
	try {
		({ data } = await request("GET /repos/{owner}/{repo}/pulls", { owner, repo: name, head: `${owner}:${branch}`, state: "open", per_page: 10, ...bounded() }));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const own = (Array.isArray(data) ? data : []).filter((pr) => pr?.head?.ref === branch && pr?.head?.repo?.full_name?.toLowerCase() === String(repo).toLowerCase());
	if (own.length !== 1) return own.length === 0 ? null : { ambiguous: true };
	const pr = own[0];
	if (!Number.isSafeInteger(pr.number) || !SHA.test(pr.head?.sha ?? "")) return null;
	return { number: pr.number, head: pr.head.sha, base: pr.base?.ref ?? null, authorId: Number.isSafeInteger(pr.user?.id) ? pr.user.id : null, draft: pr.draft === true };
}

/** The repository's default branch, or null. */
export async function defaultBranchOf({ request, repo }) {
	const [owner, name] = split(repo);
	try {
		const { data } = await request("GET /repos/{owner}/{repo}", { owner, repo: name, ...bounded() });
		return typeof data?.default_branch === "string" && data.default_branch !== "" ? data.default_branch : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/**
 * The tip of `branch` on the run's repository (issue #1228), or null when the branch is gone or cannot be read. Read when
 * a run's record is written, after its container exited: what the run pushed, the head the gate then judges.
 */
export async function branchTipOf({ request, repo, branch }) {
	const [owner, name] = split(repo);
	try {
		const { data } = await request("GET /repos/{owner}/{repo}/branches/{branch}", { owner, repo: name, branch, ...bounded() });
		return SHA.test(data?.commit?.sha ?? "") ? data.commit.sha : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** The commit GitHub diffs a pull request against, `merge_base_commit` of `base...head`, or null. */
export async function mergeBaseOf({ request, repo, base, head }) {
	const [owner, name] = split(repo);
	try {
		const { data } = await request("GET /repos/{owner}/{repo}/compare/{basehead}", { owner, repo: name, basehead: `${base}...${head}`, per_page: 1, ...bounded() });
		const sha = data?.merge_base_commit?.sha;
		return SHA.test(sha ?? "") ? sha : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/**
 * What the default branch requires, from its ACTIVE rulesets (`GET /rules/branches/{branch}`, Metadata: read, which every
 * token has): `{ approvals, dismissStale, lastPush, checks }`, each null where no ruleset says. A classic protection
 * rule is read only with Administration: read, which a job's App never has, so it answers nulls here and the merge
 * identity reads it when merging is built.
 */
export async function branchRequirementsOf({ request, repo, branch }) {
	const [owner, name] = split(repo);
	let data;
	try {
		({ data } = await request("GET /repos/{owner}/{repo}/rules/branches/{branch}", { owner, repo: name, branch, per_page: 100, ...bounded() }));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const rules = Array.isArray(data) ? data : [];
	const reviews = rules.filter((r) => r?.type === "pull_request").map((r) => r.parameters ?? {});
	const checks = rules.filter((r) => r?.type === "required_status_checks").flatMap((r) => Array.isArray(r.parameters?.required_status_checks) ? r.parameters.required_status_checks : []);
	const approvals = reviews.length === 0 ? null : Math.max(...reviews.map((p) => Number.isSafeInteger(p.required_approving_review_count) ? p.required_approving_review_count : 0));
	return {
		approvals,
		dismissStale: reviews.length === 0 ? null : reviews.some((p) => p.dismiss_stale_reviews_on_push === true),
		lastPush: reviews.length === 0 ? null : reviews.some((p) => p.require_last_push_approval === true),
		codeOwners: reviews.length === 0 ? null : reviews.some((p) => p.require_code_owner_review === true),
		checks: checks.length === 0 ? null : [...new Set(checks.map((c) => c?.context).filter((c) => typeof c === "string" && c !== ""))].sort(),
	};
}

/**
 * What a CLASSIC protection rule on the branch requires (issue #834), read with the merge identity's Administration: read:
 * the same shape as `branchRequirementsOf`. No rule (404) requires nothing; a refusal (403) is null, unknown.
 */
export async function classicProtectionOf({ request, repo, branch }) {
	const [owner, name] = split(repo);
	let data;
	try {
		({ data } = await request("GET /repos/{owner}/{repo}/branches/{branch}/protection", { owner, repo: name, branch, ...bounded() }));
	} catch (error) {
		if (error?.status === 404) return { approvals: 0, dismissStale: false, lastPush: false, codeOwners: false, checks: null };
		if (error?.status === 403) return null;
		throw error;
	}
	const reviews = data?.required_pull_request_reviews ?? null;
	const status = data?.required_status_checks ?? null;
	const contexts = [...(Array.isArray(status?.contexts) ? status.contexts : []), ...(Array.isArray(status?.checks) ? status.checks.map((c) => c?.context) : [])].filter((c) => typeof c === "string" && c !== "");
	return {
		approvals: reviews === null ? 0 : Number.isSafeInteger(reviews.required_approving_review_count) ? reviews.required_approving_review_count : 0,
		dismissStale: reviews?.dismiss_stale_reviews === true,
		lastPush: reviews?.require_last_push_approval === true,
		codeOwners: reviews?.require_code_owner_reviews === true,
		checks: contexts.length === 0 ? null : [...new Set(contexts)].sort(),
	};
}

/** The stricter of two requirement sets (rulesets and a classic rule both apply): null where neither says. */
export function strictestRequirements(a, b) {
	if (a === null || a === undefined) return b ?? null;
	if (b === null || b === undefined) return a;
	const most = (x, y) => (x === null ? y : y === null ? x : Math.max(x, y));
	const any = (x, y) => (x === null && y === null ? null : x === true || y === true);
	const checks = [...new Set([...(a.checks ?? []), ...(b.checks ?? [])])].sort();
	return { approvals: most(a.approvals, b.approvals), dismissStale: any(a.dismissStale, b.dismissStale), lastPush: any(a.lastPush, b.lastPush), codeOwners: any(a.codeOwners ?? null, b.codeOwners ?? null), checks: checks.length === 0 ? null : checks };
}

const PASSED = new Set(["success", "neutral", "skipped"]);

/**
 * The head commit's checks: `{ state, names }`, `state` one of `passed`, `pending`, `failed`, `none` (nothing reported)
 * or `unreadable`, and `names` the checks it counted. With `required` (the contexts a ruleset names) only those count,
 * and one not reported yet is pending. Without, every check run and status reported on the commit counts, each by its
 * worst state, and a page short of every check run is unreadable. Check runs need Checks: read and statuses Commit
 * statuses: read.
 */
export async function checksStateOf({ request, repo, sha, required = null }) {
	const [owner, name] = split(repo);
	let runs;
	let statuses;
	try {
		({ data: runs } = await request("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", { owner, repo: name, ref: sha, per_page: 100, ...bounded() }));
		({ data: statuses } = await request("GET /repos/{owner}/{repo}/commits/{ref}/status", { owner, repo: name, ref: sha, per_page: 100, ...bounded() }));
	} catch (error) {
		if (unreadable(error)) return { state: "unreadable", names: [] };
		throw error;
	}
	const list = Array.isArray(runs?.check_runs) ? runs.check_runs : [];
	// A page that does not hold every check run is not every check: the rest are unknown, never passed.
	if (Number.isSafeInteger(runs?.total_count) && runs.total_count > list.length) return { state: "unreadable", names: [] };
	// The WORST state of each name: two workflows may each have a job named `test`, and a later success must not hide a
	// failure, nor a finished run one still going.
	const seen = new Map();
	const worse = (a, b) => (a === "failed" || b === "failed" ? "failed" : a === "pending" || b === "pending" ? "pending" : "passed");
	const note = (name, state) => seen.set(name, seen.has(name) ? worse(seen.get(name), state) : state);
	for (const run of list) {
		if (typeof run?.name !== "string") continue;
		note(run.name, run.status !== "completed" ? "pending" : PASSED.has(run.conclusion) ? "passed" : "failed");
	}
	for (const status of Array.isArray(statuses?.statuses) ? statuses.statuses : []) {
		if (typeof status?.context !== "string") continue;
		note(status.context, status.state === "success" ? "passed" : status.state === "pending" ? "pending" : "failed");
	}
	const names = Array.isArray(required) ? [...required] : [...seen.keys()].sort();
	const counted = names.map((context) => seen.get(context) ?? "pending");
	const state = counted.length === 0 ? "none" : counted.includes("failed") ? "failed" : counted.includes("pending") ? "pending" : "passed";
	return { state, names };
}

/** Whether issue `number`'s author may write to the repository (admin, maintain or write), or null when unread. */
export async function issueAuthorCanWrite({ request, repo, number }) {
	const [owner, name] = split(repo);
	try {
		const { data: issue } = await request("GET /repos/{owner}/{repo}/issues/{issue_number}", { owner, repo: name, issue_number: number, ...bounded() });
		const login = issue?.user?.login;
		if (typeof login !== "string" || login === "") return null;
		const { data } = await request("GET /repos/{owner}/{repo}/collaborators/{username}/permission", { owner, repo: name, username: login, ...bounded() });
		return ["admin", "maintain", "write"].includes(data?.permission);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** A pull request's state for the agreement reads: `{ merged, closed, head }`, or null. */
export async function pullRequestStateOf({ request, repo, number }) {
	const [owner, name] = split(repo);
	try {
		const { data } = await request("GET /repos/{owner}/{repo}/pulls/{pull_number}", { owner, repo: name, pull_number: number, ...bounded() });
		return { merged: data?.merged === true, closed: data?.state === "closed", head: SHA.test(data?.head?.sha ?? "") ? data.head.sha : null, mergeCommit: data?.merged === true && SHA.test(data?.merge_commit_sha ?? "") ? data.merge_commit_sha : null };
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** One `git diff --raw -z` stream as `{ status, srcMode, dstMode, path, from? }` records. */
export function parseRawDiff(text) {
	const parts = String(text).split("\0");
	const out = [];
	for (let i = 0; i < parts.length; i++) {
		const head = parts[i];
		if (head === "") continue;
		const m = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])(\d*)$/.exec(head);
		if (!m) throw Object.assign(new Error("git diff --raw output did not parse"), { code: "DIFF_PARSE" });
		const status = m[3];
		if (status === "R" || status === "C") {
			out.push({ status, srcMode: m[1], dstMode: m[2], from: parts[i + 1], path: parts[i + 2] });
			i += 2;
		} else {
			out.push({ status, srcMode: m[1], dstMode: m[2], path: parts[i + 1] });
			i += 1;
		}
	}
	return out;
}

/**
 * One `git diff --numstat -z` stream as `{ lines, binary }`: the lines added and deleted, and how many files git counted
 * as binary (`-`), whose lines it does not count. A text file with one NUL byte is one of those, so the gate leaves any
 * binary change for a person rather than counting it as none.
 */
export function parseNumstat(text) {
	const parts = String(text).split("\0");
	let lines = 0;
	let binary = 0;
	for (let i = 0; i < parts.length; i++) {
		const rec = parts[i];
		if (rec === "") continue;
		const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(rec);
		if (!m) throw Object.assign(new Error("git diff --numstat output did not parse"), { code: "DIFF_PARSE" });
		if (m[3] === "") i += 2;
		if (m[1] === "-" || m[2] === "-") binary += 1;
		lines += (m[1] === "-" ? 0 : Number(m[1])) + (m[2] === "-" ? 0 : Number(m[2]));
	}
	return { lines, binary };
}

/**
 * What `head` changes against `base`, read by the worker's own git from the forge: `{ changes, lines }`. Two commits are
 * fetched, each at depth 1 into a scratch bare repository the read removes, so only their trees are compared. The
 * token reaches git through the askpass helper's env alone; no working tree is ever checked out, so no attribute,
 * filter or hook of the repository runs.
 */
export async function readChangeSet({ repo, base, head, token, git = defaultHostGit, askpass = createAskpassHelper, env = process.env, remoteUrl = `https://github.com/${repo}.git`, tmp = tmpdir() }) {
	if (!SHA.test(base) || !SHA.test(head)) throw new Error("readChangeSet takes two full commit ids");
	const dir = mkdtempSync(join(tmp, "pi-merge-gate-"));
	let helper = null;
	try {
		helper = askpass();
		const home = join(dir, "home");
		// env-internal PATH: the worker's own search path, so the scratch git finds its helpers (`git-upload-pack`).
		const clean = hostCloneEnvironment({ home, path: env.PATH });
		await git(dir, hardenedCloneArgs(["init", "--bare", "-q", "repo.git"]), { env: clean, timeout: MERGE_GATE_GIT_MS });
		const gitDir = join(dir, "repo.git");
		const netEnv = { ...clean, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: helper.path, GIT_ASKPASS_TOKEN: token };
		await git(gitDir, hardenedCloneArgs(["fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", remoteUrl, base, head]), { env: netEnv, timeout: MERGE_GATE_GIT_MS });
		const raw = await git(gitDir, hardenedCloneArgs(["diff", "--raw", "-z", "-M", "--no-ext-diff", "--no-textconv", base, head]), { env: clean, timeout: MERGE_GATE_GIT_MS });
		const numstat = await git(gitDir, hardenedCloneArgs(["diff", "--numstat", "-z", "-M", "--no-ext-diff", "--no-textconv", base, head]), { env: clean, timeout: MERGE_GATE_GIT_MS });
		return { changes: parseRawDiff(raw), ...parseNumstat(numstat) };
	} finally {
		if (helper !== null) rmSync(helper.dir, { recursive: true, force: true });
		rmSync(dir, { recursive: true, force: true });
	}
}
