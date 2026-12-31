/**
 * Who pays for a model, and what starts at all (issue #1844): seven states in which a page said another thing than the worker does. Each is drawn, and beside it stands the worker's own answer over the same facts
 * (`makeLoginSource` with `makeFindLogins`), so either side that changes alone fails. Every login here is made up.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeFindLogins } from "../../worker/src/triggers-file.mjs";
import { makeLoginSource } from "../../worker/src/login-source.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { automationModels } from "../src/console/panels/automation-calm.mjs";
import { automationLoginPart } from "../src/console/panels/automation-login.mjs";
import { noneRuns, runsRefused } from "../src/console/panels/models.mjs";
import { payersOfWork } from "../src/login-reach.mjs";
import { modelsForAgent } from "../src/models-view.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { creditFixture, loginsFixture } from "./helpers/logins-fixture.mjs";
import { drawLogins } from "./helpers/logins-goldens.mjs";
import { OPUS, SOL, SONNET, drawPools, tried } from "./helpers/pools-goldens.mjs";
import { projectSettingsPage } from "./helpers/project-settings-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.UTC(2026, 6, 18, 15, 50);
const said = (doc, id) => cardText(new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(String(doc))?.[1] ?? "").replace(/&#39;/g, "'");
const words = (html) => String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#39;", "'").replace(/ ([.,;:])/g, "$1");

/** What the worker of `host` does with a new job of `run` in `project`: "plan" or "key" for `provider`, "refused" or "waits". `file` is its triggers file, null for a machine without one. */
async function worker({ run = {}, project = null, projects = [], host = "mini1", hosts, provider = "anthropic", file = { version: 1, triggers: [] } }) {
  const triggersPath = join(tempDir("who-pays-"), "triggers.json");
  if (file !== null) writeFileSync(triggersPath, JSON.stringify(file));
  const { groups } = makeFindLogins({ triggersPath }), own = hosts?.[host]?.bound ?? {};
  const loginsOf = makeLoginSource({
    redis: { get: async () => null }, host, projects: () => projects, now: () => NOW,
    findLogins: Object.assign(() => ({ logins: run.logins, onlyLogins: run.onlyLogins }), { groups }),
    defaults: async () => Object.fromEntries(Object.entries(own).map(([name, at]) => [name, at.id])),
  });
  const got = await loginsOf({ id: "gh-1", timestamp: NOW, data: {} }, { project });
  return got.wait ? "waits" : got.refused ? "refused" : typeof got.logins?.[provider] === "string" ? "plan" : "key";
}

const label = (flow, run) => ({ on: { type: "label", any: [flow] }, name: flow, run: { kind: "github", flow, ...run } });
const one = (flow, ref, more = {}) => label(flow, { provider: ref.slice(0, ref.indexOf("/")), model: ref.slice(ref.indexOf("/") + 1), models: [ref], ...more });
const AT = { anthropic: { id: "claude-work", ownerHost: "mini1" } }, LOGIN = { "claude-work": { provider: "anthropic", ownerHost: "mini1" } };
const NOBODYS = { mini1: { bound: {}, logins: LOGIN }, mini2: { bound: {}, logins: {} } }, ON_MINI1 = { mini1: { bound: AT, logins: LOGIN }, mini2: { bound: {}, logins: {} } };
/** The one Claude login, on mini1: `active` is that a machine has it as its default. */
const claude = (active) => { const { status } = loginsFixture(NOW); return [{ ...status.connections[0], id: "claude-work", active }]; };

