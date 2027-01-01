/**
 * Models and the page of one pool (issue #1683, the WorkPools and WorkPool cards), in every state: the console's own view and comparison
 * over a triggers file with shared pools, so a page here shows what the readers make of a file and never a shape a test made up.
 */
import { parseProjects, projectsVersionFor } from "@edgehero/pi-dispatch/projects";
import { AUTOMATION_RECORDS, GRANT, drawAutomation } from "./automation-page-goldens.mjs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { computeOutcomes } from "@edgehero/pi-dispatch/outcomes";
import { renderPage } from "../../src/console/pages.mjs";
import { compareModels } from "../../src/model-comparison.mjs";
import { collectModelPolicies, comparedPools, modelsForAgent, modelsViewOf } from "../../src/models-view.mjs";
import { readTriggers } from "../../src/read-model.mjs";
import { agentTrial } from "./agent-trial.mjs";
import { followed } from "./comparison-fixture.mjs";
import { readerOf } from "./draw-as.mjs";
import { outcomesOver } from "./outcome-goldens.mjs";
import { drawEnded, endedRecord } from "./run-ended-goldens.mjs";
import { inLine, liveFacts } from "./run-live-goldens.mjs";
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
const auto = (name, flow, pool, over = {}) => ({ on: { type: "label", any: [flow] }, name, run: { kind: "github", flow, modelSelection: { strategy: "random", pool }, ...over } });
export const POOLS_ENTRIES = Object.freeze([
  auto("Fix api issues", "fix-api", "strong", { maxCostUsd: "2.00", maxSubscriptionUsd: "20.00" }),
  auto("Fix frontend issues", "fix-web", "strong", { maxCostUsd: "5.00", maxSubscriptionUsd: "20.00" }),
  auto("Fix billing issues", "fix-billing", "strong", { maxCostUsd: "3.00", maxSubscriptionUsd: "20.00" }),
  auto("Answer @pi in comments", "answer", "light", { maxCostUsd: "1.00" }),
  { on: { type: "cron", id: "tidy", pattern: "0 6 * * 1" }, name: "Tidy the site folder", run: { kind: "github", repository: "acme/ops", flow: "tidy", task: "Tidy the site folder.", modelSelection: { strategy: "random", pool: "light" }, maxCostUsd: "none" } },
  { on: { type: "label", any: ["docs"] }, name: "Docs nightly", run: { kind: "github", flow: "docs", provider: "openrouter", model: "deepseek/deepseek-v3.2", models: [DEEPSEEK] } },
]);
/** The project each automation of the story last worked on, by its name: a label automation runs on every repository, so its entry names none. */
const PROJECT_OF = Object.freeze({ "Fix api issues": "api", "Fix frontend issues": "web", "Fix billing issues": "billing", "Answer @pi in comments": "web", "Tidy the site folder": "ops", "Docs nightly": "docs" });
const PROJECTS = Object.freeze(["api", "web", "billing", "ops", "docs"].map((id) => ({ id, members: [`github:acme/${id}`], repositories: [`acme/${id}`] })));
const PRICES = { [SONNET]: 0.4, [SOL]: 0.5, [GEMINI]: 0.2, [QWEN]: 0.62, [HAIKU]: 0.1, [DEEPSEEK]: 0.12, [OPUS]: 0.9 };
const work = (rows) => rows.flatMap(([ref, merged, decided, open = 0]) => [[ref, "first", merged], [ref, "closed", decided - merged], [ref, "open", open]]).filter(([, , n]) => n > 0);
/** Whose runs, by the automation's row: a model, how many it merged, of how many decided, and still open. */
const DRAWN = Object.freeze([
  [0, "api", "fix-api", [[SONNET, 58, 72], [SOL, 29, 38], [GEMINI, 14, 20], [QWEN, 15, 26]]],
  [1, "web", "fix-web", [[SONNET, 8, 9], [SOL, 5, 7], [GEMINI, 2, 3], [QWEN, 3, 4]]],
  [2, "billing", "fix-billing", [[SONNET, 14, 18], [SOL, 8, 11], [GEMINI, 3, 4], [QWEN, 5, 8]]],
]);

