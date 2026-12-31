/**
 * About when a task or a run is done, in words (issue #1699, the WorkTaskCalm, WorkTasksCalm and WorkRunLiveCalm cards). Pure: what was measured
 * comes in (`timeOf`, worker task-times.mjs), and one place says it, so the board, the task and its run never name another time.
 *
 * It is an estimate and always says so: about. One that takes longer than all the others says that it does, with both numbers, and never counts down.
 * Without enough like it there is nothing here, and a page draws no empty place for it.
 */
import { CLOCK_GAP_MS, TIMES_KEPT, halfOf, timeOf } from "@edgehero/pi-dispatch/task-times";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const UNITS = Object.freeze({ minute: MIN, hour: HOUR, day: DAY });
/** How many `unit` a length is, minutes by fives: nobody plans by the minute, and what is measured is not known to one. */
const many = (ms, unit) => (unit === "minute" ? Math.round(ms / MIN / 5) * 5 : Math.round(ms / UNITS[unit]));
const said = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;
/** The unit one length is said in: 50 minutes, 1 hour, 35 hours, 2 days. */
const unitOf = (ms) => (ms < 52.5 * MIN ? "minute" : ms < 36 * HOUR ? "hour" : "day");
/** The unit two are said in, by the longer one: 40 to 75 minutes, 2 to 5 hours. */
const pairUnit = (high) => (high < 92.5 * MIN ? "minute" : high < 36 * HOUR ? "hour" : "day");

/** A length as a person says it, without the "about": "20 minutes", "3 hours", and "a few minutes" for less than five. */
export function lengthText(ms) {
  const unit = unitOf(ms), n = many(ms, unit);
  return n === 0 ? "a few minutes" : said(n, unit);
}
/** The same with its "about", which a few minutes need not. */
export const aboutText = (ms) => (many(ms, unitOf(ms)) === 0 ? lengthText(ms) : `about ${lengthText(ms)}`);
/** In two or three characters, for a card on the board: "20m", "1h", "2d". */
export const shortText = (ms) => { const unit = unitOf(ms); return `${Math.max(many(ms, unit), unit === "minute" ? 5 : 1)}${unit[0]}`; };
/** Between which two half of them fell: "2 to 5 hours", "up to 10 minutes", and one length where the two are said alike. `beside` a length whose unit is not said twice. */
export function rangeText(low, high, beside = null) {
  const unit = pairUnit(high), [a, b] = [many(low, unit), many(high, unit)];
  if (b === 0) return "a few minutes";
  const unsaid = beside !== null && unitOf(beside) === unit && many(beside, unit) > 0;
  const end = unsaid ? String(b) : said(b, unit);
  return a === b ? `about ${end}` : a === 0 ? `up to ${end}` : `${a} to ${end}`;
}

/**
 * Whose turn it is on a task, of its steps (`taskChain`) and its lane: `you` a person's answer, `ready` a person's merge, `line` it did not start,
 * `goes` something works on it, or null: it is over, or nobody knows.
 */
export function turnOf(steps, lane) {
  if (steps === null) return { you: "you", line: "line", work: "goes" }[lane] ?? null;
  const at = steps.find((s) => ["you", "wait", "now"].includes(s.state)) ?? null;
  if (at === null) return null;
  if (at.step === "main") return at.state === "now" ? "goes" : null;
  // A pull request that a person has to look at, or a draft, is at its merge too, and is not ready.
  if (at.state === "you") return at.step !== "merge" ? "you" : lane === "merge" ? "ready" : null;
  return at.state === "wait" || lane === "line" ? "line" : "goes";
}

/**
 * What a task says of when: `{ lead, text, at, late, most, end? }`, or null for nothing. `lead` large, `text` what goes on from it, `at` the instant it comes to,
 * `end` that instant whatever it waits for, were it to go on now (`beyondForecast`), `most` between which two most of them fell from here on. `times` is what the console read of the task (task-times.mjs), or null.
 */
export function whenOf(times, turn, { now, operator, main = false }) {
  if (turn === "ready") return { lead: "Ready now", text: `${operator ? "Done when you merge it" : "Done when a person merges it"}${main ? ", and main works with it" : ""}`, at: null, late: false, most: null };
  const clock = times?.clock ?? null;
  const time = clock === null || turn === null ? null : timeOf({ clock, rows: times.rows, step: clock.step, now });
  if (time === null) return null;
  if (time.late) return { lead: "Later than usual", text: `${lengthText(time.took)}, and most take ${rangeText(time.whole.low, time.whole.high, time.took)}`, at: null, late: true, most: null, of: time.of };
  // Its worker went quiet, what it was in is over, or no machine looks at it any more: nothing is known to go on, so no hour is named.
  if (time.left === null || (turn === "goes" && !clock.goes) || (clock.goes && now - clock.seen > CLOCK_GAP_MS)) return null;
  const about = aboutText(time.left), most = rangeText(time.low, time.high);
  if (turn === "goes") return { lead: `Done in ${about}`, text: null, at: time.left < 36 * HOUR ? now + time.left : null, late: false, most, of: time.of, end: now + time.left, short: `done in ${shortText(time.left)}` };
  return { lead: `${about[0].toUpperCase()}${about.slice(1)}`, text: turn === "line" ? "after it starts" : operator ? "after your answer" : "after a person answers", at: null, late: false, most, of: time.of, end: now + time.left };
}

/** Whether the plan's day (`day`, its last one as a count of days) is more than one away from the day `when` comes to: only then does a page name both. */
export const beyondForecast = (when, day) => day !== null && Number.isFinite(when?.end) && Math.abs(Math.floor(when.end / DAY) - day) > 1;

/** That its one message went out, for whoever reads the page: a viewer got none. */
export const toldText = (operator) => (operator ? "You got one message about it." : "One message went out about it.");

/** Two or three words beside a card's project: how long it still goes on, or that it is late; null for neither. */
export function whenShort(times, turn, now) {
  const when = turn === "ready" ? null : whenOf(times, turn, { now, operator: true });
  return when === null ? null : when.late ? "later than usual" : when.short ?? null;
}

/** What a run at work says: `{ lead, sub, late }` of how long it works and what the last ones like it took (`took`, in ms), or null for too few. */
export function runWhen({ ran, took }) {
  const list = took.slice(0, TIMES_KEPT), half = halfOf(list);
  if (half === null || !(ran >= 0)) return null;
  if (ran > half.longest) return { lead: "Later than usual", sub: `${lengthText(ran)}, and most took ${rangeText(half.low, half.high, ran)}`, late: true };
  // The middle of what those still had to go that took longer than this one did already.
  const left = list.filter((ms) => ms > ran).map((ms) => ms - ran).sort((a, b) => a - b);
  return { lead: `Done in ${aboutText(left.length === 0 ? 0 : left[Math.ceil(left.length / 2) - 1])}`, sub: `most like it took ${rangeText(half.low, half.high)}`, late: false };
}
