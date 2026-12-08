import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runJob } from "../src/processor.mjs";
import { ROADMAP_EDITS_PER_HOUR, ROADMAP_EDIT_REFUSALS, ROADMAP_LANES_FILE, ROADMAP_MOVE_TOOL, ROADMAP_PIN_TOOL, editMovesOf, editsByList, makeEditsWithLists, makeRoadmapListEdits, makeRoadmapMoves, roadmapLanesOf } from "../src/roadmap-edit.mjs";
import { ROADMAP_LIST_ID_RE, ROADMAP_LIST_PROJECTS_MAX, emptyListRoadmap, isListId, listDeclarationOf, listLanesOf, listOpenItems, makeRoadmapLists, readListBoard, storedListOf } from "../src/roadmap-lists.mjs";
import { ROADMAP_LISTS_KEY, makeRoadmapListStore, roadmapKeys, roadmapListKeys } from "../src/roadmap-store.mjs";
import { emptyRoadmap } from "../src/roadmap-plan.mjs";
import { RESIDENT_ROADMAP_FILE, makeResidentRoadmapSync, readResidentRoadmapFile } from "../src/resident-roadmap.mjs";
import { PROJECT_ID_RE } from "../src/project-id.mjs";
import { ROADMAP_LIST_ID_RE as RUNNER_LIST_ID_RE } from "../../image/runner/src/roadmap-move.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Central lists (`REQ-ROADMAPS` "Central lists"): a named roadmap that is no one project's, declared in Valkey by the
// console, its items the open items of its projects, edited by people, agents, jobs and residents of its projects
// through the same rules as a project's roadmap.

const W = (n) => `github:acme/web#${n}`;
const P = (n) => `github:acme/api#${n}`;
const B = (n) => `github:acme/billing#${n}`;
const factsOf = (member, ...refs) => ({ items: refs.map((ref) => ({ ref, kind: "issue", member, closes: [] })), repos: [{ member, state: "read" }] });
const LAUNCH = { id: "launch", name: "Launch", projects: ["web", "api"], nowLimit: 2 };
const T0 = Date.parse("2026-12-08T10:00:00Z");

test("a list's declaration: an id of the project id's rule, a name, 1 to 10 known projects once each, goals and a Now limit if wanted", () => {
	const known = ["web", "api", "billing"];
	assert.deepEqual(listDeclarationOf({ id: "launch", name: " Launch ", projects: ["web", "api"] }, { projectIds: known }), { list: { id: "launch", name: "Launch", projects: ["web", "api"] } });
	assert.deepEqual(listDeclarationOf({ id: "q1", name: "Q1", projects: ["web"], goals: "ship\nit", nowLimit: 3 }).list, { id: "q1", name: "Q1", projects: ["web"], goals: "ship\nit", nowLimit: 3 });
	for (const [raw, why] of [
		[{ id: "Launch", name: "x", projects: ["web"] }, /id is 1 to 32/],
		[{ id: "a:b", name: "x", projects: ["web"] }, /id is 1 to 32/],
		[{ id: "launch", name: "", projects: ["web"] }, /name/],
		[{ id: "launch", name: "a\nb", projects: ["web"] }, /name/],
		[{ id: "launch", name: "x", projects: [] }, /at least one project/],
		[{ id: "launch", name: "x", projects: Array.from({ length: ROADMAP_LIST_PROJECTS_MAX + 1 }, (_, i) => `p${i}`) }, /at most 10 projects/],
		[{ id: "launch", name: "x", projects: ["web", "web"] }, /each project once/],
		[{ id: "launch", name: "x", projects: ["shop"] }, /projects.json names no project shop/],
		[{ id: "launch", name: "x", projects: ["web"], goals: "x".repeat(601) }, /goals/],
		[{ id: "launch", name: "x", projects: ["web"], goals: "a\u0007b" }, /goals/],
		[{ id: "launch", name: "x", projects: ["web"], nowLimit: 0 }, /Now limit/],
		[{ id: "launch", name: "x", projects: ["web"], nowLimit: 21 }, /Now limit/],
		[{ id: "launch", name: "x", projects: ["web"], lanes: {} }, /only, not "lanes"/],
	]) assert.match(listDeclarationOf(raw, { projectIds: known }).refusal ?? "", why, JSON.stringify(raw).slice(0, 80));
	// Stored: a list every project of which went still decodes, with its notes; anything else is corrupt, never a guess.
	assert.deepEqual(storedListOf(JSON.stringify({ id: "launch", name: "Launch", projects: [], dropped: [{ project: "web", at: "2026-12-08T10:00:00.000Z" }] })), { id: "launch", name: "Launch", projects: [], dropped: [{ project: "web", at: "2026-12-08T10:00:00.000Z" }] });
	assert.equal(storedListOf(null), null);
	for (const text of ["{nope", "[]", JSON.stringify({ id: "Bad", name: "x", projects: [] }), JSON.stringify({ id: "a", name: "x", projects: ["a:b"] })]) assert.deepEqual(storedListOf(text), { corrupt: true }, text);
	// The id rule is the project id's, and the runner's copy is the worker's.
	assert.equal(ROADMAP_LIST_ID_RE.source, PROJECT_ID_RE.source);
	assert.equal(RUNNER_LIST_ID_RE.source, ROADMAP_LIST_ID_RE.source);
	assert.equal(isListId("launch-2"), true);
	assert.equal(isListId("x".repeat(33)), false);
});

