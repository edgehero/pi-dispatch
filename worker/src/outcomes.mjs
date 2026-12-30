/**
 * What the runs delivered (issue #1308, `REQ-RUN-OUTCOMES`): the outcome records (outcome-store.mjs) joined with the run
 * records by run id, counted over 7, 30 or 90 days, with what the count covers, as the Zero touch report is (zero-touch.mjs).
 * Read by Runs' Outcomes view, an automation's page, the model comparison and the portfolio snapshot, so each number is
 * reckoned once. READS ONLY: nothing here asks a forge or writes a key.
 *
 * TWO THINGS ARE COUNTED, and they are not the same: RUNS (completed, completed with no change) and PULL REQUESTS (opened,
 * merged, their cost). A pull request belongs to a window when a run that ended in it names it, and is then judged by EVERY run
 * that names it: its cost, its touches and whether its first push was the one merged.
 *
 * UNKNOWN IS NEVER ZERO. A pull request opened before the records reach may have had runs nobody can see, so its cost, its
 * first pass and its touches are not known; one whose run has no cost on record has no cost. Those are left out of the number
 * they would falsify, counted beside it (`costUnknown`, `firstPassUnknown`, `touchUnknown`), and make it `partial`. A share with
 * nothing decided under it is null. The same for a pull request a run worked on that nobody followed (`missedOn`).
 */
import { cronRunOf } from "./bullmq-internals.mjs";
import { readCapacityRecords } from "./capacity-records.mjs";
import { recordCreditMicros } from "./cost-fold.mjs";
import { meteredMicros, notionalMicros } from "./dollar-budget.mjs";
import { OUTCOME_KINDS, OUTCOME_UNFOLLOWED_PURPOSES, isMerged, outcomePending } from "./outcome-record.mjs";
import { OUTCOME_MAX_RETENTION_DAYS, makeOutcomeStore, outcomeTtlMs } from "./outcome-store.mjs";
import { RECORD_CLOCK_SKEW_MS, RUNNER_COMPLETED_REASONS, recordedAgent } from "./run-history.mjs";
import { TOUCH_CAUSES, makeTouchStore } from "./touch-state.mjs";
import { zeroTouchProjectMatches } from "./zero-touch.mjs";

const DAY = 86_400_000;
export const OUTCOME_WINDOWS = Object.freeze([7, 30, 90]);
/** What the numbers can be split by. */
export const OUTCOME_DIMENSIONS = Object.freeze(["project", "repository", "trigger", "flow", "model", "forge"]);
/**
 * The splits whose value an outcome names itself. Every other one is told by the run's own record alone, so where that is gone nobody
 * can say whether the run belongs to a value of it: a count narrowed or split by one is then short.
 */
const OUTCOMES_OWN_DIMENSIONS = Object.freeze(["repository", "forge"]);
/** The forges a run works on and nobody follows it on: their runs are counted beside the numbers, and are in none of them. */
export const OUTCOME_ELSEWHERE = Object.freeze(["gitlab", "azure"]);
/** Why a report is partial, beside the store's own gaps (`OUTCOME_GAPS`) and the touch index's: each a word a page explains. */
export const OUTCOME_PARTIALS = Object.freeze([
	"window-cut", "runs-not-followed", "run-records-missing", "run-history-unavailable", "run-history-partial",
	"outcomes-unread", "pull-requests-cut", "costs-unknown", "touches-unknown",
]);
/** A merge nobody looked at again this long after it was seen is not being watched any more: its last look was due a day before. */
const WATCH_ENDS_MS = 8 * DAY;
/** How long after a run its follower may still be writing its record. */
const FOLLOW_GRACE_MS = 5 * 60_000;

const ms = (v) => { const at = typeof v === "number" ? v : Date.parse(v ?? ""); return Number.isSafeInteger(at) && at >= 0 ? at : null; };
const median = (values) => {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const i = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[i] : Math.round((sorted[i - 1] + sorted[i]) / 2);
};
const share = (part, whole) => (whole > 0 ? part / whole : null);

