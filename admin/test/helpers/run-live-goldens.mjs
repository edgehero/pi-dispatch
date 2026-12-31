/**
 * The page of a run that has not ended (issue #1360, the WorkRunLiveCalm card): the card's own run at work, and the page in every other
 * state it can be in, each loaded by the page's own reads over a fleet that answers what the real reader answers, and drawn by the
 * real page (`run-ended-goldens.mjs`, whose world this is). What a reader may not have is left out by the load, not by the sample.
 */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { LATE, RUNS_TOOK, taskTimesOf } from "./task-times-goldens.mjs";
import { drawEnded, endedData, endedPanels, endedRecord, endedWork } from "./run-ended-goldens.mjs";

const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
export const LIVE_ID = "gh-8d14";
const TARGET = "acme/web#520";
const ITEM = `github:${TARGET}`;
const UNREAD = async () => { throw new Error("ECONNREFUSED"); };

const STEPS = Object.freeze([{ id: "read", name: "Read the issue and the code" }, { id: "reproduce", name: "Reproduce it in a browser" }, { id: "fix", name: "Change the code" }, { id: "check", name: "Run the browser tests", uses: "playwright-check" }, { id: "open-pr", name: "Open the pull request" }]);
/** What the running job last said of itself (`readProgress`). */
export const liveProgress = (over = {}) => ({
  v: 1, startedAt: NOW - 14 * MIN, updatedAt: NOW - 9_000, ended: false, outcome: null, commentId: null, turn: 18, steps: 31, failed: 1, interrupted: 0, prior: null,
  running: [{ tool: "bash", since: NOW - 34_000 }],
  recent: [{ tool: "read", status: "ok", durationMs: 120, at: NOW - 90_000 }, { tool: "bash", status: "error", durationMs: 2_300, at: NOW - 60_000 }, { tool: "edit", status: "ok", durationMs: 40, at: NOW - 45_000 }],
  phase: { index: 2, done: null, total: null }, phases: STEPS.map((s) => s.name), note: "the old format stays behind a setting for one release",
  skillSteps: { skill: "frontend-fix", source: "repository", commit: "9c1e2f4".padEnd(40, "0"), reported: true, reached: [0, 1, 2], last: 2, steps: STEPS }, stepsLastTook: [61_000, 190_000, 240_000, null, 9_000], ...over,
});
/** The live facts of a job (`runLiveFacts`). */
export const liveFacts = (over = {}) => ({ target: TARGET, kind: "github", flow: "frontend-fix", backend: "podman", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 120, project: "web", host: "mini1", queue: "pi-jobs", queuedAt: iso(NOW - 16 * MIN), startedAt: iso(NOW - 14 * MIN), triggerIndex: 0, ...over });
const INBOX = Object.freeze({ found: true, steer: true, state: "active", open: true, entries: [{ id: "a1b2c3d4e5f60718293a4b5c6d7e8f90", mode: "steer", source: "console", state: "delivered", at: NOW - 70_000, bytes: 57, author: { kind: "operator", by: "ops" }, readAt: NOW - 52_000 }] });
/** What it has spent so far (`readRunSpent`), issue #1603. */
export const SPENT = Object.freeze({ at: NOW - 6_000, billedMicros: 420_000, planMicros: 0, atLeast: false, planAtLeast: false, capMicros: 5_000_000 });
const WORK = (over = {}) => endedWork({ item: ITEM, spentMicros: 0, runs: [], pr: null, checks: null, review: "none", ...over });

/** A run at work: no record, an active job, its progress and its transcript. `fleet` stands in for a reader. */
export const atWork = ({ fleet = {}, ...over } = {}) => ({
  id: LIVE_ID, record: null, state: { found: true, state: "active" }, work: { record: WORK() }, runLog: undefined,
  ...over,
  fleet: { ...(over.record ? {} : { runById: async () => ({ missing: true }) }), progress: async () => liveProgress(), runLiveFacts: async () => liveFacts(), transcriptMeta: async () => ({ exists: true, ended: false, outcome: null, length: 40, lastId: "1-0" }), inbox: async () => INBOX, toolLog: async () => ({ absent: true }), runSpent: async () => SPENT, ...fleet },
});

