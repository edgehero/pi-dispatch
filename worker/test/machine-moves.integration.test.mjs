import assert from "node:assert/strict";
import { after, test } from "node:test";
import * as fs from "node:fs";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { STALLED_FAILED_REASON, jobLockKeyOf } from "../src/bullmq-internals.mjs";
import { removeQueuedJob } from "../src/cancel-state.mjs";
import { HOST_SET, hostKey } from "../src/host-registry.mjs";
import { onlyThere } from "../src/job-placement.mjs";
import { KNOWLEDGE_LOOKS_KEY, lookField } from "../src/knowledge-looks.mjs";
import { CLAIM_KEYS, claimOn, moveClaims } from "../src/machine-claims.mjs";
import { hostRetiredKey, writeJournal } from "../src/machine-journal.mjs";
import { automationsOn, boundInValkey, clearNameKeys, giveJobsAway, jobsOn, moveJobs, removeQueues } from "../src/machine-names.mjs";
import { finishRenameOnce } from "../src/machine-rename.mjs";
import { finishRetire, goneFacts, retireGone } from "../src/machine-retire.mjs";
import { makeEnqueueContinuation } from "../src/question-enqueue.mjs";
import { makeQuestionPauseStore, pausedRunKey } from "../src/question-pause-store.mjs";
import { makeQuestionStore, openQuestions } from "../src/question-record.mjs";
import { QUEUE, hostQueueName, makeQueue } from "../src/queue.mjs";
import { closeAfter } from "./helpers/close-after.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (DES-MACHINE-LEAVES-NOTHING-UNREAD): which jobs of a machine may go to another, and that each goes to one that can
// run it, once, with every claim that names its queue. Over a real Valkey and real queues.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the machine move tests require VALKEY_TEST_URL");
const opts = { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 60_000 };
const redis = url ? makeRedisClient(url) : null;
const left = closeAfter();
const shared = `moves-shared-${process.pid}`;
const made = new Set([shared]), names = new Set();
const open = (name) => { const real = name === QUEUE ? shared : name; made.add(real); return left.keep(makeQueue(parseConnection(url), { name: real })); };
let n = 0;
/** The wait for who read a machine's row before it went: nobody has here. */
const again = async () => {};
after(async () => {
	if (!redis) return;
	await left.closeAll();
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
	assert.equal((await removeQueues(redis, host, { open })).ok, false, "its queue stays while a job is in it");
	await own.close();
});

test("a job that waited paused when its machine died takes that word along, and one that did not go leaves none behind", opts, async () => {
	const pauses = makeQuestionPauseStore({ redis });
	const host = await beats(["l:only-here"]);
	await beats([]);
	const own = open(hostQueueName(host)), line = open(QUEUE);
	const lost = async (id, data) => {
		await own.add("job", { kind: "github", ...data }, { jobId: id });
		await redis.lrem(`bull:${own.name}:wait`, 1, id);
		await redis.lpush(`bull:${own.name}:active`, id);
		await pauses.mark(own.name, id, { question: { id: "a".repeat(64), generation: 1 }, startedAt: "then" });
	};
	const [goes, taken] = [`${host}-goes`, `${host}-taken`];
	await lost(goes, {});
	await lost(taken, {});
	// Issue #1612: two jobs with one id made in one millisecond are one and the same to a move, so this one says its own time.
	await line.add("job", { kind: "github" }, { jobId: taken, timestamp: Date.now() + 1 });
	const got = await giveJobsAway(redis, host, { open });
	assert.deepEqual([got.moved, got.stayed], [[goes], [taken]]);
	assert.equal((await pauses.marked(line.name, goes))?.startedAt, "then", "it ends on its question there");
	assert.ok(await redis.pttl(pausedRunKey(line.name, goes)) > 0, "and the word ends by itself");
	assert.equal(await pauses.marked(line.name, taken), null, "the one in line there never waited");
	for (const id of [goes, taken]) await redis.del(pausedRunKey(line.name, id), pausedRunKey(own.name, id));
	await Promise.all([own.close(), line.close()]);
});

