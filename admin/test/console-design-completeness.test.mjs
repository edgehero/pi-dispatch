import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { PAGES, panelIds } from "../src/console/pages.mjs";
import { cardPreviewPanels, cardReadmePanels } from "./helpers/card-structure.mjs";

// Every published-source card is either a checked element ledger or has an explicit disposition. This is a scope
// check, not proof that a screen works: each ledger and its behavioral/browser tests supply that evidence. Family
// variants share a route; proposed cards do not justify adding unrelated pages to #751.
const OUTSIDE_LEDGERS = Object.freeze({
  Cover: "The design artifact's hand-written cover, not an application route.",
  ConceptMap: "A guide to the existing services, not an application route.",
  Glossary: "A vocabulary guide, not an application route.",
  SampleStory: "The sample deployment's story, not an application route.",
  JourneyAnswer: "A storyboard joining existing screens, not an application route.",
  JourneyFailure: "A storyboard joining existing screens, not an application route.",
  JourneySetup: "A storyboard; browser setup remains proposed in SetupScreen under #774.",
  FleetPhone: "The built FleetScreen route at phone width (#748), covered by its family ledger and browser sweep.",
  FleetViewer: "The built FleetScreen route as a viewer (#748), covered by its family ledger and role tests.",
  RunLivePhone: "The built RunLive route at phone width (#747), covered by its family ledger and browser sweep.",
  ApprovalRequest: "Built separately by #649; approval request state belongs to the run and parked pages.",
  ForkRun: "Built separately by #648; managed forks belong to the run page.",
  SandboxWorkbench: "#754 maintained-library standalone gateway workbench, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxTerminalRun: "#793 authorized per-terminal run context in the gateway, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxWatch: "#792 standalone read-only observer surface, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxTerminal: "#754 standalone gateway surface, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxGatewaySignIn: "#754 fresh operator reauthentication surface, checked by gateway/test/design.test.mjs and its element ledger; generic callback outside normal console panels.",
  SandboxGatewayStates: "#754 standalone gateway states, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  DispatchersScreen: "Proposed by #776; grew from #735, outside #751.",
  DispatcherScreen: "Proposed by #776; grew from #735, outside #751.",
  ResidentPageFlow: "#1164 and #1166: a guide to how a resident's page reaches every console and an answer reaches its /inbox, not an application route.",
  ConsoleMap: "Built by #1259: the console's map of sections and moved addresses, checked by console-addresses.test.mjs; not an application route.",
  ConsoleNav: "Built by #1259: the bar and each section's tabs, checked by console-shell.test.mjs and the screens' ledgers; not an application route.",
  RoadmapUpdate: "Proposed by #1254: a roadmap update's run page; its ledger arrives when it is built.",
  RoadmapContract: "Proposed by #1254: the roadmap flow's contract; its ledger arrives when it is built.",
  ParkedRequests: "Planned by #1239: the Parked page with priorities, recommendations and a council before a person; its ledger arrives when it is built.",
  RequestAnatomy: "Planned by #1239: one request with every part open and numbered; its ledger arrives when it is built.",
  RequestElsewhere: "Planned by #1239: a request on its run page, on Overview and in the fleet chat; its ledger arrives when it is built.",
  ParkedRequestsPhone: "Planned by #1239: the Parked page's requests at phone width; its ledger arrives when it is built.",
  CouncilRun: "Planned by #1240: a council's run page with its context, votes and count; its ledger arrives when it is built.",
  ProjectCouncil: "Planned by #1242: a project's council, its mandate and decision notes, and switching it to decide; its ledger arrives when it is built.",
  RequestTool: "Built by #1238: the contract of request_approval and await_human_input, checked by image/runner/test/request-fields.test.mjs and worker/test/request-contract.test.mjs; not a console route.",
  RequestStates: "Planned by #1239: every state a request can be in; its ledger arrives when it is built.",
  WorkMap: "Planned by #1356, part of #1352: the redesign on one page; its ledger arrives when it is built.",
  WorkSkills: "Planned by #1355: a project's skills and the steps each declares; its ledger arrives when it is built.",
  WorkShell: "Planned by #1356, part of #1352: the one shell and the parts every page is built from; its ledger arrives when it is built.",
  WorkNeedsYou: "Planned by #1356, part of #1352: the Needs you item Home, the board and the shell draw, its kinds, states and rules; its ledger arrives when it is built.",
  WorkRunLive: "Planned by #1360, part of #1352: an attempt while it runs, and its other states; its ledger arrives when it is built.",
  WorkHost: "Planned by #1361, part of #1352: one machine in full; its ledger arrives when it is built.",
  WorkAutomationEdit: "Planned by #1359, part of #1352: a new automation from a sentence; its ledger arrives when it is built.",
  WorkRoadmap: "Planned by #1363, part of #1352: a project's roadmap; its ledger arrives when it is built.",
  WorkSignIn: "Planned by #1362, part of #1352: sign in, access and error pages; its ledger arrives when it is built.",
  WorkSecurity: "Planned by #1362, part of #1352: secrets, access, updates and the audit log; its ledger arrives when it is built.",
  WorkZeroTouch: "Planned by #1314: zero touch in the one layout; its ledger arrives when it is built.",
  WorkLocks: "Built on today's pages by #1394 (Fleet's Locks tab, /fleet/locks, its panels the card's p-wlk ids; the lock on a waiting run; One at a time with on a trigger's page); the one-layout card and its ledger arrive with the shell (#1356).",
  WorkMerging: "Planned by #1315: merge grants by risk class in the one layout; its ledger arrives when it is built.",
  WorkKnowledge: "Planned by #1317: project knowledge in the one layout; its ledger arrives when it is built.",
  WorkViews: "Planned by #1328: a project's own views in the one layout; its ledger arrives when it is built.",
  WorkIntegrations: "Planned by #1323: an integration in one Confirm; its ledger arrives when it is built.",
  WorkCredentials: "Planned by #1311: what jobs hold; its ledger arrives when it is built.",
  WorkOutcomes: "Planned by #1308: outcomes and #1327's delivered work; its ledger arrives when it is built.",
  WorkGoal: "Planned by #1310: a goal as several tasks; its ledger arrives when it is built.",
  WorkKeptPage: "Planned by #1360, part of #1352: a kept page in the one layout, kept whole; its ledger arrives when it is built.",
  WorkResident: "Planned by #1359, part of #1352: an always-on automation's page, kept whole; its ledger arrives when it is built.",
  WorkWatchLearn: "Planned by #1359, part of #1352: a watch and a learning automation, kept whole; its ledger arrives when it is built.",
  WorkSpendViews: "Planned by #1361, part of #1352: Spend's views, kept whole; its ledger arrives when it is built.",
  WorkFlowsMap: "Planned by #1359, part of #1352: the flows map, kept whole; its ledger arrives when it is built.",
  WorkSandboxes: "Planned by #1360, part of #1352: Sandboxes, kept whole; its ledger arrives when it is built.",
  WorkLists: "Planned by #1363, part of #1352: lists across projects, kept whole; its ledger arrives when it is built.",
  WorkRoadmapRun: "Planned by #1363, part of #1352: an update of a roadmap, kept whole; its ledger arrives when it is built.",
  WorkTimeline: "Planned by #1363, part of #1352: every project on one timeline, kept whole; its ledger arrives when it is built.",
  WorkCouncil: "Planned by #1357, part of #1352: a council's run, kept whole; its ledger arrives when it is built.",
  WorkJobs: "Planned by #1361, part of #1352: Fleet's jobs, queues and schedules, kept whole; its ledger arrives when it is built.",
  WorkAutomationHistory: "Planned by #1359, part of #1352: an automation's History, kept whole; its ledger arrives when it is built.",
  WorkEventCheck: "Planned by #1359, part of #1352: which automation an event would start, kept whole; its ledger arrives when it is built.",
  WorkProjectSettings: "Planned by #1363, part of #1352: a project's Settings with its council, kept whole; its ledger arrives when it is built.",
  WorkRoadmapItem: "Planned by #1363, part of #1352: one roadmap item, its parent and parts; its ledger arrives when it is built.",
  WorkConfirm: "Planned by #1356, part of #1352: the preview-and-confirm bar and its states; its ledger arrives when it is built.",
  WorkLive: "Planned by #1356, part of #1352: live and outage states in the shell; its ledger arrives when it is built.",
  WorkRunTimeline: "Planned by #1356, part of #1352: Home's run timeline, expanded; its ledger arrives when it is built.",
  WorkRunActions: "Planned by #1360, part of #1352: a run's steer, inbox, re-run and fork; its ledger arrives when it is built.",
  WorkSettingsEdit: "Planned by #1362, part of #1352: every setting as a control; its ledger arrives when it is built.",
  WorkModelsEdit: "Planned by #1361, part of #1352: model roles and pools as editors; its ledger arrives when it is built.",
  WorkResidentEdit: "Planned by #1359, part of #1352: always-on automations as forms; its ledger arrives when it is built.",
  WorkSetup: "Planned by #1365, part of #1352: setup as a live checklist with buttons; its ledger arrives when it is built.",
  WorkHostAdd: "Planned by #1361, part of #1352: adding a machine to the fleet; its ledger arrives when it is built.",
  WorkHostSettings: "Planned by #1361, part of #1352: a machine's settings, carried out by its worker; its ledger arrives when it is built.",
  WorkHostRetire: "Planned by #1361, part of #1352: retiring or renaming a machine; its ledger arrives when it is built.",
  WorkUpgrade: "Planned by #1361, part of #1352: upgrading the fleet in order; its ledger arrives when it is built.",
  WorkConnectionsEdit: "Planned by #1362, part of #1352: Settings > Connections as forms; its ledger arrives when it is built.",
  WorkRequests: "Planned by #1357, part of #1352: Needs you, the council's lists and every request state; its ledger arrives when it is built.",
  WorkHome: "Planned by #1356, part of #1352: Home around tasks; its ledger arrives when it is built.",
  WorkBoard: "Planned by #1357, part of #1352: Tasks as a board with a side panel; its ledger arrives when it is built.",
  WorkTask: "Planned by #1357, part of #1352: a task's page while it needs you; its ledger arrives when it is built.",
  WorkNewTask: "Planned by #1358, part of #1352: the New task dialog; its ledger arrives when it is built.",
  WorkAssistant: "Planned by #1364, part of #1352: the assistant beside the board; its ledger arrives when it is built.",
  WorkAutomations: "Planned by #1359, part of #1352: automations in sentences; its ledger arrives when it is built.",
  WorkSystem: "Planned by #1360, part of #1352: the machinery under System; its ledger arrives when it is built.",
  WorkFirstRun: "Planned by #1365, part of #1352: Home before the first task; its ledger arrives when it is built.",
  WorkIssues: "Planned by #1352: every open issue and the card that shows it; its ledger arrives when it is built.",
  WorkProjects: "Planned by #1363, part of #1352: Projects as cards; its ledger arrives when it is built.",
  WorkProject: "Planned by #1363, part of #1352: a project's Overview; its ledger arrives when it is built.",
  WorkAutomation: "Planned by #1359, part of #1352: one automation's page; its ledger arrives when it is built.",
  WorkRuns: "Planned by #1360, part of #1352: Runs in the new shell; its ledger arrives when it is built.",
  WorkRun: "Planned by #1360, part of #1352: one attempt's page; its ledger arrives when it is built.",
  WorkFleet: "Planned by #1361, part of #1352: Fleet in the new shell; its ledger arrives when it is built.",
  WorkSpend: "Planned by #1361, part of #1352: Spend in the new shell; its ledger arrives when it is built.",
  WorkModels: "Planned by #1361, part of #1352: Models in the new shell; its ledger arrives when it is built.",
  WorkSettings: "Planned by #1362, part of #1352: Settings in the new shell; its ledger arrives when it is built.",
  // #1193 built the way in as one Setting up panel on Setup (p-setup-way, in SetupScreen's ledger) that walks these
  // four phases, the questions on each starter's page and in the fleet chat; these separate pages stay proposed.
  SetupLogin: "Proposed by #1193: setup's model login as its own page; built instead as the first phase of Setup's Setting up panel.",
  SetupChat: "Proposed by #1193: setup with the fleet chat as its own page; built instead as the chat page and dock with Setup's Setting up panel.",
  SetupQuestions: "Proposed by #1193: setup without the chat, as forms on one page; built instead as each starter's apply form.",
  SetupReady: "Proposed by #1193: what is ready after setup as its own page; built instead as the last phase of Setup's Setting up panel.",
});

