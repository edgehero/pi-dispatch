/**
 * Check an event (issue #1359, the WorkEventCheckCalm card) in each of its answers, through the console's own page load, the
 * receiver's own filters (`matchTriggerEvent`), the reader serve wires for what a task would meet and what never takes effect
 * (`makeAppliesReader`), and `pi-dispatch triggers check`'s own judge (`judgeDeploymentTriggers`) over real files in a temp
 * folder. An answer is handed to the page in its data (`eventCheck`, `fileCheck`), so each golden is the page as the script
 * leaves it once the server has answered.
 *
 * The files are written on first use, and the temp folder helper is loaded then: a module that imports it at its top starts the
 * test runner in a process that only draws.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { parsePauseWindows } from "@edgehero/pi-dispatch/pause-windows";
import * as triggersCli from "@edgehero/pi-dispatch/triggers-cli";
import * as nodeFs from "node:fs";
import { makeAppliesReader } from "../../src/applies-view.mjs";
import { matchTriggerEvent } from "../../src/trigger-check.mjs";
import { loadPageData, renderPage } from "../../src/console/pages.mjs";
import * as eventCheck from "../../src/console/panels/event-check.mjs";
import { makeTriggersFileCheck } from "../../src/console/cli.mjs";

/** The automations of the Automations cards' fixture, those an event on a forge can meet, and one an earlier rule always takes. */
export const EVENT_CHECK_TRIGGERS = Object.freeze([
  { name: "Tidy the site folder", on: { type: "cron", id: "tidy-site", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "PRIVATE TASK CANARY" } },
  { name: "Fix frontend issues", on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "fix" } },
  { name: "Answer @pi in comments", on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "answer", steer: true } },
  { name: "Review merge requests", off: true, on: { type: "pull_request", action: ["open"] }, run: { kind: "gitlab", flow: "review" } },
  { name: "Weekly report", on: { type: "cron", id: "weekly-report", pattern: "0 8 * * 1" }, run: { kind: "local", folder: "/srv/reports", flow: "report", task: "PRIVATE TASK CANARY" } },
  { name: "Triage new api issues", on: { type: "label", any: ["pi:triage"] }, run: { kind: "github", flow: "triage" } },
  { name: "Fix billing issues", on: { type: "label", any: ["pi:fix-billing"] }, run: { kind: "github", flow: "fix" } },
  { on: { type: "label", any: ["pi:fix-billing"] }, run: { kind: "github", flow: "fix" } },
  { name: "Fix api issues", off: true, on: { type: "label", any: ["pi:fix-api"] }, run: { kind: "github", flow: "fix" } },
]);
const VERSION = 21;
/** The deployment's file, its schedules' folders in `dir`; `more` added after its rules. */
const triggersText = (dir, more = []) => JSON.stringify({ version: VERSION, triggers: [...EVENT_CHECK_TRIGGERS.map((t) => (t.on.type === "cron" ? { ...t, run: { ...t.run, folder: join(dir, t.run.folder.split("/").pop()) } } : t)), ...more] }, null, 2);
const WATCH = { name: "Shop errors", on: { type: "watch", id: "shop-errors", source: "prod", fingerprint: ["service"], window: "10m", cooldown: "1h", maxPerDay: 2 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } } };
const LABEL = (labels, extra = {}) => ({ forge: "github", event: "issue-labeled", repository: "acme/billing", actor: "write", labels, number: 260, ...extra });

let folder = null;
/** The deployment's folder, written once: its triggers file, its `.env` and the folders its schedules name. */
async function deployment() {
  if (folder !== null) return folder;
  const { tempDir } = await import("./temp-dir.mjs");
  const dir = tempDir("pd-event-check-golden-");
  // The schedules' folders, there on this machine, as a worker that serves them has them.
  for (const name of ["site", "reports"]) mkdirSync(join(dir, name));
  writeFileSync(join(dir, "triggers.json"), triggersText(dir));
  // The settings the services read, as a `.env` beside the file: a cap per job, and no GitHub serve, so no secret is asked.
  writeFileSync(join(dir, ".env"), `PI_TRIGGERS_FILE=${join(dir, "triggers.json")}\nPI_MAX_COST_USD=8.00\nGITHUB_INGEST=poll\n`);
  folder = dir;
  return dir;
}

