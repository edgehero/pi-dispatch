/**
 * The states of a project's Runs tab (issue #1792, the WorkProjectRunsCalm card): its day, its runs, what started them and what they load.
 * The project is the one fixture of its other pages, `billing`, which these runs are of.
 */
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { consoleProjectFixture } from "./console-project-fixture.mjs";
import { cannedOutcomes } from "./outcome-goldens.mjs";
import { zeroTouchFixture } from "./zero-touch-goldens.mjs";

export const NOW = Date.parse("2026-12-05T10:00:00Z");
const MIN = 60_000, HOUR = 60 * MIN;
const iso = (ago) => new Date(NOW - ago).toISOString();
const run = (n, ago, over = {}) => ({
  jobId: `gh-b${n}`, kind: "github", target: `acme/billing#${n}`, project: "billing", host: "mini1", backend: "podman", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", outcome: "completed", reason: null,
  triggerIndex: 2, triggerType: "comment", eventType: "comment", startedAt: iso(ago + 12 * MIN), endedAt: iso(ago), tokens: { input: 900, output: 300, total: 1200, cost: 0.41 }, dollars: { reservedMicros: 2_000_000, settledMicros: 410_000 }, parentJobId: null, ...over,
});
const refused = (n, ago, over = {}) => run(n, ago, { host: "build3", outcome: "policy", reason: "egress-proxy-missing", startedAt: iso(ago), tokens: null, dollars: null, exitCode: null, budgetReserved: false, ...over });
/** Twelve runs of its last days, so the list has more than it draws. */
export const RUNS = Object.freeze([
  run(270, 26 * MIN, { reason: "awaiting-input" }), refused(260, 2 * HOUR), run(259, 3 * HOUR), run(258, 4 * HOUR, { outcome: "failed", reason: "cost-cap" }), run(257, 5 * HOUR), run(256, 6 * HOUR), run(255, 7 * HOUR), run(254, 9 * HOUR), run(253, 11 * HOUR),
  run(252, 14 * HOUR), run(251, 27 * HOUR), run(250, 30 * HOUR),
]);
const TITLES = { 281: "Refunds over two currencies", 270: "Decide the price of exports", 260: "Webhook retries", 259: "Invoice numbers per country", 258: "Export of an empty range", 257: "Clear error for expired keys", 256: "Bump the SDK pin", 255: "Round amounts the way the bank does", 254: "Dunning mail in Dutch", 253: "VAT for the new office", 252: "Archive old invoices", 251: "Search by customer", 250: "Print one invoice" };
const DAY_OF = (over = {}) => ({ completed: 8, refused: 1, failed: 1, "awaiting-input": 1, cancelled: 0, other: 0, ...over });
export const windowOf = (by = DAY_OF(), over = {}, whole = {}) => {
  const n = Object.values(by).reduce((a, b) => a + b, 0);
  return { at: NOW, floor: false, partial: false, byOutcome: by, byProject: [{ project: "billing", count: n, byOutcome: by, spentMicros: 3_120_000, unpriced: 0, ...over }], projectsMore: false, byReason: {}, values: { kind: ["github"], flow: ["fix"], trigger: [], host: ["mini1"], backend: ["podman"], model: ["claude-sonnet-5-5"] }, ...whole };
};
const NONE = { completed: 0, refused: 0, failed: 0, "awaiting-input": 0, cancelled: 0, other: 0 };
const AT_WORK = { jobId: "gh-b281", kind: "github", target: "acme/billing#281", project: "billing", host: "mini1", startedAt: NOW - 6 * MIN, progress: { v: 1, startedAt: NOW - 6 * MIN, updatedAt: NOW - 2_000, ended: false, turn: 7, steps: 12, failed: 1 } };
const asked = (report) => report;

