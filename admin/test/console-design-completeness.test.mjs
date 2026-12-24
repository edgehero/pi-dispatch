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
  SampleStory: "The sample deployment's story, not an application route.",
  JourneyFailure: "A storyboard joining existing screens, not an application route.",
  JourneySetup: "A storyboard; browser setup remains proposed in SetupScreen under #774.",
  FleetPhone: "The built FleetScreen route at phone width (#748), covered by its family ledger and browser sweep.",
  FleetViewer: "The built FleetScreen route as a viewer (#748), covered by its family ledger and role tests.",
  RunLivePhone: "The built RunLive route at phone width (#747), covered by its family ledger and browser sweep.",
  ForkRun: "Built separately by #648; managed forks belong to the run page.",
  SandboxWorkbench: "#754 maintained-library standalone gateway workbench, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxTerminalRun: "#793 authorized per-terminal run context in the gateway, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxWatch: "#792 standalone read-only observer surface, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxTerminal: "#754 standalone gateway surface, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  SandboxGatewaySignIn: "#754 fresh operator reauthentication surface, checked by gateway/test/design.test.mjs and its element ledger; generic callback outside normal console panels.",
  SandboxGatewayStates: "#754 standalone gateway states, checked by gateway/test/design.test.mjs and its element ledger; not a console route.",
  WorkHost: "Planned by #1361, part of #1352: one machine in full; its ledger arrives when it is built.",
  WorkSignIn: "Planned by #1362, part of #1352: sign in, access and error pages; its ledger arrives when it is built.",
  WorkSecurity: "Planned by #1362, part of #1352: secrets, access, updates and the audit log; its ledger arrives when it is built.",
  WorkLocks: "Built on today's pages by #1394 (Fleet's Locks tab, /fleet/locks, its panels the card's p-wlk ids; the lock on a waiting run; One at a time with on a trigger's page); the one-layout card and its ledger arrive with the shell (#1356).",
  WorkDecisions: "Planned by #1573, in the one layout of #1352: the decisions a goal waits for and the three kinds of Needs you; its parts move into WorkHome, WorkNeedsYou and WorkRoadmap, whose ledgers take them.",
  WorkChain: "Planned by #1568, in the one layout of #1352: where a task is and why it came back; it replaces the lane's line of WorkTask, whose ledger takes it.",
  WorkDisk: "Planned by #1422, in the one layout of #1352: a machine's disk; a part of WorkHost, its ledger arrives when it is built.",
  WorkAuditLog: "Planned by #1382, in the one layout of #1352: one audit log for people and always-on automations; its ledger arrives when it is built.",
  WorkFault: "Planned by #1580, in the one layout of #1352: one request when several runs stop for the same cause; it stands on Needs you, its ledger arrives when it is built.",
  WorkAfterMerge: "Planned by #1581, in the one layout of #1352: main after a merge; a part of WorkProject, WorkTask and WorkAutomationEdit, whose ledgers take it.",
  WorkApproveChange: "Planned by #1571, in the one layout of #1352: a change to a protected file, approved and applied; its ledger arrives when it is built.",
  WorkNetwork: "Planned by #1416, in the one layout of #1352: what the egress proxy refused and the lists for everyone, a project and an automation; its ledger arrives when it is built.",
  WorkMerging: "Planned by #1315: merge grants by risk class in the one layout; its ledger arrives when it is built.",
  WorkKnowledge: "Planned by #1317: project knowledge in the one layout; its ledger arrives when it is built.",
  WorkViews: "Planned by #1328: a project's own views in the one layout; its ledger arrives when it is built.",
  WorkIntegrations: "Planned by #1323: an integration in one Confirm; its ledger arrives when it is built.",
  WorkCredentials: "Planned by #1311: what jobs hold; its ledger arrives when it is built.",
  WorkOutcomes: "Planned by #1308: outcomes and #1327's delivered work; its ledger arrives when it is built.",
  WorkSpendViews: "Planned by #1361, part of #1352: Spend's views, kept whole; its ledger arrives when it is built.",
  WorkJobs: "Planned by #1361, part of #1352: Fleet's jobs, queues and schedules, kept whole; its ledger arrives when it is built.",
  WorkRunActions: "Planned by #1360, part of #1352: a run's steer, inbox, re-run and fork; its ledger arrives when it is built.",
  WorkSettingsEdit: "Planned by #1362, part of #1352: every setting as a control; its ledger arrives when it is built.",
  WorkModelsEdit: "Planned by #1361, part of #1352: model roles and pools as editors; its ledger arrives when it is built.",
  WorkSetup: "Planned by #1365, part of #1352: setup as a live checklist with buttons; its ledger arrives when it is built.",
  WorkHostAdd: "Planned by #1361, part of #1352: adding a machine to the fleet; its ledger arrives when it is built.",
  WorkHostSettings: "Planned by #1361, part of #1352: a machine's settings, carried out by its worker; its ledger arrives when it is built.",
  WorkHostRetire: "Planned by #1361, part of #1352: retiring or renaming a machine; its ledger arrives when it is built.",
  WorkUpgrade: "Planned by #1361, part of #1352: upgrading the fleet in order; its ledger arrives when it is built.",
  WorkConnectionsEdit: "Planned by #1362, part of #1352: Settings > Connections as forms; its ledger arrives when it is built.",
  SandboxesScreen: "Replaced by WorkSandboxes, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  ZeroTouchScreen: "Replaced by WorkZeroTouch, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  ZeroTouchPhone: "Replaced by WorkZeroTouch at phone width, #1360; its folder goes with the last of design/legacy.",
  ZeroTouchViewer: "Replaced by WorkZeroTouch as a viewer, #1360; its folder goes with the last of design/legacy.",
  RunsScreen: "Replaced by WorkRuns, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunsPhone: "Replaced by WorkRuns at phone width, #1360; its folder goes with the last of design/legacy.",
  ArtifactPage: "Replaced by WorkKeptPage, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  ArtifactStates: "Replaced by WorkKeptPage's own states, #1360; its folder goes with the last of design/legacy.",
  ArtifactButtonPreview: "Replaced by WorkKeptPage's ask, #1360; its folder goes with the last of design/legacy.",
  RunEnded: "Replaced by WorkRun, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunSandboxed: "Replaced by WorkRun's Its sandbox, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunLive: "Replaced by WorkRunLive, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunRefused: "Replaced by WorkRunLive, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunRecovered: "Replaced by WorkRunLive, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunViewer: "Replaced by WorkRunLive, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunWorkspace: "Replaced by WorkRunLive, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunWorkspaceStates: "Replaced by WorkRunLive, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunMergeGate: "Replaced by WorkRunLive, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  RunParked: "Replaced by WorkRunLive, #1360, whose ledger accounts for it; its folder goes with the last of design/legacy.",
  WorkFirstRun: "Planned by #1365, part of #1352: Home before the first task; its ledger arrives when it is built.",
  WorkIssues: "Planned by #1352: every open issue and the card that shows it; its ledger arrives when it is built.",
  WorkProjects: "Planned by #1363, part of #1352: Projects as cards; its ledger arrives when it is built.",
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
  WorkSandboxes: { page: "sandboxes", path: "/runs/sandboxes", auth: "operator" },
  WorkZeroTouch: { page: "zero-touch", path: "/runs/zero-touch" },
  WorkRuns: { page: "runs", path: "/runs", live: true },
  WorkKeptPages: { page: "kept-pages", path: "/runs/kept-pages" },
  WorkKeptPage: { page: "artifact", path: "/runs/kept" },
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
  // Issue #1359 deleted DispatcherScreen, the first example: WorkNetwork names #1352 beside its owner, #1416.
  for (const [card, prerequisite] of [["WorkNetwork", "#1352"]]) {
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
    assert.equal(PAGES[spec.page]?.live, spec.live ?? spec.page === "sandboxes", `${card}: drawn on demand, but for these`);
    const ledger = JSON.parse(readFileSync(new URL(`${card}.json`, LEDGERS), "utf8"));
    const readmePanels = cardReadmePanels(card);
    assert.ok(readmePanels.length, `${card}: the source card names its panels`);
    assert.deepEqual(cardPreviewPanels(card), readmePanels, `${card}: source preview and README describe the same complete screen`);
    const mapped = ledger.elements.filter((element) => element.kind === "panel").map((element) => element.as ?? element.el);
    // Issue #1309: what a project opts out of is the WorkProjectSettings card's panel, on this page until #1363 redraws it.
    assert.deepEqual([...mapped].sort(), [...panelIds(spec.page)].filter((id) => !["p-nav-parked", "p-nav-projects", "p-nav-health", "p-headline", ...(card === "ProjectDetail" ? ["p-proj-defaults"] : [])].includes(id)).sort(),
      `${card}: every card panel reaches the implementation and every implementation panel is accounted for`);
  }
});
