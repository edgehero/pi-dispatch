import assert from "node:assert/strict";
import { test } from "node:test";
import { decisionDigest } from "../src/roadmap-decisions.mjs";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { roadmapAskOf, roadmapRequestId } from "../src/roadmap-request.mjs";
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

test("who put each item of Now there is its own hash, written in the compare and set: an earlier release's writer never makes an item a person's (live Valkey, #1254)", { skip, timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { personsNow } = await import("../src/roadmap-store.mjs");
	const p = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const redis = makeRedisClient(url, {});
	t.after(async () => {
		await redis.del(...Object.values(roadmapKeys(p)));
		redis.disconnect();
	});
	const store = makeRoadmapStore({ redis, audit: { append() {} }, host: "a" });
	const now = Date.parse("2026-12-07T12:00:00Z");
	const lanes = (n) => ({ ...emptyRoadmap(p), lanes: { now: n, next: [], later: [], notPlanned: [] } });
	const A = (n) => `github:acme/web#${n}`;
	// A roadmap kept before this change: no hash, so every item of its Now is a person's.
	await redis.set(roadmapKeys(p).roadmap, JSON.stringify({ id: roadmapId(lanes([A(1)])), roadmap: lanes([A(1)]), at: "x", writer: { kind: "person" } }));
	await redis.set(roadmapKeys(p).id, roadmapId(lanes([A(1)])));
	assert.equal((await store.current(p)).placed, null);
	assert.deepEqual([...personsNow(await store.current(p), {}, ["reorder"])], [A(1)]);
	assert.deepEqual([...personsNow(await store.current(p), {}, ["into-now", "out-of-now"])], [], "nor a person's once the flow may fill Now (issue #1363)");
	// A job's edit: the hash is kept from here on, the staying item said by no record, the new one the job's.
	await store.write(p, { roadmap: lanes([A(1), A(2)]), expectedId: roadmapId(lanes([A(1)])), writer: { kind: "job", jobId: "gh-1" }, row: {}, now });
	assert.deepEqual((await store.current(p)).placed, { [A(1)]: "unrecorded", [A(2)]: "job" });
	assert.equal(JSON.parse(await redis.get(roadmapKeys(p).roadmap)).placed, undefined, "never inside the record, where an older writer would drop it");
	// An earlier release's writer: it sets the roadmap and its id, and leaves the hash alone. Its new item has no placer.
	const older = lanes([A(1), A(2), A(3)]);
	await redis.set(roadmapKeys(p).roadmap, JSON.stringify({ id: roadmapId(older), roadmap: older, at: "y", writer: { kind: "person" } }));
	await redis.set(roadmapKeys(p).id, roadmapId(older));
	assert.deepEqual([...personsNow(await store.current(p), {}, ["reorder"])], [A(1), A(2)], "the job's item stays the job's (which counts), and the older writer's is no one's");
	await store.write(p, { roadmap: lanes([A(1), A(2), A(3), A(4)]), expectedId: roadmapId(older), writer: { kind: "person", by: "ops" }, row: {}, now });
	assert.deepEqual((await store.current(p)).placed, { [A(1)]: "unrecorded", [A(2)]: "job", [A(3)]: "unknown", [A(4)]: "person" });
	// A person's order inside Now leaves the job's item the job's (issue #1363).
	const touched = lanes([A(2), A(1), A(3), A(4)]);
	await store.write(p, { roadmap: touched, expectedId: roadmapId(lanes([A(1), A(2), A(3), A(4)])), writer: { kind: "person", by: "ops" }, row: {}, now, touched: [A(2)] });
	assert.equal((await store.current(p)).placed[A(2)], "job");
	// Drive's claims: an item that leaves Now keeps its claim, so no Undo pays twice; somebody's own move into Now from
	// another lane frees it in the write's own script, and an Undo or the flow's move does not.
	await redis.hset(roadmapKeys(p).claims, A(2), "{\"d\":\"x\",\"q\":true}", A(1), "{\"d\":\"y\",\"q\":true}");
	const without2 = lanes([A(1), A(3), A(4)]);
	await store.write(p, { roadmap: without2, expectedId: roadmapId(touched), writer: { kind: "job", jobId: "gh-2" }, row: {}, now });
	const claimed = async () => Object.keys(await redis.hgetall(roadmapKeys(p).claims)).sort();
	assert.deepEqual(await claimed(), [A(1), A(2)]);
	const back2 = lanes([A(1), A(3), A(4), A(2)]);
	await store.write(p, { roadmap: back2, expectedId: roadmapId(without2), writer: { kind: "person", by: "ops" }, row: {}, now, touched: [A(2)], back: true });
	assert.deepEqual([(await store.current(p)).placed[A(2)], await claimed()], ["job", [A(1), A(2)]]);
	await store.write(p, { roadmap: without2, expectedId: roadmapId(back2), writer: { kind: "roadmap-job", jobId: "r-1" }, row: {}, now });
	await store.write(p, { roadmap: back2, expectedId: roadmapId(without2), writer: { kind: "roadmap-job", jobId: "r-1" }, row: {}, now });
	assert.deepEqual([(await store.current(p)).placed[A(2)], await claimed()], ["roadmap-job", [A(1), A(2)]]);
	await store.write(p, { roadmap: without2, expectedId: roadmapId(back2), writer: { kind: "roadmap-job", jobId: "r-1" }, row: {}, now });
	await store.write(p, { roadmap: back2, expectedId: roadmapId(without2), writer: { kind: "person", by: "ops" }, row: {}, now, touched: [A(2)] });
	assert.deepEqual([(await store.current(p)).placed[A(2)], await claimed()], ["person", [A(1)]]);
	await store.write(p, { roadmap: without2, expectedId: roadmapId(back2), writer: { kind: "job", jobId: "gh-2" }, row: {}, now });
	// Now emptied: the hash stays (its `_v`), so nothing later reads as kept before this change.
	await store.write(p, { roadmap: lanes([]), expectedId: roadmapId(without2), writer: { kind: "resident", name: "r" }, row: {}, now });
	assert.deepEqual((await store.current(p)).placed, {});
	assert.deepEqual(await claimed(), [A(1)], "still remembered, so an Undo starts nothing");
});

