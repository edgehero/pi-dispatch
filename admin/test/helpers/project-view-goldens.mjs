import { judgeProjectView } from "@edgehero/pi-dispatch/project-view";
import { projectViewDigest } from "@edgehero/pi-dispatch/project-view-store";
import { agentReadProjection } from "../../src/agent-read.mjs";
import { spendPartOf } from "../../src/spend-data.mjs";
import { html, page as wholePage } from "../../src/console/html.mjs";
import { PAGES } from "../../src/console/pages.mjs";
import { DEFAULT_VIEW_ENTRY, projectViewCard, projectViewFilesHtml, projectViewProposals, projectViewsSaid, viewShapeHtml } from "../../src/console/project-view-draw.mjs";
import { readProjectViews } from "../../src/console/project-view-sources.mjs";
import { shellHtml } from "../../src/console/shell.mjs";
import { MANY_TITLES, TASKS_NOW, tasksFleet, tasksSnapshot } from "./task-goldens.mjs";

// Issue #1328: a project's own views in every layout of every source, as a page draws them, before the page itself is built: the
// drawing functions' own output inside the console's shell, so every rule of a page holds over it and the width check loads it. Sample data.

export const VIEWS_NOW = TASKS_NOW;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const iso = (ago) => new Date(VIEWS_NOW - ago).toISOString();
const gh = (repo, n) => `github:acme/${repo}#${n}`;

export const spec = (id, over) => { const got = judgeProjectView({ id, ...over }); if (!got.ok) throw new Error(`${id}: ${got.field} ${got.rule}`); return got.view; };
export const entry = (id, over, more = {}) => { const s = spec(id, over); return { id, spec: s, by: { kind: "person", name: "sam" }, at: iso(3 * DAY), digest: projectViewDigest(s), ...more }; };

export const pricing = { getPricedModel: () => null, isZeroRated: () => false, reprice: () => null, piAiVersion: () => "1.0.0", listPricedModels: () => [] };
const usage = (provider, model, cost) => ({ models: [{ provider, model, calls: 3, input: 1200, output: 300, cacheRead: 0, cacheWrite: 0, total: 1500, cost }] });
/** One run's record as the reader hands it. */
export const run = (n, over = {}) => ({ v: 1, jobId: `gh-v${n}`, kind: "github", target: `acme/web#${500 + n}`, project: "web", flow: n % 2 === 0 ? "fix" : "triage", host: n % 3 === 0 ? "mini2" : "mini1", backend: "local", provider: "anthropic", model: n % 4 === 0 ? "claude-opus-5" : "claude-sonnet-5-5", outcome: "completed", reason: "completed", triggerIndex: 1, triggerType: "label", startedAt: iso(n * 9 * HOUR + 20 * MIN), endedAt: iso(n * 9 * HOUR), tokens: { total: 1500, cost: 0.42, metered: true }, usage: usage("anthropic", n % 4 === 0 ? "claude-opus-5" : "claude-sonnet-5-5", 0.42), ...over });
export const RUNS = Object.freeze([
  run(1), run(2, { outcome: "failed", reason: "container-exit" }), run(3, { target: "acme/api#131" }), run(4, { outcome: "policy", reason: "budget-exceeded" }), run(5, { outcome: "completed", reason: "awaiting-input" }),
  run(6, { target: "acme/api#118", outcome: "failed", reason: "timeout" }), run(7), run(8, { kind: "local", target: "local:site", triggerIndex: 0, triggerType: "cron", jobId: "repeat:nightly-tidy:1791300000000" }), run(9),
]);

