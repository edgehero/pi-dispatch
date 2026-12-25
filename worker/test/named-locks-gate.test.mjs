import assert from "node:assert/strict";
import { test } from "node:test";
import { selectedLocks } from "../src/triggers.mjs";
import { makeInFlight, parseScopedLimits } from "../src/scoped-limits.mjs";
import { parseProjects } from "../src/projects.mjs";
import { LOCK_COMMENTS } from "../src/comment-tables.mjs";
import { holderOf, lockClaimKey, lockFactsKey, lockQueueKey, makeLockStore } from "../src/named-locks.mjs";
import { deferRecordOf, withDeferRecords } from "./helpers/defer-redis.mjs";

// Issue #1394 (`REQ-NAMED-LOCKS`): the pickup's named lock gate. Every job of every trigger that names the same lock runs
// one at a time, oldest first, on any host; a waiting job holds no other slot; the wait is a deferral that names the lock
// and its holder; it gives up after `PI_LOCK_WAIT_MAX_MS`; it fails closed. Most tests run the real lock store against a
// real Valkey, since its one Lua step is the mechanism; each uses lock names of its own.

let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`named lock gate tests are REQUIRED here but bullmq could not import.\n${importError}`);
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("named-locks-gate REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = !mod ? `bullmq not installed (node ${process.version} < 22.19.0); CI runs these` : false;
const skipLive = skip || (url ? false : "VALKEY_TEST_URL not set; the named lock gate's store checks skipped locally");

const T0 = Date.UTC(2026, 11, 10, 9, 3);
const SETTINGS = () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null });

function fakeRedis() {
	const redis = { incrCalls: 0 };
	redis.incr = async () => (redis.incrCalls++, 1);
	redis.decr = async () => 0;
	redis.expire = async () => {};
	return withDeferRecords(redis);
}

/** A BullMQ-shaped job made at `timestamp`, whose moveToDelayed records where it was deferred to. */
function spyJob(id, data, timestamp = T0) {
	const moves = [];
	return { job: { id, attemptsMade: 0, name: data.kind, data, timestamp, moveToDelayed: async (ts) => moves.push(ts) }, moves };
}
const deploy = (id, locks, more = {}, timestamp = T0) => spyJob(id, { kind: "github", repo: more.repo ?? "acme/commerce", target: { type: "issue", number: 1 }, flow: "deploy-check", trigger: { deliveryId: id, sender: { id: 1 } }, ...(locks ? { locks } : {}), ...more }, timestamp);

/**
 * One host's processor: its lock store as `host` on the shared clock, every container held open until the test lets it
 * end. `findLocks` reads the job's carried list, which is what the store sees whatever the live file adds.
 */
function host(name, { redis = fakeRedis(), clock, store, keeper = null, limits = [], projects = [], waitMaxMs = 2 * 3600 * 1000, findLocks, comments = [], runResult = () => ({ code: 0, aborted: false, turns: 3 }), running, checkFollowUp } = {}) {
	const seen = { started: [], records: [], logs: [] };
	const releases = new Map();
	const processor = mod.makeProcessor({
		cancelJob: () => {},
		stopContainer: () => {},
		redis,
		getSettings: SETTINGS,
		applyConcurrency: () => {},
		scopedLimits: () => limits,
		projects: () => projects,
		inFlight: makeInFlight(),
		now: () => clock.t,
		recordRun: (r) => seen.records.push(r),
		timeoutMs: 100000,
		findLocks: findLocks ?? ((data) => ({ locks: [...(data.locks ?? [])].sort() })),
		lockStore: store,
		lockKeeper: keeper,
		lockWaitMaxMs: () => waitMaxMs,
		deps: {
			mintToken: async () => "tok",
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async (ctx) => {
				const id = ctx.job?.trigger?.deliveryId ?? ctx.job?.id ?? "?";
				seen.started.push(id);
				running?.add(id);
				await new Promise((resolve) => releases.set(id, resolve));
				running?.delete(id);
				return runResult(id);
			},
			...(checkFollowUp && { checkFollowUp }),
			cleanup: async () => {},
			comment: async (_job, body) => comments.push(body),
			log: (event, fields) => seen.logs.push({ event, fields }),
		},
	});
	const untilStarted = async (id) => {
		while (!seen.started.includes(id)) await new Promise((r) => setImmediate(r));
	};
	const end = (id) => releases.get(id)?.();
	return { name, processor, seen, redis, untilStarted, end, comments };
}

