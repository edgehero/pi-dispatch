import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { askOf } from "../src/console/preview-ask.mjs";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { backOf, changesOver } from "@edgehero/pi-dispatch/goal-changes";
import { goalKeys, makeGoalStore } from "@edgehero/pi-dispatch/goal-store";
import { heldChange } from "@edgehero/pi-dispatch/goal-turn";
import { aboutNow, makeGoalsDrafts, makeGoalsPi } from "@edgehero/pi-dispatch/goals-draft";
import { fileGoalId } from "@edgehero/pi-dispatch/goals";
import { FOLDER_TASKS_KEY, makeFolderTasks } from "@edgehero/pi-dispatch/folder-tasks";
import { roadmapKeys } from "@edgehero/pi-dispatch/roadmap-store";

import { ACTIONS } from "../src/console/actions.mjs";
import { FOLDER_TASK_ACTIONS } from "../src/console/folder-task-actions.mjs";
import { loadGoalsPage } from "../src/console/goals-load.mjs";
import { GOAL_PLACE_ACTIONS, GOAL_PLACE_WRITE_RULES } from "../src/console/goal-place.mjs";
import { ROADMAP_ACTIONS, ROADMAP_WRITE_RULES } from "../src/console/roadmap-actions.mjs";
import { makeRoadmapService } from "../src/roadmap-view.mjs";
import { GOAL_SET_ACTIONS, GOAL_SET_WRITE_RULES } from "../src/console/goals-actions.mjs";
import { GOALS_DRAFT_ACTIONS, goalsDraftWriteRules } from "../src/console/goals-draft-actions.mjs";
import { makeGoalsDraftService, proposalRows } from "../src/goals-draft-view.mjs";
import { makeGoalsAsked } from "../src/goals-asked.mjs";
import { makeGoalsService } from "../src/goals-service.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { storeRoadmap } from "../../worker/test/helpers/stored-roadmap.mjs";
import { HELD_ELSEWHERE, holding } from "./helpers/ask-rules.mjs";

/** The acts whose words were held to the rules of a preview (issue #1706). */
const held = new Set();

// Issue #1674: what a person changes of the goals, each act previewed, confirmed and undone against a real Valkey, whose one script writes a change whole. The goals' keys have fixed
// names, so this file takes a database no other test keeps goals in, and removes only what it wrote. Gated on VALKEY_TEST_URL.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the goals' actions REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const NOW = Date.UTC(2026, 11, 9, 15, 13);
const day = (n) => new Date(NOW + n * 86_400_000).toISOString().slice(0, 10);
const DAY = 86_400_000;
const REF = (n) => `github:acme/api#${n}`;
// A database no test runs a whole worker on: its look at the goals would write here too (`console-todo-walk` does on 2).
const redis = skip ? null : makeRedisClient(url.replace(/\/\d+$/, "").concat("/11"));
let logs = null;
let clock = NOW;
let projects = [];
/** Only what this file writes: other files' tests run on this database at the same time. */
const wipe = async () => { for (const pattern of ["goals:*", "roadmap:api*", "progress:part:api:*", "work:f:github:acme/api#*"]) { const keys = await redis.keys(pattern); if (keys.length > 0) await redis.del(...keys); } };
after(async () => { if (redis) { await wipe(); redis.disconnect(); } });

const open = (n, more = {}) => ({ ref: REF(n), kind: "issue", title: `Task ${n}`, labels: [], blockedBy: [], closes: [], ...more });
async function roadmap(lanes, items, forecast = {}) {
  await storeRoadmap(redis, "api", { lanes, forecast }, clock);
  await redis.set(roadmapKeys("api").items, JSON.stringify({ at: clock, items, done: [], repos: [{ member: "github:acme/api", state: "read" }] }));
}
beforeEach(async () => {
  clock = NOW;
  projects = [{ id: "api", members: ["github:acme/api"], roadmap: { mode: "keep" }, progress: { parts: [{ id: "exports", name: "Exports", label: "exports" }] } }, { id: "docs", members: ["github:acme/docs"], goal: { name: "The docs stay true", date: day(20) } }];
  if (skip) return;
  await wipe();
  logs = tempDir("goals-act-");
  await roadmap({ now: [REF(1)], next: [REF(2)] }, [open(1), open(2)], { [REF(1)]: { start: day(0), days: 2 }, [REF(2)]: { start: day(2), days: 3 } });
});
const serviceOf = () => makeGoalsService({ redis, logsDir: logs, projects: () => projects, now: () => clock });
const session = { role: "operator", name: "sam" };
const ctxOf = (goals) => ({ a: { goals }, now: () => clock, session });
const act = (name) => holding(GOAL_SET_ACTIONS.find((a) => a.name === name), held);
const audited = () => { const dir = join(logs, "roadmaps"); return existsSync(dir) ? readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), "utf8").trim().split("\n").map(JSON.parse)) : []; };
/** An act previewed and confirmed: its preview, with the Undo as the pipeline makes one. */
async function both(goals, name, body) {
  const out = await act(name).preview(body, ctxOf(goals));
  assert.equal(out.refusal ?? out.unchanged, undefined, `${name} ${JSON.stringify(body)}`);
  const said = await act(name).apply({ payload: JSON.parse(JSON.stringify(out.payload)), target: out.target }, ctxOf(goals));
  assert.deepEqual(said, name === "goal-make" ? { ok: true, goalMade: out.target } : { ok: true });
  return { ...out, undo: GOAL_SET_WRITE_RULES[name].inverse(out) };
}
const make = async (goals, body) => (await both(goals, "goal-make", body)).target;

test("a goal is made with what it helps, its effect said before it is, and one Undo takes it out", { skip }, async () => {
  const goals = serviceOf();
  const launch = await both(goals, "goal-make", { name: "Billing launch", why: "Customers pay.", day: day(30), projects: ["api"] });
  assert.match(launch.target, /^g[0-9a-f]{12}$/);
  assert.deepEqual(launch.summary.slice(0, 3), ["Make the goal Billing launch, by 8 Jan 2027", "It helps no other goal", "What belongs to it: the project api"]);
  const later = await act("goal-make").preview({ name: "Exports are stable", day: day(40), helps: [launch.target], parts: ["api/exports"] }, ctxOf(goals));
  assert.ok(later.summary.includes("18 Jan 2027 is after Billing launch, 8 Jan 2027. That goal would wait for it"), later.summary.join("\n"));
  const exports_ = await make(goals, { name: "Exports are stable", day: day(4), helps: [launch.target], parts: ["api/exports"] });
  const shown = await goals.shown({ operator: true });
  assert.deepEqual(shown.goals.map((g) => [g.name, g.subgoals.length, g.helps]).sort((x, y) => x[0].localeCompare(y[0])), [["Billing launch", 1, []], ["Exports are stable", 0, [launch.target]], ["The docs stay true", 0, []]]);
  assert.equal(shown.goals.find((g) => g.id === launch.target).subgoals[0], exports_);
  assert.deepEqual(audited().map((r) => [r.outcome, r.goal, r.writer]), [["goal-made", launch.target, { kind: "person", by: "sam" }], ["goal-made", exports_, { kind: "person", by: "sam" }]]);
  // Other goals help it by now, so its own Undo is refused, and the subgoal's is not.
  assert.match((await act("goal-unmake").preview({ goal: launch.target }, ctxOf(goals))).refusal, /End it instead/);
  await both(goals, "goal-unmake", { goal: exports_ });
  assert.equal((await goals.shown()).goals.some((g) => g.id === exports_), false);
  assert.deepEqual(await redis.keys(`goals:*${exports_}`), [], "with its story");
  assert.deepEqual(launch.undo, { action: "goal-unmake", body: { goal: launch.target } });
});

test("the question itself says that a new subgoal opens a completed goal, and that a goal of what works is completed at once", { skip }, async () => {
  const goals = serviceOf();
  const over = await make(goals, { name: "Limits hold" });
  await both(goals, "goal-reached", { goal: over, on: true });
  const lines = (name, out) => JSON.stringify(askOf(name, { out }).say ?? askOf(name, { out }));
  const under = await act("goal-make").preview({ name: "One more", helps: [over] }, ctxOf(goals));
  assert.ok(under.summary.includes("Limits hold is not completed any more then"), under.summary.join("\n"));
  assert.match(lines("goal-make", under), /Limits hold is not completed any more/);
  const plain = await act("goal-make").preview({ name: "On its own" }, ctxOf(goals));
  assert.doesNotMatch(lines("goal-make", plain), /not completed any more|as soon as it is made/);
  const other = await make(goals, { name: "Open still" });
  const link = await act("goal-help").preview({ goal: other, helps: over }, ctxOf(goals));
  assert.match(lines("goal-help", link), /Limits hold is not completed any more/);
  // Saying it of the last subgoal, and taking it back, name the goal above in the question itself.
  const parent = await make(goals, { name: "Billing holds" });
  const child = await make(goals, { name: "Limits stay", helps: [parent] });
  assert.match(lines("goal-reached", await both(goals, "goal-reached", { goal: child, on: true })), /Billing holds is completed with it/);
  const taken = await act("goal-reached").preview({ goal: child, on: false }, ctxOf(goals));
  assert.match(lines("goal-reached", taken), /Billing holds is not completed any more/);
  assert.doesNotMatch(lines("goal-reached", taken), /Limits stay is not/, "its own state is said already");
  // Of one part that works: completed at once, and its preview and its question say so.
  await redis.set("progress:part:api:exports", JSON.stringify({ v: 1, named: NOW - 9 * DAY, facts: [{ k: "passed", at: NOW - DAY, run: "r1" }], open: 0 }));
  const made = await act("goal-make").preview({ name: "Exports hold", parts: ["api/exports"] }, ctxOf(goals));
  assert.ok(made.summary.includes("Exports hold is completed as soon as it is made: all that belongs to it works"), made.summary.join("\n"));
  assert.match(lines("goal-make", made), /completed as soon as it is made/);
});

