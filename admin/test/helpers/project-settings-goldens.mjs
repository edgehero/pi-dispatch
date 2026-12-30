/**
 * A project's Settings (issue #1363, the WorkProjectSettingsCalm card), each state as the whole page, over the page's own load and render:
 * filled as the card is, as a viewer and on a console that takes no changes, a project that has nothing yet, reads that failed, long
 * names, and thirty members, twenty targets and twelve hosts. Its council's own states are council-settings-goldens.mjs's.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { suggestionEvidence } from "@edgehero/pi-dispatch/size-suggest";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { councilStanding } from "../../src/council-view.mjs";
import { projectLoadsOf } from "../../src/loaded-words.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { consoleProjectFixture } from "./console-project-fixture.mjs";
import { loginsFixture } from "./logins-fixture.mjs";
import { COUNCIL_REPOSITORIES, councilOf, councilStoreOf, councilWho, countsOf } from "./council-settings-goldens.mjs";
import { PROJECT_SETTLED } from "./settled-goldens.mjs";
import { tempDir } from "./temp-dir.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ---- the triggers file its health forms draw from ----------------------------------------------------------------------------

const target = (id, over) => ({ id, ...over });
export const HEALTH_TARGETS = Object.freeze([
  target("main-green", { measure: "ci-red-hours", repo: "github:acme/billing", max: 4 }),
  target("open-bugs", { measure: "open-items", repo: "github:acme/billing", label: "bug", max: 10 }),
  target("triage", { measure: "oldest-open-days", repo: "gitlab:acme/billing-ui", label: "needs-triage", max: 7 }),
  target("coverage", { measure: "probe", probe: "billing-coverage", min: 80 }),
]);
const rule = (over = {}) => ({ on: { type: "watch", id: "billing-off", source: "billing-health", fingerprint: ["target"], window: "1m", cooldown: "60m", maxPerDay: 500, ...over }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/billing", closeAfter: "6h" } } });
const LEAD = Object.freeze([{ name: "Repair billing", on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", awaitInput: true, maxCostUsd: "2.00", healthRepair: { project: "billing" } } }, { on: { type: "cron", id: "docs-nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/billing", task: "Check the docs", flow: "docs", council: false } }]);
/** A deployment's triggers file with `sources`, `{ id: [targets] }`, of the project billing; `text` in its place for one that does not load. */
export function triggersWith(sources = { "billing-health": HEALTH_TARGETS }, { text = null, rules = [rule()] } = {}) {
  const path = join(tempDir("project-settings-"), "triggers.json");
  writeFileSync(path, text ?? JSON.stringify({ version: 24, watchSources: Object.fromEntries(Object.entries(sources).map(([id, targets]) => [id, { project: "billing", health: { intervalMinutes: 30, targets } }])), triggers: [...LEAD, ...rules] }));
  return path;
}

// ---- what the readers answer -------------------------------------------------------------------------------------------------

/** One target as `readHealth` answers it: met with a number, unless `over` says otherwise. */
export const measured = (t, over = {}) => ({ id: t.id, measure: t.measure, repo: t.repo ?? null, label: t.label ?? null, probe: t.probe ?? null, max: t.max ?? null, min: t.min ?? null, state: "met", value: 0, atLeast: false, valueAt: NOW - 12 * 60_000, at: NOW - 12 * 60_000, offSince: null, unknown: null, issues: [], rules: ["billing-off"], ...over });
export function healthOf(sources, { repair = null } = {}) {
  return { sources: Object.entries(sources).map(([source, targets]) => ({ source, project: "billing", intervalMinutes: 30, targets, counts: { met: 0, off: 0, unknown: 0, ...targets.reduce((n, t) => ({ ...n, [t.state]: (n[t.state] ?? 0) + 1 }), {}) } })), projects: { billing: { repair } }, probes: [{ name: "billing-coverage", hosts: ["build3"] }] };
}
export const HEALTH = healthOf({ "billing-health": [
  measured(HEALTH_TARGETS[0], { value: 0 }),
  measured(HEALTH_TARGETS[1], { state: "off", value: 14, offSince: NOW - 3 * DAY, issues: [{ ruleId: "billing-off", repo: "github:acme/billing", number: 271, state: "open", closeAfterMs: 6 * HOUR }] }),
  measured(HEALTH_TARGETS[2], { value: 2.5 }),
  measured(HEALTH_TARGETS[3], { state: "unknown", value: 81.4, valueAt: NOW - 26 * HOUR, unknown: { reason: "probe-timeout", since: NOW - 25 * HOUR } }),
] }, { repair: { triggers: [0], compared: [], matched: 7, count: 8, bar: null, verdicts: [] } });