function assertDispositionOwner(card, disposition, preview) {
  if (!/aria-label="Design status: (?:Planned|Proposed|Needs a decision)"/.test(preview)) return;
  const note = preview.match(/<span class="ds-status__n">([^<]*)<\/span>/)?.[1];
  const owner = note?.match(/#\d+/)?.[0];
  assert.ok(owner, `${card}: a future screen must keep its published owning issue`);
  assert.equal(disposition.match(/#\d+/)?.[0], owner, `${card}: disposition must name its published owning issue first`);
}

const COMPONENTS = new URL("../../design/system/components/", import.meta.url);
// #1352: one layout, no legacy. The old layout's cards wait in design/legacy, unpublished, until the issue that replaces
// their page deletes them with their ledgers; until then the built console's ledgers still read them there.
const LEGACY = new URL("../../design/legacy/components/", import.meta.url);
const folderOf = (card) => (existsSync(new URL(`${card}/`, COMPONENTS)) ? COMPONENTS : LEGACY);
const dirs = (root) => readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
const LEDGERS = new URL("./fixtures/console-ledger/", import.meta.url);
const CARDS = Object.freeze({
  ModelsScreen: { page: "models", path: "/spend/models" },
  SandboxesScreen: { page: "sandboxes", path: "/runs/sandboxes", auth: "operator" },
  ZeroTouchScreen: { page: "zero-touch", path: "/runs/zero-touch" },
  ZeroTouchViewer: { page: "zero-touch", path: "/runs/zero-touch" },
  SecretsScreen: { page: "secrets", path: "/settings/secrets" },
  ConnectionsScreen: { page: "connections", path: "/settings/connections" },
  UpdatesScreen: { page: "updates", path: "/settings/updates" },
  DevicesScreen: { page: "devices", path: "/settings/access" },
  ProjectDetail: { page: "project", path: "/projects/:id/settings" },
});

test("every published design card has a checked ledger or an explicit issue/family/guide disposition", () => {
  const cards = [...dirs(COMPONENTS), ...dirs(LEGACY)].sort();
  const ledgerCards = readdirSync(LEDGERS).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));
  for (const card of Object.keys(OUTSIDE_LEDGERS)) {
    assert.match(OUTSIDE_LEDGERS[card], /#\d+|artifact|guide|storyboard|deployment.s story/, `${card}: its owning issue or guide purpose is explicit`);
    assert.ok(!ledgerCards.includes(card), `${card}: remove the exclusion when its ledger arrives`);
    // The ribbon's first issue owns the future screen; older worker prerequisites can follow it. A new owning
    // issue must update this disposition even when the directory inventory itself has not changed.
    const preview = readFileSync(new URL(`${card}/preview.html`, folderOf(card)), "utf8");
    assertDispositionOwner(card, OUTSIDE_LEDGERS[card], preview);
  }
  assert.deepEqual([...ledgerCards, ...Object.keys(OUTSIDE_LEDGERS)].sort(), cards,
    "a new or removed card needs its own ledger or an explicitly reviewed disposition; no published card is forgotten");
});

test("the published design holds no legacy: no old bar, and every old card names the card that replaces it", () => {
  const published = dirs(COMPONENTS);
  const legacy = dirs(LEGACY);
  const table = readFileSync(new URL("../README.md", LEGACY), "utf8");
  for (const card of published) {
    assert.ok(!legacy.includes(card), `${card}: published and in design/legacy at once`);
    const preview = readFileSync(new URL(`${card}/preview.html`, COMPONENTS), "utf8");
    assert.doesNotMatch(preview, /class="(?:pillnav|topbar)"/, `${card}: draws the old pill bar; #1352 decided one layout`);
  }
  for (const card of legacy) {
    const row = table.match(new RegExp(`^\\| ${card} \\| (\\w+) \\|`, "m"));
    assert.ok(row, `${card}: design/legacy/README.md names what replaces it`);
    assert.ok(row[1] === "none" || published.includes(row[1]), `${card}: its replacement ${row[1]} is a published card`);
  }
});

test("a future-card owner cannot drift to a prerequisite or disappear while the card inventory stays the same", () => {
  for (const [card, prerequisite] of [["DispatcherScreen", "#735"]]) {
    const preview = readFileSync(new URL(`${card}/preview.html`, folderOf(card)), "utf8");
    assertDispositionOwner(card, OUTSIDE_LEDGERS[card], preview);
    assert.ok(OUTSIDE_LEDGERS[card].includes(prerequisite), "the prerequisite is a real counterexample to a substring check");
    for (const note of [`${prerequisite}, replacing the screen's issue`, "No owning issue yet."]) {
      const changed = preview.replace(/(<span class="ds-status__n">)[^<]*/, `$1${note}`);
      assert.notEqual(changed, preview, `${card}: the published ribbon actually changed`);
      assert.throws(() => assertDispositionOwner(card, OUTSIDE_LEDGERS[card], changed), { code: "ERR_ASSERTION" });
    }
  }
});

test("the three #751 cards map to real viewer routes and every README/preview panel maps to its page", () => {
  for (const [card, spec] of Object.entries(CARDS)) {
    assert.equal(PAGES[spec.page]?.path, spec.path, card);
    assert.equal(PAGES[spec.page]?.auth, spec.auth ?? "viewer", card);
    assert.equal(PAGES[spec.page]?.live, spec.page === "sandboxes", `${card}: drawn on demand`);
    const ledger = JSON.parse(readFileSync(new URL(`${card}.json`, LEDGERS), "utf8"));
    const readmePanels = cardReadmePanels(card);
    assert.ok(readmePanels.length, `${card}: the source card names its panels`);
    assert.deepEqual(cardPreviewPanels(card), readmePanels, `${card}: source preview and README describe the same complete screen`);
    const mapped = ledger.elements.filter((element) => element.kind === "panel").map((element) => element.as ?? element.el);
    assert.deepEqual([...mapped].sort(), [...panelIds(spec.page)].filter((id) => !["p-nav-parked", "p-headline"].includes(id)).sort(),
      `${card}: every card panel reaches the implementation and every implementation panel is accounted for`);
  }
});
