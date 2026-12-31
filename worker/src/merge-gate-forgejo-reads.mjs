/**
 * What the merge gate reads from Forgejo (issue #1231, `DES-DELEGATED-MERGE`), in the shape merge-gate-reads.mjs gives
 * for GitHub, so the gate's rules stay written once. Reads only: no call here writes, approves or merges anything, and
 * the `no automatic merge` scan holds this file to that.
 *
 * Every field is as measured on Forgejo 14.0.5 (`INT-MERGE-GATE-STATE`, "Forgejo's fields"; the work look's reads, at the
 * end of this file, in `INT-WORK-RECORD`):
 *   - the run's pull request is found in the OPEN list, filtered on its head branch and repository. The base/head
 *     lookup (`GET /pulls/{base}/{head}`) answers an older, merged pull request of the same branch even while a new
 *     one is open, so it is never used;
 *   - a branch's tip is `commit.id`, not GitHub's `commit.sha`;
 *   - the merge base is the pull request's own `merge_base` (Forgejo's compare names none). Forgejo recomputes it in the
 *     background after a push, so it counts only where the live compare from the default branch counts the same commits
 *     to the head as the compare from it: a stale base would hide what the default branch changed since;
 *   - a commit's statuses are `statuses[].status` (not `state`), one per context;
 *   - every list is paged at the instance's own maximum (50 by default, whatever `limit` asks), and the combined status's
 *     `total_count` counts the page, not the whole: a list is read until a page comes back empty;
 *   - the branch object, which any reader may read, says whether a rule protects it, its required approvals and its
 *     status checks; whether stale approvals are dismissed, and which rule applies, only a repository ADMIN reads
 *     (`effective_branch_protection_name` is empty for anyone else, and the rule is an admin route);
 *   - an issue author's permission (`collaborators/{login}/permission`) only a repository admin reads.
 * So the admin reads take `admin`, the merge identity's request, which on Forgejo is an admin of the repository.
 *
 * `request(method, path)` answers the JSON body or throws an error carrying the HTTP `status` and nothing of the body
 * (an error body can echo the request). Each read answers a value, or null for "could not be read", and never throws
 * for a 403 or 404: the gate turns a null into a reason word. Anything else throws, and the gate's job retries.
 */
import { MAIN_STATUS_CONTEXT, MERGE_GATE_READ_MS, commitsOf, pathsOf, readChangeSet as readGitChangeSet, reviewWordOf, tallyChecks, withoutMain } from "./merge-gate-reads.mjs";
import { saidStampOf, workLabelsOf, workLoginOf } from "./work-record.mjs";

const SHA = /^[0-9a-f]{40}$/;
const unreadable = (error) => error?.status === 403 || error?.status === 404;
/** How many pages of open pull requests, and of a commit's statuses, the gate reads (each list ends at an empty page). */
export const FORGEJO_PULL_PAGES = 10;
export const FORGEJO_STATUS_PAGES = 10;
const PAGE = 50;

