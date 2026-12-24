import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DRIVE_STOP_KEY, driveCandidate, driveRealKey } from "../src/roadmap-drive.mjs";
import { makeDriveStarter } from "../src/roadmap-drive-start.mjs";
import { makeCollectRoadmap } from "../src/roadmap-collect.mjs";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { makeRoadmapStore, personsNow, placedAfter, roadmapKeys } from "../src/roadmap-store.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1363: with `into-now` in a roadmap's `alone`, the flow's update may put an item in Now by itself, and drive starts
// paid work only on what someone else's say-so put there. Every way such an item could come to look like a person's is an
// attack here: an old roadmap, an Undo, a retry, a restored store, a trimmed log, a person's change beside it.

const A = (n) => `github:acme/web#${n}`;
const ALONE = ["reorder", "next-later", "add-later", "into-now", "out-of-now"];
const THREE = ["reorder", "next-later", "add-later"];
const lanes = (now, next = []) => ({ ...emptyRoadmap("web"), lanes: { now, next, later: [], notPlanned: [] } });
const AT = Date.parse("2026-12-24T12:00:00Z");

/** An in-memory Valkey with what the store asks of it, its compare and set as the script does it. */
function fakeRedis() {
	const kv = new Map();
	const hashes = new Map();
	const lists = new Map();
	const h = (k) => (hashes.has(k) ? hashes.get(k) : hashes.set(k, new Map()).get(k));
	return {
		kv,
		hashes,
		lists,
		async get(k) { return kv.get(k) ?? null; },
		async set(k, v, ...rest) { if (rest.includes("NX") && kv.has(k)) return null; kv.set(k, v); return "OK"; },
		async del(...ks) { for (const k of ks) { kv.delete(k); hashes.delete(k); lists.delete(k); } return ks.length; },
		async incr(k) { kv.set(k, String(Number(kv.get(k) ?? 0) + 1)); return Number(kv.get(k)); },
		async hgetall(k) { return Object.fromEntries(h(k)); },
		async hset(k, ...pairs) { for (let i = 0; i < pairs.length; i += 2) h(k).set(pairs[i], pairs[i + 1]); return 1; },
		async hsetnx(k, f, v) { if (h(k).has(f)) return 0; h(k).set(f, v); return 1; },
		async hdel(k, ...fs) { for (const f of fs) h(k).delete(f); return 1; },
		async lrange(k, a, b) { return (lists.get(k) ?? []).slice(a, b + 1); },
		async eval(script, n, ...args) {
			const keys = args.slice(0, n);
			const argv = args.slice(n);
			if (n === 1) { if (kv.get(keys[0]) === argv[0]) kv.delete(keys[0]); return 1; }
			if ((kv.get(keys[0]) ?? "") !== argv[0]) return 0;
			kv.set(keys[0], argv[1]);
			kv.set(keys[1], argv[2]);
			lists.set(keys[2], [argv[3], ...(lists.get(keys[2]) ?? [])].slice(0, Number(argv[4])));
			hashes.set(keys[3], new Map());
			for (let i = 5; i < argv.length; i += 2) hashes.get(keys[3]).set(argv[i], argv[i + 1]);
			return 1;
		},
	};
}

/** A roadmap's store and what drive would count in its Now, with one write a line. */
function world() {
	const redis = fakeRedis();
	const store = makeRoadmapStore({ redis, audit: { append() {} } });
	const k = roadmapKeys("web");
	const write = async (roadmap, kind, extra = {}) => {
		const held = await store.current("web");
		const out = await store.write("web", { roadmap, expectedId: held?.id ?? null, writer: { kind }, row: { outcome: "applied" }, now: AT, ...extra });
		assert.equal(out.outcome, "applied");
	};
	const counts = async (alone = ALONE) => [...personsNow(await store.current("web"), await store.pins("web"), alone)];
	/** A roadmap as a release before edits were recorded kept it: no word of who put anything there. */
	const old = async (roadmap) => {
		await redis.set(k.id, roadmapId(roadmap));
		await redis.set(k.roadmap, JSON.stringify({ id: roadmapId(roadmap), roadmap, at: "x", writer: { kind: "person" } }));
	};
	return { redis, store, k, write, counts, old };
}

test("attack, an old roadmap: with the switch on nothing no record names starts, and the flow's own item never counts, on any later write", async () => {
	const w = world();
	await w.old(lanes([A(1)]));
	assert.deepEqual(await w.counts(THREE), [A(1)], "with the switch off, as before: only a person filled Now then");
	assert.deepEqual(await w.counts(), [], "with it on, no record says a person put it there");
	await w.write(lanes([A(1), A(2)]), "roadmap-job");
	assert.deepEqual(await w.counts(), [], "the flow's write turns neither into a person's");
	await w.write(lanes([A(2), A(1)]), "person", { touched: [A(1)] });
	assert.deepEqual(await w.counts(), [A(1)], "the one a person moved counts; the flow's beside it does not");
	assert.deepEqual(await w.counts(THREE), [A(1)], "nor once the switch is off again");
});

