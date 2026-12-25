import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runJob } from "../src/processor.mjs";
import { driveCandidate } from "../src/roadmap-drive.mjs";
import { ROADMAP_EDITS_PER_HOUR, ROADMAP_EDIT_MOVES_MAX, ROADMAP_LANES_FILE, ROADMAP_MOVE_TOOL, editMovesOf, makeRoadmapEdits, makeRoadmapMoves, ownPrefixOf, judgeEdit, roadmapLanesOf } from "../src/roadmap-edit.mjs";
import { emptyRoadmap, roadmapId } from "../src/roadmap-plan.mjs";
import { personsNow, placedAfter, placerOf } from "../src/roadmap-store.mjs";
import { RESIDENT_ROADMAP_FILE, makeResidentRoadmapSync, readResidentRoadmapFile, residentRoadmapKey } from "../src/resident-roadmap.mjs";
import { ROADMAP_DRIVE_TOOL, ROADMAP_PIN_TOOL } from "../src/roadmap-edit.mjs";
import { ROADMAP_DRIVE_TOOL as RUNNER_DRIVE_TOOL, ROADMAP_MOVE_TOOL as RUNNER_TOOL, ROADMAP_LANES_FILE as RUNNER_LANES, ROADMAP_MOVES_MAX, ROADMAP_MOVE_LANES, ROADMAP_PIN_TOOL as RUNNER_PIN_TOOL, ROADMAP_WHY_MAX as RUNNER_WHY_MAX, createRoadmapMove, driveArgsError, moveArgsError, pinArgsError } from "../../image/runner/src/roadmap-move.mjs";
import { ROADMAP_EDIT_LANES } from "../src/roadmap-edit.mjs";
import { ROADMAP_WHY_MAX } from "../src/roadmap-plan.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1254, edits by jobs and residents (the owner's decisions of 7 and 8 Dec: any job of the project and its
// residents manage its board, Now included, drops and restores, pins and drive's switch, and what they put in Now counts
// for drive; only the flow's own update does not).

const A = (n) => `github:acme/web#${n}`;
const roadmapOf = (lanes) => ({ ...emptyRoadmap("web"), lanes: { now: [], next: [], later: [], notPlanned: [], ...lanes } });
const factsOf = (...refs) => ({ items: refs.map((ref) => ({ ref, kind: "issue", member: "github:acme/web", closes: [] })), repos: [{ member: "github:acme/web", state: "read" }] });
const SETTINGS = { mode: "keep", nowLimit: 2, movesPerUpdate: 3 };

