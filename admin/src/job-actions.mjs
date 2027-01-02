import { loginsRowDigest, mergePolicyDigest } from "@edgehero/pi-dispatch/merge-policy";
import { makeTouchStore, touchScopeOf } from "@edgehero/pi-dispatch/touch-state";
import { validLocalEvent } from "@edgehero/pi-dispatch/local-event";
import { makeLocalEventStore } from "@edgehero/pi-dispatch/local-event-store";
import { trackTouchAction } from "@edgehero/pi-dispatch/touch-outbox";
/**
 * The job actions the operator console adds to what the `/dispatch` TUI and the tools can do (issue #642): retry and
 * remove a failed job, the same in bulk, re-run a finished run, and answer a parked run from the browser.
 *
 * Reached through `read-model.mjs`, which re-exports every name here, so "the read model is the admin's one data-access
 * surface" stays true for every caller; this file exists only because that one had grown past the point where a new
 * family of functions could be reviewed inside it. Issue #646 adds one more: a message into a running,
 * steer-armed job (`planSteer`/`enqueueSteer`) and taking one back (`planSteerWithdraw`/`withdrawSteerMessage`).
 * Issue #737 adds cancelling a queued job that never started (`planCancelQueued`/`cancelQueuedJob`).
 *
 * THE SHAPE OF EVERY ACTION. A PLAN, then an APPLY, so the console can show an operator exactly what will happen before
 * they confirm, and bind its ticket to it:
 *   - a plan is free and writes nothing: `{ plan }` or `{ refusal }`, the refusal naming why in words an operator can act
 *     on (expired data, a `/command` run, a run that is not parked, ...);
 *   - the apply re-checks what can have changed since (a failed job's attempt count and finish time, a folder's tree)
 *     and refuses "it changed since the preview" rather than acting on something the operator did not see.
 *
 * REUSE, NEVER RE-DERIVE (this package's rule): the queue's own producers (`enqueueLocalJobReporting`,
 * `enqueueTriggerRunReporting`, `enqueueForgeJob`), the worker's cron loader (`loadSchedules`), the receiver's routing
 * rule (`jobNeeds`/`routeForgeJob`, capabilities.mjs, which `receiver/src/route.mjs` also calls), the worker's reserve
 * rule (`estimateReserve`) and the console answer's bound (`boundAnswerText`). Nothing here spells a key, a job id or a
 * routing decision of its own.
 */

import * as nodeFs from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { parseConnection, makeRedisClient, VALKEY_COMMAND_TIMEOUT_MS } from "@edgehero/pi-dispatch/connection";
import { makeAnswerDraftStore } from "@edgehero/pi-dispatch/answerer";
import { approvalConfigDigest, approvalReply, makeCheckApprovalPolicy } from "@edgehero/pi-dispatch/approval-policy";
import { approvalPolicyOf, endChangedApproval, judgeApprovalEnd } from "@edgehero/pi-dispatch/approval-runtime";
import { answerFirstText, makeApprovalFirst } from "@edgehero/pi-dispatch/approval-first";
import { approvalChoicesOf, approvalTakenBy, makeApprovalStore } from "@edgehero/pi-dispatch/approval-state";
import { makeProtectedChangeStore } from "@edgehero/pi-dispatch/protected-change-store";
import { QUESTION_CHOICE_KEY_RE } from "@edgehero/pi-dispatch/question-contract";
import { takeCouncilOver } from "@edgehero/pi-dispatch/council-end";
import { councilCounts } from "@edgehero/pi-dispatch/council-count";
import { makeCouncilStore } from "@edgehero/pi-dispatch/council-record";
import { RUN_ASKS_TEXT, makeQuestionPauseStore, runAsks } from "@edgehero/pi-dispatch/question-pause";
import { requestStepDo } from "@edgehero/pi-dispatch/request-contract";
import { askStands, goesOnFrom, makeQuestionStore, questionAskerOf, questionChoicesOf, questionRequestOf, questionReturnedOf, questionStateForRun, questionTodoOf, stepsStand } from "@edgehero/pi-dispatch/question-record";
import { ownWordsIn, questionSetOf, setAnswerOf, setAnswerSaid } from "@edgehero/pi-dispatch/question-set";
import { isTodo, normalizeTodoReport, TODO_HOLD_KINDS, TODO_HOLD_MAX_MS, TODO_HOLD_NOTE_MAX, TODO_NOTE_MAX, TODO_REFERENCE_MAX, todoDayMs, todoDayOf, todoHoldNote, todoHoldProblem, todoHoldStands, todoRecordHeld, todoReportText, todoWay, todoUnseen } from "@edgehero/pi-dispatch/question-todo";
import { settledEntries } from "@edgehero/pi-dispatch/settled";
import { questionRecordOf } from "@edgehero/pi-dispatch/run-history";
import { readCheckpointPointer, removeCheckpointPointer } from "@edgehero/pi-dispatch/run-checkpoint";
import { DEFAULT_AGENT } from "@edgehero/pi-dispatch/agents";
import { lifecycleAdmittedFields, lifecycleFollows, lifecycleJobFields } from "@edgehero/pi-dispatch/lifecycle-feed";
import { drawnFrom, otherAgentOf, piDrawsFrom, piGoesOnRefusal } from "./run-agent.mjs";
import { QUEUE, makeQueue, closeWithin, consoleQueueConnection, enqueueForgeJob, enqueueLateForgeJob, enqueueLocalJobReporting, enqueueTriggerRunReporting, forgeDeliveryJobId, hostQueueName, swallowedRunSentence } from "@edgehero/pi-dispatch/queue";
import { jobNeeds, loginWishes, routeForgeJob } from "@edgehero/pi-dispatch/capabilities";
import { loadSchedules } from "@edgehero/pi-dispatch/schedules";
import { jobLockFields, asWritten, entriesAsWritten, isOff, parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { makeCheckQuestionPolicy, withTriggerNow } from "@edgehero/pi-dispatch/pickup-file-gates";
import { entryTypeMatches, forgeTriggerMismatch, queuedByOf } from "@edgehero/pi-dispatch/trigger-identity";
import { COMMENT_DELIVERY, laneFlowOf } from "@edgehero/pi-dispatch/new-task-job";
import { targetFor } from "@edgehero/pi-dispatch/run-history";
import { workItemOf } from "@edgehero/pi-dispatch/work-record";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { mergeRuns, readMirroredRuns } from "@edgehero/pi-dispatch/run-mirror";
import { CHANGES_NOT_KNOWN, gitDirty, localRepoProblem } from "@edgehero/pi-dispatch/git-dirty";
import { folderTaskOfJob, localItemOfRecord, localShort } from "@edgehero/pi-dispatch/local-item";
import { canonicalJson } from "@edgehero/pi-dispatch/priorities";
import { billsNothing, estimateReserve } from "@edgehero/pi-dispatch/reserve-estimate";
import { boundAnswerText, consoleAnswerBy, consoleDraftOf, consoleForOf, consoleQuestionOf, PANEL_ANSWER_BY, signerOf } from "@edgehero/pi-dispatch/console-answer";
import { giveAway, givenAwayKey, recoveryClaimKey, runIdOf } from "@edgehero/pi-dispatch/recovery-queue";
import * as steerInbox from "@edgehero/pi-dispatch/steer-inbox";
import { parkedVerdictOf, QUEUED_STATES } from "@edgehero/pi-dispatch/chat-mode";
import { carriedQuestion, carriedQuestionEnds, removeQueuedJob } from "@edgehero/pi-dispatch/cancel-state";
import { HOST_FAULT_CAUSES, cancelLost, lostJobsOf, lostWaitOf } from "@edgehero/pi-dispatch/host-lost";
import { identityForModelSelection, keepModelSelection } from "@edgehero/pi-dispatch/model-selection-state";
import { keepModelAttempt, modelAttemptIdOf } from "@edgehero/pi-dispatch/model-attempts";
import { jobKey, START_NOW_TTL_MS, startNowKey, startNowValue } from "@edgehero/pi-dispatch/wait-state";
import { afterMs, waitLabel, waitProfileNames } from "@edgehero/pi-dispatch/wait-for";
import { planFolderAnswer, sentAgainFrom, writeFolderAnswer } from "./folder-question.mjs";
import { FOLDER_CHANGE_READ_MS, FOLDER_LOOK_EXACT_MS } from "@edgehero/pi-dispatch/folder-changes";
import { readTodoPhoto, TODO_PHOTO_REFUSALS } from "@edgehero/pi-dispatch/todo-photo";
import { HELD_CHANGE_WHYS, HELD_CHECK_KEEP, heldChangeOf, heldChangeRefusal } from "./held-change.mjs";
import { OTHER_MODEL_REFUSALS, OTHER_MODEL_WHYS, otherModelOf } from "./other-model.mjs";
import { DEFER_MODEL_REF_RE } from "@edgehero/pi-dispatch/defer-reasons";
import { loginCooldownsKey, modelCooldownKey, readCooldownRows } from "@edgehero/pi-dispatch/model-cooldowns";
import { releaseCooldownJobs } from "@edgehero/pi-dispatch/pause-release";
import { MANUAL_JOB_PREFIX, QUEUE_KEY, SCHEDULER_ID_RE, SCHEDULER_JOB_PREFIX, cronRunOf, isSchedulerNext, leftBehind, queueKeyOf } from "@edgehero/pi-dispatch/bullmq-internals";
import { councilAhead, councilStands } from "./council-view.mjs";
import { scrubControls } from "./panel.mjs";
import { activeJobOfRun, laterTryWorks, liveJobsOfRun, makeLocalRunIndex, PENDING_SCAN_BUDGET, QUEUE_CLOSE_TIMEOUT_MS, readFleetQueues, readPendingAnswer, readPendingQuestionAnswer, readProgress, readRunById, readWaitingRow, RUN_RECORD_UNREAD, targetKeyOf, WAITING_STATES, writeTracking } from "./read-model.mjs";
import { RECORD_REASON_RE, recordReason } from "./words.mjs";
import { fromNewerRelease, shownRecord } from "./newer-release.mjs";
import { jobDataNewer } from "@edgehero/pi-dispatch/job-data-version";
import { FORGE_JOB_RETENTION_DAYS, FORGE_JOB_RETENTION_MS, LOCAL_JOB_KEPT_COMPLETED_S, LOCAL_JOB_KEPT_FAILED_S } from "@edgehero/pi-dispatch/retention";
import { basename } from "node:path";
import { FILE_WORDS, fileCaseOfError, fileErrnoOf } from "./file-case.mjs";
import { neverInContainer } from "./loaded-words.mjs";
import { askedLogins, loginsAskedOf } from "@edgehero/pi-dispatch/login-choice";
import { askedOnlyLogins, onlyLoginsAskedOf } from "@edgehero/pi-dispatch/login-limits";
import { creditLoginIn, keepLoginPin, readLoginPin } from "@edgehero/pi-dispatch/login-pins";

/** The most jobs one bulk action names, and so the most one preview lists (issue #642). */
export const BULK_MAX = 100;

/** The most failed jobs a list of them names (issue #1885): ten bulk actions' worth, so a clean-up sees past the newest hundred. */
export const FAILED_LIST_MAX = 1000;

/** How many failed jobs a bulk plan examines per queue at most, so a deployment with a huge failed set stays bounded. */
export const FAILED_EXAMINE_MAX = 2000;
const FAILED_PAGE = 200;

/**
 * How long a failed-job preview's reads may take in all (issue #842). Larger than a one-job plan's (`timeoutMs`): with a
 * repository filter it may page `FAILED_EXAMINE_MAX` jobs out of every queue, which a healthy deployment takes seconds
 * over. The same ten seconds the fleet snapshot's previews wait.
 */
export const FAILED_PLAN_TIMEOUT_MS = 10_000;

/**
 * How long a steer preview's reads (the job, its state, its inbox) may take in all (issue #842): each is one small
 * read, so this is the command bound of the clients they go through.
 */
export const STEER_PLAN_TIMEOUT_MS = VALKEY_COMMAND_TIMEOUT_MS;

/**
 * How long a failed-job confirm's reads of one job (the lookup and its state) may take before its write (issue #842).
 * Past the queue client's command bound on purpose: a read that was sent ends at that bound by itself, and this decides
 * only a queue that is not connected yet.
 */
export const CONFIRM_READ_TIMEOUT_MS = VALKEY_COMMAND_TIMEOUT_MS + 1_000;

/**
 * How long the preview of a paid start (a re-run, a parked answer, Fire now) may take in all (issue #961): its reads
 * have a bound each, and a queue built while Valkey takes connections and answers none takes over half a minute to give
 * up, so the preview is one step with this end (`planCancelQueued`'s pattern).
 */
export const PAID_PLAN_TIMEOUT_MS = CONFIRM_READ_TIMEOUT_MS;

/** The newest runs a parked-answer plan reads to judge "already answered": the fleet reader's wide window. */
const ANSWERED_WINDOW = 1000;

/** How a job id is spelled in a run record and a queue (read-model's RUN_ID_RE). */
const JOB_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/;

// `COMMENT_DELIVERY` (issue #642) is a comment delivery as each forge's receiver arm spells it in `trigger`. The receiver's own tests pin
// these words (filter*.test.mjs); admin/test/job-actions.test.mjs builds a receiver reply and a console one for the same issue and
// compares them field for field, which is what holds that table to the filters.
/**
 * The association a console answer carries on GitHub. The receiver admits a comment only from OWNER, MEMBER or
 * COLLABORATOR (its comment gate), and an operator holding a console token is the deployment's own authority, the
 * strongest of the three; who it really was rides beside it as `console.by` and in the trail comment the worker posts.
 */
const CONSOLE_ASSOCIATION = "OWNER";

/** A fresh delivery id for a job the console makes: never a forge's, so `forgeDeliveryJobId` cannot collide with one. */
function consoleDeliveryId(random = randomBytes) {
  return `console-${random(8).toString("hex")}`;
}

/**
 * Open the fleet's queues lazily over one discovery (`readFleetQueues`: the live registry unioned with the queues that
 * exist, the kill switch's set). `find(jobId)` asks each queue in turn, the first that knows the id owning it, as
 * `pi-dispatch cancel` does: ids are unique across queues by construction. `close()` closes every queue opened since the
 * last `close()`, all at once, and resolves once each has settled (never rejects). BullMQ's close QUITs each connection
 * and waits for the answer, which a Valkey that stopped answering on an open socket never sends, so each close has
 * `QUEUE_CLOSE_TIMEOUT_MS` and its connection is dropped past it (`closeWithin`, issue #842); a caller that owes its
 * answer within a bound starts the close and does not wait on it even so.
 *
 * Every queue is the console's bounded kind (`consoleQueueConnection`): a command a Valkey took and never answered ends
 * at the bound, with `valkeyMayStillRun` on its error. A READ's error carries that mark as a write's does, so only the
 * step that writes may read it as "may or may not have been made".
 */
async function openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly = false }) {
  const { names, blind, blindPartial, hosts, incomplete } = await readFleetQueues({ url, redisFn, timeoutMs, ...(readOnly ? { prune: false } : {}) });
  const opened = new Map();
  const queueOf = (name) => {
    if (!opened.has(name)) opened.set(name, queueFn(consoleQueueConnection(url, parseConnectionFn), { name, ...(readOnly ? { metaWrite: false } : {}) }));
    return opened.get(name);
  };
  return {
    names,
    blind,
    // Whether `blind` is a registry read in part (issue #1062): some host rows not read in time, the rest read.
    blindPartial: blindPartial === true,
    // Whether the keyspace scan behind `names` did not finish (`readFleetQueues`): a host queue may be missing from them.
    incomplete: incomplete ?? null,
    hosts,
    queueOf,
    // `getJob` by id, never a scan of a listing, so a job is found however far down its queue's failed set it sits (the
    // bulk preview's newest-100 window bounds what a PREVIEW lists, never what an id can act on). `hint` (a fleet
    // queue, e.g. the preview's `queue`) is asked first; the rest follow, so a stale hint costs a lookup, not a miss.
    async find(jobId, hint = null) {
      const order = typeof hint === "string" && names.includes(hint) ? [hint, ...names.filter((n) => n !== hint)] : names;
      for (const name of order) {
        const job = await queueOf(name).getJob(jobId);
        if (job && !leftBehind(job)) return { job, queue: name };
      }
      return null;
    },
    close() {
      const queues = [...opened.values()];
      opened.clear();
      return Promise.all(queues.map((q) => closeWithin(q, QUEUE_CLOSE_TIMEOUT_MS)));
    },
  };
}

/**
 * The words for a job no fleet queue knows, naming a blind registry when there is one, or one read in part (issue
 * #1062, `blindPartial`). The registry read's own error is never in them: it is a client's, which can name a host, and
 * this sentence reaches a page and the audit.
 */
function notInFleet(jobId, fleet, action = null) {
  const blind = !fleet.blind ? "" : fleet.blindPartial ? " (the host registry was read in part; a host whose row was not read may still hold it)" : " (the host registry could not be read; a host that is not registered may still hold it)";
  if (action !== null) return `${action}: no job in ${fleet.names.length} ${fleet.names.length === 1 ? "queue" : "queues"}${blind}; job ${jobId}`;
  return `no job ${jobId} in ${fleet.names.length} ${fleet.names.length === 1 ? "queue" : "queues"}${blind}`;
}

/** A failed job's identity for a preview and a re-check: the attempts made and the finish instant. */
function failedFingerprint(job) {
  return { attemptsMade: Number.isInteger(job?.attemptsMade) ? job.attemptsMade : 0, finishedOn: Number.isFinite(job?.finishedOn) ? job.finishedOn : null };
}

/**
 * What a job that goes on with the run `runId` holds (issue #1606): that run's own login and payer (login-pins.mjs), so one that ran on an
 * included credit holds nothing in the dollar windows. A pin that could not be read leaves it unknown.
 */
async function continuedReserve(redis, runId, job, { timeoutMs, forge = null, ...inputs }) {
  const pin = runId === null ? null : await within(readLoginPin(redis, runId), timeoutMs, () => ({ invalid: true })).catch(() => ({ invalid: true }));
  if (pin?.newer || pin?.invalid) return { unknown: true };
  const paid = creditLoginIn(pin);
  const held = estimateReserve({ ...job, kind: job?.kind ?? forge ?? "local" }, { ...inputs, ...(paid === null ? {} : { onCredit: paid.login }) });
  // Issue #1736: with no limit at all a subscription's run and a paid one hold the same nothing, so which it is is said beside it. What this
  // run is held to decides it: the machines together may have a login that this one, whose key paid, never goes on. A login no container of it was
  // asked for on (`payers` leaves it out) is undecided: the next run may take its credit.
  const plan = new Set([...(inputs.notional ?? [])].filter((provider) => typeof pin?.logins[provider] === "string" && (pin.payers === undefined || pin.payers[provider] === "plan") && !(pin.extra ?? []).includes(provider)));
  return paid === null && billsNothing({ ...job, kind: job?.kind ?? forge ?? "local" }, { ...inputs, notional: plan }) ? { ...held, billsNothing: true } : held;
}

/** `targetFor` that never throws (a hand-built queue entry with no kind has none). */
function targetOf(data) {
  try {
    return targetFor(data?.kind, data ?? {});
  } catch {
    return null;
  }
}

/**
 * Re-check one failed job against its preview and act on it: the shared body of the single and bulk actions. `found` is
 * `fleet.find`'s answer and `state` the job's state as `failedBulk` read it. A state that could not be read never gets
 * here (issue #842): it used to read as "unknown", which answered "it is unknown now, not failed; it changed since the
 * preview" of a job nothing was known about. Refuses unless the job is still `failed` with the previewed `attemptsMade` and `finishedOn`
 * ("it changed since the preview": retried, removed, or failed again since).
 */
async function actOnFailed(found, state, jobId, expect, act) {
  if (!found) return { invalid: `Nothing was done: it changed since the preview (it was removed or retried and finished); job ${jobId}` };
  if (state !== "failed") return { invalid: `Nothing was done: it is ${state} now, not failed; it changed since the preview; job ${jobId}` };
  const now = failedFingerprint(found.job);
  if (now.attemptsMade !== expect.attemptsMade || now.finishedOn !== expect.finishedOn) {
    return { invalid: `Nothing was done: it failed again since the preview (it changed since the preview); look again; job ${jobId}` };
  }
  const result = await act(found.job);
  if (result?.invalid) return result;
  return { ok: true, jobId, queue: found.queue, ...(result?.touchWarning ? { touchWarning: result.touchWarning } : {}) };
}

/** The `expect` a retry or remove must carry, or the refusal for one that does not. */
function expectProblem(expect) {
  if (expect === null || typeof expect !== "object") return "the preview's attemptsMade and finishedOn are required";
  if (!Number.isInteger(expect.attemptsMade) || expect.attemptsMade < 0) return "expect.attemptsMade must be a non-negative integer";
  if (expect.finishedOn !== null && !Number.isFinite(expect.finishedOn)) return "expect.finishedOn must be a number or null";
  return null;
}

/**
 * Retry ONE failed job (issue #642), wherever in the fleet it is: BullMQ's own `job.retry()`, which moves it back to
 * waiting, so the worker runs it again with every pre-spend gate (it is a paid action, and the console says so). The job
 * KEEPS the attempts it made: bullmq 5.80.4's `reprocessJob` drops `atm` only when asked to (`resetAttemptsMade`), and
 * this asks for nothing. That is why a retried job is never one `cancel-queued` removes (`planCancelQueued` refuses a job
 * that has made an attempt), and why Retry's Undo is a sentence rather than an action (issue #737).
 * `expect` is `{ attemptsMade, finishedOn }` from the preview. Returns `{ ok: true, jobId, queue }`,
 * `{ invalid }` (not found, not failed, changed since the preview), or `{ unreachable }`.
 *
 * The residual, stated: between the re-check and the call, the job can only leave `failed` by another operator's
 * retry or remove, and BullMQ's retry itself refuses a job no longer in the failed set (its Lua checks), which comes back
 * as `{ unreachable }` with BullMQ's words.
 *
 * Found by id with `getJob` on every fleet queue, `queue` (the preview's, optional) first: a job far below the bulk
 * preview's newest-100 window is still found and acted on.
 *
 * The job's model attempt key (issue #812) keeps no expiry after the retry: `retryKeepingAttempt`.
 *
 * `lifecycleFeed` (issue #1780) is the surface's job lifecycle feed, which gets a `deferred` line (`why` `retry`) once Valkey
 * took the retry: until a worker picks the job up, its `ended` line would be the newest one. None after an answer that was
 * lost, since whether the job goes on is then not known.
 */
export async function retryFailedJob({ url, jobId, expect, queue = null, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, readTimeoutMs = CONFIRM_READ_TIMEOUT_MS, touchStore = null, touchOutbox = null, now = Date.now, lifecycleFeed = null } = {}) {
  return (await failedBulk({ url, jobs: [{ jobId, ...(expect ?? {}), queue, expectGiven: expect }], redisFn, queueFn, parseConnectionFn, timeoutMs, readTimeoutMs, touchStore, touchOutbox, now, touchCause: "rerun", what: "retry", act: (job, redis) => retryKeepingAttempt(job, redis, timeoutMs, lifecycleFeed) })).single;
}

/**
 * BullMQ's retry of a failed job, then its model attempt key kept (issue #812, worker model-attempts.mjs). The failure
 * gave the key an expiry (`MODEL_ATTEMPT_FINISHED_TTL_MS`), and only the processor's next model selection writes it
 * again without one; until then the retried job can wait for any time (a paused queue or pause window, a busy scope, a
 * hold for a newer release), and a key that expired meanwhile refuses it `model-failover-no-candidate`. So the expiry is
 * taken off (`PERSIST`, bounded by `timeoutMs`, never a throw) once BullMQ has put the job back, never before: a retry
 * BullMQ refuses leaves the failed job's key to its expiry. The id is the processor's, the job's queue name and id. The
 * client is the job's queue's own, the one the retry was sent on, so the `PERSIST` follows it. The residuals, stated: a
 * `PERSIST` that fails leaves the expiry, as before this; one the processor's selection beats is a no-op (that write
 * already kept none); and a job that ran and finished inside the one round trip between the two is left without the
 * expiry its finish gave it.
 */
export const LOCAL_EVENT_RETRY_REFUSAL = "A finished local event generation cannot be retried. Wait for a fresh matching forge event or use a reviewed cron fallback.";

async function retryKeepingAttempt(job, redis, timeoutMs, lifecycleFeed = null) {
  // The notice that wakes a dated request is no request, and the feed follows none of its course.
  const say = lifecycleFollows(job.data) ? lifecycleFeed?.mark?.() : null;
  await job.retry("failed");
  // Issue #1780: first of all, so a worker that has the job already has written as little as can be.
  say?.("deferred", { jobId: job.id, why: "retry", until: null, ...lifecycleJobFields(job.data) });
  // Issue #1605: the logins it ran on are kept with it, so the retry goes on with them.
  await keepLoginPin(redis, job.id, timeoutMs);
  if (typeof job?.queueName !== "string" || job.queueName === "") return;
  await keepModelAttempt(redis, modelAttemptIdOf(job.queueName, job.id), timeoutMs);
  const selectionId = identityForModelSelection(job, { queueName: job.queueName });
  if (selectionId !== null) {
    // The retry is already queued. Keeping evidence is best effort as for the legacy attempt key;
    // missing evidence still refuses at pickup, it never authorizes another draw.
    await within(keepModelSelection(redis, selectionId).catch(() => false), timeoutMs, () => false);
  }
}

/**
 * Remove ONE failed job (issue #642): BullMQ's `job.remove()`, after the same re-check as `retryFailedJob`. The run
 * records its attempts wrote stay (INT-RUN-HISTORY-FILE-CONTRACT: a record is a terminal state, and removing the queue's
 * copy does not unmake it). Returns `retryFailedJob`'s shapes.
 *
 * The residual, stated: `remove` does not check the state itself, so a retry by another session in the microseconds
 * between the re-check and the call would be removed as waiting. Two sessions acting on one job at once is the case,
 * and the audit log names both.
 */
export async function removeFailedJob({ url, jobId, expect, queue = null, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, readTimeoutMs = CONFIRM_READ_TIMEOUT_MS, localEventStoreFn = makeLocalEventStore } = {}) {
  return (await failedBulk({ url, jobs: [{ jobId, ...(expect ?? {}), queue, expectGiven: expect }], redisFn, queueFn, parseConnectionFn, timeoutMs, readTimeoutMs, what: "removal", act: (job, redis) => removeFailedSettled(job, redis, timeoutMs, localEventStoreFn) })).single;
}

/** The reconciler needs the terminal queue entry until its generation is settled. Deleting first strands an active
 * signal as a missing queue job. Settlement is idempotent by generation; an uncertain reply leaves the entry for the
 * reconciler or another removal, and reports that the successor may already have been released. */
async function removeFailedSettled(job, redis, timeoutMs, localEventStoreFn) {
  const meta = job.data?.localEvent;
  if (meta === undefined) return job.remove();
  if (!validLocalEvent(meta)) return { invalid: "The local event identity is unreadable; reconcile its signal state before removing the failed job." };
  if (!redis) return { invalid: "The local event signal store is unavailable; the failed job was kept. Try again when Valkey is reachable." };
  let settled;
  try {
    settled = await within(Promise.resolve().then(() => localEventStoreFn({ redis }).finish(meta, { discard: meta.once === true })), timeoutMs, () => null);
  } catch {
    settled = null;
  }
  if (settled?.ok !== true && settled?.stale !== true) return { invalid: jobLast("signal settlement is unconfirmed; failed job kept; its successor may be ready; try removal again", job.id), partial: true };
  try {
    const removed = await within(Promise.resolve().then(() => job.remove()).then(() => true), timeoutMs, () => false);
    if (removed) return;
  } catch {
    // Settlement has already changed state, even when the queue's removal did not answer.
  }
  return { invalid: jobLast("signal settled; queue removal is unconfirmed; look at the fleet and try removal again", job.id), partial: true };
}

/**
 * Retry every job a bulk preview listed (issue #642): `jobs` is `planFailedBulk`'s list (`[{ jobId, attemptsMade,
 * finishedOn }]`, at most `BULK_MAX`). Each is re-checked and acted on alone, so one that changed is refused and the rest
 * still go: `{ results: [{ jobId, ok: true, queue } | { jobId, invalid }] }`, in the list's order, or `{ invalid }` for a
 * list that is not one, or `{ unreachable }` when the fleet could not be read at all.
 */
export async function retryFailedJobs({ url, jobs, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, readTimeoutMs = CONFIRM_READ_TIMEOUT_MS, touchStore = null, touchOutbox = null, now = Date.now, lifecycleFeed = null } = {}) {
  return bulkOf(await failedBulk({ url, jobs: listOf(jobs), redisFn, queueFn, parseConnectionFn, timeoutMs, readTimeoutMs, touchStore, touchOutbox, now, touchCause: "rerun", what: "retry", act: (job, redis) => retryKeepingAttempt(job, redis, timeoutMs, lifecycleFeed) }));
}

/** Remove every job a bulk preview listed (issue #642), `retryFailedJobs`' shapes and per-job re-check. */
export async function removeFailedJobs({ url, jobs, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, readTimeoutMs = CONFIRM_READ_TIMEOUT_MS, localEventStoreFn = makeLocalEventStore } = {}) {
  return bulkOf(await failedBulk({ url, jobs: listOf(jobs), redisFn, queueFn, parseConnectionFn, timeoutMs, readTimeoutMs, what: "removal", act: (job, redis) => removeFailedSettled(job, redis, timeoutMs, localEventStoreFn) }));
}

/** A bulk list as `failedBulk` takes it, every entry's expect given; a non-array or an oversized one is refused there. */
function listOf(jobs) {
  if (!Array.isArray(jobs)) return null;
  return jobs.map((j) => ({ jobId: j?.jobId, attemptsMade: j?.attemptsMade, finishedOn: j?.finishedOn, queue: j?.queue ?? null, expectGiven: j }));
}

function bulkOf(res) {
  if (res.invalid || res.unreachable) return res.invalid ? { invalid: res.invalid } : { unreachable: res.unreachable };
  return { results: res.results };
}

/**
 * A failed job's retry or removal (`what`) that was sent and not answered within the queue client's bound (issue #842):
 * Valkey may run it when it wakes, or ran it before its answer was lost, so `partial`, the outcome first and the id last,
 * and never the client's own words.
 */
export const failedActUnconfirmed = (what, jobId) => ({ invalid: jobLast(`the ${what} may or may not have been made: Valkey took it and did not answer within the bound; look at the fleet once Valkey answers`, jobId), partial: true });

/** A bulk list's job that was left alone because Valkey stopped answering at a job before it (issue #842). */
export const failedActNotTried = (jobId) => ({ jobId, invalid: jobLast("not tried: Valkey stopped answering at an earlier job of this action, so this one was left alone; nothing was changed for it", jobId) });

/** Whether `err` is an answer Valkey never gave: the bounded client's timeout, or a command lost on its connection. */
const answerLost = (err) => err?.valkeyMayStillRun === true || err?.code === "ETIMEDOUT";

/**
 * The one body behind the four failed-job actions: one fleet discovery, one re-check and one act per job, every queue
 * closed after. `single` is the first result for the single-job spellings. Retries and local event removals receive
 * the job's queue's client beside the job.
 *
 * No timer of its own around the write (issue #842): the queues' clients bound each command, and a timer that fired
 * first could only say less. A job whose answer was lost says which step lost it: a read before the act changed
 * nothing (`unreachable`), the act itself may or may not have been made (`failedActUnconfirmed`). Either way the list
 * STOPS there and the rest is reported not tried: on a Valkey that stopped answering every further job would wait out
 * the same bound, and each one sent is one more change that may land unobserved when it wakes.
 */
async function failedBulk({ url, jobs, redisFn, queueFn, parseConnectionFn, timeoutMs, readTimeoutMs = CONFIRM_READ_TIMEOUT_MS, act, what = "change", touchCause = null, touchStore = null, touchOutbox = null, now = Date.now }) {
  if (!Array.isArray(jobs)) return { invalid: "jobs must be the preview's list", single: { invalid: "jobs must be the preview's list" } };
  if (jobs.length > BULK_MAX) return { invalid: `at most ${BULK_MAX} jobs per action; this list has ${jobs.length}`, single: { invalid: "too many jobs" } };
  const results = [];
  let fleet = null;
  let stopped = false;
  try {
    for (const entry of jobs) {
      const { jobId } = entry;
      if (stopped) {
        results.push(failedActNotTried(typeof jobId === "string" ? jobId : null));
        continue;
      }
      if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) {
        results.push({ jobId: typeof jobId === "string" ? jobId : null, invalid: "a job id is letters, digits and . _ : -, at most 200 characters" });
        continue;
      }
      const problem = expectProblem(entry.expectGiven === undefined || entry.expectGiven === null ? null : { attemptsMade: entry.attemptsMade, finishedOn: entry.finishedOn ?? null });
      if (problem) {
        results.push({ jobId, invalid: problem });
        continue;
      }
      fleet ??= await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs });
      // Whether this job's write was started: until then a lost answer was a read's, and nothing changed.
      let sent = false;
      const acting = (job, redis) => {
        sent = true;
        return act(job, redis);
      };
      try {
        // The READS before the write, as one step with its own end (issue #842): nothing has been sent yet, so a bound
        // here is safe and says nothing was changed. Without it a queue built while Valkey takes connections and
        // answers none held the confirm until its connection gave up (36 to 39 s measured). The write below has no
        // such timer. A read that answers after the bound is dropped: this job is never acted on from it.
        const reading = (async () => {
          const got = await fleet.find(jobId, entry.queue);
          return { found: got, state: got ? await got.job.getState() : null };
        })();
        const read = await within(reading, readTimeoutMs, () => null);
        if (read === null) {
          // The list stops here, so the fleet is used no more: whatever the late read opens after the close below
          // has started (the next queue of its lookup) is closed when it settles, and its rejection is nobody's.
          const release = () => void fleet.close();
          reading.then(release, release);
          throw Object.assign(new Error(`the job did not answer within ${readTimeoutMs / 1000} seconds`), { code: "ETIMEDOUT" });
        }
        const { found, state } = read;
        // Not found in a fleet that could not be read whole (the registry or the keyspace scan): the queue that holds
        // the job may be one the discovery missed, so nothing is known of it. That is no "it changed since the
        // preview", which a bulk action then wrote for every job on a host queue; the list stops, nothing changed.
        if (!found && (fleet.blind || fleet.incomplete)) {
          throw Object.assign(new Error("the deployment's queues could not all be read, so the job was not looked for in every queue"), { code: "ETIMEDOUT" });
        }
        const trackedAct = async (job) => {
          const q = fleet.queueOf(found.queue);
          const redis = (touchCause || job.data?.localEvent !== undefined) && q.client ? await q.client : null;
          if (!touchCause) return acting(job, redis);
          const store = touchStore ?? (redis ? makeTouchStore({ redis, now }) : null);
          return trackTouchAction({ store, outbox: touchOutbox, event: { runId: jobId, cause: touchCause, at: now(), endedAt: entry.finishedOn ?? undefined, scopeId: touchScopeOf(job.data), nonce: `retry:${jobId}:${entry.attemptsMade}:${entry.finishedOn}` }, act: async () => { await acting(job, redis); return { ok: true }; } });
        };
        // Issue #796: a canary is third-party code a person chose to run once, after a preview that said so. A retry would install it again, its tree resolved again, behind a
        // dialog about retrying a job, and a model holds the retry tool. A person starts another from the Updates page.
        const canary = touchCause === "rerun" && found?.job?.data?.packageCanary !== undefined;
        const localEvent = touchCause === "rerun" && found?.job?.data?.localEvent !== undefined;
        const res = localEvent ? { invalid: LOCAL_EVENT_RETRY_REFUSAL } : canary ? { invalid: "This job was a canary of an extension version. Start another from the Updates page rather than retrying it." } : found ? await actOnFailed(found, state, jobId, { attemptsMade: entry.attemptsMade, finishedOn: entry.finishedOn ?? null }, trackedAct) : { invalid: notInFleet(jobId, fleet, "Nothing was done; it changed since the preview") };
        results.push(res.ok ? res : { jobId, invalid: res.invalid, ...(res.partial === true ? { partial: true } : {}) });
      } catch (err) {
        // One job's Valkey error is that job's result; a bulk action reports per job and goes on, unless the answer
        // was lost (above).
        results.push(sent && err?.valkeyMayStillRun === true ? { jobId, ...failedActUnconfirmed(what, jobId) } : { jobId, unreachable: err?.message ?? String(err) });
        stopped = answerLost(err);
      }
    }
    return { results, single: results[0] ?? { invalid: "a job id is required" } };
  } catch (err) {
    return { unreachable: err?.message ?? String(err), single: { unreachable: err?.message ?? String(err) } };
  } finally {
    // Started, never awaited: a queue that never connected does not settle its close within any bound of this answer.
    void fleet?.close();
  }
}

/**
 * The failed jobs a bulk retry or remove would act on (issue #642): the NEWEST failed jobs across every fleet queue, at
 * most `limit` (and never above `BULK_MAX`), optionally only one queue (`filter.queue`, refused when it is not a fleet
 * queue) or one repository (`filter.repo`, a forge job's `repo`). Returns `{ jobs: [{ jobId, queue, attemptsMade,
 * finishedOn, target? }], more, examinedAll }`, newest first by `finishedOn` across queues (ties by queue then id, so the
 * order is stable), where `more` counts the matching jobs past the limit and `examinedAll` is false when a repo-filtered
 * queue's failed set was longer than this reads (`more` is then a floor). `target` is the run record's own spelling
 * (`targetFor`), present when the job's data says. `{ invalid }` / `{ unreachable }`.
 *
 * NEWEST ACROSS THE FLEET, not per queue in discovery order: each queue gives its newest `limit` matching jobs (BullMQ
 * keeps the failed set ordered by finish time, newest first), the union is ordered by `finishedOn` and cut to `limit`.
 * Filling from the queues in discovery order made the list one queue's backlog whenever that queue came first, and the
 * newest failure on a host queue, the one an operator is looking at, never appeared. What is left over is counted:
 * without a repo filter from each queue's failed count (exact), with one by reading on, at most `FAILED_EXAMINE_MAX`
 * per queue.
 *
 * The list IS the ticket's content: the console binds every job's `attemptsMade` and `finishedOn`, and the apply refuses
 * a job that changed.
 *
 * Issue #1885: `filter.before` (ms) takes only the jobs that failed before that instant, by the rules of `filter.repo` (what
 * was not examined makes `more` a floor), and `filter.jobIds` takes those jobs alone, each asked for by its id wherever in
 * the fleet it is, so one older than every list is still found. Those no queue holds as failed come back in `missing`.
 */
export async function planFailedBulk(opts = {}) {
  return readFailed({ ...opts, most: BULK_MAX });
}

/** Issue #1885: the same read for a list, at most `FAILED_LIST_MAX`, each job with the `kind` and the `flow` of its data. */
export async function listFailedJobs({ limit = FAILED_LIST_MAX, ...opts } = {}) {
  return readFailed({ ...opts, limit, most: FAILED_LIST_MAX, described: true });
}

/** The newest failure first, ties by queue then id, so the order is stable. */
const newestFirst = (a, b) => (b.finishedOn ?? -Infinity) - (a.finishedOn ?? -Infinity) || (a.queue < b.queue ? -1 : a.queue > b.queue ? 1 : 0) || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0);

async function readFailed({ url, filter = {}, limit = BULK_MAX, most, described = false, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, planTimeoutMs = FAILED_PLAN_TIMEOUT_MS } = {}) {
  const cap = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), most) : most;
  const onlyQueue = filter?.queue ?? null;
  const onlyRepo = filter?.repo ?? null;
  if (onlyQueue !== null && typeof onlyQueue !== "string") return { invalid: "filter.queue must be a queue name" };
  if (onlyRepo !== null && (typeof onlyRepo !== "string" || onlyRepo === "")) return { invalid: "filter.repo must be a repository" };
  const before = filter?.before ?? null;
  const onlyIds = filter?.jobIds ?? null;
  if (before !== null && !Number.isSafeInteger(before)) return { invalid: "filter.before must be an instant in ms" };
  if (onlyIds !== null && (!Array.isArray(onlyIds) || onlyIds.length > BULK_MAX || onlyIds.some((id) => typeof id !== "string" || !JOB_ID_RE.test(id)))) return { invalid: `filter.jobIds must be at most ${BULK_MAX} job ids` };
  // Whether a job can be left out by what it is, so that what was not examined cannot be counted as a match. A day is no such
  // thing: the queue holds its failures by when they failed, so the newer ones are counted and passed over (issue #1885).
  const choosy = onlyRepo !== null;
  const matches = (job) => (onlyRepo === null || job.data?.repo === onlyRepo) && (before === null || (Number.isFinite(job.finishedOn) && job.finishedOn < before));
  const rowOf = (job, name) => {
    const target = targetOf(job.data);
    const flow = job.data?.flow;
    return { jobId: job.id, queue: name, ...failedFingerprint(job), ...(Number.isSafeInteger(job.timestamp) ? { queuedAt: job.timestamp } : {}), ...(job.data?.localEvent !== undefined ? { retryRefusal: LOCAL_EVENT_RETRY_REFUSAL } : {}), ...(target !== null ? { target } : {}), ...(described ? { kind: typeof job.data?.kind === "string" ? job.data.kind : null, flow: typeof flow === "string" ? flow : null } : {}) };
  };
  let fleet = null;
  // ONE step with its own end (issue #842, `planCancelQueued`'s pattern): the reads below have a bound each, and a
  // queue built while Valkey takes connections and answers none takes 36 to 39 s to give up (measured), so without this a
  // preview stayed open for as long.
  const release = releaseOf(() => fleet, () => null);
  const work = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
    if (onlyQueue !== null && !fleet.names.includes(onlyQueue)) return { invalid: `${JSON.stringify(onlyQueue)} is not a queue this deployment drains (${fleet.names.join(", ")})` };
    const candidates = [];
    if (onlyIds !== null) {
      const ids = [...new Set(onlyIds)];
      for (const name of fleet.names) {
        if (onlyQueue !== null && name !== onlyQueue) continue;
        const q = fleet.queueOf(name);
        for (const job of await Promise.all(ids.map((id) => q.getJob(id)))) if (job && matches(job) && (await job.isFailed())) candidates.push(rowOf(job, name));
      }
      const found = new Set(candidates.map((c) => c.jobId));
      candidates.sort(newestFirst);
      return { jobs: candidates.slice(0, cap), more: Math.max(0, candidates.length - cap), examinedAll: true, missing: ids.filter((id) => !found.has(id)) };
    }
    let leftover = 0;
    let examinedAll = true;
    for (const name of fleet.names) {
      if (onlyQueue !== null && name !== onlyQueue) continue;
      const q = fleet.queueOf(name);
      let taken = 0;
      let read = 0;
      let exhausted = false;
      // Without a filter a queue gives at most `cap`, so it is read in pages of `cap`; with one, in full pages.
      const pageSize = !choosy ? Math.min(FAILED_PAGE, cap) : FAILED_PAGE;
      const newer = before === null ? 0 : await (await q.client).zcount(queueKeyOf(q, QUEUE_KEY.failed), before, "+inf");
      for (let start = newer; ; start += pageSize) {
        if (start - newer >= FAILED_EXAMINE_MAX) {
          if (choosy) examinedAll = false;
          break;
        }
        // Without a filter every job matches, so this queue's newest `cap` are all it can contribute: stop there.
        if (!choosy && taken >= cap) break;
        const page = await q.getFailed(start, start + pageSize - 1);
        if (!Array.isArray(page) || page.length === 0) {
          exhausted = true;
          break;
        }
        read += page.length;
        for (const job of page) {
          if (!job || typeof job.id !== "string") continue;
          if (!matches(job)) continue;
          if (taken >= cap) {
            leftover += 1; // a match past this queue's own cut: counted, never listed
            continue;
          }
          taken += 1;
          candidates.push(rowOf(job, name));
        }
        if (page.length < pageSize) {
          exhausted = true;
          break;
        }
      }
      // Without a filter the rest of this queue is counted exactly from its failed count, never read.
      if (!choosy && !exhausted) {
        const total = await q.getFailedCount();
        leftover += Math.max(0, (Number.isSafeInteger(total) ? total : 0) - newer - read);
      }
    }
    candidates.sort(newestFirst);
    const jobs = candidates.slice(0, cap);
    return { jobs, more: candidates.length - jobs.length + leftover, examinedAll };
  })();
  try {
    return await within(work, planTimeoutMs, () => ({ unreachable: "timed out reading the failed jobs" }));
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    // Started, never awaited (`releaseOf`); a read still in flight when the bound fired is released when it settles.
    release();
    work.then(release, release);
  }
}

/** The queue a forge job goes on: the receiver's rule (capabilities.mjs) over the live hosts, else the shared queue. */
function forgeQueueName(kind, data, hosts) {
  const needs = jobNeeds(data);
  if (needs.length === 0) return QUEUE;
  try {
    const name = routeForgeJob({ hosts, needs, mcp: data?.mcp, wishes: loginWishes(data), jobId: forgeDeliveryJobId(kind, data?.trigger?.deliveryId, data?.replica) });
    return name ? hostQueueName(name) : QUEUE;
  } catch {
    return QUEUE; // an unroutable id or a bad row: the shared queue, route.mjs's fail-open answer
  }
}

/** This host's queue for a local or cron job: its own host queue when the deployment declares a worker name. */
function localQueueName(env) {
  const name = env?.PI_WORKER_NAME;
  return typeof name === "string" && name !== "" ? hostQueueName(name) : QUEUE;
}

/** The folder rule `/dispatch run` and `pi-dispatch run` apply (issue #524): a repository root with a commit, clean. */
async function folderRefusal(folder, { localRepoProblemFn, gitDirtyFn, cron = false }) {
  const notARepo = localRepoProblemFn(folder);
  if (notARepo) return notARepo;
  // A scheduled tick runs over uncommitted changes (cron triggers allow them, `pi-dispatch run --trigger`'s rule); a
  // manual run refuses them, `enqueueDispatchRun`'s operator path: it edits the folder in place with no undo.
  if (cron) return null;
  const dirty = await gitDirtyFn(folder);
  if (dirty === null) return "not a usable git repository";
  if (typeof dirty === "string") return CHANGES_NOT_KNOWN[dirty](folder);
  if (dirty) return "uncommitted changes in the folder; commit or stash them, or run it from the CLI with `pi-dispatch run --force`";
  return null;
}

/**
 * A cron run's trigger id, from its job id (`repeat:<id>:<millis>` from the scheduler, `manual:<id>:<minute>` by hand),
 * of any length: the run is a record of this deployment's, and every release before issue #761 took any length.
 */
function cronTriggerId(jobId) {
  return cronRunOf(jobId)?.id ?? null;
}

/**
 * The run fields of a forge job built from a trigger entry's normalized `run` (parseTriggers' shape), exactly as the
 * receiver's filters spread them onto the job (receiver/src/filter*.mjs: one conditional spread per field, absent stays
 * absent, `awaitInput`, `progress`, `statusComment`, `recover` and `steer` only when armed), with `flow` the flow that runs. ONE builder for the two console paths that make
 * a forge job from the triggers file (a parked answer and a forge re-run), so they cannot drift from each other; the
 * parked-answer test builds a receiver job and a console job for the same issue and compares them field for field,
 * which is what holds this builder to the filters.
 */
function runFieldsOf(entry, flow, repo) {
  const { run } = entry;
  return {
    flow,
    ...(run.packages !== undefined ? { packages: run.packages } : {}),
    ...(run.image !== undefined ? { image: run.image } : {}),
    ...(run.backend !== undefined ? { backend: run.backend } : {}),
    ...(run.excludeTools !== undefined ? { excludeTools: run.excludeTools } : {}),
    ...(run.excludeExtensions !== undefined ? { excludeExtensions: run.excludeExtensions } : {}),
    ...(run.excludeExtensionTools !== undefined ? { excludeExtensionTools: run.excludeExtensionTools } : {}),
    ...(run.mcp !== undefined ? { mcp: run.mcp } : {}),
    // Issue #918: the private endpoints the trigger grants, as the filters carry them; the worker confirms the grant
    // against the live file before the run, so a console job is granted no more than a receiver one.
    ...(run.privateEndpoints !== undefined ? { privateEndpoints: run.privateEndpoints } : {}),
    // Issue #1394: the named locks the trigger names, as the filters carry them; the worker takes the union with its own
    // live file, so a console job waits for a lock exactly as a receiver one does.
    ...jobLockFields(run, repo),
    // Issue #1409: the thinking level the trigger asks for, as the filters carry it; each model the job runs on takes the
    // nearest level it has, so a console job thinks exactly as a receiver one does.
    ...(run.thinkingLevel !== undefined ? { thinkingLevel: run.thinkingLevel } : {}),
    // Issue #1321: the labels its machine must hold, which `forgeQueueName` places the job by, as the receiver would.
    ...(run.requires !== undefined ? { requires: run.requires } : {}),
    // Issue #1605: and the logins it chose, which place it on the machine that keeps them. The worker reads the choice itself.
    ...askedLogins(run),
    ...askedOnlyLogins(run),
    loginsRow: loginsRowDigest(entry),
    ...(run.provider !== undefined ? { provider: run.provider } : {}),
    ...(run.model !== undefined ? { model: run.model } : {}),
    ...(run.maxTurns !== undefined ? { maxTurns: run.maxTurns } : {}),
    ...(run.models !== undefined ? { models: run.models } : {}),
    ...(run.fallbackModels !== undefined ? { fallbackModels: run.fallbackModels } : {}),
    ...(run.modelSelection !== undefined ? { modelSelection: run.modelSelection } : {}), ...(run.auxiliaryModels !== undefined ? { auxiliaryModels: run.auxiliaryModels } : {}),
    ...(run.maxCostUsd !== undefined ? { maxCostUsd: run.maxCostUsd } : {}),
    // Issue #1008: the list-price allowance for subscription calls, by the cap's rule, as the filters carry it.
    ...(run.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: run.maxSubscriptionUsd } : {}),
    // Issue #888: the trigger's limits, by the cap's rule.
    ...(run.idleTimeoutMinutes !== undefined ? { idleTimeoutMinutes: run.idleTimeoutMinutes } : {}),
    ...(run.stallTimeoutMinutes !== undefined ? { stallTimeoutMinutes: run.stallTimeoutMinutes } : {}),
    ...(run.maxMinutes !== undefined ? { maxMinutes: run.maxMinutes } : {}),
    ...(run.skillsDir !== undefined ? { skillsDir: run.skillsDir } : {}),
    ...(run.secrets !== undefined ? { secrets: run.secrets } : {}),
    ...(run.secretFiles !== undefined ? { secretFiles: run.secretFiles } : {}),
    ...(run.secretsProfile !== undefined ? { secretsProfile: run.secretsProfile } : {}),
    ...(run.waitFor !== undefined ? { waitFor: run.waitFor } : {}),
    ...(run.instructions !== undefined ? { instructions: run.instructions } : {}),
    ...(run.mayMerge === true ? { mayMerge: true, mayMergePolicy: mergePolicyDigest(entry) } : {}),
    ...(run.resume !== undefined ? { resume: run.resume } : {}),
    ...(run.awaitInput === true ? { awaitInput: true } : {}),
    ...(run.gates !== undefined ? { gates: run.gates } : {}),
    ...(run.gateTimeout !== undefined ? { gateTimeout: run.gateTimeout } : {}),
    ...(run.gateBudgetRaiseUsd !== undefined ? { gateBudgetRaiseUsd: run.gateBudgetRaiseUsd } : {}),
    ...(run.progress === true ? { progress: true } : {}),
    ...(run.statusComment === true ? { statusComment: true } : {}),
    ...(run.recover === true ? { recover: true } : {}),
    ...(run.steer === true ? { steer: true } : {}),
    // Issue #1542: the entry that queues it, as the filters say it, so a delete of the automation finds this job too.
    queuedBy: queuedByOf(entry),
    ...(run.replicas !== undefined ? { replicas: run.replicas } : {}),
  };
}

/**
 * What a forge plan shows an operator of the run it will start (issue #642): `{ flow, model, models, maxCostUsd,
 * secretsProfile, image, backend, packages?, mcp? }` off the job to enqueue, null where the job leaves the deployment's
 * default. NAMES ONLY: the secret profile's name, never a secret, and not even the `secrets` reference map (a
 * reference is a path into a vault, which an operator reading a preview does not need and a screenshot should not carry).
 */
// An ad-hoc re-run normally uses deployment defaults. Reviewed random and auxiliary grants keep
// their ceiling and cap; the old random generation and physical selection cannot follow them.
// Issue #1008: a subscription allowance the job carried is kept on every re-run. No deployment value stands behind it,
// so a re-run without it would run the job's subscription calls with no dollar limit at all.
// Issue #1409: the thinking level the job carried is kept too (a chained child's, its parent's), as its trigger's re-run
// carries it; a managed fork's chosen level is not a folder run's to keep.
// Issue #1456: and the run's own turns and dollar cap, whatever they say. Dropped, a run started at 5 turns, or a chained child
// under its parent's cap, ran again under the deployment's, which may be no limit at all.
// Issue #1321: and the labels its machine must hold, so work that needs a gpu is refused on a machine without one again too.
export function randomRerunFields(data) {
  // Issue #1778: `agent` with them, or a chained child kept with pi would be judged by the choice. And its models with it: pi goes on with the very model it was given, since the
  // deployment's own may be one that a key pays for, where this one was on a plan.
  const itsModels = data.agent !== undefined && data.agent !== null ? Object.fromEntries(["provider", "model", "fallbackModels", "models"].filter((field) => data[field] !== undefined && data[field] !== null).map((field) => [field, data[field]])) : {};
  const allowance = { ...itsModels, ...(data.agent !== undefined && data.agent !== null ? { agent: data.agent } : {}), ...(data.maxTurns !== undefined && data.maxTurns !== null ? { maxTurns: data.maxTurns } : {}), ...(data.maxCostUsd !== undefined && data.maxCostUsd !== null ? { maxCostUsd: data.maxCostUsd } : {}), ...(data.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: data.maxSubscriptionUsd } : {}), ...(typeof data.thinkingLevel === "string" && data.fork === undefined ? { thinkingLevel: data.thinkingLevel } : {}), ...(Array.isArray(data.requires) ? { requires: data.requires } : {}) };
  if (data.modelSelection === undefined && data.auxiliaryModels === undefined) return allowance;
  return { ...(data.modelSelection !== undefined ? { modelSelection: data.modelSelection } : {}), ...(data.auxiliaryModels !== undefined ? { auxiliaryModels: data.auxiliaryModels } : {}), ...(data.models !== undefined ? { models: data.models } : {}), ...allowance };
}

function runFieldsSummary(job) {
  return {
    flow: job.flow ?? null,
    model: job.model === undefined ? null : job.provider !== undefined ? `${job.provider}/${job.model}` : job.model,
    models: job.models ?? null,
    ...(job.fallbackModels !== undefined ? { fallbackModels: job.fallbackModels } : {}),
    ...(job.modelSelection !== undefined ? { modelSelection: job.modelSelection } : {}), ...(job.auxiliaryModels !== undefined ? { auxiliaryModels: job.auxiliaryModels } : {}),
    maxCostUsd: job.maxCostUsd ?? null,
    // Issue #1456: its own turns, a number or the word, only when it carries some.
    ...(job.maxTurns !== undefined && job.maxTurns !== null ? { maxTurns: job.maxTurns } : {}),
    // Issue #1008: only when the job carries one, so a preview of every other run says what it always said.
    ...(job.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: job.maxSubscriptionUsd } : {}),
    secretsProfile: job.secretsProfile ?? null,
    image: job.image ?? null,
    backend: job.backend ?? null,
    ...(job.packages !== undefined ? { packages: job.packages } : {}),
    ...(job.mcp !== undefined ? { mcp: job.mcp } : {}),
    // Issue #918: the devices the job may reach, by id (never a host), as the trigger names them.
    ...(Array.isArray(job.privateEndpoints) && job.privateEndpoints.length > 0 ? { privateEndpoints: job.privateEndpoints } : {}),
    // Issue #1394: the named locks it waits for, by name.
    ...(Array.isArray(job.locks) && job.locks.length > 0 ? { locks: job.locks } : {}),
    // Issue #1409: the thinking level it asks for, a closed word.
    ...(typeof job.thinkingLevel === "string" ? { thinkingLevel: job.thinkingLevel } : {}),
    // Issue #1321: the labels a machine must hold to take it.
    ...(Array.isArray(job.requires) && job.requires.length > 0 ? { requires: job.requires } : {}),
    ...(job.mayMerge === true ? { mayMerge: true } : {}),
  };
}

/** The triggers file through the loaders' own parser: the entries, or `{ refusal }` when it does not load. */
function loadTriggerEntries(triggersPath, fs) {
  try {
    return { entries: parseTriggers(fs.readFileSync(triggersPath, "utf8"), triggersPath) };
  } catch (e) {
    // One word per case (issue #988): a file that is not there does not exist, and one nobody could read could not be
    // read, said by the error's code (its message names the host's path). "Does not load" is a file that was read
    // and is refused.
    const fileCase = fileCaseOfError(e);
    if (fileCase === "absent") return { refusal: `the triggers file ${FILE_WORDS.absent}; nothing was queued` };
    // `unread`: this refusal is a read that failed, which a page that draws it marks as one (a check is kept for a
    // while, so its sentence can outlast the failure, and the pill then says so for as long as the sentence does).
    if (fileCase === "unreadable") return { refusal: `the triggers file ${FILE_WORDS.unreadable} (${fileErrnoOf(e)}); nothing was queued`, unread: true };
    // The parser's own words, with the file by its name alone: its message spells the host's path, and this sentence is
    // drawn on a page.
    const why = String(e?.message ?? e).split(String(triggersPath)).join(basename(String(triggersPath)));
    return { refusal: `the triggers file ${FILE_WORDS.refused} (${why}); nothing was queued` };
  }
}

/**
 * Why nothing starts an automation that a person switched off (issue #1359): what Fire now, a re-run and a tool say. One
 * sentence, so every place that could start it names the same switch.
 */
export function automationOffText(entry, index) {
  return `${automationName(entry, index)} is switched off, so nothing starts it: switch it on first. Nothing was queued.`;
}

/** The words for a forge re-run whose trigger no longer says what it said when the run started. */
const TRIGGER_CHANGED = "the trigger that started this run changed or is gone; start it again from the forge";

/**
 * The trigger entry a retained forge job's `trigger.matched` still names, judged against the triggers file NOW, or a
 * refusal (`TRIGGER_CHANGED` plus why, and `reason`, the part that changed). Whether the entry at `matched.index` is the
 * job's trigger is the worker's one reading (`forgeTriggerMismatch`, issue #933), shared with every pre-spend check: the
 * same forge, the type that matched (a gitlab merge request's label match is a `pull_request` entry with a label
 * selector), still the matched action, label and phrase, and the same flow (a comment's `<phrase> <flow>` override may
 * name a flow the receiver could route it to, `routableFlows`). This function adds only the words for each part, and
 * its own rule that a re-run is never of a command trigger. An index is a position in the file, so an entry deleted
 * above it moves another trigger under the same index: these checks are what keep a re-run from borrowing that other
 * trigger's authority, and the worker's trigger-skew check from being defeated by it.
 */
function currentTriggerFor(entries, kind, data) {
  const matched = data?.trigger?.matched;
  const index = matched?.index;
  if (!Number.isInteger(index) || index < 0) return { refusal: `${TRIGGER_CHANGED} (the run names no trigger index)` };
  const entry = entries[index];
  if (!entry) return { refusal: `${TRIGGER_CHANGED} (no trigger row ${index + 1} any more)` };
  const { on, run } = entry;
  const reason = forgeTriggerMismatch(entries, entry, { ...data, kind });
  const refuse = (why) => ({ refusal: `${TRIGGER_CHANGED} (${why})`, reason });
  if (reason === "kind") return refuse(`trigger row ${index + 1} is a ${String(run.kind)} trigger now, not ${kind}`);
  if (reason === "type") return refuse(`trigger row ${index + 1} is a ${String(on.type)} trigger now, not ${String(matched.type)}`);
  if (reason === "action") return refuse(`trigger row ${index + 1} no longer fires on ${matched.action}`);
  if (reason === "label") return refuse(`trigger row ${index + 1} no longer selects the label ${matched.label}`);
  // The phrase too (issue #918's review): the worker's merge and private endpoint checks hold a comment job to it, so a
  // re-run planned past a changed phrase would only be refused there, under a reason that names the wrong change.
  if (reason === "phrase") return refuse(`trigger row ${index + 1} no longer answers the phrase it matched`);
  if (run.command !== undefined) return { refusal: `${TRIGGER_CHANGED} (trigger row ${index + 1} runs a command now)`, reason: "lane" };
  if (reason !== null) return refuse(`trigger row ${index + 1} runs ${JSON.stringify(run.flow)} now, not ${JSON.stringify(laneFlowOf(data))}`);
  return { run, entry };
}

/** What a fix's source check answers when it could not look: nothing was read, so nothing is said to be gone or changed. */
export const TRIGGER_FIX_UNCHECKED = "The source trigger identity could not be checked. Reload and try again; nothing was changed.";

/**
 * A fix must retain the source trigger's identity, not merely reuse its array position and forge kind.
 *
 * "The queue no longer holds" is a claim that every queue was asked and none had the job (issue #844). A lookup that
 * ran out of time, or found nothing over a queue list the registry or the keyspace scan could not vouch for (`blind`,
 * `incomplete`), did not ask them all, and answers `TRIGGER_FIX_UNCHECKED`. A lookup that outlives the bound still
 * closes the queues it opened, when it settles.
 */
export async function checkTriggerFixSource({ url, jobId, index, triggersPath, fs = nodeFs, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, readRetainedJob = null } = {}) {
  if (!JOB_ID_RE.test(jobId ?? "") || !Number.isSafeInteger(index) || index < 0) return { refusal: "The source run and trigger index are not valid." };
  let fleet;
  try {
    const text = fs.readFileSync(triggersPath, "utf8");
    const entries = entriesAsWritten(parseTriggers(text, triggersPath));
    const raw = JSON.parse(text);
    const unchecked = Symbol("not checked");
    const lookup = (async () => {
      if (readRetainedJob) return readRetainedJob(jobId);
      fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
      const data = (await fleet.find(jobId))?.job?.data ?? null;
      return data === null && (fleet.blind || fleet.incomplete) ? unchecked : data;
    })();
    // The bound below may answer first: the queues the lookup opens after that are closed here, once it settles.
    void lookup.catch(() => {}).finally(() => { if (fleet) void fleet.close(); });
    const found = await within(lookup, timeoutMs, () => unchecked);
    if (found === unchecked) return { refusal: TRIGGER_FIX_UNCHECKED };
    if (!found) return { refusal: "The queue no longer holds the source run's trigger identity. Open the current trigger configuration instead." };
    const current = found.trigger?.matched?.index === index ? currentTriggerFor(entries, found.kind, found) : null;
    if (current?.reason === "phrase") return { refusal: "The comment trigger phrase changed. Review the current trigger before adding instructions." };
    if (current === null || current.refusal || !raw.triggers?.[index]) return { refusal: "The trigger that started this run changed or moved. Review the current trigger before adding instructions." };
    return { ok: true, runId: jobId, index, triggerDigest: createHash("sha256").update(JSON.stringify(raw.triggers[index])).digest("hex") };
  } catch { return { refusal: TRIGGER_FIX_UNCHECKED }; }
  finally { if (fleet) void fleet.close(); }
}

// ---------------------------------------------------------------------------------------------------------------------
// Cancel a job that never started (issue #737): `cancel-queued`. The sequence (a held job's keys, then the job, then its
// defer record) is the worker's `removeQueuedJob`, the one `pi-dispatch cancel` runs; the RULES are the console's, here.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A cancel answer's sentence with its job named once, LAST, as "(job <id>)" (issue #737): the one way every sentence a
 * cancel answers with names its job (`cancelQueuedRefusal`, `heldClearedAnswer`, `removalUnknown`, `heldRefused` and
 * the rest below). The sentence is also the audit row's `reason`, which the log cuts at `CONSOLE_AUDIT_FIELD_MAX` (200)
 * code points, and a job id may be up to 200 characters: with the id first, a long one pushed what happened past the
 * cut, so the row kept the id and lost the outcome. The row's `target` names the job already, so the id is the part a
 * cut may take. Another module's words in such a sentence (`theirWords`) come after the console's own, before the id.
 */
const jobLast = (sentence, jobId) => `${sentence} (job ${jobId})`;

/**
 * Another module's words as a cancel answer carries them (BullMQ's, a client's, the worker's `removeHeldJob`'s):
 * `boundedText`'s, with the job they name said as "the job", since the answer names it last (`jobLast`). Read before the
 * bound, so a 200-character id is replaced whole rather than cut part-way.
 */
function theirWords(text, jobId) {
  const said = String(text ?? "no reason given");
  return boundedText(typeof jobId === "string" && jobId !== "" ? said.replaceAll(`Job ${jobId}`, "the job").replaceAll(`job ${jobId}`, "the job") : said);
}

/**
 * The console's sentence for each reason it does not cancel a queued job (issue #737), every one saying "nothing was
 * changed" and then naming the job (`jobLast`). `kind` is one of `retried`, `stalled`, `recovery`, `scheduled`,
 * `notQueued`, `started`, `changed`; any other kind throws (every caller names its kind by a literal). The facts:
 * `jobId`, `attempts` (made), `run` (the run a recovery continues), `scheduler` (the cron trigger) and `state` (BullMQ's).
 *
 * WHY "NEVER STARTED" IS THE RULE, and not "not running". A job that made an attempt and waits to retry still owns that
 * run's steer inbox and held replies, which stay open for its next attempt (they are per run); one handed back after a
 * stall may have run to the end of an attempt whose record is still being written; a recovery owes the run it continues
 * that run's final record. Removing any of them from the queue strands state no surface would clean up, so the console
 * cancels only a job that has done nothing yet, and a job that runs is stopped by Cancel on its run page. `pi-dispatch
 * cancel` keeps its wider reach (it removes a retry too): an operator at the CLI sees `ranBefore`'s words.
 */
export function cancelQueuedRefusal(kind, { jobId, attempts, run, scheduler, state } = {}) {
  return jobLast(cancelQueuedWords(kind, { attempts, run, scheduler, state }), jobId);
}

/** `cancelQueuedRefusal`'s words before the job is named. */
function cancelQueuedWords(kind, { attempts, run, scheduler, state }) {
  switch (kind) {
    case "retried": {
      const n = Number.isSafeInteger(attempts) && attempts > 0 ? attempts : 1;
      return `the job has made ${n} ${n === 1 ? "attempt" : "attempts"} and waits to retry: a retry keeps its run's steer and held replies open for the next attempt, so the console cancels only a job that never started; once it runs, Cancel on its run page stops it; nothing was changed`;
    }
    case "stalled":
      return "the job was handed back after a stall, so an attempt of it may have finished; nothing was changed";
    case "recovery":
      return `the job recovers run ${run} and owes that run its final record; nothing was changed`;
    case "scheduled":
      return `the job is cron trigger ${scheduler}'s next run: pause the trigger or edit its schedule; BullMQ refuses to remove a scheduler's next job; nothing was changed`;
    case "notQueued":
      return `the job is ${state}, not waiting to start; nothing was changed`;
    case "started":
      return "the job started since the preview; nothing was changed";
    case "changed":
      return "the job changed since the preview; nothing was changed";
    default:
      throw new RangeError(`cancelQueuedRefusal: unknown kind ${JSON.stringify(kind)}`);
  }
}

/** The states BullMQ moves a job to once a worker has taken it: a job found in one of these has started. */
const STARTED_STATES = Object.freeze(["active", "completed", "failed"]);

/** A count off a Job (`attemptsMade`, `stalledCounter`): a non-negative integer, or null for anything else. */
function countOf(n) {
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** A job's kind as BullMQ's job name carries it (`local`, `github`, ...), or null. */
const JOB_KIND_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** The run a recovery continues, as a sentence may name it: a job id, else words that name none. */
function recoveryRunOf(data) {
  const of = data?.recoveryOf;
  if (typeof of !== "string" || of === "") return null;
  return JOB_ID_RE.test(of) ? of : "an earlier run";
}

/** The scheduler's current next instant for `rjk` in `queueName` (`ZSCORE <queue>:repeat <rjk>`), or null. */
async function schedulerNextOf(redis, q, rjk) {
  const got = await redis.zscore(queueKeyOf(q, QUEUE_KEY.repeat), rjk);
  return got === null || got === undefined ? null : got;
}

/**
 * The never-started rules, in the order their sentences are the most useful: the scheduler's next run (BullMQ refuses
 * to remove it anyway), a recovery (it owes a record), a job that made an attempt, a job handed back after a stall.
 * Returns the refusal sentence, or null when the job is one the console cancels. Reads `.data` for `recoveryOf` alone.
 */
async function neverStartedRefusal(job, jobId, { redis, q }) {
  // The scheduler key as every reader of one in Valkey bounds it (`SCHEDULER_ID_RE`), the console's read model included.
  const rjk = typeof job?.repeatJobKey === "string" && SCHEDULER_ID_RE.test(job.repeatJobKey) ? job.repeatJobKey : null;
  if (rjk !== null && isSchedulerNext(jobId, rjk, await schedulerNextOf(redis, q, rjk))) return cancelQueuedRefusal("scheduled", { jobId, scheduler: rjk });
  const run = recoveryRunOf(job?.data);
  if (run !== null) return cancelQueuedRefusal("recovery", { jobId, run });
  const attempts = countOf(job?.attemptsMade);
  if (attempts !== 0) return cancelQueuedRefusal("retried", { jobId, attempts });
  if (countOf(job?.stalledCounter) !== 0) return cancelQueuedRefusal("stalled", { jobId });
  return null;
}

/** `promise` within `ms`, else `fallback()`'s answer; a late rejection is the race's, never unhandled. */
export function within(promise, ms, fallback) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback()), ms);
    if (typeof timer?.unref === "function") timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The release of a bounded action's clients: the raw client disconnected (synchronous) and the fleet's queues' close
 * STARTED, never awaited, so the answer leaves within its bound whatever Valkey does. A close BullMQ cannot finish (a
 * socket that stopped answering) settles when the socket ends; a later call releases what a late read opened since.
 */
function releaseOf(fleetOf, redisOf) {
  return () => {
    try {
      redisOf()?.disconnect?.();
    } catch {
      // already closed
    }
    void fleetOf()?.close();
  };
}

/**
 * A raw client the console reads or writes with on a person's request (issues #842, #961): each command bound, so one a
 * Valkey took and never answered ends at the bound with `valkeyMayStillRun`, and one that timed out before it was sent
 * is never sent later (`makeRedisClient`'s `commandTimeoutMs`). WITH its offline queue, the cancel probe's shape: a
 * client without one refuses its first command before it has connected. Its socket is dropped at once on disconnect.
 */
export function boundedClient(redisFn, url) {
  const redis = redisFn(url, { commandTimeoutMs: VALKEY_COMMAND_TIMEOUT_MS, disconnectTimeoutMs: 0 });
  redis.on?.("error", () => {});
  return redis;
}

/** Whether `err` is Valkey's own answer (a reply that is an error, or a refusal this project raised): nothing ran. */
export const refusedByValkey = (err) => err?.name === "ReplyError" || err?.valkeyRefused === true;

/**
 * The sentence of a write that was asked for and that Valkey did not answer (issue #987), which a confirm answers as
 * `{ invalid: <the sentence>, partial: true }`: never "nothing was changed" and never done. One shape for every write
 * the console makes through a store or a helper that ends a command by a timer of its own (the answer drafts, the fix
 * accounting, the sandbox requests): such a timer fires before the client's bound, with an error that cannot say
 * whether the command was sent, so the command may land when Valkey answers again. `what` is the thing as a sentence
 * starts ("The draft"), `done` what may have become of it ("dropped"), `asked` what was asked for ("the drop"), and
 * `next` what to do, a whole sentence. The rule beside it: while only reads had left, Valkey unreachable and nothing
 * changed (`writeTracking` says which); Valkey's own reply is an answer and is handed on as it is.
 */
export const unconfirmedWrite = ({ what, done, asked, next }) => `${what} may or may not have been ${done}: ${asked} was asked for and Valkey did not answer. ${next}`;

/**
 * One write through a store that answers `{ error }` for every failure of its client (the question and the approval store,
 * issue #1608): the store's own answer, or where it has none, `{ silent }` as the console answers it. `write` is handed the
 * client the store must use. A write that was asked for and not answered is `{ invalid, partial: true }` with `unconfirmed`'s
 * sentence, since it may stand; one that never left, or that Valkey refused, is `{ unreachable }`: nothing was changed.
 */
async function storeWrite(redis, timeoutMs, unconfirmed, write) {
  const tracked = writeTracking(redis);
  const out = await within(write(tracked.redis), timeoutMs, () => ({ error: "timeout" }));
  if (!out.error) return out;
  return { silent: tracked.mayStand ? { invalid: unconfirmedWrite(unconfirmed), partial: true } : { unreachable: "Valkey did not answer; nothing was changed" } };
}

/** What a store that answers `{ error }` says of its own accord: Valkey answered, and the store wrote nothing. */
const STORE_SAID = Object.freeze(["newer", "contended", "moved"]);
/**
 * One write through a store the fleet reader holds (issue #1614): the store's answer, with `mayStand: true` beside an error that is its
 * client's where the write was asked for and not answered. `write` is handed the client the store must use. A store that throws throws
 * on, with the same mark on what it threw.
 */
export async function trackedWrite(redis, write) {
  const tracked = writeTracking(redis);
  try {
    const got = await write(tracked.redis);
    return got?.error !== undefined && !STORE_SAID.includes(got.error) && tracked.mayStand ? { ...got, mayStand: true } : got;
  } catch (error) {
    if (tracked.mayStand && error !== null && typeof error === "object" && !STORE_SAID.includes(error.code)) error.mayStand = true;
    throw error;
  }
}
/** What a confirm says where Valkey did not answer such a write: `unconfirmed`'s sentence where it may stand, else that nothing was changed. */
export const writeUnanswered = (got, unconfirmed) => (got?.mayStand === true ? { invalid: unconfirmedWrite(unconfirmed), partial: true } : { unreachable: true });

/**
 * The one word each store's own timer rejects with (the worker's question groups, fixes and answer drafts). Such a
 * timer ends a read before the client's bound does, and its error carries no code and no name, so the word is the only
 * handle; a test holds each store to its word.
 */
export const STORE_TIMEOUTS = Object.freeze(["question-store-timeout", "fix-store-timeout", "answer-store-timeout"]);
/** What a client rejects a command with when no Valkey answered it: its own bound, and a connection refused, reset or broken under the command. */
const SILENT_CODES = Object.freeze(["ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "EPIPE"]);
/**
 * What a CONNECT ends with when the Valkey that VALKEY_URL names cannot be reached at all (issue #987): a name that
 * does not resolve (now, or for the moment), a host or a network with no route to it, a connection given up, and a TLS
 * handshake that failed (Node's code families, its protocol error, and the certificate faults it names without a
 * family). Listed because they are the same silence: on the console each reached a preview behind a store's own timer
 * word and was answered as Valkey unreachable, where a caller with no such timer in front would have said the preview
 * failed. A certificate fault this list does not name answers as a failed preview, which sends the operator to the
 * console's log, where such a fault is read.
 */
const UNREACHED_CODES = Object.freeze(["ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "EHOSTDOWN", "ECONNABORTED", "EPROTO", "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"]);
const TLS_CODE = /^ERR_(?:SSL|TLS)_[A-Z0-9_]{1,60}$/;
/**
 * ioredis' refusal of a command on a client that has no offline queue and no stream it can write to (issue #1072): a
 * connection that is closed, reconnecting, or still in its handshake. Read at the pinned ioredis (5.11.1,
 * `built/Redis.js`, `sendCommand`): it is raised in the branch for a stream that is not writable, which rejects the
 * command and returns before the branch that writes it, and nowhere else in the client. So a command refused with it
 * was never written, and `admin/test/job-actions.test.mjs` holds that text to the installed copy.
 */
export const STREAM_NOT_WRITABLE = "Stream isn't writeable and enableOfflineQueue options is false";
/** ioredis' words for the same, where it gives no code: a command its bound ended, one on a connection that closed, one on a client with no connection and no offline queue. */
const SILENT_WORDS = Object.freeze(["Command timed out", "Connection is closed.", STREAM_NOT_WRITABLE]);

/**
 * Whether `err` is KNOWN to be Valkey's silence (issue #987): a mark this project set (`valkeyNotSent`,
 * `valkeyMayStillRun`), a client's timeout or lost connection (`SILENT_CODES`, `SILENT_WORDS`, ioredis' retries run
 * out), a connect that never reached it (`UNREACHED_CODES`, `TLS_CODE`), or a store's own timer (`STORE_TIMEOUTS`).
 * An allowlist on purpose: anything else a read throws (a row that is
 * not a record, a file that is not there, a configuration that does not load, a fault of the code, a rejection that is
 * no error at all) is not Valkey out of reach, and neither is Valkey's own reply.
 */
export function valkeySilence(err) {
  if (err === null || typeof err !== "object" || refusedByValkey(err)) return false;
  if (err.valkeyNotSent === true || err.valkeyMayStillRun === true) return true;
  if (typeof err.code === "string" && (SILENT_CODES.includes(err.code) || UNREACHED_CODES.includes(err.code) || TLS_CODE.test(err.code))) return true;
  if (err.name === "MaxRetriesPerRequestError") return true;
  return typeof err.message === "string" && (SILENT_WORDS.includes(err.message) || STORE_TIMEOUTS.includes(err.message));
}

/**
 * A read of Valkey on a path that WRITES NOTHING (a preview, issue #987): `reading`'s answer, or, where it rejected
 * with what is known to be Valkey's silence (`valkeySilence`), that thrown on as a new error marked `valkeyNotSent`,
 * which the console's preview answers as Valkey unreachable, with Try again, where it said the preview failed and to
 * read the console's log. The mark is set HERE, where the read is asked: a store's own timer ends its read before the
 * client's bound does, with an error that names no Valkey. The mark of a command that may still run is dropped, as
 * `writeTracking`'s `unsent` drops it: a read changes nothing whenever it runs. Everything else is handed on as it is,
 * the same value, for the caller's own answer and the console's log. NEVER for a read on a path that also writes:
 * there the client's own mark has to reach the confirm.
 */
export function valkeyRead(reading) {
  return Promise.resolve(reading).catch((err) => {
    if (!valkeySilence(err) || err.valkeyNotSent === true) throw err;
    throw Object.assign(new Error(boundedText(err.message ?? String(err))), { valkeyNotSent: true, ...(typeof err.code === "string" ? { code: err.code } : {}) });
  });
}

const CONNECT_LATE = Symbol("connect-late");

/** What `connectedQueue` answers for a queue whose connection ended before it was ever ready (issue #987). */
export const CONNECT_ENDED = "the queue's connection closed before it was ready; nothing was queued";

/** Why a paid enqueue queued nothing when its connection died between the connect and the add (issue #1072, `addNeverLeft`). */
export const ADD_NOT_SENT_WHY = "the queue's connection closed after it was ready and before the add was sent";
/** The same as a whole answer, `{ unreachable }`'s words. */
export const ADD_NOT_SENT = `${ADD_NOT_SENT_WHY}; nothing was queued`;

/**
 * Whether the error the FIRST add of a paid enqueue threw proves that add never left the console (issue #1072): a
 * connection that died in the moment after `connectedQueue` found it ready. Such an add is refused by its client with
 * `STREAM_NOT_WRITABLE`, before anything is written, and was answered "may or may not have been queued", since the
 * rule after an add was started took every error but Valkey's own reply as an answer that was lost.
 *
 * What makes it proof, each read at the pins: ioredis raises those words only for a command it did not write (above);
 * the error is made for that one command, never shared, and a command that WAS written carries `valkeyMayStillRun`
 * from the bounded client's hook (`connection.mjs`), checked here as well; and BullMQ 5.80.4's `Queue.add` of a job
 * with no parent and no repeat sends ONE command, its add script (`Job.create`, `Scripts.addJob`, `execCommand`), so
 * the add's first command is the one refused and nothing of it was sent. Only the first add: a forge job's semantic
 * repair releases a window key between its adds, so a later one refused this way leaves that release behind.
 * "Connection is closed." stays an answer that may have been lost: ioredis also rejects with it every command that was
 * on a connection that closed, written ones included.
 */
export const addNeverLeft = (err) => err !== null && typeof err === "object" && err.message === STREAM_NOT_WRITABLE && err.valkeyMayStillRun !== true && !refusedByValkey(err);

/**
 * Drop the queue of an add that `addNeverLeft` (issue #1072), beside the close every enqueue starts: that close sends
 * QUIT, which the client refuses as it refused the add (its connection is reconnecting), and BullMQ 5.80.4's
 * `RedisConnection.close` swallows a refusal of that kind and takes the client's listeners away. The client then
 * reconnected on its own and held a connection nobody owned, and printed ioredis' "Unhandled error event" for each
 * attempt that failed. A disconnect ends the reconnecting. Started, never awaited; never throws.
 */
export function dropDeadQueue(queue) {
  try {
    Promise.resolve(queue?.disconnect?.()).catch(() => {});
  } catch {
    // nothing left to drop
  }
}

/**
 * The first phase of a paid enqueue (issue #961): one queue of the console's bounded kind (`consoleQueueConnection`),
 * CONNECTED, or `{ unreachable }`. BullMQ connects inside the queue, and on a Valkey that takes the connection and
 * answers nothing that takes over half a minute to give up (`SWITCH_STEP_TIMEOUT_MS` says how it was measured), with
 * whatever was asked of the queue meanwhile sent when a connection comes up. So the connection is awaited here, under
 * `connectTimeoutMs`, BEFORE anything is asked of the queue: past it nothing was sent, the queue is closed so nothing
 * is sent later, and "nothing was queued" is true. The add that follows then needs no timer of its own, and must not
 * have one: it goes out on a connected client at once, and that client's command bound says whether it was answered.
 *
 * A client that settled ENDED is a connect that failed too (issue #987). BullMQ's wait for a ready client resolves
 * when the client ended with no error event (read at 5.80.4, `RedisConnection.waitUntilReady`), which is what a
 * connection that is taken and then closed leaves once the retries ran out: a forwarder in front of a Valkey that is
 * gone. Taken as connected, the add that followed was refused by the client itself with nothing on the wire, and read
 * as sent and not confirmed.
 *
 * Returns `{ queue, client }` (`client` null for a queue that has none to wait for, a test's) or `{ unreachable }`.
 * `options` is the queue's own (`{ name }`).
 */
export async function connectedQueue({ url, options = {}, queueFn = makeQueue, parseConnectionFn = parseConnection, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS, closeTimeoutMs = QUEUE_CLOSE_TIMEOUT_MS } = {}) {
  let queue = null;
  try {
    queue = queueFn(consoleQueueConnection(url, parseConnectionFn), options);
    if (queue.client === undefined) return { queue, client: null };
    const client = await within(Promise.resolve(queue.client), connectTimeoutMs, () => CONNECT_LATE);
    if (client !== CONNECT_LATE && client?.status !== "end") return { queue, client };
    void closeWithin(queue, closeTimeoutMs);
    return { unreachable: client === CONNECT_LATE ? `the queue did not connect within ${connectTimeoutMs / 1000} seconds; nothing was queued` : CONNECT_ENDED };
  } catch (err) {
    if (queue) void closeWithin(queue, closeTimeoutMs);
    return { unreachable: `${boundedText(err?.message ?? String(err))}; nothing was queued` };
  }
}

/**
 * A paid enqueue that was sent and not confirmed (issue #961): `partial`, never "nothing was queued". It says to look
 * first because a second try is only taken as a duplicate for a while (a local or cron run and a `dispatch_run` within
 * the same minute, a forge run within the semantic window), so a retry after that can pay for the same run twice.
 *
 * `counted` (issue #987): the start was counted against the hour's `dispatch_run` allowance before the add, which is
 * never given back, so the sentence says so, as Fire now's does (`FIRE_UNCONFIRMED`). Right after what may have been
 * queued, before the pointer: an audit row keeps 200 code points of a reason, and "the run", a dispatch run's `what`,
 * fits whole.
 */
export const enqueueUnconfirmed = (what, { counted = false } = {}) => ({ invalid: `${what} may or may not have been queued${counted ? " and one start of this hour was used" : ""}: the queue did not confirm it. ${LOOK_FIRST}`, partial: true });

/**
 * What an answer to an approval says when its request is not the pending one for its run any more, and when the
 * request could not be read: the preview's two refusals (`planParkedAnswer`), and since issue #987 the confirm's too,
 * for what `enqueueForgeJob` finds when it reads the request again right before its add. The two do not ask the same:
 * the preview asks that the request is pending and this run's, the helper only that it is still the item's active
 * request, by its id. So a request decided since the preview under the same id is queued, as it always was, and the
 * worker judges that decision.
 */
export const APPROVAL_NOT_PENDING = "the approval request is no longer pending for this run; nothing was queued";
export const APPROVAL_UNREAD = "the durable approval request could not be read; nothing was queued, try again";

/**
 * The routed queue of one forge enqueue, opened and closed by the console (issue #987). `enqueueForgeJob` sends a
 * decision on a durable approval to the queue of the host that owns its session, and unless it is handed a `routeFn`
 * it builds that queue itself, after the caller's connect phase: built while Valkey takes connections and answers
 * none, the add waited for as long as that connection took to give up (30.4 s measured), and the queue's close was
 * awaited. `open` is that `routeFn`: the routed queue through `connectedQueue`, under the same connect bound as the
 * first, or a throw tagged `routeUnreached` whose message is `connectedQueue`'s own sentence. The throw carries no
 * `valkeyMayStillRun`: nothing was asked of the routed queue, so nothing was sent. `close()` starts the close of the
 * queue that was opened and never waits for it, as every close of a paid enqueue.
 */
function routedQueueOf({ url, queueFn, parseConnectionFn, connectTimeoutMs }) {
  const opened = [];
  return {
    async open(name) {
      const connected = await connectedQueue({ url, options: { name }, queueFn, parseConnectionFn, connectTimeoutMs });
      if (!connected.queue) throw Object.assign(new Error(connected.unreachable), { routeUnreached: true });
      opened.push(connected.queue);
      return connected.queue;
    },
    close() {
      for (const queue of opened.splice(0)) void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
    },
  };
}

/**
 * What a forge enqueue that threw BEFORE any add was started answers (issue #987): nothing was queued, and why.
 * `enqueueForgeJob` checks before it adds, and each check throws with nothing sent: the routed queue that did not
 * connect is Valkey's (`{ unreachable }`); an approval whose request is not the item's active one any more, or whose
 * state could not be read, is a refusal in the preview's own words; anything else is a builder that refused the
 * job's fields, a refusal that names what it threw. Each of these read as "may or may not have been queued" while
 * the mark was set before the helper was called, and a builder's refusal as Valkey unreachable before that. Never
 * called once an add was started: from there only Valkey's own reply says nothing was queued.
 */
function forgeUnsent(err) {
  if (err?.routeUnreached === true) return { unreachable: err.message };
  if (err?.message === "approval-request-stale") return { refusal: APPROVAL_NOT_PENDING };
  if (err?.message === "approval-state-unavailable") return { refusal: APPROVAL_UNREAD };
  return { refusal: `the job could not be built (${boundedText(err?.message ?? String(err))}); nothing was queued` };
}

/**
 * Whether a forge enqueue's throw before any add came of a Valkey that did not answer (issue #987): the routed queue
 * that did not connect, and an approval state that could not be read (a read that failed or was not answered; a state
 * Valkey answered and the store could not use throws the same, and is taken the same way). After one of these no
 * further Valkey command is waited for, as after a lost answer. Its one caller is a re-run (a fork with it), for whose
 * job every other throw there is a builder's refusal, which Valkey had no part in: a command after it is answered as
 * any other. A stale approval is not among them: a re-run and a fork carry no `approvalRequestId`, so that throw is the
 * parked answer's alone, which has no touch intent to take back and does not ask this.
 */
const unansweredBeforeAdd = (err) => err?.routeUnreached === true || err?.message === "approval-state-unavailable";

/**
 * A local or cron enqueue whose add was answered and whose read back was not (`enqueueLocalJobReporting`'s
 * `existing: undefined`, issue #961): a job with this id is there, and whether this request made it or met an identical
 * one from the same minute is not known. Never `ok`, which says this request queued it.
 */
export const enqueueUnread = (what, jobId) => ({ invalid: `${what} was taken as ${jobId}; whether it is new or an identical one from this minute was not read back. ${LOOK_FIRST}`, partial: true, jobId });

/**
 * What a person does before a second try: preview again. No page lists every waiting job (the overview names the
 * first five of each reason, oldest first, and Fleet counts them), so a job that was just lost is found by the look
 * the preview itself makes (`queuedAlready`), which says when a run like it is already queued or running.
 */
export const LOOK_FIRST = "Preview it again first: the preview says when one is already queued or running";

/** The states of a job that has not ended, and the most of each one queue is asked for in a preview's look. */
const ALREADY_STATES = Object.freeze(["active", "waiting", "prioritized", "delayed", "paused"]);
export const ALREADY_PER_STATE = 200;

/** What a preview's look answers when it could not tell, and why: a queue it could not read, or a state with more jobs than it asks for. */
export const ALREADY_UNCHECKED = Object.freeze({ unchecked: true, why: "unread" });
export const ALREADY_CUT = Object.freeze({ unchecked: true, why: "cut" });
/**
 * Whether `job`, in `state`, has its automation's conditions before it (issue #1602): the worker ends a second one that meets it there.
 * Not only one held now: one that waits for a free place meets its conditions later, and which of the two it is is not read. One that
 * runs, or that lost its machine as it ran (`lost`), is past them. A fork's window is its own (issue #1360), so one in line says something
 * of the very same fork alone (`forkAlready`, run-fork.mjs) and nothing of a run again.
 */
export const waitsForConditions = (job, state) => state !== "active" && state !== "lost" && Array.isArray(job?.data?.waitFor) && job.data.waitFor.length > 0;
const ALREADY_WAITS = " While one waits for its automation's conditions, another can end without running.";

/**
 * Whether a run like the one a paid preview is about is already queued or running on `queues` (issue #961): the newest
 * job `match(job, state)` accepts as `{ jobId, queuedAt }`, null for none, `ALREADY_UNCHECKED` when a queue could not
 * be read, or `ALREADY_CUT` when no match was read and one state of a queue holds more than `ALREADY_PER_STATE` jobs.
 * Each state is asked for by itself, one more than the bound, so "more than were read" is said of a state that has
 * more and never of a queue whose states only add up to it. A paid start whose answer was lost says to preview again,
 * and a second try after the dedup window queues a second run with nothing to say so: this is what the preview says
 * instead. Never a refusal: a person may want a second run. Never throws; its caller's one-step timer is its bound.
 */
export async function queuedAlready(queues, match) {
  try {
    let cut = false;
    const hits = [];
    const waits = new Set();
    for (const q of queues) {
      if (typeof q?.getJobs !== "function") return ALREADY_UNCHECKED;
      const lists = await Promise.all(ALREADY_STATES.map((state) => q.getJobs([state], 0, ALREADY_PER_STATE)));
      lists.forEach((list, i) => {
        const jobs = (Array.isArray(list) ? list : []).filter(Boolean);
        if (jobs.length > ALREADY_PER_STATE) cut = true;
        for (const job of jobs.slice(0, ALREADY_PER_STATE)) if (match(job, ALREADY_STATES[i])) { hits.push(job); if (!job.data?.fork && waitsForConditions(job, ALREADY_STATES[i])) waits.add(job); }
      });
      // Issue #1422: one that waits for its machine is in none of those states, and runs once more.
      for (const job of await lostJobsOf(q)) if (match(job, "lost")) hits.push(job);
    }
    hits.sort((x, y) => (Number(y.timestamp) || 0) - (Number(x.timestamp) || 0));
    if (hits.length > 0) return { jobId: String(hits[0].id), queuedAt: Number.isFinite(hits[0].timestamp) ? hits[0].timestamp : null, ...(waits.size > 0 ? { waits: true } : {}) };
    return cut ? ALREADY_CUT : null;
  } catch {
    return ALREADY_UNCHECKED;
  }
}

/** The matches a preview looks for, each by what the job's own data or id says (never by a job id's digest, which carries the minute). */
export const ALREADY_MATCH = Object.freeze({
  /**
   * A local run (a `dispatch_run`, a re-run of one, a cron trigger's run) of this flow in this folder, whatever its
   * task. Never a scheduler's run that is still delayed: a cron trigger always has its next tick waiting for its time,
   * so counting it made the warning permanent for every folder and flow a cron trigger names. A tick whose time has
   * come is waiting or active, and is a run like any other.
   */
  local: ({ folder, flow }) => (job, state) => job?.data?.kind === "local" && job.data.folder === folder && job.data.flow === flow && !(state === "delayed" && cronRunOf(job.id)?.kind === SCHEDULER_JOB_PREFIX),
  /** A hand-fired run of this cron trigger (Fire now, a canary, `pi-dispatch run --trigger`): never its scheduler's next tick, which always waits. */
  manual: (triggerId) => (job) => typeof job?.id === "string" && job.id.startsWith(`${MANUAL_JOB_PREFIX}:${triggerId}:`),
  /**
   * Issue #1254: any run of a roadmap's trigger that is queued or running (by hand, by its cadence, or its schedule's
   * tick once its time came): Update now asks for one more update, never a second beside one already coming.
   */
  roadmap: (triggerId) => (job, state) => typeof job?.id === "string" && cronRunOf(job.id)?.id === triggerId && !(state === "delayed" && cronRunOf(job.id)?.kind === SCHEDULER_JOB_PREFIX),
  /** A forge run of this flow on this item. */
  forge: ({ kind, repo, target, flow }) => (job) => job?.data?.kind === kind && job.data.repo === repo && job.data.flow === flow && job.data.target?.type === target?.type && job.data.target?.number === target?.number,
});

/**
 * The line a preview adds for `queuedAlready`'s answer about `what` ("a run of flow fix for this folder"), or null for
 * none. `counts`: whether a confirm of this action counts against the hour's allowance, which a refused duplicate
 * still does.
 */
export function alreadyQueuedLine(what, already, { counts = false, fork = false } = {}) {
  if (!already) return null;
  if (already.unchecked === true) {
    return already.why === "cut"
      ? `Whether ${what} is already queued or running could not be checked: its queue holds more than ${ALREADY_PER_STATE} jobs of one state, and none of those read was one.`
      : `Whether ${what} is already queued or running could not be checked: its queue could not be read. Preview again before confirming.`;
  }
  const at = Number.isFinite(already.queuedAt) ? new Date(already.queuedAt) : null;
  const hhmm = at ? `, queued at ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` : "";
  // Issue #1360: a fork runs on a branch of its own beside any other run of its item, and only the very same fork is a duplicate.
  if (fork && already.same !== true) return `${what.charAt(0).toUpperCase()}${what.slice(1)} is already queued or running (${already.jobId}${hhmm}). The fork is one more run, on its own branch.`;
  return `${fork ? "This same fork" : `${what.charAt(0).toUpperCase()}${what.slice(1)}`} is already queued or running (${already.jobId}${hhmm}). Confirming asks for another: the queue refuses it while it takes it as a duplicate, and queues a second run after that.${already.waits === true ? ALREADY_WAITS : ""}${counts ? " A refused one still uses a start of this hour." : ""}`;
}

/** `queuedAlready` for a `dispatch_run`'s preview: this host's queue. */
export const dispatchRunAlready = ({ folder, flow, env = {}, ...deps } = {}) => queuedAlreadyOn({ ...deps, names: [localQueueName(env)], match: ALREADY_MATCH.local({ folder, flow }) });

/**
 * `queuedAlready` over the queues `names`, for a preview that opens no queue of its own (a `dispatch_run`'s, a fork's): the
 * console's bounded kind, one step under `timeoutMs`, each close started and never waited for.
 */
export async function queuedAlreadyOn({ url, names, match, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = PAID_PLAN_TIMEOUT_MS } = {}) {
  let queues = [];
  const release = () => {
    for (const queue of queues) void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
    queues = [];
  };
  const work = (async () => {
    for (const name of names) queues.push(queueFn(consoleQueueConnection(url, parseConnectionFn), { name, metaWrite: false }));
    return queuedAlready([...queues], match);
  })();
  try {
    return await within(work, timeoutMs, () => ALREADY_UNCHECKED);
  } catch {
    return ALREADY_UNCHECKED;
  } finally {
    release();
    work.then(release, release);
  }
}

/**
 * Plan a cancel of a job that never started (issue #737, `cancel-queued`). Free and writes nothing: one fleet discovery
 * and one `getJob` per queue asked (`openFleet`, `queue` first when given), the job's state, the scheduler's next instant
 * when it names a scheduler, and its waiting row (`readWaitingRow`, so the preview can say why it waits). The job's
 * `.data` is read inside this function for `recoveryOf` and `targetFor` alone, and never leaves it.
 *
 * Returns `{ plan: { jobId, queue, state, held, attemptsMade, stalledCounter, kind, target, waiting, approval?, question? } }`, where `held`
 * is whether the worker holds it on `run.waitFor` (its `wait:job` hash has a clock: the hold's keys go with it),
 * `waiting` its waiting row or null when that could not be read, and `target` the record's spelling (`targetFor`) or
 * null; `{ refusal, status }` (400 an id outside the charset, 404 a job no fleet queue holds, 409 a job the rules do
 * not cancel: `cancelQueuedRefusal`'s words); or `{ unreachable }` when Valkey did not answer within `timeoutMs`.
 * `projects`/`triggers` (the projects list and the triggers view, optional) name the row's project as `readWaiting` does.
 * `approval` (issue #1357) is on the plan of a job that answers an approval: `"ends"` where a worker already wrote its
 * decision, since the removal then ends the request too (`removeQueuedJob`), `"waits"` where the request asks a person again,
 * `"closed"` where it ended, `"unread"` where its store did not say. `question` (issue #1436) is on that of a job carrying the
 * answer to a question a skill asked, which the cancel ends: `"ends"` where a worker took the answer, `"endsOpen"` where none
 * did yet (a person who wants to answer again takes the answer back instead), `"unread"` where its store did not say.
 */
export async function planCancelQueued({ url, jobId, queue = null, projects = null, triggers = null, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500 } = {}) {
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { refusal: "a job id is letters, digits and . _ : -, at most 200 characters", status: 400 };
  if (queue !== null && (typeof queue !== "string" || queue === "")) return { refusal: "queue must be a queue name", status: 400 };
  let fleet = null;
  let redis = null;
  const release = releaseOf(() => fleet, () => redis);
  const work = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
    const found = await fleet.find(jobId, queue);
    if (!found) return { refusal: `${notInFleet(jobId, fleet)}; nothing was changed`, status: 404 };
    // The console's bounded client (issue #987): no read of this preview waits past its bound for a Valkey that stopped
    // answering, and its socket is dropped at once when the preview's own timer fires first.
    redis = boundedClient(redisFn, url);
    const state = await found.job.getState().catch(() => "unknown");
    // Issue #1422: a job its machine lost has failed, and runs once more by itself: that wait is cancelled as a queued job is.
    const lost = state === "failed" ? await lostWaitOf({ redis, queue: found.queue, job: found.job }) : null;
    if (lost !== null && !lost.row.cancelled) {
      return { plan: { jobId, queue: found.queue, state, held: false, machine: lost.host, attemptsMade: countOf(found.job.attemptsMade) ?? 0, stalledCounter: countOf(found.job.stalledCounter) ?? 0, kind: JOB_KIND_RE.test(found.job.name ?? "") ? found.job.name : null, target: targetOf(found.job.data), waiting: null } };
    }
    if (!WAITING_STATES.includes(state)) return { refusal: cancelQueuedRefusal("notQueued", { jobId, state }), status: 409 };
    const q = fleet.queueOf(found.queue);
    const refusal = await neverStartedRefusal(found.job, jobId, { redis, q });
    if (refusal !== null) return { refusal, status: 409 };
    const hold = await redis.hget(jobKey(jobId), "since");
    const row = await readWaitingRow(redis, { q, jobId, state, timeoutMs, projects, triggers, registry: { hosts: fleet.hosts, degraded: fleet.blind } });
    return {
      plan: {
        jobId,
        queue: found.queue,
        state,
        held: typeof hold === "string" && hold !== "",
        attemptsMade: 0,
        stalledCounter: 0,
        kind: typeof found.job.name === "string" && JOB_KIND_RE.test(found.job.name) ? found.job.name : null,
        target: targetOf(found.job.data),
        waiting: row?.row ?? null,
        ...(await approvalOfQueued(found.job.data, jobId, { redis, timeoutMs })),
        ...(await questionOfQueued(found.job, jobId, { redis, timeoutMs })),
      },
    };
  })();
  try {
    return await within(work, timeoutMs, () => ({ unreachable: "timed out reaching the queue" }));
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    // Started, never awaited (`releaseOf`). A read still in flight when the bound fired may open a client or a queue
    // after this; it is released when it settles.
    release();
    work.then(release, release);
  }
}

/** What a queued job's removal means for the approval request it answers, as `planCancelQueued`'s plan says it; `{}` for any other job. */
async function approvalOfQueued(data, jobId, { redis, timeoutMs }) {
  if (typeof data?.approvalRequestId !== "string") return {};
  const got = await within(makeApprovalStore({ redis }).read(data.approvalRequestId), timeoutMs, () => ({ error: "timeout" }));
  if (!got.ok) return { approval: "unread" };
  if (approvalTakenBy(got.request, jobId)) return { approval: "ends" };
  return { approval: got.request?.state === "pending" ? "waits" : "closed" };
}

/** The same of the question a queued job carries the answer to (issue #1436), by the worker's own rule; `{}` for any other job. */
async function questionOfQueued(job, jobId, { redis, timeoutMs }) {
  if (typeof redis?.get !== "function") return {};
  const got = await within(carriedQuestion(makeQuestionStore({ redis }), job.data ?? null, jobId, { queuedAt: job.timestamp ?? null }), timeoutMs, () => ({ error: "timeout" }));
  if (!got.ok) return { question: "unread" };
  const ends = carriedQuestionEnds(got, jobId);
  return ends === null ? {} : { question: ends, questionAsked: { flow: got.record.flow, runId: got.record.askedRunId } };
}

/** The `expect` a cancel-queued apply must carry (the plan's queue and counts), or the refusal for one that does not. */
function cancelExpectProblem(expect) {
  if (expect === null || typeof expect !== "object") return "the preview's queue, attemptsMade and stalledCounter are required";
  if (typeof expect.queue !== "string" || expect.queue === "") return "expect.queue must be the preview's queue";
  if (countOf(expect.attemptsMade) === null) return "expect.attemptsMade must be a non-negative integer";
  if (countOf(expect.stalledCounter) === null) return "expect.stalledCounter must be a non-negative integer";
  return null;
}

/**
 * Whether a job moved since the preview, by the never-started rule's moving parts (issue #737): its state, and the
 * attempts, stall count and finish instant on BullMQ's own `Job` (which reads them as the worker writes them). The
 * refusal sentence, or null when nothing moved: `started` for a job a worker took (an active or finished state, a finish
 * instant, counts that grew), `notQueued` for a state no waiting job is in, `changed` for a job gone or counts that moved
 * otherwise. Asked of the job the confirm re-found, and again of a fresh read right before the removal is sent.
 */
function movedSince(jobId, expect, job, state) {
  if (!job) return cancelQueuedRefusal("changed", { jobId });
  if (STARTED_STATES.includes(state)) return cancelQueuedRefusal("started", { jobId });
  if (!WAITING_STATES.includes(state)) return cancelQueuedRefusal("notQueued", { jobId, state });
  // BullMQ writes `finishedOn` only when a job finishes, and clears it when one is moved back to wait: a waiting job
  // that carries one finished an attempt since the preview.
  if (job.finishedOn !== undefined && job.finishedOn !== null) return cancelQueuedRefusal("started", { jobId });
  const attempts = countOf(job.attemptsMade);
  const stalled = countOf(job.stalledCounter);
  if (attempts !== expect.attemptsMade || stalled !== expect.stalledCounter) {
    const grew = (attempts ?? 0) > expect.attemptsMade || (stalled ?? 0) > expect.stalledCounter;
    return cancelQueuedRefusal(grew ? "started" : "changed", { jobId });
  }
  return null;
}

/**
 * The console's answer for a held job whose removal failed once its hold was cleared (`removeHeldJob`'s `cleared`: most
 * often a worker locked the job between the state read and the remove), from its state read again (`state`, "unknown"
 * when it could not be). Always `partial`, since the hold's keys are gone, and never the error's own words (BullMQ's,
 * or a client's, which can name a host): a job a worker took (an active or a finished state) started while its hold was
 * being cleared; any other is said to have lost its hold and stayed. Shared by `cancel-queued` and `cancelHeldJob`, so
 * neither sentence names a preview: the TUI's panel and the model's tool, which reach `cancelHeldJob`, show none.
 *
 * THE OUTCOME FIRST AND THE JOB ID LAST (`jobLast`), and NO OTHER MODULE'S WORDS in an answer that is `partial`: what
 * happened is the part of the audit row that matters most when part of the change may have been made, and an error's
 * words (up to 200 characters) could push it past the row's cut. With a 64-character id every partial sentence fits the
 * row's field whole (a test drives `cancelQueuedJob` and `cancelHeldJob` through every answer and holds each to it).
 */
export function heldClearedAnswer(jobId, state) {
  if (STARTED_STATES.includes(state)) return { invalid: jobLast("the job was not removed: it started while its hold was being cleared, and its hold's record is gone; look at the fleet", jobId), partial: true };
  return { invalid: jobLast("the job was not removed, though its hold was cleared: it may still be queued without one; cancel it again if the fleet shows it", jobId), partial: true };
}

/**
 * The answer for a held job's removal that `removeHeldJob` refused before anything was deleted (or after a first delete
 * that failed with the hold read back in place): nothing was changed, in its words (`theirWords`), the job named last.
 * Shared by `cancel-queued` and `cancelHeldJob`.
 */
export const heldRefused = (jobId, text) => ({ invalid: jobLast(theirWords(text, jobId), jobId) });

/**
 * A cancel that removed nothing because the question store gave no answer (issue #1436): whether the question its job answers
 * ended is not known, so the answer is `partial`. A job whose question did end refuses itself. Shared by both cancels.
 */
export const questionEndUnread = (jobId) => ({ invalid: jobLast("the job was not removed: whether the question it answers ended could not be read; cancel it again", jobId), partial: true });

/** The refusal when the job could not be read again right before its removal: nothing was sent, so nothing changed. */
const unreadBeforeRemoval = (jobId) => jobLast("the job could not be read again right before its removal, so it was not removed; nothing was changed", jobId);

/**
 * The answer for a removal BullMQ refused (`raced`) whose job could not be read back: the remove may have landed, so
 * `partial`, in the console's words alone (`heldClearedAnswer`'s rule).
 */
const removalUnreadBack = (jobId) => ({ invalid: jobLast("the job may or may not have been removed: its removal failed and it could not be read back; look at the fleet", jobId), partial: true });

/**
 * The answer for a removal whose outcome is not known: asked for and not answered within the bound (`unanswered`), or
 * answered in a way this console cannot read. True whatever was or was not sent, since the bound covers the removal's
 * first reads as well as its writes: it never says the removal was sent, nor that it was not. `held` (the re-checks
 * read a hold) names the hold too, whose keys go first; a hold that came after that read is still covered, since "may
 * or may not have been removed" claims nothing about one. The outcome first and the id last (`heldClearedAnswer`).
 */
export function removalUnknown(jobId, held, unanswered) {
  const gone = held ? "the job or its hold may or may not be gone: their removal" : "the job may or may not have been removed: its removal";
  const how = unanswered ? "was asked for and not answered within the bound" : "answered in a way this console cannot read";
  return { invalid: jobLast(`${gone} ${how}; look at the fleet`, jobId), partial: true };
}

/**
 * A held job's cancel that was asked for and not answered within its bound (`cancelHeldJob`'s, and `cancel-queued`'s
 * for a held job): `removalUnknown`'s held sentence, so the two doors say one thing of one outcome, `{ invalid, partial }`.
 */
export const heldRemovalUnanswered = (jobId) => removalUnknown(jobId, true, true);

/**
 * A sentence another module wrote, as an answer may carry it: control bytes made spaces, at most 200 characters. The
 * way a cancel's or a planner's answer carries an error's own words (BullMQ's, a client's, a parse of a job's data);
 * the file funnels' validation sentences, the console's own words about the operator's file, stay whole.
 */
export function boundedText(text) {
  return scrubControls(String(text ?? "no reason given")).slice(0, 200);
}

/**
 * Cancel a job that never started (issue #737), after the preview `planCancelQueued` made. `expect` is the plan's `{
 * queue, attemptsMade, stalledCounter }`. Re-finds the job (the preview's queue first) and refuses, in
 * `cancelQueuedRefusal`'s words, a job that moved to another queue or moved since the preview (`movedSince`), and any
 * job the never-started rules now refuse (re-checked, the scheduler's next run included). Then the worker's
 * `removeQueuedJob` (its held keys first, then the job, then its defer record), with a guard that reads the job's state
 * and hash again right before the removal is sent and refuses by `movedSince` once more: BullMQ's remove checks only the
 * lock and the scheduler, and would remove a job a worker took and finished, or failed back to the delayed set, in the
 * round trips since the re-check. What remains is the one round trip between that read and the remove; for a held job,
 * `removeHeldJob`'s own steps (its state read again, then the hold's deletes) come between, and a worker that takes the
 * job there is refused by its lock after the hold was cleared (`heldClearedAnswer`).
 *
 * ONE RULE for what it answers: "nothing was changed" only when nothing was. The re-checks change nothing, so that is
 * each of their refusals, and `{ unreachable }` (Valkey did not answer them within `timeoutMs`). Then the removal is
 * asked for, and bounded by `timeoutMs` as ONE step: its own reads (the hold's hash, the guard's, `removeHeldJob`'s) and
 * its writes alike. Of its answers, nothing was changed after the guard's refusal (nothing was sent), `removeHeldJob`'s
 * refusal before its first delete or after a first delete that failed with the hold read back in place (`{ invalid }`
 * without `cleared`), and a removal BullMQ refused while the job was read back in place (`{ raced }` with
 * a state: its remove is one script, so a job still there was not removed; a worker's lock is `started`). Every other
 * answer is `{ invalid, partial: true }`: a bound that fired (which can be before anything was sent or after, so it says
 * only that the removal was asked for and may have landed: `removalUnknown`), a throw or an answer this does not know,
 * a job not read back, and a held job whose removal failed after its hold was cleared (`heldClearedAnswer`, from its
 * state read again).
 *
 * Returns `{ ok: true, jobId, queue, held, approval?, question?, left? }`, `{ invalid }`, `{ invalid, partial: true }` or
 * `{ unreachable }`, where `approval` and `question` are `removeQueuedJob`'s words of a request the job had taken and of a
 * question it carried the answer to (issue #1436), and `left` says its question ended while the job itself could not be
 * removed, so it refuses itself. Answers
 * within `timeoutMs` for each phase whatever Valkey does: its queues' close is started, never awaited (`releaseOf`).
 * `removeQueuedJobFn` is a seam (the worker's `removeQueuedJob` by default). `lifecycleFeed` (issue #1136) is the
 * caller's job lifecycle feed, where the removed job's lines are written; null writes none. `alsoGuard(job, redis)` (issue
 * #1357) is one more question that last look asks, of the job as it is then: null to go on, else the refusal's sentence.
 */
export async function cancelQueuedJob({ url, jobId, expect, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, removeQueuedJobFn = removeQueuedJob, timeoutMs = 2500, touchStore = undefined, touchOutbox = null, now = Date.now, interventionOrigin = "human", lifecycleFeed = null, alsoGuard = null } = {}) {
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { invalid: "a job id is letters, digits and . _ : -, at most 200 characters" };
  const problem = cancelExpectProblem(expect);
  if (problem) return { invalid: problem };
  let fleet = null;
  let redis = null;
  const release = releaseOf(() => fleet, () => redis);
  // The re-checks: everything before the removal, which changes nothing and so may answer unreachable on a timeout.
  const check = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs });
    const found = await fleet.find(jobId, expect.queue);
    if (!found || found.queue !== expect.queue) return { invalid: cancelQueuedRefusal("changed", { jobId }) };
    const state = await found.job.getState().catch(() => "unknown");
    if (typeof expect.machine === "string") {
      if (state !== "failed" || countOf(found.job.attemptsMade) !== expect.attemptsMade) return { invalid: cancelQueuedRefusal(state === "failed" ? "changed" : "started", { jobId }) };
      redis = boundedClient(redisFn, url);
      return { lost: await cancelLost({ redis, queue: found.queue, job: found.job }), queue: found.queue };
    }
    const moved = movedSince(jobId, expect, found.job, state);
    if (moved !== null) return { invalid: moved };
    // The console's bounded client (issue #987): the removal writes through it (the hold's keys, the defer record), so a
    // command a Valkey took and never answered ends at the bound, and one that was not sent by then is never sent later.
    redis = boundedClient(redisFn, url);
    const q = fleet.queueOf(found.queue);
    const refusal = await neverStartedRefusal(found.job, jobId, { redis, q });
    if (refusal !== null) return { invalid: refusal };
    // Whether a hold's keys go with it, for an answer that cannot say what landed. Only words: the removal's own read of
    // the hash decides the path, and a read that fails here is no hold named.
    const hold = await Promise.resolve()
      .then(() => redis.hget(jobKey(jobId), "since"))
      .catch(() => null);
    return { found, q, state, held: typeof hold === "string" && hold !== "" };
  })();
  try {
    const checked = await within(check, timeoutMs, () => ({ unreachable: "timed out reaching the queue" }));
    if (Object.hasOwn(checked, "lost")) return checked.lost === "cancelled" ? { ok: true, jobId, queue: checked.queue, held: false } : { invalid: cancelQueuedRefusal(checked.lost === "going" ? "started" : "changed", { jobId }) };
    if (!checked.found) return checked;
    const { found, q, state, held } = checked;
    // The state first, then the job's hash (a fresh `getJob`, BullMQ's own reading of `atm`, `stc` and `finishedOn`): a
    // job that finishes or fails back between the two reads is caught by the hash, and one a worker takes after it is
    // locked, which the remove refuses. A read that fails refuses: nothing has been sent yet.
    const guard = async () => {
      try {
        const now = await found.job.getState();
        const fresh = await q.getJob(jobId);
        return movedSince(jobId, expect, fresh ?? null, now) ?? (alsoGuard === null ? null : await alsoGuard(fresh, redis));
      } catch {
        return unreadBeforeRemoval(jobId);
      }
    };
    let res;
    try {
      res = await within(Promise.resolve().then(() => removeQueuedJobFn({ redis, queue: q, job: found.job, jobId, state, guard, touchStore, touchOutbox, now, interventionOrigin, feed: lifecycleFeed })), timeoutMs, () => ({ timedOut: true }));
    } catch {
      return removalUnknown(jobId, held, false);
    }
    // `partial`: the removal was asked for, so the job may be gone or its hold may be. The console's bar then says it did
    // not finish, never "nothing was changed" (actions.mjs `funnelResult`, the confirm's `partial` state).
    if (res?.timedOut) return removalUnknown(jobId, held, true);
    if (res?.questionUnread !== undefined) return questionEndUnread(jobId);
    if (res?.ok) return { ok: true, jobId, queue: found.queue, held: res.held === true, ...(res.approval ? { approval: res.approval } : {}), ...(res.question ? { question: res.question } : {}), ...(res.left !== undefined ? { left: true } : {}), ...(res.touchWarning ? { touchWarning: res.touchWarning } : {}) };
    // The guard refused: nothing was sent.
    if (res !== null && typeof res === "object" && Object.hasOwn(res, "refused")) return { invalid: typeof res.refused === "string" ? res.refused : unreadBeforeRemoval(jobId) };
    if (typeof res?.invalid === "string" && res.cleared === true) {
      const after = await within(Promise.resolve().then(() => found.job.getState()).catch(() => "unknown"), timeoutMs, () => "unknown");
      return heldClearedAnswer(jobId, after);
    }
    // `removeHeldJob`'s refusal before anything was deleted (or a first delete that failed with the hold read back in
    // place): its own sentence, or a client's error, bounded either way, the job named last.
    if (typeof res?.invalid === "string") return heldRefused(jobId, res.invalid);
    if (res?.notQueued) return { invalid: STARTED_STATES.includes(res.state) ? cancelQueuedRefusal("started", { jobId }) : cancelQueuedRefusal("notQueued", { jobId, state: String(res.state ?? "in an unknown state") }) };
    if (res?.localSignalChanged) return { invalid: jobLast(`local event cancellation ${res.localSignalChanged === "yes" ? "was stored" : "may be stored"}; queue removal is unconfirmed; cancel again; later events stay eligible`, jobId), partial: true };
    if (res?.raced) {
      // Not read back: BullMQ's own "unknown" (in no list) or a read that failed. The remove may have landed.
      if (typeof res.state !== "string" || res.state === "unknown") return removalUnreadBack(jobId);
      if (STARTED_STATES.includes(res.state)) return { invalid: cancelQueuedRefusal("started", { jobId }) };
      // What happened first, then BullMQ's words, then the job: a long error is what the audit row's cut may take.
      return { invalid: jobLast(`the job could not be removed: it is ${res.state} now; nothing was changed; the remove failed with: ${theirWords(res.error?.message ?? res.error, jobId)}`, jobId) };
    }
    return removalUnknown(jobId, held, false);
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    release();
    check.then(release, release);
  }
}

// ── Start now (issue #1336) ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * The reasons Start now lifts, with what it skips: a dated request's date, or its wait check. The console's own table
 * (`START_NOW_WHYS`, wait-words.mjs) is held equal to this one by a test; this is the planner's, so a page cannot offer
 * what the planner refuses or the other way round.
 */
export const START_NOW_SKIP_OF = Object.freeze({ "deferred-start": "date", "wait-hold": "check", "wait-throttled": "check", "wait-unclear": "check" });

/** The words a Start now preview or confirm refuses with, the job named last (`jobLast`), each saying nothing changed. */
export function startNowRefusal(kind, { jobId, state, why } = {}) {
  const words = {
    notHeld: `it is ${state ?? "in an unknown state"} now, not held on the delayed set, so there is nothing to start now; nothing was changed`,
    unread: "its wait could not be read, so what Start now would skip is not known; nothing was changed",
    due: "it is past its due and waits only for a free worker, so Start now has nothing to skip; nothing was changed",
    reason: `it waits for something Start now does not lift (${why ?? "no reason recorded"}): only a dated request's date or a wait check can be skipped; nothing was changed`,
    changed: "it changed since the preview: its wait is not the one the preview read; preview again; nothing was changed",
    moved: "it moved since the preview: a worker took it or it is no longer held; nothing was changed",
  }[kind];
  return jobLast(words, jobId);
}

/**
 * Plan a Start now (issue #1336): free and writes nothing. One fleet discovery and one `getJob` per queue asked (the
 * preview's `queue` first), the job's state, and its waiting row (`readWaitingRow`, the worker's record for its present
 * wait). A job that is not delayed, past its due, or held for a reason Start now does not lift is refused. The job's
 * `.data` is read inside this function for its wait profiles' names, its trigger's own `after` and its target alone,
 * and never leaves it but as those.
 *
 * Returns `{ plan: { jobId, queue, why, skip, recordedAt, untilAt, target, profiles, afterAhead, waiting } }`, `{ refusal,
 * status }` or `{ unreachable }` past `timeoutMs`.
 */
export async function planStartNow({ url, jobId, queue = null, projects = null, triggers = null, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, now = Date.now } = {}) {
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { refusal: "a job id is letters, digits and . _ : -, at most 200 characters", status: 400 };
  if (queue !== null && (typeof queue !== "string" || queue === "")) return { refusal: "queue must be a queue name", status: 400 };
  let fleet = null;
  let redis = null;
  const release = releaseOf(() => fleet, () => redis);
  const work = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
    const found = await fleet.find(jobId, queue);
    if (!found) return { refusal: `${notInFleet(jobId, fleet)}; nothing was changed`, status: 404 };
    redis = boundedClient(redisFn, url);
    const state = await found.job.getState().catch(() => "unknown");
    if (state !== "delayed") return { refusal: startNowRefusal("notHeld", { jobId, state }), status: 409 };
    const read = await readWaitingRow(redis, { q: fleet.queueOf(found.queue), jobId, state, now, timeoutMs, projects, triggers, registry: { hosts: fleet.hosts, degraded: fleet.blind } });
    if (read?.unreachable) return { unreachable: "the job's wait could not be read" };
    const row = read?.row ?? null;
    const refused = startNowRowRefusal(jobId, row);
    if (refused !== null) return { refusal: refused, status: 409 };
    const data = found.job.data;
    return {
      plan: {
        jobId,
        queue: found.queue,
        why: row.why,
        skip: START_NOW_SKIP_OF[row.why],
        recordedAt: row.recordedAt,
        untilAt: row.untilAt,
        target: targetOf(data),
        profiles: waitProfileNames(data ?? {}),
        // Whether the trigger's own `after` is still ahead: past the date, it holds the job until then.
        afterAhead: (afterMs(data ?? {}) ?? 0) > now(),
        waiting: row,
      },
    };
  })();
  try {
    return await within(work, timeoutMs, () => ({ unreachable: "timed out reaching the queue" }));
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    release();
    work.then(release, release);
  }
}

/** Why a waiting row is no Start now, in `startNowRefusal`'s words, or null when it is one. */
function startNowRowRefusal(jobId, row) {
  if (row === null || typeof row !== "object") return startNowRefusal("unread", { jobId });
  if (row.bucket === "due") return startNowRefusal("due", { jobId });
  if (row.known !== true || !Object.hasOwn(START_NOW_SKIP_OF, row.why) || !Number.isSafeInteger(row.recordedAt)) return startNowRefusal("reason", { jobId, why: typeof row.why === "string" ? row.why : null });
  return null;
}

/** The `expect` a Start now confirm must carry (the plan's queue, reason and the record's instant), or the refusal. */
function startNowExpectProblem(expect) {
  if (expect === null || typeof expect !== "object") return "the preview's queue, reason and record instant are required";
  if (typeof expect.queue !== "string" || expect.queue === "") return "expect.queue must be the preview's queue";
  if (!Object.hasOwn(START_NOW_SKIP_OF, expect.why)) return "expect.why must be a reason Start now lifts";
  if (!Number.isSafeInteger(expect.recordedAt) || expect.recordedAt < 0) return "expect.recordedAt must be the record's instant";
  return null;
}

/**
 * Start a held job now (issue #1336), after the preview `planStartNow` made. `expect` is the plan's `{ queue, why,
 * recordedAt }`; `by` the console token name that confirms. Re-finds the job on the preview's queue and refuses, in
 * `startNowRefusal`'s words, one that is no longer delayed or whose wait is not the one the preview read (another
 * reason, or another deferral: a new record has a new `at`). Then two writes:
 *   1. the mark, `wait:start:<id>` (`startNowValue`: what it skips, when, and who), with its TTL, which the worker's wait
 *      gate honours at the job's next pickup (wait-state.mjs);
 *   2. the promote, BullMQ's own (`Job.promote`, one script that moves the job only while it is in the delayed set), so
 *      the next pickup is now.
 * A promote that fails means the job moved since the re-check (a worker took it, or it was woken and deferred again):
 * the mark is taken back by a compare-and-delete on its own value and the answer says the job moved. A promote that
 * succeeds is the whole change; the mark that rides with it is honoured by any worker that knows it, and a worker older
 * than it holds the job to its date or asks its check again, as it did before (its next pickup is now either way).
 *
 * Returns `{ ok: true, jobId, queue, skip }`, `{ invalid }`, `{ invalid, partial: true }` (the mark was written and the
 * promote's outcome is not known) or `{ unreachable }` (nothing was written).
 */
export async function startNowJob({ url, jobId, expect, by, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, now = Date.now } = {}) {
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { invalid: "a job id is letters, digits and . _ : -, at most 200 characters" };
  const problem = startNowExpectProblem(expect);
  if (problem) return { invalid: problem };
  const skip = START_NOW_SKIP_OF[expect.why];
  const value = startNowValue({ skip, atMs: now(), by });
  if (value === null) return { invalid: "Start now needs the console name of the person who asks; nothing was changed" };
  let fleet = null;
  let redis = null;
  const release = releaseOf(() => fleet, () => redis);
  const check = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs });
    const found = await fleet.find(jobId, expect.queue);
    if (!found || found.queue !== expect.queue) return { invalid: startNowRefusal("moved", { jobId }) };
    const state = await found.job.getState().catch(() => "unknown");
    if (state !== "delayed") return { invalid: startNowRefusal("moved", { jobId }) };
    redis = boundedClient(redisFn, url);
    const read = await readWaitingRow(redis, { q: fleet.queueOf(found.queue), jobId, state, now, timeoutMs });
    if (read?.unreachable) return { unreachable: "the job's wait could not be read again" };
    const row = read?.row ?? null;
    if (startNowRowRefusal(jobId, row) !== null || row.why !== expect.why || row.recordedAt !== expect.recordedAt) return { invalid: startNowRefusal("changed", { jobId }) };
    return { found };
  })();
  try {
    const checked = await within(check, timeoutMs, () => ({ unreachable: "timed out reaching the queue" }));
    if (!checked.found) return checked;
    const key = startNowKey(jobId);
    try {
      await within(Promise.resolve().then(() => redis.set(key, value, "PX", START_NOW_TTL_MS)), timeoutMs, () => Promise.reject(new Error("timed out")));
    } catch {
      // A SET the bound cut may still land, and then the job starts at its next pickup at its own time, skipping the wait
      // a person asked to skip: said so, never "nothing was changed".
      return { invalid: jobLast("the start may or may not have been written (Valkey did not answer in time); if it was, the job skips its wait at its next pickup, at its own time; look at the fleet", jobId), partial: true };
    }
    try {
      await within(Promise.resolve().then(() => checked.found.job.promote()), timeoutMs, () => Promise.reject(Object.assign(new Error("timed out"), { unanswered: true })));
    } catch (err) {
      if (err?.unanswered === true) return { invalid: jobLast("the start was written and its promote was asked for and not answered within the bound; it starts at its next pickup, now or at its own time; look at the fleet", jobId), partial: true };
      // BullMQ refused the promote (the job is no longer delayed): take the mark back, only if it is still ours.
      await within(Promise.resolve().then(() => redis.eval(START_NOW_CAD_LUA, 1, key, value)), timeoutMs, () => null).catch(() => null);
      return { invalid: startNowRefusal("moved", { jobId }) };
    }
    return { ok: true, jobId, queue: checked.found.queue, skip };
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    release();
    check.then(release, release);
  }
}

/** Delete a key only while it still holds the value this writer wrote (Start now's mark, a cooldown read at preview). */
const START_NOW_CAD_LUA = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return -1 end";

// ── Change when a held job starts (issue #1361) ──────────────────────────────────────────────────────────────────────

/** The checks the machines on a job's queue can ask (`limits.checksOf`, `waitChecksOf`), or null where that is not known. */
const declaredFor = (limits, queue) => (typeof limits.checksOf === "function" ? limits.checksOf(queue) : limits.declared ?? null);
const heldDigest = (raw) => createHash("sha256").update(raw).digest("hex");

/** One held job for a change: where it is, its waiting row, its data as stored and its hold's own hash; or why not. `whys` are the waits the change is for. */
async function readHeldForChange({ fleet, redis, jobId, queue, now, timeoutMs, projects = null, triggers = null, whys = HELD_CHANGE_WHYS }) {
  const found = await fleet.find(jobId, queue);
  if (!found) return { refusal: `${notInFleet(jobId, fleet)}; nothing was changed`, status: 404 };
  const state = await found.job.getState().catch(() => "unknown");
  if (state !== "delayed") return { refusal: heldChangeRefusal("notHeld", { jobId, state }), status: 409 };
  const q = fleet.queueOf(found.queue);
  const read = await readWaitingRow(redis, { q, jobId, state, now, timeoutMs, projects, triggers });
  if (read?.unreachable || !read?.row) return { refusal: heldChangeRefusal("unread", { jobId }), status: 503 };
  const row = read.row;
  if (row.known !== true || !whys.includes(row.why) || !Number.isSafeInteger(row.recordedAt)) return { refusal: heldChangeRefusal("reason", { jobId }), status: 409 };
  const raw = await redis.hget(queueKeyOf(q, jobId), "data");
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }
  if (typeof raw !== "string" || data === null || typeof data !== "object" || Array.isArray(data)) return { refusal: heldChangeRefusal("unread", { jobId }), status: 503 };
  const hold = (await redis.hgetall(jobKey(jobId))) ?? {};
  return { found, q, row, raw, data, hold };
}

/**
 * Plan another time or check for a held job (issue #1361): free and writes nothing. Refuses a job that is not held on one, a
 * change the worker would end the job for (`heldChangeOf`), and one that changes nothing. Returns `{ plan: { jobId, queue, why,
 * recordedAt, digest, target, was, will, dated, labelled, ownAfter, checked, sinceAt, waiting } }`, `{ refusal, status }` or
 * `{ unreachable }`. `checked` is how many checks it has used, null where its hold said nothing.
 */
export async function planHeldChange({ url, jobId, queue = null, after = null, check = HELD_CHECK_KEEP, limits = {}, projects = null, triggers = null, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, now = Date.now } = {}) {
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { refusal: "a job id is letters, digits and . _ : -, at most 200 characters", status: 400 };
  if (queue !== null && (typeof queue !== "string" || queue === "")) return { refusal: "queue must be a queue name", status: 400 };
  let fleet = null;
  let redis = null;
  const release = releaseOf(() => fleet, () => redis);
  const work = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
    redis = boundedClient(redisFn, url);
    const held = await readHeldForChange({ fleet, redis, jobId, queue, now, timeoutMs, projects, triggers });
    if (held.refusal) return held;
    const change = heldChangeOf(held.data, { after, check }, { ...limits, declared: declaredFor(limits, held.found.queue), now: now() });
    if (change.refusal) return { refusal: heldChangeRefusal(change.refusal, { jobId, name: change.name }), status: 400 };
    const checks = Number(held.hold.checks);
    const since = Number(held.hold.since);
    return {
      plan: {
        jobId, queue: held.found.queue, why: held.row.why, recordedAt: held.row.recordedAt, digest: heldDigest(held.raw), target: targetOf(held.data),
        was: change.was, will: change.will, dated: change.dated, labelled: change.labelled, ownAfter: change.ownAfter, waiting: held.row,
        checked: held.hold.since ? (Number.isSafeInteger(checks) ? checks : 0) : null, sinceAt: Number.isSafeInteger(since) && since > 0 ? since : null,
      },
    };
  })();
  try {
    return await within(work, timeoutMs, () => ({ unreachable: "timed out reaching the queue" }));
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    release();
    work.then(release, release);
  }
}

/**
 * Put a held job's new wait in place, in one step: only while it is still delayed and its data is the bytes the preview read.
 * A Start now asked before it goes, since it would skip the new wait. The hold's own hash is brought along where there is one:
 * the time and the words a page draws, no answer of a check it no longer waits for, and the wake that lets a dated job read its
 * new date at its next pickup (`takeWake`). The rest, its lease and its next look, the worker's gate writes when it picks it up.
 * KEYS: the delayed set, the job, its hold, its Start now mark. ARGV: id, data as read, data now, the time or "", the label, the
 * instant, "1" where a check is new, then each answer field to drop. A new check starts with no fault of the one before it; how
 * often the job was checked stays, since that is the job's own bound.
 */
const HELD_CHANGE_LUA = `if redis.call('ZSCORE', KEYS[1], ARGV[1]) == false then return -1 end
if redis.call('HGET', KEYS[2], 'data') ~= ARGV[2] then return -2 end
redis.call('HSET', KEYS[2], 'data', ARGV[3])
redis.call('DEL', KEYS[4])
if redis.call('HGET', KEYS[3], 'since') then
  if ARGV[4] == '' then redis.call('HDEL', KEYS[3], 'after') else redis.call('HSET', KEYS[3], 'after', ARGV[4]) end
  redis.call('HSET', KEYS[3], 'label', ARGV[5], 'wakeAt', ARGV[6])
  if ARGV[7] == '1' then redis.call('HDEL', KEYS[3], 'faults') end
  for i = 8, #ARGV do redis.call('HDEL', KEYS[3], ARGV[i]) end
end
return 1`;

/**
 * Change when a held job starts (issue #1361), after `planHeldChange`. `expect` is the plan's `{ queue, why, recordedAt, digest }`.
 * Reads the job again and refuses one that moved or changed since, writes the new wait (`HELD_CHANGE_LUA`), then wakes it
 * (`Job.promote`) so a worker holds it to the new wait now, and not at the old time. The gate judges it as any wait: nothing
 * here starts a job. A wake that did not take leaves the change standing, and says when it is looked at.
 *
 * Returns `{ ok: true, jobId, queue, woken }`, `{ invalid }`, `{ invalid, partial: true }` or `{ unreachable }`.
 */
export async function changeHeldJob({ url, jobId, after = null, check = HELD_CHECK_KEEP, limits = {}, expect, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, now = Date.now } = {}) {
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { invalid: "a job id is letters, digits and . _ : -, at most 200 characters" };
  if (expect === null || typeof expect !== "object" || typeof expect.queue !== "string" || expect.queue === "" || !HELD_CHANGE_WHYS.includes(expect.why) || !Number.isSafeInteger(expect.recordedAt) || !/^[0-9a-f]{64}$/.test(expect.digest ?? "")) return { invalid: "the preview's queue, reason, record instant and digest are required" };
  let fleet = null;
  let redis = null;
  const release = releaseOf(() => fleet, () => redis);
  const work = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs });
    redis = boundedClient(redisFn, url);
    const held = await readHeldForChange({ fleet, redis, jobId, queue: expect.queue, now, timeoutMs });
    if (held.refusal) return { invalid: held.status === 503 ? held.refusal : heldChangeRefusal("moved", { jobId }) };
    if (held.found.queue !== expect.queue) return { invalid: heldChangeRefusal("moved", { jobId }) };
    if (held.row.why !== expect.why || held.row.recordedAt !== expect.recordedAt || heldDigest(held.raw) !== expect.digest) return { invalid: heldChangeRefusal("changed", { jobId }) };
    const at = now();
    const change = heldChangeOf(held.data, { after, check }, { ...limits, declared: declaredFor(limits, held.found.queue), now: at });
    if (change.refusal) return { invalid: heldChangeRefusal(change.refusal, { jobId, name: change.name }) };
    return { held, change, at };
  })();
  try {
    const ready = await within(work, timeoutMs, () => ({ unreachable: "timed out reaching the queue" }));
    if (!ready.held) return ready;
    const { held, change, at } = ready;
    const fresh = change.will.checks.some((name) => !change.was.checks.includes(name));
    const holds = Math.max(change.will.at ?? 0, change.ownAfter ?? 0);
    const dropped = change.was.checks.filter((name) => !change.will.checks.includes(name)).map((name) => `a:${name}`);
    let wrote;
    try {
      wrote = await within(Promise.resolve().then(() => redis.eval(HELD_CHANGE_LUA, 4, queueKeyOf(held.q, QUEUE_KEY.delayed), queueKeyOf(held.q, jobId), jobKey(jobId), startNowKey(jobId), jobId, held.raw, JSON.stringify(change.data), holds > 0 ? String(holds) : "", waitLabel(change.data) ?? "", String(at), fresh ? "1" : "", ...dropped)), timeoutMs, () => Promise.reject(new Error("timed out")));
    } catch {
      return { invalid: jobLast("the change may or may not have been written (Valkey did not answer in time); look at the job", jobId), partial: true };
    }
    if (Number(wrote) === -2) return { invalid: heldChangeRefusal("changed", { jobId }) };
    if (Number(wrote) !== 1) return { invalid: heldChangeRefusal("moved", { jobId }) };
    const woken = await within(Promise.resolve().then(() => held.found.job.promote()).then(() => true), timeoutMs, () => false).catch(() => false);
    return { ok: true, jobId, queue: held.found.queue, woken };
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    release();
    work.then(release, release);
  }
}

// ── Start a waiting job on another model, this one time (issue #1734) ────────────────────────────────────────────────

/** Another model in a waiting job's data, only while it still waits and its data is what the preview read. KEYS: the delayed set, the job. ARGV: id, data as read, data now. */
const OTHER_MODEL_LUA = `if redis.call('ZSCORE', KEYS[1], ARGV[1]) == false then return -1 end
if redis.call('HGET', KEYS[2], 'data') ~= ARGV[2] then return -2 end
redis.call('HSET', KEYS[2], 'data', ARGV[3])
return 1`;
const otherModelRefusal = (kind, jobId) => `${jobId}: ${OTHER_MODEL_REFUSALS[kind]}`;

/** The waiting job and what it becomes on `ref`: `{ held, data }`, or `{ refusal, status }`. */
async function readForOtherModel({ fleet, redis, jobId, queue, ref, onPlans, allowed, now, timeoutMs }) {
  const held = await readHeldForChange({ fleet, redis, jobId, queue, now, timeoutMs, whys: OTHER_MODEL_WHYS });
  if (held.refusal) return { refusal: held.status === 404 ? held.refusal : otherModelRefusal(held.status === 503 ? "unread" : "reason", jobId), status: held.status };
  if (held.row.payer === "credit") return { refusal: otherModelRefusal("credit", jobId), status: 409 };
  const change = otherModelOf(held.data, ref, { onPlans, allowed });
  if (change.refusal) return { refusal: otherModelRefusal(change.refusal, jobId), status: change.refusal === "model" ? 400 : 409 };
  return { held, data: change.data };
}

/**
 * Plan a start on another model (issue #1734): free, and it writes nothing. `ref` is `provider/model`, `onPlans` the providers a login pays here and
 * `allowed` the deployment's list. Returns `{ plan: { jobId, queue, why, recordedAt, digest, target, was, data } }`, `was` the model it had where it names one and `data` what the job becomes, for its
 * price; `{ refusal, status }` or `{ unreachable }`.
 */
export async function planOtherModel({ url, jobId, queue = null, ref, onPlans = [], allowed = null, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, now = Date.now } = {}) {
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { refusal: "a job id is letters, digits and . _ : -, at most 200 characters", status: 400 };
  let fleet = null;
  let redis = null;
  const release = releaseOf(() => fleet, () => redis);
  const work = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
    redis = boundedClient(redisFn, url);
    const got = await readForOtherModel({ fleet, redis, jobId, queue, ref, onPlans, allowed, now, timeoutMs });
    if (got.refusal) return got;
    const { held, data } = got;
    return { plan: { jobId, queue: held.found.queue, why: held.row.why, recordedAt: held.row.recordedAt, digest: heldDigest(held.raw), target: targetOf(held.data), was: typeof held.data.model === "string" ? held.data.model : null, data } };
  })();
  try {
    return await within(work, timeoutMs, () => ({ unreachable: "timed out reaching the queue" }));
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    release();
    work.then(release, release);
  }
}

/**
 * Start a waiting job on another model (issue #1734), after `planOtherModel`; `expect` is the plan's `{ queue, digest }`. The job is read and judged
 * again, its model written in one step only while it still waits with the same data (`OTHER_MODEL_LUA`), and then it is woken. A worker picks it up as
 * any job, with every limit and check. `{ ok: true, jobId, queue, woken }`, `{ invalid }`, `{ invalid, partial: true }` or `{ unreachable }`.
 */
export async function startOnOtherModel({ url, jobId, ref, onPlans = [], allowed = null, expect, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, now = Date.now } = {}) {
  if (typeof expect?.queue !== "string" || !/^[0-9a-f]{64}$/.test(expect?.digest ?? "")) return { invalid: "the preview's queue and digest are required" };
  let fleet = null;
  let redis = null;
  let sent = false;
  let late = false;
  const release = releaseOf(() => fleet, () => redis);
  const unsure = { invalid: `${jobId}: the other model may or may not have been written, since Valkey did not answer in time. Its page says which one it is on`, partial: true };
  const work = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs });
    redis = boundedClient(redisFn, url);
    const got = await readForOtherModel({ fleet, redis, jobId, queue: expect.queue, ref, onPlans, allowed, now, timeoutMs });
    if (got.refusal) return { invalid: got.refusal };
    const { held, data } = got;
    if (held.found.queue !== expect.queue) return { invalid: otherModelRefusal("moved", jobId) };
    if (heldDigest(held.raw) !== expect.digest) return { invalid: otherModelRefusal("changed", jobId) };
    // Answered already that nothing was reached: then nothing is written after it.
    if (late) return { unreachable: "timed out reaching the queue" };
    sent = true;
    let wrote;
    try {
      wrote = await redis.eval(OTHER_MODEL_LUA, 2, queueKeyOf(held.q, QUEUE_KEY.delayed), queueKeyOf(held.q, jobId), jobId, held.raw, JSON.stringify(data));
    } catch {
      return unsure;
    }
    if (Number(wrote) !== 1) return { invalid: otherModelRefusal(Number(wrote) === -2 ? "changed" : "moved", jobId) };
    // One that was not woken is looked at within minutes, as every waiting job is.
    const woken = await Promise.resolve().then(() => held.found.job.promote()).then(() => true, () => false);
    return { ok: true, jobId, queue: held.found.queue, woken };
  })();
  try {
    return await within(work, timeoutMs, () => {
      late = true;
      return sent ? unsure : { unreachable: "timed out reaching the queue" };
    });
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    release();
    work.then(release, release);
  }
}

// ── Clear a model's cooldown (issue #1337) ───────────────────────────────────────────────────────────────────────────

/** Delete a model's cooldowns, its key's and its logins', only while each still holds the value read here: all of them or none. */
const COOLDOWN_CAD_LUA = `if ARGV[1] ~= '' and redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end; for i = 2, #ARGV, 2 do if redis.call('HGET', KEYS[2], ARGV[i]) ~= ARGV[i + 1] then return 0 end end; if ARGV[1] ~= '' then redis.call('DEL', KEYS[1]) end; for i = 2, #ARGV, 2 do redis.call('HDEL', KEYS[2], ARGV[i]) end; return 1`;

/** The cooldown row as the failover writes it, `{ kind, until }`, from the key's raw value, or null for anything else. */
function cooldownRowOf(raw) {
  if (typeof raw !== "string" || raw.length > 4096) return null;
  let row;
  try {
    row = JSON.parse(raw);
  } catch {
    return null;
  }
  if (row === null || typeof row !== "object" || typeof row.kind !== "string" || !Number.isSafeInteger(row.until) || row.until < 0) return null;
  return { kind: row.kind, until: row.until };
}

/**
 * Plan clearing one model's cooldown (issue #1337): free and writes nothing. One GET of the model's cooldown key
 * (`modelCooldownKey`, the failover's) and one of its logins' (issue #1605: a cooldown is one payer's, and a person clears the
 * model's, every payer's of them, each named). Returns `{ plan: { model, kind, until, rows: [{ login, kind, until }] } }`, `until` the
 * last of them and `login` null for an API key, `{ refusal, status }` (a reference
 * that is not one, a model not cooling down, a cooldown whose row this console cannot read) or `{ unreachable }`.
 */
export async function planCooldownClear({ url, model, redisFn = makeRedisClient, timeoutMs = 2500, now = Date.now } = {}) {
  if (typeof model !== "string" || !DEFER_MODEL_REF_RE.test(model)) return { refusal: "model must be a model reference, provider/model", status: 400 };
  let redis = null;
  const release = releaseOf(() => null, () => redis);
  const work = (async () => {
    redis = boundedClient(redisFn, url);
    const read = await readCooldownRows(redis, model);
    if (read.length === 0) return { refusal: `${model} is not cooling down; nothing to clear`, status: 409 };
    const rows = read.map(({ login, raw }) => ({ login, ...cooldownRowOf(raw) }));
    if (rows.some((row) => row.until === undefined)) return { refusal: `${model}'s cooldown is not one this console can read; nothing was changed`, status: 409 };
    const cooling = rows.filter((row) => row.until > now());
    if (cooling.length === 0) return { refusal: `${model}'s cooldown has ended; nothing to clear`, status: 409 };
    const last = cooling.reduce((a, b) => (b.until > a.until ? b : a));
    return { plan: { model, kind: last.kind, until: last.until, rows: cooling } };
  })();
  try {
    return await within(work, timeoutMs, () => ({ unreachable: "timed out reaching Valkey" }));
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    release();
    work.then(release, release);
  }
}

/**
 * Clear one model's cooldown (issue #1337), after `planCooldownClear`. `expect` is the plan's `{ until }`. Reads the key
 * again and refuses a cooldown that ended or was cleared since, or one a newer failure set again (another `until`); then
 * deletes it by a compare-and-delete on the value it read, so a failure that sets a new cooldown in between keeps it.
 * Then the jobs waiting on it are woken: every delayed job of the fleet's queues whose record names this model held by
 * its cooldown is promoted (`releaseCooldownJobs`, the pause windows' release), bounded by `timeoutMs` and failing open,
 * since each also asks again at its own next look, within a minute. The worker's next failure on the model sets a new
 * cooldown as usual.
 *
 * Returns `{ ok: true, model, woken }` (`woken` the jobs promoted, or null when the wake did not answer in time),
 * `{ invalid }` or `{ unreachable }` (nothing was deleted).
 */
export async function clearModelCooldown({ url, model, expect, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, now = Date.now, release: releaseFn = releaseCooldownJobs } = {}) {
  if (typeof model !== "string" || !DEFER_MODEL_REF_RE.test(model)) return { invalid: "model must be a model reference, provider/model" };
  if (expect === null || typeof expect !== "object" || !Number.isSafeInteger(expect.until)) return { invalid: "the preview's cooldown end is required" };
  let fleet = null;
  let redis = null;
  const release = releaseOf(() => fleet, () => redis);
  const asked = JSON.stringify((expect.rows ?? [{ login: null, until: expect.until }]).map(({ login, until }) => [login, until]));
  // Whether the delete was sent: past that, a bound that fires cannot say it did not land.
  let sent = false;
  const unknown = () => ({ invalid: `${model}'s cooldown may or may not have been cleared (Valkey did not answer in time); look at Models`, partial: true });
  try {
    const deleted = await within((async () => {
      redis = boundedClient(redisFn, url);
      const rows = (await readCooldownRows(redis, model)).map((row) => ({ ...row, until: cooldownRowOf(row.raw)?.until ?? 0 })).filter((row) => row.until > now());
      if (rows.length === 0) return { invalid: `${model}'s cooldown ended or was cleared since the preview; nothing to clear` };
      if (JSON.stringify(rows.map(({ login, until }) => [login, until])) !== asked) return { invalid: `${model} failed again since the preview and has a new cooldown; preview again; nothing was changed` };
      let gone;
      sent = true;
      try {
        gone = await redis.eval(COOLDOWN_CAD_LUA, 2, modelCooldownKey(model), loginCooldownsKey(model), rows.find((row) => row.login === null)?.raw ?? "", ...rows.filter((row) => row.login !== null).flatMap((row) => [row.login, row.raw]));
      } catch {
        // The delete was sent and not answered: it may have landed.
        return unknown();
      }
      if (Number(gone) !== 1) return { invalid: `${model}'s cooldown changed while it was being cleared; preview again; nothing was changed` };
      return { ok: true };
    })(), timeoutMs, () => (sent ? unknown() : { unreachable: "timed out reaching Valkey" }));
    if (!deleted.ok) return deleted;
    const woke = await within((async () => {
      fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs });
      return await releaseFn({ queues: fleet.names.map((name) => fleet.queueOf(name)), redis, ref: model });
    })(), timeoutMs, () => null).catch(() => null);
    return { ok: true, model, woken: Number.isSafeInteger(woke?.promoted) ? woke.promoted : null };
  } catch (err) {
    return sent ? unknown() : { unreachable: err?.message ?? String(err) };
  } finally {
    release();
  }
}

/** What a re-run says of a run id outside the run-id charset: the planner's first refusal, and `rerunRefusalOf`'s. */
export const RERUN_BAD_ID = "a run id is letters, digits and . _ : -, at most 200 characters";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long the queue keeps a finished job's data, by kind, at the LONGEST it can, from the queue's own values
 * (`@edgehero/pi-dispatch/retention`, issue #761): a local job's own time is `LOCAL_JOB_KEPT_COMPLETED_S` once it
 * completed and `LOCAL_JOB_KEPT_FAILED_S` once it failed; a forge job's, and a recovery job's, `FORGE_JOB_RETENTION_*` either way.
 * The record does not say which of BullMQ's two ends a local job met (a policy refusal or a failure the worker returned
 * is BullMQ's "completed", a thrown one its "failed"), so a record alone may only infer the data gone past the longer.
 * A recovery job (a record with `recoveryOf`, `<runId>.r<n>`) is kept the forge retention whatever its kind
 * (recovery-queue.mjs adds it with the forge jobs' retention), so a local run's recovery is judged by that window, not
 * the local one.
 *
 * Inlined into the admin's build (`admin/build.mjs`), so a console built one release behind a changed value judges by
 * its old one; that inference is made only when the data was not read, and `RERUN_KEPT_SLACK_MS` gives it a day.
 */
export const RERUN_DATA_KEPT_MS = Object.freeze({ local: LOCAL_JOB_KEPT_FAILED_S * 1000, forge: FORGE_JOB_RETENTION_MS, recovery: FORGE_JOB_RETENTION_MS });

/**
 * What each re-run and reply refusal says of `RERUN_DATA_KEPT_MS`, worded from the same values, so the sentence cannot
 * state a retention the queue does not keep. The local one names both of BullMQ's ends, for the reason above.
 */
export const RERUN_DATA_KEPT_TEXT = Object.freeze({
  local: `a local job's data is kept ${LOCAL_JOB_KEPT_COMPLETED_S / 3600} hours after it completes and ${LOCAL_JOB_KEPT_FAILED_S / 86_400} days after it fails`,
  forge: `a forge job's data is kept ${FORGE_JOB_RETENTION_DAYS} days`,
  recovery: `a recovery job's data is kept ${FORGE_JOB_RETENTION_DAYS} days`,
});

/**
 * The slack past `RERUN_DATA_KEPT_MS` before a record alone says the data is gone. The window runs from BullMQ's
 * `finishedOn`, and the record's `endedAt` can be earlier: the record of an attempt a later attempt retried without
 * writing its own (last-write-wins), or another host's clock. The worker also removes a local job in its own time (finished-jobs.mjs), and a
 * forge job only as a later job finishes, so data can outlive its window; a day is room for both. Too little slack would hide a re-run that
 * works; too much only shows a form whose click refuses, which the planner then says.
 */
export const RERUN_KEPT_SLACK_MS = DAY_MS;

/**
 * The re-run refusals that need neither git nor the triggers file (issue #710): what the console's run page asks to
 * decide whether to offer the re-run form at all, and what `planRerun` asks FIRST, so the two cannot disagree. Pure.
 * `record` is the run record (its `jobId` and `kind`, and `endedAt` for the inference below); `now` the instant in
 * millis; `data` the retained job's data as the queue holds it: an object, `null` when the queue holds none, or
 * `undefined` when it was not read. Returns the refusal sentence, byte for byte the planner's, or null.
 *
 * In the planner's order:
 *   - a run id outside the run-id charset;
 *   - a record a newer pi-dispatch wrote (`fromNewerRelease`), which reaches here as its stable core alone;
 *   - a project's council (issue #1240), which looks at one request once: asked again, pi's next request brings the next one;
 *   - a cron run (`repeat:`/`manual:` ids) is rebuilt from its trigger, never from data, so nothing here refuses it;
 *   - data a newer pi-dispatch queued (`jobDataNewer`: a `dataVersion` this build cannot read), whose fields the copy
 *     would drop, refused as a record a newer release wrote is;
 *   - the data gone: `data === null`, or, NOT READ, a record that ended longer ago than its kind's longest retention
 *     (`RERUN_DATA_KEPT_MS` plus `RERUN_KEPT_SLACK_MS`; a recovery record's is the forge one), which is the one refusal a
 *     record alone can make;
 *   - a `/command` run, and a forge run that answered a parked run (both facts of the data, which the record does not
 *     carry: unread data refuses neither);
 *   - a folder run whose login was chosen for the automation or the run it came from (issue #1605);
 *   - a kind the console cannot re-run (judged on the data's kind, the planner's, so only with the data read).
 * Everything after (a local folder's rule, the cron trigger, the forge trigger now, a replica) is the planner's alone.
 */
export function rerunRefusalOf(record, now, data) {
  const jobId = record?.jobId;
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return RERUN_BAD_ID;
  // Issue #761: a record a newer pi-dispatch wrote is read here as its stable core alone, and that release's job may
  // carry fields this build would drop on the copy, so the run is re-run from a console of that release.
  if (fromNewerRelease(record)) return `${jobId} was recorded by a newer pi-dispatch, whose run this console cannot rebuild, so it cannot be re-run from here; re-run it from a console of that release`;
  if (record.purpose === "council" || data?.purpose === "council") return `${jobId} is a project's council, which looks at a request once: its votes are on its own page, and pi's next request gets a council of its own`;
  const kind = typeof data?.kind === "string" ? data.kind : record.kind;
  if (kind === "local" && cronTriggerId(jobId) !== null) return null;
  // Issue #1358: a run of a task pi-dispatch keeps itself goes on from its task, which holds its words and what it changed.
  const own = folderTaskOfJob(data)?.item ?? (kind === "local" && localShort(record.target) !== null ? record.target : null);
  if (own !== null) return `${jobId} is a run of ${localShort(own)}: run it again on that task, from the folder or from what its last run changed`;
  // Issue #834: a cron run on a repository is fired again from its trigger, by a person on its worker host. Its trigger's
  // admission for an agent is a local flow's, which a repository run does not have, so the console offers neither.
  if (cronTriggerId(jobId) !== null) return `${jobId} is a scheduled run on a repository: fire its trigger again with pi-dispatch run --trigger on its worker host, since the console does not re-run one`;
  // Issue #761: a job a newer pi-dispatch queued may carry a field this build's copy below drops, so the re-run would be
  // wider than the job it copies (and would be stamped with this build's version, erasing the evidence). A cron run,
  // above, is rebuilt from its trigger alone and copies nothing of the data, so only a copied job's version refuses.
  if (jobDataNewer(data)) return `${jobId} was queued by a newer pi-dispatch, whose job this console cannot rebuild, so it cannot be re-run from here; re-run it from a console of that release`;
  const forge = isForgeKind(kind);
  const ended = typeof record.endedAt === "string" ? Date.parse(record.endedAt) : Number.NaN;
  const recovery = typeof record.recoveryOf === "string" && record.recoveryOf !== "";
  const windowed = kind === "local" || forge;
  const keptMs = !windowed ? null : recovery ? RERUN_DATA_KEPT_MS.recovery : kind === "local" ? RERUN_DATA_KEPT_MS.local : RERUN_DATA_KEPT_MS.forge;
  const inferredGone = data === undefined && keptMs !== null && Number.isFinite(ended) && Number.isFinite(now) && now - ended > keptMs + RERUN_KEPT_SLACK_MS;
  if (data === null || inferredGone) {
    const kept = recovery ? RERUN_DATA_KEPT_TEXT.recovery : kind === "local" ? RERUN_DATA_KEPT_TEXT.local : RERUN_DATA_KEPT_TEXT.forge;
    return `the queue no longer holds ${jobId}'s data (${kept}), and the run record cannot rebuild it, so it cannot be re-run from here`;
  }
  if (data === undefined || data === null || typeof data !== "object") return null;
  if (data.command !== undefined) return `${jobId} ran the command /${data.command}, and a /command run is not re-run from the console; it runs from its reviewed trigger`;
  // Issue #1605: a folder run is started again from its own data, which chooses no login: another plan or a key would pay for it unasked.
  if (kind === "local") return loginsAskedOf(data) === null && onlyLoginsAskedOf(data) === null ? null : `${jobId} ran on a login that was chosen for the work it came from, and a folder run started again would not carry that choice, so it is not re-run from here; start it again where it began, from its automation or the run that chained it`;
  // Issue #1359: a comment that came while its automation was off is a reply and nothing waited for it, so it holds no start.
  if (forge && data.parkedReply === true && record.reason === "automation-off") return `${jobId} is a comment that came while its automation was switched off, and nothing waited for it; comment again once the automation is on`;
  if (forge) return data.parkedReply === true ? `${jobId} answered a parked run; answer the parked run again from the parked inbox instead of re-running the answer` : null;
  return `${jobId} is a ${String(kind)} run, which the console cannot re-run`;
}

/**
 * Whether a run whose record stands still goes on, so that nothing new starts from it (issue #1360): its sentence, or null. Its
 * own job is at work or in line again (a failed try that is made again keeps the earlier try's record), or its recovery took it
 * over. `live` is what the queue says, `goesOnFacts`' answer or the page's own (`liveOfRun`): `{ own, active, queued }`, its job's
 * state and the ids of its run's jobs at work and in line, or null where that was not read, which refuses nothing. The planners
 * ask it at the preview and again at Confirm, and the run page draws the same sentence. Pure.
 */
export function goesOnRefusal(record, live) {
  const id = record?.jobId;
  const rest = "so nothing new starts from it now: it can be run again or forked once that has ended";
  if (live?.later === true) return `a later try of ${id} began and has not said that it ended, ${rest}`;
  if (live?.own === "active") return `${id} is at work again, ${rest}`;
  if (QUEUED_STATES.includes(live?.own)) return `${id} is in line again, ${rest}`;
  if (live?.own === WAITS_FOR_MACHINE) return `${id} waits for its machine and runs once more by itself, ${rest}, or once you cancel it`;
  if (record?.reason !== "recovery-enqueued") return null;
  const other = (job) => typeof job === "string" && job !== id;
  if (other(live?.active)) return `${id} goes on as ${live.active}, which is at work, ${rest}`;
  if (other(live?.queued)) return `${id} goes on as ${live.queued}, which is in line, ${rest}`;
  return null;
}

/**
 * Issue #1422: what `goesOnRefusal` takes for the state of a job that failed because its machine lost it, and that runs once more by
 * itself. BullMQ calls it failed, as it does one that has ended.
 */
export const WAITS_FOR_MACHINE = "waits-for-machine";
/**
 * `{ machineWait }` of a failed job, by its row: "waits", "cancelled" once a person cancelled that, "none" where it has no row, and
 * "unread" where that could not be read. `{}` for a job in any other state. `found` is `{ job, queue }`, the queue's name.
 */
export async function machineWaitOf(found, state) {
  if (state !== "failed" || !found?.job) return {};
  const redis = await Promise.resolve(found.redis ?? found.job.queue?.client).catch(() => null);
  if (typeof redis?.get !== "function" || typeof redis.hget !== "function") return { machineWait: "unread" };
  return lostWaitOf({ redis, queue: found.queue, job: found.job }).then((wait) => ({ machineWait: wait === null ? "none" : wait.row.cancelled ? "cancelled" : "waits" }), () => ({ machineWait: "unread" }));
}

/** What a run's progress key says where the queue could not be read: a later try of it began and has not ended. */
export const LATER_TRY = Object.freeze({ own: null, active: null, queued: null, later: true });

/** What a preview adds where whether the run still goes on could not be read: that is no refusal, and no answer either. */
export const goesOnUnreadLine = (jobId) => `Whether ${jobId} is at work or in line again could not be read. If it is, this starts a second run beside it.`;

/**
 * `goesOnRefusal`'s facts: `found` the run's own BullMQ job, its queue and a client, or null, `getJob` any other's by its id (`{ job }` or null). Where a read of
 * the queue failed, the run's progress key alone may still say that a later try is at work (`laterTryWorks`, the run page's own
 * rule); null where that says nothing either. A queue that answered is not overruled by the key: a worker that died leaves one that
 * never says it ended, for days.
 */
async function goesOnFacts({ record, jobId, found, getJob, progressOf }) {
  const job = found?.job ?? null;
  const base = typeof record?.recoveryOf === "string" && JOB_ID_RE.test(record.recoveryOf) ? record.recoveryOf : jobId;
  const byQueue = async () => {
    const own = job ? await job.getState() : null;
    if (own === "unknown") return null;
    const { machineWait } = await machineWaitOf(found, own);
    if (machineWait === "waits") return { own: WAITS_FOR_MACHINE, active: null, queued: null };
    // A row that was not read is no answer, and takes nothing from one there is: its recovery is at work or in line all the same.
    const unread = machineWait === "unread";
    if (record?.reason !== "recovery-enqueued" || own === "active" || QUEUED_STATES.includes(own)) return unread ? null : { own, active: null, queued: null };
    const got = await liveJobsOfRun(getJob, base, jobId);
    const active = got.active?.job?.id ?? null, queued = got.queued?.job?.id ?? null;
    if (got.unread === true || (unread && active === null && queued === null)) return null;
    return { own, active, queued };
  };
  const live = await byQueue().catch(() => null);
  if (live !== null) return live;
  // The queue did not say, and its record says that it waits: that stands until the queue can be asked.
  if (record?.outcome === "failed" && HOST_FAULT_CAUSES.includes(record.hostWait)) return { own: WAITS_FOR_MACHINE, active: null, queued: null };
  const progress = await Promise.resolve().then(() => progressOf(base)).catch(() => null);
  return laterTryWorks({ run: { record }, progress }) ? LATER_TRY : null;
}

/**
 * A planner's refusal for a run whose record `readRunById` did not hand it (issue #737), the re-run's and the answer's
 * alike: its `invalid` as it is; "no run record" only where the reader says both places were read and hold none
 * (`missing`); and for any other answer the read that failed (`unreadable`, else `RUN_RECORD_UNREAD`) and that nothing
 * was queued, never that the run has no record. `act` is what could not be done ("re-run", "answered").
 */
export function recordReadRefusal(read, jobId, act) {
  if (typeof read?.invalid === "string") return read.invalid;
  if (read?.missing === true) return `no run record for ${jobId} on this host or in the fleet mirror`;
  return `${typeof read?.unreadable === "string" ? read.unreadable : RUN_RECORD_UNREAD}, so ${jobId} cannot be ${act} now; nothing was queued, try again`;
}

/**
 * A parked answer's refusal for a run that is not parked: how it ended, its outcome and its reason each only as a token
 * (`recordReason`'s rule, the record's reason as every surface carries it: a value that is no token is shown to nobody,
 * and a mirrored record can hold any value), "unknown" for an outcome that is none.
 */
function notParkedRefusal(jobId, record) {
  const outcome = typeof record?.outcome === "string" && RECORD_REASON_RE.test(record.outcome) ? record.outcome : "unknown";
  const reason = recordReason(record);
  return `${jobId} is not parked (it ended ${outcome}${reason === null ? "" : `, ${reason}`}), so there is no question to answer`;
}

/**
 * WHETHER A FINISHED RUN CAN BE RUN AGAIN NOW, and as what (issue #1360): the one judgement `planRerun` makes before it plans
 * and the run page asks before it offers the form (`fleet.rerunCheck`), so the page never offers a re-run the action refuses,
 * nor hides one it would plan. `record` is the run's own (its `jobId` the id asked for), `data` its retained job's data or
 * null, `dated` the moment it is held until or null. Reads the triggers file and, for a run in a folder, git; writes nothing.
 *
 * `{ refusal }`, or what would run: `{ kind: "local" | "cron" | "forge", job, match }` with `schedule` (cron), `runFields`
 * (local and forge), `forge` and `deliveryId` (forge), and `deferredStart` for a dated cron one. `match` finds a job like it, and
 * `neverStarted` is true of a run no container of which started, which a fork refuses (`judgeFork`), and `drawn` the model a run of a
 * pool had, off its record. `live` is what the queue
 * says of the run (`goesOnRefusal`): one that still goes on is refused before anything else of its data is judged.
 */
export async function judgeRerun(asked = {}) {
  const said = asked.agent === DEFAULT_AGENT ? piGoesOnRefusal(asked.record) : null;
  const got = said !== null ? { refusal: said } : withAgent(await judgedRerun(asked), asked);
  // Issue #1360: what never was in a container left no point a fork could go on from, whatever an earlier attempt kept.
  return !got.refusal && neverInContainer(asked.record) ? { ...got, neverStarted: true } : got;
}
/** A re-run that a person gave to pi (issue #1778): its job names pi, so neither the choice for its model nor a split of its pool is asked again, and its follow-ups stay with pi. */
function withAgent(got, { agent, data }) {
  if (got.refusal || agent !== DEFAULT_AGENT) return got;
  // A folder run's job is made of its own data, so its models are kept here too, and its preview says them.
  const job = got.kind === "local" ? { ...got.job, ...randomRerunFields({ ...data, agent }) } : { ...got.job, agent };
  return { ...got, agent, job, ...(got.kind === "local" ? { runFields: runFieldsSummary(job) } : {}) };
}
async function judgedRerun({ record, data, live = null, triggersPath = null, env = {}, dated = null, localRepoProblemFn = localRepoProblem, gitDirtyFn = gitDirty, loadSchedulesFn = loadSchedules, random = randomBytes, fs = nodeFs, now = Date.now } = {}) {
  const jobId = record?.jobId;
  // Issue #710: the cheap refusals first, which need neither git nor the triggers file.
  const council = record?.purpose === "council" || data?.purpose === "council";
  const cheap = (council ? null : goesOnRefusal(record, live)) ?? rerunRefusalOf(record, now(), data);
  if (cheap !== null) return { refusal: cheap };
  const kind = typeof data?.kind === "string" ? data.kind : record.kind;

  const triggerId = kind === "local" ? cronTriggerId(jobId) : null;
  if (triggerId !== null) {
    if (typeof triggersPath !== "string" || triggersPath === "") return { refusal: "the triggers file is not known here (PI_TRIGGERS_FILE), so a cron run cannot be rebuilt from its trigger" };
    let schedule;
    try {
      schedule = loadSchedulesFn({ triggersFile: triggersPath, maxCostUsd: env.PI_MAX_COST_USD === "" ? null : (env.PI_MAX_COST_USD ?? null) }, { fleet: Boolean(env.PI_WORKER_NAME) }).find((s) => s.schedulerId === triggerId);
    } catch (e) {
      return { refusal: `${e?.message ?? e}. Nothing was queued` };
    }
    if (!schedule) {
      const loaded = loadTriggerEntries(triggersPath, fs);
      const at = (loaded.entries ?? []).findIndex((t) => isOff(t) && t.written.on.type === "cron" && t.written.on.id === triggerId);
      if (at >= 0) return { refusal: automationOffText(loaded.entries[at].written, at) };
    }
    if (!schedule) return { refusal: `no cron trigger with id "${triggerId}" in ${triggersPath} any more, so there is nothing to re-run` };
    if (schedule.unserved) return { refusal: `cron trigger "${triggerId}" runs on another host: its folder is not on this machine. Re-run it from that host's console` };
    if (schedule.data?.command !== undefined) return { refusal: `cron trigger "${triggerId}" runs the command /${schedule.data.command}, and a /command run is not re-run from the console; it runs from its reviewed trigger` };
    const folder = await folderRefusal(schedule.data.folder, { localRepoProblemFn, gitDirtyFn, cron: true });
    if (folder) return { refusal: `cron trigger "${triggerId}": ${folder}` };
    // A dated cron re-run reads its trigger again at its date, as a dated Fire now does.
    return { kind: "cron", schedule, job: schedule.data, match: ALREADY_MATCH.manual(triggerId), ...(dated ? { deferredStart: dated } : {}) };
  }

  // A folder run carries its task in its own data, so there is nothing to read again at a date: "Run after" is a forge
  // or cron re-run's, refused here rather than ignored.
  if (kind === "local" && dated) return { refusal: `${jobId} is a folder run, and Run after holds only a forge or cron re-run, which read the item or the trigger again at the date` };
  if (kind === "local") {
    if (typeof data.flow !== "string" || data.flow.trim() === "") return { refusal: `${jobId} named no flow, and a run needs one` };
    if (typeof data.folder !== "string" || data.folder === "") return { refusal: `${jobId}'s data names no folder` };
    const folder = await folderRefusal(data.folder, { localRepoProblemFn, gitDirtyFn });
    if (folder) return { refusal: folder };
    const job = { folder: data.folder, flow: data.flow, task: data.task, ...randomRerunFields(data) };
    // Issue #1456: a folder run has no trigger to read again, so its preview says what it runs with: what it keeps of the run
    // itself, and the deployment's where that had none.
    return { kind: "local", job, runFields: runFieldsSummary(job), match: ALREADY_MATCH.local(job) };
  }

  if (isForgeKind(kind)) {
    // WHERE comes from the retained job, WHAT RUNS from the triggers file now. The retained run fields are what the
    // trigger said up to `FORGE_JOB_RETENTION_DAYS` ago: replaying them would run a cap, a model list, a secret profile
    // or an image the operator has since narrowed or removed, under a trigger that may be gone. So the trigger at the
    // retained index must still be the one that matched, and the run fields are copied from it as the receiver would
    // copy them.
    if (typeof triggersPath !== "string" || triggersPath === "") return { refusal: "the triggers file is not known here (PI_TRIGGERS_FILE), so a forge run cannot be rebuilt from its trigger" };
    const loaded = loadTriggerEntries(triggersPath, fs);
    if (loaded.refusal) return { refusal: loaded.refusal };
    const current = currentTriggerFor(entriesAsWritten(loaded.entries), kind, data);
    if (current.refusal) return { refusal: current.refusal };
    // Issue #1359: a re-run is a new start, so one of an automation that is off is refused as Fire now is. Judged after the
    // line above, so it is said of this run's own automation and never of whatever stands at its row.
    if (isOff(loaded.entries[data.trigger.matched.index])) return { refusal: automationOffText(current.entry, data.trigger.matched.index) };
    // A replica re-runs as itself (its id and semantic slot keep their `:r<n>`), and only while the trigger still races
    // that many: a replica the trigger no longer makes is a run the file no longer asks for.
    if (data.replica !== undefined && !(Number.isInteger(current.run.replicas) && current.run.replicas >= data.replica)) return { refusal: `${TRIGGER_CHANGED} (it no longer runs replica ${String(data.replica)})` };
    const deliveryId = consoleDeliveryId(random);
    // Never the retained `console` provenance or any other retained field: a re-run is not an answer (and the trail
    // would name an answer nobody gave again), and every run field is the current trigger's.
    const job = {
      repo: data.repo,
      ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
      ...(data.azure !== undefined ? { azure: data.azure } : {}),
      target: data.target,
      // Issue #1358: a task with a skill of its own runs again as its automation does now; the choices were that one run's.
      ...runFieldsOf(current.entry, laneFlowOf(data), data.repo),
      ...(data.replica !== undefined ? { replica: data.replica } : {}),
      // Issue #1126: held until then, and the worker reads the item again at that moment; no label is checked.
      ...(dated ? { deferredStart: dated } : {}),
      trigger: { ...(data.trigger ?? {}), deliveryId },
    };
    // Issue #1619: what a run of a pool drew, which a fork of it goes on with; a re-run draws again.
    const drawn = job.modelSelection !== undefined && typeof record.provider === "string" && typeof record.model === "string" ? { drawn: { provider: record.provider, model: record.model } } : {};
    return { kind: "forge", forge: kind, deliveryId, job, runFields: runFieldsSummary(job), match: ALREADY_MATCH.forge({ kind, repo: job.repo, target: job.target, flow: job.flow }), ...drawn };
  }
  // Unreachable: `rerunRefusalOf` refused every kind that is neither local nor a forge's. Kept so a kind added to one
  // and not the other still refuses rather than returning nothing.
  return { refusal: `${jobId} is a ${String(kind)} run, which the console cannot re-run` };
}

/**
 * Plan a RE-RUN of a finished run (issue #642). Free: reads the run record, the retained BullMQ job and the triggers
 * file, writes nothing. `{ plan }` or `{ refusal }`.
 *
 *   - LOCAL (a `/dispatch run`, `pi-dispatch run` or a chained child): the retained job's folder, flow and task, queued
 *     as `/dispatch run` queues them (`enqueueLocalJobReporting`, this host's queue), after its folder rule (a
 *     repository root with a commit, no uncommitted changes). A local job's data is kept `LOCAL_JOB_KEPT_COMPLETED_S`
 *     after it completes and `LOCAL_JOB_KEPT_FAILED_S` after it fails; past that the run cannot be rebuilt (the record
 *     holds no folder, by design).
 *   - CRON (`repeat:` or `manual:` ids): the trigger as the triggers file says NOW, fired once by hand
 *     (`enqueueTriggerRunReporting`, `pi-dispatch run --trigger`'s path and refusals: gone from the file, another
 *     host's folder, not a repository).
 *   - FORGE: the WHERE from the retained job's data (kept `FORGE_JOB_RETENTION_DAYS`: repo, target, projectId, azure,
 *     the trigger context), the WHAT from the triggers file NOW: the trigger at the retained `matched.index` must still
 *     be the one that matched (same forge, type, action or label, and flow; `currentTriggerFor`), else refused "the
 *     trigger that started this run changed or is gone; start it again from the forge". Its run fields are copied as the
 *     receiver copies them (`runFieldsOf`), so a narrowed trigger re-runs narrowed and a deleted one does not re-run. A
 *     fresh delivery id (`console-<hex>`) makes the job id new, and it is routed as the receiver routes it (a host queue
 *     when a secret or wait profile needs one).
 *
 * Refused by name: no record, data expired, a `/command` run (commands run only from their reviewed trigger), an answer
 * to a parked run (answer the parked run again instead), a record or a job a newer pi-dispatch wrote (issue #761), and
 * whatever the original path refuses. The cheap ones of these (the id, a newer record or job, the data gone, a
 * `/command`, a parked answer, an unsupported kind) are `rerunRefusalOf`'s, asked first (issue #710), which is also
 * what the console's run page asks before it offers the form. The 10-minute semantic window can still swallow a forge
 * re-run; only the enqueue can tell, so `enqueueRerun` reports it.
 *
 * `plan`: `{ kind: "local" | "cron" | "forge", jobId (the run re-run), queue, job (the data to enqueue), reserve,
 * schedule? (cron), forge? (the forge kind), deliveryId? (forge), runFields? (forge and local: `runFieldsSummary`, names
 * only) }`.
 * `reserve` is `estimateReserve`'s over the deployment's `overlay`, `env` (its PI_MAX_COST_USD, PI_PROVIDER, PI_MODEL
 * and PI_ALLOWED_MODELS) and the worker's pickup inputs `modelEndpoints` (`{ models, endpoints }`) and `builtinModel`;
 * without the last two a job is judged not zero-rated, so the figure is never below what the worker holds. `notional`
 * (issue #1008) names the providers the hosts publish as bound to a subscription with no paid extra usage, so a job
 * that reaches only those is estimated to hold nothing in the dollar windows; null keeps the cap's figure.
 */
export async function planRerun({
  url,
  // Issue #1778: what a job runs on that names no model, by the service's own `.env` and the settings, or null where that was not read. For the limit pi draws from alone.
  deployment = null,
  logsDir,
  jobId,
  triggersPath = null,
  overlay = {},
  env = {},
  modelEndpoints = null,
  builtinModel = () => null,
  notional = null, pools = null,
  redisFn = makeRedisClient,
  queueFn = makeQueue,
  parseConnectionFn = parseConnection,
  localRepoProblemFn = localRepoProblem,
  gitDirtyFn = gitDirty,
  loadSchedulesFn = loadSchedules,
  random = randomBytes,
  fs = nodeFs,
  timeoutMs = 2500,
  planTimeoutMs = PAID_PLAN_TIMEOUT_MS,
  lookAlready = true,
  now = Date.now,
  // Issue #1126: "Run after", an instant the caller already judged (`requestedAfter`), or null to re-run now.
  after = null,
  // Issue #1734: the machine that does not answer, whose queue has the run's recovery in line (`startElsewhere`), or null.
  leaving = null,
  // Issue #1778: "pi" where a person lets pi go on with a run of another agent, else null.
  agent = null,
} = {}) {
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { refusal: RERUN_BAD_ID };
  const dated = Number.isSafeInteger(after) ? { at: after, source: "console" } : null;
  // The look for a run like this one is the preview's (`lookAlready`): a confirm's re-plan has no use for it, and on a
  // Valkey that stopped answering it added its list reads' bound to the confirm's.
  const look = (queue, match) => (lookAlready ? queuedAlready([queue], match) : null);
  let redis = null;
  let fleet = null;
  const release = releaseOf(() => fleet, () => redis);
  // ONE step with its own end (issue #961, `planCancelQueued`'s pattern): each read below has a bound, and a queue that
  // never connects has none, so without this the preview stayed open for as long as that queue took to give up.
  const work = (async () => {
    redis = boundedClient(redisFn, url);
    const read = await readRunById(redis, { logsDir, jobId, fs, timeoutMs });
    // `unread` (issue #961): the record was not read, which is no fact about the run. A confirm that re-plans says
    // Valkey could not be reached for it, never that the run changed.
    if (!read.record) return { refusal: recordReadRefusal(read, jobId, "re-run"), ...(read.missing !== true && typeof read.invalid !== "string" ? { unread: true } : {}) };
    const record = read.record;
    const touchSource = ["policy", "failed"].includes(record.outcome) ? { runId: jobId, cause: "rerun", ...(Number.isSafeInteger(Date.parse(record.endedAt)) ? { endedAt: Date.parse(record.endedAt) } : {}), scopeId: record.touchScopeId ?? touchScopeOf(record, record.host), ...(record.project ? { project: record.project } : {}) } : null;
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
    const found = await fleet.find(jobId);
    // Not found among queues that could not all be asked is not "its data expired".
    if (!found && (fleet.blind || fleet.incomplete)) return { refusal: `the deployment's queues could not all be read, so ${jobId}'s job was not looked for in every queue; nothing was queued, try again`, unread: true };
    const data = found?.job?.data ?? null;
    // Issue #1360: everything a re-run is refused for is `judgeRerun`'s, which the run page asks too before it offers one.
    // The record under the id asked for, so each sentence names it as before.
    // Whether the run still goes on is asked of the queue at the preview and again at Confirm, which re-plans.
    const live = await goesOnFacts({ record, jobId, found: found ? { ...found, redis } : null, getJob: (id) => fleet.find(id), progressOf: (id) => readProgress(redis, id, { timeoutMs }) });
    // Issue #1734: a run that waits for a machine which does not answer still goes on, there alone. It may start anew only by leaving that line.
    let leaves = null;
    if (leaving !== null) {
      if (live === null) return { refusal: `whether ${jobId} still waits for ${leaving} could not be read; nothing was changed, try again`, unread: true };
      const held = live.active === null && typeof live.queued === "string" ? await fleet.find(live.queued, hostQueueName(leaving)) : null;
      if (held === null || held.queue !== hostQueueName(leaving) || recoveryRunOf(held.job.data) === null) return { refusal: `${jobId} does not wait for ${leaving} any more; nothing was changed` };
      const kept = await readCheckpointPointer({ redis, runId: jobId });
      // Which attempt is given away: that machine may only be cut off and still at work on it (`giveAway`).
      const n = held.job.data.recovery, before = Number.isSafeInteger(n) && n > 1 ? `${jobId}.r${n - 1}` : jobId;
      const lost = before === jobId ? found : await fleet.find(before);
      leaves = { jobId: live.queued, queue: held.queue, kept: kept !== null, lost: { jobId: before, at: lost?.job?.timestamp ?? (before === jobId ? held.job.data.recoveryOfCreatedAt : null) ?? null, starts: lost?.job?.attemptsStarted ?? Number.MAX_SAFE_INTEGER } };
    }
    const judged = await judgeRerun({ record: { ...record, jobId }, data, live: leaves === null ? live : { ...live, queued: null }, triggersPath, env, dated, agent, localRepoProblemFn, gitDirtyFn, loadSchedulesFn, random, fs, now });
    if (judged.refusal) return { refusal: judged.refusal };
    const toPi = agent === DEFAULT_AGENT, pool = toPi ? drawnFrom(judged.job, pools) : null;
    const noShare = toPi ? piGoesOnRefusal({ ...record, jobId }, { pool }) : null;
    if (noShare !== null) return { refusal: noShare };
    const { kind, job, match, ...rest } = judged;
    const queue = kind === "forge" ? forgeQueueName(judged.forge, job, fleet.hosts) : localQueueName(env);
    if (leaves !== null && (kind !== "forge" || queue === leaves.queue)) return { refusal: `only ${leaving} can run ${jobId}, so it waits for that machine; nothing was changed` };
    const reserve = estimateReserve(job, { overlay, env, modelEndpoints, builtinModel, notional, pools });
    return { plan: { kind, jobId, ...(leaves === null ? {} : { leaves }), ...(touchSource ? { touchSource } : {}), queue, job, ...rest, ...(toPi ? { from: otherAgentOf(record), draws: piDrawsFrom(job, pool, deployment) } : {}), reserve }, already: await look(fleet.queueOf(queue), match), ...(live === null ? { goesOnUnread: true } : {}) };
  })();
  try {
    return await within(work, planTimeoutMs, () => ({ refusal: `could not read the run or its job (no answer within ${planTimeoutMs / 1000} seconds); nothing was queued`, unread: true }));
  } catch (err) {
    return { refusal: `could not read the run or its job (${boundedText(err?.message ?? String(err))}); nothing was queued`, unread: true };
  } finally {
    // Started, never awaited (`releaseOf`); a read still in flight when the bound fired is released when it settles.
    release();
    work.then(release, release);
  }
}

/**
 * Issue #1724: whether the run a person re-runs held the window itself and had ended, so that it holds it no longer and the add is worth another try. A webhook that says one thing twice must not make two
 * runs; a person who saw this run end and asks for another means it. The delete compares the owner in Valkey, so of two presses one makes a run and the
 * other finds that run in the window. A read that fails answers false: the re-run is then refused as a duplicate, with nothing queued.
 */
export async function freedWindow(queue, jobId, owner) {
  if (owner !== jobId || typeof queue.getJob !== "function") return false;
  try {
    const job = await queue.getJob(owner);
    if (!job || !["completed", "failed"].includes(await job.getState())) return false;
    // False where another press took it away first: the add that follows then meets that one's run, and names it.
    await job.removeDeduplicationKey();
    return true;
  } catch { return false; }
}

/**
 * Queue a re-run that `planRerun` planned (issue #642). A local plan re-checks its folder first (it can have changed
 * since the preview). Returns `{ ok: true, jobId, queue }` for a job created, or, when a dedup answered and NOTHING was
 * queued, `{ refusal, deduplicated: true, jobId, survivingJobId? }` naming why: the local one-minute window, the cron
 * minute's, or a forge job's 10-minute semantic window (the same target and flow ran or is running; a person's re-run of the
 * very run that holds it, once that ended, frees it: `freedWindow`). `{ refusal }` for a plan that is not one, and for a forge job its helper refused before any add (`forgeUnsent`, issue #987);
 * `{ unreachable }` for Valkey, with nothing sent (an add its client refused before it left among them, issue #1072:
 * `addNeverLeft`); `{ invalid, partial }` once an add was started and not confirmed.
 * A fork of a run is queued through here as a forge plan (`enqueueRunFork`), so all of it holds for a fork. `queue` is
 * the queue the job is on: the plan's, or the queue of an approval's owner host when the helper routed the job there.
 * `counted` (issue #987): the caller counted this start against the hour's `dispatch_run` allowance (an agent's
 * re-run), so an add that was not confirmed says the start was used (`enqueueUnconfirmed`).
 * `lifecycleFeed` (issue #1780): the surface's job lifecycle feed, which gets the new job's `admitted` line once the queue took
 * it, so a reader of the target's lines does not take the run before it for the last word. The worker writes that line again at
 * the pickup: a mark on the job that this one did would be job data an older worker does not know.
 */
export async function enqueueRerun(plan, { url, queueFn = makeQueue, parseConnectionFn = parseConnection, localRepoProblemFn = localRepoProblem, gitDirtyFn = gitDirty, now = () => Date.now(), touchStore = null, touchOutbox = null, interventionOrigin = "human", connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS, counted = false, lifecycleFeed = null } = {}) {
  const kind = plan?.kind;
  if (kind !== "local" && kind !== "cron" && kind !== "forge") return { refusal: "not a re-run plan" };
  // Issue #1126: a dated plan whose moment passed while it waited for its confirm is not queued to run now instead.
  const datedAt = kind === "forge" ? plan.job?.deferredStart : plan.deferredStart;
  if (datedAt !== undefined && (!datedPlan(datedAt) || datedAt.at <= now())) return { refusal: "The Run after moment has passed since the preview. Preview again with a later moment, or without one to re-run now. Nothing was queued" };
  if (typeof plan.queue !== "string" || !(plan.queue === QUEUE || plan.queue.startsWith(`${QUEUE}@`))) return { refusal: "the plan names no queue" };
  if (kind === "local") {
    const folder = await folderRefusal(plan.job?.folder, { localRepoProblemFn, gitDirtyFn });
    if (folder) return { refusal: `${folder} (it was not so at the preview). Nothing was queued` };
  }
  const what = `the re-run of ${String(plan.jobId)}`;
  // Phase one, timed: a connected queue, or nothing was sent (`connectedQueue`).
  const connected = await connectedQueue({ url, options: { name: plan.queue }, queueFn, parseConnectionFn, connectTimeoutMs });
  if (!connected.queue) return { unreachable: connected.unreachable };
  const { queue, client } = connected;
  const route = routedQueueOf({ url, queueFn, parseConnectionFn, connectTimeoutMs });
  let intent = null;
  let tracker = null;
  // Whether the add was started, and whether an answer was lost: after the first no error says "nothing was queued"
  // but Valkey's own, and after the second no further command is waited for. `forging` is a forge job handed to its
  // helper, whose own checks come before its add (issue #987).
  let sent = false;
  let lost = false;
  let forging = false;
  // How many adds were started (issue #1072): only the first one refused before it left says nothing was queued.
  let adds = 0;
  let say = null;
  const done = async (result) => {
    say?.("admitted", lifecycleAdmittedFields({ id: result.jobId, data: kind === "forge" ? { ...plan.job, kind: plan.forge } : kind === "local" ? { kind, folder: plan.job.folder } : plan.schedule.data }));
    if (!intent) return result;
    const pending = intent;
    intent = null;
    let tracked = null;
    try {
      tracked = await tracker.applied(pending);
    } catch {
      // the run is queued; only its accounting is not
    }
    return tracked?.ok ? result : { ...result, touchWarning: "touch-tracking-incomplete" };
  };
  try {
    const store = touchStore ?? (client ? makeTouchStore({ redis: client, now }) : null);
    if (interventionOrigin !== "agent" && plan.touchSource && (store || touchOutbox)) {
      tracker = touchOutbox ?? { begin: (event) => store.begin(event), applied: (pending) => store.write(pending.event), abort: (pending) => store.abort(pending.event) };
      intent = await tracker.begin({ ...plan.touchSource, at: now(), nonce: `rerun:${plan.jobId}:${plan.deliveryId ?? now()}` });
    }
    // Phase two, NOT timed (issue #961): the queue's client bounds each command, and a timer that fired first could
    // only say less than its error does.
    say = lifecycleFeed?.mark?.() ?? null;
    if (kind === "local" || kind === "cron") {
      sent = true;
      adds = 1;
      const { id, existing } = kind === "local"
        ? await enqueueLocalJobReporting(queue, { folder: plan.job.folder, flow: plan.job.flow, task: plan.job.task, ...randomRerunFields(plan.job), ...(interventionOrigin === "agent" ? { agentStart: true } : {}), now: new Date(now()) })
        : await enqueueTriggerRunReporting(queue, plan.schedule, { now: new Date(now()), ...(interventionOrigin === "agent" ? { agentStart: true } : {}), ...(plan.agent === DEFAULT_AGENT ? { agent: plan.agent } : {}), ...(datedPlan(plan.deferredStart) ? { deferredStart: { at: plan.deferredStart.at, source: "console" } } : {}) });
      if (existing === undefined) {
        lost = true;
        return enqueueUnread(what, id);
      }
      if (existing) return { refusal: swallowedRunSentence(id, existing), deduplicated: true, jobId: id };
      return await done({ ok: true, jobId: id, queue: plan.queue });
    }
    // A forge job's mark is set by the helper, right before each add (issue #987): its builder, its read of a durable
    // approval and its routed queue's connect come first, and each throws with nothing sent (`forgeUnsent`).
    forging = true;
    const add = () => enqueueForgeJob(queue, plan.forge, plan.job, { routeFn: route.open, onAdd: () => { sent = true; adds += 1; } });
    let res = await add();
    if (res.deduplicated && interventionOrigin !== "agent" && plan.job?.fork === undefined && await freedWindow(queue, plan.jobId, res.survivingJobId)) res = await add();
    // Issue #1360: a fork's window is its own (`forkAskOf`), so only the very same fork is taken by it.
    if (res.deduplicated && plan.job?.fork !== undefined) return { refusal: `this same fork, with the same point, message, model and thinking level, was queued within the last 10 minutes (job ${res.survivingJobId}), so nothing was queued. Follow that run, change the fork, or try again once those minutes have passed`, deduplicated: true, jobId: res.jobId, survivingJobId: res.survivingJobId };
    if (res.deduplicated) return { refusal: `the same target and flow ran or is running within the last 10 minutes (job ${res.survivingJobId}), so the queue's semantic window took this re-run as a duplicate and nothing was queued. Try again once that window has passed`, deduplicated: true, jobId: res.jobId, survivingJobId: res.survivingJobId };
    // The queue the job is on: the routed one where the helper sent it to an approval's owner host, which is where its
    // cancel (the banner's Undo) has to look.
    return await done({ ok: true, jobId: res.jobId, queue: res.queue ?? plan.queue });
  } catch (err) {
    if (forging && !sent) {
      // A forge job refused before any add (issue #987). A builder's refusal, which Valkey had no part in, asks for
      // its intent's abort and waits for it before the answer leaves, so the refusal leaves no tracker begun behind it
      // (left begun, it is what makes the Zero touch page read unavailable) unless that abort itself gets no answer:
      // the touch store gives it 2 seconds and hands back its failure, and the intent then stays pending. Where Valkey
      // did not answer, the abort is started and not waited for, as after a lost answer.
      lost = unansweredBeforeAdd(err);
      return forgeUnsent(err);
    }
    // Issue #1072: the add was refused by its client before it left, on a connection that died after the connect.
    if (adds === 1 && addNeverLeft(err)) {
      dropDeadQueue(queue);
      return { unreachable: ADD_NOT_SENT };
    }
    // Only Valkey's own reply is an answer: after any other throw no further command is waited for.
    lost = !refusedByValkey(err);
    if (sent && lost) return enqueueUnconfirmed(what, { counted });
    return { unreachable: `${boundedText(err?.message ?? String(err))}; nothing was queued` };
  } finally {
    // The intent of a run that was not queued is taken back. After a lost answer that is started and not waited for:
    // its command would wait out the same bound on the Valkey that just did not answer.
    if (intent) {
      const aborting = Promise.resolve().then(() => tracker.abort(intent)).catch(() => {});
      if (!lost) await aborting;
    }
    // Started, never awaited: the answer does not wait for a QUIT.
    route.close();
    void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
  }
}

/** How long one start on another machine keeps every other one of the same run out, should its console stop halfway. */
const ELSEWHERE_CLAIM_MS = 60_000;
/** Take a job that no worker holds out of its queue, and answer what puts it back as it was; null where one took it or it is gone. */
async function takeOut(queue, jobId) {
  const job = await queue.getJob(jobId);
  if (!job || !QUEUED_STATES.includes(await job.getState()) || (await queue.remove(jobId)) !== 1) return null;
  const { attempts, removeOnComplete, removeOnFail } = job.opts;
  return () => queue.add(job.name, job.data, { jobId, attempts, removeOnComplete, removeOnFail });
}

/**
 * Start a run anew that waits for a machine which does not answer (issue #1734), by the plan `planRerun` made with `leaving`: its recovery leaves
 * that machine's line first, so the queue never runs both, and what it kept is let go once the new one is queued. Before that the attempt is marked
 * as given away: a machine that is only cut off may still work on it, and stops it once it is back. Where the new one is
 * not queued the recovery goes back in that line without the mark, and the run waits as it did. `{ ok: true, jobId, queue }`, or `enqueueRerun`'s own answers.
 */
export async function startElsewhere(plan, { url, queueFn = makeQueue, redisFn = makeRedisClient, parseConnectionFn = parseConnection, enqueueFn = enqueueRerun, connectTimeoutMs = 2500, ...deps } = {}) {
  if (typeof plan?.leaves?.jobId !== "string" || typeof plan.leaves.queue !== "string" || typeof plan.leaves.lost?.jobId !== "string" || !Number.isSafeInteger(plan.leaves.lost.starts)) return { refusal: "not a plan to start somewhere else" };
  const { leaves, ...rerun } = plan;
  const connected = await connectedQueue({ url, options: { name: leaves.queue }, queueFn, parseConnectionFn, connectTimeoutMs });
  if (!connected.queue) return { unreachable: connected.unreachable };
  const { queue } = connected;
  const redis = boundedClient(redisFn, url);
  // One press alone goes on: BullMQ's remove answers a job that somebody took out a moment ago as it answers its own.
  const claim = recoveryClaimKey(plan.jobId, "elsewhere");
  let mine = false;
  try {
    try { mine = (await redis.set(claim, leaves.queue, "PX", ELSEWHERE_CLAIM_MS, "NX")) === "OK"; } catch (err) { return { unreachable: `${boundedText(err?.message ?? String(err))}; nothing was changed` }; }
    if (!mine) return { refusal: `${plan.jobId} is being started somewhere else already; nothing was changed` };
    try { await giveAway({ redis, runId: plan.jobId, ...leaves.lost }); } catch (err) {
      if (!refusedByValkey(err)) void Promise.resolve().then(() => redis.del(givenAwayKey(plan.jobId))).catch(() => {});
      return { unreachable: `${boundedText(err?.message ?? String(err))}; nothing was changed` };
    }
    const keep = () => redis.del(givenAwayKey(plan.jobId));
    let putBack;
    try { putBack = await takeOut(queue, leaves.jobId); } catch (err) {
      // Either way nothing new starts, so the machine may go on with it. Unmarked, it is not stopped, and its recovery is queued again if it left.
      await keep().catch(() => {});
      if (refusedByValkey(err)) return { unreachable: `${boundedText(err.message)}; nothing was changed` };
      return { invalid: `Whether ${plan.jobId} left the line could not be read, and nothing new was started. Its page says where it is`, partial: true };
    }
    if (putBack === null) {
      await keep().catch(() => {});
      return { refusal: `${plan.jobId} was taken up again meanwhile, so nothing was changed` };
    }
    const got = await enqueueFn(rerun, { url, queueFn, parseConnectionFn, connectTimeoutMs, ...deps });
    if (got?.ok === true) {
      await removeCheckpointPointer({ redis, runId: plan.jobId });
      return got;
    }
    // An add that was not confirmed may have landed: the recovery stays out, since two runs of one task is the worse end.
    if (got?.partial === true) return got;
    try { await keep(); await putBack(); } catch { return { invalid: `Nothing new was started, and ${plan.jobId} could not be put back in line. Run it again from its page`, partial: true }; }
    return got;
  } finally {
    if (mine) await Promise.resolve().then(() => redis.del(claim)).catch(() => {});
    void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
    redis.disconnect?.();
  }
}

/** A run's instant in millis, `endedAt` else `startedAt` (the mirror's score). */
function runAt(r) {
  const t = Date.parse(r?.endedAt ?? r?.startedAt ?? "");
  return Number.isFinite(t) ? t : -Infinity;
}

/**
 * The comment trigger for `kind` as the receiver groups it (`receiver/src/config.mjs`: `group.comment`), read from the
 * triggers file through the loaders' own parser: `{ index, phrase, run }` (the normalized run fields), null when the
 * file names none for that forge, or `{ refusal }` when the file does not load.
 */
function commentTriggerFor(triggersPath, kind, fs) {
  const loaded = loadTriggerEntries(triggersPath, fs);
  if (loaded.refusal) return loaded;
  // As the file has it, on or off (issue #1359): an answer goes on with a run, and the receiver takes one through it too.
  for (const [index, entry] of entriesAsWritten(loaded.entries).entries()) {
    const { on, run } = entry;
    if (on.type !== "comment" || run.kind !== kind) continue;
    return { index, phrase: on.phrase, run, entry };
  }
  return null;
}

/**
 * Issue #1357: an approval whose trigger has other gates, another deadline, raise or job cap than it was asked under, no
 * gates any more, or stands at another place in the file, which is how a request names it. The worker refuses every decision on it, and while it stands, every run on its item: a person ends it.
 */
export const APPROVAL_POLICY_MOVED = "its automation changed or moved since pi asked; putting it back lets you decide (until then nothing can approve or decline it, approval-policy-changed, and no other run on its item starts), or end this request, and the task can run again; nothing was queued";

/** Issue #1357: an approval whose decision a worker took and whose job is gone since: nothing goes on with it, and a person ends it. */
export const APPROVAL_JOB_GONE = "the job that took its answer is gone, so pi does not go on; end this request, and the task can run again (until then no other run on its item starts); nothing was queued";

/**
 * Whether a parked run's RETAINED JOB can take an answer typed into the console (issues #642, #647): `{ kind, delivery,
 * rule }` or `{ refusal }`. The planner's refusals that the job's data and the triggers file decide, in its order: the
 * data expired (`data` null), data a newer pi-dispatch queued (`jobDataNewer`, issue #761), not a forge issue's run, a
 * pull request's park, an approval asked under another policy than its trigger has now (issue #1357), and a comment
 * trigger the receiver would not route a reply through (absent, a command, without `run.resume`, without a flow). ONE
 * predicate, so the run page's Chat panel offers the reply form exactly where
 * `planParkedAnswer` would plan it, and shows this sentence where it would not; whether the run is parked and still
 * unanswered is the caller's (the record and `chatModeOf`).
 */
export function parkedAnswerRefusalOf({ jobId, data, triggersPath, approval = false, fs = nodeFs }) {
  if (data === null || data === undefined) return { refusal: `the queue no longer holds ${jobId}'s data (${RERUN_DATA_KEPT_TEXT.forge}), so the reply cannot be built; answer on the forge instead` };
  // Issue #761: the reply copies its repo, project and target (and an approval's match) from this job, and is stamped
  // with this build's version: a newer pi-dispatch's job may carry a field that copy drops, so it is answered from a
  // console of that release, in the words a re-run of such a job uses.
  if (jobDataNewer(data)) return { refusal: `${jobId} was queued by a newer pi-dispatch, whose job this console cannot rebuild, so the reply cannot be built here; answer it from a console of that release` };
  const kind = data.kind;
  const delivery = COMMENT_DELIVERY[kind];
  if (!isForgeKind(kind) || !delivery) return { refusal: `${jobId} is a ${String(kind)} run; only a forge issue's parked run is answered this way` };
  if (approval && !Array.isArray(data.gates)) return { refusal: "the approval's retained job has no gate declaration; nothing was queued" };
  if (approval && Array.isArray(data.gates)) {
    const loaded = loadTriggerEntries(triggersPath, fs);
    if (loaded.refusal) return loaded;
    const index = data.trigger?.matched?.index;
    const entry = asWritten(loaded.entries[index]);
    // Issue #1357: the worker's own rule (`makeCheckApprovalPolicy`). It binds a request to the gates, the deadline, the
    // raise and the job cap it was asked under, and refuses every decision once the trigger says others, or another trigger
    // stands at its place: what a person would approve is no longer what was asked.
    if (!entry || entry.run.kind !== kind || !entryTypeMatches(entry, data) || !entry.run.gates || entry.run.resume !== true || approvalConfigDigest(entry.run) !== approvalConfigDigest(data)) return { refusal: APPROVAL_POLICY_MOVED };
    return { kind, delivery, rule: { index, run: entry.run, entry }, approval: true };
  }
  if (data.target?.type !== "issue") return { refusal: `${jobId} parked on a pull request, whose reply must carry the trigger phrase (the receiver's rule: its key needs the head branch); answer on the forge` };
  if (typeof triggersPath !== "string" || triggersPath === "") return { refusal: "the triggers file is not known here (PI_TRIGGERS_FILE), so the reply cannot be built as the receiver builds it" };
  const rule = commentTriggerFor(triggersPath, kind, fs);
  if (rule?.refusal) return { refusal: rule.refusal, ...(rule.unread === true ? { unread: true } : {}) };
  if (!rule) return { refusal: `the triggers file has no ${kind} comment trigger, so the receiver would not route a reply either` };
  if (rule.run.command !== undefined) return { refusal: `the ${kind} comment trigger runs a command, and a parked reply resumes only a flow (the receiver's rule)` };
  if (rule.run.resume !== true) return { refusal: `the ${kind} comment trigger does not set run.resume, so a reply cannot resume the parked transcript (the receiver's rule)` };
  if (typeof rule.run.flow !== "string" || rule.run.flow === "") return { refusal: `the ${kind} comment trigger names no flow` };
  return { kind, delivery, rule };
}

/**
 * Plan an ANSWER to a parked run, typed into the console (issue #642, REQ-AWAIT-INPUT). Free; `{ plan }` or `{ refusal }`.
 *
 * The job is the one the RECEIVER builds for a phrase-free reply on that forge (`routeComment`'s parked-reply path),
 * field for field: the comment trigger's run fields as the triggers file says now, `parkedReply: true`, `matched` naming
 * the comment trigger, and `trigger.comment.body` the answer. Only four things differ, by design: the delivery id (a
 * fresh `console-<hex>`), the sender (`{ id: null }`: no forge account sent it), the GitHub author association
 * (`CONSOLE_ASSOCIATION`) and `console: { by }`, the token's name, which the worker prints in its trail comment.
 * `repo`, `projectId`, `azure` and the target come from the parked run's retained job, so the reply lands on the
 * transcript that parked. Then the worker's own gates apply as for any reply, the `not-parked` check first.
 *
 * Refused by name: a `by` that is not a token name; an empty or oversized answer (`boundAnswerText`: control characters
 * scrubbed, newlines kept, at most 8 KiB, never cut); no record; a run that is not parked (not `completed` with
 * `awaiting-input`); already answered (a later run on the same target, `targetKeyOf`'s comparison); being answered (a
 * job on its target queued or running, which has no record yet: `readPendingAnswer`, issue #647), or that queue scan
 * unreadable or unable to tell (a queue deeper than its budget: `parkedVerdictOf`'s sentence, the Chat panel's); and `parkedAnswerRefusalOf`'s: expired job data, a job a newer pi-dispatch queued, a pull request's park (its reply needs the
 * head branch, so it keeps the phrase, the receiver's rule), and a comment trigger the receiver would not route a reply
 * through (absent, a command, or without `run.resume`).
 *
 * `plan`: `{ kind: "parked-answer", jobId (the parked run), forge, target, said, deliveryId, queue, job, runFields,
 * reserve }`, `said` what the answer says (`answerSaid`), and beside the plan, never in it, `ask`: what pi asked, in full
 * for the preview to quote. The
 * reserve over the same inputs as `planRerun`'s (`overlay`, `env`, `modelEndpoints`, `builtinModel`).
 *
 * A run whose question is a `choice` question (issue #1165) is answered with `choice`, one of the keys its record lists
 * now: the reply is `Chosen: <key> (<label>)`, the message the resumed conversation reads; or, since issue #1357, with
 * `text`, the person's own words. A choice is refused for any other run.
 *
 * A run whose question is a set (issue #1566) is answered with `answers`, one for each question (`setAnswerOf`), judged against
 * the set its record holds now and sent as one text; or with `text`, as any free-text question.
 *
 * `from` is who answers: `"console"` (a token, `by` its name) or `"panel"` (the panel's `/dispatch chat`, issue #647
 * part 2, which has no token: `by` is then the reserved `PANEL_ANSWER_BY` whatever is passed, and the worker's trail says
 * the answer came from the panel). A console token NAMED `panel` is refused, so no token can sign as the panel.
 */
export async function planParkedAnswer({
  url,
  logsDir,
  jobId,
  text,
  choice = null,
  answers = null,
  asked: seen = null,
  by,
  forPerson = null,
  draftRunId = null,
  draftDigest = null,
  answerStoreFn = makeAnswerDraftStore,
  from = "console",
  triggersPath = null,
  overlay = {},
  env = {},
  modelEndpoints = null,
  builtinModel = () => null,
  notional = null, pools = null,
  redisFn = makeRedisClient,
  queueFn = makeQueue,
  parseConnectionFn = parseConnection,
  runsFn = null,
  random = randomBytes,
  fs = nodeFs,
  now = () => Date.now(),
  timeoutMs = 2500,
  planTimeoutMs = PAID_PLAN_TIMEOUT_MS,
  pendingBudget = PENDING_SCAN_BUDGET,
} = {}) {
  const who = from === "panel" ? PANEL_ANSWER_BY : consoleAnswerBy({ by });
  if (who === null) return { refusal: "the answer needs the console token's name (lowercase letters, digits, . _ -)" };
  const sentFor = sentForOf(who, forPerson);
  if (sentFor === null) return { refusal: SENT_FOR_NOBODY };
  if (from !== "panel" && who === PANEL_ANSWER_BY) return { refusal: `this console token is named "${PANEL_ANSWER_BY}", the name the /dispatch panel's answers are signed with, so the forge would say the panel answered; answer with a token of another name` };
  if (choice !== null && (typeof choice !== "string" || !QUESTION_CHOICE_KEY_RE.test(choice))) return { refusal: "a choice is named by one of the question's or the approval's keys; nothing was queued" };
  if (choice !== null && String(text ?? "") !== "") return { refusal: "a choice is answered alone, with no decision or text; nothing was queued" };
  if (answers !== null && (choice !== null || String(text ?? "") !== "" || draftRunId !== null || draftDigest !== null)) return { refusal: SET_ALONE };
  // A choice's reply is built once its record is read (issue #1165), and a set's (#1566); any other answer is bounded now, before any read.
  let bounded = choice === null && answers === null ? boundAnswerText(text) : null;
  if (bounded?.refusal) return { refusal: bounded.refusal };
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { refusal: "a run id is letters, digits and . _ : -, at most 200 characters" };
  if (typeof triggersPath !== "string" || triggersPath === "") return { refusal: "the triggers file is not known here (PI_TRIGGERS_FILE), so the reply cannot be built as the receiver builds it" };
  let redis = null;
  let fleet = null;
  const release = releaseOf(() => fleet, () => redis);
  // ONE step with its own end (issue #961), as `planRerun` is.
  const work = (async () => {
    redis = boundedClient(redisFn, url);
    const read = await readRunById(redis, { logsDir, jobId, fs, timeoutMs });
    // `unread` marks a refusal that is about a read and not about the run, as `planRerun`'s: a confirm says Valkey is why.
    if (!read.record) return { refusal: recordReadRefusal(read, jobId, "answered"), ...(read.missing !== true && typeof read.invalid !== "string" ? { unread: true } : {}) };
    const record = read.record;
    let draftBinding = null;
    if (draftRunId !== null || draftDigest !== null) {
      if (record.reason === "awaiting-approval" || !JOB_ID_RE.test(draftRunId ?? "") || !/^[a-f0-9]{64}$/.test(draftDigest ?? "")) return { refusal: "A draft source needs its retained run id and digest, and cannot answer an approval." };
      const source = await within(answerStoreFn({ redis, now }).privateDraft(jobId), timeoutMs, () => null);
      if (!source?.draft || source.meta?.runId !== jobId || source.meta?.draftRunId !== draftRunId || source.digest !== draftDigest) return { refusal: "The draft changed or expired. Reload its run page and preview the answer again." };
      draftBinding = { draftRunId, draftDigest, draftSourceRunId: jobId };
    }
    if (record.outcome !== "completed" || !["awaiting-input", "awaiting-approval"].includes(record.reason)) return { refusal: notParkedRefusal(jobId, record) };
    // Issue #917 (DES-QUESTION-RECORD-IS-THE-TRUTH): a run whose record names a question is answered exactly when its
    // question record is no longer open or its current ask is a later run's (the chain asked again, so that later run is
    // the one to answer), and a store that cannot be read refuses, never the later-run rule below.
    const asked = record.reason === "awaiting-input" ? questionRecordOf(record.question) : null;
    let choices = null;
    let question = null;
    let picked = null;
    // What it answers, in pi's own words, for the preview to quote (issue #1357): the question's, or the approval's ask.
    let ask = null;
    if (asked !== null) {
      const current = await within(makeQuestionStore({ redis, now }).read(asked.id), timeoutMs, () => ({ error: "timeout" }));
      if (!current.ok || current.newer) return { refusal: QUESTION_UNREAD, ...(current.newer ? {} : { unread: true }) };
      const state = current.record ? questionStateForRun(current.record, asked) : null;
      if (state === "asked-again") return { refusal: `${jobId} was already answered: ${current.record.askedRunId} continued it and asked again, and that run is the one waiting for an answer` };
      if (state !== "open") return { refusal: `${jobId} was already answered or its question closed (${current.record ? current.record.state : "its record is gone"})` };
      if (isTodo(current.record)) return { refusal: TODO_NO_ANSWER };
      // Issue #1736: an answer that names what it read is for that asking alone.
      if (seen !== null && (current.record.id !== seen.questionId || current.record.generation !== seen.generation)) return { refusal: `${jobId}'s question was asked again since it was read; read it again. Nothing was queued` };
      choices = questionChoicesOf(current.record);
      question = current.record;
      ask = askOf(current.record);
      if (answers !== null) {
        bounded = setAnswerFor(current.record, answers);
        if (bounded.refusal) return { refusal: bounded.refusal };
      }
    } else if (record.reason !== "awaiting-approval") {
      // An approval follows its own request, read below: a later run on its item does not decide it, and one that was
      // started over it is refused `approval-pending` (issue #1357).
      // Answered = a LATER run on the same kind and target (readParkedRuns' rule): the newest runs of this host and the
      // mirror, the fleet reader's wide window, which holds any run newer than this one.
      const runs = runsFn ? await runsFn() : await answeredWindow(redis, { logsDir, fs, now, timeoutMs });
      const at = runAt(record);
      const key = targetKeyOf(record.kind, record.target);
      const later = (Array.isArray(runs) ? runs : []).find((r) => r?.purpose !== "answer-draft" && key !== null && targetKeyOf(r?.kind, r?.target) === key && runAt(r) > at);
      if (later) return { refusal: `${jobId} was already answered: ${String(later.jobId ?? "a later run")} ran on ${String(record.target)} after it` };
    }
    if (answers !== null && bounded === null) return { refusal: `${jobId} asked no set of questions, so it takes no answers to one; reload it and answer what it asks. Nothing was queued` };
    // Issue #1165: a choice question takes one of the choices its record lists now, sent as the key and its label, and
    // only a choice question takes one. Issue #1238: an approval's own choices are judged below, against its request.
    // Issue #1357: or, in place of a choice, the person's own words (the task page's Something else): the conversation goes
    // on with them, as it does with any reply on the issue that names no choice.
    if (record.reason !== "awaiting-approval" && choice !== null) {
      if (choices === null) return { refusal: `${jobId}'s question takes a written answer, not a choice` };
      const chosen = choices.find((c) => c.key === choice) ?? null;
      if (chosen === null) return { refusal: `${jobId}'s question does not offer that choice (it was asked again with other choices, or the key is not one of them); reload it and choose again` };
      picked = chosen;
      bounded = boundAnswerText(`Chosen: ${chosen.key} (${chosen.label})`);
      if (bounded.refusal) return { refusal: bounded.refusal };
    }
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
    const found = await fleet.find(jobId);
    const data = found?.job?.data ?? null;
    const approval = record.reason === "awaiting-approval";
    if (approval && !/^[a-f0-9]{64}$/.test(record.approval?.requestId ?? "")) return { refusal: "the approval request has no valid durable identifier; nothing was queued" };
    const judged = parkedAnswerRefusalOf({ jobId, data, triggersPath, approval, fs });
    if (judged.refusal) return { refusal: judged.refusal };
    const { kind, delivery, rule } = judged;
    let approvalQueue = null;
    let approvalChoice = null;
    let approvalDecision = null;
    let approvalKept = null;
    if (approval) {
      const store = makeApprovalStore({ redis, now });
      const current = await within(store.read(record.approval.requestId), timeoutMs, () => ({ error: "timeout" }));
      if (!current.ok) return { refusal: APPROVAL_UNREAD, unread: true };
      if (!current.request || current.request.state !== "pending" || current.request.runId !== jobId) {
        // Issue #1357: one whose answer's job is gone is still listed as asking, so why it takes no answer is said.
        const taken = current.request?.runId === jobId ? await within(store.taken(current.request), timeoutMs, () => null) : null;
        return { refusal: taken?.gone === true ? APPROVAL_JOB_GONE : APPROVAL_NOT_PENDING };
      }
      approvalKept = current.request;
      ask = current.request.summary;
      // Issue #1238: a named choice is one the request itself offers, read now from its private state, and it is sent as
      // `/choose <key>`, which the worker turns into a question decision with the choice's words: no approval, no raise.
      if (choice !== null) {
        approvalChoice = (approvalChoicesOf(current.request) ?? []).find((c) => c.key === choice) ?? null;
        if (approvalChoice === null) return { refusal: `${jobId}'s approval request does not offer that choice (approval-choice-invalid); reload it and choose again` };
        bounded = boundAnswerText(`/choose ${approvalChoice.key}`);
        if (bounded.refusal) return { refusal: bounded.refusal };
      }
      // Only the worker's private request knows where its canonical session lives. A host name in a public record
      // is display data, not a routing declaration; inferring a queue from it could resume on the wrong filesystem.
      approvalQueue = current.request.hostQueue ?? null;
      // What the worker will take these words for, by its own reading of a reply (issue #1357): the preview and the reserve
      // say the decision, not the box it was typed in.
      approvalDecision = approvalReply(bounded.text, { phrase: data.trigger?.matched?.phrase, choices: current.request.request?.choices ?? null }).decision;
      // Issue #1571: a change to a protected file is approved under its own lines, by `change-approve` alone, whatever surface asks.
      if (current.request.change !== undefined && approvalDecision === "approved") return { refusal: "a change to a protected file is approved on its task's page, under its lines (approval-change-console); nothing was queued" };
    }
    // Issue #1571: an answer of a kept conversation always starts a run that asks the approvals, whoever asked it.
    if (!approval) {
      const first = await answerFirstOf(redis, { mode: "resume", kind, repo: data.repo, target: data.target }, undefined, { now, timeoutMs });
      if (first !== null) return { refusal: first.refusal };
    }
    // Issue #647: an answer already queued or running has no record yet, so the later-run check above cannot see it.
    const pending = await readPendingAnswer({ queues: fleet.names.map((n) => fleet.queueOf(n)), kind: record.kind, target: record.target, runId: jobId, budget: pendingBudget, timeoutMs });
    if (pending.jobId) return { refusal: `${jobId} is being answered: ${pending.jobId} is queued or running on ${String(record.target)}` };
    // A scan that could not tell refuses (chat-mode's FAIL LOUDLY rule for `pendingTooMany`: on a queue too deep to
    // check, a queued answer can outlast the ten-minute semantic window that would swallow a second one), with the
    // sentence the Chat panel and the parked inbox show for the same scan.
    if (pending.jobId !== null) {
      const verdict = parkedVerdictOf(pending);
      return { refusal: verdict.mode === null && pending.tooMany === true ? `${verdict.says} Nothing was queued.` : `whether an answer to ${jobId} is already queued or running could not be told (the queue could not be read); nothing was queued, try again`, unread: true };
    }
    const deliveryId = consoleDeliveryId(random);
    // The receiver's routeComment, field for field and in its spreads (`runFieldsOf`): absent stays absent, so the job's
    // data is the one a forge reply would have made. NO FAN-OUT: the loader refuses `run.replicas` beside `run.resume`
    // (a resumed run continues one lineage), and a reply needs resume, so a parked answer is always exactly one job.
    // The fan-out this used to carry for replicas could not be reached, and dead code that multiplies spend is the
    // kind a later change revives by accident; `replicas` still rides `runFieldsOf` as the receiver's job has it.
    const job = {
      repo: data.repo,
      ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
      ...(data.azure !== undefined ? { azure: data.azure } : {}),
      target: approval ? { ...data.target } : { type: "issue", number: data.target.number, title: data.target.title, body: data.target.body },
      ...runFieldsOf(rule.entry, rule.run.flow, data.repo),
      parkedReply: !(approval && data.target.type !== "issue"),
      ...(rule.run.modelSelection !== undefined ? { replyReceivedAt: now() } : {}),
      ...(approval ? { approvalRequestId: record.approval.requestId } : {}),
      console: { by: who, ...sentFor, ...(draftBinding ?? {}), ...(asked === null ? {} : { question: { id: asked.id, generation: asked.generation } }) },
      trigger: {
        event: delivery.event,
        action: delivery.action,
        deliveryId,
        sender: { id: null },
        matched: approval ? { ...data.trigger.matched } : { index: rule.index, type: "comment", phrase: rule.phrase },
        comment: { body: bounded.text, ...(delivery.association ? { author_association: CONSOLE_ASSOCIATION } : {}) },
      },
    };
    const drawn = rule.run.modelSelection !== undefined && typeof record.provider === "string" && typeof record.model === "string" ? { provider: record.provider, model: record.model } : null;
    return { ask, settles: settlesOf(question, { words: bounded.text, choice: picked, at: now() }), plan: { kind: "parked-answer", jobId, forge: kind, target: record.target ?? targetOf(data), said: answerSaid({ what: approval ? "approval" : "answer", data: job }, approvalKept), deliveryId, queue: approvalQueue ?? forgeQueueName(kind, job, fleet.hosts), job, runFields: runFieldsSummary(job), ...(approval ? { approval: { requestId: record.approval.requestId, action: record.approval.action, decision: approvalDecision, cap: rule.run.gateBudgetRaiseUsd ?? null, ...(approvalChoice ? { choice: { key: approvalChoice.key, label: approvalChoice.label } } : {}) } } : {}), reserve: await continuedReserve(redis, jobId, approval && record.approval.action === "budget-raise" && approvalDecision === "approved" ? { ...job, maxCostUsd: rule.run.gateBudgetRaiseUsd } : job, { overlay, env, modelEndpoints, builtinModel, notional, pools, drawn, timeoutMs, forge: kind }) } };
  })();
  try {
    return await within(work, planTimeoutMs, () => ({ refusal: `could not read the parked run or its job (no answer within ${planTimeoutMs / 1000} seconds); nothing was queued`, unread: true }));
  } catch (err) {
    return { refusal: `could not read the parked run or its job (${boundedText(err?.message ?? String(err))}); nothing was queued`, unread: true };
  } finally {
    release();
    work.then(release, release);
  }
}

/** Issue #1736: whom an agent's session answers for, as the job's `console` carries it: `{ for }`, nothing for a person's own, or null for no console name. */
const sentForOf = (by, forPerson) => {
  const named = forPerson === null ? {} : consoleForOf({ by, for: forPerson });
  return named.invalid === true ? null : named;
};
const SENT_FOR_NOBODY = "whom this is sent for is no name of this console; nothing was queued";

/** Issue #1566: a set's answers sent beside another kind of answer, which would leave open which of the two counts. */
export const SET_ALONE = "the answers to a set of questions are sent alone, with no other choice, decision, text or draft; nothing was queued";

/** What pi asked, for a preview to quote: the question's text, or a set's questions by number without their choices (issue #1566). */
const askOf = (record) => questionSetOf(questionRequestOf(record))?.map((q, i, set) => (set.length === 1 ? q.question : `${i + 1}. ${q.question}`)).join(" ") ?? record.text;

/** The answer to the set question `record` holds now (issue #1566), `{ text }` or `{ refusal }`. */
function setAnswerFor(record, answers) {
  const set = questionSetOf(questionRequestOf(record));
  if (set === null) return { refusal: "this question is not a set, so it takes one answer: reload it and answer what it asks. Nothing was queued" };
  return setAnswerOf(set, answers);
}

/** Issue #1470: a To do where an answer was sent: words are none of its settlements, so nothing is queued and it stays. */
 /** Issue #1462: a resident's To do is reported on its page, never answered as a question. */
export const RESIDENT_TODO_NO_ANSWER = "this is a To do, which a person reports rather than answers: tick its steps, say that it is ordered, done, or that you cannot do it, on its always-on automation's page; nothing was sent";
export const TODO_NO_ANSWER = "this is a To do, which a person reports rather than answers: tick its steps, say that it is ordered, done, or that you cannot do it, on its task in the console or with pi-dispatch chat and its run; nothing was queued";

/** Issue #917: a question record that could not be read; nothing is ever decided on the later-run rule instead. */
export const QUESTION_UNREAD = "the question's record could not be read (the question store did not answer, or a newer release wrote it); nothing was queued, try again";

/**
 * Issue #1166: plan an operator's answer to a resident's question (a record of the `page` mode), read and checked as a
 * fresh one is: open, of the generation the page showed, and answered by its options (`approve` or `decline` with an
 * optional reason, one of its choices, or text). It queues no job and starts nothing, so what it plans holds no job
 * and no reserve, and says `free`: the answer is written to the record (`answerResidentQuestion`), and the resident's own worker
 * delivers it to its /inbox. `decisionId` is this answer's own id, so a confirm sent twice is one answer.
 */
function planResidentAnswer(record, { who, generation, decision, choice, text, random }) {
  // Issue #1462: a resident's To do is reported, on its page, as a job's is on its task.
  if (isTodo(record)) return { refusal: RESIDENT_TODO_NO_ANSWER };
  if (record.state === "answered" || record.state === "claimed") return { refusal: "this question was answered already; nothing was sent" };
  if (record.state !== "open") return { refusal: `this question is no longer open (${record.state}); nothing was sent` };
  if (record.generation !== generation) return { refusal: "this question was asked again since the page was drawn; reload it and answer the question as it stands now" };
  const decides = record.options === "approve-decline";
  const chooses = record.options === "choice";
  if (decides && (decision === null || decision === "choice")) return { refusal: "this question takes a decision: approve, or decline with an optional reason" };
  if (chooses && decision !== "choice") return { refusal: "this question takes one of its choices" };
  if (!decides && !chooses && decision !== null) return { refusal: "this question takes a written answer, not a decision" };
  const chosen = chooses ? (questionChoicesOf(record) ?? []).find((c) => c.key === choice) ?? null : null;
  if (chooses && chosen === null) return { refusal: "this question does not offer that choice (it was asked again with other choices, or the key is not one of them); reload it and choose again" };
  let words = "";
  if (!decides && !chooses) {
    const bounded = boundAnswerText(String(text ?? ""));
    if (bounded.refusal) return { refusal: bounded.refusal.replace("nothing was queued", "nothing was sent") };
    words = bounded.text;
  } else if (decision === "decline" && String(text ?? "").trim() !== "") {
    const bounded = boundAnswerText(String(text).trim());
    if (bounded.refusal) return { refusal: bounded.refusal.replace("nothing was queued", "nothing was sent") };
    words = bounded.text;
  }
  // Only the operator's preview sees the original question. Keep it outside the queued
  // plan and the audit digest. The same read already checked its generation and choice.
  return { ask: record.text, item: record.item, plan: { kind: "question-answer", resident: record.resident, id: record.id, generation: record.generation, decisionId: consoleDeliveryId(random), cue: record.cue, options: record.options, ...(chosen ? { choice: chosen } : {}), decision: decides ? (decision === "approve" ? "approved" : "declined") : null, text: words, by: who, target: null, free: true } };
}

const ANSWER_FIRST_UNREAD = "whether an approval on this task goes first could not be read; try again. Nothing was queued";

/**
 * What has to be over on its item before an answer to the open question `record` can start its run `next` (issue #1571, approval-first.mjs):
 * `{ refusal, first? }`, the sentence its page draws in place of the answer box, or null. Asked before anything is typed and before a
 * preview, since the worker would refuse that run and the words would be typed for nothing. `redis` is the caller's own.
 */
export async function answerFirstOf(redis, record, next, { now = () => Date.now(), timeoutMs = 2500, report = false } = {}) {
  const ask = async () => makeApprovalFirst({ approvals: makeApprovalStore({ redis, now }), changes: makeProtectedChangeStore({ redis, now }), pauses: makeQuestionPauseStore({ redis, now }) }).before(record, next);
  const got = await within(ask().catch(() => ({ error: "unread" })), timeoutMs, () => ({ error: "timeout" }));
  return got.error ? { refusal: ANSWER_FIRST_UNREAD, unread: true } : got.first ? { refusal: answerFirstText(got.first, { report }), first: got.first } : null;
}

/**
 * The run an answer to `record` starts, under its trigger as the file has it now (issue #1470): `{ job }`, the asking job with that
 * trigger's fields, so a preview names the limit the run will have and not the one it had when pi asked; or `{ refusal }`, as the
 * worker would refuse the answer, where the trigger changed or is gone or the file cannot say. A console told of no triggers file
 * judges nothing and says what the record does: the worker judges it. `unread` marks a refusal that is about the file and not the question.
 */
export function nextRunOf(record, triggersPath, fs = undefined) {
  if (typeof triggersPath !== "string" || triggersPath === "") return { job: record.continueJob ?? null };
  const checked = makeCheckQuestionPolicy({ triggersPath, parseTriggers, ...(fs ? { fs } : {}) })(record);
  if (checked.ok) return { job: record.continueJob ? withTriggerNow(record.continueJob, checked.entry) : null };
  if (checked.newer) return { refusal: "the triggers file was written by a newer pi-dispatch, so whether pi still asks this cannot be judged here; upgrade this console. Nothing was queued", unread: true };
  if (checked.unavailable) return { refusal: "the triggers file could not be read, so whether pi still asks this is not known; try again. Nothing was queued", unread: true };
  return { refusal: "the automation that asked this changed or is gone from the triggers file, so no run could go on with it. Put the automation back, or withdraw the " + (isTodo(record) ? "To do" : "question") + ". Nothing was queued" };
}

/** The plan of an answer to a folder's task (issue #1474), `{ ask, plan, folder }` or `{ refusal }`: `answer` as it was judged, `body` its words as a forge's would be, for what is said of it. */
async function folderPlan(record, { redis, who, folder, now, timeoutMs, random, inputs, answer, body, more }) {
  const pause = await within(makeQuestionPauseStore({ redis, now }).read(record.id), timeoutMs, () => null);
  const got = await planFolderAnswer(record, { who, answer, folder, waits: pause?.live === true && pause.generation === record.generation, decisionId: consoleDeliveryId(random), reserveOf: (data) => continuedReserve(redis, goesOnFrom(record), data, { ...inputs, timeoutMs }) });
  if (got.refusal) return got;
  const said = answerSaid({ what: "question", data: { trigger: { comment: { body } }, ...(answer.report ? { todoReport: answer.report } : {}) } }, record);
  return { ask: askOf(record), ...(answer.report ? { settles: todoSettles(record) } : { settles: settlesOf(record, { words: body, choice: answer.choice, at: now() }) }), folder: { task: got.task, look: got.look, seen: got.seen }, plan: { kind: "question-answer", id: record.id, generation: record.generation, cue: record.cue, options: record.options, askedRunId: record.askedRunId, said, ...more, ...got.plan } };
}

/**
 * Plan an operator's answer to a fresh-mode question (issue #917, REQ-QUESTION-LIFECYCLE): `{ plan }` or `{ refusal }`.
 * The record is read from the question store and must be open, fresh-mode and of the `generation` the page showed (a
 * question asked again since is a new question, answered again). An `approve-decline` question takes `decision`
 * (`approve`, or `decline` with an optional reason in `text`), a `choice` one takes `decision: "choice"` and `choice`, a
 * key it lists at that generation (issue #1165, sent as `/choose <key>`, the forge's own answer), or the person's own words in `text`
 * with no decision (issue #1566), and a `free-text` one
 * takes `text` alone, or `answers` where it is a set (issue #1566, `setAnswerOf`); the text is bounded as every console answer is (`boundAnswerText`). The planned job is the answer job the worker binds at pickup, before
 * any spend (`questionAnswer: { id, generation }`, the comment body, `console.by`); it is queued without the semantic
 * window (`enqueueLateForgeJob`), since an answer must never be taken for a duplicate of the run it answers. Its
 * reserve is the asking trigger's (the continuation's, `estimateReserve` over the record's asking job): the answer job
 * itself spends nothing.
 *
 * Issue #1474: a task on a folder has no forge and no automation, so its answer queues nothing: it is judged here as any other and written on its
 * record at Confirm (folder-question.mjs), with where pi goes on, which came with it (`folder`). `again` sends one that came back as it was.
 */
export async function planQuestionAnswer({ url, id, generation, text = "", decision = null, choice = null, answers = null, again = false, folder = null, by, forPerson = null, overlay = {}, env = {}, modelEndpoints = null, builtinModel = () => null, notional = null, pools = null, triggersPath = null, redisFn = makeRedisClient, random = randomBytes, now = () => Date.now(), timeoutMs = 2500, planTimeoutMs = PAID_PLAN_TIMEOUT_MS } = {}) {
  const who = consoleAnswerBy({ by });
  if (who === null || who === PANEL_ANSWER_BY) return { refusal: "the answer needs a console token's name (lowercase letters, digits, . _ -) other than the panel's" };
  const sentFor = sentForOf(who, forPerson);
  if (sentFor === null) return { refusal: SENT_FOR_NOBODY };
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(generation) || generation < 1) return { refusal: "a question is named by its record's id and the generation the page showed" };
  if (answers !== null && (decision !== null || choice !== null || String(text ?? "") !== "")) return { refusal: SET_ALONE };
  if (decision !== null && !["approve", "decline", "choice"].includes(decision)) return { refusal: "a decision is approve, decline or choice; nothing was queued" };
  if ((decision === "choice") !== (choice !== null) || (choice !== null && (typeof choice !== "string" || !QUESTION_CHOICE_KEY_RE.test(choice)))) return { refusal: "a choice is named by one of the question's keys, with the decision choice; nothing was queued" };
  if (choice !== null && String(text ?? "") !== "") return { refusal: "a choice is answered alone, with no text; nothing was queued" };
  let redis = null;
  const work = (async () => {
    redis = boundedClient(redisFn, url);
    const got = await within(makeQuestionStore({ redis, now }).read(id), timeoutMs, () => ({ error: "timeout" }));
    if (!got.ok || got.newer) return { refusal: QUESTION_UNREAD, ...(got.newer ? {} : { unread: true }) };
    const record = got.record;
    if (!record) return { refusal: "this question's record is gone (expired, or never written); nothing was queued" };
    // Issue #1166: a resident's question is answered on its record alone, with no job.
    if (record.mode === "page" && answers !== null) return { refusal: "an always-on automation asks one question at a time, so it takes one answer; nothing was sent" };
    if (record.mode === "page") return planResidentAnswer(record, { who, generation, decision, choice, text, random });
    if (isTodo(record)) return { refusal: TODO_NO_ANSWER };
    if (record.mode !== "fresh") return { refusal: "this question continues a saved conversation; answer its parked run instead" };
    if (record.state !== "open") return { refusal: `this question is no longer open (${record.state}); nothing was queued` };
    if (!askStands(record, generation)) return { refusal: "this question was asked again since the page was drawn; reload it and answer the question as it stands now" };
    const local = record.kind === "local";
    const inFolder = async (answer, body, more = {}, from = folder) => folderPlan(record, { redis, who, folder: from, now, timeoutMs, random, inputs: { overlay, env, modelEndpoints, builtinModel, notional, pools }, answer, body, more });
    if (again === true) {
      const back = questionReturnedOf(record);
      if (back === null) return { refusal: "no answer to this question came back, so there is none to send again; nothing was sent" };
      const kept = (questionChoicesOf(record) ?? []).find((c) => c.key === back.choice) ?? null;
      return inFolder({ decision: back.decision, choice: kept, text: back.text }, kept ? `/choose ${kept.key}` : back.decision === "approved" ? "/approve" : back.decision === "declined" ? `/decline ${back.text}`.trim() : back.text, { again: true }, sentAgainFrom(folder, back.start));
    }
    const next = local ? { job: null } : nextRunOf(record, triggersPath);
    if (next.refusal) return { refusal: next.refusal };
    const first = local ? null : await answerFirstOf(redis, record, next.job, { now, timeoutMs });
    if (first !== null) return { refusal: first.refusal };
    const decides = record.options === "approve-decline";
    const chooses = record.options === "choice";
    if (decides && (decision === null || decision === "choice")) return { refusal: "this question takes a decision: approve, or decline with an optional reason" };
    // Issue #1165: a choice question takes one of the choices it lists now, and nothing else does. Issue #1566: or the person's own words.
    const words = chooses && decision === null && ownWordsIn(text);
    if (chooses && decision !== "choice" && !words) return { refusal: "this question takes one of its choices, or an answer in your own words that is no /approve, /decline or /choose" };
    if (!decides && !chooses && decision !== null) return { refusal: "this question takes a written answer, not a decision" };
    const chosen = chooses ? (questionChoicesOf(record) ?? []).find((c) => c.key === choice) ?? null : null;
    if (chooses && chosen === null && !words) return { refusal: "this question does not offer that choice (it was asked again with other choices, or the key is not one of them); reload it and choose again" };
    // Issue #1566: a set's answers, judged against the questions this generation holds, as the one text the run reads.
    const set = answers === null ? null : setAnswerFor(record, answers);
    if (set?.refusal) return { refusal: set.refusal };
    const body = set !== null ? set.text : chosen ? `/choose ${chosen.key}` : decision === "approve" ? "/approve" : decision === "decline" ? `/decline${String(text ?? "").trim() ? ` ${String(text).trim()}` : ""}` : String(text ?? "");
    const bounded = boundAnswerText(body);
    if (bounded.refusal) return { refusal: bounded.refusal };
    if (local) return inFolder({ decision: decides ? (decision === "approve" ? "approved" : "declined") : null, choice: chosen, text: decides ? String(text ?? "").trim() : chosen ? "" : bounded.text }, bounded.text);
    // Issue #1567: whether the sandbox that asked still waits, which the preview says; the worker judges it again when it takes the answer.
    const pause = await within(makeQuestionPauseStore({ redis, now }).read(record.id), timeoutMs, () => null);
    const deliveryId = consoleDeliveryId(random);
    const job = {
      repo: record.repo,
      ...(record.projectId !== undefined ? { projectId: record.projectId } : {}),
      ...(record.azure !== undefined ? { azure: record.azure } : {}),
      target: { type: record.target.type, number: record.target.number, title: "", body: "" },
      flow: record.flow,
      questionAnswer: { id: record.id, generation: record.generation },
      console: { by: who, ...sentFor },
      trigger: { event: "issue_comment", action: "created", deliveryId, sender: { id: null }, comment: { body: bounded.text } },
    };
    return { ask: askOf(record), settles: settlesOf(record, { words: bounded.text, choice: chosen, at: now() }), plan: { kind: "question-answer", id: record.id, generation: record.generation, said: answerSaid({ what: "question", data: job }, record), forge: record.kind, deliveryId, queue: QUEUE, cue: record.cue, options: record.options, ...(chosen ? { choice: chosen } : {}), ...(record.asker?.main !== undefined ? { aboutMain: record.asker.main } : {}), target: targetFor(record.kind, record), askedRunId: record.askedRunId, job, ...(pause?.live === true && pause.generation === record.generation ? { waits: true } : {}), ...(next.job ? { runFields: runFieldsSummary(next.job) } : {}), reserve: await continuedReserve(redis, goesOnFrom(record), next.job ?? job, { overlay, env, modelEndpoints, builtinModel, notional, pools, timeoutMs, forge: record.kind }) } };
  })();
  try {
    // Issue #1474: a folder's machine is asked how the folder stands, by bounds of its own: one that is away is said in the preview, and refuses no answer.
    const bound = planTimeoutMs + (folder === null ? 0 : FOLDER_CHANGE_READ_MS + (folder.uncommitted === true ? FOLDER_LOOK_EXACT_MS : 0));
    return await within(work, bound, () => ({ refusal: `could not read the question (no answer within ${bound / 1000} seconds); nothing was queued`, unread: true }));
  } catch (err) {
    return { refusal: `could not read the question (${boundedText(err?.message ?? String(err))}); nothing was queued`, unread: true };
  } finally {
    try {
      redis?.disconnect?.();
    } catch {
      // already closed
    }
  }
}

/**
 * What an answer would start, without what each plan mints anew (its delivery id and the moment it was planned). `runFields` are the
 * settings of its next run as the preview said them: an answer to a question with no saved conversation carries none in its job, and
 * the run takes its automation's as they then stand, so a raised cap or another model has to be shown before it is confirmed.
 */
const answerFingerprint = (plan) => {
  const { replyReceivedAt: _at, trigger, ...job } = plan?.job ?? {};
  return canonicalJson({ queue: plan?.queue ?? null, forge: plan?.forge ?? null, job: { ...job, trigger: { ...trigger, deliveryId: null } }, runFields: plan?.runFields ?? null });
};

/**
 * An answer judged again at its Confirm (issue #1360): `again` is its planner over the same words, and the plan it gives now
 * must start what was previewed. Null where it stands (or no `again` was given), else the result that queued nothing: the
 * planner's own sentence, `{ unreachable }` where it could not read, or that what it starts changed.
 */
async function answerStillStands(plan, again) {
  if (typeof again !== "function") return null;
  const fresh = await again();
  if (fresh?.unread === true) return { unreachable: fresh.refusal };
  if (typeof fresh?.refusal === "string") return { invalid: fresh.refusal };
  if (!fresh?.plan || answerFingerprint(fresh.plan) !== answerFingerprint(plan)) return { invalid: "what this answer starts changed since the preview (its automation or its question); preview the answer again. Nothing was queued" };
  return null;
}

/** Issue #1474: write the answer to a folder's task's question on its record, as `answerResidentQuestion` writes a resident's. */
export async function answerFolderQuestion(plan, { url, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (plan?.folder !== true || !/^[a-f0-9]{64}$/.test(plan.id ?? "") || consoleAnswerBy({ by: plan.by }) === null) return { refusal: "not an answer to a folder's task" };
  const redis = boundedClient(redisFn, url);
  try {
    const unsure = { what: plan.report === undefined ? "The answer" : "The report", done: "taken", asked: "keeping it", next: "Look at its task again before you send it once more." };
    return await writeFolderAnswer(plan, { redis, now, write: (fn) => storeWrite(redis, timeoutMs, unsure, fn) });
  } finally {
    dropClient(redis);
  }
}

/**
 * Queue an answer `planQuestionAnswer` planned (issue #917): exactly one job, under its own console delivery id, with no
 * semantic window. `{ ok: true, jobIds: [id], queue }`, `{ refusal }` for a plan that is not one, `{ unreachable }`;
 * once the add was sent only Valkey's reply says nothing was queued (`enqueueParkedAnswer`'s rule, issue #987).
 *
 * Issue #1360: `again` plans the answer afresh, and what it says now decides (`answerStillStands`): a question that was
 * withdrawn, answered or replaced since the preview is refused in the words a new preview gives. Between that and the add a
 * second confirm could pass too, so the add itself takes one job per ask (`once`), and the second is told who holds it.
 */
export async function enqueueQuestionAnswer(plan, { url, again = null, queueFn = makeQueue, parseConnectionFn = parseConnection, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS, redisFn = makeRedisClient, now = () => Date.now() } = {}) {
  // Issue #1166: a resident's question is answered on its record, and nothing is queued.
  if (plan?.kind === "question-answer" && typeof plan.resident === "string") return answerResidentQuestion(plan, { url, redisFn, now });
  // Issue #1474: and so is a folder's task, whose own machine makes the run.
  if (plan?.kind === "question-answer" && plan.folder === true) return answerFolderQuestion(plan, { url, redisFn, now });
  if (plan?.kind !== "question-answer" || !/^[a-f0-9]{64}$/.test(plan.job?.questionAnswer?.id ?? "") || !isForgeKind(plan.forge) || plan.queue !== QUEUE) return { refusal: "not a question-answer plan" };
  const moved = await answerStillStands(plan, again);
  if (moved !== null) return moved;
  const connected = await connectedQueue({ url, options: { name: plan.queue }, queueFn, parseConnectionFn, connectTimeoutMs });
  if (!connected.queue) return { unreachable: connected.unreachable };
  const { queue } = connected;
  try {
    // Issue #1470, #1490: a report that went in line between this one's preview and its confirm is the one that counts.
    // Read the record again so a re-ask of the same thing between preview and confirm (`same`) still matches a report of it,
    // and a record that closed, was reported or moved to a different ask is refused here instead of leaving a Refused comment.
    if (plan.todo === true) {
      const live = await readTodoAtConfirm({ url, id: plan.id, generation: plan.generation, redisFn, now, timeoutMs: connectTimeoutMs });
      if (live.invalid) return { invalid: live.invalid };
      const question = live.record ?? previewQuestion(plan);
      const first = reportOf(await readPendingQuestionAnswer({ queues: [queue], question, timeoutMs: connectTimeoutMs }), plan.target);
      if (first.refusal) return { invalid: first.refusal };
    }
    const res = await enqueueLateForgeJob(queue, plan.forge, plan.job, { once: `question-answer:${plan.id}:${plan.generation}` });
    if (res.heldBy !== undefined) return { invalid: plan.todo === true ? reportOf({ jobId: res.heldBy }, plan.target).refusal : `this question is answered already: ${res.heldBy} is in line with the answer, and the first one counts. Nothing was queued. To send another one, withdraw that first` };
    return { ok: true, jobIds: [res.jobId], queue: plan.queue };
  } catch (err) {
    if (refusedByValkey(err)) return { unreachable: `${boundedText(err?.message ?? String(err))}; nothing was queued` };
    if (addNeverLeft(err)) {
      dropDeadQueue(queue);
      return { unreachable: ADD_NOT_SENT };
    }
    return enqueueUnconfirmed(`the answer to question ${String(plan.id).slice(0, 12)}`);
  } finally {
    void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
  }
}

// ---- a To do (issue #1470, REQ-QUESTION-LIFECYCLE "A To do") -----------------------------------------------------------------

/** What each refusal of a tick or a hold says to the person, by the store's own reason. */
const TODO_REFUSED = Object.freeze({
  "question-options": "this question is no To do; nothing was changed",
  "question-already-answered": "this To do was reported already; nothing was changed",
  "question-closed": "this To do is no longer open; nothing was changed",
  "question-stale": "pi asked for this again since the page was drawn; reload it and look at what it asks now. Nothing was changed",
  "question-step-invalid": "this To do has no such step; nothing was changed",
  "question-hold-past": "the day is not after today; nothing was changed",
  "question-hold-beyond": `a To do is held for at most ${TODO_HOLD_MAX_MS / 86_400_000} days; pick an earlier day. Nothing was changed`,
  "question-hold-invalid": `a hold is ordered or remind, with a day written YYYY-MM-DD and a note of one line, ${TODO_HOLD_NOTE_MAX} characters at most; nothing was changed`,
  "tick-invalid": "a step is named by its number; nothing was changed",
});

/** An open To do of the generation the person saw, off its record: `{ record }` or `{ refusal }`. */
async function openTodo({ redis, id, generation, now, timeoutMs }) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(generation) || generation < 1) return { refusal: "a To do is named by its record's id and the generation the page showed" };
  const got = await within(makeQuestionStore({ redis, now }).read(id), timeoutMs, () => ({ error: "timeout" }));
  if (!got.ok || got.newer) return { refusal: QUESTION_UNREAD };
  const record = got.record;
  if (!record) return { refusal: "this To do's record is gone (expired, or never written); nothing was changed" };
  if (!isTodo(record)) return { refusal: TODO_REFUSED["question-options"] };
  if (record.state === "answered" || record.state === "claimed") return { refusal: TODO_REFUSED["question-already-answered"] };
  if (record.state !== "open") return { refusal: `this To do is no longer open (${record.state}); nothing was changed` };
  if (!askStands(record, generation)) return { refusal: TODO_REFUSED["question-stale"] };
  return { record };
}

/** Issue #1743: why a tick from a page drawn before pi wrote the steps anew does nothing: other steps have those numbers now. */
const STEPS_ANEW = "pi wrote its steps anew since the page was drawn; reload it and tick the step there. Nothing was changed";

/** The same for a press that is planned elsewhere (`steps-draft-actions.mjs`, issue #1743), over a client of its own: `{ record }` or `{ refusal }`, never thrown. */
export async function readOpenTodo({ url, id, generation, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 2500 }) {
  const redis = boundedClient(redisFn, url);
  try {
    return await openTodo({ redis, id, generation, now, timeoutMs });
  } catch {
    return { refusal: QUESTION_UNREAD };
  } finally {
    dropClient(redis);
  }
}

/**
 * Read a To do's record again at confirm (issue #1490): `{ record }` where it still stands at `generation` (carrying any newer
 * `generation` and `same` pi published meanwhile), `{ invalid }` where it moved, closed or was reported already, or `{}` where
 * the store could not be read (the caller falls back to what the preview saw, never blocking a confirm on a transient read error).
 */
async function readTodoAtConfirm({ url, id, generation, redisFn, now, timeoutMs }) {
  const redis = boundedClient(redisFn, url);
  try {
    const got = await openTodo({ redis, id, generation, now, timeoutMs });
    if (got.record) return { record: got.record };
    return got.refusal === QUESTION_UNREAD ? {} : { invalid: got.refusal };
  } catch {
    return {};
  } finally {
    dropClient(redis);
  }
}

/**
 * Whether a report of To do `record`, as it asks now, waits in line already (issue #1470): `{ refusal }` that says who sent it, or `{ unread: true }`
 * where nobody could say, or `{}`. The worker takes a question's first report and refuses any other with a comment on its item that
 * everybody reads, so two people, two tabs or a card that stood open are stopped here, before one is queued. A queue that could not be
 * read whole stops nobody: the preview says it, and that rule of the worker still holds.
 */
async function reportInLine(record, { target = targetFor(record.kind, record), ...where }) {
  return reportOf(await questionAnswerInLine(record, where), target);
}
/**
 * The job that carries an answer to question `record`, as it asks now, asked of the queue at this moment and kept nowhere:
 * `readPendingQuestionAnswer`'s `{ jobId, by }`, `jobId` null where none waits, or neither where nobody could say.
 */
export async function questionAnswerInLine(record, { url, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = CONFIRM_READ_TIMEOUT_MS } = {}) {
  const connected = await connectedQueue({ url, options: { name: QUEUE }, queueFn, parseConnectionFn, connectTimeoutMs: timeoutMs });
  if (!connected.queue) return { unreachable: true };
  try {
    return await readPendingQuestionAnswer({ queues: [connected.queue], question: record, timeoutMs });
  } finally {
    void closeWithin(connected.queue, QUEUE_CLOSE_TIMEOUT_MS);
  }
}
/**
 * The question a To do's preview showed, for a confirm that cannot read its record again: the line can still be read, and a report
 * in it refused (issues #1490 and #1535). `same` with it: a report of an earlier ask of the same thing is one of this one too.
 */
const previewQuestion = (plan) => ({ kind: plan.forge, id: plan.id, generation: plan.generation, same: plan.same });
const reportOf = (found, target) => (found.jobId ? { refusal: `${found.by ?? "somebody"} reported this To do already: ${found.jobId} is in line with the report on ${target}. Nothing was changed. To send another one, withdraw that first` } : found.jobId === null ? {} : { unread: true });

/** What pi asked to have back that a report of its To do done leaves out, by what pi calls each. */
const leftOutOf = (record, report) => (report.outcome === "done" ? Object.entries(questionTodoOf(record).report).filter(([part]) => report[part] === undefined).map(([part, name]) => (name === true ? `a ${part}` : name)) : []);

/** A report as the person who wrote it reads it back: that it has a photo, where pi's own copy says at which path (issue #1475). */
export const reportShown = ({ photo, ...report }) => `${todoReportText(report)}${photo === undefined ? "" : "\nPhoto: the one you added"}`;

/** Why the store kept no photo, by its reason. What is not here is said in the words any answer is refused with. */
const PHOTO_KEEP_REFUSALS = Object.freeze({
  "question-photo-unasked": "This To do asks for no photo, so none was kept.",
  "question-photos-full": "The photos of all To dos together take the most that is kept. Report this one without a photo, or try again after others are gone.",
  "question-already-answered": "This To do is reported already, so the photo was not kept. Reload the page.",
  "question-stale": "It was asked again since this page was drawn, so the photo was not kept. Reload the page.",
});

/**
 * Issue #1475: keep the photo a person adds to an open To do that asks for one, checked and stripped first (`readTodoPhoto`), so a refused
 * file never reaches the store. `{ photo: { digest, type, width, height, size } }`, `{ refusal }`, or `{ unreachable }` where Valkey did not answer.
 */
export async function keepTodoPhoto({ url, id, generation, bytes, by, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 5000 }) {
  const who = consoleAnswerBy({ by });
  if (!/^[a-f0-9]{64}$/.test(id ?? "") || !Number.isSafeInteger(generation) || who === null) return { refusal: "That is not a To do of this console." };
  const read = readTodoPhoto(bytes);
  if (read.refused) return { refusal: TODO_PHOTO_REFUSALS[read.refused] ?? "The photo could not be read." };
  const redis = boundedClient(redisFn, url);
  try {
    const got = await within(makeQuestionStore({ redis, now }).addPhoto({ id, generation, photo: read.photo, by: who }), timeoutMs, () => ({ error: "timeout" }));
    if (got.error) return { unreachable: "Valkey did not answer, so whether the photo was kept is not known. Add it again." };
    if (!got.ok) return { refusal: PHOTO_KEEP_REFUSALS[got.refused] ?? "This To do does not take a photo any more. Reload the page." };
    const { digest, type, width, height } = read.photo;
    return { photo: { digest, type, width, height, size: read.photo.bytes.length } };
  } finally {
    dropClient(redis);
  }
}

/** The photo kept for a To do, `{ photo }` (null for none), or `{ unreachable }`. For an operator alone. */
export async function todoPhotoOf({ url, id, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 5000 }) {
  if (!/^[a-f0-9]{64}$/.test(id ?? "")) return { photo: null };
  const redis = boundedClient(redisFn, url);
  try {
    const got = await within(makeQuestionStore({ redis, now }).photo(id), timeoutMs, () => ({ error: "timeout" }));
    return got.ok ? { photo: got.photo } : { unreachable: "the photo could not be read; try again" };
  } finally {
    dropClient(redis);
  }
}

/** Issue #1475: why a report cannot name its photo, or null: the To do did not ask for one, or it is not the one kept for it. */
async function photoRefusal(redis, record, report, { now, timeoutMs }) {
  if (report.photo === undefined) return null;
  if (questionTodoOf(record)?.report?.photo === undefined) return "this To do asks for no photo; nothing was queued";
  const got = await within(makeQuestionStore({ redis, now }).photo(record.id), timeoutMs, () => ({ error: "timeout" }));
  if (!got.ok) return QUESTION_UNREAD;
  return got.photo?.digest === report.photo ? null : "the photo is not kept any more, since one that is not reported goes after an hour, or somebody added another; add it again. Nothing was queued";
}

/** Why a day past a saved conversation's end is refused: which day that is, and the settings that say so. */
const sessionEndRefusal = (record) => `pi goes on in the conversation it saved, which can be resumed until ${todoDayOf(record.sessionUntil)} (PI_SESSIONS_TTL_DAYS and PI_SESSION_MAX_AGE_DAYS), so pick a day up to then. Nothing was changed`;

/**
 * Plan a person's report of a To do (issue #1470): `{ plan }` or `{ refusal }`. `outcome` is `done`, with the `reference`, the
 * `date` and the `note` that go back to pi, or `cannot`, with a `note` that says why. In either mode the planned job is the
 * answer job of `planQuestionAnswer`'s kind, which the worker binds to the record before it spends anything; the run it then
 * starts is the asking trigger's as the file has it now (`nextRunOf`), so the reserve is that run's, and a trigger that no longer
 * asks refuses the report here, before anybody reads that it was taken. The job's comment body is for an operator's page to read back
 * and for nothing else: the worker builds pi's copy from the record, and posts who reported it alone.
 *
 * Issue #1745: `outcome` is also one of the four that send pi another way (`TODO_WAYS`), with an optional `note`. `hosts` are the sites that were
 * opened for `lookup`, which `todo-site` hands on and no form names. `settles` is what the report settles of the To do, for a person's rule.
 *
 * `plan.leftOut` names what pi asked to have back and the report does not hold, by what pi calls it where it named it, for the
 * preview to say: the person may not have it, so it is never refused for that.
 */
export async function planTodoReport({ url, id, generation, outcome, reference, date, note, photo, hosts, folder = null, by, forPerson = null, overlay = {}, env = {}, modelEndpoints = null, builtinModel = () => null, notional = null, pools = null, triggersPath = null, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, random = randomBytes, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  const who = consoleAnswerBy({ by });
  if (who === null || who === PANEL_ANSWER_BY) return { refusal: "the report needs a console token's name (lowercase letters, digits, . _ -) other than the panel's" };
  const sentFor = sentForOf(who, forPerson);
  if (sentFor === null) return { refusal: SENT_FOR_NOBODY };
  const unseen = todoUnseen({ reference, note });
  if (unseen !== null) return { refusal: `the ${unseen.field} holds ${unseen.why}. Nothing was queued` };
  const given = (text) => typeof text === "string" && text.trim() !== "";
  const report = normalizeTodoReport({ outcome, ...(given(reference) ? { reference } : {}), ...(given(date) ? { date: date.trim() } : {}), ...(given(note) ? { note } : {}), ...(given(photo) ? { photo } : {}), ...(hosts !== undefined ? { hosts } : {}) });
  if (report === null && outcome === "another") return { refusal: `say how pi is to do it, in at most ${TODO_NOTE_MAX} characters. Nothing was queued` };
  if (report === null && todoWay(outcome)) return { refusal: `your words to pi take at most ${TODO_NOTE_MAX} characters, and no reference, date or photo with them. Nothing was queued` };
  if (report === null) return { refusal: outcome === "cannot" ? `say why it cannot be done, in at most ${TODO_NOTE_MAX} characters: pi plans again from your words, and takes no reference or date with them. Nothing was queued` : `a report is done or cannot, with a reference of one line (${TODO_REFERENCE_MAX} characters at most), a date written YYYY-MM-DD and a note (${TODO_NOTE_MAX} at most); nothing was queued` };
  const redis = boundedClient(redisFn, url);
  try {
    const got = await openTodo({ redis, id, generation, now, timeoutMs });
    if (got.refusal) return { refusal: got.refusal };
    const { record } = got;
    const photoNo = await photoRefusal(redis, record, report, { now, timeoutMs });
    if (photoNo !== null) return { refusal: photoNo };
    // Issue #1462: a resident's To do is settled on its record alone: the report reaches its /inbox, and no job is queued.
    if (record.mode === "page") return planResidentReport(record, { who, report, random });
    // Issue #1474: a folder's task: its record alone too, and its machine makes the run.
    if (record.kind === "local") {
      const leftOut = leftOutOf(record, report);
      // Awaited here: it reads on this connection, which the end of this block closes.
      return await folderPlan(record, { redis, who, folder, now, timeoutMs, random, inputs: { overlay, env, modelEndpoints, builtinModel, notional, pools }, answer: { report }, body: reportShown(report), more: { todo: true, leftOut, ...stepsOfReport(record), ...(todoRecordHeld(record, now()) === null ? {} : { heldUntil: record.hold.until }) } });
    }
    const inLine = await reportInLine(record, { url, queueFn, parseConnectionFn, timeoutMs });
    if (inLine.refusal) return { refusal: inLine.refusal };
    const next = nextRunOf(record, triggersPath);
    if (next.refusal) return { refusal: next.refusal };
    const first = await answerFirstOf(redis, record, next.job, { now, timeoutMs, report: true });
    if (first !== null) return { refusal: first.refusal };
    const deliveryId = consoleDeliveryId(random);
    const job = {
      repo: record.repo,
      ...(record.projectId !== undefined ? { projectId: record.projectId } : {}),
      ...(record.azure !== undefined ? { azure: record.azure } : {}),
      target: { type: record.target.type, number: record.target.number, title: "", body: "" },
      flow: record.flow,
      questionAnswer: { id: record.id, generation: record.generation },
      todoReport: report,
      console: { by: who, ...sentFor },
      trigger: { event: "issue_comment", action: "created", deliveryId, sender: { id: null }, comment: { body: reportShown(report) } },
    };
    const leftOut = leftOutOf(record, report);
    // Issue #1573: what a report does for the merge, in pi-dispatch's own words, where a review asked.
    const reviewSays = questionAskerOf(record)?.review === true ? questionTodoOf(record).effects?.[report.outcome] : undefined;
    return { ask: record.text, settles: todoSettles(record), plan: { kind: "question-answer", todo: true, id: record.id, generation: record.generation, ...(record.same ? { same: record.same } : {}), said: answerSaid({ what: "question", data: job }, record), forge: record.kind, deliveryId, queue: QUEUE, cue: record.cue, options: record.options, report, leftOut, ...stepsOfReport(record), ...(reviewSays !== undefined ? { reviewSays } : {}), ...(inLine.unread ? { lineUnread: true } : {}), ...(todoRecordHeld(record, now()) === null ? {} : { heldUntil: record.hold.until }), target: targetFor(record.kind, record), askedRunId: record.askedRunId, job, ...(next.job ? { runFields: runFieldsSummary(next.job) } : {}), reserve: await continuedReserve(redis, goesOnFrom(record), next.job ?? job, { overlay, env, modelEndpoints, builtinModel, notional, pools, timeoutMs, forge: record.kind }) } };
  } catch (err) {
    return { refusal: `could not read the To do (${boundedText(err?.message ?? String(err))}); nothing was queued` };
  } finally {
    dropClient(redis);
  }
}

/**
 * Issue #1462: a person's report of a resident's To do, `{ ask, plan }`: the answer plan `answerResidentQuestion` writes, with the
 * report as the store keeps it (`answer.report`, its note as the answer's text), what the resident asked to have back that it
 * leaves out, and how many steps are ticked. Free: nothing is queued and nothing spends. Its words in the preview alone.
 */
function planResidentReport(record, { who, report, random }) {
  const asks = questionTodoOf(record)?.report ?? {};
  const leftOut = report.outcome === "done" ? Object.entries(asks).filter(([part]) => report[part] === undefined).map(([part, name]) => (name === true ? `a ${part}` : name)) : [];
  const { note = "", ...closed } = report;
  return { ask: record.text, item: record.item, settles: todoSettles(record), plan: { kind: "question-answer", todo: true, resident: record.resident, id: record.id, generation: record.generation, decisionId: consoleDeliveryId(random), cue: record.cue, options: record.options, report, closed, text: note, leftOut, ...stepsOfReport(record), by: who, target: null, free: true } };
}

/**
 * How far a To do is, for the preview of its report: `steps` and `ticked`, how many, and `open` (issue #1872) the ones nobody ticked, `[{ n, words }]`, which the
 * preview names and asks about. One of one step has none: it has no box to tick, so its report is what says that it is done.
 */
function stepsOfReport(record) {
  const steps = Array.isArray(record.todo?.steps) ? record.todo.steps : [];
  const ticks = new Set((record.ticks ?? []).map((tick) => tick.step));
  return { steps: steps.length, ticked: ticks.size, open: steps.length < 2 ? [] : steps.flatMap((step, i) => (ticks.has(i + 1) ? [] : [{ n: i + 1, words: oneLine(requestStepDo(step)) }])) };
}

/** Where a To do stands, for a rule that a person keeps with their answer to it (issue #1745, `project-keep.mjs`), or null for one on no item. */
function todoSettles(record) {
  const item = record.mode === "page" ? (typeof record.item === "string" ? record.item : null) : localItemOfRecord(record) ?? workItemOf(record.kind, record.repo, record.target);
  return item === null ? null : { item, ...(record.askedRunId !== undefined ? { run: record.askedRunId } : {}) };
}

/** Close a bounded client whose reads are over; one that is gone already stays gone. */
export function dropClient(redis) {
  try {
    redis?.disconnect?.();
  } catch {
    // already closed
  }
}

/**
 * Plan a change of an open To do that leaves it open (issue #1470), each a person's own and free: `change` is `tick` (`steps`,
 * their numbers, and `done`, false to take a tick back; `over` true, with one step, says that it is over already there, issue #1743), `hold`
 * (`holdKind` `ordered` or `remind`, `day` written YYYY-MM-DD or, for a reminder, `until`, an instant, `note`, left out to keep the one a hold of that kind has) or `release`, which takes a hold off. No day is taken while a report of it waits in line. `{ plan }` or `{ refusal }`, judged by the store's own rules, so that the
 * preview refuses what the confirm would.
 */
export async function planTodoChange({ url, id, generation, change, steps = null, done = true, over = false, holdKind = null, day = null, until: instant = null, note, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (!["tick", "hold", "release"].includes(change)) return { refusal: "a To do is ticked, held or released here" };
  const redis = boundedClient(redisFn, url);
  try {
    const got = await openTodo({ redis, id, generation, now, timeoutMs });
    if (got.refusal) return { refusal: got.refusal };
    const { record } = got;
    // Issue #1462: a resident's To do names its automation in place of an item, and no report of it waits in any queue.
    const resident = record.mode === "page" ? record.resident : null;
    const base = { kind: `todo-${change}`, change, id, generation, forge: record.kind, target: resident === null ? targetFor(record.kind, record) : null, ...(resident !== null ? { resident } : {}), askedRunId: record.askedRunId };
    if (change === "tick") {
      // Issue #1743: pi wrote its steps anew since the page was drawn, so its numbers are other steps'.
      if (!stepsStand(record, generation)) return { refusal: askStands(record, generation) ? STEPS_ANEW : TODO_REFUSED["question-stale"] };
      const listed = Array.isArray(steps) ? [...new Set(steps)] : [];
      if (listed.length === 0 || listed.some((s) => !Number.isSafeInteger(s) || s < 1) || typeof done !== "boolean" || typeof over !== "boolean" || (over && (!done || listed.length !== 1))) return { refusal: TODO_REFUSED["tick-invalid"] };
      const all = record.todo?.steps ?? [];
      if (listed.some((s) => s > all.length)) return { refusal: TODO_REFUSED["question-step-invalid"] };
      // Only the steps it changes: one somebody else ticked before is theirs, in what the preview says and in its undo.
      const had = new Set((record.ticks ?? []).map((t) => t.step));
      const changes = listed.filter((s) => had.has(s) !== done);
      // Somebody else pressed it meanwhile: it is as it was asked, so nothing is refused, and who asked gets the steps as they now stand.
      if (changes.length === 0) return { unchanged: `${listed.length === 1 ? "That step is" : "Those steps are"} ${done ? "ticked already" : "not ticked"}; nothing was changed`, todo: questionTodoOf(record), id, generation, ...(resident !== null ? { resident } : {}) };
      // Issue #1743: a step that was over already ends the ones after it, so what takes it back says so, and its undo is that press again.
      const ended = done ? null : changes.find((s) => (record.ticks ?? []).some((t) => t.step === s && t.skip === s)) ?? null;
      return { plan: { ...base, steps: changes, done, ...(over ? { over: true } : {}), ...(ended === null ? {} : { ended }), words: changes.map((s) => oneLine(requestStepDo(all[s - 1]))), of: all.length } };
    }
    if (change === "release") return record.hold === undefined ? { refusal: "this To do is not held; nothing was changed" } : { plan: { ...base, until: record.hold.until } };
    const unseen = todoUnseen({ note });
    if (unseen !== null) return { refusal: `the note holds ${unseen.why}. Nothing was changed` };
    // Issue #1743: a reminder may be a time of a day too, since a step that needs a computer waits for this evening and not for a day.
    const until = instant !== null && holdKind === "remind" && day === null ? instant : todoDayMs(day);
    const inLine = resident !== null || record.kind === "local" ? {} : await reportInLine(record, { url, queueFn, parseConnectionFn, timeoutMs });
    if (inLine.refusal) return { refusal: inLine.refusal };
    const why = todoHoldProblem({ kind: TODO_HOLD_KINDS.includes(holdKind) ? holdKind : null, until, note, now: now(), sessionUntil: record.sessionUntil ?? null });
    if (why === "question-hold-past" && instant !== null) return { refusal: "that time has passed; pick a later one. Nothing was changed" };
    if (why !== null) return { refusal: why === "question-hold-session" ? sessionEndRefusal(record) : TODO_REFUSED[why] };
    // Another day for a hold of this kind that stands keeps who said it first, and its note where no other is given.
    const had = todoHoldStands(record) && record.hold.kind === holdKind ? record.hold : null;
    const kept = note === undefined ? had?.note ?? "" : todoHoldNote(note);
    const needed = todoDayMs(record.todo?.neededBy?.date);
    return { plan: { ...base, ...(record.same ? { same: record.same } : {}), holdKind, until, note: kept, ...(had === null ? {} : { first: { by: had.by, at: had.at } }), ...(needed !== null && until > needed ? { pastNeeded: record.todo.neededBy.date } : {}) } };
  } catch (err) {
    return { refusal: `could not read the To do (${boundedText(err?.message ?? String(err))}); nothing was changed` };
  } finally {
    dropClient(redis);
  }
}

/**
 * Write the change a `planTodoChange` plan holds, `by` the session's token name: `{ ok: true }`, with the steps a tick `changed` and the
 * To do as an operator now reads it (`todo`), so that a page can draw its steps without being read again; `{ invalid }` where the To do
 * moved since the preview (reported, asked again, closed, or its day came too near), and `storeWrite`'s two for no answer.
 */
export async function changeTodo(plan, { url, by, forPerson = null, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  const who = consoleAnswerBy({ by });
  if (who === null || !["tick", "hold", "release"].includes(plan?.change) || plan.kind !== `todo-${plan.change}`) return { refusal: "not a change of a To do" };
  const redis = boundedClient(redisFn, url);
  try {
    if (plan.change === "hold") {
      // Issue #1490: read the To do again and refuse a hold where a report of what pi asks now went in line since the preview.
      const got = await openTodo({ redis, id: plan.id, generation: plan.generation, now, timeoutMs });
      if (got.refusal && got.refusal !== QUESTION_UNREAD) return { invalid: got.refusal };
      // Issue #1535: where the record cannot be read, against the question the preview showed. A resident's has no line.
      if (got.record ? got.record.mode !== "page" && got.record.kind !== "local" : plan.resident === undefined && plan.forge !== "local") {
        const inLine = await reportInLine(got.record ?? previewQuestion(plan), { url, queueFn, parseConnectionFn, timeoutMs, target: plan.target });
        if (inLine.refusal) return { invalid: inLine.refusal };
      }
    }
    const at = { id: plan.id, generation: plan.generation, by: who };
    const out = await storeWrite(redis, timeoutMs, { what: "The To do", done: "changed", asked: "the change", next: "Look at it again before you change it once more." }, (client) => {
      const store = makeQuestionStore({ redis: client, now });
      return plan.change === "tick" ? store.tick({ ...at, forPerson, steps: plan.steps, done: plan.done, ...(plan.over === true ? { over: true } : {}) }) : plan.change === "hold" ? store.hold({ ...at, kind: plan.holdKind, until: plan.until, note: plan.note }) : store.release(at);
    });
    if (out.ok) return { ok: true, ...(plan.change === "tick" ? { changed: out.changed ?? [], todo: questionTodoOf(out.record) } : {}) };
    if (out.silent) return out.silent;
    return { invalid: TODO_REFUSED[out.refused] ?? (out.refused === "question-hold-session" ? "the day is past the end of pi's saved conversation; nothing was changed" : "the To do changed since the preview; reload it") };
  } finally {
    dropClient(redis);
  }
}

/**
 * Issue #1166: write the answer a `planResidentAnswer` plan holds to its record (`answer`, operator only, the console
 * token's name kept for an operator's read, its sha256 as the actor's id), queuing nothing. `{ ok: true, jobIds: [] }`,
 * `{ invalid }` when the record moved since the preview, and `storeWrite`'s two when the store did not answer.
 */
export async function answerResidentQuestion(plan, { url, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (plan?.kind !== "question-answer" || typeof plan.resident !== "string" || !/^[a-f0-9]{64}$/.test(plan.id ?? "") || typeof plan.by !== "string" || plan.by === "") return { refusal: "not a question-answer plan" };
  const redis = boundedClient(redisFn, url);
  try {
    // Issue #1462: a To do's report, its note the answer's text as a job's report keeps it.
    const report = plan.todo === true ? { ...plan.report } : null;
    const out = await storeWrite(redis, timeoutMs, { what: "The answer", done: "taken", asked: "keeping it", next: "Look at the question again before you answer it once more." }, (client) => makeQuestionStore({ redis: client, now }).answer({ id: plan.id, generation: plan.generation, decisionId: plan.decisionId, actor: { kind: "operator", id: createHash("sha256").update(plan.by).digest("hex") }, by: plan.by, decision: plan.decision ?? null, choice: plan.choice?.key ?? null, ...(report !== null ? { report } : { text: plan.text ?? "" }) }));
    if (out.ok) return { ok: true, jobIds: [] };
    if (out.silent) return out.silent;
    if (out.refused === "question-already-answered") return { invalid: "this question was answered already (on another console, or by an earlier confirm); nothing more was sent" };
    // Issue #1653: it lapsed, or somebody added another, between the preview and this.
    if (out.refused === "question-photo-missing") return { invalid: "the photo is not kept any more: one that is not reported goes after an hour, or somebody added another. Add it again. Nothing was sent" };
    return { invalid: "the question changed since the preview (asked again, or closed); reload it" };
  } finally {
    try {
      redis.disconnect?.();
    } catch {
      // already closed
    }
  }
}

/**
 * Whether the new run of a claimed question never went on (issue #1357): its job is on no queue although a job that ended
 * would still be kept there, and no record of it is kept; null where either could not be read. A cancel whose removal landed
 * and whose rest Valkey did not answer leaves that, and only a person can end it.
 */
export async function questionRunLost(record, { redis, logsDir, fs = nodeFs, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  const claimedAt = record?.state === "claimed" ? record.answer?.claimedAt : null;
  if (!Number.isSafeInteger(claimedAt) || now() - claimedAt >= FORGE_JOB_RETENTION_MS) return false;
  const job = await within(makeQuestionStore({ redis, now }).taken(record), timeoutMs, () => ({ error: "timeout" }));
  if (!job.ok) return null;
  if (!job.gone) return false;
  const run = await readRunById(redis, { logsDir, jobId: record.answer.continuation, fs, timeoutMs });
  return run.missing === true ? true : run.record || run.invalid ? false : null;
}

/**
 * Why a question cannot be withdrawn, or null where it can: `planQuestionWithdraw`'s judgement, which the run page asks too
 * before it draws Withdraw (issue #1360). `record` is its record or the page's copy of it, `generation` the ask the page
 * showed, `lost` whether a claimed one's run never went on (`questionRunLost`), or null where that was not read.
 *
 * Open, or answered and not yet claimed (issue #917): withdrawing an answered question stops its continuation, as a cancel of
 * that run does (issue #1436). A claimed one ran, and stays, unless its run's job is gone and left no record (issue #1357: a
 * cancel removed it and Valkey did not answer the rest): its flow never went on with the answer.
 */
export function questionWithdrawRefusalOf(record, generation, lost = false) {
  if (record.mode === "page") return "a resident's question goes when the resident takes it off its page, or when its entry stops asking or goes; pausing the resident leaves it open, so answer it instead. Nothing was changed";
  if (lost === null) return QUESTION_UNREAD;
  if (record.state === "claimed" && !lost) return "this question's answer already started its new run; nothing was changed";
  if (record.state !== "open" && record.state !== "answered" && !lost) return `this question is no longer open (${record.state}); nothing was changed`;
  if (!askStands(record, generation)) return "this question was asked again since the page was drawn; reload it before withdrawing";
  return null;
}

/**
 * Plan an operator's withdraw of a question (issue #917, the `question-withdraw` action, person-only and audited): the
 * record must be open and of the `generation` the page showed. `{ plan: { kind, id, generation, forge, target, askedRunId, cue } }` or
 * `{ refusal }`, the plan with `lost` (its run's id) for a claimed one whose run never went on (`questionRunLost`). A
 * resident's question (issue #1166) is refused: it goes when it leaves its page.
 */
export async function planQuestionWithdraw({ url, id, generation, logsDir, fs = nodeFs, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(generation) || generation < 1) return { refusal: "a question is named by its record's id and the generation the page showed" };
  const redis = boundedClient(redisFn, url);
  try {
    const got = await within(makeQuestionStore({ redis, now }).read(id), timeoutMs, () => ({ error: "timeout" }));
    if (!got.ok || got.newer) return { refusal: QUESTION_UNREAD };
    if (!got.record) return { refusal: "this question's record is gone; there is nothing to withdraw" };
    const lost = got.record.state === "claimed" && got.record.generation === generation ? await questionRunLost(got.record, { redis, logsDir, fs, now, timeoutMs }) : false;
    const no = questionWithdrawRefusalOf(got.record, generation, lost);
    if (no !== null) return { refusal: no };
    return { plan: { kind: "question-withdraw", id, generation, forge: got.record.kind, target: targetFor(got.record.kind, got.record), askedRunId: got.record.askedRunId, cue: got.record.cue, ...(got.record.state === "answered" ? { answered: true } : {}), ...(got.record.state === "open" ? { open: true } : {}), ...(lost ? { lost: got.record.answer.continuation } : {}) } };
  } finally {
    try {
      redis.disconnect?.();
    } catch {
      // already closed
    }
  }
}

/**
 * Withdraw the question a `planQuestionWithdraw` plan names (writer 4 of REQ-QUESTION-LIFECYCLE): `by` is the session's
 * token name, kept on the record as its sha256 only. `{ ok: true }`, `{ invalid }` when the record moved since the
 * preview, and `storeWrite`'s two when the store did not answer.
 */
export async function withdrawQuestion(plan, { url, by, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (plan?.kind !== "question-withdraw" || typeof by !== "string" || by === "") return { refusal: "not a question-withdraw plan" };
  const redis = boundedClient(redisFn, url);
  try {
    const out = await storeWrite(redis, timeoutMs, { what: "The question", done: "withdrawn", asked: "the withdrawal", next: "Look at it again before you withdraw it once more." }, (client) => makeQuestionStore({ redis: client, now }).withdraw({ id: plan.id, cause: "operator", by: createHash("sha256").update(by).digest("hex"), generation: plan.generation, ...(typeof plan.lost === "string" ? { lost: plan.lost } : {}), ...(plan.open === true ? { open: true } : {}) }));
    if (out.ok) return { ok: true };
    if (out.silent) return out.silent;
    return { invalid: "the question changed since the preview (answered, asked again or closed); reload it", refused: out.refused };
  } finally {
    try {
      redis.disconnect?.();
    } catch {
      // already closed
    }
  }
}

/** The live file's approval check, the worker's own (`makeCheckApprovalPolicy`, `approvalPolicyOf`), over this console's file. */
const approvalPolicyHere = (triggersPath, fs) => approvalPolicyOf(makeCheckApprovalPolicy({ triggersPath, parseTriggers, fs }));

/** What each refusal of an end says to the person who pressed it (issue #1357). */
const APPROVAL_END_REFUSED = Object.freeze({
  "approval-policy-current": "this request still follows its trigger, so it is approved or declined, never ended; nothing was changed",
  "approval-request-missing": "this request's record is gone, so there is nothing to end; nothing was changed",
  "approval-already-ended": "this request has already ended; nothing was changed",
  "approval-state-conflict": "a decision on this request is being carried out; nothing was changed",
});
const APPROVAL_END_UNJUDGED = "whether this request still follows its trigger could not be judged here (its automation could not be read, does not load or was written by a newer release); nothing was changed";
const endRefusal = (out) => (out.error ? "the approval request could not be read; nothing was changed, try again" : out.newer ? APPROVAL_END_UNJUDGED : APPROVAL_END_REFUSED[out.refused] ?? APPROVAL_END_UNJUDGED);

/**
 * Issue #1309: in place of an answer, for a request whose run has left the run history: an answer goes on from that run's record, so
 * none can be sent from a console, while the request still holds its item.
 */
export const RUN_GONE_ANSWER = "the run that asked has left the run history, so no answer can be sent from here; a reply on its item still reaches it; nothing was queued";
/** The same once pi's saved conversation is gone too: no reply goes on with it either (`session-store.mjs` drops one that old). */
export const RUN_LOST_ANSWER = "the run that asked has left the run history and its saved conversation is gone, so nothing can answer it any more; nothing was queued";
/**
 * How long after it was asked a request's run may still be on its way into the run history: its record is written as the run ends,
 * and a mirror or a file a moment later. Younger than this, a record nobody finds is one not there yet.
 */
export const RUN_GONE_AFTER_MS = 10 * 60_000;

/**
 * What became of the run that asked a request no listed run answers for, read by its own id and never from a list (issue #1309):
 * `{}` where its record is there, so the request is answered as any other; `{ gone: true, reply }` where this host's records and the
 * fleet's mirror were both read and neither holds it, `reply` whether one on the item still reaches pi; or `{ unread: true }` for one
 * nobody could read, or asked a moment ago. `keptMs` is how long a saved conversation is kept, from the run that asked.
 */
export async function askingRunOf(redis, { jobId, askedAt, logsDir, fs = nodeFs, now = Date.now(), keptMs = Infinity, timeoutMs = 2500 }) {
  const read = await readRunById(redis, { logsDir, jobId, fs, timeoutMs });
  if (read.record) return {};
  if (read.missing !== true || !Number.isSafeInteger(askedAt) || now - askedAt < RUN_GONE_AFTER_MS) return { unread: true };
  return { gone: true, reply: now - askedAt < keptMs };
}

/**
 * Whether the approval request `requestId` can be decided (issue #1357), by the worker's own rule over its own record and
 * this console's triggers file: `{ state }` (`pending`, `decided`, `claimed`, `finished`, or null for one that is gone) with
 * `moved: true` where its trigger's policy changed since it asked, or `lost: true` where the job that took its decision is
 * gone, so that a person ends it, or `{ unreachable: true }`.
 */
export async function approvalStandingOf(requestId, { redis, triggersPath, fs = nodeFs, now = () => Date.now() } = {}) {
  const store = makeApprovalStore({ redis, now });
  const read = await store.read(requestId);
  if (!read.ok) return { unreachable: true };
  if (!read.request) return { state: null };
  const judged = typeof triggersPath === "string" && triggersPath !== "" ? await judgeApprovalEnd(read.request, { policy: approvalPolicyHere(triggersPath, fs), taken: store.taken }) : {};
  return { state: read.request.state, ...(judged.ok !== true ? {} : judged.lost === undefined ? { moved: true } : { lost: true }) };
}

/**
 * Whether the run that asked `request` has left the run history: this host's records and the fleet's mirror were both read and
 * neither holds one (`askingRunOf`). False for one that could not be read or was asked a moment ago, so a request is never ended
 * on a guess.
 */
async function runLeft(redis, request, { logsDir, fs, now, timeoutMs }) {
  if (!request || typeof logsDir !== "string") return false;
  return (await askingRunOf(redis, { jobId: request.runId, askedAt: request.createdAt, logsDir, fs, now: now(), timeoutMs })).gone === true;
}

/**
 * Plan a person's end of an approval request nothing can decide any more (issue #1357, the `approval-end` action,
 * person-only and audited): `{ plan: { kind, requestId, jobId, forge, target, action, lost? } }` or `{ refusal }`. Refused while
 * the request follows its trigger (it is approved or declined), once it ended or a job carries its decision out, and where the
 * triggers file cannot be judged; `lost` where the job that took its decision is gone. Reads alone.
 */
export async function planApprovalEnd({ url, requestId, triggersPath, logsDir = null, fs = nodeFs, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (typeof requestId !== "string" || !/^[a-f0-9]{64}$/.test(requestId)) return { refusal: "an approval request is named by its record's id; nothing was changed" };
  if (typeof triggersPath !== "string" || triggersPath === "") return { refusal: APPROVAL_END_UNJUDGED };
  const redis = boundedClient(redisFn, url);
  try {
    const store = makeApprovalStore({ redis, now });
    const read = await within(store.read(requestId), timeoutMs, () => ({ error: "timeout" }));
    if (!read.ok) return { refusal: endRefusal({ error: true }) };
    const runGone = await runLeft(redis, read.request, { logsDir, fs, now, timeoutMs });
    const judged = await judgeApprovalEnd(read.request, { policy: approvalPolicyHere(triggersPath, fs), runGone, taken: (request) => within(store.taken(request), timeoutMs, () => ({ error: "timeout" })) });
    if (!judged.ok) return { refusal: endRefusal(judged) };
    const r = read.request;
    return { plan: { kind: "approval-end", requestId, jobId: r.runId, forge: r.kind, target: targetFor(r.kind, r), action: r.action, ...(judged.lost === undefined ? {} : { lost: true }), ...(judged.runGone === true ? { runGone: true, askedAt: r.createdAt } : {}) } };
  } finally {
    try {
      redis.disconnect?.();
    } catch {
      // already closed
    }
  }
}

/**
 * End the request a `planApprovalEnd` plan names, judged again on the live file (`endChangedApproval`): `by` is the session's
 * token name, kept on the record as its sha256 only. `{ ok: true }`, `{ invalid }` where it ended, was decided or follows its
 * trigger again since the preview, and `storeWrite`'s two when the store did not answer. The record of its wait is written beside it,
 * so only the request's own write says whether it may have ended.
 */
export async function endApproval(plan, { url, by, triggersPath, logsDir = null, fs = nodeFs, redisFn = makeRedisClient, touchStore = null, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (plan?.kind !== "approval-end" || typeof by !== "string" || by === "") return { refusal: "not an approval-end plan" };
  const redis = boundedClient(redisFn, url);
  try {
    const person = createHash("sha256").update(by).digest("hex");
    // Read again for a plan that rests on it: a record that is back answers as any other.
    const runGone = plan.runGone === true && await runLeft(redis, { runId: plan.jobId, createdAt: plan.askedAt }, { logsDir, fs, now, timeoutMs });
    const out = await storeWrite(redis, timeoutMs * 2, { what: "The request", done: "ended", asked: "the end", next: "Look at it again before you end it once more." }, (client) => endChangedApproval({ requestId: plan.requestId, person, runGone }, { store: makeApprovalStore({ redis: client, now }), policy: approvalPolicyHere(triggersPath, fs), touchStore: touchStore ?? makeTouchStore({ redis, now }), now }));
    if (out.ok) return { ok: true, ...(out.touchWarning ? { touchWarning: out.touchWarning } : {}) };
    if (out.silent) return out.silent;
    return { invalid: endRefusal(out) };
  } finally {
    try {
      redis.disconnect?.();
    } catch {
      // already closed
    }
  }
}

// ---- taking a request over from its council (issue #1240, REQ-PROJECT-COUNCIL) -------------------------------------------------

/** What each state of a council says to the person who pressed Decide now, where there is nothing to take over any more. */
const COUNCIL_TAKE_REFUSED = Object.freeze({
  finished: "this council finished first, so there is nothing to stop: its votes and its count are on its page. Nothing was changed",
  decided: "a person was first: this request was taken over or decided already. Nothing was changed",
  missing: "no council has this id any more. Nothing was changed",
  newer: "a newer release wrote this council's record, so this console cannot take its request over. Nothing was changed",
  mode: "a newer release runs this council in a mode this console does not know, so it cannot take its request over: answer the request itself. Nothing was changed",
  unread: "the council could not be read. Nothing was changed; try again",
});
const COUNCIL_TAKE_UNKNOWN = "Valkey did not confirm it, so the request may or may not have been taken over: reload its council's page";

/**
 * Plan a person's Decide now (the `council-take-over` action, person-only and audited): `{ plan }` with the council's project, its
 * request, whether it votes, whether its worker is gone (`overdue`) and what it holds, or `{ refusal }`. Reads the record alone.
 */
export async function planCouncilTakeOver({ url, council, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (typeof council !== "string" || !/^[a-f0-9]{64}$/.test(council)) return { refusal: "a council is named by its own id; nothing was changed" };
  const redis = boundedClient(redisFn, url);
  try {
    const store = makeCouncilStore({ redis, now });
    const record = await within(store.read(council), timeoutMs, () => "unread").catch(() => "unread");
    // A person who was first ended it (`taken-over`), so that is said of it and not that it finished; one decided after its end did.
    const first = (r) => r.taken !== null || r.outcomes.includes("taken-over") || (r.person !== null && r.state !== "finished");
    const why = record === "unread" ? "unread" : record === null ? "missing" : record.newer ? "newer" : first(record) ? "decided" : record.state === "finished" ? "finished" : !councilCounts(record.mode) ? "mode" : null;
    if (why !== null) return { refusal: COUNCIL_TAKE_REFUSED[why], ...(why === "unread" ? { status: 503 } : {}) };
    // Its age by Valkey's clock, as every page that lists it tells it: without it, by this console's own.
    const ages = record.state === "voting" ? await within(store.ages([council]), timeoutMs, () => new Map()).catch(() => new Map()) : new Map();
    const overdue = councilStands(councilAhead(record, ages, now()), now()) === "overdue";
    return { plan: { kind: "council-take-over", council, project: record.project, jobId: record.jobId, item: record.request.item, runId: record.request.runId, voting: record.state === "voting", overdue, voted: record.voted, capMicros: record.capMicros, minutes: record.minutes } };
  } finally {
    try {
      redis.disconnect?.();
    } catch {
      // already closed
    }
  }
}

/**
 * Take the request over, through the worker's own function (`takeCouncilOver`): one compare-and-set on the record, which a council
 * that finishes at that moment either lost or won. `{ ok: true, voting }`, its job still to be stopped where it votes, or
 * `{ invalid }`; with `partial` where Valkey did not say whether it was written.
 */
export async function takeCouncil(plan, { url, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (plan?.kind !== "council-take-over") return { refusal: "not a council-take-over plan" };
  const redis = boundedClient(redisFn, url);
  try {
    const out = await within(takeCouncilOver({ store: makeCouncilStore({ redis, now }), id: plan.council, now }), timeoutMs * 2, () => null).catch(() => null);
    if (out === null) return { invalid: COUNCIL_TAKE_UNKNOWN, partial: true };
    if (out.ok) return { ok: true, voting: out.voting };
    return { invalid: COUNCIL_TAKE_REFUSED[out.finished ? "finished" : out.decided ? "decided" : out.mode !== undefined ? "mode" : "missing"] };
  } finally {
    try {
      redis.disconnect?.();
    } catch {
      // already closed
    }
  }
}

// ---- taking an answer back (issue #1357, REQ-ANSWER-WITHDRAW) ----------------------------------------------------------------

/**
 * Why an answer is not taken back, the worker's side of it first. `taken` is said of one whose run started, or whose decision
 * the worker wrote down at a pickup that then had to wait: from there pi has it, and no removal of a job undoes that. Only of
 * the job that decided: where the deadline passed first (`late`), or another answer was first (`first`), pi never had this one.
 * The two `torn` sentences say what a pickup in the moment of the removal left behind: an approval ends with the job that took
 * it (`removeQueuedJob`), and a question's answer stands, with its new run queued by that pickup.
 */
export const ANSWER_WITHDRAW_REFUSALS = Object.freeze({
  taken: "the worker has taken this answer, so it cannot be taken back: pi has it and goes on with it. Nothing was changed",
  late: "the request's deadline passed while this answer waited, so it counts as declined and this answer decides nothing. Nothing was changed",
  first: "another answer to it was taken first, so this one decides nothing. Nothing was changed",
  gone: "this answer is no longer in line: its run started, or it was taken back already. Nothing was changed",
  notAnswer: "this job carries no answer given at a console, so there is none to take back: a reply on the forge is its own comment there. Nothing was changed",
  tornApproval: "the worker took this answer in the moment its job was removed, so its request ended with the job and pi does not go on: start the task again from its run's page",
  tornQuestion: "the worker took this answer in the moment its job was removed, so the answer stands and its new run is in line",
  unread: "whether the worker has taken this answer could not be read, so it was left as it is. Nothing was changed; try again",
  closed: "what it answers closed while the answer waited, so taking it back would leave nothing to answer. Cancel the queued job on its run's page to stop it. Nothing was changed",
});

/** The answer a queued job carries, `{ what, ... }`, by the fields its planner gave it, or null: a console's or the panel's alone. */
function answerOfJob(data) {
  if (data === null || typeof data !== "object" || consoleAnswerBy(data.console) === null) return null;
  if (typeof data.approvalRequestId === "string") return { what: "approval", requestId: data.approvalRequestId, data };
  if (data.questionAnswer !== undefined && data.questionAnswer !== null) return { what: "question", id: data.questionAnswer.id, generation: data.questionAnswer.generation, data };
  if (data.parkedReply === true && data.trigger?.comment !== undefined) return { what: "answer", data };
  return null;
}

/**
 * What an answer of a person's settles of its question (issue #1568), for the console to keep for the whole project where they ticked
 * that: `{ kind, repo, item, run, entries }`, the entries as the worker keeps them on the task, none for a question asked back, and the
 * run that asked, as the question's record names it. Null for a
 * decision, which is about the one thing it was asked of, and for a question on no item. Beside a plan, never in it.
 */
function settlesOf(record, answer) {
  const item = record === null || record.options === "approve-decline" || record.asker?.main !== undefined ? null : localItemOfRecord(record) ?? workItemOf(record.kind, record.repo, record.target);
  return item === null ? null : { kind: record.kind, repo: record.repo, item, run: record.askedRunId, entries: settledEntries(record, { ...answer, by: "operator" }) };
}

/** Short labels for steps and prior answers. A pending decision always shows the whole ask. */
const ANSWER_SAID_MAX = 140;

/** A text on one line, at most `ANSWER_SAID_MAX` characters of it, or null where it holds none. */
function oneLine(text) {
  const line = typeof text === "string" ? [...text.replace(/\s+/gu, " ").trim()] : [];
  return line.length === 0 ? null : line.length > ANSWER_SAID_MAX ? `${line.slice(0, ANSWER_SAID_MAX - 1).join("")}…` : line.join("");
}

/**
 * What `answer` said, for the operator's page it is drawn on (issue #1357): the chosen label, or the first words, and for an
 * approval its gate and the amount a raise asks for. `kept` is what its own store holds, which names a `/choose` key's label.
 */
/** What a person chose in place of doing a To do (issue #1745), as its form names it. */
const TODO_WAY_LABELS = Object.freeze({ lookup: "Look it up itself", self: "Do it itself", another: "Do it another way", leave: "Leave it out" });

function answerSaid(answer, kept) {
  const body = typeof answer.data.trigger?.comment?.body === "string" ? answer.data.trigger.comment.body : "";
  const chosen = /^Chosen: [a-z][a-z0-9-]{0,23} \((.+)\)$/su;
  // Issue #1566: a set's answer is many lines, so what is said of it is how many questions it answered, or what it asks first.
  const set = answer.what === "approval" ? null : setAnswerSaid(body);
  if (set !== null) return { decision: null, label: null, words: null, set };
  if (answer.what === "answer") return { decision: null, label: chosen.exec(body)?.[1] ?? null, words: chosen.test(body) ? null : oneLine(body) };
  // Issue #1470: a To do's report, by what came of it. What was written with it is on its record, which an operator reads.
  if (answer.data.todoReport !== undefined) return { decision: null, label: { done: "Done", cannot: "Cannot be done" }[answer.data.todoReport.outcome] ?? TODO_WAY_LABELS[answer.data.todoReport.outcome] ?? null, words: null, outcome: answer.data.todoReport.outcome };
  const choices = answer.what === "approval" ? approvalChoicesOf(kept) : questionChoicesOf(kept);
  const reply = approvalReply(body, { phrase: answer.data.trigger?.matched?.phrase, choices });
  const decides = answer.what === "approval" || kept?.options === "approve-decline";
  const said = { decision: decides ? reply.decision : null, label: chosen.exec(reply.text)?.[1] ?? null, words: reply.choice !== undefined ? null : oneLine(decides ? reply.text : body) };
  if (answer.what !== "approval") return said;
  const action = typeof kept?.action === "string" ? kept.action : null;
  return { ...said, action, ...(action === "budget-raise" && reply.decision === "approved" && Number.isFinite(answer.data.gateBudgetRaiseUsd) ? { raiseUsd: answer.data.gateBudgetRaiseUsd } : {}) };
}

/**
 * Whether what `answer`, job `jobId`'s, answers still waits, as its own store says it now: `{ kept, waits }`, or `{ kept, why }`
 * with the key of the sentence that refuses the withdraw (`ANSWER_WITHDRAW_REFUSALS`); `kept` is the request or the question
 * read. `waits` is false only where nothing open is on record to wait again (see the end). A job can have been picked up and
 * put back in line (a machine with no slot for it, a newer triggers file) with no attempt counted, and a pickup writes an
 * approval's decision, and a question's answer, before such a wait: the queue cannot tell, so the store is asked. An approval
 * is decided once for good (`approval-state.mjs`, no way back on purpose), so only one still pending waits again once its
 * answer's job is gone. A decision names the job that made it: another's, or the deadline's, is not this answer taken.
 */
async function answerTaken(answer, jobId, { redis, now, timeoutMs }) {
  const late = () => ({ error: "timeout" });
  if (answer.what === "approval") {
    const got = await within(makeApprovalStore({ redis, now }).read(answer.requestId), timeoutMs, late);
    if (!got.ok) return { kept: null, why: "unread" };
    const kept = got.request;
    if (kept?.state === "pending") return { kept, waits: true };
    if (kept?.decision?.decisionId === jobId) return { kept, why: "taken" };
    if (kept?.decision?.actor?.kind === "system") return { kept, why: kept.decision.actor.id === "expiry" ? "late" : "closed" };
    return { kept, why: kept?.decision ? "first" : "closed" };
  }
  const store = makeQuestionStore({ redis, now });
  if (answer.what === "question") {
    const got = await within(store.read(answer.id), timeoutMs, late);
    if (!got.ok || got.newer) return { kept: null, why: "unread" };
    const kept = got.record;
    if (kept?.state === "answered" || kept?.state === "claimed") return { kept, why: kept.answer?.decisionId === jobId ? "taken" : "first" };
    return kept?.state === "open" && askStands(kept, answer.generation) ? { kept, waits: true } : { kept, why: "closed" };
  }
  // A saved conversation's question: nothing of it changes before its run starts, so taking the answer back is always clean.
  // Whether it then asks again is its record's to say; a run parked with none (an older release's, or a store that did not
  // answer at the park) waits by the later-run rule instead, so "none open" is said as not known, never as a refusal.
  const asked = consoleQuestionOf(answer.data.console);
  if (asked !== null && !asked.invalid) {
    const got = await within(store.read(asked.id), timeoutMs, late);
    if (!got.ok) return { kept: null, why: "unread" };
    return { kept: null, waits: got.record?.state === "open" && got.record.generation === asked.generation };
  }
  const got = await within(store.openOnItem(answer.data), timeoutMs, late);
  if (!got.ok) return { kept: null, why: "unread" };
  return { kept: null, waits: got.records.some((record) => record.mode === "resume") };
}

/**
 * Plan taking back an answer that waits in line (issue #1357, the `answer-withdraw` action, a person's alone): the queued job
 * `jobId` that a console's answer, decline, question back or approval became. Free and writes nothing. It is a cancel of that
 * job by `planCancelQueued`'s own rules (no attempt made, never handed back, still waiting), plus one of its own: what it
 * answers must still wait, so the request asks again once the job is gone (`answerTaken`). Nothing of an answer is on the
 * forge, in the question's record or in the approval's before its pickup, so there is nothing else to put back.
 *
 * `{ plan: { kind, jobId, queue, attemptsMade, stalledCounter, what, requestId, questionId, generation, target, by, at, said,
 * drafted, waits, todo? } }`, `{ refusal, status?, why?, answer? }` or `{ unreachable }`. `todo` is true of a report of a To do (issue #1470), with the `report` as it was sent and
 * `heldUntil` where the day it waited for holds again without it. `said` is what the answer said
 * (`answerSaid`: `{ decision, label, words, action?, raiseUsd? }`, the person's own words among them, so an operator's read
 * alone), `decision` its reading by the worker's rule, `drafted` the draft an answer came from, `waits` false where no open
 * question is on record to ask again. A refusal of a job that does carry a console's answer names it in `answer` (`{ what, by,
 * target, at, said }`, `at` when it was sent) and its reason in `why` (a key of `ANSWER_WITHDRAW_REFUSALS`), so a page can say whose answer pi has, or
 * that it decided nothing.
 */
export async function planAnswerWithdraw({ url, jobId, queue = null, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { refusal: "a job id is letters, digits and . _ : -, at most 200 characters", status: 400 };
  if (queue !== null && (typeof queue !== "string" || queue === "")) return { refusal: "queue must be a queue name", status: 400 };
  let fleet = null;
  let redis = null;
  const release = releaseOf(() => fleet, () => redis);
  const work = (async () => {
    fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
    const found = await fleet.find(jobId, queue);
    if (!found) return { refusal: ANSWER_WITHDRAW_REFUSALS.gone, status: 409 };
    const answer = answerOfJob(found.job.data ?? null);
    if (answer === null) return { refusal: ANSWER_WITHDRAW_REFUSALS.notAnswer, status: 409 };
    redis = boundedClient(redisFn, url);
    const taken = await answerTaken(answer, jobId, { redis, now, timeoutMs });
    const named = { what: answer.what, by: signerOf(answer.data.console), target: targetOf(answer.data), at: Number.isSafeInteger(found.job.timestamp) ? found.job.timestamp : null, said: answerSaid(answer, taken.kept), ...(answer.data.todoReport !== undefined ? { todo: true, report: answer.data.todoReport, ...(taken.waits === true && todoRecordHeld(taken.kept, now()) !== null ? { heldUntil: taken.kept.hold.until } : {}) } : {}) };
    const refused = (why) => ({ refusal: ANSWER_WITHDRAW_REFUSALS[why], status: 409, why, answer: named });
    const planned = await planCancelQueued({ url, jobId, queue: found.queue, redisFn, queueFn, parseConnectionFn, timeoutMs });
    // Running, ended or waiting to try again: a worker took it, unless what it answers says it decided nothing. One that ended
    // while its request still waits was refused at its pickup. Gone between the two reads: that, or a withdraw before this.
    if (planned.status === 409) return refused(taken.why !== undefined && taken.why !== "unread" ? taken.why : answer.what !== "answer" && taken.waits === true && ["completed", "failed"].includes(await found.job.getState().catch(() => "unknown")) ? "gone" : "taken");
    if (planned.status === 404) return refused("gone");
    if (!planned.plan) return planned;
    if (taken.why !== undefined) return refused(taken.why);
    const draft = consoleDraftOf(answer.data.console);
    const { queue: at, attemptsMade, stalledCounter } = planned.plan;
    const asked = answer.what === "answer" ? consoleQuestionOf(answer.data.console) : answer;
    return { plan: { kind: "answer-withdraw", jobId, queue: at, attemptsMade, stalledCounter, ...named, requestId: answer.requestId ?? null, questionId: answer.id ?? null, generation: answer.generation ?? null, asked: typeof asked?.id === "string" ? { id: asked.id, generation: asked.generation, forge: answer.data.kind ?? null } : null, settles: answer.what !== "approval" && typeof asked?.id === "string" && typeof answer.data.repo === "string" ? { kind: answer.data.kind ?? null, repo: answer.data.repo, id: asked.id, generation: asked.generation } : null, drafted: draft?.draftSourceRunId ? draft : null, waits: taken.waits } };
  })();
  try {
    return await within(work, timeoutMs, () => ({ unreachable: "timed out reaching the queue" }));
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    release();
    work.then(release, release);
  }
}

/**
 * Take back the answer a `planAnswerWithdraw` plan names: `cancelQueuedJob` on its job, whose last look before the removal is
 * sent also asks the request's store (`alsoGuard`), so an answer a worker took since the preview is refused as taken and a
 * removal BullMQ refuses because a worker holds the job reads the same. It is no stop of a run in Zero touch's account: the
 * run it would have started never was one. `{ ok: true, jobId }`, `{ invalid }`, `{ invalid, partial }` or `{ unreachable }`.
 */
export async function withdrawAnswer(plan, { url, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, now = () => Date.now(), timeoutMs = 2500, lifecycleFeed = null, removeQueuedJobFn = removeQueuedJob } = {}) {
  if (plan?.kind !== "answer-withdraw" || typeof plan.jobId !== "string" || !["answer", "approval", "question"].includes(plan.what)) return { refusal: "not an answer-withdraw plan" };
  const taken = async (job, redis) => {
    const answer = answerOfJob(job?.data ?? null);
    if (answer === null) return ANSWER_WITHDRAW_REFUSALS.notAnswer;
    const { why } = await answerTaken(answer, plan.jobId, { redis, now, timeoutMs });
    return why === undefined ? null : ANSWER_WITHDRAW_REFUSALS[why];
  };
  let redis = null;
  // Taking an answer back asks again, where a cancel ends the question (issue #1436).
  const asksAgain = (args) => removeQueuedJobFn({ ...args, endQuestion: false });
  const out = await cancelQueuedJob({ url, jobId: plan.jobId, expect: { queue: plan.queue, attemptsMade: plan.attemptsMade, stalledCounter: plan.stalledCounter }, redisFn, queueFn, parseConnectionFn, removeQueuedJobFn: asksAgain, timeoutMs, lifecycleFeed, now, interventionOrigin: "agent", alsoGuard: taken });
  // A job that moved since the preview: one a worker took, or one no longer there (its run ended, or another person took the
  // answer back first). Which of them a started one is, its request says: a planner asked again answers it in the same words.
  if (out.invalid === cancelQueuedRefusal("changed", { jobId: plan.jobId })) return { invalid: ANSWER_WITHDRAW_REFUSALS.gone };
  if (out.invalid === cancelQueuedRefusal("started", { jobId: plan.jobId })) return { invalid: (await planAnswerWithdraw({ url, jobId: plan.jobId, queue: plan.queue, redisFn, queueFn, parseConnectionFn, now, timeoutMs })).refusal ?? ANSWER_WITHDRAW_REFUSALS.taken };
  // The removal ended the request the job had taken: a pickup came between the guard's read and the removal.
  if (out.ok === true && out.approval === "ended") return { invalid: ANSWER_WITHDRAW_REFUSALS.tornApproval, partial: true };
  if (out.ok !== true || plan.what !== "question") return out;
  // The removal is BullMQ's script and the answer is the question store's, so no one step covers both: between the guard's read
  // and the removal a pickup could still have bound the answer, whose new run it queued. Asked once more, so that is never said
  // to have been taken back. A question that asks again reads `open` here, as the guard read it.
  try {
    redis = boundedClient(redisFn, url);
    const after = await within(makeQuestionStore({ redis, now }).read(plan.questionId), timeoutMs, () => ({}));
    if (["answered", "claimed"].includes(after.record?.state)) return { invalid: ANSWER_WITHDRAW_REFUSALS.tornQuestion, partial: true };
  } catch {
    // The job is gone and its question was open when last read: what is known.
  } finally {
    redis?.disconnect?.();
  }
  return out;
}

/** The newest runs of this host and the fleet mirror, merged (the fleet reader's wide window), never pruning. */
async function answeredWindow(redis, { logsDir, fs, now, timeoutMs }) {
  const local = makeLocalRunIndex({ logsDir, fs, now, ttlMs: 0 }).records();
  const { runs: fromMirror } = await readMirroredRuns(redis, { limit: ANSWERED_WINDOW, prune: false, timeoutMs });
  // A newer release's mirrored record as its stable core (issue #761), as the local index hands it out.
  const mirrored = Array.isArray(fromMirror) ? fromMirror.map(shownRecord) : fromMirror;
  return mergeRuns(Array.isArray(local?.records) ? local.records : [], mirrored, { limit: ANSWERED_WINDOW });
}

/**
 * Queue an answer `planParkedAnswer` planned (issue #642): exactly one job (a reply resumes one lineage, so it never
 * fans out; see `planParkedAnswer`). Returns `{ ok: true, jobIds: [id], queue }` when it was created, or `{ refusal,
 * deduplicated: true, jobId, survivingJobId }` when the 10-minute semantic window took it (an answer to this issue is
 * already queued or running), `{ refusal }` for a plan that is not one, `{ unreachable }`.
 *
 * What it says is what was sent (issue #987). Before any add: `{ unreachable }` for a queue that did not connect, its
 * own or the one an approval is routed to, and `{ refusal }` for an approval that is no longer the pending one
 * (`APPROVAL_NOT_PENDING`), one whose state could not be read (`APPROVAL_UNREAD`) and a job its builder refused, each
 * ending "nothing was queued". Once an add was started only Valkey's own reply says that, and since issue #1072 a first
 * add its client refused before it left (`addNeverLeft`, `ADD_NOT_SENT`); anything else is `enqueueUnconfirmed`.
 *
 * Issue #1360: `again` plans the answer afresh, and what it says now decides (`answerStillStands`). It matters most here: the
 * worker asks no question's record of an answer to a saved conversation, so one that was queued after its question closed
 * would resume that conversation and be paid for. Two confirms that both pass it meet the semantic window at the add.
 */
export async function enqueueParkedAnswer(plan, { url, again = null, queueFn = makeQueue, parseConnectionFn = parseConnection, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS } = {}) {
  if (plan?.kind !== "parked-answer" || !(plan.job?.parkedReply === true || /^[a-f0-9]{64}$/.test(plan.job?.approvalRequestId ?? "")) || !COMMENT_DELIVERY[plan.forge]) return { refusal: "not a parked-answer plan" };
  if (typeof plan.queue !== "string" || !(plan.queue === QUEUE || plan.queue.startsWith(`${QUEUE}@`))) return { refusal: "the plan names no queue" };
  const moved = await answerStillStands(plan, again);
  if (moved !== null) return moved;
  // Two phases, as `enqueueRerun`: a connected queue under a bound, then the add under the client's bound alone.
  const connected = await connectedQueue({ url, options: { name: plan.queue }, queueFn, parseConnectionFn, connectTimeoutMs });
  if (!connected.queue) return { unreachable: connected.unreachable };
  const { queue } = connected;
  const route = routedQueueOf({ url, queueFn, parseConnectionFn, connectTimeoutMs });
  // Whether an add was started (issue #987). The helper sets it, right before each add: its builder, its read of the
  // approval and its routed queue's connect come first, and each throws with nothing sent (`forgeUnsent`). Set before
  // the helper was called, a stale approval read as "may or may not have been queued".
  let sent = false;
  // How many adds were started (issue #1072): only the first one refused before it left says nothing was queued.
  let adds = 0;
  try {
    const res = await enqueueForgeJob(queue, plan.forge, plan.job, { routeFn: route.open, onAdd: () => { sent = true; adds += 1; } });
    if (res.deduplicated) return { refusal: `an answer to this issue is already queued or running (job ${res.survivingJobId}), so the queue's semantic window took this one as a duplicate and nothing was queued`, deduplicated: true, jobId: res.jobId, survivingJobId: res.survivingJobId };
    return { ok: true, jobIds: [res.jobId], queue: res.queue ?? plan.queue };
  } catch (err) {
    if (!sent) return forgeUnsent(err);
    if (refusedByValkey(err)) return { unreachable: `${boundedText(err?.message ?? String(err))}; nothing was queued` };
    if (adds === 1 && addNeverLeft(err)) {
      dropDeadQueue(queue);
      return { unreachable: ADD_NOT_SENT };
    }
    return enqueueUnconfirmed(`the answer to ${String(plan.jobId)}`);
  } finally {
    // Started, never awaited: the routed queue the console opened, and its first.
    route.close();
    void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
  }
}

// ---- steering a running job (issue #646, REQ-STEER-RUNNING-JOB, INT-STEER-INBOX-CONTRACT) -----------------------------

/** The surfaces an operator's message may come from here: the console (`by` its token name) and the panel. */
const STEER_SOURCES_HERE = Object.freeze(["console", "panel"]);

const sha256Hex = (text) => createHash("sha256").update(text).digest("hex");

/**
 * The raw client a steer plan or confirm reads and writes the inbox with (issue #842): the console's bounded one.
 */
function steerClient(redisFn, url) {
  return boundedClient(redisFn, url);
}

/** A message's push or withdrawal that was sent and not answered (issue #842): `partial`, the outcome first. */
export const steerUnconfirmed = (what, id, jobId) => ({ invalid: jobLast(`message ${id} may or may not have been ${what}: Valkey took it and did not answer within the bound; the run's inbox shows it once Valkey answers`, jobId), partial: true });

/**
 * Find `jobId` across the fleet's queues and judge whether it can take a message now (free reads only, nothing written):
 * `{ job, queue, runId, redis, fleet }` or `{ refusal }`. Shared by the send plan; the withdraw plan needs the job but
 * not its being open (a run that just ended still holds its inbox, and the withdraw script answers for it).
 */
async function findSteerJob({ url, jobId, redisFn, queueFn, parseConnectionFn, timeoutMs, fleetHolder }) {
  const fleet = await openFleet({ url, redisFn, queueFn, parseConnectionFn, timeoutMs, readOnly: true });
  fleetHolder.fleet = fleet;
  const found = await fleet.find(jobId);
  if (!found) return { refusal: notInFleet(jobId, fleet, "Nothing was sent") };
  return { job: found.job, queue: found.queue, runId: runIdOf(found.job), fleet };
}

/**
 * WHY A RUN TAKES NO MESSAGE NOW, or null where it takes one (issue #1360): `planSteer`'s judgement, which the run page asks
 * too before it draws the form. `state` is the queue's word for the job, `continues` whether its run goes on as another
 * active job, `armed` whether the job that would take the message sets `run.steer`, `open` whether the run's inbox is open.
 * One of the page's own reasons (`MESSAGE_WHY`, run-actions.mjs); the planner says it as a refusal.
 */
export function steerNotTaken({ state, continues = false, armed, open }) {
  if (state !== "active" && !continues) return "not-running";
  if (armed !== true) return "not-armed";
  return open === true ? null : open === false ? "not-open" : "unread";
}

/** Whether a run's inbox holds all it may, so no message fits (the push's own rule, `full`): withdrawn ones count too. */
export const steerInboxFull = (entries) => Array.isArray(entries) && (entries.length >= steerInbox.STEER_MAX_MESSAGES || entries.reduce((n, e) => n + (e?.bytes ?? 0), 0) >= steerInbox.STEER_TOTAL_MAX_BYTES);
export const STEER_FULL_TEXT = `the run's inbox is full (at most ${steerInbox.STEER_MAX_MESSAGES} messages and ${steerInbox.STEER_TOTAL_MAX_BYTES} bytes per run, withdrawn ones included)`;

/**
 * Plan a MESSAGE into a running job (issue #646, REQ-STEER-RUNNING-JOB), typed into the console or the panel. Free;
 * `{ plan }` or `{ refusal }`, with `status: 503` where Valkey did not answer a read (issue #965). The CLI's
 * `pi-dispatch steer` (worker/src/steer-cli.mjs) on the same footing, with the same order of refusals, each one sentence
 * an operator can act on:
 *
 *   - a `source` other than `console` or `panel`, then a `by` that is not a token-name word (the console's session
 *     name; the panel's `panel`), then a mode other than `steer` or `followUp`;
 *   - the text, bounded by the inbox's own rule (`boundSteerText`: control and invisible characters removed, at most
 *     8 KiB, refused and NEVER cut, since a truncated message is one the person did not send);
 *   - a job id outside the run-id charset; then the whole entry through `normalizeSteerEntry`, so a message whose
 *     framed inbox file would pass its own cap is refused HERE, at the preview, not after the operator confirmed;
 *   - no such job in any fleet queue; a job that is not ACTIVE (a queued job has no run to steer, and a message waiting
 *     for it would arrive as the opening of a run nobody started it for: refused, never parked); a job whose data does
 *     not arm `run.steer`; and a run whose `run:steer:open:<runId>` key is absent (only the worker's relay sets it, for
 *     an armed run on a venue that can deliver, so its absence names all three causes in one sentence, as the CLI does).
 *
 * `runId` is `job.data.recoveryOf ?? job.id` (`runIdOf`), so a recovery job steers the run it continues; and a job
 * that is not active whose run goes on under another id (a #645 recovery, review F4) is steered through that ACTIVE job
 * (`activeJobOfRun`), so the base run's page works: the plan then names the active job. The message id
 * is minted HERE, so the ticket binds the one message the preview showed and a replayed confirm could only ever be
 * `dup`. `plan`: `{ kind: "steer", jobId, queue, runId, id, mode, source, by, text (the bounded text, exactly what the
 * push stores), bytes, digest (its sha256, the only form of it an audit row carries) }`.
 */
export async function planSteer({
  url,
  jobId,
  text,
  mode = "steer",
  by,
  source = "console",
  redisFn = makeRedisClient,
  queueFn = makeQueue,
  parseConnectionFn = parseConnection,
  random = randomBytes,
  now = () => Date.now(),
  timeoutMs = 2500,
  planTimeoutMs = STEER_PLAN_TIMEOUT_MS,
} = {}) {
  if (!STEER_SOURCES_HERE.includes(source)) return { refusal: `the source is not one of ${STEER_SOURCES_HERE.join(", ")}` };
  const who = consoleAnswerBy({ by });
  if (who === null) return { refusal: "the message needs the sender's name (a console token's name: lowercase letters, digits, . _ -)" };
  if (!steerInbox.STEER_MODES.includes(mode)) return { refusal: `the mode is not one of ${steerInbox.STEER_MODES.join(", ")}` };
  const bounded = steerInbox.boundSteerText(text);
  if (bounded.refusal) return { refusal: bounded.refusal };
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { refusal: "a job id is letters, digits and . _ : -, at most 200 characters" };
  const id = steerInbox.operatorMessageId(random);
  const entry = { v: 1, id, mode, source, author: { kind: "operator", by: who }, text: bounded.text, at: now() };
  const norm = steerInbox.normalizeSteerEntry(entry, now);
  if (norm.refusal) return { refusal: norm.refusal };
  let redis = null;
  const holder = { fleet: null };
  // ONE step with its own end (issue #842, `planCancelQueued`'s pattern), so a preview on a Valkey that stopped
  // answering says so within the bound rather than staying open until it wakes.
  const release = releaseOf(() => holder.fleet, () => redis);
  const work = (async () => {
    let found = await findSteerJob({ url, jobId, redisFn, queueFn, parseConnectionFn, timeoutMs, fleetHolder: holder });
    if (found.refusal) return found;
    const state = await found.job.getState().catch(() => "unknown");
    const next = state === "active" ? null : await activeJobOfRun((id) => found.fleet.find(id), found.runId, jobId);
    if (next) found = { job: next.job, queue: next.queue, runId: runIdOf(next.job), fleet: found.fleet };
    const target = String(found.job.id);
    // Issue #1360: the page's own question (`steerNotTaken`), asked before the inbox is read and again with what it says.
    const facts = { state, continues: next !== null, armed: found.job.data?.steer };
    const before = steerNotTaken({ ...facts, open: true });
    if (before === "not-running") return { refusal: `Nothing was sent: it is ${state}; only a running job takes messages; job ${jobId}` };
    if (before === "not-armed") return { refusal: `Nothing was sent: it is not steer-armed (its trigger does not set run.steer), so it takes no messages; job ${target}` };
    redis = steerClient(redisFn, url);
    const open = await steerInbox.isOpen({ redis, runId: found.runId });
    const why = steerNotTaken({ ...facts, open });
    if (why !== null) {
      // Issue #1622: a run that waits paused reads nothing until its question is answered.
      if (why === "not-open" && (await runAsks({ redis, runId: found.runId }))) return { refusal: `Nothing was sent: ${RUN_ASKS_TEXT}` };
      if (why === "not-open") return { refusal: "Nothing was sent: the run is not accepting messages; it is not steer-armed, not running, or its venue cannot deliver" };
      // A read refused before it was sent (`refused`, a run id the inbox does not take) says its own reason, as the
      // withdraw plan does, and stays 400; a read Valkey failed is Valkey's refusal (issue #965), 503.
      if (open?.error === "refused") return { refusal: `Nothing was sent: ${String(open.reason)}` };
      return { refusal: `Nothing was sent: the run's inbox could not be read (Valkey said ${String(open?.error ?? "nothing")})`, status: 503 };
    }
    const kept = norm.entry.text;
    return { plan: { kind: "steer", jobId: target, queue: found.queue, runId: String(found.runId), id, mode, source, by: who, text: kept, bytes: Buffer.byteLength(kept, "utf8"), digest: sha256Hex(kept) } };
  })();
  // Issue #965: a read that did not answer within the bound, or that threw, answers 503, the bar's Valkey state with Try
  // again, as a failed job's preview does for the same condition (`failedJob`, console/actions.mjs). The refusals above
  // are the run's own answers and stay the 400 of a change refused.
  try {
    return await within(work, planTimeoutMs, () => ({ refusal: `Nothing was sent: the job or its inbox did not answer within ${planTimeoutMs / 1000} seconds`, status: 503 }));
  } catch (err) {
    return { refusal: `Nothing was sent: could not read the job or its inbox (${boundedText(err?.message ?? String(err))})`, status: 503 };
  } finally {
    // Started, never awaited (`releaseOf`); a read still in flight when the bound fired is released when it settles.
    release();
    work.then(release, release);
  }
}

/**
 * Push a message `planSteer` planned (issue #646): the inbox's own script (`pushSteer`), so a run that closed or went
 * quiet since the preview refuses it (`closed`/`gone`) instead of swallowing it. Returns `{ ok: true, jobId, id, mode,
 * state: "queued" }`, `{ refusal }` with the CLI's sentence for `gone`, `closed`, `full` and `dup`, `{ unreachable }`
 * for a push that was never sent, or `{ invalid, partial: true }` for one that was sent and not answered within the
 * client's bound (`steerUnconfirmed`, issue #842; no timer of its own, which could only say less).
 * It does not wait for the relay's write: the run page's inbox panel and `/api/state` show the message's state move.
 */
export async function enqueueSteer(plan, { url, redisFn = makeRedisClient, now = () => Date.now() } = {}) {
  if (plan?.kind !== "steer" || typeof plan.runId !== "string" || typeof plan.id !== "string" || !STEER_SOURCES_HERE.includes(plan.source)) return { refusal: "not a steer plan" };
  let redis = null;
  try {
    redis = steerClient(redisFn, url);
    const entry = { v: 1, id: plan.id, mode: plan.mode, source: plan.source, author: { kind: "operator", by: plan.by }, text: plan.text, at: now() };
    const pushed = await steerInbox.pushSteer({ redis, runId: plan.runId, entry, now });
    if (pushed?.error === "refused") return { refusal: `${pushed.reason}` };
    // Sent and not answered (issue #842): the run may get the message when Valkey wakes, so never "nothing was sent".
    if (pushed?.error && pushed.mayStillRun === true) return steerUnconfirmed("sent", plan.id, plan.jobId);
    if (pushed?.error) return { unreachable: `Valkey said ${pushed.error}` };
    if (pushed === "ok") return { ok: true, jobId: plan.jobId, id: plan.id, mode: plan.mode, state: "queued" };
    if (pushed === "gone") return { refusal: "Nothing was sent: the run stopped accepting messages before this one arrived (it ended, or its worker stopped refreshing it)" };
    if (pushed === "closed") return { refusal: "Nothing was sent: the run has finished and its inbox is closed" };
    if (pushed === "full") return { refusal: `Nothing was sent: ${STEER_FULL_TEXT}` };
    if (pushed === "dup") return { refusal: `Nothing new was sent: the message is already in the run's inbox; message ${plan.id}` };
    return { refusal: `Nothing was sent: the inbox answered ${String(pushed)}` };
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    try {
      redis?.disconnect?.();
    } catch {
      // already closed
    }
  }
}

/**
 * The audit row's `target` for a message (review F2): `<job id>#<message id>`, so a row names the one message it wrote
 * or withdrew (32 hex, never the text) beside the job, and a reader groups by job with the part before the `#`. `#` is
 * outside the job-id charset, so the split on the last `#` is exact. A row's strings are capped at 200 characters
 * (INT-CONSOLE-AUDIT-LOG), so a job id past 166 characters is cut there, keeping the message id whole.
 */
export function steerAuditTarget(jobId, id) {
  const job = String(jobId ?? "");
  return `${[...job].length > 166 ? [...job].slice(0, 166).join("") : job}#${String(id ?? "")}`;
}

/** What withdrawing a message in `prior` state means, in one sentence (the CLI's words): guaranteed or best effort. */
export function steerWithdrawSentence(prior, id) {
  if (prior === "queued") return `message ${id} was queued, so the run never sees it (guaranteed)`;
  if (prior === "written") return `message ${id} was already written into the run's inbox, so the withdrawal is best effort: the agent may have read it before the worker removed it. Its transcript says whether it did`;
  if (prior === "withdrawn") return `message ${id} was already withdrawn; nothing was changed`;
  return null;
}

/** The refusal for a message that cannot be withdrawn from `prior`, or null when it can. */
function unwithdrawable(prior, id, jobId) {
  if (prior === "delivered") return `message ${id} was already delivered: the agent has received it, so it cannot be withdrawn. Nothing was changed`;
  if (prior === "late") return `message ${id} arrived after the run had ended (late): the agent never saw it, and there is nothing to withdraw`;
  if (prior === null) return `no message ${id} in the inbox of ${jobId}`;
  return null;
}

/** Whether a message in state `prior` can be taken back: what the planner plans, and so where the page draws Withdraw (issue #1360). */
export const steerWithdrawable = (prior) => prior !== "withdrawn" && typeof prior === "string" && unwithdrawable(prior, "", "") === null;

/**
 * Plan taking a message BACK (issue #646). Free; `{ plan }`, `{ unchanged }` (already withdrawn) or `{ refusal }` (with
 * `status: 503` where Valkey did not answer a read, issue #965). The job is found across the fleet (any state: a run
 * that just ended still holds its inbox for an hour), and the message's state is read now: `queued` is withdrawn for
 * certain, `written` only best effort (the relay may already have handed the file to the agent), `delivered` and `late`
 * cannot be, and an unknown id is refused. `plan`: `{ kind: "steer-withdraw", jobId, runId, id, prior }`, where `prior`
 * is the state the preview saw; the confirm's answer names the state the withdraw script actually met, which can have
 * moved on.
 */
export async function planSteerWithdraw({ url, jobId, id, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, timeoutMs = 2500, planTimeoutMs = STEER_PLAN_TIMEOUT_MS } = {}) {
  if (typeof id !== "string" || !steerInbox.STEER_ID_RE.test(id)) return { refusal: "the message id is 32 lowercase hex characters, as the inbox lists it" };
  if (typeof jobId !== "string" || !JOB_ID_RE.test(jobId)) return { refusal: "a job id is letters, digits and . _ : -, at most 200 characters" };
  let redis = null;
  const holder = { fleet: null };
  // ONE step with its own end (issue #842), as `planSteer`.
  const release = releaseOf(() => holder.fleet, () => redis);
  const work = (async () => {
    const found = await findSteerJob({ url, jobId, redisFn, queueFn, parseConnectionFn, timeoutMs, fleetHolder: holder });
    if (found.refusal) return { refusal: found.refusal.replace(/^Nothing was sent:/, "Nothing was changed:") };
    redis = steerClient(redisFn, url);
    const prior = await steerInbox.messageState({ redis, runId: found.runId, id });
    // A read Valkey failed is Valkey's refusal (issue #965), 503; a state no release writes (`bad-reply`) is not.
    if (prior !== null && typeof prior === "object") return prior.error === "refused" ? { refusal: `Nothing was changed: ${String(prior.reason)}` } : { refusal: `the run's inbox could not be read (Valkey said ${String(prior.error)}); nothing was changed`, ...(prior.error === "bad-reply" ? {} : { status: 503 }) };
    const no = unwithdrawable(prior, id, jobId);
    if (no) return { refusal: no };
    if (prior === "withdrawn") return { unchanged: steerWithdrawSentence(prior, id) };
    return { plan: { kind: "steer-withdraw", jobId, runId: String(found.runId), id, prior } };
  })();
  // 503 for a read that did not answer or threw (issue #965), as `planSteer`.
  try {
    return await within(work, planTimeoutMs, () => ({ refusal: `the job or its inbox did not answer within ${planTimeoutMs / 1000} seconds; nothing was changed`, status: 503 }));
  } catch (err) {
    return { refusal: `could not read the job or its inbox (${boundedText(err?.message ?? String(err))}); nothing was changed`, status: 503 };
  } finally {
    release();
    work.then(release, release);
  }
}

/**
 * Withdraw the message `planSteerWithdraw` planned: the inbox's `STEER_WITHDRAW` script, one compare and set. Returns
 * `{ ok: true, jobId, id, prior, guaranteed, said }` (`prior` the state the script met: `queued` is guaranteed,
 * `written` best effort, `withdrawn` a no-op someone else already made), `{ refusal }` for `delivered`, `late` or an id
 * the inbox does not hold, `{ unreachable }` for a withdrawal that was never sent, or `{ invalid, partial: true }` for
 * one that was sent and not answered (`steerUnconfirmed`, issue #842).
 */
export async function withdrawSteerMessage(plan, { url, redisFn = makeRedisClient } = {}) {
  if (plan?.kind !== "steer-withdraw" || typeof plan.runId !== "string" || typeof plan.id !== "string") return { refusal: "not a steer-withdraw plan" };
  let redis = null;
  try {
    redis = steerClient(redisFn, url);
    const res = await steerInbox.withdrawSteer({ redis, runId: plan.runId, id: plan.id });
    if (res?.error === "refused") return { refusal: String(res.reason) };
    // Sent and not answered (issue #842): the message may be withdrawn when Valkey wakes.
    if (res?.error && res.mayStillRun === true) return steerUnconfirmed("withdrawn", plan.id, plan.jobId);
    if (res?.error) return { unreachable: `Valkey said ${res.error}` };
    const no = unwithdrawable(res.prior, plan.id, plan.jobId);
    if (no) return { refusal: no };
    return { ok: true, jobId: plan.jobId, id: plan.id, prior: res.prior, guaranteed: res.prior === "queued", said: steerWithdrawSentence(res.prior, plan.id) };
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    try {
      redis?.disconnect?.();
    } catch {
      // already closed
    }
  }
}

/** Whether a re-run plan's `deferredStart` is one `planRerun` writes (issue #1126): a whole-number instant from the console. */
function datedPlan(deferredStart) {
  return deferredStart !== null && typeof deferredStart === "object" && Number.isSafeInteger(deferredStart.at) && deferredStart.source === "console";
}
