/**
 * Settings in one frame (issue #1362, the WorkSettingsCalm, WorkSettingsEdit, WorkConnectionsCalm, WorkIntegrations and WorkSecurity cards):
 * General, Notifications, Integrations, Connections, Secrets and Access with what one console reads of its own machine and what another
 * machine answered, each page loaded and drawn by the console's own code. One frozen clock, no network, no file.
 */
import assert from "node:assert/strict";
import { buildHookRun, buildNeedsRun } from "@edgehero/pi-dispatch/hook-runs";
import { textDigest } from "@edgehero/pi-dispatch/setup-contract";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { consoleConnectionsFixture, consoleSecretsFixture } from "./configuration-goldens.mjs";
import { DEVICES_FIXTURE } from "./devices-fixture.mjs";
import { consoleSubscriptionFixture } from "./subscription-auth-fixture.mjs";
import { updatesFacts } from "./updates-goldens.mjs";

const OWN_ENV = Object.freeze({
  PI_WORKER_NAME: "mini1", PI_PROVIDER: "anthropic", PI_CONCURRENCY: "4", PI_LIVE_TRANSCRIPTS: "0", PI_BACKENDS: "local,podman", PI_ON_FAILURE: "/srv/scripts/notify.sh", PI_ON_NEEDS_PERSON: "/srv/scripts/notify.sh", PI_SCRIPT_ROOTS: "/srv/scripts",
  PI_DISPATCH_RUN_ROOTS: "/srv/work:/srv/site", PI_DISPATCH_RUN_PER_HOUR: "6", GITHUB_AUTH_SOURCE: "app", GITLAB_WEBHOOK_MODE: "token",
});
/** What `settingsShown` answers of this console's own machine. */
export const OWN_SETTINGS = Object.freeze({ env: OWN_ENV, set: ["WEBHOOK_SECRET", "GITLAB_TOKEN", "VALKEY_PASSWORD"], unread: ["PI_JOB_MEMORY"], pending: [], overlay: { model: '"claude-sonnet-5-5"' } });
/** build3's own answer: another failure script, and a change that waits for a restart. */
export const BUILD3_SETTINGS = Object.freeze({ env: { PI_WORKER_NAME: "build3", PI_CONCURRENCY: "8", PI_ON_FAILURE: "/opt/hooks/page.sh", PI_DISPATCH_RUN_ROOTS: "/srv/bench" }, set: ["OPENAI_API_KEY"], unread: [], pending: ["PI_CONCURRENCY"], overlay: { maxTurns: "80", dailyCostUsd: "25" } });
const PERSONA = "Be brief. Say what you changed and why.\n", MODELS = '{\n  "providers": {\n    "lab": { "baseUrl": "http://10.0.0.7:11434/v1" }\n  }\n}\n', TRIAGE = "---\nname: triage\ndescription: Sort new issues.\n---\nRead the issue, then set one label.\n";
const file = (text, why = null) => ({ bytes: Buffer.byteLength(text), digest: textDigest(text), text: why === null ? text : null, why });
export const GLOBAL_FILES = Object.freeze({ persona: file(PERSONA), models: file(MODELS), skills: [{ name: "release-notes", ...file("---\ndescription: x\n---\nkey\n", "secret") }, { name: "triage", ...file(TRIAGE) }], more: 0 });

export const settingsSnapshot = () => ({
  parked: [], doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1, notifySwitch: true }, { name: "build3", hostRequests: 1, startedAt: NOW - 86_400_000, notifySwitch: true }],
  settings: { path: "/srv/deployment/settings.json", overlay: { model: "claude-sonnet-5-5", maxTurns: 60, dailyCostUsd: 40 } },
  triggers: { triggers: [{ index: 0, type: "label", name: "Fix frontend issues", flow: "frontend-fix", mcp: ["linear"] }], secretBundles: [{ id: "shop", project: "shop", profile: "shop" }] },
  pauseWindows: { windows: [{ scope: "*", from: "22:00", to: "07:00", tz: "Europe/Amsterdam" }, { scope: "github:acme/web", from: "12:00", to: "13:00", tz: "Europe/Amsterdam", days: ["mon", "tue"] }] },
  scopedLimits: { limits: [{ scope: "github:acme/web", concurrent: 2 }] }, projects: { projects: [] },
});

