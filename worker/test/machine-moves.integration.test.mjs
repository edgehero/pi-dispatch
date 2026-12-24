import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as fs from "node:fs";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { STALLED_FAILED_REASON, jobLockKeyOf } from "../src/bullmq-internals.mjs";
import { removeQueuedJob } from "../src/cancel-state.mjs";
import { HOST_SET, hostKey } from "../src/host-registry.mjs";
import { onlyThere } from "../src/job-placement.mjs";
import { CLAIM_KEYS, claimOn, moveClaims } from "../src/machine-claims.mjs";
import { hostRetiredKey, writeJournal } from "../src/machine-journal.mjs";
import { automationsOn, boundInValkey, clearNameKeys, giveJobsAway, jobsOn, removeQueues } from "../src/machine-names.mjs";
import { finishRenameOnce } from "../src/machine-rename.mjs";
import { finishRetire, goneFacts, retireGone } from "../src/machine-retire.mjs";
import { QUEUE, hostQueueName, makeQueue } from "../src/queue.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (DES-MACHINE-LEAVES-NOTHING-UNREAD): which jobs of a machine may go to another, and that each goes to one that can
// run it, once, with every claim that names its queue. Over a real Valkey and real queues.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the machine move tests require VALKEY_TEST_URL");
const opts = { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 60_000 };
const redis = url ? makeRedisClient(url) : null;
const shared = `moves-shared-${process.pid}`;
const made = new Set([shared]), names = new Set();
const open = (name) => { const real = name === QUEUE ? shared : name; made.add(real); return makeQueue(parseConnection(url), { name: real }); };
let n = 0;
after(async () => {
	if (!redis) return;
	for (const name of made) { const q = open(name); await q.obliterate({ force: true }).catch(() => {}); await q.close(); }
	for (const name of names) { await clearNameKeys(redis, name); await redis.del(hostRetiredKey(name)); }
	redis.disconnect();
});
const nameOf = () => { const name = `moves-t${process.pid}x${++n}`; names.add(name); return name; };
/** A machine that beats, with what it says it can run. */
async function beats(caps) {
	const name = nameOf();
	const now = Date.now();
	await redis.hset(hostKey(name), "name", name, "caps", ["b:local", ...caps].join(","), "routes", "true", "lastSeen", String(now), "at", String(now), "heartbeatAt", String(now));
	await redis.sadd(HOST_SET, name);
	return name;
}
const ids = async (name) => { const q = open(name); try { return (await jobsOn(q)).waiting.map((j) => j.id).sort(); } finally { await q.close(); } };

test("which job may run on one machine alone", () => {
	const row = (name, caps) => ({ name, caps: ["b:local", ...caps].join(","), staleMs: 1_000 });
	const others = [row("m2", []), row("m3", ["l:gpu", "s:prod"])];
	const alone = (data, id = "gh-1", rest = others) => onlyThere({ id, data }, rest);
	assert.equal(alone({ kind: "github" }), false);
	assert.equal(alone({ kind: "github" }, "gh-1", []), false, "it has no need, so whoever comes may take it");
	assert.equal(alone({ kind: "github", requires: ["gpu"] }), false, "another has the label");
	assert.equal(alone({ kind: "github", requires: ["gpu"] }, "gh-1", others.slice(0, 1)), true);
	assert.equal(alone({ kind: "github", requires: ["gpu"] }, "gh-1", []), true);
	assert.equal(alone({ kind: "github", backend: "podman" }), true, "no other has the venue");
	assert.equal(alone({ kind: "github", waitFor: [{ profile: "ci" }] }), true);
	for (const data of [{ kind: "local" }, {}, { kind: "github", worker: "m1" }, { kind: "github", localEvent: "e" }, { kind: "github", recovery: 1 }, { kind: "github", parkedReply: true }, { kind: "github", fork: {} }]) assert.equal(alone(data), true, JSON.stringify(data));
	assert.equal(alone({ kind: "github" }, "repeat:nightly:1"), true, "a run of its own schedule");
});

