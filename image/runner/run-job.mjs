import { canaryLoadOf } from "./src/package-canary.mjs";
import { watchProgramStarts } from "./src/program-start.mjs";
import { installSubscriptionCredentials } from "./src/subscription-credentials.mjs";
import { subscriptionRefreshFetch } from "./src/subscription-refresh-fetch.mjs";
import { subscriptionRoute } from "./src/subscription-routes.mjs";
// env-internal PI_SUBSCRIPTION_AUTH: host-approved access snapshot metadata, never an operator override.
import { verifySubscriptionAuthEntries, installSubscriptionRegistrationGuard } from "./src/community-auth-adapter.mjs";
import { readQuestionGrouping, executeQuestionGrouping } from "./src/question-grouping.mjs";
import { readModelPoolCheck, executeModelPoolCheck } from "./src/model-pool-check.mjs";
import { readAnswerDraft, createAnswerDraftTools } from "./src/answerer.mjs";
import { readCouncil, executeCouncil } from "./src/council.mjs";
import { executeFixDraft, readFixDraft } from "./src/fix-draft.mjs";
import { executeGoalsDraft, readGoalsDraft } from "./src/goals-draft.mjs";
import { executePartsDraft, readPartsDraft } from "./src/parts-draft.mjs";
import { executePlanDraft, readPlanDraft } from "./src/plan-draft.mjs";
import { executeStepsDraft, readStepsDraft } from "./src/steps-draft.mjs";
import { executeTaskDraft, readTaskDraft } from "./src/task-draft.mjs";
import { existsSync } from "node:fs";
import { readWatchDecision, executeWatchDecision } from "./src/watch-decision.mjs";
import { readWatchTools, createWatchTools } from "./src/watch-tools.mjs";
import { readWatchMode, assertWatchCompatible, watchToolOptions } from "./src/watch.mjs";
import { createDispatcherWait, readWorkflowFile } from "./src/dispatcher-wait.mjs";
import {
	createAgentSession,
	createCodemodeExtension,
	createMcpExtension,
	createToolSearchExtension,
	getAgentDir,
	ModelRuntime,
	SettingsManager,
	VERSION,
} from "@earendil-works/pi-coding-agent";
// Issue #645: pi-coding-agent does not re-export runToolCall, the one call that runs a tool through the session's own
// hooks without the agent loop. Pinned exactly in package.json, and pinned-api.test.mjs holds that this resolves to
// the copy pi-coding-agent itself loads, so the hooks and tools it is handed are that copy's.
import { runToolCall } from "@earendil-works/pi-agent-core";
import {
	assertAwaitInputHasSession,
	assertJobInputsReadable,
	assertPackagePathsExist,
	assertSessionMountReady,
	commandName,
	enforceOfflineMode,
	jobSettings,
	mountAdvisories,
	parseRunnerEnv,
	readPrompt,
} from "./src/config.mjs";
import { promptAdditionsOf } from "./src/prompt-additions.mjs";
import { buildLoadedResourceLoader, buildRoleChildResourceLoader, GLOBAL_PI_DIR, JOB_PI_DIR, TRIGGER_SKILLS_DIR, WORKSPACE } from "./src/loader.mjs";
import { createSkillsUsed } from "./src/skills-used.mjs";
import { createResidentPins } from "./src/resident-pins.mjs";
import { createResidentMessages } from "./src/resident-messages.mjs";
import { createFleetChatCommand, FLEET_CHAT_COMMAND, FLEET_CHAT_ENV, FLEET_CHAT_STATE_DIR, readFleetChatMode } from "./src/fleet-chat.mjs";
import { createDeskCommand } from "./src/desk.mjs";
import { assertOutsideResidentMounts, createKeylessRefusals, createResidentBackstop, hideSessionModelChoice, readResidentMode, residentExitFields, RESIDENT_KEYLESS_ENV, RESIDENT_SEGMENT_BACKSTOP } from "./src/resident.mjs";
import { readMergePolicy } from "./src/merge-policy.mjs";
import { readSettled } from "./src/settled.mjs";
import { createMergeVerdict, readMergeReview } from "./src/merge-verdict.mjs";
import {
	AWAITING_INPUT,
	capExitMessage,
	captureTerminal,
	classifyPromptRejection,
	classifyStopReason,
	classifyThrow,
	configError,
	COST_CAP,
	SUBSCRIPTION_ALLOWANCE,
	costRefusalField,
	decideExit,
	EXIT_COMPLETED,
	EXIT_INFRA,
	EXIT_POLICY,
	loadRetryPredicate,
	MODEL_POOL_CHECK_REFUSED,
	COUNCIL_REFUSED,
	FIX_DRAFT_INVALID,
	TASK_DRAFT_INVALID,
} from "./src/outcome.mjs";
import { freshDispatcher, restoreEnvProxyDispatcher } from "./src/env-proxy.mjs";
import { installModelRelay } from "./src/model-relay.mjs";
import { readCgroupUsage } from "./src/cgroup-usage.mjs";
import { createExitWriter, readExitKey, writeAllSync } from "./src/exit-line.mjs";
import { createLoadedRecorder, createLoadTee, toolsBroughtByHost } from "./src/loaded.mjs";
import { createJobModelRuntime, loadPiAuthStorage } from "./src/model-runtime.mjs";
import { countPackageResources, findShadowedSkills, isFlowLoaded, owningRoot } from "./src/packages.mjs";
import { isNestedRunner, runAsPiCli } from "./src/child-route.mjs";
import { createChildWatch } from "./src/child-watch.mjs";
import { precheckAtExit } from "./src/plan-check.mjs";
import { openSessionManager } from "./src/session.mjs";
import { recordRunThinkingLevel, requestedThinkingLevel, thinkingExitField, transcriptThinkingLevel } from "./src/thinking.mjs";
import { assertThinkingLevel, openForkSessionManager, recordForkSettings } from "./src/fork.mjs";
import { attachTokenBudget } from "./src/token-budget.mjs";
import { assertExcludeToolsKnown, excludableToolNames } from "./src/tools.mjs";
import { createJobMcp, mcpExcludableNames, mcpShadow, readJobMcp, takeMcpTokens } from "./src/mcp.mjs";
import { applyApprovalDecision, approvalDecisionFromEvent, approvalShadow, approvalTerminal, createRequestApproval, writeApprovalFile } from "./src/request-approval.mjs";
import { decisionWords, openJobAgent, rulesOf, runAgentJob } from "./src/agent-job.mjs";
import { awaitInputShadow, createAwaitInput, parkedTerminal, writeQuestionFile } from "./src/await-input.mjs";
import { createRoleSubagents, readRoleInputs, roleSubagentShadow } from "./src/model-roles.mjs";
import { createRoleChildSessions } from "./src/role-child-session.mjs";
import { createReportProgress, reportProgressShadow } from "./src/report-progress.mjs";
import { createNotePropose, noteProposeShadow } from "./src/note-propose.mjs";
import { createResidentNotes } from "./src/resident-notes.mjs";
import { createViewPropose } from "./src/view-propose.mjs";
import { createDoneMeans, writeDoneMeansFile } from "./src/done-means.mjs";
import { createMainVerdict, writeMainVerdictFile } from "./src/main-verdict.mjs";
import { promptWithSteps, readProgressSteps } from "./src/progress-steps.mjs";
import { createRoadmapMove } from "./src/roadmap-move.mjs";
import { assertSteerReady, createInbox } from "./src/inbox.mjs";
import { createCostWarnings, readTimeLimit, steersQueued, TIME_LIMIT, TURN_LIMIT } from "./src/cost-warning.mjs";
import { FRAME_FD, frameFdOpen, isolateStdin, openFrameReader } from "./src/steer-frames.mjs";
import { findOrphans, RECOVERY_PROMPT, recoverSession } from "./src/recover.mjs";
import { ANSWERED_EVENT, answerSleptCall, assertPauseReady, createQuestionWait, onlyCallOfItsMessage, readAnswerFile, WAITING_EVENT, WAKE_PROMPT } from "./src/question-wait.mjs";
import { NO_TURN_LIMIT, attachTurnBudget } from "./src/turn-budget.mjs";
import { activityFileWriter, activitySettleMs, createActivityWatch, readActivityLimits } from "./src/activity.mjs";
import { createHungWatch } from "./src/hung.mjs";
import { createCallEnder, endedText } from "./src/end-call.mjs";
import { createCredentialRefresher, readCredentialRefreshWanted } from "./src/credential-refresh.mjs";
import { createToolStartLatch, installProviderFailureObserver, providerReplaySafe } from "./src/provider-failure.mjs";
import { LAYOUT } from "./src/layout.mjs";
import { assertLoginPackagesLoaded, loginPackageRoots, openLoginsAlone } from "./src/login-alone.mjs";
import { applyBundleEnv } from "./src/bundle-env.mjs";
import { verifySecretFiles } from "./src/secret-files.mjs";
import { spentFloors, startSpentReporter } from "./src/spent.mjs";
import { createTranscriptMirror, transcriptMirrorWanted } from "./src/transcript-mirror.mjs";
// NOTE: usage-meter.mjs meters at ModelRuntime.prototype, with the class handed over from the import above,
// and reaches pi-ai (its compat half, the brake's stream factory) only through a copy it proves at runtime,
// never a static import. Never add a pi-ai package specifier to this file's imports: two copies of that
// package are installed and a plain specifier binds the HOISTED one, which pi does not use.
// pinned-api.test.mjs guards this file against exactly that string.
import {
	assertPoliciesEnforceable,
	createPolicyGuard,
	createUsageMeter,
	installProcessUsageMeter,
	meterStopHandler,
	notionalProviders,
	openChildLedger,
	policyEnforcement,
	publishPriceTable,
	resolvePiAiCompat,
} from "./src/usage-meter.mjs";

// FIRST, before anything else this file does (issue #500): is this the job's runner, or a NESTED copy of it that a
// tool started as a pi CLI? pi's stock subagent example spawns `process.execPath process.argv[1] <pi args>`, which in a
// job is this file, and before this check such a child ran the whole job prompt again (OQ-011 M1). A nested runner runs
// as the pi CLI instead, metered through the job runner's ledger directory (child-route.mjs runAsPiCli): it reads no
// exit key, writes no exit line, installs no SIGTERM handler, never reaches main() (the block at the end of this file
// is the job runner's alone), never reads /job and opens no ledger directory of its own.
const nestedRunner = isNestedRunner(process.env, process.pid);
if (nestedRunner) await runAsPiCli();

const JOB_DIR = LAYOUT.job;
const PROMPT_PATH = `${JOB_DIR}/prompt.md`;

/** Log a stable identifier, never task content. Issue bodies are user-authored personal data.
 *  Newline-DELIMITED, not merely newline-terminated: the leading \n closes whatever un-newlined
 *  write a subprocess sharing this stdout left dangling, which otherwise glues onto this line and
 *  costs the host every exit-line field at once (issue #224, OQ-003). The host also repairs glued
 *  lines on its side (`parseTailLine`), because this fix only reaches deployments that pull a new
 *  image; both halves are deliberate. */
function log(event, fields = {}) {
	// env-internal PI_JOB_ID: set by the worker on the container, so a log line can name its job.
	process.stdout.write(`\n${JSON.stringify({ event, jobId: process.env.PI_JOB_ID, ...fields })}\n`);
}

/** The four fields the exit line's `tokens` object always carries, whichever meter produced them. */
function pickTotals({ input, output, total, cost }) {
	return { input, output, total, cost };
}

/**
 * What the process-wide meter has counted, as the exit line carries it: `tokens` and, when it observed a call, `usage`.
 * Empty until the meter installs; then set, so EVERY exit line after that carries them, the outer catch's included
 * (issue #543): a call an extension made while it loaded may have spent before a later check refused the job
 * (command-unregistered, say), and an exit line without tokens would hide that spend from the settlement.
 */
let meteredExitFields = () => ({ ...roleExitFields() });
/**
 * The meter's stop, if it stopped, as the outcome decideExit ranks it, else null. Set with meteredExitFields. A throw
 * after a stop (a load-time call refused, then command-unregistered) exits with the STOP's reason, the same ranking
 * decideExit gives a stop over a rejected prompt, so the record says why the job really ended (PR #547's review).
 */
let meterStopAtExit = () => null;
/**
 * The job's first cost refusal rule (issue #507, outcome.mjs COST_REFUSALS), or null, and its numbers (issue #985), or
 * null: the cost guard's own, or since issue #985 a pi child's whose refusal stopped the job. Set once the guard exists. Every exit-line path spreads
 * costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), so a `cost-cap` line names which rule refused, and
 * on what numbers.
 */
let costRefusalWhy = () => null;
let costRefusalNumbers = () => null;
/**
 * The turn count and the session as they stand, for an exit line written by the SIGTERM handler (issue #545). Empty
 * until the turn budget is attached; then set, so a line written on a stop carries what the decided line would have.
 */
let liveExitFields = () => ({});
let roleExitFields = () => ({});
/**
 * Issue #888: the activity watch's exit-line field (`activity`), and its stop as decideExit ranks it, for the paths that
 * write a line outside main's decided one (the catch path and SIGTERM). Empty and null until the watch exists, so a run
 * without it writes the line it always did.
 */
let activityExitFields = () => ({});
/** Issue #1850: whether a hung call was ended, which may hold this process as it leaves (end-call.mjs). */
let callEnded = () => false;
let activityStopAtExit = () => null;
/**
 * Issue #1409: the exit line's `thinkingLevel`, the level the session started at, for every path that writes a line once
 * the session exists (the decided one, SIGTERM's and the catch path's). Empty until then, and on a job that asked for no
 * level, so its line is the one it always wrote.
 */
let thinkingExitFields = () => ({});
/** Issue #888: where the activity counters go on a copying venue (the transcript mirror's signed record); a no-op elsewhere. */
let sendActivityRecord = () => {};
/** The exit line's `context`: how full the context was, or nothing at all where pi measured nothing (the decided line says why). */
const contextField = (usage) => (Number.isFinite(usage?.tokens) && Number.isFinite(usage?.contextWindow) && usage.contextWindow > 0 ? { context: { tokens: usage.tokens, window: usage.contextWindow } } : {});
/**
 * The meter's teardown (issue #500 part E's review): the children hook's final fold, its STOP and its teardown rule, and
 * the teardown line. Empty until the meter installs; idempotent. The prompt's finally runs it, and so do the SIGTERM
 * handler and the outer catch before they write their exit line, so every line a metered run writes carries the final
 * fold and every unmetered child the detector would count. Bounded: the fold reads at most CHILD_LEDGER_MAX_FILES open
 * files and the /proc scan stops at its time budget, well inside the stop's grace period.
 */
let finishMeter = () => {};

/** The exit line's key (issue #545) and its one writer, both set in the job runner's block at the end of this file before main runs. */
let exitKey;
let exitWriter;
/**
 * Issue #686: the stdin frame channel a stdin-steered attempt's messages arrive on (`{ open, consumed }` for
 * src/inbox.mjs), set beside the key in the job runner's block; null when frame 1 brought no key. Read only when the
 * key came over `stdin-frames`; every other attempt is the mount transport, exactly as before.
 */
let frameChannel = null;
// The job's MCP servers' close (REQ-MCP-OPERATOR-SERVERS), for the catch path: a throw after they connected (a refused
// command, a shadowed tool) skips the prompt's finally, and a live stdio server's pipes would keep this process up.
let stopMcp = async () => {};
/**
 * Issue #1136: whether this runner hosts a resident (src/resident.mjs), and its backstop's stop, both set in main once
 * the mode is read. A resident's line is followed by an explicit exit: its extension is expected to hold timers (a
 * heartbeat), so waiting for the event loop to drain, as a job does, would leave a container that already wrote its line
 * running and beating. The stop comes first on the paths that write the decided and the caught line, so the backstop
 * cannot put its own verdict on the one line while the run's is still being made (the caught path awaits the MCP close).
 */
let residentMode = false;
let stopResidentBackstop = () => {};
/**
 * Issue #1136: the meter stop's `cause` (child-watch.mjs: the settled spend passed the cap), which the exit writer's
 * resident shape reads to tell a spent hold from a cost-cap stop with no refusal of its own. Set by the meter's one stop.
 */
let meterStopCause = null;
/** Issue #1136: a resident's own end of its segment on a stop, set in main once its command is about to run; a no-op before. */
let endResidentSegment = () => {};

