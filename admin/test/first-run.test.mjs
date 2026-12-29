import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { FIRST_RUN_CAP_USD, FIRST_RUN_CHOICES, FIRST_RUN_WORDS, firstRunMoves, firstRunPick, firstRunSteps, firstRunWay, isFirstRun, needsWaiting } from "../src/console/panels/first-run.mjs";
import { OLD_PAGE_ANCHORS } from "../src/console/addresses.mjs";
import { PAGES, loadPageData, pagePanels, panelIds } from "../src/console/pages.mjs";
import { createStarterActions } from "../src/starter-apply.mjs";
import { faultSnapshot } from "./helpers/fault-goldens.mjs";
import { NOW, draw, viewOf } from "./helpers/overview-snapshot.mjs";
import { firstRunChosen, firstRunConnected, firstRunUnplaced } from "./helpers/panel-goldens.mjs";
import { runConsoleScript, trapGlobalFetch } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** Home's first run (issue #1365): what its one form asks, taken from the page through the real script to the real starter planner. */

const PERSON = { surface: "console", role: "operator", name: "ops" };

/** The steps and what pi may do on its own, as they stand on the page. */
const firstRunPanel = (view) => `${firstRunWay(view)}${firstRunPick(view)}`;

/** The body the page posts with these boxes ticked. */
const asked = (picks, fields = {}) => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, `<html><body data-page="overview"><div id="confirm-slot" hidden></div>${draw(firstRunPanel, firstRunConnected())}</body></html>`, { url: "/" });
  const form = w.document.querySelector('form[data-action="starter-apply"]');
  for (const box of form.querySelectorAll('input[type="checkbox"]')) box.checked = picks.includes(box.getAttribute("name").slice("starter:".length));
  for (const [name, value] of Object.entries(fields)) form.querySelector(`[name="${name}"]`).value = value;
  w.submit(form);
  const request = w.fetch.open("/api/act/starter-apply/preview");
  const body = request.body;
  await request.answer(400, { refusal: "The test ends here." });
  return body;
});

function deployment() {
  const dir = join(tempDir("pd-1365-first-"), "deployment");
  mkdirSync(dir);
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), scopedLimitsPath: join(dir, "scoped-limits.json") };
  writeFileSync(paths.triggersPath, JSON.stringify({ modelRoles: { default: { strong: { model: "anthropic/claude-sonnet-5-5" }, cheap: { model: "anthropic/claude-haiku-5-5" } } }, triggers: [] }));
  const actions = createStarterActions({ paths, now: () => NOW, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [`pi-dispatch-job@sha256:${"a".repeat(64)}`] }] }), workerName: "mini1" });
  return { paths, actions, read: (key) => JSON.parse(readFileSync(paths[key], "utf8")) };
}

test("every choice at once is one preview of three starters, with only the part each names, nothing always on and one day cap", async () => {
  const body = await asked(FIRST_RUN_CHOICES.map((c) => c.starter), { repo: "acme/web" });
  assert.deepEqual(body, { starters: FIRST_RUN_CHOICES.map((c) => ({ name: c.starter, capUsd: FIRST_RUN_CAP_USD, leaveOut: [...c.leaveOut] })), forge: "github", repo: "acme/web" });
  const { paths, actions, read } = deployment();
  const before = readFileSync(paths.triggersPath, "utf8");
  const plan = await actions.preview("starter-apply", body, PERSON);
  assert.ok(plan.payload, plan.refusal);
  assert.equal(readFileSync(paths.triggersPath, "utf8"), before, "a preview writes nothing");
  for (const c of FIRST_RUN_CHOICES) assert.match(JSON.stringify(plan), new RegExp(`starters/${c.starter}/skills/`), `${c.starter}: its files are in the preview`);
  assert.equal((await actions.apply(plan, PERSON)).ok, true);
  const doc = read("triggersPath");
  assert.deepEqual(doc.triggers.map((t) => t.starter).sort(), FIRST_RUN_CHOICES.map((c) => c.starter).sort(), "one automation each");
  assert.ok(doc.triggers.every((t) => t.on.type !== "cron"), "nothing on a schedule");
  assert.equal(doc.residents, undefined, "nothing always on");
  assert.equal(read("projectsFile").projects.length, 1, "one project");
  const limits = Object.values(read("scopedLimitsPath")).find(Array.isArray);
  assert.equal(limits.length, 1);
  assert.ok(Number(limits[0].dayUsd) <= Number(FIRST_RUN_CAP_USD), "never above the cap the page names");
});

