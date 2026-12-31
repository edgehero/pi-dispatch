// What the card and the pages beside it read of `run.excludeExtensions` and `run.excludeExtensionTools` (issue #800): the real page over a real file, what the hosts published
// through the real publisher and reader, runs through the real pipeline, and the real script over the page's own markup, its body handed to the real planner.
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { overlayEntryNamed as runnerEntryNamed } from "../../image/runner/src/loaded.mjs";
import { buildHostLoads, hostLoadsKey } from "@edgehero/pi-dispatch/host-loads";
import { extensionsNotHere, leftOutOf, overlayEntryNamed } from "@edgehero/pi-dispatch/loaded-record";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { agentReadProjection } from "../src/agent-read.mjs";
import { WATCH_READ_TOOLS, watchToolOptions } from "../../image/runner/src/watch.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { readHostLoadsView } from "../src/host-loads-view.mjs";
import { sandboxFreshLine, toolNamesOfRuns, triggerLastRun, wordsText } from "../src/loaded-words.mjs";
import { readTriggerEditor, readTriggers, normalizeTriggerForDisplay } from "../src/read-model.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { createTriggerEnvironmentActions } from "../src/trigger-environment-plans.mjs";
import { LOGIN_PACKAGES, TRIGGER_GETS_WORDS as W, alsoNaming, noStagedWords, overlayStem, readTriggerGetsEntry, triggerGetsOf } from "../src/trigger-gets-view.mjs";
import { canaryTriggersFor, readUpdates } from "../src/updates-view.mjs";
import { recordThroughPipeline } from "./helpers/loaded-pipeline.mjs";
import { LOADED_SAMPLES as S, loadedField, loadedRecord, source } from "./helpers/loaded-samples.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { makeSandboxService } from "../src/sandbox-data.mjs";
import { editOf } from "./helpers/edit-lines.mjs";
import { sandboxFixture } from "./helpers/sandbox-goldens.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { GETS_ENTRY, TRIGGER_GETS_DRAW, TRIGGER_GETS_PATH, WATCH_INVESTIGATE, fileOnlyFs, getsFile, getsHostLoads, triggerGetsPage, watchRuleFile } from "./helpers/trigger-gets-goldens.mjs";

const NOW = Date.parse("2026-11-04T12:00:00Z");
const HOUR = 3_600_000;
const COMMENT = Object.freeze({ index: 2, type: "comment", flow: "fix", packages: true, forge: "github" });
const panelOf = (page, id) => {
  const at = page.indexOf(`<section id="${id}" data-panel>`);
  assert.ok(at >= 0, `the page draws ${id}`);
  return page.slice(at, page.indexOf("</section>", at));
};
const textOf = (markup) => markup.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const withRun = (over) => ({ ...GETS_ENTRY, run: { ...GETS_ENTRY.run, ...over } });
const card = async (over = {}, options = {}) => editOf(await triggerGetsPage({ entry: withRun(over), ...options }));
const PI_LINT = Object.freeze({ name: "pi-lint", version: "1.4.2" });
const GUARD = Object.freeze({ name: "git-guard.ts", kind: "file" });

async function published(hosts, { live = Object.keys(hosts) } = {}) {
  const strings = new Map(Object.entries(hosts).filter(([, row]) => row !== null).map(([name, row]) => [hostLoadsKey(name), JSON.stringify(buildHostLoads({ at: NOW - HOUR, every: 24, by: { uid: 1000, worker: true }, ...row }))]));
  const redis = { smembers: async () => Object.keys(hosts), mget: async (...keys) => keys.map((key) => strings.get(key) ?? null) };
  return readHostLoadsView(redis, { now: () => NOW, readHosts: async () => ({ hosts: live.map((name) => ({ name, image: "pi-job:4.3.1", piVersion: "1.5.0" })) }) });
}
const view = async (hosts, trigger = COMMENT, options = {}) => triggerGetsOf({ trigger, hostLoads: await published(hosts), liveHosts: Object.keys(hosts), ...options });
const pills = async (hosts, trigger = COMMENT) => Object.fromEntries((await view(hosts, trigger)).pills.map((pill) => [pill.name, pill.word]));
const answered = (tier, pkg = null, repo = "unknown") => ({ flows: [{ trigger: 2, flow: "fix", tier, package: pkg, repo }] });

// ---- the pills and the rows are of what a job gets -------------------------------------------------------------------------

test("a package or an overlay entry the file leaves out is no difference between hosts, and no part of what a job gets", async () => {
  const hosts = { a: { ...answered("repository"), packages: [PI_LINT], extensions: [GUARD] }, b: answered("repository") };
  assert.deepEqual(await pills(hosts, { ...COMMENT, excludeExtensions: ["pi-lint", "git-guard"] }), { a: "the same", b: "the same" });
  assert.equal((await pills(hosts, { ...COMMENT, excludeExtensions: ["pi-lint"] })).a, "also git-guard.ts, from its overlay", "what it still loads is still said");
  assert.equal((await pills(hosts, { ...COMMENT, excludeExtensions: ["pi-lint"] })).b, "without git-guard.ts");
  assert.equal((await pills(hosts)).a, "also pi-lint 1.4.2 and git-guard.ts, from its overlay", "and with none left out, both");
  // By each of the spellings the runner reads, and no other.
  assert.equal((await pills(hosts, { ...COMMENT, excludeExtensions: ["pi-lint", "git-guard.ts"] })).a, "the same");
  assert.notEqual((await pills(hosts, { ...COMMENT, excludeExtensions: ["pi-lint", "git"] })).a, "the same");
});

