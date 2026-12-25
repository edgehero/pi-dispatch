import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { HEALTH_UNKNOWN_REASONS, HEALTH_WAITING_MS, coveredMs, healthGapMs, judgeHealth, nextHealthState, readHealthState } from "../src/health-state.mjs";

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 1);
const ci = { id: "ci", measure: "ci-red-hours", repo: "github:acme/web", max: 4 };
const open = { id: "sec", measure: "open-items", repo: "github:acme/web", label: "security", max: 0 };
/** A target's life: each step `[minutes since the start, what was measured]`; answers the state after each. */
const life = (target, steps, intervalMinutes = 30) => {
	let state = null;
	return steps.map(([at, measured]) => (state = nextHealthState(state, target, measured, { now: T0 + at * MIN, intervalMinutes })));
};

test("a limit is met at the limit itself, and a least number only ever proves a target off", () => {
	assert.deepEqual([judgeHealth({ max: 3 }, 3), judgeHealth({ max: 3 }, 4), judgeHealth({ min: 85 }, 85), judgeHealth({ min: 85 }, 84.99)], ["met", "off", "met", "off"]);
	assert.deepEqual([judgeHealth({ max: 3 }, 1000, true), judgeHealth({ max: 1000 }, 1000, true), judgeHealth({ min: 1 }, 1000, true)], ["off", "unknown", "unknown"]);
	const [cut] = life({ ...open, max: 5000 }, [[0, { value: 1000, atLeast: true }]]);
	assert.deepEqual([cut.state, cut.reason, cut.value, cut.atLeast], ["unknown", "count-cut", 1000, true]);
});

test("an unknown is never met: it breaks the met run, keeps the last value and its time, and keeps since when", () => {
	const [met, gone, still, back] = life(open, [[0, { value: 0 }], [30, { unknown: "forge-unreadable" }], [60, { unknown: "probe-timeout" }], [90, { value: 0 }]]);
	assert.deepEqual([met.state, met.metMs, met.metUntil], ["met", 0, T0]);
	assert.deepEqual([gone.state, gone.reason, gone.value, gone.valueAt, gone.metMs, gone.metUntil, gone.unknownSince], ["unknown", "forge-unreadable", 0, T0, 0, null, T0 + 30 * MIN]);
	assert.deepEqual([still.reason, still.unknownSince], ["probe-timeout", T0 + 30 * MIN]);
	assert.deepEqual([back.state, back.metMs, back.metUntil, back.reason], ["met", 0, T0 + 90 * MIN, null], "the count starts again");
});

test("since when off outlives an unknown and ends at a met one", () => {
	const states = life(open, [[0, { value: 2 }], [30, { unknown: "forge-unreadable" }], [60, { value: 3 }], [90, { value: 0 }], [120, { value: 1 }]]);
	assert.deepEqual(states.map((s) => s.offSince), [T0, T0, T0, null, T0 + 120 * MIN]);
});

test("what covers a close is an unbroken run: a missing measurement starts it again, and one that stopped covers nothing", () => {
	const states = life(open, [[0, { value: 0 }], [30, { value: 0 }], [60, { value: 0 }], [120, { value: 0 }], [150, { value: 0 }]]);
	const covered = (s, at = s.at) => coveredMs(s, { now: at, intervalMinutes: 30 });
	assert.deepEqual(states.map((s) => covered(s) / MIN), [0, 30, 60, 0, 30], "90 minutes passed without one in the middle");
	assert.equal(covered(states[2], states[2].at + healthGapMs(30)), 60 * MIN);
	assert.equal(covered(states[2], states[2].at + healthGapMs(30) + 1), 0, "nothing measures it any more");
	assert.equal(covered(null, T0), 0);
	assert.equal(covered({ ...states[2], state: "off" }), 0);
});