test("a goal that gets a part nobody could read says that it may be open again, but not where a person said that it is completed", { skip }, async () => {
  const goals = serviceOf();
  projects[0].progress.parts.push({ id: "billing", name: "Billing", label: "billing" });
  await redis.set("progress:part:api:exports", JSON.stringify({ v: 1, named: NOW - 9 * DAY, facts: [{ k: "passed", at: NOW - DAY, run: "r1" }], open: 0 }));
  await redis.set("progress:part:api:billing", "{");
  const lines = (out) => JSON.stringify(askOf("goal-change", { out }).say ?? askOf("goal-change", { out }));
  const change = async (goal, name) => act("goal-change").preview({ goal, name, helps: [], projects: [], parts: ["api/exports", "api/billing"] }, ctxOf(goals));
  const works = await change(await make(goals, { name: "Exports hold", parts: ["api/exports"] }), "Exports hold");
  assert.ok(works.summary.includes("Nobody could read api/billing yet: Exports hold is open again if it does not work"), works.summary.join("\n"));
  assert.match(lines(works), /A part of it could not be read yet/);
  const said = await make(goals, { name: "Limits hold" });
  await both(goals, "goal-reached", { goal: said, on: true });
  const word = await change(said, "Limits hold");
  assert.doesNotMatch(word.summary.join("\n"), /open again|not completed/);
  assert.doesNotMatch(lines(word), /could not be read/);
});

test("a circle, a fourth level and a ninth subgoal are refused with the goals they are about, and nothing is written", { skip }, async () => {
  const goals = serviceOf();
  const a = await make(goals, { name: "A" });
  const b = await make(goals, { name: "B", helps: [a] });
  const c = await make(goals, { name: "C", helps: [b] });
  const rev = await redis.get(goalKeys.rev);
  const refusal = async (name, body) => (await act(name).preview(body, ctxOf(goals))).refusal;
  assert.equal(await refusal("goal-help", { goal: a, helps: b }), "B already helps A, so A can't help it. Nothing was saved.");
  assert.equal(await refusal("goal-help", { goal: a, helps: c }), "C already helps A through B, so A can't help it. Nothing was saved.");
  assert.equal(await refusal("goal-help", { goal: a, helps: a }), "A can't help itself. Nothing was saved.");
  assert.equal(await refusal("goal-make", { name: "D", helps: [c] }), "Goals go three levels deep. This would be the fourth. Nothing was saved.");
  assert.equal(await redis.get(goalKeys.rev), rev);
  for (let i = 0; i < 7; i++) await make(goals, { name: `S${i}`, helps: [a] });
  assert.equal(await refusal("goal-make", { name: "S8", helps: [a] }), "A has 8 subgoals, the most one goal can have. Nothing was saved.");
});

test("a day that moves is one line with who, and the slack before and after of the goal and the ones it helps", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Launch", day: day(10), projects: ["api"] });
  const sub = await make(goals, { name: "Exports", day: day(6), helps: [launch], projects: ["api"] });
  await both(goals, "goal-task", { ref: REF(1), goal: sub });
  await both(goals, "goal-task", { ref: REF(2), goal: sub });
  clock += 60_000;
  const moved = await both(goals, "goal-change", { goal: sub, day: day(9) });
  assert.deepEqual(moved.summary, ["Change the goal Exports", `Its day: 15 Dec becomes 18 Dec`, "Exports: 2 days of slack now, 5 days of slack then"]);
  const { events } = await goals.story(sub, { operator: true });
  const lines = events.filter((e) => e.at === clock);
  assert.deepEqual(lines, [{ at: clock, goal: sub, k: "day", by: "sam", role: "person", from: day(6), to: day(9), slack: [2, 5] }]);
  assert.deepEqual((await goals.story(sub)).events[0].by, undefined, "a viewer reads when and what, not who");
  // Its Undo puts every field back.
  await both(goals, moved.undo.action, moved.undo.body);
  assert.equal((await goals.shown()).goals.find((g) => g.id === sub).own, day(6));
});

test("a goal of projects.json is changed here, and the file stays as it is", { skip }, async () => {
  const goals = serviceOf();
  const id = fileGoalId("The docs stay true");
  const before = JSON.stringify(projects);
  const out = await both(goals, "goal-change", { goal: id, day: day(25) });
  assert.ok(out.summary.includes("projects.json stays as it is: from now on this goal is changed here, also after an Undo"));
  const shown = (await goals.shown({ operator: true })).goals.find((g) => g.id === id);
  assert.deepEqual([shown.name, shown.own, shown.fileDay, JSON.stringify(projects)], ["The docs stay true", day(25), day(20), before]);
  const viewer = (await goals.shown()).goals.find((g) => g.id === id);
  assert.deepEqual([viewer.name, viewer.own, viewer.made], [null, day(25), null]);
  assert.doesNotMatch(JSON.stringify(await goals.shown()), /docs stay true|sam/);
  assert.equal(shown.made, null, "sam changed it, and nobody knows who made it");
});

test("a goal of projects.json has its record once anything points at it, so another name in the file takes nothing from it", { skip }, async () => {
  const goals = serviceOf();
  const id = fileGoalId("The docs stay true");
  const given = await both(goals, "goal-task", { ref: REF(1), goal: id });
  assert.ok(given.summary.includes("projects.json stays as it is: from now on this goal is changed here, also after an Undo"), given.summary.join("\n"));
  // A goal made with a link to one of the file, and one changed to have it.
  const docs = (name) => { projects = projects.map((p) => (p.id === "docs" ? { ...p, goal: { name, date: day(20) } } : p)); };
  docs("By making");
  const made = await make(goals, { name: "Made", helps: [fileGoalId("By making")] });
  docs("By changing");
  const changed = await act("goal-change").preview({ goal: made, helps: [fileGoalId("By making"), fileGoalId("By changing")] }, ctxOf(goals));
  assert.ok(changed.summary.includes("projects.json stays as it is: from now on By changing is changed here, also after an Undo"), changed.summary.join("\n"));
  await both(goals, "goal-change", { goal: made, helps: [fileGoalId("By making"), fileGoalId("By changing")] });
  docs("Gone");
  assert.deepEqual((await goals.shown()).goals.find((g) => g.id === made).helps.length, 2);
  await both(goals, "goal-change", { goal: made, why: "It can still be changed" });
  const under = await make(goals, { name: "Under" });
  projects = projects.map((p) => (p.id === "docs" ? { ...p, goal: { name: "Another name", date: day(20) } } : p));
  assert.deepEqual((await goals.shown()).tasks[REF(1)], { goal: id, by: "set" });
  const helped = await both(goals, "goal-help", { goal: under, helps: fileGoalId("Another name") });
  assert.ok(helped.summary.includes("projects.json stays as it is: from now on Another name is changed here, also after an Undo"), helped.summary.join("\n"));
  projects = projects.map((p) => (p.id === "docs" ? { ...p, goal: undefined } : p));
  assert.deepEqual((await goals.shown()).goals.find((g) => g.id === under).helps, [fileGoalId("Another name")]);
  await both(goals, "goal-change", { goal: under, why: "Still one that can be changed" });
  // Two days in the file: its record has none, and the preview says so.
  projects = [projects[0], { ...projects[1], goal: { name: "Two days", date: day(5) } }, { id: "web", members: ["github:acme/web"], goal: { name: "two days", date: day(9) } }];
  const two = await act("goal-task").preview({ ref: REF(2), goal: fileGoalId("Two days") }, ctxOf(goals));
  assert.ok(two.summary.includes("Two days has two days in projects.json, and none from now on until you give it one"), two.summary.join("\n"));
});

test("what a preview says of another goal is never left out for how the two are called", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch" });
  const billing = await make(goals, { name: "Billing", helps: [launch] });
  const said = await act("goal-reached").preview({ goal: billing, on: true }, ctxOf(goals));
  assert.deepEqual(said.summary.slice(0, 2), ["Say that Billing is completed", "Billing launch is completed then"]);
});