const waitRow = (over) => ({ jobId: LIVE_ID, queue: "pi-jobs", state: "delayed", bucket: "lock", why: null, known: true, dueAt: NOW + 5_000, queuedAt: NOW - 10 * MIN, recordedAt: NOW, untilAt: null, project: "web", projectFrom: "record", host: null, holder: null, endpoint: null, budgetWhy: null, trigger: null, attempt: null, attempts: null, attemptsMade: 0, stalled: 0, kind: "github", recovery: false, schedulerNext: false, item: ITEM, ...over });
/** A job in line, held as `row` says (`readWaiting`'s). */
export const inLine = (row, { fleet = {}, ...over } = {}) => atWork({
  state: { found: true, state: "delayed" }, ...over,
  fleet: { progress: async () => null, transcriptMeta: async () => ({ exists: false }), inbox: async () => ({ found: true, steer: true, state: "delayed", open: false, entries: [] }), runLiveFacts: async () => liveFacts({ host: null, backend: null, provider: null, model: null, maxTurns: null, startedAt: null }), waiting: async () => ({ at: NOW, rows: row === null ? [] : [waitRow(row)], scheduled: [], byBucket: {}, byQueue: [], truncated: false }), ...fleet },
});
export const LOCK_ROW = Object.freeze({ bucket: "lock", why: "lock-busy", lock: "staging-stack", holder: "gh-9a41", trigger: 0 });
export const SIGN_IN_ROW = Object.freeze({ bucket: "host", why: "mcp-sign-in-host", host: "mini2" });

/** A record of this run: an attempt that stopped before the run was over. */
export const stopped = (over = {}) => endedRecord({ jobId: LIVE_ID, target: TARGET, queuedAt: iso(NOW - 40 * MIN), startedAt: iso(NOW - 38 * MIN), endedAt: iso(NOW - 24 * MIN), artifacts: null, ...over });
const parked = (over = {}) => stopped({ reason: "awaiting-input", session: { resumed: false, reason: "absent", bytes: 41_200 }, ...over });
/** A run that asked. `later` is the run that came after it on its item, `pending` one in line there. */
export const asked = ({ record = parked(), later = null, fleet = {}, ...over } = {}) => ({
  id: LIVE_ID, record, state: { found: true, state: "completed" }, work: { record: WORK() }, children: later === null ? [] : [stopped({ jobId: later, startedAt: iso(NOW - 10 * MIN), endedAt: iso(NOW - 4 * MIN) })], ...over,
  fleet: { parkedAnswerCheck: async () => ({ ok: true }), pendingAnswer: async () => ({ jobId: null }), waiting: async () => ({ at: NOW, rows: [], scheduled: [], byBucket: {}, byQueue: [], truncated: false }), transcriptMeta: async () => ({ exists: true, ended: true, outcome: "completed", length: 40, lastId: "1-0" }), ...fleet },
});