test("what was chosen for each request a change settles is kept beside the roadmap, by a role and no name, and goes after 35 days (#1242, live Valkey)", { skip, timeout: 30_000 }, async (t) => {
  const { makeRedisClient } = await import("../src/connection.mjs");
  const p = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const a = makeRedisClient(url, {});
  t.after(async () => {
    await a.del(...Object.values(roadmapKeys(p)).filter((key) => typeof key === "string"));
    a.disconnect();
  });
  const store = makeRoadmapStore({ redis: a, audit: { append: () => {} }, host: "a" });
  const request = (n) => ({ kind: "into-now", ref: `github:acme/web#${n}`, from: "next", to: "now", why: "a private reason" });
  const id = (n) => roadmapRequestId(p, roadmapAskOf(request(n)));
  const without = (n) => (held) => { const requests = held.requests.filter((r) => r.ref !== `github:acme/web#${n}`); return requests.length > 0 ? { ...held, requests } : null; };
  const now = Date.parse("2026-12-13T12:00:00Z");
  await store.setProposal(p, { basis: "b", roadmap: null, requests: [1, 2, 3].map(request) });
  assert.deepEqual(await store.answers(p), []);
  await store.editProposal(p, without(1), { now, answered: { choice: "apply", by: "person" } });
  await store.editProposal(p, without(2), { now: now + 1, answered: { choice: "keep", by: "agent" } });
  // A change that says nothing of who chose (the flow's own next update), and one that settled nothing, leave no word.
  await store.setProposal(p, { basis: "b", roadmap: null, requests: [request(3), request(4)] });
  await store.editProposal(p, (held) => ({ ...held, at: "x" }), { now: now + 2, answered: { choice: "keep", by: "person" } });
  assert.deepEqual(await store.answers(p), [{ id: id(2), choice: "keep", by: "agent", at: now + 1 }, { id: id(1), choice: "apply", by: "person", at: now }]);
  await store.editProposal(p, () => null, { now: now + 3, answered: { choice: "keep", by: "person" } });
  assert.deepEqual((await store.answers(p)).filter((row) => row.at === now + 3).map((row) => row.id).sort(), [id(3), id(4)].sort(), "the whole of it dropped is each of them kept as it was");
  assert.ok(!(await a.zrange(roadmapKeys(p).answers, 0, -1)).join().includes("private"), "no reason and no reference");
  assert.ok((await a.pttl(roadmapKeys(p).answers)) > 34 * 86_400_000);
  // A word it does not know is no answer, and one past its time goes with the next.
  await store.setProposal(p, { basis: "b", roadmap: null, requests: [request(5), request(6)] });
  await store.editProposal(p, without(5), { now: now + 4, answered: { choice: "perhaps", by: "person" } });
  assert.equal((await store.answers(p)).length, 4);
  await store.editProposal(p, without(6), { now: now + 36 * 86_400_000, answered: { choice: "apply", by: "person" } });
  assert.deepEqual((await store.answers(p)).map((row) => row.id), [id(6)]);
});

