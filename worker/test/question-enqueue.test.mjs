import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { queueKey } from "../src/bullmq-internals.mjs";
import { FORGE_KINDS } from "../src/forges.mjs";
import { makeEnqueueContinuation } from "../src/question-enqueue.mjs";
import { recoveredKeys } from "../src/question-record.mjs";
import { questionContinuationJobId } from "../src/question-runtime.mjs";
import { makeQueue } from "../src/queue.mjs";
import { RECOVERY_CAP, recoveryClaimKey, recoveryJobId } from "../src/recovery-queue.mjs";

/**
 * Issue #1470: how the run an answer starts meets its item's window, on a real queue. A To do's report comes from the console
 * and takes the window as a parked answer does, so it never runs beside a job a comment or a label started on the same saved
 * conversation. An ordinary question's answer was a comment, which holds that window itself, and is queued past it as before.
 */
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("question-enqueue tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the window is BullMQ's own key";
const { parseConnection } = await import("../src/connection.mjs");
const queues = [];
after(async () => { for (const queue of queues) { await queue.obliterate({ force: true }); await queue.close(); } });
const world = () => {
	const queue = makeQueue(parseConnection(url), { name: `todo-window-${randomBytes(6).toString("hex")}` });
	queues.push(queue);
	const repo = `acme/window-${randomBytes(4).toString("hex")}`;
	const job = (deliveryId, over = {}) => ({ repo, target: { type: "issue", number: 16, title: "t", body: "b" }, flow: "triage", resume: true, awaitInput: true, trigger: { deliveryId, matched: { index: 0, type: "label", label: "pi:go" } }, ...over });
	return { queue, job, enqueue: makeEnqueueContinuation({ queueNamed: () => queue }) };
};
const TODO = { kind: "github", options: "todo", queue: "pi-jobs" };
const PLAIN = { kind: "github", options: "free-text", queue: "pi-jobs" };

test("a report's run waits for the job that holds its item's window, takes it once it is free, and keeps it against the next", { skip }, async () => {
	const { queue, job, enqueue } = world();
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	const comment = await enqueueForgeJob(queue, "github", job("c-1"));
	assert.deepEqual(await enqueue(TODO, job("question-aaaaaaaaaaaa-1")), { busy: true });
	assert.equal(await queue.getJob("gh-question-aaaaaaaaaaaa-1"), undefined, "nothing was queued beside it");
	const running = await queue.getJob(comment.jobId);
	await running.removeDeduplicationKey();
	assert.equal((await enqueue(TODO, job("question-aaaaaaaaaaaa-1"))).busy, undefined);
	assert.ok(await queue.getJob("gh-question-aaaaaaaaaaaa-1"));
	// Asked again for the same run (a retry of the answer, a sweep), it is still the one that holds it.
	assert.equal((await enqueue(TODO, job("question-aaaaaaaaaaaa-1"))).busy, undefined);
	// And a comment that comes while it is in line meets its window.
	assert.equal((await enqueueForgeJob(queue, "github", job("c-2"))).deduplicated, true);
});

test("in resume mode it also waits for a run that works in its conversation past those ten minutes, and for nothing else", async () => {
	const item = { kind: "github", repo: "acme/ops", target: { type: "issue", number: 16 } };
	const record = { ...item, id: "a".repeat(64), generation: 1, mode: "resume", options: "todo", queue: "pi-jobs@mini1" };
	const sent = async (over, ...active) => {
		const queues = { "pi-jobs@mini1": active[0] ?? [], shared: active[1] ?? [] };
		const read = [];
		const enqueued = [];
		const go = makeEnqueueContinuation({ queueNamed: (name) => ({ name: name ?? "shared", getJobs: async (states) => (read.push([name ?? "shared", states]), queues[name ?? "shared"]) }), enqueue: async (queue) => (enqueued.push(queue.name), { jobId: "x" }), enqueueLate: async () => ({ jobId: "late" }) });
		const got = await go({ ...record, ...over }, {});
		return { got, read, enqueued };
	};
	const run = { id: "gh-later", data: { ...item, flow: "fix", resume: true } };
	assert.deepEqual((await sent({}, [run])).got, { busy: true });
	assert.deepEqual((await sent({}, [], [{ ...run, data: { ...run.data, repo: "Acme/Ops", target: { type: "issue", number: 16 } } }])).got, { busy: true }, "on the shared queue, and the forge's own spelling");
	// Issue #1422: one that waits for its machine goes on in that conversation too.
	const lost = { ...run, timestamp: 5 };
	const row = { v: 1, host: "mini1", queue: "shared", id: lost.id, born: 5, attemptsMade: 1, at: 9, began: 6, cause: "disk-full", container: "pi-job-x", venue: "local" };
	const redis = { smembers: async () => ["mini1"], hgetall: async () => ({ x: JSON.stringify(row) }) };
	const waits = makeEnqueueContinuation({ queueNamed: (name) => ({ name: name ?? "shared", getJobs: async () => [], client: Promise.resolve(redis), getJob: async () => lost }), enqueue: async () => ({ jobId: "x" }), enqueueLate: async () => ({ jobId: "late" }) });
	assert.deepEqual(await waits(record, {}), { busy: true });
	const free = await sent({}, [], []);
	assert.deepEqual([free.got, free.enqueued, free.read], [{ jobId: "x" }, ["pi-jobs@mini1"], [["pi-jobs@mini1", ["active"]], ["shared", ["active"]]]]);
	for (const [why, job] of Object.entries({
		"another item": { ...run, data: { ...run.data, target: { type: "issue", number: 17 } } },
		"a run that keeps no conversation": { ...run, data: { ...run.data, resume: undefined } },
		"the answer itself": { ...run, data: { ...run.data, questionAnswer: { id: record.id, generation: 1 } } },
		"its own run, on a retry": { ...run, id: "gh-question-aaaaaaaaaaaa-1" },
	})) assert.deepEqual((await sent({}, [job])).got, { jobId: "x" }, why);
	assert.deepEqual((await sent({ mode: "fresh" }, [run])).read, [], "with no conversation there is none to share");
	assert.deepEqual((await sent({ options: "free-text" }, [run])).got, { jobId: "late" });
	const down = makeEnqueueContinuation({ queueNamed: () => ({ getJobs: async () => { throw new Error("ECONNREFUSED"); } }), enqueue: async () => assert.fail("queued blind") });
	await assert.rejects(down(record, {}), /ECONNREFUSED/, "not read: the answer is retried as any outage, and nothing is queued");
});

test("an ordinary question's answer is queued past the window its own comment holds", { skip }, async () => {
	const { queue, job, enqueue } = world();
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	await enqueueForgeJob(queue, "github", job("c-1"));
	assert.equal((await enqueue(PLAIN, job("question-bbbbbbbbbbbb-1"))).busy, undefined);
	assert.ok(await queue.getJob("gh-question-bbbbbbbbbbbb-1"));
});

test("issue #1470: a run's recoveries are looked for where the recovery queue puts them, every one it can make", () => {
	for (const kind of FORGE_KINDS) {
		const id = questionContinuationJobId({ kind, id: "a".repeat(64), generation: 2, sends: 1 });
		const queues = ["pi-jobs@mini1", "pi-jobs"];
		const made = Array.from({ length: RECOVERY_CAP }, (_, i) => [recoveryClaimKey(id, i + 1), ...queues.map((queue) => queueKey(queue, recoveryJobId(id, i + 1)))]);
		assert.deepEqual(recoveredKeys(id, queues), made.flat(), kind);
	}
});

test("the sweep gives back an answer whose run ended with nobody to say so, judged by the job itself on a real queue, and never one that waits, runs, is tried again or had a container", { skip, timeout: 60_000 }, async () => {
	const { Worker } = await import("bullmq");
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { makeQuestionStore, QUESTION_CHECK_INTERVAL_MS } = await import("../src/question-record.mjs");
	const { makeQuestionRuntime } = await import("../src/question-runtime.mjs");
	const { queue } = world();
	const redis = makeRedisClient(url);
	redis.on("error", () => {});
	const prefix = `run:question-sweep-${randomBytes(6).toString("hex")}:`;
	let at = Date.parse("2026-12-15T10:00:00Z");
	const store = makeQuestionStore({ redis, now: () => at, prefix });
	const said = [];
	const runtime = makeQuestionRuntime({ store, now: () => at, checkPolicy: () => ({ ok: true }), host: "mini1", comment: async (_job, text) => said.push(text), enqueueContinuation: async (record, fields) => queue.add("github", fields, { jobId: questionContinuationJobId(record), attempts: 2, backoff: { type: "fixed", delay: 3_600_000 } }) });
	const sweep = async () => { at += QUESTION_CHECK_INTERVAL_MS + 1000; return runtime.sweep(); };
	const asked = [];
	/** One To do, reported, with its run in line; `claims` whether a worker took the answer. */
	const reported = async (key, { claims = true } = {}) => {
		const item = { kind: "github", repo: "acme/ops", target: { type: "issue", number: 16 } };
		const { record } = await store.publish({ ...item, flow: "triage", key, cue: "action", options: "todo", mode: "fresh", runId: `run-${key}`, at, text: "Buy them?", request: { todo: { steps: ["Buy them"] } }, continueJob: { ...item, flow: "triage", awaitInput: true, trigger: { deliveryId: "d" } }, queue: queue.name });
		await runtime.before({ ...item, id: `gh-console-${key}`, questionAnswer: { id: record.id, generation: 1 }, todoReport: { outcome: "done", reference: "AB-1" }, console: { by: "rob" } });
		const jobId = questionContinuationJobId(record);
		asked.push(jobId);
		if (claims) await store.claim({ id: record.id, generation: 1, jobId });
		return { id: record.id, jobId, read: async () => (await store.read(record.id)).record };
	};
	/** A worker that ends the jobs in line as `how` says, until the queue has none of them. */
	const work = async (how, event) => {
		const worker = new Worker(queue.name, how, { connection: parseConnection(url) });
		await new Promise((resolve) => worker.once(event, () => resolve()));
		await worker.close();
	};
	try {
		// In line, then running, then waiting to be tried again: each keeps its answer, whatever the time.
		const waits = await reported("waits");
		assert.equal((await sweep()).returned, 0, "in line");
		let go;
		const held = new Promise((resolve) => { go = resolve; });
		const worker = new Worker(queue.name, async () => { await held; throw new Error("no docker"); }, { connection: parseConnection(url) });
		await new Promise((resolve) => worker.once("active", resolve));
		assert.equal((await sweep()).returned, 0, "running");
		const failed = new Promise((resolve) => worker.once("failed", resolve));
		go();
		await failed;
		await worker.close();
		assert.equal(await queue.getJobState(waits.jobId), "delayed");
		assert.deepEqual([(await sweep()).returned, (await waits.read()).state], [0, "claimed"], "tried again in an hour");
		// Failed for good while nobody could tell the question: the final failure's own give-back met a store that was away.
		await (await queue.getJob(waits.jobId)).promote();
		await work(async () => { throw new Error("no docker"); }, "failed");
		assert.equal(await queue.getJobState(waits.jobId), "failed");
		assert.deepEqual([(await sweep()).returned, (await waits.read()).state, (await waits.read()).returned.reason, said.length], [1, "open", "container-never-started", 1]);
		assert.equal((await sweep()).returned, 0, "once");
		// Refused before any worker's processor took the answer: it is given back, and not queued again under the same id for ever.
		const early = await reported("early", { claims: false });
		await work(async () => ({ outcome: "policy", reason: "settings-overlay-invalid" }), "completed");
		assert.deepEqual([(await sweep()).returned, (await early.read()).state, (await early.read()).returned.reason], [1, "open", "settings-overlay-invalid"]);
		// Its job gone from the queue: taken, and never started. An answer nobody took whose job is missing is queued again, as before.
		const gone = await reported("gone");
		await (await queue.getJob(gone.jobId)).remove();
		const lost = await reported("lost", { claims: false });
		await (await queue.getJob(lost.jobId)).remove();
		const swept = await sweep();
		assert.deepEqual([swept.returned, swept.requeued, (await gone.read()).state, (await lost.read()).state], [1, 1, "open", "answered"]);
		assert.ok(await queue.getJob(lost.jobId));
		await (await queue.getJob(lost.jobId)).remove();
		// A container started, or a worker of an earlier release ran it, which writes no start: the answer was used, and is looked at no more.
		const ran = await reported("ran");
		await store.claim({ id: ran.id, generation: 1, jobId: ran.jobId, started: true });
		const older = await reported("older");
		const worked = new Worker(queue.name, async () => ({ outcome: "completed" }), { connection: parseConnection(url) });
		let left = 2;
		await new Promise((resolve) => worked.on("completed", () => { left -= 1; if (left === 0) resolve(); }));
		await worked.close();
		assert.equal((await sweep()).returned, 0);
		assert.deepEqual([(await ran.read()).state, (await older.read()).state], ["claimed", "claimed"]);
		const check = `${prefix}check`;
		assert.deepEqual([await redis.zscore(check, ran.id), await redis.zscore(check, older.id)], [null, null], "off the schedule");
		// So did one whose refusal cost money or has an exit code, which an earlier release's worker ends without a start too; a refusal with neither did not,
		// nor one of a worker that says its starts are on the record, where there is none.
		const refusals = { capped: { budgetReserved: true, exitCode: null }, exited: { budgetReserved: false, exitCode: 4 }, free: { budgetReserved: false, exitCode: null }, said: { budgetReserved: true, exitCode: 137, startOnRecord: true } };
		for (const [key, over] of Object.entries(refusals)) {
			const one = await reported(key);
			await work(async () => ({ outcome: "policy", reason: "cost-cap", ...over }), "completed");
			assert.deepEqual([(await sweep()).returned, (await one.read()).state], ["free", "said"].includes(key) ? [1, "open"] : [0, "claimed"], key);
		}
		// A run whose worker died goes on as a recovery under another id, while the job it continues has failed: its claim says so
		// whichever host's queue that recovery is on, and its own job on a queue the record names once the claim ran out.
		for (const n of [1, 2]) for (const by of ["claim", "job"]) {
			const crashed = await reported(`crashed-${by}-${n}`);
			await (await queue.getJob(crashed.jobId)).remove();
			if (by === "claim") await redis.set(recoveryClaimKey(crashed.jobId, n), "mini2", "PX", 60_000);
			else await queue.add("github", {}, { jobId: recoveryJobId(crashed.jobId, n) });
			const taken = await crashed.read();
			assert.deepEqual([(await sweep()).returned, (await crashed.read()).state, (await store.taken(taken)).gone], [0, "claimed", false], `${by} ${n}`);
			assert.equal((await store.withdraw({ id: crashed.id, cause: "operator", by: "b", generation: 1, lost: crashed.jobId })).refused, "job-exists", "nor can a person end it as one that never went on");
			if (by === "claim") await redis.del(recoveryClaimKey(crashed.jobId, n));
			else await queue.remove(recoveryJobId(crashed.jobId, n));
			assert.equal((await store.taken(taken)).gone, true);
		}
		// Looking for a run's jobs writes nothing to any of them: those keys stand where a resident's own index and hash do in another move.
		assert.equal(await redis.exists(...asked.flatMap((id) => [queueKey("pi-jobs", id), ...recoveredKeys(id, ["pi-jobs"])])), 0);
		// A record whose time ran out, or that somebody deleted, leaves every index at its next look.
		const deleted = await reported("deleted");
		await redis.del(`${prefix}q:${deleted.id}`);
		const open = (await store.publish({ kind: "github", repo: "acme/ops", target: { type: "issue", number: 17 }, flow: "triage", key: "k", cue: "input", options: "free-text", mode: "fresh", runId: "run-k", at, text: "Which?", continueJob: { kind: "github", repo: "acme/ops", target: { type: "issue", number: 17 }, flow: "triage", awaitInput: true, trigger: { deliveryId: "d" } }, queue: queue.name })).record;
		await redis.del(`${prefix}q:${open.id}`);
		// One only the expiry's index still holds, as an index lost in part leaves it.
		await redis.zrem(check, open.id);
		await sweep();
		at += 40 * 86_400_000;
		await sweep();
		for (const index of ["open", "due", "check"]) for (const id of [deleted.id, open.id]) assert.equal(await redis.zscore(`${prefix}${index}`, id), null, index);
	} finally {
		let cursor = "0";
		do { const [next, found] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 500); if (found.length) await redis.del(...found); cursor = next; } while (cursor !== "0");
		await redis.quit();
	}
});

