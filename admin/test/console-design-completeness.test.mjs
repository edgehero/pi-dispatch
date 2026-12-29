import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { PAGES, panelIds } from "../src/console/pages.mjs";
import { SHELL_PANEL_IDS } from "../src/console/shell.mjs";
import { cardPreviewPanels, cardReadmePanels } from "./helpers/card-structure.mjs";

// Every published-source card is either a checked element ledger or has an explicit disposition. This is a scope
// check, not proof that a screen works: each ledger and its behavioral/browser tests supply that evidence. Family
// variants share a route; proposed cards do not justify adding unrelated pages to #751.
const OUTSIDE_LEDGERS = Object.freeze({
  Cover: "The design artifact's hand-written cover, not an application route.",
  ConceptMap: "A guide to the existing services, not an application route.",
  SampleStory: "The sample deployment's story, not an application route.",
  SandboxWorkbench: "#754 maintained-library standalone gateway workbench, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxTerminalRun: "#793 authorized per-terminal run context in the gateway, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxWatch: "#792 standalone read-only observer surface, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxTerminal: "#754 standalone gateway surface, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxGatewaySignIn: "#754 fresh operator reauthentication surface, checked by gateway/test/design.test.mjs and its element ledger; generic callback outside normal console panels.",
  SandboxGatewayStates: "#754 standalone gateway states, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  WorkIssues: "Planned by #1352: every open issue and the card that shows it; its ledger arrives when it is built.",
  WorkHomeCalm: "Planned by #1675, in the one layout of #1352: Home drawn calm; it takes WorkHome's ledger over when it is built.",
  WorkTasksCalm: "Planned by #1675, in the one layout of #1352: Tasks drawn calm; it takes WorkBoard's and WorkRequests's ledgers over when it is built.",
  WorkTaskCalm: "Planned by #1675, in the one layout of #1352: a task drawn calm; it takes WorkTask's ledger over when it is built.",
  WorkAutomationsCalm: "Planned by #1675, in the one layout of #1352: Automations drawn calm; it takes WorkAutomations's ledger over when it is built.",
  WorkAutomationCalm: "Planned by #1675, in the one layout of #1352: an automation's Overview drawn calm; it takes that part of WorkAutomation's ledger over when it is built.",
  WorkRunCalm: "Planned by #1675, in the one layout of #1352: a run drawn calm; it takes WorkRun's ledger over when it is built.",
  WorkProjectSettingsCalm: "Planned by #1675, in the one layout of #1352: a project's Settings drawn calm; it takes WorkProjectSettings's ledger over when it is built.",
  WorkProjectCouncilCalm: "Planned by #1675, in the one layout of #1352: a project's council drawn calm; it takes that part of WorkProjectSettings's ledger over when it is built.",
  WorkHostCalm: "Planned by #1675, in the one layout of #1352: the page of a machine drawn calm; it takes WorkHost's ledger over when it is built.",
  WorkOutcomesCalm: "Planned by #1675, in the one layout of #1352: Outcomes drawn calm; it takes WorkOutcomes's ledger over when it is built.",
  WorkGoalTasksCalm: "Planned by #1675, in the one layout of #1352: A goal as several tasks drawn calm; it takes WorkGoal's ledger over when it is built.",
  WorkResidentCalm: "Planned by #1675, in the one layout of #1352: An always-on automation drawn calm; it takes WorkResident's ledger over when it is built.",
  WorkResidentMessagesCalm: "Planned by #1675, in the one layout of #1352: an always-on automation's Messages drawn calm; it takes over that tab's part of WorkResident's ledger when it is built.",
  WorkResidentHistoryCalm: "Planned by #1675, in the one layout of #1352: an always-on automation's History drawn calm; it takes over that tab's part of WorkResident's ledger when it is built.",
  WorkQuestionsCalm: "Planned by #1675, in the one layout of #1352: several questions at once drawn calm; it takes WorkQuestions's ledger over when it is built.",
  WorkFaultCalm: "Planned by #1675, in the one layout of #1352: the request for one fault drawn calm; it takes WorkFault's ledger over when it is built.",
  WorkApproveChangeCalm: "Planned by #1675, in the one layout of #1352: a change to a protected file drawn calm; it takes WorkApproveChange's ledger over when it is built.",
  WorkAfterMergeCalm: "Planned by #1675, in the one layout of #1352: main after a merge drawn calm; it takes WorkAfterMerge's ledger over when it is built.",
  WorkAutomationNewCalm: "Planned by #1675, in the one layout of #1352: New automation drawn calm; it takes over that part of WorkAutomationEdit's ledger when it is built.",
  WorkSkillsCalm: "Planned by #1675, in the one layout of #1352: a project's Skills drawn calm; it takes WorkSkills's ledger over when it is built.",
  WorkTimelineCalm: "Planned by #1675, in the one layout of #1352: the Timeline of all projects drawn calm; it takes WorkTimeline's ledger over when it is built.",
  WorkListsCalm: "Planned by #1675, in the one layout of #1352: Lists drawn calm; it takes WorkLists's ledger over when it is built.",
  WorkRoadmapItemCalm: "Planned by #1675, in the one layout of #1352: one item of a roadmap drawn calm; it takes WorkRoadmapItem's ledger over when it is built.",
  WorkRoadmapRunCalm: "Planned by #1675, in the one layout of #1352: an update of a roadmap drawn calm; it takes WorkRoadmapRun's ledger over when it is built.",
  WorkViewsCalm: "Planned by #1675, in the one layout of #1352: a project's own view drawn calm; it takes WorkViews's ledger over when it is built.",
  WorkSpendCapacityCalm: "Planned by #1675, in the one layout of #1352: Capacity drawn calm; it takes WorkSpendCapacity's ledger over when it is built.",
  WorkSetupCalm: "Planned by #1675, in the one layout of #1352: Set up drawn calm; it takes WorkSetup's ledger over when it is built.",
  WorkFirstRunCalm: "Planned by #1675, in the one layout of #1352: the first Home drawn calm; it takes WorkFirstRun's ledger over when it is built.",
  WorkRunTimelineCalm: "Planned by #1675, in the one layout of #1352: Home's timeline drawn calm; it takes WorkRunTimeline's ledger over when it is built.",
  WorkDiskCalm: "Planned by #1675, in the one layout of #1352: a machine's disk drawn calm; it takes WorkDisk's ledger over when it is built.",
  WorkKeptPagesCalm: "Planned by #1675, in the one layout of #1352: Kept pages drawn calm; it takes WorkKeptPages's ledger over when it is built.",
  WorkKeptPageCalm: "Planned by #1675, in the one layout of #1352: one kept page drawn calm; it takes WorkKeptPage's ledger over when it is built.",
  WorkSecretsCalm: "Planned by #1675, in the one layout of #1352: Secrets drawn calm; it takes over the section Secrets in the ledger of WorkSecurity when it is built.",
  WorkAccessCalm: "Planned by #1675, in the one layout of #1352: Access drawn calm; it takes over the section Access in the ledger of WorkSecurity when it is built.",
  WorkUpdatesCalm: "Planned by #1675, in the one layout of #1352: Updates drawn calm; it takes over the section Updates in the ledger of WorkSecurity when it is built.",
  WorkAuditLogCalm: "Planned by #1675, in the one layout of #1352: the audit log drawn calm; it takes WorkAuditLog's ledger over when it is built.",
  WorkDefaultsCalm: "Planned by #1675, in the one layout of #1352: the defaults for every job drawn calm; it takes WorkSettingsEdit's ledger over when it is built.",
  WorkGoalDone: "Planned by #1723: the page of a goal whose work is done; its ledger arrives when it is built, beside WorkGoalPage's.",
  WorkPlanUse: "Planned by #1746: how full each plan is, one part that Subscriptions, Connections, Models and Spend draw; its ledger arrives when it is built.",
  WorkTodoCalm: "Planned by #1745: a To do on its task, and the ways to disagree with it; the To do of today keeps its ledger on WorkNeedsYou.",
  WorkTodo: "Planned by #1743: the steps of a To do, each with its place and its command or its page; a To do of today keeps its ledger on WorkNeedsYou.",
  WorkViewerCalm: "Planned by #1734: what someone who may look and not change anything sees; the ledgers of the pages keep a viewer's parts until it is built.",
  WorkConfirmCalm: "Planned by #1675, in the one layout of #1352: the preview before a change drawn calm; it takes WorkConfirm's ledger over when it is built.",
  WorkSystemCalm: "Planned by #1675, in the one layout of #1352: System drawn calm; it takes WorkSystem's ledger over when it is built.",
  WorkSettingsCalm: "Planned by #1675, in the one layout of #1352: Settings drawn calm; it takes WorkSettings's ledger over when it is built.",
  WorkFleetCalm: "Planned by #1675, in the one layout of #1352: Fleet drawn calm; it takes WorkFleet's ledger over when it is built.",
  WorkRunsCalm: "Planned by #1675, in the one layout of #1352: Runs drawn calm; it takes WorkRuns's ledger over when it is built.",
  WorkRunLiveCalm: "Planned by #1675, in the one layout of #1352: A run at work drawn calm; it takes WorkRunLive's ledger over when it is built.",
  WorkAutomationHistoryCalm: "Planned by #1675, in the one layout of #1352: An automation's History drawn calm; it takes WorkAutomationHistory's ledger over when it is built.",
  WorkKnowledgeCalm: "Planned by #1675, in the one layout of #1352: What a project knows drawn calm; it takes WorkKnowledge's ledger over when it is built.",
  WorkZeroTouchCalm: "Planned by #1675, in the one layout of #1352: Zero touch drawn calm; it takes WorkZeroTouch's ledger over when it is built.",
  WorkNetworkCalm: "Planned by #1675, in the one layout of #1352: Network drawn calm; it takes WorkNetwork's ledger over when it is built.",
  WorkWatchCalm: "Planned by #1675, in the one layout of #1352: Watch drawn calm; it takes WorkWatchLearn's ledger over when it is built.",
  WorkJobsCalm: "Planned by #1675, in the one layout of #1352: Fleet, Jobs drawn calm; it takes WorkJobs's ledger over when it is built.",
  WorkLocksCalm: "Planned by #1675, in the one layout of #1352: Fleet, Locks drawn calm; it takes WorkLocks's ledger over when it is built.",
  WorkVenuesCalm: "Planned by #1675, in the one layout of #1352: Fleet, Venues drawn calm; it takes WorkVenues's ledger over when it is built.",
  WorkSandboxesCalm: "Planned by #1675, in the one layout of #1352: Runs, Sandboxes drawn calm; it takes WorkSandboxes's ledger over when it is built.",
  WorkConnectionsCalm: "Planned by #1675, in the one layout of #1352: Settings, Connections drawn calm; it takes WorkConnectionsEdit's ledger over when it is built.",
  WorkAssistantCalm: "Planned by #1675, in the one layout of #1352: Ask pi drawn calm; it takes WorkAssistantPage's ledger over when it is built.",
  WorkHostAddCalm: "Planned by #1675, in the one layout of #1352: Add a machine drawn calm; it takes WorkHostAdd's ledger over when it is built.",
  WorkUpgradeCalm: "Planned by #1675, in the one layout of #1352: Upgrade drawn calm; it takes WorkUpgrade's ledger over when it is built.",
  WorkHostSettingsCalm: "Planned by #1675, in the one layout of #1352: A machine's Settings drawn calm; it takes WorkHostSettings's ledger over when it is built.",
  WorkSpendCalm: "Planned by #1675, in the one layout of #1352: Spend drawn calm; it takes WorkSpend's ledger over when it is built.",
  WorkSpendBreakdownCalm: "Planned by #1675, in the one layout of #1352: Spend, Breakdown drawn calm; it takes WorkSpendBreakdown's ledger over when it is built.",
  WorkSpendSplitCalm: "Planned by #1675, in the one layout of #1352: Spend, Budget split drawn calm; it takes WorkSpendSplit's ledger over when it is built.",
  WorkEventCheckCalm: "Planned by #1675, in the one layout of #1352: Automations, Check an event drawn calm; it takes WorkEventCheck's ledger over when it is built.",
  WorkFlowsMapCalm: "Planned by #1675, in the one layout of #1352: Automations, Map drawn calm; it takes WorkFlowsMap's ledger over when it is built.",
  WorkResidentEditCalm: "Planned by #1675, in the one layout of #1352: An always-on automation's Edit drawn calm; it takes WorkResidentEdit's ledger over when it is built.",
  WorkCouncilCalm: "Planned by #1675, in the one layout of #1352: A council's run drawn calm; it takes WorkCouncil's ledger over when it is built.",
  WorkHostRetireCalm: "Planned by #1675, in the one layout of #1352: Rename or retire a machine drawn calm; it takes WorkHostRetire's ledger over when it is built.",
  WorkLoginsCalm: "Planned by #1675, in the one layout of #1352: Subscriptions drawn calm; it takes WorkLogins's ledger over when it is built.",
  WorkMcpSignInCalm: "Planned by #1675, in the one layout of #1352: MCP servers drawn calm; it takes WorkMcpSignIn's ledger over when it is built.",
  WorkProgressCalm: "Planned by #1675, in the one layout of #1352: A project's Progress drawn calm; it takes WorkProgress's ledger over when it is built.",
  WorkModelsEditCalm: "Planned by #1675, in the one layout of #1352: Change models drawn calm; it takes WorkModelsEdit's ledger over when it is built.",
  WorkCredentialsCalm: "Planned by #1675, in the one layout of #1352: What jobs hold drawn calm; it takes WorkCredentials's ledger over when it is built.",
  WorkMergingCalm: "Planned by #1675, in the one layout of #1352: An automation's Merging drawn calm; it takes WorkMerging's ledger over when it is built.",
  WorkNewTaskCalm: "Planned by #1675, in the one layout of #1352: New task drawn calm; it takes WorkNewTask's ledger over when it is built.",
  WorkAutomationEditCalm: "Planned by #1675, in the one layout of #1352: an automation's Edit tab drawn calm; it takes that part of WorkAutomationEdit's ledger over when it is built.",
  WorkQuietHours: "Planned by #1693, in the one layout of #1352: quiet hours for one automation or a project, and a pause until a time.",
  WorkModelsCalm: "Proposed by #1675, in the one layout of #1352: a panel for each pool, from before a pool had a name. WorkPools (#1683) is what Models became.",
  WorkProjectsCalm: "Planned by #1675, in the one layout of #1352: Projects drawn calm; it takes WorkProjects's ledger over when it is built.",
  WorkProjectCalm: "Planned by #1675, in the one layout of #1352: a project's Overview drawn calm; it takes WorkProject's ledger over when it is built.",
});