test("one choice sends that one alone, on another forge too, and none sends no starter, which the preview refuses", async () => {
  const body = await asked(["support"], { repo: "acme/web", forge: "gitlab" });
  assert.deepEqual(body.starters.map((s) => s.name), ["support"]);
  assert.equal(body.forge, "gitlab");
  const none = await asked([], { repo: "acme/web" });
  assert.deepEqual(none.starters, []);
  assert.match((await deployment().actions.preview("starter-apply", none, PERSON)).refusal, /^Choose one to /);
});

test("the choice the page ticks itself is one, and what it says each may cost is said before the button", () => {
  const out = draw(firstRunPanel, firstRunConnected());
  assert.equal((out.match(/type="checkbox"[^>]* checked/g) ?? []).length, 1);
  assert.ok(out.indexOf(FIRST_RUN_WORDS.limit) > 0);
  for (const c of FIRST_RUN_CHOICES) assert.ok(out.includes(c.title), c.title);
  assert.ok(out.includes('href="/spend/models/edit">strong and cheap</a>'), "a starter is refused until a strong and a cheap model are chosen, so the way there stands beside it");
});

test("the choices are an operator's on a console that takes changes: anyone else reads the step alone", () => {
  assert.match(draw(firstRunPanel, firstRunConnected()), /data-action="starter-apply"/);
  for (const who of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) {
    const out = draw(firstRunPanel, firstRunConnected(), who);
    assert.ok(out.includes("Choose what pi may do"), JSON.stringify(who));
    assert.ok(!/<form|<input|<button/.test(out), JSON.stringify(who));
  }
});

test("the three steps move on by what stands in the deployment, never by a visit", () => {
  const at = (over) => firstRunSteps(viewOf({ ...firstRunConnected(), ...over }));
  assert.deepEqual([at({}).done, at({}).now], [[true, false, false], 1], "connected: choose is next");
  assert.deepEqual([at({ hostBudgets: [], queue: { workers: 0 } }).done, at({ hostBudgets: [], queue: { workers: 0 } }).now], [[false, false, false], 0], "no worker: connect is next");
  const steps = (snap) => [...draw(firstRunWay, snap).matchAll(/class="sp__s(?: sp__s--(\w+))?"/g)].map((m) => m[1] ?? "done");
  assert.deepEqual(steps(firstRunConnected()), ["done", "now", "to"]);
  // Nothing says where the work lives yet: the step stays open with both ways, and the choices stand open too, since a folder's or a
  // forge's automation answers it.
  assert.deepEqual([at({ hostBudgets: firstRunUnplaced().hostBudgets }).done, at({ hostBudgets: firstRunUnplaced().hostBudgets }).now], [[false, false, false], 0]);
  const open = draw(firstRunPanel, firstRunUnplaced());
  for (const said of [FIRST_RUN_WORDS.connectFolder, 'href="/setup#su-github"', "Use a folder", 'data-action="starter-apply"']) assert.ok(open.includes(said), said);
  const folder = { index: 0, type: "cron", id: "tidy", name: "Tidy" };
  assert.deepEqual(at({ hostBudgets: firstRunUnplaced().hostBudgets, triggers: { triggers: [folder] } }).done, [true, true, false], "a folder's automation is a place too");
  // Chosen, and nothing ran yet: the first task is next, and Home stays the first run's until a run is on record.
  const chosen = firstRunSteps(viewOf(firstRunChosen()));
  assert.deepEqual([chosen.done, chosen.now], [[true, true, false], 2]);
  assert.deepEqual(steps(firstRunChosen()), ["done", "done", "now"]);
  assert.equal(draw(firstRunPick, firstRunChosen()), "", "what stands is not asked again");
  assert.equal(isFirstRun(viewOf({ ...firstRunChosen(), runs: [{ jobId: "gh-1" }] })), false);
});

