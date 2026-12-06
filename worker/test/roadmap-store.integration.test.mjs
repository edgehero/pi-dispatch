import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { makeRoadmapStore, roadmapKeys } from "../src/roadmap-store.mjs";

// Issue #1254: the roadmap's store against a real Valkey: the compare-and-set is a Lua script and the lock SET NX PX, so
// the race between two writers is measured here. Gated on VALKEY_TEST_URL (required in CI); each run writes a project id
// of its own and deletes its keys.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("roadmap-store.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

test("a write compares the id it read, one of two racing writes lands, the audit row comes first, and a row that cannot be written applies nothing (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
  const { makeRedisClient } = await import("../src/connection.mjs");
  const p = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const a = makeRedisClient(url, {});
  const b = makeRedisClient(url, {});
  t.after(async () => {
    await a.del(...Object.values(roadmapKeys(p)));
    a.disconnect();
    b.disconnect();
  });
  const rows = [];
  const audit = { append: (row) => rows.push(row) };
  const one = makeRoadmapStore({ redis: a, audit, host: "a" });
  const two = makeRoadmapStore({ redis: b, audit, host: "b" });
  const first = { ...emptyRoadmap(p), lanes: { now: ["github:acme/web#1"], next: [], later: [], notPlanned: [] } };
  const now = Date.parse("2026-12-06T12:00:00Z");
  assert.deepEqual(await one.write(p, { roadmap: first, expectedId: null, writer: { kind: "person", name: "ops" }, row: { outcome: "applied" }, now }), { outcome: "applied", id: roadmapId(first) });
  assert.equal((await one.current(p)).id, roadmapId(first));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].from, null);
  // Two writes on one basis: exactly one lands; the other is stale or busy, and the stored roadmap is the winner's.
  const x = { ...first, why: { "github:acme/web#1": "x" } };
  const y = { ...first, why: { "github:acme/web#1": "y" } };
  const got = await Promise.all([one.write(p, { roadmap: x, expectedId: roadmapId(first), writer: { kind: "job" }, row: {}, now }), two.write(p, { roadmap: y, expectedId: roadmapId(first), writer: { kind: "job" }, row: {}, now })]);
  assert.equal(got.filter((r) => r.outcome === "applied").length, 1, JSON.stringify(got));
  const winner = got[0].outcome === "applied" ? x : y;
  assert.equal((await one.current(p)).id, roadmapId(winner));
  // A stale basis never overwrites, and the audit file says the write it announced did not apply.
  const before = rows.length;
  assert.deepEqual(await one.write(p, { roadmap: first, expectedId: roadmapId(first), writer: { kind: "job" }, row: {}, now }), { outcome: "stale" });
  assert.deepEqual(rows.slice(before).map((r) => r.outcome ?? "announced"), ["announced", "apply-failed"]);
  // The audit file is the record: a row that cannot be written leaves the roadmap as it was.
  const broken = makeRoadmapStore({ redis: a, audit: { append: () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); } } });
  await assert.rejects(broken.write(p, { roadmap: first, expectedId: roadmapId(winner), writer: { kind: "job" }, row: {}, now }), /full/);
  assert.equal((await one.current(p)).id, roadmapId(winner));
  assert.equal(await a.get(roadmapKeys(p).lock), null, "the lock is released after a failed write too");
  // Pins, the proposal, the last outcome and the log.
  await one.pin(p, "github:acme/web#1", "now");
  assert.deepEqual(await one.pins(p), { "github:acme/web#1": "now" });
  await one.unpin(p, "github:acme/web#1");
  assert.deepEqual(await one.pins(p), {});
  await one.setProposal(p, { basis: roadmapId(winner), roadmap: first });
  assert.equal((await one.proposal(p)).basis, roadmapId(winner));
  await one.clearProposal(p);
  assert.equal(await one.proposal(p), null);
  assert.ok((await one.log(p)).length >= 2);
  await a.set(roadmapKeys(p).roadmap, "{not json");
  assert.deepEqual(await one.current(p), { corrupt: true });
});

test("no project id's keys meet another's: the lock lives outside the roadmap prefix (#1254)", () => {
  const names = ["lock", "id", "proposal", "pins", "last", "log", "web"];
  const all = names.flatMap((p) => Object.values(roadmapKeys(p)));
  assert.equal(new Set(all).size, all.length, "every key of every project is its own");
});

test("a person's pin and the proposal's edit are audited first, an edit handed back the proposal it read writes nothing, and the facts survive the store (live Valkey, #1254)", { skip, timeout: 30_000 }, async (t) => {
  const { makeRedisClient } = await import("../src/connection.mjs");
  const p = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const redis = makeRedisClient(url, {});
  t.after(async () => {
    await redis.del(...Object.values(roadmapKeys(p)));
    redis.disconnect();
  });
  const rows = [];
  let failing = false;
  const audit = { append: (row) => { if (failing) throw new Error("disk full"); rows.push(row); } };
  const store = makeRoadmapStore({ redis, audit, host: "console" });
  const now = Date.parse("2026-12-06T12:00:00Z");
  await store.pin(p, "github:acme/web#1", "now", { by: "alice", now });
  assert.deepEqual(await store.pins(p), { "github:acme/web#1": "now" });
  assert.deepEqual(rows.at(-1), { at: "2026-12-06T12:00:00.000Z", project: p, outcome: "pinned", ref: "github:acme/web#1", lane: "now", writer: { kind: "person", by: "alice" } });
  // A pin whose row cannot be written is not set.
  failing = true;
  await assert.rejects(store.unpin(p, "github:acme/web#1", { by: "alice", now }), /disk full/);
  assert.deepEqual(await store.pins(p), { "github:acme/web#1": "now" });
  failing = false;
  await store.unpin(p, "github:acme/web#1", { by: "alice", now });
  assert.deepEqual(await store.pins(p), {});
  // The proposal's edit: kept, cleared, and left as it is (nothing written, nothing audited).
  await store.setProposal(p, { basis: null, roadmap: null, requests: [{ kind: "drop", ref: "github:acme/web#2", from: "later", to: "notPlanned" }], at: "2026-12-06T11:00:00.000Z" });
  const audited = rows.length;
  assert.equal((await store.editProposal(p, (held) => held, { row: { outcome: "dismissed" }, now })).outcome, "unchanged");
  assert.equal(rows.length, audited, "an edit that changes nothing is not audited");
  assert.equal((await store.editProposal(p, () => null, { row: { outcome: "dismissed", kind: "proposal" }, now })).outcome, "applied");
  assert.equal(await store.proposal(p), null);
  assert.equal(rows.at(-1).outcome, "dismissed");
  // Another write holding the lock: the edit is busy, and nothing changes.
  await redis.set(roadmapKeys(p).lock, "someone", "PX", 5_000);
  assert.equal((await store.editProposal(p, () => ({ x: 1 }))).outcome, "busy");
  // The collector's own proposal writes take the same lock, so they never land between a person's read and write.
  assert.equal((await store.setProposal(p, { x: 1 })).outcome, "busy");
  assert.equal((await store.clearProposal(p)).outcome, "busy");
  await redis.del(roadmapKeys(p).lock);
  assert.equal(await store.proposal(p), null);
  const facts = { at: "2026-12-06T12:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read" }], items: [{ ref: "github:acme/web#1", kind: "issue", blockedBy: [] }] };
  await store.setItems(p, facts);
  assert.deepEqual(await store.items(p), facts);
});
