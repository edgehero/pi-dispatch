/**
 * Where a council stands now, and whether it has its request, so that the request is not a person's yet (issue #1240): one rule for the console's pages and for
 * the worker's own look at what waits for a person (issue #1674). Pure.
 */
import { COUNCIL_STATES } from "./council-record.mjs";

/** How long a council that has not started keeps its request off a person's list, and how long past its own end one that votes does:
 * a full queue, or a worker that died, must not hide what only a person can clear now. */
export const COUNCIL_LINE_MS = 10 * 60_000;
export const COUNCIL_OVERDUE_MS = 15 * 60_000;
/** How far ahead of its reader a record may be before the two clocks are not compared at all. */
export const COUNCIL_CLOCK_MS = 60_000;
const DAY = 86_400_000;
/**
 * The time now on the clock a record was written by, its worker's. `aheadMs` is how far that clock is ahead of this one, told by
 * Valkey's own (`council-record.mjs` `ages`, which `makeCouncilReads` adds to a council that is not over). Without it, or with one no
 * two machines are apart, the reader's own clock is all there is.
 */
export const councilClock = (record, now) => (Number.isSafeInteger(record?.aheadMs) && Math.abs(record.aheadMs) <= DAY ? now + record.aheadMs : now);
/**
 * Where a council stands, one word for every page that says it: `waiting` for its turn, `late` (it waited too long to keep its
 * request), `voting`, `overdue` (its end is long past, or it has none: its worker is gone), `unclear` (it says it began later than
 * now, so how long it has it nobody here can tell), `taken` over by a person, `decided` while it looked, `finished`; null for what is
 * no council's state.
 */
export function councilStands(record, now) {
	if (record === null || typeof record !== "object" || !COUNCIL_STATES.includes(record.state)) return null;
	if (record.state === "finished") return "finished";
	if (record.taken) return "taken";
	if (record.person) return "decided";
	const voting = record.state === "voting";
	if (voting && !Number.isSafeInteger(record.deadlineAt)) return "overdue";
	const t = councilClock(record, now);
	if ([record.at, record.startedAt].some((at) => Number.isSafeInteger(at) && !(t >= at - COUNCIL_CLOCK_MS)) || !Number.isSafeInteger(record.at)) return "unclear";
	if (voting) return t > record.deadlineAt + COUNCIL_OVERDUE_MS ? "overdue" : "voting";
	return t - record.at < COUNCIL_LINE_MS ? "waiting" : "late";
}
/**
 * Whether a council has the request now, so that it is not a person's yet: it was asked a moment ago and waits to start, or it votes
 * and began while the request was still its own. One that began later, or whose worker's clock is so far ahead that it seems to,
 * never takes back what a person's list had: `startedAt` is that worker's clock and `at` the asking one's, a minute apart at most.
 */
export function councilHas(record, now) {
	const stands = councilStands(record, now);
	if (stands === "waiting") return true;
	const inLine = Number.isSafeInteger(record?.startedAt) && record.startedAt - record.at < COUNCIL_LINE_MS - COUNCIL_CLOCK_MS;
	// One that began in line and a little later than now, by that other clock, has it all the same: else it would go and come back.
	return inLine && (stands === "voting" || (stands === "unclear" && record.state === "voting" && councilClock(record, now) >= record.at - COUNCIL_CLOCK_MS));
}
