import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { faultOf } from "../src/fault-reasons.mjs";
import { faultsOf, makeFaultStore } from "../src/fault-store.mjs";
import { freezingProxy } from "./helpers/freezing-proxy.mjs";

/** Issue #1580 (INT-FAULTS-KEY): the one shared value, on a real Valkey. */

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("fault-store tests REQUIRE VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "VALKEY_TEST_URL not set; the store needs a real Valkey";

/** This file's own key: the database is every file's. */
const key = `faults-test-${randomBytes(6).toString("hex")}`;
const clients = [];
async function client(to = url) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const at = new URL(to);
	at.pathname = "/0";
	const redis = makeRedisClient(at.toString());
	redis.on("error", () => {});
	clients.push(redis);
	return redis;
}
test.after(() => { for (const redis of clients) redis.disconnect(); });

const MIN = 60_000;
const SETTINGS = { runs: 3, firstMs: 30 * MIN, everyMs: 60 * MIN };
const stop = (n, more = {}) => ({ at: 1_800_000_000_000 + n * MIN, startedAt: 1_800_000_000_000 + n * MIN - 1, run: `r${n}`, job: `r${n}`, queue: "pi-jobs", task: `t${n}`, reason: "container-infra-exit", fault: faultOf({ reason: "container-infra-exit" }), good: false, began: true, cost: 5, said: null, facts: { machine: "m1", provider: "p", payer: "k" }, ...more });
const good = (n) => stop(n, { reason: null, fault: null, good: true });

test("issue #1580: two workers that see the third stop at once open one fault, and each end counts once", { skip }, async () => {
	const [a, b] = [await client(), await client()];
	await a.del(key);
	const stores = [a, b].map((redis) => makeFaultStore({ key, redis, settings: () => SETTINGS, now: () => 1_800_000_000_000 }));
	const did = await Promise.all(Array.from({ length: 12 }, (_, n) => stores[n % 2].ended(stop(n, { at: 1_800_000_000_000 + n }))));
	assert.equal(did.filter((one) => one?.opened).length, 1);
	const { ends, faults } = await stores[0].read();
	assert.deepEqual([ends.length, faults.length, faults[0].runs.length], [12, 1, 12]);
	assert.deepEqual((await stores[1].holds({ machine: "m1", provider: "p", payer: "k", automation: "any" })).id, faults[0].id);
	assert.equal(await stores[1].holds({ machine: "m2", provider: "p", payer: "k" }), null);
	assert.ok(await a.pttl(key) > 0);
});

test("issue #1580: of two workers that both want the try one has it, and a run that ends good closes it for both", { skip }, async () => {
	const [a, b] = [await client(), await client()];
	await a.del(key);
	let at = 1_800_000_000_000;
	const stores = [a, b].map((redis) => makeFaultStore({ key, redis, settings: () => SETTINGS, now: () => at }));
	for (let n = 0; n < 3; n++) await stores[0].ended(stop(n));
	const [{ id }] = await stores[1].open();
	at += 33 * MIN;
	const took = await Promise.all([0, 1, 0, 1].map((n, i) => stores[n].take(id, { run: `try${i}`, untilMs: MIN })));
	assert.equal(took.filter(Boolean).length, 1);
	const { trying } = (await stores[0].open())[0];
	assert.equal(await stores[1].endTry(id, { run: "another", said: "waited" }), false);
	assert.equal((await stores[1].ended({ ...good(40), run: trying.run })).closed.id, id);
	assert.deepEqual(await stores[0].open(), []);
	assert.equal(await stores[0].take(id, { run: "late", untilMs: MIN }), false);
	assert.equal(await stores[0].letGo(id, "alice"), false, "closed already");
	assert.equal(await stores[0].patch(id, (fault) => ({ runs: fault.runs.map((run) => ({ ...run, backAt: 1 })) })), true);
	assert.deepEqual((await stores[1].read()).faults[0].runs.map((run) => run.backAt), [1, 1, 1]);
	at += 8 * 24 * 60 * MIN;
	await stores[0].ended(stop(20_000));
	assert.equal((await stores[0].read()).faults.length, 0, "a week later it is gone");
});

test("issue #1580: off, a Valkey that is away and a value of a newer release all hold nothing and start no try", { skip, timeout: 30_000 }, async (t) => {
	const redis = await client();
	await redis.del(key);
	const off = makeFaultStore({ key, redis, settings: () => ({ ...SETTINGS, runs: 0 }) });
	assert.equal(await off.ended(stop(1)), null);
	assert.equal(await redis.exists(key), 0, "nothing is written");
	const store = makeFaultStore({ key, redis, settings: () => SETTINGS, now: () => 1_900_000_000_000 });
	for (let n = 0; n < 3; n++) await store.ended(stop(n));
	const [{ id, shared }] = await store.open();
	assert.equal(await off.holds(shared), null);
	assert.equal(await off.take(id, { run: "r", untilMs: 1, pressed: true }), false);
	const proxy = await freezingProxy(new URL(url));
	// Also where an assertion below fails: its open server would hold the file for ever.
	t.after(() => proxy.close?.());
	const logs = [];
	const away = makeFaultStore({ key, redis: await client(proxy.url ?? `redis://127.0.0.1:${proxy.port}`), settings: () => SETTINGS, now: () => 1_900_000_000_000, log: (event, fields) => logs.push([event, fields]), timeoutMs: 200 });
	assert.ok(await away.holds(shared));
	proxy.freeze();
	assert.equal(await away.holds(shared), null);
	assert.equal(await away.take(id, { run: "r", untilMs: 1 }), false);
	assert.equal(await away.ended(stop(9)), null);
	assert.ok(logs.every(([event, { code }]) => event === "fault_store" && code === "timeout") && logs.length === 3);
	await redis.hset(key, "n", "99", "body", JSON.stringify({ v: 2, ends: [], faults: [] }));
	assert.deepEqual([await store.holds(shared), await store.ended(stop(30)), await store.read()], [null, null, null]);
	assert.equal(JSON.parse(await redis.hget(key, "body")).v, 2, "and it is not written over");
	assert.equal(faultsOf("{"), null);
	await redis.del(key);
});
