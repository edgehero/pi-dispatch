import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { planOf } from "@edgehero/pi-dispatch/goal-plan";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { ACTIONS, PAGE_UNASKABLE } from "../src/console/actions.mjs";
import { GOAL_ACTIONS, planCardOf, planGoal } from "../src/console/goal-actions.mjs";
import { GOAL_FIELDS, goalBodyOf, goalFlatOf, goalTaskMostMicros } from "../src/goal-view.mjs";
import { parsePageQuery, pageQueryString } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { proposalCardHtml } from "../src/console/panels/chat.mjs";
import { messageView } from "../src/console/chat-parts.mjs";
import { GOAL_DRAW, GOAL_PLAN_MAKING, GOAL_PLAN_OPEN, GOAL_PROJECTS, GOAL_TRIGGERS, PLAN_ID, roadmapRead } from "./helpers/goal-goldens.mjs";
import { drawNewTask, newTaskData } from "./helpers/new-task-goldens.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { TASKS_NOW } from "./helpers/task-goldens.mjs";

// A goal as several tasks (issue #1310, REQ-NEW-TASK "A goal", the WorkGoal card): its address, what its preview says and refuses,
// what a confirm keeps for the host, Close plan and Try this one again, who may do which, the fleet chat's card bound to its body,
// and the form's part of the browser script. What the host does with a plan is worker/test/goal-plan.test.mjs's.

const action = (name) => GOAL_ACTIONS.find((a) => a.name === name);
/** An action's world: the files as the goldens' world has them, a roadmap read and what a confirm keeps. */
function world({ projects = GOAL_PROJECTS, triggers = GOAL_TRIGGERS, read = roadmapRead(), env = {}, session = { name: "ops", role: "operator" }, asked = null } = {}) {
  const dir = tempDir("console-goal-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers }));
  const kept = [];
  const plans = new Map();
  return {
    kept, plans,
    ctx: {
      now: () => TASKS_NOW, session, asked, fs: { readFileSync: (path, enc) => (path === triggersPath ? JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers }) : assert.fail(`read ${path}`)) },
      a: {
        env, paths: { triggersPath, projectsFile: join(dir, "projects.json") },
        rm: { readProjects: () => ({ projects }) },
        roadmap: {
          read: async () => read,
          addPlan: async (project, plan) => { kept.push({ project, plan }); plans.set(plan.id, JSON.stringify(plan)); return { outcome: "added", plan }; },
          plan: async (project, id) => (plans.has(id) ? { id, raw: plans.get(id), plan: planOf(plans.get(id)) } : { none: true }),
          swapPlan: async (project, id, raw, next) => (plans.get(id) === raw ? (plans.set(id, JSON.stringify(next)), { outcome: "swapped" }) : { outcome: "lost" }),
        },
      },
    },
  };
}
const body = (over = {}) => goalFlatOf({ project: "api", goal: "A customer can schedule an export, and gets it by mail.", by: "2027-01-15", tasks: [
  { title: "Keep an export schedule for each account", member: "github:acme/api", needs: [], text: "Up to 5 schedules an account." },
  { title: "Mail a link when an export is done", member: "github:acme/api", needs: [], text: "One mail, a link for 7 days." },
  { title: "Run the exports that are due, every hour", member: "github:acme/api", needs: [1, 2], text: "Every hour." },
  { title: "Document scheduled exports", member: "github:acme/api-docs", needs: [3], text: "One page." },
], ...over });

test("the address takes a plan of a project's goal and how many task rows the form shows, each by its own rule", () => {
  const q = (s) => parsePageQuery("task-new", new URLSearchParams(s));
  assert.deepEqual(q(`goal=1&project=api&plan=${PLAN_ID}&tasks=4`).query, { goal: true, project: "api", plan: PLAN_ID, tasks: 4 });
  assert.equal(pageQueryString("task-new", q(`goal=1&project=api&plan=${PLAN_ID}`).query), `project=api&plan=${PLAN_ID}&goal=1`);
  for (const bad of ["goal=1&project=api&plan=XYZ", `plan=${PLAN_ID}&project=api`, `goal=1&plan=${PLAN_ID}`, "goal=1&tasks=9", "goal=1&tasks=0"]) assert.ok(q(bad).refusal, bad);
});