const refusedRow = (host, count, hours, project = "billing") => ({ host, project, automation: null, reason: "unlisted", hidden: false, count, last: NOW - hours * HOUR, listedSince: null, allow: null });
export const REFUSED = Object.freeze({ counts: { read: "whole", recorded: "all", requests: 0, hosts: 0, suggested: 0 }, more: 0, untied: 0, suggestions: [], rows: [refusedRow("telemetry.vendor.io", 9, 5), refusedRow("fonts.gstatic.com", 3, 30), refusedRow("elsewhere.example.com", 40, 2, "web")] });
export const EGRESS = Object.freeze({ allow: ["registry.npmjs.org", "api.stripe.com"], block: ["telemetry.vendor.io"] });

/**
 * The page. `change` edits the project's own view; each other name is what one reader answers, null where it is not asked. `asked` is
 * told each reader's name and what it was asked with, the role it reads for among it.
 */
export async function projectSettingsPage({ page = "project", give = null, pauseWindows = { windows: [] }, change = () => {}, role = "operator", readOnly = false, council = councilOf(), store = councilStoreOf(), health = HEALTH, refused = REFUSED, egress = EGRESS, settled = { settled: PROJECT_SETTLED }, skillsUsed = { read: 24, reported: 21, skills: [{ name: "fix-forge", runs: 15 }, { name: "money", runs: 6 }] }, triggersPath = triggersWith(), id = "billing", projects = null, view = null, status = 200, env = { PI_MAX_COST_USD: "2.00" }, hostBudgets = undefined, seen = () => {}, asked = () => {}, chat = false, logins = null, chosen = undefined, held: heldTo = undefined, snapshotMore = {} } = {}) {
  // Issue #1605: the logins of loginsFixture, with a change of them; `chosen` is what the project chose, `null` for names nobody could read.
  const held = logins === null ? null : loginsFixture(NOW, typeof logins === "function" ? logins : undefined);
  const value = view ?? { ...consoleProjectFixture(NOW), council, councilWho: council === null ? null : councilWho(council), councilEntry: council === null ? null : { id, council, members: COUNCIL_REPOSITORIES } };
  if (value.loads) value.loads = { ...value.loads, jobIds: Array.from({ length: 24 }, (_, i) => `gh-load-${i}`) };
  change(value);
  const parsed = parsePageQuery(page, `id=${id}${give === null ? "" : `&give=${give}`}`);
  const failing = (reader, got) => async (...args) => { asked(reader, args); if (got instanceof Error) throw got; return got; };
  const fleet = {
    snapshot: async () => ({ parked: [], pauseWindows, triggers: { triggers: LEAD.map((t, index) => ({ index, ...(t.name === undefined ? {} : { name: t.name }), flow: t.run.flow })) }, ...(hostBudgets === undefined ? {} : { hostBudgets }), projects: projects ?? { projects: [{ id, members: COUNCIL_REPOSITORIES, egress, ...(chosen === undefined ? {} : { logins: chosen }), ...(heldTo === undefined ? {} : { onlyLogins: heldTo }) }] }, ...(held === null ? {} : { subscriptionAuth: held.status }), ...snapshotMore }), parkedCount: async () => 0,
    councilRecord: async (project, settings, options) => (asked("councilRecord", [project, settings, options]), store === null ? { unread: true } : countsOf(store, settings, { ...options, held: null })),
    councilSwitch: { standing: async (entry) => (store === null ? null : councilStanding({ entry, records: (await store.list()).records, held: null, lately: 0, now: NOW })), hosts: async () => [{ name: "mini1", jobDataVersion: "99", version: "9.9.9" }] },
    health: failing("health", health), refusedHosts: failing("refusedHosts", refused), settledAnswers: { project: failing("settledAnswers", settled) }, skillsUsedFor: failing("skillsUsedFor", skillsUsed),
  };
  const deps = { ...(held === null ? {} : { loginText: async () => held.text }), now: () => NOW, env, fleet, knowledge: { read: failing("knowledge", null) }, projectView: async () => value, paths: { triggersPath }, pricedModels: () => ["anthropic/claude-haiku-5-5", "anthropic/claude-opus-5-5", "openai/gpt-5.2"] };
  const data = await loadPageData(page, parsed.query, deps, { role, readOnly, ...(chat ? { chat } : {}) });
  seen(data);
  const result = await renderPage(page, { session: { name: role === "viewer" ? "watcher" : "ops", role }, query: parsed.query, data, readOnly, theme: null });
  if (result.status !== status) throw new Error(`a project's Settings: HTTP ${result.status}, not ${status}`);
  return String(result.html);
}

