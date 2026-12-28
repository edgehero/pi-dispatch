import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FOLLOW_UP_STOPS, FOLLOW_UP_STOP_WORDS, pastItemLimit } from "@edgehero/pi-dispatch/follow-up";
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { WORK_RECORDS_READ } from "@edgehero/pi-dispatch/work-record";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { actionAgentPolicy, authorizeTransition, evaluateAgentAction } from "../src/action-policy.mjs";
import { PAGE_ASKABLE_ACTIONS, actionNamed } from "../src/console/actions.mjs";
import { followUpTriggersOf } from "../src/console/project-follow-ups.mjs";
import { AT_ONCE_WAITS, bulkResultsHtml, doneBannerHtml, refusalHtml, unchangedBarHtml } from "../src/console/confirm-view.mjs";
import { barLike } from "./helpers/preview-bar.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { loadPageData, renderPage } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { shortBoardOf } from "../src/console/task-board.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { deploymentCapOf, eachRose, eachUnder, followUpSettingsOf, followUpsStart, makeFollowUpTotals, sumFollowUps } from "../src/follow-up-view.mjs";
import { followUpCameText, followUpCapText, followUpCostText, followUpEachText, followUpLastText, followUpShadowText, followUpStopsList } from "../src/follow-up-words.mjs";
import * as rm from "../src/read-model.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { createTriggerEnvironmentActions } from "../src/trigger-environment-plans.mjs";
import * as plans from "../src/write-plans.mjs";
import { FOLLOW_ENTRY, FOLLOW_TOTALS, SHADOW_TOTALS, followEntry, followPage, overviewPage } from "./helpers/follow-up-goldens.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";
import { tasksSnapshot } from "./helpers/task-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1309 part 3 on the console: an automation's follow-ups, a project's opt-out, and a project's board in short. A
// follow-up is a paid job nobody asks for one by one, so what these tests hold above all: nothing turns them on, or raises a
// limit, without a preview that says what it may cost; only a change that stops them applies at once; and only a person does
// either.

