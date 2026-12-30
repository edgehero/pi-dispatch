/**
 * A deployment whose runs were followed, for the Outcomes page and every other page that draws outcomes (issue #1308): four projects on
 * GitHub and Forgejo, their runs, and what became of each, counted by the worker's own reader over injected facts. One frozen clock, no
 * network, no file. Each page is loaded by the console's own loader, so its filters, its role's copy and its reads are the real ones.
 */
import { readerOf } from "./draw-as.mjs";
import { goalsDeps } from "./goal-reads.mjs";
import assert from "node:assert/strict";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { computeOutcomes, outcomesByWeek } from "@edgehero/pi-dispatch/outcomes";
import { cleanOutcome } from "@edgehero/pi-dispatch/outcome-record";
import { weekOf } from "@edgehero/pi-dispatch/week-record";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const sha = (n) => String(n).padStart(40, "0").replace(/^0/, "a");
export const OUTCOME_NAMES = Object.freeze([{ key: "rule:0", label: "Fix frontend issues", index: 0 }, { key: "rule:1", label: "Fix api issues", index: 1 }, { key: "cron:docs-weekly", label: "docs (Trigger 3)", index: 2 }]);
const WORK = Object.freeze({
  web: { project: "web", target: "acme/web", forge: "github", triggerIndex: 0, flow: "frontend-fix", provider: "anthropic", model: "claude-sonnet-5-5" },
  api: { project: "api", target: "acme/api", forge: "github", triggerIndex: 1, flow: "fix", provider: "openrouter", model: "qwen3-coder" },
  docs: { project: "docs", target: "acme/docs", forge: "forgejo", triggerIndex: 1, flow: "fix", provider: "openrouter", model: "qwen3-coder" },
  none: { project: null, target: "acme/tools", forge: "github", triggerIndex: null, flow: null, provider: "openrouter", model: "qwen3-coder" },
});
/** One run as a row: `[work, days ago, what became of it]`. A pull request's number stands on its run. */
const MERGED = { delivery: "merged", firstPass: true, checks: { passed: 9, failed: 0 }, review: "approve", after: "watching" };
const ROWS = [
  ["web", 0.2, { delivery: "open", checks: { passed: 4, failed: 0, pending: 5, state: "pending" }, review: null, usd: 0.49 }],
  ["web", 0.6, { ...MERGED, plan: 1.1 }],
  ["api", 0.9, { ...MERGED, firstPass: false, checksEditable: true, usd: 1.9, review: "reject" }],
  ["docs", 1.1, { change: "none", delivery: "none", usd: 0.22 }],
  ["api", 1.4, { outcome: "failed", reason: "runner-error", change: "none", delivery: "none", usd: null }],
  ["api", 2.1, { ...MERGED, after: "reverted", usd: 0.8 }],
  ["web", 2.4, { delivery: "closed", checks: { passed: 5, failed: 3, state: "failed" }, usd: 0.7 }],
  ["none", 2.9, { change: "pushed", delivery: "none", checks: { state: "none" }, usd: 0.31 }],
  ["api", 3.3, { ...MERGED, after: "checks-failed", mergedBy: "grant", usd: 0.66 }],
  ["web", 3.8, { change: "none", delivery: "none", reason: "awaiting-input", usd: 0.05 }],
  ["docs", 4.2, { ...MERGED, after: "unknown", usd: 0.12, touched: true }],
];
/** A run whose looks got no answer: what it changed and delivered is not known, so no count is whole. */
const UNREAD = ["api", 1.5, { outcome: "failed", reason: "runner-error", change: "unknown", delivery: "unknown", checks: { state: "unreadable" }, usd: null, read: false }];
const PLAIN = Array.from({ length: 19 }, (_, i) => [["web", "api", "docs"][i % 3], 4.4 + i * 0.13, { ...MERGED, after: i % 2 ? "stable" : "watching", usd: 0.4 + (i % 5) * 0.2 }]);
const OLD = Array.from({ length: 9 }, (_, i) => [["web", "api"][i % 2], 9 + i * 7, { ...MERGED, after: "stable", usd: 0.9 }]);
/** The runs and what became of them; `rows` replaces them, `extra` adds run records nobody followed. */
export function outcomeWorld({ rows = [...ROWS, ...PLAIN, ...OLD], extra = [], now = NOW } = {}) {
  const records = [], outcomes = [], events = [];
  rows.forEach(([work, days, o], i) => {
    const w = typeof work === "string" ? WORK[work] : work, n = 500 + i, jobId = `gh-${(0x4c2e + i * 7).toString(16)}`, endedAt = now - Math.round(days * DAY);
    const pull = ["merged", "open", "closed"].includes(o.delivery) ? n + 300 : null, mergedAt = o.delivery === "merged" ? endedAt + 2 * HOUR : null, pushed = (o.change ?? "pushed") === "pushed";
    const cost = o.usd ?? 0;
    records.push({
      jobId, kind: w.forge, target: `${w.target}#${n}`, project: w.project, flow: w.flow, triggerIndex: w.triggerIndex, provider: w.provider, model: w.model, outcome: o.outcome ?? "completed", ...(o.reason ? { reason: o.reason } : {}), exitCode: o.outcome === "failed" ? 1 : 0, host: "mini1",
      jobCreatedAt: iso(endedAt - HOUR), startedAt: iso(endedAt - HOUR), endedAt: iso(endedAt), dollars: o.usd === null ? null : { settledMicros: Math.round(cost * 1e6) }, tokens: o.usd === null ? null : { cost: cost + (o.plan ?? 0), ...(o.plan ? { costNotional: o.plan } : {}) },
    });
    if (o.touched) events.push({ v: 1, id: String(i).padStart(64, "0"), type: "touch", runId: jobId, cause: "question-answer", at: endedAt - HOUR / 2 });
    const checks = o.checks ? { state: "passed", passed: null, failed: null, pending: o.checks.passed === undefined ? null : 0, ...o.checks, at: iso(endedAt + HOUR / 4) } : null;
    const record = cleanOutcome({
      v: 1, runId: jobId, repo: `${w.forge}:${w.target}`, kind: w.forge, branch: "issue", endedAt: iso(endedAt), before: sha(n), head: pushed ? sha(n + 5000) : sha(n), change: o.change ?? "pushed", pullRequest: pull, openedAt: pull === null ? null : iso(endedAt),
      checks, checksEditable: pushed ? o.checksEditable === true : null, review: o.review === undefined ? (pushed ? "none" : null) : o.review, delivery: o.delivery === "merged" && o.firstPass === false ? "moved" : o.delivery, mergedAt: mergedAt === null ? null : iso(mergedAt), mergeSeenAt: mergedAt === null ? null : iso(mergedAt + HOUR),
      mergeCommit: mergedAt === null ? null : sha(n + 9000), mergedBy: mergedAt === null ? null : o.mergedBy ?? "other", firstPass: o.firstPass ?? null, after: o.after ?? null, afterChecks: null, revertedAt: o.after === "reverted" ? iso(mergedAt + 5 * HOUR) : null, requests: 4,
      looks: [{ step: "look-0", at: iso(endedAt), read: o.read !== false }, ...(mergedAt === null || mergedAt + HOUR > now ? [] : [{ step: "delivery-1d", at: iso(mergedAt + HOUR), read: true }])],
    });
    assert.ok(record, `outcome of run ${i} is within its contract`);
    outcomes.push(record);
  });
  return { records: [...records, ...extra], outcomes, events, now };
}
/** The report as `readOutcomes` gives it over `world`; `fromMs` where the records begin, `reasons` what the store said of them. */
export function outcomeReport(world, { days = 7, filters = {}, fromMs = world.now - 91 * DAY, reasons = [], state = "ready", followedHere = true, weeks = false } = {}) {
  const report = computeOutcomes({ outcomes: state === "ready" ? world.outcomes : [], records: state === "ready" ? world.records : [], events: world.events, nowMs: world.now, windowDays: days, filters, coverage: { fromMs, touchFromMs: fromMs, reasons } });
  if (weeks && state === "ready") report.weeks = outcomeReport(world, { days: 90, filters, fromMs, reasons }).byWeek;
  return { ...report, state, followedHere, byWeek: days === 90 ? outcomesByWeek(report) : null };
}
/** A run record nobody followed, `days` ago. */
export const missedRun = (days, over = {}, now = NOW) => ({ jobId: `gh-missed-${String(days).replace(".", "-")}`, kind: "github", target: "acme/web#990", project: "web", flow: "frontend-fix", triggerIndex: 0, provider: "anthropic", model: "claude-sonnet-5-5", outcome: "completed", exitCode: 0, host: "mini2", startedAt: iso(now - days * DAY - HOUR), endedAt: iso(now - days * DAY), dollars: { settledMicros: 100_000 }, tokens: { cost: 0.1 }, ...over });