const lost = (over = {}) => stopped({ outcome: "failed", reason: "recovery-enqueued", exitCode: null, checkpoints: { written: 3, failed: 1, skipped: 1 }, trigger: null, ...over });
/** A run whose host was lost: its recovery at work, or in line. */
export const recovering = ({ queued = false, fleet = {}, ...over } = {}) => ({
  id: LIVE_ID, record: lost(), state: { found: true, state: "failed", ...(queued ? { queuedAs: `${LIVE_ID}.r1` } : { continuesAs: `${LIVE_ID}.r1` }) }, work: { record: WORK() }, ...over,
  fleet: {
    progressOfRun: async (id) => (id === LIVE_ID ? { progress: null, continues: true, continuesAs: `${LIVE_ID}.r1` } : { progress: queued ? null : liveProgress({ startedAt: NOW - 8 * MIN, turn: 22, replayed: 2, interrupted: 1 }) }),
    runLiveFacts: async () => liveFacts(queued ? { host: "mini1", queuedAt: iso(NOW - 23 * MIN), startedAt: null } : { host: "mini1", queuedAt: iso(NOW - 23 * MIN), startedAt: iso(NOW - 8 * MIN) }),
    runTrigger: async () => ({ index: 0, name: "Fix frontend issues", type: "label", any: ["pi:frontend"], flow: "frontend-fix", recover: true }), inbox: async () => INBOX, ...fleet,
  },
});
/** The recovery itself, ended: what it went on from and what became of the calls that were open. */
const recovered = () => endedRecord({ jobId: `${LIVE_ID}.r1`, target: TARGET, recoveryOf: LIVE_ID, queuedAt: iso(NOW - 24 * MIN), startedAt: iso(NOW - 22 * MIN), endedAt: iso(NOW - 4 * MIN), recovered: { from: "live", n: 1, fromAttempt: 1, checkpointSeq: 3, orphans: 4, replayed: 2, interrupted: 1, notStarted: 1 }, checkpoints: { written: 5, failed: 0, skipped: 0 }, stalledRepick: true, artifacts: null });

/** Issue #1734: a run that build3 stopped at, and that went on there 42 minutes later; `back` its machine's row, `before` what the lost try's record holds. */
const TOKENS = { input: 21_000, output: 3_100, total: 24_100, calls: 12, cost: 0.31, rootTotal: 24_100, childTotal: 0, otherTotal: 0 };
const USAGE = { v: 1, models: [{ provider: "anthropic", model: "claude-sonnet-5-5", calls: 12, input: 21_000, output: 3_100, cacheRead: 0, cacheWrite: 0, cost: 0.31 }] };
export const cutShort = ({ back = { from: NOW - 64 * MIN, at: NOW - 22 * MIN }, before = {} } = {}) => ({
  id: `${LIVE_ID}.r1`, record: { ...recovered(), host: "build3" }, records: { [LIVE_ID]: lost({ host: "build3", tokens: TOKENS, usage: USAGE, startedAt: iso(NOW - 80 * MIN), endedAt: iso(NOW - 23 * MIN), ...before }) }, work: { record: WORK() },
  fleet: { snapshot: async () => ({ ...SNAPSHOT(), away: { rows: back === null ? [] : [{ name: "build3", at: NOW - 5_000, ageMs: 5_000, away: false, back, work: [{ jobId: `${LIVE_ID}.r1`, runId: LIVE_ID, was: true, what: "on", item: TARGET.replace(/^/, "github:"), project: "web", keptAt: NOW - 65 * MIN, by: null }] }] } }) },
});

/** A run refused before its container started. */
export const refusedRecord = (over = {}) => stopped({
  outcome: "policy", reason: "egress-proxy-missing", host: "build3", backend: "podman", budgetReserved: false, exitCode: null, startedAt: iso(NOW - 9 * MIN), endedAt: iso(NOW - 9 * MIN + 400), turns: null, tokens: null, usage: null, dollars: null, mainCredential: null, roleChoice: null, loaded: null, progress: null, skillSteps: null, resources: null, session: null, bundle: null, limits: null, size: null, ...over,
});
const SNAPSHOT = (host = "build3") => ({
  queue: {}, hostsReadAt: NOW, queueCounts: [{ queue: `pi-jobs@${host}`, counts: { waiting: 2, active: 1 } }], registryAt: NOW,
  hostBudgets: [{ name: host, queue: `pi-jobs@${host}`, ttlAgeMs: 20_000, backends: { floor: { egress: "required" } } }],
  doctor: { hosts: [{ name: host, queue: `pi-jobs@${host}`, at: NOW - 6 * MIN, ageMs: 6 * MIN, checks: [{ id: "egress.proxy", level: "fail", label: "The egress proxy is not running" }], counts: { ok: 30, warn: 0, fail: 1, note: 0 } }] },
});
export const refused = ({ record = refusedRecord(), fleet = {}, ...over } = {}) => ({
  id: LIVE_ID, record, state: { found: true, state: "failed" }, work: { record: WORK() }, ...over,
  fleet: { snapshot: async () => SNAPSHOT(), runsWindow: async () => ({ total: 40, byReason: { [record.reason]: 2 }, partial: false, truncated: false, floor: false }), rerunCheck: async () => ({ ok: true }), ...fleet },
});

