import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { RUNS_HORIZON, RUNS_INDEX } from "../src/run-mirror.mjs";
import { RUNS_EVER, holdsRunRecord, makeRunsEver, readRunsEver } from "../src/runs-ever.mjs";
import { WEEK_KINDS } from "../src/week-record.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1651: that a run ever ended here, which no expiry takes.

const AT = Date.parse("2026-12-27T08:00:00.000Z");
const WEEK = (runs) => JSON.stringify({ v: 1, project: "web", week: "2026-12-14", zone: "UTC", fromMs: Date.parse("2026-12-14"), toMs: Date.parse("2026-12-21"), closedAt: AT, finished: Object.fromEntries(WEEK_KINDS.map((kind) => [kind, 0])), selfFrom: [], tasks: [], runs, paid: { micros: null }, plan: { micros: null }, goal: null, short: [], days: [] });
/** A Valkey of strings and hashes, which records each command with what it was given. */
function fake(held = {}) {
	const store = new Map(Object.entries(held));
	const sent = [];
	return {
		store, sent,
		get: async (key) => (sent.push(["get", key]), store.get(key) ?? null),
		set: async (key, value, ...more) => { sent.push(["set", key, value, ...more]); if (more.includes("NX") && store.has(key)) return null; store.set(key, value); return "OK"; },
		exists: async (...keys) => (sent.push(["exists", ...keys]), keys.filter((key) => store.has(key)).length),
		hvals: async (key) => (sent.push(["hvals", key]), store.get(key) ?? []),
	};
}
const ever = (redis, more = {}) => makeRunsEver({ redis, now: () => AT, ...more });

test("each run's record writes it once, with the run's own time and no expiry; a wiped Valkey gets it back with the next run", async () => {
	const redis = fake();
	assert.equal(await readRunsEver(redis), false);
	assert.equal(await ever(redis).note({ endedAt: "2026-12-01T10:00:00.000Z" }), true);
	assert.deepEqual(redis.sent.at(-1), ["set", RUNS_EVER, "2026-12-01T10:00:00.000Z", "NX"], "no expiry");
	const other = ever(redis);
	await other.note({ endedAt: "2026-12-02T10:00:00.000Z" });
	assert.equal(redis.store.get(RUNS_EVER), "2026-12-01T10:00:00.000Z", "the first stays");
	assert.equal(await readRunsEver(redis), true);
	redis.store.clear();
	await other.note({ startedAt: null, endedAt: null });
	assert.equal(redis.store.get(RUNS_EVER), new Date(AT).toISOString(), "a record with no time counts too");
});

test("a start writes it for a deployment older than the key: a record on its disk, the shared index, its horizon, or a kept week with a run in it; and for no other", async () => {
	const after = async (held, given = {}) => { const redis = fake(held); await ever(redis).seed(given); return redis.store.has(RUNS_EVER); };
	assert.equal(await after({}), false, "a new deployment");
	assert.equal(await after({}, { onDisk: true }), true);
	assert.equal(await after({ [RUNS_INDEX]: "z" }), true);
	assert.equal(await after({ [RUNS_HORIZON]: "z" }), true);
	assert.equal(await after({ "week:p:web": ["-", WEEK(3)] }, { projects: ["shop", "web"] }), true);
	assert.equal(await after({ "week:p:web": ["-", WEEK(0), "{", JSON.stringify({ v: 99 })] }, { projects: ["web"] }), false, "a week without a run, and one that does not read, are no sign of one");
	// Where it stands, nothing else is asked.
	const known = fake({ [RUNS_EVER]: "x" });
	assert.equal(await ever(known).seed({ onDisk: true, projects: ["web"] }), true);
	assert.deepEqual(known.sent, [["get", RUNS_EVER]]);
});