/** The console's own read of outcomes (`deps.outcomes`) over a world: a page of another file draws its card from it. `options` as `outcomeReport`'s. */
export const outcomesOver = (world = outcomeWorld(), options = {}) => async ({ days, filters }) => ({ report: outcomeReport(world, { days, filters, ...options }), names: OUTCOME_NAMES });
export const cannedOutcomes = outcomesOver();

const TITLES = { web: "Sort exports by date", api: "Export filters", docs: "Export guide" };
export const outcomesSnapshot = () => ({
  doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1, sealKeyId: "k1" }, { name: "build3", hostRequests: 1, sealKeyId: "k2" }],
  triggers: { count: 3, triggers: OUTCOME_NAMES.map(({ label, index }) => ({ index, type: "label", any: ["pi"], forge: "github", name: label })) },
  projects: { projects: ["web", "api", "docs"].map((id) => ({ id, ...(id === "api" && { goal: { name: "The billing launch", date: "2027-01-15" } }) })) },
});
/** The card's four weeks of api, as a worker kept them (issue #1572): counts, what was paid and what plans carried, in micros. */
export const WEEK_ROWS = Object.freeze([
  ["2026-11-09", [2, 1, 0, 0], 4_800_000, 6_600_000], ["2026-11-16", [4, 1, 0, 0], 7_600_000, 11_200_000], ["2026-11-23", [4, 1, 1, 0], 8_800_000, 12_400_000], ["2026-11-30", [3, 1, 3, 1], 11_100_000, 14_400_000],
]);
export const weekKept = ([week, [product, upkeep, self, none], paid, plan], over = {}) => {
  const at = weekOf(week, "Europe/Amsterdam");
  return {
    v: 1, project: "api", week, zone: at.zone, fromMs: at.fromMs, toMs: at.toMs, closedAt: at.toMs + 3_600_000, finished: { product, upkeep, self, none },
    selfFrom: self > 1 ? [{ automation: "Fix api issues", n: 2 }] : [], tasks: [], runs: 9, paid: { micros: paid, floor: false, estimated: false }, plan: { micros: plan, unknown: false },
    goal: { done: 13, of: 22, moved: 1 }, short: [], days: [], ...over,
  };
};
/** What the console's week service answers: the card's, `over` the week shown. `at` `now` for the one that is not over. */
export const weekGot = (over = {}, { closed = true, record, project = "api" } = {}) => {
  const weeks = WEEK_ROWS.map((row, i) => ({ week: row[0], record: weekKept(row, { project, ...(i === 3 ? over : {}) }) }));
  if (record !== undefined) weeks[3] = { week: weeks[3].week, record };
  return { project, week: "2026-11-30", now: "2026-12-07", last: "2026-11-30", first: "2025-12-01", closed, record: weeks[3].record, weeks };
};
/** The week that is not over: `weekGot` one week on. */
export const weekNow = () => { const got = weekGot({}, { closed: false }); return { ...got, last: "2026-11-23", now: "2026-11-30", first: "2025-11-24" }; };
export const LEARNED = Object.freeze({ state: "ready", partial: false, list: [{
  id: "0123456789abcdef", repo: "github:acme/api", automation: "rule:1", folder: "db/migrations", of: 3, called: "Fix api issues", index: 1, answer: "propose", pageDigest: "a".repeat(64),
  pulls: [{ number: 212, after: "reverted", at: NOW - 2 * DAY }, { number: 198, after: "reverted", at: NOW - 9 * DAY }],
}] });
const learnedWith = (answer, over = {}) => ({ ...LEARNED, list: [{ ...LEARNED.list[0], answer, pageDigest: null, ...over }] });
const DECISIONS = [{ id: "D1", question: "Decide the price of exports", unblocks: ["github:acme/billing#270"] }];

