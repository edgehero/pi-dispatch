import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { Worker } from "bullmq";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { makeQueue } from "../src/queue.mjs";
import { enqueueHostRequest, hostRequestSlotKey, makeHostRequestsQueue, readHostRequest, startHostRequestsWorker, waitHostRequest } from "../src/host-requests.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { makeConsumerSupervisor } from "../src/consumer-supervision.mjs";
import { makeWorkerRestart } from "../src/worker-restart.mjs";
import { EXIT_WORKER_RESTART } from "../src/exit-code.mjs";
import { HOST_LIMITS } from "../src/setup-contract.mjs";

// Issue #1293 (INT-HOST-REQUESTS) against a real Valkey: a request asked on a host's queue is answered by that host's
// consumer, plan then apply, its slot released; and a drained restart pauses only its own process's consumer, never the
// queue the fleet shares, waiting for its job before it exits 75.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("host request integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "VALKEY_TEST_URL not set; host request integration skipped locally";

async function until(fn, timeoutMs = 10_000) {
	const end = Date.now() + timeoutMs;
	for (;;) {
		const got = await fn();
		if (got) return got;
		if (Date.now() > end) throw new Error("timed out");
		await new Promise((r) => setTimeout(r, 50));
	}
}

test("a request on a host's queue is answered by its own consumer, plan then apply bound to the plan's digest", { skip, timeout: 60_000 }, async (t) => {
	const host = `host-req-${randomBytes(6).toString("hex")}`;
	const connection = parseConnection(url);
	const queue = makeHostRequestsQueue(connection, { host });
	const redis = makeRedisClient(url);
	let running = false;
	let runs = 0;
	const spawner = { isRunning: () => running, runOnce: () => { runs++; running = true; return Promise.resolve(); } };
	const lines = [];
	const worker = startHostRequestsWorker({ connection, host, operations: makeHostOperations({ host, doctor: () => spawner, doctorEveryHours: 24 }), log: (event, data) => lines.push([event, data]) });
	const other = makeHostRequestsQueue(connection, { host: `${host}-b` });
	t.after(async () => {
		await worker.close(true).catch(() => {});
		for (const q of [queue, other]) await q.obliterate({ force: true }).catch(() => {});
		for (const h of [host, `${host}-b`]) for (let i = 0; i < HOST_LIMITS.pendingMax; i++) await redis.del(hostRequestSlotKey(h, i));
		for (const q of [queue, other]) await q.close().catch(() => {});
		redis.disconnect();
	});
	const planId = randomBytes(16).toString("hex");
	assert.equal((await enqueueHostRequest(queue, { id: planId, host, by: "alice", op: "doctor", phase: "plan" })).state, "pending");
	const planned = await waitHostRequest(queue, planId, { timeoutMs: HOST_LIMITS.planWaitMs });
	assert.equal(planned.state, "done", JSON.stringify(planned));
	assert.equal(planned.result.state, "planned");
	assert.equal(runs, 0, "a plan starts nothing");
	assert.equal(await until(async () => (await redis.get(hostRequestSlotKey(host, 0))) === null), true, "the plan's slot is released once answered");
	const stale = randomBytes(16).toString("hex");
	await enqueueHostRequest(queue, { id: stale, host, by: "alice", op: "doctor", phase: "apply", expected: "0".repeat(64) });
	assert.equal((await waitHostRequest(queue, stale, { timeoutMs: HOST_LIMITS.applyWaitMs })).result.reason, "plan-stale");
	assert.equal(runs, 0);
	const applyId = randomBytes(16).toString("hex");
	await enqueueHostRequest(queue, { id: applyId, host, by: "alice", op: "doctor", phase: "apply", expected: planned.result.digest });
	const applied = await waitHostRequest(queue, applyId, { timeoutMs: HOST_LIMITS.applyWaitMs });
	assert.deepEqual([applied.result.state, applied.result.effects], ["applied", ["start-doctor"]]);
	assert.equal(runs, 1);
	// Kept as the job's return value, and read again later.
	assert.equal((await readHostRequest(queue, applyId)).result.state, "applied");
	assert.deepEqual(lines.map(([event, d]) => [event, d.op, d.phase, d.by]), [["host_request", "doctor", "plan", "alice"], ["host_request", "doctor", "apply", "alice"], ["host_request", "doctor", "apply", "alice"]]);
	// Another host's queue is not this one: a request for it waits there, and this consumer never sees it.
	const elsewhere = randomBytes(16).toString("hex");
	await enqueueHostRequest(other, { id: elsewhere, host: `${host}-b`, by: "alice", op: "doctor", phase: "plan" });
	assert.equal((await waitHostRequest(other, elsewhere, { timeoutMs: 500 })).state, "timeout", "no consumer runs there, so the request is not answered");
});

test("a drained restart pauses only this process's consumer: another host takes the next job, and it exits 75 once its own job finished", { skip, timeout: 60_000 }, async (t) => {
	const name = `pi-jobs@restart-${randomBytes(6).toString("hex")}`;
	const connection = parseConnection(url);
	const queue = makeQueue(connection, { name });
	let release;
	const held = new Promise((resolve) => { release = resolve; });
	const started = [];
	const mine = new Worker(name, async (job) => { started.push(["mine", job.id]); await held; return "done"; }, { autorun: false, connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1, maxStalledCount: 0 });
	const supervisor = makeConsumerSupervisor({ onFatal: (fault) => started.push(["fatal", fault.reason]) });
	supervisor.attach(mine, "shared");
	let other = null;
	t.after(async () => {
		release();
		await mine.close(true).catch(() => {});
		await other?.close(true).catch(() => {});
		await queue.obliterate({ force: true }).catch(() => {});
		await queue.close().catch(() => {});
	});
	await queue.add("job", {}, { jobId: "first" });
	await until(() => started.some(([who, id]) => who === "mine" && id === "first"));
	let exitCode = null;
	let stopped = false;
	const restart = makeWorkerRestart({ supervisor, workers: () => [mine], stop: async () => { stopped = true; await mine.close(); }, exit: (code) => { exitCode = code; }, startDelayMs: 0 });
	assert.equal(restart.schedule({ mode: "drained", deadlineMs: 30_000 }), true);
	await until(() => mine.isPaused());
	// Another host's consumer on the same queue still takes work: the queue the fleet shares was never paused.
	other = new Worker(name, async (job) => { started.push(["other", job.id]); return "done"; }, { connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 1 });
	await queue.add("job", {}, { jobId: "second" });
	await until(() => started.some(([who, id]) => who === "other" && id === "second"));
	assert.equal(await queue.isPaused(), false, "never queue.pause()");
	assert.equal(started.filter(([who]) => who === "mine").length, 1, "this process took no job after the pause");
	assert.equal(exitCode, null, "it waits for the job it runs");
	assert.equal(stopped, false);
	release();
	await until(() => exitCode !== null);
	assert.equal(exitCode, EXIT_WORKER_RESTART);
	assert.equal(stopped, true);
	assert.equal(await (await queue.getJob("first")).getState(), "completed", "its own job finished before the restart");
	assert.deepEqual(started.filter(([who]) => who === "fatal"), [], "pausing and draining is no consumer failure");
});