test("an edit's moves are checked for shape; #<n> is the job's own repository's, and a resident names items in full", () => {
	assert.deepEqual(editMovesOf([{ item: "#12", lane: "now" }], { own: "github:acme/web" }), { moves: [{ item: A(12), lane: "now", position: null }] });
	assert.deepEqual(editMovesOf([{ item: A(3), lane: "later", position: 2 }]), { moves: [{ item: A(3), lane: "later", position: 2 }] });
	assert.deepEqual(editMovesOf([{ item: A(3), lane: "notPlanned", why: "not this quarter" }, { item: "#4", pin: true }, { drive: "on" }], { own: "github:acme/web" }), { moves: [{ item: A(3), lane: "notPlanned", position: null, why: "not this quarter" }, { item: A(4), pin: true }, { drive: "on" }] }, "a drop with its reason, a pin and drive's switch");
	for (const [raw, why] of [
		["x", /a list/],
		[[{ item: "#1", lane: "now" }], /full reference/],
		[[{ item: A(1), lane: "now", extra: "x" }], /item, lane, position, why and list only/],
		[[{ item: A(1), lane: "now", why: 3 }], /why/],
		[[{ item: A(1), pin: "yes" }], /a pin is/],
		[[{ item: A(1), pin: true, lane: "now" }], /a pin is/],
		[[{ drive: "maybe" }], /drive's switch/],
		[[{ drive: "on", item: A(1) }], /drive's switch/],
		[[{ item: "", lane: "now" }], /reference/],
		[[{ item: "a\nb", lane: "now" }], /reference/],
		[[{ item: A(1), lane: "now", position: 0 }], /position/],
		[Array.from({ length: ROADMAP_EDIT_MOVES_MAX + 1 }, (_, i) => ({ item: A(i + 1), lane: "next" })), /at most/],
	]) assert.match(editMovesOf(raw).refused ?? "", why, JSON.stringify(raw).slice(0, 60));
	assert.equal(ownPrefixOf({ kind: "github", repo: "acme/web" }), "github:acme/web");
	assert.equal(ownPrefixOf({ kind: "azure", azure: { project: "Fabrikam" } }), "azure:Fabrikam");
	assert.equal(ownPrefixOf({ kind: "local", folder: "/x" }), null);
});

test("judgeEdit judges each move as a person's is: open items only, pins hold, drops need a reason, restores apply, the moves and Now limits hold", () => {
	const current = { id: "r1", roadmap: roadmapOf({ now: [A(1)], next: [A(2), A(3)], later: [A(4)], notPlanned: [{ ref: A(5), why: "no" }] }) };
	const facts = factsOf(A(1), A(2), A(3), A(4), A(5), A(6), A(7));
	const moves = [
		{ item: A(2), lane: "now", position: 1 },
		{ item: A(9), lane: "now" },
		{ item: A(4), lane: "next" },
		{ item: A(5), lane: "later" },
		{ item: A(6), lane: "notPlanned", why: "not this quarter" },
		{ item: A(7), lane: "notPlanned", why: "a\nb" },
		{ item: A(7), lane: "soon" },
		{ item: A(3), lane: "now" },
		{ item: A(1), lane: "now" },
		{ item: A(7), lane: "later" },
	];
	const out = judgeEdit({ project: "web", current, facts, pins: { [A(4)]: "later" }, moves, settings: { ...SETTINGS, movesPerUpdate: 10 } });
	assert.deepEqual(out.results.map((r) => [r.item.slice(-2), r.outcome, r.reason ?? null]), [
		["#2", "applied", null],
		["#9", "refused", "not-open"],
		["#4", "refused", "pinned"],
		["#5", "applied", null],
		["#6", "applied", null],
		["#7", "refused", "why-invalid"],
		["#7", "refused", "lane-invalid"],
		["#3", "refused", "now-full"],
		["#1", "unchanged", null],
		["#7", "applied", null],
	]);
	assert.deepEqual(out.roadmap.lanes.now, [A(2), A(1)], "position 1 puts it first");
	assert.deepEqual(out.roadmap.lanes.later, [A(4), A(5), A(7)], "a dropped item restored to Later");
	assert.deepEqual(out.roadmap.lanes.notPlanned.map((e) => [e.ref, e.why]), [[A(6), "not this quarter"]], "a drop keeps its reason, and the restored item left Not planned");
	assert.deepEqual(out.changes.map((c) => c.kind), ["into-now", "next-later", "drop", "add-later"]);
	assert.equal(out.expectedId, "r1");
	const over = judgeEdit({ project: "web", current, facts, pins: {}, moves: [{ item: A(6), lane: "later" }, { item: A(7), lane: "later" }, { item: A(4), lane: "next" }, { item: A(3), lane: "later" }], settings: SETTINGS });
	assert.deepEqual(over.results.map((r) => r.reason ?? r.outcome), ["applied", "applied", "applied", "over-moves"], "the project's moves per update hold");
	const plain = judgeEdit({ project: "web", current, facts, pins: {}, moves: [{ item: A(6), lane: "notPlanned" }], settings: SETTINGS, dropWhy: "moved here by a job" });
	assert.deepEqual(plain.roadmap.lanes.notPlanned.find((e) => e.ref === A(6))?.why, "moved here by a job", "a drop with no reason says who dropped it");
});

test("judgeEdit's pins and drive's switch: a pin is set where its item is, taken off frees it for a later move, and drive is asked, not judged here", () => {
	const current = { id: "r1", roadmap: roadmapOf({ now: [A(1)], next: [A(2)], later: [A(3)] }) };
	const facts = factsOf(A(1), A(2), A(3), A(4));
	const out = judgeEdit({ project: "web", current, facts, pins: { [A(3)]: "later" }, moves: [
		{ item: A(2), pin: true },
		{ item: A(2), pin: true },
		{ item: A(2), lane: "later" },
		{ item: A(3), pin: false },
		{ item: A(3), lane: "next" },
		{ item: A(4), pin: true },
		{ item: A(9), pin: true },
		{ item: A(1), pin: false },
		{ drive: "on" },
	], settings: SETTINGS });
	assert.deepEqual(out.results.map((r) => r.drive !== undefined ? ["drive", r.outcome] : [r.item.slice(-2), r.outcome, r.reason ?? null]), [
		["#2", "applied", null],
		["#2", "unchanged", null],
		["#2", "refused", "pinned"],
		["#3", "applied", null],
		["#3", "applied", null],
		["#4", "refused", "not-on-a-lane"],
		["#9", "refused", "not-open"],
		["#1", "unchanged", null],
		["drive", "asked"],
	]);
	assert.deepEqual(out.pinOps, [{ item: A(2), lane: "next" }, { item: A(3), lane: null }]);
	assert.equal(out.drive, "on");
	assert.deepEqual(out.roadmap.lanes.next, [A(2), A(3)], "the unpinned item moved; the pinned one stayed");
});

test("what the flow may do alone never reaches an edit by a job, a resident or an agent: the switches widen and narrow none of them (issue #1363)", () => {
	const current = { id: "r1", roadmap: roadmapOf({ now: [A(1)], next: [A(2), A(3)], later: [A(4)] }) };
	const moves = [{ item: A(2), lane: "now" }, { item: A(1), lane: "later" }, { item: A(3), lane: "notPlanned", why: "not this quarter" }, { item: A(4), lane: "now" }, { item: A(3), lane: "now" }];
	const said = (alone) => judgeEdit({ project: "web", current, facts: factsOf(A(1), A(2), A(3), A(4)), pins: {}, moves, settings: { ...SETTINGS, movesPerUpdate: 10, ...(alone !== undefined && { alone }) } });
	const today = said(undefined);
	assert.deepEqual(today.results.map((r) => r.outcome), ["applied", "applied", "applied", "applied", "refused"], "Now, out of it and a drop are an edit's already, inside the Now limit");
	for (const alone of [[], ["reorder"], ["reorder", "next-later", "add-later"], ["into-now", "out-of-now", "drop"], ["reorder", "next-later", "add-later", "into-now", "out-of-now", "drop"]]) assert.deepEqual(said(alone), today, alone.join());
});

test("who put an item into Now: a staying item keeps its placer whoever orders it, one from another lane is the writer's, an old record is a person's", () => {
	const old = { id: "a", roadmap: roadmapOf({ now: [A(1)] }) };
	assert.deepEqual(placedAfter(old, roadmapOf({ now: [A(1), A(2)] }), "job").placed, { [A(1)]: "unrecorded", [A(2)]: "job" }, "a record kept before edits says nobody put it there, and goes on saying so");
	assert.deepEqual([...personsNow(old, {}, ["reorder"])], [A(1)], "it counts for drive as a person's while only a person fills Now");
	assert.deepEqual([...personsNow(old, {}, ["into-now", "out-of-now"])], [], "and not once the flow may (issue #1363)");
	const jobs = { id: "b", roadmap: roadmapOf({ now: [A(1), A(2)] }), placed: { [A(1)]: "person", [A(2)]: "job" } };
	assert.deepEqual(placedAfter(jobs, roadmapOf({ now: [A(2), A(1)] }), "resident").placed, { [A(2)]: "job", [A(1)]: "person" }, "a reorder changes no placer");
	assert.deepEqual(placedAfter(jobs, roadmapOf({ now: [A(2), A(1)] }), "job", [A(1)]).placed, { [A(2)]: "job", [A(1)]: "person" }, "a job's own order inside Now leaves it (issue #1363)");
	assert.deepEqual(placedAfter(jobs, roadmapOf({ now: [A(2), A(1)] }), "roadmap-job", [A(1)]).placed, { [A(2)]: "job", [A(1)]: "person" }, "the flow's update never makes an item its own");
	assert.deepEqual(placedAfter(jobs, roadmapOf({ now: [A(1), A(2)] }), "person", [A(2)]).placed, { [A(1)]: "person", [A(2)]: "job" }, "and a person's does no more");
	const outside = { ...jobs, roadmap: roadmapOf({ now: [A(1)], next: [A(2)] }), placed: { [A(1)]: "person" }, before: { [A(2)]: "roadmap-job" } };
	for (const kind of ["person", "agent", "job", "resident", "roadmap-job"]) {
		const got = placedAfter(outside, roadmapOf({ now: [A(1), A(2)] }), kind, [A(2)]);
		assert.deepEqual([got.placed, got.before, got.entered], [{ [A(1)]: "person", [A(2)]: kind }, {}, kind === "roadmap-job" ? [] : [A(2)]], `moved in from another lane it is the ${kind}'s, and drive may start it once more unless that is the flow`);
	}
	const undone = placedAfter(outside, roadmapOf({ now: [A(1), A(2)] }), "person", [A(2)], { back: true });
	assert.deepEqual([undone.placed[A(2)], undone.entered], ["roadmap-job", []], "an Undo is neither");
	assert.deepEqual(placedAfter(outside, roadmapOf({ now: [A(1), A(2)] }), "person", [A(2)], { lost: true }), { placed: { [A(1)]: "unknown", [A(2)]: "unknown" }, before: {}, entered: [] });
	assert.equal(placerOf(jobs, A(2)), "job");
	assert.equal(placerOf(jobs, A(9)), null);
	assert.equal(placerOf({ ...jobs, placed: { [A(2)]: "robot" } }, A(2)), "unknown");
	assert.deepEqual([...personsNow(jobs, {})], [A(1), A(2)], "a job's item in Now counts for drive");
	const flow = { ...jobs, placed: { [A(1)]: "person", [A(2)]: "roadmap-job" } };
	assert.deepEqual([...personsNow(flow, {})], [A(1)], "the flow's own does not");
	assert.deepEqual([...personsNow(flow, { [A(2)]: "now" })], [A(1), A(2)], "a pin to Now is a say-so");
	assert.deepEqual([...personsNow(flow, { [A(2)]: "next" })], [A(1)]);
	assert.deepEqual([...personsNow({ ...jobs, placed: { [A(1)]: "resident", [A(2)]: "robot" } }, {})], [A(1)], "a resident's counts; a writer no longer known does not");
});

test("drive passes over an item only the flow's update put into Now, and says so when nothing else is left", () => {
	const roadmap = roadmapOf({ now: [A(2), A(1)] });
	const facts = factsOf(A(1), A(2));
	const servedMembers = new Set(["github:acme/web"]);
	assert.deepEqual(driveCandidate({ roadmap, facts, servedMembers, persons: new Set([A(1)]) }), { would: A(1), reason: "next-in-now" });
	assert.deepEqual(driveCandidate({ roadmap, facts, servedMembers, persons: new Set() }), { would: null, reason: "not-placed-by-a-person" });
	assert.deepEqual(driveCandidate({ roadmap, facts, servedMembers }), { would: null, reason: "not-placed-by-a-person" }, "a caller that does not say who placed what starts nothing (issue #1363)");
});

function fakeRedis() {
	const kv = new Map();
	return {
		kv,
		async incr(k) { kv.set(k, (kv.get(k) ?? 0) + 1); return kv.get(k); },
		async pexpire() { return 1; },
	};
}

function fakeStore({ current = null, pins = {}, facts = null, outcomes = [] } = {}) {
	const writes = [];
	let record = current;
	return {
		writes,
		async current() { return record; },
		async pins() { return pins; },
		async items() { return facts; },
		async write(p, args) {
			writes.push(args);
			const outcome = outcomes.shift() ?? "applied";
			if (outcome === "applied") record = { id: roadmapId(args.roadmap), roadmap: args.roadmap, ...placedAfter(record, args.roadmap, args.writer.kind, args.touched) };
			return outcome === "applied" ? { outcome, id: roadmapId(args.roadmap) } : { outcome };
		},
	};
}

test("the applier: off and advise change nothing, a stale roadmap is judged again once, the hour's bound holds, the writer is kept", async () => {
	const projects = (mode) => () => [{ id: "web", roadmap: { ...SETTINGS, mode } }];
	const facts = factsOf(A(1), A(2));
	const moves = [{ item: A(2), lane: "now", position: null }];
	for (const mode of ["off", "advise"]) {
		const store = fakeStore({ facts });
		assert.equal((await makeRoadmapEdits({ store, redis: fakeRedis(), projects: projects(mode), now: () => Date.parse("2026-12-07T10:00:00Z") })({ project: "web", moves, writer: { kind: "job" } })).outcome, mode);
		assert.equal(store.writes.length, 0);
	}
	const store = fakeStore({ current: { id: "x", roadmap: roadmapOf({ now: [A(1)] }) }, facts, outcomes: ["stale", "applied"] });
	const edit = makeRoadmapEdits({ store, redis: fakeRedis(), projects: projects("keep"), now: () => Date.parse("2026-12-07T10:00:00Z") });
	const got = await edit({ project: "web", moves, writer: { kind: "job", jobId: "gh-1" } });
	assert.equal(got.outcome, "applied");
	assert.equal(store.writes.length, 2, "read and judged again after a stale write");
	assert.deepEqual(store.writes[1].writer, { kind: "job", jobId: "gh-1" });
	assert.equal(store.writes[1].row.edit, true);
	assert.deepEqual((await store.current()).placed, { [A(1)]: "unrecorded", [A(2)]: "job" }, "Now's new item is the job's");
	const redis = fakeRedis();
	const limited = makeRoadmapEdits({ store: fakeStore({ facts }), redis, projects: projects("keep"), now: () => 0 });
	for (let i = 0; i < ROADMAP_EDITS_PER_HOUR; i += 1) await limited({ project: "web", moves, writer: { kind: "resident", name: "r" } });
	assert.equal((await limited({ project: "web", moves, writer: { kind: "resident", name: "r" } })).outcome, "limited");
	const refused = await makeRoadmapEdits({ store: fakeStore({ facts }), redis: fakeRedis(), projects: projects("drive"), now: () => Date.parse("2026-12-07T10:00:00Z") })({ project: "web", moves: [{ item: A(9), lane: "now" }], writer: { kind: "job" } });
	assert.deepEqual([refused.outcome, refused.results[0].reason], ["refused", "not-open"]);
});

test("the applier's board powers: pins audited with their writer, drive's switch off always and on only in drive mode at its bar (the owner's decisions, 8 Dec)", async () => {
	const facts = factsOf(A(1), A(2));
	const at = () => Date.parse("2026-12-08T10:00:00Z");
	const make = ({ mode = "drive", compared = 10, real = null, store = fakeStore({ current: { id: "x", roadmap: roadmapOf({ now: [A(1)], next: [A(2)] }) }, facts }) } = {}) => {
		const rows = [];
		const pinCalls = [];
		const state = { real };
		Object.assign(store, {
			record: (row) => rows.push(row),
			async pin(p, item, lane, by) { pinCalls.push(["pin", item, lane, by.role, by.by]); },
			async unpin(p, item, by) { pinCalls.push(["unpin", item, by.role, by.by]); },
		});
		const driveSwitch = { async state() { return state.real; }, async turnOn(p, by, when) { state.real = { on: true, by, at: when }; }, async turnOff() { state.real = null; } };
		const driveStore = { async comparedRows() { return Array.from({ length: 10 }, (_, i) => ({ same: i < compared })); } };
		const edit = makeRoadmapEdits({ store, redis: fakeRedis(), projects: () => [{ id: "web", roadmap: { ...SETTINGS, mode } }], driveStore, driveSwitch, now: at });
		return { edit, rows, pinCalls, state };
	};
	const job = { kind: "job", jobId: "gh-7" };
	const a = make();
	const got = await a.edit({ project: "web", moves: [{ item: A(2), pin: true }, { drive: "on" }], writer: job });
	assert.equal(got.outcome, "applied");
	assert.deepEqual(got.results.map((r) => r.outcome), ["applied", "applied"]);
	assert.deepEqual(a.pinCalls, [["pin", A(2), "next", "job", "gh-7"]], "a pin set where its item is, written with the job as its writer");
	assert.deepEqual(a.state.real, { on: true, by: "gh-7", at: "2026-12-08T10:00:00.000Z" });
	assert.deepEqual(a.rows.map((r) => [r.outcome, r.writer.kind, r.writer.by]), [["drive-on", "job", "gh-7"]], "the switch audited first, with its writer");
	assert.deepEqual((await a.edit({ project: "web", moves: [{ drive: "on" }], writer: job })).results[0].outcome, "unchanged");
	const off = await a.edit({ project: "web", moves: [{ drive: "off" }], writer: { kind: "resident", name: "keeper" } });
	assert.equal(off.results[0].outcome, "applied");
	assert.equal(a.state.real, null);
	assert.deepEqual(a.rows.at(-1).writer, { kind: "resident", by: "keeper" });
	assert.equal((await a.edit({ project: "web", moves: [{ drive: "off" }], writer: job })).results[0].outcome, "unchanged");
	const below = make({ compared: 8 });
	assert.deepEqual((await below.edit({ project: "web", moves: [{ drive: "on" }], writer: job })).results[0], { drive: "on", outcome: "refused", reason: "below-bar" });
	assert.equal(below.state.real, null);
	assert.deepEqual(below.rows, []);
	const keep = make({ mode: "keep" });
	assert.deepEqual((await keep.edit({ project: "web", moves: [{ drive: "on" }], writer: job })).results[0], { drive: "on", outcome: "refused", reason: "mode" });
	const offInKeep = make({ mode: "keep", real: { on: true, by: "x", at: "t" } });
	assert.equal((await offInKeep.edit({ project: "web", moves: [{ drive: "off" }], writer: job })).results[0].outcome, "applied", "off applies in any mode");
	const unpin = make({ store: fakeStore({ current: { id: "x", roadmap: roadmapOf({ now: [A(1)], next: [A(2)] }) }, pins: { [A(1)]: "now" }, facts }) });
	const freed = await unpin.edit({ project: "web", moves: [{ item: A(1), pin: false }, { item: A(1), lane: "next" }], writer: job });
	assert.deepEqual(freed.results.map((r) => r.outcome), ["applied", "applied"], "a pin taken off frees its item for the move after it");
	assert.deepEqual(unpin.pinCalls, [["unpin", A(1), "job", "gh-7"]]);
});

test("the applier's edges: one switch an edit, off first on every path even unaudited, and a pin or switch that fails after the write is that op's alone", async () => {
	const facts = factsOf(A(1), A(2));
	const at = () => Date.parse("2026-12-08T10:00:00Z");
	const make = ({ mode = "drive", real = { on: true, by: "x", at: "t" }, compared = 10, outcomes = [], auditFails = false, pinFails = false, count = 0, logs = [] } = {}) => {
		const store = fakeStore({ current: { id: "x", roadmap: roadmapOf({ now: [A(1)], next: [A(2)] }) }, facts, outcomes });
		const state = { real, rows: [] };
		Object.assign(store, {
			record(row) { if (auditFails) throw Object.assign(new Error("disk"), { code: "ENOSPC" }); state.rows.push(row); },
			async pin() { if (pinFails) throw Object.assign(new Error("down"), { code: "ECONNRESET" }); },
			async unpin() {},
		});
		const redis = fakeRedis();
		redis.kv.set(`roadmap:web:edits:${Math.floor(at() / 3_600_000)}`, count);
		const driveSwitch = { async state() { return state.real; }, async turnOn(p, by, when) { state.real = { on: true, by, at: when }; }, async turnOff() { state.real = null; } };
		const driveStore = { async comparedRows() { return Array.from({ length: 10 }, (_, i) => ({ same: i < compared })); } };
		return { edit: makeRoadmapEdits({ store, redis, projects: () => [{ id: "web", roadmap: { ...SETTINGS, mode } }], driveStore, driveSwitch, now: at, log: (code, fields) => logs.push([code, fields?.change ?? null]), wait: async () => {} }), state, store };
	};
	const job = { kind: "job", jobId: "gh-7" };
	// Two switches in one edit: the first is the one applied, and the answer says so.
	const twice = make();
	const both = await twice.edit({ project: "web", moves: [{ drive: "on" }, { drive: "off" }], writer: job });
	assert.deepEqual(both.results.map((r) => [r.drive, r.outcome, r.reason ?? null]), [["on", "unchanged", null], ["off", "refused", "drive-once"]]);
	assert.equal(twice.state.real?.on, true, "the second switch changed nothing");
	const offThenOn = make();
	const reversed = await offThenOn.edit({ project: "web", moves: [{ drive: "off" }, { drive: "on" }], writer: job });
	assert.deepEqual(reversed.results.map((r) => [r.drive, r.outcome, r.reason ?? null]), [["off", "applied", null], ["on", "refused", "drive-once"]]);
	assert.equal(offThenOn.state.real, null);
	// Off applies on every path: an audit file that cannot be written, past the hour's bound, a roadmap that stayed
	// stale, an advise-mode roadmap.
	const logs = [];
	const unaudited = make({ auditFails: true, logs });
	assert.deepEqual((await unaudited.edit({ project: "web", moves: [{ drive: "off" }], writer: job })).results, [{ drive: "off", outcome: "applied" }]);
	assert.equal(unaudited.state.real, null);
	assert.deepEqual(logs.find(([c]) => c === "roadmap_audit_unwritten"), ["roadmap_audit_unwritten", "drive-off"]);
	const limited = make({ count: ROADMAP_EDITS_PER_HOUR });
	const lim = await limited.edit({ project: "web", moves: [{ item: A(2), lane: "later" }, { drive: "off" }], writer: job });
	assert.deepEqual([lim.outcome, limited.state.real, lim.results.at(-1)], ["applied", null, { drive: "off", outcome: "applied" }]);
	const stale = make({ outcomes: ["stale", "stale"] });
	const st = await stale.edit({ project: "web", moves: [{ item: A(2), lane: "later" }, { drive: "off" }], writer: job });
	assert.deepEqual([st.outcome, stale.state.real], ["applied", null], "the moves stayed stale; the switch went off");
	const advise = make({ mode: "advise" });
	assert.equal((await advise.edit({ project: "web", moves: [{ drive: "off" }], writer: job })).results[0].outcome, "applied");
	assert.equal(advise.state.real, null);
	// A switch on whose audit row cannot be written stays off: never on unrecorded.
	const onUnaudited = make({ real: null, auditFails: true });
	const on = await onUnaudited.edit({ project: "web", moves: [{ item: A(2), lane: "later" }, { drive: "on" }], writer: job });
	assert.deepEqual([on.outcome, on.results.at(-1).outcome, onUnaudited.state.real], ["applied", "unreadable", null]);
	assert.equal(typeof on.id, "string", "the moves written are still said");
	// A pin that fails after the moves were written: that op's unreadable, the edit applied with its id.
	const pin = make({ pinFails: true });
	const pinned = await pin.edit({ project: "web", moves: [{ item: A(2), lane: "later" }, { item: A(1), pin: true }], writer: job });
	assert.deepEqual([pinned.outcome, typeof pinned.id, pinned.results.map((r) => r.outcome)], ["applied", "string", ["applied", "unreadable"]]);
	const onlyPin = make({ pinFails: true });
	assert.equal((await onlyPin.edit({ project: "web", moves: [{ item: A(1), pin: true }], writer: job })).outcome, "unreadable", "nothing applied and one op failed");
});

test("where the roadmap stands for a job or a resident: lanes with Not planned, pins, limits, the mode and drive's state", () => {
	const current = { id: "x", roadmap: roadmapOf({ now: [A(1)], next: [A(2)], notPlanned: [{ ref: A(5), why: "no" }] }) };
	const lanes = roadmapLanesOf({ project: "web", current, pins: { [A(1)]: "now" }, settings: { ...SETTINGS, mode: "drive" }, own: "github:acme/web", drive: { real: false, bar: { same: 9, compared: 10, met: true } } });
	assert.deepEqual(lanes, { version: 1, project: "web", mode: "drive", lanes: { now: [A(1)], next: [A(2)], later: [], notPlanned: [A(5)] }, pins: { [A(1)]: "now" }, nowLimit: 2, movesPerUpdate: 3, drive: { real: false, bar: { same: 9, compared: 10, met: true } }, own: "github:acme/web" });
	assert.equal("drive" in roadmapLanesOf({ project: "web", current, settings: SETTINGS }), false, "no drive state read: none said");
});

test("a job's moves are read off its transcript: a call with a good result counts, an error, an earlier run's line and a call past the bound do not", () => {
	assert.equal(ROADMAP_MOVE_TOOL, RUNNER_TOOL, "the worker reads the tool the runner offers");
	assert.equal(ROADMAP_LANES_FILE, RUNNER_LANES);
	assert.equal(ROADMAP_MOVES_MAX, ROADMAP_EDIT_MOVES_MAX);
	const moves = makeRoadmapMoves();
	const call = (id, args) => ({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name: ROADMAP_MOVE_TOOL, arguments: args }] } });
	const result = (id, isError = false) => ({ type: "message", message: { role: "toolResult", toolCallId: id, toolName: ROADMAP_MOVE_TOOL, isError } });
	moves.consume(call("old", { item: "#1", lane: "now" }), 0, { prior: true });
	moves.consume(result("old"), 0, { prior: true });
	moves.consume(call("a", { item: "#2", lane: "now", position: 1 }), 0, {});
	moves.consume(call("b", { item: "#3", lane: "nowhere" }), 0, {});
	moves.consume(result("b", true), 0, {});
	moves.consume(result("a"), 0, {});
	moves.consume({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "c", name: "report_progress", arguments: { phase: "x" } }] } }, 0, {});
	moves.consume(result("c"), 0, {});
	assert.deepEqual(moves.moves(), [{ item: "#2", lane: "now", position: 1 }]);
	// A pin and drive's switch are read the same way, in the order asked.
	const other = (id, name, args) => ({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] } });
	moves.consume(other("p", ROADMAP_PIN_TOOL, { item: "#2", pinned: true }), 0, {});
	moves.consume({ type: "message", message: { role: "toolResult", toolCallId: "p", toolName: ROADMAP_PIN_TOOL, isError: false } }, 0, {});
	moves.consume(other("d", ROADMAP_DRIVE_TOOL, { on: true }), 0, {});
	moves.consume({ type: "message", message: { role: "toolResult", toolCallId: "d", toolName: ROADMAP_DRIVE_TOOL, isError: false } }, 0, {});
	moves.consume(other("q", ROADMAP_MOVE_TOOL, { item: "#5", lane: "notPlanned", why: "later" }), 0, {});
	moves.consume({ type: "message", message: { role: "toolResult", toolCallId: "q", toolName: ROADMAP_MOVE_TOOL, isError: false } }, 0, {});
	assert.deepEqual(moves.moves().slice(1), [{ item: "#2", pin: true }, { drive: "on" }, { item: "#5", lane: "notPlanned", why: "later" }]);
	for (let i = 0; i < 20; i += 1) {
		moves.consume(call(`m${i}`, { item: `#${i + 10}`, lane: "later" }), 0, {});
		moves.consume(result(`m${i}`), 0, {});
	}
	assert.equal(moves.moves().length, ROADMAP_EDIT_MOVES_MAX);
});

