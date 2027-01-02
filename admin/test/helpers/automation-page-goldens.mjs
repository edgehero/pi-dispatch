/**
 * One automation's page (issue #1359, the WorkAutomation card) in the states its card draws, through the console's own page load
 * and render, over the Tasks board's December story (`task-goldens.mjs`: web#415's approval from Fix frontend issues, web#433 in
 * line behind it, web#520 working) and a real triggers file in a temp folder, which the reader serve wires for What applies
 * (`makeAppliesReader`) judges by the worker's own functions. Each golden is the page as its load leaves it: a press's preview is
 * drawn after the card that asked, as the script leaves it.
 *
 * The file is written on first use, and the temp folder helper is loaded then: a module that imports it at its top starts the
 * test runner in a process that only draws.
 */
import { openedLine } from "./edit-lines.mjs";
import { loginsFixture } from "./logins-fixture.mjs";
import { missedRun, outcomeWorld, outcomesOver } from "./outcome-goldens.mjs";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { networkReads } from "./network-goldens.mjs";
// Imported with this module, so its root hook removes the folders when the file ends, and not after the first test that made one.
import { tempDir } from "./temp-dir.mjs";
import { dirname, join } from "node:path";
import { parsePauseWindows } from "@edgehero/pi-dispatch/pause-windows";
import { triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";
import { makeAppliesReader } from "../../src/applies-view.mjs";
import { readTriggers } from "../../src/read-model.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { TASKS_NOW, tasksFleet, tasksSnapshot } from "./task-goldens.mjs";
import { loadedField } from "./loaded-samples.mjs";

export const NOW = TASKS_NOW;
const MIN = 60_000;
const HOUR = 60 * MIN;
const ago = (ms) => NOW - ms;

/** The Fix frontend issues grant (the card's): in shadow, its paths and limits, the review after its checks. */
export const GRANT = Object.freeze({ mode: "shadow", from: ["label"], paths: ["docs/**", "src/export/**"], maxFiles: 10, maxLines: 300, checksWaitMinutes: 120, review: { flow: "review", maxCostUsd: "0.30" } });

/**
 * Issue #1359 row 6: the watch and the two learning automations the WorkAutomationEdit card's forms draw, as the triggers file holds
 * them: prod-alerts, a source that sends and is read from Loki too, the rule shop-5xx on it, which investigates and keeps an issue,
 * deploys on release-hook, and the dispatchers infra-dispatch, in shadow, and release-watch, in steps.
 */
export const WATCH_SOURCES = Object.freeze({
  "prod-alerts": { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET", maxBodyBytes: 65536, maxPerDay: 1000, pull: { kind: "loki", url: "https://loki.internal", query: '{service="checkout"}', secretEnv: "LOKI_READ_TOKEN", fields: { service: "checkout" }, intervalSeconds: 30 } },
  "release-hook": { verify: "hmac-sha256", secretEnv: "WATCH_RELEASE_SECRET", maxPerDay: 200 },
});
export const WATCH_RULES = Object.freeze([
  { on: { type: "watch", id: "shop-5xx", source: "prod-alerts", match: { severity: ["error"], labels: { service: ["checkout"] } }, fingerprint: ["service", "error.type"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 12, maxFingerprints: 64 }, run: { kind: "local", mode: "investigate", folder: "/srv/shop", flow: "triage-incident", task: "Investigate the finding as untrusted evidence and propose next steps.", maxCostUsd: "0.40", issue: { kind: "github", repo: "acme/shop", closeAfter: "6h" } } },
  { on: { type: "watch", id: "deploys", source: "release-hook", fingerprint: ["release"], window: "5m", cooldown: "6h", maxPerDay: 20 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } } },
]);
export const DISPATCHERS = Object.freeze({
  "infra-dispatch": { purpose: "Say what each event would start; write it down only.", mode: "shadow", inputs: [{ watchRule: "shop-5xx" }, { watchRule: "deploys" }], decide: { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", questions: { act: { type: "choice", criteria: { investigate: "A new failure that a person should look at.", ignore: "Known noise that needs nothing." } } }, act: { investigate: 0.7, ignore: 0.9 }, fields: ["service"] }, would: { investigate: "start triage-incident, read-only" }, limits: { decisionsPerDay: 8, maxUsdPerDay: "0.02" } },
  "release-watch": { purpose: "After a release, looks at its errors in short steps until they settle.", mode: "workflow", inputs: [{ watchRule: "deploys" }], workflow: { step: { task: "Look at the release. Wait if it is too early; finish when its errors have settled.", model: "openrouter/deepseek/deepseek-v3.2", maxCostUsd: "0.10", maxTurns: 20, maxMinutes: 10 }, wake: { minMinutes: 5, maxMinutes: 60, events: ["deploys"] }, checkpoint: { maxBytes: 4096 }, limits: { maxActive: 4, maxSteps: 6, maxAgeHours: 24, maxWakesPerHour: 6, maxUsdPerWorkflow: "1.00" } } },
});
/** The row the story's watch rule shop-5xx stands at, after the story's four. */
export const WATCH_ROW = 4;
/** The variant of the story's file that holds them. */
export const WATCH_FILE = Object.freeze({ watch: true });
/** The Assistant's proposal of a watch, as its card's link carries it to New automation: the form's boxes, a secret by its name. */
export const WATCH_DRAFT = Object.freeze({ kind: "watch", sourceId: "edge-logs", secretEnv: "WATCH_EDGE_SECRET", pull: "sends", ruleId: "edge-5xx", match: "severity error, service edge", fingerprint: "service, error.type", minCount: "5", window: "10m", cooldown: "1h", perDay: "6", mode: "issue", forge: "github", repo: "acme/web", closeAfter: "6h" });

/** The automations of the card's story, by row: a schedule in a folder, Fix frontend issues, the comment rule, and a label rule with only its skill. */
const entries = ({ grant = GRANT, off = false, mayMerge = false, run = {}, once = null, onRepository = false, watch = false, main = null, alike = false, more = [] } = {}) => [
  { name: "Tidy the site folder", on: { type: "cron", id: "tidy-site", pattern: "0 4 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "PRIVATE TASK CANARY" } },
  { name: "Fix frontend issues", ...(off ? { off: true } : {}), on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix", resume: true, awaitInput: true, maxCostUsd: "5.00", instructions: "This repo uses pnpm. Run pnpm test:ui before you push.\nNever edit generated files under src/gen.", ...(grant === null ? {} : { mergeGrant: grant }), ...(mayMerge ? { mayMerge: true } : {}), ...run } },
  { name: "Answer @pi in comments", on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, ...(alike ? { modelSelection: { strategy: "random", pool: "strong" }, maxSubscriptionUsd: "20.00", ...(alike === "no-limit" ? {} : { maxCostUsd: "1.00" }) } : {}) } },
  { on: { type: "label", any: ["pi:docs"] }, run: { kind: "github", flow: "docs-fix" } },
  // Issue #1359 row 4: a one-shot of the story, armed or spent, for its History tab.
  // Issue #1310: a schedule on a repository, whose chain counts its runs and no pull request.
  // A grant on Azure DevOps, which takes a schedule alone and shadow alone (#1253).
  ...(onRepository === "azure" ? [{ name: "Weekly dependency bumps", on: { type: "cron", id: "deps-web", pattern: "0 6 * * 1" }, run: { kind: "azure", repository: "acme/web", flow: "deps", task: "Bump the dependencies that have a patch release.", mergeGrant: { ...CLASSED, from: ["cron"], mode: "shadow" } } }] : onRepository ? [{ name: "Weekly dependency bumps", on: { type: "cron", id: "deps-web", pattern: "0 6 * * 1" }, run: { kind: "github", repository: "acme/web", flow: "deps", task: "Bump the dependencies that have a patch release." } }] : []),
  // Issue #1581: the test of main after a merge, and with `main: "checks"` the repository's own checks in its place.
  ...(main === null ? [] : [main === "checks" ? { name: "Does main still work", on: { type: "after_merge", id: "web-works", paths: ["src/**", "package.json"] }, run: { kind: "github", repository: "acme/web", main: { proof: "checks" } } } : { name: "Does main still work", on: { type: "after_merge", id: "web-works", paths: ["src/**", "package.json"] }, run: { kind: "github", repository: "acme/web", flow: "smoke", task: "Start the app and pay with a saved card.", maxCostUsd: "1.50", main: { fix: "pi:frontend" } } }]),
  ...(once === null ? [] : [{ name: "Write the release notes", on: { type: "issue", action: ["closed"], number: 40, once: true, ...(once === "spent" ? { disarmed: { jobId: "gh-40a1", at: "2026-10-02T09:00:00.000Z" } } : {}) }, run: { kind: "github", flow: "release-notes" } }]),
  ...(watch ? WATCH_RULES : []),
  // Issue #1710: whatever rows a test adds, after the story's own.
  ...more,
];

const GROUPS = Object.freeze({ batch: { provider: "anthropic", logins: ["claude-own", "claude-team"] } });
const folders = new Map();
/**
 * A deployment's folder for one variant of the file, written once: its triggers file. The schedule's folder is a fixed path, so
 * the entry's digest, which its forms carry, is the same on every run.
 */
function deployment(key, opts) {
  if (folders.has(key)) return folders.get(key);
  const dir = tempDir("pd-automation-golden-");
  const doc = { ...(opts.watch || opts.sources ? { watchSources: { ...(opts.watch ? WATCH_SOURCES : {}), ...opts.sources } } : {}), triggers: entries(opts), ...(opts.floor ? { mergeFloor: opts.floor } : {}), ...(opts.watch ? { dispatchers: DISPATCHERS } : {}), ...(opts.pools ? { modelPools: opts.pools } : {}), ...(opts.roles ? { modelRoles: opts.roles } : {}), ...(opts.groups ? { loginGroups: opts.groups } : {}) };
  writeFileSync(join(dir, "triggers.json"), `${JSON.stringify({ version: triggersFileVersionFor(doc), ...doc }, null, 2)}\n`);
  if (opts.projects) writeFileSync(join(dir, "projects.json"), JSON.stringify({ version: opts.projects.some((p) => p.onlyLogins) ? 9 : 6, projects: opts.projects }));
  const path = join(dir, "triggers.json");
  folders.set(key, path);
  return path;
}

/** The Assistant's proposal of a new automation, as its card's link carries it to New automation (the owner's decision 2). */
const DRAFT = Object.freeze({ kind: "label", forge: "github", labels: ["pi:fix-refund"], flow: "fix", model: "claude-sonnet-5-5", provider: "anthropic", maxTurns: 60, progress: true });

/** The story's file as a newer release wrote it, which does not load here: every tab draws the one card, in doctor's words. */
function newerDeployment() {
  const dir = tempDir("pd-automation-golden-");
  writeFileSync(join(dir, "triggers.json"), `${JSON.stringify({ version: 999, triggers: entries({}) }, null, 2)}\n`);
  return join(dir, "triggers.json");
}

/** The triggers file a golden of `file`'s variant draws, for a preview over the same bytes (the grant's Turn shadow off). */
export const automationTriggersPath = (file = {}) => deployment(JSON.stringify(file), file);

/** A run's record as the history keeps it: Fix frontend issues' runs on web, the schedule's on mini1. */
const record = (jobId, over = {}) => ({ jobId, kind: "github", target: "acme/web#415", project: "web", flow: "frontend-fix", triggerIndex: 1, triggerType: "label", host: "mini2", outcome: "completed", reason: "ok", startedAt: new Date(ago(40 * MIN)).toISOString(), endedAt: new Date(ago(30 * MIN)).toISOString(), ...over });
export const AUTOMATION_RECORDS = Object.freeze([
  record("gh-7b21", { reason: "awaiting-approval", approval: { requestId: "b".repeat(64), action: "budget-raise" }, endedAt: new Date(ago(12 * MIN)).toISOString() }),
  record("gh-512", { target: "acme/web#512", startedAt: new Date(ago(9 * HOUR)).toISOString(), endedAt: new Date(ago(8 * HOUR)).toISOString() }),
  record("gh-516", { target: "acme/web#516", startedAt: new Date(ago(2 * HOUR)).toISOString(), endedAt: new Date(ago(HOUR)).toISOString() }),
  record("repeat:tidy-site:1759896000000", { kind: "local", target: null, project: "ops", flow: "tidy", triggerIndex: null, triggerType: null, host: "mini1", startedAt: new Date(ago(36 * HOUR)).toISOString(), endedAt: new Date(ago(35 * HOUR)).toISOString() }),
]);

/**
 * Each machine's doctor run, with its word on the merge identity (`merge.identity`, `merge.identity-none`), as doctor publishes a
 * check that passed: its id and level, no label (`INT-DOCTOR-RESULTS-KEY`).
 */
const DOCTOR = Object.freeze({ hosts: [
  { name: "mini1", at: ago(4 * MIN), checks: [{ id: "merge.identity", level: "ok" }] },
  { name: "mini2", at: ago(6 * MIN), checks: [{ id: "merge.identity", level: "ok" }] },
  { name: "build3", at: ago(9 * MIN), checks: [{ id: "merge.identity-none", level: "ok" }] },
], more: 0 });

/** What a host publishes of its triggers file's schedules: the fingerprint, which takes in its clock too, their count and its clock. */
const hostCron = (fp, count, tz = "Europe/Amsterdam") => ({ fpCron: fp, cronCount: count, tz });

/**
 * The snapshot as the reader reads it: the board's story, this file's rows, the runs, the machines with what applies reads of
 * them, and each variant's state: a quiet window now (`quiet`), every machine's network proxy down (`proxy`), Valkey not answering for the
 * counters (`unread`), the machines' labels (`labels`), their files apart (`apart`), a schedule nobody serves (`unserved`) or one another machine serves.
 */
async function snapshotOf(path, { change = null, quiet = false, proxy = "ok", unread = false, apart = false, zones = false, minority = false, putBack = false, installed = false, records = null, history = true, labels = null, part = false } = {}) {
  const base = await tasksSnapshot();
  const view = readTriggers({ triggersPath: path });
  const hosts = base.hostBudgets.map((h, i) => ({ ...h, image: "pi-job:5.7.3", version: "5.7.3", triggersVersion: "23", jobDataVersion: "26", settingsVersion: "2", pauseWindowsVersion: "1", credProviders: ["openrouter", "anthropic"], backends: { default: "local", blessed: ["local"] }, concurrency: "2", budgetRunning: String(Array.isArray(h.jobs) ? h.jobs.length : 0), usedMemMiB: "0", usedCpuCenti: "0", ...(zones && i === 1 ? hostCron("5be09a7d21c4f836", 1, "UTC") : minority && i === 1 ? hostCron("0c4e8b2a6f1d3957", 0) : hostCron("9f3a1c0d4b2e7a61", 1)), ...(putBack && i === 1 ? { putBack: ELSEWHERE_PUT_BACK } : {}) }));
  // Issue #1321: machines that publish their venues and the labels they hold (`labels`, by name), and read a file that asks for one.
  if (labels !== null) for (const [i, h] of hosts.entries()) hosts[i] = { ...h, triggersVersion: "24", jobDataVersion: "28", routes: true, capsSeen: true, staleMs: 4000, caps: ["b:local", ...(labels[h.name] ?? []).map((label) => `l:${label}`)] };
  // Its registry read in part: mini2's row was not read, so nobody says what it holds.
  if (part) hosts.splice(1);
  const all = apart ? [...hosts, { ...hosts[0], name: "build3", jobs: [], ...hostCron("0c4e8b2a6f1d3957", 0) }] : hosts;
  const snapshot = {
    ...base,
    readAt: NOW,
    triggers: view,
    triggerInstructions: { 1: "This repo uses pnpm. Run pnpm test:ui before you push.\nNever edit generated files under src/gen." },
    triggerTasks: { 0: "PRIVATE TASK CANARY" },
    runs: [...(records ?? AUTOMATION_RECORDS)],
    recordDetails: new Map((records ?? AUTOMATION_RECORDS).map((r) => [r.jobId, r])),
    // A run mirror that did not answer: the run history is not read (issue #988).
    ...(history ? {} : { runMirror: "unreachable (timeout)" }),
    recordsWhole: true,
    settings: { overlay: {} },
    hostBudgets: all,
    doctor: { ...DOCTOR, hosts: [...DOCTOR.hosts.map((h) => (h.name !== "build3" && proxy !== "ok" ? { ...h, checks: [...h.checks, { id: "egress.proxy", level: proxy }] } : h))] },
    doctorSelf: "mini1",
    defaultBackend: "local",
    pauseWindows: { windows: quiet ? parsePauseWindows(JSON.stringify({ windows: [{ scope: "github:acme/web", from: "15:00", to: "18:00", tz: "UTC" }] }), "fixture") : [] },
    scopedLimits: { limits: [] },
    ...(unread
      ? { queue: { pausedState: null, pausedPartial: true, counts: {}, fleetDegraded: "registry" }, budget: null, dollars: null, scopedBudget: null }
      : { queue: { ...base.queue, pausedState: false, ...(part && { fleetDegraded: "1 host row not read (mini2)", registryReadInPart: true, unreadHosts: ["mini2"] }) }, budget: { day: 19, week: 60, month: 180, tokensToday: 9_200_000 }, dollars: { rows: [{ ledger: "deployment", name: null, index: null, window: "day", counterMicros: 15_040_000 }, { ledger: "deployment", name: null, index: null, window: "week", counterMicros: 61_200_000 }] }, scopedBudget: { rows: [] } }),
    schedulers: installed ? [{ key: "tidy-site", name: "tidy-site", pattern: "0 4 * * *", every: null, next: NOW + 12 * HOUR, overdueMs: null, project: "ops" }] : [],
    schedulersReadInPart: false,
    subscriptionAuth: { state: "ready", partial: false, connections: [] },
  };
  change?.(snapshot);
  return snapshot;
}

/** Issue #1264: two servers mini1 signs in to, one signed in and one nobody is, for the WorkMcpSignInCalm card's row of an automation. */
const MCP_SIGN_INS = (s) => {
  const at = (name, where) => ({ name, transport: "http", where, exposure: "codemode", enabled: true, refs: [], signIn: { host: "mini1", scopes: null } });
  const held = (server, state) => ({ server, ownerHost: "mini1", state, where: `mcp.${server}.com`, issuer: null, signedInAt: null, lastRefreshAt: null, expiresAt: null, lifetimeMs: null, renewable: null, revocable: null });
  s.overlayMcp = { ...(s.overlayMcp ?? {}), state: "ready", servers: [at("notion", "mcp.notion.com"), at("hubspot", "mcp.hubspot.com")] };
  s.hostBudgets = s.hostBudgets.map((h) => (h.name === "mini1" ? { ...h, mcpSignIns: [held("notion", "connected"), held("hubspot", "disconnected")] } : h));
};

/** What the gate's journal holds of Fix frontend issues' runs, and the stop every worker reads. */
const JOURNAL = Object.freeze({
  decisions: [
    { v: 1, runId: "gh-529", outcome: "waiting", pullRequest: 529, facts: { checks: "pending", branch: "ready" }, at: ago(10 * MIN) },
    { v: 1, runId: "gh-523", outcome: "would-merge", pullRequest: 523, facts: { checks: "passed", branch: "ready" }, at: ago(52 * MIN) },
    { v: 1, runId: "gh-517", outcome: "left", reason: "file-off-paths", pullRequest: 517, facts: { branch: "ready" }, at: ago(3 * HOUR) },
    { v: 1, runId: "gh-510", outcome: "would-merge", pullRequest: 510, facts: { branch: "ready" }, agreement: { person: "merged", at: ago(5 * HOUR) }, at: ago(6 * HOUR) },
    { v: 1, runId: "gh-505", outcome: "left", reason: "floor", pullRequest: 505, facts: { branch: "ready" }, agreement: { person: "closed", at: ago(20 * HOUR) }, at: ago(22 * HOUR) },
  ],
  counts: { wouldMerge: 10, merged: 0, left: 14, waiting: 1, agreed: 8, disagreed: 1, pending: 15 },
  total: 25,
});
/** Issue #1315: the WorkMerging card's story. Low merges, normal is one decision short, and a person's class is never reviewed. */
export const CLASSED = Object.freeze({ ...GRANT, paths: ["docs/**", "src/**"], classes: { low: ["docs/**", "**/*.md"], person: ["src/billing/**", "src/auth/**"] }, mode: { low: "merge", normal: "shadow" } });
const CLASSED_JOURNAL = Object.freeze({
  decisions: [
    { v: 1, runId: "gh-523", outcome: "would-merge", pullRequest: 523, facts: { checks: "passed", branch: "ready", files: { class: "normal" } }, at: ago(52 * MIN) },
    { v: 1, runId: "gh-519", outcome: "merged", pullRequest: 519, facts: { checks: "passed", branch: "ready", files: { class: "low" } }, at: ago(3 * HOUR) },
    { v: 1, runId: "gh-517", outcome: "left", reason: "class-person", pullRequest: 517, facts: { branch: "ready", files: { class: "person" } }, at: ago(5 * HOUR) },
    { v: 1, runId: "gh-515", outcome: "left", reason: "review-person", pullRequest: 515, facts: { branch: "ready", review: "person", files: { class: "normal" } }, at: ago(8 * HOUR) },
    { v: 1, runId: "gh-510", outcome: "would-merge", pullRequest: 510, facts: { branch: "ready", files: { class: "normal" } }, agreement: { person: "merged", at: ago(20 * HOUR) }, at: ago(26 * HOUR) },
    { v: 1, runId: "gh-508", outcome: "would-merge", pullRequest: 508, facts: { branch: "ready", files: { class: "normal" } }, agreement: { person: "closed", at: ago(30 * HOUR) }, at: ago(40 * HOUR) },
  ],
  counts: { wouldMerge: 10, merged: 12, left: 9, waiting: 0, agreed: 18, disagreed: 1, pending: 4 },
  total: 32,
});
const RECORD = Object.freeze({ before: false, classes: { low: { compared: 10, same: 10, marks: Array(10).fill(true), met: true, wrong: [], counted: ["gh-519"] }, normal: { compared: 9, same: 8, marks: [true, false, true, true, true, true, true, true, true], met: false, wrong: [], counted: ["gh-510", "gh-508"] } } });
const gate = ({ stopped = false, branch = "ready", classed = false, journal = classed ? CLASSED_JOURNAL : JOURNAL, record = classed ? RECORD : { before: false, classes: { low: { compared: 0, same: 0, marks: [], met: false, wrong: [], counted: [] }, normal: { compared: 10, same: 9, marks: [true, false, true, true, true, true, true, true, true, true], met: true, wrong: [], counted: ["gh-510"] } } } } = {}) => ({
  recordsOf: async () => record,
  notesOf: async () => (classed ? { "gh-515": "It changes the public CSV header, which other teams read." } : {}),
  journal: async () => (branch === "ready" ? journal : { ...journal, decisions: journal.decisions.map((d) => ({ ...d, facts: { ...d.facts, branch } })) }),
  stopOf: async () => (stopped ? { row: { by: "ops", at: Date.UTC(2026, 9, 8, 14, 20) } } : { row: null }),
});

/** The reader serve wires for What applies (`cli.mjs` `applies`), over the file and the deployment's settings. */
const readerOf = (path, { unread = false } = {}) => makeAppliesReader({
  triggersPath: path, now: () => NOW,
  readEnv: () => ({ env: { PI_DAILY_CAP: "200", PI_MAX_COST_USD: "8.00", PI_DAILY_COST_USD: "25.00", PI_WEEKLY_COST_USD: "120.00", PI_PROVIDER: "openrouter", PI_MODEL: "qwen/qwen3-coder" }, unread: [], hazardLine: null }),
  readNow: async (needs) => (unread ? null : { canary: false, cooldowns: new Map(needs.refs.map((ref) => [ref, null])), locks: new Map(), windows: [] }),
});

const SESSIONS = Object.freeze({ operator: Object.freeze({ name: "ops", role: "operator" }), viewer: Object.freeze({ name: "watcher", role: "viewer" }), agent: Object.freeze({ name: "agent-1", role: "agent" }) });

/**
 * One tab of the automation at `index` (its Overview by default) for `role`, over a variant of the story. Each panel it streams is
 * checked to be the page's own. `file` names the triggers file's variant, `state` the snapshot's, `merging` the gate's.
 */
/**
 * Issue #1310: what its chain counted over 30 days, as `chainTotals` answers it: the card's numbers for Fix frontend issues, with a
 * merge grant's review counted where it has one.
 */
export const CHAIN = Object.freeze({ checks: { prs: 38, passedFirst: 36 }, review: { reviewed: 35, toPerson: 0, paidMicros: 2_400_000 }, repair: { sent: 3, green: 2, toPerson: 1, paidMicros: 800_000 }, land: { merged: 33 } });
/** Issue #1310: the same over an automation with a review of its own (`run.review`): what it rejected, and the same findings twice to a person. */
export const CHAIN_REVIEW = Object.freeze({ ...CHAIN, review: { reviewed: 35, rejected: 4, toPerson: 1, paidMicros: 2_400_000 } });
export const CHAIN_EMPTY = Object.freeze({ checks: { prs: 0, passedFirst: 0 }, review: { reviewed: 0, toPerson: 0, paidMicros: 0 }, repair: { sent: 0, green: 0, toPerson: 0, paidMicros: 0 }, land: { merged: 0 } });

/** What the follow-ups card counts of Fix frontend issues over 30 days (`followUpTotals`). */
const FOLLOW_UP_TOTALS = Object.freeze({ sent: 3, green: 2, would: { checks: 0, conflict: 0 }, wouldWeek: { checks: 0, conflict: 0 }, stopped: { "follow-up-repeat": 1 }, partial: false });

/**
 * Issue #1310: the chain's totals as the story's own records give them: Fix frontend issues' three runs on web, of which two opened
 * a pull request, one passed its checks first time, both were reviewed and one merged; the follow-ups as its card counts them.
 */
export const CHAIN_STORY = Object.freeze({ checks: { prs: 2, passedFirst: 1 }, review: { reviewed: 2, toPerson: 0, paidMicros: 600_000 }, repair: { sent: 1, green: 1, toPerson: 0, paidMicros: 300_000 }, land: { merged: 1 } });

/** Issue #1310: the plans of web, the project whose goals Fix frontend issues works on, as its chain's Plan counts them. */
export const CHAIN_PLANS = Object.freeze({ project: "web", plans: [{ id: "0f1e2d3c4b5a6978", state: "open", tasks: [{ n: 1, state: "made" }, { n: 2, state: "made" }, { n: 3, state: "made" }] }] });

/** What Spend's read answers of 30 days: what the runs of row 1 paid and carried on plans. */
const spentOn = (over = {}) => ({ paid: { trigger: [{ key: "rule:1", index: 1, type: "label", label: "Fix frontend issues", runs: 41, paidMicros: 24_800_000, paidFloor: false, paidEstimated: false, paidUnpriced: 0, planRuns: 9, planListMicros: 9_400_000, planListUnknown: 0, ...over }] }, records: { fromMs: NOW - 60 * 24 * HOUR, partial: false, others: true, short: false } });
const SPENT = Object.freeze(spentOn());

export async function drawAutomation({ page = "trigger", index = 1, role = "operator", readOnly = false, live = false, query = "", file = {}, state = {}, merging = {}, fire = null, zone = null, hostLoads = null, logins = null, models = null, editorSays = {}, skew = null, asks = null, network = {}, chain = CHAIN, chainPlans = null, followUps = FOLLOW_UP_TOTALS, newer = false, outcomes = outcomesOver(outcomeWorld({ now: NOW })), spent = SPENT, unchanged = [], beside = {} } = {}) {
  const path = newer ? newerDeployment() : await deployment(JSON.stringify(file), file);
  const parsed = parsePageQuery(page, new URLSearchParams(`index=${index}${query === "" ? "" : `&${query}`}`));
  assert.ok(parsed.query, parsed.refusal);
  const snapshot = await snapshotOf(path, state);
  // Issue #1605: the logins of loginsFixture, with a change of them: the Edit tab's choice of one and its included credit.
  const held = logins === null ? null : loginsFixture(NOW, typeof logins === "function" ? logins : undefined);
  if (held !== null) snapshot.subscriptionAuth = held.status;
  if (held !== null && file.projects) snapshot.projects = { projects: file.projects };
  const deps = {
    ...(held === null ? {} : { loginText: async () => held.text }),
    // Issue #1416: the lists as this file holds them, and what the proxies refused.
    fleet: { ...tasksFleet(snapshot), ...networkReads({ entries: JSON.parse(readFileSync(path, "utf8")).triggers ?? null, ...network }), ...(skew === null ? {} : { triggerSkew: async (_index, _waiting, { byEntry = false } = {}) => (byEntry ? skew : { rows: [], queued: [], incomplete: true }) }), followUpTotals: async () => followUps, chainTotals: async () => chain, outcome: { unchanged: async (ids) => new Set(ids.filter((id) => unchanged.includes(id))) } },
    // Issue #1308: what its runs delivered, and what all of them cost, as Spend's read answers it.
    outcomes,
    // Issue #1683: the pools and roles the file holds, as the real reader answers them.
    ...(models === null ? {} : { modelsView: async () => (typeof models === "function" ? models(JSON.parse(readFileSync(path, "utf8"))) : models) }),
    insights: async () => { if (spent instanceof Error) throw spent; return spent; },
    now: () => NOW,
    chainPlans: async () => chainPlans,
    deployment: { folder: "pi-dispatch" },
    // The deployment's settings beside the file (none written: the overlay is empty) and its job cap, which caps a follow-up too.
    paths: { triggersPath: path, settingsFile: join(dirname(path), "settings.json"), ...(file.projects ? { projectsFile: join(dirname(path), "projects.json") } : {}) },
    env: { PI_MAX_COST_USD: "8.00" },
    mergeGate: gate(merging),
    applies: readerOf(path, state),
    scheduleZones: async () => (zone === null ? {} : { "tidy-site": zone }),
    ...(hostLoads === null ? {} : { hostLoads: async () => hostLoads }),
    triggerFireCheck: async () => fire ?? { refusal: "Fire now could not be checked here." },
    // Issue #1359 (row 11): the requests of work on other machines this console sent, as the host request client keeps them.
    ...(asks === null ? {} : { elsewhereAsks: async () => asks }),
    // A page with logins says what each job may call, so its deployment's own model is there, as the real reader always gives one it read.
    triggerEditor: () => (logins === null ? EDITOR : { ...EDITOR, defaults: { ...EDITOR.defaults, provider: "anthropic", model: "claude-sonnet-5-5" }, ...editorSays }),
    ...beside,
  };
  const data = await loadPageData(page, parsed.query, deps, live ? { live: true, readOnly } : { role, readOnly });
  // An agent's load is already its copy (`agentReadProjection`), as the console hands it.
  const ctx = { query: parsed.query, session: SESSIONS[role], data, readOnly, theme: null, flash: null, maxStreams: 4 };
  const drawn = await renderPage(page, ctx);
  assert.equal(drawn.status, 200);
  for (const { id, html } of await pagePanels(page, ctx)) assert.ok(String(drawn.html).includes(`id="${id}" data-panel>${html}</`), `${page}: panel ${id}`);
  return String(drawn.html);
}

/** The editor's read the goldens draw: the deployment's defaults and limits, its blessed venues, its forges and its skills. */
export const EDITOR = Object.freeze({ defaults: { backend: "local", maxTurns: 30, mayMerge: false, privateEndpoints: "none", packages: true, models: "unrestricted", maxCostUsd: "8.00" }, limits: { idleMinutes: 15, stallMinutes: null, maxMinutes: null, capUsd: "8.00", dayJobs: 200, dayTokens: 40_000_000, dayUsd: "25.00" }, backends: [{ name: "local", serves: { liveTranscript: "yes", steering: "yes", recovery: "yes", sandboxShell: "yes" } }, { name: "podman", serves: { liveTranscript: "yes", steering: "yes", recovery: "yes", sandboxShell: "yes" } }], forges: ["github", "forgejo"], flows: [{ name: "frontend-fix", tier: "repository" }, { name: "fix", tier: "overlay" }] });

/**
 * New automation (issue #1359 row 5, the WorkAutomationEdit card) at `query`, over the story's file: with the Assistant set up (`chat`)
 * its sentence, without it the line in its place.
 */
export async function drawNew({ query = "", role = "operator", readOnly = false, chat = true, editor = EDITOR, conversation = null, file = {}, state = {} } = {}) {
  const path = await deployment(JSON.stringify(file), file);
  const parsed = parsePageQuery("trigger-add", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const base = await snapshotOf(path, state);
  const snapshot = chat ? { ...base, residents: { state: "read", rows: [{ name: "fleet-chat", entry: { console: true, worker: "build3", venue: "local" }, status: { state: "running", at: new Date(NOW).toISOString(), host: "build3", heartbeatAgeMs: 1000 } }] } } : base;
  const deps = { fleet: tasksFleet(snapshot), now: () => NOW, deployment: { folder: "pi-dispatch" }, paths: { triggersPath: path, settingsFile: join(dirname(path), "settings.json") }, env: { PI_MAX_COST_USD: "8.00" }, triggerEditor: () => editor, ...(conversation === null ? {} : { fleetChat: { conversation: async () => conversation } }) };
  const data = await loadPageData("trigger-add", parsed.query, deps, { role, readOnly, person: SESSIONS[role]?.name });
  const ctx = { query: parsed.query, session: SESSIONS[role], data, readOnly, theme: null, flash: null, maxStreams: 4 };
  const drawn = await renderPage("trigger-add", ctx);
  assert.equal(drawn.status, 200);
  return String(drawn.html);
}

/** Issues #1316, #1317, #1328: an automation that is told what its project knows, may propose, and repairs web's health targets. */
export const KNOWS_RUN = Object.freeze({ knowledge: true, proposeNotes: true, proposeViews: true, healthRepair: { project: "web" } });
/** Issue #1847: two models for side work, and the one its jobs may go without. */
export const HELPERS_RUN = Object.freeze({ models: ["openai/gpt-5.5", "openrouter/z-ai/glm-5"], auxiliaryModels: ["openai/gpt-5.5", "openrouter/z-ai/glm-5"], optionalModels: ["openai/gpt-5.5"], maxCostUsd: "5.00" });
/** Issue #1321: what each machine of the story holds: both are arm64, and mini2 alone has a label of its own. */
export const LABELS_HELD = Object.freeze({ mini1: ["arch:arm64"], mini2: ["arch:arm64", "gpu"] });
/** Issue #1724: what the console kept of row `index` of the story's file: who made it (`made`), or its last change with how long ago (`changed`), as the store of `automation-changed.mjs` reads it. */
export function keptOf(index, { made = null, changed = null, file = {} } = {}) {
  const mark = () => automationMark(JSON.parse(readFileSync(deployment(JSON.stringify(file), file), "utf8")).triggers[index]);
  return { automationChanged: { read: async () => ({ made: new Map(made === null ? [] : [[mark(), made]]), changes: new Map(changed === null ? [] : [[mark(), changed]]) }) } };
}
const MADE = Object.freeze({ at: NOW - 3 * HOUR, by: "sam" });
const CHANGED = Object.freeze({ by: "sam", was: { maxCostUsd: "8.00" }, now: { maxCostUsd: "5.00" } });

/** The goldens, `panels/<state>.<role>`: the card's page, its tabs and each state its card draws. */
export const AUTOMATION_DRAW = Object.freeze({
  // Issue #1724: one just made, one after its first run, and one whose limit a person changed: its runs before beside those since.
  ...Object.fromEntries(["operator", "viewer"].flatMap((role) => [
    [`automation-made.${role}`, () => drawAutomation({ role, index: 3, state: { records: [] }, beside: keptOf(3, { made: MADE }) })],
    [`automation-first-run.${role}`, () => drawAutomation({ role, state: { records: AUTOMATION_RECORDS.filter((r) => r.jobId === "gh-516") }, beside: keptOf(1, { made: MADE }) })],
    [`automation-changed.${role}`, () => drawAutomation({ role, beside: keptOf(1, { changed: { ...CHANGED, at: NOW - 96 * HOUR } }) })],
  ])),
  "automation-made-schedule.operator": () => drawAutomation({ index: 0, state: { records: [] }, beside: keptOf(0, { made: MADE }) }),
  "automation.operator": () => drawAutomation(),
  "automation.viewer": () => drawAutomation({ role: "viewer" }),
  "automation-agent.viewer": () => drawAutomation({ role: "agent" }),
  "automation-read-only.operator": () => drawAutomation({ readOnly: true }),
  "automation-turned-off.operator": () => drawAutomation({ file: { off: true } }),
  "automation-held.operator": () => drawAutomation({ state: { quiet: true } }),
  // Issue #1710: one that never ran, one whose runs were not read, and the test of main with its own steps.
  "automation-no-runs.operator": () => drawAutomation({ index: 3, state: { records: [] } }),
  "automation-history-unread.operator": () => drawAutomation({ state: { history: false } }),
  "automation-refused.operator": () => drawAutomation({ state: { proxy: "fail" } }),
  "automation-unread.viewer": () => drawAutomation({ role: "viewer", state: { unread: true } }),
  "automation-unset.operator": () => drawAutomation({ index: 3 }),
  "automation-no-row.operator": () => drawAutomation({ index: 9 }),
  "automation-tasks.operator": () => drawAutomation({ page: "trigger-tasks" }),
  "automation-tasks.viewer": () => drawAutomation({ page: "trigger-tasks", role: "viewer" }),
  "automation-merging.operator": () => drawAutomation({ page: "trigger-merging" }),
  "automation-merging.viewer": () => drawAutomation({ page: "trigger-merging", role: "viewer" }),
  "automation-merging-agent.viewer": () => drawAutomation({ page: "trigger-merging", role: "agent" }),
  // Issue #1315, the WorkMerging card: the classes of the story for each role, and what can stand around a grant.
  ...Object.fromEntries([["automation-classes.operator", {}], ["automation-classes.viewer", { role: "viewer" }], ["automation-classes-agent.viewer", { role: "agent" }], ["automation-classes-read-only.operator", { readOnly: true }]].map(([name, over]) => [name, () => drawAutomation({ page: "trigger-merging", file: { grant: CLASSED, floor: ["infra/**", "migrations/**"] }, merging: { classed: true }, ...over })])),
  "automation-classes-wrong.operator": () => drawAutomation({ page: "trigger-merging", file: { grant: CLASSED }, merging: { classed: true, record: { before: false, classes: { low: { compared: 10, same: 9, marks: [true, false, true, true, true, true, true, true, true, true], met: true, wrong: ["gh-519"], counted: ["gh-519"] }, normal: RECORD.classes.normal } } } }),
  "automation-classes-unread.operator": () => drawAutomation({ page: "trigger-merging", file: { grant: CLASSED }, merging: { classed: true, record: { unread: true } } }),
  "automation-grant-before.operator": () => drawAutomation({ page: "trigger-merging", file: { grant: { ...GRANT, mode: "merge" } }, merging: { record: { before: true, classes: { low: { compared: 0, same: 0, marks: [], met: false, wrong: [], counted: [] }, normal: { compared: 3, same: 3, marks: Array(3).fill(true), met: false, wrong: [], counted: [] } } } } }),
  "automation-grant-azure.operator": () => drawAutomation({ page: "trigger-merging", index: 4, file: { onRepository: "azure" }, merging: { classed: true } }),
  "automation-grant-kept.operator": () => drawAutomation({ page: "trigger-merging", file: { grant: CLASSED, projects: [{ id: "web", members: ["github:acme/web"], optOut: ["merge-shadow"] }] }, merging: { classed: true } }),
  "automation-merging-stopped.operator": () => drawAutomation({ page: "trigger-merging", merging: { stopped: true, branch: "code-owners" } }),
  "automation-no-grant.operator": () => drawAutomation({ page: "trigger-merging", file: { grant: null } }),
  "automation-edit.operator": () => drawAutomation({ page: "trigger-edit" }),
  // Issue #1416: the hosts of this automation alone, with one, without one, and where the file with the lists was not read.
  "automation-edit-reach.operator": () => drawAutomation({ page: "trigger-edit", file: { run: { egress: { allow: ["storybook.js.org", ".chromatic.com"] } } } }),
  "automation-edit-reach-read-only.operator": () => drawAutomation({ page: "trigger-edit", readOnly: true, file: { run: { egress: { allow: ["storybook.js.org"] } } } }),
  "automation-edit-reach-unread.operator": () => drawAutomation({ page: "trigger-edit", network: { entries: null } }),
  "automation-edit-login.operator": () => drawAutomation({ page: "trigger-edit", logins: true, file: { run: { maxCostUsd: "2.00", logins: { anthropic: "claude-own" }, planCredit: true } } }),
  // Issue #1778: held to its one login, to a group, and to a login that its project does not allow.
  "automation-edit-login-only.operator": () => drawAutomation({ page: "trigger-edit", logins: true, file: { groups: GROUPS, run: { maxCostUsd: "2.00", logins: { anthropic: "claude-own" }, onlyLogins: { anthropic: true } } } }),
  "automation-edit-login-only.viewer": () => drawAutomation({ page: "trigger-edit", role: "viewer", logins: true, file: { groups: GROUPS, run: { maxCostUsd: "2.00", logins: { anthropic: "claude-own" }, onlyLogins: { anthropic: true } } } }),
  "automation-edit-login-group.operator": () => drawAutomation({ page: "trigger-edit", logins: true, file: { groups: GROUPS, run: { maxCostUsd: "2.00", onlyLogins: { anthropic: "batch" } } } }),
  "automation-edit-login-left-out.operator": () => drawAutomation({ page: "trigger-edit", index: 4, logins: true, file: { groups: GROUPS, more: [{ name: "Nightly tidy", on: { type: "cron", id: "nightly-web", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy", task: "Tidy up.", logins: { anthropic: "claude-own" } } }], projects: [{ id: "web", members: ["github:acme/web"], logins: { anthropic: "claude-team" }, onlyLogins: { anthropic: true } }] } }),
  "automation-edit-login-default.operator": () => drawAutomation({ page: "trigger-edit", logins: true, file: { run: { maxCostUsd: "2.00" } } }),
  "automation-edit-login-gone.operator": () => drawAutomation({ page: "trigger-edit", logins: true, file: { run: { maxCostUsd: "none", logins: { anthropic: "claude-gone" } } } }),
  "automation-edit-login-every.operator": () => drawAutomation({ page: "trigger-edit", logins: (s) => { for (const row of s.connections) if (row.credit) row.credit.usedBy = "every"; }, file: { run: { maxCostUsd: "2.00" } } }),
  // The two Claude logins it can go on with: one credit is open to every automation and one is not, with the switch off.
  "automation-edit-login-mix.operator": () => drawAutomation({ page: "trigger-edit", logins: (s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; s.hosts.mini1.next = { anthropic: ["claude-own", "claude-team"] }; }, file: { run: { maxCostUsd: "2.00" } } }),
  // It may call models of two providers, so no login's credit pays for its jobs.
  "automation-edit-login-two.operator": () => drawAutomation({ page: "trigger-edit", logins: true, file: { run: { maxCostUsd: "2.00", models: ["anthropic/claude-sonnet-5", "openai/gpt-5"] } } }),
  "automation-edit-login-away.operator": () => drawAutomation({ page: "trigger-edit", logins: (s, { row }) => { s.partial = true; s.state = "partial"; Object.assign(row("claude-own"), { state: "other-host", quota: undefined, credit: undefined, name: undefined, plan: undefined }); delete s.hosts.mini2; }, file: { run: { maxCostUsd: "2.00", logins: { anthropic: "claude-own" }, planCredit: true } } }),
  // The .env could not be read, so nobody knows which models a job of it runs on: that is said, never the default's credit alone.
  "automation-edit-login-models-unread.operator": () => drawAutomation({ page: "trigger-edit", logins: true, editorSays: { forgeProblem: "The deployment metadata could not be read completely; configured webhook endpoints may be missing." }, file: { run: { maxCostUsd: "2.00" } } }),
  "automation-edit-credit-no-limit.operator": () => drawAutomation({ page: "trigger-edit", logins: true, file: { run: { maxCostUsd: "none" } } }),
  "automation-edit-login-one.operator": () => drawAutomation({ page: "trigger-edit", logins: (s) => { s.connections = s.connections.filter((row) => row.id !== "claude-own").map((row) => ({ ...row, credit: null })); }, file: { run: { maxCostUsd: "2.00" } } }),
  "automation-edit-login.viewer": () => drawAutomation({ page: "trigger-edit", role: "viewer", logins: true, file: { run: { maxCostUsd: "2.00", logins: { anthropic: "claude-own" }, planCredit: true } } }),
  "automation-edit-login-agent.viewer": () => drawAutomation({ page: "trigger-edit", role: "agent", logins: true, file: { run: { maxCostUsd: "2.00", logins: { anthropic: "claude-own" }, planCredit: true } } }),
  "automation-edit-labels.operator": () => drawAutomation({ page: "trigger-edit", file: { run: { requires: ["gpu"] } }, state: { labels: LABELS_HELD } }),
  // Issue #1610: its jobs' own size, on the line and in the two boxes.
  "automation-edit-size.operator": async () => openedLine(String(await drawAutomation({ page: "trigger-edit", file: { run: { memory: "6g", cpus: 1.5 } } })), "size"),
  "automation-labels-nobody.operator": () => drawAutomation({ file: { run: { requires: ["arch:amd64"] } }, state: { labels: LABELS_HELD } }),
  "automation-labels-part.operator": () => drawAutomation({ file: { run: { requires: ["arch:amd64"] } }, state: { labels: LABELS_HELD, part: true } }),
  "automation-new-labels.operator": () => drawNew({ state: { labels: LABELS_HELD } }),
  // Issue #1310: an automation with no grant and a review of its own: Review after it on the Edit tab switches it, with its skill and what one
  // may cost; its Overview's chain counts what it reviewed and rejected, and the same findings twice that came to a person.
  "automation-edit-review.operator": () => drawAutomation({ page: "trigger-edit", file: { grant: null, run: { review: { flow: "review", maxCostUsd: "0.30" } } } }),
  "automation-edit-no-review.operator": () => drawAutomation({ page: "trigger-edit", file: { grant: null } }),
  "automation-review.operator": () => drawAutomation({ file: { grant: null, run: { review: { flow: "review", maxCostUsd: "0.30" } } }, chain: CHAIN_REVIEW }),
  // Issue #1567: one that waits for an answer, with a lock it gives back meanwhile.
  "automation-edit-waits.operator": () => drawAutomation({ page: "trigger-edit", file: { grant: null, run: { awaitInput: true, pauseHours: 4, locks: ["staging-stack", { name: "billing-turns", whilePaused: "give-back" }] } } }),
  // Issues #1316, #1317, #1328: what its jobs are told, may propose and repair; each on, for each reader.
  // Issue #1847: side work on two models, one of which its jobs may go without.
  "automation-edit-helpers.operator": () => drawAutomation({ page: "trigger-edit", file: { grant: null, run: HELPERS_RUN } }),
  "automation-edit-knows.operator": () => drawAutomation({ page: "trigger-edit", file: { grant: null, run: KNOWS_RUN } }),
  "automation-edit-knows.viewer": () => drawAutomation({ page: "trigger-edit", role: "viewer", file: { grant: null, run: KNOWS_RUN } }),
  "automation-edit-knows-agent.viewer": () => drawAutomation({ page: "trigger-edit", role: "agent", file: { grant: null, run: KNOWS_RUN } }),
  "automation-edit.viewer": () => drawAutomation({ page: "trigger-edit", role: "viewer" }),
  // Issue #1359 row 5, the WorkAutomationEdit card: the Edit tab of a pool with servers, a schedule's, one with No limit, an agent
  // token's and a read-only console's; New automation for each kind, with and without an Assistant, and from a recipe.
  "automation-edit-pool.operator": () => drawAutomation({ page: "trigger-edit", file: { run: HISTORY_RUN }, hostLoads: historyHostLoads() }),
  "automation-edit-schedule.operator": () => drawAutomation({ page: "trigger-edit", index: 0 }),
  // Follow-ups off: with its own cap lifted the loader asks a follow-up for one of its own, or none to start.
  "automation-edit-no-limit.operator": () => drawAutomation({ page: "trigger-edit", file: { run: { maxTurns: "none", maxCostUsd: "none", followUp: { mode: "off" } } } }),
  "automation-edit-agent.viewer": () => drawAutomation({ page: "trigger-edit", role: "agent" }),
  "automation-edit-read-only.operator": () => drawAutomation({ page: "trigger-edit", readOnly: true }),
  "automation-edit-mcp-sign-in.operator": () => drawAutomation({ page: "trigger-edit", file: { run: { mcp: ["notion"] } }, state: { change: MCP_SIGN_INS }, hostLoads: mcpSignInHostLoads() }),
  "automation-edit-mcp-sign-in-needed.operator": () => drawAutomation({ page: "trigger-edit", file: { run: { mcp: ["notion", "hubspot"] } }, state: { change: MCP_SIGN_INS }, hostLoads: mcpSignInHostLoads() }),
  "automation-edit-because.operator": () => drawAutomation({ page: "trigger-edit", query: "becauseRun=gh-7b21" }),
  "automation-edit-broken.operator": () => drawAutomation({ page: "trigger-edit", newer: true }),
  "automation-new-draft.operator": () => drawNew({ query: `draft=${encodeURIComponent(JSON.stringify(DRAFT))}&from=${encodeURIComponent("c7f3a9e2:call_1")}`, conversation: { id: "c7f3a9e2", messages: [{ id: "m1", role: "assistant", parts: [{ type: "tool-dispatch_trigger_add", toolCallId: "call_1", state: "output-available", output: { kind: "proposal", action: "trigger-add", body: { trigger: DRAFT } } }] }] } }),
  "automation-new-link.operator": () => drawNew({ query: `draft=${encodeURIComponent(JSON.stringify(DRAFT))}` }),
  "automation-new.operator": () => drawNew(),
  "automation-new-no-assistant.operator": () => drawNew({ chat: false }),
  "automation-new-schedule.operator": () => drawNew({ query: "starts=schedule" }),
  "automation-new-always.operator": () => drawNew({ query: "starts=always" }),
  "automation-new-phrase.operator": () => drawNew({ query: "starts=phrase" }),
  "automation-new-json.operator": () => drawNew({ query: "starts=json" }),
  "automation-new-recipe.operator": () => drawNew({ query: "recipe=comment-answer" }),
  "automation-new-read-only.operator": () => drawNew({ readOnly: true }),
  // Issue #1359 row 6: a watch and a learning automation as forms: new, a source and each learning automation changed, a draft of
  // the Assistant's, and a watch rule's Edit tab as an operator, a viewer and a read-only console read it.
  "automation-new-watch.operator": () => drawNew({ query: "starts=watch", file: WATCH_FILE }),
  "automation-new-watch-source.operator": () => drawNew({ query: "starts=watch&source=prod-alerts", file: WATCH_FILE }),
  "automation-new-watch-draft.operator": () => drawNew({ query: `draft=${encodeURIComponent(JSON.stringify(WATCH_DRAFT))}&from=${encodeURIComponent("c7f3a9e2:call_2")}`, file: WATCH_FILE, conversation: { id: "c7f3a9e2", messages: [{ id: "m2", role: "assistant", parts: [{ type: "tool-dispatch_trigger_add", toolCallId: "call_2", state: "output-available", output: { kind: "proposal", action: "trigger-add", body: { trigger: WATCH_DRAFT } } }] }] } }),
  "automation-new-learning.operator": () => drawNew({ query: "starts=learning", file: WATCH_FILE }),
  "automation-new-learning-shadow.operator": () => drawNew({ query: "starts=learning&dispatcher=infra-dispatch", file: WATCH_FILE }),
  "automation-new-learning-steps.operator": () => drawNew({ query: "starts=learning&dispatcher=release-watch", file: WATCH_FILE }),
  "automation-edit-watch.operator": () => drawAutomation({ page: "trigger-edit", index: WATCH_ROW, file: WATCH_FILE }),
  "automation-edit-watch.viewer": () => drawAutomation({ page: "trigger-edit", index: WATCH_ROW, file: WATCH_FILE, role: "viewer" }),
  "automation-edit-watch-read-only.operator": () => drawAutomation({ page: "trigger-edit", index: WATCH_ROW, file: WATCH_FILE, readOnly: true }),
  "automation-schedule-unserved.operator": () => drawAutomation({ index: 0 }),
  "automation-schedule-held.operator": () => drawAutomation({ index: 0, state: { apart: true, zones: true, installed: true } }),
  // Issue #1310: its chain with no run in 30 days, and with its counts not read.
  "automation-chain-empty.operator": () => drawAutomation({ chain: CHAIN_EMPTY }),
  // Issue #1308: Delivered in part, where nothing of it was read, not followed yet, and with a run of its own nobody could price.
  "automation-delivered-part.operator": () => drawAutomation({ outcomes: outcomesOver(outcomeWorld({ now: NOW, extra: [missedRun(2.5, { triggerIndex: 1 }, NOW)] }), { followedHere: false }), spent: spentOn({ paidUnpriced: 2, runs: 43 }) }),
  "automation-delivered-unread.viewer": () => drawAutomation({ role: "viewer", outcomes: async () => { throw new Error("ECONNREFUSED"); }, spent: new Error("ECONNREFUSED") }),
  "automation-delivered-not-started.operator": () => drawAutomation({ outcomes: outcomesOver(outcomeWorld({ now: NOW }), { state: "not-started" }) }),
  "automation-delivered-agent.viewer": () => drawAutomation({ role: "agent" }),
  // Its project's plans counted on Plan.
  "automation-chain-plans.operator": () => drawAutomation({ chain: CHAIN_STORY, chainPlans: CHAIN_PLANS, followUps: { ...FOLLOW_UP_TOTALS, sent: 1, green: 1, stopped: {} } }),
  // A schedule on a repository: Checks says its pull requests are not counted, Review and Land stand blank.
  "automation-chain-schedule.operator": () => drawAutomation({ index: 4, file: { onRepository: true }, state: { records: [...AUTOMATION_RECORDS, record("repeat:deps-web:1759730400000", { target: "acme/web", flow: "deps", triggerIndex: null, triggerType: null, startedAt: new Date(ago(30 * HOUR)).toISOString(), endedAt: new Date(ago(29 * HOUR)).toISOString() })] } }),
  "automation-chain-unread.viewer": () => drawAutomation({ role: "viewer", chain: { unread: true } }),
  "automation-schedule-elsewhere.operator": () => drawAutomation({ index: 0, state: { installed: true }, fire: { refusal: "This cron trigger is served on another host. Fire it from that host's console. Nothing was queued.", why: "elsewhere" }, zone: { zone: "Europe/Amsterdam", hosts: ["mini2"] } }),
});


// ---- the History tab (issue #1359 row 4, the WorkAutomationHistory card) -----------------------------------------------------

/** What a run of Fix frontend issues loaded, as its record keeps it (`loaded`), on the machine it ran on. */
const loadedOn = (image, pi) => loadedField({ image, imagePi: pi, pi });
/** Its runs in the last day and before it, each with what it paid. */
const HISTORY_RECORDS = Object.freeze([
  record("gh-7b21", { reason: "awaiting-approval", approval: { requestId: "b".repeat(64), action: "budget-raise" }, startedAt: new Date(ago(33 * MIN)).toISOString(), endedAt: new Date(ago(12 * MIN)).toISOString(), tokens: { input: 610_000, output: 120_000, total: 730_000, calls: 31, cost: 4.71 } }),
  record("gh-4d71", { target: "acme/web#521", startedAt: new Date(ago(41 * MIN)).toISOString(), endedAt: new Date(ago(20 * MIN)).toISOString(), tokens: { input: 82_000, output: 14_000, total: 96_000, calls: 12, cost: 0.49 }, loaded: loadedOn("pi-job:5.6.0", "1.8.0") }),
  record("gh-4c2e", { target: "acme/web#516", startedAt: new Date(ago(HOUR)).toISOString(), endedAt: new Date(ago(40 * MIN)).toISOString(), tokens: { input: 40_000, output: 9_000, total: 49_000, calls: 8, cost: 0.31 } }),
  record("gh-5a77", { target: "acme/web#512", startedAt: new Date(ago(7 * HOUR)).toISOString(), endedAt: new Date(ago(6 * HOUR)).toISOString(), tokens: { input: 50_000, output: 8_000, total: 58_000, calls: 9, cost: 0.36 } }),
  record("gh-2b6e", { target: "acme/web#499", startedAt: new Date(ago(20 * HOUR)).toISOString(), endedAt: new Date(ago(19 * HOUR)).toISOString(), outcome: "failed", reason: "idle", tokens: { input: 30_000, output: 4_000, total: 34_000, calls: 5, cost: 0.12 } }),
  record("repeat:tidy-site:1759896000000", { kind: "local", target: null, project: "ops", flow: "tidy", triggerIndex: null, triggerType: null, host: "mini1", startedAt: new Date(ago(36 * HOUR)).toISOString(), endedAt: new Date(ago(35 * HOUR)).toISOString() }),
]);

/** What each machine's last doctor run published: mini2 on an older job image, git-guard in mini1's overlay alone, sentry on both or not on mini2. */
export function historyHostLoads({ sentryOnMini2 = true } = {}) {
  const sentry = { name: "sentry", transport: "http", where: "mcp.sentry.dev", exposure: "codemode", enabled: true, keys: ["SENTRY_TOKEN"] };
  const flows = [{ trigger: 1, flow: "frontend-fix", tier: "unknown", package: null, repo: "unknown" }];
  const row = (name, at, over) => ({ name, state: "current", ageMs: at, at: ago(at), every: 24, by: { uid: 1000, worker: true }, triggersVersion: "23", overlayExtensionsAllowed: true, extensions: [], skills: [], mcp: [sentry], packages: [{ name: "pi-lint", version: "1.4.2" }], flows, ...over });
  return { more: 0, hosts: [row("mini1", 4 * MIN, { image: "pi-job:5.7.3", piVersion: "1.9.0", extensions: [{ name: "git-guard", kind: "dir" }] }), row("mini2", 6 * MIN, { image: "pi-job:5.6.0", piVersion: "1.8.0", ...(sentryOnMini2 ? {} : { mcp: [] }) })] };
}

/** What each machine reported of the two servers it signs in to (issue #1264): the same rows, with no variable to hand over. */
const mcpSignInHostLoads = () => {
  const loads = historyHostLoads();
  const mcp = ["notion", "hubspot"].map((name) => ({ name, transport: "http", where: `mcp.${name}.com`, exposure: "codemode", enabled: true, keys: [] }));
  return { ...loads, hosts: loads.hosts.map((row) => ({ ...row, mcp })) };
};

/** The skew read of Fix frontend issues' jobs in line: web#433 behind web#415, and `refused` the words a change would refuse them with now. */
const historySkew = (refused = []) => ({ rows: refused, queued: [{ jobId: "gh-d4f0", queue: "pi-jobs", state: "delayed", bucket: "run", why: "chained", queuedAt: ago(HOUR) }, ...refused.filter((r) => r.jobId !== "gh-d4f0").map((r) => ({ jobId: r.jobId, queue: "pi-jobs", state: "waiting", bucket: "slot", queuedAt: ago(30 * MIN) }))], incomplete: false });

/** The History tab of Fix frontend issues (or, `index` 0, of the schedule) over the story with its runs, its machines and its line. */
export const HISTORY_RUN = Object.freeze({ mcp: ["sentry"], maxSubscriptionUsd: "20.00", modelSelection: { strategy: "random", candidates: ["anthropic/claude-sonnet-5-5", "openai/gpt-5.5", "openrouter/qwen/qwen3-coder"], weights: { "anthropic/claude-sonnet-5-5": 3, "openai/gpt-5.5": 2, "openrouter/qwen/qwen3-coder": 1 } } });
/** The snapshot the History tab is drawn from, its runs' records in it: the one its Delete's preview reads. */
export const historySnapshot = (path) => snapshotOf(path, { records: HISTORY_RECORDS });
export const drawHistory = ({ state = {}, file = {}, hostLoads = historyHostLoads(), skew = historySkew(), ...over } = {}) => drawAutomation({ page: "trigger-history", file: { run: HISTORY_RUN, ...file }, state: { records: HISTORY_RECORDS, ...state }, hostLoads, skew, ...over });

/** The goldens of the History tab, `panels/automation-history*.<role>`, each a state its card draws. */
export const HISTORY_DRAW = Object.freeze({
  "automation-history.operator": () => drawHistory(),
  "automation-history.viewer": () => drawHistory({ role: "viewer" }),
  "automation-history-agent.viewer": () => drawHistory({ role: "agent" }),
  "automation-history-read-only.operator": () => drawHistory({ readOnly: true }),
  "automation-history-refused.operator": () => drawHistory({ hostLoads: historyHostLoads({ sentryOnMini2: false }) }),
  "automation-history-skew.operator": () => drawHistory({ skew: historySkew([{ jobId: "gh-d4f0", queue: "pi-jobs", field: "mcp" }, { jobId: "gh-e1a2", queue: "pi-jobs", conditions: true }, { jobId: "gh-f3b4", queue: "pi-jobs", reason: "model-selection-policy-changed" }]) }),
  // Issue #1315: a line for each class of the grant, and one that is below its bar never said to merge.
  "automation-history-merging.operator": () => drawHistory({ file: { grant: CLASSED }, merging: { classed: true } }),
  "automation-merging-below.operator": () => drawAutomation({ page: "trigger-merging", file: { grant: { ...CLASSED, mode: "merge" } }, merging: { classed: true, record: { before: false, classes: { low: { compared: 3, same: 3, marks: Array(3).fill(true), met: false, wrong: [], counted: [] }, normal: { compared: 3, same: 3, marks: Array(3).fill(true), met: false, wrong: [], counted: [] } } } } }),
  "automation-history-never.operator": () => drawHistory({ index: 3, skew: { rows: [], queued: [], incomplete: false } }),
  "automation-history-unread.viewer": () => drawHistory({ role: "viewer", state: { history: false, records: [] } }),
  "automation-history-schedule.operator": () => drawHistory({ index: 0, state: { installed: true }, zone: { zone: "Europe/Amsterdam", hosts: ["mini1"] }, fire: { plan: { index: 0, schedulerId: "tidy-site", queue: "pi-jobs", reserve: { dollarsMicros: 1_000_000 } } } }),
  "automation-history-fire-refused.operator": () => drawHistory({ index: 0, state: { installed: true }, zone: { zone: "Europe/Amsterdam", hosts: ["mini1"] }, fire: { refusal: "Fire now holds no run this hour: the dispatch_run allowance of 6 starts an hour is used. Nothing was queued." } }),
  "automation-history-elsewhere.operator": () => drawHistory({ index: 0, state: { installed: true }, fire: { refusal: "This cron trigger is served on another host. Fire it from that host's console. Nothing was queued.", why: "elsewhere" }, zone: { zone: "Europe/Amsterdam", hosts: ["mini2"] } }),
  "automation-history-labels.operator": () => drawHistory({ file: { run: { ...HISTORY_RUN, requires: ["gpu"] } }, state: { labels: LABELS_HELD } }),
  "automation-history-labels-nobody.operator": () => drawHistory({ file: { run: { ...HISTORY_RUN, requires: ["arch:amd64"] } }, state: { labels: LABELS_HELD } }),
  "automation-history-labels-part.operator": () => drawHistory({ file: { run: { ...HISTORY_RUN, requires: ["arch:amd64"] } }, state: { labels: LABELS_HELD, part: true } }),
  "automation-history-one-shot.operator": () => drawHistory({ index: 4, file: { once: "spent" }, skew: { rows: [], queued: [], incomplete: false } }),
});

// ---- Work on other machines (issue #1359 row 11): each request's state on the page that asks it ---------------------------------

/** A request of work on other machines as the host request client keeps it (`elsewhere()`): sent 40 seconds ago, by ops. */
export const elsewhereAsk = (op, host, key, over = {}) => ({ host, op, key, id: "a1".repeat(16), at: NOW - 40_000, by: "ops", state: "sent", reason: "host-did-not-answer", plan: null, last: "pending", ...over });
/** Fire now on tidy-site, which mini2 serves: its queued job, as mini2's worker answers it. */
export const ELSEWHERE_FIRED = Object.freeze({ id: "tidy-site", flow: "tidy", queue: "pi-jobs@mini2", already: false, jobId: `manual:tidy-site:${Math.floor((NOW - 40_000) / MIN) * MIN}`, existing: false });
const elsewhereHistory = (over = {}) => drawHistory({ index: 0, state: { installed: true }, fire: { refusal: "This cron trigger is served on another host. Fire it from that host's console. Nothing was queued.", why: "elsewhere" }, zone: { zone: "Europe/Amsterdam", hosts: ["mini2"] }, ...over });
const fired = (over) => [elsewhereAsk("cron-fire", "mini2", "tidy-site", over)];
/** The goldens of Fire now on a schedule another machine serves, `panels/automation-history-elsewhere-*`, each state its card draws. */
export const ELSEWHERE_HISTORY_DRAW = Object.freeze({
  "automation-history-elsewhere-sent.operator": () => elsewhereHistory({ asks: fired() }),
  "automation-history-elsewhere-taken.operator": () => elsewhereHistory({ asks: fired({ state: "applied", reason: "ready", plan: ELSEWHERE_FIRED, last: null }) }),
  "automation-history-elsewhere-refused.operator": () => elsewhereHistory({ asks: fired({ state: "refused", reason: "folder-dirty", last: null }) }),
  "automation-history-elsewhere-no-answer.operator": () => elsewhereHistory({ asks: fired({ state: "no-answer", reason: "expired", at: NOW - 3 * MIN }) }),
  "automation-history-elsewhere-not-known.operator": () => elsewhereHistory({ asks: fired({ state: "unknown", reason: "answer-gone", at: NOW - 3 * MIN }) }),
  "automation-history-elsewhere.viewer": () => elsewhereHistory({ role: "viewer" }),
  "automation-history-elsewhere-read-only.operator": () => elsewhereHistory({ readOnly: true }),
});
const heldOverview = (over = {}) => drawAutomation({ index: 0, state: { apart: true, zones: true, installed: true }, ...over });
/** mini2's triggers file is a copy a console made, its own kept beside it: what its registry row says for Put back. */
export const ELSEWHERE_PUT_BACK = Object.freeze({ before: "a3".repeat(32), copy: "c4".repeat(32) });
const copied = (over) => [elsewhereAsk("triggers-copy", "build3", "build3", over)];
/** The goldens of Copy the triggers file, `panels/automation-schedule-held-*`, each state of the request on the Overview. */
export const ELSEWHERE_HELD_DRAW = Object.freeze({
  "automation-schedule-held-sent.operator": () => heldOverview({ asks: copied() }),
  "automation-schedule-held-done.operator": () => heldOverview({ asks: copied({ state: "applied", reason: "ready", plan: { file: null, tz: "Europe/Amsterdam", written: "c".repeat(64) }, last: null }) }),
  "automation-schedule-held-refused.operator": () => heldOverview({ asks: copied({ state: "refused", reason: "triggers-invalid", last: null }) }),
  "automation-schedule-held-no-answer.operator": () => heldOverview({ asks: copied({ state: "no-answer", reason: "expired", at: NOW - 3 * MIN }) }),
  "automation-schedule-held-not-sent.operator": () => heldOverview({ asks: copied({ state: "withdrawn", reason: "host-did-not-answer" }) }),
  "automation-schedule-held-not-known.operator": () => heldOverview({ asks: copied({ state: "unknown", reason: "answer-gone", at: NOW - 3 * MIN }) }),
  // The machines agree after a copy, and mini2's file is still that copy: Put back where a person looks later.
  "automation-schedule-put-back-offered.operator": () => drawAutomation({ index: 0, state: { putBack: true, installed: true } }),
  "automation-schedule-put-back-offered.viewer": () => drawAutomation({ index: 0, role: "viewer", state: { putBack: true, installed: true } }),
  // This console's own machine is the one whose file differs: no Copy, which would spread its file over the others'.
  "automation-schedule-held-minority.operator": () => drawAutomation({ index: 0, state: { apart: true, minority: true, installed: true } }),
  "automation-schedule-held.viewer": () => heldOverview({ role: "viewer" }),
  "automation-schedule-held-read-only.operator": () => heldOverview({ readOnly: true }),
});

export const AUTOMATION_PANEL_STATES = Object.freeze([...Object.keys(AUTOMATION_DRAW), ...Object.keys(HISTORY_DRAW), ...Object.keys(ELSEWHERE_HISTORY_DRAW), ...Object.keys(ELSEWHERE_HELD_DRAW)]);