test("attack, drive with no word of who placed what: nothing starts", () => {
	const facts = { items: [{ ref: A(1), kind: "issue", member: "github:acme/web", closes: [] }], repos: [] };
	const servedMembers = new Set(["github:acme/web"]);
	for (const persons of [undefined, null, [A(1)], {}]) assert.deepEqual(driveCandidate({ roadmap: lanes([A(1)]), facts, servedMembers, ...(persons !== undefined && { persons }) }), { would: null, reason: "not-placed-by-a-person" });
	assert.deepEqual([...personsNow({ id: "x", roadmap: lanes([A(1)]), placed: null }, {})], [], "nor for a caller that does not say what the flow may do alone");
});

test("attack, a person reorders beside it: the flow's item stays the flow's", async () => {
	const w = world();
	await w.write(lanes([A(1)], [A(2), A(3)]), "person");
	await w.write(lanes([A(1), A(2)], [A(3)]), "roadmap-job");
	await w.write(lanes([A(3), A(2), A(1)]), "person", { touched: [A(3)] });
	assert.deepEqual(await w.counts(), [A(3), A(1)]);
	await w.write(lanes([A(1), A(3), A(2)]), "person", { touched: [A(1)] });
	assert.deepEqual(await w.counts(), [A(1), A(3)]);
});

test("attack, an Undo: putting the flow's item back in Now, alone or with others, gives it back its placer and never the person's", async () => {
	const w = world();
	await w.write(lanes([A(1)], [A(2), A(3)]), "person");
	await w.write(lanes([A(1), A(2)], [A(3)]), "roadmap-job");
	// A person takes it out, and presses Undo.
	await w.write(lanes([A(1)], [A(2), A(3)]), "person", { touched: [A(2)] });
	await w.write(lanes([A(1), A(2)], [A(3)]), "person", { touched: [A(2)], back: true });
	assert.deepEqual(await w.counts(), [A(1)], "the flow's again; the person's own stays theirs");
	// Both taken out together, and both put back.
	await w.write(lanes([], [A(1), A(2), A(3)]), "person", { touched: [A(1), A(2)] });
	await w.write(lanes([A(1), A(2)], [A(3)]), "person", { touched: [A(1), A(2)], back: true });
	assert.deepEqual(await w.counts(), [A(1)]);
	// The flow takes the person's item out of Now, and a person undoes that: it is the person's again.
	await w.write(lanes([A(2)], [A(1), A(3)]), "roadmap-job");
	await w.write(lanes([A(1), A(2)], [A(3)]), "person", { touched: [A(1)], back: true });
	assert.deepEqual(await w.counts(), [A(1)]);
	// A person drags it within Now, which makes it theirs, and undoes that.
	await w.write(lanes([A(2), A(1)], [A(3)]), "person", { touched: [A(2)] });
	assert.deepEqual(await w.counts(), [A(2), A(1)]);
	await w.write(lanes([A(1), A(2)], [A(3)]), "person", { touched: [A(2)], back: true });
	assert.deepEqual(await w.counts(), [A(1)]);
	// An Undo of something nothing remembers says nothing about who put it there.
	await w.write(lanes([A(1), A(2), A(3)]), "person", { touched: [A(3)], back: true });
	assert.deepEqual(await w.counts(), [A(1)]);
});

test("attack, an old Undo pressed after the flow put it there: what a person once placed does not count again", async () => {
	const w = world();
	await w.write(lanes([A(1), A(2)]), "person");
	await w.write(lanes([A(1)], [A(2)]), "person", { touched: [A(2)] });
	await w.write(lanes([A(1), A(2)]), "roadmap-job");
	await w.write(lanes([A(2), A(1)]), "person", { touched: [A(2)], back: true });
	assert.deepEqual(await w.counts(), [A(1)]);
});