/** The trigger a run came from, as the merge gate keys it: `cron:<id>`, `rule:<row>`, or null for one no record names. */
export function outcomeTriggerOf(record) {
	const cron = cronRunOf(rootOf(record));
	if (cron !== null) return `cron:${cron.id}`;
	return Number.isSafeInteger(record?.triggerIndex) ? `rule:${record.triggerIndex}` : null;
}
/** The run a record belongs to: a recovery's is the run it continues. */
const rootOf = (record) => (typeof record?.recoveryOf === "string" && record.recoveryOf !== "" ? record.recoveryOf : record?.jobId);
/**
 * The model of a run in the split by model. One that another agent than pi worked with is a value of its own (issue #1778): the same model with another agent draws from another
 * limit and works another way, so its numbers beside pi's say whether changing it helped.
 */
export const outcomeModelKey = (model, agent) => (recordedAgent(agent) === null ? model : `${model}${WITH_AGENT}${agent}`);
/** `{ model, agent }` of such a value, `agent` null for pi. */
export function outcomeModelOf(key) {
	const at = typeof key === "string" ? key.lastIndexOf(WITH_AGENT) : -1, agent = at < 0 ? null : recordedAgent(key.slice(at + WITH_AGENT.length));
	return agent === null ? { model: key, agent } : { model: key.slice(0, at), agent };
}
const WITH_AGENT = " with ";
const modelOf = (record) => (typeof record?.provider === "string" && typeof record?.model === "string" ? outcomeModelKey(`${record.provider}/${record.model}`, record.agent) : null);

/**
 * What one run was billed and what its subscription calls would have cost, in micro-dollars: `{ billed, notional }`, `billed`
 * null when the record says neither what it settled nor what its meter counted, or counted something nobody can read. The
 * settled number already leaves the subscription's calls out; the meter's does not, so they are taken off it here (issue #1008).
 *
 * Null too for a run retried or picked up after a stall under one id: its record replaced the attempts before it, and both its
 * meter and its settled dollars are the last attempt's alone, so what the run cost is more than any number on it.
 *
 * The credit that comes with a plan (issue #1606) is neither: a run it paid for was billed nothing and called no plan. What it took of
 * that credit is `credit`, there only where it did, so that nobody takes such a run for one that cost nothing.
 */
export function outcomeCostOf(record) {
	const metered = meteredMicros(record?.tokens?.cost);
	const notional = notionalMicros(record?.tokens ?? null, metered);
	if (notional === null || record?.stalledRepick === true || (Array.isArray(record?.earlier) && record.earlier.length > 0)) return { billed: null, notional: notional ?? 0 };
	const credit = recordCreditMicros(record);
	if (credit !== null) return { billed: 0, notional: 0, ...(credit > 0 ? { credit } : {}) };
	const settled = record?.dollars?.settledMicros;
	if (Number.isSafeInteger(settled) && settled >= 0) return { billed: settled, notional };
	return { billed: metered === null ? null : metered - notional, notional };
}

/** Whether a run record is one the follower keeps an outcome for: a forge run whose container started and whose end is final. */
const isFollowed = (record) => OUTCOME_KINDS.includes(record?.kind) && isOver(record);
/** Whether its container started and its end is final: a refusal before that is no run. */
export const isOver = (record) => Number.isInteger(record.exitCode) && !OUTCOME_UNFOLLOWED_PURPOSES.includes(record.purpose) && record.reason !== "recovery-enqueued" && record.reason !== "recovery-superseded";

