import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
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
  ConsoleMap: "Planned by #1259: the console today beside its proposed structure; its ledger arrives when it is built.",
  ConsoleNav: "Planned by #1259: the proposed bar and each section's tabs; its ledger arrives when it is built.",
  ProjectsScreen: "Planned by #1259: the proposed Projects section; its ledger arrives when it is built.",
  ProjectHome: "Planned by #1259: a project's proposed Overview; its ledger arrives when it is built.",
  AutomationScreen: "Planned by #1259: the proposed Automation section; its ledger arrives when it is built.",
  RoadmapGantt: "Proposed by #1254: a project's roadmap as a timeline; its ledger arrives when it is built.",
  ProjectsTimeline: "Proposed by #1254: every roadmap on one timeline, the Timeline tab of Projects; its ledger arrives when it is built.",
  RoadmapPage: "Proposed by #1254: a project's roadmap kept by an AI flow; its ledger arrives when it is built.",
  RoadmapUpdate: "Proposed by #1254: a roadmap update's run page; its ledger arrives when it is built.",
  RoadmapSettings: "Proposed by #1254: a project's roadmap settings and drive; its ledger arrives when it is built.",
  RoadmapContract: "Proposed by #1254: the roadmap flow's contract; its ledger arrives when it is built.",
  RoadmapElsewhere: "Proposed by #1254: roadmaps on Overview and in the fleet chat; its ledger arrives when it is built.",
  RoadmapPhone: "Proposed by #1254: a roadmap at phone width; its ledger arrives when it is built.",
  RoadmapStates: "Proposed by #1254: every state a roadmap can be in; its ledger arrives when it is built.",
  ParkedRequests: "Planned by #1239: the Parked page with priorities, recommendations and a council before a person; its ledger arrives when it is built.",
  RequestAnatomy: "Planned by #1239: one request with every part open and numbered; its ledger arrives when it is built.",
  RequestElsewhere: "Planned by #1239: a request on its run page, on Overview and in the fleet chat; its ledger arrives when it is built.",
  ParkedRequestsPhone: "Planned by #1239: the Parked page's requests at phone width; its ledger arrives when it is built.",
  CouncilRun: "Planned by #1240: a council's run page with its context, votes and count; its ledger arrives when it is built.",
  ProjectCouncil: "Planned by #1242: a project's council, its mandate and decision notes, and switching it to decide; its ledger arrives when it is built.",
  RequestTool: "Built by #1238: the contract of request_approval and await_human_input, checked by image/runner/test/request-fields.test.mjs and worker/test/request-contract.test.mjs; not a console route.",
  RequestStates: "Planned by #1239: every state a request can be in; its ledger arrives when it is built.",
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
  const cards = readdirSync(COMPONENTS, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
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

test("a future-card owner cannot drift to a prerequisite or disappear while the card inventory stays the same", () => {
  for (const [card, prerequisite] of [["DispatcherScreen", "#735"]]) {
    const preview = readFileSync(new URL(`${card}/preview.html`, COMPONENTS), "utf8");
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
