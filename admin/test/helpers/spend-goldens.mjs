import { readerOf } from "./draw-as.mjs";
import assert from "node:assert/strict";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { foldCosts } from "../../src/costs.mjs";
import { attributeRunsToTriggers } from "../../src/read-model.mjs";
import { buildGraphModel } from "../../src/graph-model.mjs";
import { paidOf } from "@edgehero/pi-dispatch/spend-money";
import { paidByDay, paidTables } from "../../src/spend-data.mjs";
import { loginSpend } from "./spend-logins.mjs";
import { creditFixture } from "./logins-fixture.mjs";
import { fleetBudget, fleetCapacity, fleetDelivered, fleetMetrics, fleetPayload, fleetRecords, fleetSubscriptions } from "./spend-fleet.mjs";
import { assembleInsightsView, capacityViewOf, spendSummaryOf, spendChartsOf } from "../../src/insights-assembly.mjs";
import { computeCapacity } from "@edgehero/pi-dispatch/capacity";
import { deploymentWindowsAt, valkeyEndpointTag } from "@edgehero/pi-dispatch/dollar-budget";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";

// Real renderers and pure data folds, with the same frozen clock as the deployment goldens. No network or files.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
export const SPEND_HOSTILE_REASON = "Needs <img src=x onerror=alert(1)> & review\u202e\u0001";
const pricing = { isZeroRated: () => false, reprice: (q) => ({ usd: (q.input + q.output) / 1000, ratesVersion: "fixture" }) };
const records = () => [0, 1, 2].map((i) => ({ jobId: `gh-spend-${i}`, kind: "github", target: "acme/web#4", repo: "acme/web", project: i === 2 ? "ops" : "web", host: ["build3", "mini1", "mini2"][i], flow: i === 2 ? "review" : "fix", outcome: "completed", startedAt: iso(NOW - (i + 1) * HOUR), endedAt: iso(NOW - (i + .5) * HOUR), queuedAt: iso(NOW - (i + 1) * HOUR - (i + 1) * 10000), exitCode: 0, capacity: { slots: i + 2, memMiB: 8192, cpuCenti: 400, cpus: 4 }, size: { memMiB: 1024, cpuCenti: 100, source: "project" }, tokens: { input: 100, output: 20, total: 120, metered: true, cost: (i + 1) / 10 }, dollars: { settledMicros: (i + 1) * 100000 }, usage: { v: 1, truncated: 0, models: [{ provider: "acme", model: "model-1", calls: 1, input: 100, output: 20, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, total: 120, cost: (i + 1) / 10 }] } }));
const TRIGGERS = { count: 2, triggers: [{ type: "cron", index: 0, id: "nightly", pattern: "0 3 * * *", folder: "/srv/work/site", flow: "fix", packages: true }, { type: "label", index: 1, any: ["pi"], forge: "github", flow: "review", disarmed: { at: iso(NOW - HOUR), jobId: "gh-spent-one" }, packages: true }] };
/**
 * The fold as `assembleCosts` builds it: joined to this deployment's triggers. With no join `byTrigger` is null, which on a real page only a triggers file
 * that could not be read leaves, so that state has its own golden. REJECTED: leaving the join out of the shared fixture, which drew an empty table over runs.
 */
const foldOf = (rs, piAiPin = "fixture") => foldCosts({ records: rs, subscriptions: [], pricing, nowMs: NOW, piAiPin, sinceMs: NOW - 7 * DAY, triggerJoin: attributeRunsToTriggers({ records: rs, triggers: TRIGGERS.triggers }) });
const graph = () => buildGraphModel({
  triggers: TRIGGERS,
  schedulers: [{ key: "nightly", name: "local", pattern: "0 3 * * *", next: NOW + HOUR, overdueMs: 0 }],
  folderSkills: { "/srv/work/site": { head: "abcdef123456", truncated: false, unreachable: null, skills: [{ name: "fix", aiTrigger: true, mentions: [{ name: "notify", strong: true }] }, { name: "notify", aiTrigger: true, mentions: [] }, { name: "orphan", aiTrigger: false, mentions: [] },
    // Issue #1355: a skill that declares its steps, one of them another skill's work; its text names one more, which is then no call.
    { name: "ship", aiTrigger: true, mentions: [{ name: "fix", strong: true }], steps: [{ id: "build", name: "Build it" }, { id: "tell", name: "Tell the team", uses: "notify" }, { id: "log", name: "Write the changelog", uses: "changelog" }] }] } },
  overlaySkills: { skills: [], truncated: false, unreachable: null }, stagedSkills: { skills: [], unenumerable: [], truncated: false },
  cronStats: { byId: { nightly: { runs: 3, lastOutcome: "completed", lastEndedAt: iso(NOW - HOUR) } } },
  runJoin: { byIndex: { 1: { runs: 1, lastOutcome: "completed", lastEndedAt: iso(NOW - HOUR) } }, unattributed: 1 },
  chainEdges: { edges: [], refusals: { fix: 1 }, truncated: false },
  caps: { chainDepthMax: 1, chainMaxPerJob: 2, windowDays: 30 }, nowMs: NOW,
});
/**
 * Issue #1318: what the last portfolio snapshot gave per project, as `assembleAllocationView` carries `alloc:snapshot`: web
 * keeps a roadmap and finished twelve items, in part as every host gives it today; ops keeps none and finished too few to measure.
 */
