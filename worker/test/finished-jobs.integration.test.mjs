import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * Issue #1594 on a real Valkey (`REQ-DEDUP-BY-DELIVERY-GUID`): BullMQ applies a finishing job's keep rule to the whole
 * completed or failed set, so a local job's day there forgot every delivery older than a day, and one sent again ran and
 * was paid again. Here a real Worker finishes the jobs, on a shared queue and on a host's own, and a delivery is sent
 * again after each kind of job that used to remove it; then the worker's own removal of local jobs, by id.
 *
 * A finished job is made old by moving its finish time back, its set's score and its hash's field together, which is all
 * BullMQ keeps of it. Queues have names of their own and are obliterated; nothing is flushed.
 */

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("finished-jobs.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "VALKEY_TEST_URL not set; the finished jobs integration skipped locally";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// What releases before this one queued: a local job's own time as the rule for the whole set, and a count of it.
const OLD_LOCAL = { removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } };
const OLD_COUNT = { removeOnComplete: { age: 31 * 86_400, count: 1 }, removeOnFail: { age: 31 * 86_400, count: 1 } };

async function until(fn, what) {
	const deadline = performance.now() + 10_000;
	for (;;) {
		if (await fn()) return;
		if (performance.now() > deadline) throw new Error(`timed out: ${what}`);
		await new Promise((r) => setTimeout(r, 15));
	}
}

async function world({ host = false, ruled = true } = {}) {
	const { Worker, UnrecoverableError } = await import("bullmq");
	const { makeRedisClient, parseConnection } = await import("../src/connection.mjs");
	const { ruleFinishedJobs } = await import("../src/bullmq-internals.mjs");
	const { finishedJobRule } = await import("../src/retention.mjs");
	const { startFinishedJobSweep } = await import("../src/finished-jobs.mjs");
	const producers = await import("../src/queue.mjs");
	const redis = makeRedisClient(url);
	const name = `pi-jobs-fj-${process.pid}-${Math.random().toString(36).slice(2, 9)}${host ? "@h1" : ""}`;
	const queue = producers.makeQueue(parseConnection(url), { name });
	const runs = [];
	const workers = [];
	const sweeps = [];
	/** The worker as createWorker builds it: this queue's consumer, with the rule (wiring.test.mjs holds that it has it). */
	const worker = (opts = {}) => {
		const w = new Worker(name, async (job) => {
			runs.push(job.id);
			if (job.data.task?.startsWith("fail") || job.data.repo === "acme/fail") throw new UnrecoverableError("failed for good");
			return { outcome: "completed" };
		}, { connection: parseConnection(url), maxStalledCount: 0, drainDelay: 0.05, autorun: false, ...opts });
		w.on("error", () => {});
		if (ruled) ruleFinishedJobs(w, finishedJobRule);
		workers.push(w);
		return w;
	};
	const key = (type) => queue.toKey(type);
	return {
		redis, queue, runs, worker, producers, key,
		start: (opts) => { const w = worker(opts); void w.run().catch(() => {}); return w; },
		ended: (id, state = "completed") => until(async () => (await redis.zscore(key(state), id)) !== null, `${id} ${state}`),
		has: async (id) => (await redis.exists(key(id))) === 1,
		/** This job ended `ms` ago, and the ten minutes in which its item's requests join it are over. */
		endedAgo: async (id, ms, state = "completed") => {
			const at = Date.now() - ms;
			assert.equal(await redis.zadd(key(state), "XX", "CH", at, id), 1, `${id} is in ${state}`);
			await redis.hset(key(id), "finishedOn", at);
			const window = await redis.hget(key(id), "deid");
			if (window) await redis.del(key(`de:${window}`));
		},
		sweep: (opts = {}) => {
			const s = startFinishedJobSweep({ redis, names: [name], intervalMs: 3_600_000, ...opts });
			sweeps.push(s);
			return s;
		},
		close: async () => {
			for (const s of sweeps) await s.close();
			for (const w of workers) await w.close(true).catch(() => {});
			for (const s of await queue.getJobSchedulers(0, -1, true)) await queue.removeJobScheduler(s.key).catch(() => {});
			await queue.obliterate({ force: true });
			await queue.close();
			await redis.quit();
		},
	};
}