const COUNCIL = Object.freeze({ mode: "shadow", members: [{ role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what cannot be undone" }, { role: "cost", model: "openai/gpt-5.2" }], mandate: { classes: ["convention", "how-to"], gates: ["budget-raise"] }, notes: "We keep the public API stable." });
const OPERATOR = Object.freeze({ role: "operator", name: "ops" });
const DAY = 86_400_000;

/** The two actions over real files, as the console's own command wires them. */
// Issue #1569: the same automation without a session, and so without a word of its follow-ups.
const FRESH_ENTRY = Object.freeze({ on: FOLLOW_ENTRY.on, run: Object.fromEntries(Object.entries(FOLLOW_ENTRY.run).filter(([key]) => !["resume", "followUp"].includes(key))) });
function world(entry, { projects = [{ id: "web", members: ["github:acme/web"] }], settings = null, env = {}, totals = SHADOW_TOTALS, session = OPERATOR, version = projects.some((p) => p.followUps === false) ? 3 : 1 } = {}) {
  const dir = tempDir("console-follow-ups-");
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json"), scopedLimitsPath: join(dir, "scoped-limits.json"), envelopeFile: null };
  fs.writeFileSync(paths.triggersPath, triggersFileText([entry], { triggers: [entry] }));
  fs.writeFileSync(paths.projectsFile, `${JSON.stringify({ version, projects }, null, 2)}\n`);
  if (settings !== null) fs.writeFileSync(paths.settingsFile, settings);
  const fleet = { snapshot: async () => ({ recordsWhole: true, recordDetails: new Map(), triggers: rm.readTriggers({ triggersPath: paths.triggersPath }) }), followUpTotals: async () => totals };
  const ctx = { a: { rm, plans, paths, env, fleet, fileForms: createFileFormActions({ paths, now: () => NOW }) }, fs, session, deps: {}, now: () => NOW };
  const entryNow = () => JSON.parse(fs.readFileSync(paths.triggersPath, "utf8")).triggers[0];
  const follow = (body) => actionNamed("trigger-follow-up").preview({ index: 0, pageDigest: triggerEntryDigest(entryNow()), ...body }, ctx);
  const project = (on) => actionNamed("project-follow-ups").preview({ project: "web", on }, ctx);
  const confirm = (name, out) => actionNamed(name).apply({ payload: out.payload, expect: out.expect, target: out.target }, ctx);
  return { ctx, paths, entryNow, follow, project, confirm };
}
const button = (name, out) => actionNamed(name).confirmLabel(out);

test("turning follow-ups on from shadow is a paid preview: what each may cost, what a pull request and a task can come to, and what shadow would have sent", async () => {
  const w = world(followEntry({}, { mode: "shadow", maxItemUsd: "6.00" }));
  const out = await w.follow({ mode: "on" });
  assert.equal(out.free, false, "drawn as paid");
  assert.deepEqual(out.extra, { atOnce: false }, "and never confirmed by the page itself");
  assert.equal(button("trigger-follow-up", out), "Turn on for up to $2.00 each");
  assert.equal(out.costNote, "Each holds 1 job slot and up to $2.00 before its first token, in each dollar window that applies: at most $6.00 for 3 rounds a task. A start lost to a crash may cost that again. One task stops at $6.00.");
  const text = out.summary.join("\n");
  assert.match(text, /^Turn follow-ups on for trigger row 1\nFrom shadow to on, for failed checks and merge conflicts, at most 3 rounds a task\n/);
  assert.match(text, /In shadow it would have sent 3 in the last 7 days: 2 for failed checks, 1 for a conflict/);
  assert.match(text, /Audited as trigger-edit/);
  assert.equal(actionNamed("trigger-follow-up").undo(out), "Back to shadow");
  assert.equal((await w.confirm("trigger-follow-up", out)).ok, true);
  assert.deepEqual(w.entryNow().run.followUp, { mode: "on", maxItemUsd: "6.00" }, "the mode alone moved");
  assert.equal(parseTriggers(fs.readFileSync(w.paths.triggersPath, "utf8"), "triggers.json")[0].run.followUp.mode, "on", "and the worker loads it so");
});

test("an automation that keeps no session is turned on by a person, its mode written, and each is said to be a new run; its Undo leaves nothing (issue #1569)", async () => {
  const w = world(FRESH_ENTRY);
  const out = await w.follow({ mode: "on" });
  assert.equal(out.free, false, "drawn as paid");
  assert.match(out.summary.join("\n"), /From off to on, for failed checks and merge conflicts, at most 3 rounds a task\nEach is a new run on the same branch, told what failed, without the earlier conversation: this automation keeps no session/);
  assert.equal((await w.confirm("trigger-follow-up", out)).ok, true);
  assert.deepEqual(w.entryNow().run.followUp, { mode: "on" }, "the mode is written: without it the worker starts none");
  assert.equal(parseTriggers(fs.readFileSync(w.paths.triggersPath, "utf8"), "triggers.json")[0].run.followUp.mode, "on");
  const undo = await actionNamed("trigger-follow-up").preview(actionNamed("trigger-follow-up").inverse(out).body, w.ctx);
  assert.equal(undo.free, true, "back to none starts nothing");
  assert.equal((await w.confirm("trigger-follow-up", undo)).ok, true);
  assert.deepEqual(w.entryNow(), JSON.parse(JSON.stringify(FRESH_ENTRY)));
  // The form says it too, and off is written where a person chose it.
  assert.equal((await w.confirm("trigger-follow-up", await w.follow({ mode: "off", form: true, checks: true, conflict: true, maxTries: 2 }))).ok, true);
  assert.deepEqual(w.entryNow().run.followUp, { mode: "off", maxTries: 2 });
});

test("taking the session away from an automation whose follow-ups are on says that they go off with it", async () => {
  const lines = (run, body) => {
    const w = world({ on: FOLLOW_ENTRY.on, run });
    return createFileFormActions({ paths: w.paths, now: () => NOW }).preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(w.entryNow()), key: "resume", ...body }, { surface: "console", role: "operator" }).summary.join("\n");
  };
  const kept = { ...FRESH_ENTRY.run, resume: true };
  assert.match(lines(kept, {}), /Its follow-ups go off with its session: a pull request that goes red waits for a person, until they are turned on again under Follow-ups/);
  assert.doesNotMatch(lines({ ...kept, followUp: { mode: "on" } }, {}), /go off with its session/, "one whose file says on goes on, as new runs");
  assert.doesNotMatch(lines({ ...kept, followUp: { mode: "off" } }, {}), /go off with its session/);
  assert.match(lines(FRESH_ENTRY.run, { value: true }), /Starts: follow-ups are on/);
});

test("a change that only stops paid runs is free and may apply at once; every other one waits for a person, whatever the button says", async () => {
  const w = world(FOLLOW_ENTRY);
  for (const mode of ["shadow", "off"]) {
    const out = await w.follow({ mode });
    assert.deepEqual([out.free, out.extra.atOnce, out.costNote], [true, true, null], mode);
    assert.match(out.summary.join("\n"), /one that waits in line ends when it is picked up, free/, mode);
  }
  // From shadow, off goes down too; on from either does not.
  const shadow = world(followEntry({}, { mode: "shadow" }));
  assert.equal((await shadow.follow({ mode: "off" })).extra.atOnce, true);
  assert.equal((await shadow.follow({ mode: "on" })).extra.atOnce, false);
  // The form turns them off and changes a limit in one: not only a stop, so it is never confirmed by itself.
  const both = await w.follow({ mode: "off", form: true, checks: true, conflict: true, maxTries: 2, maxItemUsd: "6.00" });
  assert.deepEqual([both.free, both.extra.atOnce], [true, false]);
  // Its Undo turns them on again, so that one is a paid preview like any other.
  const off = await w.follow({ mode: "off" });
  assert.equal((await w.confirm("trigger-follow-up", off)).ok, true);
  const back = actionNamed("trigger-follow-up").inverse(off).body;
  const undo = await actionNamed("trigger-follow-up").preview(back, w.ctx);
  assert.deepEqual([undo.free, undo.extra.atOnce], [false, false]);
  assert.equal((await w.confirm("trigger-follow-up", undo)).ok, true);
  assert.deepEqual(w.entryNow(), JSON.parse(JSON.stringify(FOLLOW_ENTRY)), "the very entry the file held");
});

test("raising any limit while they are on says what it may cost; lowering one does not", async () => {
  const entry = followEntry({}, { mode: "on", on: ["checks"], maxTries: 2, maxCostUsd: "1.00", maxItemUsd: "6.00" });
  const form = { mode: "on", form: true, checks: true, maxTries: 2, maxCostUsd: "1.00", maxItemUsd: "6.00" };
  const raised = [["a cause", { conflict: true }], ["tries", { maxTries: 3 }], ["each", { maxCostUsd: "$1.50" }], ["each, by taking its limit away", { maxCostUsd: undefined }], ["a task", { maxItemUsd: "8" }], ["a task, by taking its limit away", { maxItemUsd: "" }]];
  for (const [what, over] of raised) {
    const out = await world(entry).follow({ ...form, ...over });
    assert.equal(out.free, false, what);
    assert.match(out.costNote, /^Each holds 1 job slot and up to \$/, what);
    assert.match(button("trigger-follow-up", out), /^Change for up to \$/, what);
  }
  for (const [what, over] of [["tries", { maxTries: 1 }], ["each", { maxCostUsd: "0.50" }], ["a task", { maxItemUsd: "4.00" }]]) {
    const out = await world(entry).follow({ ...form, ...over });
    assert.deepEqual([out.free, out.costNote, button("trigger-follow-up", out)], [true, null, "Change them"], what);
  }
  assert.match((await world(entry).follow(form)).unchanged, /already say this/, "a save that changes nothing writes nothing");
  // Raised while off or in shadow, nothing starts, so nothing is paid: turning them on later says the cost then.
  assert.equal((await world(followEntry({}, { mode: "off" })).follow({ ...form, mode: "off", conflict: true })).free, true);
});

test("the cost is the smallest of the three limits, and what cannot be read or is not there is said, never guessed", async () => {
  const entry = followEntry({}, { mode: "shadow" });
  const on = (opts) => world(entry, opts).follow({ mode: "on" });
  assert.match((await on({ env: { PI_MAX_COST_USD: "1.25" } })).costNote, /up to \$1\.25 before/, "this deployment's own, from its settings' environment");
  assert.match((await on({ settings: JSON.stringify({ maxCostUsd: "0.75" }), env: { PI_MAX_COST_USD: "1.25" } })).costNote, /up to \$0\.75 before/, "the overlay's over it");
  const unread = await on({ env: { PI_MAX_COST_USD: "two dollars" } });
  assert.match(unread.costNote, /What it may cost is not known: this deployment's limit could not be read/);
  assert.equal(button("trigger-follow-up", unread), "Turn on at a cost not known");
  const { maxCostUsd, followUp, ...run } = FOLLOW_ENTRY.run;
  const none = await world({ on: FOLLOW_ENTRY.on, run: { ...run, followUp: { mode: "off" } } }).follow({ mode: "on" });
  assert.match(none.costNote, /nothing limits what one may cost: no limit is set here, on the automation or for this deployment\. At most 3 rounds a task\. No limit for one task, at most 20 runs\./);
  assert.equal(button("trigger-follow-up", none), "Turn on with no dollar limit");
  assert.equal(deploymentCapOf({ rm: { readSettingsView: () => ({ invalid: "x" }) }, paths: {}, env: {} }), undefined);
  assert.deepEqual(eachUnder({ micros: 1, from: "own" }, 2), { micros: 1, from: "own" });
  assert.equal((await on({ totals: { unread: true } })).summary.includes("What it would have sent in shadow could not be read"), true);
});

test("an automation with no dollar limit of its own turns follow-ups on only with an amount for each (issue #1456)", async () => {
  const { followUp, ...run } = FOLLOW_ENTRY.run;
  const entry = { on: FOLLOW_ENTRY.on, run: { ...run, maxCostUsd: "none", followUp: { mode: "off" } } };
  assert.match((await world(entry).follow({ mode: "on" })).refusal, /^What each may cost needs an amount: this automation's own runs have no dollar limit, and a follow-up starts with nobody asking, so it keeps one; nothing was changed$/);
  const set = await world(entry).follow({ mode: "on", form: true, checks: true, conflict: true, maxTries: 3, maxCostUsd: "1.00" });
  assert.equal(button("trigger-follow-up", set), "Turn on for up to $1.00 each", JSON.stringify(set));
  assert.doesNotMatch(JSON.stringify(set.summary), /\$none|none each/);
  assert.equal((await world({ ...entry, run: { ...entry.run, followUp: { mode: "on", maxCostUsd: "1.00" } } }).follow({ mode: "off" })).free, true, "and off again is free");
});

test("the file's own loader refuses what it would not load, and the form what no form sends; a page that drew another entry changes nothing", async () => {
  const w = world(FOLLOW_ENTRY);
  const form = { mode: "on", form: true, checks: true, conflict: true, maxTries: 3, maxItemUsd: "6.00" };
  for (const [over, words] of [
    [{ checks: undefined, conflict: undefined }, /choose failed checks, merge conflicts or both/],
    [{ maxTries: 6 }, /must be 1 to 5/],
    [{ maxCostUsd: "two" }, /what each may cost must be an amount in dollars/],
    [{ maxItemUsd: "-1" }, /what one task may cost in all must be an amount in dollars/],
    // What the loader would say names a file's fields; the form says it in its own words, before the loader is asked.
    [{ maxCostUsd: "9" }, /^What each may cost is at most \$2\.00, this automation's own limit for a run\. Lower it, or raise that limit first, under What its jobs get; nothing was changed$/],
    [{ maxItemUsd: "0" }, /must be an amount in dollars above 0/],
    [{ mode: "sometimes" }, /mode must be one of off, shadow, on/],
  ]) assert.match((await w.follow({ ...form, ...over })).refusal, words);
  assert.equal((await w.follow({ ...form, pageDigest: "0".repeat(64), maxTries: 1 })).status, 409);
  assert.match((await world({ on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, followUp: undefined, replicas: 2, resume: undefined } }).follow({ mode: "on" })).refusal, /can have no follow-ups\. None: each event starts several runs/);
  assert.match((await world({ on: { type: "comment", phrase: "/pi" }, run: { kind: "github", flow: "fix" } }).follow({ mode: "on" })).refusal, /only a label's runs push/);
});

test("on Azure DevOps turning them on starts nothing, so it is free and says why", async () => {
  const on = (kind) => world(followEntry({ kind, ...(kind === "azure" && { repository: "web" }) }, { mode: "off" })).follow({ mode: "on" });
  const azure = await on("azure");
  assert.equal(azure.free, true);
  assert.ok(azure.summary.some((line) => line === "On Azure DevOps they are recorded and not sent until its checks are measured, so this starts nothing"), azure.summary.join("\n"));
  // Issue #1443: on GitLab it starts paid runs, as on GitHub and Forgejo, and says so.
  const gitlab = await on("gitlab");
  assert.notEqual(gitlab.free, true);
  assert.doesNotMatch(gitlab.summary.join("\n"), /starts nothing/);
  assert.deepEqual(["gitlab", "azure"].map((forge) => followUpSettingsOf({ type: "label", forge, flow: "fix", resume: true }).mode), ["on", "shadow"]);
});

test("a session kept on a label's trigger turns follow-ups on, so the field's own form says it starts paid runs", async () => {
  const { resume, followUp, ...run } = FOLLOW_ENTRY.run;
  const w = world({ on: FOLLOW_ENTRY.on, run });
  const set = (key, value, entry = w) => entry.ctx.a.fileForms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(entry.entryNow()), key, value }, { surface: "console", role: "operator" });
  assert.match(set("resume", true).summary.join("\n"), /This widens what its jobs may do\. Starts: follow-ups are on\. A pull request its jobs open that goes red .* at most 3 rounds a task, each a paid run/);
  // One that says off keeps them off, and a field that has nothing to do with them says nothing of them.
  const off = world({ on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, followUp: { mode: "off" } } });
  for (const out of [set("image", "ghcr.io/acme/pi-job:5.6.0"), set("image", "ghcr.io/acme/pi-job:5.6.0", off)]) assert.doesNotMatch(out.summary.join("\n"), /follow-ups/i);
});

test("a trigger's own job cap caps its follow-ups, so a raise of it says what each may then cost", () => {
  const at = (run) => followUpSettingsOf(rm.normalizeTriggerForDisplay({ on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, followUp: undefined, ...run } }));
  assert.equal(followUpCapText(at({}), at({ maxCostUsd: "3.00" })), "Its follow-ups, paid runs that start by themselves, may each cost up to $3.00 too, where it was $2.00: at most $9.00 for 3 rounds a task. A start lost to a crash may cost that again.");
  assert.match(followUpCapText(at({}), at({ maxCostUsd: undefined })), /lose this limit too, where each could cost up to \$2\.00/);
  assert.equal(followUpCapText(at({}), at({ maxCostUsd: "1.00" })), null, "a lower cap raises nothing");
  const own = { mode: "on", maxCostUsd: "1.00" };
  assert.equal(followUpCapText(at({ followUp: own }), at({ followUp: own, maxCostUsd: "3.00" })), null, "one with a cap of its own keeps it");
  assert.equal(followUpCapText(at({ followUp: { mode: "off" } }), at({ followUp: { mode: "off" }, maxCostUsd: "3.00" })), null, "off, none starts");
  assert.equal(followUpCapText(null, null), null);
});

test("a project's switch: off at once and free, back on a paid preview that names the automations and the cost; all else the project holds stays", async () => {
  const w = world(FOLLOW_ENTRY, { projects: [{ id: "web", name: "Web", members: ["github:acme/web"], roadmap: { mode: "advise", goals: "Ship", nowLimit: 3, movesPerUpdate: 2, hour: 6, alone: ["reorder"] }, council: COUNCIL }], version: 4 });
  // As the worker loads it: the writer spells a file its own way, and what counts is what is read.
  const loaded = () => { const { followUps = true, ...rest } = parseProjects(fs.readFileSync(w.paths.projectsFile, "utf8"), "projects.json")[0]; return { followUps, rest }; };
  const before = loaded();
  assert.deepEqual([before.followUps, before.rest.council.members.length, before.rest.roadmap.goals], [true, 2, "Ship"]);
  const off = await w.project(false);
  assert.deepEqual([off.free, off.extra.atOnce], [true, true]);
  assert.match(off.summary.join("\n"), /^Turn follow-ups off for web\nNo follow-up starts for its repositories, whatever an automation says/);
  assert.equal((await w.confirm("project-follow-ups", off)).ok, true);
  assert.deepEqual(loaded(), { followUps: false, rest: before.rest }, "its roadmap and its council as they were");
  const on = await w.project(true);
  assert.deepEqual([on.free, on.extra.atOnce], [false, false]);
  assert.match(on.summary.join("\n"), /1 automation sends them: row 1 \(3 rounds a task, up to \$2\.00 each\)/);
  assert.match(on.costNote, /^Each holds 1 job slot and up to \$2\.00 before its first token/);
  assert.equal(button("project-follow-ups", on), "Turn on for up to $2.00 each");
  assert.equal((await w.confirm("project-follow-ups", on)).ok, true);
  assert.deepEqual(loaded(), before);
  assert.match((await w.project(true)).unchanged, /on for web already/);
  // With the triggers file unread, what it starts is not known, and it is never called free.
  const blind = world(FOLLOW_ENTRY, { projects: [{ id: "web", members: ["github:acme/web"], followUps: false }] });
  fs.writeFileSync(blind.paths.triggersPath, "{");
  const unknown = await blind.project(true);
  assert.deepEqual([unknown.free, button("project-follow-ups", unknown)], [false, "Turn on at a cost not known"]);
});

test("only automations that send on a forge of the project's members are named, the one that may cost most first", () => {
  const row = (index, over) => ({ index, type: "label", forge: "github", flow: "fix", resume: true, maxCostUsd: "1.00", ...over });
  const view = { triggers: [row(0, {}), row(1, { maxCostUsd: "3.00" }), row(2, { forge: "forgejo" }), row(3, { followUp: { mode: "off", on: ["checks"], maxTries: 3 } }), row(4, { resume: false }), row(5, { maxCostUsd: undefined })] };
  assert.deepEqual(followUpTriggersOf(view, ["github:acme/web", "/srv/folder"], null).map((t) => t.index), [5, 1, 0], "no limit may cost most");
  assert.deepEqual(followUpTriggersOf(view, ["/srv/folder"], null), []);
  for (const unread of [null, { invalid: "x" }, { triggers: view.triggers, doesNotLoad: true }]) assert.equal(followUpTriggersOf(unread, ["github:acme/web"], null), null);
});

test("both are a person's: no tool, no agent token, no page a job wrote; a planner's refusal stands behind the policy", async () => {
  for (const name of ["trigger-follow-up", "project-follow-ups"]) {
    const policy = actionAgentPolicy(name);
    assert.deepEqual([policy.mode, [...policy.tools]], ["person", []], name);
    assert.equal(PAGE_ASKABLE_ACTIONS.includes(name), false, name);
  }
  const w = world(FOLLOW_ENTRY, { session: { role: "viewer", name: "watcher" } });
  assert.equal((await w.follow({ mode: "off" })).status, 403);
});

// ---- what the page says ------------------------------------------------------------------------------------------------------

const textOf = (page) => page.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const panel = (page, id) => page.slice(page.indexOf(`id="${id}"`), page.indexOf("data-panel", page.indexOf(`id="${id}"`) + 60));

test("the page: an operator gets Change and the two stops at once, a viewer the same facts and no control, an agent no card, a read-only console no control", async () => {
  const own = panel(String(await followPage()), "p-wa1-follow");
  assert.equal((own.match(/data-at-once/g) ?? []).length, 2, "Put in shadow and Turn off alone");
  assert.match(textOf(own), /Change Put in shadow Turn off Put in shadow and Turn off apply at once, with an Undo: they only stop new runs\. Change shows what it may cost first\./);
  // Issue #1359: the card that says how a change applies is on the History tab, where no follow-up press is, so it names none.
  const how = (page) => textOf(panel(page, "p-trigger-gets-how"));
  assert.doesNotMatch(how(String(await followPage({ page: "trigger-history" }))), /Under Follow-ups/);
  for (const page of [await followPage({ role: "viewer" }), await followPage({ entry: followEntry({}, { mode: "off" }) }), await followPage({ readOnly: true })]) assert.doesNotMatch(String(page), /Put in shadow and Turn off apply at once|Turn off applies at once/);
  // On Azure DevOps they are in shadow whatever the automation says, so nothing offers to put them there, and turning them on is no paid button.
  const azure = panel(String(await followPage({ entry: followEntry({ kind: "azure" }, { mode: "on" }) })), "p-wa1-follow");
  assert.doesNotMatch(textOf(azure), /Put in shadow|Each is a paid run/);
  assert.match(textOf(azure), /Change Turn off Turn off applies at once/);
  assert.doesNotMatch(panel(String(await followPage({ entry: followEntry({ kind: "azure" }, { mode: "shadow" }) })), "p-wa1-follow"), /btn--paid/);
  const gitlab = panel(String(await followPage({ entry: followEntry({ kind: "gitlab" }, { mode: "on" }) })), "p-wa1-follow");
  assert.match(textOf(gitlab), /Change Put in shadow Turn off/, "GitLab's act, so each stop is offered (issue #1443)");
  // The form is named for what it does, stands right under what starts it on the Edit tab, and shows an amount as one; Change
  // on the Overview's card opens it there.
  // Issue #1359: on the Edit tab it is the Follow-ups part, after the one form of the other parts, with a form of its own.
  assert.match(own, /href="\/automation\/triggers\/1\/edit#p-wae-follow"/);
  const page = String(await followPage({ page: "trigger-edit" }));
  const order = ["p-wae-it", "wae-edit", "p-wae-follow", "p-wae-change"].map((id) => page.indexOf(`id="${id}"`));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(textOf(panel(page, "p-wae-follow")), /Follow-ups .* When a pull request/);
  assert.match(panel(page, "p-wae-follow"), /name="maxItemUsd"[^>]*value="\$6\.00"/);
  const viewer = String(await followPage({ role: "viewer" }));
  assert.doesNotMatch(viewer, /data-action="trigger-follow-up"/);
  assert.match(textOf(viewer), /For failed checks and merge conflicts At most 3 rounds a task Each may cost \$2\.00, the automation's limit One task in all \$6\.00 Last 30 days 3 sent, 2 turned green Came to a person 1 ?, after the same checks failed again/);
  assert.doesNotMatch(textOf(viewer), /comes to you|Came to you/, "nothing comes to a viewer");
  assert.doesNotMatch(String(await followPage({ readOnly: true })), /data-action="trigger-follow-up"/);
  assert.doesNotMatch(String(await followPage({ role: "agent" })), /Follow-ups/);
  // Issue #1569: one that keeps no session has them off, and says what each would be; nothing was counted, so nothing is said of it.
  const fresh = panel(String(await followPage({ entry: FRESH_ENTRY })), "p-wa1-follow");
  assert.match(textOf(fresh), /a new run goes back to it on the same branch, told what failed\. It keeps no session, .* Off until a person turns them on/);
  assert.match(fresh, /name="mode" value="on"/);
  assert.doesNotMatch(textOf(fresh), /Last 30 days|same session, |Put in shadow|Turn off/);
  const freshEdit = panel(String(await followPage({ page: "trigger-edit", entry: FRESH_ENTRY })), "p-wae-follow");
  assert.match(textOf(freshEdit), /not kept: each is a new run, without the earlier conversation .* Off until a person turns it on here/);
  assert.match(freshEdit, /value="off" checked/);
  assert.match(textOf(freshEdit), /a new run goes back to it on the same branch, told what failed, then it asks you once how the task ends/);
  assert.doesNotMatch(String(await followPage({ role: "viewer", entry: FRESH_ENTRY })), /data-action="trigger-follow-up"/);
  assert.doesNotMatch(String(await followPage({ entry: { on: { type: "comment", phrase: "/pi" }, run: { kind: "github", flow: "fix" } } })), /id="p-wa1-follow" data-panel><div/);
});

test("the four reasons are the worker's own list and words, for as many rounds as the automation allows", () => {
  assert.deepEqual(followUpStopsList(1).map((s) => s.why), [...FOLLOW_UP_STOPS]);
  assert.equal(followUpStopsList(1)[0].lead, "After 1 round");
  for (const s of followUpStopsList(3)) assert.equal(s.rest, FOLLOW_UP_STOP_WORDS[s.why].rest);
});

test("settings: the worker's defaults where the file says nothing, and why one can have none", () => {
  const t = { type: "label", forge: "github", flow: "fix", resume: true };
  assert.deepEqual(followUpSettingsOf(t), { mode: "on", why: null, on: ["conflict", "checks"], maxTries: 3, each: { micros: null, from: null }, itemMicros: null, fits: true, counted: { micros: null, from: null }, said: { mode: "on", maxCostUsd: null, maxItemUsd: null } });
  assert.deepEqual([followUpSettingsOf({ ...t, resume: false, replicas: 3 }).none, followUpSettingsOf({ ...t, replicas: 3 }).none, followUpSettingsOf({ ...t, flow: null, command: "/x" }).none], ["replicas", "replicas", "command"]);
  const off = followUpSettingsOf({ ...t, resume: false, followUp: undefined });
  assert.deepEqual([off.mode, off.said.mode, off.fresh, off.unset, followUpsStart(off)], ["off", "off", true, true, false]);
  const on = followUpSettingsOf({ ...t, resume: false, followUp: { mode: "on" } });
  assert.deepEqual([on.mode, on.fresh, on.unset, followUpsStart(on), followUpSettingsOf(t).fresh], ["on", true, undefined, true, undefined]);
  assert.equal(followUpSettingsOf({ ...t, type: "cron" }), null);
  assert.deepEqual(["gitlab", "azure"].map((forge) => followUpSettingsOf({ ...t, forge }).why), [null, "forge-not-measured"]);
  assert.equal(followUpEachText(followUpSettingsOf(t, { deployment: undefined }).each), "not known: this deployment's limit could not be read");
});

// ---- an opt-out that ends another way ------------------------------------------------------------------------------------------

test("an opted-out project that loses a member, or is deleted, says which automations then go back there and what each may cost, as a paid Confirm", async () => {
  const projects = [{ id: "web", members: ["github:acme/web", "github:acme/api", "/srv/web"], followUps: false }, { id: "ops", members: ["github:acme/ops"] }];
  const w = world(FOLLOW_ENTRY, { projects });
  const edit = (members, id = "web") => actionNamed("project-edit").preview({ id, members }, w.ctx);
  const out = await edit(["github:acme/web", "/srv/web"]);
  assert.deepEqual([out.free, out.danger], [false, false]);
  assert.equal(out.costNote, (await w.project(true)).costNote, "the switch's own sum");
  const text = out.summary.join("\n");
  assert.match(text, /^Edit project web\n[^]*\nFollow-ups are on again for github:acme\/api: the project opted out of them\n1 automation sends them: row 1 \(3 rounds a task, up to \$2\.00 each\)/);
  assert.equal(button("project-edit", out), "Change it, follow-ups on for up to $2.00 each");
  assert.equal((await w.confirm("project-edit", out)).ok, true);
  const loaded = () => parseProjects(fs.readFileSync(w.paths.projectsFile, "utf8"), "projects.json").map((p) => [p.id, p.members, p.followUps]);
  assert.deepEqual(loaded(), [["web", ["github:acme/web", "/srv/web"], false], ["ops", ["github:acme/ops"], undefined]]);
  // On to the project that has them: the opt-out ended before, so this starts nothing more and is free as it always was.
  const moved = await edit(["github:acme/ops", "github:acme/api"], "ops");
  assert.deepEqual([moved.free, moved.plan.optOutEnds], [true, undefined]);
  const gone = await actionNamed("project-delete").preview({ id: "web" }, w.ctx);
  assert.deepEqual([gone.free, gone.danger, button("project-delete", gone)], [false, false, "Delete it, follow-ups on for up to $2.00 each"]);
  assert.match(gone.summary.join("\n"), /Follow-ups are on again for github:acme\/web, \/srv\/web: the project opted out of them/);
  assert.equal((await w.confirm("project-delete", gone)).ok, true);
  assert.deepEqual(loaded(), [["ops", ["github:acme/ops"], undefined]]);
});

test("a change of an opted-out project that keeps every member out of them is the edit it was; a member that stays spelled another way stays out", async () => {
  const w = world(FOLLOW_ENTRY, { projects: [{ id: "web", members: ["github:acme/web"], followUps: false }] });
  for (const body of [{ id: "web", name: "Web" }, { id: "web", members: ["github:acme/web", "github:acme/new"] }, { id: "web", members: ["github:Acme/Web"] }]) {
    const out = await actionNamed("project-edit").preview(body, w.ctx);
    assert.deepEqual([out.free, out.plan.optOutEnds, out.costNote ?? null], [true, undefined, null], JSON.stringify(body));
    assert.ok(!out.summary.join(" ").includes("Follow-ups"));
  }
  // The way back of an edit that took a repository in: it goes out of the project, and so out of the opt-out.
  const inverse = actionNamed("project-edit").inverse(await actionNamed("project-edit").preview({ id: "web", members: ["github:acme/web", "github:acme/new"] }, w.ctx));
  assert.equal((await w.confirm("project-edit", await actionNamed("project-edit").preview({ id: "web", members: ["github:acme/web", "github:acme/new"] }, w.ctx))).ok, true);
  const back = await actionNamed(inverse.action).preview(inverse.body, w.ctx);
  assert.deepEqual([back.free, back.plan.optOutEnds], [false, ["github:acme/new"]]);
  // A plain project's delete is destructive and free, as ever.
  const plain = world(FOLLOW_ENTRY);
  const out = await actionNamed("project-delete").preview({ id: "web" }, plain.ctx);
  assert.deepEqual([out.free, out.danger, button("project-delete", out)], [true, true, "Delete project web"]);
  assert.match([out.summary].flat().join("\n"), /answers, health targets and views are not removed: a project made again as web can get them back/);
});

test("where no automation sends them, or the triggers file does not load, an opt-out that ends says that; the Assistant, a kept page and a tool are refused it either way", async () => {
  const projects = [{ id: "web", members: ["github:acme/web", "github:acme/api"], followUps: false }];
  const off = world(followEntry({}, { mode: "off" }), { projects });
  const none = await actionNamed("project-edit").preview({ id: "web", members: ["github:acme/web"] }, off.ctx);
  assert.deepEqual([none.free, none.costNote], [true, null]);
  assert.match(none.summary.join("\n"), /No automation sends follow-ups on its forges now, so none starts until one does/);
  for (const asked of [{ chat: "c1" }, { id: "gh-1", name: "report.html" }]) {
    const refused = await actionNamed("project-edit").preview({ id: "web", members: ["github:acme/web"] }, { ...off.ctx, asked });
    assert.deepEqual([refused.status, refused.plan], [403, undefined]);
    assert.match(refused.refusal, /only a person does that, on the project's own page; nothing was changed/);
    assert.equal((await actionNamed("project-edit").preview({ id: "web", name: "Web" }, { ...off.ctx, asked })).free, true, "its name may still be asked for");
  }
  for (const name of ["project-edit", "project-delete"]) {
    assert.equal(evaluateAgentAction(name, { plan: none.plan }).mode, "person", name);
    assert.equal(evaluateAgentAction(name, { plan: { before: {}, after: {} } }).mode, "confirm", name);
    for (const interactive of [true, false]) assert.equal(authorizeTransition({ actor: { role: interactive ? "operator" : "agent" }, action: name, transition: { plan: none.plan }, surface: "tool", granted: true, interactive }).ok, false);
  }
});

test("issue #1315: a change that ends a project's keeping Back to shadow for a person says so, and no tool and no Assistant makes it", async () => {
  const w = world(FOLLOW_ENTRY, { projects: [{ id: "web", members: ["github:acme/web", "github:acme/api"], optOut: ["merge-shadow"] }, { id: "ops", members: ["github:acme/ops"], optOut: ["merge-shadow"] }], version: 6 });
  const said = /An agent may put merging back in shadow by itself again for github:acme\/api: the project kept that for a person/;
  for (const [name, body, freed] of [
    ["project-edit", { id: "web", members: ["github:acme/web"] }, ["github:acme/api"]],
    ["project-delete", { id: "web" }, ["github:acme/web", "github:acme/api"]],
    ["project-edit", { id: "web", name: "Web" }, undefined],
    ["project-edit", { id: "web", members: ["github:Acme/Web", "github:acme/api"] }, undefined],
  ]) {
    const out = await actionNamed(name).preview(body, w.ctx);
    assert.deepEqual(out.plan.shadowFreed, freed, JSON.stringify(body));
    assert.equal(/An agent may put merging back in shadow/.test(out.summary.join("\n")), freed !== undefined);
    if (freed?.length === 1) assert.match(out.summary.join("\n"), said);
    assert.equal(evaluateAgentAction(name, { plan: out.plan }).mode, freed === undefined ? "confirm" : "person");
    const asked = await actionNamed(name).preview(body, { ...w.ctx, asked: { chat: "c1" } });
    assert.equal(asked.status, freed === undefined ? undefined : 403);
  }
  assert.equal((await actionNamed("project-merge-shadow").preview({ project: "web", on: true }, w.ctx)).plan.shadowFreed, undefined, "the switch says it in its own words");
  // Any other writer that does not name whom it frees is refused, and a plan a person confirmed does.
  const write = (mutate, shadowFreed) => rm.writeProjects({ projectsPath: w.paths.projectsFile, scopedLimitsPath: w.paths.scopedLimitsPath, triggersPath: w.paths.triggersPath, mutate, ...(shadowFreed && { shadowFreed }) });
  const drop = (list) => list.filter((p) => p.id !== "ops");
  assert.match(write(drop).invalid, /let an agent put merging back in shadow by itself again for github:acme\/ops.*Nothing was written/);
  assert.equal(write(drop, ["github:acme/ops"]).ok, true);
  assert.equal((await w.confirm("project-merge-shadow", await actionNamed("project-merge-shadow").preview({ project: "web", on: true }, w.ctx))).ok, true);
});

test("issue #1709: a project's switch that only takes something from pi applies at once when it is turned off, and never when it is turned on; the model relay's never does", async () => {
  const w = world(FOLLOW_ENTRY, { projects: [{ id: "web", members: ["github:acme/web"] }] });
  for (const name of ["project-merge-shadow", "project-custom-views"]) {
    const off = await actionNamed(name).preview({ project: "web", on: false }, w.ctx);
    assert.equal(off.extra.atOnce, true, `${name}: off`);
    assert.equal((await w.confirm(name, off)).ok, true);
    const on = await actionNamed(name).preview({ project: "web", on: true }, w.ctx);
    assert.equal(on.extra.atOnce, false, `${name}: on lets pi do more, so it waits for a person`);
    // A press that changes nothing has no plan, so there is nothing to confirm at once either.
    const again = await actionNamed(name).preview({ project: "web", on: false }, w.ctx);
    assert.equal(typeof again.unchanged, "string", name);
    assert.notEqual(again.extra?.atOnce, true, name);
  }
  // Off puts the model key in the project's jobs: the wider side, so neither way is confirmed by the page.
  for (const on of [false, true]) {
    const relay = await actionNamed("project-model-relay").preview({ project: "web", on }, w.ctx);
    assert.notEqual(relay.extra?.atOnce, true, `the relay ${on ? "on" : "off"}`);
    if (relay.unchanged === undefined) assert.equal((await w.confirm("project-model-relay", relay)).ok, true);
  }
});

test("the projects funnel refuses any writer that would end an opt-out and does not say so", () => {
  const w = world(FOLLOW_ENTRY, { projects: [{ id: "web", members: ["github:acme/web", "github:acme/api"], followUps: false }] });
  const before = fs.readFileSync(w.paths.projectsFile, "utf8");
  const write = (mutate, optOutEnds) => rm.writeProjects({ projectsPath: w.paths.projectsFile, scopedLimitsPath: w.paths.scopedLimitsPath, triggersPath: w.paths.triggersPath, mutate, ...(optOutEnds ? { optOutEnds } : {}) });
  for (const mutate of [() => [], (list) => list.map((p) => ({ ...p, members: ["github:acme/web"] })), (list) => list.map(({ followUps, ...p }) => p)]) {
    assert.match(write(mutate).invalid, /^this would turn follow-ups on again for github:acme\/(?:web, github:acme\/)?api, whose project opted out of them/);
    assert.equal(fs.readFileSync(w.paths.projectsFile, "utf8"), before);
  }
  assert.match(write(() => [], ["github:acme/web"]).invalid, /again for github:acme\/api,/, "the one it left out is named");
  assert.equal(write((list) => list.map((p) => ({ ...p, members: ["github:acme/web"] })), ["github:acme/api"]).ok, true);
});

// ---- what a limit, a kept session and a changed deployment come to --------------------------------------------------------------

test("a task's limit under the limit of one round starts none, by the worker's own judge: the preview and the page say so and promise no cost", async () => {
  // This deployment's smaller limit does not help: the worker counts a round at the trigger's own.
  const entry = followEntry({ maxCostUsd: "5.00" }, { mode: "on", maxItemUsd: undefined });
  const env = { PI_MAX_COST_USD: "1.00" };
  const form = { mode: "on", form: true, checks: true, conflict: true, maxTries: 3 };
  const out = await world(entry, { env }).follow({ ...form, maxItemUsd: "$4.00" });
  assert.deepEqual([out.free, out.costNote, button("trigger-follow-up", out)], [true, null, "Change them"]);
  const said = "None will start: one task may cost $4.00 in all, and one round is counted at $5.00, the automation's limit";
  assert.ok(out.summary.includes(said), out.summary.join("\n"));
  const at = (run, followUp) => followUpSettingsOf(rm.normalizeTriggerForDisplay({ on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, ...run, followUp: { mode: "on", ...followUp } } }));
  // One rule: what a page calls a limit none fits is what every look of the worker stops at, over an item that cost nothing yet.
  for (const [cap, own, item] of [["5.00", undefined, "4.00"], ["5.00", "3.00", "4.00"], ["5.00", undefined, "5.00"], ["2.00", "1.50", "1.49"]]) {
    const s = at({ maxCostUsd: cap }, { ...(own && { maxCostUsd: own }), maxItemUsd: item });
    const stops = pastItemLimit({ spentMicros: 0 }, { capMicros: parseUsdMicros(own ?? cap, "cap"), maxItemMicros: parseUsdMicros(item, "item") });
    assert.equal(s.fits, !stops, `${cap} ${own} ${item}`);
  }
  const page = textOf(String(await followPage({ entry: followEntry({ maxCostUsd: "5.00" }, { mode: "on", maxItemUsd: "4.00" }) })));
  assert.ok(page.includes(`${said}.`), page);
  assert.ok(!page.includes("Each is a paid run"), "and no sum of what none of them costs");
  // Raised again past one round, they start: paid, with its cost. And so does the automation's own limit brought under the task's.
  const back = await world(followEntry({ maxCostUsd: "5.00" }, { mode: "on", maxItemUsd: "4.00" })).follow({ ...form, maxItemUsd: "6.00" });
  assert.deepEqual([back.free, /at most \$6\.00 for 3 rounds/.test(back.costNote)], [false, true], back.costNote);
  assert.match(followUpCapText(at({ maxCostUsd: "5.00" }, { maxItemUsd: "4.00" }), at({ maxCostUsd: "2.00" }, { maxItemUsd: "4.00" })), /can start now: each up to \$2\.00, at most \$4\.00 for 3 rounds/);
  assert.match(followUpCapText(at({ maxCostUsd: "2.00" }, { maxItemUsd: "4.00" }), at({ maxCostUsd: "5.00" }, { maxItemUsd: "4.00" })), /^None will start/);
  // A project turned back on names no automation whose follow-ups cannot start.
  const off = world(followEntry({ maxCostUsd: "5.00" }, { mode: "on", maxItemUsd: "4.00" }), { projects: [{ id: "web", members: ["github:acme/web"], followUps: false }] });
  assert.equal((await off.project(true)).free, true);
});

test("a key that makes the automation one that can have follow-ups is a paid Confirm that names what each may cost: a session kept, and one run an event again", async () => {
  const set = (w, key, value) => actionNamed("trigger-run-set").preview({ index: 0, pageDigest: triggerEntryDigest(w.entryNow()), key, value }, w.ctx);
  const { resume, followUp, maxCostUsd, ...bare } = FOLLOW_ENTRY.run;
  const w = world({ on: FOLLOW_ENTRY.on, run: bare });
  const kept = await set(w, "resume", true);
  assert.deepEqual([kept.free, button("trigger-run-set", kept)], [false, "Change it, follow-ups on with no dollar limit"]);
  assert.match(kept.costNote, /nothing limits what one may cost/);
  const capped = await set(world({ on: FOLLOW_ENTRY.on, run: { ...bare, maxCostUsd } }, { env: { PI_MAX_COST_USD: "1.25" } }), "resume", true);
  assert.match(capped.costNote, /up to \$1\.25 before .* at most \$3\.75 for 3 rounds a task\. A start lost to a crash may cost that again\. No limit for one task, at most 20 runs\./);
  // Several runs an event have none, and one again has.
  const many = world({ on: FOLLOW_ENTRY.on, run: { ...bare, maxCostUsd, resume: true, replicas: 3 } });
  const one = await set(many, "replicas", null);
  assert.equal(one.free, false);
  assert.match(one.summary.join("\n"), /Starts: follow-ups are on\./);
  // A key that has nothing to do with them is the free change it always was.
  const image = await set(w, "image", "ghcr.io/acme/pi-job:5.6.0");
  assert.deepEqual([image.free, image.costNote ?? null, button("trigger-run-set", image).startsWith("Confirm: ")], [true, null, true]);
  assert.equal((await w.confirm("trigger-run-set", kept)).ok, true);
  assert.equal(w.entryNow().run.resume, true);
});

test("a Confirm whose cost is not the one its preview named writes nothing: this deployment's limit gone, raised or unreadable by then", async () => {
  const opted = [{ id: "web", members: ["github:acme/web"], followUps: false }];
  const { resume, followUp, ...bare } = FOLLOW_ENTRY.run;
  const cases = {
    "trigger-follow-up": [() => world(followEntry({}, { mode: "shadow" }), { env: { PI_MAX_COST_USD: "1.25" } }), (w) => w.follow({ mode: "on" })],
    "project-follow-ups": [() => world(FOLLOW_ENTRY, { env: { PI_MAX_COST_USD: "1.25" }, projects: opted }), (w) => w.project(true)],
    "project-edit": [() => world(FOLLOW_ENTRY, { env: { PI_MAX_COST_USD: "1.25" }, projects: [{ ...opted[0], members: ["github:acme/web", "github:acme/api"] }] }), (w) => actionNamed("project-edit").preview({ id: "web", members: ["github:acme/web"] }, w.ctx)],
    "trigger-run-set": [() => world({ on: FOLLOW_ENTRY.on, run: bare }, { env: { PI_MAX_COST_USD: "1.25" } }), (w) => actionNamed("trigger-run-set").preview({ index: 0, pageDigest: triggerEntryDigest(w.entryNow()), key: "resume", value: true }, w.ctx)],
  };
  for (const [name, [make, preview]] of Object.entries(cases)) {
    for (const now of [undefined, "1.50", "not money"]) {
      const w = make();
      const files = () => [w.paths.triggersPath, w.paths.projectsFile].map((p) => fs.readFileSync(p, "utf8"));
      const out = await preview(w);
      assert.match(out.costNote, /up to \$1\.25 before/, name);
      const before = files();
      w.ctx.a.env = now === undefined ? {} : { PI_MAX_COST_USD: now };
      assert.equal((await w.confirm(name, out)).invalid, "what each follow-up may cost changed since this preview, so nothing was written; preview it again", `${name}: ${now}`);
      assert.deepEqual(files(), before, name);
    }
    // The same limit, or a lower one, is what was agreed to or less.
    const w = make();
    const out = await preview(w);
    w.ctx.a.env = { PI_MAX_COST_USD: "1.00" };
    assert.equal((await w.confirm(name, out)).invalid, undefined, name);
  }
  assert.deepEqual([eachRose(null, null), eachRose(null, { micros: 1 }), eachRose({ micros: 1 }, null), eachRose({ unread: true }, { micros: null }), eachRose({ micros: null }, { micros: null })], [false, true, false, false, false]);
});

test("what off leaves running stands in the banner's small line, counted as the change is made, and only where one runs; its title stays one short sentence", async () => {
  const running = (...rows) => async () => ({ recordsWhole: true, recordDetails: new Map(), active: rows });
  const own = { jobId: "gh-1", kind: "github", target: "acme/web#12", followUp: { cause: "checks", try: 1, of: 3, checks: 1, triggerIndex: 0 } };
  const others = [{ ...own, jobId: "gh-2", target: "acme/api#3", followUp: { ...own.followUp, triggerIndex: 4 } }, { jobId: "gh-3", kind: "github", target: "acme/web#13" }];
  const off = async (rows, name, mode = "off") => {
    const w = world(FOLLOW_ENTRY);
    w.ctx.a.fleet = { ...w.ctx.a.fleet, ...(rows === null ? { snapshot: async () => { throw new Error("down"); } } : { snapshot: running(...rows) }) };
    return w.confirm(name, name === "trigger-follow-up" ? await w.follow({ mode }) : await w.project(false));
  };
  for (const name of ["trigger-follow-up", "project-follow-ups"]) {
    assert.equal((await off([own, ...others], name)).says, "The 1 follow-up that runs now goes on.", name);
    assert.equal((await off([own, { ...own, jobId: "gh-9" }], name)).says, "The 2 follow-ups that run now go on.", name);
    assert.equal((await off(others, name)).says, null, `${name}: another automation's, another project's and a run that is none`);
    assert.equal((await off(null, name)).says, "Whether a follow-up runs now could not be read; one that does goes on.", name);
  }
  assert.equal((await off([own], "trigger-follow-up", "shadow")).says, "The 1 follow-up that runs now goes on.");
  const quiet = world(followEntry({}, { mode: "shadow" }));
  assert.equal((await quiet.confirm("trigger-follow-up", await quiet.follow({ mode: "off" }))).says, undefined, "in shadow none was sent");
  const w = world(FOLLOW_ENTRY, { projects: [{ id: "web", members: ["github:acme/web"], followUps: false }] });
  assert.equal((await w.confirm("project-follow-ups", await w.project(true))).says, undefined);
  const banner = textOf(String(doneBannerHtml({ summary: "Follow-ups are off for web", by: "ops", auditSeq: 7, says: "The 1 follow-up that runs now goes on.", undo: "Turn follow-ups on again for web", inverse: { action: "project-follow-ups", body: { project: "web", on: true } } })));
  assert.match(banner, /^ ?Follow-ups are off for web Changed by ops\. Audit row 7 ?\. The 1 follow-up that runs now goes on\. Undo: Turn follow-ups on again for web\./);
});

test("a task's limit of exactly one round starts none once the task cost anything, which the preview and the page say; it is still a paid change", async () => {
  const entry = followEntry({ maxCostUsd: "5.00" }, { mode: "shadow", maxItemUsd: "5.00" });
  const said = "None will start once a task cost anything: one task may cost $5.00 in all, and one round is counted at all of it";
  const out = await world(entry).follow({ mode: "on" });
  assert.deepEqual([out.free, out.summary.includes(said)], [false, true], out.summary.join("\n"));
  assert.ok(textOf(String(await followPage({ entry: followEntry({ maxCostUsd: "5.00" }, { mode: "on", maxItemUsd: "5.00" }) }))).includes(`${said}.`));
  const more = await world(followEntry({ maxCostUsd: "5.00" }, { mode: "shadow", maxItemUsd: "5.01" })).follow({ mode: "on" });
  assert.doesNotMatch(more.summary.join("\n"), /None will start/);
});

test("an automation's own limit lowered until a round fits its task's limit starts follow-ups, so that Confirm is paid, names the cost and is held to it", async () => {
  const entry = followEntry({ maxCostUsd: "5.00" }, { mode: "on", maxItemUsd: "4.00" });
  const w = world(entry, { env: { PI_MAX_COST_USD: "1.50" } });
  w.ctx.a.triggerEnvironment = createTriggerEnvironmentActions({ paths: w.paths, env: { PI_EGRESS: "0" }, now: () => NOW });
  const edit = (maxCostUsd) => actionNamed("trigger-environment-edit").preview({ index: 0, pageDigest: triggerEntryDigest(w.entryNow()), maxCostUsd }, w.ctx);
  const out = await edit("2.00");
  assert.equal(out.refusal, undefined, out.refusal);
  assert.deepEqual([out.free, button("trigger-environment-edit", out)], [false, "Change it, follow-ups on for up to $1.50 each"]);
  assert.match(out.costNote, /up to \$1\.50 before .* at most \$4\.00 for 3 rounds/);
  assert.match(out.summary.join("\n"), /can start now: each up to \$2\.00/);
  const before = fs.readFileSync(w.paths.triggersPath, "utf8");
  w.ctx.a.env = {};
  assert.match((await w.confirm("trigger-environment-edit", out)).invalid, /may cost changed since this preview/);
  assert.equal(fs.readFileSync(w.paths.triggersPath, "utf8"), before);
  // Still over it: none starts, so the edit is the free one it always was.
  const over = await edit("4.50");
  assert.deepEqual([over.free, over.costNote ?? null, button("trigger-environment-edit", over)], [true, null, "Confirm: change trigger row 1"]);
});

test("which projects opted out is said at the preview, and that it is not known where their file does not load", async () => {
  const entry = followEntry({}, { mode: "shadow" });
  const projects = [{ id: "web", members: ["github:acme/web"], followUps: false }, { id: "ops", members: ["github:acme/ops"], followUps: false }];
  const on = async (w) => (await w.follow({ mode: "on" })).summary.join("\n");
  assert.match(await on(world(entry, { projects: [projects[0], { id: "ops", members: ["github:acme/ops"] }] })), /\nNot for web: it opted out in its Settings\n/);
  assert.match(await on(world(entry, { projects })), /\nNot for web, ops: they opted out in their Settings\n/);
  assert.doesNotMatch(await on(world(entry)), /Not for|opted out/);
  const broken = world(entry, { projects });
  fs.writeFileSync(broken.paths.projectsFile, "{");
  assert.match(await on(broken), /Which projects opted out is not known: the projects file could not be read, or does not load/);
});

test("this deployment's limit caps what the page and a project's switch say, and a history not read whole makes every sum a floor", async () => {
  // The page, as it is loaded: the limit out of this deployment's settings, the fleet told whether the history is whole.
  const dir = tempDir("console-follow-ups-page-");
  const settingsFile = join(dir, "settings.json");
  fs.writeFileSync(settingsFile, JSON.stringify({ maxCostUsd: "0.75" }));
  const asked = [];
  const load = async (over) => {
    const snapshot = { readAt: NOW, triggers: { triggers: [{ ...rm.normalizeTriggerForDisplay(FOLLOW_ENTRY), index: 0 }] }, runs: [], waiting: { rows: [] }, schedulers: [], settings: { overlay: {} }, ...over };
    const fleet = { snapshot: async () => snapshot, followUpTotals: async (_detail, opts) => { asked.push(opts.whole); return { ...FOLLOW_TOTALS, ...(opts.whole ? {} : { partial: true }) }; } };
    const data = await loadPageData("trigger", { index: 0 }, { now: () => NOW, env: {}, paths: { settingsFile }, fs, fleet }, { role: "viewer" });
    return textOf(panel(String((await renderPage("trigger", { query: { index: 0 }, session: { name: "watcher", role: "viewer" }, data })).html), "p-wa1-follow"));
  };
  const whole = await load({ recordsWhole: true });
  assert.match(whole, /Each may cost \$0\.75, this deployment's limit/);
  assert.match(whole, /Each is a paid run that starts by itself: at most 3 runs a pull request, \$2\.25 in all\. A start lost to a crash may cost that again\./);
  assert.match(whole, /Last 30 days 3 sent/);
  assert.match(await load({}), /Last 30 days at least 3 sent/);
  assert.deepEqual(asked, [true, false]);
  // The switch, and what shadow would have sent at a preview.
  const opted = [{ id: "web", members: ["github:acme/web"], followUps: false }];
  assert.match((await world(FOLLOW_ENTRY, { projects: opted, env: { PI_MAX_COST_USD: "1.25" } }).project(true)).costNote, /up to \$1\.25 before/);
  const w = world(followEntry({}, { mode: "shadow" }));
  const heard = [];
  w.ctx.a.fleet = { snapshot: async () => ({ recordsWhole: false, recordDetails: new Map(), triggers: rm.readTriggers({ triggersPath: w.paths.triggersPath }) }), followUpTotals: async (_detail, opts) => { heard.push(opts.whole); return { ...SHADOW_TOTALS, partial: true }; } };
  assert.match((await w.follow({ mode: "on" })).summary.join("\n"), /would have sent at least 3 in the last 7 days/);
  assert.deepEqual(heard, [false]);
  // Past the items one command reads, the sums are of the newest alone.
  const runs = Array.from({ length: WORK_RECORDS_READ + 1 }, (_, i) => ({ jobId: `gh-${i}`, kind: "github", target: `acme/web#${i + 1}`, endedAt: new Date(NOW - i).toISOString() }));
  const redis = { mget: async (...keys) => keys.flat().map(() => null) };
  const sums = (list) => makeFollowUpTotals({ redis }).ofRuns({ runs: list, whole: true, index: 0, now: NOW });
  assert.deepEqual([(await sums(runs)).partial, (await sums(runs.slice(0, -1))).partial], [true, undefined]);
});

test("a setting that does not load is never shown as on, and an automation an issue's close starts says why it has none", async () => {
  // Off with a task's limit and no cap anywhere: the loader refuses it, so the file does not load and the worker keeps its last one.
  const broken = rm.normalizeTriggerForDisplay({ on: FOLLOW_ENTRY.on, run: { kind: "github", flow: "fix", resume: true, followUp: { mode: "off", maxItemUsd: "6.00" } } });
  assert.deepEqual([broken.followUp, followUpSettingsOf(broken)], [{ invalid: true }, { none: "invalid" }]);
  for (const followUp of [{ mode: "off", maxTries: 2, on: ["checks"] }, { mode: "off", maxItemUsd: "6.00" }]) assert.equal(followUpSettingsOf(rm.normalizeTriggerForDisplay(followEntry({}, followUp))).mode, "off", JSON.stringify(followUp));
  const closed = { on: { type: "issue", closed: true }, run: { kind: "github", flow: "fix" } };
  assert.equal(followUpSettingsOf(rm.normalizeTriggerForDisplay(closed)).none, "issue");
  assert.match(textOf(String(await followPage({ entry: closed }))), /None: this automation starts when an issue closes, and a closed issue gets no follow-up\./);
});

test("an agent reads the settings off its copy of the automation, right and whole, causes included, and nothing that is not one of them", () => {
  const copy = (entry) => agentReadProjection({ triggers: [{ ...rm.normalizeTriggerForDisplay(entry), index: 0 }] }).triggers[0];
  for (const followUp of [{ mode: "shadow", on: ["checks"], maxTries: 2, maxCostUsd: "1.00", maxItemUsd: "6.00" }, { mode: "off" }, { mode: "on", on: ["conflict", "checks"], maxTries: 1 }]) {
    const row = rm.normalizeTriggerForDisplay(followEntry({}, followUp));
    assert.deepEqual(copy(followEntry({}, followUp)).followUp, row.followUp, JSON.stringify(followUp));
    // Its copy names no forge of any trigger, which is what says whether they are measured; every setting of theirs is as a person's.
    assert.deepEqual(followUpSettingsOf({ ...copy(followEntry({}, followUp)), forge: row.forge }), followUpSettingsOf(row));
  }
  assert.equal(copy({ on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, followUp: undefined } }).followUp, undefined);
  assert.deepEqual(agentReadProjection({ followUp: { mode: "on", on: ["checks", "PRIVATE"], maxTries: 2, maxCostUsd: "PRIVATE", note: "PRIVATE" } }), { followUp: { mode: "on", on: ["checks"], maxTries: 2, maxCostUsd: null } });
  assert.deepEqual(agentReadProjection({ followUp: { invalid: true, mode: "PRIVATE" } }), { followUp: { invalid: true } });
  // A running job's own follow-up goes by the same name and keeps its own rule.
  assert.deepEqual(agentReadProjection({ followUp: { cause: "checks", try: 1, of: 3 } }).followUp.try, 1);
});

// ---- a press in the browser --------------------------------------------------------------------------------------------------

const AT_ONCE_URL = "/api/act/trigger-follow-up";
const atOnceBar = (over = {}) => String(barLike({ title: "Put follow-ups in shadow", lines: ["x"], confirmLabel: "Put follow-ups in shadow", expiresAt: NOW + 300_000, now: NOW, ...over }));
const confirmsOf = (w) => w.fetch.calls.filter((c) => c.url === `${AT_ONCE_URL}/confirm`).map((c) => JSON.parse(c.init.body));
const slotOf = (w) => w.document.getElementById("confirm-slot");
/** The automation's page in the script's stand-in, one of its buttons pressed, its preview not answered yet. */
async function pressFollow(mode, { entry = FOLLOW_ENTRY, before = () => {} } = {}) {
  const w = runConsoleScript(CONSOLE_SCRIPT, String(await followPage({ entry })), { url: "/automation/triggers/0" });
  const form = w.document.querySelectorAll('form[data-action="trigger-follow-up"]').find((f) => f.querySelector(`input[type=hidden][name="mode"][value="${mode}"]`));
  before(w);
  w.submit(form);
  return { w, form, previews: () => w.fetch.open(`${AT_ONCE_URL}/preview`), answer: (over = {}, status = 200) => w.fetch.open(`${AT_ONCE_URL}/preview`).answer(status, { ticket: "tk-1", action: "trigger-follow-up", kind: "trigger-edit", html: atOnceBar(), ...over }) };
}

test("a press that only stops them is confirmed by the page where the server says it may be; anything else waits for a person's Confirm", async () => {
  const stop = await pressFollow("shadow");
  assert.equal(JSON.parse(stop.previews().init.body).mode, "shadow");
  await stop.answer({ atOnce: true });
  assert.deepEqual(confirmsOf(stop.w), [{ ticket: "tk-1" }], "its own preview's ticket, once");
  const more = await pressFollow("shadow");
  await more.answer({ atOnce: false });
  assert.deepEqual([confirmsOf(more.w), slotOf(more.w).hidden], [[], false], "the server says it is more than a stop");
  // Nor is an answer marked paid, whatever else it says: nothing that may spend is ever confirmed for a person.
  const paid = await pressFollow("shadow");
  await paid.answer({ atOnce: true, paid: true });
  assert.deepEqual([confirmsOf(paid.w), slotOf(paid.w).hidden], [[], false]);
  // Turn on is no such press, so even an answer that called it one waits for the person.
  const on = await pressFollow("on", { entry: followEntry({}, { mode: "shadow" }) });
  assert.equal(slotOf(on.w).hidden, false, "its preview opens as it is pressed");
  await on.answer({ atOnce: true });
  assert.deepEqual(confirmsOf(on.w), []);
});

test("a press that applies at once opens and scrolls nothing on its way, and the page read again shows its banner, with the focus on it", async () => {
  const { w, form, answer } = await pressFollow("shadow");
  assert.deepEqual([slotOf(w).hidden, w.document.scrolls.length], [true, 0]);
  await answer({ atOnce: true });
  // The same press again while it is applied is no second change.
  w.submit(form);
  await w.fetch.open(`${AT_ONCE_URL}/confirm`).answer(200, { ok: true });
  w.submit(form);
  assert.deepEqual([slotOf(w).hidden, w.document.scrolls.length, w.location.reloads, confirmsOf(w).length, w.fetch.calls.filter((c) => c.url.endsWith("/preview")).length], [true, 0, 1, 1, 1]);
  assert.deepEqual([w.history.state, w.history.scrollRestoration], [{ done: 0 }, "manual"], "told to the page that comes, with nothing in its address");
  const done = { summary: "Put trigger 1's follow-ups in shadow", by: "ops", auditSeq: 7, undo: "turn them on again", inverse: { action: "trigger-follow-up", body: { index: 0, mode: "on" } } };
  const page = String(await followPage({ flash: done }));
  const next = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/triggers/0", state: { ...w.history.state, runTimeline: 3 } });
  const banner = next.document.querySelector("[data-done]");
  const title = banner.querySelector(".banner__t");
  // Compared as facts, never as elements: a failure that prints one prints the whole page.
  assert.ok(next.document.activeElement === title, "the banner's title holds the focus");
  assert.ok(banner.querySelector('form[data-action="trigger-follow-up"]'), "the Undo stands in the same banner");
  assert.ok(next.document.scrolls.at(-1)?.el === title, "and is in view");
  assert.deepEqual(next.history.state, { runTimeline: 3 }, "once, and what else the entry holds stays");
  next.document.activeElement = next.document.body;
  next.windowEvent("load");
  assert.ok(next.document.activeElement === title, "and again once the page is whole, past an address's fragment");
  // The browser restores the old scroll right after `load` where it may by then, so it may only as the page is left.
  next.history.scrollRestoration = "manual";
  next.windowEvent("load");
  assert.equal(next.history.scrollRestoration, "manual");
  next.windowEvent("pagehide");
  assert.equal(next.history.scrollRestoration, "auto");
  // Left by another such press, whose page lands too, the browser is not told to restore.
  const twice = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/triggers/0", state: { done: 0 }, scrollY: 412.6 });
  twice.submit(twice.document.querySelectorAll('form[data-action="trigger-follow-up"]').find((f) => f.querySelector('input[type=hidden][name="mode"][value="off"]')));
  await twice.fetch.open(`${AT_ONCE_URL}/preview`).answer(200, { ticket: "tk-3", html: atOnceBar(), atOnce: true });
  await twice.fetch.open(`${AT_ONCE_URL}/confirm`).answer(200, { ok: true });
  twice.windowEvent("pagehide");
  assert.deepEqual([twice.history.state, twice.history.scrollRestoration], [{ done: 413 }, "manual"]);
  // A page a person reads again themselves is where they had it, as the browser puts it.
  const other = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/triggers/0" });
  assert.deepEqual([other.document.activeElement === other.document.body, other.document.scrolls.length], [true, 0]);
  // And one that draws no banner after a change is put back where they pressed, since the browser was told to leave it alone.
  const none = runConsoleScript(CONSOLE_SCRIPT, String(await followPage()), { url: "/automation/triggers/0", state: { done: 413 } });
  assert.deepEqual([none.document.activeElement === none.document.body, none.document.scrolls, none.history.state], [true, [{ to: 413 }], {}]);
});

test("a change a person confirmed lands the same way, whatever the page and whatever it cost; one of which only some was made, from its Reload", async () => {
  for (const [state, action, url] of [["task-follow-stopped.operator", "task-end", "/tasks/github%3Aacme%2Fweb%23704"], ["trigger-follow-up-shadow.operator", "trigger-follow-up", "/automation/triggers/0"], ["jobs-running.operator", "retry-failed", "/fleet/jobs"]]) {
    const page = fs.readFileSync(new URL(`./fixtures/console/panels/${state}.html`, import.meta.url), "utf8");
    const w = runConsoleScript(CONSOLE_SCRIPT, page, { url, scrollY: 900 });
    w.submit(w.document.querySelectorAll(`form[data-action="${action}"]`).find((f) => !f.hasAttribute("data-at-once")));
    await w.fetch.open(`/api/act/${action}/preview`).answer(200, { ticket: "tk-9", html: atOnceBar({ paid: true }) });
    slotOf(w).querySelector("[data-confirm]").click();
    await w.fetch.open(`/api/act/${action}/confirm`).answer(200, { ok: true });
    assert.deepEqual([w.location.reloads, w.history.state, w.history.scrollRestoration], [1, { done: 900 }, "manual"], state);
  }
  const bulk = runConsoleScript(CONSOLE_SCRIPT, fs.readFileSync(new URL("./fixtures/console/panels/jobs-running.operator.html", import.meta.url), "utf8"), { url: "/fleet/jobs", scrollY: 700 });
  bulk.submit(bulk.document.querySelectorAll('form[data-action="retry-all-failed"]')[0]);
  await bulk.fetch.open("/api/act/retry-all-failed/preview").answer(200, { ticket: "tk-b", html: atOnceBar({ paid: true }) });
  slotOf(bulk).querySelector("[data-confirm]").click();
  const results = [{ jobId: "gh-1", ok: true }, { jobId: "gh-2", ok: false, reason: "it is no longer failed" }];
  await bulk.fetch.open("/api/act/retry-all-failed/confirm").answer(200, { ok: true, results, html: String(bulkResultsHtml({ kind: "failed-retry-all", results, count: 2, done: 1, auditSeq: 41 })) });
  assert.deepEqual([bulk.location.reloads, bulk.history.state], [0, null], "what was not made is read first");
  slotOf(bulk).querySelector("[data-reload]").click();
  assert.deepEqual([bulk.location.reloads, bulk.history.state], [1, { done: 700 }]);
});

test("where another form holds a change not applied, such a press shows its preview, says why and waits; a Confirm goes on, and Cancel keeps what was typed", async () => {
  // Issue #1359: on the Edit tab, the head's switch is the press that applies at once beside the follow-ups' form.
  const pressOff = async ({ before = () => {} } = {}) => {
    const w = runConsoleScript(CONSOLE_SCRIPT, String(await followPage({ page: "trigger-edit" })), { url: "/automation/triggers/1/edit" });
    const form = w.document.querySelector('form[data-action="trigger-off"]');
    before(w);
    w.submit(form);
    return { w, answer: (over = {}, status = 200) => w.fetch.open("/api/act/trigger-off/preview").answer(status, { ticket: "tk-1", action: "trigger-off", kind: "trigger-off", html: atOnceBar(), ...over }) };
  };
  const typed = (w) => { w.document.getElementById("p-wae-follow").querySelector('input[name="maxItemUsd"]').value = "9.00"; };
  const offConfirms = (w) => w.fetch.calls.filter((c) => c.url === "/api/act/trigger-off/confirm").map((c) => JSON.parse(c.init.body));
  const { w, answer } = await pressOff({ before: typed });
  assert.equal(slotOf(w).hidden, false);
  await answer({ atOnce: true });
  assert.deepEqual(offConfirms(w), [], "nothing is confirmed for the person");
  assert.ok(slotOf(w).textContent.includes(AT_ONCE_WAITS), slotOf(w).textContent);
  assert.equal(w.document.getElementById("p-wae-follow").querySelector('input[name="maxItemUsd"]').value, "9.00");
  slotOf(w).querySelector("[data-confirm]").click();
  assert.deepEqual(offConfirms(w), [{ ticket: "tk-1" }]);
  // A box ticked the other way and a list's other choice are changes too; a field typed back as it was is none.
  const box = await pressOff({ before: (p) => { const b = p.document.getElementById("p-wae-follow").querySelector("input[type=checkbox]"); b.checked = !b.checked; } });
  assert.equal(slotOf(box.w).hidden, false);
  const same = await pressOff({ before: (p) => { const f = p.document.getElementById("p-wae-follow").querySelector('input[name="maxItemUsd"]'); f.value = String(f.defaultValue); } });
  assert.equal(slotOf(same.w).hidden, true);
});

test("whatever such a press is answered but its change made opens the slot: a refusal, no change, a confirm that failed or got no answer", async () => {
  const opens = async (run, says) => { const p = await pressFollow("shadow"); await run(p); assert.equal(slotOf(p.w).hidden, false, says); assert.match(slotOf(p.w).textContent, new RegExp(says)); assert.equal(p.w.location.reloads, 0); return p; };
  await opens((p) => p.answer({ ticket: undefined, html: String(refusalHtml({ state: "refused", sentence: "the file changed" })) }, 409), "The file changed");
  await opens((p) => p.answer({ ticket: undefined, unchanged: true, html: String(unchangedBarHtml({ summary: "follow-ups are in shadow already" })) }), "shadow already");
  await opens(async (p) => { await p.answer({ atOnce: true }); await p.w.fetch.open(`${AT_ONCE_URL}/confirm`).answer(409, { html: String(refusalHtml({ state: "changed", sentence: "the file moved" })) }); }, "The file moved");
  const lost = await opens(async (p) => { await p.answer({ atOnce: true }); await p.w.fetch.open(`${AT_ONCE_URL}/confirm`).fail(); }, "may or may not have been made");
  assert.deepEqual(confirmsOf(lost.w).length, 1, "and is never sent again");
  // Preview again, from the open slot, is read there: it waits for a Confirm.
  const again = await opens(async (p) => { await p.answer({ atOnce: true }); await p.w.fetch.open(`${AT_ONCE_URL}/confirm`).answer(409, { html: String(refusalHtml({ state: "ticket", sentence: "it was used" })) }); }, "It was used");
  slotOf(again.w).querySelector("[data-again]").click();
  assert.equal(slotOf(again.w).hidden, false);
  await again.answer({ atOnce: true, ticket: "tk-2" });
  assert.equal(confirmsOf(again.w).length, 1);
});

test("the form sends the mode picked, the causes ticked and the boxes filled, and nothing of an empty one", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, String(await followPage({ page: "trigger-edit" })), { url: "/automation/triggers/1/edit" });
  const form = w.document.getElementById("p-wae-follow").querySelector("form[data-action]");
  w.submit(form);
  const { pageDigest, ...body } = JSON.parse(w.fetch.open("/api/act/trigger-follow-up/preview").init.body);
  assert.deepEqual(body, { index: 0, form: true, mode: "on", checks: true, conflict: true, maxTries: 3, maxItemUsd: "$6.00" }, "an amount as the box shows it, which the planner reads as 6.00");
});