test("the automations that name a machine: switched on, each by its own id", () => {
	assert.deepEqual(automationsOn([{ on: { id: "nightly" }, run: { worker: "a" } }, { on: {}, run: { worker: "a" } }, { on: { id: "off" }, off: true, run: { worker: "a" } }, { on: { id: "b" }, run: { worker: "b" } }, { on: { id: "any" }, run: {} }], "a"), ["nightly", "automation-2"]);
});

test("a machine that leaves: each job goes to a machine that can run it, and one only it may run holds it", opts, async () => {
	const host = await beats(["l:only-here"]);
	const label = `gpu${process.pid}`;
	const gpu = await beats([`l:${label}`]);
	await beats([]);
	const own = open(hostQueueName(host));
	await own.add("job", { kind: "github" }, { jobId: `${host}-any` });
	await own.add("job", { kind: "github", requires: [label] }, { jobId: `${host}-gpu` });
	await own.add("job", { kind: "github", worker: host }, { jobId: `${host}-named` });
	await own.add("job", { kind: "local", id: 1 }, { jobId: `${host}-local` });
	const rows = await boundInValkey(redis, host, { open });
	assert.deepEqual(rows.map((r) => [r.what, r.names.sort()]), [["queued", [`${host}-any`, `${host}-gpu`]], ["pinned", [`${host}-local`, `${host}-named`]]]);
	const got = await giveJobsAway(redis, host, { open });
	assert.deepEqual([got.moved.sort(), got.stayed.sort()], [[`${host}-any`, `${host}-gpu`], [`${host}-local`, `${host}-named`]]);
	assert.deepEqual([await ids(QUEUE), await ids(hostQueueName(gpu)), await ids(hostQueueName(host))], [[`${host}-any`], [`${host}-gpu`], [`${host}-local`, `${host}-named`]]);
	assert.equal((await removeQueues(host, { open })).ok, false, "its queue stays while a job is in it");
	await own.close();
});

test("a move cut short goes on to the same queue, whatever the fleet is by then", opts, async () => {
	const label = `cut${process.pid}`;
	const host = nameOf(), one = await beats([`l:${label}`]);
	const own = open(hostQueueName(host));
	await own.add("job", { kind: "github", requires: [label] }, { jobId: `${host}-a` });
	const stop = (name) => { const q = open(name); if (name !== hostQueueName(host)) return q; const list = q.getJobs.bind(q); q.getJobs = async (...a) => (await list(...a)).map((j) => { if (j) j.remove = async () => { throw new Error("killed"); }; return j; }); return q; };
	await assert.rejects(giveJobsAway(redis, host, { open: stop }), /killed/);
	await redis.del(hostKey(one));
	await redis.srem(HOST_SET, one);
	const two = await beats([`l:${label}`]);
	await giveJobsAway(redis, host, { open });
	assert.deepEqual([await ids(hostQueueName(one)), await ids(hostQueueName(two)), await ids(hostQueueName(host))], [[`${host}-a`], [], []], "on one queue, once");
	await own.close();
});

