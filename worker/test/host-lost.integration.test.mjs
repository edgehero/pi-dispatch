// Issue #1422: the wait of a lost job against a real queue and a real Valkey: the scripts, the retry and a person's cancel.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runCancel } from "../src/cancel-cli.mjs";
import { makeRedisClient, parseConnection } from "../src/connection.mjs";
import { liveUndatedJob } from "../src/deferred-gate.mjs";
import { makeItemBusy } from "../src/follow-up-start.mjs";
import { HOST_RETRY_HOSTS_KEY, cancelLost, hostRetryKey, jobIsLive, jobStateNow, lostClaimKey, lostJobsOf, lostWaitOf } from "../src/host-lost.mjs";
import { HOST_WELL_MS, makeHostOutage } from "../src/host-outage.mjs";
import { moveOne } from "../src/machine-queue.mjs";
import { makeQueue } from "../src/queue.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("host-lost integration requires VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";

async function bench() {
	const { Worker } = await import("bullmq");
	const tail = `${process.pid}-${Math.random().toString(16).slice(2)}`;
	const name = `pi-jobs@lost-${tail}`, host = `lost-${tail}`;
	const redis = makeRedisClient(url), q = makeQueue(parseConnection(url), { name });
	const b = { redis, q, name, host, up: false, at: 0, starts: 0, given: [], keys: new Set() };
	b.outage = makeHostOutage({
		redis, host, now: () => Date.now() + b.at, answers: async () => b.up, sleep: async () => {},
		containerOf: (job) => ({ name: `pi-job-${job.id}`, venue: "local" }), containerGone: async () => true, cutShort: async () => true,
		queueOf: () => q, giveUp: (job, _entry, why) => void b.given.push([job.id, why]),
	});
	b.w = new Worker(name, async () => { b.starts++; if (b.starts === 1) throw Object.assign(new Error("gone"), { name: "InfraRetry", reason: "container-exit-unknown", exitCode: 125, budgetReserved: true }); }, { connection: parseConnection(url), autorun: false, drainDelay: 0.2 });
	b.w.on("error", () => {});
	/** One job that fails its last attempt with Docker down, and waits. */
	b.lose = async (id, data = { kind: "local", folder: "/x" }, opts = {}) => {
		const lost = new Promise((resolve) => b.w.once("failed", async (job, err) => resolve(await b.outage.adopt(job, err))));
		// Its two attempts, as the queue counts them.
		const job = await q.add("local", data, { jobId: id, attempts: 2, ...opts });
		await redis.hset(q.toKey(id), "atm", "1");
		void b.w.run();
		assert.equal(await lost, true);
		b.keys.add(lostClaimKey(job));
		return q.getJob(id);
	};
	b.well = async () => { b.up = true; await b.outage.drain(); await b.outage.drain(); b.at += HOST_WELL_MS; await b.outage.drain(); };
	b.close = async () => {
		await b.w.close();
		await redis.del(hostRetryKey(host), `host:fault:${host}`, ...b.keys);
		await redis.srem(HOST_RETRY_HOSTS_KEY, host);
		await q.obliterate({ force: true });
		await q.close();
		redis.disconnect();
	};
	return b;
}

test("a job that had its one extra run has had it on the queue it is moved to as well", { skip }, async () => {
	const b = await bench();
	const there = makeQueue(parseConnection(url), { name: `${b.name}-new` }), other = `${b.host}-new`;
	try {
		const job = await b.lose("moved");
		await b.w.close();
		await b.well();
		assert.equal(await jobStateNow(b.q, job), "waiting", "given back, and not taken yet");
		assert.equal(await b.outage.slotKept(job), true);
		assert.equal(await moveOne(b.redis, b.q, there, job.id), "moved");
		const now = await there.getJob(job.id);
		const next = makeHostOutage({ redis: b.redis, host: other, answers: async () => false, sleep: async () => {}, containerOf: (j) => ({ name: `pi-job-${j.id}`, venue: "local" }), containerGone: async () => true, cutShort: async () => true, queueOf: () => there, giveUp: () => {} });
		assert.equal(await next.slotKept(now), true, "its run is counted once, there too");
		const lost = Object.assign(new Error("gone"), { name: "InfraRetry", reason: "container-exit-unknown", exitCode: 125, budgetReserved: true });
		assert.equal(await next.adopt(Object.assign(now, { attemptsMade: 3, processedOn: Date.now() - 60_000, finishedOn: Date.now() }), lost), false, "one extra run, not one for each machine");
	} finally {
		await b.redis.del(hostRetryKey(other), `host:fault:${other}`);
		await b.redis.srem(HOST_RETRY_HOSTS_KEY, other);
		await there.obliterate({ force: true });
		await there.close();
		await b.close();
	}
});