/** What runs each model, by a person and by an agent token: the words before the agent's name in the row of all that pi alone runs. */
async function payerRow({ entries, hosts, ...more }) {
  const over = { entries, pools: {}, drawn: [], roles: {}, connections: claude(Object.keys(hosts.mini1.bound).length > 0), hosts, ...more }, state = tried(over);
  const row = async (role) => /(?:Every model|Everything else) (.*?) pi /.exec(said(await drawPools("models", { ...state, entries, role }), "p-wpls-agents"))?.[1] ?? null;
  const person = await row("operator");
  assert.equal(await row("agent"), person, "a person and an agent token read the same payer");
  assert.equal(await row("viewer"), person);
  return person;
}
/** The one line of an automation with one model, on its own page. */
const modelLine = ({ entry, hosts, role = "operator", ...more }) => {
  const snapshot = { subscriptionAuth: { state: "ready", partial: false, connections: claude(Object.keys(hosts.mini1.bound).length > 0), hosts }, projects: { projects: [] }, triggers: { triggers: [] }, ...more };
  return words(automationModels({ role, now: NOW, query: { index: 0 }, data: { snapshot: role === "agent" ? agentReadProjection(snapshot) : snapshot, triggerDetail: { trigger: { index: 0, type: "label", forge: "github", ...entry.run, kind: undefined }, history: [] } } }));
};

test("a login that is nobody's default pays for nothing that did not choose it: the key does", async () => {
  const entry = one("docs", SONNET);
  assert.equal(await worker({ run: entry.run, hosts: NOBODYS }), "key");
  assert.equal(await payerRow({ entries: [entry], hosts: NOBODYS }), "Anthropic API");
  for (const role of ["operator", "agent"]) assert.match(modelLine({ entry, hosts: NOBODYS, role }), /claude-sonnet-5-5 on Anthropic API/, role);
  // One that chose it runs on it.
  const chose = one("docs", SONNET, { logins: { anthropic: "claude-work" } });
  assert.equal(await worker({ run: chose.run, hosts: NOBODYS }), "plan");
  assert.equal(await payerRow({ entries: [chose], hosts: NOBODYS }), "Claude"); assert.match(modelLine({ entry: chose, hosts: NOBODYS }), /claude-sonnet-5-5 on Claude\b/);
});

test("a login of one machine pays for nothing that is fixed to another", async () => {
  const entry = one("docs", SONNET, { worker: "mini2" });
  assert.equal(await worker({ run: entry.run, host: "mini2", hosts: ON_MINI1 }), "key");
  assert.equal(await payerRow({ entries: [entry], hosts: ON_MINI1 }), "Anthropic API");
  for (const role of ["operator", "agent"]) assert.match(modelLine({ entry, hosts: ON_MINI1, role }), /claude-sonnet-5-5 on Anthropic API/, role);
  const free = one("docs", SONNET, { worker: "mini1" });
  assert.equal(await worker({ run: free.run, hosts: ON_MINI1 }), "plan");
  assert.equal(await payerRow({ entries: [free], hosts: ON_MINI1 }), "Claude");
});

test("where one automation is on the plan and another on the key, both are named, whichever stands first", async () => {
  const pool = (flow, more) => label(flow, { modelSelection: { strategy: "random", candidates: [SONNET, OPUS] }, models: [SONNET, OPUS], ...more });
  const [key, plan] = [pool("one", { worker: "mini2" }), one("two", SONNET)];
  assert.deepEqual([await worker({ run: key.run, host: "mini2", hosts: ON_MINI1 }), await worker({ run: plan.run, hosts: ON_MINI1 })], ["key", "plan"]);
  for (const entries of [[key, plan], [plan, key], [pool("one", {}), one("two", SONNET, { worker: "mini2" })]]) assert.equal(await payerRow({ entries, hosts: ON_MINI1 }), "Claude and Anthropic API");
  // One that is off pays for nothing while another is on.
  assert.equal(await payerRow({ entries: [{ ...key, off: true }, plan], hosts: ON_MINI1 }), "Claude");
  // One automation can have both too: one project of it chose the login and another none, or a second machine that takes it signs in with its key.
  const projects = [{ id: "web", members: ["github:acme/web"], logins: { anthropic: "claude-work" } }], entry = one("docs", SONNET);
  assert.deepEqual([await worker({ run: entry.run, project: "web", projects, hosts: NOBODYS }), await worker({ run: entry.run, projects, hosts: NOBODYS })], ["plan", "key"]);
  const status = { state: "ready", partial: false, connections: claude(false), hosts: NOBODYS }, asked = { status, on: entry.on, run: entry.run, projects };
  assert.deepEqual(payersOfWork(asked, "anthropic"), ["plan", "key"]);
  const machines = (credProviders) => payersOfWork({ ...asked, status: { ...status, connections: claude(true), hosts: ON_MINI1 }, projects: [], hosts: [{ name: "mini1", credProviders: [] }, { name: "mini2", credProviders }] }, "anthropic");
  assert.deepEqual([await worker({ run: entry.run, host: "mini1", hosts: ON_MINI1 }), await worker({ run: entry.run, host: "mini2", hosts: ON_MINI1 })], ["plan", "key"]);
  assert.deepEqual([machines(["anthropic"]), machines(["openai"]), machines(null)], [["plan", "key"], ["plan"], ["plan"]], "only where that machine says that it holds the key");
});

