import assert from "node:assert/strict";
import { test } from "node:test";
import { PAUSE_RELEASE_AGAIN_MS, PAUSE_RELEASE_MAX, releaseCooldownJobs, releasePausedJobs } from "../src/pause-release.mjs";
import { reloadPauseWindows } from "../src/start.mjs";

// Issue #1298: a pause window a person edits or deletes lets the jobs it held go at once. When the worker reloads a pause
// windows file whose windows changed, it promotes every job its queues hold delayed under `pause-window`; the pause gate
// then judges each again by the windows as they are.

/** A queue: its delayed set's ids, each job's state, and what was promoted. */
function fakeQueue(name, jobs) {
	const promoted = [];
	return {
		name,
		promoted,
		toKey: (type) => `bull:${name}:${type}`,
		getJob: async (id) => (Object.hasOwn(jobs, id) ? { id, getState: async () => jobs[id].state, promote: async () => { if (jobs[id].throws) throw new Error("Job is not in the delayed state"); promoted.push(id); } } : undefined),
	};
}

const DUE = 1_800_000_000_000;
/**
 * A client: each queue's delayed ids (soonest due first, each due a minute after the one before, as BullMQ scores them),
 * and each job's record, `why` with an `until` that matches its due unless `stale` names it.
 */
function fakeRedis(delayed, whys, { stale = [] } = {}) {
	const dueOf = (key, id) => DUE + (delayed[key] ?? []).indexOf(id) * 60_000;
	return {
		zrevrange: async (key, start, stop, withScores) => {
			assert.equal(withScores, "WITHSCORES");
			return [...(delayed[key] ?? [])].reverse().slice(start, stop + 1).flatMap((id) => [id, String(dueOf(key, id) * 4096)]);
		},
		hmget: async (key, ...fields) => {
			assert.deepEqual(fields, ["why", "at", "until"]);
			const id = key.replace(/^defer:job:/, "");
			const queueKey = Object.keys(delayed).find((k) => delayed[k].includes(id));
			const until = queueKey ? dueOf(queueKey, id) + (stale.includes(id) ? 3_600_000 : 0) : null;
			return [whys[id] ?? null, until === null ? null : String(until - 1000), until === null ? null : String(until)];
		},
	};
}

test("only the jobs a pause window holds are promoted, on each queue once; every other wait stays asleep", async () => {
	const shared = fakeQueue("pi-jobs", { "gh-1": { state: "delayed" }, "gh-2": { state: "delayed" }, "gh-3": { state: "delayed" }, "gh-4": { state: "waiting" } });
	const host = fakeQueue("pi-jobs@mini", { "repeat:nightly:1": { state: "delayed" } });
	const redis = fakeRedis(
		{ "bull:pi-jobs:delayed": ["gh-1", "gh-2", "gh-3", "gh-4", "gh-5"], "bull:pi-jobs@mini:delayed": ["repeat:nightly:1"] },
		{ "gh-1": "pause-window", "gh-2": "scope-repo", "gh-3": "dispatcher-paused", "gh-4": "pause-window", "gh-5": "pause-window", "repeat:nightly:1": "pause-window" },
	);
	const logs = [];
	const result = await releasePausedJobs({ queues: [shared, host, shared], redis, log: (event, fields) => logs.push({ event, fields }) });
	assert.deepEqual(shared.promoted, ["gh-1"], "gh-2 waits on a limit, gh-3 on its dispatcher's own pause, gh-4 is no longer delayed, gh-5 is gone");
	assert.deepEqual(host.promoted, ["repeat:nightly:1"]);
	assert.deepEqual(result, { promoted: 2, looked: 6, cut: false });
	assert.deepEqual(logs, [{ event: "pause_windows_released", fields: { promoted: 2, looked: 6 } }]);
});

