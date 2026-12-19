import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { namedLockChecks, readNamedLocks } from "../src/named-locks-doctor.mjs";
import { lockClaimKey, lockQueueKey } from "../src/named-locks.mjs";

// Issue #1394: doctor's lines for named locks (named-locks-doctor.mjs): each lock the file names, who holds it with its
// claim's time left and how many wait, a claim whose host publishes no live row, a claim no worker wrote, and a Valkey
// that could not be read. Nothing at all for a file that names no lock.

const LOCKS = [
	{ name: "test-stack", label: "label trigger #4" },
	{ name: "test-stack", label: 'cron "bench"' },
	{ name: "billing", label: "label trigger #4" },
];

test("a file that names no lock says nothing, and reads nothing", async () => {
	let read = 0;
	assert.deepEqual(await namedLockChecks({ locks: [], read: async () => (read++, {}) }), []);
	assert.equal(read, 0);
});

test("each lock: free, or held by a job on a host with its claim's time left and how many wait, naming its triggers", async () => {
	const checks = await namedLockChecks({
		locks: LOCKS,
		read: async (names) => (assert.deepEqual(names, ["billing", "test-stack"]), { billing: { holder: null, pttl: null, waiting: 0 }, "test-stack": { holder: "mini1#gh-578/0a1b", pttl: 34 * 60_000, waiting: 2 } }),
		liveHosts: ["mini1", "mini2"],
		selfName: "mini2",
	});
	assert.deepEqual(checks, [
		{ ok: true, label: "lock billing: free; named by label trigger #4" },
		{ ok: true, label: 'lock test-stack: held by gh-578 on mini1, 34 minutes left on its claim (renewed while it runs), 2 jobs waiting; named by label trigger #4, cron "bench"' },
	]);
});

test("a claim whose host publishes no live row is a warning, judged only where some host publishes one", async () => {
	const read = async () => ({ "test-stack": { holder: "mini3#gh-1/0a1b", pttl: 60_000, waiting: 1 } });
	const [stale] = await namedLockChecks({ locks: [LOCKS[0]], read, liveHosts: ["mini1"], selfName: "mini1" });
	assert.equal(stale.warn, true);
	assert.match(stale.label, /^lock test-stack: held by gh-1 on mini3, which publishes no live row, 1 minute left on its claim, 1 job waiting/);
	assert.match(stale.fix, /start the worker on mini3/);
	const [single] = await namedLockChecks({ locks: [LOCKS[0]], read, liveHosts: [], selfName: null });
	assert.equal(single.ok, true, "a single host publishes no row, so its own claims are not judged stale");
	const [own] = await namedLockChecks({ locks: [LOCKS[0]], read, liveHosts: ["mini1"], selfName: "mini3" });
	assert.equal(own.ok, true, "this host's own claim");
});

test("a claim no worker wrote, and a Valkey that could not be read, are warnings that say what a job does then", async () => {
	const [odd] = await namedLockChecks({ locks: [LOCKS[0]], read: async () => ({ "test-stack": { holder: "not-a-holder", pttl: 120_000, waiting: 0 } }) });
	assert.equal(odd.warn, true);
	assert.match(odd.label, /its claim holds a value no worker writes, so no job can take it for 2 minutes/);
	assert.match(odd.fix, new RegExp(lockClaimKey("test-stack")));
	for (const read of [async () => null, async () => { throw new Error("down"); }]) {
		const [down] = await namedLockChecks({ locks: LOCKS, read });
		assert.equal(down.warn, true);
		assert.equal(down.label, "the named locks (billing, test-stack) could not be read from Valkey: a job that names one waits until Valkey answers");
	}
});

const url = process.env.VALKEY_TEST_URL;
test("the read: each claim's holder and time left and its line's length, from the keys the store writes", { skip: url ? false : "VALKEY_TEST_URL not set" }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	const name = `t-${Date.now().toString(36)}-doctor`;
	try {
		await redis.set(lockClaimKey(name), "mini1#gh-9/0a1b", "PX", 120_000);
		await redis.zadd(lockQueueKey(name), 1, "gh-10", 2, "gh-11");
		const got = await readNamedLocks(redis, [name, `${name}-free`]);
		assert.equal(got[name].holder, "mini1#gh-9/0a1b");
		assert.ok(got[name].pttl > 100_000 && got[name].pttl <= 120_000);
		assert.equal(got[name].waiting, 2);
		assert.deepEqual(got[`${name}-free`], { holder: null, pttl: null, waiting: 0 });
	} finally {
		await redis.del(lockClaimKey(name), lockQueueKey(name));
		await redis.quit().catch(() => {});
	}
});

test("BY SHAPE: doctor says the locks in its fleet section, from the file's locked triggers, only where the file names one", () => {
	const src = readFileSync(new URL("../src/doctor.mjs", import.meta.url), "utf8");
	const fleet = src.indexOf('section("fleet");');
	const at = src.indexOf("namedLockChecks({ locks: lockedTriggers,");
	assert.ok(fleet > 0 && at > fleet && at < src.indexOf('section("dollars");', fleet), "in the fleet section");
	assert.match(src, /if \(!parseError && lockedTriggers\.length > 0\) \{/);
	assert.match(src, /lockedTriggers: entriesAsWritten\(triggers\)\.flatMap\(\(t, index\) => declaredRunLocks\(t\.run\)\.map\(/);
	assert.match(src, /"PI_LOCK_WAIT_MAX_MS"/, "the worker's wait limit is one of the keys doctor judges");
});
