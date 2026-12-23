import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { agentReadProjection } from "../src/agent-read.mjs";
import { CHAT_TOOLS } from "../src/chat-service.mjs";
import { runFieldsLines } from "../src/console/actions.mjs";
import { HOST_SETTING_ACTIONS } from "../src/console/host-settings.mjs";
import { configTriggers } from "../src/console/panels/config.mjs";
import { triggerRun } from "../src/console/panels/trigger.mjs";
import { updatesHow } from "../src/console/panels/updates.mjs";
import { safeRunOf } from "../src/console/run-api.mjs";
import { capText, turnLimitText, turnsText } from "../src/no-limit-words.mjs";
import { planFolderTask } from "../src/folder-task-view.mjs";
import { randomRerunFields } from "../src/job-actions.mjs";
import { createFleetReader, normalizeTriggerForDisplay, readTriggerEditor } from "../src/read-model.mjs";
import { triggerGetsOf } from "../src/trigger-gets-view.mjs";
import { canaryTriggers } from "../src/updates-view.mjs";
import { buildTriggerEntry, coerceSettingValue, optTurns, planSettingSet, planSettingUnset, planTriggerAdd, planTriggerEdit } from "../src/write-plans.mjs";
import { PAGES } from "../src/console/pages.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1456: `run.maxTurns`, `run.maxCostUsd` and the deployment's turns may say "none". Nothing in the admin prints the
// word beside a dollar sign, drops it without a word or reads it as another limit. The writes and their audit rows are in
// console-actions.test.mjs, the environment card in trigger-environment-plans.test.mjs, the pi panel in dashboard-badges
// and render, who may set it in agent-policy.

const ENTRY = { on: { type: "label", any: ["pi:build"] }, run: { kind: "github", flow: "build", maxTurns: "none", maxCostUsd: "none" } };
const textOf = (markup) => String(markup?.strings ? markup.strings.join("") : markup).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

test("the words: a cap, a turn limit in a phrase and one alone, each in words for none and as it was for a number", () => {
  assert.deepEqual([capText("none"), capText("5.00")], ["no limit", "$5.00"]);
  assert.deepEqual([turnsText("none"), turnsText(40)], ["no turn limit", "40 turns at most"]);
  assert.deepEqual([turnLimitText("none"), turnLimitText(40)], ["no limit", "40"]);
});

test("the trigger's record keeps both words, and its page, its environment card and the triggers list print no $none", () => {
  const trigger = { index: 0, ...normalizeTriggerForDisplay(ENTRY) };
  assert.deepEqual([trigger.maxTurns, trigger.maxCostUsd], ["none", "none"]);
  for (const bad of ["None", "unlimited", "", 0, -1]) assert.equal(Object.hasOwn(normalizeTriggerForDisplay({ on: ENTRY.on, run: { kind: "github", flow: "build", maxTurns: bad } }), "maxTurns"), false, `maxTurns ${JSON.stringify(bad)} is no limit this reader knows`);
  const page = textOf(triggerRun({ data: { triggerDetail: { trigger } }, query: { index: 0 }, pages: {}, who: { role: "operator" } }));
  const list = textOf(configTriggers({ data: { snapshot: { triggers: { triggers: [trigger], count: 1 }, secretBundles: null } }, role: "operator", pages: PAGES }));
  const card = JSON.stringify(triggerGetsOf({ trigger, liveHosts: [], defaults: { provider: "anthropic", model: "a", models: "unrestricted" } }));
  assert.match(list, /job cap no limit/);
  for (const [what, said] of [["the page", page], ["the list", list], ["the card", card]]) assert.doesNotMatch(said, /\$none|\$undefined|\$NaN/, what);
});

test("the editor's defaults say what the deployment's turns and a trigger with none of its own would be", () => {
  const read = (env, overlay = {}) => readTriggerEditor({ paths: { settingsFile: "/settings", globalPiDir: "/pi" }, env, fs: { readFileSync: (path) => (path === "/settings" ? JSON.stringify(overlay) : "{}") } }).defaults.maxTurns;
  assert.equal(read({}), 30);
  assert.equal(read({ PI_MAX_TURNS: "none" }), "none");
  assert.equal(read({ PI_MAX_TURNS: "60" }), 60);
  assert.equal(read({ PI_MAX_TURNS: "60" }, { version: 2, maxTurns: "none" }), "none", "the settings file stands over the environment");
  assert.equal(read({ PI_MAX_TURNS: "none" }, { maxTurns: 12 }), 12);
});

