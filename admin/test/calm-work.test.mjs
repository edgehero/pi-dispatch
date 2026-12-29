import assert from "node:assert/strict";
import { test } from "node:test";
import { boardOf, CALM_LANE_SHOWN, goalKeeps, goalsOfTask } from "../src/console/task-board.mjs";
import { taskMatcher } from "../src/console/search.mjs";
import { needKeyOf, needsPanel } from "../src/console/panels/needs.mjs";
import { PAGES } from "../src/console/pages.mjs";
import { workedAndWaited } from "../src/work-view.mjs";
import { answererFixture, answererParkedRows } from "./helpers/answerer-goldens.mjs";

// What the calm Tasks and Home stand on (issue #1706): which tasks a lane shows and under which goal, how long pi worked and waited, and
// what a question's line says of a drafted answer.

const AT = Date.parse("2026-12-28T12:00:00.000Z");
const MIN = 60_000;
const ref = (n) => `github:acme/web#${n}`;
const card = (n, over = {}) => ({ item: ref(n), project: "web", since: AT - n * MIN, asks: [], jobs: [], ...over });
const goal = (id, day, tasks, over = {}) => ({ id, name: id, ...(day === null ? {} : { day }), tasks: tasks.map((n) => ({ ref: `github:Acme/Web#${n}` })), ...over });
const GOALS = { goals: [goal("later", "2027-03-01", [1, 2]), goal("soon", "2027-01-15", [6, 2]), goal("open", null, [3]), goal("over", "2026-12-01", [4], { ended: "2026-12-02" })], held: { "hold-9": { goals: ["soon"] } } };
const board = (cards, query = {}) => boardOf({ work: { read: "ok", cards: { "in-line": [], working: [], review: [], merge: [], done: [], you: [], ...cards } }, parked: [] }, query);
const LANE = "review";
const shown = (b, lane = LANE) => b.lanes[lane].cards.map((c) => c.item);

test("a task is for the goals that name it, however a forge spells it, and what it holds up; one that ended is none", () => {
  assert.deepEqual(goalsOfTask(GOALS, ref(2)), ["later", "soon"]);
  assert.deepEqual(goalsOfTask(GOALS, ref(4)), [], "its goal ended");
  assert.deepEqual(goalsOfTask(GOALS, null, "hold-9"), ["soon"], "a request that holds one up");
  assert.deepEqual(goalsOfTask({ unreadable: "timeout" }, ref(2)), [], "goals nobody could read name none");
  assert.equal(goalKeeps(undefined, []), true);
  assert.equal(goalKeeps("none", []), true);
  assert.equal(goalKeeps("none", ["soon"]), false);
  assert.equal(goalKeeps("soon", ["later"]), false);
});

test("a lane of the calm board shows its first four, those of the goal that ends first on top, and counts the rest", () => {
  const cards = [1, 2, 3, 4, 5, 6].map((n) => card(n));
  const b = board({ [LANE]: cards }, { calm: true, goals: GOALS });
  assert.equal(CALM_LANE_SHOWN, 4);
  assert.deepEqual(shown(b), [2, 6, 1, 3].map(ref), "the goal of 15 January, then the one of 1 March, then the others as they stood");
  assert.deepEqual([b.lanes[LANE].total, b.lanes[LANE].more], [6, 2]);
  assert.deepEqual(shown(board({ [LANE]: cards }, { calm: true, goals: null })), [1, 2, 3, 4].map(ref), "goals that were not read move nothing");
  assert.equal(board({ [LANE]: cards }, { calm: true, goals: GOALS, all: LANE }).lanes[LANE].more, 0, "Show all draws them all");
  // The list of the page, and an automation's own tasks, are drawn as before.
  assert.deepEqual(shown(board({ [LANE]: cards })), cards.map((c) => c.item));
});

test("the board asked for one goal, for none, or with words keeps what fits and nothing else", () => {
  const cards = [1, 2, 3, 4, 5, 6].map((n) => card(n));
  const of = (query) => shown(board({ [LANE]: cards }, { calm: true, goals: GOALS, ...query }));
  assert.deepEqual(of({ goal: "soon" }), [2, 6].map(ref));
  assert.deepEqual(of({ goal: "none" }), [4, 5].map(ref), "what is for no goal that still runs");
  assert.deepEqual(of({ goal: "nobody" }), []);
  const titles = { [ref(5)]: "Export button shows it is busy", [ref(6)]: "Export of an old key" };
  assert.deepEqual(of({ q: "export busy", keep: taskMatcher("export busy", titles) }), [ref(5)]);
  assert.deepEqual(of({ q: "export", keep: taskMatcher("export", null) }), [], "a viewer's search reads no title");
  assert.deepEqual(of({ q: "#5", keep: taskMatcher("#5", null) }), [ref(5)], "and finds a number");
  assert.equal(board({ [LANE]: Array.from({ length: 9 }, (_, i) => card(i + 1)) }, { calm: true, goals: null, q: "web", keep: () => true }).lanes[LANE].cards.length, 9, "a search shows what it found, past four");
});

