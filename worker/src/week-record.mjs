/**
 * What one week moved in a project (issue #1572, `REQ-WEEK-RESULT`, `INT-WEEK-RECORD`): the tasks that finished in it by what they were
 * for, what every job of the project cost in it, and how far the goal came. Pure: the runs, the work records, the plans and the zone come
 * in, no store, no file and no clock of its own. `week-store.mjs` reads and keeps; the console's page reads the same record.
 *
 * WHEN. Monday 00:00 to the next Monday 00:00 in the console's time zone, so a week with a clock change is 167 or 169 hours. A run counts
 * in the week it ended, as in every window of Spend; a task in the week it finished.
 *
 * A TASK is an item a job of the project worked on: an issue or pull request, with its own pull request as one, or a task pi-dispatch
 * keeps itself. It FINISHED when its pull request merged, when it was closed as done, or when a person applied its change. One closed as
 * not planned did not. It counts once: a second pull request of a task that finished in an earlier week adds nothing.
 *
 * WHAT IT WAS FOR is `task-kinds.mjs`' answer from the person's rules: its labels, and the automation of the first run on it.
 *
 * MONEY. What was paid and what plans carried at list price are two amounts, as Spend has them (`paidOf`), and nothing here adds them up.
 *
 * UNKNOWN IS NEVER ZERO. `short` names why a number may be too low, a closed word each, and `days` which days of the week no record
 * reaches. A page then says "at least".
 */
import { recordInProject } from "./cost-fold.mjs";
import { automationIndex, automationOfRun } from "./run-automation.mjs";
import { isProjectId } from "./project-id.mjs";
import { targetSeparator } from "./forges.mjs";
import { parseProgress } from "./progress-record.mjs";
import { paidOf, recordInstant } from "./spend-money.mjs";
import { TASK_KINDS, TASK_KIND_NONE, taskKindOf } from "./task-kinds.mjs";
import { WORK_ITEM_RE, WORK_RECORD_VERSION, runItemOf } from "./work-record.mjs";

export const WEEK_RECORD_VERSION = 1;
/** What a task is counted as, in the order the bars draw them. */
export const WEEK_KINDS = Object.freeze([...TASK_KINDS, TASK_KIND_NONE]);
/**
 * Why a week's numbers may be too low, each a word a page explains: runs past what is kept (`days` names which days), runs before the week that
 * are gone, whose tasks may have finished in it, records that were there and not read, a cost no run could say, the work records, the
 * labels a rule asks for, the triggers file, the plans' file and the goal's own.
 */
export const WEEK_SHORT = Object.freeze(["days-gone", "earlier-runs-gone", "runs-unread", "costs-unknown", "tasks-unread", "labels-unread", "automations-unread", "plans-unread", "goal-unread"]);
/** The most tasks one record names; past it the counts still hold them all. */
export const WEEK_TASKS_MAX = 300;
/** The most automations it names as where the pipeline's own tasks came from. */
export const WEEK_FROM_MAX = 5;
/**
 * How long before the week its runs are read: a task that finished in it was worked on before, and a person's own pushes keep a pull request
 * alive after its last run. Three weeks, so that a week that just ended still fits in the 30 days a deployment keeps by itself.
 */
export const WEEK_REACH_BEFORE_MS = 21 * 86_400_000;
/** The looks follow an item this long after it last moved (`WORK_LOOK_STOP_MS`, pr-look.mjs). */
const LOOKED_FOR_MS = 7 * 86_400_000;

const DAY_MS = 86_400_000;
const DATE_RE = /^20\d{2}-\d{2}-\d{2}$/;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v) => Number.isSafeInteger(v) && v >= 0;

// ---- the calendar ------------------------------------------------------------------------------------------------------------------

