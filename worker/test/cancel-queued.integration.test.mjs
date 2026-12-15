import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

/**
 * Real-Valkey check of `removeQueuedJob` (issue #737, cancel-state.mjs), the one sequence `pi-dispatch cancel` and the
 * console's cancel-queued share, on the pinned BullMQ (5.80.4):
 *
 *   - a job in each state a job waits to start in (delayed, waiting, prioritized, and the paused list, which BullMQ
 *     reads as `waiting`) is removed, and its defer record and its model attempt key (issue #812) with it, the key named
 *     by the real queue handle's `name`;
 *   - a held job leaves no `wait:held` member, no `wait:job` hash, no supersede lease and no model attempt key behind;
 *   - a job scheduler's next run is refused by BullMQ's remove, so it is answered as raced and stays, its record and its
 *     model attempt key too;
 *   - the CLI's own output is the same bytes, and it now leaves no defer record behind either.
 *
 * Every queue name and job id has a unique tail, because `defer:job:*`, `wait:held` and `wait:job:*` are not
 * queue-scoped: each test deletes exactly the keys it wrote and never flushes. Skips cleanly without VALKEY_TEST_URL,
 * and refuses to skip when CI requires the worker's integration tests.
 */

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
	throw new Error("cancel-queued.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
}
const skip = url ? false : "VALKEY_TEST_URL not set; cancel-queued integration skipped locally";

let counter = 0;
const tail = () => `${Date.now()}-${counter++}-${Math.random().toString(36).slice(2, 8)}`;

async function load() {
	const { Queue } = await import("bullmq");
	const { parseConnection, makeRedisClient } = await import("../src/connection.mjs");
	const { removeQueuedJob } = await import("../src/cancel-state.mjs");
	const { deferHsetArgs, deferKey } = await import("../src/defer-reasons.mjs");
	const { HELD_SET, jobKey, leaseKey } = await import("../src/wait-state.mjs");
	const { modelAttemptIdOf, modelAttemptKey } = await import("../src/model-attempts.mjs");
	const { writeModelAttempt } = await import("../src/model-failover.mjs");
	return { Queue, parseConnection, makeRedisClient, removeQueuedJob, deferHsetArgs, deferKey, HELD_SET, jobKey, leaseKey, modelAttemptIdOf, modelAttemptKey, writeModelAttempt };
}

/** A world of its own: one client, the queues it opened, and every deployment-wide key it wrote, removed at the end. */
async function world(t) {
	const deps = await load();
	const redis = deps.makeRedisClient(url, {});
	const queues = [];
	const keys = new Set();
	const held = new Set();
	const cleanups = [];
	t.after(async () => {
		for (const clean of cleanups) await clean().catch(() => {});
		for (const q of queues) {
			for (const d of (await q.getJobSchedulers(0, -1, true).catch(() => [])) ?? []) await q.removeJobScheduler(typeof d === "string" ? d : (d.key ?? d.id ?? d.name)).catch(() => {});
			await q.obliterate({ force: true }).catch(() => {});
			await q.close().catch(() => {});
		}
		for (const key of keys) await redis.del(key).catch(() => {});
		for (const member of held) await redis.srem(deps.HELD_SET, member).catch(() => {});
		redis.disconnect();
	});
	const queue = (opts = {}) => {
		const q = new deps.Queue(`pi-jobs-cancel-queued-${tail()}`, { connection: deps.parseConnection(url), ...opts });
		queues.push(q);
		return q;
	};
	// The worker's own record shape, through the leaf's writer rules; a TTL so a record a failed cleanup leaves expires.
	const writeReason = async (jobId) => {
		const key = deps.deferKey(jobId);
		keys.add(key);
		const at = Date.now();
		await redis.hset(key, ...deps.deferHsetArgs({ why: "host-slot", at, until: at + 600_000, host: "mini1", n: "0123456789abcdef" }));
		await redis.pexpire(key, 600_000);
		assert.equal(await redis.exists(key), 1, "the record was written (this test is vacuous otherwise)");
		return key;
	};
	// A model attempt key under the id the processor writes it with (issue #812): the queue handle's own name and the job id.
	const writeAttempt = async (q, jobId) => {
		const key = deps.modelAttemptKey(deps.modelAttemptIdOf(q.name, jobId));
		keys.add(key);
		await deps.writeModelAttempt(redis, deps.modelAttemptIdOf(q.name, jobId), { ref: "anthropic/primary" });
		assert.equal(await redis.exists(key), 1, "the attempt was written (this test is vacuous otherwise)");
		return key;
	};
	return { ...deps, redis, queue, keys, held, cleanups, writeReason, writeAttempt };
}

test("removeQueuedJob removes a delayed, a waiting, a prioritized and a paused-queue job, each with its defer record", { skip }, async (t) => {
	const w = await world(t);
	const open = w.queue();
	const paused = w.queue();
	await paused.pause();
	const id = tail();
	const jobs = [
		[open, await open.add("t", { n: 1 }, { jobId: `cq-${id}-delayed`, delay: 600_000 }), "delayed"],
		[open, await open.add("t", { n: 2 }, { jobId: `cq-${id}-waiting` }), "waiting"],
		[open, await open.add("t", { n: 3 }, { jobId: `cq-${id}-prioritized`, priority: 5 }), "prioritized"],
		// A paused queue's list, which BullMQ 5.80.4 reads as `waiting`.
		[paused, await paused.add("t", { n: 4 }, { jobId: `cq-${id}-paused` }), "waiting"],
	];
	assert.deepEqual(await w.redis.lrange(paused.toKey("paused"), 0, -1), [`cq-${id}-paused`], "the job is in the paused list");
	for (const [q, added, state] of jobs) {
		const record = await w.writeReason(added.id);
		const attempt = await w.writeAttempt(q, added.id);
		const job = await q.getJob(added.id);
		assert.equal(await job.getState(), state, added.id);
		const res = await w.removeQueuedJob({ redis: w.redis, queue: q, job, jobId: added.id });
		assert.deepEqual(res, { ok: true, held: false, jobId: added.id, state, attemptsMade: 0 }, added.id);
		assert.equal(await q.getJob(added.id), undefined, `${added.id} is gone`);
		assert.equal(await w.redis.exists(record), 0, `${added.id}'s defer record is gone`);
		assert.equal(await w.redis.exists(attempt), 0, `${added.id}'s model attempt key is gone`);
	}
	assert.deepEqual(await w.redis.lrange(paused.toKey("paused"), 0, -1), []);
});