test("a run of its schedule that is due holds it; the next one does not, and on a machine that is gone neither does", opts, async () => {
	const host = nameOf();
	const own = open(hostQueueName(host));
	await own.upsertJobScheduler("nightly", { pattern: "0 0 1 1 *" }, { name: "job", data: { kind: "local" } });
	const [next] = await own.getJobs(["delayed"]);
	assert.deepEqual((await jobsOn(own)).waiting, [], "whoever has the schedule makes it again");
	const later = Number(next.id.split(":").at(-1)) + 1;
	assert.deepEqual((await jobsOn(own, { now: later })).waiting.map((j) => j.id), [next.id], "its time has come and no slot was free");
	assert.deepEqual((await jobsOn(own, { now: later, gone: true })).waiting, []);
	// One in line: BullMQ removes none of a schedule that stands, so on a gone machine the schedule goes with the cancel.
	await next.promote();
	assert.deepEqual((await goneFacts(redis, host, { open })).bound.map((r) => [r.what, r.names]), [["pinned", [next.id]]]);
	assert.equal((await retireGone({ redis, host, jobs: "move", by: "alice", open })).reason, "machine-bound");
	await redis.hset(hostKey(host), "name", host);
	const cancel = async () => removeQueuedJob({ redis, queue: own, job: await own.getJob(next.id), jobId: next.id, touchStore: null });
	assert.equal((await cancel()).ok, undefined, "a machine that is there has the schedule's say");
	await redis.del(hostKey(host));
	assert.equal((await cancel()).ok, true);
	assert.equal((await retireGone({ redis, host, jobs: "move", by: "alice", open })).state, "applied");
	assert.deepEqual(await redis.keys(`bull:${hostQueueName(host)}:*`), []);
	await own.close();
});

test("a rename that was killed with a job running ends by itself: that run is ended, never started again", opts, async () => {
	const { Worker } = await import("bullmq");
	const from = nameOf(), to = nameOf(), dir = tempDir("machine-moves-");
	const own = open(hostQueueName(from));
	await own.add("job", { kind: "local", worker: from, recover: { of: "x" } }, { jobId: `${from}-ran`, attempts: 3 });
	const w = new Worker(own.name, null, { connection: parseConnection(url), autorun: false, lockDuration: 60_000 });
	await w.getNextJob("token");
	await own.add("job", { kind: "local", worker: from }, { jobId: `${from}-waits` });
	writeJournal(dir, { v: 1, op: "rename", from, to, tried: false, at: Date.now(), by: "alice" }, { fs });
	const finish = (over = {}) => finishRenameOnce({ dir, redis, open, fs, ...over });
	assert.equal(await finish(), false, "somebody may still hold it: its lock runs");
	await redis.del(jobLockKeyOf(own, `${from}-ran`));
	assert.equal(await finish({ dropClaims: async () => false }), false, "Docker did not answer: tried again");
	assert.equal(await finish(), true);
	assert.deepEqual(await redis.keys(`bull:${own.name}:*`), []);
	const ran = [], failed = [];
	const next = new Worker(hostQueueName(to), async (j) => { ran.push([j.id, j.data.worker]); }, { connection: parseConnection(url), maxStalledCount: 0 });
	next.on("failed", (j, err) => failed.push([j.id, err.message]));
	for (let i = 0; i < 400 && (failed.length === 0 || ran.length === 0); i += 1) await new Promise((r) => setTimeout(r, 25));
	await Promise.all([next.close(), w.close(), own.close()]);
	assert.deepEqual([failed, ran], [[[`${from}-ran`, STALLED_FAILED_REASON]], [[`${from}-waits`, to]]]);
});

test("a job that came once the worker was gone: moved where it may, and one only it could run is named until it is cancelled", opts, async () => {
	const host = nameOf(), dir = tempDir("machine-moves-");
	const own = open(hostQueueName(host));
	await own.add("job", { kind: "github" }, { jobId: `${host}-any` });
	await own.add("job", { kind: "local" }, { jobId: `${host}-here` });
	writeJournal(dir, { v: 1, op: "retire", host, jobs: "none", drained: true, until: Date.now(), at: Date.now(), by: "alice" }, { fs });
	const nothing = async () => "nothing";
	const finish = () => finishRetire({ dir, fs, redis, open, removeWorker: nothing, removeProxies: nothing, removeTimer: nothing });
	const got = await finish();
	assert.deepEqual([got.ok, got.stuck, (await ids(QUEUE)).includes(`${host}-any`)], [false, [`${host}-here`], true]);
	assert.equal((await removeQueuedJob({ redis, queue: own, job: await own.getJob(`${host}-here`), jobId: `${host}-here`, touchStore: null })).ok, true);
	assert.equal((await finish()).ok, true, "no state that no command gets out of");
	await own.close();
});