test("issue #1573: a person's decision under the roadmap's lock: the row first, the settled answer with it, one of two racing answers, and the one before it back at an Undo (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
  const { makeRedisClient } = await import("../src/connection.mjs");
  const p = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const redis = makeRedisClient(url, {});
  t.after(async () => {
    await redis.del(...Object.values(roadmapKeys(p)));
    redis.disconnect();
  });
  const rows = [];
  const store = makeRoadmapStore({ redis, audit: { append: (row) => rows.push(row) } });
  const roadmap = { ...emptyRoadmap(p), lanes: { now: [], next: ["github:acme/web#1"], later: [], notPlanned: [] } };
  const now = Date.parse("2026-12-06T12:00:00Z");
  await store.write(p, { roadmap, expectedId: null, writer: { kind: "person" }, row: {}, now });
  const d = { id: "D1", question: "Charge for exports?", why: "No price page yet.", choices: [{ label: "Yes" }, { label: "No" }], unblocks: ["github:acme/web#1"] };
  assert.deepEqual(await store.askDecisions(p, [d], { jobId: "r1", now }), { outcome: "applied" });
  const [first] = (await store.decisions(p)).list;
  const settled = [];
  // A project's settled answers, as the console's `settle` changes them.
  const settle = async ({ add, drop }) => {
    settled.splice(0, settled.length, ...settled.filter((e) => e.id !== drop?.id && e.id !== add?.id), ...(add === null ? [] : [add]));
  };
  const answer = (over) => store.decide(p, { id: "D1", digest: decisionDigest(first), answer: "No", way: "choice", by: "ops", now, settle, ...over });
  assert.deepEqual(await answer({ digest: "0".repeat(16) }), { outcome: "moved" });
  assert.deepEqual(await answer({ id: "D2" }), { outcome: "moved" });
  assert.deepEqual(await answer({ settle: async () => ({ error: "moved" }) }), { outcome: "unkept", error: "moved" });
  assert.deepEqual((await store.decisions(p)).decided, [], "nothing is decided that no later job would hear");
  assert.deepEqual(rows.filter((r) => r.decision).map((r) => [r.outcome, r.reason, r.decision, r.writer]), [["decided", undefined, "D1", { kind: "person", by: "ops" }], ["apply-failed", "unkept", "D1", { kind: "person", by: "ops" }]], "and the row that said so is followed by one that says it was not");
  rows.length = 0;
  const race = await Promise.all([answer(), answer({ answer: "Yes", by: "sam" })]);
  assert.equal(race.filter((r) => r.outcome === "applied").length, 1, JSON.stringify(race));
  assert.equal(settled.length, 1);
  const { decided } = await store.decisions(p);
  assert.deepEqual(rows.map((r) => [r.outcome, r.decision, r.writer, r.project]), [["decided", "D1", { kind: "person", by: decided[0].by }, p]], "and none of its words");
  assert.deepEqual(await answer(), { outcome: "decided" });
  assert.equal((await store.current(p)).id, roadmapId(roadmap), "the roadmap's id does not move by it");
  // Asked again for a fact that changed, decided otherwise, and taken back: the first one stands again, there and among the settled answers.
  await store.askDecisions(p, [{ ...d, changed: "The bank asks." }], { now: now + 1 });
  const [again] = (await store.decisions(p)).list;
  assert.equal((await answer({ digest: decisionDigest(again), answer: "Something else", way: "words", took: ["same", "full"], now: now + 2 })).outcome, "applied");
  assert.deepEqual(await store.undecide(p, { id: "D1", at: now, by: "ops", settle }), { outcome: "gone" }, "the answer the person saw, or none");
  assert.deepEqual(settled.map((e) => e.answer), ["Something else"], "one question has one answer");
  assert.deepEqual((await store.decisions(p)).decided[0].took, ["same", "full"], "and what the project's list lost by it is kept for the Undo");
  const undone = await store.undecide(p, { id: "D1", at: now + 2, by: "ops", settle });
  assert.deepEqual([undone.outcome, settled.map((e) => e.answer)], ["applied", [decided[0].answer]]);
  assert.deepEqual((await store.decisions(p)).decided, decided);
  // A record that cannot be written is no decision: what was settled for it goes again.
  const failing = makeRoadmapStore({ redis: new Proxy(redis, { get: (target, key) => (key === "set" ? async (k, ...rest) => { if (k === roadmapKeys(p).decisions) throw new Error("full"); return target.set(k, ...rest); } : typeof target[key] === "function" ? target[key].bind(target) : target[key]) }), audit: { append: (row) => rows.push(row) } });
  rows.length = 0;
  const stood = [...settled];
  await assert.rejects(failing.decide(p, { id: "D1", digest: decisionDigest(again), answer: "Not this one", way: "words", by: "ops", now: now + 3, settle }), /full/);
  assert.deepEqual(settled, stood);
  await assert.rejects(failing.undecide(p, { id: "D1", at: now, by: "ops", settle }), /full/);
  assert.deepEqual(settled, stood);
  assert.deepEqual(rows.map((r) => [r.outcome, r.reason]), [["decided", undefined], ["apply-failed", "unwritten"], ["undecided", undefined], ["apply-failed", "unwritten"]]);
  // A row that cannot be written decides nothing, and a later release's record is neither read nor written over.
  const unrecorded = makeRoadmapStore({ redis, audit: { append() { throw new Error("no disk"); } } });
  await assert.rejects(unrecorded.decide(p, { id: "D1", digest: decisionDigest(again), answer: "No", way: "choice", by: "ops", now, settle }), /no disk/);
  assert.deepEqual(settled, stood);
  await redis.set(roadmapKeys(p).decisions, '{"v":2}');
  assert.deepEqual([await store.decisions(p), await store.askDecisions(p, []), await redis.get(roadmapKeys(p).decisions)], [{ newer: true }, { outcome: "newer" }, '{"v":2}']);
  assert.equal(await redis.get(roadmapKeys(p).lock), null);
});