/** What a run works on, as the follower finds its branch: its item's number, or its schedule. Null where its record says neither. */
const placeOf = (record) => {
	const cron = cronRunOf(rootOf(record));
	if (cron !== null) return `cron:${cron.id}`;
	const item = /[#!](\d+)$/.exec(record?.target ?? "");
	return item === null ? null : `#${Number(item[1])}`;
};
const repositoryOf = (record) => (typeof record?.target === "string" ? `${record.kind}:${record.target.replace(/(?:#|!)\d+$/, "").toLowerCase()}` : null);

/**
 * Whether one of its repository's runs nobody followed (`missed`) worked on this pull request: `{ on, maybe }`. `on` lists those on
 * its number, or on the item or schedule one of its own runs was on. One on its item counts from before it was opened too: it pushed
 * to the branch the pull request then came from, as a followed one before it does. One of its schedule counts only while it was
 * open, since each of a schedule's runs is a task of its own. `maybe` is where that cannot be told: one that names no item, and one
 * that ran when it was opened where none of its own did. One on another item pushed to another branch.
 */
function missedOn(pull, missed, runs) {
	const from = (record) => ms(record.startedAt) ?? ms(record.jobCreatedAt) ?? 0;
	const before = pull.openedAt === null ? [] : missed.filter((r) => pull.mergedAt === null || from(r) <= pull.mergedAt);
	const during = before.filter((r) => ms(r.endedAt) >= pull.openedAt);
	const own = pull.runs.map((id) => runs.get(id)).filter((r) => r !== undefined);
	const places = new Set([`#${pull.number}`, ...own.map(placeOf).filter((place) => place !== null)]);
	const on = before.filter((r) => places.has(placeOf(r)) && (during.includes(r) || placeOf(r).startsWith("#")));
	const opened = own.some((r) => from(r) <= pull.openedAt);
	return { on, maybe: during.some((r) => placeOf(r) === null || (!opened && from(r) <= pull.openedAt)) };
}

const pullKey = (outcome) => (outcome.pullRequest === null ? null : `${outcome.repo}!${outcome.pullRequest}`);
/** A repository and number as a merge review's run record names them, which says no forge. */
const reviewedKey = (repo, number) => `${repo.slice(repo.indexOf(":") + 1)}#${number}`;

/** Every pull request the records name, judged by all of its runs. */
function pullsOf({ outcomes, runs, records, events, fromMs, touchFromMs, nowMs }) {
	const named = new Map();
	for (const outcome of outcomes) {
		const key = pullKey(outcome);
		if (key !== null) named.set(key, [...(named.get(key) ?? []), outcome]);
	}
	// The attempts a run lost before the one that ended it: a recovery's earlier records, whose tokens were paid too.
	const own = new Set(outcomes.map((o) => o.runId));
	const earlier = new Map();
	const reviews = new Map();
	for (const record of records) {
		if (record.purpose === "merge-review") {
			const target = typeof record.target === "string" ? record.target.toLowerCase() : null;
			if (target !== null) reviews.set(target, [...(reviews.get(target) ?? []), record]);
		} else if (!own.has(record.jobId)) earlier.set(rootOf(record), [...(earlier.get(rootOf(record)) ?? []), record]);
	}
	const forgesOf = new Map();
	for (const list of named.values()) {
		const key = reviewedKey(list[0].repo, list[0].pullRequest);
		forgesOf.set(key, (forgesOf.get(key) ?? 0) + 1);
	}
	const touched = new Map();
	const touches = [...events, ...records.flatMap((r) => (Array.isArray(r.touches) ? r.touches : []))];
	for (const e of touches) if (e?.type !== "stop" && e?.type !== "wait-end" && TOUCH_CAUSES.includes(e?.cause) && ms(e.at) !== null && e.at <= nowMs) touched.set(e.runId, Math.max(touched.get(e.runId) ?? 0, e.at));

	const pulls = new Map();
	for (const [key, list] of named) {
		list.sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt) || (a.runId < b.runId ? -1 : 1));
		const { repo, pullRequest: number } = list[0];
		const openedAt = list.map((o) => ms(o.openedAt)).find((at) => at !== null) ?? null;
		// Every run on it is on record when the pull request itself is younger than the records.
		const whole = openedAt !== null && openedAt >= fromMs;
		const merge = list.find(isMerged) ?? null;
		const lastRead = (o, kinds) => Math.max(0, ...o.looks.filter((l) => l.read && kinds.includes(l.step.split("-")[0])).map((l) => Date.parse(l.at)));
		const latest = (from, kinds) => from.reduce((best, o) => (best === null || lastRead(o, kinds) >= lastRead(best, kinds) ? o : best), null);
		const stands = merge ?? latest(list.filter((o) => o.delivery === "open" || o.delivery === "closed"), ["look", "checks", "delivery"]);
		const delivery = merge !== null ? "merged" : stands?.delivery ?? "unknown";
		// The last look at an open one that read nothing: it may have been merged since.
		const unread = delivery === "unknown" || (delivery === "open" && stands.looks.at(-1)?.read === false);
		// First pass: merged at the head the first run that pushed left. A run before it whose push nobody knows may be that one.
		const first = list.find((o) => o.change !== "none") ?? null;
		const merges = list.filter(isMerged);
		// The head that was merged, from a run that was merged at its own; without one, what the first run's own look said.
		const mergedHead = merges.find((o) => o.delivery === "merged" && o.head !== null && o.firstPass !== null)?.head ?? null;
		const firstPass = merge === null || !whole || first === null || first.change !== "pushed" || first.head === null ? null : mergedHead !== null ? first.head === mergedHead : isMerged(first) ? first.firstPass : null;
		const watched = latest(merges, ["after"]);
		const over = watched !== null && watched.after === "watching" && nowMs - (ms(watched.mergeSeenAt) ?? 0) > WATCH_ENDS_MS;
		const after = merge === null ? null : merges.some((o) => o.after === "reverted") ? "reverted" : over ? "unknown" : watched.after ?? "unknown";

		let billed = whole ? 0 : null;
		let notional = 0;
		let credit = 0;
		const add = (record) => {
			const cost = record === undefined ? { billed: null, notional: 0 } : outcomeCostOf(record);
			billed = billed === null || cost.billed === null ? null : billed + cost.billed;
			notional += cost.notional;
			credit += cost.credit ?? 0;
		};
		const touchIds = new Set();
		let touch = false;
		let starts = Infinity;
		for (const o of list) {
			const record = runs.get(o.runId);
			add(record);
			const root = record === undefined ? o.runId : rootOf(record);
			for (const lost of earlier.get(root) ?? []) add(lost);
			for (const id of [o.runId, root]) touchIds.add(id);
			const created = ms(record?.jobCreatedAt);
			for (const id of new Set([o.runId, root])) if (touched.has(id) && (created === null || touched.get(id) >= created - RECORD_CLOCK_SKEW_MS)) touch = true;
			starts = Math.min(starts, created ?? ms(record?.startedAt) ?? -1);
		}
		// A review's record names a repository and a number and no forge: the same pair on two forges is nobody's to add.
		const reviewed = reviews.get(reviewedKey(repo, number)) ?? [];
		if (reviewed.length > 0 && forgesOf.get(reviewedKey(repo, number)) > 1) billed = null;
		else for (const record of reviewed) add(record);

		const mergedAt = merge === null ? null : ms(merge.mergedAt);
		pulls.set(key, {
			key, repo, number, openedAt, delivery, unread, mergedAt, mergedBy: merge?.mergedBy ?? null, firstPass, after,
			timeToMergeMs: mergedAt !== null && openedAt !== null && mergedAt >= openedAt ? mergedAt - openedAt : null,
			billedMicros: billed, notionalMicros: notional, ...(credit > 0 ? { creditMicros: credit } : {}),
			touched: touch ? true : whole && starts >= touchFromMs ? false : null,
			runs: list.map((o) => o.runId),
		});
	}
	return pulls;
}