test("a list's keys never meet a project's, another list's, or the lists' index, whatever the ids", () => {
	const ids = ["web", "lock", "lists", "list", "id", "a", "roadmap", "config", "x-1", "drive", "edits"];
	const stringsOf = (keys) => Object.values(keys).filter((k) => typeof k === "string");
	const projectKeys = new Set(ids.flatMap((p) => stringsOf(roadmapKeys(p))));
	const seen = new Map();
	for (const id of ids) {
		const keys = [...stringsOf(roadmapListKeys(id)), roadmapListKeys(id).edits(493_000)];
		for (const key of keys) {
			assert.ok(key.startsWith(`roadmap-list:${id}`) || key === `roadmap-list-lock:${id}`, key);
			assert.equal(projectKeys.has(key), false, `${key} is a project's key`);
			assert.notEqual(key, ROADMAP_LISTS_KEY);
			assert.equal(seen.has(key), false, `${key} is list ${seen.get(key)}'s too`);
			seen.set(key, id);
		}
		assert.equal(roadmapListKeys(id).claims, null, "a list keeps no drive claims");
	}
	for (const key of projectKeys) assert.ok(!key.startsWith("roadmap-list") && key !== ROADMAP_LISTS_KEY, key);
});

test("a list's store is the roadmap store under the list's keys: four keys to the compare and set, and its audit rows name the list", async () => {
	const touched = [];
	const evals = [];
	const rows = [];
	const redis = {
		set: async (key) => (touched.push(key), "OK"),
		get: async (key) => (touched.push(key), null),
		hgetall: async (key) => (touched.push(key), {}),
		hset: async (key) => (touched.push(key), 1),
		hdel: async (key) => (touched.push(key), 1),
		lrange: async (key) => (touched.push(key), []),
		eval: async (script, n, ...args) => (evals.push({ n, keys: args.slice(0, n) }), 1),
	};
	const store = makeRoadmapListStore({ redis, audit: { append: (row) => rows.push(row) }, host: "h", token: () => "t" });
	const roadmap = { ...emptyListRoadmap("launch"), lanes: { now: [W(1)], next: [], later: [], notPlanned: [] } };
	const out = await store.write("launch", { roadmap, expectedId: null, writer: { kind: "person", by: "ops" }, row: { outcome: "applied" }, now: T0, touched: [W(1)] });
	assert.equal(out.outcome, "applied");
	await store.pin("launch", W(1), "now", { by: "ops", now: T0 });
	await store.unpin("launch", W(1), { by: "ops", now: T0 });
	await store.pins("launch");
	await store.log("launch");
	const cas = evals.find((e) => e.n !== 1);
	assert.deepEqual(cas.keys, ["roadmap-list:launch:id", "roadmap-list:launch", "roadmap-list:launch:log", "roadmap-list:launch:placed"], "no drive claims key");
	for (const key of [...touched, ...evals.flatMap((e) => e.keys)]) assert.ok(key.startsWith("roadmap-list:launch") || key === "roadmap-list-lock:launch", key);
	assert.deepEqual(rows.map((r) => [r.list, r.project, r.outcome ?? "announced"]), [["launch", undefined, "applied"], ["launch", undefined, "pinned"], ["launch", undefined, "unpinned"]]);
});

