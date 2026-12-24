import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as fs from "node:fs";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { STALLED_FAILED_REASON, jobLockKeyOf } from "../src/bullmq-internals.mjs";
import { hostRetryKey } from "../src/host-lost.mjs";
import { HOST_SET, hostKey } from "../src/host-registry.mjs";
import { MACHINE_JOURNAL_FILE, hostRetiredKey, readJournal, readRetired, writeJournal } from "../src/machine-journal.mjs";
import { NAME_KEYS, NAME_QUEUES, boundInValkey, hostChangingKey, jobsOn, moveJobs } from "../src/machine-names.mjs";
import { drainForRetire, finishRetire, makeRetire, retireAtStart, retireGone, goneRefusal } from "../src/machine-retire.mjs";
import { QUEUE, hostQueueName, makeQueue } from "../src/queue.mjs";
import { validHostResult } from "../src/setup-contract.mjs";
import { killedAfter } from "./helpers/killed-after.mjs";
import { runMachineFinish } from "../src/machine-wiring.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (INT-HOST-REQUESTS `retire`, DES-MACHINE-LEAVES-NOTHING-UNREAD): on a real Valkey, killed at every step.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the retirement integration tests require VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const at = 1_800_000_000_000;
const redis = url ? makeRedisClient(url) : null;
const shared = `retire-shared-${process.pid}`;
const made = new Set([shared]);
const names = new Set();
/** The shared queue of these tests is one of their own: other suites use `pi-jobs` on the same Valkey. */
const open = (name) => { const real = name === QUEUE ? shared : name; made.add(real); return makeQueue(parseConnection(url), { name: real }); };
let n = 0;
/** The wait for who read a machine's row before it went: nobody has here. */
const again = async () => {};
/** What changes something in Valkey: killed at a read is killed at the write before it. */
const WRITES = ["eval", "del", "srem", "hset", "set", "renamenx"];
after(async () => {
	if (!redis) return;
	for (const name of made) { const q = open(name); await q.obliterate({ force: true }).catch(() => {}); await q.close(); }
	// Other suites read every machine there is on this Valkey, so none of these stays.
	for (const name of names) for (const { of, set } of NAME_KEYS) if (typeof of === "function") { await redis.del(of(name), hostRetiredKey(name)); if (set) await redis.srem(set, name); }
	redis.disconnect();
});

async function machine({ jobs = [] } = {}) {
	const host = `gone-t${process.pid}x${++n}`;
	names.add(host);
	const dir = tempDir("machine-retire-");
	for (const { of, set, fate } of NAME_KEYS) if (typeof of === "function" && fate !== "holds") { if (/^host:(?:h|moving)$/.test(of("").slice(0, -1))) await redis.hset(of(host), "name", host); else await redis.set(of(host), "x"); if (set) await redis.sadd(set, host); }
	const own = open(hostQueueName(host));
	for (const id of jobs) await own.add("job", { kind: "github", id }, { jobId: `${host}-${id}` });
	return { host, dir, own };
}
const journalOf = (m, over = {}) => ({ v: 1, op: "retire", host: m.host, jobs: "move", until: at + 60_000, at, by: "alice", ...over });
async function nothingLeft(m, why = "") {
	for (const { of, set } of NAME_KEYS) if (typeof of === "function") { assert.equal(await redis.exists(of(m.host)), 0, `${why} ${of(m.host)}`); if (set) assert.equal(await redis.sismember(set, m.host), 0, `${why} ${set}`); }
	for (const { of } of NAME_QUEUES) assert.deepEqual(await redis.keys(`bull:${of(m.host)}:*`), [], `${why} ${of(m.host)}`);
}
/** The machine itself: a worker's service, a proxy and a timer that are there or not, as their removals find them. */
const things = () => {
	const there = new Set(["worker", "proxy", "timer"]);
	const remove = (name) => async () => (there.delete(name) ? "done" : "nothing");
	return { there, removeWorker: remove("worker"), removeProxies: remove("proxy"), removeTimer: remove("timer") };
};

function retireOf(m, over = {}) {
	const begun = [];
	return { begun, op: makeRetire({ host: m.host, named: true, managed: true, manager: "systemd", dir: m.dir, fs, now: () => at, valkeyHere: async () => false, bound: () => boundInValkey(redis, m.host, { open }), failed: async () => 0, proxies: async () => ["docker"], timer: () => true, service: async () => null, receiverHere: async () => true, consoleHere: async () => false, detached: () => true, begin: () => begun.push(1), ...over }) };
}

