/**
 * What a health target reads from a forge (issue #1316, `REQ-HEALTH-TARGETS`, `INT-HEALTH-TARGETS`): the state of a default
 * branch's checks, and the open issues and pull requests with one label. Reads only, with the merge gate's own reads
 * (`defaultBranchOf`, `branchTipOf`, `checksStateOf`) and a list of its own; no call here writes to a forge, and the
 * `no automatic merge` scan holds this file to that.
 *
 * Every measurement answers one of:
 *   - `{ value, atLeast? }`, a number read from the forge; `atLeast` where a list was longer than the pages read, so the true
 *     number may be higher;
 *   - `{ red: true, since }` or `{ red: false }` for `ci-red-hours`, whose hours are counted from a clock the measurer keeps
 *     (`health-state.mjs`); `since` is when the forge says the first of the failed checks ended, or null;
 *   - `{ waiting: reason }`, the checks have not said yet (`checks-pending`) or the tip has none (`no-checks`): neither red
 *     nor green;
 *   - `{ unknown: reason }`, not read.
 * A read that fails in any other way throws, and the measurer writes that down as `forge-unreadable`: a target nobody could
 * read is never a target that is met.
 */
import * as githubReads from "./merge-gate-reads.mjs";
import * as forgejoReads from "./merge-gate-forgejo-reads.mjs";
import * as gitlabReads from "./merge-gate-gitlab-reads.mjs";
import { healthRepo } from "./watch-contract.mjs";

/** How many pages of open items one count reads, of 100 each (50 on Forgejo, an instance's own maximum). */
export const HEALTH_PAGES = 10;
const DAY_MS = 86_400_000;

/** A number rounded down to two decimals: what is shown is what was compared. */
export const roundDown = (value) => Math.floor(value * 100) / 100;

const encoded = (repo) => String(repo).split("/").map(encodeURIComponent).join("/");
const namesOf = (labels) => (Array.isArray(labels) ? labels.map((l) => (typeof l === "string" ? l : l?.name)).filter((n) => typeof n === "string") : []);

/**
 * One forge's list of open items with a label, page by page: `page(n)` answers `{ rows, last }`. The label is judged here
 * again, whatever the forge was asked: Forgejo leaves out a filter on a label nobody made and answers every open item.
 * GitHub compares labels without their case, so it does here too.
 */
const LISTS = Object.freeze({
	github: ({ request, repo, label }) => {
		const [owner, name] = String(repo).split("/");
		return [{
			per: 100,
			page: async (page) => (await request("GET /repos/{owner}/{repo}/issues", { owner, repo: name, state: "open", labels: label, sort: "created", direction: "asc", per_page: 100, page, request: { signal: AbortSignal.timeout(githubReads.MERGE_GATE_READ_MS) } })).data,
			has: (row) => namesOf(row?.labels).some((l) => l.toLowerCase() === label.toLowerCase()),
		}];
	},
	forgejo: ({ request, repo, label }) => [{
		// An instance may answer fewer than it was asked for, so only an empty page ends the list.
		per: null,
		page: (page) => request("GET", `/repos/${encoded(repo)}/issues?state=open&labels=${encodeURIComponent(label)}&limit=50&page=${page}`),
		has: (row) => namesOf(row?.labels).includes(label),
	}],
	gitlab: ({ request, repo, label }) => ["issues", "merge_requests"].map((kind) => ({
		per: 100,
		page: (page) => request("GET", `/projects/${encodeURIComponent(repo)}/${kind}?state=opened&labels=${encodeURIComponent(label)}&order_by=created_at&sort=asc&per_page=100&page=${page}`),
		has: (row) => namesOf(row?.labels).includes(label),
	})),
});