test("doctor's answer naming a package the file now leaves out is no answer for the file as it is", async () => {
  const out = await view({ a: { packages: [PI_LINT], ...answered("package", "pi-lint") } }, { ...COMMENT, excludeExtensions: ["pi-lint"] });
  assert.equal(out.flow.doctor, "a has no answer for it.");
  const beside = await view({ a: { packages: [PI_LINT], ...answered("package", "pi-lint") }, b: { packages: [PI_LINT], ...answered("package", "pi-lint") } }, { ...COMMENT, excludeExtensions: ["pi-lint"] });
  assert.deepEqual(beside.pills.map((pill) => pill.word), ["no answer for its flow", "no answer for its flow"], "not known to differ, and not the same");
  const kept = await view({ a: { packages: [PI_LINT], ...answered("package", "pi-lint") } });
  assert.equal(kept.flow.doctor, "a finds fix from pi-lint.");
  const other = await view({ a: { packages: [PI_LINT], ...answered("package", "pi-lint") } }, { ...COMMENT, excludeExtensions: ["other"] });
  assert.equal(other.flow.doctor, "a finds fix from pi-lint.", "another name changes nothing");
});

test("one row per name: a package and an overlay entry of one name share it, two entries of a stem share it, and a name the file holds keeps its row and its spelling", async () => {
  const items = async (hosts, trigger = COMMENT) => (await view(hosts, trigger)).extensions.items;
  const both = await items({ a: { packages: [{ name: "shared", version: "1.0.0" }], extensions: [{ name: "shared.ts", kind: "file" }] } });
  assert.deepEqual(both.map((row) => [row.value, row.name, row.sub]), [["shared", "shared 1.0.0", "staged on a · in the overlay on a · what it brings is known once a run has loaded it"]]);
  const stems = await items({ a: { extensions: [{ name: "guard.ts", kind: "file" }] }, b: { extensions: [{ name: "guard.js", kind: "file" }] }, c: { extensions: [{ name: "guard", kind: "dir" }] } });
  assert.deepEqual(stems.map((row) => row.value), ["guard"], "every entry that name means, on each host");
  for (const segment of ["guard.ts", "guard.js", "guard"]) assert.equal(overlayEntryNamed("guard", segment), true, segment);
  const spelled = await items({ a: { extensions: [GUARD] } }, { ...COMMENT, excludeExtensions: ["git-guard.ts"] });
  assert.deepEqual(spelled.map((row) => [row.value, row.on]), [["git-guard.ts", false]], "turned back on, it takes the file's own word off the list");
  const ghost = await items({ a: { packages: [PI_LINT] }, blind: { unread: ["packages"] }, shut: { unread: ["extensions"] }, silent: null }, { ...COMMENT, excludeExtensions: ["ghost"] });
  const row = ghost.find((entry) => entry.value === "ghost");
  assert.equal(row.on, false);
  assert.equal(row.sub, "named in the file; not on a, unknown on blind, shut and silent");
  assert.equal((await items({}, { ...COMMENT, excludeExtensions: ["ghost"] }))[0].sub, "named in the file");
  // Issue #847: what a run had of an extension is quoted on a row the file now leaves out too, since that row is where a
  // person decides to turn it back on; and one no run has loaded says that is not known yet.
  const off = triggerGetsOf({ trigger: { ...COMMENT, excludeExtensions: ["pi-lint"] }, records: [S.everything()], hostLoads: await published({ a: { packages: [PI_LINT] } }), liveHosts: ["a"] }).extensions.items[0];
  assert.equal(off.sub, "staged on a · 2 tools, 1 prompt template, as gh-9575 loaded it");
  const never = triggerGetsOf({ trigger: { ...COMMENT, excludeExtensions: ["pi-lint"] }, records: [], hostLoads: await published({ a: { packages: [PI_LINT] } }), liveHosts: ["a"] }).extensions.items[0];
  assert.equal(never.sub, "staged on a · what it brings is known once a run has loaded it");
  assert.match(triggerGetsOf({ trigger: COMMENT, records: [S.everything()], hostLoads: await published({ a: { packages: [PI_LINT] } }), liveHosts: ["a"] }).extensions.items[0].sub, /as gh-9575 loaded it/);
});

test("two names in the file that mean one entry: a row each, each says where it is as the worker reads it, and that the file also names the other", async () => {
  const names = ["git-guard", "git-guard.ts"];
  assert.deepEqual(extensionsNotHere(names, { packages: [], overlay: [GUARD.name] }), [], "the worker: both are on this host");
  const out = await view({ mini1: { extensions: [GUARD] }, mini2: { extensions: [GUARD] } }, { ...COMMENT, excludeExtensions: names });
  assert.deepEqual(out.extensions.items.map((row) => [row.value, row.name, row.on, row.sub, row.backOn]), [
    ["git-guard", "git-guard", false, "in the overlay on mini1 and mini2 · the file also names git-guard.ts · an overlay entry has no manifest, so what it brings is known once a run has loaded it", "git-guard off the list"],
    ["git-guard.ts", "git-guard.ts", false, "in the overlay on mini1 and mini2 · the file also names git-guard · an overlay entry has no manifest, so what it brings is known once a run has loaded it", "git-guard.ts off the list"],
  ]);
  // Beside a host that lists whole and holds neither, and one that cannot say, the same words any other row reads.
  const beside = await view({ mini1: { extensions: [GUARD] }, bare: {}, blind: { unread: ["extensions"] } }, { ...COMMENT, excludeExtensions: names });
  assert.equal(beside.extensions.items[1].sub, "in the overlay on mini1, not on bare, unknown on blind · the file also names git-guard · an overlay entry has no manifest, so what it brings is known once a run has loaded it");
  // One name stays one row, in its own words, and an entry of another stem is its own row whatever the file spells.
  const one = await view({ mini1: { extensions: [GUARD, { name: "git-guard.js", kind: "file" }] } }, { ...COMMENT, excludeExtensions: ["git-guard.ts"] });
  assert.deepEqual(one.extensions.items.map((row) => [row.value, row.name, row.on, row.sub, row.backOn]), [
    ["git-guard", "git-guard.js", true, "in the overlay on mini1 · an overlay entry has no manifest, so what it brings is known once a run has loaded it", "git-guard back on"],
    ["git-guard.ts", "git-guard.ts", false, "in the overlay on mini1 · an overlay entry has no manifest, so what it brings is known once a run has loaded it", "git-guard.ts back on"],
  ]);
  // On the page: the word the bar repeats is the row's.
  const panel = await card({ excludeExtensions: names });
  assert.ok(panel.includes('data-gets-value="git-guard" data-gets-inverse data-gets-on="git-guard off the list"'), panel.slice(0, 400));
  assert.ok(panel.includes('data-gets-value="git-guard.ts" data-gets-inverse data-gets-on="git-guard.ts off the list"'));
  assert.ok((await card({ excludeExtensions: ["git-guard"] })).includes('data-gets-value="git-guard" data-gets-inverse data-gets-on="git-guard back on"'));
});

