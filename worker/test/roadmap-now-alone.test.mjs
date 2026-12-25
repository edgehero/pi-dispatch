import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DRIVE_STOP_KEY, driveCandidate, driveRealKey } from "../src/roadmap-drive.mjs";
import { driveClaimsKey, makeDriveStarter } from "../src/roadmap-drive-start.mjs";
import { makeCollectRoadmap } from "../src/roadmap-collect.mjs";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { ROADMAP_BEFORE_MAX, makeRoadmapStore, personsNow, placedAfter, roadmapKeys } from "../src/roadmap-store.mjs";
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
			for (let i = 6; i < argv.length; i += 2) hashes.get(keys[3]).set(argv[i], argv[i + 1]);
			for (const ref of JSON.parse(argv[5])) h(keys[4]).delete(ref);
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
	assert.deepEqual(await w.counts(), [], "a person who orders an item inside Now says what comes first, not who put it there");
	assert.deepEqual(await w.counts(THREE), [A(1)], "with the switch off again it is as before, and the flow's is still not theirs");
	await w.write(lanes([A(2)], [A(1)]), "person", { touched: [A(1)] });
	await w.write(lanes([A(2), A(1)]), "person", { touched: [A(1)] });
	assert.deepEqual(await w.counts(), [A(1)], "moved in from another lane, it is that person's");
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
	// A person drags it within Now, which leaves it the flow's, and undoes that.
	await w.write(lanes([A(2), A(1)], [A(3)]), "person", { touched: [A(2)] });
	assert.deepEqual(await w.counts(), [A(1)]);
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
	assert.deepEqual(await w.counts(), [], "and a person's reorder makes neither theirs");
	// The hash of an older roadmap beside a newer record.
	const s = world();
	await s.write(lanes([A(1), A(2)]), "person");
	const persons = new Map(s.redis.hashes.get(s.k.placed));
	await s.write(lanes([A(1)], [A(2)]), "person", { touched: [A(2)] });
	await s.write(lanes([A(1), A(2), A(3)]), "roadmap-job");
	s.redis.hashes.set(s.k.placed, persons);
	assert.deepEqual(await s.counts(), []);
	// The record gone or not decoding, its id kept: nobody knows what stood in Now, so not even what a person's write names is theirs.
	const c = world();
	await c.write(lanes([A(1), A(2)]), "roadmap-job");
	await c.redis.set(c.k.roadmap, "{not json");
	const expectedId = await c.redis.get(c.k.id);
	assert.equal((await c.store.write("web", { roadmap: lanes([A(2), A(1)]), expectedId, writer: { kind: "person" }, row: {}, now: AT, touched: [A(1)] })).outcome, "applied");
	assert.deepEqual(await c.counts(), []);
	await c.store.pin("web", A(1), "now");
	assert.deepEqual(await c.counts(), [A(1)], "a pin says it");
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

/** A drive that is on over `w`, the way an update asks it: the item drive would start, then the starter. */
function driving(w, alone = ALONE) {
	const queued = [];
	let fail = false;
	const starter = makeDriveStarter({
		redis: w.redis, store: w.store, projects: () => [project(alone)], driveTriggers: () => DRIVES, readItem: async () => ({ state: "open", title: "T", body: "B", labels: ["go"] }),
		enqueue: async (kind, fields) => { queued.push(fields.trigger.deliveryId); if (fail) throw new Error("no answer"); return { jobId: `gh-${queued.length}` }; }, audit: { append() {} }, now: () => AT,
	});
	const read = { items: facts(1, 2, 3), repos: [{ member: "github:acme/web", state: "read" }] };
	const go = async () => {
		await starter.release("web");
		const held = await w.store.current("web");
		const said = driveCandidate({ roadmap: held.roadmap, facts: read, nowLimit: 3, servedMembers: new Set(["github:acme/web"]), persons: personsNow(held, await w.store.pins("web"), alone) });
		return said.would === null ? said.reason : `${said.would.split("#")[1]} ${(await starter.start({ project: "web", would: said.would, facts: read })).outcome}`;
	};
	return { go, queued, on: () => w.redis.set(driveRealKey("web"), JSON.stringify({ on: true, by: "ops", at: "x" })), failing: (v) => { fail = v; } };
}

