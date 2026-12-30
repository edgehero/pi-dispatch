import assert from "node:assert/strict";
import { test } from "node:test";
import { taskDigest } from "@edgehero/pi-dispatch/new-task";
import { triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { TaskRefused, goalsForNew, makeNewTaskService, planNewTask, projectsRead, readTaskTriggers, taskPlaces } from "../src/new-task-view.mjs";
import { NEW_TASK_ACTIONS } from "../src/console/new-task-actions.mjs";
import { NEW_TASK_MANY, NEW_TASK_MERGES } from "./helpers/new-task-goldens.mjs";

// New task as the console plans it (issue #1358, DES-NEW-TASK): one planner for the page, the preview and the confirm. What
// is tried here is each way a body can name a place, an automation or an option the person did not choose.

const PATH = "/etc/pi/triggers.json";
const fileOf = (triggers) => ({ readFileSync: () => JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers }) });
const read = (triggers) => readTaskTriggers({ path: PATH, fs: fileOf(triggers) });
const PROJECTS = [{ id: "web", members: ["github:acme/web", "/srv/web"] }, { id: "billing", members: ["github:acme/billing", "gitlab:acme/billing-ui"] }, { id: "ops", members: ["/srv/site"] }];
const triggers = read(NEW_TASK_MANY);
const placesFor = (query, over = {}) => taskPlaces({ projects: PROJECTS, triggers, query, reserveOf: () => ({ capMicros: 2_000_000, dollarsMicros: 2_000_000 }), ...over });
const at = placesFor({ project: "web" });
const body = (over = {}) => ({ project: "web", repository: "github:acme/web", automation: at.automation.index, digest: at.automation.digest, title: "Show it is busy", start: true, ...over });
const plan = (over, deps = {}) => planNewTask(body(over), { projects: PROJECTS, triggers, ...deps });
const refused = (over, re, deps) => assert.throws(() => plan(over, deps), (e) => {
  assert.ok(e instanceof TaskRefused, e.stack);
  assert.match(e.message, re);
  assert.match(e.message, /nothing was made$/i);
  return true;
});

test("a project's places: its repositories on a forge alone, the automations of the chosen one, and why one is left out", () => {
  assert.deepEqual(at.projects.map((p) => [p.id, p.repositories.map((r) => r.member)]), [["web", ["github:acme/web"]], ["billing", ["github:acme/billing", "gitlab:acme/billing-ui"]], ["ops", []]]);
  assert.deepEqual([at.project.id, at.repository.member], ["web", "github:acme/web"]);
  assert.deepEqual(at.automations.map((a) => [a.index, a.flow, a.not]), [[1, "frontend-fix", null], [3, "fix", null], [4, null, "command"], [5, "fix", "replicas"]]);
  assert.equal(at.automation.index, 1, "the first one it offers");
  assert.deepEqual([at.limitMicros, at.holdMicros], [2_000_000, 2_000_000]);
  const gl = placesFor({ project: "billing", repository: "gitlab:acme/billing-ui" });
  assert.deepEqual(gl.automations.map((a) => a.index), [6], "GitLab's own, and no other forge's");
  // What the address names and the deployment does not have is never answered with another: the person picks again.
  assert.deepEqual([placesFor({ project: "nope" }).project, placesFor({ project: "nope" }).repository], [null, null]);
  const other = placesFor({ project: "web", repository: "github:acme/billing" });
  assert.deepEqual([other.project.id, other.repository, other.automation], ["web", null, null]);
  assert.equal(placesFor({ project: "web", automation: 4 }).automation.index, 1, "one that is left out is not chosen by an address");
  // From an automation's own page nothing says where: it opens where that one starts something, and picks no other in its place.
  const alone = placesFor({ automation: 6 });
  assert.deepEqual([alone.project.id, alone.repository.member, alone.automation.index], ["billing", "gitlab:acme/billing-ui", 6]);
  const nowhere = placesFor({ automation: 4 });
  assert.deepEqual([nowhere.automation, nowhere.unplaced, nowhere.named], [null, true, true], "and its page says that this one takes none");
  assert.deepEqual([placesFor({ project: "web", placed: false }).unplaced, placesFor({ project: "web", placed: false }).named], [true, undefined], "pi's draft that fits none named none");
  const ops = placesFor({ project: "ops" });
  assert.deepEqual([ops.project.id, ops.repository, ops.automation], ["ops", null, null]);
  assert.equal(placesFor({}, { projects: null }).projects, null);
});

