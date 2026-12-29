// What a trigger's jobs get, on its page (issue #800, the TriggerEnvironment card until #1359; an automation's Edit tab, the
// WorkAutomationEdit card, since): the real page over a real triggers file, the real script over that page's own markup, and the
// real planner on what the script sends.
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { buildHostLoads, hostLoadsKey } from "@edgehero/pi-dispatch/host-loads";
import { JOB_IDLE_MINUTES_DEFAULT, JOB_STALL_MINUTES_DEFAULT } from "@edgehero/pi-dispatch/job-limit-rules";
import { agentReadProjection } from "../src/agent-read.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { PAGES, loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { EDIT_FIELDS, HAND_FIELDS } from "../src/console/panels/trigger.mjs";
import { EDIT_WORDS } from "../src/console/panels/automation-edit.mjs";
import { EDIT_CALM_WORDS } from "../src/console/panels/automation-edit-calm.mjs";
import { readHostLoadsView } from "../src/host-loads-view.mjs";
import { readTriggerEditor } from "../src/read-model.mjs";
import { wordsText } from "../src/loaded-words.mjs";
import { CARD_FIELDS, triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { createTriggerEnvironmentActions } from "../src/trigger-environment-plans.mjs";
import { TRIGGER_GETS_WORDS as W, readTriggerGetsEntry, triggerGetsOf } from "../src/trigger-gets-view.mjs";
import { editOf, lineOf } from "./helpers/edit-lines.mjs";
import { recordThroughPipeline } from "./helpers/loaded-pipeline.mjs";
import { HOST_LOADS, LOADED_SAMPLES as S } from "./helpers/loaded-samples.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { GETS_ENTRY, GETS_HOST_ENV, GETS_MCP_JSON, TRIGGER_GETS_PATH, fileOnlyFs, getsFile, getsHostLoads, triggerGetsPage } from "./helpers/trigger-gets-goldens.mjs";

const NOW = Date.parse("2026-11-04T12:00:00Z");
const HOUR = 3_600_000;
const COMMENT = Object.freeze({ index: 2, type: "comment", flow: "fix", packages: true, forge: "github" });
const wordsOf = (parts) => wordsText(parts);
const VIEWER_SESSION = Object.freeze({ name: "watcher", role: "viewer" });
const panelOf = (page, id) => {
  const at = page.indexOf(`<section id="${id}" data-panel>`);
  assert.ok(at >= 0, `the page draws ${id}`);
  return page.slice(at, page.indexOf("</section>", at));
};
const textOf = (markup) => markup.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const namesIn = (markup) => [...markup.matchAll(/\bname="([^"]+)"/g)].map((m) => m[1]);

/** What the hosts published, each written by the real builder and read back by the real reader beside what its host beats out. */
async function published(hosts, { live = Object.keys(hosts) } = {}) {
  const strings = new Map(Object.entries(hosts).filter(([, row]) => row !== null && typeof row === "object").map(([name, row]) => [hostLoadsKey(name), JSON.stringify(buildHostLoads({ at: NOW - HOUR, every: 24, by: { uid: 1000, worker: true }, ...row }))]));
  for (const [name, row] of Object.entries(hosts)) if (typeof row === "string") strings.set(hostLoadsKey(name), row);
  const redis = { smembers: async () => Object.keys(hosts), mget: async (...keys) => keys.map((key) => strings.get(key) ?? null) };
  return readHostLoadsView(redis, { now: () => NOW, readHosts: async () => ({ hosts: live.map((name) => ({ name, image: "pi-job:4.3.1", piVersion: "1.5.0" })) }) });
}
const pills = async (hosts, trigger = COMMENT, options = {}) => Object.fromEntries(triggerGetsOf({ trigger, hostLoads: await published(hosts, options), liveHosts: options.live ?? Object.keys(hosts) }).pills.map((pill) => [pill.name, pill.word]));

/** The quote under each row, for a real record, beside a file that says something else. */
function quoted(record, trigger = COMMENT) {
  const out = triggerGetsOf({ trigger, records: [record], hostLoads: null, liveHosts: [] });
  return { out, last: Object.fromEntries(Object.entries(out.last).map(([label, parts]) => [label, wordsOf(parts)])), quote: wordsOf(out.quote) };
}

test("the digest is the entry's, from the read that drew the form, in an operator's form alone", async () => {
  const page = await triggerGetsPage();
  const digest = /name="pageDigest" value="([a-f0-9]{64})"/.exec(editOf(page))?.[1];
  assert.equal(digest, triggerEntryDigest(JSON.parse(getsFile()).triggers[2]));
  // A viewer's page and a read-only console's hold no form and no digest, in the page or in what the page was drawn from.
  for (const who of [{ role: "viewer" }, { role: "operator", readOnly: true }]) {
    const seen = await triggerGetsPage(who);
    assert.ok(!seen.includes("pageDigest"), JSON.stringify(who));
    assert.ok(!seen.includes(digest), JSON.stringify(who));
    // Its chips and Find a setting only hide lines; the rest of the tab holds no control.
    const panel = editOf(seen).replace(/<div class="ew-top"[\s\S]*?data-lines-none/, "");
    assert.doesNotMatch(panel, /<(?:input|select|textarea|form|button)\b/, `${JSON.stringify(who)}: no control at all`);
    assert.doesNotMatch(panel, /data-gets-/, JSON.stringify(who));
  }
  const fs = fileOnlyFs(getsFile());
  assert.equal(readTriggerGetsEntry({ triggersPath: TRIGGER_GETS_PATH, index: 2, fs }).pageDigest, undefined, "asked for only when a form is drawn");
  assert.equal(readTriggerGetsEntry({ triggersPath: TRIGGER_GETS_PATH, index: 2, withDigest: true, fs }).pageDigest, digest);
  assert.equal(readTriggerGetsEntry({ triggersPath: TRIGGER_GETS_PATH, index: 9, withDigest: true, fs }), null);
  assert.equal(readTriggerGetsEntry({ triggersPath: "/nowhere", index: 2, withDigest: true, fs }), null);
  assert.equal(readTriggerGetsEntry({ triggersPath: TRIGGER_GETS_PATH, index: 0, withDigest: true, fs: fileOnlyFs(JSON.stringify({ triggers: [null] })) }), null, "a row that is no trigger has nothing to draw");
  // What a viewer's or a read-only console's page is drawn from holds none of it either, whoever draws it next.
  for (const who of [{ role: "viewer" }, { role: "operator", readOnly: true }]) {
    const parsed = parsePageQuery("trigger-edit", "index=2");
    const data = await loadPageData("trigger-edit", parsed.query, { now: () => NOW, env: {}, paths: { triggersPath: TRIGGER_GETS_PATH }, fs, fleet: { snapshot: async () => ({ readAt: NOW, triggers: { triggers: [] }, runs: [] }) }, triggerEditor: () => ({}), pricedModels: () => ["a/b"] }, who);
    assert.ok(data.triggerGets.trigger);
    assert.equal(data.triggerGets.pageDigest, undefined, JSON.stringify(who));
    assert.equal(data.modelChoices, undefined, JSON.stringify(who));
    if (who.role === "viewer") assert.equal(data.triggerEntryJson, undefined, "the grant and its shell line as the file has them are an operator's");
  }
  // And a viewer drawn from an operator's data, which no route does, gets no form.
  const parsedOp = parsePageQuery("trigger-edit", "index=2");
  const operatorData = await loadPageData("trigger-edit", parsedOp.query, { now: () => NOW, env: {}, paths: { triggersPath: TRIGGER_GETS_PATH }, fs, fleet: { snapshot: async () => ({ readAt: NOW, triggers: { triggers: [] }, runs: [] }) }, triggerEditor: () => ({}) }, { role: "operator" });
  assert.ok(operatorData.triggerGets.pageDigest);
  const crossed = String((await renderPage("trigger-edit", { query: parsedOp.query, session: { name: "watcher", role: "viewer" }, data: operatorData })).html);
  assert.ok(!crossed.includes("pageDigest") && !crossed.includes(operatorData.triggerGets.pageDigest));
  // The values beside it are that same read's, not the snapshot's, which can be older.
  const newer = { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, flow: "review" } };
  const raced = await triggerGetsPage({ deps: { fs: fileOnlyFs(getsFile(newer)) } });
  const raceForm = editOf(raced);
  assert.match(raceForm, /name="flow" aria-label="Skill" value="review"/, "the form says what the digest covers");
  assert.ok(raceForm.includes(triggerEntryDigest(JSON.parse(getsFile(newer)).triggers[2])));
});