test("a held job leaves no wait:held member, no wait:job hash and no supersede lease, nor its defer record", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const jobId = `cq-${tail()}-held`;
	const dedupId = `cq-dedup-${tail()}`;
	await q.add("t", { n: 1 }, { jobId, delay: 600_000 });
	w.keys.add(w.jobKey(jobId));
	w.keys.add(w.leaseKey(dedupId));
	w.held.add(jobId);
	await w.redis.hset(w.jobKey(jobId), "since", String(Date.now()), "dedupId", dedupId, "checks", "1");
	await w.redis.sadd(w.HELD_SET, jobId);
	await w.redis.set(w.leaseKey(dedupId), jobId, "PX", 600_000);
	const record = await w.writeReason(jobId);
	const attempt = await w.writeAttempt(q, jobId);
	const res = await w.removeQueuedJob({ redis: w.redis, queue: q, job: await q.getJob(jobId), jobId });
	assert.deepEqual(res, { ok: true, held: true, jobId, attemptsMade: 0 });
	assert.equal(await w.redis.exists(attempt), 0, "no model attempt key");
	assert.equal(await q.getJob(jobId), undefined);
	assert.equal(await w.redis.sismember(w.HELD_SET, jobId), 0, "no wait:held member");
	assert.equal(await w.redis.exists(w.jobKey(jobId)), 0, "no wait:job hash");
	assert.equal(await w.redis.exists(w.leaseKey(dedupId)), 0, "no lease");
	assert.equal(await w.redis.exists(record), 0, "no defer record");
});

test("a job scheduler's next run is refused by BullMQ's remove: raced, with its state read again, and it stays with its record", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const tag = tail();
	// Delayed: a scheduler whose first run is in the future. `every` alone runs its first job at once, which reads
	// `waiting`, and is refused the same way.
	for (const [schedulerId, repeat, state] of [
		[`cq-next-${tag}`, { every: 600_000, startDate: Date.now() + 600_000 }, "delayed"],
		[`cq-now-${tag}`, { every: 600_000 }, "waiting"],
	]) {
		const next = await q.upsertJobScheduler(schedulerId, repeat, { name: "t", data: {} });
		assert.match(next.id, new RegExp(`^repeat:${schedulerId}:\\d+$`));
		const record = await w.writeReason(next.id);
		const attempt = await w.writeAttempt(q, next.id);
		const job = await q.getJob(next.id);
		assert.equal(await job.getState(), state);
		const res = await w.removeQueuedJob({ redis: w.redis, queue: q, job, jobId: next.id });
		assert.equal(res.raced, true, schedulerId);
		assert.equal(res.state, state);
		assert.match(res.error?.message ?? "", /belongs to a job scheduler and cannot be removed directly/);
		assert.equal(await q.getJobState(next.id), state, "the job stays");
		assert.equal(await w.redis.exists(record), 1, "and keeps its reason");
		assert.equal(await w.redis.exists(attempt), 1, "and its model attempt key");
	}
});

test("pi-dispatch cancel says the same bytes, and leaves no defer record behind", { skip }, async (t) => {
	const w = await world(t);
	const { runCancel } = await import("../src/cancel-cli.mjs");
	const q = w.queue();
	const id = tail();
	const out = [];
	const seams = { write: (c) => out.push(c), errWrite: (c) => out.push(c), refusalFn: async () => null, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [], fleetQueueNamesFn: () => [], unionQueueNamesFn: () => [q.name] };

	const plain = await q.add("t", { n: 1 }, { jobId: `cq-${id}-cli`, delay: 600_000 });
	const plainRecord = await w.writeReason(plain.id);
	assert.equal(await runCancel(plain.id, url, seams), 0, out.join(""));
	assert.equal(out.join(""), `removed ${plain.id} (delayed): it never ran; no record written\n`);
	assert.equal(await q.getJob(plain.id), undefined);
	assert.equal(await w.redis.exists(plainRecord), 0);

	const jobId = `cq-${id}-cli-held`;
	await q.add("t", { n: 2 }, { jobId, delay: 600_000 });
	w.keys.add(w.jobKey(jobId));
	w.held.add(jobId);
	await w.redis.hset(w.jobKey(jobId), "since", String(Date.now()));
	await w.redis.sadd(w.HELD_SET, jobId);
	const heldRecord = await w.writeReason(jobId);
	out.length = 0;
	assert.equal(await runCancel(jobId, url, seams), 0, out.join(""));
	assert.equal(out.join(""), `cancelled ${jobId}: it was held on its wait condition, and it never ran; no record written\n`);
	assert.equal(await w.redis.exists(heldRecord), 0);
	assert.equal(await w.redis.sismember(w.HELD_SET, jobId), 0);
});