/** `owner/name` as two escaped path segments. */
function repoPath(repo) {
	const [owner, name] = String(repo).split("/");
	return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

/** A branch as the tail of `/branches/*`: Forgejo routes it with a wildcard, so each segment is escaped on its own. */
const branchPath = (branch) => String(branch).split("/").map(encodeURIComponent).join("/");

/**
 * A request against one Forgejo instance's `/api/v1` with one token: `request(method, path, body?)` answers the parsed
 * body (null for an empty one), or throws an error carrying `status`, and `tryLater` when Forgejo said to try again
 * later (its answer while it still checks whether a pull request can merge). Bounded per call, no redirects followed.
 */
export function makeForgejoRequest({ apiUrl, token, fetchFn = fetch, timeoutMs = MERGE_GATE_READ_MS }) {
	const root = `${String(apiUrl ?? "").replace(/\/+$/, "")}/api/v1`;
	return async function request(method, path, body = undefined) {
		const res = await fetchFn(`${root}${path}`, {
			method,
			headers: { Authorization: `token ${token}`, Accept: "application/json", ...(body !== undefined && { "Content-Type": "application/json" }) },
			...(body !== undefined && { body: JSON.stringify(body) }),
			redirect: "error",
			signal: AbortSignal.timeout(timeoutMs),
		});
		const text = await res.text();
		if (!res.ok) {
			let tryLater = false;
			try { tryLater = /try again later/i.test(String(JSON.parse(text)?.message ?? "")); } catch { tryLater = false; }
			throw Object.assign(new Error(`forgejo ${method} returned ${res.status}`), { status: res.status, tryLater });
		}
		if (text.trim() === "") return null;
		return JSON.parse(text);
	};
}

/** The open pull request whose head is `branch` on the run's own repository, in GitHub's read's shape, or null. */
export async function findJobPullRequest(args) {
	const pr = await openPullRequestOf(args);
	return pr === null || pr.ambiguous ? pr : { number: pr.number, head: pr.head.sha, base: pr.base?.ref ?? null, authorId: Number.isSafeInteger(pr.user?.id) ? pr.user.id : null, draft: pr.draft === true };
}

/** That pull request as Forgejo lists it, `{ ambiguous: true }` where it is not one, or null. */
async function openPullRequestOf({ request, repo, branch, unread = null }) {
	const own = [];
	let complete = false;
	try {
		for (let page = 1; page <= FORGEJO_PULL_PAGES; page += 1) {
			const data = await request("GET", `${repoPath(repo)}/pulls?state=open&limit=${PAGE}&page=${page}`);
			// A page that is not a list is not the end of one: what follows it is not known.
			if (!Array.isArray(data)) return { ambiguous: true };
			const list = data;
			// Only an empty page ends the list: an instance may page below the `limit` asked for.
			if (list.length === 0) { complete = true; break; }
			own.push(...list.filter((pr) => pr?.head?.ref === branch && pr?.head?.repo?.full_name?.toLowerCase() === String(repo).toLowerCase()));
		}
	} catch (error) {
		if (unreadable(error)) return unread;
		throw error;
	}
	// More open pull requests than the pages read: the run's may be on a page never read, so it is not known to be absent.
	if (!complete && own.length === 0) return { ambiguous: true };
	if (own.length !== 1) return own.length === 0 ? null : { ambiguous: true };
	const pr = own[0];
	if (!Number.isSafeInteger(pr.number) || !SHA.test(pr.head?.sha ?? "")) return null;
	return pr;
}

/** The repository's default branch, or null. */
export async function defaultBranchOf({ request, repo }) {
	try {
		const data = await request("GET", repoPath(repo));
		return typeof data?.default_branch === "string" && data.default_branch !== "" ? data.default_branch : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** The tip of `branch` (`commit.id`), or null when the branch is gone or cannot be read. */
export async function branchTipOf({ request, repo, branch }) {
	try {
		const data = await request("GET", `${repoPath(repo)}/branches/${branchPath(branch)}`);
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
		return count((await request("GET", `${repoPath(repo)}/compare/${from}...${to}`))?.total_commits);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/**
 * The commit Forgejo diffs pull request `pullRequest` against, its `merge_base`, or null: only while the pull request is
 * still at `head` and targets `base`.
 */
export async function mergeBaseOf({ request, repo, base, head, pullRequest }) {
	if (!Number.isSafeInteger(pullRequest)) return null;
	let pr;
	try {
		pr = await request("GET", `${repoPath(repo)}/pulls/${pullRequest}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (pr?.head?.sha !== head || pr?.base?.ref !== base) return null;
	const sha = pr?.merge_base;
	if (!SHA.test(sha ?? "")) return null;
	// The stored base may be the one before the last push: it counts only where the live compare from the default branch
	// reaches the head over as many commits as the compare from it.
	let live;
	let stored;
	try {
		live = await request("GET", `${repoPath(repo)}/compare/${branchPath(base)}...${head}`);
		stored = await request("GET", `${repoPath(repo)}/compare/${sha}...${head}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	return Number.isSafeInteger(live?.total_commits) && live.total_commits === stored?.total_commits ? sha : null;
}

/** A status-check context Forgejo reads as a pattern: such a list cannot name the checks one by one. */
const PATTERN = /[*?[\]{}]/;

/**
 * What the default branch requires, in GitHub's shape: `{ approvals, dismissStale, lastPush, codeOwners, checks }`.
 * The branch object (any reader) gives the approvals and checks; with `admin`, the rule that applies gives whether stale
 * approvals are dismissed (or ignored, which counts the same: a stale approval never lets a merge through). No admin, or
 * an admin read refused, leaves `dismissStale` null, unknown. An unprotected branch requires nothing. `checks` is null
 * when the rule names its contexts as patterns, so every reported check counts instead.
 */
export async function branchRequirementsOf({ request, admin = null, repo, branch }) {
	const path = `${repoPath(repo)}/branches/${branchPath(branch)}`;
	let data;
	try {
		data = await request("GET", path);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (data?.protected === false) return { approvals: 0, dismissStale: false, lastPush: false, codeOwners: false, checks: null };
	if (data?.protected !== true || !Number.isSafeInteger(data?.required_approvals)) return null;
	const contexts = data.enable_status_check === true && Array.isArray(data.status_check_contexts) ? data.status_check_contexts.filter((c) => typeof c === "string" && c !== "") : [];
	const checks = contexts.length === 0 || contexts.some((c) => PATTERN.test(c)) ? null : [...new Set(contexts)].sort();
	const requirements = { approvals: data.required_approvals, dismissStale: null, lastPush: false, codeOwners: false, checks, statusChecks: contexts.length > 0 };
	if (admin === null || admin === undefined) return requirements;
	try {
		const seen = await admin("GET", path);
		const name = seen?.effective_branch_protection_name;
		if (typeof name !== "string" || name === "") return requirements;
		const rule = await admin("GET", `${repoPath(repo)}/branch_protections/${encodeURIComponent(name)}`);
		return { ...requirements, dismissStale: rule?.dismiss_stale_approvals === true || rule?.ignore_stale_approvals === true };
	} catch (error) {
		if (unreadable(error)) return requirements;
		throw error;
	}
}

/**
 * The head commit's checks: `{ state, names }`, as GitHub's read gives them. Forgejo keeps the latest status of each
 * context; `success` passes, `pending` waits, and any other (`failure`, `error`, `warning`) fails. The statuses are read
 * page by page until one comes back empty; more pages than `FORGEJO_STATUS_PAGES` is unreadable, never passed.
 */
export async function checksStateOf({ request, repo, sha, required = null }) {
	const list = [];
	let complete = false;
	try {
		for (let page = 1; page <= FORGEJO_STATUS_PAGES; page += 1) {
			const data = await request("GET", `${repoPath(repo)}/commits/${encodeURIComponent(sha)}/status?limit=${PAGE}&page=${page}`);
			// Past the last page Forgejo answers `statuses: null` (measured); any other shape is not known.
			if (data?.statuses !== null && !Array.isArray(data?.statuses)) return { state: "unreadable", names: [] };
			const statuses = data.statuses ?? [];
			if (statuses.length === 0) { complete = true; break; }
			list.push(...statuses);
		}
	} catch (error) {
		if (unreadable(error)) return { state: "unreadable", names: [] };
		throw error;
	}
	if (!complete) return { state: "unreadable", names: [] };
	required = withoutMain(required);
	const seen = new Map();
	const worse = (a, b) => (a === "failed" || b === "failed" ? "failed" : a === "pending" || b === "pending" ? "pending" : "passed");
	for (const status of list) {
		if (typeof status?.context !== "string" || status.context === MAIN_STATUS_CONTEXT) continue;
		const state = status.status === "success" ? "passed" : status.status === "pending" ? "pending" : "failed";
		seen.set(status.context, seen.has(status.context) ? worse(seen.get(status.context), state) : state);
	}
	const names = Array.isArray(required) ? [...required] : [...seen.keys()].sort();
	const counted = names.map((context) => seen.get(context) ?? "pending");
	const state = counted.length === 0 ? "none" : counted.includes("failed") ? "failed" : counted.includes("pending") ? "pending" : "passed";
	return { state, names };
}

/**
 * Whether issue `number`'s author may write (owner, admin or write), or null when unread. The issue is read with the
 * jobs' token; the permission only a repository admin may read, so with `admin` alone, else null. Measured and REJECTED for
 * the jobs' own account: the list of who may be assigned, which any reader may read and which holds an organisation's
 * READERS beside its writers.
 */
export async function issueAuthorCanWrite({ request, admin = null, repo, number }) {
	if (admin === null || admin === undefined) return null;
	try {
		const issue = await request("GET", `${repoPath(repo)}/issues/${number}`);
		const login = issue?.user?.login;
		if (typeof login !== "string" || login === "") return null;
		const data = await admin("GET", `${repoPath(repo)}/collaborators/${encodeURIComponent(login)}/permission`);
		return ["owner", "admin", "write"].includes(data?.permission);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** The id of the account that opened an issue, or null where the forge did not say (issue #1358). */
export async function issueAuthorIdOf({ request, repo, number }) {
	try {
		const issue = await request("GET", `${repoPath(repo)}/issues/${number}`);
		return Number.isSafeInteger(issue?.user?.id) ? issue.user.id : null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/** A pull request's state for the agreement reads: `{ merged, closed, head, mergeCommit }`, or null. */
export async function pullRequestStateOf({ request, repo, number }) {
	let data;
	try {
		data = await request("GET", `${repoPath(repo)}/pulls/${number}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const merged = data?.merged === true;
	return { merged, closed: data?.state === "closed", head: SHA.test(data?.head?.sha ?? "") ? data.head.sha : null, mergeCommit: merged && SHA.test(data?.merge_commit_sha ?? "") ? data.merge_commit_sha : null };
}

/** The change set, read with the host's own git from the Forgejo clone URL (`remoteUrl`), as on GitHub. */
export const readChangeSet = (args) => readGitChangeSet(args);

/*
 * Issue #1309, the work look's reads (pr-look.mjs, INT-WORK-RECORD) in the shape merge-gate-reads.mjs gives for GitHub.
 * Measured on Forgejo 14.0.5 on 2026-12-13 (worker/test/fixtures/work-lab/forgejo.json). Forgejo sends no ETag, so every
 * read is whole. A 403 or 404 is null, never passed.
 */
const timeOf = (text) => (typeof text === "string" && Number.isFinite(Date.parse(text)) ? Date.parse(text) : null);
const idOf = (user) => (Number.isSafeInteger(user?.id) ? user.id : null);
/**
 * When a pull request was opened and merged and the commit that merged it (issue #1308), in GitHub's read's shape. Measured on
 * Forgejo 15.0.13 on 2026-12-23 (worker/test/fixtures/outcome-lab/forgejo.json) for all five merge styles; a fast-forward's
 * merge commit is the pull request's own head.
 */
const lifeOf = (pr) => ({ openedAt: timeOf(pr.created_at), mergedAt: pr.merged === true ? timeOf(pr.merged_at) : null, mergeCommit: pr.merged === true && SHA.test(pr.merge_commit_sha ?? "") ? pr.merge_commit_sha : null, changedFiles: Number.isSafeInteger(pr.changed_files) ? pr.changed_files : null, said: saidStampOf(pr.comments, timeOf(pr.updated_at)) });

/**
 * The newest ended pull request of `branch` with a number above `known`: `{ pr }`, `{}` where there is none, `{ ambiguous: true }` where
 * the pages ran out before `known`, and null where Forgejo refused the read. The list comes by number, newest first (measured), and
 * ends at `known`, so this is one request but on a busy repository. A page in another order proves nothing by where it ends: then the
 * list is read to its end. The order by last change is not used: a comment on the older one puts it first (measured).
 */
async function newestEndedOf({ request, repo, branch, known }) {
	let best, before = Infinity, ordered = true;
	try {
		for (let page = 1; page <= FORGEJO_PULL_PAGES; page += 1) {
			const list = await request("GET", `${repoPath(repo)}/pulls?state=closed&limit=${PAGE}&page=${page}`);
			if (!Array.isArray(list)) return { ambiguous: true };
			if (list.length === 0) return best === undefined ? {} : { pr: best };
			for (const pr of list) {
				if (!Number.isSafeInteger(pr?.number)) return { ambiguous: true };
				if (pr.number >= before) ordered = false;
				before = pr.number;
				if (pr.number > known && pr.number > (best?.number ?? 0) && pr.head?.ref === branch && pr.head.repo?.full_name?.toLowerCase() === String(repo).toLowerCase() && SHA.test(pr.head.sha ?? "")) best = pr;
			}
			if (ordered && (best !== undefined || before <= known)) return best === undefined ? {} : { pr: best };
		}
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	return { ambiguous: true };
}

/**
 * The newest pull request whose head is `branch` on the run's own repository, open first, else one that ended, in GitHub's
 * read's shape. Measured: the base and head lookup answers a merged or closed pull request, and goes on answering the
 * older merged one while a new one is open, so the open list is always asked first (`findJobPullRequest`). `{ ambiguous: true }`
 * where that list did not say: more open pull requests than are read, or two on the branch.
 *
 * Of two that ENDED the lookup answers the oldest, however each ended (issue #1738; measured on Forgejo 15.0.13 on 2026-12-30,
 * worker/test/fixtures/work-lab/forgejo-ended.json), so it says only that there is one, and from which number on to look:
 * `newestEndedOf` reads the ended ones back to it.
 */
export async function findWorkPullRequest({ request, repo, branch, unread = null }) {
	const open = await openPullRequestOf({ request, repo, branch, unread });
	if (open?.ambiguous || (open !== null && open === unread)) return open;
	if (open !== null) return { number: open.number, state: "open", draft: open.draft === true, head: open.head.sha, base: open.base?.ref ?? null, authorId: idOf(open.user), ...lifeOf(open) };
	const base = await defaultBranchOf({ request, repo });
	if (base === null) return unread;
	let pr;
	try {
		pr = await request("GET", `${repoPath(repo)}/pulls/${branchPath(base)}/${branchPath(branch)}`);
	} catch (error) {
		if (unreadable(error)) return error.status === 404 ? null : unread;
		throw error;
	}
	if (pr?.head?.ref !== branch || pr.head.repo?.full_name?.toLowerCase() !== String(repo).toLowerCase() || !Number.isSafeInteger(pr.number) || !SHA.test(pr.head.sha ?? "")) return null;
	// One opened since the open list was read is the answer itself.
	const newer = pr.state === "open" ? {} : await newestEndedOf({ request, repo, branch, known: pr.number });
	if (newer === null) return unread;
	if (newer.ambiguous) return newer;
	if (newer.pr !== undefined) pr = newer.pr;
	return { number: pr.number, state: pr.state === "open" ? "open" : pr.merged === true ? "merged" : "closed", draft: pr.draft === true, head: pr.head.sha, base: pr.base?.ref ?? null, authorId: idOf(pr.user), ...lifeOf(pr) };
}

/**
 * One pull request as the look keeps it, in GitHub's read's shape. `mergeable` is `clean` or `refused`, never `conflict`:
 * Forgejo has one `false` for a conflict, for a draft, and for the second or so in which it checks the branch again after
 * any push to it or to its base (all three measured), and no field that tells them apart. The look settles a `refused` by
 * seeing it twice at the same head and base (`mergeableSettled`, pr-look.mjs). A draft answers `unknown`.
 */
export async function lookPullRequestOf({ request, repo, number }) {
	let pr;
	try {
		pr = await request("GET", `${repoPath(repo)}/pulls/${number}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (!Number.isSafeInteger(pr?.number) || !SHA.test(pr?.head?.sha ?? "")) return null;
	const state = pr.state === "open" ? "open" : pr.merged === true ? "merged" : "closed";
	const mergeable = state !== "open" ? null : pr.mergeable === true ? "clean" : pr.draft === true || pr.mergeable !== false ? "unknown" : "refused";
	return { etag: null, number: pr.number, state, draft: pr.draft === true, head: pr.head.sha, branch: typeof pr.head.ref === "string" ? pr.head.ref : null, base: pr.base?.ref ?? null, authorId: idOf(pr.user), headRepo: typeof pr.head.repo?.full_name === "string" ? pr.head.repo.full_name.toLowerCase() : null, mergeable, closedAt: state === "open" ? null : timeOf(pr.merged_at) ?? timeOf(pr.closed_at), title: typeof pr.title === "string" ? pr.title : null, openedBy: workLoginOf(pr.user?.login), labels: workLabelsOf(pr.labels), ...lifeOf(pr), ...(state === "merged" && { mergedBy: workLoginOf(pr.merged_by?.login) }) };
}

/**
 * The pull request's review word: each reviewer by their latest approval or request for changes, `reviewWordOf`'s rule. A
 * dismissed review keeps its state and says `dismissed: true` (measured), which clears that reviewer's word; an asked for
 * review and a comment decide nothing. An approval of an earlier head stays one, marked `stale`, as GitHub keeps it.
 */
export async function reviewStateOf({ request, repo, number, exclude = [] }) {
	const list = [];
	let complete = false;
	try {
		for (let page = 1; page <= FORGEJO_REVIEW_PAGES; page += 1) {
			const data = await request("GET", `${repoPath(repo)}/pulls/${number}/reviews?limit=${PAGE}&page=${page}`);
			if (!Array.isArray(data)) return null;
			if (data.length === 0) { complete = true; break; }
			list.push(...data);
		}
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (!complete) return { etag: null, review: "unknown" };
	const word = (r) => (r?.dismissed === true ? "DISMISSED" : r?.state === "REQUEST_CHANGES" ? "CHANGES_REQUESTED" : r?.state);
	return { etag: null, review: reviewWordOf(list.map((r) => ({ by: r?.user?.id, state: word(r) })), exclude) };
}
/** How many pages of reviews the look reads; more is unknown. */
export const FORGEJO_REVIEW_PAGES = 4;

/**
 * A status's word, as the tally takes it. A cancelled Actions run reads `failure` on Forgejo, with nothing but its note to
 * tell it apart (measured: cancelled while it ran, while it waited for a runner and while it waited for another job), so it
 * is said as `cancelled`: nothing says the change broke it. Forgejo writes seven notes (services/actions/commit_status.go, v14.0.5), and
 * every other one means its word: `Successful in <time>` and `Has been skipped` are `success`, `Failing after <time>` is a
 * job that failed, and `Has started running`, `Waiting to run` and `Blocked by required conditions` are `pending`. A state
 * it does not know is `error` with no note; none of its own ends that way, so an `error` is an outside CI's, and counts.
 */
const CANCELLED_NOTE = "Has been cancelled";
const statusWordOf = (s) => (s?.status === "failure" && s.description === CANCELLED_NOTE ? "cancelled" : s?.status);

/**
 * The head's checks with their counts and the failed ones, GitHub's tally over Forgejo's statuses: one per context, its
 * word in `status` (`success`, `pending`, `failure`, `error`, `warning`), its own note in `description` and its link in
 * `target_url`, a path on the instance for Forgejo's own Actions. The name of an Actions check is the same from run to
 * run (`ci / test (pull_request)`), and its note is not (`Failing after 3s`), which is why only names are compared.
 */
export async function checkCountsOf({ request, repo, sha }) {
	const unread = { etags: {}, state: "unreadable", names: [], passed: 0, failed: 0, pending: 0, failing: [] };
	const list = [];
	try {
		for (let page = 1; ; page += 1) {
			if (page > FORGEJO_STATUS_PAGES) return unread;
			const data = await request("GET", `${repoPath(repo)}/commits/${encodeURIComponent(sha)}/status?limit=${PAGE}&page=${page}`);
			if (data?.statuses !== null && !Array.isArray(data?.statuses)) return unread;
			if ((data.statuses ?? []).length === 0) break;
			list.push(...data.statuses);
		}
	} catch (error) {
		if (unreadable(error)) return unread;
		throw error;
	}
	return { etags: {}, ...tallyChecks(null, { statuses: list.map((s) => ({ context: s?.context, state: statusWordOf(s), target_url: s?.target_url, description: s?.description })) }) };
}

/** An issue's open or closed state, in GitHub's read's shape. Forgejo keeps no reason for a close, so `closedAs` says `closed`. */
export async function itemStateOf({ request, repo, number }) {
	let issue;
	try {
		issue = await request("GET", `${repoPath(repo)}/issues/${number}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	const state = issue?.state === "closed" ? "closed" : issue?.state === "open" ? "open" : null;
	return state === null ? null : { etag: null, state, closedAt: state === "closed" ? timeOf(issue.closed_at) : null, closedAs: state === "closed" ? "closed" : null, labels: workLabelsOf(issue.labels), title: typeof issue.title === "string" ? issue.title : null, openedBy: workLoginOf(issue.user?.login), openedAt: timeOf(issue.created_at), said: saidStampOf(issue.comments, timeOf(issue.updated_at)) };
}

/** How many pages of the repository's activity are read for the last push to one branch; past them it is not known. */
export const FORGEJO_ACTIVITY_PAGES = 4;

/**
 * Who pushed the commit `head` to `branch`: the account's id, or null when that is not known. From the repository's
 * activity feed, whose newest `commit_repo` entry on the branch names the pusher (`act_user`) and the commit it left there
 * (`HeadCommit`), forced pushes included. Measured: the entry comes a second or two AFTER the push, so a feed whose newest
 * entry is another commit says not known, never the pusher before. The pull request's own timeline was measured and
 * REJECTED: the push a pull request was opened on is filed there under whoever opened it, not whoever pushed.
 */
export async function pushedByOf({ request, repo, branch, head }) {
	try {
		for (let page = 1; page <= FORGEJO_ACTIVITY_PAGES; page += 1) {
			const data = await request("GET", `${repoPath(repo)}/activities/feeds?limit=${PAGE}&page=${page}`);
			if (!Array.isArray(data) || data.length === 0) return null;
			const last = data.find((a) => a?.op_type === "commit_repo" && a.ref_name === `refs/heads/${branch}`);
			if (last === undefined) continue;
			let sha = null;
			try { sha = JSON.parse(last.content)?.HeadCommit?.Sha1 ?? null; } catch { /* a push that left no commits has no content */ }
			return sha === head ? idOf(last.act_user) : null;
		}
		return null;
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}

/*
 * Issue #1308, the reads only the outcome follower makes, in GitHub's shape. Measured on Forgejo 15.0.13 on 2026-12-23
 * (worker/test/fixtures/outcome-lab/forgejo.json). What they answer is matched in memory and dropped.
 */

/**
 * The paths a pull request changes, one page: `{ paths, whole }`, or null when unread. An instance may page below what is asked
 * for and says so only in a header this request drops, so `whole` is whether the page holds as many files as the pull request
 * says it changes (`changedFiles`); a count nobody read is not whole.
 */
export async function pullRequestPathsOf({ request, repo, number, changedFiles = null }) {
	let data;
	try {
		data = await request("GET", `${repoPath(repo)}/pulls/${number}/files?limit=${PAGE}`);
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
	if (!Array.isArray(data)) return null;
	return { paths: pathsOf(data), whole: Number.isSafeInteger(changedFiles) && data.length === changedFiles };
}

/**
 * One page of the default branch's newest commits, in GitHub's read's shape. Forgejo's own `since` is not asked for: the page
 * is newest first, and the caller knows from the merge commit itself whether it reaches back far enough.
 */
export async function defaultBranchCommitsOf({ request, repo }) {
	try {
		return commitsOf(await request("GET", `${repoPath(repo)}/commits?limit=${PAGE}&stat=false&verification=false&files=false`));
	} catch (error) {
		if (unreadable(error)) return null;
		throw error;
	}
}