test("attack, a restore from a backup: who placed what lost, or of another roadmap, counts nothing", async () => {
	const w = world();
	await w.write(lanes([A(1)], [A(2)]), "person");
	const before = new Map(w.redis.hashes.get(w.k.placed));
	await w.write(lanes([A(1), A(2)]), "roadmap-job");
	const after = new Map(w.redis.hashes.get(w.k.placed));
	// The hash gone: the record says one was written with it, so this is no roadmap from before.
	w.redis.hashes.delete(w.k.placed);
	assert.deepEqual(await w.counts(), []);
	assert.deepEqual(await w.counts(THREE), [], "with the switch off as well");
	await w.write(lanes([A(2), A(1)]), "person", { touched: [A(1)] });
	assert.deepEqual(await w.counts(), [A(1)], "and a person's write beside it makes nothing of it theirs");
	// The hash of an older roadmap beside a newer record.
	const s = world();
	await s.write(lanes([A(1), A(2)]), "person");
	const persons = new Map(s.redis.hashes.get(s.k.placed));
	await s.write(lanes([A(1)], [A(2)]), "person", { touched: [A(2)] });
	await s.write(lanes([A(1), A(2), A(3)]), "roadmap-job");
	s.redis.hashes.set(s.k.placed, persons);
	assert.deepEqual(await s.counts(), []);
	// The record gone or not decoding, its id kept: a person's write names what it names, and no more.
	const c = world();
	await c.write(lanes([A(1), A(2)]), "roadmap-job");
	await c.redis.set(c.k.roadmap, "{not json");
	const expectedId = await c.redis.get(c.k.id);
	assert.equal((await c.store.write("web", { roadmap: lanes([A(2), A(1)]), expectedId, writer: { kind: "person" }, row: {}, now: AT, touched: [A(1)] })).outcome, "applied");
	assert.deepEqual(await c.counts(), [A(1)]);
	assert.ok(before.size > 0 && after.size > 0);
});

test("attack, a trimmed log: who placed an item is kept beside the roadmap, however many updates went by", async () => {
	const w = world();
	await w.write(lanes([A(1)], [A(2), A(3)]), "person");
	await w.write(lanes([A(1), A(2)], [A(3)]), "roadmap-job");
	for (let i = 0; i < 60; i += 1) await w.write({ ...lanes([A(1), A(2)], [A(3)]), why: { [A(3)]: `turn ${i}` } }, i % 2 === 0 ? "person" : "roadmap-job");
	assert.equal((await w.store.log("web")).length, 50);
	w.redis.lists.delete(w.k.log);
	assert.deepEqual(await w.counts(), [A(1)]);
	await w.write(lanes([A(1)], [A(2), A(3)]), "person", { touched: [A(2)] });
	await w.write(lanes([A(1), A(2)], [A(3)]), "person", { touched: [A(2)], back: true });
	assert.deepEqual(await w.counts(), [A(1)], "an Undo reads no log");
});

test("a person who pins it, or moves it into Now afterwards, makes it theirs", async () => {
	const w = world();
	await w.write(lanes([A(1), A(2)]), "roadmap-job");
	await w.store.pin("web", A(1), "now");
	assert.deepEqual(await w.counts(), [A(1)]);
	await w.store.unpin("web", A(1));
	assert.deepEqual(await w.counts(), [], "the pin off again, it is the flow's");
	await w.write(lanes([A(1)], [A(2)]), "person", { touched: [A(2)] });
	await w.write(lanes([A(1), A(2)]), "person", { touched: [A(2)] });
	assert.deepEqual(await w.counts(), [A(2)]);
});

test("placedAfter remembers who had placed what left Now, at most 200 of them, the newest", () => {
	const many = Array.from({ length: 260 }, (_, i) => A(i + 1));
	const full = { id: "a", roadmap: lanes(many), placed: Object.fromEntries(many.map((r) => [r, "roadmap-job"])), before: {} };
	const out = placedAfter(full, lanes([]), "person", many);
	assert.deepEqual(out.placed, {});
	assert.equal(Object.keys(out.before).length, 200);
	const next = placedAfter({ id: "b", roadmap: lanes([]), placed: {}, before: out.before }, lanes(many), "person", many, { back: true });
	assert.equal(Object.values(next.placed).filter((p) => p === "person").length, 0, "one no longer remembered is nobody's, never the person's");
});