test("the page is not live, so no redraw refreshes the digest under a person who is editing", () => {
  assert.equal(PAGES.trigger.live, false);
});

test("a page that came from a refused run says a change here is not linked to it, because the banner above says changes are", async () => {
  const fs = fileOnlyFs(getsFile());
  const { readTriggers } = await import("../src/read-model.mjs");
  const snapshot = { readAt: NOW, triggers: readTriggers({ triggersPath: TRIGGER_GETS_PATH, fs }), runs: [], waiting: { rows: [] } };
  const parsed = parsePageQuery("trigger-edit", "index=2&becauseRun=gh-1");
  assert.equal(parsed.query.becauseRun, "gh-1");
  const data = await loadPageData("trigger-edit", parsed.query, { now: () => NOW, env: {}, paths: { triggersPath: TRIGGER_GETS_PATH }, fs, fleet: { snapshot: async () => snapshot }, hostLoads: async () => null, triggerEditor: () => ({}) }, { role: "operator" });
  const page = String((await renderPage("trigger-edit", { query: parsed.query, session: { name: "ops", role: "operator" }, data })).html);
  assert.ok(textOf(editOf(page)).includes(W.notLinked));
  assert.ok(!textOf(editOf(await triggerGetsPage())).includes(W.notLinked));
});

test("with no script the page reads truly and offers no control that does nothing", async () => {
  // Issue #1359: the Edit tab's one form. Every control it reads starts disabled and only the script enables it (`data-enable`),
  // and the bar is hidden until the script shows it.
  const panel = editOf(await triggerGetsPage());
  const form = panel.slice(panel.indexOf('<form class="act" id="wae-edit"'), panel.indexOf("</form>", panel.indexOf('id="wae-edit"')));
  assert.ok(form.length > 0);
  for (const match of panel.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
    if (/type="(?:hidden|search)"/.test(match[0])) continue;
    assert.match(match[0], / disabled/, match[0]);
  }
  assert.match(form, /<div class="ew-bar set-bar" role="status" data-setting-bar hidden>/);
  assert.match(panel, /<div class="ew-top" data-lines-top hidden>/, "nothing would hide a line");
  assert.ok(form.includes(`<noscript><p class="wf-sys__l">${EDIT_WORDS.noScript}</p></noscript>`));
  assert.doesNotMatch(panel, /data-setting-now(?! hidden)|data-setting-done(?! hidden)/, "nothing reads as changed");
  assert.ok(form.includes('<button class="btn btn--ghost" type="reset">Discard</button>'), "Discard is the form's own reset");
  // Nothing inline for the CSP: the handler is the document's, by the form's own attributes.
  assert.doesNotMatch(panel, /\son[a-z]+=|style=|javascript:/);
  assert.match(CONSOLE_SCRIPT, /form\[data-structured="trigger-gets"\]/);
});