/** The machines' own word of the agents that are not pi (issue #1843). */
/** How each machine of a view stands with Antigravity, for the snapshot beside it: one load has both. */
const STANDS = new WeakMap();
export const jobsOn = (state, names = ["mini1"]) => names.map((name) => ({ name, agentJobs: state === null ? null : { antigravity: { state, venue: "local" } } }));
/** The view over a file, `jobs` how mini1 stands with Antigravity once it was tried: `entries` and `pools` are the file's, `signedOut` takes the Claude login away, `comparison: false` a run store nobody read. */
export function poolsView({ entries = POOLS_ENTRIES, pools = POOLS_FILE, signedOut = true, cooldowns = [], roles = { default: { planner: { model: OPUS, fallbackModels: [SONNET] } } }, drawn = DRAWN, comparison = true, days = 30, waiting = [], change = () => {}, connections = null, hosts = null, budgets = null, jobs = "signed-out", projectRows = null, loginGroups = null, antigravity = null, modelAgents = {}, trials = [] } = {}) {
  const plans = [SONNET, SOL, GEMINI, HAIKU, OPUS];
  const runs = drawn.map(([index, project, flow, rows], i) => followed(work(rows), { now: NOW, from: 1 + i * 1000, prices: PRICES, plan: plans, over: { triggerIndex: index, flow, project, target: `acme/${project}#1`, modelWhy: "random", modelSelection: { strategy: "random", ...pools.default.strong, pool: "strong" } } }));
  const records = runs.flatMap((r) => r.records), outcomes = runs.flatMap((r) => r.outcomes);
  let published;
  const subscriptionAuth = consoleSubscriptionFixture(NOW, (value) => {
    published = value;
    if (antigravity !== null) Object.assign(value, { hosts: { mini1: { bound: { anthropic: { id: "claude-work", ownerHost: "mini1" }, openai: { id: "chatgpt", ownerHost: "mini1" }, "google-ai-ultra": { id: "gemini", ownerHost: "mini1" } } } }, agentUse: { mini1: { antigravity } } });
    // Issue #1844: which machine has which default, which decides who pays.
    if (hosts !== null) value.hosts = hosts;
    const [claude] = value.connections;
    const open = (percent) => [{ id: "five-hour", window: "five-hour", scope: "account", usedPercent: 38, resetAt: NOW + 5 * 3_600_000, state: "available" }, { id: "seven-day", window: "seven-day", scope: "account", usedPercent: percent, resetAt: NOW + 3 * DAY, state: "available" }];
    const quota = (windows) => ({ ...claude.quota, state: "available", until: null, windows });
    value.connections = connections ?? [
      { ...claude, state: signedOut ? "reauth-required" : "connected", quota: quota(open(61)) },
      { ...claude, id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", quota: quota([]), quotaWindows: [] },
      { ...claude, id: "gemini", provider: "google-ai-ultra", adapter: "google-ai-ultra", quotaWindows: ["monthly"], quota: quota([{ id: "monthly", window: "monthly", scope: "account", usedPercent: 44, resetAt: NOW + 9 * DAY, state: "available" }]) },
    ];
  });
  const projects = parseProjects(JSON.stringify({ version: projectRows === null ? 1 : projectsVersionFor(projectRows), projects: projectRows ?? PROJECTS.map(({ id, members }) => ({ id, members })) }), "/projects.json");
  const input = { entries, modelRoles: roles, modelPools: pools, projects, deployment: { provider: "anthropic", model: "claude-sonnet-5-5" }, envList: null };
  const view = modelsViewOf({ ...input, modelAgents, trials, cooldowns, subscriptionAuth, records, now: NOW, snapshot: { subscriptionAuth: published, waiting: { rows: waiting }, doctor: { hosts: [] }, ...(budgets === null && trials === null ? {} : { hostBudgets: budgets ?? jobsOn(jobs) }), ...(loginGroups === null ? {} : { triggers: loginGroups === "unread" ? { loginGroupsUnread: true } : { loginGroups } }) }, status: () => ({ known: true, priced: true, reason: null, api: "openai" }) });
  view.comparison = comparison ? compareModels({ records, report: { ...computeOutcomes({ outcomes, records, nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * DAY, touchFromMs: NOW - 90 * DAY } }), state: "ready" }, pools: comparedPools(entries, collectModelPolicies(input).runs), roles: [], join: Object.fromEntries(records.map((r) => [r.jobId, { index: r.triggerIndex }])), now: NOW, days }) : { unreadRuns: true, groups: [], advice: [], state: "ready", days };
  view.subscriptionAuth = subscriptionAuth;
  STANDS.set(view, trials === null ? [] : budgets ?? jobsOn(jobs));
  view.keyReads = [{ provider: "openrouter", key: "OPENROUTER_API_KEY", state: "read", scope: "workspace", limitMicros: 50_000_000, spendMicros: 18_400_000, remainingMicros: 31_600_000, resetsAt: NOW + 9 * DAY, host: "mini1", at: NOW - 600_000 }];
  change(view);
  return view;
}
const rowsOf = (entries, pools) => readTriggers({ triggersPath: "/triggers.json", fs: { readFileSync: () => JSON.stringify({ version: 27, modelPools: pools, triggers: entries }) } });
export const poolsSnapshot = (entries = POOLS_ENTRIES, pools = POOLS_FILE) => ({
  doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1, sealKeyId: "k1" }], waiting: { rows: [] },
  projects: { projects: PROJECTS.map(({ id, repositories }) => ({ id, repositories })) },
  triggers: { count: entries.length, triggers: list(rowsOf(entries, pools).triggers).map((row) => ({ ...row, project: PROJECT_OF[entries[row.index].name] })) },
});
const standing = (snapshot, rows) => ({ ...snapshot, hostBudgets: [...snapshot.hostBudgets.map((host) => ({ ...host, ...rows.find((row) => row.name === host.name) })), ...rows.filter((row) => !snapshot.hostBudgets.some((host) => host.name === row.name))] });
export async function drawPools(name, { role = "operator", readOnly = false, query = {}, view = poolsView(), entries = POOLS_ENTRIES, data = {} } = {}) {
  role = readerOf(name, role);
  const agent = role === "agent";
  const all = { now: NOW, models: agent ? modelsForAgent(view) : view, snapshot: agent ? null : standing(poolsSnapshot(entries), STANDS.get(view) ?? []), modelChoices: [], ...data };
  return (await renderPage(name, { session: { name: role === "operator" ? "ops" : "watcher", role }, data: all, query, readOnly })).html;
}