const ITEM = (n) => gh("web", n);
const after = (n, over) => ({ key: `github:acme/web#${n}`, repo: "github:acme/web", number: n, delivery: "merged", after: "stable", firstPass: true, mergedAt: VIEWS_NOW - 2 * DAY, mergedBy: "canaryperson", ...over });
/** What became of `runs`, as the report of issue #1308 hands it: a merge that held, one reverted, one pull request open, one closed, and a run that changed nothing. */
export const outcomesOf = (runs, pulls = [after(501), after(503, { firstPass: false, after: "reverted" }), after(504, { delivery: "open", after: null, firstPass: null, mergedAt: null }), after(505, { delivery: "closed", after: null, firstPass: null, mergedAt: null })]) => ({
  state: "ready", coverage: { partial: false, reasons: [] }, groups: { project: [] }, pulls,
  rows: runs.map((r, i) => {
    const pull = pulls[i] ?? null;
    return { runId: r.jobId, project: r.project, endedAt: Date.parse(r.endedAt), target: r.target, repository: "github:acme/web", flow: r.flow, trigger: r.triggerType === "cron" ? "cron:nightly-tidy" : "rule:1", model: r.model, change: pull === null ? "none" : "pushed", delivery: pull === null ? "none" : pull.delivery, pull: pull?.key ?? null };
  }),
});
export const OUTCOMES = outcomesOf(RUNS);
export const VIEW_ROADMAP = Object.freeze({
  current: { id: "3f9a0c1d2e4b5a67", at: iso(2 * HOUR), roadmap: { version: 1, project: "web", lanes: { now: [ITEM(520), ITEM(9)], next: [ITEM(15)], later: [ITEM(21)], notPlanned: [{ ref: ITEM(4), why: "No one asked for it since June." }] }, why: { [ITEM(15)]: "Exports come before the launch." }, forecast: { [ITEM(520)]: { start: "2026-10-08", days: 3 }, [ITEM(15)]: { start: "2026-10-13", days: 4 } }, dependsOn: { [ITEM(15)]: [ITEM(520)] } } },
  proposal: null, pins: { [ITEM(9)]: "now" }, last: null, log: [],
  facts: { at: iso(2 * HOUR), cut: false, repos: [{ member: "github:acme/web", state: "read" }], items: [520, 15, 9, 21, 4].map((n) => ({ ref: ITEM(n), member: "github:acme/web", kind: "issue", draft: false, updatedAt: VIEWS_NOW - HOUR, blockedBy: n === 21 ? [ITEM(15)] : [], blocks: [], parent: null, children: [], closes: [] })), done: [] },
});
const PAGE = Object.freeze({
  v: 1, updatedAt: iso(12 * MIN), tone: "attention", summary: "Two support issues wait. The rest is sorted.",
  blocks: [
    { type: "numbers", items: [{ label: "Issues sorted today", value: 14, tone: "ok" }, { label: "Wait for an owner", value: 2, tone: "attention" }] },
    { type: "table", title: "Waiting", columns: ["Issue", "Since", "State"], rows: [[{ item: gh("web", 88) }, { time: iso(3 * HOUR) }, { status: "attention", text: "two owners" }]] },
    { type: "list", title: "Next", items: ["Ask who owns the export page"] },
  ],
});

/** A deployment as a load of a project's views reads it; each part of it may be replaced or left unread. */
export async function viewDeps({ snapshot = {}, runs = RUNS, roadmap = VIEW_ROADMAP, page = PAGE, titles, spend = RUNS, outcomes = OUTCOMES, list, empty = false } = {}) {
  const s = { ...(await tasksSnapshot(empty ? { list: [], running: [], waiting: [], parked: [] } : list === undefined ? {} : { list })), residents: { state: "ok", rows: [{ name: "triage", entry: { project: "web" } }, { name: "elsewhere", entry: { project: "api" } }] }, ...snapshot };
  const own = Object.freeze({ ...MANY_TITLES, [ITEM(15)]: "Clear error for expired keys", [ITEM(9)]: "Rate limit docs page" });
  const fleet = tasksFleet(s, titles === undefined ? {} : { titles });
  const known = fleet.workTitles;
  return {
    snapshot: s, now: () => VIEWS_NOW,
    fleet: {
      ...fleet,
      workTitles: async (items) => { const got = await known(items); return got.titles === undefined ? got : { ...got, titles: { ...Object.fromEntries(items.filter((i) => Object.hasOwn(own, i)).map((i) => [i, own[i]])), ...got.titles } }; },
      runsPage: async () => (runs === null ? { runs: [], unreachable: "the logs folder could not be read", mirror: "unreachable (no answer)" } : { runs: [...runs], next: null, mirror: "ok" }),
      residentLivingPage: async () => ({ read: page === null ? { unreadable: "timeout" } : page === "none" ? { absent: true } : { page, sha: "a", readAt: iso(MIN) }, questions: null }),
    },
    roadmap: { read: async () => (roadmap === null ? { unreadable: "timeout" } : roadmap) },
    projectOutcomes: async () => outcomes,
    projectSpend: async () => (spend === null ? { unreachable: true } : { parts: spend.map((record) => spendPartOf(record, { subscriptions: [], pricing })), newer: 0 }),
  };
}

