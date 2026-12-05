/**
 * What the merge gate reads from Forgejo (issue #1231, `DES-DELEGATED-MERGE`), in the shape merge-gate-reads.mjs gives
 * for GitHub, so the gate's rules stay written once. Reads only: no call here writes, approves or merges anything, and
 * the `no automatic merge` scan holds this file to that.
 *
 * Every field is as measured on Forgejo 14.0.5 (`INT-MERGE-GATE-STATE`, "Forgejo's fields"):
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
import { MERGE_GATE_READ_MS, readChangeSet as readGitChangeSet } from "./merge-gate-reads.mjs";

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
export async function findJobPullRequest({ request, repo, branch }) {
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
		if (unreadable(error)) return null;
		throw error;
	}
	// More open pull requests than the pages read: the run's may be on a page never read, so it is not known to be absent.
	if (!complete && own.length === 0) return { ambiguous: true };
	if (own.length !== 1) return own.length === 0 ? null : { ambiguous: true };
	const pr = own[0];
	if (!Number.isSafeInteger(pr.number) || !SHA.test(pr.head?.sha ?? "")) return null;
	return { number: pr.number, head: pr.head.sha, base: pr.base?.ref ?? null, authorId: Number.isSafeInteger(pr.user?.id) ? pr.user.id : null, draft: pr.draft === true };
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
	const seen = new Map();
	const worse = (a, b) => (a === "failed" || b === "failed" ? "failed" : a === "pending" || b === "pending" ? "pending" : "passed");
	for (const status of list) {
		if (typeof status?.context !== "string") continue;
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
 * jobs' token; the permission only a repository admin may read, so with `admin` alone, else null.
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