/** A world of one list and its projects' facts, over fakes: the declarations, the list's store, the projects' store, the hour's count. */
function world({ lists = { launch: LAUNCH }, items = { web: factsOf("github:acme/web", W(1), W(2), W(3), W(4)), api: factsOf("github:acme/api", P(1), P(2), P(3)), billing: factsOf("github:acme/billing", B(1)) }, record = null, pins = {}, writes = [] } = {}) {
	const state = { record, pins: { ...pins }, written: [], pinned: [], counts: new Map(), writes: [...writes] };
	const listsApi = { readWithText: async (id) => ({ list: lists[id] ?? null, text: lists[id] ? JSON.stringify(lists[id]) : null }) };
	const listStore = {
		current: async () => state.record,
		pins: async () => ({ ...state.pins }),
		write: async (id, w) => {
			state.written.push({ id, ...w });
			const forced = state.writes.shift();
			if (forced) return forced;
			state.record = { id: `r${state.written.length}`, roadmap: w.roadmap };
			return { outcome: "applied", id: state.record.id };
		},
		pin: async (id, ref, lane, o) => (state.pinned.push([id, ref, lane, o.role]), (state.pins[ref] = lane)),
		unpin: async (id, ref, o) => (state.pinned.push([id, ref, null, o.role]), delete state.pins[ref]),
	};
	const store = { items: async (p) => items[p] ?? null, current: async () => null };
	const redis = { incr: async (k) => (state.counts.set(k, (state.counts.get(k) ?? 0) + 1), state.counts.get(k)), pexpire: async () => 1 };
	const apply = makeRoadmapListEdits({ lists: listsApi, listStore, store, redis, now: () => T0, wait: async () => {} });
	return { state, apply, lists: listsApi, listStore, store };
}
const job = { kind: "job", jobId: "gh-9" };

test("a list's edit by a job or a resident: open items of its projects only, pins hold, the list's Now limit and the moves an edit, written as the writer's", async () => {
	const pinned = { id: "r0", roadmap: { ...emptyListRoadmap("launch"), lanes: { now: [], next: [], later: [P(2)], notPlanned: [] } } };
	const { state, apply } = world({ record: pinned, pins: { [P(2)]: "later" } });
	const out = await apply({ list: "launch", project: "web", writer: job, moves: [
		{ item: W(1), lane: "now", position: null },
		{ item: P(1), lane: "now", position: null },
		{ item: B(1), lane: "next", position: null },
		{ item: P(2), lane: "next", position: null },
		{ item: W(2), lane: "now", position: null },
		{ item: W(3), lane: "notPlanned", position: null, why: "after launch" },
		{ item: W(4), lane: "later", position: null },
		{ item: P(3), pin: true },
	] });
	assert.equal(out.outcome, "applied");
	assert.equal(out.list, "launch");
	assert.deepEqual(out.results.map((r) => [r.item, r.outcome, r.reason ?? null, r.list]), [
		[W(1), "applied", null, "launch"],
		[P(1), "applied", null, "launch"],
		[B(1), "refused", "not-open", "launch"],
		[P(2), "refused", "pinned", "launch"],
		[W(2), "refused", "now-full", "launch"],
		[W(3), "applied", null, "launch"],
		[W(4), "refused", "over-moves", "launch"],
		[P(3), "refused", "not-on-a-lane", "launch"],
	]);
	assert.equal(state.written.length, 1);
	assert.deepEqual(state.written[0].roadmap.lanes.now, [W(1), P(1)]);
	assert.deepEqual(state.written[0].roadmap.lanes.notPlanned, [{ ref: W(3), why: "after launch" }]);
	assert.equal(state.written[0].expectedId, "r0");
	assert.deepEqual(state.written[0].writer, job);
	assert.equal(state.written[0].row.edit, true);
	assert.equal(state.written[0].roadmap.list, "launch", "the list's own record, never a project's");
	// A pin on a lane: set with the writer.
	const pin = await apply({ list: "launch", project: "api", writer: { kind: "resident", name: "keeper" }, moves: [{ item: W(1), pin: true }] });
	assert.equal(pin.outcome, "applied");
	assert.deepEqual(state.pinned.at(-1), ["launch", W(1), "now", "resident"]);
});