/** The page as a reader has it. `runs` is what its history answers, an Error where it did not; `change` changes the project's own read. */
export async function drawProjectRuns({ role = "operator", query = "id=billing", page = { runs: RUNS, mirror: "ok", next: null, hosts: 2 }, window = windowOf(), active = [], change = () => {}, outcomes = cannedOutcomes, asks = asked, status = 200, seen = () => {}, whole = null } = {}) {
  const parsed = parsePageQuery("project-runs", query);
  if (parsed.refusal) throw new Error(parsed.refusal);
  const value = whole ?? consoleProjectFixture(NOW);
  value.triggersKnown = true;
  value.triggers = value.triggers.map((t) => ({ ...t, name: { 2: "Answer @pi in comments", 3: "Review billing-ui" }[t.index] }));
  if (value.loads) value.loads = { ...value.loads, jobIds: ["gh-b270"] };
  change(value);
  const fail = (got) => async () => { if (got instanceof Error) throw got; return got; };
  const fleet = {
    snapshot: async () => ({ parked: [], active, queue: {}, triggers: { triggers: [{ index: 2, flow: "fix" }, { index: 3, name: "Review billing-ui", flow: "review" }] }, projects: { projects: [{ id: "web", members: [], council: null }, { id: "api", members: [], council: null }, { id: "billing", name: "billing", members: value.members?.map((m) => m.label) ?? [] }] } }),
    parkedCount: async () => 1, runsPage: fail(page), runsWindow: fail(window), runTriggerNames: () => [], outcome: { unchanged: async (ids) => new Set(ids.includes("gh-b256") ? ["gh-b256"] : []) },
    workTitles: async (items) => ({ titles: Object.fromEntries(items.map((item) => [item, TITLES[item.split("#").at(-1)]]).filter(([, title]) => title !== undefined)) }), skillsUsedFor: async () => ({ read: 24, reported: 21, skills: [{ name: "billing-fix", runs: 9 }, { name: "triage", runs: 4 }] }),
  };
  const zeroTouch = async () => { if (asks === null) throw new Error("ECONNREFUSED"); return { ...asks(zeroTouchFixture(NOW)), windowDays: 7 }; };
  const data = await loadPageData("project-runs", parsed.query, { now: () => NOW, env: {}, fleet, outcomes, zeroTouch, projects: () => ({ projects: [{ id: "billing", members: [] }] }), projectView: async () => value }, { role, readOnly: false });
  seen(data);
  const ctx = { session: { name: role === "viewer" ? "watcher" : "ops", role }, query: parsed.query, data, readOnly: false, theme: null, flash: null, maxStreams: 4 };
  const got = await renderPage("project-runs", ctx);
  if (got.status !== status) throw new Error(`a project's Runs: HTTP ${got.status}, not ${status}`);
  if (status === 200) for (const { id, html } of await pagePanels("project-runs", ctx)) if (!String(got.html).includes(`id="${id}" data-panel>${html}</`)) throw new Error(`a project's Runs: panel ${id}`);
  return String(got.html);
}

const quiet = (p) => { p.runs24h = { total: 0, counts: {}, inLine: 0, inLineIncomplete: false, worst: null }; p.triggers = []; };
const unread = (p) => { Object.assign(p, { historyIncomplete: true, triggers: [], triggersKnown: false, triggersFile: "does not load", loads: null }); p.runs24h = { total: 0, counts: {}, inLine: null, inLineIncomplete: true, worst: null }; p.spend = { ...p.spend, settledMicros: null, usedMicros: null, heldMicros: null }; };
const part = (p) => { p.historyIncomplete = true; };
/** Seven automations, so the card names the first and says how many more there are. */
const many = (p) => { p.triggers = Array.from({ length: 7 }, (_, i) => ({ index: i, forge: "github", type: "label", flow: "a-flow-with-a-long-name-of-its-own", count: 9 - i })); };
export const PROJECT_RUNS_DRAW = Object.freeze({
  "project-runs-day.operator": () => drawProjectRuns(),
  "project-runs-day.viewer": () => drawProjectRuns({ role: "viewer" }),
  "project-runs-work.operator": () => drawProjectRuns({ active: [AT_WORK] }),
  "project-runs-failed.operator": () => drawProjectRuns({ query: "id=billing&outcome=failed", page: { runs: RUNS.filter((r) => r.outcome === "failed"), mirror: "ok", next: null, hosts: 2 } }),
  "project-runs-quiet.operator": () => drawProjectRuns({ window: windowOf(NONE, { spentMicros: 0 }), page: { runs: RUNS.slice(-2), mirror: "ok", next: null, hosts: 2 }, change: quiet, asks: null }),
  "project-runs-part.operator": () => drawProjectRuns({ window: windowOf(DAY_OF(), {}, { partial: true }), page: { runs: RUNS.slice(0, 6), mirror: "unreachable: timeout", next: null }, change: (p) => { part(p); many(p); } }),
  "project-runs-unread.operator": () => drawProjectRuns({ window: new Error("down"), page: new Error("down"), change: unread, asks: null, outcomes: async () => { throw new Error("ECONNREFUSED"); } }),
});
export const PROJECT_RUNS_PANEL_STATES = Object.freeze(Object.keys(PROJECT_RUNS_DRAW));
