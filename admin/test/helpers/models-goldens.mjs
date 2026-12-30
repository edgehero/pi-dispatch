/** Models and Models > Change in every state (#773, #1361), drawn by the console's own renderer over an injected clock and facts. */
import { readerOf } from "./draw-as.mjs";
import { parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { compareModels } from "../../src/model-comparison.mjs";
import { modelsForAgent, modelsViewOf } from "../../src/models-view.mjs";
import { subscriptionAuthView } from "../../src/subscription-auth-view.mjs";
import { loginsFixture } from "./logins-fixture.mjs";
import { modelChecksFacts } from "../../src/model-checks-file.mjs";
import { comparisonWorld, OPUS, POOL_A, POOL_B } from "./comparison-fixture.mjs";
import { consoleSubscriptionFixture } from "./subscription-auth-fixture.mjs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { computeOutcomes } from "@edgehero/pi-dispatch/outcomes";
import { poolCheckLine } from "@edgehero/pi-dispatch/model-pool-checks";
const worker = { kind: "worker", name: "OPENROUTER_API_KEY" };
const read = (over = {}) => ({ provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 12_400_000, remainingMicros: 37_600_000, resetsAt: Date.UTC(2026, 10, 1), host: "mini1", at: NOW - 12 * 60_000, stale: false, ...over });
const line = (input) => ({ ...poolCheckLine(input), host: input.keyRead?.host ?? input.paid?.host ?? null });
const GEMINI = "google-ai-ultra/gemini-3.5-flash-lite", QWEN = "openrouter/qwen/qwen3-coder";
/** Two pools: row 3 of plans and a key, two of its models left out now, and row 6 whose OpenRouter workspace budget is spent. */
export function poolCheckPools() {
  const spent = line({ provider: "openrouter", keySource: worker, keyRead: read({ spendMicros: 50_000_000, remainingMicros: 0 }) });
  const plan = (provider) => line({ provider, keySource: { kind: "worker" } });
  const base = { pageDigest: "d".repeat(64), capMicros: 2_000_000, planCapUsd: "20.00" };
  return {
    pools: [
      { ...base, index: 2, number: 3, flow: "triage", weighted: true, weights: { [POOL_A]: 2, [QWEN]: 2 }, candidates: [
        { ref: POOL_A, planOrKey: "Claude", state: "unknown", stoppedBy: "Needs signing in again", stoppedCode: "subscription-reauth", share: 33, shareNow: 0, drawsToday: 0, check: plan("anthropic") },
        { ref: POOL_B, planOrKey: "ChatGPT", state: "cooling-down", stoppedBy: "Cooling down", stoppedCode: "cooling-down", stoppedUntil: NOW + 9 * 60_000, share: 17, shareNow: 0, drawsToday: 0, check: plan("openai") },
        { ref: GEMINI, planOrKey: "Google AI Ultra", state: "unknown", stoppedBy: null, share: 17, shareNow: 33, drawsToday: 0, check: line({ provider: "google-ai-ultra", keySource: { kind: "worker" }, paid: { answered: true, at: NOW - 2 * 3_600_000, host: "mini1", costMicros: 400, stale: false } }) },
        { ref: QWEN, planOrKey: "OpenRouter", state: "available", stoppedBy: null, share: 33, shareNow: 67, drawsToday: 0, check: line({ provider: "openrouter", keySource: worker, keyRead: read(), capMicros: 2_000_000 }) },
      ] },
      { ...base, pageDigest: "e".repeat(64), index: 5, number: 6, flow: "deliver", weighted: false, weights: null, planCapUsd: null, candidates: [
        { ref: OPUS, planOrKey: "Claude", state: "available", stoppedBy: null, shareNow: 100, drawsToday: 0, check: plan("anthropic") },
        { ref: "openrouter/deepseek/deepseek-chat", planOrKey: "OpenRouter", state: "available", stoppedBy: "Its key's budget is spent", stoppedCode: "budget-spent", shareNow: 0, drawsToday: 0, check: spent },
      ] },
    ],
    banner: { kind: "pool-cannot-run", reason: "budget-spent", ref: "openrouter/deepseek/deepseek-chat", text: spent.text, index: 5, triggers: [{ index: 5 }] },
  };
}
/** Every state a check line takes, one candidate each (the card's How a check line reads). */
export function poolCheckStates() {
  const paidAt = NOW - 2 * 3_600_000;
  return [{ index: 7, number: 8, flow: "survey", candidates: [
    ["openrouter/a/can-run", line({ provider: "openrouter", keySource: worker, keyRead: read(), capMicros: 2_000_000 })],
    ["openrouter/b/little-room", line({ provider: "openrouter", keySource: worker, keyRead: read({ spendMicros: 48_800_000, remainingMicros: 1_200_000 }), capMicros: 2_000_000 })],
    ["openrouter/c/budget-spent", line({ provider: "openrouter", keySource: worker, keyRead: read({ spendMicros: 50_000_000, remainingMicros: 0 }) })],
    ["openrouter/d/key-refused", line({ provider: "openrouter", keySource: worker, keyRead: read({ state: "key-refused" }) })],
    ["openai/gpt-5", line({ provider: "openai", keySource: { kind: "worker" }, paid: { answered: true, at: paidAt, host: "mini1", costMicros: 400, stale: false } })],
    ["google/gemini-2.5-flash", line({ provider: "google", keySource: { kind: "worker" }, paid: { answered: false, reason: "provider-auth-refused", at: paidAt, host: "mini1", costMicros: 0, stale: false } })],
    ["anthropic/claude-haiku-4-5", line({ provider: "anthropic", keySource: { kind: "worker" } })],
    ["openrouter/e/run-secrets", line({ provider: "openrouter", keySource: { kind: "run-secrets", name: "OPENROUTER_API_KEY" } })],
    ["openrouter/f/old-result", line({ provider: "openrouter", keySource: worker, keyRead: read({ stale: true, at: NOW - 3 * 24 * 3_600_000 }) })],
  ].map(([ref, check]) => ({ ref, state: "available", check })) }];
}
/** What the models delivered over `days`, compared by the console's own arithmetic over followed runs. */
export function modelsComparison(now, { days = 30, ...over } = {}) {
  const w = comparisonWorld(now, { others: [GEMINI, QWEN], weights: { [POOL_A]: 2, [QWEN]: 2 } });
  return compareModels({ report: w.report, records: w.records, wholeFromMs: null, pools: w.pools, roles: w.roles, join: w.join, now, days, ...over });
}
const known = (runs, over) => ({ runs, knownCosts: runs, knownTurns: runs, knownTokens: runs, ...over });
export function consoleModelsFixture(now) {
  if (!Number.isFinite(now)) throw new TypeError("consoleModelsFixture needs its injected clock");
  const fallback = POOL_B, { pools } = poolCheckPools();
  return {
    now, state: "ready", partial: false, scopes: ["default", "docs"], banners: [],
    roles: [
      { scope: "default", role: "editor", model: OPUS, fallbackModels: [{ ref: fallback, known: true, priced: true }], triggers: [{ index: 0, number: 1, flow: "fix", project: "api" }], next: { kind: "candidate", model: fallback } },
      { scope: "default", role: "review", model: "openai/gpt-5.4", fallbackModels: [], candidates: ["openai/gpt-5.4", { ref: "local/qwen3-coder", known: true, priced: false }], triggers: [{ index: 1, number: 2, flow: "review" }, { index: 3, number: 4, flow: "review", project: "docs" }], next: { kind: "direct", model: "openai/gpt-5.4" } },
      { scope: "docs", role: "editor", model: "anthropic/claude-sonnet-4-5", fallbackModels: [{ ref: "example/unpriced", known: true, priced: false, skipped: true }], triggers: [], next: { kind: "candidate", model: "anthropic/claude-sonnet-4-5" } },
    ],
    randomPools: pools, comparison: modelsComparison(now),
    recentRandom: [{ jobId: "gh-random-initial", provider: "anthropic", model: "claude-haiku-4-5", modelWhy: "random" }, { jobId: "gh-random", provider: "openai", model: "gpt-5", modelWhy: "random-subscription-limit" }],
    cooldowns: [{ ref: OPUS, kind: "rate-limited", until: now + 13 * 60000 }, { ref: fallback, kind: "rate-limited", until: now + 9 * 60000 }],
    waiting: [{ jobId: "gh-77c1", reason: "model-cooldown", resetAt: null }, { jobId: "gh-80e1", reason: "model-window", resetAt: null }],
    recentFallbacks: [{ jobId: "gh-c41f", provider: "openai", model: "gpt-5", modelRole: "editor", modelWhy: "fallback-cooldown" }],
    models: [
      { ref: OPUS, provider: "anthropic", model: "claude-opus-5-5", known: true, priced: true, state: "cooling-down", windows: [{ scope: `model:${OPUS}`, window: "week", spentMicros: 32460000, capMicros: 80000000 }] },
      { ref: fallback, provider: "openai", model: "gpt-5", known: true, priced: true, state: "available", windows: [] },
      { ref: "example/unpriced", provider: "example", model: "unpriced", known: true, priced: false, state: "unpriced", windows: [] },
    ],
    keyReads: [{ ...read(), host: "mini1", at: now - 12 * 60_000 }], subscriptionAuth: consoleSubscriptionFixture(now),
    proposals: [{ id: "model-proposal.default.editor.retires", host: "mini1", at: now - 5 * 60000, stale: false, kind: "retirement", scope: "default", role: "editor", model: OPUS, candidate: "anthropic/claude-sonnet-4-5", retires: "2027-03-01" }],
    canaries: [{ id: "sample", digest: "a".repeat(64), role: "editor", candidate: fallback, flow: "fix", count: 2, scopes: ["default", "docs"], partial: false, suggestedCapUsd: "2.00", candidateStats: known(2, { completed: 1, costPerRun: .06, averageTurns: 11.2, averageTokens: 131900 }), sourceStats: known(2, { completed: 2, costPerRun: .19, averageTurns: 9.4, averageTokens: 118400 }), rows: [{ jobId: "canary-c41f", sourceJobId: "gh-c41f", candidate: { outcome: "completed", model: fallback }, source: { outcome: "completed", model: OPUS } }, { jobId: "canary-c42f", sourceJobId: "gh-c42f", candidate: { outcome: "failed", model: fallback }, source: { outcome: "completed", model: OPUS } }] }],
    coverage: { complete: false, partial: true, records: 24, days: 30, notes: [] },
  };
}
/** A job in line as the reader gives one (the fields a wait's own words read). */
const waitRow = (over) => ({ queue: "pi-jobs", state: "delayed", bucket: "check", known: true, kind: "github", dueAt: NOW + 60_000, queuedAt: NOW - 9 * 60_000, recordedAt: NOW, untilAt: NOW + 60_000, project: "api", projectFrom: "record", host: "mini1", holder: null, endpoint: null, budgetWhy: null, trigger: 0, attempt: 1, attempts: 3, attemptsMade: 0, stalled: 0, recovery: false, held: null, models: null, ...over });
export const MODEL_CHECKS_HELD = Object.freeze({ state: "ready", digest: "c".repeat(64), value: { version: 1, lifecycleProviders: ["anthropic"], proxyUrl: "http://127.0.0.1:3128", noticeDays: 60, replacements: { [OPUS]: "anthropic/claude-sonnet-4-5" }, routes: [] } });
/** The machines and the automations by name, as the page's snapshot holds them, and the jobs that wait on a model. */
export const modelsSnapshot = () => ({
  doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1, sealKeyId: "k1" }, { name: "build3", hostRequests: 1, sealKeyId: "k2" }],
  triggers: { count: 4, triggers: [[0, "Fix api issues"], [1, "Review pull requests"], [2, "Answer @pi in comments"], [3, "Review docs"], [5, "Deliver"]].map(([index, name]) => ({ index, type: "label", any: ["pi"], forge: "github", name })) },
  waiting: { rows: [
    waitRow({ jobId: "gh-77c1", why: "model-cooldown", strategy: "failover", models: [{ ref: OPUS, blocker: "cooldown", freeAt: NOW + 13 * 60_000 }, { ref: POOL_B, blocker: "cooldown", freeAt: NOW + 9 * 60_000 }] }),
    waitRow({ jobId: "gh-80e1", why: "model-window", strategy: "random", models: [{ ref: QWEN, blocker: "window", freeAt: NOW + 7 * 3_600_000 }] }),
    waitRow({ jobId: "gh-90aa", why: "host-slot", bucket: "slot" }),
  ] },
});
/** One page as it is drawn: `change` the view, `data` the page's other reads, `checks` the file doctor reads, `query` its address. */
export async function drawModels(name, { change = () => {}, role = "operator", readOnly = false, data = {}, query = {}, checks = MODEL_CHECKS_HELD } = {}) {
  role = readerOf(name, role);
  const m = consoleModelsFixture(NOW); change(m);
  const agent = role === "agent";
  const all = { now: NOW, models: agent ? modelsForAgent(m) : m, snapshot: agent ? null : modelsSnapshot(), ...(name === "models-edit" ? { modelChecks: checks === null ? null : modelChecksFacts(checks, { fields: role === "operator" }) } : {}), ...data, ...(agent ? { snapshot: null } : {}) };
  return (await renderPage(name, { session: { name: role === "operator" ? "ops" : "watcher", role }, data: all, query, readOnly })).html;
}
const draw = (over) => drawModels("models-all", over);
/** With the address a person gets: one the page refuses draws nothing here either. */
const edit = (over) => {
  const parsed = parsePageQuery("models-edit", new URLSearchParams(over?.query ?? {}));
  if (parsed.refusal) throw new Error(parsed.refusal);
  return drawModels("models-edit", { ...over, query: parsed.query });
};
const auth = (change) => (m) => { m.subscriptionAuth = consoleSubscriptionFixture(NOW, change); };
const LISTS = ["roles", "models", "cooldowns", "proposals", "canaries", "waiting", "recentFallbacks", "randomPools", "recentRandom", "keyReads"];
const none = (m) => { for (const k of LISTS) m[k] = []; m.subscriptionAuth = consoleSubscriptionFixture(NOW, (v) => { v.connections = []; }); const w = comparisonWorld(NOW, { pool: [], role: [] }); m.comparison = compareModels({ ...w, pools: [], roles: [], now: NOW, days: 30 }); m.coverage.records = 0; };
const NOTHING = { snapshot: { waiting: { rows: [] }, triggers: { count: 0, triggers: [] }, hostBudgets: [{ name: "mini1" }], doctorSelf: "mini1" } };
const unreadable = (m) => { m.state = "unreadable"; m.partial = true; m.configProblem = { file: "triggers file", word: "does not load" }; for (const k of LISTS) m[k] = []; };
const LONG = `${"p".repeat(64)}/${"m".repeat(64)}`, LONG_TWO = `${"f".repeat(64)}/${"n".repeat(64)}`;
const longNames = (m) => { m.roles[0].role = "a".repeat(32); m.roles[0].model = LONG; for (const p of m.proposals) if (p.role === "editor") Object.assign(p, { role: m.roles[0].role, model: LONG }); m.roles[0].fallbackModels[0].ref = LONG_TWO; m.models[0].ref = LONG; m.cooldowns[0].ref = LONG; m.randomPools[0].candidates[0].ref = LONG; m.randomPools[0].candidates[1].ref = LONG_TWO; m.randomPools[0].weights = { [LONG]: 2 }; };
/** The advice of `kind` as the fixture's comparison gives it, which an edit is opened from. */
export const adviceOf = (kind) => modelsComparison(NOW).advice.find((a) => a.kind === kind);

