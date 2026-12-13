import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FOLLOW_UP_STOPS, FOLLOW_UP_STOP_WORDS } from "@edgehero/pi-dispatch/follow-up";
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { actionAgentPolicy, authorizeTransition, evaluateAgentAction } from "../src/action-policy.mjs";
import { PAGE_ASKABLE_ACTIONS, actionNamed } from "../src/console/actions.mjs";
import { followUpTriggersOf } from "../src/console/project-follow-ups.mjs";
import { AT_ONCE_WAITS, previewBarHtml, refusalHtml, unchangedBarHtml } from "../src/console/confirm-view.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { shortBoardOf } from "../src/console/task-board.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { deploymentCapOf, eachUnder, followUpSettingsOf, makeFollowUpTotals, sumFollowUps } from "../src/follow-up-view.mjs";
import { followUpCameText, followUpCapText, followUpCostText, followUpEachText, followUpLastText, followUpShadowText, followUpStopsList } from "../src/follow-up-words.mjs";
import * as rm from "../src/read-model.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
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
  assert.equal(out.costNote, "Each holds 1 job slot and up to $2.00 before its first token, in each dollar window that applies: at most $6.00 for 3 tries a pull request. One task stops at $6.00.");
  const text = out.summary.join("\n");
  assert.match(text, /^Turn follow-ups on for trigger row 1\nFrom shadow to on, for failed checks and merge conflicts, at most 3 tries a pull request\n/);
  assert.match(text, /In shadow it would have sent 3 in the last 7 days: 2 for failed checks, 1 for a conflict/);
  assert.match(text, /Audited as trigger-edit/);
  assert.equal(actionNamed("trigger-follow-up").undo(out), "Back to shadow");
  assert.equal((await w.confirm("trigger-follow-up", out)).ok, true);
  assert.deepEqual(w.entryNow().run.followUp, { mode: "on", maxItemUsd: "6.00" }, "the mode alone moved");
  assert.equal(parseTriggers(fs.readFileSync(w.paths.triggersPath, "utf8"), "triggers.json")[0].run.followUp.mode, "on", "and the worker loads it so");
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
  assert.match(none.costNote, /no dollar amount ends one: no limit is set here, on the automation or for this deployment/);
  assert.equal(button("trigger-follow-up", none), "Turn on with no dollar limit");
  assert.equal(deploymentCapOf({ rm: { readSettingsView: () => ({ invalid: "x" }) }, paths: {}, env: {} }), undefined);
  assert.deepEqual(eachUnder({ micros: 1, from: "own" }, 2), { micros: 1, from: "own" });
  assert.equal((await on({ totals: { unread: true } })).summary.includes("What it would have sent in shadow could not be read"), true);
});

test("the file's own loader refuses what it would not load, and the form what no form sends; a page that drew another entry changes nothing", async () => {
  const w = world(FOLLOW_ENTRY);
  const form = { mode: "on", form: true, checks: true, conflict: true, maxTries: 3, maxItemUsd: "6.00" };
  for (const [over, words] of [
    [{ checks: undefined, conflict: undefined }, /choose failed checks, merge conflicts or both/],
    [{ maxTries: 4 }, /must be 1 to 3/],
    [{ maxCostUsd: "two" }, /what each may cost must be an amount in dollars/],
    [{ maxItemUsd: "-1" }, /what one task may cost in all must be an amount in dollars/],
    [{ maxCostUsd: "9" }, /run\.followUp\.maxCostUsd must be at most run\.maxCostUsd/],
    [{ mode: "sometimes" }, /mode must be one of off, shadow, on/],
  ]) assert.match((await w.follow({ ...form, ...over })).refusal, words);
  assert.equal((await w.follow({ ...form, pageDigest: "0".repeat(64), maxTries: 1 })).status, 409);
  const { resume, followUp, ...run } = FOLLOW_ENTRY.run;
  assert.match((await world({ on: FOLLOW_ENTRY.on, run }).follow({ mode: "on" })).refusal, /can have no follow-ups\. None: a follow-up goes on in the run's own session/);
  assert.match((await world({ on: { type: "comment", phrase: "/pi" }, run: { kind: "github", flow: "fix" } }).follow({ mode: "on" })).refusal, /only a label's runs push/);
});

test("on GitLab and Azure DevOps turning them on starts nothing, so it is free and says why", async () => {
  for (const [kind, name] of [["gitlab", "GitLab"]]) {
    const out = await world(followEntry({ kind }, { mode: "off" })).follow({ mode: "on" });
    assert.equal(out.free, true, kind);
    assert.ok(out.summary.some((line) => line === `On ${name} they are recorded and not sent until its checks are measured, so this starts nothing`), out.summary.join("\n"));
  }
  assert.deepEqual(["gitlab", "azure"].map((forge) => followUpSettingsOf({ type: "label", forge, flow: "fix", resume: true }).mode), ["shadow", "shadow"]);
});

test("a session kept on a label's trigger turns follow-ups on, so the field's own form says it starts paid runs", async () => {
  const { resume, followUp, ...run } = FOLLOW_ENTRY.run;
  const w = world({ on: FOLLOW_ENTRY.on, run });
  const set = (key, value, entry = w) => entry.ctx.a.fileForms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(entry.entryNow()), key, value }, { surface: "console", role: "operator" });
  assert.match(set("resume", true).summary.join("\n"), /This widens what its jobs may do\. Starts: follow-ups are on\. A pull request its jobs open that goes red .* at most 3 tries a pull request, each a paid run/);
  // One that says off keeps them off, and a field that has nothing to do with them says nothing of them.
  const off = world({ on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, followUp: { mode: "off" } } });
  for (const out of [set("image", "ghcr.io/acme/pi-job:5.6.0"), set("image", "ghcr.io/acme/pi-job:5.6.0", off)]) assert.doesNotMatch(out.summary.join("\n"), /follow-ups/i);
});

