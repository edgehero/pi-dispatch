/**
 * Models and the page of one pool (issue #1683, the WorkPools and WorkPool cards), in every state: the console's own view and comparison
 * over a triggers file with shared pools, so a page here shows what the readers make of a file and never a shape a test made up.
 */
import { parseProjects } from "@edgehero/pi-dispatch/projects";
import { drawAutomation } from "./automation-page-goldens.mjs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { computeOutcomes } from "@edgehero/pi-dispatch/outcomes";
import { renderPage } from "../../src/console/pages.mjs";
import { compareModels } from "../../src/model-comparison.mjs";
import { collectModelPolicies, comparedPools, modelsForAgent, modelsViewOf } from "../../src/models-view.mjs";
import { readTriggers } from "../../src/read-model.mjs";
import { followed } from "./comparison-fixture.mjs";
import { readerOf } from "./draw-as.mjs";
import { consoleSubscriptionFixture } from "./subscription-auth-fixture.mjs";

const DAY = 86_400_000, list = (v) => (Array.isArray(v) ? v : []);
export const SONNET = "anthropic/claude-sonnet-5-5", SOL = "openai/gpt-6.2-sol", GEMINI = "google-ai-ultra/gemini-4-neon", QWEN = "openrouter/qwen/qwen3-coder", DEEPSEEK = "openrouter/deepseek/deepseek-v3.2", HAIKU = "anthropic/claude-haiku-5-5", OPUS = "anthropic/claude-opus-5-5";
export const POOLS_FILE = Object.freeze({
  default: {
    strong: { candidates: [SONNET, SOL, GEMINI, QWEN], weights: { [SONNET]: 3, [SOL]: 2 } },
    light: { candidates: [HAIKU, GEMINI, QWEN, DEEPSEEK] },
    reviewers: { candidates: [OPUS, SOL] },
  },
  ops: { light: { candidates: [GEMINI, DEEPSEEK] } },
});
const auto = (name, flow, folder, pool, over = {}) => ({ on: { type: "label", any: [flow], repository: `acme/${folder}` }, name, run: { kind: "github", flow, modelSelection: { strategy: "random", pool }, ...over } });
export const POOLS_ENTRIES = Object.freeze([
  auto("Fix api issues", "fix-api", "api", "strong", { maxCostUsd: "2.00", maxSubscriptionUsd: "20.00" }),
  auto("Fix frontend issues", "fix-web", "web", "strong", { maxCostUsd: "5.00", maxSubscriptionUsd: "20.00" }),
  auto("Fix billing issues", "fix-billing", "billing", "strong", { maxCostUsd: "3.00", maxSubscriptionUsd: "20.00" }),
  auto("Answer @pi in comments", "answer", "web", "light", { maxCostUsd: "1.00" }),
  { on: { type: "cron", id: "tidy", pattern: "0 6 * * 1" }, name: "Tidy the site folder", run: { kind: "github", repository: "acme/ops", task: "Tidy the site folder.", modelSelection: { strategy: "random", pool: "light" }, maxCostUsd: "none" } },
  { on: { type: "label", any: ["docs"], repository: "acme/docs" }, name: "Docs nightly", run: { kind: "github", flow: "docs", provider: "openrouter", model: "deepseek/deepseek-v3.2", models: [DEEPSEEK] } },
]);
const PROJECTS = Object.freeze(["api", "web", "billing", "ops", "docs"].map((id) => ({ id, members: [`github:acme/${id}`], repositories: [`acme/${id}`] })));
const PRICES = { [SONNET]: 0.4, [SOL]: 0.5, [GEMINI]: 0.2, [QWEN]: 0.62, [HAIKU]: 0.1, [DEEPSEEK]: 0.12, [OPUS]: 0.9 };
const work = (rows) => rows.flatMap(([ref, merged, decided, open = 0]) => [[ref, "first", merged], [ref, "closed", decided - merged], [ref, "open", open]]).filter(([, , n]) => n > 0);
/** Whose runs, by the automation's row: a model, how many it merged, of how many decided, and still open. */
const DRAWN = Object.freeze([
  [0, "api", "fix-api", [[SONNET, 58, 72], [SOL, 29, 38], [GEMINI, 14, 20], [QWEN, 15, 26]]],
  [1, "web", "fix-web", [[SONNET, 8, 9], [SOL, 5, 7], [GEMINI, 2, 3], [QWEN, 3, 4]]],
  [2, "billing", "fix-billing", [[SONNET, 14, 18], [SOL, 8, 11], [GEMINI, 3, 4], [QWEN, 5, 8]]],
]);