async function liveWorld() {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const valkey = makeRedisClient(url);
	const clock = { t: T0 };
	const names = [];
	const lock = () => {
		const n = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		names.push(n);
		return n;
	};
	const store = (holderPrefix) => makeLockStore({ redis: valkey, holderPrefix, ttlMs: 35 * 60_000, now: () => clock.t });
	const done = async () => {
		for (const n of names) await valkey.del(lockClaimKey(n), lockQueueKey(n), lockFactsKey(n));
		await valkey.quit().catch(() => {});
	};
	return { valkey, clock, lock, store, done };
}

const deferred = (e) => e?.name === "DelayedError";

test("a held lock defers the next job, naming the lock and its holder, holding no project slot; it starts once the holder ends", { skip: skipLive }, async () => {
	const w = await liveWorld();
	try {
		const stack = w.lock();
		const projects = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "webshop", members: ["github:acme/commerce", "github:acme/platform"] }] }), "projects.json");
		const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: "project:webshop", concurrent: 1 }] }), "sl.json");
		const h = host("mini1", { clock: w.clock, store: w.store("mini1"), projects, limits });
		// The re-run on merged #578, in commerce, holds the lock: the deploy and its end-to-end tests.
		const first = deploy("gh-578", [stack]);
		const firstRun = h.processor(first.job, "tok", new AbortController().signal);
		await h.untilStarted("gh-578");
		assert.deepEqual(holderOf(await w.valkey.get(lockClaimKey(stack))), { host: "mini1", jobId: "gh-578" });
		h.end("gh-578");
		assert.equal((await firstRun).outcome, "completed");
		// A second holder, outside the project, so the project slot is free while the lock is not.
		const holder = deploy("gh-hold", [stack], { repo: "acme/other" });
		const holderRun = h.processor(holder.job, "tok", new AbortController().signal);
		await h.untilStarted("gh-hold");
		// The deploy after #580 merged, in platform, 40 minutes later: deferred, never refused.
		w.clock.t += 40 * 60_000;
		const second = deploy("gh-580", [stack], { repo: "acme/platform" });
		await assert.rejects(() => h.processor(second.job, "tok", new AbortController().signal), deferred);
		assert.deepEqual(second.moves, [w.clock.t + mod.SCOPE_BUSY_RECHECK_MS]);
		const record = deferRecordOf(h.redis, "gh-580");
		assert.equal(record.why, "lock-busy");
		assert.deepEqual([record.lock, record.holder, record.place, record.giveUpAt], [stack, "gh-hold", 1, w.clock.t + 2 * 3600 * 1000]);
		assert.equal(h.seen.started.includes("gh-580"), false);
		assert.equal(h.redis.incrCalls, 2, "the waiting job reserved nothing");
		assert.ok(h.seen.logs.some((l) => l.event === "lock_busy_deferred" && l.fields.lock === stack));
		// A job of the same project that names no lock runs while the deploy waits: the wait holds no project slot.
		const other = deploy("gh-plain", null, { repo: "acme/platform", flow: "fix" });
		const otherRun = h.processor(other.job, "tok", new AbortController().signal);
		await h.untilStarted("gh-plain");
		h.end("gh-plain");
		await otherRun;
		// The holder ends: the deploy takes the lock at its next pickup and runs.
		h.end("gh-hold");
		await holderRun;
		assert.equal(await w.valkey.get(lockClaimKey(stack)), null, "given back at the holder's end");
		const again = h.processor(second.job, "tok", new AbortController().signal);
		await h.untilStarted("gh-580");
		assert.deepEqual(holderOf(await w.valkey.get(lockClaimKey(stack))), { host: "mini1", jobId: "gh-580" });
		h.end("gh-580");
		assert.equal((await again).outcome, "completed");
		assert.equal(await w.valkey.get(lockClaimKey(stack)), null);
	} finally {
		await w.done();
	}
});