// ---- the states --------------------------------------------------------------------------------------------------------------

/** A project with one member and nothing set: no run, no limit, no bundle, no target, no council. */
function fresh(p) {
  Object.assign(p, {
    members: [{ label: "github:acme/billing", local: false, count: 0, last: null }], memberInput: "github:acme/billing", project: { id: "billing", name: null }, editRefusal: null, deleteRefusal: null,
    sizing: { memory: { reason: "not-enough-runs" }, cpu: { reason: "not-enough-runs" }, words: { memory: "not enough measured runs", cpu: "not enough measured runs" }, call: null, action: null, series: [] },
    runs24h: { total: 0, counts: {}, inLine: 0, inLineIncomplete: false, worst: null }, recent: [], totalRuns: 0, limits: [], bundle: null, bundleKnown: true, triggers: [], triggersKnown: true, loads: projectLoadsOf([]),
  });
  p.allocation.unset = true;
}
const DOWN = new Error("Valkey does not answer");
/** Every read that can fail on its own, failed; the project's own file was read. */
function unread(p) {
  Object.assign(p, { historyIncomplete: true, triggers: [], triggersKnown: false, triggersFile: "does not load", bundle: null, bundleKnown: false, limits: [], limitsUnreadable: true, limitsFile: "does not load", loads: null, sizing: null, size: null, members: p.members.map((m) => ({ ...m, count: null, last: null })) });
  p.runs24h = { total: 0, counts: {}, inLine: null, inLineIncomplete: true, worst: null };
  p.allocation = { ...p.allocation, split: null, problem: "The envelope file could not be read. Run pi-dispatch doctor for the reason." };
}
function noSize(p) {
  const s = {
    memory: { current: 8192, suggested: null, reason: "oom-killed", fact: null, held: "largest", wanted: 12288, cap: 8192, evidence: { samples: 6, smaller: 0, p95MiB: 8192, maxPeakMiB: 8192, ooms: 2, largestOomMiB: 8192 } },
    cpu: { current: 400, suggested: null, reason: "not-enough-runs", fact: null, evidence: { samples: 1, smaller: 0, p95CoresCenti: 90, maxCoresCenti: 90 } },
  };
  p.sizing = { ...p.sizing, ...s, words: { ...suggestionEvidence(s), refusal: "" }, call: null, action: null, series: p.sizing.series.slice(-6).map((r, i) => (i % 3 === 2 ? { ...r, peakMiB: 8192, oom: true } : r)) };
}
const LONG_REPO = `github:${"an-organisation-with-a-long-name".slice(0, 39)}/${"a-repository-whose-name-goes-on-and-on-until-nobody-can-read-it".padEnd(90, "-x")}`;
const LONG_ID = "W".repeat(64);
function longNames(p) {
  p.members[0] = { ...p.members[0], label: LONG_REPO };
  p.project.name = "The billing service and everything that has to do with it, its pages, its workers and the nightly export of it all to them";
  p.memberInput = `${LONG_REPO}\ngitlab:acme/billing-ui`;
  p.editRefusal = null;
  p.bundle.last.variables = Array.from({ length: 12 }, (_, i) => `A_VERY_LONG_VARIABLE_NAME_THAT_A_SECRETS_MANAGER_KEEPS_${i}`);
  p.limits = [{ index: 2, scope: "project:billing", day: 40, week: 200, month: 800, concurrent: 3, dayUsd: "10", weekUsd: "50", monthUsd: "150", memory: "8g", cpus: 4, hostShare: 50, minJobs: 1 }];
}
const LONG_TARGETS = [target(LONG_ID, { measure: "open-items", repo: LONG_REPO, label: "a label of fifty characters that a team thought was fine".slice(0, 50), max: 100000 }), target("probe-of-it", { measure: "probe", probe: "P".repeat(64), min: 99.5 })];
const HOSTS = 12;
const record = (i) => ({ jobId: `gh-many-${i}`, host: `build${String(i).padStart(2, "0")}`, backend: i % 3 === 0 ? "podman" : "docker", outcome: "completed", endedAt: new Date(NOW - i * HOUR).toISOString(), flow: i % 4 === 0 ? "review" : "fix", loaded: null });
function manyRows(p) {
  p.members = Array.from({ length: 30 }, (_, i) => ({ label: `github:acme/service-${String(i + 1).padStart(2, "0")}`, local: false, count: 30 - i, last: i % 3 === 0 ? { jobId: `gh-m${i}`, at: NOW - i * HOUR } : null }));
  p.memberInput = p.members.map((m) => m.label).join("\n");
  p.editRefusal = null;
  p.triggers = Array.from({ length: 14 }, (_, i) => ({ index: i, forge: "github", type: "comment", flow: "fix", count: 14 - i }));
  const base = p.loads.hosts[0];
  p.loads = { ...p.loads, hosts: Array.from({ length: HOSTS }, (_, i) => ({ ...base, name: record(i + 1).host, backend: record(i + 1).backend, runs: 12 - i, recorded: 12 - i })) };
}
const MANY_TARGETS = { "billing-health": Array.from({ length: 16 }, (_, i) => target(`target-${i + 1}`, { measure: "open-items", repo: "github:acme/billing", label: `area-${i + 1}`, max: i })), "billing-more": Array.from({ length: 4 }, (_, i) => target(`more-${i + 1}`, { measure: "ci-red-hours", repo: "github:acme/billing", max: i + 1 })) };
const many = healthOf(Object.fromEntries(Object.entries(MANY_TARGETS).map(([id, targets]) => [id, targets.map((t, i) => measured(t, i % 5 === 1 ? { state: "off", value: 40 + i, offSince: NOW - i * HOUR } : i % 7 === 3 ? { state: "unknown", value: null, valueAt: null, unknown: { reason: "forge-unreadable", since: NOW - i * HOUR } } : { value: 0 }))])));