// ---- a run whose sandbox waits for its answer (issue #1567) ---------------------------------------------------------------
export const PAUSED_Q = "5".repeat(64);
export const PAUSED_AT = NOW - 26 * MIN;
/** What its worker says of the wait (`pauseViewOf`'s, with the question's id). */
export const pauseOf = (over = {}) => ({ id: PAUSED_Q, generation: 1, state: "paused", live: true, runId: LIVE_ID, host: "mini1", since: PAUSED_AT, until: PAUSED_AT + 24 * HOUR, most: PAUSED_AT + 48 * HOUR, keep: true, lock: null, hold: null, why: null, moved: null, at: NOW - 5_000, ...over });
/** The question as its record says it (`fleet.question`), with its words where a load may hold them. */
export const pausedQuestion = (over = {}) => ({ id: PAUSED_Q, state: "open", mode: "fresh", cue: "decision", cueWords: "Needs a decision", options: "choice", choiceKeys: ["keep", "drop"], askCount: 1, generation: 1, askedRunId: LIVE_ID, askedAt: PAUSED_AT, firstAskedAt: PAUSED_AT, expiresAt: NOW + 29 * 24 * HOUR, runs: [], kind: "github", target: TARGET, flow: "frontend-fix", ...over });
const PAUSED_TEXT = "Keep the old date format behind a setting, or drop it?";
const PAUSED_CHOICES = [{ key: "keep", label: "Keep it, off by default" }, { key: "drop", label: "Drop it" }];
const PAUSED_REQUEST = { summary: "Every export writes ISO 8601 now. Two customers read the old format with a script.", recommendation: { choice: "keep", sure: "likely", why: "both scripts would break on the day it merges" }, effects: { keep: "Adds one setting and its test", drop: "Removes the formatter and its test" } };
/** A run at work whose sandbox waits: its job reads active, its worker writes its progress on, and no record says that it asked. */
export const pausedRun = (pause = pauseOf(), { question = pausedQuestion(), answering = null, fleet = {}, ...over } = {}) => atWork({
  ...over,
  fleet: {
    progress: async () => liveProgress({ startedAt: NOW - 42 * MIN, running: [{ tool: "ask_person", since: PAUSED_AT - 2_000 }], recent: [{ tool: "read", status: "ok", durationMs: 120, at: PAUSED_AT - 60_000 }] }),
    runLiveFacts: async () => liveFacts({ queuedAt: iso(NOW - 43 * MIN), startedAt: iso(NOW - 42 * MIN) }),
    questionPause: { ofRun: async (runId) => ({ pause: runId === pause?.runId ? pause : null }), read: async (id) => ({ pause: id === pause?.id ? pause : null }) },
    question: async (id, { withText = false } = {}) => (question === null ? { unreachable: true } : { question: id === question.id ? { ...question, ...(withText ? { text: PAUSED_TEXT, choices: PAUSED_CHOICES } : {}) } : null }),
    questionAnswering: async () => ({ jobId: answering, ...(answering === null ? {} : { by: "ops" }) }),
    requestTexts: async () => ({ texts: { [PAUSED_Q]: { text: PAUSED_TEXT, request: PAUSED_REQUEST } } }),
    questionChoices: async () => ({ choices: { [PAUSED_Q]: PAUSED_CHOICES } }),
    waiting: async () => ({ at: NOW, rows: [], scheduled: [], byBucket: {}, byQueue: [], truncated: false }),
    ...fleet,
  },
});
/** A run that ended asking, its sandbox closed or never paused: its record names the question, which is open. */
export const endedAsking = (state, why, { fleet = {}, ...over } = {}) => pausedRun(pauseOf({ state, why, live: false, until: null }), {
  record: parked({ question: { id: PAUSED_Q, generation: 1, role: "ask", mode: "fresh", cue: "decision" } }), state: { found: true, state: "completed" }, ...over,
  fleet: { progress: async () => null, transcriptMeta: async () => ({ exists: true, ended: true, outcome: "completed", length: 40, lastId: "1-0" }), inbox: async () => ({ found: true, steer: true, state: "completed", open: false, entries: [] }), ...fleet },
});

