/**
 * The pull request look (issue #1309, `DES-WORK-RECORD-LOOK`): every so often the worker reads where an item's pull
 * request stands (open, draft, merged or closed, its head, its checks, its reviews, whether it merges cleanly) and writes
 * it to the item's work record (work-record.mjs). Reads only: nothing here writes to a forge, merges or approves.
 *
 * The items to look at sit in one due set per forge (`work:due:<kind>`), put there when a run on the item ends. A loop of
 * its own, started at boot, claims the due items a few at a time with a lease, so two workers never look at one item at
 * once, and a fleet-wide count a minute bounds how often the fleet reads a forge. A look reads with the jobs' own
 * credentials (the merge gate's `reads(repo)`), and is handed only `{ kind, reads, read, selfId }`, never anything that
 * merges. What it read is then handed to the follow-ups (`onLook`, follow-up-start.mjs), the one thing a look may start.
 *
 * A field a forge did not answer is `unknown` or `unreadable`, never passed. GitHub was measured on 2026-12-12 and Forgejo
 * on 2026-12-13 (#1309's labs); the forges not measured yet answer `unknown` for review and mergeability
 * (`limitedWorkReads`).
 */
import { createHash } from "node:crypto";
import { issueBranch } from "./branch.mjs";
import { checksSignature, conclusionWord, cutBytes, isFixable } from "./follow-up.mjs";
import { WORK_FORGE_ITEM_RE, workItemOf } from "./work-record.mjs";

/** How soon the next look: while something is about to change, otherwise, and how long after the end it stops. */
export const WORK_LOOK_BUSY_MS = 5 * 60_000;
export const WORK_LOOK_IDLE_MS = 30 * 60_000;
export const WORK_LOOK_UNREADABLE_MS = 60 * 60_000;
export const WORK_LOOK_STOP_MS = 7 * 86_400_000;
/** The check names a record keeps, for operators only: at most 20, each cut to 100 characters. */
export const WORK_CHECK_NAMES_KEPT = 20;
export const WORK_CHECK_NAME_MAX = 100;
/**
 * The looks' bounds. `perMinute` is the whole fleet's, counted in Valkey; `perTick` one worker's take each minute;
 * `floor` the calls left in a forge's hour under which no look starts (GitHub's 5,000 an hour is shared with the jobs).
 */
export const WORK_LOOK_LIMITS = Object.freeze({ tickMs: 60_000, perTick: 10, perMinute: 10, leaseMs: 10 * 60_000, floor: 1_000 });

const SHA = /^[0-9a-f]{40,64}$/;