/** The fleet as the reader reads it: one machine, build3, whose network proxy is down (`proxy`), and a quiet window (`quiet`). */
function snapshotOf({ proxy = "fail", quiet = false } = {}) {
  return {
    readAt: NOW, settings: { overlay: {} }, projects: { projects: [{ id: "billing", members: ["github:acme/billing", "gitlab:acme/billing-ui"] }, { id: "api", members: ["github:acme/api", "/srv/site"] }] }, subscriptionAuth: { state: "ready", partial: false, connections: [] },
    doctor: { hosts: [{ name: "build3", at: NOW, checks: [{ id: "egress.proxy", level: proxy }] }] }, defaultBackend: "podman",
    pauseWindows: { windows: quiet ? parsePauseWindows(JSON.stringify({ windows: [{ scope: "github:acme/billing", from: "15:00", to: "18:00", tz: "UTC" }] }), "fixture") : [] },
    scopedLimits: { limits: [] }, queue: { pausedState: false, pausedPartial: false, counts: { active: 0 }, fleetDegraded: null }, queueErrors: {}, queueCounts: [{ queue: "pi-jobs", paused: false, counts: {} }],
    active: [], activeUnreachable: false, budget: { day: 19, week: 60, month: 180, tokensToday: 9_200_000 }, scopedBudget: { rows: [] },
    dollars: { rows: [{ ledger: "deployment", name: null, index: null, window: "day", counterMicros: 15_040_000 }] },
    hostBudgets: [{ name: "build3", image: "pi-job:5.7.3", concurrency: "4", budgetRunning: "1", budgetMemMiB: "16384", budgetCpuCenti: "800", usedMemMiB: "4096", usedCpuCenti: "200", heldMemMiB: "0", heldCpuCenti: "0", jobs: [], caps: ["s:default"], capsSeen: true, staleMs: 1000, version: "5.7.3", triggersVersion: "23", jobDataVersion: "26", settingsVersion: "2", pauseWindowsVersion: "1", credProviders: ["openrouter"], backends: { blessed: ["podman"], default: "podman" } }],
  };
}

/** The reader serve wires (`cli.mjs` `applies`), over the deployment's file and its settings. */
const readerOf = (path) => makeAppliesReader({
  triggersPath: path, now: () => NOW,
  readEnv: () => ({ env: { PI_DAILY_CAP: "200", PI_MAX_COST_USD: "8.00", PI_DAILY_COST_USD: "25.00", PI_PROVIDER: "openrouter", PI_MODEL: "qwen/qwen3-coder" }, unread: [], hazardLine: null }),
  readNow: async (needs) => ({ canary: false, cooldowns: new Map(needs.refs.map((ref) => [ref, null])), locks: new Map(), windows: [{ jobId: null, leftMs: -2 }] }),
});

/** The server's answer to `input`, as serve composes it (`cli.mjs` `triggerCheck`). */
async function answerOf(input, { role, snapshot, path }) {
  const { result, event } = matchTriggerEvent({ input, triggersPath: path });
  if (result.refusal) return result;
  const reader = readerOf(path);
  return { ...result, never: reader.never(snapshot, role), ...(event !== null ? { meets: await reader.of(event.matched.index, snapshot, { role, event }) } : {}) };
}

/** A whole file judged by the function serve wires (`cli.mjs` `makeTriggersFileCheck`), in the deployment's folder. */
export async function fileAnswerOf(text, { role = "operator", dir } = {}) {
  return makeTriggersFileCheck({ triggersCli, eventCheck, env: { HOME: dir }, dir, platform: "linux", fs: nodeFs, now: () => NOW })(text, { role });
}

/** The page for `role`, drawn by the console's own load, with an answer of each check where one is given. */
export async function eventCheckGolden({ role = "operator", readOnly = false, input = null, file = null, snapshot = snapshotOf(), noFile = false } = {}) {
  const dir = await deployment();
  const path = noFile ? join(dir, "no-such-triggers.json") : join(dir, "triggers.json");
  const data = await loadPageData("trigger-check", {}, { now: () => NOW, fleet: { snapshot: async () => snapshot, parkedCount: async () => 0 }, applies: readerOf(path) }, { role, readOnly });
  if (input !== null) Object.assign(data, { eventCheck: await answerOf(input, { role, snapshot, path }), eventCheckInput: input });
  if (file !== null) {
    const text = typeof file === "function" ? file(dir) : file;
    // The box shows the file with its folders under /srv/pi, where the temp folder stands: a golden is the same on every run.
    Object.assign(data, { fileCheck: await fileAnswerOf(text, { role, dir }), fileCheckText: text.replaceAll(dir, "/srv/pi") });
  }
  const rendered = await renderPage("trigger-check", { query: {}, session: { name: role === "operator" ? "ops" : role === "agent" ? "agent-1" : "watcher", role }, data, readOnly });
  assert.equal(rendered.status, 200);
  const page = String(rendered.html);
  // Never in what the server answers; the box holds the person's own paste, which a browser keeps there and no answer echoes.
  assert.ok(!page.replace(/<textarea\b[^]*?<\/textarea>/g, "").includes("PRIVATE TASK CANARY"), "a task is never in an answer");
  return page;
}