/** A run that ended with its work done: one that stopped to ask a person completed its container, not its work. */
const finished = (r) => r.outcome === "completed" && !RUNNER_COMPLETED_REASONS.has(r.reason);

/** The issue's numbers over some runs of the window and the pull requests they name. */
function numbersOf(rows, pulls) {
	const named = [...new Set(rows.map((r) => r.pull).filter((k) => k !== null))].map((k) => pulls.get(k));
	const merged = named.filter((p) => p.delivery === "merged");
	const closed = named.filter((p) => p.delivery === "closed").length;
	const passes = merged.filter((p) => p.firstPass !== null);
	const priced = merged.filter((p) => p.billedMicros !== null);
	const times = merged.map((p) => p.timeToMergeMs).filter((v) => v !== null);
	const after = (word) => merged.filter((p) => p.after === word).length;
	const billed = priced.reduce((n, p) => n + p.billedMicros, 0);
	const out = {
		runs: rows.length,
		completed: rows.filter(finished).length,
		noChange: rows.filter((r) => finished(r) && r.change === "none").length,
		unread: rows.filter((r) => r.unread).length,
		pullRequests: named.length,
		merged: merged.length,
		closedUnmerged: closed,
		open: named.filter((p) => p.delivery === "open").length,
		mergeShare: share(merged.length, merged.length + closed),
		firstPass: passes.filter((p) => p.firstPass).length,
		firstPassUnknown: merged.length - passes.length,
		firstPassShare: share(passes.filter((p) => p.firstPass).length, passes.length),
		timeToMergeMs: median(times),
		timeToMergeUnknown: merged.length - times.length,
		mergedBilledMicros: priced.length > 0 ? billed : null,
		costPerMergedMicros: priced.length > 0 ? Math.round(billed / priced.length) : null,
		notionalPerMergedMicros: priced.length > 0 ? Math.round(priced.reduce((n, p) => n + p.notionalMicros, 0) / priced.length) : null,
		...(priced.some((p) => p.creditMicros > 0) ? { creditPerMergedMicros: Math.round(priced.reduce((n, p) => n + (p.creditMicros ?? 0), 0) / priced.length) } : {}),
		costUnknown: merged.length - priced.length,
		costInDoubt: priced.filter((p) => p.costInDoubt).length,
		mergedNoTouch: merged.filter((p) => p.touched === false).length,
		touchUnknown: merged.filter((p) => p.touched === null).length,
		reverted: after("reverted"), checksFailed: after("checks-failed"), stable: after("stable"), watching: after("watching"), afterUnknown: after("unknown"),
	};
	const reasons = [];
	if (rows.some((r) => r.record === null)) reasons.push("run-records-missing");
	if (out.unread > 0 || named.some((p) => p.unread)) reasons.push("outcomes-unread");
	if (named.some((p) => p.cut)) reasons.push("pull-requests-cut");
	if (out.costUnknown > 0) reasons.push("costs-unknown");
	if (out.touchUnknown > 0) reasons.push("touches-unknown");
	return { ...out, partial: reasons.length > 0, reasons };
}