test("a plan that has no API key at all is never said to be paid by one", async () => {
  const status = { state: "ready", partial: false, connections: claude(true), hosts: ON_MINI1 }, entry = one("docs", "google-ai-ultra/gemini-4-neon", { worker: "mini2" });
  assert.deepEqual(payersOfWork({ status, on: entry.on, run: entry.run, projects: [] }, "google-ai-ultra"), ["plan"]);
});

test("where nobody can say who pays, the page names the provider alone", async () => {
  const entry = one("docs", SONNET), status = { state: "ready", partial: false, connections: claude(false), hosts: NOBODYS }, ask = (more) => payersOfWork({ status, on: entry.on, run: entry.run, projects: [], ...more }, "anthropic");
  assert.deepEqual([ask({ status: null }), ask({ projects: null }), ask({ status: { ...status, state: "unavailable" } })], [null, null, null]);
  assert.equal(ask({ status: { ...status, partial: true } }), null, "a machine nobody could read may have a default of its own");
  assert.deepEqual(ask({ projects: null, status: { ...status, connections: [] } }), ["key"], "with no login of it anywhere, no project can have chosen one");
  assert.equal(await payerRow({ entries: [entry], hosts: ON_MINI1, change: (view) => { view.payers = { ...view.payers, anthropic: null }; } }), "Anthropic");
  assert.deepEqual(modelsForAgent({ payers: { anthropic: ["key", "plan", "mine"], openrouter: ["key"], openai: null } }).payers, { anthropic: ["plan", "key"], openai: null });
});

test("a pool whose limits leave no login for one of its providers starts nothing, whichever model it would draw", async () => {
  const entry = label("fix", { modelSelection: { strategy: "random", candidates: [SONNET, SOL] }, models: [SONNET, SOL], logins: { anthropic: "claude-other" }, onlyLogins: { anthropic: true } });
  const projectRows = [{ id: "web", members: ["github:acme/web"], logins: { anthropic: "claude-work" }, onlyLogins: { anthropic: true } }], cron = { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, name: "fix", run: { ...entry.run, repository: "acme/web", task: "do it" } };
  assert.equal(await worker({ run: cron.run, project: "web", projects: projectRows, hosts: ON_MINI1 }), "refused");
  const view = tried({ entries: [cron], pools: {}, drawn: [], roles: {}, connections: claude(true), hosts: ON_MINI1, projectRows }).view, [pool] = view.randomPools;
  assert.deepEqual(pool.candidates.map((c) => [c.ref, c.shareNow, c.stoppedCode, c.stoppedBy]), [[SONNET, 0, "login-not-allowed", "No login may pay for it"], [SOL, 0, "login-not-allowed", "Its jobs are refused: no Claude login may pay"]]);
  assert.equal(noneRuns(pool.candidates), "so its runs are refused");
  assert.equal(noneRuns(modelsForAgent(view).randomPools[0].candidates), "so its runs are refused", "an agent token reads the same");
  assert.match(cardText(String(await drawPools("models-all", { view, entries: [cron] }))), /fix Every model is left out now, so its runs are refused\./);
  // Beside a model whose agent takes no jobs too, and never where one of them can still be drawn.
  const [refused, shut, open] = [{ refused: true }, { agentShut: true }, { shareNow: 100 }];
  assert.deepEqual([[refused, shut], [shut, shut], [refused, open], [open], []].map(runsRefused), [true, false, false, false, false]); assert.equal(noneRuns([refused, shut]), "so its runs are refused");
  // Of every repository it still starts for the projects that leave a login, and there the worker does start it.
  const free = tried({ entries: [entry], pools: {}, drawn: [], roles: {}, connections: claude(true), hosts: ON_MINI1, projectRows }).view.randomPools[0];
  assert.notEqual(await worker({ run: entry.run, projects: projectRows, hosts: ON_MINI1 }), "refused"); assert.equal(free.candidates.some((c) => c.refused === true), false);
});

