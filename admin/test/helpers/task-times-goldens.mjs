// Issue #1699: what a worker measured of a task, as the console reads it (`taskTimes.of`), for the pages that say about when it is done.
import assert from "node:assert/strict";
import { clockOf, tookOf } from "@edgehero/pi-dispatch/task-times";

const MIN = 60_000, HOUR = 60 * MIN;
const MARK = "0123456789abcdef";

/** Eight finished tasks of one automation, between 1 and 8 hours: half took 2 to 5, the middle one 3. */
const HOURS = [1, 2, 2.5, 3, 4, 5, 6, 8];
const TOOK = HOURS.map((h, i) => [`github:acme/api#${101 + i * 2}`, { v: 1, took: h * HOUR, at: { test: (h - 0.5) * HOUR, review: (h - 0.4) * HOUR, merge: (h - 0.2) * HOUR }, end: 1_700_000_000_000 - i * HOUR }]);

/** What is read of `item`: `worked` on so long, at `step`, by the store's own readers, so no page is drawn over a clock that nobody can keep. */
export function measured(item, now, { worked = 0, step = "build", goes = true, at = {}, told = null, late = null, took = TOOK } = {}) {
  const clock = clockOf(JSON.stringify({ v: 1, item, seen: now - 20_000, goes, step, counted: worked, autos: [{ mark: MARK, from: 0, at }], ...(late !== null && { late }) }));
  assert.ok(clock, item);
  return { clock, rows: tookOf(Object.fromEntries(took.map(([ref, row]) => [ref, JSON.stringify(row)]))), told };
}
/** The console's service over these, `{ [item]: [now, over] }`. */
export const taskTimesOf = (now, items) => ({ of: async (asked) => ({ byItem: Object.fromEntries(asked.filter((item) => Object.hasOwn(items, item)).map((item) => [item, measured(item, now, items[item])])) }) });
export const LATE = Object.freeze({ worked: 9 * HOUR, told: 1_700_000_000_000 });
/** How long the last completed runs of an automation took, the newest first. */
export const RUNS_TOOK = Object.freeze([60, 40, 75, 90, 45, 40, 75].map((m) => m * MIN));
