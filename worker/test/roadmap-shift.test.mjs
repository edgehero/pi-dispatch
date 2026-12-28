import assert from "node:assert/strict";
import { test } from "node:test";
import { applyRoadmapPlan, roadmapId } from "../src/roadmap-plan.mjs";
import { moveOf } from "../src/roadmap-person.mjs";
import { SHIFTS_KEPT, readsWith, shiftForecasts } from "../src/roadmap-shift.mjs";

const DAY = 86_400_000;
const today = Date.UTC(2026, 11, 28) / DAY;
const ref = (n) => `github:acme/api#${n}`;
const item = (n, more = {}) => ({ ref: ref(n), member: "github:acme/api", kind: "issue", blockedBy: [], blocks: [], ...more });
const facts = (items) => ({ items, done: [], repos: [{ member: "github:acme/api", state: "read" }] });
const roadmapOf = (lanes, forecast = {}) => ({
	version: 1, project: "api", lanes: { now: [], next: [], later: [], notPlanned: [], ...lanes }, why: {}, dependsOn: {},
	forecast: Object.fromEntries(Object.entries(forecast).map(([n, [start, days]]) => [ref(n), { start, days }])),
});
/** One move of `n` to `to`, with what it does to the forecasts. */
function moved(current, items, n, to, more = {}) {
	const from = ["now", "next", "later"].find((lane) => current.lanes[lane].includes(ref(n))) ?? null;
	return shiftForecasts({ planned: moveOf(current, ref(n), to), project: "api", reads: [{ id: "api", roadmap: current, facts: facts(items) }], moves: [{ ref: ref(n), from, to }], today, ...more });
}

test("a task moved into Now starts today, and one that waits for another starts once that one ends (#1674)", () => {
	const items = [item(1), item(2), item(3, { blockedBy: [ref(1)] })];
	const current = roadmapOf({ now: [ref(1)], next: [ref(2), ref(3)] }, { 1: ["2026-12-27", 4], 2: ["2027-01-10", 3], 3: ["2027-01-20", 2] });
	assert.deepEqual(moved(current, items, 2, "now").forecast[ref(2)], { start: "2026-12-28", days: 3 });
	assert.deepEqual(moved(current, items, 3, "now").forecast[ref(3)], { start: "2026-12-31", days: 2 });
	assert.deepEqual(moved(current, items, 2, "now").forecast[ref(1)], { start: "2026-12-27", days: 4 }, "the others stay as they are");
});

test("of two that move into Now together the one that waits for the other starts after it, in whatever order they are named (#1674)", () => {
	const items = [item(1, { blockedBy: [ref(2)] }), item(2)];
	const current = roadmapOf({ next: [ref(1), ref(2)] }, { 1: ["2027-01-10", 2], 2: ["2027-01-20", 3] });
	const planned = moveOf(moveOf(current, ref(1), "now"), ref(2), "now");
	for (const order of [[1, 2], [2, 1]]) {
		const out = shiftForecasts({ planned, project: "api", reads: [{ id: "api", roadmap: current, facts: facts(items) }], moves: order.map((n) => ({ ref: ref(n), from: "next", to: "now" })), today });
		assert.deepEqual([1, 2].map((n) => out.forecast[ref(n)].start), ["2026-12-31", "2026-12-28"], String(order));
	}
});

test("one that has begun keeps the day it began, and one whose forecast went by begins today (#1674)", () => {
	const items = [item(1), item(2)];
	const current = roadmapOf({ next: [ref(1), ref(2)] }, { 1: ["2026-12-26", 5], 2: ["2026-12-10", 2] });
	assert.deepEqual(moved(current, items, 1, "now").forecast, current.forecast);
	assert.deepEqual(moved(current, items, 2, "now").forecast[ref(2)], { start: "2026-12-28", days: 2 });
});

test("a task moved to Next starts after the last forecast in Now, and Later changes no forecast (#1674)", () => {
	const items = [item(1), item(2), item(3)];
	const current = roadmapOf({ now: [ref(1), ref(2)], later: [ref(3)] }, { 1: ["2026-12-28", 2], 2: ["2026-12-28", 6], 3: ["2027-03-01", 1] });
	assert.deepEqual(moved(current, items, 3, "next").forecast[ref(3)], { start: "2027-01-03", days: 1 });
	assert.deepEqual(moved(current, items, 1, "next").forecast[ref(1)], { start: "2027-01-03", days: 2 }, "after what stays in Now, not after itself");
	const later = moved(current, items, 1, "later");
	assert.deepEqual(later.forecast, current.forecast);
	assert.equal(later.shifts, undefined);
});

test("a task without a forecast gets none (#1674)", () => {
	const current = roadmapOf({ next: [ref(1)] });
	assert.deepEqual(moved(current, [item(1)], 1, "now").forecast, {});
});