/** Issue #1357: an approval request on an item of its own, and the pickup of a reply to it, the worker's own code. */
async function approvalWorld(w) {
	const { approvalDueKey, approvalTargetKey, APPROVAL_DUE_KEY, makeApprovalStore } = await import("../src/approval-state.mjs");
	const { makeApprovalRuntime } = await import("../src/approval-runtime.mjs");
	const store = makeApprovalStore({ redis: w.redis });
	const runtime = makeApprovalRuntime({ store, checkPolicy: () => ({ ok: true, digest: "digest" }), host: "mini1" });
	return async (requestId, jobId) => {
		const item = { kind: "github", repo: `acme/${jobId}`, target: { type: "issue", number: 7 } };
		w.keys.add(`run:approval:request:${requestId}`);
		w.keys.add(approvalTargetKey(item));
		const data = { ...item, gates: ["deploy:staging"], resume: true, approvalRequestId: requestId, console: { by: "ops" }, trigger: { comment: { body: "/approve" }, deliveryId: "d" } };
		const asking = { ...item, gates: ["deploy:staging"], resume: true };
		assert.equal((await store.publish({ requestId, runId: "gh-asked", ...item, action: "deploy:staging", toolCallId: "c1", configDigest: "digest", sessionKey: "s", host: "mini1", createdAt: Date.now(), resumeJob: asking, expiresAt: Date.now() + 86_400_000 })).ok, true);
		w.cleanups.push(() => Promise.all([APPROVAL_DUE_KEY, approvalDueKey("mini1")].map((key) => w.redis.zrem(key, requestId))));
		return {
			data,
			pickup: () => runtime.before({ ...data, id: jobId }),
			state: async () => (await store.read(requestId)).request,
			due: async () => Promise.all([APPROVAL_DUE_KEY, approvalDueKey("mini1")].map((key) => w.redis.zscore(key, requestId))),
			again: () => runtime.before({ ...asking, id: `${jobId}-again`, trigger: { deliveryId: "e" } }),
		};
	};
}