test("the name a row switches is the shortest the worker's and the runner's own rule read as that entry: there is no second regex here", () => {
  const shortest = (rule, segment) => { for (let end = 1; end <= segment.length; end += 1) if (rule(segment.slice(0, end), segment)) return segment.slice(0, end); return null; };
  for (const [segment, stem] of [["guard.ts", "guard"], ["guard.js", "guard"], ["guard", "guard"], ["a.b.ts", "a.b"], ["x.ts.ts", "x.ts"], [".ts", ".ts"], ["guard.mjs", "guard.mjs"], ["guard.tsx", "guard.tsx"]]) {
    assert.equal(overlayStem(segment), stem, segment);
    for (const rule of [overlayEntryNamed, runnerEntryNamed]) assert.equal(shortest(rule, segment), stem, `${segment}, by ${rule === overlayEntryNamed ? "the worker's" : "the runner's"} rule`);
  }
  assert.deepEqual(alsoNaming(["a", "a.ts", "a.js", "b"], "a"), ["a.ts", "a.js"]);
  assert.deepEqual(alsoNaming(["a", "a.ts", "a.js", "b"], "a.ts"), ["a"], "a.ts and a.js share no entry");
  assert.deepEqual(alsoNaming(["a", "a.ts", "a.js", "b"], "b"), []);
});

test("under the file's false a package has no switch of its own, an overlay entry keeps one, and a name in the file keeps its place in the list", async () => {
  const off = await card({ packages: false, excludeExtensions: ["pi-lint"] });
  // Issue #1359: the Edit tab's Its jobs get draws each as a switch; a box by its value, whatever the order of its words.
  const boxOf = (markup, value) => new RegExp(`<input [^>]*data-gets-list="excludeExtensions" data-gets-value="${value}"[^>]*>`).exec(markup)?.[0] ?? null;
  assert.match(boxOf(off, "pi-lint") ?? "", /^<input type="checkbox" form="wae-edit" disabled aria-label/, "named and moot: its box stays, disabled and off, with no mark the script enables");
  assert.ok(!/ checked/.test(boxOf(off, "pi-lint")));
  assert.ok(!off.includes('data-gets-value="pi-test-runner"'), "not named and moot: nothing to send, and no switch");
  assert.match(boxOf(off, "git-guard") ?? "", / checked/, "the overlay is another switch");
  assert.ok(textOf(off).includes(W.extensionsMoot));
  // Issue #1840: a login's own package still loads, so its switch works, and what it does is said beside it.
  const [name, mini] = ["pi-anthropic-oauth", { packages: [{ name: "pi-anthropic-oauth", version: "0.3.11" }, PI_LINT] }];
  const [login, lint] = (await view({ mini1: mini }, { ...COMMENT, packages: false })).extensions.items;
  assert.deepEqual([login.value, login.on, login.moot, login.sub.includes(W.loginPackage)], [name, true, false, true]); assert.deepEqual([lint.value, lint.moot, lint.sub.includes(W.loginPackage)], ["pi-lint", true, false]);
  const [out] = (await view({ mini1: mini }, { ...COMMENT, packages: false, excludeExtensions: [name] })).extensions.items; assert.deepEqual([out.on, out.moot], [false, false], "and off, so an automation is kept from a plan here too");
  assert.equal((await view({ mini1: mini })).extensions.items.some((row) => row.sub.includes(W.loginPackage)), false, "not said where every package loads");
  assert.deepEqual([noStagedWords({}), noStagedWords({ excludeExtensions: [name] }), noStagedWords({ excludeExtensions: [...LOGIN_PACKAGES] })], ["no staged package but a Claude login's own", `no staged package but a Claude login's own, and not ${name}`, "no staged package"]);
  assert.ok(!textOf(await card()).includes(W.extensionsMoot));
  // A viewer reads the tab as Settings: Every field, with no switch at all (the WorkAutomationEdit card's Who may).
  const seen = await triggerGetsPage({ entry: withRun({ packages: false }), role: "viewer" });
  assert.ok(!seen.includes("data-gets-list") && !seen.includes('data-action="trigger-environment-edit"'), "a viewer can turn nothing on");
});

// ---- a file the worker refuses ---------------------------------------------------------------------------------------------

/** Two hosts that publish one thing: over a file that loads these pills say the same, so anything else they say is the file's doing. */
const SAME_HOSTS = () => {
  const row = (name) => ({ name, state: "current", at: NOW - HOUR, ageMs: HOUR, every: 24, by: { uid: 1000, worker: true }, overlayExtensionsAllowed: true, packages: [PI_LINT], extensions: [GUARD], skills: [], flows: [{ trigger: 2, flow: "fix", tier: "package", package: "pi-lint", repo: "unknown" }], mcp: [], unread: [], more: {}, image: "pi-job:4.3.1", piVersion: "1.5.0" });
  return { more: 0, hosts: [row("mini1"), row("mini2")] };
};
const SAME_LIVE = [{ name: "mini1" }, { name: "mini2" }];
const LABEL_ROW = { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "triage" } };
const REFUSED_FILES = [
  ["a field with no stamp", getsFile({ ...GETS_ENTRY, run: { ...GETS_ENTRY.run, excludeExtensions: ["pi-lint"] } }), /needs triggers file version 2/],
  ["a row that is no trigger", `${JSON.stringify({ triggers: [null, LABEL_ROW, GETS_ENTRY] }, null, 2)}\n`, /trigger row 1 \(index 0\): must be an object/],
  ["a value it refuses", getsFile({ ...GETS_ENTRY, run: { ...GETS_ENTRY.run, maxTurns: "many" } }), /run\.maxTurns must be a positive integer/],
  ["a duplicate key", getsFile().replace('"triggers"', '"version": 1,\n  "version": 1,\n  "triggers"'), /duplicate key/],
];
const REFUSED = "The triggers file does not load; run pi-dispatch doctor for the reason.";
/**
 * Issue #1359 row 4: what the page says of the file, which Before you change it said beside the card: History's runs say what is
 * wrong with it (`p-wahc-runs`), and the card, on the Edit tab, says whose rows they are (`W.fileSays`, `W.fileRefused`).
 */