test("a Valkey that fails or never answers costs a line in the log, once an outage, and never throws; a read says that it does not know", async () => {
	const down = { get: async () => { throw new Error("ECONNREFUSED"); }, set: async () => { throw new Error("ECONNREFUSED"); } };
	const lines = [];
	const writer = ever(down, { log: (event) => lines.push(event) });
	assert.deepEqual([await writer.seed({ onDisk: true }), await writer.note({}), await writer.note({})], [false, false, false]);
	assert.deepEqual(lines, ["runs_ever_unwritten"]);
	await assert.rejects(readRunsEver(down));
	const hung = { get: () => new Promise(() => {}), set: () => new Promise(() => {}) };
	const keep = setTimeout(() => {}, 5_000);
	try {
		assert.equal(await ever(hung, { timeoutMs: 20 }).note({}), false);
		await assert.rejects(readRunsEver(hung, { timeoutMs: 20 }), /timeout/);
	} finally { clearTimeout(keep); }
	assert.equal(await makeRunsEver({ redis: null }).note({}), false);
});

test("what failed is asked again until it answers: a start's look with what was on its disk then, and a run whose write was lost", async () => {
	for (const [what, first] of [["a look", (w) => w.seed({ onDisk: true })], ["a run", (w) => w.note({ endedAt: "2026-12-01T10:00:00.000Z" })], ["a run after a look", async (w) => { await w.seed({}); await w.note({}); await w.seed({}); }]]) {
		const redis = fake();
		let down = true;
		const flaky = Object.fromEntries(["get", "set", "exists", "hvals"].map((name) => [name, async (...args) => { if (down) throw new Error("ECONNREFUSED"); return redis[name](...args); }]));
		const writer = ever(flaky, { retryMs: 5 });
		await first(writer);
		const stop = writer.start();
		const keep = setTimeout(() => {}, 5_000);
		await new Promise((r) => setTimeout(r, 30));
		assert.equal(redis.store.has(RUNS_EVER), false, what);
		down = false;
		for (let i = 0; i < 200 && !redis.store.has(RUNS_EVER); i += 1) await new Promise((r) => setTimeout(r, 5));
		assert.equal(redis.store.has(RUNS_EVER), true, `${what} is not lost`);
		await new Promise((r) => setTimeout(r, 20));
		const sent = redis.sent.length;
		await new Promise((r) => setTimeout(r, 30));
		assert.equal(redis.sent.length, sent, "and then nothing is asked any more");
		await stop.close();
		clearTimeout(keep);
	}
});

test("a folder holds a run's record only where a file reads as one", () => {
	const dir = tempDir("pd-1651-dir-");
	assert.equal(holdsRunRecord(join(dir, "none")), false);
	mkdirSync(join(dir, "residents.json"));
	writeFileSync(join(dir, "a.json"), "{");
	writeFileSync(join(dir, "b.json"), JSON.stringify({ version: 1 }));
	writeFileSync(join(dir, "gh-1.log"), "x");
	assert.equal(holdsRunRecord(dir), false);
	writeFileSync(join(dir, "gh-1.json"), JSON.stringify({ jobId: "gh-1", outcome: "failed" }));
	assert.equal(holdsRunRecord(dir), true);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("runs-ever REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
test("on a real Valkey, two workers at once write it once, and it never expires", { skip: url ? false : "VALKEY_TEST_URL not set" }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const [a, b] = [makeRedisClient(url), makeRedisClient(url)];
	const key = `pi-test-ever-${process.pid}-${AT}`;
	try {
		assert.equal(await readRunsEver(a, { key }), false);
		assert.deepEqual(await Promise.all([ever(a, { key }).note({ endedAt: "2026-12-01T10:00:00.000Z" }), ever(b, { key }).note({ endedAt: "2026-12-02T10:00:00.000Z" })]), [true, true]);
		const first = await a.get(key);
		await ever(b, { key }).note({ endedAt: "2026-12-03T10:00:00.000Z" });
		assert.deepEqual([await a.get(key), await a.pttl(key), await readRunsEver(b, { key })], [first, -1, true]);
	} finally {
		await a.del(key);
		await Promise.all([a.quit(), b.quit()]);
	}
});