/** One page, through the console's own loader. `read` replaces the report (null: the read failed). */
export async function drawOutcomes(query = "", { role = "operator", readOnly = false, world = outcomeWorld(), options = {}, read, names = OUTCOME_NAMES, titles = true, week = weekGot(), learned = LEARNED, decisions = DECISIONS, projects } = {}) {
  role = readerOf("outcomes", role);
  const parsed = parsePageQuery("outcomes", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const deps = {
    now: () => NOW,
    fleet: {
      snapshot: async () => (projects === undefined ? outcomesSnapshot() : { ...outcomesSnapshot(), projects: { projects } }), parkedCount: async () => 0,
      workTitles: async (items) => ({ titles: titles ? Object.fromEntries(items.map((item) => [item, TITLES[/acme\/(\w+)/.exec(item)?.[1]] ?? "Tidy the tools"])) : {} }),
    },
    goals: goalsDeps({ projects: projects ?? outcomesSnapshot().projects.projects, now: NOW }),
    weeks: { read: async (asked) => { if (week instanceof Error) throw week; return typeof week === "function" ? week(asked) : { ...week, project: asked.project.id }; } },
    learned: async () => { if (learned instanceof Error) throw learned; return learned; },
    roadmap: { decisions: async (ids) => ({ rows: ids.map((project) => ({ project, open: decisions })) }) },
    outcomes: async ({ days, filters }) => { if (read instanceof Error) throw read; return { report: read === undefined ? outcomeReport(world, { days, filters, weeks: true, ...options }) : read, names }; },
  };
  const data = await loadPageData("outcomes", parsed.query, deps, { role });
  const page = await renderPage("outcomes", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, maxStreams: 4 });
  assert.equal(page.status, 200);
  return String(page.html);
}
const LONG = "a-very-long-name-of-a-skill-that-somebody-really-gave-it-in-a-re";
export const LONG_WORK = Object.freeze({ project: "p".repeat(32), target: `${"o".repeat(39)}/${"r".repeat(90)}`, forge: "github", triggerIndex: 4, flow: LONG, provider: "openrouter", model: `${"v".repeat(40)}/${"m".repeat(60)}` });
const longWorld = () => outcomeWorld({ rows: [[LONG_WORK, 0.5, { ...MERGED, usd: 12.34 }], [LONG_WORK, 1.5, { ...MERGED, firstPass: false, checksEditable: true, usd: null }]] });
export const missedWorld = () => outcomeWorld({ rows: [UNREAD, ...ROWS, ...PLAIN, ...OLD], extra: [missedRun(2.5), missedRun(1.2, { target: "acme/web#991" }), missedRun(3.1, { kind: "gitlab", target: "acme/shop#4", project: "docs" }), missedRun(1.9, { kind: "azure", target: "acme/pay/pay#8", project: null })] });
/** Too little was followed to say any zero: one closed pull request, and a run nobody followed. */
export const fewWorld = () => outcomeWorld({ rows: [["web", 1, { delivery: "closed", checks: { state: "unreadable" }, usd: null }]], extra: [missedRun(0.5)] });

