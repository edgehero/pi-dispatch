import assert from "node:assert/strict";
import { goalsDeps } from "./goal-reads.mjs";
import { projectViewDigest } from "@edgehero/pi-dispatch/project-view-store";
import { agentReadProjection } from "../../src/agent-read.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { projectLoadsOf } from "../../src/loaded-words.mjs";
import { billingRecords } from "./loaded-samples.mjs";
import { answer, keptOf, listOf, skillMd } from "./skills-goldens.mjs";
import { active, tasksFleet, tasksSnapshot, TASKS_NOW, TESTS_MISSING } from "./task-goldens.mjs";
import { needsSnapshot } from "./needs-goldens.mjs";
import { pricing, run, spec } from "./project-view-goldens.mjs";
import { WEEK_ROWS, weekKept } from "./outcome-goldens.mjs";
import { spendPartOf } from "../../src/spend-data.mjs";
import { readProjectsSpend } from "../../src/project-view.mjs";
import { PROGRESS_OF, progressWorld } from "./progress-world.mjs";

// Issue #1363: the Projects list and a project's Overview, each a whole page drawn from what the page's own loader made of a
// deployment's reads (`loadPageData`), so a golden holds the loader, the roles' rules and the panels at once. Sample data: the
// WorkProjectsCalm and WorkProjectCalm cards' own projects.

export const PAGES_NOW = TASKS_NOW;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ago = (ms) => PAGES_NOW - ms;
const iso = (ms) => new Date(ago(ms)).toISOString();
const gh = (repo, n) => `github:acme/${repo}#${n}`;
const SESSIONS = Object.freeze({ operator: Object.freeze({ name: "ops", role: "operator" }), viewer: Object.freeze({ name: "watcher", role: "viewer" }), agent: Object.freeze({ name: "robot", role: "agent" }) });

const ROADMAP = (over = {}) => ({ mode: "keep", goals: "Stable exports first, then the billing launch.", hour: 6, nowLimit: 3, movesPerUpdate: 3, alone: ["reorder", "next-later", "add-later"], ...over });
const COUNCIL = (over = {}) => ({
  mode: "shadow", members: ["anthropic/claude-sonnet-5", "openai/gpt-6", "google/gemini-4-pro"].map((model) => ({ model })), rounds: 2, maxCostUsd: "0.50", dayUsd: "5.00", maxMinutes: 10,
  mandate: { classes: ["convention", "how-to", "decided", "scope"], gates: ["budget-raise"] }, notes: "Prefer the smallest change that settles it.", ...over,
});
export const PROJECTS = Object.freeze([
  { id: "api", progress: PROGRESS_OF.api, members: ["github:acme/api", "github:acme/api-docs"], goal: { name: "Stable exports", date: "2026-10-25" }, roadmap: ROADMAP(), council: COUNCIL() },
  { id: "web", progress: PROGRESS_OF.web, name: "Web app", members: ["github:acme/web"], goal: { name: "Stable exports", date: "2026-10-25" }, roadmap: ROADMAP({ mode: "advise", goals: null }) },
  { id: "billing", progress: PROGRESS_OF.billing, members: ["github:acme/billing", "/srv/billing"], goal: { name: "Billing launch", date: "2026-10-14" }, roadmap: ROADMAP({ mode: "drive", goals: null }), council: COUNCIL({ mode: "advise", notes: undefined }) },
  { id: "docs", members: ["github:acme/docs"] },
  { id: "ops", members: ["github:acme/ops"] },
]);
const TRIGGERS = Object.freeze([
  // A GitHub label rule names no repository: the file refuses one, and the app says where it is installed.
  { index: 0, type: "label", name: "Fix api issues", forge: "github", any: ["pi:fix"], flow: "fix", resume: true, review: { flow: "review" } },
  { index: 1, type: "label", name: "Triage new api issues", forge: "github", any: ["pi:triage"], flow: "triage" },
  { index: 2, type: "comment", phrase: "@pi", forge: "github", flow: "fix" },
  { index: 3, id: "roadmap-api", type: "cron", pattern: "0 6 * * *", forge: "github", repository: "acme/api", flow: "roadmap", roadmap: "api" },
]);

