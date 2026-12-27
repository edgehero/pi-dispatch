/**
 * A project's Settings (issue #1363, the WorkProjectSettings card): each panel's facts, what each role may press, the health targets'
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
import { hrefOf } from "../src/console/addresses.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { HEALTH_REASON_WORDS, projectHealth } from "../src/console/panels/project-health.mjs";
import { PROJECT_ROWS_SHOWN, sizeText } from "../src/console/panels/project-parts.mjs";
import { projectAllocation, projectBundle, projectDefaults, projectDelete, projectKinds, projectLimits, projectMembers, projectNetwork, projectRunsHere, projectSettingsHeadline, projectSkillsUsedRow, projectState } from "../src/console/panels/project-settings.mjs";
import { layoutProjectSizingChart, projectSizing, projectSizingChart, sizeCallText } from "../src/console/panels/project-size.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { projectNetworkOf } from "../src/project-network.mjs";
import { consoleProjectFixture } from "./helpers/console-project-fixture.mjs";
import { HEALTH, HEALTH_TARGETS, PROJECT_SETTINGS_DRAW, REFUSED, healthOf, measured, projectSettingsPage, triggersWith } from "./helpers/project-settings-goldens.mjs";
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
  const said = words(projectSizing(view(p)));
  assert.match(said, /Memory: suggest 4\.0 GiB\. p95 peak 5\.9 GiB, largest 5\.9 GiB, over 23 runs/);
  assert.match(said, /They ask for 12\.0 GiB/);
  assert.match(said, /host's CPU ceiling, which a job's cpus do not change/);
  assert.equal(JSON.stringify(p.sizing), before);
  p.sizing.memory = { reason: "oom-killed", suggested: null };
  p.sizing.words.memory = "2 runs ended oom-killed (the largest size killed 8g)";
  assert.match(words(projectSizing(view(p))), /Memory: oom-killed\. 2 runs ended oom-killed \(the largest size killed 8\.0 GiB\)/);
  p.size = { ...p.size, cpuSource: "deployment settings" };
  assert.match(fact(projectSizing(view(p)), "Given"), /^8 GiB and 4 CPUs a job ?memory from project row, CPUs from deployment settings$/);
});

test("the suggested size is a press that previews it, and the same change as a line to copy, for an operator who may change it alone", () => {
  const p = fixture();
  const page = doc(String(projectSizing(view(p))));
  const form = page.querySelector('form[data-action="limit-edit"]');
  assert.equal(form.querySelector('[name="index"]').getAttribute("value"), "2");
  assert.deepEqual(JSON.parse(form.querySelector('[name="limit"]').getAttribute("value")), { memory: "4g", cpus: 2 });
  assert.equal(sizeCallText(p.sizing.action), 'dispatch_limit_edit {"index":2,"memory":"4g","cpus":2}');
  assert.ok(String(projectSizing(view(p))).includes("dispatch_limit_edit {&quot;index&quot;:2,&quot;memory&quot;:&quot;4g&quot;,&quot;cpus&quot;:2}"));
  assert.ok(String(projectSizing(view(p))).includes("data-copy"));
  for (const who of [{ readOnly: true }, { role: "viewer" }]) {
    const markup = String(projectSizing(view(p, who)));
    assert.doesNotMatch(markup, /data-copy|dispatch_limit_edit|data-action/, JSON.stringify(who));
    assert.match(markup, /p95 peak 2\.0 GiB/);
    assert.match(markup, /class="wps-chart"/);
  }
  Object.assign(p.sizing, { call: null, action: null, memory: { reason: "not-enough-runs" }, cpu: { reason: "not-enough-runs" } });
  const none = String(projectSizing(view(p)));
  assert.equal(fact(none, "Suggested"), "not enough runs yet");
  assert.doesNotMatch(none, /data-copy|Preview this size/);
});

/** One flow's own figures, as `readSizeSuggestions` hands them over (issue #1610). */
const flowSize = (flow, over = {}) => ({ flow, triggers: [3], sized: true, shared: [], memory: { current: 6144, suggested: 4096, reason: "oversized", held: null }, cpu: { current: 100, suggested: null, reason: "fits", held: null }, call: `dispatch_trigger_edit {"index":3,"memory":"4g"}`, refusal: null, words: { memory: "p95 peak 2g, largest 3g, over 24 runs", cpu: "", memoryHeld: "", refusal: "", byHand: "" }, ...over });