/**
 * The report, from what was read. PURE: `nowMs` is the clock, `coverage.fromMs` the instant every source reaches back to and
 * `coverage.touchFromMs` the touch index's own, and `coverage.mirrorFromMs` where the other hosts' runs begin when that is
 * later than was asked for (absent when it is not, or when no other host is named). `filters` holds any of the dimensions (`project` as the Zero touch report
 * reads it, `~` for runs of no project). `{ version, windowDays, coverage, totals, groups, pulls, rows }`; `totals.partial` is
 * whether any number in it may be short, for the window or for the reasons it names.
 *
 * A run whose record is gone (`recorded` false on its row) is in no narrowed number that only a run record can place, which makes that
 * number short (`run-records-missing`), and in each split by one it is a group of its own, `{ key: null, recorded: false }`.
 *
 * `triggerOf` names the trigger a run came from, for a reader that has the triggers file: a row's number alone may be another
 * entry's by now. `coverage.elsewhere` is `[{ forge, runs }]`, the window's runs on a forge nobody follows, which no number counts.
 */
export function computeOutcomes({ outcomes = [], records = [], events = [], nowMs, windowDays = 30, coverage = {}, filters = {}, triggerOf = outcomeTriggerOf } = {}) {
	if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError("nowMs must be an injected non-negative millisecond clock");
	if (!OUTCOME_WINDOWS.includes(windowDays)) throw new TypeError("windowDays must be 7, 30 or 90");
	const requestedFromMs = Math.max(0, nowMs - windowDays * DAY);
	const sinceMs = Math.min(nowMs, Math.max(0, Number.isFinite(coverage.fromMs) ? coverage.fromMs : nowMs));
	const fromMs = Math.max(requestedFromMs, sinceMs);
	const touchFromMs = Number.isFinite(coverage.touchFromMs) ? coverage.touchFromMs : nowMs;
	const reasons = new Set(Array.isArray(coverage.reasons) ? coverage.reasons : []);
	if (sinceMs > requestedFromMs) reasons.add("window-cut");
	const runs = new Map(records.filter((r) => typeof r?.jobId === "string").map((r) => [r.jobId, r]));
	const kept = outcomes.filter((o) => Date.parse(o.endedAt) <= nowMs);
	const pulls = pullsOf({ outcomes: kept, runs, records, events, fromMs: sinceMs, touchFromMs, nowMs });
	const followed = new Set(kept.map((o) => o.runId));
	const missed = records.filter((r) => isFollowed(r) && !followed.has(r.jobId) && ms(r.endedAt) !== null && ms(r.endedAt) <= nowMs - FOLLOW_GRACE_MS);
	const missedBy = new Map();
	for (const r of missed) missedBy.set(repositoryOf(r), [...(missedBy.get(repositoryOf(r)) ?? []), r]);
	const missedPulls = new Map();
	for (const [key, p] of pulls) {
		p.cut = p.openedAt === null || p.openedAt < sinceMs;
		// Its cost without such a run's is too low, so it has none; where nobody can tell, it says so.
		const { on, maybe } = missedOn(p, missedBy.get(p.repo) ?? [], runs);
		for (const r of on) missedPulls.set(r.jobId, [...(missedPulls.get(r.jobId) ?? []), key]);
		if (on.length > 0) p.billedMicros = null;
		p.costInDoubt = on.length === 0 && maybe && p.billedMicros !== null;
	}

	const wanted = Object.entries(filters).filter(([name, value]) => OUTCOME_DIMENSIONS.includes(name) && value !== null && value !== undefined);
	const matches = (row) => wanted.every(([name, value]) => (name === "project" ? row.record !== null && zeroTouchProjectMatches(row.project, value) : row[name] === value));
	/** What a run record says of every dimension, whichever forge it is on. */
	const placed = (record) => ({ record, project: record.project ?? null, repository: repositoryOf(record), trigger: triggerOf(record), flow: record.flow ?? null, model: modelOf(record), forge: record.kind });
	const inWindow = kept.filter((o) => Date.parse(o.endedAt) >= fromMs).map((o) => {
		const record = runs.get(o.runId) ?? null;
		const cost = record === null ? { billed: null, notional: 0 } : outcomeCostOf(record);
		return {
			runId: o.runId, endedAt: Date.parse(o.endedAt), record, recorded: record !== null, pull: pullKey(o), change: o.change, delivery: o.delivery,
			// Whether the run's own record says less than it should: its change or what it opened could not be read.
			unread: o.change === "unknown" || (o.delivery === "unknown" && o.looks.length > 0),
			// Whether a look is still to come: until then an empty field is not read yet, and after it nobody will read it.
			pending: outcomePending(o, nowMs),
			outcome: record?.outcome ?? null, reason: record?.reason ?? null, project: record?.project ?? null, repository: o.repo, trigger: record === null ? null : triggerOf(record), flow: record?.flow ?? null, model: record === null ? null : modelOf(record), forge: o.kind, target: record?.target ?? null,
			checks: o.checks, checksEditable: o.checksEditable, review: o.review, after: o.after, billedMicros: cost.billed, notionalMicros: cost.notional, ...(cost.credit > 0 ? { creditMicros: cost.credit } : {}),
		};
	});
	const rows = inWindow.filter(matches);
	const byOutcome = wanted.filter(([name]) => OUTCOMES_OWN_DIMENSIONS.includes(name));
	if (inWindow.some((row) => !row.recorded && byOutcome.every(([name, value]) => row[name] === value))) reasons.add("run-records-missing");
	const shownKeys = new Set(rows.map((r) => r.pull).filter((k) => k !== null));
	const shown = [...shownKeys].map((k) => pulls.get(k));
	// A forge run with no outcome record was not followed: its worker had outcomes off, or could not write one. One before the
	// window, or outside the split, counts too where a pull request shown was open or where it worked on one: what it did there is not in
	// the numbers.
	const mayBeOn = (repository, endedAt) => shown.some((p) => p.repo === repository && p.openedAt !== null && endedAt >= p.openedAt);
	const notFollowed = missed.filter((r) => {
		const repository = repositoryOf(r);
		return mayBeOn(repository, ms(r.endedAt)) || (missedPulls.get(r.jobId) ?? []).some((key) => shownKeys.has(key)) || (ms(r.endedAt) >= fromMs && matches(placed(r)));
	});
	const unfollowed = notFollowed.length;
	if (unfollowed > 0) reasons.add("runs-not-followed");
	// Another host's runs are in the mirror alone. Where it begins after the window, or after a pull request shown was opened,
	// one of them may be missing, whatever this host's own files reach back to.
	if (Number.isFinite(coverage.mirrorFromMs) && coverage.mirrorFromMs > Math.min(fromMs, ...shown.map((p) => p.openedAt ?? Infinity))) reasons.add("run-history-partial");

	const other = records.filter((r) => OUTCOME_ELSEWHERE.includes(r?.kind) && isOver(r) && ms(r.endedAt) !== null && ms(r.endedAt) >= fromMs && ms(r.endedAt) <= nowMs && matches(placed(r)));
	const elsewhere = OUTCOME_ELSEWHERE.map((forge) => ({ forge, runs: other.filter((r) => r.kind === forge).length })).filter((row) => row.runs > 0);

	const totals = numbersOf(rows, pulls);
	const all = [...new Set([...reasons, ...totals.reasons])];
	const groups = Object.fromEntries(OUTCOME_DIMENSIONS.map((name) => {
		const by = new Map();
		const placeable = (row) => row.recorded || OUTCOMES_OWN_DIMENSIONS.includes(name);
		const gone = rows.filter((row) => !placeable(row));
		for (const row of rows) if (placeable(row)) by.set(row[name], [...(by.get(row[name]) ?? []), row]);
		// A run nobody can place may be any group's, so each may be short of it.
		const group = (key, recorded, list) => {
			const n = numbersOf(list, pulls);
			return { key, recorded, ...n, ...(gone.length > 0 && !n.reasons.includes("run-records-missing") ? { partial: true, reasons: ["run-records-missing", ...n.reasons] } : {}) };
		};
		const placed = [...by].map(([key, list]) => group(key, true, list)).sort((a, b) => b.runs - a.runs || String(a.key).localeCompare(String(b.key)));
		return [name, gone.length > 0 ? [...placed, group(null, false, gone)] : placed];
	}));
	return {
		version: 1, windowDays,
		coverage: { requestedFromMs, fromMs, toMs: nowMs, partial: all.length > 0, reasons: all, unfollowed, unfollowedFromMs: unfollowed === 0 ? null : Math.min(...notFollowed.map((r) => ms(r.endedAt))), elsewhere },
		totals: { ...totals, partial: all.length > 0, reasons: all },
		groups,
		pulls: shown,
		rows: rows.map(({ record: _record, ...row }) => row),
	};
}