/** A roadmap in force: `lanes` of issue numbers in `repo`, a forecast of three days each from today, and what blocks what. */
function roadmapOf(repo, { now = [], next = [], later = [], blocked = {}, forecast = true }) {
  const refs = [...now, ...next, ...later];
  const day = (n) => new Date(PAGES_NOW + n * DAY).toISOString().slice(0, 10);
  const item = (n) => ({ ref: gh(repo, n), member: `github:acme/${repo}`, kind: "issue", draft: false, updatedAt: ago(HOUR), blockedBy: (blocked[n] ?? []).map((x) => (typeof x === "string" ? x : gh(repo, x))) });
  return {
    current: { id: "3f9a0c1d2e4b5a67", at: iso(2 * HOUR), roadmap: { version: 1, project: repo, lanes: { now: now.map((n) => gh(repo, n)), next: next.map((n) => gh(repo, n)), later: later.map((n) => gh(repo, n)), notPlanned: [] }, why: {}, forecast: forecast ? Object.fromEntries([...now, ...next].map((n, i) => [gh(repo, n), { start: day(i), days: 3 }])) : {}, dependsOn: {} } },
    proposal: null, pins: {}, last: { at: iso(2 * HOUR), outcome: "applied", reason: null }, log: [],
    facts: { at: iso(2 * HOUR), cut: false, repos: [{ member: `github:acme/${repo}`, state: "read", done: "read" }], items: refs.map(item), done: repo === "api" ? [153, 155, 157].map((n, i) => ({ ref: gh(repo, n), member: `github:acme/${repo}`, kind: "issue", createdAt: ago(20 * DAY), closedAt: ago((i + 1) * DAY), reason: "completed", entered: ago(9 * DAY) })) : [] },
  };
}
export const ROADMAPS = Object.freeze({
  api: roadmapOf("api", { now: [131, 158], next: [163], later: [97], blocked: { 163: [131] } }),
  web: roadmapOf("web", { now: [520], next: [415], later: [21], blocked: { 415: [gh("api", 131)] } }),
  billing: roadmapOf("billing", { now: [261], next: [260, 270], forecast: false }),
});

const target = (id, over) => ({ id, measure: "open-items", repo: "github:acme/api", label: null, probe: null, max: null, min: null, state: "met", value: 0, atLeast: false, valueAt: ago(12 * MIN), at: ago(12 * MIN), offSince: null, unknown: null, issues: [], ...over });
export const HEALTH = Object.freeze({
  sources: [
    { source: "api-health", project: "api", intervalMinutes: 30, targets: [
      target("main-green", { measure: "ci-red-hours", max: 4, state: "off", value: 6.2, offSince: ago(6.2 * HOUR), issues: [{ repo: "github:acme/api", number: 171, state: "open" }] }),
      target("security", { label: "security", max: 0 }),
      target("oldest-bug", { measure: "oldest-open-days", label: "bug", max: 14, value: 9 }),
      target("p95", { measure: "probe", repo: null, probe: "api-p95", max: 400, state: "unknown", value: 310, valueAt: ago(5 * HOUR), at: ago(12 * MIN), unknown: { reason: "probe-timeout", since: ago(3 * HOUR) } }),
    ] },
    { source: "web-health", project: "web", intervalMinutes: 60, targets: [target("web-green", { measure: "ci-red-hours", repo: "github:acme/web", max: 4 }), target("web-bugs", { repo: "github:acme/web", label: "bug", max: 5, value: 3 })] },
  ],
  projects: { api: { repair: { triggers: [0], count: 5, matched: 4, bar: { met: false }, compared: [
    ...[1, 2, 3, 4].map((n) => ({ at: ago(n * DAY), jobId: `gh-r${n}`, started: gh("api", 160 + n), would: gh("api", 160 + n), same: true })), { at: ago(5 * DAY), jobId: "gh-r5", started: gh("api", 166), would: null, same: false },
  ], verdicts: [{ at: ago(6 * HOUR), issue: gh("api", 171), source: "api-health", target: "main-green", would: true, reason: "would-start", trigger: 0 }] } }, web: { repair: null } },
  probes: [],
});

