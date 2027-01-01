import { HOME_HEALTH } from "./home-health-goldens.mjs";
import { repairedRows } from "../../src/faults-view.mjs";
import { SETUP_DRAW } from "./setup-goldens.mjs";
import { SETUP_TALK_DRAW } from "./setup-talk-goldens.mjs";
import { NETWORK_DRAW, networkReads } from "./network-goldens.mjs";
import { OUTCOMES_DRAW, cannedOutcomes, missedWorld, outcomeWorld, outcomesOver } from "./outcome-goldens.mjs";
import { fleetPayload, missedDelivered } from "./spend-fleet.mjs";
import { noSnapshotFleet, RUNS_PAGE_IN_OUTAGE } from "./no-snapshot.mjs";
import { MODELS_DRAW, MODELS_EDIT_DRAW } from "./models-goldens.mjs";
import { AUTOMATIONS_DRAW } from "./automations-goldens.mjs";
import { POOLS_DRAW, POOL_RUN_DRAW } from "./pools-goldens.mjs";
import { ANSWERER_DRAW, AGENT_WRITES_DRAW } from "./answerer-goldens.mjs";
import { SANDBOX_DRAW } from "./sandbox-goldens.mjs";
import { UPDATES_CANARY_RECORD, UPDATES_DRAW, updatesFacts } from "./updates-goldens.mjs";
import { DEVICES_DRAW } from "./devices-goldens.mjs";
import { WORKSPACE_DRAW } from "./workspace-goldens.mjs";
import { RUN_NO_LIMIT_DRAW, LOADED_DRAW } from "./loaded-goldens.mjs";
import { GETS_CHANGES, GETS_ENTRY, GETS_EXTENSION_OFF, GETS_HOST_ENV, GETS_MCP_JSON, GETS_TOOL_OFF, TRIGGER_GETS_DRAW, asChanged, getsFile, getsHostLoads, triggerGetsPage } from "./trigger-gets-goldens.mjs";
import { LOADED_SAMPLES } from "./loaded-samples.mjs";
import { KEPT_DRAW, drawKept } from "./kept-goldens.mjs";
import { RUN_ENDED_DRAW } from "./run-ended-goldens.mjs";
import { RUN_ACTIONS_DRAW } from "./run-actions-goldens.mjs";
import { RUN_LIVE_DRAW } from "./run-live-goldens.mjs";
import { LOGIN_WAITS_DRAW } from "./login-waits-goldens.mjs";
import { ZERO_TOUCH_DRAW, ZERO_TOUCH_PROJECTS, zeroTouchFixture } from "./zero-touch-goldens.mjs";
import { CONFIGURATION_DRAW } from "./configuration-goldens.mjs";
import { CREDENTIAL_PAGE_GOLDENS } from "./credentials-goldens.mjs";
import { SETTINGS_DRAW } from "./settings-goldens.mjs";
import { TRIGGER_LIST_DRAW } from "./trigger-list-goldens.mjs";
import { EVENT_CHECK_DRAW } from "./event-check-goldens.mjs";
import { MAP_DRAW } from "./automation-map-goldens.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SPEND_DRAW } from "./spend-goldens.mjs";
import { FAULT_DRAW } from "./fault-goldens.mjs";
import { AWAY_ROW, FLEET_DRAW } from "./fleet-goldens.mjs";
import { MESSAGES_FILE, OVERVIEW_PINS, RESIDENTS_DRAW, RESIDENTS_PAIR_FILE } from "./residents-goldens.mjs";
import { RESIDENT_CHANGE_AT } from "../../src/console/panels/resident-edit.mjs";
import { EDIT_CHANGE_AT } from "../../src/console/panels/automation-edit.mjs";
import { EDIT_BAR_AT } from "../../src/console/panels/automation-edit-calm.mjs";
import { barShown, openedLine } from "./edit-lines.mjs";
import { ARTIFACT_DRAW } from "./artifact-goldens.mjs";
import { CHAT_ANSWER_CONV, CHAT_CONV, CHAT_DRAW, chatService } from "./chat-goldens.mjs";
import { MARKS_DRAW } from "./marks-goldens.mjs";
import { ROADMAP_DRAW } from "./roadmap-goldens.mjs";
import { ROADMAP_UPDATE_DRAW } from "./roadmap-update-goldens.mjs";
import { TIMELINE_DRAW } from "./timeline-goldens.mjs";
import { HOURS_DRAW } from "./hours-goldens.mjs";
import { SKILLS_DRAW } from "./skills-goldens.mjs";
import { WATCH_DRAW, drawWatch } from "./watch-goldens.mjs";
import { watchStoreFixture } from "./watch-fixture.mjs";
import { DISPATCHER_DRAW, drawDispatchers } from "./dispatcher-goldens.mjs";
import { dispatchersFixture, WORKFLOW_ID, startsFixture } from "./dispatcher-fixture.mjs";
import { CARD_REASONS, COUNCIL_DRAW } from "./council-goldens.mjs";
import { CAME, COUNCIL_REQUEST_DRAW, WENT_ON, settledBy } from "./council-requests.mjs";
import { LISTS_DRAW } from "./list-goldens.mjs";
import { COUNCIL_FIXTURE, COUNCIL_HOSTS, COUNCIL_REPOSITORIES, COUNCIL_SETTINGS_DRAW, COUNCIL_TRIGGERS, MET, councilOf, councilSettingsPage } from "./council-settings-goldens.mjs";
import { councilStanding } from "../../src/council-view.mjs";
import { councilDrawn } from "../../src/council-words.mjs";
import { parseCouncilSettings } from "@edgehero/pi-dispatch/council-settings";
import { PROJECT_VIEW_DRAW } from "./project-view-goldens.mjs";
import { PROJECT_PAGE_DRAW } from "./project-page-goldens.mjs";
import { PROJECT_KNOWLEDGE_DRAW } from "./project-knowledge-goldens.mjs";
import { PROJECT_PROGRESS_DRAW } from "./project-progress-goldens.mjs";
import { GOALS_DRAW } from "./goals-goldens.mjs";
import { goalsDeps } from "./goal-reads.mjs";
import { SAMPLE as GOALS_SAMPLE } from "./goals-goldens.mjs";
import { ROADMAP_BY_GOAL_DRAW, sampleOf as roadmapSampleOf } from "./roadmap-by-goal-goldens.mjs";
import { CHAT_VIEW_DRAW } from "./chat-proposed-view-goldens.mjs";
import { PAGES as CONSOLE_PAGES } from "../../src/console/pages.mjs";
import { drawProjectViewPreview } from "../../src/console/project-view-page.mjs";
import { CUSTOM_VIEWS, drawViews, PAGES_ON, PROJECT_VIEWS_DRAW, viewsDeps } from "./project-views-page-goldens.mjs";
import { TASKS_DRAW, TASKS_NOW, TASK_GOALS, drawTasks, followedSnapshot, goalDay, tasksSnapshot } from "./task-goldens.mjs";
import { HEAD, SIG, memoryAsks, stopped } from "./follow-up-asks-fixture.mjs";
import { FOLLOW_DRAW, FOLLOW_ENTRY, SHADOW_TOTALS, followEntry, followPage } from "./follow-up-goldens.mjs";
import { NEEDS_DRAW, drawNeeds } from "./needs-goldens.mjs";
import { ASKED, DECISIONS_DRAW, decisionWorld } from "./decision-goldens.mjs";
import { decisionDigest } from "@edgehero/pi-dispatch/roadmap-decisions";
import { ASK, ASK_TEXT, TASK_DRAW, meanwhileSnapshot } from "./task-page-goldens.mjs";
import { NEW_TASK_DRAW } from "./new-task-goldens.mjs";
import { GOAL_BODY, GOAL_DRAW, GOAL_PLAN_OPEN, GOAL_PROJECTS, GOAL_TRIGGERS, roadmapRead as goalRoadmapRead } from "./goal-goldens.mjs";
import { FOLDER_TASK_DRAW } from "./folder-task-goldens.mjs";
import { AUTOMATION_DRAW, ELSEWHERE_HELD_DRAW, ELSEWHERE_HISTORY_DRAW, GRANT, HISTORY_DRAW, HISTORY_RUN, WATCH_FILE, WATCH_ROW, automationTriggersPath, drawAutomation, historySnapshot } from "./automation-page-goldens.mjs";
import { dispatcherFormValues, watchFormValues } from "../../src/watch-learn-forms.mjs";
import { triggersFileFacts } from "@edgehero/pi-dispatch/triggers-file";
import { authoredCron } from "@edgehero/pi-dispatch/schedules";
import { cronFingerprint } from "@edgehero/pi-dispatch/fingerprint";
import { STARTERS_DRAW, STARTERS_ROOT, startersWorld } from "./starters-goldens.mjs";
import { createMergeGrantModeActions } from "../../src/merge-grant-mode.mjs";
import { COUNCIL_SET_DRAW } from "./council-set-goldens.mjs";
import { QUESTION_SET_DRAW } from "./question-set-goldens.mjs";
import { CHANGE_DRAW, CHANGE_PLAN, TAKE_BACK_PLAN } from "./protected-change-goldens.mjs";
import { FINISH, FINISH_DRAW, FINISH_ITEM, finishGot } from "./finish-goldens.mjs";
import { PAUSE_DRAW, PAUSE_Q, paused } from "./pause-goldens.mjs";
import { END_DRAW } from "./end-goldens.mjs";
import { CHAIN_DRAW } from "./chain-goldens.mjs";
import { OVER_DRAW } from "./over-goldens.mjs";
import { MAIN_DRAW } from "./main-check-goldens.mjs";
import { WORK_SET_DRAW } from "./work-set-goldens.mjs";
import { PROJECT_SETTLED, SETTLED, SETTLED_DRAW, SETTLED_ITEM } from "./settled-goldens.mjs";
import { PROJECT_SETTINGS_CONFIRM } from "./project-settings-previews.mjs";
import { PROJECT_SETTINGS_DRAW } from "./project-settings-goldens.mjs";
import { PROJECT_RUNS_DRAW } from "./project-runs-goldens.mjs";
import { ORDERED as TODO_ORDERED, REPORT_PLAN, TICKED as TODO_TICKED, TODO_ACTS_DRAW, TODO_ID, todoRecord, todoRow, todoTexts } from "./todo-acts-goldens.mjs";
import { TODO_ANYWHERE_DRAW } from "./todo-anywhere-goldens.mjs";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeConsoleAudit, readConsoleAudit, verifyConsoleAudit } from "@edgehero/pi-dispatch/console-audit";
import { DEFER_BUCKETS } from "@edgehero/pi-dispatch/defer-reasons";
import { CAPABILITY_GATES } from "@edgehero/pi-dispatch/image-preflight";
import { CRON_ID_MAX, triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { NOW, RESIDENTS } from "../../../launch/fixture-deployment.mjs";
import { SNAPSHOT_TIMEOUT_SENTENCE, actionNamed, confirmAction, previewAction } from "../../src/console/actions.mjs";
import { makeConfirmTickets } from "../../src/console/confirm.mjs";
import { CONFIRM_SLOT_ID, confirmSlotHtml, heldNoteHtml, refusalHtml } from "../../src/console/confirm-view.mjs";
import { barLike } from "./preview-bar.mjs";
import { CONSOLE_SCRIPT } from "../../src/console/script.mjs";
import { Event, fakeTimers, runConsoleScript } from "./script-dom.mjs";
import { originRefusal } from "../../src/console/guards.mjs";
import { html } from "../../src/console/html.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { PERSON_CHANGED } from "../../src/console/server.mjs";
import { errorPage } from "../../src/console/error-pages.mjs";
import { resolveRunPath } from "../../src/console/run-api.mjs";
import { parseRunPath } from "../../src/console/run-path.mjs";
import { restartNoticeOf, restartReasons } from "../../src/console/restart-notice.mjs";
import { ENDED_REASONS } from "../../src/console/session-ends.mjs";
import { LIVE_STATES, loginCodePage, loginPage } from "../../src/console/shell.mjs";
import * as RM from "../../src/read-model.mjs";
import * as WP from "../../src/write-plans.mjs";
import { createTriggerEnvironmentActions } from "../../src/trigger-environment-plans.mjs";
import { createModelRoleActions } from "../../src/model-role-plans.mjs";
import { createFileFormActions } from "../../src/file-forms.mjs";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { fileFormValueDigest } from "../../src/file-form-fields.mjs";
import { createResidentEntryActions, residentEntryDigestOf } from "../../src/resident-plans.mjs";
import { TRIGGER_DRAW, triggerGolden } from "./trigger-goldens.mjs";
import { renderAnswererState } from "./answerer-goldens.mjs";
import { triggerEntryDigest } from "../../src/trigger-edit-core.mjs";
import { tempDir } from "./temp-dir.mjs";

/**
 * The panel goldens (issue #737): the states of a page that the fixture deployment cannot reach, each drawn as a
 * whole page and pinned byte for byte as `admin/test/fixtures/console/panels/<state>.<role>.html`. The confirm slot's
 * bars, the banner after a write, the live notes, the read-only banner, a damaged audit chain, every sign-in notice and
 * the one-time link's states and notices: what a person sees in each, held to the page rules (`assertClean`), to the
 * pull request's diff, and to the width check, which loads every file here as it loads the screens' goldens.
 *
 * DRAWN BY THE REAL CODE, FROM CANNED INPUTS. A page is `pages.mjs` `renderPage` over `loadPageData`'s own result for a
 * canned fleet snapshot (`SNAPSHOT`, one deployment's worth of queues, held and failed jobs, settings and the rest), or
 * `shell.mjs` `loginPage` / `loginCodePage`, or the audit page over a real audit log written by the worker's own writer
 * in a temp directory and read and verified by its own reader and verifier. A bar in the confirm slot is the `html` the
 * real `previewAction` or `confirmAction` answers (the action table, its planners, the ticket store and the audit
 * capture), over fakes for what needs Valkey: the fleet reader's snapshot and switches, the failed jobs' list, a job's
 * data. The banner after a write is the `change` such a confirm answers, drawn by the shell as the session's flash.
 *
 * THE SCRIPT'S PART IS APPLIED AS THE SCRIPT APPLIES IT. The server draws every state the script can switch to, hidden;
 * the script reveals one, sets text and moves the slot. A golden of such a state is the server's page with exactly
 * that done, here, each step asserted to apply exactly once, so a markup change the step no longer matches fails
 * instead of drawing a page the script would never make: the slot taken from the end of `<main>` and put after the
 * card that asked (`script.mjs` `slotAnchor`), opened and filled with the answer's `html`
 * (`fillSlot`) or titled "Previewing: <the button's words>" (`openSlot`); the live pill's class, word and title from
 * `LIVE_STATES` (`mark`); one live note unhidden (`note`); `main.stale` and the time last seen (`since`); the kept-still
 * note as a held panel's first child (`hold`). That the script really does each is `console-client-states.test.mjs`'s
 * job, over the same server markup. A live page's pill is drawn Live (the stream is open while a person previews),
 * except where the pill IS the state; the configuration page is drawn once and has no pill.
 *
 * Pure: no Valkey, no network; the clock is the fixture's instant, injected everywhere, and the audit log's directory
 * comes from the workspace helper.
 */

export const PANELS = fileURLToPath(new URL("../fixtures/console/panels/", import.meta.url));

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Who the pages are drawn for: the screens' goldens' own names. `id` is the session the tickets are bound to. */
const OPERATOR = Object.freeze({ id: "s-panel-goldens-operator", name: "ops", role: "operator" });
const VIEWER = Object.freeze({ id: "s-panel-goldens-viewer", name: "watcher", role: "viewer" });

/** The token's live-stream limit as a console started with no settings has it (`config.mjs`, PI_CONSOLE_MAX_STREAMS). */
const MAX_STREAMS = 4;

/**
 * The restart banner's notice (issue #845): `restart-notice.mjs`'s own answer for a console started on database 16 of a
 * Valkey that refused it, whose deployment `.env` has since named another VALKEY_URL. The readings are what the watch
 * compares, never shown.
 */
const RESTART_NOTICE = restartNoticeOf(restartReasons({
  start: { values: { VALKEY_URL: JSON.stringify(["redis://127.0.0.1:6379/16", "redis://127.0.0.1:6379/16"]), PI_LOGS_DIR: JSON.stringify(["/srv/pi-dispatch/logs", "/srv/pi-dispatch/logs"]) }, problem: null },
  now: { values: { VALKEY_URL: JSON.stringify(["redis://127.0.0.1:6379/2", "redis://127.0.0.1:6379/2"]), PI_LOGS_DIR: JSON.stringify(["/srv/pi-dispatch/logs", "/srv/pi-dispatch/logs"]) }, problem: null },
  refused: [{ db: 16 }, { db: 16 }],
}));

/** The sign-in page's limits as a console started with no settings has them (60 idle minutes, 12 hours). */
const LIMITS = Object.freeze({ idleMinutes: 60, maxHours: 12 });

/**
 * One deployment's fleet snapshot, as the fleet reader's `snapshot()` answers it, read by the fleet and configuration
 * pages: two queues, two running jobs, two held, two failed, two hosts, a schedule, and a configuration of one of
 * everything the forms change. The ids and names are the fixture deployment's style (`launch/fixture-deployment.mjs`).
 */
const SNAPSHOT = Object.freeze({
  queue: { pausedState: false, pausedPartial: false, counts: { waiting: 2, active: 2, delayed: 1, failed: 2 }, workers: 3, queues: 2 },
  queueCounts: [
    { queue: "pi-jobs", paused: false, counts: { waiting: 2, active: 1, delayed: 1, paused: 0, failed: 2 } },
    { queue: "pi-jobs@build3", paused: false, counts: { waiting: 0, active: 1, delayed: 0, paused: 0, failed: 0 } },
  ],
  hostBudgets: [
    { name: "mini1", concurrency: "2", jobs: [{ id: "gh-b3d7", at: NOW - 12 * MIN, o: false }], staleMs: 2000, budgetMemMiB: "off", budgetCpuCenti: "off", waiters: "0", routes: "true" },
    { name: "build3", concurrency: "1", jobs: [{ id: "gh-e802", at: NOW - 5 * MIN, o: false }], staleMs: 4000, budgetMemMiB: "off", budgetCpuCenti: "off", waiters: "0", routes: "true" },
  ],
  active: [{ jobId: "gh-b3d7", queue: "pi-jobs", startedAt: NOW - 12 * MIN, host: "mini1" }, { jobId: "gh-e802", queue: "pi-jobs@build3", startedAt: NOW - 5 * MIN, host: "build3" }],
  held: { rows: [{ jobId: "gh-h41c", target: "acme/web#88", label: "jira", waitedMs: 25 * MIN }, { jobId: "gh-h52d", target: "acme/api#12", label: "jira", waitedMs: 9 * MIN }], more: 0 },
  failed: {
    rows: [
      { jobId: "gh-5d10", attemptsMade: 3, failedReason: "clone failed: remote rejected the token (403)", queue: "pi-jobs", endedAt: NOW - 3 * HOUR },
      { jobId: "gh-7c21", attemptsMade: 2, failedReason: "the container exited 137", queue: "pi-jobs", endedAt: NOW - 50 * MIN },
    ],
    more: 0,
  },
  schedulers: [{ key: "nightly-tidy", name: "local", pattern: "0 3 * * *", next: NOW + 11 * HOUR, overdueMs: 0 }],
  schedulerStalls: {},
  schedulerStallMax: 3,
  doctor: { hosts: [], more: 0 },
  parked: [],
  settings: { overlay: { maxTurns: 30, maxCostUsd: "2" } },
  triggers: { triggers: [{ type: "label", any: ["pi"], forge: "github", repository: "acme/web", flow: "triage" }] },
  pauseWindows: { windows: [{ scope: "*", from: "01:00", to: "02:00" }] },
  scopedLimits: { limits: [{ scope: "acme/web", day: 10 }] },
  projects: { projects: [{ id: "web", members: ["github:acme/web"] }] },
  envelopeSet: false,
  overlayMcp: { servers: [], refused: [], unreadable: null },
  stagedPackages: { stagedAt: null, packages: [] },
  secretProfilesEnv: { names: [], malformed: false, seen: true },
});

/** The settings file the snapshot's overlay was read from, which the setting actions plan against. */
const SETTINGS = Object.freeze({ maxTurns: 30, maxCostUsd: "2" });

/**
 * The failed jobs as the bulk planner lists them (`planFailedBulk`), and each one's queued data as `readJobsData` reads
 * it: the first two with a known model, the third's data unreadable (its reserve unknown), and two more matching past
 * the list (the bulk bar says so).
 */
const FAILED_JOBS = Object.freeze([
  { jobId: "gh-5d10", queue: "pi-jobs", attemptsMade: 3, finishedOn: NOW - 3 * HOUR, target: "acme/api#131" },
  { jobId: "gh-7c21", queue: "pi-jobs", attemptsMade: 2, finishedOn: NOW - 50 * MIN, target: "acme/web#90" },
  { jobId: "gh-8e33", queue: "pi-jobs", attemptsMade: 1, finishedOn: NOW - 20 * MIN, target: "acme/web#91" },
]);
const JOB_DATA = new Map([
  ["gh-5d10", { provider: "anthropic", model: "claude-sonnet-5-5" }],
  ["gh-7c21", { provider: "anthropic", model: "claude-sonnet-5-5" }],
  // Issue #1336: the held job Start now's preview reserves for.
  ["gh-77c2", { provider: "anthropic", model: "claude-sonnet-5-5" }],
]);

/** `planCancelQueued`'s plan for a job that never started, waiting behind build3's busy slot. */
const QUEUED_PLAN = (jobId) => ({
  jobId,
  queue: "pi-jobs@build3",
  state: "delayed",
  held: false,
  attemptsMade: 0,
  stalledCounter: 0,
  kind: "github",
  target: "acme/web#4",
  waiting: { jobId, queue: "pi-jobs@build3", state: "delayed", bucket: "slot", why: "host-slot", known: true, dueAt: NOW + 4 * MIN, untilAt: NOW + 4 * MIN, project: "web", host: "build3", holder: null, endpoint: null, budgetWhy: null, trigger: 0, attempt: null, attempts: null, attemptsMade: 0, stalled: 0, kind: "github", held: null },
});

/** A deterministic ticket source: the ticket never reaches a bar, but a golden must not depend on chance. */
function counter() {
  let n = 0;
  return (size) => {
    n += 1;
    return Buffer.alloc(size, n);
  };
}

/**
 * The action pipeline over the canned deployment: `preview(name, body)` and `confirm(name, ticket)` answer what the
 * console's routes answer (`{ status, body }`, the body the JSON the browser gets), with the real ticket store, the
 * real action table and, for the settings, the real planners over a settings file in a temp directory. `advance(ms)`
 * moves the clock. Audit rows are numbered from 44, so a banner links rows the way a used console's would. `fleet` is
 * laid over the fleet reader's fakes (a kill switch that reaches one Valkey and not the other, say). `rm` is laid the
 * same way over the read model the actions call (the real module, with the failed-job bulk planner, its retry and the
 * held job's cancel canned here): each key it names replaces that function, the real one or the canned one (a queued
 * job's plan and its removal's answer, a re-run's plan and its enqueue).
 */
function actionWorld({ watch = null, dispatchers = null, fleet: fleetOver = {}, rm: rmOver = {}, updates = null, triggerEnvironment = null, modelRoles = null, pins = null, residents = null, chat = null, hostRequests = null, fileForms = null, residentEntries = null, mergeGrantMode = null, starters = null, projects = null, catalogHeld = null, paths: pathsOver = {}, env: envOver = {}, roadmap = null, views = null } = {}) {
  let t = NOW;
  const now = () => t;
  const dir = tempDir("panel-goldens-");
  const paths = { settingsFile: join(dir, "settings.json"), pauseWindowsPath: join(dir, "pause-windows.json"), logsDir: join(dir, "logs"), valkeyUrl: "redis://valkey:6379", ...pathsOver };
  nodeFs.writeFileSync(paths.settingsFile, `${JSON.stringify(SETTINGS, null, 2)}\n`);
  nodeFs.writeFileSync(paths.pauseWindowsPath, `${JSON.stringify(SNAPSHOT.pauseWindows, null, 2)}\n`);
  if (projects !== null) {
    Object.assign(paths, { projectsFile: join(dir, "projects.json"), scopedLimitsPath: join(dir, "scoped-limits.json"), triggersPath: pathsOver.triggersPath ?? null });
    nodeFs.writeFileSync(paths.projectsFile, `${JSON.stringify({ version: 5, projects }, null, 2)}\n`);
  }
  let seq = 43;
  const rm = {
    ...RM,
    planFailedBulk: async () => ({ jobs: FAILED_JOBS.map((j) => ({ ...j })), more: 2, examinedAll: true }),
    retryFailedJobs: async ({ jobs }) => ({ results: jobs.map((j) => (j.jobId === "gh-7c21" ? { jobId: j.jobId, invalid: "it is no longer failed (it was retried elsewhere)" } : { ok: true, jobId: j.jobId, queue: "pi-jobs" })) }),
    cancelHeldJob: async () => ({ ok: true }),
    ...rmOver,
  };
  const fleet = {
    snapshot: async () => SNAPSHOT,
    pause: async () => ({ results: [{ shown: "redis://valkey:6379", res: { ok: true, queues: ["pi-jobs", "pi-jobs@build3"] } }] }),
    // Issue #897: what the real reader answers from its run window, here the snapshot's own rows' `supersededBy`.
    supersededOf: async (jobs) => new Map(jobs.flatMap((j) => {
      const row = (SNAPSHOT.failed?.rows ?? []).find((r) => r.jobId === j.jobId);
      return typeof row?.supersededBy === "string" ? [[j.jobId, row.supersededBy]] : [];
    })),
    ...fleetOver,
  };
  const deps = {
    now,
    log: () => {},
    fs: nodeFs,
    config: { dir },
    tickets: makeConfirmTickets({ now, random: counter() }),
    audit: { append: (row) => ({ ...row, seq: (seq += 1) }) },
    sessions: { setFlash: () => true },
    writePauseWindows: RM.writePauseWindows,
    hub: null,
    // Issue #1191: the console's chat service, which a fleet chat card's ask is held to (the person's own conversation).
    ...(chat ? { chat } : {}),
    actionDeps: { ...(views ?? {}), ...(roadmap ? { roadmap } : {}), ...(watch ? { watch } : {}), ...(dispatchers ? { dispatchers } : {}), ...(mergeGrantMode ? { mergeGrantMode } : {}), ...(starters ? { starters } : {}), ...(hostRequests ? { hostRequests } : {}), ...(fileForms ? { fileForms } : {}), ...(residentEntries ? { residentEntries } : {}), ...(catalogHeld ? { catalogHeld } : {}), ...(pins ? { pins } : {}), ...(residents ? { residents } : {}), ...(updates ? { updates } : {}), ...(triggerEnvironment ? { triggerEnvironment } : {}), ...(modelRoles ? { modelRoles } : {}), rm, plans: WP, paths, fleet, env: { PI_MAX_COST_USD: "2", ...envOver }, readJobsData: async ({ jobs }) => new Map(jobs.filter((j) => JOB_DATA.has(j.jobId)).map((j) => [j.jobId, JOB_DATA.get(j.jobId)])), urlShown: (u) => u, host: "mini1" },
  };
  const ctxOf = (name, step, body) => ({
    deps,
    session: OPERATOR,
    body,
    route: { path: `/api/act/${name}/${step}` },
    record: () => {},
    json: (status, b) => ({ status, body: b }),
    actor: () => ({ name: OPERATOR.name, role: OPERATOR.role, session: "a1b2c3d4e5f6" }),
  });
  const named = (name) => {
    const a = actionNamed(name);
    assert.ok(a, `the action table has ${name}`);
    return a;
  };
  return {
    // `headers`, a request's own (issue #1192: a kept page's ask names its page in one).
    preview: (name, body = {}, headers = null) => previewAction({ ...ctxOf(name, "preview", body), ...(headers ? { req: { headers } } : {}) }, named(name)),
    confirm: (name, ticket) => confirmAction(ctxOf(name, "confirm", { ticket }), named(name)),
    /** Preview then confirm; the confirm's answer. */
    async both(name, body = {}) {
      const p = await this.preview(name, body);
      assert.equal(p.status, 200, `${name} previews: ${JSON.stringify(p.body)}`);
      return this.confirm(name, p.body.ticket);
    },
    advance: (ms) => {
      t += ms;
    },
  };
}

/**
 * The person's change to what a trigger's jobs get, through the real planner and the real action table against a real triggers file,
 * the page's own file: its Confirm, its refusals and its words are the ones a person gets. Which jobs in line it refuses is the one
 * thing a file cannot hold, so that read answers gh-c9e1, the card's job in line.
 */
function getsWorld({ env = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5-5", PI_MAX_COST_USD: "2", ...GETS_HOST_ENV }, inLineLacks = "mcp", entry = GETS_ENTRY, rows = null, hostsRead = { triggersVersion: "2", jobDataVersion: "3" }, questions = null, approvals = null } = {}) {
  const dir = tempDir("panel-goldens-gets-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), projectsFile: null, globalPiDir: join(dir, "overlay") };
  nodeFs.writeFileSync(paths.triggersPath, getsFile(entry));
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  nodeFs.mkdirSync(paths.globalPiDir);
  nodeFs.writeFileSync(join(paths.globalPiDir, "mcp.json"), JSON.stringify(GETS_MCP_JSON));
  const triggerEnvironment = createTriggerEnvironmentActions({ paths, env, now: () => NOW, deploymentDir: dir, readHosts: async () => ({ hosts: ["build3", "mini1", "mini2"].map((name) => ({ name, ...hostsRead })) }), readHostLoads: async () => getsHostLoads(), readRunRecords: async () => [LOADED_SAMPLES.everything()], readSkew: async () => ({ rows: rows ?? [{ jobId: "gh-c9e1", queue: "pi-jobs", field: inLineLacks }], incomplete: false }), ...(questions ? { readQuestionsAsked: async () => questions } : {}), ...(approvals ? { readParkedApprovals: async () => approvals } : {}) });
  return { world: actionWorld({ triggerEnvironment }), body: (change) => ({ index: 2, pageDigest: triggerEntryDigest(entry), ...change }) };
}

/**
 * Issue #1359 row 5: an automation's Edit tab and New automation over the story's file (`automation-page-goldens.mjs`), through the
 * real person's planner and the real action table: a deployment that caps a run at $8.00 and a day at 200 jobs and $25.00, a fleet
 * whose machines read every version, and web#433 in line, refused by a change of what its jobs get.
 */
function editWorld({ file = {} } = {}) {
  const triggersPath = automationTriggersPath(file);
  const paths = { triggersPath, settingsFile: join(dirname(triggersPath), "settings.json") };
  const env = { PI_PROVIDER: "openrouter", PI_MODEL: "qwen/qwen3-coder", PI_MAX_COST_USD: "8.00", PI_DAILY_CAP: "200", PI_DAILY_COST_USD: "25.00", PI_BACKENDS: "local,podman" };
  const triggerEnvironment = createTriggerEnvironmentActions({ paths, env, now: () => NOW, readHosts: async () => ({ hosts: ["mini1", "mini2"].map((name) => ({ name, triggersVersion: "99", jobDataVersion: "99" })) }), readSkew: async () => ({ rows: [{ jobId: "gh-d4f0", queue: "pi-jobs", field: "maxTurns" }], incomplete: false }) });
  const entry = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).triggers[1];
  return { world: actionWorld({ triggerEnvironment }), body: (change) => ({ index: 1, pageDigest: triggerEntryDigest(entry), ...change }) };
}
/** The Edit tab with its Turns line open and No limit ticked, as the person who pressed it has it, the bar saying so. */
function turnsLifted(page) {
  const out = once(openedLine(page, "turns", "no limit, was 60"), 'data-gets-nolimit="maxTurns" form="wae-edit" disabled', 'data-gets-nolimit="maxTurns" checked form="wae-edit" disabled', "its No limit on turns");
  return barShown(out, ["Turns: 60 to no limit."]);
}
/** New automation as its parts were filled before Save: a label rule's name, label and skill, and No limit on turns. */
const NEW_FIELDS = Object.freeze({ kind: "label", forge: "github", labels: ["pi:fix-refund"], flow: "fix", name: "Fix refund issues", maxCostUsd: "3.00", maxTurnsNone: true, progress: true });

/** Issue #1078: trigger 3 with a random pool whose candidates each fit the deployment's cap, for a preview that takes one off. */
const GETS_POOL = Object.freeze(["anthropic/claude-haiku-4-5", "anthropic/claude-sonnet-5-5"]);
const GETS_POOL_ENTRY = Object.freeze({ ...GETS_ENTRY, run: { kind: "github", flow: "fix", models: [...GETS_POOL], modelSelection: { strategy: "random", candidates: [...GETS_POOL] } } });
/** Issue #1140: trigger 3 asking in fresh mode, for a preview that changes its flow. */
const GETS_ASK_ENTRY = Object.freeze({ ...GETS_ENTRY, run: { kind: "github", flow: "fix", awaitInput: true } });
/** Issue #1141: trigger 3 with an approval gate and a job cap its model's first call fits, for a preview that moves the cap. */
const GETS_GATED_ENTRY = Object.freeze({ ...GETS_ENTRY, run: { kind: "github", flow: "fix", resume: true, gates: ["deploy:staging"], maxCostUsd: "1.5" } });

/** The pipeline over a projects file that holds billing with the council's fixture (or with none), and a fleet whose council agreed on 8 of 9 and does nothing now. */
const councilWorld = ({ council = COUNCIL_FIXTURE, stands = null } = {}) => actionWorld({
  projects: [{ id: "billing", members: ["github:acme/billing"], ...(council === null ? {} : { council }) }], paths: { triggersPath: COUNCIL_TRIGGERS },
  fleet: { councilRecord: async () => ({ running: 0, tally: { would: 9, agreed: 8 } }), councilSwitch: { standing: async () => stands, hosts: async () => COUNCIL_HOSTS } },
});
/** The page's form for the fixture's council as the browser sends it, with `over` changed. */
function councilForm(over = {}) {
  const members = Object.fromEntries(COUNCIL_FIXTURE.members.flatMap((m, i) => [[`role-${i + 1}`, m.role], [`model-${i + 1}`, m.model], [`looks-${i + 1}`, m.looksFor]]));
  const may = Object.fromEntries([...COUNCIL_FIXTURE.mandate.classes, ...COUNCIL_FIXTURE.mandate.gates].map((word) => [`may-${word}`, true]));
  const { mode, maxCostUsd, maxMinutes, notes, decisionModel } = COUNCIL_FIXTURE;
  return { project: "billing", whole: "1", drawn: councilDrawn(parseCouncilSettings(COUNCIL_FIXTURE, "council", "x")), mode, rounds: "2", maxCostUsd, dayUsd: "3.00", maxMinutes, notes, decisionModel, ...members, ...may, ...over };
}

// ---- the script's steps, each asserted to apply once -----------------------------------------------------------------

/** The previews of an answer and of an approval, as `console-actions.test.mjs` holds the console to them. */
const ANSWER_PREVIEWS = JSON.parse(nodeFs.readFileSync(new URL("../fixtures/console/answer-previews.json", import.meta.url), "utf8"));

/** `page` with the one `from` replaced by `to`; a `from` found any other number of times fails the golden. */
function once(page, from, to, what) {
  const n = page.split(from).length - 1;
  assert.equal(n, 1, `${what}: the page holds ${JSON.stringify(from.slice(0, 80))} exactly once (it holds it ${n} times)`);
  return page.replace(from, () => to);
}

/** The preview's slot after the Assistant's card of `key`, where the script places it. */
function afterCard(page, key, slot) {
  const at = page.indexOf(`data-chat-key="${key}"`);
  assert.ok(at > 0, `the card ${key}`);
  const end = elementEnd(page, page.lastIndexOf("<div", at), "div");
  return `${page.slice(0, end)}${slot}${page.slice(end)}`;
}

/** Where the element opening at `at` (a `<section>` unless `tag` says another) ends, counting its own kind nested in it. */
function elementEnd(page, at, tag = "section") {
  const re = new RegExp(`<${tag}[\\s>]|</${tag}>`, "g");
  re.lastIndex = at;
  let depth = 0;
  for (let m = re.exec(page); m; m = re.exec(page)) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  throw new Error(`an unclosed ${tag}`);
}

/**
 * The slot opened after panel `id`'s card, as `script.mjs` `openSlot` and `fillSlot` leave it: taken from the end of
 * `<main>`, where the shell draws it closed, and put after the panel (`slotAnchor`), holding `inner` (an answer's `html`, a string), or the previewing skeleton titled for the button
 * that asked. In a panel longer than a screen the slot stands after the part that asked (`data-slot-here`, issue #1357):
 * `here` is that part, `[its tag, words it holds]`, the last of that tag and mark that opens before them. `fold` is the
 * title of the fold the form stands in, drawn open, as the person who pressed its button had it.
 */
/** General with the form a setting's Change opens beside the list (issue #1362). */
const SETTING_ASKED = "change=maxTurns";
function openSlotAfter(page, id, { inner = null, label = null, here = null, fold = null, lift = false, place = false }) {
  const closed = String(confirmSlotHtml());
  let out = once(page, closed, "", "the shell's closed slot");
  if (fold !== null) {
    const title = out.indexOf(`<b>${fold}</b>`, out.indexOf(`id="${id}"`));
    const opens = out.lastIndexOf('<details class="wf-fold"', title);
    assert.ok(title > 0 && opens > 0, `panel ${id} holds the fold ${fold}`);
    out = `${out.slice(0, opens)}<details class="wf-fold" open${out.slice(opens + '<details class="wf-fold"'.length)}`;
  }
  // `place`: the id of a place on the page and not of a panel.
  const head = place ? `<div id="${id}"` : `<section id="${id}" data-panel>`;
  const at = out.indexOf(head);
  assert.ok(at >= 0 && out.indexOf(head, at + 1) < 0, `the page holds panel ${id} once`);
  let end = elementEnd(out, at, place ? "div" : "section");
  // Out of the layout grid the panel stands in, where it says so (`data-slot-after`, `slotAnchor`): after the outermost.
  if (lift) {
    const opens = [...out.slice(0, at).matchAll(/<div class="[^"]*" data-slot-after>/g)].filter((m) => elementEnd(out, m.index, "div") > at);
    assert.ok(opens.length > 0, `panel ${id} stands in a grid marked data-slot-after`);
    end = elementEnd(out, opens[0].index, "div");
  }
  if (here !== null) {
    const [tag, words] = here;
    const held = out.indexOf(words, at);
    const opens = [...out.slice(at, held).matchAll(new RegExp(`<${tag}\\b[^>]* data-slot-here[^>]*>`, "g"))].at(-1);
    assert.ok(held >= 0 && held < end && opens !== undefined, `panel ${id} holds a part that asks with ${words}`);
    end = elementEnd(out, at + opens.index, tag);
  }
  let slot;
  if (inner === null) {
    slot = once(String(confirmSlotHtml({ open: true })), "<span data-slot-title>Previewing</span>", String(html`<span data-slot-title>Previewing: ${label}</span>`), "the skeleton's title");
  } else {
    // The answer's html is a string, as the browser gets it in the JSON, and the script sets it as the slot's inner
    // HTML: so it goes in as those bytes, inside the slot the server drew (opened), never through `html` again.
    const empty = String(confirmSlotHtml({ open: true, inner: html`` }));
    assert.ok(empty.endsWith("></div>"), "the slot closes right after its opening tag when it holds nothing");
    slot = `${empty.slice(0, -"</div>".length)}${inner}</div>`;
  }
  return `${out.slice(0, end)}${slot}${out.slice(end)}`;
}

/** The live pill in `state` (`LIVE_STATES`), as `script.mjs` `mark` sets it: its classes, its word and its title. */
function markLive(page, state) {
  const tag = /<span id="live-status" class="[^"]*" role="status" aria-live="polite"(?: title="[^"]*")?( data-unread)?>/.exec(page);
  assert.ok(tag, "the page draws the live pill");
  // A page the server drew over a failed read (`data-unread`) is never marked Live by the script: an open stream there
  // is `held` (issue #962).
  const unread = tag[1] !== undefined;
  const st = LIVE_STATES[unread && state === "on" ? "held" : state];
  assert.ok(st && state !== "start", `a live state the script sets: ${state}`);
  let out = once(page, tag[0], String(html`<span id="live-status" class="${st.cls}" role="status" aria-live="polite"${st.title ? html` title="${st.title}"` : null}${unread ? html` data-unread` : null}>`), "the live pill");
  out = once(out, `<span data-live-word>${LIVE_STATES.start.word}</span>`, String(html`<span data-live-word>${st.word}</span>`), "the live word");
  return out;
}

/** One live note shown (`script.mjs` `note`): its box's `hidden` taken off. */
function showNote(page, state) {
  return once(page, `<div data-live-note="${state}" hidden>`, `<div data-live-note="${state}">`, `the ${state} note`);
}

/** The page shown as last seen (`script.mjs`'s stale handler and `since`): `main.stale`, the note, the time it was seen. */
function showStale(page, since) {
  const iso = new Date(since).toISOString();
  // The script adds the class with classList, so it joins the one shell's own (`wf-main`, issue #1356).
  let out = once(page, '<main id="main" class="wf-main" tabindex="-1">', '<main id="main" class="wf-main stale" tabindex="-1">', "main");
  out = once(out, "<time data-since data-time=\"exact\"></time>", String(html`<time data-since data-time="exact" datetime="${iso}">${iso.slice(0, 16).replace("T", " ")} UTC</time>`), "the stale note's time");
  return showNote(out, "stale");
}

/**
 * The `other` sign-in notice's sentence, as `script.mjs` `showOnly` sets it: the server's own `error`, through
 * `textContent` (here escaped, as text is), in the notice's one `[data-notice-text]`.
 */
function noticeText(page, sentence) {
  return once(page, "<span data-notice-text></span>", String(html`<span data-notice-text>${sentence}</span>`), "the other notice's text");
}

/**
 * A refusal no notice names, with the server's own sentence: the 403 a sign-in gets when its Origin is not the
 * console's (a proxy that rewrites the Host, say), drawn by the real guard.
 */
const OTHER_REFUSAL = originRefusal({ host: "127.0.0.1:4790", origin: "http://localhost:4790" });

/** The kept-still note as panel `id`'s first child (`script.mjs` `hold`, a copy of the shell's template). */
function holdPanel(page, id) {
  const head = `<section id="${id}" data-panel>`;
  return once(page, head, `${head}${heldNoteHtml()}`, `panel ${id}`);
}

// ---- the pages ---------------------------------------------------------------------------------------------------------

/** Page `name` (fleet or config) over the canned snapshot, as serve draws it for `session`, as a string. */
async function screen(name, { session = OPERATOR, readOnly = false, flash = null, restart = null, query = "" } = {}) {
  const parsed = parsePageQuery(name, new URLSearchParams(query));
  const data = await loadPageData(name, parsed.query, { fleet: { snapshot: async () => SNAPSHOT }, now: () => NOW });
  const ctx = { query: parsed.query, session: { name: session.name, role: session.role }, data, readOnly, theme: null, flash, maxStreams: MAX_STREAMS, ...(restart ? { restart } : {}) };
  const page = await renderPage(name, ctx);
  assert.equal(page.status, 200, name);
  // The panels the page holds are what the stream would send: a state golden starts from a page the hub agrees with.
  for (const { id, html: inner } of await pagePanels(name, ctx)) assert.ok(String(page.html).includes(`id="${id}" data-panel>${inner}</`), `${name}: panel ${id}`);
  return String(page.html);
}

/** The fleet page as an operator sees it with the stream open. */
/** The Jobs page, where the queues' lists and Pause everything stand (issue #1361). */
const jobsLive = async (opts) => markLive(await screen("jobs", opts), "on");

/** A slot answer's `html`, from a `{ status, body }` the pipeline answered with the status expected. */
/**
 * Issue #1359: the slot opened inside the place a form names (`data-slot-to`, the script's `slotAnchor`): an always-on automation's
 * Edit tab, whose change stands in its right column. `at` is that place's own markup, which the slot follows.
 */
function openSlotIn(page, at, inner) {
  const out = once(page, String(confirmSlotHtml()), "", "the shell's closed slot");
  const empty = String(confirmSlotHtml({ open: true, inner: html`` }));
  return once(out, at, `${at}${empty.slice(0, -"</div>".length)}${inner}</div>`, "the place the form names");
}

function answerHtml(answer, status, what) {
  assert.equal(answer.status, status, `${what}: ${JSON.stringify(answer.body).slice(0, 300)}`);
  assert.equal(typeof answer.body.html, "string", `${what} answers html`);
  return answer.body.html;
}

/**
 * An audit log in a temp directory, written by the worker's own writer: `rows` rows a minute apart, the last at the
 * fixture's instant, then `tamper(lines)` over the file's lines. Returns the page's deps, as serve wires them (`cli.mjs`
 * `pageDeps`): the reader asked for places, the verifier for its last good row, stamped with the fixture's instant.
 */
function auditDeps({ rows, tamper = (lines) => lines, fleet = {} }) {
  const logsDir = tempDir("panel-goldens-audit-");
  const actions = [
    { actor: { name: "console", role: "operator", session: null }, action: "serve-started", outcome: "ok" },
    { actor: { name: "ops", role: "operator", session: "a1b2c3d4" }, action: "login", outcome: "ok" },
    { actor: { name: "ops", role: "operator", session: "a1b2c3d4" }, action: "write", kind: "setting-set", target: "settings.json", outcome: "ok", beforeDigest: "0".repeat(64), afterDigest: "1".repeat(64), ticket: "abcdef012345" },
    { actor: { name: "anonymous", role: "none", session: null }, action: "login-failed", target: "/login", outcome: "refused", reason: "no token matched" },
    { actor: { name: "ops", role: "operator", session: "a1b2c3d4" }, action: "write", kind: "fleet-pause", target: "fleet", outcome: "ok", ticket: "bcdef0123456" },
    { actor: { name: "ops", role: "operator", session: "a1b2c3d4" }, action: "write", kind: "fleet-resume", target: "fleet", outcome: "ok", count: 2, ticket: "cdef01234567" },
  ];
  assert.ok(rows <= actions.length);
  for (let i = 0; i < rows; i++) makeConsoleAudit({ logsDir, now: () => NOW - (rows - 1 - i) * MIN, alive: () => true }).append(actions[i]);
  const file = join(logsDir, "console-audit", `${new Date(NOW).toISOString().slice(0, 7)}.jsonl`);
  const lines = nodeFs.readFileSync(file, "utf8").replace(/\n$/, "").split("\n");
  nodeFs.writeFileSync(file, `${tamper(lines).join("\n")}\n`);
  return {
    audit: ({ limit, before, positions }) => readConsoleAudit({ logsDir, limit, before, positions }),
    auditVerify: () => ({ ...verifyConsoleAudit({ logsDir, withLast: true }), checkedAt: NOW }),
    fleet: { parkedCount: async () => 0, ...fleet },
    now: () => NOW,
  };
}

/**
 * Issue #1382: what the workers of the WorkAuditLogCalm card copied to Valkey, as the fleet reader answers it: mini2 keeps triage,
 * mini1 ops-desk, build3 has been silent for two hours and older1 runs a release that copies nothing.
 */
function auditMachinesFleet() {
  const sent = "a".repeat(32);
  const answer = "b".repeat(32);
  const digest = "d".repeat(64);
  const row = (min, host, event, name, more = {}) => ({ at: new Date(NOW - min * MIN).toISOString(), host, event, name, ...more });
  const kept = {
    mini2: [
      row(2, "mini2", "item-read", "triage", { segment: 42, item: "github:acme/api#171" }),
      row(9, "mini2", "message-delivered", "triage", { kind: "resident", peer: "ops-desk", message: answer, digest }),
      row(15, "mini2", "message-sent", "triage", { kind: "resident", peer: "ops-desk", message: sent, digest }),
      row(43, "mini2", "start", "triage", { segment: 42 }),
      row(116, "mini2", "item-read-refused", "triage", { segment: 41, item: "github:acme/billing#270", reason: "not-in-feed" }),
    ],
    mini1: [
      row(10, "mini1", "message-replied", "ops-desk", { kind: "resident", peer: "triage", message: answer, digest }),
      row(14, "mini1", "message-delivered", "ops-desk", { kind: "resident", peer: "triage", message: sent, digest }),
      row(17, "mini1", "stop", "ops-desk", { segment: 7, reason: "crash-loop" }),
    ],
    build3: [row(213, "build3", "renewal", "docs-bot", { generation: 3 })],
  };
  return {
    residentAuditHosts: async () => ({ machines: [{ machine: "build3", at: NOW - 120 * MIN, days: 35, silent: true }, { machine: "mini1", at: NOW - 4000, days: 35, silent: false }, { machine: "mini2", at: NOW - 4000, days: 35, silent: false }] }),
    residentAuditRows: async (machine, { limit, match }) => ({ rows: kept[machine].filter(match).slice(0, limit).map((r, i) => ({ place: `2026-10:${String(9000 - i * 100).padStart(12, "0")}`, row: r })), more: false, from: null }),
    workersAtWork: async () => ["build3", "mini1", "mini2", "older1"],
    residentMessageLinks: async (id) => (id === sent ? { replyTo: null, answerId: answer } : { replyTo: sent, answerId: null }),
  };
}

/**
 * The row at `index` with its link to the row before it rewritten, its JSON still a row: the verifier names that row
 * (its `prev` no longer matches), so the row the page marks damaged is the one that was changed. (A changed field
 * would break the NEXT row's link instead, and the page would then mark that one: the log's named residual.)
 */
function relink(lines, index) {
  const row = JSON.parse(lines[index]);
  return lines.map((l, i) => (i === index ? JSON.stringify({ ...row, prev: "f".repeat(64) }) : l));
}

/**
 * The lines with `rows` appended, each linked to the line before it as the writer links them (seq one more, prev the
 * sha256 of that line), at the fixture's instant: rows a newer console wrote (issue #761), whose action or outcome this
 * console's writer would refuse to write.
 */
function appendLinked(lines, rows) {
  const out = [...lines];
  for (const extra of rows) {
    const last = out.at(-1);
    out.push(JSON.stringify({ at: new Date(NOW).toISOString(), seq: JSON.parse(last).seq + 1, prev: createHash("sha256").update(last).digest("hex"), ...extra }));
  }
  return out;
}

/** The audit page an operator opens over `deps`. */
async function auditPage(deps, query = "") {
  const parsed = parsePageQuery("audit", query);
  const data = await loadPageData("audit", parsed.query, deps);
  const page = await renderPage("audit", { query: parsed.query, session: { name: OPERATOR.name, role: OPERATOR.role }, data, readOnly: false, theme: null, maxStreams: MAX_STREAMS });
  assert.equal(page.status, 200);
  return String(page.html);
}

// ---- the runs, parked and run-not-found states ----------------------------------------------------------------------

/** A run record as the history holds one, ISO times, a priced model and a reserve, `over` setting what it is about. */
const record = (over) => ({
  jobId: "gh-0000", kind: "github", target: "acme/web#1", project: "web", host: "mini1", backend: "podman", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5",
  outcome: "completed", reason: null, startedAt: new Date(NOW - 40 * MIN).toISOString(), endedAt: new Date(NOW - 20 * MIN).toISOString(),
  tokens: { input: 900, output: 300, total: 1200, cost: 0.11 }, dollars: { reservedMicros: 2_000_000 }, parentJobId: null, ...over,
});

/** The runs a runs state shows: a completed one, a refusal with its reason, a failure with none, one cancelled. */
const RUNS_PAGE_RUNS = Object.freeze([
  record({ jobId: "gh-9575", target: "acme/web#490" }),
  record({ jobId: "gh-e9a0", target: "acme/billing#295", project: "billing", host: null, outcome: "policy", reason: "scope-cap", tokens: null, dollars: null }),
  record({ jobId: "gh-f0c2", target: "acme/web#433", outcome: "failed", reason: null, endedAt: new Date(NOW - 26 * HOUR).toISOString(), startedAt: new Date(NOW - 26 * HOUR - 4 * MIN).toISOString() }),
  record({ jobId: "gh-4a7e", target: "acme/billing#290", project: "billing", host: "build3", outcome: "policy", reason: "operator-cancel", endedAt: new Date(NOW - 27 * HOUR).toISOString(), startedAt: new Date(NOW - 27 * HOUR - 20 * MIN).toISOString() }),
]);

/** Issue #1360: rows with all a row may hold: a named automation's run, one short of its flow, a set of questions, long names. */
const RUNS_FULL = Object.freeze([
  record({ jobId: "gh-9575", target: "acme/web#490", triggerIndex: 0, triggerType: "label", eventType: "label" }),
  record({ jobId: "gh-9576", target: "acme/web#491", note: "Completed, without its flow" }),
  record({ jobId: `gh-${"1b2c3d4e-5f60-4718-9a0b-c1d2e3f4a5b6"}-r2`, target: `acme/${"repository-with-a-long-name-".repeat(3)}x#1234`, project: "project-with-a-long-name", host: "a-host-with-a-name-of-sixty-four-characters-that-has-to-break-ok", flow: "a-flow-with-a-long-name-of-its-own", model: "claude-sonnet-5-5-with-a-long-snapshot-name-20261008" }),
  record({ jobId: "gh-2f6a", target: "acme/api#131", project: "api", outcome: "completed", reason: "awaiting-input", request: { priority: "high", blocks: 0, choices: 2, details: 0, links: 0, questions: 3 } }),
]);

/** The last 24 hours as the fleet reader's `runsWindow` answers them for `RUNS_PAGE_RUNS`. */
const RUNS_WINDOW = Object.freeze({
  at: NOW, floor: false, partial: false,
  byOutcome: { completed: 1, refused: 1, failed: 0, "awaiting-input": 0, cancelled: 0, other: 0 },
  byProject: [
    { project: "billing", count: 1, byOutcome: { completed: 0, refused: 1, failed: 0, "awaiting-input": 0, cancelled: 0, other: 0 }, spentMicros: 0, unpriced: 0 },
    { project: "web", count: 1, byOutcome: { completed: 1, refused: 0, failed: 0, "awaiting-input": 0, cancelled: 0, other: 0 }, spentMicros: 110_000, unpriced: 0 },
  ],
  projectsMore: false, byReason: { "scope-cap": 1 },
  values: { kind: ["github"], flow: ["fix"], trigger: [], host: ["mini1"], backend: ["podman"], model: ["claude-sonnet-5-5"] },
  spentMicros: 110_000, unpriced: 0,
});

/** The runs page with the stream open, over a fleet whose runs reads answer `page` and `window`. */
async function runsLive({ page = { runs: RUNS_PAGE_RUNS, mirror: "ok", next: null }, window = RUNS_WINDOW, session = OPERATOR, query = "", asks = () => {}, triggers = [], readOnly = false, outcomes = cannedOutcomes, unchanged = [] } = {}) {
  const parsed = parsePageQuery("runs", query);
  assert.ok(parsed.query, parsed.refusal);
  const fleet = {
    runsPage: async () => {
      if (page instanceof Error) throw page;
      return page;
    },
    runsWindow: async () => window,
    runTriggerNames: () => triggers,
    parkedCount: async () => 1,
    outcome: { unchanged: async (ids) => new Set(ids.filter((id) => unchanged.includes(id))) },
  };
  // Issue #1360: Zero touch's groups beside the runs, `asks` changing the report's fixture, or null where it threw.
  const zeroTouch = async () => {
    if (asks === null) throw new Error("ECONNREFUSED");
    const report = zeroTouchFixture(NOW);
    asks(report);
    return { ...report, windowDays: 7 };
  };
  const data = await loadPageData("runs", parsed.query, { fleet, now: () => NOW, zeroTouch, outcomes, projects: () => ZERO_TOUCH_PROJECTS }, { role: session.role });
  const ctx = { query: parsed.query, session: { name: session.name, role: session.role }, data, readOnly, theme: null, flash: null, maxStreams: MAX_STREAMS };
  const out = await renderPage("runs", ctx);
  assert.equal(out.status, 200);
  for (const { id, html: inner } of await pagePanels("runs", ctx)) assert.ok(String(out.html).includes(`id="${id}" data-panel>${inner}</`), `runs: panel ${id}`);
  return markLive(String(out.html), "on");
}

/** Issue #917: a fresh-mode owner decision a review asked, as the run record names it and as its question record reads. */
const QUESTION_ID = "f".repeat(64);
const QUESTION_ASKED = Object.freeze({ id: QUESTION_ID, generation: 2, role: "ask", mode: "fresh", cue: "owner-decision" });
const QUESTION_VIEW = Object.freeze({ id: QUESTION_ID, state: "open", mode: "fresh", cue: "owner-decision", cueWords: "Awaiting owner decision", options: "approve-decline", askCount: 2, generation: 2, askedRunId: "gh-pulse", askedAt: NOW - 26 * MIN, firstAskedAt: NOW - 90 * MIN, expiresAt: NOW + 30 * 24 * HOUR, kind: "github", target: "acme/web#1360", flow: "review" });
/**
 * Issue #1165: a choice question, as the snapshot carries it (its keys alone) and with the labels an operator's load reads.
 * One label holds markup, which every surface draws as text.
 */
const CHOICE_VIEW = Object.freeze({ cue: "decision", cueWords: "Awaiting decision", options: "choice", choiceKeys: ["fix", "review", "skip"], askCount: 1, generation: 1 });
/** Issue #1238: an approval request's named choices beside Approve and Decline, as an operator's load reads them. */
const APPROVAL_CHOICES = Object.freeze([{ key: "ship-what-works", label: "Ship <what> works", effect: "Opens the pull request with the 2 commits and files checkout on its own." }, { key: "wait-for-ci", label: "Wait for CI" }]);
const CHOICE_LABELS = Object.freeze([{ key: "fix", label: "Fix it now" }, { key: "review", label: "Ask for a <review>" }, { key: "skip", label: "Leave it" }]);
/** The fresh question's own row on the Parked page and Needs you, as `readParkedRuns` adds it. */
const questionRow = (over = {}) => ({ jobId: "gh-pulse", kind: "github", target: "acme/web#1360", project: "web", parkedAt: NOW - 26 * MIN, ageMs: 26 * MIN, answered: false, chainCount: null, answering: false, question: { ...QUESTION_VIEW, ...over } });


/**
 * Issue #1166: a resident's open question on the Parked page and Needs you, as `readParkedRuns` adds it: no target, run or
 * project, its resident named. A choice question; its words and labels are what an operator's load reads.
 */
const RESIDENT_QUESTION_ID = "e".repeat(64);
/** Issue #1462: what triage asks on its page (the WorkNeedsYou card's sample), as the operator-only read of its words returns it. */
const RESIDENT_QUESTION_WORDS = "New issues about the export page: should I label them for api, or for web?";
/** A fleet over `snapshot` whose question read answers triage's words for the ids it is asked, and nothing else. */
const residentAsksFleet = (snapshot) => ({ snapshot: async () => snapshot, questionChoices: async (ids) => ({ choices: {}, words: ids.includes(RESIDENT_QUESTION_ID) ? { [RESIDENT_QUESTION_ID]: { text: RESIDENT_QUESTION_WORDS, item: null } } : {} }) });
/**
 * Issue #1495: triage's question as the WorkHomeCalm card draws an item, on the task it asks on (acme/api#140, project api):
 * its request (In short, High, pi suggests, Blocks, its folds) and its three choices, each a button that opens a preview.
 */
const RESIDENT_REQUEST = Object.freeze({
  summary: "Two reports name the export page. One reads as a bug (a stack trace), one as a wish for a CSV button.",
  priority: "high",
  blocks: [{ ref: "#141", why: "the labeler waits for the same queue", kind: "item" }],
  effects: { fix: "A fix job starts on it tonight.", review: "A review job reads it first, then asks again.", skip: "Nothing runs; it stays unlabelled." },
  recommendation: { choice: "fix", sure: "likely", why: "The first report has a stack trace from the export handler." },
  details: [{ title: "The two reports", body: "#140: the export fails for accounts with more than 10,000 rows.\n#141: please add a CSV button." }],
  links: [{ label: "acme/api#140", url: "https://github.com/acme/api/issues/140" }],
});
const RESIDENT_CHOICES = Object.freeze([{ key: "fix", label: "Queue a fix" }, { key: "review", label: "Queue a review" }, { key: "skip", label: "Leave it" }]);
const residentRequestFleet = (snapshot) => ({
  snapshot: async () => snapshot,
  questionChoices: async (ids) => ({ choices: ids.includes(RESIDENT_QUESTION_ID) ? { [RESIDENT_QUESTION_ID]: RESIDENT_CHOICES } : {}, words: ids.includes(RESIDENT_QUESTION_ID) ? { [RESIDENT_QUESTION_ID]: { text: RESIDENT_QUESTION_WORDS, item: "github:acme/api#140", request: RESIDENT_REQUEST } } : {} }),
  workTitles: async (items) => ({ titles: Object.fromEntries(items.filter((i) => i === "github:acme/api#140").map((i) => [i, "Export page fails for large accounts"])) }),
});
const residentRequestSnapshot = () => {
  const base = overviewSnapshot();
  const card = { item: "github:acme/api#140", lane: "you", since: NOW - 12 * MIN, project: "api", asks: [], questions: [RESIDENT_QUESTION_ID] };
  return overviewSnapshot({
    parked: [residentQuestionRow({ askedAt: at(15, 32) }), ...base.parked].map((p) => (p.resident === "triage" ? { ...p, request: { priority: "high", blocks: 1, choices: 3, details: 1, links: 1 } } : p)),
    work: { ...base.work, lanes: { ...base.work.lanes, you: { ...base.work.lanes.you, count: 1, refs: ["github:acme/api#140"], oldestSince: NOW - 12 * MIN } }, cards: { ...Object.fromEntries(["line", "work", "you", "review", "merge", "done"].map((lane) => [lane, []])), you: [card] } },
  });
};
const residentQuestionRow = (over = {}) => ({ target: null, kind: null, jobId: null, resident: "triage", project: null, parkedAt: NOW - 12 * MIN, ageMs: 12 * MIN, answered: false, chainCount: null, question: { id: RESIDENT_QUESTION_ID, state: "open", resident: "triage", runs: [], mode: "page", cue: "decision", cueWords: "Awaiting decision", options: "choice", choiceKeys: ["fix", "review", "skip"], askCount: 1, generation: 1, askedRunId: "d".repeat(64), askedAt: NOW - 12 * MIN, firstAskedAt: NOW - 12 * MIN, expiresAt: NOW + 30 * 24 * HOUR, ...over } });

/** A run id in no history, no queue, no transcript and no progress: the run-not-found page. */
async function runNotFoundPage(session) {
  const parsed = parsePageQuery("run", "id=gh-7777");
  // Each place a run is kept answers its own none (pages.mjs `runNotFound`): the record, the whole queue lookup, the
  // stream and the progress key.
  const fleet = { runById: async () => ({ missing: true }), jobStatus: async () => ({ found: false }), transcriptMeta: async () => ({ exists: false }), progress: async () => ({ absent: true }), progressOfRun: async () => ({ progress: { absent: true }, continues: false, continuesAs: null }), parkedCount: async () => 0 };
  const data = await loadPageData("run", parsed.query, { fleet, now: () => NOW });
  const out = await renderPage("run", { query: parsed.query, session: { name: session.name, role: session.role }, data, readOnly: false, theme: null, flash: null, maxStreams: MAX_STREAMS });
  assert.equal(out.status, 404);
  return String(out.html);
}

/**
 * A short link (issue #882) no run answers, as `server.mjs` `getRunPath` draws it: the link read by `parseRunPath`, the
 * fleet asked by `resolveRunPath` (a whole queue scan with no job on it, and a history with no run on it), and the run
 * page's not-found page with the link's target in its search, 404; or, with a queue that could not be read, the same
 * card saying so, 503.
 */
async function runPathNotFoundPage(session, { queue = { byKey: new Map(), complete: true, tooMany: false } } = {}) {
  const parsed = parseRunPath("/run/acme/web/999");
  const fleet = { runsPage: async () => ({ runs: [], next: null, mirror: "ok", truncated: false }), pendingOnTargets: async () => queue };
  const got = await resolveRunPath(fleet, parsed.target);
  assert.ok(got.absent || got.untold, "no run answers the link");
  const out = errorPage({ kind: "no-run", status: got.absent ? 404 : 503, target: parsed.target, session: { name: session.name, role: session.role }, theme: null, readOnly: false, restart: null });
  assert.equal(out.status, got.absent ? 404 : 503);
  return String(out.html);
}

/** The fleet with `n` host queues, every one paused: more than a switch's sentence names. */
function manyPausedSnapshot(n) {
  const queues = Array.from({ length: n }, (_, i) => `pi-jobs@host${String(i + 1).padStart(2, "0")}`);
  return { ...SNAPSHOT, queueCounts: [{ queue: "pi-jobs", paused: true, counts: { paused: 1, waiting: 0 } }, ...queues.map((queue) => ({ queue, paused: true, counts: { paused: 1, waiting: 0 } }))], switchTotal: n + 1, switchTruncated: false, switchIncomplete: null };
}

// ---- the overview's states ---------------------------------------------------------------------------------------------

/** An instant of the fixture's day, `hh:mm` UTC. */
const at = (hh, mm) => Date.UTC(2026, 9, 8, hh, mm, 0);

/**
 * The day's runs the overview's states draw (issue #737), as the fleet reader's `runsDay` rebuilds them: the
 * OverviewScreen card's own, around the fixture's instant. `CALM_RUNS` are the completed ones; the problem state adds a
 * failure, a refusal, a parked question and the cancelled run whose container still holds a build3 slot.
 */
const CALM_RUNS = Object.freeze([
  { jobId: "gh-9575", kind: "github", target: "acme/web#490", project: "web", host: "mini1", outcome: "completed", reason: null, startedAt: at(14, 35), endedAt: at(14, 57) },
  { jobId: "gh-0b11", kind: "github", target: "acme/web#486", project: "web", host: "mini1", outcome: "completed", reason: null, startedAt: at(13, 22), endedAt: at(13, 40) },
  { jobId: "gh-0b12", kind: "github", target: "acme/web#487", project: "web", host: "mini2", outcome: "completed", reason: null, startedAt: at(13, 51), endedAt: at(14, 8) },
  { jobId: "gh-03a9", kind: "github", target: "acme/api#118", project: "api", host: "mini2", outcome: "completed", reason: null, startedAt: at(14, 20), endedAt: at(14, 41) },
  { jobId: "gh-ebd7", kind: "github", target: "acme/billing#288", project: "billing", host: "build3", outcome: "completed", reason: null, startedAt: at(14, 18), endedAt: at(14, 44) },
  { jobId: "gh-0b13", kind: "github", target: "acme/billing#286", project: "billing", host: "build3", outcome: "completed", reason: null, startedAt: at(13, 25), endedAt: at(13, 38) },
].map((r) => Object.freeze({ ...r, parentJobId: null })));
const PROBLEM_RUNS = Object.freeze([
  ...CALM_RUNS,
  { jobId: "gh-f0c2", kind: "github", target: "acme/web#433", project: "web", host: "mini1", outcome: "failed", reason: null, startedAt: at(15, 6), endedAt: at(15, 10), parentJobId: null },
  { jobId: "gh-2f6a", kind: "github", target: "acme/api#131", project: "api", host: "mini1", outcome: "completed", reason: "awaiting-input", startedAt: at(14, 52), endedAt: at(15, 13), parentJobId: null },
  { jobId: "gh-e9a0", kind: "github", target: "acme/billing#295", project: "billing", host: null, outcome: "policy", reason: "scope-cap", startedAt: at(15, 2), endedAt: at(15, 2), parentJobId: null },
  { jobId: "gh-4a7e", kind: "github", target: "acme/billing#290", project: "billing", host: "build3", outcome: "cancelled", reason: "cancelled", startedAt: at(10, 39), endedAt: at(10, 59), parentJobId: null },
]);

/** A waiting row as `readWaiting` answers it, every field present; `over` sets what the row is about. */
const waitRow = (over) => ({ queue: "pi-jobs", state: "delayed", bucket: "none", why: null, known: false, dueAt: NOW + 5_000, queuedAt: NOW - 10 * MIN, recordedAt: NOW, untilAt: null, project: null, projectFrom: null, host: null, holder: null, endpoint: null, budgetWhy: null, trigger: null, attempt: null, attempts: null, attemptsMade: 0, stalled: 0, kind: "github", recovery: false, schedulerNext: false, held: null, ...over });

/**
 * The jobs in line of each kind of wait, each a list of rows; the waitlist states draw one each. The kinds are the
 * worker leaf's `DEFER_BUCKETS`, never a list of this file's: a bucket the leaf gains with no rows here fails as this
 * module loads, naming it, so its waitlist state is drawn the day it exists rather than silently missing.
 */
const WAITING_BY_BUCKET = Object.freeze({
  slot: [
    waitRow({ jobId: "gh-c9e1", bucket: "slot", why: "host-slot", known: true, project: "billing", projectFrom: "record", host: "build3", queuedAt: NOW - 3 * MIN }),
    waitRow({ jobId: "gh-c9e2", bucket: "slot", why: "scope-repo", known: true, project: "web", projectFrom: "record", host: "mini1", queuedAt: NOW - 2 * MIN }),
    // Issue #1338: a size no slot on build3 takes, with the numbers the worker recorded.
    waitRow({ jobId: "gh-c9e3", bucket: "slot", why: "size-never-fits", known: true, project: "billing", projectFrom: "record", host: "build3", memMiB: 8192, cpuCenti: 200, fit: "memory", fitBy: "host", fitLimit: 4096, queuedAt: NOW - MIN }),
  ],
  run: [
    waitRow({ jobId: "gh-d4f0", bucket: "run", why: "chained", known: true, project: "web", projectFrom: "record", host: "mini1", holder: "gh-b3d7", queuedAt: NOW - 6 * MIN }),
    waitRow({ jobId: "gh-e802.r1", bucket: "run", why: "recovery-wait", known: true, project: "billing", projectFrom: "record", host: "build3", holder: "gh-e802", recovery: true, dueAt: NOW + 30_000, untilAt: NOW + 30_000, queuedAt: NOW - MIN }),
  ],
  check: [
    waitRow({ jobId: "gh-77c1", bucket: "check", why: "wait-after", known: true, project: "web", projectFrom: "record", host: "mini1", trigger: 2, dueAt: Date.UTC(2026, 9, 9, 7), untilAt: Date.UTC(2026, 9, 9, 7), queuedAt: NOW - (2 * HOUR + 14 * MIN), held: { since: NOW - (2 * HOUR + 14 * MIN), label: "after 2026-10-09T07:00Z + ci-green", checks: 3, after: Date.UTC(2026, 9, 9, 7), answers: [{ profile: "ci-green", answer: "hold", at: NOW - 4 * MIN }] } }),
    // Issues #1336 and #1337: a job held on its check and a dated one, each with Start now; a model wait with Clear cooldown.
    waitRow({ jobId: "gh-77c2", bucket: "check", why: "wait-hold", known: true, project: "web", projectFrom: "record", host: "mini1", trigger: 2, dueAt: NOW + 4 * MIN, untilAt: NOW + 4 * MIN, queuedAt: NOW - 50 * MIN, held: { since: NOW - 50 * MIN, label: "ci-green", checks: 5, after: null, answers: [{ profile: "ci-green", answer: "hold", at: NOW - MIN }] } }),
    waitRow({ jobId: "gh-77c3", bucket: "check", why: "deferred-start", known: true, project: "api", projectFrom: "record", host: "mini2", dueAt: Date.UTC(2026, 9, 12), untilAt: Date.UTC(2026, 9, 12), queuedAt: NOW - 3 * HOUR, held: { since: NOW - 3 * HOUR, label: "", checks: 0, after: Date.UTC(2026, 9, 12), from: "label", answers: [] } }),
    waitRow({ jobId: "gh-77c4", bucket: "check", why: "model-cooldown", known: true, project: "billing", projectFrom: "record", host: "build3", trigger: 0, dueAt: NOW + MIN, untilAt: NOW + MIN, queuedAt: NOW - 9 * MIN, strategy: "failover", models: [{ ref: "anthropic/claude-sonnet-5-5", blocker: "cooldown", freeAt: NOW + 25 * MIN }, { ref: "openai/gpt-5.6-luna", blocker: "window", freeAt: at(18, 0) }] }),
  ],
  retry: [
    waitRow({ jobId: "gh-71b2", bucket: "retry", why: "retry", known: true, project: "api", projectFrom: "record", host: "mini1", attempt: 2, attempts: 3, attemptsMade: 1, dueAt: NOW + 4 * MIN, untilAt: NOW + 4 * MIN, queuedAt: NOW - 21 * MIN }),
    waitRow({ jobId: "gh-38aa", bucket: "retry", why: "retry", known: true, project: "web", projectFrom: "record", host: "mini2", attempt: 2, attempts: 3, attemptsMade: 1, dueAt: NOW + 9 * MIN, untilAt: NOW + 9 * MIN, queuedAt: NOW - 16 * MIN }),
  ],
  pause: [
    waitRow({ jobId: "local-aa01", bucket: "pause", why: "pause-window", known: true, project: "web", projectFrom: "record", host: "mini1", kind: "local", dueAt: at(20, 0), untilAt: at(20, 0), queuedAt: NOW - 30 * MIN }),
  ],
  ready: [
    waitRow({ jobId: "gh-bb02", bucket: "ready", why: "podman-restart", known: true, project: "billing", projectFrom: "record", host: "build3", dueAt: NOW + 20_000, untilAt: NOW + 20_000, queuedAt: NOW - 4 * MIN }),
    // Issue #1339: queued by a newer pi-dispatch, with what is newer and the release build3 runs.
    waitRow({ jobId: "gh-bb03", bucket: "ready", why: "newer-release", known: true, project: "web", projectFrom: "record", host: "build3", newer: "job-data", declared: 19, reads: 18, release: "5.6.1", dueAt: NOW + 8 * MIN, untilAt: NOW + 8 * MIN, queuedAt: NOW - 2 * MIN }),
  ],
  paused: [
    waitRow({ jobId: "gh-cc03", bucket: "paused", state: "paused", queue: "pi-jobs@mini2", project: "api", projectFrom: "deid", dueAt: null, recordedAt: null, queuedAt: NOW - 12 * MIN }),
  ],
  // Past its due by more than the reader's grace with no worker taking it, whatever it recorded (its record expired a
  // minute after the due); and a cron trigger's next run, overdue, so in line, which the queue refuses to remove.
  due: [
    waitRow({ jobId: "gh-f1a0", bucket: "due", project: "api", projectFrom: "deid", dueAt: NOW - 3 * MIN, recordedAt: null, queuedAt: NOW - 11 * MIN }),
    waitRow({ jobId: `repeat:hourly-sync:${at(15, 0)}`, bucket: "due", kind: "local", project: "web", projectFrom: "trigger", schedulerNext: true, dueAt: at(15, 0), recordedAt: null, queuedAt: at(15, 0) }),
  ],
  unknown: [
    waitRow({ jobId: "gh-ee05", bucket: "unknown", why: "brand-new-why", known: false, project: "web", projectFrom: "deid", queuedAt: NOW - 7 * MIN }),
  ],
  none: [
    waitRow({ jobId: "gh-dd04", bucket: "none", project: null, recordedAt: null, queuedAt: NOW - 8 * MIN }),
  ],
});

for (const b of DEFER_BUCKETS) assert.ok(Array.isArray(WAITING_BY_BUCKET[b]) && WAITING_BY_BUCKET[b].length > 0, `panel goldens: the bucket ${b} (DEFER_BUCKETS) needs its sample rows in WAITING_BY_BUCKET`);
for (const b of Object.keys(WAITING_BY_BUCKET)) assert.ok(DEFER_BUCKETS.includes(b), `panel goldens: ${b} is no bucket of DEFER_BUCKETS`);

/**
 * `rows` as `readWaiting`'s answer (`{ at, rows, scheduled, byBucket, byQueue, truncated }`): a count for every bucket of
 * `DEFER_BUCKETS`, and a `byQueue` entry for the shared queue and each queue a row is in.
 */
function waitingOf(rows) {
  const byBucket = Object.fromEntries(DEFER_BUCKETS.map((b) => [b, rows.filter((r) => r.bucket === b).length]));
  const queues = [...new Set(["pi-jobs", ...rows.map((r) => r.queue)])];
  return { at: NOW, rows, scheduled: [], byBucket, byQueue: queues.map((queue) => ({ queue, inLine: rows.filter((r) => r.queue === queue).length, scheduled: 0, truncated: false })), truncated: false };
}

/** A host's registry row as the fleet reader answers it. */
const hostRow = (name, over) => ({ name, jobsMore: 0, staleMs: 4_000, ttlAgeMs: 4_000, skewMs: 0, noExpiry: false, budgetMemMiB: "off", budgetCpuCenti: "off", waiters: "0", routes: "true", ...over });

/** A doctor run as the fleet reader answers it, `ageMs` old, with `checks` its problems and `ok` passes. */
const doctorRow = (name, ageMs, { ok = 40, checks = [] } = {}) => ({ name, ageMs, at: NOW - ageMs, version: "4.3.1", openshell: false, every: 24, by: { uid: 1001, worker: true }, counts: { ok, warn: checks.filter((c) => c.level === "warn").length, fail: checks.filter((c) => c.level === "fail").length }, checks, more: 0 });

/**
 * The overview's canned snapshot (issue #737), the OverviewScreen card's deployment in the fixture's names: three hosts
 * (build3 with the slot the cancelled gh-4a7e still holds), four running jobs, caps with the soft hold at 80%, the day's
 * spend by hour, a parked question, a failed job and build3's failing doctor. `over` replaces whole fields.
 */
function overviewSnapshot(over = {}) {
  const s = {
    // Issue #1356: the lanes of work in flight, read whole and empty, as the reader answers Home on a deployment that
    // follows no work yet (the page harness seeds them).
    work: { read: "whole", lanes: Object.fromEntries(["line", "work", "you", "review", "merge", "done"].map((lane) => [lane, { count: 0, refs: [], oldestSince: null, spentMicros: null }])), items: [], projects: 0, byItem: {} },
    queue: { pausedState: false, pausedPartial: false, counts: { waiting: 0, active: 4, delayed: 3, failed: 1 }, workers: 3, queues: 4, fleetDegraded: null },
    queueCounts: [
      { queue: "pi-jobs", paused: false, counts: { waiting: 0, active: 0, delayed: 3, paused: 0, failed: 1 } },
      { queue: "pi-jobs@build3", paused: false, counts: { waiting: 0, active: 1, delayed: 0, paused: 0, failed: 0 } },
      { queue: "pi-jobs@mini1", paused: false, counts: { waiting: 0, active: 2, delayed: 0, paused: 0, failed: 0 } },
      { queue: "pi-jobs@mini2", paused: false, counts: { waiting: 0, active: 1, delayed: 0, paused: 0, failed: 0 } },
    ],
    hostBudgets: [
      hostRow("build3", { concurrency: "3", jobs: [{ id: "gh-4a7e", p: "billing", at: at(10, 39), o: true }, { id: "gh-e802", p: "billing", at: at(14, 19), o: false }], staleMs: 12_000, backends: { blessed: ["podman"] } }),
      hostRow("mini1", { concurrency: "4", jobs: [{ id: "gh-c41f", p: "api", at: at(14, 58), o: false }, { id: "gh-b3d7", p: "web", at: at(15, 27), o: false }], staleMs: 22_000, backends: { blessed: ["local"] } }),
      hostRow("mini2", { concurrency: "2", jobs: [{ id: "local-9e20", p: "ops", at: at(15, 33), o: false }], staleMs: 22_000, backends: { blessed: ["local", "openshell"] } }),
    ],
    active: [
      { jobId: "gh-e802", queue: "pi-jobs@build3", startedAt: at(14, 19), host: "build3" },
      { jobId: "gh-c41f", queue: "pi-jobs@mini1", startedAt: at(14, 58), host: "mini1" },
      { jobId: "gh-b3d7", queue: "pi-jobs@mini1", startedAt: at(15, 27), host: "mini1" },
      { jobId: "local-9e20", queue: "pi-jobs@mini2", startedAt: at(15, 33), host: "mini2" },
    ],
    budget: { day: 25, week: 100, month: 168, tokensToday: 3_120_000 },
    settings: { overlay: { dailyCap: 40, weeklyCap: 200, monthlyCap: 600, dailyTokenCap: 8_000_000, softHoldPct: 80 } },
    dollars: { rows: [
      { ledger: "deployment", name: null, window: "day", capMicros: 25_000_000, counterMicros: 15_040_000, full: false },
      { ledger: "deployment", name: null, window: "week", capMicros: 100_000_000, counterMicros: 28_400_000, full: false },
      { ledger: "scope", name: "project:web", window: "week", capMicros: 40_000_000, counterMicros: 10_400_000, full: false },
      { ledger: "model", name: "anthropic/claude-sonnet-5-5", window: "week", capMicros: 60_000_000, counterMicros: 24_600_000, full: false },
    ] },
    spendByHour: { hours: Array.from({ length: 24 }, (_, i) => (i > 15 ? null : i >= 9 ? 380_000 * (i - 8) : 0)), unpriced: 0, floor: false, partial: false },
    softHoldToday: { count: 0, floor: false, partial: false },
    parked: [{ target: "acme/api#131", kind: "github", jobId: "gh-2f6a", parkedAt: at(15, 13), ageMs: NOW - at(15, 13), answered: false, chainCount: null, answering: false }],
    parkedUnreachable: null,
    failures24h: 1,
    refusals24h: { count: 1, top: [{ reason: "scope-cap", count: 1 }] },
    failures24hFloor: false,
    failed: { rows: [{ jobId: "gh-5d10", attemptsMade: 3, failedReason: "clone failed: remote rejected the token (403)", queue: "pi-jobs", endedAt: NOW - 3 * HOUR, reason: null }], more: 0 },
    doctor: { hosts: [
      doctorRow("build3", 72 * HOUR, { ok: 38, checks: [{ id: "docker.39", level: "fail", label: "Docker daemon unreachable" }] }),
      doctorRow("mini1", HOUR, { ok: 41, checks: [{ id: "fleet.42", level: "warn", label: "this host's worker admits no job on the podman venue" }] }),
    ], more: 0 },
    runsDay: { runs: PROBLEM_RUNS, floor: false, partial: false },
    runs: PROBLEM_RUNS.map((r) => ({ ...r, startedAt: new Date(r.startedAt).toISOString(), endedAt: new Date(r.endedAt).toISOString() })),
    waiting: waitingOf([...WAITING_BY_BUCKET.slot.slice(0, 1), ...WAITING_BY_BUCKET.run.slice(0, 1), ...WAITING_BY_BUCKET.check, ...WAITING_BY_BUCKET.retry]),
    schedulers: [
      { key: "nightly-tidy", name: "local", pattern: "0 3 * * *", next: Date.UTC(2026, 9, 9, 3, 0), overdueMs: 0 },
      { key: "pm-weekly", name: "pm-weekly", pattern: "0 6 * * 1", next: Date.UTC(2026, 9, 12, 6, 0), overdueMs: 0 },
    ],
    // Each with its file position, as `readTriggers` gives it.
    triggers: { triggers: [{ type: "cron", id: "nightly-tidy", folder: "/srv/site", index: 0 }, { type: "label", any: ["pi:frontend"], forge: "github", index: 1 }, { type: "comment", phrase: "@pi", forge: "github", index: 2 }] },
    ...over,
  };
  // Each queue's counts agree with what waits in it: its delayed jobs in line, plus the shared queue's two cron triggers'
  // next runs, and its paused list.
  const rows = Array.isArray(s.waiting?.rows) ? s.waiting.rows : [];
  const inQueue = (q, state) => rows.filter((r) => r.queue === q && r.state === state).length;
  const delayed = (q) => inQueue(q, "delayed") + (q === "pi-jobs" ? s.schedulers.length : 0);
  s.queueCounts = s.queueCounts.map((q) => ({ ...q, counts: { ...q.counts, delayed: delayed(q.queue), paused: inQueue(q.queue, "paused") } }));
  s.queue = { ...s.queue, counts: { ...s.queue.counts, delayed: s.queueCounts.reduce((a, q) => a + q.counts.delayed, 0) } };
  return s;
}

/** Nothing needs a person (the OverviewAllClear card): no question, no failure or refusal, every doctor passing. */
/** Issue #1724: build3's network proxy stopped a run at night and works again, and nobody started the work it refused. */
const REPAIRED_FAULTS = { rows: [], repaired: repairedRows({ v: 1, faults: [], ends: [
  { run: "gh-r-161-1", job: "gh-r-161-1", queue: "pi-jobs", task: "github:acme/billing#161", at: NOW - 7 * HOUR, startedAt: NOW - 7 * HOUR, reason: "egress-proxy-stopped", good: false, goes: true, fault: { cause: "network", group: "network" }, facts: { machine: "build3", venue: "build3|local", image: "build3|job:5", automation: "a" }, work: "w" },
  { run: "gh-r-172-1", job: "gh-r-172-1", queue: "pi-jobs", task: "github:acme/api#172", at: NOW - 2 * HOUR, startedAt: NOW - 3 * HOUR, reason: null, good: true, fault: null, facts: { machine: "build3", venue: "build3|local", image: "build3|job:5", automation: "a" }, work: "w" },
] }) };
const CALM = Object.freeze({
  parked: [],
  failed: { rows: [], more: 0 },
  failures24h: 0,
  refusals24h: { count: 0, top: [] },
  runsDay: { runs: CALM_RUNS, floor: false, partial: false },
  runs: CALM_RUNS.map((r) => ({ ...r, startedAt: new Date(r.startedAt).toISOString(), endedAt: new Date(r.endedAt).toISOString() })),
  hostBudgets: [
    hostRow("build3", { concurrency: "3", jobs: [{ id: "gh-e802", p: "billing", at: at(14, 19), o: false }], staleMs: 12_000, backends: { blessed: ["podman"] } }),
    hostRow("mini1", { concurrency: "4", jobs: [{ id: "gh-c41f", p: "api", at: at(14, 58), o: false }, { id: "gh-b3d7", p: "web", at: at(15, 27), o: false }], staleMs: 22_000, backends: { blessed: ["local"] } }),
    hostRow("mini2", { concurrency: "2", jobs: [{ id: "local-9e20", p: "ops", at: at(15, 33), o: false }], staleMs: 22_000, backends: { blessed: ["local", "openshell"] } }),
  ],
  doctor: { hosts: [doctorRow("build3", 2 * HOUR), doctorRow("mini1", HOUR, { ok: 41, checks: [{ id: "fleet.42", level: "warn", label: "this host's worker admits no job on the podman venue" }] })], more: 0 },
  waiting: waitingOf(WAITING_BY_BUCKET.retry.slice(0, 1)),
});
/** Issue #1734: build3 stopped 42 minutes ago, so nothing refreshes its row and only the others are read. */
export const awaySnapshot = () => {
  const s = overviewSnapshot({ ...CALM, away: { rows: [AWAY_ROW] } });
  return { ...s, hostBudgets: s.hostBudgets.filter((h) => h.name !== AWAY_ROW.name), queue: { ...s.queue, workers: 2 } };
};

/**
 * A deployment before its first job (WorkSetupCalm and WorkFirstRunCalm): read, with no run on record and no trigger. `doctor` is the
 * hosts' published doctor runs (none: nothing has run doctor yet).
 */
/** The overview's snapshot and its calm day, for a test that draws the overview's panels over a changed read. */
export { overviewSnapshot, CALM as OVERVIEW_CALM };

export const firstRun = (doctor = []) => overviewSnapshot({
  queue: { pausedState: false, pausedPartial: false, counts: {}, workers: 0, queues: 1, fleetDegraded: null },
  queueCounts: [{ queue: "pi-jobs", paused: false, counts: { waiting: 0, active: 0, delayed: 0, paused: 0, failed: 0 } }],
  hostBudgets: [],
  active: [],
  budget: { day: 0, week: 0, month: 0, tokensToday: 0 },
  dollars: { rows: [] },
  spendByHour: { hours: Array.from({ length: 24 }, (_, i) => (i > 15 ? null : 0)), unpriced: 0, floor: false, partial: false },
  parked: [],
  failed: { rows: [], more: 0 },
  failures24h: 0,
  refusals24h: { count: 0, top: [] },
  doctor: { hosts: doctor, more: 0 },
  runsDay: { runs: [], floor: false, partial: false },
  runs: [],
  waiting: waitingOf([]),
  schedulers: [],
  triggers: { triggers: [] },
});

/** Issue #1365: a first run whose machine is ready and whose automations are still to choose. */
export const firstRunConnected = () => ({
  ...firstRun([doctorRow("mini1", 2 * MIN, { ok: 31, checks: [{ id: "egress.proxy", level: "ok", label: "the egress proxy is running" }, { id: "provider.key", level: "ok", label: "Provider key (anthropic: ANTHROPIC_API_KEY) set" }] })]),
  queue: { pausedState: false, pausedPartial: false, counts: {}, workers: 1, queues: 1, fleetDegraded: null },
  hostBudgets: [{ name: "mini1", concurrency: "2", jobs: [], staleMs: 2000, ttlAgeMs: 2000, githubLogin: "app" }],
});
/** The automations are chosen and nothing ran yet: the first task is what is left. */
export const firstRunChosen = () => ({
  ...firstRunConnected(),
  doctor: { hosts: [doctorRow("mini1", 2 * MIN, { ok: 32, checks: [{ id: "egress.proxy", level: "ok", label: "the egress proxy is running" }, { id: "provider.key", level: "ok", label: "Provider key (anthropic: ANTHROPIC_API_KEY) set" }, { id: "github.app", level: "ok", label: "GitHub App token works" }] })], more: 0 },
  triggers: { triggers: [{ index: 0, type: "label", forge: "github", name: "Fix issues labelled pi:fix" }] },
});

/**
 * The first moment: no worker registered yet, and build3's doctor two minutes ago found no egress
 * proxy (a failure) and no provider key set (a warning, in doctor's own words).
 */
const SETUP_PARTIAL_DOCTOR = Object.freeze([
  doctorRow("build3", 2 * MIN, { ok: 30, checks: [{ id: "egress.proxy", level: "fail", label: "the egress proxy is not running" }, { id: "provider.key", level: "warn", label: "Provider key (anthropic: ANTHROPIC_API_KEY) not set" }] }),
]);

/**
 * The overview over `snapshot`, as serve draws it for `session` with the stream open (the pill Live): the deployment
 * its folder's last part, as `cli.mjs` passes it.
 */
async function overviewLive(snapshot, { session = OPERATOR, query = "", fleet = null, page: name = "overview", readOnly = false, insights = null, dispatchers = null, fleetChat = null, zeroTouch = null } = {}) {
  const parsed = parsePageQuery(name, query);
  assert.ok(parsed.query, parsed.refusal);
  const data = await loadPageData(name, parsed.query, { ...(fleetChat === null ? {} : { fleetChat }), ...(zeroTouch === null ? {} : { zeroTouch }), fleet: fleet ?? { snapshot: async () => snapshot }, now: () => NOW, deployment: { folder: "pi-dispatch" }, ...(dispatchers === null ? {} : { dispatchers }), ...(insights === null ? {} : { insights: async () => { if (insights instanceof Error) throw insights; return insights(); } }) }, fleet || dispatchers || fleetChat || zeroTouch ? { role: session.role } : {});
  const ctx = { query: parsed.query, session: { name: session.name, role: session.role }, data, readOnly, theme: null, flash: null, maxStreams: MAX_STREAMS };
  const page = await renderPage(name, ctx);
  assert.equal(page.status, 200);
  for (const { id, html: inner } of await pagePanels(name, ctx)) assert.ok(String(page.html).includes(`id="${id}" data-panel>${inner}</`), `${name}: panel ${id}`);
  return markLive(String(page.html), "on");
}

/** Issue #1360: what the System page reads beside the overview: the pause windows, and the limits of single scopes with their counters. */
const SYSTEM_FILES = Object.freeze({
  pauseWindows: { windows: [
    { scope: "github:acme/api", from: "18:00", to: "20:00", tz: "UTC", days: null, fromMin: 1080, toMin: 1200 },
    { scope: "*", from: "02:00", to: "06:00", tz: "Europe/Amsterdam", days: null, fromMin: 120, toMin: 360 },
  ] },
  scopedLimits: { limits: [{ scope: "github:acme/api", day: 10, week: 40 }, { scope: "/srv/clients/acme-site", day: 4 }] },
  scopedBudget: { rows: [{ scope: "github:acme/api", day: 10, week: 22 }, { scope: "/srv/clients/acme-site", day: 1 }] },
});

/** A pause window as `parsePauseWindows` gives it. */
const pauseWindow = (scope, from, to, fromMin, toMin) => ({ scope, from, to, tz: "UTC", days: null, fromMin, toMin });
/** Everything paused through two windows that meet at 16:00, four scopes paused beside it, and one that starts tonight. */
const PAUSES_ON = Object.freeze({ windows: [
  pauseWindow("github:acme/api", "15:00", "20:00", 900, 1200), pauseWindow("github:acme/web", "15:00", "19:00", 900, 1140), pauseWindow("github:acme/billing", "15:00", "18:00", 900, 1080),
  pauseWindow("/srv/clients/acme-site", "15:00", "17:30", 900, 1050), pauseWindow("*", "15:00", "16:00", 900, 960), pauseWindow("*", "16:00", "17:00", 960, 1020), pauseWindow("github:acme/docs", "22:00", "23:00", 1320, 1380),
] });

/** The System page (issue #1360, the WorkSystemCalm card since #1714; #1356 held the overview's machinery there until then). */
const systemLive = (snapshot, opts = {}) => overviewLive(snapshot === null ? null : { ...SYSTEM_FILES, ...snapshot }, { ...opts, page: "system" });

/**
 * Issue #1356: Needs you with what an operator's load reads of its requests (the WorkNeedsYou card's api#131 and
 * web#415): a blocking choice question with its words, summary, suggestion, blocks, details, links and each choice's
 * effect, and a high approval with its summary and a named choice; each answerable here (the planner's check). The
 * texts hold markup a request might carry, drawn escaped.
 */
const NY_QUESTION_ID = "a".repeat(64);
const NY_APPROVAL_ID = "b".repeat(64);
const NY_PARKED = Object.freeze([
  { target: "acme/api#131", kind: "github", jobId: "gh-2f6a", project: "api", parkedAt: NOW - 26 * MIN, ageMs: 26 * MIN, answered: false, chainCount: null, pendingScan: { jobId: null },
    question: { id: NY_QUESTION_ID, state: "open", mode: "resume", cue: "decision", cueWords: "Needs a decision", options: "choice", choiceKeys: ["per-key", "per-account"], generation: 1, askCount: 1 },
    request: { priority: "blocking", blocks: 1, choices: 2, details: 1, links: 1 } },
  { target: "acme/web#415", kind: "github", jobId: "gh-7b21", project: "web", parkedAt: NOW - 12 * MIN, ageMs: 12 * MIN, answered: false, chainCount: null, pendingScan: { jobId: null },
    reason: "awaiting-approval", approval: { requestId: NY_APPROVAL_ID, action: "budget-raise" }, request: { priority: "high", blocks: 1, choices: 1, details: 0, links: 0 } },
]);
const NY_TEXTS = Object.freeze({
  [NY_QUESTION_ID]: { text: "Per API key, or per account? The issue mentions both. <b>not bold</b>", request: {
    summary: "The export limit is 60 a minute, and the issue asks for it both per key and per account.\nThe code counts per key today.",
    recommendation: { choice: "per-key", sure: "likely", why: "the issue's examples count requests per key, and billing meters per key", change: "billing needs the limit per account" },
    blocks: [{ ref: "#140", kind: "issue", why: "the fix cannot start until the scope is known" }],
    effects: { "per-key": "each key gets its own 60 a minute", "per-account": "every key of an account shares one 60 a minute" },
    details: [{ title: "What the code does now", body: "src/limits/rate.ts counts per key.\nA shared key would hit the limit for everyone." }],
    links: [{ label: "The rate limiter", url: "https://github.com/acme/api/blob/main/src/limits/rate.ts" }] } },
  [NY_APPROVAL_ID]: { summary: "Raise this task's limit from $5.00 to $8.00 to finish 14 flaky tests.", request: {
    recommendation: { choice: "approve", sure: "sure", why: "the 14 tests left fail the same way as the 11 it fixed" },
    blocks: [{ ref: "#433", kind: "issue", why: "New checkout tests start after it" }],
    choices: [{ key: "ship-what-works", label: "Ship what works", effect: "opens the pull request with the 11 fixed and files the rest" }] } },
});
/**
 * Issue #1405: the same two requests with images in their details, the card's own: api#131's two, each shown from the
 * files gh-2f6a kept on mini2, two of unequal height in one detail; web#415's as an operator reads one whose run's files
 * are gone and a detail both of whose images were held back.
 */
const NY_IMAGES = Object.freeze({
  [NY_QUESTION_ID]: { ...NY_TEXTS[NY_QUESTION_ID], request: { ...NY_TEXTS[NY_QUESTION_ID].request, imagesHost: "mini2", details: [
    { title: "What the issue says", body: "Exports are limited to 60 a minute. Some customers hit it with one key, others spread it over several. Should the limit be per key or per account?", images: [{ file: "issue-131.png", caption: "api#131: lee's question and sam's reply asking for per account", size: 86_016 }, { file: "issue-131-phone.png", caption: "The same thread whole, as a phone shows it", size: 121_856 }] },
    { title: "How the limit is counted today", body: "The rate limiter counts requests per API key (src/limits/rate.ts, by keyId). Billing meters exports per key too.", images: [{ file: "rate-ts.png", caption: "src/limits/rate.ts, lines 18 to 22: the counter keyed by keyId", size: 41_984 }] },
    { title: "What each choice takes", body: "Per API key: about 40 lines in one file.\nPer account: a counter by accountId, and a migration." }] } },
  [NY_APPROVAL_ID]: { ...NY_TEXTS[NY_APPROVAL_ID], request: { ...NY_TEXTS[NY_APPROVAL_ID].request, imagesHost: "mini1", held: { secrets: 0, links: 0, images: { "not-kept": 1, svg: 1 } }, details: [
    { title: "Which tests are left", body: "The 14 left all time out waiting for the checkout frame.", images: [{ file: "test-report.png", caption: "The last test run: 11 passed, 14 timed out on the checkout frame", size: 59_392 }] },
    { title: "What the fix changes", body: "It waits for the frame to load instead of a fixed 2 seconds.", images: [{ file: "shot-2.svg", caption: "The frame's load order", held: "svg" }, { file: "diff.png", caption: "The change in checkout.spec.ts", held: "not-kept" }] }] } },
});
const NY_KEPT = Object.freeze({ "gh-2f6a": { state: "kept", files: { "issue-131.png": { type: "image/png", size: 86_016 }, "issue-131-phone.png": { type: "image/png", size: 121_856 }, "rate-ts.png": { type: "image/png", size: 41_984 } } }, "gh-7b21": { state: "removed" } });
const nyImagesSnapshot = () => overviewSnapshot({ parked: NY_PARKED.map((p) => ({ ...p, request: p.jobId === "gh-2f6a" ? { ...p.request, details: 3, images: 3 } : { ...p.request, details: 2, images: 1 } })) });
const NY_FLEET = (snapshot) => ({
  snapshot: async () => snapshot,
  parkedAnswerCheck: async () => ({ ok: true }),
  questionChoices: async () => ({ choices: { [NY_QUESTION_ID]: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }] } }),
  approvalChoices: async () => ({ choices: { [NY_APPROVAL_ID]: NY_TEXTS[NY_APPROVAL_ID].request.choices } }),
  requestTexts: async () => ({ texts: NY_TEXTS }),
});
const nySnapshot = () => overviewSnapshot({ parked: NY_PARKED });