test("oldest first across two hosts: a freed lock goes to the job made first, whichever host asks first; a recovery takes its run's age", { skip: skipLive }, async () => {
	const w = await liveWorld();
	try {
		const stack = w.lock();
		const a = host("mini1", { clock: w.clock, store: w.store("mini1") });
		const b = host("mini2", { clock: w.clock, store: w.store("mini2") });
		const hold = deploy("gh-h", [stack]);
		const holdRun = a.processor(hold.job, "tok", new AbortController().signal);
		await a.untilStarted("gh-h");
		const young = deploy("gh-young", [stack], {}, T0 + 3000);
		const old = deploy("gh-old", [stack], {}, T0 + 1000);
		// A recovery queued now, of a run made before both: its run's age, not its own.
		const recovery = deploy("gh-r.r1", [stack], { recoveryOf: "gh-r", recovery: 1, recoveryOfCreatedAt: T0 + 500 }, T0 + 9000);
		await assert.rejects(() => b.processor(young.job, "tok", new AbortController().signal), deferred);
		await assert.rejects(() => a.processor(old.job, "tok", new AbortController().signal), deferred);
		await assert.rejects(() => b.processor(recovery.job, "tok", new AbortController().signal), deferred);
		// Each was first in line when it asked: the young job alone, then the old one ahead of it, then the recovery ahead of both.
		assert.deepEqual([deferRecordOf(b.redis, "gh-young").place, deferRecordOf(a.redis, "gh-old").place, deferRecordOf(b.redis, "gh-r.r1").place], [1, 1, 1]);
		a.end("gh-h");
		await holdRun;
		// The young job asks first on the other host, and still waits: older jobs are ahead of it.
		await assert.rejects(() => b.processor(young.job, "tok", new AbortController().signal), deferred);
		const youngRecord = deferRecordOf(b.redis, "gh-young");
		assert.equal(youngRecord.holder, null, "free, with older jobs ahead");
		assert.equal(youngRecord.place, 3);
		await assert.rejects(() => a.processor(old.job, "tok", new AbortController().signal), deferred);
		const recoveryRun = b.processor(recovery.job, "tok", new AbortController().signal);
		await b.untilStarted("gh-r.r1");
		b.end("gh-r.r1");
		await recoveryRun;
		const oldRun = a.processor(old.job, "tok", new AbortController().signal);
		await a.untilStarted("gh-old");
		a.end("gh-old");
		await oldRun;
	} finally {
		await w.done();
	}
});

test("two hosts, many arrivals: no two containers that hold one lock ever run at once", { skip: skipLive }, async () => {
	const w = await liveWorld();
	try {
		const stack = w.lock();
		const running = new Set();
		let overlap = 0;
		const hosts = ["mini1", "mini2"].map((name) => host(name, { clock: w.clock, store: w.store(name), running }));
		const pending = new Map(); // id -> { h, job }
		for (let i = 0; i < 8; i++) pending.set(`gh-${i}`, { h: hosts[i % 2], job: deploy(`gh-${i}`, [stack], {}, T0 + ((i * 7) % 8) * 1000).job });
		const finished = [];
		// Every round: each waiting job is picked up once, in a shuffled order; the one that starts runs to its end.
		for (let round = 0; round < 40 && pending.size > 0; round++) {
			const order = [...pending.keys()].sort(() => Math.random() - 0.5);
			for (const id of order) {
				const { h, job } = pending.get(id);
				const run = h.processor(job, "tok", new AbortController().signal);
				const started = await Promise.race([run.then(() => "ended", (e) => (deferred(e) ? "deferred" : Promise.reject(e))), h.untilStarted(id).then(() => "started")]);
				if (started !== "started") continue;
				if (running.size > 1) overlap++;
				h.end(id);
				await run;
				finished.push(id);
				pending.delete(id);
			}
			w.clock.t += 1000;
		}
		assert.equal(overlap, 0);
		assert.equal(finished.length, 8);
	} finally {
		await w.done();
	}
});