test("a trigger's own job cap caps its follow-ups, so a raise of it says what each may then cost", () => {
  const at = (run) => followUpSettingsOf(rm.normalizeTriggerForDisplay({ on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, followUp: undefined, ...run } }));
  assert.equal(followUpCapText(at({}), at({ maxCostUsd: "3.00" })), "Its follow-ups, paid runs that start by themselves, may each cost up to $3.00 too, where it was $2.00: at most $9.00 for 3 tries a pull request.");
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
  assert.match(on.summary.join("\n"), /1 automation sends them: row 1 \(3 tries a pull request, up to \$2\.00 each\)/);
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
  const own = panel(String(await followPage()), "p-trigger-follow");
  assert.equal((own.match(/data-at-once/g) ?? []).length, 2, "Put in shadow and Turn off alone");
  assert.match(textOf(own), /Change Put in shadow Turn off/);
  const viewer = String(await followPage({ role: "viewer" }));
  assert.doesNotMatch(viewer, /data-action="trigger-follow-up"/);
  assert.match(textOf(viewer), /For failed checks and merge conflicts At most 3 tries a pull request, both together Each may cost \$2\.00, the automation's limit One task in all \$6\.00 Last 30 days 3 sent, 2 turned green Came to a person 1, after the same checks failed again/);
  assert.doesNotMatch(textOf(viewer), /comes to you|Came to you/, "nothing comes to a viewer");
  assert.doesNotMatch(String(await followPage({ readOnly: true })), /data-action="trigger-follow-up"/);
  assert.doesNotMatch(String(await followPage({ role: "agent" })), /Follow-ups/);
  const { resume, followUp, ...run } = FOLLOW_ENTRY.run;
  assert.match(textOf(String(await followPage({ entry: { on: FOLLOW_ENTRY.on, run } }))), /Follow-ups None: a follow-up goes on in the run's own session/);
  assert.doesNotMatch(String(await followPage({ entry: { on: { type: "comment", phrase: "/pi" }, run: { kind: "github", flow: "fix" } } })), /Follow-ups/);
});

test("the four reasons are the worker's own list and words, for as many tries as the automation allows", () => {
  assert.deepEqual(followUpStopsList(1).map((s) => s.why), [...FOLLOW_UP_STOPS]);
  assert.equal(followUpStopsList(1)[0].lead, "After 1 try");
  for (const s of followUpStopsList(3)) assert.equal(s.rest, FOLLOW_UP_STOP_WORDS[s.why].rest);
});

test("settings: the worker's defaults where the file says nothing, and why one can have none", () => {
  const t = { type: "label", forge: "github", flow: "fix", resume: true };
  assert.deepEqual(followUpSettingsOf(t), { mode: "on", why: null, on: ["conflict", "checks"], maxTries: 3, each: { micros: null, from: null }, itemMicros: null, said: { mode: "on", maxCostUsd: null, maxItemUsd: null } });
  assert.deepEqual([followUpSettingsOf({ ...t, resume: false }).none, followUpSettingsOf({ ...t, replicas: 3 }).none, followUpSettingsOf({ ...t, flow: null, command: "/x" }).none], ["session", "replicas", "command"]);
  assert.equal(followUpSettingsOf({ ...t, type: "cron" }), null);
  assert.equal(followUpSettingsOf({ ...t, forge: "gitlab" }).why, "forge-not-measured");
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
  assert.match(text, /^Edit project web\n[^]*\nFollow-ups are on again for github:acme\/api: the project opted out of them\n1 automation sends them: row 1 \(3 tries a pull request, up to \$2\.00 each\)/);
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
});

test("where no automation sends them, or the triggers file does not load, an opt-out that ends says that; the fleet chat, a kept page and a tool are refused it either way", async () => {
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

// ---- a press in the browser --------------------------------------------------------------------------------------------------

const AT_ONCE_URL = "/api/act/trigger-follow-up";
const atOnceBar = (over = {}) => String(previewBarHtml({ title: "Put follow-ups in shadow", lines: ["x"], confirmLabel: "Put follow-ups in shadow", expiresAt: NOW + 300_000, now: NOW, ...over }));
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
  // Turn on is no such press, so even an answer that called it one waits for the person.
  const on = await pressFollow("on", { entry: followEntry({}, { mode: "shadow" }) });
  assert.equal(slotOf(on.w).hidden, false, "its preview opens as it is pressed");
  await on.answer({ atOnce: true });
  assert.deepEqual(confirmsOf(on.w), []);
});

test("a press that applies at once opens and scrolls nothing on its way, and the page read again shows its banner, with the focus on it", async () => {
  const { w, form, answer } = await pressFollow("shadow");
  assert.deepEqual([slotOf(w).hidden, w.document.scrolls], [true, []]);
  await answer({ atOnce: true });
  // The same press again while it is applied is no second change.
  w.submit(form);
  await w.fetch.open(`${AT_ONCE_URL}/confirm`).answer(200, { ok: true });
  w.submit(form);
  assert.deepEqual([slotOf(w).hidden, w.document.scrolls, w.location.reloads, confirmsOf(w).length, w.fetch.calls.filter((c) => c.url.endsWith("/preview")).length], [true, [], 1, 1, 1]);
  assert.deepEqual([w.history.state, w.history.scrollRestoration], [{ atOnce: true }, "manual"], "told to the page that comes, with nothing in its address");
  const done = { summary: "Put trigger 1's follow-ups in shadow", by: "ops", auditSeq: 7, undo: "turn them on again", inverse: { action: "trigger-follow-up", body: { index: 0, mode: "on" } } };
  const page = String(await followPage({ flash: done }));
  const next = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/triggers/0", state: { ...w.history.state, runTimeline: 3 } });
  const banner = next.document.querySelector("[data-done]");
  const title = banner.querySelector(".banner__t");
  assert.equal(next.document.activeElement, title);
  assert.ok(banner.querySelector('form[data-action="trigger-follow-up"]'), "the Undo stands in the same banner");
  assert.equal(next.document.scrolls.at(-1).el, title);
  assert.deepEqual(next.history.state, { runTimeline: 3 }, "once, and what else the entry holds stays");
  next.document.activeElement = next.document.body;
  next.windowEvent("load");
  assert.equal(next.document.activeElement, title, "and again once the page is whole, past an address's fragment");
  // The browser restores the old scroll right after `load` where it may by then, so it may only as the page is left.
  next.history.scrollRestoration = "manual";
  next.windowEvent("load");
  assert.equal(next.history.scrollRestoration, "manual");
  next.windowEvent("pagehide");
  assert.equal(next.history.scrollRestoration, "auto");
  // Left by another such press, whose page lands too, the browser is not told to restore.
  const twice = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/triggers/0", state: { atOnce: true } });
  twice.submit(twice.document.querySelectorAll('form[data-action="trigger-follow-up"]').find((f) => f.querySelector('input[type=hidden][name="mode"][value="off"]')));
  await twice.fetch.open(`${AT_ONCE_URL}/preview`).answer(200, { ticket: "tk-3", html: atOnceBar(), atOnce: true });
  await twice.fetch.open(`${AT_ONCE_URL}/confirm`).answer(200, { ok: true });
  twice.windowEvent("pagehide");
  assert.deepEqual([twice.history.state, twice.history.scrollRestoration], [{ atOnce: true }, "manual"]);
  // Any other write's page is read again where the reader was, as before.
  const other = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/triggers/0" });
  assert.deepEqual([other.document.activeElement, other.document.scrolls], [other.document.body, []]);
});

test("where another form holds a change not applied, such a press shows its preview, says why and waits; a Confirm goes on, and Cancel keeps what was typed", async () => {
  const typed = (w) => { w.document.getElementById("p-trigger-follow-edit").querySelector('input[name="maxItemUsd"]').value = "9.00"; };
  const { w, answer } = await pressFollow("off", { before: typed });
  assert.equal(slotOf(w).hidden, false);
  await answer({ atOnce: true });
  assert.deepEqual(confirmsOf(w), [], "nothing is confirmed for the person");
  assert.ok(slotOf(w).textContent.includes(AT_ONCE_WAITS), slotOf(w).textContent);
  assert.equal(w.document.getElementById("p-trigger-follow-edit").querySelector('input[name="maxItemUsd"]').value, "9.00");
  slotOf(w).querySelector("[data-confirm]").click();
  assert.deepEqual(confirmsOf(w), [{ ticket: "tk-1" }]);
  // A box ticked the other way and a list's other choice are changes too; a field typed back as it was is none.
  const box = await pressFollow("off", { before: (p) => { const b = p.document.getElementById("p-trigger-follow-edit").querySelector("input[type=checkbox]"); b.checked = !b.checked; } });
  assert.equal(slotOf(box.w).hidden, false);
  const same = await pressFollow("off", { before: (p) => { const f = p.document.getElementById("p-trigger-follow-edit").querySelector('input[name="maxItemUsd"]'); f.value = String(f.defaultValue); } });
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
  const w = runConsoleScript(CONSOLE_SCRIPT, String(await followPage()), { url: "/automation/triggers/0" });
  const form = w.document.getElementById("p-trigger-follow-edit").querySelector("form[data-action]");
  w.submit(form);
  const { pageDigest, ...body } = JSON.parse(w.fetch.open("/api/act/trigger-follow-up/preview").init.body);
  assert.deepEqual(body, { index: 0, form: true, mode: "on", checks: true, conflict: true, maxTries: 3, maxItemUsd: "6.00" });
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
  assert.equal(followUpCameText({ ...FOLLOW_TOTALS, stopped: { "follow-up-cap": 2, "follow-up-repeat": 1 } }), "3: 2 after its last try, 1 after the same checks failed again");
  assert.equal(followUpShadowText({ ...FOLLOW_TOTALS, partial: true }), "In shadow it would have sent none in the last 7 days, in what could be read");
  assert.equal(followUpCostText({ each: { micros: 1_000_000, from: "own" }, maxTries: 1, itemMicros: null }), "Each holds 1 job slot and up to $1.00 before its first token, in each dollar window that applies: at most $1.00 for 1 try a pull request.");
});

// ---- a project's board in short -------------------------------------------------------------------------------------------------

test("a project's Overview draws the five lanes and Done, an empty one at 0, its own tasks alone; no title reaches a viewer, and lanes not read show no number", async () => {
  const board = shortBoardOf(await tasksSnapshot(), "api");
  assert.deepEqual(Object.keys(board.lanes), ["line", "work", "you", "review", "merge", "done"]);
  assert.deepEqual([board.lanes.merge.total, board.lanes.done.total > 0, board.flight], [0, true, 5], "Done is not in flight");
  for (const lane of Object.values(board.lanes)) for (const card of lane.cards) assert.equal(card.project, "api");
  const operator = panel(await overviewPage(), "p-project-board");
  for (const lane of ["In line", "Working", "Needs you", "In review", "Ready to merge", "Done"]) assert.ok(operator.includes(`>${lane}</a>`), lane);
  assert.match(textOf(operator), /Ready to merge 0/);
  assert.match(operator, /Retry exports on HTTP 429/);
  const viewer = panel(await overviewPage({ role: "viewer" }), "p-project-board");
  assert.doesNotMatch(viewer, /Retry exports/);
  assert.match(textOf(viewer), /api#163/);
  const unread = panel(await overviewPage({ over: { work: { read: "unreadable", lanes: null, items: [] } } }), "p-project-board");
  assert.match(textOf(unread), /The tasks could not be read/);
  assert.doesNotMatch(unread, /class="mini/);
});
