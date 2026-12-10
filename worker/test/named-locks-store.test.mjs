import assert from "node:assert/strict";
import { test } from "node:test";
import { RELEASE_IF_MINE, hash16, makeClaimSweeper, scopeSlotKey } from "../src/fleet-lease.mjs";
import { LOCK_HOLDER_HOST_RE, LOCK_HOLDER_JOB_RE, LOCK_PICKUP_RE, LOCK_PRUNE_MS, holderOf, lockClaimKey, lockClaimRows, lockFactsKey, lockQueueKey, makeLockKeeper, makeLockStore } from "../src/named-locks.mjs";
import { DEFER_HOST_RE, DEFER_ID_RE } from "../src/defer-reasons.mjs";

// Issue #1394: the lock store (`INT-NAMED-LOCK-KEYS`), against a real Valkey: the one Lua step is the mechanism, so a fake
// would test only itself. Every test uses lock names of its own and deletes its keys.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("named-locks-store REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "VALKEY_TEST_URL not set; the lock store check skipped locally";

async function world() {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	const clock = { t: 1_800_000_000_000 };
	const names = [];
	const name = () => {
		const n = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		names.push(n);
		return n;
	};
	const store = (host) => makeLockStore({ redis, holderPrefix: host, ttlMs: 60_000, now: () => clock.t });
	const done = async () => {
		for (const n of names) await redis.del(lockClaimKey(n), lockQueueKey(n), lockFactsKey(n));
		await redis.quit().catch(() => {});
	};
	return { redis, clock, name, store, done };
}

test("the keys: the claim is the scope slot of lock:<name>, the line and its facts hash the same; a holder reads back", () => {
	assert.equal(lockClaimKey("stack"), scopeSlotKey(hash16("lock:stack"), 0));
	assert.equal(lockQueueKey("stack"), `lock:q:${hash16("lock:stack")}`);
	assert.equal(lockFactsKey("stack"), `lock:w:${hash16("lock:stack")}`);
	assert.deepEqual(holderOf("build3#gh-9a41/0a1b2c3d4e5f"), { host: "build3", jobId: "gh-9a41" });
	for (const bad of ["#gh-1/ab", "build3#/ab", "build3", "bu ild#x/ab", "build3#gh-1", "build3#gh-1/", "build3#gh-1/XY", "build3#gh/1/ab", null, 7]) assert.equal(holderOf(bad), null, String(bad));
	assert.ok(LOCK_PICKUP_RE.test("0a1b2c3d4e5f"));
	assert.equal(LOCK_HOLDER_JOB_RE.source, DEFER_ID_RE.source, "the job id rule is the defer record's");
	assert.equal(LOCK_HOLDER_HOST_RE.source, DEFER_HOST_RE.source, "the host rule is the worker name's");
	assert.deepEqual(lockClaimRows(["b", "a", "b", "Bad"]), [{ hash: hash16("lock:b"), count: 1 }, { hash: hash16("lock:a"), count: 1 }]);
});

test("oldest first: only the head of the line may take a free lock, whoever asks first; places count from 1", { skip }, async () => {
	const w = await world();
	try {
		const lock = w.name();
		const a = w.store("mini1");
		const b = w.store("mini2");
		const held = await a.take(lock, { jobId: "gh-holder", score: 500 });
		assert.equal(held.granted, true);
		assert.deepEqual(holderOf(await w.redis.get(lockClaimKey(lock))), { host: "mini1", jobId: "gh-holder" });
		assert.equal(await w.redis.get(lockClaimKey(lock)), held.holds[0].holder);
		// Three wait, asking in an order that is not their age.
		const young = await b.take(lock, { jobId: "gh-young", score: 3000 });
		const old = await a.take(lock, { jobId: "gh-old", score: 1000 });
		const mid = await b.take(lock, { jobId: "gh-mid", score: 2000 });
		assert.deepEqual([young.granted, old.granted, mid.granted], [false, false, false]);
		assert.deepEqual(young.holder, { host: "mini1", jobId: "gh-holder" });
		assert.deepEqual([old.place, mid.place], [1, 2]);
		assert.equal(mid.head, "gh-old");
		await held.holds[0].release();
		// The young job asks first after the release: the lock is free, and still not its own.
		const again = await b.take(lock, { jobId: "gh-young", score: 3000 });
		assert.equal(again.granted, false);
		assert.equal(again.holder, null, "free, with an older job first in line");
		assert.equal(again.place, 3);
		const head = await a.take(lock, { jobId: "gh-old", score: 1000 });
		assert.equal(head.granted, true);
		assert.equal(await w.redis.zscore(lockQueueKey(lock), "gh-old"), null, "the head leaves the line once it holds the lock");
		assert.equal((await b.take(lock, { jobId: "gh-mid", score: 2000 })).place, 1);
	} finally {
		await w.done();
	}
});