// ---- what they did -------------------------------------------------------------------------------------------------------------

const item = "github:acme/web#12";
const made = { runId: "gh-1", repo: "acme/web", flow: "fix", matched: { index: 0 } };
const sent = (jobId, over = {}) => ({ sig: jobId, cause: "checks", pr: 20, head: "a".repeat(40), try: 1, jobId, at: NOW - DAY, queued: true, passed: true, ...over });
const run = (runId, over = {}) => ({ runId, triggerIndex: 0, cause: "follow-up", final: true, ...over });
const record = (over = {}) => ({ v: 1, gen: 1, item, runs: [run("f1"), run("f2")], pr: { number: 20, state: "open" }, checks: { state: "passed" }, mergeable: "clean", followUps: { made, sent: [sent("f1"), sent("f2")], shadow: [], stopped: null }, ...over });

test("what they did: each that cost something counts, one a pull request turned green, and only this automation's", () => {
  const sum = (records, opts = {}) => sumFollowUps(records, { index: 0, now: NOW, ...opts });
  assert.deepEqual([sum([record()]).sent, sum([record()]).green], [2, 1], "the one before the last did not turn it green");
  assert.equal(sum([record({ checks: { state: "failed" } })]).green, 0);
  assert.equal(sum([record({ checks: { state: "passed" }, mergeable: "conflict" })]).green, 0);
  assert.equal(sum([record({ pr: { number: 20, state: "merged" }, checks: null })]).green, 1);
  assert.equal(sum([record({ pr: { number: 21, state: "open" } })]).green, 0, "another pull request is not the one it was sent for");
  assert.equal(sum([record({ runs: [run("f1"), run("f2", { final: false })] })]).green, 0, "one that still runs turned nothing green");
  // Refused at its pickup, it ended free: not one that was sent. Older than 30 days, or another automation's run: neither.
  assert.equal(sum([record({ followUps: { made, sent: [sent("f1", { unrun: true, passed: false }), sent("f2", { at: NOW - 31 * DAY })], shadow: [] } })]).sent, 0);
  assert.equal(sum([record()], { index: 3 }).sent, 0);
  const shadow = (over) => ({ sig: "s", cause: "checks", pr: 20, head: "b", try: 1, at: NOW - DAY, ...over });
  const shadowed = sum([record({ followUps: { made, sent: [], shadow: [shadow(), shadow({ cause: "conflict", at: NOW - 8 * DAY })], stopped: { why: "follow-up-cap", pr: 20, at: NOW - DAY } } })]);
  assert.deepEqual([shadowed.would, shadowed.wouldWeek, shadowed.stopped["follow-up-cap"]], [{ checks: 1, conflict: 1 }, { checks: 1, conflict: 0 }, 1]);
  assert.deepEqual(sum([record({ followUps: { made: { ...made, matched: { index: 4 } }, sent: [], shadow: [shadow()], stopped: { why: "follow-up-cap", pr: 20, at: NOW } } })]).would, { checks: 0, conflict: 0 }, "what another automation's change would have got is not this one's");
});