const delivery = (deliveryId, repo) => ({ repo, target: { type: "issue", number: 7 }, flow: "fix", trigger: { event: "issues", deliveryId, sender: { id: 1 } } });
const local = (task) => ({ folder: "/srv/site", flow: "tidy", task });

// Each job that used to forget the deliveries: what puts it in line, and the id it ends under.
const ENDS = {
	"a local job": (w, task) => w.producers.enqueueLocalJob(w.queue, local(task)),
	"a local job queued before the upgrade": async (w, task) => (await w.queue.add("local", { kind: "local", ...local(task) }, { jobId: "local-old", attempts: 1, ...OLD_LOCAL })).id,
	"a job with a count, queued before the upgrade": async (w, task) => (await w.queue.add("merge-gate", { kind: "merge-gate", task }, { jobId: "merge-gate-old", attempts: 1, ...OLD_COUNT })).id,
	"a job with a bare number for its rule": async (w, task) => (await w.queue.add("local", { kind: "local", ...local(task) }, { jobId: "local-number", attempts: 1, removeOnComplete: 1, removeOnFail: 1 })).id,
};

for (const host of [false, true]) for (const state of ["completed", "failed"]) {
	test(`a delivery sent again is refused after another job ${state} in between, on ${host ? "a machine's own queue" : "the shared queue"}`, { skip }, async () => {
		const w = await world({ host });
		const task = state === "failed" ? "fail" : "tidy up";
		const fields = delivery("d-1594", state === "failed" ? "acme/fail" : "acme/web");
		try {
			w.start();
			const { jobId } = await w.producers.enqueueForgeJob(w.queue, "github", fields);
			await w.ended(jobId, state);
			for (const [what, add] of Object.entries(ENDS)) {
				await w.endedAgo(jobId, 30 * DAY, state);
				const id = await add(w, task);
				await w.ended(id, state);
				await w.producers.enqueueForgeJob(w.queue, "github", fields);
				assert.equal(await w.has(jobId), true, `after ${what}`);
				assert.notEqual(await w.redis.zscore(w.key(state), jobId), null, `after ${what}: still ended, not in line again`);
			}
			// A job behind them has run, so the deliveries sent again would have too.
			const last = await w.producers.enqueueLocalJob(w.queue, local("the last one"));
			await w.ended(last);
			assert.deepEqual(w.runs.filter((id) => id === jobId), [jobId], "the delivery ran once");
			// The forge jobs' own 31 days still end.
			await w.endedAgo(jobId, 31 * DAY + 1000, state);
			await w.ended(await w.producers.enqueueLocalJob(w.queue, local(`${task} again`)), state);
			await until(async () => !(await w.has(jobId)), "a forge job past its 31 days goes");
		} finally {
			await w.close();
		}
	});
}

test("the bug itself, on a worker without the rule: the delivery is forgotten after a day, and runs again", { skip }, async () => {
	const w = await world({ ruled: false });
	try {
		w.start();
		const { jobId } = await w.producers.enqueueForgeJob(w.queue, "github", delivery("d-1594", "acme/web"));
		await w.ended(jobId);
		await w.endedAgo(jobId, 2 * DAY);
		// What an earlier worker does with a job this release queued: nothing is lost, the rule is on the job.
		await w.ended(await w.producers.enqueueLocalJob(w.queue, local("new")));
		assert.equal(await w.has(jobId), true, "a job added by this release is harmless on an older worker too");
		await w.ended(await ENDS["a local job queued before the upgrade"](w, "tidy up"));
		assert.equal(await w.has(jobId), false);
		await w.producers.enqueueForgeJob(w.queue, "github", delivery("d-1594", "acme/web"));
		await until(() => w.runs.filter((id) => id === jobId).length === 2, "the delivery runs a second time");
	} finally {
		await w.close();
	}
});