const group = (key, over) => ({ key, pullRequests: 0, merged: 0, closedUnmerged: 0, open: 0, firstPass: 0, firstPassUnknown: 0, firstPassShare: null, timeToMergeMs: null, timeToMergeUnknown: 0, costPerMergedMicros: null, costUnknown: 0, costInDoubt: 0, reverted: 0, afterUnknown: 0, partial: false, reasons: [], ...over });
export const OUTCOMES = Object.freeze({
  state: "ready", coverage: { partial: false, reasons: [] }, rows: [], pulls: [],
  groups: { project: [
    group("api", { pullRequests: 27, merged: 23, closedUnmerged: 1, open: 3, firstPass: 18, firstPassShare: 0.78, timeToMergeMs: 5 * HOUR, costPerMergedMicros: 1_400_000, costUnknown: 2 }),
    group("web", { pullRequests: 12, merged: 11, open: 1, firstPassShare: 0.64, timeToMergeMs: 9 * HOUR, costPerMergedMicros: 2_120_000 }),
    group("billing", { pullRequests: 6, merged: 4, open: 2, firstPassShare: 0.5, timeToMergeMs: 26 * HOUR, costUnknown: 4 }),
  ] },
});
export const SPLIT = Object.freeze({
  window: "week", totalMicros: 100_000_000, floors: { api: 10_000_000 },
  // The ledger's own count: what a run still holds is in it (`HOLDS`).
  spend: { projects: { api: 12_400_000, web: 18_920_000, billing: 23_100_000, docs: 0, ops: 0 } },
  state: { allocations: { api: 40_000_000, web: 30_000_000, billing: 25_000_000, docs: 5_000_000 }, weights: { api: 3, web: 2, billing: 2, docs: 1 } },
});
/** What the runs that go hold, by run, as each machine says it of its own. */
const HOLDS = Object.freeze({ "gh-91c3": 1_000_000, "gh-b3d7": 1_000_000 });
/** A machine's own list of what it runs, each with what it holds. */
export const withHolds = (hosts, holds = HOLDS) => (hosts ?? []).map((h) => ({ ...h, jobs: JSON.stringify((h.jobs ?? []).map((j) => ({ ...j, h: holds[j.id] ?? 0, ha: j.at }))) }));
/** A run's record that cost `usd`, as its machine wrote it. */
export const paidRun = (jobId, project, usd, over = {}) => ({ ...run(1, { jobId, project, target: `acme/${project}#1` }), startedAt: iso(2 * HOUR), endedAt: iso(HOUR), usage: undefined, tokens: { cost: usd, metered: true }, ...over });
/** The runs a deployment kept: this machine's files, and what the fleet's mirror has of every machine. */
export const RUNS_READ = Object.freeze({ files: [], fleet: { runs: [], incomplete: false } });

const NOTE = Object.freeze({ id: "n1a2b3c4d5e6f708", project: "api", title: "Export tests run on a fake exporter", text: "Run the export tests against the fake exporter; the real one needs the staging key.", sources: [{ path: "test/exports/README.md" }], runId: "gh-a90d", at: iso(2 * HOUR) });
export const KNOWLEDGE = Object.freeze({ counts: [{ project: "api", answers: 14, reconfirm: 2, notes: 2, unreadable: 0 }], proposals: [NOTE, { ...NOTE, id: "n9a2b3c4d5e6f701", title: "Another", text: "Another note." }] });

const kept = (id, over, more) => { const s = spec(id, over); return { id, spec: s, by: { kind: "person", name: "sam" }, at: iso(3 * DAY), digest: projectViewDigest(s), ...more }; };
export const API_VIEWS = Object.freeze({
  views: [kept("exports-migration", { layout: "table", source: "work", groupBy: "repository", title: "Exports migration" }), kept("cost-by-skill", { layout: "table", source: "outcomes", title: "What each skill delivered" })],
  covered: [], default: null, missingDefault: null, repository: null, files: null,
  proposals: [{ key: "aaaaaaaaaaaaaaaa", ...kept("which-part-lags", { layout: "matrix", source: "work", rows: "repository", cols: "lane", title: "Which part lags" }, { by: { kind: "chat" }, at: iso(2 * HOUR) }) }],
});

