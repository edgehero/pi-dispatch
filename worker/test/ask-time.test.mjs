import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { ASKED_ENDED, askedKey, askedTtlMs, makeAskTimes } from "../src/ask-time.mjs";
import { ASKED_KEPT_MS, ASKED_UNTIL_MAX_MS, FORGE_JOB_RETENTION_MS } from "../src/retention.mjs";
import { withAskTimes } from "./helpers/ask-redis.mjs";

// Issue #1309 part 4 (INT-ASK-TIME-KEY): the two scripts and the read, on a real Valkey, and the same run over the fake
// the processor tests use, so the fake cannot answer what the scripts would not.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("ask time tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";
const NOW = Date.UTC(2026, 11, 13, 12);

async function clients(t) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	redis.on("error", () => {});
	const ids = [];
	t.after(async () => { if (ids.length > 0) await redis.del(...ids.map(askedKey)); await redis.quit(); });
	const id = (name) => { const made = `gh-${name}-${randomUUID()}`; ids.push(made); return made; };
	return { redis, id };
}

test("a join leaves the latest time on every job it joins and ends the joining one; a job that is ending takes none", { skip }, async (t) => {
	const { redis, id } = await clients(t);
	for (const [where, client] of [["valkey", redis], ["the fake", withAskTimes({})]]) {
		const asks = makeAskTimes({ redis: client, now: () => NOW });
		const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map(id);
		assert.deepEqual(await asks.read(a), { raw: "", at: null }, where);
		assert.equal(await asks.join({ jobId: b, holders: [a], askedAt: NOW + 5 }), true);
		assert.deepEqual([(await asks.read(a)).at, (await asks.read(b)).raw], [NOW + 5, ASKED_ENDED], where);
		// An older request joins later: the newer time stands.
		assert.equal(await asks.join({ jobId: c, holders: [a], askedAt: NOW }), true);
		assert.equal((await asks.read(a)).at, NOW + 5, where);
		// What joined the joining job goes on with it: `a` carries a newer time than its own when it joins `d`.
		assert.equal(await asks.join({ jobId: a, holders: [d], askedAt: NOW - 100 }), true);
		assert.deepEqual([(await asks.read(d)).at, (await asks.read(a)).raw], [NOW + 5, ASKED_ENDED], where);
		// `a` is ending now: nothing joins it, and a join to two jobs of which it is one writes neither.
		assert.equal(await asks.join({ jobId: e, holders: [d, a], askedAt: NOW + 900 }), false);
		assert.deepEqual([(await asks.read(d)).at, (await asks.read(e)).raw], [NOW + 5, ""], where);
	}
});

test("a job ends only over the value it was judged by", { skip }, async (t) => {
	const { redis, id } = await clients(t);
	for (const client of [redis, withAskTimes({})]) {
		const asks = makeAskTimes({ redis: client, now: () => NOW });
		const [a, b] = ["a", "b"].map(id);
		await asks.join({ jobId: b, holders: [a], askedAt: NOW });
		assert.equal(await asks.leave(a, ""), false, "a request joined since it was read");
		assert.equal((await asks.read(a)).at, NOW);
		assert.equal(await asks.leave(a, String(NOW)), true);
		assert.equal((await asks.read(a)).raw, ASKED_ENDED);
	}
});

test("a job that starts takes back its own `ended` and nothing else; a Start now is noted without ending anything", { skip }, async (t) => {
	const { redis, id } = await clients(t);
	for (const client of [redis, withAskTimes({})]) {
		const asks = makeAskTimes({ redis: client, now: () => NOW });
		const [a, b] = ["a", "b"].map(id);
		await asks.start(a);
		assert.equal((await asks.read(a)).raw, "");
		await asks.note(a, NOW);
		await asks.note(a, NOW - 5);
		await asks.start(a);
		assert.equal((await asks.read(a)).at, NOW, "the later time stands, and a start keeps it");
		await asks.join({ jobId: a, holders: [b], askedAt: NOW });
		await asks.note(a, NOW + 5);
		assert.equal((await asks.read(a)).raw, ASKED_ENDED, "a job that is ending is asked for no more");
		await asks.start(a);
		assert.equal((await asks.read(a)).raw, "");
	}
});

test("a time is kept a forge job's retention past the moment the job waits for, never shortened by a later join", { skip }, async (t) => {
	assert.equal(ASKED_KEPT_MS, FORGE_JOB_RETENTION_MS);
	assert.equal(askedTtlMs(null, NOW), ASKED_KEPT_MS);
	assert.equal(askedTtlMs(NOW + 1000, NOW), ASKED_KEPT_MS + 1000);
	assert.equal(askedTtlMs(NOW - 1000, NOW), ASKED_KEPT_MS, "a moment that has passed adds nothing");
	assert.equal(askedTtlMs(Date.UTC(9999, 0, 1), NOW), ASKED_KEPT_MS + ASKED_UNTIL_MAX_MS, "and the year 9999 adds one year");
	const { redis, id } = await clients(t);
	const asks = makeAskTimes({ redis, now: () => NOW });
	const [a, b, c] = ["a", "b", "c"].map(id);
	const far = 60 * 24 * 3600 * 1000;
	await asks.join({ jobId: b, holders: [a], askedAt: NOW, untilMs: NOW + far });
	await asks.join({ jobId: c, holders: [a], askedAt: NOW + 1 });
	const ttl = await redis.pttl(askedKey(a));
	assert.ok(ttl > far + ASKED_KEPT_MS - 60_000 && ttl <= far + ASKED_KEPT_MS, String(ttl));
	assert.equal(await redis.get(askedKey(a)), String(NOW + 1), "and the time is written whole, never in exponent form");
});

test("a value no writer here wrote, and an answer that is no answer, are faults and never a time", async () => {
	for (const raw of ["soon", "-1", "1.5", "1e12", "99999999999999999999"]) await assert.rejects(makeAskTimes({ redis: { get: async () => raw } }).read("gh-1"), /could not be read/, raw);
	await assert.rejects(makeAskTimes({ redis: { eval: async () => null } }).join({ jobId: "gh-1", holders: ["gh-2"], askedAt: NOW }), /could not be written/);
});