test("the plan is what the person chose: the project, the repository and the automation by its place and its digest", () => {
  const p = plan({ title: "  Show it is busy ", body: "@mona closes #4", doneWhen: "a spinner\n\na test" });
  assert.deepEqual(p.ask, { project: "web", member: "github:acme/web", title: "Show it is busy", body: "@mona closes #4\n\n## Done when\n\n- a spinner\n- a test", mode: "start", automation: { index: 1, digest: at.automation.digest, flow: "frontend-fix", labels: ["pi:frontend"] }, options: {} });
  assert.equal(p.entry.run.model, "claude-sonnet-5-5");
  refused({ project: "nope" }, /^pick one of the projects/);
  refused({ project: undefined }, /^pick one of the projects/);
  refused({ project: "__proto__" }, /^pick one of the projects/);
  refused({ project: "ops", repository: "/srv/site" }, /no repository on a forge/);
  refused({ repository: "github:acme/billing" }, /say which one this task is for \(acme\/web\)/);
  refused({ project: "billing", repository: undefined }, /has several repositories/);
  refused({ title: " " }, /title/);
  refused({}, /projects file could not be read/, { projects: null });
});

test("no automation the person did not choose starts: none named, another's digest, one edited or removed since, one that is left out", () => {
  for (const automation of [undefined, 0, 2, 6, 99, "1", -1]) refused({ automation }, /no automation of acme\/web stands there/);
  refused({ digest: undefined }, /no automation of acme\/web stands there/);
  refused({ digest: "0".repeat(64) }, /changed since the page was drawn/);
  refused({ automation: 3 }, /changed since the page was drawn/);
  const edited = read(NEW_TASK_MANY.map((t, i) => (i === 1 ? { ...t, run: { ...t.run, maxCostUsd: "20.00" } } : t)));
  refused({}, /changed since the page was drawn/, { triggers: edited });
  const removed = read(NEW_TASK_MANY.filter((_, i) => i !== 1));
  refused({}, /stands there|changed since/, { triggers: removed });
  for (const i of [4, 5]) refused({ automation: i, digest: at.automations.find((a) => a.index === i).digest }, /does not start this automation \((?:command|replicas)\)/);
  refused({}, /triggers file could not be read/, { triggers: { unread: true } });
});

test("only open the issue: by its own button or with Let pi start taken off, and then no automation is read at all", () => {
  for (const over of [{ only: "open" }, { start: undefined }, { start: false }, { start: "true" }, { only: "open", automation: 99, digest: "x" }]) {
    const p = plan(over, { triggers: { unread: true } });
    assert.deepEqual([p.ask.mode, p.ask.automation, p.ask.options, p.entry], ["open", undefined, undefined, undefined], JSON.stringify(over));
  }
  refused({ only: "start" }, /^only must be open/);
});

test("the options are this one task's: the model in one box, split at its first slash, and each refused by the loader's own rules", () => {
  assert.deepEqual(plan({ model: "openrouter/meta/llama-4", maxTurns: 20, flow: "ui-fix" }).options, { flow: "ui-fix", provider: "openrouter", model: "meta/llama-4", maxTurns: 20 });
  assert.deepEqual(plan({ model: "claude-haiku-4-5" }).options, { provider: "anthropic", model: "claude-haiku-4-5" }, "with no slash, the automation's own provider");
  assert.deepEqual(plan({ model: "anthropic/claude-sonnet-5-5", maxTurns: 60, flow: "frontend-fix", image: "pi-job:5.6.1" }).options, {}, "what the automation already says is no option of its own");
  for (const model of ["/x", "x/", "a b/c", "Kimi"]) refused({ model }, /model/);
  for (const maxTurns of [0, -1, 1.5, 1001, "many"]) refused({ maxTurns }, /^Turns at most must be a whole number/);
  for (const flow of ["Fix", "../x", "a b"]) refused({ flow }, /skill/);
  for (const image of ["evil", "pi-job:latest", "x;rm -rf"]) refused({ image }, /image/);
  const p = plan({ maxTurns: 20 });
  assert.deepEqual([p.entry.run.maxTurns, p.entry.run.flow], [20, "frontend-fix"], "the reserve is read of the run as it will be");
  assert.equal(p.automation.entry.run.maxTurns, 60, "and the file's own automation is as it was");
  // Issue #1456: whether its own turns let this one task do more than its automation, for the page to say.
  assert.deepEqual([plan({ maxTurns: 20 }).widens, plan({ maxTurns: 90 }).widens, plan({}).widens], [null, "a higher cap lets jobs spend more", null]);
  assert.match(plan({ maxTurns: "none" }).widens, /^with no turn limit a job goes on until it is done/);
});

