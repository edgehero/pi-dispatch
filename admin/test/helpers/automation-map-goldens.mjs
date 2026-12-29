/**
 * Automations > Map (issue #1359, the WorkFlowsMapCalm card) in each of its states, through the console's own page load and
 * render, over a graph model `buildGraphModel` folds from the Automations cards' thirteen rules (`design/tools/fixture.py`):
 * the forges' rules, a folder on another machine, a watch with no skill, and the folders site, pm and docs read here, with a
 * starter's own skills, a chain the run records hold, a step's call, a guess, a skill inside a skill, one that could not be
 * read and one nothing reaches. Runs and money are the card's thirty days.
 */
import assert from "node:assert/strict";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { buildGraphModel } from "../../src/graph-model.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const usd = (n) => ({ cost: { class: "metered", usd: n, floor: false } });

/** The thirteen rules, as the display reader holds them: rule `n` is index `n - 1`. */
export const MAP_TRIGGERS = Object.freeze([
  { type: "cron", index: 0, id: "tidy-site", name: "Tidy the site folder", pattern: "0 3 * * *", folder: "/srv/work/site", runKind: "local", flow: "tidy", skillsDir: "/srv/starters/dev-light", packages: true },
  { type: "label", index: 1, name: "Fix frontend issues", any: ["pi:frontend"], forge: "github", flow: "frontend-fix", packages: true },
  { type: "comment", index: 2, name: "Answer @pi in comments", phrase: "@pi", forge: "github", flow: "answer", packages: true },
  { type: "pull_request", index: 3, name: "Review merge requests", off: true, action: ["opened", "synchronize"], forge: "gitlab", flow: "review", packages: true },
  { type: "issue", index: 4, name: "Write the release notes", number: 40, action: ["closed"], once: true, disarmed: { at: iso(NOW - 18 * DAY), jobId: "gh-40a1" }, forge: "github", flow: "release-notes", packages: true },
  { type: "cron", index: 5, id: "weekly-report", name: "Weekly report", pattern: "0 6 * * 1", folder: "/srv/work/pm", runKind: "local", flow: "weekly-report", packages: true },
  { type: "label", index: 6, name: "Triage new api issues", any: ["pi:triage"], replicas: 2, forge: "github", flow: "triage", packages: true },
  { type: "label", index: 7, name: "Fix api issues", any: ["pi:fix"], forge: "github", flow: "fix", packages: true },
  { type: "label", index: 8, name: "Fix billing issues", any: ["pi:fix-billing"], forge: "github", flow: "fix", packages: true },
  { type: "watch", index: 9, id: "shop-5xx", name: "shop-5xx", folder: "/srv/work/shop", runKind: "local", flow: "triage-incident", packages: true },
  { type: "watch", index: 10, id: "deploys", name: "deploys", runKind: "local", flow: null, packages: true },
  { type: "cron", index: 11, id: "docs-nightly", name: "Docs nightly", pattern: "0 5 * * *", folder: "/srv/work/docs", runKind: "local", flow: "docs-fix", packages: true },
  { type: "cron", index: 12, id: "api-roadmap", name: "api roadmap", pattern: "0 6 * * *", folder: "/srv/work/pm", runKind: "local", flow: "roadmap-keeper", packages: true },
]);

const RUNS = [30, 41, 18, 13, 1, 4, 44, 38, 17, 24, 12, 30, 46];
const PAID = [1.4, 7.1, 1.35, 2.6, 0.3, 1.6, 1.75, 9.4, 24.6, 2.64, 0, 0, 11.96];
const OUTCOMES = ["completed", "completed", "completed", "completed", "completed", "completed", "failed", "completed", "policy", "completed", "completed", "policy", "completed"];