/** One automation's own size, as `sizedBy` holds it (issue #1363). */
const ownSize = (index, over = {}) => ({ index, flow: null, memMiB: null, cpuCenti: null, idle: false, ...over });

test("a size an automation sets is not called the project's: Given says so, and its flow has a line of its own (issue #1610)", () => {
  const p = fixture();
  assert.match(fact(projectSizing(view(p)), "Given"), /from the project row$/, "no automation has a size");
  p.sizing.flows = [flowSize("fix", { sized: false, memory: { current: 8192, suggested: 10240, reason: "oom-killed", held: null } })];
  assert.match(fact(projectSizing(view(p)), "Given"), /from the project row$/, "a flow at the project's size changes nothing of it");
  assert.match(words(projectSizing(view(p))), /Flow fix: 8 GiB and 4 CPUs a job, the project's size\. Its runs suggest 10\.0 GiB of memory/);
  p.sizing.flows.push(flowSize("review"));
  p.sizing.flows[0].triggers = [5];
  p.sizing.sizedBy = [ownSize(3, { flow: "review", memMiB: 6144, cpuCenti: 100 })];
  assert.match(fact(projectSizing(view(p)), "Given"), /from the project row, unless its automation sets its own$/);
  assert.match(words(projectSizing(view(p))), /Flow review: 6 GiB and 1 CPU a job, set on its automation\. Its runs suggest 4\.0 GiB of memory: p95 peak 2\.0 GiB, largest 3\.0 GiB, over 24 runs\. Change its automation/);
  assert.match(String(projectSizing(view(p))), /href="\/automation\/triggers\/4\/edit#p-wae-limits"/);
  assert.doesNotMatch(String(projectSizing(view(p, { role: "viewer" }))), /Change its automation/);
  // Nobody could look at the triggers file, or at any run: whether an automation sets one is not known, so it is said there too.
  for (const change of [(s) => { s.sizing.flows = undefined; s.sizing.flowsUnread = true; }, (s) => { s.sizing = null; }]) {
    const q = fixture(); change(q);
    assert.match(fact(projectSizing(view(q)), "Given"), /unless its automation sets its own$/);
  }
  // An agent's copy keeps the sizes and not the worker's sentences.
  const agent = agentReadProjection({ projectView: p });
  const said = words(projectSizing(view(agent.projectView, { role: "agent" })));
  assert.match(said, /Flow review: 6 GiB and 1 CPU a job, set on its automation\. Its runs suggest 4\.0 GiB of memory\./);
  assert.doesNotMatch(said, /undefined|true\./);
  // Thirty flows: four, and the rest folded.
  p.sizing.sizedBy = Array.from({ length: 30 }, (_, i) => ownSize(3, { flow: `flow-${i + 1}` })).slice(0, 1);
  p.sizing.flows = Array.from({ length: 30 }, (_, i) => flowSize(`flow-${i + 1}`));
  assert.match(words(projectSizing(view(p))), /Flow flow-4: .* 26 more flows .*Flow flow-30:/);
});

test("a command's own size is said, one of several automations of a flow says its own alone, and one that is off starts no job (issue #1363)", () => {
  const p = fixture();
  p.sizing.flows = [];
  p.sizing.sizedBy = [ownSize(6, { memMiB: 12288 })];
  assert.match(fact(projectSizing(view(p)), "Given"), /unless its automation sets its own$/);
  assert.match(words(projectSizing(view(p))), /Trigger #7: 12 GiB and 4 CPUs a job, set on it\. It runs a command\./);
  // Off or spent: it starts no job, so the project's size is every new job's, and its line says who still gets its own.
  p.sizing.sizedBy = [ownSize(6, { memMiB: 12288, idle: true }), ownSize(7, { flow: "fix", cpuCenti: 200, idle: true })];
  assert.match(fact(projectSizing(view(p)), "Given"), /from the project row$/);
  assert.match(words(projectSizing(view(p))), /Trigger #7: 12 GiB and 4 CPUs a job, set on it\. It runs a command\. It starts no job now, and one of its jobs still in line gets this size\./);
  assert.match(words(projectSizing(view(p))), /Trigger #8: 8 GiB and 2 CPUs a job, set on it\. It runs flow fix\. It starts no job now/);
  // Two automations run fix, and one sets a size: the other's jobs get the project's.
  p.sizing.flows = [flowSize("fix", { triggers: [1, 3] })];
  p.sizing.sizedBy = [ownSize(3, { flow: "fix", memMiB: 12288 })];
  assert.match(words(projectSizing(view(p))), /Flow fix: 8 GiB and 4 CPUs a job, the project's size, on trigger #2; 12 GiB and 4 CPUs a job, on trigger #4\. /);
  // Both set the same: one size, of the flow.
  p.sizing.sizedBy = [ownSize(1, { flow: "fix", memMiB: 12288 }), ownSize(3, { flow: "fix", memMiB: 12288 })];
  assert.match(words(projectSizing(view(p))), /Flow fix: 12 GiB and 4 CPUs a job, set on its automation\. /);
  // Limits that do not load: what the automation sets is known, and the rest is no default.
  const lost = words(projectSizing(view({ ...p, size: null })));
  assert.match(lost, /Given not known: its settings could not be read/);
  assert.match(lost, /Flow fix: 12 GiB a job, CPUs not known, set on its automation\. /);
  p.sizing.sizedBy = [];
  assert.match(words(projectSizing(view({ ...p, size: null }))), /Flow fix: a size that is not known, the project's size\. /);
  // An agent reads the same numbers.
  p.sizing.sizedBy = [ownSize(6, { memMiB: 12288 })];
  const agent = agentReadProjection({ projectView: p });
  assert.match(words(projectSizing(view(agent.projectView, { role: "agent" }))), /Trigger #7: 12 GiB and 4 CPUs a job, set on it\. It runs a command\./);
});

/** Job size over a suggestion of the worker's shape, with the worker's own sentences for it. */
const sized = (memory, cpu, change = () => {}) => {
  const p = fixture();
  const s = { memory: { current: 8192, suggested: null, fact: null, held: null, wanted: null, evidence: { samples: 4, smaller: 0, ooms: 1, largestOomMiB: 8192, p95MiB: 6000, maxPeakMiB: 7000 }, ...memory }, cpu: { current: 400, suggested: null, fact: null, evidence: { samples: 4, smaller: 0, p95CoresCenti: 300, maxCoresCenti: 350 }, ...cpu } };
  p.sizing = { ...p.sizing, ...s, words: { ...suggestionEvidence(s), refusal: "" }, call: null, action: null };
  change(p.sizing);
  return String(projectSizing(view(p)));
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
  const said = words(projectSizing(view(p, {}, { snapshot: { hostBudgets: [{ name: "mini1" }, { name: "build3", notRead: true }, { name: "build4", notRead: true }] } })));
  assert.match(said, /read in part.*Not read: build3 and build4\./);
  assert.doesNotMatch(said, /mini1/);
  const net = (role) => words(projectNetwork(view(p, { role }, { projectNetwork: projectNetworkOf({ id: "billing", projects: { projects: [{ id: "billing" }] }, refused: REFUSED }), snapshot: { hostBudgets: [{ name: "build3", notRead: true }] } })));
  assert.match(net("operator"), /Not read: build3\. What it refuses may be missing here\./);
});

// ---- runs, members, money, limits, secrets, delete ---------------------------------------------------------------------------

test("Runs and triggers here names the worst run by one catalog reason, and each trigger with its forge and its count", () => {
  const p = fixture();
  p.runs24h.worst = { jobId: "gh-stop", host: "build3", outcome: "refused", reason: "egress-proxy-missing", reasonSentence: "PRIVATE_DIAGNOSTIC" };
  assert.match(words(projectRunsHere(view(p))), /Worst: gh-stop refused on build3: its allowlist proxy is not on this host\./);
  assert.doesNotMatch(String(projectRunsHere(view(p))), /PRIVATE_DIAGNOSTIC/);
  const others = ["local", "bitbucket", "constructor", undefined];
  p.triggers = [...FORGE_KINDS, ...others].map((forge, index) => ({ index, type: "pull_request", ...(forge === undefined ? {} : { forge }), flow: "review", count: index + 1 }));
  const rows = doc(String(projectRunsHere(view(p)))).querySelectorAll("tbody tr");
  assert.deepEqual(rows.map((row) => textOf(row.querySelector("small"))), [...FORGE_KINDS.map((forge) => `pull request on ${forge}, review`), ...others.map(() => "pull request, review")]);
  assert.equal(rows[2].querySelector("a").getAttribute("href"), "/automation/triggers/3");
  assert.equal(textOf(rows[2].querySelectorAll("td").at(-1)), "3");
  // Two forge names side by side are a copy of the list, which a forge added to FORGES would not reach (#824).
  const names = FORGE_KINDS.join("|");
  for (const file of ["project", "project-settings", "project-health", "project-size"]) assert.doesNotMatch(readFileSync(new URL(`../src/console/panels/${file}.mjs`, import.meta.url), "utf8"), new RegExp(`\\b(?:${names})\\b\\W+\\b(?:${names})\\b`), file);
});

test("a history read in part gives floors, and an unread in-line count is unknown, never a number", () => {
  const p = fixture();
  Object.assign(p, { historyIncomplete: true });
  p.runs24h = { ...p.runs24h, inLine: null, inLineIncomplete: true };
  const said = words(projectRunsHere(view(p)));
  assert.match(said, /Runs at least 10/);
  assert.match(said, /In line unknown/);
  assert.doesNotMatch(said, /at least unknown/);
  assert.match(words(projectMembers(view(p))), /at least 18/);
});

test("Edit holds the members and the name people read, a form each; what refuses the members leaves the name", () => {
  const p = fixture();
  const forms = (v) => doc(String(projectMembers(v))).querySelectorAll('form[data-action="project-edit"]');
  const [members, name] = forms(view(p));
  assert.deepEqual(members.querySelectorAll("[name]").map((f) => f.getAttribute("name")), ["id", "members"], "the members' form sends no name");
  assert.match(members.querySelector("textarea").textContent, /github:acme\/billing\ngitlab:acme\/billing-ui/);
  assert.deepEqual(name.querySelectorAll("[name]").map((f) => f.getAttribute("name")), ["id", "name"], "and the name's no members");
  assert.ok(name.querySelector('[name="name"]').hasAttribute("data-sends-empty"), "an emptied name is sent, which takes it off");
  p.editRefusal = "Change the bundle in triggers.json first.";
  assert.deepEqual(forms(view(p)).map((f) => f.querySelectorAll("[name]").at(-1).getAttribute("name")), ["name"]);
  assert.match(words(projectMembers(view(p))), /Change the bundle in triggers\.json first\./);
  for (const who of [{ readOnly: true }, { role: "viewer" }]) assert.equal(forms(view(p, who)).length, 0);
});

test("a long list of members shows its first rows and folds the rest, none lost", () => {
  const p = fixture();
  p.members = Array.from({ length: 30 }, (_, i) => ({ label: `github:acme/s${i}`, local: false, count: i, last: null }));
  const page = doc(String(projectMembers(view(p, { role: "viewer" }))));
  assert.equal(page.querySelectorAll("tbody tr").length, 30);
  assert.equal(page.querySelector("details").querySelectorAll("tbody tr").length, 30 - PROJECT_ROWS_SHOWN);
  assert.equal(textOf(page.querySelector("details summary b")), "20 more members");
});

test("money keeps its exact amount in its title, and each limit reads in words with no cap said where it is most asked", () => {
  const p = fixture();
  Object.assign(p.allocation, { floorMicros: 10_123_456 });
  assert.match(String(projectAllocation(view(p))), /<span title="\$10\.123456">\$10\.12<\/span> a week/);
  p.limits = [{ index: 2, scope: "project:billing", memory: "8g", cpus: 4, day: null, week: null, month: null, concurrent: null, dayUsd: "2.50", weekUsd: null, monthUsd: null, hostShare: 50, minJobs: null }];
  const markup = projectLimits(view(p));
  assert.equal(fact(markup, "Jobs a day"), "no cap");
  assert.equal(fact(markup, "Dollars a day"), "$2.50");
  assert.equal(fact(markup, "Memory a job"), "8 GiB");
  assert.equal(fact(markup, "Of each host's budget"), "50%");
  assert.equal(fact(markup, "Jobs a week"), null, "what no row sets is not listed");
  assert.doesNotMatch(String(markup), /null|minJobs/);
});

test("no split published is said as none yet, and a split nobody could read as not known, never as a weight of 0", () => {
  const p = fixture();
  Object.assign(p.allocation, { weight: null, totalWeight: 0, shareMicros: null, split: null, problem: null });
  assert.equal(fact(projectAllocation(view(p)), "Weight"), "none yet");
  assert.match(fact(projectAllocation(view(p)), "Share"), /^none yet of the/);
  p.allocation.problem = "The split could not be read.";
  assert.match(fact(projectAllocation(view(p)), "Weight"), /^unknown of/);
  assert.match(fact(projectAllocation(view(p)), "Split"), /^not known: the split could not be read/);
});

test("the bundle shows names alone, and what the operator typed for it never comes back", () => {
  const p = fixture();
  p.bundleResolvers = ["vault-bundle"];
  assert.match(fact(projectBundle(view(p)), "Newest run got"), /^DB_URL, STRIPE_KEY, SENTRY_DSN/);
  assert.equal(fact(projectBundle(view(p)), "Opted out"), "trigger 4");
  assert.deepEqual(doc(String(projectBundle(view(p)))).querySelectorAll("form").map((f) => f.getAttribute("data-action")), ["project-bundle-set", "project-bundle-unset"]);
  assert.equal(doc(String(projectBundle(view(p, { role: "viewer" })))).querySelectorAll("form").length, 0);
  p.bundle.id = '<img src=x onerror="alert(1)">';
  assert.ok(!String(projectBundle(view(p))).includes("<img"));
});

test("Delete says what refuses it and all that names the project, has no press then, and no viewer sees it", () => {
  const p = fixture();
  const press = (v) => doc(String(projectDelete(v))).querySelector('form[data-action="project-delete"]');
  assert.equal(press(view(p)).getAttribute("data-lands"), "/projects", "once it is made this address names no project, so what was done is said on Projects");
  p.deleteRefusal = "Delete project billing: refused while scoped limits row 3 (project:billing) names it. Remove that row first.";
  assert.equal(press(view(p)), null);
  assert.match(words(projectDelete(view(p))), /Remove that row first\. All that names it now: scoped limits row 3, the secret bundle billing and an envelope floor\./);
  assert.ok(doc(String(projectDelete(view(p)))).querySelector("button").hasAttribute("disabled"));
  assert.equal(projectDelete(view(p, { role: "viewer" })), null);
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
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/projects/billing/settings" });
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
  const page = await projectSettingsPage({ triggersPath: path });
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
  for (const name of ["project-settings.viewer", "project-settings-read-only.operator", "project-settings-unread.operator"]) assert.ok(!(await draw(name)).includes('data-action="health-set"'), name);
  assert.ok((await draw("project-settings.operator")).includes('data-action="health-set"'));
  // Not even over an operator's own data: the page's load gives a viewer no form to draw, and the panel draws none.
  let got = null;
  await projectSettingsPage({ seen: (data) => { got = data; } });
  const drawn = (role, readOnly) => String(projectHealth({ role, readOnly, now: NOW, data: got }));
  assert.ok(drawn("operator", false).includes('data-action="health-set"'));
  assert.ok(!drawn("viewer", false).includes("<form") && !drawn("operator", true).includes("<form"));
  // Many targets: a source at its most offers no more.
  const many = panel(await draw("project-settings-many.operator"), "p-wps-health");
  assert.match(textOf(many), /billing-health holds 16 targets, the most one source has\./);
  assert.match(textOf(many), /Add a target to billing-more ?4 of 16/);
});

test("another project's source gives this project no form", async () => {
  const page = await projectSettingsPage({ health: healthOf({}), triggersPath: triggersWith({}, { rules: [] }) });
  assert.equal(panel(page, "p-wps-health").querySelectorAll('form[data-action="health-set"]').length, 1, "the first target's alone");
  assert.match(textOf(panel(page, "p-wps-health")), /None yet\./);
});

// ---- network -----------------------------------------------------------------------------------------------------------------

test("Network gives an operator the hosts and everyone else how many, in the page's own data too", () => {
  const got = (hosts) => projectNetworkOf({ id: "billing", projects: { projects: [{ id: "billing", egress: { allow: ["api.stripe.com"], block: [] } }] }, refused: REFUSED, hosts });
  assert.deepEqual(got(false), { allow: { count: 1 }, block: { count: 0 }, refused: { read: "whole", recorded: "all", requests: 12, hosts: 2, more: false } });
  assert.deepEqual(got(true).refused.top.map((r) => [r.host, r.count]), [["telemetry.vendor.io", 9], ["fonts.gstatic.com", 3]], "its own, and not another project's");
  const net = (role, data) => projectNetwork(view(fixture(), { role }, { projectNetwork: data }));
  assert.equal(fact(net("operator", got(true)), "Allows"), "api.stripe.com");
  assert.equal(fact(net("viewer", got(false)), "Allows"), "1 host");
  assert.equal(fact(net("viewer", got(false)), "Refused in 7 days"), "12 requests to 2 hosts");
});

test("a viewer's load is given how many hosts, and never one by name", async () => {
  for (const role of ["viewer", "operator"]) {
    let got = null;
    await projectSettingsPage({ role, seen: (data) => { got = data; } });
    assert.equal(got.projectNetwork.allow.count, 2);
    assert.equal(/telemetry\.vendor|api\.stripe|fonts\.gstatic/.test(JSON.stringify(got.projectNetwork)), role === "operator", role);
  }
});

test("a refusal nobody read, or that no machine records, is never said as none refused", () => {
  const net = (refused, projects = { projects: [{ id: "billing" }] }) => projectNetwork(view(fixture(), {}, { projectNetwork: projectNetworkOf({ id: "billing", projects, refused }) }));
  assert.equal(fact(net(null), "Refused in 7 days"), "not known");
  assert.equal(fact(net({ counts: { read: "unreadable" } }), "Refused in 7 days"), "not known");
  assert.equal(fact(net(REFUSED, null), "Allows"), "not known");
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
    await projectSettingsPage({ ...who, triggersPath: path, asked: (reader, args) => { (calls[reader] ??= []).push(args); }, seen: (d) => { data = d; } });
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

test("under the heading stand the project's tag, its members and that these are its settings; an agent's copy names no member", () => {
  const line = (members, extra) => words(projectSettingsHeadline(view({ ...fixture(), members }, extra)));
  const repo = (label) => ({ label, local: false });
  assert.equal(line([repo("github:acme/api"), repo("github:acme/api-docs")]), "billing acme/api, acme/api-docs · its settings");
  assert.equal(line([{ label: "/srv/tools", local: true }]), "billing /srv/tools · its settings");
  assert.equal(line(["a", "b", "c", "d", "e"].map((n) => repo(`gitlab:acme/${n}`))), "billing acme/a, acme/b, acme/c and 2 more · its settings");
  assert.equal(line([]), "billing its settings");
  assert.equal(line([{ local: false }, { local: false }], { role: "agent" }), "billing 2 members · its settings");
  assert.equal(projectSettingsHeadline(view({ id: "billing", state: "unreadable" })), null, "the page's description says why");
});

test("a viewer's page has every fact and no form, no Delete, no notes, no way to a host, no host or skill by name and no answer", async () => {
  const page = await draw("project-settings.viewer");
  const main = parseDocument(page).querySelector("main");
  assert.equal(main.querySelectorAll("form[data-action]").length, 0);
  assert.equal(main.querySelectorAll("textarea").length, 0);
  for (const secret of ["telemetry.vendor.io", "api.stripe.com", "fix-forge", "Account, everywhere", "Keep API behaviour stable", "Open build3"]) assert.ok(!page.includes(secret), secret);
  assert.equal(parseDocument(page).getElementById("p-wps-delete")?.textContent ?? "", "");
  for (const id of ["council", "health", "kinds", "size", "loads", "runs", "defaults", "settled", "network", "members", "alloc", "limits", "bundle"]) assert.ok(textOf(panel(page, `p-wps-${id}`)).length > 20, id);
  const operator = await draw("project-settings.operator");
  for (const shown of ["telemetry.vendor.io", "fix-forge", "Account, everywhere", "Open build3"]) assert.ok(operator.includes(shown), shown);
});

test("on a console that takes no changes an operator reads it all, and nothing on it previews one", async () => {
  const main = parseDocument(await draw("project-settings-read-only.operator")).querySelector("main");
  assert.equal(main.querySelectorAll("[data-action]").length, 0);
  assert.match(textOf(main), /telemetry\.vendor\.io/);
});

test("an agent token's page draws from its own copy: every panel stands or draws nothing, a suggested size without the worker's sentences, and no form", async () => {
  // As the reader gives them: a word for each sentence, empty where there is none.
  const page = await projectSettingsPage({ role: "agent", change: (p) => { p.sizing = { ...p.sizing, words: { ...p.sizing.words, refusal: "" } }; } });
  const main = parseDocument(page).querySelector("main");
  assert.equal(main.querySelectorAll("form[data-action]").length, 0);
  // The copy holds `true` where a sentence stood, a refusal's among them even where there is none: no word of the page is made of it.
  const size = textOf(panel(page, "p-wps-size"));
  assert.match(size, /Suggested 4 GiB and 2 CPUs/);
  assert.match(size, /Memory: suggest 4\.0 GiB\. CPUs: suggest 2 CPUs\./);
  assert.doesNotMatch(textOf(main), /undefined|\[object|\btrue\b|No suggestion could be read/i);
  // What its copy leaves out is left out or said as that, never as a "no": the resolver, the split's times, the members' names.
  assert.match(textOf(panel(page, "p-wps-bundle")), /Bundle billing dotenv Newest run got 3 variables/);
  assert.doesNotMatch(textOf(panel(page, "p-wps-bundle")), /Declared|refused before they spend/);
  assert.match(textOf(panel(page, "p-wps-alloc")), /Split 3f9a1c by portfolio-job$/);
  assert.match(textOf(panel(page, "p-wps-members")), /Not named here a repository 18 /);
  const unread = await projectSettingsPage({ role: "agent", change: (p) => { p.allocation = { ...p.allocation, split: null, weight: null, shareMicros: null, problem: "The envelope file could not be read. Run pi-dispatch doctor for the reason." }; } });
  assert.match(textOf(panel(unread, "p-wps-alloc")), /Split not known$/);
  assert.doesNotMatch(textOf(panel(unread, "p-wps-alloc")), /none yet|No split has been published/);
  for (const secret of ["telemetry.vendor.io", "api.stripe.com", "fix-forge", "Account, everywhere", "Keep API behaviour stable", "Open build3"]) assert.ok(!page.includes(secret), secret);
  for (const id of ["health", "size", "runs", "network", "members", "limits"]) assert.ok(textOf(panel(page, `p-wps-${id}`)).length > 20, id);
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

test("each read that failed costs its own panel, which says so, and none of them is a zero, a none or a met", async () => {
  const page = await draw("project-settings-unread.operator");
  const said = (id) => textOf(panel(page, `p-wps-${id}`));
  assert.match(said("health"), /not known/);
  assert.match(said("size"), /not known: its settings could not be read/);
  assert.match(said("loads"), /could not be read/);
  assert.match(said("network"), /Allows not known Blocks not known Refused in 7 days not known/);
  assert.match(said("settled"), /could not be read/);
  assert.match(said("bundle"), /is unknown/);
  assert.match(said("limits"), /are not known/);
  assert.match(said("alloc"), /not known: the envelope file could not be read/i);
  assert.match(said("runs"), /which triggers ran here is unknown/);
  for (const id of ["health", "size", "loads", "network", "settled", "bundle", "limits"]) assert.doesNotMatch(said(id), /\b(?:met|none yet|nothing|no secret bundle|same on every)\b/i, id);
  // One reader that throws leaves every other panel as it was.
  const one = await projectSettingsPage({ health: new Error("late") });
  assert.match(textOf(panel(one, "p-wps-health")), /could not be read/);
  assert.match(textOf(panel(one, "p-wps-network")), /12 requests/);
});

test("#1572 what tasks were for: the rules in their order, one taken out or added at a time, by an operator who may write", () => {
  const v = view(fixture(), {}, { snapshot: { triggers: { triggers: [{ index: 0, name: "Repair main", forge: "github", type: "label" }] } } });
  const markup = String(projectKinds(v));
  const page = doc(markup);
  assert.deepEqual([...markup.matchAll(/<li class="setr"><span><b>([^<]*)<\/b><small>([^<]*)<\/small><\/span><span>([^<]*)</g)].map((m) => m.slice(1)), [["customer", "a label", "Product"], ["dependencies", "a label", "Upkeep"], ["Repair main", "an automation", "The pipeline itself"]]);
  const forms = page.querySelectorAll('form[data-action="project-task-kinds"]');
  assert.equal(forms.length, 4, "one a rule, and one to add");
  const field = (form, name) => form.querySelector(`[name="${name}"]`)?.getAttribute("value") ?? null;
  assert.deepEqual([field(forms[0], "label"), field(forms[0], "kind"), field(forms[2], "automation"), field(forms[2], "kind")], ["customer", "none", "Repair main", "none"]);
  for (const over of [{ role: "viewer" }, { readOnly: true }]) {
    const read = String(projectKinds({ ...v, ...over }));
    assert.ok(read.includes("customer") && !read.includes("<form"), JSON.stringify(over));
  }
  assert.equal(projectKinds({ ...v, role: "agent" }), null, "an agent reads none of it: a label is a repository's word");
  assert.match(String(projectKinds(view({ ...fixture(), taskKinds: [] }))), /No rule yet, so no finished task is sorted/);
  const off = String(projectDefaults(view({ ...fixture(), optOut: ["merge-shadow"] })));
  const on = String(projectDefaults(view(fixture())));
  assert.notEqual(off, on, "the switch says what the file says");
});
