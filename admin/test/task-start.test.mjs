import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { ACTIONS, PAGE_UNASKABLE } from "../src/console/actions.mjs";
import { TASK_START_ACTION } from "../src/console/task-start-actions.mjs";
import { triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { estimateReserve } from "../src/read-model.mjs";
import { plannedOf, startKey, startsOf } from "../src/task-start-view.mjs";
import { readTaskTriggers } from "../src/new-task-view.mjs";
import { drawTask, gh } from "./helpers/task-page-goldens.mjs";

// Issue #1724: Start it, on a task that is planned and that nothing started.

const ITEM = gh("api", 160);
const label = (any, run = {}, more = {}) => ({ ...more, on: { type: "label", any }, run: { kind: "github", flow: "fix", provider: "openai", model: "gpt-x", maxTurns: 30, maxCostUsd: "5.00", ...run } });
const TRIGGERS = [label(["pi:fix"]), label(["pi:docs"], { flow: "docs" }), label(["pi:off"], {}, { off: true })];
const PROJECTS = [{ id: "api", name: "API", members: ["github:Acme/API", "github:acme/api-docs"], roadmap: { mode: "suggest", nowLimit: 2 } }, { id: "ops", members: ["azure:shop/web", "azure:shop/api"] }];
const files = (triggers = TRIGGERS) => ({ readFileSync: () => JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers }) });
const read = (triggers) => readTaskTriggers({ path: "/t.json", fs: files(triggers) });
const facts = (over = {}) => ({ facts: { items: [{ ref: "github:Acme/API#160", kind: "issue", blockedBy: ["github:Acme/API#9", "github:Acme/API#8"], ...over }, { ref: "github:Acme/API#9", kind: "issue" }] }, current: { roadmap: { lanes: { now: ["github:Acme/API#1", "github:Acme/API#2"], next: ["github:Acme/API#160"] } } } });
const action = ACTIONS.find((a) => a.name === TASK_START_ACTION);
function ctxOf({ triggers = TRIGGERS, projects = PROJECTS, roadmap = facts(), last = null, out = { outcome: "added" }, down = false, work = { record: null } } = {}) {
  const kept = { asked: [] };
  return { kept, session: { name: "ops", role: "operator" }, fs: files(triggers), reserveInputs: () => ({ overlay: {}, env: {} }), a: {
    rm: { readProjects: () => ({ projects }), estimateReserve }, paths: { projectsFile: "/p.json", triggersPath: "/t.json" }, env: {}, roadmap: { read: async () => roadmap }, work: { ofItem: async () => work },
    newTask: { startOf: async () => (down ? { unreadable: "timeout" } : { ask: last }), ask: async (ask) => { kept.asked.push(ask); return out; } },
  } };
}
const keyOf = (i = 0, triggers = TRIGGERS) => startKey(startsOf(ITEM, { projects: PROJECTS, triggers: read(triggers) }).offers[i].automation);

test("an issue may be started by each automation its label would start, on every repository its reference can mean", () => {
  const got = startsOf(ITEM, { projects: PROJECTS, triggers: read() });
  assert.deepEqual([got.project, got.off, got.offers.map((o) => [o.member, o.automation.index])], ["api", true, [["github:Acme/API", 0], ["github:Acme/API", 1]]]);
  const azure = [label(["pi:fix"], { kind: "azure", repository: "api" }), label(["pi:web"], { kind: "azure", repository: "web" })];
  assert.deepEqual(startsOf("azure:shop#7", { projects: PROJECTS, triggers: read(azure) })?.offers.map((o) => [o.member, o.automation.index]), [["azure:shop/api", 0], ["azure:shop/web", 1]], "a work item belongs to its whole project");
  for (const other of ["github:acme/other#1", "gitlab:acme/api#1", "gitlab:acme/api!1", "local:api#1", ""]) assert.equal(startsOf(other, { projects: PROJECTS, triggers: read() }), null, other);
});

test("what the last read says of it: its lane, what it waits for that is still open, and whether Now is full", () => {
  assert.deepEqual(plannedOf(ITEM, facts(), 2), { known: true, pull: false, lane: "next", waitsOn: ["github:Acme/API#9"], full: { now: 2, limit: 2 } });
  assert.deepEqual(plannedOf(gh("api", 1), facts(), 2), { known: true, pull: false, lane: "now", waitsOn: [] }, "one that is in Now already takes no place");
  assert.equal(plannedOf(ITEM, facts({ kind: "pr" }), 2).pull, true);
  for (const none of [null, { unreadable: "x" }, { none: true }]) assert.equal(plannedOf(ITEM, none).known, false);
});