test("the sums read once, over the items the automation's runs worked on; a read cut short is a floor, and none is not known", async () => {
  const asked = [];
  const redis = { mget: async (...keys) => { asked.push(keys); return keys.map((key) => (key.endsWith(item) ? JSON.stringify(record()) : null)); } };
  const runs = [{ jobId: "gh-1", kind: "github", target: "acme/web#12", endedAt: new Date(NOW - DAY).toISOString() }, { jobId: "gh-0", kind: "github", target: "acme/web#3", endedAt: new Date(NOW - 40 * DAY).toISOString() }, { jobId: "f1", kind: "github", target: "acme/web#12", endedAt: new Date(NOW - DAY).toISOString() }];
  const got = await makeFollowUpTotals({ redis }).ofRuns({ runs, whole: true, index: 0, now: NOW });
  assert.deepEqual([got.sent, got.partial, asked.length, asked[0].length], [2, undefined, 1, 1], "one command, one item, none of a run past the 30 days");
  assert.equal((await makeFollowUpTotals({ redis }).ofRuns({ runs, whole: false, index: 0, now: NOW })).partial, true);
  assert.deepEqual(await makeFollowUpTotals({ redis: { mget: async () => { throw new Error("down"); } } }).ofRuns({ runs, whole: true, index: 0, now: NOW }), { unread: true });
  // The words: a floor says at least, and what nobody read is never a 0.
  assert.equal(followUpLastText({ ...FOLLOW_TOTALS, partial: true }), "at least 3 sent, 2 turned green");
  assert.equal(followUpLastText({ unread: true }), "not known: the work records could not be read");
  assert.equal(followUpCameText({ unread: true }), "not known");
  assert.equal(followUpCameText({ ...FOLLOW_TOTALS, stopped: { "follow-up-cap": 2, "follow-up-repeat": 1 } }), "3: 2 after its last round, 1 after the same checks failed again");
  assert.equal(followUpShadowText({ ...FOLLOW_TOTALS, partial: true }), "In shadow it would have sent none in the last 7 days, in what could be read");
  assert.equal(followUpCostText({ each: { micros: 1_000_000, from: "own" }, maxTries: 1, itemMicros: null }), "Each holds 1 job slot and up to $1.00 before its first token, in each dollar window that applies: at most $1.00 for 1 round a task. A start lost to a crash may cost that again. No limit for one task, at most 20 runs.");
});