/**
 * The numbers a portfolio snapshot gives of a project's last 30 days (issue #1318, `outcomes30d`), from `computeOutcomes`'
 * `totals` or one of its groups: whole numbers and one boolean, `costPerMergedMicros` null where no merged pull request has a
 * known cost. `complete` is false when anything made a number short, the window included.
 */
export function outcomes30dOf(numbers, coverage) {
	return {
		pullRequests: numbers.pullRequests, merged: numbers.merged, closedUnmerged: numbers.closedUnmerged, open: numbers.open, firstPass: numbers.firstPass,
		reverted: numbers.reverted, noChange: numbers.noChange, mergedNoTouch: numbers.mergedNoTouch, costPerMergedMicros: numbers.costPerMergedMicros,
		...(numbers.creditPerMergedMicros > 0 ? { creditPerMergedMicros: numbers.creditPerMergedMicros } : {}),
		complete: numbers.partial !== true && coverage?.partial !== true,
	};
}

/** How many weeks back `outcomesByWeek` goes at most. */
export const OUTCOME_WEEKS = 8;

/**
 * What was merged in each of the last weeks (issue #1713), oldest first, from a report of `computeOutcomes` that covers them: a line
 * says whether a number gets better, which one number over the whole window cannot. PURE.
 *
 * A week is seven days that end when the report does, or a whole number of weeks before that, so the newest is always a whole one. A
 * pull request stands in the week it was MERGED in and in no other, so weeks add up, which windows over runs do not. A week that
 * begins before the report's own records (`coverage.fromMs`) is left out: some of its merges are gone, and a short count
 * would draw as a bad week. Its numbers are counts and never shares: how few are too few for a share is the reader's rule.
 *
 * `{ fromMs, weeks: [{ fromMs, toMs, merged, firstPass, firstPassKnown, noTouch, touchKnown, billedMicros, priced, costInDoubt }], undated }`.
 * Each number says of how many it is known; `billedMicros` is null where no cost is. `undated` counts the merged ones whose moment
 * no record says, which are in no week.
 */