test("the clock of a red branch goes on over a restart, a new red commit and a running one, and ends at green alone", () => {
	const states = life(ci, [[0, { red: false }], [30, { red: true, since: null }], [60, { waiting: "checks-pending" }], [90, { red: true, since: T0 + 85 * MIN }], [120, { waiting: "no-checks" }], [300, { red: true, since: null }], [330, { red: false }], [360, { red: true, since: null }]]);
	assert.deepEqual(states.map((s) => s.value), [0, 0, 0.5, 1, 1.5, 4.5, 0, 0]);
	assert.deepEqual(states.map((s) => s.redSince), [null, ...Array(5).fill(T0 + 30 * MIN), null, T0 + 360 * MIN]);
	assert.deepEqual(states.map((s) => s.state), ["met", "met", "met", "met", "met", "off", "met", "met"]);
	// The state is one JSON value, so a restart reads the same clock.
	const after = nextHealthState(JSON.parse(JSON.stringify(states[4])), ci, { red: true, since: null }, { now: T0 + 300 * MIN, intervalMinutes: 30 });
	assert.equal(after.value, 4.5);
});

test("the first look at a red branch starts where the forge says it failed, never before the last green look and never ahead", () => {
	const first = (since, prev = null) => nextHealthState(prev, ci, { red: true, since }, { now: T0 + 10 * HOUR, intervalMinutes: 30 });
	assert.deepEqual([first(T0).value, first(T0).state], [10, "off"], "a worker that was off all day does not start at zero");
	const [green] = life(ci, [[540, { red: false }]]);
	assert.equal(first(T0, green).redSince, T0 + 540 * MIN);
	assert.equal(first(T0 + 99 * HOUR).value, 0);
});

test("checks that are running are neither: a green branch keeps its answer for a while, does not get older, and is then unknown", () => {
	const steps = [[0, { red: false }], [30, { waiting: "checks-pending" }], [60, { waiting: "checks-pending" }], [90, { red: false }]];
	const [, waiting, , green] = life(ci, steps);
	assert.deepEqual([waiting.state, waiting.metUntil], ["met", T0], "waiting is no met measurement");
	assert.equal(coveredMs(green, { now: green.at, intervalMinutes: 30 }), 0, "and the time it took counts for nothing");
	const long = life(ci, [[0, { red: false }], ...Array.from({ length: 9 }, (_, i) => [(i + 1) * 30, { waiting: "no-checks" }])]);
	const lost = long.findIndex((s) => s.state === "unknown");
	assert.deepEqual([long[lost].reason, (long[lost].at - T0 - 30 * MIN) > HEALTH_WAITING_MS, (long[lost - 1].at - T0 - 30 * MIN) <= HEALTH_WAITING_MS], ["no-checks", true, true]);
	assert.equal(life(ci, [[0, { waiting: "checks-pending" }]])[0].reason, "checks-pending", "with no earlier answer nobody knows");
});

test("another limit judges anew and keeps the clock; another repository, label or probe is another target", () => {
	const [, red] = life(ci, [[0, { red: true, since: null }], [300, { red: true, since: null }]]);
	assert.equal(red.state, "off");
	const at = { now: T0 + 330 * MIN, intervalMinutes: 30 };
	const looser = nextHealthState(red, { ...ci, max: 24 }, { red: true, since: null }, at);
	assert.deepEqual([looser.state, looser.value, looser.metMs, looser.metUntil, looser.offSince], ["met", 5.5, 0, at.now, null]);
	const other = nextHealthState(red, { ...ci, repo: "github:acme/api" }, { red: true, since: null }, at);
	assert.deepEqual([other.value, other.redSince], [0, at.now]);
});

test("a page reads an old, a missing and another target's state as not measured, with the last value beside it", () => {
	const [met] = life(open, [[0, { value: 0 }]]);
	const read = (state, target, at) => readHealthState(state, target, { now: T0 + at * MIN, intervalMinutes: 30 });
	assert.deepEqual([read(met, open, 45).state, read(met, open, 46).state, read(met, open, 46).reason, read(met, open, 46).value, read(met, open, 46).unknownSince], ["met", "unknown", "not-measured", 0, T0]);
	assert.deepEqual([read(null, open, 0).state, read(null, open, 0).value], ["unknown", null]);
	assert.deepEqual([read(met, { ...open, label: "bug" }, 0).state, read(met, { ...open, label: "bug" }, 0).value], ["unknown", null]);
	assert.deepEqual([read(met, { ...open, max: 3 }, 0).state, read(met, { ...open, max: 3 }, 0).value], ["unknown", 0]);
	assert.equal(read({ ...met, state: "unknown", reason: "x<script>" }, open, 0).reason, "not-measured", "a word of no list is not shown");
});