/** What this console's own log holds of late: a change by a person and one by an agent token, both today. */
const doing = (minutes, name, role, kind) => ({ v: 1, seq: 1, prev: "0".repeat(64), at: new Date(NOW - minutes * 60_000).toISOString(), actor: { name, role, session: null }, action: "write-applied", kind, target: "x", outcome: "ok", reason: null, ticket: `t${minutes}` });
export const OWN_LOG = Object.freeze({ rows: [doing(6, "ops", "operator", "setting-set"), doing(41, "ci-agent", "agent", "trigger-edit"), doing(26 * 60, "le", "viewer", "x")], positions: ["2026-10:3", "2026-10:2", "2026-10:1"], next: null });

/** One page of Settings as `role` reads it; `over` replaces what the page reads. */
export async function drawSettings(name, query = "", { role = "operator", readOnly = false, answers = {}, ownSettings = OWN_SETTINGS, snapshot = settingsSnapshot(), connections = null, audit = OWN_LOG, change = () => {}, people = undefined, globalFiles = null, selfHost = "mini1", deps = {}, fleet = {} } = {}) {
  const parsed = parsePageQuery(name, new URLSearchParams(query));
  assert.ok(parsed.query, `${name}?${query}: ${parsed.refusal}`);
  const kept = (op, host, bundle) => (op === "settings-read" && answers[host] ? { at: NOW - 120_000, by: "ops", shown: structuredClone(answers[host]) }
    : op === "global-files" && host === "mini1" && globalFiles ? { at: NOW - 60_000, by: "ops", shown: structuredClone(globalFiles) }
      : op === "bundle-try" && answers.bundles?.[`${host} ${bundle}`] ? { at: NOW - 60_000, by: "ops", shown: answers.bundles[`${host} ${bundle}`] } : null);
  const data = await loadPageData(name, parsed.query, {
    now: () => NOW, env: {}, fleet: { snapshot: async () => structuredClone(snapshot), parkedCount: async () => 0, healthProbes: async () => ({ host: "mini1", state: "read", probes: [] }), ...fleet },
    connections: async () => connections ?? consoleConnectionsFixture(NOW, { change }), secretsView: async () => consoleSecretsFixture(NOW), ownSettings: () => structuredClone(ownSettings), machineAnswer: kept, audit: () => structuredClone(audit), selfHost: () => selfHost,
    setup: () => ({ enabled: true, actions: ["setup-provider-key", "setup-provider-key-replace"] }), setupGranted: () => true, devices: () => ({ devices: DEVICES_FIXTURE, unreadable: 0, unreadableIds: [] }),
    people: () => (people === undefined ? { people: [{ name: "ops", role: "operator", createdAt: "2026-10-01T09:00:00Z", known: true }, { name: "le", role: "viewer", createdAt: "2026-11-02T09:00:00Z", known: true }, { name: "ci-agent", role: "agent", createdAt: "2026-11-20T09:00:00Z", known: true }] } : people),
    ...deps,
  }, { role, readOnly });
  const page = await renderPage(name, { session: { name: role === "viewer" ? "le" : "ops", role }, query: parsed.query, data, readOnly, theme: null });
  assert.equal(page.status, 200, name);
  return String(page.html);
}
const viewer = { role: "viewer" };
/** mini1's last failure script took too long, the one before it ended well. */
const hookTimedOut = (_, reads) => { reads.hookRuns = () => ({ partial: false, more: 0, hosts: [{ name: "mini1", runs: [buildHookRun({ jobId: "gh-f0c2", outcome: "failed", reason: "infra", detail: "timeout", code: null }, NOW - 60_000), buildHookRun({ jobId: "gh-e1b1", outcome: "failed", reason: "infra", detail: "exit", code: 0 }, NOW - 120_000)] }] }); };
/** mini1 told of a question and a change to a protected file; build3's last push, for a fault, failed (issue #1326). */
const needsTold = (_, reads) => { reads.needsRuns = () => ({ partial: false, more: 0, hosts: [
  { name: "mini1", runs: [["gh-4b10", "question", "decision", "high", 0, 20], ["gh-2c77", "approval", "change", null, 0, 90], ["issue-helper", "resident-question", "page", null, 0, 240]].map(([jobId, event, cue, priority, code, ago]) => buildNeedsRun({ jobId, event, cue, priority, detail: "exit", code }, NOW - ago * 60_000)) },
  { name: "build3", runs: [buildNeedsRun({ jobId: "0b19ab7c0b19ab7c", event: "fault", cue: "provider", detail: "exit", code: 7 }, NOW - 5 * 60_000)] },
] }); };
/** An integration the console added here, and a server of one's own beside it. */
const added = (s) => { s.overlayMcp = { servers: [{ name: "linear", transport: "http", where: "mcp.linear.app", exposure: "codemode", enabled: true, refs: ["LINEAR_READ_TOKEN"], added: true }, { name: "acme-docs", transport: "http", where: "mcp.acme.dev", exposure: "codemode", enabled: true, refs: ["ACME_DOCS_TOKEN"], added: true }], refused: [], problems: [] }; };

