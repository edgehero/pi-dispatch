import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOCK_LOOK_MS, TIMES_KEPT, TIMES_MIN, autoNow, clockOf, fromStep, halfOf, lateAskOf, timeOf, tookOf } from "../src/task-times.mjs";

// Issue #1699: what the last finished tasks of an automation say of one that is still going on.

const H = 3_600_000, M = 60_000, NOW = Date.parse("2026-12-30T12:00:00Z");
const MARK = "0123456789abcdef";
const row = (n, hours, at = {}) => ({ item: `github:acme/api#${n}`, took: hours * H, at, end: NOW - n * H });
const ROWS = [row(1, 2), row(2, 3), row(3, 3), row(4, 5), row(5, 9)];
const clock = (over = {}) => ({ item: "github:acme/api#9", seen: NOW, goes: true, step: "build", counted: 0, autos: [{ mark: MARK, from: 0, at: {} }], ...over });

test("the middle one and the half around it, from five on, and nothing under that", () => {
	assert.equal(TIMES_MIN, 5);
	assert.equal(halfOf([1, 2, 3, 4]), null);
	assert.deepEqual(halfOf([9, 3, 2, 5, 3]), { middle: 3, low: 3, high: 5, longest: 9 });
	assert.deepEqual(halfOf(Array.from({ length: 20 }, (_, i) => i + 1)), { middle: 10, low: 5, high: 15, longest: 20 });
});

test("a task that just began has the middle one to go, says from which tasks, and one with four like it has no time", () => {
	const got = timeOf({ clock: clock(), rows: ROWS, step: "build", now: NOW });
	assert.deepEqual(got, { left: 3 * H, low: 3 * H, high: 5 * H, took: 0, whole: { low: 3 * H, high: 5 * H }, late: false, part: false, of: ROWS.map((r) => r.item) });
	assert.equal(timeOf({ clock: clock(), rows: ROWS.slice(0, 4), step: "build", now: NOW }), null);
	assert.equal(timeOf({ clock: null, rows: ROWS, step: "build", now: NOW }), null, "a task nobody measured");
	assert.equal(timeOf({ clock: clock({ autos: [] }), rows: ROWS, step: "build", now: NOW }), null, "one whose automation is not known");
	assert.equal(timeOf({ clock: clock(), rows: ROWS, step: null, now: NOW }), null, "one at no step");
});

test("what is left is judged from those that took longer than it has already, so it is never nothing and never below zero", () => {
	const left = (hours) => timeOf({ clock: clock({ counted: hours * H }), rows: ROWS, step: "build", now: NOW }).left / H;
	assert.deepEqual([1, 2.5, 4, 8].map(left), [2, 0.5, 1, 1], "of 3, 3, 5 and 9 left after 2.5 hours, half an hour is the middle one");
	const late = timeOf({ clock: clock({ counted: 9 * H + 1 }), rows: ROWS, step: "build", now: NOW });
	assert.deepEqual([late.late, late.left, late.whole], [true, null, { low: 3 * H, high: 5 * H }], "past the longest of them it is late, and nothing is counted down");
	assert.equal(timeOf({ clock: clock({ counted: 9 * H }), rows: ROWS, step: "build", now: NOW }).late, false, "as long as the longest is not longer");
});

test("a later step is compared with the time from that step on, and one the others never came to took them no time", () => {
	const rows = [1, 2, 3, 4, 5].map((n) => row(n, 4, { test: 2 * H, review: 3 * H, merge: 4 * H - n * 10 * M }));
	assert.deepEqual([fromStep(rows[0], "build"), fromStep(rows[0], "test"), fromStep(rows[0], "main")], [4 * H, 2 * H, 0]);
	const at = (step, counted, seen = {}) => timeOf({ clock: clock({ counted, autos: [{ mark: MARK, from: 0, at: seen }] }), rows, step, now: NOW });
	assert.equal(at("test", 3 * H, { test: 3 * H }).left, 2 * H, "it came to its tests later than they did, and has as long to go from there");
	assert.equal(at("test", 3.5 * H, { test: 3 * H }).left, 1.5 * H);
	assert.equal(at("review", H, {}).left, H, "one whose clock has not seen the step yet is at its start");
	// Longer in its tests than any of them, and not longer in all: from its start on.
	assert.equal(at("test", 3.5 * H, { test: H }).left, 0.5 * H);
});