// Issue #1605: whose plan pays for its jobs. Two automations of its repositories, one with a login of its own.
const LOGIN_WORK = { triggers: { triggers: [
  { index: 0, name: "Repair billing", forge: "github", type: "label", flow: "fix" },
  { index: 1, name: "Nightly tests", forge: "github", type: "issue", flow: "tests", repository: "acme/billing", logins: { anthropic: "claude-own" } },
] }, residents: { rows: [] } };
const LONG_LOGIN = `claude-${"x".repeat(57)}`;
const withLogins = (more = {}) => projectSettingsPage({ page: "project-money", logins: true, snapshotMore: LOGIN_WORK, ...more });
const away = (s, { row }) => { s.partial = true; s.state = "partial"; Object.assign(row("claude-own"), { state: "other-host", quota: undefined, credit: undefined, name: undefined, plan: undefined }); delete s.hosts.mini2; };
/** Twelve logins of one provider, the first with every text as long as the file takes. */
const twelve = (s, { row }) => {
  const own = row("claude-own");
  for (let i = 0; i < 9; i += 1) {
    const id = i === 0 ? LONG_LOGIN : `claude-${i + 2}`;
    s.connections.push({ ...own, id, credit: null, name: i === 0 ? "Claude for the whole platform team and its night shift, two" : undefined, plan: i === 0 ? "Claude Ultra of the platform team, paid" : undefined });
    s.hosts.mini2.logins[id] = { provider: "anthropic", ownerHost: "mini2" };
  }
};