test("retire: what is in line holds it until a person says where it goes; the journal is written before anything ends", { skip }, async () => {
	const m = await machine({ jobs: ["a", "b"] });
	const { op, begun } = retireOf(m);
	const none = await op.plan({ jobs: "none", deadlineMin: 30 });
	assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op: "retire", phase: "plan", ...none }), true, JSON.stringify(none));
	assert.deepEqual([none.reason, none.plan.bound[0].count], ["machine-bound", 2]);
	const plan = await op.plan({ jobs: "move", deadlineMin: 30 });
	assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op: "retire", phase: "plan", ...plan }), true, JSON.stringify(plan));
	await m.own.add("job", { kind: "github" }, { jobId: `${m.host}-c` });
	assert.equal((await op.apply({ jobs: "move", deadlineMin: 30 }, plan.digest, { by: "alice" })).reason, "plan-stale", "one more in line since");
	await (await m.own.getJob(`${m.host}-c`)).remove();
	const got = await op.apply({ jobs: "move", deadlineMin: 30 }, plan.digest, { by: "alice" });
	assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op: "retire", phase: "apply", ...got }), true, JSON.stringify(got));
	assert.deepEqual(readJournal(m.dir).journal, { v: 1, op: "retire", host: m.host, jobs: "move", until: at + 30 * 60_000, at, by: "alice" });
	assert.equal(begun.length, 1);
	assert.equal((await op.plan({ jobs: "move", deadlineMin: 30 })).reason, "machine-changing");
	const refusedLate = await machine();
	const begins = retireOf(refusedLate, { mark: async () => false });
	const planned = await begins.op.plan({ jobs: "none", deadlineMin: 30 });
	assert.equal((await begins.op.apply({ jobs: "none", deadlineMin: 30 }, planned.digest)).reason, "fleet-upgrading");
	assert.deepEqual([begins.begun, readJournal(refusedLate.dir).journal], [[], null], "an upgrade that began meanwhile keeps it");
	await refusedLate.own.close();
	assert.equal(goneRefusal({ live: false, upgrading: true, bound: [] }, "move"), "fleet-upgrading");
	const cases = [[{ upgrading: async () => true }, "fleet-upgrading"], [{ valkeyHere: async () => true }, "holds-valkey"], [{ valkeyHere: async () => null }, "valkey-unknown"], [{ named: false }, "not-named"], [{ managed: false }, "not-managed"], [{ detached: () => false }, "no-detached-run"], [{ service: async () => "foreign-service" }, "foreign-service"], [{ bound: async () => { throw new Error("no"); } }, "bound-unread"]];
	const other = await machine();
	for (const [over, reason] of cases) assert.equal((await retireOf(other, over).op.plan({ jobs: "none", deadlineMin: 30 })).reason, reason);
	await redis.hset(hostRetryKey(other.host), "f", "{}");
	assert.equal((await retireOf(other).op.plan({ jobs: "move", deadlineMin: 30 })).reason, "machine-bound", "a job that waits for this machine is not moved");
	await redis.del(hostRetryKey(other.host));
	await Promise.all([m.own.close(), other.own.close()]);
});

/** One drain with the ends a test gives it. */
function drainOf(m, over = {}) {
	const did = [];
	return { did, run: () => drainForRetire({ dir: m.dir, fs, openOwn: () => open(hostQueueName(m.host)), stopTaking: () => did.push("stop"), finished: async () => {}, bound: () => boundInValkey(redis, m.host, { open }), launch: async () => { did.push("launch"); return true; }, giveUp: () => did.push("give-up"), maxTries: 1, now: () => at, wait: () => new Promise(() => {}), ...over }) };
}

test("the worker takes nothing more, waits for what runs, and hands the rest on", { skip }, async () => {
	const m = await machine();
	writeJournal(m.dir, journalOf(m));
	const { did, run } = drainOf(m);
	assert.equal(await run(), "handed-on");
	assert.deepEqual(did, ["stop", "launch"]);
	assert.equal(await m.own.isPaused(), true);
	assert.equal(readJournal(m.dir).journal.drained, true);
	await m.own.close();
});