/** The skills read in each folder here, as `readFolderSkills` gives them. */
const FOLDERS = () => ({
  "/srv/work/site": { head: "4c1e9a07d2b4", truncated: false, unreachable: null, skills: [{ name: "lint-fix", aiTrigger: false, mentions: [], loops: [] }] },
  "/srv/work/pm": { head: "9d02b7c5e1f0", truncated: true, unreachable: null, skills: [
    { name: "weekly-report", aiTrigger: false, mentions: [{ name: "week-chart", strong: false }], loops: [{ hint: "for each project" }] },
    { name: "week-mail", aiTrigger: true, mentions: [], loops: [], steps: [{ id: "chart", name: "Draw the chart", uses: "week-chart" }, { id: "send", name: "Send it", uses: "notify" }] },
    { name: "week-chart", aiTrigger: false, mentions: [], loops: [] },
    { name: "old-report", aiTrigger: false, mentions: [], loops: [], unread: true },
    { name: "roadmap-keeper", aiTrigger: false, mentions: [], loops: [] },
    { name: "chart-bars", isSub: true, group: "week-chart", aiTrigger: false, mentions: [] },
    { name: "chart-lines", isSub: true, group: "week-chart", aiTrigger: false, mentions: [] },
  ] },
  "/srv/work/docs": { head: "5e02b1c8a7d3", truncated: false, unreachable: null, skills: [] },
  "/srv/work/shop": { head: null, truncated: false, unreachable: "not-a-git-repo", skills: [] },
});

/** The model the page draws: `over` replaces any of `buildGraphModel`'s inputs. */
export function mapModel({ triggers = MAP_TRIGGERS, ...over } = {}) {
  const crons = triggers.filter((t) => t.type === "cron");
  return buildGraphModel({
    triggers: { count: triggers.length, triggers },
    schedulers: crons.map((t, i) => ({ key: t.id, name: "local", pattern: t.pattern, next: NOW + (i + 2) * HOUR, overdueMs: 0 })),
    folderSkills: FOLDERS(),
    injectedSkills: { "/srv/starters/dev-light": { skills: [{ name: "tidy", aiTrigger: false }, { name: "answer", aiTrigger: false }, { name: "fix", aiTrigger: false }] } },
    overlaySkills: { skills: [], truncated: false, unreachable: "unreadable" },
    stagedSkills: { skills: [], unenumerable: [], truncated: false },
    forgeRepos: { github: ["acme/web", "acme/api", "acme/billing"], gitlab: ["acme/billing-ui"] },
    cronStats: { byId: Object.fromEntries(crons.map((t) => [t.id, { runs: RUNS[t.index], lastOutcome: OUTCOMES[t.index], lastEndedAt: iso(NOW - (t.index + 1) * HOUR) }])) },
    runJoin: { byIndex: Object.fromEntries(triggers.filter((t) => t.type !== "cron").map((t) => [t.index, { runs: RUNS[t.index] ?? 0, lastOutcome: OUTCOMES[t.index] ?? null, lastEndedAt: iso(NOW - (t.index + 1) * HOUR) }])), unattributed: 1 },
    chainEdges: { edges: [{ parentFlow: "weekly-report", childFlow: "week-mail", target: "local:pm", count: 4, lastEndedAt: iso(NOW - 3 * DAY) }], refusals: { "weekly-report": 2 }, truncated: false },
    caps: { chainDepthMax: 1, chainMaxPerJob: 2, windowDays: 30 },
    nowMs: NOW,
    triggerCosts: Object.fromEntries(triggers.map((t) => [`trigger:${t.index}`, usd(PAID[t.index] ?? 0)])),
    ...over,
  });
}

/** The chips in their other states (the card's p-wfm-states): an armed one-shot, a missing skill, a starter's skill whose file
 * says something that does nothing here, and a name no skill can have. The shared skills are read here, so missing is missing. */
