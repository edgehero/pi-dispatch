import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyListRoadmap, makeRoadmapLists } from "../src/roadmap-lists.mjs";
import { roadmapId } from "../src/roadmap-plan.mjs";
import { ROADMAP_LISTS_KEY, makeRoadmapListStore, makeRoadmapStore, roadmapKeys, roadmapListKeys } from "../src/roadmap-store.mjs";

// Central lists against a real Valkey: a list's write is the roadmap store's Lua compare-and-set under the list's own
// keys, and its declarations are Lua scripts of their own, so the races are measured here. Gated on VALKEY_TEST_URL
// (required in CI); each run writes ids of its own and deletes its keys.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("roadmap-lists.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

const W = (n) => `github:acme/web#${n}`;
const strings = (keys) => Object.values(keys).filter((k) => typeof k === "string");

test("a list's write compares the id it read under its own keys, one of two racing writes lands, and a project of the same id is untouched (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const a = makeRedisClient(url, {});
	const b = makeRedisClient(url, {});
	t.after(async () => {
		await a.del(...strings(roadmapListKeys(id)), ...strings(roadmapKeys(id)));
		a.disconnect();
		b.disconnect();
	});
	const rows = [];
	const audit = { append: (row) => rows.push(row) };
	const one = makeRoadmapListStore({ redis: a, audit, host: "a" });
	const two = makeRoadmapListStore({ redis: b, audit, host: "b" });
	const project = makeRoadmapStore({ redis: a, audit, host: "p" });
	// A project of the same id keeps its own roadmap through every write of the list's.
	const projectRoadmap = { version: 1, project: id, lanes: { now: [W(9)], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
	assert.equal((await project.write(id, { roadmap: projectRoadmap, expectedId: null, writer: { kind: "person", by: "ops" }, row: {}, now: Date.now() })).outcome, "applied");
	const first = { ...emptyListRoadmap(id), lanes: { now: [W(1)], next: [], later: [], notPlanned: [] } };
	const now = Date.parse("2026-12-08T12:00:00Z");
	assert.deepEqual(await one.write(id, { roadmap: first, expectedId: null, writer: { kind: "person", by: "ops" }, row: { outcome: "applied" }, now, touched: [W(1)] }), { outcome: "applied", id: roadmapId(first) });
	assert.equal((await one.current(id)).id, roadmapId(first));
	assert.deepEqual((await one.current(id)).placed, { [W(1)]: "person" }, "who put each item of its Now there, as a project's");
	const x = { ...first, why: { [W(1)]: "x" } };
	const y = { ...first, why: { [W(1)]: "y" } };
	const got = await Promise.all([one.write(id, { roadmap: x, expectedId: roadmapId(first), writer: { kind: "job" }, row: {}, now }), two.write(id, { roadmap: y, expectedId: roadmapId(first), writer: { kind: "job" }, row: {}, now })]);
	assert.equal(got.filter((r) => r.outcome === "applied").length, 1, JSON.stringify(got));
	const winner = got[0].outcome === "applied" ? x : y;
	assert.equal((await one.current(id)).id, roadmapId(winner));
	assert.deepEqual(await one.write(id, { roadmap: first, expectedId: roadmapId(first), writer: { kind: "job" }, row: {}, now }), { outcome: "stale" });
	assert.equal(await a.get(roadmapListKeys(id).lock), null, "the lock is released");
	await one.pin(id, W(1), "now", { by: "ops", now });
	assert.deepEqual(await one.pins(id), { [W(1)]: "now" });
	assert.ok((await one.log(id)).length >= 2);
	assert.ok(rows.filter((r) => r.list === id).length >= 4, "the list's audit rows name it");
	assert.equal((await project.current(id)).id, roadmapId(projectRoadmap), "the project of the same id is as it was");
	assert.deepEqual(await project.pins(id), {}, "and its pins too");
	assert.equal(await a.exists(roadmapKeys(id).claims), 0, "a list's write leaves drive's claims alone");
});

test("a list's declaration: added once, changed only from what was read, a dropped project kept by the console's read, deleted with its lanes (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const redis = makeRedisClient(url, {});
	t.after(async () => {
		await redis.del(...strings(roadmapListKeys(id)));
		await redis.srem(ROADMAP_LISTS_KEY, id);
		redis.disconnect();
	});
	const rows = [];
	const audit = { append: (row) => rows.push(row) };
	const lists = makeRoadmapLists({ redis, audit, host: "console", keepDrops: true });
	const list = { id, name: "Launch", projects: ["web", "api"] };
	assert.deepEqual(await lists.add(list, { by: "ops" }), { outcome: "added" });
	assert.deepEqual(await lists.add(list, { by: "ops" }), { outcome: "taken" });
	assert.deepEqual(rows.slice(-2).map((r) => r.outcome), ["list-added", "apply-failed"]);
	assert.ok((await lists.ids()).includes(id));
	const { list: read, text } = await lists.readWithText(id, { projectIds: ["web", "api"] });
	assert.deepEqual(read, list);
	assert.deepEqual(await lists.edit(id, { ...list, name: "Launch 2" }, { expected: text, by: "ops" }), { outcome: "changed" });
	assert.deepEqual(await lists.edit(id, { ...list, name: "Launch 3" }, { expected: text, by: "ops" }), { outcome: "stale" }, "an edit from a read the list moved past applies nothing");
	// projects.json no longer names api: the console's read writes the drop with its note, once.
	const dropped = await lists.read(id, { projectIds: ["web"] });
	assert.deepEqual([dropped.projects, dropped.dropped.map((d) => d.project)], [["web"], ["api"]]);
	assert.deepEqual(JSON.parse(await redis.get(roadmapListKeys(id).config)).projects, ["web"]);
	assert.equal(rows.filter((r) => r.outcome === "list-dropped").length, 1);
	await lists.read(id, { projectIds: ["web"] });
	assert.equal(rows.filter((r) => r.outcome === "list-dropped").length, 1, "said once, then it is the list as stored");
	// Deleted with its lanes, pins and log; refused while a write holds its lock, and from a stale read.
	const store = makeRoadmapListStore({ redis, audit });
	await store.write(id, { roadmap: { ...emptyListRoadmap(id), lanes: { now: [W(1)], next: [], later: [], notPlanned: [] } }, expectedId: null, writer: { kind: "person", by: "ops" }, row: {}, now: Date.now() });
	await store.pin(id, W(1), "now");
	const current = await lists.readWithText(id);
	assert.deepEqual(await lists.remove(id, { expected: text, by: "ops" }), { outcome: "stale" });
	await redis.set(roadmapListKeys(id).lock, "someone", "PX", 5_000);
	assert.deepEqual(await lists.remove(id, { expected: current.text, by: "ops" }), { outcome: "busy" });
	await redis.del(roadmapListKeys(id).lock);
	assert.deepEqual(await lists.remove(id, { expected: current.text, by: "ops" }), { outcome: "deleted" });
	assert.equal(await lists.read(id), null);
	assert.equal((await lists.ids()).includes(id), false);
	for (const key of [roadmapListKeys(id).roadmap, roadmapListKeys(id).id, roadmapListKeys(id).pins, roadmapListKeys(id).log, roadmapListKeys(id).placed]) assert.equal(await redis.exists(key), 0, key);
});

test("a list declared again under an id starts with empty lanes, whatever a write left under that id since its delete (live Valkey)", { skip, timeout: 30_000 }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const id = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
	const a = makeRedisClient(url, {});
	t.after(async () => {
		await a.srem(ROADMAP_LISTS_KEY, id);
		await a.del(...strings(roadmapListKeys(id)));
		a.disconnect();
	});
	const audit = { append() {} };
	const lists = makeRoadmapLists({ redis: a, audit, host: "c", keepDrops: true });
	const store = makeRoadmapListStore({ redis: a, audit, host: "c" });
	// A move confirmed after the list's delete wrote lanes under an id no one declares.
	const orphan = { ...emptyListRoadmap(id), lanes: { now: [W(1)], next: [], later: [], notPlanned: [] } };
	assert.equal((await store.write(id, { roadmap: orphan, expectedId: null, writer: { kind: "person", by: "ops" }, row: { outcome: "applied" }, now: Date.now(), touched: [W(1)] })).outcome, "applied");
	assert.equal((await lists.add({ id, name: "Launch", projects: ["web"] }, { by: "ops" })).outcome, "added");
	assert.equal(await store.current(id), null, "declared with empty lanes: the orphan's lanes, id, log and placed hash are gone");
});