test("the form's fields are flat, one set a task, and what a task needs is a box for each earlier task", () => {
  assert.equal(GOAL_FIELDS.filter((f) => f.startsWith("needs")).length, 28);
  const b = body();
  assert.deepEqual(goalBodyOf(b).tasks.map((t) => [t.member, t.needs]), [["github:acme/api", []], ["github:acme/api", []], ["github:acme/api", [1, 2]], ["github:acme/api-docs", [3]]]);
  assert.match(goalBodyOf({ ...b, title2: "", text2: "", repository2: "" }).refusal, /task 3 comes after one that is empty/);
  assert.ok(Object.keys(b).every((k) => GOAL_FIELDS.includes(k)), "every field the card binds is one the action takes");
});

test("a goal's preview: where each goes under the Now limit, the links, what moves by itself, that nothing starts, and the texts to read", async () => {
  const w = world();
  const out = await action("plan-create").preview(body(), w.ctx);
  assert.equal(out.refusal, undefined, out.refusal);
  assert.equal(out.free, true, "nothing starts: it is no paid confirm");
  assert.deepEqual(out.summary.slice(0, 7), [
    "Create 4 issues in api, and place them",
    "\"A customer can schedule an export, and gets it by mail.\"",
    "Opens 3 issues in acme/api and 1 in acme/api-docs, in this order, with pi-dispatch's own GitHub account",
    "Puts tasks 1 and 2 into Now, which then holds 5 of its 5, and tasks 3 and 4 into Next",
    "Links what waits on what: task 3 is blocked by 1 and 2, task 4 by 3",
    "Tasks 3 and 4 then go into Now by themselves, one each time an issue of the plan closes and Now has room: until 7 Nov at the latest, or until you close the plan",
    "Starts nothing and adds no label. api's drive is not on: start one with its label, pi:fix. If a person turns its real starts on later, drive starts what stands in Now, these too, each once what it needs has closed",
  ]);
  assert.ok(out.summary.includes("Audited as plan-create, one row an issue, with your name"));
  assert.match(String(out.diff), /4\. Document scheduled exports \(acme\/api-docs\), after 3/);
  // Confirmed: kept for the host as asked, the person's words with it, opened for the one who confirmed.
  const done = await action("plan-create").apply({ payload: out.payload }, w.ctx);
  assert.equal(done.ok, true);
  assert.equal(w.kept.length, 1);
  const plan = w.kept[0].plan;
  assert.deepEqual([plan.state, plan.who, plan.tasks.map((t) => t.state), plan.tasks[2].needs], ["asked", { by: "ops", via: "new-task" }, ["asked", "asked", "asked", "asked"], [1, 2]]);
  assert.equal(done.goalPlan, `api:${plan.id}`);
  assert.equal(planOf(JSON.stringify(plan)).id, plan.id, "it reads back as the host reads it");
});

test("where drive's real starts are on, the preview is the yellow one and names the most the tasks may cost", async () => {
  const projects = GOAL_PROJECTS.map((p) => (p.id === "api" ? { ...p, roadmap: { mode: "drive", nowLimit: 5 } } : p));
  const w = world({ projects, read: roadmapRead({ real: { on: true, by: "ops", at: new Date(TASKS_NOW).toISOString() } }) });
  const out = await action("plan-create").preview(body(), w.ctx);
  assert.equal(out.free, false);
  assert.ok(out.summary.includes("Drive starts tasks 1 and 2 by itself, one at each update of the roadmap, with Fix api issues. No label is added"));
  // Its follow-ups stop where the task's limit, $6.00, is reached: four tasks, $24.00, a run holding $2.00 when it starts.
  assert.match(out.summary.at(-1), /up to \$2\.00 when it starts\. With its follow-ups and reviews one task may cost up to \$6\.00: \$24\.00 for the 4\. A start lost to a crash may cost that again/);
  // A run and three tries of $2.00, with a merge grant's review of $0.30 after each: $9.20 a task.
  assert.equal(goalTaskMostMicros({ capMicros: 2_000_000, review: { maxCostUsd: "0.30" }, follow: { mode: "on", maxTries: 3, capMicros: 2_000_000, maxItemMicros: null } }), 9_200_000);
  assert.equal(goalTaskMostMicros({ capMicros: null, review: null, follow: null }), null, "no limit names no amount");
});