/** A page's view of project web for `role`, its views' reads made by the load and, for an agent, copied as its page's data is. */
export async function viewOf(role, specs, { deps = null, live = false, readOnly = false, state = null, project = "web" } = {}) {
  const d = deps ?? (await viewDeps());
  const reads = await readProjectViews(d, { project, specs, who: live ? { live: true } : { role }, now: VIEWS_NOW, snapshot: d.snapshot });
  const data = { snapshot: d.snapshot, viewReads: reads, ...(state === null ? {} : { projectViews: state }), now: VIEWS_NOW };
  const own = role === "agent" ? agentReadProjection(data) : data;
  return { role, data: own, now: VIEWS_NOW, query: { id: project }, pages: PAGES, readOnly, env: {} };
}

/** Every layout of every source, by a short name. */
export const VIEW_SPECS = Object.freeze({
  work: [
    entry("in-review-by-repo", { layout: "board", source: "work", groupBy: "repository", title: "Work by repository" }),
    entry("task-table", { layout: "table", source: "work", groupBy: "lane", title: "Exports migration", columns: [{ field: "item", label: "Which task" }, "title", "checks", "review", "ask", "followUp", "trigger", "pull", "spent", "since"] }),
    entry("task-time", { layout: "timeline", source: "work", groupBy: "lane" }),
    entry("lag", { layout: "matrix", source: "work", rows: "repository", cols: "lane" }, { by: { kind: "agent", name: "planner" }, adoptedBy: { kind: "person", name: "sam" } }),
    entry("lanes", { layout: "counts", source: "work" }),
  ],
  runs: [
    entry("runs-by-outcome", { layout: "board", source: "runs" }),
    entry("runs-table", { layout: "table", source: "runs", limit: 4, columns: ["run", "item", "outcome", "repository", "flow", "trigger", "host", "backend", "model", "spent", "started", "ended"] }, { by: { kind: "job", name: "gh-77c1" }, adoptedBy: { kind: "person", name: "sam" } }),
    entry("runs-time", { layout: "timeline", source: "runs", groupBy: "flow" }),
    entry("outcomes-by-skill", { layout: "matrix", source: "runs", rows: "flow", cols: "outcome" }),
    entry("runs-by-day", { layout: "counts", source: "runs", groupBy: "day" }),
  ],
  roadmap: [
    entry("plan-board", { layout: "board", source: "roadmap" }), entry("plan-table", { layout: "table", source: "roadmap", columns: ["item", "title", "lane", "state", "pinned", "blocked", "dependsOn", "start", "end"] }),
    entry("plan-time", { layout: "timeline", source: "roadmap", groupBy: "lane" }), entry("plan-matrix", { layout: "matrix", source: "roadmap", rows: "lane", cols: "state" }), entry("plan-counts", { layout: "counts", source: "roadmap", groupBy: "state" }),
  ],
  spend: [entry("spend-table", { layout: "table", source: "spend", groupBy: "trigger" }), entry("spend-matrix", { layout: "matrix", source: "spend", rows: "flow", cols: "model" }), entry("spend-counts", { layout: "counts", source: "spend", groupBy: "repository" })],
  outcomes: [entry("came-of-it", { layout: "board", source: "outcomes" }), entry("outcome-table", { layout: "table", source: "outcomes", columns: ["run", "item", "change", "pull", "delivery", "firstPass", "after", "merged"] }), entry("outcomes-by-skill", { layout: "matrix", source: "outcomes", rows: "flow", cols: "delivery" }), entry("outcome-counts", { layout: "counts", source: "outcomes" })],
  resident: [entry("its-page", { layout: "table", source: "resident", filter: { resident: "triage" } }, { by: { kind: "resident", name: "triage" }, adoptedBy: { kind: "person", name: "sam" } }), entry("its-numbers", { layout: "counts", source: "resident", filter: { resident: "triage" } })],
});