/** The project opens with a page a run drew and a person adopted (issue #1329). */
const API_CUSTOM = Object.freeze({ ...API_VIEWS, default: "release-map", views: [kept("release-map", { layout: "custom", source: "work", title: "The way to the release", page: { run: "gh-77c1", name: "map.html", sha256: "5".repeat(64) } }, { by: { kind: "job", name: "gh-77c1" }, adoptedBy: { kind: "person", name: "sam" } }), ...API_VIEWS.views] });

const SKILLS = Object.freeze({
  ".pi/skills/fix/SKILL.md": skillMd("fix", "Fix an issue.", [["reproduce", "Reproduce it"], ["fix", "Fix it"], ["test", "Run the tests"]]),
  ".pi/skills/triage/SKILL.md": skillMd("triage", "Sort a new issue."),
});
const recent = (jobId, target_, outcome, back, micros, over = {}) => ({ jobId, target: target_, outcome, at: ago(back), micros, costFloor: false, note: null, what: null, ...over });
export const PROJECT_READ = Object.freeze({
  id: "api", state: "ready", now: PAGES_NOW, file: "projects.json", project: { id: "api", name: null }, historyIncomplete: false,
  members: [{ label: "github:acme/api", local: false, count: 18, last: null }, { label: "github:acme/api-docs", local: false, count: 2, last: null }],
  allocation: { window: "week", shareMicros: 40_000_000, totalMicros: 100_000_000, floorMicros: 10_000_000, weight: 3, totalWeight: 8, refused: 0, unset: false, problem: null, split: { id: "3f9a1c", writer: "portfolio-job", appliedAt: iso(4 * HOUR), validUntil: null } },
  recent: [
    recent("gh-7b21", "acme/api#131", "awaiting-input", HOUR, 310_000), recent("gh-c41e", "acme/api#131", "completed", HOUR + 5 * MIN, 90_000, { what: "council" }), recent("gh-r7a1", "acme/api", "completed", 3 * HOUR, 120_000, { what: "roadmap" }),
    recent("gh-a90d", "acme/api#158", "completed", 5 * HOUR, 1_240_000), recent("gh-99aa", "acme/api#157", "failed", 26 * HOUR, null, { reason: "idle" }),
  ],
  totalRuns: 63, runs24h: { total: 4, counts: {}, inLine: 1, worst: null }, limits: [{ index: 0, scope: "project:api", dailyUsd: "20" }], limitsUnreadable: false,
  bundleKnown: true, bundle: { id: "api", profile: "op", format: "dotenv", optedOut: [], forkReviews: false, last: { jobId: "gh-a90d", at: iso(5 * HOUR), variables: ["DB_URL", "EXPORT_KEY", "SENTRY_DSN"] } }, loads: projectLoadsOf(billingRecords()), triggers: [], triggersKnown: true,
});

/** A triggers file whose one always-on entry is the Assistant, as the snapshot holds it. */
export const WITH_ASSISTANT = Object.freeze({ state: "read", unreadable: null, rows: [{ name: "fleet-chat", entry: { worker: "mini1", venue: "local", side: "model", models: [], dayHoldMicros: 3_000_000, restart: { maxRestarts: 5, withinMinutes: 10 }, console: true }, status: { state: "running", reason: null, host: "mini1", at: ago(0), heartbeatAgeMs: 1000, restarts: 0 }, paused: null, lease: { generation: 1, host: "mini1" }, segments: [], elsewhere: null }] });