const SONNET = "anthropic/claude-sonnet-5-5", OWN_POOL = { strategy: "random", candidates: [SONNET, "openai/gpt-6.2-sol", "google-ai-ultra/gemini-4-neon", QWEN], weights: { [SONNET]: 3, "openai/gpt-6.2-sol": 2 } };
/** Logins of their own in one pool, as the page's own reading of the triggers judges them (issue #1605): `runs` is what each automation's run says. */
export function modelsLogins({ runs = [{}, { logins: { anthropic: "claude-own" } }], change, text = true, projects = [] } = {}) {
  const { status, text: named } = loginsFixture(NOW, change);
  const names = ["Fix frontend issues", "Nightly tests", "Fix api issues", "Fix billing issues", "Fix docs issues"];
  const read = modelsViewOf({ now: NOW, deployment: { provider: "anthropic", model: "claude-haiku-4-5", maxCostUsd: "2" }, status: () => ({ known: true, priced: true, reason: null, api: "x" }), projects,
    snapshot: { waiting: { rows: [] }, doctor: { hosts: [] }, settings: { overlay: {} }, subscriptionAuth: status },
    entries: runs.map((run) => ({ on: { type: "cron", pattern: "0 6 * * *" }, run: { kind: "github", repository: "acme/web", flow: "fix", modelSelection: OWN_POOL, ...run } })) });
  return { change: (m) => { m.randomPools = read.randomPools; m.subscriptionAuth = subscriptionAuthView(status, { now: NOW }); },
    data: { ...(text ? { loginText: named } : {}), snapshot: { ...modelsSnapshot(), subscriptionAuth: status, triggers: { count: runs.length, triggers: runs.map((run, index) => ({ index, type: "cron", name: names[index] ?? `Automation ${index + 1}`, ...(run.logins ? { logins: run.logins } : {}) })) } } } };
}
const CREDIT_RUNS = [{}, { logins: { anthropic: "claude-own" } }, { planCredit: true, maxCostUsd: 5 }, { planCredit: true, maxCostUsd: 5, auxiliaryModels: ["openai/gpt-5"] }];