const formats = new Map();
function dateFormat(zone) {
	if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }));
	return formats.get(zone);
}
/** Whether this build knows the zone. */
export function isZone(zone) {
	if (typeof zone !== "string" || zone === "" || zone.length > 64) return false;
	try { dateFormat(zone); return true; } catch { return false; }
}
/** The calendar day an instant is on in `zone`, `YYYY-MM-DD`. */
function dateAt(zone, ms) {
	const p = Object.fromEntries(dateFormat(zone).formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
	return `${p.year}-${p.month}-${p.day}`;
}
const shifted = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
/** The first instant of a day in `zone`: midnight, or the first minute there is where the clock skips it. */
function dayStart(zone, date) {
	let [lo, hi] = [Date.parse(`${date}T00:00:00Z`) - 15 * 3_600_000, Date.parse(`${date}T00:00:00Z`) + 15 * 3_600_000];
	while (hi - lo > 1) {
		const mid = Math.floor((lo + hi) / 2);
		if (dateAt(zone, mid) >= date) hi = mid;
		else lo = mid;
	}
	return hi;
}

/** A week by its Monday: `{ week, zone, fromMs, toMs, days: [{ date, fromMs }] }`, or null for a day that is no Monday. */
export function weekOf(week, zone) {
	if (!DATE_RE.test(week ?? "") || !isZone(zone)) return null;
	const at = new Date(`${week}T00:00:00Z`);
	if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== week || at.getUTCDay() !== 1) return null;
	const days = [0, 1, 2, 3, 4, 5, 6].map((n) => shifted(week, n)).map((date) => ({ date, fromMs: dayStart(zone, date) }));
	return { week, zone, fromMs: days[0].fromMs, toMs: dayStart(zone, shifted(week, 7)), days };
}
/** The week an instant is in. */
export function weekAt(ms, zone) {
	const date = dateAt(zone, ms);
	return weekOf(shifted(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7)), zone);
}
/** The Monday `n` weeks after (or, below 0, before) a Monday. */
export const weekAfter = (week, n = 1) => shifted(week, 7 * n);

// ---- the tasks ---------------------------------------------------------------------------------------------------------------------

const merged = (facts) => facts?.pr?.state === "merged" && count(facts.pr.closedAt ?? facts.closedAt);

/**
 * When an item finished: `{ at }`, null for one that did not or that nobody can say of, or `{ newer: true }` where a newer release wrote
 * its work record. `facts` its lane facts, `done` what the roadmap's last read says of it (`{ closedAt, reason }`).
 */
export function finishOf(facts, done) {
	const newer = plain(facts) && Number.isSafeInteger(facts.v) && facts.v > WORK_RECORD_VERSION;
	const own = plain(facts) && !newer ? facts : null;
	// The first merge counts: a later pull request of the same task is the one its facts name since.
	if (count(own?.firstMergedAt)) return { at: own.firstMergedAt };
	if (merged(own)) return { at: own.pr.closedAt ?? own.closedAt };
	// How an item closed is the forge's to say: the roadmap's read keeps it, and since issue #1572 a look does.
	if (done !== undefined && Number.isFinite(done.closedAt)) return done.reason === "not-planned" ? null : { at: done.closedAt };
	if (newer) return { newer: true };
	if (own?.type !== "issue" || own.itemState !== "closed" || !count(own.closedAt)) return null;
	return ["completed", "closed"].includes(own.closedAs) ? { at: own.closedAt } : null;
}

/**
 * The project's tasks that finished in the week: `{ tasks: [{ ref, at, kind, automation }], unread, unlabelled }`. `runs` every kept run of
 * the project, those before the week among them; `facts`, `done` and `labels` maps by item; `kept` its own tasks in a folder that a person
 * applied, `[{ ref, at }]`; `before` the references earlier weeks counted; `rows` the automations (`automationRows`); `aliases` which issue a
 * job's own pull request belongs to. `behind` where an item was still to be looked at in the week or after it, and was not: what became of
 * it in the week is not known yet.
 */
