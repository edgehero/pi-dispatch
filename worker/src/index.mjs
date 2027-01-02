import { modelPickedLater, pickupModelPrecheck, pickupModelRoles } from "./model-roles.mjs";
import { resolveModelPool } from "./model-pools.mjs";
import { AGENT_LACKS, leftForNeeds, poolAgentRoom } from "./agent-needs.mjs";
import { AGENT_NOT_ALLOWED, agentJobGoesOn, agentJobRetried, agentOfJob, agentShut, closedModels, closedOnGoing, modelOfTry, piAlone, shutAgentOf } from "./model-agents.mjs";
import { DEFAULT_AGENT, agentOpen } from "./agents.mjs";
import { namedPoolOf } from "./model-ref.mjs";
import { folderTaskOfJob } from "./local-item.mjs";
import { makeRoleHolds, makeRoleLimited } from "./role-holds.mjs";
import { effectiveJobOf } from "./effective-job.mjs";
import { modelsAsked, waitForFirst } from "./login-next.mjs";
import { heldLogin, loginsAtPickup, payerOf, pinLogins, withLogins, needsLogin } from "./job-logins.mjs";
import { creditNeedsPerson, creditRefusalOf } from "./plan-credit.mjs";
import { storedBilling } from "./billing-class.mjs";
import { heldToPlan, isNewWork, nextOnes, recordedLoginsOf, wholeLogins } from "./login-source.mjs";
import { pickPaidLast } from "./what-pays.mjs";
import { LOGIN_SIGNED_OUT_WAIT, LOGIN_SIGN_IN_MAX_MS, SubscriptionWait, signInHold } from "./subscription-wait.mjs";
import { CHATGPT_LIMIT_REST_MS, SUBSCRIPTION_LIMIT_KINDS, hasNoTools, limitInWords, limitMayRepeatTools, limitOfSubscription, noToolRan, spentNothing } from "./subscription-limit.mjs";
import { SUBSCRIPTION_USAGE_RECHECK_MS, SUBSCRIPTION_USAGE_WAIT, passingUsageAnswer, passingUsageError, usageHold, usageRead } from "./subscription-usage-wait.mjs";
import { MODEL_SELECTION_FINISH } from "./model-selection-record.mjs";
import { selectRandomModelJob } from "./model-selection.mjs";
import { identityForModelSelection, readModelSelection, armModelSelection, allowModelSelectionQuotaReselection, markModelSelectionNeverStarted } from "./model-selection-state.mjs";
import { candidateWindowReservation } from "./reserve-estimate.mjs";
import { isTransientOverlayRead } from "./model-catalog.mjs";
import { checkFailoverCandidate, markModelCooldown, planPaysHere, readModelAttempt, selectFailoverJob, writeModelAttempt } from "./model-failover.mjs";
import { isModelPoolCheck } from "./model-pool-check-runtime.mjs";
import { isDispatcherDecision } from "./dispatcher-runtime.mjs";
import { isWorkflowStep } from "./dispatcher-workflow-runtime.mjs";
import { modelAttemptIdOf } from "./model-attempts.mjs";
import { availableParallelism } from "node:os";
import { DelayedError, UnrecoverableError, Worker } from "bullmq";
import { assertJudgedConnection, onValkeyError } from "./connection.mjs";
import { drainFailedConsumer, makeConsumerSupervisor, makeConsumerFailureShutdown } from "./consumer-supervision.mjs";
import { endsWithItsClient, ruleFinishedJobs } from "./bullmq-internals.mjs";
import { finishedJobRule } from "./retention.mjs";
import { jobContainerName } from "./backend-local.mjs";
import { scrubCredentials } from "./redact.mjs";
import { cleanTouch } from "./touch-state.mjs";
import { BACKEND_NOT_REGISTERED } from "./backend-registry.mjs";
import { CANCEL_ACK_TTL_MS, cancelAckKey, cancelReqKey, agentCancelReqKey, agentCancelAckKey } from "./cancel-state.mjs";
import { InfraRetry, RECOVERY_ENQUEUED, NETNS_KEEPER_CRASH_LOOP, NETNS_KEEPER_NOT_HOLDING, NewerReleaseHold, TERMINAL_COMMENTS, councilSaid, runJob, checkDraftAnswerSource } from "./processor.mjs";
import { answersOnly } from "./question-runtime.mjs";
import { CANCELLED_BEFORE_START_COMMENT, LOCK_COMMENTS, ENDED_AFTER_TOOLS, LOGIN_SIGN_IN_EXPIRED, PLAN_CREDIT_AFTER_TOOLS, PLAN_CREDIT_CLOSED, SIZE_REFUSAL_COMMENTS, SUBSCRIPTION_USAGE_UNREAD, lockWaitExpiredComment } from "./comment-tables.mjs";
import { attemptComment, refusalNetText } from "./refusal-net.mjs";
import { NETNS_KEEPER_YOUNG_HOLD_MAX_MS, netnsKeeperCrashLoopSentence, netnsKeeperLoopAgainSentence } from "./netns-keeper.mjs";
import { PODMAN_RESTART_HOLD_EXPIRED, PODMAN_RESTART_HOLD_MAX_MS, PODMAN_RESTART_HOLD_RECHECK_MS } from "./runtime-observations.mjs";
import { recordedMissingHelpers, withoutHelpers } from "./optional-helpers.mjs";
import { dueInLineMs, earlierFrom, planUsedAgent, planUsedWith, recordedAgent, recordOfThisJob, recordReadable, targetFor } from "./run-history.mjs";
import { isPerMachineHost } from "./backends.mjs";
import { hash16 } from "./fleet-lease.mjs";
import { LOCK_WAIT_MAX_DEFAULT_MS, lockQueueKey, makeLockKeeper } from "./named-locks.mjs";
import { makePausedHolds } from "./question-pause-holds.mjs";
import { detachableJobs, jobBeside } from "./bullmq-internals.mjs";
import { mainModelEndpoints } from "./model-endpoints.mjs";
import { agentsOfProvider } from "./model-agent-names.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { dollarWindowCaps, valkeyEndpointTag } from "./dollar-budget.mjs";
import { concurrencyFor, dollarCapsFor, makeInFlight, modelDollarRows, projectDollarCapsFor, projectRowFor, rowScopeFor, scopedLedgers } from "./scoped-limits.mjs";
import { memberScopeOf, projectOf } from "./projects.mjs";
import { heldByEverything, pauseHolds } from "./pause-windows.mjs";
import { resolveJobSize } from "./job-size.mjs";
import { MODEL_RELAY_RECHECK_MS } from "./model-relay-contract.mjs";
import { BUDGET_RECHECK_MS, HOST_BUDGET_TICK_MS, NEVER_FITS_RECHECK_MS, makeHostBudget, misfitOf } from "./host-budget.mjs";
import { governedDollars } from "./allocation.mjs";
import { WAIT_AFTER_MAX_DEFAULT_MS, WAIT_INTERVAL_FLOOR_MS, afterHolds, afterMs, unreadableConditions, waitArmed, waitBackoffMs, waitLabel, waitProfileNames } from "./wait-for.mjs";
import { answerOf, makeWaitState } from "./wait-state.mjs";
import { makeAskTimes } from "./ask-time.mjs";
import { ITEM_CLOSED_REASON, isOnItem } from "./item-closed.mjs";
import { makeDeferTo } from "./defer-write.mjs";
import { lifecycleAdmittedFields, lifecycleJobFields, workerAdmits } from "./lifecycle-feed.mjs";
import { JOB_DATA_VERSION, jobDataNewer, withJobDataVersion } from "./job-data-version.mjs";
import { PACKAGE_VERSION } from "./egress-conf-copy.mjs";
import { hostQueueName, releaseSemanticWindow } from "./queue.mjs";
import { shouldReleaseSemanticWindow } from "./semantic-window-policy.mjs";
import { isRecoveryArmed, runIdOf, wasGivenAway } from "./recovery-queue.mjs";
import { isFinalOutcome, settleInbox } from "./inbox-settle.mjs";
import { keepInbox } from "./steer-inbox.mjs";
import { holdsReplies, makeAwaitKeeper } from "./held-settle.mjs";
import { effectiveJobLimits, malformedJobLimits, WALL_CLOCK_FALLBACK_MS } from "./job-limits.mjs";
import { isProjectId } from "./project-id.mjs";
import { LocalEventWait } from "./local-event-runtime.mjs";
import { DUPLICATE_REQUEST_REASON, duplicateOfId, duplicateRequestComment, isDuplicateNotice } from "./duplicate-notice.mjs";
import { DEFERRED_START_MAX_DEFAULT_MS, isDeferredStartWake } from "./deferred-start.mjs";
import { answerDeferredStartWake, deferredStartGate, pendingDatedHolds, promoteHeldDated, queuedBeforeDatedEnd, undatedLabelJob } from "./deferred-gate.mjs";
import { semanticItemOf } from "./forges.mjs";
import { cronJobId } from "./trigger-identity.mjs";
import { isMergeReview, reviewedRepository } from "./merge-review.mjs";
import { isCouncil } from "./council-runtime.mjs";
import { isDraftJob, isFixDraft } from "./fix-draft-ref.mjs";
import { draftRepository } from "./task-draft-ref.mjs";
import { reviewStepOf } from "./merge-gate.mjs";
import { RECORD_REASON_RE } from "./record-reason.mjs";
import { requestedFiles } from "./request-images.mjs";
import { makeNoStepNotice } from "./no-step.mjs";


export const QUEUE = "pi-jobs";
/** The queue a job is on where that is a machine's own, else null: what its wait's lease names (issue #1737). */
const ownQueueOf = (job) => (typeof job?.queueName === "string" && job.queueName !== QUEUE ? job.queueName : null);

/** The key the host-wide in-flight count lives under. One machine, one counter, whatever the queue. */
export const HOST_SLOT_KEY = "host";
/**
 * The wall clock a job keeps until its activity watch takes over (issue #888, `REQ-JOB-ACTIVITY-LIMITS`): from the pickup
 * through the clone and the container's start, and for the whole run of a job no watch covers (an image without
 * `idleWatch`, a venue with no channel for its counters, a credential that expires while it runs). Once a watch is armed
 * (run-container.mjs `onActivityArmed`) this timer is cleared and the job runs until it is idle, stalled, at its
 * `maxMinutes`, or done. It was REQ-JOB-TIMEOUT-30M's fixed kill for every job before #888.
 */
export const JOB_TIMEOUT_MS = WALL_CLOCK_FALLBACK_MS;
/**
 * How often a running job's fleet claims (a scoped `concurrent` slot, a model endpoint's slot) are renewed (issue #888). The
 * claims' TTL is `JOB_TIMEOUT_MS` plus slack (start.mjs `SCOPE_CLAIM_TTL_MS`), which a job past 30 minutes would outlive;
 * renewing every 5 minutes keeps a claim alive exactly as long as its job runs, and lets it lapse within the TTL of a
 * worker that died.
 */
export const CLAIM_REFRESH_MS = 5 * 60 * 1000;
/**
 * How often the named locks' keeper asks whether a kept container is gone (issue #1394). Slower than the budget's 5 s beat:
 * a kept container is rare, each ask is a runtime call, and a lock freed half a minute late delays one waiting job.
 */
export const LOCK_KEEPER_TICK_MS = 30_000;

/** Its home is bullmq-internals.mjs; kept here for its readers. */
export { STALLED_FAILED_REASON } from "./bullmq-internals.mjs";

/** How many (job, stall count, attempt, source) keys the processor remembers having logged a refused record for. */
export const REJECTED_SEEN_MAX = 1000;
// The scope-busy re-check (issue #242): a held scope has no natural "until" (the holder may run to
// JOB_TIMEOUT_MS), so a deferred job re-tests on a short cadence. It starts at 5s, so a same-folder
// CHAINED job -- enqueued by its parent before the parent's finally releases the folder -- pays
// exactly one re-check, not fifteen seconds of dead air (where other jobs already wait for that folder
// it gets the folder's delay, as they do). No jitter: one worker per docker daemon bounds any herd by
// its own concurrency, and a contended wake just re-defers.
export const SCOPE_BUSY_RECHECK_MS = 5_000;
/** How often a follow-up held for another job of its item asks again (issue #1309 part 3): nobody is waiting for it. */
export const FOLLOW_UP_HOLD_RECHECK_MS = 60_000;
/** The processor's question step alone for a reply that answers a paused sandbox (issue #1567), null for every other job. */
async function answerPaused(job, deps) {
	const { queueJobId: id, queuedAt = null } = deps;
	return (await deps.questionRuntime.answersPaused({ ...job, id }, { queuedAt })) ? runJob(job, { ...deps, answerOnly: true }) : null;
}
/**
 * The processor's question step alone for an answer about main that needs no run (issue #1641), null for every other job. A question that cannot be
 * read is null too: the step then meets the same store behind the gates, and says there what is wrong.
 */
async function answerMain(job, deps) {
	const { id, generation } = job.questionContinuation ?? {};
	if (id === undefined || typeof deps.mainChecks?.endsHere !== "function" || !deps.questionRuntime?.store) return null;
	const record = (await deps.questionRuntime.store.read(id).catch(() => null))?.record;
	const { main, mainSince } = record?.asker ?? {};
	if (main === undefined || record.generation !== generation) return null;
	let here;
	try {
		here = await deps.mainChecks.endsHere({ id: main, choice: record.answer?.choice ?? null, since: mainSince });
	} catch (cause) {
		throw new InfraRetry("the state of main could not be read", { cause, reason: "container-never-started", budgetReserved: false });
	}
	return here ? runJob(job, { ...deps, answerOnly: true }) : null;
}
/** How long the run queued for an answer waits before it asks again whether the paused sandbox took it (issue #1567). */
export const PAUSED_ANSWER_RECHECK_MS = 5_000;
// Where that re-check settles while a scope stays busy (issue #1023). Fixed at 5s it was 360 wakes across a 30-minute
// hold for every job waiting, each one a defer record's write, a move in Valkey and a log line: the issue's host
// counted 17,455 of them in 90 minutes, from local runs behind one held folder. The delay now follows how long the
// SCOPE has been busy with someone waiting for it (`waitBackoffMs` under this ceiling, in `deferScope`): 5s for the
// first 50s, 10s for the next 50s, then 20s, which is about 100 wakes across that hold for a job that waited all of
// it, and a scope that has only now become busy is asked for as often as before. Every job waiting for one scope
// gets the same delay, as at the fixed 5s: a cadence per job let a job that had just arrived (5s) take a freed scope
// ahead of one that had waited an hour (20s) most of the time. So a job that arrives where others already wait gets
// their delay, up to 20s, however short its own wait turns out to be. And the cadence starts over when a job takes
// the scope, so the jobs behind a new holder ask at 5s again.
// The ceiling is 20s, not `waitBackoffMs`'s own fifteen minutes, for two reasons. A freed scope should not sit unused
// for minutes. And every delay must stay under the wait gate's 30s floor, which is what tells a wait deferral from a
// scope deferral by its wake instant where no defer record says why (INT-WAIT-PROFILES-CONTRACT). 5s, 10s and 20s
// are also none of the other gates' FIXED re-checks (7s, 9s, 11s, 15s, 60s), and a test holds those apart; a delay
// that is computed can still land on one of them (the wait gate's throttled re-ask is the larger of 11s and a quarter
// of its backoff, plus jitter: 20s to 22s at an 80s interval), so the instant is evidence and the record is the answer.
export const SCOPE_BUSY_RECHECK_MAX_MS = 20_000;
// How long a scope may go without a deferral before its cadence starts over (issue #1023). A waiting job that is
// alive and can be picked up is deferred again within its delay, at most the ceiling above, so every job this worker
// remembers waiting there is overdue once the scope has been quiet for longer. 10s on top is what a wake may be late:
// the grace after which the console's reader stops calling a due job deferred and calls it waiting for pickup
// (`WAITING_DUE_GRACE_MS`). What is quiet for longer is not the wait it was: its waiters ran on another host (a fleet
// lease), were removed, or were held elsewhere (a pause window, a worker with no free slot), and the scope has
// probably changed hands since. Without this a fleet lease's cadence stayed at the ceiling behind a waiter another
// host had run: a job that came to wait for it six hours later was deferred 20s at once.
export const SCOPE_BUSY_QUIET_MS = SCOPE_BUSY_RECHECK_MAX_MS + 10_000;
/**
 * The gates whose wait is one episode in the log (issues #1023 and #1074): a busy scope (any of the five scope gates), a
 * busy model endpoint, a busy private endpoint and the host budget. Each is its own episode, so a job remembered
 * waiting at one gate says its first line again when another gate defers it: one entry for all four would take an
 * endpoint wait's first deferral for the middle of the scope wait before it and say nothing.
 */
export const WAIT_EPISODE_GATES = Object.freeze(["scope", "endpoint", "private-endpoint", "host-budget"]);
/** How many waits a worker remembers at once (`waits`), over all its queues and all four gates. */
export const WAIT_EPISODES_MAX = 1000;
/**
 * What a worker remembers of its waiting jobs (issue #1023, every gate in WAIT_EPISODE_GATES since issue #1074):
 * `waits`, one entry per gate, queue and job id, and `scopeBusy`, the scopes the scope waits are for (`makeProcessor`
 * says what each holds). Built ONCE per worker and handed to every processor, as the in-flight map is and for its
 * reason: a worker with a host queue runs two processors over one set of slots, so two memories were two cadences on
 * one scope, and a take on one queue left the other queue's waiters at the ceiling.
 */
export const makeWaitEpisodes = () => ({ waits: new Map(), scopeBusy: new Map() });

// The newer-release re-check (issue #761, DES-STORE-VERSION-WHEN-NEEDED): a job this worker cannot read, or one whose
// settings, triggers or pause windows file a newer pi-dispatch wrote, waits for this host's upgrade. Nothing here can
// end that wait but an upgrade or a rollback of the file, so it asks rarely: ten minutes keeps a fleet mid-upgrade
// from spinning on jobs it cannot run, and an upgraded worker picks the job up on its next look.
export const NEWER_RELEASE_RECHECK_MS = 600_000;

/**
 * Issue #1339: what a newer pi-dispatch wrote, as the newer-release record names it (`DEFER_NEWER_KINDS`), from the words
 * each gate's `newer_release_hold` line already says (`what`). One table, so the record and the log cannot name two
 * different stores. A `what` not in it records no kind: the console then says the job waits for an upgrade without
 * naming what is newer, as it did before. A test holds every `what` a gate says to a row here.
 */
export const NEWER_KINDS_BY_WHAT = Object.freeze({
	"job data": "job-data",
	"the triggers file": "triggers",
	"the settings file": "settings",
	"the pause windows file": "pause-windows",
	"a question record or the triggers file": "question",
	"the run's checkpoint": "checkpoint",
	"the checkpoint model binding": "checkpoint",
	"the continuation model binding": "checkpoint",
	"the previous attempt's run record": "run-record",
	"the random model policy": "model-policy",
	"a council's record": "council",
	"the run's logins": "logins",
});

/** The newer-release record's `newer` field for a gate's `what`, or nothing for a `what` the table does not name. */
export const newerOf = (what) => (typeof what === "string" && Object.hasOwn(NEWER_KINDS_BY_WHAT, what) ? { newer: NEWER_KINDS_BY_WHAT[what] } : {});

/**
 * The versions a newer job's data record names (issue #1339): the `dataVersion` it declares and the highest this build
 * reads, from `jobDataNewer`'s answer; nothing about the declared one for a malformed version (`{ version: null }`).
 */
export const jobDataVersions = (newer) => ({ ...(Number.isSafeInteger(newer?.version) ? { declared: newer.version } : {}), reads: JOB_DATA_VERSION });

// The endpoint-busy re-check (issue #503): a job whose model server has every slot held re-tests on a fixed
// cadence, for the scope re-check's reason (a held slot has no natural "until"). Its own value rather than a
// borrow of 5s: 7s is distinct from the scope re-check, the wait throttle floor and the supersede re-ask, and a
// test keeps all four apart. Since issue #737 every deferral records its reason (`defer-write.mjs`), and the
// distinct instants stay the evidence for a reader older than that record, and for a job whose record could not
// be written. Short, because a local model run is often short too.
// Fixed, where the scope re-check backs off (issue #1074 kept it so): nothing wakes a delayed job when a slot frees,
// so every second added to the delay is a freed slot left idle for that second, and a delay that doubled would pass
// the wait gate's 30s floor at its third step, the floor that tells a polled wait deferral from this one by its
// instant (INT-WAIT-PROFILES-CONTRACT). What the scope's backoff also cured, a log line per wake, is cured here by the
// episode alone (`noteWaitEpisode` in `makeProcessor`): one line when the wait starts, one when the job holds its slots.
export const ENDPOINT_BUSY_RECHECK_MS = 7_000;

// How long a job waits before re-asking whether a target's holder is still alive (issue #230). Reached only
// when the liveness probe could not answer, which is a redis or queue fault rather than a normal state, so
// this is a short retry rather than a cadence: the job is deciding nothing and holding nothing while it
// waits, and the fault it is waiting out is usually seconds long.
export const SUPERSEDE_RECHECK_MS = 15_000;

// A thrown subscription prepare's code, as a token the retry message may name (issue #1180): `job_failed` logs that
// message alone, and it said only "could not be prepared", so a provider 429 on the usage read (the adapter's
// `auth-usage-unavailable`) and a Valkey fault read alike. A code is named when it is a record-reason token or an
// errno-shaped one (`ECONNRESET`, `EAI_AGAIN`: capitals and underscores only), and never the error's own words, which
// can name a host, a path or a credential.
const ERRNO_CODE_RE = /^E[A-Z_]{1,31}$/;
const preparedCodeNote = (cause) => {
	const code = cause?.code;
	return typeof code === "string" && (RECORD_REASON_RE.test(code) || ERRNO_CODE_RE.test(code)) ? ` (${code})` : "";
};

// The one key the check lease counts under. A single global counter rather than one per profile: what it
// bounds is this worker's wall-clock spent answering questions, and that is shared whatever is being asked.
const WAIT_CHECK_KEY = "wait-check";

// How many consecutive lease denials one job absorbs before the deployment is told its checking capacity is
// short. Logged ONCE per run of denials rather than per wake: an alarm that repeats every re-check is the
// always-on amber this project rejects elsewhere, and the operator only needs telling once per episode.
const THROTTLE_ALARM = 5;

// The floor under a throttled or aborted re-ask. Its own constant rather than a borrow of
// SUPERSEDE_RECHECK_MS, which documents an unrelated concern. Deliberately none of the scope re-check's
// delays (5s, 10s and 20s, SCOPE_BUSY_RECHECK_MS up to SCOPE_BUSY_RECHECK_MAX_MS): INT-WAIT-PROFILES-CONTRACT
// has wait deferrals distinguishable from scope deferrals by wake instant. That holds for this floor, which a
// test pins apart; the re-ask above it is a quarter of the backoff plus jitter and can itself come to 20s (20s to
// 22s at an 80s interval). The defer record (`defer-write.mjs`, issue #737) says why a job sits in the delayed
// set; the instants remain the evidence for a reader older than it and for a record that could not be written.
const THROTTLE_FLOOR_MS = 11_000;

/**
 * How long a container gets to actually die after the abort's `docker stop` before the worker stops waiting.
 *
 * `docker stop -t 5` is SIGTERM then an unignorable SIGKILL five seconds later, so a reachable daemon ends
 * the container well inside this. The margin is for the daemon being slow, not for the container being
 * stubborn -- a container cannot outlive SIGKILL.
 *
 * Since issue #1104 the attempt kills its own CLI child 10 s after the abort (run-container.mjs `RUN_CLIENT_KILL_MS`),
 * and that child's close path then ends the attempt: the live publisher's finish (bounded at 3 s plus 5 s) and the
 * teardown, whose runtime steps are bounded after a kill (`TEARDOWN_STEP_AFTER_KILL_MS`, two of 2.5 s for a job
 * network), 23 s at the very most. This is the last resort behind that path, for a step that cannot be bounded, so it
 * comes after all of it, at 25 s; and it ends 5 s before the worker's shutdown bound (`CONSUMER_SHUTDOWN_MS` and the
 * units' `TimeoutStopSec=30`), so a shutdown during a wedge records its jobs before the service manager's SIGKILL. A
 * test pins that order. Its result says nothing of a kill, so a stop that reaches it is classified as every stop was
 * before that issue.
 */
export const ABORT_GRACE_MS = 25_000;

/**
 * The longest `boundAfterAbort` waits for its give-up hook (the host budget hold, and since issue #644 the live
 * publisher's finish, itself bounded at 3 s plus 5 s) before it resolves anyway: a hook that hangs must not undo the
 * bound this function exists for.
 */
const GIVE_UP_FINISH_MS = 10_000;
/** Issue #1856: how long somebody who pressed Approve on a proposed change is taken to look at what comes of it. */
const CHANGE_WATCHED_MS = 60_000;
/** The waits for a plan with nothing left to give: what is said of the other logins, and when its group's hours turn, goes with these (issue #1778). */
const LOGIN_FULL_WAITS = Object.freeze(["subscription-quota", "subscription-reserve"]);

/**
 * Resolve `run` normally, but stop waiting once the abort has fired and the grace has passed.
 *
 * See the call site for why this exists. Returns the same `{ code: 137, aborted: true }` shape a killed
 * container produces, so nothing downstream needs to know the difference -- the processor's abort
 * classification, the run record and the refund all behave exactly as they do for a stop that worked.
 */
function boundAfterAbort(run, signal, job, log, graceMs = ABORT_GRACE_MS, onStopDidNotTake = () => {}) {
	if (!signal) return run;
	return new Promise((resolve, reject) => {
		let timer = null;
		let settled = false;
		const done = (fn) => (v) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			fn(v);
		};
		const onAbort = () => {
			timer = setTimeout(() => {
				if (settled) return;
				settled = true;
				log("stop_did_not_take", { job: job.id, graceMs });
				// Issue #596, phase 2: the container may still run, so its host budget hold must outlive this job. Issue
				// #644: the hook also ends the attempt's live publisher, and is awaited (bounded) BEFORE this resolves,
				// because the processor removes the job directory the publisher's last read needs once it has the result.
				let wait = null;
				Promise.race([
					Promise.resolve()
						.then(onStopDidNotTake)
						.catch(() => {}),
					new Promise((done) => {
						wait = setTimeout(done, GIVE_UP_FINISH_MS);
						wait.unref?.();
					}),
				])
					.finally(() => clearTimeout(wait))
					.then(() => resolve({ code: 137, aborted: true, turns: null, tokens: null, session: null, usage: null, context: null, exitReason: null }));
			}, graceMs);
			// A boot-blocking handle is not wanted here: the worker should be able to exit if everything else
			// has finished, and this timer only matters while a job is still in flight.
			timer.unref?.();
		};
		if (signal.aborted) onAbort();
		else signal.addEventListener("abort", onAbort, { once: true });
		run.then(done(resolve), done(reject));
	});
}

/**
 * Build the BullMQ processor.
 *
 * It MUST declare exactly three parameters (job, token, signal). BullMQ only allocates an
 * AbortController when `processor.length >= 3` (it inspects the function's arity at construction),
 * so dropping the unused `token` would silently disable BOTH the 30-minute timeout and the shutdown
 * abort -- with no error. A test asserts the arity precisely because the failure is silent.
 *
 * Dependencies are injected so this is testable without a live queue: `cancelJob` (fired by the
 * timeout), `stopContainer` (fired by the abort, and INJECTED so the venue that built the container is
 * the one that stops it), and the orchestration deps.
 *
 * Once per job, before runJob, it resolves the runtime-settings overlay via `getSettings`
 * (INT-CONFIG-OVERLAY-CONTRACT). A present-but-invalid overlay resolves to a POLICY refusal RETURNED
 * (never thrown), so BullMQ marks the job completed without a retry (CONST-RETRY-INFRA-ONLY). A valid
 * overlay fills the effective `provider`/`model`/`maxTurns`/`dailyCap`/`weeklyCap`/`monthlyCap`/`softHoldPct`
 * under `job.data > overlay > env` precedence and re-binds the worker slot count via `applyConcurrency`.
 * The overlay changes which values the spend caps take, never when they are checked -- reserveBudget still
 * runs inside runJob against the freshly passed caps (CONST-BUDGET-BEFORE-TOKENS).
 *
 * The read happens once per pickup, right after the scope gate and before the model endpoint gate (issue #503),
 * because that gate needs the effective provider and model, which the overlay can supply. One more read sits at the
 * processor's head (issue #761) and asks only whether a newer pi-dispatch wrote the file; every value a job runs with
 * still comes from the pickup's read.
 */
/** A job's endpoint set, in a module of its own kind since issue #1325 so a reader asks the same one; still exported here. */
export { mainModelEndpoints };

/** The effective job, in its own module since issue #1145 so the console can ask the model role step it feeds; still exported here. */
export { effectiveJobOf };

/**
 * The secrets resolver bound to one job start (REQ-TRIGGER-SECRETS): its abort `signal` and this job-start's overlay
 * profile table, which only this scope owns. Issue #967: the processor's own options (the declared main credential's
 * name) pass through UNDER the two bound here, spread first, so nothing the processor hands down can replace either.
 */
export function boundSecretsResolver(resolve, { signal, overlayProfiles }) {
	return (job, options = {}) => resolve(job, { ...options, signal, overlayProfiles });
}

/**
 * The jobs this host runs right now (issue #599, phase 2): one entry per PICKUP that holds a slot, `{ id, project, memMiB,
 * cpuCenti, at }`, `at` its admission instant in millis (the record's `startedAt`). The registry beat publishes it
 * (`jobs`, live-jobs.mjs), and the capacity report counts each as busy until its record exists.
 *
 * It works WITHOUT a host budget, which is why it is not the budget's ledger: the ledger exists only when a budget is
 * set. Keyed by a per-pickup number, not the job id, so a second pickup of the same id (a stalled job handed back while
 * the first still runs here) can never remove the first's entry. Process memory, `makeInFlight`'s reason: it counts
 * this process's own pickups, and a restart that loses it has no pickup left to count.
 *
 * An entry is added where the job is admitted (`startedAt`, `capacity`) and removed only by `releaseAllHolds`, the one
 * release every exit goes through, so it cannot outlive its pickup. An ORPHAN (the container's stop did not take) is
 * removed like any other exit: the processor is done with it, and only the host budget keeps watching its container,
 * so the beat flags orphans from the budget's ledger alone. Without a budget nothing watches such a container, and the
 * list says only what this process still runs.
 */
export function makeRunningJobs() {
	const entries = new Map();
	let next = 0;
	return {
		/** Adds one pickup's entry; returns its key. Total: it never throws, so the admission block may call it. */
		add(entry) {
			next += 1;
			entries.set(next, { ...entry });
			return next;
		},
		/** Update only this pickup: a retry with the same job id has a different key. */
		update(key, patch) {
			const entry = entries.get(key);
			if (entry) entries.set(key, { ...entry, ...patch });
		},
		/** Removes one pickup's entry; true only the first time. */
		remove(key) {
			return entries.delete(key);
		},
		/** Copies, never the live map. */
		list: () => [...entries.values()].map((e) => ({ ...e })),
		size: () => entries.size,
	};
}

// A free pre-pickup refusal needs its own project snapshot, before settlement can await a live configuration edit.
// It never enters pickup, whose one snapshot must stay after lost-lock checks and immediately before pause gates.
/**
 * Issue #1298: how a waiting job's model is chosen and the one model a subscription wait held, for the wait's record
 * (`strategy`, `models`), where no selection walk named its candidates: a fixed model, a role's candidate, or the drawn
 * or listed model a subscription check stopped. Null fields where the job names no model.
 */
function modelWaitOf(effective, blocker, freeAt = null, chosen = null) {
	const strategy = effective?.modelSelection !== undefined ? "random" : effective?.fallbackModels !== undefined ? "failover" : effective?.roleChoice ? "role" : "fixed";
	// The model a selection chose (`chosen`), else the one the job names.
	const ref = typeof chosen === "string" ? chosen : typeof effective?.provider === "string" && typeof effective?.model === "string" ? `${effective.provider}/${effective.model}` : null;
	return { strategy, models: ref === null ? null : [{ ref, blocker, freeAt: Number.isSafeInteger(freeAt) ? freeAt : null }] };
}

function makeBeforePickupRecorder({ projects, settleSteerBeforePickup, recordRun, now }) {
	// `named` is the project a reference's own record names (issue #1358), where the job itself can be matched with none.
	const projectFor = (job, named = null) => {
		const rows = projects();
		return named !== null && rows?.some((row) => row.id === named) ? named : projectOf(job.data, rows);
	};
	// The one way a job answered before the pickup is given its project, for its record and (issue #1501) its waits.
	return Object.assign(async (job, boundary, named = null) => {
		const project = projectFor(job, named);
		const result = { ...boundary, budgetReserved: false };
		await settleSteerBeforePickup({ job, result });
		await recordRun({ job, result, project, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
		return result;
	}, { projectFor });
}

/** The identity a wait coalesces on: the job's semantic id and the trigger that matched, or null for a job with none. */
function waitDedupIdOf(job) {
	const index = job.data?.trigger?.matched?.index;
	return job.deduplicationId ? `${job.deduplicationId}#${Number.isInteger(index) ? index : "?"}` : null;
}

/**
 * When a person confirmed this run on the console, or null (issue #1602): Run again and a fork carry the delivery id the console mints for
 * one (`console-` and 16 hex digits, admin/src/job-actions.mjs `consoleDeliveryId`), which no forge sends. A recovery is no new request.
 */
function confirmedAtOf(job) {
	const delivery = job.data?.trigger?.deliveryId;
	if (typeof delivery !== "string" || !/^console-[a-f0-9]{16}$/.test(delivery) || job.data.recoveryOf !== undefined) return null;
	return Number.isSafeInteger(job.timestamp) ? job.timestamp : null;
}

/** The model of a job that has one alone, where another agent can run it too, or null: who had its work is marked (issue #1869), as it is for a list and a pool. */
const sharedModelOf = (job) => { const ref = `${job?.provider}/${job?.model}`; return agentsOfProvider(job?.provider).length > 1 && typeof job.model === "string" && splitModelEntry(ref) !== null ? ref : null; };
/** Whether a try's record, one this build can read, says that no container of it started and nothing was held for it. */
const triedInVain = (record) => recordReadable(record) && record.reason === "container-never-started" && record.budgetReserved === false && record.exitCode === null;

export function makeProcessor({ cancelJob, stopContainer, containerName = (job) => jobContainerName(job.id), redis, getSettings, readModelRoles = () => ({}), readModelPools = () => ({}), readModelAgents = () => ({}), findAgent = (data) => data?.agent, talkAgent = () => null, hostBudget = null, abortGraceMs = ABORT_GRACE_MS, applyConcurrency = () => {}, pauseUntil = () => null, pauseHold = null, pauseWindowsNewer = () => false, triggersNewer = () => false, scopedLimits = () => [], projects = () => [], jobSizeEnv = {}, allocation = null, inFlight = makeInFlight(), hostBound = null, checkLease = null, scopeLease = null, findLocks = () => ({ locks: [] }), findTriggerSize = () => ({}), lockStore = null, lockKeeper = null, lockWaitMaxMs = () => LOCK_WAIT_MAX_DEFAULT_MS, endpointSlots = makeInFlight(), endpointLease = null, modelEndpoints = null, privateEndpoints = null, overlayModels = () => null, endpointSetFor = mainModelEndpoints, deps, recordRun = () => {}, settledRecord = null, previousRecord = null, timeoutMs = JOB_TIMEOUT_MS, jobLimits = () => ({}), claimRefreshMs = CLAIM_REFRESH_MS, minuteMs = 60_000, cancelPollMs = 2_000, cancelStopBoundMs = CANCEL_STOP_BOUND_MS, shuttingDown = () => false, hostName = "", multiHost = false, now = () => Date.now(), leaveSlot = null, leftSlotWaits = () => {}, wakesHeld = () => false, waitState = makeWaitState({ redis, now }), afterMaxMs = () => WAIT_AFTER_MAX_DEFAULT_MS, deferredStartMaxMs = () => DEFERRED_START_MAX_DEFAULT_MS, checkSlots = makeInFlight(), checkSlotCount = () => 1, checkTimeoutMs = () => 10_000, concurrencyNow = () => 3, intervalMs = () => WAIT_INTERVAL_FLOOR_MS * 2, maxWaitMs = () => 24 * 3600 * 1000, maxChecks = () => 96, maxFaults = () => 5, random = Math.random, cpus = availableParallelism, runningJobs = makeRunningJobs(), valkeyTag = null, waitEpisodes = makeWaitEpisodes(), release = PACKAGE_VERSION }) {
	// The lost-lock gate's rejection lines, said ONCE per job id, stall count and attempt. The gate runs before every
	// deferral (pause window, wait, scope or endpoint busy), and BullMQ never resets a job's stall count, so a stalled
	// scheduled job whose record is refused meets the gate again on every deferred pickup: a 30-minute scope-busy hold
	// is about 100 of them. The verdict cannot change between them (same record, same attempt), so one line says it.
	// Bounded, oldest out first, so a long-lived worker holds at most REJECTED_SEEN_MAX keys.
	const rejectedSeen = new Set();
	// Issue #1610: the trigger sizes that could not be read, said ONCE per job (or, with no triggers file at all, once: that is
	// every job's answer on such a host), for the gate's reason above: a job that waits is picked up again every few seconds.
	const sizeSkipsSaid = new Set();
	const firstSizeSkip = (reason, jobId) => {
		const key = reason === "triggers-missing" ? reason : `${reason}:${jobId}`;
		if (sizeSkipsSaid.has(key)) return false;
		sizeSkipsSaid.add(key);
		if (sizeSkipsSaid.size > REJECTED_SEEN_MAX) sizeSkipsSaid.delete(sizeSkipsSaid.values().next().value);
		return true;
	};
	// WAITING (issue #1023 for a busy scope; issue #1074 for a busy model endpoint, a busy private endpoint and the host
	// budget), two maps. They are the WORKER's (`makeWaitEpisodes`): `createWorker` builds them once and every processor
	// of the worker reads and writes the same two, so a scope has one cadence whichever queue its waiters came from.
	// `scopeBusy`: what is waited for (a slot's key or a fleet lease's, `busyKey`) to `{ key, since, last, waiters }`.
	// `since` is the first deferral on that scope while it had no entry, and the re-check backs off from it, the same
	// for every job waiting there. `last` is the newest deferral on it. The cadence starts over three ways: a job takes
	// the scope through this worker (the jobs behind the new holder start again at the short re-check), the last job
	// remembered waiting for it is gone, or nobody has been deferred on it for SCOPE_BUSY_QUIET_MS. The third is for the
	// waiter this worker remembers and will never see again: a fleet lease is taken on other hosts too, where this
	// worker sees no take, and the job another host ran stays remembered here until the bound drops it. A quiet scope's
	// entry is REPLACED, not emptied: a job remembered on the old one that does come back (a pause window held it, or
	// the worker had no free slot) moves to the new one and goes on with its episode.
	// `waits`: gate (WAIT_EPISODE_GATES), queue and job id (`waitKey`) to `{ timestamp, deferrals, waitedMs, busy,
	// cause }`, from the first deferral that gate gave the job until the job gets through it holding what it guards
	// (every scope slot it needs, every endpoint slot, every private endpoint slot, its room in the budget). It is what
	// makes a wait ONE episode in the log, the gate's line at its first deferral and its `_ended` line when the job gets
	// through, where every wake used to say a line. The gate is in the key because the gates are passed in order and
	// each can hold the job up: a job that waited for its scope and then waits for its endpoint is in two waits, and one
	// entry for both took the endpoint's first deferral for the scope wait going on, and said nothing. The queue is in
	// the key because a job id is only unique within its queue. `waitedMs` adds up the delays that gate gave this job,
	// so a pause window or another gate that held it meanwhile is not in it. `timestamp` is the job's own (BullMQ's
	// creation time): a job added again under an id whose earlier job was removed while it waited is another job, and
	// starts its own episode. `busy` is the `scopeBusy` entry a scope wait last waited on, counted there once (null at
	// the other gates). `cause` is what an endpoint or budget wait is waiting for (the endpoint, the budget's `why`): a
	// wait whose cause changes says its first line again, since the line it said no longer says why the job waits (a
	// budget wait that starts `workspace-unseeded` and goes on for `memory`). A scope wait has none and is said once.
	// Process memory, as the slot count itself is and for its reason (DES-SCOPED-LIMITS-AND-FOLDER-MUTEX, "Why the count
	// is process memory": one worker per daemon, so one process sees every pickup of a host's jobs), and because nothing
	// decides on it: it shapes the scope's delay and the log lines. A restart forgets it; the scopes then start over at
	// the short re-check and a waiting job says its first line again.
	// Bounded: `waits` holds at most WAIT_EPISODES_MAX waits over the worker's queues and gates, the one deferred longest
	// ago dropped first (a job can end where this worker never sees it: cancelled or removed while delayed, or run by
	// another host), and `scopeBusy` holds no entry without a remembered waiter, so it can hold no more entries than
	// that.
	const { waits, scopeBusy } = waitEpisodes;
	const askTimes = makeAskTimes({ redis, now });
	const busyKey = (where, key) => `${where}\u0000${key}`;
	const waitKey = (gate, job) => `${gate}\u0000${job.queueName ?? QUEUE}\u0000${job.id}`;
	// One job fewer waits on `busy`; the entry goes with its last one. By identity: an entry a take removed or a quiet
	// spell replaced may have a successor under the same key, which is not this one.
	const leaveBusy = (busy) => {
		if (!busy) return;
		busy.waiters -= 1;
		if (busy.waiters <= 0 && scopeBusy.get(busy.key) === busy) scopeBusy.delete(busy.key);
	};
	/** Forget a remembered wait (by its `waitKey`), and return it (null where nothing was). */
	const forgetWait = (key) => {
		const wait = waits.get(key) ?? null;
		if (wait === null) return null;
		waits.delete(key);
		leaveBusy(wait.busy);
		return wait;
	};
	/**
	 * The job's wait at `gate` as it stands before this deferral, not counted yet: `{ key, wait, first }`. A new one where
	 * nothing is remembered, or where what is remembered under this id is an earlier job's (another `timestamp`), which
	 * is dropped first.
	 */
	const waitAt = (gate, job) => {
		const key = waitKey(gate, job);
		const wait = waits.get(key);
		if (wait && wait.timestamp === job.timestamp) return { key, wait, first: false };
		if (wait) forgetWait(key);
		return { key, wait: { timestamp: job.timestamp, deferrals: 0, waitedMs: 0, busy: null, cause: null }, first: true };
	};
	/** Count one deferral of `delayMs` into a wait `waitAt` gave, set again so that it is the newest: the bound drops the oldest. */
	const countWait = ({ key, wait }, delayMs) => {
		wait.deferrals += 1;
		wait.waitedMs += delayMs;
		waits.delete(key);
		waits.set(key, wait);
		if (waits.size > WAIT_EPISODES_MAX) forgetWait(waits.keys().next().value);
	};
	/**
	 * One deferral by the endpoint, private endpoint or budget gate (issue #1074), counted into the job's wait there:
	 * `event` with `fields` is logged at the wait's first deferral, and again only when its `cause` changes, never at a
	 * wake that changed nothing. The delay is the caller's and stays fixed (ENDPOINT_BUSY_RECHECK_MS and
	 * BUDGET_RECHECK_MS say why neither backs off). The scope gates count through `deferScope`, which also sets the delay.
	 */
	const noteWaitEpisode = (gate, job, event, fields, { delayMs, cause }) => {
		const at = waitAt(gate, job);
		const say = at.first || at.wait.cause !== cause;
		at.wait.cause = cause;
		countWait(at, delayMs);
		if (say) deps?.log?.(event, fields);
	};
	/**
	 * The job got through `gate` holding what it guards, so a wait it had there is over: `event` says it ONCE, with what
	 * the lines per wake used to add up to (`{ jobId, kind, waitedMs, deferrals }`). The entry goes first, so a later wait
	 * of the same job at that gate (a later gate can defer it and give these holds back) is an episode of its own; one
	 * left under this id by an earlier job says nothing. Every caller holds slots here and no `try` around it gives them
	 * back, so a logger that throws must not get past this line.
	 */
	const endWaitEpisode = (gate, job, event) => {
		const wait = forgetWait(waitKey(gate, job));
		if (wait === null || wait.timestamp !== job.timestamp) return;
		try {
			deps?.log?.(event, { jobId: job.id, kind: job.data?.kind === "local" ? "local" : "forge", waitedMs: wait.waitedMs, deferrals: wait.deferrals });
		} catch {
			// The line is lost; the job goes on.
		}
	};
	// Watch producer refusals finish before pickup and cannot carry a steering session.
	const recordWatchOutcome = recordRun;
	// A free boundary refusal happens before pickup creates a keeper or takes a host slot. Its existing inbox and
	// held replies still need a final close before the record, just as every terminal path inside pickup does.
	const settleSteerBeforePickup = async ({ job, result }) => {
		let held = null;
		if (job.data?.awaitInput === true && typeof deps?.settleHeld === "function") {
			try { held = await deps.settleHeld({ job, result, afterTake: false }); } catch {}
		}
		if (job.data?.steer !== true) return;
		const steered = await settleInbox({ redis, job, result, log: deps?.log ?? (() => {}), lateContext: { heldResumed: Number(held?.resumed) > 0 }, ...(typeof deps?.onLateForge === "function" ? { onLateForge: deps.onLateForge } : {}), messagesTtlMs: deps?.messagesTtlMs ?? null });
		if (steered) result.steered = steered;
	};
	/** The runtime of either draft a person asks for (task-draft-runtime.mjs, fix-draft-runtime.mjs). */
	const draftsOf = (data) => (isFixDraft(data) ? deps?.fixDrafts : deps?.taskDrafts) ?? null;
	const recordBeforePickup = makeBeforePickupRecorder({ projects, settleSteerBeforePickup, recordRun, now });
	// THE ONE DEFERRAL (issue #737, `defer-write.mjs`): every gate below that puts the job back on the delayed set goes
	// through `deferTo`, which records the gate's reason in `defer:job:<id>` (bounded, fail-open) and then makes the move
	// and the `DelayedError` throw the gates always made; `noteRetry` records an infrastructure retry's backoff before its
	// throw. Built once per processor, so its log episode (one line per outage, not per wake) spans every job it defers.
	// The job lifecycle feed (issue #1136, `lifecycle-feed.mjs`), when the wiring hands one in: `deferTo` writes every
	// deferral's line, the pickup below the first-pickup `admitted` and every attempt's `started`. It never throws.
	const lifecycleFeed = deps?.lifecycleFeed ?? null;
	const { deferTo, putBack, noteRetry } = makeDeferTo({ redis, DelayedError, now, hostName, release, log: (event, fields) => deps?.log?.(event, fields), feed: lifecycleFeed });
	/**
	 * Issue #1501: a job that only answers a question (`answersOnly`), through the processor's question step alone, with what
	 * the pickup hands that step: its queue id, when it was queued, its queue, Valkey, when the answer came and the attempt's
	 * comment. Its record is written the way a refusal before the pickup's is (`recordBeforePickup`), with no slot, size or
	 * limits, since it holds none. Like the other references answered before the pickup (a council, a draft), a throw records
	 * nothing: a report whose item another job holds waits as it does at the pickup (`item-busy`), a newer record waits for
	 * this host's upgrade, a store or queue that does not answer is retried by the queue, and anything else is a bug that must
	 * not retry forever. Its waits name its project, as the pickup's named it, from the same read as its record. `step` is `councilSaid` for a
	 * person's word on what a council settled (issue #1241), which answers null for every job that is no such word.
	 */
	const answerOnly = async (job, token, said, step = runJob) => {
		let result;
		try {
			result = await step(job.data, {
				...deps,
				queueJobId: String(job.id),
				...(Number.isSafeInteger(job.timestamp) ? { queuedAt: job.timestamp } : {}),
				...(typeof job.queueName === "string" ? { queueName: job.queueName } : {}),
				redis,
				// When the answer came, for the council the question was put to (issue #1240), as the pickup hands it.
				replyReceivedAt: Number.isSafeInteger(job.data?.replyReceivedAt) && job.data.replyReceivedAt >= 0 ? job.data.replyReceivedAt : Number.isSafeInteger(job.timestamp) ? job.timestamp : null,
				...(said.comment ? { comment: said.comment } : {}),
				// Issue #1508: an answer starts no container, so it puts no working marker on, but it asks at its end whether one
				// kept for another job can come off; a stopping worker does not wait for that (the shutdown's bound is the
				// record's), as for a run. A seam that throws reads as stopping.
				workingShuttingDown: () => {
					try {
						return shuttingDown() === true;
					} catch {
						return true;
					}
				},
			});
		} catch (error) {
			const project = recordBeforePickup.projectFor(job);
			if (error?.itemBusyHold === true) {
				deps?.log?.("todo_report_hold", { jobId: job.id, delayMs: FOLLOW_UP_HOLD_RECHECK_MS });
				await deferTo(job, token, now() + FOLLOW_UP_HOLD_RECHECK_MS, "item-busy", { project });
			}
			if (error?.newerRelease === true) {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: typeof error.what === "string" ? error.what : null, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { project, ...newerOf(typeof error.what === "string" ? error.what : null) });
			}
			if (error instanceof InfraRetry) {
				await noteRetry(job, { project });
				throw error;
			}
			throw new UnrecoverableError(error?.message ?? String(error));
		}
		return result === null ? null : recordBeforePickup(job, result);
	};
	// Issue #1298: the pause gate's judgement with the window that decides it (`pauseHoldOf`, pause-windows.mjs). A wiring
	// that hands only `pauseUntil` (a bare test, an older caller) still pauses, and its records name no window.
	const pauseHoldNow = typeof pauseHold === "function"
		? pauseHold
		: (data, at) => {
			const until = pauseUntil(data, at);
			return Number.isFinite(until) ? { until, window: null } : null;
		};
	// The lost-lock gate's replays (issue #969): the first attempt already ran the refusal net before its completion was
	// refused, so a replayed refusal must not post its sentence a second time. Issue #1136: nor its `ended` line, which
	// the record it replays wrote; `lifecycleEnded` tells the completed listener so.
	const settledReplays = new WeakSet();
	const settledReplay = (job, result) => {
		settledReplays.add(result);
		try {
			deps?.lifecycleEnded?.(job);
		} catch {
			// The feed's bookkeeping never stops a replay.
		}
		return result;
	};
	const firstRejection = (key) => {
		if (rejectedSeen.has(key)) return false;
		rejectedSeen.add(key);
		if (rejectedSeen.size > REJECTED_SEEN_MAX) rejectedSeen.delete(rejectedSeen.values().next().value);
		return true;
	};
	// THE HOST BUDGET'S WAITER BOOKKEEPING (issue #596, phase 2), in ONE place around the whole pickup rather than at each
	// exit: a job the budget deferred keeps its waiter (and so its hold); a job another gate deferred (a pause window, a
	// wait, a full scope, a busy endpoint) keeps its waiter SUSPENDED, so it holds no room it could not use; a job that
	// ended any other way (it ran, it was refused, it failed) is no waiter at all. Listing this per exit is how one of
	// the many deferral sites would come to leave a live hold behind.
	// `said` is this attempt's counted comment adapter (refusal-net.mjs): every comment the attempt posts goes through it, so
	// the refusal net in `processor` below knows whether the item was already told why.
	const pickup = async (job, token, signal, budgetState, said = attemptComment(deps?.comment)) => {
		// THE LOST-LOCK GATE, first because it is free and because it can only ever stop a run (CONST-RETRY-INFRA-ONLY).
		// BullMQ hands a job to the processor again after its stall check took it back. That happens to a job whose
		// processor FINISHED when Valkey was unreachable for longer than the lock renewal window: the record was
		// written, the completion was refused ("Missing lock"), and the job stayed active without a lock. A plain job
		// then carries a deferred failure and never reaches here (start.mjs's failed listener handles it), but a
		// scheduled job is moved back to wait and would run again, PAID, with its second record overwriting the
		// first. So a job that has stalled (`stalledCounter > 0`) and whose record says this same attempt finished
		// without failing ends as that record says, without a container. `budgetReserved` is the record's own: the
		// completed listener then pages exactly when it would have for the first finish, which never reached it.
		// No record (a worker that died mid-run, a lookup fault) keeps today's path: the job runs, and the stall
		// guard bounds how often.
		if (Number(job.stalledCounter) > 0 && typeof settledRecord === "function") {
			const attempt = (Number.isInteger(job.attemptsMade) && job.attemptsMade >= 0 ? job.attemptsMade : 0) + 1;
			// A record found and refused is said, with its fixed reason, because the job then RUNS again (paid).
			const onReject = (reason, source) => {
				if (firstRejection(`${job.id}\u0000${job.stalledCounter}\u0000${attempt}\u0000${source}`)) deps?.log?.("job_lost_lock_record_rejected", { jobId: job.id, reason, source });
			};
			// Issue #1592: a failure of this kind ends its job for good. Its tools ran, so it is no more started again than a completion is.
			const record = await settledRecord(job.id, { attempt, since: job.timestamp, onReject, failedEnds: [...ENDED_AFTER_TOOLS] });
			if (record) {
				// A record a NEWER pi-dispatch wrote (issue #761) settles the attempt by its stable core, as `recordVerdict`
				// judged it, and is replayed by that core alone: its `reason`, `exitCode`, `turns`, `tokens` and
				// `budgetReserved` may mean something this build does not know, and the completed listener pages and logs on
				// them. So the job ends as the record's outcome with every other field null: `pagesAsPolicy` needs a reason
				// it knows and so pages nobody, and the `job_completed` line names the outcome alone.
				if (!recordReadable(record)) {
					deps?.log?.("job_lost_lock_after_completion", { jobId: job.id, outcome: record.outcome });
					return settledReplay(job, { outcome: record.outcome, reason: null, exitCode: null, turns: null, tokens: null, budgetReserved: null });
				}
				deps?.log?.("job_lost_lock_after_completion", { jobId: job.id, outcome: record.outcome, ...(record.reason ? { reason: record.reason } : {}) });
				return settledReplay(job, { outcome: record.outcome, reason: record.reason ?? null, exitCode: record.exitCode ?? null, turns: record.turns ?? null, tokens: record.tokens ?? null, budgetReserved: record.budgetReserved ?? null });
			}
		}

		if (job.data?.worker !== undefined && job.data.worker !== hostName) return recordBeforePickup(job, { outcome: "policy", reason: "local-event-wrong-worker" });
		if (job.data?.localEvent) {
			if (!deps.localEventRuntime) return recordBeforePickup(job, { outcome: "policy", reason: "local-event-unavailable" });
			let admission;
			try { admission = await deps.localEventRuntime.check(job); }
			catch { throw new InfraRetry("local event authority could not be read", { reason: "container-never-started" }); }
			if (admission.newer) await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { newer: "local-event" });
			if (admission.untilMs) await deferTo(job, token, admission.untilMs, "local-event-debounce", {});
			if (!admission.ok) return recordBeforePickup(job, admission);
		}

		// THE RUN'S INBOX AT ITS FINAL OUTCOME (issue #646, inbox-settle.mjs). A steer-armed job's inbox is closed, and what
		// became of its messages counted, IMMEDIATELY BEFORE EVERY RECORD WRITE in this function, so the record's `steered`
		// is the inbox's final word and a message can no longer be pushed into a run whose outcome is being written. ONE
		// helper, called on the line before each `recordRun`/`recordAfterGate` (a bolt in steer-settle.test.mjs refuses a
		// record site without it), which itself decides whether the outcome is final: an InfraRetry with attempts left and
		// a #645 recovery handoff leave the inbox open for the next attempt. It decorates the result (or the error) with
		// `steered` and the attempt's `steerSkipped`, which the record rebuilds; never throws, and a non-steer job costs
		// nothing. `steerRan` is what this attempt's runContainer said about steering (null before any container).
		let steerRan = null;
		// Issue #712: this attempt's named live-transcript skip (runContainer's `liveSkipped`), null before any container.
		// Carried onto the result here, at the one call every record site makes (the bolt above holds them to it), rather
		// than at each of the processor's return statements, so no record site can be given it and another not.
		let liveRan = null;
		// Issue #712: the OpenShell venues' policy facts (runContainer's `openshell`, backend-openshell.mjs), carried the same
		// way and for the same reason; the record rebuilds them (run-history.mjs `recordedOpenshell`), so nothing is trusted here.
		let openshellRan = null;
		// Issue #920: what the attempt's /artifacts folder left (artifacts.mjs), carried onto the result for the record.
		let artifactsRan = null;
		// Issue #1147: what the running job's egress check did (runContainer's `egressProxy`), carried the same way; the record
		// rebuilds it (run-history.mjs `recordedEgressProxy`).
		let egressProxyRan = null;
		let selectedEffective = null;
		let randomSelection = null;
		let providerFailureRan = null;
		// Issue #1106: the provider's own message beside a provider error this attempt's runner reported, as runContainer
		// redacted and bounded it, for the record's `providerMessage`. Null before any container.
		let providerMessageRan = null;
		let modelRolesRan = null;
		// Issue #1605: what the run record says of the job's logins, once a container starts on them or where an earlier attempt did.
		// Up here because `carryLiveSkip` reads it at every end, one before any login was looked at too.
		let loginsRan = null;
		// Issue #1847: the helpers this attempt went without, `[{ model, why, at? }]`, for its record.
		let helpersMissing = [];
		// Whether this job's own pin was written by this attempt: its record then no longer says that the logins it names are only those it would have used.
		let loginsPinned = false;
		// Issue #1843: what the run took from each limit of another agent's plan, in percent, where both answers could be had.
		let planUsedRan = null;
		const carryLiveSkip = (target) => {
			if (target === null || typeof target !== "object") return;
			try {
				if (liveRan !== null && target.liveSkipped === undefined) target.liveSkipped = liveRan;
				if (openshellRan !== null && target.openshell === undefined) target.openshell = openshellRan;
				if (artifactsRan !== null && target.artifacts === undefined) target.artifacts = artifactsRan;
				if (egressProxyRan !== null && target.egressProxy === undefined) target.egressProxy = egressProxyRan;
				if (selectedEffective?.modelRole) target.modelRole = selectedEffective.modelRole;
				// Issue #1233: which candidate each role took here, until now only in the worker's log (`model_roles_chosen`).
				if (selectedEffective?.roleChoice) target.roleChoice = selectedEffective.roleChoice;
				if (selectedEffective?.modelRole) { target.provider = selectedEffective.provider; target.model = selectedEffective.model; }
				if (selectedEffective?.modelWhy) { target.modelWhy = selectedEffective.modelWhy; target.provider = selectedEffective.provider; target.model = selectedEffective.model; }
				if (selectedEffective?.modelSelectionInfo) target.modelSelectionInfo = selectedEffective.modelSelectionInfo;
				if (randomSelection) job[MODEL_SELECTION_FINISH] = { attempt: randomSelection.attempt, revision: randomSelection.revision };
				if (loginsRan?.length) target.logins = loginsRan;
				if (recordedMissingHelpers(helpersMissing)) target.helpersMissing = recordedMissingHelpers(helpersMissing);
				if (loginsRan?.length && loginSource?.own !== true && !loginsPinned) target.loginsIdle = true;
				if (providerFailureRan) target.providerFailure = providerFailureRan;
				if (providerMessageRan) target.providerMessage = providerMessageRan;
				if (modelRolesRan) target.modelRoles = modelRolesRan;
				// Every attempt replaces the same record. Carry intervention fallback and uncertainty from the
				// prior attempt, or a later cold start would erase the only proof of an earlier resumed answer.
				// Only from a record this build can read (issue #761): a newer one's touches are outside its stable core and
				// may mean something else, and this attempt's record would present them as this build's own. And only from
				// this job's own previous attempt's record (`priorAttemptRecord` passed `recordOfThisJob` at the pickup's
				// read, issue #811): an older job's interventions under a reused id are not this run's.
				const prior = recordReadable(priorAttemptRecord) ? priorAttemptRecord : null;
				const planUsed = planUsedWith(prior?.planUsed, planUsedRan);
				if (planUsed !== null) Object.assign(target, { planUsed }, planUsedAgent(prior) === null ? {} : { planUsedBy: planUsedAgent(prior) });
				if (prior?.touchLineageSkipped === "source-unavailable") target.touchLineageSkipped = "source-unavailable";
				const touches = [...(Array.isArray(prior?.touches) ? prior.touches : []), ...(Array.isArray(target.touches) ? target.touches : [])].map(cleanTouch).filter(Boolean);
				if (touches.length) target.touches = [...new Map(touches.map((event) => [event.id, event])).values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).slice(0, 16);
			} catch {}
		};
		const settleSteer = async ({ result = null, error = null } = {}) => {
			const held = await settleHeldReplies({ result, error });
			carryLiveSkip(result ?? error);
			if (job.data?.steer !== true) return;
			// Issue #638: a run both steer-armed and awaitInput can end parked with a held reply AND a late steer message.
			// Only one of them becomes the resumed job: the held reply, settled first, and the late messages are then
			// answered (`heldResumed`), never a second job for the same parked run.
			const steered = await settleInbox({ redis, job, result, error, log: deps?.log ?? (() => {}), lateContext: { heldResumed: Number(held?.resumed) > 0 || Number(heldTaken?.resumed) > 0 || heldTaken?.taken === "other" }, ...(typeof deps?.onLateForge === "function" ? { onLateForge: deps.onLateForge } : {}), messagesTtlMs: deps?.messagesTtlMs ?? null });
			const skipped = typeof steerRan?.steerSkipped === "string" ? steerRan.steerSkipped : null;
			const target = result ?? error;
			if (target === null || typeof target !== "object") return;
			try {
				if (steered) target.steered = steered;
				if (skipped !== null) target.steerSkipped = skipped;
			} catch {}
		};

		// HELD REPLIES AT THE SAME FINAL OUTCOME (issue #638, held-settle.mjs), called first by `settleSteer` so that every
		// record site the bolt above holds to the steer settle settles an awaitInput run's held replies too: one call per
		// site, so no site can be given one and not the other. At a final outcome the keeper stops BEFORE the close, so no
		// refresh in flight can put the run back on its target after the close removed it. `deps.settleHeld` is start.mjs's
		// `makeHeldSettle`; unwired, nothing is held and nothing is settled. Never throws.
		let awaitKeeper = null;
		// What the park's take started (issue #638 review, H1: the take runs INSIDE the park sequence, before this settle),
		// kept so the steer settle can tell its late messages a held reply already became the resumed job.
		let heldTaken = null;
		// Whether the take ran at all: the backstop settle then only drops (a take whose close failed already answered).
		let heldTakeRan = false;
		const takeHeldReplies = async () => {
			if (!holdsReplies(job.data) || typeof deps?.takeHeld !== "function") return null;
			heldTakeRan = true;
			await awaitKeeper?.stop();
			heldTaken = await deps.takeHeld({ job });
			return heldTaken;
		};
		const settleHeldReplies = async ({ result = null, error = null } = {}) => {
			if (job.data?.awaitInput !== true) return;
			try {
				if (!isFinalOutcome({ job, result, error })) return;
				await awaitKeeper?.stop();
				if (typeof deps?.settleHeld === "function") return await deps.settleHeld({ job, result, error, afterTake: heldTakeRan });
			} catch {}
			return null;
		};

		// THE EARLIER ATTEMPTS' SLOT TIME (issue #599): a retry, or a pickup after a stall, writes its record over the one
		// before it (one file and one mirror key per job id), so that record is read NOW, before anything here can replace
		// it, and its slot interval (with the ones it carried) rides every record this pickup writes (`earlier`). Only on
		// such a pickup, so a first attempt reads nothing; bounded by the reader, and a fault reads as none.
		// The record counts only when it is THIS job's previous attempt's (`recordOfThisJob`, the rule the lost-lock checks
		// share; issue #811): ids are reused (a lost queue, a hand redelivery), and a record an older job left under the
		// same id would hand this job that job's slot time (`earlier`), its interventions (the touches), and a
		// never-started verdict the failover retry would start over from the primary on (`retryNeverStarted`). The
		// previous attempt is `attemptsMade` after a failure, which BullMQ counts, or this pickup's own number,
		// `attemptsMade + 1`, after a stall, which it does not (a scheduled job's stall puts it back to wait with only its
		// `stalledCounter` raised). Both are kept, the higher winning, rather than one chosen from `stalledCounter`:
		// BullMQ never lowers that count, so a job that stalled once and later failed would look for the stalled
		// attempt's number, miss its own failed record, and a failover retry with no model attempt key would then be
		// refused `model-failover-no-candidate` (a comment, the refusal net's since issue #969, a used-up delivery, a
		// disarmed one-shot). What that leaves: a stall that wrote no record leaves the attempt before it to answer, which is
		// still this job's own.
		// Each side (this host's file, the fleet's copy) is held to the rule BEFORE the higher attempt is kept
		// (`previousRecord`'s `keep`), so a stale record at a higher attempt cannot hide this job's own on the other side,
		// and the answer is judged again after, so a reader that ignores `keep` cannot hand the stale record back. The count
		// is read as `buildRecord` reads it for the record's own `attempt`, so the two cannot disagree.
		const attemptsBefore = Number.isInteger(job.attemptsMade) && job.attemptsMade >= 0 ? job.attemptsMade : 0;
		const ownPrior = (record) => [attemptsBefore, attemptsBefore + 1].some((attempt) => recordOfThisJob(record, { jobId: job.id, attempt, since: job.timestamp }));
		let earlier = null;
		let priorAttemptRecord = null;
		if (typeof previousRecord === "function" && ((Number.isInteger(job.attemptsMade) && job.attemptsMade > 0) || Number(job.stalledCounter) > 0)) {
			try {
				const read = await previousRecord(job.id, { keep: ownPrior });
				priorAttemptRecord = ownPrior(read) ? read : null;
				earlier = earlierFrom(priorAttemptRecord);
			} catch {
				priorAttemptRecord = null;
				earlier = null;
			}
		}

		// Scoped pause windows (REQ-SCOPED-PAUSE-WINDOWS): if this job's folder/repo is inside an active pause
		// window, DEFER it to the window end via BullMQ's delayed set -- the job keeps its identity/dedup and
		// auto-resumes when re-picked. This is FIRST of the deferral gates, before the kill timer, the settings read, and
		// the budget reservation, so a deferred job arms no timer, reserves no slot, and spends nothing
		// (CONST-BUDGET-BEFORE-TOKENS). `deferTo` records the reason, then moves the job with the worker's `token` and
		// throws the `DelayedError` by which BullMQ learns the job was deferred (worker.js recognises it) rather than
		// completed or failed; the `> now + 1s` guard keeps a boundary tick from busy-deferring.
		// One clock snapshot for both the window lookup and the guard, so they cannot disagree across the
		// call (and a test can inject a fixed clock). `now` defaults to the real wall clock in production.
		const nowMs = now();
		// The job's project (issue #499, INT-PROJECTS-FILE-CONTRACT), resolved ONCE here from one read of the projects ref
		// (an in-memory ref, so the read is free), and for the limits snapshot's reason below: the gate, the ledger and the
		// record agree for this attempt, whatever an operator does to projects.json mid-run. A retry or a deferral is a new
		// pickup and resolves again. Above the pause gate since issue #737, so every deferral's record names it, the pause
		// window's included. Every record from the never-fits check on carries it (the refusal there by hand, every one
		// past the wait gate through `recordAfterGate`); the wait gate's refusals carry none and are resolved from the live
		// ref (start.mjs). An id or null, never a name.
		const pickupProjects = projects();
		const grouping = job.data?.purpose === "zero-touch-grouping" ? job.data.questionGrouping : null;
		const sourceProject = grouping?.project;
		// The classifier has an empty internal workspace, so folder membership would bill it to "other".
		// Its private runtime resolved the source's historical project; reject a deleted binding before any
		// reserve instead of silently charging another project's allowance.
		if (grouping && (sourceProject !== null && (!isProjectId(sourceProject) || !pickupProjects.some((row) => row.id === sourceProject)))) {
			const result = { outcome: "policy", reason: "question-group-config-changed", budgetReserved: false };
			await settleSteer({ result });
			await recordRun({ job, result, startedAt: new Date(nowMs).toISOString(), endedAt: new Date(nowMs).toISOString(), project: null });
			return result;
		}
		// Issue #1358: a draft of a task runs on no folder either. It is judged as a job on the repository it reads: its project, the
		// pause windows, and what the repository's and the project's rows still have. No slot of either holds it: a person waits.
		const judged = draftRepository(job.data) ?? job.data;
		// Issue #1240: a council runs on no folder, and its project is the asking run's: the project's caps, its share and its
		// slots hold a council as they hold that run, and the record is the project's. Read off the runtime's own resolve.
		const project = grouping ? sourceProject : isCouncil(job.data) ? (pickupProjects.some((row) => row.id === job.data.council?.project) ? job.data.council.project : null) : projectOf(judged, pickupProjects);
		// Issue #1683: the job's data with the shared pool it names as that pool stands now (`resolveModelPool`), read anew at each ask and never
		// kept with the job. A review runs in no folder: a project's version of its pool is the reviewed repository's.
		// Which logins may pay for it is that project's to say as well (issue #1778).
		const loginProject = isMergeReview(job.data) ? projectOf(reviewedRepository(job.data), pickupProjects) : project;
		// The same of the projects as they are later. A grouping and a council name their project themselves, so only that it is still there can change.
		const loginProjectIn = (rows) => isMergeReview(job.data) ? projectOf(reviewedRepository(job.data), rows) : grouping ? project : isCouncil(job.data) ? (rows.some((row) => row.id === project) ? project : null) : projectOf(judged, rows);
		const poolNow = () => resolveModelPool(job.data, namedPoolOf(job.data?.modelSelection) === null ? {} : readModelPools(), loginProject);
		// BullMQ marks this pickup active before entering here. The canary takes its exclusive
		// lease before proving all active lists empty, so either side of that race sees the other.
		if (await deps?.canaryBusy?.()) await deferTo(job, token, nowMs + SCOPE_BUSY_RECHECK_MS, "canary", { project });
		// Issue #761: the pause windows file on disk was written by a newer pi-dispatch. The windows the gate below reads
		// are the LAST GOOD ones, and the newer file may pause this very job (a field this build would drop narrows when
		// a window applies), so judging it by them would run a job the operator paused. Every job waits for this host's
		// upgrade or a readable file instead, right before the pause gate and so before every hold and spend.
		if (pauseWindowsNewer() === true) {
			deps?.log?.("newer_release_hold", { jobId: job.id, what: "the pause windows file", delayMs: NEWER_RELEASE_RECHECK_MS });
			await deferTo(job, token, nowMs + NEWER_RELEASE_RECHECK_MS, "newer-release", { project, ...newerOf("the pause windows file") });
		}
		const held = pauseHoldNow(judged, nowMs);
		// Issue #1298: the record names the window, and a change of the file wakes the job (`releasePausedJobs`, start.mjs).
		if (pauseHolds(held, nowMs)) {
			// Issue #1604: a council and a merge review are given up some hours after they were asked. Those hours start when the window
			// ends, so its end is kept with the job. A mark that was not written leaves the clock as it was, and never stops the wait.
			if (heldByEverything(judged)) await Promise.resolve().then(() => deps?.pauseMarks?.mark(job.id, held.until)).catch(() => deps?.log?.("pause_mark_failed", { jobId: job.id }));
			await deferTo(job, token, held.until, "pause-window", { project, window: held.window });
		}
		if (heldByEverything(judged)) await Promise.resolve().then(() => deps?.pauseMarks?.started?.(job.id)).catch(() => deps?.log?.("pause_mark_failed", { jobId: job.id }));
		// Issue #1580 (DES-ONE-FAULT-ONE-REQUEST): a fault stopped several runs, and this job uses all that those had in common. Asked here with what
		// is known before its model is chosen, and once more after that. Nothing is held, spent or refused yet, so a cancel, a pause window and
		// every gate below judge it again each time it comes back. An injected `faults` that cannot tell answers null, and the job goes on.
		let faultFacts = deps?.faults?.facts(job) ?? null;
		const faultNamed = ({ fault }) => ({ project, fault: fault.id, faultCause: fault.cause });
		const heldByFault = faultFacts === null ? null : await deps.faults.holds(job, faultFacts);
		if (heldByFault) await deferTo(job, token, heldByFault.until, "fault", faultNamed(heldByFault));
		// EVERY END PAST HERE IS TOLD, by one of these two and before anything that an end does: an end that is not told is a fault nobody counts,
		// and a try nobody hears of. They answer the end with `faultWait` on it where a fault stopped the run and it goes back in line: then
		// nothing that an end does is done. `lastTry` false is an attempt that the queue runs again. The one of a try is its answer all the same:
		// it is not run again, or a try would be two paid runs.
		const resultToFaults = async (result, { startedAt, endedAt }) => {
			const back = faultFacts === null ? null : await deps.faults.ended({ job, result, startedAt, endedAt, facts: faultFacts, providerSaid: providerMessageRan });
			return back ? { ...result, faultWait: back } : result;
		};
		const errorToFaults = async (error, { startedAt, lastTry }) => {
			if (faultFacts === null || !(lastTry || error.hostWait || deps.faults.isTry(job))) return;
			const back = await deps.faults.ended({ job, error, startedAt, endedAt: new Date().toISOString(), facts: faultFacts, waits: Boolean(error.hostWait), providerSaid: providerMessageRan });
			if (!back) return;
			error.faultWait = back;
			if (!lastTry) job.discard();
		};

		// The limits snapshot and the size, read here, right after the pause gate and ABOVE the wait gate, so the
		// never-fits check below can refuse a size before a job waits (issue #596, gate round 1 of phase 2).
		const limits = scopedLimits();
		// THE JOB'S SIZE (issue #596, `job-size.mjs`), resolved ONCE here from the same limits snapshot and pickup project
		// every gate below reads: what the job's trigger sets in this host's own live triggers file (`findTriggerSize`, issue
		// #1610), else the project row's memory and CPUs, else the deployment's PI_JOB_MEMORY and PI_JOB_CPUS
		// (`jobSizeEnv`, validated at boot), else 4g and 2. It reaches the container as an ARGUMENT (runJob's `jobSize`,
		// then `runContainer`'s `size`), never through `job.data`, so nothing queued can choose its own size, and every
		// record below carries it beside the project. A wait, a retry and a job put back are each a new pickup, so an edit
		// of the file reaches the jobs already in line; a sandbox paused at a question keeps the size it started at.
		const triggerSize = await findTriggerSize(job.data);
		if (triggerSize.skipped !== undefined && firstSizeSkip(triggerSize.skipped, job.id)) deps?.log?.("trigger_size_skipped", { jobId: job.id, reason: triggerSize.skipped });
		const size = resolveJobSize({ project, limits, env: jobSizeEnv, trigger: triggerSize });

		// THE NEVER-FITS CHECK (issue #596, phase 2, DES-HOST-BUDGET), right after the size and ABOVE the wait gate (gate
		// round 1): a size that can never start here is known now, and a job must not hold for a day on a wait and
		// THEN be told so (the wait gate's own determinate-refusals-then-holds rule). Nothing is held yet, so nothing is
		// given back.
		//
		// A job that can run on NO OTHER HOST is refused: a size larger than this host's budget, or than its project's
		// `hostShare` of it, is a determinate POLICY refusal, RETURNED before anything is spent (CONST-BUDGET-BEFORE-TOKENS,
		// CONST-RETRY-INFRA-ONLY): `job-size-exceeds-host` or `job-size-exceeds-share`. The log line and the record name
		// both sizes; the forge comment names neither (an issue author can act on neither). Two such jobs: one on THIS
		// HOST'S OWN QUEUE (`pi-jobs@<name>`), and EVERY job on a worker with no host queue (`multiHost` false, no
		// `PI_WORKER_NAME`): there the shared queue is this host's alone in all but name, since no other host that
		// declared a fleet drains it, and deferring a never-fits job there (gate round 2 of phase 2) re-asked it
		// every 60 s forever with no record, which is the silent no-op this project refuses.
		//
		// A job on the SHARED queue of a MULTI-HOST worker is NEVER refused for its size, local or forge: another
		// host draining the queue may have a larger budget, or give the project a larger share of it. It is deferred for
		// `NEVER_FITS_RECHECK_MS` with a named line carrying both sizes, and doctor names a project that fits no live
		// host. There used to be a fleet refusal after two registry reads agreed that no live host fits, and the registry
		// cannot carry that verdict: a host's row is deleted while it restarts (a clean stop) or expires after a crash, and a
		// read whose HGETALL times out drops a row, so a job a restarting host would have run was refused for good.
		if (hostBudget) {
			await hostBudget.ready;
			const misfit = hostBudget.neverFits(size, project, limits);
			if (misfit !== null) {
				const budgetNow = hostBudget.current();
				const share = hostBudget.shareOf(project, limits);
				const sizeFields = { memMiB: size.memMiB, cpuCenti: size.cpuCenti, budgetMemMiB: budgetNow.memMiB, budgetCpuCenti: budgetNow.cpuCenti, hostShare: share };
				if (!multiHost || (job.queueName ?? QUEUE) !== QUEUE) {
					const reason = `job-size-exceeds-${misfit}`;
					deps?.log?.(reason.replaceAll("-", "_"), { jobId: job.id, project, ...sizeFields });
					if (said.comment) await Promise.resolve(said.comment(job.data, SIZE_REFUSAL_COMMENTS[reason])).catch(() => {});
					const at = new Date(now()).toISOString();
					const result = { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false, hostBudget: { memMiB: budgetNow.memMiB, cpuCenti: budgetNow.cpuCenti, hostShare: share } };
					// Above the wait gate, so through the recorder's own arguments rather than the bound one below it: the
					// same pickup project and size, by hand once.
					await settleSteer({ result });
					recordRun({ job, result, startedAt: at, endedAt: new Date().toISOString(), project, size, earlier });
					return result;
				}
				deps?.log?.("job_size_never_fits_here_deferred", { jobId: job.id, project, misfit, delayMs: NEVER_FITS_RECHECK_MS, ...sizeFields });
				// Issue #1338: the record says the job's size and what it does not fit, so a page can say "needs 8 GiB of memory;
				// this host's job budget is 4 GiB" and point at the size, the share or another host.
				// Issue #1605: and the login a person chose for it, where no other machine keeps that one, so none can take the job.
				const askedNow = await Promise.resolve().then(poolNow).then((pooled) => pooled.data ?? job.data, () => job.data);
				const connection = (await deps?.onlyLoginHere?.(job, effectiveJobOf(askedNow, await Promise.resolve().then(getSettings).catch(() => null) ?? {}, deps?.allowedModels ?? null), { project: loginProject })) ?? null;
				await deferTo(job, token, nowMs + NEVER_FITS_RECHECK_MS, "size-never-fits", { project, memMiB: size.memMiB, cpuCenti: size.cpuCenti, ...(misfitOf(size, budgetNow, share) ?? {}), ...(connection === null ? {} : { connection }) });
			}
		}

		// The wait gate (issue #230, REQ-WAIT-FOR). THIRD: after the pause gate, because a paused job must
		// not burn a wait evaluation any more than it burns a scope re-check, and BEFORE the scope acquire,
		// because a job that is going to sit until tomorrow morning must not hold the folder mutex while it
		// does. Strictly above the `try` for the two reasons the gates below it document.
		//
		// The order WITHIN the gate is determinate-refusals-then-holds, which is CONST-BUDGET-BEFORE-TOKENS'
		// shape applied to time rather than to money: a condition this deployment can never answer must be
		// refused now, not after a day of waiting.
		//
		// On throwing above the `try`: an exception here escapes into BullMQ's normal failed-attempt handling,
		// which is WANTED for `moveToDelayed` (the scope gate below gives the argument: a transient rejection
		// must stay a transient failure rather than becoming a permanent one) and unwanted everywhere else. So
		// the state and comment seams fail open by construction, and `recordRun` is relied on not to throw --
		// its writer swallows fs errors by contract, which is the same reliance the settings-overlay refusal
		// below already makes.
		// Issue #1126: an undated LABEL job while a dated hold waits on its item and flow. That is a forge re-firing the job
		// rule on a label change (Forgejo's `label_updated` on a removal, the poller's labels as they are now), and running
		// it would turn the removal of a date label, a cancel, into "run now". So it ends `deferred-start-pending` with a
		// record and no comment, and wakes the hold, which reads the item and ends or holds on as the item now says. Free
		// (one read of the item's index), before anything is held or spent. To run now instead, the date label comes off,
		// the hold leaves the console's In line, and then the job label goes on again (docs/wait-for.md).
		// Issue #1309 part 4: when this job was asked for, as far as it knows alone (its queue time, or a later Start now), and
		// the one way it ends because another live job carries its request: that time, and every time a request joined THIS
		// job, go to the other one first (ask-time.mjs), so a job whose item closed is judged by the newest of them. False
		// when it cannot be joined: the other one is ending without starting, or Valkey did not answer. Then nothing is
		// decided, as for a holder that could not be checked, and the next pickup asks again. A job on no item joins as it
		// always did: nothing is ever dropped there.
		let askedAt = Number.isSafeInteger(job.timestamp) ? job.timestamp : null;
		const joinTo = async (holders, untilMs = null) => {
			if (!isOnItem(job.data)) return true;
			try {
				return await askTimes.join({ jobId: job.id, holders: [holders].flat(), askedAt, untilMs });
			} catch (error) {
				deps?.log?.("ask_time_unwritten", { jobId: job.id, code: typeof error?.code === "string" ? error.code : "error" });
				return false;
			}
		};
		if (undatedLabelJob(job.data)) {
			const holds = await pendingDatedHolds(job, { waitState, deps });
			// A hold that already ended because its labels went counts too, when this job was queued before that moment: a
			// re-fire an earlier gate deferred while the wake ended the hold (deferred-gate.mjs `queuedBeforeDatedEnd`).
			const late = holds.length === 0 && await queuedBeforeDatedEnd(job, { waitState });
			if (holds.length > 0 || late) {
				if (holds.length > 0) {
					const dates = await Promise.all(holds.map(async (hold) => (await waitState.datedHolder(hold.key))?.atMs ?? 0));
					if (!(await joinTo(holds.map((hold) => hold.jobId), Math.max(...dates)))) await deferTo(job, token, nowMs + SUPERSEDE_RECHECK_MS, "wait-supersede", { project, holder: holds[0].jobId });
				}
				await promoteHeldDated(holds, { deps, waitState });
				deps?.log?.("deferred_start_pending", { jobId: job.id, held: holds.length, ...(late ? { endedBefore: true } : {}) });
				const at = new Date(now()).toISOString();
				const result = { outcome: "policy", reason: "deferred-start-pending", exitCode: null, turns: null, tokens: null, budgetReserved: false };
				await settleSteer({ result });
				recordRun({ job, result, startedAt: at, endedAt: new Date().toISOString(), earlier });
				return result;
			}
		}

		// Issue #1336: what a person's Start now skipped on this pickup (`{ skipped, by }`), for the run record, or null.
		let startedNow = null;
		if (waitArmed(job.data)) {
			// The supersede identity: the queue's semantic key PLUS the trigger that produced this job.
			// The semantic key alone is `repo<sep>number:flow`, which two DIFFERENT triggers on one target and
			// flow legitimately share -- a label rule that waits a day and a comment rule that waits a minute
			// would coalesce, and the second would be refused with a message claiming they wait on "the same
			// conditions" when they do not. Adding the raw trigger index makes the key mean one intent.
			const dedupId = waitDedupIdOf(job);
			const refuseWait = async (reason, logEvent, fields, sentence) => {
				// The INJECTED clock, like both gates above: a record whose timestamps ignore the test clock
				// is a record no test of this gate can assert about.
				const at = new Date(now()).toISOString();
				await waitState.release(job.id, { dedupId });
				deps?.log?.(logEvent, { jobId: job.id, ...fields });
				// The comment names the FIELD and the operator's own words for the condition, never a
				// resolver path or a vault topology -- `secret-profile-unknown` sets that rule.
				if (sentence && said.comment) await Promise.resolve(said.comment(job.data, sentence)).catch(() => {});
				const result = { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false };
				await settleSteer({ result });
				recordRun({ job, result, startedAt: at, endedAt: new Date().toISOString(), earlier, ...(startedNow ? { startedNow } : {}) });
				return result;
			};

			// Issue #1336: a person's Start now (`wait:start:<id>`, the console's): the date, or the wait check, this pickup
			// treats as cleared. Read once, here, and never taken (wait-state.mjs). Every free refusal below still applies, and
			// so does every gate after this one (slots, limits, the budget, the models). Optional-called: an injected wait
			// state written before it existed reads none.
			const startNow = (await waitState.startNowOf?.(job.id)) ?? null;
			// Issue #1309: pressing it asks for the job again, at that moment.
			if (Number.isSafeInteger(startNow?.atMs)) {
				askedAt = Math.max(askedAt ?? 0, startNow.atMs);
				// Kept with the job too: the mark lives a day, and a lock or a quota can hold the job for longer.
				if (isOnItem(job.data)) await askTimes.note(job.id, startNow.atMs).catch(() => {});
			}
			// This job ends since `holder` waits, or waited, for both: its request goes to that job first (`joinTo`).
			const supersededBy = async (holder, fields, sentence) => {
				if (!(await joinTo(holder, afterMs(job.data)))) await deferTo(job, token, nowMs + SUPERSEDE_RECHECK_MS, "wait-supersede", { project, holder });
				return await refuseWait("wait-superseded", "wait_superseded", fields, sentence);
			};

			// EVERY condition must be one this worker understands, checked before anything else. The loader
			// refuses an unknown condition, but the loader is a DIFFERENT PROCESS: `job.data.waitFor` arrives
			// over Redis from the receiver, and this whole feature exists because receiver-worker version
			// skew is real. `makeCheckWaitSkew` closes the backward direction (the file has conditions the
			// job arrived without); this closes the forward one (a newer receiver enqueues a condition shape
			// this worker cannot read). Without it the gate would fall through, log `wait_cleared`, and run
			// the job -- asserting in the log that conditions cleared which it never evaluated, which is the
			// same undetectable paid run the backward check exists to stop.
			// A sibling that was held on this same target may already have cleared it. Checked FIRST, because
			// it is free and determinate, and because the window it closes is one no lease can: two jobs
			// holding through an outage that outlives their leases would each wake, find no holder, and run.
			// Only for the trigger's own `run.waitFor` (issue #1126): a job armed by its date alone has a lease of its own and
			// no sibling that cleared its conditions, so a re-request with the same, now past, date runs rather than being told
			// another delivery already finished waiting on conditions it never had.
			const conditionsArmed = Array.isArray(job.data?.waitFor) && job.data.waitFor.length > 0;
			// Issue #1602: one whose own conditions cleared, and that a later gate put back in line, is ended by no other job's mark or
			// lease. Its conditions are asked again all the same, as they always were. Optional-called, as `startNowOf` is.
			const clearedBefore = conditionsArmed && (await waitState.hasCleared?.(job.id, job.timestamp)) === true;
			if (dedupId && conditionsArmed && !clearedBefore) {
				// Issue #1602: a run a person confirmed after that is no sibling: it asked for conditions of its own, and meets them below.
				const satisfiedBy = await waitState.satisfiedBy(dedupId, { confirmedAt: confirmedAtOf(job) });
				if (satisfiedBy && satisfiedBy !== job.id) {
					return await supersededBy(satisfiedBy, { satisfiedBy }, "Another delivery for this target already finished waiting on the same conditions. Not run.");
				}
			}

			const unreadable = unreadableConditions(job.data);
			if (unreadable.length > 0) {
				// Its OWN token, not `wait-skew`. Both are version skew, and the REMEDIES are opposites --
				// upgrade the receiver there, upgrade the worker here -- so one token in a durable record
				// would tell an operator that something is out of step and not which way to move.
				return await refuseWait("wait-unreadable", "refused_wait_unreadable", { conditions: unreadable.length }, `Refused: this job carries ${unreadable.length} wait condition${unreadable.length === 1 ? "" : "s"} this worker cannot read, so it cannot honour them. The worker is older than the service that enqueued this job. Not run.`);
			}

			// A `profile` condition needs a checker, and with none wired NOTHING can answer it. Refused rather
			// than ignored: a wait the deployment cannot perform must not read as a wait that passed.
			const profiles = waitProfileNames(job.data);
			// Declared-ness is a table lookup, so it belongs with the other free refusals rather than inside
			// the check. Without it here, `[{after: "<tomorrow>"}, {profile: "typo"}]` holds for a day and
			// THEN refuses -- which is the exact sentence the ordering rule above promises will not happen.
			const undeclared = deps?.waitProfileDeclared ? profiles.find((name) => !deps.waitProfileDeclared(name)) : undefined;
			if (undeclared !== undefined) {
				return await refuseWait("wait-profile-unknown", "wait_profile_unknown", { profile: undeclared }, `Waiting on \`${undeclared}\` is not something this deployment can answer: no such wait profile is declared here. Not run.`);
			}
			if (profiles.length > 0 && !deps?.checkWait) {
				return await refuseWait("wait-profile-unknown", "wait_profile_unknown", { profile: profiles[0] }, `Waiting on \`${profiles[0]}\` is not something this deployment can answer. Not run.`);
			}

			const holdUntil = afterMs(job.data); // named apart from the pause gate's `until` above, which it would otherwise shadow
			// An instant further out than the ceiling is refused at FIRST pickup rather than held toward:
			// holding for a month to then refuse tells the operator nothing they could not have been told now.
			if (holdUntil !== null && holdUntil - nowMs > afterMaxMs()) {
				return await refuseWait("wait-after-beyond-max", "wait_after_beyond_max", { delayMs: holdUntil - nowMs }, `The \`after\` instant is further out than this deployment allows a job to wait. Not run.`);
			}

			// Issue #1126: the requester's own date (deferred-gate.mjs), after the trigger's determinate refusals and before
			// its holds. It holds until the later of its date and the trigger's `after`, each held to its own ceiling, reads
			// the item again when it wakes, and returns here only once the job may go on (or with the result it ended with).
			// The trigger's tiers below then run as they always have: a past `after` falls through, a profile is checked.
			const skipDate = startNow?.skip === "date" && job.data?.deferredStart !== undefined && job.data?.deferredStart !== null;
			if (skipDate) {
				startedNow = { skipped: "date", by: startNow.by };
				deps?.log?.("wait_started_now", { jobId: job.id, skipped: "date" });
			}
			const dated = await deferredStartGate({ job, token, nowMs, project, holdUntil, waitState, deps, deferTo, end: refuseWait, maxMs: deferredStartMaxMs, supersedeRecheckMs: SUPERSEDE_RECHECK_MS, target: targetFor(job.data?.kind, job.data), label: waitLabel(job.data), queueName: QUEUE, startedNow: skipDate, joinTo });
			if (dated !== null) return dated;

			// The pause gate's boundary guard, for its reason: a tick landing on the instant must run rather
			// than busy-defer to a moment already past.
			if (afterHolds(holdUntil, nowMs)) {
				// `isJobLive` is what stops a vanished holder's lease becoming a tombstone that refuses this
				// target for the rest of the hold. Optional: an unwired probe means the holder cannot be
				// checked, which ADMITS and says so -- one duplicate run beats one dropped delivery, which is
				// `OQ-027`'s call ("one wasted vault read beats one dropped job") on this feature's terms.
				const claim = await waitState.claim(job.id, { dedupId, untilMs: holdUntil, isLive: deps?.isJobLive, ownQueue: ownQueueOf(job) });
				if (claim.heldBy) {
					// Another delivery for this same target and flow is already holding. Both would clear
					// together and both would be paid, which is the accumulation the acceptance forbids.
					return await supersededBy(claim.heldBy, { heldBy: claim.heldBy }, "Another delivery for this target is already waiting on the same conditions. Not run.");
				}
				if (claim.retry) {
					// The holder could not be checked. Holding anyway would put two jobs on one target and pay
					// for both; refusing would drop a delivery over a holder that may be gone. So decide
					// nothing: re-defer briefly and ask again once the probe can answer.
					deps?.log?.("wait_supersede_unverified", { jobId: job.id, heldBy: claim.holder ?? null, delayMs: SUPERSEDE_RECHECK_MS });
					// Held all the same: the one that goes first of the two then says so (`markSatisfied`), and the other ends. Without a hold
					// it said nothing, and a holder whose machine was busy at its instant ran, and was paid, after it (issue #1737).
					await waitState.hold(job.id, { dedupId, target: targetFor(job.data?.kind, job.data), label: waitLabel(job.data), untilMs: holdUntil, afterMs: holdUntil, ownQueue: ownQueueOf(job) });
					await deferTo(job, token, nowMs + SUPERSEDE_RECHECK_MS, "wait-supersede", { project, holder: claim.holder });
				}
				if (claim.tookOverFrom) deps?.log?.("wait_lease_taken_over", { jobId: job.id, from: claim.tookOverFrom });
				await waitState.hold(job.id, { dedupId, target: targetFor(job.data?.kind, job.data), label: waitLabel(job.data), untilMs: holdUntil, afterMs: holdUntil, ownQueue: ownQueueOf(job) });
				deps?.log?.("wait_deferred", { jobId: job.id, until: new Date(holdUntil).toISOString(), label: waitLabel(job.data) });
				await deferTo(job, token, holdUntil, "wait-after", { project });
			}

			// Issue #1336: a person's Start now that skips the check. The job goes on as if every profile had answered go, and
			// clears as such below (a sibling held on this target then finds it satisfied), without running a check.
			const skipCheck = profiles.length > 0 && startNow?.skip === "check";
			if (skipCheck) {
				startedNow = { skipped: "check", by: startNow.by };
				deps?.log?.("wait_started_now", { jobId: job.id, skipped: "check", profiles: profiles.length });
			}

			// TIER 2: the polled conditions. Last, because it is the only part of this gate that spawns a
			// process -- the free refusals above it are free, and the free hold above it is free.
			if (profiles.length > 0 && !skipCheck) {
				const held = (await waitState.heldForMs(job.id)) ?? 0;
				const counted = await waitState.counters(job.id);

				// One check at a time, process-wide, and never the worker's last free slot. This is the bound
				// that keeps a wait from starving the paid work it is waiting for: slots x timeout is the most
				// wall-clock a worker can spend answering questions instead of running jobs. Computed against
				// the LIVE concurrency rather than the boot value, because the overlay can lower it.
				const slots = Math.min(checkSlotCount(), Math.max(1, concurrencyNow() - 1));
				if (!checkSlots.tryAcquire(WAIT_CHECK_KEY, slots)) {
					// Denials are counted, and a run of them is the ONE symptom the capacity bound has. The
					// lease deliberately caps how much wall-clock this worker spends checking; being at that
					// cap constantly means demand exceeds it, which the issue's own economics say arrives
					// silently -- paid jobs starve behind checks that spend nothing and nothing says why.
					const denials = await waitState.noteThrottle(job.id, { denied: true });
					if (denials === THROTTLE_ALARM) deps?.log?.("wait_capacity_exceeded", { jobId: job.id, denials, slots, hint: "raise PI_WAIT_CHECK_SLOTS or PI_CONCURRENCY, lengthen PI_WAIT_INTERVAL_MS, or hold fewer jobs" });
					// A starved job still needs a CLOCK and a CEILING, or the lease turns into the very
					// starvation it exists to bound: without this the hold is stamped only on a wake that won
					// the lease, so a job that never wins one has no `since`, never reaches the maximum, and
					// re-wakes forever with no record and no bound. There is no deciding check to run first
					// here -- that is the whole condition -- so the bound applies directly.
					await waitState.hold(job.id, { dedupId, target: targetFor(job.data?.kind, job.data), label: waitLabel(job.data), untilMs: nowMs + maxWaitMs(), afterMs: holdUntil, ownQueue: ownQueueOf(job) });
					if (held >= maxWaitMs()) {
						return await refuseWait("wait-expired", "wait_expired", { reason: "max-wait-unchecked", denials, heldForMs: held }, `Gave up waiting: this deployment could not run the check often enough to answer within the maximum wait. Not run.`);
					}
					// Denied. Re-ask at a fraction of the cadence rather than the full backoff (which would
					// turn one lost coin-flip into a fifteen-minute penalty) or a flat few seconds (which at
					// scale is a herd). Jittered, so a fleet of denied jobs does not return together.
					const wait = Math.max(THROTTLE_FLOOR_MS, Math.floor(waitBackoffMs(intervalMs(), held) / 4));
					const delay = wait + Math.floor(wait * 0.1 * random());
					deps?.log?.("wait_check_throttled", { jobId: job.id, delayMs: delay, slots });
					await deferTo(job, token, nowMs + delay, "wait-throttled", { project });
				}

				// Declared outside the try below because the branches AFTER it read both.
				let verdict = null;
				let checked = null;
				// A SECOND LAYER BENEATH THE FIRST, never a replacement (issue #57). The in-process map above
				// stays exactly as it was and remains the correct per-host duty-cycle bound -- slots x timeout
				// is the most wall-clock THIS worker spends answering questions instead of running jobs. What it
				// cannot bound is the fleet: a held job's wakes land on any host, so `PI_WAIT_CHECK_SLOTS`
				// silently multiplied by host count, and the one symptom the bound has gets QUIETER as you
				// scale out, because multiplication produces fewer denials per host.
				//
				// Null when no peer could exist, so a single-host deployment issues no command at all.
				let fleetSlot = null;
				if (checkLease) {
					// The TTL is DERIVED from what the lease actually guards: the gate holds it across every profile
					// in turn, each bounded by `PI_WAIT_CHECK_TIMEOUT_MS`, so it is one timeout per PROFILE plus one
					// for the overhead between them. Deriving it from the SLOT COUNT instead -- an unrelated
					// quantity -- made a three-profile job at the shipped defaults hold 30s against a 20s lease,
					// so the slot expired mid-check and another host took it while this one was still using it.
					fleetSlot = await checkLease.acquire(job.id, { slots: checkSlotCount(), ttlMs: (profiles.length + 1) * checkTimeoutMs() });
					if (!fleetSlot) {
						// The same outcome as a local denial and the same remedy, so the same cadence and the same
						// event -- with one conditional field, which is what keeps an unarmed deployment's log line
						// byte-identical.
						checkSlots.release(WAIT_CHECK_KEY);
						const denials = await waitState.noteThrottle(job.id, { denied: true });
						if (denials === THROTTLE_ALARM) deps?.log?.("wait_capacity_exceeded", { jobId: job.id, denials, slots: checkSlotCount(), where: "fleet", hint: "raise PI_WAIT_CHECK_SLOTS or PI_CONCURRENCY, lengthen PI_WAIT_INTERVAL_MS, or hold fewer jobs" });
						await waitState.hold(job.id, { dedupId, target: targetFor(job.data?.kind, job.data), label: waitLabel(job.data), untilMs: nowMs + maxWaitMs(), afterMs: holdUntil, ownQueue: ownQueueOf(job) });
						const wait = Math.max(THROTTLE_FLOOR_MS, Math.floor(waitBackoffMs(intervalMs(), held) / 4));
						const delay = wait + Math.floor(wait * 0.1 * random());
						deps?.log?.("wait_check_throttled", { jobId: job.id, delayMs: delay, slots: checkSlotCount(), where: "fleet" });
						await deferTo(job, token, nowMs + delay, "wait-throttled", { project });
					}
				}
				// THE LEASE IS HELD FROM THE `tryAcquire` ABOVE, so every exit from here down must release it.
				// The try opens here and not at the check loop, which is where it used to open: the supersede
				// claim sits between the two, and BOTH of its exits leave -- one returns `wait-superseded`,
				// the other re-defers and throws -- so a claim that refused or could not be verified walked
				// out holding the slot. At the shipped default of one slot that wedged every wait check on
				// the worker until it restarted, and the symptom was silent in the worst way: held jobs kept
				// throttling and eventually recorded `wait-expired` with `max-wait-unchecked`, which blames
				// the deployment's capacity for a slot this gate leaked.
				try {
					// Claimed BEFORE the check, not after: a second delivery for an already-held target is a free
					// determinate refusal, and paying for a subprocess first inverts the free-before-costly rule
					// this gate's own header invokes. Tier 1 already claims in this order.
					// One that cleared before goes on to its check whoever holds the lease, or may hold it.
					const claim = await waitState.claim(job.id, { dedupId, untilMs: nowMs + waitBackoffMs(intervalMs(), held), isLive: deps?.isJobLive, ownQueue: ownQueueOf(job) });
					if (claim.heldBy && !clearedBefore) {
						return await supersededBy(claim.heldBy, { heldBy: claim.heldBy }, "Another delivery for this target is already waiting on the same conditions. Not run.");
					}
					if (claim.retry && !clearedBefore) {
						deps?.log?.("wait_supersede_unverified", { jobId: job.id, heldBy: claim.holder ?? null, delayMs: SUPERSEDE_RECHECK_MS });
						await waitState.hold(job.id, { dedupId, target: targetFor(job.data?.kind, job.data), label: waitLabel(job.data), untilMs: nowMs + maxWaitMs(), afterMs: holdUntil, ownQueue: ownQueueOf(job) }); // as in the `after` tier
						await deferTo(job, token, nowMs + SUPERSEDE_RECHECK_MS, "wait-supersede", { project, holder: claim.holder });
					}

					await waitState.noteThrottle(job.id, { denied: false }); // granted: the run of denials ends here
					// Sequential, in the operator's writing order: the resolver's reason applies unchanged --
					// naming the first condition that did not clear is what makes a held row readable, and a
					// parallel fan-out would blame whichever lost the race on any given wake.
					for (const profile of profiles) {
						checked = profile;
						verdict = await deps.checkWait(profile, targetFor(job.data?.kind, job.data), { signal });
						// What this check said, for a console to show beside the hold (issue #737), in the gate's own words;
						// nothing for a check that said nothing about the condition. Fail-open. Optional-called: an injected
						// wait state written before the answers existed records none.
						const answer = answerOf(verdict);
						if (answer !== null) await waitState.noteAnswer?.(job.id, { profile, answer });
						if (verdict?.profileUnknown || verdict?.verdict !== "go") break;
					}
				} finally {
					await fleetSlot?.release?.();
					checkSlots.release(WAIT_CHECK_KEY);
				}

				if (verdict?.unusableTarget) {
					// Determinate and unfixable by waiting: the job's own target is a shape no check can be
					// handed. It belongs with the refusals, not the holds -- holding would spend the fault
					// budget and then blame the operator's script for a value it was never given.
					return await refuseWait("wait-unreadable", "refused_wait_unreadable", { profile: checked }, `Refused: this job's target cannot be handed to a wait check, so \`${checked}\` can never be asked. Not run.`);
				}
				if (verdict?.profileUnknown) {
					return await refuseWait("wait-profile-unknown", "wait_profile_unknown", { profile: verdict.profileUnknown }, `Waiting on \`${verdict.profileUnknown}\` is not something this deployment can answer: no such wait profile is declared here. Not run.`);
				}
				if (verdict?.verdict === "refuse") {
					// Exit 2: the check says this will NEVER clear. Terminal by the protocol's own words, and
					// distinct from every "not yet" above it.
					return await refuseWait("wait-refused", "wait_refused", { profile: checked, heldForMs: held }, `The check \`${checked}\` reports this will never clear. Not run.`);
				}

				if (verdict?.aborted) {
					// The worker is stopping or this job was cancelled. Nothing was learned and nothing is
					// owed: re-defer at once rather than at the full backoff, and count neither a check nor a
					// fault, or a rolling deploy would spend a job's whole budget on its own restarts and then
					// blame the operator's script for it.
					deps?.log?.("wait_check_aborted", { jobId: job.id, profile: checked });
					await deferTo(job, token, nowMs + THROTTLE_FLOOR_MS, "wait-aborted", { project });
				}

				// It waits again, so it is one of those that wait: whoever holds the lease ends it at its next pickup.
				if (clearedBefore && verdict?.verdict !== "go") await waitState.forgetCleared?.(job.id);

				// What every check that did not say go is held to (issue #1335): the hold below, and an answer this gate cannot
				// read further down. One definition, so the two cannot drift apart again.
				//
				// BOTH terminal bounds are tested AFTER the check and never before it, so a condition that
				// cleared on the deciding wake runs instead of being recorded as never having cleared.
				// Without that ordering the backoff's own quantisation makes "cleared at t+1s, declared
				// never-cleared at t+900s" a structural lie in the durable record and in a public comment.
				//
				// The count bound reads `checks + 1` because this wake's check has just run: the job gets
				// exactly `maxChecks` checks, the last of which is the deciding one. Putting it before the
				// check instead -- so the act of testing the bound could not exceed it -- was the obvious
				// spelling, and it silently made this whole guarantee untrue at every shipped default,
				// because the count bound is the one that fires first there.
				const expiredAfterCheck = async () => {
					if (counted.checks + 1 >= maxChecks()) {
						return await refuseWait("wait-expired", "wait_expired", { reason: "max-checks", checks: counted.checks + 1, profile: checked, heldForMs: held }, `Gave up waiting on \`${checked}\` after ${counted.checks + 1} checks. Not run.`);
					}
					if (held >= maxWaitMs()) {
						return await refuseWait("wait-expired", "wait_expired", { reason: "max-wait", profile: checked, heldForMs: held }, `Gave up waiting on \`${checked}\`. Not run.`);
					}
					return null;
				};
				// Clamped to what is LEFT of the budget, never just the cadence. Without this an hourly
				// interval under a fifteen-minute maximum holds for the full hour -- 400% of the bound the
				// operator configured -- because the ceiling is only tested when a wake arrives, and the
				// cadence decides when that is. The two knobs are independent `positiveInt`s and nothing
				// cross-validates them, so the clamp is what makes the smaller one actually bind.
				const nextWakeMs = () => {
					const base = waitBackoffMs(intervalMs(), held);
					const jittered = base + Math.floor(base * 0.1 * random());
					const remaining = Math.max(0, maxWaitMs() - held);
					return Math.max(1000, Math.min(jittered, remaining));
				};

				if (verdict?.verdict === "hold") {
					const fault = verdict.fault === true;
					await waitState.noteCheck(job.id, { fault });
					const faults = fault ? counted.faults + 1 : 0;

					// A check that never answers is a broken script, not a slow condition, and OQ-030 is why
					// this bound exists: most CLIs exit 1 for everything, so without it a typo would hold for
					// the whole maximum wait and then blame the CONDITION rather than the check.
					if (faults >= maxFaults()) {
						return await refuseWait("wait-unanswerable", "wait_unanswerable", { profile: checked, faults }, `The check \`${checked}\` could not answer ${faults} times in a row. Not run.`);
					}
					const expired = await expiredAfterCheck();
					if (expired) return expired;

					const delay = nextWakeMs();
					await waitState.hold(job.id, { dedupId, target: targetFor(job.data?.kind, job.data), label: waitLabel(job.data), untilMs: nowMs + delay, afterMs: holdUntil, ownQueue: ownQueueOf(job) });
					deps?.log?.("wait_deferred", { jobId: job.id, profile: checked, fault, heldForMs: held, delayMs: delay });
					await deferTo(job, token, nowMs + delay, "wait-hold", { project });
				}

				// FAIL CLOSED on anything that is not literally go. Everything above tests for a specific
				// shape and falls through otherwise, and "otherwise" at this gate means STARTING A PAID
				// CONTAINER -- so an `undefined`, a `null`, a `{}`, a mis-cased "GO" or a bare string from a
				// checker would run the job silently, with no record field and no log line to distinguish it
				// from a job whose check said yes. The shipped checker is total, and that is exactly the
				// reasoning `unreadableConditions` above rejects: this is a dependency-injection seam, and a
				// seam's guarantees are the caller's to enforce.
				if (verdict?.verdict !== "go") {
					deps?.log?.("wait_check_unintelligible", { jobId: job.id, profile: checked });
					// Issue #1298: how many checks in a row answered so (`faults`, a consecutive count), so a page can say when a
					// check keeps failing to answer, which only a person can fix.
					const streak = await waitState.noteCheck(job.id, { fault: true });
					// Issue #1335: held to the hold's three bounds, or a check that keeps answering what this gate cannot read would
					// be asked again at every backoff without end. It is a broken check as surely as one that could not tell, so it
					// counts on the same consecutive `faults` and refuses with the same reason, in a sentence that says what it did.
					// The time bound stays quiet for a job that never held, since `held` reads the `since` only `hold` writes; the
					// fault bound, then the count bound, is what ends that one.
					const faults = counted.faults + 1;
					if (faults >= maxFaults()) {
						return await refuseWait("wait-unanswerable", "wait_unanswerable", { profile: checked, faults, unreadable: true }, `The check \`${checked}\` gave an answer this worker cannot read ${faults} times in a row. Not run.`);
					}
					const expired = await expiredAfterCheck();
					if (expired) return expired;
					await deferTo(job, token, nowMs + nextWakeMs(), "wait-unclear", { project, streak });
				}

				// Every profile answered go. Record the last check so the count bound sees it.
				await waitState.noteCheck(job.id, { fault: false });
			}

			// Only a job that actually HELD has cleared. Without the check this line fires on the first
			// pickup of a job whose instant had already passed, and again on every scope-busy re-check
			// afterwards -- asserting a wait ended that never began.
			const heldForMs = await waitState.heldForMs(job.id);
			// Say so before releasing: a sibling held on this target must find the answer, not an empty lease.
			if (heldForMs !== null && conditionsArmed) await waitState.markSatisfied(job.id, { dedupId });
			if (conditionsArmed) await waitState.noteCleared?.(job.id, job.timestamp);
			await waitState.release(job.id, { dedupId });
			if (heldForMs !== null) deps?.log?.("wait_cleared", { jobId: job.id, label: waitLabel(job.data), heldForMs });
		}

		// Per-scope concurrency and the one-job-per-folder mutex (issue #242,
		// INT-SCOPED-LIMITS-FILE-CONTRACT). After the pause gate (a paused job must
		// not burn re-check wakes) and after the wait gate (a job holding until tomorrow must not sit on a
		// folder while it does), and STRICTLY above the `try` below, like the pause gate and for the same two
		// reasons: a DelayedError thrown inside the try would be converted to UnrecoverableError by the
		// catch, and a move rejection here must escape RAW into BullMQ's normal failed-attempt handling
		// exactly as the pause gate's does (inside the try it would become a permanent failure plus a failure
		// record for what was a transient blip). `deferTo` rethrows a move's rejection unchanged after
		// removing the reason it wrote for it, so that holds through it. The limits snapshot is read ONCE here and
		// shared with `scopedLedgers` below, so the gate and the money ledger cannot disagree mid-job.
		// tryAcquire is a synchronous check-and-increment -- no await between read and take, so Node's
		// single thread makes it atomic at any concurrency -- and the local-folder limit is a structural 1
		// (concurrencyFor) with no file and no off-switch: the scheduler mints a cron trigger's next
		// occurrence at pickup and promotes it on time alone, so a slow run overlaps its own successor
		// (measured: 301ms of live container overlap through this very processor) unless this gate holds.
		// Infinity-limited scopes still acquire, so release stays uniform for every scoped job.
		// THE HOST-WIDE SLOT (issue #57), taken before the scope slot and released in the same finally.
		//
		// It exists only when this worker drains a second, host-affine queue. BullMQ's concurrency is per
		// Worker, so two queues at `PI_CONCURRENCY` would run twice the containers -- and that knob bounds a
		// MACHINE (its RAM, its share of the provider's concurrent-stream budget), not a queue. Deferral
		// rather than refusal, at the scope gate's own cadence and for its reason: a full host is transient
		// state, never a verdict about the job (CONST-RETRY-INFRA-ONLY).
		//
		// Before the scope acquire, so a job that cannot run on this machine at all never takes a folder
		// mutex it would immediately have to give back, and so the two releases nest rather than interleave.
		let hostHeld = false;
		// THE ONE RELEASE (issue #596, phase 2). Every hold this pickup takes (the host slot, the repo or folder slot and
		// the project slot with their fleet claims, the endpoint slots, and the host budget's hold) is given back here and
		// nowhere else, at every exit: each gate's deferral, the setup guard and the finally. A release site that lists
		// holds by hand is the one that forgets the hold added after it was written, and a bolt test refuses a bare
		// release anywhere else in this function. Last taken, first given back: the endpoint holds (issue #503), then the
		// scope holds (project, then repo), then the named locks (issue #1394), then the host slot, then the budget.
		//
		// `orphan` is the finally's: when the container's stop did not take (`stop_did_not_take`, or since issue #1104 a CLI
		// child the attempt had to kill), the container may still run, so the budget hold becomes an ORPHAN that keeps its
		// room until the runtime says the container is gone (`host-budget.mjs` `sweep`; the boot reaper is the backstop).
		// The count slots OUTSIDE the budget (the scope, the project and the endpoint slots, and the host slot when there is
		// no budget) still go back: they bound starts, and
		// the 30-minute bound already ended this job. The `PI_CONCURRENCY` slot does NOT: with a budget the count is the
		// budget's third dimension, so an orphan, like a seeded survivor, holds one job slot until its container
		// is gone (gate round 2 of phase 2).
		//
		// The in-process halves go back synchronously, before the first await, so a caller that cannot await (the setup
		// guard) still frees every local slot before it rethrows; the fleet halves are release-if-mine and awaited where
		// the caller can. Draining, so a second call releases nothing: the in-process map's release is not idempotent.
		let budgetHeld = false;
		// This pickup's entry in the running jobs (issue #599, phase 2), null until it is admitted below.
		let runningKey = null;
		// Issue #1567: when this job's sandbox was frozen for an answer, null while it is not; and how its two clocks are armed.
		let frozenAt = null;
		let armTimer = () => {};
		let armMaxTimer = () => {};
		let stopDidNotTake = false;
		// Issue #1104: the attempt's CLI child had to be killed (`clientKilled` on its result), so its container's state is
		// not known and the budget hold becomes an orphan the sweep REMOVES once the runtime answers (`releaseAllHolds`).
		let killedClient = false;
		let localContainerAttempted = false;
		// Issue #644: the attempt's live publisher finish, handed over by runContainer's `onLive` (null until it is open).
		let finishLive = null;
		let name;
		let venue;
		// THE SCOPE HOLDS, in acquire order (issue #499 part B): the repo or folder slot, then the project slot. Each is
		// `{ key, fleet }` (and `limit` and `leased` where a paused job may give it back and take it again, issue #1567): the in-process slot under `key` (the row scope) and its fleet claim, or null.
		let agentHeldFor = null;
		const scopeHolds = [];
		let localWorkspace = null;
		const releaseScopeHolds = () => {
			const taken = scopeHolds.splice(0).reverse();
			for (const hold of taken) inFlight.release(hold.key);
			return Promise.all(taken.map((hold) => hold.fleet?.release?.()));
		};
		// THE NAMED LOCK HOLDS (issue #1394), `{ name, fleet }` each, in name order: the claim `fleet` is the lock store's
		// handle. Given back after the scope holds and before the host slot, last taken first given back. A container whose
		// stop did not take KEEPS them: they go to the keeper, renewed, until the runtime says the container is gone.
		const lockHolds = [];
		const releaseLockHolds = ({ orphan = false } = {}) => {
			const taken = lockHolds.splice(0).reverse();
			if (taken.length === 0) return Promise.resolve();
			if (orphan && lockKeeper) {
				lockKeeper.keep(job.id, taken.map((hold) => hold.fleet), { name, venue, killedClient });
				return Promise.resolve();
			}
			return Promise.all(taken.map((hold) => hold.fleet?.release?.()));
		};
		// THE ENDPOINT HOLDS (issue #503), `{ id, fleet }` each, in id order.
		const endpointHolds = [];
		const releaseEndpointHolds = (subset = null) => {
			const taken = subset === null ? endpointHolds.splice(0).reverse() : subset.splice(0).reverse();
			for (const hold of taken) endpointSlots.release(hold.id);
			return Promise.all(taken.map((hold) => hold.fleet?.release?.()));
		};
		const releaseAllHolds = ({ orphan = false, candidateEndpoints = null } = {}) => {
			if (candidateEndpoints !== null) return releaseEndpointHolds(candidateEndpoints);
			// The running-jobs entry first (issue #599, phase 2): this pickup no longer runs the job, orphan or not.
			if (runningKey !== null) {
				runningJobs.remove(runningKey);
				runningKey = null;
			}
			// Issue #1843: the sign-in of another agent, which one job at a time works on. Its agent ended with the line it was started by, so a container that stays behind keeps nothing of it.
			if (agentHeldFor !== null) {
				deps.agentRuntime.release(agentHeldFor);
				agentHeldFor = null;
			}
			const endpointsReleased = releaseEndpointHolds();
			const scopesReleased = releaseScopeHolds();
			const locksReleased = releaseLockHolds({ orphan });
			if (hostHeld) {
				hostBound.slots.release(HOST_SLOT_KEY);
				hostHeld = false;
			}
			if (budgetHeld) {
				budgetHeld = false;
				if (orphan) hostBudget.orphan(job.id, { name, venue, ticket: budgetState.ticket, ...(killedClient ? { killedClient: true } : {}) });
				else hostBudget.release(job.id, { ticket: budgetState.ticket });
			}
			return Promise.all([endpointsReleased, scopesReleased, locksReleased]);
		};
		// With a host budget the count is the budget's own third dimension (issue #596, gate round 1 of phase 2),
		// judged LAST with the memory and the CPU, so a waiting job's hold keeps a job slot too. A host slot taken here, first,
		// deferred a big shared-queue job at the slot while every small that ended was replaced at once from the host queue,
		// and a job deferred here never reached the budget, so it held nothing and never ran while the flood lasted.
		if (hostBound && !hostBudget) {
			if (!hostBound.slots.tryAcquire(HOST_SLOT_KEY, hostBound.limit())) {
				deps?.log?.("host_busy_deferred", { jobId: job.id, delayMs: SCOPE_BUSY_RECHECK_MS });
				await deferTo(job, token, nowMs + SCOPE_BUSY_RECHECK_MS, "host-slot", { project });
			}
			hostHeld = true;
		}

		// The host's capacity as the record carries it (issue #599). Read when the job is admitted, not here: the slot count,
		// the budget and the runtime's CPU count are live, and the value a run is judged against is the one it started under.
		const capacityNow = () => {
			const read = (fn) => {
				try {
					return fn();
				} catch {
					return null;
				}
			};
			const budget = hostBudget ? read(() => hostBudget.current()) : null;
			// The CPUs are the RUNTIME's count where its facts were read (the budget's own read), the worker's only when
			// they were not: on Docker Desktop the worker sees the Mac's cores while every job runs in the VM's.
			const runtimeCpus = hostBudget ? read(() => hostBudget.hostCpus?.()) : null;
			return { slots: read(concurrencyNow), memMiB: budget?.memMiB ?? null, cpuCenti: budget?.cpuCenti ?? null, cpus: Number.isSafeInteger(runtimeCpus) && runtimeCpus >= 1 ? runtimeCpus : read(cpus) };
		};
		// THE ONE RECORDER BELOW THE GATE, bound once, so the pickup project is a property of the path and not of each call
		// site: every record from here on goes through it, and none can drop the field and fall back to the live ref in
		// start.mjs, which would disagree with the pickup value exactly when projects.json was edited mid-run. A bolt in
		// project-pickup.test.mjs refuses a bare `recordRun(` call below this line.
		//
		// `capacity` (issue #599) rides the same binding, and is null until the job is admitted below (where `startedAt` is
		// set): every record of a refusal before that point says, by its null, that the job never held a slot.
		let capacity = null;
		let pickupMaxTurns = null;
		// Issue #888: the limits the job ran under and which one bounded it (`limits`, INT-RUN-HISTORY-FILE-CONTRACT): set when
		// the job is admitted, its `basis` moved to "activity" when a watch takes over the wall clock, and the processor and
		// the container add why the wall clock stayed and what the backstop saw. Null, like `capacity`, before admission.
		let jobLimitsNow = null;
		let limitsRecord = null;
		// Issue #1706: how long this job waited for a person in its own sandbox, for the work record: that is not time it worked.
		let pausedMs = 0;
		// Issue #1778: the agent that runs it, where that is not pi, for the record of whatever end it gets.
		let ranAgent = null;
		const recordAfterGate = (args) => recordRun({ ...args, ...(pausedMs > 0 ? { pausedMs } : {}), ...(planUsedRan === null ? {} : { planUsed: planUsedRan }), project, size, capacity, earlier, maxTurns: pickupMaxTurns, limits: limitsRecord, ...(startedNow ? { startedNow } : {}), ...(ranAgent !== null ? { agent: ranAgent } : {}) });

		// The MATCHED ROW's scope keys both the in-process slot and the fleet lease (issue #498), the same string
		// `budgetCapsFor` hashes below and the boot sweeper hashes from the file: a qualified `github:acme/web` row holds
		// GitHub jobs only, a bare `acme/web` row holds every forge's under the key it always had. With no row it is the
		// job's canonical scope, so the folder mutex is keyed exactly as before.
		const scope = rowScopeFor(job.data, limits);
		// Give every hold back (scope and host), then defer. Every scope-gate deferral goes through here, with the reason
		// its caller names (issue #737); `chained` names the parent as its holder, the run whose scope it waits for.
		const deferScope = async (why, fields) => {
			// Every hold goes back before we defer, the host slot too: `makeInFlight().release` is not idempotent, so a
			// slot held across a deferral would be a slot this machine never gets back.
			await releaseAllHolds();
			// Issue #1023, the job's episode first: only its FIRST deferral is logged. What is remembered under this id for a
			// job of another `timestamp` is an earlier job's, and is dropped before anything is counted.
			const at = waitAt("scope", job);
			const { wait } = at;
			// Then the delay: by how long the scope this gate names (`fields.on`) has been busy with someone waiting, 5s,
			// then 10s, then 20s (SCOPE_BUSY_RECHECK_MAX_MS says why per scope and why it stops there). An entry nobody
			// has been deferred on for SCOPE_BUSY_QUIET_MS is a past wait's and is replaced, so this one starts at 5s.
			let busy = scopeBusy.get(fields.on) ?? null;
			if (busy !== null && nowMs - busy.last > SCOPE_BUSY_QUIET_MS) busy = null;
			if (busy === null) scopeBusy.set(fields.on, (busy = { key: fields.on, since: nowMs, last: nowMs, waiters: 0 }));
			busy.last = nowMs;
			const delayMs = Math.min(waitBackoffMs(SCOPE_BUSY_RECHECK_MS, nowMs - busy.since), SCOPE_BUSY_RECHECK_MAX_MS);
			if (wait.busy !== busy) {
				leaveBusy(wait.busy);
				busy.waiters += 1;
				wait.busy = busy;
			}
			countWait(at, delayMs);
			if (at.first) deps?.log?.(fields.event, { jobId: job.id, kind: job.data?.kind === "local" ? "local" : "forge", delayMs, ...fields.extra });
			// The defer record is still written on EVERY deferral, never once per wait: its `until` is the instant the job
			// moves to, and the console's reader holds a record to its job's due time (INT-DEFER-REASON-KEY).
			await deferTo(job, token, nowMs + delayMs, why, { project, ...(why === "chained" ? { holder: job.data.parentJobId } : {}), ...(fields.record ?? {}) });
		};
		// The repo or folder slot's reason. A chained child (its parent enqueued it before the parent's finally gave the
		// folder back) waits on that parent's run; any other job on the scope's own limit, by its kind.
		const scopeWhy = typeof job.data?.parentJobId === "string" ? "chained" : job.data?.kind === "local" ? "scope-folder" : "scope-repo";

		// THE NAMED LOCKS (issue #1394, `REQ-NAMED-LOCKS`, `INT-NAMED-LOCK-KEYS`). A trigger's `run.locks`: every job of every
		// trigger that names one runs one at a time, in any repository and on any host, oldest first. Taken HERE, after the
		// host slot and BEFORE the folder, schedule, repo and project slots, all of a job's locks in one step or none, so no
		// two jobs each hold one the other waits for, and a job waiting for a lock holds no project slot: every deferral
		// gives back every hold (`deferScope`). Held until the job's container is gone, renewed while it runs (`claimRefresh`), kept by a
		// container whose stop did not take (`releaseLockHolds`).
		//
		// The list is the union of the one the job was queued with and the one this host's LIVE triggers file names for its
		// trigger (`makeFindLocks`), so a person's hand label, a console re-run, Fire now and a resident's request all wait
		// the same way, and a host whose file differs still holds the lock (the owner's decision A).
		//
		// FAILS CLOSED (Q5): a lock store that cannot be asked, or a file never read well, makes the job WAIT, `lock-busy`
		// with no holder, never start on a guess. There is no in-process half: every waiter must be in the fleet's line, or a
		// younger job on another host could take a freed lock ahead of an older one here.
		const lockAnswer = await Promise.resolve()
			.then(() => findLocks(job.data))
			.catch(() => ({ unreadable: "read-error" }));
		// A list the job carries that no build reads is refused: which jobs it must wait for is unknown. A job whose trigger
		// the file no longer holds as it was is not: it takes the list it carries (`makeFindLocks`, the owner's call).
		if (lockAnswer?.invalid === true) {
			const reason = "lock-invalid";
			await releaseAllHolds();
			deps?.log?.("refused_lock_invalid", { jobId: job.id, kind: job.data?.kind ?? null });
			if (said.comment) await Promise.resolve(said.comment(job.data, LOCK_COMMENTS[reason])).catch(() => {});
			const result = { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false };
			await settleSteer({ result });
			await recordAfterGate({ job, result, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
			return result;
		}
		const lockNames = Array.isArray(lockAnswer?.locks) ? lockAnswer.locks : [];
		if (lockAnswer?.unreadable !== undefined || (lockNames.length > 0 && !lockStore)) {
			await deferScope("lock-busy", { event: "lock_busy_deferred", extra: { why: lockAnswer?.unreadable !== undefined ? "triggers-unread" : "no-store" }, on: busyKey("lock", "") });
		}
		// When the job was made, its place in every line (Q3): a console retry keeps it, and a recovery takes its run's (Q4).
		const lockScore = Number.isSafeInteger(job.data?.recoveryOfCreatedAt) && job.data.recoveryOfCreatedAt >= 0 ? job.data.recoveryOfCreatedAt : Number.isSafeInteger(job.timestamp) && job.timestamp >= 0 ? job.timestamp : nowMs;
		// ALL its locks in ONE step, all or nothing (`LOCK_TAKE`): a job that took them one by one gave the first back at a
		// busy second and left that line, and a younger job took it in the gap every time (the review's finding: a job
		// naming two locks starved). Waiting, it stays in every line, so it keeps its place in each.
		if (lockNames.length > 0) {
			const answer = await lockStore.take(lockNames, { jobId: job.id, score: lockScore });
			if (answer?.granted === true) {
				for (const [i, hold] of (answer.holds ?? []).entries()) lockHolds.push({ name: lockNames[i], fleet: hold });
			} else {
				if (answer?.fault === true || !answer) {
					await deferScope("lock-busy", { event: "lock_busy_deferred", extra: { lock: lockNames[0], why: "store-unavailable" }, on: busyKey("lock", lockNames[0]), record: { lock: lockNames[0] } });
				}
				const lock = typeof answer.lock === "string" ? answer.lock : lockNames[0];
				const holder = answer.holder?.jobId ?? null;
				// The wait limit (`PI_LOCK_WAIT_MAX_MS`), counted from when the job first met any of its locks, on the lock
				// store's clock (`answer.now`), never this host's: `since` was written by whichever host asked first. Past
				// it the job ends, nothing reserved, out of every line, with the lock and who held it in the comment.
				const maxMs = lockWaitMaxMs();
				const storeNow = Number.isSafeInteger(answer.now) ? answer.now : nowMs;
				const waitedMs = Number.isSafeInteger(answer.since) ? Math.max(0, storeNow - answer.since) : null;
				const leftMs = waitedMs !== null && Number.isSafeInteger(maxMs) ? maxMs - waitedMs : null;
				if (leftMs !== null && leftMs <= 0) {
					await releaseAllHolds();
					await lockStore.leave(lockNames, job.id);
					deps?.log?.("lock_wait_expired", { jobId: job.id, lock, holder, waitedMs });
					if (said.comment) await Promise.resolve(said.comment(job.data, lockWaitExpiredComment({ lock, holder, maxMs }))).catch(() => {});
					const result = { outcome: "policy", reason: "lock-wait-expired", exitCode: null, turns: null, tokens: null, budgetReserved: false };
					await settleSteer({ result });
					await recordAfterGate({ job, result, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
					return result;
				}
				// When it gives up, on THIS host's clock (the record is read beside this host's other instants).
				const giveUpAt = leftMs !== null ? nowMs + leftMs : null;
				await deferScope("lock-busy", { event: "lock_busy_deferred", extra: { lock, place: answer.place ?? null }, on: busyKey("lock", lock), record: { lock, ...(holder !== null ? { holder } : {}), ...(Number.isSafeInteger(answer.place) ? { place: answer.place } : {}), ...(giveUpAt !== null ? { giveUpAt } : {}) } });
			}
		}

		// Only a job that names a folder has one to guard: a grouping, a model pool check or a dispatcher decision is a
		// local job with an empty workspace of its own and no folder, and reading the identity of none threw.
		// Nor does a run of a folder's task (issue #1358), which reads the folder once and works on its own copy.
		if (job.data?.kind === "local" && typeof job.data.folder === "string" && folderTaskOfJob(job.data) === null && deps?.localWorkspaceIdentity) {
			try { localWorkspace = deps.localWorkspaceIdentity(job.data.folder); }
			catch (error) {
				await releaseAllHolds();
				if (["ENOENT", "ENOTDIR"].includes(error?.code)) {
					const result = { outcome: "policy", reason: "local-folder-not-a-repo", budgetReserved: false };
					await settleSteer({ result });
					await recordAfterGate({ job, result, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
					return result;
				}
				throw new InfraRetry("the local workspace identity could not be read", { reason: "container-never-started" });
			}
			// Issue #1298: a chained child meets its parent's hold on the folder here first, so it says so (`scopeWhy`).
			if (!inFlight.tryAcquire(localWorkspace.key, 1)) await deferScope(scopeWhy, { event: "scope_busy_deferred", on: busyKey("slot", localWorkspace.key) });
			scopeHolds.push({ key: localWorkspace.key, fleet: null });
		}
		// Issue #834: a cron run on a repository works on one branch, so two ticks of its schedule never run at once, as two
		// runs of a folder never do. The scheduler queues the next tick when one starts, and a slow run would overlap it. One
		// slot per schedule, in this process: the schedule runs on one host, the only one or the one its run.worker names.
		const cronForgeId = job.data?.cron === true ? cronJobId(job.data) : null;
		if (cronForgeId !== null) {
			const key = `cron-forge:${cronForgeId}`;
			if (!inFlight.tryAcquire(key, 1)) await deferScope("schedule-busy", { event: "scope_busy_deferred", on: busyKey("slot", key) });
			scopeHolds.push({ key, fleet: null });
		}
		if (scope) {
			const ceiling = concurrencyFor(job.data, limits);
			if (!inFlight.tryAcquire(scope, ceiling)) {
				// Optional-chained: makeProcessor gives `deps` no default and bare wirings pass deps: {}.
				// The scope itself stays out of the log line (no-pii-in-logs -- a local scope is a full
				// host path); the delayed count and the job id are what an operator needs to see it.
				// Issue #1298: the record names the row (its scope hashed, never the scope: a local one is a path) and its ceiling.
				await deferScope(scopeWhy, { event: "scope_busy_deferred", on: busyKey("slot", scope), record: { scope: hash16(scope), limit: ceiling } });
			}
			const repoHold = { key: scope, limit: ceiling, leased: Boolean(scopeLease) && job.data?.kind !== "local" && Number.isFinite(ceiling), fleet: null };
			scopeHolds.push(repoHold);

			// THE FLEET-WIDE HALF of a scoped ceiling (issue #57). A `scoped-limits.json` row's day/week/month
			// caps are already atomic INCRs on shared keys; its `concurrent` was a per-process Map, so it
			// multiplied by host count -- a MONEY bound silently widened by the operator's deployment shape,
			// which `INT-SCOPED-LIMITS-FILE-CONTRACT` calls out as the failure its version rule exists for.
			//
			// LOCAL scopes deliberately never claim, and the reason is not economy. The key is a hash of a
			// PATH STRING, which carries no identity: `/srv/site` on two machines is, in the common case, two
			// different repositories that share a layout convention. A shared claim keyed on that would
			// serialise two genuinely independent working trees and break exactly the deployments this feature
			// exists to enable. Local folders are answered by ROUTING instead -- a folder exists on one host,
			// so its in-process mutex already spans everything it needs to.
			//
			// And an unlimited forge scope never claims either: `concurrencyFor` returns Infinity with no
			// matching row, so a deployment with no scoped-limits file issues no command at all.
			if (scopeLease && job.data?.kind !== "local" && Number.isFinite(ceiling)) {
				repoHold.fleet = await scopeLease.acquire(job.id, { slots: ceiling, keyArgs: [hash16(scope)] });
				if (!repoHold.fleet) await deferScope(scopeWhy, { event: "scope_busy_deferred", extra: { where: "fleet" }, on: busyKey("fleet", scope), record: { scope: hash16(scope), limit: ceiling } });
			}
		}

		// THE PROJECT SLOT (issue #499 part B): a project row's `concurrent` bounds every member of the project together.
		// Taken AFTER the repo slot, in the same order for every job, so two jobs cannot each hold one and wait on the
		// other; given back with it, last first, by the one drain above. Keyed by the project ROW's scope
		// (`project:<id>`): the in-process slot under that string, the fleet lease under `slot:s:<hash16(project:<id>)>`,
		// which is exactly the key the boot sweeper hashes from the row. A LOCAL member takes the fleet half too, where
		// its own folder slot does not: a folder path carries no identity across hosts, but a project id does (every
		// host carries the same projects.json, INT-PROJECTS-FILE-CONTRACT). A deferral, never a refusal, like the repo's.
		const projectRow = projectRowFor(limits, project);
		if (projectRow && Number.isSafeInteger(projectRow.concurrent) && !isDraftJob(job.data)) {
			if (!inFlight.tryAcquire(projectRow.scope, projectRow.concurrent)) {
				await deferScope("scope-project", { event: "scope_busy_deferred", extra: { ledger: "project" }, on: busyKey("slot", projectRow.scope), record: { scope: hash16(projectRow.scope), limit: projectRow.concurrent } });
			}
			const projectHold = { key: projectRow.scope, limit: projectRow.concurrent, leased: Boolean(scopeLease), fleet: null };
			scopeHolds.push(projectHold);
			if (scopeLease) {
				projectHold.fleet = await scopeLease.acquire(job.id, { slots: projectRow.concurrent, keyArgs: [hash16(projectRow.scope)] });
				if (!projectHold.fleet) await deferScope("scope-project", { event: "scope_busy_deferred", extra: { ledger: "project", where: "fleet" }, on: busyKey("fleet", projectRow.scope), record: { scope: hash16(projectRow.scope), limit: projectRow.concurrent } });
			}
		}
		// Every scope slot this job needs is its own now (issue #1023). Each scope it took has a new holder, so the cadence
		// of the jobs still waiting there starts over: their next deferral is the first of a new 5s phase.
		for (const hold of scopeHolds) {
			scopeBusy.delete(busyKey("slot", hold.key));
			if (hold.fleet) scopeBusy.delete(busyKey("fleet", hold.key));
		}
		for (const hold of lockHolds) scopeBusy.delete(busyKey("lock", hold.name));
		// And a wait that brought this job here is over: one line for the whole episode (`endWaitEpisode` says why the
		// entry goes first and why a logger that throws must not get past it).
		endWaitEpisode("scope", job, "scope_busy_ended");

		// THE ONE SETTINGS READ (issue #503), hoisted here from the top of the main `try` below because the
		// endpoint gate after it needs the effective provider and model, which the overlay can supply. Still ONE
		// call per pickup: two reads could straddle an overlay edit, and the gate would then lease for one model
		// while the container ran another. A throw is CAPTURED, never raised here: it is re-raised at the old spot
		// inside the main `try`, so its record, its retry decision and the releases are exactly what they were.
		let settings = null;
		let settingsError = null;
		let settingsThrew = false;
		try {
			settings = await getSettings();
		} catch (error) {
			settingsThrew = true;
			settingsError = error;
		}
		// Issue #761: an overlay written by a newer pi-dispatch is not a broken file, it is one this build cannot read. The
		// settings-overlay-invalid refusal below is for a broken file; this job instead waits for this host's upgrade (or a
		// readable file), deferred `newer-release`: a refusal would use up a forge delivery and spend a one-shot over a file
		// nobody got wrong. HERE, right after the read and above every gate that reads the settings, and outside the main
		// `try` (a DelayedError inside it would become an UnrecoverableError), every hold given back first, as each gate's
		// deferral does. Nothing is settled, recorded, minted or reserved. The processor's head asks the same question
		// before any branch runs, so a file that was newer then never gets here; this one covers a file that turned newer
		// between that read and this one.
		if (!settingsThrew && settings?.invalid && settings.newer === true) {
			await releaseAllHolds();
			deps?.log?.("newer_release_hold", { jobId: job.id, what: "the settings file", delayMs: NEWER_RELEASE_RECHECK_MS });
			await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { project, ...newerOf("the settings file") });
		}

		// Failover selection precedes endpoint leases and every paid gate. Capture failures here and report them
		// inside the ordinary record/release try below; no early throw may strand the scope slots already held.
		let selectionError = null;
		let selectionRefused = null;
		// Issue #1778: whose jobs do not run, for the record of one that is refused for it.
		let refusedAgent = null;
		let selectionWait = null;
		// Issue #1605: which logins this job runs on and who chose them, as decided at this pickup (login-source.mjs).
		let loginSource = null;
		// Of a provider none of whose logins has room, the one that comes free first (login-next.mjs).
		let loginFrees = {};
		// What the lists were asked with at this pickup, for the same question of one model of a pool.
		let nextAsked = null;
		// Issue #1751: the providers this attempt pays with paid extra usage, as the pickup decided it after everything that goes before that.
		let onExtraUsage = [];
		// Issue #1593: a usage that was read ends the count of an earlier wait for one. A write that fails leaves the count as it
		// was, which can only end a later wait sooner, and never fails the pickup.
		const endUsageHold = async (answer) => {
			// Issue #1605: whose plan was read is signed in, which ends the count of a wait for that too. Issue #1606: a run held to a credit waits
			// for that and no plan was read, so its count goes on at every look until the credit opens.
			if (answer?.ok !== true && Object.values(loginSource?.payers ?? {}).includes("credit")) return;
			if (!usageRead(answer) || (job.data?.subscriptionUsageHeldMs === undefined && job.data?.loginSignInHeldMs === undefined)) return;
			await job.updateData({ ...job.data, subscriptionUsageHeldMs: undefined, subscriptionUsageLastMs: undefined, loginSignInHeldMs: undefined, loginSignInLastMs: undefined }).catch(() => {});
		};
		/**
		 * One more look that found the job's login signed out (issue #1605): null while it goes on waiting, its time counted on the job, or
		 * the error it ends with after seven days, which names the login, as its record does. The count goes with it, so a Retry waits anew.
		 */
		const signInExpired = async (connection) => {
			const hold = signInHold({ held: job.data?.loginSignInHeldMs, last: job.data?.loginSignInLastMs, now: now(), recovery: Boolean(job.data?.recoveryOf) });
			await job.updateData({ ...job.data, loginSignInHeldMs: hold.expired ? undefined : hold.heldMs, loginSignInLastMs: hold.expired ? undefined : now() });
			if (!hold.expired) return null;
			const at = selectedEffective ?? job.data;
			const provider = Object.keys(loginSource?.logins ?? {}).find((one) => loginSource.logins[one] === connection) ?? at?.provider ?? null;
			if (typeof connection === "string" && provider !== null) loginsRan = [{ provider, id: connection, why: loginSource?.why?.[provider] ?? "default" }];
			return Object.assign(new UnrecoverableError(`nobody signed in to ${connection ?? "its login"} for seven days, which this job waited for`), { reason: LOGIN_SIGN_IN_EXPIRED, provider, model: at?.model ?? null, budgetReserved: false });
		};
		/** The same for a run held to the credit that comes with a plan (issue #1606), where a person and no new cycle is what opens it again. */
		const creditExpired = async (waiting) => {
			if (!Object.values(loginSource?.payers ?? {}).includes("credit") || !creditNeedsPerson(waiting)) return null;
			const ended = await signInExpired(waiting.connection ?? null);
			return ended === null ? null : Object.assign(new UnrecoverableError(`the included credit of ${waiting.connection ?? "its login"} stayed closed for seven days, which this run is held to`), { reason: PLAN_CREDIT_CLOSED, provider: ended.provider, model: ended.model, budgetReserved: false });
		};
		/** What a wait for a plan says of the other logins of its list (issue #1778): each that could not take the job, and why. The one it waits for is not one of them. */
		const passedOver = ({ wait, connection }) => {
			// Only what this look found: a job that started somewhere waits because it stays there, whatever was full at that start.
			const row = loginSource?.judged !== true || !LOGIN_FULL_WAITS.includes(wait) ? undefined : Object.entries(loginSource?.how ?? {}).find(([provider, one]) => loginSource.logins?.[provider] === connection || one.passed.some(({ id }) => id === connection));
			const passed = row === undefined ? [] : row[1].passed.filter(({ id, why }) => id !== connection && !["less-room", "as-much", "later"].includes(why));
			return passed.length === 0 ? {} : { passed };
		};
		/** When a wait for a login ends: no later than the hours of its group turn, since another login may go first then. A job that started has its login. */
		const byTurn = (until) => (Number.isSafeInteger(loginSource?.turnsAt) ? Math.min(until, Math.max(loginSource.turnsAt, now() + 1_000)) : until);
		/** What such a wait's record says of its end, for a page: when it gives up, and that the run is held to its credit. Asked after the two above, which count. */
		const waitEnds = () => (job.data?.recoveryOf || !Number.isSafeInteger(job.data?.loginSignInHeldMs) ? {} : { giveUpAt: now() + LOGIN_SIGN_IN_MAX_MS - job.data.loginSignInHeldMs });
		const heldToCredit = (waiting) => (typeof waiting.credit !== "string" || !Object.values(loginSource?.payers ?? {}).includes("credit") ? {} : { payer: "credit", ...(creditNeedsPerson(waiting) ? waitEnds() : {}) });
		/**
		 * What the next look will say of the credit of a plan that was found full at the job's start, null where the job is held to what it
		 * started on: `ok` where it would start on it, else `credit` says why not. The start itself was asked as a job on the plan.
		 */
		const nextCreditLook = async (waiting) => {
			const provider = Object.keys(loginSource?.logins ?? {}).find((one) => loginSource.logins[one] === waiting.connection);
			if (provider === undefined || !selectedEffective || payerOf({ payers: loginSource.payers }, provider) !== undefined) return null;
			return Promise.resolve(deps.subscriptionRuntime?.check({ ...selectedEffective, payers: loginSource.payers })).catch(() => null);
		};
		// Issue #1606: the payer this attempt wrote into its pin, until the container it wrote it for proves to have never started. And that it was
		// asked for on a credit, until its image shows that no tool of it ran.
		let payerWritten = false;
		let ranWritten = false;
		let freshWritten = false;
		let creditAfterTools = false;
		// An earlier attempt of this job that ran on a credit handed the run to a recovery: what this pickup returns.
		let handedOn = null;
		const pinWithout = async (more) => {
			try { await deps.writeLoginPin(job, { ...loginSource, logins: wholeLogins(loginSource.logins, selectedEffective?.logins), ran: false, fresh: false, ...more }); }
			catch (cause) { deps?.log?.("login_payer_kept", { jobId: job.id, reason: typeof cause?.code === "string" ? cause.code : "error" }); }
		};
		/**
		 * An attempt of this job ran on a credit, and it ended with nobody there to say what it did (its worker was gone, or the container's end
		 * could not be read). It is not started again on the credit: the run goes on from its checkpoint where it has one, else it ends here. A
		 * Retry by a person starts it again, since the word in its pin goes with this end.
		 */
		const endRanOnCredit = async () => {
			if (isRecoveryArmed(job.data) && typeof deps?.readCheckpointPointer === "function" && typeof deps?.enqueueRecovery === "function") {
				const pointer = await Promise.resolve(deps.readCheckpointPointer({ runId: runIdOf(job) })).catch(() => null);
				const queued = pointer ? await Promise.resolve(deps.enqueueRecovery({ job, cause: "infra", pointer })).catch(() => null) : null;
				if (queued?.enqueued === true) { handedOn = { outcome: "failed", reason: RECOVERY_ENQUEUED, exitCode: null, turns: null, tokens: null, budgetReserved: false }; return; }
			}
			await pinWithout({});
			const [provider] = Object.entries(loginSource.payers ?? {}).find(([, payer]) => payer === "credit") ?? [job.data?.provider ?? null];
			selectionError = Object.assign(new UnrecoverableError("an attempt on the included credit of a plan did not finish and may have used its tools"), { reason: PLAN_CREDIT_AFTER_TOOLS, provider, model: job.data?.model ?? null, budgetReserved: false });
		};
		let failoverSnapshot = null;
		let chosenModel = null;
		// Issue #1869: whether a plan is to pay for this try of a list, which each later try of the job keeps to.
		let chosenOnPlan = false;
		// And whether a try before this one may have done some of the work. `attemptMark` is the model this try's container was asked for with, null before that.
		let chosenWorked = false, attemptMark = null;
		// Issue #1869: a recovery begins on the model of its checkpoint, which says nothing of the list. Whether that was kept to its plans is what the run before it says.
		const keptToPlans = () => (job.data?.recoveryOf ? loginSource?.onPlan === true : chosenOnPlan);
		const writeAttempt = (more) => writeModelAttempt(redis, modelAttemptId, { ref: attemptMark, modelWhy: selectedEffective?.modelWhy, onPlan: chosenOnPlan, ...more });
		// Issue #1580: the fault that kept a candidate of a pool or a fallback list out, for a job it left none.
		let faultOfPool = null;
		// Issue #1030: the failover walk's primary as `provider/model`, for the processor to keep its declared key out of a
		// fallback's attempt (`withheldPoolKeys`); null for a job with no fallback list.
		let failoverPrimary = null;
		const randomSelectionId = identityForModelSelection(job, { queueName: job.queueName ?? QUEUE });
		// Set by the selection when a retry can be judged only by a record a newer pi-dispatch wrote (issue #761): the job
		// then waits below, outside this block's `try`, instead of being refused.
		let priorRecordNewer = false;
		let newerModelState = "the previous attempt's run record";
		const modelAttemptId = modelAttemptIdOf(job.queueName ?? QUEUE, job.id);
		// The attempt a subscription trial is claimed for at its admission and cleared for after a clean exit (issue #960):
		// one value, so the two can never name different attempts.
		const subscriptionAttemptId = `${modelAttemptId}:${job.attemptsMade ?? 0}:${job.stalledCounter ?? 0}`;
		// Issue #1843: a job of another agent is asked about at that agent's own door, and every other one at the plans'.
		const agentsAllowed = deps?.agentRuntime ? agentOpen : piAlone, isOthers = (j) => j?.agent !== undefined && j.agent !== DEFAULT_AGENT && !agentShut(j.agent, agentsAllowed) && Boolean(deps?.agentRuntime);
		const checksStart = Boolean(deps?.subscriptionRuntime || deps?.agentRuntime);
		const mayStart = async (candidate) => (isOthers(candidate) ? deps.agentRuntime.check(candidate, { attemptId: subscriptionAttemptId }) : deps?.subscriptionRuntime ? deps.subscriptionRuntime.check(candidate) : { ok: true, managed: false });
		if (!settingsThrew && !settings?.invalid) {
			try {
				// Defaults may narrow an authored grant, but cannot create its required explicit ceiling or cap; and a random pool
				// cannot sit beside fixed model fields. One pure export (issue #1145), which the console's model role edit preview
				// asks first too, so it never names a job these refuse.
				const precheck = pickupModelPrecheck(job.data);
				if (precheck.refused) {
					const error = new Error(precheck.refused === "auth-route-unbounded" ? "the auxiliary model grant is unbounded" : "random model policy conflicts with fixed fields");
					error.modelSelectionReason = precheck.refused;
					throw error;
				}
				if (job.data.modelSelection !== undefined && deps?.checkModelSelectionPolicy) {
					const policy = await deps.checkModelSelectionPolicy(job.data, { queueJobId: job.id });
					if (policy?.newer) throw new NewerReleaseHold("the random model policy");
					if (policy?.refused) {
						// Issue #1542: the pool is read off the automation, so one that was deleted is why, and is said.
						const gone = await deps.checkAutomationGone?.(job.data, { queuedAt: job.timestamp });
						const error = new Error("the reviewed random policy changed");
						error.modelSelectionReason = gone?.gone === true ? "automation-gone" : policy.refused;
						throw error;
					}
				}
				// Issue #1683: the shared pool the job names, as it stands now, in the name's place. Every step below reads `asked`, an ordinary
				// pool, and the queued job keeps the name: a later pickup asks again.
				const pooled = poolNow();
				if (pooled.refused) { const error = new Error("no shared pool has the name the job was queued with"); error.modelSelectionReason = pooled.refused; throw error; }
				const asked = pooled.data;
				// Issue #1605: which login the job uses for each provider (job-logins.mjs), from this worker's own files and never from
				// the job's data. A provider the source says nothing of, or all of them where none is wired, takes the host's default
				// as it is now. Resolved here once, so every step of this attempt has the one answer when a default moves meanwhile.
				loginSource = (await deps?.loginSource?.(job, { project: loginProject, priorRecord: recordReadable(priorAttemptRecord) ? priorAttemptRecord : null })) ?? null;
				if (loginSource?.pinned && !loginSource.moved) loginsRan = recordedLoginsOf(asked, loginSource);
				if (loginSource?.newer) throw new NewerReleaseHold("the run's logins");
				// Before anything is asked of the credit, which might make it wait first. A recovery goes on from a checkpoint.
				if (loginSource?.ran === true && !job.data?.recoveryOf) throw Object.assign(new Error("an attempt ran on a plan's credit"), { ranOnCredit: true });
				if (loginSource?.refused) { const error = new Error("the job's logins cannot be known"); error.modelSelectionReason = loginSource.refused; throw error; }
				if (loginSource?.wait) throw Object.assign(new Error("the job's logins cannot be read yet"), { loginWait: { wait: loginSource.wait } });
				// Issue #1605: where a person's list allows it, a job whose own login is at its limit goes on with the next (login-next.mjs).
				if (loginSource !== null && deps?.nextLogins) {
					const base = effectiveJobOf(asked, settings, deps?.allowedModels ?? null);
					nextAsked = { base, asked: modelsAsked(base, { modelRoles: readModelRoles(), project }), ownQueue: String(job.queueName ?? "").startsWith(hostQueueName("")) };
					({ source: loginSource, frees: loginFrees } = await deps.nextLogins(job, loginSource, nextAsked));
				}
				const logins = loginSource === null ? loginsAtPickup(null, await deps?.subscriptionRuntime?.defaults?.()) : loginSource.logins;
				const planOnly = [...new Set([...nextOnes(loginSource), ...heldToPlan(loginSource)])];
				// Issue #1606: what is decided of who pays at each login. Null where no login was asked for: then no credit is open to the job.
				const payers = loginSource === null ? null : loginSource.payers ?? null;
				// The model role step (issue #1145): one export, which the console's model role edit preview asks about every job in
				// line, so a role edit names the jobs this refuses by the reason this records.
				// Issue #1193: a role of candidates takes the first one this host holds (role-holds.mjs), asked only when the
				// scope lists one. An overlay this build cannot use refuses as the failover walk does.
				const wholeOf = (data) => { const { maxCostMicros, models } = effectiveJobOf(data, settings, deps?.allowedModels ?? null); return { maxCostMicros, ...(models === undefined ? {} : { models }) }; };
				const roleHolds = makeRoleHolds({
					job: withLogins(payers === null ? asked : { ...asked, ...wholeOf(asked) }, logins, { planOnly, payers }),
					models: () => {
						try { return overlayModels(); }
						catch (error) {
							if (error?.piDispatchConfig || error?.overlayLink || error?.overlayNotAFile || (typeof error?.code === "string" && !isTransientOverlayRead(error.code))) error.modelSelectionRefused = true;
							throw error;
						}
					},
					endpoints: modelEndpoints?.() ?? [],
					credential: deps?.checkProviderCredential,
					subscriptionCheck: deps?.subscriptionRuntime ? (candidate) => deps.subscriptionRuntime.check(candidate) : null,
					lookup: deps?.builtinModel,
				});
				const roleLimited = makeRoleLimited({ redis, limits, now, logins, endpoints: modelEndpoints?.() ?? [], overlay: overlayModels, builtinModel: deps?.builtinModel });
				const roleStep = await pickupModelRoles(asked, { settings, allowedModels: deps?.allowedModels ?? null, readRoles: readModelRoles, project, holds: roleHolds, limited: roleLimited, log: (event, fields) => deps?.log?.(event, { jobId: job.id, ...fields }) });
				if (roleStep.refused) { const error = new Error("the model role step refused the job"); error.modelSelectionReason = roleStep.refused; throw error; }
				if (roleStep.moved?.length) deps?.log?.("model_roles_moved", { jobId: job.id, moved: roleStep.moved });
				let effective = withLogins(roleStep.job, logins, { planOnly, payers });
				// Issue #1778: the agent that runs this job, which comes with its model: a pool's is drawn with the model below. One whose jobs do not run refuses here, before
				// a login is waited for or a list of other models is walked: pi does not take its work over. A list a person made for when a model can't run is another matter: it goes on with its next one, as a
				// pool does. A model this job worked on with pi stays pi's, by its last try's record; what is not known of a try is not taken for one.
				const agentChoice = readModelAgents(), talk = talkAgent(job.data), allowed = agentsAllowed;
				// A task keeps the agent it began with: what the job carries, else the one that had the talk it goes on in, also where nobody would choose that one today.
				const held = findAgent(job.data) ?? (talk === DEFAULT_AGENT ? undefined : talk ?? undefined);
				if (held !== undefined) effective = { ...effective, agent: held };
				const chosen = Object.keys(agentChoice).length > 0 || effective.modelSelection?.agents !== undefined;
				const goesOn = agentJobGoesOn({ ...effective, questionContinuation: job.data?.questionContinuation, followUp: job.data?.followUp }) || (chosen && talk !== null);
				refusedAgent = shutAgentOf(effective, { choice: agentChoice, allowed });
				// One that goes on without naming an agent is pi's, and another agent is no way on for it: it can't read what was said (issue #1843).
				const runs = goesOn && held === undefined ? piAlone : allowed;
				// The models of a list whose agent takes no jobs, and the job as the first of the others would run it: what a login is asked for.
				let closed = [], placeable = effective, agentOf = () => effective.agent;
				if (effective.modelSelection === undefined) {
					const list = [`${effective.provider}/${effective.model}`, ...(effective.fallbackModels ?? [])];
					// Its last try's record says which model that was, and its mark where that one never began (issue #1869). pi had it: work of another agent names that agent.
					let ran = null;
					if (agentJobRetried(job) && Object.keys(agentChoice).length > 0) {
						ran = recordReadable(priorAttemptRecord) ? modelOfTry(priorAttemptRecord) : null;
						const mark = ran === null && job.data?.agent === undefined ? await readModelAttempt(redis, modelAttemptId) : null;
						if (mark?.worked === true) ran = mark.ref;
					}
					// A recovery goes on with the model of its checkpoint alone, which pi ran.
					closed = effective.recover === true && effective.recoveryOf ? [] : goesOn ? await closedOnGoing(effective, list, { choice: agentChoice, ran, allowed: runs, onPlan: checksStart ? planPaysHere(effective, mayStart) : null }) : closedModels(effective, list, { choice: agentChoice, allowed, ran });
					const open = list.filter((ref) => !closed.includes(ref));
					if (closed.includes(list[0]) && open.length > 0) placeable = { ...effective, ...splitModelEntry(open[0]), fallbackModels: open.slice(1) };
					if (open.length === 0) { deps?.log?.("refused_agent_not_allowed", { jobId: job.id, agent: agentOfJob(effective, effective.provider, { choice: agentChoice }) }); const error = new Error("this worker runs no job with the agent of its model"); error.modelSelectionReason = AGENT_NOT_ALLOWED; throw error; }
					const first = `${placeable.provider}/${placeable.model}`, agent = agentOfJob(effective, placeable.provider, { choice: agentChoice, ran: ran === first });
					if (agent !== DEFAULT_AGENT && !agentShut(agent, allowed) && effective.agent === undefined && !goesOn) effective = { ...effective, agent };
					// Each model of a list has its own: pi goes on where a list a person made comes to one that the other agent can't run.
					agentOf = (ref) => { const own = agentOfJob(effective, splitModelEntry(ref)?.provider, { choice: goesOn ? {} : agentChoice, ran: ran === ref }); return own === DEFAULT_AGENT && job.data?.agent === undefined ? undefined : own; };
					// The one that had the work can't run the model it is to go on with: pi does, as it does with such a model of a list.
					if (list.length === 1 && held !== undefined && held !== DEFAULT_AGENT && held !== agentOf(first)) { const { agent: _gone, ...rest } = effective, own = agentOf(first); effective = { ...rest, ...(own === undefined ? {} : { agent: own }) }; }
				}
				// Issue #1605: a login lives on one machine. Asked once the job's model is known and before any is drawn or any key is
				// judged: elsewhere the job is handed back at no cost, and only the machine that keeps the login starts it.
				if (loginSource !== null && deps?.loginPlace) {
					const placed = await deps.loginPlace(placeable, loginSource, { missingSince: job.data?.loginMissingSinceMs, missingLast: job.data?.loginMissingLastMs, multiHost });
					// Moved to a login no machine has any more: back on its own, which is waited for.
					if (placed.refused && loginSource.moved && deps.nextLogins && (await deps.nextLogins.putBack(job, loginSource)) !== loginSource) throw Object.assign(new Error("the job is back on its own login"), { loginWait: { wait: "login-choice" } });
					if (placed.refused) { const error = new Error("no machine keeps the job's login"); error.modelSelectionReason = placed.refused; throw error; }
					if (placed.missingLast !== job.data?.loginMissingLastMs) await job.updateData({ ...job.data, loginMissingSinceMs: placed.missingSince, loginMissingLastMs: placed.missingLast });
					if (placed.wait) throw Object.assign(new Error("another machine keeps the job's login"), { loginWait: { wait: "subscription-owner", connection: placed.connection, owner: placed.owner } });
				}
				// Issue #1193: which candidate each role took on this host, and which roles this job left out (its class).
				if (effective.roleChoice) deps?.log?.("model_roles_chosen", { jobId: job.id, ...effective.roleChoice });
				selectedEffective = effective;
				// Taken here, before a recovery pins the checkpoint's model below: the primary is the model the trigger, the
				// deployment default or a model role names, which the job's data alone does not say (`provider` is absent when
				// the default or a role chose it), and a fallback's attempt's job no longer names it.
				failoverPrimary = effective.modelSelection === undefined && Array.isArray(effective.fallbackModels) && typeof effective.provider === "string" && typeof effective.model === "string" ? `${effective.provider}/${effective.model}` : null;
				// A random pool, a fallback list or a recovery picks the model here (`modelPickedLater`, one predicate with the
				// console's model role edit preview, issue #1150).
				if (modelPickedLater(effective)) {
					const endpoints = modelEndpoints?.() ?? [];
					let models;
					try { models = overlayModels(); }
					catch (error) {
						if (error?.piDispatchConfig || error?.overlayLink || error?.overlayNotAFile || (typeof error?.code === "string" && !isTransientOverlayRead(error.code))) {
							error.modelSelectionRefused = true;
						}
						throw error;
					}
					failoverSnapshot = { endpoints, models, set: [] };
					let recoveryModel = null;
					if (effective.recover === true && effective.recoveryOf) {
						if (!deps?.workspaceCheckpointer) { const error = new Error("the recovery store is absent"); error.modelSelectionReason = "recovery-checkpoint-absent"; throw error; }
						const read = await deps.workspaceCheckpointer.readManifest(effective.recoveryOf);
						if (read?.ok && read.manifest?.provider && read.manifest?.model) recoveryModel = `${read.manifest.provider}/${read.manifest.model}`;
						// Issue #761: a checkpoint a newer pi-dispatch wrote is not a missing one. The recovery waits for a worker
						// that reads it (`newer-release`, deferred below as the processor's own pickup would), never refused here,
						// where the refusal would use up its one attempt over a checkpoint nothing is wrong with.
						else if (read?.newer === true) throw new NewerReleaseHold("the run's checkpoint");
						// A missing checkpoint is refused by runJob's existing free gate, never replaced by a fresh model.
						else { const error = new Error("the recovery model is absent"); error.modelSelectionReason = "recovery-checkpoint-absent"; throw error; }
						if (effective.modelSelection) {
							const binding = read.modelSelection;
							if (binding?.newer) throw new NewerReleaseHold("the checkpoint model binding");
							if (binding?.unavailable) throw new InfraRetry("the checkpoint model binding could not be read", { reason: "container-never-started", budgetReserved: false });
							if (!binding || binding.invalid || binding.ref !== recoveryModel) { const error = new Error("the checkpoint model binding is absent"); error.modelSelectionReason = "model-selection-continuation-unavailable"; throw error; }
							effective = { ...effective, modelSelectionRecovery: binding };
						}
						const ref = splitModelEntry(recoveryModel);
						if (!ref) { const error = new Error("the recovery model is invalid"); error.modelSelectionReason = "recovery-checkpoint-absent"; throw error; }
						effective = { ...effective, provider: ref.provider, model: ref.model };
					}
					const retry = Number(job.attemptsMade) > 0 || Number(job.stalledCounter) > 0;
					// Issue #761: a retry whose previous attempt's record a newer pi-dispatch wrote, with no model attempt key to
					// lock to. That record's `reason`, `budgetReserved` and `exitCode` are outside its stable core, so it cannot
					// say the attempt never started a container, and the selection would refuse the retry
					// (`model-failover-no-candidate`) rather than start over from the primary. That refusal comments (the refusal
					// net's, issue #969), records, uses up a forge delivery and disarms a one-shot over work nothing is wrong with;
					// the job waits instead, as it does for every store this build cannot read, until a host that reads the record
					// takes it or a later record replaces it. Exactly that case and no other: a model attempt key keeps the lock to
					// its model, and a record this build can read keeps today's answers. The key is read here only in that case
					// (the selection reads it again when it is there), and a throw is the selection's own read failing, handled
					// below as such.
					// The record is the pickup's (`priorAttemptRecord`), which counts only when it is this job's previous
					// attempt's (`recordOfThisJob`, `ownPrior` at the pickup's read): one an older job left under a reused id, or an
					// earlier attempt's, says nothing about the attempt being retried, so the retry is judged as one with no
					// record, never held by it. That read held each side to the rule before the higher attempt was kept, so a
					// stale record at a higher attempt on one side hides nothing on the other, and one read serves the hold,
					// `retryNeverStarted` below, `earlier` and the touches alike (issue #811).
					let continuation = null;
					if (effective.modelSelection && !recoveryModel && (effective.resume === true || effective.parkedReply === true || effective.approvalRequestId)) {
						if (typeof deps.readModelSelectionContinuation !== "function" && (effective.parkedReply === true || effective.approvalRequestId)) { const error = new Error("the continuation model reader is absent"); error.modelSelectionReason = "model-selection-continuation-unavailable"; throw error; }
						continuation = await deps.readModelSelectionContinuation?.({ ...effective, replyReceivedAt: Number.isSafeInteger(job.data.replyReceivedAt) ? job.data.replyReceivedAt : job.timestamp });
						if (continuation?.newer) throw new NewerReleaseHold("the continuation model binding");
						if (continuation?.refused) { const error = new Error("the continuation model is unavailable"); error.modelSelectionReason = continuation.refused; throw error; }
						if (continuation?.ref) effective = { ...effective, modelSelectionContinuation: continuation };
					}
					const random = effective.modelSelection !== undefined;
					const leftOut = leftForNeeds(effective, { choice: agentChoice, packages: deps?.packagesStaged?.() === true, agentOf });
					const waitMayApply = (random || effective.fallbackModels !== undefined) && retry && !recoveryModel;
					priorRecordNewer = waitMayApply && priorAttemptRecord !== null && !recordReadable(priorAttemptRecord) && (random ? randomSelectionId && await readModelSelection(redis, randomSelectionId) : await readModelAttempt(redis, modelAttemptId)) === null;
					const selection = priorRecordNewer ? {} : !random && effective.fallbackModels === undefined ? { job: effective } : await pickPaidLast((subscriptionCheck) => (random ? selectRandomModelJob : selectFailoverJob)(effective, {
						redis, id: random ? randomSelectionId : modelAttemptId, retry,
						attempt: attemptsBefore + 1,
						lockedModel: recoveryModel ?? continuation?.ref ?? null,
						randomInt: deps?.randomInt,
						...(random && loginSource?.turnsAt !== undefined ? { loginTurns: true } : {}),
						...(random ? { agentChoice, goesOn, agentAllowed: allowed, agentRoom: deps?.agentRuntime ? poolAgentRoom(leftOut, (candidate) => deps.agentRuntime.check(candidate, { attemptId: subscriptionAttemptId })) : null } : { closed, agentOf, goesOnPlan: goesOn && loginSource?.onPlan === true }),
						subscriptionPolicyCheck: deps?.subscriptionRuntime?.inspectPolicy ? (candidate) => deps.subscriptionRuntime.inspectPolicy(candidate) : null,
						releaseEndpoints: async () => { await releaseAllHolds({ candidateEndpoints: endpointHolds.splice(0) }); failoverSnapshot.set = []; },
						// Read from a record this build can read only (issue #761): a newer one's `reason`, `budgetReserved` and
						// `exitCode` are outside its stable core. Such a record is no usable prior record, so the retry goes by the
						// model attempt key alone, locked to the model it names (with no key the job waited above), never started
						// over from the primary on a record this build cannot vouch for. Nor on another job's (issue #811): the
						// record is this job's previous attempt's or none, so an older job's `container-never-started` under a
						// reused id cannot start this retry over from the primary after an attempt that may have spent.
						recoveryModel, retryNeverStarted: (random && Boolean(loginSource?.moved)) || triedInVain(priorAttemptRecord), ...(random ? {} : { retryIdle: recordReadable(priorAttemptRecord) && priorAttemptRecord.budgetReserved === false && priorAttemptRecord.exitCode === null }), models, limits, now, log: deps?.log,
						// What a candidate's model windows are judged against: 0 for a zero-rated candidate and (issue #1008) for one
						// on a notional subscription, whose model rows leave the ledgers at the reserve step; its cap otherwise.
						reservationFor: (candidate, checked = null) => (isOthers(candidate) ? 0 : candidateWindowReservation(candidate, checked, { modelEndpoints: failoverSnapshot, builtinModel: deps?.builtinModel })),
						subscriptionCheck,
						checkCandidate: async (candidate) => {
							// Issue #1778: held to a login, on a machine that knows of none: its API key is no way out.
							// Another agent brings its own sign-in, which `agentRuntime` has asked for: pi's key or login is nothing to it.
							const bad = isOthers(candidate) ? (leftOut(candidate) ? AGENT_LACKS : null) : !deps?.subscriptionRuntime && needsLogin(candidate, candidate.provider) ? "provider-unconfigured" : await (deps?.checkFailoverCandidate ? deps.checkFailoverCandidate(candidate, { models, endpoints }) : checkFailoverCandidate(candidate, { models, endpoints, credential: deps?.checkProviderCredential, lookup: deps?.builtinModel }));
							// Issue #1580: a model whose provider, or whose payer, is behind a fault is not drawn while another is free.
							const held = bad || faultFacts === null ? null : await deps.faults.holds(job, deps.faults.facts(job, candidate), { look: true });
							if (held) faultOfPool = held;
							return bad ?? (held ? "fault" : null);
						},
						acquireEndpoints: async (candidate) => {
							const set = [...new Map(endpointSetFor({ models, job: candidate, endpoints }).map((endpoint) => [endpoint.id, endpoint])).values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
							const held = [];
							for (const endpoint of set) {
								if (!endpointSlots.tryAcquire(endpoint.id, endpoint.slots)) {
									await releaseAllHolds({ candidateEndpoints: held });
									return false;
								}
								let fleet = null;
								try { if (endpointLease && !isPerMachineHost(endpoint.host)) fleet = await endpointLease.acquire(job.id, { slots: endpoint.slots, keyArgs: [hash16(endpoint.id)] }); }
								catch (error) { held.push({ id: endpoint.id, fleet: null }); await releaseAllHolds({ candidateEndpoints: held }); throw error; }
								held.push({ id: endpoint.id, limit: endpoint.slots, leased: fleet !== null, fleet });
								if (endpointLease && !isPerMachineHost(endpoint.host) && !fleet) {
									await releaseAllHolds({ candidateEndpoints: held });
									return false;
								}
								if (fleet?.degraded) deps?.log?.("endpoint_lease_degraded", { jobId: job.id, endpoint: endpoint.id });
							}
							endpointHolds.push(...held);
							failoverSnapshot.set = set;
							return true;
						},
					}), checksStart ? (candidate) => mayStart(candidate) : null);
					selectedEffective = selection.job ?? null;
					chosenModel = selection.ref ?? null;
					chosenOnPlan = selection.onPlan === true;
					randomSelection = selection.selection ?? null;
					// A pool's own choice says it where a worker of an older release had that try, which wrote no mark.
					chosenWorked = random ? retry && ((await readModelAttempt(redis, modelAttemptId))?.worked ?? randomSelection?.phase === "execution-possible") : selection.worked === true;
					if (selection.newer) priorRecordNewer = true;
					// Issue #1843: a later try is noted right before its container (below) and not as it is picked: one that then has to wait has run nothing, and would be held to that model from there on, whatever else of its list has room.
					if (chosenModel && !retry) await writeModelAttempt(redis, modelAttemptId, { ref: chosenModel, modelWhy: selectedEffective.modelWhy, onPlan: chosenOnPlan });
					selectionRefused = selection.refused ?? null;
					selectionWait = selection.wait ? selection : null;
				}
				if (selectedEffective && !selectionRefused && !selectionWait && (isOthers(selectedEffective) || deps?.subscriptionRuntime)) {
					const subscription = await mayStart(selectedEffective);
					if (!subscription.ok) await endUsageHold(subscription);
					if (!subscription.ok) {
						if (subscription.unavailable) throw new Error("subscription state unavailable");
						if (subscription.wait) {
							selectionWait = subscription;
							if (randomSelection && subscription.wait === "subscription-quota") {
								selectionWait = { ...subscription, until: Math.min(subscription.until, now() + 60_000), resetAt: subscription.status?.until ?? null };
								if (subscription.auxiliary !== true && !selectedEffective.modelSelectionContinuation && !selectedEffective.recoveryOf && subscription.status?.state === "exhausted" && subscription.status.bindingValid !== false) {
									const allowed = await allowModelSelectionQuotaReselection(redis, randomSelectionId, randomSelection, { beforeStart: true, quotaConfirmed: true });
									if (allowed.ok) { randomSelection = allowed.state; selectionWait.until = now() + 1_000; }
								}
							}
						} else selectionRefused = subscription.reason;
					}
					// Issue #1605: decided. Everything after this, up to the container's last renewal, asks for these logins by id.
					else {
						selectedEffective = withoutHelpers(pinLogins(selectedEffective, subscription.managed), subscription.omitted);
						if (subscription.mayMiss) selectedEffective = { ...selectedEffective, mayMiss: subscription.mayMiss };
						helpersMissing = subscription.omitted ?? [];
						for (const { model, why } of helpersMissing) deps?.log?.("auxiliary_model_omitted", { jobId: job.id, model, why });
						onExtraUsage = (Array.isArray(subscription.managed) ? subscription.managed : []).filter((row) => row.onExtraUsage === true).map((row) => row.provider);
						// Issue #1751: money on the bill, so a next login with room for a model that is full here goes before it. The job is on that
						// one now, and is taken up again at once: its model is chosen for the login it is on.
						if (onExtraUsage.length > 0 && nextAsked !== null && (await deps.nextLogins.beforePaid(job, loginSource, nextAsked)) !== loginSource) selectionWait = { wait: "login-choice", until: now() + 1_000 };
					}
				}
			} catch (error) {
				if (error instanceof NewerReleaseHold) { priorRecordNewer = true; newerModelState = error.what; }
				else if (error?.ranOnCredit) await endRanOnCredit();
				else if (error?.loginWait) selectionWait = { ...error.loginWait, until: now() + NEVER_FITS_RECHECK_MS };
				else if (error?.modelSelectionReason) selectionRefused = error.modelSelectionReason;
				else if (error?.modelSelectionRefused) selectionRefused = job.data.modelSelection ? "model-selection-no-candidate" : "model-failover-no-candidate";
				else selectionError = error instanceof InfraRetry ? error : new InfraRetry("the model candidates could not be read", { cause: error, reason: "container-never-started", budgetReserved: false });
			}
		}
		// The selection's two deferrals, through one exit that gives every hold back first: a retry whose previous record a
		// newer pi-dispatch wrote (issue #761, above; the selection did not run, so it named no wait), or a wait the
		// selection or the subscription check named.
		if (!priorRecordNewer && selectionWait?.wait === LOGIN_SIGNED_OUT_WAIT) {
			// Its end is an ending like any other, reported by the record and release try below.
			selectionError = await signInExpired(selectionWait.connection ?? null);
			if (selectionError !== null) selectionWait = null;
		} else if (!priorRecordNewer && selectionWait) {
			selectionError = await creditExpired(selectionWait);
			if (selectionError !== null) selectionWait = null;
		}
		if (priorRecordNewer || selectionWait) {
			await releaseAllHolds();
			if (priorRecordNewer) {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: newerModelState, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { project, ...newerOf(newerModelState) });
			}
			selectionWait = waitForFirst(selectionWait, loginFrees, now(), { own: Boolean(loginSource?.moved) });
			// Issue #1298: a selection walk names every candidate it looked at; a subscription check on one model names that one.
			const named = selectionWait.wait === "login-choice" ? {} : selectionWait.models ? { strategy: selectionWait.strategy, models: selectionWait.models } : modelWaitOf(selectedEffective ?? job.data, selectionWait.wait, selectionWait.resetAt ?? selectionWait.status?.until, chosenModel);
			await deferTo(job, token, LOGIN_FULL_WAITS.includes(selectionWait.wait) ? byTurn(selectionWait.until) : selectionWait.until, selectionWait.wait, { project, resetAt: selectionWait.resetAt ?? selectionWait.status?.until, connection: selectionWait.connection, credit: selectionWait.credit, ...passedOver(selectionWait), ...(selectionWait.owner ? { owner: selectionWait.owner } : {}), ...(selectionWait.wait === LOGIN_SIGNED_OUT_WAIT ? waitEnds() : heldToCredit(selectionWait)), ...named });
		}

		// Issue #1580: every candidate it may take is refused or behind a fault, so it waits for that rather than end.
		if (faultOfPool !== null && ["model-selection-no-candidate", "model-failover-no-candidate"].includes(selectionRefused)) {
			await releaseAllHolds();
			await deferTo(job, token, faultOfPool.until, "fault", faultNamed(faultOfPool));
		}
		// Issue #1580: the same question, now that the model and who pays for it are known. Asked of a job that is refused for its sign-in too: a
		// fault holds that one, or it would be refused anew each time it comes back.
		if (faultFacts !== null && selectedEffective) {
			faultFacts = deps.faults.facts(job, selectedEffective);
			const held = await deps.faults.holds(job, faultFacts);
			if (held) {
				await releaseAllHolds();
				await deferTo(job, token, held.until, "fault", faultNamed(held));
			}
		}

		// THE MODEL ENDPOINT GATE (issue #503, INT-MODEL-ENDPOINTS-FILE-CONTRACT). A declared local model server
		// has a fixed number of parallel slots, and nothing else bounds how many jobs pile onto it: three per host
		// on several hosts, each metering $0. So a job whose main model, or any model on its effective allowed-model
		// list (issue #502: `run.models`, else PI_ALLOWED_MODELS), is served by a declared endpoint takes one of each
		// such endpoint's slots here and holds it until its container is gone (`endpointSetFor`). An UNRESTRICTED job's
		// set is its main model's alone, so its mid-run switch to another declared model is not counted, a named residual.
		//
		// LOCAL JOBS TAKE IT TOO, where they skip the fleet scope lease: a folder path carries no identity across
		// hosts, but an endpoint is one physical server whoever calls it.
		//
		// Two halves, like the scope's: the in-process bound (`endpointSlots`, shared by both Workers like the host
		// slot) and the fleet lease, which exists only with a declared worker name. A Valkey fault fails the fleet
		// half OPEN, and the in-process bound underneath is then the whole bound for this host, said in the log.
		//
		// In ID ORDER, so two jobs on two shared endpoints cannot each hold one and wait on the other: every job
		// asks in the same order, which is what rules the cycle out. On any miss EVERYTHING taken so far goes back
		// (endpoint holds, the scope's fleet claim, its in-process slot, the host slot) before the deferral: an
		// in-process release is not idempotent, so a slot kept across a deferral is one this host never gets back,
		// and a deferred job holding slots would starve the jobs that could run.
		//
		// A deferral, never a refusal: a full server is transient state (CONST-RETRY-INFRA-ONLY), and it is free,
		// decided before any token, clone or reservation (CONST-BUDGET-BEFORE-TOKENS). Skipped when the settings
		// are unreadable or invalid: that job is refused or retried below without starting anything.
		//
		// One snapshot per pickup (the endpoints, the overlay models, the derived set), handed to runJob as
		// `modelEndpoints` so a later gate reads the same declaration this one leased against. With no endpoints
		// declared the overlay is not even read, and the job touches nothing new: no command, no key, no field.
		let endpointSnapshot = failoverSnapshot;
		if (failoverSnapshot === null && !selectionError && !selectionRefused && handedOn === null && modelEndpoints && !settingsThrew && !settings?.invalid) {
			let endpoints = [];
			let models = null;
			let set = [];
			// A failure to READ the overlay (any errno `readOverlayModels` rethrows), carried in the snapshot with its code,
			// so the credential gate gives no keyless verdict on it. The model gate runs first and reads the file too: it
			// refuses every job on a permanent errno (EACCES, EISDIR...) or a models.json that is a link, and retries a
			// transient errno (issue #552), so the credential gate sees this only when the read failed here and not there.
			// Absent, or not valid JSON, is determinate.
			let modelsUnreadable = null;
			try {
				endpoints = modelEndpoints() ?? [];
				if (endpoints.length > 0) {
					try {
						models = overlayModels();
					} catch (err) {
						// FAIL OPEN, and say so: an overlay models.json that does not parse names no endpoint for any model, and
						// refusing here would refuse every job on a hosted model too. The job runs without an endpoint slot.
						// A FIXED reason, never the error's message: a JSON.parse message quotes the file's text around the fault,
						// and models.json holds keys (PR #518's gate measured one in this line). The settings reader's posture.
						// An fs error is named by its code: `readOverlayModels` returns null for absence and rethrows every other
						// errno as-is (PR #520 round 2), carried for the gate, which retries rather than calling the provider keyless.
						// A configError is determinate: the file was read and is not JSON, or not an object (`[]`), and is named as
						// such, never as "unreadable", which is the fs-error wording.
						const reason = typeof err?.code === "string" ? err.code : err?.overlayLink === true ? "overlay models.json is a link" : err?.overlayNotAFile === true ? "overlay models.json is not a regular file" : /not valid JSON/.test(String(err?.message)) ? "overlay models.json is not valid JSON" : err?.piDispatchConfig === true ? "overlay models.json is not a valid models.json" : "overlay models.json is unreadable";
						deps?.log?.("endpoint_models_unreadable", { jobId: job.id, reason });
						if (typeof err?.code === "string") modelsUnreadable = { code: err.code };
					}
					// ONE hold per endpoint id: a set naming an endpoint twice would take its slot and then wait on itself,
					// forever on `slots: 1`. Deduplicated before the sort, so the order rule sees each endpoint once.
					const byId = new Map();
					for (const e of endpointSetFor({ models, job: selectedEffective ?? effectiveJobOf(job.data, settings, deps?.allowedModels ?? null), endpoints })) if (!byId.has(e.id)) byId.set(e.id, e);
					set = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
				}
			} catch (err) {
				// The derivation reads data only, so this is a defect, not a state: the job runs unbounded and the log says so.
				deps?.log?.("endpoint_gate_unavailable", { jobId: job.id, reason: scrubCredentials(err?.message) });
				set = [];
			}
			endpointSnapshot = { endpoints, models, set, ...(modelsUnreadable ? { modelsUnreadable } : {}) };
			for (const endpoint of set) {
				let where = null;
				let fleet = null;
				if (!endpointSlots.tryAcquire(endpoint.id, endpoint.slots)) {
					where = "host";
				} else if (endpointLease && !isPerMachineHost(endpoint.host)) {
					// A host alias NAME is a DIFFERENT server on every machine (PR #518's gate: two Macs each declaring
					// host.docker.internal shared one fleet bound), so every other host, any address included, takes the
					// fleet half; the in-process bound above is exact for a server only this host reaches.
					fleet = await endpointLease.acquire(job.id, { slots: endpoint.slots, keyArgs: [hash16(endpoint.id)] });
					if (!fleet) {
						// Taken in process above, so it goes back through the one release with every other hold.
						endpointHolds.push({ id: endpoint.id, fleet: null });
						where = "fleet";
					} else if (fleet.degraded) {
						deps?.log?.("endpoint_lease_degraded", { jobId: job.id, endpoint: endpoint.id });
					}
				}
				if (where !== null) {
					await releaseAllHolds();
					// Issue #1074: a line when the wait starts, and again only if the job comes to wait for another endpoint.
					noteWaitEpisode("endpoint", job, "endpoint_busy_deferred", { jobId: job.id, endpoint: endpoint.id, where, delayMs: ENDPOINT_BUSY_RECHECK_MS }, { delayMs: ENDPOINT_BUSY_RECHECK_MS, cause: endpoint.id });
					await deferTo(job, token, nowMs + ENDPOINT_BUSY_RECHECK_MS, "endpoint", { project, endpoint: endpoint.id });
				}
				endpointHolds.push({ id: endpoint.id, limit: endpoint.slots, leased: fleet !== null, fleet });
			}
			// Every endpoint slot the job needs is its own: a wait for one is over (issue #1074).
			endWaitEpisode("endpoint", job, "endpoint_busy_ended");
		}

		// THE PRIVATE ENDPOINT GATE (issue #918, INT-PRIVATE-ENDPOINTS-FILE-CONTRACT). The private endpoints a job's trigger
		// grants it, read against THIS host's declaration once per pickup; the processor's free gate decides on the same
		// read (`privateEndpointsDeclared`), so a job takes no slot on a host that then hands it on or refuses it. Each
		// endpoint that declares `slots` takes one, under `private:<id>`, in id order AFTER the model endpoints' holds, so
		// the order rule that rules out a cycle holds across both. Its own step, after BOTH the main gate above and the
		// failover branch: inside the failover's `acquireEndpoints` a full device would read as "skip this model" and push
		// the job onto a fallback model (model-failover.mjs), and nested in the main gate a host with no model endpoint
		// would take no private slot at all. The fleet half is keyed `private:<id>`, never the bare id, so a model endpoint
		// and a private endpoint that share an id on two hosts never share a bound. No `slots`, no hold at all. A full
		// device defers, never refuses (CONST-RETRY-INFRA-ONLY), with everything taken so far given back.
		let privateDeclared = [];
		// Whether this pickup took (or needed none of) every slot the job's private endpoints declare: false when the
		// recheck here did not confirm the grant or an id is not declared. The processor holds a job it would grant
		// while this is false, so a job never runs on a device without its slot.
		let privateHeld = false;
		const privateIds = Array.isArray(job.data?.privateEndpoints) ? [...new Set(job.data.privateEndpoints.filter((id) => typeof id === "string"))].sort() : [];
		// The live recheck first, the one the processor makes again before it decides (a file read, free): a job its trigger
		// no longer grants, or whose file cannot be read or is newer, takes no slot, so it is never left waiting on a device
		// it will be refused. Only the processor's answer refuses or holds.
		let privateLive = privateIds.length > 0;
		if (privateLive && typeof deps?.checkPrivateEndpoints === "function") {
			try {
				privateLive = (await deps.checkPrivateEndpoints(job.data, { queueJobId: job.id }))?.ok === true;
			} catch {
				privateLive = false;
			}
		}
		if (privateEndpoints && privateIds.length > 0 && !settingsThrew && !settings?.invalid) {
			// Read whenever the job names one, whatever the recheck said here: the processor decides on this read, and its own
			// recheck may answer otherwise a moment later.
			try {
				privateDeclared = privateEndpoints() ?? [];
			} catch (err) {
				// The declaration is a ref the boot and the watcher fill; a throw here is a defect, and the job is then this
				// host's to refuse or hand on (it declares nothing), never one run without its grant.
				deps?.log?.("private_endpoint_gate_unavailable", { jobId: job.id, reason: scrubCredentials(err?.message) });
				privateDeclared = [];
			}
			const set = privateIds.map((id) => privateDeclared.find((e) => e?.id === id));
			if (privateLive && set.every(Boolean)) {
				privateHeld = true;
				for (const endpoint of set.filter((e) => Number.isInteger(e.slots))) {
					const key = `private:${endpoint.id}`;
					let where = null;
					let fleet = null;
					if (!endpointSlots.tryAcquire(key, endpoint.slots)) {
						where = "host";
					} else if (endpointLease && !isPerMachineHost(endpoint.host)) {
						fleet = await endpointLease.acquire(job.id, { slots: endpoint.slots, keyArgs: [hash16(key)] });
						if (!fleet) {
							endpointHolds.push({ id: key, fleet: null });
							where = "fleet";
						} else if (fleet.degraded) {
							deps?.log?.("endpoint_lease_degraded", { jobId: job.id, endpoint: endpoint.id });
						}
					}
					if (where !== null) {
						await releaseAllHolds();
						noteWaitEpisode("private-endpoint", job, "private_endpoint_busy_deferred", { jobId: job.id, endpoint: endpoint.id, where, delayMs: ENDPOINT_BUSY_RECHECK_MS }, { delayMs: ENDPOINT_BUSY_RECHECK_MS, cause: endpoint.id });
						await deferTo(job, token, nowMs + ENDPOINT_BUSY_RECHECK_MS, "private-endpoint", { project, endpoint: endpoint.id });
					}
					endpointHolds.push({ id: key, limit: endpoint.slots, leased: fleet !== null, fleet });
				}
				endWaitEpisode("private-endpoint", job, "private_endpoint_busy_ended");
			}
		}

		// THE HOST BUDGET GATE (issue #596, phase 2, DES-HOST-BUDGET), LAST of the gates, so a job waits on the budget only
		// when the budget is its only obstacle: a job a scope, its project's `concurrent` or an endpoint deferred never got
		// here, so its hold (if it had one) is suspended rather than kept (`processor` above). Synchronous: the ledger is
		// read, decided on and written with no await between, so two pickups on this host never both take the same room.
		// A deferral, never a refusal: a full host is transient state (CONST-RETRY-INFRA-ONLY), and it is free. Two whys make
		// no waiter: `running-here` (the ledger already holds this job id: another pickup of it still runs here, or its
		// container outlived it as an orphan) and `unseeded` (the job containers left from before this worker started are
		// not listed yet, so nothing is admitted).
		// Skipped when the settings are unreadable or invalid: that job is refused or retried below without a container.
		//
		// The gate is told the job's VENUE (the name it names, null for the default) and the container NAME this pickup
		// will use (gate round 2 of phase 2): an unread boot listing blocks only its own venue's jobs, and a
		// seeded survivor or orphan whose container carries this name defers the job `running-here`, since its
		// `docker run` would create a container of that very name, which the sweep would take for the survivor. A name the
		// venue cannot build is null here; the registry's refusal below records that job.
		if (hostBudget && !settingsThrew && !settings?.invalid) {
			let budgetName = null;
			try {
				budgetName = containerName({ ...job.data, id: job.id });
			} catch {
				budgetName = null;
			}
			const verdict = hostBudget.gate({ ...(localWorkspace ? { workspaceKey: localWorkspace.key } : {}), id: job.id, ticket: budgetState.ticket, dueAt: dueInLineMs(job), project, size, venue: job.data?.backend ?? null, name: typeof budgetName === "string" ? budgetName : null, getState: typeof job.getState === "function" ? () => job.getState() : null, limits });
			if (!verdict.admitted) {
				await releaseAllHolds();
				budgetState.budgetDeferred = true;
				// Issue #1074: a line when the wait starts, and again only when its `why` changes (the boot listing read, the
				// share no longer the obstacle), never at a wake that changed nothing: 400 lines an hour a job before.
				noteWaitEpisode("host-budget", job, "host_budget_deferred", { jobId: job.id, project, why: verdict.why, rank: verdict.rank, memMiB: size.memMiB, cpuCenti: size.cpuCenti, delayMs: BUDGET_RECHECK_MS }, { delayMs: BUDGET_RECHECK_MS, cause: verdict.why });
				if (verdict.why === "workspace-unseeded") await deferTo(job, token, nowMs + BUDGET_RECHECK_MS, "workspace-unseeded", { project });
				if (verdict.why === "workspace-orphan") await deferTo(job, token, nowMs + BUDGET_RECHECK_MS, "workspace-orphan", { project });
				// Issue #1610: with the size it asks for, which only this pickup knows: a trigger may set its own, read from this host's file.
				await deferTo(job, token, nowMs + BUDGET_RECHECK_MS, "host-budget", { project, budgetWhy: verdict.why, memMiB: size.memMiB, cpuCenti: size.cpuCenti });
			}
			budgetHeld = true;
			endWaitEpisode("host-budget", job, "host_budget_ended");
		}

		let startedAt;
		let timer;
		// Issue #888: the job's ceiling (`max-minutes`, only when one is set) and the renewal of its fleet claims.
		let maxTimer = null;
		// Issue #1055: when that ceiling falls, on this processor's clock, for the warning before it (`timeLimit` below).
		let maxDeadlineAt = null;
		let claimRefresh = null;
		let subscriptionDeadlineAt = null;
		// Issue #1046: whether this attempt asked the subscription runtime to prepare (which may claim a connection's trial),
		// the job it asked for, and whether it asked for a container. Per job, in this closure: `deps` is shared by
		// concurrent jobs. An attempt that claimed a trial and then provably never reached the provider gives the trial back
		// (`releaseUnstartedTrial`, subscription-runtime.mjs), on the runtime's never-started verdict (the catch below) or
		// on a refusal returned before any container was asked for (the result path below). Never a throw: the job's own
		// outcome stands, and a release that failed leaves the trial to its next retest, which the log line says.
		let subscriptionPreparedFor = null;
		let containerAsked = false;
		// Issue #1592: this attempt met its subscription's limit after its tools ran, by this host's own reading (`runContainer`
		// below), so nothing may start the job again from the beginning.
		let limitAfterTools = false;
		// Issue #1846: a full plan refused this attempt before it did or cost a thing, and the pool draws again at once.
		let limitRedraws = false;
		// Issue #1593: which answer of a plan's usage reading held this pickup, a token for the log.
		let usageUnreadWhy = null;
		const releaseUnstartedTrial = async () => {
			if (subscriptionPreparedFor === null || typeof deps?.subscriptionRuntime?.releaseUnstartedTrial !== "function") return;
			try { await deps.subscriptionRuntime.releaseUnstartedTrial(subscriptionPreparedFor, { attemptId: subscriptionAttemptId }); }
			catch (cause) { deps.log?.("subscription_trial_release_failed", { jobId: job.id, reason: typeof cause?.code === "string" ? cause.code : "error" }); }
		};
		let cancelPoll;
		let cancelPolling = false;
		// The poll tick in flight, KEPT (gate round 2 of PR #479), so the error handler can stop the poll and wait for it
		// before it asks whether the job was cancelled: a flag says a tick runs, only its promise says when it is done.
		let cancelTick = null;
		// THE ONE STOP (gate rounds 2 to 4 of PR #479), used wherever this job's outcome is about to be decided: at the
		// container's observed exit, when runJob returns, and in the error handler. `pollStopped` is set first and read by
		// the tick synchronously right before it aborts and acknowledges, so after a stop no cancel is ever acknowledged;
		// a tick already past that point has aborted the signal and writes its ack before the stop's await returns. So
		// "acknowledged" and "the signal says operator-cancel" are the same fact by the time anything is decided, except
		// for a signal a time limit had already aborted, whose reason a later cancel does not change (`cancelAsked`).
		//
		// BOUNDED (gate round 4 of PR #479): the worker's Valkey client queues commands while offline, so a tick's read can
		// hang for a whole outage, and an unbounded await held the job's outcome (its record, comment and slot) with it: a
		// restart in that window lost the record. The bound is safe because the flag is set FIRST: a read still hanging
		// returns without acknowledging, and a tick already past the flag check aborted the signal synchronously, so the
		// decision sees the cancel even while its ack write waits. Said once per job when the bound is hit.
		let pollStopped = false;
		let stopBoundSaid = false;
		// Issue #1104: whether the poll handed a cancel to `cancelJob` during this attempt. Set BEFORE the call, so a cancel
		// the stop's bound cut short still counts. It is needed beside the signal: a cancel acknowledged after a time limit
		// already aborted the signal leaves `signal.reason` the time limit's, so the signal alone cannot say a person asked
		// for the job to end, and a stop a person asked to end must never be retried as never-started.
		let cancelAsked = false;
		// Issue #1104: whether a cancel request is waiting that the poll has not read yet. Read once, for a killed client's
		// result, before it is classified; never acknowledged or consumed here (its requester then reads the job's record,
		// as for any request that lands while the outcome is decided). BOUNDED like the poll's stop (`cancelStopBoundMs`):
		// it runs after the abort bound has resolved, so a Valkey that stays connected and stops answering would otherwise
		// hold the job's record and its completion, the hang this issue is about. A read that fails or runs past the bound
		// counts as a request: the job is then recorded as the stop it was, the direction that retries nothing.
		const cancelPending = async () => {
			if (typeof redis?.get !== "function") return false;
			let bound;
			const read = Promise.resolve()
				.then(async () => (await redis.get(cancelReqKey(job.id))) != null || (await redis.get(agentCancelReqKey(job.id))) != null)
				.catch(() => true);
			const late = new Promise((resolve) => {
				bound = setTimeout(() => resolve(true), cancelStopBoundMs);
				bound.unref?.();
			});
			try {
				return await Promise.race([read, late]);
			} finally {
				clearTimeout(bound);
			}
		};
		// Issue #1104: whether the worker is shutting down (createWorker's `stop`), read when a killed client is classified.
		// A seam that throws reads as shutting down, the direction that retries nothing.
		const shuttingDownNow = () => {
			try {
				return shuttingDown() === true;
			} catch {
				return true;
			}
		};
		const stopCancelPoll = async () => {
			pollStopped = true;
			clearInterval(cancelPoll);
			if (!cancelTick) return;
			let bound;
			const hit = await Promise.race([
				Promise.resolve(cancelTick).then(
					() => false,
					() => false,
				),
				new Promise((resolve) => {
					bound = setTimeout(() => resolve(true), cancelStopBoundMs);
					bound.unref?.();
				}),
			]);
			clearTimeout(bound);
			if (hit && !stopBoundSaid) {
				stopBoundSaid = true;
				deps?.log?.("cancel_poll_stop_bounded", { jobId: job.id, boundMs: cancelStopBoundMs });
			}
		};
		let onAbort;
		try {
			// Nothing between the acquire above and the main `try` below may throw unguarded: the releasing
			// finally belongs to THAT try, so an unguarded throw here would leak the hold and wedge the
			// scope until a worker restart. Nothing in this block throws past its own guards (setTimeout,
			// setInterval and addEventListener on the bullmq-allocated controller are total at processor arity
			// 3, and the cancel poll's redis reads happen inside its own guarded ticks). `containerName` is the
			// exception, and it is named: the registry's refusal of an unheld venue is caught at the call, and
			// anything else it throws propagates to the catch below, which releases what was acquired.
			startedAt = new Date().toISOString();
			// What this host offered as the job took its slot (issue #599, INT-RUN-HISTORY-FILE-CONTRACT): the live slot
			// count, the host budget (null without one; `recordedCapacity` writes its `Infinity` as "off") and the CPUs the OS
			// reports. Each read guarded: this block must not throw (above), and a fact that cannot be read is unknown, never
			// a reason to fail a job that is about to run.
			capacity = capacityNow();
			// This host runs the job from here on (issue #599, phase 2): its entry, at the same instant as `startedAt`, given
			// back by `releaseAllHolds` on every exit. `add` is total, so this block still cannot throw.
			runningKey = runningJobs.add({ id: job.id, project, memMiB: size.memMiB, cpuCenti: size.cpuCenti, at: Date.parse(startedAt), holdMicros: 0, holdAt: Date.parse(startedAt), counted: { moving: false, parts: [] } });
			// Issue #1136: the attempt's `started` line, at the same instant, with the venue the job names or this worker's
			// default and the record's attempt number (`attemptsMade + 1`). The feed never throws, so this block still cannot.
			lifecycleFeed?.write("started", { jobId: job.id, venue: job.data?.backend ?? deps?.defaultVenue ?? null, attempt: (Number.isInteger(job.attemptsMade) && job.attemptsMade >= 0 ? job.attemptsMade : 0) + 1, ...lifecycleJobFields(job.data) });
			// Issue #1357: the title of the item this run is on, as the delivery (or a dated request's fresh read) gave it, for
			// the operators' Tasks board. Handed the data and when the job was queued, and never awaited; its writer never
			// throws, so this block cannot.
			deps?.noteWorkTitle?.(job.data, job.timestamp);
			// Issue #888: the limits, read once here like the capacity. A malformed queued value counts as unset and is said
			// by name. Total: `effectiveJobLimits` never throws, so this block still cannot.
			jobLimitsNow = effectiveJobLimits(job.data, (() => {
				try {
					return jobLimits() ?? {};
				} catch {
					return {};
				}
			})());
			const malformedLimits = malformedJobLimits(job.data);
			if (malformedLimits.length > 0) deps?.log?.("job_limits_malformed", { jobId: job.id, fields: malformedLimits });
			limitsRecord = { idleMinutes: jobLimitsNow.idleMinutes, stallMinutes: jobLimitsNow.stallMinutes, maxMinutes: jobLimitsNow.maxMinutes, basis: "wall-clock" };
			// The producer of the name both boot reapers sweep by substring. Built from the shared prefix
			// rather than typed here, so a rename cannot land in the producer and not in the sweeps (#227).
			// From the VENUE that will build the container, not from the local adapter reached for directly:
			// the abort stops this name, so the name and the stop have to come from the same backend. The
			// default keeps every wiring that predates the seam building it exactly as before.
			//
			// `job.data`, NOT `job`. This function's `job` is the BullMQ WRAPPER -- its own keys are `id` and
			// `data` -- so `job.backend` is always undefined and the registry's resolution would fall to
			// `?? defaultName` for every job, silently, on the one path where the fail-closed throw can never
			// fire because "names nothing" is exactly the case it permits. `runJob` is handed `effectiveJob`,
			// a spread of `job.data`, which is why `runContainer` and the two preflights dispatch correctly
			// while these two did not.
			// One object carrying BOTH halves: the id is the BullMQ wrapper's (it always was) and the venue is
			// the trigger's, which lives in `data`. Built once so the name and the stop cannot resolve
			// different backends -- the whole reason the name moved onto the registry in the first place.
			venue = { ...job.data, id: job.id };
			// The registry REFUSES a venue it does not hold (#277), and that one refusal is caught here.
			// Unguarded, it skipped `runJob` and every `recordRun` below, so a job naming a venue this worker
			// never built -- a producer on a newer build that knows a venue this one does not -- left NO
			// record, no refusal comment, and was retried as if the infrastructure had failed. Such a venue is
			// never blessed here (the registry refuses a blessed name it does not hold, at boot), so `runJob`
			// refuses it pre-spend -- as `backend-unblessed`, or by an earlier refusal that happens to win --
			// and records it; nothing starts, so there is no container for this name to stop. A null name
			// reaches the abort path's stop only if an abort lands in that window, and that stop fails into
			// its own log line.
			//
			// ONLY that refusal, by its code. Any other throw is a REGISTERED venue's own `containerName`
			// failing, a broken adapter: swallowing it would reserve the budget and start a container under a
			// null name that the timeout could not stop and no reaper sweeps, so it propagates as before.
			try {
				name = containerName(venue);
			} catch (err) {
				if (err?.code !== BACKEND_NOT_REGISTERED) throw err;
				name = null;
			}
			subscriptionDeadlineAt = now() + timeoutMs;
			// BullMQ has no per-job kill timer; this is ours. cancelJob raises the AbortSignal. Issue #888: the wall clock a job
			// keeps until its activity watch takes over (`onActivityArmed` clears it), and for good when none does.
			armTimer = (ms) => (timer = setTimeout(() => {
				Promise.resolve(cancelJob(job.id, "job-timeout-30m", job)).catch(() => {});
			}, ms));
			armTimer(timeoutMs);
			// Issue #888: an operator's ceiling, from the pickup, whatever the watch does. Only when one is set.
			if (jobLimitsNow?.maxMinutes) {
				maxDeadlineAt = now() + jobLimitsNow.maxMinutes * minuteMs;
				armMaxTimer = (ms) => (maxTimer = setTimeout(() => {
					Promise.resolve(cancelJob(job.id, "max-minutes", job)).catch(() => {});
				}, ms));
				armMaxTimer(jobLimitsNow.maxMinutes * minuteMs);
			}
			// Issue #888: the fleet claims this job holds are renewed while it runs (`CLAIM_REFRESH_MS` says why). Each refresh
			// acts on its own key only while the value is still this job's (`fleet-lease.mjs`), and never throws.
			claimRefresh = setInterval(() => {
				if (faultFacts !== null) void deps.faults.renew(job);
				for (const hold of [...lockHolds, ...scopeHolds, ...endpointHolds]) {
					try {
						Promise.resolve(hold?.fleet?.refresh?.()).catch(() => {});
					} catch {}
				}
			}, claimRefreshMs);
			claimRefresh.unref?.();

			// Abort (timeout OR shutdown) => stop the container. docker stop sends SIGTERM then SIGKILL
			// after the grace period; the runner exits and runContainer returns/throws.
			onAbort = () => {
				// Issue #1567: a frozen container is never stopped: the SIGTERM would wait in it and run at a thaw. Whoever holds the wait
				// (question-pause.mjs) hears this same signal and kills it.
				if (frozenAt !== null) return;
				// The JOB'S DATA goes with the name -- `job.data`, not `job`. A container name alone cannot say
				// which runtime holds it once there is more than one venue, and this call is the only thing
				// standing between a runaway job and the 30-minute bound (REQ-JOB-TIMEOUT-30M). Passing the
				// BullMQ wrapper sent every abort to the DEFAULT venue: `docker stop` on a host that never
				// held the container, rejecting into a log line while the real one kept running and kept
				// spending, with the local reaper unable to see it either.
				// The whole call is inside the try, not just its promise. `Promise.resolve(f())` evaluates `f()`
				// FIRST, so a missing or throwing `stopContainer` raises synchronously, inside an
				// AbortSignal listener, where it surfaces as an uncaughtException and takes the worker
				// process down 30 minutes into a runaway job -- killing every other in-flight job on the
				// host. Losing the kill for one job is bad; losing the process is worse.
				const note = deps.log ?? (() => {});
				try {
					Promise.resolve(stopContainer(name, venue)).catch((err) => note("stop_container_failed", { job: job.id, reason: scrubCredentials(err?.message) }));
				} catch (err) {
					note("stop_container_failed", { job: job.id, reason: scrubCredentials(err?.message) });
				}
			};
			signal.addEventListener("abort", onAbort, { once: true });

			// The operator-cancel poll (issue #287). `cancelJob` is reachable only from THIS process, so the
			// CLI and the panel leave a `cancel:req:<jobId>` key instead, and the worker that holds the job
			// answers. Polled beside the kill timer rather than subscribed, for the reasons cancel-state.mjs
			// records; one GET per 2s per active job is invisible against the 25 s abort grace. Guarded on
			// `redis.get` because bare test wirings pass a redis with only `incr`/`expire` -- they arm
			// nothing and stay byte-identical. Each tick is re-entrancy-guarded and swallows redis faults:
			// a blip may cost the ack, never the job.
			if (typeof redis?.get === "function") {
				cancelPoll = setInterval(() => {
					if (cancelPolling) return;
					cancelPolling = true;
					cancelTick = (async () => {
						try {
							const humanReq = await redis.get(cancelReqKey(job.id));
							const agentReq = humanReq == null ? await redis.get(agentCancelReqKey(job.id)) : null;
							const req = humanReq ?? agentReq;
							// Issue #1734: a person started this run anew elsewhere while this machine did not answer, so it is stopped as one
							// they cancelled. Nobody waits for the answer, and the mark stays for whatever else asks.
							if (req === null || req === undefined) {
								if (!isRecoveryArmed(job.data) || !(await wasGivenAway(redis, job)) || pollStopped) return;
								cancelAsked = true;
								deps?.log?.("job_given_away", { jobId: job.id });
								if ((await Promise.resolve(cancelJob(job.id, "operator-cancel", job)).catch(() => false)) !== false) clearInterval(cancelPoll);
								return;
							}
							// Stopped while this read was in flight: the outcome is being decided, so this request is left
							// unanswered (its requester's timeout re-reads the job), never acknowledged after the fact.
							if (pollStopped) return;
							if (job.data?.localEvent && deps.localEventRuntime) await deps.localEventRuntime.store.cancel(job.data.localEvent);
							if (pollStopped) return;
							// Bound to this worker (the injection comment in createWorker): `false` means the job
							// left the tracked map in this same instant, in which case the finally below clears
							// this interval anyway and the request's TTL reaps the key.
							cancelAsked = true;
							const took = await Promise.resolve(cancelJob(job.id, agentReq === null ? "operator-cancel" : "agent-cancel", job)).catch(() => false);
							if (took === false) return;
							// Ack first, then consume the request: losing the DEL to a blip costs one redundant
							// re-read, losing the ack costs the operator a false "nobody answered".
							await redis.set(agentReq === null ? cancelAckKey(job.id) : agentCancelAckKey(job.id), hostName, "PX", CANCEL_ACK_TTL_MS).catch(() => {});
							await redis.del(agentReq === null ? cancelReqKey(job.id) : agentCancelReqKey(job.id)).catch(() => {});
							clearInterval(cancelPoll);
						} catch {
							// Fail open: the next tick re-asks.
						} finally {
							cancelPolling = false;
						}
					})();
				}, cancelPollMs);
				// Like the abort-grace timer: this must never keep an otherwise-finished worker alive.
				cancelPoll.unref?.();
			}
		} catch (error) {
			// Release and DRAIN: this throw never reaches the main finally below, but a shared scope must never be
			// releasable twice -- a double release frees another holder's slot. Last taken, first given back.
			void releaseAllHolds();
			clearTimeout(timer);
			clearTimeout(maxTimer);
			clearInterval(claimRefresh);
			clearInterval(cancelPoll);
			throw error;
		}

		// HELD REPLIES (issue #638, DES-AWAIT-INPUT-ENDS-THE-JOB): an awaitInput run is live on its await target from here,
		// after the pause, size, wait, scope, endpoint and host-slot gates have admitted it and right before the settings
		// overlay check and `runJob` (so before the mint and the container), until the park's take or the settle stop it,
		// so a reply posted between the agent's question and the park is held instead of being deduplicated against this
		// run or dropped for the missing marker. Only with a wired settle (unwired, a held reply would never be answered)
		// and a Valkey client that can hold one. Never throws.
		const keepReplies = async () => {
			if (!holdsReplies(job.data) || typeof deps?.settleHeld !== "function" || typeof redis?.multi !== "function" || typeof redis?.eval !== "function") return;
			heldTakeRan = false;
			awaitKeeper = makeAwaitKeeper({ redis, job, host: hostName || "worker", now, log: deps?.log ?? (() => {}) });
			await awaitKeeper.start().catch(() => {});
		};
		await keepReplies();

		try {
			// The read itself happened once, above the endpoint gate; its throw lands HERE, where it always did.
			if (settingsThrew) throw settingsError;
			if (selectionError) throw selectionError;
			if (handedOn) {
				const result = handedOn;
				await settleSteer({ result });
				recordAfterGate({ job, result, startedAt, endedAt: new Date().toISOString() });
				return result;
			}
			if (selectionRefused) {
				const result = await resultToFaults({ outcome: "policy", reason: selectionRefused, exitCode: null, turns: null, tokens: null, budgetReserved: false, ...(selectionRefused === AGENT_NOT_ALLOWED && refusedAgent !== null ? { agent: refusedAgent } : {}) }, { startedAt, endedAt: new Date().toISOString() });
				await settleSteer({ result });
				recordAfterGate({ job, result, startedAt, endedAt: new Date().toISOString() });
				return result;
			}
			if (settings.invalid) {
				// A present-but-invalid overlay is a POLICY refusal, RETURNED (never thrown) so BullMQ marks the
				// job completed and does not retry a file that can never parse (CONST-RETRY-INFRA-ONLY). Resolved
				// before runJob, so no budget slot is reserved and no container starts (CONST-BUDGET-BEFORE-TOKENS).
				// recordRun leaves the durable settings-overlay-invalid trace for the admin extension.
				// No provider/model here, as in every result this function returns from ABOVE the try (the wait gate's
				// refusals are the others): each is decided before or during the settings read, so no honest effective
				// value exists yet -- buildRecord defaults both null.
				const result = await resultToFaults({ outcome: "policy", reason: "settings-overlay-invalid", exitCode: null, turns: null, tokens: null, budgetReserved: false }, { startedAt, endedAt: new Date().toISOString() });
				await settleSteer({ result });
				recordAfterGate({ job, result, startedAt, endedAt: new Date().toISOString() });
				return result;
			}

			// Re-bind the worker slot count to the effective concurrency before the run (no-op default when
			// unwired, e.g. a bare makeProcessor under test).
			applyConcurrency(settings.concurrency);

			// Fill the effective job settings under `job.data > overlay > env` precedence: an explicit per-job
			// field wins; an omitted one takes the overlay value, else env, resolved at this job's start
			// (INT-CONFIG-OVERLAY-CONTRACT). A forge job carries provider/model/maxTurns only when its trigger
			// named them (#502), so for most jobs this fill supplies the provider the container env allowlist
			// requires -- absent it, the allowlist refuses a job only after its budget slot is reserved. The `caps`/`softHoldPct` passed to runJob change which
			// values reserveBudget checks, never when it runs.
			// The one call that logs a malformed queued cap (#501): the endpoint gate above computes the same job and
			// stays quiet, so it is reported once per pickup.
			const effectiveJob = selectedEffective ?? effectiveJobOf(job.data, settings, deps?.allowedModels ?? null, (event, fields) => deps?.log?.(event, { jobId: job.id, ...fields }));
			pickupMaxTurns = effectiveJob.maxTurns;

			// THE ENVELOPE (issue #504 part B, DES-DELEGATED-ALLOCATION-INSIDE-ENVELOPE). With one loaded, every job is governed:
			// its project's, or `_other`'s, share of the applied split narrows the dollar ledgers below, read ONCE here
			// beside the limits snapshot and the pickup project, so the gate and the reservation judge one split. The read
			// also brings the state in line (the neutral seed, expiry, a re-base) and says when this host's envelope is not
			// the applied split's, which the processor refuses as `envelope-mismatch` before anything is spent. A Valkey
			// fault throws here, inside the try, and is retried like any reserve fault: nothing has started.
			// Issue #1567: asked again before a paused job goes on, so a cap that changed while it waited is never judged by its old value.
			const readDollars = async (settings, limits, atMs) => {
				const operatorDollars = { dollarCaps: dollarWindowCaps(settings), scopedDollars: dollarCapsFor(judged, limits), projectDollars: projectDollarCapsFor(limits, project) };
				const governing = allocation?.current?.() ?? null;
				if (governing?.envelope) {
					const { state, mismatch } = await allocation.reconcile({ envelope: governing.envelope, digest: governing.digest, now: new Date(atMs) });
					return mismatch ? { ...operatorDollars, envelopeMismatch: true } : governedDollars({ envelope: governing.envelope, state, member: project === null ? null : { id: project, member: memberScopeOf(judged) }, operator: operatorDollars });
				}
				// A host with no envelope in a fleet with an applied split: ungoverned, so refused like a differing envelope.
				if (typeof allocation?.fleetGoverned === "function" && (await allocation.fleetGoverned())) return { ...operatorDollars, envelopeMismatch: "no-envelope" };
				return operatorDollars;
			};
			let dollarInputs;
			const governing = allocation?.current?.() ?? null;
			try {
				dollarInputs = await readDollars(settings, limits, nowMs);
			} catch (error) {
				// INFRASTRUCTURE, never a verdict (CONST-RETRY-INFRA-ONLY): Valkey did not answer, replied with an error, or the
				// audit file could not be written. Nothing has been reserved or started, so the job is retried rather than
				// dropped as the UnrecoverableError a plain throw would become below.
				deps?.log?.("allocation_read_failed", { jobId: job.id, code: typeof error?.code === "string" ? error.code : "error" });
				throw new InfraRetry("the allocation state could not be read", { cause: error, reason: "container-never-started", provider: effectiveJob.provider ?? null, model: effectiveJob.model ?? null, budgetReserved: false });
			}

			// Issue #1567 (DES-QUESTION-PAUSE): what a question of this job may do with its sandbox, read once, here, from the live automation.
			// Only where the host budget counts what runs: without it the slot a paused job gives back is the only bound there is, and it could never
			// ask for it again. `why` is what the page then says.
			// A folder's task (issue #1474) says on its job how long it may wait; whether it may ask is known once its image is.
			const pauseRule = deps?.questionPauses && (job.data?.awaitInput === true || job.data?.kind === "local") ? deps.questionPauses.find(job.data) : null;
			const moneyKey = (inputs, now) => JSON.stringify([inputs, now.dailyTokenCap ?? null]);
			const questionPause = pauseRule === null ? null : (() => {
				const moneyAtStart = moneyKey(dollarInputs, settings);
				const holds = makePausedHolds({
					jobId: job.id, rules: pauseRule.locks, lockHolds, scopeHolds, endpointHolds, lockStore, lockScore, inFlight, scopeLease, endpointSlots, endpointLease,
					// The repository's and the project's slot as a pickup would take them now, by the limits as they are now.
					scopesNow() {
						const live = scopedLimits();
						const ceiling = scope ? concurrencyFor(job.data, live) : null;
						const row = projectRowFor(live, project);
						return [
							...(scope ? [{ key: scope, limit: ceiling, leased: Boolean(scopeLease) && job.data?.kind !== "local" && Number.isFinite(ceiling) }] : []),
							...(row && Number.isSafeInteger(row.concurrent) ? [{ key: row.scope, limit: row.concurrent, leased: Boolean(scopeLease) }] : []),
						];
					},
					endpointLimit(id) {
						const own = id.startsWith("private:");
						try {
							const slots = ((own ? privateEndpoints : modelEndpoints)?.() ?? []).find((e) => e?.id === (own ? id.slice("private:".length) : id))?.slots;
							return Number.isInteger(slots) ? slots : null;
						} catch {
							return null;
						}
					},
					gone: () => !stopDidNotTake,
					room: {
						pause: () => hostBudget.pause(job.id, { ticket: budgetState.ticket }),
						sleep: () => {
							runningJobs.update?.(runningKey, { memMiB: 0 });
							return hostBudget.sleep(job.id, { ticket: budgetState.ticket });
						},
						// Asked in the same step as the room itself, so that a worker that is about to restart counts no job that began after it looked.
						wake: () => wakesHeld() ? { admitted: false, hold: "restart" } : hostBudget.wake({ id: job.id, ticket: budgetState.ticket, dueAt: dueInLineMs(job) ?? Date.parse(startedAt), project, size, venue: job.data?.backend ?? null, name, getState: () => job.getState?.() }),
					},
					slot: () => leaveSlot(job.id),
					waiting: (lock) => redis.zcard(lockQueueKey(lock)),
					onPause() {
						runningJobs.update?.(runningKey, { paused: true, cpuCenti: 0 });
						leftSlotWaits(job.id, true);
					},
					onRun() {
						runningJobs.update?.(runningKey, { paused: false, memMiB: size.memMiB, cpuCenti: size.cpuCenti });
						leftSlotWaits(job.id, false);
					},
					clocks: {
						hold() {
							frozenAt = now();
							left = { timer: timer !== null, maxTimer: maxDeadlineAt };
							clearTimeout(timer);
							clearTimeout(maxTimer);
						},
						release() {
							const waited = Math.max(0, now() - frozenAt);
							const since = frozenAt;
							frozenAt = null;
							const timerLeft = subscriptionDeadlineAt - since;
							subscriptionDeadlineAt += waited;
							if (left.timer) armTimer(Math.max(0, timerLeft));
							if (maxDeadlineAt !== null) {
								const maxLeft = maxDeadlineAt - since;
								maxDeadlineAt += waited;
								armMaxTimer(Math.max(0, maxLeft));
							}
							// Asked to end in the moment it woke: the stop it was spared while frozen.
							if (signal.aborted) onAbort();
							// It works again, so a reply that comes in is held for its next question as at its start (issue #638).
							void keepReplies();
						},
					},
				});
				let left = null;
				const placedNow = async (over) => (deps.protectedChanges?.placed && job.data?.kind !== "local" ? deps.protectedChanges.placed(effectiveJob, over) : []);
				let placedThen = placedNow({ sure: true });
				return {
					why: hostBudget && leaveSlot !== null ? null : "host",
					run: { holds, store: deps.questionPauses.store, board: deps.questionPauses.board, hours: pauseRule.hours, memMiB: size.memMiB, project, jobId: job.id, queue: job.queueName ?? QUEUE, runId: runIdOf(job), host: hostName || null, startedAt, waited: (ms) => (pausedMs += ms), signal, now, log: deps?.log ?? (() => {}) },
					async mayStart() {
						const at = now();
						if (wakesHeld()) return { wait: true, hold: "restart" };
						// `pi-dispatch pause` stops what would start and spend, and this would: its answer waits in line, and the page says for what.
						// A canary has the machine to itself, as at a pickup.
						if ((await Promise.resolve().then(() => deps.canaryBusy?.()).catch(() => true)) === true) return { wait: true };
						const fleet = await Promise.resolve().then(() => deps.questionPauses.fleetPaused(job.queueName ?? QUEUE)).catch(() => null);
						if (fleet !== false) return { wait: true, ...(fleet === true ? { hold: "fleet" } : {}) };
						if (triggersNewer() === true || pauseWindowsNewer() === true || pauseHolds(pauseHoldNow(judged, at), at)) return { wait: true };
						const fresh = await Promise.resolve().then(getSettings).catch(() => null);
						if (fresh === null || fresh.invalid) return { wait: true };
						const money = await readDollars(fresh, scopedLimits(), at).catch(() => null);
						if (money === null) return { wait: true };
						// What this run was let start under is not what a run starts under now: the answer's own run is judged by that, and this one is not.
						return moneyKey(money, fresh) === moneyAtStart ? { ok: true } : { why: "settings" };
					},
					tip: (j) => deps.questionPauses.tip(j),
					moved: (j, then) => deps.questionPauses.moved(j, then),
					// Issue #1571: what came on its own branch from pi-dispatch itself since its clone was made or since it was last told.
					async placed() {
						const known = await placedThen;
						const all = known === null ? null : await placedNow();
						if (all === null) return null;
						placedThen = Promise.resolve(all);
						return all.filter((c) => !known.some((k) => k.commit === c.commit));
					},
					async keepFiles({ facts, prepared }) {
						if (!deps.artifacts?.collect) return;
						artifactsRan = deps.artifacts.collect(job.id, prepared, { secretValues: Array.isArray(prepared?.credentialSecretValues) ? prepared.credentialSecretValues : [], requested: requestedFiles({ result: facts, prepared }) });
					},
					noPause: (question, why) => deps.questionPauses.store.put(question.id, { generation: question.generation, state: "none", runId: runIdOf(job), since: now(), why }),
				};
			})();
			const noStepNotice = makeNoStepNotice({ redis, jobId: runIdOf(job), log: (event, fields) => deps?.log?.(event, { ...fields, jobId: job.id }), now });
			ranAgent = recordedAgent(effectiveJob.agent);
			const result = await runJob(effectiveJob, {
				queueJobId: String(job.id),
				// Cleanup precedes the queue decision. Reserve a separate sandbox name only for
				// infrastructure throws with another attempt available, never from the job payload.
				...(attemptsBefore + 1 < job.opts?.attempts ? { retrySandboxAttempt: attemptsBefore + 1 } : {}),
				// Issue #917: when the job was queued (the bound on which questions a forge comment can answer) and the queue it
				// came from (where a fresh-mode question's continuation goes). Deps, never job fields.
				...(Number.isSafeInteger(job.timestamp) ? { queuedAt: job.timestamp } : {}),
				...(typeof job.queueName === "string" ? { queueName: job.queueName } : {}),
				// Issue #888: the job's limits and the three hooks its activity watch needs. A dep, never a field of the job:
				// the job's data is what a recovery re-enqueues, and a worker-computed value must not ride into the queue.
				activityLimits: jobLimitsNow,
				// Issue #1055: the ceiling above, for the runner's warning at 70% of it: the whole limit and a reader of what is
				// left of it, both durations, read when the container's environment is built (run-container.mjs), so the
				// clone and the image checks before it count, as they count for the timer. Only when the timer is armed.
				...(maxDeadlineAt !== null ? { timeLimit: { limitMs: jobLimitsNow.maxMinutes * minuteMs, left: () => maxDeadlineAt - now() } } : {}),
				onActivityArmed: () => {
					clearTimeout(timer);
					timer = null;
					if (limitsRecord !== null) limitsRecord = { ...limitsRecord, basis: "activity" };
				},
				requestStop: (reason) => Promise.resolve(cancelJob(job.id, reason, job)).catch(() => {}),
				// Issue #1847: the sign-in of a helper this run may go without ended, and the run goes on.
				noteHelperEnded: (provider) => {
					for (const model of selectedEffective?.auxiliaryModels ?? []) if (model.startsWith(`${provider}/`) && !helpersMissing.some((one) => one.model === model)) helpersMissing = [...helpersMissing, { model, why: "ended", at: now() }];
				},
				noteActivity: (fields) => {
					if (limitsRecord !== null && fields !== null && typeof fields === "object") limitsRecord = { ...limitsRecord, ...fields };
				},
				// Issue #1634: a run without a step for an hour, for the console and `status`; null as its container ends or waits.
				noteNoStep: (facts) => (facts === null ? noStepNotice.clear() : noStepNotice.look(facts)),
				deploymentMaxCostUsd: settings.maxCostUsd,
				rawApprovalJob: job.data,
				// Issue #1030: the walk's primary, a dep for the reason above, so a fallback's attempt holds no key of it.
				failoverPrimary,
				redis,
				// Issue #761: the tag of the Valkey the dollar counters are in, for the record's `dollars.reservedIn`.
				valkeyTag,
				// The three spend windows (week/month null when disabled) and the soft-hold band, resolved this
				// job-start under overlay > env. reserveBudget checks them before the container.
				caps: { day: settings.dailyCap, week: settings.weeklyCap, month: settings.monthlyCap },
				softHoldPct: settings.softHoldPct,
				// The daily TOKEN cap (issue #25), same overlay > env resolution. Check-AFTER, so it gates the
				// NEXT job on prior recorded spend; null => the daily token counter is disabled.
				tokenCap: settings.dailyTokenCap,
				// This job's scoped job-count ledgers in reserve order (issues #242 and #499 part B): its repo or folder
				// row's, then its project row's, from the SAME limits snapshot and the SAME pickup project the gate above
				// read -- one read per pickup, so gate, ledger and record agree for this attempt. Empty when no row carries
				// a job-count window for this job.
				scopedLedgers: scopedLedgers(judged, limits, project),
				// Issue #501: the deployment's dollar windows in micro-dollars, resolved this job-start under overlay > env
				// like the caps above, or null when none is set (then nothing is reserved and no dollar key is written).
				dollarCaps: dollarInputs.dollarCaps,
				// Issues #501 part 5 and #502 part 6: this job's repo or folder dollar windows and the model dollar windows it
				// reserves in, from the SAME limits snapshot. The model rows follow the job's EFFECTIVE list (the trigger's,
				// else PI_ALLOWED_MODELS); a job with none reserves in every model row (`modelDollarRows` says why).
				scopedDollars: dollarInputs.scopedDollars,
				// Issue #499 part B: the project row's dollar windows, keyed by the project row's scope, for the pickup project.
				projectDollars: dollarInputs.projectDollars,
				// Issue #504 part B: the project was decided on the folder AS NAMED; prepare mounts the
				// folder it RESOLVES. The processor asks which project the resolved folder belongs to, from the same projects
				// snapshot, and refuses before any reserve when it is another project's.
				pickupProject: project,
				// Issue #1264: no attempt follows this one, so a vendor that does not answer is said as the reason instead of retried. Never
				// for a recovery, which has one attempt and holds itself instead: a refusal would end the run and drop its checkpoint.
				lastTry: !job.data?.recoveryOf && !(attemptsBefore + 1 < job.opts?.attempts),
				// Issue #704 review: a bundle profile this host lacks defers a job on a multi-host worker's SHARED queue
				// (another host may serve it), the never-fits gate's predicate above; elsewhere it refuses.
				bundleProfileDeferrable: multiHost && (job.queueName ?? QUEUE) === QUEUE,
				// Issue #918: this host's declaration as the private endpoint gate above read it, and the same hand-back rule.
				...(privateIds.length > 0 ? { privateEndpointsDeclared: privateDeclared, privateEndpointsDeferrable: multiHost && (job.queueName ?? QUEUE) === QUEUE, privateEndpointsHeld: privateHeld } : {}),
				folderProject: (folder) => projectOf({ kind: "local", folder }, pickupProjects),
				// Issue #596: the size resolved at pickup above, for the retained run's manifest and the container's argv.
				jobSize: size,
				// Issue #596, phase 2: the host's CPU budget, every job's `--cpus` while it is a number (off or unknown: null).
				...(hostBudget && Number.isSafeInteger(hostBudget.current().cpuCenti) ? { cpuBudgetCenti: hostBudget.current().cpuCenti } : {}),
				// Issue #504 part B: `_other`'s ledger, the deployment cap's source and the envelope verdict, under an envelope;
				// absent without one, so the processor's defaults keep such a deployment byte-identical.
				...(dollarInputs.otherDollars ? { otherDollars: dollarInputs.otherDollars } : {}),
				...(dollarInputs.dollarCapSource ? { dollarCapSource: dollarInputs.dollarCapSource } : {}),
				...(dollarInputs.envelopeMismatch ? { envelopeMismatch: dollarInputs.envelopeMismatch } : {}),
				questionPause,
				// Issue #505: this host's envelope delegation block, for the `portfolio-no-envelope` gate; absent without an
				// envelope, where the processor's default (null, no envelope) is the truth.
				...(governing?.envelope ? { envelopeDelegation: governing.envelope.delegation ?? null } : {}),
				modelDollars: modelDollarRows(limits, effectiveJob.models ?? null),
				// The endpoint gate's snapshot (issue #503): the declared endpoints, the overlay models and this job's
				// derived set, read once at pickup. Absent on a wiring with no endpoint seam, so a bare processor's
				// runJob context is unchanged.
				...(endpointSnapshot ? { modelEndpoints: endpointSnapshot } : {}),
				...deps,
				// This attempt's counted adapter in place of the shared one (issue #969): what the processor posts counts too.
				...(said.comment ? { comment: said.comment } : {}),
				...(job.data?.localEvent && deps.localEventRuntime ? { claimLocalEvent: async () => {
					try { return await deps.localEventRuntime.claim(job, String(token ?? job.id)); }
					catch (error) {
						if (error instanceof LocalEventWait) throw error;
						throw new InfraRetry("the local event authority could not be read", { cause: error, reason: "container-never-started", budgetReserved: false });
					}
				} } : {}),
				...(isOthers(effectiveJob) ? {
					prepareSubscriptionAuth: async (j) => {
						let answer;
						try { answer = await deps.agentRuntime.prepare(j, { attemptId: subscriptionAttemptId }); }
						catch (cause) { throw new InfraRetry("the agent could not be asked whether it may start", { cause, fault: "provider", reason: "container-never-started", budgetReserved: false }); }
						if (answer.ok) agentHeldFor = subscriptionAttemptId;
						return answer;
					},
				} : deps?.subscriptionRuntime ? {
					prepareSubscriptionAuth: async (j, { renewable = false } = {}) => {
						subscriptionPreparedFor = j;
						// Issue #1593: a plan whose usage could not be read for a passing reason is waited for, at no cost. How long is the
						// catch's to say, which has the job's count (`until` here is only a valid one). Never for an attempt that is
						// being stopped: the stop is what cut the reading short.
						const passing = (connection, why) => {
							usageUnreadWhy = typeof why === "string" && RECORD_REASON_RE.test(why) ? why : "error";
							return { ok: false, managed: true, wait: SUBSCRIPTION_USAGE_WAIT, until: now() + SUBSCRIPTION_USAGE_RECHECK_MS, connection };
						};
						try {
							const answer = await deps.subscriptionRuntime.prepare(j, { deadlineAt: subscriptionDeadlineAt, signal, renewable, attemptId: subscriptionAttemptId, extraKnown: onExtraUsage, onLogin: (login) => { subscriptionPreparedFor = pinLogins(subscriptionPreparedFor, [login]); } });
							await endUsageHold(answer);
							return signal?.aborted !== true && passingUsageAnswer(answer) ? passing(answer.connection, answer.why) : answer;
						} catch (cause) {
							if (signal?.aborted !== true && passingUsageError(cause)) return passing(cause.usageOf, cause.code);
							throw new InfraRetry(`subscription authentication could not be prepared${preparedCodeNote(cause)}`, { cause, fault: "provider", reason: "container-never-started", budgetReserved: false });
						}
					},
					...(deps.planCredits ? { planCredits: deps.planCredits } : {}),
					validateSubscriptionAuth: (snapshots) => deps.subscriptionRuntime.validate(snapshots),
					...(typeof deps.subscriptionRuntime.signedOut === "function" ? { subscriptionSignedOut: (snapshots) => deps.subscriptionRuntime.signedOut(snapshots) } : {}),
					// Issue #888, part 3: a running job's snapshot renewed to a later deadline (subscription-runtime.mjs `extend`),
					// bounded by the job's own signal, so a renewal in flight ends with the job.
					...(typeof deps.subscriptionRuntime.extend === "function" ? { extendSubscriptionAuth: (snapshot, { deadlineAt, signal: renewalSignal }) => deps.subscriptionRuntime.extend(snapshot, { deadlineAt, signal: renewalSignal ? AbortSignal.any([signal, renewalSignal]) : signal }) } : {}),
					...(typeof deps.subscriptionRuntime.current === "function" ? { currentSubscriptionAuth: (snapshot, { signal: syncSignal }) => deps.subscriptionRuntime.current(snapshot, { signal: syncSignal ? AbortSignal.any([signal, syncSignal]) : signal }), watchSubscriptionAuth: (snapshot, changed) => deps.subscriptionRuntime.watch?.(snapshot, changed) } : {}),
				} : {}),
				// Issue #1605: whether the logins above are still the right ones now that the conversation this run resumes is known, which a
				// pull request's is only after the mint. Else they are written down as they should be and the job is taken up again.
				...(loginSource !== null && deps?.settleLogins ? { settleLogins: (session) => deps.settleLogins(job, { ...loginSource, payers: selectedEffective?.payers ?? loginSource.payers, onPlan: keptToPlans(), extra: onExtraUsage }, session, { project: loginProject }) } : {}),
				...(Object.keys(loginSource?.chosen ?? {}).length > 0 ? { chosenLogins: loginSource.chosen, heldProviders: Object.keys(loginSource.allowed ?? {}) } : {}),
				// Issue #1309 part 4: the closed item check with the two facts only this pickup holds: when the job was asked for
				// (its queue time, or a later Start now), and whether an attempt of it was made already. Deps, never job fields.
				...(deps?.checkItemClosed ? { checkItemClosed: (j, facts) => deps.checkItemClosed(j, { ...facts, askedAt, attemptsMade: Number.isSafeInteger(job.attemptsMade) ? job.attemptsMade : 0, jobId: job.id }) } : {}),
				// Issue #1864: a second attempt, or a job taken up again after its worker went away, says nothing about what the first left.
				...(attemptsBefore > 0 || Number(job.stalledCounter) > 0 ? { ranBefore: true } : {}),
				// Issue #1309 part 3: the claim on the item's record is found by the queue's own id, never by anything the job says.
				...(deps?.checkFollowUp ? { checkFollowUp: (j, facts = {}) => deps.checkFollowUp(j, { ...facts, attemptsMade: Number.isSafeInteger(job.attemptsMade) ? job.attemptsMade : 0, jobId: job.id }) } : {}),
				// Issue #1422: whether this attempt goes on under the run slot of one the machine lost (host-outage.mjs).
				...(deps?.hostRetrySlot ? { hostRetrySlot: () => deps.hostRetrySlot(job) } : {}),
				...(deps?.noteRunSlot ? { noteRunSlot: (held) => void deps.noteRunSlot(job, held) } : {}),
				...(deps?.noteFollowUpStart ? { noteFollowUpStart: (j) => deps.noteFollowUpStart(j, { jobId: job.id }) } : {}),
				// Issue #1308: the tip the run starts from, for its outcome. Handed the queue's own job, whose id and data name the run.
				...(deps?.outcomes ? { noteOutcomeStart: () => void deps.outcomes.noteStart(job) } : {}),
				// Issue #502: the skew check must see `models` as the job ARRIVED, not as `effectiveJobOf` filled it from
				// PI_ALLOWED_MODELS, or a trigger list a stale receiver dropped would read as present and the job would run on
				// the deployment's list. Only when the wiring supplies the check, so a bare processor keeps the default.
				// The same for `maxCostUsd` (#501): `effectiveJobOf` keeps the arrived value under its own key and writes the
				// resolved cap as `maxCostMicros`, but it is read off `job.data` here too, so no later fill can hide a drop.
				// And `maxSubscriptionUsd` (issue #1008), read off `job.data` for the same reason.
				...(deps?.checkWaitSkew ? { checkWaitSkew: (j, ...rest) => deps.checkWaitSkew({ ...j, models: job.data?.models, fallbackModels: job.data?.fallbackModels, auxiliaryModels: job.data?.auxiliaryModels, modelSelection: job.data?.modelSelection, maxCostUsd: job.data?.maxCostUsd, maxSubscriptionUsd: job.data?.maxSubscriptionUsd }, ...rest) } : {}),
				// #227. BOUNDED AFTER THE ABORT, and this is what makes `abortable` an honest declaration.
				//
				// `makeRunContainer`'s promise settles ONLY on the docker child's `close` or `error`. Before
				// issue #1104 nothing else ended that await -- the signal was read at entry and captured at
				// close, never acted on after the spawn. So `stopContainer` was the sole kill channel, and if it
				// did not take (an unreachable daemon, a wiring whose stop is a no-op) the container kept running,
				// `docker run` never exited, and the processor awaited FOREVER: an active job renewing its lock and
				// holding its in-flight slot, its host slot, its scope lease and its budget reservation, with
				// nothing in the log and nothing in the record. REQ-JOB-TIMEOUT-30M's Acceptance says "the
				// slot is freed", and it was not. Since issue #1104 the attempt kills its own child 10 s after the
				// abort (`RUN_CLIENT_KILL_MS`), which ends it through that `close`, with `clientKilled` on the
				// result; this bound stays behind it for a step of that close path that cannot be bounded, or a
				// runContainer that does not kill its child.
				//
				// So once the abort has fired, the wait is bounded. On expiry this resolves the SAME shape a
				// killed container returns -- `{ code: 137, aborted: true }`, which `run-container.mjs`
				// already uses for "aborted before it could start" -- so the processor classifies it as
				// POLICY and does not retry. That is deliberate: the container may still be running, and a
				// retry would pay for a second one alongside it. What is leaked is the container, which the
				// next boot reaper sweeps; what is NOT leaked is the slot, the lease and the reservation.
				// The `stop_did_not_take` line is the loud half, because a host whose daemon ignores a stop
				// is a fact an operator has to learn from somewhere.
				// Issue #287: WHO aborted rides the result, read off the signal at the one seam both abort
				// paths flow through (a real stop resolves through here, and boundAfterAbort's synthesised
				// `{ code: 137, aborted: true }` does too). `cancelJob(id, reason)` becomes `signal.reason`,
				// so the processor can classify an operator's cancel apart from the kill timer's without
				// this file growing a second channel. Mapped only when `aborted` -- an unaborted result
				// stays byte-identical -- and only a STRING rides: a non-string reason (AbortError objects,
				// future bullmq surprises) collapses to null, which classifies as worker-abort, the
				// conservative direction.
				// Gate round 4 of PR #479: the poll STOPS at the container's observed exit, since after it there is nothing
				// left for a cancel to stop. A cancel acknowledged before that moment raced the exit and lost nothing it was
				// promised: the run is recorded as that cancel (the existing path, "partial work may exist") even when the
				// container happened to exit on its own, because the operator was told the record would say operator-cancel.
				runContainer: async (ctx) => {
					// Issue #1567: the container a slept job goes on in is the same attempt: its model was armed and its folder staged at its start.
					const goesOn = ctx.waking !== null && ctx.waking !== undefined;
					// Issue #1605: what every later attempt and every run that goes on with this one is held to, before anything is paid for.
					if (loginSource !== null && deps?.writeLoginPin && !goesOn) {
						// Issue #1778: whether its project and its automation still let it run there. A person who holds work to one login while this job was
						// being prepared is obeyed: the next pickup asks again, and nothing was spent.
						const started = wholeLogins(loginSource.logins, selectedEffective?.logins);
						// The project it is in now as well as the one it had at its pickup: a repository may have been put in a held project meanwhile.
						let allowed = true;
						try { if (isNewWork(loginSource)) for (const one of new Set([loginProject, loginProjectIn(projects())])) allowed &&= (await deps.loginsStillAllowed?.(job, started, { project: one, source: loginSource })) !== false; }
						catch (cause) { throw cause instanceof InfraRetry ? cause : new InfraRetry("the logins this work may use could not be read just before its start", { cause, reason: "container-never-started", budgetReserved: false }); }
						if (!allowed) throw new InfraRetry("the logins this work may use changed just before its start", { reason: "container-never-started", budgetReserved: false });
						// Issue #1606: and what pays there. Before the write, since one that failed may have been made all the same.
						const payers = { ...loginSource.payers, ...selectedEffective?.payers };
						payerWritten = JSON.stringify(payers) !== JSON.stringify(loginSource.payers ?? {});
						ranWritten = Object.values(payers).includes("credit") && !hasNoTools(effectiveJob);
						try { await deps.writeLoginPin(job, { ...loginSource, logins: started, payers, onPlan: keptToPlans(), extra: onExtraUsage, ran: ranWritten, fresh: false }); freshWritten = isNewWork(loginSource); loginsPinned = true; }
						catch (cause) { throw new InfraRetry("the run's logins could not be written down", { cause, reason: "container-never-started", budgetReserved: false }); }
						loginsRan = recordedLoginsOf(selectedEffective ?? job.data, { ...loginSource, logins: selectedEffective?.logins ?? loginSource.logins });
					}
					// Issue #1843: which agent this work is, before it does any. An answer, an approval and a second try are made of this job, so they go on with it, whatever is chosen by then.
					const others = agentHeldFor !== null && !goesOn;
					if (others && job.data.agent !== effectiveJob.agent) {
						const { agent, dataVersion } = withJobDataVersion({ ...job.data, agent: effectiveJob.agent });
						try { await job.updateData({ ...job.data, agent, dataVersion }); }
						catch (cause) { throw new InfraRetry("the run's agent could not be written down", { cause, reason: "container-never-started", budgetReserved: false }); }
					}
					if (randomSelection && !goesOn) {
						const armed = await armModelSelection(redis, randomSelectionId, randomSelection, { attempt: attemptsBefore + 1, billing: storedBilling(selectedEffective?.modelSelectionBilling ?? randomSelection.billing, payerOf(selectedEffective, selectedEffective?.provider)) });
						if (!armed.ok) throw new InfraRetry("the selected model could not be armed", { reason: "container-never-started" });
						randomSelection = armed.state;
					}
					// A run that wakes worked before it slept, which its new container knows nothing of.
					if (goesOn) chosenWorked = true;
					else attemptMark = chosenModel ?? sharedModelOf(effectiveJob);
					if (attemptMark !== null && !goesOn) {
						try { await writeAttempt({ worked: true }); }
						catch (cause) { throw new InfraRetry("the model attempt could not be recorded", { cause, reason: "container-never-started" }); }
					}
					// `jobId` (issue #643) names the live transcript stream. Since issue #645 it is the RUN id (`runIdOf`): a recovery
					// (`.rN`) continues its run's stream, progress key and status comment, while its record stays its own.
					// Issue #644: `onLive` hands over the attempt's publisher finish, so giving up on a container whose stop did not
					// take also ends its progress key (outcome `unknown`: nothing saw it exit) instead of leaving its heartbeat to
					// rewrite the key as running for as long as the worker lives.
					localContainerAttempted = localWorkspace !== null;
					containerAsked = true;
					// Issue #1580: what the attempt has to say is said as it happens from here on.
					void said.go?.();
					// Issue #920: a forge job's /artifacts folder, made in its job directory before the container starts and
					// mounted by run-container.mjs on a venue that binds. Nothing when the host keeps no artifacts.
					if (!goesOn) deps.artifacts?.stage?.(ctx.job, ctx.prepared);
					return boundAfterAbort(deps.runContainer({ ...ctx, name, signal, jobId: runIdOf(job), onLive: (finish) => (finishLive = finish), ...(others ? { agentStart: { ...deps.agentRuntime.startOf(subscriptionAttemptId), talk: ctx.prepared?.session?.agentTalk ?? null, onSignIn: (signIn) => deps.agentRuntime.renewed(subscriptionAttemptId, signIn) } } : {}) }), signal, job, deps.log ?? (() => {}), abortGraceMs, () => {
						stopDidNotTake = true;
						return finishLive?.("unknown");
					}).then(async (r) => {
						// Issue #1567: put to sleep, so this container's end is not the job's: nothing of it is judged, kept or stopped yet.
						if (r?.asleep === true) {
							if (r.lingering === true || r.clientKilled === true) stopDidNotTake = true;
							if (r.clientKilled === true) killedClient = true;
							// Its messages wait with it: no relay runs until it wakes.
							if (job.data?.steer === true) await keepInbox({ redis, runId: runIdOf(job) });
							return r;
						}
						// Right after its end, on the sign-in it leaves behind: Google counts some of it later, so it is the least that it took.
						if (others) planUsedRan = await deps.agentRuntime.used(subscriptionAttemptId);
						// A bind-mounted sandbox may outlive its command even without an abort. Only the runtime's
						// positive-gone sweep can free its folder, regardless of the terminal code it reported.
						if (r?.lingering === true) stopDidNotTake = true;
						// Issue #1104: a killed CLI child is a stop that did not take, by the attempt's own bound rather than this
						// file's (which it comes before): the runtime may still start the container, so the hold becomes an orphan,
						// marked so the sweep removes the container once the runtime answers. The folder's gone check in the
						// `finally` is skipped with it, since the runtime that did not answer the stop will not answer that either.
						if (r?.clientKilled === true) {
							stopDidNotTake = true;
							killedClient = true;
						}
						// Only signed, matching terminal metadata can permit a later cross-model replay. The pessimistic
						// marker written before spawn survives crashes and tools that terminate the runner.
						if (r?.exitAuth === "verified" && r?.exitLineCode === r?.code && r?.aborted !== true) modelRolesRan = r.modelRoles ?? null;
						// Issue #1850: what it waited on goes with the limits that stopped it, or that ended one call of it.
						if ((r?.hung || r?.ended) && limitsRecord !== null) limitsRecord = { ...limitsRecord, ...(r.hung ? { hung: r.hung } : {}), ...(r.ended ? { ended: r.ended } : {}) };
						// Issue #1106: what the provider said when it refused the credential or failed the call (a used-up quota or
						// budget among them), off the same verified, code-matched line, for the record and this log line. The words
						// stay out of every comment, which keep their fixed sentences.
						// Issue #1606: a run on the credit that may have used its tools is not started again on it, whatever it failed of.
						if (ctx.planCredit) {
							creditAfterTools = !noToolRan(effectiveJob, r);
							if (!creditAfterTools && ranWritten && r?.code !== 0) await pinWithout({ payers: { ...loginSource.payers, ...selectedEffective?.payers }, onPlan: keptToPlans() });
						}
						if (r?.exitAuth === "verified" && r?.exitLineCode === r?.code && r?.aborted !== true && typeof r.providerMessage === "string" && r.providerMessage !== "") {
							providerMessageRan = r.providerMessage;
							deps.log?.("provider_error", { jobId: job.id, provider: effectiveJob.provider, model: effectiveJob.model, reason: r.code === 2 ? "provider-auth-refused" : "error", message: r.providerMessage });
						}
						if (r?.exitAuth === "verified" && r?.exitLineCode === r?.code && r?.code === 1 && r?.aborted !== true) {
							// Issue #1846: ChatGPT said in words alone that the plan is full. From here on it is the refusal a code would have named.
							const inWords = limitInWords(effectiveJob, r, ctx.subscriptionAuth ?? []);
							if (inWords !== null) {
								const reset = await Promise.resolve().then(() => deps.subscriptionRuntime?.knownReset?.(effectiveJob, ctx.subscriptionAuth ?? [])).catch(() => null);
								r.providerFailure = { ...inWords, resetAt: reset ?? now() + CHATGPT_LIMIT_REST_MS };
							}
							providerFailureRan = r.providerFailure ?? null;
							// Issue #1592: a run that may have used its tools is not started again over a limit, whatever the plan shows when
							// it is read again (issue #1845). Then no step below may throw its result away: the processor settles what it cost and ends the job,
							// so a step that fails is said in the log and the others are still taken, the cooldown among them.
							const mayRepeat = limitMayRepeatTools(effectiveJob, r);
							let fault = null;
							const step = async (take, onFault = () => {}) => {
								try { return await take(); }
								catch (cause) {
									if (!mayRepeat) throw cause;
									fault ??= cause;
									return onFault();
								}
							};
							try {
								const safe = r.toolsStarted === false && r.replaySafe === true && !!r.providerFailure;
								if (attemptMark !== null) await step(() => writeAttempt({ worked: chosenWorked || !safe, safe, failure: r.providerFailure }));
								// A reading that throws is one of a connection the attempt ran on, so its limit is not ruled out.
								// Another agent's own provider said it, on a signed line, and what its limits show runs behind that. So it stands (issue #1843).
								const full = others && SUBSCRIPTION_LIMIT_KINDS.includes(r.providerFailure?.kind);
								if (full) deps.agentRuntime.refused(subscriptionAttemptId);
								const observed = others ? { quotaExhausted: full } : deps?.subscriptionRuntime ? await step(() => deps.subscriptionRuntime.observe(effectiveJob, r, ctx.subscriptionAuth ?? []), () => ({ limitStands: true })) : null;
								// Issue #1606: there is no reading of a plan's credit that could rule a limit out, so a run on it whose tools ran is not
								// started again after any.
								// Issue #1845: nor does a plan's reading that shows room undo what the tools did, so it is not asked here. An API key's limit
								// passes by itself, and stays a fault that is retried.
								limitAfterTools = mayRepeat && (Boolean(ctx.planCredit) || others || limitOfSubscription(effectiveJob, r.providerFailure, ctx.subscriptionAuth ?? []));
								// Issue #1869: nor does a pool give the work of an earlier try to another model. It waits for its own.
								if (randomSelection && !chosenWorked && observed?.quotaExhausted === true) {
									const allowed = await step(() => allowModelSelectionQuotaReselection(redis, randomSelectionId, randomSelection, { result: r, quotaConfirmed: true, now }));
									if (allowed?.ok) {
										randomSelection = allowed.state;
										// Issue #1846: nothing was asked of the plan but the refusal, so the draw costs the job no attempt.
										limitRedraws = inWords !== null && spentNothing(r);
									}
								}
								// Issue #1108: a model pool check informs and never takes its candidate out of a pool, so its failure cools nothing.
								// Issue #1606: nor does a refusal that closes the plan's credit: the credit says itself when it opens, which is sooner.
								const closesCredit = Boolean(ctx.planCredit) && creditRefusalOf({ failure: r.providerFailure, refusal: r.providerRefusal }) !== null;
								if (r.providerFailure && !others && !effectiveJob.modelPoolCheck && !closesCredit) await step(() => markModelCooldown(redis, `${effectiveJob.provider}/${effectiveJob.model}`, r.providerFailure, { now, login: heldLogin(effectiveJob, effectiveJob.provider) }));
								if (fault !== null && !limitAfterTools) throw fault;
								if (fault !== null) deps.log?.("provider_failure_unrecorded", { jobId: job.id, reason: typeof fault?.code === "string" && RECORD_REASON_RE.test(fault.code) ? fault.code : "error" });
							} catch (cause) {
								// Issue #800: a verified line was read, and the processor never sees this result, so the throw carries what it said.
								throw new InfraRetry("the provider failure could not be recorded", { cause, reason: "container-infra-exit", exitCode: r.code, turns: r.turns, tokens: r.tokens, usage: r.usage, provider: effectiveJob.provider, model: effectiveJob.model, loaded: r.loaded });
							}
						}
						// Issue #960: the attempt holding a subscription trial settles it (subscription-runtime.mjs `settleTrial`):
						// cleared when the provider answered, given back when it was never asked, under the same verified,
						// code-matched, unaborted line as the code-1 branch above, and after it, so a refusal that branch recorded
						// has already dropped the trial. Never a throw: a run that ended on its own would be paid for twice by a
						// retry; a failed settlement leaves the trial to its next retest, and the line says so.
						if (r?.exitAuth === "verified" && r?.exitLineCode === r?.code && [0, 1, 2].includes(r?.code) && r?.aborted !== true && typeof deps?.subscriptionRuntime?.settleTrial === "function" && (ctx.subscriptionAuth ?? []).length > 0) {
							try { await deps.subscriptionRuntime.settleTrial(effectiveJob, r, ctx.subscriptionAuth, { attemptId: subscriptionAttemptId }); }
							catch (cause) { deps.log?.("subscription_trial_settle_failed", { jobId: job.id, reason: typeof cause?.code === "string" ? cause.code : "error" }); }
						}
						// Issue #646: what this attempt said about steering, for the record's `steerSkipped` (settleSteer above).
						steerRan = r && typeof r === "object" ? { steerSkipped: r.steerSkipped ?? null } : null;
						liveRan = r && typeof r === "object" && typeof r.liveSkipped === "string" ? r.liveSkipped : null;
						openshellRan = r && typeof r === "object" && r.openshell !== null && typeof r.openshell === "object" ? r.openshell : null;
						egressProxyRan = r && typeof r === "object" && r.egressProxy !== null && typeof r.egressProxy === "object" ? r.egressProxy : null;
						// Issue #920: what the job left in /artifacts, kept under the id its record is written under. Only after a
						// container that exited on its own: after an abort whose stop may not have taken, or a detached run, a
						// writer may still be alive, and the files are read once, with every writer gone. The job's own secret
						// values scrub its text files, the transcript's set (run-container.mjs `credentialSecretValues`).
						// Issue #1405: the files the attempt's request names are marked as they are kept, so what it names is read first.
						// A request that cannot be read takes every file of the run from its reviewer, for good where they are kept for
						// good, so that is said here: the processor leaves a file that is missing out of its own lines on purpose.
						if (deps.artifacts?.collect && r && typeof r === "object" && r.aborted !== true && r.detached !== true) {
							const requested = requestedFiles({ result: r, prepared: ctx.prepared });
							artifactsRan = deps.artifacts.collect(job.id, ctx.prepared, { secretValues: Array.isArray(ctx.prepared?.credentialSecretValues) ? ctx.prepared.credentialSecretValues : [], requested });
							if (requested.every) deps.log?.("request_files_operator_only", { jobId: job.id, reason: requested.why, kept: artifactsRan?.kept ?? 0 });
						}
						await stopCancelPoll();
						const raced = r && r.aborted !== true && signal.aborted === true && ["operator-cancel", "agent-cancel"].includes(signal.reason);
						if (raced) deps.log?.("cancel_acked_as_container_exited", { jobId: job.id, exitCode: r.code ?? null });
						const run = raced ? { ...r, aborted: true } : r;
						// Issue #1104: a killed client whose job a person also asked to end (the poll handed on a cancel after the time
						// limit's stop, or a request is waiting) says so, and so does one this worker classifies while it is shutting
						// down (a shutdown that lands after the time limit's stop leaves the signal's reason the time limit's, and a
						// container's orphan mark dies with the process, so no later attempt may count on the sweep). The processor
						// then records the stop as it always did, neither refunded nor retried, with the time limit's reason.
						const killedRun = run?.aborted === true && run.clientKilled === true;
						const workerShuttingDown = killedRun && shuttingDownNow();
						const cancelRequested = killedRun && !workerShuttingDown && (cancelAsked || (await cancelPending()));
						return run?.aborted ? { ...run, abortReason: typeof signal.reason === "string" ? signal.reason : null, ...(cancelRequested ? { cancelRequested: true } : {}), ...(workerShuttingDown ? { workerShuttingDown: true } : {}) } : run;
					});
				},
				// REQ-TRIGGER-SECRETS. The resolver runs INSIDE the 30-minute kill timer armed above, so it has
				// to be abortable for the same reason runContainer does: a resolver blocking on an unreachable
				// vault would otherwise hold its slot until its own timeout, and an abort landing mid-resolution
				// would neither stop it nor keep the job from going on to mint, clone and reserve budget for a
				// container that runContainer will refuse at entry anyway. Injected here, mirroring runContainer,
				// because `signal` exists only in this scope. Omitted when unwired so a bare processor keeps
				// runJob's own fail-closed default.
				// `secretProfiles` is the OVERLAY half of the resolver table, read this job-start with the ten
				// tunables above. It is bound here rather than at construction for the reason the overlay exists:
				// an operator who declares a profile in the panel must not have to restart the worker.
				...(deps.resolveSecrets ? { resolveSecrets: boundSecretsResolver(deps.resolveSecrets, { signal, overlayProfiles: settings.secretProfiles ?? {} }) } : {}),
				// Issue #704: the bundle seam, bound the same way and for the same two reasons: the read runs inside the kill
				// timer, so it takes the signal, and the overlay half of the bundle profiles is this job-start's settings read.
				...(deps.secretBundles ? { secretBundles: { lookup: (profile) => deps.secretBundles.lookup(profile, { overlayBundles: settings.secretBundles ?? {} }), resolve: (j, binding) => deps.secretBundles.resolve(j, binding, { signal, overlayBundles: settings.secretBundles ?? {} }) } } : {}),
				// collectChain (INT-OUTBOX-CONTRACT) reads the completed parent's REAL BullMQ job: its `.id`
				// (the parent id children carry) and `.data` (kind/chainDepth). runJob's own `job` is the
				// effectiveJob -- a spread of job.data with no `.id`/`.data` -- so inject the real wrapper here,
				// mirroring the name/signal injection above. Omitted when unwired so a bare processor falls back
				// to runJob's no-op default (a chain fault can never flip a completed outcome either way).
				...(deps.collectChain ? { collectChain: (ctx) => deps.collectChain({ ...ctx, job }) } : {}),
				// DES-AWAIT-INPUT-ENDS-THE-JOB: a parked run's semantic window is closed on the REAL BullMQ job, which holds the
				// dedup id the add stored and the compare-and-delete that frees only a key it still owns (queue.mjs). Bound
				// unconditionally, AFTER the `...deps` spread like the injections around it: whether the key may outlive a park
				// is not a choice a wiring gets to make by omission.
				// Issue #1567: `answeredBy`, the reply this run went on with, holds a window of its own on the same item. Kept, it would swallow the next
				// answer for ten minutes, though this run asks again and that reply started nothing.
				releaseParkedWindow: async (answeredBy = null) => {
					await releaseSemanticWindow(job, deps?.log);
					if (answeredBy !== null) await releaseSemanticWindow(await jobBeside(job, answeredBy).catch(() => null), deps?.log);
				},
				// Issue #638: the held replies, taken at the park on the REAL job (its id is the run's, its `queueName` the queue
				// the resumed job goes to), bound unconditionally like the release; it takes nothing unless wired.
				takeHeldReplies: () => takeHeldReplies().catch(() => null),
				// The plan collector (issue #505) the same way and for the same reason: the writer it records is the REAL job's
				// `.id`, and the authority it checks is `.data` as queued. The pickup's `portfolio` decision rides in `ctx`.
				...(deps.collectPlan ? { collectPlan: (ctx) => deps.collectPlan({ ...ctx, job }) } : {}),
				// prepareWorkspace needs the REAL BullMQ job's `.id` to derive a cron job's scheduled-for
				// instant from the deterministic repeat:<id>:<millis> jobId (DES-CRON-VIA-BULLMQ-SCHEDULER)
				// for the local /job/event.json. runJob's own `job` is the effectiveJob -- a spread of
				// job.data with no `.id` -- and the real wrapper is only in scope here, so inject it as
				// `queueJobId`, mirroring the collectChain injection above. Omitted when unwired so a bare
				// processor keeps runJob's plain (job, token) call.
				// The third argument is EXTENDED, never replaced. `runJob` calls this as
				// `prepareWorkspace(job, token, { piVersion })`, so a wrapper passing only `{ queueJobId }`
				// dropped it -- and `piVersion` defaults to `null`, which `readCanonical` treats as
				// "never resume": `if (piVersion === null) return COLD("pi-version-changed")`. So EVERY
				// `run.resume` cold-started, on every wired worker, while reporting success. The stamp
				// `promoteSession` writes was correct the whole time; the comparison simply never happened.
				// The processor tests inject `prepareWorkspace` directly and never see this wrapper, which is
				// why nothing caught it (REQ-RESUMABLE-SESSION).
				...(deps.prepareWorkspace ? { prepareWorkspace: (j, t, opts) => deps.prepareWorkspace(j, t, { ...opts, queueJobId: job.id, ...(localWorkspace && { localWorkspace }) }) } : {}),
				replyReceivedAt: Number.isSafeInteger(job.data?.replyReceivedAt) && job.data.replyReceivedAt >= 0 ? job.data.replyReceivedAt : Number.isSafeInteger(job.timestamp) ? job.timestamp : null,
				// The one-shot pre-spend check (issue #231) needs the REAL BullMQ job's `.id` to excuse this
				// delivery's own earlier attempt -- runJob's effectiveJob has no `.id`, prepareWorkspace's
				// own injection above states why, and this one mirrors it. Omitted when unwired so a bare
				// processor keeps runJob's admit-everything default.
				// Same extend-don't-replace shape as `prepareWorkspace` above, for its reason: `runJob` passes
				// this one no options today, so there is nothing to lose yet -- and the day it does, a
				// replacing wrapper would lose it in the same silence.
				...(deps.checkOnceSpent ? { checkOnceSpent: (j, opts) => deps.checkOnceSpent(j, { ...opts, queueJobId: job.id }) } : {}),
				...(deps.checkAutomationGone ? { checkAutomationGone: (j) => deps.checkAutomationGone(j, { queuedAt: job.timestamp }) } : {}),
				...(deps.checkOnlyWhenOff ? { checkOnlyWhenOff: (j) => deps.checkOnlyWhenOff(j, { queueJobId: job.id }) } : {}),
				...(deps.checkSwitchedOff ? { checkSwitchedOff: (j) => deps.checkSwitchedOff(j, { queuedAt: job.timestamp, queueJobId: job.id }) } : {}),
				// Issue #645: a recovery is enqueued from the REAL BullMQ job (its `.id` is the run id of an original, its `.name`
				// the add's name, its `.data` what the recovery copies), which only this scope holds; runJob's effectiveJob has
				// none of them. Bound like collectChain above, and omitted when unwired so runJob keeps its inert default.
				...(deps.enqueueRecovery ? { enqueueRecovery: (args) => deps.enqueueRecovery({ ...args, job }) } : {}),
				// The jobs running on this host (`{ list() }`, ids and admission instants), so a recovery whose base job still runs
				// HERE is delayed rather than started beside it. The processor's own ledger, unless a wiring hands one in.
				runningJobs: deps.runningJobs ?? runningJobs,
				// Observability follows the actual reservation, never the configured cap before admission.
				onDollarHold: (hold) => runningJobs.update?.(runningKey, { holdMicros: hold?.amountMicros ?? 0, holdAt: hold?.at ?? Date.parse(startedAt) }),
				onDollarCounted: (counted) => {
					runningJobs.update?.(runningKey, { counted });
					// Issue #1361: and on disk, before the step it announces, so that a worker that dies leaves word of it.
					deps.takenDollars?.say({ id: job.id, at: Date.parse(startedAt), counted });
				},
				// Issue #1104: whether this processor removes a killed client's container before that job's retry can start, which
				// its host budget's sweep does (`killedClient` above), and no other host can start it meanwhile. The hold is this
				// host's process memory, so only a job no other host drains qualifies: one on this host's own queue, or any job
				// of a worker with no host queue (the never-fits refusal's predicate above). A job on a fleet's shared queue is
				// recorded as the stop it was. After the `...deps` spread, like the bound injections above: a wiring cannot
				// claim a removal its processor does not make.
				killedClientSafeguard: hostBudget !== null && (!multiHost || (job.queueName ?? QUEUE) !== QUEUE),
				// Issue #1508: whether this job was stopped (a cancel, its time) or the worker is stopping, for the issue's working
				// marker: a stopped job puts none on, and a stopping worker does not wait for the marker's removal, so the shutdown
				// bound stays the record's (wiring.test.mjs sums the bounds). After the spread, like the injections above.
				workingAborted: () => signal.aborted === true,
				workingShuttingDown: () => shuttingDownNow(),
				// Issue #1592: this host's own reading of the limit, never a field of the container's answer, and after the spread.
				limitAfterTools: () => limitAfterTools,
				limitRedraws: () => limitRedraws,
				creditAfterTools: () => creditAfterTools,
			});
			// Issue #1309: a job dropped since its item closed takes back the mark that its wait was satisfied, or the next
			// request on its target would be refused as superseded by a job that never ran.
			if (result?.reason === ITEM_CLOSED_REASON) await waitState.clearSatisfied?.(job.id, { dedupId: waitDedupIdOf(job) });
			// Gate round 4 of PR #479: stopped again as runJob returns, before anything is recorded (a result with no
			// container never passed the exit stop above). A cancel that lands after is never acknowledged, and its
			// requester's re-read says the job finished. One acknowledged before, on a result that is not the cancel (a
			// pre-spend refusal that finished after the ack, since a container would have seen the abort), is recorded as
			// the cancel the operator was told of, the result it replaced named in the log.
			await stopCancelPoll();
			let outcome = result;
			if (signal.aborted === true && ["operator-cancel", "agent-cancel"].includes(signal.reason) && result?.reason !== signal.reason) {
				deps.log?.("cancel_acked_before_result", { jobId: job.id, was: `${result?.outcome}/${result?.reason ?? ""}` });
				outcome = { ...result, outcome: "policy", reason: signal.reason };
			}
			// Issue #1046: a refusal after the subscription prepare and before any container never reached the provider.
			if (outcome?.outcome === "policy" && !containerAsked) await releaseUnstartedTrial();
			const endedAt = new Date().toISOString();
			outcome = await resultToFaults(outcome, { startedAt, endedAt });
			await settleSteer({ result: outcome });
			recordAfterGate({ job, result: outcome, startedAt, endedAt });
			return outcome;
		} catch (error) {
			// Issue #448 (gate round 2 of PR #473): a local job held until rootful Podman's service restarts goes back to the
			// delayed set WITHOUT spending an attempt, the pause gate's move, since a service held up past one retry backoff
			// failed a job that heals by itself (measured). Bounded by the hold's own start, stored on the job because a
			// deferral leaves `attemptsMade` alone and a worker restart must not reset it; past the bound it fails for good
			// with its own reason token, whose comment names the restart. No run record is written per deferral (its defer
			// record says why it waits, and is replaced by the next): the job never started, and one run record a minute
			// for an hour would bury the run history.
			//
			// Gate round 3: the hour counts only while the worker kept checking. A check that comes more than two recheck
			// periods after the last one (the queue was paused, `pi-dispatch pause`, or no worker ran) starts the hold
			// afresh, since the time between was no evidence that the service stayed up; the last check's time is stored
			// beside the start. And the expired hold is RECORDED with its own token, the one its comment and the failure
			// hook carry, never the `container-never-started` of the throw it ends.
			// A CANCELLED JOB IS NEVER RUN AGAIN (gate of PR #479). The operator-cancel poll runs from pickup to the finally
			// below, so a cancel can be acknowledged (the signal aborted with "operator-cancel") after the job was picked up
			// and before this handler hands it back to the queue: a hold's `moveToDelayed`, or an `InfraRetry` BullMQ
			// retries after its backoff. Either ran the job later, with the request key already consumed, so nothing
			// cancelled it again. So every error this handler would hand back (every `InfraRetry`, the two holds' included,
			// since both are one) is asked ONE question first, in ONE place, so the three paths cannot drift apart: was this
			// job cancelled? A request not yet polled is read too, and acknowledged and consumed as the poll would. Either
			// ends the job as the operator's cancel, the policy result the aborted-container path already returns, recorded,
			// one fixed comment, never retried. A shutdown's abort is not a cancel: that job is held or retried as before,
			// so it survives the restart.
			// `readPending: false` asks only whether the poll ALREADY acknowledged a cancel (the signal), and leaves a request it
			// had not read unanswered.
			let cancellationReason = signal?.reason === "agent-cancel" ? "agent-cancel" : "operator-cancel";
			const operatorCancelled = async ({ readPending = true } = {}) => {
				if (signal?.aborted === true) return ["operator-cancel", "agent-cancel"].includes(signal.reason);
				if (!readPending) return false;
				if (typeof redis?.get !== "function") return false;
				let req = null;
				try {
					req = await redis.get(cancelReqKey(job.id));
					if (req == null) { req = await redis.get(agentCancelReqKey(job.id)); if (req != null) cancellationReason = "agent-cancel"; }
				} catch {
					return false;
				}
				if (req === null || req === undefined) return false;
				if (job.data?.localEvent && deps.localEventRuntime) {
					try { await deps.localEventRuntime.store.cancel(job.data.localEvent); }
					catch { deps?.log?.("local_event_cancel_failed", { jobId: job.id }); return false; }
				}
				await Promise.resolve(redis.set?.(cancellationReason === "agent-cancel" ? agentCancelAckKey(job.id) : cancelAckKey(job.id), hostName, "PX", CANCEL_ACK_TTL_MS)).catch(() => {});
				await Promise.resolve(redis.del?.(cancellationReason === "agent-cancel" ? agentCancelReqKey(job.id) : cancelReqKey(job.id))).catch(() => {});
				return true;
			};
			// A retry that already spent (a container that ran and exited as infra) keeps what it spent on the record (and, issue
			// #644, where its run got to, `progress`, which the processor put on the error beside `resources`, with the steps its
			// skill declares, `skillSteps`, issue #1355), and
			// says the processor's own operator-cancel sentence; one that never started says it was cancelled before it did.
			// The session rides along as the aborted-container path keeps it (`mergeSession`, already applied to the throw).
			// A NON-retryable error (gate round 3) is not known to have started nothing, so it says the processor's own
			// operator-cancel sentence, keeps whatever `budgetReserved` it carried, and its own words go to the log, never lost.
			const endCancelled = async ({ retryable }) => {
				const spent = error?.budgetReserved === true;
				const beforeStart = retryable && !spent;
				const cancelled = { outcome: "policy", reason: cancellationReason, exitCode: spent ? (error.exitCode ?? null) : null, turns: spent ? (error.turns ?? null) : null, tokens: spent ? (error.tokens ?? null) : null, ...(spent && error.usage ? { usage: error.usage } : {}), provider: error?.provider ?? null, model: error?.model ?? null, session: error?.session ?? null, budgetReserved: retryable ? spent : (error?.budgetReserved ?? null), ...(error?.dollars ? { dollars: error.dollars } : {}), ...(spent && error?.resources ? { resources: error.resources } : {}), ...(spent && error?.progress ? { progress: error.progress } : {}), ...(error?.skillSteps ? { skillSteps: error.skillSteps } : {}), ...(error?.loaded ? { loaded: error.loaded } : {}) };
				deps?.log?.("job_cancelled_instead_of_retry", { jobId: job.id, spent, retryable, ...(retryable ? {} : { failure: scrubCredentials(String(error?.message ?? error)).slice(0, 300) }) });
				if (said.comment) await Promise.resolve(said.comment(job.data, beforeStart && cancellationReason !== "agent-cancel" ? CANCELLED_BEFORE_START_COMMENT : TERMINAL_COMMENTS[cancellationReason])).catch(() => {});
				// It says no fault, and a try that was cancelled is no answer.
				const result = await resultToFaults(cancelled, { startedAt, endedAt: new Date().toISOString() });
				await settleSteer({ result });
				recordAfterGate({ job, result, startedAt, endedAt: new Date().toISOString() });
				return result;
			};
			// STOP THE POLL BEFORE ASKING (gate round 2 of PR #479). The poll ran until the finally below, so a request that
			// landed after the question was still acknowledged by it (ack written, request consumed, the CLI saying "cancel
			// accepted") while the job went on to its hold or its retry and ran again. So the poll is stopped first and any
			// tick already in flight awaited, and only then is the question asked: a cancel the poll took is seen on the
			// signal, one it had not read is read here, and one that lands after is never acknowledged, so its requester
			// truthfully says nothing was changed while the job is held or retried, and a second cancel removes it.
			//
			// EVERY ERROR, NOT ONLY A RETRY (gate round 3 of PR #479). On a non-retryable error the still-running poll could
			// acknowledge a cancel, so the CLI said the record would say operator-cancel while it said failed. The poll is
			// stopped the same way before the terminal path, and the question differs by one thing only. A cancel the poll
			// ALREADY acknowledged (the signal) ends the job as operator-cancel: the requester was told that, so the record
			// must agree, and the failure's own words go to the log. A request it had NOT read is left unanswered: the job
			// has failed for its own reason, the record says so, and the requester's re-read then says the job finished
			// before its worker read the cancel and nothing was changed. Consistent either way, never one said and the
			// other recorded. A retryable error reads that request too, since the job would otherwise run again.
			await stopCancelPoll();
			const retryable = error instanceof InfraRetry;
			const lastTry = attemptsBefore + 1 >= (Number(job.opts?.attempts) || 1);
			if (attemptMark !== null && !chosenWorked && retryable && error.reason === "container-never-started") await writeAttempt({}).catch(() => deps?.log?.("model_attempt_unrecorded", { jobId: job.id }));
			if (randomSelection && !chosenWorked && retryable && error.reason === "container-never-started") {
				// This reason is the runtime's or the processor's never-started verdict: an exit or a spawn fault, a pre-start
				// gate, or (issue #1104) a killed client whose watched runner never wrote its first line, which an image that
				// honours the watch writes before its first model call. Never mere silence from a runner nothing watched.
				const reset = await markModelSelectionNeverStarted(redis, randomSelectionId, randomSelection, { proven: true });
				if (reset.ok) randomSelection = reset.state;
			}
			// Issue #1046: the same positive verdict gives back a subscription trial this attempt claimed (exit 125 to 127, a
			// spawn fault, or a pre-start gate after the prepare). The verdict is the one the dollar and slot refunds trust
			// (processor.mjs `isNeverStartedRetry`): nothing ran, so the provider was never asked.
			if (retryable && error.reason === "container-never-started") await releaseUnstartedTrial();
			// Issue #1606: nor is anything paid for yet, so what pays is decided again: the plan first. A write that fails leaves the payer
			// this attempt had, which can only make the run wait for it. Issue #1778: new work is still in line, for a limit set since.
			if (retryable && error.reason === "container-never-started" && (payerWritten || ranWritten || freshWritten)) await pinWithout({ payers: loginSource.payers ?? {}, fresh: freshWritten });
			// Issue #1606: the credit a full plan's job was to go on with was gone at its start. Nothing ran, or the provider refused what did at no cost, so it is the wait for that plan again.
			const creditGone = error?.creditHold !== undefined;
			if (creditGone) error = new SubscriptionWait({ wait: "subscription-quota", until: now() + 60_000, resetAt: error.creditHold.until, connection: error.creditHold.connection, credit: error.creditHold.why });
			// Issue #1846: a full plan refused the run before it cost a thing, and its pool may draw again: the same wait, at no attempt.
			const redraws = error?.limitRedraw === true;
			if (redraws) error = new SubscriptionWait({ wait: "subscription-quota", until: now() + 1_000, resetAt: providerFailureRan?.resetAt ?? null });
			if (await operatorCancelled({ readPending: retryable || error instanceof SubscriptionWait || error instanceof LocalEventWait })) return await endCancelled({ retryable });
			if (error instanceof LocalEventWait) {
				await releaseAllHolds();
				await deferTo(job, token, error.untilMs, "local-event-debounce", { project });
			}
			// Issue #1605: signed out at the pickup (its end comes here), at its token or at the last check: the same wait, and the same end.
			const signedOut = error?.signedOutHold === true || (error instanceof SubscriptionWait && error.wait === LOGIN_SIGNED_OUT_WAIT);
			const expired = [LOGIN_SIGN_IN_EXPIRED, PLAN_CREDIT_CLOSED, PLAN_CREDIT_AFTER_TOOLS].includes(error?.reason) ? error : signedOut ? await signInExpired(error.connection ?? null) : error instanceof SubscriptionWait && error.credit !== null ? await creditExpired(error) : null;
			if (expired !== null) {
				await releaseUnstartedTrial();
				await settleSteer({ error: expired });
				recordAfterGate({ job, error: expired, startedAt, endedAt: new Date().toISOString() });
				throw expired;
			}
			if (error instanceof SubscriptionWait) {
				let reconsider = redraws;
				// This typed wait comes only from the processor's pre-spend subscription prepare.
				if (error.wait === "subscription-quota" && error.auxiliary !== true && error.quotaConfirmed === true && randomSelection && !selectedEffective?.modelSelectionContinuation && !selectedEffective?.recoveryOf) {
					const allowed = await allowModelSelectionQuotaReselection(redis, randomSelectionId, randomSelection, { beforeStart: true, quotaConfirmed: true, now });
					if (allowed.ok) { randomSelection = allowed.state; reconsider = true; }
				}
				// Issue #1593: the plan's usage could not be read. The time held is on the job, and at six hours it ends with its own
				// reason, but for a recovery, which its own deadline bounds. A trial this attempt claimed goes back first.
				const unread = error.wait === SUBSCRIPTION_USAGE_WAIT ? usageHold({ held: job.data?.subscriptionUsageHeldMs, last: job.data?.subscriptionUsageLastMs, now: now(), recovery: Boolean(job.data?.recoveryOf) }) : null;
				if (unread !== null) await releaseUnstartedTrial();
				if (unread?.expired) {
					const expired = Object.assign(new UnrecoverableError(`held ${Math.round(unread.heldMs / 60_000)} min for a subscription's usage to be read, and it was not`), { reason: SUBSCRIPTION_USAGE_UNREAD, provider: selectedEffective?.provider ?? job.data?.provider ?? null, model: selectedEffective?.model ?? job.data?.model ?? null, budgetReserved: false });
					await errorToFaults(expired, { startedAt, lastTry: true });
					await settleSteer({ error: expired });
					recordAfterGate({ job, error: expired, startedAt, endedAt: new Date().toISOString() });
					throw expired;
				}
				if (unread !== null) await job.updateData({ ...job.data, subscriptionUsageHeldMs: unread.heldMs, subscriptionUsageLastMs: now() });
				await releaseAllHolds();
				// Issue #1298: the model the subscription held, by the job the processor ran.
				const named = modelWaitOf(selectedEffective ?? job.data, error.wait, error.wait === "subscription-auth" ? error.until : error.resetAt, chosenModel);
				// Issue #1843: another agent's, found right before its start: its limits are asked anew there, and another job may have taken the sign-in meanwhile.
				if (error.wait === "agent-limit") await deferTo(job, token, error.until, "agent-limit", { project, resetAt: error.resetAt, ...named });
				if (error.wait === "agent-busy") await deferTo(job, token, error.until, "agent-busy", { project, ...named });
				if (error.wait === "agent-trial") await deferTo(job, token, error.until, "agent-trial", { project, ...named });
				if (error.wait === "subscription-auth") await deferTo(job, token, error.until, "subscription-auth", { project, connection: error.connection, ...named });
				if (error.wait === "subscription-quota") {
					const free = reconsider || (loginSource !== null && !creditGone && (await deps?.nextLogins?.stands(job, loginSource, error.connection)));
					const look = free || loginSource === null || creditGone ? null : await nextCreditLook(error);
					const until = free || look?.ok === true ? now() + 1_000 : Math.min(error.until, look?.credit !== undefined && Number.isSafeInteger(look.until) ? look.until : error.until);
					await deferTo(job, token, byTurn(until), "subscription-quota", { project, resetAt: error.resetAt, connection: error.connection, credit: look?.credit ?? error.credit, ...passedOver(error), ...heldToCredit(error), ...named });
				}
				if (error.wait === "subscription-owner") await deferTo(job, token, error.until, "subscription-owner", { project, ...named });
				// Issue #1605: a retest this attempt claimed goes back, since the plan was never asked: kept, it held the job for hours
				// after the sign-in it waited for.
				if (error.wait === LOGIN_SIGNED_OUT_WAIT) {
					await releaseUnstartedTrial();
					await deferTo(job, token, error.until, "login-signed-out", { project, connection: error.connection, ...waitEnds(), ...named });
				}
				// Issue #1008: a reading prepare took just now put the account at or above the quota reserve. Never a
				// reselection: the reserve is not exhaustion, and a committed draw waits on it.
				if (error.wait === "subscription-reserve") await deferTo(job, token, byTurn(error.until), "subscription-reserve", { project, resetAt: error.resetAt, connection: error.connection, ...passedOver(error), ...named });
				if (unread !== null) {
					deps?.log?.("subscription_usage_hold", { jobId: job.id, connection: error.connection, reason: usageUnreadWhy, heldForMs: unread.heldMs, delayMs: unread.until - now() });
					await deferTo(job, token, unread.until, "subscription-usage", { project, connection: error.connection, ...named });
				}
			}
			if (error?.holdUntilRestart === true) {
				const heldAt = now();
				const last = job.data?.podmanRestartHoldLastMs;
				const resumed = !Number.isFinite(last) || heldAt - last > 2 * PODMAN_RESTART_HOLD_RECHECK_MS;
				const since = !resumed && Number.isFinite(job.data?.podmanRestartHoldSinceMs) ? job.data.podmanRestartHoldSinceMs : heldAt;
				if (heldAt - since < PODMAN_RESTART_HOLD_MAX_MS) {
					await job.updateData({ ...job.data, podmanRestartHoldSinceMs: since, podmanRestartHoldLastMs: heldAt });
					deps?.log?.("podman_restart_hold", { jobId: job.id, heldForMs: heldAt - since, delayMs: PODMAN_RESTART_HOLD_RECHECK_MS, reason: String(error.message).slice(0, 300) });
					await deferTo(job, token, heldAt + PODMAN_RESTART_HOLD_RECHECK_MS, "podman-restart", { project });
				}
				const expired = Object.assign(new UnrecoverableError(`held ${Math.round((heldAt - since) / 60_000)} min for rootful Podman's service to restart, and it did not: ${error.message}`), { reason: PODMAN_RESTART_HOLD_EXPIRED, provider: error.provider ?? null, model: error.model ?? null, budgetReserved: false });
				await errorToFaults(expired, { startedAt, lastTry: true });
				await settleSteer({ error: expired });
				recordAfterGate({ job, error: expired, startedAt, endedAt: new Date().toISOString() });
				throw expired;
			}
			// Issue #645: a recovery job whose base attempt is still running on this host waits for it (`RecoveryWaitHold`, a
			// never-started InfraRetry carrying `recoveryWaitMs`). A recovery job has ONE attempt, so a plain throw would fail
			// it while the run is alive; the delay costs no attempt. It ends when the base settles, or at the run's recovery
			// deadline, which the host-lost sweep enforces.
			// Issue #704 review: a secret bundle profile this host does not serve (or declares twice), on a multi-host
			// worker's SHARED queue (`SecretBundleProfileHold`): handed back for the never-fits gate's recheck without
			// spending an attempt, so a host that declares the profile can take it. On a single host, or for a job on a
			// host's own queue, the processor refuses it instead (`secret-bundle-profile-unknown` / `-ambiguous`). Like
			// the never-fits deferral it waits for as long as no host serves it, and doctor fails on every host that
			// takes the project's jobs without the profile.
			//
			// RAISED IN THE PROCESSOR, not beside the never-fits gate above, deliberately (review round 2 asked): the
			// decision needs the per-job settings read (the overlay half of the bundle profiles), which comes after the
			// wait gate and the scope acquire, and the skip rules (chained, manual, opted-out, a changed trigger) that
			// must run first live in the processor's free gate. Hoisting the lookup alone would judge a job the processor
			// then skips, and would read the overlay a second time per pickup. The cost of staying is that each recheck
			// re-runs the gates above it (a held wait is re-asked, the scope is re-acquired, the image and egress
			// preflights re-run), all free reads, once a minute per held job.
			// Issue #918: a private endpoint this host does not declare, on a multi-host worker's shared queue
			// (`PrivateEndpointHold`): handed back for the never-fits gate's recheck without spending an attempt, so a host
			// that declares it can take the job; the bundle profile's hold below, and for its reasons.
			// Or, `slot`, a grant the processor confirmed that this pickup's own read did not, so no slot was taken: back
			// at the endpoint re-check, where the next pickup takes it.
			if (error?.privateEndpointHold === true && error.slot === true) {
				deps?.log?.("private_endpoint_hold", { jobId: job.id, delayMs: ENDPOINT_BUSY_RECHECK_MS, slot: true });
				await deferTo(job, token, now() + ENDPOINT_BUSY_RECHECK_MS, "private-endpoint", { project, ...(typeof error.endpoint === "string" ? { endpoint: error.endpoint } : {}) });
			}
			if (error?.privateEndpointHold === true && error.slot !== true) {
				deps?.log?.("private_endpoint_hold", { jobId: job.id, delayMs: NEVER_FITS_RECHECK_MS, slot: false });
				await deferTo(job, token, now() + NEVER_FITS_RECHECK_MS, "private-endpoint-host", { project, ...(typeof error.endpoint === "string" ? { endpoint: error.endpoint } : {}) });
			}
			// Issue #1605: signed out in the last moment before its container (`LoginSignedOutHold`): the wait its pickup would have found.
			if (error?.signedOutHold === true) await deferTo(job, token, now() + NEVER_FITS_RECHECK_MS, "login-signed-out", { project, connection: error.connection, ...waitEnds(), ...modelWaitOf(selectedEffective ?? job.data, LOGIN_SIGNED_OUT_WAIT, null, chosenModel) });
			// Issue #1605: the run it goes on with was on another login (`LoginsMovedHold`): written down, so the next pickup starts on it.
			if (error?.loginsMovedHold === true) await deferTo(job, token, now() + (error.unread ? NEVER_FITS_RECHECK_MS : 1_000), "login-choice", { project });
			// Issue #1264: another host is signed in to an MCP server this job names (`McpSignInHold`): handed back for it, like a bundle's.
			if (error?.mcpSignInHold === true) {
				deps?.log?.("mcp_sign_in_hold", { jobId: job.id, delayMs: NEVER_FITS_RECHECK_MS });
				await deferTo(job, token, now() + NEVER_FITS_RECHECK_MS, "mcp-sign-in-host", { project });
			}
			// Issue #1311: this host's model relay does not answer (`ModelRelayHold`), which its service manager mends in seconds or a person does.
			if (error?.modelRelayHold === true) {
				deps?.log?.("model_relay_hold", { jobId: job.id, delayMs: MODEL_RELAY_RECHECK_MS });
				await deferTo(job, token, now() + MODEL_RELAY_RECHECK_MS, "model-relay", { project });
			}
			if (error?.bundleProfileHold === true) {
				deps?.log?.("secret_bundle_profile_hold", { jobId: job.id, delayMs: NEVER_FITS_RECHECK_MS, reason: typeof error.reason === "string" ? error.reason : null });
				await deferTo(job, token, now() + NEVER_FITS_RECHECK_MS, "bundle-profile", { project });
			}
			if (Number.isFinite(error?.recoveryWaitMs) && error.recoveryWaitMs > 0) {
				deps?.log?.("recovery_wait_hold", { jobId: job.id, delayMs: error.recoveryWaitMs });
				// Issue #1298: a recovery whose own start failed (`recoveryRetry`) is no wait for a running attempt.
				if (error.recoveryRetry === true) await deferTo(job, token, now() + error.recoveryWaitMs, "recovery-retry", { project, holder: job.data?.recoveryOf });
				await deferTo(job, token, now() + error.recoveryWaitMs, "recovery-wait", { project, holder: job.data?.recoveryOf });
			}
			// Issue #1309 part 3: a follow-up waits while another job of its issue or its pull request waits or runs
			// (`FollowUpHold`), and is asked everything again after it, with no attempt spent and nothing recorded or posted.
			// Issue #1470: so does a person's report of a To do, while another job holds its item's window (`ItemBusyHold`).
			if (error?.followUpHold === true || error?.itemBusyHold === true) {
				deps?.log?.(error.itemBusyHold === true ? "todo_report_hold" : "follow_up_hold", { jobId: job.id, delayMs: FOLLOW_UP_HOLD_RECHECK_MS });
				await deferTo(job, token, now() + FOLLOW_UP_HOLD_RECHECK_MS, "item-busy", { project });
			}
			// Issue #761: a free gate of the processor read something a newer pi-dispatch wrote (`NewerReleaseHold`: the live
			// triggers file, for the one-shot, skew and approval checks, or a recovery's checkpoint), before the mint and every
			// reserve. Deferred like the recovery hold above, without spending an attempt, and with nothing settled, recorded or
			// posted: the job waits for a worker that reads the file. The log names the store, never the error's words.
			if (error?.newerRelease === true) {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: typeof error.what === "string" ? error.what : null, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { project, ...newerOf(typeof error.what === "string" ? error.what : null) });
			}
			// Issue #476: a job whose egress preflight found the rootless network keeper running on its own bridge but younger
			// than the minimum age is HELD until it is old enough (one `moveToDelayed`, no attempt), the move the hold above
			// makes, since a keeper merely young is not a keeper that does not hold: every joint start of the stack read it
			// at under a second and spent a queued job's attempt (measured on 4.9.3). A crash loop is young at every start,
			// so the hold is BOUNDED, and ends early on the evidence of one: the keeper the job waited on is gone, or another
			// start has taken its place. Either ends in an ordinary retry (an attempt, as any keeper that does not hold
			// costs) with its own reason token naming the loop. The hold's state is stored on the job, as the podman.service
			// hold's is, and read only while the checks come within the bound of each other: a later one starts afresh.
			const keeperHold = keeperHoldState(job, now());
			if (error?.keeperYoung && typeof error.keeperYoung === "object") {
				const young = error.keeperYoung;
				const restarted = keeperHold.startedMs !== null && keeperHold.startedMs !== young.startedMs;
				const heldMs = keeperHold.at - keeperHold.since;
				if (!restarted && heldMs < NETNS_KEEPER_YOUNG_HOLD_MAX_MS) {
					await job.updateData({ ...job.data, netnsKeeperHoldSinceMs: keeperHold.since, netnsKeeperHoldLastMs: keeperHold.at, netnsKeeperHoldStartedMs: young.startedMs });
					deps?.log?.("netns_keeper_young_hold", { jobId: job.id, keeperAgeMs: young.ageMs, heldForMs: heldMs, delayMs: young.waitMs });
					await deferTo(job, token, keeperHold.at + young.waitMs, "netns-keeper", { project });
				}
				const was = keeperHold.startedMs ?? young.startedMs;
				await markKeeperLoop(job, was === young.startedMs ? [was] : [was, young.startedMs]);
				const loop = new InfraRetry(netnsKeeperCrashLoopSentence({ was, now: young.startedMs, heldMs, remedy: error.keeperRemedy }), { reason: NETNS_KEEPER_CRASH_LOOP, provider: error.provider ?? null, model: error.model ?? null, budgetReserved: false, loaded: error.loaded });
				await errorToFaults(loop, { startedAt, lastTry });
				await settleSteer({ error: loop });
				recordAfterGate({ job, error: loop, startedAt, endedAt: new Date().toISOString() });
				if (!loop.faultWait) await noteRetry(job, { project });
				throw loop;
			}
			if (error?.reason === NETNS_KEEPER_NOT_HOLDING && keeperHold.startedMs !== null) {
				// The keeper this job was waiting on is no longer running on its bridge: it died young, the loop's other face.
				await markKeeperLoop(job, [keeperHold.startedMs]);
				const loop = new InfraRetry(netnsKeeperCrashLoopSentence({ was: keeperHold.startedMs, now: null, problem: error.keeperProblem ?? null, heldMs: keeperHold.at - keeperHold.since, remedy: error.keeperRemedy }), { reason: NETNS_KEEPER_CRASH_LOOP, provider: error.provider ?? null, model: error.model ?? null, budgetReserved: false, loaded: error.loaded });
				await errorToFaults(loop, { startedAt, lastTry });
				await settleSteer({ error: loop });
				recordAfterGate({ job, error: loop, startedAt, endedAt: new Date().toISOString() });
				if (!loop.faultWait) await noteRetry(job, { project });
				throw loop;
			}
			// A LATER ATTEMPT OF A JOB THAT SAW THE LOOP (gate of PR #479). The loop's retry comes after the queue's 60 s
			// backoff, when the hold's 30 s window has closed, and it meets a keeper that restarted out of order against the
			// proxy, or none: measured, it failed as `netns-keeper-not-holding`, and that attempt's record and terminal
			// comment replaced the loop's. The marker (the keeper starts seen) is not reset by the window, so any keeper
			// failure of this job after it is still named the loop.
			const loopSeen = job.data?.netnsKeeperLoopSeen;
			if (error?.reason === NETNS_KEEPER_NOT_HOLDING && Array.isArray(loopSeen) && loopSeen.length > 0) {
				const loop = new InfraRetry(netnsKeeperLoopAgainSentence({ seen: loopSeen, problem: error.keeperProblem ?? null, remedy: error.keeperRemedy }), { reason: NETNS_KEEPER_CRASH_LOOP, provider: error.provider ?? null, model: error.model ?? null, budgetReserved: false, loaded: error.loaded });
				await errorToFaults(loop, { startedAt, lastTry });
				await settleSteer({ error: loop });
				recordAfterGate({ job, error: loop, startedAt, endedAt: new Date().toISOString() });
				if (!loop.faultWait) await noteRetry(job, { project });
				throw loop;
			}
			// Issue #1422: the last attempt of a job its machine lost is not its end. Asked before anything is settled or recorded,
			// since what a job's end does (its folder's task, its work record, its comment, its inbox) cannot be taken back. An
			// earlier one whose container nobody saw end is asked too: it may finish its work, so the queue's own retry of it, which
			// waits for no proof, is called off where the machine is the cause.
			if (retryable && typeof deps?.hostWait === "function" && (lastTry || error.reason === "container-detached")) {
				const waits = await Promise.resolve().then(() => deps.hostWait(job, error, { asked: containerAsked })).catch(() => null) ?? null;
				if (lastTry || waits) error.hostWait = waits;
				if (waits && !lastTry) job.discard();
			}
			// Issue #1580: one that waits for its machine counts too, and goes on waiting by that rule.
			await errorToFaults(error, { startedAt, lastTry: lastTry || !retryable });
			await settleSteer({ error });
			recordAfterGate({ job, error, startedAt, endedAt: new Date().toISOString() });
			if (error instanceof InfraRetry) {
				// Retryable: BullMQ retries per attempts, after its backoff. The retry's reason is recorded first (issue #737),
				// since BullMQ delays the job itself after this throw, where no gate of ours can say why.
				if (!error.hostWait && !error.faultWait) await noteRetry(job, { project });
				throw error;
			}
			// A non-retryable, non-infra error (our bug) must not retry forever. UnrecoverableError
			// records it as failed-and-distinct in the queue's failed set without a retry.
			throw Object.assign(new UnrecoverableError(error.message), error.faultWait ? { faultWait: error.faultWait } : {});
		} finally {
			// Stop the run timers before verifying that its local folder is free, then release without throwing:
			// mask the job's real error, and a missed release wedges the scope until a worker restart.
			// The in-process halves go back synchronously inside each drain, before its first await.
			// AWAITED, not fire-and-forget. Two reasons, and the second is the one that bites: an unawaited
			// DEL is dropped by `shutdown`'s `process.exit(0)`, stranding the claim for its whole TTL on a
			// restart -- and the next same-scope job would otherwise race the release, be denied, and sit out a
			// full re-check interval while the slot it wanted went free behind it. The finally is already inside
			// an async function, and `release` never throws. Last taken, first given back: the endpoint holds
			// (issue #503), then the scope holds (project, then repo), then the host slot.
			clearTimeout(timer);
			clearTimeout(maxTimer);
			if (localContainerAttempted && !stopDidNotTake && typeof deps.localContainerGone === "function") {
				// A runtime CLI can lose its connection while the daemon still runs the container. Its exit alone
				// cannot free a writable host folder. An unanswered inspection keeps an orphan for the normal sweep.
				let bound;
				const gone = await Promise.race([
					Promise.resolve().then(() => deps.localContainerGone(name, venue)).catch(() => null),
					new Promise((resolve) => { bound = setTimeout(() => resolve(null), 2_000); bound.unref?.(); }),
				]);
				clearTimeout(bound);
				if (gone !== true) {
					stopDidNotTake = true;
					deps?.log?.("local_workspace_exit_unconfirmed", { jobId: job.id });
				}
			}
			await releaseAllHolds({ orphan: stopDidNotTake });
			clearInterval(claimRefresh);
			clearInterval(cancelPoll);
			signal.removeEventListener("abort", onAbort);
			// After the settle (issue #638): a final outcome stopped it already; an attempt that will be retried leaves its
			// keys to their 30 s expiry, so a reply in that gap is still held.
			await awaitKeeper?.stop().catch(() => {});
		}
	};
	const processJob = async (job, token, signal, said = attemptComment(deps?.comment)) => {
		// First, before any gate reads the data: a job queued by a newer pi-dispatch, whose fields this build would drop
		// or misread, waits for a worker that can read it (issue #761). A deferral, never a refusal: a refusal would use up
		// a forge delivery (its id deduplicates a redelivery for `FORGE_JOB_RETENTION_DAYS`) and spend a one-shot
		// trigger, and its record would be built from data this build cannot read. Nothing is spent, recorded or posted.
		if (jobDataNewer(job.data)) {
			deps?.log?.("newer_release_hold", { jobId: job.id, what: "job data", delayMs: NEWER_RELEASE_RECHECK_MS });
			await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { newer: "job-data", ...jobDataVersions(jobDataNewer(job.data)) });
		}
		// Issue #761: the triggers file on disk was written by a newer pi-dispatch (start.mjs's reload refused it and keeps
		// the last good schedules). ONE gate for every job, right after the job data's and before every branch below,
		// rather than a patch in each reader: the file is read live by many of them (the fork policy, the secret bundles,
		// the model roles, the answer rules, the question grouping, the approvals, the watch rules, the one-shot and skew
		// checks), and each would otherwise run on its last good copy or refuse. Waiting for this host's upgrade is the one
		// answer that neither misreads the file nor loses the work. A cron job minted from the last good schedules waits
		// here too, so no schedule the newer file changed runs as it was. Free, before anything is read, held or spent.
		if (triggersNewer() === true) {
			deps?.log?.("newer_release_hold", { jobId: job.id, what: "the triggers file", delayMs: NEWER_RELEASE_RECHECK_MS });
			await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf("the triggers file") });
		}
		// Issue #761: the settings file was written by a newer pi-dispatch. Asked HERE, with the same `getSettings` the
		// pickup reads, because several refusals run before the pickup's own read (the question grouping's, the never-fits
		// size, the wait gate's) and each comments, records and disarms a one-shot: one gate makes "every job defers" true
		// for all of them, where a check in each branch would be one more place to forget. Only the newer answer is acted
		// on. A throw falls through to the pickup, which reads again and handles it as it always did; nothing is held yet,
		// so nothing is given back.
		let headSettings = null;
		try { headSettings = await getSettings(); } catch {}
		if (headSettings?.invalid && headSettings.newer === true) {
			deps?.log?.("newer_release_hold", { jobId: job.id, what: "the settings file", delayMs: NEWER_RELEASE_RECHECK_MS });
			await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf("the settings file") });
		}
		// Issue #932: a notice that the semantic window dropped a request against a job that had already ended. It is never
		// run, so it is answered before every gate that could hold it (a pause window, a full scope, a wait): one fixed
		// comment on the item and a record, nothing reserved or spent (CONST-BUDGET-BEFORE-TOKENS), and a returned policy
		// outcome, never a throw (CONST-RETRY-INFRA-ONLY). Its policy outcome reaches the window release below, which is
		// a no-op for it: a notice is added with no window, so it holds none and can free none.
		if (isDuplicateNotice(job.data)) {
			const text = duplicateRequestComment(job.data);
			if (text !== null && said.comment) await Promise.resolve(said.comment(job.data, text)).catch(() => {});
			deps?.log?.("refused_duplicate_request", { jobId: job.id, survivingJobId: duplicateOfId(job.data) });
			return recordBeforePickup(job, { outcome: "policy", reason: DUPLICATE_REQUEST_REASON });
		}
		// Issue #1126: a wake notice (a label came off an item that may hold a dated job). It is never run, so it is answered
		// here, before every gate that could hold it: the held dated jobs its item's index lists are promoted on their own
		// queues, and each reads the item and ends, holds on or starts by what it finds. No record and no comment: a notice
		// is not a request. Its returned outcome names no reason, so the refusal net posts nothing and no window is freed (a
		// notice holds none).
		if (isDeferredStartWake(job.data)) {
			let item = null;
			try {
				item = semanticItemOf(job.data.kind, job.data.repo, job.data.target);
			} catch {
				item = null;
			}
			const woken = await answerDeferredStartWake(job, { waitState, deps, item });
			return { outcome: "policy", reason: null, exitCode: null, turns: null, tokens: null, budgetReserved: false, woken: woken.promoted };
		}
		// Issue #834: a merge gate step, deterministic worker code with no container and no spend. Answered here, before every
		// gate that holds a job: it reads the forge and records a decision, and holds nothing a pickup would give back. A
		// triggers file written by a newer pi-dispatch waits for this host's upgrade, as every job does; any other throw is
		// the queue's to retry.
		if (job.data?.kind === "merge-gate") {
			if (!deps.mergeGate) return { outcome: "policy", reason: null, exitCode: null, turns: null, tokens: null, budgetReserved: false };
			const { step, subject } = job.data.mergeGate ?? {};
			let answer;
			try {
				// Issue #834: a review's verdict and its deadline look again from the look that asked for the review.
				answer = typeof step === "string" && step.startsWith("agreement-") ? await deps.mergeGate.agreement(subject)
					: step === "check-deadline" ? await deps.mergeGate.reviewDeadline(subject)
					: await deps.mergeGate.check(subject, step === "check-review" ? reviewStepOf(subject) : Number(String(step).slice("check-".length)) || 0);
			} catch (error) {
				if (error?.newer === true) {
					deps?.log?.("newer_release_hold", { jobId: job.id, what: "the triggers file", delayMs: NEWER_RELEASE_RECHECK_MS });
					await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf("the triggers file") });
				}
				// The last attempt records `unknown` rather than leaving a `waiting` nothing will finish; an earlier one retries.
				const attempts = Number.isSafeInteger(job.opts?.attempts) ? job.opts.attempts : 1;
				if ((Number.isSafeInteger(job.attemptsMade) ? job.attemptsMade : 0) + 1 >= attempts) {
					const given = await deps.mergeGate.giveUp(subject, step).catch(() => null);
					return { outcome: "policy", reason: null, exitCode: null, turns: null, tokens: null, budgetReserved: false, mergeGate: given?.outcome ?? null };
				}
				throw error;
			}
			// Issue #1604: a pause window over everything held the review, so its deadline is that much later, and this look with it.
			if (Number.isSafeInteger(answer?.lookAgainAt)) await putBack(job, token, answer.lookAgainAt);
			return { outcome: "policy", reason: null, exitCode: null, turns: null, tokens: null, budgetReserved: false, mergeGate: answer?.outcome ?? null };
		}
		// Issue #1308: one look at what became of a run's work, as deterministic and as free as the gate's step above. Its last
		// attempt keeps a look that read nothing, so the run's next look still comes.
		if (job.data?.kind === "outcome") {
			const attempts = Number.isSafeInteger(job.opts?.attempts) ? job.opts.attempts : 1;
			await deps.outcomes?.step(job.data.outcome ?? {}, { last: (Number.isSafeInteger(job.attemptsMade) ? job.attemptsMade : 0) + 1 >= attempts });
			return { outcome: "policy", reason: null, exitCode: null, turns: null, tokens: null, budgetReserved: false };
		}
		// Issue #1571: a person's step on a proposed change to protected files, deterministic worker code with no container and no
		// spend, so it is taken before every gate that judges a run. A throw is the queue's to retry; a step the last one leaves open is
		// carried on by the asking host's own minute, off the store.
		if (job.data?.kind === "protected-change") {
			const { step, ...reference } = job.data.protectedChange ?? {};
			// Issue #1856: the person who pressed looks at it for the first try, where it comes at once. A later one is the worker's own.
			const watched = !(job.attemptsMade > 0) && now() - job.timestamp < CHANGE_WATCHED_MS;
			let answer;
			try {
				answer = !deps.protectedChanges ? { refused: "unavailable" } : step === "apply" ? await deps.protectedChanges.apply({ ...reference, watched }) : step === "take-back" ? await deps.protectedChanges.takeBack(reference) : { refused: "invalid" };
			} catch (error) {
				// An approval is carried on off the store; a take back is this job's alone, so its page hears when the last try is over.
				const attempts = Number.isSafeInteger(job.opts?.attempts) ? job.opts.attempts : 1;
				if (step === "take-back" && (Number.isSafeInteger(job.attemptsMade) ? job.attemptsMade : 0) + 1 >= attempts) await Promise.resolve(deps.protectedChanges.gaveUp?.(reference)).catch(() => {});
				throw error;
			}
			deps?.log?.("protected_change_step", { jobId: job.id, step: String(step), now: answer.step ?? null, refused: answer.refused ?? null });
			return { outcome: "policy", reason: null, exitCode: null, turns: null, tokens: null, budgetReserved: false, protectedChange: answer.refused ?? answer.step ?? null };
		}
		// Issue #1501: a console answer or a person's report of a To do (`answersOnly`) starts no container. The processor's
		// question step binds it or refuses it, and either way the job ends there, free. So it is answered here, before every
		// gate of the pickup, since those judge a run: a pause window, the size, a wait, a slot, a lock, the model with its
		// subscription admission, an endpoint and the host's budget. Judged by them, an answer waited behind running jobs, or was
		// refused for a model it never runs: it names none, so it took the deployment's, and a subscription admission refuses a job
		// with no finite model list (`auth-route-unbounded`). Its question then stayed open and came straight back. The run the
		// answer starts (the continuation) meets every gate at its own pickup. The heads above still hold an answer: a job, a
		// triggers file or a settings file a newer pi-dispatch wrote waits for this host's upgrade, as every job does.
		// Issue #1567 (DES-QUESTION-PAUSE): the run queued for an answer, while the sandbox that asked may still take it. Asked here, above every
		// gate: it must not stand in a lock's line, whose wait limit would give the answer back, for a lock the woken run may itself hold.
		if (job.data?.questionContinuation && deps?.questionPauses) {
			const { id, generation } = job.data.questionContinuation;
			let standing = await deps.questionPauses.store.standing(id, generation);
			// The run that was going on with it is over and never said it read it: its question opens again here, before a gate could hold that up.
			if (standing === "lost") {
				const lost = await deps.questionRuntime?.store.read(id).catch(() => null);
				const opened = lost?.record?.generation === generation ? await deps.questionRuntime.reopenLost(lost.record).catch(() => null) : null;
				if (opened?.reopened === true) return recordBeforePickup(job, { outcome: "policy", reason: "question-superseded", itemTold: true, question: { id, generation, role: "continue", mode: "fresh", ...(lost.record.cue ? { cue: lost.record.cue } : {}) }, exitCode: null, turns: null, tokens: null, budgetReserved: false });
				if (lost?.ok !== true || opened !== null) standing = "unread";
			}
			if (standing === "live" || standing === "unread") {
				deps?.log?.("question_answer_held", { jobId: job.id, delayMs: PAUSED_ANSWER_RECHECK_MS });
				await deferTo(job, token, now() + PAUSED_ANSWER_RECHECK_MS, "item-busy");
			}
			if (standing === "woken") {
				const got = await deps.questionRuntime?.store.read(id).catch(() => null);
				return recordBeforePickup(job, { outcome: "completed", reason: "question-answered", question: { id, generation, role: "continue", mode: "fresh", ...(got?.record?.cue ? { cue: got.record.cue } : {}) }, exitCode: null, turns: null, tokens: null, budgetReserved: false });
			}
		}
		if (answersOnly(job.data)) return answerOnly(job, token, said);
		// Issue #1241: and a person's bare word on what a council settled, for the same reason and one more: the gates hold it behind the very run it says no to (one
		// job at a time on the repository, the comment trigger's own wait, a lock), and then it stops nothing. Who may say it was the receiver's to judge before
		// it queued this. A comment that would start or go on with a run is none, and meets every gate below.
		const heard = deps?.councilRuntime ? await answerOnly(job, token, said, councilSaid) : null;
		// Issue #1567: and a reply that answers a sandbox that waits paused, which has room for it already.
		const took = heard === null && deps?.questionPauses && deps.questionRuntime ? await answerOnly(job, token, said, answerPaused) : heard;
		if (took !== null) return took;
		// Issue #1641: and a person's answer about main that the worker carries out itself. Behind the gates it waited for the login, the credit, the
		// slot and the budget of a run that never comes, for up to seven days, and the merges it lets go waited with it.
		const about = job.data?.questionContinuation && deps?.mainChecks ? await answerOnly(job, token, said, answerMain) : null;
		if (about !== null) return about;
		const sourceRefusal = await checkDraftAnswerSource(job.data, deps);
		if (sourceRefusal) {
			return recordBeforePickup(job, sourceRefusal);
		}
		if (job.data?.kind === "answer-draft" || job.data?.answerDraft) {
			if (!deps.answerDraftRuntime) return { outcome: "policy", reason: "answer-draft-unavailable", budgetReserved: false };
			const resolved = await deps.answerDraftRuntime.resolve(job.data, job.id);
			// Issue #761: the runtime read a triggers file a newer pi-dispatch wrote (a write that landed before the watcher's
			// reload said so) and answered before writing anything: the job waits as at the head, without using an attempt.
			if (typeof resolved.newer === "string") {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: resolved.newer, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf(resolved.newer) });
			}
			if (resolved.result) {
				await recordWatchOutcome({ job, result: resolved.result, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
				return resolved.result;
			}
			job.data = resolved.data;
		}
		if (job.data?.kind === "zero-touch-grouping" || job.data?.questionGrouping) {
			if (!deps.questionGroupRuntime) return { outcome: "policy", reason: "question-group-unavailable", budgetReserved: false };
			const resolved = await deps.questionGroupRuntime.resolve(job.data, job.id);
			// Issue #761: the runtime read a triggers or settings file a newer pi-dispatch wrote (one that turned newer after
			// the head's checks) and answered before setting any status: the job waits as at the head, never refused.
			if (typeof resolved.newer === "string") {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: resolved.newer, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf(resolved.newer) });
			}
			if (resolved.result) {
				await recordWatchOutcome({ job, result: resolved.result, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
				return resolved.result;
			}
			job.data = resolved.data;
		}
		// Issue #1108: a paid model pool check, a reference to one candidate of one row's pool, resolved against the file as it
		// stands now into the smallest job that reaches that candidate (model-pool-check-runtime.mjs).
		if (isModelPoolCheck(job.data)) {
			if (!deps.modelPoolCheckRuntime) return { outcome: "policy", reason: "model-pool-check-unavailable", budgetReserved: false };
			const resolved = await deps.modelPoolCheckRuntime.resolve(job.data, job.id);
			if (typeof resolved.newer === "string") {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: resolved.newer, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf(resolved.newer) });
			}
			if (resolved.result) {
				await recordWatchOutcome({ job, result: resolved.result, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
				return resolved.result;
			}
			job.data = resolved.data;
		}
		// Issue #1097: a dispatcher decision, a reference to one journaled event, resolved against the file as it stands now:
		// its day hold is taken there, before any slot, token or reserve (dispatcher-runtime.mjs).
		if (isDispatcherDecision(job.data)) {
			if (!deps.dispatcherRuntime) return { outcome: "policy", reason: "dispatcher-unavailable", budgetReserved: false };
			if (pauseWindowsNewer() === true) {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: "the pause windows file", delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf("the pause windows file") });
			}
			const resolved = await deps.dispatcherRuntime.resolve(job.data, job.id);
			if (typeof resolved.newer === "string") {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: resolved.newer, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf(resolved.newer) });
			}
			if (resolved.deferUntil) await deferTo(job, token, resolved.deferUntil, "pause-window", { window: resolved.window });
			if (resolved.result) {
				await recordWatchOutcome({ job, result: resolved.result, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
				return resolved.result;
			}
			job.data = resolved.data;
		}
		// Issue #1581: a test of main, whose commit is chosen here: the newest one seen, so that merges made while it waited are tested too. One a
		// later look replaced, or whose automation changed or went off, ends free.
		if (job.data?.mainCheck !== undefined) {
			const head = (await deps.mainChecks?.begin(job.data, job.id)) ?? null;
			if (head === null) return recordBeforePickup(job, { outcome: "policy", reason: "main-check-not-needed", exitCode: null, turns: null, tokens: null, budgetReserved: false });
			job.data = { ...job.data, mainCheck: { head } };
		}
		// Issue #834: a merge grant's review, a reference resolved against the triggers file as it stands now into a local job
		// of its own (merge-review.mjs). A grant that changed ends it with no verdict, which the gate reads as missing.
		if (isMergeReview(job.data)) {
			if (!deps.mergeReview) return { outcome: "policy", reason: "merge-review-invalid", exitCode: null, turns: null, tokens: null, budgetReserved: false };
			const resolved = await deps.mergeReview.resolve(job.data, job.id);
			if (typeof resolved.newer === "string") {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: resolved.newer, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf(resolved.newer) });
			}
			if (resolved.result) return recordBeforePickup(job, resolved.result);
			job.data = resolved.data;
		}
		// Issue #1240: a project's council, a reference to its record, resolved against the request and the settings as they
		// stand now into a local job of its own (council-runtime.mjs). What moved meanwhile ends it here, free.
		if (isCouncil(job.data)) {
			if (!deps.councilRuntime) return recordBeforePickup(job, { outcome: "policy", reason: "council-unavailable", exitCode: null, turns: null, tokens: null, budgetReserved: false });
			const resolved = await deps.councilRuntime.resolve(job.data, job.id);
			if (typeof resolved.newer === "string") {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: resolved.newer, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf(resolved.newer) });
			}
			if (resolved.result) return recordBeforePickup(job, resolved.result);
			job.data = resolved.data;
		}
		// Issue #1358: a draft of a task, a reference to a person's kept words, resolved into a local job of its own
		// (task-draft-runtime.mjs). One that was bought, stopped or is over buys nothing.
		// Issue #1314: a drafted fix by the same steps (fix-draft-runtime.mjs).
		if (isDraftJob(job.data)) {
			const drafting = draftsOf(job.data);
			if (!drafting) return recordBeforePickup(job, { outcome: "policy", reason: isFixDraft(job.data) ? "fix-draft-invalid" : "task-draft-invalid", exitCode: null, turns: null, tokens: null, budgetReserved: false });
			const resolved = await drafting.resolve(job.data);
			if (typeof resolved.newer === "string") {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: resolved.newer, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf(resolved.newer) });
			}
			if (resolved.result) return recordBeforePickup(job, resolved.result, resolved.project ?? null);
			job.data = resolved.data;
		}
		// Issue #789: a workflow dispatcher's step, a reference to one workflow at one step, resolved against the file and the
		// workflow as they stand now: every gate again, the step's hold taken in the processor before any reserve.
		if (isWorkflowStep(job.data)) {
			if (!deps.workflowRuntime) return { outcome: "policy", reason: "dispatcher-unavailable", budgetReserved: false };
			if (pauseWindowsNewer() === true) {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: "the pause windows file", delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf("the pause windows file") });
			}
			const resolved = await deps.workflowRuntime.resolve(job.data, job.id);
			if (typeof resolved.newer === "string") {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: resolved.newer, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf(resolved.newer) });
			}
			// Issue #1298: the workflow's own dispatcher paused by a person is its own reason, never a pause window.
			if (resolved.deferUntil && resolved.why === "dispatcher-paused") await deferTo(job, token, resolved.deferUntil, "dispatcher-paused", { dispatcher: resolved.dispatcher });
			if (resolved.deferUntil) await deferTo(job, token, resolved.deferUntil, "pause-window", { window: resolved.window });
			if (resolved.result) {
				await recordWatchOutcome({ job, result: resolved.result, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
				return resolved.result;
			}
			job.data = resolved.data;
		}
		if (job.data?.kind === "watch" || job.data?.watch) {
			if (!deps.watchRuntime) return { outcome: "policy", reason: "watch-unavailable" };
			// Issue #761: the watch runtime judges its own pause window below (`pauseUntil`, from the last good windows), and
			// it takes the finding, or files the issue, as soon as that says the target is not paused, before pickup's pause
			// gate ever runs. A pause windows file written by a newer pi-dispatch may pause the target, so the job waits for
			// this host's upgrade first, before anything is taken, as every other job does at the pause gate.
			if (pauseWindowsNewer() === true) {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: "the pause windows file", delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf("the pause windows file") });
			}
			const resolved = await deps.watchRuntime.resolve(job.data, job.id);
			// Issue #761: the runtime read the triggers file or the settings a newer pi-dispatch wrote (a write that landed
			// before the watcher's reload said so), and answered BEFORE taking the finding: the job waits as at the head.
			if (typeof resolved.newer === "string") {
				deps?.log?.("newer_release_hold", { jobId: job.id, what: resolved.newer, delayMs: NEWER_RELEASE_RECHECK_MS });
				await deferTo(job, token, now() + NEWER_RELEASE_RECHECK_MS, "newer-release", { ...newerOf(resolved.newer) });
			}
			if (resolved.deferUntil) await deferTo(job, token, resolved.deferUntil, "pause-window");
			if (resolved.result) {
				await recordWatchOutcome({ job, result: resolved.result, startedAt: new Date(now()).toISOString(), endedAt: new Date(now()).toISOString() });
				return resolved.result;
			}
			job.data = resolved.data;
		}
		// Kept workspaces can hold an arbitrary prepared ref; they never become agent workspaces (#771).
		const sandboxBoundary = await deps.checkSandboxWorkspace?.(job.data);
		if (sandboxBoundary?.unavailable) throw new InfraRetry("the local workspace sandbox boundary could not be read");
		if (sandboxBoundary?.outcome === "policy") {
			return recordBeforePickup(job, sandboxBoundary);
		}
		// Issue #1136: a resident's folder or exchange directory is never a job's, judged here before any slot and again at
		// prepare on the resolved folder (`resident-folder-guard.mjs`).
		const residentBoundary = await deps.checkResidentFolders?.(job.data);
		if (residentBoundary?.unavailable) throw new InfraRetry("the residents' folders could not be read");
		if (residentBoundary?.outcome === "policy") {
			return recordBeforePickup(job, residentBoundary);
		}
		if (!hostBudget) {
			const result = await pickup(job, token, signal, { budgetDeferred: false }, said);
			if (job.data?.answerDraft && result?.outcome !== "completed") await deps.answerDraftRuntime?.refused(job.data, result).catch(() => {});
			// Issue #1097: a decision refused before any container gives its day hold back; one collect settled is left alone.
			if (job.data?.dispatcherDecision && result?.outcome !== "completed") await deps.dispatcherRuntime?.refused(job.data, result).catch(() => {});
			if (job.data?.workflowStep && result?.outcome !== "completed") await deps.workflowRuntime?.refused(job.data, result).catch(() => {});
			// Issue #834: a review that did not complete stores no verdict, so the gate's next look leaves the pull request.
			if (isMergeReview(job.data) && result?.outcome !== "completed") await deps.mergeReview?.refused(job.data, result).catch(() => {});
			if (isCouncil(job.data) && result?.outcome !== "completed") await deps.councilRuntime?.refused(job.data, result);
			// Issue #1358: a draft that did not complete says why on its record, with what it cost where that is known.
			if (isDraftJob(job.data) && result?.outcome !== "completed") await draftsOf(job.data)?.refused(job.data, result).catch(() => {});
			return result;
		}
		// The pickup's TICKET: the ledger entry this pickup takes carries it, and only this pickup's release or
		// orphan can act on that entry, so a second pickup of the same job id (a stalled scheduled job handed back while
		// its first attempt still runs here) can never give back the first's hold.
		const budgetState = { budgetDeferred: false, ticket: hostBudget.enter(job.id) };
		try {
			const result = await pickup(job, token, signal, budgetState, said);
			if (job.data?.answerDraft && result?.outcome !== "completed") await deps.answerDraftRuntime?.refused(job.data, result).catch(() => {});
			// Issue #1097: a decision refused before any container gives its day hold back; one collect settled is left alone.
			if (job.data?.dispatcherDecision && result?.outcome !== "completed") await deps.dispatcherRuntime?.refused(job.data, result).catch(() => {});
			if (job.data?.workflowStep && result?.outcome !== "completed") await deps.workflowRuntime?.refused(job.data, result).catch(() => {});
			// Issue #834: a review that did not complete stores no verdict, so the gate's next look leaves the pull request.
			if (isMergeReview(job.data) && result?.outcome !== "completed") await deps.mergeReview?.refused(job.data, result).catch(() => {});
			if (isCouncil(job.data) && result?.outcome !== "completed") await deps.councilRuntime?.refused(job.data, result);
			// Issue #1358: a draft that did not complete says why on its record, with what it cost where that is known.
			if (isDraftJob(job.data) && result?.outcome !== "completed") await draftsOf(job.data)?.refused(job.data, result).catch(() => {});
			hostBudget.forget(job.id);
			return result;
		} catch (error) {
			if (!budgetState.budgetDeferred) {
				if (error instanceof DelayedError) hostBudget.suspend(job.id);
				else hostBudget.forget(job.id);
			}
			throw error;
		} finally {
			hostBudget.leave(job.id);
		}
	};
	return async function processor(job, token, signal) {
		// Issue #1023: a job that leaves here any other way than by a deferral waits at no gate any more (it ran, it was
		// refused, or it failed into a retry or for good), so what `waits` holds for it goes, at every gate (issue #1074),
		// and with it the job's place among those waiting for its scope. ONE place around every exit, as the host budget's
		// waiter bookkeeping is in `processJob`. A job that got through a gate has no entry there by now; this is for one
		// that ended before that gate on a later pickup, or whose move to the delayed set was refused. A deferral keeps
		// every entry: that job is still waiting.
		let deferred = false;
		// Issue #1136: the job's `admitted` line, at its first pickup, for every job the receiver did not admit when it
		// queued it (`workerAdmits` names the rule: attempt 0, the first move to active, never a recovery). Before any gate,
		// so a job deferred or refused at once has its admission ahead of its other lines.
		if (lifecycleFeed !== null && workerAdmits(job)) lifecycleFeed.write("admitted", lifecycleAdmittedFields(job));
		try {
			// One boundary covers pre-pickup refusals, ordinary results and a cancel that replaced a retry. Waiting for
			// processJob also waits for pickup's finally and its held resources, so a mere cancel request never frees the
			// window while the attempt is still settling. Throws (retries and deferrals included) leave it alone. The real
			// BullMQ job owns the stored key; its compare-and-delete cannot clear a newer run's window (#899).
			// A terminal cancel is not proof that a failed container stop succeeded: that existing exception retains its
			// orphaned resource holds. The semantic window bounds repeated intent, not isolation or resource admission.
			const said = attemptComment(deps?.comment, { wait: Boolean(deps?.faults?.facts(job)) });
			let result;
			try {
				result = await processJob(job, token, signal, said);
			} catch (error) {
				if (error?.faultWait) said.drop();
				throw error;
			} finally {
				if (result?.faultWait) said.drop();
				await said.go();
			}
			if (result?.faultWait) return result;
			// Issue #1470: the run an answer started was refused, here or in the processor, so the answer it took is given back where
			// no container of it started (the record knows). Once, for every way out above: a refusal before the processor (the
			// settings, the model pool, a lock or a wait that ran out) kept it for good, and the sweep queued the same finished job
			// again. NEVER A THROW: the run is settled and recorded, a container of it may have been paid for, and a person may have
			// cancelled it, so a second attempt would spend again or undo the cancel. A store that does not answer is said in the log,
			// and the sweep gives the answer back once this job has ended (`giveBack`'s `settled`). It reads this result then, and a
			// refusal after the money was reserved says nothing of a container by itself: `startOnRecord` says that this worker writes
			// a start on the record, so the record is right where it holds none. An earlier release's worker writes neither.
			const given = result?.outcome === "policy" && job.data?.questionContinuation !== undefined && deps?.questionRuntime ? await Promise.resolve(deps.questionRuntime.giveBack(job.data, String(job.id), result.reason)).catch(() => ({ error: "threw" })) : null;
			if (given?.error) deps?.log?.("question_give_back_failed", { jobId: String(job.id) });
			// THE REFUSAL NET (issue #969, refusal-net.mjs): a forge job refused before it spent anything that told its item
			// nothing gets the reason catalog's sentence for its reason, here, once, for every way out above. Awaited, so the
			// explanation is on the item before the completed listener runs; the adapter never throws.
			const net = refusalNetText({ data: job.data, result, posted: said.posted(), replay: settledReplays.has(result) });
			if (net !== null && deps?.comment) {
				deps?.log?.(net.unexplained ? "refusal_net_unexplained" : "refusal_net_posted", { jobId: job.id, reason: result.reason });
				await Promise.resolve(deps.comment(job.data, net.text)).catch(() => {});
			}
			// After the refusal's own words: the item read that the answer was received.
			if (given?.ok && given.say !== null && result.itemTold !== true && deps?.comment) await Promise.resolve(deps.comment(job.data, given.say)).catch(() => {});
			if (shouldReleaseSemanticWindow(result)) await releaseSemanticWindow(job, deps?.log, { cause: "policy" });
			// Settlement failure must not retry a command that already finished. Reconciliation observes its terminal
			// queue state and completes the same compare-by-generation transition after the connection recovers.
			if (job.data?.localEvent && deps?.localEventRuntime && !["local-event-wrong-worker", "local-event-invalid", "local-event-unavailable"].includes(result?.reason)) {
				try {
					await deps.localEventRuntime.store.finish(job.data.localEvent, { owner: String(token ?? job.id), discard: job.data.localEvent.once === true });
				} catch { deps?.log?.("local_event_settle_failed", { jobId: job.id }); }
			}
			// Issue #1571: a run that worked may have pushed over a change a person approved on its item, which its task then says.
			if (result !== null && typeof result === "object" && result.outcome !== "policy") await deps?.protectedChanges?.look?.(job.data);
			return given?.error ? { ...result, startOnRecord: true } : result;
		} catch (error) {
			deferred = error instanceof DelayedError;
			// Issue #834: a review has one attempt, so a throw that is no deferral ends it: no verdict, and the gate looks again.
			if (!deferred && isMergeReview(job.data)) await deps.mergeReview?.refused(job.data, null).catch(() => {});
			// Issue #1240: a council has one attempt too. One whose container ran was ended by its own collect already.
			if (!deferred && isCouncil(job.data)) await deps.councilRuntime?.refused(job.data, null);
			if (!deferred && isDraftJob(job.data)) await draftsOf(job.data)?.refused(job.data, error).catch(() => {});
			throw error;
		} finally {
			// Issue #1580: the one try of a fault, which waits for something else now, or was refused before it could show anything: another job may
			// be the try. One whose end was told has none any more.
			await deps?.faults?.waited(job);
			if (!deferred) for (const gate of WAIT_EPISODE_GATES) forgetWait(waitKey(gate, job));
		}
	};
}

/**
 * How long the stop of a job's cancel poll waits for a tick already in flight (gate round 4 of PR #479). About one Valkey
 * round trip under load, and far under the 25 s abort grace; past it a read still hanging cannot acknowledge anything.
 */
export const CANCEL_STOP_BOUND_MS = 1_000;

// The never-fits refusals' comments (SIZE_REFUSAL_COMMENTS, issue #596) and the cancelled-before-start one live in
// comment-tables.mjs since issue #710, re-exported here under the names they always had.
export { CANCELLED_BEFORE_START_COMMENT, SIZE_REFUSAL_COMMENTS };

/**
 * Store the keeper starts a crash loop was seen at on the job (gate of PR #479), outside the hold's 30 s window, so a
 * later attempt that fails on the keeper is still named the loop. Fail open: a lost marker costs only the name.
 */
async function markKeeperLoop(job, seen) {
	try {
		await job.updateData({ ...job.data, netnsKeeperLoopSeen: seen.filter((ms) => Number.isFinite(ms)) });
	} catch {
		// The loop is still named on this attempt; only a later attempt's name depends on the marker.
	}
}

/**
 * A job's young-keeper hold as stored on it (issue #476): `{ at, since, startedMs }`, `at` being now. The stored start
 * and the keeper start it waited on count only while the last check was within `NETNS_KEEPER_YOUNG_HOLD_MAX_MS` of
 * now; an older one (a retry after its backoff, a paused queue) is a fresh hold with no keeper start seen.
 */
export function keeperHoldState(job, at) {
	const last = job?.data?.netnsKeeperHoldLastMs;
	const current = Number.isFinite(last) && at - last >= 0 && at - last <= NETNS_KEEPER_YOUNG_HOLD_MAX_MS;
	const since = current && Number.isFinite(job.data.netnsKeeperHoldSinceMs) ? job.data.netnsKeeperHoldSinceMs : at;
	const startedMs = current && Number.isFinite(job.data.netnsKeeperHoldStartedMs) ? job.data.netnsKeeperHoldStartedMs : null;
	return { at, since, startedMs };
}

/**
 * A terminal stall can arrive in a second slot while the first is still working. BullMQ 5.80.4
 * tracks the second pickup by id even when it fails without a processor. That can discard the
 * first signal from its cancellation map. Keep an independent handle until the exact call ends.
 * A fresh failed Job has a new processedOn, so join by queue, id, enqueue time and attempt.
 */
export function makeLiveProcessors() {
	const active = new Map();
	// Three arguments are required for BullMQ to supply the signal.
	const track = (processJob) => async function tracked(job, token, signal) {
		const controller = new AbortController();
		let release;
		const done = new Promise((resolve) => { release = resolve; });
		active.set(job, { controller, done, attempt: job.attemptsMade + 1 });
		try {
			return await processJob(job, token, AbortSignal.any([signal, controller.signal]));
		} finally {
			active.delete(job);
			release(job);
		}
	};
	return {
		track,
		settlement(failed) {
			if (!failed?.queueName || !failed.id || !Number.isSafeInteger(failed.timestamp) ||
				!Number.isSafeInteger(failed.attemptsMade) || failed.attemptsMade < 1) return null;
			for (const [job, entry] of active) {
				if (job.queueName === failed.queueName && job.id === failed.id && job.timestamp === failed.timestamp &&
					entry.attempt === failed.attemptsMade) return entry.done;
			}
			return null;
		},
		/** The jobs whose processor runs in this process, each with the attempt it is: `[{ job, attempt }]`. */
		list: () => [...active].map(([job, { attempt }]) => ({ job, attempt })),
		cancel(job, reason) {
			const entry = active.get(job);
			if (!entry) return false;
			entry.controller.abort(reason);
			return true;
		},
		shutdown() {
			for (const { controller } of active.values()) controller.abort("shutdown");
		},
	};
}

export function createWorker({ connection, name, stopContainer, containerName, hostQueue = null, checkLease = null, scopeLease = null, findLocks, findTriggerSize, lockStore = null, lockWaitMaxMs, lockKeeperTickMs = LOCK_KEEPER_TICK_MS, checkTimeoutMs, concurrency, getSettings, readModelRoles, readModelAgents, findAgent, talkAgent, readModelPools, redis, deps, recordRun, settledRecord = null, previousRecord = null, limiter, pauseUntil, pauseHold = null, pauseWindowsNewer, triggersNewer, scopedLimits, projects, jobSizeEnv = {}, allocation = null, inFlight = makeInFlight(), waitState, afterMaxMs, deferredStartMaxMs, jobLimits, checkSlots = makeInFlight(), checkSlotCount, concurrencyNow, intervalMs, maxWaitMs, maxChecks, maxFaults, hostSlots = makeInFlight(), endpointSlots = makeInFlight(), endpointLease = null, modelEndpoints = null, privateEndpoints = null, overlayModels, extraClosers = [], hostBudget: hostBudgetOptions = null, runningJobs = makeRunningJobs(), waitEpisodes = makeWaitEpisodes(), liveProcessors = makeLiveProcessors() }) {
	// One Worker per queue name (issue #57). A host-affine job -- one whose folder, secret resolver or wait
	// check lives on THIS machine -- is enqueued to `pi-jobs@<name>` rather than filtered for at pickup,
	// because BullMQ has no selective pop and the put-it-back alternative does not work: promotion out of
	// the delayed set is gated on each worker's own `Date.now()`, so the fastest clock wins every hop and a
	// job that had to reach another host might never get there.
	// #227. REFUSED AT CONSTRUCTION, because the alternative is discovering it 30 minutes into a runaway
	// job. `stopContainer` is the only thing that enforces REQ-JOB-TIMEOUT-30M, and it is what the backend
	// table declares as `abortable: enforced` -- a wiring that omits it would make that declaration false
	// while every test that never aborts stayed green.
	if (typeof stopContainer !== "function") {
		throw new Error("createWorker: stopContainer is required -- it is the only thing that enforces the 30-minute job timeout");
	}
	const names = hostQueue ? [QUEUE, hostQueue] : [QUEUE];
	const workers = [];
	let failureShutdown;
	// Issue #1104: whether `stop` (below) has begun, read by every processor when it classifies a killed client.
	let shutdownRequested = false;
	let fatalExit = false;
	const consumerSupervisor = makeConsumerSupervisor({ onFatal: (fault) => { fatalExit = true; void failureShutdown(fault); }, onReplaced: (fault) => deps?.log?.("consumer_replaced", fault) });

	// THE HOST-WIDE BOUND, and the reason it has to exist at all. `PI_CONCURRENCY` bounds a HOST -- its RAM
	// and its share of the provider's concurrent-stream budget (DES-CONCURRENCY-3) -- but BullMQ's own
	// concurrency is per Worker, so two Workers at 3 would run six containers. This semaphore restores the
	// bound as a property of the machine. Process memory is still the correct store, for this entry's own
	// unchanged reason: it counts THIS host's containers, and the boot reaper clears survivors before
	// draining. Armed only when a host queue exists, so a single-host deployment builds one Worker and
	// never reaches the acquire.
	const hostBound = hostQueue ? { slots: hostSlots, limit: () => liveConcurrency() } : null;
	const liveConcurrency = () => workers[0]?.concurrency ?? concurrency;

	// THE HOST BUDGET (issue #596, phase 2, DES-HOST-BUDGET), built ONCE here and handed to every processor, for the host
	// slot's reason: it bounds the MACHINE, so two queues with two ledgers would each admit a full budget. Unlike the host
	// slot it is armed with ONE queue too, because a single Worker's count still cannot tell a 20g job from a 2g one.
	// `hostBudgetOptions` is start.mjs's (the settings, the default size, the facts reader, the orphan check); a bare
	// wiring passes none and keeps today's behaviour. The tick re-reads the facts, verifies stale holds and sweeps
	// orphans, off every job path, unref'd and cleared on stop like the registry's beat.
	// The live `PI_CONCURRENCY` is the budget's third dimension, so with a budget the host slot above is not taken.
	// Issue #1567: a job it refuses for memory may have a paused sandbox put to sleep for it.
	const hostBudget = hostBudgetOptions ? makeHostBudget({ scopedLimits, countLimit: () => liveConcurrency(), memoryWanted: (ask) => deps?.questionPauses?.board.wanted(ask), ...hostBudgetOptions }) : null;
	// Issue #1567: the jobs that gave their slot back and still run (`detachableJobs`), one per Worker; `stop` waits for them.
	const detachable = [];
	let budgetTick = null;
	if (hostBudget) {
		budgetTick = setInterval(() => void hostBudget.tick(), hostBudgetOptions.tickMs ?? HOST_BUDGET_TICK_MS);
		budgetTick.unref?.();
	}
	// Issue #1394: the named locks of a container whose stop did not take, kept and renewed until the runtime says it is
	// gone, asked through the budget's own `containerGone`. ONE keeper for both queues' processors, ticking off every job
	// path, unref'd and cleared on stop.
	const lockKeeper = lockStore ? makeLockKeeper({ containerGone: hostBudgetOptions?.containerGone ?? (async () => null), refreshMs: CLAIM_REFRESH_MS, log: (event, fields) => deps?.log?.(event, fields) }) : null;
	let lockKeeperTick = null;
	if (lockKeeper) {
		lockKeeperTick = setInterval(() => void lockKeeper.tick(), lockKeeperTickMs);
		lockKeeperTick.unref?.();
	}

	for (const queueName of names) {
		let worker; // referenced by cancelJob/applyConcurrency before assignment; only called later, so the TDZ is fine
		let slots;
		const processor = makeProcessor({
			// Issue #761: the endpoint tag of the Valkey this worker's clients dial (`valkeyEndpointTag`), from the judged
			// connection's own options, the address `parseConnection` read off the pinned URL, so it is the tag doctor computes
			// from the same URL. Null for a connection with none, which writes no `dollars.reservedIn`.
			valkeyTag: valkeyEndpointTag(connection),
			// Bound to THIS worker: a job on the host queue is cancelled by the worker draining that queue,
			// and the shared handle could not reach it.
			cancelJob: (id, reason, job) => job ? liveProcessors.cancel(job, reason) : worker.cancelJob(id, reason),
			// Issue #1104: set by `stop` below before it aborts the jobs, so a killed client classified during a shutdown is
			// recorded as the stop it was rather than refunded for a later attempt that this process's orphan cannot guard.
			shuttingDown: () => shutdownRequested,
			leaveSlot: (jobId) => slots.leave(jobId),
			leftSlotWaits: (jobId, waits) => slots.waits(jobId, waits),
			// Issue #1567: this process takes no job any more, since it restarts, stops or is retired, and an answer is no reason to begin one either.
			wakesHeld: () => consumerSupervisor.wakesHeld(),
			// Issue #287: the name the cancel poll writes into its ack, so the operator's terminal can say
			// WHICH host took the cancel. `name` is already the registry/client identity; "" for a
			// deployment that never declared one, and the ack's reader prints it as such.
			hostName: name ?? "",
			// #227. INJECTED, not built here. This was a one-line `docker stop` literal, which meant the abort
			// path -- the only thing that can end a runaway job -- was the one backend function unreachable
			// from `startWorker`. The wiring now passes the registry's per-job stop, so the container is
			// stopped by whatever venue built it.
			stopContainer,
			containerName,
			redis,
			getSettings,
			readModelRoles,
			readModelPools,
			...(readModelAgents ? { readModelAgents } : {}),
			...(findAgent ? { findAgent } : {}),
			...(talkAgent ? { talkAgent } : {}),
			// Issue #596, phase 2: the ONE host budget. `multiHost` is whether this worker declared a fleet (a host queue):
			// without one it declares no fleet and no other host is there to wait for, so a size that never fits here is refused rather than
			// deferred for a host that does not exist (gate round 2 of phase 2).
			hostBudget,
			multiHost: hostQueue !== null,
			// Late-bound over EVERY worker: an overlay concurrency change re-binds the live slot count at the
			// next job start, and with two queues both have to move or the host bound and the queue bounds
			// stop agreeing. Guarded so only an integer that actually differs touches the property.
			applyConcurrency: (n) => {
				if (!Number.isInteger(n)) return;
				for (const w of workers) if (w.concurrency !== n) w.concurrency = n;
			},
			pauseUntil,
			// Issue #1298: the pause gate's window, which the wait's record names.
			pauseHold,
			// Issue #761: whether the pause windows file on disk was written by a newer pi-dispatch (start.mjs keeps it beside
			// the last good windows). Every job defers `newer-release` at the pause gate while it is.
			pauseWindowsNewer,
			// Issue #761: whether the triggers file on disk was written by a newer pi-dispatch (start.mjs keeps it beside the
			// running schedules). Every job defers `newer-release` at the processor's head while it is.
			triggersNewer,
			// SHARED across both workers, and that sharing is the point rather than an optimisation: the
			// folder mutex, the per-scope ceiling and the wait-check lease all bound the HOST, so two
			// independent maps would double every one of them exactly as two Workers double concurrency.
			scopedLimits,
			projects,
			// Issue #596: the deployment's default job size settings, read beside the limits snapshot at every pickup.
			jobSizeEnv,
			allocation,
			inFlight,
			hostBound,
			scopeLease,
			// Issue #1394: the named locks, read per pickup, taken through the one store and kept through the one keeper.
			...(findLocks ? { findLocks } : {}),
			// Issue #1610: the size a job's own trigger sets, read per pickup from this host's own live triggers file.
			...(findTriggerSize ? { findTriggerSize } : {}),
			lockStore,
			lockKeeper,
			...(lockWaitMaxMs ? { lockWaitMaxMs } : {}),
			// Issue #503: the model endpoint bound. `endpointSlots` is SHARED across both Workers for the host
			// slot's reason: it bounds this host's calls on one server, and two maps would double it.
			endpointSlots,
			endpointLease,
			modelEndpoints,
			// Issue #918: this host's declared private endpoints, read per pickup.
			privateEndpoints,
			overlayModels,
			// Issue #230. Undefined pass-throughs take makeProcessor's own defaults (a wait state over the same
			// redis client, and the shared 30-day `after` ceiling), so a bare wiring behaves like a wired one.
			waitState,
			afterMaxMs,
			deferredStartMaxMs,
			jobLimits,
			// Issue #230, the polled tier. `concurrencyNow` reads the LIVE slot count rather than the boot value,
			// because the overlay can lower it through `dispatch_set` and a check must never take the last free
			// slot from a paid job.
			checkSlots,
			checkLease,
			checkSlotCount,
			checkTimeoutMs,
			concurrencyNow: concurrencyNow ?? liveConcurrency,
			intervalMs,
			maxWaitMs,
			maxChecks,
			maxFaults,
			deps,
			recordRun,
			// The run-record lookup a stalled job is checked against before it can run again (see the processor's
			// first gate). `null` in a bare wiring, which keeps today's behaviour: the job runs.
			settledRecord,
			previousRecord,
			// Issue #599, phase 2: SHARED across both workers for the host slot's reason: the registry row lists what this
			// HOST runs, and two maps would each list half.
			runningJobs,
			// Issue #1023: SHARED across both workers, for the in-flight map's reason: the two queues' jobs wait for the same
			// slots, so the memory of who waits for a scope, and for how long it has been busy, is the worker's. Since issue
			// #1074 it remembers the endpoint and host budget waits too, under the one bound.
			waitEpisodes,
		});

		// Issue #464: only a connection `parseConnection` built, which judges and pins the Valkey it dials.
		assertJudgedConnection(connection);
		worker = new Worker(queueName, liveProcessors.track(processor), {
			autorun: false, // listeners and the terminal-loop handler exist before the first fetch (#924)
			// maxRetriesPerRequest: null is REQUIRED for BullMQ's blocking connections, or it throws.
			connection: { ...connection, maxRetriesPerRequest: null },
			concurrency,
			maxStalledCount: 0, // a stalled paid job FAILS, never silently re-runs (verified live)
			// Issue #57. Conditional, so a bare createWorker builds a byte-identical options object -- and because
			// bullmq's own matcher accepts both the named and unnamed client-name spellings, naming costs nothing.
			...(name ? { name } : {}),
			...(limiter ? { limiter } : {}),
		});
		// Issue #468: an error of this worker is one line, its message, never BullMQ's console.error of the whole object
		// (which carried a failed AUTH's password in `command.args` before connection.mjs scrubbed it).
		onValkeyError(worker, `worker ${queueName}`);
		endsWithItsClient(worker);
		// Issue #1594: no job this worker finishes removes another, whatever rule it was queued with.
		ruleFinishedJobs(worker, finishedJobRule);
		slots = detachableJobs(worker, { onWaits: (jobId, waits) => consumerSupervisor.waits(queueName === QUEUE ? "shared" : "host", jobId, waits) });
		detachable.push(slots);
		workers.push(worker);
		consumerSupervisor.attach(worker, queueName === QUEUE ? "shared" : "host");
	}

	const primary = workers[0];
	// The host-queue worker, for the caller that must register listeners on both. Attached rather than
	// returned as a pair so every existing caller keeps receiving exactly what it received before.
	primary.hostWorker = workers[1] ?? null;
	// Issue #596, phase 2: the host budget, for the registry beat's thunks (start.mjs) and doctor-facing snapshots.
	primary.hostBudget = hostBudget;
	// Issue #599, phase 2: the jobs this host runs now, for the registry beat's `jobs` thunk (start.mjs).
	primary.runningJobs = runningJobs;
	primary.consumerSupervisor = consumerSupervisor;
	// Issue #1567: settles once no job that gave its slot back works any more: each has ended or waits paused. BullMQ's own wait knows none of them.
	primary.leftJobsRest = () => Promise.all(detachable.map((slots) => slots.rest()));

	let stopping;
	const stop = () => stopping ??= (async () => {
		// Issue #1104: first, before any job is aborted (`shuttingDown` in each processor).
		shutdownRequested = true;
		consumerSupervisor.stop();
		// Abort active jobs (=> docker stop via onAbort), then close. Without the cancel,
		// worker.close() would wait up to 30 minutes for the container. ONE shutdown for every queue: two
		// registrations would mean two `process.exit(0)` racing, and the second worker's containers would
		// outlive the handler that was meant to stop them.
		if (budgetTick) clearInterval(budgetTick);
		if (lockKeeperTick) clearInterval(lockKeeperTick);
		liveProcessors.shutdown();
		for (const w of workers) await Promise.resolve(w.cancelAllJobs?.("shutdown")).catch(() => {});
		// Issue #1567: `close` waits for the jobs that hold a slot, and a paused one gave its back: its sandbox is closed on that same signal.
		await Promise.all(detachable.map((slots) => slots.idle()));
		for (const w of workers) await w.close().catch(() => {});
		// Close auxiliary resources (a cron scheduler, the live-edit file watchers) after the worker drains.
		// Per-item catch so one failing or absent closer never strands the others or blocks exit -- matches
		// the swallow posture on cancelAllJobs above. The try/catch is NOT redundant with the `.catch`:
		// `Promise.resolve(x)` does not catch a SYNCHRONOUS throw from `x`, and `c.close` on a null entry
		// throws before `Promise.resolve` is ever reached. Either would escape this callback, reject the whole
		// shutdown and skip the `process.exit(0)` below. Jobs and containers are already stopped by then, so
		// what a stranded loop leaks is the rest of the list: `registry.close()` is the DEL that keeps a
		// stopped host from lingering as a ghost peer for its full TTL, and a ghost peer with a stale
		// `fpCron` is what makes a later `reconcileGated` refuse a legitimate reconcile. The comment above
		// promised this isolation before the code delivered it (issue #295). The loop itself bounds nothing:
		// a closer that never settles still blocks exit, so each closer bounds its own wait. The queues
		// `start.mjs` hands over did not until issue #813: each one's close waited for a start that never
		// comes when nothing answers VALKEY_URL, so this stop waited for its supervisor's kill. They now wait
		// a bounded time for the start and for the close, then disconnect (`closeQueueSettled`, `settleCloseOf`).
		//
		// Read LATE and deliberately: `start.mjs` pushes its live-edit watchers into this array AFTER handing
		// it over, because they are armed after the boot reconcile. Anything here that snapshots or copies
		// the array un-registers them in silence.
		await Promise.all(
			extraClosers.map((c) => {
				try {
					return Promise.resolve(c?.close?.()).catch(() => {});
				} catch {
					return Promise.resolve();
				}
			}),
		);
		// Release the shared ioredis client LAST (issue #300). Eight consumers ride it -- the budget, the
		// wait state, the leases, the run mirror, the host registry, the stall guard, the scope-claim sweep
		// -- and until here nothing in the product ever closed it; only the test harness did, reaching into
		// the captured wiring, which was the tell.
		//
		// SEQUENCED AFTER the drain above, never inside it. The raw client has no `.close`, so pushing it
		// into `extraClosers` is a silent no-op -- and the natural wrapper, `{ close: () => redis.disconnect() }`,
		// is worse than nothing: drained CONCURRENTLY by the Promise.all, it takes the connection down beside
		// `registry.close()`, and a recording server then received NO commands at all where this ordering
		// delivers the registry's DEL and SREM -- the DEL being what keeps a stopped host from lingering as
		// a ghost peer for its full TTL.
		//
		// `disconnect()`, not `quit()`, for a MEASURED reason rather than the plausible one. `quit()` answers
		// OK in 0ms against a REFUSED port; the hang it can suffer is a server that accepts the TCP
		// connection and never answers, where the client sits in status "connect" awaiting its ready check --
		// independent of `maxRetriesPerRequest` and of `enableOfflineQueue`, both measured. `disconnect()`
		// returns immediately in every case, and everything whose replies matter has already drained above.
		// Guarded, because the wiring tests hand createWorker a bare `redis: {}`. And wrapped, on the loop's
		// own rule stated above: a SYNCHRONOUS throw from this line would skip the `process.exit(0)` below
		// and hang the stop. The real client's disconnect does not throw; a test-injected one is one edit
		// away from doing so.
		try {
			redis?.disconnect?.();
		} catch {
			// A release that failed has already stopped mattering; the exit that follows is what a stop owes.
		}
	})();
	failureShutdown = makeConsumerFailureShutdown({ stop, drain: () => drainFailedConsumer(consumerSupervisor, { stopped: () => shutdownRequested }), log: deps?.log });
	// The signal path is `stop()` then exit, and the split is issue #299's: a boot that refuses AFTER the
	// Worker exists must be able to undo what it built WITHOUT exiting, because the refusal's own error --
	// not a 0 -- has to reach `cli.mjs`'s entryExitCode, and with every handle released above the process
	// drains to that code on its own. The closure keeps the name `shutdown` because the source pin in
	// `wiring.test.mjs` reads the registration lines below, deliberately, rather than constructing a
	// Worker to observe them.
	//
	// The handlers are `process.on` and stay for the process's life (issue #1465, `DES-STOP-HANDLERS-STAY-ARMED`).
	// `auth-store.mjs` imports proper-lockfile at its first transaction (a job on a subscription connection, a renewal, or
	// the console reading a plan's usage), and proper-lockfile registers signal-exit, whose listener sends the signal to
	// this process AGAIN whenever it counts itself the only listener left. A one-shot listener is removed before it runs,
	// so every stop after that found signal-exit alone and died by the second SIGTERM at the start of the drain: exit
	// 143, the containers of running jobs left to a `docker stop` nothing waited for, and launchd's KeepAlive starting the
	// worker again within a second, so `service stop` and `backup` saw it running. A listener that stays keeps signal-exit
	// counting two, and it never sends. A second signal during the drain is said and changes nothing: the drain it would
	// cut is the one that stops the containers, and SIGKILL stays each service manager's way to force a stop. Node hands
	// each listener the signal's name.
	let stopSignal = null;
	const shutdown = async (signal = "SIGTERM") => {
		if (stopSignal !== null) {
			// `force` names the one way to cut the drain short, for the person pressing Ctrl-C again.
			deps?.log?.("worker_stop_signal_repeated", { signal, first: stopSignal, force: "SIGKILL" });
			return;
		}
		stopSignal = signal;
		// The stop's two lines are the only record of it: without them a stop cut short and a clean one read alike.
		deps?.log?.("worker_stopping", { signal, jobs: runningJobs.size() });
		await stop();
		const code = fatalExit ? 1 : 0;
		deps?.log?.("worker_stopped", { signal, code });
		process.exit(code);
	};
	process.on("SIGTERM", shutdown);
	process.on("SIGINT", shutdown);
	// Windows never delivers an external SIGTERM. nssm's console-stop delivers Ctrl-C => SIGINT
	// (handled above); SIGBREAK covers console-close. Route it to the same shutdown so a stopped
	// worker still aborts in-flight jobs and docker-stops their containers rather than orphaning them.
	if (process.platform === "win32") process.on("SIGBREAK", shutdown);

	// Beside `hostWorker` and for the same reason it rides the return value rather than changing it:
	// every existing caller keeps receiving exactly what it received before, and the one new caller --
	// `startWorker`'s post-handoff catch (issue #299) -- reaches the teardown through the worker it was
	// handed. `stop` is the shutdown minus the exit; it is safe to call more than once, because every
	// step it takes is idempotent by that step's own contract.
	primary.stop = stop;

	return primary;
}

/**
 * `boundAfterAbort` with a zero grace, for tests only. The real bound is 30 seconds, which no test can wait
 * for, and the behaviour under test is what happens WHEN the grace expires -- not how long it is.
 */
export const __boundAfterAbortForTests = (run, signal, job, log) => boundAfterAbort(run, signal, job, log, 0);