test("a second pickup of a running job on the same host waits, frees nothing, and another host's job still waits", { skip: skipLive }, async () => {
	// The review's finding: the holder was the job's, so a stalled job picked up again (or a retry beside a kept
	// container) was granted the running pickup's claim, and its deferral at the project slot deleted it.
	const w = await liveWorld();
	try {
		const stack = w.lock();
		const projects = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "p", members: ["github:acme/commerce"] }] }), "projects.json");
		const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: "project:p", concurrent: 1 }] }), "scoped-limits.json");
		const running = new Set();
		const a = host("mini1", { clock: w.clock, store: w.store("mini1"), projects, limits, running });
		const b = host("mini2", { clock: w.clock, store: w.store("mini2"), running });
		const first = deploy("gh-J", [stack]);
		const run1 = a.processor(first.job, "tok", new AbortController().signal);
		await a.untilStarted("gh-J");
		const claim = await w.valkey.get(lockClaimKey(stack));
		const again = deploy("gh-J", [stack]);
		await assert.rejects(() => a.processor(again.job, "tok", new AbortController().signal), deferred);
		assert.equal(deferRecordOf(a.redis, "gh-J").why, "lock-busy", "it waits for the lock like any other job");
		assert.equal(deferRecordOf(a.redis, "gh-J").holder, "gh-J", "held by its own first pickup");
		assert.equal(await w.valkey.get(lockClaimKey(stack)), claim, "the running pickup's claim is untouched");
		const other = deploy("gh-K", [stack], { repo: "acme/other" }, T0 + 1000);
		await assert.rejects(() => b.processor(other.job, "tok", new AbortController().signal), deferred);
		assert.deepEqual([...running], ["gh-J"], "never two containers that hold one lock");
		a.end("gh-J");
		await run1;
	} finally {
		await w.done();
	}
});

test("two locks are taken together or not at all: a held second leaves the first untaken", { skip: skipLive }, async () => {
	const w = await liveWorld();
	try {
		const [a, b] = [w.lock(), w.lock()].sort();
		const h = host("mini1", { clock: w.clock, store: w.store("mini1") });
		const holder = deploy("gh-b", [b]);
		const holderRun = h.processor(holder.job, "tok", new AbortController().signal);
		await h.untilStarted("gh-b");
		const both = deploy("gh-both", [b, a]);
		await assert.rejects(() => h.processor(both.job, "tok", new AbortController().signal), deferred);
		assert.equal(deferRecordOf(h.redis, "gh-both").lock, b);
		assert.equal(await w.valkey.get(lockClaimKey(a)), null, "the free first lock was not taken by halves");
		assert.ok((await w.valkey.zscore(lockQueueKey(a), "gh-both")) !== null, "and the job keeps its place in its line");
		h.end("gh-b");
		await holderRun;
	} finally {
		await w.done();
	}
});

test("past the wait limit the job ends lock-wait-expired, nothing reserved, out of the line, its comment naming the lock and holder", { skip: skipLive }, async () => {
	const w = await liveWorld();
	try {
		const stack = w.lock();
		const comments = [];
		const h = host("mini1", { clock: w.clock, store: w.store("mini1"), waitMaxMs: 60_000, comments });
		const holder = deploy("gh-h", [stack]);
		const holderRun = h.processor(holder.job, "tok", new AbortController().signal);
		await h.untilStarted("gh-h");
		const waiter = deploy("gh-w", [stack]);
		await assert.rejects(() => h.processor(waiter.job, "tok", new AbortController().signal), deferred);
		assert.equal(deferRecordOf(h.redis, "gh-w").giveUpAt, w.clock.t + 60_000);
		w.clock.t += 30_000;
		await assert.rejects(() => h.processor(waiter.job, "tok", new AbortController().signal), deferred, "not yet: counted from when it first met the lock");
		w.clock.t += 30_000;
		const reserved = h.redis.incrCalls;
		const result = await h.processor(waiter.job, "tok", new AbortController().signal);
		assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["policy", "lock-wait-expired", false]);
		assert.equal(h.redis.incrCalls, reserved, "nothing reserved");
		assert.equal(await w.valkey.zscore(lockQueueKey(stack), "gh-w"), null, "out of the line");
		assert.equal(comments.at(-1), `Gave up waiting for the lock \`${stack}\`, held by \`gh-h\`, after 1 minute (PI_LOCK_WAIT_MAX_MS). Not run.`);
		assert.equal(h.seen.records.at(-1).result.reason, "lock-wait-expired");
		h.end("gh-h");
		await holderRun;
	} finally {
		await w.done();
	}
});