/** The view over a file: `entries` and `pools` are the file's, `signedOut` takes the Claude login away, `comparison: false` a run store nobody read. */
export function poolsView({ entries = POOLS_ENTRIES, pools = POOLS_FILE, signedOut = true, cooldowns = [], roles = { default: { planner: { model: OPUS, fallbackModels: [SONNET] } } }, drawn = DRAWN, comparison = true, days = 30, waiting = [], change = () => {}, connections = null } = {}) {
  const plans = [SONNET, SOL, GEMINI, HAIKU, OPUS];
  const runs = drawn.map(([index, project, flow, rows], i) => followed(work(rows), { now: NOW, from: 1 + i * 1000, prices: PRICES, plan: plans, over: { triggerIndex: index, flow, project, target: `acme/${project}#1`, modelWhy: "random", modelSelection: { strategy: "random", ...pools.default.strong, pool: "strong" } } }));
  const records = runs.flatMap((r) => r.records), outcomes = runs.flatMap((r) => r.outcomes);
  let published;
  const subscriptionAuth = consoleSubscriptionFixture(NOW, (value) => {
    published = value;
    const [claude] = value.connections;
    const open = (percent) => [{ id: "five-hour", window: "five-hour", scope: "account", usedPercent: 38, resetAt: NOW + 5 * 3_600_000, state: "available" }, { id: "seven-day", window: "seven-day", scope: "account", usedPercent: percent, resetAt: NOW + 3 * DAY, state: "available" }];
    const quota = (windows) => ({ ...claude.quota, state: "available", until: null, windows });
    value.connections = connections ?? [
      { ...claude, state: signedOut ? "reauth-required" : "connected", quota: quota(open(61)) },
      { ...claude, id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", quota: quota([]), quotaWindows: [] },
      { ...claude, id: "gemini", provider: "google-ai-ultra", adapter: "google-ai-ultra", quotaWindows: ["monthly"], quota: quota([{ id: "monthly", window: "monthly", scope: "account", usedPercent: 44, resetAt: NOW + 9 * DAY, state: "available" }]) },
    ];
  });
  const projects = parseProjects(JSON.stringify({ version: 1, projects: PROJECTS.map(({ id, members }) => ({ id, members })) }), "/projects.json");
  const input = { entries, modelRoles: roles, modelPools: pools, projects, deployment: { provider: "anthropic", model: "claude-sonnet-5-5" }, envList: null };
  const view = modelsViewOf({ ...input, cooldowns, subscriptionAuth, records, now: NOW, snapshot: { subscriptionAuth: published, waiting: { rows: waiting }, doctor: { hosts: [] } }, status: () => ({ known: true, priced: true, reason: null, api: "openai" }) });
  view.comparison = comparison ? compareModels({ records, report: { ...computeOutcomes({ outcomes, records, nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * DAY, touchFromMs: NOW - 90 * DAY } }), state: "ready" }, pools: comparedPools(entries, collectModelPolicies(input).runs), roles: [], join: Object.fromEntries(records.map((r) => [r.jobId, { index: r.triggerIndex }])), now: NOW, days }) : { unreadRuns: true, groups: [], advice: [], state: "ready", days };
  view.subscriptionAuth = subscriptionAuth;
  view.keyReads = [{ provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 18_400_000, remainingMicros: 31_600_000, resetsAt: NOW + 9 * DAY, host: "mini1", at: NOW - 600_000 }];
  change(view);
  return view;
}
const rowsOf = (entries, pools) => readTriggers({ triggersPath: "/triggers.json", fs: { readFileSync: () => JSON.stringify({ version: 27, modelPools: pools, triggers: entries }) } });
export const poolsSnapshot = (entries = POOLS_ENTRIES, pools = POOLS_FILE) => ({
  doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1, sealKeyId: "k1" }], waiting: { rows: [] },
  projects: { projects: PROJECTS.map(({ id, repositories }) => ({ id, repositories })) },
  triggers: { count: entries.length, triggers: list(rowsOf(entries, pools).triggers).map((row) => ({ ...row, project: (entries[row.index].on.repository ?? entries[row.index].run.repository)?.split("/")[1] })) },
});
export async function drawPools(name, { role = "operator", readOnly = false, query = {}, view = poolsView(), entries = POOLS_ENTRIES, data = {} } = {}) {
  role = readerOf(name, role);
  const agent = role === "agent";
  const all = { now: NOW, models: agent ? modelsForAgent(view) : view, snapshot: agent ? null : poolsSnapshot(entries), modelChoices: [], ...data };
  return (await renderPage(name, { session: { name: role === "operator" ? "ops" : "watcher", role }, data: all, query, readOnly })).html;
}

/** An automation of the story on its own pages, with the pools of this file and a published ChatGPT and Google login: `run` is what its entry adds. */
export const drawPoolAutomation = (over = {}) => (page) => drawAutomation({
  page, logins: (status) => { status.connections = poolsView().subscriptionAuth.connections; }, ...over, file: { pools: POOLS_FILE, roles: { default: { planner: OPUS } }, ...over.file },
  models: (doc) => poolsView({ entries: doc.triggers, pools: doc.modelPools, roles: doc.modelRoles, drawn: [], comparison: false }),
  state: { ...over.state },
});