test("a lost job waits, reads as waiting to whoever asks, and runs once more", { skip }, async () => {
	const b = await bench();
	try {
		const job = await b.lose("a");
		assert.equal(await job.getState(), "failed");
		assert.equal(await jobStateNow(b.q, job), "waiting");
		const done = new Promise((resolve) => b.w.once("completed", resolve));
		await b.well();
		await done;
		assert.equal(b.starts, 2);
		assert.equal(await jobStateNow(b.q, await b.q.getJob("a")), "completed");
		assert.equal(await b.redis.hlen(hostRetryKey(b.host)), 0);
	} finally { await b.close(); }
});

test("pi-dispatch cancel ends the wait: the job runs no more, whenever its machine comes back", { skip }, async () => {
	const b = await bench();
	try {
		const job = await b.lose("b");
		const out = [], err = [];
		const seams = { write: (s) => out.push(s), errWrite: (s) => err.push(s), discoverQueues: async () => ({ names: [b.name] }) };
		assert.equal(await runCancel("b", url, seams), 0, err.join(""));
		assert.match(out.join(""), /^cancelled b: it waited for its machine, and does not run once more/);
		assert.equal((await lostWaitOf({ redis: b.redis, queue: b.name, job })).row.cancelled, true);
		await b.well();
		assert.deepEqual([b.given, b.starts], [[["b", "operator-cancel"]], 1]);
		assert.equal(await cancelLost({ redis: b.redis, queue: b.name, job }), null);
		assert.equal(await runCancel("b", url, seams), 1);
		assert.match(err.join(""), /job b is failed — nothing to cancel/);
	} finally { await b.close(); }
});

test("a first attempt the processor called off is retried by the queue no more, and once by its machine", { skip }, async () => {
	const b = await bench();
	try {
		await b.w.close();
		let starts = 0;
		b.w = new (await import("bullmq")).Worker(b.name, async (job) => { if (++starts > 1) return; job.discard(); throw Object.assign(new Error("gone"), { name: "InfraRetry", reason: "container-detached", exitCode: 125, budgetReserved: true }); }, { connection: parseConnection(url), autorun: false, drainDelay: 0.2 });
		b.w.on("error", () => {});
		const lost = new Promise((resolve) => b.w.once("failed", async (job, err) => resolve([Boolean(job.finishedOn), await b.outage.adopt(job, err)])));
		const job = await b.q.add("local", { kind: "local", folder: "/x" }, { jobId: "c", attempts: 2 });
		b.keys.add(lostClaimKey(job));
		void b.w.run();
		assert.deepEqual(await lost, [true, true]);
		assert.equal(await jobStateNow(b.q, job), "waiting");
		assert.equal(starts, 1);
		const done = new Promise((resolve) => b.w.once("completed", resolve));
		await b.well();
		await done;
		assert.deepEqual([starts, (await b.q.getJob("c")).attemptsMade], [2, 2]);
	} finally { await b.close(); }
});

test("its item is being worked while it waits, for whoever would start another run of it, and no longer once a person cancelled it", { skip }, async () => {
	const b = await bench();
	try {
		const dedupId = "acme/web#7:fix", item = new Set(["github:acme/web#7"]);
		const job = await b.lose("d", { kind: "github", repo: "acme/web", target: { type: "issue", number: 7 }, flow: "fix" }, { deduplication: { id: dedupId, ttl: 600_000 } });
		const dated = { id: "dated", deduplicationId: `${dedupId}#at` };
		const busy = makeItemBusy({ queues: async () => [b.q] });
		const asked = async () => [await jobIsLive(b.q, job), (await lostJobsOf(b.q)).map((j) => j.id), await busy(item), await liveUndatedJob({ queue: b.q, job: dated, dedupId })];
		assert.deepEqual(await asked(), [true, ["d"], true, "d"]);
		// Its window is long over as a rule: the wait itself says so.
		await b.redis.del(b.q.toKey(`de:${dedupId}`));
		assert.equal(await liveUndatedJob({ queue: b.q, job: dated, dedupId }), "d");
		assert.equal(await makeItemBusy({ queues: async () => [b.q], states: ["active"] })(item), false, "it does not run now");
		await cancelLost({ redis: b.redis, queue: b.name, job });
		assert.deepEqual(await asked(), [false, [], false, null]);
	} finally { await b.close(); }
});