export const MODELS_DRAW = Object.freeze({
  "models-populated.operator": () => draw(),
  "models-populated.viewer": () => draw({ role: "viewer" }),
  "models-readonly.operator": () => draw({ readOnly: true }),
  "models-empty.operator": () => draw({ change: none, data: NOTHING }),
  "models-empty.viewer": () => draw({ role: "viewer", change: none, data: NOTHING }),
  "models-unreadable.viewer": () => draw({ role: "viewer", change: unreadable }),
  // What runs delivered: not read, turned off, not begun, and the runs themselves not read.
  "models-outcomes-unread.operator": () => draw({ change: (m) => { m.comparison = modelsComparison(NOW, { report: { state: "unavailable" } }); } }),
  "models-outcomes-off.operator": () => draw({ change: (m) => { m.comparison = modelsComparison(NOW, { report: { state: "off" } }); } }),
  "models-outcomes-not-started.operator": () => draw({ change: (m) => { m.comparison = modelsComparison(NOW, { report: { state: "not-started" } }); } }),
  "models-runs-unread.operator": () => draw({ change: (m) => { m.comparison = modelsComparison(NOW, { records: [], unread: true }); } }),
  "models-in-part.operator": () => draw({ change: (m) => { m.comparison = modelsComparison(NOW, { wholeFromMs: NOW - 12 * 24 * 3_600_000 }); } }),
  // A run nobody followed that names no item: it may have been on any of the pull requests (#1313).
  "models-costs-uncertain.operator": () => draw({ change: (m) => {
    const w = comparisonWorld(NOW, { others: [GEMINI, QWEN], weights: { [POOL_A]: 2, [QWEN]: 2 } }), one = w.records[0], records = [...w.records, { ...one, jobId: "gh-beside", target: "acme/web", endedAt: new Date(NOW - 3_600_000).toISOString() }];
    m.comparison = modelsComparison(NOW, { records, report: { ...computeOutcomes({ outcomes: w.outcomes, records, nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * 86_400_000, touchFromMs: NOW - 90 * 86_400_000 } }), state: "ready" } });
  } }),
  "models-pool-cannot-run.operator": () => draw({ change: (m) => { m.banners = [poolCheckPools().banner]; } }),
  "models-pool-states.viewer": () => draw({ role: "viewer", change: (m) => { m.randomPools = poolCheckStates(); } }),
  // Issues #1605 and #1606: one pool whose automations each run on a login of their own, one of them full.
  "models-logins.operator": () => draw(modelsLogins()),
  // Issue #1756: a login whose sign-in ends in one to four days.
  "models-sign-in-soon.operator": () => draw(modelsLogins({ change: (v, { row, now }) => { row("claude-own").loginEnds = { basis: "expected", from: now + 86_400_000, to: now + 4 * 86_400_000 }; } })),
  "models-logins.viewer": () => draw({ role: "viewer", ...modelsLogins({ text: false }) }),
  "models-logins-agent.viewer": () => draw({ role: "agent", ...modelsLogins({ runs: CREDIT_RUNS, text: false }) }),
  "models-logins-credit.operator": () => draw(modelsLogins({ runs: CREDIT_RUNS })),
  "models-logins-credit-shut.viewer": () => draw({ role: "viewer", ...modelsLogins({ runs: CREDIT_RUNS, text: false, change: (v, { row }) => { Object.assign(row("claude-team").credit, { closed: "refused-for-now", opens: NOW + 20 * 60_000 }); } }) }),
  "models-logins-unsaid.operator": () => draw(modelsLogins({ runs: CREDIT_RUNS, change: (v, { row }) => { delete row("claude-team").credit; } })),
  "models-logins-next.operator": () => draw(modelsLogins({ change: (v) => { v.hosts.mini2.next = { anthropic: ["claude-own", "claude-team"] }; v.hosts.mini1.next = { anthropic: ["claude-team", "claude-spare"] }; v.hosts.mini1.logins["claude-spare"] = { provider: "anthropic", ownerHost: "mini1" }; } })),
  "models-pool-all-out.operator": () => draw({ change: (m) => { m.randomPools = [m.randomPools[0]]; for (const c of m.randomPools[0].candidates) { c.stoppedBy = c.stoppedBy ?? "Dollar window full"; c.shareNow = 0; } } }),
  "models-conflicts.operator": () => draw({ change: (m) => { m.banners = [{ kind: "role-conflict", reason: "model-role-provider-conflict", index: 1 }, { kind: "role-conflict", reason: "model-selection-policy-changed", index: 2 }, { kind: "radius-cost-cap", triggers: [0] }, { kind: "catalog-unavailable" }]; } }),
  // Issue #962: the page's snapshot could not be read. The roles and models are the files'; the waiting jobs and the doctor proposals
  // are not known, and no list says "none".
  "models-no-snapshot.viewer": () => draw({ role: "viewer", data: { snapshot: null, readFailed: true }, change: (m) => { m.waiting = []; m.proposals = []; m.cooldowns = []; m.waitingUnread = true; m.proposalsUnread = true; m.cooldownsUnread = true; for (const r of m.roles) if (r.next.kind !== "direct") r.next = { kind: "unknown", model: null, reason: "cooldowns-unavailable" }; for (const row of m.models) row.state = "unknown"; m.banners = [{ kind: "cooldowns-unavailable", reason: "model-cooldown" }]; m.coverage.notes = ["Waiting jobs could not be read; an empty list is not proof that none wait.", "No published doctor proposal evidence is available. Reload after doctor publishes on a host."]; } }),
  "models-long-names.operator": () => draw({ change: longNames }),
  "models-many.operator": () => draw({ change: (m) => { m.roles = Array.from({ length: 16 }, (_, i) => ({ ...m.roles[0], role: `role-${i + 1}` })); m.models = Array.from({ length: 40 }, (_, i) => ({ ...m.models[1], ref: `openai/model-${i + 1}` })); m.waiting = []; }, data: { snapshot: { ...modelsSnapshot(), waiting: { rows: Array.from({ length: 30 }, (_, i) => waitRow({ jobId: `gh-wait-${i + 1}`, why: "model-cooldown", strategy: "failover", models: [{ ref: OPUS, blocker: "cooldown", freeAt: NOW + 13 * 60_000 }] })) } } } }),
});
export const MODELS_EDIT_DRAW = Object.freeze({
  "models-edit-populated.operator": () => edit(),
  "models-edit-populated.viewer": () => edit({ role: "viewer" }),
  "models-edit-logins.operator": () => edit({ ...modelsLogins({ runs: CREDIT_RUNS }), query: { pool: "2" } }),
  "models-edit-readonly.operator": () => edit({ readOnly: true }),
  "models-edit-empty.operator": () => edit({ change: none, data: NOTHING, checks: { state: "missing", digest: "c".repeat(64), value: { version: 1, lifecycleProviders: [] } } }),
  "models-edit-empty.viewer": () => edit({ role: "viewer", change: none, data: NOTHING, checks: { state: "missing", digest: "c".repeat(64), value: { version: 1, lifecycleProviders: [] } } }),
  "models-edit-unreadable.operator": () => edit({ change: unreadable }),
  "models-edit-new-role.operator": () => edit({ query: { add: "1" } }),
  "models-edit-role-advice.operator": () => { const a = adviceOf("role"); return edit({ query: { role: a.role, scope: a.scope, days: "30", advice: a.digest } }); },
  "models-edit-pool-advice.operator": () => { const a = adviceOf("pool"); return edit({ query: { pool: String(a.index), days: "30", advice: a.digest } }); },
  "models-edit-moved.operator": () => edit({ query: { role: "editor", scope: "default", days: "30", advice: "0".repeat(64) } }),
  "models-edit-canary.operator": () => edit({ query: { canary: "a".repeat(64) } }),
  "models-edit-try-again.operator": () => edit({ query: { try: "a".repeat(64) } }),
  "models-edit-no-machine.operator": () => edit({ data: { snapshot: { ...modelsSnapshot(), doctorSelf: null, hostBudgets: [] } } }),
  "models-edit-partial-canary.operator": () => edit({ change: (m) => { const c = m.canaries[0]; c.partial = true; c.rows[1].source = null; c.sourceStats = { runs: 1, completed: 1, costPerRun: null, averageTurns: null, averageTokens: null, knownCosts: 0, knownTurns: 0, knownTokens: 0 }; c.candidateStats.knownCosts = 1; } }),
  "models-edit-proposals-unread.viewer": () => edit({ role: "viewer", change: (m) => { m.proposals = []; m.proposalsUnread = true; } }),
  "models-edit-checks-invalid.operator": () => edit({ checks: { state: "invalid", digest: "c".repeat(64), value: null } }),
  "models-edit-checks-unread.operator": () => edit({ checks: null }),
  "models-edit-plans-stale.operator": () => edit({ change: auth((v) => { v.connections[0].quota.observedAt = NOW - 600_000; }) }),
  "models-edit-plans-unknown-reset.operator": () => edit({ change: auth((v) => { const q = v.connections[0].quota; q.blockedUnknownReset = true; q.until = null; q.trialAvailable = true; q.windows[0].resetAt = null; }) }),
  "models-edit-plans-unknown.viewer": () => edit({ role: "viewer", change: auth((v) => { v.connections[0].quota = null; }) }),
  // Issue #1046: a ChatGPT connection reads no usage, so the card offers no usage refresh and says how its quota is known.
  "models-edit-plans-chatgpt.operator": () => edit({ change: auth((v) => { Object.assign(v.connections[0], { id: "chatgpt-main", provider: "openai", adapter: "openai-chatgpt" }); Object.assign(v.connections[0].quota, { blockedUnknownReset: true, until: null, trialAvailable: false, retestAt: NOW + 6 * 3_600_000, trialClaimedAt: null }); v.connections[0].quota.windows = [{ id: "provider-error", window: "other", scope: "quota", usedPercent: null, resetAt: null, state: "exhausted" }]; }) }),
  // Issue #1716: what doctor says where a provider names no day, a newer model, a route that may cost less, and a machine that could not ask; and one that retired.
  "models-edit-said.operator": () => edit({ change: (m) => { const [p] = m.proposals; m.proposals = [{ ...p, retires: undefined, candidate: undefined }, { ...p, kind: "newer-sibling", candidate: "anthropic/claude-opus-6", retires: undefined }, { ...p, kind: "cheaper-route", scope: undefined, role: undefined, candidate: "local/claude-opus-5-5", retires: undefined }, { id: "x", host: "build3", at: NOW, kind: "unavailable" }]; } }),
  "models-edit-retired.operator": () => edit({ change: (m) => { m.proposals[0].retires = "2026-09-01"; } }),
  "models-edit-replace.operator": () => edit({ query: { role: "editor", scope: "default", replace: "anthropic/claude-sonnet-4-5" } }),
  "models-edit-shared.operator": () => edit({ change: (m) => { m.sharedPools = [{ name: "strong", scope: "default", weights: m.randomPools[0].weights, candidates: m.randomPools[0].candidates, uses: [] }, { name: "strong", scope: "docs", weights: null, candidates: m.randomPools[0].candidates.slice(0, 2), uses: [] }]; } }),
  "models-edit-many.operator": () => edit({ change: (m) => { m.roles = Array.from({ length: 16 }, (_, i) => ({ ...m.roles[0], role: `role-${i + 1}` })); m.randomPools = Array.from({ length: 12 }, (_, i) => ({ ...m.randomPools[0], index: i })); m.proposals = Array.from({ length: 12 }, (_, i) => ({ ...m.proposals[0], role: `role-${i + 1}` })); } }),
  "models-edit-long-names.operator": () => edit({ change: (m) => { longNames(m); m.roles[1] = { ...m.roles[1], role: "e".repeat(32), scope: "w".repeat(32) }; Object.assign(m.canaries[0], { role: "a".repeat(32), candidate: LONG_TWO, flow: "s".repeat(64) }); m.canaries[0].rows[0] = { ...m.canaries[0].rows[0], jobId: `canary-${"candidate".repeat(20)}`, sourceJobId: `gh-${"source".repeat(30)}` }; auth((v) => { Object.assign(v.connections[0], { id: "c".repeat(64), ownerHost: "h".repeat(64) }); })(m); } }),
});
export const MODELS_PANEL_STATES = Object.freeze([...Object.keys(MODELS_DRAW), ...Object.keys(MODELS_EDIT_DRAW)]);