test("two tabs with the same words are one task, and another word, repository or start is another", () => {
  const same = taskDigest(plan({}).ask);
  assert.equal(taskDigest(plan({ maxTurns: 20 }).ask), same, "the same issue, whatever its run");
  for (const over of [{ title: "Other" }, { body: "x" }, { doneWhen: "y" }]) assert.notEqual(taskDigest(plan(over).ask), same, JSON.stringify(over));
});

test("no projects file is no project, and one that cannot be read or does not load is not known", () => {
  assert.deepEqual([projectsRead({ unset: true }), projectsRead({ missing: true }), projectsRead({ projects: PROJECTS })], [[], [], PROJECTS]);
  for (const read of [{ unreadable: "EACCES" }, { invalid: "x" }, undefined, null]) assert.equal(projectsRead(read), null);
});

test("a triggers file that does not read or does not load is unread, never an empty one", () => {
  assert.equal(readTaskTriggers({ path: PATH, fs: { readFileSync: () => { throw Object.assign(new Error("x"), { code: "EACCES" }); } } }).unread, true);
  assert.equal(readTaskTriggers({ path: PATH, fs: { readFileSync: () => "{" } }).unread, true);
  assert.deepEqual(taskPlaces({ projects: PROJECTS, triggers: { unread: true }, query: {}, reserveOf: () => null }).triggersUnread, true);
});

test("the service says what Valkey did not answer, never that a task is not there", async () => {
  const down = new Proxy({}, { get: () => async () => { throw Object.assign(new Error("x"), { code: "ETIMEDOUT" }); } });
  const svc = makeNewTaskService({ redis: down });
  assert.deepEqual(await svc.read("0123456789abcdef"), { unreadable: "ETIMEDOUT" });
  assert.deepEqual(await svc.sameAs(plan({}).ask), { unreadable: "ETIMEDOUT" });
  assert.deepEqual(await svc.ask({ ...plan({}).ask, by: "ops" }), { unreadable: "ETIMEDOUT" });
});

test("the plan carries who may merge as the automation allows it: a grant in merge mode, the run itself, and neither in shadow mode", () => {
  const merges = read(NEW_TASK_MERGES);
  const of = placesFor({ project: "web" }, { triggers: merges }).automations;
  assert.deepEqual(of.map((a) => a.merge), ["gate", "job", null]);
  for (const a of of) assert.equal(plan({ automation: a.index, digest: a.digest }, { triggers: merges }).ask.automation.merge, a.merge ?? undefined);
});

test("a title on Azure DevOps holds 255 characters, counted as that forge does, and 256 anywhere else", () => {
  const projects = [{ id: "ops", members: ["azure:Platform and operations/runbooks"] }];
  const azure = (title) => planNewTask({ project: "ops", title, only: "open" }, { projects, triggers });
  assert.equal(azure("x".repeat(255)).ask.title.length, 255);
  for (const title of ["x".repeat(256), "\u{1F600}".repeat(128)]) assert.throws(() => azure(title), /1 to 255 characters on Azure DevOps; nothing was made/);
  assert.equal(plan({ title: "x".repeat(256) }).ask.title.length, 256);
  refused({ title: "x".repeat(257) }, /1 to 256 characters;/);
});

test("the console asks Valkey for the time: an ask's age is never judged by this host's clock", async () => {
  const asked = [];
  const redis = new Proxy({}, { get: (_, name) => async () => { asked.push(name); throw Object.assign(new Error("x"), { code: "ETIMEDOUT" }); } });
  await makeNewTaskService({ redis }).ask({ ...plan({}).ask, by: "ops" });
  assert.equal(asked[0], "time");
});

test("issue #1456: where the automation has No limit, Limit says so with what is left to stop the run", async () => {
  const { limitHtml, limitOf } = await import("../src/console/panels/new-task.mjs");
  const lifted = placesFor({ project: "web" }, { reserveOf: () => ({ capMicros: 10_000_000, dollarsMicros: 10_000_000, noLimit: true }) });
  assert.equal(lifted.capLifted, true, "the reserve's word for an automation that lifted its own cap");
  assert.equal(at.capLifted, undefined);
  const view = (newTask, automation) => ({ data: { newTask, snapshot: { dollars: { rows: [] } } }, automation });
  const text = (a, newTask) => String(limitHtml(limitOf(a, view(newTask)))).replace(/<[^>]+>/g, "");
  const run = { ...at.automation, run: { ...at.automation.run, maxTurns: 40 } };
  assert.equal(text(run, lifted), "No limit of its own, and what is left: this deployment's cap for one run, $10.00 (PI_MAX_COST_USD), which applies wherever it is set; a plan's window; the idle limit; Stop");
  assert.equal(text({ ...run, run: { ...run.run, maxTurns: "none" } }, at), "No limit on turns, and what is left: its own $2.00 a run; a plan's window; the idle limit; Stop");
  assert.equal(text({ ...run, run: { ...run.run, maxTurns: "none" } }, lifted), "No limit of its own and on turns, and what is left: this deployment's cap for one run, $10.00 (PI_MAX_COST_USD), which applies wherever it is set; a plan's window; the idle limit; Stop");
  assert.equal(text(run, { ...lifted, limitMicros: null }), "No limit of its own, and what is left: no cap for one run, since this deployment sets none (PI_MAX_COST_USD); a plan's window; the idle limit; Stop");
  assert.equal(text(run, at), "$2.00 a run", "an automation that keeps its limits says its cap");
});