/** Every read behind the System page that can fail alone, failed. */
const SYSTEM_UNREAD = Object.freeze({
  waiting: { unreachable: true }, active: [], activeUnreachable: true, doctor: { unreachable: "timeout" }, dollars: { rows: [], unreachable: "timeout" }, budget: null, softHoldToday: null,
  settings: { path: "/srv/pi/settings.json", invalid: "settings file unreadable (EACCES)" }, spendByHour: null,
  pauseWindows: { windows: [], unreadable: true }, scopedLimits: { limits: [], unreadable: true }, scopedBudget: { rows: [] },
});

/** The overview's problem state with only bucket `bucket`'s jobs in line. */
const waitlist = (bucket) => systemLive(overviewSnapshot({
  waiting: waitingOf(WAITING_BY_BUCKET[bucket]),
  // The due bucket's scheduler run is the hourly-sync cron trigger's (its scheduler's next run is that row).
  ...(bucket === "due" ? { triggers: { triggers: [...overviewSnapshot().triggers.triggers, { type: "cron", id: "hourly-sync", folder: "/srv/web", index: 3 }] } } : {}),
  // The paused bucket's queue is paused, as BullMQ keeps a paused queue's jobs in its paused list.
  ...(bucket === "paused" ? { queue: { pausedState: false, pausedPartial: true, counts: { waiting: 0, active: 4, delayed: 3, failed: 1 }, workers: 3, queues: 4, fleetDegraded: null }, queueCounts: overviewSnapshot().queueCounts.map((q) => (q.queue === "pi-jobs@mini2" ? { ...q, paused: true, counts: { ...q.counts, paused: 1 } } : q)) } : {}),
}));