test("past the deadline, or with something bound to it since, the retirement is off, the reason kept, and nothing is ended", { skip }, async () => {
	const lost = async () => [{ what: "retrying", count: 1, names: [] }];
	const cases = [
		[{ finished: () => new Promise(() => {}), wait: async () => {} }, false, "deadline"], [{ finished: () => new Promise(() => {}), wait: async () => {} }, true, "deadline"],
		[{ bound: lost }, false, "machine-bound"], [{ bound: async () => { throw new Error("no"); } }, false, "bound-unread"],
		// A job came while it waited: the person said there was none, or it is one no other machine may run.
		[{ came: { kind: "github" }, jobs: "none" }, false, "machine-bound"], [{ came: { kind: "github", worker: "x" }, jobs: "move" }, false, "machine-bound"],
	];
	for (const [{ came, jobs = "move", ...over }, wasPaused, why] of cases) {
		const m = await machine();
		if (came) over.finished = async () => { await m.own.add("job", came, { jobId: `${m.host}-came` }); };
		if (wasPaused) await m.own.pause();
		writeJournal(m.dir, journalOf(m, { jobs }));
		const { did, run } = drainOf(m, over);
		assert.equal(await run(), "off", why);
		assert.deepEqual(did, ["stop", "give-up"]);
		const kept = await readRetired(redis, m.host);
		assert.deepEqual([kept.done, kept.off], [false, why]);
		assert.equal(await m.own.isPaused(), wasPaused, "a person's own pause stays");
		assert.equal(readJournal(m.dir).journal, null);
		await m.own.close();
	}
});

test("a worker that starts with the journal takes no job; one whose job was cut short calls it off", { skip }, async () => {
	const m = await machine({ jobs: ["a"] });
	const start = () => retireAtStart({ dir: m.dir, fs, host: m.host, openOwn: () => open(hostQueueName(m.host)) });
	assert.equal(await start(), "none");
	writeJournal(m.dir, journalOf(m, { paused: false }));
	await m.own.pause();
	assert.equal(await start(), "go-on");
	await m.own.resume();
	const { Worker } = await import("bullmq");
	const w = new Worker(m.own.name, null, { connection: parseConnection(url), autorun: false });
	const job = await w.getNextJob("token");
	assert.equal(job.id, `${m.host}-a`);
	await m.own.pause();
	assert.equal(await start(), "off", "its job is the queue's to end, which a paused queue never does");
	assert.equal(await m.own.isPaused(), false);
	assert.equal(readJournal(m.dir).journal, null);
	writeJournal(m.dir, journalOf(m, { drained: true }));
	assert.equal(await start(), "go-on", "what is drained goes on");
	await job.moveToCompleted("x", "token", false);
	await w.close();
	await m.own.close();
});

test("the rest, killed at any step: the same command goes on, every job is on the shared queue once, and nothing is left", { skip, timeout: 240_000 }, async () => {
	const ends = [];
	for (let kill = 0, over = false; !over; kill += 1) {
		const m = await machine({ jobs: ["a", "b"] });
		await m.own.close();
		writeJournal(m.dir, journalOf(m, { drained: true, paused: false }));
		const life = killedAfter(kill);
		const jobs = (got) => (Array.isArray(got) ? got.map((j) => life.watch(j, { only: ["remove"], later: true })) : got);
		const world = things();
		const deps = (alive) => ({
			again, dir: m.dir, now: () => at, fs: alive ? fs : life.watch(fs, { only: ["rmSync"] }), redis: alive ? redis : life.watch(redis, { only: WRITES, later: true }),
			open: (name) => (alive ? open(name) : life.watch(open(name), { only: ["getJobs", "add", "pause", "obliterate"], wrap: { getJobs: jobs }, later: true })),
			...world, ...(alive ? {} : Object.fromEntries(["removeWorker", "removeProxies", "removeTimer"].map((k) => [k, async () => { life.step(); const got = await world[k](); life.step(); return got; }]))),
		});
		let first;
		try { first = await finishRetire(deps(false)); } catch (error) { assert.equal(error.code, "KILLED", error.stack); first = { ok: false }; }
		over = !life.dead();
		if (over) assert.equal(first.ok, true);
		else {
			assert.equal(first.ok, false, `kill ${kill}`);
			// The one named command, until it says it is done.
			const then = await finishRetire(deps(true));
			assert.ok(then.ok || then.none, `kill ${kill}: ${JSON.stringify(then)}`);
			ends.push(kill);
		}
		assert.equal(existsSync(join(m.dir, MACHINE_JOURNAL_FILE)), false, `kill ${kill}`);
		assert.deepEqual([...world.there], [], `kill ${kill}`);
		await nothingLeft(m, `kill ${kill}`);
		const q = open(QUEUE);
		assert.deepEqual((await jobsOn(q)).waiting.map((j) => j.id).filter((id) => id.startsWith(`${m.host}-`)).sort(), [`${m.host}-a`, `${m.host}-b`], `kill ${kill}`);
		await q.close();
		assert.equal((await readRetired(redis, m.host)).done, true, `kill ${kill}`);
		await redis.del(hostRetiredKey(m.host));
	}
	assert.ok(ends.length > 25, `${ends.length} steps`);
});