test("the worker queues an answer's run this way, and tells the question when that run failed for good", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /const enqueueContinuation = makeEnqueueContinuation\(\{ queueNamed, now \}\);[^]*?const questionRuntime = makeQuestionRuntime\(\{[^]*?\n\t\tenqueueContinuation,/);
	// Issue #1241: a council's answer starts its run that same way, under the live trigger, and is given back through the council's own runtime.
	assert.match(start, /enqueueContinuation\(request, councilContinuation\(request\)\)/);
	assert.match(start, /councilBack = councilRuntime\.giveBack;/);
	assert.match(start, /if \(job\?\.finishedOn\) \{[^]*?if \(job\.data\?\.questionContinuation\) void questionRuntime\.failed\(job\.data, String\(job\.id\)\)/);
	// The sweep runs on every worker that took an answer, and after a restart for whatever its checks still hold.
	assert.match(start, /questionRuntime\.before = async \(\.\.\.args\) => \{[^]*?if \(out\?\.answered \|\| out\?\.continuation\) startQuestionSweep\(\);/);
	assert.match(start, /for \(const held of \[questionStore\.openIds\(1\), questionStore\.checkable\(\)\]\) void held\.then\(/);
	const index = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	assert.match(index, /if \(error\?\.followUpHold === true \|\| error\?\.itemBusyHold === true\) \{[^]*?await deferTo\(job, token, now\(\) \+ FOLLOW_UP_HOLD_RECHECK_MS, "item-busy", \{ project \}\);/);
});
