import { parsePauseWindows } from "@edgehero/pi-dispatch/pause-windows";
import { parseScopedLimits } from "@edgehero/pi-dispatch/scoped-limits";
/**
 * #750 exceptional list/check states through the real page loader, facts and receiver-backed checker; since issue #1359 the list is
 * the Automations list (the WorkAutomations card), its states drawn on `/automation`.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./temp-dir.mjs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { normalizeTriggerForDisplay, WIDE_RUNS_CUT_TEXT } from "../../src/read-model.mjs";
import { triggerListOf } from "../../src/trigger-list.mjs";
import { checkTriggerEvent, matchTriggerEvent } from "../../src/trigger-check.mjs";
import { makeAppliesReader } from "../../src/applies-view.mjs";
import { triggerEntryDigest } from "../../src/trigger-edit-core.mjs";
import { loadPageData, renderPage } from "../../src/console/pages.mjs";
import { renderTriggerCheckResult } from "../../src/console/panels/triggers.mjs";
import { noSnapshotFleet } from "./no-snapshot.mjs";

const entries = [
  { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/web", flow: "tidy", task: "PRIVATE TASK CANARY" } },
  { on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix", replicas: 2 } },
  { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true } },
  { on: { type: "pull_request", action: ["open"] }, run: { kind: "gitlab", flow: "review" } },
];
let checkerPath;
function checked(input) {
  if (!checkerPath) {
    checkerPath = join(tempDir("pd-trigger-list-golden-"), "triggers.json");
    writeFileSync(checkerPath, JSON.stringify({ triggers: entries }));
  }
  return checkTriggerEvent({ triggersPath: checkerPath, input });
}
/**
 * Issue #1325: an operator's answer with both its blocks, what the matched rule's job would meet now and what never takes effect,
 * through the page's own reader: quiet hours hold it, its repository's slots and the day's money are used in part, and a later rule
 * takes what an earlier one always takes.
 */