test("an automation that came second is measured from its own first run", () => {
	const two = clock({ counted: 6 * H, autos: [{ mark: "f".repeat(16), from: 0, at: { test: H } }, { mark: MARK, from: 5 * H, at: {} }] });
	assert.equal(autoNow(two).mark, MARK);
	assert.deepEqual([timeOf({ clock: two, rows: ROWS, step: "build", now: NOW }).took, timeOf({ clock: two, rows: ROWS, step: "build", now: NOW }).left], [H, 2 * H]);
	const line = clock({ counted: 6 * H, autos: [two.autos[0], { mark: MARK, from: null, at: {} }] });
	assert.equal(autoNow(line).mark, "f".repeat(16), "until it began, the one that worked on it stands");
	assert.equal(timeOf({ clock: clock({ goes: false, autos: [{ mark: MARK, from: null, at: {} }] }), rows: ROWS, step: "build", now: NOW }).left, 3 * H, "one in line for the first time has all of it to go");
});

test("a clock goes on between two looks and no further, and one whose start nobody saw is never late", () => {
	const took = (over, now) => timeOf({ clock: clock(over), rows: ROWS, step: "build", now }).took;
	assert.equal(took({ counted: H }, NOW + 30_000), H + 30_000);
	assert.equal(took({ counted: H }, NOW + 10 * H), H + 2 * CLOCK_LOOK_MS, "no machine looks any more");
	assert.equal(took({ counted: H, goes: false }, NOW + 10 * H), H);
	assert.equal(took({ counted: H }, NOW - 10 * H), H, "a console whose clock is behind");
	const part = timeOf({ clock: clock({ counted: 40 * H, autos: [{ mark: MARK, from: 0, at: {}, part: true }] }), rows: ROWS, step: "build", now: NOW });
	assert.deepEqual([part.late, part.left, part.part], [false, null, true]);
});

test("what is read back is judged again: a clock, a finished task and a late one that nothing here wrote are none", () => {
	const whole = { v: 1, ...clock({ counted: 5, goes: true }), late: { at: 1, took: 2, low: 3, high: 4 }, ended: 9 };
	assert.deepEqual(clockOf(JSON.stringify(whole)), { item: whole.item, seen: NOW, goes: true, step: "build", counted: 5, autos: whole.autos, late: whole.late, ended: 9 });
	for (const bad of ["", "null", "[]", "{", JSON.stringify({ ...whole, v: 2 }), JSON.stringify({ ...whole, item: "x" }), JSON.stringify({ ...whole, counted: -1 }), JSON.stringify({ ...whole, autos: {} })]) assert.equal(clockOf(bad), null, bad);
	const odd = clockOf(JSON.stringify({ ...whole, step: "you", late: { at: "x" }, autos: [{ mark: "x", from: 0 }, { mark: MARK, from: 9 }, { mark: MARK, from: 2, at: { test: "x", review: 1, you: 3 } }] }));
	assert.deepEqual([odd.step, odd.late, odd.autos], [null, undefined, [{ mark: MARK, from: 2, at: { review: 1 } }]], "an automation that began after all that was counted is none");
	const hash = { "github:acme/api#1": JSON.stringify({ v: 1, took: H, at: {}, end: 5 }), "github:acme/api#2": JSON.stringify({ v: 1, took: 2 * H, at: { test: H }, end: 9 }), x: JSON.stringify({ took: 1, end: 1 }), "github:acme/api#3": "{", "github:acme/api#4": JSON.stringify({ took: 0, end: 1 }) };
	assert.deepEqual(tookOf(hash), [{ item: "github:acme/api#2", took: 2 * H, at: { test: H }, end: 9 }, { item: "github:acme/api#1", took: H, at: {}, end: 5 }]);
	assert.equal(tookOf(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`github:acme/api#${i + 1}`, JSON.stringify({ v: 1, took: 1, end: i })]))).length, TIMES_KEPT);
	assert.deepEqual(tookOf(null), []);
	assert.deepEqual(lateAskOf(JSON.stringify({ v: 1, at: 5, step: "test", job: "gh-1", said: 6 })), { at: 5, step: "test", job: "gh-1", said: 6 });
	for (const bad of [{ v: 2, at: 5, step: "test", job: "x" }, { v: 1, at: 5, step: "you", job: "x" }, { v: 1, at: 5, step: "test", job: "" }, null]) assert.equal(lateAskOf(JSON.stringify(bad)), null);
});