const SESSIONS = Object.freeze({ operator: Object.freeze({ name: "ops", role: "operator" }), viewer: Object.freeze({ name: "watcher", role: "viewer" }) });
/** `parts(view)` as panels of a whole console page of project web. */
async function page(role, specs, parts, opts = {}) {
  const view = await viewOf(role, specs, opts);
  const ctx = { query: { id: "web" }, session: SESSIONS[role], data: view.data, readOnly: opts.readOnly === true, theme: null, flash: null, maxStreams: 4 };
  const inner = html`<div class="wf-stack">${parts(view).map((part, i) => html`<section id="${`p-pv-${i + 1}`}" data-panel>${part}</section>`)}</div>`;
  return String(wholePage({ title: "pi-dispatch console: Project", name: "project-views", body: shellHtml("project-views", ctx, inner), query: "", now: VIEWS_NOW }));
}
const cards = (source, role, opts) => page(role, VIEW_SPECS[source].map((e) => e.spec), (view) => VIEW_SPECS[source].map((e, i) => projectViewCard(e, view, { id: `v${i + 1}`, back: "/projects/web" })), opts);
const both = (name, draw) => Object.fromEntries(["operator", "viewer"].map((role) => [`${name}.${role}`, () => draw(role)]));

const proposal = (key, s, by, more = {}) => ({ key, id: s.id, spec: s, by, at: iso(2 * HOUR), digest: projectViewDigest(s), ...more });
export const VIEW_STATE = Object.freeze({
  views: [VIEW_SPECS.work[1], VIEW_SPECS.work[3], { ...VIEW_SPECS.runs[0], by: { kind: "repository" }, commit: "4e1a9c2".padEnd(40, "0"), repository: "github:acme/web" }],
  covered: ["task-table"], default: "lag", missingDefault: null, repository: "github:acme/web",
  files: { state: "read", commit: "4e1a9c2".padEnd(40, "0"), branch: "main", author: "sam", committedAt: iso(5 * DAY), at: iso(4 * MIN), views: [], refused: [{ file: "Big.json", why: "too-large" }, { file: "team.json", why: "invalid", field: "filter", rule: "names \"milestone\", which Tasks has no field for: it has lane, repository" }], more: 0, why: null, lastTry: { at: iso(MIN), why: "no-answer" } },
  proposals: [
    proposal("aaaaaaaaaaaaaaaa", spec("migration-lag", { layout: "matrix", source: "work", rows: "repository", cols: "lane", title: "Which part of the migration lags" }), { kind: "job", name: "gh-77c1" }),
    proposal("bbbbbbbbbbbbbbbb", spec("lag", { layout: "table", source: "work", filter: { lane: ["you", "work"] } }), { kind: "chat" }),
    proposal("cccccccccccccccc", spec("its-page", { layout: "table", source: "resident", filter: { resident: "triage" } }), { kind: "resident", name: "triage" }),
  ],
});
const stateSpecs = [...VIEW_STATE.proposals, ...VIEW_STATE.views].map((v) => v.spec);
const down = async () => ({ ...(await viewDeps({ runs: null, roadmap: null, page: null, spend: null, outcomes: null, snapshot: { work: { read: "unreadable", lanes: null, items: [], cards: null } } })) });
const quiet = async () => viewDeps({ empty: true, runs: [], roadmap: { current: null }, spend: [], outcomes: outcomesOf([]), page: "none" });
const oneOf = Object.values(VIEW_SPECS).map((list) => list[0]);

export const PROJECT_VIEW_DRAW = Object.freeze({
  ...Object.assign({}, ...Object.keys(VIEW_SPECS).map((source) => both(`views-${source}`, (role) => cards(source, role)))),
  ...both("views-default", (role) => page(role, [DEFAULT_VIEW_ENTRY.spec], (view) => [projectViewCard(DEFAULT_VIEW_ENTRY, view, { id: "v1" })])),
  ...both("views-proposed", (role) => page(role, stateSpecs, (view) => [projectViewProposals(VIEW_STATE, view), projectViewFilesHtml(VIEW_STATE, view), html`<div class="wf-card"><div class="wf-card__h"><h2>Shape</h2></div>${viewShapeHtml(VIEW_STATE.proposals[1].spec, view)}</div>`], { state: VIEW_STATE })),
  "views-empty.operator": async () => page("operator", oneOf.map((e) => e.spec), (view) => [...oneOf.map((e, i) => projectViewCard(e, view, { id: `v${i + 1}` })), projectViewProposals({ ...VIEW_STATE, proposals: [] }, view)], { deps: await quiet() }),
  "views-unread.operator": async () => page("operator", oneOf.map((e) => e.spec), (view) => [projectViewsSaid({ unread: true }), ...oneOf.map((e, i) => projectViewCard(e, view, { id: `v${i + 1}` })), projectViewProposals({ unread: true }, view)], { state: { unread: true }, deps: await down() }),
});
export const PROJECT_VIEW_PANEL_STATES = Object.freeze(Object.keys(PROJECT_VIEW_DRAW));
