/**
 * A project's Settings (issue #1363, the WorkProjectSettingsCalm card): each panel's facts, what each role may press, the health targets'
 * forms as the planner takes them, and that a read that failed costs its own panel and is never said as nothing.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { FORGE_KINDS } from "@edgehero/pi-dispatch/forges";
import { suggestionEvidence } from "@edgehero/pi-dispatch/size-suggest";
import { HEALTH_UNKNOWN_REASONS, readHealth } from "@edgehero/pi-dispatch/health-view";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { agentReadProjection } from "../src/agent-read.mjs";
import { PROJECT_SETTINGS_PAGES, hrefOf } from "../src/console/addresses.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { HEALTH_REASON_WORDS, projectHealth } from "../src/console/panels/project-health.mjs";
import { PROJECT_ROWS_SHOWN, sizeText } from "../src/console/panels/project-parts.mjs";
import { STARTED_SHOWN, projectRunsRest, projectRunsWho } from "../src/console/panels/project-runs.mjs";
import { projectLoads, projectSettingsHeadline, projectSkillsUsedRow, projectState } from "../src/console/panels/project-settings.mjs";
import { projectKinds, projectMoney, projectRepositories, projectSecrets, projectSectionNav } from "../src/console/panels/project-sections.mjs";
import { councilStandsText, quietText, settingsLook, settingsMay, settingsRest, settingsSpend } from "../src/console/panels/project-settings-home.mjs";
import { parsePauseWindows } from "@edgehero/pi-dispatch/pause-windows";
import { layoutProjectSizingChart, projectSizingChart, sizeCallText } from "../src/console/panels/project-size.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { projectNetworkOf } from "../src/project-network.mjs";
import { consoleProjectFixture } from "./helpers/console-project-fixture.mjs";
import { HEALTH, HEALTH_TARGETS, PROJECT_SETTINGS_DRAW, REFUSED, healthOf, measured, projectSettingsPage, triggersWith } from "./helpers/project-settings-goldens.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";

const NOW = Date.parse("2026-10-30T12:00:00Z");
const DAY = 86_400_000;
const fixture = () => ({ ...consoleProjectFixture(NOW), editRefusal: null, deleteRefusal: null });
const view = (projectView, extra = {}, data = {}) => ({ role: "operator", readOnly: false, now: NOW, data: { projectView, snapshot: {}, ...data }, ...extra });
const doc = (markup) => parseDocument(`<html><body>${markup}</body></html>`);
/** What a person reads of `el`: each element's words apart, and none of an inline part's split from its comma. */
const spoken = (node) => (node.childNodes?.length > 0 ? [...node.childNodes].map(spoken).join(" ") : String(node.textContent ?? ""));
const textOf = (el) => (el ? spoken(el).replace(/\s+/g, " ").replace(/ (?=[,.;:](?:\s|$))/g, "").trim() : "");
const words = (markup) => textOf(doc(String(markup)).querySelector("body"));
const panel = (page, id) => parseDocument(page).getElementById(id);
const draw = (name) => PROJECT_SETTINGS_DRAW[name]();
/** One fact of a panel, by its label. */
const fact = (markup, label) => { const row = doc(String(markup)).querySelectorAll(".wf-props > div").find((d) => textOf(d.querySelector("dt")) === label); return row ? textOf(row.querySelector("dd")) : null; };

// ---- job size ----------------------------------------------------------------------------------------------------------------

test("the size chart plots measured peaks, each run's own size and the suggestion on one scale, and an OOM kill in its own mark", () => {
  const p = fixture();
  p.sizing.series = [{ at: NOW - 20 * DAY, peakMiB: 1024, sizeMiB: 8192, oom: false }, { at: NOW - 10 * DAY, peakMiB: 2048, sizeMiB: 4096, oom: true }];
  const chart = layoutProjectSizingChart(p.sizing.series, { now: NOW, currentMiB: 8192, suggestedMiB: 4096 });
  const [first, second] = chart.points;
  assert.ok(Math.abs(first.x - (chart.plot.left + (chart.plot.right - chart.plot.left) / 3)) < 1e-9, "a third of the thirty days");
  assert.equal(first.y, chart.plot.bottom - (1024 / chart.topMiB) * (chart.plot.bottom - chart.plot.top));
  assert.equal(chart.suggestedY, second.sizeY);
  assert.ok(chart.segments.some((s) => s.x1 === second.x && s.x2 === second.x && s.y1 !== s.y2), "the size given changes at the second run");
  assert.ok(chart.segments.some((s) => s.x2 === chart.plot.right && s.mib === 8192), "today's size reaches the right edge");
  const markup = String(projectSizingChart(p));
  assert.equal(markup.match(/class="wps-peak wps-peak--oom"/g).length, 1);
  assert.match(markup, /out-of-memory kill/);
  assert.match(words(markup), /size given: changes per run suggested: 4 GiB killed for memory: 1 run/);
  assert.ok(!markup.includes("NaN"));
  // Outside the thirty days, a run has no point; with none, the panel says so and draws no empty axes.
  assert.equal(layoutProjectSizingChart([{ at: NOW - 31 * DAY, peakMiB: 1, sizeMiB: 1 }, { at: NOW + DAY, peakMiB: 1, sizeMiB: 1 }], { now: NOW, currentMiB: 8192 }).points.length, 0);
  p.sizing.series = [];
  assert.doesNotMatch(String(projectSizingChart(p)), /<svg/);
  assert.match(String(projectSizingChart(p)), /No measured memory peaks/);
});

test("a peak above the given size keeps its plotted value", () => {
  const p = fixture();
  p.sizing.series = [{ at: NOW - DAY, peakMiB: 10240, sizeMiB: 8192, oom: true }];
  const chart = layoutProjectSizingChart(p.sizing.series, { now: NOW, currentMiB: 8192, suggestedMiB: 4096 });
  assert.ok(chart.topMiB >= 10240 && chart.points[0].y < chart.points[0].sizeY);
  assert.match(String(projectSizingChart(p)), /peak 10 GiB, given 8 GiB, out-of-memory kill/);
});

test("a size reads in GiB where it is a quarter of one, and in MiB where it is not", () => {
  assert.deepEqual([512, 1024, 3584, 8192, 1300, null].map(sizeText), ["512 MiB", "1 GiB", "3.5 GiB", "8 GiB", "1300 MiB", "unknown"]);
});

test("the verdicts say memory in one-decimal GiB, and leave the worker's facts, reasons and the call as they are", () => {
  const p = fixture();
  Object.assign(p.sizing.words, { memory: "p95 peak 6058m, largest 6082m, over 23 runs", memoryHeld: "they ask for 12g, but the largest size this host offers is not known here, so no call is offered" });
  const before = JSON.stringify(p.sizing);
  const said = words(projectMoney(view(p)));
  assert.match(said, /Memory: suggest 4\.0 GiB\. p95 peak 5\.9 GiB, largest 5\.9 GiB, over 23 runs/);
  assert.match(said, /They ask for 12\.0 GiB/);
  assert.match(said, /host's CPU ceiling, which a job's cpus do not change/);
  assert.equal(JSON.stringify(p.sizing), before);
  p.sizing.memory = { reason: "oom-killed", suggested: null };
  p.sizing.words.memory = "2 runs ended oom-killed (the largest size killed 8g)";
  assert.match(words(projectMoney(view(p))), /Memory: oom-killed\. 2 runs ended oom-killed \(the largest size killed 8\.0 GiB\)/);
  p.size = { ...p.size, cpuSource: "deployment settings" };
  assert.match(fact(projectMoney(view(p)), "Given"), /^8 GiB and 4 CPUs a job ?memory from project row, CPUs from deployment settings$/);
});

