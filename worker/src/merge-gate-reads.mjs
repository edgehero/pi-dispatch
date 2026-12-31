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
import { saidStampOf, workLabelsOf, workLoginOf } from "./work-record.mjs";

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

/** How many commits came in on the way from commit `from` to commit `to` (issue #1567), or null where the forge does not say. */
export async function commitsBetweenOf({ request, repo, from, to }) {
	const count = (n) => (Number.isSafeInteger(n) && n > 0 ? n : null);
	try {
		const [owner, name] = split(repo);
		const { data } = await request("GET /repos/{owner}/{repo}/compare/{basehead}", { owner, repo: name, basehead: `${from}...${to}`, per_page: 1, ...bounded() });
		return count(data?.total_commits);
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
/** A Forgejo Actions job that was skipped passes as a status, and says so in its note alone. */
const SKIPPED_NOTE = /^(?:has been )?skipped\.?$/iu;

/**
 * The status an After a merge automation puts on an open pull request (issue #1581), which says whether the default branch works. It is a
 * word about another commit and no check of this one, so no reader counts it: counted, it would send the job back to a pull request
 * nothing is wrong with, and leave a change the gate only holds for a while. A rule of the branch that asks for it is the forge's to hold.
 */
export const MAIN_STATUS_CONTEXT = "pi-dispatch/main";
export const withoutMain = (required) => (Array.isArray(required) ? required.filter((name) => name !== MAIN_STATUS_CONTEXT) : required);

/**
 * The head commit's checks: `{ state, names }`, `state` one of `passed`, `pending`, `failed`, `none` (nothing reported)
 * or `unreadable`, and `names` the checks it counted. With `required` (the contexts a ruleset names) only those count,
 * and one not reported yet is pending. Without, every check run and status reported on the commit counts, each by its
 * worst state, and a page short of every check run or of every status is unreadable. Check runs need Checks: read and statuses Commit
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
	const { state, names } = tallyChecks(runs, statuses, required);
	return { state, names };
}

/**
 * The tally behind `checksStateOf`: the state, the names, how many passed, failed and are pending, and each failed one as
 * `{ name, conclusion, url, summary }`; `tooMany` where there are more than one read holds. Issue #1309's work look reads the counts ("2 of 9 failed") and the failed ones;
 * the gate reads only the state and the names, as it always has. Where one failed, `good` names the ones that did pass and `waiting` the ones
 * that did not end yet (issue #1668): beside a failure, a name that did not fail is not a name that passed.
 */
export function tallyChecks(runs, statuses, required = null) {
	required = withoutMain(required);
	const list = Array.isArray(runs?.check_runs) ? runs.check_runs : [];
	const said = Array.isArray(statuses?.statuses) ? statuses.statuses : [];
	// A page that does not hold every check run, or every commit status (issue #1431), is not every check: the rest are
	// unknown, never passed. Forgejo's `total_count` counts the page, so its read hands none over and reads to the end itself.
	const short = (total, got) => Number.isSafeInteger(total) && total > got.length;
	if (short(runs?.total_count, list) || short(statuses?.total_count, said)) return { state: "unreadable", names: [], passed: 0, failed: 0, pending: 0, failing: [], tooMany: true };
	// The WORST state of each name: two workflows may each have a job named `test`, and a later success must not hide a
	// failure, nor a finished run one still going.
	const seen = new Map();
	const worse = (a, b) => (a === "failed" || b === "failed" ? "failed" : a === "pending" || b === "pending" ? "pending" : "passed");
	// Issue #1309 part 3: each failed check with its conclusion, link and own note, what a follow-up is judged and told by.
	// One entry per run that failed, not per name: two failures of one name may have ended in two ways.
	const failing = [];
	// Issue #1581: the names that only ever said they had nothing to judge (skipped, neutral). They pass, and prove nothing.
	const proved = new Set();
	const note = (name, state, failed, judged = true) => {
		if (state === "passed" && judged) proved.add(name);
		seen.set(name, seen.has(name) ? worse(seen.get(name), state) : state);
		if (state === "failed") failing.push({ name, ...failed });
	};
	for (const run of list) {
		if (typeof run?.name !== "string") continue;
		note(run.name, run.status !== "completed" ? "pending" : PASSED.has(run.conclusion) ? "passed" : "failed", { conclusion: typeof run.conclusion === "string" ? run.conclusion : "unknown", url: run.details_url ?? run.html_url ?? null, summary: [run.output?.title, run.output?.summary].filter((t) => typeof t === "string" && t.trim() !== "").join("\n") || null }, run.conclusion === "success");
	}
	for (const status of said) {
		if (typeof status?.context !== "string" || status.context === MAIN_STATUS_CONTEXT) continue;
		note(status.context, status.state === "success" ? "passed" : status.state === "pending" ? "pending" : "failed", { conclusion: typeof status.state === "string" ? status.state : "unknown", url: status.target_url ?? null, summary: status.description ?? null }, !SKIPPED_NOTE.test(status.description ?? ""));
	}
	const names = Array.isArray(required) ? [...required] : [...seen.keys()].sort();
	const counted = names.map((context) => seen.get(context) ?? "pending");
	const state = counted.length === 0 ? "none" : counted.includes("failed") ? "failed" : counted.includes("pending") ? "pending" : "passed";
	const count = (word) => counted.filter((c) => c === word).length;
	const good = names.filter((name) => seen.get(name) === "passed" && proved.has(name));
	const waiting = names.filter((name) => (seen.get(name) ?? "pending") === "pending");
	return { ...(state === "failed" && good.length > 0 && { good }), ...(state === "failed" && waiting.length > 0 && { waiting }), state, names, passed: count("passed"), failed: count("failed"), pending: count("pending"), failing, ...(state === "passed" && names.some((name) => !proved.has(name)) && { unproved: names.filter((name) => !proved.has(name)) }) };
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

/** The id of the account that opened an issue, or null where the forge did not say (issue #1358). */
export async function issueAuthorIdOf({ request, repo, number }) {
	const [owner, name] = split(repo);
	try {
		const { data } = await request("GET /repos/{owner}/{repo}/issues/{issue_number}", { owner, repo: name, issue_number: number, ...bounded() });
		return Number.isSafeInteger(data?.user?.id) ? data.user.id : null;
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
		const m = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])(\d*)$/.exec(head);
		if (!m) throw Object.assign(new Error("git diff --raw output did not parse"), { code: "DIFF_PARSE" });
		const status = m[5];
		// Issue #1571: each side's blob, only where git wrote it whole: what a person approved is compared by it.
		const blobs = SHA.test(m[3]) && SHA.test(m[4]) ? { srcBlob: m[3], dstBlob: m[4] } : {};
		if (status === "R" || status === "C") {
			out.push({ status, srcMode: m[1], dstMode: m[2], from: parts[i + 1], path: parts[i + 2], ...blobs });
			i += 2;
		} else {
			out.push({ status, srcMode: m[1], dstMode: m[2], path: parts[i + 1], ...blobs });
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
		const raw = await git(gitDir, hardenedCloneArgs(["diff", "--raw", "--no-abbrev", "-z", "-M", "--no-ext-diff", "--no-textconv", base, head]), { env: clean, timeout: MERGE_GATE_GIT_MS });
		const numstat = await git(gitDir, hardenedCloneArgs(["diff", "--numstat", "-z", "-M", "--no-ext-diff", "--no-textconv", base, head]), { env: clean, timeout: MERGE_GATE_GIT_MS });
		return { changes: parseRawDiff(raw), ...parseNumstat(numstat) };
	} finally {
		if (helper !== null) rmSync(helper.dir, { recursive: true, force: true });
		rmSync(dir, { recursive: true, force: true });
	}
}

/*
 * Issue #1309, the work look's reads (pr-look.mjs, INT-WORK-RECORD). Measured against github.com on 2026-12-12 (#1309's
 * lab, worker/test/fixtures/work-lab/github.json). Each read but the find takes the ETag of its last answer and answers
 * `{ notModified: true }` when GitHub says nothing changed: a 304, which leaves the hour's count where it was. Neither a
 * check's status nor a review moves a pull request's `updated_at` at once (a review moves it some time later), so the
 * ETag of each list is what says it changed, never `updated_at`. A 403 or 404 is null, never passed.
 */
const ETAG_RE = /^(W\/)?"[\x21\x23-\x7e]{1,128}"$/;
const etagOf = (headers) => (typeof headers?.etag === "string" && ETAG_RE.test(headers.etag) ? headers.etag : null);
const ifNoneMatch = (etag) => (typeof etag === "string" && ETAG_RE.test(etag) ? { headers: { "if-none-match": etag } } : {});
const unchanged = (error) => error?.status === 304;
const timeOf = (text) => (typeof text === "string" && Number.isFinite(Date.parse(text)) ? Date.parse(text) : null);

/**
 * The newest pull request whose head is `branch` on the run's own repository, open, closed or merged (the gate's
 * `findJobPullRequest` lists open ones only, so a pull request merged before the look would never be found), as `{ number,
 * state, draft, head, base, authorId, openedAt, mergedAt, mergeCommit, changedFiles }`, `state` open, closed or merged; an open one before any closed. Null when none.
 */
export async function findWorkPullRequest({ request, repo, branch, unread = null }) {
	const [owner, name] = split(repo);
	let data;
	try {
		({ data } = await request("GET /repos/{owner}/{repo}/pulls", { owner, repo: name, head: `${owner}:${branch}`, state: "all", per_page: 10, ...bounded() }));
	} catch (error) {
		if (unreadable(error)) return unread;
		throw error;
	}
	const own = (Array.isArray(data) ? data : []).filter((pr) => pr?.head?.ref === branch && pr?.head?.repo?.full_name?.toLowerCase() === String(repo).toLowerCase() && Number.isSafeInteger(pr.number) && SHA.test(pr.head?.sha ?? ""));
	if (own.length === 0) return null;
	own.sort((a, b) => (a.state === "open") - (b.state === "open") || a.number - b.number);
	const pr = own[own.length - 1];
	return { number: pr.number, state: pr.state === "open" ? "open" : pr.merged_at ? "merged" : "closed", draft: pr.draft === true, head: pr.head.sha, base: pr.base?.ref ?? null, authorId: Number.isSafeInteger(pr.user?.id) ? pr.user.id : null, ...lifeOf(pr) };
}

/**
 * When a pull request was opened and merged and the commit that merged it (issue #1308), times in milliseconds: `{ openedAt,
 * mergedAt, mergeCommit, changedFiles }`, each null where the answer has none. The commit only of a MERGED one: GitHub's
 * `merge_commit_sha` of an open pull request is its trial merge, a commit that is on no branch (measured 2026-12-23,
 * worker/test/fixtures/outcome-lab/github.json). Right for a merge commit, a squash and a rebase alike, whose last commit it is.
 */
function lifeOf(pr) {
	const merged = pr.merged === true || (typeof pr.merged_at === "string" && pr.merged_at !== "");
	return { openedAt: timeOf(pr.created_at), mergedAt: merged ? timeOf(pr.merged_at) : null, mergeCommit: merged && SHA.test(pr.merge_commit_sha ?? "") ? pr.merge_commit_sha : null, changedFiles: Number.isSafeInteger(pr.changed_files) ? pr.changed_files : null, said: saidStampOf(pr.comments, timeOf(pr.updated_at)) };
}

/**
 * One pull request as the look keeps it: `{ etag, number, state, draft, head, branch, base, authorId, headRepo, mergeable,
 * closedAt, title, openedBy, openedAt, mergedAt, mergeCommit, changedFiles, said, mergedBy }` (`said` `saidStampOf`; `branch` the head's, compared and never stored), or `{ notModified: true }`, or null. `mergeable` is said of an open pull request only (measured: a closed
 * one answers "clean" and a merged one "unknown", neither of which means anything): `conflict` when GitHub says it does
 * not merge (`mergeable: false`, `mergeable_state: "dirty"`), `clean` when it does, and `unknown` while GitHub is still
 * working it out (`null`, for seconds after the base moved, longer for a draft). Failing checks (`unstable`), a missing
 * review (`blocked`) and a branch behind its base (`behind`) are not conflicts.
 */
export async function lookPullRequestOf({ request, repo, number, etag = null }) {
	const [owner, name] = split(repo);
	let res;
	try {
		res = await request("GET /repos/{owner}/{repo}/pulls/{pull_number}", { owner, repo: name, pull_number: number, ...ifNoneMatch(etag), ...bounded() });
	} catch (error) {
		if (unchanged(error)) return { notModified: true };
		if (unreadable(error)) return null;
		throw error;
	}
	const pr = res?.data;
	if (!Number.isSafeInteger(pr?.number) || !SHA.test(pr?.head?.sha ?? "")) return null;
	const state = pr.state === "open" ? "open" : pr.merged === true || pr.merged_at ? "merged" : "closed";
	const mergeable = state !== "open" ? null : pr.mergeable === false || pr.mergeable_state === "dirty" ? "conflict" : pr.mergeable === true ? "clean" : "unknown";
	return { etag: etagOf(res.headers), number: pr.number, state, draft: pr.draft === true, head: pr.head.sha, branch: typeof pr.head.ref === "string" ? pr.head.ref : null, base: pr.base?.ref ?? null, authorId: Number.isSafeInteger(pr.user?.id) ? pr.user.id : null, headRepo: typeof pr.head?.repo?.full_name === "string" ? pr.head.repo.full_name.toLowerCase() : null, mergeable, closedAt: state === "open" ? null : timeOf(pr.merged_at) ?? timeOf(pr.closed_at), title: typeof pr.title === "string" ? pr.title : null, openedBy: workLoginOf(pr.user?.login), labels: workLabelsOf(pr.labels), ...lifeOf(pr), ...(state === "merged" && { mergedBy: workLoginOf(pr.merged_by?.login) }) };
}

/**
 * The pull request's review word from its reviews: `{ etag, review }`, `review` approved, changes-requested or none, or
 * `{ notModified: true }`, or null. Each reviewer counts by their latest deciding review: a comment never replaces an
 * approval or a request for changes, and a dismissed review clears that reviewer's decision (a dismissal was not found
 * in the lab, so this reads it the way that never claims an approval). A request for changes from anyone outweighs any
 * approval. The reviews of `exclude` (the jobs' own identity) are left out. More than one page is `unknown`.
 */
export async function reviewStateOf({ request, repo, number, etag = null, exclude = [] }) {
	const [owner, name] = split(repo);
	let res;
	try {
		res = await request("GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews", { owner, repo: name, pull_number: number, per_page: 100, ...ifNoneMatch(etag), ...bounded() });
	} catch (error) {
		if (unchanged(error)) return { notModified: true };
		if (unreadable(error)) return null;
		throw error;
	}
	const list = Array.isArray(res?.data) ? res.data : null;
	if (list === null) return null;
	if (list.length >= 100) return { etag: etagOf(res.headers), review: "unknown" };
	return { etag: etagOf(res.headers), review: reviewWordOf(list.map((r) => ({ by: r?.user?.id, state: r?.state })), exclude) };
}

/**
 * The review word of a list of `{ by, state }` in the order they were given, GitHub's words (APPROVED, CHANGES_REQUESTED,
 * DISMISSED, COMMENTED). Shared with Forgejo's read, whose words are mapped to these first.
 */
export function reviewWordOf(reviews, exclude = []) {
	const latest = new Map();
	for (const { by, state } of reviews) {
		if (!Number.isSafeInteger(by) || exclude.includes(by)) continue;
		if (state === "APPROVED" || state === "CHANGES_REQUESTED") latest.set(by, state);
		else if (state === "DISMISSED") latest.delete(by);
	}
	const words = [...latest.values()];
	return words.includes("CHANGES_REQUESTED") ? "changes-requested" : words.includes("APPROVED") ? "approved" : "none";
}

/**
 * The head's checks with their counts: `{ etags, state, names, passed, failed, pending }`, or `{ notModified: true }`
 * when both lists answer 304. One list changed reads the other again in full, since the look keeps the tally and not the
 * lists. `etags` is `{ runs, statuses }`.
 */
export async function checkCountsOf({ request, repo, sha, etags = {} }) {
	const [owner, name] = split(repo);
	const read = async (route, etag) => {
		try {
			const res = await request(route, { owner, repo: name, ref: sha, per_page: 100, ...ifNoneMatch(etag), ...bounded() });
			return { data: res?.data, etag: etagOf(res?.headers) };
		} catch (error) {
			if (unchanged(error)) return { notModified: true };
			throw error;
		}
	};
	const RUNS = "GET /repos/{owner}/{repo}/commits/{ref}/check-runs";
	const STATUSES = "GET /repos/{owner}/{repo}/commits/{ref}/status";
	try {
		let runs = await read(RUNS, etags?.runs);
		let statuses = await read(STATUSES, etags?.statuses);
		if (runs.notModified && statuses.notModified) return { notModified: true };
		if (runs.notModified) runs = await read(RUNS, null);
		if (statuses.notModified) statuses = await read(STATUSES, null);
		return { etags: { runs: runs.etag, statuses: statuses.etag }, ...tallyChecks(runs.data, statuses.data) };
	} catch (error) {
		if (unreadable(error)) return { etags: {}, state: "unreadable", names: [], passed: 0, failed: 0, pending: 0, failing: [] };
		throw error;
	}
}

/**
 * Who pushed the commit `head` to `branch` (issue #1309 part 3): the account's id, or null when that is not known. The
 * newest entry of the repository's activity on that branch must have left it at exactly `head`; any other answer (a newer
 * push, an entry not written yet, a refusal) is not known, which the caller never reads as ours.
 *
 * Measured with an installation token on a private repository (2026-12-13): newest first, `{ ref, before, after,
 * activity_type, actor }`, a branch's first push, a push and a forced push alike. A push is in it about a second and a half
 * later; read at once it is empty or ends at the push before, which is the not known above.
 */
export async function pushedByOf({ request, repo, branch, head }) {
	const [owner, name] = split(repo);
	let data;
	try {
		({ data } = await request("GET /repos/{owner}/{repo}/activity", { owner, repo: name, ref: `refs/heads/${branch}`, per_page: 1, ...bounded() }));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const last = Array.isArray(data) ? data[0] : null;
	return last?.ref === `refs/heads/${branch}` && last.after === head && Number.isSafeInteger(last.actor?.id) ? last.actor.id : null;
}

/**
 * An issue's open or closed state: `{ etag, state, closedAt, closedAs, title, openedBy, labels, openedAt, said }`, `{ notModified: true }`, or null.
 * The title and the login of who opened it are in the same answer (issue #1357); they go to the item's title key alone, never to its
 * record. `closedAs` is how it closed (issue #1572): GitHub's `not_planned` and `duplicate` are `not-planned`, every other close `completed`.
 */
export async function itemStateOf({ request, repo, number, etag = null }) {
	const [owner, name] = split(repo);
	let res;
	try {
		res = await request("GET /repos/{owner}/{repo}/issues/{issue_number}", { owner, repo: name, issue_number: number, ...ifNoneMatch(etag), ...bounded() });
	} catch (error) {
		if (unchanged(error)) return { notModified: true };
		if (unreadable(error)) return null;
		throw error;
	}
	const state = res?.data?.state === "closed" ? "closed" : res?.data?.state === "open" ? "open" : null;
	return state === null ? null : { etag: etagOf(res.headers), state, closedAt: state === "closed" ? timeOf(res.data.closed_at) : null, closedAs: state === "closed" ? (["not_planned", "duplicate"].includes(res.data.state_reason) ? "not-planned" : "completed") : null, labels: workLabelsOf(res.data.labels), title: typeof res.data.title === "string" ? res.data.title : null, openedBy: workLoginOf(res.data.user?.login), openedAt: timeOf(res.data.created_at), said: saidStampOf(res.data.comments, timeOf(res.data.updated_at)) };
}

/*
 * Issue #1308, the reads only the outcome follower makes (outcome-follow.mjs, INT-RUN-OUTCOME). Measured against github.com on
 * 2026-12-23 (worker/test/fixtures/outcome-lab/github.json). What they answer is matched in memory and dropped: no path and
 * no message is ever kept.
 */

/**
 * The paths a pull request changes, one page of up to 100: `{ paths, whole }`, a renamed file by both its names, `whole` false
 * when GitHub's `Link` says there is another page. Null when unread.
 */
export async function pullRequestPathsOf({ request, repo, number }) {
	const [owner, name] = split(repo);
	let res;
	try {
		res = await request("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", { owner, repo: name, pull_number: number, per_page: 100, ...bounded() });
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (!Array.isArray(res?.data)) return null;
	return { paths: pathsOf(res.data), whole: !/rel="next"/.test(res.headers?.link ?? "") };
}

/** The names in a forge's file list, a rename's old one with it. Shared with Forgejo's read. */
export const pathsOf = (files) => files.flatMap((f) => [f?.filename, f?.previous_filename]).filter((p) => typeof p === "string" && p !== "");

/**
 * One page of the default branch's commits since `since` (milliseconds), newest first: `[{ sha, parents, message, at }]`, or
 * null when unread. `parents` is how many the commit has, which tells a merge commit from a squash or a rebase. A rebased
 * commit is dated a second BEFORE its merge (measured), so a caller asks from a little earlier.
 */
export async function defaultBranchCommitsOf({ request, repo, since }) {
	const [owner, name] = split(repo);
	let data;
	try {
		({ data } = await request("GET /repos/{owner}/{repo}/commits", { owner, repo: name, since: new Date(since).toISOString(), per_page: 100, ...bounded() }));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	return commitsOf(data);
}

/** The most pull requests one merged pull request's timeline is followed to. */
export const GITHUB_REVERTS_READ = 5;

/**
 * Whether GitHub's own Revert button took a merged pull request back: `{ at }`, when its pull request was merged in
 * milliseconds, `{ at: null }` for a timeline that names none, or null when that could not be told. Measured: the button writes
 * no commit id for a merge commit, but the merged pull request's timeline then holds a `cross-referenced` event with the
 * revert's pull request, and the button names that one's branch `revert-<number>-<branch>`. The event gives neither branch, so
 * the pull request it names is read. It counts only in the same repository, merged after `mergedAt` into the default branch.
 * One page of the timeline; a longer one, or more pull requests than are read, is not told.
 */
export async function revertPullRequestOf({ request, repo, number, mergedAt }) {
	const [owner, name] = split(repo);
	const same = (fullName) => typeof fullName === "string" && fullName.toLowerCase() === String(repo).toLowerCase();
	const branch = `revert-${number}-`;
	try {
		const { data, headers } = await request("GET /repos/{owner}/{repo}/issues/{issue_number}/timeline", { owner, repo: name, issue_number: number, per_page: 100, ...bounded() });
		if (!Array.isArray(data)) return null;
		const named = data.map((e) => (e?.event === "cross-referenced" ? e.source?.issue : null)).filter((i) => Number.isSafeInteger(i?.number) && same(i.repository?.full_name) && timeOf(i.pull_request?.merged_at) > mergedAt).map((i) => [i.number, timeOf(i.pull_request.merged_at)]);
		const merged = [...new Map(named)];
		for (const [other, at] of merged.slice(0, GITHUB_REVERTS_READ)) {
			const { data: pr } = await request("GET /repos/{owner}/{repo}/pulls/{pull_number}", { owner, repo: name, pull_number: other, ...bounded() });
			if (typeof pr?.head?.ref !== "string" || !pr.head.ref.startsWith(branch) || !same(pr.head.repo?.full_name)) continue;
			const base = await defaultBranchOf({ request, repo });
			if (base === null) return null;
			if (pr.base?.ref === base) return { at };
		}
		return merged.length > GITHUB_REVERTS_READ || /rel="next"/.test(headers?.link ?? "") ? null : { at: null };
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** A forge's commit list as the match reads it. Shared with Forgejo's read. */
export function commitsOf(data) {
	if (!Array.isArray(data)) return null;
	return data.filter((c) => SHA.test(c?.sha ?? "")).map((c) => ({ sha: c.sha, parents: Array.isArray(c.parents) ? c.parents.length : null, message: typeof c.commit?.message === "string" ? c.commit.message : "", at: timeOf(c.commit?.committer?.date) }));
}