test("what waits for a moved task starts no sooner than it ends, all the way down, and is never moved forward (#1674)", () => {
	const items = [item(1), item(2, { blockedBy: [ref(1)] }), item(3, { blockedBy: [ref(2)] }), item(4)];
	const current = roadmapOf({ now: [ref(1), ref(4)], next: [ref(2), ref(3)] }, { 1: ["2026-12-28", 3], 2: ["2026-12-31", 2], 3: ["2027-01-02", 1], 4: ["2026-12-28", 10] });
	const out = moved(current, items, 1, "next").forecast;
	assert.deepEqual([out[ref(1)].start, out[ref(2)].start, out[ref(3)].start], ["2027-01-07", "2027-01-10", "2027-01-12"]);
	const back = roadmapOf({ next: [ref(1), ref(2)] }, { 1: ["2027-01-20", 3], 2: ["2027-01-23", 2] });
	assert.equal(moved(back, items, 1, "now").forecast[ref(2)].start, "2027-01-23");
});

test("what already began before its blocker ends is not this move's doing (#1674)", () => {
	const items = [item(1), item(2, { blockedBy: [ref(1)] }), item(3)];
	const current = roadmapOf({ now: [ref(1), ref(3)], next: [ref(2)] }, { 1: ["2026-12-28", 5], 2: ["2026-12-29", 2], 3: ["2026-12-28", 9] });
	assert.equal(moved(current, items, 1, "next").forecast[ref(2)].start, "2026-12-29");
});

test("what waits for two that also wait for each other starts after the last of them, however the forecasts are ordered (#1674)", () => {
	const items = [item(1), item(2, { blockedBy: [ref(1)] }), item(3, { blockedBy: [ref(1), ref(2)] }), item(4, { blockedBy: [ref(3)] }), item(5)];
	const days = { 5: ["2026-12-28", 10], 1: ["2026-12-28", 3], 4: ["2027-01-07", 1], 3: ["2027-01-05", 2], 2: ["2026-12-31", 5] };
	const current = roadmapOf({ now: [ref(1), ref(5)], next: [ref(2), ref(3), ref(4)] }, days);
	current.forecast = Object.fromEntries(Object.entries(current.forecast).reverse());
	const out = moved(current, items, 1, "next").forecast;
	assert.deepEqual([1, 2, 3, 4].map((n) => out[ref(n)].start), ["2027-01-07", "2027-01-10", "2027-01-15", "2027-01-17"]);
});

test("a ring after a moved task ends the walk too: only what came after another before the move comes after it now (#1674)", () => {
	const items = [item(1), item(2, { blockedBy: [ref(1), ref(3)] }), item(3, { blockedBy: [ref(2)] }), item(5)];
	const current = roadmapOf({ now: [ref(1), ref(5)], next: [ref(2), ref(3)] }, { 1: ["2026-12-28", 1], 2: ["2026-12-29", 1], 3: ["2026-12-30", 1], 5: ["2026-12-28", 10] });
	const out = moved(current, items, 1, "next").forecast;
	assert.deepEqual([1, 2, 3].map((n) => out[ref(n)].start), ["2027-01-07", "2027-01-08", "2027-01-09"]);
});

test("tasks that wait for each other in a ring end the walk (#1674)", () => {
	const items = [item(1, { blockedBy: [ref(2)] }), item(2, { blockedBy: [ref(1)] })];
	const current = roadmapOf({ later: [ref(1), ref(2)] }, { 1: ["2027-01-01", 2], 2: ["2027-01-03", 2] });
	const planned = moveOf(moveOf(current, ref(1), "now"), ref(2), "now");
	const out = shiftForecasts({ planned, project: "api", reads: [{ id: "api", roadmap: current, facts: facts(items) }], moves: [1, 2].map((n) => ({ ref: ref(n), from: "later", to: "now" })), today });
	assert.ok(Object.values(out.forecast).every((f) => /^202[67]-/.test(f.start)));
});

test("an Undo gives back the very roadmap that was, and what the flow said since stays (#1674)", () => {
	const items = [item(1), item(2, { blockedBy: [ref(1)] })];
	const current = roadmapOf({ now: [ref(1)], next: [ref(2)] }, { 1: ["2026-12-28", 2], 2: ["2027-01-10", 3] });
	const there = moved(current, items, 2, "now");
	assert.equal(there.shifts.length, 1);
	const undone = shiftForecasts({ planned: moveOf(there, ref(2), "next"), project: "api", reads: [{ id: "api", roadmap: there, facts: facts(items) }], moves: [{ ref: ref(2), from: "now", to: "next" }], back: true, today });
	assert.equal(roadmapId(undone), roadmapId(current));
	const said = { ...there, forecast: { ...there.forecast, [ref(2)]: { start: "2027-02-01", days: 1 } } };
	const kept = shiftForecasts({ planned: moveOf(said, ref(2), "next"), project: "api", reads: [], moves: [{ ref: ref(2), from: "now", to: "next" }], back: true, today });
	assert.deepEqual(kept.forecast[ref(2)], { start: "2027-02-01", days: 1 });
	const unknown = shiftForecasts({ planned: moveOf(current, ref(1), "next"), project: "api", reads: [], moves: [{ ref: ref(1), from: "now", to: "next" }], back: true, today });
	assert.deepEqual(unknown.forecast, current.forecast, "an Undo of a move nobody kept changes no forecast");
});