test("a forge that gives no real time moves no clock: the year 1, 1970 and none at all count from now", () => {
	for (const since of [Date.parse("0001-01-01T00:00:00Z"), 0, null, Number.NaN]) {
		const [red] = life(ci, [[0, { red: true, since }]]);
		assert.deepEqual([red.value, red.state, red.redSince], [0, "met", T0], String(since));
	}
});

test("every reason a measurement answers is one a page shows", () => {
	for (const reason of ["forge-unreadable", "probe-timeout", "probe-invalid", "probe-unknown", "no-label", "label-unread", "count-cut", "checks-pending", "no-checks", "not-in-project", "not-measured"]) {
		assert.ok(HEALTH_UNKNOWN_REASONS.includes(reason), reason);
		const [state] = life(open, [[0, { unknown: reason }]]);
		assert.equal(readHealthState(state, open, { now: T0, intervalMinutes: 30 }).reason, reason);
	}
	assert.equal(HEALTH_UNKNOWN_REASONS.length, 11, "a new one is added to the loop above and to docs/watch.md");
	const doc = readFileSync(new URL("../../docs/watch.md", import.meta.url), "utf8");
	for (const reason of HEALTH_UNKNOWN_REASONS) assert.ok(doc.includes(`| \`${reason}\` |`), `docs/watch.md explains ${reason}`);
});

test("the time between two looks that both met the target counts, over one look at running checks and not over two, and those undo nothing", () => {
	const covered = (s) => coveredMs(s, { now: s.at, intervalMinutes: 30 }) / MIN;
	const wait = { waiting: "checks-pending" };
	const looks = [[0, { red: false }], [30, { red: false }], [60, wait], [90, wait], [120, wait], [150, { red: false }], [180, { red: false }]];
	assert.deepEqual(life(ci, looks).map(covered), [0, 30, 30, 30, 30, 30, 60]);
	const ends = life(ci, [[0, { red: false }], ...[30, 60, 90, 120, 150, 180].map((at) => [at, wait]), [210, { red: false }]]);
	assert.equal(covered(ends.at(-1)), 0, "two green looks three and a half hours apart prove nothing of the time between");
	const red = life(ci, [[0, { red: true, since: null }], [30, { red: true, since: null }], [60, wait], [90, { red: true, since: null }]]);
	assert.deepEqual(red.map(covered), [0, 30, 30, 90], "red within its limit is met, and one look at running checks parts no pair there either");
	const twice = life(ci, [[0, { red: true, since: null }], [30, wait], [60, wait], [90, { red: true, since: null }]]);
	assert.equal(covered(twice.at(-1)), 0, "and two do");
	// A branch that is pushed to all day: green and running in turn is a branch that stays green.
	const busy = life(ci, Array.from({ length: 49 }, (_, i) => [i * 30, i % 2 === 0 ? { red: false } : wait]));
	assert.deepEqual([covered(busy.at(-1)), covered(busy.at(-2))], [1440, 1380]);
	const unread = life(ci, [[0, { red: false }], [30, wait], [60, { red: false }], [90, { unknown: "forge-unreadable" }], [120, { red: false }], [150, wait], [180, { red: false }]]);
	assert.deepEqual(unread.map(covered), [0, 0, 60, 0, 0, 0, 60], "an unknown starts it again");
	const [, , , missed] = life(ci, [[0, { red: false }], [30, wait], [60, { red: false }], [120, { red: false }]]);
	assert.equal(covered(missed), 0, "a missed look starts it again");
	const [, , lost] = life(ci, [[0, { red: false }], [30, wait], [110, wait]]);
	assert.equal(lost.state, "unknown");
});