const fileLine = async (options) => textOf(panelOf(await triggerGetsPage({ ...options, page: "trigger-history" }), "p-wahc-runs"));

test("the card asks of its one read, so a file the worker refuses says so with the rest of the page unread, and a good file adds no key anywhere", () => {
  const [[, refused]] = REFUSED_FILES;
  assert.equal(readTriggerGetsEntry({ triggersPath: TRIGGER_GETS_PATH, index: 2, fs: fileOnlyFs(refused) }).fileRefused, true);
  assert.equal(Object.hasOwn(readTriggerGetsEntry({ triggersPath: TRIGGER_GETS_PATH, index: 2, fs: fileOnlyFs(getsFile()) }), "fileRefused"), false);
  assert.equal(readTriggers({ triggersPath: TRIGGER_GETS_PATH, fs: fileOnlyFs(refused) }).doesNotLoad, true);
  assert.deepEqual(Object.keys(readTriggers({ triggersPath: TRIGGER_GETS_PATH, fs: fileOnlyFs(getsFile()) })), ["triggers", "count"], "every other read stays key-identical");
  // What an agent's copy holds of it is that yes or no, and what the page draws for an agent is the same sentence.
  assert.equal(agentReadProjection(readTriggers({ triggersPath: TRIGGER_GETS_PATH, fs: fileOnlyFs(refused) })).doesNotLoad, true);
});

// ---- a watch rule -----------------------------------------------------------------------------------------------------------

const watchFile = watchRuleFile;
const INVESTIGATE = WATCH_INVESTIGATE;
const ISSUE = Object.freeze({ kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } });
const GOT = ["pi-lint", "git-guard", "linear", "Staged packages", "the same", "the only", "Open Updates", "Doctor’s answer", "as a job of trigger"];

test("a row the file did not give back draws no switch", async () => {
  const gone = editOf(await triggerGetsPage({ deps: { fs: { readFileSync: () => { throw new Error("gone"); } } } }));
  assert.doesNotMatch(gone, /data-gets-list/);
});

// ---- the Tools row --------------------------------------------------------------------------------------------------------

test("a tool an extension registers under a name of pi's own goes with run.excludeTools, by the name pi matches", async () => {
  const record = await recordThroughPipeline({ jobId: "gh-grep", exit: { code: 0, reason: "stop" }, tools: [{ name: "grep", path: "/opt/pi-global/packages/pi-lint/ext.js" }] });
  const chips = (trigger) => triggerGetsOf({ trigger, records: [record], liveHosts: [] }).tools.fromExtensions.flatMap((group) => group.chips);
  assert.deepEqual(chips(COMMENT).map((chip) => [chip.name, chip.on, chip.switched]), [["grep", true, false]], "pi's name: shown, and not this chip's to switch");
  assert.deepEqual(chips({ ...COMMENT, excludeTools: ["grep"] }).map((chip) => [chip.name, chip.on, chip.switched]), [["grep", false, false]]);
});

test("a chip is from what a run recorded, by its id and host, and goes where what brought it goes", async () => {
  const tools = (trigger) => triggerGetsOf({ trigger, records: [S.everything()], liveHosts: [] }).tools;
  const names = (row) => row.fromExtensions.flatMap((group) => group.chips.map((chip) => chip.name));
  assert.deepEqual(names(tools(COMMENT)), ["lint_file", "lint_fix", "run_tests", "test_coverage", "test_report"]);
  assert.deepEqual(names(tools({ ...COMMENT, excludeExtensions: ["pi-lint"] })), ["run_tests", "test_coverage", "test_report"], "an extension left out brings no tool");
  assert.deepEqual(names(tools({ ...COMMENT, packages: false })), []);
  const overlay = loadedRecord({ jobId: "gh-t1", loaded: loadedField({ sources: [source("overlay", { names: ["git-guard.ts"], extensions: 1, tools: 1, namedTools: [{ name: "git-guard.ts", tools: ["guard_push"] }] }), source("repository"), source("trigger"), source("other")] }) });
  const fromOverlay = (trigger) => names(triggerGetsOf({ trigger, records: [overlay], liveHosts: [] }).tools);
  assert.deepEqual(fromOverlay(COMMENT), ["guard_push"]);
  assert.deepEqual(fromOverlay({ ...COMMENT, packages: false }), ["guard_push"], "the overlay is another switch");
  assert.deepEqual(fromOverlay({ ...COMMENT, excludeExtensions: ["git-guard"] }), [], "by the stem");
  assert.deepEqual(fromOverlay({ ...COMMENT, excludeExtensions: ["git-guard.ts"] }), [], "and by the whole name");
  // A tool the file names and nothing still brings stays listed, or an edit of the rest would drop it, and a record of a run with it off shows none.
  assert.deepEqual(tools({ ...COMMENT, excludeExtensions: ["pi-lint"], excludeExtensionTools: ["lint_fix"] }).otherTools, [{ name: "lint_fix", label: "lint_fix", on: false }]);
  assert.deepEqual(tools({ ...COMMENT, excludeExtensionTools: ["lint_fix"] }).otherTools, []);
  assert.equal(tools({ ...COMMENT, excludeExtensionTools: ["lint_fix"] }).fromExtensions[0].chips.find((chip) => chip.name === "lint_fix").on, false);
  assert.deepEqual(triggerGetsOf({ trigger: { ...COMMENT, excludeExtensionTools: ["lint_fix"] }, liveHosts: [] }).tools.otherTools.map((chip) => chip.name), ["lint_fix"], "with no run at all, too");
});

