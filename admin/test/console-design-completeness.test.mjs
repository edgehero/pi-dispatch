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
  WorkSetupCalm: "Planned by #1762, in the one layout of #1352: Set up as one page to add a subscription; it takes WorkSetupSteps's ledger over when it is built.",
  WorkFirstRunCalm: "Planned by #1762, in the one layout of #1352: setting up as a talk; it takes WorkFirstHome's ledger over when it is built.",
  WorkStartersCalm: "Planned by #1792, in the one layout of #1352: Starters, calm; its ledger arrives when it is built.",
  WorkStarterCalm: "Planned by #1792, in the one layout of #1352: One starter, calm; its ledger arrives when it is built.",
  WorkBackupCalm: "Planned by #1792, in the one layout of #1352: Backup, calm; its ledger arrives when it is built.",
  WorkIntegrationsCalm: "Planned by #1792, in the one layout of #1352: Integrations, calm; its ledger arrives when it is built.",
  WorkNotificationsCalm: "Planned by #1792, in the one layout of #1352: Notifications, calm; its ledger arrives when it is built.",
  WorkAlwaysOnCalm: "Planned by #1792, in the one layout of #1352: Always on, calm; its ledger arrives when it is built.",
  WorkAlwaysOnNewCalm: "Planned by #1792, in the one layout of #1352: New always-on automation, calm; its ledger arrives when it is built.",
  WorkAnswerRulesCalm: "Planned by #1792, in the one layout of #1352: Answer rules, calm; its ledger arrives when it is built.",
  WorkProjectRunsCalm: "Planned by #1792, in the one layout of #1352: A project's Runs, calm; its ledger arrives when it is built.",
  WorkProjectTimelineCalm: "Planned by #1792, in the one layout of #1352: A project's Timeline, calm; its ledger arrives when it is built.",
  WorkAgentTask: "Planned by #1778 and #1320: an agent other than pi on a task; its ledger arrives when it is built.",
  WorkModelAgent: "Planned by #1778 and #1320: which agent runs a model; its ledger arrives when it is built.",
  WorkHostAddCalm: "Planned by #1762, in the one layout of #1352: Add a machine with one line to paste; it takes WorkHostAdd's ledger over when it is built.",
  WorkQuietHours: "Planned by #1693, in the one layout of #1352: quiet hours for one automation or a project, and a pause until a time.",
  WorkModelsCalm: "Proposed by #1675, in the one layout of #1352: a panel for each pool, from before a pool had a name. WorkPools (#1683) is what Models became.",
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
  WorkModelsEditCalm: { page: "models-edit", path: "/spend/models/edit" },
  WorkSandboxesCalm: { page: "sandboxes", path: "/runs/sandboxes", auth: "operator" },
  WorkZeroTouchCalm: { page: "zero-touch", path: "/runs/zero-touch" },
  WorkOutcomesCalm: { page: "outcomes", path: "/runs/outcomes" },
  WorkRunsCalm: { page: "runs", path: "/runs", live: true },
  WorkKeptPagesCalm: { page: "kept-pages", path: "/runs/kept-pages" },
  WorkKeptPageCalm: { page: "artifact", path: "/runs/kept" },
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

// Design rule 15 (no page is left out), asked from the console's side (#1792). The design's own check walks the cards, so a page that a calm page
// only opens by a line, such as Starters, was built as it was for weeks and nothing said that nobody had drawn it.
const NOT_CALM = Object.freeze({
  "answer-rules": "Not built yet: #1792 builds it by WorkAnswerRulesCalm.",
  "error-400": "One sentence and a way back (WorkSignIn).",
  "error-404": "One sentence and a way back (WorkSignIn).",
  fault: "One request in full, which has no limit (WorkFaultCalm).",
  "host-add": "#1762 draws it as one line to paste (WorkHostAddCalm).",
  "models-all": "Every pool, model and wait in numbers, behind a line of Models (WorkModels).",
  "project-runs": "Not built yet: #1792 builds it by WorkProjectRunsCalm.",
  "resident-new": "Not built yet: #1792 builds it by WorkAlwaysOnNewCalm.",
  residents: "Not built yet: #1792 builds it by WorkAlwaysOnCalm.",
  "settings-backup": "Not built yet: #1792 builds it by WorkBackupCalm.",
  "settings-integrations": "Not built yet: #1792 builds it by WorkIntegrationsCalm.",
  "settings-notifications": "Not built yet: #1792 builds it by WorkNotificationsCalm.",
  starter: "Not built yet: #1792 builds it by WorkStarterCalm.",
  starters: "Not built yet: #1792 builds it by WorkStartersCalm.",
  "trigger-tasks": "The list of an automation's tasks, behind its tab (WorkAutomationCalm).",
});

test("every page of the console is drawn calm, or is named here with its reason (design rule 15, #1792)", () => {
  const pages = readdirSync(PAGE_GOLDENS).filter((name) => name.endsWith(".operator.html"));
  assert.ok(pages.length > 100, `${pages.length} recorded pages`);
  const calm = (name) => /class="(?:[^"]* )?calm(?: [^"]*)?"/.test(readFileSync(new URL(name, PAGE_GOLDENS), "utf8").match(/<main[\s\S]*<\/main>/)[0]);
  assert.deepEqual(pages.filter((name) => !calm(name)).map((name) => name.replace(".operator.html", "")).sort(), Object.keys(NOT_CALM).sort(),
    "a page that is not calm needs a drawing or a reason here, and a page that became calm leaves this list");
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
    const mapped = ledger.elements.filter((element) => element.kind === "panel" && element.status !== "illustrative").map((element) => element.as ?? element.el);
    // The logins' and the plan credit's panels are the WorkLoginsCalm and WorkPlanCredit cards', on Models, a project's Settings and Connections, whatever its
    // own card names (issues #1605 and #1606).
    assert.deepEqual([...new Set(mapped)].sort(), [...panelIds(spec.page)].filter((id) => !["p-nav-parked", "p-nav-projects", "p-nav-health", "p-headline", ...(card === "ConnectionsScreen" ? ["p-wlg-who", "p-wlg-next", "p-wpc-each", "p-wpc-cant"] : []), ...(card === "WorkModels" ? ["p-wlg-pool"] : [])].includes(id)).sort(),
      `${card}: every card panel reaches the implementation and every implementation panel is accounted for`);
  }
});