/** The states of the project itself, drawn by the opening page and by each section of it (issue #1709). */
const STATES = {
  filled: () => ({ change: (p) => { p.editRefusal = null; } }),
  "new": () => ({ change: fresh, council: null, store: councilStoreOf([], { decisions: 0 }), health: healthOf({}), refused: { ...REFUSED, rows: [], counts: { ...REFUSED.counts, recorded: "none" } }, egress: {}, settled: { settled: [] }, skillsUsed: null, triggersPath: triggersWith({}, { rules: [] }) }),
  "unread": () => ({ change: unread, store: null, health: { unread: "file-invalid" }, refused: DOWN, projects: { unreadable: true }, settled: { unread: true }, skillsUsed: DOWN, triggersPath: triggersWith({}, { text: "{" }) }),
  "long-names": () => ({ change: longNames, health: healthOf({ [LONG_ID]: LONG_TARGETS.map((t) => measured(t, { state: "off", value: 99999, offSince: NOW - HOUR, issues: [{ ruleId: "billing-off", repo: LONG_REPO, number: 123456, state: "open", closeAfterMs: null }] })) }), refused: { ...REFUSED, rows: [refusedRow(`${"a".repeat(63)}.${"b".repeat(63)}.example.com`, 1, 1)] }, triggersPath: triggersWith({ [LONG_ID]: LONG_TARGETS }, { rules: [rule({ source: LONG_ID })] }) }),
  "many": () => ({ change: manyRows, health: many, egress: { allow: Array.from({ length: 24 }, (_, i) => `host-${i + 1}.example.com`), block: [] }, refused: { ...REFUSED, more: 4, counts: { ...REFUSED.counts, recorded: "some" }, rows: Array.from({ length: 20 }, (_, i) => refusedRow(`cdn-${i + 1}.example.net`, 40 - i, i + 1)) }, triggersPath: triggersWith(MANY_TARGETS) }),
};
const HOST_UNREAD = () => ({ change: (p) => { p.sizingReadInPart = true; }, hostBudgets: [{ name: "build3" }, { name: "build7", notRead: true }, { name: "mini2" }] });
/** Issue #1709: the sections that draw the project's own view, each filled for both readers and in every state that is not the card's. */
const SECTION_DRAW = Object.fromEntries(["answers", "health", "money", "kinds", "secrets", "repositories"].flatMap((section) => {
  const page = `project-${section}`;
  return [[`project-section-${section}.viewer`, () => projectSettingsPage({ page, role: "viewer", ...STATES.filled() })], ...Object.entries(STATES).map(([state, given]) => [`project-section-${section}${state === "filled" ? "" : `-${state}`}.operator`, () => projectSettingsPage({ page, ...given() })])];
}));