test("exactly one of many asking at once for a free lock gets it, across two hosts", { skip }, async () => {
	const w = await world();
	try {
		const lock = w.name();
		const stores = [w.store("mini1"), w.store("mini2")];
		const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => stores[i % 2].take(lock, { jobId: `gh-${i}`, score: 1000 + i })));
		assert.equal(answers.filter((r) => r.granted).length, 1);
	} finally {
		await w.done();
	}
});

test("since: when the job first met the lock, kept on every ask and across a prune; the prune takes a silent waiter out", { skip }, async () => {
	const w = await world();
	try {
		const lock = w.name();
		const s = w.store("mini1");
		await s.take(lock, { jobId: "gh-holder", score: 1 });
		const first = await s.take(lock, { jobId: "gh-wait", score: 10 });
		assert.equal(first.since, w.clock.t);
		const met = w.clock.t;
		w.clock.t += 20_000;
		assert.equal((await s.take(lock, { jobId: "gh-wait", score: 10 })).since, met);
		await s.take(lock, { jobId: "gh-other", score: 20 });
		// gh-wait goes quiet past the prune age; the next step takes it out of the line, but keeps when it first met the lock.
		w.clock.t += LOCK_PRUNE_MS + 1;
		const other = await s.take(lock, { jobId: "gh-other", score: 20 });
		assert.equal(other.place, 1, "the silent waiter left the line");
		assert.equal(await w.redis.zscore(lockQueueKey(lock), "gh-wait"), null);
		const back = await s.take(lock, { jobId: "gh-wait", score: 10 });
		assert.equal(back.since, met, "a waiter a slow host took late keeps its wait");
		assert.equal(back.place, 1, "and its place by age");
		await s.leave(lock, "gh-wait");
		assert.equal(await w.redis.zscore(lockQueueKey(lock), "gh-wait"), null);
		assert.equal(await w.redis.hget(lockFactsKey(lock), "gh-wait"), null);
	} finally {
		await w.done();
	}
});

test("a second pickup of the same job never takes or frees the first pickup's claim; release and refresh act only on their own", { skip }, async () => {
	const w = await world();
	try {
		const lock = w.name();
		const s = w.store("mini1");
		const first = await s.take(lock, { jobId: "gh-1", score: 1 });
		assert.equal(first.granted, true);
		// The review's finding: a retry while a kept container still runs, or a stalled job picked up again, on the same
		// host. It is another pickup: it waits like any other job, and holds nothing it could give back.
		const second = await s.take(lock, { jobId: "gh-1", score: 1 });
		assert.equal(second.granted, false, "never granted the claim its first pickup holds");
		assert.deepEqual(second.holder, { host: "mini1", jobId: "gh-1" });
		await s.leave(lock, "gh-1");
		assert.equal(await w.redis.get(lockClaimKey(lock)), first.holds[0].holder, "its leaving frees nothing");
		assert.equal(await first.holds[0].refresh(), true);
		assert.ok((await w.redis.pttl(lockClaimKey(lock))) > 50_000);
		await w.redis.set(lockClaimKey(lock), "mini2#gh-2/abc");
		assert.equal(await first.holds[0].refresh(), false, "another holder's claim is not renewed");
		await first.holds[0].release();
		assert.equal(await w.redis.get(lockClaimKey(lock)), "mini2#gh-2/abc", "nor released");
		await w.redis.del(lockClaimKey(lock));
		await first.holds[0].release();
		assert.equal(await w.redis.get(lockClaimKey(lock)), null, "releasing twice frees nothing more");
	} finally {
		await w.done();
	}
});