test("what needs a person stays on Home while the first run stands, whatever its kind; a machine that fails on a step alone is said by the step", () => {
  const waits = (over) => { const view = viewOf({ ...firstRunChosen(), ...over }); assert.equal(isFirstRun(view), true, JSON.stringify(Object.keys(over))); return needsWaiting(view); };
  const failing = (checks, fail = checks.length) => { const s = firstRunChosen(); return { doctor: { hosts: s.doctor.hosts.map((h) => ({ ...h, counts: { ...h.counts, fail }, checks: checks.map((id) => ({ id, level: "fail", label: id })) })) } }; };
  assert.equal(waits({}), false);
  assert.equal(waits({ failed: { rows: [{ jobId: "gh-1", queue: "pi-jobs", endedAt: NOW, attemptsMade: 1, failedReason: null, reason: null }], more: 0 } }), true, "a failed job");
  assert.equal(waits({ failed: { unreachable: "timeout" } }), true, "failed jobs nobody read");
  assert.equal(waits({ faults: faultSnapshot().faults }), true, "an open fault");
  assert.equal(waits({ roadmapsWaiting: { rows: [{ project: "api", at: NOW, proposal: false, requests: 2, goals: true }] } }), true, "a roadmap to decide");
  assert.equal(waits({ workflowsStopped: { rows: [{ dispatcher: "board", wf: "w1" }] } }), true, "a workflow that stopped for a person");
  assert.equal(waits({ hostBudgets: firstRunChosen().hostBudgets.map((h) => ({ ...h, egressLists: [{ word: "unreadable" }] })) }), true, "a block list nobody can read");
  assert.equal(waits(failing(["sizing.disk"])), true, "a full disk");
  assert.equal(waits(failing(["egress.proxy", "provider.key"])), false, "the steps say these");
  // The forge step says doctor's word only where an automation answers a forge's event; with a schedule alone nothing else says it.
  assert.equal(waits(failing(["github.1"])), false, "a label automation: its step says it");
  assert.equal(waits(failing(["forges.1"])), false, "and the receiver's");
  assert.equal(waits({ ...failing(["github.1"]), triggers: { triggers: [{ index: 0, type: "label", forge: "forgejo", name: "Fix" }] } }), true, "GitHub's, which the step of an automation on Forgejo does not say");
  assert.equal(waits({ ...failing(["github.1"]), triggers: { triggers: [{ index: 0, type: "cron", forge: "github", name: "Nightly" }] } }), true, "a schedule: Needs you says it");
  assert.equal(waits(failing(["egress.proxy"], 2)), true, "one more failure than its record holds");
});

test("a forge that doctor found in order is where the work lives, whatever kind it is; the sentence claims no more than is known", () => {
  const found = (level) => { const s = firstRunUnplaced(); return viewOf({ ...s, doctor: { hosts: s.doctor.hosts.map((h) => ({ ...h, checks: [...h.checks, { id: "forges.2", level, label: "GITLAB_TOKEN set" }] })) } }); };
  assert.equal(firstRunSteps(found("ok")).placed, true);
  assert.equal(firstRunSteps(found("fail")).placed, false);
  assert.equal(firstRunSteps(viewOf({ ...firstRunUnplaced(), triggers: { triggers: [{ index: 0, type: "cron", forge: "gitlab", name: "Nightly" }] } })).placed, true, "a schedule on a repository");
  assert.doesNotMatch(FIRST_RUN_WORDS.connectFolder, /no forge/i);
});