/** The hosts as the registry sees them, one host's row changed by `over`. */
const hostsWith = (name, over) => overviewSnapshot().hostBudgets.map((h) => (h.name === name ? { ...h, ...over } : h));

/**
 * The longest names the overview draws in running text, each one a worker or the triggers file could hold: `host`, a
 * registered host with the longest name a worker can declare (`WORKER_NAME_RE`, 64 characters), standing in for build3;
 * `gone`, another such name, a host gone from the registry whose queue still holds a job; `peer`, a second registered
 * host of that length, standing in for mini2, so a confirm bar names two such queues; `cron`, a cron trigger's id
 * (`[A-Za-z0-9._-]`), the longest the triggers file takes (`CRON_ID_MAX`), with no place to break.
 */
/** The preview and the two refusals a person meets most, in the slot, after the card that asked: the planner's own words. */
const TRIGGER_GETS_CONFIRM = Object.freeze({
  "trigger-gets-preview.operator": async () => {
    const { world, body } = getsWorld();
    const answer = await world.preview("trigger-environment-edit", body({ mcp: ["linear"], excludeTools: ["bash"] }));
    return openSlotIn(String(asChanged(await triggerGetsPage(), GETS_CHANGES)), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 200, "the card's change"));
  },
  "trigger-gets-one-extension-off-preview.operator": async () => {
    const { world, body } = getsWorld({ inLineLacks: "excludeExtensions" });
    const answer = await world.preview("trigger-environment-edit", body({ excludeExtensions: ["pi-lint"] }));
    return openSlotIn(String(asChanged(await triggerGetsPage(), GETS_EXTENSION_OFF)), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 200, "one extension left out"));
  },
  "trigger-gets-extension-tool-off-preview.operator": async () => {
    const { world, body } = getsWorld({ inLineLacks: "excludeExtensionTools" });
    const answer = await world.preview("trigger-environment-edit", body({ excludeExtensionTools: ["lint_file"] }));
    return openSlotIn(String(asChanged(await triggerGetsPage(), GETS_TOOL_OFF)), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 200, "one of an extension's tools removed"));
  },
  "trigger-gets-refused-cost.operator": async () => {
    const { world, body } = getsWorld();
    const answer = await world.preview("trigger-environment-edit", body({ model: "claude-opus-5-5" }));
    return openSlotIn(String(await triggerGetsPage()), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 400, "a model no call of which fits the cap"));
  },
  // Issue #1078: the jobs in line a pool edit refuses, each named by the pool check's reason.
  "trigger-gets-pool-preview.operator": async () => {
    const { world, body } = getsWorld({ entry: GETS_POOL_ENTRY, rows: [{ jobId: "gh-4f21", queue: "pi-jobs", reason: "model-selection-policy-changed" }, { jobId: "gh-c9e1", queue: "pi-jobs", reason: "model-selection-policy-changed" }], hostsRead: { triggersVersion: "12", jobDataVersion: "13" } });
    const answer = await world.preview("trigger-environment-edit", body({ modelSelection: { strategy: "random", candidates: [GETS_POOL[0]] } }));
    return openSlotIn(String(await triggerGetsPage({ entry: GETS_POOL_ENTRY })), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 200, "a candidate taken off the pool"));
  },
  // Issue #1140: a flow edit of a trigger that asks: its continuation in line, named by the question check's reason, and the
  // open questions it withdraws.
  "trigger-gets-question-preview.operator": async () => {
    const { world, body } = getsWorld({ entry: GETS_ASK_ENTRY, rows: [{ jobId: "gh-question-4f21a9c03b7e-1", queue: "pi-jobs", reason: "question-policy-changed" }], questions: { count: 2, complete: true }, hostsRead: { triggersVersion: "13", jobDataVersion: "14" } });
    const answer = await world.preview("trigger-environment-edit", body({ flow: "review" }));
    return openSlotIn(String(await triggerGetsPage({ entry: GETS_ASK_ENTRY })), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 200, "the flow of a trigger that asks"));
  },
  // Issue #1141: a cap edit of a gated trigger: its job in line, named by the approval check's reason, and the parked
  // approval it cancels.
  "trigger-gets-approval-preview.operator": async () => {
    const { world, body } = getsWorld({ entry: GETS_GATED_ENTRY, rows: [{ jobId: "gh-4f21", queue: "pi-jobs", reason: "approval-policy-changed" }], approvals: { count: 1, complete: true } });
    const answer = await world.preview("trigger-environment-edit", body({ maxCostUsd: "1.8" }));
    return openSlotIn(String(await triggerGetsPage({ entry: GETS_GATED_ENTRY })), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 200, "the job cap of a gated trigger"));
  },
  "trigger-gets-refused-stale.operator": async () => {
    const { world, body } = getsWorld();
    const answer = await world.preview("trigger-environment-edit", { ...body({ mcp: ["linear"] }), pageDigest: "a".repeat(64) });
    return openSlotIn(String(asChanged(await triggerGetsPage(), GETS_CHANGES.slice(0, 1))), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 409, "a page that drew another entry"));
  },
});
export const TRIGGER_GETS_CONFIRM_STATES = Object.freeze(Object.keys(TRIGGER_GETS_CONFIRM));