test("refused before anything is kept: no roadmap, no machine that keeps it, a merge grant a GitHub App's issues never pass, a key, more than 8, Valkey", async () => {
  const refused = async (over, b, re) => {
    const w = world(over);
    const out = await action("plan-create").preview(b, w.ctx);
    assert.match(String(out.refusal), re);
    assert.equal(w.kept.length, 0);
    return out;
  };
  await refused({}, goalFlatOf({ project: "web", goal: "G", tasks: [{ title: "T", member: "github:acme/web", needs: [] }] }), /web has no roadmap, so there is no Now or Next to place tasks in\. .* Nothing was made/);
  await refused({}, body({ project: "docs", tasks: [{ title: "T", member: "github:acme/docs", needs: [] }] }), /On docs that automation is off, so no machine can/);
  await refused({ triggers: GOAL_TRIGGERS.filter((t) => t.run.roadmap?.project !== "api") }, body(), /no automation keeps api's roadmap/);
  const grant = GOAL_TRIGGERS.map((t, i) => (i === 1 ? { ...t, run: { ...t.run, mergeGrant: { mode: "shadow", from: ["label"], paths: ["src/**"], maxFiles: 5, maxLines: 200 } } } : t));
  await refused({ triggers: grant, env: { GITHUB_AUTH_SOURCE: "app" } }, body(), /holds a merge grant.*author-not-writer\. Nothing was made\. With a token's account that may write, nothing is refused/);
  assert.equal((await action("plan-create").preview(body(), world({ triggers: grant, env: { GITHUB_AUTH_SOURCE: "pat" } }).ctx)).refusal, undefined, "a token's account may write: nothing is refused");
  await refused({}, { ...body(), text2: "deploy with ghp_" + "a".repeat(36) }, /Task 2's text holds what looks like a key, so nothing was made/);
  const nine = goalFlatOf({ project: "api", goal: "G", tasks: Array.from({ length: 8 }, (_, i) => ({ title: `T${i}`, member: "github:acme/api", needs: [] })) });
  assert.equal(goalBodyOf({ ...nine, title9: "x" }).tasks.length, 8, "a ninth task is no field the form or the card has");
  const out = await refused({ read: { unreadable: "ETIMEDOUT" } }, body(), /Valkey did not answer the read of this roadmap/);
  assert.equal(out.status, 503);
});

test("GitLab and Azure DevOps: what a task needs stands in its text, and the preview says so", async () => {
  const w = world();
  const b = goalFlatOf({ project: "billing", goal: "G", tasks: [{ title: "A", member: "gitlab:acme/billing-ui", needs: [] }, { title: "B", member: "gitlab:acme/billing-ui", needs: [1] }] });
  const out = await action("plan-create").preview(b, { ...w.ctx, a: { ...w.ctx.a, roadmap: { ...w.ctx.a.roadmap, read: async () => roadmapRead({ now: [] }) } } });
  assert.ok(out.summary.some((l) => /For task 2 it stands in the issue's own text, "Needs #12", since GitLab's and Azure DevOps' links are not measured yet/.test(l)), out.summary.join("\n"));
});

test("who: a goal is a person's, at New task or on the fleet chat's card; Close plan and Try this one again are a person's; a kept page asks for neither make", () => {
  assert.deepEqual(["plan-create", "plan-close", "plan-task-again"].map((n) => ACTION_AGENT_POLICIES[n].mode), ["chat-card", "person", "person"]);
  assert.ok(PAGE_UNASKABLE.includes("plan-create") && PAGE_UNASKABLE.includes("plan-task-again"));
  assert.ok(ACTIONS.some((a) => a.name === "plan-create" && a.paid === true && a.mayBeFree === true));
});

test("Close plan moves nothing back and closes it as the person's; a refused task is tried again, and nothing else is", async () => {
  const w = world();
  w.plans.set(GOAL_PLAN_OPEN.id, JSON.stringify(GOAL_PLAN_OPEN));
  const out = await action("plan-close").preview({ project: "api", plan: GOAL_PLAN_OPEN.id }, w.ctx);
  assert.deepEqual(out.barLines, ["api#177 in Now, api#178 in Now, api-docs#94 in Next stay where they are: closing moves nothing back", "No issue is closed, no run is stopped and no label is taken off", "api-docs#94 no longer goes into Now by itself, as it would until 5 Nov: from then on each move is yours", "Audited as plan-close, with your name"]);
  assert.equal((await action("plan-close").apply({ payload: out.payload }, w.ctx)).ok, true);
  const closed = planOf(w.plans.get(GOAL_PLAN_OPEN.id));
  assert.deepEqual([closed.state, closed.closedBy, closed.tasks.map((t) => t.lane)], ["closed", "ops", ["now", "now", "now", "next"]]);
  assert.match((await action("plan-close").preview({ project: "api", plan: GOAL_PLAN_OPEN.id }, w.ctx)).refusal, /closed already/);
  // Try this one again: task 4 was refused, task 2 is not known and is never asked again by itself.
  w.plans.set(GOAL_PLAN_MAKING.id, JSON.stringify({ ...GOAL_PLAN_MAKING, state: "open" }));
  assert.match((await action("plan-task-again").preview({ project: "api", plan: GOAL_PLAN_MAKING.id, task: 2 }, w.ctx)).refusal, /whether it was made is not known; look on the forge/);
  const again = await action("plan-task-again").preview({ project: "api", plan: GOAL_PLAN_MAKING.id, task: 4 }, w.ctx);
  assert.match(again.barLines[0], /Opens task 4, "Document scheduled exports", on acme\/api-docs/);
  assert.equal((await action("plan-task-again").apply({ payload: again.payload }, w.ctx)).ok, true);
  assert.deepEqual(planOf(w.plans.get(GOAL_PLAN_MAKING.id)).tasks.map((t) => t.state), ["made", "unknown", "made", "asked"]);
});

test("the fleet chat's card of a goal: each task's text and what its Confirm does, bound to its very body by its call", async () => {
  const w = world();
  const planned = await planGoal(body(), w.ctx);
  const card = planCardOf(planned);
  assert.equal(card.title, "A plan for api, 4 tasks: A customer can schedule an export, and gets it by mail.");
  assert.deepEqual(card.rows.map(([k]) => k), ["1. Keep an export schedule for each acco", "2. Mail a link when an export is done", "3. Run the exports that are due, every h", "4. Document scheduled exports", "Opens and places", "Links", "Starts", "Audited"]);
  assert.equal(card.rows[2][1], "acme/api, Next, after task 1 and task 2\nEvery hour.");
  // Only `dispatch_plan` binds a card to its body; the same shape from any other tool is a plain proposal.
  const part = (tool) => ({ type: `tool-${tool}`, toolCallId: "call_7", state: "output-available", output: { kind: "proposal", action: "plan-create", body: body(), bound: true, why: "x", card } });
  const shown = (tool) => messageView({ id: "m1", role: "assistant", parts: [part(tool)] }).parts[0].proposal;
  assert.equal(shown("dispatch_plan").bound, true);
  assert.equal(shown("dispatch_trigger_add").bound, undefined);
  assert.match(String(proposalCardHtml(shown("dispatch_plan"), "conv-12345678", "m1:call_7", { call: "call_7" })), /data-asked-by="chat=conv-12345678&amp;card=call_7"/);
  assert.match(String(proposalCardHtml(shown("dispatch_trigger_add"), "conv-12345678", "m1:call_7", { call: "call_7" })), /data-asked-by="chat=conv-12345678"/);
});

test("New task's goal is an operator's on a console that takes changes: no viewer, no agent and no read-only console reads it", async () => {
  for (const role of ["viewer", "agent"]) assert.equal((await newTaskData({ query: "goal=1&project=api", role, triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS })).data.goal, undefined, role);
  assert.equal((await newTaskData({ query: "goal=1&project=api", readOnly: true, triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS })).data.goal, undefined);
  const page = await drawNewTask({ query: "goal=1&project=api", readOnly: true, triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS });
  assert.ok(!page.includes('data-action="plan-create"'), "a read-only console draws no form");
  for (const state of Object.keys(GOAL_DRAW)) assert.equal(typeof (await GOAL_DRAW[state]()), "string", state);
});

/** The goal's form as a tab has it, its script over it. */
async function openGoal(query = "goal=1&project=api&tasks=3") {
  const page = await drawNewTask({ query, triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS, roadmap: roadmapRead() });
  return runConsoleScript(CONSOLE_SCRIPT, page, { url: `/tasks/new?${query}` });
}
const field = (w, name) => w.document.querySelector(`form[data-goal] [name="${name}"]`);
const press = (w, n, op) => w.document.querySelector(`li[data-goal-task="${n}"] [data-goal-op="${op}"]`).dispatchEvent(new Event("click", { bubbles: true }));

test("the form's script: Add a task shows the next row, Up and Down swap two with what each needs, Take out moves the rest up", async () => {
  const w = await openGoal();
  const shown = () => w.document.querySelectorAll("li[data-goal-task]").filter((li) => !li.hidden).length;
  assert.equal(shown(), 3);
  assert.equal(field(w, "title4").disabled, true, "a hidden row is not sent");
  for (const [n, title] of [[1, "One"], [2, "Two"], [3, "Three"]]) field(w, `title${n}`).value = title;
  field(w, "needs3-1").checked = true;
  w.document.querySelector('[data-goal-op="add"]').dispatchEvent(new Event("click", { bubbles: true }));
  assert.equal(shown(), 4);
  assert.equal(field(w, "title4").disabled, false);
  assert.equal(w.document.querySelector("[data-goal-count]").textContent, "4");
  field(w, "title4").value = "Four";
  field(w, "needs4-2").checked = true;
  // Three goes up past Two: it still needs One, now as task 2; Four needs Two, which is task 3 now.
  press(w, 3, "up");
  assert.deepEqual([1, 2, 3, 4].map((n) => field(w, `title${n}`).value), ["One", "Three", "Two", "Four"]);
  assert.equal(field(w, "needs2-1").checked, true);
  assert.deepEqual([field(w, "needs4-2").checked, field(w, "needs4-3").checked], [false, true]);
  // Up again, past One, which it needed: no task needs one after it.
  press(w, 2, "up");
  assert.deepEqual([1, 2].map((n) => field(w, `title${n}`).value), ["Three", "One"]);
  assert.equal(field(w, "needs2-1").checked, false);
  // Take out the first: the rest move up, what Four needs follows Two to task 2, and the last row is hidden and left out again.
  press(w, 1, "out");
  assert.deepEqual([1, 2, 3].map((n) => field(w, `title${n}`).value), ["One", "Two", "Four"]);
  assert.deepEqual([field(w, "needs3-1").checked, field(w, "needs3-2").checked], [false, true]);
  assert.equal(shown(), 3);
  // Now holds 3 of its 5: two go into Now, the rest into Next, as the tags and the lines say.
  assert.deepEqual(w.document.querySelectorAll("[data-goal-lane]").slice(0, 3).map((t) => t.textContent), ["Now", "Now", "Next"]);
  assert.equal(field(w, "title4").disabled, true, "the row taken out is left out of what is sent");
  assert.equal(w.document.querySelector("[data-goal-next]").textContent, "task 3, in this order, after what is there");
});