/** An automation of the story on its own pages, with the pools of this file and a published ChatGPT and Google login: `run` is what its entry adds. `sawFile` is handed the file it was drawn from, and `groupsUnread` is a file whose groups of logins don't read (issue #1868). */
export const drawPoolAutomation = (over = {}) => (page) => drawAutomation({
  page, logins: (status) => { status.connections = poolsView().subscriptionAuth.connections; }, ...over, file: { pools: POOLS_FILE, roles: { default: { planner: OPUS } }, ...over.file },
  models: (doc) => { over.sawFile?.(doc); return poolsView({ entries: doc.triggers, pools: doc.modelPools, roles: doc.modelRoles, drawn: [], comparison: false, ...(over.modelAgents ? { modelAgents: over.modelAgents } : {}), ...(over.tried ? { trials: [agentTrial({ at: NOW - DAY })] } : {}), ...(over.groupsUnread ? { loginGroups: "unread", hosts: ON_MINI1, signedOut: false } : {}) }); },
  state: { ...over.state },
});

const endsSoon = () => { const view = poolsView({ signedOut: false }); Object.assign(view.subscriptionAuth.connections[0], { loginEnds: { basis: "expected", from: NOW + 86_400_000, to: NOW + 4 * 86_400_000 } }); return view; };

// ---- the stored states ----------------------------------------------------------------------------------------------------------------