test("a list's edit is refused whole for a writer of no listed project or a list not declared, and the hour's bound is per list", async () => {
	const { state, apply } = world({ lists: { launch: LAUNCH, other: { id: "other", name: "Other", projects: ["web"] } } });
	const notListed = await apply({ list: "launch", project: "billing", writer: job, moves: [{ item: W(1), lane: "now", position: null }, { item: W(2), pin: true }] });
	assert.deepEqual([notListed.outcome, notListed.results.map((r) => r.reason)], ["refused", ["not-listed", "not-listed"]]);
	const none = await apply({ list: "nope", project: "web", writer: job, moves: [{ item: W(1), lane: "now", position: null }] });
	assert.deepEqual([none.outcome, none.results.map((r) => r.reason)], ["refused", ["no-list"]]);
	assert.equal(state.written.length, 0, "neither counted nor written");
	assert.ok(ROADMAP_EDIT_REFUSALS.includes("not-listed") && ROADMAP_EDIT_REFUSALS.includes("no-list"));
	// Each a move that writes (it alternates lanes): only a writing edit counts toward the hour.
	for (let i = 0; i < ROADMAP_EDITS_PER_HOUR; i += 1) assert.notEqual((await apply({ list: "launch", project: "web", writer: job, moves: [{ item: W(1), lane: i % 2 === 0 ? "next" : "later", position: null }] })).outcome, "limited");
	assert.equal((await apply({ list: "launch", project: "web", writer: job, moves: [{ item: W(1), lane: "now", position: null }] })).outcome, "limited");
	assert.notEqual((await apply({ list: "other", project: "web", writer: job, moves: [{ item: W(1), lane: "next", position: null }] })).outcome, "limited", "another list keeps its own hour");
	const hour = Math.floor(T0 / 3_600_000);
	assert.deepEqual([...state.counts.keys()].sort(), [`roadmap-list:launch:edits:${hour}`, `roadmap-list:other:edits:${hour}`]);
});

test("a list's edit on a roadmap that moved is judged again once; still stale, nothing applies", async () => {
	const { state, apply } = world({ writes: [{ outcome: "stale" }] });
	assert.equal((await apply({ list: "launch", project: "web", writer: job, moves: [{ item: W(1), lane: "now", position: null }] })).outcome, "applied");
	assert.equal(state.written.length, 2);
	const again = world({ writes: [{ outcome: "stale" }, { outcome: "busy" }] });
	assert.equal((await again.apply({ list: "launch", project: "web", writer: job, moves: [{ item: W(1), lane: "now", position: null }] })).outcome, "busy");
});

test("a list's items are its projects' open items as their own last reads hold them, once, each its project's", () => {
	const facts = { web: factsOf("github:acme/web", W(1)), api: { cut: true, items: [], repos: [] } };
	const roadmaps = { api: { id: "a", roadmap: { ...emptyRoadmap("api"), lanes: { now: [P(7)], next: [], later: [], notPlanned: [] } } } };
	const open = listOpenItems({ list: { projects: ["web", "api", "gone"] }, facts, roadmaps });
	assert.deepEqual(open.items.map((i) => [i.ref, i.project]), [[W(1), "web"], [P(7), "api"]], "a cut read keeps what its project's roadmap holds, as a person's change on that project would");
	assert.equal(open.cut, false);
});