test("with no triggers file at all, a project's group is not known: its jobs wait, and no page calls them refused", async () => {
  const row = { id: "billing", members: ["github:acme/billing"], onlyLogins: { anthropic: "some" } }, file = { version: 28, triggers: [], loginGroups: {} };
  assert.equal(await worker({ project: "billing", projects: [row], hosts: ON_MINI1, file: null }), "waits");
  assert.equal(await worker({ project: "billing", projects: [row], hosts: ON_MINI1, file }), "refused", "with a file that has no such group they are");
  const settings = async (triggers) => words(await projectSettingsPage({ page: "project-money", logins: true, snapshotMore: { triggers, projects: { projects: [row] } } }));
  const page = async (triggers) => words(await drawLogins({ work: (s) => { s.triggers = triggers; s.projects.projects = [row]; } }));
  for (const none of [{ missing: true }, { unset: true }]) {
    assert.match(await settings(none), /There is no triggers file, so nobody can say which logins are in group some: its jobs wait\./);
    assert.match(await page(none), /There is no triggers file, so nobody can say which logins are in this group\. Its jobs wait\./);
    for (const html of [await settings(none), await page(none)]) assert.doesNotMatch(html, /There is no group|jobs are refused before/);
  }
  assert.match(await settings({ triggers: [] }), /There is no group some for it: its jobs are refused\./);
});

test("a group of another provider that could not be read puts no doubt on the credit of the one it calls", async () => {
  const { status } = loginsFixture(NOW, (s, { row }) => { row("claude-team").credit = creditFixture(NOW, { usedBy: "every" }); });
  const project = { id: "web", members: ["github:acme/web"], repositories: ["acme/web"], onlyLogins: { openai: "some" } };
  const credit = (run, held = project) => {
    const view = { role: "operator", now: NOW, query: { index: 0 }, data: { snapshot: { subscriptionAuth: status, projects: { projects: [held] }, triggers: { triggers: [], loginGroupsUnread: true } }, triggerEditor: { defaults: { provider: "anthropic", model: "claude-sonnet-5-5", models: null }, capUsd: "8.00" } } };
    const part = automationLoginPart(view, { index: 0, type: "label", forge: "github", maxCostUsd: "2.00", ...run }, { index: 0, pageDigest: "0".repeat(64), slot: "s" });
    return words(part?.credit?.body ?? "");
  };
  const onClaude = { provider: "anthropic", model: "claude-sonnet-5-5", models: [SONNET] }, unknown = /Which credit it can use is not known: the logins of its group could not be read\./;
  assert.doesNotMatch(credit(onClaude), unknown); assert.match(credit(onClaude), /claude-team/);
  // Where a job of it may call that provider, or the group is of its own, it still is.
  assert.match(credit({ ...onClaude, models: [SONNET, SOL], fallbackModels: [SOL] }), unknown);
  assert.match(credit(onClaude, { ...project, onlyLogins: { anthropic: "some" } }), unknown);
});