// ---- Issue #1359 (row 11): work on other machines, previewed through the real action table -------------------------------------
/** The host request client as the action sees it, its plan's answer `answer` (a fake: the machine is another one). */
const askingHost = (answer, { self = "mini1" } = {}) => ({ askHost: async (req) => ({ version: 1, id: "a1".repeat(16), op: req.op, phase: req.phase, transport: "queue", ...answer }), self: () => self, recent: () => [] });
const OLDER = Object.freeze({ state: "refused", reason: "unsupported", op: null, version: "5.7.3" });
/** The page's triggers file, Fire now's preview of its schedule on mini2 with mini2's plan (or its refusal), and the page it is pressed on. */
async function fireElsewherePreview(answer, label) {
  const triggersPath = await automationTriggersPath({ run: HISTORY_RUN });
  const entry = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).triggers[0];
  const out = await actionWorld({ hostRequests: askingHost(answer), paths: { triggersPath }, env: { PI_WORKER_NAME: "mini1", PI_MAX_COST_USD: "8.00" } }).preview("trigger-fire-elsewhere", { host: "mini2", index: 0, pageDigest: triggerEntryDigest(entry) });
  return openSlotAfter(await HISTORY_DRAW["automation-history-elsewhere.operator"](), "p-wahc-rest", { inner: answerHtml(out, answer.state === "planned" ? 200 : 409, label) });
}
/** The page's triggers file, its copy's preview to build3 with build3's plan (build3's file holds no schedule), and the page. */
async function copyPreview(answer, label) {
  const triggersPath = await automationTriggersPath();
  const text = nodeFs.readFileSync(triggersPath, "utf8");
  const fp = (tz) => cronFingerprint(authoredCron({ triggersFile: "fixture" }, { readFileSync: () => text, existsSync: () => true }), { tz });
  const hosts = [{ name: "mini1", fpCron: fp("Europe/Amsterdam"), tz: "Europe/Amsterdam" }, { name: "mini2", fpCron: fp("UTC"), tz: "UTC" }, { name: "build3", fpCron: "0c4e8b2a6f1d3957", tz: "Europe/Amsterdam" }];
  const out = await actionWorld({ hostRequests: askingHost(answer), paths: { triggersPath }, fleet: { snapshot: async () => ({ ...SNAPSHOT, hostBudgets: hosts }) } }).preview("triggers-copy", { host: "build3" });
  return openSlotAfter(await AUTOMATION_DRAW["automation-schedule-held.operator"](), "p-wa1c-state", { inner: answerHtml(out, answer.state === "planned" ? 200 : 409, label) });
}
/** build3's own file as its plan says it: the same rows but the schedule, which it does not have. */
async function build3File() {
  const triggersPath = await automationTriggersPath();
  const doc = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8"));
  const theirs = `${JSON.stringify({ ...doc, triggers: doc.triggers.filter((t) => t?.on?.type !== "cron") }, null, 2)}\n`;
  return { ...triggersFileFacts(theirs), fp: "0c4e8b2a6f1d3957" };
}
/** triage's log read on build3 from a console on mini1: build3's plan lists its segment logs there. */
async function logPreview(answer, label) {
  // The console's own file names triage on build3, as the page's does.
  const triggersPath = join(tempDir("panel-goldens-log-"), "triggers.json");
  nodeFs.writeFileSync(triggersPath, `${JSON.stringify(RESIDENTS_PAIR_FILE, null, 2)}\n`);
  const out = await actionWorld({ hostRequests: askingHost(answer), paths: { triggersPath } }).preview("resident-log-read", { host: "build3", name: "triage" });
  return openSlotAfter(await RESIDENTS_DRAW["resident-history-elsewhere.operator"](), "p-wrhc-log", { inner: answerHtml(out, answer.state === "planned" ? 200 : 409, label) });
}
const LOG_PLAN = Object.freeze({ name: "triage", segments: [{ segment: 42, size: 217_088 }, { segment: 41, size: 3_984_588 }, { segment: 40, size: 1_153_434 }], more: 0, current: 42, shown: null });
const ELSEWHERE_CONFIRM = Object.freeze({
  "automation-history-elsewhere-preview.operator": () => fireElsewherePreview({ state: "planned", reason: "ready", digest: "4f".repeat(32), plan: { id: "tidy-site", flow: "tidy", queue: "pi-jobs@mini2", already: false } }, "Fire now on mini2"),
  "automation-history-elsewhere-older.operator": () => fireElsewherePreview(OLDER, "Fire now on a worker from before it"),
  "automation-schedule-held-preview.operator": async () => copyPreview({ state: "planned", reason: "ready", digest: "5e".repeat(32), plan: { file: await build3File(), tz: "Europe/Amsterdam", inLine: 3 } }, "Copy the triggers file to build3"),
  // Copy's way back, the banner's Undo: build3's own file put back while its file is still the copy.
  "automation-schedule-held-put-back.operator": async () => {
    const file = await build3File();
    const out = await actionWorld({ hostRequests: askingHost({ state: "planned", reason: "ready", digest: "7c".repeat(32), plan: { file, tz: "Europe/Amsterdam" } }) }).preview("triggers-put-back", { host: "build3", before: file.digest, copy: "c".repeat(64) });
    return openSlotAfter(await AUTOMATION_DRAW["automation-schedule-held.operator"](), "p-wa1c-state", { inner: answerHtml(out, 200, "build3's own file put back") });
  },
  "automation-schedule-held-older.operator": () => copyPreview(OLDER, "a copy to a worker from before it"),
  "resident-history-elsewhere-preview.operator": () => logPreview({ state: "planned", reason: "ready", digest: "6d".repeat(32), plan: LOG_PLAN }, "its log read on build3"),
  "resident-history-elsewhere-older.operator": () => logPreview(OLDER, "a log read of a worker from before it"),
});
export const ELSEWHERE_CONFIRM_STATES = Object.freeze(Object.keys(ELSEWHERE_CONFIRM));

