import assert from "node:assert/strict";
import { test } from "node:test";
import { ROADMAP_ASKS_MAX, ROADMAP_ASK_KEEP_MS, makeRoadmapAsks } from "../src/roadmap-asks.mjs";
import { roadmapKeys } from "../src/roadmap-store.mjs";

// Issue #1294: the asks' one write against a real Valkey: a Lua compare and set of one field, so the claim two hosts race
// for is measured here. Gated on VALKEY_TEST_URL (required in CI); each run writes a project id of its own and deletes it.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("roadmap-asks.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

test("an ask is claimed by one of two racing hosts, the key expires after its last write, and a full key takes no new ask (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const p = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const a = makeRedisClient(url, {});
	const b = makeRedisClient(url, {});
	t.after(async () => {
		await a.del(roadmapKeys(p).asks);
		a.disconnect();
		b.disconnect();
	});
	const now = Date.parse("2026-12-08T10:00:00Z");
	const one = makeRoadmapAsks({ redis: a, now: () => now });
	const two = makeRoadmapAsks({ redis: b, now: () => now });
	const added = await one.add(p, { kind: "make", member: "github:acme/web", title: "Retry exports on 429", body: null, lane: "next", position: null, by: "ops", role: "person" });
	assert.equal(added.outcome, "added");
	const ttl = Number(await a.pttl(roadmapKeys(p).asks));
	assert.ok(ttl > 0 && ttl <= ROADMAP_ASK_KEEP_MS, `the key expires after its last write (${ttl} ms)`);
	// Both hosts read it pending, and both try to swap in their claim: exactly one lands.
	const [row] = await one.rows(p);
	const claim = (host) => JSON.stringify({ ...row.ask, state: "taken", host, takenAt: new Date(now).toISOString() });
	const got = await Promise.all([one.swap(p, row.id, row.raw, claim("w1")), two.swap(p, row.id, row.raw, claim("w2"))]);
	assert.deepEqual(got.slice().sort(), ["lost", "swapped"], JSON.stringify(got));
	const [held] = await two.list(p);
	assert.equal(held.state, "taken");
	assert.equal(held.host, got[0] === "swapped" ? "w1" : "w2");
	// A swap from a value no longer held is lost; "" deletes.
	assert.equal(await one.swap(p, row.id, row.raw, ""), "lost");
	const [now0] = await one.rows(p);
	assert.equal(await one.swap(p, row.id, now0.raw, ""), "swapped");
	assert.deepEqual(await one.list(p), []);
	// At most ROADMAP_ASKS_MAX asks: the next one finds the key full and writes nothing.
	for (let i = 0; i < ROADMAP_ASKS_MAX; i += 1) assert.equal((await one.add(p, { kind: "add", ref: `github:acme/web#${i + 1}`, member: "github:acme/web", lane: "later", by: "ops", role: "person" })).outcome, "added");
	assert.equal((await two.add(p, { kind: "add", ref: "github:acme/web#99", member: "github:acme/web", lane: "later", by: "ops", role: "person" })).outcome, "full");
	assert.equal((await one.list(p)).length, ROADMAP_ASKS_MAX);
	// Settled asks make room: they are kept only to show their answer, so the oldest settled one goes for a new ask.
	const first = (await one.rows(p))[0];
	assert.equal(await one.swap(p, first.id, first.raw, JSON.stringify({ ...first.ask, state: "placed", settledAt: new Date().toISOString(), result: { ref: first.ask.ref } })), "swapped");
	const room = await two.add(p, { kind: "add", ref: "github:acme/web#98", member: "github:acme/web", lane: "later", by: "ops", role: "person" });
	assert.equal(room.outcome, "added", "the settled ask made room");
	const kept = await one.list(p);
	assert.equal(kept.length, ROADMAP_ASKS_MAX);
	assert.ok(!kept.some((x) => x.id === first.id), "the settled one went");
});