test("issue #1707: a task made on a folder has the goal it was made for at once, counts for it, and stays where the goal could not be kept", { skip }, async () => {
  const goals = serviceOf();
  const a = await make(goals, { name: "A" });
  const create = FOLDER_TASK_ACTIONS.find((x) => x.name === "folder-task-create");
  const asked = { project: "api", folder: "/srv/site", title: "Shrink it", flow: "tidy", by: "sam" };
  const makes = (goal, service = goals) => create.apply({ target: "api", payload: { fields: asked, ...(goal !== undefined && { goal }) } }, { ...ctxOf(service), a: { goals: service, folderTasks: { add: async () => ({ outcome: "made", item: ref }) } } });
  const { item: ref } = await makeFolderTasks({ redis, now: () => clock }).add(asked);
  try {
    assert.deepEqual(await makes(undefined), { ok: true, folderTask: ref });
    assert.equal(await redis.hget(goalKeys.items, ref), null, "nothing said, nothing kept");
    assert.deepEqual(await makes(a), { ok: true, folderTask: ref });
    const shown = await goals.shown({ operator: true });
    assert.deepEqual(shown.tasks[ref], { goal: a, by: "set" });
    assert.deepEqual([shown.goals.find((g) => g.id === a).tasks.map((t) => [t.ref, t.folder]), shown.goals.find((g) => g.id === a).done], [[[ref, true]], 0]);
    assert.deepEqual(await makes(a), { ok: true, folderTask: ref }, "said to be so already");
    assert.deepEqual(await makes(null), { ok: true, folderTask: ref });
    assert.deepEqual((await goals.shown()).tasks[ref], { goal: null, by: "set" });
    // The goal ended since the preview, or nobody could read the goals: the task is there, and the answer says what is not.
    for (const [id, service] of [["g0000000000ff", goals], [a, null], [a, { plan: async () => ({ refusal: "no answer" }) }]]) {
      const out = await makes(id, service);
      assert.deepEqual([out.ok, out.folderTask, /its goal could not be kept/.test(out.note)], [true, ref, true]);
    }
  } finally {
    await redis.del(...await redis.keys(`${FOLDER_TASKS_KEY}*`));
  }
});

test("Undo of a task given to another goal gives it back to its plan's, though the plan is gone", { skip }, async () => {
  const goals = serviceOf();
  const [plan, other] = ["p0123456789abcdef", await make(goals, { name: "Other" })];
  await redis.hset(goalKeys.all, plan, JSON.stringify({ v: 1, id: plan, name: "Plan", helps: [], projects: [], parts: [], made: { at: 1, by: "ops", role: "person" } }));
  await redis.hset(goalKeys.items, REF(1), JSON.stringify({ goal: plan, by: "ops", role: "plan", at: NOW }));
  const of = async () => (await serviceOf().shown()).tasks[REF(1)];
  const given = await both(goals, "goal-task", { ref: REF(1), goal: other });
  assert.deepEqual(await of(), { goal: other, by: "set" });
  await both(goals, given.undo.action, given.undo.body);
  assert.deepEqual(await of(), { goal: plan, by: "plan" });
});

test("a goal with subgoals is completed once they are, an ended one leaves its subgoals to the others, and both have a way back", { skip }, async () => {
  const goals = serviceOf();
  const [one, two] = [await make(goals, { name: "One" }), await make(goals, { name: "Two" })];
  const both_ = await make(goals, { name: "Shared", helps: [one, two] });
  const alone = await make(goals, { name: "Alone", helps: [one] });
  assert.match((await act("goal-reached").preview({ goal: one, on: true }, ctxOf(goals))).refusal, /has subgoals: it is completed once they all are/);
  const said = await both(goals, "goal-reached", { goal: both_, on: true });
  assert.ok(said.summary.includes("Two is completed then"), said.summary.join("\n"));
  const state = async (id) => (await goals.shown({ operator: true })).goals.find((g) => g.id === id);
  assert.deepEqual([(await state(two)).state, (await state(one)).state], ["completed", "work"]);
  await both(goals, said.undo.action, said.undo.body);
  assert.notEqual((await state(two)).state, "completed");
  const ended = await both(goals, "goal-end", { goal: one });
  assert.deepEqual(ended.summary.slice(0, 3), ["End One", "Shared stays with the other goals it helps", "Alone then helps no other goal"]);
  assert.deepEqual([(await state(both_)).helps, (await state(alone)).helps], [[two], []]);
  assert.match((await act("goal-change").preview({ goal: one, day: day(1) }, ctxOf(goals))).refusal, /was ended/);
  await both(goals, ended.undo.action, ended.undo.body);
  assert.deepEqual((await state(alone)).helps, [one]);
});

test("Not yet ends the question for good, is no word that the goal is completed, and has its Undo", { skip }, async () => {
  const goals = serviceOf();
  const id = await make(goals, { name: "The docs answer it" });
  const state = async () => (await goals.shown({ operator: true })).goals.find((g) => g.id === id);
  const later = await both(goals, "goal-reached", { goal: id, later: true });
  assert.deepEqual([(await state()).asks === true, (await state()).said, (await state()).steps], [false, undefined, null]);
  assert.match(later.summary.join("\n"), /not completed|asks? (?:this )?no more|not yet/i);
  assert.ok((await act("goal-reached").preview({ goal: id, later: true }, ctxOf(goals))).unchanged, "a second press changes nothing");
  assert.ok((await act("goal-reached").preview({ goal: id, later: true, on: true }, ctxOf(goals))).refusal, "one answer at a time");
  const kept = async () => JSON.parse(await redis.hget("goals:all", id) ?? "null");
  assert.equal((await kept())?.notYet?.by, "sam");
  await both(goals, later.undo.action, later.undo.body);
  assert.equal((await kept())?.notYet, undefined);
  await both(goals, "goal-reached", { goal: id, later: true });
  await both(goals, "goal-reached", { goal: id, on: true });
  assert.deepEqual([(await state()).state, (await kept()).notYet], ["completed", undefined], "saying that it is completed takes the other answer away");
});

test("only a goal that was just made is taken out: not one something belongs to, and not one of the file", { skip }, async () => {
  const goals = serviceOf();
  const refused = async (id) => (await act("goal-unmake").preview({ goal: id }, ctxOf(goals))).refusal ?? "";
  assert.match(await refused(fileGoalId("The docs stay true")), /comes from projects.json or a plan/);
  const a = await make(goals, { name: "A" });
  const given = await both(goals, "goal-task", { ref: REF(1), goal: a });
  assert.match(await refused(a), /belong to this one by now/);
  await both(goals, given.undo.action, given.undo.body);
  assert.equal(await refused(a), "");
  await make(goals, { name: "B", helps: [a] });
  assert.match(await refused(a), /belong to this one by now/);
});

test("a task is for one goal: given, for none, and taken back, and a task nobody knows is refused", { skip }, async () => {
  const goals = serviceOf();
  const [a, b] = [await make(goals, { name: "A", parts: ["api/exports"] }), await make(goals, { name: "B" })];
  await roadmap({ now: [REF(1)] }, [open(1, { labels: ["exports"] })]);
  const of = async () => (await goals.shown()).tasks[REF(1)];
  assert.deepEqual(await of(), { goal: a, by: "part" });
  const given = await both(goals, "goal-task", { ref: REF(1), goal: b });
  assert.deepEqual(given.summary.slice(0, 2), [`${REF(1)} is for B`, "It was for A, and is for B then"]);
  assert.deepEqual(await of(), { goal: b, by: "set" });
  const none = await both(goals, "goal-task", { ref: REF(1), goal: "none" });
  assert.deepEqual(await of(), { goal: null, by: "set" });
  assert.deepEqual(none.undo.body, { ref: REF(1), goal: b });
  await both(goals, given.undo.action, given.undo.body);
  assert.deepEqual(await of(), { goal: a, by: "part" });
  assert.match((await act("goal-task").preview({ ref: REF(99), goal: b }, ctxOf(goals))).refusal, /no open task/);
});

test("what somebody else changed since the preview is never written over", { skip }, async () => {
  const goals = serviceOf();
  const a = await make(goals, { name: "A", day: day(5) });
  const other = await make(goals, { name: "Other" });
  const mine = await act("goal-change").preview({ goal: a, day: day(6) }, ctxOf(goals));
  await both(goals, "goal-change", { goal: other, day: day(3) });
  const ok = await act("goal-change").apply({ payload: mine.payload, target: mine.target }, ctxOf(goals));
  assert.deepEqual(ok, { ok: true }, "another goal's change is in nobody's way");
  const late = await act("goal-change").preview({ goal: a, day: day(7) }, ctxOf(goals));
  await both(goals, "goal-change", { goal: a, name: "A, renamed" });
  assert.match((await act("goal-change").apply({ payload: late.payload, target: late.target }, ctxOf(goals))).invalid, /changed since the preview/);
  // The same for a task somebody else gave to a goal in between.
  const task = await act("goal-task").preview({ ref: REF(1), goal: a }, ctxOf(goals));
  await both(goals, "goal-task", { ref: REF(1), goal: other });
  assert.match((await act("goal-task").apply({ payload: task.payload, target: task.target }, ctxOf(goals))).invalid, /changed since/);
  assert.deepEqual((await goals.shown()).tasks[REF(1)], { goal: other, by: "set" });
  // A link somebody made in between that would close a circle.
  const link = await act("goal-help").preview({ goal: a, helps: other }, ctxOf(goals));
  await redis.hset(goalKeys.all, other, JSON.stringify({ ...JSON.parse(await redis.hget(goalKeys.all, other)), helps: [a] }));
  assert.match((await act("goal-help").apply({ payload: link.payload, target: link.target }, ctxOf(goals))).invalid, /changed since/);
});

test("a goal a newer release wrote is left alone, and a projects file that does not read changes nothing", { skip }, async () => {
  const goals = serviceOf();
  const id = fileGoalId("The docs stay true");
  await redis.hset(goalKeys.all, id, JSON.stringify({ v: 2, id }));
  assert.match((await act("goal-change").preview({ goal: id, day: day(3) }, ctxOf(goals))).refusal, /newer release/);
  assert.equal((await goals.shown()).newer, 1);
  projects = null;
  const fresh = serviceOf();
  assert.deepEqual(await fresh.shown(), { unreadable: "projects-unread" });
  const out = await act("goal-make").preview({ name: "X" }, ctxOf(fresh));
  assert.deepEqual([out.status, out.state], [503, "valkey"]);
});