test("a job removed after it took an approval's decision ends the request, held or not, so its item takes a run again; one still pending waits on", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const ask = await approvalWorld(w);
	const hex = () => [...Array(64)].map(() => Math.floor(Math.random() * 16).toString(16)).join("");
	for (const held of [false, true]) {
		const jobId = `cq-${tail()}-taken`;
		const a = await ask(hex(), jobId);
		// The pickup claims it, and a later gate puts the job back in line with no attempt counted (a subscription limit).
		assert.equal((await a.pickup()).ok, true);
		assert.equal((await a.state()).state, "claimed");
		assert.deepEqual(await a.again(), { refused: "approval-pending" }, "until it ends, the item takes no other run");
		await q.add("github", a.data, { jobId, delay: 600_000 });
		if (held) {
			w.keys.add(w.jobKey(jobId));
			w.held.add(jobId);
			await w.redis.hset(w.jobKey(jobId), "since", String(Date.now()));
			await w.redis.sadd(w.HELD_SET, jobId);
		}
		const res = await w.removeQueuedJob({ redis: w.redis, queue: q, job: await q.getJob(jobId), jobId });
		assert.deepEqual([res.ok, res.held, res.approval], [true, held, "ended"]);
		assert.deepEqual([(await a.state()).state, (await a.state()).decision.decision, await a.due()], ["finished", "approved", [null, null]]);
		assert.equal((await a.again()).ok, true, "a new run on the item passes the approval check");
	}
	const waiting = `cq-${tail()}-waits`;
	const p = await ask(hex(), waiting);
	await q.add("github", p.data, { jobId: waiting, delay: 600_000 });
	const before = JSON.stringify(await p.state());
	const res = await w.removeQueuedJob({ redis: w.redis, queue: q, job: await q.getJob(waiting), jobId: waiting });
	assert.deepEqual([res.ok, res.approval], [true, undefined], "its answer was never taken");
	assert.equal(JSON.stringify(await p.state()), before, "the request asks a person again");
	// Another job claimed it: this one's removal changes nothing of it.
	const other = `cq-${tail()}-other`;
	const o = await ask(hex(), other);
	assert.equal((await o.pickup()).ok, true);
	const bystander = `${other}-bystander`;
	await q.add("github", o.data, { jobId: bystander, delay: 600_000 });
	const left = await w.removeQueuedJob({ redis: w.redis, queue: q, job: await q.getJob(bystander), jobId: bystander });
	assert.deepEqual([left.approval, (await o.state()).state], [undefined, "claimed"]);
	// A store that does not answer: the removal stands, and says what it does not know.
	const lost = `cq-${tail()}-lost`;
	const l = await ask(hex(), lost);
	assert.equal((await l.pickup()).ok, true);
	await q.add("github", l.data, { jobId: lost, delay: 600_000 });
	const silent = new Proxy(w.redis, { get: (target, key) => (key === "get" ? (name) => (String(name).startsWith("run:approval:") ? new Promise(() => {}) : target.get(name)) : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
	const unread = await w.removeQueuedJob({ redis: silent, queue: q, job: await q.getJob(lost), jobId: lost, timeoutMs: 200 });
	assert.deepEqual([unread.ok, unread.approval], [true, "unread"]);
});

test("pi-dispatch cancel says when the approval request a job had taken ended with it", { skip }, async (t) => {
	const w = await world(t);
	const { runCancel } = await import("../src/cancel-cli.mjs");
	const q = w.queue();
	const ask = await approvalWorld(w);
	const jobId = `cq-${tail()}-cli-taken`;
	const a = await ask(createHash("sha256").update(jobId).digest("hex"), jobId);
	assert.equal((await a.pickup()).ok, true);
	await q.add("github", a.data, { jobId, delay: 600_000 });
	const out = [];
	assert.equal(await runCancel(jobId, url, { write: (c) => out.push(c), errWrite: (c) => out.push(c), refusalFn: async () => null, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [], fleetQueueNamesFn: () => [], unionQueueNamesFn: () => [q.name] }), 0, out.join(""));
	assert.equal(out.join(""), `the approval request it had taken ended with it, so pi does not go on. Run the work again, and it can ask again\nremoved ${jobId} (delayed): it never ran; no record written\n`);
	assert.equal((await a.state()).state, "finished");
});

/**
 * Issue #1436: a question a skill asked without a saved conversation on an item of its own, its answer bound by the worker's
 * own pickup, its new run queued on `q`, and the worker's own sweep, kept to this one question (the sweep's indexes are the
 * deployment's, so another suite's are never swept here).
 */
async function questionWorld(w, q) {
	const { makeQuestionStore, questionId, questionKeys } = await import("../src/question-record.mjs");
	const { continuationFields, makeQuestionRuntime, questionContinuationJobId } = await import("../src/question-runtime.mjs");
	const keys = questionKeys();
	const asks = { key: "which-way", cue: "decision", options: "free-text", mode: "fresh", text: "Which way?", queue: q.name };
	return async (over = {}) => {
		const item = { kind: "github", repo: `acme/cancel-${tail()}`, target: { type: "issue", number: 7 } };
		const id = questionId({ ...item, flow: "review", key: asks.key });
		const ask = (runId, words = {}) => makeQuestionStore({ redis: w.redis }).publish({ ...item, flow: "review", ...asks, continueJob: { ...item, flow: "review", trigger: { matched: { index: 0, type: "label" } } }, runId, at: Date.now() - 60_000, ...over, ...words });
		for (const key of [keys.record(id), keys.item(item)]) w.keys.add(key);
		w.cleanups.push(() => Promise.all([keys.open, keys.due, keys.check].map((key) => w.redis.zrem(key, id))));
		assert.equal((await ask("gh-asked")).ok, true);
		const store = makeQuestionStore({ redis: w.redis });
		const indexed = async () => Promise.all([keys.open, keys.due, keys.check].map((key) => w.redis.zscore(key, id))).then((all) => all.filter((x) => x !== null).length);
		const swept = { ...store, due: async () => ({ ok: true, ids: [] }), pruneResidentOpen: async () => ({ ok: true }), claimChecks: async () => ({ ok: true, ids: (await w.redis.zscore(keys.check, id)) === null ? [] : [id] }) };
		const enqueueContinuation = (record) => q.add("github", continuationFields(record), { jobId: questionContinuationJobId(record), delay: 600_000 });
		const runtime = makeQuestionRuntime({ store, checkPolicy: () => ({ ok: true }), enqueueContinuation });
		const record = async () => (await store.read(id)).record;
		const answerJob = async (text = "The short one") => {
			const jobId = `gh-console-${tail()}`;
			w.keys.add(keys.decision(jobId));
			const data = { ...item, flow: "review", questionAnswer: { id, generation: (await record()).generation }, console: { by: "ops" }, trigger: { deliveryId: jobId, comment: { body: text } } };
			return q.add("github", data, { jobId, delay: 600_000 });
		};
		const pickup = (job) => runtime.before({ ...job.data, id: job.id }, { queuedAt: job.timestamp });
		return {
			id, item, store, record, indexed, answerJob, pickup, ask,
			/** Answered, its new run in line: the job a person cancels. */
			answered: async () => {
				const job = await answerJob();
				assert.equal((await pickup(job)).answered.record.state, "answered");
				await job.remove();
				return q.getJob(questionContinuationJobId(await record()));
			},
			sweep: () => makeQuestionRuntime({ store: swept, checkPolicy: () => ({ ok: true }), enqueueContinuation }).sweep(),
			hold: async (jobId) => {
				w.keys.add(w.jobKey(jobId));
				w.held.add(jobId);
				await w.redis.hset(w.jobKey(jobId), "since", String(Date.now()));
				await w.redis.sadd(w.HELD_SET, jobId);
			},
		};
	};
}

test("a cancelled run that carried an answer stays cancelled: its question ends, and a sweep after it queues nothing, held or not, claimed or not", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const asking = await questionWorld(w, q);
	for (const held of [false, true]) {
		for (const claimed of [false, true]) {
			const label = `held ${held}, claimed ${claimed}`;
			const a = await asking();
			const run = await a.answered();
			if (!claimed) {
				// What made this a bug: a removal alone, and the sweep queues the run again.
				await run.remove();
				assert.equal((await a.sweep()).requeued, 1, label);
			} else assert.equal((await a.pickup(run)).continuation.record.state, "claimed", "a later gate then puts it back in line");
			if (held) await a.hold(run.id);
			const res = await w.removeQueuedJob({ redis: w.redis, queue: q, job: await q.getJob(run.id), jobId: run.id });
			assert.deepEqual([res.ok, res.held, res.question, res.left], [true, held, "ended", undefined], label);
			const ended = await a.record();
			assert.deepEqual([ended.state, ended.closed.cause, ended.answer.text], ["withdrawn", "cancel", "The short one"], label);
			assert.ok((await w.redis.pttl(`run:question:q:${a.id}`)) > 0, "and it is kept no longer than any ended question");
			assert.equal(await a.indexed(), 0, label);
			assert.equal((await a.sweep()).requeued, 0, label);
			assert.equal(await q.getJob(run.id), undefined, `${label}: nothing is in line`);
			// A cancel sent twice changes nothing more.
			const again = await w.removeQueuedJob({ redis: w.redis, queue: q, job: run, jobId: run.id });
			assert.notEqual(again.ok && again.question, "ended again");
			assert.deepEqual(await a.record(), ended, `${label}: the second cancel leaves the record as it was`);
			// A run on the item starts, and its flow may ask the same thing again.
			assert.deepEqual(await a.pickup({ id: `${run.id}-new`, data: { ...a.item, flow: "review", trigger: { matched: { type: "label" } } }, timestamp: Date.now() }), { pass: true }, label);
			assert.equal((await a.ask("gh-asked-again")).role, "reopened", label);
		}
	}
});

test("a cancel of an answer no worker took ends its question too, where taking the answer back leaves it asking; an agent's cancel ends only an answered one", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const asking = await questionWorld(w, q);
	const a = await asking();
	const answer = await a.answerJob();
	const res = await w.removeQueuedJob({ redis: w.redis, queue: q, job: answer, jobId: answer.id });
	assert.deepEqual([res.ok, res.question, (await a.record()).state, (await a.record()).closed.cause], [true, "ended", "withdrawn", "cancel"]);
	// A worker that read the job before it went binds nothing and queues nothing.
	assert.equal((await a.pickup(answer)).refused, "question-superseded");
	assert.equal((await q.getJobs(["delayed", "waiting"])).length, 0);

	const b = await asking();
	const taken = await b.answerJob();
	const before = await b.record();
	assert.deepEqual((await w.removeQueuedJob({ redis: w.redis, queue: q, job: taken, jobId: taken.id, endQuestion: false })).question, undefined);
	assert.deepEqual(await b.record(), before, "the person is asked again");
	const agents = await b.answerJob();
	assert.equal((await w.removeQueuedJob({ redis: w.redis, queue: q, job: agents, jobId: agents.id, interventionOrigin: "agent" })).question, undefined);
	assert.deepEqual(await b.record(), before, "no agent takes a question back");
	const run = await b.answered();
	assert.equal((await w.removeQueuedJob({ redis: w.redis, queue: q, job: run, jobId: run.id, interventionOrigin: "agent" })).question, "ended");
	const { publicQuestion } = await import("../src/question-record.mjs");
	assert.deepEqual([(await b.record()).closed.cause, publicQuestion(await b.record()).closed.agent], ["cancel", true]);
	assert.equal((await b.sweep()).requeued, 0);

	// A job of an earlier answer: the question was asked again since, and waits on.
	const c = await asking();
	const old = await c.answerJob();
	assert.equal((await c.ask("gh-asked-later", { text: "Something else now?" })).role, "re-asked");
	assert.equal((await w.removeQueuedJob({ redis: w.redis, queue: q, job: old, jobId: old.id })).question, undefined);
	assert.deepEqual([(await c.record()).state, (await c.record()).generation], ["open", 2]);
	// Asked again in exactly the same words, the answer in line is still to that question (issue #1470), so its cancel ends it.
	const d = await asking();
	const still = await d.answerJob();
	await d.ask("gh-asked-the-same");
	assert.equal((await w.removeQueuedJob({ redis: w.redis, queue: q, job: still, jobId: still.id })).question, "ended");
});