export const SPLIT_SNAPSHOT = Object.freeze({
  at: iso(NOW - DAY),
  triggerId: "pm-weekly",
  jobId: "gh-portfolio",
  projects: {
    _other: { roadmap: null, roadmapWhy: "not-a-project", itemCost: null, itemCostWhy: "not-a-project" },
    web: { roadmap: { mode: "keep", now: 2, next: 4, later: 7, notPlanned: 1, waiting: 1, blocked: 1, openPullRequests: 2, done14d: 3 }, itemCost: { items: 12, medianMicros: 610000, p80Micros: 1400000, medianDays: 2, p80Days: 6, complete: false } },
    ops: { roadmap: null, roadmapWhy: "off", itemCost: null, itemCostWhy: "too-few-items" },
  },
});
/** What Spend's pages read of `rs` beside the fold: what was paid and what plans carried, by every group and by day (issue #1361). */
export function paidParts(rs) {
  const join = attributeRunsToTriggers({ records: rs, triggers: TRIGGERS.triggers });
  const tables = paidTables(rs, { pricing, join });
  return { paid: { window: paidOf(rs, { pricing }), ...tables }, paid24h: tables.model, paidDays: paidByDay(rs, { sinceMs: NOW - 7 * DAY, nowMs: NOW, pricing }), repoProjects: { "github:acme/web": ["ops", "web"] } };
}
export function spendFixture() {
  const rs = records();
  const fold = foldOf(rs);
  const hosts = [{ name: "build3", fpEnvelope: "fixture-digest", jobsMore: "0", jobs: [{ id: "gh-live", p: "web", at: NOW - HOUR, h: 2000000, ha: NOW - HOUR }] }];
  const budget = { day: { reserved: 3, cap: 10, state: "ok" }, week: { reserved: 7, cap: 30, state: "ok" }, month: { reserved: 12, cap: 100, state: "ok" }, softHoldPct: 80, tokens: { spent: 360, cap: 10000 }, scoped: [], dollars: { windows: [{ ledger: "deployment", name: "Deployment", window: "day", counterMicros: 2600000, capMicros: 10000000 }, { ledger: "deployment", name: "Deployment", window: "week", counterMicros: 2600000, capMicros: 50000000 }] } };
  const envelope = { window: "week", totalMicros: 50000000, floors: { web: 5000000, ops: 0 }, defaultWeights: { web: 3, ops: 1 }, delegation: { enabled: true, writers: ["operator-session", "portfolio-job"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 7 } };
  const state = { planId: "0123456789abcdef", writer: "portfolio-job", jobId: "gh-portfolio", triggerId: "pm-weekly", model: "acme/model-1", appliedAt: iso(NOW - DAY), validUntil: iso(NOW + DAY), clamped: true, allocations: { web: 35000000, ops: 15000000 }, weights: { web: 3, ops: 1 }, unallocated: 0, reasons: { web: SPEND_HOSTILE_REASON, ops: "Keep capacity for maintenance." } };
  const allocation = { window: "week", totalMicros: 50000000, floors: envelope.floors, delegation: true, digest: "fixture-digest", envelope, hosts, state, spend: { deployment: 2600000, projects: { web: 2300000, ops: 300000 } }, counts: { refusals: { "allocation-cap": 2, "envelope-mismatch": 1, "portfolio-no-envelope": 0, "portfolio-snapshot-oversize": 0 }, plans: { applied: 1 } }, log: [{ at: iso(NOW - DAY), writer: "portfolio-job", outcome: "applied", host: "build3", planId: "0123456789abcdef", weights: state.weights }, { at: iso(NOW - 2 * DAY), writer: "operator-session", outcome: "applied", host: "mini1", planId: "fedcba9876543210", weights: { web: 1, ops: 1 } }, { at: iso(NOW - 3 * DAY), writer: "operator-session", outcome: "duplicate", host: "build3", planId: "fedcba9876543210", weights: { web: 1, ops: 1 } }, { at: iso(NOW - 4 * DAY), writer: "default", outcome: "refused", host: "build3", planId: null, weights: null }], snapshot: SPLIT_SNAPSHOT };
  return { ...paidParts(rs), nowMs: NOW, window: "7d", projects: [{ id: "web", name: "Web" }, { id: "ops", name: "Operations" }], fold, recent24h: fold, graph: graph(), budget, hosts, spend: { ...spendSummaryOf({ records: rs, hosts, budget, nowMs: NOW, jobCapMicros: 2000000 }), ...spendChartsOf({ records: rs, sinceMs: NOW - 7 * DAY, nowMs: NOW, jobCapMicros: 2000000, heldMicros: 2000000 }) }, allocation, meteredCostsMicros: [100000, 200000, 300000], capacity: capacityViewOf(computeCapacity({ records: rs, windowStartMs: NOW - DAY, nowMs: NOW, bucketMs: HOUR }), { consoleDetails: true }), sizing: null };
}

export async function drawSpend(page = "insights", { role = "operator", query = "range=7d", payload = spendFixture(), whatIf = null, readOnly = false, metrics = fleetMetrics(), plans = fleetSubscriptions(), loginText = undefined } = {}) {
  role = readerOf(page, role);
  payload = await payload;
  const parsed = parsePageQuery(page, query);
  assert.ok(parsed.query, parsed.refusal);
  const data = await loadPageData(page, parsed.query, { now: () => NOW, insights: async () => { if (payload instanceof Error) throw payload; return payload; }, pricedModels: () => ["acme/model-1", "acme/model-2"], whatIf: async () => whatIf, metricsFile: async () => metrics, ...(loginText === undefined ? {} : { loginText: async () => loginText }), fleet: { subscriptionAuth: async () => plans, parkedCount: async () => 0 } }, { role });
  const ctx = { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, maxStreams: 4 };
  const out = await renderPage(page, ctx);
  assert.equal(out.status, 200);
  for (const { id, html } of await pagePanels(page, ctx)) assert.ok(String(out.html).includes(`id="${id}" data-panel>${html}</`), `${page}: panel ${id} matches its renderer`);
  return String(out.html);
}
// As `assembleAllocationView` answers a split it could not read: the envelope file's facts and `unreachable`, no split.
export const allocationUnread = () => { const p = spendFixture(); const { window, totalMicros, floors, delegation, digest, envelope, hosts } = p.allocation; return { ...p, allocation: { window, totalMicros, floors, delegation, digest, envelope, hosts, unreachable: "unavailable" } }; };
const allocationState = (over) => { const p = spendFixture(); return { ...p, allocation: { ...p.allocation, ...over } }; };
function recordMoneyState(kind) {
  const p = spendFixture();
  const base = records()[0];
  const paid = { ...base, endedAt: iso(NOW - 1000), dollars: { basis: "unreserved", settledMicros: 0 }, tokens: { ...base.tokens, cost: 7, metered: true }, usage: { models: [{ ...base.usage.models[0], cost: 7 }] } };
  const unknown = { ...base, jobId: "gh-unknown-cost", endedAt: iso(NOW - 1000), dollars: { basis: "unreserved", settledMicros: 0 }, tokens: null, usage: null };
  const rs = kind === "unknown" ? [unknown] : kind === "partial" ? [paid, unknown] : [paid];
  const budget = kind === "partial" ? p.budget : {};
  const currentFold = foldOf(rs);
  return { ...p, ...paidParts(rs), budget, fold: currentFold, recent24h: currentFold, spend: { ...spendSummaryOf({ records: rs, hosts: [], budget, nowMs: NOW, jobCapMicros: 2000000 }), ...spendChartsOf({ records: rs, sinceMs: NOW - 7 * DAY, nowMs: NOW, jobCapMicros: 2000000, heldMicros: 0 }) } };
}
// Issue #807: a run that reserved at 23:50 UTC and ended at 00:10. Its money is in yesterday's day counter (and this
// week's), so the fixture's day counter is unchanged and its week counter holds it; its record says so in `reservedIn`,
// stamped with the tag of the Valkey the page reads the counters from.
function midnightRunState() {
  const p = spendFixture();
  const base = records()[0];
  const dayStart = Math.floor(NOW / DAY) * DAY;
  const reservedAt = deploymentWindowsAt(dayStart - 10 * 60_000);
  const valkeyTag = valkeyEndpointTag("redis://127.0.0.1:6379");
  const crossing = { ...base, jobId: "gh-spend-midnight", startedAt: iso(dayStart - 10 * 60_000), endedAt: iso(dayStart + 10 * 60_000), queuedAt: iso(dayStart - 11 * 60_000), tokens: { ...base.tokens, cost: .4 }, dollars: { settledMicros: 400000, reservedIn: { day: reservedAt.day.bucket, week: reservedAt.week.bucket, month: reservedAt.month.bucket, valkey: valkeyTag } }, usage: { ...base.usage, models: [{ ...base.usage.models[0], cost: .4 }] } };
  const rs = [...records(), crossing];
  const budget = { ...p.budget, dollars: { windows: p.budget.dollars.windows.map((w) => w.window === "week" ? { ...w, counterMicros: w.counterMicros + 400000 } : w) } };
  const fold = foldCosts({ records: rs, subscriptions: [], pricing, nowMs: NOW, piAiPin: "fixture", sinceMs: NOW - 7 * DAY });
  return { ...p, ...paidParts(rs), budget, fold, recent24h: fold, spend: { ...spendSummaryOf({ records: rs, hosts: p.hosts, budget, nowMs: NOW, jobCapMicros: 2000000, valkeyTag }), ...spendChartsOf({ records: rs, sinceMs: NOW - 7 * DAY, nowMs: NOW, jobCapMicros: 2000000, heldMicros: 2000000 }) } };
}
/** The run records of no machine read, as the assembly answers it: no sum, no day, no table. */
export function recordsUnread() {
  const p = spendFixture();
  return { ...p, fold: null, recent24h: null, paid: undefined, paidDays: undefined, paid24h: undefined, spend: { ...p.spend, daily: null }, records: { fromMs: NOW, partial: true, others: true, short: true } };
}
const LOST_MONTH = [{ ledger: "deployment", name: "Deployment", window: "month", counterMicros: 5_200_000, capMicros: 400_000_000 }];
/** A week's counter that holds less than the machines' own runs, as after a restore (issue #1361). */
function lostCounterState(over = {}, more = []) {
  return fleetPayload("spend", { budget: fleetBudget({ dollars: { windows: [{ ledger: "deployment", name: "Deployment", window: "day", counterMicros: 11_040_000, capMicros: 25_000_000 }, { ledger: "deployment", name: "Deployment", window: "week", counterMicros: 4_100_000, capMicros: 100_000_000 }, ...more] } }), ...over });
}
/** Names as long as they may be, and one that is markup. */
function longNames() {
  const long = "a-very-long-name-of-a-skill-that-somebody-really-gave-it-in-a-re";
  return fleetRecords().map((r, i) => ({ ...r, ...(i % 6 === 1 ? { flow: long, target: `acme/${"a-repository-with-a-name-that-does-not-end".repeat(2)}#1`, model: "a-model/with-a-name:that-goes-on-and-on-2026-10-08-preview-long-context", usage: r.usage && { ...r.usage, models: r.usage.models.map((m) => ({ ...m, model: "a-model/with-a-name:that-goes-on-and-on-2026-10-08-preview-long-context" })) } } : i % 6 === 2 ? { flow: "<script>alert(1)</script>" } : {}) }));
}
/** The first plan is full with its credit used up, the second's machine is away, and nobody knows what a third spent. */
function creditsShut(s, { row, now }) {
  row("claude-team").credit = creditFixture(now, { spent: 100_000_000, reserved: 0, left: 0 });
  row("claude-own").state = "other-host"; delete s.hosts.mini2;
  Object.assign(row("chatgpt-main").credit, { spent: null, reserved: null, left: null, before: null, sure: null, start: null, end: null, closed: "count-unknown" });
}
function twelveLogins(s, { row }) {
  for (let i = 1; i <= 8; i += 1) {
    const id = `claude-${i}${i === 1 ? "x".repeat(50) : ""}`;
    s.connections.push({ ...row("claude-own"), id, name: i === 1 ? "Claude for the whole platform team and its night shift, two" : `Claude, team ${i}`, plan: null });
    s.hosts.mini2.logins[id] = { provider: "anthropic", ownerHost: "mini2" };
  }
}
/** The runs whose cost is known, each: what more or less was paid is said over those alone. */
const pricedRecords = () => fleetRecords().filter((r) => r.dollars !== null);
/** Every sixth run was with Antigravity, on two machines (issue #1843): one run did not say what it took, and one died before its meter spoke. */
export const agentRecords = () => fleetRecords().map((r, i) => (i % 6 === 2 ? { ...r, host: i % 12 === 2 ? "mini1" : "build3", provider: "google-ai-ultra", model: "gemini-4-neon", agent: "antigravity", notionalProviders: undefined, dollars: null, usage: null, tokens: i === 8 ? null : { input: 40_000, output: 4_000, total: 44_000, metered: true, cost: 0 }, ...(i === 14 ? {} : { planUsed: [{ window: "five-hour", used: 9, after: 40 }, { window: "seven-day", used: 2.4, after: 31 }] }) } : r));
const states = {
  "spend-other-agent.operator": () => drawSpend("insights", { payload: fleetPayload("spend", { records: agentRecords() }) }),
  "spend-other-agent.viewer": () => drawSpend("insights", { role: "viewer", payload: fleetPayload("spend", { role: "viewer", records: agentRecords() }) }),
  "spend-breakdown-other-agent.operator": () => drawSpend("insights-breakdown", { payload: fleetPayload("breakdown", { records: agentRecords() }) }),
  "spend-no-dollar-window.viewer": () => drawSpend("insights", { role: "viewer", payload: recordMoneyState("paid") }),
  "spend-partial-money.viewer": () => drawSpend("insights", { role: "viewer", payload: recordMoneyState("partial") }),
  "spend-unknown-money.viewer": () => drawSpend("insights", { role: "viewer", payload: recordMoneyState("unknown") }),
  "spend-plan-model.viewer": () => { const p = spendFixture(); p.paid24h = [...p.paid24h, { ...p.paid24h[0], key: "plan-provider/plan-model", runs: 1, planRuns: 1, paidMicros: 0, paidUnpriced: 0, planListMicros: 1_250_000, planListUnknown: 0 }]; p.triggersByModel = { "plan-provider/plan-model": ["row 2"] }; return drawSpend("insights", { role: "viewer", payload: p }); },
  "spend-whatif-runs.viewer": () => drawSpend("insights", { role: "viewer", query: "range=7d&whatif=acme/model-2&runs=24h", whatIf: { runSet: { class: "estimated", usd: .3, originalUsd: .6, runs: 3, excluded: 1, coverage: .75, ratesVersion: "fixture", planId: "work" } } }),
  "spend-whatif-flow.viewer": () => drawSpend("insights-breakdown", { role: "viewer", query: "range=7d&whatif=acme/model-2&flow=fix", whatIf: { result: { class: "estimated", usd: .4, perRun: .2, windowRuns: 2, coverage: 1, excluded: 0, ratesVersion: "fixture" } } }),
  // Issues #1605 and #1606: two logins of one provider and three credits, as each reads it; then what a full plan with no credit left, a
  // machine that is away, many logins and long names look like, and runs on a credit where nobody could read the logins now.
  "spend-credit.operator": async () => drawSpend("insights", await loginSpend()),
  "spend-credit.viewer": async () => drawSpend("insights", await loginSpend({ role: "viewer" })),
  "spend-credit-agent.viewer": async () => drawSpend("insights", await loginSpend({ role: "agent" })),
  "spend-credit-shut.viewer": async () => drawSpend("insights", await loginSpend({ role: "viewer", change: creditsShut })),
  "spend-credit-twelve.operator": async () => drawSpend("insights", await loginSpend({ change: twelveLogins })),
  "spend-credit-unread.viewer": async () => drawSpend("insights", { ...await loginSpend({ role: "viewer" }), plans: null }),
  "spend-breakdown-credit.operator": async () => drawSpend("insights-breakdown", await loginSpend({ view: "breakdown" })),
  "spend-breakdown-credit.viewer": async () => drawSpend("insights-breakdown", await loginSpend({ view: "breakdown", role: "viewer" })),
  "spend-populated.operator": () => drawSpend("insights", { payload: fleetPayload() }),
  "spend-populated.viewer": () => drawSpend("insights", { role: "viewer", query: "range=7d&paths=full", payload: fleetPayload("spend", { role: "viewer" }) }),
  // Issue #1361: a console that takes no changes; one project; ninety days whose first half no machine kept; and a deployment that ran nothing.
  // Issue #1724: how much more was paid than in the 7 days before, and the automation that made most of it; for a viewer too, and less than before.
  "spend-more.operator": async () => { const p = await fleetPayload("spend", { records: pricedRecords() }); p.change = { nowMicros: 43_260_000, beforeMicros: 31_160_000, moreMicros: 12_100_000, runsBefore: 9, most: { index: 0, label: "Fix billing issues", moreMicros: 9_400_000 } }; return drawSpend("insights", { payload: p }); },
  "spend-less.viewer": async () => { const p = await fleetPayload("spend", { role: "viewer", records: pricedRecords() }); p.change = { nowMicros: 43_260_000, beforeMicros: 50_160_000, moreMicros: -6_900_000, runsBefore: 14, most: null }; return drawSpend("insights", { role: "viewer", payload: p }); },
  "spend-read-only.operator": () => drawSpend("insights", { readOnly: true, payload: fleetPayload() }),
  "spend-project.viewer": () => drawSpend("insights", { role: "viewer", query: "range=7d&project=api", payload: fleetPayload("spend", { role: "viewer", project: "api" }) }),
  "spend-not-followed-here.operator": () => { const records = fleetRecords(); const lost = { ...records.find((r) => r.jobId === "run-020"), jobId: "run-beside", target: "acme/web#9999" }; return drawSpend("insights", { payload: fleetPayload("spend", { records, delivered: { ...fleetDelivered([...records, lost]), followedHere: false } }) }); },
  "spend-ninety-days.viewer": () => drawSpend("insights", { role: "viewer", query: "range=90d", payload: fleetPayload("spend", { role: "viewer", range: "90d", wholeFromMs: NOW - 40 * DAY, records: fleetRecords({ n: 240, everyMs: 9 * HOUR }) }) }),
  "spend-nothing.operator": () => drawSpend("insights", { metrics: fleetMetrics({ on: false, state: "off", writtenMs: null }), plans: { state: "ready", partial: false, connections: [] }, payload: fleetPayload("spend", { records: [], delivered: { state: "not-started" }, budget: { tokens: {}, dollars: { windows: [] } }, over: { projects: () => ({ projects: [] }), allocation: async () => ({ unset: true }) } }) }),
  "spend-long-names.operator": () => drawSpend("insights", { payload: fleetPayload("spend", { records: longNames() }) }),
  "spend-lost-counter.operator": () => drawSpend("insights", { payload: lostCounterState() }),
  // One always-on automation pays from the counter: no button that could only refuse, and the way by hand.
  "spend-lost-counter-by-hand.operator": () => drawSpend("insights", { payload: lostCounterState({ over: { holders: () => [{ name: "vera", worker: "mini1" }] } }) }),
  // Issue #1716: everything that can fail beside a counter that was lost, in as few words as the page has room for.
  "spend-faults.operator": async () => drawSpend("insights", { payload: { ...(await lostCounterState()), hostsReadInPart: true, plansUnread: true, projectsUnreadable: true } }),
  // Issue #1716: more than one is one banner, with a button for each that fits a phone.
  "spend-lost-counters.operator": () => drawSpend("insights", { payload: lostCounterState({}, LOST_MONTH) }),
  "spend-lost-counter.viewer": () => drawSpend("insights", { role: "viewer", payload: lostCounterState() }),
  "spend-metrics-late.operator": () => drawSpend("insights", { metrics: fleetMetrics({ state: "late", writtenMs: NOW - 2 * HOUR }), plans: null, payload: fleetPayload() }),
  // Issue #962: the Spend view whose payload could not be assembled. One card says so; no card draws a zero over nothing.
  "spend-insights-error.viewer": () => drawSpend("insights", { role: "viewer", payload: new Error("assembly failed") }),
  "spend-costs-unreadable.viewer": () => drawSpend("insights", { role: "viewer", payload: recordsUnread() }),
  "spend-unknown-holds.operator": () => { const p = spendFixture(); p.spend.today.unknownHosts = ["old-worker"]; return drawSpend("insights", { payload: p }); },
  "spend-midnight-run.operator": () => drawSpend("insights", { payload: midnightRunState() }),
  "spend-counters-unreadable.operator": () => drawSpend("insights", { payload: { ...spendFixture(), budget: { unreachable: "unavailable", settingsInvalid: true } } }),
  "spend-split.operator": () => drawSpend("insights-budget-split"),
  "spend-split-fleet.operator": () => drawSpend("insights-budget-split", { query: "", payload: fleetPayload("budget-split") }),
  "spend-split-manager-on.operator": () => drawSpend("insights-budget-split", { query: "", payload: fleetPayload("budget-split", { manager: true }) }),
  "spend-split-read-only.operator": () => drawSpend("insights-budget-split", { query: "", readOnly: true, payload: fleetPayload("budget-split", { manager: true }) }),
  "spend-split.viewer": () => drawSpend("insights-budget-split", { role: "viewer" }),
  "spend-split-no-envelope.viewer": () => drawSpend("insights-budget-split", { role: "viewer", payload: allocationState({ unset: true, stored: false }) }),
  // Every machine's envelope is gone and the split is still in Valkey, with no manager on: said, and removed from here.
  "spend-split-kept.operator": () => drawSpend("insights-budget-split", { payload: { ...spendFixture(), allocation: { unset: true, stored: true }, manager: { state: "off" } } }),
  "spend-split-invalid.operator": () => drawSpend("insights-budget-split", { payload: allocationState({ problem: "invalid envelope fields" }) }),
  "spend-split-no-plan.viewer": () => drawSpend("insights-budget-split", { role: "viewer", payload: allocationState({ state: null }) }),
  // Issue #1318: no portfolio snapshot has kept its numbers yet (none ran, or every worker is older), and one a newer worker kept.
  "spend-split-no-snapshot.viewer": () => drawSpend("insights-budget-split", { role: "viewer", payload: allocationState({ snapshot: null }) }),
  "spend-split-snapshot-newer.operator": () => drawSpend("insights-budget-split", { payload: allocationState({ snapshot: { newer: true } }) }),
  "spend-split-mismatch.operator": () => drawSpend("insights-budget-split", { payload: allocationState({ mismatch: true }) }),
  "spend-split-unreachable.viewer": () => drawSpend("insights-budget-split", { role: "viewer", payload: allocationUnread() }),
  "spend-split-newer.viewer": () => drawSpend("insights-budget-split", { role: "viewer", payload: allocationState({ stateProblem: "newer", state: null }) }),
  "spend-split-outside-edit.operator": () => drawSpend("insights-budget-split", { payload: allocationState({ outsideEdit: { at: "10-08 15:00", digest: "01234567", split: "89abcdef" } }) }),
  // Issue #987: what a budget write whose answer was lost leaves on the page for as long as it stays so. The expected key
  // naming an envelope that is not this host's, and an applied split with no row in the history.
  "spend-split-expected-other.operator": () => drawSpend("insights-budget-split", { payload: allocationState({ expectedOther: { expected: "01234567", file: "89abcdef" } }) }),
  "spend-split-history-behind.operator": () => drawSpend("insights-budget-split", { payload: allocationState({ historyBehind: { writer: "operator-revert", at: "10-08 15:00" } }) }),
  "spend-capacity.viewer": () => drawSpend("insights-capacity", { role: "viewer", query: "range=24h" }),
  "spend-capacity-no-time.viewer": () => drawSpend("insights-capacity", { role: "viewer", query: "range=mtd", payload: { ...spendFixture(), capacity: { noTime: true, fromMs: NOW } } }),
  "spend-capacity-unreadable.viewer": () => drawSpend("insights-capacity", { role: "viewer", payload: { ...spendFixture(), capacity: { unreachable: "unavailable" } } }),
  "spend-capacity-machines-unread.viewer": () => { const p = spendFixture(); Object.assign(p.capacity, { venuesUnreadable: true, totalSlots: null }); return drawSpend("insights-capacity", { role: "viewer", query: "range=24h", payload: p }); },
  "spend-capacity-truncated.viewer": () => { const p = spendFixture(); p.capacity.truncated = true; p.capacity.fleet.incomplete = true; for (const h of p.capacity.hosts) h.truncated = true; return drawSpend("insights-capacity", { role: "viewer", payload: p }); },
  // Issue #1716: a week of a real fleet; machines and projects of long names, more of them than the page draws; and one with almost no room.
  "spend-capacity-fleet.operator": () => drawSpend("insights-capacity", { query: "range=7d", payload: { ...spendFixture(), capacity: fleetCapacity() } }),
  "spend-capacity-many.operator": () => drawSpend("insights-capacity", { query: "range=30d", payload: { ...spendFixture(), capacity: fleetCapacity({ days: 30, every: 4, gap: [null], machines: Array.from({ length: 11 }, (_, i) => [i === 0 ? "build-machine-in-the-basement-of-the-second-office-on-the-left" : `runner-${String(i).padStart(2, "0")}`, 1 + (i % 4)]), projects: ["a-project-with-a-very-long-name-that-nobody-shortened", "web", "api", "docs", "infra", "ops", "billing", "mobile", null] }) } }),
  "spend-capacity-full.operator": () => drawSpend("insights-capacity", { query: "range=7d", payload: { ...spendFixture(), capacity: (() => { const c = fleetCapacity(); return { ...c, fleet: { ...c.fleet, busyPerMille: 910, waits: { n: 400, p50Ms: 14 * 60_000, p95Ms: 3 * HOUR } } }; })() } }),
  // Issue #1136: residents' share of memory under Promised memory, through the console's own path: the capacity view's
  // assembly (`assembleInsightsView`) over the fixture's report and the registry rows its own read answers, each host's
  // reservation as its worker publishes it. mini2's memory budget is off, so the line gives the GiB and no share of a budget.
  "spend-capacity-residents.viewer": async () => {
    const p = spendFixture();
    const rows = [{ name: "build3", budgetMemMiB: "8192", residentMemMiB: "0", residentCpuCenti: "0", residentCount: "0" }, { name: "mini1", budgetMemMiB: "8192" }, { name: "mini2", budgetMemMiB: "off", residentMemMiB: "1024", residentCpuCenti: "50", residentCount: "1" }];
    const pricing = { listPricedModels: () => [], getPricedModel: () => null, isZeroRated: () => false, reprice: () => ({ usd: 0 }), piAiVersion: () => "fixture" };
    const view = await assembleInsightsView({ valkeyUrl: "redis://fixture.invalid/0", logsDir: "/nowhere" }, "24h", { view: "capacity", pricing, nowMs: NOW, reads: { capacity: async () => structuredClone(p.capacity), hosts: async () => ({ hosts: rows }) } });
    return drawSpend("insights-capacity", { role: "viewer", query: "range=24h", payload: { ...p, capacity: view.capacity } });
  },
  "spend-breakdown-fleet.operator": () => drawSpend("insights-breakdown", { query: "range=7d&paths=full", payload: fleetPayload("breakdown", { fullPaths: true }) }),
  "spend-breakdown-read-only.operator": () => drawSpend("insights-breakdown", { readOnly: true, payload: fleetPayload("breakdown") }),
  "spend-breakdown-plans-unread.operator": () => drawSpend("insights-breakdown", { payload: fleetPayload("breakdown", { over: { subscriptions: () => ({ invalid: "not json" }) } }) }),
  "spend-breakdown.viewer": () => drawSpend("insights-breakdown", { role: "viewer" }),
  "spend-breakdown-unreadable.viewer": () => drawSpend("insights-breakdown", { role: "viewer", payload: { ...spendFixture(), fold: null, paid: undefined, paidDays: undefined } }),
  "spend-breakdown-triggers-unread.viewer": () => { const p = spendFixture(); p.fold = foldCosts({ records: records(), subscriptions: [], pricing, nowMs: NOW, piAiPin: "fixture", sinceMs: NOW - 7 * DAY }); p.fold.triggersFile = "refused"; p.paid = { ...p.paid, trigger: null }; return drawSpend("insights-breakdown", { role: "viewer", payload: p }); },
  "spend-breakdown-empty.viewer": () => { const p = spendFixture(); p.fold = foldOf([], null); Object.assign(p, paidParts([])); return drawSpend("insights-breakdown", { role: "viewer", payload: p }); },
  "spend-whatif-unknown.viewer": () => drawSpend("insights-breakdown", { role: "viewer", query: "range=7d&whatif=acme/missing&flow=fix", whatIf: { unknown: true, near: ["acme/model-1"] } }),
  "spend-whatif-seeded.viewer": () => drawSpend("insights-breakdown", { role: "viewer", query: "range=7d&whatif=acme/model-1&flow=fix", whatIf: { result: { class: "seeded", low: .5, high: 5, note: "unmeasured (OQ-002)" } } }),
};
export const SPEND_DRAW = Object.freeze(states);
export const SPEND_PANEL_STATES = Object.freeze(Object.keys(states));