test("a read drops a project projects.json no longer names, and says so; only the console's read keeps the drop", async () => {
	const rows = [];
	let stored = JSON.stringify({ id: "launch", name: "Launch", projects: ["web", "api"] });
	const evals = [];
	const redis = { get: async () => stored, smembers: async () => ["launch", "Bad id"], eval: async (script, n, key, was, next) => (evals.push(key), was === stored ? ((stored = next), 1) : 0) };
	const worker = makeRoadmapLists({ redis, audit: { append: (r) => rows.push(r) }, now: () => T0 });
	const seen = await worker.read("launch", { projectIds: ["web"] });
	assert.deepEqual([seen.projects, seen.dropped], [["web"], [{ project: "api", at: "2026-12-08T10:00:00.000Z" }]], "a worker answers the drop with its note");
	assert.deepEqual([evals.length, rows.length], [0, 0], "and writes nothing: its projects.json may be behind the console's");
	assert.deepEqual((await worker.read("launch", { projectIds: null })).projects, ["web", "api"], "an unread projects.json drops nothing");
	assert.deepEqual(await worker.ids(), ["launch"], "an index entry that is no list id is skipped");
	const console = makeRoadmapLists({ redis, audit: { append: (r) => rows.push(r) }, host: "console", keepDrops: true, now: () => T0 });
	const kept = await console.read("launch", { projectIds: ["web"] });
	assert.deepEqual(kept.projects, ["web"]);
	assert.deepEqual(JSON.parse(stored).dropped, [{ project: "api", at: "2026-12-08T10:00:00.000Z" }]);
	assert.deepEqual(rows.map((r) => [r.list, r.outcome, r.projects, r.writer.by]), [["launch", "list-dropped", ["api"], "console"]], "its audit row first");
	// An audit file that cannot be written: the drop is still said, and not written.
	stored = JSON.stringify({ id: "launch", name: "Launch", projects: ["web", "api"] });
	const broken = makeRoadmapLists({ redis, audit: { append: () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); } }, keepDrops: true, now: () => T0 });
	assert.deepEqual((await broken.read("launch", { projectIds: ["web"] })).projects, ["web"]);
	assert.deepEqual(JSON.parse(stored).projects, ["web", "api"]);
});

test("readListBoard: the list, its record (an empty one before its first write), its pins and its open items", async () => {
	const { lists, listStore, store } = world();
	const board = await readListBoard({ lists, listStore, store, id: "launch" });
	assert.deepEqual(board.current, { id: null, roadmap: emptyListRoadmap("launch"), placed: null });
	assert.deepEqual(board.facts.items.map((i) => i.ref), [W(1), W(2), W(3), W(4), P(1), P(2), P(3)]);
	assert.deepEqual(await readListBoard({ lists, listStore, store, id: "nope" }), { list: null });
	assert.deepEqual(await readListBoard({ lists, listStore: { ...listStore, current: async () => ({ corrupt: true }) }, store, id: "launch" }), { corrupt: "roadmap" });
	assert.deepEqual(listLanesOf({ list: LAUNCH, current: board.current, pins: { [W(1)]: "now" } }), { id: "launch", projects: ["web", "api"], lanes: { now: [], next: [], later: [], notPlanned: [] }, pins: { [W(1)]: "now" }, nowLimit: 2 });
});