test("it never throws: a read that fails or a promote another worker won leaves the job asleep, and the rest go on", async () => {
	const queue = fakeQueue("pi-jobs", { a: { state: "delayed", throws: true }, b: { state: "delayed" } });
	const base = fakeRedis({ "bull:pi-jobs:delayed": ["a", "b", "c"] }, { a: "pause-window", b: "pause-window", c: "pause-window" });
	const redis = { ...base, hmget: async (key, ...fields) => { if (key.endsWith(":c")) throw new Error("ECONNRESET"); return base.hmget(key, ...fields); } };
	assert.deepEqual(await releasePausedJobs({ queues: [queue], redis, log: () => { throw new Error("logger down"); } }), { promoted: 1, looked: 3, cut: false });
	assert.deepEqual(queue.promoted, ["b"]);
	const broken = { zrevrange: async () => { throw new Error("NOAUTH"); } };
	assert.deepEqual(await releasePausedJobs({ queues: [queue], redis: broken }), { promoted: 0, looked: 0, cut: false });
	assert.deepEqual(await releasePausedJobs({}), { promoted: 0, looked: 0, cut: false });
});

test("bounded: at most PAUSE_RELEASE_MAX delayed jobs a queue, the LATEST due first (where paused jobs sit), and a cut is said", async () => {
	const ids = Array.from({ length: 5 }, (_, i) => `j-${i}`);
	const queue = fakeQueue("pi-jobs", Object.fromEntries(ids.map((id) => [id, { state: "delayed" }])));
	const redis = fakeRedis({ "bull:pi-jobs:delayed": ids }, Object.fromEntries(ids.map((id) => [id, "pause-window"])));
	assert.deepEqual(await releasePausedJobs({ queues: [queue], redis, max: 3 }), { promoted: 3, looked: 3, cut: true });
	assert.deepEqual(queue.promoted, ["j-4", "j-3", "j-2"]);
	assert.equal(PAUSE_RELEASE_MAX, 5000);
	assert.equal(PAUSE_RELEASE_AGAIN_MS, 5000);
});

test("a record that does not describe the job's present wait (its until is not the job's due) wakes nothing", async () => {
	const queue = fakeQueue("pi-jobs", { old: { state: "delayed" }, now: { state: "delayed" } });
	const redis = fakeRedis({ "bull:pi-jobs:delayed": ["old", "now"] }, { old: "pause-window", now: "pause-window" }, { stale: ["old"] });
	assert.deepEqual(await releasePausedJobs({ queues: [queue], redis }), { promoted: 1, looked: 2, cut: false });
	assert.deepEqual(queue.promoted, ["now"], "a record left from an earlier pause, beside a job now delayed for another reason, is not this one");
});

test("reloadPauseWindows says whether the windows in effect changed, so the watch wakes held jobs only then", () => {
	const ref = { current: [{ scope: "acme/web", from: "22:00", to: "06:00", tz: "UTC", fromMin: 1320, toMin: 360 }], newer: false };
	const same = () => [{ scope: "acme/web", from: "22:00", to: "06:00", tz: "UTC", fromMin: 1320, toMin: 360 }];
	assert.equal(reloadPauseWindows({}, ref, () => {}, { load: same }), false, "a save that changed nothing wakes nothing");
	assert.equal(reloadPauseWindows({}, ref, () => {}, { load: () => [] }), true, "a deleted window");
	assert.equal(reloadPauseWindows({}, ref, () => {}, { load: () => { throw new Error("bad json"); } }), false, "a bad edit keeps the windows, and wakes nothing");
	assert.deepEqual(ref.current, []);
});

test("start.mjs wakes held jobs on its own queues when the watched file's windows changed", async () => {
	const { readFileSync } = await import("node:fs");
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /if \(reloadPauseWindows\(config, ref, closer\.reloadLog\)\) onChange\(\);/);
	assert.match(start, /void releasePausedJobs\(\{ queues: \[runtimeQueue, cronQueue\], redis, log \}\);\n\t+setTimeout\(\(\) => void releasePausedJobs\(\{ queues: \[runtimeQueue, cronQueue\], redis, log \}\), PAUSE_RELEASE_AGAIN_MS\)\.unref\?\.\(\);/, "twice: at once and after the write bound");
	assert.match(start, /watchPauseWindowsFile\(config, pauseWindows, log, atBoot\.pauseWindows, watchFs, releaseHeldByPause\)/);
});