// ---- Issue #1293 (PR 7): the triggers file's person-only forms, each previewed through the real planner and the real
// action table against a real triggers file, and the page each form is drawn on ------------------------------------
const FF_LABEL = Object.freeze({ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", image: "ghcr.io/acme/pi-job:5.5.0" } });
const FF_SPENT = Object.freeze({ on: { type: "issue", action: ["closed"], number: 42, once: true, disarmed: { at: "2026-10-08T14:00:00.000Z", jobId: "gh-spent" } }, run: { kind: "github", flow: "close" } });
const FF_RULE = Object.freeze({ on: { type: "watch", id: "checkout-errors", source: "prod-logs", fingerprint: ["service"], window: "10m", cooldown: "1h", maxPerDay: 5 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } } });
const FF_SOURCE = Object.freeze({ verify: "hmac-sha256", secretEnv: "WATCH_PROD_LOGS_SECRET" });
const FF_ANSWER = Object.freeze({ id: "known-conventions", projects: ["web", "api"], categories: ["convention", "how-to", "decided"], confidence: 0.8, mode: "draft", flow: "draft-answer", model: "example/drafter", decisionModel: "example/decision", maxCostUsd: "0.05" });
const FF_RESIDENT = Object.freeze({ purpose: "Triage", image: `ghcr.io/acme/r@sha256:${"d".repeat(64)}`, command: "/triage", folder: "/srv/triage", worker: "build3", venue: "local", models: ["anthropic/claude-haiku-4-5"], egress: ["api.anthropic.com"], dayHoldUsd: "4.00" });
/**
 * Issue #1359 row 6: the watch and learning forms' previews over the very file their pages draw (`WATCH_FILE`), through the real
 * planner, and the body the Edit tab of shop-5xx sends: what its page drew, with the digests it carries, and `over` typed.
 */
async function watchFormWorld() {
  const triggersPath = await automationTriggersPath(WATCH_FILE);
  const doc = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8"));
  const rule = doc.triggers[WATCH_ROW];
  const source = doc.watchSources["prod-alerts"];
  const body = (over = {}) => ({ ...watchFormValues({ sourceId: "prod-alerts", source, rule }), sourceDigest: fileFormValueDigest(source), ruleDigest: fileFormValueDigest(rule), ...over });
  return { world: actionWorld({ paths: { triggersPath }, fileForms: createFileFormActions({ paths: { triggersPath }, now: () => NOW }) }), body, triggersPath };
}
/** New automation's watch form as a person fills it in: a source that is read from a file, and a rule on it that keeps an issue. */
const NEW_WATCH = Object.freeze({ sourceId: "edge-logs", secretEnv: "WATCH_EDGE_SECRET", maxBodyBytes: "", sourcePerDay: "500", pull: "file", path: "/var/log/edge/errors.log", contains: "ERROR", every: "30", says: "service=edge", ruleId: "edge-5xx", match: "severity error, service edge", fingerprint: "service, error.type", minCount: "5", window: "10m", cooldown: "1h", perDay: "6", mode: "issue", forge: "github", repo: "acme/web", closeAfter: "6h" });
/** New automation's learning form as a person fills it in: a learning automation in shadow on shop-5xx. */
const NEW_LEARN = Object.freeze({ id: "checkout-dispatch", purpose: "Say what each checkout event would start; write it down only.", dmode: "shadow", reads: ["shop-5xx"], model: "openrouter/typesafe/jev-1.13", decisionCap: "$0.001", opt1: "investigate", at1: "0.7", means1: "A new failure that a person should look at.", would1: "start triage-incident, read-only", opt2: "ignore", at2: "0.9", means2: "Known noise that needs nothing.", would2: "", decisionsPerDay: "20", paidPerDay: "$0.05" });

function fileFormWorld({ catalogHeld = null } = {}) {
  const dir = tempDir("panel-goldens-forms-");
  const triggersPath = join(dir, "triggers.json");
  // The writer's own text, so the file carries the version its blocks need.
  const doc = { triggers: [FF_LABEL, FF_SPENT, FF_RULE], watchSources: { "prod-logs": FF_SOURCE }, answerRules: [FF_ANSWER], residents: { triage: FF_RESIDENT } };
  nodeFs.writeFileSync(triggersPath, triggersFileText(doc.triggers, doc));
  const paths = { triggersPath };
  // Issue #1359: build3's worker published this release's job image by its digest, which an added always-on automation runs.
  const readHosts = async () => ({ hosts: [{ name: "build3", imageRepoDigests: [`ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`] }] });
  return actionWorld({ catalogHeld, fileForms: createFileFormActions({ paths, now: () => NOW }), residentEntries: createResidentEntryActions({ paths, now: () => NOW, readHosts, workerName: "build3" }) });
}
/**
 * Issue #1359: the triggers file the Edit tab's page draws triage from (`resident-edit.operator`, `MESSAGES_FILE`), previewed
 * through the real planner, so the form and its change are of the one entry, with the digest the page drew.
 */
function residentFormWorld({ catalogHeld = null } = {}) {
  const dir = tempDir("panel-goldens-resident-form-");
  const triggersPath = join(dir, "triggers.json");
  nodeFs.writeFileSync(triggersPath, triggersFileText([], MESSAGES_FILE));
  return actionWorld({ catalogHeld, residentEntries: createResidentEntryActions({ paths: { triggersPath }, now: () => NOW, workerName: "build3" }) });
}
const TRIAGE_DIGEST = residentEntryDigestOf(MESSAGES_FILE.residents.triage);
/**
 * Issue #1359: triage and labeler, a pair by their exchange and their messages, ops-desk which triage may message, and
 * archivist alone, as one triggers file (`RESIDENTS_PAIR_FILE`), previewed through the real planner and action table.
 */
function pairWorld() {
  const dir = tempDir("panel-goldens-pair-");
  const triggersPath = join(dir, "triggers.json");
  nodeFs.writeFileSync(triggersPath, triggersFileText([], RESIDENTS_PAIR_FILE));
  // Issue #1359: triage's questions as its page's read gives them, one open, one answered and not yet in its inbox, so the
  // delete's preview says what its worker withdraws (the action's own count, `residentQuestionsWaiting`).
  const questions = new Map([["q1", { id: "q1", state: "open" }], ["q2", { id: "q2", state: "answered" }], ["q3", { id: "q3", state: "delivered" }]]);
  const fleet = { residentLivingPage: async (name) => ({ read: { page: null }, questions: name === "triage" ? { records: questions } : null }) };
  return actionWorld({ fleet, residentEntries: createResidentEntryActions({ paths: { triggersPath }, now: () => NOW }) });
}

/** Watch for an operator, with the file's own read of its rules and sources, so each form is drawn. */
async function watchFormsPage() {
  const data = { now: NOW, watch: { rules: [{ id: "checkout-errors", index: 2, source: "prod-logs", maxPerDay: 5, mode: "issue", issue: { kind: "github", repo: "acme/shop" }, summary: {} }], findings: [], selectedRule: "checkout-errors", sources: [{ id: "prod-logs", verify: "hmac-sha256", maxPerDay: 1000 }] }, fileForms: { watchRules: [{ id: "checkout-errors", index: 2, entry: FF_RULE, digest: fileFormValueDigest(FF_RULE) }], watchSources: [{ id: "prod-logs", source: FF_SOURCE, digest: fileFormValueDigest(FF_SOURCE) }], answerRules: [] } };
  return String((await renderPage("watch", { session: OPERATOR, query: {}, data })).html);
}
/**
 * Issue #1309: the follow-up forms' previews over a real triggers and projects file, through the real action: what turning them
 * on may cost, from shadow with what it would have sent, and a project's switch back on with the automations it starts.
 */
function followUpWorld(entry, projects, fleet = {}) {
  const dir = tempDir("panel-goldens-follow-");
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json"), scopedLimitsPath: join(dir, "scoped-limits.json"), envelopeFile: null };
  nodeFs.writeFileSync(paths.triggersPath, triggersFileText([entry], { triggers: [entry] }));
  nodeFs.writeFileSync(paths.projectsFile, `${JSON.stringify({ version: 3, projects }, null, 2)}\n`);
  return actionWorld({ paths, fileForms: createFileFormActions({ paths, now: () => NOW }), fleet: { snapshot: async () => ({ recordsWhole: true, recordDetails: new Map(), triggers: RM.readTriggers({ triggersPath: paths.triggersPath }) }), followUpTotals: async () => SHADOW_TOTALS, ...fleet } });
}
/** The preview of approving a protected change or of taking one back, over a plan of the planner's own shape. */
async function changeAnswer(action, plan) {
  const planned = async () => ({ plan });
  const body = action === "change-approve" ? { requestId: plan.requestId, digest: plan.digest } : { kind: plan.forge, repo: plan.repo, branch: plan.branch, requestId: plan.requestId, commit: plan.commit };
  return answerHtml(await actionWorld({ rm: { planChangeApprove: planned, planChangeTakeBack: planned } }).preview(action, body), 200, action);
}
/** A starters preview over the goldens' world (`kind`), as the slot shows its answer. */
async function starterAnswer(op, body, { kind = "start", status = 200 } = {}) {
  const world = await startersWorld(kind);
  return answerHtml(await actionWorld({ starters: world.actions }).preview(op, body), status, op);
}
const STARTERS_CONFIRM = Object.freeze({
  // Upgrade's preview, under the card that asked: what it replaces, adds, removes and keeps, and what it may do more of.
  "starter-upgrade-preview.operator": async () => openSlotAfter(await STARTERS_DRAW["starter-upgrade.operator"](), "p-wsrc-up", { inner: await starterAnswer("starter-upgrade", { name: "dev-light" }), here: ["form", "Upgrade</button>"] }),
  // Roll back's, after the upgrade.
  "starter-back-preview.operator": async () => openSlotAfter(await STARTERS_DRAW["starter-back.operator"](), "p-wsrc-back", { inner: await starterAnswer("starter-rollback", { name: "dev-light" }, { kind: "upgraded" }), here: ["form", "Back to 5.7.9</button>"] }),
  // Apply's: every write, each file in full (p-wau-apply-preview).
  "starter-apply-preview.operator": async () => openSlotAfter(await STARTERS_DRAW["starter-apply.operator"](), "p-wsrc-where", { inner: await starterAnswer("starter-apply", { starters: [{ name: "marketing" }], folder: `${STARTERS_ROOT}/site` }), lift: true }),
  // Two starters in one Confirm: every write of both in one bar.
  "starter-apply-two-preview.operator": async () => openSlotAfter(await STARTERS_DRAW["starter-apply.operator"](), "p-wsrc-where", { inner: await starterAnswer("starter-apply", { starters: [{ name: "marketing" }, { name: "research" }], folder: `${STARTERS_ROOT}/site` }), lift: true }),
  // A clash is refused before anything is written: dev-team's label is dev-light's already.
  "starter-apply-refused.operator": async () => openSlotAfter(await STARTERS_DRAW["starter-apply.operator"](), "p-wsrc-where", { inner: await starterAnswer("starter-apply", { starters: [{ name: "dev-team" }], forge: "github", repo: "acme/api" }, { status: 409 }), lift: true }),
  // From a folder: the digest of what was read, and every file in full.
  "starters-outside-preview.operator": async () => openSlotAfter(await STARTERS_DRAW["starters-place.operator"](), "p-wstc-place", { inner: await starterAnswer("starter-apply", { starters: [{ name: "tiny" }], source: `folder:${STARTERS_ROOT}/incoming/tiny`, folder: `${STARTERS_ROOT}/site` }), here: ["form", "Read it</button>"] }),
  // A source that pins another digest: refused, and nothing is written.
  "starters-outside-refused.operator": async () => openSlotAfter(await STARTERS_DRAW["starters-place.operator"](), "p-wstc-place", { inner: await starterAnswer("starter-apply", { starters: [{ name: "tiny" }], source: `folder:${STARTERS_ROOT}/incoming/tiny#sha256:${"9c41e07b".repeat(8)}`, folder: `${STARTERS_ROOT}/site` }, { status: 409 }), here: ["form", "Read it</button>"] }),
});

const FOLLOW_CONFIRM = Object.freeze({
  "trigger-follow-up-preview.operator": async () => {
    const entry = followEntry({}, { mode: "shadow", maxItemUsd: "6.00" });
    const answer = await followUpWorld(entry, [{ id: "web", members: ["github:acme/web"] }]).preview("trigger-follow-up", { index: 0, pageDigest: triggerEntryDigest(entry), mode: "on" });
    // Issue #1359: Turn on is on the Overview's Follow-ups card.
    return openSlotAfter(String(await followPage({ entry, totals: SHADOW_TOTALS })), "p-wa1c-rest", { inner: answerHtml(answer, 200, "follow-ups turned on") });
  },
  "project-follow-ups-preview.operator": async () => {
    const answer = await followUpWorld(FOLLOW_ENTRY, [{ id: "billing", members: ["github:acme/billing"], followUps: false }]).preview("project-follow-ups", { project: "billing", on: true });
    return openSlotAfter(String(await FOLLOW_DRAW["project-opted-out.operator"]()), "p-wpsc-may", { inner: answerHtml(answer, 200, "a project's follow-ups turned back on") });
  },
  // Issue #1876: Any site turned on, as `console-actions.test.mjs` read its preview from the console, with this page's project in it.
  "project-any-site-preview.operator": async () => openSlotAfter(String(await FOLLOW_DRAW["project-opted-out.operator"]()), "p-wpsc-may", { inner: JSON.parse(nodeFs.readFileSync(new URL("../fixtures/console/any-site-preview.json", import.meta.url), "utf8")).html.replace(/\bweb\b/g, "billing") }),
  // Issue #1568: one last round of a task whose rounds ended, over the task's own work record: what it may cost, for what, at which commit.
  "task-end-preview.operator": async () => openSlotAfter(String(await TASK_DRAW["task-follow-stopped.operator"]()), "p-wkc-ask", { inner: await taskEndAnswer({ choice: "last" }), here: ["form", "Send answer</button>"] }),
  // And a close, which costs nothing and says what goes.
  "task-end-close-preview.operator": async () => openSlotAfter(String(await TASK_DRAW["task-follow-stopped.operator"]()), "p-wkc-ask", { inner: await taskEndAnswer({ choice: "close" }), here: ["form", "Close this task</button>"] }),
});
async function taskEndAnswer(body) {
  const { asks } = memoryAsks(stopped({ item: "github:acme/web#704", spentMicros: 1_860_000, pr: { number: 804, state: "open", head: HEAD, ours: true, draft: false, movedAt: NOW - 3_600_000 }, checks: { state: "failed", unit: "check", passed: 7, failed: 2, pending: 0, names: ["test", "lint"], failing: [{ name: "lint", conclusion: "failure" }, { name: "test", conclusion: "failure" }], fixable: true, signature: SIG } }));
  const answer = await followUpWorld(FOLLOW_ENTRY, [{ id: "web", members: ["github:acme/web"] }], { followUpAsks: asks }).preview("task-end", { item: "github:acme/web#704", ...body });
  return answerHtml(answer, 200, "how a task ends");
}
/** Issue #1309: Home's rows of it, what went wrong while pi asks in its three lists, and a preview right under the row that asked. */
const FOLLOW_HOME = Object.freeze({
  "tasks-meanwhile.operator": async () => drawTasks({ snapshot: await meanwhileSnapshot(), query: `open=${encodeURIComponent("github:acme/web#704")}` }),
  "needs-meanwhile.operator": async () => drawNeeds({ snapshot: await meanwhileSnapshot() }),
  "overview-meanwhile.operator": async () => homeOver(await meanwhileSnapshot()),
  "overview-meanwhile.viewer": async () => homeOver(await meanwhileSnapshot(), { session: VIEWER }),
  // Issue #1316: a health target that is off, for each reader, and the read that failed.
  "overview-health.operator": async () => homeHealthPage(OPERATOR),
  "overview-health.viewer": async () => homeHealthPage(VIEWER),
  "overview-health-unread.operator": async () => homeHealthPage(OPERATOR, async () => { throw new Error("ECONNREFUSED"); }),
  // Issue #1268: what the learning automations suggest, on Home for an operator alone.
  "overview-suggestions.operator": async () => homeSuggests(),
  "overview-asks-drafted.operator": async () => homeAsks(true),
  "overview-asks.operator": async () => homeAsks(false),
  "overview-suggestions-read-only.operator": async () => homeSuggests({ readOnly: true }),
  "overview-suggestions-unread.operator": async () => homeSuggests({}, { proposed: async () => ({ rows: [], unreadable: "valkey" }) }),
  "overview-follow-ups.operator": async () => homeOver(await followedSnapshot()),
  "overview-follow-ups.viewer": async () => homeOver(await followedSnapshot(), { session: VIEWER }),
});
/** Home over what `snapshot` holds of its tasks and requests, on a calm day. */
const homeHealthPage = (session, health = async () => HOME_HEALTH) => { const s = overviewSnapshot(); return overviewLive(s, { session, fleet: { snapshot: async () => s, health } }); };
/** The console's own parts of a custom view's preview, over the Views page's project; the page has two of the console's deciding words. */
function customViewWorld() {
  return actionWorld({
    projects: [{ id: "web", members: ["github:acme/web"] }],
    views: {
      projectViews: { read: async () => CUSTOM_VIEWS }, artifactSettings: () => PAGES_ON,
      readViewPage: async () => ({ text: "<!doctype html><button>Approve</button><button>Merge</button>", sha256: "5".repeat(64) }),
      drawProjectView: async (project, entry, how) => drawProjectViewPreview(await viewsDeps({ views: CUSTOM_VIEWS }), project, entry, { ...how, pages: CONSOLE_PAGES }),
    },
  });
}
const homeSuggests = (opts = {}, dispatchers = startsFixture(NOW).service) => overviewLive(overviewSnapshot(CALM), { ...opts, dispatchers });
/** The people of this console as a viewer's page reads them (issue #1734): two who can answer, one of whom invited the viewer. */
export const ANSWERERS = () => ({ answer: ["ops", "sam"], by: { watcher: { by: "ops", at: TASKS_NOW - 9 * 86_400_000 } } });
/** Issue #1314: Home where runs keep asking: over the learning automations' suggestions, with pi's draft to read, or none yet and a fix to have drafted. */
const homeAsks = (drafted) => homeSuggests({ zeroTouch: async () => { const report = zeroTouchFixture(NOW); if (!drafted) for (const g of report.groups) g.draft = null; return report; } });
/** A project with more runs than its lines hold (issue #1884, the card's `p-whc-busy`): three at work, two requests that wait, and eighteen that ran, six of them reviews. */
const busyDay = () => {
  const ago = (m) => NOW - m * 60_000, run = (jobId, n, from, took, over = {}) => ({ jobId, kind: "github", target: `acme/web#${n}`, project: "web", host: "mini1", outcome: "completed", reason: null, startedAt: ago(from), endedAt: ago(from - took), parentJobId: null, ...over });
  const working = [[122, 507], [101, 520], [55, 521]].map(([m, n], i) => ({ jobId: `gh-k${i}a1`, queue: "pi-jobs@mini1", startedAt: ago(m), host: "mini1", project: "web", kind: "github", target: `acme/web#${n}`, item: `github:acme/web#${n}` }));
  const look = { jobId: "gh-k9a1", queue: "pi-jobs@mini1", startedAt: ago(6), host: "mini1", project: "web", review: true, reviewed: "acme/web#516" };
  const active = [...working, look];
  return {
    runsDay: { floor: false, partial: false, runs: [
      ...[170, 150, 130, 100, 95, 80, 60, 45, 30, 20, 12].map((m, i) => run(`gh-d${i}b2`, 490 + i, m, 9)),
      ...[113, 91, 69, 45, 17].map((m, i) => run(`gh-r${i}c3`, 498 + i, m, 6, { kind: "merge-review", review: true, ...(i === 3 ? { outcome: "failed", reason: "exit-1" } : {}) })),
    ] },
    active, hostBudgets: [{ name: "mini1", concurrency: "6", jobs: active.map((a) => ({ id: a.jobId, p: "web", at: a.startedAt, o: false })), jobsMore: 0, staleMs: 9_000, ttlAgeMs: 9_000, skewMs: null, noExpiry: false, backends: { docker: "ok" } }],
    parked: [[300, 415], [99, 433]].map(([m, n], i) => ({ jobId: `gh-p${i}d4`, kind: "github", target: `acme/web#${n}`, project: "web", parkedAt: ago(m), answered: false, question: { text: null } })),
    waiting: { rows: [] }, projects: { projects: [{ id: "web", members: ["github:acme/web"] }] },
  };
};
const homeFull = async (role = "operator", more = {}, over = {}) => drawTasks({
  page: "overview", role, snapshot: { ...(await tasksSnapshot()), runsDay: overviewSnapshot().runsDay, ...over },
  goals: goalsDeps({
    ...TASK_GOALS, goals: TASK_GOALS.goals.map((g) => (g.day === undefined ? { ...g, day: goalDay(37) } : g)),
    // Each task planned from today for nine days, so that a goal has days to spare and says how many.
    roadmaps: Object.fromEntries(Object.entries(TASK_GOALS.roadmaps).map(([id, r]) => [id, { ...r, current: { roadmap: { ...r.current.roadmap, forecast: Object.fromEntries(r.current.roadmap.lanes.now.map((ref) => [ref, { start: goalDay(0), days: 9 }])) } } }])),
  }),
  beside: { insights: () => fleetPayload("spend"), dispatchers: startsFixture(NOW).service, zeroTouch: async () => zeroTouchFixture(NOW), pins: { read: async () => OVERVIEW_PINS }, ...more },
});
const homeOver = (snapshot, opts) => overviewLive(overviewSnapshot({ ...CALM, work: snapshot.work, parked: snapshot.parked }), opts);
const FILE_FORM_CONFIRM = Object.freeze({
  "watch-forms.operator": () => watchFormsPage(),
  // The job image changed on the trigger's page: its own line says what its jobs will run, with their credentials inside.
  "trigger-image-preview.operator": async () => {
    const answer = await fileFormWorld().preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(FF_LABEL), key: "image", value: "ghcr.io/acme/pi-job:5.6.0" });
    const page = String(await triggerGolden({ page: "trigger-edit", pageDigest: triggerEntryDigest(FF_LABEL), trigger: { type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"], image: "ghcr.io/acme/pi-job:5.5.0" } }));
    return openSlotIn(openedLine(page, "venue"), /<form class="act wae-own"(?:(?!<\/form>).)*value="image".*?<\/form>/s.exec(page)[0], answerHtml(answer, 200, "the job image changed"));
  },
  // A file refuses an image the loader refuses, in the loader's words, before any ticket.
  "trigger-image-refused.operator": async () => {
    const answer = await fileFormWorld().preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(FF_LABEL), key: "image", value: "-pi-job" });
    const page = String(await triggerGolden({ page: "trigger-edit", pageDigest: triggerEntryDigest(FF_LABEL), trigger: { type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"], image: "ghcr.io/acme/pi-job:5.5.0" } }));
    return openSlotIn(openedLine(page, "venue"), /<form class="act wae-own"(?:(?!<\/form>).)*value="image".*?<\/form>/s.exec(page)[0], answerHtml(answer, 400, "an image the loader refuses"));
  },
  "trigger-arm-preview.operator": async () => {
    const answer = await fileFormWorld().preview("trigger-arm", { index: 1, pageDigest: triggerEntryDigest(FF_SPENT) });
    return openSlotAfter(String(await TRIGGER_DRAW["trigger-spent.operator"]()), "p-wahc-line", { inner: answerHtml(answer, 200, "a spent one-shot armed again") });
  },
  // Issue #1359 row 6: a watch rule changed on its Edit tab's watch form, its higher limits each on a line of their own.
  "watch-rule-preview.operator": async () => {
    const { world, body } = await watchFormWorld();
    const answer = await world.preview("watch-set", body({ maxCostUsd: "$0.80", perDay: "20" }));
    return openSlotIn(String(await AUTOMATION_DRAW["automation-edit-watch.operator"]()), `<div id="${EDIT_CHANGE_AT}"></div>`, answerHtml(answer, 200, "a watch rule's higher limits"));
  },
  // A watch rule's Edit tab whose page is out of date: its rule changed since it was drawn.
  "automation-watch-stale.operator": async () => {
    const { world, body } = await watchFormWorld();
    const answer = await world.preview("watch-set", { ...body({ perDay: "20" }), ruleDigest: "a".repeat(64) });
    return openSlotIn(String(await AUTOMATION_DRAW["automation-edit-watch.operator"]()), `<div id="${EDIT_CHANGE_AT}"></div>`, answerHtml(answer, 409, "a page out of date"));
  },
  // New automation's watch form: a source and a rule on it, in one preview, each widening on its own line.
  "automation-watch-preview.operator": async () => {
    const { world } = await watchFormWorld();
    const answer = await world.preview("watch-set", NEW_WATCH);
    return openSlotIn(String(await AUTOMATION_DRAW["automation-new-watch.operator"]()), '<div id="wae-new-at"></div>', answerHtml(answer, 200, "a new source and a rule on it"));
  },
  // A secret's value pasted where its variable's name goes: refused under its box, in words that never repeat it.
  "automation-watch-refused.operator": async () => {
    const { world } = await watchFormWorld();
    const answer = await world.preview("watch-set", { ...NEW_WATCH, secretEnv: "s3cr3t-value-pasted" });
    assert.equal(answer.body.field, "secretEnv");
    assert.ok(!answer.body.html.includes("s3cr3t"), "the refusal never repeats what was typed");
    const page = once(String(await AUTOMATION_DRAW["automation-new-watch.operator"]()), '<p class="field__err" data-field-error="secretEnv" hidden></p>', String(html`<p class="field__err" data-field-error="secretEnv">${answer.body.error}</p>`), "its box's slot");
    return openSlotIn(page, '<div id="wae-new-at"></div>', answerHtml(answer, 400, "a secret's value"));
  },
  // New automation's learning form: a learning automation in shadow, what it may spend said on its own line.
  "automation-learn-preview.operator": async () => {
    const { world } = await watchFormWorld();
    const answer = await world.preview("dispatcher-set", NEW_LEARN);
    return openSlotIn(String(await AUTOMATION_DRAW["automation-new-learning.operator"]()), '<div id="wae-new-at"></div>', answerHtml(answer, 200, "a new learning automation"));
  },
  // release-watch's step may cost more: every open workflow of it stops at its next step, said on its own line.
  "automation-learn-stops.operator": async () => {
    const { world, triggersPath } = await watchFormWorld();
    const drawn = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).dispatchers["release-watch"];
    const answer = await world.preview("dispatcher-set", { ...dispatcherFormValues("release-watch", drawn), stepCap: "$0.20", expectedDigest: fileFormValueDigest(drawn) });
    return openSlotIn(String(await AUTOMATION_DRAW["automation-new-learning-steps.operator"]()), '<div id="wae-new-at"></div>', answerHtml(answer, 200, "a step that may cost more"));
  },
  // infra-dispatch moved from shadow to steps: it starts paid steps, said as the widening it is.
  "automation-learn-widening.operator": async () => {
    const { world, triggersPath } = await watchFormWorld();
    const drawn = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).dispatchers["infra-dispatch"];
    const answer = await world.preview("dispatcher-set", { ...dispatcherFormValues("infra-dispatch", drawn), dmode: "workflow", stepModel: "openrouter/deepseek/deepseek-v3.2", task: "Follow the failure until it settles.", stepCap: "$0.10", maxUsd: "$1.00", wakes: ["shop-5xx"], expectedDigest: fileFormValueDigest(drawn) });
    return openSlotIn(String(await AUTOMATION_DRAW["automation-new-learning-shadow.operator"]()), '<div id="wae-new-at"></div>', answerHtml(answer, 200, "shadow to steps"));
  },
  // Issue #1359: a rule's Delete, in red, from its row: its findings are kept, and Undo adds it back at its row.
  "watch-delete-preview.operator": async () => {
    const answer = await fileFormWorld().preview("watch-rule-set", { id: "checkout-errors", rule: null, expectedDigest: fileFormValueDigest(FF_RULE) });
    return openSlotAfter(await watchFormsPage(), "p-wwc-rules", { inner: answerHtml(answer, 200, "a watch rule deleted") });
  },
  // Issue #1359: a source's Delete while a rule still reads it, refused in the card's words.
  "watch-delete-refused.operator": async () => {
    const answer = await fileFormWorld().preview("watch-source-set", { id: "prod-logs", source: null, expectedDigest: fileFormValueDigest(FF_SOURCE) });
    return openSlotAfter(await watchFormsPage(), "p-wwc-rules", { inner: answerHtml(answer, 409, "a source a rule reads") });
  },
  // Issue #1359: Preview adoption opens the proposal's blocks under what adopting does, and a board that moved meanwhile refuses it.
  "watch-adopt-preview.operator": async () => {
    const answer = await actionWorld({ watch: watchStoreFixture(NOW) }).preview("board-adopt", { rule: "shop-5xx", expectedVersion: 2, proposalId: "proposal-1" });
    return openSlotAfter(await drawWatch("watch-board", "rule=shop-5xx&finding=finding-1", watchStoreFixture(NOW)), "p-wwl-board", { inner: answerHtml(answer, 200, "a proposal adopted") });
  },
  "watch-adopt-changed.operator": async () => {
    const store = watchStoreFixture(NOW);
    const board = await store.readBoard();
    const answer = await actionWorld({ watch: { ...store, readBoard: async () => ({ ...board, version: 3 }) } }).preview("board-adopt", { rule: "shop-5xx", expectedVersion: 2, proposalId: "proposal-1" });
    return openSlotAfter(await drawWatch("watch-board", "rule=shop-5xx&finding=finding-1", store), "p-wwl-board", { inner: answerHtml(answer, 409, "a board that moved") });
  },
  "answer-rule-preview.operator": async () => {
    const answer = await fileFormWorld().preview("answer-rule-set", { id: FF_ANSWER.id, expectedDigest: fileFormValueDigest(FF_ANSWER), rule: { ...FF_ANSWER, maxCostUsd: "0.10" } });
    return openSlotAfter(await renderAnswererState("rules", "operator", { now: NOW }), "p-warc-set", { inner: answerHtml(answer, 200, "an answer rule's cap raised") });
  },
  // Issue #1359, the WorkResidentEditCalm card: its Edit tab's change beside the form, a day at most and a host it may reach, the host
  // a widening on its own line; a value the loader refuses, in the planner's words; a model its sign-in does not offer, said and
  // still confirmable; and adding one from nothing, its preview under the form, and the name the page holds refused.
  "resident-edit-preview.operator": async () => {
    const answer = await residentFormWorld().preview("resident-edit", { name: "triage", dayHoldUsd: "5.00", egress: ["openrouter.ai", "api.openai.com", "api.github.com"], expectedDigest: TRIAGE_DIGEST });
    return openSlotIn(String(await RESIDENTS_DRAW["resident-edit.operator"]()), `<div id="${RESIDENT_CHANGE_AT}"></div>`, answerHtml(answer, 200, "a resident's egress widened"));
  },
  "resident-edit-refused.operator": async () => {
    const answer = await residentFormWorld().preview("resident-edit", { name: "triage", cpus: "0", expectedDigest: TRIAGE_DIGEST });
    return openSlotIn(String(await RESIDENTS_DRAW["resident-edit.operator"]()), `<div id="${RESIDENT_CHANGE_AT}"></div>`, answerHtml(answer, 409, "a size the loader refuses"));
  },
  "resident-model-not-offered.operator": async () => {
    const answer = await residentFormWorld({ catalogHeld: () => [{ provider: "openai", kind: "subscription" }] }).preview("resident-edit", { name: "triage", models: ["openai/gpt-5-nano"], egress: ["api.openai.com"], expectedDigest: TRIAGE_DIGEST });
    return openSlotIn(String(await RESIDENTS_DRAW["resident-edit.operator"]()), `<div id="${RESIDENT_CHANGE_AT}"></div>`, answerHtml(answer, 200, "a model its sign-in does not offer"));
  },
  "resident-add-preview.operator": async () => {
    const answer = await fileFormWorld().preview("resident-add", { name: "release-notes", purpose: "Keep the release notes up to date", models: ["openrouter/deepseek/deepseek-v3.2"], command: "/release-notes", dayHoldUsd: "2.00", pages: { questions: true }, folder: "/srv/pi/residents/release-notes" });
    return openSlotAfter(String(await RESIDENTS_DRAW["resident-new.operator"]()), "p-waon-own", { inner: answerHtml(answer, 200, "adding one from nothing") });
  },
  // Resume from the list's Needs a look, and Restart at its page's head: what each preview says before its Confirm.
  // Resume from Needs a look: triage, which the list draws stopped by a crash loop its worker on build3 stored two minutes ago,
  // with $2.04 of its $4.00 day settled (residents-goldens.mjs NEEDS_READ), so the preview is of the one it resumes.
  "residents-resume-preview.operator": async () => {
    const at = new Date(NOW - 2 * 60_000).toISOString();
    const residents = {
      block: () => ({ entries: { triage: { ...RESIDENTS.triage, side: "model", dayHoldMicros: 4_000_000 } } }),
      stored: async () => ({ row: { kind: "crash-loop", by: "build3", at, raw: JSON.stringify({ kind: "crash-loop", by: "build3", at }) } }),
      read: async () => ({ residents: [{ name: "triage", spend: { day: new Date(NOW).toISOString().slice(0, 10), settledMicros: 2_040_000, heldMicros: 0, spent: false } }] }),
    };
    const answer = await actionWorld({ residents, fleet: { snapshot: async () => ({ ...SNAPSHOT, queue: { ...SNAPSHOT.queue, paused: false, queues: [] } }) } }).preview("resident-resume", { name: "triage" });
    return openSlotAfter(String(await RESIDENTS_DRAW["residents-needs.operator"]()), "p-waoc-look", { inner: answerHtml(answer, 200, "Resume from Needs a look") });
  },
  "resident-restart-preview.operator": async () => {
    const residents = {
      block: () => ({ entries: { labeler: { ...RESIDENTS.labeler, side: "writer" } } }),
      stored: async () => ({ row: null }),
      restartAsked: async () => ({ row: null }),
      read: async () => ({ residents: [{ name: "labeler", status: { state: "running", at: new Date(NOW - 4000).toISOString() } }] }),
    };
    const answer = await actionWorld({ residents, fleet: { snapshot: async () => ({ ...SNAPSHOT, queue: { ...SNAPSHOT.queue, paused: false, queues: [] } }) } }).preview("resident-restart", { name: "labeler" });
    return openSlotAfter(String(await RESIDENTS_DRAW["resident-edit-writer.operator"]()), "p-wrec-form", { inner: answerHtml(answer, 200, "Restart at its head") });
  },
  "resident-add-new-refused.operator": async () => {
    const answer = await fileFormWorld().preview("resident-add", { name: "new", purpose: "Keep the release notes up to date", models: ["openrouter/deepseek/deepseek-v3.2"], command: "/release-notes", dayHoldUsd: "2.00" });
    return openSlotAfter(String(await RESIDENTS_DRAW["resident-new.operator"]()), "p-waon-own", { inner: answerHtml(answer, 400, "the name new") });
  },
  // Issue #1359: Delete of a pair, one preview and one Confirm that also takes it out of each entry that names it, with an Undo
  // that puts every entry back; one that stands alone; and a plain delete of a pair's, refused in the planner's words.
  "resident-delete-pair-preview.operator": async () => {
    const answer = await pairWorld().preview("resident-delete", { name: "triage", unpair: true });
    return openSlotAfter(String(await RESIDENTS_DRAW["resident-history.operator"]()), "p-wrhc-delete", { inner: answerHtml(answer, 200, "a pair's delete") });
  },
  "resident-delete-alone-preview.operator": async () => {
    const answer = await pairWorld().preview("resident-delete", { name: "archivist" });
    return openSlotAfter(String(await RESIDENTS_DRAW["resident-history-alone.operator"]()), "p-wrhc-delete", { inner: answerHtml(answer, 200, "a delete alone") });
  },
  "resident-delete-refused.operator": async () => {
    const answer = await pairWorld().preview("resident-delete", { name: "triage" });
    return openSlotAfter(String(await RESIDENTS_DRAW["resident-history.operator"]()), "p-wrhc-delete", { inner: answerHtml(answer, 409, "a plain delete of a pair's") });
  },
  "spend-rebase-preview.operator": async () => {
    const file = `89abcdef${"0".repeat(56)}`;
    const stray = `01234567${"0".repeat(56)}`;
    const answer = await actionWorld({ rm: { envelopeJobCap: () => null, readEnvelope: () => ({ envelope: { window: "month" }, digest: file, projects: [] }), readAllocations: async () => ({ expected: stray, state: { envelopeDigest: file }, log: [] }) } }).preview("envelope-rebase", {});
    return openSlotAfter(String(await SPEND_DRAW["spend-split-expected-other.operator"]()), "p-wsbs-state", { inner: answerHtml(answer, 200, "Re-base") });
  },
});
export const FILE_FORM_CONFIRM_STATES = Object.freeze(Object.keys(FILE_FORM_CONFIRM));

/**
 * Issue #1145: the Models page's role edit, through the real planner and the real action table against a real triggers
 * file holding the page's roles, and the real read of the jobs in line over three canned ones: gh-4f21 names the editor
 * role with the provider the role has now, gh-c9e1 names it with none, and (issue #1150) cli-7d02 names no model, so it
 * runs on the deployment default, which PI_ALLOWED_MODELS does not list and only the editor role puts on its list. Issue
 * #1155: the one live host, mini2, holds a key for anthropic only, so gh-c9e1, which the move puts on openai, is named for
 * that host; its image declares every capability.
 */
function modelRoleWorld() {
  const dir = tempDir("panel-goldens-roles-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), projectsFile: null, globalPiDir: null };
  nodeFs.writeFileSync(paths.triggersPath, `${JSON.stringify({ modelRoles: { default: { planner: "anthropic/claude-opus-4-5", editor: "anthropic/claude-sonnet-4-5" }, web: { planner: "openai/gpt-5" } }, triggers: [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "frontend-fix", model: "role:editor" } }] }, null, 2)}\n`);
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  const jobs = { "gh-4f21": { kind: "github", repo: "acme/web", provider: "anthropic", model: "role:editor" }, "gh-c9e1": { kind: "github", repo: "acme/web", model: "role:editor" }, "cli-7d02": { kind: "github", repo: "acme/web" } };
  const waiting = { rows: Object.keys(jobs).map((jobId) => ({ queue: "pi-jobs", jobId })) };
  return createModelRoleActions({ paths, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-4-5", PI_ALLOWED_MODELS: "anthropic/claude-opus-4-5" }, now: () => NOW, checkModelsKnown: () => ({ ok: true }),
    readRoleSkew: (judge) => RM.readModelRoleSkew({ waiting, judge, lookupJob: async (_queue, id) => ({ data: jobs[id] }), readHosts: async () => ({ hosts: [{ name: "mini2", routes: "true", image: "pi-job:5.5.0", imageCaps: [...new Set(CAPABILITY_GATES.flatMap((gate) => [gate.token, ...(gate.also ?? [])]))], credProviders: ["anthropic"] }] }) }) });
}
const MODEL_ROLE_CONFIRM = Object.freeze({
  // The editor role moved to another provider: the job in line that names the role's old provider, the one whose
  // default the move takes off its list, and the one the move puts on a provider the host holds no key for (issue #1155),
  // each by the worker's reason.
  "models-role-preview-jobs.operator": async () => {
    const answer = await actionWorld({ modelRoles: modelRoleWorld() }).preview("model-role-edit", { scope: "default", role: "editor", model: "openai/gpt-5" });
    return openSlotAfter(String(await MODELS_EDIT_DRAW["models-edit-populated.operator"]()), "p-wmec-role", { inner: answerHtml(answer, 200, "a role edit a job in line conflicts with") });
  },
});
export const MODEL_ROLE_CONFIRM_STATES = Object.freeze(Object.keys(MODEL_ROLE_CONFIRM));

export const LONG_NAMES = Object.freeze({
  host: `build-${"x".repeat(51)}-gpu-03`,
  gone: `gone-${"y".repeat(51)}-node-07`,
  peer: `peer-${"w".repeat(51)}-node-11`,
  cron: `report-${"z".repeat(CRON_ID_MAX - "report--weekly".length)}-weekly`,
});

/**
 * The long names' overview: build3 renamed `LONG_NAMES.host` in the registry and in `queueCounts` (where a host's own
 * queue is read), that queue paused (so the Hosts head's chip, the host's row and the Queues line draw it), a job in it
 * waiting for its slot (gh-4a7e still holds one there, so the row names the host twice), a job in `LONG_NAMES.gone`'s
 * queue (the stray-queue sentence and its Queues entry), a long doctor label, and `LONG_NAMES.cron` next in Scheduled.
 */
function longNamesSnapshot() {
  const { host, gone, cron } = LONG_NAMES;
  const base = overviewSnapshot();
  const label = `Job image ghcr.io/edgehero/pi-dispatch-job@sha256:${"a".repeat(64)} is not pulled on this host`;
  return overviewSnapshot({
    queue: { ...base.queue, pausedPartial: true },
    queueCounts: base.queueCounts.map((q) => (q.queue === "pi-jobs@build3" ? { ...q, queue: `pi-jobs@${host}`, paused: true } : q)),
    hostBudgets: base.hostBudgets.map((h) => (h.name === "build3" ? { ...h, name: host } : h)),
    doctor: { hosts: [doctorRow(host, HOUR, { ok: 39, checks: [{ id: "image.1", level: "fail", label }] })], more: 0 },
    waiting: RM.withGoneHosts(waitingOf([
      waitRow({ jobId: "gh-c9e1", queue: `pi-jobs@${host}`, bucket: "slot", why: "host-slot", known: true, project: "billing", projectFrom: "record", host, queuedAt: NOW - 3 * MIN }),
      waitRow({ jobId: "gh-z7a0", queue: `pi-jobs@${gone}`, bucket: "slot", why: "host-slot", known: true, project: "web", projectFrom: "record", host: gone, queuedAt: NOW - 9 * MIN }),
    ]), { hosts: [{ name: host }] }),
    schedulers: [{ key: cron, name: cron, pattern: "0 6 * * 1", next: NOW + 2 * HOUR, overdueMs: 0 }, ...base.schedulers],
  });
}

/**
 * The overview with two hosts of the longest names (`LONG_NAMES.host` for build3, `LONG_NAMES.peer` for mini2), in the
 * registry and in `queueCounts`, the queues of those named in `paused` paused (the fleet partly paused, so the Hosts
 * card offers Resume fleet beside each host's own pause), the shared queue and mini1's running. The confirm bars over
 * it name those queues: a fleet resume's Undo both paused ones, a host queue's pause its one.
 */
function longQueuesSnapshot(paused) {
  const { host, peer } = LONG_NAMES;
  const base = overviewSnapshot();
  const renamed = { build3: host, mini2: peer };
  const name = (n) => renamed[n] ?? n;
  return overviewSnapshot({
    queue: { ...base.queue, pausedPartial: paused.length > 0 },
    queueCounts: base.queueCounts.map((q) => {
      const at = q.queue.indexOf("@");
      if (at < 0) return q;
      const of = name(q.queue.slice(at + 1));
      return { ...q, queue: `pi-jobs@${of}`, paused: paused.includes(of) };
    }),
    hostBudgets: base.hostBudgets.map((h) => ({ ...h, name: name(h.name) })),
  });
}

// ---- the states ----------------------------------------------------------------------------------------------------------

/**
 * Every panel golden, `<state>.<role>`, in the order the cards name them, each a function drawing its whole page. A
 * closed list: a file under `panels/` that is not one of these fails `console-panel-goldens.test.mjs`.
 */
/** The run cards' states, rendered through the production panel table without transcript text. */
const LET_GO = settledBy({ name: "api-118", item: "api#118", hours: 1, runId: WENT_ON }).record;
const LET_GO_WORKING = Object.freeze({ id: WENT_ON, rec: null, chat: { state: "active", mode: "none", jobState: "active" }, activeRun: { target: "acme/api#118", kind: "github", host: "mini1", project: "api", backend: "podman", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 40, queue: "pi-jobs", startedAt: new Date(NOW - 12 * MIN).toISOString(), queuedAt: new Date(NOW - 14 * MIN).toISOString(), triggerIndex: 0, triggerType: "label" } });
const letGoOnQueued = () => runCard({ id: WENT_ON, rec: null, chat: { state: "finished", mode: "none", jobState: "waiting" }, waiting: waitingOf([{ ...WAITING_BY_BUCKET.slot[0], jobId: WENT_ON, target: "acme/api#118", project: "api", queue: "pi-jobs", attemptsMade: 0, stalled: 0, recovery: false, schedulerNext: false }]), runCouncil: LET_GO, runCouncilReplies: "all" });
export async function runCard({ role = "operator", rec = record({ jobId: "gh-pulse", maxTurns: 40, turns: 14, triggerIndex: 0, triggerType: "comment" }), chat = { state: "finished", mode: "fork", jobState: "completed" }, transcript = { exists: false }, id = null, readOnly = false, ...extra } = {}) {
  const data = { now: NOW, env: {}, run: rec ? { record: rec, source: "local" } : { missing: true }, chat, transcript, children: [], childrenSearched: 50, ...extra };
  const result = await renderPage("run", { query: { id: id ?? rec?.jobId ?? "gh-pulse" }, session: role === "operator" ? OPERATOR : VIEWER, data, readOnly });
  return String(result.html);
}
/**
 * Issue #752: a steer-armed job at work, the page the READMEs open their first stage with. Its progress is the fixture's
 * running job's (`console-pages-harness.mjs`), the agent's note and phases included, and one steer has already reached it.
 * The transcript's entries arrive over the page's stream, so the golden holds its empty box and `launch/console-render.mjs`
 * feeds it.
 */
const STEER_TEXT = "Leave the payments reader for a later pull request, and say so in this one.";
const LIVE_ARMED = Object.freeze({
  id: "gh-b3d7",
  rec: null,
  chat: { state: "active", mode: "live", jobState: "active" },
  transcript: { exists: true },
  activeRun: { target: "acme/billing#259", kind: "github", host: "mini1", project: "billing", backend: "podman", flow: "migrate", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 40, queue: "pi-jobs@mini1", startedAt: new Date(NOW - 12 * MIN).toISOString() },
  inbox: { found: true, steer: true, state: "active", open: true, entries: [{ id: "a1b2c3d4", mode: "steer", source: "console", state: "delivered", at: NOW - 70_000, by: "ops", bytes: Buffer.byteLength(STEER_TEXT) }] },
  progress: { v: 1, interrupted: 0, prior: null, startedAt: NOW - 12 * MIN, updatedAt: NOW - 2_000, ended: false, outcome: null, commentId: null, turn: 7, steps: 12, failed: 1, running: [{ tool: "bash", since: NOW - 40_000 }], recent: [{ tool: "read", status: "ok", durationMs: 120, at: NOW - 90_000 }, { tool: "bash", status: "error", durationMs: 2300, at: NOW - 60_000 }, { tool: "edit", status: "ok", durationMs: null, at: NOW - 45_000 }], phase: { index: 1, done: 3, total: 10 }, phases: ["survey", "migrate the schema", "verify", "report"], note: "three of ten tables migrated" },
});
// Issue #920: a run that kept a screenshot and a cleaned report, and dropped one file over the size limit.
const ARTIFACTS_KEPT = Object.freeze({
  rec: record({ jobId: "gh-pulse", artifacts: { kept: 2, bytes: 190_437, dropped: { size: 1 } } }),
  artifacts: {
    state: "kept",
    counts: { kept: 2, bytes: 190_437, dropped: { size: 1 } },
    files: [
      { name: "after.png", size: 184_213, sha256: "a".repeat(64), type: "image/png", scrubbed: false },
      { name: "e2e-report.txt", size: 6224, sha256: "b".repeat(64), type: "text/plain", scrubbed: true },
    ],
    dropped: { size: 1 },
    keepUntil: new Date(NOW + 14 * 24 * HOUR).toISOString(),
  },
});
// Issue #1405: the same run, whose request showed a screenshot: an operator's file, and for anyone else one more of them.
const ARTIFACTS_REQUEST = Object.freeze({
  rec: record({ jobId: "gh-pulse", artifacts: { kept: 3, bytes: 249_829, dropped: { size: 1 } } }),
  artifacts: { ...ARTIFACTS_KEPT.artifacts, counts: { kept: 3, bytes: 249_829, dropped: { size: 1 } }, requestCount: 1, requestFiles: [{ name: "test-report.png", size: 59_392, sha256: "c".repeat(64), type: "image/png", scrubbed: false, request: true }] },
});
// Issue #942: a run whose two files mini2 kept, read from mini2 as `artifacts` answers in `state` (and `why`).
const artifactsOnMini2 = (artifacts) => ({ rec: record({ jobId: "gh-pulse", host: "mini2", artifacts: { kept: 2, bytes: 190_437, dropped: {} } }), artifacts: { host: "mini2", counts: { kept: 2, bytes: 190_437, dropped: {} }, ...artifacts } });
// Issue #834: a cron run on a repository whose trigger holds a merge grant, and the gate's decision on its pull request.
const GATE_FACTS = Object.freeze({ grant: "held", author: "file", clean: "clean", pullRequest: "job", branch: "ready", files: { state: "read", files: 3, lines: 41 }, review: "approve", checks: "passed", stop: "clear" });
const GATE_RUN = () => record({ jobId: "repeat:docs:1764903600000", kind: "github", target: "acme/web", flow: "tidy-docs" });
// Issue #1309: This work, the WorkRunCalm card's p-wr-work, from the item's work record as the console reads it (no check
// names, no ETags). The card's sample: web#516's two runs, its pull request open, checks passed, approved, merging cleanly.
const WORK_RUN = () => record({ jobId: "gh-4c2e", kind: "github", target: "acme/web#516", flow: "frontend-fix" });
const WORK_RECORD = () => ({
  v: 1, item: "github:acme/web#516", type: "issue", project: "web", spentMicros: 890_000, spentEarlierMicros: 0,
  runs: [
    { runId: "gh-4c2e", flow: "frontend-fix", triggerIndex: 0, outcome: "completed", reason: "completed", cause: "start", endedAt: NOW - 52 * MIN, settledMicros: 710_000, attempts: ["1"], final: true },
    { runId: "gh-77d0", flow: "frontend-fix", triggerIndex: 1, outcome: "completed", reason: "completed", cause: "comment", endedAt: NOW - 31 * MIN, settledMicros: 180_000, attempts: ["1"], final: true },
  ].sort((a, b) => b.endedAt - a.endedAt),
  pr: { number: 523, state: "open", draft: false, head: "3f2a1c9".padEnd(40, "0"), baseHash: "b".repeat(16), ours: true, closedAt: null, movedAt: NOW - 52 * MIN }, prs: [],
  checks: { state: "passed", unit: "check", passed: 9, failed: 0, pending: 0 }, review: "approved", mergeable: "clean", measured: true,
  gate: null, itemState: "open", look: null, unreadable: false, since: NOW - 60 * MIN, updatedAt: NOW - 4 * MIN, lookedAt: NOW - 4 * MIN, closedAt: null,
});
/**
 * Issue #1310: the review, the WorkRunCalm card's p-wr-review. web#516's first run, reviewed by the grant's second agent in gh-9c15 once its
 * 9 checks had passed: approved at 3f2a1c9 with two findings, and the same task in the review's other states. The findings are an
 * operator's read; a viewer's load has none.
 */
const REVIEWED_HEAD = "3f2a1c9".padEnd(40, "0");
const REVIEW_FINDINGS = Object.freeze([{ key: "sort-not-stable", line: "Two exports of the same second can swap places between two pages. Sort by id after the date." }, { key: "no-aria-sort", line: "The sorted column has no aria-sort, so a screen reader does not say it is sorted." }]);
const REJECT_FINDINGS = Object.freeze([{ key: "no-test-for-empty", line: "No test covers an export with no rows: the tests pass with the new text taken out." }, { key: "wrong-text-with-filter", line: "With a filter set it says You have no exports, though there are some." }, { key: "button-stays-on", line: "Download stays on for an empty export and gives a <b>file</b> of 0 bytes." }]);
const reviewRun = (runId, micros, at = NOW - 46 * MIN) => ({ runId, flow: "review", triggerIndex: null, outcome: "completed", reason: "completed", cause: "review", endedAt: at, settledMicros: micros, attempts: ["1"], final: true });
const verdictOn = (over = {}) => ({ head: REVIEWED_HEAD, pr: 523, of: "gh-4c2e", runId: "gh-9c15", verdict: "approve", reason: null, count: 2, by: "grant", at: NOW - 46 * MIN, ...over });
const REVIEW_TRIGGER = (over = {}) => ({ index: 0, type: "label", any: ["pi:frontend"], flow: "frontend-fix", mergeGrant: { mode: "shadow", from: ["label"], paths: ["src/export/**"], maxFiles: 10, maxLines: 300, checksWaitMinutes: 120, review: { flow: "review", maxCostUsd: "0.30" } }, ...over });
const reviewWork = (over = {}) => ({ record: { ...WORK_RECORD(), runs: [...WORK_RECORD().runs, reviewRun("gh-9c15", 90_000)].sort((a, b) => b.endedAt - a.endedAt), spentMicros: 980_000, verdicts: [verdictOn()], ...over }, runId: "gh-4c2e" });
/** The same task, rejected: web#521's PR #529 at 6c1d0e2, its 3 findings sent back as round 1 of 3, by its own review (run.review). */
const REJECTED_HEAD = "6c1d0e2".padEnd(40, "0");
const OWN_REVIEW = () => REVIEW_TRIGGER({ mergeGrant: undefined, review: { flow: "review", maxCostUsd: "0.30" } });
const rejectedWork = (over = {}) => reviewWork({ item: "github:acme/web#521", pr: { ...WORK_RECORD().pr, number: 529, head: REJECTED_HEAD }, review: "none", verdicts: [verdictOn({ head: REJECTED_HEAD, pr: 529, verdict: "reject", count: 3, by: "automation", runId: "gh-a19e" })], runs: [...WORK_RECORD().runs, reviewRun("gh-a19e", 110_000)].sort((a, b) => b.endedAt - a.endedAt), followUps: { word: "held", why: "in-flight", cause: "review", try: 1, of: 3, since: NOW - 40 * MIN, sent: 1, wouldSend: 0, ran: 1 }, ...over });
const REVIEW_RUN = () => record({ jobId: "gh-4c2e", kind: "github", target: "acme/web#516", flow: "frontend-fix", triggerIndex: 0, triggerType: "label" });
const REJECTED_RUN = () => record({ jobId: "gh-4c2e", kind: "github", target: "acme/web#521", flow: "frontend-fix", triggerIndex: 0, triggerType: "label" });

/**
 * Issue #1355: the steps a run's skill declares, as the worker's steps key and its record hold them: the WorkRunLiveCalm
 * card's own run, frontend-fix on its third step of five.
 */
const DECLARED_STEPS = Object.freeze({
  skill: "frontend-fix", source: "repository", commit: "9c1e2f4".padEnd(40, "0"), reported: true,
  steps: [{ id: "read", name: "Read the issue and the code" }, { id: "reproduce", name: "Reproduce it in a browser" }, { id: "fix", name: "Change the code" }, { id: "check", name: "Run the browser tests", uses: "playwright-check" }, { id: "open-pr", name: "Open the pull request", uses: "screenshot-diff" }],
});
const STEPS_LIVE = () => ({
  rec: null, id: "gh-8d14", chat: { state: "active", mode: "live", jobState: "active" }, inbox: { found: true, steer: false, state: "active", open: false, entries: [] },
  activeRun: { target: "acme/web#520", kind: "github", host: "mini2", project: "web", backend: "local", flow: "frontend-fix", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 40, queue: "pi-jobs@mini2", startedAt: new Date(NOW - 14 * MIN).toISOString() },
  progress: { ...LIVE_ARMED.progress, startedAt: NOW - 14 * MIN, phase: { index: 2, done: 2, total: 3 }, phases: DECLARED_STEPS.steps.map((s) => s.name), note: "two of three files changed", skillSteps: { ...DECLARED_STEPS, reached: [0, 1, 2], last: 2 }, stepNotes: [{ step: 0, note: "the exports table and its query" }, { step: 1, note: "exports came back in insertion order" }, { step: 2, note: "two of three files changed" }] },
});
const stepsRun = (extra) => runCard({ role: "viewer", rec: record({ jobId: "gh-8d14", target: "acme/web#520", flow: "frontend-fix", turns: 31, maxTurns: 40, progress: { turns: 31, steps: 58, failed: 2, toolMs: 412_000, longestStepMs: 96_000, phasesDeclared: 5, lastPhaseIndex: 4, tools: { read: 21, bash: 18, edit: 14, report_progress: 5 } }, ...extra }) });
/** The WorkTaskCalm card's question on the page of the run that asked it, as an operator's load reads it. */
const RUN_ASKS = Object.freeze({
  rec: record({ jobId: ASK.jobId, target: "acme/api#131", project: "api", flow: "triage", reason: "awaiting-input", question: { id: ASK.question.id, generation: 1, role: "ask", mode: "resume", cue: "decision" }, request: ASK.request, tokens: { input: 41_200, output: 2_900, total: 44_100, cost: 0.12 }, dollars: { reservedMicros: 1_000_000 }, session: { resumed: false, reason: "absent", bytes: 4096 }, startedAt: new Date(NOW - 37 * MIN).toISOString(), endedAt: new Date(NOW - 26 * MIN).toISOString() }),
  chat: { state: "parked", mode: "reply", jobState: "completed" }, chatAnswer: { ok: true, limitMicros: 1_000_000 },
  question: { question: ASK.question }, requestTexts: { texts: { [ASK.question.id]: ASK_TEXT } }, questionChoices: { choices: { [ASK.question.id]: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }] } },
  waiting: { rows: [{ jobId: "gh-2f9b", item: "github:acme/api#131" }, { jobId: "gh-c9e1", item: "github:acme/api#163" }], truncated: false },
  work: { record: { v: 1, item: "github:acme/api#131", type: "issue", project: "api", spentMicros: 120_000, spentEarlierMicros: 0, runs: [{ runId: ASK.jobId, flow: "triage", triggerIndex: 1, outcome: "completed", reason: "awaiting-input", cause: "start", endedAt: NOW - 26 * MIN, settledMicros: 120_000, attempts: ["1"], final: true }], pr: null, prs: [], checks: null, review: null, mergeable: null, measured: true, gate: null, itemState: "open", look: null, unreadable: false, since: NOW - 37 * MIN, updatedAt: NOW - 6 * MIN, lookedAt: NOW - 6 * MIN, closedAt: null } },
  transcript: { exists: true, ended: true, outcome: "completed" },
});
/** The same run, asking in words to reach two hosts it was refused (issue #1416). */
const RUN_ASKS_HOSTS = Object.freeze({
  ...RUN_ASKS, questionChoices: undefined, question: { question: { ...ASK.question, options: "free-text" } },
  requestTexts: { texts: { [ASK.question.id]: { text: "The tests need the package registry and its files. May I reach them?", request: { egressHosts: ["registry.yarnpkg.com", ".files.example.com"], held: { hosts: 1 } } } } },
});
/** A To do on the page of the run that asked it (issue #1470), due and as a viewer reads it. */
export const RUN_TODO = (record = todoRecord({ ticks: TODO_TICKED })) => ({
  rec: globalRecord(record), chat: { state: "finished", mode: "none", jobState: "completed" }, todoCheck: { ok: true, limitMicros: 1_000_000 },
  question: { question: todoRow(record).question }, requestTexts: { texts: todoTexts(record) }, waiting: { rows: [], truncated: false },
  transcript: { exists: true, ended: true, outcome: "completed" },
});
const globalRecord = (r) => record({ jobId: r.askedRunId, target: "acme/docs#93", project: "docs", flow: r.flow, question: { id: TODO_ID, generation: 1, role: "ask", mode: "fresh", cue: "action" }, request: { priority: "normal", blocks: 0, choices: 0, details: 2, links: 2 }, dollars: { reservedMicros: 1_000_000 }, startedAt: new Date(NOW - 70 * MIN).toISOString(), endedAt: new Date(NOW - 67 * MIN).toISOString() });
/** What api's council made of that question, as its record says it. */
const SPLIT = CAME.split({ ...ASK, project: "api" }).record;
const RUN_CARD_STATES = {
  // Issue #1355: the steps the skill declares, on a running job for each role, on a run that has ended, and unreadable.
  "run-steps.operator": () => runCard(STEPS_LIVE()),
  "run-steps.viewer": () => runCard({ ...STEPS_LIVE(), role: "viewer" }),
  "run-steps-ended.viewer": () => stepsRun({ skillSteps: { ...DECLARED_STEPS, reached: [0, 1, 2, 4], last: 4 } }),
  "run-steps-unreadable.viewer": () => stepsRun({ flow: "triage", skillSteps: { skill: "triage", source: "repository", commit: DECLARED_STEPS.commit, unreadable: { line: 9, fault: "no-id" } } }),
  // Steps and the skills they call with the longest names there can be, none with a space.
  "run-steps-long.viewer": () => stepsRun({ skillSteps: { ...DECLARED_STEPS, skill: "s".repeat(64), steps: DECLARED_STEPS.steps.map((step, i) => ({ ...step, name: "W".repeat(64), uses: `${i}`.repeat(64) })), reached: [0], last: 0 } }),
  // A skill with no steps whose text names another: the WorkRunCalm card's possible calls, marked as a guess.
  "run-possible-calls.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gh-90b2", target: "acme/web#518", flow: "answer", progress: { turns: 6, steps: 9, failed: 0, toolMs: 21_000, longestStepMs: 9_000, phasesDeclared: 3, lastPhaseIndex: 2, tools: { read: 6, bash: 3 } } }), possibleCalls: { skill: "answer", names: ["pr-note"], where: "acme/web", commit: DECLARED_STEPS.commit } }),
  // Issue #1309: This work, as the WorkRunCalm card draws it; on a forge whose reads were not measured, past the bounds, as a
  // viewer reads it; and a work record Valkey did not answer for.
  "run-work.operator": () => runCard({ rec: WORK_RUN(), work: { record: WORK_RECORD() } }),
  "run-work-unmeasured.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gl-91aa", kind: "gitlab", target: "acme/web!88", flow: "frontend-fix" }), work: { record: { ...WORK_RECORD(), item: "gitlab:acme/web!88", type: "pull_request", runs: [{ ...WORK_RECORD().runs.find((r) => r.runId === "gh-77d0"), runId: "gl-91aa", cause: "follow-up", final: false, outcome: "failed", reason: "infra" }], spentMicros: 180_000, pr: { ...WORK_RECORD().pr, number: 88, ours: null, draft: true }, checks: { state: "pending", unit: "pipeline", passed: null, failed: null, pending: null }, review: "unknown", mergeable: "unknown", measured: false, look: "capped" } } }),
  "run-work-unread.operator": () => runCard({ rec: WORK_RUN(), work: { unread: true } }),
  // Issue #1310: the review, as the WorkRunCalm card draws it, and in its other states: rejected and sent back as a follow-up, the same
  // findings twice to a person, an older job image's verdict alone, one that never came back, waiting for its checks or for a
  // second look at a head with no checks, as a viewer reads one, and what it found no longer kept.
  "run-review.operator": () => runCard({ rec: REVIEW_RUN(), trigger: REVIEW_TRIGGER(), work: reviewWork(), workFindings: { reviews: [{ runId: "gh-9c15", head: REVIEWED_HEAD, pr: 523, at: NOW - 46 * MIN, findings: REVIEW_FINDINGS }] } }),
  "run-review-rejected.operator": () => runCard({ rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork(), workFindings: { reviews: [{ runId: "gh-a19e", head: REJECTED_HEAD, pr: 529, at: NOW - 46 * MIN, findings: REJECT_FINDINGS }] } }),
  "run-review-rejected.viewer": () => runCard({ role: "viewer", rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork() }),
  "run-review-twice.operator": () => runCard({ rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork({ followUps: { word: "stopped", why: "follow-up-repeat", cause: "review", try: 2, of: 3, since: NOW - 3 * MIN, sent: 1, wouldSend: 0, ran: 1 } }), workFindings: { reviews: [{ runId: "gh-a19e", head: REJECTED_HEAD, pr: 529, at: NOW - 46 * MIN, findings: REJECT_FINDINGS }] } }),
  // Issue #1568: by the task's Done means, so each finding says for what it holds the change back.
  "run-review-lines.operator": () => runCard({ rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork(), workFindings: { reviews: [{ runId: "gh-a19e", head: REJECTED_HEAD, pr: 529, at: NOW - 46 * MIN, findings: REJECT_FINDINGS, holds: Object.fromEntries(REJECT_FINDINGS.map((f, i) => [f.key, ["2", "breaks", "security"][i % 3]])) }] } }),
  // Issue #1573: a test nobody ran: one the pipeline can run, on an automation whose follow-ups are off, and one only a person can do.
  "run-review-tests.operator": () => runCard({ rec: REJECTED_RUN(), trigger: { ...OWN_REVIEW(), followUp: { mode: "off" } }, work: rejectedWork({ verdicts: [verdictOn({ head: REJECTED_HEAD, pr: 529, verdict: "reject", count: 1, missing: 1, yours: 1, asked: false, by: "automation", runId: "gh-a19e" })], followUps: null }), workFindings: { reviews: [{ runId: "gh-a19e", head: REJECTED_HEAD, pr: 529, at: NOW - 46 * MIN, findings: REJECT_FINDINGS.slice(0, 1), missing: ["no-test-for-empty"], yours: [{ key: "print-a-label", line: "Print one label on the real printer: nothing here can say whether the <b>paper</b> cuts." }] }] } }),
  "run-review-yours.operator": () => runCard({ rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork({ verdicts: [verdictOn({ head: REJECTED_HEAD, pr: 529, verdict: "reject", count: 0, yours: 1, asked: true, by: "automation", runId: "gh-a19e" })], followUps: null }), workFindings: { reviews: [{ runId: "gh-a19e", head: REJECTED_HEAD, pr: 529, at: NOW - 46 * MIN, findings: [], yours: [{ key: "print-a-label", line: "Print one label on the real printer: nothing here can say whether the <b>paper</b> cuts." }] }] } }),
  "run-review-older.operator": () => runCard({ rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork({ verdicts: [verdictOn({ head: REJECTED_HEAD, pr: 529, verdict: "reject", count: null, by: "automation", runId: "gh-a19e" })], followUps: null }) }),
  "run-review-not-reviewed.operator": () => runCard({ rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork({ verdicts: [verdictOn({ head: REJECTED_HEAD, pr: 529, verdict: null, reason: "not-completed", count: null, by: "automation", runId: "gh-a19e" })], followUps: null }) }),
  "run-review-waiting.operator": () => runCard({ rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork({ verdicts: [], followUps: null, checks: { state: "pending", unit: "check", passed: 4, failed: 0, pending: 5 } }) }),
  "run-review-no-checks.operator": () => runCard({ rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork({ verdicts: [], followUps: null, checks: { state: "none", unit: "check", passed: 0, failed: 0, pending: 0 } }) }),
  "run-review-gone.operator": () => runCard({ rec: REJECTED_RUN(), trigger: OWN_REVIEW(), work: rejectedWork(), workFindings: { reviews: [] } }),
  "run-work-newer.operator": () => runCard({ rec: WORK_RUN(), work: { newer: true } }),
  // Issue #834, merging for real: a run its gate merged with the merge identity, in merge mode.
  "run-merge-gate-merged.operator": () => runCard({ rec: GATE_RUN(), mergeGate: { v: 1, runId: "repeat:docs:1764903600000", at: NOW - 30 * MIN, digest: "e".repeat(64), mode: "merge", head: "7e2c19a5b0d4c3e2f1a09b8c7d6e5f4a3b2c1d0e", pullRequest: 512, outcome: "merged", reason: null, mergeCommit: "9a1b2c3d4e5f60718293a4b5c6d7e8f901234567", facts: { ...GATE_FACTS, identity: "held", merge: "merged" } } }),
  "run-merge-gate-would.operator": () => runCard({ rec: GATE_RUN(), mergeGate: { v: 1, runId: "repeat:docs:1764903600000", at: NOW - 30 * MIN, digest: "e".repeat(64), mode: "shadow", head: "7e2c19a5b0d4c3e2f1a09b8c7d6e5f4a3b2c1d0e", pullRequest: 512, outcome: "would-merge", reason: null, facts: GATE_FACTS, agreement: { person: "merged", at: NOW - 5 * MIN } } }),
  "run-merge-gate-left.viewer": () => runCard({ role: "viewer", rec: GATE_RUN(), mergeGate: { v: 1, runId: "repeat:docs:1764903600000", at: NOW - 30 * MIN, digest: "e".repeat(64), mode: "shadow", head: "7e2c19a5b0d4c3e2f1a09b8c7d6e5f4a3b2c1d0e", pullRequest: 513, outcome: "left", reason: "floor", facts: { ...GATE_FACTS, files: { state: "floor", floor: "manifest", files: 4, lines: 52 }, branch: "unknown" } } }),

  "run-live-armed.operator": () => runCard(LIVE_ARMED),
  // Issue #1356 (the WorkLive card's transcript): the reader scrolled up with 12 entries below, and the run quiet for 4
  // minutes, each as the script writes it (`followingState`, `quietCheck`), so the width check measures both shown.
  "run-transcript-quiet.operator": async () => {
    let out = await runCard(LIVE_ARMED);
    out = once(out, "data-transcript-following>Following</span>", "data-transcript-following>12 new entries below</span>", "the following chip");
    out = once(out, "data-transcript-newest hidden>", "data-transcript-newest>", "Jump to newest");
    const quiet = /<article class="stt tx__quiet" data-transcript-quiet="([^"]*)" hidden>/.exec(out);
    assert.ok(quiet, "the quiet line, drawn hidden");
    out = once(out, quiet[0], `<article class="stt tx__quiet" data-transcript-quiet="${quiet[1]}">`, "the quiet line");
    return once(out, "<p data-quiet-words></p>", `<p data-quiet-words>${quiet[1].replace("{minutes}", "4")}</p>`, "its words");
  },
  // Issue #692: a run that stopped to ask, the page the READMEs open their second stage with. The question is the
  // transcript's last assistant entry, so it arrives over the stream as on any parked run (`launch/console-render.mjs`).
  "run-parked-question.operator": () => runCard({ id: "gh-2f6a", rec: record({ jobId: "gh-2f6a", target: "acme/api#131", project: "api", flow: "triage", reason: "awaiting-input", session: { resumed: false, reason: "absent", bytes: 4096 }, startedAt: new Date(NOW - 52 * MIN).toISOString(), endedAt: new Date(NOW - 26 * MIN).toISOString() }), chat: { state: "parked", mode: "reply", jobState: "completed" }, transcript: { exists: true, ended: true, outcome: "completed" } }),
  // Issue #1357 (#1239): a run that waits on a question, with the request's own words, choices and what waits behind it.
  "run-asks.operator": () => runCard(RUN_ASKS),
  "run-todo.operator": () => runCard(RUN_TODO()),
  "run-todo-held.operator": () => runCard(RUN_TODO(todoRecord({ ticks: TODO_TICKED, hold: TODO_ORDERED }))),
  // Reported by a person, its run in line: what was sent with its Withdraw, and no second way to report it.
  "run-todo-reported.operator": () => runCard({ ...RUN_TODO(), todoCheck: undefined, questionAnswering: { jobId: REPORT_PLAN.jobId, by: "ops" }, requestAnswers: { [todoRecord().askedRunId]: { plan: REPORT_PLAN, auditSeq: 45 } } }),
  "run-todo.viewer": () => runCard({ ...RUN_TODO(), role: "viewer", requestTexts: undefined, waiting: undefined, todoCheck: undefined }),
  // Issue #1240: the same with its project's council, for each role, and the page of the run that was that council.
  // Issue #1416: a question that asks to reach two hosts, and what a run was refused.
  "run-asks-hosts.operator": () => runCard(RUN_ASKS_HOSTS),
  "run-asks-hosts-read-only.operator": () => runCard({ ...RUN_ASKS_HOSTS, readOnly: true }),
  "run-asks-hosts.viewer": () => runCard({ ...RUN_ASKS_HOSTS, role: "viewer", requestTexts: undefined, questionChoices: undefined, waiting: undefined, chatAnswer: undefined }),
  "run-refused-hosts.operator": async () => runCard({ refusals: await networkReads().runRefusals("gh-77b1", "operator") }),
  "run-refused-hosts.viewer": async () => runCard({ role: "viewer", refusals: await networkReads().runRefusals("gh-77b1", "viewer") }),
  "run-refused-hosts-unread.operator": () => runCard({ refusals: null }),
  "run-asks-council.operator": () => runCard({ ...RUN_ASKS, council: SPLIT, councilReasons: { [SPLIT.id]: CARD_REASONS } }),
  "run-asks-council.viewer": () => runCard({ ...RUN_ASKS, role: "viewer", council: SPLIT, requestTexts: undefined, questionChoices: undefined, waiting: undefined, chatAnswer: undefined }),
  "run-council.operator": () => runCard({ rec: record({ jobId: SPLIT.jobId, target: "acme/api#131", project: "api", flow: null, purpose: "council", council: { id: SPLIT.id }, turns: null, maxTurns: null, triggerIndex: 0, triggerType: "label" }), chat: { state: "finished", mode: "none", jobState: "completed" } }),
  // Issue #1241: a run that went on by what its project's council settled, and one a person said no to.
  "run-let-go-on.operator": () => runCard({ rec: record({ jobId: WENT_ON, target: "acme/api#118", project: "api", startedBy: "council", maxTurns: 40, turns: 14, triggerIndex: 0, triggerType: "label" }), runCouncil: settledBy({ name: "api-118", item: "api#118", hours: 1, runId: WENT_ON }).record }),
  "run-let-go-on.viewer": () => runCard({ role: "viewer", rec: record({ jobId: WENT_ON, target: "acme/api#118", project: "api", startedBy: "council", maxTurns: 40, turns: 14, triggerIndex: 0, triggerType: "label" }), runCouncil: settledBy({ name: "api-118", item: "api#118", hours: 1, runId: WENT_ON, no: "steered" }).record }),
  // The same while it works and while it waits in line, which is when a person's no still stops something (#1241).
  "run-let-go-on-working.operator": () => runCard({ ...LET_GO_WORKING, runCouncil: LET_GO, runCouncilReplies: "all" }),
  "run-let-go-on-working.viewer": () => runCard({ ...LET_GO_WORKING, role: "viewer", runCouncil: LET_GO, runCouncilReplies: "all" }),
  "run-let-go-on-queued.operator": () => letGoOnQueued(),
  // What both cancels say of such a run: that it is a person's no, and what that does to the council.
  "confirm-cancel-council.operator": async () => {
    const stands = { afterNo: { requests: 10, agreed: 8, falls: true } };
    const world = actionWorld({ projects: [{ id: "api", members: ["github:acme/api"], council: { ...COUNCIL_FIXTURE, mode: "decide" } }], rm: { planCancelQueued: async ({ jobId }) => ({ plan: { ...QUEUED_PLAN(jobId), queue: "pi-jobs", target: "acme/api#118" } }) }, fleet: { councils: { ofRun: async () => LET_GO }, councilSwitch: { standing: async () => stands } } });
    const answer = await world.preview("cancel-queued", { jobId: WENT_ON, queue: "pi-jobs" });
    return openSlotAfter(await letGoOnQueued(), "p-viewer", { inner: answerHtml(answer, 200, "cancel-queued") });
  },
  "run-steer-confirm.operator": async () => {
    const planSteer = async ({ jobId, text, mode }) => ({ plan: { jobId, id: "e5f6a7b8", mode, text, bytes: Buffer.byteLength(text), digest: "c".repeat(64) } });
    const answer = await actionWorld({ rm: { planSteer } }).preview("steer", { jobId: "gh-b3d7", mode: "steer", text: STEER_TEXT });
    return openSlotAfter(await runCard(LIVE_ARMED), "p-chat", { inner: answerHtml(answer, 200, "steer") });
  },
  "run-chat-live.operator": () => runCard({ rec: null, chat: { state: "active", mode: "live", jobState: "active" }, transcript: { exists: false }, activeRun: { target: "acme/web#42", kind: "github", host: "mini1", project: "web", backend: "podman", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 40, queue: "pi-jobs@mini1", startedAt: new Date(NOW - 2 * MIN).toISOString() }, inbox: { found: true, steer: true, state: "active", open: true, entries: [] } }),
  "run-chat-reply.operator": () => runCard({ rec: record({ jobId: "gh-pulse", reason: "awaiting-input", session: { resumed: false, reason: "absent", bytes: 4096 } }), chat: { state: "parked", mode: "reply", jobState: "completed" }, transcript: { exists: true, ended: true, outcome: "completed" } }),
  "run-chat-approval.operator": () => runCard({ rec: record({ jobId: "gh-pulse", reason: "awaiting-approval", approval: { requestId: "a".repeat(64), action: "budget-raise" }, session: { resumed: false, reason: "absent", bytes: 4096 } }), chat: { state: "awaiting-approval", mode: "reply", jobState: "completed" }, chatAnswer: { ok: true }, transcript: { exists: true, ended: true, outcome: "completed" } }),
  // Issue #1238: the same approval with its request's named choices, for an operator and for a viewer.
  "run-approval-choice.operator": () => runCard({ rec: record({ jobId: "gh-pulse", reason: "awaiting-approval", approval: { requestId: "a".repeat(64), action: "budget-raise" }, session: { resumed: false, reason: "absent", bytes: 4096 } }), chat: { state: "awaiting-approval", mode: "reply", jobState: "completed" }, chatAnswer: { ok: true }, transcript: { exists: true, ended: true, outcome: "completed" }, approvalChoices: { choices: { ["a".repeat(64)]: APPROVAL_CHOICES } } }),
  "run-approval-choice.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gh-pulse", reason: "awaiting-approval", approval: { requestId: "a".repeat(64), action: "budget-raise" }, session: { resumed: false, reason: "absent", bytes: 4096 } }), chat: { state: "awaiting-approval", mode: "reply", jobState: "completed" }, chatAnswer: { ok: true }, transcript: { exists: true, ended: true, outcome: "completed" } }),
  "run-chat-expired.operator": () => runCard({ rec: record({ jobId: "gh-pulse", reason: "awaiting-input" }), chat: { state: "parked", mode: "reply", jobState: "completed" } }),
  "run-chat-fork.operator": () => runCard({ rec: record({ jobId: "gh-pulse", session: { resumed: false, reason: "absent", bytes: 4096 } }), forkPoints: { ok: true, entries: [{ id: "1a2b3c4d", parentId: null, type: "message", role: "user", positions: ["before"] }, { id: "2b3c4d5e", parentId: "1a2b3c4d", type: "message", role: "assistant", positions: ["at"] }] } }),
  "run-chat-none.operator": () => runCard({ chat: { state: "finished", mode: "none", says: "This run's trigger keeps no session (no run.resume), so there is no transcript to fork." } }),
  // Issue #962: a parked run read through a Valkey outage. Its live transcript could not be read, and the search for its
  // children read no page, so neither "no longer kept" nor "No child run" is said.
  "run-history-unread.operator": () => runCard({ rec: record({ jobId: "gh-pulse", reason: "awaiting-input", session: { resumed: false, reason: "absent", bytes: 4096 } }), chat: { state: "parked", mode: "reply", jobState: "completed" }, transcript: { unreachable: true, exists: false }, childrenSearched: 0, childrenIncomplete: true }),
  // A refused run's page reads the hosts (its floor line and host card): these two draw over a registry that was read,
  // so "This host has not published a floor." is a read's own sentence. The unread one is the word test's.
  // Issue #1321: a job no machine that took it could run: what it asked of its host, from its record.
  "run-refused-labels.operator": () => runCard({ rec: record({ jobId: "gh-pulse", outcome: "policy", reason: "host-requirement-unmet", tokens: null, dollars: null, budgetReserved: false, exitCode: null, needs: ["b:podman", "l:arch:amd64"], lacks: ["l:arch:amd64"] }), snapshot: { queue: {}, hostsReadAt: NOW, hostBudgets: [{ name: "mini1" }] } }),
  // Issue #1320: a job its agent could not take: what it can't do, from its record.
  "run-refused-agent.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gh-pulse", outcome: "policy", reason: "agent-guarantee-missing", tokens: null, dollars: null, budgetReserved: false, exitCode: null, agentLacks: ["steer", "piExtensions"] }), snapshot: { queue: {}, hostsReadAt: NOW, hostBudgets: [{ name: "mini1" }] } }),
  "run-refused.operator": () => runCard({ rec: record({ jobId: "gh-pulse", outcome: "policy", reason: "job-image-missing", tokens: null, dollars: null, budgetReserved: false, exitCode: null }), snapshot: { queue: {}, hostsReadAt: NOW, hostBudgets: [{ name: "mini1" }] } }),
  "run-cancelled-before-start.operator": () => runCard({ rec: record({ jobId: "gh-pulse", outcome: "policy", reason: "operator-cancel", tokens: null, dollars: null, budgetReserved: false, exitCode: null }), snapshot: { queue: {}, hostsReadAt: NOW, hostBudgets: [{ name: "mini1" }] } }),
  "run-recovering.operator": () => runCard({ rec: record({ jobId: "gh-pulse", outcome: "failed", reason: "recovery-enqueued", checkpoints: { written: 4, failed: 1, skipped: 2 }, recovered: { from: "gh-before", n: 1, fromAttempt: 1, checkpointSeq: 4, replayed: 2, interrupted: 1, notStarted: 1 } }), chat: { state: "active", mode: "live", activeJobId: "gh-pulse.r1", jobState: "failed" } }),
  "run-sandbox-openshell.operator": () => runCard({ rec: record({ jobId: "gh-pulse", backend: "openshell", openshell: { mode: "copy", providers: 2, placeholders: 2, ruleHosts: ["api.example.com"], ruleHostCount: 1 }, secretsProfile: "forge", bundle: { id: "web-ci", variables: ["API_TOKEN", "CONFIG"], shadowed: [], placeholders: 1, plain: 1, placeholderNames: ["API_TOKEN"] } }) }),
  "run-sandbox-openshell-bind.operator": () => runCard({ rec: record({ jobId: "gh-pulse", backend: "openshell-bind" }) }),
  // Issue #918: a run that held a private endpoint grant, through the proxy; the row reads what the record says enforced it.
  "run-sandbox-private-endpoints.operator": () => runCard({ rec: record({ jobId: "gh-pulse", backend: "local", privateEndpoints: { ids: ["dev-board"], basis: "proxy" } }) }),
  "run-sandbox-kept.operator": () => runCard({ rec: record({ jobId: "gh-pulse", backend: "local" }), sandboxCheck: { retained: true, until: NOW + 23 * HOUR } }),
  "run-sandbox-past-window.operator": () => runCard({ rec: record({ jobId: "gh-pulse", backend: "local" }), sandboxCheck: { retained: false, why: "past-window" } }),
  "run-sandbox-swept.operator": () => runCard({ rec: record({ jobId: "gh-pulse", backend: "local" }), sandboxCheck: { retained: false, why: "swept" } }),
  // Issue #761: a workspace a newer pi-dispatch kept, as the run page's sandbox check reads its manifest.
  "run-sandbox-manifest-newer.operator": () => runCard({ rec: record({ jobId: "gh-pulse", backend: "local" }), sandboxCheck: { retained: false, why: "manifest-newer", reason: "not reopenable here: kept by a newer pi-dispatch" } }),
  // Issue #761: a record a newer pi-dispatch wrote, as every admin read hands it to the page: its stable core and `v`.
  "run-newer-record.operator": () => runCard({ rec: RM.coreRecordOf({ ...record({ jobId: "gh-pulse", attempt: 2 }), lane: { name: "batch" }, v: 2 }) }),
  "run-sandbox-replica.operator": () => runCard({ rec: record({ jobId: "gh-pulse-r2", replica: 2, replicas: 3 }), siblings: [record({ jobId: "gh-pulse-r1", outcome: "failed" }), record({ jobId: "gh-pulse-r3" })] }),
  // Issue #1233: which candidate each model role took on the host that ran it, for an operator and a viewer alike.
  "run-role-choice.operator": () => runCard({ rec: record({ jobId: "gh-pulse", provider: "openai", model: "gpt-5.6-luna", modelRole: "strong", roleChoice: { main: "openai/gpt-5.6-luna", cls: "subscription", chosen: { strong: "openai/gpt-5.6-luna", cheap: "ollama/qwen3:8b" }, omitted: ["explorer"] } }) }),
  "run-role-choice.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gh-pulse", provider: "openai", model: "gpt-5.6-luna", modelRole: "strong", roleChoice: { main: "openai/gpt-5.6-luna", cls: "subscription", chosen: { strong: "openai/gpt-5.6-luna", cheap: "ollama/qwen3:8b" }, omitted: ["explorer"] } }) }),
  // Issue #1336: a job held on its wait check, on its own page: why it waits, and Start now for an operator; a viewer reads
  // where an operator does it. Then a run a person started now, which says so, and who to an operator.
  "run-queued-held.operator": () => runCard({ id: "gh-77c2", rec: null, chat: { state: "finished", mode: "none", jobState: "delayed" }, waiting: waitingOf([WAITING_BY_BUCKET.check[1], WAITING_BY_BUCKET.check[3]]) }),
  "run-queued-held.viewer": () => runCard({ role: "viewer", id: "gh-77c2", rec: null, chat: { state: "finished", mode: "none", jobState: "delayed" }, waiting: waitingOf([WAITING_BY_BUCKET.check[1]]) }),
  "run-queued-cooling.operator": () => runCard({ id: "gh-77c4", rec: null, chat: { state: "finished", mode: "none", jobState: "delayed" }, waiting: waitingOf([WAITING_BY_BUCKET.check[3]]) }),
  "run-started-now.operator": () => runCard({ rec: record({ jobId: "gh-pulse", startedNow: { skipped: "check", by: "alice" } }) }),
  "run-started-now.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gh-pulse", startedNow: { skipped: "date", by: "alice" } }) }),
  "run-failed-no-reason.operator": () => runCard({ rec: record({ jobId: "gh-pulse", outcome: "failed", reason: null }) }),
  "run-failed-no-reason.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gh-pulse", outcome: "failed", reason: null }) }),
  "run-unknown-reason.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gh-pulse", outcome: "failed", reason: "future-refusal" }) }),
  "run-long-cron.operator": () => runCard({ rec: record({ jobId: `repeat:${"long-trigger".repeat(10)}:1791450000000`, kind: "local", target: "/workspace/repo", session: null }) }),
  // Issue #920: what a forge job left in /artifacts, in each state the run page draws, read as the fleet reader answers.
  "run-artifacts-kept.operator": () => runCard(ARTIFACTS_KEPT),
  "run-artifacts-kept.viewer": () => runCard({ ...ARTIFACTS_KEPT, role: "viewer" }),
  // Issue #1405: one of the files is part of the run's request.
  "run-artifacts-request.operator": () => runCard(ARTIFACTS_REQUEST),
  "run-artifacts-request.viewer": () => runCard({ ...ARTIFACTS_REQUEST, role: "viewer" }),
  "run-artifacts-dropped.operator": () => runCard({ rec: record({ jobId: "gh-pulse", artifacts: { kept: 0, bytes: 0, dropped: { name: 1, secret: 1 } } }), artifacts: { state: "dropped", counts: { kept: 0, bytes: 0, dropped: { name: 1, secret: 1 } } } }),
  "run-artifacts-expired.operator": () => runCard({ rec: record({ jobId: "gh-pulse", artifacts: { kept: 2, bytes: 190_437, dropped: {} } }), artifacts: { state: "expired", counts: { kept: 2, bytes: 190_437, dropped: {} } } }),
  "run-artifacts-elsewhere.operator": () => runCard(artifactsOnMini2({ state: "elsewhere", why: "not-running" })),
  "run-artifacts-unreadable.operator": () => runCard({ rec: record({ jobId: "gh-pulse", artifacts: { kept: 2, bytes: 190_437, dropped: {} } }), artifacts: { state: "unreadable", counts: { kept: 2, bytes: 190_437, dropped: {} } } }),
  // Issue #942: a run another host kept files for, as this console's read of that host answers: its manifest (the files
  // linked to that host), none (its retention), one it cannot read, and each reason it could not be asked now.
  "run-artifacts-kept-host.operator": () => runCard({ ...ARTIFACTS_KEPT, rec: { ...ARTIFACTS_KEPT.rec, host: "mini2" }, artifacts: { ...ARTIFACTS_KEPT.artifacts, host: "mini2" } }),
  "run-artifacts-kept-host.viewer": () => runCard({ ...ARTIFACTS_KEPT, role: "viewer", rec: { ...ARTIFACTS_KEPT.rec, host: "mini2" }, artifacts: { ...ARTIFACTS_KEPT.artifacts, host: "mini2", keepUntil: null } }),
  "run-artifacts-expired-host.operator": () => runCard(artifactsOnMini2({ state: "expired" })),
  "run-artifacts-unreadable-host.operator": () => runCard(artifactsOnMini2({ state: "unreadable" })),
  "run-artifacts-elsewhere-no-answer.operator": () => runCard(artifactsOnMini2({ state: "elsewhere", why: "no-answer" })),
  "run-artifacts-elsewhere-busy.operator": () => runCard(artifactsOnMini2({ state: "elsewhere", why: "busy" })),
  // Issue #998: a run whose main model spent the key its trigger declared, named on the Model usage card, never a value.
  "run-credential-declared.operator": () => runCard({ rec: record({ jobId: "gh-pulse", usage: { piAi: "1.6.0", models: [{ provider: "anthropic", model: "claude-sonnet-5-5", calls: 4, input: 900, output: 300, cost: 0.11 }] }, mainCredential: { source: "run-secret", variable: "ANTHROPIC_API_KEY" } }) }),
  // Issue #917: a review run that asked an owner decision in fresh mode. Its outcome stays a green completed; the Question
  // card says what the question's record says now, and only an operator reads the private copy, escaped.
  "run-question-open.operator": () => runCard({ rec: record({ jobId: "gh-pulse", question: QUESTION_ASKED }), question: { question: { ...QUESTION_VIEW, text: "The change edits an owner-only path (deploy/<prod>.yaml). Merge it, or ask for a smaller change?" } } }),
  "run-question-open.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gh-pulse", question: QUESTION_ASKED }), question: { question: QUESTION_VIEW } }),
  "run-question-continued.operator": () => runCard({ rec: record({ jobId: "gh-pulse", question: QUESTION_ASKED }), question: { question: { ...QUESTION_VIEW, state: "claimed", answer: { at: NOW - 5 * MIN, actorKind: "forge", decision: "approved", continuation: "gh-question-ffffffffffff-2" } } } }),
  // Issue #1165: a choice question its answer took, the choices and the one taken for an operator, the cue's words alone for a viewer.
  "run-question-choice.operator": () => runCard({ rec: record({ jobId: "gh-pulse", question: { ...QUESTION_ASKED, generation: 1, cue: "decision" } }), question: { question: { ...QUESTION_VIEW, ...CHOICE_VIEW, state: "claimed", answer: { at: NOW - 5 * MIN, actorKind: "operator", choice: "review", continuation: "gh-question-ffffffffffff-1" }, text: "The migration fails on the payments table. Fix it here, ask for a review, or leave it?", choices: CHOICE_LABELS } } }),
  "run-question-choice.viewer": () => runCard({ role: "viewer", rec: record({ jobId: "gh-pulse", question: { ...QUESTION_ASKED, generation: 1, cue: "decision" } }), question: { question: { ...QUESTION_VIEW, ...CHOICE_VIEW, state: "claimed", answer: { at: NOW - 5 * MIN, actorKind: "operator", choice: "review", continuation: "gh-question-ffffffffffff-1" } } } }),
  "run-question-closed.operator": () => runCard({ rec: record({ jobId: "gh-pulse", question: QUESTION_ASKED }), question: { question: { ...QUESTION_VIEW, state: "closed", closed: { cause: "merged", at: NOW - 2 * MIN } } } }),
};
export const RUN_PANEL_STATES = Object.freeze(Object.keys(RUN_CARD_STATES));