test("an Undo is of its own move: one that changed no forecast never takes what an older one kept (#1674)", () => {
	const items = [item(1), item(2)];
	const back = (at, n, from, to) => shiftForecasts({ planned: moveOf(at, ref(n), to), project: "api", reads: [], moves: [{ ref: ref(n), from, to }], back: true, today });
	const current = roadmapOf({ now: [ref(1)], next: [ref(2)] }, { 1: ["2026-12-28", 2], 2: ["2027-01-10", 3] });
	const there = moved(current, items, 2, "now");
	assert.equal(there.forecast[ref(2)].start, "2026-12-28");
	// To Later, which moves no forecast, and back into Now: it still starts as it did there.
	const later = moved(there, items, 2, "later");
	const undone = back(later, 2, "later", "now");
	assert.equal(roadmapId(undone), roadmapId(there));
	const both = back(undone, 2, "now", "next");
	assert.equal(roadmapId(both), roadmapId(current), "and the older one still has its own");
	// An Undo has its own: the move as it was, and not an older one's or a new one.
	assert.equal(roadmapId(back(both, 2, "next", "now")), roadmapId(there));
	const next = moved(there, items, 2, "next");
	assert.notEqual(next.forecast[ref(2)].start, current.forecast[ref(2)].start);
	const again = back(back(next, 2, "next", "now"), 2, "now", "next");
	assert.equal(roadmapId(again), roadmapId(next));
	const said = { ...there, forecast: { ...there.forecast, [ref(2)]: { start: "2027-02-01", days: 1 } } };
	assert.deepEqual(back(back(said, 2, "now", "next"), 2, "next", "now").forecast[ref(2)], { start: "2027-02-01", days: 1 }, "nor does it take back what the flow said since");
	// One that found nothing to put back is kept as one, beside an older one alike.
	const lone = back(moved(there, items, 1, "later"), 2, "now", "later");
	assert.equal(back(lone, 2, "later", "now").forecast[ref(2)].start, "2026-12-28");
	const older = { moves: [{ ref: ref(2), from: "now", to: "next" }], forecast: { [ref(2)]: { was: { start: "2027-03-01", days: 3 }, now: { start: "2027-01-10", days: 3 } } } };
	const stood = { ...roadmapOf({ now: [ref(2)] }, { 2: ["2027-01-10", 3] }), shifts: Array.from({ length: SHIFTS_KEPT }, () => older) };
	const put = back(stood, 2, "now", "next");
	assert.equal(put.shifts.length, SHIFTS_KEPT);
	assert.equal(back(put, 2, "next", "now").forecast[ref(2)].start, "2027-01-10");
	let at = there;
	for (let n = 0; n < SHIFTS_KEPT + 4; n += 1) at = back(at, 2, n % 2 === 0 ? "now" : "next", n % 2 === 0 ? "next" : "now");
	assert.equal(roadmapId(at), roadmapId(there));
	assert.ok(at.shifts.length <= SHIFTS_KEPT);
	// A new place within Now and back again.
	assert.equal(back(moved(there, items, 2, "now"), 2, "now", "now").forecast[ref(2)].start, "2026-12-28");
	assert.deepEqual(moved(there, items, 2, "now").shifts, there.shifts, "a move within a lane keeps nothing");
	// The same move twice, the second without an effect: its Undo is the second's.
	const first = moved(roadmapOf({ next: [ref(2)] }, { 2: ["2027-01-10", 3] }), items, 2, "now");
	const twice = moved(moved(first, items, 2, "next"), items, 2, "now");
	assert.deepEqual(twice.forecast, first.forecast);
	assert.equal(back(twice, 2, "now", "next").forecast[ref(2)].start, "2026-12-28");
	// A roadmap that no move changed a forecast of keeps none of them.
	assert.equal(moved(roadmapOf({ next: [ref(2)] }), items, 2, "now").shifts, undefined);
});

test("the roadmap keeps the newest moves alone, and an update of the flow writes none of them (#1674)", () => {
	const items = [item(1)];
	let at = roadmapOf({ next: [ref(1)] }, { 1: ["2027-01-10", 3] });
	for (let n = 0; n < SHIFTS_KEPT + 4; n += 1) {
		at = moved(at, items, 1, n % 2 === 0 ? "now" : "next");
		at = { ...at, forecast: { [ref(1)]: { start: "2027-01-10", days: 3 } } };
	}
	assert.equal(at.shifts.length, SHIFTS_KEPT);
	const out = applyRoadmapPlan({ plan: { roadmap: at, goalsProposal: null }, current: at, items, pins: {}, settings: { mode: "keep", alone: [], movesPerUpdate: 3 } });
	assert.equal(out.roadmap.shifts, undefined);
});

test("readsWith puts one project's roadmap in place and no other's (#1674)", () => {
	const reads = [{ id: "api", roadmap: 1, facts: 2 }, { id: "web", roadmap: 3, facts: 4 }];
	assert.deepEqual(readsWith(reads, { project: "api", roadmap: 9 }), [{ id: "api", roadmap: 9, facts: 2 }, { id: "web", roadmap: 3, facts: 4 }]);
});