test("several locks are taken all at once or not at all, and a job waiting for them keeps its place in every line", { skip }, async () => {
	const w = await world();
	try {
		const [a, b] = [w.name(), w.name()].sort();
		const s = w.store("mini1");
		const T = 1_000_000;
		const holdA = await s.take(a, { jobId: "x-a", score: T - 2 });
		const holdB = await s.take(b, { jobId: "x-b", score: T - 1 });
		const j = { jobId: "gh-j", score: T };
		const first = await s.take([a, b], j);
		assert.equal(first.granted, false);
		assert.equal(first.lock, a, "the first lock in name order that holds it back");
		assert.deepEqual(first.holder, { host: "mini1", jobId: "x-a" });
		assert.equal(await w.redis.zscore(lockQueueKey(b), "gh-j"), String(T), "in b's line too, though a stopped it");
		// a is given back while b is still held: J takes neither, and a younger job may not take a (J heads its line).
		await holdA.holds[0].release();
		const again = await s.take([a, b], j);
		assert.equal(again.granted, false);
		assert.equal(again.lock, b);
		assert.equal(await w.redis.get(lockClaimKey(a)), null, "a is not taken by halves");
		const young = await s.take(a, { jobId: "gh-young", score: T + 5 });
		assert.equal(young.granted, false, "a younger job does not jump J for a");
		// The review's scenario: J keeps asking for a minute and more; b's line still has J in it, at its age.
		w.clock.t += LOCK_PRUNE_MS + 1;
		await s.take([a, b], j);
		await holdB.holds[0].release();
		const yb = await s.take(b, { jobId: "gh-young-b", score: T + 9 });
		assert.equal(yb.granted, false, "nor for b");
		const got = await s.take([a, b], j);
		assert.equal(got.granted, true);
		assert.deepEqual(got.holds.map((h) => h.name), [a, b]);
		assert.equal(got.holds[0].holder, got.holds[1].holder, "one pickup holds both");
		for (const lock of [a, b]) assert.equal(await w.redis.zscore(lockQueueKey(lock), "gh-j"), null, "and it left every line");
		await s.leave([a, b], "gh-young");
		assert.equal(await w.redis.zscore(lockQueueKey(a), "gh-young"), null);
	} finally {
		await w.done();
	}
});

test("a worker's store measures on the server's clock, never its own: since and now come from Valkey", { skip }, async () => {
	const w = await world();
	try {
		const lock = w.name();
		const s = makeLockStore({ redis: w.redis, holderPrefix: "mini1", ttlMs: 60_000 });
		const serverMs = async () => {
			const [sec, usec] = await w.redis.time();
			return Number(sec) * 1000 + Math.floor(Number(usec) / 1000);
		};
		await s.take(lock, { jobId: "gh-holder", score: 1 });
		const before = await serverMs();
		// This host's clock an hour ahead for the one step: what the step stores must not move with it. (The one place a
		// test reaches for the global: the claim is that the store never reads it.)
		const realNow = Date.now;
		Date.now = () => realNow() + 3_600_000;
		let waiting;
		try {
			waiting = await s.take(lock, { jobId: "gh-wait", score: 2 });
		} finally {
			Date.now = realNow;
		}
		const after = await serverMs();
		assert.ok(waiting.since >= before && waiting.since <= after, `${waiting.since} within [${before}, ${after}]`);
		assert.ok(waiting.now >= waiting.since && waiting.now <= after);
		const [, seen] = (await w.redis.hget(lockFactsKey(lock), "gh-wait")).split(":").map(Number);
		assert.ok(seen >= before && seen <= after, "seen too, which the prune compares across hosts");
	} finally {
		await w.done();
	}
});