/** `github:acme/web#12` as `{ kind, repo, number }`, or null. The repository is lower case, as the item is. */
export function parseWorkItem(item) {
	if (typeof item !== "string" || !WORK_FORGE_ITEM_RE.test(item)) return null;
	const m = /^([a-z]+):(.+)[#!]([0-9]+)$/u.exec(item);
	return m ? { kind: m[1], repo: m[2], number: Number(m[3]) } : null;
}

/** A forge's reads where it was not measured yet: the merge gate's, with review and mergeability `unknown`. */
export function limitedWorkReads(gate) {
	return Object.freeze({
		measured: false,
		defaultBranchOf: gate.defaultBranchOf,
		async findWorkPullRequest(args) {
			const pr = await gate.findJobPullRequest(args);
			return pr === null || pr?.ambiguous ? null : { number: pr.number, state: "open", draft: pr.draft === true, head: pr.head, base: pr.base, authorId: pr.authorId };
		},
		async lookPullRequestOf({ request, repo, number }) {
			const got = await gate.pullRequestStateOf({ request, repo, number });
			if (got === null || !SHA.test(got.head ?? "")) return null;
			const state = got.merged ? "merged" : got.closed ? "closed" : "open";
			// Its draft is the state read's own (issue #1520): without it a merge request found as a draft kept that word for
			// good, since an open one is never searched for again. Null where the forge's answer carried none keeps what was known.
			return { etag: null, number, state, draft: typeof got.draft === "boolean" ? got.draft : null, head: got.head, branch: null, base: null, authorId: null, headRepo: null, mergeable: state === "open" ? "unknown" : null, closedAt: null };
		},
		async checkCountsOf({ request, repo, sha }) {
			const { state, names } = await gate.checksStateOf({ request, repo, sha });
			return { etags: {}, state, names, passed: null, failed: null, pending: null };
		},
		reviewStateOf: async () => ({ etag: null, review: "unknown" }),
		itemStateOf: async () => null,
		// Issue #1309 part 3: what the last run pushed can be read, who pushed it cannot, so nothing is ever started here.
		branchTipOf: gate.branchTipOf,
		pushedByOf: async () => null,
	});
}

/** How far apart two looks must see a `refused` pull request for it to be a conflict and not a check under way. */
export const WORK_REFUSED_SETTLE_MS = 60_000;

/**
 * A forge's `refused` as the record says it, and what to remember of it: `{ mergeable, seen }`. Forgejo answers one
 * `false` for a conflict and for the moments in which it checks the branch again after a push to it or its base, so it
 * is `conflict` only once two looks at least a minute apart saw it at the same head and the same base commit. Until then
 * `unknown`, which brings the next look in 5 minutes. A base that could not be read settles nothing.
 */
export function mergeableSettled({ seen = null, head, tip, at }) {
	if (typeof tip !== "string") return { mergeable: "unknown", seen: null };
	if (seen !== null && seen.head === head && seen.tip === tip) return at - seen.at >= WORK_REFUSED_SETTLE_MS ? { mergeable: "conflict", seen } : { mergeable: "unknown", seen };
	return { mergeable: "unknown", seen: { head, tip, at } };
}

/** The unit a forge's checks are counted in. */
const CHECK_UNITS = Object.freeze({ github: "check", forgejo: "check", gitlab: "check", azure: "policy" });

/**
 * One look at `record`'s item: `{ facts, join, rate, title, openedBy, labels, said, merged }`. `facts` is what `applyLookFacts` writes; `join` the pull
 * request reference to join to the issue (`ours` held); `rate` the forge's budget the answers carried; `title` the item's
 * own title where this look read it (issue #1357; the issue's, or the pull request's for work that began on one), never a
 * fact, since the record holds no title, and null for an unchanged item or a forge whose look reads none; `openedBy` who opened
 * it, as `title` is; `said` when it was opened and what tells whether anybody wrote on it since (issue #1792); `merged` who merged its pull
 * request, `{ pr, by }`, null where this look read none (issue #1699). Throws on an
 * infrastructure failure, a spent budget carrying the budget it saw as `error.rate`; a 403 or 404 reads as unreadable
 * and is said so. The base branch is kept as a hash, never as the name: only whether it moved and whether it is the
 * default branch matter.
 */
export async function lookAt({ record, forge, at }) {
	const item = parseWorkItem(record.item);
	if (item === null) return { facts: { unreadable: true }, join: null, rate: null, title: null, openedBy: null, labels: null, said: null, merged: null };
	let title = null;
	let openedBy = null;
	// Issue #1572: the same item's labels, never a fact either: null where this look read none (a 304, or a forge whose look reads no label).
	let labels = null;
	// Issue #1792: null where this look did not read the item, or its forge counts no comments.
	let said = null;
	// Issue #1699: a name, so never a fact.
	let merged = null;
	const saidBy = (got) => (typeof got.said === "string" ? { openedAt: got.openedAt ?? null, stamp: got.said } : "unread");
	const { repo, number } = item;
	const rate = { remaining: null, resetAt: null };
	const { request: raw } = await forge.reads(repo);
	const request = trackRate(raw, rate);
	const read = forge.read;
	const facts = { etags: { ...(record.etags ?? {}) }, prs: record.prs ?? [], unreadable: false, measured: read.measured !== false };
	let pr = record.pr === null || record.pr === undefined ? null : { ...record.pr };
	let found = null;
	if (record.type === "pull_request") {
		if (pr === null) pr = { number, state: "open", draft: null, head: null, baseHash: null, ours: null, closedAt: null, movedAt: at };
	} else if (pr === null || pr.state !== "open") {
		// An issue's pull request is the one on the branch the worker named for it; a newer one replaces a closed one.
		found = await read.findWorkPullRequest({ request, repo, branch: issueBranch(number) });
		if (found?.ambiguous) found = null;
		if (found !== null && (pr === null || found.number !== pr.number)) {
			if (pr !== null) facts.prs = [pr.number, ...facts.prs.filter((n) => n !== pr.number)].slice(0, 10);
			pr = { number: found.number, state: found.state, draft: found.draft, head: found.head, baseHash: hashOf(found.base), ours: null, closedAt: null, movedAt: at, ...lifeOf(found) };
			facts.etags = { item: facts.etags.item };
		}
	}
	let authorId = found !== null && pr !== null && found.number === pr.number ? found.authorId : null;
	let headRepo = null;
	let base = null;
	// GitLab's: the merge request's own pipeline, which a list by the head may not hold (merged results).
	let pipeline = null;
	if (pr !== null) {
		// Ownership is worked out while it is not known: a pull request new to the record, one whose base moved, or one
		// judged before this worker's identity or the default branch could be read. That needs the author, which a 304
		// does not carry, so its ETag is dropped until it is known.
		let judge = pr.ours === null || pr.ours === undefined;
		if (judge && authorId === null) delete facts.etags.pr;
		// Issue #1308: the same for a record written before this look kept when the pull request was opened and merged.
		if (pr.openedAt === undefined) delete facts.etags.pr;
		const got = await read.lookPullRequestOf({ request, repo, number: pr.number, etag: facts.etags.pr ?? null });
		if (got === null) {
			facts.unreadable = true;
			delete facts.etags.pr;
			if (record.type === "pull_request") said = "unread";
		} else if (!got.notModified) {
			if (pr.head !== null && got.head !== pr.head) {
				delete facts.etags.runs;
				delete facts.etags.statuses;
				pr.movedAt = at;
			}
			if (got.base !== null && pr.baseHash !== null && hashOf(got.base) !== pr.baseHash) judge = true;
			pr = { ...pr, state: got.state, draft: got.draft ?? pr.draft, head: got.head, baseHash: got.base !== null ? hashOf(got.base) : pr.baseHash, closedAt: got.closedAt ?? (got.state !== "open" ? pr.closedAt ?? at : null), ...lifeOf(got) };
			facts.mergeable = got.mergeable;
			facts.etags.pr = got.etag ?? undefined;
			if (got.state === "merged") merged = { pr: pr.number, by: got.mergedBy ?? null };
			if (record.type === "pull_request" && typeof got.title === "string") [title, openedBy] = [got.title, got.openedBy ?? null];
			if (record.type === "pull_request") said = saidBy(got);
			if (record.type === "pull_request") labels = got.labels ?? (read.measured === false ? null : []);
			authorId = got.authorId ?? authorId;
			headRepo = got.headRepo;
			base = got.base;
			pipeline = got.pipeline ?? null;
		}
		// Ours: opened by this worker's identity, from the run's own repository, to the default branch: the merge gate's own
		// test. A judgement that could not be made (no identity or no default branch read yet) stays null and is made again.
		if (judge && authorId !== null) {
			const self = forge.selfId();
			const defaultBranch = await read.defaultBranchOf({ request, repo });
			const onBase = base !== null ? base === defaultBranch : pr.baseHash !== null && pr.baseHash === hashOf(defaultBranch);
			pr.ours = self === null || defaultBranch === null ? null : authorId === self && (headRepo === null || headRepo === repo) && onBase;
		}
		if (pr.state === "open" && SHA.test(pr.head ?? "")) {
			// A record whose failed checks were written by an earlier release names none of them: read in full, once.
			const known = record.checks?.state !== "failed" || typeof record.checks.signature === "string" || read.measured === false;
			const checks = await read.checkCountsOf({ request, repo, sha: pr.head, ...(pipeline !== null && { pipeline }), etags: known ? { runs: facts.etags.runs, statuses: facts.etags.statuses } : {} });
			if (!checks.notModified) {
				facts.checks = { state: checks.state, unit: CHECK_UNITS[forge.kind] ?? "check", passed: checks.passed, failed: checks.failed, pending: checks.pending, names: boundedNames(checks.names), ...(checks.tooMany === true && { tooMany: true }), ...failedFacts(checks) };
				facts.etags.runs = checks.etags?.runs ?? undefined;
				facts.etags.statuses = checks.etags?.statuses ?? undefined;
			}
			const review = await read.reviewStateOf({ request, repo, number: pr.number, etag: facts.etags.reviews ?? null, exclude: [forge.selfId()].filter((id) => id !== null) });
			// An unread list keeps no ETag: the next look reads it in full, never a 304 that would keep `unknown`.
			if (review === null) {
				facts.review = "unknown";
				delete facts.etags.reviews;
			} else if (!review.notModified) {
				facts.review = review.review;
				facts.etags.reviews = review.etag ?? undefined;
			}
			// Issue #1309 part 3: a pull request that does not merge is said with the commit it does not merge into, its base's tip
			// now (the default branch's for a job's own, whose base a 304 does not carry), which also tells one conflict from the next.
			const merges = facts.mergeable !== undefined ? facts.mergeable : record.mergeable;
			if (merges === "conflict" || merges === "refused") {
				const against = base ?? (pr.ours === true ? await read.defaultBranchOf({ request, repo }) : null);
				facts.baseTip = against === null ? null : await read.branchTipOf({ request, repo, branch: against });
				if (merges === "refused") {
					const settled = mergeableSettled({ seen: record.refusedSeen ?? null, head: pr.head, tip: facts.baseTip, at });
					facts.mergeable = settled.mergeable;
					facts.refusedSeen = settled.seen;
				}
			} else if (facts.mergeable !== undefined) {
				facts.baseTip = null;
				facts.refusedSeen = null;
			}
		} else if (pr.state !== "open") {
			facts.mergeable = null;
			facts.baseTip = null;
		}
		// Issue #1572: a task finished when its first pull request merged, which only the record can say once a newer one stands in its place.
		if (!Number.isSafeInteger(record.firstMergedAt)) {
			const first = [record.pr, pr].find((one) => one?.state === "merged" && Number.isSafeInteger(one.closedAt));
			if (first !== undefined) facts.firstMergedAt = first.closedAt;
		}
		facts.pr = pr;
	}
	if (record.type === "pull_request") {
		facts.itemState = pr?.state === "open" ? "open" : pr === null ? null : "closed";
		facts.closedAt = pr?.closedAt ?? null;
	} else {
		const state = await read.itemStateOf({ request, repo, number, etag: facts.etags.item ?? null });
		// Said apart from `unreadable`, which is the pull request's and holds its follow-ups back. A forge whose looks read no issue is not refused.
		facts.itemUnread = state === null && read.measured !== false;
		if (state === null) {
			delete facts.etags.item;
			said = "unread";
		} else if (!state.notModified) {
			facts.itemState = state.state;
			facts.closedAt = state.closedAt ?? (state.state === "closed" ? record.closedAt ?? at : null);
			facts.closedAs = state.state === "closed" ? state.closedAs ?? null : null;
			facts.etags.item = state.etag ?? undefined;
			labels = state.labels ?? [];
			said = saidBy(state);
			if (typeof state.title === "string") [title, openedBy] = [state.title, state.openedBy ?? null];
		}
	}
	const join = record.type !== "pull_request" && pr?.ours === true ? workItemOf(forge.kind, repo, { type: "pull_request", number: pr.number }) : null;
	return { facts, join, rate: rate.remaining === null ? null : rate, title, openedBy, labels, said, merged };
}

/**
 * What the outcome follower copies instead of reading it again (issue #1308): when the pull request was opened and merged, in
 * milliseconds, the commit that merged it, and how many files it changes. Null where a forge's look reads none.
 */
const lifeOf = (got) => ({ openedAt: got.openedAt ?? null, mergedAt: got.mergedAt ?? null, mergeCommit: got.mergeCommit ?? null, changedFiles: got.changedFiles ?? null });

/** A branch name kept only as a short hash: whether it moved, and whether it is the default branch. */
function hashOf(branch) {
	return typeof branch === "string" && branch !== "" ? createHash("sha256").update(branch).digest("hex").slice(0, 16) : null;
}

/** At most 20 names of at most 100 characters each, for operators; the rest are counted, never kept. */
function boundedNames(names) {
	return (Array.isArray(names) ? names : []).filter((n) => typeof n === "string").slice(0, WORK_CHECK_NAMES_KEPT).map((n) => n.slice(0, WORK_CHECK_NAME_MAX));
}

/**
 * The failed checks as the record keeps them (issue #1309 part 3): at most 20 names with their conclusions, for operators
 * only, as the names above are (here 100 bytes each, so a record with both stays in its bound); whether any is one a job can do something about; and the signature of the WHOLE set,
 * worked out before any cut, which is what a follow-up is never sent for twice. Nothing for a read that names none.
 */
function failedFacts(checks) {
	if (!Array.isArray(checks.failing)) return {};
	if (checks.state !== "failed") return { failing: [], fixable: false, signature: null };
	return { failing: checks.failing.slice(0, WORK_CHECK_NAMES_KEPT).map((c) => ({ name: cutBytes(c.name, WORK_CHECK_NAME_MAX), conclusion: conclusionWord(c.conclusion) })), fixable: isFixable(checks.failing), signature: checksSignature(checks.failing) };
}

/**
 * `request` that notes the budget each answer carries (GitHub's `x-ratelimit-remaining` and `-reset`), and that turns a
 * 403 sent because the budget is spent into a 429 the reads do not take for unreadable (a 403 is a permission the
 * repository withholds; a spent budget is the hour, and must not record the item as unreadable).
 */
function trackRate(request, rate) {
	const note = (headers) => {
		const remaining = Number(headers?.["x-ratelimit-remaining"]);
		const reset = Number(headers?.["x-ratelimit-reset"]);
		if (Number.isSafeInteger(remaining) && (rate.remaining === null || remaining < rate.remaining)) rate.remaining = remaining;
		if (Number.isSafeInteger(reset)) rate.resetAt = reset * 1000;
	};
	return async (...args) => {
		try {
			const res = await request(...args);
			note(res?.headers);
			return res;
		} catch (error) {
			const headers = error?.response?.headers;
			note(headers);
			const spent = (error?.status === 403 || error?.status === 429) && headers?.["x-ratelimit-remaining"] === "0";
			if (spent) throw Object.assign(new Error("the forge's hourly budget is spent"), { status: 429, rateLimited: true, rate: { remaining: 0, resetAt: rate.resetAt } });
			throw error;
		}
	};
}

/** `current` with a look's facts written in, `lookedAt` set. */
export function applyLookFacts(current, facts, at) {
	const next = { ...current, lookedAt: at, updatedAt: at, etags: Object.fromEntries(Object.entries(facts.etags ?? {}).filter(([, v]) => typeof v === "string")) };
	for (const key of ["pr", "prs", "checks", "review", "mergeable", "baseTip", "refusedSeen", "itemState", "closedAt", "closedAs", "firstMergedAt", "itemUnread", "measured"]) if (facts[key] !== undefined) next[key] = facts[key];
	next.unreadable = facts.unreadable === true;
	return next;
}

/** Whether a person ended the task without another round and the forge has not done or refused it yet (task-end.mjs), or closed it and no look saw that. */
const endToDo = (record) => {
	const end = record.followUps?.end ?? null;
	return end !== null && ["merge", "close"].includes(end.choice) && end.refused === undefined && (end.done === undefined || end.choice === "close");
};

/**
 * When to look at `record` next, or null to stop: every 5 minutes while any of its checks runs, a measured forge is
 * still working out whether it merges (not for a draft on Forgejo, which never says), the merge gate waits on it, or a
 * follow-up does (held, or one a person asked for), or how a person ended the task is still to be done; every 30 minutes otherwise; an hour after an
 * unreadable answer; and never again 7 days after the item last moved. An item moves when a run on it ends, when its
 * pull request is found or its head changes, and when its pull request ends; an open pull request nobody touches for 7
 * days is not looked at forever, and a new run follows it again.
 */
export function nextLookOf(record, at) {
	const pr = record.pr ?? null;
	const lastRun = Math.max(0, ...(record.runs ?? []).map((r) => r.endedAt ?? 0));
	const ended = pr !== null ? (pr.state !== "open" ? pr.closedAt ?? null : null) : record.itemState === "closed" ? record.closedAt ?? null : null;
	const moved = Math.max(lastRun, pr?.movedAt ?? 0, ended ?? 0, record.since ?? 0);
	if (at - moved >= WORK_LOOK_STOP_MS) return null;
	if (record.unreadable) return at + WORK_LOOK_UNREADABLE_MS;
	if (pr !== null && pr.state === "open") {
		// A check still running is about to change, even beside one that already failed (the state is then `failed`). A
		// forge whose mergeability is not measured answers `unknown` for good, which is not a forge still working it out.
		const busy = record.checks?.state === "pending" || (record.checks?.pending ?? 0) > 0 || (record.mergeable === "unknown" && record.measured !== false && !(pr.draft === true && String(record.item).startsWith("forgejo:"))) || record.gate?.outcome === "waiting" || record.followUps?.state?.word === "held" || (record.followUps?.again ?? null) !== null || endToDo(record);
		return at + (busy ? WORK_LOOK_BUSY_MS : WORK_LOOK_IDLE_MS);
	}
	return at + WORK_LOOK_IDLE_MS;
}

/**
 * The loop: `tick()` claims each forge's due items and looks at them one at a time. Never throws; logs a code and the
 * forge, never an item, a name or a value. `forges` maps a kind to `{ kind, reads, read, selfId }`. `onLook({ item, record,
 * forge })` is handed what each look wrote, with the same reads, and answers the record as it then stands: the follow-ups
 * (issue #1309 part 3). Under the item's lease, so two workers never decide one item at once; a fault in it costs the
 * look nothing. `said` (item-said.mjs) keeps what people wrote on it, for the story on its page.
 */
export function makeWorkLook({ store, forges, onLook = null, said = null, joinGiven = async () => {}, now = Date.now, log = () => {}, limits = WORK_LOOK_LIMITS }) {
	let running = false;
	// One credential per repository a tick: the looks at one repository share the token its first look minted (a token
	// lives an hour; a tick lasts seconds), and the next tick mints afresh.
	let minted = new Map();
	const readsOf = (kind) => (repo) => {
		const key = `${kind}:${repo}`;
		if (!minted.has(key)) minted.set(key, Promise.resolve(forges[kind].reads(repo)).catch((error) => { minted.delete(key); throw error; }));
		return minted.get(key);
	};
	/** Stop following an item, unless a run moved it while it was looked at; say so on its record. */
	async function stop(kind, { item, project, leasedTo }) {
		const answer = await store.unschedule(item, kind, project, { leasedTo });
		if (answer === "ok") await store.update(item, (current) => (current.look === "stopped" ? current : { ...current, look: "stopped" }));
	}
	/** Look at one claimed item. Answers "spent" when the forge's hour is spent, so the rest of its items wait. */
	async function lookOne(kind, claimed) {
		const { item, project } = claimed;
		const got = await store.read(item);
		if (got.error !== undefined) return log("work_look_skipped", { forge: kind, reason: `valkey-${got.error}` });
		// A newer release's record is its own to follow.
		if (got.newer) return;
		if (got.record === null || !got.record.type) return void (await store.unschedule(item, kind, project));
		const record = got.record;
		let result;
		try {
			result = await lookAt({ record, forge: { ...forges[kind], reads: readsOf(kind) }, at: now() });
		} catch (error) {
			if (error?.rateLimited) {
				if (Number.isSafeInteger(error.rate?.resetAt)) await store.noteRate(kind, 0, error.rate.resetAt);
				log("work_look_failed", { forge: kind, reason: "rate-limited" });
				return "spent";
			}
			log("work_look_failed", { forge: kind, reason: Number.isSafeInteger(error?.status) ? `status-${error.status}` : "error" });
			// A look that keeps failing (a repository the credentials no longer reach) waits an hour each time and stops
			// with the item's other looks, 7 days after it last moved, rather than coming back with every lease.
			const next = nextLookOf(record, now());
			if (next === null) await stop(kind, claimed);
			else await store.schedule(item, kind, Math.max(next, now() + WORK_LOOK_UNREADABLE_MS), project, { leasedTo: claimed.leasedTo });
			return;
		}
		if (result.rate !== null && result.rate.resetAt !== null) await store.noteRate(kind, result.rate.remaining, result.rate.resetAt);
		if (result.join !== null && result.join !== item) {
			await store.joinPullRequest(result.join, item);
			await store.foldPullRequest(result.join, item, kind);
			// Issue #1895: and what a person gave the pull request.
			await joinGiven(result.join, item);
		}
		let written = null;
		const answer = await store.update(item, (current, at) => (written = applyLookFacts(current, result.facts, at)));
		if (answer === "gone") return void (await store.unschedule(item, kind, project));
		if (answer !== "ok") return log("work_look_skipped", { forge: kind, reason: typeof answer === "string" ? answer : `valkey-${answer?.error ?? "error"}` });
		if (onLook !== null) {
			try {
				written = (await onLook({ item, record: written, forge: { ...forges[kind], reads: readsOf(kind) } })) ?? written;
			} catch {
				log("follow_up_failed", { forge: kind, reason: "error" });
			}
		}
		// The title goes to its own key, after the record it is of (issue #1357). One that could not be kept costs a page the
		// words and nothing else: the log says that it happened, never which item or what it read.
		const titled = result.title !== null ? await store.noteTitle(item, result.title, { openedBy: result.openedBy }) : await store.keepTitle(item);
		if (titled?.error !== undefined) log("work_title_skipped", { forge: kind, reason: `valkey-${titled.error}` });
		// Issue #1572: its labels go to a key of their own in the same way.
		const labelled = await store.noteLabels(item, result.labels);
		if (labelled?.error !== undefined) log("work_labels_skipped", { forge: kind, reason: `valkey-${labelled.error}` });
		// Issue #1792: who opened it and who replied, in a key of their own too.
		const at = parseWorkItem(item);
		const told = said === null || at === null ? "ok" : await said.look({ item, kind, repo: at.repo, type: record.type, number: at.number, seen: result.said, etag: result.facts.etags?.[record.type === "pull_request" ? "pr" : "item"] ?? null, selfId: forges[kind].selfId?.() ?? null });
		if (told?.error !== undefined) log("work_said_skipped", { forge: kind, reason: `valkey-${told.error}` });
		// Issue #1699: who merged it, in a key of its own again. One that merged before this was kept is read in full once.
		const merger = await store.noteMerger(item, result.merged);
		if (merger?.error !== undefined) log("work_merger_skipped", { forge: kind, reason: `valkey-${merger.error}` });
		if (merger === "none" && written?.pr?.state === "merged" && written.etags?.pr !== undefined) await store.update(item, (current) => ({ ...current, etags: { ...current.etags, pr: undefined } }));
		// An unchanged item with no title kept is read in full the next time, rather than never for as long as nobody edits it. The same for its labels and its replies.
		const etag = record.type === "pull_request" ? "pr" : "item";
		if (titled === "none" || labelled === "none" || told === "none") await store.update(item, (current) => (current.etags?.[etag] === undefined ? current : { ...current, etags: { ...current.etags, [etag]: undefined } }));
		const next = nextLookOf(written, now());
		if (next === null) await stop(kind, claimed);
		// A run that ended during this look set the item's time to now: that stands, rather than this look's later time.
		else await store.schedule(item, kind, next, project, { leasedTo: claimed.leasedTo });
	}
	return {
		async tick() {
			if (running) return;
			running = true;
			minted = new Map();
			try {
				for (const kind of Object.keys(forges)) {
					const items = await store.claim(kind, { limit: limits.perTick, leaseMs: limits.leaseMs, perMinute: limits.perMinute, floor: limits.floor });
					if (!Array.isArray(items)) {
						log("work_look_skipped", { forge: kind, reason: `valkey-${items?.error ?? "error"}` });
						continue;
					}
					for (const claimed of items.slice(0, limits.perTick)) {
						let outcome;
						try {
							outcome = await lookOne(kind, claimed);
						} catch {
							log("work_look_failed", { forge: kind, reason: "error" });
						}
						// The forge's hour is spent: its other claimed items wait for their lease, the floor stops new claims.
						if (outcome === "spent") break;
					}
				}
			} finally {
				running = false;
			}
		},
	};
}
