import assert from "node:assert/strict";
import { workAliasKey, workDueKey, workDueMember, workFactsKey } from "@edgehero/pi-dispatch/work-record";
import { agentReadProjection } from "../../src/agent-read.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { readWorkLanes } from "../../src/work-view.mjs";
import { goalsDeps } from "./goal-reads.mjs";
import { LATE, taskTimesOf } from "./task-times-goldens.mjs";

// Tasks (issue #1357, the WorkTasksCalm card) in the states no seeded deployment holds at once: the card's own board with
// web#520 open, as an operator and a viewer read it; the list; nothing in flight; a filter that leaves none; a lane of many
// tasks with the longest names and titles; every way a pull request needs a person; a task in line opened; a task that
// left the board; a read in part, none at all and no titles; a console that takes no changes. Each is drawn by the page's
// own load over a canned fleet, and its lanes by the real read (`readWorkLanes`) over canned facts, so what puts a card in
// a lane here is what puts it there in a deployment.

export const TASKS_NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const MIN = 60_000;
const HOUR = 60 * MIN;
const ago = (ms) => TASKS_NOW - ms;
const gh = (repo, n) => `github:acme/${repo}#${n}`;
const PROJECTS = Object.freeze(["api", "web", "billing", "docs", "ops"]);
const QUESTION_ID = "a".repeat(64);
const APPROVAL_ID = "b".repeat(64);
const DOCS_ID = "c".repeat(64);
const RESIDENT_ID = "d".repeat(64);

/** An item's lane facts as the worker writes them; `over` sets what it is about. */
const facts = (item, project, over = {}) => ({ v: 1, item, type: "issue", project, pr: null, checks: null, review: null, mergeable: null, measured: true, gate: null, itemState: "open", closedAt: null, look: null, runs: 1, lastRunAt: ago(2 * HOUR), last: { runId: `gh-${item.split("#")[1]}`, flow: "fix", triggerIndex: 1, cause: "start", outcome: "completed", reason: "ok", final: true }, spentMicros: 0, since: ago(5 * HOUR), lookedAt: ago(4 * MIN), ...over });
const pr = (number, over = {}) => ({ number, state: "open", draft: false, ours: true, closedAt: null, movedAt: ago(HOUR), ...over });
const checks = (state, passed, failed, pending) => ({ state, unit: "check", passed, failed, pending });