/** A deployment as both pages' loads read it. Each read may be replaced; one that is `null` answers as a read that failed. */
export async function projectDeps({ projects = PROJECTS, triggers = TRIGGERS, tasks = {}, over = {}, health = HEALTH, outcomes = OUTCOMES, split = SPLIT, knowledge = KNOWLEDGE, parts = {}, views = API_VIEWS, goals = {}, story = {}, roadmaps = ROADMAPS, read = PROJECT_READ, runs = RUNS_READ, tally = { would: 10, agreed: 9 }, day = [["would-settle"], ["split"]], skills = keptOf({ repositories: { "github:acme/api": answer("github:acme/api", listOf(SKILLS)), "github:acme/api-docs": answer("github:acme/api-docs", listOf({})) } }), decisions = { rows: [{ project: "api", open: 6 }] }, asks = () => [], titles, settled = { settled: [] }, now = PAGES_NOW } = {}) {
  const at = await tasksSnapshot(tasks);
  const snapshot = { ...at, recordsWhole: true, projects: { projects }, triggers: { triggers }, goalDecisions: decisions, residents: WITH_ASSISTANT, ...over };
  if (snapshot.hostBudgets?.some((h) => Array.isArray(h.jobs))) snapshot.hostBudgets = withHolds(snapshot.hostBudgets);
  // What each project paid is one read for both pages, the console's own over these answers: neither has amounts of its own to agree with.
  const refused = () => { throw new Error("no answer"); };
  const spendOf = (ids, seen = snapshot) => readProjectsSpend({ ids, snapshot: seen, paths: { envelopeFile: "/op/envelope.json" }, now, pricing, reads: { subscriptions: () => ({ subscriptions: [] }), scan: () => runs?.files ?? refused(), fleetRuns: () => runs?.fleet ?? refused(), allocation: () => split ?? refused() } });
  const fleet = tasksFleet(snapshot, titles === undefined ? {} : { titles });
  const roadmapRead = (id) => (roadmaps === null ? { unreadable: "timeout" } : roadmaps[id] ?? { current: null, proposal: null, pins: {}, last: null, log: [], facts: null });
  return {
    now: () => now, deployment: { folder: "pi-dispatch" }, scheduleZones: async (crons) => Object.fromEntries(crons.map((t) => [t.id, { zone: "UTC" }])),
    fleet: {
      ...fleet,
      health: async () => (health === null ? { unread: "store-unreadable" } : health),
      skills: { read: async () => skills },
      settledAnswers: { project: async () => { if (settled === null) throw new Error("no answer"); return settled; } },
      councils: { tallyOf: async (entry) => { if (tally === null) throw new Error("no answer"); return entry.id === "api" ? tally : { would: 0, agreed: 0 }; }, standingOf: async () => null, ofProject: async () => { if (day === null) throw new Error("no answer"); return { rows: day.map((outcomes_) => ({ outcomes: outcomes_, endedAt: now - HOUR })) }; }, ofRows: async () => new Map(), ofRoadmap: async () => new Map() },
    },
    // Issue #1668: the card's parts, week by week; `parts: null` a store that did not answer.
    projectProgress: progressWorld({ now, projects, ...parts }),
    // Issue #1674: every goal, over the same projects and roadmaps.
    goals: roadmaps === null ? { shown: async () => ({ unreadable: "timeout" }) } : goalsDeps({ projects, roadmaps: roadmapRead, now, ...goals }, story),
    knowledge: { read: async (ask) => { if (knowledge === null) throw new Error("no answer"); return typeof knowledge === "function" ? knowledge(ask) : knowledge; } },
    // Issue #1572: last week as the WorkOutcomesCalm card has it for api, and a week nobody counted yet for the others.
    ...(outcomes !== null && { weeks: { lastOf: async (ids) => new Map(ids.map((id) => [id, id === "api" ? weekKept(WEEK_ROWS[3]) : null])) } }),
    projectOutcomes: async () => outcomes, projectsSpend: async (ids, seen) => spendOf(ids, seen),
    projectSpend: async (id) => ({ parts: [1, 2].map((n) => spendPartOf(run(n, { project: id }), { subscriptions: [], pricing })), newer: 0 }),
    projectViews: { read: async () => (views === null ? { unread: true } : views) }, artifactSettings: () => ({ renderHtml: true, scripts: true, customViews: true }),
    projectOverview: async (id) => (read === null ? { id, state: "unreadable", problem: "The projects file could not be read." } : typeof read === "function" ? read(id) : { spend: (await spendOf([id])).projects[id], ...read, id, project: { id, name: projects.find((p) => p.id === id)?.name ?? null } }),
    roadmap: { decisions: async (ids) => ({ rows: ids.map((project) => ({ project, open: asks(project), decided: [] })) }), read: async (id) => roadmapRead(id), readAll: async (ids) => (roadmaps === null ? { unreadable: "timeout" } : { rows: ids.map((id) => ({ project: id, read: roadmapRead(id) })) }) },
  };
}