test("the wait limit's comment says the limit in hours, minutes or seconds, and never names a host", async () => {
	const { lockWaitExpiredComment } = await import("../src/comment-tables.mjs");
	assert.equal(lockWaitExpiredComment({ lock: "s", holder: "gh-1", maxMs: 7_200_000 }), "Gave up waiting for the lock `s`, held by `gh-1`, after 2 hours (PI_LOCK_WAIT_MAX_MS). Not run.");
	assert.equal(lockWaitExpiredComment({ lock: "s", holder: null, maxMs: 90 * 60_000 }), "Gave up waiting for the lock `s`, with older jobs ahead of this one, after 90 minutes (PI_LOCK_WAIT_MAX_MS). Not run.");
	assert.equal(lockWaitExpiredComment({ lock: "s", holder: "gh-1", maxMs: 15_000 }), "Gave up waiting for the lock `s`, held by `gh-1`, after 15 seconds (PI_LOCK_WAIT_MAX_MS). Not run.");
	assert.equal(lockWaitExpiredComment({ lock: "s", holder: "gh-1", maxMs: 60_000 }), "Gave up waiting for the lock `s`, held by `gh-1`, after 1 minute (PI_LOCK_WAIT_MAX_MS). Not run.");
});

test("a lock store that cannot be asked makes the job wait, lock-busy with no holder; it never starts on a guess", { skip }, async () => {
	const clock = { t: T0 };
	const h = host("mini1", { clock, store: { take: async () => ({ fault: true }), leave: async () => {} } });
	const job = deploy("gh-1", ["stack"]);
	await assert.rejects(() => h.processor(job.job, "tok", new AbortController().signal), deferred);
	const record = deferRecordOf(h.redis, "gh-1");
	assert.deepEqual([record.why, record.lock, record.holder, record.place], ["lock-busy", "stack", null, undefined]);
	assert.deepEqual(h.seen.started, []);
	assert.equal(h.redis.incrCalls, 0);
	// And with no store at all, a job that names a lock waits too, naming none.
	const bare = host("mini1", { clock, store: null });
	await assert.rejects(() => bare.processor(deploy("gh-2", ["stack"]).job, "tok", new AbortController().signal), deferred);
	assert.equal(deferRecordOf(bare.redis, "gh-2").why, "lock-busy");
	// A job that names none runs without asking anything.
	const plain = host("mini1", { clock, store: null });
	const run = plain.processor(deploy("gh-3", null).job, "tok", new AbortController().signal);
	await plain.untilStarted("gh-3");
	plain.end("gh-3");
	assert.equal((await run).outcome, "completed");
});

test("a lock list no build reads is refused before anything is spent, with its comment; an unread file waits", { skip }, async () => {
	const clock = { t: T0 };
	for (const [answer, reason] of [[{ invalid: true }, "lock-invalid"]]) {
		const comments = [];
		const h = host("mini1", { clock, store: null, findLocks: () => answer, comments });
		const result = await h.processor(deploy("gh-1", ["stack"]).job, "tok", new AbortController().signal);
		assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["policy", reason, false]);
		assert.deepEqual(comments, [LOCK_COMMENTS[reason]]);
		assert.equal(h.redis.incrCalls, 0);
		assert.equal(h.seen.records.at(-1).result.reason, reason);
	}
	const h = host("mini1", { clock, store: null, findLocks: () => ({ unreadable: "invalid" }) });
	await assert.rejects(() => h.processor(deploy("gh-2", null).job, "tok", new AbortController().signal), deferred);
	const record = deferRecordOf(h.redis, "gh-2");
	assert.deepEqual([record.why, record.lock], ["lock-busy", undefined]);
	// A reader that throws is read as unread: the job waits.
	const thrower = host("mini1", { clock, store: null, findLocks: () => { throw new Error("boom"); } });
	await assert.rejects(() => thrower.processor(deploy("gh-3", null).job, "tok", new AbortController().signal), deferred);
});

