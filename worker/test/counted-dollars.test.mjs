import assert from "node:assert/strict";
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { makeCountedDollars, residentSpends } from "../src/counted-dollars.mjs";
import { makeRedisClient } from "../src/connection.mjs";
import { COUNTER_RESTORE_KEY, COUNTER_RESTORE_TTL_S, RAISE_COUNTER_SCRIPT, beginCounterRestore, counterMicrosOf, deploymentWindowsAt, raiseWindowCounter, settleDollars } from "../src/dollar-budget.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { hostRequestOf } from "../src/host-requests.mjs";
import { HOST_OPERATIONS, hostInputOf, validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361: what one machine's own runs put into the dollar windows, and the counter that is only ever raised.

const NOW = Date.parse("2026-12-24T10:00:00.000Z"); // a Thursday; the week began on the 21st
const H = 3_600_000;
const TAG = "0123456789abcdef";
const iso = (ms) => new Date(ms).toISOString();
const buckets = (ms) => { const at = deploymentWindowsAt(ms); return { day: at.day.bucket, week: at.week.bucket, month: at.month.bucket }; };
const run = (id, agoH, usd, over = {}) => { const end = NOW - agoH * H; return { jobId: id, host: "ada", startedAt: iso(end - H / 4), endedAt: iso(end), outcome: "completed", dollars: { basis: "metered", settledMicros: Math.round(usd * 1e6), reservedIn: { valkey: TAG, ...buckets(end - H / 4) } }, ...over }; };
function machine(records, { running = [], retentionDays = 60, now = () => NOW, valkey = TAG } = {}) {
	const logsDir = tempDir("counted-");
	for (const r of records) { const p = join(logsDir, `${r.jobId}.json`); writeFileSync(p, typeof r.text === "string" ? r.text : JSON.stringify(r)); utimesSync(p, NOW / 1000, NOW / 1000); }
	return { logsDir, counted: makeCountedDollars({ host: "ada", logsDir, valkey, retentionDays, running: () => running, now }) };
}
const holding = (id, usd, agoMs, over = {}) => ({ id, at: NOW - agoMs, counted: { moving: false, parts: [{ micros: Math.round(usd * 1e6), in: { valkey: TAG, ...buckets(NOW - agoMs) } }] }, ...over });
const sums = (plan) => Object.fromEntries(Object.entries(plan.windows).map(([w, v]) => [w, [v.settledMicros, v.runs, v.heldMicros, v.uncounted, v.short]]));

test("each window holds what this machine's runs settled in it, and what its running jobs hold", async () => {
	const { counted } = machine([
		run("today", 2, 1.25), run("today-2", 3, 0.5), run("monday", 60, 2), run("early", 24 * 20, 4),
		run("bobs", 1, 9, { host: "bob" }), run("other-valkey", 1, 3, { dollars: { basis: "metered", settledMicros: 3_000_000, reservedIn: { valkey: "f".repeat(16), ...buckets(NOW) } } }),
		run("before-the-field", 1, 7, { dollars: { basis: "metered", settledMicros: 7_000_000 } }), run("free", 1, 0),
	], { running: [holding("a", 2, H), holding("b", 0.5, 30 * H)] });
	const got = await counted.plan();
	assert.equal(got.state, "planned");
	assert.deepEqual(sums(got.plan), {
		day: [1_750_000, 2, 2_000_000, 2, []],
		week: [3_750_000, 3, 2_500_000, 2, []],
		month: [7_750_000, 4, 2_500_000, 2, []],
	});
	assert.deepEqual(got.plan.hosts, [{ name: "bob", lastMs: NOW - H }]);
	assert.ok(validHostResult({ version: 1, id: "a".repeat(32), op: "counted-dollars", phase: "plan", state: "planned", reason: "ready", digest: got.digest, plan: got.plan }));
});

test("what a running job settled and no record says yet is in the sum, once, in the windows it was taken in", async () => {
	const waits = holding("waits", 1.5, H);
	const paid = run("waits", 0, 1.5);
	assert.deepEqual(sums((await machine([run("a", 1, 1)], { running: [waits] }).counted.plan()).plan).day, [1_000_000, 1, 1_500_000, 0, []]);
	assert.deepEqual(sums((await machine([run("a", 1, 1), paid], { running: [waits] }).counted.plan()).plan).day, [2_500_000, 2, 0, 0, []], "its record is there, and the job not yet gone from the list");
	const again = holding("waits", 2, 0);
	assert.deepEqual(sums((await machine([run("waits", 1, 1)], { running: [again] }).counted.plan()).plan).day, [1_000_000, 1, 2_000_000, 0, []], "an earlier try's record is not this one's");
	const twice = holding("twice", 1, H);
	twice.counted.parts.push({ micros: 250_000, in: { valkey: TAG, day: buckets(NOW).day } });
	const plan = (await machine([], { running: [twice] }).counted.plan()).plan;
	assert.deepEqual(["day", "week", "month"].map((w) => plan.windows[w].heldMicros), [1_250_000, 1_000_000, 1_000_000], "a cap that came or went between its two holds");
	for (const counted of [undefined, { moving: true, parts: [] }, { moving: false, parts: [{ micros: 1.5, in: {} }] }, { moving: false, parts: [{ micros: 1, in: null }] }]) {
		assert.deepEqual((await machine([], { running: [{ id: "x", at: NOW, counted }] }).counted.plan()).plan.windows.day.short, ["holds-unknown"], JSON.stringify(counted));
	}
});

test("a resident that may hold money in a window gives no sum for it, since no run record says how much", async () => {
	const segment = (day, state) => ({ v: 1, name: "keeper", segment: 1, host: "ada", venue: "local", image: `ghcr.io/x/y@sha256:${"a".repeat(64)}`, startedAt: `${day}T00:00:00.000Z`, stoppedAt: null, reason: null, restarts: 0, exitAuth: null, hold: { day, seq: 1, reservedMicros: 2_000_000, settledMicros: state === "settled" ? 1 : null, basis: null, state }, credentials: [] });
	const words = async (record, opts = {}) => {
		const m = machine([run("a", 1, 1)], opts);
		mkdirSync(join(m.logsDir, "residents"));
		const path = join(m.logsDir, "residents", "keeper.s1.json");
		writeFileSync(path, typeof record === "string" ? record : JSON.stringify(record));
		utimesSync(path, NOW / 1000, NOW / 1000);
		return Object.values((await m.counted.plan()).plan.windows).map((v) => v.short);
	};
	assert.deepEqual(await words(segment("2026-12-24", "held")), [["residents"], ["residents"], ["residents"]]);
	assert.deepEqual(await words(segment("2026-12-20", "held")), [[], [], ["residents"]]);
	assert.deepEqual(await words(segment("2026-12-24", "settled")), [[], [], []]);
	assert.deepEqual(await words("{ torn"), [["runs-unread"], ["runs-unread"], ["runs-unread"]]);
	assert.deepEqual(Object.values((await makeCountedDollars({ host: "ada", logsDir: tempDir("counted-"), valkey: TAG, retentionDays: 0, running: () => [], spends: () => true, now: () => NOW }).plan()).plan.windows).map((v) => v.short), [["residents"], ["residents"], ["residents"]]);
	assert.deepEqual([residentSpends({ k: { worker: "ada", dayHoldMicros: 5 } }, "ada"), residentSpends({ k: { worker: "bob", dayHoldMicros: 5 }, m: { worker: "ada", dayHoldMicros: null } }, "ada"), residentSpends(null, "ada")], [true, false, false]);
});

test("a sum known to be short says why, window by window, and a folder that is not there is no zero", async () => {
	const kept = machine([run("a", 1, 1)], { retentionDays: 20 });
	assert.deepEqual(Object.values((await kept.counted.plan()).plan.windows).map((v) => v.short), [[], [], ["runs-removed"]]);
	for (const bad of [{ jobId: "torn", text: "{ half" }, { jobId: "big", text: JSON.stringify({ jobId: "big", endedAt: iso(NOW), pad: "x".repeat(300_000) }) }, { jobId: "newer", text: JSON.stringify({ ...run("newer", 1, 5), v: 999 }) }]) {
		const plan = (await machine([run("a", 1, 1), bad]).counted.plan()).plan;
		assert.deepEqual(plan.windows.day.short, ["runs-unread"], bad.jobId);
	}
	assert.deepEqual((await machine([], { running: [{ id: "x", at: NOW }] }).counted.plan()).plan.windows.day.short, ["holds-unknown"]);
	const gone = machine([]);
	rmSync(gone.logsDir, { recursive: true });
	assert.deepEqual(await gone.counted.plan(), { state: "refused", reason: "logs-unreadable" });
	mkdirSync(gone.logsDir);
	assert.equal((await machine([], { valkey: null }).counted.plan()).reason, "unavailable");
});

test("the request is a look: it takes nothing, it runs beside a backup, and it has no apply", async () => {
	assert.ok(HOST_OPERATIONS.includes("counted-dollars"));
	assert.deepEqual([hostInputOf("counted-dollars", {}), hostInputOf("counted-dollars", { host: "x" })], [{}, null]);
	assert.ok(hostRequestOf({ version: 1, id: "a".repeat(32), host: "ada", by: "console", op: "counted-dollars", phase: "plan", input: {} }).request);
	const { counted } = machine([run("a", 1, 1)]);
	const ops = makeHostOperations({ host: "ada", countedDollars: counted, changing: () => true, now: () => NOW });
	assert.equal((await ops.plan("counted-dollars", {})).state, "planned");
	assert.equal((await ops.apply("counted-dollars", {}, "a".repeat(64))).reason, "unsupported");
	assert.equal((await makeHostOperations({ host: "ada", now: () => NOW }).plan("counted-dollars", {})).reason, "unsupported");
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the counter tests require VALKEY_TEST_URL");
const redis = url ? makeRedisClient(url) : null;
after(() => redis?.disconnect());

test("a counter is only ever raised, once, from exactly what was read", { skip: url ? false : "needs VALKEY_TEST_URL" }, async () => {
	// A month nothing else uses, so no other file's counters are touched.
	const window = deploymentWindowsAt(Date.parse("2031-05-15T12:00:00Z")).month;
	await redis.del(window.key);
	const raise = async (held, toMicros) => (await raiseWindowCounter(redis, { window, held, toMicros, token: await beginCounterRestore(redis) })).state;
	assert.equal(await raise(null, 5_000_000), "raised");
	assert.equal(await redis.get(window.key), "5000000");
	const ttl = await redis.ttl(window.key);
	assert.ok(ttl > window.ttlSeconds - 60 && ttl <= window.ttlSeconds, String(ttl));
	assert.equal(await raise(null, 5_000_000), "changed", "the second click finds the first one's value");
	assert.equal(await raise("5000000", 4_000_000), "enough", "never down");
	assert.equal(await raise("5000000", 5_000_000), "enough");
	assert.equal(await redis.get(window.key), "5000000");
	await redis.incrby(window.key, 2_000_000);
	assert.equal(await raise("5000000", 6_000_000), "changed", "a job that reserved meanwhile is not written over");
	assert.equal(await redis.get(window.key), "7000000");
	for (const [held, to] of [["-5", 10], ["1.5", 10], [null, 0], [null, 1.5], [null, -1]]) await assert.rejects(raise(held, to), TypeError);
	await assert.rejects(raiseWindowCounter(redis, { window: { ...window, key: "budget:usd:s:web:2031-05" }, held: null, toMicros: 5, token: "a".repeat(32) }), TypeError);
	await assert.rejects(raiseWindowCounter(redis, { window, held: "7000000", toMicros: 8_000_000 }), /under a restore's own token/);
	const token = await beginCounterRestore(redis);
	assert.ok(await redis.ttl(COUNTER_RESTORE_KEY) <= COUNTER_RESTORE_TTL_S);
	await beginCounterRestore(redis);
	assert.equal((await raiseWindowCounter(redis, { window, held: "7000000", toMicros: 8_000_000, token })).state, "moved", "another restore's token stands");
	assert.equal(await redis.get(window.key), "7000000");
	assert.match(RAISE_COUNTER_SCRIPT, /'EX'/);
	await redis.del(window.key);
});

test("the sum with what running jobs hold is what the counter comes to once they settle", { skip: url ? false : "needs VALKEY_TEST_URL" }, async () => {
	const window = deploymentWindowsAt(Date.parse("2031-06-15T12:00:00Z")).month;
	await redis.del(window.key);
	// Before the loss: 3 settled, and a running job that reserved 2. After it: raised to 5, then the job settles at 0.40.
	assert.equal((await raiseWindowCounter(redis, { window, held: null, toMicros: 5_000_000, token: await beginCounterRestore(redis) })).state, "raised");
	await settleDollars(redis, { keys: [window.key], amountMicros: 2_000_000 }, 400_000);
	assert.equal(counterMicrosOf(await redis.get(window.key)), 3_400_000);
	await redis.del(window.key);
	assert.deepEqual([counterMicrosOf(null), counterMicrosOf("x"), counterMicrosOf("-1")], [0, null, null]);
});