/** A queue of a machine that is gone, the queue its jobs go to, and what says that `id` waited paused on the first. */
function pausedOn(host) {
	const own = open(hostQueueName(host)), line = open(QUEUE), pauses = makeQuestionPauseStore({ redis });
	return {
		own, line,
		word: (queue, id) => pauses.marked(queue.name, id).then((mark) => mark?.startedAt ?? null),
		waited: (id) => pauses.mark(own.name, id, { question: { id: "b".repeat(64), generation: 1 }, startedAt: "then" }),
		/** Its worker is gone, and nothing found it yet. */
		cutShort: async (id) => { await redis.lrem(`bull:${own.name}:wait`, 1, id); await redis.lpush(`bull:${own.name}:active`, id); },
		done: async (...ids) => { for (const id of ids) await redis.del(pausedRunKey(own.name, id), pausedRunKey(line.name, id)); await Promise.all([own.close(), line.close()]); },
	};
}

test("a job that waited paused and that the stall check had put back in line takes that word along", opts, async () => {
	const host = nameOf(), id = `${host}-stalled`;
	const { own, line, word, waited, done } = pausedOn(host);
	await own.pause();
	await own.add("job", { kind: "github" }, { jobId: id });
	await redis.hset(`bull:${own.name}:${id}`, "defa", STALLED_FAILED_REASON);
	await waited(id);
	assert.deepEqual((await jobsOn(own)).active, [], "no active one any more");
	assert.deepEqual((await moveJobs(redis, own, () => line)).moved, [id]);
	assert.deepEqual([await word(line, id), await word(own, id)], ["then", null]);
	assert.ok(await redis.pttl(pausedRunKey(line.name, id)) > 0, "it still ends by itself");
	await done(id);
});