function tasksOf({ week, runs, facts, done, labels, kept, before, rules, rows, aliases }) {
	const index = automationIndex(rows);
	const byItem = new Map();
	for (const record of runs) {
		const own = runItemOf(record);
		if (own === null) continue;
		const item = aliases.get(own) ?? own;
		if (!byItem.has(item)) byItem.set(item, []);
		byItem.get(item).push(record);
	}
	// A job's pull request is its issue's task: its runs are the issue's, and it is no task of its own.
	for (const [item, list] of [...byItem]) {
		const own = facts.get(item);
		const m = /^([a-z]+):(.+)[#!]\d+$/.exec(item);
		if (own?.type !== "issue" || m === null || !count(own.pr?.number)) continue;
		const pull = `${m[1]}:${m[2]}${targetSeparator(m[1], "pull_request")}${own.pr.number}`;
		if (pull === item || !byItem.has(pull)) continue;
		list.push(...byItem.get(pull));
		byItem.delete(pull);
	}
	const out = { tasks: [], unread: false, unlabelled: false, behind: false };
	const add = (ref, at, given) => {
		const { kind, unsure } = taskKindOf(rules, given);
		if (unsure) out.unlabelled = true;
		out.tasks.push({ ref, at, kind, automation: given.automation?.called ?? null });
	};
	const inWeek = (at) => at >= week.fromMs && at < week.toMs;
	for (const [item, list] of byItem) {
		if (before.has(item)) continue;
		const own = facts.get(item);
		const finish = finishOf(own, done.get(item));
		if (finish?.newer) out.unread = true;
		if (finish === null && done.get(item) === undefined) {
			// Nobody could look: no record of an item a job did work on, one past the looks' bounds, or one its forge refused.
			if (plain(own) ? own.look === "capped" || own.unreadable === true || own.itemUnread === true : list.some((record) => record.budgetReserved !== false)) out.unread = true;
			// The last look is the one that ends them, a week after the item moved (`nextLookOf`): with none that late, nobody saw what came of it.
			const moved = Math.max(0, ...[own?.lastRunAt, own?.pr?.movedAt, own?.pr?.closedAt, own?.since].filter(count));
			if (plain(own) && own.itemState !== "closed" && own.look !== "capped" && (own.lookedAt ?? 0) < Math.min(week.toMs, moved + LOOKED_FOR_MS)) out.behind = true;
		}
		if (finish === null || finish.newer || !inWeek(finish.at)) continue;
		const made = [...list].sort((a, b) => recordInstant(a) - recordInstant(b)).map((record) => automationOfRun(record, index)).find((row) => row) || null;
		add(item, finish.at, { labels: labels.get(item) ?? null, automation: made });
	}
	for (const { ref, at } of kept) if (inWeek(at) && !before.has(ref)) add(ref, at, { labels: [], automation: null });
	out.tasks.sort((a, b) => a.at - b.at || a.ref.localeCompare(b.ref));
	return out;
}

/**
 * The goal's own tasks at the end of the week: `{ done, of, moved }`, or null where no plan stood in it. The plans that were open in it or
 * ended in it; `moved` how many of their issues closed in it, so the number of the week before is `done - moved` whatever was planned since.
 */
export function weekGoalOf(plans, week) {
	const stood = plans.filter((p) => ["open", "done", "closed"].includes(p.state) && Date.parse(p.at) < week.toMs && (p.endedAt === undefined || Date.parse(p.endedAt) >= week.fromMs));
	const closes = stood.flatMap((p) => p.tasks.filter((t) => t.state === "made").map((t) => Date.parse(t.closedAt ?? "")));
	const of = stood.reduce((n, p) => n + p.tasks.length, 0);
	return of === 0 ? null : { done: closes.filter((at) => at < week.toMs).length, of, moved: closes.filter((at) => at >= week.fromMs && at < week.toMs).length };
}

/**
 * One project's week, as it is kept. `week` from `weekOf`, `records` every run read (any project's), `wholeFromMs` from when on every machine's
 * runs were read, `unread` whether some of them could not be, `subscriptions` and `pricing` as `paidOf` takes them, `plans` the goal's
 * plans or null where they were not read, `short` the caller's own reasons, `nowMs` the end of what is counted in a week that is not over.
 */
export const weekRecordOf = (given) => weekCountOf(given).record;
/** The same with `behind`: whether the looks have still to catch up with the week's end, so that a week that is over can wait for them. */
export function weekCountOf({ project, week, nowMs, records, wholeFromMs = 0, unread = false, subscriptions = [], pricing, rules = [], rows = null, facts = new Map(), done = new Map(), labels = new Map(), kept = [], before = new Set(), aliases = new Map(), plans = [], short = [] }) {
	const own = records.filter((r) => recordInProject(r, project));
	const inWeek = own.filter((r) => { const at = recordInstant(r); return at >= week.fromMs && at < week.toMs; });
	const { tasks, unread: tasksUnread, unlabelled, behind } = tasksOf({ week, runs: own.filter((r) => recordInstant(r) < week.toMs), facts, done, labels, kept, before, rules, rows: rows ?? [], aliases });
	const why = new Set(short);
	const paid = paidOf(inWeek, { subscriptions, pricing });
	// Without the plans file a plan's use looks like money paid, so what was paid is not known.
	if (why.has("plans-unread") && inWeek.length > 0) paid.paidMicros = null;
	// The days no kept run reaches, whole or in part, up to now.
	const days = week.days.filter((d) => d.fromMs < wholeFromMs && d.fromMs <= nowMs).map((d) => d.date);
	if (days.length > 0) why.add("days-gone");
	if (wholeFromMs > week.fromMs - WEEK_REACH_BEFORE_MS) why.add("earlier-runs-gone");
	if (unread) why.add("runs-unread");
	if (paid.paidUnpriced > 0) why.add("costs-unknown");
	if (tasksUnread || (behind && nowMs >= week.toMs)) why.add("tasks-unread");
	if (unlabelled) why.add("labels-unread");
	if (rows === null && rules.some((rule) => rule.automation !== undefined)) why.add("automations-unread");
	if (plans === null) why.add("goal-unread");
	const from = new Map();
	for (const t of tasks) if (t.kind === "self" && t.automation !== null) from.set(t.automation, (from.get(t.automation) ?? 0) + 1);
	const record = {
		v: WEEK_RECORD_VERSION, project, week: week.week, zone: week.zone, fromMs: week.fromMs, toMs: week.toMs, closedAt: nowMs,
		finished: Object.fromEntries(WEEK_KINDS.map((kind) => [kind, tasks.filter((t) => t.kind === kind).length])),
		selfFrom: [...from].map(([automation, n]) => ({ automation, n })).sort((a, b) => b.n - a.n || a.automation.localeCompare(b.automation)).slice(0, WEEK_FROM_MAX),
		tasks: tasks.slice(0, WEEK_TASKS_MAX).map(({ ref, kind }) => ({ ref, kind })),
		runs: inWeek.length,
		paid: { micros: paid.paidMicros, floor: paid.paidFloor === true, estimated: paid.paidEstimated === true },
		plan: { micros: paid.planListMicros, unknown: paid.planListUnknown > 0 },
		goal: plans === null ? null : weekGoalOf(plans, week),
		short: WEEK_SHORT.filter((word) => why.has(word)), days,
	};
	return { record, behind };
}

/** A stored week, checked field by field: null for one that does not read, `{ newer: true }` for a later release's. */
export function parseWeek(raw) {
	let w;
	try { w = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; }
	if (!plain(w) || !Number.isSafeInteger(w.v) || w.v < 1) return null;
	if (w.v > WEEK_RECORD_VERSION) return { newer: true };
	const amount = (v) => v === null || count(v);
	const ok = isProjectId(w.project) && weekOf(w.week, w.zone) !== null && count(w.fromMs) && count(w.toMs) && w.fromMs < w.toMs && count(w.closedAt)
		&& plain(w.finished) && WEEK_KINDS.every((kind) => count(w.finished[kind])) && count(w.runs)
		&& plain(w.paid) && amount(w.paid.micros) && plain(w.plan) && amount(w.plan.micros)
		&& Array.isArray(w.selfFrom) && w.selfFrom.length <= WEEK_FROM_MAX && w.selfFrom.every((f) => plain(f) && typeof f.automation === "string" && f.automation.length <= 200 && count(f.n))
		&& Array.isArray(w.tasks) && w.tasks.length <= WEEK_TASKS_MAX && w.tasks.every((t) => plain(t) && WORK_ITEM_RE.test(t.ref ?? "") && WEEK_KINDS.includes(t.kind))
		&& (w.goal === null || (plain(w.goal) && [w.goal.done, w.goal.of, w.goal.moved].every(count) && w.goal.moved <= w.goal.done && w.goal.done <= w.goal.of))
		&& Array.isArray(w.short) && w.short.every((word) => WEEK_SHORT.includes(word)) && Array.isArray(w.days) && w.days.length <= 7 && w.days.every((d) => DATE_RE.test(d));
	if (!ok) return null;
	// Issue #1668: a part of its own, so one that does not read leaves the week what it was, with its parts not known.
	const progress = parseProgress(w.progress);
	return {
		v: w.v, project: w.project, week: w.week, zone: w.zone, fromMs: w.fromMs, toMs: w.toMs, closedAt: w.closedAt,
		finished: Object.fromEntries(WEEK_KINDS.map((kind) => [kind, w.finished[kind]])), selfFrom: w.selfFrom.map(({ automation, n }) => ({ automation, n })),
		tasks: w.tasks.map(({ ref, kind }) => ({ ref, kind })), runs: w.runs,
		paid: { micros: w.paid.micros, floor: w.paid.floor === true, estimated: w.paid.estimated === true }, plan: { micros: w.plan.micros, unknown: w.plan.unknown === true },
		goal: w.goal === null ? null : { done: w.goal.done, of: w.goal.of, moved: w.goal.moved }, short: [...w.short], days: [...w.days],
		...(progress !== null && { progress }),
	};
}

// ---- what it says ------------------------------------------------------------------------------------------------------------------

/** What each product task cost, `{ paidMicros, planMicros }`, each null where it is not known, or null for a week with no product task: nothing is divided by zero, and the two are never one sum. */
export function weekEach(record) {
	const n = record.finished.product;
	const each = (micros) => (micros === null ? null : Math.round(micros / n));
	return n === 0 ? null : { paidMicros: each(record.paid.micros), planMicros: each(record.plan.micros) };
}

/** The most suggestions a week has. */
export const WEEK_SUGGESTIONS_MAX = 2;
/** From how many of the pipeline's own tasks one automation is worth a look, where it made more than half of them. */
export const WEEK_SELF_MIN = 2;
/**
 * What to change, from the counts alone, a fixed rule for each and at most two: `{ rule: "self-from", automation, n, of }`, most of the
 * pipeline's own tasks came from one automation; `{ rule: "decision", id, holds }`, the open decision that holds up the most of the goal.
 * `decisions` is `openDecisions`' list, the one that holds up the most first.
 */
export function weekSuggestions(record, { decisions = [] } = {}) {
	const top = record.selfFrom[0];
	const own = record.finished.self;
	const holds = decisions.find((d) => d.unblocks.length > 0);
	return [
		...(top !== undefined && top.n >= WEEK_SELF_MIN && top.n * 2 > own ? [{ rule: "self-from", automation: top.automation, n: top.n, of: own }] : []),
		...(holds !== undefined ? [{ rule: "decision", id: holds.id, holds: holds.unblocks.length }] : []),
	].slice(0, WEEK_SUGGESTIONS_MAX);
}