// ---- a move on the roadmap ----
const actsOf = () => ({ goals: serviceOf(), roadmap: makeRoadmapService({ redis, logsDir: logs, now: () => clock }), rm: { readProjects: () => ({ projects }) }, paths: { projectsFile: "/projects.json" } });
const RULES = { ...ROADMAP_WRITE_RULES, ...GOAL_PLACE_WRITE_RULES };
const moveAct = (name) => holding([...ROADMAP_ACTIONS, ...GOAL_PLACE_ACTIONS].find((a) => a.name === name), held);
const moveCtx = (more = {}) => ({ a: actsOf(), now: () => clock, session, ...more });
async function moved(name, body) {
  const out = await moveAct(name).preview(body, moveCtx());
  assert.equal(out.refusal ?? out.unchanged, undefined, `${name} ${JSON.stringify(body)}`);
  assert.deepEqual(await moveAct(name).apply({ payload: JSON.parse(JSON.stringify(out.payload)), target: out.target }, moveCtx()), { ok: true });
  return { ...out, undo: RULES[name].inverse(out) };
}
/** The roadmap as it is, without what its moves keep for their Undo. */
const roadmapNow = async () => { const { shifts: _, ...roadmap } = JSON.parse(await redis.get(roadmapKeys("api").roadmap)).roadmap; return roadmap; };
const laneOf = async (ref) => Object.entries((await roadmapNow()).lanes).find(([, l]) => l.includes(ref))?.[0] ?? null;

test("a move says what each goal feels of it, and the page says the same once it is made; its Undo gives everything back", { skip }, async () => {
  const goals = serviceOf();
  await roadmap({ now: [REF(1)], next: [REF(2), REF(3)] }, [open(1), open(2), open(3)], { [REF(1)]: { start: day(0), days: 2 }, [REF(2)]: { start: day(12), days: 3 }, [REF(3)]: { start: day(2), days: 1 } });
  const launch = await make(goals, { name: "Billing launch", day: day(30) });
  const stable = await make(goals, { name: "Exports are stable", day: day(17), helps: [launch] });
  const other = await make(goals, { name: "Something else", day: day(40) });
  await both(goals, "goal-task", { ref: REF(2), goal: stable });
  await both(goals, "goal-task", { ref: REF(3), goal: other });
  const before = await roadmapNow();

  const sooner = await moved("roadmap-move", { project: "api", ref: REF(2), lane: "now" });
  assert.deepEqual(sooner.summary.slice(1, 3), ["Exports are stable: 3 days of slack now, 15 days of slack then", "Billing launch: 16 days of slack now, 28 days of slack then"], sooner.summary.join(" | "));
  assert.ok(!sooner.summary.some((l) => l.includes("Something else")), "a goal that stays as it is is not named");
  assert.deepEqual(sooner.extra, { overNow: false, goals: true });
  const said = async (id) => (await serviceOf().shown({ operator: true })).goals.find((g) => g.id === id).slack;
  assert.deepEqual([await said(stable), await said(launch)], [{ word: "slack", days: 15 }, { word: "slack", days: 28 }]);

  const later = await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "later" }, moveCtx());
  assert.deepEqual(later.summary.slice(1, 3), ["Exports are stable: 15 days of slack now, not in time then", "Billing launch: 28 days of slack now, waits for Exports are stable then"]);

  assert.deepEqual(sooner.undo, { action: "roadmap-move", body: { project: "api", ref: REF(2), lane: "next", position: 1, back: true } });
  await moved("roadmap-move", sooner.undo.body);
  assert.deepEqual(await roadmapNow(), before);

  const none = await moveAct("roadmap-move").preview({ project: "api", ref: REF(1), lane: "next" }, moveCtx());
  assert.equal(none.summary[1], "No goal changes");
  assert.equal(none.extra.goals, false);
});

test("a missing forecast reads not known and names the task, before and after", { skip }, async () => {
  const goals = serviceOf();
  await roadmap({ now: [REF(1)], next: [REF(2)] }, [open(1), open(2)], { [REF(1)]: { start: day(0), days: 2 } });
  const id = await make(goals, { name: "Exports are stable", day: day(17) });
  await both(goals, "goal-task", { ref: REF(2), goal: id });
  const out = await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "now" }, moveCtx());
  assert.equal(out.summary[1], `Exports are stable: slack not known now, slack not known then. ${REF(2)} has no forecast`);
});

test("an agent's move reads no goal's name, and goals that did not read stop no move", { skip }, async () => {
  const goals = serviceOf();
  const id = await make(goals, { name: "Exports are stable", day: day(17) });
  await both(goals, "goal-task", { ref: REF(2), goal: id });
  const agent = await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "later" }, moveCtx({ session: { role: "agent", name: "helper" } }));
  assert.ok(!JSON.stringify(agent).includes("Exports are stable"));
  assert.match(agent.summary[1], new RegExp(`^goal ${id}: `));
  const ctx = moveCtx();
  ctx.a.goals = { moved: async () => ({ unreadable: "timeout" }) };
  const blind = await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "now" }, ctx);
  assert.equal(blind.summary[1], "What it does to the goals could not be read");
  assert.equal(blind.payload.roadmap.forecast[REF(2)].start, day(0), "its forecast moves along all the same");
});

test("a task dropped on another goal's row gets that goal and its lane as one change with one Undo", { skip }, async () => {
  const goals = serviceOf();
  const a = await make(goals, { name: "First", day: day(17) });
  const b = await make(goals, { name: "Second", day: day(20) });
  await both(goals, "goal-task", { ref: REF(2), goal: a });
  const before = await roadmapNow();
  const goalOfTask = async () => (await serviceOf().shown({ operator: true })).tasks[REF(2)].goal;

  const drop = await moved("goal-place", { project: "api", ref: REF(2), goal: b, lane: "now", below: REF(1) });
  assert.equal(drop.summary[0], `${REF(2)} is for Second`);
  assert.ok(drop.summary.includes("It was for First, and is for Second then"), drop.summary.join(" | "));
  assert.ok(drop.summary.some((l) => l.startsWith("First: ")) && drop.summary.some((l) => l.startsWith("Second: ")), drop.summary.join(" | "));
  assert.ok(drop.summary.includes("It moves from Next to Now"));
  assert.equal(RULES["goal-place"].done(drop), `${REF(2)} is for Second, and in Now`);
  assert.deepEqual([await goalOfTask(), await laneOf(REF(2))], [b, "now"]);

  await moved("goal-place", drop.undo.body);
  assert.deepEqual([await goalOfTask(), await laneOf(REF(2))], [a, "next"]);
  assert.deepEqual(await roadmapNow(), before);

  const same = await moved("goal-place", { project: "api", ref: REF(2), goal: "none", lane: "next", above: REF(1) });
  assert.ok(same.summary.includes("It stays in Next"));
  assert.equal(same.payload.move, null);
  assert.deepEqual([await goalOfTask(), await laneOf(REF(2))], [null, "next"]);
  assert.deepEqual(same.undo.body, { project: "api", ref: REF(2), goal: a, back: true }, "its lane was not changed, so it is no part of the Undo");
  await moved("goal-place", same.undo.body);
  assert.equal(await goalOfTask(), a);

  const again = await moveAct("goal-place").preview({ project: "api", ref: REF(2), goal: a, lane: "next" }, moveCtx());
  assert.match(again.unchanged, /already; nothing was changed/);
  const placed = await roadmapNow();
  const only = await moved("goal-place", { project: "api", ref: REF(2), goal: a, lane: "later" });
  assert.equal(only.summary[0], `Move ${REF(2)} from Next to Later`);
  assert.deepEqual([await goalOfTask(), await laneOf(REF(2))], [a, "later"]);
  assert.equal(only.undo.action, "roadmap-move", "its goal was not changed, so it is no part of the Undo");
  await moved("roadmap-move", only.undo.body);
  assert.deepEqual([await goalOfTask(), await roadmapNow()], [a, placed]);
});

test("an Undo of a drop gives back what the drop changed, and nothing somebody changed since", { skip }, async () => {
  const goals = serviceOf();
  const [a, b] = [await make(goals, { name: "First" }), await make(goals, { name: "Second" })];
  const goalOfTask = async () => (await serviceOf().shown()).tasks[REF(2)].goal;
  const its = await moved("goal-place", { project: "api", ref: REF(2), goal: a, lane: "next" });
  await moved("roadmap-move", { project: "api", ref: REF(2), lane: "now" });
  await moved(its.undo.action, its.undo.body);
  assert.deepEqual([await goalOfTask(), await laneOf(REF(2))], [null, "now"], "the lane is somebody's since");
  await both(goals, "goal-task", { ref: REF(2), goal: a });
  const lane = await moved("goal-place", { project: "api", ref: REF(2), goal: a, lane: "later" });
  await both(goals, "goal-task", { ref: REF(2), goal: b });
  await moved(lane.undo.action, lane.undo.body);
  assert.deepEqual([await goalOfTask(), await laneOf(REF(2))], [b, "now"], "and so is the goal");
});