test("attack, an order inside Now by a person or an agent, up, down and again: drive starts none of what the flow put there", async () => {
	for (const kind of ["person", "agent", "job", "resident"]) {
		for (const touched of [[A(1)], [A(2)], [A(1), A(2)]]) {
			const w = world();
			const d = driving(w);
			await d.on();
			await w.write(lanes([], [A(1), A(2)]), "person");
			await w.write(lanes([A(1), A(2)]), "roadmap-job");
			await w.write(lanes([A(2), A(1)]), kind, { touched });
			await w.write(lanes([A(1), A(2)]), kind, { touched });
			assert.deepEqual([await w.counts(), await w.counts(THREE), await d.go(), d.queued], [[], [], "not-placed-by-a-person", []], `${kind} ${touched}`);
			// The control: the same writer's move out of Now and in again is a move from another lane.
			await w.write(lanes([A(1)], [A(2)]), kind, { touched: [A(2)] });
			await w.write(lanes([A(1), A(2)]), kind, { touched: [A(2)] });
			assert.equal((await w.store.current("web")).placed[A(2)], kind, "recorded as who moved it, an agent never as a person");
			assert.equal(await d.go(), "2 started");
		}
	}
});

test("attack, paid twice: whatever takes a started item out of Now, putting the same placement back starts nothing", async () => {
	const out = (now, next = [], notPlanned = []) => ({ ...lanes(now, next), lanes: { now, next, later: [], notPlanned: notPlanned.map((ref) => ({ ref, why: "no" })) } });
	const undo = { touched: [A(1)], back: true };
	const ways = {
		"the flow moves it out, a person's Undo": [[out([], [A(1), A(2)]), "roadmap-job"], [out([A(1)], [A(2)]), "person", undo]],
		"the flow drops it, a person's Undo": [[out([], [A(2)], [A(1)]), "roadmap-job"], [out([A(1)], [A(2)]), "person", undo]],
		"its issue closed and opened again, an Undo": [[out([], [A(2)]), "roadmap-job"], [out([], [A(2), A(1)]), "roadmap-job"], [out([A(1)], [A(2)]), "person", undo]],
		"a person moves it out, their Undo": [[out([], [A(1), A(2)]), "person", { touched: [A(1)] }], [out([A(1)], [A(2)]), "person", undo]],
		"an Undo of the Undo, and that one's": [[out([], [A(1), A(2)]), "person", undo], [out([A(1)], [A(2)]), "person", undo], [out([], [A(1), A(2)]), "person", undo], [out([A(1)], [A(2)]), "person", undo]],
		"the flow moves it out and in again": [[out([], [A(1), A(2)]), "roadmap-job"], [out([A(1)], [A(2)]), "roadmap-job"]],
	};
	for (const [what, writes] of Object.entries(ways)) {
		const w = world();
		const d = driving(w);
		await d.on();
		await w.write(out([A(1)], [A(2)]), "person", { touched: [A(1)] });
		assert.equal(await d.go(), "1 started", what);
		assert.equal(await d.go(), "1 claimed", what);
		for (const [roadmap, kind, extra] of writes) {
			await w.write(roadmap, kind, extra);
			// An update's own backstop between the two forgets nothing either.
			await d.go();
		}
		await w.store.pin("web", A(1), "now");
		assert.equal(await d.go(), "1 claimed", `${what}: not by a pin either`);
		assert.equal(d.queued.length, 1, what);
		await w.store.unpin("web", A(1));
		// Somebody's own move into Now from another lane is a new start, whoever of the four it is.
		for (const [n, kind] of ["person", "agent", "job", "resident"].entries()) {
			await w.write(out([], [A(1), A(2)]), "person", { touched: [A(1)] });
			await w.write(out([A(1)], [A(2)]), kind, { touched: [A(1)] });
			assert.equal(await d.go(), "1 started", `${what}: ${kind}`);
			assert.equal(new Set(d.queued).size, n + 2);
		}
	}
});

