/**
 * About when a task is done (issue #1699, `INT-TASK-CLOCK-KEYS`): what a task took, what the last ones of its automation took, and what that says
 * of one that is still going on. Measured, and no model guesses it. Pure, so the worker that keeps the time and the page that says it judge alike.
 *
 *   work:c:<item>      a task's clock (`clockOf`): how long it was worked on, and when it first came to each step
 *   work:took:<mark>   the last `TIMES_KEPT` finished tasks of an automation (`tookOf`), a hash with the task's reference as its field
 *   needs:late         the tasks that became later than usual and did not end (`lateAskOf`), a hash with the task's reference as its field
 *
 * WHAT COUNTS is time in which something goes on by itself: a run, the line in front of one, the checks, a review, a merge that needs nobody, a
 * test of main. What a person holds up is not in it, nor quiet hours, a pause, a day it waits for, a plan that is used up, a sign-in or a fault:
 * whoever reads the time knows of those (task-clock.mjs `standsAt`).
 *
 * FROM THE STEP IT IS AT. Every finished task has the time from its first moment at each step, or past it, to its end. A task at that step is
 * compared with those, less what it has been there already, so what is left gets shorter as it goes on and never counts down past what is known.
 *
 * NOT ENOUGH IS NOTHING. Under `TIMES_MIN` finished tasks there is no time and nothing is late.
 */
import { WORK_ITEM_RE } from "./work-record.mjs";

export const TASK_CLOCK_VERSION = 1;
export const TIMES_KEPT = 20;
export const TIMES_MIN = 5;
/** The steps a clock tells apart, in their order. What a person decides on the way is none: no time counts there. */
export const TIME_STEPS = Object.freeze(["build", "test", "review", "merge", "main"]);
/** The automations one task's clock keeps apart, the newest of them. */
export const CLOCK_AUTOMATIONS_MAX = 4;
export const MARK_RE = /^[0-9a-f]{16}$/;

export const taskClockKey = (item) => `work:c:${item}`;
export const tookKey = (mark) => `work:took:${mark}`;
export const NEEDS_LATE_KEY = "needs:late";

const ms = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** `{ test, review, merge, main }` of what was read, each a time from the start, and none that is not one. */
const stepsOf = (at) => Object.fromEntries(TIME_STEPS.slice(1).flatMap((step) => (plain(at) && ms(at[step]) !== null ? [[step, at[step]]] : [])));

/**
 * A stored clock, judged again, or null: `{ item, seen, goes, step, counted, autos, late?, ended? }`. `seen` is the last look, `goes` whether its time
 * counted from then on, `counted` all that did. `autos` are the automations that worked on it, the newest last, each `{ mark, from, at, part? }`: where
 * its own time begins in `counted` (null while its first run is in line), when it first came to each step, and `part` where its start was not seen.
 * `late` is when it became later than usual, with what it had taken and what the others took.
 */
export function clockOf(text) {
	let raw;
	try { raw = JSON.parse(text); } catch { return null; }
	if (!plain(raw) || raw.v !== TASK_CLOCK_VERSION || typeof raw.item !== "string" || !WORK_ITEM_RE.test(raw.item) || ms(raw.seen) === null || ms(raw.counted) === null || !Array.isArray(raw.autos)) return null;
	const autos = raw.autos.filter((a) => plain(a) && MARK_RE.test(a.mark ?? "") && (a.from === null || (ms(a.from) !== null && a.from <= raw.counted))).slice(-CLOCK_AUTOMATIONS_MAX).map((a) => ({ mark: a.mark, from: a.from, at: stepsOf(a.at), ...(a.part === true && { part: true }) }));
	const late = plain(raw.late) && [raw.late.at, raw.late.took, raw.late.low, raw.late.high].every((v) => ms(v) !== null) ? { at: raw.late.at, took: raw.late.took, low: raw.late.low, high: raw.late.high } : null;
	return { item: raw.item, seen: raw.seen, goes: raw.goes === true, step: TIME_STEPS.includes(raw.step) ? raw.step : null, counted: raw.counted, autos, ...(late !== null && { late }), ...(ms(raw.ended) !== null && { ended: raw.ended }) };
}

