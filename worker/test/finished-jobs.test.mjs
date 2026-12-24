import assert from "node:assert/strict";
import { test } from "node:test";
import { startFinishedJobSweep } from "../src/finished-jobs.mjs";

// The sweep's own bounds and its failures (issue #1594), against a client that only answers. What it removes and what it
// leaves is judged in Valkey: finished-jobs.integration.test.mjs.

const NOW = 1_800_000_000_000;

/** A client whose sets hold `sizes[<key>]` jobs that all stay; every look is recorded as [set, from, count, now]. */
function client(sizes) {
	const looks = [];
	return {
		looks,
		async eval(script, keys, set, prefix, from, count, now) {
			looks.push([set, from, count, now]);
			return [Math.max(0, Math.min(count, (sizes[set] ?? 0) - from)), 0];
		},
	};
}
const sweepOf = (redis, opts = {}) => startFinishedJobSweep({ redis, names: ["pi-jobs"], now: () => NOW, intervalMs: 3_600_000, ...opts });

test("a look reads a bounded number of jobs and goes on where the last one stopped, then starts at the oldest again", async () => {
	const redis = client({ "bull:pi-jobs:completed": 7 });
	const sweep = sweepOf(redis, { page: 2, pages: 2 });
	const looks = async () => { redis.looks.length = 0; await sweep.tick(); return redis.looks.filter(([set]) => set.endsWith("completed")).map(([, from, count]) => [from, count]); };
	assert.deepEqual(await looks(), [[0, 2], [2, 2]]);
	assert.deepEqual(redis.looks.at(-1), ["bull:pi-jobs:failed", 0, 2, NOW], "the failed set too, an empty one once");
	assert.deepEqual(await looks(), [[4, 2], [6, 2]]);
	assert.deepEqual(await looks(), [[0, 2], [2, 2]]);
	await sweep.close();
});

test("what a step removed moves the rest down, so the next step starts that much earlier and passes nobody", async () => {
	const redis = client({ "bull:pi-jobs:completed": 9 });
	const answer = redis.eval;
	// Two of the first step's three go: the fourth oldest now stands second.
	redis.eval = async (...args) => { const [seen] = await answer(...args); return [seen, args[2].endsWith("completed") && args[4] === 0 ? 2 : 0]; };
	const sweep = sweepOf(redis, { page: 3, pages: 3 });
	assert.equal(await sweep.tick(), 2);
	assert.deepEqual(redis.looks.filter(([set]) => set.endsWith("completed")).map(([, from]) => from), [0, 1, 4]);
	await sweep.close();
});

test("both sets of every queue are read, and one look is on its way at a time", async () => {
	const redis = client({});
	const sweep = sweepOf(redis, { names: ["pi-jobs", "pi-jobs@mini3"] });
	const [, second] = await Promise.all([sweep.tick(), sweep.tick()]);
	assert.equal(second, null);
	assert.deepEqual(redis.looks.map(([set]) => set), ["bull:pi-jobs:completed", "bull:pi-jobs:failed", "bull:pi-jobs@mini3:completed", "bull:pi-jobs@mini3:failed"]);
	await sweep.close();
});

test("a Valkey that does not answer is said once, tried again, and said again after it came back; a closed sweep does nothing", async () => {
	const lines = [];
	let down = true;
	let asked = 0;
	const redis = { eval: async () => { asked++; if (down) throw Object.assign(new Error("connect 10.0.0.9"), { code: "ECONNREFUSED" }); return [0, 0]; } };
	const sweep = sweepOf(redis, { log: (event, fields) => lines.push([event, fields]) });
	assert.equal(await sweep.tick(), null);
	assert.equal(await sweep.tick(), null);
	assert.deepEqual(lines, [["finished_jobs_sweep_failed", { code: "ECONNREFUSED" }]], "a code, never the error's text");
	down = false;
	assert.equal(await sweep.tick(), 0);
	down = true;
	await sweep.tick();
	assert.equal(lines.length, 2);
	await sweep.close();
	asked = 0;
	assert.equal(await sweep.tick(), null);
	assert.equal(asked, 0);
});