test("attack, a start whose job may not have been queued: taken out and put back, the next try asks for the same job", async () => {
	const w = world();
	const d = driving(w);
	await d.on();
	await w.write(lanes([A(1)], [A(2)]), "person", { touched: [A(1)] });
	d.failing(true);
	assert.equal(await d.go(), "1 unread");
	await w.write(lanes([], [A(1), A(2)]), "roadmap-job");
	await w.write(lanes([A(1)], [A(2)]), "person", { touched: [A(1)], back: true });
	d.failing(false);
	assert.equal(await d.go(), "1 started");
	assert.deepEqual(new Set(d.queued).size, 1, "one delivery id, which is the queue's guard against a second job");
});

test("attack, a restore of the whole store: what was started before the backup is not started again after an Undo", async () => {
	const w = world();
	const d = driving(w);
	await d.on();
	await w.write(lanes([A(1)], [A(2)]), "person", { touched: [A(1)] });
	assert.equal(await d.go(), "1 started");
	await w.write(lanes([], [A(1), A(2)]), "roadmap-job");
	const kv = new Map(w.redis.kv);
	const hashes = new Map([...w.redis.hashes].map(([k, v]) => [k, new Map(v)]));
	await w.write(lanes([A(2)], [A(1)]), "person", { touched: [A(2)] });
	for (const [mine, was] of [[w.redis.kv, kv], [w.redis.hashes, hashes]]) { mine.clear(); for (const [k, v] of was) mine.set(k, v); }
	await w.write(lanes([A(1)], [A(2)]), "person", { touched: [A(1)], back: true });
	assert.deepEqual([await d.go(), d.queued.length], ["1 claimed", 1]);
});

test("a claim goes once its item is on no lane and the store no longer remembers who placed it, and with an unreadable roadmap none does", async () => {
	const w = world();
	const d = driving(w);
	const key = driveClaimsKey("web");
	await w.write(lanes([A(1), A(2)]), "person");
	await w.write(lanes([A(1)], [A(2)]), "roadmap-job");
	for (const n of [1, 2, 9]) await w.redis.hset(key, A(n), JSON.stringify({ d: `x${n}`, q: true }));
	await d.go();
	assert.deepEqual(Object.keys(await w.redis.hgetall(key)), [A(1), A(2)], "one in Now, one it remembers; the third is nobody's any more");
	await w.redis.set(w.k.roadmap, "{not json");
	const starter = makeDriveStarter({ redis: w.redis, store: w.store, audit: { append() {} } });
	await starter.release("web");
	assert.equal(Object.keys(await w.redis.hgetall(key)).length, 2);
});

test("attack, paid twice: a started item whose placer 200 others pushed out of memory starts no second run by a pin", async () => {
	const w = world();
	const d = driving(w);
	await d.on();
	await w.write(lanes([A(1)]), "person");
	assert.equal(await d.go(), "1 started");
	await w.write(lanes([], [A(1)]), "roadmap-job");
	for (let n = 1000; n <= 1000 + ROADMAP_BEFORE_MAX; n++) {
		await w.write(lanes([A(n)], [A(1)]), "roadmap-job");
		await w.write(lanes([], [A(1)]), "roadmap-job");
	}
	assert.equal(Object.hasOwn((await w.store.current("web")).before, A(1)), false, "forgotten");
	await d.go();
	await w.write(lanes([A(1)]), "roadmap-job");
	await w.store.pin("web", A(1), "now");
	assert.equal(await d.go(), "1 claimed");
	assert.equal(d.queued.length, 1);
	await w.store.unpin("web", A(1));
	await w.write(lanes([], [A(1)]), "person");
	await w.write(lanes([A(1)]), "person");
	assert.equal(await d.go(), "1 started", "a person's own move still does");
});