test("a move waits for a Confirm only where a goal's words change with it, or where nobody could read that", { skip }, async () => {
  const goals = serviceOf();
  await roadmap({ now: [REF(1)], next: [REF(2), REF(3)] }, [open(1), open(2), open(3)], { [REF(1)]: { start: day(0), days: 2 } });
  const id = await make(goals, { name: "Exports are stable", day: day(17) });
  await both(goals, "goal-task", { ref: REF(2), goal: id });
  const within = await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "next", below: REF(3) }, moveCtx());
  assert.equal(within.extra.goals, false, "its slack was not known and is not known");
  assert.ok(within.summary.some((l) => l.startsWith("Exports are stable: slack not known now, slack not known then")), within.summary.join(" | "));
  assert.equal((await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "later" }, moveCtx())).extra.goals, true);
  const ctx = moveCtx();
  ctx.a.goals = { ...serviceOf(), moved: async () => ({ unreadable: "timeout" }) };
  const unread = await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "next", below: REF(3) }, ctx);
  assert.equal(unread.extra.goals, true);
  assert.ok(unread.summary.includes("What it does to the goals could not be read"));
});

test("the pages say what a move said as soon as it is made: any act of the console drops the read they share", { skip }, async () => {
  const a = actsOf();
  const ctx = { a, now: () => clock, session };
  await roadmap({ now: [REF(1)], next: [REF(2)] }, [open(1), open(2)], { [REF(1)]: { start: day(0), days: 2 }, [REF(2)]: { start: day(12), days: 3 } });
  const id = await make(a.goals, { name: "Exports are stable", day: day(17) });
  await both(a.goals, "goal-task", { ref: REF(2), goal: id });
  const slack = async () => (await a.goals.shown()).goals.find((g) => g.id === id).slack.days;
  assert.equal(await slack(), 3);
  const whole = ACTIONS.find((x) => x.name === "roadmap-move");
  const out = await whole.preview({ project: "api", ref: REF(2), lane: "now" }, ctx);
  assert.deepEqual(await whole.apply({ payload: out.payload, target: out.target }, ctx), { ok: true });
  assert.equal(await slack(), 15);
  // What a page's own read is behind is judged on the roadmap the caller read: a move already made is no gain of the next.
  const now = await roadmapNow();
  await redis.set(roadmapKeys("api").roadmap, JSON.stringify({ ...JSON.parse(await redis.get(roadmapKeys("api").roadmap)), roadmap: { ...now, forecast: { ...now.forecast, [REF(2)]: { start: day(5), days: 3 } } } }));
  const seen = await a.goals.moved({ project: "api", planned: await roadmapNow(), moves: [], current: await roadmapNow(), kept: true });
  assert.deepEqual([seen.before, seen.after].map((s) => s.goals.get(id).slack.days), [10, 10]);
});

test("a pull request that closes an open issue is that issue's work: it is given no goal of its own", { skip }, async () => {
  const goals = serviceOf();
  const id = await make(goals, { name: "First" });
  await roadmap({ now: [REF(1)], next: [REF(2), REF(5)] }, [open(1), open(2), open(5, { kind: "pr", closes: [REF(2)] })]);
  const words = `${REF(5)} closes ${REF(2)}, so it is for what ${REF(2)} is for. Give ${REF(2)} the goal. Nothing was changed`;
  assert.equal((await moveAct("goal-place").preview({ project: "api", ref: REF(5), goal: id, lane: "now" }, moveCtx())).refusal, words);
  assert.equal((await act("goal-task").preview({ ref: REF(5), goal: "none" }, ctxOf(goals))).refusal, words);
  await roadmap({ now: [REF(1)], next: [REF(5)] }, [open(1), open(5, { kind: "pr", closes: [REF(2)] })]);
  assert.equal((await act("goal-task").preview({ ref: REF(5), goal: id }, ctxOf(goals))).refusal, undefined, "the issue is closed, so it is work of its own");
});

test("the first items of a roadmap that was never kept are felt by the goals too, and a goal is given there without a lane", { skip }, async () => {
  const goals = serviceOf();
  const late = await make(goals, { name: "Past its day", day: day(-3), projects: ["api"] });
  const given = await make(goals, { name: "Has a task", day: day(17) });
  await both(goals, "goal-task", { ref: REF(1), goal: given });
  await redis.del(roadmapKeys("api").roadmap);
  const its = await moveAct("goal-place").preview({ project: "api", ref: REF(2), goal: given }, moveCtx());
  assert.equal(its.refusal, undefined);
  assert.equal(its.payload.move, null);
  const later = await moveAct("roadmap-move").preview({ project: "api", ref: REF(1), lane: "later" }, moveCtx());
  assert.equal(later.extra.goals, true);
  assert.ok(later.summary.some((l) => l.startsWith("Has a task: ")), later.summary.join(" | "));
  await both(goals, "goal-task", { ref: REF(2), goal: late });
  const now = await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "now" }, moveCtx());
  assert.equal(now.extra.goals, true, now.summary.join(" | "));
});

test("on a roadmap that is switched off a move goes by its links still, and is felt by no goal", { skip }, async () => {
  const goals = serviceOf();
  await make(goals, { name: "Exports are stable", day: day(17), projects: ["api"] });
  projects = [{ ...projects[0], roadmap: { mode: "off" } }];
  await roadmap({ now: [REF(1)], next: [REF(2)] }, [open(1), open(2, { blockedBy: [REF(1)] })], { [REF(1)]: { start: day(0), days: 5 }, [REF(2)]: { start: day(12), days: 3 } });
  const out = await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "now" }, moveCtx());
  assert.equal(out.payload.roadmap.forecast[REF(2)].start, day(5));
  assert.ok(out.summary.includes("No goal changes"), out.summary.join(" | "));
  assert.equal(out.extra.goals, false);
});

test("a drop on another row is refused whole where it can not be, and says so where only its goal was changed", { skip }, async () => {
  const goals = serviceOf();
  const a = await make(goals, { name: "First" });
  const drop = (body) => moveAct("goal-place").preview({ project: "api", ref: REF(2), goal: a, lane: "now", ...body }, moveCtx());
  assert.match((await drop({ ref: "nothing" })).refusal, /ref must name a task/);
  assert.match((await drop({ ref: REF(77) })).refusal, /not an open item/);
  assert.match((await drop({ goal: "g000000000000" })).refusal, /no such goal/i);
  assert.match((await drop({ lane: "soon" })).refusal, /lane must be one of/);
  assert.match((await drop({ above: REF(99) })).refusal, /is not in Now/);
  const out = await drop({});
  await moved("roadmap-move", { project: "api", ref: REF(1), lane: "later" });
  const said = await moveAct("goal-place").apply({ payload: out.payload, target: out.target }, moveCtx());
  assert.match(said.invalid, /^Its goal was changed, and its lane was not: /);
  assert.equal(said.partial, true);
  // The goal first: where that is out of date by now, the lane stays too.
  const b = await make(goals, { name: "Second" });
  const stale = await drop({ goal: b });
  await both(goals, "goal-task", { ref: REF(2), goal: "" });
  assert.equal((await moveAct("goal-place").apply({ payload: stale.payload, target: stale.target }, moveCtx())).ok, undefined);
  assert.equal(await laneOf(REF(2)), "next");
  // Goals that do not read: a goal cannot be given.
  const ctx = moveCtx();
  ctx.a.goals = { ...serviceOf(), moved: async () => ({ unreadable: "timeout" }) };
  assert.match((await moveAct("goal-place").preview({ project: "api", ref: REF(2), goal: b, lane: "now" }, ctx)).refusal, /could not be read, so nothing was changed/);
});

test("a goal that ended is named by no move, though its project's Now would change it", { skip }, async () => {
  const goals = serviceOf();
  const going = await make(goals, { name: "Goes on", day: day(30), projects: ["api"] });
  const over = await make(goals, { name: "Given up", day: day(30), projects: ["api"] });
  await both(goals, "goal-end", { goal: over });
  const out = await moveAct("roadmap-move").preview({ project: "api", ref: REF(2), lane: "later" }, moveCtx());
  assert.ok(out.summary.some((l) => l.startsWith("Goes on: ")), out.summary.join(" | "));
  assert.ok(!out.summary.some((l) => l.includes("Given up")), out.summary.join(" | "));
  assert.ok(going);
});

test("a request of the flow applied moves the forecast along and says what the goals feel of it", { skip }, async () => {
  const goals = serviceOf();
  await roadmap({ now: [REF(1)], next: [REF(2)] }, [open(1), open(2)], { [REF(1)]: { start: day(0), days: 2 }, [REF(2)]: { start: day(12), days: 3 } });
  const id = await make(goals, { name: "Exports are stable", day: day(17) });
  await both(goals, "goal-task", { ref: REF(2), goal: id });
  await redis.set(roadmapKeys("api").proposal, JSON.stringify({ basis: null, roadmap: null, requests: [{ kind: "into-now", ref: REF(2), from: "next", to: "now", why: "It ends first." }], changes: [], at: new Date(clock).toISOString() }));
  const out = await moved("roadmap-apply", { project: "api", request: 1 });
  assert.equal(out.summary[1], "Exports are stable: 3 days of slack now, 15 days of slack then");
  assert.equal((await roadmapNow()).forecast[REF(2)].start, day(0));
});

// ---- pi organises the goals -----------------------------------------------------------------------------------------------------

