import { loadPageData, renderPage } from "../../src/console/pages.mjs";
import { normalizeTriggerForDisplay } from "../../src/read-model.mjs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { consoleProjectFixture } from "./console-project-fixture.mjs";
import { TASKS_NOW, tasksFleet, tasksSnapshot } from "./task-goldens.mjs";
import { triggerGolden } from "./trigger-goldens.mjs";

// Issue #1309 part 3's pages: an automation's follow-ups as the WorkAutomation and WorkAutomationEdit cards draw them, in every
// mode and for every role; a project's opt-out (WorkProjectSettingsCalm); a project's board in short on its Overview (WorkProjectCalm).

/** The card's trigger: fixes what gets the label, keeps its session, $2.00 a run, $6.00 a task. */
export const FOLLOW_ENTRY = Object.freeze({ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", resume: true, maxCostUsd: "2.00", followUp: { maxItemUsd: "6.00" } } });
export const followEntry = (run = {}, followUp = undefined) => ({ on: FOLLOW_ENTRY.on, run: { ...FOLLOW_ENTRY.run, ...run, ...(followUp === undefined ? {} : { followUp }) } });
const NONE = Object.freeze({ "follow-up-cap": 0, "follow-up-repeat": 0, "follow-up-item-spend": 0, "follow-up-head-taken": 0 });
/** The card's sums: 3 sent, 2 turned green, 1 came to a person after the same checks failed again. */
export const FOLLOW_TOTALS = Object.freeze({ sent: 3, green: 2, would: { checks: 0, conflict: 0 }, wouldWeek: { checks: 0, conflict: 0 }, stopped: { ...NONE, "follow-up-repeat": 1 } });
export const SHADOW_TOTALS = Object.freeze({ sent: 0, green: 0, would: { checks: 2, conflict: 1 }, wouldWeek: { checks: 2, conflict: 1 }, stopped: NONE });
export const FOLLOW_DIGEST = "f".repeat(64);

/** One automation's page: its Overview, where its follow-ups stand, or (issue #1359) its Edit tab, where their form is (`page`). */
export const followPage = ({ entry = FOLLOW_ENTRY, totals = FOLLOW_TOTALS, role = "operator", projects = null, readOnly = false, flash = null, page = "trigger" } = {}) =>
  triggerGolden({ page, pageDigest: role === "operator" ? FOLLOW_DIGEST : null, role, projects, readOnly, flash, trigger: { ...normalizeTriggerForDisplay(entry), index: 0 }, followUpTotals: totals });

/** A project's Settings, its follow-ups on or off. */
async function settingsPage(followUps, { role = "operator", readOnly = false } = {}) {
  const projectView = { ...consoleProjectFixture(NOW), followUps };
  return String((await renderPage("project", { session: { name: role === "viewer" ? "watcher" : "ops", role }, query: { id: projectView.id }, data: { now: NOW, snapshot: { readAt: NOW }, projectView }, readOnly, theme: null, maxStreams: 4 })).html);
}

/** A project's Overview over the WorkTasksCalm card's own tasks. */
export async function overviewPage({ id = "api", role = "operator", over = {}, titles = undefined, councils = undefined } = {}) {
  const snapshot = await tasksSnapshot({ over });
  const data = await loadPageData("project-home", { id }, {
    now: () => TASKS_NOW, env: {},
    fleet: { ...tasksFleet(snapshot, titles === undefined ? {} : { titles }), ...(councils === undefined ? {} : { councils }) },
    projectView: async () => ({ ...consoleProjectFixture(TASKS_NOW), id, project: { id, name: id }, members: [{ label: `github:acme/${id}`, local: false, count: 5, last: null }], recent: [], totalRuns: 0 }),
  }, { role });
  return String((await renderPage("project-home", { session: { name: role === "viewer" ? "watcher" : "ops", role }, query: { id }, data, readOnly: false, theme: null, maxStreams: 4 })).html);
}

/** The projects of the shadow state: one that opted out, which wins over whatever the automation says. */
const SHADOW_PROJECTS = [{ id: "web", members: ["github:acme/web"] }, { id: "billing", members: ["github:acme/billing"], followUps: false }];
export const FOLLOW_DRAW = {
  "trigger-follow-up.operator": () => followPage(),
  "trigger-follow-up.viewer": () => followPage({ role: "viewer" }),
  // In shadow, with a project that opted out: what it would have sent, and Turn on, which previews its cost.
  "trigger-follow-up-shadow.operator": () => followPage({ entry: followEntry({}, { mode: "shadow", on: ["checks"], maxTries: 2, maxCostUsd: "1.00", maxItemUsd: "6.00" }), totals: SHADOW_TOTALS, projects: SHADOW_PROJECTS }),
  // Issue #1359: Change follow-ups, right under what starts it on the automation's Edit tab, on and in shadow.
  "trigger-follow-up-edit.operator": () => followPage({ page: "trigger-edit" }),
  "trigger-follow-up-shadow-edit.operator": () => followPage({ page: "trigger-edit", entry: followEntry({}, { mode: "shadow", on: ["checks"], maxTries: 2, maxCostUsd: "1.00", maxItemUsd: "6.00" }), totals: SHADOW_TOTALS, projects: SHADOW_PROJECTS }),
  "trigger-follow-up-off.operator": () => followPage({ entry: followEntry({}, { mode: "off" }), totals: { ...FOLLOW_TOTALS, sent: 0, green: 0, stopped: NONE } }),
  // No limit anywhere, and the work records unread: what each may cost has no bound, and what they did is not known.
  "trigger-follow-up-unbound.operator": () => { const { maxCostUsd, followUp, ...run } = FOLLOW_ENTRY.run; return followPage({ entry: { on: FOLLOW_ENTRY.on, run }, totals: { unread: true } }); },
  // Azure DevOps records and sends nothing, whatever the automation says.
  "trigger-follow-up-azure.viewer": () => followPage({ entry: followEntry({ kind: "azure", repository: "acme/web" }), totals: { ...SHADOW_TOTALS, partial: true }, role: "viewer" }),
  "trigger-follow-up-none.operator": () => { const { resume, followUp, ...run } = FOLLOW_ENTRY.run; return followPage({ entry: { on: FOLLOW_ENTRY.on, run: { ...run, replicas: 3 } } }); },
  // Issue #1569: one that keeps no session, before a person turned its follow-ups on.
  ...Object.fromEntries(["operator", "viewer"].map((role) => [`trigger-follow-up-fresh.${role}`, () => { const { resume, followUp, ...run } = FOLLOW_ENTRY.run; return followPage({ role, entry: { on: FOLLOW_ENTRY.on, run } }); }])),
  "project-opted-out.operator": () => settingsPage(false),
  "project-opted-out.viewer": () => settingsPage(false, { role: "viewer" }),
  "project-board.operator": () => overviewPage(),
  "project-board.viewer": () => overviewPage({ role: "viewer" }),
  "project-board-unread.operator": () => overviewPage({ over: { work: { read: "unreadable", lanes: null, items: [] } } }),
};