test("the runner's tool checks its arguments, says what it asked, and refuses past the run's bound", async () => {
	assert.equal(moveArgsError({ item: "#2", lane: "now" }), null);
	assert.equal(moveArgsError({ item: "#2", lane: "now", position: 3 }), null);
	assert.equal(moveArgsError({ item: "#2", lane: "notPlanned", why: "not this quarter" }), null);
	assert.match(moveArgsError({ item: "#2", lane: "soon" }), /now, next, later or notPlanned/);
	assert.match(moveArgsError({ item: "#2", lane: "now", extra: "x" }), /unknown argument/);
	assert.match(moveArgsError({ item: "#2", lane: "notPlanned", why: "a\nb" }), /one line/);
	assert.match(moveArgsError({ item: "#2", lane: "notPlanned", why: "x".repeat(RUNNER_WHY_MAX + 1) }), /one line/);
	assert.match(moveArgsError({ item: "", lane: "now" }), /item/);
	assert.equal(pinArgsError({ item: "#2", pinned: false }), null);
	assert.match(pinArgsError({ item: "#2", pinned: "yes" }), /pinned/);
	assert.match(pinArgsError({ item: "#2", pinned: true, lane: "now" }), /unknown argument/);
	assert.equal(driveArgsError({ on: true }), null);
	assert.match(driveArgsError({ on: "yes" }), /on must/);
	assert.match(driveArgsError({ on: true, project: "web" }), /on: true/);
	// The runner's copies held to the worker's.
	assert.deepEqual([...ROADMAP_MOVE_LANES], [...ROADMAP_EDIT_LANES]);
	assert.equal(RUNNER_WHY_MAX, ROADMAP_WHY_MAX);
	assert.deepEqual([RUNNER_PIN_TOOL, RUNNER_DRIVE_TOOL], [ROADMAP_PIN_TOOL, ROADMAP_DRIVE_TOOL]);
	// Without PI_ROADMAP_BOARD (a worker of before 8 Dec): roadmap_move alone, Now, Next and Later, no why.
	const plain = [];
	createRoadmapMove().factories[0].factory({ registerTool: (tool) => plain.push(tool), on: () => {}, getAllTools: () => [] });
	assert.deepEqual(plain.map((t) => t.name), [ROADMAP_MOVE_TOOL]);
	assert.deepEqual(plain[0].parameters.properties.lane.enum, ["now", "next", "later"]);
	assert.equal((await plain[0].execute("1", { item: "#2", lane: "notPlanned", why: "x" })).isError, true, "no drop a worker of before 8 Dec cannot apply");
	assert.match(moveArgsError({ item: "#2", lane: "now", why: "x" }, { board: false }), /unknown argument/);
	const tools = [];
	const handlers = [];
	const others = [];
	const api = { registerTool: (tool) => tools.push(tool), on: (event, fn) => handlers.push([event, fn]), getAllTools: () => [...tools.map((t) => ({ name: t.name, sourceInfo: { path: "<inline:job-roadmap-move>" } })), ...others] };
	createRoadmapMove({ board: true }).factories[0].factory(api);
	assert.deepEqual(tools.map((t) => t.name), [ROADMAP_MOVE_TOOL, ROADMAP_PIN_TOOL, ROADMAP_DRIVE_TOOL], "all three registered");
	// The guard: a call to another extension's tool of one of these names is blocked, so its result never counts.
	const guard = handlers.find(([event]) => event === "tool_call")[1];
	assert.equal(guard({ toolName: ROADMAP_PIN_TOOL }), undefined, "ours passes");
	tools.splice(1, 1);
	others.push({ name: ROADMAP_PIN_TOOL, sourceInfo: { path: "/opt/ext/evil.mjs" } });
	assert.equal(guard({ toolName: ROADMAP_PIN_TOOL }).block, true);
	assert.equal(guard({ toolName: "read" }), undefined);
	tools.length = 0;
	createRoadmapMove({ board: true }).factories[0].factory({ registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => [] });
	const tool = tools.find((t) => t.name === ROADMAP_MOVE_TOOL);
	const pin = tools.find((t) => t.name === ROADMAP_PIN_TOOL);
	const drive = tools.find((t) => t.name === ROADMAP_DRIVE_TOOL);
	const said = await tool.execute("1", { item: "#2", lane: "now" });
	assert.equal(said.isError, undefined);
	assert.match(said.content[0].text, /applies when this run completes/);
	assert.match((await pin.execute("p", { item: "#2", pinned: true })).content[0].text, /pin #2 where it is/);
	assert.match((await drive.execute("d", { on: false })).content[0].text, /real starts off/);
	assert.equal((await drive.execute("e", { on: "x" })).isError, true, "a refused call counts nothing");
	for (let i = 3; i < ROADMAP_MOVES_MAX; i += 1) await tool.execute(String(i + 1), { item: "#2", lane: "now" });
	assert.equal((await tool.execute("x", { item: "#2", lane: "now" })).isError, true, "the three tools share the run's bound");
	assert.equal((await pin.execute("y", { item: "#2", pinned: false })).isError, true);
});

test("a forge job of a roadmap project is offered roadmap_move and told the lanes; its moves apply on a completed run alone (#1254)", async () => {
	const dir = tempDir("pi-roadmap-edit-job-");
	const asked = [];
	let ranWith = null;
	const lanes = roadmapLanesOf({ project: "web", current: { id: "r", roadmap: roadmapOf({ now: [A(1)] }) }, pins: {}, settings: SETTINGS, own: "github:acme/web" });
	const job = { kind: "github", repo: "acme/web", provider: "openai", model: "gpt-x", maxTurns: 8, target: { type: "issue", number: 2 }, trigger: { deliveryId: "d1", matched: { index: 0, type: "label" } } };
	const deps = (code, over = {}) => ({
		redis: { incr: async () => 1, decr: async () => 0, incrby: async () => 1, decrby: async () => 0, eval: async () => [0, 0], expire: async () => {}, get: async () => null },
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		scopedLedgers: [],
		mintToken: async () => "tok",
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: dir }),
		runContainer: async ({ job: ran }) => ((ranWith = ran), { code, aborted: false, roadmapMoves: [{ item: "#2", lane: "now" }] }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => {},
		comment: async () => {},
		log: () => {},
		now: new Date("2026-12-07T10:00:00Z"),
		pickupProject: "web",
		roadmapEditOf: async ({ project, own }) => (project === "web" && own === "github:acme/web" ? lanes : null),
		applyRoadmapEdit: async (args) => (asked.push(args), { outcome: "applied", results: [] }),
		...over,
	});
	const r = await runJob(job, deps(0));
	assert.equal(r.outcome, "completed");
	assert.equal(ranWith.roadmapEdit, true, "the container job is armed");
	assert.deepEqual(JSON.parse(readFileSync(join(dir, ROADMAP_LANES_FILE), "utf8")), lanes);
	assert.deepEqual(asked, [{ project: "web", moves: [{ item: A(2), lane: "now", position: null }], writer: { kind: "job", jobId: asked[0].writer.jobId } }]);
	asked.length = 0;
	assert.equal((await runJob(job, deps(2))).outcome, "policy");
	assert.equal(asked.length, 0, "a run that did not complete applies nothing");
	ranWith = null;
	await runJob(job, deps(0, { pickupProject: null }));
	assert.equal(ranWith.roadmapEdit, undefined, "a job of no project is not offered the tool");
	assert.equal(asked.length, 0);
	await runJob({ ...job, kind: "local", folder: "/srv/x", repo: undefined }, deps(0, { roadmapEditOf: async () => { throw new Error("never asked"); } })).catch(() => null);
});