const HOUR = 3_600_000;
const backupRow = (at, extra = {}) => ({ id: `${new Date(at).toISOString().slice(0, 19).replaceAll(":", "")}Z`, at, scope: "full", release: "5.9.0", from: "mini1", entries: 412, bytes: 3_250_000, withSessions: false, newer: false, ...extra });
export const BACKED_UP = Object.freeze({
  mini1: { dir: true, backups: [backupRow(NOW - 14 * HOUR), backupRow(NOW - 38 * HOUR)], last: { op: "backup", backup: backupRow(NOW - 14 * HOUR).id, state: "completed", reason: null, at: NOW - 14 * HOUR, endedAt: NOW - 14 * HOUR + 64_000, stoppedSec: 38, entries: 412 } },
  build3: { dir: false, backups: [], last: null },
});
/** The console's own log as its reader answers it: `n` changes of people, an hour apart, the newest first, and its chain as checked. */
export const auditLog = (n, { broken = false } = {}) => ({
  audit: async ({ limit = 50, before = null }) => {
    const seqs = Array.from({ length: n }, (_, i) => n - i), at = before === null ? 0 : seqs.indexOf(Number(before.split(":")[1])) + 1;
    const rows = seqs.map((seq, i) => ({ seq, at: new Date(NOW - (i + 1) * HOUR).toISOString(), actor: { role: "operator", name: "ops" }, action: "write", outcome: "ok", kind: "setting-set", target: "maxTurns" }));
    return { rows: rows.slice(at, at + limit), positions: seqs.slice(at, at + limit).map((seq) => `2026-10.jsonl:${seq}`), next: at + limit < n ? `2026-10.jsonl:${seqs[at + limit - 1]}` : null };
  },
  auditVerify: async () => (broken ? { ok: false, rows: 2, broken: { file: "2026-10.jsonl", line: 3, reason: "prev" } } : { ok: true, rows: n, last: { file: "2026-10.jsonl", line: n, seq: n } }),
});
/** Settings with everything it reads there, and nothing wrong; `over` changes a part. Each machine's worker listens to the switches. */
export const settingsWhole = async (over = {}, { backups = BACKED_UP, off = {}, changes = 43, broken = false, logins = () => {}, query = "", older = [] } = {}) => {
  const snapshot = over.snapshot ?? settingsSnapshot();
  snapshot.hostBudgets = snapshot.hostBudgets.map((h) => ({ ...h, notifySwitch: !older.includes(h.name) }));
  const updates = backups === null ? null : await updatesFacts({ redis: { backups } });
  return drawSettings("config", query, {
    answers: { build3: BUILD3_SETTINGS }, ...over, snapshot,
    change: (s, reads) => { s.subscriptionAuth = consoleSubscriptionFixture(NOW, logins); over.change?.(s, reads); },
    deps: { updates: async () => updates, ...auditLog(changes, { broken }), ...over.deps },
    fleet: { notifySwitch: { read: async () => ({ failure: null, needs: null, machine: null, late: null, done: null, ...off }) }, ...over.fleet },
  });
};

const GRANTERS = [{ name: "ops", role: "operator", createdAt: "2026-10-01T09:00:00Z", known: true }, { name: "sam", role: "operator", createdAt: "2026-10-02T09:00:00Z", known: true }];
const AGENT = { name: "ci-agent", role: "agent", createdAt: "2026-10-03T09:00:00Z", known: true };
const GRANT = { projects: ["web", "api"], actions: ["withdraw", "answer"], answersADay: 10, usdADay: 20, ownerDecisions: false, until: "2026-11-07T12:00:00.000Z", by: "ops", at: "2026-10-08T12:00:00.000Z", ended: false };

