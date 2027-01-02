import { cleanTouch, touchScopeOf } from "./touch-state.mjs";
import { makeRedactor, secretValuesOf } from "./redact-secrets.mjs";
import { FOLDER_TASK_MOVED_REASON, folderTaskOfJob } from "./local-item.mjs";
import { loginOf, needsLogin, payerOf } from "./job-logins.mjs";
import { SIGN_IN_NEEDED, SubscriptionWait } from "./subscription-wait.mjs";
import { storedBilling } from "./billing-class.mjs";
import { makeCreditSpend } from "./plan-credit-start.mjs";
import { apiKeyVariable } from "./provider-key.mjs";
import { mergePolicyJobProblem } from "./merge-policy.mjs";
import { COUNCIL_LATE_COMMENT, MERGE_POLICY_COMMENTS, EGRESS_LISTS_COMMENTS, PRIVATE_ENDPOINT_COMMENTS, IDLE_BEFORE_WORK_COMMENT, THINKING_LEVEL_INVALID_COMMENT } from "./comment-tables.mjs";
import { readQuestionContext } from "./question-context.mjs";
import { stageModelRoleInputs } from "./agent-snapshot.mjs";
import { OBJECT_ALTERED } from "./git-hardening.mjs";
import { REPOSITORY_ALTERED } from "./materialize.mjs";
import { effectiveCostCapMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { validateFork, forkBranch, forkArchiveFact, FORK_THINKING_LEVELS, THINKING_SKIPPED_REASONS } from "./fork-job.mjs";
import { sessionKeyFor } from "./session-key.mjs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { jobProviders } from "./job-providers.mjs";
import { AGENTS, AGENT_NAME_RE, DEFAULT_AGENT } from "./agents.mjs";
import { jobShortfall } from "./agent-needs.mjs";
import { ABSENT, OPENSHELL_BIND_LINGERING, backendFor, DAEMON_APPLIES_BOUNDS, DEFAULT_BACKEND, DOCKER_ENDPOINT_LOCAL, DOCKER_NEVER_STARTED_EXITS, PODMAN_ADDS_NO_MOUNTS, PODMAN_BACKEND, PODMAN_BOUNDS_DELEGATED, PODMAN_CONF_WIDENS_JOB, OPENSHELL_GATEWAY_LOCAL, PODMAN_SERVICE_LOCAL, RUNTIME_ADDS_NO_MOUNTS } from "./backends.mjs";
import { resolveBackendName } from "./backend-registry.mjs";
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { checkTokenCap, recordTokenSpend, releaseLedgers, reserveLedgers } from "./budget.mjs";
import { configError } from "./config.mjs";
import { unqualifiedScope } from "./pause-windows.mjs";
import { PROJECT_CAP_REASON } from "./scoped-limits.mjs";
import { DEFAULT_SECRETS_PROFILE, secretsArmed } from "./secrets.mjs";
import { secretFileNameAllowed, secretFileNamesDistinct } from "./secret-file-names.mjs";
import { mergeBundleSecrets } from "./secret-bundles.mjs";
import { declaredProviderKey, providerKeyCandidates, withheldPoolKeys } from "./env-allowlist.mjs";
import { isReservedEnvName } from "./triggers.mjs";
import { imageFactsOf, loadedWithBase, loadedWithImage } from "./loaded-record.mjs";
import { mcpGrantEnds } from "./mcp-grants.mjs";
import { mcpRefusalComment } from "./mcp-preflight.mjs";
import { EXIT_COMPLETED, EXIT_INFRA, EXIT_POLICY } from "./exit-code.mjs";
import { CONTAINER_EXIT_UNKNOWN, CONTAINER_INFRA_EXIT, RECORD_REASON_RE } from "./record-reason.mjs";
import { COST_CAP_WHYS, EXIT_OOM_KILLED, RECORD_CLOCK_SKEW_MS, RUNNER_POLICY_REASONS, recordedAgent, recoveryCounts, recoveryCountsFromProgress } from "./run-history.mjs";
import { baseHasExtensions as baseHasExtensionsDefault, resetTrustPaths as resetTrustPathsDefault } from "./trust-paths.mjs";
import { normalizeHost, removeCheckpointPointer as removePointerDefault } from "./run-checkpoint.mjs";
import { RUN_BUDGET_MAX_KEYS, RUN_BUDGET_TOO_MANY_WINDOWS } from "./run-budget-ledger.mjs";
import { DEFAULT_EGRESS_PROXY } from "./egress.mjs";
import { addRelayCounts } from "./model-relay-record.mjs";
import { CAPABILITY_GATES, MAIN_PARTS_CAPABILITY, CREDENTIAL_REFRESH_CAPABILITY, DECISION_RESPONSE_ID_CAPABILITY, SUBSCRIPTION_LEASE_CAPABILITY, EXIT_AUTH_CAPABILITY, IDLE_WATCH_CAPABILITY, MCP_SIGN_IN_CAPABILITY, MODEL_RELAY_CAPABILITY, modelRelayImageComment, FOLDER_QUESTIONS_CAPABILITY, QUESTION_PAUSE_CAPABILITY, STEER_STDIN_CAPABILITY, TRANSCRIPT_STDERR_CAPABILITY, subscriptionHeaderTokens } from "./image-preflight.mjs";
import { approvalActor } from "./approval-policy.mjs";
import { SENT_BACK_BY, approvalCarried } from "./approval-state.mjs";
import { PROTECTED_CHANGE_GATE } from "./protected-paths.mjs";
import { auxiliaryModelsProblem } from "./model-ref.mjs";
import { askedEventOf, todoPlaceOf } from "./needs-person-events.mjs";
import { credentialRoutes } from "./provider-key.mjs";
import { pickupModelGates } from "./model-catalog.mjs";
import { ALLOCATION_CAP_REASON, ENVELOPE_MISMATCH_REASON } from "./allocation.mjs";

/** The refusal of a local job whose resolved folder belongs to another project than the one decided at pickup (issue #504 part B). */
export const LOCAL_FOLDER_PROJECT_CHANGED = "local-folder-project-changed";
// Issue #505: a portfolio cron job refused before it spends, because this host could not apply the plan it would write.
export const PORTFOLIO_NO_ENVELOPE = "portfolio-no-envelope";
import { DOLLAR_CAP_REASON, DOLLAR_KEY_PREFIX, deploymentWindowsOf, dollarLedgers, dollarSettlement, dollarsRecord, holdDeltas, holdPart, logSettledKeys, meteredMicros, modelDollarSettlement, notionalMicros, releaseDollars, reserveDollars, settleDollars } from "./dollar-budget.mjs";
import { billedModelRows, callableModelRefs, notionalSnapshotProviders, reserveVerdict } from "./reserve-estimate.mjs";
import { outputCapView } from "./output-cap.mjs";
import { answerTrailComment, consoleAnswerBy, consoleDraftOf, consoleForOf } from "./console-answer.mjs";
import { replyFirstText } from "./approval-first.mjs";
import { readDoneMeans } from "./finish-line.mjs";
import { readMainVerdict, tokenAskOf } from "./main-check.mjs";
import { FOLLOW_UP_STALE_REASON } from "./follow-up.mjs";
import { ITEM_CLOSED_REASON } from "./item-closed.mjs";
import { NEW_TASK_STARTED_BY, OWN_LABEL_REASON, TASK_NOT_STARTED_REASON } from "./new-task-job.mjs";
import { isFollowUpByCouncil, isFollowUpStart, workItemOf, causeOf } from "./work-record.mjs";
import { makeForgeTokens } from "./forge-token-end.mjs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { FORGE_JOB_RETENTION_MS } from "./retention.mjs";
import { githubFailureFields } from "./octokit-log.mjs";
// The forge-comment tables (issue #710): every fixed sentence this file posts, in one leaf the reason catalog can import
// without the job path. Re-exported below under the names they always had here.
import { AUTOMATION_OFF_TODO_COMMENT, COUNCIL_UNCAPPED_COMMENTS, FAILED_COMMENT_BY_REASON, QUESTION_ANSWERED_PAUSED_COMMENT, PLAN_CREDIT_AFTER_TOOLS, QUESTION_COMMENTS, ENDED_AFTER_TOOLS, SUBSCRIPTION_LIMIT_AFTER_TOOLS, questionOpenComment } from "./comment-tables.mjs";
import { personWords } from "./closed-sites.mjs";
import { commandsOf, withCommandSources } from "./command-source.mjs";
import { answersOnly, askModeOf, isAnswerCandidate, phrasedReply, readQuestionHandoff, savedAnswerQuestion } from "./question-runtime.mjs";
import { isTodo, todoTrailComment } from "./question-todo.mjs";
import { readApprovalHandoff } from "./request-fields.mjs";
import { requestCounts } from "./request-contract.mjs";
import { requestHandoffDir, settleRequestImages } from "./request-images.mjs";
import { PAUSE_SAY_MS, steerTargetOf } from "./inbox-relay.mjs";
import { askLive, unregisterLive } from "./steer-inbox.mjs";
import { runWithPauses } from "./question-pause.mjs";
import { keepJobDirYoung, withWhatIsLeft } from "./question-pause-files.mjs";
import { makePauseAsk } from "./question-pause-run.mjs";
import { renewedForStart } from "./credential-refresh.mjs";
import { lifecycleJobFields } from "./lifecycle-feed.mjs";
import { MODEL_AGENTS_INVALID_COMMENT, APPROVAL_CHOICE_COMMENT, APPROVAL_COMMENTS, PROTECTED_CHANGE_COMMENT, APPROVAL_PARK_NEWER_COMMENT, BRANCH_PROTECTION_UNREADABLE, BUNDLE_COMMENTS, DOLLAR_WINDOW_UNCAPPED_COMMENT, ENVELOPE_MISMATCH_COMMENTS, HELD_TAKEN_COMMENT, JOB_USER_COMMENTS, MODEL_NOT_ALLOWED_COMMENTS, MODEL_UNKNOWN_COMMENT, agentRefusalComment, modelUnknownComment, NETNS_KEEPER_CRASH_LOOP, NETNS_KEEPER_NOT_HOLDING, OVERLAY_REFUSED_COMMENT, PARKED_COMMENT, PARKED_COMMENT_PR, PODMAN_CONF_COMMENTS, RECOVERY_COMMENTS, REFUSAL_COMMENTS, TERMINAL_COMMENTS, VENUE_BUNDLE_REFUSED_COMMENT, VENUE_REFUSED_COMMENT, parkedComment } from "./comment-tables.mjs";
import { ROADMAP_LANES_FILE, editMovesOf, ownPrefixOf } from "./roadmap-edit.mjs";
import { mayProposeView } from "./project-view-collect.mjs";

/**
 * The forge comment's reason for each observation a floor refusal missed (issues #278 and #345), keyed like
 * `OBSERVATIONS` in `backends.mjs` and pinned to it. Fixed words only.
 */
export const OBSERVATION_COMMENT = Object.freeze({
	[DOCKER_ENDPOINT_LOCAL]: "the docker CLI is not observed sending containers to a daemon on this host, so the job's credentials could cross a network the deployment does not own",
	[DAEMON_APPLIES_BOUNDS]: "the container runtime is not observed applying a container's pid and memory bounds",
	[RUNTIME_ADDS_NO_MOUNTS]: "the container runtime is not observed adding no mounts of its own to a job container",
	// Issue #354: the podman venue's three, in the same fixed register. No path, no controller list and no service URL:
	// those are the evidence, which goes to the operator's log only.
	// Cause-neutral (issue #453): the observation misses both when a controller is not delegated and when no systemd user
	// manager runs for the account (measured: podman info then still lists every controller). Which one is the evidence's
	// to say, in the operator's log.
	[PODMAN_BOUNDS_DELEGATED]: "the worker's rootless Podman is not observed applying a container's pid, memory and cpu bounds",
	[PODMAN_ADDS_NO_MOUNTS]: "the worker's rootless Podman is not observed adding no mounts of its own to a job container",
	[PODMAN_SERVICE_LOCAL]: "the podman CLI is not observed running containers on this host rather than through a remote service, so the job's credentials could cross a network the deployment does not own",
	// Issue #683. Never reached through a floor alone: the openshell venue refuses a gateway it does not observe local
	// whatever the floor says (`venueRefused`), and this sentence is the floor's half for a deployment that also asks.
	[OPENSHELL_GATEWAY_LOCAL]: "the OpenShell gateway is not observed listening on this host, so the job's credentials could cross a network the deployment does not own",
});

/**
 * The forge comment's reason when a floor refusal names no observation this build has words for (issue #354): a
 * venue other than `local` that named none, or named one outside `OBSERVATIONS`. Venue-neutral on purpose. The
 * fallback used to be the docker endpoint's sentence, which is right only for `local`, whose preflight is the one
 * that could ever refuse without naming what it missed; told to a job on another runtime it blames a CLI that job
 * never touched. Not a key of `OBSERVATION_COMMENT`, which is pinned to the closed list one-for-one.
 */
export const OBSERVATION_COMMENT_UNNAMED = "the venue this job runs on did not confirm a guarantee the floor requires";

/**
 * The job orchestration. Deliberately a pure-ish function over INJECTED side-effecting deps, so
 * the money-safety ORDER can be tested without GitHub, Docker, or Redis.
 *
 * The order is the contract, and every step before `runContainer` must be free of provider spend:
 *
 *   0. refuse a job image this host does not have  -- INT-CONTAINER-RUNTIME-CONTRACT
 *   0a. refuse a job no non-root uid can run on this daemon, or whose image cannot run as the worker's uid
 *       (issue #341), and retry one whose job user could not be decided -- DES-JOB-USER-INFERRED-READ-BACK-ON-REQUEST
 *   0b. REFUSE a deployment with no usable credential for the job's provider, which costs nothing to
 *       ask and would otherwise be discovered with the budget already reserved -- CONST-BUDGET-BEFORE-TOKENS
 *       (gates 0 and 0b are not the first two: a one-shot already spent, a skewed wait, an unblessed
 *       backend and a backend floor this host is not observed to meet (#278, #345) are refused above them, and
 *       this ladder has never listed those)
 *   1. REFUSE an armed `run.resume` with no session store to persist into (the one fail-CLOSED case)
 *                                                 -- REQ-RESUMABLE-SESSION
 *   2. mint a scoped token (GitHub jobs, and local jobs opted in via `github: true`)
 *                                                 -- CONST-TOKEN-SCOPED-PER-JOB
 *   3. REFUSE an unprotected default branch (GitHub jobs only -- a local job has no repo)
 *                                                 -- REQ-BRANCH-PROTECTION-PRECONDITION
 *   4. resolve the default-branch SHA (fresh API), clone at it, materialise .pi/, write the prompt
 *   5. reserve a budget slot                      -- CONST-BUDGET-BEFORE-TOKENS
 *   6. ONLY NOW run the container (the only step that spends provider tokens)
 *   7. map the container exit code to retry-vs-success
 *
 * Budget is reserved as late as possible but strictly before the container, so a refusal from an
 * earlier free gate (unprotected repo, an armed resume with no store, clone failure) never consumes a
 * daily slot. The container is the only thing that spends money, so "before tokens" means "before this
 * line".
 *
 * Returns a result object on a non-retryable outcome; THROWS on a retryable (infra) one so BullMQ
 * retries per `attempts`. The caller (the BullMQ processor) turns the thrown/returned distinction
 * into the queue's retry behaviour -- that is INT-RUNNER-EXIT-CODE-PROTOCOL.
 */

/** The exit code of a container whose main process was SIGKILLed: a worker's stop or the kernel's OOM killer. */
const EXIT_SIGKILL = 137;

/**
 * Issue #596: whether a run's memory peak reached the container's own limit closely enough for its OOM kill to be the
 * job's own: `memPeak` (bytes, off the decisive exit line) at 90% of `limit` (bytes, the `--memory=` the worker passed)
 * or more. Both must be known; anything else is false, so the 137 stays infrastructure and retries.
 *
 * Why the check exists: `memory.events` `oom_kill` counts a kill by ANY OOM killer, the HOST's included, and the runner
 * tree's `oom_score_adj` of 1000 makes a job the host's first victim when the machine itself runs short. A kill of
 * that kind says nothing about the job's size, and a retry may well pass. A cgroup OOM happens only at the limit, so its
 * peak sits there: measured in the issue #596 lab, `memory.peak` read exactly the bound (64m, 80m) or just under it on
 * every venue. 90% and not 100% is the margin for that "just under"; nothing in between is read as a measurement.
 *
 * What it cannot see (the residual): a host OOM that strikes a job which is ALREADY at 90% of its own limit, page
 * cache included (a job that read large files counts that cache), reads as the job's own OOM. And the peak is a
 * high-water mark over the whole run, so a job that touched 90% early and was killed by the host later reads the same.
 */
export function peakReachedLimit(memPeak, limit) {
	if (!Number.isSafeInteger(memPeak) || !Number.isSafeInteger(limit) || memPeak < 0 || limit <= 0) return false;
	return memPeak >= Math.ceil((limit * 9) / 10);
}

// The post-spend terminal comments (TERMINAL_COMMENTS, issue #288), the park's, the model and job-user refusals', the
// durable-run refusals' and the bundle refusals' live in comment-tables.mjs since issue #710, with the rule each follows.
export { HELD_TAKEN_COMMENT, MODEL_UNKNOWN_COMMENT, NETNS_KEEPER_CRASH_LOOP, NETNS_KEEPER_NOT_HOLDING, OVERLAY_REFUSED_COMMENT, PARKED_COMMENT, PARKED_COMMENT_PR, RECOVERY_COMMENTS, TERMINAL_COMMENTS, parkedComment };

/**
 * The runtime a venue's own preflights talk to, named in a retry's words (issue #354). The message is the job_failed log
 * line and BullMQ's failedReason, so `local`'s stays byte-identical ("docker unavailable, ..."), the native podman venue
 * names podman (an operator reading "docker unavailable" on a host with no docker would chase the wrong daemon), and a
 * venue this build has no runtime word for gets the neutral phrase rather than a guess. `Object.hasOwn`, so a venue
 * named like a prototype key is not a runtime.
 */
const VENUE_RUNTIME = Object.freeze({ [DEFAULT_BACKEND]: "docker", [PODMAN_BACKEND]: "podman" });

function runtimeUnavailable(venue, gate) {
	return Object.hasOwn(VENUE_RUNTIME, venue) ? `${VENUE_RUNTIME[venue]} unavailable, ${gate} could not run` : `the container runtime is unavailable, ${gate} could not run`;
}

/**
 * The remedy an egress-proxy refusal's comment names. The compose profile starts the proxy on the DOCKER daemon, which a
 * job on the native podman venue cannot reach: rootless podman's `--internal` network reaches nothing on the host
 * (measured, issue #354), so its proxy must run under the SAME rootless podman on a named bridge network, which is what
 * docs/podman.md sets up. Every other venue names `pi-dispatch up` from the deployment folder, and ONLY that (issue #480,
 * PR #488's review): it starts the proxy in any folder init made, and it knows the folder. A compose line printed from
 * here could not: a folder /dispatch setup laid out needs its project and override, and without them `--profile egress
 * up -d` also starts compose's unprofiled valkey under project `deploy`, a second Valkey on a fresh volume or a clash on
 * its port. A proxy PI_EGRESS_PROXY names is the operator's own, which `up` never starts, so that one is theirs to start.
 */
function egressProxyFix(venue, proxy = DEFAULT_EGRESS_PROXY) {
	if (venue === PODMAN_BACKEND) return "Start it under the worker account's own rootless podman, on a named bridge network (docs/podman.md)";
	if (proxy !== DEFAULT_EGRESS_PROXY) return `PI_EGRESS_PROXY names your own proxy, which \`pi-dispatch up\` does not start: start ${proxy} yourself`;
	return "Start it with `pi-dispatch up` from the deployment folder";
}

/**
 * Did the runtime never hand control to the runner (issue #227)? ONE answer for the two places that ask it (issue
 * #501): the exit-code switch, which refunds such an exit as `container-never-started`, and the dollar settlement,
 * which must not settle a container that never ran (the refund in the catch gives its reservation back instead).
 * Two answers could drift: a never-started exit settled at the floor AND refunded would give back twice, and one
 * neither settled nor refunded would leave its hold standing.
 *
 * A detached container (issue #345) DID start, and an aborted one is classified by its flag first, so neither is
 * never-started whatever its code. The runner's own three codes are never the venue's never-started set's to claim.
 *
 * ONE aborted container is never-started (issue #1104, a runtime that stopped answering): its CLI client had to be
 * killed after the stop (`clientKilled`), its activity watch was armed and nothing came back at all
 * (`started === false`: an image that honours the watch writes its first line before its first model call, so its
 * runner never asked a provider anything), a time limit stopped it (`NEVER_STARTED_STOP_REASONS`), no person asked for
 * the job to end as well (`cancelRequested`: a cancel the poll handed on after that stop, or one waiting unread), the
 * worker was not shutting down when it classified the stop (`workerShuttingDown`: the orphan that guards a later
 * attempt dies with the process), and the wiring removes that container before any later attempt can start and no other
 * host can start one (`safeguarded`, the processor's `killedClientSafeguard`). Then the exit switch's aborted branch
 * throws it as `container-never-started`, refunded (retried while the job has attempts left; a scheduled tick has none)
 * and the settlement leaves its hold for the catch's refund, by this same answer. Every other abort is not
 * never-started, as before.
 */
export function isNeverStartedExit({ code, aborted, detached, clientKilled = false, started = null, abortReason = null, safeguarded = false, cancelRequested = false, workerShuttingDown = false }, neverStartedCodes) {
	if (detached === true) return false;
	if (aborted) return clientKilled === true && started === false && safeguarded === true && cancelRequested !== true && workerShuttingDown !== true && NEVER_STARTED_STOP_REASONS.includes(abortReason);
	if (code === EXIT_COMPLETED || code === EXIT_POLICY || code === EXIT_INFRA) return false;
	return (neverStartedCodes ?? []).includes(code);
}

/**
 * The abort reasons a never-started stop may carry (issue #1104): the job's time limits, the reasons index.mjs and the
 * activity backstop pass to `cancelJob`, which come from the clock alone. Never an operator's or an agent's cancel (a
 * person asked for the job to end, and a retry would undo that), a shutdown (the worker is stopping, and the next
 * boot's reaper owns that container), or `credential-expired` (the job was ended for its credential, not its clock).
 * Closed and exact like `ABORT_RECORD_REASONS`.
 */
export const NEVER_STARTED_STOP_REASONS = Object.freeze(["job-timeout-30m", "max-minutes", "idle", "stalled"]);

/** The key prefixes of a job's model dollar ledgers (`modelDollarRows`), to tell a model window's keys in a hold apart. */
function modelPrefixesOf(modelDollars) {
	return new Set((modelDollars ?? []).map((m) => m.keyPrefix));
}

/**
 * How long a console answer's trail claim lives: a forge job's retained data (`FORGE_JOB_RETENTION_MS`, retention.mjs),
 * the longest the same id can return. Derived, so a change to the retention moves the claim with it.
 */
export const CONSOLE_TRAIL_CLAIM_MS = FORGE_JOB_RETENTION_MS;

/**
 * Claim the one trail comment of a console answer (issue #642): true when this attempt set `console:trail:<jobId>` and
 * so must post, false when an earlier attempt of the same job already did, when the job's id cannot be derived, or when
 * Valkey did not answer (each logged by its kind, never the text). The id is the queue's own (`forgeDeliveryJobId` over
 * the job's kind, delivery id and replica), so a retry of the same job, which keeps its data, reaches the same key.
 * Never throws.
 */
async function claimConsoleTrail(redis, job, log) {
	let jobId;
	try {
		jobId = forgeDeliveryJobId(job.kind, job.trigger?.deliveryId, job.replica);
	} catch {
		log("console_trail_skipped", { kind: job.kind ?? null, reason: "no-job-id" });
		return false;
	}
	try {
		const set = await redis.set(`console:trail:${jobId}`, "1", "PX", CONSOLE_TRAIL_CLAIM_MS, "NX");
		if (set === "OK") return true;
		log("console_trail_skipped", { kind: job.kind ?? null, reason: "already-posted" });
		return false;
	} catch (error) {
		log("console_trail_skipped", { kind: job.kind ?? null, reason: "valkey-error", code: typeof error?.code === "string" ? error.code : "error" });
		return false;
	}
}

// `callableModelRefs` (the models a job may call) moved to reserve-estimate.mjs (issue #642) with the zero-rated test
// it feeds, so the console's reserve estimate and this processor's reserve judge one rule (`zeroRatedFor`).

// ── Durable runs (issue #645) ───────────────────────────────────────────────────────────────────────────────────────

/** How many times one run may be continued from its checkpoint: a recovery job numbered past this is `recovery-cap`. */
export const RECOVERY_CAP = 2;
/** The reason an armed run's attempt RETURNS with when its continuation was queued instead of a retry thrown. */
export const RECOVERY_ENQUEUED = "recovery-enqueued";
/** A recovery job whose run already reached its final outcome elsewhere: refused silently, never commented. */
export const RECOVERY_SUPERSEDED = "recovery-superseded";
/** How long a recovery job waits before asking again whether its base run's container is still running here. */
export const RECOVERY_WAIT_MS = 30_000;
/** How long a recovery job waits before trying again after a never-started fault (it has no attempt to retry with). */
export const RECOVERY_RETRY_WAIT_MS = 60_000;

/**
 * The run this attempt belongs to, decided from the job data alone (issue #645): `{ armed, runId, isRecovery, recovery,
 * recoverSkipped, seq, recovered, checkpoints }`. The last three are filled in as the attempt goes, so the record can say
 * them on every exit.
 *
 * `runId` is `job.recoveryOf` for a recovery job, else the queue's own id, DERIVED like the console trail's
 * (`forgeDeliveryJobId` over kind, delivery id and replica: queue.mjs `enqueueForgeJob` names every forge job so). The
 * processor is handed the effective job, which has no `.id`, and a derivation from data the queue itself keyed on is one
 * answer for every attempt, retries and recoveries included; a new wiring argument would be a second. A recovery job's
 * id (`<runId>.r<n>`) is never parsed: `recoveryOf` and `recovery` carry it.
 *
 * Not armed, with the reason the record names (fail open and say which): a local job (`local`, v1 recovers forge jobs
 * only, so it runs exactly as it did before #645) and a forge job whose id cannot be derived (`no-run-id`).
 */
function durableOf(job) {
	const d = { armed: false, runId: null, isRecovery: false, recovery: null, recoverSkipped: null, seq: null, recovered: null, checkpoints: null };
	if (job?.recover !== true) return d;
	if (job.kind === "local") {
		d.recoverSkipped = "local";
		return d;
	}
	if (typeof job.recoveryOf === "string" && job.recoveryOf !== "") {
		d.runId = job.recoveryOf;
		d.isRecovery = true;
		d.recovery = job.recovery;
	} else {
		try {
			d.runId = forgeDeliveryJobId(job.kind, job.trigger?.deliveryId, job.replica);
		} catch {
			d.recoverSkipped = "no-run-id";
			return d;
		}
	}
	d.armed = true;
	return d;
}

/** The durable-run facts the record carries, added to a result only when there are any (so every other is unchanged). */
function withDurable(result, d) {
	if (result === null || typeof result !== "object") return result;
	if (d.recoverSkipped === null && d.recovered === null && d.checkpoints === null) return result;
	return { ...result, ...(d.recoverSkipped !== null ? { recoverSkipped: d.recoverSkipped } : {}), ...(d.recovered !== null ? { recovered: d.recovered } : {}), ...(d.checkpoints !== null ? { checkpoints: d.checkpoints } : {}) };
}

/** The same on a throw, so a retried or failed attempt's record says them too (buildRecord reads the error). */
function tagDurable(e, d) {
	if (e === null || typeof e !== "object") return;
	try {
		if (d.recoverSkipped !== null && e.recoverSkipped === undefined) e.recoverSkipped = d.recoverSkipped;
		if (d.recovered !== null && e.recovered === undefined) e.recovered = d.recovered;
		if (d.checkpoints !== null && e.checkpoints === undefined) e.checkpoints = d.checkpoints;
	} catch {
		// a frozen error keeps its own fields
	}
}

/**
 * The run reached its final outcome (a completed or policy result): remove its checkpoint store entry, its Valkey
 * pointer and its budget ledger. Each best effort and logged by name, never thrown: every one has a TTL or a sweep
 * behind it, and a cleanup fault must not turn a finished run into a failure.
 */
async function endDurableRun(d, deps) {
	const log = typeof deps.log === "function" ? deps.log : () => {};
	const quietly = async (what, fn) => {
		try {
			const r = await fn();
			if (r && typeof r === "object" && (r.error || r.skipped)) log("durable_cleanup_failed", { what, code: String(r.error ?? r.skipped).slice(0, 40) });
		} catch (error) {
			log("durable_cleanup_failed", { what, code: typeof error?.code === "string" ? error.code : "error" });
		}
	};
	if (deps.workspaceCheckpointer) await quietly("store", () => deps.workspaceCheckpointer.remove(d.runId));
	// The wiring's seam when it hands one over; else run-checkpoint.mjs's own delete on this processor's client, so a bare
	// wiring cannot leave a pointer that makes a later recovery think the run is still live. It answers false, never a
	// throw, when Valkey did not answer: logged, and the pointer's 7-day expiry is the backstop.
	await quietly("pointer", async () => {
		const done = typeof deps.removeCheckpointPointer === "function" ? await deps.removeCheckpointPointer({ runId: d.runId }) : await removePointerDefault({ redis: deps.redis, runId: d.runId });
		return done === false ? { error: "unanswered" } : null;
	});
	if (deps.runBudgetLedger) await quietly("ledger", () => deps.runBudgetLedger.remove(d.runId));
}

/** A confirmed draft still belongs to the forge/account where it was captured. Check before even a
 * refusal/approval comment can mint credentials; a restarted worker may serve another configured instance. */
export async function checkDraftAnswerSource(job, deps) {
	const provenance = consoleDraftOf(job?.console);
	if (!provenance) return null;
	const refused = reason => ({ outcome: "policy", reason, budgetReserved: false });
	if (provenance.invalid || job.parkedReply !== true || !deps?.answerDraftStore || typeof deps.answerDraftRuntime?.checkSource !== "function") return refused("answer-draft-refused");
	let meta, input;
	try {
		meta = await deps.answerDraftStore.readMeta(provenance.draftSourceRunId);
		input = await deps.answerDraftStore.privateInput(provenance.draftSourceRunId);
	} catch { throw new InfraRetry("answer draft provenance could not be read", { reason: "container-never-started", budgetReserved: false }); }
	if (!meta || !["drafted", "sent"].includes(meta.status) || meta.draftRunId !== provenance.draftRunId || meta.draftDigest !== provenance.draftDigest || input?.source?.kind !== job.kind || String(input.source.repo).toLowerCase() !== String(job.repo).toLowerCase() || input.source.target?.type !== job.target?.type || input.source.target?.number !== job.target?.number || (input.source.projectId ?? null) !== (job.projectId ?? null) || (input.source.azure?.projectId ?? null) !== (job.azure?.projectId ?? null)) return refused("answer-draft-refused");
	try { return await deps.answerDraftRuntime.checkSource(input.source) === true ? null : refused("answer-draft-config-changed"); }
	catch { throw new InfraRetry("answer draft current forge identity could not be read", { reason: "container-never-started", budgetReserved: false }); }
}

/**
 * Who stopped a job the worker aborted, by the abort's own reason (`cancelJob(id, reason)`), as the record names it.
 * CLOSED and exact (the aborted branch's rule): "shutdown", an absent reason and any future value stay `worker-abort`, so
 * a pin bump changing what rides the signal can widen nothing. Issue #888 adds the limits: the activity backstop's
 * `idle` and `stalled`, an operator's ceiling `max-minutes`, and the 30-minute wall clock a job no watch covers keeps
 * (`job-timeout-30m`), which is a time limit too and is named as one, its record's `limits` saying which.
 */
/** The job images this process has already said lack `idleWatch` (issue #888), so the line is once per image. */
const IMAGES_WITHOUT_IDLE_WATCH = new Set();

export const ABORT_RECORD_REASONS = Object.freeze({ "operator-cancel": "operator-cancel", "agent-cancel": "agent-cancel", idle: "idle", stalled: "stalled", "max-minutes": "max-minutes", "job-timeout-30m": "max-minutes", "credential-expired": "credential-expired" });

export async function runJob(job, deps) {
	const sourceRefusal = await checkDraftAnswerSource(job, deps);
	if (sourceRefusal) return sourceRefusal;
	const touches = [];
	let touchLineageSkipped = null;
	// Issue #796: what the runner said of a canary's candidate, carried on every way out, since a job can load its candidate and still end any way at all.
	// Issue #800: what the job loaded, the same way and for the same reason, a retried attempt's record included: a server
	// that timed out exits 1 and retries (`mcp-unreachable`), and that record is the one a person opens to find out why.
	// Issue #1409: and the thinking level the job's session ran at, the same way, so a run stopped any way still says it.
	// Issue #1317: and what a job of a trigger with `run.knowledge` was told, and what one with `run.proposeNotes` proposed, as counts.
	const canaryFacts = { load: null, loaded: null, thinkingLevel: null, thinkingRequested: null, thinkingSkipped: null, knowledge: null, notes: null };
	// Both switches are the LIVE trigger's to say, here, before the image is asked what it can do, and never the queue's.
	if (job && typeof job === "object") {
		if (job.knowledge !== undefined || job.proposeNotes !== undefined) {
			job = { ...job };
			delete job.knowledge;
			delete job.proposeNotes;
		}
		const switched = deps?.knowledge?.switches(job);
		if (switched) {
			job = switched.job;
			deps = { ...deps, knowledgeAnswers: switched.answers };
			if (switched.facts.knowledge) canaryFacts.knowledge = switched.facts.knowledge;
		}
	}
	// Issue #1409: the thinking level this job runs at, read at pickup the named locks' way (`makeFindThinkingLevel`): a job
	// that carries one keeps it, and one that carries none takes the level its trigger names in the LIVE triggers file, so a
	// level set on a busy trigger reaches the jobs it already has queued, and nothing is refused for it. Before every gate,
	// so the image check, the container's variable and the record all judge one level. A read that throws keeps what the job
	// carries (the read fails open, and never throws by contract). The record's `requested` follows (`thinkingRequested`).
	if (job && typeof job === "object" && job.thinkingLevel === undefined && typeof deps?.findThinkingLevel === "function") {
		let live;
		try {
			live = await deps.findThinkingLevel(job);
		} catch {
			live = { skipped: "triggers-unreadable" };
		}
		if (typeof live?.level === "string") job = { ...job, thinkingLevel: live.level };
		// Failed open: the job runs as it arrived, and its record says why no level was read (`thinking.skipped`).
		else if (THINKING_SKIPPED_REASONS.includes(live?.skipped)) canaryFacts.thinkingSkipped = live.skipped;
	}
	if (typeof job?.thinkingLevel === "string") canaryFacts.thinkingRequested = job.thinkingLevel;
	const recordTouch = async (value) => {
		const event = cleanTouch(value);
		if (!event) return;
		touches.push(event);
		try {
			if (deps.touchOutbox) { const intent = await deps.touchOutbox.begin(event); await deps.touchOutbox.applied(intent); }
			else if (deps.touchStore) await deps.touchStore.write(event);
			else await deps.recordTouch?.(event);
		} catch { deps.log?.("touch_record_pending", {}); }
	};
	// Issue #1508: the add of this job's issue's working marker (runAttempt, as its container starts), its promise kept so the
	// removal is sent only after it settles: an add that outlives its bound must not land after the removal. Shared by
	// reference through the deps every attempt of this job is handed. null: this job put none on.
	const working = { add: null };
	let threw = false;
	try {
		const result = withCanaryLoad(await runJobInner(job, { ...deps, recordTouch, recordTouchGap: () => { touchLineageSkipped = "source-unavailable"; }, canaryFacts, working }), canaryFacts);
		return result && typeof result === "object" && (touches.length || touchLineageSkipped) ? { ...result, ...(touches.length ? { touches } : {}), ...(touchLineageSkipped ? { touchLineageSkipped } : {}) } : result;
	} catch (error) {
		if (canaryFacts.load !== null && error && typeof error === "object") error.canaryLoad = canaryFacts.load;
		if (canaryFacts.thinkingLevel !== null && error && typeof error === "object") error.thinkingLevel = canaryFacts.thinkingLevel;
		if (canaryFacts.thinkingRequested !== null && error && typeof error === "object") error.thinkingRequested = canaryFacts.thinkingRequested;
		if (canaryFacts.thinkingSkipped !== null && error && typeof error === "object") error.thinkingSkipped = canaryFacts.thinkingSkipped;
		if (canaryFacts.knowledge !== null && error && typeof error === "object") error.knowledge = canaryFacts.knowledge;
		if (error && typeof error === "object") {
			const ran = error.loaded ?? null;
			// A throw that already holds what the container said (`InfraRetry`'s `loaded`) came out of the run's own wrapper before
			// the processor could note it, so what is noted here is the worker's own facts alone. The line stands, with them added.
			if (ran !== null && canaryFacts.loaded !== null) error.loaded = loadedWithBase({ ...ran, ...imageFactsOf(canaryFacts.loaded) }, canaryFacts.loaded.baseSha);
			else if (ran === null && canaryFacts.loaded !== null) error.loaded = canaryFacts.loaded;
		}
		if (touches.length && error && typeof error === "object") error.touches = touches;
		if (touchLineageSkipped && error && typeof error === "object") error.touchLineageSkipped = touchLineageSkipped;
		threw = true;
		throw error;
	} finally {
		// Issue #1508: the run has ended. A job that put the marker on asks for it off however it ended, by a result or a throw
		// (an infrastructure retry puts it on again when its next attempt's container starts). A job that never put it on asks
		// only when it ended by a result (a refusal, an answer taken), to clear a marker kept for it, and the adapter then reads
		// the issue first and writes only where the marker is. A throw before the container is a hold or a retry the pickup
		// waits out and asks again (a private endpoint every few seconds), so it asks nothing. The removal waits for the add to
		// settle, so it always lands last. It never throws, and changes no outcome. A stopping worker sends it without waiting:
		// the shutdown's bound belongs to the run's record (index.mjs, wiring.test.mjs), and the worker exits soon after, so
		// a stop that cuts a run short may leave the marker until the next job of the issue ends, as a crash does; a drained
		// stop ends its runs first, and those removals are waited for.
		if (job?.target?.type === "issue" && typeof deps?.workingLabel === "function" && (working.add !== null || !threw)) {
			// `ran`: the add's own answer, true only when the forge took it (a skipped or refused add put nothing on, so the
			// removal reads the issue first, as for a job that never asked).
			const removal = (working.add ?? Promise.resolve(false)).then((added) => deps.workingLabel(job, false, { queueJobId: typeof deps.queueJobId === "string" ? deps.queueJobId : null, ran: added === true })).catch(() => {});
			if (deps.workingShuttingDown?.() !== true && !(await settledWithin(removal, deps.workingLabelBoundMs))) deps.log?.("working_label_slow", { jobId: typeof deps.queueJobId === "string" ? deps.queueJobId : null, step: "off" });
		}
	}
}

/**
 * Issue #1508: how long a job waits for its working marker, at its container's start and at its end. The marker decides
 * nothing, and a forge or a Valkey that stopped answering (BullMQ's connections queue a command forever) must not hold a
 * container's start or a run's end: past the bound the job goes on, and the write finishes, or not, on its own, the
 * removal still after the add (runJob chains them). A bound that expires is logged as `working_label_slow`.
 */
export const WORKING_LABEL_BOUND_MS = 15_000;

/** Whether `promise` (which never rejects) settled within the bound: true, or false when the bound ran out first. */
async function settledWithin(promise, boundMs = WORKING_LABEL_BOUND_MS) {
	const ms = Number.isSafeInteger(boundMs) && boundMs > 0 ? boundMs : WORKING_LABEL_BOUND_MS;
	let timer;
	try {
		return await Promise.race([promise.then(() => true, () => true), new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); })]);
	} finally {
		clearTimeout(timer);
	}
}

function withCanaryLoad(result, facts) {
	if (result === null || typeof result !== "object" || (facts.load === null && facts.loaded === null && (facts.thinkingLevel ?? null) === null && (facts.thinkingRequested ?? null) === null && (facts.thinkingSkipped ?? null) === null && (facts.knowledge ?? null) === null && (facts.notes ?? null) === null)) return result;
	return { ...result, ...(facts.load !== null ? { canaryLoad: facts.load } : {}), ...(facts.loaded !== null ? { loaded: facts.loaded } : {}), ...((facts.thinkingLevel ?? null) !== null ? { thinkingLevel: facts.thinkingLevel } : {}), ...((facts.thinkingRequested ?? null) !== null ? { thinkingRequested: facts.thinkingRequested } : {}), ...((facts.thinkingSkipped ?? null) !== null ? { thinkingSkipped: facts.thinkingSkipped } : {}), ...((facts.knowledge ?? null) !== null ? { knowledge: facts.knowledge } : {}), ...((facts.notes ?? null) !== null ? { notes: facts.notes } : {}) };
}

/**
 * Issue #1241: `/approve`, `/decline` or `/choose` on an item whose request a council settled already, with nothing open there that it would answer. A person has the
 * last word, and these are no request for a run: another choice than the council's stops its run, and neither starts one. The result it ends with, or null for every
 * other job. The worker asks it before every gate of the pickup (index.mjs), since those judge a run: behind them a no waited until the run it says no to had ended.
 * One that was queued as such a word (`councilWord`) and is none by now ends too: it was never a request, and the item's window did not see it.
 */
export async function councilSaid(job, deps) {
	const after = await deps.councilRuntime?.personSays?.({ job });
	if (after?.error) throw new InfraRetry("council state could not be read", { reason: "container-never-started", budgetReserved: false });
	if (!after && job.councilWord === true) {
		await deps.comment?.(job, COUNCIL_LATE_COMMENT);
		return { outcome: "policy", reason: "council-word-late", budgetReserved: false, exitCode: null, turns: null, tokens: null };
	}
	if (!after) return null;
	await deps.comment?.(job, after.text);
	return { outcome: "policy", reason: after.word === "same" ? "council-decided" : "council-overruled", budgetReserved: false, exitCode: null, turns: null, tokens: null };
}

/** What the item of a run hears that an approval there holds back (approval-first.mjs), or null where the refusal's own words say it: an ordinary approval's, and one nobody could read. */
async function heldBackText(job, deps) {
	const { first = null } = (await Promise.resolve(deps.approvalFirst?.on(job)).catch(() => null)) ?? {};
	const taken = deps.questionTaken?.record ?? null;
	if (first === null || (!first.change && taken === null)) return null;
	const by = taken?.answer?.actor?.kind;
	if (taken !== null) return replyFirstText(first, isTodo(taken) ? "report" : by === "council" ? "council" : "started", { typed: by === "forge" });
	return replyFirstText(first, typeof job.trigger?.comment?.body === "string" ? "reply" : "start", { typed: job.console === undefined });
}

async function runJobInner(job, deps) {
	// Queue fields never confer approval authority. Resolve the host-owned decision before the mint or any reserve.
	job = { ...job };
	delete job.approvalDecision;
	// Issue #917: the question an earlier run asked carries into a continuation only from the record, at pickup, never from
	// the queue: a queued `questionInput` is dropped like a queued decision.
	delete job.questionInput;
	// Issue #1241: `byCouncil` is a mark and no authority. What this run goes on by is read off the request's store below, and sets it or takes it off;
	// a recovery goes on with a run that was judged so, and keeps it.
	if (job.recoveryOf === undefined) delete job.byCouncil;
	// Issue #1571: and so is `byChange`.
	if (job.recoveryOf === undefined) delete job.byChange;
	// Issue #917 (REQ-QUESTION-LIFECYCLE): a reply that answers a fresh-mode question, a console answer, or the continuation
	// an answer started. Before the approval read, the mint and every reserve (CONST-BUDGET-BEFORE-TOKENS): an answer ends
	// here with no container and no spend, a refusal is RETURNED (CONST-RETRY-INFRA-ONLY), and only a store that did not
	// answer throws, so the queue retries it. A forge comment that answers nothing runs exactly as it would have.
	// Issue #1241: asked here again for a job whose pickup could not say (`councilSaid`): it must never go on and start a run.
	const said = await councilSaid(job, deps);
	if (said !== null) return said;
	const questionJob = job.questionAnswer !== undefined || job.questionContinuation !== undefined;
	if (questionJob || (deps.questionRuntime && (isAnswerCandidate(job) || savedAnswerQuestion(job) !== null))) {
		const id = deps.queueJobId ?? forgeDeliveryJobId(job.kind, job.trigger?.deliveryId, job.replica);
		// Who answered, where that was no person (issue #1241): off the question's own store, never off the job.
		const settledBy = (record) => (record?.answer?.actor?.kind === "council" ? record.answer.actor.id : null);
		const fact = (record, role) => (record?.id ? { question: { id: record.id, generation: record.generation, role, mode: record.mode, cue: record.cue, ...(role === "continue" && settledBy(record) !== null ? { by: "council" } : {}) } } : {});
		if (!deps.questionRuntime) {
			await deps.comment?.(job, QUESTION_COMMENTS["question-state-unavailable"]);
			return { outcome: "policy", reason: "question-state-unavailable", budgetReserved: false, exitCode: null, turns: null, tokens: null };
		}
		let asked;
		try {
			asked = await deps.questionRuntime.before({ ...job, id }, { queuedAt: Number.isSafeInteger(deps.queuedAt) ? deps.queuedAt : null });
		} catch (cause) {
			// Issue #1501: the runtime answers a store it could not read as `error`, so what it throws is the queue add of the run an
			// answer starts, after the answer was bound (`goOn`). That is infrastructure, and the queue's retry is its own answer
			// (`rebind`), which queues the same run again under the same id. Failed for good, the record said answered while the item
			// was told the job failed, and only the sweep queued the run, a half hour later.
			throw new InfraRetry("the run an answer starts could not be queued", { cause, reason: "container-never-started", budgetReserved: false });
		}
		if (asked.error) throw new InfraRetry("question state could not be read", { reason: "container-never-started", budgetReserved: false });
		if (asked.newer === true) throw new NewerReleaseHold("a question record or the triggers file");
		// Issue #1470: a report's run takes its item's window, as a parked answer's does, and another job holds it: this one waits.
		// Issue #1567: and so does the run queued for an answer while the sandbox that asked may still take it.
		if (asked.busy === true) throw new ItemBusyHold();
		// It was lost as it did, and nobody knows whether it read the answer: the question is open again, which its item heard, and nothing runs with it.
		if (asked.reopened === true) return { outcome: "policy", reason: "question-superseded", itemTold: true, ...fact(asked.record, "continue"), budgetReserved: false, exitCode: null, turns: null, tokens: null };
		// It did take it: the run that asked goes on, so this one ends with nothing to say.
		if (asked.woken === true) return { outcome: "completed", reason: "question-answered", ...fact(asked.record, "continue"), budgetReserved: false, exitCode: null, turns: null, tokens: null };
		if (asked.refused) {
			// Nobody replied on the item where a person reported a To do on the console, so a report that came second, or to one that
			// was asked again or ended, says nothing there: its run's own record says it. What ended the To do itself is said.
			if (job.todoReport === undefined || (asked.refused === "question-policy-changed" && asked.kept !== true)) await deps.comment?.(job, asked.first ? replyFirstText(asked.first, "answer", { typed: job.console === undefined }) : asked.refused === "council-uncapped" ? COUNCIL_UNCAPPED_COMMENTS.open : QUESTION_COMMENTS[asked.refused] ?? QUESTION_COMMENTS["question-state-unavailable"]);
			return { outcome: "policy", reason: asked.refused, ...fact(asked.record, job.questionContinuation !== undefined ? "continue" : "answer"), budgetReserved: false, exitCode: null, turns: null, tokens: null };
		}
		if (asked.answered) {
			const record = asked.answered.record;
			// The zero-touch touch the answer is (`question-answer`), on the run that asked, at the moment it was answered.
			const at = record.answer?.at ?? Date.now();
			await deps.recordTouch?.({ runId: record.askedRunId, cause: "question-answer", at, receivedAt: at, answerSource: job.console?.by === "panel" ? "panel" : job.console ? "console" : "forge", parkedAt: Math.min(record.askedAt, at), scopeId: touchScopeOf(job, deps.hostName ?? null), nonce: id });
			// Issue #1240: the project's council, if the question was put to one, learns what the person chose. Never throws.
			await deps.councilRuntime?.decided({ kind: "question", id: record.id, at: deps.replyReceivedAt ?? null });
			// A console answer leaves its trail on the forge, as a resume-mode one does (once per job, `claimConsoleTrail`).
			const by = job.console !== undefined ? consoleAnswerBy(job.console) : null;
			// Issue #1470: a To do's says who reported it and what came of it, never the reference or the note, and stands alone:
			// nobody replied on the item, so there is no reply to acknowledge.
			const todo = isTodo(record);
			const trail = todo ? todoTrailComment(by, record.answer?.report?.outcome, consoleForOf(job.console)?.for) : by === null ? null : answerTrailComment(by, job.trigger?.comment?.body, null, consoleForOf(job.console)?.for);
			if (trail !== null && deps.redis && (await claimConsoleTrail(deps.redis, job, deps.log ?? (() => {})))) await deps.comment?.(job, trail);
			// Issue #1567: which run goes on with it, where the one that asked waits paused, or took it in the moment since.
			const waits = !todo && ["live", "woken"].includes(await deps.questionPauses?.store.standing(record.id, record.generation));
			if (!todo) await deps.comment?.(job, waits ? QUESTION_ANSWERED_PAUSED_COMMENT : QUESTION_COMMENTS["question-answered"]);
			return { outcome: "completed", reason: "question-answered", ...fact(record, "answer"), budgetReserved: false, exitCode: null, turns: null, tokens: null };
		}
		if (asked.continuation) {
			// The answer, as the comment this run answers, and the question, for event.json and the prompt's data region
			// (each fenced as data by the four prompt builders, CONST-ISSUE-TEXT-IS-DATA). Then every normal gate.
			// A folder's task (issue #1474) has no trigger and gets none here: with one it would be read as an automation's run, in its event file and
			// by its project's secret bundle. Its prompt has the answer from `questionTaken`.
			job = { ...job, ...(job.kind === "local" ? {} : { trigger: { ...job.trigger, comment: { body: asked.continuation.commentBody } } }), questionInput: asked.continuation.question };
			deps = { ...deps, questionFact: fact(asked.continuation.record, "continue").question, questionTaken: { record: asked.continuation.record, jobId: asked.continuation.jobId, words: asked.continuation.commentBody, photo: asked.continuation.photo ?? null } };
			// Issue #1581: the answer about main that needs no run is done here: merges go on, or a pull request takes one out.
			const { main, mainSince } = asked.continuation.record.asker ?? {};
			let mainDone = false;
			if (main !== undefined) {
				try {
					mainDone = (await deps.mainChecks?.answered({ id: main, choice: asked.continuation.record.answer?.choice ?? null, since: mainSince, jobId: deps.queueJobId ?? null })) === true;
				} catch (cause) {
					// Valkey or the forge did not answer. Every step of it may be done twice, so the queue tries it again (issue #1641): thrown as it was, it
					// ended the answer for good.
					throw new InfraRetry("the answer about main could not be carried out", { cause, reason: "container-never-started", budgetReserved: false });
				}
			}
			if (mainDone) return { outcome: "completed", reason: "main-answered", ...fact(asked.continuation.record, "continue"), budgetReserved: false, exitCode: null, turns: null, tokens: null };
			const council = settledBy(asked.continuation.record);
			if (council !== null) {
				job.byCouncil = true;
				deps.settledBy = council;
				await deps.councilRuntime?.started?.({ council, runId: id });
			}
		}
		if (asked.todo === true) deps = { ...deps, todoOpen: true };
	}
	// Issue #1567: a reply taken before its pickup's gates (index.mjs `answerPaused`) that answers nothing after all, since another came first: it
	// goes back to those gates, and nothing of it runs here.
	if (deps.answerOnly === true) return null;
	// Issue #1501: an answer ends in the step above, whatever the runtime answered, and nothing of it ever runs. The worker takes
	// one before every gate of its pickup on that promise (index.mjs `answerOnly`), so one that came this far would otherwise meet
	// the mint and the reserve with none of those gates behind it.
	if (answersOnly(job)) {
		// A report was given on the console, not on its item, so as for the step's own refusals of one its item hears nothing.
		if (job.todoReport === undefined) await deps.comment?.(job, QUESTION_COMMENTS["question-state-unavailable"]);
		return { outcome: "policy", reason: "question-state-unavailable", budgetReserved: false, exitCode: null, turns: null, tokens: null };
	}
	let approval = null;
	if (job.gates !== undefined || job.approvalRequestId !== undefined || job.resume === true && deps.approvalRuntime) {
		const id = deps.queueJobId ?? forgeDeliveryJobId(job.kind, job.trigger?.deliveryId, job.replica);
		if (!deps.approvalRuntime) return { outcome: "policy", reason: "approval-store-unavailable", budgetReserved: false, exitCode: null, turns: null, tokens: null };
		approval = await deps.approvalRuntime.before({ ...job, id });
		if (approval.error) throw new InfraRetry("approval state could not be read", { reason: "container-never-started", budgetReserved: false });
		// Issue #761: the live triggers file was written by a newer pi-dispatch, so this build cannot judge the approval
		// declaration. Before the mint and every reserve, and before any request is decided or claimed: the job waits for
		// a worker that reads the file (`newer-release`), never refused, so neither the delivery nor the decision is lost.
		if (approval.newer === true) throw new NewerReleaseHold("the triggers file");
		if (!approval.ok) {
			// Issue #1571: a run that an approval on its item holds back says which one, where it stands and what became of the words, once.
			const says = ["approval-pending", "approval-request-unbound"].includes(approval.refused) ? await heldBackText(job, deps) : null;
			await deps.comment?.(job, says ?? `Refused: ${approval.refused}. Check the pending approval and current trigger declaration. Not run.`);
			return { outcome: "policy", reason: approval.refused, ...(says !== null ? { itemTold: true } : {}), ...(approval.audit ? { approval: approval.audit } : {}), budgetReserved: false, exitCode: null, turns: null, tokens: null };
		}
		if (approval.decision) {
			job.approvalDecision = approval.decision;
			// Issue #1240: the project's council, if the approval was put to one, learns what the person chose. Never throws.
			await deps.councilRuntime?.decided({ kind: "approval", id: approval.decision.requestId, at: deps.replyReceivedAt ?? null });
			if (approval.request?.decision?.actor?.kind === "council") {
				job.byCouncil = true;
				await deps.councilRuntime?.started?.({ council: approval.request.decision.actor.id, runId: id });
			}
			// Issue #1571: the change a person approved stands on the branch, or the patch came back and no person did anything.
			if (approval.request && approvalCarried(approval.request)) job.byChange = approval.request.decision.actor.kind === SENT_BACK_BY.kind ? "sent-back" : "approved";
			// A phrase-prefixed /approve is a decision, not a new flow override. Continue the requesting flow.
			if (typeof approval.request?.resumeJob?.flow === "string") job.flow = approval.request.resumeJob.flow;
			if (deps.approvalSessionCheck) {
				const session = deps.approvalSessionCheck(approval.request);
				if (!session.ok) {
					await deps.approvalRuntime.finish({ requestId: approval.request.requestId, jobId: id });
					return { outcome: "policy", reason: "approval-session-unavailable", approval: approval.audit, budgetReserved: false, exitCode: null, turns: null, tokens: null };
				}
			}
		}
		if (approval.budgetCapUsd !== undefined) job.maxCostMicros = effectiveCostCapMicros(approval.budgetCapUsd, deps.deploymentMaxCostUsd ?? null);
		deps = { ...deps, approvalRequest: approval.request ?? null, approvalJobId: id };
	}

	const durable = durableOf(job);
	// Issue #704: what this attempt did with the project's secret bundle, for the record (`bundle` or `bundleSkipped`).
	const bundleFacts = { bundle: null, bundleSkipped: null };
	const archiveFacts = { value: null };
	// Issue #918: the private endpoints this attempt's container was granted, for the record (`privateEndpoints`).
	const privateFacts = { value: null };
	// Issue #1008: the providers whose calls this attempt's container ran as notional, for the record (`notionalProviders`).
	const notionalFacts = { value: null };
	// Issue #998: where this attempt's container got its main model's credential, for the record (`mainCredential`).
	const credentialFacts = { value: null, handed: null };
	// Issue #1355: the steps the attempt's skill declares and what it reported of them, for the record (`skillSteps`).
	const stepFacts = { value: null };
	// Issue #1311: the forge tokens this attempt was handed, which end with it, and how they ended, for the record (`forgeTokenEnd`).
	const forgeTokens = makeForgeTokens({ revoke: typeof deps?.revokeForgeToken === "function" ? (token) => deps.revokeForgeToken(job, token) : null, log: deps?.log });
	// Issue #1606: what this attempt took of the credit that comes with its login's plan, for the record (`planCredit`).
	const creditFacts = { spend: null };
	let result;
	try {
		result = (await uncappedByCouncil(job, deps)) ?? (await runAttempt(job, deps, durable, bundleFacts, archiveFacts, privateFacts, notionalFacts, credentialFacts, stepFacts, forgeTokens, creditFacts).finally(() => forgeTokens.end()));
		if (approval?.audit && !result?.approval) result = { ...result, approval: approval.audit };
		// Issue #917: a continuation names the question it continued, unless it asked one of its own, which is the newer fact.
		if (deps.questionFact && result && typeof result === "object" && !result.question) result = { ...result, question: deps.questionFact };
		if (approval?.request && result?.outcome === "policy") {
			const closed = await deps.approvalRuntime.finish({ requestId: approval.request.requestId, jobId: deps.approvalJobId });
			if (!closed.ok) result = { ...result, reason: "approval-finish-unavailable" };
		}
		// Issue #1592: this failure is returned, so the failed listener, which closes a failed job's claim, never sees it. Its own
		// reason stands whatever the close answers.
		if (approval?.request && ENDED_AFTER_TOOLS.includes(result?.reason)) {
			const closed = await Promise.resolve(deps.approvalRuntime.finish({ requestId: approval.request.requestId, jobId: deps.approvalJobId })).catch(() => null);
			if (!closed?.ok) deps.log?.("approval_terminal_finish_failed", { jobId: deps.approvalJobId, reason: "approval-finish-unavailable" });
		}
	} catch (e) {
		try { if (archiveFacts.value && e && typeof e === "object") e.forkSource = archiveFacts.value; } catch {}
		if (approval?.audit && e && typeof e === "object") e.approval = approval.audit;
		if (deps.questionFact && e && typeof e === "object" && e.question === undefined) e.question = deps.questionFact;
		tagDurable(e, durable);
		tagBundle(e, bundleFacts);
		tagPrivateEndpoints(e, privateFacts);
		tagNotional(e, notionalFacts);
		tagMainCredential(e, credentialFacts);
		tagSkillSteps(e, stepFacts);
		tagForgeTokenEnd(e, forgeTokens);
		tagPlanCredit(e, creditFacts);
		// A RECOVERY job has one attempt (recovery-queue.mjs), so a never-started retry would fail it for good over a
		// blip (a pointer read, a ledger write, a restore that met a lock). Every such throw becomes a wait hold instead:
		// `makeProcessor` delays it without spending the attempt, and the run's recovery deadline (`recoverBy`, the
		// host-lost sweep) bounds how long it can wait. Nothing was started, so nothing is lost by asking again.
		if (durable.isRecovery && e instanceof InfraRetry && e.reason === "container-never-started" && !(e instanceof RecoveryWaitHold)) {
			const hold = new RecoveryWaitHold(e.message, { cause: e, reason: e.reason, provider: e.provider, model: e.model, budgetReserved: e.budgetReserved, dollars: e.dollars, resources: e.resources, exitCode: e.exitCode, turns: e.turns, tokens: e.tokens, session: e.session, usage: e.usage, waitMs: RECOVERY_RETRY_WAIT_MS, recoveryRetry: true });
			tagDurable(hold, durable);
			tagBundle(hold, bundleFacts);
			tagPrivateEndpoints(hold, privateFacts);
			tagNotional(hold, notionalFacts);
			tagMainCredential(hold, credentialFacts);
			tagSkillSteps(hold, stepFacts);
			tagForgeTokenEnd(hold, forgeTokens);
			tagPlanCredit(hold, creditFacts);
			deps?.log?.("recovery_retry_held", { delayMs: RECOVERY_RETRY_WAIT_MS });
			throw hold;
		}
		throw e;
	}
	// The run's FINAL outcome cleans up after it. Not a queued recovery (its checkpoint is what the recovery restores),
	// and not `recovery-superseded`: that one is decided on a pointer read that came back empty, and an empty read must
	// never be the reason another run's store is deleted; the run that settled cleaned up after itself.
	if (durable.armed && result?.reason !== RECOVERY_ENQUEUED && result?.reason !== RECOVERY_SUPERSEDED) await endDurableRun(durable, deps);
	return withForgeTokenEnd(withPlanCredit(withSkillSteps(withMainCredential(withNotional(withPrivateEndpoints(withBundle(withDurable(archiveFacts.value ? { ...result, forkSource: archiveFacts.value } : result, durable), bundleFacts), privateFacts), notionalFacts), credentialFacts), stepFacts), creditFacts), forgeTokens);
}

/**
 * Issue #1241 (CONST-TRIGGER-AUTHOR-GATE's council clause): no run goes on by a council's word without a dollar cap, its own or this worker's. The worker that settled
 * asked the same, and `PI_MAX_COST_USD` is each host's own, so the one that takes the run asks again: once, for every way such a run arrives, before the mint and
 * any reserve. The question goes back to its person; a run whose container started once has none left to give back. A store that did not answer is retried. Null for every run that may go on.
 */
async function uncappedByCouncil(job, deps) {
	if (job.byCouncil !== true || Number.isSafeInteger(job.maxCostMicros)) return null;
	let open = false;
	try {
		if (deps.settledBy) open = (await deps.councilRuntime?.uncapped?.({ council: deps.settledBy, runId: deps.questionTaken.jobId })) === true;
	} catch {
		throw new InfraRetry("council state could not be written", { reason: "container-never-started", budgetReserved: false });
	}
	await deps.comment?.(job, COUNCIL_UNCAPPED_COMMENTS[open ? "open" : "over"]);
	return { outcome: "policy", reason: "council-uncapped", budgetReserved: false, exitCode: null, turns: null, tokens: null };
}

/**
 * Where the attempt's container got its main model's credential (issue #998): `{ source, variable? }` as the container
 * builder wrote it (`buildContainerEnvAndSource`), handed back by runContainer on its answer or on a throw after the
 * container was spawned (`ranNoting`). Added to a result, or tagged on a throw, only when there is one, so a job refused
 * before its container records none and every other record is unchanged. One attempt's, since each attempt (a retry, a
 * failover attempt, a random draw) is a runJob of its own with its own facts. The record rebuilds it from a closed list.
 * With it go what the container was handed besides (`credentials`, issue #1311, job-credentials.mjs) and what its host's model relay
 * counted (`modelRelay`, `countingRelay`), on the same terms.
 */
function withMainCredential(result, c) {
	if (result === null || typeof result !== "object" || c.value === null) return result;
	return { ...result, mainCredential: c.value, ...(c.handed ? { credentials: c.handed } : {}), ...(c.relay ? { modelRelay: c.relay } : {}) };
}

function tagMainCredential(e, c) {
	if (e === null || typeof e !== "object" || c.value === null) return;
	try {
		if (e.mainCredential === undefined) e.mainCredential = c.value;
		if (e.credentials === undefined && c.handed) e.credentials = c.handed;
		if (c.relay) e.modelRelay = c.relay;
	} catch {
		// a frozen error keeps its own fields
	}
}

/**
 * The steps the attempt's skill declares (issue #1355, `DES-SKILL-STEPS`), skill-steps.mjs's shape, added to a result or
 * tagged on a throw only when its skill declares any, so every other record is unchanged. Set when the container is about
 * to start, so a job refused before then records none. The record rebuilds it (`recordedSkillSteps`).
 */
function withSkillSteps(result, s) {
	if (result === null || typeof result !== "object" || s.value === null) return result;
	return { ...result, skillSteps: s.value };
}

function tagSkillSteps(e, s) {
	if (e === null || typeof e !== "object" || s.value === null) return;
	try {
		if (e.skillSteps === undefined) e.skillSteps = s.value;
	} catch {
		// a frozen error keeps its own fields
	}
}

/**
 * How the forge tokens the attempt was handed ended (issue #1311), a word of FORGE_TOKEN_ENDS, added to a result or tagged on a
 * throw only for an attempt that was handed one, so every other record is unchanged. One attempt's, as its tokens are.
 */
function withForgeTokenEnd(result, forgeTokens) {
	if (result === null || typeof result !== "object" || forgeTokens.word === null) return result;
	return { ...result, forgeTokenEnd: forgeTokens.word };
}

function tagForgeTokenEnd(e, forgeTokens) {
	if (e === null || typeof e !== "object" || forgeTokens.word === null) return;
	try {
		if (e.forgeTokenEnd === undefined) e.forgeTokenEnd = forgeTokens.word;
	} catch {
		// A frozen error stays as it is.
	}
}

/**
 * What the attempt took of the credit that comes with a plan (issue #1606, plan-credit-start.mjs `record`), added to a result or tagged on
 * a throw only where it took any. Its money is in no `dollars`: the credit is no window's and no bill's.
 */
function withPlanCredit(result, c) {
	const said = c.spend?.record() ?? null;
	return result === null || typeof result !== "object" || said === null ? result : { ...result, planCredit: said };
}

function tagPlanCredit(e, c) {
	const said = c.spend?.record() ?? null;
	if (e === null || typeof e !== "object" || said === null) return;
	try { if (e.planCredit === undefined) e.planCredit = said; } catch {
		// a frozen error keeps its own fields
	}
}

/** `runContainer`, noting what the model relay counted for each container of the attempt (issue #1311): a run that slept has two. */
const countingRelay = (runContainer, credentialFacts) => async (args) => {
	const note = (from) => {
		if (from?.modelRelay) credentialFacts.relay = addRelayCounts(credentialFacts.relay ?? null, from.modelRelay);
	};
	try {
		const ran = await runContainer(args);
		note(ran);
		return ran;
	} catch (error) {
		note(error);
		throw error;
	}
};

/**
 * The container's answer (issue #998), noting where its main credential came from (`mainCredentialSource`) in
 * `credentialFacts`, from the answer or from a throw that carries it (a copying venue's collect after the container ran).
 * Noted here, around the one call, so no catch between it and runJob can drop it.
 */
async function ranNoting(run, credentialFacts) {
	try {
		const ran = await run();
		if (ran?.mainCredentialSource) credentialFacts.value = ran.mainCredentialSource;
		if (ran?.credentials) credentialFacts.handed = ran.credentials;
		return ran;
	} catch (error) {
		if (error !== null && typeof error === "object" && error.mainCredentialSource) credentialFacts.value = error.mainCredentialSource;
		if (error !== null && typeof error === "object" && error.credentials) credentialFacts.handed = error.credentials;
		throw error;
	}
}

/**
 * The providers whose calls the attempt's container ran as notional (issue #1008): its subscription snapshots the worker
 * marked `notional: true`, sorted. Added to a result, or tagged on a throw, only when there were any, so every other
 * record is unchanged. Set when the container is about to start, so a job refused before then records none.
 */
function withNotional(result, n) {
	if (result === null || typeof result !== "object" || n.value === null) return result;
	return { ...result, notionalProviders: n.value };
}

function tagNotional(e, n) {
	if (e === null || typeof e !== "object" || n.value === null) return;
	try {
		if (e.notionalProviders === undefined) e.notionalProviders = n.value;
	} catch {
		// a frozen error keeps its own fields
	}
}

/**
 * The private endpoints the attempt's container was granted (issue #918), `{ ids, basis }`, added to a result or tagged
 * on a throw only when there were any, so every other record is unchanged. Ids only: operator config, never a host or
 * port. Set when the container is about to start, so a job refused before then records no grant.
 */
function withPrivateEndpoints(result, p) {
	if (result === null || typeof result !== "object" || p.value === null) return result;
	return { ...result, privateEndpoints: p.value };
}

function tagPrivateEndpoints(e, p) {
	if (e === null || typeof e !== "object" || p.value === null) return;
	try {
		if (e.privateEndpoints === undefined) e.privateEndpoints = p.value;
	} catch {
		// a frozen error keeps its own fields
	}
}

/**
 * The secret-bundle facts the record carries (issue #704), added to a result only when there are any, so every other
 * result is unchanged. NAMES only: `bundle` is `{ id, variables, shadowed }`, never a value.
 */
function withBundle(result, b) {
	if (result === null || typeof result !== "object") return result;
	if (b.bundle === null && b.bundleSkipped === null && !b.secretFiles?.length) return result;
	return { ...result, ...(b.bundle !== null ? { bundle: b.bundle } : {}), ...(b.bundleSkipped !== null ? { bundleSkipped: b.bundleSkipped } : {}), ...(b.secretFiles?.length ? { secretFiles: b.secretFiles } : {}) };
}

/** The same on a throw, so a retried or failed attempt's record says what it held (buildRecord reads the error). */
function tagBundle(e, b) {
	if (e === null || typeof e !== "object") return;
	try {
		if (b.bundle !== null && e.bundle === undefined) e.bundle = b.bundle;
		if (b.bundleSkipped !== null && e.bundleSkipped === undefined) e.bundleSkipped = b.bundleSkipped;
		if (b.secretFiles?.length && e.secretFiles === undefined) e.secretFiles = b.secretFiles;
	} catch {
		// a frozen error keeps its own fields
	}
}

async function runAttempt(job, deps, durable, bundleFacts = { bundle: null, bundleSkipped: null }, archiveFacts = { value: null }, privateFacts = { value: null }, notionalFacts = { value: null }, credentialFacts = { value: null }, stepFacts = { value: null }, forgeTokens = makeForgeTokens(), creditFacts = { spend: null }) {
	const {
		redis,
		caps, // { day, week, month }; week/month null when that window is disabled (REQ-SPEND-CAPS-MULTI-WINDOW)
		softHoldPct, // int 1-99 or null; the soft-hold band applied to every active window
		tokenCap = null, // int or null; the daily TOKEN cap (issue #25). Check-AFTER, so it gates the NEXT job on prior spend
		// [{ scope, keyPrefix, caps: { day, week, month }, reason }] -- this job's scoped job-count ledgers in reserve order
		// (issues #242 and #499 part B, INT-SCOPED-LIMITS-FILE-CONTRACT): its repo or folder row's, then its project row's,
		// from ONE builder (`scopedLedgers`) over the same watched-limits snapshot and pickup project the gate read. The
		// global ledger is appended here, last. Empty when no row carries a job-count window; the default keeps an
		// unwired processor byte-identical. The folder MUTEX and the `concurrent` slots do not live here -- they are the
		// pickup gate's, pre-everything; this is only the money half.
		scopedLedgers = [],
		recordSpend = recordTokenSpend, // injected so the post-container INCRBY is testable/stubbable
		// (job) => { ok } | { missing: <ref> } | { unavailable: <ref> }. The pre-spend check that the image
		// this job names is on this host (image-preflight.mjs). Default admits everything, so a wiring that
		// omits it behaves exactly as before -- the container's own failure stays the backstop.
		imagePreflight = async () => ({ ok: true }),
		checkSecretFilesPlacement = () => null,
		// `(job, prepared, { image, capabilities }) => facts | null` (issue #1355, skill-steps-read.mjs `makeSkillSteps`): the
		// steps the job's skill declares, read off the prepared job once its container is about to start. It decides nothing.
		// Null by default, so an unwired processor runs every job exactly as before.
		skillStepsOf = null,
		subscriptionAuthRequired = async () => false,
		// (job) => the providers of its routes this host binds to a subscription (issue #1397), asked only when the one above
		// says one is bound. [] by default, so an unwired processor asks no route's own capability.
		subscriptionProviders = async () => [],
		// (job) => { ok } | { refused, at, jobId } | { newer } (issue #761). The one-shot pre-spend check (issue #231,
		// DES-ONE-SHOT-DISARM-IN-THE-FILE). Default admits everything -- an unwired processor behaves
		// exactly as before, and the gate below only calls it for a job whose matched rule was a
		// one-shot, so the default is never a probe running on every delivery.
		checkOnceSpent = async () => ({ ok: true }),
		// Issue #1359. (job) => { ok, off? } | { refused }: a job that started after its automation was switched off here, which a
		// receiver of an earlier release or a machine whose file differs queues, and `off` of a reply given after that. Admits
		// everything unless wired, as the check above.
		checkSwitchedOff = async () => ({ ok: true }),
		// Issue #1626. (job) => { ok } | { refused, source, target } | { newer }: a schedule's own run whose health target is met now.
		// Admits everything unless wired, as the check above.
		checkOnlyWhenOff = async () => ({ ok: true }),
		// Issue #230. Admit-everything by default, like checkOnceSpent above and for its reason: an
		// unwired seam must not refuse, and the wiring is what turns the check on.
		checkAutomationGone = async () => ({ ok: true }),
		checkWaitSkew = async () => ({ ok: true }),
		// An unwired worker must never authorize an opted-in job from queue data alone.
		checkMergePolicy = async () => ({ refused: "merge-policy-unavailable" }),
		// Issue #918, the same rule: an unwired worker grants no private endpoint from queue data alone
		// (triggers-file.mjs `makeCheckPrivateEndpoints` is the wiring). A job that carries none passes.
		checkPrivateEndpoints = async (job) => (job?.privateEndpoints === undefined ? { ok: true, ids: [] } : { refused: "private-endpoint-withdrawn" }),
		// Issue #918: the private endpoints this host declares, as the pickup read them (index.mjs), `[]` when it declares
		// none or the wiring has no seam: then a job that names one is this host's to refuse or hand on, never to run.
		privateEndpointsDeclared = [],
		// Issue #918: whether the pickup took every slot the job's endpoints declare (`false` when its own read of the
		// triggers file did not confirm the grant). Undefined in an unwired call, which takes no slots and checks none.
		privateEndpointsHeld,
		// () => { ok } | { message } | { unavailable } (issue #503: a transient overlay read, retried). Issue #310. Resolves this deployment's provider credential the way
		// buildContainerEnv will, and answers whether it exists AT ALL, so an unconfigured provider refuses
		// here rather than inside runContainer with the budget already reserved. Admit-everything by default,
		// like the two above and for their reason. A PROBE, deliberately: it discards whatever it resolves and
		// the real read happens where it always did, because threading a live credential through the processor
		// would put it in scope for every log line and record between here and the container.
		checkProviderCredential = () => ({ ok: true }),
		prepareSubscriptionAuth = null,
		// Issue #1606: this host's included credits (plan-credit-runtime.mjs), for a job whose `prepareSubscriptionAuth` says one pays.
		planCredits = null,
		validateSubscriptionAuth = null,
		// Issue #1605: of those logins, the one a person must sign in to again by now, or null.
		subscriptionSignedOut = async () => null,
		// (refs) => { ok } | { unknown: { provider, id }, why } | { unavailable: code } (issue #502). Is each of this
		// job's models, its main one and every listed one, a model pi knows (model-catalog.mjs `checkModelsKnown`,
		// the builtin catalog plus the overlay models.json)? Admit-everything by default, like the credential probe
		// above and for its reason: an unwired seam must not refuse, and the wiring is what turns the check on.
		checkModelsKnown = () => ({ ok: true }),
		// Issue #503: the pickup's endpoint snapshot `{ endpoints, models, set }` (index.mjs), read once per pickup. Null on
		// a wiring with no endpoint seam, which leaves the credential gate and the container env exactly as before.
		modelEndpoints = null,
		// REQ-EGRESS-ALLOWLIST. Default admits everything, so a wiring that omits it behaves exactly as a
		// deployment with no egress policy does -- which is also what the real factory returns when unarmed.
		egressPreflight = async () => ({ ok: true }),
		// Issue #278: a live read of something the backend's declaration holds only while observed (today, which
		// docker endpoint the CLI resolves), judged against the deployment's floor. `{ ok }`, `{ refused, message }`
		// or `{ unavailable }`. Defaults to ok, so a bare wiring gates nothing, like the two preflights above it.
		observationPreflight = async () => ({ ok: true }),
		// Issue #341: which uid this job's container runs as. `(job, { capabilities, observed }) =>` `{ user, home }`
		// (`user` null = the image's own USER), `{ refused, cause }` or `{ unavailable, reason }`. The default runs
		// every job as the image's user, exactly as before, so a wiring that omits it changes nothing. A non-refused answer
		// may also carry `relabel: true` (issue #355), which reaches `runContainer` beside the user it was decided with, and
		// `hostCpus` (issue #596), the runtime's CPU count from the same facts read, which sets the `--cpus` ceiling.
		jobUserPreflight = async () => ({ user: null, home: null }),
		// (session, { piVersion, context }) => { promoted, reason, bytes }. Promotes this job's transcript back into
		// the store, on a COMPLETED exit only. Never throws. The default is a no-op so a wiring that omits
		// it behaves exactly as before -- no store, no promotion, no session in the record.
		promoteSession = () => null,
		// (job) => boolean (issue #625): whether the job's session key holds a `parked` mark. Free and never throws. The
		// default answers no, so a wiring without a store refuses every phrase-free reply rather than running one.
		isParked = () => false,
		// (job, on) => Promise<void> (issue #625): add or remove the forge's parked marker. Never throws; the marker is a
		// hint for the receiver, and the sidecar decides. The default does nothing.
		parkedLabel = async () => {},
		// (job, on, { queueJobId, ran }) => Promise<boolean> (issue #1508): add or remove the issue's working marker; an add
		// answers true when the forge took it. Never throws; the marker decides nothing. The default does nothing. Put on here,
		// as the container starts; taken off by `runJob`.
		workingLabel = async () => {},
		// () => Promise<unknown> (DES-AWAIT-INPUT-ENDS-THE-JOB): close this job's semantic dedup window once it has parked,
		// so the answer is not swallowed against it. Takes no job: the key belongs to the REAL BullMQ job, which only the
		// wiring holds (index.mjs binds queue.mjs's `releaseSemanticWindow` to it). Never throws. The default does nothing.
		releaseParkedWindow = async () => {},
		// () => Promise<{ resumed } | null> (issue #638, DES-AWAIT-INPUT-ENDS-THE-JOB): take the replies held for this run
		// while it was parking, after the window is released: the first recent one is enqueued as the resumed job, the
		// rest answered once (held-settle.mjs `takeHeld`). Bound by the wiring to the REAL job, like the release. Never
		// throws. The default takes nothing, so a wiring without it parks exactly as before.
		takeHeldReplies = async () => null,
		// The session store's root, or null when the feature is unavailable (REQ-RESUMABLE-SESSION). Read
		// ONLY to answer the fail-closed gate below -- nothing here opens it, and it never reaches the
		// container env (docker-run.mjs mounts a per-job COPY, never the store).
		//
		// The default is the env read config.mjs itself performs (`env.PI_SESSIONS_DIR || null`) rather than
		// a bare `null`, and the difference is not cosmetic. A `null` default would make the gate refuse
		// EVERY armed job under any wiring that does not pass this key -- a false refusal that looks exactly
		// like the true one -- whereas the env is the single source both readers derive from, so the two
		// cannot disagree about whether a store exists. A wiring may still pass `sessionsDir` explicitly to
		// make the seam visible; it resolves to the same value.
		sessionsDir = process.env.PI_SESSIONS_DIR || null,
		// REQ-PER-TRIGGER-SKILLS. Injected so the pre-spend gate is testable without a real directory, and
		// lstat rather than stat so a symlinked skillsDir is judged on its own inode -- the habit copy-tree.mjs,
		// outbox.mjs and sandbox-store.mjs all keep. A throw is a refusal: an unreadable path is still absent
		// as far as this job is concerned.
		isReadableDir = (p) => {
			try {
				return lstatSync(p).isDirectory();
			} catch {
				return false;
			}
		},
		// (job) => { ok: true, secrets } | { profileUnknown } | { unresolved, ... }. The wiring binds the
		// abort signal into it (index.mjs), the way it binds name+signal into runContainer.
		// REQ-TRIGGER-SECRETS. Resolves this trigger's `run.secrets` references through the operator's own
		// resolver, HOST-SIDE, before anything spends. Injected so the gate is testable without a real script.
		//
		// The default FAILS CLOSED, deliberately unlike imagePreflight's and egressPreflight's
		// admit-everything defaults, and for the reason the sessionsDir default states above: an admitting
		// default would let a job that armed run.secrets start with those variables UNSET under any wiring
		// that omits this key. That is a false success which looks exactly like the feature working, and it
		// is the inversion this whole gate exists to prevent. It can be UNCONDITIONALLY refusing because the
		// gate below only calls it when the job is armed -- putting the arming test in the default instead
		// would leave an INJECTED resolver running on every job, which is how a probe nobody wanted starts
		// spawning a subprocess per delivery to learn nothing.
		resolveSecrets = async (job) => ({ profileUnknown: job.secretsProfile ?? DEFAULT_SECRETS_PROFILE }),
		// Issue #704, project secret bundles. `findSecretBundle(job, { project })` is the worker's own read of the triggers
		// file's `secretBundles` (triggers-file.mjs `makeFindSecretBundle`); the default finds none, so a bare processor
		// and every deployment without the key run exactly as before. `secretBundles` is the bundle seam
		// (secret-bundles.mjs `makeBundleResolver`, its overlay and signal bound by the wiring): `lookup(profile)` with
		// no spawn, `resolve(job, binding)` with one. Its default FAILS CLOSED, `resolveSecrets`' posture and reason:
		// a wiring that finds a bundle and cannot resolve one must refuse, never start the job without the environment.
		findSecretBundle = () => ({ none: true }),
		secretBundles = { lookup: (profile) => ({ profileUnknown: profile }), resolve: async (_job, binding) => ({ profileUnknown: binding?.profile ?? null }) },
		// `(job, token) => { headRef, headRepo }` for a pull-request target, the forge host's own (prepare-github.mjs reads
		// the same seam for run.resume): whether the head lives in the base repository, answered by the FORGE, never the
		// payload. Asked only for a job whose project has a bundle without `forkReviews`. Null on a bare wiring, which
		// can confirm no head and so grants no bundle to a pull request (`bundleSkipped: "fork"`, the direction that
		// grants nothing).
		resolvePullRequestHead = null,
		// Issue #704 review: whether a profile this host lacks DEFERS the job rather than refusing it: true only for a job
		// on a multi-host worker's shared queue (index.mjs, the never-fits gate's predicate), where another host may serve
		// it. False by default, so a single host refuses, as it always did.
		bundleProfileDeferrable = false,
		// Issue #918, the same predicate: a private endpoint this host does not declare hands a job on a multi-host
		// worker's shared queue back for a host that does (`PrivateEndpointHold`); elsewhere it is refused.
		privateEndpointsDeferrable = false,
		// Issue #704 part 3: the job's venue's judgement of its project secret bundle (the registry's `bundleGate`,
		// backend-openshell.mjs's for both OpenShell venues), `(job, { endpoints, vars, shadowed })` => `{ ok, placeholders?,
		// plain? }`, `{ venueRefused: { reason, comment } }` or `{ unavailable }`. The default admits, which is every venue
		// that holds its env as values: there a bundle's variables simply join the env.
		bundleGate = async () => ({ ok: true }),
		// (job) => { ok, document } | { refused, name, why } | { unavailable: code } (REQ-MCP-OPERATOR-SERVERS,
		// mcp-preflight.mjs). The default passes a job that names no server and refuses one that does, so a wiring that
		// forgot the check can never run a job without the servers its trigger names.
		checkMcp = (job) => (job?.mcp !== undefined ? { refused: "mcp-config-invalid", name: null, why: "this worker reads no MCP servers" } : { ok: true, document: null }),
		// Issue #1876: asks the job's proxy whether it can give any site, before a check that would refuse the job for a closed one. And whether the
		// job's project reaches every public site now, so that what its run asks names no site for a person to open. The defaults know of no such project.
		proveAnySite = async () => {},
		anySite = () => false,
		// Issue #1264: whether the job names a server its host is signed in to (mcp-preflight.mjs `jobTakesMcpToken`), whether a sign-in's host is this one, the tokens of those
		// servers (mcp-grants.mjs `mcpGrantsFor`, bound to this host's store), and one as the host holds it while the job runs. The
		// default holds no sign-in, so a job that needs one is retried and never started without it.
		takesMcpToken = () => false,
		keepsMcpSignIn = () => false,
		// Issue #1311: `(job, { secrets, subscriptionAuth, modelEndpoints, mainCredential, secondaryCredential })`, whether this job's model keys go to
		// the host's relay (model-relay-job.mjs `makeModelRelayGate`): `{ relay: true, mode }`, `{ relay: false, why }` or `{ wait }`.
		modelRelay: askModelRelay = async () => ({ relay: false, why: "off" }),
		mcpGrants = async () => ({ unavailable: "mcp-auth-store-unavailable", name: null, unconfirmed: false }),
		currentMcpGrant = async () => null,
		watchMcpGrant = null,
		// #227. Which backends this deployment BLESSED (PI_BACKENDS). Defaults to the one name every
		// deployment already runs rather than to admit-everything: a wiring that says nothing blesses
		// `local` only, so a job naming anything else is refused instead of running somewhere the operator
		// never approved. That is the same fail-closed direction `resolveSecrets` above defaults in, and it
		// is safe to default at all only because the gate below fires ONLY when a job names a backend --
		// an unflagged job never consults this list.
		blessedBackends = [DEFAULT_BACKEND],
		// Issue #1321: the machine labels a job requires (`makeFindRequires`), and the ones this machine holds. The defaults
		// read the job alone and hold none, so a wiring that forgot them refuses a job that asks for a label.
		findRequires = (job) => ({ requires: job?.requires ?? [] }),
		machineLabels = async () => ({ labels: [], archUnknown: false }),
		// Issue #1320: the agents this worker has (agents.mjs), and whether this machine has pi packages staged for its jobs.
		agents = AGENTS,
		packagesStaged = () => false,
		// #227. The exit codes THIS JOB'S venue uses for "the runner never ran" -- a function of the job,
		// not of the wiring, because which venue ran it is a per-job fact and the registry resolves it per
		// job for every other backend function too. Docker's triple is the default because it is the only
		// runtime this repo ships, so a wiring that omits this keeps today's behaviour exactly; an adapter
		// that normalises to `container-never-started` itself returns an empty list.
		neverStartedExits = () => DOCKER_NEVER_STARTED_EXITS,
		// Issue #1104: whether this wiring removes the container of a job whose CLI client had to be killed before any later
		// attempt of that job can start, and no other host can start one meanwhile (index.mjs passes true when it holds a
		// host budget, whose sweep does that removal, and the job is on a queue only this host drains). Only then may such a
		// stop be never-started (`isNeverStartedExit`); false, the default, keeps every such stop the policy result it always
		// was, since without that removal a container started late could run beside the next attempt.
		killedClientSafeguard = false,
		// (job) => scoped short-lived token. Takes the JOB, not the repo: which forge mints -- and therefore
		// which credential the container gets -- is a property of `job.kind`, and only the wiring knows the
		// map. Called for forge-backed jobs and for local jobs opted in via `github: true`; unflagged local
		// jobs never mint (token stays null).
		mintToken,
		isDefaultBranchProtected, // (job, token) => boolean; same reason -- the forge is the job's, not the process's
		prepareWorkspace, // (job, token) => { workspaceDir, jobDir }  (clone+materialise+prompt)
		// runContainer({ job, token, prepared, secrets, name, signal, user, home, modelEndpoints?, size?, hostCpus?, unenforced? }) => { code, aborted, abortReason, turns, tokens, session, usage, context, exitReason }.
		// `size` (issue #596) is `jobSize` below; `hostCpus` the runtime's CPU count off the job-user gate's own facts read.
		// `unenforced` (issue #596) is the size flags that same read says the runtime drops, passed only when there are some.
		// `exitReason` (issue #437) is parseExitReason's closed-set label, read only inside the exit-2 branch, and in the
		// exit-0 branch for `awaiting-input` alone (issue #625).
		// `resources` and `exitOomKilled` (issue #596) are the exit line's cgroup block and the supervisor's OOM report.
		// `user`/`home` are the job-user gate's answer (issue #341), null for the image's own USER.
		// `mainCredential` (issue #967) is the name of the run secret admitted as the main provider's credential, passed only
		// when there is one: an argument of its own, never a job field, so queue data cannot choose it. `secondaryCredential`
		// (issue #997) is the same for the role model's provider, a watch rule's `decide` model on another provider, or (issue
		// #1013) an answer draft's decision model or a grouping job's classifier there.
		// Its answer carries `mainCredentialSource` (issue #998), where the main model's credential came from, as the
		// container builder wrote it; `ranNoting` keeps it for the record.
		// `secrets` is the resolved map from the gate above: values, already fetched, host-side. It MUST honour
		// `signal`: stop the container on abort, and reject/exit promptly if `signal.aborted` is already
		// true at entry (the timeout can fire during a slow prepare). The wiring injects name + signal, and
		// on an aborted result it also maps `signal.reason` onto `abortReason` (issue #287) so the
		// classification below can tell an operator's cancel from the kill timer's; a bare wiring that
		// never sets it classifies every abort as worker-abort, exactly as before.
		runContainer,
		cleanup, // (dirs) => void
		comment: rawComment, // (job, text) => void   (issue status; no-op for local jobs)
		log = () => {},
		// The outbox chain collector (INT-OUTBOX-CONTRACT). No-op default so a job whose wiring omits it --
		// or a github job with no /outbox -- chains nothing. It NEVER throws (outbox.mjs), so its counts are
		// additive telemetry that can never flip the parent's completed outcome (CONST-RETRY-INFRA-ONLY).
		collectChain = async () => ({ enqueued: 0, refused: 0 }),
		// The plan collector (issue #505, outbox-plan.mjs): a completed portfolio job's `/outbox/priorities.json`, handed to
		// applyPlan. Called on the completed branch only, after collectChain, with the pickup's `portfolio` decision. It
		// NEVER throws, so a refused plan is a recorded outcome of a completed job and never a retry. The default collects
		// nothing (null: no plan), so a wiring that omits it records `plan: null`.
		collectPlan = async () => null,
		collectWatch = async () => {},
		// Issue #501: the deployment's dollar windows `{ day, week, month }` in micro-dollars (each null when unset), or
		// null when no window is set. Null is the default and the off switch: nothing is reserved or settled and no
		// `budget:usd:*` key is written, so a deployment with no dollar setting is byte-identical.
		dollarCaps = null,
		// Issues #501 part 5 and #502 part 6 (scoped-limits.json version 2): this job's repo or folder dollar windows,
		// `{ scope, keyPrefix, caps }` from `dollarCapsFor`, or null; and the model dollar windows it reserves in,
		// `[{ ref, keyPrefix, caps }]` from `modelDollarRows` over its effective list (every model row when it has
		// none). Both default to nothing, so an unwired processor reserves exactly what it did before.
		scopedDollars = null,
		// Issue #499 part B: this job's project row's dollar windows, `{ scope, keyPrefix, caps }` from
		// `projectDollarCapsFor` with the project resolved at pickup, or null. Reserved after the repo or folder row's.
		projectDollars = null,
		modelDollars = [],
		// Issue #504 part B (DES-DELEGATED-ALLOCATION-INSIDE-ENVELOPE): under an envelope, `governedDollars` narrows the
		// ledgers above by the applied split, and these three ride beside them. `otherDollars` is `_other`'s ledger
		// (`{ scope, keyPrefix, caps, capSource }`), for a job in no envelope project; `dollarCapSource` says, per window,
		// whether the deployment cap came from the operator or the envelope total (`scopedDollars` and `projectDollars`
		// carry their own `capSource`). `envelopeMismatch` is the pickup's verdict that this host's envelope is not the
		// applied split's (true), or that it has none while one is applied ("no-envelope"). All default to nothing, so a deployment with no envelope is byte-identical.
		otherDollars = null,
		dollarCapSource = null,
		envelopeMismatch = false,
		// Issue #761: the endpoint tag of the Valkey this worker's dollar counters live in (`valkeyEndpointTag`), which the
		// record's `dollars.reservedIn` carries so doctor sums only the records of the counter it reads. Null (an unwired
		// processor) writes no `reservedIn`, so such a record keeps the shape it had.
		valkeyTag = null,
		// Issue #505: whether the LIVE triggers file still flags this job's cron trigger `run.portfolio: true`, as
		// `(job) => boolean`, and this host's envelope `delegation` block (`{ enabled, writers }`), null with no envelope.
		// The flag on the job data is what the trigger said when the job was queued; the file is what the operator says
		// now, so removing the flag takes effect for a job already queued. The default answers "not flagged": an unwired
		// processor treats every job as an ordinary one, which is what a job with no confirmed flag is.
		checkPortfolioFlag = async () => false,
		envelopeDelegation = null,
		// Issue #1254: the project whose roadmap the LIVE triggers file still has this job's cron trigger keep
		// (`run.roadmap.project`), as `(job) => string | null`, and the collector of a completed roadmap job's plan
		// (roadmap-collect.mjs). Unwired, no job is a roadmap job and nothing is collected.
		checkRoadmapFlag = async () => null,
		collectRoadmap = async () => null,
		// Issue #1328: the collector of the view a completed job proposed (project-view-collect.mjs). Unwired, none is read.
		collectView = async () => null,
		// Issue #1254, edits by jobs: where the roadmap of a project whose jobs may change it stands (roadmap-edit.mjs
		// `roadmapLanesOf`, with the central lists that name the project and let its jobs edit them), as `({ project, own })
		// => lanes | null`, null where its roadmap is off or in advise mode and no such list names it (`makeRoadmapEditOf`;
		// a list whose declaration says `projectEdits: false` grants nothing, issue #1346), and the applier of the moves a completed
		// job asked, a list's among them (`makeEditsWithLists`). Unwired, no job is offered the roadmap tools.
		roadmapEditOf = async () => null,
		applyRoadmapEdit = async () => null,
		// Issue #1254, drive's real starts: whether a job drive queued may still start, read fresh at pickup (its project's
		// switch on, nothing stopped, the roadmap in drive mode), as `(job) => boolean`. Unwired, no drive job starts.
		checkDriveStart = async () => false,
		checkDispatcherStart = async () => false,
		// Issue #1309 part 4: whether the job's issue or pull request closed after the job was asked for, as `(job, { answers }) =>
		// { ok: true } | { closed }` (item-closed.mjs `makeItemClosedCheck`, the queue's own facts bound by index.mjs).
		// Unwired, every job starts, as before it existed: this check only ever saves a run.
		checkItemClosed = async () => ({ ok: true }),
		// Issue #1358: whether a label job is the label pi-dispatch itself put on a task a person made in the console, whose own
		// job was queued already, as `(job) => boolean` (new-task-job.mjs `ownLabelStart`); a throw is a record that could not
		// be read. Unwired, no job is.
		checkOwnLabel = async () => false,
		// Issue #1358: whether a task's own job is the run its item's record says was started for it, as `(job) => boolean`
		// (new-task-taker.mjs `makeTaskStartCheck`); a throw is a record that could not be read or written. Unwired, none starts.
		checkTaskStart = async () => false,
		// Issue #1309 part 3: whether a follow-up the worker queued may still start, everything read again, as `(job) => { ok: true }
		// | { refused }` (follow-up-start.mjs `checkPickup`, the queue's own facts bound by index.mjs); a throw is a read that did
		// not answer. Unwired, no follow-up starts: nobody asked for one by itself.
		checkFollowUp = async () => ({ refused: FOLLOW_UP_STALE_REASON }),
		// Issue #1864: whether an earlier attempt of this job ran, or may have. What that one left is not this attempt's to speak for.
		ranBefore = false,
		// Issue #1309 part 3: `noteFollowUpStart(job)` writes that a follow-up's container is about to start, on its claim.
		noteFollowUpStart = async () => {},
		// Issue #504 part B: the project decided at pickup on the folder as named, and a function giving the project of a
		// folder from the same projects snapshot. A local job whose RESOLVED folder belongs to another project is refused
		// after prepare, before any reserve. Absent on a bare wiring, which checks nothing.
		pickupProject = null,
		folderProject = null,
		// Issue #596: the job's size `{ memMiB, cpuCenti, source }`, resolved at pickup from the same limits snapshot as
		// every other gate (index.mjs). Handed to `prepareWorkspace` (a retained run's manifest records it, so a sandbox
		// reopens the run at its size) and to `runContainer`, never through `job.data`. null on a bare wiring: neither call
		// then carries it, and the container gets the built-in 4g and 2.
		jobSize = null,
		// Issue #596, phase 2: the host's CPU budget at pickup in hundredths (`host-budget.mjs`), or null when it is off or
		// unknown. It becomes every job's `--cpus` (capped at the runtime's count), so no job can use the reserve.
		cpuBudgetCenti = null,
		// Issue #503 part 7: the builtin catalog's model object for (provider, id), or null (model-catalog.mjs
		// `builtinModel`). Read only by the zero-rated check; the default knows no builtin model, so an unwired
		// processor judges overlay models alone and reserves for every other.
		builtinModel = () => null,
		// Issue #645, durable runs. Every one defaults to inert, and none is read unless the job armed `run.recover`, so an
		// unwired processor runs every other job exactly as before. `workspaceCheckpointer` is workspace-checkpoint.mjs's
		// (null when PI_CHECKPOINTS_DIR is unset), `runBudgetLedger` run-budget-ledger.mjs's, `readCheckpointPointer`
		// `({ runId }) => pointer | null` and `enqueueRecovery` `({ job, cause, pointer }) => { enqueued, jobId, n } |
		// { enqueued: false, reason }` (recovery-queue.mjs, bound to the real BullMQ job by the wiring). `stageRecovered`
		// is the session store's (session-store.mjs). `resetTrustPaths` is trust-paths.mjs's. `runningJobs` is the
		// processor's `{ list() }` of the jobs running on this host, and `hostName` this worker's name, as the checkpoint
		// manifest records it.
		workspaceCheckpointer = null,
		forkStore = null,
		checkForkPolicy = async () => ({ refused: "fork-policy-unavailable" }),
		checkThinking = async () => false,
		runBudgetLedger = null,
		readCheckpointPointer = null,
		enqueueRecovery = null,
		stageRecovered = null,
		resetTrustPaths = resetTrustPathsDefault,
		runningJobs = null,
		onDollarHold = () => {},
		onDollarCounted = () => {},
		hostName = null,
		// `({ runId, pointer, attempt }) => { seq } | { skipped }` (start.mjs): a salvage checkpoint from a crashed attempt's
		// job directory still on this host, asked for a recovery job before its manifest is read. Null takes none.
		salvageCheckpoint = null,
		// `(jobId, { keep }) => record | null` (start.mjs `readRunRecord`): the settled-run check a recovery asks first, this
		// host's file and then the fleet's copy, the first that passes `keep` when one is given. Null skips it, and the
		// pointer and store logic below still decide.
		readRecord = null,
		// `({ workspace, baseSha }) => boolean` (trust-paths.mjs): whether the base commit holds anything under
		// `.pi/extensions/`, which makes a run unrecoverable (see its use).
		baseHasExtensions = baseHasExtensionsDefault,
		now = new Date(),
	} = deps;
	// `armed` can still drop to false for a fresh attempt whose base holds `.pi/extensions/` (below), before anything durable.
	let { armed } = durable;
	const { runId, isRecovery } = durable;
	// The checkpoint a recovery job restores, read and judged among the free gates below.
	let manifest = null;
	let forkSource = null;
	let sourcePrimed = false;
	let sourceRunId = deps.queueJobId ?? null;
	if (sourceRunId === null) { try { sourceRunId = forgeDeliveryJobId(job.kind, job.trigger?.deliveryId, job.replica); } catch {} }
	const forkRefusal = async (reason) => {
		await comment(job, `Refused: ${reason}. No fork container was started. Check the source run, current trigger policy and retained workspace points.`);
		return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
	};
	let transcriptPath = null;
	// Whether this attempt's dollar hold has, or may have, a durable record (`reserveHold`, which reserves and records in one
	// step, issue #1149): only then do its settle and release go through the ledger's compare-and-set. A reserve that did not
	// answer may have recorded, so it counts as recorded. An unarmed run's hold has none and is given back directly.
	let holdRecorded = false;
	// The container number a recorded hold is under (issue #1567): a run that waited takes a new one for the hold it goes on with.
	let holdSeq = null;
	// Issue #1149: the reserve of that hold did not answer, so whether it ran is known only from the release's answer.
	let holdUnanswered = false;
	// Issue #645: the job-count slot an armed run carries from an earlier attempt (`claimSlot` answered "carried"). It is
	// still counted, by the attempt that reserved it, so this attempt reserves none and refunds none.
	let slotCarried = false;
	// Whether an armed run's slot belongs to the RUN rather than to this attempt (any successful claim). Such a slot is not
	// refunded by a never-started retry: the retry carries it (`claimSlot` answers "carried"), so refunding it here would
	// let the retry run on a slot nothing counts. Only the run's final outcome gives a slot back (a refusal or
	// config-refused, exactly as before).
	let slotOwnedByRun = false;

	// "Forge-backed" is the negation of local, not an enumeration of forges: a job that is not editing a
	// folder on this host is working against a remote, and every gate below applies for the same reason
	// regardless of WHICH remote. Written this way so a new forge inherits the gates rather than having to
	// be added to them -- the failure mode of an enumeration is a forge that silently skips a money gate.
	const isForgeBacked = job.kind !== "local";
	// A local job opted in via `github: true` (cron trigger opt-in, INT-TRIGGERS-FILE-CONTRACT) mints the
	// same scoped per-job token the github path mints (CONST-TOKEN-SCOPED-PER-JOB). Unflagged local jobs
	// stay tokenless, exactly as before.
	const wantsForgeToken = isForgeBacked || job.github === true;
	let token = null;
	let prepared = null;
	let retrySandboxAttempt = null;
	// Issue #1358: a draft of a task has no item to say anything on; its record and the page of New task say how it ended.
	const comment = job.answerDraft || job.taskDraft || job.fixDraft ? async () => {} : rawComment;
	let watchCompleted = false;
	// Issue #789: a workflow step's wait file digest, off its verified signed exit line, for the workflow runtime's collect.
	let stepWaitDigest = null;
	let answerUsage = null;
	// Whether this attempt ends in a wait that puts the job back at no attempt (issue #1605's sign-in, issue #1606's credit), found past its
	// prepare. What a run found is then still to come, so nothing below may take the absence of an answer for one.
	let comesBack = false;
	let watchUsage = null;
	let billedPastBound = false;
	let watchPolicyRefused = false;
	// The job-count reservations still standing, in reserve order (issue #499 part B): what `reserveLedgers` took and
	// no refund has given back yet. EVERY refund below is `releaseLedgers` over this one list, last first, so no path
	// can give back one ledger and forget another, and none can give one back twice: a released ledger leaves the list.
	const held = [];
	// The global ledger's own entry, so `budgetReserved` can ask the list. ONE rule on every path (a count refusal, a
	// dollar-cap, config-refused, an InfraRetry): `budgetReserved` says whether the GLOBAL slot is still held after any
	// refund, global-only as INT-RUN-HISTORY-FILE-CONTRACT has it. A scoped or project slot a failed refund left behind
	// is in the `budget_release_failed` log line, not in this field.
	let globalLedger = null;
	// A carried slot (issue #645) is held too: by the run, under the attempt that reserved it.
	const globalHeld = () => (globalLedger !== null && held.includes(globalLedger)) || slotCarried;
	// Give back every held job-count slot, NEVER throwing: a refund that did not land must not replace the caller's
	// classification with a Redis message. Logged with `at`; returns whether the list is empty afterwards.
	const refundLedgers = async (at) => {
		try {
			await releaseLedgers(redis, held, { now });
			deps.noteRunSlot?.(false);
			return true;
		} catch (releaseError) {
			log("budget_release_failed", { at, code: releaseError?.code ?? null });
			return false;
		}
	};
	// Set once `runContainer` has RESOLVED, which is the only moment a container is known to have run. The
	// config classifier in the catch refunds every job-count ledger, and its whole justification is that nothing was
	// spent; without a fact to test, that is a claim about where config throws happen to live today rather
	// than a property of the code. A config-tagged throw raised after a paid run would otherwise refund a slot
	// the container really spent AND tell the operator publicly that nothing was.
	//
	// AFTER the await and not before, deliberately: `runContainer` resolves the credential and assembles the
	// env before it spawns anything, so its config throws (an unconfigured provider, an unknown forge kind)
	// happen with no container started at all -- and those are exactly what the classifier exists to refund.
	// A spawn fault that fails between is an InfraRetry carrying `container-never-started`, refunded by the
	// arm below, which has a discriminator of its own.
	let containerRan = false;
	// Issue #789 (#1226's read): whether a container may have run, by the dollar holds' own rule below: once the container
	// was asked for, only a never-started or config-refused throw proves none ran. A decision's or a workflow step's hold
	// is given back only on that proof; any other throw keeps it, the floor.
	let containerAsked = false;
	let provedNotStarted = false;
	// Issue #1470: when this attempt wrote its container's start on the question it answers, or null where it wrote none.
	let questionStartedAt = null;
	// Issue #501. `dollarHold` is the dollar reservation still standing (reserveDollars' hold), null when none was
	// taken or once it has been settled or given back, so no path can settle or refund it twice. `dollars` is what
	// the record says about it (INT-RUN-HISTORY-FILE-CONTRACT), null until the reservation step ran.
	let dollarHold = null;
	// A reporting failure must never change admission, settlement or the result of a paid run.
	const publishDollarHold = (hold) => { try { onDollarHold(hold); } catch {} };
	// Issue #1361: what this run has in the deployment's counters while no record says it (`counted-dollars.mjs` adds it up for a
	// counter that was lost): `parts`, `{ micros, in }` each, `in` the windows it was really taken in, the last one what is held or
	// settled last. `moving` is true from before a step that moves money until its answer is known, and stays true where the
	// answer never says, so a sum is never made beside a reservation nobody can place.
	const countedParts = [];
	const publishCounted = (moving) => { try { onDollarCounted({ moving, parts: countedParts.map((p) => ({ ...p })) }); } catch {} };
	const heldIn = (hold) => deploymentWindowsOf(hold, { applied: 0, target: hold.amountMicros, recorded: hold.amountMicros, valkey: valkeyTag }) ?? {};
	let dollars = null;
	// Issue #1606: what this attempt takes of a plan's credit, in place of the dollar windows; null for every job a credit does not pay for.
	let creditSpend = null;
	// Issue #596: what the container used (`resources` off its exit line), null until a container ran and reported it.
	let resources = null;
	// Issue #644: the run's progress summary (run-progress.mjs `summary`), null until a container ran with the reducer on.
	// Display only: carried to the record like `resources`, and never read by any decision below.
	let progress = null;

	try {
		const secretPlacement = await checkSecretFilesPlacement(job);
		if (secretPlacement?.unavailable) throw new InfraRetry("the file secret placement boundary could not be read", { reason: "container-never-started" });
		if (secretPlacement?.outcome === "policy") {
			await comment(job, REFUSAL_COMMENTS["secret-files-placement-unsafe"]);
			log("refused_secret_files_placement", {});
			return { outcome: "policy", reason: "secret-files-placement-unsafe", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}
		// The one-shot pre-spend check (issue #231): one file read, cheaper than
		// the docker inspect below, free, determinate, credential-less. Only a FOREIGN positive
		// disarmed mark refuses -- the check excuses this queue job's own id, so a retry of the
		// delivery that spent the trigger still runs (attempts:2 stays attempts:2) -- and anything
		// unreadable or changed means "run": fail-open, because the disarm writer owns the loud
		// refusals, and a broken read must never wedge every once job. In the compose topology the
		// receiver reads a dead inode until restart, so this check is the once-enforcement layer
		// there, not optional hardening.
		if (job.trigger?.matched?.once === true) {
			const spent = await checkOnceSpent(job);
			// Issue #761: the one answer that is not fail-open. A triggers file written by a newer pi-dispatch may hold this
			// one-shot's disarm in a shape this build cannot read, and this build's own disarm of it would be refused, so
			// running would fire the one-shot again on every delivery. Deferred (`newer-release`), never refused: a refusal
			// would use up the delivery. Thrown here, first on the ladder, so nothing is minted, cloned or reserved.
			if (spent.newer === true) throw new NewerReleaseHold("the triggers file");
			if (spent.refused) {
				// Commented like every sibling policy refusal: explainability is this refusal's whole
				// purpose, and only a DISTINCT re-close reaches it past the GUID dedup, so the noise
				// bound is the operator's own reopen-close rate. `at`/`jobId` are harness-written
				// provenance, never payload text.
				await comment(job, `Refused: this one-shot trigger was already spent${spent.at ? ` at ${spent.at}` : ""}${spent.jobId ? ` by job ${spent.jobId}` : ""}. The close that armed it has already produced a run; delete on.disarmed from the trigger entry to re-arm it. Not run.`);
				log("refused_once_already_spent", { triggerIndex: job.trigger?.matched?.index ?? null });
				return { outcome: "policy", reason: "once-already-spent", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}

		// Issue #1542: a job may wait for hours, and its automation be deleted meanwhile. Free, and before anything of the job's is
		// judged against another entry. After the question and the approval above, which close what waits for an answer first.
		const gone = await checkAutomationGone(job);
		if (gone?.newer === true) throw new NewerReleaseHold("the triggers file");
		if (gone?.gone === true) {
			await comment(job, REFUSAL_COMMENTS["automation-gone"]);
			log("refused_automation_gone", { triggerIndex: job.trigger?.matched?.index ?? null });
			return { outcome: "policy", reason: "automation-gone", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}

		// Issue #1359: a receiver that does not read the switch goes on by the rules it had, and a schedule fires on while another
		// machine's file differs. Their jobs are refused here, free.
		const switchedOffRefusal = async () => {
			// Beside an open To do it says that this one waits on: the item's other comment says that a reply does not report it.
			await comment(job, deps.todoOpen === true ? AUTOMATION_OFF_TODO_COMMENT : REFUSAL_COMMENTS["automation-off"]);
			log("refused_automation_off", { triggerIndex: job.trigger?.matched?.index ?? null });
			return { outcome: "policy", reason: "automation-off", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		};
		const switched = await checkSwitchedOff(job);
		// A comment such a receiver queued is taken as this release's own receivers take one (off-comment.mjs): it goes on with the
		// run that waits for it or with none, and one that decided an approval above goes on with that request.
		if (switched?.refused && !deps.approvalRequest) {
			if (job.trigger?.matched?.type !== "comment") return await switchedOffRefusal();
			job = { ...job, parkedReply: true };
		}
		// Issue #1626: a schedule that only runs while a health target is off, on a day it is met. Free, before a token or a key is
		// read, and silent: a schedule's run has no issue to say it on, and its record does.
		const watched = await checkOnlyWhenOff(job);
		if (watched?.newer === true) throw new NewerReleaseHold("the triggers file");
		if (watched?.refused === true) {
			log("skipped_target_met", { source: watched.source, target: watched.target });
			return { outcome: "policy", reason: "health-target-met", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}
		// Such a reply starts nothing, so it needs the session of the run that waits: held to that once it is prepared, below.
		const goesOnOnly = job.parkedReply === true && !deps.approvalRequest && job.recoveryOf === undefined && (phrasedReply(job) || switched?.off === true);

		// Raw queue producers need the same finite authority and explicit spend bound as the trigger loader.
		if (job.auxiliaryModels !== undefined && (auxiliaryModelsProblem(job.auxiliaryModels, job.models) !== null || !Number.isSafeInteger(job.maxCostMicros) || job.maxCostMicros <= 0)) {
			await comment(job, REFUSAL_COMMENTS["auth-route-unbounded"]);
			return { outcome: "policy", reason: "auth-route-unbounded", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}

		// The queue's opt-in is only a claim about reviewed configuration. Revalidate it before every attempt,
		// including recovery; never elevate an unflagged job from a newer file or reuse a last-good permission.
		if (job.mayMerge !== undefined || job.mayMergePolicy !== undefined) {
			const invalid = mergePolicyJobProblem(job);
			const permission = invalid ? { refused: invalid } : job.mayMerge === true
				? await checkMergePolicy(job, { queueJobId: deps.queueJobId }) : { ok: true };
			if (permission?.newer === true) throw new NewerReleaseHold("the triggers file");
			if (permission?.unreadable === true) throw new InfraRetry("the merge policy file could not be read", { reason: "container-never-started", budgetReserved: false });
			if (permission?.ok !== true) {
				const reason = Object.hasOwn(MERGE_POLICY_COMMENTS, permission?.refused) ? permission.refused : "merge-policy-unavailable";
				await comment(job, MERGE_POLICY_COMMENTS[reason]);
				log("refused_merge_policy", { reason, triggerIndex: Number.isSafeInteger(job.trigger?.matched?.index) ? job.trigger.matched.index : null });
				return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			}
		}

		// Issue #918 (REQ-PRIVATE-ENDPOINTS). The private endpoints a job may reach are a GRANT, so, like the merge
		// permission above, they are confirmed against the live triggers file before every attempt, recovery included,
		// with no last good copy: a trigger that stops naming one withdraws it at the next start. Then each must be one this
		// host declares (`private-endpoints.json` is per host): on a multi-host worker's shared queue the job is handed
		// back for a host that does, the bundle profile's hold; elsewhere it is refused. A venue that cannot carry a grant
		// yet refuses it too. All free and determinate, before the mint, the clone and every reservation
		// (CONST-BUDGET-BEFORE-TOKENS); an unreadable file is infrastructure and retried (CONST-RETRY-INFRA-ONLY).
		let privateGrant = [];
		if (job.privateEndpoints !== undefined) {
			const refusePrivate = async (reason, fields = {}) => {
				await comment(job, PRIVATE_ENDPOINT_COMMENTS[reason]);
				log(`refused_${reason.replaceAll("-", "_")}`, fields);
				return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			};
			// The queue job's id lets a one-shot's own retry keep the grant its first attempt spent (`makeCheckPrivateEndpoints`).
			const live = await checkPrivateEndpoints(job, { queueJobId: deps.queueJobId });
			if (live?.newer === true) throw new NewerReleaseHold("the triggers file");
			if (live?.unreadable === true) throw new InfraRetry("the triggers file could not be read to confirm the job's private endpoints", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
			if (live?.ok !== true) return await refusePrivate("private-endpoint-withdrawn", { triggerIndex: Number.isSafeInteger(job.trigger?.matched?.index) ? job.trigger.matched.index : null });
			const declared = Array.isArray(privateEndpointsDeclared) ? privateEndpointsDeclared : [];
			const unknown = live.ids.filter((id) => !declared.some((e) => e?.id === id));
			if (unknown.length > 0) {
				if (privateEndpointsDeferrable === true) {
					log("private_endpoint_deferred", { count: unknown.length });
					throw new PrivateEndpointHold("this host does not declare a private endpoint the job's trigger grants; another host may", { reason: "private-endpoint-unknown", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false, endpoint: unknown[0] });
				}
				return await refusePrivate("private-endpoint-unknown", { count: unknown.length });
			}
			// A venue with its own egress layer writes its policy per job from the allowlist, the model endpoints and the
			// forge (CONST-VENUE-EGRESS-LAYER); it has no grant to give until that policy carries one (#918, part 3).
			if (backendFor(resolveBackendName(job, blessedBackends[0]))?.credentialCustody === "layer") return await refusePrivate("private-endpoint-venue-unsupported", { venue: resolveBackendName(job, blessedBackends[0]) });
			// The pickup's read did not confirm what this one does (a file mid-save), so it took no slot: handed back to take
			// one, never run on a device without it. Free, and it spends no attempt.
			if (privateEndpointsHeld === false) {
				log("private_endpoint_slot_not_taken", { count: live.ids.length });
				throw new PrivateEndpointHold("the pickup took no slot for a private endpoint this attempt is granted", { reason: "private-endpoint-slot", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false, endpoint: live.ids[0], slot: true });
			}
			privateGrant = live.ids.map((id) => declared.find((e) => e.id === id));
		}

		// The wait-skew check (issue #230), on the free ladder for the first one's reasons: the same
		// file read, free, determinate, credential-less, and pre-spend. It answers a question no other layer
		// can: does the AUTHORED trigger carry wait conditions this job arrived without? That happens when a
		// service below the version floor dropped the field as an unknown key, and the resulting run is
		// byte-identical to a correct one everywhere it is recorded -- so this refusal is the only thing
		// standing between a stale receiver and a paid job that ran when the operator wrote "wait".
		{
			const skew = await checkWaitSkew(job);
			// Issue #761: a triggers file written by a newer pi-dispatch may author a narrowing field this build has no row
			// for, which no job field can show missing, so neither "skewed" nor "fine" is an answer this build can give. The
			// job waits for a worker that reads the file (`newer-release`), before any spend, the once check's posture.
			if (skew.newer === true) throw new NewerReleaseHold("the triggers file");
			// Issue #502: an authored NARROWING field the job arrived without, one of the rows of `AUTHORED_NARROWING_FIELDS`
			// (triggers-file.mjs). The same two causes as a dropped wait, and the same refusal shape; without it the job would
			// run on the deployment's list, or on none, while every record reads like a correct run. The FIELD is named,
			// never its value: the comment's reader may be an issue author.
			if (skew.skewed && typeof skew.field === "string") {
				// Three causes, the likeliest first (PR #536's review, round 3, made the check strict): the trigger gained the
				// field after this job was queued, a service is below the version that carries it, or one still reads an
				// older copy of the triggers file. The first is fixed by re-running the job, so the comment says so.
				await comment(job, `Refused: this trigger sets \`run.${skew.field}\`, but the job reached the worker without it, so it would have run as though the trigger did not set it. Either the trigger changed after this job was queued (re-run it), or a service in this deployment is stale: below the version that carries the field, or still reading an older copy of the triggers file and in need of a restart. Not run.`);
				log("refused_trigger_skew", { triggerIndex: job.trigger?.matched?.index ?? null, field: skew.field, causes: "trigger-changed-after-queue-or-stale-service" });
				return { outcome: "policy", reason: "trigger-skew", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			}
			if (skew.skewed) {
				// Named for the operator, not the payload: how many conditions were authored, never what
				// they say. The fix is a version, so the comment says which one.
				// The message names BOTH causes, because the more likely one is not a version at all. In the
				// compose topology the receiver's single-file `:ro` mount pins a dead inode, so an operator
				// who ADDS `waitFor` to an existing rule gets this refusal on every delivery from a service
				// that is perfectly up to date and merely holding an older copy of the file. Naming only the
				// version would send them looking for an upgrade they do not need.
				await comment(job, `Refused: this trigger declares ${skew.conditions} wait condition${skew.conditions === 1 ? "" : "s"}, but the job reached the worker without them, which means it would have run immediately. Either a service in this deployment is below the version that carries the field, or one is still running against an older copy of the triggers file and needs restarting. Not run.`);
				log("refused_wait_skew", { triggerIndex: job.trigger?.matched?.index ?? null, conditions: skew.conditions });
				return { outcome: "policy", reason: "wait-skew", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			}
		}

		// #227. WHERE this job wants to run, against what this deployment blessed. FREE, determinate and
		// credential-less, so it precedes the image inspect below for that gate's own stated reason: a job
		// that names a venue this host will not use must refuse before anything spawns, mints or clones.
		//
		// The LOADER already refused a name this build does not know; what it could not check is PI_BACKENDS,
		// which is a per-host setting a reviewed file must not be refused over -- the same split
		// `run.secretsProfile` draws between its charset check at load and `secret-profile-unknown` here.
		//
		// Enforced HERE and not only in the panel's picker, because `DES-PER-TRIGGER-SECRET-PROFILE` says the
		// overlay is not the reviewed artifact: a tool-side allowlist bounds what an operator can pick, and
		// this bounds what actually runs.
		if (job.backend !== undefined && !blessedBackends.includes(job.backend)) {
			await comment(job, `Refused: this trigger asks to run on the "${job.backend}" backend, which this deployment does not bless. Not run.`);
			// The backend NAME is operator-authored config, never payload, so naming it is PII-safe -- the
			// same class as the image ref below.
			log("refused_backend_unblessed", { backend: job.backend, blessed: blessedBackends });
			return { outcome: "policy", reason: "backend-unblessed", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		// Issue #1321: and WHICH MACHINE, by the labels it holds (`run.requires`). Placed at enqueue by `routeForgeJob`, and
		// checked here because placement abstains (no live machine holds them, or the registry could not be read), because a
		// schedule and a job made by another job are not placed by it at all, and because a label added to a trigger binds the
		// jobs already in line (`findRequires`), which were placed without it: one of those is refused here though another
		// machine may hold the label, and is run again by a person. So the record names what was judged, not what was queued. Free and before every read, like the
		// venue above: nothing is spawned, minted or reserved for a job this machine may not run. RETURNED, never retried:
		// a retry would land on this machine again or on another like it, and the labels do not change by waiting.
		const required = findRequires(job);
		if (required.invalid === true || required.requires.length > 0) {
			const held = required.invalid === true ? null : await machineLabels({ arch: required.requires.some((l) => l.startsWith("arch:")) });
			const missing = held === null ? [] : required.requires.filter((l) => !held.labels.includes(l));
			// The runtime has not said what processor this machine has, and that is all that is missing: a fact of this
			// moment, not of the machine, so the attempt is given back as the image inspect's own unanswered daemon is.
			if (missing.length > 0 && held.archUnknown && missing.every((l) => l.startsWith("arch:"))) {
				throw new InfraRetry(runtimeUnavailable(resolveBackendName(job, blessedBackends[0]), "the machine's architecture check"), { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
			}
			if (held === null || missing.length > 0) {
				const wanted = held === null ? "labels this worker cannot read" : `${missing.length === 1 ? "the label" : "the labels"} ${missing.map((l) => `"${l}"`).join(", ")}`;
				await comment(job, `Refused: this trigger's jobs run only on a machine that holds ${wanted}, and the machine that took this one does not. Not run.`);
				// Label names are operator-authored config, as the venue's is, so naming them is PII-safe.
				log("refused_host_requirement", { missing, invalid: held === null });
				return { outcome: "policy", reason: "host-requirement-unmet", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false, ...(held !== null && { requires: required.requires, lacksLabels: missing }) }; // return => not retried
			}
		}
		// Issue #1320: and WHAT RUNS IT. A job's agent has to do everything its fields ask for, or nothing is started: an agent that
		// drops a limit, a tool or a message in silence is the one thing the table exists against. Free and determinate, so it
		// stands with the venue's own check, before anything is minted, cloned or reserved, and is returned, never retried. pi does
		// all of it, so no job of pi reaches the refusal. No other agent takes the job over: it would draw from another limit.
		const agentMisses = jobShortfall(job, { packages: packagesStaged(), agents });
		if (agentMisses === null || agentMisses.length > 0) {
			const agent = typeof job.agent === "string" && AGENT_NAME_RE.test(job.agent) ? job.agent : job.agent === undefined ? DEFAULT_AGENT : null;
			await comment(job, agentRefusalComment(agent, agentMisses));
			// The agent's name is operator-authored config and the guarantees are this build's own words, so both are PII-safe.
			log("refused_agent_guarantee", { agent, missing: agentMisses?.map((miss) => miss.guarantee) ?? null });
			return { outcome: "policy", reason: "agent-guarantee-missing", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false, ...(recordedAgent(agent) !== null && { agent }), ...(agentMisses !== null && { lacksGuarantees: agentMisses.map((miss) => miss.guarantee) }) }; // return => not retried
		}
		// Issue #683: a folder job (a local run, a cron trigger's folder) on a venue that declares `localFolders` absent.
		// The loader refuses a trigger that NAMES such a venue (`refusesLocalWorkspace`); this is the one it could not
		// see, a trigger with no `run.backend` on a deployment whose DEFAULT is such a venue. A copy is edited elsewhere
		// and written back afterwards, racing every edit the operator makes meanwhile (`DES-OPENSHELL-VENUE`).
		const venueName = resolveBackendName(job, blessedBackends[0]);
		if (job.kind === "local" && backendFor(venueName)?.declares?.localFolders === ABSENT) {
			await comment(job, `Refused: this job runs against a folder on this machine, and its venue "${venueName}" copies a job's files instead of editing a folder in place. Run it on a venue that mounts folders (local or podman). Not run.`);
			log("refused_venue_local_folders", { backend: venueName });
			return { outcome: "policy", reason: "venue-local-folders-unsupported", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		// Issue #278. PI_BACKEND_FLOOR can ask for a guarantee a backend declares but EARNS only while something
		// about this host is observed -- `local`'s credentialTransit, which holds only while the docker CLI sends
		// containers to a daemon on this host. The read is repeated here, per job, because the CLI's context can
		// change after boot and every later job's provider key and forge token would follow it. FREE and
		// pre-spend: a refusal that will recur on every job must not cost each one a slot. Determinate is a
		// RETURN (CONST-RETRY-INFRA-ONLY); a CLI that could not be asked for a transient reason is a throw,
		// pre-reserve, so the refund is a no-op.
		//
		// AHEAD of the image and egress preflights, not beside them, because both of those talk to the daemon
		// this gate is about: on a redirected CLI an unreachable daemon made the image inspect throw a retry, and
		// a reachable one without the image refused as `job-image-missing` with a comment blaming the image --
		// the right refusal lost behind the wrong one. Issue #345 adds `isolation` (the daemon observed applying a
		// container's bounds) and `mountSet` (the runtime observed adding no mounts), read here from the same
		// `docker info` the job user is decided from, cached per endpoint once it answers, so this read now contacts the
		// daemon (after the endpoint check, which still refuses without it).
		// One refusal, reached from two places (the venue's own answer below, or the job user decided after the image
		// probe). Fixed text per cause class: the cause and anything the runtime said go to the operator's log, never a
		// forge comment.
		const refuseJobUserUnmappable = async (cause) => {
			await comment(job, JOB_USER_COMMENTS[cause] ?? JOB_USER_COMMENTS.default);
			log("refused_job_user_unmappable", { cause: cause ?? null });
			return { outcome: "policy", reason: "job-user-unmappable", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		};
		const observed = await observationPreflight(job);
		if (observed?.refused) {
			// Fixed text per observation: the endpoint (an internal host name or address) and the evidence go to the
			// operator's log, never to a forge comment. "Not observed" rather than "not on this host", because a CLI that
			// could not be asked for a determinate reason (no docker on PATH, a context that does not exist) refuses too.
			// A refusal naming nothing keeps the endpoint's words on `local` only (#278); elsewhere it is the neutral
			// sentence, and so is a name this build has no words for, on any venue (issue #354).
			const onLocal = resolveBackendName(job, blessedBackends[0]) === DEFAULT_BACKEND;
			const missed = Array.isArray(observed.observations) && observed.observations.length > 0 ? observed.observations : [onLocal ? DOCKER_ENDPOINT_LOCAL : null];
			const why = missed.map((o) => (Object.hasOwn(OBSERVATION_COMMENT, o ?? "") ? OBSERVATION_COMMENT[o] : OBSERVATION_COMMENT_UNNAMED));
			await comment(job, `Refused: this deployment's PI_BACKEND_FLOOR requires a guarantee this host is not observed to provide right now (${[...new Set(why)].join("; ")}). Not run.`);
			log("refused_backend_floor_unobserved", { message: observed.message });
			return {
				outcome: "policy",
				reason: "backend-floor-unobserved",
				exitCode: null,
				turns: null,
				tokens: null,
				provider: job.provider ?? null,
				model: job.model ?? null,
				budgetReserved: false,
			};
		}
		// Issue #683: a venue's own refusal, made before spend whatever the floor says: the openshell venue's gateway is not
		// on this host, has a gateway-wide policy in force, or the host has no Landlock (`CONST-VENUE-EGRESS-LAYER`'s third
		// and fourth conditions). Determinate, so a RETURN (CONST-RETRY-INFRA-ONLY), ahead of the image preflight and the
		// mint. The comment is the venue's fixed sentence for its reason, never anything the runtime said.
		if (observed?.venueRefused && typeof observed.venueRefused.reason === "string") {
			const { reason, comment: text } = observed.venueRefused;
			await comment(job, typeof text === "string" && text !== "" ? text : VENUE_REFUSED_COMMENT);
			log("refused_venue", { reason });
			return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		if (observed?.unavailable) {
			// The local venue's words stay what they were (they are its log line and BullMQ's failedReason); another venue
			// is not docker's to name.
			const localVenue = resolveBackendName(job, blessedBackends[0]) === DEFAULT_BACKEND;
			// A host FILE that could not be read for a moment (issue #428) is named as that, never as a runtime outage.
			const why = typeof observed.message === "string" && observed.message !== "" ? `a host file an observation the floor needs could not be read just now (${observed.message})` : localVenue ? "docker CLI or daemon unavailable, an observation the floor needs could not run" : "the container runtime or its CLI is unavailable, an observation the floor needs could not run";
			throw new InfraRetry(why, { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
		}

		// A venue that already knows no uid can run a job there says so HERE, before the image preflight asks that same
		// runtime (issue #354): behind it, a runtime that is not there is retried as unavailable and one that answers
		// without the image is refused as `job-image-missing`, both the wrong fix. Only an answer no image can change
		// comes this way; the per-image half (`anyUid`) stays below, after the probe that reads it.
		if (observed?.jobUserRefused?.refused === "job-user-unmappable") return refuseJobUserUnmappable(observed.jobUserRefused.cause);
		// Issue #428: the podman venue's account sets a containers.conf key that widens what every job reaches (the host's
		// loopback services, the account's groups) and no argv takes back. A VENUE refusal, not a floor miss: with egress
		// off no declared property covers what a job reaches on the host, so a floor would never ask on the deployments at
		// risk. Determinate (the account's own files), so a RETURN (CONST-RETRY-INFRA-ONLY), here for the identity's reason:
		// ahead of the image preflight and every spend. The file and key go to the operator's log; the comment is fixed,
		// and says the configuration widens a job only when a key was FOUND: a chain that could not be read whole is
		// refused for not being known, which is a different sentence. A read that failed for a moment (`transient`) is
		// infrastructure, so it throws and is retried, pre-reserve, exactly like an unanswered observation.
		if (observed?.podmanConfRefused?.transient) {
			// `evidence` names the file (`<path> could not be read (<errno>)`), so the retry says which one: a containers.conf,
			// or since issue #450 the /proc entry of the account's running rootless network. Issue #448: `rootful` is the local
			// venue's, a containers.conf or unit file of rootful Podman's service on this host.
			const what = observed.podmanConfRefused.rootful ? "rootful Podman's containers.conf or podman.service" : "the podman venue's containers.conf or running rootless network";
			throw new InfraRetry(`${what} could not be read just now, so whether it widens a job is not known (${observed.podmanConfRefused.evidence ?? "no file named"})`, { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
		}
		if (observed?.podmanConfRefused?.retry) {
			// Gate round 1 of PR #473: rootful Podman's service running since before its containers.conf changed (or a change
			// time ahead of the clock) heals by itself, once the service restarts or idles out or the clock passes, so it is
			// never a final `policy` outcome, pre-reserve. Gate round 2: a HOLD, not a retry (`PodmanRestartHold`), which the
			// processor moves back to the delayed set without spending an attempt, for up to `PODMAN_RESTART_HOLD_MAX_MS`.
			throw new PodmanRestartHold(`rootful Podman's service may still hold a containers.conf older than the files, so this job waits for it to restart (${observed.podmanConfRefused.evidence ?? "no file named"})`, { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
		}
		if (observed?.podmanConfRefused) {
			// Issue #450: `live` is the account's RUNNING rootless network, not a file, so it has its own two sentences: one
			// still carrying an option a removed key gave it (the fix is a restart, not a configuration change), and one
			// whose process could not be read.
			const { key, live, rootful } = observed.podmanConfRefused;
			// Issue #448: `rootful` is the LOCAL venue on rootful Podman's Docker API service, with its own sentences: a key
			// that reaches every local job, and a file it cannot read or does not decode. (A service older than its
			// configuration is a retry, above, since gate round 1 of PR #473.)
			await comment(
				job,
				rootful
					? key
						? PODMAN_CONF_COMMENTS["rootful-widens"]
						: PODMAN_CONF_COMMENTS["rootful-unread"]
					: live
						? key
							? PODMAN_CONF_COMMENTS["live-widens"]
							: PODMAN_CONF_COMMENTS["live-unread"]
						: key
							? PODMAN_CONF_COMMENTS.widens
							: PODMAN_CONF_COMMENTS.unread,
			);
			log("refused_podman_conf_widens_job", { key: key ?? null, ...(live ? { live: true } : {}), ...(rootful ? { rootful: true } : {}), message: observed.podmanConfRefused.message });
			return { outcome: "policy", reason: PODMAN_CONF_WIDENS_JOB, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		// The job image must exist on THIS host before anything else happens. Free, determinate and
		// credential-less, so it precedes the mint, the clone and the reservation: a host that cannot run the
		// image refuses without minting a credential it will not use, cloning a repo it will not read, or
		// burning a cap slot. Jobs run with --pull=never (docker-run.mjs), so an absent image is never
		// fetched -- this refusal IS the whole diagnosis, not a race with a background pull.
		// Issue #1843: another agent brings its own sign-in, which its own runtime asks for, so pi's logins and keys are nothing to it.
		const others = job.agent !== undefined && job.agent !== DEFAULT_AGENT;
		const needsSubscriptionAuth = others ? false : await subscriptionAuthRequired(job);
		if (typeof needsSubscriptionAuth !== "boolean") throw new Error("the subscription image requirement is unavailable");
		// Issue #1397: which providers of the job's routes this host binds, asked only when one is bound: a route's token mode
		// (a Google AI Ultra plan's bearer) needs an image capability of its own (image-preflight.mjs `subscriptionHeaderTokens`).
		const managedProviders = needsSubscriptionAuth ? await subscriptionProviders(job) : [];
		if (!Array.isArray(managedProviders) || managedProviders.some((provider) => typeof provider !== "string")) throw new Error("the subscription image requirement is unavailable");
		const checkedImage = await imagePreflight(job, { subscriptionAuthRequired: needsSubscriptionAuth, subscriptionProviders: managedProviders, ...(takesMcpToken(job) === true ? { mcpSignIn: true } : {}) });
		// Enforce the same host-only requirement at the DI seam too: a preflight returning capabilities
		// cannot accidentally admit an older image before access preparation, mint or reservations.
		const img = checkedImage.ok && needsSubscriptionAuth && !["subscriptionAuth", ...subscriptionHeaderTokens(managedProviders)].every((token) => (checkedImage.capabilities ?? []).includes(token))
			? { subscriptionAuthUnsupported: checkedImage.image ?? job.image ?? "configured job image", declared: checkedImage.capabilities ?? [] }
			: checkedImage;
		// The image's declared pi version, read on the inspect the preflight already ran. Needed BEFORE the
		// container starts, because a transcript written by a different pi may hold tool-call arguments the
		// current schema no longer accepts -- so the resume has to be refused, not repaired mid-run. Null
		// when the image declares none, which downstream means "never resume": the safe direction.
		const piVersion = img.piVersion ?? null;
		// Issue #1474: a folder's task may ask a person where this worker keeps questions and the image's runner knows such a task. On another image it
		// runs as it did, and writes down what it needs to know. Decided here and never read off the queue, so a worker that does not know of it arms nothing.
		if (folderTaskOfJob(job) !== null) {
			if (img.ok === true && deps.questionRuntime && [FOLDER_QUESTIONS_CAPABILITY, "questions", EXIT_AUTH_CAPABILITY].every((token) => (img.capabilities ?? []).includes(token))) job.awaitInput = true;
			else delete job.awaitInput;
		}
		// Issue #800: from here a refusal can say which image it would have run on. Before this, and on a preflight that found
		// no usable image, no value is set, so such a record is byte-identical to what it was.
		if (deps.canaryFacts && img.ok === true) deps.canaryFacts.loaded = loadedWithImage(null, img);
		if (img.missing) {
			await comment(job, `Refused: the job image "${img.missing}" is not present on the worker host. Not run.`);
			log("refused_image_missing", { image: img.missing });
			// The image ref is operator-authored config (PI_JOB_IMAGE), never payload, so naming it is PII-safe
			// -- the same class as `repo` above.
			// exitCode/turns/tokens null and budgetReserved false: refused pre-container AND pre-reserve.
			// provider/model ride every terminal result from here down (INT-RUN-HISTORY-FILE-CONTRACT):
			// runJob's `job` IS the effectiveJob (index.mjs), so these are the HOST-effective,
			// overlay-resolved dispatch facts -- never anything a container printed -- and even a
			// pre-container refusal attributes which (provider, model) it was dispatched for. There is
			// deliberately NO `usage` key on the pre-container branches: no run, no ledger, and
			// buildRecord defaults the absent field to null.
			return { outcome: "policy", reason: "job-image-missing", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		if (img.forgeUnsupported) {
			// The image is present and says it cannot serve this forge -- it ships no CLI for it. Determinate,
			// so a refusal rather than a retry, and pre-spend, because the alternative is a paid container
			// that fails at step 3 on every single delivery with nothing to distinguish it from a bad run.
			//
			// The message names the LIKELY CAUSE rather than the label that detected it: a trigger that
			// forgot `run.image`. The failure is upstream of the thing that noticed it, and an operator
			// reading "the image does not declare azure" has further to walk than one reading "set run.image".
			await comment(
				job,
				`Refused: the job image "${img.forgeUnsupported}" does not support ${img.kind} jobs (it declares: ${img.declared.join(", ")}). Set this trigger's \`run.image\` to an image that does. Not run.`,
			);
			log("refused_image_forge_unsupported", { image: img.forgeUnsupported, kind: img.kind, declared: img.declared });
			return { outcome: "policy", reason: "job-image-forge-unsupported", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		if (deps.approvalRequest && deps.approvalSessionCheck) {
			const ready = deps.approvalSessionCheck(deps.approvalRequest, { piVersion: img.piVersion, venue: resolveBackendName(job, blessedBackends[0]), provider: job.provider, modelId: job.model });
			if (!ready.ok) return { outcome: "policy", reason: "approval-session-unavailable", exitCode: null, turns: null, tokens: null, budgetReserved: false };
		}

		if ((job.fallbackModels !== undefined || job.modelSelection !== undefined) && !(img.capabilities ?? []).includes(EXIT_AUTH_CAPABILITY)) {
			const required = CAPABILITY_GATES.find((row) => row.token === "modelFailover");
			await comment(job, required.comment(img.image ?? job.image ?? "selected image", "lacks authenticated exit support"));
			return { outcome: "policy", reason: "job-image-model-failover-unsupported", exitCode: null, turns: null, tokens: null, budgetReserved: false };
		}
		if (job.answerDraft && !(img.capabilities ?? []).includes(EXIT_AUTH_CAPABILITY)) return { outcome: "policy", reason: "job-image-answer-draft-unsupported", budgetReserved: false };
		if (job.gates && !(img.capabilities ?? []).includes(EXIT_AUTH_CAPABILITY)) {
			await comment(job, APPROVAL_COMMENTS["job-image-approval-auth-unsupported"]);
			return { outcome: "policy", reason: "job-image-approval-auth-unsupported", exitCode: null, turns: null, tokens: null, budgetReserved: false };
		}

		// The image capability gates (one table, CAPABILITY_GATES in image-preflight.mjs): the image is present and
		// does not declare a feature this job carries, so its runner would silently ignore it. Determinate, so a
		// refusal rather than a retry, and pre-spend, because no version of this gets better by running. Like the
		// forge branch above, each row's comment names the FIX rather than the label that noticed it.
		const gate = CAPABILITY_GATES.find((row) => img[row.result]);
		if (gate) {
			const image = img[gate.result];
			await comment(job, gate.comment(image, img.declared.length > 0 ? `declares: ${img.declared.join(", ")}` : "is absent"));
			log(gate.event, { image, declared: img.declared });
			return { outcome: "policy", reason: gate.reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		if (img.unavailable) {
			// docker itself did not answer -- transient infra, NOT a determinate refusal. THROWN so BullMQ
			// retries (CONST-RETRY-INFRA-ONLY). `container-never-started` is literally true here, and it reuses
			// the refund path below: a no-op pre-reserve, and still honest if this gate ever moves.
			// provider/model attribute even this pre-container death; no usage -- nothing ran to emit one.
			throw new InfraRetry(runtimeUnavailable(resolveBackendName(job, blessedBackends[0]), "image preflight"), { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
		}

		// Issue #341: WHO runs the container. On a daemon that enforces bind-mount ownership the job must run as the
		// uid that owns its job dir and mounts, or it cannot read its own inputs; where no uid works (a rootless
		// daemon, userns-remap, a root worker) nothing runs. After the image probe because the answer needs its
		// `anyUid` capability, and still FREE: one cached `docker info` per endpoint, no mint, no clone, no reserve.
		const jobUser = await jobUserPreflight(job, { capabilities: img.capabilities ?? [], observed });
		if (jobUser?.refused === "job-user-unmappable") return refuseJobUserUnmappable(jobUser.cause);
		if (jobUser?.refused === "job-image-any-uid-unsupported") {
			// The image ref is operator config, the same PII class as the refusals above.
			await comment(
				job,
				`Refused: the job image "${img.image}" does not declare \`anyUid\` (\`dev.pi-dispatch.capabilities\`), so it cannot run as this worker's own uid, which this host's container runtime requires. Rebuild the image from a version that has this feature. Not run.`,
			);
			log("refused_job_image_any_uid_unsupported", { image: img.image });
			return { outcome: "policy", reason: "job-image-any-uid-unsupported", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		if (jobUser?.unavailable) {
			// The reason is a fixed token (`daemon-unreachable`, `timeout`, `endpoint-unresolved`...), never CLI text.
			log("job_user_unavailable", { reason: jobUser.reason ?? null });
			throw new InfraRetry("the job user could not be decided", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
		}

		// Issue #502, two free gates on the job's models, BEFORE the credential gate so a typo in a model or provider
		// id is named as itself rather than as a missing key, and so before the egress probe, the secret resolvers,
		// the mint, the clone, the token-cap read and both reserves (CONST-BUDGET-BEFORE-TOKENS). Both read the
		// EFFECTIVE job (index.mjs `effectiveJobOf`): the main model after the `job.data > overlay > env` fill, and
		// the list as `job.data.models ?? PI_ALLOWED_MODELS`. Checking `job.data` alone would wave through a model
		// the overlay or the env supplied, which is the common case: most forge triggers name none.
		//
		// The model ids are operator configuration, so the log names them; the forge comment does not, for the
		// terminal comments' reason: its reader may be an issue author, who can act on neither.
		//
		// The gates themselves are one export (issue #1150), `pickupModelGates` (model-catalog.mjs), which the console's
		// model role edit preview asks too, on the job the model role step resolved; each answer keeps its own comment,
		// log and return here.
		{
			const gates = await pickupModelGates(job, { checkModelsKnown });
			// A list that is PRESENT but not a valid list (a string, `{}`, `0`, `false`, `""`, a bad entry) refuses here
			// rather than reading as "no list": the loader and the env parser both refuse such a value, so it is a
			// hand-built or foreign job, and treating it as absent would let it run unrestricted (or hide the
			// deployment's own list behind it). Same refusal as an unknown model, with its own `why`.
			if (gates.refused === "model-unknown" && gates.known === undefined) {
				await comment(job, MODEL_UNKNOWN_COMMENT);
				log("refused_model_unknown", { provider: job.provider ?? null, model: job.model ?? null, why: "list-malformed" });
				return { outcome: "policy", reason: "model-unknown", why: "list-malformed", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			if (gates.unavailable) {
				// The overlay models.json could not be READ just now (an errno, never file text). Retried, never
				// refused, the credential gate's rule for the same file below.
				log("model_catalog_unavailable", { provider: job.provider ?? null, model: job.model ?? null, reason: gates.unavailable });
				throw new InfraRetry("whether this job's models exist could not be decided", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			if (gates.refused === "model-unknown") {
				// An `overlay-*` why is the deployment's file, not the job's model: its own comment.
				const { why, known } = gates;
				await comment(job, modelUnknownComment(why));
				// `why` is a fixed token: `overlay-unparseable` tells the operator the file is the problem, not the id.
				log("refused_model_unknown", { provider: known.unknown.provider ?? null, model: known.unknown.id ?? null, why: known.why ?? null });
				return { outcome: "policy", reason: "model-unknown", why, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			// The main model must be on the job's list. The loader refuses this when one trigger names all three, so
			// what reaches here is a model or provider the overlay or the env supplied: a `PI_ALLOWED_MODELS` that
			// does not list `PI_MODEL`, or a `dispatch_set model` that moved the default off a trigger's list. Both
			// halves are compared, exact (`modelOnList`), the runner guard's rule.
			if (gates.refused === "model-not-allowed" && gates.known === undefined) {
				await comment(job, MODEL_NOT_ALLOWED_COMMENTS.main);
				log("refused_model_not_allowed", { provider: job.provider ?? null, model: job.model ?? null });
				return { outcome: "policy", reason: "model-not-allowed", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			// A listed model whose declared fallbacks are not all listed (model-catalog.mjs `declaredFallbacks`): on
			// anthropic-messages pi sends them with every call, so the runner's guard would refuse every call to it after
			// the container started; on any other api the worker is stricter than the runner, by decision. Refused here, free. The log names the listed model, the operator's own configuration; the
			// comment names none.
			if (gates.refused === "model-not-allowed") {
				const { known } = gates;
				await comment(job, MODEL_NOT_ALLOWED_COMMENTS["fallback-unlisted"]);
				log("refused_model_not_allowed", { provider: known.fallbackUnlisted.provider ?? null, model: known.fallbackUnlisted.id ?? null, why: "fallback-unlisted" });
				return { outcome: "policy", reason: "model-not-allowed", why: "fallback-unlisted", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}

		if (job.watch?.project && job.watch.project !== pickupProject) return { outcome: "policy", reason: "watch-project-mismatch", budgetReserved: false };
		// Issue #1254: a run drive queued starts only while drive may still start it. Asked before any spend; a read that
		// fails is a no, never a guess.
		if (job.startedBy === "roadmap-drive" && (await Promise.resolve(checkDriveStart(job)).catch(() => false)) !== true) {
			log("refused_roadmap_drive_off", { project: job.roadmapDrive?.project ?? null });
			return { outcome: "policy", reason: "roadmap-drive-off", budgetReserved: false };
		}
		// Issue #1268: a run a learning automation started, only while a person's switch for it stands and nothing stopped every start.
		// Its start alone: one that goes on, by an answer or from its checkpoint, was started already, and stopping starts ends no run.
		if (causeOf(job) === "dispatcher" && job.recoveryOf === undefined && (await Promise.resolve(checkDispatcherStart(job)).catch(() => false)) !== true) {
			log("refused_dispatcher_start_off", { dispatcher: job.dispatcherStart?.dispatcher ?? null });
			return { outcome: "policy", reason: "dispatcher-start-off", budgetReserved: false };
		}
		// Issue #1358 (`CONST-TRIGGER-AUTHOR-GATE` "AN OPERATOR START"): one press starts one run. The label New task puts on an
		// issue is pi-dispatch's own event, which the receiver drops; where it signs in as another account it queues a job, and
		// that job ends here, however late it came. FREE (one read of the item's record) and before every reserve. A record that
		// was not read is infrastructure: the job is tried again, never started on a guess that would pay twice.
		let ownLabel;
		try {
			ownLabel = (await checkOwnLabel(job)) === true;
		} catch {
			throw new InfraRetry("whether this label's task already has its run could not be read", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
		}
		if (ownLabel) {
			// No comment (`SILENT_REFUSALS`): nobody asked twice.
			log("refused_own_label", {});
			return { outcome: "policy", reason: OWN_LABEL_REASON, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		// Issue #1309 part 4 (`DES-ITEM-CLOSED-AT-PICKUP`): the job waited, and its issue or pull request closed meanwhile. FREE
		// (one read of the item with the worker's own credential, or none where a look just saw it open) and determinate, so it sits
		// with the free gates, before the credential check, the mint, the clone, the token-cap read and every reserve
		// (CONST-BUDGET-BEFORE-TOKENS), and it RETURNS (CONST-RETRY-INFRA-ONLY). The check itself leaves every job alone that
		// was asked for after the close, or that is not a request (item-closed.mjs `itemClosedExempt`). Two facts only this
		// file holds are asked here: a decision on an approval request, and a comment that answers the question an issue's
		// run parked on, which carries its trigger's phrase and no mark of its own. Neither is one where a project's council decided (issue
		// #1241): nobody asked for that run after the close, so it is dropped like any other that waited. A check that throws starts the job.
		const answersRun = job.byCouncil !== true && job.byChange !== "sent-back" && (Boolean(deps.approvalRequest) || (job.resume === true && job.trigger?.comment !== undefined && isParked(job)));
		const item = await Promise.resolve().then(() => checkItemClosed(job, { answers: answersRun })).catch(() => null);
		if (item?.closed !== undefined) {
			// No comment (`SILENT_REFUSALS`): the item is closed, and its close is what says why. The state is a fixed word.
			log("refused_item_closed", { state: item.closed });
			return { outcome: "policy", reason: ITEM_CLOSED_REASON, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		// Issue #1358: the other half of one press, one run: none starts after the task's page said that none was started. A task's
		// own job whose add landed later than that ends here, FREE (one read of the item's record) and before every credential and
		// reserve. A record that was not read is infrastructure, as for the label above. AFTER the closed item check, which judges
		// this job by the time a label joined it: what a label is owed (`makeTaskStartCheck` queues it a job of its own) is asked for
		// then and not now, so on an item that closed since nothing is owed.
		if (job.startedBy === NEW_TASK_STARTED_BY) {
			let stands;
			try {
				stands = (await checkTaskStart(job)) === true;
			} catch {
				throw new InfraRetry("whether this task's run still stands could not be read", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
			}
			if (!stands) {
				// No comment (`SILENT_REFUSALS`): the task's page said it, and whoever started it since has their run.
				log("refused_task_not_started", {});
				return { outcome: "policy", reason: TASK_NOT_STARTED_REASON, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}
		// Issue #1358: a run of a folder's task, which its task still waits for. One read of the task, FREE and before every reserve, for
		// the reason above: a task that was dropped, or that a person ran again, has no use for this one.
		if (folderTaskOfJob(job) !== null) {
			let stands;
			try {
				stands = deps.folderTasks ? (await deps.folderTasks.stands(job)) === true : false;
			} catch {
				throw new InfraRetry("whether this task still waits for its run could not be read", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
			}
			if (!stands) {
				log("refused_folder_task_moved_on", {});
				return { outcome: "policy", reason: FOLDER_TASK_MOVED_REASON, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}
		// Issue #1309 part 3 (`CONST-TRIGGER-AUTHOR-GATE` "Follow-up"): a follow-up waited in line like any job, and nobody asked for
		// this run by itself, so all it stands on is asked again: the trigger and the project still send it, the pull request is
		// still the job's own, open and red the same way at the same head, nobody else pushed, the issue's author may still
		// write, and the tries and the item's limit still leave room. FREE (reads with the worker's own credential) and before
		// every reserve. A no RETURNS; a read that did not answer is infrastructure and THROWS, never a guess that starts a
		// paid run. Not for what continues one (an answer, an approval's decision, a recovery): that run was let in already, and a person
		// stands behind it. A council that let one go on is no person (issue #1241), so there it is asked too, with the cap this run has.
		if (isFollowUpStart(job) || isFollowUpByCouncil(job)) {
			let follow;
			try {
				follow = await checkFollowUp(job, isFollowUpByCouncil(job) ? { byCouncil: true, capMicros: job.maxCostMicros ?? null } : {});
			} catch {
				throw new InfraRetry("whether this follow-up may still start could not be read", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
			}
			// Another job of the item waits or runs: a wait, not a refusal, so index.mjs defers it and no attempt is spent.
			if (follow?.held !== undefined) throw new FollowUpHold();
			if (follow?.ok !== true) {
				const reason = typeof follow?.refused === "string" ? follow.refused : FOLLOW_UP_STALE_REASON;
				// No comment (`SILENT_REFUSALS`): nobody asked on the item, and the item's own record says where it stands.
				log("refused_follow_up", { reason });
				return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}
		if (job.answerDraft?.project && job.answerDraft.project !== pickupProject) return { outcome: "policy", reason: "answer-draft-config-changed", budgetReserved: false };

		// Is there a credential to run this job with at all? FREE, determinate and I/O-light: a pure function
		// of the job's provider, the worker env, and (only when the env has no key) one small readFileSync of
		// pi's auth.json. So it goes here, with the other free gates, which is further than issue #310 asked
		// for: ahead of the image probe, the mint, the clone, the token-cap read and both reserves. That is
		// CONST-BUDGET-BEFORE-TOKENS in its own words, "every gate that costs nothing runs before every gate
		// that costs something".
		//
		// AFTER the image probe and not before, which is the one ordering choice here that costs something:
		// a `docker inspect` runs before a `readFileSync`. This file says twice that a missing image blocks
		// EVERY job of EVERY kind on this host, so it is the fault an operator must fix first either way, and
		// a missing credential is in exactly that class -- on a host with both, the reported reason should be
		// the one that was already the rule. Everything the gate is actually FOR is still below it: the egress
		// probe, the secret resolvers, the mint, the clone, the token-cap read and both reserves.
		//
		// It used to be discovered inside runContainer, where buildContainerEnv resolves the credential for
		// real -- AFTER both reserves -- and the throw fell through this function's catch to a bare rethrow.
		// The catch now classifies that too (below), so this gate is the cheap path and that is the backstop;
		// neither alone is enough, because the backstop cannot un-mint a token or un-clone a repository.
		//
		// The refusal names no path. `credentialFromPiAuth`'s messages carry auth.json's location, `comment`
		// posts publicly on the issue, and the reason an operator needs is the same either way: their
		// deployment has no usable provider credential and `doctor` will say exactly which variable.
		// `modelEndpoints` is the pickup's snapshot (issue #503), handed to the gate and to runContainer alike, so a
		// keyless provider passes here and gets its PI_DISPATCH_KEYLESS there from ONE read of the declaration. runContainer
		// is handed it only when an endpoint is declared, so with none its context is byte-identical to before.
		// THE ENVELOPE GATE (issue #504 part B, DES-DELEGATED-ALLOCATION-INSIDE-ENVELOPE): this host's envelope digest is not
		// the applied split's, so the split this job would be judged against was computed for another envelope. FREE and
		// determinate (the pickup read decided it), so it sits with the free gates, before the mint, the clone, the
		// token-cap read and every reserve (CONST-BUDGET-BEFORE-TOKENS), and it RETURNS: a retry meets the same envelope
		// until the operator makes the hosts agree (CONST-RETRY-INFRA-ONLY). Refusing is loud and money-safe; judging one
		// split against two envelopes is neither.
		// `envelopeMismatch` is true (this host's envelope is another one) or "no-envelope" (it has none while the fleet has
		// an applied split): one reason, two texts, since the fix differs.
		if (envelopeMismatch === true || envelopeMismatch === "no-envelope") {
			const absent = envelopeMismatch === "no-envelope";
			await comment(
				job,
				absent
					? ENVELOPE_MISMATCH_COMMENTS["no-envelope"]
					: ENVELOPE_MISMATCH_COMMENTS.mismatch,
			);
			log("refused_envelope_mismatch", absent ? { envelope: "none" } : {});
			return { outcome: "policy", reason: ENVELOPE_MISMATCH_REASON, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		// THE PORTFOLIO GATE (issue #505, `portfolio-no-envelope`). A portfolio job exists to write a priorities plan, and a
		// plan applies only on a host whose envelope has delegation on with `portfolio-job` among its writers. Without
		// that the plan is refused after the job has paid to write it, so the job is refused here instead: FREE (the
		// envelope was read at boot or reload, the triggers file is one local read), before the mint, the clone, the
		// token-cap read and every reserve (CONST-BUDGET-BEFORE-TOKENS), and RETURNED, since a retry meets the same
		// envelope (CONST-RETRY-INFRA-ONLY). After the envelope gate, which names the host-wide fault first.
		//
		// The live flag comes FIRST. The job data says what the trigger said when it was queued; the live file says what
		// the operator says now. A job whose trigger no longer flags it (or whose file cannot be read) is an ordinary
		// cron job: it runs unflagged and passes this gate, rather than being refused for a flag nobody holds any more.
		// Only a job with a cron `trigger` and no chain fields is asked about at all: a manual run and a chained child can
		// never be a portfolio job, whatever their data says.
		const portfolio = job.portfolio === true && job.trigger !== undefined && job.parentJobId === undefined && job.chainDepth === undefined && (await Promise.resolve().then(() => checkPortfolioFlag(job)).catch(() => false)) === true;
		// Issue #1254: the roadmap job's project, the same gate: a cron job of its own trigger, no chain, the live file
		// naming the project the job data names. Null for every other job, and for every doubt.
		const roadmapProject = typeof job.roadmap?.project === "string" && job.trigger !== undefined && job.parentJobId === undefined && job.chainDepth === undefined && !portfolio && (await Promise.resolve().then(() => checkRoadmapFlag(job)).catch(() => null)) === job.roadmap.project ? job.roadmap.project : null;
		if (portfolio) {
			const delegation = envelopeDelegation;
			const why = delegation === null || delegation === undefined ? "no-envelope" : delegation.enabled !== true ? "delegation-off" : !Array.isArray(delegation.writers) || !delegation.writers.includes("portfolio-job") ? "writer-not-allowed" : null;
			if (why !== null) {
				// No comment: a portfolio job is always local, and a local job has no issue to comment on. `why` is a
				// fixed token, so the log says which of the three the operator has to change.
				log("refused_portfolio_no_envelope", { why });
				return { outcome: "policy", reason: PORTFOLIO_NO_ENVELOPE, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}

		// The decision model on another provider, as the job asked with it (`credentialRoutes`, one list with the console's
		// model role edit preview, issue #1155).
		const credentialJobs = [...(others ? [] : [job]), ...credentialRoutes(job).roles.map((ref) => ({ ...job, ...ref }))];
		// Issue #967: the run secret the MAIN job's verdict declares as its credential (`declaredProviderKey`), or null. Handed
		// to the resolver, re-checked against the resolved values, and passed to the container as an argument of its own,
		// never as a job field. Issue #997: the role model's verdict the same way (`roleDeclared`, with the job the gate was
		// asked as), on the same rule: a watch rule's `decide` model and, since issue #1013, an answer draft's decision model
		// and a grouping job's classifier, whose jobs carry the `secrets` their answer rule or the zeroTouch block declares.
		// A role provider with no declared key keeps the host's credential and its variables stay reserved
		// (`secondaryCredentialNames` below).
		let mainDeclared = null;
		let roleDeclared = null;
		let roleJob = null;
		for (const credentialJob of credentialJobs) {
			// Issue #1778: held to a login, on a machine that has none to prepare: no key of it is asked for.
			const credential = prepareSubscriptionAuth === null && needsLogin(credentialJob, credentialJob.provider) ? { ok: false } : await checkProviderCredential(credentialJob, { modelEndpoints });
			if (credential.ok === true && typeof credential.declared === "string") {
				if (credentialJob === job) mainDeclared = credential.declared;
				else [roleDeclared, roleJob] = [credential.declared, credentialJob];
				// Names only: the provider and the variable, both from the reviewed triggers file, never a value or a reference.
				log("provider_credential_declared", { provider: credentialJob.provider ?? null, name: credential.declared });
			}
			if (credential.unavailable) {
				// Issue #503: the overlay models.json could not be read at this pickup for a transient reason, so the gate has no
				// verdict for a provider that may be keyless. Retried, never refused: a refusal is permanent and public, and the
				// next attempt may read the file. The code is a fixed errno token, never file text.
				log("provider_credential_unavailable", { provider: credentialJob.provider ?? null, reason: credential.unavailable });
				throw new InfraRetry("the provider credential could not be decided", { fault: "provider", reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			// Issue #1605: signed out since the pickup looked. It waits for the sign-in, and no key is asked for in its place.
			signedOutOrGoOn(credential, credentialJob);
			if (!credential.ok) {
				// The PROVIDER is named and the message is not. The provider is operator-authored config, already
				// on the record and the mirror, and named freely by the sibling refusals (`backend-unblessed` names
				// the backend, `job-image-missing` names the image), so withholding it would tell the operator less
				// than is safe. The message is withheld from BOTH surfaces: `credentialFromPiAuth`'s refusals carry
				// `auth.json`'s absolute path, which is an OS account name, and the scoped-budget refusal below
				// keeps a host path out of its own log line citing no-pii-in-logs. `doctor` prints the variable and
				// the path, on the operator's terminal, which is where that belongs.
				await comment(job, `Refused: this deployment has no usable credential for the "${credentialJob.provider}" provider, so no container was started and nothing was spent. Ask the operator to run \`pi-dispatch doctor\`. Not run.`);
				log("refused_provider_unconfigured", { provider: credentialJob.provider ?? null });
				return { outcome: "policy", reason: "provider-unconfigured", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}


		// A pending event remains coalescible through the free gates. Claim at the credential boundary, never at
		// queue pickup: a job paused or waiting for its folder has not begun executing (#911).
		if (job.localEvent) {
			if (!deps.claimLocalEvent) return { outcome: "policy", reason: "local-event-unavailable", budgetReserved: false };
			const admitted = await deps.claimLocalEvent();
			if (admitted?.newer) throw new NewerReleaseHold("the triggers file");
			if (admitted?.ok !== true) return admitted;
		}

		// Access-only handoff is prepared after local determinate gates and before any paid work.
		let subscriptionAuth = [];
		// Another agent works on its plan alone and is told to take no paid credits, so nothing of it is a dollar (issue #1843).
		const notionalOf = () => (others ? new Set([job.provider]) : notionalSnapshotProviders(subscriptionAuth));
		if (prepareSubscriptionAuth) {
			// These are host facts, never a queued switch. Existing images keep the
			// full lifetime guarantee because their request guard still needs five minutes.
			const renewable = ["local", "podman"].includes(venueName) && deps.activityLimits != null
				&& typeof deps.requestStop === "function" && typeof deps.extendSubscriptionAuth === "function"
				&& (typeof deps.tokenExpiresAt !== "function" || typeof deps.refreshForgeToken === "function")
				&& [IDLE_WATCH_CAPABILITY, CREDENTIAL_REFRESH_CAPABILITY, SUBSCRIPTION_LEASE_CAPABILITY].every((cap) => (img.capabilities ?? []).includes(cap));
			const preparedAuth = await prepareSubscriptionAuth(job, { renewable });
			if (!preparedAuth.ok) {
				if (preparedAuth.wait) throw new SubscriptionWait(preparedAuth);
				if (preparedAuth.unavailable) {
					// Issue #1172: `job_failed` logs this message alone, so it names which answer it was: the usage read's
					// branch (`why`) or the answer's own reason. Tokens only, so no adapter text reaches the log; the record's
					// reason stays `container-never-started`.
					const token = (value) => typeof value === "string" && RECORD_REASON_RE.test(value);
					const why = token(preparedAuth.why) ? ` (usage: ${preparedAuth.why})` : token(preparedAuth.reason) ? ` (${preparedAuth.reason})` : "";
					throw new InfraRetry(`subscription authentication unavailable${why}`, { fault: "provider", reason: "container-never-started", budgetReserved: false });
				}
				return { outcome: "policy", reason: preparedAuth.reason ?? "subscription-quota", exitCode: null, budgetReserved: false };
			}
			subscriptionAuth = preparedAuth.snapshots;
			if (preparedAuth.credit) {
				if (planCredits === null || subscriptionAuth.length > 0) throw new Error("a run on the credit that comes with a plan has nothing to count it with, or a second payer");
				creditSpend = makeCreditSpend({ credits: planCredits, hold: randomUUID(), job, login: preparedAuth.credit, log });
			}
		}

		// REQ-EGRESS-ALLOWLIST. The egress policy this deployment claims must be able to serve this job
		// BEFORE the job costs anything. It is one `docker inspect` when the policy is armed and ZERO spawns
		// when it is not, so a deployment without one pays nothing at all.
		//
		// PLACEMENT, and it is the same ladder the image preflight sits at the top of. A missing proxy blocks
		// EVERY job of EVERY kind on this host -- like a missing image -- and unlike a missing image it blocks
		// them EXPENSIVELY: the container starts, the provider is unreachable, the runner exits 1, exit 1 is
		// the retryable class, `attempts: 2`, and `releaseBudget` refunds only `container-never-started` --
		// this container started. So each such job spends two job-count slots and buys nothing with either,
		// and a cron-driven deployment empties its daily cap before anyone reads the first failure. That cost
		// is what makes this a pre-spend gate rather than a doc: measured at three provider attempts,
		// `Request timed out.`, exit 1, ~40 seconds, zero tokens (docs/egress.md).
		//
		// A RETURN, never a throw (CONST-RETRY-INFRA-ONLY): retrying never makes an absent proxy appear.
		const egress = await egressPreflight(job);
		// Issue #918: the proxy runs, and was started before it could carry a grant (its private folder or this runtime's
		// grant folder is not mounted). Free and determinate, so refused here rather than at the grant's read back.
		if (Array.isArray(egress?.privateMissing) && egress.privateMissing.length > 0 && privateGrant.length > 0) {
			await comment(job, PRIVATE_ENDPOINT_COMMENTS["private-endpoint-proxy-outdated"]);
			log("refused_private_endpoint_proxy_outdated", { proxy: egress.proxy ?? null });
			return { outcome: "policy", reason: "private-endpoint-proxy-outdated", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}
		// Issue #1416: the proxy's rules ask a helper from before them, which refuses every request, the provider's among them.
		if (egress?.helperOutdated) {
			await comment(job, EGRESS_LISTS_COMMENTS["egress-helper-outdated"]);
			log("refused_egress_helper_outdated", { proxy: egress.proxy ?? null });
			return { outcome: "policy", reason: "egress-helper-outdated", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}
		// Issue #1416: the proxy runs and does not hold this job's lists, or everyone's blocks. Never run as if it did.
		if (egress?.listsUnheld) {
			await comment(job, EGRESS_LISTS_COMMENTS["egress-lists-unenforced"]);
			log("refused_egress_lists_unenforced", { proxy: egress.proxy ?? null, why: egress.listsUnheld });
			return { outcome: "policy", reason: "egress-lists-unenforced", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}
		if (egress.proxyMissing || egress.proxyStopped) {
			const proxy = egress.proxyMissing ?? egress.proxyStopped;
			const state = egress.proxyMissing ? "is not on this host" : "is not running";
			await comment(job, `Refused: this deployment runs jobs behind an egress policy and its allowlist proxy "${proxy}" ${state}, so the job could not reach the provider and would burn its budget slot proving it. ${egressProxyFix(resolveBackendName(job, blessedBackends[0]), proxy)}, or set PI_EGRESS=0 to run without an egress policy. Not run.`);
			// The proxy's NAME is operator-authored deployment config, never payload -- the same PII class as
			// the image ref on the refusal above.
			log(egress.proxyMissing ? "refused_egress_proxy_missing" : "refused_egress_proxy_stopped", { proxy });
			return {
				outcome: "policy",
				reason: egress.proxyMissing ? "egress-proxy-missing" : "egress-proxy-stopped",
				exitCode: null,
				turns: null,
				tokens: null,
				provider: job.provider ?? null,
				model: job.model ?? null,
				budgetReserved: false, // refused before reserveBudget, so no job-count slot was consumed
			};
		}
		if (egress.unavailable && egress.keeper) {
			// Issue #458: the podman venue on Podman 4.x, proxy up, its rootless network keeper not holding. INFRA, not a
			// refusal: the keeper is one `systemctl --user` away, and a retry after it holds runs the job. Pre-reserve, so
			// nothing is refunded. Its OWN reason token (PR #463 round 2), so the run record, the failure hook and the
			// terminal comment can name the keeper rather than a generic never-started container; the full sentence rides
			// the error message and is logged whole here, where `job_failed` cuts it at 120 characters.
			// Issue #476: a keeper whose only fault is its age is HELD for, not failed on. `makeProcessor` moves the job to
			// the delayed set until the keeper is old enough, without an attempt, and names a crash loop if it keeps
			// restarting; a path that does not know the hold still retries it, since it is an `InfraRetry`.
			if (egress.young) throw new NetnsKeeperYoungHold(egress.keeper, { reason: NETNS_KEEPER_NOT_HOLDING, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false, young: egress.young, remedy: egress.remedy ?? null });
			log("egress_keeper_not_holding", { proxy: egress.unavailable, reason: egress.keeper });
			throw Object.assign(new InfraRetry(egress.keeper, { reason: NETNS_KEEPER_NOT_HOLDING, provider: job.provider ?? null, model: job.model ?? null }), { keeperProblem: egress.problem ?? null, keeperRemedy: egress.remedy ?? null });
		}
		if (egress.unavailable) {
			// The daemon did not answer, so this is indeterminate rather than a refusal -- the same
			// determinate/indeterminate split the image preflight draws one gate up, and thrown for the same
			// reason. Pre-reserve, so the refund below is a no-op and still honest if this gate ever moves.
			// With a proxy STATE (issue #453, gate round 3): the daemon answered and the proxy is on its way somewhere
			// (restarting, created, ...), so the words name the proxy and its state rather than blaming the runtime.
			const said = typeof egress.state === "string" ? `egress proxy "${egress.unavailable}" is ${egress.state}, not running; the job is retried once, then failed` : runtimeUnavailable(resolveBackendName(job, blessedBackends[0]), "egress preflight");
			throw new InfraRetry(said, { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
		}

		// REQ-RESUMABLE-SESSION's one fail-CLOSED case. Everything else in that feature fails OPEN and
		// NAMES itself -- absent, expired, too-large, unparseable, locked, promote-failed -- because a cold
		// start is a correct run. This one cannot be: with no `sessionsDir`, resolveSession returns null
		// (session-store.mjs), so nothing is staged, no /session is mounted, the transcript dies with the
		// container, and the NEXT job on that key cold-starts too. The job would exit 0 and look like the
		// feature worked. That is an operator who believes a disclosure is on while it is off, with a green
		// run to confirm the belief -- the inversion validatePackagesFlag's comment describes one flag over,
		// arriving from the other direction.
		//
		// PLACEMENT IS THE POINT. Free, determinate, credential-less and I/O-less -- the answer is two
		// values already in hand -- so it belongs among the free policy refusals and strictly before
		// anything that spends: before the mint (no credential is needed to know the answer, so none is
		// created only to be discarded), before the branch check's API call, before prepareWorkspace's
		// clone, before checkTokenCap's read and before reserveBudget's INCR -- hence `budgetReserved:
		// false`. It sits AFTER the image preflight for the reporting reason the token-cap comment below
		// already states: a missing image blocks EVERY job of EVERY kind on this host, so it is the one an
		// operator must fix first either way, while this blocks only the triggers that armed the flag.
		//
		// Strict `=== true`, the same test prepare-github.mjs uses to decide whether to resolve a session at
		// all, so the gate and the feature cannot disagree about what "armed" means. Kind-agnostic on
		// purpose: only forge jobs can arm the flag today (triggers.mjs refuses it on cron, and a CLI or
		// chained job has no trigger entry that could set it), but a gate written as an enumeration of kinds
		// is a gate the next kind skips silently.
		// A reply that reached this job WITHOUT the trigger phrase (issue #625) was routed only because the forge said the
		// issue carries the parked marker, and anyone who may label an issue can set that. The truth is the key's `parked`
		// mark beside its transcript, and it is free to read, so it is asked here, before the mint and before any spend.
		// Without it the reply is ordinary conversation on an issue: refused, silently (no comment, since the person was
		// talking to people), and the stale marker is cleared so the next comment is not routed here again.
		if (job.fork !== undefined) {
			try { validateFork(job.fork); } catch { return await forkRefusal("fork-request-invalid"); }
			if (job.kind === "local" || job.target?.type !== "issue" || job.command || job.replica !== undefined || job.replicas !== undefined) return await forkRefusal("fork-target-unsupported");
			const venue = resolveBackendName(job, blessedBackends[0]);
			if (venue === "openshell") return await forkRefusal("openshell-fork-unsupported");
			if (job.awaitInput === true) return await forkRefusal("fork-await-input-unsupported");
			if (!isRecovery && !forkStore) return await forkRefusal("fork-source-store-unset");
			const policy = await checkForkPolicy(job);
			if (policy?.ok !== true) return await forkRefusal(policy?.refused ?? "fork-policy-unavailable");
			const expected = job.forkReserveMicros;
			if (expected !== null && (!Number.isSafeInteger(expected) || expected < 0)) return await forkRefusal("fork-request-invalid");
			// The reservation the job will take (reserveVerdict, the reserve step's own rule): one that reserves nothing
			// (zero-rated, or every route notional, issue #1008) never exceeds what the person confirmed. Nor does one on the credit of its
			// login's plan (issue #1606): no dollar window holds it, its limit is the one the person confirmed, and that credit's own setting
			// said that it is for such work.
			if (expected !== null && creditSpend === null && reserveVerdict(job, { notional: notionalOf(), modelEndpoints, builtinModel }).reserve === "cap" && (expected === 0 || !Number.isSafeInteger(job.maxCostMicros) || job.maxCostMicros > expected)) return await forkRefusal("fork-reservation-changed");
			const sourceKey = sessionKeyFor({ ...job, fork: undefined });
			if (sourceKey !== job.fork.rootKey) return await forkRefusal("fork-source-target-mismatch");
			// A recovery continues THIS fork's checkpoint; selecting the parent's original point again loses its work.
			if (!isRecovery) {
				forkSource = await forkStore.readPoint({ runId: job.fork.fromJob, sourceDigest: job.fork.sourceDigest, entryId: job.fork.fromEntry, position: job.fork.position });
				if (forkSource?.unavailable) throw new InfraRetry("the fork source could not be read just now", { reason: "container-never-started", budgetReserved: false });
				if (!forkSource?.ok) return await forkRefusal(forkSource?.refused ?? "fork-source-unavailable");
				if (forkSource.manifest.sessionKey !== sourceKey) return await forkRefusal("fork-source-target-mismatch");
				if (forkSource.manifest.piVersion !== piVersion) return await forkRefusal("fork-source-pi-version-mismatch");
				if (forkSource.manifest.venue !== venue) return await forkRefusal("fork-source-venue-mismatch");
				if (hostName && forkSource.manifest.host !== normalizeHost(hostName)) return await forkRefusal("fork-source-host-mismatch");
			}
		}
		// A managed fork's level is a person's choice for one frozen model, checked strictly (issue #648). Since issue #1409 a
		// job without `fork` carries its trigger's `run.thinkingLevel`, which is a request: each model it runs on takes pi's
		// nearest level, in the runner, so a fallback that lacks it never refuses the job here. Only a value outside pi's
		// seven is refused, before spend; the loader never writes one, so such a job was made by hand or by a corrupt store.
		if (job.thinkingLevel !== undefined && job.fork !== undefined && (!FORK_THINKING_LEVELS.includes(job.thinkingLevel) || !(await checkThinking(job)))) return await forkRefusal("thinking-level-unsupported");
		if (job.thinkingLevel !== undefined && job.fork === undefined && !FORK_THINKING_LEVELS.includes(job.thinkingLevel)) {
			await comment(job, THINKING_LEVEL_INVALID_COMMENT);
			log("refused_thinking_level_invalid", { kind: job.kind ?? null });
			return { outcome: "policy", reason: "thinking-level-unsupported", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		// A pull request's session is named by its head branch, which only the forge knows, so a reply to one is asked again
		// after the mint (`replyHeadCheck`, issue #1359). A command takes no session, so it goes on with none, and neither does a
		// comment automation that does not set `run.resume`: the item's session is found by its branch alone, so another automation's
		// run that waits there would read as this one's, and the job would start afresh beside it. One that decided an
		// approval is bound to that request's own session already, and is held to it after the prepare.
		const onPull = job.target?.type === "pull_request";
		const replyHeadCheck = job.parkedReply === true && onPull && !deps.approvalRequest && job.resume === true && job.command === undefined && typeof resolvePullRequestHead === "function";
		if (job.parkedReply === true && !replyHeadCheck && !(onPull && deps.approvalRequest) && (job.command !== undefined || job.resume !== true || !isParked(job))) {
			// With the phrase a person spoke to pi while the automation is switched off, so they hear why nothing came of it, and
			// the marker stays: the comment did not come by it, and a question asked afresh may still be open.
			if (phrasedReply(job)) return await switchedOffRefusal();
			log("refused_not_parked", { kind: job.kind ?? null });
			await parkedLabel(job, false);
			return { outcome: "policy", reason: "not-parked", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		if (job.resume === true && !sessionsDir) {
			await comment(job, REFUSAL_COMMENTS["sessions-dir-unset"]);
			// The variable NAME, never a value: there is no path to print here (its absence IS the refusal),
			// and the store's path is the one setting SECURITY.md calls a PII store. `kind` is host-assigned,
			// the same PII class as the `repo` on the branch refusal below.
			log("refused_sessions_dir_unset", { kind: job.kind ?? null });
			// exitCode/turns/tokens null and budgetReserved false: refused pre-container AND pre-reserve,
			// exactly as the image refusals above. RETURNED, not thrown: an unset environment variable is
			// determinate, and no number of retries sets it (CONST-RETRY-INFRA-ONLY).
			return { outcome: "policy", reason: "sessions-dir-unset", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		// Issue #645, durable runs: `run.recover`'s free refusals, here beside run.resume's and for its reasons. Free (a
		// value in hand, a Valkey GET, a manifest read off this host's disk), determinate, and strictly before the mint,
		// the clone, the token-cap read and every reserve (CONST-BUDGET-BEFORE-TOKENS).
		//
		// The store's absence is run.resume's one fail-CLOSED case again: without a checkpoint store nothing is kept, a
		// lost run is retried from scratch, and the job still looks protected. A wiring that has a store but not the
		// rest of the machinery (a ledger, the pointer read, the enqueuer) is a defect of this build, not of the operator's
		// settings, so it is a config refusal: refunded, `doctor`-pointed, never run half-armed.
		if (armed && !workspaceCheckpointer) {
			await comment(job, RECOVERY_COMMENTS["recover-store-unset"]);
			log("refused_checkpoints_dir_unset", { kind: job.kind ?? null });
			return { outcome: "policy", reason: "recover-store-unset", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		if (armed && (!runBudgetLedger || typeof readCheckpointPointer !== "function" || typeof enqueueRecovery !== "function")) {
			throw configError("run.recover is armed, and this worker was built without the run budget ledger, the checkpoint pointer read or the recovery enqueuer");
		}
		if (isRecovery) {
			const n = durable.recovery;
			// SETTLED, first of all: the run (its base attempt or an earlier recovery) already wrote a completed or policy
			// record, so it reached its final outcome and there is nothing to continue. Silent, and cleans nothing (that
			// outcome cleaned up after itself). Asked BEFORE the pointer and the store, because those can disagree after a
			// cleanup that half failed (a store removal that failed beside a pointer delete that landed), and that
			// disagreement must never put a failure comment under a run that completed.
			// Only a record of THIS run settles it (issue #811). Ids come back (a lost queue, a hand redelivery) while records
			// stay for the retention window, so a `completed` record an older job left under the run's id would end this
			// recovery as superseded, silently, and the lost run would be neither continued nor reported. The recovery's data
			// carries the base run's creation time (`recoveryOfCreatedAt`, recovery-queue.mjs `recoveryDataOf`), and a record
			// whose time (`startedAt`, or `endedAt` with no start) is older than that, less `RECORD_CLOCK_SKEW_MS`, is
			// another job's and settles nothing. Only a time that PARSES is judged so: `whyNotThisJob` would take a record
			// with no readable time for another job's, but here that would run a run that may have completed, and paying
			// twice for a settled run is the worse mistake, so such a record still settles, as before. A recovery without
			// the field (queued by a build from before it) keeps the check without an age. Both sides are read, this host's
			// file and the fleet's copy, each held to the rule (`keep`), so a stale record on this host cannot hide the
			// settled one in the mirror; the answer is judged again, so a reader that ignores `keep` cannot settle the run
			// on a record that fails it. Every field read is in the record's stable core, so a newer release's record is
			// judged the same way.
			const since = Number.isSafeInteger(job.recoveryOfCreatedAt) && job.recoveryOfCreatedAt >= 0 ? job.recoveryOfCreatedAt : null;
			const settlesRun = (rec, id) => {
				if (!rec || typeof rec !== "object" || rec.jobId !== id || (rec.outcome !== "completed" && rec.outcome !== "policy")) return false;
				if (since === null) return true;
				const at = Date.parse(rec.startedAt ?? rec.endedAt ?? "");
				return !(Number.isFinite(at) && at < since - RECORD_CLOCK_SKEW_MS);
			};
			if (typeof readRecord === "function") {
				const ids = [runId, ...Array.from({ length: Number.isSafeInteger(n) && n > 1 ? Math.min(n, RECOVERY_CAP + 1) - 1 : 0 }, (_, k) => `${runId}.r${k + 1}`)];
				for (const id of ids) {
					let rec = null;
					try {
						rec = await readRecord(id, { keep: (record) => settlesRun(record, id) });
					} catch {
						rec = null;
					}
					if (settlesRun(rec, id)) {
						log("recovery_superseded", { n: Number.isSafeInteger(n) ? n : null, by: "record" });
						return { outcome: "policy", reason: RECOVERY_SUPERSEDED, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
					}
				}
			}
			// THE CAP: a run continued twice is not continued a third time, whatever its checkpoint holds.
			if (!Number.isSafeInteger(n) || n < 1 || n > RECOVERY_CAP) {
				await comment(job, RECOVERY_COMMENTS["recovery-cap"]);
				log("refused_recovery_cap", { n: Number.isSafeInteger(n) ? n : null, cap: RECOVERY_CAP });
				return { outcome: "policy", reason: "recovery-cap", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			// SUPERSEDED: the base run reached its final outcome after this recovery was queued (a completed or policy result
			// removes the pointer), so there is nothing left to continue. Silent: that outcome already said what it had to.
			// A read that THROWS is not an answer, so it is retried, never taken for "settled".
			let pointer;
			try {
				pointer = await readCheckpointPointer({ runId });
			} catch {
				throw new InfraRetry("the run's checkpoint pointer could not be read", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			// The pointer read answers null for "no pointer" AND for "Valkey did not answer in time" (run-checkpoint.mjs never
			// throws), so null alone must not decide: a silent refusal would drop a live run's continuation over a blip. A
			// run's final outcome removes its STORE ENTRY before its pointer (`endDurableRun`), so superseded is a missing
			// pointer AND a missing store. A missing pointer beside a store that is still there is ambiguous, and is
			// retried loudly rather than guessed either way (continuing could re-run a run that completed).
			if (pointer === null || pointer === undefined) {
				const still = await workspaceCheckpointer.readManifest(runId);
				if (still?.absent === true) {
					log("recovery_superseded", { n });
					return { outcome: "policy", reason: RECOVERY_SUPERSEDED, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
				}
				// A store a newer pi-dispatch wrote is one this build cannot judge either way: waited on like the read below.
				if (still?.newer === true) throw new NewerReleaseHold("the run's checkpoint");
				log("recovery_pointer_unread", { n });
				throw new InfraRetry("the run's checkpoint pointer is missing while its checkpoint is still there", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			// THE BASE STILL RUNNING HERE: its container may still be alive and spending, so this recovery must neither
			// settle its hold as crashed nor start a second agent on the same branch. It waits, without an attempt
			// (`RecoveryWaitHold`), until that container is gone. Asked of this host only: the recovery is queued to the
			// host the checkpoint is on, which is the host the base ran on.
			// THIS job is in that list too (the processor admits a job before it runs it), under the id the recovery queue
			// gave it (`<runId>.r<n>`, recovery-queue.mjs), so its own entry is excluded: without that every recovery would
			// find itself running and wait for ever.
			const ownId = `${runId}.r${n}`;
			const live = typeof runningJobs?.list === "function" ? runningJobs.list() : [];
			if (live.some((e) => typeof e?.id === "string" && e.id !== ownId && (e.id === runId || e.id.startsWith(`${runId}.r`)))) {
				log("recovery_waits_for_base", { n, delayMs: RECOVERY_WAIT_MS });
				throw new RecoveryWaitHold("the run this recovery continues is still running on this host", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false, waitMs: RECOVERY_WAIT_MS });
			}
			// SALVAGE, before the manifest is read: a crashed attempt whose job directory is still on this host (the worker
			// died, the directory did not) gets one last checkpoint taken from it (`kind: "salvage"`), so the recovery
			// continues from where the run really got to rather than from its last live checkpoint. The wiring's
			// (start.mjs); it never throws by contract, and is guarded anyway: a failed salvage leaves the last committed
			// checkpoint, which is still a correct place to continue from.
			if (typeof salvageCheckpoint === "function") {
				const salvaged = await Promise.resolve()
					.then(() => salvageCheckpoint({ runId, pointer, attempt: pointer.attempt, ...(job.modelSelection ? { modelSelection: job.modelSelectionRecovery ?? { invalid: true } } : {}) }))
					.catch(() => ({ skipped: "error" }));
				log("recovery_salvage", Number.isSafeInteger(salvaged?.seq) ? { seq: salvaged.seq } : { skipped: typeof salvaged?.skipped === "string" ? salvaged.skipped.slice(0, 40) : "unknown" });
			}
			// THE CHECKPOINT, judged before anything spends: valid (readManifest hashes the transcript against its
			// manifest), taken on THIS host, by THIS image's pi version, in THIS job's venue. A transcript from another pi
			// may hold tool-call arguments the current schema refuses (the run.resume rule), and a checkpoint from another
			// venue was quiesced under another runtime's pause.
			const read = await workspaceCheckpointer.readManifest(runId);
			// Issue #761: a checkpoint a newer pi-dispatch wrote is not an absent one. Refused here, the run's final outcome
			// would remove its store and its pointer (`endDurableRun`) and a host upgraded again could never continue it; so
			// the recovery WAITS (`newer-release`, index.mjs) for a worker that reads the checkpoint, without spending its one
			// attempt (the never-started conversion in `runJobInner` takes only `container-never-started`, which this is
			// not), with no comment and no record, and with the store, the pointer and the job directory left in place. What
			// bounds the wait is the host-lost sweep's hard maximum (recovery-queue.mjs, `RECOVERY_MAX_WAIT_MS`).
			if (read?.newer === true) throw new NewerReleaseHold("the run's checkpoint");
			const m = read?.ok === true ? read.manifest : null;
			const venue = resolveBackendName(job, blessedBackends[0]);
			const why = m === null ? (read?.absent ? "absent" : "invalid") : typeof hostName === "string" && hostName !== "" && m.host !== normalizeHost(hostName) ? "host" : piVersion === null || m.piVersion !== piVersion ? "pi-version" : m.venue !== venue ? "venue" : (m.provider !== job.provider || m.model !== job.model) ? "model" : null;
			if (why !== null) {
				await comment(job, RECOVERY_COMMENTS["recovery-checkpoint-absent"]);
				// `why` is a fixed token, and `invalid`'s detail is the store's own fixed reason (`field:seq`, `transcript-mismatch`).
				log("refused_recovery_checkpoint_absent", { n, why, ...(why === "invalid" && typeof read?.reason === "string" ? { detail: read.reason.slice(0, 40) } : {}) });
				return { outcome: "policy", reason: "recovery-checkpoint-absent", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			if (job.modelSelection) {
				const binding = read.modelSelection;
				if (binding?.newer) throw new NewerReleaseHold("the checkpoint model binding");
				if (binding?.unavailable) throw new InfraRetry("the checkpoint model binding could not be read", { reason: "container-never-started", budgetReserved: false });
				if (!job.modelSelectionRecovery || !binding || binding.invalid || ["ref", "billing", "binding"].some((key) => binding[key] !== job.modelSelectionRecovery[key])) return { outcome: "policy", reason: "model-selection-continuation-unavailable", provider: job.provider, model: job.model, budgetReserved: false };
			}
			manifest = m;
			transcriptPath = read.transcriptPath;
		}

		// REQ-PER-TRIGGER-SKILLS. A trigger that named a skills directory the worker cannot see would run
		// its flow WITHOUT the skills it was written against, produce a plausible report, and exit 0. Free
		// and determinate -- one lstat, no credential needed to know the answer -- so it belongs among the
		// free refusals and strictly before anything that spends: before the mint (no token is created only
		// to be discarded), before the clone, before the token-cap read and before reserveBudget
		// (CONST-BUDGET-BEFORE-TOKENS). Last among the free gates because it is the NARROWEST: a missing
		// image blocks every job on this host, an unset sessions dir blocks every armed trigger, a bad
		// skillsDir blocks one trigger.
		if (job.skillsDir && !isReadableDir(job.skillsDir)) {
			await comment(job, REFUSAL_COMMENTS["skills-dir-missing"]);
			// The FIELD name, never its value. `comment` posts publicly on the issue, so a host path here
			// would publish the operator's filesystem layout to anyone reading the thread; the log line is
			// the same restraint refused_sessions_dir_unset keeps.
			log("refused_skills_dir_missing", { kind: job.kind ?? null });
			return { outcome: "policy", reason: "skills-dir-missing", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		// Issue #796: a canary's refusals, free and determinate like the one above, so before the mint and everything after it. The registry read is free too; one that cannot
		// be asked is infrastructure and retries (CONST-RETRY-INFRA-ONLY), since the same job can succeed. The ladder's narrowest gate, so it asks the network last.
		let canaryPlan = null;
		if (job.packageCanary !== undefined) {
			if (!deps.packageCanary) return { outcome: "policy", reason: "package-canary-invalid", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			try {
				canaryPlan = await deps.packageCanary.check(job);
			} catch {
				throw new InfraRetry("the registry could not be asked about the canary's version", { reason: "container-never-started", budgetReserved: false, provider: job.provider ?? null, model: job.model ?? null });
			}
			if (canaryPlan.refused) {
				log("refused_package_canary", { reason: canaryPlan.refused });
				return { outcome: "policy", reason: canaryPlan.refused, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			}
		}

		// REQ-MCP-OPERATOR-SERVERS. A trigger that named MCP servers its job cannot use would run its flow without them,
		// or hand a server the job's own credentials, or open a connection the egress proxy refuses at its first call:
		// each a plausible report and a clean exit. One read of the overlay's mcp.json, no credential and no network, so
		// it sits with the free refusals before the secrets resolver (the one gate that spawns) and before anything that
		// spends (CONST-BUDGET-BEFORE-TOKENS). Its answer carries the per-job document prepare writes, so the servers the
		// job connects are exactly the ones this passed.
		// Issue #1876: the one look at the proxy before it, of a job whose project reaches any site and only where that is not known yet.
		const proxyUnread = job.mcp !== undefined && (await proveAnySite(job)) === true;
		const mcpChecked = checkMcp(job);
		if (proxyUnread && mcpChecked.refused !== undefined && checkMcp(job, { proved: true }).refused === undefined) {
			// Any site opens every server it names, a package runner's registry too, so only the proxy's silence refuses it, and a policy refusal is
			// never tried again. One that any site doesn't open either (another port, an address, a blocked name) is refused for good at once.
			throw new InfraRetry("the egress proxy did not say whether it gives this job any site, which the check of its MCP servers needs", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
		}
		if (mcpChecked.unavailable) {
			throw new InfraRetry(`an overlay file the MCP check reads (mcp.json, models.json or egress-allowlist.conf) could not be read just now (${mcpChecked.unavailable})`, { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
		}
		if (mcpChecked.refused) {
			// The server NAME is the operator's own configuration, the same class as the image ref on the image refusal.
			// `why` can name an internal host or a variable (never a value, a url's path or its query), so it goes to the
			// worker's log and the public comment says only which rule refused.
			await comment(job, mcpRefusalComment(mcpChecked.refused, mcpChecked.name));
			log("refused_mcp", { kind: job.kind ?? null, reason: mcpChecked.refused, server: mcpChecked.name ?? null, why: mcpChecked.why });
			return { outcome: "policy", reason: mcpChecked.refused, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}
		// Issue #1264 (REQ-MCP-HOST-SIGN-IN): the access token of each server this job names that its host signs in to, asked here
		// because it costs nothing and a job without one would start, spend, and fail at its first call. A sign-in only a person can
		// mend is refused; one another host keeps waits for that host; a vendor that does not answer is retried, and said once no try is left.
		const mcpSignIn = mcpChecked.signIn ?? [];
		let mcpHeld = [];
		if (mcpSignIn.length > 0) {
			const refuse = async (reason, name, why) => {
				await comment(job, mcpRefusalComment(reason, name));
				log("refused_mcp", { kind: job.kind ?? null, reason, server: name, why });
				return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			};
			if (!["local", "podman"].includes(venueName)) return refuse("mcp-sign-in-venue", mcpSignIn[0], `the ${venueName} venue has no folder through which a running job's token is renewed`);
			if (keepsMcpSignIn(mcpChecked.signInHost) !== true) {
				if (bundleProfileDeferrable !== true) return refuse("mcp-sign-in-other-host", mcpSignIn[0], `its sign-in is kept on ${mcpChecked.signInHost}, and only this host takes this job`);
				log("mcp_sign_in_deferred", { kind: job.kind ?? null, server: mcpSignIn[0], host: mcpChecked.signInHost });
				throw new McpSignInHold("another host keeps the sign-in to a server this job names", { reason: "mcp-sign-in-other-host", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
			}
			// mcp.json gained the sign-in between the image's gate and the check above: asked again from the start.
			if (!(img.capabilities ?? []).includes(MCP_SIGN_IN_CAPABILITY)) throw new InfraRetry("the overlay's mcp.json changed during this pickup's checks", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
			// Held to the entries the job's document was made from: mcp.json can be edited between that read and this one, and a token must
			// never be handed over beside an address it was not granted for. Such a job is read again from the start.
			const read = await mcpGrants(mcpSignIn, { grants: mcpChecked.signInFor });
			if (read.refused) return refuse(read.refused, read.name, read.why);
			if (read.ok !== true) {
				if (read.unconfirmed === true && deps.lastTry === true) return refuse("mcp-sign-in-unconfirmed", read.name, `the vendor did not confirm a renewal (${read.unavailable}) at this job's last try`);
				throw new InfraRetry(`an MCP server's access token could not be read (${read.unavailable})`, { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
			}
			mcpHeld = read.grants;
		}

		// PROJECT SECRET BUNDLES, the free half (issue #704, REQ-TRIGGER-SECRETS, DES-PROJECT-SECRET-BUNDLES). WHICH jobs
		// get their project's bundle is decided here, before the mint, the clone and every reserve, from one cached read
		// of the triggers file and the host's declarations: no spawn, no network (CONST-BUDGET-BEFORE-TOKENS). The read
		// itself comes after the run.secrets resolver and, like it, before the mint, except for a pull request that needs
		// the fork check: that one needs the forge and the job's token, so its read follows the mint (below).
		//
		// TRIGGER-MADE JOBS ONLY, and the predicate is the portfolio gate's: a chained `/outbox` child and every manual
		// run (`pi-dispatch run`, `/dispatch run`, `dispatch_run`) hold none, each recorded as `bundleSkipped`. The
		// operator's grant was to the triggers they reviewed, not to what a job queues next or what a model asks for
		// (outbox.mjs keeps `run.secrets` off children for the same reason). Chained is asked first: a child may carry
		// its parent's trigger context, and it must never read as manual. A trigger's `run.secretBundle: false` is
		// `opted-out`, read from the live file rather than the job data (triggers-file.mjs says why).
		//
		// Every refusal RETURNS (CONST-RETRY-INFRA-ONLY): an undeclared or doubly declared profile, a resumed job
		// (`run.resume` would replay a transcript that may hold an echoed value into every later job on its key, the
		// rule that refuses `run.secrets` beside it at load, which cannot be applied at load here because the file
		// cannot know a job's project), and a trigger the file no longer holds. A file that has never been read and
		// validated in this process RETRIES a job with a project (the finder answers from its last good read otherwise),
		// and a profile this host lacks is DEFERRED on a multi-host worker's shared queue, the never-fits gate's rule,
		// since another host may serve it. A venue's refusal of the bundle itself comes with the read (`readBundle`).
		const bundleChained = job.parentJobId !== undefined || job.chainDepth !== undefined;
		const bundleManual = job.trigger === undefined || job.trigger === null;
		let bundleBinding = null;
		const bundleFound = await Promise.resolve()
			.then(() => findSecretBundle(job, { project: pickupProject }))
			.catch(() => ({ unreadable: "read-error", transient: true }));
		if (bundleFound?.unreadable !== undefined) {
			// Never a good read in this process, and the job has a project: which bundle it would hold is unknown. RETRIED,
			// never refused (a refused webhook delivery is gone, and the fix is the operator's next save) and never run
			// without (the silent no-op). A chained or manual job could hold none whatever the file says, so it runs.
			if (!bundleChained && !bundleManual) {
				// The errno or our own word (`invalid`), never a path or file text.
				log("secret_bundles_unreadable", { kind: job.kind ?? null, why: String(bundleFound.unreadable).slice(0, 40) });
				throw new InfraRetry("the triggers file's secretBundles could not be read, and has not been in this process", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
		} else if (bundleFound && bundleFound.none !== true) {
			if (bundleChained) bundleFacts.bundleSkipped = "chained";
			else if (bundleManual) bundleFacts.bundleSkipped = "manual";
			else if (bundleFound.triggerChanged === true) {
				await comment(job, BUNDLE_COMMENTS["secret-bundle-trigger-changed"]);
				log("refused_secret_bundle_trigger_changed", { kind: job.kind ?? null, bundle: bundleFound.id });
				return { outcome: "policy", reason: "secret-bundle-trigger-changed", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			} else if (bundleFound.optedOut === true) bundleFacts.bundleSkipped = "opted-out";
			else {
				// Keyed on `resume` alone: a fresh-mode question (issue #917, `run.awaitInput` without `run.resume`) keeps no
				// transcript on host disk, so it holds a bundle like any other job.
				if (job.resume === true) {
					await comment(job, BUNDLE_COMMENTS["secret-bundle-resume"]);
					log("refused_secret_bundle_resume", { kind: job.kind ?? null, bundle: bundleFound.id });
					return { outcome: "policy", reason: "secret-bundle-resume", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
				}
				const looked = secretBundles.lookup(bundleFound.bundle.profile);
				if (looked?.ok !== true && bundleProfileDeferrable === true) {
					// A multi-host worker's SHARED queue: another host may declare the profile, and routing does not steer a
					// bundled job there (DES-PROJECT-SECRET-BUNDLES says why). So this host does not refuse a job it merely
					// cannot serve: it hands it back, the never-fits gate's deferral, without spending an attempt.
					log("secret_bundle_profile_deferred", { kind: job.kind ?? null, bundle: bundleFound.id, profile: bundleFound.bundle.profile, ambiguous: looked?.ambiguous !== undefined });
					throw new SecretBundleProfileHold("this host cannot serve the job's secret bundle profile; another host may", { reason: looked?.ambiguous !== undefined ? "secret-bundle-profile-ambiguous" : "secret-bundle-profile-unknown", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
				}
				if (looked?.ok !== true) {
					// The profile LABEL in the log only, and the bundle id: both operator config. The comment names neither,
					// the run.secrets refusals' restraint (the declared names would publish the operator's vault topology).
					const reason = looked?.ambiguous !== undefined ? "secret-bundle-profile-ambiguous" : "secret-bundle-profile-unknown";
					await comment(job, BUNDLE_COMMENTS[reason]);
					log(reason === "secret-bundle-profile-ambiguous" ? "refused_secret_bundle_profile_ambiguous" : "refused_secret_bundle_profile_unknown", { kind: job.kind ?? null, bundle: bundleFound.id, profile: bundleFound.bundle.profile });
					return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
				}
				// Issue #704 part 3: no venue refusal here any more. Part 2 refused a bundled job on both OpenShell venues at
				// this point, which was AHEAD of the fork check, so a fork's job that would have run without the bundle was
				// refused for it. The venue's own judgement of the bundle (`bundleGate`) now runs inside the read below,
				// which a fork's job never reaches.
				bundleBinding = { id: bundleFound.id, ...bundleFound.bundle };
			}
		}

		const bundleHeadCheck = bundleBinding !== null && job.target?.type === "pull_request" && bundleBinding.forkReviews !== true;
		// Judge declared delivery before a resolver runs. A fork may skip its bundle entirely, so only the
		// trigger's own files are judged until that fork check has answered. A retained workspace never decides
		// which values become files: the reviewed declarations do, on every attempt.
		const checkSecretFilePlan = async (binding) => {
			const explicit = job.secretFiles ?? {};
			const files = [...Object.keys(explicit), ...(binding?.files ?? []).filter((name) => !Object.hasOwn(explicit, name) && !Object.hasOwn(job.secrets ?? {}, name))];
			let reason = null;
			const endpointNames = new Set(Object.keys(binding?.endpoints ?? {}).map((name) => name.toLowerCase()));
			if (files.some((name) => !secretFileNameAllowed(name))) reason = "secret-file-name-invalid";
			else if (files.some((name) => endpointNames.has(name.toLowerCase()))) reason = "secret-file-endpoint-conflict";
			else if (!secretFileNamesDistinct(files)) reason = "secret-file-name-conflict";
			if (reason !== null) {
				await comment(job, REFUSAL_COMMENTS[reason]);
				log("refused_secret_file_delivery", { reason });
				return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			}
			if (files.length > 0 && !(img.capabilities ?? []).includes("secretFiles")) {
				const gate = CAPABILITY_GATES.find((row) => row.token === "secretFiles");
				await comment(job, gate.comment(img.image ?? job.image ?? "selected image", "lacks file secret support"));
				log(gate.event, { image: img.image ?? job.image ?? null, declared: img.capabilities ?? [] });
				return { outcome: "policy", reason: gate.reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			}
			if (files.length > 0) {
				// A venue can reserve additional environment names of its own. A path variable must respect
				// that bound before resolution even though it never joins the venue's credential providers.
				const judged = await bundleGate(job, { fileNames: files, vars: null, endpoints: {}, capabilities: img.capabilities ?? [] });
				if (judged?.venueRefused && typeof judged.venueRefused.reason === "string") {
					const { reason, comment: text } = judged.venueRefused;
					await comment(job, typeof text === "string" && text !== "" ? text : VENUE_BUNDLE_REFUSED_COMMENT);
					log("refused_venue", { reason, ...(binding ? { bundle: binding.id } : {}) });
					return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
				}
				if (judged?.unavailable) throw new InfraRetry("the job's venue could not judge its file secret names", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			return null;
		};
		const filePlanRefusal = await checkSecretFilePlan(bundleHeadCheck ? null : bundleBinding);
		if (filePlanRefusal !== null) return filePlanRefusal;

		// REQ-TRIGGER-SECRETS. A trigger that named secret references the worker cannot resolve would run its
		// flow with those variables UNSET, get a 401 from whatever it was meant to reach, write a plausible
		// report about why the integration is down, and exit 0.
		//
		// PLACEMENT. Strictly before the mint below, the clone in prepareWorkspace, the token-cap read and
		// reserveBudget, so a refusal here costs nothing (CONST-BUDGET-BEFORE-TOKENS). But it is NOT one of the
		// "free, determinate, credential-less and I/O-less" gates above, and this comment must not claim it is:
		// resolving spawns a subprocess per reference against the operator's manager, which is none of those
		// four things. The precedent it actually follows is one gate LATER -- prepareWorkspace already performs
		// a full network clone before the budget is reserved. An I/O-bound pre-budget step is established here;
		// a free one it is not. It sits last among the pre-mint gates because it is both the narrowest and the
		// only one that can block, so every cheaper answer is already in hand when it runs.
		//
		// There is deliberately no cheap "would this resolve?" probe. The reference grammar belongs to the
		// resolver (#206, #209: the seam is a command), so this project has nothing it could validate short of
		// asking -- the same shape the branch-protection check takes, where the check IS the real call.
		//
		// Guarded by `secretsArmed` at the CALL SITE, not inside the resolver: an unflagged job must not reach
		// it under ANY wiring, and a guard that lives in the default is a guard an injected resolver skips.
		//
		// The load-time reserved names are asked again HERE, of the job itself, for the same reason (issue
		// #511). parseTriggers refuses them when the file loads, but a job does not always come from a file
		// this worker loaded: one queued before an upgrade widened the set, a cron job-scheduler template
		// stored in Valkey (schedules.mjs keeps `run.secrets` in it), or a receiver older than the worker all
		// carry `secrets` the current set would refuse, and buildContainerEnv would write every one of them.
		// The same set the loader uses, imported, so the two cannot drift, and checked before the resolver so
		// no wiring of it can skip the check.
		// Issue #997: but for a declared key the gate admitted above, the role model's own or, when the role model shares the
		// main provider, the main one, which the resolver then judges with the rest of the main provider's names. The same
		// for an answer draft's decision model and a grouping job's classifier since issue #1013.
		const secondaryCredentialNames = new Set((job.answerDraft && job.answerDecisionModel ? providerKeyCandidates(job.answerDecisionModel.provider) : job.questionGrouping && job.questionGroupModel ? providerKeyCandidates(job.questionGroupModel.provider) : job.watch && job.watchDecisionModel ? providerKeyCandidates(job.watchDecisionModel.provider) : job.dispatcherDecision && job.dispatcherDecisionModel ? providerKeyCandidates(job.dispatcherDecisionModel.provider) : []).filter((name) => name !== mainDeclared && name !== roleDeclared));
		const loadReserved = secretsArmed(job) ? [...Object.keys(job.secrets ?? {}), ...Object.keys(job.secretFiles ?? {})].find((name) => isReservedEnvName(name) || secondaryCredentialNames.has(name)) : undefined;
		// Issue #967: the declared main credential is the one name the resolver lifts out of its reserved set, and only when
		// it is asked to by name; the resolver checks the name against the same rule again. Without it the call is the one
		// it always was, so every job that declares nothing resolves exactly as before.
		let resolved = loadReserved !== undefined ? { reserved: loadReserved, atLoad: isReservedEnvName(loadReserved) } : secretsArmed(job) ? await resolveSecrets(job, mainDeclared !== null ? { mainCredential: mainDeclared } : {}) : { ok: true, secrets: {} };
		if (resolved?.ok === true) {
			const missingFile = Object.keys(job.secretFiles ?? {}).find((name) => typeof resolved.secretFiles?.[name] !== "string" || resolved.secretFiles[name] === "");
			if (missingFile !== undefined) resolved = { unresolved: missingFile, failure: "file-missing" };
		}

		if (resolved.profileUnknown) {
			await comment(job, REFUSAL_COMMENTS["secret-profile-unknown"]);
			// The operator's own profile LABEL, and never a path, a reference, or a byte the resolver printed.
			// `comment` posts publicly on the issue: a resolver path there publishes the operator's filesystem
			// layout, and the DECLARED profile names would publish their vault topology -- which is why the
			// message points at doctor for the list instead of enumerating it. The label itself is
			// operator-authored trigger config, the same class as the image ref the job-image refusals name.
			log("refused_secret_profile_unknown", { kind: job.kind ?? null, profile: resolved.profileUnknown });
			return { outcome: "policy", reason: "secret-profile-unknown", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		if (resolved.ambiguous) {
			// Two sources declared one profile name. Neither wins, deliberately: runtime-settings documents the
			// overlay's precedence as overlay > env, so inverting it here would leave two rules disagreeing about
			// what an overlay is, while honouring it would let a settings file -- which PI_SETTINGS_FILE can put
			// anywhere -- redirect a profile the operator wrote in .env. This project already refuses ambiguity
			// rather than resolving it (PI_EGRESS: "a typo must never leave you believing you have a policy you
			// do not"), and an operator who sees this fixes it in seconds.
			await comment(job, REFUSAL_COMMENTS["secret-profile-ambiguous"]);
			log("refused_secret_profile_ambiguous", { kind: job.kind ?? null, profile: resolved.ambiguous });
			return { outcome: "policy", reason: "secret-profile-ambiguous", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		// The run.secrets refusal of a reserved name, in one wording for the resolver's answer and for the declared main
		// credential's re-check below (issue #967), which refuses the same binding for the same reason.
		const reservedBindingComment = (name) => `Refused: this trigger's secret bindings include \`${name}\`, which is a variable this deployment already uses for the job's own credentials. Whichever of the two values reached the container, one of them would be silently ignored. Rename it in the triggers file. Not run.`;
		if (resolved.reserved !== undefined) {
			// A key the worker itself writes OR that pi reads for this job's provider, and one parseTriggers
			// could not have caught: which variables the provider uses depends on this job's resolved provider,
			// and PI_FORWARD_ENV is an operator env list. Both are deployment state, so this is the same
			// load-time / pre-spend split run.resume makes against PI_SESSIONS_DIR.
			//
			// TWO failures, opposite in direction, which is why the message names neither (issue #309):
			//   - the worker WRITES the name: buildContainerEnv assigns the provider credential and
			//     PI_FORWARD_ENV before this feature's values, so the trigger's value replaces the operator's
			//     and every job of that trigger spends the trigger author's key;
			//   - the worker does NOT write the name but pi READS it first: the OAuth token variable, and from
			//     the 0.99.1 pin the bearer ANTHROPIC_AUTH_TOKEN (issue #509), are deliberately never written
			//     (apiKeyVariable skips both), so a trigger binding one lands beside the operator's key and
			//     outranks it in pi's own precedence.
			// The old message asserted the first for both, which is exactly backwards for the second.
			// A name the triggers file itself would refuse at load (issue #511) reaches here only from a job
			// queued before that refusal, a stored cron scheduler template, or an older receiver, so it says that.
			await comment(
				job,
				resolved.atLoad
					? `Refused: this job's secret bindings include \`${resolved.reserved}\`, a name the triggers file refuses at load because this deployment writes it or pi reads it to configure a provider or itself. The job was queued before that refusal applied, by a stored cron schedule, or by an older receiver. Rename it in the triggers file. Not run.`
					: reservedBindingComment(resolved.reserved),
			);
			// The variable NAME only. It is the operator's own choice of name, not payload, and naming it is what
			// makes the refusal actionable -- but the REFERENCE behind it never appears.
			log("refused_secret_name_reserved", { kind: job.kind ?? null, name: resolved.reserved });
			return { outcome: "policy", reason: "secret-name-reserved", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		if (resolved.unresolved) {
			// DETERMINATE: the resolver said exit 2, printed nothing, overran the size cap, or returned a value
			// with a NUL in it. Retrying cannot change any of those, so this RETURNS (CONST-RETRY-INFRA-ONLY).
			const why = SECRET_FAILURES[resolved.failure] ?? "did not return a value";
			await comment(job, `Refused: this trigger declares secrets, and the resolver for \`${resolved.unresolved}\` ${why}. The job would have started with that variable unset, and an agent that gets a 401 writes a plausible report and exits 0. Run your profile's resolver by hand against that reference to see why: this comment carries neither the reference, nor the resolver's path, nor a byte of what it printed. Not run.`);
			// The variable NAME, never a value -- the restraint refused_sessions_dir_unset keeps, and the name is
			// the operator's own choice rather than payload. `failure` is OUR enum, `code` the script's small
			// integer exit, `stderrBytes` a COUNT: never the resolver's words.
			log("refused_secret_unresolved", { kind: job.kind ?? null, name: resolved.unresolved, failure: resolved.failure ?? null, code: resolved.code ?? null, stderrBytes: resolved.stderrBytes ?? 0 });
			return { outcome: "policy", reason: "secret-unresolved", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		if (resolved.unreachable) {
			// INDETERMINATE: exit 1 ("could not reach my manager"), an exit code we do not recognise, a spawn
			// fault, or a timeout. THROWS, so BullMQ retries per `attempts` -- the determinate/indeterminate split
			// the image and egress preflights already draw, decided here by the resolver's own exit code rather
			// than by matching its stderr, which image-preflight.mjs forbids for good reason. Folding this into
			// the refusal above would permanently burn a delivery over a twenty-second vault blip, and a webhook
			// does not redeliver itself. Nothing has spent: `budgetReserved` computes false in the catch below
			// because no ledger is held yet.
			log("secret_resolver_unreachable", { kind: job.kind ?? null, name: resolved.unreachable, failure: resolved.failure ?? null, code: resolved.code ?? null, stderrBytes: resolved.stderrBytes ?? 0 });
			throw new InfraRetry(`secret resolver could not answer for ${resolved.unreachable}`, { reason: "secret-resolver-unreachable", provider: job.provider ?? null, model: job.model ?? null });
		}
		// `let`: a project bundle's variables join it after the mint (below), under the trigger's own values.
		let secrets = resolved.secrets ?? {};
		// Issue #967: the declared main credential, asked again now that its value is in hand, and still before the mint, the
		// clone, the token-cap read and every reserve. The pickup's answer was the declared NAME; this one is the value: an
		// empty or missing one refuses (`provider-unconfigured`), and the host's key is never asked to stand in. A provider
		// bound to a subscription since the pickup (the subscription service answers managed, or the access snapshot taken
		// in between covers it) now owns its credentials, so the binding is the reserved name it was before this feature
		// (`secret-name-reserved`). The resolver refuses an empty value as `secret-unresolved` on its own, so the first
		// refusal is the backstop for a resolver seam that did not.
		// Issue #997: the declared role credential is asked again the same way, as the job the gate was asked as.
		for (const [declaredJob, declared] of [[job, mainDeclared], [roleJob, roleDeclared]]) {
			if (declared === null) continue;
			const recheck = await checkProviderCredential(declaredJob, { modelEndpoints, secrets });
			if (recheck.unavailable) {
				log("provider_credential_unavailable", { provider: declaredJob.provider ?? null, reason: typeof recheck.unavailable === "string" ? recheck.unavailable : recheck.reason ?? null });
				throw new InfraRetry("the provider credential could not be decided", { fault: "provider", reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			if (recheck.managed || subscriptionAuth.some((snapshot) => snapshot.provider === declaredJob.provider)) {
				await comment(job, reservedBindingComment(declared));
				log("refused_secret_name_reserved", { kind: job.kind ?? null, name: declared });
				return { outcome: "policy", reason: "secret-name-reserved", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			if (recheck.ok !== true || recheck.declared !== declared) {
				await comment(job, `Refused: this deployment has no usable credential for the "${declaredJob.provider}" provider, so no container was started and nothing was spent. Ask the operator to run \`pi-dispatch doctor\`. Not run.`);
				log("refused_provider_unconfigured", { provider: declaredJob.provider ?? null, name: declared });
				return { outcome: "policy", reason: "provider-unconfigured", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}
		// Auxiliary providers may use declared run secrets as well as host credentials. Probe after the free
		// resolver and before any mint, clone or reservation, so missing panel credentials cannot burn a job.
		for (const { provider, model } of credentialRoutes(job).auxiliary) {
			const credential = await checkProviderCredential({ ...job, provider, model }, { modelEndpoints, secrets });
			if (credential.unavailable) throw new InfraRetry("auxiliary provider credentials could not be read", { fault: "provider", reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
			// Issue #999: an auxiliary provider is held to the main provider's rule, so its declared API key is refused when
			// the provider is bound to a subscription here (the service answers managed, or the access snapshot taken since
			// the pickup covers it), as the main re-check above refuses it: the snapshot would replace the key, silently.
			const declared = declaredProviderKey({ ...job, provider, model });
			if (declared !== null && (credential.managed === true || subscriptionAuth.some((snapshot) => snapshot.provider === provider))) {
				await comment(job, reservedBindingComment(declared));
				log("refused_secret_name_reserved", { kind: job.kind ?? null, name: declared });
				return { outcome: "policy", reason: "secret-name-reserved", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			signedOutOrGoOn(credential, { ...job, provider, model });
			if (!credential.ok) {
				await comment(job, `Refused: the auxiliary provider ${provider} has no usable credentials. Configure its host authentication or a declared run secret. Not run.`);
				return { outcome: "policy", reason: "provider-unconfigured", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			}
			// Issue #1029: the declared auxiliary key is that model's only credential from here on (`buildContainerEnv` writes it
			// and reads no host key for the provider), so it is said like the main and the role model's, names only. A name
			// PI_FORWARD_ENV claims never gets here: the resolver above refused it as reserved (`reservedAuxiliaryNames`).
			if (declared !== null) log("provider_credential_declared", { provider, name: declared });
		}
		// Issue #1002: a random pool's run secret that is another candidate's API key stays out of this draw's container
		// (`withheldPoolKeys`). A subscription draw would otherwise hold the API candidate's key as a plain variable that
		// any tool can spend outside the cost meter. Issue #1030: a fallback's key, and the walk's primary's, the same way,
		// out of every failover attempt whose own and auxiliary providers do not read it, the attempt on that model keeping
		// it. The primary is a dep (`failoverPrimary`, from the pickup that ran the walk), since a fallback's attempt's job
		// no longer names it. Taken out here, after every credential gate has judged the values and before the venue or the
		// container builder sees them, and the bundle merge below withholds the same kind of name from the bundle's values,
		// so nothing downstream can hand one on. Still resolved, so a broken reference refuses every draw and every attempt
		// alike, as before. Names only in the log, never a value.
		const withheld = withheldPoolKeys(job, secrets, { failoverPrimary: deps.failoverPrimary ?? null });
		if (withheld.length > 0) {
			secrets = Object.fromEntries(Object.entries(secrets).filter(([name]) => !withheld.includes(name)));
			log("run_secret_withheld", { provider: job.provider ?? null, names: withheld });
		}
		let secretFiles = resolved.secretFiles ?? {};
		if (Object.keys(secretFiles).length > 0) bundleFacts.secretFiles = Object.keys(secretFiles).sort();
		// Issue #704 part 3: the bundle's `{ endpoints, plain }` split, for the venue (null: no bundle reached this job).
		let bundleKeys = null;

		// Issue #704 part 3: the venue's answer, the same handling for both of its asks below. A refusal RETURNS with the
		// venue's fixed sentence (its log names the variable and host, never the comment); a source it could not read
		// RETRIES, as the observation preflight's does.
		// The hosts this job's OWN credentials are sent to beyond the forge's (issue #704 part 3, review round 1, H2), which a
		// bundle endpoint may not claim on a venue that binds one provider per host: the composed `baseUrl` of every model
		// the job may call (the overlay's models.json over pi's catalog, `outputCapView`, the composition the output cap and
		// the zero-rated check read), every declared model endpoint's host (keyed or not: the simple rule), and every
		// HTTP MCP server's host (its headers may carry a run.secrets value). A model whose baseUrl cannot be composed adds
		// nothing, and is said so in DES-OPENSHELL-VENUE.
		const credentialHosts = () => {
			const hosts = new Set();
			const add = (url) => {
				try {
					if (typeof url === "string" && url !== "") hosts.add(new URL(url).hostname.toLowerCase());
				} catch {}
			};
			for (const ref of callableModelRefs(job)) {
				if (ref === null) continue;
				try {
					add(outputCapView({ models: modelEndpoints?.models ?? null, provider: ref.provider, modelId: ref.id, builtinModel })?.baseUrl);
				} catch {}
			}
			for (const ep of modelEndpoints?.endpoints ?? []) if (typeof ep?.host === "string") hosts.add(ep.host.toLowerCase());
			for (const server of Object.values(mcpChecked?.document?.servers ?? {})) add(server?.url);
			return [...hosts].sort();
		};
		const askBundleGate = async (ask) => {
			const judged = await bundleGate(job, { ...ask, credentialHosts: credentialHosts(), capabilities: img.capabilities ?? [] });
			if (judged?.venueRefused && typeof judged.venueRefused.reason === "string") {
				const { reason, comment: text } = judged.venueRefused;
				await comment(job, typeof text === "string" && text !== "" ? text : VENUE_BUNDLE_REFUSED_COMMENT);
				log("refused_venue", { reason, bundle: bundleBinding.id });
				return { refused: { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false } }; // return => not retried
			}
			if (judged?.unavailable) throw new InfraRetry("the job's venue could not judge its secret bundle", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			return { judged };
		};
		// PROJECT SECRET BUNDLES, the read (issue #704). ONE resolver call, then the strict parse, the reserved names and
		// the merge. BEFORE the mint for every job that needs no fork check (CONST-BUDGET-BEFORE-TOKENS: its determinate
		// refusals spend nothing, not even a token), and right after the mint for a pull request whose head must be asked
		// of the forge first; either way before branch protection, the clone, the token-cap read and every reserve.
		// Returns null, or the result to return.
		const readBundle = async () => {
			if (bundleBinding === null) return null;
			const fileRefusal = bundleHeadCheck ? await checkSecretFilePlan(bundleBinding) : null;
			if (fileRefusal !== null) return fileRefusal;
			// Issue #704 part 3: the hosts first, before the resolver runs, so a file naming a host this job's venue cannot
			// bind costs no read of the operator's manager. Here rather than among the free gates above (where part 2
			// refused every OpenShell bundle), because only here is the fork check behind it: a fork's job runs without
			// the bundle, so nothing about the bundle may refuse it.
			const endpoints = bundleBinding.endpoints ?? {};
			if (Object.keys(endpoints).length > 0) {
				const pre = await askBundleGate({ endpoints, vars: null });
				if (pre.refused) return pre.refused;
			}
			const bundleRead = await secretBundles.resolve(job, bundleBinding);
			if (bundleRead?.ok !== true) {
				if (bundleRead?.unreachable) {
					// INDETERMINATE (exit 1, an unknown exit, a spawn fault, a timeout): retried, the run.secrets rule. A
					// rate-limited manager read lands here, which is why its documented resolvers exit 1 for one.
					log("secret_bundle_resolver_unreachable", { kind: job.kind ?? null, bundle: bundleBinding.id, failure: bundleRead.failure ?? null, code: bundleRead.code ?? null, stderrBytes: bundleRead.stderrBytes ?? 0 });
					throw new InfraRetry(`the secret bundle's resolver could not answer for bundle ${bundleBinding.id}`, { reason: "secret-resolver-unreachable", provider: job.provider ?? null, model: job.model ?? null });
				}
				if (bundleRead?.reserved !== undefined) {
					// The variable NAME, in the log, so the operator can rename it in their manager. Not in the public
					// comment: a bundle's names are the contents of the operator's manager, not of the reviewed file.
					await comment(job, BUNDLE_COMMENTS["secret-name-reserved"]);
					log("refused_secret_bundle_name_reserved", { kind: job.kind ?? null, bundle: bundleBinding.id, name: bundleRead.reserved });
					return { outcome: "policy", reason: "secret-name-reserved", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
				}
				if (bundleRead?.profileUnknown !== undefined || bundleRead?.ambiguous !== undefined) {
					// Only if the declarations changed between the lookup above and this read: refused as there.
					const reason = bundleRead.ambiguous !== undefined ? "secret-bundle-profile-ambiguous" : "secret-bundle-profile-unknown";
					await comment(job, BUNDLE_COMMENTS[reason]);
					log(reason === "secret-bundle-profile-ambiguous" ? "refused_secret_bundle_profile_ambiguous" : "refused_secret_bundle_profile_unknown", { kind: job.kind ?? null, bundle: bundleBinding.id, profile: bundleBinding.profile });
					return { outcome: "policy", reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
				}
				// DETERMINATE: exit 2, an empty, oversized or malformed output, a bad name or value. `name` and `line`
				// ride the log only, for the reason above; the comment says which rule, in our words.
				const why = BUNDLE_FAILURES[bundleRead?.failure] ?? "did not return a usable environment";
				await comment(job, `Refused: this job's project has a secret bundle, and its resolver ${why}. The job would have started without the project's environment, and an agent that gets a 401 writes a plausible report and exits 0. Run the bundle's resolver by hand against its reference to see why: this comment carries neither the reference, nor the resolver's path, nor a byte of what it printed. Not run.`);
				log("refused_secret_bundle_unresolved", { kind: job.kind ?? null, bundle: bundleBinding.id, failure: bundleRead?.failure ?? null, name: bundleRead?.name ?? null, line: bundleRead?.line ?? null, code: bundleRead?.code ?? null, stderrBytes: bundleRead?.stderrBytes ?? 0 });
				return { outcome: "policy", reason: "secret-unresolved", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			// THE MERGE: the trigger's own run.secrets win a clash (secret-bundles.mjs `mergeBundleSecrets`), and the
			// shadowed names are recorded. The values join `secrets`, so every path that already treats a run.secrets
			// value as a secret treats these alike: buildContainerEnv injects them, the redaction covers every
			// non-NON_SECRET_ENV_KEYS name (run-container.mjs), and a checkpoint refuses to store any of them.
			// Issue #1002: the draw's withholding, applied to the bundle's values too. A trigger value withheld above no longer
			// shadows a bundle variable of the same name, and a bundle may carry a pool candidate's API key on its own (its
			// reserved set holds only this draw's provider and the auxiliary ones), so either would reach a subscription draw.
			// Issue #1030: a fallback's key likewise, and the walk's primary's, on a failover attempt that does not read it.
			// A bundle file stays, as a `run.secretFiles` one does. The log names the bundle, never a value.
			const bundleWithheld = withheldPoolKeys(job, bundleRead.vars, { failoverPrimary: deps.failoverPrimary ?? null }).filter((name) => !(bundleBinding.files ?? []).includes(name));
			const bundleVars = Object.fromEntries(Object.entries(bundleRead.vars).filter(([name]) => !bundleWithheld.includes(name)));
			if (bundleWithheld.length > 0) log("run_secret_withheld", { provider: job.provider ?? null, names: bundleWithheld, bundle: bundleBinding.id });
			const merged = mergeBundleSecrets(bundleVars, secrets, { bundleFiles: bundleBinding.files ?? [], triggerFiles: secretFiles });
			// Issue #704 part 3: which received variables the bundle binds to a host (`endpoints`) and which go in plain; a
			// variable a run.secrets value shadowed is in neither unless `endpoints` names it (below). Said to every
			// venue (`bundleKeys` on the call bag); only a venue whose layer holds credentials reads it, and it judges the
			// split first, now with the values (`bundleGate`): a value its gateway would refuse is a refusal here, before
			// spend, never a create that fails as infrastructure and is retried into the same answer.
			const received = Object.fromEntries(Object.entries(bundleVars).filter(([name]) => !merged.shadowed.includes(name) && !Object.hasOwn(merged.secretFiles ?? {}, name)));
			const post = await askBundleGate({ endpoints, vars: received, shadowed: merged.shadowed });
			if (post.refused) return post.refused;
			// Review round 1, M2: a declared endpoint name a run.secrets value shadowed stays on that host's provider, now with
			// the trigger's value (the one that wins), so it resolves at the host the reviewed file binds the name to.
			bundleKeys = {
				endpoints: Object.fromEntries([...Object.keys(received), ...merged.shadowed].filter((name) => Object.hasOwn(endpoints, name)).map((name) => [name, endpoints[name]])),
				plain: Object.keys(received).filter((name) => !Object.hasOwn(endpoints, name)).sort(),
			};
			secrets = merged.secrets;
			secretFiles = merged.secretFiles ?? {};
			if (Object.keys(secretFiles).length > 0) bundleFacts.secretFiles = Object.keys(secretFiles).sort();
			bundleFacts.bundle = { id: bundleBinding.id, variables: Object.keys(bundleRead.vars).sort(), shadowed: merged.shadowed };
			// On a venue whose own layer holds the credentials, the record says how many reached the agent as placeholders
			// and how many as values (INT-RUN-HISTORY-FILE-CONTRACT), the venue's own counts.
			if (backendFor(resolveBackendName(job, blessedBackends[0]))?.credentialCustody === "layer" && Number.isSafeInteger(post.judged?.placeholders) && Number.isSafeInteger(post.judged?.plain)) {
				bundleFacts.bundle.placeholders = post.judged.placeholders;
				bundleFacts.bundle.plain = post.judged.plain;
				bundleFacts.bundle.placeholderNames = post.judged.placeholderNames;
			}
			log("secret_bundle_applied", { kind: job.kind ?? null, bundle: bundleBinding.id, count: bundleFacts.bundle.variables.length, shadowed: merged.shadowed.length });
			return null;
		};
		if (bundleBinding !== null && !bundleHeadCheck) {
			const refused = await readBundle();
			if (refused !== null) return refused;
		}


		const secondaryCollision = [...Object.keys(secrets ?? {}), ...Object.keys(secretFiles ?? {})].find(name => secondaryCredentialNames.has(name));
		if (secondaryCollision !== undefined) {
			log("refused_watch_provider_credential_override", { name: secondaryCollision });
			return { outcome: "policy", reason: "secret-name-reserved", budgetReserved: false, provider: job.provider ?? null, model: job.model ?? null };
		}

		// Issue #1311: the relay that keeps this machine's model keys. Here, where every key the job would get is known and nothing is
		// minted, cloned or reserved. A relay that is due and silent holds the job: it is never handed the key itself instead.
		// The key of a plan's credit is read when its money is set aside, long after this. It is an API key like another, so its place is asked for.
		const creditName = creditSpend === null ? null : apiKeyVariable(providerKeyCandidates(job.provider));
		// Issue #1843: another agent signs in by itself, so there is no key to keep from its job.
		const askRelay = async () => others ? { relay: false, why: "off" } : askModelRelay(job, { secrets: creditName === null || secrets[creditName] !== undefined ? secrets : { ...secrets, [creditName]: "not-read-yet" }, subscriptionAuth, modelEndpoints, mainCredential: creditName ?? mainDeclared, secondaryCredential: roleDeclared });
		const modelRelay = await askRelay();
		if (modelRelay.wait !== undefined) {
			log("model_relay_wait", { why: modelRelay.wait });
			throw new ModelRelayHold("this host's model relay does not answer", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
		}
		if (modelRelay.relay === true && !(img.capabilities ?? []).includes(MODEL_RELAY_CAPABILITY)) {
			const image = img.image ?? job.image ?? "selected image";
			await comment(job, modelRelayImageComment(image, (img.capabilities ?? []).length > 0 ? `declares: ${img.capabilities.join(", ")}` : "is absent"));
			log("refused_image_model_relay_unsupported", { image, declared: img.capabilities ?? [] });
			return { outcome: "policy", reason: "job-image-model-relay-unsupported", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}

		if (wantsForgeToken) {
			token = await mintToken(tokenAskOf(job));
			forgeTokens.hold(token);

			// Defense-in-depth at the DI seam: mintToken is injected, so we cannot assume it routed
			// through get-token's own empty-token guard. An empty credential here would reach
			// env-allowlist's `if (githubToken)` as a falsy value -> GITHUB_TOKEN omitted -> an
			// anonymous paid run. Refuse before reserveBudget so a bad token burns no cap slot.
			if (typeof token !== "string" || token.trim() === "") {
				throw configError("mintToken returned an empty credential");
			}
		}

		// PROJECT SECRET BUNDLES, the fork check (issue #704). AFTER the mint, because it needs the job's own token, and
		// BEFORE branch protection, the clone, the token-cap read and every reserve, so a refusal of the read that follows
		// still spends nothing but the minted token (CONST-BUDGET-BEFORE-TOKENS: every free refusal stays above the mint,
		// and so does the read of every job that needs no fork check). A refusal past the mint ends that token too, exactly
		// as the unprotected-branch refusal below does: every way out of the attempt revokes what it minted (issue #1311).
		//
		// A job on a pull request whose head lives in another repository reads a stranger's text (CONST-TRIGGER-AUTHOR-GATE
		// admits a collaborator's review of a fork), and must not hold every project secret while it does, so it runs
		// WITHOUT the bundle (`bundleSkipped: "fork"`) unless the bundle opted in with `forkReviews: true`. Answered by the
		// forge's own `resolvePullRequestHead`, the seam run.resume's fork gate already uses: the head repository must
		// EQUAL the job's, case-insensitively on GitHub and Forgejo, whose repository names are (GitLab and Azure answer by
		// project or repository id and report the job's own name back, so their comparison is exact). A webhook's
		// `head.repo` is attacker-supplied, and an `issue_comment` on a pull request carries no head at all, so the
		// payload cannot answer. A DETERMINATE forge answer (401, 403, 404: the token cannot see the pull request, or it
		// is gone) cannot become a yes by retrying, so the job runs without the bundle (`bundleSkipped:
		// "head-unverified"`); a network fault, a 5xx or a timeout RETRIES (InfraRetry), so a blip neither grants a bundle
		// nor drops one.
		if (replyHeadCheck) {
			let head = {};
			try {
				head = (await resolvePullRequestHead(job, token)) ?? {};
			} catch (error) {
				const status = headReadStatus(error);
				if (headReadRateLimited(error) || (status !== 401 && status !== 403 && status !== 404)) throw new ForgeRetry("the pull request's head could not be read to find the run a reply answers", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			if (!isParked(job, head)) return await switchedOffRefusal();
		}
		if (bundleHeadCheck) {
			let head = null;
			let unverified = false;
			if (typeof resolvePullRequestHead === "function") {
				try {
					head = (await resolvePullRequestHead(job, token)) ?? {};
				} catch (error) {
					const status = headReadStatus(error);
					// A GitHub rate limit answers 403 (or 429) with `x-ratelimit-remaining: 0` or a `retry-after`: not a
					// determinate "you cannot see this pull request", so it RETRIES like any other transient answer.
					const rateLimited = headReadRateLimited(error);
					log("secret_bundle_head_unreadable", { kind: job.kind ?? null, status, rateLimited });
					if (rateLimited || (status !== 401 && status !== 403 && status !== 404)) throw new ForgeRetry("the pull request's head could not be read to decide whether it is a fork", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
					unverified = true;
				}
			}
			const fold = job.kind === "github" || job.kind === "forgejo" ? (v) => v.toLowerCase() : (v) => v;
			const same = !unverified && typeof head?.headRepo === "string" && typeof job.repo === "string" && fold(head.headRepo) === fold(job.repo);
			if (!same) {
				bundleFacts.bundleSkipped = unverified ? "head-unverified" : "fork";
				log("secret_bundle_skipped", { kind: job.kind ?? null, bundle: bundleBinding.id, reason: bundleFacts.bundleSkipped });
				bundleBinding = null;
			}
		}
		if (bundleHeadCheck) {
			const refused = await readBundle();
			if (refused !== null) return refused;
		}

		if (isForgeBacked) {
			// REQ-BRANCH-PROTECTION-PRECONDITION. The agent's token can merge, so branch protection is the
			// only technical barrier to a self-merge. Refuse before spending anything. Forge-backed jobs
			// only: a local job has no remote branch to protect.
			let branchProtected;
			try {
				branchProtected = await isDefaultBranchProtected(job, token);
			} catch (error) {
				// Issue #876: the forge refused the read itself, determinately (GitHub's 403 to a token that may not
				// read the default branch, which is not a rate limit). Neither answer is known, so the job is refused as
				// neither: not "unprotected", whose fix is wrong here, and never run, since the backstop is unconfirmed.
				// A RETURN, not a throw (CONST-RETRY-INFRA-ONLY): the same token gets the same 403 on every attempt, and
				// the queue used to retry it into a failure the record could only call `worker-error`. The host tags
				// the error; anything else it throws (a transient read, a rate limit) still goes to the queue.
				if (error?.piDispatchConfig === true && error?.reason === BRANCH_PROTECTION_UNREADABLE) {
					await comment(job, REFUSAL_COMMENTS[BRANCH_PROTECTION_UNREADABLE]);
					// GitHub's status and request id, never its message or the response (octokit-log.mjs `githubFailureFields`).
					log("refused_branch_protection_unreadable", { repo: job.repo, ...githubFailureFields(error) });
					return { outcome: "policy", reason: BRANCH_PROTECTION_UNREADABLE, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
				}
				throw error;
			}
			if (!branchProtected) {
				await comment(job, REFUSAL_COMMENTS["unprotected-branch"]);
				log("refused_unprotected", { repo: job.repo });
				// exitCode/turns/tokens null: refused pre-container, so no container exit, turn, or token count exists.
				return { outcome: "policy", reason: "unprotected-branch", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}

		// `podmanStore` (issue #429) only where the venue's job user carried one: the podman store the container ran in.
		// `portfolio` (issue #505) only for a job the gate above confirmed: prepare then writes /job/portfolio.json, after
		// asking the live file once more. Absent otherwise, so every other job's prepare call is unchanged.
		// The existing read-only event file carries accepted human text. Environment/exec metadata stays id-only,
		// including on gateways that log their exec argv. Keep the queued command for the operator's forge trail.
		const stagedJob = job.approvalDecision ? { ...job, trigger: { ...job.trigger, comment: { ...job.trigger?.comment, body: job.approvalDecision.text ?? "" } } } : job;
		// Issue #1668: a test of main says a word of each part of its project, where its image can. The parts as they stand now, and the same when it ends.
		const mainParts = job.mainCheck === undefined ? [] : deps.mainChecks?.partsFor?.(job) ?? [];
		const saysParts = mainParts.length > 0 && (img.capabilities ?? []).includes(MAIN_PARTS_CAPABILITY);
		const testedJob = saysParts ? { ...stagedJob, mainCheck: { ...job.mainCheck, parts: mainParts } } : stagedJob;
		// Issue #1568: every later run of an issue or a pull request gets what people settled on it, the answer this very run takes
		// with it. Kept as the run is prepared, and never at the answer: that job may end on another host, and this one reads next.
		// Under it what a person keeps for the whole project, which a run on no item, a schedule's or a folder's, gets too.
		// A folder's task (issue #1474) is an item of its own.
		const settledItem = job.kind === "local" ? folderTaskOfJob(job)?.item ?? null : workItemOf(job.kind, job.repo, job.target);
		const settledFor = !deps.settled || job.answerDraft ? null : async (session) => {
			const { own, entries } = deps.questionRuntime && settledItem !== null ? await deps.questionRuntime.settles({ job, taken: deps.questionTaken?.record ?? null, session: deps.approvalRequest ? null : session, receivedAt: deps.replyReceivedAt ?? null }) : { own: null, entries: [] };
			return { settled: await deps.settled.forRun({ item: settledItem, scope: job, answered: entries }), own };
		};
		// Issue #1568: what the task is done by. The issue's own list counts as the run starts, and where nobody wrote one the run is
		// asked to, on an issue alone: a pull request is work under way, whose finish line is its issue's.
		// Issue #1319: the other parts of the change this issue is one of, so its tests can point at a sibling's branch.
		const partsFor = !deps.workSets || job.kind === "local" || job.answerDraft || job.mainCheck !== undefined || job.target?.type !== "issue" ? null : async () => deps.workSets.besides({ kind: job.kind, repo: job.repo, number: Number(job.target.number) });
		const finishItem = deps.finishLines && job.kind !== "local" && !job.answerDraft ? workItemOf(job.kind, job.repo, job.target) : null;
		const finishFor = finishItem === null ? null : async () => {
			const onIssue = job.target?.type === "issue";
			const { lines, unread } = await deps.finishLines.forRun({ item: finishItem, body: onIssue ? job.target.body : null });
			// Not a command, whose prompt is its command, and not one of several runs side by side, which would each write another list.
			return { lines, ask: onIssue && lines.length === 0 && unread !== true && !job.command && !(job.replicas > 1) };
		};
		// Issue #1697: the pictures that came with the task, for every run of it and of its pull request. Never for a test of main or a draft, which is
		// about no task. Where Valkey does not say, the run waits: started without them, it would do another task than the person asked for.
		let pictures = [];
		if (deps.taskPictures && settledItem !== null && !job.answerDraft) {
			const got = await deps.taskPictures.forRun({ item: settledItem, count: job.newTask?.pictures ?? 0 });
			if (got.error !== undefined || got.newer === true) throw new InfraRetry("the task's pictures could not be read", { reason: "container-never-started", budgetReserved: false });
			pictures = got.pictures;
			if (pictures.length > 0) log("task_pictures", { pictures: pictures.length, gone: pictures.filter((p) => p.gone).length });
		}
		// Issue #1895: and what a person gave it since, under the same rule. A file on a machine that does not answer is waited for, without an attempt.
		let given = null;
		if (deps.givenFiles && settledItem !== null && !job.answerDraft) {
			const stranger = async () => {
				if (job.kind === "local" || job.target?.type !== "pull_request") return false;
				let head = null;
				try { head = typeof resolvePullRequestHead === "function" ? await resolvePullRequestHead(job, token) : null; } catch (cause) { throw new InfraRetry("whose pull request this is could not be read", { cause, reason: "container-never-started", budgetReserved: false }); }
				return typeof head?.headRepo !== "string" || head.headRepo.toLowerCase() !== String(job.repo).toLowerCase();
			};
			const got = await deps.givenFiles.forRun({ item: settledItem, stranger });
			if (got.away !== undefined) throw new GivenHostHold(got.away);
			if (got.newer === true) throw new NewerReleaseHold("what the task was given");
			if (got.error !== undefined) throw new InfraRetry("what the task was given could not be read", { reason: "container-never-started", budgetReserved: false });
			if (got.things.length > 0 || got.withheld > 0) {
				given = got;
				log("task_given", { things: got.things.length, files: got.things.reduce((n, thing) => n + thing.files.length, 0), gone: got.things.reduce((n, thing) => n + thing.files.filter((f) => f.bytes === null).length, 0), withheld: got.withheld });
			}
		}
		// Issue #1317: what the project knows, for a run whose trigger asks: judged now, named in the prompt by one fixed sentence, and
		// written beside the job's other inputs below. A run of a stranger's pull request is told nothing and may propose nothing.
		let knows = null;
		if (deps.knowledge && (deps.knowledgeAnswers || job.proposeNotes === true)) {
			const why = await deps.knowledge.apartBecause(job, { project: pickupProject, readHead: () => (typeof resolvePullRequestHead === "function" ? resolvePullRequestHead(job, token) : null) });
			if (why !== null) {
				log("knowledge_skipped", { reason: why });
				if (deps.knowledgeAnswers && deps.canaryFacts) deps.canaryFacts.knowledge = { skipped: why };
				delete job.proposeNotes;
			} else if (deps.knowledgeAnswers) {
				knows = await deps.knowledge.told(job, deps.knowledgeAnswers, { project: pickupProject, redact: makeRedactor({ values: secretValuesOf(secrets, [token, ...Object.values(secretFiles)]) }) });
				if (deps.canaryFacts) deps.canaryFacts.knowledge = knows.facts;
			}
		}
		prepared = await prepareWorkspace(knows === null ? testedJob : deps.knowledge.named(testedJob, knows.text), token, { piVersion, ...(settledFor !== null ? { settledFor } : {}), ...(finishFor !== null ? { finishFor } : {}), ...(partsFor !== null ? { partsFor } : {}), ...(pictures.length > 0 ? { pictures } : {}), ...(given !== null ? { given } : {}), ...(deps.questionTaken ? { answerWords: deps.questionTaken.words ?? null, photo: deps.questionTaken.photo ?? null } : {}), ...(job.purpose === "merge-review" || job.taskDraft?.pictures === true ? { capabilities: img.capabilities ?? [] } : {}), ...((job.questionGrouping || job.answerDraft) && (img.capabilities ?? []).includes(DECISION_RESPONSE_ID_CAPABILITY) ? { responseId: true } : {}), jobUser: { user: jobUser?.user ?? null, home: jobUser?.home ?? null }, ...(typeof jobUser?.store === "string" ? { podmanStore: jobUser.store } : {}), ...(roadmapProject !== null ? { roadmap: roadmapProject } : {}), ...(portfolio ? { portfolio: true } : {}), ...(jobSize ? { size: jobSize } : {}), ...(mcpChecked.document ? { mcp: mcpChecked.document } : {}), ...(job.watch ? { watchSecrets: secrets } : {}), ...(isRecovery ? { pin: { sha: manifest.workspace.baseSha, from: workspaceCheckpointer.baseSourceUrl(runId) } } : forkSource ? { pin: { sha: forkSource.manifest.baseSha, from: forkStore.baseSourceUrl(job.fork.fromJob) } } : {}) }); // resolves SHA, clones, materialises .pi/, writes prompt

		// A determinate prepare refusal -- sha-gone (the default branch advanced past the resolved tip),
		// or a `pi-*` materialiser cap breach (the repo's .pi/ is too large to place in /job, issue #60)
		// -- is POLICY: return before reserveBudget so it burns no cap slot and is never retried.
		// Mirrors the branch-protection policy return above. Spread-plus-attribution: the prepare
		// result keeps its own reason and fields, and the host-effective provider/model land beside
		// them exactly as on every other terminal result. `budgetReserved: false` like every pre-reserve refusal (issue
		// #507): nothing was reserved and no container started, so the record says so and the cost fold counts the run as
		// an exact $0 rather than a floor (REQ-COST-ANALYTICS (d)). After the spread, so no preparer can say otherwise.
		if (prepared?.outcome === "policy") {
			return { ...prepared, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}
		// Issue #1605: the conversation it resumes, known for certain now, was on other logins than this pickup took: nothing is
		// spent on them. A doubt ends or holds the job by its own name, never on the login it happens to have.
		if (deps.settleLogins) {
			let settled;
			try { settled = await deps.settleLogins(prepared?.session ?? null); }
			catch (cause) { throw new InfraRetry("the run's logins could not be read", { cause, reason: "container-never-started", budgetReserved: false }); }
			if (settled?.newer) throw new NewerReleaseHold("the run's logins");
			if (settled?.refused) return { outcome: "policy", reason: settled.refused, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			if (settled) throw new LoginsMovedHold("the conversation this run resumes was on another login", { provider: job.provider ?? null, model: job.model ?? null, unread: settled.wait !== undefined });
		}
		if (job.modelSelectionContinuation && prepared?.session?.modelSelectionBound !== true) {
			return { outcome: "policy", reason: "model-selection-continuation-unavailable", provider: job.provider, model: job.model, budgetReserved: false };
		}
		// Issue #796: the candidate goes under this job's own directory, before any reservation: a version that cannot be installed spends nothing. After the prepare, because that
		// is what makes the directory, and on a forge job that is after the mint. The `finally` below removes the directory whichever way this goes.
		if (canaryPlan) {
			let installed;
			try {
				installed = await deps.packageCanary.install(job, prepared.jobDir, canaryPlan);
			} catch {
				throw new InfraRetry("the canary's candidate could not be installed", { reason: "container-never-started", budgetReserved: false, provider: job.provider ?? null, model: job.model ?? null });
			}
			if (installed.refused) {
				log("refused_package_canary", { reason: installed.refused });
				return { outcome: "policy", reason: installed.refused, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
			}
			prepared = { ...prepared, packageCanary: installed };
		}
		if (knows !== null && knows.text !== null) deps.knowledge.write(prepared, knows.text);
		// The commit's files are listed before a container can write the workspace's git folder: a note's source is judged by them.
		let noteFiles = null;
		if (job.proposeNotes === true) ({ prepared, files: noteFiles } = await deps.knowledge.proposing(prepared));


		if (deps.approvalRequest && (prepared.session?.key !== deps.approvalRequest.sessionKey || prepared.session?.resume !== true)) {
			await comment(job, APPROVAL_COMMENTS["approval-session-unavailable"]);
			return { outcome: "policy", reason: "approval-session-unavailable", exitCode: null, turns: null, tokens: null, budgetReserved: false };
		}
		// Issue #1359: a run waits, and its session cannot be resumed (too old, another venue, another pi). While the automation
		// is on such a reply starts afresh; while it is off that is a start, so nothing runs.
		if (goesOnOnly && prepared.session?.resume !== true) return await switchedOffRefusal();

		// THE RESOLVED FOLDER'S PROJECT (issue #504 part B). The pickup decided the project, and so the share a job reserves
		// against, from the folder AS NAMED; the container mounts the folder prepare RESOLVED. A link or a case variant
		// inside a run root that leads into ANOTHER project's member would bill that work to the named project's share.
		// Refused here, after prepare and before the token-cap read and every reserve: free, determinate, never retried. A
		// resolved folder in no project is not refused, because the named spelling is the operator's own membership
		// (a symlinked member is listed by the path the triggers use, docs/projects.md).
		if (job.kind === "local" && !job.questionGrouping && !job.modelPoolCheck && !job.council && !job.dispatcherDecision && job.purpose !== "merge-review" && !job.taskDraft && !job.fixDraft && typeof folderProject === "function" && typeof prepared?.workspace === "string") {
			// A folder's task mounts its copy (issue #1358): the folder it was made of is the one asked about.
			const resolvedProject = folderProject(prepared.folderTask ? prepared.folder : prepared.workspace);
			if (resolvedProject !== null && resolvedProject !== pickupProject) {
				await comment(job, REFUSAL_COMMENTS["local-folder-project-changed"]);
				log("refused_local_folder_project_changed", { pickup: pickupProject, resolved: resolvedProject });
				return { outcome: "policy", reason: LOCAL_FOLDER_PROJECT_CHANGED, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
		}
		// Issue #1097: a dispatcher decision's day hold, taken here: past every pickup gate that can defer the job and after
		// prepare, before the token-cap read and every reserve. A dispatcher paused or at its day limit refuses free; from
		// here to its container, any way out that starts none gives the hold back (collect's `containerRan`).
		if (job.dispatcherDecision) {
			const held = deps.dispatcherRuntime ? await deps.dispatcherRuntime.hold(job) : { result: { outcome: "policy", reason: "dispatcher-unavailable", budgetReserved: false } };
			if (held?.result) return { ...held.result, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}
		// Issue #789: a workflow step's hold against its workflow's dollar and step bounds, at the same place and for the same
		// reason; collect gives it back whole when no container ran.
		if (job.workflowStep) {
			const held = deps.workflowRuntime ? await deps.workflowRuntime.hold(job) : { result: { outcome: "policy", reason: "dispatcher-unavailable", budgetReserved: false } };
			if (held?.result) return { ...held.result, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}
		// Issue #1358: a draft of a task is bought once. Its record goes from pending to running here, for the same reason: past
		// every gate that can defer the job, and before every reserve. A pickup that does not get to do it buys nothing.
		if (job.taskDraft && (deps.taskDrafts ? await deps.taskDrafts.begin(job) : false) !== true) {
			log("refused_task_draft_not_needed", {});
			return { outcome: "policy", reason: "task-draft-not-needed", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}
		// Issue #1314: a drafted fix the same way, off its own record.
		if (job.fixDraft && (deps.fixDrafts ? await deps.fixDrafts.begin(job) : false) !== true) {
			log("refused_fix_draft_not_needed", {});
			return { outcome: "policy", reason: "fix-draft-not-needed", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}

		// Issue #1240: a council's whole cap on its project's day, at the same place and for the same reason; collect gives it back
		// whole when no container ran.
		if (job.council) {
			const held = deps.councilRuntime ? await deps.councilRuntime.hold(job) : { result: { outcome: "policy", reason: "council-unavailable" } };
			if (held?.result) return { ...held.result, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false };
		}

		// The archive's base is copied before agent-written git state exists, so from a forge job's fresh clone alone: a cron job on a
		// folder has a session key as well, and its folder is one that jobs work in. Never mount the archive itself.
		// Issue #1843: a fork goes on in pi's own talk, and another agent keeps its talk in a form of its own.
		if (!others && forkStore && sourceRunId && job.kind !== "local" && (job.resume === true || job.fork !== undefined) && sessionKeyFor(job) && prepared.sha && !isRecovery) {
			let primed;
			try { primed = await forkStore.primeBase({ runId: sourceRunId, workspace: prepared.workspace, baseSha: prepared.sha }); } catch { primed = { refused: "fork-source-unavailable" }; }
			sourcePrimed = primed?.ok === true;
			archiveFacts.value = forkArchiveFact({ reason: sourcePrimed ? "not-completed" : primed?.refused ?? primed?.skipped });
			if (!sourcePrimed) log("fork_source_skipped", { reason: primed?.refused ?? primed?.skipped ?? "base-unavailable" });
		}
		// Issue #645: A BASE WITH `.pi/extensions/` IS NOT RECOVERABLE. A merge-gated extension may import a file outside
		// `.pi/` (`../lib/x.js`) or a bare package resolved from the workspace's `node_modules`, and in a recovered run
		// those come from the restored tree, which the agent wrote. The trust reset puts `.pi/` back but cannot enumerate
		// what an extension imports, so the only sound answer is not to recover such a run at all. Decided here, at arm
		// time, from the fresh clone's own `.git` (the worker's, before any container), so the run is simply not armed:
		// no ledger claim, no checkpoints, no pointer, and it runs exactly as it did before #645, the record saying
		// `recoverSkipped: "workspace-extensions"`. A base that could not be read is not armed either, fail closed, and
		// says `base-unprimed`. The recovery side asks again before it restores (defence in depth).
		if (armed && !isRecovery) {
			let unsafe;
			let altered = false;
			try {
				unsafe = await baseHasExtensions({ workspace: prepared.workspace, baseSha: prepared.sha });
			} catch (error) {
				unsafe = null;
				altered = error?.code === OBJECT_ALTERED;
			}
			if (unsafe !== false) {
				armed = false;
				durable.armed = false;
				durable.recoverSkipped = unsafe === true ? "workspace-extensions" : "base-unprimed";
				log("recover_not_armed", { reason: durable.recoverSkipped, ...(altered && { why: REPOSITORY_ALTERED }) });
			}
		}

		// An object at the base commit is not what that commit says, which no later attempt would find otherwise: free, and not tried again.
		const alteredBase = () => {
			log("refused_repository_altered", {});
			return { outcome: "policy", reason: REPOSITORY_ALTERED, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		};

		// Issue #645: A RECOVERY JOB'S WORKSPACE. The preparer cloned the checkpoint's base commit from the checkpoint store
		// (`pin`), so the checkout is exactly the tree the checkpoint is a diff against; the restore applies the crashed
		// run's work on top. All of it local and free, before the token-cap read and every reserve.
		if (isRecovery) {
			const baseSha = manifest.workspace.baseSha;
			// The arm-time rule, again, on the base the store just handed over: a checkpoint of such a base can only exist
			// from a worker that armed it before this rule, and is refused rather than restored. Unreadable: retried.
			let unsafe;
			try {
				unsafe = await baseHasExtensions({ workspace: prepared.workspace, baseSha });
			} catch (error) {
				if (error?.code === OBJECT_ALTERED) return alteredBase();
				unsafe = null;
			}
			if (unsafe === true) {
				await comment(job, RECOVERY_COMMENTS["recovery-unsafe-extensions"]);
				log("refused_recovery_unsafe_extensions", { n: durable.recovery });
				return { outcome: "policy", reason: "recovery-unsafe-extensions", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			if (unsafe !== false) throw new InfraRetry("whether the recovered base holds .pi/extensions could not be read", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			const restored = await workspaceCheckpointer.restore({ runId, manifest, intoWorkspace: prepared.workspace });
			if (restored?.refused) {
				// Determinate: the store refused its own checkpoint (tampered, another run's, a base that does not match).
				await comment(job, RECOVERY_COMMENTS["recovery-checkpoint-absent"]);
				log("refused_recovery_checkpoint_absent", { n: durable.recovery, why: "restore-refused", detail: String(restored.refused).slice(0, 40) });
				return { outcome: "policy", reason: "recovery-checkpoint-absent", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
			}
			if (!restored || restored.skipped || !Number.isSafeInteger(restored.written)) {
				log("recovery_restore_skipped", { reason: typeof restored?.skipped === "string" ? restored.skipped.slice(0, 40) : "error" });
				throw new InfraRetry("the checkpoint could not be restored", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			// THE TRUST PATHS: what pi loads as the repository's own code and instructions (`.pi/`, `.agents/`, the root
			// AGENTS/CLAUDE files) goes back to the base commit's content, since the restored tree was written by the agent.
			// A reset that failed means the recovery would start on the agent's configuration, so it does not start.
			try {
				await resetTrustPaths({ workspace: prepared.workspace, baseSha });
			} catch (error) {
				if (error?.code === OBJECT_ALTERED) return alteredBase();
				log("recovery_trust_reset_failed", { code: typeof error?.code === "string" ? error.code : "error" });
				throw new InfraRetry("the recovered workspace's trust paths could not be reset", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			// THE CONVERSATION: the checkpoint's transcript, staged where every job's transcript file is. A resume job's is a
			// session with its key (promoted on completion as before); any other job's is its live file.
			const staged = typeof stageRecovered === "function" ? await stageRecovered({ jobDir: prepared.jobDir, transcriptPath, piVersion, job, resolved: prepared.recoveryResolved ?? {} }) : null;
			if (!staged || typeof staged.hostDir !== "string") {
				throw new InfraRetry("the checkpoint's transcript could not be staged", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			prepared = staged.key ? { ...prepared, session: staged } : { ...prepared, live: { hostDir: staged.hostDir } };
			durable.recovered = { from: manifest.kind, n: durable.recovery, fromAttempt: manifest.attempt, checkpointSeq: manifest.seq, orphans: null, replayed: null, interrupted: null, notStarted: null };
		}

		if (forkSource) {
			const baseSha = forkSource.manifest.baseSha;
			let unsafe;
			try { unsafe = await baseHasExtensions({ workspace: prepared.workspace, baseSha }); } catch (error) {
				if (error?.code === OBJECT_ALTERED) return alteredBase();
				throw error;
			}
			if (unsafe === true) return await forkRefusal("fork-unsafe-extensions");
			if (unsafe !== false) throw new InfraRetry("the fork base could not be inspected", { reason: "container-never-started", budgetReserved: false });
			const restored = await forkStore.restorePoint({ runId: job.fork.fromJob, sourceDigest: job.fork.sourceDigest, entryId: job.fork.fromEntry, position: job.fork.position, intoWorkspace: prepared.workspace });
			if (restored?.unavailable || restored?.skipped) throw new InfraRetry("the fork workspace could not be restored just now", { reason: "container-never-started", budgetReserved: false });
			if (!restored?.ok) return await forkRefusal(restored?.refused ?? "fork-workspace-unavailable");
			try { await resetTrustPaths({ workspace: prepared.workspace, baseSha }); } catch (error) {
				if (error?.code === OBJECT_ALTERED) return alteredBase();
				throw error;
			}
			const staged = await stageRecovered?.({ jobDir: prepared.jobDir, transcriptPath: forkSource.transcriptPath, piVersion, job: { ...job, resume: true } });
			if (!staged?.key) throw new InfraRetry("the fork transcript could not be staged", { reason: "container-never-started", budgetReserved: false });
			prepared = { ...prepared, session: staged };
			await comment(job, `Fork of run \`${job.fork.fromJob}\`, ${job.fork.position} entry \`${job.fork.fromEntry}\`, using \`${job.provider}/${job.model}\` on \`${forkBranch(job)}\`. The original attempt is preserved.`);
		}
		try { await (deps.stageModelRoleInputs ?? stageModelRoleInputs)(job, prepared); } catch (error) {
			if (error?.code === OBJECT_ALTERED) return alteredBase();
			if (!error?.piDispatchConfig) throw new InfraRetry("the trusted agent snapshot could not be staged", { reason: "container-never-started", provider: job.provider, model: job.model, budgetReserved: false });
			log("refused_model_agents_invalid", {});
			await comment(job, MODEL_AGENTS_INVALID_COMMENT);
			return { outcome: "policy", reason: "model-agents-invalid", exitCode: null, turns: null, tokens: null, provider: job.provider, model: job.model, budgetReserved: false };
		}
		// Daily TOKEN cap (issue #25): the deliberate check-AFTER control. Token cost is only known
		// post-run, so this cannot check-and-increment before the spend the way the job-count cap does
		// (CONST-BUDGET-BEFORE-TOKENS). It is a read-only GET of prior jobs' recorded spend -- it consumes
		// nothing, so it precedes reserveBudget's INCR and a refusal here burns no job-count slot. It can
		// only stop the NEXT job once the day's accumulated spend has reached the cap; the actual INCRBY
		// happens post-container via recordSpend. Reported before the job-count cap only because both are
		// spend gates; the more-actionable branch-protection precondition is still reported first above --
		// behind only the image check, which outranks it because a missing image blocks EVERY job of EVERY
		// kind on this host, so it is the one the operator must fix first either way.
		const tokenGate = await checkTokenCap(redis, { cap: tokenCap, now });
		if (!tokenGate.allowed) {
			await comment(job, `Over the daily token cap (${tokenGate.spent}/${tokenGate.cap} tokens). Not run.`);
			log("over_token_budget", { spent: tokenGate.spent, cap: tokenGate.cap });
			// budgetReserved false: refused before reserveBudget, so no job-count slot was consumed.
			return { outcome: "policy", reason: "daily-token-cap", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		// The JOB-COUNT ledgers (issues #242 and #499 part B, INT-SCOPED-LIMITS-FILE-CONTRACT), narrowest first: the repo
		// or folder row, the project row, then the global windows, reserved in that order by ONE helper. A narrow
		// ledger's refusal never consumes a slot in a wider one -- the global INCR runs only for jobs every scoped ledger
		// admitted, and a project's only for jobs their repo admitted. Same atomic INCR, same refused-still-counts
		// invariant per ledger, through budget.mjs's keyPrefix seam (budget:s:<hash16> of the row scope). softHoldPct is
		// deliberately GLOBAL-ONLY: the band is one operator brake on overall spend, not a per-row knob; scoped windows
		// are hard caps (DES-SCOPED-LIMITS-AND-FOLDER-MUTEX).
		//
		// A redis fault mid-walk gives back every LEDGER that landed whole (`held` is exact) and rethrows. Inside the
		// ledger that faulted, the windows INCRed before the fault stay counted (a week INCR that faults leaves that
		// ledger's day counted, an EXPIRE that faults leaves its key without a TTL): `reserveBudget` does not say which of
		// its windows landed, so giving them back could DECR a window that never rose. That is the pre-existing
		// mid-reserve posture of one ledger, unchanged.
		// Issue #645: an armed run's job-count slot is the RUN's, claimed once in its budget ledger. "new": this attempt
		// reserves the ledgers below, exactly as every job did before. "carried": an earlier attempt (a retry's first try,
		// or the attempt a recovery continues) reserved it and is still counted in it, so nothing is reserved again. A
		// ledger that did not answer leaves the question open, so nothing is reserved and the attempt is retried.
		if (armed) {
			const claim = await runBudgetLedger.claimSlot(runId);
			if (claim !== "new" && claim !== "carried") {
				log("run_budget_claim_failed", { code: typeof claim?.error === "string" ? claim.error : "unknown" });
				throw new InfraRetry("the run's budget ledger could not be read", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			slotCarried = claim === "carried";
			slotOwnedByRun = true;
		} else if ((await deps.hostRetrySlot?.()) === true) {
			// Issue #1422: this attempt follows one its machine lost, whose container had started: that one's slot is still
			// counted in every ledger it was reserved in, so the job is not counted twice.
			slotCarried = true;
		}
		globalLedger = { scope: null, keyPrefix: null, caps, softHoldPct, reason: null };
		let counted;
		try {
			counted = slotCarried ? { allowed: true } : await reserveLedgers(redis, [...(scopedLedgers ?? []), globalLedger], held, { now });
		} catch (error) {
			// Valkey failed mid-walk. No container can have started, and `held` lists exactly the reservations that
			// landed, so they go back (last first, never throwing) before the error escapes; otherwise a repo and a
			// project slot would stay counted for a job that never ran.
			await refundLedgers("reserve-fault");
			throw error;
		}
		if (counted.allowed) deps.noteRunSlot?.(true);
		if (!counted.allowed) {
			// Every ledger BEFORE the refusing one gives its slot back, last first: a ledger that did not issue the
			// refusal gives back. Without this, an exhausted global window drains every arriving scope's and project's own
			// counters with zero runs to show for it, and a full project drains its members' repo windows. The refusing
			// ledger keeps its own slot (refused-still-counts, per ledger).
			await refundLedgers(counted.refusedBy.reason ?? counted.result.reason);
			const result = counted.result;
			const w = result.blockedWindow;
			const win = result.windows[w];
			if (counted.refusedBy === globalLedger) {
				if (result.reason === "soft-hold") {
					await comment(job, `Soft-hold: ${w} spend ${win.reserved}/${win.cap} is inside the ${softHoldPct}% hold band. New starts paused; not run.`);
					log("soft_hold", { window: w, reserved: win.reserved, cap: win.cap, pct: softHoldPct });
				} else {
					await comment(job, `Over the ${w} budget cap (${win.cap}). Not run.`);
					log("over_budget", { window: w, reserved: win.reserved, cap: win.cap });
				}
				// budgetReserved true: the global slot is reserved and kept (a refused reservation still counts). Both
				// over-budget and soft-hold are POLICY, RETURNED (not retried) -- the agent never ran.
				return { outcome: "policy", reason: result.reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: true }; // return => not retried
			}
			const isProject = counted.refusedBy.reason === PROJECT_CAP_REASON;
			// A local job's scope is a full host path and its "comment" is not dropped -- the wiring's local adapter LOGS
			// the text (start.mjs forgeFor fallthrough) -- so the path must never enter the message; "this folder" is enough
			// beside the jobId the adapter logs. A forge scope IS the repo the comment posts on, safe to name, and named
			// without a forge prefix (issue #498). A project is "this project": the comment's reader may be an issue
			// author, and which repos an operator groups is the operator's business, not theirs.
			const scopeLabel = isProject ? "this project" : job.kind === "local" ? "this folder" : unqualifiedScope(counted.refusedBy.scope);
			await comment(job, `Over the ${w} run cap for ${scopeLabel} (${win.cap}). Not run.`);
			// The scope rides the log as its 16-hex key, NEVER the raw string: a folder-scoped cap would put a full host
			// path in the worker log against no-pii-in-logs. The admin recomputes the key from the configured scope. A
			// project refusal adds `ledger: "project"`; a repo or folder one keeps the line it always had.
			log("over_scope_budget", { scopeKey: counted.refusedBy.keyPrefix, ...(isProject ? { ledger: "project" } : {}), window: w, reserved: win.reserved, cap: win.cap, kind: job.kind === "local" ? "local" : "forge" });
			// budgetReserved false: the GLOBAL slot was never touched (every scoped ledger reserves first).
			return { outcome: "policy", reason: counted.refusedBy.reason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false }; // return => not retried
		}

		// Issue #645: THIS CONTAINER'S NUMBER in the run (`nextSeq`: attempt 1 is 1, its retry 2, a recovery's container the
		// next), which addresses its dollar hold in the run's ledger and names its checkpoints' attempt. Before the dollar
		// reserve, because a hold is recorded under it: without a number there is no record, and without a record there is
		// no hold. A recovery then settles AT THE FLOOR every hold of the run's earlier containers still `held`: those
		// containers are dead (the base-still-running gate above holds this job until none of the run's is alive here),
		// and their real spend is unknown, so the reservation already in every window is what they are charged
		// (`settleCrashed`, bookkeeping only, no window key moves). A settle that failed is logged and the run goes on: the
		// holds stay `held` and in the windows at the floor, which is the safe side, and nothing releases an earlier
		// container's hold but that container itself.
		if (armed) {
			const seq = await runBudgetLedger.nextSeq(runId);
			if (!Number.isSafeInteger(seq) || seq < 1) {
				log("run_budget_seq_failed", { code: typeof seq?.error === "string" ? seq.error : "unknown" });
				throw new InfraRetry("the run's container number could not be taken", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
			}
			durable.seq = seq;
			holdSeq = seq;
			if (isRecovery) {
				const crashed = await runBudgetLedger.settleCrashed(runId, seq);
				if (Array.isArray(crashed?.settled)) log("run_budget_settled_crashed", { holds: crashed.settled.length });
				else log("run_budget_settle_crashed_failed", { code: typeof crashed?.error === "string" ? crashed.error : "unknown" });
			}
		}

		// DOLLAR windows (issue #501, part 3), after EVERY job-count reserve and before the container: the last gate
		// before the spend line (CONST-BUDGET-BEFORE-TOKENS). Every free gate and every job-count ledger come first, so
		// a refusal anywhere above never touches a dollar counter. The amount is the job's per-job cost cap, which the
		// runner enforces before every call, so it bounds what the run can spend; the worker needs no prices.
		let containerJob = job;
		// Issue #1254: a forge job of a project whose roadmap its jobs may change is offered the roadmap tools and told where
		// the roadmap stands (`/job/roadmap-lanes.json`); what it asks applies when it completes. Never a merge review, an
		// answer draft or a watch decision, which decide one thing each. A read that fails arms nothing: the job runs.
		let roadmapEditProject = null;
		const ownRoadmapPrefix = ownPrefixOf(job);
		if (typeof pickupProject === "string" && ownRoadmapPrefix !== null && !job.answerDraft && job.purpose !== "merge-review" && !job.council && !job.taskDraft && !job.fixDraft && !job.watch && typeof prepared?.jobDir === "string") {
			try {
				const lanes = await roadmapEditOf({ project: pickupProject, own: ownRoadmapPrefix });
				if (lanes) {
					writeFileSync(join(prepared.jobDir, ROADMAP_LANES_FILE), `${JSON.stringify(lanes)}\n`, { mode: 0o644 });
					// A central list that names the project, and lets its projects' jobs edit it, stands in the same file
					// (`lists`), and the `list` argument is offered (PI_ROADMAP_LISTS) only then: a list whose declaration says
					// `projectEdits: false` is never in it (issue #1346).
					containerJob = { ...containerJob, roadmapEdit: true, ...(Array.isArray(lanes.lists) && lanes.lists.length > 0 && { roadmapLists: true }) };
					roadmapEditProject = pickupProject;
				}
			} catch (error) {
				log("roadmap_edit_unarmed", { code: typeof error?.code === "string" ? error.code : "error" });
			}
		}
		// Issue #1328: a job whose trigger lets it propose a view, of a project alone, and none of the decisions above. Its one file is
		// read from `/outbox`, which a forge job has none of: it is given one, for that alone (PI_PROPOSE_VIEWS=only).
		let viewsProject = null;
		if (mayProposeView(job) && typeof pickupProject === "string" && typeof prepared?.jobDir === "string") {
			try {
				if (typeof prepared.outboxDir !== "string") {
					const outboxDir = join(prepared.jobDir, "outbox");
					mkdirSync(outboxDir, { recursive: true });
					prepared = { ...prepared, outboxDir };
				}
				viewsProject = pickupProject;
				containerJob = { ...containerJob, viewsOf: pickupProject };
			} catch (error) {
				log("view_propose_unarmed", { code: typeof error?.code === "string" ? error.code : "error" });
			}
		}
		// Issue #1008: the providers this attempt's subscription snapshots mark notional (a connection with no paid extra
		// usage, reserve-estimate.mjs `notionalConnection`). Their calls bill nothing: their model rows leave the ledgers
		// (`billedModelRows`), so no model window reserves or settles for them, and a job that reaches no billed route
		// reserves nothing at all (`reserveVerdict` below).
		const notional = notionalOf();
		const billedModelDollars = billedModelRows(modelDollars, notional);
		// Every dollar ledger this job reserves in: the deployment's windows, its repo or folder row's, and each model
		// row it may reach (scoped-limits.json version 2). ONE reservation over all of them, so a refusal in any window
		// gives back every key, the deployment's included.
		const ledgers = dollarLedgers(dollarCaps, { scope: scopedDollars, project: projectDollars, other: otherDollars, models: billedModelDollars });
		const modelPrefixes = new Map(billedModelDollars.map((m) => [m.keyPrefix, m.ref]));
		// The ledgers that settle to the JOB's cost (the deployment's, the repo or folder row's, the project row's), named
		// rather than derived as "not a model", so a ledger kind added later settles nowhere until it is put on a list.
		// `_other`'s ledger (issue #504 part B) settles to the job's cost too: its counter is what the unassigned work spent.
		const jobCostPrefixes = new Set([DOLLAR_KEY_PREFIX, scopedDollars?.keyPrefix, projectDollars?.keyPrefix, otherDollars?.keyPrefix].filter((p) => typeof p === "string"));
		// Issue #1606: a credit's money is in none of those windows. The job's own limit is set aside in the credit's count instead, and only
		// then is the key read, which joins the job's secret values here, so that every path that keeps those out of a log, a page or a
		// checkpoint keeps it out too. Refused: everything this job holds goes back, and it waits.
		const takeCredit = async (micros = null) => {
			const got = await creditSpend.take(micros);
			if (got.ok) secrets = { ...secrets, [creditName]: got.key };
			return got;
		};
		if (creditSpend !== null) {
			creditFacts.spend = creditSpend;
			const got = await takeCredit();
			if (!got.ok) throw new PlanCreditHold(got, { connection: creditSpend.login, provider: job.provider ?? null, model: job.model ?? null });
		} else if (ledgers.length > 0) {
			// A window needs a per-job cap (the settings invariant, `checkDollarInvariant`; for a scoped or model row, the
			// same rule), so a job with none here is a defect, a hand-built queue entry, or a dollar row in
			// scoped-limits.json on a deployment with no `maxCostUsd`: refused as configuration, before anything is
			// reserved, and the config arm below refunds every job-count slot.
			// Issue #1456: a trigger's "none" lands here too where the deployment sets no cap, so the refusal says what would give
			// the job one, in its comment and its log line. A window cannot hold "no limit", and letting the job past it would let
			// one trigger spend what the window says nobody may.
			if (job.maxCostMicros === null || job.maxCostMicros === undefined) {
				log("dollar_window_uncapped", { lifted: isNoLimit(job.maxCostUsd), fix: "set PI_MAX_COST_USD, or give the trigger a run.maxCostUsd in dollars" });
				throw Object.assign(configError("a dollar window is set but this job has no per-job cost cap to reserve"), { refusalComment: DOLLAR_WINDOW_UNCAPPED_COMMENT });
			}
			// Issue #503 part 7: a job that CANNOT spend reserves nothing. Every model it may call is served by a declared
			// endpoint and zero-rated, so its container runs under a per-job cap of 0, which the runner's cost guard holds
			// before every call: a call whose bound is above 0 is refused, so the job's spend is 0 by construction, not
			// by trust in the cost table. The capability gate above already required `costCap` of this job's image (the
			// job carried a non-null cap), so an image that would ignore the 0 never gets here. A cap that is ALREADY 0
			// (a malformed queued value reads as 0, `effectiveCostCapMicros`) has nothing to reserve either.
			// Issue #1008: a job that reaches no BILLED route reserves nothing too: every route it may call, auxiliary
			// models and decision roles included, is on a notional subscription or zero-rated. Unlike the zero-rated job it
			// keeps its REAL cap: the runner admits its notional calls without a charge, and an image from before issue
			// #1008 counts them at list price under the cap, as it always did; a cap of 0 would make that image refuse every
			// one. Its settlement writes nothing, and `dollar_unreserved_spent` below names a billed cost that should not be.
			const refs = callableModelRefs(job);
			const verdict = reserveVerdict(job, { notional, modelEndpoints, builtinModel });
			if (verdict.reserve === "none") {
				if (verdict.zeroRated) containerJob = { ...containerJob, maxCostMicros: 0 };
				dollars = dollarsRecord({ reservedMicros: 0, settledMicros: 0, basis: "unreserved" });
				log("dollar_unreserved", { models: refs.length, ...(verdict.zeroRated ? {} : { notional: true }) });
			} else {
				let reservation;
				publishCounted(true);
				try {
					// Issue #645: an armed run never runs a container without a DURABLE record of its hold (run-budget-ledger.mjs's
					// contract), so a recovery after a crash can see it and settle it exactly once. Issue #1149: it reserves and
					// records in ONE script (`reserveHold`), the same windows `reserveDollars` reserves, from the same plan, so a
					// crash can never leave a reservation that no record names: reserving first and recording second left one, which
					// no settle path could see. Its answers are `reserveDollars`' own, plus `{ error }` (below).
					reservation = armed ? await runBudgetLedger.reserveHold(runId, durable.seq, { ledgers, amountMicros: job.maxCostMicros, now }) : await reserveDollars(redis, { ledgers, amountMicros: job.maxCostMicros, now, log });
				} catch (error) {
					// Valkey did not answer. reserveDollars tried to give back what it had added, key by key (a key it could
					// not is logged, dollar_giveback_error), so nothing is held by this job; the job-count
					// slots are refunded by the never-started arm below, and the job is retried: nothing started.
					publishCounted(false); // What may be left there was never spent, so no sum of spent money misses it.
					log("dollar_reserve_error", { code: typeof error?.code === "string" ? error.code : "error" });
					throw new InfraRetry("the dollar windows could not be reserved", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
				}
				if (armed && typeof reservation?.allowed !== "boolean") {
					// The ledger did not reserve. With a `hold`, Valkey failed or did not answer, so the script may have run whole:
					// the hold is MAYBE RECORDED, and goes to the never-started catch below as a recorded one (`holdRecorded`),
					// whose compare-and-set `releaseHold` runs after the script on the same connection and gives the windows back,
					// in its own step, only if it finds the hold held. Without one, nothing was reserved or recorded, and nothing is
					// given back.
					const code = typeof reservation?.error === "string" ? reservation.error : "unknown";
					if (!reservation?.hold) publishCounted(false);
					if (code === RUN_BUDGET_TOO_MANY_WINDOWS && !reservation.hold) {
						// Issue #1163: more dollar windows than a hold's record carries (`RUN_BUDGET_MAX_KEYS`), which only a job with
						// no model list meets, since it reserves in every model row of scoped-limits.json. Nothing was reserved or
						// recorded, and asking again meets the same windows, so it is refused as configuration, named in the log: a retry
						// as never-started would only meet it again.
						log("run_budget_too_many_windows", { windows: reservation.windows, max: RUN_BUDGET_MAX_KEYS });
						throw configError(`this run's dollar hold would cover ${reservation.windows} windows, more than the ${RUN_BUDGET_MAX_KEYS} a recoverable run's budget ledger records: give its trigger a model list (run.models), or remove model rows from scoped-limits.json`);
					}
					if (reservation?.hold) {
						dollarHold = reservation.hold;
						holdRecorded = true;
						holdUnanswered = true;
						log("run_budget_reserve_unanswered", { code });
					} else log("run_budget_hold_unrecorded", { code });
					throw new InfraRetry("the run's dollar hold could not be reserved and recorded", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null });
				}
				if (!reservation.allowed) {
					publishCounted(false);
					// Refused, and every dollar key it touched given back, best effort per key (the departure from the job-count
					// rule, see dollar-budget.mjs; a key that could not be is logged and the record says floor). Every held
					// job-count slot goes back too, last first: a ledger that did not issue the refusal gives back, the rule
					// the count ledgers follow among themselves above.
					// WHOSE NUMBER bound (issue #504 part B): `allocation-cap` when the refusing window's cap came from the applied split
					// or the envelope total (`capSource`), `dollar-cap` when it was the operator's own (a tie is the operator's). One
					// ledger and one window refused, and the reservation names both.
					const capSourceOf = (prefix) => (prefix === DOLLAR_KEY_PREFIX ? dollarCapSource : [scopedDollars, projectDollars, otherDollars].find((l) => l?.keyPrefix === prefix)?.capSource);
					const byAllocation = capSourceOf(reservation.ledger)?.[reservation.window] === "allocation";
					const refusalReason = byAllocation ? ALLOCATION_CAP_REASON : DOLLAR_CAP_REASON;
					const refunded = await refundLedgers(refusalReason);
					// The window is named and the amounts are not: the comment's reader may be an issue author, and the
					// amounts are the operator's, which the log carries. Which ledger refused is named too: the deployment,
					// the repo (a forge scope IS the repo the comment posts on), "this folder" (a local scope is a host path,
					// kept out of the comment and the log), or the model (operator configuration, never payload). The log
					// names a scoped or model ledger by its key prefix, a hash, never the scope string.
					const period = { day: "today's", week: "this week's", month: "this month's" }[reservation.window] ?? "a";
					// Two different states, told apart (PR #549's review): a window whose cap is BELOW one job's cap refuses every
					// such job until the operator changes a setting, which "no room left" would hide behind a wait that never ends.
					const capBelowJob = reservation.capMicros < job.maxCostMicros;
					// A project window (issue #499 part B) is "this project", for the job-count refusal's reason.
					const refusedBy = reservation.ledger === DOLLAR_KEY_PREFIX ? "deployment" : modelPrefixes.has(reservation.ledger) ? "model" : reservation.ledger === projectDollars?.keyPrefix ? "project" : reservation.ledger === otherDollars?.keyPrefix ? "other" : "scope";
					const whose = refusedBy === "deployment" ? "this deployment" : refusedBy === "model" ? `the model ${modelPrefixes.get(reservation.ledger)}` : refusedBy === "project" ? "this project" : refusedBy === "other" ? "the work outside the budget split's projects" : job.kind === "local" ? "this folder" : unqualifiedScope(scopedDollars.scope);
					// The allocation's own words (issue #504 part B): the number that bound is the split inside the operator's envelope,
					// which moves with the next priorities plan or an envelope edit, so this text never tells its reader to raise a budget.
					const adjective = { day: "daily", week: "weekly", month: "monthly" }[reservation.window] ?? "";
					const allocationText = capBelowJob
						? `Refused: the ${adjective} share of the budget split for ${whose} is smaller than this run's cost limit, so no container was started and nothing was spent. The split changes with the next priorities plan or an envelope change. Not run.`
						: `Refused: ${period} share of the budget split for ${whose} has no room left for this run's cost limit, so no container was started and nothing was spent. Not run.`;
					await comment(
						job,
						byAllocation
							? allocationText
							: capBelowJob
							? `Refused: the ${{ day: "daily", week: "weekly", month: "monthly" }[reservation.window] ?? ""} dollar budget for ${whose} is smaller than this run's cost limit, so no run with this limit can start until the operator raises the budget or lowers the limit. No container was started and nothing was spent. Not run.`
							: `Refused: ${period} dollar budget for ${whose} has no room left for this run's cost limit, so no container was started and nothing was spent. Not run.`,
					);
					log("over_dollar_budget", { ledger: refusedBy, ...(refusedBy === "deployment" ? {} : { key: reservation.ledger }), ...(refusedBy === "model" ? { model: modelPrefixes.get(reservation.ledger) } : {}), window: reservation.window, reservedMicros: reservation.reservedMicros, capMicros: reservation.capMicros, amountMicros: job.maxCostMicros, ...(capBelowJob ? { capBelowJob: true } : {}), ...(byAllocation ? { source: "allocation" } : {}), refunded });
					const stranded = reservation.stranded > 0;
					const modelBasis = modelPrefixes.size === 0 ? null : stranded ? "floor" : "refunded";
					return { outcome: "policy", reason: refusalReason, exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: globalHeld(), dollars: stranded ? dollarsRecord({ reservedMicros: job.maxCostMicros, settledMicros: job.maxCostMicros, basis: "floor", modelBasis }) : dollarsRecord({ reservedMicros: job.maxCostMicros, settledMicros: 0, basis: "refunded", modelBasis }) }; // return => not retried
				}
				dollarHold = reservation.hold;
				// An armed run's hold is recorded by the step that reserved it; only then do its settle and release go through
				// the ledger's compare-and-set.
				if (armed) holdRecorded = true;
				publishDollarHold({ amountMicros: dollarHold.amountMicros, at: new Date(now).getTime() });
				countedParts.push({ micros: dollarHold.amountMicros, in: heldIn(dollarHold) });
				publishCounted(false);
				// Issue #761: every key holds the whole reservation until a settle or a release moves it, so every deployment
				// window the hold reserved in holds what this record states (`deploymentWindowsOf`). Each later path below
				// replaces `dollars`, with the windows that hold what IT states.
				dollars = dollarsRecord({ reservedMicros: job.maxCostMicros, settledMicros: job.maxCostMicros, basis: "floor", modelBasis: modelPrefixes.size > 0 ? "floor" : null, reservedIn: deploymentWindowsOf(dollarHold, { applied: 0, target: job.maxCostMicros, recorded: job.maxCostMicros, valkey: valkeyTag }) });
			}
		}

		// Issue #1567: what the holds this run settled before took, in all and by model window, and how many there were.
		// `tokensRecorded` is the same for the day's token counter.
		let tokensRecorded = 0;
		const paid = { micros: 0, models: new Map(), holds: 0 };
		const settleDollarHold = async ({ tokens, usage, trusted }) => {
			// Issue #1567: a run that waited paused settles at every wait and at its end, each time by what it used SO FAR under its whole
			// cap, and this hold takes what is new (`paid`). So no split of a run can count a call twice, or lose the floor one part earned.
			// A run that never waited has nothing before it, and its hold is its cap.
			const heldMicros = dollarHold.amountMicros;
			const reservedMicros = paid.micros + heldMicros;
			const { settledMicros: soFar, basis } = dollarSettlement({ tokens, usage: usage ?? null, reservedMicros, trusted });
			const settledMicros = Math.max(0, soFar - paid.micros);
			// The deployment, the repo or folder and the project windows settle to the job's cost; each model window to its
			// own row of the usage ledger (`modelDollarSettlement`), never to the job's total.
			const models = new Map();
			for (const part of dollarHold.ledgers ?? []) {
				const ref = modelPrefixes.get(part.keyPrefix);
				if (ref === undefined) continue;
				const m = modelDollarSettlement({ ref, basis, tokens, usage: usage ?? null, reservedMicros, trusted });
				models.set(part.keyPrefix, { ref, part, m: { ...m, settledMicros: Math.max(0, m.settledMicros - (paid.models.get(part.keyPrefix) ?? 0)) } });
			}
			// Issue #645: a recorded hold is settled through the run's ledger, `held` -> `settled`, and only the call that
			// MOVED it adjusts a window key. Since issue #1156 that call is one script that moves every window of the hold by
			// its own delta too (`settleHold`), so no crash between the two leaves a settled hold whose windows keep the
			// reservation. Anything else leaves the reservation in every window, the floor, which is the safe side and what
			// the record then says: "not-held" (someone already finished it), or a ledger error, after which the script may
			// have run whole, so the record names no window as holding it (`unanswered`), as an unanswered reserve's does.
			let ledgerMoved = true;
			let unanswered = false;
			publishCounted(true);
			if (holdRecorded) {
				const moved = await runBudgetLedger.settleHold(runId, holdSeq, dollarHold, { deltas: holdDeltas(dollarHold, (prefix) => (jobCostPrefixes.has(prefix) ? settledMicros : models.get(prefix)?.m.settledMicros ?? null)) });
				ledgerMoved = moved?.moved === true;
				unanswered = !ledgerMoved && moved !== "not-held";
				if (ledgerMoved) logSettledKeys(dollarHold.keys, moved.statuses, log);
				else log("run_budget_settle_skipped", { result: typeof moved === "string" ? moved : typeof moved?.error === "string" ? moved.error : "unknown" });
			}
			// A part the ledger's script settled moved whole with the hold; an unrecorded hold settles part by part here.
			const settlePart = (part, target) => (holdRecorded ? { applied: part.keys.length, of: part.keys.length } : settleDollars(redis, part, target, { log }));
			const jobPart = holdPart(dollarHold, (prefix) => jobCostPrefixes.has(prefix));
			const { applied, of } = ledgerMoved ? await settlePart(jobPart, settledMicros) : { applied: 0, of: 1 };
			let modelBasis = null;
			for (const { ref, part, m } of ledgerMoved ? models.values() : []) {
				const done = await settlePart({ amountMicros: heldMicros, keys: part.keys }, m.settledMicros);
				// The deployment rule below, per model window: a fault that adjusted none of its keys left the reservation.
				const mBasis = done.applied === 0 && done.of > 0 && m.settledMicros !== heldMicros ? "floor" : m.basis;
				paid.models.set(part.keyPrefix, (paid.models.get(part.keyPrefix) ?? 0) + (mBasis === "floor" ? heldMicros : m.settledMicros));
				modelBasis = modelBasis === "floor" || mBasis === "floor" ? "floor" : "metered";
				// The model is operator configuration (a scoped-limits row), and the key a hash; no value but the amounts.
				log("dollar_model_settled", { model: ref, key: part.keyPrefix, settledMicros: m.settledMicros, basis: mBasis });
			}
			// A fault that adjusted no key leaves the whole reservation in every window, which is a floor whatever the
			// basis would have been, and the record says so. A partial one is logged (dollar_settle_error) and recorded
			// as computed: the keys that were adjusted hold the settled amount.
			if (!ledgerMoved && modelPrefixes.size > 0) modelBasis = "floor";
			const kept = applied === 0 && of > 0 && (settledMicros !== heldMicros || !ledgerMoved);
			// Issue #761: the deployment windows whose keys hold what this record states, along the keys the settle walked
			// (`jobPart`, the deployment's first): a key it moved holds the settled amount, one it did not the reservation.
			const reservedIn = unanswered ? null : deploymentWindowsOf(jobPart, { applied, target: settledMicros, recorded: kept ? heldMicros : settledMicros, valkey: valkeyTag });
			paid.micros += kept ? heldMicros : settledMicros;
			paid.holds += 1;
			// A run that waited may have reserved in two days' windows, so its record names none.
			dollars = dollarsRecord({ reservedMicros, settledMicros: paid.micros, basis: kept ? "floor" : basis, modelBasis, reservedIn: paid.holds === 1 ? reservedIn : null });
			dollarHold = null;
			publishDollarHold(null);
			// Until the record says it: a run that waits for a person has none for as long as it waits.
			countedParts.splice(-1, 1, { micros: kept ? heldMicros : settledMicros, in: reservedIn ?? {} });
			publishCounted(unanswered);
			log("dollar_settled", { reservedMicros: dollars.reservedMicros, settledMicros: dollars.settledMicros, basis: dollars.basis, ...(modelBasis !== null ? { modelBasis } : {}) });
		};

		// Issue #642: ONE trail comment says who answered from the operator console and quotes what (console-answer.mjs:
		// mentions neutralised, no control byte). Posted HERE, after every pre-spend gate and every reserve has passed and
		// just before the container starts, so the issue never reads "answered" above a refusal that then dropped the
		// answer (a `not-parked`, a missing session store, a cap); and still before the provider is called, so it spends
		// nothing (CONST-BUDGET-BEFORE-TOKENS). The `comment` adapter posts as the deployment's own identity, which the
		// receiver's self-guard drops as `self`, so the trail never starts a job. A `console` field whose name is not a
		// console token's (a hand-built queue entry; enqueueForgeJob refuses one) posts nothing.
		//
		// ONCE PER JOB, not once per attempt: a forge job has `attempts: 2`, so an InfraRetry after this point re-runs every
		// gate and would reach here again, and a console retry of a failed answer job is the same job id again. The claim
		// is `SET console:trail:<jobId> 1 NX PX CONSOLE_TRAIL_CLAIM_MS` (the retention of a forge job's data, so the claim
		// outlives every way the same id can come back), and only the attempt that set it posts. On a Valkey error the trail
		// is SKIPPED and logged, never posted blind: at most once is the promise, because a duplicate trail reads on the forge
		// as a second answer, while a missing one leaves the answer in the job and the audit log. Never throws: the trail is
		// provenance, and a failed claim is no reason to refuse a job every gate has admitted.
		if (job.parkedReply === true && job.console !== undefined) {
			const by = consoleAnswerBy(job.console);
			if (by === null) log("console_answer_by_invalid", { kind: job.kind ?? null });
			else if (await claimConsoleTrail(redis, job, log)) await comment(job, answerTrailComment(by, job.trigger?.comment?.body, job.console?.draftRunId, consoleForOf(job.console)?.for));
		}

		// The user the gate above decided is the user that runs: one answer, never two call sites that agree.
		// Issue #545: an image that declares `exitAuth` is handed a per-job key on stdin and signs its exit line with it, and
		// then only a signed line is read (run-container.mjs, run-history.mjs `authenticExitLines`). An image that does not
		// declare it is read as before, under the #542 trust rule below alone.
		const exitAuth = (img.capabilities ?? []).includes(EXIT_AUTH_CAPABILITY);
		// Issue #686: an image whose runner can mirror its transcript over stderr. Handed as a fact; runContainer arms it only
		// on a venue that copies (`transcript: "stdio"`) and only beside a key, so every other run is called as before.
		const transcriptStderr = (img.capabilities ?? []).includes(TRANSCRIPT_STDERR_CAPABILITY);
		// Issue #686, part 2: an image whose runner reads steer frames on stdin. Handed as a fact, like the one above;
		// runContainer arms it only for a steer job on a venue that copies, so every other run is called as before.
		const steerStdin = (img.capabilities ?? []).includes(STEER_STDIN_CAPABILITY);
		// Issue #888 (REQ-JOB-ACTIVITY-LIMITS): the activity watch, for a job index.mjs gave limits to (`deps.activityLimits`,
		// job-limits.mjs `effectiveJobLimits`) on an image whose runner has one (`idleWatch`). run-container arms it only
		// with a channel for the counters and then hands the job's wall clock over to it, unless `keepWallClock`: a job
		// holding a credential that expires while it runs (a subscription snapshot's deadline, a GitHub App token's hour)
		// keeps the 30-minute wall clock, with the watch still stopping it sooner when it is idle. Why the wall clock stays
		// is said to the record (`noteActivity`), `limits.why`.
		const activityLimits = deps.activityLimits ?? null;
		// Issue #1264: each token as the host holds it now. A clone and the money gates lie between the pickup's answer and here, long
		// enough for a renewal or a sign-out; one that is gone costs this attempt nothing, and the next one, where
		// there is one, says why.
		if (mcpHeld.length > 0) {
			const read = await mcpGrants(mcpSignIn, { grants: mcpHeld });
			if (read.ok !== true) throw new InfraRetry("an MCP sign-in changed before the container started", { reason: "container-never-started", budgetReserved: true, provider: job.provider ?? null, model: job.model ?? null });
			mcpHeld = read.grants;
		}
		// Issue #1055: the job's ceiling, for the runner's warning at 70% of it (index.mjs `timeLimit`: the whole limit and
		// a reader of what is left). Handed to every image: an older runner ignores the two variables and warns nothing, so
		// no capability gates them. A malformed one is none, never a refusal: the timer still stops the job.
		const timeLimit = deps.timeLimit !== null && typeof deps.timeLimit === "object" && Number.isSafeInteger(deps.timeLimit.limitMs) && deps.timeLimit.limitMs > 0 && typeof deps.timeLimit.left === "function" ? deps.timeLimit : null;
		let activityWatch = null;
		let credentialRefresh = null;
		// Issue #1567: whether the job holds a credential that runs out, which a paused one must be able to renew.
		let expiringCredential = subscriptionAuth.length > 0;
		if (activityLimits !== null && typeof activityLimits === "object") {
			const caps = img.capabilities ?? [];
			const idleWatch = caps.includes(IDLE_WATCH_CAPABILITY);
			// When the job's forge token expires (epoch ms; only a GitHub App's does), or null. A seam that throws reads as a token
			// that does expire, 50 minutes after this mint (an installation token's hour, with room), never as one that does not.
			const forgeExpiresAt = typeof token === "string" && typeof deps.tokenExpiresAt === "function" ? await Promise.resolve(deps.tokenExpiresAt(job, token)).catch(() => Date.now() + 50 * 60_000) : null;
			const forgeExpires = Number.isSafeInteger(forgeExpiresAt);
			expiringCredential = expiringCredential || forgeExpires || mcpHeld.some(mcpGrantEnds);
			const credential = subscriptionAuth.length > 0 ? "subscription" : forgeExpires ? "forge-token" : mcpHeld.some(mcpGrantEnds) ? "mcp-sign-in" : null;
			if (idleWatch) activityWatch = { idleMs: activityLimits.idleMinutes * 60_000, stallMs: activityLimits.stallMinutes > 0 ? activityLimits.stallMinutes * 60_000 : null, keepWallClock: credential !== null, why: credential };
			// Issue #888, part 3: an expiring credential renewed while the job runs, on an image whose runner applies it and a
			// deployment that can renew each kind it holds. run-container arms it on a venue that binds the drop folder, and
			// only then lets the watch take the wall clock over; elsewhere the job keeps the 30 minutes, as without it.
			const renewsForge = !forgeExpires || typeof deps.refreshForgeToken === "function";
			const renewsSubscriptions = subscriptionAuth.length === 0 || typeof deps.extendSubscriptionAuth === "function";
			// A server's token without an end is watched too: a new sign-in replaces it, and the old one may be over then.
			if (idleWatch && (credential !== null || mcpHeld.length > 0) && caps.includes(CREDENTIAL_REFRESH_CAPABILITY) && renewsForge && renewsSubscriptions) {
				credentialRefresh = {
					forge: forgeExpires ? { expiresAt: forgeExpiresAt, mint: forgeTokens.renewing(() => deps.refreshForgeToken(job)) } : null,
					subscriptions: subscriptionAuth,
					extend: (snapshot, options) => deps.extendSubscriptionAuth(snapshot, options),
					...(typeof deps.currentSubscriptionAuth === "function" ? { current: deps.currentSubscriptionAuth, watch: deps.watchSubscriptionAuth } : {}),
					...(mcpHeld.length > 0 ? { mcpCurrent: currentMcpGrant, mcpWatch: watchMcpGrant } : {}),
				};
			}
			// Said once per image per process: every job on it keeps the 30-minute limit until it is rebuilt, and a line per job
			// would say the same thing on every run. The image's NAME only, never its digest or labels.
			else if (!IMAGES_WITHOUT_IDLE_WATCH.has(img.image ?? "")) {
				if (IMAGES_WITHOUT_IDLE_WATCH.size < 64) IMAGES_WITHOUT_IDLE_WATCH.add(img.image ?? "");
				log("idle_watch_unavailable", { image: img.image ?? null, reason: "image" });
			}
			if (!idleWatch) {
				try {
					deps.noteActivity?.({ basis: "wall-clock", why: "image" });
				} catch {}
			}
		}
		// Issue #645: a FRESH armed run seeds the checkpoint store from its clone, now, before the container: the one moment
		// the workspace's `.git` is still the worker's own (workspace-checkpoint.mjs `primeBase`). After every reserve, so a
		// refused job never writes to the store. A recovery's base is already there. A base that could not be primed means
		// no checkpoint of this run can ever be restored: the run goes on unprotected and the record says so.
		let checkpointArgs = null;
		const baseSha = isRecovery ? manifest.workspace.baseSha : prepared.sha;
		if (armed) {
			if (!isRecovery) {
				const objectFormat = typeof baseSha === "string" && baseSha.length === 64 ? "sha256" : "sha1";
				let primed = null;
				try {
					primed = await workspaceCheckpointer.primeBase({ runId, workspace: prepared.workspace, baseSha, objectFormat });
				} catch {
					primed = null;
				}
				if (primed?.ok !== true) {
					durable.recoverSkipped = "base-unprimed";
					log("recover_base_unprimed", { reason: typeof primed?.skipped === "string" ? primed.skipped.slice(0, 40) : "error" });
				}
			}
			// The live checkpointer's open arguments (run-checkpoint.mjs): the run, this container's number, the base, and
			// the values a snapshot must refuse to store (the job's token and its resolved secrets). `attempt` IS the
			// container number: unique across retries and recoveries, which a BullMQ attempt count is not. `meta` is what the
			// manifest records and a recovery judges above: never a string the job chose.
			const secretValues = [token, ...Object.values(secrets ?? {}), ...Object.values(secretFiles ?? {})].filter((v) => typeof v === "string" && v !== "");
			checkpointArgs = { runId, attempt: durable.seq, baseSha, branch: null, secretValues, meta: { piVersion, imageDigest: img.imageDigest ?? null, venue: resolveBackendName(job, blessedBackends[0]), provider: job.provider ?? null, model: job.model ?? null, ...(job.modelSelection ? { modelSelection: { ref: `${job.provider}/${job.model}`, billing: storedBilling(job.modelSelectionBilling ?? null, payerOf(job, job.provider)), binding: job.modelSelectionBinding ?? null } } : {}) } };
		}
		if (job.watch?.stage === "decision") await deps.watchRuntime?.started(job);
		if (subscriptionAuth.length > 0 && !(await validateSubscriptionAuth(subscriptionAuth))) {
			const signedOut = await subscriptionSignedOut(subscriptionAuth);
			if (signedOut !== null) throw new LoginSignedOutHold("its subscription login was signed out before the container start", { connection: signedOut, provider: job.provider ?? null, model: job.model ?? null });
			throw new InfraRetry("subscription binding changed before container start", { fault: "provider", reason: "container-never-started", budgetReserved: true });
		}
		if (creditSpend !== null) {
			const stands = await creditSpend.stands();
			if (!stands.ok) throw new PlanCreditHold(stands, { connection: creditSpend.login, provider: job.provider ?? null, model: job.model ?? null });
		}
		// Issue #800: the commit the repository's part of this run came from, beside the image's facts. Noted here, the last
		// thing before the container, and not at the prepare above: a refusal between the two loaded nothing, so it has nothing
		// to point at, and its record stays byte-identical to what it was. Every way out from here keeps it, a retried attempt's too.
		if (deps.canaryFacts) deps.canaryFacts.loaded = loadedWithBase(deps.canaryFacts.loaded, baseSha);
		// Issue #918: the grant this container gets, recorded from here, where it is about to start, with its basis: the
		// proxy enforces it when the egress policy is on (`proxy`); with PI_EGRESS=0 no proxy stands between any job and the
		// device (`unenforced`), and the record says so rather than imply a binding nobody enforced.
		if (privateGrant.length > 0) privateFacts.value = { ids: privateGrant.map((e) => e.id), basis: egress?.proxy ? "proxy" : "unenforced" };
		if (notional.size > 0) notionalFacts.value = [...notional].sort();
		// Issue #1355: the steps this run's skill declares, read from the file the job is about to load, here for `loaded`'s
		// reason above and because everything that can change that file has happened: the canary's install, a recovery's and a
		// fork's restore. They are labels, so a failure here costs the labels and never the run.
		if (typeof skillStepsOf === "function") {
			try {
				stepFacts.value = (await skillStepsOf(job, prepared, { image: img.image ?? null, capabilities: img.capabilities ?? [] })) ?? null;
			} catch (error) {
				log("skill_steps_failed", { code: typeof error?.code === "string" ? error.code : "error" });
			}
		}
		// Issue #1309 part 3: a follow-up's container starts here, the last thing before it, and its claim says so first: what a
		// later attempt is asked and whether this was a try both hang on it. Not written, not started.
		if (isFollowUpStart(job)) {
			try {
				await noteFollowUpStart(job);
			} catch {
				throw new InfraRetry("this follow-up's start could not be written down", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: true });
			}
		}
		// Issue #1895: that this run reads what its task was given, for the page that shows it. Words alone, so a failure costs the run nothing. Not for a
		// command, whose prompt is its own, nor for a recovery, which goes on in the talk it had: neither was told, so the next run still is.
		if (given !== null && given.things.length > 0 && !job.command && job.recovery === undefined) {
			const noted = await deps.givenFiles.noteRead({ item: settledItem, run: String(deps.queueJobId ?? ""), things: given.things });
			if (noted.error !== undefined) log("task_given_read_unsaid", {});
		}
		// Issue #1311: whose forge token this job holds, for its record. Never a reason to fail: the token itself was minted already.
		const forgeTokenSource = typeof token === "string" && typeof deps.forgeTokenSource === "function" ? await Promise.resolve().then(() => deps.forgeTokenSource(job)).catch(() => null) : null;
		const containerArgs = () => ({ job: containerJob, token, prepared, ...(forgeTokenSource !== null ? { forgeTokenSource } : {}), ...(modelRelay.relay === true ? { modelRelay: { mode: modelRelay.mode } } : {}), checkSecretFilesPlacement: () => checkSecretFilesPlacement(job, { prepared }), secrets, ...(creditSpend !== null ? { mainCredential: creditName, planCredit: creditSpend.login } : mainDeclared !== null ? { mainCredential: mainDeclared } : {}), ...(roleDeclared !== null ? { secondaryCredential: roleDeclared } : {}), ...(Object.keys(secretFiles).length > 0 ? { secretFiles } : {}), ...(subscriptionAuth.length ? { subscriptionAuth } : {}), ...(mcpHeld.length > 0 ? { mcpGrants: mcpHeld } : {}), ...(bundleKeys !== null ? { bundleKeys } : {}), ...(stepFacts.value !== null ? { skillSteps: stepFacts.value } : {}), user: jobUser?.user ?? null, home: jobUser?.home ?? null, relabel: jobUser?.relabel === true, ...(modelEndpoints?.endpoints?.length > 0 ? { modelEndpoints } : {}), ...(privateGrant.length > 0 ? { privateEndpoints: privateGrant } : {}), ...(exitAuth ? { exitAuth: true } : {}), ...(transcriptStderr ? { transcriptStderr: true } : {}), ...(steerStdin ? { steerStdin: true } : {}), ...(jobSize ? { size: jobSize } : {}), ...(Number.isSafeInteger(jobUser?.hostCpus) ? { hostCpus: jobUser.hostCpus } : {}), ...(Number.isSafeInteger(cpuBudgetCenti) ? { cpuBudgetCenti } : {}), ...(Array.isArray(jobUser?.unenforced) && jobUser.unenforced.length > 0 ? { unenforced: jobUser.unenforced } : {}), ...(checkpointArgs !== null ? { recover: true, recovering: isRecovery, checkpoint: checkpointArgs } : {}), ...(activityWatch !== null ? { activityWatch, onActivityArmed: deps.onActivityArmed ?? null, requestStop: deps.requestStop ?? null, noteActivity: deps.noteActivity ?? null, noteNoStep: deps.noteNoStep ?? null, ...(credentialRefresh !== null ? { credentialRefresh } : {}) } : {}), ...(timeLimit !== null ? { timeLimit } : {}) });
		// Issue #1567 (DES-QUESTION-PAUSE): whether a question of this run may wait paused in its sandbox (`run.pauseHours`, read live at
		// pickup by index.mjs), and where it may not, why, for the page. A To do and an approval never wait: they are a person's for days.
		// Issue #1843: nor does a job of another agent: its question ends the run, and the answer starts one that goes on in the same talk.
		const pausePlan = !others && job.awaitInput === true && deps.questionRuntime && sourceRunId !== null ? deps.questionPause ?? null : null;
		let pauseWhy = pausePlan === null ? null : pausePlan.why ?? ((img.capabilities ?? []).includes(QUESTION_PAUSE_CAPABILITY) && exitAuth ? null : "image");
		// What the last question that waited was published as, so that a sandbox closed on it says nothing twice.
		let waited = null;
		// Where the default branch stood as it went to wait, for what it is told came in since.
		let tipThen = null;
		// The job whose reply it last went on with.
		let answeredBy = null;
		// Issue #1622: while it waits, frozen or asleep, a comment on its item is the answer and no message to a run (`askLive`), whether this
		// run takes messages or another one on the item does. One that takes them has a relay, which says so at its freeze and registers it again
		// when it goes on; for one that does not, `asks` says both. A Valkey that is away holds neither the freeze nor the run.
		const asking = pausePlan === null || sourceRunId === null || job.kind === "local" ? null : { redis, runId: sourceRunId, targetKey: steerTargetOf(job).targetKey };
		const stillAsks = () => void (asking !== null && askLive(asking));
		const asks = async (on) => {
			if (asking === null || job.steer === true) return;
			let bound;
			await Promise.race([on ? askLive(asking) : unregisterLive(asking), new Promise((resolve) => { bound = setTimeout(resolve, PAUSE_SAY_MS); })]);
			clearTimeout(bound);
		};
		const startContainer = countingRelay(runContainer, credentialFacts);
		const startPausing = async ({ pausing, waking, used }) => {
			// Issue #1264: a container that goes on after a sleep starts as a first one does, with each server's token as the host holds it now.
			if (waking !== null && mcpHeld.length > 0) {
				const read = await mcpGrants(mcpSignIn, { grants: mcpHeld });
				if (read.ok !== true) throw new InfraRetry("an MCP sign-in changed while the run that goes on slept", { reason: "container-never-started", budgetReserved: true });
				mcpHeld = read.grants;
			}
			if (waking !== null) await asks(false);
			// Issue #1311: a run that goes on after a sleep starts a container of its own, so the relay has to answer for it too.
			if (waking !== null && modelRelay.relay === true && (await askRelay()).relay !== true) throw new InfraRetry("the model relay does not answer for a run that goes on", { reason: "container-never-started", budgetReserved: true });
			const args = containerArgs();
			if (waking !== null && args.credentialRefresh) {
				let renewed;
				try {
					renewed = await renewedForStart(args.credentialRefresh);
				} catch (cause) {
					throw new InfraRetry("the credentials of a run that goes on could not be renewed", { fault: "provider", cause, reason: "container-never-started", budgetReserved: true });
				}
				Object.assign(args, { credentialRefresh: renewed.refresh }, renewed.token !== undefined ? { token: renewed.token } : {}, args.subscriptionAuth ? { subscriptionAuth: renewed.refresh.subscriptions } : {});
			}
			return startContainer({ ...args, ...(used === null ? {} : { job: withWhatIsLeft(args.job, { ...used, paidMicros: creditSpend?.paidMicros ?? paid.micros }) }), pausing: { ...pausing, asks, expiring: expiringCredential, skipped: (why) => (pauseWhy = why) }, waking });
		};
		const pauseAsk = pausePlan === null || pauseWhy !== null ? null : makePauseAsk({
			job, runId: sourceRunId, runtime: deps.questionRuntime, council: deps.councilRuntime ?? null,
			capped: () => Number.isSafeInteger(job.maxCostMicros),
			mayStart: pausePlan.mayStart,
			claimed: (record) => (answeredBy = record.answer?.decisionId ?? null),
			settled: settledFor === null ? null : async (entries) => deps.settled.forRun({ item: settledItem, scope: job, answered: entries }),
			moved: async () => pausePlan.moved(job, await tipThen),
			placed: pausePlan.placed,
			async publish(facts) {
				// Issue #1311: a wait is an end for the forge token, since nothing uses one in a frozen container. The thaw and the start after
				// a sleep both mint a new one first; where nothing could, the job does not wait (`expiringCredential`). Its question is not held up.
				if (credentialRefresh?.forge) void forgeTokens.release();
				const handoff = readQuestionHandoff({ dir: requestHandoffDir(prepared), digest: facts.askDigest, redact: typeof prepared.questionRedact === "function" ? prepared.questionRedact : undefined, secrets: prepared.credentialSecretValues ?? [], forge: prepared.requestForge ?? null });
				if (handoff.refused) log("question_file_refused", { reason: handoff.refused });
				if (handoff.refused || !handoff.ask || isTodo(handoff.ask)) return { why: isTodo(handoff.ask) ? "todo" : "failed" };
				await pausePlan.keepFiles({ facts, prepared });
				if (deps.finishLines && prepared.doneMeansAsked === true && typeof facts.doneMeansDigest === "string") {
					const wrote = readDoneMeans({ dir: requestHandoffDir(prepared), digest: facts.doneMeansDigest, redact: typeof prepared.questionRedact === "function" ? prepared.questionRedact : undefined });
					if (!wrote.refused) await deps.finishLines.drafted({ item: workItemOf(job.kind, job.repo, job.target), lines: wrote.lines, runId: sourceRunId });
				}
				if (handoff.ask.request) handoff.ask.request = settleRequestImages(handoff.ask.request, { kept: prepared.keptFiles ?? null, host: hostName });
				const facted = await deps.questionRuntime.afterRun({ job, rawJob: deps.rawApprovalJob ?? job, runId: sourceRunId, startedAt: now.getTime(), handoff, parked: true, verified: true, waits: true, queue: deps.queueName ?? null }).catch(() => null);
				// Issue #1857: kept out by an answer another run works on, so this one waits for nothing and asks once more as it ends, where it is put behind that answer.
				if (!facted?.question || facted.failed || facted.kept) return { why: "failed" };
				waited = { digest: facts.askDigest, facts: facted, request: handoff.ask.request ? requestCounts(handoff.ask.request, { choices: Array.isArray(handoff.ask.choices) ? handoff.ask.choices.length : 0 }) : null };
				// The steps a run that ends on a fresh question takes, in their order: the window first, so that whatever its person does next is a job of its own.
				// Under a trigger that keeps its conversation, the marker as well, since a reply without the phrase answers there, and what was
				// held for this run while it asked, which is an answer too.
				const keepsTalk = askModeOf(job) === "resume";
				const several = (handoff.ask.request?.questions?.length ?? 0) > 1;
				if (keepsTalk) await parkedLabel(job, true);
				if (job.kind !== "local") await Promise.resolve().then(() => releaseParkedWindow(answeredBy)).catch(() => {});
				const taken = keepsTalk ? await Promise.resolve().then(takeHeldReplies).catch(() => null) : null;
				if (taken?.taken === "here" || taken?.taken === "other") await comment(job, HELD_TAKEN_COMMENT);
				else if (facted.opened && job.kind !== "local") await comment(job, questionOpenComment(facted.opened.options, { waits: true, set: several, where: todoPlaceOf(handoff.ask.request)?.where }));
				// Issue #1474: a folder's task has no default branch that moves, no window and no comment, and only a person answers it.
				if (job.kind !== "local") tipThen = pausePlan.tip(job).catch(() => null);
				const council = deps.councilRuntime && job.kind !== "local" ? await deps.councilRuntime.afterPark({ job, project: pickupProject ?? null, baseSha: prepared.sha ?? null, request: { kind: "question", id: facted.question.id, generation: facted.question.generation }, taken: Boolean(taken?.taken) }) : null;
				// Issue #1326: said as it starts to wait, and never again when its sandbox sleeps, wakes or is closed.
				if (deps.needsPerson && !taken?.taken && (facted.opened || keepsTalk)) deps.needsPerson({ ...askedEventOf(handoff.ask), priority: waited.request?.priority ?? null, ...todoPlaceOf(handoff.ask.request), jobId: String(deps.queueJobId ?? sourceRunId ?? ""), id: facted.question.id, generation: facted.question.generation, kind: "question" }, council);
				return { question: facted.question, closing: { question: facted.question, provider: job.provider ?? null, model: job.model ?? null } };
			},
			async settle({ tokens, usage }) {
				const spent = tokens?.total ?? 0;
				if (tokenCap !== null && tokenCap !== undefined && spent > tokensRecorded) await recordSpend(redis, spent - tokensRecorded, { now: new Date() }).catch((err) => log("token_spend_error", { reason: err?.message }));
				tokensRecorded = Math.max(tokensRecorded, spent);
				if (dollarHold !== null) await settleDollarHold({ tokens, usage, trusted: true });
				await creditSpend?.settle({ tokens, usage, trusted: true });
				return { budgetReserved: true, exitCode: 0, ...(dollars !== null ? { dollars } : {}) };
			},
			async reserve() {
				if (tokenCap !== null && tokenCap !== undefined) {
					const day = await checkTokenCap(redis, { cap: tokenCap, now: new Date() }).catch(() => null);
					if (day === null) return { wait: true };
					if (day.allowed === false) return { why: "budget" };
				}
				if (creditSpend !== null) {
					const left = job.maxCostMicros - creditSpend.paidMicros;
					if (left <= 0) return { why: "budget" };
					const got = await takeCredit(left);
					return got.ok ? { ok: true } : got.why === "count-unknown" ? { wait: true } : { why: "budget" };
				}
				// A job that reserved nothing at its start has nothing to reserve now either.
				if (paid.holds === 0) return { ok: true };
				const left = job.maxCostMicros - paid.micros;
				if (left <= 0) return { why: "budget" };
				const at = new Date();
				let reservation;
				try {
					if (armed) {
						const seq = await runBudgetLedger.nextSeq(runId);
						if (!Number.isSafeInteger(seq) || seq < 1) return { wait: true };
						holdSeq = seq;
						publishCounted(true);
						reservation = await runBudgetLedger.reserveHold(runId, seq, { ledgers, amountMicros: left, now: at });
						if (typeof reservation?.allowed !== "boolean") {
							// It may have run whole: given back by the hold's own step where it did, and asked for again.
							const back = reservation?.hold ? await runBudgetLedger.releaseHold(runId, seq, reservation.hold) : null;
							if (back === null || back === "not-held" || back?.moved === true) publishCounted(false);
							return { wait: true };
						}
					} else {
						publishCounted(true);
						reservation = await reserveDollars(redis, { ledgers, amountMicros: left, now: at, log });
					}
				} catch (error) {
					publishCounted(false);
					log("dollar_reserve_error", { code: typeof error?.code === "string" ? error.code : "error" });
					return { wait: true };
				}
				if (!reservation.allowed) {
					publishCounted(false);
					return { why: "budget" };
				}
				dollarHold = reservation.hold;
				holdRecorded = armed;
				publishDollarHold({ amountMicros: left, at: at.getTime() });
				countedParts.push({ micros: left, in: heldIn(dollarHold) });
				publishCounted(false);
				return { ok: true };
			},
			async unreserve({ ran = false } = {}) {
				if (ran) await creditSpend?.settle({ tokens: null, usage: null, trusted: false });
				else await creditSpend?.release();
				if (dollarHold === null) return;
				const hold = dollarHold;
				dollarHold = null;
				publishDollarHold(null);
				publishCounted(true);
				const back = ran ? false : holdRecorded ? (await runBudgetLedger.releaseHold(runId, holdSeq, hold))?.moved === true : (({ applied, of }) => applied === of)(await releaseDollars(redis, hold, { log }));
				if (back) countedParts.pop();
				if (back || ran) publishCounted(false);
				if (back) return;
				// Nobody can say it went back, or that nothing of it was used (`ran`), so it is spent: the floor every other failed give-back keeps.
				paid.micros += hold.amountMicros;
				dollars = dollarsRecord({ reservedMicros: job.maxCostMicros, settledMicros: paid.micros, basis: "floor", modelBasis: modelPrefixes.size > 0 ? "floor" : null });
			},
		});
		// Issue #1470: the run an answer started says on its question that its container starts here, so that only one that never
		// did gives the answer back. Not written, not started, for the reason above.
		if (deps.questionTaken) {
			const noted = await deps.questionRuntime.started(deps.questionTaken);
			if (noted.ok !== true) throw new InfraRetry("the start of the run that takes this answer could not be written down", { reason: "container-never-started", provider: job.provider ?? null, model: job.model ?? null, budgetReserved: true });
			questionStartedAt = noted.at;
		}
		// Issue #1308: the run's outcome begins here, the last free moment before its container. Never awaited, and it never throws.
		deps.noteOutcomeStart?.();
		// Issue #1508: the issue's working marker goes on here, as its container starts, after every free gate, the reserve and
		// the pickup's lock and scope waits, so a job refused or deferred before this point never puts it on. Before
		// `containerAsked`, which must stand right before the container is asked for: the write never throws, but the collects
		// below read `containerAsked` as "a container may have run" (dispatcher-wiring.test.mjs pins the pair). Once per job:
		// a fallback attempt of the same job finds it on. `runJob` takes it off when the job's run ends, whatever the outcome.
		// A job already stopped (a cancel, its time) or a stopping worker puts none on: the container will not start.
		if (job?.target?.type === "issue" && deps.working && deps.working.add === null && deps.workingAborted?.() !== true && deps.workingShuttingDown?.() !== true) {
			deps.working.add = Promise.resolve().then(() => workingLabel(job, true, { queueJobId: typeof deps.queueJobId === "string" ? deps.queueJobId : null })).catch(() => {});
			if (!(await settledWithin(deps.working.add, deps.workingLabelBoundMs))) log("working_label_slow", { jobId: typeof deps.queueJobId === "string" ? deps.queueJobId : null, step: "on" });
		}
		containerAsked = true;
		const { canaryLoad: canaryLoadOfRun = null, agentTalk = null, refusedTools = null, loaded: loadedOfRun = null, thinkingLevel: thinkingOfRun = null, code, aborted, abortReason, turns, tokens, session, usage, context, detached, cutShort = false, exitReason, approval: approvalMetadata = null, askDigest = null, approvalDigest = null, doneMeansDigest = null, mainVerdictDigest = null, exitWhy = null, exitCostRefusal = null, exitLineCode = null, exitAuth: exitAuthResult = null, providerFailure = null, providerRefusal = null, refusedCalls = null, waitDigest = null, exitOomKilled = false, memoryLimit = null, resources: ranResources = null, progress: ranProgress = null, skillSteps: ranSteps = null, pauseClosed = false, pauseSkipped = null, roadmapMoves: roadmapMovesOfRun = null, checkpoint: ranCheckpoint = null, recovery: ranRecovery = null, lingering = false, clientKilled = false, started = null, unbegun = false, cancelRequested = false, workerShuttingDown = false } = await ranNoting(() => (pauseAsk === null ? startContainer(containerArgs()) : runWithPauses({ ...deps.questionPause.run, start: startPausing, ask: pauseAsk, touch: () => (keepJobDirYoung(prepared.jobDir), stillAsks()) }).finally(() => asks(false))), credentialFacts);
		// Issue #1470: stopped while the runtime had not been asked for a container yet (a cancel, the job's time), so the answer this
		// run took is given back with the refusal. One stopped later may have run, and keeps it.
		if (questionStartedAt !== null && aborted === true && clientKilled !== true && started === false) {
			await deps.questionRuntime.notStarted({ ...deps.questionTaken, at: questionStartedAt });
			questionStartedAt = null;
		}
		// Issue #1470: a run that parked on a To do was not answered by whatever went on with its conversation: its report is
		// counted when the console's answer is taken, and a comment answered nothing.
		const answeredPark = prepared.session?.parkedSource?.todo === true ? undefined : prepared.session?.parkedSource;
		// A phrase-prefixed comment uses ordinary routing, but resuming this exact parked transcript still
		// answers its question. A held receipt also identifies an answer whose legacy source cannot be proved.
		if (!deps.approvalRequest && job.byCouncil !== true && session?.resumed === true && (job.parkedReply === true || typeof job.trigger?.comment?.body === "string" && (answeredPark || Number.isSafeInteger(job.replyReceivedAt)))) {
			if (answeredPark) {
				const receivedAt = Number.isSafeInteger(deps.replyReceivedAt) ? deps.replyReceivedAt : now.getTime();
				await deps.recordTouch({ runId: answeredPark.runId, cause: "question-answer", at: Math.max(answeredPark.at, receivedAt), receivedAt: Math.max(answeredPark.at, receivedAt), answerSource: job.console?.draftRunId ? "draft" : job.console?.by === "panel" ? "panel" : job.console ? "console" : "forge", ...(job.console?.draftRunId ? { draftRunId: job.console.draftRunId } : {}), parkedAt: answeredPark.at, scopeId: touchScopeOf(job, hostName), project: pickupProject ?? undefined, nonce: sourceRunId });
			} else {
				deps.recordTouchGap();
				log("touch_lineage_unavailable", { reason: "source-unavailable" });
			}
		}
		// Issue #917, writer 2 of REQ-QUESTION-LIFECYCLE: the run that resumed the asking run's own transcript closes that
		// run's question record, whatever way this run then ends (the answer was taken the moment the transcript resumed).
		// Nothing else here can: an unrelated run on the item resumes no such transcript.
		if (session?.resumed === true && answeredPark && deps.questionRuntime && sourceRunId) {
			try {
				const resumed = await deps.questionRuntime.resumed({ job, askedRunId: answeredPark.runId, runId: sourceRunId });
				// Issue #1240: the record says only that a reply resumed the run, so a council is told what the reply chose here.
				for (const id of resumed?.closed ?? []) await deps.councilRuntime?.decided({ kind: "question", id, at: deps.replyReceivedAt ?? null, reply: job.trigger?.comment?.body ?? null, phrase: job.trigger?.matched?.phrase ?? null, who: approvalActor(job)?.id ?? null });
			} catch {
				log("question_resume_close_unavailable", {});
			}
		}

		containerRan = true;
		stepWaitDigest = waitDigest;
		watchPolicyRefused = code === EXIT_POLICY;
		watchUsage = Number.isFinite(tokens?.cost) && tokens.cost >= 0 ? { costUsd: tokens.cost } : null;
		billedPastBound = tokens?.boundExceeded > 0;
		answerUsage = { tokens };
		if (sourcePrimed && !lingering && !detached && !aborted && code === EXIT_COMPLETED) {
			const rootKey = sessionKeyFor(job).split(".")[0];
			const transcriptPath = join(prepared.session?.hostDir ?? prepared.live?.hostDir ?? join(prepared.jobDir, "session"), "current.jsonl");
			let pointSkipped = null;
			// Dead-container snapshots also make the completed boundary available without live recovery.
			if (typeof forkStore.capturePoint === "function") {
				try {
					const captured = await forkStore.capturePoint({ runId: sourceRunId, workspace: prepared.workspace, baseSha: prepared.sha, quiesced: "dead", kind: "exit", attempt: durable.seq ?? 0, transcriptPath, offset: lstatSync(transcriptPath).size, secretValues: [token, ...Object.values(secrets ?? {}), ...Object.values(secretFiles ?? {}), ...subscriptionAuth.flatMap((s) => Object.values(s.env ?? {})), ...(prepared.credentialSecretValues ?? [])].filter((v) => typeof v === "string" && v !== ""), meta: { piVersion, venue: resolveBackendName(job, blessedBackends[0]), provider: job.provider ?? null, model: job.model ?? null } });
					if (!captured?.ok) {
						pointSkipped = captured?.refused ?? captured?.skipped ?? "checkpoint-unavailable";
						log("fork_checkpoint_skipped", { reason: pointSkipped });
					}
				} catch { pointSkipped = "checkpoint-unavailable"; log("fork_checkpoint_skipped", { reason: "unavailable" }); }
			}
			let saved;
			try { saved = forkStore.publish({ runId: sourceRunId, sessionKey: rootKey, transcriptPath: join(prepared.session?.hostDir ?? prepared.live?.hostDir ?? join(prepared.jobDir, "session"), "current.jsonl"), baseSha: prepared.sha, venue: resolveBackendName(job, blessedBackends[0]), piVersion, attempt: durable.seq ?? 0 }); } catch { saved = { refused: "fork-source-unavailable" }; }
			archiveFacts.value = forkArchiveFact({ saved: saved?.ok === true, reason: saved?.refused, pointSkipped });
			log("fork_source_saved", saved?.ok ? { saved: true } : { saved: false, reason: saved?.refused ?? "unavailable" });
		}
		// Issue #596: what the container used, off its exit line, rebuilt by the sink (null from a runContainer that predates
		// the field). Every result and every throw below carries it, so a retried attempt's record says what it used too.
		resources = ranResources ?? null;
		if (deps.canaryFacts && job.packageCanary !== undefined) deps.canaryFacts.load = canaryLoadOfRun ?? null;
		// Issue #1409: the level the session ran at, carried on every way out like the canary's load, for the record's `thinking`.
		if (deps.canaryFacts && thinkingOfRun !== null) deps.canaryFacts.thinkingLevel = thinkingOfRun;
		if (deps.canaryFacts && loadedOfRun !== null) deps.canaryFacts.loaded = loadedWithBase(loadedWithImage(loadedOfRun, img), baseSha);
		progress = ranProgress ?? null;
		if (ranSteps !== null) stepFacts.value = ranSteps;
		// Issue #596: CONFIRMED killed for memory. The image's supervisor (image/runner/src/supervise.mjs) outlives the runner,
		// whose process tree it gives the highest OOM score, and when the runner dies of SIGKILL with the cgroup's
		// `oom_kill` above 0 it writes the signed line `code: 137, reason: "oom-killed"` (parseExitOomKilled). All three
		// facts must agree: that line, verified under this run's key (an unsigned line is a tool's), and the container's
		// own exit 137. Docker's `oom` event is not used: it fires also when only a child was killed and the job went on
		// to exit 0, and Podman has no such event at all (both measured in the issue #596 lab). And a fourth: the line's
		// `memPeak` at 90% of the `--memory` this container got (`memoryLimit`, from runContainer) or more, because
		// `oom_kill` counts the HOST's OOM killer too (`peakReachedLimit`). A report below it stays infrastructure.
		const oomReported = exitOomKilled === true && exitAuthResult === "verified" && code === EXIT_SIGKILL;
		const oomKilled = oomReported && peakReachedLimit(resources?.memPeak ?? null, memoryLimit);
		// Issue #645: what the runner says it did with the crashed attempt's orphaned tool calls (the exit line's `recovery`).
		// Issue #662: a recovery whose own container was killed writes no exit line, so its counts come from the transcript
		// instead (the reducer's recovery marks, this attempt's lines only), labelled `countsFrom: "transcript"`. The marks
		// are in an agent-writable file, so the exit line's counts win whenever the exit line CARRIES a `recovery` block
		// (`recoveryCounts` not null); an exit line without one (a verified line whose recovery step threw, say) falls back
		// to the transcript like a missing line. Neither feeds any decision.
		if (durable.recovered !== null) {
			const counts = recoveryCounts(ranRecovery);
			const fromTranscript = counts === null ? recoveryCountsFromProgress(progress) : null;
			if (counts !== null) durable.recovered = { ...durable.recovered, ...counts, countsFrom: "exit-line" };
			else if (fromTranscript !== null) durable.recovered = { ...durable.recovered, ...fromTranscript, countsFrom: "transcript" };
		}
		// A container the checkpointer stopped because it could not unpause it (`checkpointStopped`, code 137, not aborted)
		// is an infrastructure exit like any other here: not the worker's abort, not an OOM (no supervisor report), so it
		// reaches the unknown-exit arm below and recovers from the checkpoint that was committed before the pause.
		// Issue #645: THE EXIT CHECKPOINT, then the checkpointer's close, before anything below can return or throw. Taken
		// only on an exit this attempt may recover from: infrastructure (exit 1, an unknown code, a detached container),
		// never a worker's abort, an OOM kill, a completed or policy exit (none of those recovers) nor a never-started one
		// (nothing ran, and today's retry is cheaper). The container is dead, so nothing is paused. B1's handle is read
		// defensively: absent, or without `exit`, means no exit checkpoint, never a failure. Neither call may throw out of here.
		const neverStartedExit = isNeverStartedExit({ code, aborted, detached, clientKilled, started, abortReason, safeguarded: killedClientSafeguard, cancelRequested, workerShuttingDown }, neverStartedExits(job));
		const recoverable = armed && !aborted && !oomKilled && code !== EXIT_COMPLETED && code !== EXIT_POLICY && !neverStartedExit;
		// Issue #686 part 3, review round 2 of #714: a venue whose box was not confirmed gone after the run (`lingering`,
		// `openshell-bind`) takes NO exit checkpoint: the host tree may still be written, so a snapshot of it is not a state
		// the run reached. A recovery then continues from the last committed checkpoint.
		if (ranCheckpoint !== null && typeof ranCheckpoint === "object") {
			if (recoverable && lingering !== true && typeof ranCheckpoint.exit === "function") {
				const taken = await Promise.resolve().then(() => ranCheckpoint.exit({ kind: "exit" })).catch(() => ({ skipped: "error" }));
				log("checkpoint_exit", taken && Number.isSafeInteger(taken.seq) ? { seq: taken.seq } : { skipped: typeof taken?.skipped === "string" ? taken.skipped.slice(0, 40) : "unknown" });
			}
			const closed = typeof ranCheckpoint.close === "function" ? await Promise.resolve().then(() => ranCheckpoint.close()).catch(() => null) : null;
			// `close()` answers the counts; `stats()` (a function on B1's handle) is the fallback when close did not.
			const stats = closed ?? (typeof ranCheckpoint.stats === "function" ? await Promise.resolve().then(() => ranCheckpoint.stats()).catch(() => null) : null);
			const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
			if (stats && count(stats.written) !== null && count(stats.failed) !== null && count(stats.skipped) !== null) durable.checkpoints = { written: stats.written, failed: stats.failed, skipped: stats.skipped };
		}
		// An infrastructure exit of an armed run: queue its continuation from the checkpoint instead of throwing a retry
		// (CONST-RETRY-INFRA-ONLY holds: nothing is returned as success, and the queued recovery IS the retry, one that
		// keeps the work). RETURNED, so BullMQ spends no second attempt that would start from scratch beside it. Not
		// queued (no checkpoint, the cap, a claim already taken, Valkey) -> today's InfraRetry, unchanged.
		// A RECOVERY job has one attempt, so a throw here would fail it with the generic failure comment and nothing else:
		// when its container ran, ended infra and no further recovery was queued, it RETURNS `recovery-failed` with its own
		// comment instead (the run's final outcome, so its checkpoint, pointer and ledger are cleaned up).
		// Issue #1592: a subscription's limit met after the tools ran ENDS the job, returned like the recovery's failure and for its
		// reason: a throw would start it again from the beginning, and what its tools did (a push, a comment, a deployment)
		// would be done twice. `limitAfterTools` is index.mjs's own reading of the limit, never a field of the container's.
		// Issue #1606: on the credit that comes with a plan, after any failure and not a limit alone, unless the image shows that no tool ran.
		const notQueued = async (err) => {
			const ended = neverStartedExit ? null : isRecovery ? "recovery-failed" : deps.limitAfterTools?.() === true ? SUBSCRIPTION_LIMIT_AFTER_TOOLS : deps.creditAfterTools?.() === true ? PLAN_CREDIT_AFTER_TOOLS : null;
			if (ended === null) throw err;
			await comment(job, isRecovery ? RECOVERY_COMMENTS[ended] : FAILED_COMMENT_BY_REASON[ended]);
			return { outcome: "failed", reason: ended, exitCode: code, turns, tokens, usage: usage ?? null, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), budgetReserved: true, ...(dollars ? { dollars } : {}), ...(resources ? { resources } : {}), ...(progress ? { progress } : {}) };
		};
		const recoverOrThrow = async (err) => {
			if (!recoverable) return notQueued(err);
			let pointer = null;
			try {
				pointer = await readCheckpointPointer({ runId });
			} catch {
				pointer = null;
			}
			if (pointer === null || pointer === undefined) {
				log("recovery_not_enqueued", { cause: "infra", reason: "no-checkpoint" });
				return notQueued(err);
			}
			let queued;
			try {
				queued = await enqueueRecovery({ job, cause: "infra", pointer });
			} catch {
				queued = { enqueued: false, reason: "error" };
			}
			if (queued?.enqueued !== true) {
				log("recovery_not_enqueued", { cause: "infra", reason: typeof queued?.reason === "string" && /^[a-z0-9-]{1,40}$/.test(queued.reason) ? queued.reason : "unknown" });
				return notQueued(err);
			}
			log("recovery_enqueued_after_exit", { cause: "infra", n: Number.isSafeInteger(queued.n) ? queued.n : null, exitCode: code });
			return { outcome: "failed", reason: RECOVERY_ENQUEUED, exitCode: code, turns, tokens, usage: usage ?? null, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), budgetReserved: true, ...(dollars ? { dollars } : {}), ...(resources ? { resources } : {}), ...(progress ? { progress } : {}) };
		};
		// Numbers only (bytes), never a path or a project: the operator's trace of a kill read as the host's. Never on a run
		// the worker stopped itself (a timeout, a cancel, a shutdown): that 137 is the worker's own, the abort decides it
		// below, and a line naming the host's OOM killer would send the operator after a kill that never happened.
		if (oomReported && !oomKilled && !aborted) log("oom_report_below_limit", { jobId: job.id ?? null, memPeak: resources?.memPeak ?? null, memoryLimit });
		// `exitAuth: "unverified"` is a run whose image signs its exit line and no signed line was found: the runner died
		// before writing one, or a line was forged or taken off the pipe. Its tokens read as unknown and its dollars settle
		// at the floor, the same as a container that wrote no exit line at all.
		log("container_exit", { exitCode: code, aborted, ...(detached === true ? { detached: true } : {}), ...(exitAuthResult !== null ? { exitAuth: exitAuthResult } : {}), ...(oomKilled ? { oomKilled: true } : {}) });

		// Record token spend post-run (the check-AFTER half of the lagging token cap). The container ran,
		// so it spent real tokens on EVERY path that reaches here -- abort, completed, policy, AND the infra
		// throws below (an exit-1 container still spent before failing). Record before classifying so all of
		// them are accounted. Only when the cap is enabled (nothing reads the counter otherwise) and the run
		// reported a positive total. NEVER throws: money is already spent, so a Redis blip here must not turn
		// a completed paid job into a failure (mirrors the sink/comment/cleanup fault-isolation posture).
		const tokensSpent = tokens?.total ?? 0;
		if (tokenCap !== null && tokenCap !== undefined && tokensSpent > tokensRecorded) {
			await recordSpend(redis, tokensSpent - tokensRecorded, { now }).catch((err) => log("token_spend_error", { reason: err?.message }));
		}

		// SETTLE the dollar reservation (issue #501, part 4), ONCE, here, for every exit where the container ran:
		// completed, runner policy, a worker abort or cancel, exit 1, an unknown exit, and a detached container. A
		// never-started exit is not settled: the catch refunds it whole, and `isNeverStartedExit` is the one answer both
		// ask. Before any classification below, so every return and every throw carries the same `dollars`.
		const neverStarted = neverStartedExit;
		const ownExit = !aborted && detached !== true && Number.isSafeInteger(exitLineCode) && exitLineCode === code;
		// Issue #1606: the credit is settled by the same rule, for the same exits.
		const authRefused = code === 2 && exitReason === "provider-auth-refused";
		const creditSaid = ownExit && exitAuthResult === "verified" ? { failure: code === 1 ? providerFailure : null, refusal: providerRefusal, refused: authRefused, refusedCalls } : null;
		if (!neverStarted) await creditSpend?.settle({ tokens, usage, trusted: ownExit, said: creditSaid });
		const closed = creditSpend !== null && creditSaid !== null && !neverStarted ? await creditSpend.refused({ ...creditSaid, accepted: tokens?.total > 0 }) : null;
		// The provider refused the credit before it did a thing: nothing was spent, so the job waits for it, at no attempt. A refused key (a 401)
		// is a person's, and one that cost something or may have used its tools ends as any other.
		if (closed !== null && closed.why !== "key-refused" && creditSpend.paidMicros === 0 && deps.creditAfterTools?.() !== true) {
			throw new PlanCreditHold(closed, { connection: creditSpend.login, reason: "container-infra-exit", exitCode: code, turns, tokens, usage, provider: job.provider ?? null, model: job.model ?? null });
		}
		if (dollarHold !== null && !neverStarted) {
			// The exit line is trusted only when the container exited ON ITS OWN (the worker did not abort, cancel, time
			// out or detach it, so the runner had the chance to write its genuine last line) AND that line's own `code` is
			// the container's real exit code (PR #542's review, round 3: a job's tool can forge a $0 line before a stop).
			await settleDollarHold({ tokens, usage, trusted: ownExit });
		} else if (dollars?.basis === "unreserved") {
			// Nothing was held, so nothing is written. A BILLED cost above 0 here would mean the runner's cap of 0 let a
			// priced call through, which it cannot by construction, or (issue #1008) that a job whose every route the worker
			// judged notional made a billed call; it is logged so it cannot pass unseen. Billed is the metered cost less its
			// `costNotional` (all of it billed when the line has none, an image from before issue #1008). Such an image
			// therefore logs this for every subscription-only job, so for a job whose snapshots were marked notional the
			// line then names the key it lacks (`missing`), which tells that rollout case from a real billed call.
			const spent = meteredMicros(tokens?.cost);
			const billed = spent === null ? null : spent - (notionalMicros(tokens, spent) ?? 0);
			if (billed !== null && billed > 0) log("dollar_unreserved_spent", { meteredMicros: billed, ...(notional.size > 0 && !Object.hasOwn(tokens, "costNotional") ? { missing: "costNotional" } : {}) });
		}

		// Issue #345: `docker run` exited with a never-started code, but THIS attempt's container was found by its cidfile,
		// still there, and was stopped and removed (run-container.mjs, measured on Podman with its API service killed
		// mid-job). It DID start, so this is never refunded as never-started: it keeps its slot and retries as infrastructure,
		// BEFORE the exit-code switch, where the same code would read as a free never-started exit.
		if (detached === true) {
			return await recoverOrThrow(new InfraRetry(`the container outlived its docker run, exit ${code}`, { reason: "container-detached", exitCode: code, cutShort, turns, tokens, usage, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), dollars, resources }));
		}

		// A WORKER-initiated stop (30-min timeout via cancelJob, graceful-shutdown docker stop, or an
		// operator's cancel, issue #287) kills the container -> exit 143/137. That is our decision, not an
		// infra fault: it is POLICY and must NOT retry, or a wedged job re-runs into a second PR / double
		// spend. Keyed on the abort FLAG, not the code -- an unbidden 137 (kernel OOM) carries
		// `aborted: false`, and falls to the OOM branch below when the runtime confirmed it, else to the switch, where it
		// stays infra-retryable (issue #596).
		// WHO aborted is an exact-match on `abortReason` (the wiring maps it off `signal.reason`), and the
		// match is deliberately closed: "job-timeout-30m", "shutdown", undefined and any future garbage all
		// classify as worker-abort, so a pin bump that changes what rides the signal can widen nothing.
		// `abortReason` itself never reaches the record -- buildRecord copies named fields only.
		// exitCode/turns/tokens carry the container's own exit, turn count, and usage totals; budgetReserved true post-reserve.
		if (aborted) {
			// Issue #1104: a time limit stopped a container that never wrote a line (issue #1864: or no line past its runner's own
			// loading, where the run says when its session stands), on a runtime that did not answer the stop,
			// so its CLI client had to be killed (`isNeverStartedExit` holds the whole rule). Its runner never reached a model
			// call, so it is refunded as never-started: retried while the job has attempts left (a forge job's or a queued local
			// run's), failed when it has none (a scheduled tick), and any later attempt on that container's name or folder waits
			// until the host budget's sweep has removed the old container (index.mjs makes its hold a killed client's orphan).
			// No `dollars` here: the settlement above asked the same question and left the hold, which the catch refunds whole
			// with the job-count slots. No comment either: an infrastructure throw says nothing until it is the last
			// (start.mjs's failed listener).
			if (neverStartedExit) {
				// Issue #998's rule: a container that never started spent nothing on any key, so its record names no credential.
				credentialFacts.value = null;
				credentialFacts.handed = null;
				throw new InfraRetry("the container never started before its time limit stopped it, and the runtime did not answer the stop", { reason: "container-never-started", exitCode: code, turns, tokens, usage, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), resources });
			}
			const reason = Object.hasOwn(ABORT_RECORD_REASONS, abortReason ?? "") ? ABORT_RECORD_REASONS[abortReason] : "worker-abort";
			// Awaited bare like every determinate refusal above: the adapter never throws by contract, and
			// the one swallowed comment in this file (the catch's) justifies itself by its position.
			// Issue #1864: an idle stop before the run began to work left nothing partial, and says so. Not where an earlier attempt, or
			// the run this one goes on for, may have left something.
			const nothingBegun = reason === "idle" && unbegun === true && !ranBefore && !isRecovery;
			await comment(job, nothingBegun ? IDLE_BEFORE_WORK_COMMENT : TERMINAL_COMMENTS[reason]);
			return { outcome: "policy", reason, exitCode: code, turns, tokens, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), budgetReserved: true, ...(dollars ? { dollars } : {}), ...(resources ? { resources } : {}), ...(progress ? { progress } : {}) };
		}

		// Issue #596: a runner the kernel killed for memory, CONFIRMED (`oomKilled` above). After the abort branch, so a
		// worker's own stop is never relabelled, and before the switch, where the same 137 is an unknown exit and retries.
		// The same size would be killed the same way on every retry, so it is POLICY: returned, never retried, its slot
		// kept and its dollars settled above like any other paid stop. An UNCONFIRMED 137 (an image without the supervisor,
		// an unsigned line, a SIGKILL with no OOM kill in the cgroup, a peak short of the limit, which is how a kill by the
		// host's OOM killer reads) falls through and retries, exactly as before.
		//
		// When only a CHILD was killed, the runner survives and ends on its own code, so this branch is not taken: the
		// outcome is the runner's, and `resources.oomKills` in the record says a process was killed for memory.
		if (oomKilled) {
			// The project and the size go to the log and the record, never to the comment (the TERMINAL_COMMENTS rule).
			log("oom_killed", { jobId: job.id ?? null });
			await comment(job, TERMINAL_COMMENTS[EXIT_OOM_KILLED]);
			return { outcome: "policy", reason: EXIT_OOM_KILLED, exitCode: code, turns, tokens, usage: usage ?? null, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), budgetReserved: true, ...(dollars ? { dollars } : {}), ...(resources ? { resources } : {}), ...(progress ? { progress } : {}) };
		}
		// Issue #686 part 3, review round 2 of #714 (CONST-RETRY-INFRA-ONLY): a box not confirmed gone after the run. Exit 2
		// keeps its own reason below, and a worker's abort stays the abort. A COMPLETED run is not thrown away as a retry,
		// and a FOLDER job is not retried while the first sandbox may still write the folder: both RETURN the venue's named
		// result, never retried, spend kept and settled above. The completed run's work stays where the agent put it (a
		// pushed branch, a folder's edits), but nothing more is done with its result: no session promotion, no chained
		// child, no completion comment, since the tree it would read may still change. Any other exit of a forge job is
		// infrastructure as before (its retry gets a fresh clone; its recovery the last committed checkpoint).
		if (lingering === true && !aborted && code !== EXIT_POLICY && (code === EXIT_COMPLETED || job.kind === "local")) {
			log("venue_box_lingering", { exitCode: code, kind: job.kind ?? null });
			await comment(job, OPENSHELL_BIND_LINGERING.comment);
			return { outcome: "policy", reason: OPENSHELL_BIND_LINGERING.reason, exitCode: code, turns, tokens, usage: usage ?? null, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), budgetReserved: true, ...(dollars ? { dollars } : {}), ...(resources ? { resources } : {}), ...(progress ? { progress } : {}) };
		}

		switch (code) {
			case EXIT_COMPLETED: {
				watchCompleted = true;
				// The SOLE chain-collection point. Read the completed parent's /outbox and enqueue children
				// BEFORE the `finally` deletes jobDir -- the await resolves inside this case, so the read
				// finishes before control leaves to cleanup. NOT reached on any other branch (policy, abort,
				// over-budget, infra): an InfraRetry job is retried, so chaining there would double-enqueue.
				// collectChain never throws; chainEnqueued/chainRefused are additive telemetry only.
				// Issue #834: a merge review writes only its verdict; a request it left in the outbox queues nothing.
				// Issue #1409: and the thinking level the parent RAN with, which the pickup may have read from its live trigger: the collector
				// is handed the stored queue job, whose data has no level then. Not a fork's chosen level (outbox.mjs says why).
				// Issue #1605: and the logins a person chose for the parent, which its data need not say.
				// Issue #1358: nor does a folder's task, whose outbox holds its words for a person and starts nothing.
				const chain = job.answerDraft || job.council || job.purpose === "merge-review" || job.taskDraft || job.fixDraft || folderTaskOfJob(job) !== null ? { enqueued: 0, refused: 0 } : await collectChain({ job, prepared, ...(typeof job.thinkingLevel === "string" && job.fork === undefined ? { parentThinkingLevel: job.thinkingLevel } : {}), ...(job.agent !== undefined ? { parentAgent: job.agent } : {}), ...(deps.chosenLogins ? { parentLogins: deps.chosenLogins, parentOnlyLogins: deps.heldProviders } : {}) });
				// Issue #505: the plan, after the chain and on this branch only, for the reason the chain is here: a policy or
				// infra exit collects nothing, and a retried job must not apply what its failed attempt wrote. `portfolio` is
				// the pickup's decision; the collector asks the live file again, and both must agree. Never throws.
				const plan = job.answerDraft || job.council || job.purpose === "merge-review" || job.taskDraft || job.fixDraft ? null : await collectPlan({ job, prepared, portfolio });
				// Issue #1254: a roadmap job's plan, the same branch and the same reason; only when prepare wrote its snapshot.
				const roadmapUpdate = roadmapProject !== null && prepared?.roadmap === roadmapProject ? await collectRoadmap({ job, prepared, project: roadmapProject }) : null;
				// Issue #1317: the notes this run proposes for its project, on this branch alone for the plan's reason. Never throws.
				if (job.proposeNotes === true) {
					const notes = await deps.knowledge.collect({ job, prepared, files: noteFiles, project: pickupProject, runId: sourceRunId });
					if (deps.canaryFacts) deps.canaryFacts.notes = notes;
				}
				// Issue #1242: what the update may not change alone waits for a person, and goes to the project's council first where its
				// mandate names the roadmap. A stage of this run, which its gate admitted, as a park's council is; it never throws.
				if (roadmapUpdate?.outcome === "applied" && roadmapUpdate.requests > 0) await deps.councilRuntime?.afterRoadmap?.({ job, project: roadmapProject });
				// Issue #1254, edits by jobs: the moves this job asked, on this branch alone, for the reason the roadmap update is (a retried
				// attempt must not apply what a failed one asked), judged against the roadmap as it is now. Never throws.
				if (roadmapEditProject !== null && Array.isArray(roadmapMovesOfRun) && roadmapMovesOfRun.length > 0) {
					const asked = editMovesOf(roadmapMovesOfRun, { own: ownRoadmapPrefix });
					const edit = asked.refused ? { outcome: "refused", results: [] } : await Promise.resolve(applyRoadmapEdit({ project: roadmapEditProject, moves: asked.moves, writer: { kind: "job", jobId: sourceRunId } })).catch(() => ({ outcome: "unreadable", results: [] }));
					log("roadmap_edit", { project: roadmapEditProject, outcome: edit?.outcome ?? "unreadable", asked: roadmapMovesOfRun.length, applied: (edit?.results ?? []).filter((r) => r.outcome === "applied").length });
				}
				// Issue #1328: the view this job proposed of its project, the same branch for the same reason. Never throws.
				const viewProposal = viewsProject !== null ? await collectView({ prepared, project: viewsProject, jobId: sourceRunId, job }) : null;
				// COMPLETED-ONLY PROMOTION, and the exclusivity is the point rather than an optimisation.
				// A policy or infra exit leaves the canonical transcript byte-identical to what it was
				// before this run, so a retry starts from exactly what the first attempt did -- promote on
				// every exit and "retry" quietly stops meaning re-run and starts meaning continue
				// (CONST-RETRY-INFRA-ONLY). Same completed-only rule INT-OUTBOX-CONTRACT already uses, and
				// it sits beside the chain collection for the same reason: both must happen before the
				// `finally` deletes jobDir. Never throws.
				// A run that asked a person a question and ended (issue #625, REQ-AWAIT-INPUT) is still a completed run: it is
				// promoted like any other, with the key marked parked, and the one fixed comment says how it continues.
				// exitReason is RUNNER_COMPLETED_REASONS-filtered and read only here, on code 0, so it cannot move a job
				// between retry classes. Only a job armed with run.awaitInput may park: a line that says so on any other
				// job is ignored, since that runner was never offered the tool.
				const approvalParked = exitReason === "awaiting-approval" && Array.isArray(job.gates) && job.gates.includes(approvalMetadata?.action);
				// Issue #917: the mode the trigger armed. Every piece of the park below (the promotion's mark, the forge label,
				// held replies, the answer draft and the question capture) belongs to RESUME mode, where a saved conversation
				// waits; a fresh-mode ask keeps no transcript and is the question record's alone (`freshAsked`).
				const askMode = job.awaitInput === true ? askModeOf(job) : null;
				// Issue #1567: a sandbox that waited and was closed. Its question is published, by the rules of a fresh one in either mode, and
				// said, so the run ends on it here with nothing left to do for it but its record.
				const wasWaiting = pauseClosed && waited !== null && waited.digest === askDigest;
				const parks = (exitReason === "awaiting-input" || approvalParked) && job.awaitInput === true && askMode === "resume" && !wasWaiting;
				// The run's verified question file (its ask and the questions it withdrew), read now that a copying venue has brought
				// the session folder back, only off a signed digest. Before the promotion, whose mark says whether the conversation
				// waits for a reply or, since issue #1470, for a To do's report.
				const handoff = job.awaitInput === true && deps.questionRuntime && typeof askDigest === "string" ? readQuestionHandoff({ dir: requestHandoffDir(prepared), digest: askDigest, redact: typeof prepared.questionRedact === "function" ? prepared.questionRedact : undefined, secrets: prepared.credentialSecretValues ?? [], forge: prepared.requestForge ?? null }) : null;
				if (handoff?.refused && handoff.refused !== "question-file-missing") log("question_file_refused", { reason: handoff.refused });
				// Issue #1568: the finish line this completed run wrote down, taken where the task still has none. A run that ends on a question
				// hands it over too, so whoever answers reads by what the task is done.
				if (deps.finishLines && prepared.doneMeansAsked === true && typeof doneMeansDigest === "string") {
					const wrote = readDoneMeans({ dir: requestHandoffDir(prepared), digest: doneMeansDigest, redact: typeof prepared.questionRedact === "function" ? prepared.questionRedact : undefined });
					if (wrote.refused) log("done_means_file_refused", { reason: wrote.refused });
					else await deps.finishLines.drafted({ item: workItemOf(job.kind, job.repo, job.target), lines: wrote.lines, runId: sourceRunId ?? null });
				}
				// Issue #1581: what a completed test of main said of its commit, kept before its job ends. No word is no result, never a pass.
				if (job.mainCheck !== undefined && typeof prepared.mainCheck === "string" && typeof mainVerdictDigest === "string") {
					const said = readMainVerdict({ dir: requestHandoffDir(prepared), digest: mainVerdictDigest, head: prepared.mainCheck, parts: prepared.mainParts ?? [], redact: typeof prepared.questionRedact === "function" ? prepared.questionRedact : undefined });
					if (said.refused) log("main_verdict_file_refused", { reason: said.refused });
					else await deps.mainChecks?.said({ id: job.trigger.id, jobId: deps.queueJobId ?? null, runId: sourceRunId ?? null, said: mainParts.length > 0 && !saysParts ? { ...said, partless: true } : said, files: prepared.keptFiles?.files ?? [] });
				}
				// Issue #1470: a To do waits for a person's report in the console, and for nothing on the forge: no label routes a
				// plain reply to it, no held reply is taken as its answer, no draft and no council is asked about it.
				const asksTodo = !approvalParked && exitReason === "awaiting-input" && askMode !== null && isTodo(handoff?.ask);
				const promoted = prepared.session ? promoteSession(prepared.session, { piVersion, context, parked: parks, ...(others ? { agentTalk } : {}), ...(job.modelSelection ? { modelSelectionRef: `${job.provider}/${job.model}`, modelSelectionBilling: job.modelSelectionBilling ?? null, modelSelectionBinding: job.modelSelectionBinding ?? null } : {}), ...(sourceRunId ? { parkedSource: { runId: sourceRunId, ...(asksTodo ? { todo: true } : {}) } } : {}) }) : null;
				// Issue #1470: a conversation that could not be kept (too large, locked, a full disk) has no answer to wait for, and its
				// question was published nowhere: its item was told to reply, and a reply met a run that knew nothing of the question. So
				// it is asked as fresh mode asks: the record keeps the question, and its answer starts the trigger's next run with both.
				// A question whose runner handed over no text has nothing for that run to go on from, and stays as it was.
				const unsaved = parks && !approvalParked && promoted?.promoted !== true && typeof handoff?.ask?.question === "string" && Boolean(deps.questionRuntime);
				const parked = parks && !unsaved;
				const freshAsked = unsaved || wasWaiting || (exitReason === "awaiting-input" && askMode === "fresh");
				if (unsaved) log("question_conversation_unsaved", { reason: promoted?.reason ?? "no-session" });
				if (parked && !approvalParked && !asksTodo && promoted?.promoted === true && deps.questionCaptureEnabled?.() === true && deps.questionGroupStore && sourceRunId) {
					try {
						const context = typeof prepared.questionRedact === "function"
							? (deps.readQuestionContext ?? readQuestionContext)({ path: join(prepared.session.hostDir, "current.jsonl"), redact: prepared.questionRedact })
							: { status: "source-unavailable" };
						const captured = await deps.questionGroupStore.capture({ runId: sourceRunId, scopeId: touchScopeOf(job, hostName), project: pickupProject ?? null, repo: job.repo ?? null, at: deps.touchNow?.() ?? Number(now), text: context.text ?? null, sourceStatus: context.status === "ready" ? null : context.status, contextTruncated: context.truncated === true, redact: (text) => text, ...(Number.isSafeInteger(job.trigger?.matched?.index) ? { triggerIndex: job.trigger.matched.index } : {}) });
						if (!captured?.ok || captured.status !== "unassigned") log("question_capture_partial", { status: captured?.status ?? "source-unavailable" });
					} catch { log("question_source_unavailable", {}); }
				}

				if (deps.approvalRequest) {
					const ended = await deps.approvalRuntime.finish({ requestId: deps.approvalRequest.requestId, jobId: deps.approvalJobId });
					if (!ended.ok) return { outcome: "policy", reason: "approval-finish-unavailable", exitCode: code, turns, tokens, budgetReserved: true, session: mergeSession(prepared, session, promoted) };
				}
				let approvalFacts = null;
				// Issue #1238: what the person who decides reads beside the request, its priority and the counts the run record
				// keeps (`requestCounts`), from whichever request this run parked with. Null for a request without fields.
				let requestFacts = null;
				// Whether the parked approval offers named choices, so its comment says how to name one.
				let approvalChoices = false;
				// Issue #1571: `asked` while a person is asked about a change to protected files, `sent-back` where the run gets its patch back.
				let changeAsked = null;
				let changeRequest = null;
				if (approvalParked) {
					// The approval's private copy of its summary and request fields, read only off the signed digest a verified
					// completed line carried (run-container.mjs `approved`). A runner that wrote none parks as before; a file that
					// does not hold parks as before too, said in the log, since the paid run is done and the request is still real.
					const handed = typeof approvalDigest === "string" ? readApprovalHandoff({ dir: requestHandoffDir(prepared), digest: approvalDigest, approval: approvalMetadata, forge: prepared.requestForge ?? null, redact: typeof prepared.questionRedact === "function" ? prepared.questionRedact : undefined }) : null;
					if (handed?.refused && handed.refused !== "approval-file-missing") log("approval_request_unread", { why: handed.refused });
					const approvalHanded = handed && !handed.refused ? handed : null;
					// Issue #1405: each image its details name, shown or held back by what this attempt kept.
					if (approvalHanded?.request) approvalHanded.request = settleRequestImages(approvalHanded.request, { kept: prepared.keptFiles ?? null, host: hostName });
					if (approvalHanded?.request) requestFacts = requestCounts(approvalHanded.request);
					approvalChoices = Array.isArray(approvalHanded?.request?.choices) && approvalHanded.request.choices.length > 0;
					// A failed publication must not re-run a paid container. Keep the saved transcript and name the repair.
					const fingerprint = promoted?.promoted === true && deps.approvalSessionCheck?.fingerprint ? deps.approvalSessionCheck.fingerprint({ sessionKey: prepared.session.key, ...approvalMetadata }) : null;
					// Issue #1571: a proposed change to protected files is judged on its branch first. One that does not hold is no person's: it goes back
					// to this run with the reason, or, after a few of those in a row, the run ends in words. A forge that did not answer is
					// said as a state that could not be saved, since nothing may be armed on a change nobody checked.
					let proposed = null;
					if (approvalMetadata.action === PROTECTED_CHANGE_GATE && promoted?.promoted === true) {
						const made = deps.protectedChanges && job.fork === undefined ? await deps.protectedChanges.propose({ kind: job.kind, repo: job.repo, target: job.target, patch: approvalHanded?.patch, redact: prepared.questionRedact }).catch((error) => { log("protected_change_unread", { code: error?.code ?? "error" }); return null; }) : { given: "this run is on a branch of its own." };
						if (made === null || made.given !== undefined) {
							await comment(job, made === null ? APPROVAL_COMMENTS["approval-state-unavailable"] : APPROVAL_COMMENTS["protected-change-refused"]);
							return { outcome: "policy", reason: made === null ? "approval-state-unavailable" : "protected-change-refused", exitCode: code, turns, tokens, budgetReserved: true, session: mergeSession(prepared, session, promoted) };
						}
						proposed = made;
					}
					const sentBack = typeof proposed?.sentBack === "string";
					const approvalSession = fingerprint?.ok ? { ...prepared.session, digest: fingerprint.digest } : prepared.session;
					const published = promoted?.promoted === true && isParked(job) ? await deps.approvalRuntime.afterPark({ job: { ...job, id: deps.queueJobId ?? sourceRunId }, session: approvalSession, metadata: approvalMetadata, rawJob: deps.rawApprovalJob ?? job, handed: approvalHanded, proposed }) : { refused: "approval-session-not-saved" };
					if (!published.ok) {
						// Issue #761: `{ newer: true }`, the live triggers file was written by a newer pi-dispatch, so the declaration
						// this park would be armed under cannot be judged here. NOT deferred, unlike the free gates: the container has
						// run and been paid for, and a deferral would run it again. No request is published, so nothing can decide or
						// resume this park on this build; recorded as the declaration that could not be read, exactly as an
						// unreadable file is, never as a store fault, and said in its own sentence, which names the upgrade.
						if (published.newer === true) log("approval_park_newer_release", {});
						// Issue #1571: another run of the item, asked while this one waited in its sandbox. An item has one approval at a time, and that one stands.
						const beside = published.refused === "target-pending";
						await comment(job, published.newer === true ? APPROVAL_PARK_NEWER_COMMENT : APPROVAL_COMMENTS[beside ? "approval-target-pending" : "approval-state-unavailable"]);
						return { outcome: "policy", reason: published.newer === true ? "approval-policy-unavailable" : beside ? "approval-target-pending" : (published.refused ?? "approval-state-unavailable"), exitCode: code, turns, tokens, budgetReserved: true, session: mergeSession(prepared, session, promoted) };
					}
					approvalFacts = published.audit;
					changeAsked = proposed === null ? null : sentBack ? "sent-back" : "asked";
					changeRequest = published.request ?? null;
				}
				// Issue #917: the question record. Resume mode writes the
				// record beside the park once the transcript is saved; fresh mode writes it instead of one. A FRESH question that
				// cannot be saved after a paid run is said, never dropped: the run is recorded as `question-state-unavailable`. A
				// RESUME park never depends on this store (it worked before #917): a record that cannot be written (a store fault, or
				// a newer release's record) is logged, the park completes as it always did, and the run record names no question,
				// so every surface judges the park by the later-run rule. Issue #1470: but a To do's record is its only trace in either
				// mode, since nothing on the forge reports one, so one that cannot be saved is said as a fresh question's is.
				let questionFacts = null;
				// Issue #1165: the answer option the run's verified ask named, which the answer rule reads below (a choice
				// question takes no draft). Null where no verified file was handed over.
				let askedOptions = null;
				let handoffRequest = null;
				// Issue #1566: whether it asked its questions as a set, which takes no draft as a choice question takes none (each question
				// is a pick of a person's), and whether they are several, so its fixed comment says how one reply answers them all.
				let askedQuestions = false;
				let askedHosts = false;
				let askedSet = false;
				if (job.awaitInput === true && deps.questionRuntime) {
					// Issue #1876: the switch went on while this ran, so there is no site to ask a person for any more.
					if (handoff?.ask?.request?.egressHosts !== undefined && anySite(job) === true) {
						const { egressHosts: _open, ...rest } = handoff.ask.request;
						handoff.ask.request = Object.keys(rest).length > 0 ? rest : undefined;
					}
					if (handoff?.ask?.request) handoff.ask.request = settleRequestImages(handoff.ask.request, { kept: prepared.keptFiles ?? null, host: hostName });
					// Issue #1743: whether each command of a To do stands in a file of the commit this run began with, which this host looks up itself.
					if (asksTodo && typeof deps.commandSources === "function" && commandsOf(handoff.ask.request).length > 0) handoff.ask.request = withCommandSources(handoff.ask.request, await deps.commandSources({ job, commit: prepared.sha ?? null, commands: commandsOf(handoff.ask.request) }).catch(() => null), prepared.sha ?? null);
					// Issue #1745: the sites that were closed to this task's runs, and where each name comes from, which this host looks up too.
					const closedSites = asksTodo && typeof deps.closedSites === "function" && settledItem !== null && job.kind !== "local" ? await deps.closedSites({ item: settledItem, runId: sourceRunId, named: handoff.ask.request?.egressHosts ?? [], words: personWords(job, deps.questionTaken?.record ?? null), issue: job.target?.type === "issue" || ["github", "forgejo"].includes(job.kind) }).catch(() => undefined) : undefined;
					askedOptions = typeof handoff?.ask?.options === "string" ? handoff.ask.options : null;
					askedQuestions = Array.isArray(handoff?.ask?.request?.questions);
					// Issue #1416: a rule drafts no answer to a question that asks to reach a host either: only a person can open one.
					askedHosts = handoff?.ask?.request?.egressHosts !== undefined;
					askedSet = askedQuestions && handoff.ask.request.questions.length > 1;
					handoffRequest = handoff?.ask?.request ? { request: handoff.ask.request, choices: Array.isArray(handoff.ask.choices) ? handoff.ask.choices.length : 0 } : null;
					const asking = (parked && !approvalParked && promoted?.promoted === true) || freshAsked;
					questionFacts = wasWaiting ? { ...waited.facts, opened: null } : await deps.questionRuntime.afterRun({ job, rawJob: deps.rawApprovalJob ?? job, runId: sourceRunId, startedAt: now.getTime(), handoff: handoff?.refused ? null : handoff, ...(closedSites !== undefined ? { closedSites } : {}), parked: asking, verified: exitAuthResult === "verified", sessionKey: prepared.session?.key ?? null, saved: !unsaved, sessionUntil: promoted?.keptUntil ?? null, queue: deps.queueName ?? null }).catch(() => ({ question: null, opened: null, superseded: [], withdrawn: [], failed: asking ? "question-state-unavailable" : null }));
					if (questionFacts.failed && askMode === "resume" && !asksTodo && !unsaved) {
						log("question_record_unsaved", { mode: "resume" });
						questionFacts = { ...questionFacts, question: null, failed: null };
					}
					if (questionFacts.failed) {
						if (job.kind !== "local") await comment(job, QUESTION_COMMENTS["question-state-unavailable"]);
						return { outcome: "policy", reason: "question-state-unavailable", exitCode: code, turns, tokens, budgetReserved: true, session: mergeSession(prepared, session, promoted), ...(questionFacts.withdrawn.length ? { questionsWithdrawn: questionFacts.withdrawn } : {}) };
					}
				}
				// Issue #1238: the question's request counts, only beside the question this run asked and the record kept.
				if (!approvalParked && questionFacts?.question && handoffRequest) requestFacts = requestCounts(handoffRequest.request, { choices: handoffRequest.choices });
				const questionFields = questionFacts ? { ...(questionFacts.question ? { question: questionFacts.question } : {}), ...(questionFacts.withdrawn.length ? { questionsWithdrawn: questionFacts.withdrawn } : {}) } : {};
				// Fresh mode: the window is released (as a park releases it), and the fixed comment saying how to answer is
				// posted only when the record OPENED, never on a re-ask of an open one. No forge label: the record is the truth.
				// So is that of the reply a run queued for an answer went on with: kept, it would swallow the next answer for ten minutes (issue #1567).
				if (freshAsked && !wasWaiting && questionFacts?.question && job.kind !== "local") {
					await Promise.resolve().then(() => releaseParkedWindow(deps.questionTaken?.record.answer?.decisionId ?? null)).catch(() => {});
					if (questionFacts.opened) await comment(job, questionOpenComment(questionFacts.opened.options, { unsaved, set: askedSet, where: todoPlaceOf(handoffRequest?.request)?.where }));
				}
				// THE PARK SEQUENCE (issue #638 reordered it): promote, marker ON, release the window, take the held replies,
				// then the comment. Every step closes a gap the one before it leaves open:
				//   - the marker AFTER the promotion (a reply it routes must find the `parked` mark and the transcript) and
				//     BEFORE the release: a phrase-free reply in between routes as a parked reply, meets the window this run
				//     still holds, and is HELD (the keeper still registers the run), so no reply slips past both;
				//   - the release before the take, so the taken reply is enqueued WITH the window (held-settle.mjs) and becomes
				//     the one job every later answer is coalesced against, never a second resumed run beside it;
				//   - the comment LAST, because it invites an answer: with a reply taken it says the run continues
				//     (HELD_TAKEN_COMMENT) instead of asking for one.
				// The marker stays on when a reply was taken; the resumed run clears it when it ends without parking, as any
				// run on the key does. Every park takes this path, a resumed run that parks again included. Each seam never
				// throws and is guarded anyway: a fault must not cost the person the comment that says how to continue. The
				// marker: set on a park, cleared when a run on a key that could park ends without parking; it decides nothing,
				// the sidecar the promotion just wrote does.
				if (parked && !asksTodo && changeAsked !== "sent-back") await parkedLabel(job, true, approvalParked);
				// A question that outlived its sandbox (issue #1567) is still answered by a reply the marker routes, so it stays on.
				else if (!wasWaiting && (askMode === "resume" || job.parkedReply === true)) await parkedLabel(job, false);
				if (parked) await Promise.resolve().then(releaseParkedWindow).catch(() => {});
				const taken = parked && !asksTodo ? await Promise.resolve().then(takeHeldReplies).catch(() => null) : null;
				// Issue #1240 (`REQ-PROJECT-COUNCIL`): the request this run waits on, an approval or a question of either mode, goes to its
				// project's council, if it has one and the request names its choices. A stage of this run, which its gate admitted: nothing
				// but a park starts one, and it never throws. The request waits for its person whatever comes of it.
				const asked = approvalFacts ? { kind: "approval", id: approvalFacts.requestId } : questionFacts?.question ? { kind: "question", id: questionFacts.question.id, generation: questionFacts.question.generation } : null;
				// Issue #1571: nor to one whose answer could not start its run now, since an approval on the item goes first: its votes would be paid for nothing.
				const heldBack = asked?.kind === "question" && !asksTodo && deps.councilRuntime && deps.approvalFirst ? ((await Promise.resolve(deps.approvalFirst.asked(asked.id)).catch(() => null))?.first ?? null) !== null : false;
				const council = asked && job.kind !== "local" && !asksTodo && changeAsked === null && !wasWaiting && !heldBack && deps.councilRuntime ? await deps.councilRuntime.afterPark({ job, project: pickupProject ?? null, baseSha: prepared.sha ?? null, request: asked, taken: Boolean(taken?.taken || Number(taken?.resumed) > 0) }) : null;
				// Issue #1326: the operator's script hears that a person is needed, once for each park. Nobody is where a reply is already on its way
				// to the run, where a proposed change went back to it, or for a question its sandbox waited with, which was said then. A flow that
				// asks again under a key whose question still stands open is said once, and so is a To do: a run that goes on from its reply and
				// parks again is said each time.
				if (deps.needsPerson && !wasWaiting && changeAsked !== "sent-back" && !(taken?.taken || Number(taken?.resumed) > 0) && (approvalParked ? parked : (parked && !asksTodo) || Boolean(questionFacts?.opened))) {
					const said = approvalParked ? { event: "approval", cue: changeAsked === "asked" ? "change" : "approval" } : askedEventOf({ cue: handoff?.ask?.cue ?? questionFacts?.question?.cue, options: handoff?.ask?.options });
					const jobId = String(deps.queueJobId ?? sourceRunId ?? "");
					deps.needsPerson({ ...said, priority: requestFacts?.priority ?? null, ...todoPlaceOf(handoffRequest?.request), jobId, id: asked?.id ?? jobId, generation: asked?.generation ?? 0, kind: asked?.kind ?? null }, council);
				}
				// The council takes the draft job's place: one request is never both voted on and drafted for.
				if (council === null && parked && !approvalParked && !asksTodo && promoted?.promoted === true && deps.answerDraftRuntime && sourceRunId) {
					await deps.answerDraftRuntime.afterPark({ job, prepared, runId: sourceRunId, project: pickupProject, startedAt: now.getTime(), taken: Boolean(taken?.taken || Number(taken?.resumed) > 0), options: askedQuestions || askedHosts ? "choice" : askedOptions }).catch(() => log("answer_draft_enqueue_unavailable", {}));
				}
				// `taken` "other": a reply that got in between the release and the take already is the resumed job, so the
				// comment says the run continues there too, never "Reply here" (review round 2).
				// Issue #1470: a To do's one comment says that a reply does not report it, so it is posted when the record opens and not
				// again by a run that asks for the same.
				if (parked && asksTodo) {
					if (questionFacts?.opened) await comment(job, questionOpenComment(questionFacts.opened.options, { where: todoPlaceOf(handoffRequest?.request)?.where }));
				} else if (parked && changeAsked === "sent-back") {
					// Nobody is asked anything, so its item hears nothing. The run goes on with its patch back now, and by the host's own
					// minute where this could not queue it.
					await Promise.resolve().then(() => deps.protectedChanges.carry(changeRequest)).catch(() => {});
				} else if (parked) await comment(job, changeAsked === "asked" ? PROTECTED_CHANGE_COMMENT : approvalParked ? (approvalChoices ? APPROVAL_CHOICE_COMMENT : APPROVAL_COMMENTS["awaiting-approval"]) : taken?.taken === "here" || taken?.taken === "other" || Number(taken?.resumed) > 0 ? HELD_TAKEN_COMMENT : parkedComment(job.target, { set: askedSet }));
				// Issue #1136: the park's `parked` line in the job lifecycle feed, once the park sequence is done, under the queue
				// job's id (this `job` is its data). The feed never throws.
				// Issue #1567: why a question that might have waited paused did not, for the line under it. Not where it stands behind another run's (issue #1857): that line is that run's.
				if (pausePlan !== null && !wasWaiting && questionFacts?.question && !questionFacts.kept && exitReason === "awaiting-input") await pausePlan.noPause(questionFacts.question, asksTodo ? "todo" : pauseWhy ?? pauseSkipped ?? "failed");
				if (parked) deps.lifecycleFeed?.write("parked", { jobId: deps.queueJobId ?? sourceRunId, ...lifecycleJobFields(job) });
				return {
					outcome: "completed",
					...(parked ? { reason: approvalParked ? "awaiting-approval" : "awaiting-input" } : {}),
					...(approvalFacts ? { approval: approvalFacts } : {}),
					...questionFields,
					...(requestFacts ? { request: requestFacts } : {}),
					exitCode: code,
					turns,
					tokens,
					// The validated per-model ledger the sink rebuilt off the exit line (parseExitUsage), or
					// null for a fallback-metered or pre-ledger runner. `?? null` keeps the result shape
					// stable under an injected runContainer that predates the field.
					usage: usage ?? null,
					provider: job.provider ?? null,
					model: job.model ?? null,
					session: mergeSession(prepared, session, promoted),
					budgetReserved: true,
					chainEnqueued: chain.enqueued,
					chainRefused: chain.refused,
					...(dollars ? { dollars } : {}),
					// Only when the collector returned a plan (a file, or a confirmed portfolio job with none, `plan-absent`): the
					// record's `plan` is null otherwise, and every other result is unchanged.
					...(plan ? { plan } : {}),
					...(roadmapUpdate ? { roadmapUpdate } : {}),
					...(viewProposal ? { viewProposal } : {}),
					...(resources ? { resources } : {}),
					...(progress ? { progress } : {}),
				};
			}
			case EXIT_POLICY: {
				// A policy exit still ran a paid container, so it carries the ledger like the completed
				// branch does -- the spend is real whichever way the runner classified itself.
				// The comment is UNCONDITIONAL (issue #288 asked for "when the agent did not already comment
				// its own refusal", and the discriminator already exists at the exit-code boundary): an agent
				// that composed its own refusal exits 0 -- github-prompt.mjs instructs the status comment,
				// including for "I cannot fix this" -- so exit 2 means it was cut off before that step.
				// Residual: an agent that posted a status and THEN blew its turn budget yields one extra
				// comment, bounded at one.
				//
				// The runner's exit-line reason is read for ONE purpose (issue #437): a provider that refused
				// the credential needs an operator, not a wait, and "runner-policy" hid that behind budget
				// wording. It picks a label INSIDE this branch and nothing else, which is why reading it is
				// safe where reading it to classify would not be: `code` has already placed the job in the
				// not-retried class, so a forged or stale line can at worst swap one not-retried label for
				// another from the closed RUNNER_POLICY_REASONS set. The `code === 2` guard is redundant with
				// the case label today and is kept so the label cannot follow this line if it is ever moved.
				// Every other reason the runner gives still reads as runner-policy.
				const reason = RUNNER_POLICY_REASONS.has(exitReason) && code === 2 ? exitReason : "runner-policy";
				await comment(job, TERMINAL_COMMENTS[reason]);
				// Issue #507: which rule of the cost guard refused (`unboundable`, `external`, `over-cap`, `final-payload`,
				// `turn`), as the record's `why`. parseExitWhy keeps only a member of the closed COST_CAP_WHYS off a
				// `cost-cap` line that said code 2, and it rides only beside a `cost-cap` reason, so a forged line can at
				// worst name the wrong rule.
				// Issue #985: beside that `why`, and only beside it, the refusal's numbers (`costRefusal`), which
				// parseExitCostRefusal rebuilt off the same line as four whole numbers; the record rebuilds them again.
				const why = reason === "cost-cap" && COST_CAP_WHYS.includes(exitWhy) ? { why: exitWhy, ...(exitCostRefusal !== null ? { costRefusal: exitCostRefusal } : {}) } : {};
				return { outcome: "policy", reason, exitCode: code, turns, tokens, usage: usage ?? null, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), budgetReserved: true, ...(dollars ? { dollars } : {}), ...why, ...(refusedTools !== null ? { refusedTools } : {}), ...(resources ? { resources } : {}), ...(progress ? { progress } : {}) };
			}
			case EXIT_INFRA:
				// Issue #1846: index.mjs says so only for a run that a full plan refused before it did or cost a thing.
				if (!neverStartedExit && deps.limitRedraws?.() === true) throw new PlanLimitRedraw({ reason: CONTAINER_INFRA_EXIT, exitCode: code, turns, tokens, usage, provider: job.provider ?? null, model: job.model ?? null, dollars, resources });
				// NO comment on any infra throw, here or in the catch: an InfraRetry may be retried and
				// recover, and a flaky daemon must not post three comments for one recovery. Once-ness for
				// the whole infra class lives at the terminal seam -- start.mjs's failed listener, guarded on
				// BullMQ's own finishedOn -- which also catches the stall-kill and wait-gate paths this
				// function never sees (issue #288).
				return await recoverOrThrow(new InfraRetry(`infra failure, container exit ${code}`, { reason: CONTAINER_INFRA_EXIT, exitCode: code, turns, tokens, usage, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), dollars, resources }));
			default:
				// THE RUNTIME NEVER HANDED CONTROL TO THE RUNNER, in whatever integers this venue spells that
				// (issue #227). For docker it is 125 (`docker run` itself failed), 126 (the entrypoint exists
				// but is not executable) and 127 (the entrypoint was not found). Nothing was spent -- which is
				// exactly what `container-never-started` means -- so this reuses the refund below rather than
				// keeping a slot the agent never used. They used to fall to the unknown-exit branch, which
				// kept the slot AND retried, burning a second one.
				//
				// ASKED OF THE BACKEND rather than hardcoded, because those integers are Docker's and they
				// COLLIDE with the runner's own channel (`INT-RUNNER-EXIT-CODE-PROTOCOL`). Assuming them is
				// silently wrong for any venue where 125 is a real runner exit, and the assumption was
				// invisible while there was one runtime. An adapter declares its own set, or declares none
				// and normalises to this outcome itself.
				if (neverStarted) {
					// No `dollars` here: the hold is still standing, and the catch refunds it whole with the job-count slots.
					throw new InfraRetry(`the runtime could not start the container, exit ${code}`, { reason: "container-never-started", exitCode: code, turns, tokens, usage, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), resources });
				}
				return await recoverOrThrow(new InfraRetry(`unknown container exit ${code}`, { reason: CONTAINER_EXIT_UNKNOWN, exitCode: code, turns, tokens, usage, provider: job.provider ?? null, model: job.model ?? null, session: mergeSession(prepared, session), dollars, resources }));
		}
	} catch (e) {
		provedNotStarted = isNeverStartedRetry(e) || (e?.piDispatchConfig === true && !containerRan);
		// Issue #1470: the start this attempt wrote on the question it answers was of no container, so it goes, before the next
		// attempt or the refusal that gives the answer back reads it.
		if (provedNotStarted && questionStartedAt !== null) await deps.questionRuntime.notStarted({ ...deps.questionTaken, at: questionStartedAt });
		// A CONFIG-tagged throw is a determinate policy refusal wearing an exception, and issue #310 is the
		// bill for treating it as neither. `CONST-RETRY-INFRA-ONLY` says a determinate refusal RETURNS and only
		// infrastructure THROWS; every other gate in this function obeys that, and this class did not, because
		// nothing here read the tag that `cli.mjs` and `doctor` both already read.
		//
		// What it actually cost, corrected against the issue text: it was NOT retried. `index.mjs` wraps every
		// non-InfraRetry throw in BullMQ's `UnrecoverableError`, so the job failed once. What it did cost is
		// the reserve, kept and never refunded, on a fault an operator has to fix by hand -- so every later
		// delivery took another slot out of the same daily cap and the same scope, and the record said
		// `outcome: "failed"` with a null reason, which the panel paints red beside real infrastructure faults
		// and insights buckets as a failure. A determinate refusal that reads as an outage is the diagnosis
		// this project exists to make legible.
		//
		// Refunding is right BECAUSE no container started: identical to `container-never-started`, and the
		// same all-or-none refund of every held job-count ledger, through the same `releaseLedgers` list, so it still
		// cannot double-release. The gate above catches the provider case for free, before the mint and the clone;
		// this is the backstop for every other config throw that can still land here (an unknown forge kind in
		// `buildContainerEnv`, a prepare-time refusal), which would otherwise keep the same slot silently.
		// `!containerRan` is the discriminator, and it is what makes the refund and the sentence below TRUE
		// rather than merely true today. Every config-tagged throw site in the worker is pre-container, so this
		// changes nothing now; the day one is added after a paid run, that run keeps its slot and falls through
		// to the untagged path instead of being refunded and publicly declared free.
		// Issue #501: a dollar hold still standing here was neither settled nor refunded. Two kinds of throw give it back
		// whole, because no container ran: never-started (the arm below) and config-refused (the next arm). Any other
		// throw may have followed a container that ran (runContainer itself throwing, a defect), so the hold STAYS, the
		// floor, which errs toward overcounting, and `dollar_hold_unsettled` says so. Released FIRST and never throwing
		// (releaseDollars), so a Valkey fault cannot replace either arm's classification.
		comesBack = e?.creditHold !== undefined || e?.signedOutHold === true || e?.limitRedraw === true;
		// Issue #1606: what is set aside of a credit goes back on the same proof, and is spent without it.
		if (creditSpend?.standing) {
			if ((e?.piDispatchConfig === true && !containerRan) || isNeverStartedRetry(e)) await creditSpend.release();
			else await creditSpend.settle({ tokens: null, usage: null, trusted: false });
		}
		if (dollarHold !== null) {
			const hold = dollarHold;
			dollarHold = null;
			publishCounted(true);
			let left = true;
			if ((e?.piDispatchConfig === true && !containerRan) || isNeverStartedRetry(e)) {
				// Issue #645: a RECORDED hold is given back only by the call that moves it `held` -> `released` in the run's
				// ledger; any other answer means someone else finished it or the ledger cannot say, and giving it back again
				// could refund money twice, so it stays at the floor. An unrecorded hold (an unarmed run's) is given back
				// directly, as every hold was before: no one else can see it. Issue #1149: a reserve that did not answer may
				// have run, so its hold counts as recorded too, and a release that finds it held proves the script ran. Since
				// issue #1156 that release gives the windows back in its own script (`releaseHold`), so no crash between the
				// two leaves a released hold whose windows keep it.
				const answer = holdRecorded ? await runBudgetLedger.releaseHold(runId, holdSeq, hold) : null;
				const moved = answer?.moved === true ? "moved" : answer;
				const releasable = !holdRecorded || moved === "moved";
				if (!releasable) log("run_budget_release_skipped", { seq: holdSeq });
				if (moved === "moved") logSettledKeys(hold.keys, answer.statuses, log);
				const { applied, of } = !holdRecorded ? await releaseDollars(redis, hold, { log }) : releasable ? { applied: hold.keys.length, of: hold.keys.length } : { applied: 0, of: 1 };
				const heldModel = (hold.ledgers ?? []).some((l) => modelPrefixesOf(modelDollars).has(l.keyPrefix));
				if (!releasable && (holdUnanswered || moved !== "not-held")) {
					// The release moved nothing it can vouch for, so the record may not name a window as holding this hold
					// (doctor sums those as a floor the counters must reach). After a reserve that did not answer, "not-held"
					// means the script never ran: nothing was reserved, and the record says so. Any other answer (since issue
					// #1156 a release that errored may have run whole, every window given back with it): nobody can say, so the
					// record keeps the floor, the money-safe statement, and names no window, which only lowers doctor's floor.
					left = false;
					dollars = holdUnanswered && moved === "not-held"
						? dollarsRecord({ reservedMicros: hold.amountMicros, settledMicros: 0, basis: "refunded", modelBasis: heldModel ? "refunded" : null })
						: dollarsRecord({ reservedMicros: hold.amountMicros, settledMicros: hold.amountMicros, basis: "floor", modelBasis: heldModel ? "floor" : null });
				} else {
					// Issue #761: along the whole hold, which the release walked: a key it gave back holds 0 of this job's money, so
					// a release that stopped part-way (the record then states the whole reservation) leaves those windows out.
					const reservedIn = deploymentWindowsOf(hold, { applied, target: 0, recorded: applied === of ? 0 : hold.amountMicros, valkey: valkeyTag });
					dollars = dollarsRecord({ reservedMicros: hold.amountMicros, settledMicros: applied === of ? 0 : hold.amountMicros, basis: applied === of ? "refunded" : "floor", modelBasis: heldModel ? (applied === of ? "refunded" : "floor") : null, reservedIn });
				}
			} else {
				log("dollar_hold_unsettled", { reservedMicros: hold.amountMicros, error: e instanceof InfraRetry ? "infra-retry" : (e?.name ?? "error") });
				const heldModel = (hold.ledgers ?? []).some((l) => modelPrefixesOf(modelDollars).has(l.keyPrefix));
				// Issue #761: nothing moved a key, so each holds the whole reservation, which is what this record states.
				dollars = dollarsRecord({ reservedMicros: hold.amountMicros, settledMicros: hold.amountMicros, basis: "floor", modelBasis: heldModel ? "floor" : null, reservedIn: deploymentWindowsOf(hold, { applied: 0, target: hold.amountMicros, recorded: hold.amountMicros, valkey: valkeyTag }) });
			}
			// A failed give-back becomes a settled floor, not a running job's reservation.
			publishDollarHold(null);
			// Issue #1361: what this try leaves in the counter, said here too: the record of a try that is tried again is written over.
			// Nothing where a release cannot say what it moved: no container ran, so what may be left there was never spent.
			countedParts.splice(holdUnanswered ? countedParts.length : -1, 1, ...(left ? [{ micros: dollars.settledMicros, in: dollars.reservedIn ?? {} }] : []));
			publishCounted(false);
		}
		// The record reads `dollars` off the error on every throw path (buildRecord), so a retried or failed attempt says
		// what its windows were charged.
		if (dollars !== null && e !== null && typeof e === "object") {
			try {
				e.dollars = dollars;
			} catch {
				// a frozen error keeps its own fields; the log lines above are the record of the hold
			}
		}
		// Issue #644: the same for the run's progress, so a retried or failed attempt's record says where it got to.
		if (progress !== null && e !== null && typeof e === "object" && e.progress === undefined) {
			try {
				e.progress = progress;
			} catch {
				// a frozen error keeps its own fields; progress is display only
			}
		}

		if (e?.piDispatchConfig === true && !containerRan) {
			// GUARDED, and the `held` list is the record of what actually happened. `releaseLedgers` is a loop of
			// DECRs over the active windows and can reject part-way (a read-only replica, a dropped
			// connection), which would otherwise replace this determinate refusal with a Redis message: the
			// operator would be told their queue is broken when their deployment is misconfigured, and the
			// escaping error is untagged so it is not retried either. A refund that did not land must not be
			// reported as one, so `budgetReserved` follows the ledger and not the intent.
			const refunded = await refundLedgers("config-refused");
			// A FIXED sentence, and NO message in the log either. Two different reasons, both load-bearing:
			// `credentialFromPiAuth` puts `auth.json`'s location in its refusals and `prepare-local` puts the
			// operator's folder in its own, which `buildRecord` reduces to a basename precisely because a host
			// path carries an OS account name; and `branch.mjs`'s refusal interpolates a forge PAYLOAD field,
			// which no-pii-in-logs forbids anywhere. The scoped-budget refusal above keeps a host path out of
			// its log line for the first of those reasons, and this follows it. `doctor` is where the operator
			// reads the specific variable and the specific path, which is what both sentences point at.
			// SWALLOWED, and only here. Every other refusal in this function awaits `comment` bare, which is
			// right: they are on the happy path of a determinate decision, and a forge that cannot be told is
			// worth surfacing. This one is inside the catch, so a throw from `comment` would discard the
			// classification that has ALREADY released the budget, and the job would escape as whatever the
			// comment threw, with the ledger refunded and the record saying something else entirely. The
			// shipped adapter never throws; this makes that a property of the arm rather than of the wiring.
			// One throw of this module's own carries a fixed sentence in place of it (issue #1456); nothing else sets the field.
			await comment(job, e.refusalComment ?? REFUSAL_COMMENTS["config-refused"]).catch(() => {});
			log("refused_config", { kind: job.kind ?? null, refunded });
			// budgetReserved reflects the LEDGER: whether the GLOBAL slot is still held after the refund (`globalHeld`).
			return { outcome: "policy", reason: "config-refused", exitCode: null, turns: null, tokens: null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: globalHeld(), ...(dollars ? { dollars } : {}) }; // return => not retried
		}

		// A spawn fault (docker daemon down / binary missing) reserved a slot but never started a
		// container, so nothing was spent -- give the slot back before the retry. Every other throw
		// here (exit-1 infra, unknown exit) means the container ran and legitimately spent its slot,
		// so `reason` gates the release to the never-started case only. It releases only what `held` still
		// lists and run once per invocation; a BullMQ retry reserves afresh, so this cannot double-release.
		// Issue #1606: nor has a run that the provider refused before it cost anything used a place of the day: it comes back for the credit, as often as
		// that is refused, and each try would take another.
		if ((isNeverStartedRetry(e) || e instanceof PlanCreditHold || e instanceof PlanLimitRedraw) && !slotOwnedByRun) {
			// All-or-none (issues #242 and #499 part B): a never-started container follows EVERY job-count reserve, so
			// every held ledger refunds together, last first, through the one helper -- and a scoped or project refusal
			// returned above with the ledgers before it already given back.
			// NOT for an armed run's slot (issue #645, `slotOwnedByRun`): the run's ledger says the slot is held, so the
			// retry carries it instead of reserving; refunding it here would let that retry run on a slot nothing counts.
			// The cost: a run whose every attempt never started keeps one slot counted, the safe side.
			await refundLedgers(e.reason);
		}
		// After the refund, so it says what the ledger holds: false when never-started gave the global slot back, true
		// for a real container that ran and spent (exit-1 infra / unknown exit) or a refund that did not land.
		if (e instanceof InfraRetry) {
			e.budgetReserved = globalHeld();
			retrySandboxAttempt = deps.retrySandboxAttempt ?? null;
		}
		throw e;
	} finally {
		if (prepared && job.watch && !comesBack) await collectWatch({ job, prepared, completed: watchCompleted, policyRefused: watchPolicyRefused, usage: watchUsage }).catch(() => {});
		if (prepared && job.questionGrouping && !comesBack) await deps.questionGroupRuntime?.collect({ job, prepared, completed: watchCompleted }).catch(() => {});
		// Issue #1097: a dispatcher decision settles its day hold and writes its journal entry, whatever the container did.
		if (prepared && job.dispatcherDecision) await deps.dispatcherRuntime?.collect({ job, prepared, completed: watchCompleted, policyRefused: watchPolicyRefused, usage: watchUsage, containerRan: containerRan || (containerAsked && !provedNotStarted) }).catch(() => {});
		// Issue #789: a workflow step settles its hold and decides its workflow's next phase, whatever the container did.
		if (prepared && job.workflowStep) await deps.workflowRuntime?.collect({ job, prepared, completed: watchCompleted, usage: watchUsage, containerRan: containerRan || (containerAsked && !provedNotStarted), exitFields: stepWaitDigest ? { waitDigest: stepWaitDigest } : null }).catch(() => {});
		if (prepared && job.answerDraft) await deps.answerDraftRuntime?.collect({ job, prepared, completed: watchCompleted, result: answerUsage }).catch(() => {});
		// Issue #1240: a council's votes are counted and its day's hold settled, whatever the container did.
		if (prepared && job.council) await deps.councilRuntime?.collect({ job, prepared, containerRan: containerRan || (containerAsked && !provedNotStarted), usage: watchUsage }).catch(() => log("council_collect_unavailable", {}));
		// Issue #1358: a task's draft, read off the digest its runner signed. One that did not complete is index.mjs' to end.
		if (prepared && job.taskDraft) await deps.taskDrafts?.collect({ job, prepared, completed: watchCompleted, usage: watchUsage, pastBound: billedPastBound }).catch(() => {});
		if (prepared && job.fixDraft) await deps.fixDrafts?.collect({ job, prepared, completed: watchCompleted, usage: watchUsage, pastBound: billedPastBound }).catch(() => {});
		// Issue #1358: what a folder's task changed in its copy, kept for a person, and the copy's scratch removed, whatever the run did.
		if (prepared?.folderTask) await deps.folderTasks?.collect({ job, prepared, containerRan: containerRan || (containerAsked && !provedNotStarted), completed: watchCompleted }).catch(() => log("folder_task_uncollected", {}));
		// Issue #834: a merge review's verdict, read from its outbox for the head it was asked about, and the gate's next look.
		if (prepared && job.purpose === "merge-review" && prepared.outboxDir && !comesBack) await deps.mergeReview?.collect({ job, prepared, completed: watchCompleted }).catch(() => {});
		// The job goes with it (issue #1023): the cleanup asks whether this job's own trigger keeps a sandbox for its runs.
		if (prepared) await cleanup(prepared, { job, ...(retrySandboxAttempt !== null ? { retrySandboxAttempt } : {}) }).catch(() => {});
	}
}

/** Thrown for the retryable (infra) class only. The BullMQ processor lets this propagate to retry. */
/**
 * The one `session` object the run record carries, from the host's intent and the container's report
 * (INT-RUN-HISTORY-FILE-CONTRACT).
 *
 * Both halves matter and neither is sufficient. The host knows whether a key resolved and which gate
 * refused; only the container knows what pi actually did with the file it was handed. A host that staged
 * a transcript while the runner reports `resumed: false` is a real event -- a corrupt file, a degrade --
 * and with one number alone it is indistinguishable from an ordinary cold start.
 *
 * The runner's verdict WINS on `resumed`, because it is the one that observed the outcome. The host's
 * reason is kept when the runner has none to give (a container that died before its exit line), AND when
 * the host itself refused -- see the second precedence rule below.
 *
 * PII-free by construction: a boolean, a fixed enum, an integer. The key and the branch name are
 * deliberately absent -- this record holds no attacker-chosen string, and a branch name is one.
 */
function mergeSession(prepared, fromRunner, promoted = null) {
	const host = prepared?.session;
	if (!host && !fromRunner) return null;
	// Issue #643: a job that is not a resume job now runs on a live transcript file (`prepared.live`), which the runner
	// opens empty and reports as `absent`. That is a fact about the live file, not about resuming, and this object
	// describes resuming: such a job's record says `disabled`, exactly what the runner said for it before the live file
	// existed, so its record is byte-identical to one written before the feature. Narrow on purpose, the live file and
	// the runner's token exactly `absent`: any other report is carried as it always was, and resume jobs (`host`
	// present) never reach this line.
	if (!host && prepared?.live && fromRunner?.resumed === false && fromRunner.reason === "absent") return { resumed: false, reason: "disabled", bytes: null };
	// A HOST GATE THAT REFUSED OUTRANKS THE RUNNER'S `absent`, and without this rule it never reached a
	// record at all. A refused read stages a 0-byte file rather than nothing (session-store.mjs, where the
	// reasoning is pi's EEXIST race), the container is handed that file either way, and pi opens it and
	// finds no messages -- so the runner reports `absent` on EVERY host refusal. Letting that win overwrote
	// the answer with a restatement of the question: `expired` and `pi-version-changed` reached no
	// completed record in the feature's whole life, and `docs/sessions.md`'s promise that every cold start
	// is nameable in the record was false for them.
	//
	// Narrow on purpose, `host.resume === false` and the runner's token exactly `absent`. When the host
	// DID stage a transcript and the runner still reports `absent`, the two genuinely disagree, and that
	// disagreement is the event this object exists to show; the runner keeps winning there. So does its
	// `unparseable`, which reports a degrade the host could not see.
	const hostRefused = host?.resume === false && typeof host.reason === "string";
	return {
		resumed: fromRunner ? fromRunner.resumed : false,
		// A promotion that was refused is the more useful reason to surface: "locked" or
		// "not-a-regular-file" says why the NEXT run will cold-start, which is the thing an operator
		// chasing "it never resumes" needs. It only ever replaces a reason on the completed path.
		reason:
			(promoted && !promoted.promoted ? promoted.reason : null) ??
			(hostRefused && fromRunner?.reason === "absent" ? host.reason : null) ??
			fromRunner?.reason ??
			host?.reason ??
			null,
		bytes: promoted?.bytes ?? host?.bytes ?? null,
	};
}

/**
 * Our own words for why a resolver did not produce a value, turned into a phrase at the refusal site --
 * the shape the egress refusal already uses for its `state` discriminator. The `??` fallback in the caller
 * is not decoration: a failure code added in secrets.mjs must degrade to a generic sentence rather than
 * print `undefined` on a public issue.
 */
const SECRET_FAILURES = {
	exit: "refused that reference",
	empty: "printed nothing",
	overflow: "printed more than the size cap allows",
	nul: "printed a value containing a NUL byte, which the secret contract refuses",
	utf8: "printed bytes that cannot be delivered as an exact UTF-8 file",
	"file-missing": "did not return the declared file secret",
};

/**
 * The bundle resolver's failures (issue #704, secret-bundles.mjs), our words, the `SECRET_FAILURES` rule: an unknown
 * code degrades to the caller's generic sentence. None names a variable or a value: this text is posted publicly.
 */
const BUNDLE_FAILURES = {
	exit: "refused the bundle's reference",
	empty: "printed no variable",
	overflow: "printed more than the bundle size cap allows",
	nul: "printed output containing a NUL byte",
	utf8: "printed bytes or a JSON string that cannot be delivered as an exact UTF-8 file",
	"file-missing": "did not return a variable declared for file delivery",
	malformed: "printed output that is not in the format its profile declares",
	quoted: "printed a quoted dotenv value, and the dotenv grammar takes no quotes (declare the profile as json instead)",
	"not-string": "printed a JSON value that is not a string",
	"bad-name": "printed a name that is not an environment variable name",
	duplicate: "printed one variable twice",
	"empty-value": "printed a variable with an empty value",
	"value-too-large": "printed a value larger than one secret may be",
	"too-many": "printed more variables than one bundle may carry",
};

/**
 * Is this throw the "the runner never ran" retry (issue #227), whichever path raised it: a never-started exit
 * (`isNeverStartedExit`), a spawn fault, or a pre-start gate? The catch's refunds (the job-count slots and, issue
 * #501, the dollar hold) key off this one test.
 */
function isNeverStartedRetry(e) {
	return e instanceof InfraRetry && e.reason === "container-never-started";
}

export class InfraRetry extends Error {
	constructor(message, { cause, fault, reason, exitCode, turns, tokens, session, usage, provider, model, budgetReserved, dollars, resources, loaded, cutShort } = {}) {
		super(message, cause ? { cause } : undefined);
		this.name = "InfraRetry";
		this.piDispatchRetry = true;
		// The message default is never recorded or passed on as text: the record's door (`recordReasonOf`) records a
		// reason that is no token as `worker-error`, and the failure hook flattens one to `infra`. A throw that knows its
		// cause passes a token.
		this.reason = reason ?? message;
		this.exitCode = exitCode ?? null;
		this.turns = turns ?? null;
		this.tokens = tokens ?? null;
		// A deliberate in-passing repair: the EXIT_INFRA throw has passed `session` since the resume
		// feature landed, but this destructure never read it, so every infra-retry record silently
		// recorded session:null and a degrade seen only on a retried attempt left no trace. Latent
		// because buildRecord's `?? null` made the drop indistinguishable from an honest absence.
		this.session = session ?? null;
		// The usage-ledger trio (INT-RUN-HISTORY-FILE-CONTRACT): carried on the throw path so a
		// catch-path record attributes exactly what the return path would have.
		this.usage = usage ?? null;
		this.provider = provider ?? null;
		this.model = model ?? null;
		this.budgetReserved = budgetReserved ?? null;
		// Issue #501: the dollar reservation's outcome (`dollarsRecord`), or null when no dollar window applied. Set by
		// the processor on a throw after the reservation, so a retried attempt's record says what its window was charged.
		this.dollars = dollars ?? null;
		// Issue #596: what the container used, off its exit line, or null; set on a throw after a container ran.
		this.resources = resources ?? null;
		// Issue #800: what the run loaded, for a throw that REPLACES another (`runJob` sets it on the first), or that comes out
		// of the run's wrapper before the processor noted it. Absent otherwise, so an error that holds none says so.
		if (loaded !== undefined && loaded !== null) this.loaded = loaded;
		// Issue #1422: the worker itself stopped the container while it still ran. Absent otherwise.
		if (cutShort === true) this.cutShort = true;
		// Issue #1580: what kind of thing was broken (`FAULT_CAUSES`), where the reason alone does not say it.
		if (fault !== undefined) this.faultCause = fault;
	}
}

/** The forge did not answer, or not as it does (issue #1580): retried as any infrastructure failure is, and told apart from a runtime that failed. */
export class ForgeRetry extends InfraRetry {
	constructor(message, options = {}) {
		super(message, { ...options, fault: "forge" });
	}
}

/**
 * A local job held until rootful Podman's service restarts (issue #448, gate round 2 of PR #473). An `InfraRetry`, so
 * any path that does not know it still retries rather than failing the job for good; `makeProcessor` knows it, and
 * moves the job to the delayed set without spending an attempt until the hold has lasted `PODMAN_RESTART_HOLD_MAX_MS`.
 */
export class PodmanRestartHold extends InfraRetry {
	constructor(message, options) {
		super(message, options);
		this.name = "PodmanRestartHold";
		this.holdUntilRestart = true;
	}
}

/**
 * A job held on a rootless network keeper that is running on its own bridge but younger than the minimum age (issue
 * #476). An `InfraRetry`, so any path that does not know it still retries; `makeProcessor` knows it, and moves the job to
 * the delayed set for `young.waitMs` without spending an attempt, up to `NETNS_KEEPER_YOUNG_HOLD_MAX_MS`.
 */
export class NetnsKeeperYoungHold extends InfraRetry {
	constructor(message, { young, remedy = null, ...options } = {}) {
		super(message, options);
		this.name = "NetnsKeeperYoungHold";
		this.keeperYoung = young;
		this.keeperRemedy = remedy;
	}
}

/**
 * A recovery job held while the run it continues still has a container running on this host (issue #645). An
 * `InfraRetry` with `container-never-started`, so any path that does not know it still retries and refunds nothing it did
 * not take; `makeProcessor` knows it by `recoveryWaitMs`, and moves the job to the delayed set for that long without
 * spending an attempt (a recovery job has one), the move the two holds above make.
 */
/**
 * A job whose project's secret bundle names a profile this host does not serve, on a multi-host worker's SHARED queue
 * (issue #704 review). An `InfraRetry`, so any path that does not know it still retries; `makeProcessor` knows it by
 * `bundleProfileHold`, and moves the job to the delayed set for the never-fits gate's recheck without spending an
 * attempt, so a host that declares the profile can take it.
 */
export class SecretBundleProfileHold extends InfraRetry {
	constructor(message, options) {
		super(message, options);
		this.name = "SecretBundleProfileHold";
		this.bundleProfileHold = true;
	}
}

/**
 * Issue #1605: a login signed out between its token and the container, after the reservation. An `InfraRetry` that never started, so what
 * was reserved goes back as it does for any other; `makeProcessor` knows it, and the job waits for the sign-in without an attempt.
 * `budgetReserved: false` where it is found before that.
 */
export class LoginSignedOutHold extends InfraRetry {
	constructor(message, { connection = null, ...fields } = {}) {
		super(message, { budgetReserved: true, ...fields, reason: "container-never-started" });
		this.name = "LoginSignedOutHold";
		this.signedOutHold = true;
		this.connection = connection;
	}
}

/** Throws that hold where the credential of `job`'s provider is a login a person must sign in to again; says nothing of any other answer. */
function signedOutOrGoOn(credential, job) {
	if (credential.ok === true || credential.managed !== true || !SIGN_IN_NEEDED.includes(credential.reason)) return;
	throw new LoginSignedOutHold("its subscription login was signed out before its start", { connection: loginOf(job, job.provider) ?? null, provider: job.provider ?? null, model: job.model ?? null, budgetReserved: false });
}

/**
 * Issue #1606: the credit a full plan's job was to go on with does not pay for it after all, found as its limit was set aside or right
 * before its container: another run took what was left, or a person changed it. It never started, so everything it holds goes back;
 * `makeProcessor` makes it the wait for the plan it was, at no attempt. One that did start and that the provider refused before it spent anything is the same wait with another
 * `reason`: its place among the day's jobs goes back too, and it stays on the credit.
 */
export class PlanCreditHold extends InfraRetry {
	constructor({ why, until }, { connection, ...fields }) {
		super("the credit that comes with the plan does not pay for this run now", { reason: "container-never-started", budgetReserved: true, ...fields });
		this.name = "PlanCreditHold";
		this.creditHold = { why, until, connection };
	}
}

/**
 * Issue #1846: a full plan refused a random pool's run before it used a tool or cost a thing, and the draw is free to take another model.
 * `makeProcessor` makes it a wait of a second at no attempt, and its place among the day's jobs goes back, as a credit's refusal does.
 */
export class PlanLimitRedraw extends InfraRetry {
	constructor(fields = {}) {
		super("the plan is full and the run cost nothing, so the pool draws again", { budgetReserved: true, ...fields });
		this.name = "PlanLimitRedraw";
		this.limitRedraw = true;
	}
}

/** Issue #1605: a run that resumes a conversation starts on that conversation's login, written down for its next pickup. */
export class LoginsMovedHold extends InfraRetry {
	constructor(message, fields = {}) {
		super(message, { ...fields, reason: "container-never-started", budgetReserved: false });
		this.name = "LoginsMovedHold";
		this.loginsMovedHold = true;
		this.unread = fields.unread === true;
	}
}

/**
 * Issue #1264: a job that names an MCP server another host is signed in to, on a multi-host worker's SHARED queue: handed back for
 * that host, `SecretBundleProfileHold`'s deferral, without spending an attempt.
 */
export class McpSignInHold extends InfraRetry {
	constructor(message, options) {
		super(message, options);
		this.name = "McpSignInHold";
		this.mcpSignInHold = true;
	}
}

/**
 * Issue #1311: a job whose model key this host's relay keeps, while the relay does not answer: back to the delayed set and asked again,
 * without spending an attempt, since nothing about the job is wrong.
 */
export class ModelRelayHold extends InfraRetry {
	constructor(message, options) {
		super(message, options);
		this.name = "ModelRelayHold";
		this.modelRelayHold = true;
	}
}

/**
 * Issue #918: a private endpoint the job's trigger grants that this host does not declare, on a multi-host worker's
 * SHARED queue: handed back for a host that declares it, `SecretBundleProfileHold`'s deferral, without spending an
 * attempt. `endpoint` is the first such id (operator config, for the defer hash), never a host or port.
 */
export class PrivateEndpointHold extends InfraRetry {
	constructor(message, options) {
		super(message, options);
		this.name = "PrivateEndpointHold";
		this.privateEndpointHold = true;
		this.endpoint = typeof options?.endpoint === "string" ? options.endpoint : null;
		// `slot`: held for the pickup to take the endpoint's slot (index.mjs defers it as `private-endpoint`), not for a
		// host that declares it.
		this.slot = options?.slot === true;
	}
}

/**
 * The HTTP status of a failed pull-request head read, or null: octokit's `status`, else the `returned <code>` the
 * fetch-based forge hosts put in their InfraRetry message (status only, never the body). Read only to tell a
 * determinate 401/403/404 from a fault worth retrying.
 */
function headReadStatus(error) {
	if (Number.isInteger(error?.status)) return error.status;
	const m = /\breturned (\d{3})\b/.exec(String(error?.message ?? ""));
	return m ? Number(m[1]) : null;
}

/**
 * Whether a failed head read is a RATE LIMIT (issue #704 review round 2): octokit's error carries the response headers,
 * and GitHub's primary limit answers 403 with `x-ratelimit-remaining: 0`, its secondary limit 403 or 429 with a
 * `retry-after`. A header is read by name only, never echoed. The fetch-based hosts surface no headers, and their
 * 429 is already outside the determinate set.
 */
function headReadRateLimited(error) {
	const headers = error?.response?.headers;
	if (headers === null || typeof headers !== "object") return false;
	const get = (name) => (typeof headers.get === "function" ? headers.get(name) : headers[name]);
	const remaining = get("x-ratelimit-remaining");
	return String(remaining ?? "") === "0" || (get("retry-after") !== undefined && get("retry-after") !== null);
}

/**
 * A job this worker must not run because something it reads was written by a newer pi-dispatch: the triggers file a
 * free gate reads live, or a checkpoint (`DES-STORE-VERSION-WHEN-NEEDED`). The processor's catch DEFERS it
 * (`newer-release`) rather than count an attempt, so the job waits for a worker that can read it, spending nothing.
 * `what` names the store, for the log line only.
 */
export class NewerReleaseHold extends InfraRetry {
	constructor(what) {
		super(`${what} was written by a newer pi-dispatch`, { budgetReserved: false });
		this.name = "NewerReleaseHold";
		this.newerRelease = true;
		this.what = what;
	}
}

/**
 * A follow-up whose item has another job waiting or running (issue #1309 part 3): index.mjs puts it back (`item-busy`)
 * without spending an attempt, with nothing reserved, settled, recorded or posted.
 */
export class FollowUpHold extends InfraRetry {
	constructor() {
		super("another job of this follow-up's item waits or runs", { reason: "container-never-started", budgetReserved: false });
		this.name = "FollowUpHold";
		this.followUpHold = true;
	}
}

/**
 * A run whose task was given a file that is on a machine which does not answer (issue #1895): index.mjs puts it back (`given-host`), named after that
 * machine, with no attempt spent and nothing recorded or posted. It goes on once the machine answers, or once a person takes the file away.
 */
export class GivenHostHold extends InfraRetry {
	constructor(host) {
		super("a machine that keeps a file this task was given does not answer", { reason: "container-never-started", budgetReserved: false });
		this.name = "GivenHostHold";
		this.givenHost = host;
	}
}

/**
 * A person's report of a To do whose run has to wait for another job of the same issue or pull request (issue #1470): index.mjs
 * puts it back (`item-busy`) as it does a follow-up, with no attempt spent and nothing recorded or posted.
 */
export class ItemBusyHold extends InfraRetry {
	constructor() {
		super("another job holds the window of this report's item", { reason: "container-never-started", budgetReserved: false });
		this.name = "ItemBusyHold";
		this.itemBusyHold = true;
	}
}

export class RecoveryWaitHold extends InfraRetry {
	constructor(message, { waitMs = RECOVERY_WAIT_MS, recoveryRetry = false, ...options } = {}) {
		super(message, options);
		this.name = "RecoveryWaitHold";
		this.recoveryWaitMs = waitMs;
		// Issue #1298: true for a recovery's own start that failed before anything ran (the run it recovers is not
		// running), so its wait is recorded `recovery-retry` and not `recovery-wait`.
		this.recoveryRetry = recoveryRetry === true;
	}
}

export { EXIT_COMPLETED, EXIT_INFRA, EXIT_POLICY };
