import { parsePauseWindows } from "@edgehero/pi-dispatch/pause-windows";
import { parseScopedLimits } from "@edgehero/pi-dispatch/scoped-limits";
/** #750 exceptional list/check states through the real page loader, facts and receiver-backed checker. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./temp-dir.mjs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { normalizeTriggerForDisplay, WIDE_RUNS_CUT_TEXT } from "../../src/read-model.mjs";
import { triggerListOf } from "../../src/trigger-list.mjs";
import { checkTriggerEvent, matchTriggerEvent } from "../../src/trigger-check.mjs";
import { makeAppliesReader } from "../../src/applies-view.mjs";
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
export async function triggerListGolden({ role = "operator", state = "history-cut", readOnly = false, check = null, kind = "all", extraTriggers = [], recordsOverride = undefined, whole = false, coverage = whole ? { whole: true } : { cut: WIDE_RUNS_CUT_TEXT } } = {}) {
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
  const snapshot = {
    readAt: NOW, triggers: state === "unreadable" ? { unreadable: "EACCES" } : state === "refused" ? { invalid: "triggers file is not valid JSON" } : { triggers: state === "empty" ? [] : triggers },
    runs: [], schedulers: state === "off" ? [] : [{ key: "nightly", pattern: state === "dense" ? "* * * * *" : "0 3 * * *", next: NOW + 3600_000 }],
    waiting: { rows: [] }, settings: { overlay: {} },
    pauseWindows: { windows: parsePauseWindows(JSON.stringify({ windows: [{ scope: "github:acme/web", from: "22:00", to: "06:00", tz: "Europe/Amsterdam" }] }), "fixture") },
  };
  const name = check ? "trigger-check" : "triggers";
  const records = recordsOverride !== undefined ? recordsOverride : state === "history-unknown" ? null : [{ jobId: "gh-list", kind: "github", triggerIndex: 1, triggerType: "label", flow: "fix", outcome: "completed", startedAt: new Date(NOW - 120000).toISOString(), endedAt: new Date(NOW - 60000).toISOString(), tokens: { metered: true, cost: 0.01, calls: 1, input: 1, output: 1, total: 2 } }];
  const data = await loadPageData(name, name === "triggers" ? { kind } : {}, {
    now: () => NOW,
    // `no-snapshot` (issue #844): Valkey does not answer, so the list is built over the reader's file views alone.
    fleet: state === "no-snapshot" ? noSnapshotFleet() : { snapshot: async () => snapshot, parkedCount: async () => 0 },
    triggerList: snap => triggerListOf({ snapshot: snap, now: NOW, records, coverage, scheduleZones: state === "zone-unknown" ? {} : { nightly: "UTC" } }),
  }, { role });
  const rendered = await renderPage(name, { query: name === "triggers" ? { kind } : {}, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly });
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
  "triggers-spent.operator": () => triggerListGolden({ state: "spent" }),
  "triggers-dense.operator": () => triggerListGolden({ state: "dense" }),
  "triggers-off.operator": () => triggerListGolden({ state: "off", whole: true }),
  "triggers-off.viewer": () => triggerListGolden({ role: "viewer", state: "off", whole: true }),
  "triggers-empty.viewer": () => triggerListGolden({ role: "viewer", state: "empty" }),
  // One word per case (issue #988): a file nobody could read, and one that was read and is refused.
  "triggers-unreadable.viewer": () => triggerListGolden({ role: "viewer", state: "unreadable" }),
  "triggers-file-refused.viewer": () => triggerListGolden({ role: "viewer", state: "refused" }),
  "triggers-no-snapshot.operator": () => triggerListGolden({ state: "no-snapshot" }),
  "triggers-history-cut.operator": () => triggerListGolden(),
  // Issue #988: a history its reader says was read whole. Every count is itself and nothing says "at least"; each
  // other golden of this page draws a history that is cut.
  "triggers-history-whole.operator": () => triggerListGolden({ whole: true }),
  "triggers-history-unknown.viewer": () => triggerListGolden({ role: "viewer", state: "history-unknown" }),
  "triggers-zone-unknown.operator": () => triggerListGolden({ state: "zone-unknown" }),
  "triggers-readonly.operator": () => triggerListGolden({ readOnly: true }),
  "trigger-check-match.viewer": () => triggerListGolden({ role: "viewer", check: "match" }),
  "trigger-check-meets.operator": () => triggerListGolden({ check: "meets" }),
  "trigger-check-no-match.viewer": () => triggerListGolden({ role: "viewer", check: "no-match" }),
  "trigger-check-invalid.viewer": () => triggerListGolden({ role: "viewer", check: "invalid" }),
});
export const TRIGGER_LIST_PANEL_STATES = Object.freeze(Object.keys(TRIGGER_LIST_DRAW));