test("Azure DevOps is not on the form, which cannot name its project; the page says where it is set up, and a starter's refusal names what stands in the way", async () => {
  const out = draw(firstRunPanel, firstRunConnected());
  assert.ok(!out.includes('value="azure"') && out.includes(FIRST_RUN_WORDS.azure));
  const body = await asked(["dev-team"], { repo: "acme/web", forge: "gitlab" });
  assert.equal((await deployment().actions.preview("starter-apply", body, PERSON)).refusal, "Dev team would add nothing for these answers: review, it works on github only.");
});

test("the live hub's load, which is no one person's, keeps the Assistant on Home's first run and on Setup; a viewer's reads nothing of it", async () => {
  let asked = 0, read = 0, at = NOW;
  const inventory = { complete: true, rows: [] };
  const deps = { fleet: { snapshot: async () => firstRunConnected() }, now: () => at, deployment: { folder: "acme" }, fleetChat: { state: async () => { asked += 1; return { running: false, state: "none" }; }, conversations: async () => [] }, setup: async () => { read += 1; return { enabled: true, actions: [], providerKeys: inventory }; } };
  const panel = async (name, who) => {
    const data = await loadPageData(name, {}, deps, who);
    return (await pagePanels(name, { query: {}, session: { name: "rob", role: "operator" }, data, readOnly: false })).find((p) => p.id === (name === "setup" ? "p-wsuc-rest" : "p-wfrc-talk")).html;
  };
  const ASKED = { overview: /Or tell pi what you work on/, setup: /id="su-ask"/ };
  for (const name of ["overview", "setup"]) {
    const drawn = await panel(name, { role: "operator", person: "rob" });
    assert.match(drawn, ASKED[name], name);
    assert.equal(await panel(name, { live: true }), drawn, `${name}: a live update draws what the page held`);
  }
  [asked, read] = [0, 0];
  await panel("overview", { live: true }); assert.deepEqual([asked, read], [1, 0], "the models are kept between two live reads of Home");
  at += 5000; await panel("overview", { live: true }); assert.deepEqual([asked, read], [2, 1], "and read again after a few seconds");
  // One update whose reads fail draws what the last one did; a page opened then says what it knows, which is nothing.
  const { state } = deps.fleetChat, { setup } = deps, before = await panel("overview", { live: true });
  at += 5000; deps.setup = async () => { throw new Error("no"); };
  assert.equal(await panel("overview", { live: true }), before);
  assert.ok((await loadPageData("overview", {}, deps, { live: true })).setup, "the models it knew a moment ago");
  deps.fleetChat.state = async () => { throw new Error("no"); };
  for (const name of ["overview", "setup"]) assert.match(await panel(name, { live: true }), ASKED[name], name);
  deps.fleetChat.state = async () => ({ running: false, state: "unknown" }); // what it answers where the triggers file cannot be read
  for (const name of ["overview", "setup"]) assert.match(await panel(name, { live: true }), ASKED[name], name);
  assert.equal(await panel("overview", { role: "operator", person: "rob" }), "");
  Object.assign(deps, { setup }); deps.fleetChat.state = state; asked = 2;
  assert.equal((await loadPageData("overview", {}, deps, { role: "viewer", live: true })).fleetChat, undefined);
  assert.equal((await loadPageData("setup", {}, deps, { role: "viewer", live: true })).fleetChat?.state ?? null, null);
  assert.equal(asked, 2, "a load only viewers see asks for no state");
});
/** The lines under The rest of it on Set up, which open by their id. */
const FOLDS = new Set(["su-services", "su-first", "su-github", "su-ask"]);
test("an old link into Setup or Home's first run lands on a panel that stands there", () => {
  for (const page of ["setup", "overview"]) {
    const moved = OLD_PAGE_ANCHORS[PAGES[page].path];
    assert.ok(Object.keys(moved).length > 0, page);
    for (const [old, now] of Object.entries(moved)) {
      assert.ok(!panelIds(page).includes(old), `${page}: ${old} is gone`);
      // A list names the places by the page's state (#1721): each of them stands there in one.
      for (const at of [now].flat()) assert.ok(panelIds(page).includes(at.slice(1)) || FOLDS.has(at.slice(1)), `${page}: ${old} lands on ${at}`);
    }
  }
});