const LONG = Object.freeze({ repo: `acme/${"repository-with-a-long-name-".repeat(3)}x`, project: "project-with-a-long-name-of-32-ch", host: "a-host-with-a-name-of-sixty-four-characters-that-has-to-break-ok" });
const longRun = () => atWork({
  id: `gh-${"1b2c3d4e-5f60-4718-9a0b-c1d2e3f4a5b6"}-r2`,
  fleet: {
    runLiveFacts: async () => liveFacts({ target: `${LONG.repo}#1234`, project: LONG.project, host: LONG.host, flow: "f".repeat(64), provider: "openrouter", model: `model-${"x".repeat(80)}`, queue: `pi-jobs@${LONG.host}` }),
    workTitles: async (items) => ({ titles: Object.fromEntries(items.map((item) => [item, `${"A title without a space ".repeat(4)}${"y".repeat(70)}`])), openedBy: {} }),
    progress: async () => liveProgress({ running: [{ tool: `mcp__${"t".repeat(58)}`, since: NOW - 34_000 }], note: "n".repeat(190), skillSteps: null, phases: ["p".repeat(60), "q".repeat(60)], phase: { index: 0, done: 3, total: 900 } }),
  },
});

const draw = (world, role = "operator", more = {}) => () => drawEnded({ role, ...world(), ...more });

/** The page's data, and its panels as the stream sends them, for one world. */
export const liveData = (world, role = "operator", more = {}) => endedData({ role, ...world, ...more });
export const livePanels = (world, role = "operator", more = {}) => endedPanels({ role, ...world, ...more });

/** A run at work that has taken no step for two hours and ten minutes, and what keeps it going (issue #1634): a line on its page, no state of its own. */
export const noStepRun = () => atWork({ fleet: { progress: async () => liveProgress({ startedAt: NOW - 171 * MIN, running: [{ tool: "bash", since: NOW - 130 * MIN }], noStep: { since: NOW - 130 * MIN, by: ["network"] } }), runLiveFacts: async () => liveFacts({ queuedAt: iso(NOW - 173 * MIN), startedAt: iso(NOW - 171 * MIN) }) } });

/** Issue #1699: one that works for two hours, longer than any run like it, whose task had its one message. */
export const lateRun = (told = LATE.told) => atWork({
  taskTimes: taskTimesOf(NOW, { [ITEM]: { ...LATE, told } }),
  fleet: { runTimes: async () => RUNS_TOOK, runLiveFacts: async () => liveFacts({ queuedAt: iso(NOW - 121 * MIN), startedAt: iso(NOW - 120 * MIN) }), progress: async () => liveProgress({ startedAt: NOW - 120 * MIN }) },
});