const models = (over) => drawPools("models", over);
const pool = (query = {}, over = {}) => drawPools("model-pool", { ...over, query: { name: "strong", ...query } });
const adviceOf = (view, kind) => view.comparison.advice.find((a) => a.kind === kind);
/** Ten pools under two scopes: past eight each is one row, with the scopes above the list. */
const MANY = Object.freeze({ default: { ...POOLS_FILE.default, ...Object.fromEntries(["cheap", "docs", "fast", "long", "nightly"].map((name, i) => [name, { candidates: [[HAIKU, SONNET, SOL, QWEN, GEMINI][i], DEEPSEEK] }])) }, ops: { light: POOLS_FILE.ops.light, runbooks: { candidates: [OPUS, GEMINI] } } });
/** The longest name a pool, a role or an automation takes, in letters that never wrap by themselves, in the cards and past eight in the rows. */
const LONG = "m".repeat(32), LONG_REF = `anthropic/${"m".repeat(60)}`, LONG_POOL = Object.freeze({ candidates: [LONG_REF, SOL, QWEN], weights: { [LONG_REF]: 3 } });
const LONG_ENTRIES = Object.freeze([auto("m".repeat(60), LONG, LONG, { maxCostUsd: "2.00", maxSubscriptionUsd: "20.00" }), auto(`n${"m".repeat(59)}`, LONG, LONG)]);
const longView = (more = {}) => poolsView({ entries: LONG_ENTRIES, drawn: [], roles: { default: { [LONG]: { model: LONG_REF, fallbackModels: [SONNET] } } }, pools: { default: { ...POOLS_FILE.default, ...more, [LONG]: LONG_POOL }, ops: { ...POOLS_FILE.ops, [LONG]: LONG_POOL } } });
const without = (change) => poolsView({ change });
const unread = (m) => { Object.assign(m, { state: "unreadable", partial: true, configProblem: { file: "triggers file", word: "does not load" }, sharedPools: [], randomPools: [] }); };
const SHARED = Object.freeze({ modelSelection: { strategy: "random", pool: "strong" }, provider: undefined, model: undefined, models: undefined, maxCostUsd: "2.00", maxSubscriptionUsd: "20.00" });
const REVIEWED = Object.freeze({ ...SHARED, mergeGrant: { ...GRANT, review: { ...GRANT.review, pool: "reviewers" } } });
/** Antigravity, tried on mini1 and signed in there (issue #1778, the WorkModelAgent card). Fix docs issues runs a Google model alone and has no turn limit, so it can go either way; the pools' automations have limits in dollars, which only pi keeps to. */
const WINDOW = (id, usedPercent, resetAt) => ({ id: `${id}-gemini`, window: id, scope: "scoped", name: "Gemini models", usedPercent, resetAt, state: "available" });
const USED = Object.freeze({ state: "signed-in", overage: "off", askedAt: NOW - 240_000, failedAt: null, reading: { observedAt: NOW - 240_000, models: [], windows: [WINDOW("five-hour", 12, NOW + 4 * 3_600_000), WINDOW("seven-day", 8, NOW + 6 * DAY)] } });
export const AGENT_ENTRIES = Object.freeze([...POOLS_ENTRIES, { on: { type: "label", any: ["docs-text"] }, name: "Fix docs issues", run: { kind: "github", flow: "docs-text", provider: "google-ai-ultra", model: "gemini-4-neon", maxTurns: "none" } }]);
export const SPLIT = Object.freeze({ ...POOLS_FILE, default: { ...POOLS_FILE.default, strong: { candidates: [SONNET, SOL, GEMINI, QWEN], weights: { [SONNET]: 3, [SOL]: 2 }, agents: { [GEMINI]: { antigravity: 3, pi: 1 } } } } });
export const CHOSEN = Object.freeze({ "google-ai-ultra": "antigravity" });
export const tried = (over = {}) => ({ entries: AGENT_ENTRIES, view: poolsView({ signedOut: false, entries: AGENT_ENTRIES, antigravity: USED, trials: [agentTrial({ at: NOW - DAY })], ...over }) });
/** Issue #1844: a Claude login on mini1, and what is fixed to mini2 is paid by the key there. Fix billing issues is left without a Claude login by its own project, so all of its jobs are refused. */
const ON_MINI1 = Object.freeze({ mini1: { bound: { anthropic: { id: "claude-work", ownerHost: "mini1" }, openai: { id: "chatgpt", ownerHost: "mini1" }, "google-ai-ultra": { id: "gemini", ownerHost: "mini1" } }, logins: { "claude-work": { provider: "anthropic", ownerHost: "mini1" } } }, mini2: { bound: {}, logins: {} } });
const fixedTo = (worker) => AGENT_ENTRIES.map((entry) => (entry.name === "Fix billing issues" ? { ...entry, run: { ...entry.run, worker } } : entry));
const HELD_BILLING = Object.freeze({ projectRows: PROJECTS.map(({ id, members }) => ({ id, members, ...(id === "billing" ? { logins: { anthropic: "claude-work" }, onlyLogins: { anthropic: true } } : {}) })) });
const REFUSED_ENTRIES = Object.freeze(AGENT_ENTRIES.map((entry) => (entry.name === "Fix billing issues" ? { on: { type: "cron", id: "billing", pattern: "0 6 * * 2" }, name: entry.name, run: { ...entry.run, repository: "acme/billing", task: "Fix the oldest billing issue.", modelSelection: { strategy: "random", candidates: [SONNET, SOL] }, models: [SONNET, SOL], logins: { anthropic: "claude-other" }, onlyLogins: { anthropic: true } } } : entry)));
const bothPay = () => tried({ entries: fixedTo("mini2"), hosts: ON_MINI1 }), refusedPool = () => ({ view: poolsView({ signedOut: false, entries: REFUSED_ENTRIES, hosts: ON_MINI1, drawn: DRAWN.slice(0, 2), ...HELD_BILLING }), entries: REFUSED_ENTRIES });
const inAGroup = (onlyLogins) => AGENT_ENTRIES.map((entry) => (entry.run.modelSelection === undefined ? entry : { ...entry, run: { ...entry.run, onlyLogins } }));
const IN_A_GROUP = Object.freeze(inAGroup({ anthropic: "team" }));
export const payerUnread = (loginGroups = "unread", held = null, entries = held === null ? IN_A_GROUP : inAGroup(held)) => ({ entries, view: poolsView({ signedOut: false, entries, hosts: ON_MINI1, loginGroups }) });
const agentEdit = (view, more = {}) => drawPools("models-edit", { ...view, query: { agent: "google-ai-ultra" }, ...more, data: { modelChecks: null } });
const longAutomation = drawPoolAutomation({ query: "", file: { pools: { default: { ...POOLS_FILE.default, [LONG]: LONG_POOL } }, run: { ...SHARED, modelSelection: { strategy: "random", pool: LONG }, mergeGrant: { ...GRANT, review: { ...GRANT.review, pool: LONG } } } } });
const edit = (query, run, over = {}, page = "trigger-edit") => drawPoolAutomation({ query, ...over, file: { ...over.file, run } })(page);