test("a job that stalled, and was queued before the upgrade, forgets no delivery as it is failed", { skip }, async () => {
	const w = await world();
	try {
		const first = w.start({ stalledInterval: 150 });
		const { jobId } = await w.producers.enqueueForgeJob(w.queue, "github", delivery("d-1594", "acme/fail"));
		await w.ended(jobId, "failed");
		await w.endedAgo(jobId, 30 * DAY, "failed");
		await first.close();
		await w.queue.add("local", { kind: "local", ...local("stalls") }, { jobId: "local-stalls", attempts: 1, ...OLD_LOCAL });
		// A worker that took it and died: its lock runs out and nobody renews it.
		const dead = w.worker({ lockDuration: 100, skipLockRenewal: true });
		assert.equal((await dead.getNextJob("gone"))?.id, "local-stalls");
		w.start({ stalledInterval: 150 });
		await w.ended("local-stalls", "failed");
		assert.equal(w.runs.includes("local-stalls"), false, "failed without running");
		assert.equal(await w.has(jobId), true);
	} finally {
		await w.close();
	}
});

test("a schedule stored before the upgrade forgets no delivery, and stores its next run with the new rule", { skip }, async () => {
	const w = await world();
	try {
		const { jobId } = await w.producers.enqueueForgeJob(w.queue, "github", delivery("d-1594", "acme/web"));
		w.start();
		await w.ended(jobId);
		await w.endedAgo(jobId, 30 * DAY);
		await w.queue.upsertJobScheduler("nightly", { every: 300 }, { name: "local", data: { kind: "local", ...local("tick") }, opts: OLD_LOCAL });
		await until(() => w.runs.filter((id) => id.startsWith("repeat:nightly:")).length >= 2, "two ticks");
		assert.equal(await w.has(jobId), true);
		const [next] = await w.queue.getDelayed();
		assert.deepEqual([next.opts.removeOnComplete, next.opts.removeOnFail], [{ age: 2_678_400, own: 86_400 }, { age: 2_678_400, own: 604_800 }]);
	} finally {
		await w.close();
	}
});

