/**
 * A deployment that spends, for Spend's pages (issue #1361): three machines, four projects, plans, an unpriced local model and ten
 * changes, put together by the console's own assembly (`assembleInsightsView`) over read seams. No network, no file, one frozen clock.
 */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { attributeRunsToTriggers } from "../../src/read-model.mjs";
import { computeOutcomes } from "@edgehero/pi-dispatch/outcomes";
import { foldCosts } from "../../src/costs.mjs";
import { assembleInsightsView, capacityViewOf } from "../../src/insights-assembly.mjs";
import { deploymentWindowsAt, valkeyEndpointTag } from "@edgehero/pi-dispatch/dollar-budget";
import { computeCapacity } from "@edgehero/pi-dispatch/capacity";
import { inProject } from "@edgehero/pi-dispatch/spend-money";
import { spendFixture } from "./spend-goldens.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const micros = (n) => Math.round(n * 1e6);
export const FLEET_PRICING = Object.freeze({ listPricedModels: () => [], getPricedModel: () => null, isZeroRated: () => false, reprice: (q) => ({ usd: ((q.input ?? 0) + (q.output ?? 0) * 4) / 55_000, ratesVersion: "1.11.0" }), piAiVersion: () => "1.11.0" });
export const FLEET_PLANS = Object.freeze([
  { id: "claude-max", vendor: "Anthropic", provider: "anthropic", models: ["claude-*"], price: { amount: 100, currency: "USD", per: "month" }, windows: [{ per: "5h", limit: null, unit: "units", rolling: true }], counterfactualModel: { provider: "anthropic", id: "claude-sonnet-5-5" }, hypothetical: false },
  { id: "kimi", vendor: "Moonshot", provider: "kimi-coding", models: ["*"], price: { amount: 19, currency: "USD", per: "month" }, windows: [{ per: "5h", limit: [1500, 2000], unit: "prompts", rolling: true }], counterfactualModel: { provider: "moonshotai", id: "kimi-k2" }, hypothetical: false },
]);
export const FLEET_TRIGGERS = Object.freeze([
  { type: "label", index: 0, any: ["frontend"], forge: "github", flow: "frontend-fix", name: "Fix frontend issues", packages: true },
  { type: "label", index: 1, any: ["pi"], forge: "github", flow: "fix", packages: true },
  { type: "cron", index: 2, id: "docs-weekly", pattern: "0 7 * * 1", tz: "UTC", folder: "/srv/work/portfolio", flow: "docs", packages: true },
]);
const URL_ = "redis://fixture.invalid/0";
/** The windows a run's money was reserved in, stamped with the Valkey that counted it, as the worker writes them. */
const reservedAt = (ms) => { const at = deploymentWindowsAt(ms); return { day: at.day.bucket, week: at.week.bucket, month: at.month.bucket, valkey: valkeyEndpointTag(URL_) }; };
const MODELS = [["anthropic", "claude-sonnet-5-5"], ["openrouter", "qwen3-coder"], ["kimi-coding", "kimi-k2"], ["ollama", "qwen3"]];
const WORK = [["web", "acme/web", 0, "frontend-fix", 0], ["api", "acme/api", 1, "fix", 1], ["web", "acme/web", 1, "fix", 1], ["docs", null, 2, "docs", 1], ["api", "acme/api", null, "review", 2], ["infra", "acme/infra", null, "release", 1]];
/** `n` runs, the newest a quarter of an hour ago, one every `everyMs` before it; every seventeenth on a model nobody can price. */
export function fleetRecords({ n = 54, everyMs = 3 * HOUR } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const [project, repo, trigger, flow, model] = WORK[i % WORK.length];
    const [provider, id] = i % 17 === 9 ? MODELS[3] : MODELS[model];
    const cost = provider === "ollama" ? null : 0.4 + ((i * 7) % 11) * 0.18;
    const endedAt = NOW - HOUR / 4 - i * everyMs;
    const usage = { provider, model: id, calls: 8, input: 40_000 + (i % 5) * 9_000, output: 4_000, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, total: 44_000 + (i % 5) * 9_000, cost: cost ?? 0 };
    const row = trigger === null ? null : FLEET_TRIGGERS[trigger];
    return {
      jobId: row?.type === "cron" ? `repeat:${row.id}:${endedAt - 26 * 60_000}` : `run-${String(i).padStart(3, "0")}`, kind: row?.type === "cron" ? "local" : "github", ...(repo === null ? { target: "local:/srv/work/portfolio" } : { target: `${repo}#${1000 + i}`, repo }), project, host: ["build3", "mini1", "mini2"][i % 3], flow, ...(row === null ? {} : { triggerIndex: trigger, triggerType: row.type, ...(row.id ? { triggerId: row.id } : {}) }),
      provider, model: id, outcome: i % 13 === 5 ? "failed" : "completed", exitCode: i % 13 === 5 ? 1 : 0, queuedAt: iso(endedAt - 26 * 60_000), startedAt: iso(endedAt - 25 * 60_000), endedAt: iso(endedAt),
      capacity: { slots: 4, memMiB: 16_384, cpuCenti: 800, cpus: 8 }, size: { memMiB: 2048, cpuCenti: 200, source: "project" },
      tokens: cost === null ? null : { input: usage.input, output: usage.output, total: usage.total, metered: true, cost, ...(provider === "anthropic" ? { costNotional: cost } : {}) }, ...(provider === "anthropic" ? { notionalProviders: ["anthropic"] } : {}), usage: cost === null ? null : { v: 1, truncated: 0, models: [usage] },
      dollars: cost === null ? null : { basis: "metered", settledMicros: provider === "anthropic" ? 0 : micros(cost), reservedIn: reservedAt(endedAt - 25 * 60_000) },
    };
  });
}
const outcome = (runId, pullRequest, mergedMs, over = {}) => ({ v: 1, runId, repo: "github:acme/web", pullRequest, change: "pushed", head: "h", openedAt: iso(mergedMs - DAY), endedAt: iso(mergedMs - DAY), delivery: "merged", mergedAt: iso(mergedMs), mergedBy: "human", mergeSeenAt: iso(mergedMs + HOUR), looks: [], touches: [], ...over });
/** Five changes merged in the last week, one of them by a run nobody could price, and one whose end nobody could read. No other run was on them: a forge numbers its items and its pull requests in one row. */
export function fleetDelivered(records) {
  const at = (days) => NOW - days * DAY;
  const outcomes = [["run-008", 201, 0.3], ["run-013", 202, 1.2], ["run-020", 203, 1.6], ["run-026", 204, 2.4], ["run-031", 205, 3.1]].map(([id, pull, days]) => outcome(id, pull, at(days)));
  outcomes.push(outcome("run-036", 206, at(1), { delivery: "open", mergedAt: null, mergeSeenAt: null, looks: [{ step: "look-1", at: iso(at(1)), read: false }] }));
  // The made-up runs without an outcome above were followed and changed nothing; any other run a test adds was followed by nobody.
  const ids = new Set(outcomes.map((o) => o.runId));
  const judged = records.filter((r) => ids.has(r.jobId) || !/^run-\d{3}$/.test(r.jobId));
  return { ...computeOutcomes({ outcomes, records: judged, nowMs: NOW, windowDays: 90, coverage: { fromMs: at(90), touchFromMs: at(90) } }), state: "ready" };
}
/** The same, with a run nobody followed two and a half days ago, read on a machine that follows none of its own. */
export function missedDelivered(daysAgo = 2.5) {
  const records = fleetRecords(), one = records[0], at = iso(NOW - daysAgo * DAY);
  return { ...fleetDelivered([...records, { ...one, jobId: "gh-missed", target: "acme/web#990", endedAt: at, startedAt: at }]), followedHere: false };
}
export const FLEET_SNAPSHOT = Object.freeze({ at: iso(NOW - 3 * DAY), triggerId: "portfolio-manager", jobId: "run-portfolio", projects: {
  _other: { roadmap: null, roadmapWhy: "not-a-project", itemCost: null, itemCostWhy: "not-a-project" },
  web: { roadmap: { mode: "keep", now: 5, next: 6, later: 7 }, itemCost: { items: 12, medianMicros: 910_000, p80Micros: 2_100_000, medianDays: 2, p80Days: 6, complete: true }, outcomes30d: { merged: 24, billedMicros: 24_960_000, costPerMergedMicros: 1_040_000, autonomous: 9, complete: true } },
  api: { roadmap: { mode: "keep", now: 3, next: 4, later: 2 }, itemCost: null, itemCostWhy: "too-few-items", outcomes30d: { merged: 12, billedMicros: 22_200_000, costPerMergedMicros: 1_850_000, autonomous: 2, complete: false } },
  docs: { roadmap: null, roadmapWhy: "off", itemCost: null, itemCostWhy: "off", outcomes30d: null, outcomes30dWhy: "unread" },
} });
const PROJECTS = [["web", "Web"], ["api", "API"], ["docs", "Docs"], ["infra", "Infra"]].map(([id, name]) => ({ id, name }));
const HOSTS = ["build3", "mini1", "mini2"].map((name, i) => ({ name, fpEnvelope: "fixture-digest", concurrency: "4", jobsMore: "0", backends: i === 0 ? "blessed=podman;default=podman" : "blessed=docker;default=docker", jobs: i === 0 ? JSON.stringify([{ id: "run-live", p: "web", at: NOW - HOUR, h: 4_000_000, ha: NOW - HOUR }]) : "[]" }));
function allocationOf(snapshot = FLEET_SNAPSHOT) {
  const envelope = { window: "week", totalMicros: 120_000_000, floors: { web: 20_000_000, api: 12_000_000, docs: 4_000_000, _other: 0 }, defaultWeights: { web: 3, api: 3, docs: 1, _other: 1 }, delegation: { enabled: true, writers: ["operator-session", "portfolio-job"], maxStepPct: 15, minIntervalHours: 24, maxPlanDays: 8 } };
  const weights = { web: 500, api: 330, docs: 120, _other: 50 };
  const state = { planId: "9b20cc1a0f3e4d5c", writer: "portfolio-job", jobId: "run-portfolio", triggerId: "portfolio-manager", model: "openrouter/qwen3-coder", appliedAt: iso(NOW - 3 * DAY), validUntil: iso(NOW + 4 * DAY), clamped: false, allocations: { web: 60_000_000, api: 40_000_000, docs: 15_000_000, _other: 5_000_000 }, weights, unallocated: 0, reasons: { web: "Five items on Now, and its changes cost the least.", api: "Costs twice as much per change; kept at its floor and a share." } };
  const log = [["9b20cc1a0f3e4d5c", 3, "portfolio-job", "applied", weights], [null, 5, "operator-session", "refused", null, "plan-too-soon"], ["2f8e11aa22bb33cc", 10, "portfolio-job", "applied", { web: 400, api: 400, docs: 150, _other: 50 }], [null, 24, "default", "neutral", envelope.defaultWeights]].map(([planId, days, writer, outcome_, w, reason = null]) => ({ at: iso(NOW - days * DAY), writer, outcome: outcome_, reason, host: "build3", planId, weights: w }));
  return { window: "week", totalMicros: envelope.totalMicros, floors: envelope.floors, delegation: true, digest: "fixture-digest", envelope, state, spend: { deployment: 56_800_000, projects: { web: 31_200_000, api: 18_250_000, docs: 1_550_000, _other: 5_800_000 } }, log, snapshot };
}
export function fleetBudget(over = {}) {
  const deployment = (window, counterMicros, capMicros) => ({ ledger: "deployment", name: "Deployment", window, counterMicros, capMicros });
  return { day: { reserved: 12, cap: 40, state: "ok" }, week: { reserved: 63, cap: 100, state: "ok" }, month: { cap: null }, softHoldPct: 80, tokens: { spent: 3_100_000, cap: 8_000_000 }, scoped: [{ scope: "project:web", day: { cap: 20, used: 20, state: "over" } }], dollars: { windows: [deployment("day", 11_040_000, 25_000_000), deployment("week", 58_640_000, 100_000_000), { ledger: "scope", name: "project:api", window: "week", counterMicros: 18_250_000, capMicros: 40_000_000 }] }, ...over };
}
/** What this machine's plans file, triggers and jobs say, as `assembleInsightsView` reads them; `over` replaces a read. */
export function fleetPayload(view = "spend", { range = "7d", role = "operator", project = null, fullPaths = false, records = fleetRecords(), delivered = fleetDelivered(records), budget = fleetBudget(), manager = false, wholeFromMs = NOW - 60 * DAY, short = false, triggersRead = true, over = {} } = {}) {
  const triggers = [...FLEET_TRIGGERS, ...(manager ? [{ type: "cron", index: 3, id: "portfolio-manager", pattern: "0 6 * * 1", tz: "UTC", folder: "/srv/work/portfolio", flow: "portfolio", portfolio: true, packages: true }] : [])];
  const reads = {
    records: async () => ({ records, unread: false, wholeWith: () => ({ fromMs: wholeFromMs, partial: short, others: true }) }),
    delivered: async () => delivered,
    costs: (_paths, window, opts) => {
      const own = inProject(opts.records, opts.project);
      const triggerJoin = triggersRead ? attributeRunsToTriggers({ records: own, triggers }) : null;
      const sinceMs = range === "mtd" ? Date.UTC(2026, 9, 1) : NOW - { "24h": 1, "7d": 7, "30d": 30, "90d": 90 }[range] * DAY;
      return { fold: { ...foldCosts({ records: own, subscriptions: FLEET_PLANS, pricing: FLEET_PRICING, nowMs: NOW, piAiPin: "1.11.0", sinceMs, triggerJoin }), triggersFile: triggersRead ? null : "refused" }, records: own, triggerJoin };
    },
    budget: async () => budget, hosts: async () => ({ hosts: HOSTS }), allocation: async () => allocationOf(), projects: () => ({ projects: PROJECTS.map((p) => ({ ...p, members: p.id === "docs" ? ["/srv/work/portfolio"] : [`acme/${p.id}`] })) }), subscriptions: () => ({ subscriptions: FLEET_PLANS }),
    settings: () => ({ overlay: { maxCostMicros: 4_000_000 } }), scan: () => records, triggers: () => ({ triggers }), modelsInUse: () => ["openrouter/qwen3-coder", "anthropic/claude-haiku-5-5"], capacity: async () => structuredClone(spendFixture().capacity), ...over,
  };
  return assembleInsightsView({ valkeyUrl: URL_, logsDir: "/nowhere" }, range, { view, project, role, fullPaths, pricing: FLEET_PRICING, nowMs: NOW, envFn: () => ({ PI_MAX_COST_USD: "4", PI_DAILY_COST_USD: "25" }), reads });
}
const quota = (windows, minutes = 6) => ({ observedAt: NOW - minutes * 60_000, freshUntil: NOW + HOUR, fresh: true, state: "available", windows });
/** Two plans as the workers publish them: Claude over its reserve in five hours, and an OpenAI plan that only says when it is used up. */
export const fleetSubscriptions = () => ({ state: "ready", partial: false, connections: [
  { id: "claude-max", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "build3", active: true, state: "connected", compatibility: "verified", reservePercent: 80, quota: quota([{ id: "5h", window: "five-hour", scope: "account", usedPercent: 86, state: "available", resetAt: NOW + 50 * 60_000 }, { id: "7d", window: "seven-day", scope: "account", usedPercent: 42, state: "available", resetAt: NOW + 3 * DAY }]) },
  { id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "build3", active: true, state: "connected", compatibility: "verified", quota: quota([]) },
] });
export const fleetMetrics = (over = {}) => ({ host: "build3", on: true, everyMin: 1, foreign: false, writtenMs: NOW - 30_000, state: "written", ...over });