test("the finish asked too early waits, and one step that cannot be done stops those that stand on it", { skip }, async () => {
	const m = await machine({ jobs: ["a"] });
	writeJournal(m.dir, journalOf(m));
	const world = things();
	assert.deepEqual(await finishRetire({ again, dir: m.dir, fs, redis, open, workerRuns: async () => true, ...world }), { ok: false, waits: true, steps: [] });
	assert.equal(world.there.size, 3);
	const failed = await finishRetire({ again, dir: m.dir, fs, redis, open, now: () => at, ...world, removeWorker: async () => "failed" });
	assert.deepEqual([failed.ok, failed.steps.at(-1)], [false, { step: "worker", state: "failed" }]);
	assert.equal(await redis.exists(hostKey(m.host)), 1, "nothing in Valkey goes while its worker may write there");
	assert.equal((await m.own.getJobCounts("waiting")).waiting, 1);
	assert.equal((await readRetired(redis, m.host)).done, false);
	await redis.del(hostRetiredKey(m.host));
	await m.own.close();
});

test("a job's duplicate window stays behind, so the shared queue's own never drops it; an id another job has there stops the move", { skip }, async () => {
	const m = await machine();
	const q = open(QUEUE);
	const id = `${m.host}-twice`, deduplication = { id: `${m.host}-window`, ttl: 60_000 };
	await q.add("job", {}, { jobId: `${m.host}-first`, deduplication });
	await m.own.add("job", { n: 2 }, { jobId: id, deduplication, attempts: 3 });
	assert.deepEqual((await moveJobs(redis, m.own, () => q)).moved, [id]);
	assert.deepEqual((await q.getJob(id)).data, { n: 2 });
	await m.own.add("job", { n: 3 }, { jobId: id, timestamp: 5 });
	await assert.rejects(moveJobs(redis, m.own, () => q), { code: "JOB_ID_TAKEN" });
	assert.deepEqual((await m.own.getJob(id)).data, { n: 3 }, "and it is still there");
	await Promise.all([q.close(), m.own.close()]);
});

test("a run a gone machine had begun is given up and said, and one whose lock still runs holds it", { skip }, async () => {
	const m = await machine({ jobs: ["a", "b"] });
	const { Worker } = await import("bullmq");
	const w = new Worker(m.own.name, null, { connection: parseConnection(url), autorun: false, lockDuration: 60_000 });
	const job = await w.getNextJob("token");
	await redis.del(hostKey(m.host));
	const go = () => retireGone({ again, redis, host: m.host, jobs: "move", by: "alice", open, now: () => at });
	assert.equal((await go()).reason, "machine-bound");
	await redis.del(jobLockKeyOf(m.own, job.id));
	const got = await go();
	assert.deepEqual([got.state, got.facts.cut], ["applied", [`${m.host}-a`]]);
	const q = open(QUEUE);
	assert.ok(await q.getJob(`${m.host}-b`));
	await nothingLeft(m);
	// A paid run is never started again by itself: the machine that takes it ends it as a run whose worker died.
	const ran = [], failed = [];
	const next = new Worker(shared, async (j) => { ran.push(j.id); }, { connection: parseConnection(url), maxStalledCount: 0 });
	next.on("failed", (j, err) => failed.push([j.id, err.message]));
	for (let i = 0; i < 200 && failed.length === 0; i += 1) await new Promise((r) => setTimeout(r, 25));
	await next.close();
	assert.deepEqual([failed, ran.includes(`${m.host}-a`)], [[[`${m.host}-a`, STALLED_FAILED_REASON]], false]);
	await redis.del(hostRetiredKey(m.host));
	await Promise.all([q.close(), w.close(), m.own.close()]);
});