function assertDispositionOwner(card, disposition, preview) {
  if (!/aria-label="Design status: (?:Planned|Proposed|Needs a decision)"/.test(preview)) return;
  const note = preview.match(/<span class="ds-status__n">([^<]*)<\/span>/)?.[1];
  const owner = note?.match(/#\d+/)?.[0];
  assert.ok(owner, `${card}: a future screen must keep its published owning issue`);
  assert.equal(disposition.match(/#\d+/)?.[0], owner, `${card}: disposition must name its published owning issue first`);
}

const COMPONENTS = new URL("../../design/system/components/", import.meta.url);
const dirs = (root) => readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
const LEDGERS = new URL("./fixtures/console-ledger/", import.meta.url);
/** Every page and every panel of the console as it was last recorded. */
const PAGE_GOLDENS = new URL("./fixtures/console/", import.meta.url);
const CARDS = Object.freeze({
  WorkModels: { page: "models-all", path: "/spend/models/all" },
  WorkModelsEdit: { page: "models-edit", path: "/spend/models/edit" },
  WorkSandboxes: { page: "sandboxes", path: "/runs/sandboxes", auth: "operator" },
  WorkZeroTouch: { page: "zero-touch", path: "/runs/zero-touch" },
  WorkOutcomes: { page: "outcomes", path: "/runs/outcomes" },
  WorkRuns: { page: "runs", path: "/runs", live: true },
  WorkKeptPages: { page: "kept-pages", path: "/runs/kept-pages" },
  WorkKeptPage: { page: "artifact", path: "/runs/kept" },
  WorkProjectSettings: { page: "project", path: "/projects/:id/settings" },
});

test("every published design card has a checked ledger or an explicit issue/family/guide disposition", () => {
  const cards = dirs(COMPONENTS).sort();
  const ledgerCards = readdirSync(LEDGERS).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));
  for (const card of Object.keys(OUTSIDE_LEDGERS)) {
    assert.match(OUTSIDE_LEDGERS[card], /#\d+|artifact|guide|storyboard|deployment.s story/, `${card}: its owning issue or guide purpose is explicit`);
    assert.ok(!ledgerCards.includes(card), `${card}: remove the exclusion when its ledger arrives`);
    // The ribbon's first issue owns the future screen; older worker prerequisites can follow it. A new owning
    // issue must update this disposition even when the directory inventory itself has not changed.
    const preview = readFileSync(new URL(`${card}/preview.html`, COMPONENTS), "utf8");
    assertDispositionOwner(card, OUTSIDE_LEDGERS[card], preview);
  }
  assert.deepEqual([...ledgerCards, ...Object.keys(OUTSIDE_LEDGERS)].sort(), cards,
    "a new or removed card needs its own ledger or an explicitly reviewed disposition; no published card is forgotten");
});

test("the design holds one layout: no card draws the old bar, and no old card is kept beside it (#1352, #1366)", () => {
  assert.ok(!existsSync(new URL("../../design/legacy/", import.meta.url)), "the old layout's cards are gone");
  for (const card of dirs(COMPONENTS)) {
    const preview = readFileSync(new URL(`${card}/preview.html`, COMPONENTS), "utf8");
    assert.doesNotMatch(preview, /class="(?:pillnav|topbar)"/, `${card}: draws the old pill bar; #1352 decided one layout`);
  }
});

/** The recorded pages that stand outside the one shell: nobody is signed in there, or there is no page to draw it around. */
const OUTSIDE_SHELL = /^(?:panels\/)?(?:login|error)[\w-]*\.anonymous\.html$/;
/** What the old layout drew, and no page may draw again: its bar, its end, its More menu and its title bar. */
const OLD_LAYOUT = /class="(?:[^"]* )?(?:pillnav|pillnav__more|who|top--ro|titlebar|titlebar__\w+|topbar|legacy|sectabs|su-seg)(?: [^"]*)?"|<details class="more"/;
/** Its top bar and the mark on it, which the pages outside the shell still have as their own head. */
const OLD_HEAD = /<header class="top[" ]|class="(?:[^"]* )?brandpill(?: [^"]*)?"/;

test("every recorded page of the console stands in the one shell, draws nothing of the old layout, and holds only panels a page has today (#1366)", () => {
  // Beside each page's own: the shell's, an error's, the signed-out pages', and a project's own views, numbered as it orders them.
  const known = new Set([...Object.keys(PAGES).flatMap((name) => panelIds(name)), ...SHELL_PANEL_IDS, "p-error", "p-error-421", "p-signin", "p-link"]);
  const recorded = readdirSync(PAGE_GOLDENS, { recursive: true }).map(String).filter((name) => name.endsWith(".html"));
  assert.ok(recorded.length > 1000, `${recorded.length} recorded pages`);
  const outside = [];
  for (const name of recorded) {
    const text = readFileSync(new URL(name, PAGE_GOLDENS), "utf8");
    assert.doesNotMatch(text, OLD_LAYOUT, `${name}: draws the old layout`);
    if (!OUTSIDE_SHELL.test(name)) assert.doesNotMatch(text, OLD_HEAD, `${name}: draws the old top bar`);
    for (const [, id] of text.matchAll(/<section id="(p-[\w-]+)" data-panel/g)) assert.ok(known.has(id) || /^p-pv-[1-9]\d*$/.test(id), `${name}: ${id} is no panel of any page today`);
    if (/<!doctype html>/i.test(text) && !text.includes('<div class="wf')) outside.push(name);
  }
  assert.deepEqual(outside.filter((name) => !OUTSIDE_SHELL.test(name)), [], "a page drawn outside the shell");
  assert.ok(outside.length > 0, "the signed-out pages were seen, so the search for the shell finds what lacks it");
});

test("a future-card owner cannot drift to a prerequisite or disappear while the card inventory stays the same", () => {
  // Every screen is built, so the list of open issues is the one card left to try it on, its disposition here as if it needed another first.
  for (const [card, prerequisite] of [["WorkIssues", "#1366"]]) {
    const disposition = `${OUTSIDE_LEDGERS[card]} It needs ${prerequisite} first.`;
    const preview = readFileSync(new URL(`${card}/preview.html`, COMPONENTS), "utf8");
    assertDispositionOwner(card, disposition, preview);
    for (const note of [`${prerequisite}, replacing the screen's issue`, "No owning issue yet."]) {
      const changed = preview.replace(/(<span class="ds-status__n">)[^<]*/, `$1${note}`);
      assert.notEqual(changed, preview, `${card}: the published ribbon actually changed`);
      assert.throws(() => assertDispositionOwner(card, disposition, changed), { code: "ERR_ASSERTION" });
    }
  }
});

test("the cards that are one page each map to real routes and every README/preview panel maps to its page", () => {
  for (const [card, spec] of Object.entries(CARDS)) {
    assert.equal(PAGES[spec.page]?.path, spec.path, card);
    assert.equal(PAGES[spec.page]?.auth, spec.auth ?? "viewer", card);
    assert.equal(PAGES[spec.page]?.live, spec.live ?? spec.page === "sandboxes", `${card}: drawn on demand, but for these`);
    const ledger = JSON.parse(readFileSync(new URL(`${card}.json`, LEDGERS), "utf8"));
    const readmePanels = cardReadmePanels(card);
    assert.ok(readmePanels.length, `${card}: the source card names its panels`);
    assert.deepEqual(cardPreviewPanels(card), readmePanels, `${card}: source preview and README describe the same complete screen`);
    const mapped = ledger.elements.filter((element) => element.kind === "panel").map((element) => element.as ?? element.el);
    // The logins' and the plan credit's panels are the WorkLogins and WorkPlanCredit cards', on Models, a project's Settings and Connections, whatever its
    // own card names (issues #1605 and #1606).
    assert.deepEqual([...new Set(mapped)].sort(), [...panelIds(spec.page)].filter((id) => !["p-nav-parked", "p-nav-projects", "p-nav-health", "p-headline", ...(card === "ConnectionsScreen" ? ["p-wlg-who", "p-wlg-next", "p-wpc-each", "p-wpc-cant"] : []), ...(card === "WorkModels" ? ["p-wlg-pool"] : []), ...(card === "WorkProjectSettings" ? ["p-wlg-set"] : [])].includes(id)).sort(),
      `${card}: every card panel reaches the implementation and every implementation panel is accounted for`);
  }
});