test("what the file would refuse is shown and not switched, and one name has one box wherever two extensions register it", () => {
  const record = loadedRecord({ jobId: "gh-t2", host: "build3", loaded: loadedField({ sources: [source("package", { name: "a", version: "1.0.0", extensions: 1, tools: 3, toolNames: ["shared_tool", "report_progress", "read"] }), source("package", { name: "b", version: "1.0.0", extensions: 1, tools: 1, toolNames: ["shared_tool"] }), source("overlay"), source("repository"), source("trigger"), source("other")] }) });
  const [first, second] = triggerGetsOf({ trigger: COMMENT, records: [record], liveHosts: [] }).tools.fromExtensions;
  assert.deepEqual(first.chips.map((chip) => [chip.name, chip.switched]), [["shared_tool", true], ["report_progress", false], ["read", false]]);
  assert.deepEqual(second.chips.map((chip) => [chip.name, chip.switched]), [["shared_tool", false]]);
  // Drawn so: a box only where one is switched, for an operator's form.
  return triggerGetsPage({ records: [record] }).then((page) => {
    const panel = editOf(page);
    assert.ok(panel.includes('data-gets-list="excludeExtensionTools" data-gets-value="shared_tool"'));
    assert.equal(panel.split('data-gets-list="excludeExtensionTools" data-gets-value="shared_tool"').length, 2, "one box for one name");
    assert.ok(!panel.includes('data-gets-list="excludeExtensionTools" data-gets-value="read"'));
    assert.ok(!panel.includes('data-gets-list="excludeExtensionTools" data-gets-value="report_progress"'));
    assert.ok(panel.includes('<span class="ae-tool">report_progress</span>'));
  });
});

test("the run's own list is what a preview can confirm: a package's and an overlay entry's, and a run that could not say holds nothing", () => {
  assert.deepEqual(toolNamesOfRuns([S.everything()]).sort(), ["lint_file", "lint_fix", "run_tests", "test_coverage", "test_report"]);
  const overlay = loadedRecord({ jobId: "gh-t1", loaded: loadedField({ sources: [source("overlay", { names: ["git-guard"], extensions: 1, tools: 1, namedTools: [{ name: "git-guard", tools: ["guard_push"] }] }), source("repository"), source("trigger"), source("other")] }) });
  assert.deepEqual(toolNamesOfRuns([overlay]), ["guard_push"]);
  assert.deepEqual(toolNamesOfRuns([S.refused()]), []);
  assert.deepEqual(toolNamesOfRuns([]), []);
  assert.equal(toolNamesOfRuns(undefined), null);
  assert.equal(toolNamesOfRuns(null), null);
  assert.deepEqual(triggerLastRun([S.everything()]).quoted.tools.flatMap((group) => group.names).sort(), toolNamesOfRuns([S.everything()]).sort(), "what a chip is drawn from is what confirms it");
});

test("a run through the real pipeline that left a tool out reads as such, and the card still lists the name", async () => {
  const record = await recordThroughPipeline({ exit: { code: 0, reason: "stop" }, turnsOnLine: 3, jobFields: { excludeExtensionTools: ["lint_run"] } });
  const out = triggerGetsOf({ trigger: { ...COMMENT, excludeExtensionTools: ["lint_run"] }, records: [record], liveHosts: [] });
  assert.deepEqual(out.tools.otherTools.map((chip) => chip.name), ["lint_run"]);
  assert.ok(wordsText(out.last.Tools).includes("lint_run removed"), wordsText(out.last.Tools));
  // A name no package or overlay extension brought, under the row: the run's words, and the chip stays, since the file still holds it.
  const typo = await recordThroughPipeline({ exit: { code: 0, reason: "stop" }, jobFields: { packages: false, excludeExtensionTools: ["deploy_previw"] }, unmatched: [0], packages: [] });
  const quoted = triggerGetsOf({ trigger: { ...COMMENT, excludeExtensionTools: ["deploy_previw"] }, records: [typo], liveHosts: [] });
  assert.ok(wordsText(quoted.last.Tools).endsWith("read; deploy_previw: no package or overlay extension brought it."), wordsText(quoted.last.Tools));
  assert.deepEqual(quoted.tools.otherTools.map((chip) => [chip.name, chip.on]), [["deploy_previw", false]]);
});

// ---- the form, through the real script and the real planner ------------------------------------------------------------------