// ---- a project's board in short -------------------------------------------------------------------------------------------------

test("a project's Overview draws the five lanes and Done, an empty one at 0, its own tasks alone; no title reaches a viewer, and lanes not read show no number", async () => {
  const board = shortBoardOf(await tasksSnapshot(), "api");
  assert.deepEqual(Object.keys(board.lanes), ["line", "work", "you", "review", "merge", "done"]);
  assert.deepEqual([board.lanes.merge.total, board.lanes.done.total > 0, board.flight], [0, true, 5], "Done is not in flight");
  for (const lane of Object.values(board.lanes)) for (const card of lane.cards) assert.equal(card.project, "api");
  const operator = panel(await overviewPage(), "p-wp-board");
  for (const lane of ["In line", "Working", "Needs you", "In review", "Ready to merge", "Done"]) assert.ok(operator.includes(`>${lane}</a>`), lane);
  assert.match(textOf(operator), /Ready to merge 0/);
  assert.match(operator, /Retry exports on HTTP 429/);
  const viewer = panel(await overviewPage({ role: "viewer" }), "p-wp-board");
  assert.doesNotMatch(viewer, /Retry exports/);
  assert.match(textOf(viewer), /api#163/);
  const unread = panel(await overviewPage({ over: { work: { read: "unreadable", lanes: null, items: [] } } }), "p-wp-board");
  assert.match(textOf(unread), /The tasks could not be read, so where each one stands is not known\. The next refresh tries again\./);
  assert.doesNotMatch(unread, /class="mini/);
  // A projects file that does not load makes no task any
  // project's, which is not six zeros.
  assert.match(textOf(operator), /Board 5 in flight Open the board/);
  for (const over of [{ projects: { invalid: "x" } }, { projects: { unreadable: "EACCES" } }]) {
    const lost = panel(await overviewPage({ over }), "p-wp-board");
    assert.match(textOf(lost), /The projects file could not be read, or does not load, so which tasks are this project's is not known/);
    assert.doesNotMatch(lost, /class="mini/);
  }
  // Beside a board that counts failed checks too, the questions' card says what it counts.
  const quiet = textOf(await overviewPage({ over: { parked: [] } }));
  assert.match(quiet, /What waits for you Needs you Nothing here waits for a person\./);
  assert.doesNotMatch(quiet, /Nothing of api waits|0 parked/);
});

test("issue #1310: a page's fit counts the automation's review as the worker does, an uncapped one at the deployment's cap", () => {
  const t = { type: "label", forge: "github", flow: "fix", resume: true, followUp: { maxCostUsd: "1.00", maxItemUsd: "3.00" } };
  assert.equal(followUpSettingsOf(t, { deployment: 1_500_000 }).fits, true, "no review: $1.00 under $3.00");
  assert.equal(followUpSettingsOf({ ...t, review: { flow: "review", maxCostUsd: "2.50" } }).fits, false, "$1.00 and a $2.50 review");
  assert.equal(followUpSettingsOf({ ...t, mergeGrant: { review: { flow: "review", maxCostUsd: "2.50" } } }).fits, false, "a grant's review too");
  const open = { ...t, review: { flow: "review" } };
  assert.deepEqual([1_500_000, 2_500_000, null, undefined].map((deployment) => followUpSettingsOf(open, { deployment }).fits), [true, false, false, true], "the deployment's cap; none at all; not read");
  assert.equal(followUpSettingsOf(open).fits, true, "not given: never said to stop");
});
