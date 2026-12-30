import assert from "node:assert/strict";
import { test } from "node:test";
import { isFirstRun, needsWaiting } from "../src/console/panels/first-run.mjs";
import { OLD_PAGE_ANCHORS } from "../src/console/addresses.mjs";
import { PAGES, loadPageData, pagePanels, panelIds } from "../src/console/pages.mjs";
import { faultSnapshot } from "./helpers/fault-goldens.mjs";
import { NOW, viewOf } from "./helpers/overview-snapshot.mjs";
import { firstRunChosen, firstRunConnected } from "./helpers/panel-goldens.mjs";

/** What ends Home's first run and what stays on it (issue #1365; its line since issue #1762 is `setup-talk-pages.test.mjs`'s). */

test("a run on record ends the first run, and nothing else does", () => {
  assert.equal(isFirstRun(viewOf(firstRunChosen())), true);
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

test("the live hub's load, which is no one person's, keeps the Assistant on Setup; a viewer's reads nothing of it", async () => {
  let asked = 0;
  const deps = { fleet: { snapshot: async () => firstRunConnected() }, now: () => NOW, deployment: { folder: "acme" }, fleetChat: { state: async () => { asked += 1; return { running: false, state: "none" }; } }, setup: () => ({ enabled: false, actions: [], progress: [] }) };
  const panel = async (who) => {
    const data = await loadPageData("setup", {}, deps, who);
    return (await pagePanels("setup", { query: {}, session: { name: "rob", role: "operator" }, data, readOnly: false })).find((p) => p.id === "p-wsuc-rest").html;
  };
  const drawn = await panel({ role: "operator", person: "rob" });
  assert.match(drawn, /id="su-ask"/);
  assert.equal(await panel({ live: true }), drawn, "a live update draws what the page held");
  // One update whose read fails, or does not know, draws what the last one did.
  const { state } = deps.fleetChat;
  deps.fleetChat.state = async () => { throw new Error("no"); };
  assert.match(await panel({ live: true }), /id="su-ask"/);
  deps.fleetChat.state = async () => ({ running: false, state: "unknown" }); // what it answers where the triggers file cannot be read
  assert.match(await panel({ live: true }), /id="su-ask"/);
  deps.fleetChat.state = state; asked = 0;
  assert.equal((await loadPageData("setup", {}, deps, { role: "viewer", live: true })).fleetChat?.state ?? null, null);
  assert.equal(asked, 0, "a load only viewers see asks for no state");
});

/** The lines under The rest of it on Set up, which open by their id. */
const FOLDS = new Set(["su-services", "su-first", "su-github", "su-ask", "su-viewer"]);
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