/** The card's tasks with a record: in review, ready, done. */
const CARD_FACTS = Object.freeze([
  facts(gh("api", 158), "api", { pr: pr(162, { ours: false, movedAt: ago(3 * HOUR) }), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", last: null }),
  facts(gh("web", 521), "web", { pr: pr(529, { movedAt: ago(18 * MIN) }), checks: checks("pending", 4, 0, 5), review: "none", mergeable: "clean", spentMicros: 640_000 }),
  facts(gh("api", 168), "api", { pr: pr(172), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", spentMicros: 1_940_000 }),
  facts(gh("web", 516), "web", { pr: pr(523, { movedAt: ago(52 * MIN) }), checks: checks("passed", 9, 0, 0), review: "approved", mergeable: "clean", spentMicros: 710_000 }),
  ...[[157, 260, 220_000], [155, 300, 340_000], [153, 400, 180_000]].map(([n, m, micros]) => facts(gh("api", n), "api", { pr: pr(n + 3, { state: "merged", closedAt: ago(m * MIN) }), checks: checks("passed", 9, 0, 0), review: "approved", itemState: "closed", closedAt: ago(m * MIN), closedAs: "completed", spentMicros: micros })),
  ...[[512, 180, 850_000], [509, 420, 410_000]].map(([n, m, micros]) => facts(gh("web", n), "web", { pr: pr(n + 3, { state: "merged", closedAt: ago(m * MIN) }), checks: checks("passed", 9, 0, 0), review: "approved", itemState: "closed", closedAt: ago(m * MIN), closedAs: "completed", spentMicros: micros })),
  facts(gh("docs", 80), "docs", { itemState: "closed", closedAt: ago(500 * MIN) }),
  facts(gh("api", 165), "api", { pr: pr(167, { movedAt: ago(20 * MIN) }), checks: checks("failed", 7, 2, 0), review: "none", mergeable: "clean", spentMicros: 900_000, followUp: { word: "held", why: "in-flight", cause: "checks", try: 1, of: 3 } }),
  facts(gh("api", 131), "api", { spentMicros: 120_000 }),
  facts(gh("web", 415), "web", { spentMicros: 4_710_000 }),
  facts(gh("docs", 88), "docs", { spentMicros: 80_000 }),
  facts(gh("billing", 260), "billing", { spentMicros: 0, lastRunAt: ago(9 * MIN), last: { runId: "gh-e9a0", flow: "fix", triggerIndex: 1, cause: "start", outcome: "policy", reason: "egress-proxy-stopped", final: true } }),
]);

const TITLES = Object.freeze({
  [gh("api", 163)]: "Retry exports on HTTP 429",
  [gh("web", 433)]: "New checkout tests",
  [gh("ops", 12)]: "Tidy the site folder",
  [gh("web", 520)]: "Date format for exports",
  [gh("billing", 261)]: "Usage metering for exports",
  [gh("api", 165)]: "Clear error for expired keys",
  [gh("api", 131)]: "Export limit: per API key or per account?",
  [gh("web", 415)]: "Finish the browser tests",
  [gh("docs", 88)]: "Move the changelog",
  [gh("billing", 260)]: "Round refunds to the cent",
  [gh("api", 158)]: "Rotate the staging key",
  [gh("web", 521)]: "Empty state when an export is empty",
  [gh("api", 168)]: "Export filters, in the API and the page",
  [gh("web", 516)]: "Sort exports by date",
  [gh("api", 157)]: "Page the export list",
});

export const active = (jobId, target, project, startedAt, over = {}) => ({ jobId, queue: "pi-jobs", startedAt, host: "mini1", project, kind: "github", target, progress: null, ...over });
const CARD_ACTIVE = Object.freeze([
  active("gh-b3d7", "acme/billing#261", "billing", ago(41 * MIN)),
  active("gh-8d14", "acme/web#520", "web", ago(14 * MIN), { steer: true, steerOpen: true, inbox: [] }),
  // Its own pull request went red: the job sent back to it (#1309 part 3), with what it carries.
  active("gh-91c3", "acme/api#165", "api", ago(3 * MIN), { host: "mini2", followUp: { cause: "checks", try: 1, of: 3, checks: 2 } }),
]);

/** A running job's whole progress; `phases` pi's own, or a skill's declared steps as the run's steps key holds them. */
const progress = (over) => ({ v: 1, turn: 6, steps: 24, failed: 0, interrupted: 0, running: [{ tool: "bash", since: ago(20_000) }], recent: [], phase: null, phases: [], note: null, prior: null, startedAt: ago(14 * MIN), updatedAt: ago(5_000), ended: false, outcome: null, ...over });
const declared = (skill, names, last, notes = []) => ({ phase: { index: last, done: null, total: null }, phases: names, skillSteps: { skill, source: "repository", commit: `9c1e2f4${"0".repeat(33)}`, steps: names.map((name, i) => ({ id: `step-${i + 1}`, name })), reported: true, reached: Array.from({ length: last + 1 }, (_, i) => i), last }, stepNotes: notes });
const CARD_PROGRESS = Object.freeze({
  "gh-8d14": progress(declared("frontend-fix", ["Read the issue and the code", "Reproduce it in a browser", "Change the code", "Run the browser tests", "Open the pull request"], 2, [{ step: 1, note: "Reproduced: dates in exports use the server's locale" }, { step: 2, note: "Changing the date formatter" }])),
  "gh-b3d7": progress(declared("metering", ["Read the issue", "Find the meter", "Change the code", "Run the tests", "Open the pull request"], 3, [{ step: 3, note: "Running the tests" }])),
  "gh-91c3": progress({ phase: { index: 0, done: null, total: null }, phases: ["Fix the checks", "Push", "Say what changed"], note: "Reading what the tests say" }),
});

export const waitRow = (over) => ({ queue: "pi-jobs", state: "delayed", bucket: "none", why: null, known: false, dueAt: TASKS_NOW + 5_000, queuedAt: ago(10 * MIN), recordedAt: TASKS_NOW, untilAt: null, project: null, projectFrom: null, host: null, holder: null, endpoint: null, budgetWhy: null, trigger: null, attempt: null, attempts: null, attemptsMade: 0, stalled: 0, kind: "github", item: null, recovery: false, schedulerNext: false, held: null, ...over });
const CARD_WAITING = Object.freeze([
  waitRow({ jobId: "gh-c9e1", item: gh("api", 163), project: "api", state: "waiting", bucket: "slot", queuedAt: ago(4 * MIN) }),
  waitRow({ jobId: "gh-d4f0", item: gh("web", 433), project: "web", bucket: "run", why: "chained", known: true, holder: "gh-7b21", queuedAt: ago(HOUR) }),
  waitRow({ jobId: "gh-77c3", item: gh("ops", 12), project: "ops", bucket: "check", why: "deferred-start", known: true, dueAt: Date.UTC(2026, 9, 9, 3), untilAt: Date.UTC(2026, 9, 9, 3), queuedAt: ago(30_000), held: { since: ago(30_000), label: "", checks: 0, after: Date.UTC(2026, 9, 9, 3), answers: [], from: null } }),
]);
const waitingOf = (rows) => ({ at: TASKS_NOW, rows, scheduled: [], byBucket: {}, byQueue: [{ queue: "pi-jobs", inLine: rows.length, scheduled: 0, truncated: false }], truncated: false });

const CARD_PARKED = Object.freeze([
  { target: "acme/api#131", kind: "github", jobId: "gh-2f6a", project: "api", parkedAt: ago(26 * MIN), ageMs: 26 * MIN, answered: false, chainCount: null, pendingScan: { jobId: null },
    question: { id: QUESTION_ID, state: "open", mode: "resume", cue: "decision", cueWords: "Needs a decision", options: "choice", choiceKeys: ["per-key", "per-account"], generation: 1, askCount: 1 }, request: { priority: "blocking", blocks: 2, choices: 2, details: 3, links: 3 } },
  { target: "acme/web#415", kind: "github", jobId: "gh-7b21", project: "web", parkedAt: ago(12 * MIN), ageMs: 12 * MIN, answered: false, chainCount: null, pendingScan: { jobId: null },
    reason: "awaiting-approval", approval: { requestId: APPROVAL_ID, action: "budget-raise" }, request: { priority: "high", blocks: 1, choices: 1, details: 1, links: 1 } },
  { target: "acme/docs#88", kind: "github", jobId: "gh-6d3b", project: "docs", parkedAt: ago(19 * MIN), ageMs: 19 * MIN, answered: false, chainCount: null, pendingScan: { jobId: null },
    question: { id: DOCS_ID, state: "open", mode: "resume", cue: "question", cueWords: "Asks a question", options: "free-text", generation: 1, askCount: 1 }, request: { priority: null, blocks: 0, choices: 0, details: 1, links: 0 } },
  { target: null, kind: null, jobId: null, resident: "inbox-desk", project: null, parkedAt: ago(6 * MIN), ageMs: 6 * MIN, answered: false, chainCount: null, answering: false,
    question: { id: RESIDENT_ID, state: "open", mode: "page", resident: "inbox-desk", cue: "question", cueWords: "Asks a question", options: "free-text", generation: 1, askCount: 1 } },
]);
const detail = (title) => ({ title, body: "What the code does now." });
const link = (n) => ({ label: `File ${n}`, url: `https://github.com/acme/api/blob/main/src/${n}.ts` });
const TEXTS = Object.freeze({
  [QUESTION_ID]: { text: "Per API key, or per account? The issue mentions both.", request: { summary: "The limit is 60 a minute, per key today.", recommendation: { choice: "per-key", sure: "likely", why: "billing meters per key" }, blocks: [{ ref: "api#140", kind: "issue", why: "the fix waits" }, { ref: "billing#270", kind: "issue", why: "the meter waits" }], details: [detail("Now"), detail("Before"), detail("After")], links: [link(1), link(2), link(3)] } },
  [APPROVAL_ID]: { summary: "Raise this task's limit from $5.00 to $8.00 to finish 14 flaky tests?", request: { recommendation: { choice: "approve", sure: "sure", why: "the rest fail the same way" }, blocks: [{ ref: "web#433", kind: "issue", why: "it starts after" }], choices: [{ key: "ship-what-works", label: "Ship what works", effect: "files the rest" }], details: [detail("The tests")], links: [link(4)] } },
  [DOCS_ID]: { text: "Which site should host the changelog, docs or the main site?", request: { summary: "Both sites could.", details: [detail("The sites")] } },
});
/** The same requests with images in their details (issue #1405): api#131's, kept on mini2, and one held back; web#415's one. */
export const TASK_IMAGES = Object.freeze({
  ...TEXTS,
  [QUESTION_ID]: { ...TEXTS[QUESTION_ID], request: { ...TEXTS[QUESTION_ID].request, imagesHost: "mini2", held: { secrets: 0, links: 0, images: { svg: 1 } }, details: [
    { title: "What the issue says", body: "Some customers hit the limit with one key, others spread it over several.", images: [{ file: "issue-131.png", caption: "api#131: the question and a reply asking for per account", size: 86_016 }, { file: "issue-131-phone.png", caption: "The same reply on a phone", size: 121_856 }] },
    { title: "How the limit is counted today", body: "The rate limiter counts requests per API key.", images: [{ file: "rate-ts.png", caption: "src/limits/rate.ts, lines 18 to 22: the counter keyed by keyId", size: 41_984 }, { file: "flow.svg", caption: "The limiter, drawn", held: "svg" }] },
  ] } },
  [APPROVAL_ID]: { ...TEXTS[APPROVAL_ID], request: { ...TEXTS[APPROVAL_ID].request, imagesHost: "mini1", details: [{ ...detail("The tests"), images: [{ file: "report.png", caption: "The last test run", size: 59_392 }] }] } },
});
const TASK_IMAGES_KEPT = Object.freeze({ "gh-2f6a": { state: "kept", files: { "issue-131.png": { type: "image/png", size: 86_016 }, "issue-131-phone.png": { type: "image/png", size: 121_856 }, "rate-ts.png": { type: "image/png", size: 41_984 } } } });
const LIMITS = Object.freeze({ "gh-8d14": 2_000_000, "gh-b3d7": 3_000_000, "gh-91c3": 1_000_000 });

const host = (name, concurrency, jobs, backends) => ({ name, concurrency, jobs, jobsMore: 0, staleMs: 4_000, ttlAgeMs: 4_000, skewMs: 0, noExpiry: false, budgetMemMiB: "off", budgetCpuCenti: "off", waiters: "0", routes: "true", backends: { blessed: backends } });

/** A Valkey that holds `list`'s facts, each followed, and `titles`, for the lanes' real read. */
function factsRedis(list, aliases = {}) {
  const store = new Map([...list.map((f) => [workFactsKey(f.item), JSON.stringify(f)]), ...Object.entries(aliases).map(([from, to]) => [workAliasKey(from), to])]);
  return { zrange: async (key) => (key === workDueKey("github") ? list.map((f) => workDueMember(f.item, f.project)) : []), mget: async (...keys) => keys.map((key) => store.get(key) ?? null) };
}

/**
 * A fleet snapshot as the board's call answers it, its lanes read by `readWorkLanes`. `list` the items' facts, then the
 * rows of what runs, waits and asks, and `questions` the always-on automations' questions that name an item (issue #1461,
 * `residentAsksOf`'s shape); `over` replaces whole fields.
 */
export async function tasksSnapshot({ list = CARD_FACTS, running = CARD_ACTIVE, waiting = CARD_WAITING, parked = CARD_PARKED, partial = false, pending = async () => ({ byKey: new Map(), complete: !partial }), folder = [], questions = [], now = TASKS_NOW, over = {} } = {}) {
  const got = waitingOf(waiting);
  const work = await readWorkLanes({ redis: factsRedis(list), active: running, parked, waiting: got, pending, folder, questions, now });
  return {
    work,
    queue: { pausedState: false, pausedPartial: false, counts: {}, workers: 3, queues: 3, fleetDegraded: null },
    queueCounts: [],
    hostBudgets: [host("mini1", "4", running.filter((r) => r.host === "mini1").map((r) => ({ id: r.jobId, p: r.project, at: r.startedAt, o: false })), ["local"]), host("mini2", "2", running.filter((r) => r.host === "mini2").map((r) => ({ id: r.jobId, p: r.project, at: r.startedAt, o: false })), ["local"])],
    active: [...running],
    waiting: got,
    parked: [...parked],
    parkedUnreachable: null,
    failed: { rows: [], more: 0 },
    failures24h: 0,
    failures24hFloor: false,
    refusals24h: { count: 0, top: [] },
    doctor: { hosts: [], more: 0 },
    residents: { state: "none", rows: [] },
    subscriptionAuth: { state: "ok", connections: [] },
    runsDay: { runs: [], floor: false, partial: false },
    runs: [],
    projects: { projects: PROJECTS.map((id) => ({ id, members: [`github:acme/${id}`], ...(id === "web" ? { roadmap: { mode: "on" } } : {}) })) },
    triggers: { triggers: [{ type: "cron", id: "nightly-tidy", folder: "/srv/site", index: 0 }, { type: "label", any: ["pi:frontend"], forge: "github", index: 1 }, { type: "comment", phrase: "@pi", forge: "github", index: 2 }] },
    ...over,
  };
}

/** web#520's work record, its one run before this one a first try a person's comment started again. */
const RECORD = Object.freeze({ item: gh("web", 520), type: "issue", project: "web", runs: [{ runId: "gh-7f02", flow: "fix", triggerIndex: 1, cause: "start", outcome: "failed", reason: "container-exit", final: true, settledMicros: 310_000, endedAt: ago(52 * MIN) }], spentMicros: 310_000, spentEarlierMicros: 0, pr: null, prs: [], checks: null, review: null, mergeable: null, measured: true, gate: null, itemState: "open", look: null, unreadable: false, since: ago(2 * HOUR), lookedAt: ago(4 * MIN), closedAt: null });
const LIVE = Object.freeze({ target: "acme/web#520", kind: "github", flow: "fix", backend: "local", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 30, project: "web", host: "mini1", queue: "pi-jobs", triggerIndex: 1 });

/** The planner's answers: every request can be answered here, with what the run each answer starts may hold. */
export const CHECKS = Object.freeze({ "gh-2f6a": { ok: true, limitMicros: 1_000_000 }, "gh-7b21": { ok: true, limitMicros: 5_000_000, raiseMicros: 8_000_000 }, "gh-6d3b": { ok: true, limitMicros: 1_000_000 } });

/** The canned fleet over `snapshot`: each read the board's load makes, answered as the reader answers it. */
export function tasksFleet(snapshot, { titles = TITLES, openers = {}, texts = TEXTS, taskProgress = CARD_PROGRESS, live = LIVE } = {}) {
  return {
    snapshot: async () => snapshot,
    workTitles: async (items) => (titles === null ? { unreachable: true } : { titles: Object.fromEntries(items.filter((i) => Object.hasOwn(titles, i)).map((i) => [i, titles[i]])), openedBy: Object.fromEntries(items.filter((i) => Object.hasOwn(openers, i)).map((i) => [i, openers[i]])) }),
    progressOfRuns: async (ids) => Object.fromEntries(ids.filter((id) => Object.hasOwn(taskProgress, id)).map((id) => [id, taskProgress[id]])),
    runHolds: async (id) => (Object.hasOwn(LIMITS, id) ? [{ seq: 1, state: "held", amountMicros: LIMITS[id] }] : null),
    runLiveFacts: async () => live,
    runById: async () => ({ missing: true }),
    parkedAnswerCheck: async (id) => CHECKS[id] ?? { ok: true },
    questionChoices: async (ids) => ({ choices: ids.includes(QUESTION_ID) ? { [QUESTION_ID]: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }] } : {}, words: ids.includes(RESIDENT_ID) ? { [RESIDENT_ID]: { text: "Support issue 88 names two products. Which team owns it?", item: null } } : {} }),
    requestTexts: async () => ({ texts }),
    requestImages: async () => TASK_IMAGES_KEPT,
    todoTasks: { of: async () => ({}) },
  };
}

const SESSIONS = Object.freeze({ operator: Object.freeze({ name: "ops", role: "operator" }), viewer: Object.freeze({ name: "watcher", role: "viewer" }), agent: Object.freeze({ name: "agent-1", role: "agent" }) });

/** The page's data, as a load for `role` reads it. */
export async function tasksData({ snapshot = null, role = "operator", readOnly = false, query = "", fleet = null, record = RECORD, live = undefined, answerer = null, findings = null, loginText = null, goals = null, page = "tasks", roadmap = { placeOf: async (_project, item) => ({ lane: item === gh("web", 520) ? "now" : null }), waiting: async () => ({ rows: [] }) }, beside = {} } = {}) {
  const parsed = parsePageQuery(page, new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const s = snapshot ?? (await tasksSnapshot());
  const deps = {
    fleet: fleet ?? tasksFleet(s), now: () => TASKS_NOW, deployment: { folder: "pi-dispatch" },
    work: { ofItem: async (item) => (record === "unread" ? { unread: true } : record !== null && record.item === item ? { record } : { none: true, item }), ...(findings !== null && { findingsMany: async () => findings }) },
    roadmap, ...(answerer === null ? {} : { answerer }), ...beside, ...(loginText === null ? {} : { loginText }), ...(goals === null ? {} : { goals }),
  };
  return { query: parsed.query, data: await loadPageData(page, parsed.query, deps, live === true ? { live: true, readOnly } : { role, readOnly }) };
}

/** The whole page for `role`, each panel it streams checked to be the page's own. */
export async function drawTasks(opts = {}) {
  const { role = "operator", readOnly = false, page: name = "tasks" } = opts;
  const { query, data } = await tasksData(opts);
  const ctx = { query, session: SESSIONS[role], data: role === "agent" && opts.live === true ? agentReadProjection(data) : data, readOnly, theme: null, flash: null, maxStreams: 4 };
  const page = await renderPage(name, ctx);
  assert.equal(page.status, 200);
  for (const { id, html } of await pagePanels(name, ctx)) assert.ok(String(page.html).includes(`id="${id}" data-panel>${html}</`), `${name}: panel ${id}`);
  return String(page.html);
}

/** Twenty-three tasks in review with the longest names a forge and a projects file allow, and titles of 200 characters. */
const LONG = "a-repository-whose-name-goes-on-for-as-long-as-a-forge-allows-one-to-go-on-for-and-then-a-little-more-100";
export const MANY = Object.freeze(Array.from({ length: 23 }, (_, i) => facts(`github:acme/${i === 0 ? LONG : "web"}#${700 + i}`, i === 0 ? "a-project-of-thirty-two-letters1" : "web", { pr: pr(800 + i, { movedAt: ago((i + 1) * 47 * MIN) }), checks: checks("pending", 4, 0, 5), review: "none", spentMicros: 12_000 * i })));
export const MANY_TITLES = Object.freeze(Object.fromEntries(MANY.map((f, i) => [f.item, i === 22 ? "W".repeat(200) : i === 21 ? `${"A title that says a great deal more than a card has room for, ".repeat(3)}and stops` : `Task ${i + 1}`])));

/** Every way an open pull request needs a person, or says something else than the usual. */
export const NEEDY = Object.freeze([
  facts(gh("web", 601), "web", { pr: pr(651, { movedAt: ago(40 * MIN) }), checks: checks("passed", 9, 0, 0), review: "none", gate: { outcome: "left", reason: "floor", mode: "merge", at: ago(35 * MIN) }, spentMicros: 450_000 }),
  facts(gh("web", 602), "web", { pr: pr(652), checks: checks("failed", 7, 2, 0), review: "none", spentMicros: 900_000 }),
  facts(gh("api", 603), "api", { pr: pr(653, { movedAt: ago(20 * MIN) }), checks: checks("passed", 9, 0, 0), review: "approved", mergeable: "conflict", spentMicros: 300_000 }),
  facts(gh("web", 604), "web", { pr: pr(654, { draft: true }), checks: checks("none", 0, 0, 0), review: "none" }),
  facts(gh("docs", 605), "docs", { pr: pr(655), checks: { state: "unreadable", unit: "check", passed: 0, failed: 0, pending: 0 }, review: "unknown" }),
  facts(gh("api", 606), "api", { pr: pr(656), checks: null, review: null }),
  facts(gh("api", 607), "api", { pr: pr(657), checks: checks("passed", 3, 0, 0), review: "changes-requested" }),
  facts(gh("billing", 608), "billing", { pr: pr(658), checks: checks("passed", 9, 0, 0), review: "none", gate: { outcome: "waiting", reason: null, mode: "merge", at: ago(9 * MIN) }, spentMicros: 610_000 }),
  facts(gh("billing", 609), "billing", { pr: pr(659), checks: checks("passed", 9, 0, 0), review: "none", gate: { outcome: "would-merge", reason: null, mode: "shadow", at: ago(8 * MIN) }, spentMicros: 220_000 }),
  facts("gitlab:acme/site!77", "docs", { type: "pull_request", pr: pr(77, { ours: false }), checks: { state: "passed", unit: "pipeline", passed: null, failed: null, pending: null }, review: "unknown", measured: false, last: null }),
]);

/**
 * Where a red pull request goes (#1309 part 3), one of each: going back once a check ends, sent and in line, sent and behind
 * another job, and a person's, after every try, on the same failure, on someone's push, in shadow, where none can go, and
 * where the setup refused the follow-up itself.
 */
const red = (n, followUp, over = {}) => facts(gh("web", n), "web", { pr: pr(n + 100, { movedAt: ago((n - 700) * 10 * MIN) }), checks: checks("failed", 7, 2, 0), review: "none", mergeable: "clean", spentMicros: 400_000, followUp, ...over });
/** As a look leaves them: `tried` counts the one that would go next, or the one that is out (`in-flight`), and one task may cost $6.00. */
const followed = (word, why, cause = "checks", tried = 2, over = {}) => ({ word, why, cause, try: tried, of: 3, limit: 6_000_000, ran: why === "in-flight" ? tried : tried - 1, ...over });
const SENT = (n) => `gh-follow-up-${String(n).padStart(32, "0")}`;
export const FOLLOWED = Object.freeze([
  red(701, followed("held", "checks-pending", "checks", 1), { checks: checks("failed", 5, 2, 2) }),
  red(702, followed("held", "in-flight")),
  red(703, followed("held", "in-flight", "conflict", 1), { checks: checks("passed", 9, 0, 0), mergeable: "conflict" }),
  red(704, followed("stopped", "follow-up-cap", "checks", 4), { spentMicros: 1_860_000 }),
  red(705, followed("stopped", "follow-up-repeat"), { gate: { outcome: "left", reason: "checks-failed", mode: "merge", at: ago(40 * MIN) } }),
  red(706, followed("stopped", "follow-up-head-taken", "conflict"), { mergeable: "conflict" }),
  red(707, followed("would", "forge-not-measured", "checks", 1)),
  red(708, followed("unable", "author-not-writer", "checks", 1)),
  red(710, followed("held", "in-flight", "checks", 1), { lastRunAt: ago(15 * MIN), last: { runId: "gh-follow-up-refused", flow: "fix", triggerIndex: 1, cause: "follow-up", outcome: "policy", reason: "job-image-missing", final: true } }),
]);
const FOLLOWED_WAITING = Object.freeze([
  waitRow({ jobId: SENT(702), state: "waiting", bucket: "slot", queuedAt: ago(6 * MIN) }),
  waitRow({ jobId: SENT(703), bucket: "run", why: "item-busy", known: true, queuedAt: ago(5 * MIN) }),
]);
const pendingOf = (rows) => async () => ({ byKey: new Map(rows), complete: true });
/** The board of them; a follow-up's waiting job names no item, so the scan of the queues finds it by its data. */
export const followedSnapshot = () => tasksSnapshot({ list: FOLLOWED, running: [], waiting: FOLLOWED_WAITING, parked: [], pending: pendingOf([["github\u0000acme/web#702", SENT(702)], ["github\u0000acme/web#703", SENT(703)]]) });
const followedTitles = Object.freeze(Object.fromEntries(FOLLOWED.map((f, i) => [f.item, `Red change ${i + 1}`])));

/**
 * Issue #1310: a second agent's review on the cards (the WorkTasksCalm card's p-wb-review), by the label automation's own review: its review
 * next once its checks passed, its findings sent back as round 1 of 3, the same findings twice to a person, an approval with
 * findings, and an older job image's word alone. What it found is the board's read, an operator's alone.
 */
const verdictFact = (n, verdict, count, over = {}) => ({ head: "c".repeat(40), pr: n + 100, verdict, reason: null, count, by: "automation", at: ago(30 * MIN), ...over });
export const REVIEWED = Object.freeze([
  facts(gh("web", 721), "web", { pr: pr(821, { movedAt: ago(26 * MIN) }), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", spentMicros: 640_000 }),
  facts(gh("web", 722), "web", { pr: pr(822, { movedAt: ago(40 * MIN) }), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", spentMicros: 760_000, verdict: verdictFact(722, "reject", 3), followUp: { word: "held", why: "in-flight", cause: "review", try: 1, of: 3, ran: 1 } }),
  facts(gh("web", 723), "web", { pr: pr(823, { movedAt: ago(40 * MIN) }), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", spentMicros: 1_020_000, verdict: verdictFact(723, "reject", 3, { at: ago(3 * MIN) }), followUp: { word: "stopped", why: "follow-up-repeat", cause: "review", try: 2, of: 3, limit: 6_000_000, ran: 1 } }),
  facts(gh("web", 724), "web", { pr: pr(824, { movedAt: ago(52 * MIN) }), checks: checks("passed", 9, 0, 0), review: "approved", mergeable: "clean", spentMicros: 710_000, verdict: verdictFact(724, "approve", 2) }),
  facts(gh("web", 725), "web", { pr: pr(825, { movedAt: ago(31 * MIN) }), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", spentMicros: 520_000, verdict: verdictFact(725, "reject", null) }),
]);
const REVIEWED_TITLES = Object.freeze({ [gh("web", 721)]: "Empty state when an export is empty", [gh("web", 722)]: "Empty state when an export is empty", [gh("web", 723)]: "Empty state when an export is empty", [gh("web", 724)]: "Sort exports by date", [gh("web", 725)]: "Empty state when an export is empty" });
const REJECTED_FOUND = Object.freeze([{ key: "no-test-for-empty", line: "No test covers an export with no rows: the tests pass with the new text taken out." }, { key: "wrong-text-with-filter", line: "With a filter set it says You have no exports, though there are some." }, { key: "button-stays-on", line: "Download stays on for an empty export and gives a <b>file</b> of 0 bytes." }]);
const APPROVED_FOUND = Object.freeze([{ key: "sort-not-stable", line: "Two exports of the same second can swap places between two pages. Sort by id after the date." }, { key: "no-aria-sort", line: "The sorted column has no aria-sort, so a screen reader does not say it is sorted." }]);
export const REVIEWED_FINDINGS = Object.freeze({ byItem: { [gh("web", 722)]: [{ runId: "gh-a722", head: "c".repeat(40), pr: 822, at: ago(30 * MIN), findings: REJECTED_FOUND }], [gh("web", 723)]: [{ runId: "gh-a723", head: "c".repeat(40), pr: 823, at: ago(3 * MIN), findings: REJECTED_FOUND }], [gh("web", 724)]: [{ runId: "gh-a724", head: "c".repeat(40), pr: 824, at: ago(30 * MIN), findings: APPROVED_FOUND }] } });
const REVIEW_TRIGGERS = Object.freeze({ triggers: [{ type: "cron", id: "nightly-tidy", folder: "/srv/site", index: 0 }, { type: "label", any: ["pi:frontend"], forge: "github", index: 1, review: { flow: "review", maxCostUsd: "0.30" } }, { type: "comment", phrase: "@pi", forge: "github", index: 2 }] });
export const reviewedSnapshot = () => tasksSnapshot({ list: REVIEWED, running: [active("gh-b2c7", "acme/web#722", "web", ago(4 * MIN), { followUp: { cause: "review", try: 1, of: 3, checks: 0, findings: 3 } })], waiting: [], parked: [], over: { triggers: REVIEW_TRIGGERS } });

/**
 * Issue #1573: tests nobody ran, on tasks that stand in review: one the pipeline can run whose automation has its follow-ups off, one in
 * shadow, one on a forge whose follow-ups are not sent yet, and one only a person can do that no To do could be left for.
 */
export const TESTS_MISSING = Object.freeze([
  facts(gh("web", 731), "web", { pr: pr(831, { movedAt: ago(40 * MIN) }), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", spentMicros: 640_000, verdict: verdictFact(731, "reject", 1, { missing: 1 }), last: { runId: "gh-f731", flow: "frontend-fix", triggerIndex: 3, cause: "start", outcome: "completed", reason: "completed", final: true } }),
  facts(gh("web", 732), "web", { pr: pr(832, { movedAt: ago(41 * MIN) }), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", spentMicros: 760_000, verdict: verdictFact(732, "reject", 2, { missing: 1 }), followUp: { word: "would", why: "shadow", cause: "review", try: 1, of: 3, ran: 0 } }),
  facts(gh("web", 733), "web", { pr: pr(833, { movedAt: ago(42 * MIN) }), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", spentMicros: 710_000, verdict: verdictFact(733, "reject", 1, { missing: 1, yours: 1, asked: false }), followUp: { word: "would", why: "forge-not-measured", cause: "review", try: 1, of: 3, ran: 0 } }),
  facts(gh("web", 734), "web", { pr: pr(834, { movedAt: ago(43 * MIN) }), checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", spentMicros: 520_000, verdict: verdictFact(734, "reject", 0, { yours: 1, asked: false }) }),
]);
const TESTS_TRIGGERS = Object.freeze({ triggers: [...REVIEW_TRIGGERS.triggers, { type: "label", any: ["pi:quiet"], forge: "github", index: 3, review: { flow: "review" }, followUp: { mode: "off" } }] });

const open520 = `open=${encodeURIComponent(gh("web", 520))}`;
const needy = () => tasksSnapshot({ list: NEEDY, running: [], waiting: [], parked: [] });

// ---- the open task's ways to answer (issue #1357) ------------------------------------------------------------------------------

const FRESH_ID = "e".repeat(64);
const PICK_ID = "f".repeat(64);
/** Questions a skill asked without a saved conversation, answered on their records: a decision asked twice, and a choice. */
const fresh = (id, jobId, m, over) => ({ target: "acme/web#610", kind: "github", jobId, project: "web", parkedAt: ago(m * MIN), ageMs: m * MIN, answered: false, answering: false, chainCount: null, question: { id, state: "open", mode: "fresh", cue: "owner-decision", cueWords: "Awaiting owner decision", options: "approve-decline", generation: 2, askCount: 2, expiresAt: ago(0) + 30 * 24 * HOUR, ...over } });
export const FRESH = Object.freeze([
  fresh(FRESH_ID, "gh-f610", 50),
  fresh(PICK_ID, "gh-f611", 20, { cue: "decision", cueWords: "Awaiting decision", options: "choice", choiceKeys: ["fix", "review", "skip"], generation: 1, askCount: 1 }),
]);
const FRESH_LABELS = Object.freeze([{ key: "fix", label: "Fix it now" }, { key: "review", label: "Ask for a <review>" }, { key: "skip", label: "Leave it" }]);
export const FRESH_TEXTS = Object.freeze({ [FRESH_ID]: { text: "May this drop support for the old export format?" }, [PICK_ID]: { text: "The test is flaky. What should happen to it?" } });
export const freshFleet = (snapshot) => ({ ...tasksFleet(snapshot, { texts: FRESH_TEXTS }), questionChoices: async (ids) => ({ choices: ids.includes(PICK_ID) ? { [PICK_ID]: FRESH_LABELS } : {}, words: {} }) });

/** What an answer rule has of the board's docs#88: a draft with its sources, or the word that says why there is none. */
const draftAnswerer = (over = {}) => ({ read: async ({ role }) => {
  const row = { v: 1, runId: "gh-6d3b", draftRunId: "gh-a41c", ruleId: "docs", status: "drafted", draftExists: true, category: "convention", confidence: 0.86, answerableConfidence: 0.91, probabilities: { convention: 0.86, "how-to": 0.05, decided: 0.03, product: 0.02, security: 0.01, money: 0.01, scope: 0.01, approval: 0, uncovered: 0.01 }, sources: [{ id: "1".repeat(64), kind: "repository", name: "docs/CONTRIBUTING.md", revision: "4e1a9c2".padEnd(40, "0"), url: "https://github.com/acme/docs/blob/4e1a9c2/docs/CONTRIBUTING.md" }, { id: "2".repeat(64), kind: "standing", name: "changelog home", revision: "3".repeat(64) }], ...over };
  if (role !== "operator") return { state: "ok", partial: false, rows: [{ runId: row.runId, draftExists: row.draftExists }] };
  return { state: "ok", partial: false, rules: [{ id: "docs", projects: ["docs"], categories: ["convention"], confidence: 0.8, mode: "draft" }], standing: [], rows: [row] };
} });
const DOCS_TASK = `open=${encodeURIComponent(gh("docs", 88))}`;
const WEB_610 = `open=${encodeURIComponent(gh("web", 610))}`;
/** The board's fleet where the approval of web#415 was left behind by its trigger (`parkedAnswerCheck`'s `ends`). */
export const MOVED = Object.freeze({ refusal: "its automation changed or moved since pi asked; nothing was queued", ends: "7b".repeat(32) });
const movedFleet = (s) => ({ ...tasksFleet(s), parkedAnswerCheck: async (id) => (id === "gh-7b21" ? MOVED : CHECKS[id] ?? { ok: true }) });
const ELSEWHERE = { refusal: "gh-6d3b parked on a pull request, whose reply must carry the trigger phrase (the receiver's rule: its key needs the head branch); answer on the forge" };

/** Issue #1634: one run that took no step for two hours and ten minutes, and one whose job image does not say what keeps it going. */
const noStepFleet = (s) => tasksFleet(s, { taskProgress: { ...CARD_PROGRESS, "gh-8d14": { ...CARD_PROGRESS["gh-8d14"], noStep: { since: ago(130 * MIN), by: ["cpu", "network"] } }, "gh-b3d7": { ...CARD_PROGRESS["gh-b3d7"], noStep: { since: ago(61 * MIN) } } } });
const drawNoStep = async (over) => {
  const s = await tasksSnapshot({ running: CARD_ACTIVE.map((r) => (r.jobId === "gh-91c3" ? r : { ...r, startedAt: ago(171 * MIN) })) });
  return drawTasks({ snapshot: s, fleet: noStepFleet(s), record: { ...RECORD, runs: RECORD.runs.map((r) => ({ ...r, endedAt: ago(200 * MIN) })) }, ...over });
};
/** Goals over the card's board (issue #1706): two that end on a day and one that does not, with the question and the approval among what holds them up. */
export const goalId = (n) => `g${String(n).padStart(12, "0")}`;
export const goalDay = (n) => new Date(TASKS_NOW + n * 86_400_000).toISOString().slice(0, 10);
const goalRow = (n, name, day, more = {}) => ({ v: 1, id: goalId(n), name, ...(day !== null && { day: goalDay(day) }), helps: [], projects: [], parts: [], made: { at: ago(20 * 24 * 60 * MIN), by: "sam", role: "person" }, ...more });
export const TASK_GOALS = Object.freeze({
  now: TASKS_NOW, projects: PROJECTS.map((id) => ({ id, members: [`github:acme/${id}`], roadmap: { mode: "keep" } })),
  roadmaps: Object.fromEntries([["api", [131, 163, 165, 168]], ["web", [415, 516, 520, 521]], ["billing", [261]]].map(([repo, now]) => [repo, {
    current: { roadmap: { version: 1, project: repo, lanes: { now: now.map((n) => gh(repo, n)), next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, waits: {}, dependsOn: {} } },
    facts: { at: new Date(TASKS_NOW).toISOString(), cut: false, repos: [{ member: `github:acme/${repo}`, state: "read", done: "read" }], done: [], items: now.map((n) => ({ ref: gh(repo, n), member: `github:acme/${repo}`, kind: "issue", draft: false, updatedAt: ago(60 * MIN), blockedBy: [] })) },
  }])),
  goals: [goalRow(1, "Exports are stable", 16, { helps: [goalId(3)] }), goalRow(2, "Invoices are right", 30, { helps: [goalId(3)] }), goalRow(3, "Billing launch", null)],
  set: Object.fromEntries([[gh("api", 131), 1], [gh("api", 163), 1], [gh("web", 520), 1], [gh("api", 165), 1], [gh("api", 168), 1], [gh("billing", 261), 2], [gh("web", 415), 2], [gh("web", 516), 2], [gh("web", 521), 3]].map(([item, n]) => [item, { goal: goalId(n), by: "sam", role: "person", at: ago(60 * MIN) }])),
  holds: [{ id: QUESTION_ID, kind: "question", item: gh("api", 131), at: ago(26 * MIN), line: "Per API key, or per account?" }, { id: APPROVAL_ID, kind: "approval", item: gh("web", 415), at: ago(12 * MIN), line: "Raise the limit?" }],
});

/** Issue #1723: beside those a goal that was completed two days ago, an earlier one that waits for a test, and one that is proven. */
const daysAgo = (n) => TASKS_NOW - n * 86_400_000;
const worked = (state, days, passed) => ({ state, since: daysAgo(days), works: daysAgo(days), passed: passed === null ? null : daysAgo(passed) });
const endedAt = (days, tested, proven = null) => ({ v: 2, at: ago(MIN), state: proven === null ? "completed" : "proven", since: daysAgo(proven ?? days), slack: 0, began: true, day: null, spans: [["work", daysAgo(days + 9)], ["completed", daysAgo(days)]], parts: {}, holds: [], path: {}, own: {}, lates: false,
  steps: { completed: { at: daysAgo(days) }, from: daysAgo(days), tested: tested === null ? null : daysAgo(tested), proven: proven === null ? null : { at: daysAgo(proven) } } });
export const ENDED_GOALS = Object.freeze({
  ...TASK_GOALS,
  goals: [...TASK_GOALS.goals, goalRow(4, "The API is safe to build on", 12, { parts: [{ project: "api", part: "limits" }] }), goalRow(5, "Customers can sign in", null, { parts: [{ project: "web", part: "sign-in" }] }), goalRow(6, "Search finds it", null, { parts: [{ project: "web", part: "search" }] })],
  parts: { "api/limits": worked("works", 2, 1), "web/sign-in": worked("proven", 30, 1), "web/search": worked("works", 9, 12) },
  kept: { [goalId(4)]: endedAt(2, 1), [goalId(5)]: endedAt(30, 28, 23), [goalId(6)]: endedAt(9, null) },
});

/** Home for somebody who comes back in the morning (issue #1724): `more` over what happened since they left at 18:05 the day before. */
export const AWAY_SINCE = Date.UTC(2026, 9, 7, 18, 5);
export async function drawAway({ role = "operator", since = AWAY_SINCE, merged = [ago(9 * HOUR), ago(5 * HOUR), ago(3 * HOUR), ago(23 * HOUR)], runs = null, events = null, query = "", snapshot = {}, unread = false, delivered = {} } = {}) {
  const run = (jobId, target, hoursAgo, outcome, more = {}) => ({ jobId, kind: "github", target, project: target.split("#")[0].split("/")[1], host: "mini1", startedAt: ago(hoursAgo * HOUR + 20 * MIN), endedAt: ago(hoursAgo * HOUR), outcome, ...(outcome === "failed" && { reason: "exit-1" }), ...more });
  const rows = runs?.(run) ?? [run("gh-n1", "acme/web#524", 11, "failed"), run("gh-n2", "acme/web#524", 8, "failed"), run("gh-n3", "acme/api#131", 7, "failed"), run("gh-n4", "acme/api#131", 4, "completed"), run("gh-n5", "acme/api#126", 22, "failed")];
  const s = await tasksSnapshot();
  const goals = goalsDeps(ENDED_GOALS, { events: events ?? [{ at: ago(2 * HOUR), goal: goalId(5), k: "proven" }, { at: ago(9 * HOUR), goal: goalId(4), k: "completed" }, { at: ago(30 * HOUR), goal: goalId(6), k: "completed" }] });
  return drawTasks({
    page: "overview", role, query: `since=${since}${query}`, snapshot: { ...s, runsDay: { runs: rows, floor: false, partial: false }, ...snapshot }, goals: unread ? { ...goals, news: async () => ({ unreadable: "timeout" }) } : goals,
    beside: { insights: async () => ({ spend: { daily: [] }, delivered: unread ? { state: "unavailable" } : { state: "ready", partial: false, notKnown: 0, undated: 0, byDay: {}, passByDay: {}, lastDay: [...merged].sort((a, b) => a - b), missedFromMs: null, followedFromMs: null, followedHere: true, ...delivered } }) },
  });
}

/** What a worker measured of the tasks at work on the board. */
const WHEN = Object.freeze({ taskTimes: taskTimesOf(TASKS_NOW, { [gh("web", 520)]: { worked: 130 * MIN }, [gh("api", 165)]: LATE }) });

export const TASKS_DRAW = Object.freeze({
  "overview-away.operator": () => drawAway(), "overview-away.viewer": () => drawAway({ role: "viewer" }), "overview-away-unread.operator": () => drawAway({ unread: true, snapshot: { runsDay: { unreachable: "timeout" } } }),
  "tasks-no-step.operator": () => drawNoStep({ query: open520 }),
  "tasks-no-step.viewer": () => drawNoStep({ role: "viewer", query: "view=list" }),
  "tasks-open.operator": () => drawTasks({ query: open520 }),
  "tasks-open.viewer": () => drawTasks({ role: "viewer", query: open520 }),
  // Issue #1706: with goals: a card names the one that ends first, the filter and the bars name them all, and one of them alone.
  "overview-goals.operator": () => drawTasks({ page: "overview", goals: goalsDeps(TASK_GOALS) }), "overview-goals.viewer": () => drawTasks({ page: "overview", role: "viewer", goals: goalsDeps(TASK_GOALS) }),
  "overview-goals-late.operator": () => drawTasks({ page: "overview", goals: goalsDeps({ ...TASK_GOALS, goals: TASK_GOALS.goals.map((g, i) => (i === 0 ? { ...g, day: goalDay(-3) } : g)) }) }),
  "overview-goals-held.operator": () => drawTasks({ page: "overview", goals: goalsDeps(ENDED_GOALS) }), "overview-goals-held.viewer": () => drawTasks({ page: "overview", role: "viewer", goals: goalsDeps(ENDED_GOALS) }),
  "overview-goals-proven.operator": () => drawTasks({ page: "overview", goals: goalsDeps({ ...ENDED_GOALS, set: {}, goals: ENDED_GOALS.goals.filter((g) => g.id === goalId(5)) }) }),
  "overview-goals-read-only.operator": () => drawTasks({ page: "overview", readOnly: true, goals: goalsDeps(TASK_GOALS) }),
  "tasks-goals.operator": () => drawTasks({ goals: goalsDeps(TASK_GOALS) }), "tasks-goals.viewer": () => drawTasks({ role: "viewer", goals: goalsDeps(TASK_GOALS) }),
  // Issue #1699: about when the two at work are done, one of them later than usual.
  "tasks-when.operator": () => drawTasks({ beside: WHEN }), "tasks-when.viewer": () => drawTasks({ beside: WHEN, role: "viewer" }),
  "tasks-goal.operator": () => drawTasks({ goals: goalsDeps(TASK_GOALS), query: `goal=${TASK_GOALS.goals[0].id}` }), "tasks-goal-none.operator": () => drawTasks({ goals: goalsDeps(TASK_GOALS), query: "goal=none" }),
  "tasks-goals-search.operator": () => drawTasks({ goals: goalsDeps(TASK_GOALS), query: "q=export" }), "tasks-project.operator": () => drawTasks({ query: "project=web" }),
  "tasks-list.operator": () => drawTasks({ query: "view=list" }),
  "tasks-list.viewer": () => drawTasks({ role: "viewer", query: "view=list" }),
  "tasks-done.operator": () => drawTasks({ query: "all=done" }),
  "tasks-read-only.operator": () => drawTasks({ readOnly: true, query: open520 }),
  "tasks-needs.operator": async () => { const s = await needy(); return drawTasks({ snapshot: s, fleet: tasksFleet(s, { titles: Object.fromEntries(NEEDY.map((f, i) => [f.item, `Task ${i + 1} of the list`])) }), query: `open=${encodeURIComponent(gh("web", 602))}` }); },
  "tasks-needs.viewer": async () => { const s = await needy(); return drawTasks({ snapshot: s, role: "viewer" }); },
  "tasks-many.operator": async () => { const s = await tasksSnapshot({ list: MANY, running: [], waiting: [], parked: [], over: { projects: { projects: [...PROJECTS, "a-project-of-thirty-two-letters1", "mobile", "platform", "data-pipeline", "design-system"].map((id) => ({ id, members: [] })) } } }); return drawTasks({ snapshot: s, fleet: tasksFleet(s, { titles: MANY_TITLES }), query: `all=review&open=${encodeURIComponent(MANY[0].item)}` }); },
  // The panel on each kind of task the card's own story does not open: what asks, what waits for a person, what is done.
  "tasks-asks.operator": () => drawTasks({ query: `open=${encodeURIComponent(gh("api", 131))}` }),
  "tasks-asks.viewer": () => drawTasks({ role: "viewer", query: `open=${encodeURIComponent(gh("api", 131))}` }),
  // The same question with images in its details (issue #1405): the card counts them, the panel draws them.
  "tasks-images.operator": async () => { const s = await tasksSnapshot(); return drawTasks({ snapshot: s, fleet: tasksFleet(s, { texts: TASK_IMAGES }), query: `open=${encodeURIComponent(gh("api", 131))}` }); },
  "tasks-images.viewer": async () => { const s = await tasksSnapshot(); return drawTasks({ snapshot: s, fleet: tasksFleet(s, { texts: TASK_IMAGES }), role: "viewer", query: `open=${encodeURIComponent(gh("api", 131))}` }); },
  "tasks-approval.operator": () => drawTasks({ query: `open=${encodeURIComponent(gh("web", 415))}` }),
  // Every other way to answer, in the open task: in words; on the records of two questions; what a rule drafted or passed on;
  // not from here; and a request opened while the lanes were not read.
  "tasks-words.operator": () => drawTasks({ query: DOCS_TASK }),
  "tasks-fresh.operator": async () => { const s = await tasksSnapshot({ parked: FRESH }); return drawTasks({ snapshot: s, fleet: freshFleet(s), query: WEB_610 }); },
  "tasks-fresh.viewer": async () => { const s = await tasksSnapshot({ parked: FRESH }); return drawTasks({ snapshot: s, role: "viewer", query: WEB_610 }); },
  "tasks-draft.operator": () => drawTasks({ query: DOCS_TASK, answerer: draftAnswerer() }),
  "tasks-draft.viewer": () => drawTasks({ role: "viewer", query: DOCS_TASK, answerer: draftAnswerer() }),
  "tasks-draft-passed.operator": () => drawTasks({ query: DOCS_TASK, answerer: draftAnswerer({ draftExists: false, status: "passed", passReason: "category-disallowed" }) }),
  "tasks-elsewhere.operator": async () => { const s = await tasksSnapshot(); return drawTasks({ snapshot: s, fleet: { ...tasksFleet(s), parkedAnswerCheck: async () => ELSEWHERE }, query: DOCS_TASK }); },
  // An approval whose automation changed or moved since it asked: a person ends it, in place of every answer; and once one did, its story says so.
  "tasks-approval-moved.operator": async () => { const s = await tasksSnapshot(); return drawTasks({ snapshot: s, fleet: movedFleet(s), query: `open=${encodeURIComponent(gh("web", 415))}` }); },
  "tasks-approval-ended.operator": async () => { const s = await tasksSnapshot(); const p = s.parked.find((x) => x.jobId === "gh-7b21"); return drawTasks({ snapshot: { ...s, parked: s.parked.filter((x) => x !== p), approvalsEnded: [{ jobId: p.jobId, kind: p.kind, target: p.target, at: ago(2 * MIN) }] }, query: `open=${encodeURIComponent(gh("web", 415))}` }); },
  "tasks-asks-lanes-unread.operator": async () => { const s = await tasksSnapshot({ over: { work: { read: "unreadable", lanes: null, items: [] } } }); return drawTasks({ snapshot: s, query: `open=${encodeURIComponent(gh("api", 131))}` }); },
  "tasks-setup.operator": () => drawTasks({ query: `open=${encodeURIComponent(gh("billing", 260))}` }),
  "tasks-review.operator": () => drawTasks({ query: `open=${encodeURIComponent(gh("web", 521))}` }),
  "tasks-ready.operator": () => drawTasks({ query: `open=${encodeURIComponent(gh("web", 516))}` }),
  "tasks-ended.operator": () => drawTasks({ query: `all=done&open=${encodeURIComponent(gh("api", 157))}` }),
  "tasks-follow-ups.operator": async () => { const s = await followedSnapshot(); return drawTasks({ snapshot: s, fleet: tasksFleet(s, { titles: followedTitles }), query: `open=${encodeURIComponent(gh("web", 704))}`, record: { ...RECORD, item: gh("web", 704), spentMicros: 400_000, followUps: { word: "stopped", why: "follow-up-cap", cause: "checks", try: 4, of: 3, since: ago(40 * MIN), sent: 3, wouldSend: 0 } } }); },
  "tasks-follow-ups.viewer": async () => { const s = await followedSnapshot(); return drawTasks({ snapshot: s, role: "viewer", query: `open=${encodeURIComponent(gh("web", 702))}` }); },
  // The lanes are kept a while and the questions are not: one card whose answer a run took, one not asked any more.
  "tasks-answered.operator": async () => { const s = await tasksSnapshot(); return drawTasks({ snapshot: { ...s, parked: s.parked.filter((p) => p.jobId !== "gh-7b21").map((p) => (p.jobId === "gh-2f6a" ? { ...p, answering: "gh-2f9b", pendingScan: { jobId: "gh-2f9b" } } : p)) }, query: `open=${encodeURIComponent(gh("api", 131))}` }); },
  "tasks-in-line.operator": () => drawTasks({ query: `open=${encodeURIComponent(gh("ops", 12))}` }),
  "tasks-gone.operator": () => drawTasks({ query: `open=${encodeURIComponent(gh("web", 1))}` }),
  "tasks-empty.operator": async () => { const s = await tasksSnapshot({ list: [], running: [], waiting: [], parked: [] }); return drawTasks({ snapshot: s }); },
  "tasks-filtered.operator": () => drawTasks({ query: "project=docs&who=people" }),
  "tasks-partial.operator": async () => { const s = await tasksSnapshot({ partial: true }); return drawTasks({ snapshot: s, fleet: tasksFleet(s, { titles: null }), record: "unread", query: open520 }); },
  // Issue #1449: the search in the filter row, as the list and as the board, what a viewer's finds and says of nothing, and a sidebar
  // that knows neither the projects nor every problem.
  "tasks-search.operator": () => drawTasks({ query: "view=list&q=export" }),
  "tasks-search.viewer": () => drawTasks({ role: "viewer", query: "view=list&q=520" }),
  "tasks-search-board.operator": () => drawTasks({ query: "q=web" }),
  "tasks-search-none.viewer": () => drawTasks({ role: "viewer", query: "view=list&q=export" }),
  "tasks-search-unread.operator": async () => { const s = await tasksSnapshot(); return drawTasks({ snapshot: s, fleet: tasksFleet(s, { titles: null }), query: "view=list&q=520" }); },
  "tasks-side-unread.viewer": async () => { const s = await tasksSnapshot({ over: { projects: { invalid: "the projects file does not load" }, doctor: { unreachable: "timeout" } } }); return drawTasks({ snapshot: s, role: "viewer" }); },
  // Issue #1310: what a second agent found, on the cards, as an operator reads it and as a viewer does.
  "tasks-review-found.operator": async () => { const s = await reviewedSnapshot(); return drawTasks({ snapshot: s, fleet: tasksFleet(s, { titles: REVIEWED_TITLES }), findings: REVIEWED_FINDINGS }); },
  "tasks-review-found.viewer": async () => { const s = await reviewedSnapshot(); return drawTasks({ snapshot: s, role: "viewer", findings: REVIEWED_FINDINGS }); },
  // Issue #1573: a test nobody ran, where nothing goes back to pi for it, and one that only a person can do.
  "tasks-review-tests.operator": async () => { const s = await tasksSnapshot({ list: TESTS_MISSING, running: [], waiting: [], parked: [], over: { triggers: TESTS_TRIGGERS } }); return drawTasks({ snapshot: s, fleet: tasksFleet(s, { titles: Object.fromEntries(TESTS_MISSING.map((f) => [f.item, "Empty state when an export is empty"])) }) }); },
  "tasks-unread.viewer": async () => { const s = await tasksSnapshot({ over: { work: { read: "unreadable", lanes: null, items: [] } } }); return drawTasks({ snapshot: s, role: "viewer" }); },
});
export const TASKS_PANEL_STATES = Object.freeze(Object.keys(TASKS_DRAW));