test("an edit's op may name a list; the edit splits by whose it is, and one answer says what each part did", async () => {
	assert.deepEqual(editMovesOf([{ item: "#3", lane: "now", list: "launch" }, { item: W(4), pin: true, list: "launch" }, { item: W(5), lane: "next" }], { own: "github:acme/web" }).moves, [{ item: W(3), lane: "now", position: null, list: "launch" }, { item: W(4), pin: true, list: "launch" }, { item: W(5), lane: "next", position: null }]);
	for (const [raw, why] of [[[{ item: W(1), lane: "now", list: "Launch!" }], /a list is named by its id/], [[{ item: W(1), pin: true, list: 3 }], /a list is named by its id/], [[{ drive: "on", list: "launch" }], /drive's switch/]]) assert.match(editMovesOf(raw).refused ?? "", why);
	const split = editsByList([{ item: W(1), lane: "now", list: "a" }, { drive: "off" }, { item: W(2), lane: "next", list: "b" }, { item: W(3), pin: true, list: "a" }]);
	assert.deepEqual(split, { own: [{ drive: "off" }], lists: [{ list: "a", moves: [{ item: W(1), lane: "now" }, { item: W(3), pin: true }] }, { list: "b", moves: [{ item: W(2), lane: "next" }] }] });
	const calls = [];
	const both = makeEditsWithLists({
		applyRoadmapEdit: async (args) => (calls.push(["project", args.moves.length]), { outcome: "advise", results: [] }),
		applyListEdit: async (args) => (calls.push([args.list, args.project]), args.list === "a" ? { outcome: "applied", list: "a", results: [{ item: W(1), lane: "now", list: "a", outcome: "applied" }] } : { outcome: "limited", list: "b", results: [] }),
	});
	const out = await both({ project: "web", writer: job, moves: [{ item: W(9), lane: "now" }, { item: W(1), lane: "now", list: "a" }, { item: W(2), lane: "next", list: "b" }] });
	assert.deepEqual(calls, [["project", 1], ["a", "web"], ["b", "web"]]);
	assert.equal(out.outcome, "applied", "what applied is never asked again");
	assert.deepEqual(out.parts, [{ project: "web", outcome: "advise" }, { list: "a", outcome: "applied" }, { list: "b", outcome: "limited" }]);
	assert.deepEqual(out.results.map((r) => [r.item, r.list ?? null, r.outcome]), [[W(9), null, "advise"], [W(1), "a", "applied"], [W(2), "b", "limited"]]);
	const listOnly = [];
	await makeEditsWithLists({ applyRoadmapEdit: async () => listOnly.push("project"), applyListEdit: async () => ({ outcome: "unchanged", results: [] }) })({ project: "web", writer: job, moves: [{ item: W(1), lane: "now", list: "a" }] });
	assert.deepEqual(listOnly, [], "a list's edit alone never asks the project's applier");
	const unwired = await makeEditsWithLists({ applyRoadmapEdit: async () => ({ outcome: "unchanged", results: [] }) })({ project: "web", writer: job, moves: [{ item: W(1), lane: "now", list: "a" }] });
	assert.deepEqual([unwired.outcome, unwired.results[0].reason], ["refused", "no-list"]);
});

test("a job's list argument comes off its transcript with the move, and a job of a listed project is armed with the lists' lanes", async () => {
	const moves = makeRoadmapMoves();
	const call = (id, name, args) => ({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] } });
	const result = (id) => ({ type: "message", message: { role: "toolResult", toolCallId: id, isError: false, content: [] } });
	moves.consume(call("a", ROADMAP_MOVE_TOOL, { item: "#2", lane: "now", list: "launch" }), 0, {});
	moves.consume(result("a"), 0, {});
	moves.consume(call("b", ROADMAP_PIN_TOOL, { item: "#3", pinned: true, list: "launch" }), 0, {});
	moves.consume(result("b"), 0, {});
	assert.deepEqual(moves.moves(), [{ item: "#2", lane: "now", list: "launch" }, { item: "#3", pin: true, list: "launch" }]);

	const dir = tempDir("pi-roadmap-lists-job-");
	const asked = [];
	let ranWith = null;
	const lists = [listLanesOf({ list: LAUNCH, current: null, pins: {} })];
	const lanesWith = (l) => roadmapLanesOf({ project: "web", current: null, pins: {}, settings: { mode: "keep" }, own: "github:acme/web", lists: l });
	const ghJob = { kind: "github", repo: "acme/web", provider: "openai", model: "gpt-x", maxTurns: 8, target: { type: "issue", number: 2 }, trigger: { deliveryId: "d1", matched: { index: 0, type: "label" } } };
	const deps = (lanes) => ({
		redis: { incr: async () => 1, decr: async () => 0, incrby: async () => 1, decrby: async () => 0, eval: async () => [0, 0], expire: async () => {}, get: async () => null },
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		scopedLedgers: [],
		mintToken: async () => "tok",
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: dir }),
		runContainer: async ({ job: ran }) => ((ranWith = ran), { code: 0, aborted: false, roadmapMoves: [{ item: "#2", lane: "now", list: "launch" }] }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => {},
		comment: async () => {},
		log: () => {},
		now: new Date("2026-12-08T10:00:00Z"),
		pickupProject: "web",
		roadmapEditOf: async () => lanes,
		applyRoadmapEdit: async (args) => (asked.push(args), { outcome: "applied", results: [] }),
	});
	assert.equal((await runJob(ghJob, deps(lanesWith(lists)))).outcome, "completed");
	assert.deepEqual([ranWith.roadmapEdit, ranWith.roadmapLists], [true, true]);
	assert.deepEqual(JSON.parse(readFileSync(join(dir, ROADMAP_LANES_FILE), "utf8")).lists, lists, "the lists' lanes beside the project's");
	assert.deepEqual(asked[0].moves, [{ item: W(2), lane: "now", position: null, list: "launch" }]);
	await runJob(ghJob, deps(lanesWith([])));
	assert.deepEqual([ranWith.roadmapEdit, ranWith.roadmapLists], [true, undefined], "no list names it: no list argument");
	assert.equal("lists" in JSON.parse(readFileSync(join(dir, ROADMAP_LANES_FILE), "utf8")), false);
});