/** Fix frontend issues after a month of draws from Strong: what each model merged for it alone (issue #1710), and another automation that draws from the same pool. */
const RAN = followed([[SONNET, "first", 8], [SONNET, "closed", 1], [SOL, "first", 5], [SOL, "closed", 2], [GEMINI, "first", 2], [GEMINI, "closed", 1], [QWEN, "first", 3], [QWEN, "closed", 1]], { now: NOW, prices: { [SONNET]: 1.1, [SOL]: 0.96, [GEMINI]: 0.84, [QWEN]: 1.87 }, plan: [SONNET, SOL, GEMINI], over: { triggerIndex: 1, flow: "frontend-fix", modelWhy: "random" } });
const ran = (query = "", over = {}) => edit(query, REVIEWED, { file: { alike: true }, outcomes: outcomesOver({ ...RAN, events: [], now: NOW }), state: { records: [...AUTOMATION_RECORDS, ...RAN.records] }, ...over }, "trigger");

/** Every machine reads the file, so nothing keeps a job of it: the page as it stands on an ordinary day. */
const upToDate = (s) => { for (const h of s.hostBudgets) Object.assign(h, { triggersVersion: "99", jobDataVersion: "99" }); };
/** Its first run's request `n` times more, each of a run of its own. */
const asksMore = (n) => {
  const ids = Array.from({ length: n }, (_, i) => `gh-7b2${i + 2}`), again = (jobId, i) => ({ jobId, target: `acme/web#${520 + i}` });
  const records = [...AUTOMATION_RECORDS, ...RAN.records, ...ids.map((id, i) => ({ ...AUTOMATION_RECORDS[0], ...again(id, i) }))];
  return { records, change: (s) => { upToDate(s); const first = s.parked.find((p) => p.jobId === "gh-7b21"); s.parked = [...s.parked, ...ids.map((id, i) => ({ ...first, ...again(id, i) }))]; } };
};