const project = (alone, mode = "drive") => ({ id: "web", members: ["github:acme/web"], roadmap: { mode, goals: null, hour: null, nowLimit: 3, movesPerUpdate: 3, alone } });
const DRIVES = [{ index: 0, trigger: { on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix", roadmapDrive: { project: "web" } } } }];
const facts = (...ns) => ns.map((n) => ({ ref: A(n), kind: "issue", number: n, member: "github:acme/web", blockedBy: [], blocks: [], parent: null, children: [], closes: [] }));

test("attack, a whole update in drive mode, and its retry: the item the flow put in Now is journaled as not a person's and nothing starts", async () => {
	const w = world();
	await w.write(lanes([], [A(1), A(2)]), "person");
	const journal = [];
	const starts = [];
	const dir = tempDir("roadmap-now-alone-");
	mkdirSync(join(dir, "outbox"));
	const plan = { version: 1, basis: roadmapId(lanes([], [A(1), A(2)])), lanes: { now: [A(1)], next: [A(2)], later: [] } };
	writeFileSync(join(dir, "outbox", "roadmap.json"), JSON.stringify(plan));
	const collect = makeCollectRoadmap({
		store: w.store, projects: () => [project(ALONE)], readItems: async () => ({ items: facts(1, 2), repos: [{ member: "github:acme/web", state: "read" }] }), checkRoadmapFlag: () => "web", now: () => AT,
		driveStore: { journal: async (p, row) => journal.push(row) }, driveTriggers: () => DRIVES, busyRefs: async () => new Set(),
		driveStarter: { release: async () => {}, start: async (x) => { starts.push(x); return { outcome: "started" }; } },
	});
	const got = await collect({ job: { id: "cron-1", trigger: { id: "roadmap" } }, prepared: { outboxDir: join(dir, "outbox") }, project: "web" });
	assert.equal(got.outcome, "applied");
	assert.deepEqual((await w.store.current("web")).roadmap.lanes.now, [A(1)], "the switch is on, so it is in Now");
	assert.deepEqual([journal.at(-1).would, journal.at(-1).reason], [null, "not-placed-by-a-person"]);
	assert.deepEqual(starts, []);
	// The job's retry finds its own basis gone and changes nothing.
	const again = await collect({ job: { id: "cron-1", trigger: { id: "roadmap" } }, prepared: { outboxDir: join(dir, "outbox") }, project: "web" });
	assert.equal(again.outcome, "refused");
	assert.deepEqual(await w.counts(), []);
	assert.deepEqual(starts, []);
});

test("attack, an update kept on an old roadmap: with the switch on what stood in Now is not drive's, with it off it is as before", async () => {
	for (const [alone, would, reason] of [[ALONE, null, "not-placed-by-a-person"], [THREE, A(1), "next-in-now"]]) {
		const w = world();
		await w.old(lanes([A(1)], [A(2), A(3)]));
		const journal = [];
		const dir = tempDir("roadmap-now-alone-");
		mkdirSync(join(dir, "outbox"));
		writeFileSync(join(dir, "outbox", "roadmap.json"), JSON.stringify({ version: 1, basis: roadmapId(lanes([A(1)], [A(2), A(3)])), lanes: { now: [A(1)], next: [A(3), A(2)], later: [] } }));
		const collect = makeCollectRoadmap({
			store: w.store, projects: () => [project(alone)], readItems: async () => ({ items: facts(1, 2, 3), repos: [{ member: "github:acme/web", state: "read" }] }), checkRoadmapFlag: () => "web", now: () => AT,
			driveStore: { journal: async (p, row) => journal.push(row) }, driveTriggers: () => DRIVES, busyRefs: async () => new Set(),
		});
		assert.equal((await collect({ job: { id: "cron-1", trigger: { id: "roadmap" } }, prepared: { outboxDir: join(dir, "outbox") }, project: "web" })).outcome, "applied");
		assert.deepEqual([journal.at(-1).would, journal.at(-1).reason], [would, reason]);
	}
});

test("attack, the starter asked for it all the same (a retry of an earlier choice): not a person's, on a new and on an old roadmap", async () => {
	for (const make of [async (w) => w.write(lanes([A(1)]), "roadmap-job"), async (w) => w.old(lanes([A(1)]))]) {
		const w = world();
		await make(w);
		await w.redis.set(driveRealKey("web"), JSON.stringify({ on: true, by: "ops", at: "x" }));
		assert.equal(await w.redis.get(DRIVE_STOP_KEY), null);
		const queued = [];
		const starter = (alone) => makeDriveStarter({
			redis: w.redis, store: w.store, projects: () => [project(alone)], driveTriggers: () => DRIVES, readItem: async () => ({ state: "open", title: "T", body: "B", labels: ["go"] }),
			enqueue: async (kind, fields) => { queued.push(fields); return { jobId: "gh-1" }; }, audit: { append() {} }, now: () => AT,
		});
		assert.equal((await starter(ALONE).start({ project: "web", would: A(1), facts: { items: facts(1), repos: [] } })).outcome, "not-a-persons");
		assert.deepEqual(queued, []);
		// The control: the same start goes once a person pinned it.
		await w.store.pin("web", A(1), "now");
		assert.equal((await starter(ALONE).start({ project: "web", would: A(1), facts: { items: facts(1), repos: [] } })).outcome, "started");
	}
});