/** Issue #1843: ends the line to another agent's user, and that user with it. Set in main once it came, a no-op before: an open line would keep a runner that refused its job alive, and its container. */
let closeAgent = () => {};

/** What a completed run hands over in a file beside its session, each with its digest for the signed exit line, null for what it has none of. One place, for pi and for another agent (issue #1843). */
function handOver({ cfg, outcome, awaitInput, requestApproval, approval, doneMeans, mainVerdict }) {
	// Issue #917: a COMPLETED run's question file (the ask it ended on, the questions it withdrew), beside the session
	// file, and its digest for this signed line. Nothing on any other exit: a withdrawal counts only when the run ended
	// normally (CONST-RETRY-INFRA-ONLY), and an infrastructure exit is retried with nothing handed over. A file that
	// cannot be written hands over nothing, logged, and the exit stays what it was.
	let askDigest = null;
	if (awaitInput && outcome.code === 0) {
		try {
			askDigest = writeQuestionFile({ sessionFile: cfg.sessionFile, state: awaitInput.state, parked: outcome.reason === "awaiting-input" });
		} catch (error) {
			log("question_file_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
		}
	}
	// Issue #1238: a parked approval's private copy of its summary and request fields, beside the session file, and its
	// digest for this signed line, on the completed `awaiting-approval` exit alone. A tool offered without the fields writes
	// nothing (`writeApprovalFile` answers null), so that exit line stays byte for byte what it was. A file that cannot be
	// written hands over nothing, logged, and the approval parks as an older runner's does.
	let approvalDigest = null;
	if (requestApproval && approval && outcome.code === 0 && outcome.reason === "awaiting-approval") {
		try {
			approvalDigest = writeApprovalFile({ sessionFile: cfg.sessionFile, state: requestApproval.state, approval });
		} catch (error) {
			log("approval_file_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
		}
	}
	// Issue #1568: the finish line a completed run wrote down, handed over on the same terms.
	let doneMeansDigest = null;
	if (doneMeans && outcome.code === 0) {
		try {
			doneMeansDigest = writeDoneMeansFile({ sessionFile: cfg.sessionFile, state: doneMeans.state });
		} catch (error) {
			log("done_means_file_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
		}
	}
	// Issue #1581: what a completed test of main said of its commit, on the same terms.
	let mainVerdictDigest = null;
	if (mainVerdict && outcome.code === 0) {
		try {
			mainVerdictDigest = writeMainVerdictFile({ sessionFile: cfg.sessionFile, head: cfg.mainCheck, state: mainVerdict.state });
		} catch (error) {
			log("main_verdict_file_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
		}
	}
	return { askDigest, approvalDigest, doneMeansDigest, mainVerdictDigest };
}

async function main() {
	// Issue #800: what this job loaded, noted through the #796 route, so whichever path ends the run carries the latest.
	// First, because a job refused here on still says which pi refused it. The supervisor's writer has no note: a line it
	// writes names no `loaded`, which is what tells the worker the runner never got to say.
	const loaded = createLoadedRecorder({ pi: VERSION, note: (value) => exitWriter.note({ loaded: value }), log });
	loaded.record("start");
	// A worker that asked for a signed exit line and did not deliver a usable key: the run goes on with an unsigned
	// line, which that worker reads as no line at all (the floor, tokens unknown). Said here, by kind only.
	if (exitKey.problem !== null) log("exit_key_unread", { problem: exitKey.problem });
	// Issue #1136: a resident (src/resident.mjs), read first, so every refusal of a job input it may not carry comes before
	// that input is read. Its backstop is armed at once, before anything loads, so even a load that hangs ends a minute
	// past the segment's end: with the line a SIGTERM would have written, but code 0 and its own reason.
	const resident = readResidentMode(process.env);
	if (resident !== null) {
		residentMode = true;
		const backstop = createResidentBackstop({
			segmentEndMs: resident.segmentEndMs,
			// The SIGTERM handler's own body (exitWriter.terminate), with the backstop's code and reason in place of 143 and
			// `terminated`: the line written if none was yet, then the exit, with that line's code if one already was.
			onFire: () => {
				log("resident_segment_backstop", { segmentEndMs: resident.segmentEndMs });
				try {
					finishMeter();
				} catch {
					// the line is written whatever the teardown did
				}
				exitWriter.terminate({ ...liveExitFields(), ...meteredExitFields(), code: 0, reason: RESIDENT_SEGMENT_BACKSTOP });
			},
		});
		backstop.start();
		stopResidentBackstop = () => backstop.stop();
		log("resident_mode", { name: resident.name, backstopAt: backstop.deadline });
	}
	// Issue #686: whether the key came as frame 1 of the stdin frame channel, the one fact that admits PI_STEER on the
	// sandbox layout (PI_EXIT_AUTH itself has already left the environment).
	const cfg = parseRunnerEnv(process.env, { steerFrames: exitKey.frames === true, resident: resident !== null });
	// Issue #1191: the fleet chat, a resident whose one command is built in (src/fleet-chat.mjs). Read beside the mode, so
	// a worker that asked for it without the frame channel is refused before pi loads, and out of the environment at once.
	const fleetChatMode = readFleetChatMode(process.env, { resident: resident !== null, frames: exitKey.frames === true ? frameChannel : null, key: exitKey.key });
	// env-internal PI_FLEET_CHAT: written by the worker into a console-side resident's closed env map, removed here once read.
	delete process.env.PI_FLEET_CHAT;
	if (fleetChatMode && cfg.command !== FLEET_CHAT_COMMAND) throw configError(`${FLEET_CHAT_ENV} dispatches /${FLEET_CHAT_COMMAND}, and this resident was handed /${cfg.command}`);
	// Issue #1136: the keyless rest of a spent day (src/resident.mjs). A model call is refused and the segment goes on: the
	// meter's stop is never this segment's outcome, and its refusals are counted. Keyless means nothing to spend and
	// nothing to spend it with, so a cap above 0 or a session model beside it is a worker defect, refused before any load.
	const keylessRest = resident?.keyless === true;
	if (keylessRest && (cfg.maxCostMicros !== 0 || cfg.provider !== null)) throw configError(`${RESIDENT_KEYLESS_ENV} is set beside a cap above 0 or a session model`);
	const keylessRefusals = keylessRest ? createKeylessRefusals({ log }) : null;
	// Issue #888: the idle and stall limits the worker asked for, read and taken out of the environment here, before any
	// extension or tool exists to inherit them. A broken value is refused now, free (exit 2).
	const activityLimits = readActivityLimits(process.env);
	// Issue #888, part 3: whether the worker renews this job's expiring credentials while it runs (a GitHub App token, a
	// subscription snapshot), through the read-only drop it mounts. Read and removed here, with the limits.
	const credentialRefreshWanted = readCredentialRefreshWanted(process.env);
	// Issue #1055: the time limit the worker asked to be warned about (src/cost-warning.mjs `readTimeLimit`), read and taken
	// out of the environment here with the limits above. A broken value is refused now, free (exit 2).
	const timeLimit = readTimeLimit(process.env);
	let subscriptionEntries = [];
	try { subscriptionEntries = verifySubscriptionAuthEntries(JSON.parse(process.env.PI_SUBSCRIPTION_AUTH ?? "[]")); }
	catch (error) {
		// Issue #1397: a subscription whose token mode this image does not carry (community-auth-adapter.mjs
		// `RUNNER_ROUTE_MODES`) is said as itself. Since the job path for Google AI Ultra none of the table's routes is one.
		if (error?.message === "auth-capability-unsupported") throw configError("the subscription's provider needs a job image that carries its sign-in (auth-capability-unsupported); nothing was spent");
		throw configError("the subscription snapshot or adapter is unavailable; reconnect or re-stage on its owner host");
	}
	if (subscriptionEntries.length > 0 && !cfg.allowedModels?.length) throw configError("subscription authentication requires a finite model policy");

	// FIRST, before the prompt is read and before any auth or model lookup: a staged package root
	// that did not mount is a pre-spend config failure (exit 2, not retried) and this is the only
	// place it is still free. pi SKIPS a local package source that does not resolve -- no error, no
	// diagnostic -- so an unmounted package would otherwise run the job to a clean exit 0 without the
	// tools the flow was written for, and report success for work it could not have done.
	// INT-CONTAINER-JOB-INPUTS.
	assertPackagePathsExist(cfg.packages);
	// Same reason, same moment, same exit code: the host ALWAYS stages the session file when a trigger
	// armed run.resume -- as a 0-byte file even on a cold start -- so an absent one means the /session
	// bind mount did not land, not that there is nothing to resume. INT-SESSION-STORE-CONTRACT.
	assertSessionMountReady(cfg.sessionFile);
	assertAwaitInputHasSession(cfg);
	if (cfg.approvalGates.length && !cfg.sessionFile) throw configError("approval gates require a session", "approval-without-session");
	// Same moment, same exit code (issue #646): a steer-armed job with no readable /inbox, or no exit key to sign its
	// acks with, would run while every message sent to it waited unread. The worker arms steer only with both.
	// On the stdin frame channel (issue #686) the channel is checked instead of /inbox.
	assertSteerReady({ steer: cfg.steer, exitKey: exitKey.key, ...(exitKey.frames === true ? { frames: frameChannel } : {}) });
	// Same moment, same exit code (issue #1567): a job that may wait paused signs what the worker settles by and reads its
	// answer from a mount of its own. Without either it would wait for an answer that can never come.
	assertPauseReady({ pause: cfg.questionPause, exitKey: exitKey.key });
	// Same moment, same exit code, and for EVERY job, command jobs included (issue #341): a job user that cannot
	// traverse /job loses its trigger skills without a word and would otherwise spend anyway.
	// /workspace joins the list for READ only (issue #355). On an SELinux-enforcing host, an operator's local folder
	// that is not labelled container_file_t is unreadable in the container whatever its mode bits say (measured on
	// Fedora 44), and before this the job ran and spent with an agent that could not read its own repository.
	// UNWRITABLE stays advisory (mountAdvisories below): "a read-only review of a folder the job user cannot write
	// is a legitimate job", so only a workspace the job cannot even read is refused here.
	assertJobInputsReadable([JOB_DIR, GLOBAL_PI_DIR, WORKSPACE]);
	// Preserve the shared mount diagnostic before reading the optional policy file, but snapshot before any
	// extension loads. Only the worker's read-only job input selects this floor; neither a prompt nor a replayed
	// transcript can turn a default job into a permitted one.
	const mayMerge = readMergePolicy();
	// Issue #834: a merge review, armed by the worker's own input; null for every other job, which gets no verdict tool.
	const mergeReview = readMergeReview();
	if (mergeReview && mayMerge) throw configError("a merge review cannot carry merge permission");
	if (mayMerge && cfg.command !== null) throw configError("a command job cannot carry merge permission");
	// Diagnose the shared mount boundary before inspecting optional watch or role files.
	const watchReadOnly = readWatchMode();
	const answerDraftInput = readAnswerDraft();
	if (answerDraftInput && (watchReadOnly || cfg.maxCostMicros === null)) throw configError("answer drafts require their own restricted mode and cost cap", "answer-draft-refused");
	if (answerDraftInput) assertWatchCompatible(cfg);
	const watchDecisionInput = readWatchDecision();
	const questionGroupingInput = readQuestionGrouping();
	if (questionGroupingInput && (watchReadOnly || watchDecisionInput || cfg.maxCostMicros === null)) throw configError("question grouping requires its own mode and a cost cap", "question-group-refused");
	if (questionGroupingInput) assertWatchCompatible(cfg);
	// Issue #1108: a model pool check is its own mode, like a grouping job: one call, under a cap, and nothing else.
	const modelPoolCheckInput = readModelPoolCheck();
	if (modelPoolCheckInput && (watchReadOnly || watchDecisionInput || questionGroupingInput || answerDraftInput || cfg.maxCostMicros === null)) throw configError("a model pool check requires its own mode and a cost cap", MODEL_POOL_CHECK_REFUSED);
	if (modelPoolCheckInput) assertWatchCompatible(cfg);
	// Issue #1240: a council's votes are their own mode too: chat calls under one cap, with no loader, session or tool.
	const councilInput = readCouncil();
	if (councilInput && (watchReadOnly || watchDecisionInput || questionGroupingInput || answerDraftInput || modelPoolCheckInput || cfg.maxCostMicros === null)) throw configError("a council requires its own mode and a cost cap", COUNCIL_REFUSED);
	if (councilInput) assertWatchCompatible(cfg);
	// Issue #1358: a draft of a task is a mode of its own as a council is: a few calls under one cap, with no loader, session or tool.
	const taskDraftInput = readTaskDraft();
	if (taskDraftInput && (watchReadOnly || watchDecisionInput || questionGroupingInput || answerDraftInput || modelPoolCheckInput || councilInput || mergeReview || mayMerge || cfg.maxCostMicros === null)) throw configError("a draft of a task requires its own mode and a cost cap", TASK_DRAFT_INVALID);
	if (taskDraftInput) assertWatchCompatible(cfg);
	// Issue #1314: and so is a drafted fix.
	const fixDraftInput = readFixDraft();
	if (fixDraftInput && (watchReadOnly || watchDecisionInput || questionGroupingInput || answerDraftInput || modelPoolCheckInput || councilInput || taskDraftInput || mergeReview || mayMerge || cfg.maxCostMicros === null)) throw configError("a drafted fix requires its own mode and a cost cap", FIX_DRAFT_INVALID);
	if (fixDraftInput) assertWatchCompatible(cfg);
	// Issue #1668: and so is a proposal of a project's parts.
	const partsDraftInput = readPartsDraft();
	if (partsDraftInput && (watchReadOnly || watchDecisionInput || questionGroupingInput || answerDraftInput || modelPoolCheckInput || councilInput || taskDraftInput || fixDraftInput || mergeReview || mayMerge || cfg.maxCostMicros === null)) throw configError("a proposal of parts requires its own mode and a cost cap", TASK_DRAFT_INVALID);
	if (partsDraftInput) assertWatchCompatible(cfg);
	// Issue #1674: and so is pi's look at the goals.
	const goalsDraftInput = readGoalsDraft();
	if (goalsDraftInput && (watchReadOnly || watchDecisionInput || questionGroupingInput || answerDraftInput || modelPoolCheckInput || councilInput || taskDraftInput || fixDraftInput || partsDraftInput || mergeReview || mayMerge || cfg.maxCostMicros === null)) throw configError("a look at the goals requires its own mode and a cost cap", TASK_DRAFT_INVALID);
	if (goalsDraftInput) assertWatchCompatible(cfg);
	// Issue #1707: and so are the tasks pi drafts for a goal.
	const planDraftInput = readPlanDraft();
	if (planDraftInput && (watchReadOnly || watchDecisionInput || questionGroupingInput || answerDraftInput || modelPoolCheckInput || councilInput || taskDraftInput || fixDraftInput || partsDraftInput || goalsDraftInput || mergeReview || mayMerge || cfg.maxCostMicros === null)) throw configError("a draft of a goal's tasks requires its own mode and a cost cap", TASK_DRAFT_INVALID);
	if (planDraftInput) assertWatchCompatible(cfg);
	// Issue #1743: and so are the steps pi writes anew for a request.
	const stepsDraftInput = readStepsDraft();
	if (stepsDraftInput && (watchReadOnly || watchDecisionInput || questionGroupingInput || answerDraftInput || modelPoolCheckInput || councilInput || taskDraftInput || fixDraftInput || partsDraftInput || goalsDraftInput || planDraftInput || mergeReview || mayMerge || cfg.maxCostMicros === null)) throw configError("writing a request's steps requires its own mode and a cost cap", TASK_DRAFT_INVALID);
	if (stepsDraftInput) assertWatchCompatible(cfg);
	if (watchDecisionInput && (!watchReadOnly || cfg.maxCostMicros === null)) throw configError("watch decisions require a read-only marker and a cost cap", "watch-config-invalid");
	const watchToolsConfig = watchReadOnly && !watchDecisionInput ? readWatchTools() : null;
	// Issue #789: a workflow dispatcher's step. The host's reviewed waits beside the read-only investigation marker arm
	// dispatcher_wait; the file anywhere else, or malformed, refuses before any spend.
	let workflowInput = null;
	try { workflowInput = readWorkflowFile(JOB_DIR); } catch { throw configError("invalid workflow file", "watch-config-invalid"); }
	if (workflowInput && (!watchReadOnly || watchDecisionInput || cfg.maxCostMicros === null)) throw configError("a workflow step requires the read-only marker and a cost cap", "watch-config-invalid");
	const roleInputs = readRoleInputs();
	if (watchReadOnly || questionGroupingInput || answerDraftInput || modelPoolCheckInput || councilInput || taskDraftInput || fixDraftInput || partsDraftInput || goalsDraftInput || planDraftInput || stepsDraftInput) assertWatchCompatible(cfg, { roles: roleInputs });
	// Issue #704 part 3: a project secret bundle's plain variables on a gateway venue, from the job's own directory into
	// this process's environment (pi's), before any runtime or request exists. Same moment, same exit code: a flag
	// without a usable file refuses before spend rather than running the job without a variable it was given.
	verifySecretFiles();
	const bundleVars = applyBundleEnv();
	if (bundleVars > 0) log("bundle_env_applied", { count: bundleVars });
	// Issue #1843: the user of an agent that is not pi, asked for here, before anything of the repository is loaded: from here on a job's own code could ask first.
	if (cfg.agent !== null && (watchReadOnly || watchDecisionInput || answerDraftInput || questionGroupingInput || modelPoolCheckInput || councilInput || taskDraftInput || fixDraftInput || partsDraftInput || goalsDraftInput || planDraftInput || stepsDraftInput || roleInputs || existsSync(`${JOB_DIR}/mcp.json`))) throw configError("this kind of job is pi's own, and another agent was named for it");
	const apart = cfg.agent === null ? null : await openJobAgent({ agent: cfg.agent, runKey: exitKey.key ?? "", ask: (asked) => exitWriter.writeAgent(asked) }).catch((error) => { throw Object.assign(new Error("the agent's own user did not come"), { piDispatchExit: EXIT_INFRA, piDispatchReason: "agent-not-started", cause: error }); });
	if (apart !== null) closeAgent = () => apart.close();
	// Offline is a property of the RUNNER, not of whoever started it. Set before the loader is built,
	// because the loader is what resolves package sources: with offline off, an unresolved source is a
	// live `npm install` at agent runtime, from inside the job, against a network the job's own input
	// can influence. Idempotent and only ever tightening. INT-SDK-SESSION-OPTIONS.
	enforceOfflineMode(process.env);
	// And before anything can reach the network: loading pi (the static import above) replaced the env-proxy dispatcher
	// NODE_USE_ENV_PROXY installed, so with egress armed the provider call went direct and died on the job's
	// `--internal` network (issue #427). Free, and a no-op unless NODE_USE_ENV_PROXY=1 reached the container.
	restoreEnvProxyDispatcher();
	// Issue #1311: and the model calls of a job that holds a relay token, before a client of a provider is built.
	installModelRelay();
	// Same moment as the mount asserts above, same exit code, and the same silent-skip hazard behind it
	// (issue #291): pi matches excludeTools entries by exact name or `*` pattern, so an unknown name is a no-op
	// with no diagnostic -- the job would run WITH the tool the trigger says to remove. Free, pre-spend,
	// and before the prompt is even read; the entry is reported verbatim so a padded name reads as itself.
	// Same moment, same exit code: the MCP servers the worker passed, read back and checked before anything loads
	// (src/mcp.mjs `readJobMcp`). Null for a job whose trigger names none, which then builds exactly what it always has.
	// Read first, since the job's MCP adds the names an exclusion may carry (codemode, a server's tools).
	const mcpDocument = readJobMcp();
	const mcpTokens = takeMcpTokens(mcpDocument);
	if (watchReadOnly || questionGroupingInput || answerDraftInput || modelPoolCheckInput || councilInput || taskDraftInput || fixDraftInput || partsDraftInput || goalsDraftInput || planDraftInput || stepsDraftInput) assertWatchCompatible(cfg, { roles: roleInputs, mcp: mcpDocument });
	if (cfg.excludeTools.length > 0) assertExcludeToolsKnown(cfg.excludeTools, [...excludableToolNames(), ...mcpExcludableNames(mcpDocument)]);

	// A command job's prompt is rebuilt from PI_COMMAND rather than read from disk: one in-container
	// authority, so a worker bug that wrote a prompt.md disagreeing with the env var cannot make the
	// classification below (command-completed on a promptless return) misread a flow job. pi's
	// dispatch grammar demands it anyway -- a command dispatches only when the ENTIRE prompt starts
	// with "/", and everything after the first space becomes the handler's args, so there is no such
	// thing as a command line "at the top of" a larger prompt. prompt.md still carries the same bytes
	// as the human record of what ran (INT-CONTAINER-JOB-INPUTS).
	const taskPrompt = cfg.command ? `/${cfg.command}` : readPrompt(PROMPT_PATH);

	// Advisory only (issue #341): the reason a later write fails, logged before pi or any tool tries one. Not for a
	// resident, whose root is read-only by design and which has no workspace or outbox to write.
	if (!resident) for (const [event, fields] of mountAdvisories()) log(event, fields);

	const agentDir = getAgentDir();
	// Issue #1136: pi reads a resident's extensions, models and credentials from this folder, so it must be the image's
	// and never under one of the resident's own mounts (HOME is the worker's to set, and a wrong one would make /state
	// configuration). Before the runtime below reads auth.json and models.json from it.
	if (resident) assertOutsideResidentMounts([agentDir]);

	// ModelRuntime, the 0.99.1 model and credential layer (issue #509, OQ-005's migration, which shipped between
	// 0.80.7 and this pin: AuthStorage is no longer exported and ModelRegistry is a facade over a runtime).
	// Built AFTER enforceOfflineMode, deliberately: create() reads PI_OFFLINE at construction to decide whether the
	// runtime may ever reach the network (model-runtime.js:92). The options, and why each is set, live in
	// src/model-runtime.mjs. Prefer the operator's global overlay models.json (REQ-GLOBAL-PI-OVERLAY) when the :ro
	// overlay is mounted -- this is how a CUSTOM provider/model becomes resolvable.
	const GLOBAL_MODELS = `${GLOBAL_PI_DIR}/models.json`;
	const modelsPath = existsSync(GLOBAL_MODELS) ? GLOBAL_MODELS : `${agentDir}/models.json`;
	// Issue #1136: a resident's custom models reach it the way a job's do, at this same path: the worker's own copy of the
	// overlay's models.json, rebuilt for each container and mounted read-only (no overlay, which is host-wide); with none,
	// what the image baked. Never a file that resolves under one of its own mounts. Whichever it is, an apiKey in it picks
	// no session model (hideSessionModelChoice below) and reaches no model the entry does not list (the model guard).
	if (resident) assertOutsideResidentMounts([modelsPath]);
	// The credentials are auth.json as it is NOW, held in memory (issue #587's review, src/model-runtime.mjs has the why).
	const modelRuntime = await createJobModelRuntime({ ModelRuntime, AuthStorage: await loadPiAuthStorage(), agentDir, modelsPath, subscriptionAuth: subscriptionEntries });
	const subscriptionCredentials = subscriptionEntries.length ? installSubscriptionCredentials({ ModelRuntime, entries: subscriptionEntries }) : null;
	const subscriptionRegistration = subscriptionEntries.length ? installSubscriptionRegistrationGuard({ ModelRuntime, entries: subscriptionEntries }) : null;
	// Issue #888, part 3: the renewed credentials, applied from the worker's drop as they come (credential-refresh.mjs). A
	// drop already there is applied now, before any request; every later one within 15 s of the worker writing it.
	// A renewed snapshot also goes into PI_SUBSCRIPTION_AUTH, which a role child reads when it starts: the entries the
	// guard just moved forward, so a child started after the old deadline is judged against the new one.
	const credentialRefresher = credentialRefreshWanted
		? createCredentialRefresher({
				subscriptions: subscriptionCredentials,
				mcpTokens,
				log,
				// Issue #1136: a writer resident's token is withdrawn by a drop whose forge is null (INT-CREDENTIAL-DROP).
				withdraw: resident !== null,
				onSubscriptions: () => {
					process.env.PI_SUBSCRIPTION_AUTH = JSON.stringify(subscriptionEntries);
				},
			})
		: null;
	credentialRefresher?.start();

	// Pin the model explicitly. With `model` omitted, pi picks from settings and provider defaults
	// -- nondeterministic across images, and it silently changes cost per job. hasConfiguredAuth takes the
	// PROVIDER id at 0.99.1 (it took the model at 0.80.7) and answers from the availability snapshot create()
	// awaited, so both refusals stay pre-spend config errors (exit 2) exactly as before.
	// Issue #1136: a resident that lists no models (provider null, src/config.mjs) pins none and needs no auth, so a
	// resident that holds no credential dispatches its command. With no provider auth in the container pi gives the
	// session its placeholder model and refuses any turn the command asks for before anything is sent (src/resident.mjs
	// says what was measured); a call made any other way still meets the cost guard below, under the resident's cap.
	// Issue #1843: another agent knows its models itself, and pi calls none of them.
	const model = cfg.provider === null || cfg.agent !== null ? undefined : modelRuntime.getModel(cfg.provider, cfg.model);
	if (cfg.provider !== null && cfg.agent === null) {
		if (!model) throw configError(`unknown model: ${cfg.provider}/${cfg.model}`);
		if (!modelRuntime.hasConfiguredAuth(model.provider)) throw configError(`no configured auth for ${cfg.provider}`);
		assertThinkingLevel(model, cfg.thinkingLevel);
	}

	// Retry pinned, cache warming off: every key and why, in src/config.mjs jobSettings.
	const settingsManager = SettingsManager.inMemory(jobSettings(cfg.retry));

	// HOISTED so the root session id exists BEFORE the meter does. createAgentSession would otherwise
	// build its own SessionManager and the id would only be readable afterwards -- too late, because
	// createUsageMeter must know which session is the root to split rootTotal from otherTotal, and an
	// undefined root would file every call as unattributed and hide the fanout the meter exists to see.
	// Persisted when the trigger armed run.resume and the host resolved a key, in-memory otherwise --
	// and openSessionManager is TOTAL, so the hoist below holds on every path including a degraded one.
	const { sessionManager, resumed: sessionResumed, reason: sessionReason } = cfg.fork
		? openForkSessionManager({ sessionFile: cfg.sessionFile, cwd: WORKSPACE, fork: cfg.fork })
		: openSessionManager({ sessionFile: cfg.sessionFile, cwd: WORKSPACE, log });
	if ((watchReadOnly || questionGroupingInput || answerDraftInput || modelPoolCheckInput || councilInput || taskDraftInput || fixDraftInput || partsDraftInput || goalsDraftInput || planDraftInput || stepsDraftInput) && sessionResumed) throw configError("restricted jobs require a fresh session", "watch-config-invalid");
	applyApprovalDecision(sessionManager, approvalDecisionFromEvent(cfg.approvalDecision, { jobDir: JOB_DIR }));
	const rootSessionId = sessionManager.getSessionId();
	// Issue #645: a recovery attempt resumes the checkpoint the worker staged, or it does not run. An empty or quarantined
	// one (openSessionManager degrades an unparseable file to a fresh session) would send the recovery prompt to a model
	// with no transcript, telling it the work so far is restored when none is, and the task prompt would never be sent.
	// Refused here, before anything spends. REJECTED: falling back to the task prompt, which would start the task over
	// on a workspace the interrupted attempt had already changed, with no record of what it changed.
	if (cfg.recovering && !sessionResumed) throw configError(`PI_RECOVERING is set but the staged checkpoint holds no transcript to resume (${sessionReason})`);
	if (cfg.waking && !sessionResumed) throw configError(`PI_WAKE is set but the staged transcript holds nothing to go on from (${sessionReason})`, "wake-unresumable");

	// Declared before the meter so onStop can close over it; assigned the moment the session exists.
	let session;
	// Read off the session before it is disposed, reported on the exit line, and persisted host-side
	// beside the transcript so the NEXT job on this key can bound what it resumes into.
	let contextUsage;

	/** One log shape for both meters -- an operator must not have to learn which one fired. */
	const onTokenAbort = (tokens) => log("token_budget_exceeded", { tokens, maxTokens: cfg.maxTokens });

	// REQ-TOKEN-ACCOUNTING-AND-CAPS / CONST-BUDGET-BEFORE-TOKENS, issue #58.
	//
	// The per-session event bus cannot see a subagent session an extension spawns: the bus is per
	// AgentSession instance and no event carries a sessionId, so a 16-wide fanout registers on our bus
	// as roughly ONE turn. Metering at ModelRuntime.prototype -- the one choke point every in-process
	// session's model calls go through at 0.99.1 -- counts calls instead of turns and gets per-session
	// attribution for free from options.sessionId. Installed AFTER the runtime exists (the install checks
	// that THIS instance dispatches through the wrappers) and BEFORE the resource loader is built (issue #543):
	// an extension factory runs inside the loader's reload(), and a model call it makes there, through a
	// ModelRuntime of its own or pi-ai's legacy global stream functions, is already metered and judged. The
	// session's first call is metered for the same reason.
	// The child ledger (issue #500), opened BEFORE the meter installs and before any extension loads, because a child
	// can be spawned from the first extension factory on. Every descendant inherits the directory, this runner's pid and
	// a NODE_OPTIONS --import of the child preload, which meters a pi child in the child and reports through a file in
	// the directory (openChildLedger). The meter's children hook (child-watch.mjs) folds the files on every tick and at
	// teardown, and removes the directory after its final fold. With no directory the children are not pointed anywhere
	// and a pi child runs unmetered, which the hook's detector counts; said here, by code only (a path never ships in a log).
	const childLedger = openChildLedger({ env: process.env, pid: process.pid, preloadUrl: new URL("./src/child-preload.mjs", import.meta.url).href });
	if (childLedger.error !== undefined) log("child_ledger_unavailable", { reason: childLedger.error });
	// Declared before the meter so its onStop can write STOP at once (the hook rewrites it on every tick anyway).
	let childWatch = null;
	// The cost warning (issue #985, src/cost-warning.mjs), declared before the meter's exit fields read whether it was
	// sent (`costWarned`), and built with the extensions below.
	let costWarnings = null;
	// The turn budget, declared before the warnings read its count (issue #1055) and attached once the session exists
	// (attachTurnBudget below). Until then the turn limit's reader answers null, which has not reached it.
	let budget = null;
	// Issue #1055: whether the turn and time warnings were queued, on the exit line's tokens after `costWarned`, the
	// worker's TOKEN_KEYS order: each only when its limit was watched (the turn limit on every job that loads the
	// warnings and has one, the time limit when the worker handed one), so a classifier, watch or answer-draft run's line has neither.
	const limitWarnedFields = () => ({
		...(costWarnings?.watched(TURN_LIMIT) ? { turnsWarned: costWarnings.warned(TURN_LIMIT) ? 1 : 0 } : {}),
		...(costWarnings?.watched(TIME_LIMIT) ? { timeWarned: costWarnings.warned(TIME_LIMIT) ? 1 : 0 } : {}),
	});
	const stopHandler = meterStopHandler({ onTokenAbort, abort: () => void session?.abort() });

	const failureObserver = installProviderFailureObserver({ ModelRuntime, rootSessionId, ...(subscriptionCredentials && credentialRefresher ? { fetch: subscriptionRefreshFetch({ credentials: subscriptionCredentials, refresh: () => credentialRefresher.apply() }) } : {}) });
	const subscriptionAdmission = subscriptionRegistration ? (provider) => subscriptionRegistration.admitted(provider) : null;
	// Issue #1008: the providers whose calls are notional (a subscription with no paid extra usage, as the worker marked
	// the verified entries), ONE set handed to the meter, which adds their list price to `costNotional`, and to the cost
	// guard, which admits their calls without a charge. Empty unless the entry, the admission and the model list are all
	// there (notionalProviders says why), so a doubt counts the call against the cap.
	const notional = notionalProviders({ subscriptions: subscriptionEntries, subscriptionAdmission, allowedModels: cfg.allowedModels });
	// Issue #1864: the worker reads from the lines of a start whether a model was asked yet. `activity_watch`, below, is written before the
	// first prompt, but an extension may ask one while it loads: the first such call is said here, and so is the first program one starts,
	// which may be a pi or start one. Written at once and whole, past a `process.stdout.write` that an extension put its own over.
	let loading = true;
	let unwatchStarts = null;
	const noteAsked = () => {
		if (!loading) return;
		loading = false;
		unwatchStarts?.();
		writeAllSync(1, `\n${JSON.stringify({ event: "model_asked", jobId: process.env.PI_JOB_ID })}\n`);
	};
	const meter = createUsageMeter({
		onChange: noteAsked,
		maxTokens: cfg.maxTokens,
		maxCostMicros: cfg.maxCostMicros,
		allowedModels: cfg.allowedModels,
		rootSessionId,
		// Only with subscription entries, so every other exit line stays byte-identical.
		notionalProviders: subscriptionEntries.length > 0 ? notional : null,
		// Issue #1136: each call the brake answers on a keyless resident is one refusal of its count.
		onBrake: keylessRefusals ? () => keylessRefusals.refused() : null,
		// The meter's ONE stop (issues #501, #502): the token cap, the cost cap and the model list. Fires once,
		// for the first stop only, whichever policy it was; only a token stop logs token_budget_exceeded
		// (meterStopHandler). Same synchronous-abort discipline as attachTokenBudget's
		// onAbort: abort() flips the AbortController before its first await, so the signal is set the instant we
		// call it. Awaiting here would let the next turn start under a cap we already know is blown.
		onStop: (reason, detail) => {
			stopHandler(reason, detail);
			childWatch?.stopped(reason);
			meterStopCause = typeof detail?.cause === "string" ? detail.cause : null;
			// A keyless resident's refused call is answered and counted, and its segment goes on (src/resident.mjs).
			if (!keylessRest) endResidentSegment();
		},
	});
	// The allowed-model list (issue #502) and the per-job cost cap (issue #501): judged BEFORE every provider call by
	// the one guard both meter halves consult, the list first. Each part is built only when its policy is set, and
	// with neither there is no guard, so such a job runs exactly as before.
	// The parent's children hook (issue #500 part E, child-watch.mjs): folds the child ledgers into this meter, writes
	// SPENT and STOP, judges the stops on the job's whole spend, and detects pi processes that report through no ledger.
	// Built before the guard, whose `external` is every child's spend and in-flight bound as of the last fold, whose
	// `externalInflight` the in-flight part of it, which a parent call waits for rather than being refused by, and whose
	// `claim` and `outsideWaiting` the turn every admission takes while anyone in the job waits, as a child's does
	// (issue #985). From here on the exit line carries childTotal, childProcesses and unmeteredChildren, zeros with no
	// children.
	// Issue #1098: with the job's notional set, since a pi child holds a subscription admission of its own: its notional calls
	// leave the cap and join `costNotional` and the allowance, as this runner's own do.
	childWatch = createChildWatch({ dir: childLedger.dir ?? null, meter, guard: () => policyGuard, log, onChild: noteAsked, notional: subscriptionEntries.length > 0 ? notional : null });
	// Issue #1008: the subscription allowance is the guard's third part, only when the trigger set one. It judges the
	// same notional set against the meter's own settled notional total, the number the exit line's costNotional carries.
	// Issue #1136: a resident's guard carries the two bounds its segment settles by (`unansweredBoundMicros`,
	// `inflightBoundMicros`), its own and, through guardFields, its children's; `unresolved` is the meter's own count of
	// calls in flight, which every one of them must hold a ticket for. A job's line stays as it was.
	const policyGuard = createPolicyGuard({ maxCostMicros: cfg.maxCostMicros, allowedModels: cfg.allowedModels, log, external: () => childWatch.external(), externalInflight: () => childWatch.externalInflight(), claim: (waited) => childWatch.claim(waited), outsideWaiting: () => childWatch.outsideWaiting(), subscriptionAdmission, subscriptions: subscriptionEntries, refreshCredentials: () => credentialRefresher?.apply(), notional, allowanceMicros: cfg.subscriptionAllowanceMicros, settledNotional: () => meter.notionalMicros(), bounds: resident !== null ? { unresolved: () => meter.state.unresolved } : null, council: councilInput !== null, taskDraft: taskDraftInput !== null || fixDraftInput !== null || partsDraftInput !== null || goalsDraftInput !== null || planDraftInput !== null || stepsDraftInput !== null });
	// The job's first refusal (issue #985): a child's, when its refusal is what stopped the job (childWatch.refusal), else
	// this guard's own, each a rule with its own numbers.
	const jobRefusal = () => childWatch.refusal() ?? (policyGuard?.refusedWhy() ? { why: policyGuard.refusedWhy(), numbers: policyGuard.refusal() } : null);
	costRefusalWhy = () => jobRefusal()?.why ?? null;
	costRefusalNumbers = () => jobRefusal()?.numbers ?? null;
	const usageMeter = await installProcessUsageMeter({ ModelRuntime, runtime: modelRuntime, meter, log, guard: policyGuard, children: childWatch, saysFirstCall: true });
	unwatchStarts = watchProgramStarts(noteAsked);
	// The price table the meter pinned from this runtime, before any extension loads, handed to pi children (issue #587's
	// review): a child prices every capped call from it. A table that cannot be written leaves a child with none, which
	// refuses its capped calls.
	if (childLedger.dir && usageMeter.prices instanceof Map) {
		try {
			publishPriceTable({ dir: childLedger.dir, table: usageMeter.prices, env: process.env });
		} catch (error) {
			log("price_table_unavailable", { reason: error?.code ?? "write-failed" });
		}
	}
	if (usageMeter.ok) {
		meteredExitFields = () => {
			const usage = meter.usageSnapshot();
			// The guard's counters with the children's added (childWatch.guardFields): a child's partial count floors the job.
			// Under a cap, after them (and after `modelRefused`), issue #985's: what the cap charged, the part of it above
			// pi's own price and the calls that waited, the children's added (chargeFields, read after snapshot() settled a
			// pending slot), and whether the warning at 70% was queued. Then, under a cap or not, whether the turn and time
			// warnings were queued (issue #1055, limitWarnedFields).
			const charged = policyGuard?.cost ? { ...childWatch.chargeFields(policyGuard.charges()), costWarned: costWarnings?.warned(COST_CAP) === true ? 1 : 0 } : {};
			// Issue #1136: last, a keyless resident's count of refused calls (`keylessRefused`, the worker's TOKEN_KEYS order).
			const fields = { tokens: { ...meter.snapshot(), ...(policyGuard ? childWatch.guardFields(policyGuard.snapshot()) : {}), ...charged, ...limitWarnedFields(), ...(keylessRefusals ? { keylessRefused: keylessRefusals.count() } : {}) }, ...(usage ? { usage } : {}) };
			return { ...fields, ...roleExitFields() };
		};
		finishMeter = () => usageMeter.uninstall();
		// Issue #1603: what the job has spent so far, for its page. A resident's page has its own, off each call's own line.
		if (resident === null) startSpentReporter({ read: () => ({ ...meter.snapshot(), ...(policyGuard?.cost ? childWatch.guardFields(spentFloors(policyGuard.cost.state)) : {}) }), write: (tokens) => exitWriter.writeSpent(tokens) });
		meterStopAtExit = () => (meter.state.stopReason === null || keylessRest ? null : decideExit({ budgetAborted: false, meterStop: meter.state.stopReason }));
	}
	// A cost cap or a model list must be enforced BEFORE each call, so a runner that cannot do that refuses
	// here, after the install it depends on and before any extension loads, while nothing has been spent
	// (INT-RUNNER-EXIT-CODE-PROTOCOL): exit 2, `model-policy-unenforceable` or `cost-cap-unenforceable`. The
	// fallback bus meter below is the `ok: false` case, and it can only see a call after it was paid for. The cost
	// guard enforces the cap and the model guard the list; a job carrying neither policy passes untouched. The
	// subscription allowance (issue #1008) is refused the cap's way when it cannot be applied before a call.
	assertPoliciesEnforceable({
		maxCostMicros: cfg.maxCostMicros,
		allowedModels: cfg.allowedModels,
		allowanceMicros: cfg.subscriptionAllowanceMicros,
		...policyEnforcement(usageMeter),
	});


	// Issue #1840: the jobs below ask a model with no pi session, and it is a session's start that opens a login. Theirs are opened here.
	if (watchDecisionInput || questionGroupingInput || modelPoolCheckInput || councilInput || taskDraftInput || fixDraftInput || partsDraftInput || goalsDraftInput || planDraftInput || stepsDraftInput) await openLoginsAlone({ entries: subscriptionEntries, runtime: modelRuntime, registration: subscriptionRegistration, log });

	if (watchDecisionInput || questionGroupingInput) {
		// A deterministic classifier owns this container. No extension loader or agent session exists.
		loaded.record("none");
		let result;
		try { result = questionGroupingInput ? await executeQuestionGrouping({ input: questionGroupingInput, runtime: modelRuntime }) : await executeWatchDecision({ input: watchDecisionInput, runtime: modelRuntime }); }
		finally { usageMeter.uninstall(); failureObserver.uninstall(); subscriptionCredentials?.uninstall(); subscriptionRegistration?.uninstall(); }
		const stop = meterStopAtExit();
		const outcome = stop ?? (result.ok ? { code: 0, reason: "stop" } : { code: 2, reason: result.reason });
		exitWriter.writeExit({ ...capExitMessage(outcome), ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), ...meteredExitFields(), turns: 0, retryTurns: 0, toolsStarted: 0, replaySafe: false });
		return outcome.code;
	}
	if (modelPoolCheckInput) {
		// Issue #1108: one chat call owns this container, as a classifier owns a grouping job's. No extension loader or agent
		// session exists. The call's own message decides, as a job's last message does (`classifyStopReason`): an answer,
		// whatever its words or length, exits 0; a provider failure exits as the runner reads one, with `providerFailure`.
		loaded.record("none");
		const isRetryable = await loadRetryPredicate({ module: usageMeter.ok ? usageMeter.module : null, candidates: resolvePiAiCompat() });
		let result;
		try { result = await executeModelPoolCheck({ input: modelPoolCheckInput, runtime: modelRuntime }); }
		catch { result = { refused: true }; }
		finally { usageMeter.uninstall(); failureObserver.uninstall(); subscriptionCredentials?.uninstall(); subscriptionRegistration?.uninstall(); }
		const terminal = result.terminal ?? null;
		const stop = meterStopAtExit();
		const outcome = stop ?? (result.refused || !terminal ? { code: EXIT_POLICY, reason: MODEL_POOL_CHECK_REFUSED }
			: terminal.stopReason === "stop" || terminal.stopReason === "length" ? { code: 0, reason: "stop" }
			: classifyStopReason(terminal, isRetryable, failureObserver.measured(terminal)));
		exitWriter.writeExit({ ...capExitMessage(outcome), ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), ...meteredExitFields(), turns: 0, retryTurns: 0, toolsStarted: 0, replaySafe: false, ...failureObserver.exitFields(outcome, terminal) });
		return outcome.code;
	}

	if (councilInput) {
		// Issue #1240: the members' votes own this container as a pool check's one call does. The result's digest is noted after
		// the class and after each vote, so whichever line ends the job carries the last one written: a council a person stopped,
		// or one the cap ended, keeps the votes it had. A vote that never came ends as the runner reads its provider's answer.
		loaded.record("none");
		const isRetryable = await loadRetryPredicate({ module: usageMeter.ok ? usageMeter.module : null, candidates: resolvePiAiCompat() });
		let result;
		try { result = await executeCouncil({ input: councilInput, runtime: modelRuntime, capMicros: cfg.maxCostMicros, notional, stopped: () => meter.state.stopReason, note: (digest) => exitWriter.note({ councilDigest: digest }), log }); }
		finally { usageMeter.uninstall(); failureObserver.uninstall(); subscriptionCredentials?.uninstall(); subscriptionRegistration?.uninstall(); }
		const terminal = result.stop === "unanswered" && ["error", "aborted"].includes(result.terminal?.stopReason) ? result.terminal : null;
		const outcome = meterStopAtExit() ?? (result.refused ? { code: EXIT_POLICY, reason: result.refused } : terminal ? classifyStopReason(terminal, isRetryable, failureObserver.measured(terminal)) : { code: 0, reason: "stop" });
		// A code and a reason, never the provider's own words: an answer to a bad request may quote the request, and what the members
		// read holds the agent's question, the issue and the person's notes.
		exitWriter.writeExit({ ...capExitMessage(outcome), message: undefined, ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), ...meteredExitFields(), turns: 0, retryTurns: 0, toolsStarted: 0, replaySafe: false, ...failureObserver.exitFields(outcome, terminal) });
		return outcome.code;
	}

	if (taskDraftInput || fixDraftInput || partsDraftInput || goalsDraftInput || planDraftInput || stepsDraftInput) {
		// Issue #1668: a proposal of a project's parts by the same steps, (issue #1674) a look at the goals (issue #1707) the tasks of a goal and (issue #1743) a request's steps.
		// Issue #1314: a drafted fix by the same steps.
		// Issue #1358: a draft's own calls own this container as a council's do. Only a draft that came out whole has a digest on the line.
		loaded.record("none");
		const isRetryable = await loadRetryPredicate({ module: usageMeter.ok ? usageMeter.module : null, candidates: resolvePiAiCompat() });
		let result;
		try {
			const spent = () => { const s = policyGuard.spend(); return s.spentMicros + s.inflightMicros; };
			result = await (fixDraftInput ? executeFixDraft : partsDraftInput ? executePartsDraft : goalsDraftInput ? executeGoalsDraft : planDraftInput ? executePlanDraft : stepsDraftInput ? executeStepsDraft : executeTaskDraft)({ input: fixDraftInput ?? partsDraftInput ?? goalsDraftInput ?? planDraftInput ?? stepsDraftInput ?? taskDraftInput, runtime: modelRuntime, provider: cfg.provider, model: cfg.model, capMicros: cfg.maxCostMicros, billed: !notional.has(cfg.provider), spent, stopped: () => meter.state.stopReason, exceeded: () => policyGuard.snapshot().boundExceeded > 0, note: (digest) => exitWriter.note({ answerDraftDigest: digest }), log });
		} finally { usageMeter.uninstall(); failureObserver.uninstall(); subscriptionCredentials?.uninstall(); subscriptionRegistration?.uninstall(); }
		const terminal = result.stop === "unanswered" && ["error", "aborted"].includes(result.terminal?.stopReason) ? result.terminal : null;
		const outcome = meterStopAtExit() ?? (result.refused || result.stop === "cost" ? { code: EXIT_POLICY, reason: result.refused ?? COST_CAP } : terminal ? classifyStopReason(terminal, isRetryable, failureObserver.measured(terminal)) : { code: 0, reason: "stop" });
		// A code and a reason, never the provider's own words: an answer to a bad request may quote it, and it holds the person's words.
		exitWriter.writeExit({ ...capExitMessage(outcome), message: undefined, ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), ...meteredExitFields(), turns: 0, retryTurns: 0, toolsStarted: 0, replaySafe: false, ...failureObserver.exitFields(outcome, terminal) });
		return outcome.code;
	}

	// Built only now, after the meter and the guards are installed (issue #543). Extension factories run in here,
	// and one that makes a model call while it loads is metered, and judged against the cost cap and the model
	// list, like any other call. A stop it causes ends the job before its prompt (below).
	// `log` is handed over so the loader's own findings arrive on THIS writer, with this job's id: the
	// recursion guard drops an extension during reload() (see dropAdminExtensions), and a drop that
	// landed on a second, id-less writer would be an operator's only clue to a missing tool while being
	// unattributable to a run.
	const jobMcp = mcpDocument ? createJobMcp(mcpDocument, { tokens: mcpTokens, pi: { createMcpExtension, createCodemodeExtension, createToolSearchExtension }, log }) : null;
	if (jobMcp) stopMcp = () => jobMcp.lifecycle.stop();
	// The tool a job armed with run.awaitInput may end on (issue #625). Null otherwise, so an unarmed job's loader
	// options are byte-identical to before the feature. Issue #917: in the mode the worker armed (`resume` or `fresh`).
	// Issue #1238: `requestForge` (PI_REQUEST_FIELDS) offers the request fields on both tools, judged against that forge.
	// Issue #1356: `requestSummary` (PI_REQUEST_SUMMARY) offers a question's summary beside them. Issue #1405: `requestImages`
	// (PI_REQUEST_IMAGES) offers images in the details of both. Issue #1470: `requestTodo` (PI_REQUEST_TODO) offers a To do.
	// Issue #1566: `requestQuestions` (PI_REQUEST_QUESTIONS) offers a set of questions. Issue #1568: `requestSettled`
	// (PI_REQUEST_SETTLED) refuses a question a person settled on this item already. Issue #1416: `requestEgress` (PI_REQUEST_EGRESS)
	// offers hosts to ask for. Issue #1745: `requestTried` (PI_REQUEST_TRIED) offers what a To do was tried with first, and holds it to a no. Issue #1704: `requestTables` (PI_REQUEST_TABLES) offers a table in the details of both.
	// Issue #1567: on a job whose question may wait paused, the tool's own wait (src/question-wait.mjs). What it holds and
	// releases exists only once the session does, so the parts are read when a question is asked. `waitedMs` is what every
	// wait took, by the worker's clock, and comes off the time limit's warning below: this process counts through a freeze.
	const settledAnswers = cfg.requestSettled === true ? readSettled() : null;
	let waitedMs = 0;
	let waitParts = null;
	const questionWait = cfg.questionPause
		? createQuestionWait({
				log,
				blockedBy: (callId) => {
					if (!usageMeter.ok) return "unmetered";
					if (!onlyCallOfItsMessage(session.agent.state.messages, callId)) return "other-calls";
					// The children's files are folded on a timer: read them now, so a call one of them is making is seen.
					childWatch.sample();
					return meter.snapshot().unresolved > 0 ? "calls-in-flight" : null;
				},
				announce: (wait) => waitParts.announce(wait),
				said: (wait) => exitWriter.writeAnswered(ANSWERED_EVENT, wait),
				onWait: () => waitParts.hold(),
				onAnswer: ({ waitedMs: ms, settled }) => {
					waitedMs += ms;
					if (settled !== null && settledAnswers !== null) settledAnswers.splice(0, settledAnswers.length, ...settled);
					// The worker left a fresh forge token before it thawed this container, so it is in place before the agent's next tool.
					credentialRefresher?.apply();
					// Before the run's next request, which would otherwise try a connection its provider gave up on long ago.
					try {
						freshDispatcher();
					} catch (error) {
						log("dispatcher_kept", { code: typeof error?.code === "string" ? error.code : "error" });
					}
					waitParts.release();
				},
			})
		: null;
	const awaitInput = cfg.awaitInput ? createAwaitInput({ sessionFile: cfg.sessionFile, mode: cfg.askMode, choice: cfg.questionChoice === true, request: cfg.requestForge ?? null, summary: cfg.requestSummary === true, images: cfg.requestImages === true, todo: cfg.requestTodo === true, photo: cfg.requestPhoto === true, questions: cfg.requestQuestions === true, settled: settledAnswers, egress: cfg.requestEgress === true, read: cfg.requestRead === true, steps: cfg.requestSteps === true, tried: cfg.requestTried === true, tables: cfg.requestTables === true, pause: questionWait === null ? null : (call) => questionWait.wait(call) }) : null;
	const requestApproval = cfg.approvalGates.length ? createRequestApproval(cfg.approvalGates, { request: cfg.requestForge ?? null, images: cfg.requestImages === true, tables: cfg.requestTables === true, floor: cfg.protectedFloor ?? [] }) : null;
	// The tool a job armed with run.progress reports its phases with (issue #644), on the same terms.
	// Issue #1355: the steps the job's skill declares, when the worker wrote them: the tool then takes a step's id, and the
	// prompt lists them. Not in a read-only watch or answer-draft run, whose loader takes none of these factories (below):
	// its prompt would name a tool the session does not have.
	const declaredSteps = cfg.reportProgress && !watchReadOnly && !answerDraftInput ? readProgressSteps({ log }) : null;
	const reportProgress = cfg.reportProgress ? createReportProgress({ steps: declaredSteps?.steps ?? null }) : null;
	// Issue #1328: the tool a job armed with run.proposeViews proposes a view of its project with, one file in its outbox.
	const viewPropose = cfg.proposeViews !== null ? createViewPropose() : null;
	// Issue #1568: the tool pi writes down when its task is done with, where nobody did yet.
	const doneMeans = cfg.doneMeans && cfg.sessionFile ? createDoneMeans() : null;
	// Issue #1581: the tool a test of main says its result with.
	const mainVerdict = cfg.mainCheck !== null && cfg.sessionFile ? createMainVerdict({ parts: cfg.mainParts }) : null;
	const prompt = declaredSteps === null ? taskPrompt : promptWithSteps(taskPrompt, declaredSteps);
	// Issue #1254: the tool a job of a project with a roadmap moves its items with; the worker reads the calls.
	// A central list names the job's project (PI_ROADMAP_LISTS): its move and pin tools take a list's id too.
	const roadmapMove = cfg.roadmapEdit ? createRoadmapMove({ board: cfg.roadmapBoard === true, lists: cfg.roadmapLists === true }) : null;
	// Issue #1317: the tool a job of a trigger with run.proposeNotes proposes a note with, or a resident whose entry has proposeNotes.
	const notePropose = resident?.proposeNotes === true ? createResidentNotes() : cfg.proposeNotes ? createNotePropose() : null;
	const mergeVerdict = mergeReview ? createMergeVerdict({ head: mergeReview.head, findings: mergeReview.findings === true, lines: mergeReview.lines ?? 0, tests: mergeReview.tests === true, person: mergeReview.person === true, proof: mergeReview.proof === true }) : null;
	// What the session and each role child leave out: pi's own and the servers' (`run.excludeTools`) and an extension's. One list, since pi
	// reads one, and the second half is not held to pi's names: an unmatched name widens nothing, and which matched is asked below.
	const sessionExclusions = [...cfg.excludeTools, ...cfg.excludeExtensionTools];
	// Issue #946: on a subscription, a role child whose model is on a subscription provider runs inside this runner, on this
	// runtime, built when the tool is called (after the seal below) and admitted only while the registration guard admits
	// that provider (src/role-child-session.mjs says why a separate pi process cannot). Every other child, and every child
	// of a job with no subscription, is a pi process as before.
	const roleChildren = roleInputs && subscriptionRegistration ? { subscriptions: subscriptionEntries.map((row) => row.provider), admitted: (provider) => subscriptionRegistration.admitted(provider), inProcess: createRoleChildSessions({ modelRuntime, settingsManager, agentDir, loader: ({ agentPrompt, settingsManager: settings }) => buildRoleChildResourceLoader({ mayMerge, settingsManager: settings, agentPrompt }) }) } : {};
	const roleSubagents = roleInputs ? createRoleSubagents(roleInputs, { excludeTools: sessionExclusions, ...roleChildren }) : null;
	if (roleSubagents) roleExitFields = () => ({ modelRoles: roleSubagents.snapshot() });
	// The run's inbox (issue #646, src/inbox.mjs), on the same terms. The acks are signed with the exit key and name the
	// run by PI_JOB_ID, the exact string the worker verifies them against (its container name for this job: the worker's
	// steer-ack.mjs is handed that same value). Nothing needs it stable across attempts: the exit key is minted per
	// attempt, and that key is what separates one attempt's acks from another's. It holds what it reads while the run is
	// parked, so it reads the await tool's flag.
	// env-internal PI_JOB_ID: set by the worker on the container (its container name, `pi-job-<queue id>`).
	// Issue #686: on a copying venue its messages come as frames on stdin (`frames`), else from the /inbox mount.
	const isParked = () => awaitInput?.state.called === true || requestApproval?.state.called === true;
	const inbox = cfg.steer ? createInbox({ exitKey: exitKey.key, runId: process.env.PI_JOB_ID, log, isParked, ...(exitKey.frames === true ? { frames: frameChannel } : {}) }) : null;
	// Issue #686: the frame channel (fd 3) is open from here on, the moment the inbox exists: the key left the pipe at the
	// top of this file, and a frame is only verified and held, never run. It is read synchronously at the inbox's own
	// moments (steer-frames.mjs openFrameReader says why), so a frame the worker wrote at the spawn is read at the first
	// agent_start at the latest; the seed below drops whatever the transcript already delivered. A no-op on the mount
	// transport.
	inbox?.listen();
	// The warning before the cost cap (issue #985, src/cost-warning.mjs): for every job with a cap above 0, steerable or
	// not (the inbox is for steerable jobs only), once, at 70% of the cap by what the job has settled, its own spent and
	// its children's, never what calls hold in flight. It parks as the inbox does, and holds back while a steer is queued
	// in pi, the inbox's or any other (last in the list, so its turn_end handler runs after the inbox's). A read-only watch or
	// answer-draft run's loader takes none of these factories, and a classifier run returned above.
	costWarnings = createCostWarnings({ rootSessionId, isParked, queuedElsewhere: () => inbox?.queued() === true || steersQueued(session), log });
	if (policyGuard?.cost && cfg.maxCostMicros > 0) costWarnings.watch({ name: COST_CAP, limit: cfg.maxCostMicros, settled: () => policyGuard.spend().spentMicros + childWatch.settled() });
	// Issue #1008: the same warning at 70% of the subscription allowance, only when the trigger set one above 0, by the
	// meter's settled notional total (notionalMicros, the allowance guard's own reading), so it warns no earlier than the
	// allowance would refuse and never on a call still in flight. A total that cannot be read (Infinity) warns nothing:
	// the next subscription call is refused anyway.
	if (policyGuard?.allowance && cfg.subscriptionAllowanceMicros > 0) costWarnings.watch({ name: SUBSCRIPTION_ALLOWANCE, limit: cfg.subscriptionAllowanceMicros, settled: () => meter.notionalMicros() });
	// Issue #1055: the same warning at 70% of the turn limit, for every job that has one, by the turn budget's own count,
	// read lazily because the budget is attached once the session exists; it reads N at the end of turn N. Not watched in
	// a read-only watch or answer-draft run, whose loader takes none of these factories (below), so its exit line says
	// nothing of a warning it could never send; nor for a job with no turn limit (issue #1456), for the same reason.
	const warnsTurnsAndTime = !(watchReadOnly || Boolean(answerDraftInput));
	if (warnsTurnsAndTime && cfg.maxTurns !== NO_TURN_LIMIT) costWarnings.watch({ name: TURN_LIMIT, limit: cfg.maxTurns, settled: () => budget?.state.turns ?? null });
	// And at 70% of the time limit, only when the worker handed one: what had passed when it built the environment
	// (`maxMs - leftMs`) plus this process's monotonic clock, which counts from the process's own start.
	if (warnsTurnsAndTime && timeLimit !== null) costWarnings.watch({ name: TIME_LIMIT, limit: timeLimit.maxMs, settled: () => timeLimit.maxMs - timeLimit.leftMs + performance.now() - waitedMs });
	// Issue #1201: the skills the agent reads, noted in the session for the worker to show (src/skills-used.mjs). A job's
	// alone: a resident loads only what its image baked in, and has no run page to show them on.
	const skillsUsed = resident === null ? createSkillsUsed({ cwd: WORKSPACE }) : null;
	// Issue #1192: a resident's own pin tools, where its entry has pages (the folder is mounted; src/resident-pins.mjs).
	const residentPins = resident !== null ? createResidentPins() : null;
	// Issue #1266: its message tools, where its worker says its entry declares messages (src/resident-messages.mjs), and
	// (issue #1263) item_text where its worker reads items for it; the two share the outbox's one writer.
	const residentMessages = resident !== null && (resident.messages === true || resident.forgeRead === true) ? createResidentMessages({ messages: resident.messages === true, forgeRead: resident.forgeRead === true }) : null;
	// Issue #1191: the fleet chat's command, built in, on the frame channel, signed with the segment's key. Its harness reads
	// a copy of the models.json the runner does (the overlay copy a resident is handed, else the image's), and its keys from
	// this process's environment, so its calls meet the meter, the guard and the model list installed above. It beats the
	// resident's heartbeat itself, being the resident's own code.
	const fleetChat = fleetChatMode
		? createFleetChatCommand({
				frames: frameChannel,
				key: exitKey.key,
				stateDir: FLEET_CHAT_STATE_DIR,
				model: cfg.provider !== null ? `${cfg.provider}/${cfg.model}` : undefined,
				modelsPath,
				beatPath: resident.heartbeat,
				log,
				// Issue #1364: the process meter's totals, so an answer can say what it cost. Only where the meter stands in every call's path.
				meter: usageMeter.ok ? () => meter.snapshot() : null,
				// Issue #1245: a resident on a ChatGPT or Claude subscription. The handler asks the guard for its copies once
				// the runtime has sealed it, which it has before the command runs.
				subscription: subscriptionRegistration ? { providers: subscriptionEntries.map((row) => row.provider), mirrorCreated: () => subscriptionRegistration.mirrorCreated() } : null,
			})
		: null;
	// Issue #1193: a starter's desk, built in for every other resident: its pi-durable turn on this runtime, which the
	// command checks the process meter covers before it opens anything, so its calls meet the cap, the guard and the list.
	const desk = resident !== null && !fleetChatMode
		? createDeskCommand({
				modelRuntime,
				meter: usageMeter,
				model: cfg.provider !== null ? `${cfg.provider}/${cfg.model}` : undefined,
				questions: resident.questions === true,
				// Issue #1266: its messages, framed by its worker, in its prompt, and its replies into its outbox.
				messages: resident.messages === true,
				// Issue #1263: the items it asked its worker for, framed by the worker, in its prompt, and its asks into its outbox.
				reads: resident.forgeRead === true,
				// Issue #1317: the notes it proposes about its project, into its /pages/notes.json.
				notes: resident.proposeNotes === true,
				beatPath: resident.heartbeat,
				log,
			})
		: null;
	const extensionFactories = [...(jobMcp?.factories ?? []), ...(awaitInput?.factories ?? []), ...(requestApproval?.factories ?? []), ...(reportProgress?.factories ?? []), ...(viewPropose?.factories ?? []), ...(doneMeans?.factories ?? []), ...(mainVerdict?.factories ?? []), ...(roadmapMove?.factories ?? []), ...(notePropose?.factories ?? []), ...(mergeVerdict?.factories ?? []), ...(roleSubagents?.factories ?? []), ...(inbox ? [inbox.factory] : []), ...(costWarnings.armed() ? [costWarnings.factory] : []), ...(skillsUsed?.factories ?? []), ...(residentPins?.factories ?? []), ...(residentMessages?.factories ?? []), ...(fleetChat?.factories ?? []), ...(desk?.factories ?? [])];
	const watchTools = watchReadOnly ? createWatchTools({ config: watchToolsConfig, runtime: modelRuntime }) : null;
	const dispatcherWait = workflowInput ? createDispatcherWait({ workflow: workflowInput, outboxDir: LAYOUT.outbox }) : null;
	const answerTools = answerDraftInput ? createAnswerDraftTools({ input: answerDraftInput, runtime: modelRuntime }) : null;
	if (answerTools && !await answerTools.initialize()) {
		usageMeter.uninstall(); failureObserver.uninstall(); subscriptionCredentials?.uninstall(); subscriptionRegistration?.uninstall();
		const outcome = meterStopAtExit() ?? { code: 0, reason: "stop" };
		exitWriter.writeExit({ ...capExitMessage(outcome), ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), ...meteredExitFields(), turns: 0, retryTurns: 0, toolsStarted: 0, replaySafe: false, answerDraftDigest: answerTools.state.receipt });
		return outcome.code;
	}
	// Teed, so an extension is failed or dropped on the record exactly when the log says so (issue #800).
	const loadTee = createLoadTee(log, { overlayExtensions: `${GLOBAL_PI_DIR}/extensions` });
	const resourceLoader = await buildLoadedResourceLoader({
		mayMerge,
		...(answerTools ? { watchExtensionFactories: answerTools.factories } : watchTools ? { watchExtensionFactories: [...watchTools.factories, ...(dispatcherWait?.factories ?? [])] } : {}),
		watchReadOnly: watchReadOnly || Boolean(answerDraftInput),
		repositorySystemPrompt: !answerDraftInput,
		settingsManager,
		allowGlobalExtensions: cfg.allowGlobalExtensions,
		packagePaths: cfg.packages,
		excludeExtensions: cfg.excludeExtensions,
		log: loadTee.log,
		...(extensionFactories.length > 0 && { extensionFactories }),
		...(cfg.agent !== null && { piExtensions: false }),
		// Issues #1317, #1328: a forge job's outbox is there for the notes or the view it proposes alone. It can chain no job, so its prompt is told of none.
		...((cfg.proposeViews === "only" || cfg.proposeNotes === "only") && { outboxMount: "" }),
		// Issue #1136: a resident loads only what its image baked in, from this agent dir (src/loader.mjs
		// buildResidentResourceLoader), and none of the job's tiers above.
		// Issue #1840: and so does a read-only job, whose loader takes no staged package.
		...(resident !== null && { resident: true, agentDir }),
		adapterRoots: loginPackageRoots(subscriptionEntries),
	});

	// Read ONCE, unconditionally: the flow check below needs the loaded set whether or not packages
	// are staged, and the packages diagnostics block reuses the same bindings.
	// Issue #1218: a resident's adapter comes from its verified root alone, never PI_PACKAGES, which a resident never carries.
	// A community adapter's route (`native` false, subscription-routes.mjs, issue #1397) must have loaded its adapter.
	for (const entry of subscriptionEntries) if (!subscriptionRoute(entry.provider).native && resident === null && !cfg.packages.includes(entry.root)) throw configError("the selected subscription adapter did not load");
	assertLoginPackagesLoaded(subscriptionEntries, resourceLoader.getExtensions().extensions);
	// Issue #796: a failed load only logs and the job carries on, so a canary says on its exit line whether its candidate really loaded.
	if (cfg.packageCanary) {
		const canaryLoad = cfg.packages.includes(cfg.packageCanary) ? canaryLoadOf(cfg.packageCanary, resourceLoader) : "failed";
		exitWriter.note({ canaryLoad });
		log("package_canary_load", { load: canaryLoad });
	}
	const { skills, diagnostics } = resourceLoader.getSkills();
	// The protected roots are derived from the loader's own constants rather than written out again, so a change to where
	// the worker materialises .pi/ cannot leave these checks guarding paths that no longer exist.
	const protectedRoots = [`${JOB_PI_DIR}/skills`, TRIGGER_SKILLS_DIR, `${GLOBAL_PI_DIR}/skills`];
	const shadowed = findShadowedSkills(diagnostics, { packageRoots: cfg.packages, protectedRoots });
	const loadRoots = { packages: cfg.packages, jobPi: JOB_PI_DIR, triggerSkills: TRIGGER_SKILLS_DIR, overlay: GLOBAL_PI_DIR, workspace: WORKSPACE };
	skillsUsed?.setSkills(skills, loadRoots);
	loaded.record("loader", () => ({
		roots: loadRoots,
		promptAdditions: promptAdditionsOf(resourceLoader),
		flow: cfg.flow,
		extensions: resourceLoader.getExtensions().extensions.map((extension) => extension.path),
		skills,
		prompts: resourceLoader.getPrompts().prompts.map((prompt) => prompt.filePath),
		themes: resourceLoader.getThemes().themes.map((theme) => theme.sourcePath),
		failures: loadTee.failures(),
		drops: loadTee.drops(),
		shadowed,
	}));

	// REPORT a flow that resolved in NO tier (issue #189). The trigger's run.flow reaches the model
	// as prompt prose, and pi never matches prose against loaded skill names, so without this line a
	// flow that materialised nowhere -- repo, injected, overlay or staged package -- runs to a clean
	// exit 0 without the procedure it was written for and reports success for work it could not have
	// done. That is the exact outcome assertPackagePathsExist refuses for an unmounted package root,
	// and the deliberate difference is that this one only REPORTS: run.flow is by long doctrine a
	// prompt hint (prepare.mjs), deployments legitimately run flows as loose hints over repos with no
	// .pi/skills, and the runner cannot tell that steady state from breakage. Refusing would break
	// them on an image upgrade for a value their reviewed file has carried all along. The line sits
	// before the prompt anyway (after the extensions load, so a load-time call may already have spent), so flipping
	// report to refusal is a one-line change here plus a
	// spec row (DES-FLOW-RESOLUTION-TWO-ADVISORY-LAYERS records the choice). Doctor's host-side tier
	// lines are the other advisory layer; this one is exact because it reads what actually loaded.
	// Flow name, never task content: run.flow is operator config out of the reviewed triggers file.
	if (!isFlowLoaded(cfg.flow, skills)) {
		log("flow_not_loaded", { flow: cfg.flow, skills: skills.length });
	}

	// Issue #1843: from here on the job is another agent's. All that stands above is the same for each: the inputs, the rules, the skills, the tools and what they hand over.
	if (cfg.agent !== null) {
		// Whoever stops it, the worker's own end first: SIGTERM writes its line from what stands here and leaves at once.
		const leaving = new AbortController(), limits = { maxTurns: cfg.maxTurns === NO_TURN_LIMIT ? null : cfg.maxTurns, maxTokens: cfg.maxTokens };
		const count = { input: 0, output: 0, cacheRead: 0, turns: 0, tools: 0 };
		let activityStop = null, atLeast = true;
		// A plan pays for it, in a share of its limits: no dollar stands on the line, and none is made up here. `unresolved` is the word every reader knows for "it may be more than this".
		const tokens = () => ({ input: count.input, output: count.output, total: count.input + count.output + count.cacheRead, cost: 0, metered: true, calls: count.turns, unresolved: atLeast ? 1 : 0 });
		const watching = activityLimits.idleMs !== null || activityLimits.stallMs !== null, file = watching ? activityFileWriter(cfg.sessionFile) : () => {};
		const activity = watching ? createActivityWatch({ limits: activityLimits, log, writeCounters: (counters) => { file(counters); sendActivityRecord(counters); }, onStop: (reason) => { activityStop = reason; leaving.abort(); } }) : null;
		activityExitFields = () => (activity ? { activity: activity.fields() } : {});
		activityStopAtExit = () => (activityStop === null ? null : { code: EXIT_POLICY, reason: activityStop });
		meteredExitFields = () => ({ tokens: tokens() });
		liveExitFields = () => ({ turns: count.turns, session: { resumed: sessionResumed, reason: sessionReason }, toolsStarted: count.tools > 0, agent: cfg.agent, ...activityExitFields() });
		activity?.start();
		let run, outcome;
		try {
			({ run, outcome } = await runAgentJob({
				agent: cfg.agent, apart, work: WORKSPACE, rules: rulesOf(resourceLoader), skills: skills.map((skill) => skill.baseDir), exclude: cfg.excludeTools, sessionManager, provider: cfg.provider, model: cfg.model, level: cfg.runThinkingLevel, limits, env: process.env, activity, signal: leaving.signal, activityStop: () => activityStop,
				prompt: [prompt, decisionWords(approvalDecisionFromEvent(cfg.approvalDecision, { jobDir: JOB_DIR }))].filter(Boolean).join("\n\n"),
				parts: { awaitInput, requestApproval, reportProgress, viewPropose, doneMeans, mainVerdict, roadmapMove, notePropose, mergeVerdict },
				usage: (now) => Object.assign(count, now), log,
			}));
		} finally {
			activity?.stop();
			credentialRefresher?.stop();
			usageMeter.uninstall(); failureObserver.uninstall();
			apart.close();
		}
		// Its own sum at the end is the larger one where a line was lost.
		Object.assign(count, run.usage, { turns: run.turns });
		atLeast = run.atLeast;
		const approval = approvalTerminal(run.terminal, requestApproval?.state);
		const { askDigest, approvalDigest, doneMeansDigest, mainVerdictDigest } = handOver({ cfg, outcome, awaitInput, requestApproval, approval, doneMeans, mainVerdict });
		try { precheckAtExit({ log }); } catch {}
		// No cost guard stands here: a limit in dollars was refused at the pickup.
		exitWriter.writeExit({ ...capExitMessage(outcome), ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()),
			...liveExitFields(), tokens: tokens(), ...(outcome.reason === "awaiting-approval" ? { approval } : {}), ...(outcome.reason === AWAITING_INPUT && awaitInput?.state.questionRefDigest ? { questionRefDigest: awaitInput.state.questionRefDigest } : {}),
			...(askDigest ? { askDigest } : {}), ...(approvalDigest ? { approvalDigest } : {}), ...(doneMeansDigest ? { doneMeansDigest } : {}), ...(mainVerdictDigest ? { mainVerdictDigest } : {}), replaySafe: count.tools === 0 && run.served === 0,
		});
		return outcome.code;
	}

	if (cfg.packages.length > 0) {
		// REPORT a staged package skill that TRIED to shadow a repo or operator-overlay skill.
		//
		// pi builds skillPaths as mergePaths(cliEnabledSkills, additionalSkillPaths) -- package paths
		// FIRST -- and loadSkills is first-path-wins, so on the raw load a package's `deploy` beats the
		// repo's. That ordering is pi's, but the outcome is not: loader.mjs re-imposes precedence
		// through the loader's declared `skillsOverride` option, so by the time we get here the repo's
		// skill is the one in force and REQ-GLOBAL-PI-OVERLAY's "repo wins on conflict" holds.
		//
		// This is therefore NOT a refusal. It is the one place the operator can learn that a staged
		// package shipped a name the repo had already published -- the package's own flow was written
		// against a procedure that is not the one now running, so it may do less than it claims. Refusing
		// the job would be refusing a conflict we have already resolved the documented way; saying
		// nothing would leave the operator to discover it from behaviour.
		if (shadowed.length > 0) {
			// The winner is read off the LOADED skill, not off pi's pre-override diagnostic: the
			// diagnostic records what the raw load produced, and reporting that as the outcome would
			// state the opposite of what is running. Roots, never file paths.
			const loadedByName = new Map(skills.map((skill) => [skill.name, skill]));
			log("package_skill_shadowed", {
				skills: [...new Set(shadowed.map((collision) => collision.name))].sort().map((name) => ({
					name,
					root: owningRoot(loadedByName.get(name)?.filePath, [...protectedRoots, ...cfg.packages]),
				})),
			});
		}

		// Counts and root basenames only, NEVER task content. A root that contributed nothing still
		// reports 0 -- a package that mounted but resolved to no resources is otherwise
		// indistinguishable from one that worked, and the job runs without the tools its flow expects.
		log("packages_loaded", {
			packages: countPackageResources({
				packageRoots: cfg.packages,
				extensionPaths: resourceLoader.getExtensions().extensions.map((extension) => extension.path),
				skillPaths: skills.map((skill) => skill.filePath),
				// The two DATA kinds a manifest contributes (issue #189, OQ-019 (b)): loaded with no
				// per-root visibility until now, and a package prompt template changes what a /name
				// dispatches even when it shadows nothing.
				promptPaths: resourceLoader.getPrompts().prompts.map((prompt) => prompt.filePath),
				// `sourcePath`, not `filePath`: pi's Theme names no `filePath`, so this count read 0 for every package.
				themePaths: resourceLoader.getThemes().themes.map((theme) => theme.sourcePath),
			}),
		});
	}

	// pi-ai's own transient-error predicate, from the compat copy the meter accepted (issue #437): a 401/403
	// shape pi calls retryable (a gateway's "Provider returned error", an HTML "please retry" page) is not
	// a refusal of the credential. Without it every provider error stays retryable, so say so on the log.
	const isRetryable = await loadRetryPredicate({ module: usageMeter.ok ? usageMeter.module : null, candidates: resolvePiAiCompat() });
	if (!isRetryable) log("retry_predicate_unavailable", {});

	// Issue #1136: a resident with no session model (none pinned: keyless, after a spent hold, or a classifier-only entry)
	// gets none from pi's own choice either (resident.mjs hideSessionModelChoice), so a turn it asks for is refused before
	// anything is sent, and a key in the container or a baked models.json never picks one.
	const restoreSessionModelChoice = resident !== null && cfg.provider === null ? hideSessionModelChoice(modelRuntime) : null;
	// Issue #1409: the level a resumed transcript holds, read before pi opens it, so a trigger's level that differs is written down.
	const thinkingBefore = cfg.runThinkingLevel !== null && !cfg.fork && sessionResumed ? transcriptThinkingLevel(sessionManager) : null;
	// Resume uses the transcript's loadout, including tools activated during an earlier attempt. Passing
	// an explicit tools set would discard it. Current exclusions still filter the registry (issue #693).
	({ session } = await createAgentSession({
		cwd: WORKSPACE,
		agentDir,
		modelRuntime,
		model,
		settingsManager,
		// A fork's chosen level, or since issue #1409 a trigger's, which pi clamps to this attempt's model (src/thinking.mjs).
		...(requestedThinkingLevel(cfg) !== null && { thinkingLevel: requestedThinkingLevel(cfg) }),
		sessionManager,
		resourceLoader,
		// The trigger's tool denylist (issue #291), enforced by pi structurally: the excluded names are
		// filtered out of the tool REGISTRY, not merely the active list, so neither an extension's
		// setActiveTools nor a later refresh can re-enable one. Spread conditionally so an unflagged
		// job's options object is byte-identical to today's -- at the pin `excludeTools: []` happens to
		// behave the same, but it stores an empty Set on the session, and a future pi may distinguish.
		...(sessionExclusions.length > 0 && { excludeTools: sessionExclusions }),
		...(watchReadOnly && watchToolOptions(cfg.excludeTools, excludableToolNames(), [...(watchTools?.names ?? []), ...(dispatcherWait?.names ?? [])])),
		...(answerTools && { tools: answerTools.names, excludeTools: [...excludableToolNames(), "codemode", "tool_search"] }),
	}));
	restoreSessionModelChoice?.();
	try { subscriptionRegistration?.seal(modelRuntime); }
	catch { throw configError("the subscription provider registration conflicts with its approved adapter"); }
	if (cfg.fork) recordForkSettings(sessionManager, model, session.thinkingLevel);
	// Issue #1409: the level the session started at, after pi's clamp to this attempt's model, on the exit line for the run
	// record and in the log (closed words only). The start's level and not the end's: an extension may change it while the
	// job runs, and what pi-dispatch set is the level this field answers for.
	{
		const requested = requestedThinkingLevel(cfg);
		const effective = session.thinkingLevel;
		if (cfg.runThinkingLevel !== null && !cfg.fork) recordRunThinkingLevel(sessionManager, { before: thinkingBefore, effective });
		if (requested !== null) {
			thinkingExitFields = () => thinkingExitField(requested, effective);
			log("thinking_level", { requested, effective });
		}
	}

	// Issue #645: a job armed with run.recover runs its tools one at a time. pi-agent-core's parallel executor (the
	// default, and createAgentSession sets nothing else) persists a batch's results only after the WHOLE batch, so a
	// crash mid-batch leaves every call an orphan whatever actually ran, and recovery could not tell a push that
	// happened from one that never started. Sequentially, each result is persisted as it lands, so only the first
	// orphan can have started (src/recover.mjs). Set here, before any turn: Agent reads the field each time it builds
	// a loop config. The cost is wall time on a batch of independent calls, which is why it is opt-in.
	// REJECTED: marking each tool `executionMode: "sequential"`. That reaches only tools this runner registers, not
	// the builtins or an extension's.
	if (cfg.recover) session.agent.toolExecution = "sequential";

	// The in-container read-back (issue #291): what was asked for and what the session actually holds,
	// on every flagged job's log. Names only, from a set the loader validated -- no payload text, no
	// values -- so the line is PII-free by construction.
	if (sessionExclusions.length > 0) {
		log("tools_excluded", { excludeTools: cfg.excludeTools, ...(cfg.excludeExtensionTools.length > 0 && { excludeExtensionTools: cfg.excludeExtensionTools }), active: session.getActiveToolNames() });
	}

	// What the session holds, read again after the servers connect, since a server's direct tools register then. Before
	// the first prompt, on every path, so nothing the agent writes can reach it (issue #800).
	const liveTools = () => ({
		tools: session.getAllTools().map((tool) => ({ name: tool.name, path: tool.sourceInfo?.path })),
		active: session.getActiveToolNames(),
		ownNames: excludableToolNames(),
		mcp: jobMcp ? jobMcp.lifecycle.states() : [],
	});
	loaded.record("session", liveTools);

	// Deterministic re-arm of the meter's COMPAT half. An extension that registered an api id in pi-ai's legacy
	// registry while it loaded or during createAgentSession left it unwrapped until now; the unref'd interval
	// inside the meter would eventually catch it, and this closes the window before the first prompt. (The
	// runtime half needs no re-arm: a provider an extension registers with pi.registerProvider is served by
	// the ModelRuntime, whose prototype is already wrapped.)
	usageMeter.arm();

	// The job's MCP servers (REQ-MCP-OPERATOR-SERVERS, DES-MCP-TARGETED-LIFECYCLE). First, no other extension may answer
	// for them: one that registered codemode, tool_search, a resource tool, an `mcp__` tool or /mcp would take calls
	// meant for the job's servers, or reach servers of its own. Then they connect, and the runner waits for each to
	// answer, before the command check (pi's /mcp is never registered in a job) and before the prompt. pi
	// connects on session_start, which this runner never emits for every extension: lifecycle fires it for MCP alone.
	// The tool a parked run ends on answers only for the job (issue #625): another extension registering its name would
	// end the run in its name, or keep it from ending. Refused before the prompt, while nothing was spent on the task.
	if (requestApproval && approvalShadow(session.getAllTools())) throw configError("another extension registers request_approval", "approval-shadowed");
	if (awaitInput) {
		const shadow = awaitInputShadow(session.getAllTools());
		if (shadow !== null) throw configError(`another extension registers ${shadow}, which only the job may`, "await-input-shadowed");
	}
	// Likewise the progress tool (issue #644): another extension's report_progress would answer the calls the worker reads.
	if (roleSubagents && roleSubagentShadow(session.getAllTools())) throw configError("another extension registers the job subagent tool", "model-roles-shadowed");
	if (reportProgress) {
		const shadow = reportProgressShadow(session.getAllTools());
		if (shadow !== null) throw configError(`another extension registers ${shadow}, which only the job may`, "report-progress-shadowed");
	}
	if (notePropose) {
		const shadow = noteProposeShadow(session.getAllTools());
		if (shadow !== null) throw configError(`another extension registers ${shadow}, which only the job may`, "note-propose-shadowed");
	}
	if (jobMcp) {
		const shadow = mcpShadow({ tools: session.getAllTools(), commands: session.extensionRunner.getRegisteredCommands() });
		if (shadow !== null) throw configError(`another extension registers ${shadow}, which only the job's MCP servers may`, "mcp-shadowed");
		// In a finally, so a job a failed or timed-out server stops still names which one: `session`, since it never became
		// ready. An MCP failure never lets the run go on; this only records it on the way out.
		let connected = false;
		try {
			await jobMcp.lifecycle.start(session.extensionRunner.createContext());
			connected = true;
		} finally {
			loaded.record(connected ? "ready" : "session", liveTools);
		}
	} else {
		loaded.record("ready", liveTools);
	}

	// A name in run.excludeExtensionTools that no staged package or overlay extension brought (issue #800). Pi takes it whatever it matches, so a repository's
	// tool of that name is gone from the session all the same, and a name that matches nothing widens nothing, while the file reads as though a tool were gone.
	// What they registered is the runner's alone to read, and an extension's own `tools` still hold a name the exclusion took out: `getAllTools` no longer lists
	// one. A repository's own tool is no answer here: the file is shared, so a trigger serving two repositories would stop only the one without it, with no name
	// to fix and nothing to exclude, and the two now answer alike. After the servers and before the prompt. A stop needs the worker's word,
	// PI_EXCLUDE_TOOLS_STRICT, that this job should have held every extension it could, and a clean load: with a package withheld or a load that failed the
	// name may be right, so it only says so. Positions on the record and names on the log, each from the list the worker handed over, never a string a repository chose.
	if (cfg.excludeExtensionTools.length > 0) {
		const brought = toolsBroughtByHost(resourceLoader.getExtensions().extensions, loadRoots);
		const unmatched = cfg.excludeExtensionTools.flatMap((name, position) => (brought.has(name) ? [] : [{ name, position }]));
		if (unmatched.length > 0) {
			loaded.record("ready", () => ({ unmatched: unmatched.map(({ position }) => position) }));
			log("exclude_tools_unmatched", { tools: unmatched.map(({ name }) => name), strict: cfg.excludeToolsStrict });
			if (cfg.excludeToolsStrict && loadTee.failures().length === 0 && loadTee.drops().length === 0) {
				throw configError(`run.excludeExtensionTools names ${unmatched.map(({ name }) => JSON.stringify(name)).join(", ")}, and no staged package or overlay extension in this job registered that when it loaded -- fix the name, stage what brings the tool on this host, exclude the extension, or take off a tool only a repository registers`, "exclude-tool-not-loaded");
			}
		}
	}

	// The one packages count that cannot ride packages_loaded: a COMMAND exists only once the
	// ExtensionRunner has executed the factories, which is here, after createAgentSession -- the
	// loader knows extension paths, never what they registered. Names and roots only (operator-staged
	// config, the packages_loaded discipline); a staged package whose factory registered nothing still
	// reports [], which is how an operator learns their run.command has nothing to bind to before the
	// first job of it refuses command-unregistered.
	if (cfg.packages.length > 0) {
		const registered = session.extensionRunner.getRegisteredCommands();
		log("commands_registered", {
			packages: cfg.packages.map((root) => ({
				root,
				commands: registered
					.filter((command) => owningRoot(command.sourceInfo?.path, cfg.packages) === root)
					.map((command) => command.name)
					.sort(),
			})),
		});
	}

	// A command job dispatches before its prompt spends anything (a call an extension made while it loaded is already
	// metered and judged), so verify the command is actually registered first
	// (issue #189). pi's fallthrough is the hazard being closed: an unregistered "/name" is not an
	// error to session.prompt() -- it falls through to prompt-template expansion and then to the
	// MODEL as literal text, a full paid turn for a config typo, or (with a same-named template
	// staged) whatever that template does. Extensions have registered by createAgentSession time, so
	// getCommand() is authoritative here. commandName() is pi's own first-space parse, imported so
	// the verification reads the string exactly as dispatch will.
	if (cfg.command) {
		const name = commandName(cfg.command);
		if (!session.extensionRunner.getCommand(name)) {
			throw configError(
				`run.command names "${name}" but no loaded extension registers it -- stage the package that ships it, or fix the trigger`,
				"command-unregistered",
			);
		}
		// Only when the command will run: after a stop at load the prompt is not sent (below), so nothing dispatches. A
		// keyless resident's command runs whatever was refused (issue #1136).
		if (meter.state.stopReason === null || keylessRest) log("command_dispatch", { command: name });
	}

	// A throwing command handler is SWALLOWED by pi -- emitError, handled=true, prompt() resolves
	// cleanly -- and the extension runner's error channel is the only place it surfaces at the pin
	// (never the session event bus). Subscribe before prompt so decideExit can tell a failed command
	// from a completed one; scoped to command jobs because that is the only path whose success would
	// otherwise be decided by an event that cannot arrive.
	let commandFailed = false;
	const unsubscribeCommandErrors = cfg.command
		? session.extensionRunner.onError((extensionError) => {
				if (extensionError?.event === "command") commandFailed = true;
			})
		: null;

	// prompt() returns Promise<void>, so this subscription is the ONLY channel through which the
	// outcome arrives. captureTerminal handles both event shapes (agent_end carries messages[],
	// turn_end carries message).
	let terminal;
	const toolStarts = createToolStartLatch();
	// Whether one of pi's own auto-retries is under way: set by auto_retry_start, cleared by auto_retry_end.
	// classifyPromptRejection reads it, because a prompt() that rejects mid-retry is pi failing to resume
	// work already paid for, not a preflight fault (issue #509).
	let retryInFlight = false;
	const unsubscribeTerminal = session.subscribe((event) => {
		toolStarts.observe(event);
		terminal = captureTerminal(terminal, event);
		if (event.type === "auto_retry_start") {
			retryInFlight = true;
			// pi retries internally. Surface it: our daily cap counts jobs, not provider calls.
			log("pi_auto_retry", { attempt: event.attempt, maxAttempts: event.maxAttempts });
		}
		if (event.type === "auto_retry_end") retryInFlight = false;
	});

	budget = attachTurnBudget(session, cfg.maxTurns, {
		onAbort: (turns) => {
			log("turn_budget_exceeded", { turns, maxTurns: cfg.maxTurns });
			// Issue #1136: a resident's turn budget is its segment's, and spending it ends the segment (a restart).
			endResidentSegment();
		},
	});
	// Issue #888 (REQ-JOB-ACTIVITY-LIMITS): stop the job when it is idle or stalled, not when it is old. Only when the
	// worker asked (a worker before #888 asks nothing, and this run is then exactly as before). A stop aborts the session
	// as the turn budget does, and decideExit names it; if the abort has not settled within activitySettleMs (a tool
	// that ignores its signal), the line is written from here and the process exits, so a hung tool cannot hold the slot
	// past the limit. The worker's own backstop covers a runner too wedged to do even that.
	let activityStop = null;
	let activitySettle = null;
	// Issue #1567: what a wait begins with, everything the decided exit line below would have said had the run ended here. The
	// question's file is written as it is there; the steer counts are read with the inbox still open.
	if (questionWait !== null) {
		waitParts = {
			announce: (wait) => {
				const askDigest = writeQuestionFile({ sessionFile: cfg.sessionFile, state: awaitInput.state, parked: true });
				if (askDigest === null) throw new Error("no question to hand over");
				let doneMeansDigest = null;
				if (doneMeans) {
					try {
						doneMeansDigest = writeDoneMeansFile({ sessionFile: cfg.sessionFile, state: doneMeans.state });
					} catch (error) {
						log("done_means_file_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
					}
				}
				const fields = meteredExitFields();
				exitWriter.writeWaiting(WAITING_EVENT, wait, {
					code: EXIT_COMPLETED,
					reason: AWAITING_INPUT,
					turns: budget.state.turns,
					retryTurns: budget.state.retryTurns,
					...fields,
					...contextField(session.getContextUsage()),
					session: { resumed: sessionResumed, reason: sessionReason },
					...(awaitInput.state.questionRefDigest ? { questionRefDigest: awaitInput.state.questionRefDigest } : {}),
					askDigest,
					...(doneMeansDigest ? { doneMeansDigest } : {}),
					replaySafe: false,
					toolsStarted: toolStarts.toolsStarted,
					...activityExitFields(),
					...(recovery ? { recovery } : {}),
					...(inbox ? { steer: inbox.counts() } : {}),
					...thinkingExitFields(),
				});
			},
			hold: () => activity?.hold(),
			release: () => activity?.release(),
		};
	}
	const activityWatched = activityLimits.idleMs !== null || activityLimits.stallMs !== null;
	const writeActivityFile = activityWatched ? activityFileWriter(cfg.sessionFile) : () => {};
	// Issue #1850: only a job the idle limit judges has its calls ended, so any other runs pi's tools untouched.
	const callEnder = activityLimits.idleMs !== null ? createCallEnder() : null;
	callEnder?.attach(session.agent);
	if (callEnder !== null) {
		callEnded = () => callEnder.ended() > 0;
		process.on("uncaughtExceptionMonitor", (error) => callEnder.crashed(error));
		process.on("exit", (code) => callEnder.leave(code));
	}
	const activity = activityWatched
		? createActivityWatch({
				limits: activityLimits,
				log,
				hung: createHungWatch(),
				endCalls: callEnder === null ? null : (hung) => callEnder.end(endedText({ idleMs: activityLimits.idleMs, hung })),
				// A change in what the process-wide meter counted is a step: an in-process subagent session and a child pi
				// process (folded in by the children hook) never reach the root bus. Calls count at start, totals at settle.
				meterSignature: () => {
					if (!usageMeter.ok) return null;
					const snap = meter.snapshot();
					return `${snap.calls}:${snap.total}`;
				},
				writeCounters: (counters) => {
					writeActivityFile(counters);
					sendActivityRecord(counters);
				},
				onStop: (reason) => {
					activityStop = reason;
					void session.abort();
					if (activitySettle !== null) return;
					activitySettle = setTimeout(() => {
						if (exitWriter.written()) return;
						log("activity_stop_unsettled", { reason });
						try {
							finishMeter();
						} catch {
							// the line is written whatever the teardown did
						}
						const outcome = { code: EXIT_POLICY, reason };
						exitWriter.writeExit({ ...capExitMessage(outcome), ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), ...liveExitFields(), ...meteredExitFields() });
						process.exit(EXIT_POLICY);
					}, activitySettleMs(activityLimits));
					activitySettle.unref?.();
				},
			})
		: null;
	const unsubscribeActivity = activity ? session.subscribe((event) => activity.observe(event)) : () => {};
	// Issue #1850: what it waited on goes beside it, on the line of a run this watch stopped (`hung`) and of one whose hung call it ended (`ended`).
	activityExitFields = () => (activity ? { activity: activity.fields(), ...(activity.state.hung === null ? {} : { hung: activity.state.hung }), ...(activity.state.ended === null ? {} : { ended: activity.state.ended }) } : {});
	activityStopAtExit = () => (activityStop === null ? null : { code: EXIT_POLICY, reason: activityStop });
	loading = false;
	unwatchStarts();
	if (activity) log("activity_watch", { idleMs: activityLimits.idleMs, stallMs: activityLimits.stallMs, sampleMs: activity.interval });
	// The recovery counts (issue #645), on every exit line of a recovering run once recovery has run: integers only.
	let recovery = null;
	const recoveryField = () => (recovery ? { recovery } : {});
	// The inbox counts (issue #646), on every exit line of a steer-armed run once its session exists: integers and the
	// delivered ids (32 hex each, at most 16), which the worker marks delivered from this signed line. Never text.
	// The SIGTERM line is the run's last word, so it closes the inbox first, as the prompt's finally does before the
	// decided line: `pending` then counts what is on disk and never a message withdrawn while held (issue #670).
	const steerField = ({ closing = false } = {}) => {
		if (!inbox) return {};
		if (closing) {
			try {
				inbox.close();
			} catch {
				// the exit line matters more than an exact count: a throw here would lose it and exit 1, which retries
			}
		}
		return { steer: inbox.counts() };
	};
	liveExitFields = () => ({ turns: budget.state.turns, retryTurns: budget.state.retryTurns, session: { resumed: sessionResumed, reason: sessionReason }, toolsStarted: toolStarts.toolsStarted, ...recoveryField(), ...activityExitFields(), ...steerField({ closing: true }), ...thinkingExitFields() });
	// What this transcript already delivered (a resumed or recovered run) is never handed over again.
	inbox?.seed(sessionManager);
	// Issue #1136: a resident's command never returns to let the run decide, so from here, where its command is about to
	// run, a stop that ends its segment (the meter's one stop, or the turn budget) ends it at once, the SIGTERM handler's
	// way: the meter's teardown, the line written synchronously from what stands at the stop, shaped as a resident's
	// (residentExitFields: `resident-hold-spent`, `resident-model-unlisted`, `resident-turns-spent`), and the exit with its
	// code. The calls still in flight are on it as `inflightBoundMicros`. At once, and never on a later turn of the event
	// loop: a resident's code that retries a braked call in a loop gets each answer on a resolved promise, so a later turn
	// (and with it SIGTERM's handler) would never come. A line already written is left alone. A stop before here ends the
	// run before its prompt, as a job's does (below).
	if (resident !== null) {
		endResidentSegment = () => {
			if (exitWriter.written()) return;
			try {
				finishMeter();
			} catch {
				// the line is written whatever the teardown did
			}
			const outcome = decideExit({ budgetAborted: budget.state.aborted, budgetTurns: budget.state.turns, meterStop: keylessRest ? null : meter.state.stopReason, tokenAborted: false });
			exitWriter.writeExit({ ...capExitMessage(outcome), ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), ...liveExitFields(), ...meteredExitFields() });
			process.exit(exitWriter.exitCode());
		};
	}

	// FALLBACK ONLY. The process-wide meter is the single source of truth whenever it installed, so
	// the per-session accumulator is attached only when it did NOT -- the two are never both counting
	// and a double count is impossible by construction rather than by arithmetic. Still an always-on
	// meter that aborts only when cfg.maxTokens is set (lagging backstop, OQ-010).
	const tokenBudget = usageMeter.ok ? null : attachTokenBudget(session, cfg.maxTokens, { onAbort: onTokenAbort });

	// A prompt() rejection is classified HERE only when it is pi's unresumable retry (classifyPromptRejection
	// says which, and why that must not be retried by the queue); every other rejection is rethrown untouched to
	// the catch at the bottom, the preflight path it has always taken. The finally runs either way.
	activity?.start();
	let rejected = null;
	try {
		// A stop that came before the prompt (a call an extension made while it loaded, or while the session was
		// built) found no session to abort, so it ends the job here instead: the prompt is never sent, and the exit
		// line names the stop (issue #543). Never on a keyless resident, whose refused calls end nothing (issue #1136).
		if (meter.state.stopReason === null || keylessRest) {
			if (cfg.recovering) {
				// Issue #645: answer the interrupted batch first, then go on with the fixed recovery prompt instead of
				// the task prompt, which the checkpoint transcript already holds. Here, after the shadow checks and the
				// MCP start, so the extensions' hooks and the job's servers are what a replayed call meets. No tool
				// replayed here makes a model call, so the turn budget sees nothing until the prompt. No signal: the
				// replayed tools are the bounded file tools, and a SIGTERM ends this process outright.
				recovery = await recoverSession({ session, sessionManager, runToolCall, log });
				inbox?.start();
				await session.prompt(RECOVERY_PROMPT);
			} else if (cfg.waking) {
				// Issue #1567: this conversation slept inside await_human_input. The answer is that call's result.
				const answer = readAnswerFile();
				answerSleptCall({ session, sessionManager, findOrphans, answer });
				exitWriter.writeAnswered(ANSWERED_EVENT, answer.wait);
				inbox?.start();
				await session.prompt(WAKE_PROMPT);
			} else {
				inbox?.start();
				await session.prompt(prompt);
			}
		}
	} catch (error) {
		rejected = classifyPromptRejection(error, { retryInFlight });
		if (!rejected) throw error;
	} finally {
		// First: nothing may be handed to a session that is about to be disposed.
		inbox?.close();
		budget.unsubscribe();
		activity?.stop();
		unsubscribeActivity();
		credentialRefresher?.stop();
		if (activitySettle !== null) clearTimeout(activitySettle);
		tokenBudget?.unsubscribe();
		answerTools?.finish();
		// Stops the meter's re-arm interval. It is unref'd, so this is hygiene rather than a hang fix
		// -- but REQ-JOB-TIMEOUT-30M is a backstop, not a teardown plan, and a timer left running past
		// the session it was metering is exactly the kind of thing that becomes one.
		usageMeter.uninstall();
		failureObserver.uninstall();
		subscriptionCredentials?.uninstall();
		subscriptionRegistration?.uninstall();
		unsubscribeTerminal();
		unsubscribeCommandErrors?.();
		// Captured ABOVE dispose() rather than read at the exit line, and the reason is smaller than it
		// first looks. At the 0.99.1 pin dispose() aborts the agent (and any retry, compaction, branch
		// summary or bash run), invalidates the extension ctx, drops the listeners and cancels the cache
		// warmer; it leaves the model and the session manager alone, so the reading DOES survive it (read
		// in agent-session.js at the pin; the 0.80.7 behaviour was measured inside the built image). What
		// remains is that reading state off an object which has been told it is finished is not a supported
		// thing anywhere upstream, and the ordering costs nothing. Defensive, then, not load-bearing, and the test pins the order
		// so a refactor cannot quietly invert it and find out when a pin bump does start clearing here.
		//
		// Three shapes come back and all three are honest answers. `undefined` when pi has no model or no
		// context window for it; an object whose `tokens` is null right after a compaction, before the
		// next assistant message re-establishes a count; or real numbers. Only the third is reported --
		// the host's bound is written to act on a measurement and invent nothing when there is none.
		contextUsage = session.getContextUsage();
		// Before dispose: pi's dispose emits no session_shutdown, so without this a stdio server's pipes outlive the
		// session and hold the container until the job timeout. Bounded (MCP_STOP_TIMEOUT_MS).
		await stopMcp();
		// Runs the cleanup callbacks providers register via registerSessionResourceCleanup. Every
		// official SDK example disposes; skipping it can leak a provider transport and hang the
		// container until the 30-minute timeout -- a completed job turned into a timeout failure.
		session.dispose();
	}

	const approval = approvalTerminal(terminal, requestApproval?.state);
	const outcome = decideExit({
		budgetAborted: budget.state.aborted,
		budgetTurns: budget.state.turns,
		// Whichever meter was actually counting, and never both: the process-wide meter reports its first
		// stop by reason (token_budget, cost-cap, model-not-allowed), the fallback bus meter its token abort
		// by flag. A token stop maps to the same reason:"token_budget" / exit 2 from either.
		meterStop: usageMeter.ok && !keylessRest ? meter.state.stopReason : null,
		tokenAborted: usageMeter.ok ? false : tokenBudget.state.aborted,
		activityStop,
		terminal,
		// Null for every prompt job, so their decision tree is byte-identical to before run.command.
		command: cfg.command ? { failed: commandFailed } : null,
		isRetryable,
		// Issue #1106: what the observer measured for the terminal message, the evidence `providerFailure` below reads too.
		measured: failureObserver.measured(terminal),
		rejected,
		// Armed AND ended on the tool's own result: a call batched with a tool that kept the loop going did not park.
		approval: approval !== null,
		// `called` as well since issue #1567: a question answered while the run waited is behind it, and no end after it is a park.
		parked: awaitInput !== null && awaitInput.state.called && parkedTerminal(terminal),
	});
	// `metered: true` on the process-wide snapshot is what tells the daily token counter that this
	// total includes every in-process session, not just the root's turns.
	// The cost fields (issue #501) ride only when a cap is set and `modelRefused` (issue #502) only when a list is,
	// so every other exit line stays byte-identical. `turnsWarned` (issue #1055) rides on every line whose run watched
	// the turn limit, the meter's and this fallback's alike, and `timeWarned` on one that watched a time limit.
	const tokens = usageMeter.ok ? meteredExitFields().tokens : { ...pickTotals(tokenBudget.state), metered: false, ...limitWarnedFields() };
	// The per-(provider,model) ledger (issue #53, INT-RUN-HISTORY-FILE-CONTRACT) -- a SIBLING of
	// `tokens`, never a widening of it: `tokens` rides through the worker verbatim because it holds
	// nothing but numbers, while the ledger carries id STRINGS the host re-validates through its own
	// parser. Only the process-wide meter keeps a ledger (the per-session fallback cannot attribute a
	// call to a model), and a metered run with zero provider calls has no rows to report -- both come
	// back null, and the key is then OMITTED rather than emitted as null, so those exit lines stay
	// byte-identical to what every pre-ledger consumer already parses.
	const usage = usageMeter.ok ? (meteredExitFields().usage ?? null) : null;
	// `session` reports what pi ACTUALLY did, not what the host intended. The host records its own
	// intent separately, and the pair is what makes a degrade visible: a host that resolved a key while
	// the container reports resumed:false is a real event, and without both numbers it is indist-
	// inguishable from an ordinary cold start. A feature that fails open must still say that it did.
	// How full the context was when this run ended, which is what the NEXT run on this key would resume
	// into. A SIBLING of `tokens` rather than a widening of it, for the reason the ledger is one: `tokens`
	// is a per-run BILLING snapshot with two possible producers, and occupancy is neither billing nor
	// per-run. Omitted entirely rather than emitted as null when there is no measurement, exactly as
	// `usage` is, so an exit line with nothing to say stays byte-identical to what every existing consumer
	// already parses -- and the host gate reads that absence as "no measurement" rather than as zero.
	// A root event bus cannot prove that a child or another session ran no tools. Unknown is never replay-safe.
	const replaySafe = providerReplaySafe({ toolsStarted: toolStarts.toolsStarted, observer: failureObserver, tokens });
	const { askDigest, approvalDigest, doneMeansDigest, mainVerdictDigest } = handOver({ cfg, outcome, awaitInput, requestApproval, approval, doneMeans, mainVerdict });
	// Issue #505: a read-only look at /outbox/priorities.json, logged as enum tokens so the job's log says what the host
	// is likely to make of the plan. Its result is DISCARDED and it never throws: the host decides after exit, and nothing
	// a plan file holds may change this exit code or this exit line.
	try {
		precheckAtExit({ log });
	} catch {}
	// capExitMessage: a provider's error body is unbounded, and the worker reads this line from a bounded
	// tail, so an uncapped message can push `code` and `reason` out of what the host ever sees.
	exitWriter.writeExit({ ...capExitMessage(outcome), ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), turns: budget.state.turns, retryTurns: budget.state.retryTurns, ...roleExitFields(), tokens, ...(usage ? { usage } : {}), ...contextField(contextUsage), session: { resumed: sessionResumed, reason: sessionReason }, ...(outcome.reason === "awaiting-approval" ? { approval } : {}), ...(outcome.reason === "awaiting-input" && awaitInput?.state.questionRefDigest ? { questionRefDigest: awaitInput.state.questionRefDigest } : {}), ...(askDigest ? { askDigest } : {}), ...(approvalDigest ? { approvalDigest } : {}), ...(doneMeansDigest ? { doneMeansDigest } : {}), ...(mainVerdictDigest ? { mainVerdictDigest } : {}), replaySafe, toolsStarted: toolStarts.toolsStarted, ...failureObserver.exitFields(outcome, terminal), ...(answerTools?.state.receipt ? { answerDraftDigest: answerTools.state.receipt } : {}), ...(dispatcherWait?.state.digest ? { waitDigest: dispatcherWait.state.digest } : {}), ...activityExitFields(), ...recoveryField(), ...steerField(), ...(outcome.reason === AWAITING_INPUT && awaitInput?.state.pauseSkipped ? { pauseSkipped: awaitInput.state.pauseSkipped } : {}), ...thinkingExitFields() });
	return outcome.code;
}