/** Models with shared pools, the page of one, and an automation that draws from one (the WorkPools, WorkPool and WorkPoolPick cards). */
export const POOLS_DRAW = Object.freeze({
  "pools-populated.operator": () => models(),
  "pools-populated.viewer": () => models({ role: "viewer" }),
  "pools-agent.viewer": () => models({ role: "agent" }),
  "pools-readonly.operator": () => models({ readOnly: true }),
  // Issue #1756: a sign-in that ends in one to four days, and nothing stopped yet.
  "pools-sign-in-soon.operator": () => models({ view: endsSoon() }),
  "pools-sign-in-soon.viewer": () => models({ role: "viewer", view: endsSoon() }),
  // Issue #1778: another agent tried, chosen while no job may run with it, one never tried, and a pool that holds a model with both.
  "pools-agents.operator": () => models(tried()),
  "pools-agents.viewer": () => models({ role: "viewer", ...tried() }),
  "pools-agents-chosen.operator": () => models(tried({ modelAgents: CHOSEN })),
  "pools-agents-chosen-agent.viewer": () => models({ role: "agent", ...tried({ modelAgents: CHOSEN }) }),
  // Issue #1844: one automation on the plan and another on the key, and a pool whose jobs are all refused for its logins.
  "pools-both-pay.operator": () => models(bothPay()),
  "pools-both-pay-agent.viewer": () => models({ role: "agent", ...bothPay() }),
  "pools-refused.operator": () => models(refusedPool()),
  "pools-refused.viewer": () => models({ role: "viewer", ...refusedPool() }),
  // Issue #1868: work that may use only some Claude logins, while the groups that say which could not be read.
  "pools-payer-unread.operator": () => models(payerUnread()),
  "pools-payer-unread-agent.viewer": () => models({ role: "agent", ...payerUnread() }),
  "pool-payer-unread.operator": () => pool({}, payerUnread()),
  "models-all-payer-unread.operator": () => drawPools("models-all", payerUnread()),
  // Issue #1843: a machine that runs jobs with it, with what is asked for and it can't do, and one where nobody signed in beside it.
  "pools-agents-ready.operator": () => models(tried({ modelAgents: CHOSEN, jobs: "ready" })),
  "pools-agents-ready.viewer": () => models({ role: "viewer", ...tried({ modelAgents: CHOSEN, jobs: "ready" }) }),
  "models-edit-agent-ready.operator": () => agentEdit(tried({ budgets: [...jobsOn("ready"), ...jobsOn("signed-out", ["build3"])] })),
  "pool-agents-ready.operator": () => pool({}, tried({ pools: SPLIT, jobs: "ready" })),
  "models-edit-agent.operator": () => agentEdit(tried()),
  "models-edit-agent-chosen.operator": () => agentEdit(tried({ modelAgents: CHOSEN })),
  "models-edit-agent-unknown.operator": () => agentEdit(tried({ antigravity: null, modelAgents: CHOSEN, trials: null })),
  "pool-agents.operator": () => pool({}, tried({ pools: SPLIT })),
  "pool-agents-change.operator": () => pool({ change: "weights" }, tried({ pools: SPLIT })),
  "pool-agents-tried-change.operator": () => pool({ change: "models" }, tried()),
  "pools-many.operator": () => models({ view: poolsView({ pools: MANY }), query: { show: "every" } }),
  "pools-long.operator": () => models({ view: longView(), entries: LONG_ENTRIES }),
  "pools-long-many.operator": () => models({ view: longView(MANY.default), entries: LONG_ENTRIES }),
  "pool-long.operator": () => pool({ name: LONG }, { view: longView(), entries: LONG_ENTRIES }),
  "pool-long-change.operator": () => pool({ name: LONG, change: "weights" }, { view: longView(), entries: LONG_ENTRIES }),
  "pools-none.operator": () => models({ view: poolsView({ pools: {}, entries: POOLS_ENTRIES.slice(-1), drawn: [] }), entries: POOLS_ENTRIES.slice(-1) }),
  "pools-none.viewer": () => models({ role: "viewer", view: poolsView({ pools: {}, entries: POOLS_ENTRIES.slice(-1), drawn: [] }), entries: POOLS_ENTRIES.slice(-1) }),
  "pools-unreadable.operator": () => models({ view: without(unread) }),
  "pools-cooldowns-unread.operator": () => models({ view: without((m) => { m.cooldownsUnread = true; }) }),
  "pool-page.operator": () => pool(),
  "pool-page.viewer": () => pool({}, { role: "viewer" }),
  "pool-agent.viewer": () => pool({}, { role: "agent" }),
  "pool-unused.operator": () => pool({}, { view: poolsView({ entries: POOLS_ENTRIES.slice(-1), drawn: [] }), entries: POOLS_ENTRIES.slice(-1) }),
  "pool-gone.operator": () => pool({ name: "nobody" }),
  "pool-unreadable.operator": () => pool({}, { view: without(unread) }),
  "pool-change-weights.operator": () => pool({ change: "weights" }),
  "pool-change-models.operator": () => pool({ change: "models" }),
  "pool-copy.operator": () => { const view = poolsView(); return pool({ copy: "0", days: "30", advice: adviceOf(view, "shared-own").digest }, { view }); },
  "pool-use.operator": () => pool({ use: "1" }),
  "pool-versions.operator": () => pool({ name: "light", versions: "1" }),
  "pool-delete.operator": () => pool({ remove: "1" }),
  "pool-new.operator": () => drawPools("model-pool", { query: { new: "1" } }),
  "pool-new.viewer": () => drawPools("model-pool", { role: "viewer", query: { new: "1" } }),
  "pool-new-from.operator": () => drawPools("model-pool", { query: { new: "1", from: "light" } }),
  "automation-pool-shared.operator": () => edit("pick=shared", REVIEWED),
  // The tab itself: its pool stands on top of Its models, and leads to the page where it is changed.
  "automation-edit-draws.operator": () => edit("", REVIEWED),
  // Issue #1778: what another agent that was tried can't do for it.
  "automation-edit-other-agent.operator": () => edit("", { provider: "google-ai-ultra", model: "gemini-4-neon", models: undefined, maxCostUsd: "2.00", maxSubscriptionUsd: "20.00" }, { tried: true }),
  "automation-pool-pick.operator": () => edit("pick=shared&pool=light", {}),
  "automation-pool-role.operator": () => edit("pick=role", {}),
  "automation-pool-own.operator": () => edit("pick=own", { ...SHARED, modelSelection: { strategy: "random", candidates: [SOL, QWEN] }, models: [SOL, QWEN] }),
  "automation-pool-gone.operator": () => edit("", { ...SHARED, modelSelection: { strategy: "random", pool: "nobody" } }),
  "automation-pool-long.operator": () => longAutomation("trigger-edit"),
  "automation-draws-long.operator": () => longAutomation("trigger"),
  "automation-draws.operator": () => edit("", REVIEWED, {}, "trigger"),
  "automation-ran.operator": () => ran(),
  "automation-steady.operator": () => ran("", { state: { records: [...AUTOMATION_RECORDS, ...RAN.records], change: upToDate } }),
  "automation-steady.viewer": () => ran("", { role: "viewer", state: { records: [...AUTOMATION_RECORDS, ...RAN.records], change: upToDate } }),
  "automation-asks.operator": () => ran("", { state: asksMore(3) }),
  "automation-ran.viewer": () => ran("", { role: "viewer" }),
  "automation-ran-agent.viewer": () => ran("", { role: "agent" }),
  "automation-ran-weights.operator": () => ran("change=weights"),
  "automation-ran-another.operator": () => ran("change=pool"),
  "automation-draws-own.operator": () => edit("", { ...SHARED, modelSelection: { strategy: "random", candidates: [SOL, QWEN] }, models: [SOL, QWEN] }, {}, "trigger"),
  "automation-draws-gone.operator": () => edit("", { ...SHARED, modelSelection: { strategy: "random", pool: "nobody" } }, {}, "trigger"),
  "automation-draws.viewer": () => edit("", REVIEWED, { role: "viewer" }, "trigger"),
});

const DREW = [SONNET, SOL, QWEN], WEIGHTS = { [SONNET]: 3, [SOL]: 2 };
/** A run that draws from a shared pool: in line, by the pool as it is now, and ended, by the pool as its record kept it. */
export const POOL_RUN_DRAW = Object.freeze({
  "pool-run-in-line.operator": () => drawEnded(inLine(null, { fleet: { runLiveFacts: async () => liveFacts({ host: null, backend: null, provider: null, model: null, maxTurns: null, startedAt: null, modelPool: { name: "strong", scope: "default", candidates: DREW, weights: WEIGHTS }, maxCostUsd: "2.00" }) } })),
  "pool-run-ended.operator": () => drawEnded({ record: endedRecord({ provider: "openai", model: "gpt-6.2-sol", modelWhy: "random", notionalProviders: ["openai"], modelSelection: { strategy: "random", candidates: DREW, pool: "strong", weights: WEIGHTS } }) }),
});
export const POOLS_PANEL_STATES = Object.freeze([...Object.keys(POOLS_DRAW), ...Object.keys(POOL_RUN_DRAW)]);