// ── One real queue ───────────────────────────────────────────────────────────────────────────────────────────────────

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("pause-release REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "VALKEY_TEST_URL not set; the real queue check skipped locally";

test("against a real queue: a job held by a pause window is promoted to the wait list, one held by a scope is not", { skip }, async () => {
	const { Queue } = await import("bullmq");
	const { makeRedisClient, parseConnection } = await import("../src/connection.mjs");
	const { deferKey } = await import("../src/defer-reasons.mjs");
	const tail = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	const queue = new Queue(`pi-jobs-pause-release-${tail}`, { connection: parseConnection(url) });
	const redis = makeRedisClient(url);
	const paused = `pause-it-a-${tail}`;
	const scoped = `pause-it-b-${tail}`;
	try {
		await queue.add("github", { kind: "github" }, { jobId: paused, delay: 3_600_000 });
		await queue.add("github", { kind: "github" }, { jobId: scoped, delay: 3_600_000 });
		await redis.hset(deferKey(paused), "why", "pause-window");
		await redis.hset(deferKey(scoped), "why", "scope-repo");
		const result = await releasePausedJobs({ queues: [queue], redis });
		assert.deepEqual(result, { promoted: 1, looked: 2, cut: false });
		assert.equal(await (await queue.getJob(paused)).getState(), "waiting");
		assert.equal(await (await queue.getJob(scoped)).getState(), "delayed");
	} finally {
		await redis.del(deferKey(paused), deferKey(scoped));
		await queue.obliterate({ force: true }).catch(() => {});
		await queue.close();
		await redis.quit().catch(() => {});
	}
});

// Issue #1337: a cooldown a person cleared wakes the jobs whose record names that model held by its cooldown.
test("a cleared cooldown promotes the jobs whose models name that model cooling down, whatever their reason, and no other", async () => {
	const queue = fakeQueue("pi-jobs", { a: { state: "delayed" }, b: { state: "delayed" }, c: { state: "delayed" }, d: { state: "delayed" }, e: { state: "delayed" } });
	const delayed = ["a", "b", "c", "d", "e"];
	const dueOf = (id) => DUE + delayed.indexOf(id) * 60_000;
	const models = {
		a: "openai/gpt-a|cooldown|1800000100000",
		b: "openai/gpt-a|window|1800000100000;anthropic/claude-b|cooldown|-",
		c: "anthropic/claude-b|cooldown|-;openai/gpt-a|cooldown|1800000100000",
		d: "openai/gpt-a|cooldown|-",
		e: "not a model list",
	};
	const whys = { a: "model-cooldown", b: "model-window", c: "model-cooldown", d: "model-cooldown", e: "model-cooldown" };
	const redis = {
		zrevrange: async (key, start, stop) => [...delayed].reverse().slice(start, stop + 1).flatMap((id) => [id, String(dueOf(id) * 4096)]),
		hmget: async (key, ...fields) => {
			assert.deepEqual(fields, ["why", "at", "until", "models"]);
			const id = key.replace(/^defer:job:/, "");
			// `d`'s record is from an earlier wait: its until is an hour off its due, so it is not this one.
			const until = dueOf(id) + (id === "d" ? 3_600_000 : 0);
			return [whys[id], String(until - 1000), String(until), models[id]];
		},
	};
	const result = await releaseCooldownJobs({ queues: [queue], redis, ref: "openai/gpt-a" });
	assert.deepEqual(queue.promoted.sort(), ["a", "c"], "b's gpt-a waits on its window, d's record is stale, e's list is no list");
	assert.deepEqual(result, { promoted: 2, looked: 5, cut: false });
	assert.deepEqual(await releaseCooldownJobs({ queues: [queue], redis, ref: "" }), { promoted: 0, looked: 0, cut: false });
});