test("how long pi worked and the task waited, from its kept runs, and at least that where one is not known", () => {
  const T = AT - 600 * MIN;
  const run = (from, to, reason = "ok", over = {}) => ({ startedAt: T + from * MIN, endedAt: T + to * MIN, workedMs: (to - from) * MIN, reason, ...over });
  const of = (runs, over = {}) => { const { workedMs, waitedMs } = workedAndWaited({ runs }, { now: AT, ...over }); return [workedMs / MIN, waitedMs / MIN]; };
  assert.deepEqual(of([run(0, 10, "awaiting-input"), run(70, 90)]), [30, 60], "it asked, and an hour later its next run began");
  assert.deepEqual(of([run(70, 90), run(0, 10, "awaiting-input")]), [30, 60], "in whatever order they are kept");
  assert.deepEqual(of([run(0, 10), run(70, 90)]), [30, 0], "between two runs that asked nothing nobody was waited for");
  assert.deepEqual(of([run(0, 10, "awaiting-approval")], { asked: [AT - 5 * MIN] }), [10, 5], "one still open: until now, once");
  assert.deepEqual(of([run(0, 10, "awaiting-input")], { started: AT - 20 * MIN }), [30, 570], "the run at work now ends the wait and works on");
  assert.deepEqual(of([{ ...run(0, 630), workedMs: 30 * MIN, pausedMs: 600 * MIN }]), [30, 600], "a run that waited in its own sandbox: its wait is a person's time");
  const closed = { ...run(0, 510, "awaiting-input"), workedMs: 30 * MIN, pausedMs: 480 * MIN };
  assert.deepEqual(of([closed], { asked: [T + 30 * MIN] }), [30, 570], "one that closed its sandbox and is still open: since it was asked, once");
  assert.deepEqual(of([{ ...closed, pausedMs: 490 * MIN }], { asked: [T + 30 * MIN] }), [30, 580], "with what it waited for a question before that");
  assert.deepEqual(of([run(0, 10, "awaiting-input"), run(70, 90, "awaiting-input")], { asked: [T + 10 * MIN] }), [30, 590], "one asked again under its key is waited for once");
  assert.deepEqual(of([{ reason: "ok", endedAt: T }, run(5, 10)]), [5, 0], "a run kept before the time was adds none");
  assert.deepEqual(workedAndWaited(null, { now: AT }), { workedMs: 0, waitedMs: 0 });
  assert.deepEqual(of([run(0, 10)], { started: AT + MIN }), [10, 0], "a clock that runs ahead takes nothing off");
});

test("a question's line says that its answer is drafted, to every role, and nobody but an operator is sent a word of it", () => {
  const answerer = answererFixture(AT), rows = answererParkedRows(AT);
  const query = { pick: needKeyOf({ kind: "question", request: rows.find((p) => p.jobId === answerer.privateDraft.meta.runId) }) };
  const draw = (role) => String(needsPanel({ page: "parked", role, readOnly: false, query, env: {}, now: AT, pages: PAGES, data: { answerer, snapshot: { parked: rows }, parkedChecks: Object.fromEntries(rows.map((p) => [p.jobId, { ok: true }])) } }));
  const linesOf = (page) => page.match(/<a class="qi[^]*?<\/a>/g) ?? [];
  const waits = answerer.rows.filter((r) => r.draftExists === true && rows.some((p) => p.jobId === r.runId)).length;
  assert.equal(waits, 1);
  for (const role of ["operator", "viewer", "agent"]) {
    const page = draw(role), lines = linesOf(page);
    assert.equal(lines.filter((l) => l.includes("answer drafted")).length, waits, role);
    assert.ok(lines.every((l) => !l.includes(answerer.privateDraft.draft)), `${role}: no line holds the draft`);
    assert.equal(page.includes(answerer.privateDraft.draft), role === "operator", `${role}: the open request`);
    assert.ok(!page.includes(answerer.privateDraft.question), `${role}: the question's bytes are the run's own page's`);
  }
  // One the rule offers no more is not said to be ready to the one who would send it.
  const narrowed = structuredClone(answerer); for (const r of narrowed.rules) r.confidence = 0.99;
  const page = String(needsPanel({ page: "parked", role: "operator", readOnly: false, query: {}, env: {}, now: AT, pages: PAGES, data: { answerer: narrowed, snapshot: { parked: rows }, parkedChecks: {} } }));
  assert.ok(!page.includes("answer drafted"));
});