test("the sweep removes a local job after its own time and nothing else, a page at a time", { skip }, async () => {
	const w = await world();
	try {
		const { finishedJobKept } = await import("../src/retention.mjs");
		const FORGE = { removeOnComplete: { age: 2_678_400 }, removeOnFail: { age: 2_678_400 } };
		const LOCAL = { removeOnComplete: finishedJobKept(86_400), removeOnFail: finishedJobKept(604_800) };
		const WATCH = { removeOnComplete: finishedJobKept(604_800), removeOnFail: finishedJobKept(604_800) };
		// id, its options, how it ended and how long ago, and whether it is still there after a sweep.
		const jobs = [
			["gh-old", FORGE, "completed", 30 * DAY, true],
			["gh-older", FORGE, "completed", 30.5 * DAY, true],
			["gl-old", FORGE, "failed", 30 * DAY, true],
			["local-a.r1", FORGE, "completed", 9 * DAY, true],
			["merge-gate-old", OLD_COUNT, "completed", 20 * DAY, true],
			["bare-number", { removeOnComplete: 5000, removeOnFail: 5000 }, "completed", 20 * DAY, true],
			["no-rule", {}, "completed", 20 * DAY, true],
			["local-late", LOCAL, "completed", DAY + 60_000, false],
			["local-young", LOCAL, "completed", DAY - 60_000, true],
			["local-before", OLD_LOCAL, "completed", DAY + 60_000, false],
			["repeat:nightly:1000", LOCAL, "completed", 2 * DAY, false],
			["local-fail-late", LOCAL, "failed", 7 * DAY + 60_000, false],
			["local-fail-young", LOCAL, "failed", 7 * DAY - 60_000, true],
			["local-fail-before", OLD_LOCAL, "failed", 8 * DAY, false],
			["watch-late", WATCH, "completed", 7 * DAY + 60_000, false],
			["watch-young", WATCH, "completed", 6 * DAY, true],
			["local-again", LOCAL, "failed", 20 * DAY, true],
		];
		const first = w.start();
		for (const [id, opts, state] of jobs) await w.queue.add("local", { kind: "local", ...local(state === "failed" ? "fail" : "ok") }, { jobId: id, attempts: 1, ...opts });
		for (const [id, , state] of jobs) await w.ended(id, state);
		await first.close();
		for (const [id, , state, ago] of jobs) await w.endedAgo(id, ago, state);
		await w.redis.rpush(w.key("local-late:logs"), "a line");
		// Put back in line by a person, long after it failed; and jobs in line, with a date, as a schedule's next run, or running.
		await (await w.queue.getJob("local-again")).retry("failed");
		await w.queue.add("local", { kind: "local" }, { jobId: "local-waits", timestamp: Date.now() - 20 * DAY, ...LOCAL });
		await w.queue.add("local", { kind: "local" }, { jobId: "local-first", priority: 3, timestamp: Date.now() - 20 * DAY, ...LOCAL });
		await w.queue.add("local", { kind: "local" }, { jobId: "local-dated", delay: 40 * DAY, timestamp: Date.now() - 20 * DAY, ...LOCAL });
		await w.queue.upsertJobScheduler("yearly", { pattern: "0 0 1 1 *" }, { name: "local", data: {}, opts: LOCAL });
		await w.queue.add("local", { kind: "local" }, { jobId: "local-runs", lifo: true, ...LOCAL });
		const holder = w.worker({ skipLockRenewal: true });
		await holder.waitUntilReady();
		const running = await holder.getNextJob("held");
		// A member of the set whose job waits: nothing writes it, and the sweep still must not take a waiting job's data.
		await w.redis.zadd(w.key("completed"), Date.now() - 20 * DAY, "local-waits");
		const live = async () => Promise.all([
			w.redis.lrange(w.key("wait"), 0, -1), w.redis.lrange(w.key("active"), 0, -1), w.redis.zrange(w.key("delayed"), 0, -1, "WITHSCORES"),
			w.redis.zrange(w.key("prioritized"), 0, -1, "WITHSCORES"), w.redis.zrange(w.key("repeat"), 0, -1, "WITHSCORES"),
		]);
		const before = await live();
		assert.ok(before.every((list) => list.length > 0), "each kind of live job is there");

		// Pages of two behind a head of forge jobs: the walk goes past what it leaves, over several ticks.
		const sweep = w.sweep({ page: 2, pages: 1 });
		let removed = 0;
		for (let i = 0; i < 12; i++) removed += await sweep.tick();
		assert.equal(removed, jobs.filter(([, , , , stays]) => !stays).length);
		for (const [id, , state, , stays] of jobs) {
			assert.equal(await w.has(id), stays, id);
			if (id !== "local-again") assert.equal((await w.redis.zscore(w.key(state), id)) !== null, stays, `${id} in ${state}`);
		}
		assert.equal(await w.redis.exists(w.key("local-late:logs")), 0, "its log lines go with it");
		assert.deepEqual(await live(), before, "every live job keeps its place, priority and time");
		for (const id of ["local-waits", "local-first", "local-dated", running.id]) assert.equal(await w.has(id), true, id);
		assert.equal(w.runs.length, jobs.length, "nothing was started");
	} finally {
		await w.close();
	}
});

test("two workers sweeping one queue together remove each job once and no other", { skip }, async () => {
	const w = await world();
	try {
		const { finishedJobKept } = await import("../src/retention.mjs");
		const first = w.start({ concurrency: 20 });
		const ids = Array.from({ length: 120 }, (_, i) => (i % 3 === 0 ? `gh-${i}` : `local-${i}`));
		await w.queue.addBulk(ids.map((id) => ({ name: "local", data: {}, opts: { jobId: id, removeOnComplete: id.startsWith("gh-") ? { age: 2_678_400 } : finishedJobKept(86_400) } })));
		await until(async () => (await w.redis.zcard(w.key("completed"))) === ids.length, "all ended");
		await first.close();
		for (const [i, id] of ids.entries()) await w.endedAgo(id, 3 * DAY - i * 1000);
		const pair = [w.sweep({ page: 7 }), w.sweep({ page: 7 })];
		let removed = 0;
		for (let i = 0; i < 12; i++) for (const n of await Promise.all(pair.map((s) => s.tick()))) removed += n;
		assert.equal(removed, 80);
		assert.deepEqual((await w.redis.zrange(w.key("completed"), 0, -1)).sort(), ids.filter((id) => id.startsWith("gh-")).sort());
	} finally {
		await w.close();
	}
});