test("a resident's roadmap.json may name a list on a move or a pin; the answer carries its lists' lanes and each list result", async () => {
	const pages = tempDir("pi-roadmap-lists-pages-");
	const inbox = tempDir("pi-roadmap-lists-inbox-");
	writeFileSync(join(pages, RESIDENT_ROADMAP_FILE), JSON.stringify({ version: 1, moves: [{ item: W(2), lane: "now", list: "launch" }, { item: W(3), pin: false, list: "launch" }] }));
	const file = readResidentRoadmapFile(pages);
	assert.deepEqual(file.moves, [{ item: W(2), lane: "now", position: null, list: "launch" }, { item: W(3), pin: false, list: "launch" }]);
	const { apply } = world();
	const listCalls = [];
	const sync = makeResidentRoadmapSync({
		applyRoadmapEdit: makeEditsWithLists({ applyRoadmapEdit: async () => assert.fail("a list's edit alone never asks the project"), applyListEdit: async (args) => (listCalls.push(args), apply(args)) }),
		readLanes: async () => ({ version: 1, project: "web", lanes: { now: [], next: [], later: [] }, pins: {}, nowLimit: 2, movesPerUpdate: 3, own: null, lists: [listLanesOf({ list: LAUNCH, current: null })] }),
		now: () => T0,
	});
	await sync.sync({ name: "keeper", project: "web", file, inbox });
	assert.deepEqual(listCalls.map((c) => [c.list, c.project, c.writer.kind]), [["launch", "web", "resident"]]);
	const answer = JSON.parse(readFileSync(join(inbox, RESIDENT_ROADMAP_FILE), "utf8"));
	assert.equal(answer.outcome, "applied");
	assert.deepEqual(answer.results.map((r) => [r.item, r.list, r.outcome]), [[W(2), "launch", "applied"], [W(3), "launch", "unchanged"]]);
	assert.equal(answer.lists[0].id, "launch");
	writeFileSync(join(pages, RESIDENT_ROADMAP_FILE), JSON.stringify({ version: 1, moves: [{ item: W(2), lane: "now", list: "No Such" }] }));
	assert.match(readResidentRoadmapFile(pages).refused, /a list is named by its id/);
	assert.match(readResidentRoadmapFile(pages).refused, /"list"\?/, "the sentence names the field");
});

test("an edit judged to change nothing never counts toward the list's hour: a resident's unchanged file asked every pass leaves the list to everyone else", async () => {
	const { state, apply } = world();
	// W(1) starts on no lane; put it in Next once, then ask for Next again and again, as a resident's file is re-read.
	assert.equal((await apply({ list: "launch", project: "web", writer: job, moves: [{ item: W(1), lane: "next", position: null }] })).outcome, "applied");
	const counted = () => [...state.counts.values()].reduce((a, b) => a + b, 0);
	assert.equal(counted(), 1, "the one move that wrote counted");
	for (let i = 0; i < ROADMAP_EDITS_PER_HOUR + 5; i += 1) assert.equal((await apply({ list: "launch", project: "web", writer: { kind: "resident", name: "keeper" }, moves: [{ item: W(1), lane: "next", position: null }] })).outcome, "unchanged");
	assert.equal(counted(), 1, "none of the unchanged asks counted");
	assert.equal((await apply({ list: "launch", project: "web", writer: job, moves: [{ item: W(2), lane: "later", position: null }] })).outcome, "applied", "a real move still lands");
});