test("its preview names the automation, the models, the label and the most it may cost, and its Confirm keeps one ask", async () => {
  const ctx = ctxOf();
  const out = await action.preview({ item: ITEM, with: keyOf() }, ctx);
  assert.equal(out.refusal, undefined);
  const said = out.summary.join("\n");
  assert.match(said, /^Start .+ on api#160$/m);
  assert.match(said, /openai\/gpt-x/);
  assert.match(said, /The issue gets the label pi:fix on GitHub, once its run is in line/);
  assert.match(said, /It waits for API#9, still open/);
  assert.match(said, /Now is full, 2 of 2/);
  assert.equal(out.reserve.capMicros, 5_000_000);
  assert.deepEqual(await action.apply(out, ctx), { ok: true });
  const [ask] = ctx.kept.asked;
  assert.deepEqual([ask.mode, ask.ref, ask.member, ask.project, ask.by, ask.automation.labels, ask.options], ["item", ITEM, "github:Acme/API", "api", "ops", ["pi:fix"], {}]);
  assert.equal((await action.preview({ item: ITEM, with: keyOf(1) }, ctxOf())).payload.ask.automation.index, 1, "the one that was picked");
});

test("it is refused where the page is older than the file, the item is a pull request, or somebody was first, and nothing is kept", async () => {
  for (const [why, body, ctx] of [
    [/must name a task/, { item: "x", with: keyOf() }, ctxOf()],
    [/must name the automation/, { item: ITEM, with: "0" }, ctxOf()],
    [/changed since the page was drawn/, { item: ITEM, with: keyOf() }, ctxOf({ triggers: [label(["pi:fix"], { maxCostUsd: "50.00" })] })],
    [/changed since the page was drawn/, { item: ITEM, with: `2.${"a".repeat(64)}` }, ctxOf()],
    [/no issue of a project's repository/, { item: gh("gone", 1), with: keyOf() }, ctxOf()],
    [/projects file could not be read/, { item: ITEM, with: keyOf() }, ctxOf({ projects: null })],
    [/is a pull request/, { item: ITEM, with: keyOf() }, ctxOf({ roadmap: facts({ kind: "pr" }) })],
    [/sam started it a moment ago/, { item: ITEM, with: keyOf() }, ctxOf({ last: { state: "taken", by: "sam" } })],
    [/Valkey did not answer/, { item: ITEM, with: keyOf() }, ctxOf({ down: true })],
    [/Valkey did not answer/, { item: ITEM, with: keyOf() }, ctxOf({ work: { unread: true } })],
    [/a run worked on api#160 already/, { item: ITEM, with: keyOf() }, ctxOf({ last: { state: "started", by: "sam" }, work: { record: { runs: [{ jobId: "gh-1" }] } } })],
    [/a run worked on api#160 already/, { item: ITEM, with: keyOf() }, ctxOf({ work: { record: { runs: [], pr: { number: 9 } } } })],
  ]) assert.match((await action.preview(body, ctx)).refusal ?? "", why);
  const out = await action.preview({ item: ITEM, with: keyOf() }, ctxOf({ last: { state: "refused", by: "sam" } }));
  assert.equal(out.refusal, undefined, "one that ended is no reason");
  for (const [answer, why] of [[{ outcome: "same", id: "x" }, /not started twice/], [{ outcome: "full" }, /was not started/], [{ unreadable: "timeout" }, /may or may not start/]]) assert.match((await action.apply(out, ctxOf({ out: answer }))).invalid, why);
});

test("what may start a task is read for no agent and no chat, nor for one that a run worked on, or whose record is a newer release's", async () => {
  const asked = async (opts) => { const got = []; await drawTask(ITEM, { records: {}, beside: { taskStart: async (item) => { got.push(item); return null; } }, ...opts }); return got.length; };
  assert.equal(await asked({}), 1);
  assert.equal(await asked({ role: "viewer" }), 1);
  assert.equal(await asked({ role: "agent" }), 0);
  assert.equal(await asked({ chat: true }), 0);
  for (const work of [{ record: { runs: [{ jobId: "gh-1", state: "ended" }] } }, { newer: true }, { unread: true }]) {
    assert.equal(await asked({ beside: { taskStart: async () => assert.fail(JSON.stringify(work)), work: { ofItem: async () => work } } }), 0);
  }
});

test("it is a person's alone, and no kept page may ask for it", () => {
  assert.equal(ACTION_AGENT_POLICIES[TASK_START_ACTION].mode, "person");
  assert.ok(PAGE_UNASKABLE.includes(TASK_START_ACTION));
});

test("a task that nothing started says where it stands, and offers Start it to an operator alone", async () => {
  const OFFER = { key: keyOf(), name: "Fix api issues", models: "with models from Strong", labels: ["pi:fix"] };
  const START = { project: "api", known: true, pull: false, lane: "now", waitsOn: [], triggersUnread: false, off: false, offers: [OFFER], last: { ask: null } };
  const page = async (over = {}, opts = {}) => {
    const all = await drawTask(ITEM, { records: {}, beside: { taskStart: async (_item, { offers }) => { const { offers: list, last, off, triggersUnread, ...rest } = { ...START, ...over }; return offers ? { ...rest, offers: list, last, off, triggersUnread } : rest; } }, ...opts });
    return /Before it starts<\/h2>[^]*?<\/section>/.exec(all)?.[0] ?? (assert.doesNotMatch(all, /task-start/), "");
  };
  const one = await page();
  assert.match(one, /It stands in Now, and nothing runs yet/);
  assert.match(one, /Fix api issues<\/b> takes it, with models from Strong\. The issue gets the label <span class="code">pi:fix/);
  assert.match(one, new RegExp(`data-action="task-start"[^]*name="item" value="${ITEM}"[^]*name="with" value="${OFFER.key}"[^]*Start it`));
  const two = await page({ offers: [OFFER, { ...OFFER, key: keyOf(1), name: "Write docs" }] });
  assert.match(two, /<select[^>]*name="with">[^]*Fix api issues[^]*Write docs/);
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) {
    const seen = await page({}, opts);
    assert.match(seen, /nothing runs yet/);
    if (opts.role === "viewer") assert.match(await page({ able: false }, opts), /No automation can start it now\./);
    assert.doesNotMatch(seen, /task-start|pi:fix/);
  }
  assert.match(await page({ offers: [], off: true }), /is switched off/);
  assert.match(await page({ offers: [] }), /No automation takes an issue of this repository/);
  assert.match(await page({ offers: [], triggersUnread: true }), /could not be read/);
  assert.match(await page({ waitsOn: ["github:Acme/API#9"] }), /It waits for <a class="link" href="[^"]*acme%2Fapi%239">API#9/);
  assert.equal(await page({ known: false }), "", "an address nobody knows offers nothing");
  assert.equal(await page({ pull: true }), "");
  const ask = (state, more = {}) => ({ last: { ask: { mode: "item", ref: ITEM, by: "sam", at: new Date(0).toISOString(), state, ...more } } });
  const pending = await page(ask("pending"));
  assert.match(pending, /sam started it at/);
  assert.doesNotMatch(pending, /task-start/, "nobody presses twice");
  for (const [state, more, said] of [["expired", {}, /No machine that holds this project took it/], ["unknown", { why: "not-finished" }, /Look again in a few minutes/], ["refused", { why: "busy" }, /something works on it already/], ["refused", { why: "ran" }, /a run worked on it already/], ["refused", { why: "label-held" }, /a label on it keeps this automation away/], ["refused", { why: "other-first" }, /start another automation first/], ["refused", { why: "not-open" }, /not an open issue/], ["refused", { why: "just-ended", until: 1 }, /can start again from/], ["refused", { why: "unread" }, /did not answer/]]) {
    const got = await page(ask(state, more));
    assert.match(got, said);
    assert.match(got, /data-action="task-start"/, "and it may be pressed again");
  }
});

test("an Azure work item's run is kept under its repository: Start it is refused by it, and its page leads there", async () => {
  const triggers = [label(["pi:fix"], { kind: "azure", repository: "api" })];
  const item = "azure:shop#7", offers = startsOf(item, { projects: PROJECTS, triggers: read(triggers) });
  assert.deepEqual(offers.names, [item, "azure:shop/web#7", "azure:shop/api#7"]);
  const chosen = { item, with: startKey(offers.offers[0].automation) };
  const press = (kept) => { const ctx = ctxOf({ triggers }); ctx.a.work.ofItem = async (name) => kept[name] ?? { none: true }; return action.preview(chosen, ctx); };
  assert.equal((await press({})).refusal, undefined);
  assert.match((await press({ "azure:shop/api#7": { record: { runs: [{ jobId: "az-1", state: "ended" }] } } })).refusal, /a run worked on shop#7 already/);
  assert.equal((await press({ "azure:shop/web#7": { unread: true } })).status, 503);
  const page = await drawTask(item, { records: {}, beside: { taskStart: async () => ({ ran: "azure:shop/api#7" }), doneAsks: { of: async () => null, ready: async () => true } } });
  assert.match(page, /A run worked on it already: <a class="link" href="\/tasks\/azure%3Ashop%2Fapi%237">/);
  assert.doesNotMatch(page, /task-start|Tell me when it is done/);
});

test("a task named in capitals is the same task", async () => {
  const ctx = ctxOf(), asked = [];
  ctx.a.work.ofItem = async (name) => { asked.push(name); return { record: { runs: [{ jobId: "gh-1", state: "ended" }] } }; };
  assert.match((await action.preview({ item: "github:Acme/API#160", with: keyOf() }, ctx)).refusal, /a run worked on api#160 already/);
  assert.deepEqual(asked, [ITEM]);
});

test("with several automations the choice and Start it are one row of their own, before what else the page has to press", async () => {
  const offer = (n) => ({ key: `${n}.${"a".repeat(64)}`, name: `Fix ${n}`, models: "with models from Strong", labels: ["pi:fix"] });
  const page = await drawTask(ITEM, { records: {}, beside: { taskStart: async () => ({ project: "api", known: true, pull: false, lane: "now", waitsOn: [], triggersUnread: false, off: false, able: true, offers: [offer(0), offer(1)], last: { ask: null } }) } });
  assert.match(page, /<\/p><form class="act" data-action="task-start"[^]*<select id="wkc-start-with"[^]*Start it<\/button><\/form><div class="tk__acts">/);
});