/** A hash of finished tasks as rows, the newest first, at most `TIMES_KEPT`: `[{ item, took, at, end }]`. What nothing here wrote is left out. */
export function tookOf(hash) {
	return Object.entries(hash ?? {}).flatMap(([item, text]) => {
		let raw;
		try { raw = JSON.parse(text); } catch { return []; }
		return WORK_ITEM_RE.test(item) && plain(raw) && ms(raw.took) !== null && raw.took > 0 && ms(raw.end) !== null ? [{ item, took: raw.took, at: stepsOf(raw.at), end: raw.end }] : [];
	}).sort((a, b) => b.end - a.end || (a.item < b.item ? -1 : 1)).slice(0, TIMES_KEPT);
}

/** One that became late, `{ at, step, job, said?, off? }`: `said` once its message went out, `off` where none does, or null for what nothing here wrote. */
export function lateAskOf(text) {
	let raw;
	try { raw = JSON.parse(text); } catch { return null; }
	if (!plain(raw) || raw.v !== 1 || ms(raw.at) === null || !TIME_STEPS.includes(raw.step) || typeof raw.job !== "string" || raw.job === "" || raw.job.length > 256) return null;
	return { at: raw.at, step: raw.step, job: raw.job, ...(ms(raw.said) !== null && { said: raw.said }), ...(ms(raw.off) !== null && { off: raw.off }) };
}

/** The value at `share` of a sorted list, by nearest rank, as every other middle here is taken. */
const at = (sorted, share) => sorted[Math.min(sorted.length, Math.max(1, Math.ceil(share * sorted.length))) - 1];
const upward = (list) => [...list].sort((a, b) => a - b);
/** The middle one of `list` and the two that half of them fell between, with the longest: `{ middle, low, high, longest }`, or null for too few. */
export function halfOf(list) {
	if (list.length < TIMES_MIN) return null;
	const sorted = upward(list);
	return { middle: at(sorted, 0.5), low: at(sorted, 0.25), high: at(sorted, 0.75), longest: sorted.at(-1) };
}
/** From its first moment at `step`, or past it, to its end. A step it never came to, or past, took no time at its end. */
export const fromStep = (row, step) => Math.max(0, row.took - (step === "build" ? 0 : row.at[step] ?? row.took));

/** The automation a clock goes by now: the newest that began, or the newest at all. */
export const autoNow = (clock) => clock?.autos.findLast((a) => a.from !== null) ?? clock?.autos.at(-1) ?? null;

/**
 * What the last ones say of a task: null where they are too few or the task has no clock, else
 *   left    the middle of what the others still had to go from here, in ms
 *   low, high   between which half of them fell, from this step to the end
 *   took    how long it was worked on, `whole` the middle half of what the others took in all (`{ low, high }`)
 *   late    whether it took longer than the longest of them; never for one whose start was not seen
 *   of      the tasks this comes from, the newest first
 * `step` where it stands now. `now` counts on from the last look while its time counts, two looks at most: a clock nobody looks at stands still.
 */
export function timeOf({ clock, rows, step, now }) {
	const auto = autoNow(clock);
	const whole = halfOf(rows.map((row) => row.took));
	if (auto === null || whole === null || !TIME_STEPS.includes(step)) return null;
	const counted = clock.counted + (clock.goes ? Math.min(Math.max(0, now - clock.seen), 2 * CLOCK_LOOK_MS) : 0);
	const took = auto.from === null ? 0 : counted - auto.from;
	const there = step === "build" ? 0 : auto.at[step] ?? took;
	const from = rows.map((row) => fromStep(row, step));
	const rest = (list, passed) => upward(list.filter((t) => t > passed).map((t) => t - passed));
	// Longer at this step than any of them, and not longer in all: what it still has to go is judged from its start.
	const left = [rest(from, took - there), rest(rows.map((row) => row.took), took)].find((list) => list.length > 0) ?? null;
	const { low, high } = halfOf(from);
	const late = auto.part !== true && took > whole.longest;
	return { left: late || left === null ? null : at(left, 0.5), low, high, took, whole: { low: whole.low, high: whole.high }, late, part: auto.part === true, of: rows.map((row) => row.item) };
}

/** How often one machine looks at every task, and how long a gap between two looks may be to count: a night with every machine off is nobody's work. */
export const CLOCK_LOOK_MS = 60_000;
export const CLOCK_GAP_MS = 5 * CLOCK_LOOK_MS;