/** The whole page `name` for `role`, each panel its stream sends checked to be the page's own. */
export async function drawProjectPage(name, { role = "operator", readOnly = false, query = "", deps = null, live = false, data: change = (d) => d, ...rest } = {}) {
  const parsed = parsePageQuery(name, new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const loaded = change(await loadPageData(name, parsed.query, deps ?? (await projectDeps(rest)), live ? { live: true, readOnly } : { role, readOnly }));
  const ctx = { query: parsed.query, session: SESSIONS[role], data: role === "agent" && live ? agentReadProjection(loaded) : loaded, readOnly, theme: null, flash: null, maxStreams: 4 };
  const page = await renderPage(name, ctx);
  if (page.status === 200) for (const { id, html } of await pagePanels(name, ctx)) assert.ok(String(page.html).includes(`id="${id}" data-panel>${html}</`), `${name}: panel ${id}`);
  return { status: page.status, html: String(page.html), data: loaded };
}
/** Each panel of the page's live stream for an operator, by id, its times left out as the stream leaves them out of a panel's digest. */
export async function livePanels(name, qs, deps) {
  const { query } = parsePageQuery(name, new URLSearchParams(qs));
  const panels = await pagePanels(name, { query, session: SESSIONS.operator, data: await loadPageData(name, query, deps, { live: true }), readOnly: false, theme: null, flash: null, maxStreams: 4 });
  return Object.fromEntries(panels.map((p) => [p.id, String(p.html).replace(/(<time\b[^>]*\bdatetime="[^"]*"[^>]*>)[^<]*(?=<\/time>)/g, "$1")]));
}
const draw = (name, opts) => async () => { const got = await drawProjectPage(name, opts); assert.equal(got.status, 200); return got.html; };

// ---- the states -----------------------------------------------------------------------------------------------------------------

const LONG = "a-project-of-thirty-two-letters1";
const LONG_MEMBER = "github:northwind-platform-and-exports/checkout-api-gateway-service-for-every-region";
const LONG_PROJECTS = [
  { id: LONG, name: "The checkout and export platform of every region we sell in, with its documentation and its tools", members: [LONG_MEMBER, `${LONG_MEMBER}-docs`, "gitlab:northwind-platform/tools/exports/checkout", "github:acme/web", "/srv/checkout"], goal: { name: "Every account can export what it owns, in every region, before the auditors come back in the autumn", date: "2027-06-30" }, roadmap: ROADMAP({ mode: "drive" }), council: COUNCIL() },
  ...PROJECTS.slice(1, 3),
];
/** Thirty projects, each with a goal, a roadmap and a council of its own. */
export const MANY_PROJECTS = Object.freeze(Array.from({ length: 30 }, (_, i) => ({ id: `team-${i + 1}`, members: [i === 0 ? "github:acme/web" : i === 1 ? "github:acme/api" : `github:acme/team-${i + 1}`], ...(i % 3 === 0 ? { goal: { name: `Goal ${i + 1}`, date: `2027-0${1 + (i % 6)}-15` } } : {}), ...(i % 2 === 0 ? { roadmap: ROADMAP() } : {}), ...(i % 4 === 0 ? { council: COUNCIL() } : {}) })));
const NOTHING = Object.freeze({
  projects: [{ id: "api", members: ["github:acme/api"] }], triggers: [], tasks: { list: [], running: [], waiting: [], parked: [] }, health: { sources: [], projects: {}, probes: [] }, outcomes: { ...OUTCOMES, groups: { project: [] } }, split: { unset: true },
  knowledge: { counts: [{ project: "api", answers: 0, reconfirm: 0, notes: 0 }], proposals: [] }, views: { views: [], covered: [], default: null, missingDefault: null, repository: null, files: null, proposals: [] }, roadmaps: {}, decisions: { rows: [] },
  read: { ...PROJECT_READ, allocation: { ...PROJECT_READ.allocation, unset: true, split: null, shareMicros: null }, recent: [], totalRuns: 0, limits: [], bundle: null, loads: projectLoadsOf([]) },
});
export const asked = (jobId, project, over) => ({ jobId, project, kind: "local", target: "local:site", reason: "awaiting-input", askedAt: ago(HOUR), waitingSince: ago(HOUR), question: { id: jobId, text: "Which one?" }, ...over });
const BESIDE = Object.freeze({
  split: { unset: true }, runs: { files: [paidRun("gh-m1", "api", 3)], fleet: { runs: [paidRun("gh-m2", "web", 12, { host: "mini2" })], incomplete: true } }, over: { hostBudgets: [{ name: "mini2" }] },
  tasks: { running: [], waiting: [{ project: "ops", jobId: "gh-l1", state: "waiting", kind: "local", item: null, queuedAt: ago(20 * MIN) }], parked: [asked("gh-q1", "ops"), asked("gh-q2", "ops"), asked("gh-q3", "api", { kind: "github", target: "acme/api#131", council: { id: "c1", state: "queued", at: ago(20_000) } })] },
});
/** Everything Needs you's story holds (`needsSnapshot`), with a failing machine, and a request more that api's council has: what Across projects counts. */
export async function everythingOver(over = {}) {
  const s = await needsSnapshot();
  const { projects, triggers, ...rest } = s;
  const doctor = { hosts: [{ name: "mini2", at: ago(4 * MIN), ageMs: 4 * MIN, counts: { ok: 20, warn: 1, fail: 1 }, checks: [{ id: "runtime.docker", level: "fail", label: "Docker does not answer", fix: "start Docker on mini2" }] }], more: 0 };
  return { ...rest, doctor, parked: [...s.parked, asked("gh-c9", "api", { kind: "github", target: "acme/api#165", council: { id: "c9".padEnd(64, "0"), state: "queued", outcomes: [], at: ago(20_000), startedAt: null } })], ...over };
}
const everything = (opts = {}) => async () => { const got = await drawProjectPage("projects", { ...opts, over: await everythingOver(opts.over) }); assert.equal(got.status, 200); return got.html; };
const DOWN = Object.freeze({ parts: { down: true }, health: null, outcomes: null, split: null, knowledge: null, views: null, roadmaps: null, read: null, tally: null, day: null, decisions: { unreadable: "timeout" }, over: { work: { read: "unreadable", lanes: null, items: [], cards: null }, waiting: { rows: [], unreachable: "timeout" }, parked: [], parkedUnreachable: "timeout" } });
const all = (name, over = {}) => Object.fromEntries(Object.keys(SESSIONS).filter((role) => role !== "agent").map((role) => [role, draw(name, { role, ...over })]));
const both = (key, name, over) => Object.fromEntries(Object.entries(all(name, over)).map(([role, of]) => [`${key}.${role}`, of]));
/** What the goal of api waits for a person to decide, in the words an operator's load has of it. */
export const API_ASKS = (project) => (project !== "api" ? [] : ["Do old exports stay for a year?", "Which address may a customer export to?"].map((question, i) => ({ id: `D${i + 1}`, question, why: "Two tasks stand on it.", choices: [{ label: "Yes" }, { label: "No" }], unblocks: [`github:acme/api#${163 + i}`] })));
const API = Object.freeze({ query: "id=api", decisions: { rows: [{ project: "api", open: 2 }] }, asks: API_ASKS });

export const PROJECT_PAGE_DRAW = Object.freeze({
  ...both("projects-cards", "projects"),
  "projects-cards-read-only.operator": draw("projects", { readOnly: true }),
  // Requests and a job in line of runs that are no task on a board, one a council has for now, no budget, and a second machine whose list was not read.
  "projects-beside.operator": draw("projects", BESIDE),
  "projects-beside.viewer": draw("projects", { ...BESIDE, role: "viewer" }),
  // Everything Needs you counts, beside what a council has: questions, approvals, a failed job, a roadmap, a machine, a subscription, an always-on automation.
  "projects-everything.operator": everything(),
  "projects-everything.viewer": everything({ role: "viewer" }),
  // The same with the failed jobs and the councils not read: at least, and the request the council had is a person's.
  "projects-everything-unread.operator": everything({ over: { failed: { rows: [], more: 0, unreachable: "timeout" }, councilsUnreachable: true, parked: [asked("gh-c9", "api", { kind: "github", target: "acme/api#165" })] } }),
  // New project has a page of its own (#1708).
  "project-new.operator": draw("project-new"),
  "project-new-read-only.operator": draw("project-new", { readOnly: true }),
  "projects-none.operator": draw("projects", { projects: [], tasks: NOTHING.tasks, triggers: [], decisions: { rows: [] } }),
  "projects-none.viewer": draw("projects", { role: "viewer", projects: [], tasks: NOTHING.tasks, triggers: [], decisions: { rows: [] } }),
  "projects-one.operator": draw("projects", NOTHING),
  "projects-many.operator": draw("projects", { projects: MANY_PROJECTS, roadmaps: { "team-1": ROADMAPS.web }, health: { sources: [], projects: {}, probes: [] } }),
  "projects-long.operator": draw("projects", { projects: LONG_PROJECTS }),
  "projects-unread.operator": draw("projects", DOWN),
  "projects-unread.viewer": draw("projects", { ...DOWN, role: "viewer" }),
  ...both("project-overview", "project-home", API),
  ...both("project-overview-custom", "project-home", { ...API, views: API_CUSTOM }),
  "project-overview-agent.viewer": draw("project-home", { ...API, role: "agent" }),
  "projects-cards-agent.viewer": draw("projects", { role: "agent" }),
  "project-overview-read-only.operator": draw("project-home", { ...API, readOnly: true }),
  ...both("project-overview-empty", "project-home", { ...API, ...NOTHING }),
  ...both("project-overview-unread", "project-home", { ...API, ...DOWN }),
  "project-overview-long.operator": draw("project-home", { projects: LONG_PROJECTS, query: `id=${LONG}`, tasks: { list: TESTS_MISSING, running: [active("gh-b2c7", "acme/web#722", LONG, ago(4 * MIN))], waiting: [], parked: [] }, health: { sources: [{ source: "s", project: LONG, intervalMinutes: 5, targets: [target("open", { repo: LONG_MEMBER, label: "a label that a repository spells out in full so that nobody can mistake it for another", max: 10, state: "off", value: 41, offSince: ago(9 * DAY), issues: [{ repo: LONG_MEMBER, number: 12345, state: "open" }] })] }], projects: {}, probes: [] }, read: { ...PROJECT_READ, recent: [recent("repeat:nightly-checkout-exports-in-every-region:1791300000000", "northwind-platform-and-exports/checkout-api-gateway-service-for-every-region#12345", "failed", HOUR, 9_000_000)] } }),
  // Many automations, runs and views, and the view the project chose in the board's place.
  "project-overview-many.operator": draw("project-home", { ...API, triggers: [...TRIGGERS, ...Array.from({ length: 12 }, (_, i) => ({ index: 4 + i, type: "label", name: `Rule ${i + 1}`, forge: "github", any: [`pi:rule-${i + 1}`], flow: "fix", ...(i === 0 ? { off: true } : {}), ...(i === 1 ? { mergeGrant: { mode: "merge" } } : {}) }))], views: { ...API_VIEWS, default: "exports-migration", views: [...API_VIEWS.views, ...Array.from({ length: 9 }, (_, i) => kept(`view-${i + 1}`, { layout: "counts", source: "work", title: `View ${i + 1}` }))] } }),
});
export const PROJECT_PAGE_STATES = Object.freeze(Object.keys(PROJECT_PAGE_DRAW));