export const riskModel = () => mapModel({
  triggers: [
    { type: "issue", index: 0, name: "Write the release notes", number: 40, action: ["closed"], once: true, forge: "github", flow: "release-notes", packages: true },
    { type: "cron", index: 1, id: "docs-nightly", name: "Docs nightly", pattern: "0 5 * * *", folder: "/srv/work/docs", runKind: "local", flow: "docs-fix", packages: true },
    { type: "cron", index: 2, id: "tidy-site", name: "Tidy the site folder", pattern: "0 3 * * *", folder: "/srv/work/site", runKind: "local", flow: "answer", skillsDir: "/srv/starters/dev-light", packages: true },
    { type: "label", index: 3, name: "Fix it now", any: ["pi:now"], forge: "github", flow: "fix it now", packages: true },
  ],
  injectedSkills: { "/srv/starters/dev-light": { skills: [{ name: "answer", aiTrigger: true }] } },
  folderSkills: Object.fromEntries(Object.entries(FOLDERS()).filter(([path]) => ["/srv/work/site", "/srv/work/docs"].includes(path))),
  overlaySkills: { skills: [{ name: "notify" }], truncated: false, unreachable: null },
  chainEdges: { edges: [], refusals: {}, truncated: false },
  runJoin: { byIndex: {}, unattributed: 0 },
  cronStats: { byId: {} },
  triggerCosts: {},
});

/** The page `automation-map` for `role` at `query`, over `graph` (or `insights` whole, or an Error the assembly threw). */
export async function drawMap({ role = "operator", query = "", graph = mapModel(), insights = undefined, readOnly = false } = {}) {
  const parsed = parsePageQuery("automation-map", query);
  assert.ok(parsed.query, parsed.refusal);
  const payload = insights !== undefined ? insights : { nowMs: NOW, window: "30d", view: "flows", graph };
  const data = await loadPageData("automation-map", parsed.query, { now: () => NOW, insights: async () => { if (payload instanceof Error) throw payload; return payload; }, pricedModels: () => [], fleet: { parkedCount: async () => 0 } }, { role });
  const session = { name: role === "operator" ? "ops" : role === "agent" ? "dispatch-bot" : "watcher", role };
  const ctx = { query: parsed.query, session, data, readOnly, theme: null, maxStreams: 4 };
  const out = await renderPage("automation-map", ctx);
  assert.equal(out.status, 200);
  for (const { id, html } of await pagePanels("automation-map", ctx)) assert.ok(String(out.html).includes(`id="${id}" data-panel>${html}</`), `automation-map: panel ${id} matches its renderer`);
  return String(out.html);
}

/** Each panel golden of the map: `panels/<state>.<role>`. */
export const MAP_DRAW = Object.freeze({
  "automation-map.operator": () => drawMap(),
  "automation-map.viewer": () => drawMap({ role: "viewer", query: "paths=full" }),
  "automation-map-agent.viewer": () => drawMap({ role: "agent" }),
  "automation-map-read-only.operator": () => drawMap({ readOnly: true }),
  "automation-map-list.operator": () => drawMap({ query: "view=list" }),
  "automation-map-drawn.operator": () => drawMap({ query: "view=drawn&select=5" }),
  "automation-map-list.viewer": () => drawMap({ role: "viewer", query: "view=list" }),
  "automation-map-selected.operator": () => drawMap({ query: "select=5" }),
  "automation-map-spent.viewer": () => drawMap({ role: "viewer", query: "select=4" }),
  "automation-map-paths.operator": () => drawMap({ query: "paths=full&select=0" }),
  "automation-map-risks.operator": () => drawMap({ graph: riskModel() }),
  "automation-map-empty.operator": () => drawMap({ graph: mapModel({ triggers: [], folderSkills: {}, injectedSkills: {}, forgeRepos: {}, runJoin: { byIndex: {}, unattributed: 0 }, chainEdges: { edges: [], refusals: {}, truncated: false } }) }),
  "automation-map-missing.viewer": () => drawMap({ role: "viewer", graph: buildGraphModel({ triggers: { missing: true }, nowMs: NOW }) }),
  "automation-map-invalid.viewer": () => drawMap({ role: "viewer", graph: buildGraphModel({ triggers: { invalid: 'Rule 7: run.flw is not a field this release knows' }, nowMs: NOW }) }),
  "automation-map-unread.viewer": () => drawMap({ role: "viewer", insights: new Error("the run records could not be folded") }),
});

/** The map's panel goldens, by name, in their order. */
export const MAP_PANEL_STATES = Object.freeze(Object.keys(MAP_DRAW));