const LOOK_TERMS = { provider: "anthropic", model: "claude-x", capMicros: 400_000 };
/** The console over this file's goals with a look in it that ended, as its worker leaves one: `changes` what it proposed, `did` what it did alone. */
async function looked({ proposed = [], did = null, ...more } = {}) {
  const goals = serviceOf();
  const drafts = makeGoalsDrafts({ redis, now: async () => clock });
  const service = makeGoalsDraftService({ redis, goals, logsDir: logs, now: () => clock, drafts, draftsOver: (client) => makeGoalsDrafts({ redis: client, now: async () => clock }) });
  const about = await goals.over((read) => aboutNow(proposed, read), { fresh: true });
  const { draft } = await drafts.add({ auto: true, by: "pi", on: "a".repeat(64), ...LOOK_TERMS, ...more });
  await drafts.begin(draft.id, "studio");
  assert.equal(await drafts.end(draft.id, { state: "drafted", proposed, did: did?.changes ?? [], about, ...(did && { back: did.back, ...(did.why && { why: did.why }) }), costMicros: 10_000 }), true);
  return { goals, service, drafts, id: draft.id, ctx: { ...ctxOf(goals), a: { goals, goalsDrafts: service, env: {}, rm: { estimateReserve: () => ({ micros: 400_000 }), enqueueGoalsDraft: async () => ({ id: "x" }) }, paths: {}, fleet: { cancelActive: async () => ({ ack: true }) } }, reserveInputs: () => ({ overlay: { provider: "anthropic", model: "claude-x" } }), reserveInputsLive: async () => ({ notional: new Set() }) } };
}
const piAct = (name) => holding(GOALS_DRAFT_ACTIONS.find((a) => a.name === name), held);
async function piBoth(at, name, body) {
  const out = await piAct(name).preview(body, at.ctx);
  assert.equal(out.refusal ?? out.unchanged, undefined, `${name} ${JSON.stringify(body)}`);
  const said = await piAct(name).apply({ payload: JSON.parse(JSON.stringify(out.payload)), target: out.target }, at.ctx);
  assert.equal(said.ok, true, JSON.stringify(said));
  return { ...out, undo: goalsDraftWriteRules(() => "paid")[name].inverse(out) };
}
const NEW = "g0000000000aa";
const stateNow = async () => { const [all, items] = await Promise.all([redis.hgetall(goalKeys.all), redis.hgetall(goalKeys.items)]); return { goals: Object.values(all).map(JSON.parse), items: Object.fromEntries(Object.entries(items).map(([k, v]) => [k, JSON.parse(v).goal])) }; };

test("a proposal is kept in part: what hangs on a goal that is left out goes with it, the rest is written as one, and one Undo takes it all back", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", day: day(30), projects: ["api"] });
  const proposed = [
    { k: "new", goal: NEW, name: "Refunds are right", why: "Two tasks are about refunds." }, { k: "help", goal: NEW, on: launch, why: null }, { k: "task", ref: REF(1), goal: NEW, why: null },
    { k: "task", ref: REF(2), goal: launch, why: "It is for the launch." }, { k: "day", goal: launch, day: day(20), why: "Customers wait." },
  ];
  const at = await looked({ proposed });
  const was = await stateNow();
  const open = (await at.service.page()).open;
  assert.deepEqual([open.fits, proposalRows(open.changes).map((r) => r.ns)], [true, [[0, 1], [2], [3], [4]]]);
  // A task whose new goal is left out is nothing by itself; and the first answer is the one that counts.
  assert.match((await piAct("goals-keep").preview({ draft: at.id, keep: ["2"] }, at.ctx)).refusal, /needs a goal that you left out/);
  // The new goal is left out and its task is not: that one goes too, and the preview says so.
  const part = await piAct("goals-keep").preview({ draft: at.id, keep: ["2", "3", "4"] }, at.ctx);
  assert.equal(part.payload.n, 2);
  for (const line of ["Confirm 2 changes to the goals", "1 ticked change needs a goal you left out, so it is left out too", "3 changes left out: pi does not propose them again for 30 days", "It starts nothing, and one Undo takes all of it back"]) assert.ok(part.summary.includes(line), `${line}\n${part.summary.join("\n")}`);
  assert.ok(part.summary.some((l) => /^Billing launch: 30 days of slack now|^Billing launch: .* now, .* then$/.test(l)), part.summary.join("\n"));
  assert.deepEqual(await stateNow(), was, "a preview writes nothing");
  const kept = await piBoth(at, "goals-keep", { draft: at.id, keep: ["3", "4"] });
  let now = await stateNow();
  assert.deepEqual([now.items, now.goals.map((g) => [g.name, g.day])], [{ [REF(2)]: launch }, [["Billing launch", day(20)]]]);
  assert.deepEqual(audited().filter((r) => r.outcome === "goals-kept").map((r) => [r.change, r.goal, r.ref ?? null, r.writer]), [["task", launch, REF(2), { kind: "person", by: "sam" }], ["day", launch, null, { kind: "person", by: "sam" }]]);
  assert.equal(JSON.stringify(audited()).includes("Customers wait"), false, "no reason in the audit file");
  // Answered once.
  assert.deepEqual(await at.service.left(at.id, { by: "pat" }), { noted: false });
  assert.equal((await at.drafts.read(at.id)).answer.by, "sam");
  assert.match((await piAct("goals-keep").preview({ draft: at.id, keep: ["0"] }, at.ctx)).refusal, /answered already/);
  assert.equal((await at.service.page()).open, null);
  assert.deepEqual((await at.service.page()).did.map((d) => [d.of, d.by, d.changes.length]), [["kept", "sam", 2]]);
  assert.deepEqual(kept.undo, { action: "goals-undo", body: { draft: at.id, of: "kept" } });
  await piBoth(at, "goals-undo", kept.undo.body);
  now = await stateNow();
  assert.deepEqual([now.items, now.goals.map((g) => [g.name, g.day])], [{}, [["Billing launch", day(30)]]]);
  assert.match((await piAct("goals-undo").preview(kept.undo.body, at.ctx)).refusal, /taken back already/);
  assert.deepEqual((await at.service.page()).did, []);
  // What was left out and what was taken back is not proposed again.
  const no = await makeGoalsPi({ redis, now: () => clock }).no();
  assert.equal(no.size, 5, [...no].join(" "));
});

test("a proposal is refused whole once a goal it is about is another one, and again at the confirm", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", day: day(30), projects: ["api"] });
  const at = await looked({ proposed: [{ k: "task", ref: REF(2), goal: launch, why: null }, { k: "day", goal: launch, day: day(20), why: null }] });
  const previewed = await piAct("goals-keep").preview({ draft: at.id, keep: ["0"] }, at.ctx);
  assert.equal(previewed.refusal, undefined);
  await both(at.goals, "goal-task", { ref: REF(2), goal: "none" });
  const was = await stateNow();
  assert.match((await piAct("goals-keep").apply({ payload: JSON.parse(JSON.stringify(previewed.payload)), target: at.id }, at.ctx)).invalid, /changed/);
  assert.deepEqual(await stateNow(), was);
  assert.equal((await at.service.page()).open.fits, false);
  const late = await piAct("goals-keep").preview({ draft: at.id, keep: ["1"] }, at.ctx);
  assert.match(late.refusal, /out of date and nothing was saved/, "also the change that this one did not touch");
  assert.match((await piAct("goals-keep").preview({ draft: at.id, keep: [] }, at.ctx)).refusal, /No change is ticked/);
  assert.match((await piAct("goals-keep").preview({ draft: at.id, keep: ["one"] }, at.ctx)).refusal, /places/);
  assert.match((await piAct("goals-keep").preview({ draft: "f".repeat(16), keep: ["0"] }, at.ctx)).refusal, /not there any more/);
});

test("what pi did alone is taken back as one, but for what somebody changed since", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", day: day(30), projects: ["api"] });
  const changes = [{ k: "task", ref: REF(1), goal: launch, why: null }, { k: "task", ref: REF(2), goal: launch, why: null }];
  const read = await goals.over((r) => r, { fresh: true });
  const who = { at: clock, by: "pi", role: "pi" };
  const held = heldChange(read, changesOver(read, changes, who), who);
  assert.equal(await makeGoalStore({ redis, now: () => clock, audit: { append() {} } }).write(held.got.write), true);
  const at = await looked({ did: { changes, back: backOf(read, held.change) } });
  assert.deepEqual((await at.service.page()).did.map((d) => [d.of, d.changes.length]), [["did", 2]]);
  await both(at.goals, "goal-task", { ref: REF(1), goal: "none" });
  const undo = await piAct("goals-undo").preview({ draft: at.id, of: "did" }, at.ctx);
  assert.ok(undo.summary.some((l) => /changed by somebody since, and stays as it is/.test(l)), undo.summary.join("\n"));
  await piBoth(at, "goals-undo", { draft: at.id, of: "did" });
  assert.deepEqual((await stateNow()).items, { [REF(1)]: null }, "what a person said stays");
});

