import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createExitWriter, exitLineMac } from "../src/exit-line.mjs";
import { SPENT_EVERY_MS, SPENT_FIELDS, spentFloors, startSpentReporter } from "../src/spent.mjs";
import { createCostGuard } from "../src/usage-meter.mjs";

const reporter = (over = {}) => {
	const w = { said: [], meter: { metered: true, calls: 0, cost: 0, input: 1 }, timer: { unref: () => (w.unref = true) } };
	Object.assign(w, startSpentReporter({ read: () => w.meter, write: (tokens) => (w.said.push(tokens), true), timers: { setInterval: (tick, ms) => ((w.tick = tick), (w.ms = ms), w.timer), clearInterval: (t) => (w.cleared = t) }, ...over }));
	return w;
};

test("issue #1603: the meter's money is said when it changed, from the first metered call on, and the timer holds no process up", () => {
	const w = reporter();
	assert.deepEqual([w.ms, w.unref], [SPENT_EVERY_MS, true]);
	w.tick();
	assert.deepEqual(w.said, [], "no call yet is no amount");
	w.meter = { metered: true, calls: 1, cost: 0.12, costNotional: 0.02, unpriced: 1, input: 900, sessions: 3 };
	w.tick();
	w.meter = { ...w.meter, calls: 2, input: 1900 };
	w.tick();
	assert.deepEqual(w.said, [{ metered: true, cost: 0.12, costNotional: 0.02, unpriced: 1 }], "only what an amount is read from, once");
	w.meter = { ...w.meter, cost: 0.5 };
	w.tick();
	assert.equal(w.said.length, 2);
	w.stop();
	assert.equal(w.cleared, w.timer);
});

test("issue #1603: a line that was not written is said again, and a meter that throws costs the line alone", () => {
	let up = false;
	const w = reporter({ write: () => up });
	const said = [];
	w.meter = { metered: true, calls: 1, cost: 0.1 };
	w.tick();
	up = true;
	const again = reporter({ write: (tokens) => (said.push(tokens), up), read: () => ({ metered: true, calls: 1, cost: 0.1 }) });
	up = false;
	again.tick();
	up = true;
	again.tick();
	again.tick();
	assert.equal(said.length, 2);
	reporter({ read: () => { throw new Error("gone"); } }).tick();
});

test("issue #1603: the line is signed with its event inside, keeps the run going, and is never written without a key or after the end", () => {
	const key = "e".repeat(64);
	const lines = [];
	const out = createExitWriter({ key, jobId: "j", write: (...args) => lines.push(args), exit: () => {} });
	assert.equal(out.writeSpent({ metered: true, cost: 1 }), true);
	const [line, options] = lines[0];
	const { auth, ...body } = JSON.parse(line);
	assert.deepEqual([body, options], [{ event: "spent", jobId: "j", tokens: { metered: true, cost: 1 } }, { more: true }]);
	assert.equal(auth, exitLineMac(key, line.trim().replace(/,"auth":"[0-9a-f]+"/, "")));
	out.writeExit({ code: 0 });
	assert.equal(out.writeSpent({ metered: true, cost: 2 }), false);
	assert.equal(lines.length, 2);
	assert.equal(createExitWriter({ jobId: "j", write: () => assert.fail("unsigned"), exit: () => {} }).writeSpent({ metered: true, cost: 1 }), false);
});

test("issue #1603: the guard's counters are read off it without settling the call that is under way", () => {
	const guard = createCostGuard({ capMicros: 10_000, bound: () => 1000 });
	const admitted = guard.admit({ provider: "p", id: "m" }, {}, {});
	assert.equal(guard.state.inflight, 1000, JSON.stringify(admitted));
	assert.deepEqual(spentFloors(guard.state), { boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0 });
	assert.deepEqual([guard.state.inflight, guard.state.unanswered], [1000, 0], "the call is still under way");
	guard.unjudged(2);
	assert.equal(spentFloors(guard.state).costUnjudged, 2);
	assert.deepEqual(Object.keys(spentFloors(guard.state)).filter((key) => !SPENT_FIELDS.includes(key) || !(key in guard.snapshot())), [], "the exit line's own names, each said");
});

test("issue #1603, BY SHAPE: a metered job's runner starts the reporter, on the meter and the guard's state, never on the guard's snapshot", () => {
	const src = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	const started = src.split("\n").filter((line) => line.includes("startSpentReporter({"));
	assert.equal(started.length, 1);
	assert.match(started[0], /^\t\tif \(resident === null\) startSpentReporter\(\{ read: \(\) => \(\{ \.\.\.meter\.snapshot\(\), .*spentFloors\(policyGuard\.cost\.state\).*write: \(tokens\) => exitWriter\.writeSpent\(tokens\) \}\);$/);
	assert.doesNotMatch(started[0], /policyGuard\.snapshot|cost\.snapshot/);
});