/** A week of a real fleet's hours for Capacity (issue #1716): `names` machines with their slots, busy by day and quiet by night, over four projects and one of none. `gap` a machine and the hours into the range between which nothing was recorded. */
export function fleetCapacity({ machines = [["build3", 3], ["mini1", 4], ["mini2", 2]], projects = ["web", "api", "docs", "infra", null], days = 7, every = 1, from = {}, gap = ["build3", 60, 72] } = {}) {
  const records = [];
  for (const [m, [host, slots]] of machines.entries()) {
    const start = NOW - (from[host] ?? days) * DAY;
    for (let slot = 0; slot < slots; slot += 1) for (let i = 0, at = start + (slot * 37 + m * 11) * 60_000; at < NOW - HOUR; i += 1) {
      const hour = new Date(at).getUTCHours(), day = hour >= 8 && hour < 18;
      const mins = 18 + ((i * 7 + slot * 5 + m * 3) % 50), gap = day ? 6 + ((i * 13 + slot) % 40) * (slot + 1) * every : 90 + ((i * 29 + slot * 17) % 200);
      const end = Math.min(NOW - 60_000, at + mins * 60_000), project = projects[(i * i + slot + m) % projects.length];
      records.push({ jobId: `cap-${m}-${slot}-${i}`, kind: "github", target: "acme/web#4", repo: "acme/web", ...(project === null ? {} : { project }), host, flow: "fix", outcome: "completed", queuedAt: iso(at - (day ? (i % 9) * 40_000 : 4_000)), startedAt: iso(at), endedAt: iso(end), exitCode: 0, capacity: { slots, memMiB: slots * 4096, cpuCenti: slots * 200, cpus: slots * 2 }, size: { memMiB: 2048, cpuCenti: 200, source: "project" }, resources: { cpuUsec: Math.round((end - at) * 400) } });
      at = end + gap * 60_000;
    }
  }
  const view = capacityViewOf(computeCapacity({ records, windowStartMs: NOW - days * DAY, nowMs: NOW, bucketMs: days > 7 ? 6 * HOUR : HOUR }), { consoleDetails: true });
  return { ...view, totalSlots: machines.reduce((n, [, slots]) => n + slots, 0), venuesUnreadable: false, residentsShare: { count: 1, memMiB: 1024, budgetMemMiB: 8192, hosts: 1 }, hosts: view.hosts.map((h) => ({ ...h, buckets: h.buckets.map((b, i) => (h.name === gap[0] && i >= gap[1] && i < gap[2] ? { ...b, coveredMs: 0, busyMs: 0, fullMs: 0, peak: 0, avgMilli: null } : b)), venues: ["local"], defaultVenue: "local" })) };
}