test("a switch is a person's: on is previewed with what it costs, off is done at once, each with its row, and Not now leaves the goals as they are", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", projects: ["api"] });
  const at = await looked({ proposed: [{ k: "task", ref: REF(2), goal: launch, why: null }] });
  const off = await piBoth(at, "goals-may", { what: "look", on: "false" });
  assert.deepEqual([off.extra, off.undo], [{ atOnce: true }, { action: "goals-may", body: { what: "look", on: true } }]);
  const on = await piAct("goals-may").preview({ what: "look", on: true }, at.ctx);
  assert.equal(on.extra, undefined);
  assert.ok(on.summary.some((l) => l.includes("$0.40 at most") && l.includes("$1.60 a day")), on.summary.join("\n"));
  assert.match((await piAct("goals-may").preview({ what: "reached", on: true }, at.ctx)).refusal, /one of look, task, link, shape, words/);
  assert.match((await piAct("goals-may").preview({ what: "task", on: true }, at.ctx)).unchanged, /on already/);
  assert.equal((await at.service.page()).switches.look, false);
  assert.deepEqual(audited().filter((r) => r.outcome === "goals-pi").map((r) => [r.switch, r.on, r.writer]), [["look", false, { kind: "person", by: "sam" }]]);
  const was = await stateNow();
  await piBoth(at, "goals-leave", { draft: at.id });
  assert.deepEqual([await stateNow(), (await at.service.page()).open], [was, null]);
  assert.equal((await makeGoalsPi({ redis, now: () => clock }).no()).size, 1);
});

test("Organise with pi says what it costs and reads, buys one look for a press made twice, and is refused where it is off, too dear or already at it", { skip }, async () => {
  const goals = serviceOf();
  await make(goals, { name: "Billing launch", projects: ["api"] });
  const at = await looked();
  clock += 60_000;
  const ask = (body, more = {}) => piAct("goals-organise").preview(body, { ...at.ctx, a: { ...at.ctx.a, ...more } });
  assert.match((await ask({}, { env: { PI_GOALS_LOOK_COST_USD: "0" } })).refusal, /turned off here/);
  assert.match((await ask({}, { env: { PI_GOALS_LOOK_COST_USD: "a lot" } })).refusal, /does not read/);
  assert.match((await ask({ words: "x".repeat(601) })).refusal, /1 to 600 characters/);
  assert.match((await ask({}, { draftNeeds: () => 900_000 })).refusal, /One look with anthropic\/claude-x can cost up to \$0\.90, and a look may spend \$0\.40/);
  assert.equal((await ask({}, { draftNeeds: (terms, weighed) => { assert.equal(weighed.maxTokens, 4096); return 10_000; } })).refusal, undefined);
  // Issue #1840: the login is asked at the press, whatever the page said when it was drawn.
  const old = { rm: { ...at.ctx.a.rm, readHosts: async () => ({ hosts: [{ name: "mini1", credProviders: ["anthropic"], imageCaps: ["exitAuth", "goalsDraft"] }] }) }, readSubscriptionStatus: async () => ({ state: "ready", partial: false, connections: [{ id: "claude-main", provider: "anthropic", ownerHost: "mini1", active: true, state: "connected" }], hosts: { mini1: { bound: { anthropic: { id: "claude-main", ownerHost: "mini1" } }, logins: {} } } }) };
  assert.match((await ask({}, old)).refusal, /^The job image on mini1 is too old for a look on a login of a plan\..*Nothing was asked$/);
  const out = await ask({ words: "Put the refunds together." });
  assert.equal(out.summary[0], "Let pi look at the goals, for up to $0.40");
  for (const said of [/^Model: anthropic\/claude-x$/, /^Your words: Put the refunds together\.$/, /2 goals, and 2 tasks without one/, /never says that a goal is completed or proven, and never ends one/, /stops at \$0\.40 at most, held before it starts/]) assert.ok(out.summary.some((l) => said.test(l)), `${said}\n${out.summary.join("\n")}`);
  const entry = { payload: JSON.parse(JSON.stringify(out.payload)), target: out.target };
  const [one, two] = [await piAct("goals-organise").apply(entry, at.ctx), await piAct("goals-organise").apply(entry, at.ctx)];
  assert.match(one.jobId, /^goals-draft-[0-9a-f]{16}$/);
  assert.deepEqual(two, one);
  assert.match((await ask({})).refusal, /looking at the goals already/);
  await piBoth(at, "goals-organise-stop", { draft: one.jobId.slice("goals-draft-".length) });
  assert.equal((await at.service.page()).draft.state, "stopped");
  // Valkey took the ask and no queue took the job: it is over, and nothing stands in the way of the next press.
  const down = { ...at.ctx, a: { ...at.ctx.a, rm: { ...at.ctx.a.rm, enqueueGoalsDraft: async () => ({ unreachable: true }) } } };
  const next = await piAct("goals-organise").preview({}, down);
  assert.deepEqual(await piAct("goals-organise").apply({ payload: next.payload, target: next.target }, down), { unreachable: true });
  assert.equal((await ask({})).refusal, undefined);
});

const confirmed = (at, out) => piAct("goals-keep").apply({ payload: JSON.parse(JSON.stringify(out.payload)), target: at.id }, at.ctx);

test("a confirm holds the proposal to every goal it is about, and one that is refused leaves it open", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", day: day(30), projects: ["api"] });
  const exports_ = await make(goals, { name: "Exports", day: day(20), projects: ["api"] });
  const at = await looked({ proposed: [{ k: "task", ref: REF(2), goal: launch, why: null }, { k: "help", goal: exports_, on: launch, why: null }, { k: "day", goal: launch, day: day(25), why: null }] });
  const out = await piAct("goals-keep").preview({ draft: at.id, keep: ["0", "1"] }, at.ctx);
  // The goal that both point at is another one now, and neither writes a word of it.
  await both(goals, "goal-change", { goal: launch, name: "Something else entirely", why: "", day: day(60), helps: [], projects: ["docs"] });
  const was = await stateNow();
  assert.match((await confirmed(at, out)).invalid, /out of date and nothing was saved/);
  assert.deepEqual(await stateNow(), was);
  assert.equal((await at.drafts.read(at.id)).answer, undefined, "it can still be left out, or made again");
  assert.equal((await makeGoalsPi({ redis, now: () => clock }).no()).size, 0);
});

test("a proposal is answered once: a confirm after Not now writes nothing, and of two that keep two parts one alone does", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", projects: ["api"] });
  const proposed = [{ k: "task", ref: REF(1), goal: launch, why: null }, { k: "task", ref: REF(2), goal: launch, why: null }];
  const left = await looked({ proposed });
  const late = await piAct("goals-keep").preview({ draft: left.id, keep: ["0"] }, left.ctx);
  await piBoth(left, "goals-leave", { draft: left.id });
  assert.match((await confirmed(left, late)).invalid, /answered already/);
  assert.deepEqual((await stateNow()).items, {});
  await redis.hdel("goals:drafts", left.id);
  assert.match((await confirmed(left, late)).invalid, /not there any more/, "and one that is gone is said to be gone");

  clock += 60_000;
  await redis.del("goals:pi:no");
  const at = await looked({ proposed, words: "Once more" });
  const [a, b] = [await piAct("goals-keep").preview({ draft: at.id, keep: ["0"] }, at.ctx), await piAct("goals-keep").preview({ draft: at.id, keep: ["1"] }, at.ctx)];
  const said = await Promise.all([confirmed(at, a), confirmed(at, b)]);
  assert.deepEqual([said.filter((s) => s.ok === true).length, said.filter((s) => /answered already/.test(s.invalid ?? "")).length], [1, 1], JSON.stringify(said));
  assert.equal(Object.keys((await stateNow()).items).length, 1);
  await piBoth(at, "goals-undo", { draft: at.id, of: "kept" });
  assert.deepEqual((await stateNow()).items, {}, "and its one Undo takes back all that was done");
});

test("the Undo of another name says both names, and leaves the goal reached where a person said so since", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", projects: ["api"] });
  const at = await looked({ proposed: [{ k: "name", goal: launch, name: "Billing is live", why: null }] });
  await piBoth(at, "goals-keep", { draft: at.id, keep: ["0"] });
  await both(goals, "goal-reached", { goal: launch, on: true });
  const undo = await piBoth(at, "goals-undo", { draft: at.id, of: "kept" });
  assert.ok(undo.summary.includes("Billing launch is called Billing is live"), undo.summary.join("\n"));
  const [now] = (await stateNow()).goals;
  assert.deepEqual([now.name, now.reached?.by], ["Billing launch", "sam"]);
});

test("what a look began and never said how it went stands with its Undo where it is so, and nowhere else", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", projects: ["api"] });
  const changes = [{ k: "task", ref: REF(1), goal: launch, why: null }];
  const read = await goals.over((r) => r, { fresh: true });
  const who = { at: clock, by: "pi", role: "pi" };
  const held = heldChange(read, changesOver(read, changes, who), who);
  const at = await looked({ did: { changes, back: backOf(read, held.change), why: "stopped" } });
  const never = await at.service.page();
  assert.deepEqual([never.did, never.draft.cut], [[], true], "the write never arrived");
  assert.equal(await makeGoalStore({ redis, now: () => clock, audit: { append() {} } }).write(held.got.write), true);
  at.goals.forget();
  const now = await at.service.page();
  assert.deepEqual([now.did.map((d) => [d.of, d.changes.length]), now.draft.cut], [[["did", 1]], false]);
});