test("one that came while the worker was there calls it off, and the queue is as it was", opts, async () => {
	const host = nameOf(), dir = tempDir("machine-moves-");
	const own = open(hostQueueName(host));
	await own.pause();
	await own.add("job", { kind: "github" }, { jobId: `${host}-late` });
	writeJournal(dir, { v: 1, op: "retire", host, jobs: "none", paused: false, drained: true, until: Date.now(), at: Date.now(), by: "alice" }, { fs });
	const never = async () => { throw new Error("nothing is removed"); };
	const got = await finishRetire({ dir, fs, redis, open, workerRuns: async () => true, removeWorker: never, removeProxies: never, removeTimer: never });
	assert.deepEqual([got.off.map((r) => [r.what, r.count]), await own.isPaused(), fs.readdirSync(dir).includes(".pi-dispatch-machine.json")], [[["queued", 1]], false, false]);
	await own.close();
});

test("a claim that names a queue names the one its job is on now, and only that changes", () => {
	const from = "pi-jobs@old", to = (list) => (list.includes("d1") ? "pi-jobs@gpu" : "pi-jobs");
	const at = (text, hint) => claimOn(text, from, to, hint);
	assert.equal(at(JSON.stringify({ d: "d1", q: 1, queue: from }), "x"), JSON.stringify({ d: "d1", q: 1, queue: "pi-jobs@gpu" }));
	assert.equal(at(from, "gh-2"), "pi-jobs");
	assert.equal(at(`17 ${from} d1`, "x"), "17 pi-jobs@gpu d1");
	assert.equal(at(JSON.stringify({ gen: 4, sent: [{ jobId: "d1", queue: from }, { jobId: "z", queue: "pi-jobs@other" }] })), JSON.stringify({ gen: 5, sent: [{ jobId: "d1", queue: "pi-jobs@gpu" }, { jobId: "z", queue: "pi-jobs@other" }] }), "its writers read it again");
	for (const text of ["pi-jobs@older", JSON.stringify({ queue: "pi-jobs@older" }), "{ not json pi-jobs@old", JSON.stringify({ title: `about ${from}` }), "", null]) assert.equal(at(text, "x"), text);
});

test("every kind of claim is moved in Valkey, its expiry kept, and one that changed meanwhile is read again", opts, async () => {
	const from = hostQueueName(nameOf()), mark = `mv${process.pid}`;
	const hashes = ["a start of the roadmap's drive", "an item's dated jobs"];
	const keys = Object.entries(CLAIM_KEYS).filter(([, match]) => match.includes("*")).map(([what, match]) => [match.replace("*", mark), hashes.includes(what)]);
	assert.equal(keys.length, 5, "a new kind of claim is tried here too");
	for (const [key, hash] of keys) { if (hash) await redis.hset(key, "f", JSON.stringify({ queue: from })); else await redis.set(key, from, "EX", 500); }
	const [, [racy]] = keys;
	const real = redis.eval.bind(redis);
	let raced = false;
	const client = new Proxy(redis, { get: (t, k) => (k !== "eval" ? (typeof t[k] === "function" ? t[k].bind(t) : t[k]) : async (...a) => { if (a[2] === racy && !raced) { raced = true; await redis.set(racy, JSON.stringify({ more: 1, queue: from }), "EX", 500); } return real(...a); }) });
	try {
		assert.equal(await moveClaims(client, from, () => QUEUE), 5);
		assert.equal(await redis.get(racy), JSON.stringify({ more: 1, queue: QUEUE }));
		for (const [key, hash] of keys) { assert.ok((hash ? await redis.hget(key, "f") : await redis.get(key)).includes(QUEUE), key); if (!hash) assert.ok(await redis.ttl(key) > 400, `${key} still ends`); }
		assert.equal(await moveClaims(redis, from, () => QUEUE), 0, "again is nothing more");
	} finally { await redis.del(...keys.map(([key]) => key)); }
});