/** The open items of one repository with one label: `{ count, oldest, cut }`, `oldest` the earliest creation in ms or null. */
export async function readLabelled({ kind, request, repo, label, pages = HEALTH_PAGES }) {
	let [count, oldest, cut] = [0, null, false];
	for (const list of LISTS[kind]({ request, repo, label })) {
		let ended = false;
		for (let n = 1; n <= pages && !ended; n += 1) {
			const rows = await list.page(n);
			// A page that is no list is no end of one either.
			if (!Array.isArray(rows)) throw new Error("the forge answered no list");
			for (const row of rows.filter(list.has)) {
				const at = Date.parse(row?.created_at ?? "");
				if (!Number.isFinite(at)) throw new Error("the forge answered an item with no creation time");
				count += 1;
				oldest = oldest === null ? at : Math.min(oldest, at);
			}
			ended = list.per === null ? rows.length === 0 : rows.length < list.per;
		}
		if (!ended) cut = true;
	}
	return { count, oldest, cut };
}

const earliest = (times) => {
	const known = times.map((t) => Date.parse(t ?? "")).filter(Number.isFinite);
	return known.length === 0 ? null : Math.min(...known);
};

/**
 * When the first of a commit's failed checks ended, as the forge says it, or null where it does not. It only ever moves the
 * start of the clock back to a failure that came before the first look at it, so a worker that was off for a day does not
 * start a red branch at zero.
 */
const FAILED_AT = Object.freeze({
	github: async ({ request, repo, sha }) => {
		const [owner, name] = String(repo).split("/");
		const signal = () => ({ request: { signal: AbortSignal.timeout(githubReads.MERGE_GATE_READ_MS) } });
		const { data: runs } = await request("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", { owner, repo: name, ref: sha, per_page: 100, ...signal() });
		const { data: statuses } = await request("GET /repos/{owner}/{repo}/commits/{ref}/status", { owner, repo: name, ref: sha, per_page: 100, ...signal() });
		const failedRuns = (Array.isArray(runs?.check_runs) ? runs.check_runs : []).filter((r) => r?.status === "completed" && !["success", "neutral", "skipped"].includes(r.conclusion)).map((r) => r.completed_at);
		const failedStatuses = (Array.isArray(statuses?.statuses) ? statuses.statuses : []).filter((s) => s?.state === "failure" || s?.state === "error").map((s) => s.updated_at);
		return earliest([...failedRuns, ...failedStatuses]);
	},
	forgejo: async ({ request, repo, sha }) => {
		const data = await request("GET", `/repos/${encoded(repo)}/commits/${encodeURIComponent(sha)}/status?limit=50&page=1`);
		return earliest((Array.isArray(data?.statuses) ? data.statuses : []).filter((s) => s?.status === "failure" || s?.status === "error").map((s) => s.updated_at ?? s.created_at));
	},
	gitlab: async ({ request, repo, sha }) => {
		const data = await request("GET", `/projects/${encodeURIComponent(repo)}/pipelines?sha=${encodeURIComponent(sha)}&per_page=100`);
		return earliest((Array.isArray(data) ? data : []).filter((p) => p?.status === "failed").map((p) => p.updated_at));
	},
});

const GATE_READS = Object.freeze({ github: githubReads, forgejo: forgejoReads, gitlab: gitlabReads });

/** The default branch's tip and what its checks say. */
async function readBranch({ kind, request, repo }) {
	const reads = GATE_READS[kind];
	const branch = await reads.defaultBranchOf({ request, repo });
	const sha = branch === null ? null : await reads.branchTipOf({ request, repo, branch });
	if (sha === null) return { unknown: "forge-unreadable" };
	const { state } = await reads.checksStateOf({ request, repo, sha });
	if (state === "passed") return { red: false };
	if (state === "pending") return { waiting: "checks-pending" };
	if (state === "none") return { waiting: "no-checks" };
	if (state !== "failed") return { unknown: "forge-unreadable" };
	let since = null;
	try {
		since = await FAILED_AT[kind]({ request, repo, sha });
	} catch {
		since = null;
	}
	return { red: true, since };
}

/** One forge target measured with a request that may only read its repository. */
export async function readForgeTarget(target, { request, now }) {
	const { kind, repo } = healthRepo(target.repo);
	if (target.measure === "ci-red-hours") return readBranch({ kind, request, repo });
	const { count, oldest, cut } = await readLabelled({ kind, request, repo, label: target.label });
	if (target.measure === "open-items") return { value: count, ...(cut && { atLeast: true }) };
	return { value: oldest === null ? 0 : roundDown(Math.max(0, now - oldest) / DAY_MS), ...(cut && { atLeast: true }) };
}