/** A file the worker refuses (a cap above this deployment's), and one every service takes, each beside the deployment's. */
const REFUSED_FILE = (dir) => triggersText(dir, [{ name: "Docs nightly", on: { type: "label", any: ["pi:docs"] }, run: { kind: "github", flow: "docs", maxCostUsd: 9 } }]);
const TAKEN_FILE = (dir) => triggersText(dir, [{ name: "Docs review", on: { type: "label", any: ["pi:docs"] }, run: { kind: "github", flow: "docs" } }]);

export const EVENT_CHECK_DRAW = Object.freeze({
  // The card's story: an issue of acme/billing gets pi:fix-billing, rule 7 takes it, and build3's proxy is down.
  "event-check-match.operator": () => eventCheckGolden({ input: LABEL(["pi:fix-billing"]) }),
  "event-check-match.viewer": () => eventCheckGolden({ role: "viewer", input: LABEL(["pi:fix-billing"]) }),
  // Its quiet window is open now, the proxy up: it would wait, and spend nothing.
  "event-check-wait.operator": () => eventCheckGolden({ input: LABEL(["pi:fix-billing"]), snapshot: snapshotOf({ proxy: "ok", quiet: true }) }),
  // A comment that names rule 6's skill: rule 3 takes it, runs triage, and a task at work would take it as a message.
  "event-check-comment.operator": () => eventCheckGolden({ input: { forge: "github", event: "issue-comment", repository: "acme/api", actor: "write", comment: "@pi triage the failing export", number: 131 }, snapshot: snapshotOf({ proxy: "ok" }) }),
  // An automation that is off would take it.
  "event-check-off.operator": () => eventCheckGolden({ input: LABEL(["pi:fix-api"]) }),
  // Labels no rule names: nothing would start.
  "event-check-none.viewer": () => eventCheckGolden({ role: "viewer", input: LABEL(["needs-review"]) }),
  // A repository the check cannot take, refused before the file is read.
  "event-check-refused.viewer": () => eventCheckGolden({ role: "viewer", input: { forge: "github", event: "issue-comment", repository: "billing", actor: "write", comment: "@pi triage" } }),
  // The deployment has no triggers file: no rule can be judged, and Never takes effect is not known.
  "event-check-no-file.operator": () => eventCheckGolden({ input: LABEL(["pi:fix-billing"]), noFile: true }),
  // A read-only console keeps both checks.
  "event-check-readonly.operator": () => eventCheckGolden({ readOnly: true }),
  // A whole file: one the worker refuses, one every service takes, and one that is not a triggers file at all.
  "event-check-file-refused.operator": () => eventCheckGolden({ file: REFUSED_FILE }),
  "event-check-file-taken.viewer": () => eventCheckGolden({ role: "viewer", file: TAKEN_FILE }),
  "event-check-file-invalid.viewer": () => eventCheckGolden({ role: "viewer", file: '{ "version": 21, "triggers": [ { "on": ' }),
  // A viewer's whole file names a folder the console's host does not have: the worker's folder checks are an operator's.
  "event-check-file-folders.viewer": () => eventCheckGolden({ role: "viewer", file: (dir) => triggersText(dir, [{ name: "Docs folder", on: { type: "cron", id: "docs-folder", pattern: "0 5 * * *" }, run: { kind: "local", folder: "/no/such/dir", flow: "docs", task: "PRIVATE TASK CANARY" } }]) }),
  "event-check-file-folders.operator": () => eventCheckGolden({ file: (dir) => triggersText(dir, [{ name: "Docs folder", on: { type: "cron", id: "docs-folder", pattern: "0 5 * * *" }, run: { kind: "local", folder: "/no/such/dir", flow: "docs", task: "PRIVATE TASK CANARY" } }]) }),
  // A viewer's whole file names a watch source's secret: whether it is set here is an operator's, and asked of nothing.
  "event-check-file-secrets.viewer": () => eventCheckGolden({ role: "viewer", file: (dir) => JSON.stringify({ ...JSON.parse(triggersText(dir, [WATCH])), watchSources: { prod: { verify: "hmac-sha256", secretEnv: "ANY_NAME_A_VIEWER_TYPED", maxPerDay: 10 } } }, null, 2) }),
  // An agent's session: the page, an event's answer, and a whole file's (its readers and counts, never a reason).
  "event-check-agent.viewer": () => eventCheckGolden({ role: "agent", input: LABEL(["pi:fix-billing"]), file: REFUSED_FILE }),
});
export const EVENT_CHECK_PANEL_STATES = Object.freeze(Object.keys(EVENT_CHECK_DRAW));