export function outcomesByWeek(report, { weeks = OUTCOME_WEEKS } = {}) {
	if (!Number.isSafeInteger(weeks) || weeks < 1) throw new TypeError("weeks must be a whole number of 1 or more");
	const { fromMs, toMs } = report.coverage;
	const merged = report.pulls.filter((p) => p.delivery === "merged");
	const out = [];
	for (let i = weeks - 1; i >= 0; i -= 1) {
		const end = toMs - i * 7 * DAY;
		const start = end - 7 * DAY;
		if (start < fromMs) continue;
		const of = merged.filter((p) => p.mergedAt !== null && p.mergedAt > start && p.mergedAt <= end);
		const priced = of.filter((p) => p.billedMicros !== null);
		out.push({
			fromMs: start, toMs: end, merged: of.length,
			firstPass: of.filter((p) => p.firstPass === true).length, firstPassKnown: of.filter((p) => p.firstPass !== null).length,
			noTouch: of.filter((p) => p.touched === false).length, touchKnown: of.filter((p) => p.touched !== null).length,
			billedMicros: priced.length > 0 ? priced.reduce((n, p) => n + p.billedMicros, 0) : null, priced: priced.length,
			costInDoubt: priced.filter((p) => p.costInDoubt).length,
		});
	}
	return { fromMs, weeks: out, undated: merged.filter((p) => p.mergedAt === null).length };
}