// The job runner's block: everything this file does at module level, apart from the nested check at the top, and none
// of it for a nested runner.
if (!nestedRunner) {
	// The exit line's key (issue #545), read FIRST, before main and so before any extension loads or any tool can run:
	// the worker wrote it to stdin and closed it, and draining the pipe here is what leaves nothing in it for a tool to
	// read later. Read whatever happens next, so the catch path's line is signed too. No PI_EXIT_AUTH, no read.
	exitKey = readExitKey(process.env);
	// And at once out of this process's environment (issue #500): every descendant inherits it, and any child that reads
	// it as this runner does would drain a stdin that is not its own, or wait on one no one writes.
	// env-internal PI_EXIT_AUTH: written by the worker into the job's closed env map, removed here once read.
	delete process.env.PI_EXIT_AUTH;
	// Issue #686: on the stdin frame channel frame 1 came on fd 0, which the supervisor then closed, and the message frames
	// follow on fd 3 (steer-frames.mjs FRAME_FD says why not fd 0). Now, before any extension or tool exists, /dev/null is
	// put on fd 0, so a child that inherits stdin inherits /dev/null. A close that failed is said by code and fails open
	// (fd 0 is then a socket at EOF, never the frames); the other swap failures, and no supervisor's socket on fd 3 (a
	// runner started without the supervisor), are no frame channel, which a steered run refuses before it spends.
	if (exitKey.frames === true && exitKey.key !== null) {
		const isolated = isolateStdin();
		if (!isolated.isolated) log("steer_stdin_shared", { code: isolated.code });
		// A swap that left fd 0 unvouched for (review round 1, L5), or no supervisor's socket on fd 3 (L4): no channel, so a
		// steered run refuses before pi loads (assertSteerReady, `steer-inbox-missing`).
		frameChannel = !isolated.refuse && frameFdOpen() ? { open: () => openFrameReader(FRAME_FD), consumed: exitKey.consumed } : null;
	}
	// Issue #686: on a copying venue the worker asks for the session file's lines over stderr, signed with the same key
	// (transcript-mirror.mjs), because the file is in the sandbox until the download. Decided now, beside the key, and the
	// variable leaves this process's environment at once, as PI_EXIT_AUTH does: a nested runner or any child that read it
	// would mirror a file it was never asked to. Unset (every binding venue), nothing is started and stderr is untouched.
	const mirrorWanted = transcriptMirrorWanted(process.env, { key: exitKey.key });
	// env-internal PI_TRANSCRIPT: written by the worker into the job's closed env map, removed here once read.
	delete process.env.PI_TRANSCRIPT;
	if (mirrorWanted.problem !== null) log("transcript_mirror_off", { problem: mirrorWanted.problem });
	const transcriptMirror = mirrorWanted.on
		? createTranscriptMirror({
				// env-internal PI_SESSION_FILE, PI_JOB_ID: the worker's own per-job inputs. PI_JOB_ID is the run id the MAC
				// names, the same string the exit line and the steer ack carry.
				file: process.env.PI_SESSION_FILE,
				key: exitKey.key,
				runId: process.env.PI_JOB_ID,
				log,
			})
		: null;
	transcriptMirror?.start();
	// Issue #888: on a copying venue the activity counters ride the same signed channel (an `a` record).
	if (transcriptMirror) sendActivityRecord = (counters) => transcriptMirror.activity(counters);
	exitWriter = createExitWriter({
		key: exitKey.key,
		// env-internal PI_JOB_ID: set by the worker on the container, so the exit line can name its job.
		jobId: process.env.PI_JOB_ID,
		// Synchronously, every byte, to fd 1 (writeAllSync): the SIGTERM path exits the moment the line is written.
		// Issue #686: the transcript's last lines first, on every path (the decided line, the catch path, SIGTERM), so a
		// record is never left unwritten behind an exit line the process dies right after. Never throws (drain swallows).
		write: (line, { more = false } = {}) => {
			transcriptMirror?.drain();
			if (!more) transcriptMirror?.stop();
			writeAllSync(1, line);
		},
		exit: (code) => process.exit(code),
		// Issue #1136: a resident's stops that end its segment, named with the resident's own reason and code on whichever
		// path writes the line (resident.mjs residentExitFields). A job's line goes out as it was given.
		shape: (fields) => (residentMode ? residentExitFields(fields, { stopCause: meterStopCause }) : fields),
		// Issue #596: this container's cgroup counters, read by the writer just before each line (cgroup-usage.mjs).
		resources: () => readCgroupUsage(),
	});
	// SIGTERM is the worker's stop (the job timeout, an operator's cancel, a shutdown): `docker stop` delivers it to the
	// init process, which forwards it here. Without a handler node died at once and no genuine exit line followed, so a
	// line a tool wrote earlier was the last one in the log. Now the real line is written, with what the meter counted,
	// and the runner exits 143 well inside the stop's grace period. A line already written is not written again.
	process.on("SIGTERM", () => {
		try {
			finishMeter();
		} catch {
			// The line is written whatever the teardown did.
		}
		exitWriter.terminate({ ...liveExitFields(), ...meteredExitFields() });
	});

	// Preflight throws; the agent loop swallows. Both paths are real and cover disjoint failure sets
	// -- see INT-RUNNER-EXIT-CODE-PROTOCOL. Without this catch, a missing API key is an unhandled
	// rejection exiting Node's default 1, which the protocol defines as RETRYABLE, so the queue would
	// pay to retry a job that can never succeed.
	main()
		.then((code) => {
			stopResidentBackstop();
			process.exitCode = code;
			// Issue #1136: the decided line is out (written synchronously), and a resident's timers are not waited for. Its
			// code is the line's, which the resident shape may have changed (exitWriter.exitCode).
			if (residentMode || callEnded()) process.exit(exitWriter.exitCode());
		})
		.catch(async (error) => {
			stopResidentBackstop();
			// The meter's fields ride here too once it installed (issue #543); before that there is nothing to report.
			const thrown = classifyThrow(error);
			// The final fold first, so a stop it makes ranks this exit and its counts are on the line.
			try {
				finishMeter();
			} catch {
				// The line is written whatever the teardown did.
			}
			const stopped = meterStopAtExit() ?? activityStopAtExit();
			// The stop wins the exit reason, and the throw it outranked is named on its own line so the second cause is not
			// lost: its classified reason and the error's class, never its message (names only).
			if (stopped !== null) log("throw_after_stop", { reason: thrown.reason, error: typeof error?.name === "string" ? error.name : null });
			// The job's MCP servers, closed before the line is written: bounded (MCP_STOP_TIMEOUT_MS), and a no-op unless
			// they connected. A live stdio server's pipes would otherwise keep this process up after its exit line.
			await stopMcp().catch(() => undefined);
			closeAgent();
			const outcome = stopped ?? thrown;
			const capped = capExitMessage(outcome);
			exitWriter.writeExit({ code: capped.code, reason: capped.reason, ...costRefusalField(outcome, costRefusalWhy(), costRefusalNumbers()), message: capped.message, ...meteredExitFields(), ...activityExitFields(), ...thinkingExitFields() });
			process.exitCode = outcome.code ?? EXIT_INFRA;
			if (residentMode || callEnded()) process.exit(exitWriter.exitCode());
		});
}