test("a cancel and a worker taking the same run have one winner, over and over, and no answered or claimed question is left behind by the cancel", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const asking = await questionWorld(w, q);
	const { Worker } = await import("bullmq");
	const ran = new Set();
	const worlds = new Map();
	const worker = new Worker(q.name, async (job) => {
		const got = await worlds.get(job.id).pickup(job);
		if (got.continuation) {
			ran.add(job.id);
			await new Promise((resolve) => setTimeout(resolve, 40));
		}
		return got.refused ?? "ran";
	}, { connection: w.parseConnection(url, { forWorker: true }), concurrency: 8 });
	worker.on("error", () => {});
	w.cleanups.unshift(() => worker.close(true));
	await worker.waitUntilReady();
	let cancelled = 0;
	let left = 0;
	const moment = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 4));
	for (let round = 0; round < 40; round++) {
		const a = await asking();
		const run = await a.answered();
		worlds.set(run.id, a);
		const job = await q.getJob(run.id);
		// The worker takes it and the cancel asks within the same few milliseconds, whichever comes first.
		const [res] = await Promise.all([moment().then(() => w.removeQueuedJob({ redis: w.redis, queue: q, job, jobId: run.id })), moment().then(() => job.promote()).catch(() => {})]);
		for (let i = 0; i < 200 && ["active", "waiting"].includes(await q.getJobState(run.id)); i++) await new Promise((resolve) => setTimeout(resolve, 5));
		const now = await a.record();
		const winner = ran.has(run.id) ? "worker" : "cancel";
		if (res.ok) cancelled++;
		if (res.left !== undefined) left++;
		assert.equal(res.ok === true ? "cancel" : "worker", winner, `round ${round}: ${JSON.stringify(res)} / ${now.state}`);
		assert.equal(now.state, winner === "cancel" ? "withdrawn" : "claimed", `round ${round}`);
		assert.equal((await a.sweep()).requeued, 0, `round ${round}`);
	}
	t.diagnostic(`${cancelled} of 40 rounds were the cancel's, ${left} of them after a worker held the job`);
});