test("a container whose stop did not take keeps its locks: they go to the keeper, never back to the store", { skip: skipLive }, async () => {
	const w = await liveWorld();
	try {
		const stack = w.lock();
		const kept = [];
		const keeper = { keep: (jobId, holds, meta) => kept.push({ jobId, locks: holds.map((h) => h.name), name: meta.name }) };
		const h = host("mini1", { clock: w.clock, store: w.store("mini1"), keeper, runResult: () => ({ code: 0, aborted: false, turns: 1, lingering: true }) });
		const job = deploy("gh-l", [stack]);
		const run = h.processor(job.job, "tok", new AbortController().signal);
		await h.untilStarted("gh-l");
		h.end("gh-l");
		await run.catch(() => {});
		assert.deepEqual(kept.map(({ jobId, locks }) => ({ jobId, locks })), [{ jobId: "gh-l", locks: [stack] }]);
		assert.equal(typeof kept[0].name, "string", "the container's name, for the runtime's gone check");
		assert.deepEqual(holderOf(await w.valkey.get(lockClaimKey(stack))), { host: "mini1", jobId: "gh-l" }, "still held");
	} finally {
		await w.done();
	}
});

test("a follow-up held for another job of its item gives back its lock, its place in line and its repository slot, so that job can have them (#1309)", { skip: skipLive }, async () => {
	const w = await liveWorld();
	try {
		const stack = w.lock();
		const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: "acme/commerce", concurrent: 1 }] }), "sl.json");
		let busy = true;
		const h = host("mini1", { clock: w.clock, store: w.store("mini1"), limits, checkFollowUp: async () => (busy ? { held: "busy" } : { ok: true }) });
		const run = (j) => h.processor(j.job, "tok", new AbortController().signal);
		const other = deploy("gh-other", [stack], { repo: "acme/platform" });
		const holding = run(other);
		await h.untilStarted("gh-other");
		// The follow-up is the older of the two, so it is first in line for the lock; a person's job of the same issue waits behind it.
		const followUp = { cause: "checks", try: 1, of: 3, pullRequest: 40, head: "c".repeat(40), checks: [{ name: "test", conclusion: "failure" }] };
		const sent = deploy("gh-follow-up-1", [stack], { followUp, trigger: { deliveryId: "gh-follow-up-1", sender: {}, matched: { index: 0, type: "label" } } }, T0 - 60_000);
		const person = deploy("gh-person", [stack]);
		await assert.rejects(run(sent), deferred);
		await assert.rejects(run(person), deferred);
		h.end("gh-other");
		await holding;
		await assert.rejects(run(person), deferred, "the older one is first in line");
		assert.equal(deferRecordOf(h.redis, "gh-person").why, "lock-busy");
		await assert.rejects(run(sent), deferred);
		assert.equal(deferRecordOf(h.redis, "gh-follow-up-1").why, "item-busy", "it had the lock, and waits for the person's job");
		assert.deepEqual([await w.valkey.get(lockClaimKey(stack)), await w.valkey.zscore(lockQueueKey(stack), "gh-follow-up-1")], [null, null]);
		const theirs = run(person);
		await h.untilStarted("gh-person");
		h.end("gh-person");
		assert.equal((await theirs).outcome, "completed");
		busy = false;
		const ours = run(sent);
		await h.untilStarted("gh-follow-up-1");
		h.end("gh-follow-up-1");
		assert.equal((await ours).outcome, "completed");
	} finally {
		await w.done();
	}
});