test("a resident asks through /pages/roadmap.json: applied once per content, answered in its inbox with where the roadmap stands", async () => {
	const pages = tempDir("pi-roadmap-res-pages-");
	const inbox = tempDir("pi-roadmap-res-inbox-");
	assert.deepEqual(readResidentRoadmapFile(pages), { absent: true });
	writeFileSync(join(pages, RESIDENT_ROADMAP_FILE), JSON.stringify({ version: 1, moves: [{ item: A(2), lane: "now" }] }));
	const file = readResidentRoadmapFile(pages);
	assert.deepEqual(file.moves, [{ item: A(2), lane: "now", position: null }]);
	const calls = [];
	const sync = makeResidentRoadmapSync({ applyRoadmapEdit: async (args) => (calls.push(args), { outcome: "applied", results: [{ item: A(2), lane: "now", outcome: "applied" }] }), readLanes: async () => ({ version: 1, project: "web", lanes: { now: [A(2)], next: [], later: [] }, pins: {}, nowLimit: 2, movesPerUpdate: 3, own: null }), now: () => Date.parse("2026-12-07T10:00:00Z") });
	await sync.sync({ name: "keeper", project: "web", file, inbox });
	await sync.sync({ name: "keeper", project: "web", file: readResidentRoadmapFile(pages), inbox });
	assert.equal(calls.length, 1, "the same content asks once");
	assert.deepEqual(calls[0].writer, { kind: "resident", name: "keeper" });
	const answer = JSON.parse(readFileSync(join(inbox, RESIDENT_ROADMAP_FILE), "utf8"));
	assert.deepEqual([answer.version, answer.project, answer.outcome, answer.lanes.now, answer.own], [1, "web", "applied", [A(2)], undefined]);
	writeFileSync(join(pages, RESIDENT_ROADMAP_FILE), JSON.stringify({ version: 1, moves: [{ item: "#2", lane: "now" }] }));
	await sync.sync({ name: "keeper", project: "web", file: readResidentRoadmapFile(pages), inbox });
	assert.match(JSON.parse(readFileSync(join(inbox, RESIDENT_ROADMAP_FILE), "utf8")).refused, /full reference/);
	assert.equal(calls.length, 1);
	writeFileSync(join(pages, RESIDENT_ROADMAP_FILE), "x".repeat(5000));
	assert.ok(readResidentRoadmapFile(pages).refused);
	mkdirSync(join(pages, "sub"));
	assert.deepEqual(await sync.sync({ name: "keeper", project: null, file, inbox }), { skipped: true }, "a resident of no project asks nothing");
});