test("an agent reads the word for the two fields that take it and for no other", () => {
  const got = agentReadProjection({ maxTurns: "none", maxCostUsd: "none", maxSubscriptionUsd: "none", maxMinutes: "none" });
  assert.deepEqual([got.maxTurns, got.maxCostUsd], ["none", "none"]);
  assert.equal(got.maxSubscriptionUsd, null, "an amount nobody could read, as any other word there");
  assert.equal(Object.hasOwn(agentReadProjection({ maxTurns: "lots of them" }), "maxTurns"), false);
});

test("a run's record keeps the word for its turns, and another string is no limit anyone recorded", () => {
  assert.equal(safeRunOf("gh-1", { jobId: "gh-1", maxTurns: "none" }).maxTurns, "none");
  assert.equal(safeRunOf("gh-1", { jobId: "gh-1", maxTurns: 40 }).maxTurns, 40);
  assert.equal(safeRunOf("gh-1", { jobId: "gh-1", maxTurns: "lots" }).maxTurns, null);
});

test("a folder run's re-run keeps its own turns and cap, the word too, beside a pool's grants or with none", () => {
  const run = { folder: "/srv/site", flow: "tidy", task: "t" };
  assert.deepEqual(randomRerunFields({ ...run, maxTurns: 5, maxCostUsd: "2.00" }), { maxTurns: 5, maxCostUsd: "2.00" }, "a chained child under its parent's limits ran again under the deployment's");
  assert.deepEqual(randomRerunFields({ ...run, maxTurns: "none", maxCostUsd: "none" }), { maxTurns: "none", maxCostUsd: "none" });
  assert.deepEqual(randomRerunFields({ ...run, requires: ["gpu"] }), { requires: ["gpu"] }, "issue #1321: the labels its machine must hold");
  assert.deepEqual(randomRerunFields(run), {}, "a run with none of its own keeps exactly what it had");
  const pool = { strategy: "random", candidates: ["anthropic/a", "openai/b"] };
  assert.deepEqual(randomRerunFields({ ...run, maxTurns: 5, maxCostUsd: "2.00", modelSelection: pool }), { maxTurns: 5, maxCostUsd: "2.00", modelSelection: pool });
  assert.match(runFieldsLines({ flow: "tidy", maxCostUsd: "2.00", maxTurns: 5 }, "It runs with")[0], /^It runs with: flow tidy; model the deployment's default; per-job cap \$2\.00; 5 turns at most$/);
  assert.match(runFieldsLines({ flow: "tidy", maxTurns: "none" }, "It runs with")[0], /; no turn limit$/);
  assert.doesNotMatch(runFieldsLines({ flow: "tidy", maxCostUsd: "2.00" }, "It runs as its trigger says now")[0], /turn/, "a forge re-run says nothing of turns its trigger does not name");
});

test("a folder run's re-run always says its turns and its cap: its own, the deployment's, that there is no limit, or that it is not known here", () => {
  const said = (own, under) => runFieldsLines({ flow: "tidy", ...own }, "It runs with", under)[0].replace("It runs with: flow tidy; model the deployment's default; ", "");
  assert.equal(said({}, { maxTurns: "none", maxCostUsd: null }), "no per-job dollar cap; no turn limit, as the deployment says", "a child that ran at 30 turns runs again with none");
  assert.equal(said({}, { maxTurns: 40, maxCostUsd: "5.00" }), "per-job cap the deployment's $5.00; the deployment's 40 turns at most");
  assert.equal(said({}, { maxTurns: undefined, maxCostUsd: undefined }), "per-job cap the deployment's, which is not known here; the deployment's turns, which are not known here");
  assert.equal(said({ maxTurns: 5, maxCostUsd: "2.00" }, { maxTurns: "none", maxCostUsd: null }), "per-job cap $2.00; 5 turns at most");
  assert.equal(said({ maxTurns: "none", maxCostUsd: "none" }, { maxTurns: 40, maxCostUsd: "5.00" }), "per-job cap the deployment's $5.00; no turn limit", "its own cap lifted leaves the deployment's");
  assert.equal(said({ maxCostUsd: "none" }, { maxTurns: 40, maxCostUsd: null }), "no per-job dollar cap; the deployment's 40 turns at most");
});

test("a re-run's preview says a lifted cap in words, and that the deployment's still holds", () => {
  assert.match(runFieldsLines({ flow: "build", maxCostUsd: "none" }, "It runs as its trigger says now")[0], /per-job cap no limit of its own, so the deployment's where it sets one/);
  assert.match(runFieldsLines({ flow: "build", maxCostUsd: "2" }, "It runs")[0], /per-job cap \$2(?:;|$)/);
  assert.doesNotMatch(runFieldsLines({ maxCostUsd: "none" }, "It runs").join(), /\$none/);
});

test("a typed turn limit is a number, the word, or what was typed for the loader to refuse; never dropped", () => {
  for (const [typed, want] of [["", undefined], [undefined, undefined], [null, undefined], ["40", 40], [40, 40], ["none", "none"], [" none ", "none"], ["0", 0], ["lots", "lots"], ["None", "None"]]) assert.equal(optTurns(typed), want, JSON.stringify(typed));
  for (const kind of ["cron", "label"]) {
    const entry = buildTriggerEntry(kind, { flow: "fix", labels: ["bug"], id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", maxTurns: "none" });
    assert.equal(entry.run.maxTurns, "none", kind);
  }
  assert.equal(coerceSettingValue("maxTurns", "none"), "none");
  assert.equal(coerceSettingValue("maxTurns", "40"), 40);
  assert.ok(Number.isNaN(coerceSettingValue("maxTokens", "none")), "no other number takes the word");
  assert.ok(Number.isNaN(coerceSettingValue("maxTurns", "None")));
});

test("a host's turns lifted are a widening on its own line and a danger press: the word set, and a number taken out over an environment that says none", async () => {
  const preview = (name, body, plan) => HOST_SETTING_ACTIONS.find((a) => a.name === name).preview({ host: "mini1", key: "maxTurns", ...body }, {
    session: { name: "alice" },
    a: { hostRequests: { askHost: async () => ({ state: "planned", digest: "a".repeat(64), plan: { key: "maxTurns", ...plan } }) } },
  });
  const side = (value) => ({ set: value !== null, value });
  const lifted = "This widens what jobs may do: with no turn limit a job goes on until it is done or something else stops it.";
  const said = (out) => [out.summary.filter((line) => line.startsWith("This widens")), out.danger];
  for (const before of [null, "30"]) assert.deepEqual(said(await preview("host-setting-set", { value: "none" }, { before: side(before), after: side("none") })), [[lifted], true], String(before));
  assert.deepEqual(said(await preview("host-setting-set", { value: "30" }, { before: side("none"), after: side("30") })), [[], false], "back to a number narrows");
  const unset = { before: side("30"), after: side(null) };
  assert.deepEqual(said(await preview("host-setting-unset", {}, { ...unset, applies: { before: "30", after: "none" } })), [[lifted], true], "the host says what applies then");
  assert.deepEqual(said(await preview("host-setting-unset", {}, unset)), [[], false], "and says nothing where it stays a limit");
});

test("each plan's data says why its turn limit widens: a trigger's, the settings' and a folder task's", async () => {
  const dir = tempDir("pd-1456-widens-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), envelopeFile: null, projectsFile: null, scopedLimitsPath: null };
  const lifted = "with no turn limit a job goes on until it is done or something else stops it";
  const trigger = (maxTurns) => ({ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", ...(maxTurns !== undefined && { maxTurns }) } });
  const edit = (was, maxTurns) => {
    writeFileSync(paths.triggersPath, JSON.stringify({ ...(was === "none" && { version: 21 }), triggers: [trigger(was)] }));
    return planTriggerEdit({ params: { index: 0, maxTurns }, paths, env: {} }).plan.widens;
  };
  assert.deepEqual([edit(30, "none"), edit(undefined, "none"), edit(30, 60), edit(60, 30), edit("none", 30), edit(undefined, 60)], [lifted, lifted, "a higher cap lets jobs spend more", null, null, null]);
  const add = (maxTurns) => planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["bug"], maxTurns }, paths, env: {} }).plan.widens;
  assert.deepEqual([add("none"), add(40), add(undefined)], [lifted, null, null]);

  const env = (line) => writeFileSync(join(dir, ".env"), line, { mode: 0o600 });
  const settings = (overlay) => writeFileSync(paths.settingsFile, JSON.stringify(overlay));
  const at = { paths, env: {}, shown: { deploymentDir: dir } };
  settings({ maxTurns: 30 });
  env("PI_MAX_TURNS=none\n");
  assert.equal(planSettingSet({ key: "maxTurns", value: "none", ...at }).plan.widens, lifted);
  assert.equal(planSettingUnset({ key: "maxTurns", ...at }).plan.widens, lifted, "the number came out over a .env that says none");
  env("PI_MAX_TURNS=20\n");
  assert.equal(planSettingUnset({ key: "maxTurns", ...at }).plan.widens, null);
  env("OTHER=1\n");
  assert.equal(planSettingUnset({ key: "maxTurns", ...at }).plan.widens, null, "nothing there is the default of 30");
  assert.match(planSettingUnset({ key: "maxTurns", ...at, shown: { deploymentDir: null } }).plan.widens, /is not known here/, "what this console cannot read is said");

  const projects = [{ id: "ops", members: ["/srv/site"] }];
  const folder = (maxTurns) => planFolderTask({ project: "ops", folder: 0, title: "Shrink", flow: "tidy", maxTurns }, { projects }).widens;
  assert.deepEqual([folder("none"), folder(40), folder(undefined)], [lifted, null, null]);
});

test("a running job's turns are said by the worker's own rule: lifted where they are, a number for what no person asked for, unknown where the deployment's are", async () => {
  const dir = tempDir("pd-1456-live-");
  const settingsFile = join(dir, "settings.json");
  const jobs = {
    "gh-lifted": { maxTurns: "none" }, "gh-plain": {}, "gh-number": { maxTurns: 12 },
    "gh-follow": { maxTurns: "none", followUp: {} }, "gh-review": { mergeReview: {} }, "local-child": { parentJobId: "gh-1", chainDepth: 1 }, "local-agent": { agentStart: true, maxTurns: "none" }, "gh-drive": { startedBy: "roadmap-drive", maxTurns: "none" },
  };
  const queue = { name: "pi-jobs", getJob: async (id) => (jobs[id] ? { id, name: "github", data: { kind: "github", flow: "fix", repo: "acme/web", ...jobs[id] }, processedOn: 1, timestamp: 1, queueName: "pi-jobs" } : null), getActive: async () => [], getFailed: async () => [], getJobCounts: async () => ({}), getWorkers: async () => [], getJobSchedulers: async () => [], isPaused: async () => false, close: async () => {} };
  const reader = createFleetReader({ valkeyUrl: "redis://127.0.0.1:1/0", logsDir: dir, settingsFile, triggersPath: join(dir, "none.json") }, { makeQueueFn: () => queue, parseConnectionFn: () => ({}), redisFn: () => ({ on() {}, disconnect() {}, quit: async () => {} }), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [] });
  try {
    const turns = async (overlay) => {
      writeFileSync(settingsFile, JSON.stringify(overlay));
      return Object.fromEntries(await Promise.all(Object.keys(jobs).map(async (id) => [id, (await reader.runLiveFacts(id))?.maxTurns])));
    };
    assert.deepEqual(await turns({ version: 2, maxTurns: "none" }), { "gh-lifted": "none", "gh-plain": "none", "gh-number": 12, "gh-follow": 30, "gh-review": 30, "local-child": 30, "local-agent": 30, "gh-drive": "none" });
    assert.deepEqual(await turns({ maxTurns: 50 }), { "gh-lifted": "none", "gh-plain": 50, "gh-number": 12, "gh-follow": 50, "gh-review": 50, "local-child": 50, "local-agent": 50, "gh-drive": "none" });
    assert.deepEqual(await turns({}), { "gh-lifted": "none", "gh-plain": null, "gh-number": 12, "gh-follow": null, "gh-review": null, "local-child": null, "local-agent": null, "gh-drive": "none" }, "the environment's turns are its worker's, not known here");
  } finally {
    await reader.close?.();
  }
});

test("a canary's offer promises no cap its trigger does not set, and reads one written as text", () => {
  const cron = (maxCostUsd) => ({ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "t", ...(maxCostUsd !== undefined && { maxCostUsd }) } });
  const caps = canaryTriggers({ triggers: ["2.50", 2.5, undefined, "none", "lots"].map(cron) }).map((t) => t.capUsd);
  assert.deepEqual(caps, [2.5, 2.5, null, null, null]);
  const how = (maxCostUsd) => textOf(updatesHow({ role: "operator", query: {}, data: { updates: { state: "fresh", hosts: [], packages: [], at: 0, triggers: canaryTriggers({ triggers: [cron(maxCostUsd)] }) } } }));
  assert.match(how("2.50"), /trigger 1, nightly, up to its \$2\.50 cap/);
  for (const none of [undefined, "none"]) assert.match(how(none), /trigger 1, nightly, which sets no dollar cap of its own/);
});

test("the trigger tools take a whole number or the word for maxTurns, refuse 0 and any other word, and take no dollar cap", async () => {
  const piRequire = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
  const { createJiti } = piRequire("jiti");
  const { Value } = await import("typebox/value");
  const index = await createJiti(import.meta.url).import(fileURLToPath(new URL("../src/index.ts", import.meta.url)));
  const tools = {};
  index.default(new Proxy({}, { get: (_t, k) => (k === "registerTool" ? (t) => (tools[t.name] = t) : () => {}) }));
  for (const [name, base] of [["dispatch_trigger_add", { kind: "label", flow: "fix", labels: ["bug"] }], ["dispatch_trigger_edit", { index: 0, flow: "fix" }]]) {
    const { parameters, description } = tools[name];
    for (const maxTurns of [1, 40, "none"]) assert.equal(Value.Check(parameters, { ...base, maxTurns }), true, `${name} ${maxTurns}`);
    for (const maxTurns of [0, -1, 1.5, "None", "lots", ""]) assert.equal(Value.Check(parameters, { ...base, maxTurns }), false, `${name} ${JSON.stringify(maxTurns)}`);
    assert.match(description, /none/);
    assert.equal(Object.hasOwn(parameters.properties, "maxCostUsd"), false, `${name}: no agent sets or lifts a dollar cap`);
    // The fleet chat offers the same two, its schema written by hand.
    const chat = CHAT_TOOLS.find((tool) => tool.name === name).input;
    assert.deepEqual(chat.properties.maxTurns, { anyOf: [{ type: "integer", minimum: 1 }, { type: "string", enum: ["none"] }] }, name);
    assert.equal(Object.hasOwn(chat.properties, "maxCostUsd"), false, name);
  }
});

// ---- issue #1359 row 5: what still stops a run, said where No limit shows (the WorkAutomationEdit, WorkConfirm and WorkRun cards) ----

test("what still stops a run is listed from the deployment's facts, and a fact not read is said as not known, never as none", async () => {
  const { noLimitFacts, noLimitStopItems, noLimitConfirmLines } = await import("../src/no-limit-words.mjs");
  const facts = noLimitFacts({ PI_MAX_COST_USD: "10", PI_DAILY_CAP: "200", PI_DAILY_TOKEN_CAP: "40000000", PI_JOB_STALL_MINUTES: "0" }, { dailyCostUsd: "25.00" });
  assert.deepEqual(facts, { idleMinutes: 15, stallMinutes: null, maxMinutes: null, capUsd: "10.00", dayJobs: 200, dayTokens: 40_000_000, dayUsd: "25.00" });
  const items = Object.fromEntries(noLimitStopItems(facts));
  assert.equal(items["Idle for 15 minutes"], "nothing happened in it at all");
  assert.equal(items["A stall or a time limit"], "where you set one: both are off here");
  assert.equal(items["The deployment's own cap"], "PI_MAX_COST_USD, where one is set: $10.00 a run here");
  assert.match(items["The day's windows"], /\(200 jobs, 40M tokens, \$25\.00\): past one, no further run starts$/);
  // An automation's own stall limit comes before the deployment's, and a cap nobody set is said as none.
  assert.equal(Object.fromEntries(noLimitStopItems({ ...facts, capUsd: null }, { stallTimeoutMinutes: 20 }))["A stall or a time limit"], "where you set one: a stall after 20 minutes, no time limit");
  assert.match(Object.fromEntries(noLimitStopItems({ ...facts, capUsd: null }))["The deployment's own cap"], /none is set here$/);
  assert.match(Object.fromEntries(noLimitStopItems({ ...facts, dayJobs: undefined }))["The day's windows"], /not known here$/);
  const lines = noLimitConfirmLines({ turns: true, dollars: true, facts });
  assert.deepEqual(lines, [
    "Turns: no limit. A run goes on until it is done, idle for 15 minutes, or stopped. No stall limit and no time limit is set.",
    "Dollars: no limit of its own. The deployment's $10.00 a run still applies (PI_MAX_COST_USD).",
    "On a plan its window still ends it, and the reserve an operator kept.",
    "No further run starts past the day's windows: 200 jobs, 40M tokens, $25.00.",
    "Stop still ends it, at any time.",
  ]);
  assert.match(noLimitConfirmLines({ dollars: true, facts: { ...facts, capUsd: null } })[0], /a job is refused before it starts, since a window needs a cap to hold/);
  assert.deepEqual(noLimitConfirmLines({ facts }), [], "nothing lifted, nothing said");
  // The settings overlay over .env, as the worker reads them: the cap for one run, and the day's dollars and jobs.
  assert.deepEqual([noLimitFacts({ PI_MAX_COST_USD: "10" }, { maxCostUsd: "4" }).capUsd, noLimitFacts({ PI_DAILY_CAP: "200" }, { dailyCap: 50 }).dayJobs, noLimitFacts({ PI_MAX_COST_USD: "10" }, {}).capUsd], ["4.00", 50, "10.00"]);
});

test("a paid Confirm of a job whose automation lifted its dollar cap says the deployment's still holds it, and what still stops it", async () => {
  const { reserveText } = await import("../src/console/actions.mjs");
  const { estimateReserve } = await import("../src/read-model.mjs");
  assert.equal(estimateReserve({ maxCostUsd: "none" }, { env: { PI_MAX_COST_USD: "10" } }).noLimit, true);
  assert.equal(estimateReserve({ maxCostUsd: "5.00" }, { env: { PI_MAX_COST_USD: "10" } }).noLimit, undefined, "a number is no lifted cap");
  const held = reserveText(estimateReserve({ maxCostUsd: "none", provider: "openrouter", model: "qwen/qwen3-coder" }, { env: { PI_MAX_COST_USD: "10" } }));
  assert.match(held, /^It holds 1 job slot and \$10\.00 \(this deployment's cap, PI_MAX_COST_USD\) in each dollar window that applies, until it settles\. Its automation has No limit/);
  assert.match(held, /What can still stop it: that \$10\.00, a plan's window, the idle limit, the stall and time limits where they are set, and Stop\.$/);
  assert.match(reserveText(estimateReserve({ maxCostUsd: "none", provider: "openrouter", model: "qwen/qwen3-coder" }, { env: {} })), /^It holds 1 job slot\. Its automation has No limit, and this deployment sets no cap for one run/);
});

test("a run with no turn limit says No limit on its page, its turns taken and never of a number, with what could still stop it", async () => {
  const { runNoLimit } = await import("../src/console/panels/run.mjs");
  const record = { jobId: "gh-1", outcome: "completed", maxTurns: "none", turns: 74, tokens: { cost: 3.12, costCapMicros: 10_000_000 }, limits: { idleMinutes: 15, stallMinutes: 0, maxMinutes: null } };
  const text = String(runNoLimit({ role: "operator", data: { run: { record } } }) ?? "");
  assert.match(text, /A run with No limit/);
  assert.match(text, /74, No limit/);
  // The cap it ran under, whose it was not said: with its own cap kept that may be its automation's, never PI_MAX_COST_USD's.
  assert.match(text, /The cap it ran under<\/b>: \$10\.00 a run</);
  assert.doesNotMatch(text, /PI_MAX_COST_USD/);
  assert.equal(runNoLimit({ role: "operator", data: { run: { record: { ...record, maxTurns: 40 } } } }), null, "a number draws no card");
  // A run that lifted only its dollar cap (the record's word): its turns of their number, and the deployment's cap it ran under.
  const dollars = String(runNoLimit({ role: "operator", data: { run: { record: { ...record, maxTurns: 40, maxCostUsd: "none" } } } }) ?? "");
  assert.match(dollars, /A run with No limit/);
  assert.match(dollars, /74 of 40/);
  assert.match(dollars, /\$3\.12, No limit of its own/);
  assert.match(dollars, /Its turn limit<\/b>: 40 turns/);
  assert.match(dollars, /\$10\.00 a run, the deployment&#39;s \(PI_MAX_COST_USD\): its own is lifted/);
  const uncapped = String(runNoLimit({ role: "operator", data: { run: { record: { ...record, maxCostUsd: "none", tokens: { cost: 1 } } } } }) ?? "");
  assert.match(uncapped, /none, so dollars show with no cap beside them/);
});