test("a machine that went away: only while its row is gone, its jobs moved, nothing left; again is nothing more", { skip }, async () => {
	const m = await machine({ jobs: ["a"] });
	await m.own.close();
	assert.equal((await retireGone({ again, redis, host: m.host, jobs: "move", by: "alice", open })).reason, "machine-changing", "one that beats retires itself");
	await redis.del(hostKey(m.host));
	assert.equal((await retireGone({ again, redis, host: m.host, jobs: "none", by: "alice", open })).reason, "machine-bound");
	await redis.hset(hostRetryKey(m.host), "f", "{}");
	assert.equal((await retireGone({ again, redis, host: m.host, jobs: "move", by: "alice", open })).reason, "machine-bound");
	await redis.del(hostRetryKey(m.host));
	assert.equal((await retireGone({ again, redis, host: m.host, jobs: "move", by: "alice", open, now: () => at })).state, "applied");
	await nothingLeft(m);
	assert.equal((await readRetired(redis, m.host)).from, "console");
	assert.equal((await retireGone({ again, redis, host: m.host, jobs: "move", by: "alice", open, now: () => at })).state, "applied");
	await redis.del(hostRetiredKey(m.host));
});

test("a gone machine that comes back while it is retired keeps its queue, and no fleet upgrade begins beside it", { skip }, async () => {
	const m = await machine({ jobs: ["a"] });
	await redis.del(hostKey(m.host));
	const seen = [];
	const back = async () => { seen.push(await redis.get(hostChangingKey(m.host))); await redis.hset(hostKey(m.host), "beatAt", "9"); await m.own.add("job", { kind: "github", id: "new" }, { jobId: `${m.host}-new` }); };
	const got = await retireGone({ again: back, redis, host: m.host, jobs: "move", by: "alice", open, now: () => at });
	assert.deepEqual([got.state, got.reason, seen], ["partial", "machine-changing", ["retire"]]);
	assert.ok(await m.own.getJob(`${m.host}-new`), "its job is where it reads");
	assert.deepEqual([await redis.exists(hostKey(m.host)), await redis.exists(hostChangingKey(m.host))], [1, 0]);
	await m.own.obliterate({ force: true });
	await m.own.close();
	await redis.del(hostKey(m.host), hostRetiredKey(m.host));
	await redis.srem(HOST_SET, m.host);
});

test("the named command goes the whole way over the real Valkey, by the deployment's own .env", { skip }, async () => {
	const m = await machine({ jobs: ["a"] });
	writeJournal(m.dir, journalOf(m, { jobs: "move", drained: true }));
	const out = [], ran = [];
	const service = async () => ({ serviceUnitState: async () => ({ installed: ran.length === 0, running: ran.length === 0 }), runService: async (argv, deps) => { ran.push([argv[0], deps.keepValkey]); return 0; } });
	const none = (bin) => { throw Object.assign(new Error(bin), { code: "ENOENT" }); };
	const code = await runMachineFinish({ env: { VALKEY_URL: url.replace("127.0.0.1", "lab.invalid"), PI_WORKER_NAME: m.host }, dir: m.dir, home: m.dir, backends: ["local"], spawnFn: none, service, out: (t) => out.push(t) });
	assert.deepEqual([code, ran], [1, []], "a Valkey that is not reached: the worker's service stays");
	assert.equal(readJournal(m.dir).journal.op, "retire");
	const here = await runMachineFinish({ env: { VALKEY_URL: url, PI_WORKER_NAME: m.host }, dir: m.dir, home: m.dir, backends: ["local"], spawnFn: none, service, out: (t) => out.push(t) });
	assert.deepEqual([here, ran, out.at(-1)], [1, [], "This machine holds Valkey, so it is not retired.\n"], "it was reached and asked: the connection stood before the first word");
	await m.own.close();
});