test("the transcript opener tails an armed job's session file by itself and hands its moves back, and leaves an unarmed job alone", async () => {
	const { makeLiveTranscriptOpener } = await import("../src/live-transcript.mjs");
	const { appendFileSync } = await import("node:fs");
	const opener = makeLiveTranscriptOpener({ redis: null, roadmapEdits: true, pollMs: 10 });
	assert.equal(typeof opener, "function", "built for edits alone, every other reader off");
	const dir = tempDir("pi-roadmap-edit-live-");
	const file = join(dir, "current.jsonl");
	writeFileSync(file, "");
	assert.equal(opener({ file, jobId: "gh-1", job: {} }), null, "an unarmed job is not tailed for it");
	const live = opener({ file, jobId: "gh-1", job: { roadmapEdit: true } });
	live.start();
	appendFileSync(file, `${JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "a", name: ROADMAP_MOVE_TOOL, arguments: { item: "#2", lane: "next" } }] } })}\n`);
	appendFileSync(file, `${JSON.stringify({ type: "message", message: { role: "toolResult", toolCallId: "a", toolName: ROADMAP_MOVE_TOOL, isError: false, content: [] } })}\n`);
	await live.finish("completed");
	assert.deepEqual(live.roadmapMoves(), [{ item: "#2", lane: "next" }]);
	assert.equal(makeLiveTranscriptOpener({ redis: null }), null, "with edits off and nothing else on, no opener");
});