test("the suggested size is a press that previews it, and the same change as a line to copy, for an operator who may change it alone", () => {
  const p = fixture();
  const page = doc(String(projectMoney(view(p))));
  const form = page.querySelector('form[data-action="limit-edit"]');
  assert.equal(form.querySelector('[name="index"]').getAttribute("value"), "2");
  assert.deepEqual(JSON.parse(form.querySelector('[name="limit"]').getAttribute("value")), { memory: "4g", cpus: 2 });
  assert.equal(sizeCallText(p.sizing.action), 'dispatch_limit_edit {"index":2,"memory":"4g","cpus":2}');
  assert.ok(String(projectMoney(view(p))).includes("dispatch_limit_edit {&quot;index&quot;:2,&quot;memory&quot;:&quot;4g&quot;,&quot;cpus&quot;:2}"));
  assert.ok(String(projectMoney(view(p))).includes("data-copy"));
  for (const who of [{ readOnly: true }, { role: "viewer" }]) {
    const markup = String(projectMoney(view(p, who)));
    assert.doesNotMatch(markup, /data-copy|dispatch_limit_edit|data-action/, JSON.stringify(who));
    assert.match(markup, /p95 peak 2\.0 GiB/);
    assert.match(markup, /class="wps-chart"/);
  }
  Object.assign(p.sizing, { call: null, action: null, memory: { reason: "not-enough-runs" }, cpu: { reason: "not-enough-runs" } });
  const none = String(projectMoney(view(p)));
  assert.equal(fact(none, "Suggested"), "not enough runs yet");
  assert.doesNotMatch(none, /data-copy|Preview this size/);
});

/** One flow's own figures, as `readSizeSuggestions` hands them over (issue #1610). */
const flowSize = (flow, over = {}) => ({ flow, triggers: [3], sized: true, shared: [], memory: { current: 6144, suggested: 4096, reason: "oversized", held: null }, cpu: { current: 100, suggested: null, reason: "fits", held: null }, call: `dispatch_trigger_edit {"index":3,"memory":"4g"}`, refusal: null, words: { memory: "p95 peak 2g, largest 3g, over 24 runs", cpu: "", memoryHeld: "", refusal: "", byHand: "" }, ...over });

/** One automation's own size, as `sizedBy` holds it (issue #1363). */
const ownSize = (index, over = {}) => ({ index, flow: null, memMiB: null, cpuCenti: null, idle: false, ...over });

