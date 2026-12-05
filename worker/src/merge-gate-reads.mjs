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
		({ data } = await request("GET /repos/{owner}/{repo}/pulls", { owner, repo: name, head: `${owner}:${branch}`, state: "open", per_page: 10 }));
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
		const { data } = await request("GET /repos/{owner}/{repo}", { owner, repo: name });
		return typeof data?.default_branch === "string" && data.default_branch !== "" ? data.default_branch : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** The commit GitHub diffs a pull request against, `merge_base_commit` of `base...head`, or null. */
export async function mergeBaseOf({ request, repo, base, head }) {
	const [owner, name] = split(repo);
	try {
		const { data } = await request("GET /repos/{owner}/{repo}/compare/{basehead}", { owner, repo: name, basehead: `${base}...${head}`, per_page: 1 });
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
		({ data } = await request("GET /repos/{owner}/{repo}/rules/branches/{branch}", { owner, repo: name, branch, per_page: 100 }));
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
		checks: checks.length === 0 ? null : [...new Set(checks.map((c) => c?.context).filter((c) => typeof c === "string" && c !== ""))].sort(),
	};
}

const PASSED = new Set(["success", "neutral", "skipped"]);

/**
 * The head commit's checks, as one word: `passed`, `pending`, `failed`, `none` (nothing reported) or `unreadable`. With
 * `required` (the contexts a ruleset names) only those count, and one not reported yet is pending. Without, every check
 * run and status reported on the commit counts. Check runs need Checks: read and statuses Commit statuses: read.
 */
export async function checksStateOf({ request, repo, sha, required = null }) {
	const [owner, name] = split(repo);
	let runs;
	let statuses;
	try {
		({ data: runs } = await request("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", { owner, repo: name, ref: sha, per_page: 100 }));
		({ data: statuses } = await request("GET /repos/{owner}/{repo}/commits/{ref}/status", { owner, repo: name, ref: sha, per_page: 100 }));
	} catch (error) {
		if (unreadable(error)) return "unreadable";
		throw error;
	}
	const seen = new Map();
	for (const run of Array.isArray(runs?.check_runs) ? runs.check_runs : []) {
		if (typeof run?.name !== "string") continue;
		seen.set(run.name, run.status !== "completed" ? "pending" : PASSED.has(run.conclusion) ? "passed" : "failed");
	}
	for (const status of Array.isArray(statuses?.statuses) ? statuses.statuses : []) {
		if (typeof status?.context !== "string" || seen.has(status.context)) continue;
		seen.set(status.context, status.state === "success" ? "passed" : status.state === "pending" ? "pending" : "failed");
	}
	const counted = Array.isArray(required) ? required.map((context) => seen.get(context) ?? "pending") : [...seen.values()];
	if (counted.length === 0) return "none";
	if (counted.includes("failed")) return "failed";
	if (counted.includes("pending")) return "pending";
	return "passed";
}

/** Whether issue `number`'s author may write to the repository (admin, maintain or write), or null when unread. */
export async function issueAuthorCanWrite({ request, repo, number }) {
	const [owner, name] = split(repo);
	try {
		const { data: issue } = await request("GET /repos/{owner}/{repo}/issues/{issue_number}", { owner, repo: name, issue_number: number });
		const login = issue?.user?.login;
		if (typeof login !== "string" || login === "") return null;
		const { data } = await request("GET /repos/{owner}/{repo}/collaborators/{username}/permission", { owner, repo: name, username: login });
		return ["admin", "maintain", "write"].includes(data?.permission);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** A pull request's state for the agreement reads: `{ merged, closed }`, or null. */
export async function pullRequestStateOf({ request, repo, number }) {
	const [owner, name] = split(repo);
	try {
		const { data } = await request("GET /repos/{owner}/{repo}/pulls/{pull_number}", { owner, repo: name, pull_number: number });
		return { merged: data?.merged === true, closed: data?.state === "closed" };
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

/** One `git diff --numstat -z` stream as the total lines added and deleted; a binary file (`-`) counts none. */
export function parseNumstatLines(text) {
	const parts = String(text).split("\0");
	let lines = 0;
	for (let i = 0; i < parts.length; i++) {
		const rec = parts[i];
		if (rec === "") continue;
		const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(rec);
		if (!m) throw Object.assign(new Error("git diff --numstat output did not parse"), { code: "DIFF_PARSE" });
		if (m[3] === "") i += 2;
		lines += (m[1] === "-" ? 0 : Number(m[1])) + (m[2] === "-" ? 0 : Number(m[2]));
	}
	return lines;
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
	const helper = askpass();
	try {
		const home = join(dir, "home");
		// env-internal PATH: the worker's own search path, so the scratch git finds its helpers (`git-upload-pack`).
		const clean = hostCloneEnvironment({ home, path: env.PATH });
		await git(dir, hardenedCloneArgs(["init", "--bare", "-q", "repo.git"]), { env: clean });
		const gitDir = join(dir, "repo.git");
		const netEnv = { ...clean, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: helper.path, GIT_ASKPASS_TOKEN: token };
		await git(gitDir, hardenedCloneArgs(["fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", remoteUrl, base, head]), { env: netEnv });
		const raw = await git(gitDir, hardenedCloneArgs(["diff", "--raw", "-z", "-M", "--no-ext-diff", "--no-textconv", base, head]), { env: clean });
		const numstat = await git(gitDir, hardenedCloneArgs(["diff", "--numstat", "-z", "-M", "--no-ext-diff", "--no-textconv", base, head]), { env: clean });
		return { changes: parseRawDiff(raw), lines: parseNumstatLines(numstat) };
	} finally {
		rmSync(helper.dir, { recursive: true, force: true });
		rmSync(dir, { recursive: true, force: true });
	}
}