test("a move cut short before its step leaves the word that a job waited paused on no other job that comes in line there", opts, async () => {
	const host = nameOf(), id = `${host}-again`;
	const { own, line, word, waited, cutShort, done } = pausedOn(host);
	await own.add("job", { kind: "github" }, { jobId: id });
	await cutShort(id);
	await waited(id);
	const dies = new Proxy(redis, { get: (t, k) => (k === "eval" ? async (script, ...a) => { if (/machine-move/.test(script)) throw new Error("killed"); return t.eval(script, ...a); } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
	await assert.rejects(moveJobs(dies, own, () => line), /killed/);
	await line.add("job", { kind: "github" }, { jobId: id, timestamp: Date.now() + 1 });
	assert.deepEqual((await moveJobs(redis, own, () => line)).taken, [id]);
	assert.deepEqual([await word(line, id), await word(own, id)], [null, "then"], "it stays with the job it is about");
	await done(id);
});

test("a schedule's run that is on the other queue already does not get the word of the one that is dropped", opts, async () => {
	const host = nameOf(), id = `repeat:${host}:1700000000000`;
	const { own, line, word, waited, cutShort, done } = pausedOn(host);
	// As BullMQ's schedule makes one: `add` takes no id of this shape.
	for (const [queue, at] of [[own, "2"], [line, "1"]]) await redis.hset(`bull:${queue.name}:${id}`, "name", "job", "data", "{}", "opts", "{}", "timestamp", at);
	await redis.lpush(`bull:${line.name}:wait`, id);
	await cutShort(id);
	await waited(id);
	assert.deepEqual((await moveJobs(redis, own, () => line)).moved, [id]);
	assert.equal(await redis.exists(`bull:${own.name}:${id}`), 0, "the same run is one run");
	assert.deepEqual([await word(line, id), await word(own, id)], [null, null], "the one there never waited, and nothing is left of the other");
	await done(id);
});

test("a move cut short, its job run and past its retention by then, runs it once, and its claims still follow", opts, async () => {
	const { Worker } = await import("bullmq");
	const label = `cut${process.pid}`;
	const host = nameOf(), one = await beats([`l:${label}`]);
	await beats([]);
	const own = open(hostQueueName(host));
	const id = `${host}-a`, claim = CLAIM_KEYS["a review's job"].replace("*", id);
	await own.add("job", { kind: "github", requires: [label] }, { jobId: id, attempts: 3, priority: 2, removeOnComplete: true });
	await redis.set(claim, own.name, "EX", 500);
	const dies = new Proxy(redis, { get: (t, k) => (k === "eval" ? async (...a) => { const got = await t.eval(...a); if (/machine-move/.test(a[0])) throw new Error("killed"); return got; } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
	await assert.rejects(giveJobsAway(dies, host, { open }), /killed/);
	assert.deepEqual([await ids(hostQueueName(one)), await ids(own.name)], [[id], []], "never on two queues");
	const there = open(hostQueueName(one));
	const kept = await there.getJob(id);
	assert.deepEqual([kept.opts.attempts, kept.opts.priority], [3, 2]);
	let runs = 0;
	const w = left.keep(new Worker(there.name, async () => { runs += 1; }, { connection: parseConnection(url) }));
	for (let i = 0; i < 200 && (runs === 0 || await there.getJob(id)); i += 1) await new Promise((r) => setTimeout(r, 25));
	assert.equal(await there.getJob(id), undefined, "past its retention");
	await giveJobsAway(redis, host, { open });
	await new Promise((r) => setTimeout(r, 300));
	assert.deepEqual([runs, await redis.get(claim)], [1, there.name]);
	await redis.del(claim);
	await Promise.all([w.close(), there.close(), own.close()]);
});

test("a job a sender puts there in between: before the queue goes it is moved, after it the second look finds it", opts, async () => {
	for (const when of ["before", "after"]) {
		const host = nameOf(), late = open(hostQueueName(host)), id = `${host}-late`;
		await redis.hset(hostKey(host), "name", host);
		let sent = 0;
		const send = async () => { sent += 1; await late.add("job", { kind: "github" }, { jobId: id }); };
		const slow = new Proxy(redis, { get: (t, k) => (k === "eval" ? async (...a) => { if (when === "before" && sent === 0 && /machine-queue-remove/.test(a[0])) await send(); return t.eval(...a); } : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
		const wait = async () => { assert.equal(await redis.exists(hostKey(host)), 0, "nobody who looks now finds the machine"); if (when === "after" && sent === 0) await send(); };
		assert.equal((await retireGone({ redis: slow, host, jobs: "move", by: "alice", open, again: wait })).reason, "machine-changing", "one that beats retires itself");
		await redis.del(hostKey(host));
		assert.equal((await retireGone({ redis: slow, host, jobs: "move", by: "alice", open, again: wait })).state, "applied");
		assert.deepEqual([sent, (await ids(QUEUE)).filter((x) => x === id), await redis.keys(`bull:${late.name}:*`)], [1, [id], []], when);
		await late.close();
	}
});

test("a rename takes along what is known of deliveries that are over, a failed job, and a pause a person made, not one of its own", opts, async () => {
	const { Worker } = await import("bullmq");
	for (const paused of [true, false]) {
		const from = nameOf(), to = nameOf(), dir = tempDir("machine-moves-");
		const own = open(hostQueueName(from)), now = open(hostQueueName(to));
		const w = left.keep(new Worker(own.name, async (j) => { if (j.data.bad) throw new Error("no"); }, { connection: parseConnection(url) }));
		await own.add("job", { kind: "github" }, { jobId: "gh-1", removeOnComplete: { age: 1_000 }, deduplication: { id: "issue-1", ttl: 60_000 } });
		await own.add("job", { kind: "github", bad: true }, { jobId: "gh-2" });
		for (let i = 0; i < 200 && (await own.getJobCounts("completed", "failed")).failed + (await own.getJobCounts("completed")).completed < 2; i += 1) await new Promise((r) => setTimeout(r, 25));
		await w.close();
		const ended = (await own.getJob("gh-1")).finishedOn;
		if (paused) await own.pause();
		writeJournal(dir, { v: 1, op: "rename", from, to, tried: false, at: Date.now(), by: "alice" }, { fs });
		const cut = (name) => { const q = open(name); if (name === own.name) q.getJobSchedulers = async () => { throw new Error("cut"); }; return q; };
		await assert.rejects(finishRenameOnce({ again, dir, redis, open: cut, fs }), /cut/);
		if (paused) await now.resume(); // the person changes their mind meanwhile
		assert.equal(await finishRenameOnce({ again, dir, redis, open, fs }), true);
		await now.add("job", { kind: "github" }, { jobId: "gh-1" });
		await now.add("job", { kind: "github" }, { jobId: "other", deduplication: { id: "issue-1", ttl: 60_000 } });
		assert.deepEqual([await now.getJobCounts("waiting", "completed", "failed"), (await now.getJob("gh-1")).finishedOn, await now.isPaused()], [{ waiting: 0, paused: 0, completed: 1, failed: 1 }, ended, false]);
		await Promise.all([own.close(), now.close()]);
	}
});

test("a question goes along: its answer lands on a queue somebody reads", opts, async () => {
	const store = makeQuestionStore({ redis });
	const item = (number) => ({ kind: "github", repo: `acme/ops${process.pid}`, target: { type: "issue", number } });
	const ask = async (host, number, over = {}) => { const got = await store.publish({ ...item(number), flow: "triage", key: "k", cue: "input", options: "free-text", mode: "fresh", runId: `run-${host}`, at: Date.now(), text: "Which?", continueJob: { ...item(number), flow: "triage", awaitInput: true, trigger: { deliveryId: "d" } }, queue: hostQueueName(host), ...over }); assert.equal(got.ok, true, JSON.stringify(got)); return got.record; };
	const opened = [];
	const queueNamed = (name) => { opened.push(open(name ?? QUEUE)); return opened.at(-1); };
	const answer = async (id) => { const got = await store.readMany([id]); const record = got.records.get(id); await makeEnqueueContinuation({ queueNamed })(record, { ...item(record.target.number), flow: "triage", trigger: { deliveryId: `ans-${id}` } }); return record; };
	const from = nameOf(), to = nameOf(), dir = tempDir("machine-moves-");
	const fresh = await ask(from, 1), kept = await ask(from, 2, { mode: "resume", sessionKey: "s-1", host: from });
	const rows = await boundInValkey(redis, from, { open, questions: () => openQuestions(store) });
	assert.deepEqual(rows.map((r) => [r.what, r.count]), [["question", 2]], "both hold the machine");
	writeJournal(dir, { v: 1, op: "rename", from, to, tried: false, at: Date.now(), by: "alice" }, { fs });
	assert.equal(await finishRenameOnce({ again, dir, redis, open, fs }), true);
	assert.equal((await store.readMany([kept.id])).records.get(kept.id).host, to, "its conversation is on the machine that has the new name");
	assert.equal((await answer(fresh.id)).queue, hostQueueName(to));
	assert.equal((await ids(hostQueueName(to))).length, 1);
	const q = open(hostQueueName(to));
	await (await q.getJob((await ids(q.name))[0])).remove();
	// And one that came after a retirement's last look.
	writeJournal(dir, { v: 1, op: "retire", host: to, jobs: "none", drained: true, until: Date.now(), at: Date.now(), by: "alice" }, { fs });
	const nothing = async () => "nothing";
	const before = (await ids(QUEUE)).length;
	assert.equal((await finishRetire({ again, dir, fs, redis, open, removeWorker: nothing, removeProxies: nothing, removeTimer: nothing })).ok, true);
	await answer(fresh.id);
	assert.equal((await ids(QUEUE)).length, before + 1);
	const mine = [fresh.id, kept.id];
	for (const id of mine) for (const set of ["open", "due", "check"]) await redis.zrem(`run:question:${set}`, id);
	await redis.del(...mine.map((id) => `run:question:q:${id}`));
	await Promise.all([q, ...opened].map((one) => one.close()));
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
	assert.equal((await retireGone({ again, redis, host, jobs: "move", by: "alice", open })).reason, "machine-bound");
	await redis.hset(hostKey(host), "name", host);
	const cancel = async () => removeQueuedJob({ redis, queue: own, job: await own.getJob(next.id), jobId: next.id, touchStore: null });
	assert.equal((await cancel()).ok, undefined, "a machine that is there has the schedule's say");
	await redis.del(hostKey(host));
	assert.equal((await cancel()).ok, true);
	assert.equal((await retireGone({ again, redis, host, jobs: "move", by: "alice", open })).state, "applied");
	assert.deepEqual(await redis.keys(`bull:${hostQueueName(host)}:*`), []);
	await own.close();
});

test("a rename that was killed with a job running ends by itself: that run is ended, never started again", opts, async () => {
	const { Worker } = await import("bullmq");
	const from = nameOf(), to = nameOf(), dir = tempDir("machine-moves-");
	const own = open(hostQueueName(from));
	await own.add("job", { kind: "local", worker: from, recover: { of: "x" } }, { jobId: `${from}-ran`, attempts: 3 });
	const w = left.keep(new Worker(own.name, null, { connection: parseConnection(url), autorun: false, lockDuration: 60_000 }));
	await w.getNextJob("token");
	await own.add("job", { kind: "local", worker: from }, { jobId: `${from}-waits` });
	writeJournal(dir, { v: 1, op: "rename", from, to, tried: false, at: Date.now(), by: "alice" }, { fs });
	const finish = (over = {}) => finishRenameOnce({ again, dir, redis, open, fs, ...over });
	assert.equal(await finish(), false, "somebody may still hold it: its lock runs");
	await redis.del(jobLockKeyOf(own, `${from}-ran`));
	assert.equal(await finish({ dropClaims: async () => false }), false, "Docker did not answer: tried again");
	assert.equal(await finish(), true);
	assert.deepEqual(await redis.keys(`bull:${own.name}:*`), []);
	const ran = [], failed = [];
	const next = left.keep(new Worker(hostQueueName(to), async (j) => { ran.push([j.id, j.data.worker]); }, { connection: parseConnection(url), maxStalledCount: 0 }));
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
	const finish = () => finishRetire({ again, dir, fs, redis, open, removeWorker: nothing, removeProxies: nothing, removeTimer: nothing });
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
	const got = await finishRetire({ again, dir, fs, redis, open, workerRuns: async () => true, removeWorker: never, removeProxies: never, removeTimer: never });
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
	const host = nameOf(), from = hostQueueName(host), mark = `mv${process.pid}`;
	const hashes = ["a start of the roadmap's drive", "an item's dated jobs"];
	const keys = Object.entries(CLAIM_KEYS).filter(([, match]) => match.includes("*")).map(([what, match]) => [match.replace("*", mark), hashes.includes(what)]);
	assert.equal(keys.length, 6, "a new kind of claim is tried here too");
	for (const [key, hash] of keys) { if (hash) await redis.hset(key, "f", JSON.stringify({ queue: from })); else await redis.set(key, from, "EX", 500); }
	const [, [racy]] = keys;
	const real = redis.eval.bind(redis);
	let raced = false;
	const client = new Proxy(redis, { get: (t, k) => (k !== "eval" ? (typeof t[k] === "function" ? t[k].bind(t) : t[k]) : async (...a) => { if (a[2] === racy && !raced) { raced = true; await redis.set(racy, JSON.stringify({ more: 1, queue: from }), "EX", 500); } return real(...a); }) });
	try {
		assert.equal(await moveClaims(client, host, () => QUEUE), 6);
		assert.equal(await redis.get(racy), JSON.stringify({ more: 1, queue: QUEUE }));
		for (const [key, hash] of keys) { assert.ok((hash ? await redis.hget(key, "f") : await redis.get(key)).includes(QUEUE), key); if (!hash) assert.ok(await redis.ttl(key) > 400, `${key} still ends`); }
		assert.equal(await moveClaims(redis, host, () => QUEUE), 0, "again is nothing more");
	} finally { await redis.del(...keys.map(([key]) => key)); }
});

test("a machine's looks at what a project knows are its new name's after a rename, and a retired one's stay (#1317)", opts, async () => {
	const [old, to, gone] = [nameOf(), nameOf(), nameOf()];
	const source = (n) => `${process.pid.toString(16).padStart(8, "0")}${String(n).padStart(24, "0")}`;
	const row = (host, sha, at) => JSON.stringify({ v: 1, host, at, triedAt: at, sha: sha.repeat(40), commit: "c".repeat(40), why: null, ask: null });
	const fields = [[source(1), old], [source(2), old], [source(2), to], [source(3), gone], [source(1), to]].map(([s, h]) => lookField(s, h));
	try {
		await redis.hset(KNOWLEDGE_LOOKS_KEY, fields[0], row(old, "a", 100), fields[1], row(old, "a", 100), fields[2], row(to, "b", 200), fields[3], row(gone, "a", 100));
		for (let again = 0; again < 2; again += 1) {
			await clearNameKeys(redis, old, { to });
			await clearNameKeys(redis, gone);
			assert.deepEqual(await redis.hmget(KNOWLEDGE_LOOKS_KEY, ...fields), [null, null, row(to, "b", 200), row(gone, "a", 100), row(to, "a", 100)], again === 0 ? "moved, and what the new name wrote stays" : "again is nothing more");
		}
	} finally { await redis.hdel(KNOWLEDGE_LOOKS_KEY, ...fields); }
});
