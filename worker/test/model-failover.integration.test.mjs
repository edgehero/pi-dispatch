import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";

// The Lua compare-and-set is the concurrency boundary. A hand-rolled fake cannot establish its atomicity.
// Every key belongs to this test; no flush or scan touches another deployment sharing the test server.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("model-failover.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

test("model cooldown Lua keeps the longest concurrent reset and the real key's bounded TTL", { skip, timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { MODEL_COOLDOWN_MAX_MS, markModelCooldown, modelCooldownKey, readModelCooldown } = await import("../src/model-failover.mjs");
	const clients = Array.from({ length: 8 }, () => makeRedisClient(url, {}));
	t.after(() => clients.forEach((client) => client.disconnect()));
	const ref = `integration/m-${randomBytes(8).toString("hex")}`;
	const at = Date.UTC(2026, 9, 28, 12);
	try {
		const resets = [60_000, 120_000, MODEL_COOLDOWN_MAX_MS * 2, 30_000, 90_000, 10_000, 1_000, 1_800_000];
		await Promise.all(clients.map((client, i) => markModelCooldown(client, ref, { kind: "rate-limited", resetAt: at + resets[i] }, { now: () => at })));
		assert.deepEqual(await readModelCooldown(clients[0], ref, { now: () => at }), { ref, kind: "rate-limited", until: at + MODEL_COOLDOWN_MAX_MS });
		const ttl = await clients[0].pttl(modelCooldownKey(ref));
		assert.ok(ttl > 0 && ttl <= MODEL_COOLDOWN_MAX_MS, `bounded real TTL: ${ttl}`);
		assert.equal(await readModelCooldown(clients[0], ref, { now: () => at + MODEL_COOLDOWN_MAX_MS }), null, "expiry is judged by the injected clock too");
	} finally {
		await clients[0].del(modelCooldownKey(ref));
	}
});

test("a login's cooldown keeps its longest reset, and the hash lives as long as its last field (#1605)", { skip, timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { markModelCooldown, readModelCooldown, readModelCooldowns, modelCooldownKey } = await import("../src/model-failover.mjs");
	const { loginCooldownsKey } = await import("../src/model-cooldowns.mjs");
	const clients = Array.from({ length: 6 }, () => makeRedisClient(url, {}));
	t.after(() => clients.forEach((client) => client.disconnect()));
	const ref = `integration/m-${randomBytes(8).toString("hex")}`;
	const at = Date.UTC(2026, 11, 24, 12);
	const now = () => at;
	const mark = (client, login, ms) => markModelCooldown(client, ref, { kind: "rate-limited", resetAt: at + ms }, { now, login });
	try {
		await Promise.all([60_000, 3_600_000, 30_000, 90_000, 10_000, 1_000].map((ms, i) => mark(clients[i], "a", ms)));
		const [redis] = clients;
		assert.equal((await readModelCooldown(redis, ref, { now, login: "a" })).until, at + 3_600_000);
		assert.deepEqual([await readModelCooldown(redis, ref, { now, login: "b" }), await readModelCooldown(redis, ref, { now })], [null, null], "neither another login nor an API key");
		assert.equal(await redis.exists(modelCooldownKey(ref)), 0, "an earlier release reads none of it");
		await mark(redis, "b", 5_000);
		assert.ok(await redis.pttl(loginCooldownsKey(ref)) > 3_000_000, "a shorter one never ends a longer one's hash");
		await redis.hset(loginCooldownsKey(ref), "credit:b", JSON.stringify({ kind: "rate-limited", until: at + 5_000 }));
		await markModelCooldown(redis, ref, { kind: "overloaded", resetAt: at + 7_000 }, { now });
		assert.deepEqual((await readModelCooldowns(redis, [ref], { now })).map(({ login, until }) => [login ?? null, until - at]), [[null, 7_000], ["a", 3_600_000], ["b", 5_000]]);
		await markModelCooldown(redis, ref, { kind: "rate-limited", resetAt: at + 20_000 }, { now: () => at + 6_000, login: "c" });
		assert.deepEqual((await redis.hkeys(loginCooldownsKey(ref))).sort(), ["a", "c"], "what has passed is taken out");
	} finally {
		await clients[0].del(modelCooldownKey(ref), loginCooldownsKey(ref));
	}
});

test("attempt safety survives a long queue pause without a TTL and locks the previously selected fallback", { skip, timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { modelAttemptKey, readModelAttempt, selectFailoverJob, writeModelAttempt } = await import("../src/model-failover.mjs");
	const redis = makeRedisClient(url, {});
	t.after(() => redis.disconnect());
	const id = `integration:${randomBytes(8).toString("hex")}`;
	const at = Date.UTC(2026, 9, 28, 12);
	try {
		await writeModelAttempt(redis, id, { ref: "openai/fallback", safe: false, modelWhy: "fallback-cooldown" });
		assert.equal(await redis.pttl(modelAttemptKey(id)), -1, "a delayed retry can outlive any chosen TTL");
		assert.equal((await readModelAttempt(redis, id)).safe, false);
		const selection = await selectFailoverJob({ provider: "anthropic", model: "primary", models: ["anthropic/primary", "openai/fallback"], fallbackModels: ["openai/fallback"] }, {
			redis, id, retry: true, now: () => at + 90 * 24 * 60 * 60 * 1000, checkCandidate: async () => null,
		});
		assert.equal(selection.ref, "openai/fallback");
		assert.equal(selection.job.modelWhy, "fallback-cooldown");
	} finally {
		await redis.del(modelAttemptKey(id));
	}
});

test("a finished job's attempt gets a bounded expiry, a retry's write clears it, and finishing an absent key creates none (#812)", { skip, timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { readModelAttempt, writeModelAttempt } = await import("../src/model-failover.mjs");
	const { dropModelAttempt, finishModelAttempt, modelAttemptKey } = await import("../src/model-attempts.mjs");
	const { MODEL_ATTEMPT_FINISHED_TTL_MS } = await import("../src/retention.mjs");
	const redis = makeRedisClient(url, {});
	t.after(() => redis.disconnect());
	const id = `integration:${randomBytes(8).toString("hex")}`;
	const absent = `integration:${randomBytes(8).toString("hex")}`;
	try {
		await writeModelAttempt(redis, id, { ref: "openai/fallback", safe: false, modelWhy: "fallback-cooldown" });
		assert.equal(await redis.pttl(modelAttemptKey(id)), -1, "no expiry while a retry may come");
		await finishModelAttempt(redis, id);
		const ttl = await redis.pttl(modelAttemptKey(id));
		assert.ok(ttl > 0 && ttl <= MODEL_ATTEMPT_FINISHED_TTL_MS, `bounded: ${ttl}`);
		assert.equal((await readModelAttempt(redis, id)).ref, "openai/fallback", "still read until it expires");
		await writeModelAttempt(redis, id, { ref: "openai/fallback", modelWhy: "fallback-cooldown" });
		assert.equal(await redis.pttl(modelAttemptKey(id)), -1, "a retry's plain SET clears the expiry");
		await finishModelAttempt(redis, absent);
		assert.equal(await redis.exists(modelAttemptKey(absent)), 0, "PEXPIRE on an absent key creates nothing");
		await dropModelAttempt(redis, id);
		assert.equal(await redis.exists(modelAttemptKey(id)), 0, "a drop deletes it");
	} finally {
		await redis.del(modelAttemptKey(id), modelAttemptKey(absent));
	}
});