test("a fault answers closed, never granted; a timed-out take queues a compare-and-delete behind it", async () => {
	const evals = [];
	const failing = { eval: async () => Promise.reject(new Error("ECONNREFUSED")) };
	const logs = [];
	assert.deepEqual(await makeLockStore({ redis: failing, holderPrefix: "mini1", ttlMs: 1000, log: (e) => logs.push(e) }).take("stack", { jobId: "gh-1", score: 1 }), { fault: true });
	assert.deepEqual(logs, ["named_lock_unavailable"]);
	let landTake;
	const slow = {
		eval: (script, n, ...rest) => {
			evals.push(script === RELEASE_IF_MINE ? ["release", rest[0], rest[1]] : ["take"]);
			return script === RELEASE_IF_MINE ? Promise.resolve(1) : new Promise((resolve) => (landTake = resolve));
		},
	};
	assert.deepEqual(await makeLockStore({ redis: slow, holderPrefix: "mini1", ttlMs: 1000, timeoutMs: 20, pickupToken: () => "0abc" }).take(["db", "stack"], { jobId: "gh-1", score: 1 }), { fault: true });
	await new Promise((r) => setTimeout(r, 5));
	assert.deepEqual(evals, [["take"], ["release", lockClaimKey("db"), "mini1#gh-1/0abc"], ["release", lockClaimKey("stack"), "mini1#gh-1/0abc"]], "every claim the step may take, by this pickup's holder only");
	landTake([1, "1", "mini1#gh-1/0abc", 0, "", 0, "2"]);
	assert.deepEqual(await makeLockStore({ redis: { eval: async () => "junk" }, holderPrefix: "mini1", ttlMs: 1000 }).take("stack", { jobId: "gh-1", score: 1 }), { fault: true }, "an answer no step gives is a fault");
});

test("the boot sweep clears this host's lock claims only after a reaper that enumerated", { skip }, async () => {
	const w = await world();
	try {
		const [mine, theirs] = [w.name(), w.name()];
		await w.redis.set(lockClaimKey(mine), "mini1#gh-1/0a");
		await w.redis.set(lockClaimKey(theirs), "mini2#gh-2/0b");
		const sweep = makeClaimSweeper({ redis: w.redis, workerName: "mini1", keyFor: scopeSlotKey, rows: lockClaimRows([mine, theirs]), event: "lock_claims" });
		assert.deepEqual(await sweep({ reaped: false }), { swept: 0, skipped: true });
		assert.equal(await w.redis.get(lockClaimKey(mine)), "mini1#gh-1/0a");
		assert.deepEqual(await sweep({ reaped: true }), { swept: 1, skipped: false });
		assert.equal(await w.redis.get(lockClaimKey(mine)), null);
		assert.equal(await w.redis.get(lockClaimKey(theirs)), "mini2#gh-2/0b");
	} finally {
		await w.done();
	}
});

test("the keeper: a container not confirmed gone keeps its locks, renewed, until the runtime says it is gone", async () => {
	const clock = { t: 0 };
	const calls = [];
	let gone = false;
	const hold = (name, holder = "mini1#gh-1/01") => ({ name, holder, refresh: async () => calls.push(["refresh", name]), release: async () => calls.push(["release", name]) });
	const keeper = makeLockKeeper({ containerGone: async (name, venue, options) => (calls.push(["gone?", name, venue, options]), gone), refreshMs: 300_000, now: () => clock.t });
	keeper.keep("gh-1", [hold("a"), hold("b")], { name: "pi-job-gh-1", venue: { backend: "podman" }, killedClient: true });
	await keeper.tick();
	assert.deepEqual(calls, [["gone?", "pi-job-gh-1", { backend: "podman" }, { force: true }]], "asked with force for a killed client, nothing renewed yet");
	clock.t = 300_000;
	await keeper.tick();
	assert.deepEqual(calls.slice(1, 3), [["refresh", "a"], ["refresh", "b"]]);
	assert.deepEqual(keeper.list(), [{ jobId: "gh-1", locks: ["a", "b"], since: 0 }]);
	gone = null;
	await keeper.tick();
	assert.equal(calls.some(([k]) => k === "release"), false, "a runtime that cannot answer keeps the locks");
	gone = true;
	await keeper.tick();
	assert.deepEqual(calls.filter(([k]) => k === "release"), [["release", "a"], ["release", "b"]]);
	assert.deepEqual(keeper.list(), []);
	// Two pickups of one job kept at once (a retry beside a container not confirmed gone): neither replaces the other.
	keeper.keep("gh-2", [hold("a", "mini1#gh-2/01")], { name: "pi-job-gh-2" });
	keeper.keep("gh-2", [hold("b", "mini1#gh-2/02")], { name: "pi-job-gh-2" });
	assert.deepEqual(keeper.list().map((k) => k.locks), [["a"], ["b"]]);
});