/** Every state of the page, by the state table's id: what a test walks and what a golden draws. */
export const LIVE_WORLDS = Object.freeze({
  // With enough runs like it to say about when it is done (issue #1699); every other world here has none.
  working: () => atWork({ fleet: { runTimes: async () => RUNS_TOOK } }),
  quiet: () => atWork({ fleet: { progress: async () => liveProgress({ updatedAt: NOW - 11 * MIN, running: [{ tool: "bash", since: NOW - 12 * MIN }] }) } }),
  queued: () => inLine(LOCK_ROW),
  "queued-again": () => inLine({ bucket: "retry", why: "retry", attempt: 1, attempts: 3, attemptsMade: 1 }, { record: stopped({ outcome: "failed", reason: "container-infra-exit" }) }),
  "working-again": () => atWork({ record: stopped({ outcome: "failed", reason: "container-infra-exit" }) }),
  // Issue #1422: its machine lost it, so the queue calls it failed, and it runs once more when that machine is back.
  "waits-machine": () => atWork({ state: { found: true, state: "failed", machineWait: "waits" }, record: stopped({ outcome: "failed", reason: "container-detached", hostWait: "runtime-not-answering" }), fleet: { progress: async () => null, transcriptMeta: async () => ({ exists: true, ended: true, outcome: "failed", length: 40, lastId: "1-0" }), inbox: async () => ({ found: true, steer: true, state: "failed", open: false, entries: [] }) } }),
  // The queue has let go of the job and its last record is on its way: the one here is the try before it.
  "again-ended": () => atWork({ state: { found: true, state: "completed" }, record: stopped({ outcome: "failed", reason: "container-infra-exit" }), fleet: { progress: async () => liveProgress({ running: [], ended: true, outcome: "completed" }), transcriptMeta: async () => ({ exists: true, ended: true, outcome: "completed", length: 40, lastId: "1-0" }), runLiveFacts: async () => null, inbox: async () => ({ found: true, steer: true, state: "completed", open: false, entries: [] }) } }),
  // Issue #1567: its sandbox waits for an answer, in each way one can, and goes on with it.
  paused: () => pausedRun(),
  "paused-turn": () => pausedRun(pauseOf({ state: "turn" }), { answering: "gh-2f6b" }),
  "paused-line": () => pausedRun(pauseOf({ state: "turn", hold: "fleet" }), { answering: "gh-2f6b" }),
  "paused-lock": () => pausedRun(pauseOf({ state: "lock", keep: false, since: NOW - 3 * MIN, until: NOW + 12 * MIN, lock: { name: "staging-stack", waiting: 2 } })),
  "paused-asleep": () => pausedRun(pauseOf({ state: "asleep" })),
  "paused-sent": () => pausedRun(pauseOf(), { answering: "gh-2f6b" }),
  // Its question was withdrawn, or closed some other way, and its worker has not looked yet.
  "paused-ending": () => pausedRun(pauseOf(), { question: pausedQuestion({ state: "withdrawn" }) }),
  waking: () => pausedRun(pauseOf({ state: "waking", moved: 3 }), { question: pausedQuestion({ state: "claimed" }) }),
  recovering: () => recovering(),
  "recovery-queued": () => recovering({ queued: true }),
  asks: () => asked(),
  "asks-approval": () => asked({ record: parked({ reason: "awaiting-approval", approval: { requestId: "a".repeat(64), action: "budget-raise" } }) }),
  "asks-todo": () => asked({ record: parked({ question: { id: "f".repeat(32), generation: 1, role: "ask", mode: "fresh", cue: "action" } }) }),
  "asks-elsewhere": () => asked({ fleet: { parkedAnswerCheck: async () => ({ refusal: "this console cannot read the trigger the run came from" }) } }),
  "being-answered": () => asked({ fleet: { pendingAnswer: async () => ({ jobId: "gh-2f6b" }) } }),
  answered: () => asked({ later: "gh-2f6b" }),
  "asks-unknown": () => asked({ fleet: { runsPage: UNREAD } }),
  "asks-too-many": () => asked({ fleet: { pendingAnswer: async () => ({ unknown: true, tooMany: true }) } }),
  "queue-unread": () => asked({ fleet: { jobStatus: UNREAD } }),
  refused: () => refused(),
  cancelled: () => refused({ record: refusedRecord({ reason: "operator-cancel" }) }),
  unread: () => atWork({ state: { found: false }, fleet: { runById: UNREAD, progress: async () => null, transcriptMeta: async () => ({ exists: false }), runLiveFacts: async () => null } }),
  untold: () => atWork({ fleet: { inbox: UNREAD, runSpent: UNREAD,  jobStatus: UNREAD, progress: UNREAD, transcriptMeta: UNREAD, runLiveFacts: UNREAD } }),
  "ended-unread": () => atWork({ state: { found: true, state: "completed" }, fleet: { progress: async () => null, transcriptMeta: async () => ({ exists: false }), runLiveFacts: async () => null } }),
  unnamed: () => atWork({ state: { found: true, state: "resting" }, fleet: { progress: async () => null, transcriptMeta: async () => ({ exists: false }), runLiveFacts: async () => null } }),
});