async function checkedMeets(input) {
  const path = join(tempDir("pd-trigger-meets-golden-"), "triggers.json");
  const limits = { version: 3, limits: [{ scope: "acme/web", day: 40, concurrent: 2 }] };
  writeFileSync(path, JSON.stringify({ version: 20, triggers: [...entries, { on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix" } }] }));
  const { result, event } = matchTriggerEvent({ triggersPath: path, input });
  const reader = makeAppliesReader({
    triggersPath: path, now: () => NOW,
    readEnv: () => ({ env: { PI_DAILY_CAP: "200", PI_MAX_COST_USD: "8.00", PI_DAILY_COST_USD: "25.00", PI_PROVIDER: "openrouter", PI_MODEL: "qwen/qwen3-coder" }, unread: [], hazardLine: null }),
    readNow: async (needs) => ({ canary: false, cooldowns: new Map(needs.refs.map((ref) => [ref, null])), locks: new Map(), windows: [{ jobId: null, leftMs: -2 }] }),
  });
  const snapshot = {
    settings: { overlay: {} }, projects: { projects: [] }, subscriptionAuth: { state: "ready", partial: false, connections: [] }, doctor: { hosts: [{ name: "mini1", at: NOW, checks: [{ id: "egress.proxy", level: "ok" }] }] }, defaultBackend: "local",
    pauseWindows: { windows: parsePauseWindows(JSON.stringify({ windows: [{ scope: "acme/web", from: "16:00", to: "19:00", tz: "Europe/Amsterdam" }] }), "fixture") },
    scopedLimits: { limits: parseScopedLimits(JSON.stringify(limits), "fixture") },
    queue: { pausedState: false, pausedPartial: false, counts: { active: 1 }, fleetDegraded: null }, queueErrors: {}, queueCounts: [{ queue: "pi-jobs", paused: false, counts: {} }],
    active: [{ jobId: "gh-9b27", kind: "github", target: "acme/web#12", project: "web", host: "mini1" }], activeUnreachable: false,
    budget: { day: 61, week: 300, month: 900, tokensToday: 9_200_000 }, scopedBudget: { rows: [{ day: 14 }] },
    dollars: { rows: [{ ledger: "deployment", name: null, index: null, window: "day", counterMicros: 15_040_000 }] }, hostBudgets: [{ name: "mini1", image: "pi-job:5.7.1", concurrency: "3", budgetRunning: "1", budgetMemMiB: "16384", budgetCpuCenti: "800", usedMemMiB: "4096", usedCpuCenti: "200", heldMemMiB: "0", heldCpuCenti: "0", jobs: [], caps: ["s:default", "w:ci-green"], capsSeen: true, staleMs: 1000, version: "5.7.2", triggersVersion: "21", jobDataVersion: "26", settingsVersion: "2", pauseWindowsVersion: "1", credProviders: ["openrouter", "anthropic"], backends: { blessed: ["local"], default: "local" } }],
  };
  const answer = { ...result, meets: await reader.of(result.matched.index, snapshot, { role: "operator", event }), never: reader.never(snapshot, "operator") };
  assert.equal(answer.meets.first, "pause", JSON.stringify(answer.meets.rows));
  assert.deepEqual(answer.never.notes.map((n) => n.rows), [[5, 2]]);
  return answer;
}
/** What never takes effect over a file of the entries and a fifth that the second always takes first, as the console reads it. */
function neverReader() {
  const path = join(tempDir("pd-automation-never-"), "triggers.json");
  writeFileSync(path, JSON.stringify({ triggers: [...entries, { on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix" } }] }));
  return makeAppliesReader({ triggersPath: path, readEnv: () => ({ env: {}, unread: [], hazardLine: null }), now: () => NOW });
}
export async function triggerListGolden({ role = "operator", state = "history-cut", readOnly = false, check = null, kind = "all", project = null, extraTriggers = [], recordsOverride = undefined, whole = false, coverage = whole ? { whole: true } : { cut: WIDE_RUNS_CUT_TEXT } } = {}) {
  const triggers = entries.map((entry, index) => ({ ...normalizeTriggerForDisplay(entry), index }));
  triggers.push(...extraTriggers);
  if (state === "spent") triggers.push({ index: 4, type: "issue", forge: "github", flow: "close", action: ["closed"], number: 42, once: true, disarmed: { jobId: "gh-spent", at: new Date(NOW - 3600000).toISOString() } });
  if (state === "dense") triggers[0].pattern = "* * * * *";
  // Issue #1359: names, and two that start nothing, one of them a schedule, whose row says so before all it would do once it is on.
  if (state === "off") {
    Object.assign(triggers[0], { name: "Tidy the site folder", off: true });
    Object.assign(triggers[1], { name: "Fix frontend issues", mayMerge: true, thinkingLevel: "max", backend: "podman", image: "ghcr.io/acme/job:1" });
    Object.assign(triggers[2], { name: "Answer a comment", off: true, mayMerge: true });
  }
  // Issue #1359: names, labels, a phrase and a folder as long as the files take, which wrap in their rows and push nothing aside.
  if (state === "long-names") {
    Object.assign(triggers[0], { name: "Tidy every documentation folder before each nightly release", folder: "/srv/a-very-long-folder-name-that-has-no-space-to-break-at-anywhere-in-it/site" });
    Object.assign(triggers[1], { name: "Fix the frontend issues labelled for the design system token", any: ["pi:frontend-design-system-tokens-and-the-components-that-use-them"] });
    Object.assign(triggers[2], { phrase: "@pi-please-look-at-this-comment-and-do-what-it-asks-of-you-today" });
  }
  // Issue #1359: what never takes effect, a fifth rule that an earlier one always takes first (`applies.never`).
  if (state === "never") triggers.push({ ...normalizeTriggerForDisplay(entries[1]), index: 4, replicas: undefined });
  const snapshot = {
    readAt: NOW, triggers: state === "unreadable" ? { unreadable: "EACCES" } : state === "refused" ? { invalid: "triggers file is not valid JSON" } : { triggers: state === "empty" ? [] : triggers },
    runs: [], schedulers: state === "off" ? [] : [{ key: "nightly", pattern: state === "dense" ? "* * * * *" : "0 3 * * *", next: NOW + 3600_000 }],
    waiting: { rows: [] }, settings: { overlay: {} }, residents: { state: "none", rows: [] },
    pauseWindows: { windows: parsePauseWindows(JSON.stringify({ windows: [{ scope: "github:acme/web", from: "22:00", to: "06:00", tz: "Europe/Amsterdam" }] }), "fixture") },
  };
  const name = check ? "trigger-check" : "automation";
  if (state === "quiet-unread") snapshot.pauseWindows = { unreadable: "EACCES" };
  if (state === "residents-unread") snapshot.residents = null;
  // A schedule due an hour ago that did not start, slipped once (its stall count), as the schedulers' read says.
  if (state === "slipped") Object.assign(snapshot, { schedulers: [{ key: "nightly", pattern: "0 3 * * *", next: NOW - 3_600_000 }], schedulerStalls: { nightly: 1 }, schedulerStallMax: 2 });
  // Two machines whose triggers files hold other schedules than each other's (their published fingerprints).
  if (state === "machines-differ") snapshot.hostBudgets = [{ name: "mini1", fpCron: "a1" }, { name: "build3", fpCron: "b2" }];
  // Two windows on the folder of the schedule that together cover every hour of the week.
  if (state === "no-open-hour") snapshot.pauseWindows = { windows: parsePauseWindows(JSON.stringify({ windows: [{ scope: "/srv/web", from: "00:00", to: "12:00", tz: "UTC" }, { scope: "/srv/web", from: "12:00", to: "00:00", tz: "UTC" }] }), "fixture") };
  // Two windows on everything that cover every hour of the week: one note names every rule, and each rule's row says so.
  if (state === "closed-week") snapshot.pauseWindows = { windows: parsePauseWindows(JSON.stringify({ windows: [{ scope: "*", from: "00:00", to: "12:00", tz: "UTC" }, { scope: "*", from: "12:00", to: "00:00", tz: "UTC" }] }), "fixture") };
  // Issue #1462: a wait check that answers unreadably names its rule (the second) and holds no run of its own.
  if (state === "wait-unclear") Object.assign(snapshot, { parked: [], personWaits: [{ kind: "wait-unclear", trigger: 1, count: 2, streak: 3, since: NOW - 60_000 }] });
  // Issue #1462: an always-on automation that asks a person, counted on it by its name.
  if (state === "resident-asks") {
    snapshot.residents = { state: "read", rows: [{ name: "triage", entry: { purpose: "Sorts new issues" }, status: { state: "running" } }] };
    snapshot.parked = [{ target: null, kind: null, jobId: null, resident: "triage", questionId: "r".repeat(64), project: null, parkedAt: NOW - 60_000, ageMs: 60_000, answered: false, question: { id: "r".repeat(64), state: "open", mode: "page", resident: "triage", cue: "input", cueWords: "Awaiting input", options: "free-text", askCount: 1, generation: 1 } }];
  }
  // A window on the schedule's folder over its 03:00 start: the start stands where the window ends, at 04:00.
  if (state === "held") snapshot.pauseWindows = { windows: parsePauseWindows(JSON.stringify({ windows: [{ scope: "/srv/web", from: "02:00", to: "04:00", tz: "UTC" }] }), "fixture") };
  // A project whose roadmap drives, in shadow: its drive switch is off; with it on; and where the switch could not be read.
  if (state === "drive" || state === "drive-on" || state === "drive-unread") snapshot.projects = { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "drive" } }] };
  // Issue #1462: what waits for a person, counted on the rule whose run asked: one question of rule 2's run.
  if (state === "needs") snapshot.parked = [{ jobId: "gh-list", kind: "github", target: "acme/web#12", project: "web", parkedAt: NOW - 60_000, ageMs: 60_000, answered: false, question: { id: "q".repeat(64), state: "open", mode: "fresh", options: "free", generation: 1 } }];
  const records = recordsOverride !== undefined ? recordsOverride : state === "history-unknown" ? null : [{ jobId: "gh-list", kind: "github", triggerIndex: 1, triggerType: "label", flow: "fix", outcome: "completed", startedAt: new Date(NOW - 120000).toISOString(), endedAt: new Date(NOW - 60000).toISOString(), tokens: { metered: true, cost: 0.01, calls: 1, input: 1, output: 1, total: 2 } }];
  const query = name === "automation" ? { kind, ...(project === null ? {} : { project }) } : {};
  // The switches' digests, of each entry as the page drew it (`readTriggerDigests` reads the file's own; these are its stand-in).
  const digests = Object.fromEntries(triggers.map((t) => [t.index, triggerEntryDigest(t.index < entries.length ? entries[t.index] : t)]));
  const data = await loadPageData(name, query, {
    now: () => NOW,
    triggerDigests: () => digests,
    dispatchers: state === "residents-unread" ? null : { list: async () => ({ rows: [] }) },
    ...(state === "never" || state === "no-open-hour" || state === "closed-week" ? { applies: neverReader() } : {}),
    ...(state === "drive" || state === "drive-on" ? { roadmap: { driveStates: async (projects) => ({ stopped: null, byProject: Object.fromEntries(projects.map((id) => [id, state === "drive-on" ? { on: true } : null])) }) } } : {}),
    // The roadmap reader's answer where Valkey refused the read (`guarded`), whose byProject a careless page would take as read.
    ...(state === "drive-unread" ? { roadmap: { driveStates: async () => ({ unreadable: "ECONNREFUSED", byProject: { web: { on: true } } }) } } : {}),
    // `no-snapshot` (issue #844): Valkey does not answer, so the list is built over the reader's file views alone.
    fleet: state === "no-snapshot" ? noSnapshotFleet() : { snapshot: async () => snapshot, parkedCount: async () => 0 },
    triggerList: snap => triggerListOf({ snapshot: snap, now: NOW, records, coverage, scheduleZones: state === "zone-unknown" ? {} : { nightly: "UTC" } }),
  }, { role });
  const rendered = await renderPage(name, { query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly });
  assert.equal(rendered.status, 200);
  let page = String(rendered.html);
  if (check) {
    const input = check === "invalid" ? { forge: "unsupported" } : { forge: "github", event: "issue-labeled", repository: "acme/web", actor: "write", labels: [check === "match" || check === "meets" ? "go" : "different"] };
    const result = check === "meets" ? await checkedMeets(input) : checked(input);
    assert.equal(Boolean(result.matched), check === "match" || check === "meets");
    const slot = /(<div\s+data-trigger-check-result\b[^>]*>)[^]*?(<\/div>\s*<\/form>)/;
    assert.match(page, slot);
    page = page.replace(slot, (_, start, end) => `${start}${renderTriggerCheckResult(result)}${end}`);
  }
  assert.ok(!page.includes("PRIVATE TASK CANARY"));
  return page;
}
export const TRIGGER_LIST_DRAW = Object.freeze({
  // Issue #1359: the Automations list in each state its card draws, over the helper's four rules.
  "automation-spent.operator": () => triggerListGolden({ state: "spent" }),
  "automation-dense.operator": () => triggerListGolden({ state: "dense" }),
  "automation-off.operator": () => triggerListGolden({ state: "off", whole: true }),
  "automation-off.viewer": () => triggerListGolden({ role: "viewer", state: "off", whole: true }),
  "automation-empty.operator": () => triggerListGolden({ state: "empty" }),
  "automation-empty.viewer": () => triggerListGolden({ role: "viewer", state: "empty" }),
  // One word per case (issue #988): a file nobody could read, and one that was read and is refused.
  "automation-unreadable.viewer": () => triggerListGolden({ role: "viewer", state: "unreadable" }),
  "automation-file-refused.operator": () => triggerListGolden({ state: "refused" }),
  "automation-no-snapshot.operator": () => triggerListGolden({ state: "no-snapshot" }),
  "automation-history-cut.operator": () => triggerListGolden(),
  // Issue #988: a history its reader says was read whole. Every count is itself and nothing says "at least"; each
  // other golden of this page draws a history that is cut.
  "automation-history-whole.operator": () => triggerListGolden({ whole: true }),
  "automation-history-unknown.viewer": () => triggerListGolden({ role: "viewer", state: "history-unknown" }),
  "automation-zone-unknown.operator": () => triggerListGolden({ state: "zone-unknown" }),
  "automation-readonly.operator": () => triggerListGolden({ readOnly: true }),
  "automation-long-names.operator": () => triggerListGolden({ state: "long-names", whole: true }),
  "automation-never.operator": () => triggerListGolden({ state: "never", whole: true }),
  "automation-needs.operator": () => triggerListGolden({ state: "needs", kind: "needs", whole: true }),
  "automation-schedules.operator": () => triggerListGolden({ kind: "schedule", whole: true }),
  "automation-quiet-unread.operator": () => triggerListGolden({ state: "quiet-unread", whole: true }),
  "automation-residents-unread.viewer": () => triggerListGolden({ role: "viewer", state: "residents-unread", whole: true }),
  "automation-slipped.operator": () => triggerListGolden({ state: "slipped", whole: true }),
  "automation-machines-differ.operator": () => triggerListGolden({ state: "machines-differ", whole: true }),
  "automation-no-open-hour.operator": () => triggerListGolden({ state: "no-open-hour", whole: true }),
  "automation-closed-week.operator": () => triggerListGolden({ state: "closed-week", whole: true }),
  "automation-drive.operator": () => triggerListGolden({ state: "drive", whole: true }),
  "trigger-check-match.viewer": () => triggerListGolden({ role: "viewer", check: "match" }),
  "trigger-check-meets.operator": () => triggerListGolden({ check: "meets" }),
  "trigger-check-no-match.viewer": () => triggerListGolden({ role: "viewer", check: "no-match" }),
  "trigger-check-invalid.viewer": () => triggerListGolden({ role: "viewer", check: "invalid" }),
});
export const TRIGGER_LIST_PANEL_STATES = Object.freeze(Object.keys(TRIGGER_LIST_DRAW));