test("the browser holds no money or policy: its part of the script compares what was drawn with what is there, and says the server's words", () => {
  const from = CONSOLE_SCRIPT.indexOf("function getsLists");
  const to = CONSOLE_SCRIPT.indexOf("function bodyOf");
  const part = CONSOLE_SCRIPT.slice(from, to);
  assert.ok(from > 0 && to > from);
  assert.doesNotMatch(part, /cap|cost|usd|micro|floor|version|skew|widen|mcp|Math.random|randomInt/i, "no gate or selection rule of the planner's; model keys only serialize the authored mode");
  assert.doesNotMatch(part, /innerHTML|insertAdjacentHTML/, "text alone, from the server's attributes");
});

test("a body the script sends is one the real planner plans, and its Undo puts the file back", async () => {
  const dir = tempDir("pd-800-gets-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), projectsFile: null, globalPiDir: join(dir, "overlay") };
  nodeFs.writeFileSync(paths.triggersPath, getsFile());
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  nodeFs.mkdirSync(paths.globalPiDir);
  nodeFs.writeFileSync(join(paths.globalPiDir, "mcp.json"), JSON.stringify(GETS_MCP_JSON));
  const service = createTriggerEnvironmentActions({ paths, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5-5", ...GETS_HOST_ENV }, now: () => NOW, deploymentDir: dir });
  const before = nodeFs.readFileSync(paths.triggersPath, "utf8");
  const w = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage());
  const form = w.document.querySelector('form[data-action="trigger-environment-edit"]'), main = w.document.getElementById("main");
  const linear = main.querySelector('[data-gets-value="linear"]');
  linear.checked = true;
  linear.dispatchEvent(new Event("change", { bubbles: true }));
  const packages = main.querySelector('[data-gets-flag="packages"]');
  packages.checked = false;
  packages.dispatchEvent(new Event("change", { bubbles: true }));
  w.submit(form);
  const body = w.fetch.calls.at(-1).body;
  const operator = { surface: "console", role: "operator", name: "ops" };
  const planned = await service.preview(body, operator);
  assert.ok(planned.plan, JSON.stringify(planned));
  assert.deepEqual(planned.plan.changes.map((change) => change.key), ["mcp", "packages"]);
  assert.deepEqual(await service.apply(planned, operator), { ok: true });
  const written = JSON.parse(nodeFs.readFileSync(paths.triggersPath, "utf8")).triggers[2].run;
  assert.deepEqual(written.mcp, ["linear"]);
  assert.equal(written.packages, false);
  assert.equal(written.flow, "fix", "a key not sent stands");
  const undone = await service.preview(planned.plan.inverse.body, operator);
  assert.deepEqual(await service.apply(undone, operator), { ok: true });
  assert.equal(nodeFs.readFileSync(paths.triggersPath, "utf8"), before, "byte for byte");
});

test("MCP: each server with what each host says of it, flagged where one lacks it, and the job's own forge on no host's list", async () => {
  const linear = { name: "linear", transport: "http", where: "mcp.example.com", exposure: "codemode", enabled: true, keys: ["LINEAR_API_KEY"] };
  const loads = await published({ a: { mcp: [linear] }, off: { mcp: [{ ...linear, enabled: false }] }, none: { mcp: [] }, silent: null, blind: { mcp: [linear], unread: ["mcp"] } });
  const view = triggerGetsOf({ trigger: { ...COMMENT, mcp: ["linear"] }, hostLoads: loads, liveHosts: ["a", "off", "none", "silent", "blind"] });
  const row = view.mcp.items.find((item) => item.name === "linear");
  assert.equal(row.on, true);
  assert.equal(row.sub, "http · mcp.example.com · codemode · uses LINEAR_API_KEY by name");
  assert.equal(row.tag, "a; off on off; not on none; unknown on silent and blind");
  assert.equal(row.lacks, true);
  assert.equal(view.mcp.items.find((item) => item.name === "forge").tag, "", "no host lacks it: it is the job's own");
  // A forge with no forge server of its own has no such switch, and a local trigger none.
  assert.ok(!triggerGetsOf({ trigger: { ...COMMENT, forge: "forgejo" }, hostLoads: loads, liveHosts: ["a"] }).mcp.items.some((item) => item.name === "forge"));
  assert.ok(!triggerGetsOf({ trigger: { ...COMMENT, forge: null }, hostLoads: loads, liveHosts: ["a"] }).mcp.items.some((item) => item.name === "forge"));
  // Past its cap a list cannot say a server is missing.
  const capped = await published({ wide: { mcp: Array.from({ length: 40 }, (_, at) => ({ ...linear, name: `s${at}` })) } });
  assert.equal(triggerGetsOf({ trigger: { ...COMMENT, mcp: ["linear"] }, hostLoads: capped, liveHosts: ["wide"] }).mcp.items.find((item) => item.name === "linear").tag, "unknown on wide");
  // Two hosts that define one server two ways do not get one sentence, and whether that reaches these jobs depends on whether they name it.
  const differ = await published({ a: { mcp: [linear] }, b: { mcp: [{ ...linear, where: "other.example" }] } });
  assert.equal(triggerGetsOf({ trigger: { ...COMMENT, mcp: ["linear"] }, hostLoads: differ, liveHosts: ["a", "b"] }).mcp.items.find((item) => item.name === "linear").sub, "defined differently by host");
  assert.equal(triggerGetsOf({ trigger: COMMENT, hostLoads: differ, liveHosts: ["a", "b"] }).mcp.items.find((item) => item.name === "linear").sub, "not on for these jobs; turning it on would differ by host");
  const nothing = triggerGetsOf({ trigger: { ...COMMENT, forge: null }, hostLoads: await published({ a: {} }), liveHosts: ["a"] });
  assert.equal(nothing.mcp.none, true);
});

// Issue #1359: the TriggerEnvironment cards this held the planner's words to went with their page, and WorkAutomationEdit draws
// a preview without spelling the planner's lines, so nothing holds them to a card now: what stays is what the planner decides.
test("the planner says what a change does, refuses what it cannot do, and refuses a stale page", async () => {
  const dir = tempDir("pd-800-gets-card-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), projectsFile: null, globalPiDir: join(dir, "overlay") };
  nodeFs.writeFileSync(paths.triggersPath, getsFile());
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  nodeFs.mkdirSync(paths.globalPiDir);
  nodeFs.writeFileSync(join(paths.globalPiDir, "mcp.json"), JSON.stringify(GETS_MCP_JSON));
  const service = createTriggerEnvironmentActions({ paths, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5-5", PI_MAX_COST_USD: "2", ...GETS_HOST_ENV }, now: () => NOW, deploymentDir: dir, readHostLoads: async () => getsHostLoads(), readSkew: async () => ({ rows: [{ jobId: "gh-c9e1", queue: "pi-jobs", field: "mcp" }], incomplete: false }) });
  const operator = { surface: "console", role: "operator", name: "ops" };
  const pageDigest = triggerEntryDigest(GETS_ENTRY);
  const planned = await service.preview({ index: 2, pageDigest, mcp: ["linear"], excludeTools: ["bash"] }, operator);
  assert.ok(planned.summary.includes("The services reading this file use it from their next reload, for the jobs they queue after that."), "a line the preview carries");
  assert.match(planned.plan.undo, /back/, "its Undo puts the trigger back");
  const cost = await service.preview({ index: 2, pageDigest, model: "claude-opus-5-5" }, operator);
  assert.ok(cost.refusal.includes("$2.654295 for a short task's first call"), cost.refusal);
  const excluded = await service.preview({ index: 2, pageDigest, mcp: ["linear"], excludeTools: ["codemode", "tool_search", "mcp__linear__*", "read_mcp_resource"] }, operator);
  assert.ok(excluded.refusal.startsWith("On every host"), excluded.refusal);
  assert.ok(W.lastWay.includes("The preview refuses that where the file alone decides it, and warns where this host’s overlay routes it so"), "the Tools row says how far the check it just ran holds");
  assert.ok(excluded.refusal.includes("Remove the server from"), excluded.refusal);
  // With no deployment's cap in the way, the thin cap previews and says so; and with no key passed, the server warns.
  const elsewhere = createTriggerEnvironmentActions({ paths, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5-5" }, now: () => NOW, deploymentDir: dir });
  const thin = await elsewhere.preview({ index: 2, pageDigest, model: "claude-opus-5-5", maxCostUsd: "2.62144" }, operator);
  assert.ok(thin.plan, JSON.stringify(thin));
  assert.ok(thin.summary.some((line) => line.includes("clears this $2.62144 job cap")), "the thin cap previews and says so");
  const unpassed = await elsewhere.preview({ index: 2, pageDigest, mcp: ["linear"] }, operator);
  const [warning, tail] = unpassed.plan.warnings;
  assert.ok(warning.includes("`run.secrets` is set"), warning);
  assert.ok(typeof tail === "string" && tail.length > 0, "a second warning follows");
  const stale = await service.preview({ index: 2, pageDigest: "a".repeat(64), mcp: ["linear"] }, operator);
  assert.ok(stale.refusal.startsWith("This trigger changed since the page drew it"));
});

test("the trigger editor shares the worker's idle-only defaults and still shows explicit limits", () => {
  const absent = () => { throw Object.assign(new Error("absent"), { code: "ENOENT" }); };
  const fs = { readFileSync: absent, existsSync: () => false, readdirSync: absent, statSync: absent };
  const read = (env) => readTriggerEditor({ paths: { settingsFile: "/none/settings.json", triggersPath: "/none/triggers.json", globalPiDir: "/none/pi" }, env, fs,
    folderSkillsFn: () => ({ skills: [] }), overlaySkillsFn: () => ({ skills: [] }), stagedSkillsFn: () => ({ skills: [] }) }).defaults;
  const defaults = read({});
  assert.equal(defaults.idleTimeoutMinutes, JOB_IDLE_MINUTES_DEFAULT);
  assert.equal(defaults.stallTimeoutMinutes, JOB_STALL_MINUTES_DEFAULT);
  assert.equal(defaults.stallTimeoutMinutes, 0);
  assert.equal(defaults.maxMinutes, "none");
  const explicit = read({ PI_JOB_IDLE_MINUTES: "20", PI_JOB_STALL_MINUTES: "240", PI_JOB_MAX_MINUTES: "90" });
  assert.deepEqual([explicit.idleTimeoutMinutes, explicit.stallTimeoutMinutes, explicit.maxMinutes], [20, 240, 90]);
  assert.equal(read({ PI_JOB_STALL_MINUTES: "0" }).stallTimeoutMinutes, 0);
});

/** A trigger's page for this role, over the real reader of a real file, as `loadPageData` hands each its own copy. */
async function fileShownTo(role, entry) {
  const file = getsFile(entry);
  const fs = fileOnlyFs(file);
  const { readTriggers } = await import("../src/read-model.mjs");
  const snapshot = { readAt: NOW, triggers: readTriggers({ triggersPath: TRIGGER_GETS_PATH, fs }), runs: [], waiting: { rows: [] }, hostBudgets: [] };
  const parsed = parsePageQuery("trigger-edit", "index=2");
  const data = await loadPageData("trigger-edit", parsed.query, { now: () => NOW, env: {}, paths: { triggersPath: TRIGGER_GETS_PATH }, fs, fleet: { snapshot: async () => snapshot }, hostLoads: async () => null, triggerEditor: () => ({ defaults: { backend: "docker", maxCostUsd: "no per-job dollar cap" } }) }, { role });
  const page = String((await renderPage("trigger-edit", { query: parsed.query, session: { name: role, role }, data })).html);
  return { page, data, text: textOf(page).replace(/&lt;/g, "<").replace(/&gt;/g, ">") };
}
const FULL_ENTRY = Object.freeze({ on: { type: "comment", phrase: "@pi please" }, run: { kind: "gitlab", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", maxCostUsd: "1.50", models: ["anthropic/claude-sonnet-5-5"], fallbackModels: ["anthropic/claude-haiku-4-5"], mcp: ["linear"], excludeTools: ["bash", "mcp__linear__*"], excludeExtensions: ["pi-secret-ext"], excludeExtensionTools: ["secret_tool"], packages: false, progress: true, statusComment: true, image: "registry.example/secret image:1", instructions: "Standing words of the operator.", secrets: { SOME_KEY: "op://vault/item" } } });

test("turning the staged packages on over a file's false is planned, takes the key away, and its Undo puts the file back", async () => {
  const entry = { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, packages: false } };
  const dir = tempDir("pd-800-gets-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), projectsFile: null, globalPiDir: join(dir, "overlay") };
  nodeFs.writeFileSync(paths.triggersPath, getsFile(entry));
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  nodeFs.mkdirSync(paths.globalPiDir);
  const service = createTriggerEnvironmentActions({ paths, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5-5", ...GETS_HOST_ENV }, now: () => NOW, deploymentDir: dir });
  const before = nodeFs.readFileSync(paths.triggersPath, "utf8");
  const w = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage({ entry }));
  const form = w.document.querySelector('form[data-action="trigger-environment-edit"]'), main = w.document.getElementById("main");
  const packages = main.querySelector('[data-gets-flag="packages"]');
  assert.equal(packages.checked, false, "the file says false");
  packages.checked = true;
  packages.dispatchEvent(new Event("change", { bubbles: true }));
  w.submit(form);
  const body = w.fetch.calls.at(-1).body;
  assert.equal(body.packages, null);
  const operator = { surface: "console", role: "operator", name: "ops" };
  const planned = await service.preview(body, operator);
  assert.ok(planned.plan, JSON.stringify(planned));
  assert.deepEqual(planned.plan.changes.map((change) => change.key), ["packages"]);
  assert.deepEqual(await service.apply(planned, operator), { ok: true });
  assert.equal(Object.hasOwn(JSON.parse(nodeFs.readFileSync(paths.triggersPath, "utf8")).triggers[2].run, "packages"), false, "the key is gone, not written true");
  const undone = await service.preview(planned.plan.inverse.body, operator);
  assert.deepEqual(await service.apply(undone, operator), { ok: true });
  assert.equal(nodeFs.readFileSync(paths.triggersPath, "utf8"), before, "byte for byte");
});

test("a page that cannot match runs to a row says nothing of its runs, while the run and the queue read fine", async () => {
  const run = { ...S.everything(), jobId: "gh-aaa1" };
  const draw = async (triggers, { snapshot = { readAt: NOW, triggers, runs: [run], waiting: { rows: [] }, hostBudgets: [] }, role = "operator", fs = fileOnlyFs("") } = {}) => {
    const parsed = parsePageQuery("trigger-history", "index=2");
    const data = await loadPageData("trigger-history", parsed.query, { now: () => NOW, env: {}, paths: { triggersPath: TRIGGER_GETS_PATH }, fs, fleet: { snapshot: async () => snapshot }, hostLoads: async () => null, triggerEditor: () => ({}) }, { role });
    return String((await renderPage("trigger-history", { query: parsed.query, session: { name: role, role }, data })).html);
  };
  const dir = tempDir("pd-800-runs-");
  const failed = join(dir, "triggers.json");
  nodeFs.mkdirSync(failed);
  const { readTriggers } = await import("../src/read-model.mjs");
  const unreadable = readTriggers({ triggersPath: failed });
  assert.deepEqual(unreadable, { unreadable: "EISDIR" });
  for (const [what, triggers] of [["a failed read", unreadable], ["no file", readTriggers({ triggersPath: join(dir, "absent.json") })]]) {
    for (const role of ["operator", "agent"]) {
      const page = textOf(await draw(triggers, { role, fs: { readFileSync: () => { throw Object.assign(new Error("x"), { code: "EISDIR" }); } } }));
      for (const never of ["No runs were found", "the queue could not be read", "In line", "The last 24 hours"]) assert.ok(!page.includes(never), `${what}, ${role}: ${never}`);
    }
  }
  // A file that does not load still gives the page its row, and the runs cannot be matched to it.
  // (A file whose row can be read and whose list cannot: `triggers` is no array. One reading says both.)
  // Issue #1359 row 4: History's Its runs (`p-wahc-runs`) and In line (`p-wahc-line`) say so, each of what it holds.
  const invalidPage = await draw({ invalid: "triggers file must have a \"triggers\" array" }, { fs: fileOnlyFs(JSON.stringify({ triggers: { ...JSON.parse(getsFile()).triggers } })) });
  const invalid = textOf(panelOf(invalidPage, "p-wahc-runs"));
  assert.ok(invalid.includes("This page could not match runs to this row, so it says nothing of them."), invalid);
  assert.ok(textOf(panelOf(invalidPage, "p-wahc-line")).includes("Which jobs in line are its own cannot be checked here."));
  for (const never of ["It never ran", "the queue could not be read", "No run of it started"]) assert.ok(!invalid.includes(never), never);
  // The file read: the same run is its row's, no run is what it says where none is, and the queue is what the queue is.
  const read = readTriggers({ triggersPath: TRIGGER_GETS_PATH, fs: fileOnlyFs(getsFile()) });
  const finePage = await draw(read, { fs: fileOnlyFs(getsFile()) });
  const fine = panelOf(finePage, "p-wahc-runs");
  assert.ok(fine.includes('href="/run?id=gh-aaa1"') && textOf(fine).includes("web#490 completed"), fine);
  assert.ok(textOf(panelOf(finePage, "p-wahc-line")).includes("Nothing of it waits in line."));
  const noRuns = textOf(panelOf(await draw(read, { fs: fileOnlyFs(getsFile()), snapshot: { readAt: NOW, triggers: read, runs: [], waiting: { rows: [] }, hostBudgets: [] } }), "p-wahc-runs"));
  assert.ok(noRuns.includes("It never ran: no run of it is in the available history."), noRuns);
  const queueDown = textOf(panelOf(await draw(read, { fs: fileOnlyFs(getsFile()), snapshot: { readAt: NOW, triggers: read, runs: [], waiting: { unreachable: "down" }, hostBudgets: [] } }), "p-wahc-line"));
  assert.ok(queueDown.includes("the queue could not be read"), "the sentence stands where it is so");
});

test("the browser switches from ordered fallbacks to a pool in one preview body and clears conflicting fields", async () => {
  const entry = { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, provider: "anthropic", model: "claude-haiku-4-5", fallbackModels: ["openai/gpt-5"] } };
  const w = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage({ entry }));
  const form = w.document.querySelector('form[data-action="trigger-environment-edit"]'), main = w.document.getElementById("main");
  const mode = main.querySelector("[data-gets-mode]");
  assert.equal(mode.value, "fallback");
  for (const option of mode.querySelectorAll("option")) option.liveSelected = option.getAttribute("value") === "random";
  mode.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal(main.querySelector("[data-gets-fixed]").hidden, true);
  assert.equal(main.querySelector("[data-gets-random]").hidden, false);
  const candidates = main.querySelector('[data-gets-add="randomCandidates"]');
  candidates.value = "anthropic/claude-haiku-4-5 openai/gpt-5";
  candidates.dispatchEvent(new Event("input", { bubbles: true }));
  w.submit(form);
  const body = w.fetch.calls.at(-1).body;
  assert.deepEqual(body.modelSelection, { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5"] });
  assert.equal(body.provider, null); assert.equal(body.model, null); assert.equal(body.fallbackModels, null);
  assert.ok(!Object.hasOwn(body, "randomCandidates"));
});

// Issue #996: the page names a weighted pool's shares, and its pool editor keeps the weights of the candidates that stay.
const WEIGHTED_RUN = Object.freeze({ kind: "github", flow: "fix", models: ["anthropic/claude-haiku-4-5", "openai/gpt-5", "anthropic/claude-sonnet-5-5"], modelSelection: { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5", "anthropic/claude-sonnet-5-5"], weights: { "anthropic/claude-haiku-4-5": 6, "anthropic/claude-sonnet-5-5": 3 } } });

test("the browser's pool edit keeps the weights of the candidates that stay, drops a removed one's, and adds one with none (issue #996)", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage({ entry: { ...GETS_ENTRY, run: WEIGHTED_RUN } }));
  const form = w.document.querySelector('form[data-action="trigger-environment-edit"]'), main = w.document.getElementById("main");
  const chipOf = (ref) => [...main.querySelectorAll('[data-gets-list="randomCandidates"]')].find((chip) => chip.getAttribute("data-gets-value") === ref);
  assert.equal(chipOf("anthropic/claude-sonnet-5-5").getAttribute("data-gets-weight"), "3");
  assert.equal(chipOf("openai/gpt-5").hasAttribute("data-gets-weight"), false, "a candidate the weights leave out carries none");
  chipOf("anthropic/claude-sonnet-5-5").checked = false;
  const add = main.querySelector('[data-gets-add="randomCandidates"]');
  add.value = "anthropic/claude-opus-5-5";
  add.dispatchEvent(new Event("input", { bubbles: true }));
  w.submit(form);
  assert.deepEqual(w.fetch.calls.at(-1).body.modelSelection, { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5", "anthropic/claude-opus-5-5"], weights: { "anthropic/claude-haiku-4-5": 6 } });
  // Every weighted candidate taken off leaves no weights key, since the file refuses an empty map.
  const again = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage({ entry: { ...GETS_ENTRY, run: WEIGHTED_RUN } }));
  const form2 = again.document.querySelector('form[data-action="trigger-environment-edit"]'), main2 = again.document.getElementById("main");
  for (const chip of main2.querySelectorAll('[data-gets-list="randomCandidates"][data-gets-weight]')) chip.checked = false;
  again.submit(form2);
  assert.deepEqual(again.fetch.calls.at(-1).body.modelSelection, { strategy: "random", candidates: ["openai/gpt-5"] });
});

test("issue #1293: a pool's weights are typed on the trigger's page, sent with the pool, and a box left alone sends nothing", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage({ entry: { ...GETS_ENTRY, run: WEIGHTED_RUN } }));
  const form = w.document.querySelector('form[data-action="trigger-environment-edit"]'), main = w.document.getElementById("main");
  const boxOf = (ref) => [...main.querySelectorAll("[data-gets-weight-for]")].find((box) => box.getAttribute("data-gets-weight-for") === ref);
  assert.equal(boxOf("anthropic/claude-sonnet-5-5").value, "3", "a weighted candidate's box holds its weight");
  assert.equal(boxOf("openai/gpt-5").value, "", "one the weights leave out holds none");
  boxOf("openai/gpt-5").value = "4";
  boxOf("openai/gpt-5").dispatchEvent(new Event("input", { bubbles: true }));
  w.submit(form);
  assert.deepEqual(w.fetch.calls.at(-1).body.modelSelection, { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5", "anthropic/claude-sonnet-5-5"], weights: { "anthropic/claude-haiku-4-5": 6, "openai/gpt-5": 4, "anthropic/claude-sonnet-5-5": 3 } });
  // A weight emptied is that candidate's weight taken away; every other key the page drew stays out of the body.
  const again = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage({ entry: { ...GETS_ENTRY, run: WEIGHTED_RUN } }));
  const form2 = again.document.querySelector('form[data-action="trigger-environment-edit"]'), main2 = again.document.getElementById("main");
  const box2 = [...main2.querySelectorAll("[data-gets-weight-for]")].find((box) => box.getAttribute("data-gets-weight-for") === "anthropic/claude-sonnet-5-5");
  box2.value = "";
  again.submit(form2);
  assert.deepEqual(again.fetch.calls.at(-1).body.modelSelection, { strategy: "random", candidates: ["anthropic/claude-haiku-4-5", "openai/gpt-5", "anthropic/claude-sonnet-5-5"], weights: { "anthropic/claude-haiku-4-5": 6 } });
});

test("agent reads retain only the closed random pool metadata, never host state or response prose", () => {
  const modelSelection = { strategy: "random", candidates: ["openai/gpt-5"], previous: "anthropic/claude-haiku-4-5", state: "PRIVATE_HOST_STATE", response: "PRIVATE_PROVIDER_RESPONSE" };
  assert.deepEqual(agentReadProjection({ modelSelection }), { modelSelection: { strategy: "random", candidates: ["openai/gpt-5"], previous: "anthropic/claude-haiku-4-5" } });
  assert.deepEqual(agentReadProjection({ modelSelection: { strategy: "random", candidates: ["<private>"] } }), { modelSelection: null });
});

test("issue #1359: No limit sends the word over its box, a list-price No limit takes the key away, and a run option is true or false as it stands", async () => {
  const entry = { ...GETS_ENTRY, run: { ...GETS_ENTRY.run, maxTurns: 60, maxSubscriptionUsd: "20.00" } };
  const w = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage({ entry }));
  const form = w.document.querySelector('form[data-action="trigger-environment-edit"]'), main = w.document.getElementById("main");
  const change = (el) => el.dispatchEvent(new Event("change", { bubbles: true }));
  const send = () => { w.submit(form); return w.fetch.calls.at(-1).body; };
  const turns = main.querySelector('[data-gets-nolimit="maxTurns"]');
  turns.checked = true;
  change(turns);
  assert.equal(send().maxTurns, "none", "the word, never 0");
  assert.equal(main.querySelector("[data-setting-words]").textContent, "Turns: 60 to no limit.");
  turns.checked = false;
  change(turns);
  const box = main.querySelector('input[name="maxTurns"]');
  box.value = "40";
  box.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(send().maxTurns, 40, "a number, as a number");
  const plan = main.querySelector('[data-gets-nolimit="maxSubscriptionUsd"]');
  plan.checked = true;
  change(plan);
  assert.equal(send().maxSubscriptionUsd, null, "no limit on a plan is no allowance at all");
  const steps = main.querySelector('[data-gets-bool="progress"]');
  steps.checked = !steps.checked;
  change(steps);
  assert.equal(send().progress, steps.checked);
});

// ---- the row's review (issue #1359): what the Edit tab's parts replaced, held again ------------------------------------------

test("a file the worker refuses says so above its form, which can mend it; one that does not load draws the card every tab draws, and no form", async () => {
  const refused = await triggerGetsPage({ text: getsFile({ ...GETS_ENTRY, run: { ...GETS_ENTRY.run, excludeExtensions: ["pi-lint"] } }), records: [] });
  const it = editOf(refused);
  assert.ok(it.includes('id="wae-edit"'), "the form, whose write puts the version the file needs");
  assert.ok(it.indexOf(EDIT_WORDS.broken.replace(/'/g, "&#39;")) >= 0 && it.indexOf(EDIT_WORDS.broken.replace(/'/g, "&#39;")) < it.indexOf('id="wae-edit"'), "said first");
  assert.ok(!editOf(await triggerGetsPage()).includes(EDIT_WORDS.broken), "and only there");
  const text = JSON.stringify({ version: 999, triggers: JSON.parse(getsFile()).triggers });
  assert.equal(readTriggerGetsEntry({ triggersPath: TRIGGER_GETS_PATH, index: 2, withDigest: true, fs: fileOnlyFs(text) }), null);
  const { readTriggers } = await import("../src/read-model.mjs");
  const snapshot = { readAt: NOW, triggers: readTriggers({ triggersPath: TRIGGER_GETS_PATH, fs: fileOnlyFs(text) }), runs: [], waiting: { rows: [] } };
  const parsed = parsePageQuery("trigger-edit", "index=2");
  const data = await loadPageData("trigger-edit", parsed.query, { now: () => NOW, env: {}, paths: { triggersPath: TRIGGER_GETS_PATH }, fs: fileOnlyFs(text), fleet: { snapshot: async () => snapshot }, hostLoads: async () => null, triggerEditor: () => ({}) }, { role: "operator" });
  const page = String((await renderPage("trigger-edit", { query: parsed.query, session: { name: "ops", role: "operator" }, data })).html);
  assert.ok(!editOf(page).includes("<form"), "no form over a file a newer release wrote");
  assert.match(textOf(editOf(page)), /No such row/);
  // The snapshot read a file that did not load, and the load's own reading takes it: the page is the reading's, form and all.
  const bad = await loadPageData("trigger-edit", parsed.query, { now: () => NOW, env: {}, paths: { triggersPath: TRIGGER_GETS_PATH }, fs: fileOnlyFs(getsFile()), fleet: { snapshot: async () => ({ ...snapshot, triggers: { invalid: "broken" } }) }, hostLoads: async () => null, triggerEditor: () => ({}) }, { role: "operator" });
  const badPage = String((await renderPage("trigger-edit", { query: parsed.query, session: { name: "ops", role: "operator" }, data: bad })).html);
  assert.ok(Array.isArray(bad.snapshot.triggers.triggers) && editOf(badPage).includes('id="wae-edit"') && !textOf(badPage).includes("The triggers file does not load"), "the reading's word, everywhere on the page");
});

test("an agent's Edit tab never reads the entry, and its data holds nothing of the form: no digest, no list of runs, no publication", async () => {
  const file = getsFile();
  const reads = [];
  const fs = { readFileSync: (...args) => { reads.push(args[0]); return file; } };
  const snapshot = { readAt: Date.parse("2026-10-08T15:39:08Z"), triggers: { triggers: [{ ...COMMENT }], count: 3 }, runs: [S.everything()], waiting: { rows: [] }, hostBudgets: [] };
  const parsed = parsePageQuery("trigger-edit", "index=2");
  const data = await loadPageData("trigger-edit", parsed.query, { now: () => snapshot.readAt, env: {}, paths: { triggersPath: TRIGGER_GETS_PATH }, fs, fleet: { snapshot: async () => snapshot }, hostLoads: async () => getsHostLoads(), triggerEditor: () => ({}), pricedModels: () => ["anthropic/x"] }, { role: "agent" });
  assert.deepEqual(reads, [], "it never reads the entry for an agent");
  for (const key of ["triggerGets", "hostLoads", "modelChoices"]) assert.equal(data[key], undefined, key);
  const held = JSON.stringify(data);
  for (const word of ["pageDigest", "lint_file", "pi-lint"]) assert.ok(!held.includes(word), word);
  assert.equal(data.triggerDetail.history, undefined, "the run list a person's form reads");
  // The belt: however it arrives, the projection drops them.
  assert.deepEqual(agentReadProjection({ triggerGets: { pageDigest: "a" }, modelChoices: ["x"], history: [{ jobId: "gh-1" }] }), {});
  const page = String((await renderPage("trigger-edit", { query: parsed.query, session: { name: "bot", role: "agent" }, data })).html);
  assert.ok(!editOf(page).includes("<form"), "no form");
  assert.ok(!page.includes("pageDigest"));
  assert.ok(textOf(editOf(page)).includes(EDIT_WORDS.agent));
  assert.match(textOf(lineOf(page, "turns")), /Turns not shown/, "a field its read leaves out is never \"not set\"");
});

test("a Confirm of Follow-ups, the image or the head's switch reloads the tab, and the tab says the bar's changes go with it", async () => {
  const page = await triggerGetsPage();
  assert.ok(textOf(editOf(page)).includes(EDIT_CALM_WORDS.reloads));
});

test("a select moved is a change: the venue and the model's way each mark their line and count in the bar, and moved back they do not", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage());
  const form = w.document.querySelector('form[data-action="trigger-environment-edit"]'), main = w.document.getElementById("main");
  const change = (el) => el.dispatchEvent(new Event("change", { bubbles: true }));
  const marked = (line = "venue") => w.document.getElementById(`wae-${line}`).hasAttribute("data-setting-moved");
  const venue = main.querySelector('select[name="backend"]');
  assert.equal(marked(), false);
  venue.value = "local";
  change(venue);
  assert.equal(marked(), true, "the venue moved");
  assert.equal(main.querySelector("[data-setting-bar]").hidden, false);
  assert.match(main.querySelector("[data-setting-words]").textContent, /^Runs in: the deployment's, local to local/);
  venue.value = "";
  change(venue);
  assert.equal(marked(), false, "back as the file has it");
  const mode = main.querySelector("[data-gets-mode]");
  mode.value = "fallback";
  change(mode);
  assert.equal(marked("draws"), true, "the model's way moved");
  // In order with no second model would write nothing (or, from a pool, one model): the bar asks for it and there is no preview yet.
  const words = main.querySelector("[data-setting-words]"), preview = main.querySelector("[data-setting-bar] button[type=submit]"), second = main.querySelector('[data-gets-add="fallbackModels"]');
  assert.equal(words.textContent, "In order needs a second model: add a fallback first.");
  assert.equal(preview.disabled, true);
  second.value = "openai/gpt-5";
  second.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(preview.disabled, false, "with one it can be previewed");
  assert.match(words.textContent, /In order/);
  second.value = "";
  second.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(preview.disabled, true);
  mode.value = "fixed";
  change(mode);
  assert.equal(marked("draws"), false);
  assert.equal(preview.disabled, false, "one model again asks for nothing");
});