test("a confirm that never reached the write leaves the proposal open; one that nobody answered says so, and the page shows no row that is not so", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", projects: ["api"] });
  const at = await looked({ proposed: [{ k: "task", ref: REF(1), goal: launch, why: null }] });
  const out = await piAct("goals-keep").preview({ draft: at.id, keep: ["0"] }, at.ctx);
  const were = projects;
  projects = null;
  let said;
  try { said = await confirmed(at, out); } finally { projects = were; }
  assert.deepEqual([said.partial, /nothing was changed/.test(said.invalid)], [undefined, true], JSON.stringify(said));
  at.goals.forget();
  assert.equal((await at.service.page()).open.id, at.id, "it is there again");

  const lost = { ...at.ctx, a: { ...at.ctx.a, goals: { ...at.goals, apply: async () => ({ unreadable: "error", unanswered: true }) } } };
  const unsure = await piAct("goals-keep").apply({ payload: JSON.parse(JSON.stringify(out.payload)), target: at.id }, lost);
  assert.deepEqual([unsure.partial, /may or may not/.test(unsure.invalid)], [true, true]);
  at.goals.forget();
  const page = await at.service.page();
  assert.deepEqual([page.open, page.did], [null, []], "nobody kept a change that is not in the goals");
});

test("only the write itself can leave a doubt", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", projects: ["api"] });
  const read = await goals.over((r) => r, { fresh: true });
  const body = { rev: read.rev ?? 0, set: new Map([[REF(1), { goal: launch, at: clock, by: "sam", role: "person" }]]), rows: [{ outcome: "goal-task" }] };
  const flagOf = (store) => store.write(body).then(() => "written", (error) => error.unanswered);
  assert.equal(await flagOf(makeGoalStore({ redis, now: () => clock, audit: { append() { throw new Error("full"); } } })), undefined);
  assert.equal(await flagOf(makeGoalStore({ redis: { eval: async () => { throw new Error("gone"); } }, now: () => clock, audit: { append() {} } })), true);
});

test("a proposal that no one Undo could take back is refused before it is confirmed", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", projects: ["api"] });
  const exports_ = await make(goals, { name: "Exports", projects: ["api"] });
  const store = makeGoalStore({ redis, now: () => clock, audit: { append() {} } });
  await store.write({ rev: (await store.read()).rev, done: new Map(Array.from({ length: 1001 }, (_, i) => [`github:acme/api#${1000 + i}`, { goal: exports_, project: "api", at: clock - 1000, micros: 5 }])) });
  const at = await looked({ proposed: [{ k: "join", goal: exports_, on: launch, why: null }, { k: "day", goal: launch, day: day(20), why: null }] });
  assert.match((await piAct("goals-keep").preview({ draft: at.id, keep: ["0", "1"] }, at.ctx)).refusal, /more tasks than one Undo can take back/);
  assert.equal((await piAct("goals-keep").preview({ draft: at.id, keep: ["1"] }, at.ctx)).refusal, undefined);
});

test("what pi did stands on the page that waited for it at once, with the goals as they are by then", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", projects: ["api"] });
  const drafts = makeGoalsDrafts({ redis, now: async () => clock });
  const service = makeGoalsDraftService({ redis, goals, logsDir: logs, now: () => clock, drafts });
  const { draft } = await drafts.add({ auto: false, by: "sam", on: "a".repeat(64), ...LOOK_TERMS });
  await drafts.begin(draft.id, "studio");
  assert.equal((await service.page()).draft.state, "running");
  // A worker writes: this console hears nothing of it.
  const read = await serviceOf().over((r) => r, { fresh: true });
  const who = { at: clock, by: "pi", role: "pi" };
  const changes = [{ k: "task", ref: REF(1), goal: launch, why: null }];
  const held = heldChange(read, changesOver(read, changes, who), who);
  clock += 1000;
  assert.equal(await makeGoalStore({ redis, now: () => clock, audit: { append() {} } }).write(held.got.write), true);
  await drafts.end(draft.id, { state: "drafted", proposed: [], did: changes, back: backOf(read, held.change), about: { goals: [], tasks: [] }, costMicros: 1 });
  clock += 2000;
  const data = { goals: await goals.shown({ operator: true }) };
  const free = (d) => d.goals.free.map((t) => t.ref).includes(REF(1));
  assert.equal(free(data), true, "the read of before the look ended");
  await loadGoalsPage({ goals, goalsDrafts: { page: service.page, terms: () => ({}) } }, { data, query: {}, who: { role: "operator" }, askedOr: (fn) => fn() });
  assert.deepEqual([data.goalsPi.did.map((d) => [d.of, d.changes.length]), free(data)], [[["did", 1]], false]);
});

/** Issue #1912: the console over this file's goals as a session's call meets it, for `sam`, and as sam's own does. */
function askedAt(goals) {
  const asked = makeGoalsAsked({ redis, goals, now: () => clock });
  const own = { ...ctxOf(goals), a: { goals, goalsAsked: asked, goalsDrafts: null, env: { OPENAI_API_KEY: "sk-canary-0123456789abcdef" } } };
  return { asked, ctx: own, theirs: { ...own, session: { role: "agent", name: "my-terminal" }, requestFor: "sam" } };
}

test("a session's proposal is a person's to make in part, one Undo takes it out but for what somebody changed since, and a day gone by makes it old (issue #1912)", { skip }, async () => {
  const goals = serviceOf();
  const launch = await make(goals, { name: "Billing launch", day: day(30) });
  const at = askedAt(goals);
  const list = [{ name: "Pay by invoice", why: "So they buy.", day: day(40), label: "invoices", projects: ["api"], helps: [launch] }, { name: "VAT is right", day: day(1), helps: [launch, "#1"] }];
  const was = await stateNow();
  const out = await piAct("goals-propose").preview({ goals: list, onWordOf: "yes, both" }, at.theirs);
  assert.deepEqual(out.summary.slice(0, 3), ["Propose 2 goals to sam", `#1 Pay by invoice, by 18 Jan 2027, in api, with the label invoices, helps ${launch}`, `#2 VAT is right, by 10 Dec, helps ${launch} and #1`]);
  assert.match((await piAct("goals-propose").preview({ goals: [{ name: "x", why: "the key is sk-canary-0123456789abcdef" }], onWordOf: "yes" }, at.theirs)).refusal, /looks like a key/);
  assert.match((await piAct("goals-propose").preview({ goals: list, onWordOf: "yes" }, at.ctx)).refusal, /Make your own on Goals/);
  const sent = await piAct("goals-propose").apply({ payload: JSON.parse(JSON.stringify(out.payload)), target: out.target }, at.theirs);
  assert.deepEqual([sent, await stateNow()], [{ ok: true, proposal: out.target }, was]);
  const [open] = (await at.asked.page()).open;
  assert.deepEqual([open.fits, open.session, open.forPerson, open.said], [true, "my-terminal", "sam", "yes, both"]);

  const rows = proposalRows(open.changes);
  assert.deepEqual(rows.map((r) => [r.change.name, r.helps.length]), [["Pay by invoice", 1], ["VAT is right", 2]]);
  const both_ = await piAct("goals-keep").preview({ draft: open.id, keep: rows.map((r) => String(r.ns[0])) }, at.ctx);
  assert.equal(both_.summary[0], "Make 2 goals that my-terminal proposed");
  assert.ok(both_.summary.some((l) => /18 Jan 2027 is after Billing launch/.test(l)), both_.summary.join("\n"));
  // The second alone: it helps the first, which is left out, and that alone goes.
  const one = await piAct("goals-keep").preview({ draft: open.id, keep: [String(rows[1].ns[0])] }, at.ctx);
  assert.ok(one.summary.includes("1 goal left out, and gone from here"), one.summary.join("\n"));
  await piBoth(at, "goals-keep", { draft: open.id, keep: rows.map((r) => String(r.ns[0])) });
  const made = (await stateNow()).goals.filter((g) => g.id !== launch);
  assert.deepEqual(made.map((g) => [g.name, g.why ?? null, g.label ?? null, g.made.by, g.made.role]).sort(), [["Pay by invoice", "So they buy.", "invoices", "sam", "person"], ["VAT is right", null, null, "sam", "person"]]);
  assert.equal(JSON.stringify(audited()).includes("Pay by invoice"), false, "no name in the audit file");
  clock += 1000;
  await piBoth(at, "goals-undo", { draft: open.id, of: "kept" });
  assert.deepEqual((await stateNow()).goals.map((g) => g.id), [launch]);

  // One nobody answered until its day went by.
  const next = await piAct("goals-propose").preview({ goals: [list[1]].map((g) => ({ ...g, helps: [] })), onWordOf: "yes" }, at.theirs);
  await piAct("goals-propose").apply({ payload: JSON.parse(JSON.stringify(next.payload)), target: next.target }, at.theirs);
  clock += 3 * DAY;
  const old = (await at.asked.page()).open[0];
  assert.equal(old.fits, false);
  assert.match((await piAct("goals-keep").preview({ draft: old.id, keep: ["0"] }, at.ctx)).refusal, /a day in it went by.*Ask it to propose this again/);
  await piBoth(at, "goals-leave", { draft: old.id });
  assert.deepEqual((await at.asked.page()).open, []);
  // A week later none of it is kept.
  clock += 8 * DAY;
  assert.deepEqual(await at.asked.page(), { open: [], did: [] });
});

test("every act this file is named for had its words held to the rules of a preview (#1706)", { skip }, () => {
  assert.deepEqual(HELD_ELSEWHERE["goals-actions.valkey.test.mjs"].filter((name) => !held.has(name)), []);
});