test("a run whose worker claimed the question before the cancel keeps both, and one cancelled before the claim starts nothing, whatever the cancel had read", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const asking = await questionWorld(w, q);
	const { Worker } = await import("bullmq");
	const worker = new Worker(q.name, null, { connection: w.parseConnection(url, { forWorker: true }), autorun: false });
	worker.on("error", () => {});
	w.cleanups.unshift(() => worker.close(true));
	for (const held of [false, true]) {
		for (const claims of [true, false]) {
			const label = `held ${held}, claims ${claims}`;
			const a = await asking();
			const run = await a.answered();
			if (held) await a.hold(run.id);
			const job = await q.getJob(run.id);
			await job.promote();
			const taken = await worker.getNextJob(`token-${run.id}`);
			assert.equal(taken.id, run.id, label);
			if (claims) assert.equal((await a.pickup(taken)).continuation.record.state, "claimed", label);
			// The cancel read the job waiting, just before the worker took it.
			const getState = job.getState.bind(job);
			let reads = 0;
			job.getState = () => (reads++ === 0 ? Promise.resolve("waiting") : getState());
			const stale = new Proxy(q, { get: (target, key) => (key === "getJob" ? async () => job : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
			const res = await w.removeQueuedJob({ redis: w.redis, queue: stale, job, jobId: run.id });
			if (claims) {
				assert.equal(res.ok, undefined, label);
				assert.deepEqual(held ? res : [res.notQueued, res.state], held ? { invalid: `job ${run.id} is no longer waiting -- it has already left the hold` } : [true, "active"], label);
				assert.equal(await w.redis.exists(w.jobKey(run.id)), held ? 1 : 0, "its hold is the worker's to clear");
				assert.equal((await a.record()).state, "claimed", label);
			} else {
				assert.deepEqual([res.ok, res.question, typeof res.left], [true, "ended", "string"], label);
				assert.equal((await a.pickup(taken)).refused, "question-superseded", label);
				assert.equal((await a.record()).state, "withdrawn", label);
			}
			await taken.moveToCompleted("done", `token-${run.id}`, false);
		}
	}
});

test("two cancels at once end one question once, and the sweep that read it before them starts nothing", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const asking = await questionWorld(w, q);
	const a = await asking();
	const run = await a.answered();
	const read = await a.record();
	const both = await Promise.all([0, 1].map(async () => w.removeQueuedJob({ redis: w.redis, queue: q, job: await q.getJob(run.id), jobId: run.id })));
	assert.ok(both.some((res) => res.ok && res.question === "ended"), JSON.stringify(both));
	assert.deepEqual([(await a.record()).state, (await a.record()).closed.cause], ["withdrawn", "cancel"]);
	// The sweep that read the question answered a moment before the cancel queues its run once more; that run refuses itself.
	const { continuationFields } = await import("../src/question-runtime.mjs");
	const late = await q.add("github", continuationFields(read), { jobId: run.id, delay: 600_000 });
	assert.equal((await a.pickup(late)).refused, "question-superseded");
});

test("a cancel whose question store gives no answer removes nothing, and one whose removal fails after the question ended stands", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const asking = await questionWorld(w, q);
	for (const held of [false, true]) {
		const a = await asking();
		const run = await a.answered();
		if (held) await a.hold(run.id);
		const silent = new Proxy(w.redis, { get: (target, key) => (key === "get" ? (name) => (String(name).startsWith("run:question:") ? new Promise(() => {}) : target.get(name)) : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
		const res = await w.removeQueuedJob({ redis: silent, queue: q, job: run, jobId: run.id, timeoutMs: 100 });
		assert.deepEqual([res.ok, res.cleared, res.questionUnread], [undefined, undefined, "no answer within 100 ms"], `held ${held}`);
		assert.equal(res.invalid, `job ${run.id} was not removed: whether the question it answers ended could not be read; cancel it again (no answer within 100 ms)`);
		assert.deepEqual([await q.getJobState(run.id), (await a.record()).state, await w.redis.exists(w.jobKey(run.id))], ["delayed", "answered", held ? 1 : 0], "nothing of it changed");

		// A worker's lock on the job, taken before its pickup read the question.
		await w.redis.set(q.toKey(`${run.id}:lock`), "a-worker", "PX", 60_000);
		const stood = await w.removeQueuedJob({ redis: w.redis, queue: q, job: run, jobId: run.id });
		assert.deepEqual([stood.ok, stood.held, stood.question], [true, held, "ended"]);
		assert.match(stood.left, /could not be removed because it is locked/);
		assert.equal((await a.pickup(run)).refused, "question-superseded", "the worker that held it starts nothing");
		await w.redis.del(q.toKey(`${run.id}:lock`));
		const then = await w.removeQueuedJob({ redis: w.redis, queue: q, job: run, jobId: run.id });
		assert.deepEqual([then.ok, then.question, then.left], [true, "ended", undefined], "a cancel after it takes the job out of line");
		assert.equal(await q.getJob(run.id), undefined);
	}
	// A question a newer release wrote cannot be ended here: the job goes, and what is not known is said.
	const n = await asking();
	const run = await n.answered();
	const key = `run:question:q:${n.id}`;
	await w.redis.set(key, JSON.stringify({ ...JSON.parse(await w.redis.get(key)), version: 99 }), "KEEPTTL");
	const res = await w.removeQueuedJob({ redis: w.redis, queue: q, job: run, jobId: run.id });
	assert.deepEqual([res.ok, res.question, await q.getJob(run.id)], [true, "unread", undefined]);
});

test("a comment that answered a question ends it when its own retry is cancelled, and never runs as an ordinary comment after that", { skip }, async (t) => {
	const w = await world(t);
	const q = w.queue();
	const asking = await questionWorld(w, q);
	const { questionKeys } = await import("../src/question-record.mjs");
	const a = await asking();
	const jobId = `gh-comment-${tail()}`;
	w.keys.add(questionKeys().decision(jobId));
	const comment = (body) => ({ ...a.item, flow: "review", trigger: { deliveryId: jobId, sender: { id: 5 }, matched: { index: 0, type: "comment", phrase: "@pi" }, comment: { body } } });
	const job = await q.add("github", comment("@pi the short one"), { jobId, delay: 600_000 });
	// Not bound yet: the comment is on the forge, whatever becomes of its job, and the question asks on.
	const waiting = await w.removeQueuedJob({ redis: w.redis, queue: q, job, jobId });
	assert.deepEqual([waiting.ok, waiting.question, (await a.record()).state], [true, undefined, "open"]);
	const retried = await q.add("github", comment("@pi the short one"), { jobId, delay: 600_000 });
	assert.equal((await a.pickup(retried)).answered.record.state, "answered");
	assert.equal((await w.removeQueuedJob({ redis: w.redis, queue: q, job: retried, jobId })).question, "ended");
	assert.equal((await a.sweep()).requeued, 0);
	assert.equal((await a.pickup(retried)).refused, "question-superseded");
	// Once its new run has claimed the question, the answer's own job ends nothing of it.
	const b = await asking();
	const answer = await b.answerJob();
	assert.equal((await b.pickup(answer)).answered.record.state, "answered");
	assert.equal((await b.pickup(await q.getJob((await b.record()).answer.continuation))).continuation.record.state, "claimed");
	assert.equal((await w.removeQueuedJob({ redis: w.redis, queue: q, job: answer, jobId: answer.id })).question, undefined);
	assert.equal((await b.record()).state, "claimed");
});

test("a cancelled reply to a saved conversation ends the question it was given to, through every door, and no other: never by the reply's flow, which is the comment trigger's", { skip }, async (t) => {
	const w = await world(t);
	const { runCancel } = await import("../src/cancel-cli.mjs");
	const { enqueueForgeJob } = await import("../src/queue.mjs");
	const { sessionKeyFor } = await import("../src/session-key.mjs");
	const { makeQuestionStore, questionId, questionKeys } = await import("../src/question-record.mjs");
	const q = w.queue();
	const store = makeQuestionStore({ redis: w.redis });
	const keys = questionKeys();
	const hold = async (jobId) => {
		w.keys.add(w.jobKey(jobId));
		w.held.add(jobId);
		await w.redis.hset(w.jobKey(jobId), "since", String(Date.now()));
		await w.redis.sadd(w.HELD_SET, jobId);
	};
	const cli = async (jobId) => {
		const out = [];
		const code = await runCancel(jobId, url, { write: (c) => out.push(c), errWrite: (c) => out.push(c), refusalFn: async () => null, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [], fleetQueueNamesFn: () => [], unionQueueNamesFn: () => [q.name] });
		assert.equal(code, 0, out.join(""));
		return out.join("").includes("the question it answers ended with it") ? "ended" : undefined;
	};
	const doors = {
		"the console's cancel": async (job) => (await w.removeQueuedJob({ redis: w.redis, queue: q, job, jobId: job.id })).question,
		"the console's and the panel's cancel of a held job": async (job) => { await hold(job.id); return (await w.removeQueuedJob({ redis: w.redis, queue: q, job, jobId: job.id })).question; },
		"pi-dispatch cancel": (job) => cli(job.id),
	};
	// As the console queues it: the comment trigger runs `fix`, whoever asked. `named` is whether the job says which question it
	// answers, which one an earlier release queued does not: that one answers what its conversation asked last.
	for (const named of [true, false]) for (const [door, cancel] of Object.entries(doors)) {
		const what = `${door}, ${named ? "named by the job" : "found by its session"}`;
		const item = { kind: "github", repo: `acme/cancel-${tail()}`, target: { type: "issue", number: 7 } };
		const session = sessionKeyFor(item);
		// Each asked at a moment of its own: the record's time is the store's clock.
		const ask = async (flow, key, sessionKey, ago) => {
			const id = questionId({ ...item, flow, key });
			w.keys.add(keys.record(id)).add(keys.item(item));
			w.cleanups.push(() => Promise.all([keys.open, keys.due, keys.check].map((name) => w.redis.zrem(name, id))));
			const at = Date.now() - ago;
			assert.equal((await makeQuestionStore({ redis: w.redis, now: () => at }).publish({ ...item, flow, key, cue: "input", options: "free-text", mode: "resume", sessionKey, host: "mini1", runId: `gh-${flow}-${key}`, at })).ok, true);
			return id;
		};
		// An older one of the reply's own flow in the same conversation, the one answered, and a newer one of the reply's flow
		// in another conversation on the item (a fork's).
		const older = await ask("fix", "older", session, 90_000);
		const ids = [await ask("triage", "which-way", session, 60_000), older, await ask("fix", "forked", `${session}.${"f".repeat(32)}`, 30_000)];
		// One asked later in the same conversation is told apart by the name alone.
		if (named) ids.push(await ask("review", "later", session, 20_000));
		const states = () => Promise.all(ids.map(async (id) => (await store.read(id)).record.state));
		assert.deepEqual(await states(), ids.map(() => "open"), what);
		const trigger = (id) => ({ event: "issue_comment", action: "created", deliveryId: id, sender: { id: null }, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "The short one", author_association: "OWNER" } });
		const add = async (consoleMeta) => {
			const { jobId } = await enqueueForgeJob(q, "github", { repo: item.repo, target: { ...item.target, title: "t", body: "b" }, flow: "fix", resume: true, parkedReply: true, trigger: trigger(`console-${tail()}`), ...(consoleMeta ? { console: consoleMeta } : {}) });
			return q.getJob(jobId);
		};
		const reply = await add({ by: "ops", ...(named ? { question: { id: ids[0], generation: 1 } } : {}) });
		assert.equal(reply.data.flow, "fix");
		assert.deepEqual(reply.data.console, { by: "ops", ...(named ? { question: { id: ids[0], generation: 1 } } : {}) });
		// A worker that holds the job runs it, and no pickup asks this record: so it ends only once the job is gone.
		await w.redis.set(q.toKey(`${reply.id}:lock`), "a-worker", "PX", 60_000);
		assert.equal((await w.removeQueuedJob({ redis: w.redis, queue: q, job: reply, jobId: reply.id })).raced, true, what);
		assert.deepEqual(await states(), ids.map(() => "open"), what);
		await w.redis.del(q.toKey(`${reply.id}:lock`));
		assert.equal(await cancel(reply), "ended", what);
		assert.deepEqual(await states(), ids.map((_, n) => (n === 0 ? "withdrawn" : "open")), what);
		assert.equal((await store.read(ids[0])).record.closed.cause, "cancel", what);
		await q.removeDeduplicationKey(reply.deduplicationId);
		const forge = await add(null);
		assert.equal(await cancel(forge), undefined, "a reply on the forge is its own comment there");
		assert.deepEqual(await states(), ids.map((_, n) => (n === 0 ? "withdrawn" : "open")), what);
	}
});

test("a cancelled reply whose question was asked again since, closed since, or is named as no question is, ends none of them; a job that names none whose record cannot be read says so", { skip }, async (t) => {
	const w = await world(t);
	const { sessionKeyFor } = await import("../src/session-key.mjs");
	const { questionKeys } = await import("../src/question-record.mjs");
	const q = w.queue();
	const asking = await questionWorld(w, q);
	const item = { kind: "github", repo: `acme/cancel-${tail()}`, target: { type: "issue", number: 7 } };
	const a = await asking({ ...item, flow: "review", mode: "resume", sessionKey: sessionKeyFor(item), host: "mini1", continueJob: undefined, queue: undefined });
	const { questionId } = await import("../src/question-record.mjs");
	const id = questionId({ ...item, flow: "review", key: "which-way" });
	w.keys.add(questionKeys().record(id)).add(questionKeys().item(item));
	w.cleanups.push(() => Promise.all(["open", "due", "check"].map((name) => w.redis.zrem(questionKeys()[name], id))));
	const reply = (question) => q.add("github", { ...item, flow: "fix", parkedReply: true, console: { by: "ops", ...(question === undefined ? {} : { question }) }, trigger: { matched: { index: 1, type: "comment" }, comment: { body: "x" } } }, { jobId: `gh-console-${tail()}`, delay: 600_000 });
	const cancel = async (job) => (await w.removeQueuedJob({ redis: w.redis, queue: q, job, jobId: job.id })).question;
	assert.equal(await cancel(await reply({ id, generation: 2 })), undefined, "another ask of it");
	assert.equal(await cancel(await reply({ id: "f".repeat(64), generation: 1 })), undefined, "a record that is gone");
	assert.equal((await a.store.read(id)).record.state, "open");
	// Nothing names it and the item's one record is a newer release's: whether it is the one is not known.
	const raw = await w.redis.get(questionKeys().record(id));
	const none = await reply();
	await w.redis.set(questionKeys().record(id), JSON.stringify({ ...JSON.parse(raw), version: 99 }));
	assert.equal(await cancel(none), "unread");
	await w.redis.set(questionKeys().record(id), raw);
	assert.equal(await cancel(await reply({ id: "x", generation: 1 })), "ended", "named as no question is, it answers its conversation's");
});

test("pi-dispatch cancel says when the question a job answered ended with it, when the job could not be taken out of line, and when nothing was said", { skip }, async (t) => {
	const w = await world(t);
	const { runCancel } = await import("../src/cancel-cli.mjs");
	const q = w.queue();
	const asking = await questionWorld(w, q);
	const cancel = async (jobId, over = {}) => {
		const out = [];
		const err = [];
		const code = await runCancel(jobId, url, { write: (c) => out.push(c), errWrite: (c) => err.push(c), refusalFn: async () => null, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [], fleetQueueNamesFn: () => [], unionQueueNamesFn: () => [q.name], ...over });
		return [code, out.join(""), err.join("")];
	};
	const said = "the question it answers ended with it, so pi does not go on. Run the work again, and it can ask again\n";
	const a = await asking();
	const run = await a.answered();
	assert.deepEqual(await cancel(run.id), [0, `${said}removed ${run.id} (delayed): it never ran; no record written\n`, ""]);
	assert.deepEqual([(await a.record()).closed.cause, (await a.sweep()).requeued], ["cancel", 0]);
	const b = await asking();
	const locked = await b.answered();
	await w.redis.set(q.toKey(`${locked.id}:lock`), "a-worker", "PX", 60_000);
	const [code, out] = await cancel(locked.id);
	assert.equal(code, 0);
	assert.ok(out.startsWith(`${said}cancelled ${locked.id}: it starts nothing. It could not be taken out of line (`) && out.endsWith("), so it refuses itself when a worker takes it\n"), out);
	await w.redis.del(q.toKey(`${locked.id}:lock`));
	const c = await asking();
	const unread = await c.answered();
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redisFn = (...args) => new Proxy(makeRedisClient(...args), { get: (target, key) => (key === "get" ? async (name) => { if (String(name).startsWith("run:question:")) throw Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT" }); return target.get(name); } : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
	const [failed, , why] = await cancel(unread.id, { redisFn });
	assert.equal(failed, 1);
	assert.ok(why.startsWith("error: Valkey at ") && why.endsWith(`did not say whether the question ${unread.id} answers ended (ETIMEDOUT), so the job was not removed. Run \`pi-dispatch cancel ${unread.id}\` again once Valkey answers\n`), why);
	assert.deepEqual([await q.getJobState(unread.id), (await c.record()).state], ["delayed", "answered"]);
});
