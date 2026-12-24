/**
 * Issue #1240 (INT-COUNCIL-RECORD): the council store's contract and what only a real Valkey can say, its scripts and its TTLs.
 * Gated on VALKEY_TEST_URL; in CI PI_DISPATCH_REQUIRE_WORKER_TESTS=1 turns a missing URL into a hard failure. Each run keeps its
 * own key prefix.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Redis } from "ioredis";
import { COUNCIL_DECISIONS_KEPT, COUNCIL_DECISIONS_KEPT_MS, COUNCIL_ITEM_KEPT_MS, COUNCIL_KEPT_MS, makeCouncilStore } from "../src/council-record.mjs";
import { councilStoreContract, recordOf, TEXT } from "./helpers/council-store-contract.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("council-record.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

async function live() {
	const redis = new Redis(url, { maxRetriesPerRequest: 1 });
	const prefix = `test:council:${randomUUID()}:`;
	return { redis, prefix, close: async () => { const keys = await redis.keys(`${prefix}*`); if (keys.length > 0) await redis.del(...keys); await redis.quit(); } };
}

if (!skip) councilStoreContract(test, "Valkey", live);
else test("the council store's contract on Valkey", { skip }, () => {});

test("every key expires: a record and its text with the request, however often it is written, the day after three, decisions after ninety", { skip }, async () => {
	const { redis, prefix, close } = await live();
	try {
		const now = Date.now();
		const store = makeCouncilStore({ redis, prefix, now: () => now });
		const record = recordOf({ at: now });
		await store.open(record, { ...TEXT, item: { title: "T", body: "B", cut: false } }, { open: now + 1000, waiting: now + 1000 });
		const issue = await redis.pttl(`${prefix}i:${record.id}`);
		assert.ok(issue > COUNCIL_ITEM_KEPT_MS - 60_000 && issue <= COUNCIL_ITEM_KEPT_MS, `the issue goes first: ${issue}`);
		for (const key of [`r:${record.id}`, `t:${record.id}`]) { const left = await redis.pttl(`${prefix}${key}`); assert.ok(left > COUNCIL_KEPT_MS - 60_000 && left <= COUNCIL_KEPT_MS, key); }
		await redis.pexpire(`${prefix}r:${record.id}`, 50_000);
		await redis.pexpire(`${prefix}t:${record.id}`, 50_000);
		await store.update(record.id, (r) => ({ record: { ...r, state: "voting" }, hold: 10, count: 1, day: "2026-12-13", text: TEXT, decisions: [{ at: now, kind: "question", by: "person", choice: "per-key", ask: "x" }] }));
		const ttl = async (key) => redis.pttl(`${prefix}${key}`);
		for (const key of [`r:${record.id}`, `t:${record.id}`]) assert.ok((await ttl(key)) > 0 && (await ttl(key)) <= 50_000, `${key} keeps the time it had`);
		assert.ok((await ttl("day:api:2026-12-13")) > 2 * 86_400_000);
		const near = async (key, ms) => { const left = await ttl(key); assert.ok(left > ms - 60_000 && left <= ms, `${key} ${left}`); };
		await near("d:api", COUNCIL_DECISIONS_KEPT_MS);
		await near("p:api", COUNCIL_KEPT_MS);
	} finally {
		await close();
	}
});

test("earlier decisions are trimmed as they are written, and one past its time is not read while its set lives on", { skip }, async () => {
	const { redis, prefix, close } = await live();
	try {
		const now = Date.now();
		const store = makeCouncilStore({ redis, prefix, now: () => now });
		const record = recordOf({ at: now });
		await store.open(record, TEXT);
		const add = (at, ask) => store.update(record.id, (r) => ({ record: r, decisions: [{ at, kind: "question", by: "person", choice: "per-key", ask }] }));
		await add(now - COUNCIL_DECISIONS_KEPT_MS - 1, "old");
		assert.equal(await redis.zcard(`${prefix}d:api`), 0);
		for (let i = 0; i < COUNCIL_DECISIONS_KEPT + 4; i++) await add(now - i, `a${i}`);
		assert.equal(await redis.zcard(`${prefix}d:api`), COUNCIL_DECISIONS_KEPT);
		const later = makeCouncilStore({ redis, prefix, now: () => now + COUNCIL_DECISIONS_KEPT_MS - 10 });
		assert.equal((await later.decisions("api")).length, 10);
	} finally {
		await close();
	}
});

test("two workers holding at once never pass the day's cap between them", { skip }, async () => {
	const { redis, prefix, close } = await live();
	try {
		const now = Date.now();
		const store = makeCouncilStore({ redis, prefix, now: () => now });
		const ids = [];
		for (let i = 0; i < 20; i++) { const record = recordOf({ at: now }, `q${i}`); ids.push(record.id); await store.open(record, TEXT); }
		const answers = await Promise.all(ids.map((id) => store.update(id, (r) => ({ record: { ...r, state: "voting" }, hold: 300_000, dayLimit: 3_000_000, day: "2026-12-13" }))));
		assert.equal(answers.filter((a) => a.ok).length, 10);
		assert.equal(answers.filter((a) => a.capped).length, 10);
		assert.deepEqual(await store.day("api", "2026-12-13"), { held: 3_000_000, spent: 0, councils: 0 });
	} finally {
		await close();
	}
});