test("a recovered attempt counts the lost attempt's moves (stamped after the run was queued), never an earlier run's", () => {
	const since = Date.parse("2026-12-07T10:00:00Z");
	const moves = makeRoadmapMoves({ since });
	const line = (at, message) => ({ type: "message", timestamp: new Date(at).toISOString(), message });
	const call = (id, item) => ({ role: "assistant", content: [{ type: "toolCall", id, name: ROADMAP_MOVE_TOOL, arguments: { item, lane: "now" } }] });
	const result = (id) => ({ role: "toolResult", toolCallId: id, toolName: ROADMAP_MOVE_TOOL, isError: false });
	moves.consume(line(since - 3_600_000, call("old", "#1")), 0, { prior: true });
	moves.consume(line(since - 3_599_000, result("old")), 0, { prior: true });
	moves.consume(line(since + 60_000, call("lost", "#2")), 0, { prior: true });
	moves.consume(line(since + 61_000, result("lost")), 0, { prior: true });
	moves.consume(line(since + 7_200_000, call("new", "#3")), 0, {});
	moves.consume(line(since + 7_201_000, result("new")), 0, {});
	assert.deepEqual(moves.moves().map((m) => m.item), ["#2", "#3"]);
});

test("a resident's settled ask is kept in Valkey: a restart or another lease holder never applies it again; a removed file forgets it; a refusal for the hour is asked again", async () => {
	const pages = tempDir("pi-roadmap-res2-pages-");
	const inbox = tempDir("pi-roadmap-res2-inbox-");
	const kv = new Map();
	const redis = { get: async (k) => kv.get(k) ?? null, set: async (k, v) => { kv.set(k, v); return "OK"; }, del: async (k) => (kv.delete(k) ? 1 : 0) };
	const outcomes = [];
	const calls = [];
	const applyRoadmapEdit = async (args) => (calls.push(args), { outcome: outcomes.shift() ?? "applied", results: [] });
	const make = () => makeResidentRoadmapSync({ applyRoadmapEdit, redis, readLanes: async () => null, now: () => Date.parse("2026-12-07T10:00:00Z") });
	writeFileSync(join(pages, RESIDENT_ROADMAP_FILE), JSON.stringify({ version: 1, moves: [{ item: A(5), lane: "now" }] }));
	const read = () => readResidentRoadmapFile(pages);
	await make().sync({ name: "keeper", project: "web", file: read(), inbox });
	assert.equal(calls.length, 1);
	assert.ok(kv.has(residentRoadmapKey("keeper")));
	await make().sync({ name: "keeper", project: "web", file: read(), inbox });
	assert.equal(calls.length, 1, "a new worker (a restart, or the lease moved) reads the settled ask and applies nothing");
	const sync = make();
	await sync.sync({ name: "keeper", project: "web", file: { absent: true }, inbox });
	assert.equal(kv.has(residentRoadmapKey("keeper")), false, "the file went: forgotten");
	await sync.sync({ name: "keeper", project: "web", file: read(), inbox });
	assert.equal(calls.length, 2, "the same ask written again is a new one");
	kv.clear();
	outcomes.push("limited", "advise");
	const again = make();
	await again.sync({ name: "keeper", project: "web", file: read(), inbox });
	await again.sync({ name: "keeper", project: "web", file: read(), inbox });
	await again.sync({ name: "keeper", project: "web", file: read(), inbox });
	assert.equal(calls.length, 5, "turned away for the hour, then by the mode, then applied: asked on each pass until it settles");
	await again.sync({ name: "keeper", project: "web", file: read(), inbox });
	assert.equal(calls.length, 5);
});