/**
 * Read and count. `state` is `ready`; `off` where this machine follows nothing (`enabled` false) and nothing is kept; `not-started`
 * when no worker has followed a run yet; or `unavailable` when the outcome store did not answer. Only `ready` has numbers to
 * show. Each machine has its own `PI_OUTCOMES`, so one that is off still shows what the others followed; `followedHere` is this one's. `yielding` reads this host's files without holding the event loop, for a caller inside a running worker. With
 * `weeks`, a ready report also holds the last weeks (`outcomesByWeek`), counted from the same read over its own 90 days. Never throws
 * for a store or a history that cannot be read.
 */
export async function readOutcomes({ redis = null, logsDir, retentionDays = 30, localHost = null, now = Date.now, windowDays = 30, filters = {}, fs, timeoutMs, indexMax, enabled = true, yielding = false, triggerOf, weeks = false } = {}) {
	const nowMs = now();
	const nothing = (state, reasons) => ({ ...computeOutcomes({ nowMs, windowDays, filters, coverage: { fromMs: nowMs, reasons } }), state, followedHere: enabled });
	if (redis === null) return nothing("unavailable", ["outcomes-unavailable"]);
	const bound = timeoutMs ? { timeoutMs } : {};
	const keptDays = outcomeTtlMs(retentionDays) / DAY;
	const [kept, runs, touches] = await Promise.all([
		makeOutcomeStore({ redis, now, retentionDays, ...bound }).readAll(),
		readCapacityRecords({ redis, logsDir, sinceMs: Math.max(0, nowMs - Math.min(keptDays, OUTCOME_MAX_RETENTION_DAYS) * DAY), nowMs, retentionDays, localHost, fs, yielding, ...bound, ...(indexMax ? { indexMax } : {}) }),
		makeTouchStore({ redis, retentionDays, now, ...bound }).read(),
	]);
	if (kept.coverage.reasons.includes("outcomes-unavailable")) return nothing("unavailable", kept.coverage.reasons);
	if (!enabled && kept.records.length === 0 && (kept.coverage.reasons.length === 0 || kept.coverage.reasons.includes("outcomes-not-started"))) return nothing("off", []);
	if (kept.coverage.reasons.includes("outcomes-not-started")) return nothing("not-started", kept.coverage.reasons);
	const reasons = [...kept.coverage.reasons];
	const local = runs.coverage.local;
	const mirror = runs.coverage.mirror;
	// The history covers what either source does; a host whose runs neither holds shows as an outcome with no run record.
	const historyFrom = Math.min(local?.fromMs ?? Infinity, mirror?.fromMs ?? Infinity);
	if (historyFrom === Infinity) reasons.push("run-history-unavailable");
	else if (runs.coverage.skipped > 0 || runs.coverage.newerSkipped > 0 || runs.mirrorState.startsWith("unreachable")) reasons.push("run-history-partial");
	// This host's runs are whole in its own files, so a young mirror hides nothing unless another host is named.
	const own = localHost === null ? runs.coverage.localHosts : [localHost];
	const others = local === null || [...runs.coverage.localHosts, ...(mirror?.hosts ?? [])].some((host) => !own.includes(host));
	const facts = {
		outcomes: kept.records, records: runs.records, events: touches.events, nowMs, filters, triggerOf,
		coverage: { fromMs: Math.max(kept.coverage.fromMs, historyFrom === Infinity ? 0 : historyFrom), touchFromMs: touches.coverage.fromMs, ...(mirror?.truncated && others ? { mirrorFromMs: mirror.fromMs } : {}), reasons },
	};
	return { ...computeOutcomes({ ...facts, windowDays }), state: "ready", followedHere: enabled, ...(weeks ? { weeks: outcomesByWeek(computeOutcomes({ ...facts, windowDays: 90 })) } : {}) };
}
