import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { TRIGGERS_FILE_VERSION, TRIGGER_RUN_FIELD_VERSIONS, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { EDIT_CALM_WORDS, editLineIds, editLines, takes } from "../src/console/panels/automation-edit-calm.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { CARD_FIELDS, PAGE_RUN_FIELDS } from "../src/trigger-edit-core.mjs";
import { GRANT, NOW, drawAutomation } from "./helpers/automation-page-goldens.mjs";
import { noLimitFacts } from "../src/no-limit-words.mjs";
import { editOf, lineOf } from "./helpers/edit-lines.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";

// Issue #1710: an automation's Edit tab has a line for every setting it can have, and none is lost, in the file's own names.

const HEALTH = { "web-health": { project: "web", health: { intervalMinutes: 60, targets: [{ id: "main-green", measure: "ci-red-hours", repo: "github:acme/web", max: 24 }] } } };
const github = (over = {}) => ({ kind: "github", flow: "fix", ...over });
const cron = (id) => ({ type: "cron", id, pattern: "0 2 * * *" });
/** One automation of each kind, as small as the loader takes it. */
const KINDS = Object.freeze({
  label: { on: { type: "label", any: ["pi:x"] }, run: github() },
  comment: { on: { type: "comment", phrase: "@px" }, run: github() },
  pull: { on: { type: "pull_request", action: ["opened"] }, run: github() },
  issue: { on: { type: "issue", action: ["closed"] }, run: github() },
  labelCommand: { on: { type: "label", any: ["pi:c"] }, run: { kind: "github", command: "go" } },
  folder: { on: cron("a-folder"), run: { kind: "local", folder: "/srv/x", flow: "tidy", task: "Do it." } },
  folderCommand: { on: cron("a-command"), run: { kind: "local", folder: "/srv/x", command: "go" } },
  repository: { on: cron("a-repo"), run: github({ repository: "acme/web", task: "Do it." }) },
  merge: { on: { type: "after_merge", id: "a-merge", paths: ["src/**"] }, run: github({ repository: "acme/web", flow: "smoke", task: "Test it.", main: { proof: "skill" } }) },
  eventCommand: { on: { type: "label", id: "a-local", any: ["pi:l"], forge: "github" }, run: { kind: "local", folder: "/srv/x", command: "go", worker: "mini1" } },
});
const REFS = ["anthropic/claude-haiku-4-5", "openai/gpt-5.2"];
/** A value of each field, and what the loader wants beside it. */
const VALUES = Object.freeze({
  agent: ["pi"], image: ["pi-job:9"], skillsDir: ["/srv/skills"], secrets: [{ A_B: "op://a/b/c" }], secretFiles: [{ A_B_FILE: "op://a/b/c" }], secretsProfile: ["ci", { secrets: { A_B: "op://a/b/c" } }], secretBundle: [false],
  resume: [true], awaitInput: [true, { resume: true }], pauseHours: [4, { resume: true, awaitInput: true }], waitFor: [[{ after: "2027-09-01T09:00:00Z" }]], replicas: [2], instructions: ["Be brief."], task: ["Do that."], github: [true],
  mayMerge: [true], portfolio: [true], proposeViews: [true], proposeNotes: [true], knowledge: [true], healthRepair: [{ project: "web" }], locks: [["web"]], requires: [["gpu"]], worker: ["mini1"], thinkingLevel: ["low"],
  gates: [["protected-change"], { resume: true }], gateTimeout: [3, { resume: true, gates: ["protected-change"] }], gateBudgetRaiseUsd: ["3", { resume: true, gates: ["budget-raise"], maxCostUsd: "1" }],
  idleTimeoutMinutes: [5], stallTimeoutMinutes: [5], maxMinutes: [5], privateEndpoints: [["ollama"]], council: [false], retainSandbox: [false], review: [{ flow: "review" }], followUp: [{ mode: "off" }], quotaReserve: [true], planCredit: [true, { maxCostUsd: "1" }],
  logins: [{ openai: "two" }], egress: [{ allow: ["a.dev"] }], backend: ["podman"], maxTurns: [5], memory: ["1g"], cpus: [1], progress: [true], statusComment: [true], steer: [true], recover: [true],
  provider: ["openai", { model: "gpt-5.2" }], model: ["gpt-5.2", { provider: "openai" }], maxCostUsd: ["1"], maxSubscriptionUsd: ["1"], models: [REFS, { provider: "openai", model: "gpt-5.2" }], fallbackModels: [["openai/gpt-5.2"], { provider: "anthropic", model: "claude-haiku-4-5" }],
  auxiliaryModels: [["openai/gpt-5.2"], { provider: "anthropic", model: "claude-haiku-4-5", models: REFS, maxCostUsd: "1" }], modelSelection: [{ strategy: "random", candidates: REFS }],
  mcp: [["linear"]], packages: [false], excludeTools: [["bash"]], excludeExtensions: [["pi-x"]], excludeExtensionTools: [["look"]], onlyWhenOff: [{ source: "web-health", target: "main-green" }], repositoryLock: [{ byRepo: { "github:acme/web": "web" }, default: "rest" }],
});
const refusalOf = (entries) => { try { parseTriggersDocument(JSON.stringify({ version: TRIGGERS_FILE_VERSION, watchSources: HEALTH, triggers: entries }), "triggers.json"); return null; } catch (error) { return error.message; } };
const withField = (kind, key) => { const [value, beside = {}] = VALUES[key]; return { on: KINDS[kind].on, run: { ...KINDS[kind].run, ...beside, [key]: value } }; };
/** The row as the reader hands it, as far as the rule of a kind asks. */
const rowOf = ({ on, run }) => ({ type: on.type, runKind: run.kind, command: run.command, repository: run.repository, folder: run.folder, forge: "github", flow: run.flow, action: on.action });

/** The Edit tab of each entry in `entries`, one file for all. The story has four rows of its own before them. */
async function pages(entries, over = {}) {
  const out = [];
  for (let i = 0; i < entries.length; i++) out.push(await drawAutomation({ page: "trigger-edit", index: 4 + i, file: { more: entries, sources: HEALTH }, ...over }));
  return out;
}
/** Each line of a page: its name after `wae-`, the fields it is of, and whether the file sets it. */
const linesOf = (page) => [...editOf(page).matchAll(/<li data-line="(here|else)" data-find="([^"]*)"[^>]*>\s*<(?:details|div|a)[^>]* id="wae-([a-z]+)"/g)].map(([, set, find, id]) => ({ id, here: set === "here", keys: find === "" ? [] : find.split(" ") }));

// ---- which kind can have what ---------------------------------------------------------------------------------------------------------

/** What the loader takes and nothing would do anything with, so the page offers no line for it. */
const TAKEN_AND_IDLE = Object.freeze({ task: ["label", "comment", "pull", "issue", "labelCommand"], github: ["label", "comment", "pull", "issue", "labelCommand"], proposeViews: ["labelCommand", "folderCommand", "eventCommand"] });

test("each kind of automation is offered the settings the loader takes from it, and no other", () => {
  for (const [kind, entry] of Object.entries(KINDS)) assert.equal(refusalOf([entry]), null, kind);
  const wrong = [];
  for (const key of ["resume", "awaitInput", "pauseHours", "instructions", "gates", "gateTimeout", "gateBudgetRaiseUsd", "recover", "waitFor", "statusComment", "replicas", "mayMerge", "task", "steer", "council", "knowledge", "proposeNotes", "proposeViews", "healthRepair", "review", "portfolio", "github", "retainSandbox", "onlyWhenOff", "worker"]) {
    for (const kind of Object.keys(KINDS)) {
      const entry = withField(kind, key), refused = refusalOf([entry]), offered = takes(rowOf(KINDS[kind]), key);
      if (offered && refused !== null) wrong.push(`${key} is offered on ${kind}: ${refused}`);
      if (!offered && refused === null && !(TAKEN_AND_IDLE[key] ?? []).includes(kind)) wrong.push(`${key} is taken on ${kind} and has no line`);
      if (offered && (TAKEN_AND_IDLE[key] ?? []).includes(kind)) wrong.push(`${key} is offered on ${kind}, and named here as idle`);
    }
  }
  assert.deepEqual(wrong, []);
});

// ---- every field has a line -----------------------------------------------------------------------------------------------------------

/** Fields said elsewhere on the page or by another line's words, each with where. */
const SAID_ELSEWHERE = Object.freeze({ kind: "the sentence under its name", whilePaused: "Shares a lock", modelPool: "Draws from", pool: "Draws from" });
/** Rows that together set every field, each where it does something. */
const SETS = Object.freeze([
  ["label", ["agent", "image", "skillsDir", "resume", "awaitInput", "pauseHours", "waitFor", "locks", "requires", "thinkingLevel", "gates", "gateTimeout", "council", "review", "knowledge", "proposeNotes", "proposeViews", "quotaReserve", "logins", "egress", "backend", "maxTurns", "memory", "cpus", "progress", "statusComment", "steer", "maxMinutes", "idleTimeoutMinutes", "stallTimeoutMinutes", "instructions", "mayMerge", "privateEndpoints"]],
  ["label", ["auxiliaryModels", "provider", "model", "models", "maxCostUsd", "maxSubscriptionUsd", "planCredit", "mcp", "packages", "excludeTools", "excludeExtensions", "excludeExtensionTools"]],
  ["label", ["secrets", "secretFiles", "secretsProfile", "secretBundle"]], ["label", ["fallbackModels"]], ["label", ["modelSelection"]], ["label", ["replicas"]], ["label", ["healthRepair"]], ["label", ["recover"]], ["label", ["followUp"]], ["label", ["repositoryLock"]], ["label", ["gateBudgetRaiseUsd"]],
  ["folder", ["portfolio", "github", "onlyWhenOff", "worker", "task"]], ["folderCommand", ["retainSandbox"]],
]);
const setRow = ([kind, keys]) => keys.reduce((entry, key) => { const more = withField(kind, key); return { on: entry.on, run: { ...entry.run, ...more.run } }; }, KINDS[kind]);

/** The names docs/triggers.md gives after `run.`, and the ones its list of optional fields opens with. */
function documented() {
  const text = readFileSync(new URL("../../docs/triggers.md", import.meta.url), "utf8");
  const part = text.slice(text.indexOf("## Optional `run` fields"), text.indexOf("## Allowing a job to land its change"));
  assert.ok(part.length > 1000, "the list of optional fields is where this test looks for it");
  return new Set([...[...text.matchAll(/`run\.([a-z][A-Za-z]+)/g)].map((m) => m[1]), ...[...part.matchAll(/^- `"([a-z][A-Za-z]+)"/gm)].map((m) => m[1]), ...Object.keys(TRIGGER_RUN_FIELD_VERSIONS), ...CARD_FIELDS, ...PAGE_RUN_FIELDS]);
}

test("every setting of the triggers file has a line, which is found by the file's name for it and is bold where the file sets it", async () => {
  const entries = SETS.map(setRow);
  assert.equal(refusalOf(entries), null);
  const drawn = await pages(entries), found = new Set(), wrong = [];
  for (const [i, [kind, keys]] of SETS.entries()) {
    const lines = linesOf(drawn[i]);
    for (const line of lines) for (const key of line.keys) found.add(key);
    for (const key of keys) {
      const line = lines.find((l) => l.keys.includes(key));
      if (line === undefined) wrong.push(`run.${key} on ${kind} has no line`);
      else if (!line.here) wrong.push(`run.${key} on ${kind} is set, and ${line.id} says it is not`);
    }
  }
  assert.deepEqual(wrong, []);
  for (const page of await pages([KINDS.merge, KINDS.repository, KINDS.folderCommand])) for (const line of linesOf(page)) for (const key of line.keys) found.add(key);
  // The roadmap's two are only drawn where they are set.
  const lost = [...documented()].filter((key) => !found.has(key) && !Object.hasOwn(SAID_ELSEWHERE, key) && !["roadmap", "roadmapDrive"].includes(key));
  assert.deepEqual(lost, [], "a field no line has: give it one, or say here where the page says it");
});

test("a line that is not set here is grey and says the value that counts, and nothing set here is said to be", async () => {
  const [page] = await pages([KINDS.label]);
  const here = linesOf(page).filter((l) => l.here).map((l) => l.id);
  assert.deepEqual(here, ["starts", "does"]);
  const line = lineOf(page, "paid");
  assert.match(line, /<small data-setting-value>\$8\.00<\/small>/, "the deployment's cap");
  assert.match(lineOf(page, "turns"), /<small data-setting-value>30<\/small>/);
  // The smaller of its own and the deployment's is the one that stops a run.
  const [high, low] = await pages([setRow(["label", ["maxCostUsd"]]), { ...KINDS.label, run: github({ maxCostUsd: "50" }) }].reverse());
  assert.match(lineOf(high, "paid"), /<small data-setting-value>\$8\.00<\/small>/, "a higher limit of its own does not raise the deployment's");
  assert.match(lineOf(low, "paid"), /<b data-setting-value>\$1\.00<\/b>/);
});

// ---- who reads what ------------------------------------------------------------------------------------------------------------------

test("a viewer reads each line and gets no control; an agent's line that lacks a part says so, and no key's name is on any page", async () => {
  const entries = SETS.slice(0, 3).map(setRow);
  for (const role of ["viewer", "agent"]) for (const page of await pages(entries, { role })) {
    const tab = editOf(page);
    assert.equal(tab.match(/.{0,200}(?:<form|<select|<textarea|data-enable).{0,80}/s)?.[0] ?? null, null, role);
    assert.ok(!page.includes("A_B") && !page.includes("op://"), role);
  }
  const [agent] = await pages(entries, { role: "agent" });
  assert.match(editOf(agent), /not shown/);
  assert.ok(!editOf(agent).includes("Be brief."), "an agent is not told the instructions");
});

test("on a console that only reads an operator still opens what the lines say, with no way to change it", async () => {
  const row = setRow(SETS[0]);
  const [page, keyed] = await pages([{ on: row.on, run: { ...row.run, ...setRow(SETS[1]).run } }, setRow(SETS[2])], { readOnly: true });
  const tab = editOf(page);
  assert.match(lineOf(keyed, "keys"), /Read with the profile.*\bci\b/s);
  assert.doesNotMatch(tab, /<form|data-enable/);
  for (const [name, words] of [["reach", "a.dev"], ["draws", REFS[1]]]) assert.ok(lineOf(page, name).includes(words), name);
  assert.ok(tab.includes("Be brief."));
});

test("a command's jobs get what the file says: its lines are read, and its name and its limits are changed", async () => {
  const [page] = await pages([KINDS.folderCommand]);
  assert.ok(editOf(page).replaceAll("&#39;", "'").includes(EDIT_CALM_WORDS.command));
  for (const name of ["draws", "thinking", "ask"]) assert.equal(lineOf(page, name), null, name);
  assert.match(lineOf(page, "paid"), /name="maxCostUsd"/);
  assert.doesNotMatch(lineOf(page, "keys"), /<form|<textarea/);
});

// ---- the page in a browser --------------------------------------------------------------------------------------------------------------

const visible = (w) => [...w.document.querySelectorAll("[data-line]")].filter((el) => el.hidden !== true);
const click = (el) => el.dispatchEvent(new Event("click", { bubbles: true }));

test("the chips and Find a setting leave the lines asked for; none found is said, and a panel with no line left is gone", async () => {
  const [page] = await pages([setRow(SETS[0])]);
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/triggers/4/edit" });
  const top = w.document.querySelector("[data-lines-top]"), all = visible(w).length;
  assert.equal(top.hidden, false);
  const chip = (show) => top.querySelector(`[data-lines-show="${show}"]`), counted = (show) => Number(/(\d+)\s*$/.exec(chip(show).textContent)[1]);
  click(chip("here"));
  assert.equal(chip("here").getAttribute("aria-pressed"), "true");
  assert.equal(visible(w).length, counted("here"), "the chip counts what it shows");
  assert.ok(visible(w).every((el) => el.getAttribute("data-line") === "here"));
  click(chip("else"));
  assert.equal(visible(w).length, counted("else"));
  click(chip("all"));
  assert.equal(visible(w).length, all);
  const find = top.querySelector("input"), none = top.querySelector("[data-lines-none]");
  const ask = (words) => { find.value = words; find.dispatchEvent(new Event("input", { bubbles: true })); };
  ask("gateBudget");
  assert.deepEqual(visible(w).map((el) => el.querySelector("[id]").id), ["wae-raise"], "by the file's name");
  assert.equal(w.document.getElementById("p-waec-spend").hidden, true);
  assert.equal(none.hidden, true);
  ask("nothing has this name");
  assert.equal(visible(w).length, 0);
  assert.equal(none.hidden, false);
  ask("");
  assert.equal(visible(w).length, all);
  assert.equal(w.document.getElementById("p-waec-spend").hidden, false);
});

test("a refusal under a line that Find a setting hid shows every line again, with that one open", async () => {
  const [page] = await pages([{ ...KINDS.label, run: github({ maxTurns: 40 }) }]);
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/triggers/4/edit" });
  const all = visible(w).length, field = w.document.querySelector('[name="maxTurns"]'), line = w.document.getElementById("wae-turns"), find = w.document.querySelector("[data-lines-top] input");
  field.value = "lots";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  find.value = "gateBudget";
  find.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(line.closest("[data-line]").hidden, true);
  w.submit(w.document.getElementById("wae-edit"));
  await w.fetch.open("/api/act/trigger-environment-edit/preview").answer(400, { refusal: "run.maxTurns must be a whole number", field: "maxTurns" });
  assert.equal(visible(w).length, all, "no line stays hidden");
  assert.equal(line.closest("[data-line]").hidden, false);
  assert.equal(line.open, true);
  assert.equal(line.querySelector('[data-field-error="maxTurns"]').hidden, false);
});

test("No limit is one value with its box: ticked empties it, and typing in the box takes the tick away", async () => {
  const [page] = await pages([{ ...KINDS.label, run: github({ maxTurns: "none" }) }]);
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/triggers/4/edit" });
  const field = w.document.querySelector('[name="maxTurns"]'), tick = w.document.querySelector('[data-gets-nolimit="maxTurns"]'), said = () => w.document.querySelector("[data-setting-words]").textContent.trim();
  assert.equal(tick.checked, true);
  field.value = "40";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(tick.checked, false);
  assert.equal(said(), "Turns: no limit to 40.");
});

// ---- what was not read, and what is held elsewhere ----------------------------------------------------------------------------------

test("what the deployment says is not known where it was not read, never no and never no limit", async () => {
  // The real reader always fills its defaults in: what says that the limits were read is `limits`.
  const filled = await drawAutomation({ page: "trigger-edit", index: 1, file: { run: {} }, beside: { triggerEditor: () => ({ defaults: { maxTurns: 30, maxCostUsd: "no per-job dollar cap" }, limits: undefined }) } });
  assert.match(lineOf(filled, "turns"), /<small data-setting-value>not known<\/small>/);
  const refused = await drawAutomation({ page: "trigger-edit", index: 1, file: { run: {} }, beside: { triggerEditor: () => ({ defaults: { maxTurns: 30, maxCostUsd: "abc" }, limits: { ...noLimitFacts({}, {}), capUsd: undefined } }) } });
  assert.match(lineOf(refused, "paid"), /at most \$5\.00.*placeholder="the deployment&#39;s".*The deployment&#39;s own limit could not be read\./s);
  assert.doesNotMatch(lineOf(refused, "paid"), /placeholder="no limit"|A pool that mixes plans and keys needs a number/);
  const page = await drawAutomation({ page: "trigger-edit", index: 1, file: { run: {} }, beside: { triggerEditor: () => null }, state: { change: (s) => { s.scopedLimits = { unreadable: "EACCES" }; } } });
  for (const name of ["steer", "steps", "recover", "turns", "venue", "minutes", "idle", "stall"]) assert.match(lineOf(page, name), /<small data-setting-value>not known<\/small>/, name);
  assert.doesNotMatch(lineOf(page, "paid"), /none is set here|A pool that mixes/);
  assert.match(lineOf(page, "paid"), /could not be read/);
});

test("its project's limit is not known where the limits could not be read, and its project's keys are named where a bundle has them", async () => {
  const { editGets, editWhen } = await import("../src/console/panels/automation-edit-calm.mjs");
  const t = { type: "label", index: 0, any: ["pi:x"], forge: "github", flow: "fix", runKind: "github" };
  const view = (snapshot, role = "operator") => ({ role, now: NOW, page: "trigger-edit", query: { index: 0 }, data: { snapshot: { triggers: { triggers: [t] }, projects: { projects: [{ id: "web" }] }, pauseWindows: { windows: [] }, ...snapshot }, triggerDetail: { trigger: t, history: [{ jobId: "gh-1", project: "web", target: "acme/web#1", kind: "github" }] } } });
  const atOnce = (limits) => lineOf(String(editWhen(view({ scopedLimits: limits }))), "atonce");
  for (const limits of [{ unreadable: "EACCES" }, { invalid: "bad" }, undefined]) assert.match(atOnce(limits), /not known/, JSON.stringify(limits));
  assert.match(atOnce({ missing: true }), /no limit/);
  assert.match(atOnce({ limits: [{ scope: "project:web", concurrent: 2 }] }), /2, web's limit|2, web&#39;s limit/);
  const keys = (bundles, role) => lineOf(String(editGets(view({ secretBundles: bundles }, role))), "keys");
  const web = { bundles: [{ id: "web-env", project: "web" }, { id: "api-env", project: "api" }] };
  assert.match(keys(web), /web-env, its project/);
  assert.match(keys(web, "viewer"), /its project/);
  assert.doesNotMatch(keys(web, "viewer"), /web-env|has none/);
  assert.match(keys({ bundles: [web.bundles[1]] }), /web has none/);
  assert.doesNotMatch(keys({ unreadable: "EACCES" }), /has none|no project has any/);
  const { data, ...rest } = view({}), gone = lineOf(String(editGets({ ...rest, data: { ...data, snapshot: null, files: { triggers: { triggers: [t] } } } })), "keys");
  assert.doesNotMatch(gone ?? "", /has none|no project has any/);
  const { editWhere } = await import("../src/console/panels/automation-edit-calm.mjs");
  const size = (over) => lineOf(String(editWhere(view(over))), "size");
  assert.match(size({ defaultSize: { cpuCenti: 200 } }), /<small data-setting-value>not known and 2/);
  assert.match(size({ defaultSize: { memMiB: 8192 } }), /8 GiB and CPUs not known/);
});

test("a page that leads to a line knows which there are: the same with the forms and without them", async () => {
  for (const kind of Object.keys(KINDS)) {
    const { on, run } = KINDS[kind], t = { ...rowOf({ on, run }), index: 0 };
    const view = { role: "operator", now: NOW, page: "trigger", query: { index: 0 }, data: { snapshot: { triggers: { triggers: [t] }, projects: { projects: [] } }, triggerDetail: { trigger: t, history: [] } } };
    const ids = [...editLineIds(view)], drawn = Object.values(editLines(view).groups).flat().map((row) => row.id);
    assert.deepEqual(ids.sort(), drawn.sort(), kind);
    assert.equal(ids.includes("wae-review"), ["label", "repository", "issue"].includes(kind), kind);
  }
});

test("a field whose form is its JSON starts as the file has it, for an operator alone", async () => {
  const page = await drawAutomation({ page: "trigger-edit", index: 1, file: { grant: GRANT } }), line = lineOf(page, "merging");
  assert.match(line, /name="key" value="mergeGrant"/);
  const held = /<textarea[^>]*>([^<]*)<\/textarea>/.exec(line)[1].replace(/&quot;|&#34;/g, '"');
  assert.deepEqual(JSON.parse(held), JSON.parse(JSON.stringify(GRANT)));
  assert.doesNotMatch(lineOf(await drawAutomation({ page: "trigger-edit", index: 1, role: "viewer", file: { grant: GRANT } }), "merging"), /textarea/);
  // Without the file's own words it is kept as it is, and no empty box offers to take it away.
  const { editDoes } = await import("../src/console/panels/automation-edit-calm.mjs");
  const t = { type: "cron", index: 0, id: "tidy", pattern: "0 2 * * *", folder: "/srv/x", flow: "tidy", runKind: "local", onlyWhenOff: "web-health, main-green" };
  const view = (entry) => ({ role: "operator", now: NOW, page: "trigger-edit", query: { index: 0 }, session: { role: "operator" }, data: { snapshot: { triggers: { triggers: [t] } }, triggerDetail: { trigger: t, history: [] }, triggerGets: { pageDigest: "d".repeat(64), trigger: t }, ...(entry === null ? {} : { triggerEntryJson: entry }) } });
  assert.doesNotMatch(lineOf(String(editDoes(view(null))), "target"), /name="key"/);
  assert.match(lineOf(String(editDoes(view({ onlyWhenOff: '{"source":"web-health"}' }))), "target"), /value="\{(?:&quot;|&#34;)source/);
});

test("issue #1773: Keys counts a key and a key file once each, on a row the triggers file's own read makes", async () => {
  const own = (over) => ({ ...KINDS.label, run: github({ secretsProfile: "ci", ...over }) });
  const ref = "op://a/b/c";
  const [file, both, keys] = await pages([own({ secretFiles: { A_FILE: ref } }), own({ secrets: { A: ref, B: ref }, secretFiles: { C_FILE: ref } }), own({ secrets: { A: ref } })]);
  assert.match(lineOf(file, "keys"), /<b data-setting-value>1 of its own/);
  assert.match(lineOf(both, "keys"), /<b data-setting-value>3 of its own/);
  assert.match(lineOf(keys, "keys"), /<b data-setting-value>1 of its own/);
});

test("issue #1773: an agent's page does not answer for a raise or a wait that its read leaves out", async () => {
  const entries = [{ ...KINDS.label, run: github({ gates: ["budget-raise"], gateTimeout: 3, gateBudgetRaiseUsd: "5", maxCostUsd: "1", resume: true, waitFor: [{ after: "2027-01-01T00:00:00.000Z" }, { profile: "jira" }] }) }, KINDS.label];
  assert.equal(refusalOf(entries), null);
  const [set, bare] = await pages(entries, { role: "agent" });
  for (const page of [set, bare]) for (const id of ["raise", "waits"]) {
    assert.match(lineOf(page, id), /not shown/, id);
    assert.doesNotMatch(lineOf(page, id), /asks for none|undefined|nothing/, id);
  }
  const [mine] = await pages(entries, { role: "viewer" });
  assert.match(lineOf(mine, "raise"), /up to \$5/);
  assert.match(lineOf(mine, "waits"), /the check jira/);
});

test("an agent's read has no weights, so its own pool is counted and never drawn as equal shares", async () => {
  const { editModel } = await import("../src/console/panels/automation-edit-calm.mjs");
  const t = { type: "label", index: 0, any: ["pi:x"], forge: "github", flow: "fix", runKind: "github", modelSelection: { kind: "random", candidates: ["openai/gpt-5.5", "anthropic/claude-sonnet-5-5"] } };
  const at = (role) => String(editModel({ role, now: NOW, page: "trigger-edit", query: { index: 0 }, data: { snapshot: { triggers: { triggers: [t] } }, triggerDetail: { trigger: t, history: [] } } }));
  assert.match(at("agent"), /2 models, and their shares are not in this read/);
  assert.doesNotMatch(at("agent"), /50%/);
});

test("more than one try side by side is set here, one try is not", async () => {
  const [one, two] = await pages([KINDS.label, { ...KINDS.label, run: github({ replicas: 2 }) }]);
  assert.match(lineOf(one, "replicas"), /<small data-setting-value>1<\/small>/);
  assert.match(lineOf(two, "replicas"), /<b data-setting-value>2<\/b>/);
});