export const RUN_LIVE_DRAW = Object.freeze({
  "run-live.operator": draw(LIVE_WORLDS.working),
  "run-live.viewer": draw(LIVE_WORLDS.working, "viewer"),
  "run-live-readonly.operator": draw(LIVE_WORLDS.working, "operator", { readOnly: true }),
  "run-live-late.operator": draw(() => lateRun()),
  "run-live-late.viewer": draw(() => lateRun(), "viewer"),
  // Nothing published yet: no progress, no transcript, no facts of the job.
  "run-live-empty.operator": draw(() => atWork({ work: { none: true }, fleet: { progress: async () => null, transcriptMeta: async () => ({ exists: false }), runLiveFacts: async () => null } })),
  "run-live-unread.operator": draw(() => atWork({ work: { unread: true }, fleet: { progress: UNREAD, transcriptMeta: UNREAD, runLiveFacts: UNREAD, inbox: UNREAD } })),
  "run-live-long-names.operator": draw(longRun),
  "run-live-quiet.operator": draw(LIVE_WORLDS.quiet),
  "run-live-quiet.viewer": draw(LIVE_WORLDS.quiet, "viewer"),
  "run-live-no-step.operator": draw(noStepRun),
  "run-live-no-step.viewer": draw(noStepRun, "viewer"),
  "run-live-lock.operator": draw(LIVE_WORLDS.queued),
  "run-live-lock.viewer": draw(LIVE_WORLDS.queued, "viewer"),
  "run-live-sign-in.operator": draw(() => inLine(SIGN_IN_ROW)),
  "run-live-queued-again.operator": draw(LIVE_WORLDS["queued-again"]),
  "run-live-waits-machine.operator": draw(LIVE_WORLDS["waits-machine"]),
  "run-live-waits-machine.viewer": draw(LIVE_WORLDS["waits-machine"], "viewer"),
  "run-live-working-again.operator": draw(LIVE_WORLDS["working-again"]),
  "run-live-again-ended.operator": draw(LIVE_WORLDS["again-ended"]),
  "run-live-paused.operator": draw(LIVE_WORLDS.paused),
  "run-live-paused.viewer": draw(LIVE_WORLDS.paused, "viewer"),
  "run-live-paused-readonly.operator": draw(LIVE_WORLDS.paused, "operator", { readOnly: true }),
  "run-live-paused-turn.operator": draw(LIVE_WORLDS["paused-turn"]),
  "run-live-paused-line.operator": draw(LIVE_WORLDS["paused-line"]),
  "run-live-paused-lock.operator": draw(LIVE_WORLDS["paused-lock"]),
  "run-live-paused-asleep.operator": draw(LIVE_WORLDS["paused-asleep"]),
  "run-live-paused-sent.operator": draw(LIVE_WORLDS["paused-sent"]),
  "run-live-paused-ending.operator": draw(LIVE_WORLDS["paused-ending"]),
  "run-live-paused-waking.operator": draw(LIVE_WORLDS.waking),
  "run-live-paused-woken.operator": draw(() => pausedRun(pauseOf({ state: "woken", live: false, until: null, moved: 3 }), { question: pausedQuestion({ state: "claimed" }), fleet: { progress: async () => liveProgress({ startedAt: NOW - 42 * MIN }) } })),
  "run-live-paused-unread.operator": draw(() => pausedRun(pauseOf(), { fleet: { questionPause: { ofRun: async () => ({ unread: true }), read: async () => ({ unread: true }) } } })),
  "run-live-paused-question-unread.operator": draw(() => pausedRun(pauseOf(), { fleet: { question: async () => ({ unreachable: "timeout" }) } })),
  // It ended asking: its sandbox waited as long as one may, closed for a job, or never could wait.
  "run-live-paused-over.operator": draw(() => endedAsking("closed", "time")),
  "run-live-paused-closed.operator": draw(() => endedAsking("closed", "memory")),
  "run-live-paused-none.operator": draw(() => endedAsking("none", "image")),
  "run-live-recovering.operator": draw(LIVE_WORLDS.recovering),
  "run-live-recovering.viewer": draw(LIVE_WORLDS.recovering, "viewer"),
  "run-live-recovery-queued.operator": draw(LIVE_WORLDS["recovery-queued"]),
  // The recovery's own page once it ended: which one it was, and what became of the calls that were open.
  "run-live-recovered.operator": draw(() => ({ id: `${LIVE_ID}.r1`, record: recovered(), records: { [LIVE_ID]: lost() }, work: { record: WORK() } })),
  // Issue #1734: its machine was away in between, which is known for a day, with what was paid before and after.
  "run-live-recovered-away.operator": draw(() => cutShort()),
  "run-live-recovered-away.viewer": draw(() => cutShort(), "viewer"),
  "run-live-being-answered.operator": draw(LIVE_WORLDS["being-answered"]),
  "run-live-answered.operator": draw(LIVE_WORLDS.answered),
  "run-live-answered.viewer": draw(LIVE_WORLDS.answered, "viewer"),
  "run-live-asks-unknown.operator": draw(LIVE_WORLDS["asks-unknown"]),
  "run-live-asks-too-many.operator": draw(LIVE_WORLDS["asks-too-many"]),
  "run-live-asks-elsewhere.operator": draw(LIVE_WORLDS["asks-elsewhere"]),
  "run-live-approval.operator": draw(LIVE_WORLDS["asks-approval"]),
  "run-live-queue-unread.operator": draw(LIVE_WORLDS["queue-unread"]),
  "run-live-refused.operator": draw(LIVE_WORLDS.refused),
  "run-live-refused-long-names.operator": draw(() => refused({ record: refusedRecord({ host: LONG.host }), fleet: { snapshot: async () => SNAPSHOT(LONG.host) } })),
  "run-live-refused.viewer": draw(LIVE_WORLDS.refused, "viewer"),
  "run-live-refused-readonly.operator": draw(LIVE_WORLDS.refused, "operator", { readOnly: true }),
  // Issue #1264: refused for a sign-in no host has; and one whose re-run the planner refuses.
  // Issue #1361: a model its sign-in does not offer, named, with the role it came from.
  "run-live-refused-model.operator": draw(() => refused({ record: refusedRecord({ reason: "auth-model-not-offered", provider: "openai", model: "gpt-5-nano", modelRole: "editor" }) })),
  "run-live-refused-sign-in.operator": draw(() => refused({ record: refusedRecord({ reason: "mcp-sign-in-needed" }), fleet: { rerunCheck: async () => ({ refusal: "its job is no longer kept, so there is nothing to run again" }) } })),
  "run-live-not-told.operator": draw(LIVE_WORLDS.untold),
  "run-live-record-unread.operator": draw(LIVE_WORLDS.unread),
});