// Issue #1674: the goal a new task is for.
const goalRow = (id, over = {}) => ({ id, name: `Goal ${id}`, state: "work", projects: [], named: [], parts: [], ...over });
const forWeb = (goals, labels = []) => goalsForNew(goals, { project: { id: "web", members: ["github:acme/web"], progress: { parts: [{ id: "exports", name: "Exports", label: "area:exports" }] } }, labels });

test("the goal that fits is the one whose label goes on, then a part's label, then the only one that names the project; two that fit are for a person", () => {
  const [label, part, named, other] = [goalRow("a", { label: "PI:Frontend" }), goalRow("b", { parts: [{ project: "web", part: "exports" }] }), goalRow("c", { named: ["web"], projects: ["web"] }), goalRow("d")];
  assert.equal(forWeb([part, named, label, other], ["pi:frontend", "area:exports"]).fit, "a");
  assert.equal(forWeb([part, named, other], ["area:exports"]).fit, "b");
  assert.equal(forWeb([part, named, other], ["pi:frontend"]).fit, "c");
  assert.equal(forWeb([part, other], ["pi:frontend"]).fit, null);
  assert.equal(forWeb([named, goalRow("e", { named: ["web"] })]).fit, null, "two name the project");
  assert.equal(forWeb([label, goalRow("e", { label: "pi:frontend" }), named], ["pi:frontend"]).fit, null, "two have the label, and the weaker rule is not asked");
  assert.deepEqual(forWeb([other, named, goalRow("f", { state: "completed", named: ["web"] }), goalRow("h", { state: "proven", named: ["web"] }), goalRow("g", { ended: { at: 1 } })]).goals.map((g) => g.id), ["c", "d"], "the project's own first, and none that is over");
  assert.deepEqual(forWeb(null), { fit: null, goals: [] });
});

test("the goal goes with the ask as it was picked, and the preview names it, or says that it is gone or could not be read", async () => {
  const [goal, open] = ["g000000000001", { only: "open", start: undefined }];
  assert.equal(plan({ ...open, goal }).ask.goal, goal);
  assert.equal(plan({ ...open, goal: "none" }).ask.goal, null);
  for (const none of [undefined, null, ""]) assert.equal("goal" in plan({ ...open, goal: none }).ask, false);
  refused({ ...open, goal: "launch" }, /goal must be the id of a goal/);
  const record = { id: goal, name: "Billing <b>launch</b>" };
  const preview = (over, goals = new Map([[goal, record]])) => NEW_TASK_ACTIONS[0].preview(body({ ...open, ...over }), {
    fs: fileOf(NEW_TASK_MANY), reserveInputs: () => ({}),
    a: { rm: { readProjects: () => ({ projects: PROJECTS }) }, paths: { triggersPath: PATH }, env: {}, newTask: { sameAs: async () => ({}) }, goals: { over: async (fn) => (goals === null ? { unreadable: "timeout" } : fn({ goals })) } },
  });
  const said = await preview({ goal });
  assert.equal(said.payload.ask.goal, goal);
  assert.ok(said.summary.some((l) => l.startsWith("It belongs to the goal Billing")), said.summary.join("\n"));
  assert.doesNotMatch(said.barLines.map(String).join(""), /<b>launch/);
  assert.ok((await preview({ goal: "none" })).summary.includes("It needs no goal"));
  assert.equal((await preview({})).summary.some((l) => /goal/.test(l)), false);
  assert.match((await preview({ goal }, new Map())).refusal, /not there any more/);
  assert.match((await preview({ goal }, new Map([[goal, { ...record, ended: { at: 1, by: "sam", role: "person" } }]]))).refusal, /not there any more/);
  assert.deepEqual([(await preview({ goal }, null)).status, (await preview({ goal }, null)).state], [503, "valkey"]);
});