/** A real file, the planner over it, and the real script over the page drawn from the same file. */
async function form(over = {}, options = {}) {
  const entry = withRun(over);
  const dir = tempDir("pd-800-exclude-form-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), projectsFile: null, globalPiDir: join(dir, "overlay") };
  const narrows = over.excludeExtensions !== undefined || over.excludeExtensionTools !== undefined;
  const text = () => { const doc = JSON.parse(getsFile(entry)); return `${JSON.stringify(narrows ? { version: 2, ...doc } : doc, null, 2)}\n`; };
  nodeFs.writeFileSync(paths.triggersPath, text());
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  nodeFs.mkdirSync(paths.globalPiDir);
  const service = createTriggerEnvironmentActions({ paths, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5-5", PI_EGRESS: "0" }, now: () => NOW, deploymentDir: dir, readHosts: async () => ({ hosts: ["build3", "mini1", "mini2"].map((name) => ({ name, triggersVersion: "2", jobDataVersion: "3" })) }), readHostLoads: async () => getsHostLoads(), readRunRecords: async () => [S.everything()] });
  const w = runConsoleScript(CONSOLE_SCRIPT, await triggerGetsPage({ entry, ...options }));
  const element = w.document.querySelector('form[data-action="trigger-environment-edit"]');
  const main = w.document.getElementById("main"); // its fields stand in the lines, outside the form that sends them
  const operator = { surface: "console", role: "operator", name: "ops" };
  const toggle = (selector, checked) => {
    const box = main.querySelector(selector);
    assert.ok(box, selector);
    box.checked = checked;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    return box;
  };
  const send = () => { w.submit(element); return w.fetch.calls.at(-1).body; };
  const read = () => nodeFs.readFileSync(paths.triggersPath, "utf8");
  return { w, main, form: element, toggle, send, read, service, operator };
}
const barOf = (f) => f.form.querySelector("[data-setting-bar]");
const barWords = (f) => [barOf(f).querySelector("[data-setting-count]").textContent, barOf(f).querySelector("[data-setting-words]").textContent];

test("a switch off sends the name, the bar says it, Preview judges it, Confirm writes it and Undo puts the bytes back", async () => {
  const f = await form();
  const before = f.read();
  assert.equal(barOf(f).hidden, true);
  f.toggle('[data-gets-list="excludeExtensions"][data-gets-value="pi-lint"]', false);
  assert.equal(barOf(f).hidden, false);
  assert.deepEqual(barWords(f), ["1 change.", "Extensions: pi-lint left out."]);
  const body = f.send();
  assert.deepEqual(Object.keys(body).sort(), ["excludeExtensions", "index", "pageDigest"], "only what moved");
  assert.deepEqual(body.excludeExtensions, ["pi-lint"]);
  const out = await f.service.preview(body, f.operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(await f.service.apply(out, f.operator), { ok: true });
  assert.deepEqual(JSON.parse(f.read()).triggers[2].run.excludeExtensions, ["pi-lint"]);
  assert.equal(JSON.parse(f.read()).version, 2);
  const back = await f.service.preview(out.plan.inverse.body, f.operator);
  assert.deepEqual(await f.service.apply(back, f.operator), { ok: true });
  assert.equal(f.read(), before, "byte for byte");
});

test("a chip off the same way, and a chip for each list goes to its own key", async () => {
  const f = await form();
  f.toggle('[data-gets-list="excludeExtensionTools"][data-gets-value="lint_file"]', false);
  f.toggle('[data-gets-list="excludeTools"][data-gets-value="bash"]', false);
  assert.deepEqual(barWords(f), ["1 change.", "Tools: bash off, lint_file off."]);
  const body = f.send();
  assert.deepEqual(body.excludeExtensionTools, ["lint_file"]);
  assert.deepEqual(body.excludeTools, ["bash"]);
  const out = await f.service.preview(body, f.operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.changes.map((change) => change.key).sort(), ["excludeExtensionTools", "excludeTools"]);
});

test("turning the last one back on removes the key, a name left in the list keeps its spelling, and one no host shows can be turned back on", async () => {
  const f = await form({ excludeExtensions: ["ghost", "git-guard"], excludeExtensionTools: ["gone_tool"] });
  assert.equal(f.main.querySelector('[data-gets-value="ghost"]').checked, false);
  f.toggle('[data-gets-value="ghost"]', true);
  assert.deepEqual(f.send().excludeExtensions, ["git-guard"], "the other name stays, and an unsent list is not sent");
  assert.equal(f.send().excludeExtensionTools, undefined);
  f.toggle('[data-gets-value="git-guard"]', true);
  assert.equal(f.send().excludeExtensions, null, "none left, so the key goes");
  f.toggle('[data-gets-list="excludeExtensionTools"][data-gets-value="gone_tool"]', true);
  const body = f.send();
  assert.equal(body.excludeExtensionTools, null);
  const out = await f.service.preview(body, f.operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(await f.service.apply(out, f.operator), { ok: true });
  const after = JSON.parse(f.read());
  assert.equal(after.version, undefined, "and with neither key, no stamp");
  assert.ok(!Object.hasOwn(after.triggers[2].run, "excludeExtensions") && !Object.hasOwn(after.triggers[2].run, "excludeExtensionTools"));
});

test("a moot package's name stays in the list an edit of the rest sends, and the Staged packages switch keeps its own key", async () => {
  const f = await form({ packages: false, excludeExtensions: ["pi-lint"] });
  const before = JSON.parse(f.read()).triggers[2].run;
  f.toggle('[data-gets-list="excludeExtensions"][data-gets-value="git-guard"]', false);
  assert.deepEqual(new Set(f.send().excludeExtensions), new Set(["pi-lint", "git-guard"]));
  f.toggle('[data-gets-list="excludeExtensions"][data-gets-value="git-guard"]', true);
  assert.equal(f.send().excludeExtensions, undefined, "back as drawn is no change");
  f.toggle('[data-gets-flag="packages"]', true);
  const body = f.send();
  assert.equal(body.packages, null);
  assert.equal(body.excludeExtensions, undefined);
  const out = await f.service.preview(body, f.operator);
  assert.deepEqual(await f.service.apply(out, f.operator), { ok: true });
  assert.deepEqual(JSON.parse(f.read()).triggers[2].run.excludeExtensions, before.excludeExtensions, "turning the packages on keeps what it names");
});

test("any move of a new control closes an open preview, Discard clears the bar and the mark, and a stale page is refused", async () => {
  const f = await form();
  const box = f.toggle('[data-gets-list="excludeExtensions"][data-gets-value="pi-lint"]', false);
  // Issue #1359: the line it stands in says so while a control in it differs from how the page drew it.
  const line = box.closest("[data-setting]"), now = line.querySelector("[data-setting-now]");
  assert.deepEqual([line.hasAttribute("data-setting-moved"), now.hidden, now.textContent], [true, false, "pi-lint left out"]);
  f.toggle('[data-gets-list="excludeExtensions"][data-gets-value="pi-lint"]', true);
  assert.deepEqual([line.hasAttribute("data-setting-moved"), now.hidden], [false, true]);
  assert.equal(barOf(f).hidden, true, "back as drawn");
  f.toggle('[data-gets-list="excludeExtensions"][data-gets-value="pi-lint"]', false);
  const body = f.send();
  // The file moved under the page: its digest is of what the person saw.
  const other = await form({ flow: "review" });
  const stale = await other.service.preview({ ...body, pageDigest: triggerEntryDigest(JSON.parse(getsFile(withRun({}))).triggers[2]) }, other.operator);
  assert.match(stale.refusal, /^This trigger changed since the page drew it/);
  assert.equal(stale.state, "changed");
});

// ---- the pages beside it ------------------------------------------------------------------------------------------------------

test("a fresh sandbox says what a job of that trigger would load, less what it leaves out by name, by the runner's reading of a name", async () => {
  const hostLoads = await published({ mini1: { packages: [PI_LINT, { name: "pi-test-runner", version: "0.9.0" }], extensions: [GUARD, { name: "other", kind: "dir" }] } });
  const line = (over) => wordsText(sandboxFreshLine({ hostLoads, host: "mini1", triggerIndex: 2, image: "pi-job:4.3.1", ...over }));
  assert.match(line({}), /would load pi-lint 1\.4\.2, pi-test-runner 0\.9\.0, git-guard\.ts and other, from/);
  assert.match(line({ excludes: ["pi-lint", "git-guard"] }), /would load pi-test-runner 0\.9\.0 and other, from/);
  assert.match(line({ excludes: ["git-guard.ts"] }), /would load pi-lint 1\.4\.2, pi-test-runner 0\.9\.0 and other, from/);
  assert.match(line({ withholdsPackages: true, excludes: ["other"] }), /would load git-guard\.ts, from/);
  assert.match(line({ excludes: ["pi-lint", "pi-test-runner", "git-guard", "other"] }), /would load no staged package or overlay extension, from/);
  // A list past its cap: what it did not name may be what is left out, so the count is a bound.
  const cut = await published({ mini1: { packages: Array.from({ length: 70 }, (_, at) => ({ name: `p${at}`, version: "1.0.0" })) } });
  const shown = (over) => wordsText(sandboxFreshLine({ hostLoads: cut, host: "mini1", triggerIndex: 2, ...over }));
  assert.match(shown({}), /and 6 more, from/);
  assert.match(shown({ excludes: ["p1"] }), /and up to 6 more, from/);
});

test("what a sandbox's trigger leaves out comes from the file, and the drawn page says what its job would load without it", async () => {
  const dir = tempDir("sandbox-excludes-"), paths = { triggersPath: join(dir, "triggers.json"), projectsPath: join(dir, "projects.json"), scopedLimitsPath: join(dir, "limits.json") };
  nodeFs.writeFileSync(paths.projectsPath, JSON.stringify({ version: 1, projects: [] })); nodeFs.writeFileSync(paths.scopedLimitsPath, JSON.stringify({ version: 1, limits: [] }));
  const hostLoads = await published({ mini1: { packages: [PI_LINT, { name: "pi-test-runner", version: "0.9.0" }], extensions: [GUARD, { name: "other", kind: "dir" }] } });
  const fixture = sandboxFixture(NOW), query = parsePageQuery("sandboxes", "repo=acme/web&index=0&host=mini1&ref=HEAD").query;
  const service = makeSandboxService({ paths, env: {}, deploymentDir: dir, fleet: { sandboxInventory: async () => ({ hosts: fixture.hosts, more: 0 }), sandboxSessions: async () => ({ sessions: [] }) }, now: () => NOW, planFn: () => ({ plan: { ...fixture.plan, triggerIndex: 0 } }) });
  const loads = async (excludeExtensions) => {
    nodeFs.writeFileSync(paths.triggersPath, JSON.stringify({ version: 2, triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", ...(excludeExtensions ? { excludeExtensions } : {}) } }] }));
    const data = await loadPageData("sandboxes", query, { now: () => NOW, sandboxes: service, hostLoads: async () => hostLoads }, { role: "operator" });
    const page = String((await renderPage("sandboxes", { data, query, session: { role: "operator", name: "ops" } })).html);
    return page.split('id="p-wsbc-fresh" data-panel>')[1].split("</section>")[0].replace(/<[^>]+>/g, "");
  };
  assert.match(await loads(null), /would load pi-lint 1\.4\.2, pi-test-runner 0\.9\.0, git-guard\.ts and other, from/);
  assert.match(await loads(["pi-lint", "git-guard"]), /would load pi-test-runner 0\.9\.0 and other, from/);
});

test("a canary is offered as a trigger that loads that package: one that leaves it out is no choice for it, and is for another", async () => {
  const read = await readUpdates({ staged: { packages: [] }, triggersDocument: { triggers: [
    { on: { type: "cron", id: "keeps" }, run: {} },
    { on: { type: "cron", id: "leaves" }, run: { excludeExtensions: ["pi-lint"] } },
    { on: { type: "comment" }, run: { excludeExtensions: ["pi-lint"] } },
  ] } });
  assert.deepEqual(read.triggers, [{ index: 0, id: "keeps", capUsd: null }, { index: 1, id: "leaves", capUsd: null, excludes: ["pi-lint"] }]);
  assert.deepEqual(canaryTriggersFor(read.triggers, "pi-lint").map((row) => row.id), ["keeps"]);
  assert.deepEqual(canaryTriggersFor(read.triggers, "other").map((row) => row.id), ["keeps", "leaves"]);
  assert.deepEqual(canaryTriggersFor(undefined, "x"), []);
});

test("the editor's defaults say none for both, so a page that lists them says a fact", () => {
  const absent = () => { throw Object.assign(new Error("absent"), { code: "ENOENT" }); };
  const editor = readTriggerEditor({ paths: { settingsFile: "/none/s.json", triggersPath: "/none/t.json", globalPiDir: "/none/pi" }, env: {}, fs: { readFileSync: absent, existsSync: () => false, readdirSync: absent, statSync: absent }, folderSkillsFn: () => ({ skills: [] }), overlaySkillsFn: () => ({ skills: [] }), stagedSkillsFn: () => ({ skills: [] }) });
  assert.equal(editor.defaults.excludeExtensions, "none");
  assert.equal(editor.defaults.excludeExtensionTools, "none");
  assert.ok(normalizeTriggerForDisplay(withRun({ excludeExtensions: ["x"] })).excludeExtensions);
});

// ---- issue #847, the adversary's cases ----------------------------------------------------------------------------------------

test("a switched-off row quotes the newest run that loaded it, whatever ran after; nothing countable is said as such (#847)", async () => {
  const hostLoads = await published({ a: { packages: [PI_LINT] } });
  const withLint = (jobId, over = {}) => loadedRecord({ jobId, loaded: loadedField({ sources: [source("package", { name: "pi-lint", version: "1.4.2", extensions: 1, tools: 1, toolNames: ["lint"], ...over }), source("overlay"), source("repository"), source("trigger"), source("other")] }) });
  const without = loadedRecord({ jobId: "gh-new1", loaded: loadedField({ sources: [source("overlay"), source("repository"), source("trigger"), source("other")] }) });
  const off = { ...COMMENT, excludeExtensions: ["pi-lint"] };
  const row = (records, trigger = off) => triggerGetsOf({ trigger, records, hostLoads, liveHosts: ["a"] }).extensions.items[0].sub;
  assert.equal(row([without, withLint("gh-old1")]), "staged on a · 1 tool, as gh-old1 loaded it", "the newer run left it out; the older one still says what it brought");
  assert.equal(row([withLint("gh-hook", { tools: 0, toolNames: [] })], COMMENT), "staged on a · no tool, skill or prompt template, as gh-hook loaded it", "a hook alone is loaded, never unknown");
  // A history that could not be read is no run: the card says so once, and no row claims none loaded it.
  assert.equal(triggerGetsOf({ trigger: off, records: [], historyUnread: true, hostLoads, liveHosts: ["a"] }).extensions.items[0].sub, "staged on a");
});

test("an overlay entry and a package of one name are each other's counts never; a stem's second entry is looked for too (#847)", async () => {
  const hostLoads = await published({ a: { packages: [{ name: "guard", version: "2.0.0" }], extensions: [{ name: "guard.ts", kind: "file" }] } });
  const record = loadedRecord({ jobId: "gh-g1", loaded: loadedField({ sources: [source("package", { name: "guard", version: "1.0.0", extensions: 1, tools: 2, toolNames: ["a", "b"] }), source("overlay"), source("repository"), source("trigger"), source("other")] }) });
  const sub = triggerGetsOf({ trigger: COMMENT, records: [record], hostLoads, liveHosts: ["a"] }).extensions.items.find((item) => item.value === "guard").sub;
  assert.doesNotMatch(sub, /2 tools/, "guard 1.0.0's counts are not guard 2.0.0's, nor the overlay entry's");
  // Two entries of one stem on two hosts: the run loaded the second.
  const twoHosts = await published({ m1: { extensions: [{ name: "git-guard.ts", kind: "file" }] }, m2: { extensions: [{ name: "git-guard", kind: "dir" }] } });
  const loadedTs = loadedRecord({ jobId: "gh-gg1", loaded: loadedField({ sources: [source("overlay", { names: ["git-guard.ts"], namedTools: [{ name: "git-guard.ts", tools: ["guard"] }], extensions: 1, tools: 1 }), source("repository"), source("trigger"), source("other")] }) });
  const stem = triggerGetsOf({ trigger: COMMENT, records: [loadedTs], hostLoads: twoHosts, liveHosts: ["m1", "m2"] }).extensions.items[0].sub;
  assert.match(stem, /1 tool, as gh-gg1 loaded it$/);
});

test("a fresh sandbox's rows: an old publication reads unknown, a package-tier answer under packages false is no answer, and the refusal names no reason (#847)", async () => {
  const { sandboxFreshRows } = await import("../src/trigger-gets-view.mjs");
  const base = { name: "mini1", at: 1, ageMs: 0, every: 24, overlayExtensionsAllowed: true, extensions: [], skills: [], packages: [{ name: "pi-lint", version: "1.4.2" }], unread: [], more: {}, piVersion: "1.5.0", image: "pi-job:1" };
  const text = (rows, label) => rows.find(([l]) => l === label)?.[1].join("");
  const of = (host, opts) => sandboxFreshRows({ hostLoads: { more: 0, hosts: [host] }, host: "mini1", triggerIndex: 2, image: "pi-job:1", ...opts });
  const old = of({ ...base, state: "old", flows: [{ trigger: 2, flow: "fix", tier: "none", package: null, repo: "absent" }], mcp: [{ name: "docs", enabled: false }] }, { flow: "fix", mcp: ["docs"] });
  assert.equal(text(old, "Flow"), "Whether a job of trigger 3 on this host would find fix is unknown: its last doctor run is old.");
  assert.equal(text(old, "MCP servers"), "docs unknown here: its last doctor run is old.");
  const withheld = of({ ...base, state: "current", flows: [{ trigger: 2, flow: "fix", tier: "package", package: "pi-lint", repo: "absent" }], mcp: [] }, { flow: "fix", withholdsPackages: true });
  assert.equal(text(withheld, "Flow"), "Whether a job of trigger 3 on this host would find fix is unknown: its last doctor run has no answer for it.");
  const refused = of({ ...base, state: "current", flows: [], mcp: [{ name: "docs", enabled: false }] }, { flow: "fix", mcp: ["docs", "linear"] });
  assert.equal(text(refused, "MCP servers"), "docs switched off here and linear not on this host, so a job there is refused before it spends.");
});