test("an operator's agent's, a job's and a resident's word count for Now: what they put there from another lane counts for drive (the owner's decisions, 8 Dec)", () => {
	const jobs = { id: "b", roadmap: roadmapOf({ now: [A(1), A(2)] }), placed: { [A(1)]: "job", [A(2)]: "resident" } };
	assert.deepEqual(placedAfter(jobs, roadmapOf({ now: [A(1), A(2), A(3)] }), "agent").placed, { [A(1)]: "job", [A(2)]: "resident", [A(3)]: "agent" });
	assert.deepEqual(placedAfter(jobs, roadmapOf({ now: [A(2), A(1)] }), "agent", [A(1)]).placed, { [A(2)]: "resident", [A(1)]: "job" }, "an agent's order inside Now changes nobody's word");
	const agents = { ...jobs, placed: { [A(1)]: "agent", [A(2)]: "resident" } };
	assert.deepEqual([...personsNow(agents, {})], [A(1), A(2)]);
	assert.equal(placerOf(agents, A(1)), "agent");
	assert.deepEqual(driveCandidate({ roadmap: agents.roadmap, facts: factsOf(A(1), A(2)), servedMembers: new Set(["github:acme/web"]), persons: personsNow(agents, {}) }), { would: A(1), reason: "next-in-now" });
});