/** The week and What it learned in their states (the WorkOutcomesCalm card), each narrowed to api. */
export const WEEK_DRAW = Object.freeze({
  "outcomes-week.operator": () => drawOutcomes("project=api"),
  "outcomes-week.viewer": () => drawOutcomes("project=api", { role: "viewer" }),
  "outcomes-week-no-product.operator": () => drawOutcomes("project=api", { week: weekGot({ finished: { product: 0, upkeep: 2, self: 1, none: 0 }, selfFrom: [] }), learned: learnedWith("no-grant") }),
  "outcomes-week-part.operator": () => drawOutcomes("project=api", { week: weekGot({ short: ["days-gone", "earlier-runs-gone", "costs-unknown"], days: ["2026-11-30", "2026-12-01"], paid: { micros: 11_100_000, floor: true, estimated: false } }), learned: learnedWith("person") }),
  "outcomes-week-unsorted.operator": () => drawOutcomes("project=api", { week: weekGot({ finished: { product: 0, upkeep: 0, self: 0, none: 5 }, selfFrom: [] }), learned: { ...LEARNED, list: [] }, decisions: [] }),
  "outcomes-week-no-goal.operator": () => drawOutcomes("project=api", { week: weekGot({ goal: null }), decisions: [], learned: learnedWith("gone", { called: null, index: null }) }),
  "outcomes-week-now.operator": () => drawOutcomes("project=api&week=now", { week: weekNow(), learned: { state: "not-started", list: [] } }),
  "outcomes-week-none.operator": () => drawOutcomes("project=api&week=2026-11-09", { week: { ...weekGot({}, { record: null }) }, learned: { state: "off", list: [] } }),
  "outcomes-week-unread.operator": () => drawOutcomes("project=api", { week: new Error("down"), learned: new Error("down") }),
  "outcomes-week-readonly.operator": () => drawOutcomes("project=api", { readOnly: true }),
});
export const OUTCOMES_DRAW = Object.freeze({
  "outcomes-populated.operator": () => drawOutcomes(),
  "outcomes-populated.viewer": () => drawOutcomes("", { role: "viewer" }),
  // Issue #1778: a model that another agent than pi worked with too is a line of its own.
  "outcomes-other-agent.operator": () => { const world = outcomeWorld(); return drawOutcomes("by=model", { world: { ...world, records: world.records.map((r, i) => (i % 4 === 1 ? { ...r, provider: "google-ai-ultra", model: "gemini-4-neon", ...(i % 8 === 1 ? { agent: "antigravity" } : {}) } : r)) } }); },
  "outcomes-readonly.operator": () => drawOutcomes("", { readOnly: true, options: { followedHere: false } }),
  "outcomes-empty.operator": () => drawOutcomes("", { world: outcomeWorld({ rows: [] }) }),
  "outcomes-empty.viewer": () => drawOutcomes("", { role: "viewer", world: outcomeWorld({ rows: [] }) }),
  "outcomes-unread.operator": () => drawOutcomes("", { read: null }),
  "outcomes-unread.viewer": () => drawOutcomes("", { role: "viewer", read: null }),
  "outcomes-not-started.operator": () => drawOutcomes("", { options: { state: "not-started", reasons: ["outcomes-not-started"] } }),
  "outcomes-off.operator": () => drawOutcomes("", { options: { state: "off", followedHere: false } }),
  "outcomes-off.viewer": () => drawOutcomes("", { role: "viewer", options: { state: "off", followedHere: false } }),
  // This console's own machine follows none of its runs; the others' numbers stand.
  "outcomes-off-here.operator": () => drawOutcomes("", { options: { followedHere: false } }),
  // Two runs nobody followed, and two on forges nobody follows.
  "outcomes-in-part.operator": () => drawOutcomes("", { world: missedWorld() }),
  "outcomes-few.viewer": () => drawOutcomes("", { role: "viewer", world: fewWorld() }),
  // Every reason the reader may give at once, and one this release has no words for.
  "outcomes-gaps.operator": () => drawOutcomes("days=30", { options: { fromMs: NOW - 12 * DAY, reasons: ["run-history-partial", "run-history-unavailable", "outcomes-index-lost", "outcomes-missing", "outcomes-trimmed", "outcomes-newer", "a-reason-to-come"] } }),
  "outcomes-by-automation.operator": () => drawOutcomes("days=90&by=trigger"),
  "outcomes-by-repository.viewer": () => drawOutcomes("days=90&by=repository", { role: "viewer" }),
  "outcomes-by-forge.operator": () => drawOutcomes("by=forge"),
  // Narrowed to one project and one automation, a number opened, on the list's second page.
  "outcomes-narrowed.operator": () => drawOutcomes("days=30&project=api&trigger=rule:1&show=merged"),
  "outcomes-page-two.operator": () => drawOutcomes("part=2"),
  "outcomes-long-names.operator": () => drawOutcomes("by=model", { world: longWorld(), names: [] }),
  "outcomes-long-names.viewer": () => drawOutcomes("by=repository", { role: "viewer", world: longWorld(), names: [] }),
  ...WEEK_DRAW,
});
export const OUTCOMES_PANEL_STATES = Object.freeze(Object.keys(OUTCOMES_DRAW));