test("the switch turned off or on between the choice and the start: the starter counts what the file says then", async () => {
	const w = world();
	await w.old(lanes([A(1)]));
	const read = { items: facts(1), repos: [] };
	assert.equal((await driving(w, ALONE).go()), "not-placed-by-a-person");
	await driving(w).on();
	const starter = (alone) => makeDriveStarter({ redis: w.redis, store: w.store, projects: () => [project(alone)], driveTriggers: () => DRIVES, readItem: async () => ({ state: "open", title: "T", body: "B", labels: ["go"] }), enqueue: async () => ({ jobId: "gh-1" }), audit: { append() {} }, now: () => AT });
	assert.equal((await starter(ALONE).start({ project: "web", would: A(1), facts: read })).outcome, "not-a-persons");
	assert.equal((await starter(THREE).start({ project: "web", would: A(1), facts: read })).outcome, "started", "with it off, what stood there before the record counts, as before");
});

test("an update takes nothing away that is being worked, asks instead, and reads the work only where a switch lets it take", async () => {
	const DROP = [...ALONE, "drop"];
	const run = async (alone, workingRefs) => {
		const w = world();
		const was = lanes([A(1), A(2)], [A(3), A(4)]);
		await w.write(was, "person");
		const logged = [];
		const dir = tempDir("roadmap-now-alone-");
		mkdirSync(join(dir, "outbox"));
		const no = (n) => ({ ref: A(n), why: "not now" });
		writeFileSync(join(dir, "outbox", "roadmap.json"), JSON.stringify({ version: 1, basis: roadmapId(was), lanes: { now: [], next: [A(1)], later: [], notPlanned: [no(2), no(3), no(4)] } }));
		const collect = makeCollectRoadmap({ store: w.store, projects: () => [{ ...project(alone, "keep"), roadmap: { ...project(alone, "keep").roadmap, movesPerUpdate: 9 } }], readItems: async () => ({ items: facts(1, 2, 3, 4), repos: [{ member: "github:acme/web", state: "read" }] }), checkRoadmapFlag: () => "web", now: () => AT, log: (event) => logged.push(event), ...(workingRefs !== undefined && { workingRefs }) });
		assert.equal((await collect({ job: { id: "cron-1", trigger: { id: "roadmap" } }, prepared: { outboxDir: join(dir, "outbox") }, project: "web" })).outcome, "applied");
		const { lanes: got } = (await w.store.current("web")).roadmap;
		return { now: got.now, next: got.next, dropped: got.notPlanned.map((e) => e.ref), why: Object.fromEntries(((await w.store.proposal("web"))?.requests ?? []).map((r) => [r.ref.split("#")[1], r.because ?? null])), logged };
	};
	const worked = async () => new Set([A(1), A(3)]);
	assert.deepEqual({ ...await run(DROP, worked), logged: 0 }, { now: [A(1)], next: [A(3)], dropped: [A(4), A(2)].sort(), why: { 1: "in-work", 3: "in-work" }, logged: 0 }, "a person's unpinned item with no work on it goes, as the switch says");
	// Unread, by an error or by a caller that gives no reader: each stays, and the request says why.
	for (const unread of [async () => { throw Object.assign(new Error("x"), { code: "timeout" }); }, () => { throw new Error("x"); }, async () => null, undefined]) {
		const got = await run(DROP, unread);
		assert.deepEqual([got.now, got.next, got.dropped, got.why], [[A(1), A(2)], [A(3), A(4)], [], { 1: "work-unread", 2: "work-unread", 3: "work-unread", 4: "work-unread" }]);
	}
	assert.ok((await run(DROP, async () => { throw new Error("x"); })).logged.includes("roadmap_work_unread"));
	// Both switches off: as before, and the work is not even read.
	let reads = 0;
	const off = await run(THREE, async () => { reads += 1; return new Set(); });
	assert.deepEqual([off.now, off.next, off.dropped, off.why, reads], [[A(1), A(2)], [A(3), A(4)], [], { 1: null, 2: null, 3: null, 4: null }, 0]);
	// One switch reads it too.
	const drop = await run([...THREE, "drop"], worked);
	assert.deepEqual([drop.next, drop.dropped, drop.why], [[A(3)], [A(4)], { 1: null, 2: null, 3: "in-work" }]);
});