export const PROJECT_SETTINGS_DRAW = Object.freeze({
  "project-settings-login.operator": () => withLogins({ chosen: { anthropic: "claude-own" } }),
  "project-settings-login.viewer": () => withLogins({ role: "viewer", chosen: { anthropic: "claude-own" } }),
  "project-settings-login-agent.viewer": () => withLogins({ role: "agent", chosen: { anthropic: "claude-own" } }),
  "project-settings-login-default.operator": () => withLogins(),
  "project-settings-login-read-only.operator": () => withLogins({ readOnly: true, chosen: { anthropic: "claude-own" } }),
  // Issue #1778: held to one login, and to a group while an automation of it chose a login outside.
  "project-settings-login-only.operator": () => withLogins({ chosen: { anthropic: "claude-team" }, held: { anthropic: true } }),
  "project-settings-login-only.viewer": () => withLogins({ role: "viewer", chosen: { anthropic: "claude-team" }, held: { anthropic: true } }),
  "project-settings-login-group-away.operator": () => withLogins({ held: { anthropic: "batch" }, snapshotMore: { ...LOGIN_WORK, triggers: { ...LOGIN_WORK.triggers, loginGroups: { batch: { provider: "anthropic", logins: ["claude-x"] } } } } }),
  "project-settings-login-group.operator": () => withLogins({ held: { anthropic: "batch" }, snapshotMore: { ...LOGIN_WORK, triggers: { ...LOGIN_WORK.triggers, loginGroups: { batch: { provider: "anthropic", logins: ["claude-team"] } } } } }),
  "project-settings-login-gone.operator": () => withLogins({ chosen: { anthropic: "claude-gone" } }),
  "project-settings-login-away.operator": () => withLogins({ logins: away, chosen: { anthropic: "claude-own" } }),
  "project-settings-login-unread.operator": () => withLogins({ chosen: { anthropic: "claude-own" }, snapshotMore: { ...LOGIN_WORK, subscriptionAuth: { state: "unavailable" } } }),
  "project-settings-login-twelve.operator": () => withLogins({ logins: twelve, chosen: { anthropic: LONG_LOGIN } }),
  "project-settings.operator": () => projectSettingsPage(STATES.filled()),
  "project-settings.viewer": () => projectSettingsPage({ role: "viewer" }),
  "project-settings-agent.viewer": () => projectSettingsPage({ role: "agent" }),
  "project-settings-read-only.operator": () => projectSettingsPage({ readOnly: true }),
  "project-settings-new.operator": () => projectSettingsPage(STATES["new"]()),
  "project-settings-new.viewer": () => projectSettingsPage({ role: "viewer", change: fresh, council: null, store: councilStoreOf([], { decisions: 0 }), health: healthOf({}), refused: { ...REFUSED, rows: [], counts: { ...REFUSED.counts, recorded: "off" } }, egress: {}, settled: { settled: [] }, triggersPath: triggersWith({}, { rules: [] }) }),
  "project-settings-unread.operator": () => projectSettingsPage(STATES["unread"]()),
  "project-settings-unread.viewer": () => projectSettingsPage({ role: "viewer", change: unread, store: null, health: DOWN, refused: DOWN, projects: { unreadable: true }, settled: { unread: true }, triggersPath: triggersWith({}, { text: "{" }) }),
  // Issue #1709: one host's row did not answer, on the two sections it leaves something out of.
  "project-section-money-host-unread.operator": () => projectSettingsPage({ page: "project-money", ...HOST_UNREAD() }),
  "project-section-secrets-host-unread.operator": () => projectSettingsPage({ page: "project-secrets", ...HOST_UNREAD() }),
  // Killed for memory at the largest size this host offers, with too few runs measured for the CPUs: no size to suggest, and no press.
  "project-settings-no-size.operator": () => projectSettingsPage({ change: noSize }),
  "project-section-money-no-size.operator": () => projectSettingsPage({ page: "project-money", change: noSize }),
  // Its two reports, which left Settings for the project's tab Runs.
  "project-runs-reports.operator": () => projectSettingsPage({ page: "project-runs", ...STATES.filled() }),
  "project-runs-reports.viewer": () => projectSettingsPage({ page: "project-runs", role: "viewer", ...STATES.filled() }),
  "project-runs-reports-new.operator": () => projectSettingsPage({ page: "project-runs", ...STATES["new"]() }),
  "project-settings-long-names.operator": () => projectSettingsPage(STATES["long-names"]()),
  "project-settings-many.operator": () => projectSettingsPage(STATES["many"]()),
  "project-settings-many.viewer": () => projectSettingsPage({ role: "viewer", change: manyRows, health: many, refused: { ...REFUSED, more: 4 }, triggersPath: triggersWith(MANY_TARGETS) }),
  ...SECTION_DRAW,
});
export const PROJECT_SETTINGS_PANEL_STATES = Object.freeze(Object.keys(PROJECT_SETTINGS_DRAW));