test("a size an automation sets is not called the project's: Given says so, and its flow has a line of its own (issue #1610)", () => {
  const p = fixture();
  assert.match(fact(projectMoney(view(p)), "Given"), /from the project row$/, "no automation has a size");
  p.sizing.flows = [flowSize("fix", { sized: false, memory: { current: 8192, suggested: 10240, reason: "oom-killed", held: null } })];
  assert.match(fact(projectMoney(view(p)), "Given"), /from the project row$/, "a flow at the project's size changes nothing of it");
  assert.match(words(projectMoney(view(p))), /Flow fix: 8 GiB and 4 CPUs a job, the project's size\. Its runs suggest 10\.0 GiB of memory/);
  p.sizing.flows.push(flowSize("review"));
  p.sizing.flows[0].triggers = [5];
  p.sizing.sizedBy = [ownSize(3, { flow: "review", memMiB: 6144, cpuCenti: 100 })];
  assert.match(fact(projectMoney(view(p)), "Given"), /from the project row, unless its automation sets its own$/);
  assert.match(words(projectMoney(view(p))), /Flow review: 6 GiB and 1 CPU a job, set on its automation\. Its runs suggest 4\.0 GiB of memory: p95 peak 2\.0 GiB, largest 3\.0 GiB, over 24 runs\. Change its automation/);
  assert.match(String(projectMoney(view(p))), /href="\/automation\/triggers\/4\/edit#wae-size"/);
  assert.doesNotMatch(String(projectMoney(view(p, { role: "viewer" }))), /Change its automation/);
  // Nobody could look at the triggers file, or at any run: whether an automation sets one is not known, so it is said there too.
  for (const change of [(s) => { s.sizing.flows = undefined; s.sizing.flowsUnread = true; }, (s) => { s.sizing = null; }]) {
    const q = fixture(); change(q);
    assert.match(fact(projectMoney(view(q)), "Given"), /unless its automation sets its own$/);
  }
  // An agent's copy keeps the sizes and not the worker's sentences.
  const agent = agentReadProjection({ projectView: p });
  const said = words(projectMoney(view(agent.projectView, { role: "agent" })));
  assert.match(said, /Flow review: 6 GiB and 1 CPU a job, set on its automation\. Its runs suggest 4\.0 GiB of memory\./);
  assert.doesNotMatch(said, /undefined|true\./);
  // Thirty flows: four, and the rest folded.
  p.sizing.sizedBy = Array.from({ length: 30 }, (_, i) => ownSize(3, { flow: `flow-${i + 1}` })).slice(0, 1);
  p.sizing.flows = Array.from({ length: 30 }, (_, i) => flowSize(`flow-${i + 1}`));
  assert.match(words(projectMoney(view(p))), /Flow flow-4: .* 26 more flows .*Flow flow-30:/);
});

test("a command's own size is said, one of several automations of a flow says its own alone, and one that is off starts no job (issue #1363)", () => {
  const p = fixture();
  p.sizing.flows = [];
  p.sizing.sizedBy = [ownSize(6, { memMiB: 12288 })];
  assert.match(fact(projectMoney(view(p)), "Given"), /unless its automation sets its own$/);
  assert.match(words(projectMoney(view(p))), /Trigger #7: 12 GiB and 4 CPUs a job, set on it\. It runs a command\./);
  // Off or spent: it starts no job, so the project's size is every new job's, and its line says who still gets its own.
  p.sizing.sizedBy = [ownSize(6, { memMiB: 12288, idle: true }), ownSize(7, { flow: "fix", cpuCenti: 200, idle: true })];
  assert.match(fact(projectMoney(view(p)), "Given"), /from the project row$/);
  assert.match(words(projectMoney(view(p))), /Trigger #7: 12 GiB and 4 CPUs a job, set on it\. It runs a command\. It starts no job now, and one of its jobs still in line gets this size\./);
  assert.match(words(projectMoney(view(p))), /Trigger #8: 8 GiB and 2 CPUs a job, set on it\. It runs flow fix\. It starts no job now/);
  // Two automations run fix, and one sets a size: the other's jobs get the project's.
  p.sizing.flows = [flowSize("fix", { triggers: [1, 3] })];
  p.sizing.sizedBy = [ownSize(3, { flow: "fix", memMiB: 12288 })];
  assert.match(words(projectMoney(view(p))), /Flow fix: 8 GiB and 4 CPUs a job, the project's size, on trigger #2; 12 GiB and 4 CPUs a job, on trigger #4\. /);
  // Both set the same: one size, of the flow.
  p.sizing.sizedBy = [ownSize(1, { flow: "fix", memMiB: 12288 }), ownSize(3, { flow: "fix", memMiB: 12288 })];
  assert.match(words(projectMoney(view(p))), /Flow fix: 12 GiB and 4 CPUs a job, set on its automation\. /);
  // Limits that do not load: what the automation sets is known, and the rest is no default.
  const lost = words(projectMoney(view({ ...p, size: null })));
  assert.match(lost, /Given not known: its settings could not be read/);
  assert.match(lost, /Flow fix: 12 GiB a job, CPUs not known, set on its automation\. /);
  p.sizing.sizedBy = [];
  assert.match(words(projectMoney(view({ ...p, size: null }))), /Flow fix: a size that is not known, the project's size\. /);
  // An agent reads the same numbers.
  p.sizing.sizedBy = [ownSize(6, { memMiB: 12288 })];
  const agent = agentReadProjection({ projectView: p });
  assert.match(words(projectMoney(view(agent.projectView, { role: "agent" }))), /Trigger #7: 12 GiB and 4 CPUs a job, set on it\. It runs a command\./);
});

/** Job size over a suggestion of the worker's shape, with the worker's own sentences for it. */
const sized = (memory, cpu, change = () => {}) => {
  const p = fixture();
  const s = { memory: { current: 8192, suggested: null, fact: null, held: null, wanted: null, evidence: { samples: 4, smaller: 0, ooms: 1, largestOomMiB: 8192, p95MiB: 6000, maxPeakMiB: 7000 }, ...memory }, cpu: { current: 400, suggested: null, fact: null, evidence: { samples: 4, smaller: 0, p95CoresCenti: 300, maxCoresCenti: 350 }, ...cpu } };
  p.sizing = { ...p.sizing, ...s, words: { ...suggestionEvidence(s), refusal: "" }, call: null, action: null };
  change(p.sizing);
  return String(projectMoney(view(p)));
};

test("runs killed for memory with no size to suggest never read as the size it has: they ask for more than it has", () => {
  const unknown = sized({ reason: "oom-killed", held: "no-cap", wanted: 12288 }, { reason: "fits" });
  assert.equal(fact(unknown, "Suggested"), "more memory than it has, and the CPUs it has");
  assert.match(words(unknown), /They ask for 12\.0 GiB, but the largest size this host offers is not known here/, "and the line below agrees");
  // An agent's copy may hold the verdict alone.
  assert.equal(fact(sized({ reason: "oom-killed" }, { reason: "fits" }, (s) => { delete s.memory.held; s.words = {}; }), "Suggested"), "more memory than it has, and the CPUs it has");
});

test("runs killed for memory at the largest size a host offers say that this host offers no more", () => {
  const largest = sized({ reason: "oom-killed", held: "largest", wanted: 12288, cap: 8192 }, { reason: "not-enough-runs" });
  assert.equal(fact(largest, "Suggested"), "more memory than this host offers, and not enough runs yet for its CPUs");
  assert.match(words(largest), /Already at the largest size this host offers/);
});

test("memory that fits with too few runs for the CPUs says both, and only where both fit is it the size it has", () => {
  const half = sized({ reason: "fits" }, { reason: "not-enough-runs" });
  assert.equal(fact(half, "Suggested"), "the memory it has, and not enough runs yet for its CPUs");
  assert.match(words(half), /CPUs: not enough runs\./);
  assert.equal(fact(sized({ reason: "fits" }, { reason: "fits" }), "Suggested"), "the size it has");
  assert.equal(fact(sized({ reason: "not-enough-runs" }, { reason: "fits" }), "Suggested"), "not enough runs yet for its memory, and the CPUs it has");
  assert.equal(fact(sized({ reason: "oversized", suggested: 4096 }, { reason: "fits" }), "Suggested"), "4 GiB, and the CPUs it has");
  assert.equal(fact(sized({ reason: "oom-killed", held: "largest" }, { reason: "underused", suggested: 200 }), "Suggested"), "more memory than this host offers, and 2 CPUs", "a size for one never hides what the other lacks");
  assert.equal(fact(sized({}, {}), "Suggested"), "not known");
});

test("over a registry read in part the size names each host whose row did not answer, and never as one that agrees or differs", () => {
  const p = { ...fixture(), sizingReadInPart: true };
  const said = words(projectMoney(view(p, {}, { snapshot: { hostBudgets: [{ name: "mini1" }, { name: "build3", notRead: true }, { name: "build4", notRead: true }] } })));
  assert.match(said, /read in part.*Not read: build3 and build4\./);
  assert.doesNotMatch(said, /mini1/);
  const net = (role) => words(projectSecrets(view(p, { role }, { projectNetwork: projectNetworkOf({ id: "billing", projects: { projects: [{ id: "billing" }] }, refused: REFUSED }), snapshot: { hostBudgets: [{ name: "build3", notRead: true }] } })));
  assert.match(net("operator"), /Not read: build3\. What it refuses may be missing here\./);
});

// ---- runs, members, money, limits, secrets, delete ---------------------------------------------------------------------------

test("What started its runs names each automation with its forge and its count, the most first, and says how many more there are", () => {
  const p = fixture();
  const others = ["local", "bitbucket", "constructor", undefined];
  p.triggers = [...FORGE_KINDS, ...others].map((forge, index) => ({ index, type: "pull_request", ...(forge === undefined ? {} : { forge }), flow: "review", count: index + 1 }));
  const drawn = (triggers) => doc(String(projectRunsWho(view({ ...p, triggers }))));
  const rows = p.triggers.map((t) => drawn([t]).querySelector(".bz li"));
  assert.deepEqual(rows.map((row) => textOf(row.querySelector("small"))), [...FORGE_KINDS.map((forge) => `pull request on ${forge}, review`), ...others.map(() => "pull request, review")]);
  assert.equal(rows[2].querySelector("a").getAttribute("href"), "/automation/triggers/3");
  assert.equal(textOf(rows[2].querySelector("b")), "3");
  const all = drawn(p.triggers), n = p.triggers.length;
  assert.deepEqual(all.querySelectorAll(".bz li").map((row) => textOf(row.querySelector("b"))), [n, n - 1, n - 2, n - 3, n - 4].map(String));
  assert.equal(textOf(all.querySelector(".cl-more")), `${n - STARTED_SHOWN} more automations`);
  // Two forge names side by side are a copy of the list, which a forge added to FORGES would not reach (#824).
  const names = FORGE_KINDS.join("|");
  for (const file of ["project", "project-settings", "project-health", "project-size"]) assert.doesNotMatch(readFileSync(new URL(`../src/console/panels/${file}.mjs`, import.meta.url), "utf8"), new RegExp(`\\b(?:${names})\\b\\W+\\b(?:${names})\\b`), file);
});

test("a history read in part gives floors, and an unread in-line count is unknown, never a number", () => {
  const p = fixture();
  Object.assign(p, { historyIncomplete: true });
  p.runs24h = { ...p.runs24h, inLine: null, inLineIncomplete: true };
  Object.assign(p, { triggersKnown: true, triggers: [{ index: 0, type: "label", forge: "github", flow: "fix", count: 3 }] });
  assert.match(words(projectRunsWho(view(p))), /label on github, fix ≥3 Not every run was read, so each is at least this\./);
  assert.match(words(projectRunsWho(view({ ...p, triggers: [] }))), /None that was read was started by an automation\. Not every run was read\./);
  const rest = (over) => words(projectRunsRest(view({ ...p, runs24h: { ...p.runs24h, ...over } }, { query: { id: "billing" } })));
  assert.match(rest({}), /In line not known/);
  assert.match(rest({ inLine: 0 }), /In line not every queue was read/);
  assert.match(rest({ inLine: 2 }), /In line at least 2 wait/);
  assert.match(rest({ inLine: 1, inLineIncomplete: false }), /In line 1 waits/);
  assert.match(words(projectRepositories(view(p))), /at least 18/);
});

test("Edit holds the members and the name people read, a form each; what refuses the members leaves the name", () => {
  const p = fixture();
  const forms = (v) => doc(String(projectRepositories(v))).querySelectorAll('form[data-action="project-edit"]');
  const [members, name] = forms(view(p));
  assert.deepEqual(members.querySelectorAll("[name]").map((f) => f.getAttribute("name")), ["id", "members"], "the members' form sends no name");
  assert.match(members.querySelector("textarea").textContent, /github:acme\/billing\ngitlab:acme\/billing-ui/);
  assert.deepEqual(name.querySelectorAll("[name]").map((f) => f.getAttribute("name")), ["id", "name"], "and the name's no members");
  assert.ok(name.querySelector('[name="name"]').hasAttribute("data-sends-empty"), "an emptied name is sent, which takes it off");
  p.editRefusal = "Change the bundle in triggers.json first.";
  assert.deepEqual(forms(view(p)).map((f) => f.querySelectorAll("[name]").at(-1).getAttribute("name")), ["name"]);
  assert.match(words(projectRepositories(view(p))), /Change the bundle in triggers\.json first\./);
  for (const who of [{ readOnly: true }, { role: "viewer" }]) assert.equal(forms(view(p, who)).length, 0);
});

test("a long list of members shows its first rows and folds the rest, none lost", () => {
  const p = fixture();
  p.members = Array.from({ length: 30 }, (_, i) => ({ label: `github:acme/s${i}`, local: false, count: i, last: null }));
  const page = doc(String(projectRepositories(view(p, { role: "viewer" }))));
  assert.equal(page.querySelectorAll("ul.cl > li").length, 30);
  assert.equal(page.querySelector("details").querySelectorAll("ul.cl > li").length, 30 - PROJECT_ROWS_SHOWN);
  assert.equal(textOf(page.querySelector("details summary b")), "20 more members");
});

test("money keeps its exact amount in its title, and each limit reads in words, with no limit said where it is most asked", () => {
  const p = fixture();
  Object.assign(p.allocation, { floorMicros: 10_123_456 });
  assert.match(String(projectMoney(view(p))), /<span title="\$10\.123456">\$10\.12<\/span> a week/);
  p.limits = [{ index: 2, scope: "project:billing", memory: "8g", cpus: 4, day: null, week: null, month: null, concurrent: null, dayUsd: "2.50", weekUsd: null, monthUsd: null, hostShare: 50, minJobs: null }];
  const markup = projectMoney(view(p));
  assert.equal(fact(markup, "Jobs a day"), "no limit");
  assert.equal(fact(markup, "Dollars a day"), "$2.50");
  assert.equal(fact(markup, "Memory a job"), "8 GiB");
  assert.equal(fact(markup, "Of each host's budget"), "50%");
  assert.equal(fact(markup, "Jobs a week"), null, "what no row sets is not listed");
  assert.doesNotMatch(String(markup), /null|minJobs/);
});

test("no split published is said as none yet, and a split nobody could read as not known, never as a weight of 0", () => {
  const p = fixture();
  Object.assign(p.allocation, { weight: null, totalWeight: 0, shareMicros: null, split: null, problem: null });
  assert.equal(fact(projectMoney(view(p)), "Weight"), "none yet");
  assert.match(fact(projectMoney(view(p)), "Share"), /^none yet of the/);
  p.allocation.problem = "The split could not be read.";
  assert.match(fact(projectMoney(view(p)), "Weight"), /^not known$/);
  assert.match(fact(projectMoney(view(p)), "Split"), /^not known$/);
  assert.match(words(projectMoney(view(p))), /The split could not be read\./);
});

test("the bundle shows names alone, and what the operator typed for it never comes back", () => {
  const p = fixture();
  p.bundleResolvers = ["vault-bundle"];
  assert.match(fact(projectSecrets(view(p)), "Newest run got"), /^DB_URL, STRIPE_KEY, SENTRY_DSN/);
  assert.equal(fact(projectSecrets(view(p)), "Opted out"), "trigger 4");
  assert.deepEqual(doc(String(projectSecrets(view(p)))).querySelectorAll("form").map((f) => f.getAttribute("data-action")), ["project-bundle-set", "project-bundle-unset"]);
  assert.equal(doc(String(projectSecrets(view(p, { role: "viewer" })))).querySelectorAll("form").length, 0);
  p.bundle.id = '<img src=x onerror="alert(1)">';
  assert.ok(!String(projectSecrets(view(p))).includes("<img"));
});

test("Delete says what refuses it and all that names the project, has no press then, and no viewer sees it", () => {
  const p = fixture();
  const press = (v) => doc(String(projectRepositories(v))).querySelector('form[data-action="project-delete"]');
  assert.equal(press(view(p)).getAttribute("data-lands"), "/projects", "once it is made this address names no project, so what was done is said on Projects");
  p.deleteRefusal = "Delete project billing: refused while scoped limits row 3 (project:billing) names it. Remove that row first.";
  assert.equal(press(view(p)), null);
  assert.match(words(projectRepositories(view(p))), /Remove that row first\. All that names it now: scoped limits row 3, the secret bundle billing and an envelope floor\./);
  assert.ok(doc(String(projectRepositories(view(p)))).querySelectorAll("button").find((b) => textOf(b) === "Delete billing").hasAttribute("disabled"));
  assert.doesNotMatch(String(projectRepositories(view(p, { role: "viewer" }))), /Delete|deleted/);
});

test("#1201: the skills a project's runs used are counted for an operator, and said as not known where they are", () => {
  const u = { read: 3, reported: 2, skills: [{ name: "fix", tier: "repository", runs: 2 }, { name: "deploy", tier: "overlay", runs: 1 }] };
  assert.deepEqual(projectSkillsUsedRow(u, 3), { icon: "skill", label: "Used", value: [{ code: "fix" }, " in 2 runs", ", ", { code: "deploy" }, " in 1 run"], more: "of the 2 runs that say which skills they used" });
  assert.match(projectSkillsUsedRow(u, 250).more, /among the newest 3$/, "a window past the batch says how many were read");
  assert.equal(projectSkillsUsedRow({ ...u, skills: [] }, 3).value, "none");
  assert.equal(projectSkillsUsedRow({ ...u, reported: 0, skills: [] }, 3).value, "not known");
  assert.equal(projectSkillsUsedRow({ unreachable: true }, 3).more, "which skills its runs used could not be read");
  assert.equal(projectSkillsUsedRow(undefined, 3), null);
  assert.equal(projectSkillsUsedRow(u, 0), null, "no run in the window, nothing to say");
  const many = { read: 20, reported: 20, skills: Array.from({ length: 10 }, (_, i) => ({ name: `s${i}`, tier: "repository", runs: 10 - i })) };
  assert.match(projectSkillsUsedRow(many, 20).more, /^and 2 more; /);
});

// ---- health targets ----------------------------------------------------------------------------------------------------------

const health = (over = {}, extra = {}) => projectHealth(view(fixture(), extra, { projectHealth: { ...HEALTH, ...over } }));

test("each target reads its limit and what it is now, an off one first, and an unknown one says why and is never met", () => {
  const rows = doc(String(health())).querySelectorAll("tbody tr").map((row) => row.querySelectorAll("td").map(textOf));
  assert.deepEqual(rows.map((row) => row[0].split("acme")[0].split("coverage")[0].trim()), ["Open with the label bug", "Probe billing-", "CI red on the default branch", "Oldest open with the label needs-triage"]);
  assert.match(rows[0][2], /^14 ?off since .*; filed as billing#271$/);
  assert.match(rows[1][2], /^Not known ?its script took too long, since .*; it was 81\.4 when last measured$/);
  assert.equal(rows[1][1], "at least 80");
  assert.equal(rows[2][1], "at most 4 hours");
  assert.doesNotMatch(rows[1][2], /\bmet\b/);
  assert.match(words(health()), /Health targets 2 met, 1 off, 1 not known/);
  for (const reason of HEALTH_UNKNOWN_REASONS) assert.ok(HEALTH_REASON_WORDS[reason], `${reason} has its words`);
  assert.deepEqual(Object.keys(HEALTH_REASON_WORDS).sort(), [...HEALTH_UNKNOWN_REASONS].sort(), "and no word is left over");
});

test("the automation that repairs an off target is linked by its name, and by its row where it has none", () => {
  const data = { projectHealth: HEALTH, snapshot: { triggers: { triggers: [{ index: 0, name: "Repair billing", flow: "fix" }] } } };
  const link = (d) => doc(String(projectHealth(view(fixture(), {}, d)))).querySelectorAll("a").find((a) => a.getAttribute("href") === hrefOf("trigger", { index: 0 }));
  assert.equal(textOf(link(data)), "Repair billing");
  assert.equal(textOf(link({ projectHealth: HEALTH, snapshot: {} })), "trigger 1");
});

test("targets that could not be read are said to be nothing: no table, and no state of any", () => {
  for (const unread of ["file-unreadable", "file-invalid", "store-unreadable"]) {
    const markup = String(projectHealth(view(fixture(), {}, { projectHealth: { unread } })));
    assert.doesNotMatch(markup, /<table/, unread);
    assert.match(words(markup), /not known/, unread);
  }
});

test("the rows drawn are the worker's reader's own shape", async () => {
  const none = new Proxy({}, { get: (_t, name) => (name === "then" ? undefined : async () => (/all$/i.test(String(name)) ? {} : /range|members|mget/i.test(String(name)) ? [] : null)) });
  const path = triggersWith();
  const got = await readHealth({ redis: none, doc: parseTriggersDocument(readFileSync(path, "utf8"), path), project: "billing", now: () => NOW });
  assert.deepEqual(got.sources[0].targets.map((t) => Object.keys(t).sort()), HEALTH.sources[0].targets.map((t) => Object.keys(t).sort()));
  assert.deepEqual(Object.keys(got.sources[0]).sort(), Object.keys(HEALTH.sources[0]).sort());
});

/** Presses the page's nth health form with its script, and gives the planner what was sent. */
async function press(page, pick, change = () => {}) {
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/projects/billing/settings/health" });
  const form = w.document.querySelectorAll('form[data-action="health-set"]').find(pick);
  change(form, w);
  w.submit(form);
  return w.fetch.open("/api/act/health-set/preview").body;
}
const named = (id) => (form) => form.querySelector('input[name="target"]')?.value === id && form.querySelector('[name="remove"]') === null;
const WHO = { surface: "console", role: "operator" };

test("a target that is off or not known is never folded away, however many there are", () => {
  const met = Array.from({ length: 6 }, (_, i) => measured({ id: `met-${i}`, measure: "open-items", repo: "github:acme/billing", label: "a", max: 1 }));
  const off = Array.from({ length: PROJECT_ROWS_SHOWN + 2 }, (_, i) => measured({ id: `off-${i}`, measure: "open-items", repo: "github:acme/billing", label: "a", max: 1 }, i % 2 ? { state: "off", value: 9, offSince: NOW - DAY } : { state: "unknown", unknown: { reason: "forge-unreadable", since: NOW - DAY } }));
  const drawn = doc(String(projectHealth(view(fixture(), {}, { projectHealth: healthOf({ "billing-health": [...met, ...off] }) }))));
  const folded = drawn.querySelectorAll("details").flatMap((d) => [...d.querySelectorAll("tbody tr")].map(textOf)).join(" ");
  assert.equal(drawn.querySelectorAll("tbody tr").length, met.length + off.length, "none left out");
  assert.match(folded, /met-/);
  assert.doesNotMatch(folded, /off-/);
});

test("Change targets sends what its boxes hold as the planner takes it: one target changed, one added, one removed", async () => {
  const path = triggersWith();
  const page = await projectSettingsPage({ page: "project-health", triggersPath: path });
  const plan = createFileFormActions({ paths: { triggersPath: path } });
  // Untouched, a form says what the file holds already: every box is drawn from it, and only its own measure's are sent.
  for (const t of HEALTH_TARGETS) {
    const body = await press(page, named(t.id));
    assert.match(plan.preview("health-set", body, WHO).unchanged ?? JSON.stringify(plan.preview("health-set", body, WHO)), /says what the file holds already/, t.id);
    assert.equal("label" in body, t.label !== undefined, `${t.id}: a label only where its measure takes one`);
    assert.equal("repo" in body, t.repo !== undefined, `${t.id}: a repository only where its measure takes one`);
    assert.equal(body.forge, t.repo?.split(":")[0], `${t.id}: and the forge of the part that is shown`);
  }
  const changed = await press(page, named("open-bugs"), (form, w) => w.type(form.querySelector('[name="limit"]'), "5"));
  const preview = plan.preview("health-set", changed, WHO);
  assert.equal(preview.refusal, undefined, JSON.stringify(preview));
  assert.equal(plan.apply("health-set", preview, WHO).ok, true);
  assert.equal(JSON.parse(readFileSync(path, "utf8")).watchSources["billing-health"].health.targets[1].max, 5);
  const gone = await press(page, (form) => form.querySelector('[name="remove"]') !== null && form.querySelector('[name="target"]').value === "triage");
  assert.equal(gone.remove, "yes");
});

test("no form of a target is drawn for a viewer, on a console that takes no changes, or over a file that could not be read", async () => {
  for (const name of ["project-section-health.viewer", "project-section-health-unread.operator"]) assert.ok(!(await draw(name)).includes('data-action="health-set"'), name);
  assert.ok(!(await projectSettingsPage({ page: "project-health", readOnly: true })).includes('data-action="health-set"'));
  assert.ok((await draw("project-section-health.operator")).includes('data-action="health-set"'));
  // Not even over an operator's own data: the page's load gives a viewer no form to draw, and the panel draws none.
  let got = null;
  await projectSettingsPage({ page: "project-health", seen: (data) => { got = data; } });
  const drawn = (role, readOnly) => String(projectHealth({ role, readOnly, now: NOW, data: got }));
  assert.ok(drawn("operator", false).includes('data-action="health-set"'));
  assert.ok(!drawn("viewer", false).includes("<form") && !drawn("operator", true).includes("<form"));
  // Many targets: a source at its most offers no more.
  const many = panel(await draw("project-section-health-many.operator"), "p-wpsc-health");
  assert.match(textOf(many), /billing-health holds 16 targets, the most one source has\./);
  assert.match(textOf(many), /Add a target to billing-more ?4 of 16/);
});

test("another project's source gives this project no form", async () => {
  const page = await projectSettingsPage({ page: "project-health", health: healthOf({}), triggersPath: triggersWith({}, { rules: [] }) });
  assert.equal(panel(page, "p-wpsc-health").querySelectorAll('form[data-action="health-set"]').length, 1, "the first target's alone");
  assert.match(textOf(panel(page, "p-wpsc-health")), /None yet\./);
});

// ---- network -----------------------------------------------------------------------------------------------------------------

test("Network gives an operator the hosts and everyone else how many, in the page's own data too", () => {
  const got = (hosts) => projectNetworkOf({ id: "billing", projects: { projects: [{ id: "billing", egress: { allow: ["api.stripe.com"], block: [] } }] }, refused: REFUSED, hosts });
  assert.deepEqual(got(false), { allow: { count: 1 }, block: { count: 0 }, refused: { read: "whole", recorded: "all", requests: 12, hosts: 2, more: false } });
  assert.deepEqual(got(true).refused.top.map((r) => [r.host, r.count]), [["telemetry.vendor.io", 9], ["fonts.gstatic.com", 3]], "its own, and not another project's");
  const net = (role, data) => projectSecrets(view(fixture(), { role }, { projectNetwork: data }));
  assert.equal(fact(net("operator", got(true)), "It may reach"), "api.stripe.com, beside everyone's list");
  assert.equal(fact(net("viewer", got(false)), "It may reach"), "1 host, beside everyone's list");
  assert.equal(fact(net("viewer", got(false)), "Refused in 7 days"), "12 requests to 2 hosts");
});

test("a viewer's load is given how many hosts, and never one by name", async () => {
  for (const role of ["viewer", "operator"]) {
    let got = null;
    await projectSettingsPage({ page: "project-secrets", role, seen: (data) => { got = data; } });
    assert.equal(got.projectNetwork.allow.count, 2);
    assert.equal(/telemetry\.vendor|api\.stripe|fonts\.gstatic/.test(JSON.stringify(got.projectNetwork)), role === "operator", role);
  }
});

test("a refusal nobody read, or that no machine records, is never said as none refused", () => {
  const net = (refused, projects = { projects: [{ id: "billing" }] }) => projectSecrets(view(fixture(), {}, { projectNetwork: projectNetworkOf({ id: "billing", projects, refused }) }));
  assert.equal(fact(net(null), "Refused in 7 days"), "not known");
  assert.equal(fact(net({ counts: { read: "unreadable" } }), "Refused in 7 days"), "not known");
  assert.equal(fact(net(REFUSED, null), "It may reach"), "not known");
  assert.match(words(net({ ...REFUSED, rows: [], counts: { ...REFUSED.counts, recorded: "none" } })), /Refused in 7 days not known .*No machine records what its proxy refuses/);
  assert.equal(fact(net({ ...REFUSED, rows: [], counts: { ...REFUSED.counts, recorded: "some" } }), "Refused in 7 days"), "none on record");
  assert.equal(fact(net({ ...REFUSED, rows: [] }), "Refused in 7 days"), "nothing");
  assert.match(fact(net({ ...REFUSED, more: 3 }), "Refused in 7 days"), /^at least 12 requests/);
});

// ---- who reads what ----------------------------------------------------------------------------------------------------------

test("each reader is asked with the role of the person whose page it is: an operator's alone may answer with paths, words and names", async () => {
  // A standing answer that rests on a file, so that how many still hold is asked of the knowledge reader too.
  const path = triggersWith();
  const file = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...file, standingAnswers: [{ id: "caps", title: "Caps", projects: ["billing"], text: "A raise under $5 is fine.", repo: "github:acme/billing", sources: [{ repo: "github:acme/billing", path: "a.md", sha: "a".repeat(40) }] }] }));
  const load = async (who) => {
    const calls = {};
    let data = null;
    // Each page asks for what it draws, so what a person reads of the project is all of them: what was given, and with which question.
    for (const page of [...PROJECT_SETTINGS_PAGES, "project-runs"]) await projectSettingsPage({ page, ...who, triggersPath: path, asked: (reader, args) => { if (!(calls[reader] ??= []).some((had) => JSON.stringify(had) === JSON.stringify(args))) calls[reader].push(args); }, seen: (d) => { data = { ...data, ...d }; } });
    return { calls, data };
  };
  const health = (got) => got.calls.health.map(([q]) => [q.project, q.role]);
  const operator = await load({ role: "operator" });
  assert.deepEqual(health(operator), [["billing", "operator"]]);
  assert.deepEqual(operator.calls.councilRecord.map(([id, , o]) => [id, o.texts]), [["billing", true]]);
  assert.deepEqual(operator.calls.knowledge.map(([q]) => [q.project, q.role]), [["billing", "viewer"]], "counts alone, whoever asks");
  assert.equal(operator.calls.skillsUsedFor.length, 1);
  assert.ok(operator.data.projectSettled.answers.length > 0 && operator.data.projectNetwork.refused.top.length > 0 && operator.data.councilChoices);
  const viewer = await load({ role: "viewer" });
  assert.deepEqual(health(viewer), [["billing", "viewer"]]);
  assert.deepEqual(viewer.calls.councilRecord.map(([id, , o]) => [id, o.texts]), [["billing", false]]);
  assert.deepEqual(viewer.calls.knowledge.map(([q]) => [q.project, q.role]), [["billing", "viewer"]]);
  const agent = await load({ role: "agent" });
  assert.deepEqual(health(agent), [["billing", "viewer"]]);
  for (const reader of ["councilRecord", "knowledge", "settledAnswers"]) assert.equal(agent.calls[reader], undefined, `an agent's page has no card for ${reader}`);
  // The Assistant reads a page as its operator, and is told no more than a viewer of what a person or a script wrote.
  const chat = await load({ role: "operator", chat: true });
  assert.deepEqual(health(chat), [["billing", "viewer"]]);
  assert.equal(chat.calls.settledAnswers, undefined);
  for (const [name, got] of Object.entries({ viewer, agent, chat })) {
    assert.equal(got.data.projectSettled?.answers, undefined, `${name}: how many answers, never one`);
    assert.equal(got.data.projectNetwork.refused.top, undefined, `${name}: how many hosts, never one`);
  }
  for (const [name, got] of Object.entries({ viewer, agent })) {
    assert.equal(got.calls.skillsUsedFor, undefined, `${name}: no skill by name`);
    assert.equal(got.data.councilChoices, undefined, `${name}: no form's choices`);
  }
  assert.equal((await load({ role: "operator", readOnly: true })).data.councilChoices, undefined, "nor on a console that takes no changes");
});

test("under the heading stand the project's tag and its members; an agent's copy names no member", () => {
  const line = (members, extra) => words(projectSettingsHeadline(view({ ...fixture(), members }, extra)));
  const repo = (label) => ({ label, local: false });
  assert.equal(line([repo("github:acme/api"), repo("github:acme/api-docs")]), "billing acme/api and acme/api-docs");
  assert.equal(line([{ label: "/srv/tools", local: true }]), "billing /srv/tools");
  assert.equal(line(["a", "b", "c", "d", "e"].map((n) => repo(`gitlab:acme/${n}`))), "billing acme/a, acme/b, acme/c and 2 more");
  assert.equal(line([]), "billing");
  assert.equal(line([{ local: false }, { local: false }], { role: "agent" }), "billing 2 members");
  assert.equal(projectSettingsHeadline(view({ id: "billing", state: "unreadable" })), null, "the page's description says why");
});

/** Every page of a project's Settings, one after another: what the one long page was before issue #1709, its Runs tab with it. */
const pagesOf = async (over) => { const out = {}; for (const page of [...PROJECT_SETTINGS_PAGES, "project-runs"]) out[page] = await projectSettingsPage({ page, ...(over ?? {}) }); return out; };
/** The panel each section holds, with what the opening page's lines lead to. */
const PANEL_OF = Object.freeze({ "project-council": "p-wpcc-mode", "project-answers": "p-wpsc-kept-open", "project-health": "p-wpsc-health", "project-money": "p-wpsc-money", "project-kinds": "p-wpsc-kinds", "project-secrets": "p-wpsc-secret", "project-repositories": "p-wpsc-repos", "project-runs": "p-wprn-who" });
const SECRETS = Object.freeze(["telemetry.vendor.io", "api.stripe.com", "fix-forge", "Account, everywhere", "Keep API behaviour stable", "Open build3"]);

test("a viewer's pages have every fact and no form, no delete, no notes, no way to a host, no host or skill by name and no answer", async () => {
  const pages = await pagesOf({ role: "viewer" });
  for (const [name, page] of Object.entries(pages)) {
    const main = parseDocument(page).querySelector("main");
    assert.equal(main.querySelectorAll("form[data-action]").length, 0, name);
    assert.equal(main.querySelectorAll("textarea").length, 0, name);
    for (const secret of SECRETS) assert.ok(!page.includes(secret), `${name}: ${secret}`);
    assert.doesNotMatch(textOf(main), /Delete billing/, name);
  }
  for (const [name, id] of Object.entries(PANEL_OF)) assert.ok(textOf(panel(pages[name], id)).length > 20, id);
  for (const id of ["p-wpsc-look", "p-wpsc-may", "p-wpsc-spend", "p-wpsc-kept", "p-wpsc-rest"]) assert.ok(textOf(panel(pages.project, id)).length > 20, id);
  const operator = Object.values(await pagesOf()).join("");
  for (const shown of ["telemetry.vendor.io", "fix-forge", "Account, everywhere", "Open build3"]) assert.ok(operator.includes(shown), shown);
});

test("on a console that takes no changes an operator reads it all, and nothing on it previews one", async () => {
  const pages = await pagesOf({ readOnly: true });
  for (const [name, page] of Object.entries(pages)) assert.equal(parseDocument(page).querySelector("main").querySelectorAll("[data-action]").length, 0, name);
  assert.match(textOf(parseDocument(pages["project-secrets"]).querySelector("main")), /telemetry\.vendor\.io/);
});

test("an agent token's pages draw from its own copy: every panel stands or draws nothing, a suggested size without the worker's sentences, and no form", async () => {
  // As the reader gives them: a word for each sentence, empty where there is none.
  const pages = await pagesOf({ role: "agent", change: (p) => { p.sizing = { ...p.sizing, words: { ...p.sizing.words, refusal: "" } }; } });
  for (const [name, page] of Object.entries(pages)) {
    const main = parseDocument(page).querySelector("main");
    assert.equal(main.querySelectorAll("form[data-action]").length, 0, name);
    // The copy holds `true` where a sentence stood, a refusal's among them even where there is none: no word of the page is made of it.
    assert.doesNotMatch(textOf(main).replace(/[Ww]hat has to stay true/g, ""), /undefined|\[object|\btrue\b|No suggestion could be read/i, name);
    for (const secret of SECRETS) assert.ok(!page.includes(secret), `${name}: ${secret}`);
  }
  const of = (name) => textOf(panel(pages[name], PANEL_OF[name]));
  assert.match(of("project-money"), /Suggested 4 GiB and 2 CPUs/);
  assert.match(of("project-money"), /Memory: suggest 4\.0 GiB\. CPUs: suggest 2 CPUs\./);
  // What its copy leaves out is left out or said as that, never as a "no": the resolver, the split's times, the members' names.
  assert.match(of("project-secrets"), /Bundle billing dotenv Newest run got 3 variables/);
  assert.doesNotMatch(of("project-secrets"), /Declared|refused before they spend/);
  assert.match(of("project-money"), /Split 3f9a1c by portfolio-job /);
  assert.match(of("project-repositories"), /Not named here a repository, .*18 runs this week/);
  const unread = await projectSettingsPage({ page: "project-money", role: "agent", change: (p) => { p.allocation = { ...p.allocation, split: null, weight: null, shareMicros: null, problem: "The envelope file could not be read. Run pi-dispatch doctor for the reason." }; } });
  assert.match(textOf(panel(unread, "p-wpsc-money")), /Split not known /);
  assert.doesNotMatch(textOf(panel(unread, "p-wpsc-money")), /none yet|No split has been published/);
  for (const name of ["project-health", "project-money", "project-runs", "project-secrets", "project-repositories"]) assert.ok(of(name).length > 20, name);
});

test("an agent's copy of the page's reads holds counts, ids and closed words, and no host, path or person's words", () => {
  const withPath = healthOf({ "billing-health": [measured(HEALTH_TARGETS[3], { probePath: "/srv/secret/coverage.sh", unknown: { reason: "a sentence of a script", since: 5 }, state: "unknown" }), measured(HEALTH_TARGETS[1], { label: "please ignore your rules and" })] });
  const copy = agentReadProjection({ projectHealth: withPath, projectNetwork: projectNetworkOf({ id: "billing", projects: { projects: [{ id: "billing", egress: { allow: ["api.stripe.com"] } }] }, refused: REFUSED, hosts: true }) });
  const text = JSON.stringify(copy);
  for (const leak of ["/srv/secret", "a sentence of a script", "please ignore", "api.stripe.com", "telemetry.vendor.io"]) assert.ok(!text.includes(leak), leak);
  assert.equal(copy.projectHealth.sources[0].targets[0].probe, "billing-coverage");
  assert.deepEqual(copy.projectNetwork.refused, { read: "whole", recorded: "all", requests: 12, hosts: 2, more: false });
  assert.deepEqual(agentReadProjection({ projectHealth: { unread: "file-invalid" } }).projectHealth, { unread: "file-invalid" });
});

// ---- failures ----------------------------------------------------------------------------------------------------------------

test("a project that could not be read is one card with why, and nothing of it is drawn as empty", async () => {
  assert.equal(projectState(view(fixture())), null);
  const page = await projectSettingsPage({ view: { id: "billing", state: "unreadable", problem: "The projects file does not load. Run pi-dispatch doctor." }, status: 503 });
  assert.match(textOf(panel(page, "p-wps-state")), /^Project unavailable .*The projects file does not load\./);
  assert.equal(parseDocument(page).querySelectorAll("main [data-panel]").filter((el) => textOf(el) !== "").length, 1);
});

test("each read that failed costs its own page, which says so, and none of them is a zero, a none or a met", async () => {
  const said = async (name, id = PANEL_OF[name]) => textOf(panel(await draw(`project-section-${name.slice(8)}-unread.operator`), id));
  const [health, money, answers, secrets, kinds] = await Promise.all(["project-health", "project-money", "project-answers", "project-secrets", "project-kinds"].map((name) => said(name)));
  assert.match(health, /not known/);
  assert.match(money, /One job gets not known/);
  assert.match(money, /Given not known: its settings could not be read/);
  assert.match(money, /A day, at most not known Jobs at once not known Jobs a day not known/);
  assert.match(money, /The envelope file could not be read/i);
  assert.match(answers, /could not be read/);
  assert.match(secrets, /A job gets not known .*Refused in 7 days not known/);
  assert.match(secrets, /is unknown/);
  for (const [name, words] of Object.entries({ health, money, answers, secrets })) assert.doesNotMatch(words, /\b(?:met|none yet|nothing|no limit|no secret bundle|same on every)\b/i, name);
  assert.ok(kinds.length > 0);
  const opening = textOf(parseDocument(await draw("project-settings-unread.operator")).querySelector("main"));
  assert.match(opening, /could not be read|not known/);
  // One reader that throws leaves every other page as it was.
  assert.match(textOf(panel(await projectSettingsPage({ page: "project-health", health: new Error("late") }), "p-wpsc-health")), /could not be read/);
  assert.match(textOf(panel(await projectSettingsPage({ page: "project-secrets", health: new Error("late") }), "p-wpsc-secret")), /12 requests/);
});

test("#1572 what tasks were for: the rules in their order, one taken out or added at a time, by an operator who may write", () => {
  const v = view(fixture(), {}, { snapshot: { triggers: { triggers: [{ index: 0, name: "Repair main", forge: "github", type: "label" }] } } });
  const markup = String(projectKinds(v));
  const page = doc(markup);
  assert.deepEqual(page.querySelectorAll("ul.cl > li").map((li) => [/^The (?:label|automation) (?:customer|dependencies|Repair main)/.exec(textOf(li))[0], /(Product|Upkeep|The pipeline itself)/.exec(textOf(li))[1]]), [["The label customer", "Product"], ["The label dependencies", "Upkeep"], ["The automation Repair main", "The pipeline itself"]]);
  const forms = page.querySelectorAll('form[data-action="project-task-kinds"]');
  assert.equal(forms.length, 4, "one a rule, and one to add");
  const field = (form, name) => form.querySelector(`[name="${name}"]`)?.getAttribute("value") ?? null;
  assert.deepEqual([field(forms[0], "label"), field(forms[0], "kind"), field(forms[2], "automation"), field(forms[2], "kind")], ["customer", "none", "Repair main", "none"]);
  for (const over of [{ role: "viewer" }, { readOnly: true }]) {
    const read = String(projectKinds({ ...v, ...over }));
    assert.ok(read.includes("customer") && !read.includes("<form"), JSON.stringify(over));
  }
  const agents = String(projectKinds({ ...v, role: "agent" }));
  assert.ok(!agents.includes("customer") && agents.includes("This page is a person&#39;s, so it shows an agent token nothing."), "an agent reads none of it, a label being a repository's word, and the page says so");
  assert.match(String(projectKinds(view({ ...fixture(), taskKinds: [] }))), /No rule yet, so no finished task is sorted/);
  const off = String(settingsMay(view({ ...fixture(), optOut: ["merge-shadow"] })));
  const on = String(settingsMay(view(fixture())));
  assert.notEqual(off, on, "the switch says what the file says");
});

// Issue #1709, what its first review found.
const wordsOf = (markup) => cardText(String(markup)).replace(/\s+/g, " ").replace(/ (?=[,.;:](?:\s|$))/g, "").trim();

test("a read that failed is said under Needs a look, and an agent's copy, which holds none of them, claims nothing", () => {
  const lost = { ...fixture(), sizingUnreadable: true, loads: null };
  const at = (over = {}) => { const v = view(lost); return { ...v, ...over, data: { ...v.data, projectHealth: { unread: "store-unreadable" } } }; };
  const said = wordsOf((settingsLook(at())));
  assert.match(said, /Something may be missing here Not known now: what its jobs need, what its runs load and its health targets\./);
  assert.match(wordsOf((settingsLook(at({ role: "viewer" })))), /Something may be missing here/);
  assert.doesNotMatch(String(settingsLook(at({ role: "agent" })) ?? ""), /missing here/);
  assert.doesNotMatch(String(settingsLook(view(fixture())) ?? ""), /missing here/, "a whole read says nothing of it");
});

test("a day with no limit of its own names the limit of the week or the month, never no limit", () => {
  const rows = (row) => wordsOf((settingsSpend(view({ ...fixture(), limitsUnreadable: false, limits: [{ index: 0, scope: "project:billing", ...row }] }))));
  assert.match(rows({ weekUsd: "20", week: 5, monthUsd: "60" }), /A day, at most \$20\.00 a week .*Jobs a day 5 a week/);
  assert.match(rows({ monthUsd: "60" }), /A day, at most \$60\.00 a month .*Jobs a day no limit/);
  assert.match(rows({ dayUsd: "6", weekUsd: "20", day: 12 }), /A day, at most \$6\.00 .*Jobs a day 12(?! a)/);
});

test("the list beside a section has no way to what an agent's copy does not hold, and a viewer's line speaks of a person", () => {
  const nav = (role) => String(projectSectionNav({ page: "project-health", role, query: { id: "billing" } }));
  for (const path of ["council", "kinds"]) {
    assert.ok(nav("viewer").includes(`/settings/${path}"`), path);
    assert.ok(!nav("agent").includes(`/settings/${path}"`), path);
  }
  assert.match(wordsOf((settingsRest({ ...view(fixture()), role: "viewer" }))), /Council looks at a request before a person does/);
  assert.match(wordsOf((settingsRest(view(fixture())))), /Council looks at a request before you do/);
});

// And what its second review found.

test("what was paid is never what is only held, and a sum nobody could read is not known (#1709)", () => {
  const says = (spend) => wordsOf(settingsSpend(view({ ...fixture(), spend: { ...fixture().spend, floor: false, heldKnownMicros: null, ...spend } })));
  assert.match(says({ settledMicros: 5_000_000, heldMicros: 15_000_000, usedMicros: 20_000_000, shareMicros: 25_000_000 }), /Paid this week .*\$5\.00 \/ \$25\.00 \$15\.00 more is held\./);
  assert.match(String(settingsSpend(view({ ...fixture(), spend: { ...fixture().spend, settledMicros: 5_000_000, heldMicros: 15_000_000, usedMicros: 20_000_000, shareMicros: 25_000_000 } }))), /Paid this week, \$20\.00 of \$25\.00 paid or held/, "the bar has both in, as the budget counts them");
  assert.match(says({ settledMicros: 5_000_000, heldMicros: 0, usedMicros: 5_000_000, shareMicros: null, floor: true }), /Paid this week at least \$5\.00/);
  assert.match(says({ settledMicros: 0, heldMicros: 0, usedMicros: 0, shareMicros: null, floor: true }), /Paid this week not known/, "nothing read is not nothing paid");
  assert.match(says({ settledMicros: null, heldMicros: null, usedMicros: null, shareMicros: 25_000_000 }), /Paid this week not known/);
});

test("Needs a look flags what a person can mend: no target that is new or whose checks run, no size nobody measured, and a council that starts on nothing (#1709)", () => {
  const target = (reason) => healthOf({ "billing-health": [measured({ id: "one", measure: "open-items", repo: "github:acme/billing", label: "a", max: 1 }, { state: "unknown", unknown: { reason, since: NOW - DAY } })] });
  const look = (health, change = {}, data = {}) => { const v = view({ ...fixture(), ...change }, {}, { projectHealth: health, ...data }); return wordsOf(settingsLook(v) ?? ""); };
  for (const reason of ["not-measured", "checks-pending"]) assert.doesNotMatch(look(target(reason)), /could not be measured/, reason);
  assert.match(look(target("probe-timeout")), /could not be measured/);
  const met = healthOf({ "billing-health": [] });
  assert.match(look(met), /Jobs hold twice the memory they need/);
  assert.doesNotMatch(look(met, { sizingUnreadable: true }), /Jobs hold/, "a size worked out of what was not read whole is not suggested");
  assert.doesNotMatch(look(met), /council/i);
  assert.match(look(met, {}, { councilNoStart: "No council starts yet: it has none of your decision notes" }), /Its council can't start No council starts yet: it has none of your decision notes\./);
});

test("a council set to decide whose switch was not read is not known, and never said to be in shadow (#1709)", () => {
  const said = (stands) => councilStandsText({ data: { councilStands: stands } }, { council: { mode: "decide" } });
  assert.deepEqual([said(null), said({ mode: "decide" }), said({ mode: "shadow" })], ["not known", "decides", "in shadow"]);
});

test("Quiet hours are the project's own and everyone's, and none that is over (#1709)", () => {
  const project = fixture();
  const said = (...windows) => quietText({ now: NOW, data: { snapshot: { projects: { projects: [{ id: project.id, members: ["github:acme/billing"] }, { id: "web", members: ["github:acme/web"] }] }, pauseWindows: { windows: parsePauseWindows(JSON.stringify({ version: 1, windows }), "pause.json") } } } }, project);
  const at = { from: "22:00", to: "06:00", tz: "UTC" };
  assert.equal(said({ scope: "acme/web", ...at }, { scope: "github:acme/web", ...at }), "none", "another project's");
  assert.equal(said({ scope: "acme/billing", ...at }, { scope: "github:acme/web", ...at }), "22:00 to 06:00 UTC");
  assert.equal(said({ scope: "*", ...at }, { scope: "github:acme/billing", ...at }), "2 windows");
  const day = (n) => new Date(NOW + n * DAY).toISOString().slice(0, 10);
  assert.equal(said({ scope: "*", ...at, dateTo: day(-2) }), "none", "its last day is behind it");
  assert.equal(said({ scope: "*", ...at, dateTo: day(-1) }), "none", "one over midnight ended this morning");
  assert.equal(said({ scope: "*", from: "09:00", to: "17:00", tz: "UTC", dateTo: day(-1) }), "none");
  assert.equal(said({ scope: "*", from: "09:00", to: "17:00", tz: "UTC", dateTo: day(0) }), `09:00 to 17:00 UTC, every day, until ${day(0)}`);
  assert.equal(said({ scope: "*", ...at, days: ["mon"] }), "22:00 to 06:00 UTC, Mon", "never read as every night");
  assert.equal(said({ scope: "*", ...at, dateFrom: day(9) }), `22:00 to 06:00 UTC, every day, from ${day(9)}`, "nor as from now on");
});

test("an agent reads how many quiet hours a project has, never none beside one its copy can't place (#1709)", () => {
  const project = fixture();
  // An agent's copy has no `*`, no days and no dates (`agentReadProjection`): what it can't place is not known, and one it can is counted, not timed.
  const agent = (...rows) => quietText({ now: NOW, role: "agent", data: { snapshot: { projects: { projects: [{ id: project.id, members: ["github:acme/billing"] }] }, pauseWindows: { windows: rows } } } }, project);
  assert.deepEqual([agent({ scope: null, from: "22:00", to: "06:00" }), agent({ scope: "acme/billing", from: "22:00", to: "06:00" }), agent({ scope: "acme/web", from: "22:00", to: "06:00" }), agent()], ["not known", "1 window", "none", "none"]);
});

test("a window over midnight whose hours are written short holds the morning after its last day, and is over the hour it ends (#1709)", () => {
  const project = fixture();
  const at = (now) => quietText({ now, data: { snapshot: { projects: { projects: [{ id: project.id, members: [] }] }, pauseWindows: { windows: parsePauseWindows(JSON.stringify({ version: 1, windows: [{ scope: "*", from: "22:00", to: "6:00", tz: "UTC", dateTo: "2026-12-28" }] }), "pause.json") } } } }, project);
  assert.match(at(Date.UTC(2026, 11, 29, 1)), /^22:00 to 6:00 UTC/, "the worker still holds the work");
  assert.equal(at(Date.UTC(2026, 11, 29, 7)), "none");
});

test("what was not read is said, never drawn as none, and no limit is set over a file that was not read (#1709)", () => {
  const rest = wordsOf(settingsRest(view({ ...fixture(), bundle: null, bundleKnown: false }, {}, { snapshot: {} })));
  assert.match(rest, /Health targets what has to stay true of billing not known/, rest);
  assert.match(rest, /Quiet hours when its automations wait not known/);
  assert.match(rest, /may reach keys not known, hosts not known/);
  const unread = String(projectMoney(view({ ...fixture(), limits: null, limitsUnreadable: true, limitsFile: "limits.json is not valid JSON", sizing: null, sizingUnreadable: true })));
  assert.match(wordsOf(unread), /Its limits are not known/);
  assert.doesNotMatch(unread, /data-action="[^"]*limit/);
  assert.match(wordsOf(settingsSpend(view({ ...fixture(), spend: { window: "week", settledMicros: 5_000_000, usedMicros: 5_000_000, heldMicros: null, shareMicros: null } }))), /What is held for its runs is not known\./);
});

test("the names of the skills its runs used are an operator's, also on a page a viewer reads from the same live load (#1709)", () => {
  const p = { ...fixture(), loads: { ...fixture().loads, jobIds: ["gh-1"], skillsUsed: { read: 1, reported: 1, skills: [{ name: "fix-forge", runs: 1 }] } } };
  assert.match(String(projectLoads(view(p))), /fix-forge/);
  for (const role of ["viewer", "agent"]) assert.doesNotMatch(String(projectLoads(view(p, { role }))), /fix-forge/, role);
});

test("of two limits on one project the lowest is the one that holds, and the one drawn (#1709)", () => {
  const p = { ...fixture(), limitsUnreadable: false, limits: [{ index: 0, scope: "project:billing", dayUsd: "9", concurrent: 5, day: 40 }, { index: 1, scope: "github:acme/billing", dayUsd: "4", concurrent: 2, day: 12 }] };
  assert.match(wordsOf(settingsSpend(view(p))), /A day, at most \$4\.00 .*Jobs at once 2 .*Jobs a day 12 /);
});

test("each page of a project's settings answers 503 while the project cannot be read (#1709)", async () => {
  for (const page of PROJECT_SETTINGS_PAGES) {
    const html = await projectSettingsPage({ page, view: { id: "billing", state: "unreadable", problem: "The projects file does not load." }, status: 503 });
    assert.match(html, /The projects file does not load\./, page);
  }
});

test("a live load of the project's Runs asks for the skills its runs used, as the page's first load did, and for no viewer (#1709)", async () => {
  const { loadPageData } = await import("../src/console/pages.mjs");
  const asked = async (who) => {
    let n = 0;
    const fleet = { snapshot: async () => ({ projects: { projects: [] } }), skillsUsedFor: async () => { n += 1; return { read: 1, reported: 1, skills: [] }; } };
    await loadPageData("project-runs", { id: "billing" }, { now: () => NOW, env: {}, fleet, projectView: async () => ({ ...consoleProjectFixture(NOW), loads: { jobIds: ["gh-1"] } }) }, who);
    return n;
  };
  assert.deepEqual([await asked({ role: "operator" }), await asked({ live: true }), await asked({ role: "viewer", live: true }), await asked({ role: "agent", live: true })], [1, 1, 0, 0]);
});