export const SETTINGS_DRAW = Object.freeze({
  "settings-front.operator": () => settingsWhole(),
  "settings-front.viewer": () => settingsWhole(viewer),
  "settings-front-readonly.operator": () => settingsWhole({ readOnly: true }),
  "settings-front-off.operator": () => settingsWhole({}, { off: { failure: { by: "ops", at: NOW - 26 * HOUR } }, older: ["build3"] }),
  "settings-front-wrong.operator": () => settingsWhole({}, { broken: true, backups: { ...BACKED_UP, build3: { dir: true, backups: [], last: { op: "backup", backup: "2026-10-08T140000Z", state: "failed", reason: "interrupted", at: NOW - HOUR, endedAt: NOW - HOUR + 9_000, stoppedSec: null, entries: null } } } }),
  "settings-front-signed-out.operator": () => settingsWhole({}, { logins: (v) => { v.connections[0].state = "reauth-required"; } }),
  "settings-front-unread.operator": () => drawSettings("config"),
  "settings-front-unread.viewer": () => drawSettings("config", "", viewer),
  "settings-front-find.operator": () => settingsWhole({}, { query: "q=turns" }),
  "settings-front-find.viewer": () => settingsWhole(viewer, { query: "q=turns" }),
  "settings-front-find-none.operator": () => settingsWhole({}, { query: "q=zebra" }),
  "settings-defaults.operator": () => drawSettings("settings-defaults"),
  "settings-defaults.viewer": () => drawSettings("settings-defaults", "", viewer),
  "settings-defaults-readonly.operator": () => drawSettings("settings-defaults", "", { readOnly: true }),
  "settings-defaults-find.operator": () => drawSettings("settings-defaults", "find=token"),
  "settings-defaults-change.operator": () => drawSettings("settings-defaults", "change=maxTurns"),
  "settings-defaults-env.operator": () => drawSettings("settings-defaults", "change=PI_DISPATCH_RUN_ROOTS"),
  "settings-defaults-secret.operator": () => drawSettings("settings-defaults", "change=WEBHOOK_SECRET"),
  "settings-defaults-window.operator": () => drawSettings("settings-defaults", "window=1"),
  "settings-defaults-window-add.operator": () => drawSettings("settings-defaults", "window=add"),
  "settings-defaults-limit.operator": () => drawSettings("settings-defaults", "limit=1"),
  "settings-defaults-other.operator": () => drawSettings("settings-defaults", "host=build3", { answers: { build3: BUILD3_SETTINGS } }),
  "settings-defaults-other-unread.operator": () => drawSettings("settings-defaults", "host=build3"),
  "settings-notifications.operator": () => drawSettings("settings-notifications", "", { answers: { build3: BUILD3_SETTINGS } }),
  "settings-notifications.viewer": () => drawSettings("settings-notifications", "", viewer),
  "settings-notifications-change.operator": () => drawSettings("settings-notifications", "host=build3&change=PI_ON_FAILURE", { answers: { build3: BUILD3_SETTINGS } }),
  "settings-notifications-needs.operator": () => drawSettings("settings-notifications", "", { answers: { build3: BUILD3_SETTINGS }, change: needsTold }),
  "settings-notifications-needs.viewer": () => drawSettings("settings-notifications", "", { ...viewer, change: needsTold }),
  "settings-notifications-needs-change.operator": () => drawSettings("settings-notifications", "host=build3&change=PI_ON_NEEDS_PERSON", { answers: { build3: BUILD3_SETTINGS } }),
  "settings-notifications-timeout.operator": () => drawSettings("settings-notifications", "", { change: hookTimedOut }),
  "settings-notifications-timeout.viewer": () => drawSettings("settings-notifications", "", { ...viewer, change: hookTimedOut }),
  // Issue #1792: how a machine's scripts ended; no script on any machine; two switches off; more runs than fit.
  "settings-notifications-said.operator": () => drawSettings("settings-notifications", "said=build3", { answers: { build3: BUILD3_SETTINGS }, change: needsTold }),
  "settings-notifications-none.operator": () => { const { PI_ON_FAILURE: _f, PI_ON_NEEDS_PERSON: _n, ...env } = OWN_SETTINGS.env; return drawSettings("settings-notifications", "", { ownSettings: { ...OWN_SETTINGS, env }, answers: { build3: { ...BUILD3_SETTINGS, env: {}, set: [], unread: [] } }, change: (_, reads) => { reads.hookRuns = () => ({ partial: false, more: 0, hosts: [] }); reads.needsRuns = () => ({ partial: false, more: 0, hosts: [] }); } }); },
  "settings-notifications-off.operator": () => drawSettings("settings-notifications", "", { answers: { build3: BUILD3_SETTINGS }, fleet: { notifySwitch: { read: async () => ({ failure: { by: "ops", at: NOW }, needs: null, machine: null, late: null, done: { by: "ops", at: NOW } }) } } }),
  "settings-notifications-many.operator": () => drawSettings("settings-notifications", "", { answers: { build3: BUILD3_SETTINGS }, change: (s, reads) => { needsTold(s, reads); hookTimedOut(s, reads); } }),
  "settings-notifications-unreadable.viewer": () => drawSettings("settings-notifications", "", { ...viewer, change: (_, reads) => { reads.hookRuns = () => ({ partial: true, more: 3, hosts: [{ name: "build3", runs: [], unreadable: true }] }); } }),
  "settings-integrations.operator": () => drawSettings("settings-integrations", "", { change: added }),
  "settings-integrations.viewer": () => drawSettings("settings-integrations", "", { ...viewer, change: added }),
  "settings-integrations-add.operator": () => drawSettings("settings-integrations", "add=sentry"),
  "settings-integrations-own.operator": () => drawSettings("settings-integrations", "add=grafana", { change: added }),
  "settings-integrations-manage.viewer": () => drawSettings("settings-integrations", "add=linear", { ...viewer, change: added }),
  "settings-integrations-manage.operator": () => drawSettings("settings-integrations", "add=linear", { change: added }),
  "settings-connections.operator": () => drawSettings("connections", "", { change: added, answers: { build3: BUILD3_SETTINGS } }),
  "settings-connections.viewer": () => drawSettings("connections", "", { ...viewer, change: added }),
  "settings-connections-forgejo.operator": () => drawSettings("connections", "forge=forgejo&host=build3"),
  "settings-connections-endpoint.operator": () => drawSettings("connections", "endpoint=model.ollama-mini2"),
  "settings-connections-endpoint-other.operator": () => drawSettings("connections", "endpoint=private.dev-board&host=build3"),
  "settings-connections-global.operator": () => drawSettings("connections", "file=skill.triage", { globalFiles: GLOBAL_FILES }),
  "settings-connections-skill-add.operator": () => drawSettings("connections", "file=skill", { globalFiles: { ...GLOBAL_FILES, models: null } }),
  "settings-secrets-try.operator": () => drawSettings("secrets", "", { answers: { bundles: { "mini1 shop": { state: "ok", names: ["API_TOKEN", "DB_URL"], more: 0 }, "build3 shop": { state: "unreachable", names: [], more: 0 } } } }),
  "settings-access.operator": () => drawSettings("devices"),
  // Issue #1736: one agent with a grant, then each state one can be in beside an agent without one, and a console with no project.
  "settings-access-grant.operator": () => drawSettings("devices", "", { requestsToday: { rows: [{ name: "my-terminal", stops: true, answers: 3, micros: 4_200_000 }] }, people: { people: [...GRANTERS, { ...AGENT, name: "my-terminal", grant: GRANT }], projects: ["api", "billing", "web"] } }),
  "settings-access-grant-readonly.operator": () => drawSettings("devices", "", { readOnly: true, people: { people: [...GRANTERS, { ...AGENT, name: "my-terminal", grant: GRANT }], projects: ["api", "billing", "web"] } }),
  "settings-access-grants.operator": () => drawSettings("devices", "", { people: { projects: ["api", "billing", "docs", "web"], people: [...GRANTERS, { ...AGENT, grant: null },
    { ...AGENT, name: "my-terminal", grant: { ...GRANT, projects: ["api", "billing", "docs", "web"], ownerDecisions: true } }, { ...AGENT, name: "old-laptop", grant: { ...GRANT, until: "2026-10-05T12:00:00.000Z", ended: true } },
    { ...AGENT, name: "reader", grant: { ...GRANT, actions: [] } }, { ...AGENT, name: "planner", grant: { ...GRANT, actions: ["propose"] } }, { ...AGENT, name: "from-later", grant: false }] } }),
  "settings-access-grant-no-project.operator": () => drawSettings("devices", "", { people: { people: [...GRANTERS, AGENT], projects: [] } }),
  "settings-access-unread.operator": () => drawSettings("devices", "", { people: { problem: "The tokens file could not be read. Run pi-dispatch doctor on this console's machine" }, ownSettings: null }),
});