const DRAW = {
  ...SETUP_DRAW,
  ...SETUP_TALK_DRAW,
  ...ANSWERER_DRAW,
  ...AGENT_WRITES_DRAW,
  ...SANDBOX_DRAW,
  ...UPDATES_DRAW,
  "updates-confirm-canary.operator": async () => {
    const plan = { index: 2, schedulerId: "nightly", queue: "pi-jobs", fileDigest: "a".repeat(64), schedule: { data: {} }, reserve: { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false }, title: "Fire cron trigger now", summary: [] };
    const answer = await actionWorld({ updates: { read: async () => updatesFacts({}), setDesired: async () => 1 }, rm: { planTriggerFire: async () => ({ plan }) } }).preview("package-canary", { index: 2, name: "pi-lint", version: "1.4.3" });
    return openSlotAfter(await UPDATES_DRAW["updates-newer-available.operator"](), "p-wupc-list", { inner: answerHtml(answer, 200, "package-canary") });
  },
  "updates-confirm-adopt.operator": async () => {
    const facts = { records: [UPDATES_CANARY_RECORD] };
    const answer = await actionWorld({ updates: { read: async () => updatesFacts(facts), setDesired: async () => 1 } }).preview("package-adopt", { name: "pi-lint", version: "1.4.3" });
    return openSlotAfter(await UPDATES_DRAW["updates-canary-completed.operator"](), "p-wupc-list", { inner: answerHtml(answer, 200, "package-adopt") });
  },
  ...DEVICES_DRAW,
  ...WORKSPACE_DRAW,
  ...LOADED_DRAW,
  ...TRIGGER_GETS_DRAW,
  ...TRIGGER_GETS_CONFIRM,
  ...MODELS_DRAW,
  ...MODELS_EDIT_DRAW,
  ...POOLS_DRAW,
  ...POOL_RUN_DRAW,
  ...AUTOMATIONS_DRAW,
  ...OUTCOMES_DRAW,
  ...NETWORK_DRAW,
  // Issue #1875: what Allow opens, under its own line (`data-slot-line`), as `network-wired.test.mjs` read it from the console.
  "network-allow.operator": async () => {
    const page = String(await NETWORK_DRAW["network-refused.operator"]()), at = page.indexOf('<li data-site="registry.yarnpkg.com"'), line = page.slice(at, page.indexOf("</li>", at));
    return openSlotIn(page, line, JSON.parse(nodeFs.readFileSync(new URL("../fixtures/console/network-allow-preview.json", import.meta.url), "utf8")).html);
  },
  ...MODEL_ROLE_CONFIRM,
  ...FILE_FORM_CONFIRM,
  ...ZERO_TOUCH_DRAW,
  ...CONFIGURATION_DRAW,
  ...SETTINGS_DRAW,
  ...CREDENTIAL_PAGE_GOLDENS,
  ...TRIGGER_LIST_DRAW,
  ...EVENT_CHECK_DRAW,
  ...MAP_DRAW,
  ...TRIGGER_DRAW,
  ...SPEND_DRAW,
  ...FLEET_DRAW,
  ...FAULT_DRAW,
  ...RESIDENTS_DRAW,
  ...ARTIFACT_DRAW,
  ...KEPT_DRAW,
  ...RUN_ENDED_DRAW,
  ...RUN_ACTIONS_DRAW,
  ...RUN_LIVE_DRAW,
  ...LOGIN_WAITS_DRAW,
  // Issue #1192: a kept page's button asked for a change, and the console opened that action's own preview above the
  // frame, as the script places it (after the page's own ask box), naming the page first; and a viewer's page, whose box
  // says what the page asked for, filled as the script fills it, and that nothing was sent.
  "artifact-ask-preview.operator": async () => {
    const answer = await actionWorld().preview("setting-set", { key: "maxTurns", value: "40" }, { "x-pi-dispatch-asked-by": "resident=triage&name=decisions.html&host=mini2" });
    const page = String(await ARTIFACT_DRAW["artifact.operator"]());
    const closed = String(confirmSlotHtml());
    const out = once(page, closed, "", "the shell's closed slot");
    const empty = String(confirmSlotHtml({ open: true, inner: html`` }));
    const slot = `${empty.slice(0, -"</div>".length)}${answerHtml(answer, 200, "a page's ask")}</div>`;
    return once(out, '<div class="kp__frame">', `${slot}<div class="kp__frame">`, "the frame, which the slot goes above");
  },
  "artifact-ask-viewer.viewer": async () => {
    const page = String(await ARTIFACT_DRAW["artifact.viewer"]());
    const shown = once(page, "data-artifact-ask hidden>", "data-artifact-ask>", "the viewer's ask box");
    return once(shown, "<p class=\"confirm__note\" data-artifact-ask-what></p>", String(html`<p class="confirm__note" data-artifact-ask-what>${'question-answer with {"questionId":"5bb1b3e0c985d3d14e4cdb9fdc20b259","generation":1,"decision":"choice","choice":"fix"}'}</p>`), "what the page asked for");
  },
  // Issue #1192: Unpin on triage's own page, pinned by triage: the preview says the page is held against it for 7 days.
  "kept-pages-unpin.operator": async () => {
    const pins = { read: async () => OVERVIEW_PINS, remove: async () => "removed" };
    const answer = await actionWorld({ pins }).preview("artifact-unpin", { pin: OVERVIEW_PINS.pins[0].id });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return openSlotAfter(await drawKept({ pins: OVERVIEW_PINS }), "p-wklc-xpins", { inner: answerHtml(answer, 200, "artifact-unpin") });
  },
  ...CHAT_DRAW,
  // Issue #1191: Review and confirm on the conversation's card: the console's own preview of labeler's resume, opened
  // in the person's session after the card (the script places it there), naming the fleet chat first.
  "chat-ask-preview.operator": async () => {
    const at = new Date(NOW - 40 * 60_000).toISOString();
    const residents = {
      block: () => ({ entries: { labeler: { ...RESIDENTS.labeler, side: "writer" } } }),
      stored: async () => ({ row: { kind: "crash-loop", by: "worker", at, raw: JSON.stringify({ kind: "crash-loop", by: "worker", at }) } }),
      read: async () => ({ residents: [] }),
    };
    const answer = await actionWorld({ residents, chat: chatService(), fleet: { snapshot: async () => ({ ...SNAPSHOT, queue: { ...SNAPSHOT.queue, paused: false, queues: [] } }) } }).preview("resident-resume", { name: "labeler" }, { "x-pi-dispatch-asked-by": `chat=${CHAT_CONV.id}` });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const page = String(await CHAT_DRAW["chat.operator"]());
    const closed = String(confirmSlotHtml());
    const out = once(page, closed, "", "the shell's closed slot");
    const empty = String(confirmSlotHtml({ open: true, inner: html`` }));
    const slot = `${empty.slice(0, -"</div>".length)}${answerHtml(answer, 200, "the Assistant's ask")}</div>`;
    return afterCard(out, "a1:call_3", slot);
  },
  // Issue #1292: Review and confirm on the approval's answer card, asked with another answer than the card binds: the
  // console's preview refuses it (a changed answer), and nothing was previewed. The slot after that card.
  "chat-answer-refused.operator": async () => {
    const answer = await actionWorld({ chat: chatService() }).preview("parked-answer", { jobId: "gh-2f6a", decision: "decline" }, { "x-pi-dispatch-asked-by": `chat=${CHAT_ANSWER_CONV.id}&card=call_3` });
    const page = String(await CHAT_DRAW["chat-answer.operator"]());
    const out = once(page, String(confirmSlotHtml()), "", "the shell's closed slot");
    const empty = String(confirmSlotHtml({ open: true, inner: html`` }));
    const slot = `${empty.slice(0, -"</div>".length)}${answerHtml(answer, 409, "a changed answer")}</div>`;
    return afterCard(out, "a1:call_3", slot);
  },
  ...MARKS_DRAW,
  ...ROADMAP_DRAW,
  // Issue #1363: the newest update of a roadmap on its own page (the WorkRoadmapRunCalm card), in its states.
  ...ROADMAP_UPDATE_DRAW,
  // Issue #1363: Projects > Timeline, the WorkTimelineCalm card, in its states.
  ...TIMELINE_DRAW,
  ...HOURS_DRAW,
  ...SKILLS_DRAW,
  // Issue #1359: Watch and a rule's board in their other states (the WorkWatchCalm card).
  ...WATCH_DRAW,
  // Issue #1359: Learning, the same card's dispatchers, in their other states.
  ...DISPATCHER_DRAW,
  ...COUNCIL_DRAW,
  ...COUNCIL_REQUEST_DRAW,
  // Central lists: Projects > Lists in the states no seeded deployment holds at once (the RoadmapLists card).
  ...LISTS_DRAW,
  // Issue #1357: the Tasks board's states.
  // Issue #1328: a project's own views, every layout of every source, before the page that will hold them.
  ...PROJECT_VIEW_DRAW,
  ...PROJECT_PAGE_DRAW,
  ...PROJECT_KNOWLEDGE_DRAW,
  ...PROJECT_PROGRESS_DRAW,
  ...GOALS_DRAW,
  ...ROADMAP_BY_GOAL_DRAW,
  // Issue #1674: a person's own move before it is confirmed, with what it does to each goal: the real preview over the sample's roadmap and goals.
  "roadmap-by-goal-move.operator": async () => {
    const sample = { ...GOALS_SAMPLE, ...roadmapSampleOf() };
    const world = actionWorld({ projects: sample.projects, views: { roadmap: { read: async (id) => sample.roadmaps[id] }, goals: goalsDeps(sample) } });
    const answer = await world.preview("roadmap-move", { project: "api", ref: "github:acme/api#158", lane: "later" });
    return openSlotAfter(await ROADMAP_BY_GOAL_DRAW["roadmap-by-goal.operator"](), "p-wrc-road", { inner: answerHtml(answer, 200, "roadmap-move") });
  },
  ...PROJECT_VIEWS_DRAW,
  ...CHAT_VIEW_DRAW,
  ...TASKS_DRAW, ...TASK_DRAW, ...FOLLOW_DRAW, ...FOLLOW_CONFIRM,
  // The preview of an answer and of an approval on their task's page, right under the request that asked: the console's own
  // previews, which `console-actions.test.mjs` holds to these bytes.
  // Issue #1698: Add this to it opens under the part its button stands in, among the form's own cards (`data-slot-to`).
  // The task it is about is marked, and the others step aside. The part has no `data-nt-same` here, by which the browser script finds it: on a recorded page
  // the script has no open preview, so it would draw all of them again.
  "task-draft-same-add.operator": async () => openSlotAfter(String(await NEW_TASK_DRAW["task-draft-same.operator"]()).replace(/<li>(?=(?:(?!<li>)[^])*form="wn-add")/, '<li class="tk--asked">').replace(' data-nt-same', ""), "wn-same", { inner: ANSWER_PREVIEWS.add, place: true }),
  "task-question-preview.operator": async () => openSlotAfter(String(await TASK_DRAW["task-question.operator"]()), "p-wkc-ask", { inner: ANSWER_PREVIEWS.choice, here: ["form", "Send answer"] }),
  "task-approval-preview.operator": async () => openSlotAfter(String(await TASK_DRAW["task-approval.operator"]()), "p-wkc-ask", { inner: ANSWER_PREVIEWS.approval, here: ["form", "Decide</button>"] }),
  // Issue #1470: a To do on its task, the board, Needs you and Home, in every state, and the preview of a report and of an order.
  ...TODO_ACTS_DRAW,
  ...TODO_ANYWHERE_DRAW,
  "task-todo-report-preview.operator": async () => openSlotAfter(String(await TODO_ACTS_DRAW["task-todo-done.operator"]()), "p-wkc-ask", { inner: ANSWER_PREVIEWS.report, here: ["form", "Done, tell pi</button>"] }),
  // Issue #1745: what opens, for whom and that the To do ends, as `network-wired.test.mjs` read it from the console.
  "task-todo-site-preview.operator": async () => openSlotAfter(String(await TODO_ACTS_DRAW["task-todo-no.operator"]()), "p-wkc-ask", { inner: JSON.parse(nodeFs.readFileSync(new URL("../fixtures/console/todo-site-preview.json", import.meta.url), "utf8")).html, here: ["form", "See what happens</button>"] }),
  "task-todo-order-preview.operator": async () => openSlotAfter(String(await TODO_ACTS_DRAW["task-todo-order.operator"]()), "p-wkc-ask", { inner: ANSWER_PREVIEWS.order, here: ["form", "Wait until <span data-day-said>that day</span>"] }),
  // Issue #1566: a set of questions on its task, the board and in Needs you, in every state, and the preview of its answers.
  ...QUESTION_SET_DRAW,
  // And what a council that voted on each of them says, on its own page and beside each question.
  ...COUNCIL_SET_DRAW,
  // Issue #1568: the same with the box under What stays settled ticked, so the answers are kept for the whole project.
  "task-set-keep-preview.operator": async () => openSlotAfter(String(await QUESTION_SET_DRAW["task-set.operator"]()).replace('name="keep"', 'name="keep" checked'), "p-wkc-ask", { inner: ANSWER_PREVIEWS.keep, here: ["form", "Send 3 answers"] }),
  "task-set-preview.operator": async () => openSlotAfter(String(await QUESTION_SET_DRAW["task-set.operator"]()), "p-wkc-ask", { inner: ANSWER_PREVIEWS.set, here: ["form", "Send 3 answers"] }),
  // Issue #1568: when a task is done, its finish line, and the preview of changing it; what is settled on a task, a question asked again with what changed, and the preview of letting pi ask one again.
  // Issue #1571: a change to a protected file on its task and in Needs you, and the preview of approving it and of taking it back.
  ...CHANGE_DRAW,
  "task-change-preview.operator": async () => openSlotAfter(String(await CHANGE_DRAW["task-change.operator"]()), "p-wkc-ask", { inner: await changeAnswer("change-approve", CHANGE_PLAN), here: ["form", "Approve and apply"] }),
  "task-change-back-preview.operator": async () => openSlotAfter(String(await CHANGE_DRAW["task-change-done.operator"]()), "p-wkc-ask", { inner: await changeAnswer("change-take-back", TAKE_BACK_PLAN), here: ["div", "Take it back"] }),
  ...PAUSE_DRAW,
  "task-pause-keep-preview.operator": async () => {
    const answer = await followUpWorld(FOLLOW_ENTRY, [], { questionPause: { read: async () => ({ pause: paused() }) } }).preview("question-keep", { questionId: PAUSE_Q, generation: 1 });
    return openSlotAfter(String(await PAUSE_DRAW["task-pause.operator"]()), "p-wkc-ask", { inner: answerHtml(answer, 200, "it keeps its place a day more"), here: ["form", "Keep a day longer"] });
  },
  ...FINISH_DRAW,
  ...END_DRAW,
  ...CHAIN_DRAW,
  ...OVER_DRAW,
  // Issue #1581: whether main works after a merge, on a project's page, on Home and on a task.
  ...MAIN_DRAW,
  ...WORK_SET_DRAW,
  "task-finish-preview.operator": async () => {
    const got = finishGot(FINISH);
    const answer = await followUpWorld(FOLLOW_ENTRY, [], { finishLine: { read: async () => got } }).preview("finish-set", { item: FINISH_ITEM, was: got.digest, lines: [...FINISH.lines.slice(0, 2), "The mail to customers went out before it starts"].join("\n") });
    return openSlotAfter(String(await FINISH_DRAW["task-finish.operator"]()), "p-wkc-done", { inner: answerHtml(answer, 200, "the last line changed") });
  },
  ...SETTLED_DRAW,
  "task-settled-preview.operator": async () => {
    const answer = await followUpWorld(FOLLOW_ENTRY, [], { settledAnswers: { read: async () => ({ settled: SETTLED }) } }).preview("settled-drop", { item: SETTLED_ITEM, id: SETTLED[1].id });
    return openSlotAfter(String(await SETTLED_DRAW["task-settled.operator"]()), "p-wkc-rest", { inner: answerHtml(answer, 200, "one answer taken off") });
  },
  "project-settled-preview.operator": async () => {
    const answer = await followUpWorld(FOLLOW_ENTRY, [], { settledAnswers: { project: async () => ({ settled: PROJECT_SETTLED }) } }).preview("settled-project-drop", { project: "billing", id: PROJECT_SETTLED[0].id });
    return openSlotAfter(String(await SETTLED_DRAW["project-settled.operator"]()), "p-wpsc-kept-open", { inner: answerHtml(answer, 200, "one answer of the project taken off") });
  },
  // Issue #1363: a project's Settings, and what its new forms preview.
  ...PROJECT_SETTINGS_DRAW,
  ...PROJECT_RUNS_DRAW,
  ...PROJECT_SETTINGS_CONFIRM({ actionWorld, followUpWorld, entry: FOLLOW_ENTRY, answerHtml, openSlotAfter }),
  // Issue #1359: a paused dispatcher's Resume is a paid preview of what it may spend; a workflow's Cancel is red and says Keep it; a
  // stopped workflow's Resume is paid too, and one whose dispatcher's step changed since it started is refused, nothing changed.
  "dispatcher-resume-preview.operator": async () => {
    const paused = { over: { paused: { by: "ops", at: Date.UTC(2026, 9, 8, 7, 10) } } };
    const answer = await actionWorld({ dispatchers: dispatchersFixture(NOW, paused).service }).preview("dispatcher-resume", { id: "infra-dispatch" });
    return openSlotAfter(await drawDispatchers("id=infra-dispatch", dispatchersFixture(NOW, paused)), "p-wwl-learn", { inner: answerHtml(answer, 200, "a paused dispatcher resumed") });
  },
  // Issue #1268: letting one that changes code start by itself, a person's alone, with what it did in shadow.
  "dispatcher-start-on-preview.operator": async () => {
    const answer = await actionWorld({ dispatchers: startsFixture(NOW).service }).preview("dispatcher-start-on", { id: "release-watch", name: "upgrade" });
    return openSlotAfter(await drawDispatchers("id=release-watch", startsFixture(NOW)), "p-wwl-may", { inner: answerHtml(answer, 200, "an automation let start") });
  },
  // Issue #1329: a page somebody drew, looked at with the numbers of now before a person adopts it.
  "project-view-adopt-custom-preview.operator": async () => {
    const answer = await customViewWorld().preview("project-view-adopt", { project: "web", proposal: CUSTOM_VIEWS.proposals[0].key });
    return openSlotAfter((await drawViews({ query: `&proposal=${CUSTOM_VIEWS.proposals[0].key}`, views: CUSTOM_VIEWS })).html, "p-wvc-view", { inner: answerHtml(answer, 200, "a custom view adopted") });
  },
  "workflow-cancel-preview.operator": async () => {
    const answer = await actionWorld({ dispatchers: dispatchersFixture(NOW).service }).preview("workflow-cancel", { id: "release-watch", wf: WORKFLOW_ID });
    return openSlotAfter(await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`), "p-wwl-totals", { inner: answerHtml(answer, 200, "a waiting workflow cancelled") });
  },
  "workflow-resume-preview.operator": async () => {
    const stopped = { over: { workflow: { phase: "review", wakeAt: null } } };
    const answer = await actionWorld({ dispatchers: dispatchersFixture(NOW, stopped).service }).preview("workflow-resume", { id: "release-watch", wf: WORKFLOW_ID });
    return openSlotAfter(await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, stopped)), "p-wwl-steps", { inner: answerHtml(answer, 200, "a stopped workflow resumed") });
  },
  "workflow-resume-refused.operator": async () => {
    const stopped = { over: { workflow: { phase: "review", wakeAt: null, configDigest: "0".repeat(64) } } };
    const answer = await actionWorld({ dispatchers: dispatchersFixture(NOW, stopped).service }).preview("workflow-resume", { id: "release-watch", wf: WORKFLOW_ID });
    return openSlotAfter(await drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, stopped)), "p-wwl-steps", { inner: answerHtml(answer, 409, "a workflow whose step changed") });
  },
  ...NEEDS_DRAW,
  ...DECISIONS_DRAW,
  // Issue #1573: one decided, before it is: what every later run gets, what it takes the place of, and that it starts nothing.
  "needs-decisions-preview.operator": async () => {
    const { roadmap } = await decisionWorld();
    const settledAnswers = { project: async () => ({ settled: PROJECT_SETTLED }) };
    const rm = { readProjects: () => ({ projects: [{ id: "billing", roadmap: { mode: "keep" } }] }) };
    const answer = await actionWorld({ fleet: { settledAnswers }, roadmap, rm }).preview("decision-answer", { project: "billing", decision: "D1", digest: decisionDigest(ASKED[1]), choice: "1" });
    return openSlotAfter(String(await DECISIONS_DRAW["needs-decisions.operator"]()), "p-wtc-you", { inner: answerHtml(answer, 200, "a goal's decision"), here: ["form", "Decide</button>"] });
  },
  ...FOLLOW_HOME,
  ...COUNCIL_SETTINGS_DRAW,
  // Issue #1242: the form's one preview, under the form that asked: a wider mandate, a day's cap that narrows, and what each does.
  "project-council-preview.operator": async () => {
    const answer = await councilWorld().preview("council-settings", councilForm({ dayUsd: "2.00", "may-roadmap": true }));
    return openSlotAfter((await COUNCIL_SETTINGS_DRAW["project-council-shadow.operator"]()).replace(" data-when-changed hidden", " data-when-changed"), "p-wpcc-save", { inner: answerHtml(answer, 200, "a wider mandate and a lower day"), here: ["form", "Preview changes"] });
  },
  // Issue #1241: the press that lets it decide, its danger preview right under it.
  "project-council-decide-preview.operator": async () => {
    const entry = { id: "billing", council: councilOf(), members: COUNCIL_REPOSITORIES };
    const answer = await councilWorld({ stands: councilStanding({ entry, records: MET, held: null, lately: 0, now: NOW }) }).preview("council-decide-on", { project: "billing" });
    return openSlotAfter(await COUNCIL_SETTINGS_DRAW["project-council-open.operator"](), "p-wpcc-record", { inner: answerHtml(answer, 200, "let it decide"), here: ["div", 'data-action="council-decide-on"'] });
  },
  // A first council, on models the file's caps do not hold: why none starts first and alone, the file's lines folded, the cap that would do it one press.
  "project-council-first-preview.operator": async () => {
    const { notes: _notes, decisionModel: _model, ...first } = councilForm({ drawn: "none" });
    for (const key of Object.keys(first)) if (key.startsWith("may-")) delete first[key];
    const answer = await councilWorld({ council: null }).preview("council-settings", first);
    return openSlotAfter(await COUNCIL_SETTINGS_DRAW["project-council-give.operator"](), "p-wpcc-save", { inner: answerHtml(answer, 200, "a first council"), here: ["form", "Preview changes"] });
  },
  // A change that only narrows, applied at once: the page as it is read again, its banner saying what the preview would have.
  "project-council-at-once.operator": async () => {
    const done = await councilWorld().both("council-settings", councilForm({ dayUsd: "2.00" }));
    return councilSettingsPage({ council: councilOf({ dayUsd: "2.00" }), flash: done.body.change });
  },
  ...NEW_TASK_DRAW,
  // Issue #1310: a goal as several tasks (the WorkGoalTasksCalm card), and what its Create, Close plan and Try this one again preview.
  ...GOAL_DRAW,
  ...Object.fromEntries([["plan-create-preview.operator", false], ["plan-create-drive-preview.operator", true]].map(([name, drives]) => [name, async () => {
    const dir = tempDir("goal-goldens-");
    const triggersPath = join(dir, "triggers.json");
    nodeFs.writeFileSync(triggersPath, JSON.stringify({ version: triggersFileVersionFor({ triggers: GOAL_TRIGGERS }), triggers: GOAL_TRIGGERS }));
    const projects = drives ? GOAL_PROJECTS.map((p) => (p.id === "api" ? { ...p, roadmap: { mode: "drive", nowLimit: 5 } } : p)) : GOAL_PROJECTS;
    const read = goalRoadmapRead(drives ? { real: { on: true, by: "ops", at: new Date(NOW).toISOString() } } : {});
    const answer = await actionWorld({ paths: { triggersPath }, rm: { readProjects: () => ({ projects }) }, roadmap: { read: async () => read } }).preview("plan-create", GOAL_BODY);
    assert.equal(answer.status, 200, JSON.stringify(answer.body).slice(0, 400));
    return openSlotAfter(await GOAL_DRAW[drives ? "task-new-goal-drive.operator" : "task-new-goal.operator"](), "p-wntc-steps", { inner: answerHtml(answer, 200, "its Create") });
  }])),
  "plan-close-preview.operator": async () => {
    const answer = await actionWorld({ roadmap: { plan: async () => ({ id: GOAL_PLAN_OPEN.id, raw: JSON.stringify(GOAL_PLAN_OPEN), plan: GOAL_PLAN_OPEN }) } }).preview("plan-close", { project: "api", plan: GOAL_PLAN_OPEN.id });
    assert.equal(answer.status, 200, JSON.stringify(answer.body).slice(0, 400));
    return openSlotAfter(await GOAL_DRAW["task-new-goal-open.operator"](), "p-wntc-steps", { inner: answerHtml(answer, 200, "Close plan") });
  },
  // Issue #1358: a task pi-dispatch keeps itself, on its own page.
  ...FOLDER_TASK_DRAW,
  // Issue #1359: one automation's page, its tabs and their states (the WorkAutomation card).
  ...AUTOMATION_DRAW,
  ...HISTORY_DRAW,
  // Issue #1359 (row 11): each state of a request to another machine, on the page that asks it.
  ...ELSEWHERE_HISTORY_DRAW,
  ...ELSEWHERE_HELD_DRAW,
  // Issue #1359 row 5: the Edit tab's preview beside its parts, No limit on turns with what still stops a run, and web#433 in line
  // that the change refuses; a page out of date; a turn limit that is none, under its field; New automation's Save and pasted lines.
  "automation-edit-preview.operator": async () => {
    const { world, body } = editWorld();
    const answer = await world.preview("trigger-environment-edit", body({ maxTurns: "none" }));
    return openSlotIn(turnsLifted(String(await AUTOMATION_DRAW["automation-edit.operator"]())), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 200, "no limit on turns"));
  },
  "automation-edit-stale.operator": async () => {
    const { world, body } = editWorld();
    const answer = await world.preview("trigger-environment-edit", { ...body({ maxTurns: "none" }), pageDigest: "a".repeat(64) });
    return openSlotIn(turnsLifted(String(await AUTOMATION_DRAW["automation-edit.operator"]())), `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 409, "a page out of date"));
  },
  "automation-edit-refused.operator": async () => {
    const { world, body } = editWorld();
    const answer = await world.preview("trigger-environment-edit", body({ maxTurns: 0 }));
    assert.equal(answer.body.field, "maxTurns");
    let page = openedLine(String(await AUTOMATION_DRAW["automation-edit.operator"]()), "turns");
    page = once(page, '<p class="field__err" data-field-error="maxTurns" hidden></p>', String(html`<p class="field__err" id="wae-turns-error" data-field-error="maxTurns">${answer.body.error}. Nothing was changed.</p>`), "its field's slot");
    return openSlotIn(page, `<div id="${EDIT_BAR_AT}"></div>`, answerHtml(answer, 400, "a turn limit of 0"));
  },
  "automation-new-preview.operator": async () => {
    const { world } = editWorld();
    const answer = await world.preview("automation-add", { trigger: NEW_FIELDS });
    return openSlotIn(String(await AUTOMATION_DRAW["automation-new.operator"]()), '<div id="wae-new-at"></div>', answerHtml(answer, 200, "a new automation with no limit on turns"));
  },
  ...RUN_NO_LIMIT_DRAW,
  "automation-new-paste.operator": async () => {
    const { world } = editWorld();
    const entry = { name: "Fix frontend issues", on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix", resume: true, maxCostUsd: "5.00" } };
    const answer = await world.preview("automation-add", { entry });
    return openSlotIn(String(await AUTOMATION_DRAW["automation-new-json.operator"]()), '<div id="wae-new-at"></div>', answerHtml(answer, 200, "a Delete's lines pasted back"));
  },
  // Its grant's Turn shadow off, pressed: the danger preview under the grant, over the file the page drew, from the real planner.
  "automation-grant-on.operator": async () => {
    const triggersPath = await automationTriggersPath();
    const entry = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).triggers[1];
    const answer = await actionWorld({ mergeGrantMode: createMergeGrantModeActions({ paths: { triggersPath }, bars: { barOf: async () => ({ compared: 10, same: 10, met: true }), endBefore: async () => {} }, now: () => NOW }) }).preview("merge-grant-on", { index: 1, pageDigest: triggerEntryDigest(entry), class: "normal" });
    return openSlotAfter(await AUTOMATION_DRAW["automation-merging.operator"](), "p-wmgc-may", { inner: answerHtml(answer, 200, "its grant's shadow turned off") });
  },
  // Issue #1359, #1324: the starters pages (the WorkAutomations card's), and what each of their buttons previews, from the real
  // planner over the world the goldens draw.
  ...STARTERS_DRAW,
  ...STARTERS_CONFIRM,
  // Issue #1359 row 4, the merge grant's detail: Back to shadow's preview, which says it is audited as merge-grant-shadow, as Turn
  // shadow off's says merge-grant-on.
  "automation-grant-shadow.operator": async () => {
    const file = { grant: { ...GRANT, mode: "merge" } };
    const triggersPath = await automationTriggersPath(file);
    const entry = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).triggers[1];
    const answer = await actionWorld({ mergeGrantMode: createMergeGrantModeActions({ paths: { triggersPath }, bars: { barOf: async () => ({ compared: 10, same: 10, met: true }), endBefore: async () => {} }, now: () => NOW }) }).preview("merge-grant-shadow", { index: 1, pageDigest: triggerEntryDigest(entry) });
    assert.equal(answer.status, 200, JSON.stringify(answer.body).slice(0, 400));
    return openSlotAfter(await drawAutomation({ page: "trigger-merging", file }), "p-wmgc-may", { inner: answerHtml(answer, 200, "its grant back to shadow") });
  },
  // Issue #1359 row 4: an automation's Delete, its preview with the task it has in line and with none, and a schedule's Fire now.
  ...Object.fromEntries([["automation-history-delete.operator", true], ["automation-history-delete-none.operator", false]].map(([name, inLine]) => [name, async () => {
    const triggersPath = await automationTriggersPath({ run: HISTORY_RUN });
    const at = inLine ? 1 : 3;
    const entry = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).triggers[at];
    const line = inLine ? [{ jobId: "gh-d4f0", queue: "pi-jobs", state: "delayed", bucket: "run", why: "chained", queuedAt: NOW - 3_600_000 }] : [];
    const world = actionWorld({
      paths: { triggersPath },
      // The page's own snapshot, its runs' records in it, so the preview names the run that waits for an approval (gh-7b21).
      fleet: { snapshot: async () => ({ ...(await historySnapshot(triggersPath)), waiting: { rows: line.map((r) => ({ ...r, item: "github:acme/web#433", target: "acme/web#433" })), truncated: false } }), triggerSkew: async () => ({ rows: [], queued: line, incomplete: false }) },
      rm: { planCancelQueued: async ({ jobId, queue }) => ({ plan: { jobId, queue: queue ?? "pi-jobs", state: "delayed", attemptsMade: 0, stalledCounter: 0 } }) },
    });
    const answer = await world.preview("automation-delete", { index: at, pageDigest: triggerEntryDigest(entry) });
    assert.equal(answer.status, 200, JSON.stringify(answer.body).slice(0, 400));
    return openSlotAfter(await HISTORY_DRAW[inLine ? "automation-history.operator" : "automation-history-never.operator"](), "p-wahc-rest", { inner: answerHtml(answer, 200, "its delete") });
  }])),
  "automation-history-fired.operator": async () => {
    const summary = ["Fire Tidy the site folder (cron trigger row 1, tidy-site) now, once", "Flow tidy, on queue pi-jobs; its schedule stays unchanged"];
    const plan = { index: 0, name: "Tidy the site folder", schedulerId: "tidy-site", queue: "pi-jobs", schedule: { schedulerId: "tidy-site", data: { kind: "local", flow: "tidy" } }, reserve: { dollarsMicros: 1_000_000 }, fileDigest: "c".repeat(64), title: "Fire cron trigger now", summary, message: summary.join("\n") };
    const answer = await actionWorld({ rm: { planTriggerFire: async () => ({ plan, already: null }) } }).preview("trigger-fire", { index: 0 });
    assert.equal(answer.status, 200, JSON.stringify(answer.body).slice(0, 400));
    return openSlotAfter(await HISTORY_DRAW["automation-history-schedule.operator"](), "p-wahc-rest", { inner: answerHtml(answer, 200, "Fire now") });
  },
  // Issue #1359 (row 11): work on other machines, each preview through the real action table over the page's own file, the machine's
  // answer as its worker's plan says it; and its refusal by a worker from before it, said in words.
  ...ELSEWHERE_CONFIRM,
  ...RUN_CARD_STATES,
  // ConfirmStates: the slot in every state, after the card that asked.
  "confirm-previewing.operator": async () => openSlotAfter(await jobsLive(), "p-wjc-state", { label: "Pause everything" }),
  "confirm-preview.operator": async () => {
    const answer = await actionWorld().preview("setting-set", { key: "maxTurns", value: "40" });
    return openSlotAfter(await screen("settings-defaults", { query: SETTING_ASKED }), "p-wdfc-xchange", { inner: answerHtml(answer, 200, "setting-set") });
  },
  "confirm-preview-paid.operator": async () => {
    const answer = await actionWorld().preview("retry-failed", { jobId: "gh-5d10", queue: "pi-jobs" });
    return openSlotAfter(await jobsLive(), "p-wjc-fall", { inner: answerHtml(answer, 200, "retry-failed") });
  },
  // Issue #1293 (PR 4): a host's .env change that widens what jobs may do: its own line, and a danger confirm.
  "confirm-preview-widening.operator": async () => {
    const plan = { key: "PI_EGRESS", before: { set: false, value: null }, after: { set: true, value: "0" }, widens: true, restart: { services: ["worker"], mode: "drained", deadlineMin: 30, managed: true, manager: "systemd" }, jobs: [], jobsMore: 0 };
    const hostRequests = { askHost: async (req) => ({ version: 1, id: "a".repeat(32), op: req.op, phase: "plan", state: "planned", reason: "ready", digest: "4f".repeat(32), plan, transport: "queue" }), recent: () => [] };
    const answer = await actionWorld({ hostRequests }).preview("host-env-set", { host: "mini1", key: "PI_EGRESS", value: "0", restart: "drained" });
    assert.equal(answer.body.danger, true, "egress turned off is a danger confirm");
    return openSlotAfter(await screen("settings-defaults", { query: SETTING_ASKED }), "p-wdfc-xchange", { inner: answerHtml(answer, 200, "host-env-set") });
  },
  "confirm-preview-danger.operator": async () => {
    const answer = await actionWorld().preview("fleet-pause");
    return openSlotAfter(await jobsLive(), "p-wjc-state", { inner: answerHtml(answer, 200, "fleet-pause") });
  },
  "confirm-unchanged.operator": async () => {
    const answer = await actionWorld().preview("setting-set", { key: "maxTurns", value: "30" });
    assert.equal(answer.body.unchanged, true, "the file already says so");
    return openSlotAfter(await screen("settings-defaults", { query: SETTING_ASKED }), "p-wdfc-xchange", { inner: answerHtml(answer, 200, "setting-set, unchanged") });
  },
  "confirm-bulk-preview.operator": async () => {
    const answer = await actionWorld().preview("retry-all-failed", { queue: "pi-jobs" });
    return openSlotAfter(await jobsLive(), "p-wjc-fall", { inner: answerHtml(answer, 200, "retry-all-failed") });
  },
  "confirm-bulk-results.operator": async () => {
    const answer = await actionWorld().both("retry-all-failed", { queue: "pi-jobs" });
    assert.ok(answer.body.results.some((r) => !r.ok), "one job refused: the results stay in the slot");
    return openSlotAfter(await jobsLive(), "p-wjc-fall", { inner: answerHtml(answer, 200, "retry-all-failed confirm") });
  },
  "confirm-refused-preview.operator": async () => {
    const answer = await actionWorld().preview("setting-set", { key: "maxTurns", value: "lots" });
    return openSlotAfter(await screen("settings-defaults", { query: SETTING_ASKED }), "p-wdfc-xchange", { inner: answerHtml(answer, 400, "setting-set, refused") });
  },
  "confirm-refused-confirm.operator": async () => {
    const world = actionWorld();
    const preview = await world.preview("retry-failed", { jobId: "gh-5d10", queue: "pi-jobs" });
    // The ticket's five minutes, and a second, pass before Confirm is pressed.
    world.advance(5 * MIN + 1000);
    const answer = await world.confirm("retry-failed", preview.body.ticket);
    return openSlotAfter(await jobsLive(), "p-wjc-fall", { inner: answerHtml(answer, 409, "retry-failed, expired") });
  },
  // A line with no space in it (the new window as JSON), which the bar must wrap at 375 px.
  "confirm-preview-long-line.operator": async () => {
    const answer = await actionWorld().preview("pause-window-add", { scope: "github:acme/api", from: "01:00", to: "02:00", tz: "UTC", days: "mon" });
    assert.match(answer.body.html ?? "", /<li>\{&quot;scope&quot;:&quot;github:acme\/api&quot;/, "the window's JSON is one of the bar's lines");
    return openSlotAfter(await screen("settings-defaults", { query: "window=add" }), "p-wdfc-xchange", { inner: answerHtml(answer, 200, "pause-window-add") });
  },
  // The longest names a bar draws (`LONG_NAMES`), on the overview, after the Hosts card that asked (in its column, so
  // under the card): Resume fleet over a fleet with two such host queues paused and the rest running, whose Undo and
  // waiting line name both; then one such host queue's Pause, its name in the summary, the Undo and the Confirm label.
  // The width check measures each bar at 375 px and in the side column.
  "confirm-preview-long-names.operator": async () => {
    const snap = longQueuesSnapshot([LONG_NAMES.host, LONG_NAMES.peer]);
    const answer = await actionWorld({ fleet: { snapshot: async () => snap } }).preview("fleet-resume");
    return openSlotAfter(await systemLive(snap), "p-wsc-now", { inner: answerHtml(answer, 200, "fleet-resume, long names") });
  },
  "confirm-preview-long-queue.operator": async () => {
    const snap = longQueuesSnapshot([LONG_NAMES.host]);
    const answer = await actionWorld({ fleet: { snapshot: async () => snap } }).preview("queue-pause", { queue: `pi-jobs@${LONG_NAMES.peer}` });
    return openSlotAfter(await systemLive(snap), "p-wsc-health", { inner: answerHtml(answer, 200, "queue-pause, long name") });
  },
  // The kill switch reached one Valkey and not the other: the one refusal that never says nothing was changed.
  "confirm-refused-partial.operator": async () => {
    const world = actionWorld({ fleet: { pause: async () => ({ results: [{ shown: "redis://valkey:6379", res: { ok: true, queues: ["pi-jobs"] } }, { shown: "redis://valkey-b:6379", res: null }] }) } });
    const answer = await world.both("fleet-pause");
    return openSlotAfter(await jobsLive(), "p-wjc-state", { inner: answerHtml(answer, 409, "fleet-pause, partial") });
  },
  // A page drawn for one person after another signed this browser in: the bar the server answers such a preview with
  // (`server.mjs`, the person check, which answers before any action runs).
  "confirm-refused-person.operator": async () => {
    const bar = String(refusalHtml({ where: "preview", sentence: PERSON_CHANGED, status: 409, state: "changed" }));
    return openSlotAfter(await jobsLive(), "p-wjc-qall", { inner: bar });
  },
  // A job that never started, held behind a busy host slot: its cancel, with the worker's own reason for the wait.
  "confirm-preview-cancel-queued.operator": async () => {
    const answer = await actionWorld({ rm: { planCancelQueued: async ({ jobId }) => ({ plan: QUEUED_PLAN(jobId) }) } }).preview("cancel-queued", { jobId: "gh-q9a1", queue: "pi-jobs@build3" });
    return openSlotAfter(await jobsLive(), "p-wjc-qall", { inner: answerHtml(answer, 200, "cancel-queued") });
  },
  // Issue #1336: a job held on its wait check, started now: what is skipped and what still applies, paid.
  "confirm-preview-start-now.operator": async () => {
    const plan = { jobId: "gh-77c2", queue: "pi-jobs", why: "wait-hold", skip: "check", recordedAt: NOW, untilAt: NOW + 4 * MIN, target: "acme/web#88", profiles: ["ci-green"], afterAhead: false, waiting: WAITING_BY_BUCKET.check[1] };
    const answer = await actionWorld({ rm: { planStartNow: async () => ({ plan }) } }).preview("start-now", { jobId: "gh-77c2", queue: "pi-jobs" });
    return openSlotAfter(await waitlist("check"), "p-wsc-line", { lift: true, inner: answerHtml(answer, 200, "start-now") });
  },
  // Issue #1337: a model's cooldown cleared from Models: its end and the jobs that wait on it.
  "confirm-preview-cooldown-clear.operator": async () => {
    const answer = await actionWorld({ rm: { planCooldownClear: async ({ model }) => ({ plan: { model, kind: "rate-limited", until: NOW + 25 * MIN } }) }, fleet: { snapshot: async () => ({ waiting: waitingOf(WAITING_BY_BUCKET.check) }) } }).preview("cooldown-clear", { model: "anthropic/claude-sonnet-5-5" });
    return openSlotAfter(await waitlist("check"), "p-wsc-line", { lift: true, inner: answerHtml(answer, 200, "cooldown-clear") });
  },
  // The same cancel, confirmed after the job started: refused, nothing changed, and a way to look again.
  "confirm-refused-started.operator": async () => {
    const world = actionWorld({
      rm: {
        planCancelQueued: async ({ jobId }) => ({ plan: QUEUED_PLAN(jobId) }),
        cancelQueuedJob: async ({ jobId }) => ({ invalid: `job ${jobId} started since the preview; nothing was changed` }),
      },
    });
    const answer = await world.both("cancel-queued", { jobId: "gh-q9a1", queue: "pi-jobs@build3" });
    return openSlotAfter(await jobsLive(), "p-wjc-qall", { inner: answerHtml(answer, 409, "cancel-queued, started") });
  },
  // Issue #1293 (PR 5): Generate secret's answer where the host holds no App to set it in: the value shown once in the
  // slot, with Copy, as the console's own script draws it (run here over the page, the confirm answered as the server
  // answers it), right after the Connections problem that asked.
  "confirm-secret-shown.operator": async () => {
    const page = await CONFIGURATION_DRAW["connections-receiver-missing-secret.operator"]();
    const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/settings/connections", timers: fakeTimers(NOW) });
    const form = w.document.querySelector('form[data-action="host-webhook-secret"]');
    assert.ok(form, "the problem's Generate secret form");
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await w.fetch.open("/api/act/host-webhook-secret/preview").answer(200, { ok: true, ticket: "gen-ticket", html: String(barLike({ title: "Generate WEBHOOK_SECRET on mini1", lines: ["Now: not set. After this: set; the value is never shown here but once, after you confirm."], undo: "Generate another through Replace; the forge then needs the new one too.", expiresAt: NOW + 300_000, now: NOW, confirmLabel: "Generate it" })) });
    w.document.getElementById(CONFIRM_SLOT_ID).querySelector("[data-confirm]").click();
    await w.fetch.open("/api/act/host-webhook-secret/confirm").answer(200, { ok: true, secretShown: { host: "mini1", key: "WEBHOOK_SECRET", forge: "GitHub", value: "5e".repeat(32) } });
    const slot = w.document.getElementById(CONFIRM_SLOT_ID);
    assert.ok(slot.querySelector("[data-secret-shown]"), "the script drew the value once");
    return openSlotAfter(page, "p-wcc-look", { inner: slot.innerHTML });
  },
  // The page after a write: the session's flash, drawn once as the done banner, with its Undo where the write has one.
  "confirm-done.operator": async () => {
    const answer = await actionWorld().both("fleet-pause");
    assert.equal(answer.status, 200);
    assert.equal(answer.body.change.inverse?.action, "fleet-resume", "a pause's way back is a resume");
    return jobsLive({ flash: answer.body.change });
  },
  // A re-run's Undo is decided at the confirm: the banner offers the cancel of the job it queued.
  "confirm-done-rerun.operator": async () => {
    const world = actionWorld({
      rm: {
        planRerun: async () => ({ plan: { kind: "cron", jobId: "cron:nightly:1760000000000", queue: "pi-jobs", schedule: {}, job: { flow: "nightly" }, runFields: null, reserve: { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false } } }),
        enqueueRerun: async () => ({ ok: true, jobId: "cron:nightly:1760010000000", queue: "pi-jobs" }),
      },
    });
    const answer = await world.both("rerun", { jobId: "cron:nightly:1760000000000" });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body.change.inverse, { action: "cancel-queued", body: { jobId: "cron:nightly:1760010000000", queue: "pi-jobs" } }, "the way back is the cancel of the queued run");
    return jobsLive({ flash: answer.body.change });
  },
  "confirm-done-no-undo.operator": async () => {
    const answer = await actionWorld().both("cancel-held", { jobId: "gh-h41c" });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.change.inverse, null, "a cancelled hold has no way back");
    return jobsLive({ flash: answer.body.change });
  },
  // LiveStates: the pill and the one note each state shows.
  "live-reconnecting.operator": async () => showNote(markLive(await screen("fleet"), "retry"), "retry"),
  "live-not-live.operator": async () => showNote(markLive(await screen("fleet"), "off"), "limit"),
  "live-signed-out.operator": async () => showNote(markLive(await screen("fleet"), "out"), "out"),
  "live-stale.operator": async () => showStale(await jobsLive(), NOW - 2 * MIN),
  "live-kept-still.operator": async () => holdPanel(await jobsLive(), "p-wjc-fall"),
  // WorkSignIn: a console started read-only, for each role.
  "read-only.operator": async () => jobsLive({ readOnly: true }),
  "read-only.viewer": async () => jobsLive({ session: VIEWER, readOnly: true }),
  // WorkSignIn (issue #845): a console whose .env has a new VALKEY_URL since it started, and whose held clients were
  // refused the database the old one named, for each role. The notice is the restart watch's own, from canned readings.
  "restart-needed.operator": async () => jobsLive({ restart: RESTART_NOTICE }),
  "restart-needed.viewer": async () => jobsLive({ session: VIEWER, restart: RESTART_NOTICE }),
  // Issue #1293 (PR 4): where a service manager runs the console, the banner's Restart the console button; the state
  // above is a console none runs, whose banner says so and folds the command.
  "restart-needed-managed.operator": async () => jobsLive({ restart: { ...RESTART_NOTICE, managed: true } }),
  // The audit log: the newest row's link to the one before does not hold; then a damaged row with two written after it;
  // then an intact chain a newer console wrote into.
  "audit-damaged.operator": async () => auditPage(auditDeps({ rows: 5, tamper: (lines) => relink(lines, 4) })),
  "audit-not-verified.operator": async () => auditPage(auditDeps({ rows: 6, tamper: (lines) => relink(lines, 3) })),
  // Issue #1382, the WorkAuditLogCalm card: the console's rows and every machine's in one list, with a silent machine and an older one;
  // the always-on rows alone; one message from sent to answered; a machine with nothing that matches; Valkey not answering.
  "audit-machines.operator": async () => auditPage(auditDeps({ rows: 6, fleet: auditMachinesFleet() })),
  "audit-always-on.operator": async () => auditPage(auditDeps({ rows: 6, fleet: auditMachinesFleet() }), "whose=always-on&machine=mini2"),
  "audit-message.operator": async () => auditPage(auditDeps({ rows: 6, fleet: auditMachinesFleet() }), `message=${"a".repeat(32)}`),
  "audit-no-match.operator": async () => auditPage(auditDeps({ rows: 6, fleet: auditMachinesFleet() }), "whose=always-on&who=nobody"),
  "audit-machines-unread.operator": async () => auditPage(auditDeps({ rows: 6, fleet: { ...auditMachinesFleet(), residentAuditHosts: async () => ({ unreadable: "ECONNREFUSED" }) } })),
  "audit-machines-damaged.operator": async () => auditPage(auditDeps({ rows: 6, tamper: (lines) => relink(lines, 3), fleet: auditMachinesFleet() })),
  // Issue #761: an intact chain with two rows a newer console wrote, an action and an outcome this console does not know.
  "audit-newer.operator": async () => auditPage(auditDeps({ rows: 4, tamper: (lines) => appendLinked(lines, [
    { actor: { name: "ops", role: "operator", session: "a1b2c3d4" }, action: "token-expired", target: "ci-bot", outcome: "ok" },
    { actor: { name: "ops", role: "operator", session: "a1b2c3d4" }, action: "write", kind: "fleet-pause", target: "fleet", outcome: "deferred", ticket: "def012345678" },
  ]) })),
  // OverviewAllClear: nothing needs a person, the same panels as the problem state; before the first task: the first run's
  // checklist with nothing ready but the console itself, then the card's own moment, for both roles; the waitlists
  // with each kind of wait alone (TimelineAndWaitlists, the OverviewScreen card's Waitlists); a host whose clock is out
  // of step, and one whose registry row has no expiry (the OverviewScreen card's Hosts).
  // Issue #1356: Home's Needs you with an operator's texts, and as a viewer reads it: the same items, no words.
  "needs-you-texts.operator": async () => overviewLive(nySnapshot(), { fleet: NY_FLEET(nySnapshot()) }),
  "needs-you-texts.viewer": async () => overviewLive(nySnapshot(), { session: VIEWER, fleet: NY_FLEET(nySnapshot()) }),
  // Issue #1405: and with images in their details, for an operator alone; a viewer reads the same items without a word.
  "needs-you-images.operator": async () => overviewLive(nyImagesSnapshot(), { fleet: { ...NY_FLEET(nyImagesSnapshot()), requestTexts: async () => ({ texts: NY_IMAGES }), requestImages: async () => NY_KEPT } }),
  "needs-you-images.viewer": async () => overviewLive(nyImagesSnapshot(), { session: VIEWER, fleet: { ...NY_FLEET(nyImagesSnapshot()), requestTexts: async () => ({ texts: NY_IMAGES }), requestImages: async () => NY_KEPT } }),
  "overview-all-clear.operator": async () => overviewLive(overviewSnapshot(CALM)),
  "overview-all-clear.viewer": async () => overviewLive(overviewSnapshot(CALM), { session: VIEWER }),
  // Issue #1356: Home's Last 7 days on Today, the day's spend against its cap and its UTC hours as the card's bars.
  // Issue #1308: what was merged on each of those days, over what each cost: known whole, since a run nobody followed, and not at all.
  "overview-week-merged.operator": async () => overviewLive(overviewSnapshot(), { insights: () => fleetPayload("spend") }),
  // Issue #1706: Home with everything on it at once, the most a calm page holds: a request, goals with a day, the day's runs, pins, a suggestion and the week.
  "overview-full.operator": async () => homeFull(),
  "overview-full.viewer": async () => homeFull("viewer"),
  // Issue #1734: the same for who looks along where the people are known: who can answer, and who invited them.
  "overview-busy.operator": async () => homeFull("operator", {}, busyDay()),
  "overview-busy.viewer": async () => homeFull("viewer", {}, busyDay()),
  "overview-looks.viewer": async () => homeFull("viewer", { answerers: ANSWERERS }),
  "overview-week-merged-part.viewer": async () => overviewLive(overviewSnapshot(), { session: VIEWER, insights: () => fleetPayload("spend", { delivered: missedDelivered() }) }),
  "overview-week-merged-early.operator": async () => overviewLive(overviewSnapshot(), { insights: () => fleetPayload("spend", { delivered: missedDelivered(5.5) }) }),
  "overview-week-not-started.operator": async () => overviewLive(overviewSnapshot(), { insights: () => fleetPayload("spend", { delivered: { state: "not-started" } }) }),
  "overview-week-not-followed.viewer": async () => overviewLive(overviewSnapshot(), { session: VIEWER, insights: () => fleetPayload("spend", { delivered: { state: "off", followedHere: false } }) }),
  "overview-week-unread.operator": async () => overviewLive(overviewSnapshot(), { insights: new Error("ECONNREFUSED") }),
  "overview-week-today.operator": async () => overviewLive(overviewSnapshot(), { query: "week=today" }),
  // Issue #1356: the same calm deployment on the System page, where In line, the hosts and the calm Waitlists now stand.
  // Issue #1360: the System page with something wrong, for both roles and on a read-only console; paused; and with the reads
  // behind it failed: each says so, and none draws a 0 or a calm line.
  "system-problems.operator": async () => systemLive(overviewSnapshot()),
  "system-problems.viewer": async () => systemLive(overviewSnapshot(), { session: VIEWER }),
  // Issue #1724: what works again, with the work it refused, under the problems and by itself where none is left.
  "system-repaired.operator": async () => systemLive(overviewSnapshot({ faults: REPAIRED_FAULTS })),
  "system-repaired-alone.operator": async () => systemLive(overviewSnapshot({ ...CALM, faults: REPAIRED_FAULTS })),
  "system-repaired-alone.viewer": async () => systemLive(overviewSnapshot({ ...CALM, faults: REPAIRED_FAULTS }), { session: VIEWER }),
  // Issue #1734: a machine that does not answer leads System and Home.
  "system-machine-away.operator": async () => systemLive(awaySnapshot()),
  "system-machine-away.viewer": async () => systemLive(awaySnapshot(), { session: VIEWER }),
  "overview-machine-away.operator": async () => overviewLive(awaySnapshot()),
  "system-readonly.operator": async () => systemLive(overviewSnapshot(), { readOnly: true }),
  "system-paused.operator": async () => systemLive(overviewSnapshot({ ...CALM, queue: { ...overviewSnapshot().queue, pausedState: true } })),
  // Issue #1360, Scheduled next: everything paused with four scopes beside it, a schedule nobody ran; and nothing planned at all.
  "system-pauses-on.operator": async () => systemLive(overviewSnapshot({ pauseWindows: PAUSES_ON, schedulers: [{ key: "hourly-sync", name: "local", pattern: "0 * * * *", next: NOW - 39 * MIN, overdueMs: 39 * MIN }, ...overviewSnapshot().schedulers] })),
  "system-none-scheduled.viewer": async () => systemLive(overviewSnapshot({ ...CALM, waiting: waitingOf([]), schedulers: [], pauseWindows: { windows: [] } }), { session: VIEWER }),
  // Issue #1422: every machine holds its new jobs for its own disk, so nothing is paused and nothing starts.
  "system-disk-held.operator": async () => systemLive(overviewSnapshot({ ...CALM, hostBudgets: overviewSnapshot().hostBudgets.map((h) => ({ ...h, consumerHealth: { state: "held", rows: [], hold: { cause: "disk", text: "Docker's own disk has 3% free" } } })) })),
  "system-unread.operator": async () => systemLive(overviewSnapshot(SYSTEM_UNREAD)),
  "system-unread.viewer": async () => systemLive(overviewSnapshot(SYSTEM_UNREAD), { session: VIEWER }),
  "system-all-clear.operator": async () => systemLive(overviewSnapshot(CALM)),
  "system-all-clear.viewer": async () => systemLive(overviewSnapshot(CALM), { session: VIEWER }),
  // Issue #917: the owner decision a review asked, beside the parked run: purple in Needs you with its cue's words and its
  // item, and on Runs by project as the parked item beside the green completed run that asked it.
  "overview-question.operator": async () => overviewLive(overviewSnapshot({ parked: [...overviewSnapshot().parked, { ...questionRow(), jobId: "gh-91aa", parkedAt: at(15, 20), ageMs: NOW - at(15, 20), question: { ...QUESTION_VIEW, askedRunId: "gh-91aa", askedAt: at(15, 20) } }] })),
  "overview-question.viewer": async () => overviewLive(overviewSnapshot({ parked: [...overviewSnapshot().parked, { ...questionRow(), jobId: "gh-91aa", parkedAt: at(15, 20), ageMs: NOW - at(15, 20), question: { ...QUESTION_VIEW, askedRunId: "gh-91aa", askedAt: at(15, 20) } }] }), { session: VIEWER }),
  // Issue #1166: Needs you with a resident's question: one more question, its row naming the resident, linked to its page,
  // answered on its page by an operator; a viewer opens the resident's page. Issue #1462: an operator's row quotes its words,
  // which the load reads for the rows Home draws (`residentAsksFleet`); a viewer's load reads none, and its row says none.
  "overview-question-resident.operator": async () => { const s = overviewSnapshot({ parked: [residentQuestionRow({ askedAt: at(15, 32) }), ...overviewSnapshot().parked] }); return overviewLive(s, { fleet: residentAsksFleet(s) }); },
  // Issue #1495: the same question with its request, on the task it asks on: the item, its project and title, and its choices.
  "overview-question-resident-request.operator": async () => { const s = residentRequestSnapshot(); return overviewLive(s, { fleet: residentRequestFleet(s) }); },
  "overview-question-resident.viewer": async () => { const s = overviewSnapshot({ parked: [residentQuestionRow({ askedAt: at(15, 32) }), ...overviewSnapshot().parked] }); return overviewLive(s, { session: VIEWER, fleet: residentAsksFleet(s) }); },
  "setup-nothing-ready.operator": async () => overviewLive(firstRun()),
  "setup-partial.operator": async () => overviewLive(firstRun(SETUP_PARTIAL_DOCTOR)),
  "setup-partial.viewer": async () => overviewLive(firstRun(SETUP_PARTIAL_DOCTOR), { session: VIEWER }),
  ...Object.fromEntries(DEFER_BUCKETS.map((b) => [`waitlist-${b}.operator`, () => waitlist(b)])),
  "system-host-skew.operator": async () => systemLive(overviewSnapshot({ hostBudgets: hostsWith("build3", { staleMs: 120_000, ttlAgeMs: 12_000, skewMs: 108_000 }) })),
  "system-host-no-expiry.operator": async () => systemLive(overviewSnapshot({ hostBudgets: hostsWith("mini2", { noExpiry: true, ttlAgeMs: null }) })),
  // The longest names in running text (`LONG_NAMES`): a host's, its paused queue's, a gone host's queue's and a cron
  // trigger's, in the Hosts card, the Waitlists' sentences, the Queues line and Scheduled, with a long doctor label: the
  // page holds them at 375 px and in the side column, so the width check covers them.
  "overview-host-long-names.operator": async () => overviewLive(longNamesSnapshot(), { query: "kind=do" }),
  // Issue #1356: and on the System page, where the Hosts card, the Waitlists and Scheduled now stand.
  "system-host-long-names.operator": async () => systemLive(longNamesSnapshot()),
  // Issue #962: the active jobs could not be read. Running, the headline and the timeline say so; no 0, no "nothing is
  // running".
  "overview-running-unread.operator": async () => overviewLive(overviewSnapshot({ active: [], activeUnreachable: true })),
  // Issue #1073: the overview over a Valkey that does not answer, the real reader over the outage's files: no snapshot.
  // The kill switch's two forms, the one change such a page offers (issue #1035), are the System page's since #1356.
  "overview-no-snapshot.operator": async () => overviewLive(null, { fleet: noSnapshotFleet({}, { pinned: false }) }),
  // Issue #1356: the System page over the same outage, where the Hosts card's kill switch forms now stand.
  "system-no-snapshot.operator": async () => systemLive(null, { fleet: noSnapshotFleet({}, { pinned: false }) }),
  // Issue #1073: the same page where Valkey ANSWERED the snapshot's read with an error: its code and class, and no
  // "try again" over a cause that waiting does not end.
  "overview-snapshot-error.operator": async () => overviewLive(null, { fleet: noSnapshotFleet({ snapshot: async () => { throw Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }); } }, { pinned: false }) }),
  // The runs list's foot, one state each: the fleet's run mirror off or partly read, the history read cut, the history
  // not read at all, nothing matching, and a reason token this console has no words for.
  "runs-mirror-off.operator": async () => runsLive({ page: { runs: RUNS_PAGE_RUNS, mirror: "off", next: null } }),
  // Issue #1360: the WorkRunsCalm card with everything it may hold: an automation's name, a completed run without its flow, a run
  // on a plan's subscription, a row's long names, and the groups with one more than is shown; then what the groups say where
  // no run asked, where tracking has not started, where part was not read and where nothing was; and Zero touch's link here.
  "runs-full.operator": async () => runsLive({ page: { runs: RUNS_FULL, mirror: "ok", next: Date.parse(RUNS_FULL.at(-1).endedAt), hosts: 3 }, triggers: [{ index: 0, type: "label", name: "Fix frontend issues", forge: "github" }], query: "outcome=completed&host=mini1&trigger=0:github:label", asks: (r) => { r.groups.push({ ...r.groups[2], id: "c".repeat(32), name: "A human-written group name that uses all the available room in a narrow layout", asked: { runs: 9, questions: 21, runIds: ["gh-1", "gh-2", "gh-3", "gh-4", "gh-5"] } }); } }),
  "runs-full.viewer": async () => runsLive({ page: { runs: RUNS_FULL, mirror: "ok", next: null }, session: VIEWER }),
  // Issue #1308: the card Delivered in part, not followed yet, switched off, not read and with nothing to count, and runs that changed nothing.
  "runs-delivered-part.operator": async () => runsLive({ outcomes: outcomesOver(missedWorld(), { followedHere: false }), query: "project=web&outcome=completed" }),
  "runs-delivered-not-started.viewer": async () => runsLive({ session: VIEWER, outcomes: outcomesOver(undefined, { state: "not-started" }) }),
  "runs-delivered-off.operator": async () => runsLive({ outcomes: outcomesOver(undefined, { state: "off", followedHere: false }) }),
  "runs-delivered-unread.viewer": async () => runsLive({ session: VIEWER, outcomes: async () => { throw new Error("ECONNREFUSED"); } }),
  "runs-delivered-none.operator": async () => runsLive({ outcomes: outcomesOver(outcomeWorld({ rows: [] })) }),
  "runs-no-change.operator": async () => runsLive({ unchanged: RUNS_PAGE_RUNS.map((r) => r.jobId) }),
  "runs-no-change.viewer": async () => runsLive({ session: VIEWER, unchanged: RUNS_PAGE_RUNS.map((r) => r.jobId) }),
  "runs-readonly.operator": async () => runsLive({ readOnly: true }),
  "runs-asks-none.operator": async () => runsLive({ page: { runs: [], mirror: "ok", next: null }, asks: (r) => { for (const g of r.groups) g.asked = { runs: 0, questions: 0, runIds: [] }; } }),
  "runs-asks-not-started.operator": async () => runsLive({ asks: (r) => { r.state = "not-started"; } }),
  "runs-asks-part.operator": async () => runsLive({ asks: (r) => { r.coverage.partial = true; r.groups.length = 1; } }),
  "runs-asks-unread.operator": async () => runsLive({ asks: null }),
  "runs-touched.operator": async () => runsLive({ page: { runs: RUNS_PAGE_RUNS.slice(2), mirror: "ok", next: null, touchTotal: 38, touchCoverage: { partial: true } }, query: "project=web&touched=1&days=30" }),
  "runs-mirror-degraded.operator": async () => runsLive({ page: { runs: RUNS_PAGE_RUNS, mirror: "degraded", next: null } }),
  "runs-truncated.operator": async () => runsLive({ page: { runs: RUNS_PAGE_RUNS, mirror: "ok", truncated: true, examined: 2000, next: Date.parse(RUNS_PAGE_RUNS[3].endedAt) } }),
  "runs-unreadable.viewer": async () => runsLive({ page: new Error("ECONNREFUSED"), window: null, session: VIEWER }),
  "runs-empty.viewer": async () => runsLive({ page: { runs: [], mirror: "ok", next: null }, session: VIEWER, query: "outcome=cancelled" }),
  "runs-unknown-reason.viewer": async () => runsLive({ page: { runs: [record({ jobId: "gh-77aa", outcome: "failed", reason: "hold-tight" })], mirror: "ok", next: null }, session: VIEWER }),
  // Issue #962: the runs page as the real reader answers it in an outage. This host holds no run that matches and the
  // mirror did not answer, over a window read from this host's files alone: every count and the spend are floors. Filtered
  // to an outcome the window counts none of, so the list and the counts above it agree.
  "runs-outage.viewer": async () => runsLive({ page: { ...RUNS_PAGE_IN_OUTAGE }, window: { ...RUNS_WINDOW, partial: true }, session: VIEWER, query: "outcome=cancelled" }),
  // WorkSignIn: a run id the console looked for everywhere and did not find, the search holding it.
  "run-not-found.operator": async () => runNotFoundPage(OPERATOR),
  "run-not-found.viewer": async () => runNotFoundPage(VIEWER),
  // WorkSignIn, issue #882: a run's short link that no run answers, and one whose queue could not be read.
  "run-path-not-found.operator": async () => runPathNotFoundPage(OPERATOR),
  "run-path-unknown.operator": async () => runPathNotFoundPage(OPERATOR, { queue: { unreachable: true } }),
  // ConfirmStates: a preview the fleet did not answer in time; Resume fleet over a scan for the queues that did not
  // finish; and over more paused queues than a sentence names.
  "confirm-refused-timeout.operator": async () => {
    const bar = String(refusalHtml({ where: "preview", status: 503, sentence: SNAPSHOT_TIMEOUT_SENTENCE, state: "timeout" }));
    return openSlotAfter(await jobsLive(), "p-wjc-qall", { inner: bar });
  },
  "confirm-preview-resume-incomplete.operator": async () => {
    const snap = { ...longQueuesSnapshot([LONG_NAMES.host]), switchIncomplete: RM.SWITCH_SCAN_INCOMPLETE, switchTotal: 3, switchTruncated: false };
    const answer = await actionWorld({ fleet: { snapshot: async () => snap } }).preview("fleet-resume");
    return openSlotAfter(await systemLive(snap), "p-wsc-now", { inner: answerHtml(answer, 200, "fleet-resume, scan incomplete") });
  },
  "confirm-preview-many-queues.operator": async () => {
    const snap = manyPausedSnapshot(24);
    const answer = await actionWorld({ fleet: { snapshot: async () => snap } }).preview("fleet-resume");
    return openSlotAfter(await systemLive({ ...snap, pauseWindows: { missing: true } }), "p-wsc-now", { inner: answerHtml(answer, 200, "fleet-resume, many queues") });
  },
  // SignIn: why the last session ended, each reason; each refusal, and one no notice names (the server's sentence, as
  // the script sets it); the console out of reach.
  // `localhost`: the default console's bind, 127.0.0.1, as the server words it since issue #882.
  ...Object.fromEntries(ENDED_REASONS.map((r) => [`login-ended-${r}.anonymous`, () => loginPage({ theme: null, notice: r, limits: LIMITS, listen: "localhost" })])),
  ...Object.fromEntries(["wrong", "code", "rate", "tokens", "audit"].map((k) => [`login-refused-${k}.anonymous`, () => loginPage({ theme: null, notice: k, limits: LIMITS, listen: "localhost" })])),
  "login-refused-other.anonymous": () => noticeText(String(loginPage({ theme: null, notice: "other", limits: LIMITS, listen: "localhost" })), OTHER_REFUSAL),
  "login-unreachable.anonymous": () => loginPage({ theme: null, notice: "unreachable", limits: LIMITS, listen: "localhost" }),
  // Issue #882: the page a phone or a second computer gets from the opt-in LAN listener, with the host able to show a window.
  "login-lan.anonymous": () => loginPage({ theme: null, notice: null, limits: LIMITS, listen: "lan", approve: true }),
  // WorkSignIn: the one-time link's other two states; then each notice the link page can show (`LINK_NOTICES`): a
  // refusal is the used state with the notice that says why, except too many attempts, which the console answers
  // before it reads the code, so the link is not spent and the page keeps waiting; the console out of reach keeps
  // signing in.
  "login-code-used.anonymous": () => loginCodePage({ theme: null, state: "used" }),
  "login-code-expired.anonymous": () => loginCodePage({ theme: null, state: "expired" }),
  "login-code-signed-in.anonymous": () => loginCodePage({ theme: null, state: "signed-in" }),
  "login-code-nocode.anonymous": () => loginCodePage({ theme: null, state: "nocode" }),
  ...Object.fromEntries(["rate", "tokens", "audit"].map((k) => [`login-code-refused-${k}.anonymous`, () => loginCodePage({ theme: null, state: k === "rate" ? "wait" : "used", notice: k })])),
  "login-code-refused-other.anonymous": () => noticeText(String(loginCodePage({ theme: null, state: "used", notice: "other" })), OTHER_REFUSAL),
  "login-code-unreachable.anonymous": () => loginCodePage({ theme: null, state: "wait", notice: "unreachable" }),
};

/** The panel goldens' names, `<state>.<role>`, in order: the files `panels/` holds, and no other. */
export const PANEL_STATES = Object.freeze(Object.keys(DRAW));

/** One panel golden's page, for a test of its words that needs no other state drawn. */
export const drawPanelState = async (state) => String(await DRAW[state]());

/** Every panel golden's page, `{ [state]: html }`. */
export async function renderPanelStates() {
  const out = {};
  for (const state of PANEL_STATES) out[state] = String(await DRAW[state]());
  return out;
}
