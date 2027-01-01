// Issue #1778 (the WorkModelAgent card): what runs each model as Models says it, the choice as its form sends it, and that no form of a pool drops a split between two agents.
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { createModelAgentActions } from "../src/model-agent-plans.mjs";
import { modelAgentsDigest, scaledSplit } from "../src/model-agent-reach.mjs";
import { createModelPoolActions } from "../src/model-pool-plans.mjs";
import { createTriggerEnvironmentActions } from "../src/trigger-environment-plans.mjs";
import { noneRuns } from "../src/console/panels/models.mjs";
import { familyOf } from "../src/console/run-states.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { agentTrial } from "./helpers/agent-trial.mjs";
import { AGENT_ENTRIES, CHOSEN, GEMINI, POOLS_DRAW, POOLS_ENTRIES, QWEN, SOL, SONNET, SPLIT, drawPoolAutomation, drawPools, jobsOn, poolsView, tried } from "./helpers/pools-goldens.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.parse("2026-12-30T08:00:00Z"), person = { surface: "console", role: "operator" };
const panel = (doc, id) => new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(String(doc))?.[1] ?? "";
const said = (doc, id) => cardText(panel(doc, id));
/** The one body the page's script sends for the form `find` gives, after `change`. */
async function sent(page, find, change = () => {}) {
  const w = runConsoleScript(CONSOLE_SCRIPT, String(await page)), form = find(w.document);
  change(form, { type: (field, value) => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); }, pick: (field) => { for (const one of form.querySelectorAll(`input[name="${field.getAttribute("name")}"]`)) one.checked = one === field; field.dispatchEvent(new Event("change", { bubbles: true })); } });
  const before = w.fetch.calls.length;
  w.submit(form);
  return { body: w.fetch.calls.length > before ? w.fetch.calls.at(-1).body : null, form, w };
}
const poolForm = (id) => (doc) => doc.querySelector(`#${id} form[data-action="model-pool-edit"]`);
const boxOf = (form, agent) => form.querySelector(`[data-pool-row="${GEMINI}"]`).querySelector(`[data-pool-agent="${agent}"]`);
function world({ pools = SPLIT, version = 29, modelAgents, triggers = AGENT_ENTRIES } = {}) {
  const dir = tempDir("model-agents-page-"), paths = { triggersPath: join(dir, "triggers.json"), projectsFile: null, settingsFile: null, globalPiDir: null };
  nodeFs.writeFileSync(paths.triggersPath, JSON.stringify({ version, modelPools: pools, ...(modelAgents ? { modelAgents } : {}), triggers }));
  return { paths, read: () => JSON.parse(nodeFs.readFileSync(paths.triggersPath, "utf8")), env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5-5" } };
}
async function written(at, service, body) {
  const out = await service.preview(body, person);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(await service.apply(out, person), { ok: true });
  parseTriggersDocument(JSON.stringify(at.read()));
  return { after: at.read(), summary: out.summary.join(" ") };
}
/** mini1 as its row says it where nobody signed in to Antigravity for jobs. */
const signedOut = async () => ({ hosts: [{ name: "mini1", triggersVersion: "29", jobDataVersion: "36", ...jobsOn("signed-out")[0] }] });
const pools = (at) => createModelPoolActions({ readHosts: signedOut, paths: at.paths, env: at.env, now: () => NOW, checkModelsKnown: () => ({ ok: true }), planProviders: async () => new Set(["anthropic", "openai", "google-ai-ultra"]) });

test("while pi runs every model no page has a word more, and a trial alone opens the choice", async () => {
  for (const name of ["pools-populated.operator", "pool-page.operator", "pool-change-weights.operator"]) assert.doesNotMatch(String(await POOLS_DRAW[name]()), /Antigravity|What runs each model|data-pool-agent/, name);
  const card = said(await POOLS_DRAW["pools-agents.operator"](), "p-wpls-agents");
  assert.match(card, /What runs each model .*Google AI Ultra gemini-4-neon pi the month Google gives apps such as pi Change/);
  assert.match(card, /Everything else Claude, ChatGPT and OpenRouter pi each its own plan or key only pi so far/);
  assert.doesNotMatch(card, /No machine can run/, "nothing is wrong while pi runs them");
  assert.doesNotMatch(panel(await POOLS_DRAW["pools-agents.viewer"](), "p-wpls-agents"), /class="btn|>Change</, "a person who reads can't change it");
});

test("a plan that pays has its own name in the table, also where no pool draws from it", async () => {
  const entries = [SONNET, SOL, GEMINI, QWEN].map((ref, i) => ({ on: { type: "label", any: [`one-${i}`] }, run: { kind: "github", flow: "docs", provider: ref.slice(0, ref.indexOf("/")), model: ref.slice(ref.indexOf("/") + 1) } }));
  const drawn = async (connections) => said(await drawPools("models", { ...tried({ entries, pools: { default: {} }, drawn: [], connections }), entries }), "p-wpls-agents");
  assert.match(await drawn(null), /Everything else Claude, ChatGPT and OpenRouter pi/);
  assert.match(await drawn([]), /Everything else Anthropic API, OpenAI API and OpenRouter pi/, "with no login of theirs a key pays");
});

test("with the agent chosen, the page says that no job runs with it and names who starts nothing and who goes on without", async () => {
  for (const name of ["pools-agents-chosen.operator", "pools-agents-chosen-agent.viewer"]) {
    const card = said(await POOLS_DRAW[name](), "p-wpls-agents");
    assert.match(card, name.includes("agent.viewer") ? /No machine can run a job with Antigravity now\./ : /No machine can run a job with Antigravity now: nobody signed in to it on mini1\./, name);
    assert.match(card, /Google AI Ultra gemini-4-neon Antigravity its own 5 hours and week, and not pi's month/, name);
  }
  assert.match(said(await POOLS_DRAW["pools-agents-chosen.operator"](), "p-wpls-agents"), /Fix docs issues starts nothing\. 5 others go on\./);
});

test("the choice says what it costs before a press, and its form sends one change the planner takes", async () => {
  const page = String(await POOLS_DRAW["models-edit-agent.operator"]()), card = said(page, "p-wmec-agent");
  assert.match(card, /No machine can run a job with Antigravity now: nobody signed in to it on mini1\. Fix docs issues would start nothing until one can, unless it stays with pi\./);
  assert.match(card, /4 automations need what it can't do/);
  assert.match(card, /1 automation has no other model to go on with Fix docs issues/);
  assert.match(card, /Keep pi for those 5/);
  assert.match(card, /Why, for each of the 5 .*Fix docs issues has no other model/, "every one is named with why");
  assert.match(card, /Only for your own work, by Google's terms/);
  assert.match(card, /5 hours, Gemini models only .*12%.*Week, Gemini models only .*8%/, "the limits it draws from stand at the choice");
  const find = (doc) => doc.querySelector('#p-wmec-agent form[data-action="model-agent-edit"]');
  const as = (doc, name, value) => doc.querySelector(`input[name="${name}"][value="${value}"]`);
  const { body } = await sent(page, find, (form, { pick }) => { pick(as(form, "wma-agent", "antigravity")); pick(as(form, "wma-rest", "leave")); });
  assert.deepEqual(body, { op: "choose", provider: "google-ai-ultra", agent: "antigravity", rest: "leave", expected: modelAgentsDigest(undefined) });
  assert.deepEqual((await sent(page, find, (form, { pick }) => pick(as(form, "wma-agent", "pi")))).body, { op: "choose", provider: "google-ai-ultra", agent: "pi", expected: modelAgentsDigest(undefined) }, "what becomes of the rest is asked of the other agent alone");
  const at = world({ version: 28, pools: { default: { strong: { candidates: [SONNET, SOL, GEMINI, QWEN], weights: { [SONNET]: 3, [SOL]: 2 } }, light: SPLIT.default.light } } });
  const service = createModelAgentActions({ paths: at.paths, env: at.env, now: () => NOW, readLine: async () => ({ rows: [], incomplete: false }), readHosts: signedOut, trials: async () => [agentTrial({ at: NOW })], settingUnder: () => undefined });
  const { after } = await written(at, service, body);
  assert.deepEqual([after.version, after.modelAgents], [29, CHOSEN]);
});

test("an agent whose trial can't be read is never offered, and the page says it is chosen now", async () => {
  const page = String(await POOLS_DRAW["models-edit-agent-unknown.operator"]());
  assert.match(said(page, "p-wmec-agent"), /Antigravity is chosen now\. Whether it was tried could not be read just now, so only pi can be chosen here\./);
  assert.doesNotMatch(panel(page, "p-wmec-agent"), /value="antigravity"/);
  assert.equal(parsePageQuery("models-edit", new URLSearchParams({ agent: "google-ai-ultra" })).query.agent, "google-ai-ultra");
  for (const wrong of ["openai", "toString", "__proto__", "google-ai-ultra "]) assert.match(parsePageQuery("models-edit", new URLSearchParams({ agent: wrong })).refusal ?? "", /agent must be/, wrong);
});

test("a pool's form keeps the split it was drawn with, changes each agent's share, and gives a split up only where a person empties one", async () => {
  const page = () => POOLS_DRAW["pool-agents-change.operator"](), strong = (body) => ({ candidates: body.candidates, weights: body.weights, agents: body.agents });
  const kept = await sent(page(), poolForm("p-wpl-change"));
  assert.deepEqual(strong(kept.body), { candidates: [SONNET, SOL, GEMINI, QWEN], weights: { [SONNET]: 3, [SOL]: 2 }, agents: { [GEMINI]: { pi: 1, antigravity: 3 } } }, "nothing touched, nothing lost");
  const moved = await sent(page(), poolForm("p-wpl-change"), (form, { type }) => type(boxOf(form, "antigravity"), "5"));
  assert.match(moved.form.querySelector("[data-mix-after]").getAttribute("aria-label"), /gemini-4-neon 50%/, "the mix counts both");
  const at = world(), { after } = await written(at, pools(at), moved.body);
  assert.deepEqual(after.modelPools.default.strong.agents, { [GEMINI]: { antigravity: 5, pi: 1 } });
  assert.equal(after.modelPools.default.strong.weights[GEMINI], undefined, "the model has no weight beside its agents'");
  const back = await sent(page(), poolForm("p-wpl-change"), (form, { type }) => { type(boxOf(form, "antigravity"), ""); type(boxOf(form, "pi"), "4"); });
  assert.deepEqual(strong(back.body), { candidates: [SONNET, SOL, GEMINI, QWEN], weights: { [SONNET]: 3, [SOL]: 2, [GEMINI]: 4 }, agents: undefined }, "all of it with the agent that is chosen is an ordinary weight");
  const other = await sent(page(), poolForm("p-wpl-change"), (form, { type }) => type(boxOf(form, "pi"), "0"));
  assert.deepEqual(other.body.agents, { [GEMINI]: { antigravity: 3 } }, "all of it with the other one is still said");
  for (const wrong of ["1.5", "101", "many", "-1"]) {
    const bad = await sent(page(), poolForm("p-wpl-change"), (form, { type }) => type(boxOf(form, "antigravity"), wrong));
    assert.equal(bad.body, null, `${wrong} sends nothing`);
  }
});

test("a pool without a split gets one where the agent was tried, and a version or a copy of one with a split takes it along", async () => {
  const split = await sent(POOLS_DRAW["pool-agents-tried-change.operator"](), poolForm("p-wpl-change"), (form, { type }) => type(boxOf(form, "antigravity"), "2"));
  assert.deepEqual([split.body.agents, split.body.weights], [{ [GEMINI]: { pi: 1, antigravity: 2 } }, { [SONNET]: 3, [SOL]: 2 }]);
  const same = await sent(POOLS_DRAW["pool-agents-tried-change.operator"](), poolForm("p-wpl-change"));
  assert.deepEqual([same.body.agents, same.body.weights], [undefined, { [SONNET]: 3, [SOL]: 2 }], "left alone it is the pool as it was");
  const version = await sent(drawPools("model-pool", { ...tried({ pools: SPLIT }), query: { name: "strong", versions: "1" } }), (doc) => [...doc.querySelectorAll('#p-wpl-project form[data-action="model-pool-edit"]')].find((form) => form.querySelector('select[name="scope"]')));
  assert.deepEqual(version.body.agents, { [GEMINI]: { antigravity: 3, pi: 1 } });
  const copy = await sent(drawPools("model-pool", { ...tried({ pools: SPLIT }), query: { name: "strong", copy: "0" } }), poolForm("p-wpl-copy"));
  assert.deepEqual(copy.body.agents, { [GEMINI]: { pi: 1, antigravity: 3 } });
  const from = await sent(drawPools("model-pool", { ...tried({ pools: SPLIT }), query: { new: "1", from: "strong" } }), poolForm("p-wpl-new"), (form, { type }) => type(form.querySelector('[name="name"]'), "again"));
  assert.deepEqual(from.body.agents, { [GEMINI]: { pi: 1, antigravity: 3 } });
  const text = /<code>(\{[^<]*candidates[^<]*)<\/code>/.exec(panel(await POOLS_DRAW["pool-agents-change.operator"](), "p-wpl-change"))[1].replaceAll("&quot;", '"').replaceAll("&#34;", '"');
  assert.deepEqual(JSON.parse(text).agents, { [GEMINI]: { antigravity: 3, pi: 1 } }, "copied as text it is the same pool");
});

const OWN = Object.freeze({ strategy: "random", candidates: [SONNET, GEMINI, QWEN], weights: { [SONNET]: 3 }, agents: { [GEMINI]: { antigravity: 3, pi: 1 } } });
test("a pool that gives a model to one agent alone keeps that until a person changes its boxes, and two empty boxes are asked about", async () => {
  const at = (agents, chosen) => drawPools("model-pool", { ...tried({ pools: { ...SPLIT, default: { ...SPLIT.default, strong: { ...SPLIT.default.strong, agents: { [GEMINI]: agents } } } }, ...(chosen ? { modelAgents: chosen } : {}) }), query: { name: "strong", change: "weights" } });
  assert.deepEqual((await sent(at({ pi: 4 }), poolForm("p-wpl-change"))).body.agents, { [GEMINI]: { pi: 4 } });
  assert.deepEqual((await sent(at({ pi: 4 }), poolForm("p-wpl-change"), (form, { type }) => type(boxOf(form, "pi"), "5"))).body.weights[GEMINI], 5);
  const none = await sent(at({ pi: 4 }), poolForm("p-wpl-change"), (form, { type }) => type(boxOf(form, "pi"), ""));
  assert.equal(none.body, null);
  assert.match(String(none.w.document.querySelector("#p-wpl-change").textContent ?? "") + (none.w.toasts ?? []).join(" "), /a share, or take it out of the pool|/);
});

test("the forms say whose part of a pool nobody draws, only where one has a part", async () => {
  assert.match(said(await POOLS_DRAW["pool-agents-change.operator"](), "p-wpl-change"), /No machine can run a job with Antigravity now: nobody signed in to it on mini1\. Its part of a pool is not drawn, and the rest is\./);
  assert.doesNotMatch(said(await POOLS_DRAW["pool-change-weights.operator"](), "p-wpl-change"), /Its part of a pool/);
});

test("an automation's own pool keeps its split in both forms that send it", async () => {
  const entries = [{ ...POOLS_ENTRIES[0], run: { ...POOLS_ENTRIES[0].run, modelSelection: OWN } }], view = poolsView({ entries, pools: {}, drawn: [], signedOut: false });
  const gets = (id) => (doc) => [...doc.querySelectorAll(`${id} form[data-structured="trigger-gets"]`)].find((form) => form.querySelector("[data-gets-agent-for]"));
  const box = (form, agent) => [...form.querySelectorAll("[data-gets-agent-for]")].find((one) => one.getAttribute("data-gets-agent") === agent);
  const page = () => drawPools("models-edit", { view, entries, query: { pool: "0" }, data: { modelChecks: null } });
  const moved = await sent(page(), gets("#p-wmec-weights"), (form, { type }) => type(box(form, "pi"), "2"));
  assert.deepEqual(moved.body.modelSelection, { ...OWN, agents: { [GEMINI]: { pi: 2, antigravity: 3 } } });
  const beside = await sent(page(), gets("#p-wmec-weights"), (form, { type }) => type(form.querySelector(`[data-gets-weight-for="${QWEN}"]`), "4"));
  assert.deepEqual(beside.body.modelSelection, { ...OWN, weights: { [SONNET]: 3, [QWEN]: 4 }, agents: { [GEMINI]: { pi: 1, antigravity: 3 } } }, "another model's weight leaves it");
  const all = await sent(page(), gets("#p-wmec-weights"), (form, { type }) => { type(box(form, "antigravity"), ""); type(box(form, "pi"), "3"); });
  assert.deepEqual(all.body.modelSelection, { strategy: "random", candidates: OWN.candidates, weights: { [SONNET]: 3, [GEMINI]: 3 } });
  let file; const tab = await drawPoolAutomation({ query: "", file: { run: { modelSelection: OWN, provider: undefined, model: undefined, models: undefined, maxCostUsd: "2.00", maxSubscriptionUsd: "20.00" } }, sawFile: (doc) => { file = doc; } })("trigger-edit");
  const edited = await sent(tab, (doc) => [...doc.querySelectorAll('form[data-structured="trigger-gets"]')].find((form) => form.querySelector("[data-gets-agent-for]") ?? [...doc.querySelectorAll("[data-gets-agent-for]")].some((one) => one.form === form)), () => {});
  assert.ok(file && edited.form, "the Edit tab draws both boxes");
  assert.equal((edited.body?.modelSelection ?? null), null, "nothing moved, so nothing of its pool is sent");
});

test("a preview of an automation's own pool says how a model is split", async () => {
  const at = world({ version: 29, pools: {}, triggers: [{ ...POOLS_ENTRIES[0], run: { ...POOLS_ENTRIES[0].run, modelSelection: { strategy: "random", candidates: [SONNET, GEMINI] } } }] });
  const service = createTriggerEnvironmentActions({ paths: at.paths, env: { ...at.env, PI_ALLOWED_MODELS: `${SONNET},${GEMINI}` }, now: () => NOW, checkModelsKnown: () => ({ ok: true }), readHosts: signedOut });
  const out = await service.preview({ index: 0, pageDigest: triggerEntryDigest(at.read().triggers[0]), modelSelection: { strategy: "random", candidates: [SONNET, GEMINI], agents: { [GEMINI]: { antigravity: 3, pi: 1 } } }, provider: null, model: null, fallbackModels: null }, person);
  assert.match(JSON.stringify(out.summary ?? out), /gemini-4-neon runs 3 with Antigravity and 1 with pi of its weight/);
  assert.match(JSON.stringify(out.warnings ?? out.plan), /No machine can run a job with Antigravity now: nobody signed in to it on mini1\. So its part of the pool is not drawn\./);
  const split = { strategy: "random", candidates: [SONNET, GEMINI], agents: { [GEMINI]: { antigravity: 3, pi: 1 } } }, had = world({ version: 29, pools: {}, triggers: [{ ...POOLS_ENTRIES[0], run: { ...POOLS_ENTRIES[0].run, modelSelection: split } }] });
  const edit = (run) => createTriggerEnvironmentActions({ paths: had.paths, env: { ...had.env, PI_ALLOWED_MODELS: `${SONNET},${GEMINI}` }, now: () => NOW, checkModelsKnown: () => ({ ok: true }), readHosts: signedOut }).preview({ index: 0, pageDigest: triggerEntryDigest(had.read().triggers[0]), provider: null, model: null, fallbackModels: null, ...run }, person);
  assert.match(JSON.stringify(await edit({ modelSelection: { strategy: "random", candidates: [SONNET, GEMINI], weights: { [GEMINI]: 4 } } })), /google-ai-ultra\/gemini-4-neon is not shared between agents any more: what is chosen on Models runs it\./);
  const alone = JSON.stringify(await edit({ modelSelection: { strategy: "random", candidates: [GEMINI], agents: { [GEMINI]: { antigravity: 3 } } } }));
  assert.match(alone, /its jobs are refused \(agent-signed-out\)\. Take the split between agents out of that pool, or give it another model\./); assert.doesNotMatch(alone, /Keep the automation with pi/);
});

test("pi's advice counts a split model whole: one step down leaves a share with each agent, and the form fills that in", async () => {
  // gemini-4-neon merges least for all three, so the pool itself is the one to change.
  const poor = [[SONNET, 58, 72], [SOL, 29, 38], [GEMINI, 6, 60], [QWEN, 2, 3]], drawn = [[0, "api", "fix-api", poor], [1, "web", "fix-web", poor], [2, "billing", "fix-billing", poor]];
  const at = (agents) => { const view = tried({ pools: { ...SPLIT, default: { ...SPLIT.default, strong: { ...SPLIT.default.strong, agents: { [GEMINI]: agents } } } }, drawn }).view; return { view, advice: view.comparison.advice.find((one) => one.kind === "shared-change") }; };
  const { view, advice } = at({ antigravity: 3, pi: 1 });
  assert.equal(advice?.from.ref, GEMINI, JSON.stringify(view.comparison.advice.map((one) => [one.kind, one.from.ref])));
  assert.equal(advice.weights[GEMINI], 2);
  const { body } = await sent(drawPools("model-pool", { view, entries: AGENT_ENTRIES, query: { name: "strong", days: "30", advice: advice.digest } }), poolForm("p-wpl-change"));
  assert.deepEqual(body.agents, { [GEMINI]: { pi: 1, antigravity: 1 } });
  const least = at({ antigravity: 1, pi: 1 }).advice;
  assert.equal(least.weights[GEMINI], 2, "a share of one with each is not halved");
  assert.ok(Object.entries(least.weights).some(([ref, weight]) => ref !== GEMINI && weight > (SPLIT.default.strong.weights[ref] ?? 1)), "the better one goes up instead");
});

test("an automation's Edit tab says what the other agent can't do for it, and that it stays with pi", async () => {
  const page = async (over) => cardText(String(await drawPoolAutomation({ query: "", ...over })("trigger-edit")));
  const file = { run: { provider: "google-ai-ultra", model: "gemini-4-neon", models: undefined, maxCostUsd: "2.00", maxSubscriptionUsd: "20.00" } };
  const drawn = await page({ file, tried: true });
  assert.match(drawn, /With Antigravity It can't do this for it: Stop at your limit in dollars/);
  assert.doesNotMatch(drawn, /You keep it with pi/);
  assert.match(await page({ file: { run: { ...file.run, agent: "pi" } }, tried: true }), /You keep it with pi\./);
  assert.doesNotMatch(await page({ file }), /With Antigravity/, "nothing of it while none was tried");
});

test("a pool nobody can draw from for want of an agent says that its runs are refused, and never that they wait", () => {
  const shut = { agentShut: true }, cooling = {};
  assert.deepEqual([noneRuns([shut, shut]), noneRuns([shut, cooling]), noneRuns([])], ["so its runs are refused", "so its runs wait", "so its runs wait"]);
});

test("a shared pool that some draw from with pi says so, and refuses only the rest", async () => {
  const only = { default: { ...SPLIT.default, strong: { candidates: [GEMINI, "google-ai-ultra/gemini-4-argon"] } } }, using = AGENT_ENTRIES.filter((one) => one.run.modelSelection?.pool === "strong");
  const entries = AGENT_ENTRIES.map((one) => (one === using[0] ? { ...one, run: { ...one.run, agent: "pi" } } : one)), view = poolsView({ entries, pools: only, drawn: [], signedOut: false, modelAgents: CHOSEN, trials: [agentTrial({ at: NOW })] });
  const page = cardText(String(await drawPools("model-pool", { view, entries, query: { name: "strong" } })));
  assert.match(page, /None of its models can run now, so its runs are refused, but not those of an automation that stays with pi\./);
  assert.match(page, /Who draws now differs by automation, since some stay with pi\./); assert.doesNotMatch(page, /their logins do/);
  assert.match(cardText(String(await drawPools("models", { view, entries }))), /It differs by automation, since some stay with pi\./);
});

test("the choice offers pi only where that helps, and says which models a plan does not pay for", async () => {
  const google = { provider: "google-ai-ultra", model: "gemini-4-neon", maxTurns: "none" }, one = (name, run) => ({ on: { type: "label", any: [name] }, name, run: { kind: "github", flow: name, ...run } });
  const entries = [one("Alone", { modelSelection: { strategy: "random", candidates: [GEMINI], agents: { [GEMINI]: { antigravity: 3 } } } }), one("Keyed", { ...google, fallbackModels: [QWEN] })];
  const card = said((await drawPools("models-edit", { view: poolsView({ entries, pools: {}, drawn: [], signedOut: false, trials: [agentTrial({ at: NOW })] }), entries, query: { agent: "google-ai-ultra" } })), "p-wmec-agent");
  assert.match(card, /1 automation draws from a pool that gives them to Antigravity alone Alone\. Take that split out of the pool/);
  assert.match(card, /1 automation has no other model a plan pays for Keyed/); assert.match(card, /Keep pi for that one/);
  const later = said((await drawPools("models-edit", { view: poolsView({ entries, pools: {}, drawn: [], signedOut: false, modelAgents: CHOSEN, trials: [] }), entries, query: { agent: "google-ai-ultra" } })), "p-wmec-agent");
  assert.match(later, /Keyed starts nothing until one can\. Choose pi to have it start again\./); assert.doesNotMatch(later, /would start nothing|unless/); assert.match(later, /Alone draws from a pool that gives these models to Antigravity alone\./);
});

test("an automation's own page says why its jobs are refused, or what they go on with", async () => {
  const page = async (run) => cardText(String(await drawPoolAutomation({ query: "", file: { run: { provider: "google-ai-ultra", model: "gemini-4-neon", models: undefined, ...run } }, tried: true, modelAgents: CHOSEN })("trigger")));
  assert.match(await page({}), /No machine can run a job with Antigravity now: nobody signed in to it on mini1\. It has no other model, so its jobs are refused\./);
  assert.match(await page({ fallbackModels: [SONNET] }), /No machine can run a job with Antigravity now: nobody signed in to it on mini1\. Its jobs go to its other models\./);
  assert.match(await page({ fallbackModels: [QWEN] }), /It has no other model a plan pays for, so its jobs are refused\./);
  assert.doesNotMatch(await page({ agent: "pi" }), /No machine can run/);
});

test("an own pool that one agent runs alone keeps its split where pi's advice filled its number in", async () => {
  const own = { strategy: "random", candidates: [SONNET, GEMINI], weights: { [SONNET]: 3 }, agents: { [GEMINI]: { pi: 4 } } }, entries = [{ ...POOLS_ENTRIES[0], run: { ...POOLS_ENTRIES[0].run, modelSelection: own } }];
  const page = drawPools("models-edit", { view: poolsView({ entries, pools: {}, drawn: [], signedOut: false }), entries, query: { pool: "0" }, data: { modelChecks: null } });
  const find = (doc) => [...doc.querySelectorAll('#p-wmec-weights form[data-structured="trigger-gets"]')].find((form) => form.querySelector("[data-gets-agent-for]"));
  const { body } = await sent(page, find, (form) => { for (const box of form.querySelectorAll("[data-gets-agent-for]")) if (box.getAttribute("data-gets-agent") === "pi") box.setAttribute("data-gets-was", "5"); });
  assert.deepEqual(body?.modelSelection.agents, { [GEMINI]: { pi: 4 } });
});

test("a split brought to another weight stays whole, with a share for each", () => {
  assert.deepEqual([scaledSplit({ antigravity: 3, pi: 1 }, 2), scaledSplit({ antigravity: 35, pi: 10 }, 9), scaledSplit({ pi: 1, antigravity: 1 }, 1), scaledSplit({ pi: 4 })], [{ antigravity: 1, pi: 1 }, { antigravity: 7, pi: 2 }, { pi: 1, antigravity: 1 }, { pi: 4 }]);
});

test("Change models has the way to the choice once there is one, and a run refused for its agent is of the models", async () => {
  assert.match(said(await drawPools("models-edit", { ...tried({ pools: SPLIT }), query: {}, data: { modelChecks: null } }), "p-wmec-rest"), /What runs the models of Google AI Ultra pi now/);
  assert.equal(familyOf("agent-not-allowed").id ?? familyOf("agent-not-allowed").key ?? familyOf("agent-not-allowed").name, "model");
});

test("an automation's page keeps its other line beside the agent's, and goes on is said only where a model can run", async () => {
  const page = async (candidates, over = {}) => cardText(String(await drawPoolAutomation({ query: "", file: { run: { provider: undefined, model: undefined, models: undefined, maxCostUsd: "2.00", maxSubscriptionUsd: "20.00", modelSelection: { strategy: "random", candidates, ...over } } }, tried: true, modelAgents: CHOSEN })("trigger")));
  const out = await page([GEMINI, SONNET]);
  assert.match(out, /No machine can run a job with Antigravity now: nobody signed in to it on mini1\./); assert.match(out, /None of its models can run now/); assert.doesNotMatch(out, /go to its other/);
  const more = await page([GEMINI, SONNET, QWEN]);
  assert.match(more, /Its jobs go to its other models\./); assert.match(more, /needs signing in again\./);
  assert.match(await page([GEMINI], { agents: { [GEMINI]: { antigravity: 3 } } }), /Its pool gives its models to that agent alone, so its jobs are refused\./);
});

test("an automation kept with pi whose pool has no share for it is no better off, and no page says it is", async () => {
  const alone = { default: { ...SPLIT.default, strong: { candidates: [GEMINI], agents: { [GEMINI]: { antigravity: 3 } } } } }, first = AGENT_ENTRIES.find((one) => one.run.modelSelection?.pool === "strong");
  const entries = AGENT_ENTRIES.map((one) => (one === first ? { ...one, run: { ...one.run, agent: "pi" } } : one)), view = poolsView({ entries, pools: alone, drawn: [], signedOut: false, modelAgents: CHOSEN, trials: [agentTrial({ at: NOW })] });
  const page = cardText(String(await drawPools("model-pool", { view, entries, query: { name: "strong" } })));
  assert.match(page, /None of its models can run now, so its runs are refused\./); assert.doesNotMatch(page, /stays? with pi/);
  const card = said(await drawPools("models-edit", { view, entries, query: { agent: "google-ai-ultra" } }), "p-wmec-agent");
  assert.match(card, new RegExp(`automations draw from a pool that gives them to Antigravity alone [^.]*${first.name}`)); assert.doesNotMatch(card, /stays? with pi [A-Z]/);
});

test("the choice's own form is one the planner takes where one project has its own version of a pool, and each page names that project", async () => {
  const pools = { default: { strong: { candidates: [GEMINI] } }, ops: { strong: { candidates: [GEMINI], agents: { [GEMINI]: { antigravity: 1 } } } } }, entries = [{ on: { type: "label", any: ["all"] }, name: "Fix all", run: { kind: "github", flow: "all", maxTurns: "none", modelSelection: { strategy: "random", pool: "strong" } } }];
  const view = (more) => poolsView({ entries, pools, drawn: [], signedOut: false, trials: [agentTrial({ at: NOW })], ...more }), draw = async (page, more, over = {}) => String(await drawPools(page, { view: view(more), entries: more.entries ?? entries, query: page === "models-edit" ? { agent: "google-ai-ultra" } : {}, ...over }));
  const page = await draw("models-edit", {}), card = said(page, "p-wmec-agent");
  assert.match(card, /Fix all would start nothing until one can, unless it stays with pi\./); assert.match(card, /Keep pi for that one/);
  const { body } = await sent(page, (doc) => doc.querySelector('#p-wmec-agent form[data-action="model-agent-edit"]'), (form, { pick }) => pick(form.querySelector('input[name="wma-agent"][value="antigravity"]')));
  assert.equal(body.rest, "pi");
  const kept = [{ ...entries[0], run: { ...entries[0].run, agent: "pi" } }], after = { entries: kept, modelAgents: CHOSEN };
  assert.match(said(await draw("models", after), "p-wpls-agents"), /Fix all for ops starts nothing\./);
  assert.match(said(await draw("models-edit", after), "p-wmec-agent"), /gives them to Antigravity alone Fix all for ops\. Take that split out of the pool/);
});

test("a project whose version of a pool has none of these models goes on, so the ones that stop are named", async () => {
  const entries = [{ on: { type: "label", any: ["all"] }, name: "Fix all", run: { kind: "github", flow: "all", maxTurns: "none", modelSelection: { strategy: "random", pool: "strong" } } }], other = { candidates: ["openai-codex/gpt-5.6-sol"] }, alone = { candidates: [GEMINI], agents: { [GEMINI]: { antigravity: 1 } } };
  for (const [pools, words] of [[{ default: { strong: other }, ops: { strong: alone } }, /Fix all for ops starts nothing\./], [{ default: { strong: alone }, ops: { strong: other } }, /Fix all for (?!ops)[^.]+ starts nothing\./]]) {
    const view = poolsView({ entries, pools, drawn: [], signedOut: false, trials: [agentTrial({ at: NOW })], modelAgents: CHOSEN });
    assert.match(said(String(await drawPools("models", { view, entries })), "p-wpls-agents"), words);
  }
  // Before the choice too: only its version for ops has nothing but these models.
  const view = poolsView({ entries, pools: { default: { strong: { candidates: [GEMINI, ...other.candidates] } }, ops: { strong: { candidates: [GEMINI] } } }, drawn: [], signedOut: false, trials: [agentTrial({ at: NOW })] });
  const card = said(String(await drawPools("models-edit", { view, entries, query: { agent: "google-ai-ultra" } })), "p-wmec-agent");
  assert.match(card, /Fix all for ops would start nothing until one can, unless it stays with pi\./); assert.match(card, /no other model to go on with Fix all for ops/); assert.match(card, /Fix all for ops has no other model/);
});