test("BY SHAPE: the lock gate sits after the host slot and before the folder, schedule, repo and project slots", { skip }, async () => {
	const { readFileSync } = await import("node:fs");
	const src = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	const at = (needle) => {
		const i = src.indexOf(needle);
		assert.notEqual(i, -1, needle);
		return i;
	};
	const gate = at("// THE NAMED LOCKS (issue #1394");
	assert.ok(at("if (!hostBound.slots.tryAcquire(HOST_SLOT_KEY, hostBound.limit()))") < gate);
	for (const later of ["if (!inFlight.tryAcquire(localWorkspace.key, 1))", "const cronForgeId = job.data?.cron === true", "if (!inFlight.tryAcquire(scope, ceiling))", "if (!inFlight.tryAcquire(projectRow.scope, projectRow.concurrent))"]) assert.ok(gate < at(later), later);
	// The one release gives the locks back after the scope holds and before the host slot, or to the keeper.
	assert.ok(at("const scopesReleased = releaseScopeHolds();") < at("const locksReleased = releaseLockHolds({ orphan });"));
	assert.ok(at("const locksReleased = releaseLockHolds({ orphan });") < at("hostBound.slots.release(HOST_SLOT_KEY);"));
	assert.match(src, /for \(const hold of \[\.\.\.lockHolds, \.\.\.scopeHolds, \.\.\.endpointHolds\]\)/, "renewed while the job runs");
});

test("two workers can start different repositories in either order, while both second jobs wait before spend", { skip: skipLive }, async () => {
	const w = await liveWorld();
	try {
		const hosts = ["mini1", "mini2"].map((id) => host(id, { clock: w.clock, store: w.store(id) }));
		const repos = ["acme/api", "acme/web"];
		for (const order of [repos, [...repos].reverse()]) {
			const run = { repositoryLock: { default: w.lock(), byRepo: { "github:acme/api": w.lock(), "github:acme/web": w.lock() } } };
			const pending = [];
			try {
				for (const [i, repo] of order.entries()) {
					const id = `gh-${order === repos ? 1 : 2}${i}`;
					const first = deploy(id, selectedLocks(run, repo), { repo });
					pending.push([hosts[i], id, hosts[i].processor(first.job, "tok", new AbortController().signal)]);
					await hosts[i].untilStarted(id);
				}
				for (const [i, repo] of order.entries()) {
					const other = hosts[1 - i];
					const before = other.redis.incrCalls;
					const id = `${pending[i][1]}-next`;
					const next = deploy(id, selectedLocks(run, repo), { repo });
					await assert.rejects(() => other.processor(next.job, "tok", new AbortController().signal), deferred);
					assert.equal(deferRecordOf(other.redis, id).holder, pending[i][1]);
					assert.equal(other.redis.incrCalls, before);
				}
			} finally {
				for (const [h, id, result] of pending) {
					h.end(id);
					await result;
				}
			}
		}
	} finally {
		await w.done();
	}
});

test("a run put to sleep on its question keeps its inbox until it wakes; one that nobody can write to has none (#1603)", async () => {
	for (const [steer, keys] of [[true, 3], [undefined, 0]]) {
		const redis = fakeRedis();
		const kept = [];
		const chain = { pexpire: (key, ms) => (kept.push([key, ms]), chain), exec: async () => kept.map(() => [null, 1]) };
		redis.multi = () => chain;
		const h = host("a", { redis, clock: { t: T0 }, store: null, findLocks: () => ({ locks: [] }), runResult: () => ({ code: 0, aborted: false, turns: 3, asleep: true }) });
		const { job } = deploy("gh-sleeps", [], steer ? { steer } : {});
		const run = h.processor(job, "tok", new AbortController().signal).catch(() => {});
		await h.untilStarted("gh-sleeps");
		h.end("gh-sleeps");
		await run;
		assert.deepEqual(kept.map(([, ms]) => ms), Array(keys).fill(3 * 86_400_000));
	}
});
