import { HOST_FAULT_CAUSES } from "./host-lost.mjs";
import { followUpOfJob } from "./follow-up.mjs";
import { FORGE_TOKEN_ENDS } from "./forge-token-end.mjs";
import { recordedRelay } from "./model-relay-record.mjs";
import { recordedCredentials } from "./job-credentials-record.mjs";
import { secretFileNameAllowed, secretFileNamesDistinct } from "./secret-file-names.mjs";
import { validLocalEvent } from "./local-event-identity.mjs";
import { CANARY_LOADS, recordedPackageCanary } from "./package-canary-record.mjs";
import { LOADED_LINE_CUT, recordedLoaded } from "./loaded-record.mjs";
import { recordedKnowledge, recordedNotes } from "./knowledge-record.mjs";
import { cleanTouch, touchScopeOf } from "./touch-state.mjs";
import { readableActor } from "./decision-actor.mjs";
import { ANSWER_ID_RE, ANSWER_RUN_RE } from "./answerer.mjs";
import { MODEL_WHY, providerFailureOf, providerRefusalOf } from "./model-failover-protocol.mjs";
import { recordedModelSelection } from "./model-selection-record.mjs";
import { FORK_THINKING_LEVELS, THINKING_SKIPPED_REASONS, forkArchiveFact, recordedFork } from "./fork-job.mjs";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import * as nodeFs from "node:fs";
import { scrubCredentials } from "./redact.mjs";
import { basename, join } from "node:path";
import { resolveBackendName } from "./backend-registry.mjs";
import { reservedInOf } from "./dollar-budget.mjs";
import { isForgeKind, targetSeparator } from "./forges.mjs";
import { folderTaskOfJob, localFolderTarget, localItemOfRecord } from "./local-item.mjs";
import { MODEL_REF_PATTERN as USAGE_ID_PATTERN } from "./model-ref.mjs";
import { modelListProblem } from "./model-ref.mjs";
import { NO_LIMIT, isNoLimit, isTurnLimit } from "./no-limit.mjs";
import { MODEL_ROLE_RE, ROLE_CHOICE_ROLES_MAX, ROLE_CLASSES } from "./model-roles.mjs";
import { isProjectId } from "./project-id.mjs";
import { HOST_CPUS_MAX, HOST_MEMORY_MAX_MIB, HOST_SLOTS_MAX, recordedJobSize } from "./job-size.mjs";
import { afterMs, waitArmed } from "./wait-for.mjs";
import { GUARANTEE_NAMES } from "./agents.mjs";
import { TRIAL_AGENTS } from "./agent-trial-record.mjs";
import { jobNeeds, parseCaps, secretProfileNeeded } from "./capabilities.mjs";
import { cronRunPrefixes, scheduledForMillis } from "./bullmq-internals.mjs";
import { EARLIER_MAX, recordedEarlier } from "./run-earlier.mjs";
import { activityKinds } from "./job-limit-rules.mjs";
import { recordedHung } from "./hung.mjs";
import { recordReasonOf } from "./record-reason.mjs";
import { recordedArtifacts } from "./artifacts-record.mjs";
import { WATCH_ID_RE } from "./watch-contract.mjs";
import { recordedWatchDecision } from "./watch-record.mjs";
import { QUESTION_CUES, QUESTION_MODES, QUESTION_WITHDRAW_MAX } from "./question-contract.mjs";
import { REQUEST_BLOCKS_MAX, REQUEST_DETAILS_MAX, REQUEST_IMAGES_MAX, REQUEST_LINKS_MAX, REQUEST_PRIORITIES, REQUEST_QUESTIONS_MAX, REQUEST_QUESTION_CHOICES_MAX } from "./request-contract.mjs";
// pi's provider key variables, the generated data-only table (issue #998: the one names a `run-secret` source may carry).
import { PROVIDER_KEY_NAMES } from "./provider-key-names.mjs";
import { DETACH_STAYED_STATES, REATTACH_LOST_REASONS } from "./endpoint-grants.mjs";
import { isModelPoolCheck, modelPoolCheckRefOf } from "./model-pool-checks.mjs";
import { FIX_DRAFT_KIND, isDraftJob, isFixDraft } from "./fix-draft-ref.mjs";
import { TASK_DRAFT_KIND, isTaskDraft } from "./task-draft-ref.mjs";
import { LOGIN_ID_RE } from "./login-choice.mjs";
import { LOGIN_WHYS, parseHow } from "./login-pins.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";
import { recordedSkillSteps } from "./skill-steps.mjs";
import { recordedMissingHelpers } from "./optional-helpers.mjs";
import { NEW_TASK_STARTED_BY, newTaskOfJob } from "./new-task-job.mjs";
import { DISPATCHER_STARTED_BY, startOfRun } from "./dispatcher-start-job.mjs";

export { EARLIER_MAX, recordedEarlier };

/** Host-authored replay lineage only, never a path or the original task text. */
export function recordedCanary(value) {
	if (!value || typeof value !== "object" || typeof value.sourceJobId !== "string" || !/^[A-Za-z0-9._:-]{1,200}$/.test(value.sourceJobId)) return null;
	// Issue #1314: a replay with a candidate sentence in the trigger's instructions. The digest names what was tried and never says it.
	if (value.instructions !== undefined) {
		if (!/^[a-f0-9]{64}$/.test(value.instructions) || !Number.isSafeInteger(value.triggerIndex) || value.triggerIndex < 0 || (value.group !== undefined && !/^[a-f0-9]{32}$/.test(value.group))) return null;
		return { sourceJobId: value.sourceJobId, instructions: value.instructions, triggerIndex: value.triggerIndex, ...(value.group !== undefined ? { group: value.group } : {}), ...(["none", "same", "other", "unknown"].includes(value.asked) ? { asked: value.asked } : {}) };
	}
	if (typeof value.role !== "string" || !MODEL_ROLE_RE.test(value.role) || value.role === "inherit" || modelListProblem([value.candidate]) !== null) return null;
	return { sourceJobId: value.sourceJobId, role: value.role, candidate: value.candidate };
}

/**
 * Durable per-run history.
 *
 * The PURE HELPERS are total functions over their arguments -- no filesystem, no clock, no
 * `process.env`, no randomness -- so the record shape and the filename/telemetry parsing are testable
 * without a container, a queue, or a disk: `sanitizeJobId`, `parseExitTurns`, `parseExitTokens`,
 * `parseExitSession`, `parseExitUsage`, `parseExitResources`, `buildRecord`.
 *
 * The I/O factories -- `makeLogSink`, `makeRecordWriter`, `makeFindPreviousRun`, `makeLogReaper` --
 * each inject their own `fs` (and, for the reaper, their own clock via `now`), so they too are testable
 * with a fake and no disk. `makeLogSink` streams a job's raw output to a per-job `.log` and recovers the
 * turn count from a bounded tail; `makeRecordWriter` serialises a finished run to a JSON sidecar;
 * `makeFindPreviousRun` reads a scheduler's most recent prior sidecar back; `makeLogReaper` sweeps aged
 * `.log`/`.json` files at boot and on the retention timer (issue #292), and the writer's leftover temporary files.
 */

/**
 * Turn an arbitrary job id into a single legal filename segment.
 *
 * BullMQ scheduled ids are `repeat:<schedulerId>:<millis>`; a colon is an illegal NTFS filename
 * character, so writing `<id>.json` verbatim throws on Windows. A strict allowlist (letters, digits,
 * dot, underscore, hyphen) is the safe subset across Windows and POSIX; everything else collapses to
 * `_`. A nullish or empty id yields a fixed sentinel so a downstream writer still produces a file
 * rather than silently dropping the record.
 */
export function sanitizeJobId(id) {
	if (id === null || id === undefined) return "unknown-job";
	const s = String(id);
	if (s === "") return "unknown-job";
	return s.replace(/[^A-Za-z0-9._-]/g, "_");
}

/**
 * Parse one line of the buffered tail as a runner-emitted JSON line, or `null` for noise -- repairing
 * the GLUED case (issue #224, OQ-003).
 *
 * The hazard: the runner's writes used to be newline-terminated but not newline-delimited, so a
 * partial write from anything sharing the container's stdout (a subprocess that never flushed its
 * trailing newline) lands as `<stray bytes><runner line>` in ONE line. A plain JSON.parse skips it,
 * and because every parseExit* scan walks backwards past what does not parse, one un-newlined byte
 * used to lose turns, tokens, usage, session and context at once -- or worse, hand the scan to a
 * forged exit line placed earlier.
 *
 * The repair re-anchors on `{"event":"`, which is collision-free by construction: `event` is the
 * first key both runner writers serialise, and JSON.stringify escapes every quote inside a string
 * value, so these raw bytes cannot occur INSIDE a runner line -- only where one starts. Suffixes are
 * tried left to right, so the leftmost complete object wins: a suffix beginning inside the stray
 * bytes cannot parse to the line's end (nothing can close a JSON container after bytes the runner
 * appended later, and the runner's own quotes terminate any string opened before them), so the first
 * success is the glued runner object itself -- and this left-to-right scan, not just the quote
 * escaping, is what keeps a would-be inner `{"event":"` from being chosen over the outer one.
 * A line whose HEAD the capped tail sliced off is handled correctly either way: if the cut fell in a
 * glued line's stray PREFIX the anchor survives and the genuine object is still repaired, and if it
 * fell in or past the anchor no `{"event":"` survives and the line is skipped. A line truncated at the
 * END (a mid-write death) has no complete object and is skipped too. A fragment is never MISREAD as a
 * value: a broken one does not parse and an anchorless one is not repaired.
 *
 * NEVER throws, like `decisiveExitLine`, the one caller every scanner goes through.
 */
function parseTailLine(line) {
	try {
		return JSON.parse(line);
	} catch {
		// docker/agent noise, a truncated line, or a glued one -- try the repair before giving up.
	}
	let from = line.indexOf('{"event":"', 1);
	while (from !== -1) {
		try {
			return JSON.parse(line.slice(from));
		} catch {
			from = line.indexOf('{"event":"', from + 1);
		}
	}
	return null;
}

/** The signed marker the image's supervisor puts on every exit line it writes (image/runner/src/supervise.mjs). */
export const EXIT_BY_SUPERVISOR = "supervisor";

/**
 * THE exit line every `parseExit*` scanner reads (issue #596), parsed, or null when `text` holds none: "the decisive
 * exit line" everywhere in this file and in the specs means this function's pick, never simply the last line. One
 * picker, so the scanners cannot disagree about which line decided the run.
 *
 * Normally the LAST `exit` event, found from the end with `parseTailLine`'s glue repair. One exception: a line the
 * image's supervisor wrote (`by: "supervisor"`) when an EARLIER exit line exists that is not the supervisor's. That
 * order means the runner wrote its own line and was killed afterwards (a tool can SIGKILL it after its decided line, and
 * so can the kernel), and the supervisor then reported the death. The runner's line is the run's real outcome, with the
 * tokens, usage and session the supervisor never has, so it decides, and the supervisor's line is ignored by every
 * scanner: the run reads exactly as it did before the supervisor existed (its container exit `137` still retries).
 * Read the other way round, the supervisor's `oom-killed` would turn a finished run into a stopped one, its tokens lost
 * from the daily cap and its dollars settled at the floor.
 *
 * With a key the text is `authenticExitLines`' output, so both lines are signed and `by` is inside the MAC. Without
 * one nothing here is trusted anyway: a tool that writes a `by: "supervisor"` line after the runner's only makes the
 * runner's line decide, which it could have arranged by writing nothing. NEVER throws.
 */
function decisiveExitLine(text) {
	if (typeof text !== "string") return null;
	const lines = text.split("\n");
	let last = null;
	for (let i = lines.length - 1; i >= 0; i--) {
		const line = lines[i].trim();
		if (line === "") continue;
		const parsed = parseTailLine(line);
		if (parsed?.event !== "exit") continue;
		if (parsed?.by !== EXIT_BY_SUPERVISOR) return parsed;
		// The supervisor's line: it decides only if nothing the runner wrote comes before it.
		if (last === null) last = parsed;
	}
	return last;
}

/** File-result receipt. Only the log sink's authenticated branch may hand this to the collector. */
export function parseExitAnswerDraftDigest(text) {
	const line = decisiveExitLine(text);
	return line?.code === 0 && /^[a-f0-9]{64}$/.test(line?.answerDraftDigest ?? "") ? line.answerDraftDigest : null;
}

/**
 * Issue #1240: the digest of a council's votes (`/outbox/council.json`), off the decisive exit line whatever its code: a
 * council a person stopped (143) or its cap ended (2) keeps the votes it had. Only the log sink's authenticated branch may
 * hand it on, and the worker reads the file only when its bytes match.
 */
export function parseExitCouncilDigest(text) {
	const line = decisiveExitLine(text);
	return /^[a-f0-9]{64}$/.test(line?.councilDigest ?? "") ? line.councilDigest : null;
}

export function parseExitQuestionRefDigest(text) {
	const line = decisiveExitLine(text);
	return line?.code === 0 && line.reason === "awaiting-input" && /^[a-f0-9]{64}$/.test(line?.questionRefDigest ?? "") ? line.questionRefDigest : null;
}

/**
 * Issue #917: the digest of the question file a completed run wrote (`question.json`, its ask and its withdrawals), or
 * null. Only the log sink's authenticated branch may hand it on; the worker reads the file only when this matches it.
 */
export function parseExitAskDigest(text) {
	const line = decisiveExitLine(text);
	return line?.code === 0 && /^[a-f0-9]{64}$/.test(line?.askDigest ?? "") ? line.askDigest : null;
}
/**
 * Issue #1238: the digest of the file a parked approval wrote (`approval.json`, its summary and request fields), or null.
 * Only on a completed `awaiting-approval` line, and only the log sink's authenticated branch may hand it on; the worker
 * reads the file only when this matches it.
 */
export function parseExitApprovalDigest(text) {
	const line = decisiveExitLine(text);
	return line?.code === 0 && line.reason === "awaiting-approval" && /^[a-f0-9]{64}$/.test(line?.approvalDigest ?? "") ? line.approvalDigest : null;
}
/** Issue #1568: the digest of the file a completed run wrote its task's finish line in (`done-means.json`), or null, on `parseExitAskDigest`'s terms. */
export function parseExitDoneMeansDigest(text) {
	const line = decisiveExitLine(text);
	return line?.code === 0 && /^[a-f0-9]{64}$/.test(line?.doneMeansDigest ?? "") ? line.doneMeansDigest : null;
}

/** Issue #1581: the digest of the file a completed test of main said its result in (`main-verdict.json`), or null, on the same terms. */
export function parseExitMainVerdictDigest(text) {
	const line = decisiveExitLine(text);
	return line?.code === 0 && /^[a-f0-9]{64}$/.test(line?.mainVerdictDigest ?? "") ? line.mainVerdictDigest : null;
}
/**
 * Issue #789: a workflow step's wait file digest, off the decisive exit line: a hex sha256 the runner wrote beside the
 * file its dispatcher_wait tool kept, or null. The caller reads it only off a verified signed line.
 */
export function parseExitWaitDigest(text) {
	const line = decisiveExitLine(text);
	return /^[a-f0-9]{64}$/.test(line?.waitDigest ?? "") ? line.waitDigest : null;
}


/**
 * Recover the agent's turn count from buffered container stdout, or `null` if it is not reported.
 *
 * The stream interleaves docker/agent noise and other JSON events (`pi_auto_retry`) with the runner's
 * own lines. Only the decided-outcome exit line carries `turns` (`image/runner/run-job.mjs:431`); the
 * catch-path exit line (`:446`) omits it. The decided line's `retryTurns` (issue #449, pi's own
 * auto-retry turns, which the turn budget does not count) is not recovered here: it is diagnostic, read
 * from the container log, and the record's `turns` stays the budgeted count. Return the turns of the
 * decisive exit line (`decisiveExitLine`, which repairs a glued line on the way through `parseTailLine`)
 * when it reports an integer count.
 *
 * This is read-only telemetry: it MUST NEVER throw and MUST NOT feed exit-code or retry
 * classification -- that is the container exit code's job (INT-RUNNER-EXIT-CODE-PROTOCOL). Every parse
 * is guarded; a truncated or non-JSON line is skipped. The one exit-line field that reaches the
 * terminal outcome at all is `parseExitReason`'s, and it cannot move a job between retry classes: the
 * container exit code alone decides the class, and that parsed reason only picks a label INSIDE exit 2.
 */
export function parseExitTurns(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	return Number.isInteger(parsed?.turns) ? parsed.turns : null;
}

/**
 * The runner's exit-2 reasons the worker names in the record and the status comment (issue #437). CLOSED
 * and EXPORTED because three lookups key off it and each would fail quietly on a member it lacks: the
 * processor comments `TERMINAL_COMMENTS[reason]` (a missing row posts `undefined`), start.mjs builds
 * `HOOK_POLICY_REASONS` by spreading this set (so a member cannot be left unpaged), and parseExitReason
 * below admits nothing else. A test requires a TERMINAL_COMMENTS row per member. The runner writes the
 * literal in `image/runner/src/outcome.mjs`, which the shipped worker cannot import, so a test reads that
 * source and requires every member here to appear there verbatim.
 *
 * The last four are the policy stops of issues #501 (a per-job dollar cap) and #502 (an allowed-model list):
 * `cost-cap` and `model-not-allowed` when the runner's pre-call guard stopped a call, and
 * `cost-cap-unenforceable` and `model-policy-unenforceable` when the runner refused, before any call, a policy
 * it could not enforce before a call. The two refusals are live from the first image that knows the variables.
 * `cost-cap` is live from the image that declares `costCap`, whose runner carries the cost guard, and
 * `model-not-allowed` from the image that declares `modelPolicy`, whose runner carries the model guard.
 * `subscription-allowance` (issue #1008) is the third stop: the job's list-price allowance for subscription calls
 * (`run.maxSubscriptionUsd`) was used up, live from the image that declares `subscriptionAllowance`; an allowance such
 * an image cannot apply is refused as `cost-cap-unenforceable`.
 *
 * Then the runner's exit-2 refusals of a job's MCP servers (`MCP_RUNNER_REASONS`), each before the prompt. They read as
 * `runner-policy` until they were named here, which hid an operator's fix (a server that answers 401, a command the
 * image lacks) behind budget wording. `mcp-config-invalid` is also the pickup's FREE refusal of an overlay mcp.json it
 * cannot read whole; that one returns `budgetReserved: false` and pages nobody, as the free `model-not-allowed` does.
 * Live from the first image that declares `mcp`: an image built before the worker named them prints the same line.
 */
export const MCP_RUNNER_REASONS = Object.freeze(["mcp-unavailable", "mcp-config-invalid", "mcp-config-mismatch", "mcp-secret-missing", "mcp-command-missing", "mcp-shadowed"]);
export const ANSWER_DRAFT_RUNNER_REASONS = Object.freeze(["answer-draft-refused"]);
/** The runner's exit-2 refusal of a task draft whose input it does not read (issue #1358), before any call. */
export const TASK_DRAFT_RUNNER_REASONS = Object.freeze(["task-draft-invalid"]);
/** The same of a drafted fix (issue #1314). */
export const FIX_DRAFT_RUNNER_REASONS = Object.freeze(["fix-draft-invalid"]);
/**
 * The runner's exit-2 refusals of a council (issue #1240), each before any call: its input or a member's model could not be
 * used, and a cap that has no room for one vote of one member, which the worker records as `cap-reached`.
 */
export const COUNCIL_RUNNER_REASONS = Object.freeze(["council-refused", "council-over-cap"]);
/**
 * The runner's exit-2 refusals of a job armed with `run.awaitInput` (issue #625), each before the prompt: another
 * extension registers the tool a parked run ends on (`await-input-shadowed`), or the job has no session file to park
 * a transcript in (`await-input-without-session`, a worker regression, since the worker arms the flag only beside
 * `run.resume` and refuses that with no store). Named for MCP_RUNNER_REASONS' reason: the operator's fix is not a budget.
 */
export const AWAIT_INPUT_RUNNER_REASONS = Object.freeze(["await-input-shadowed", "await-input-without-session"]);
/**
 * The runner's exit-2 refusal of a job armed with `run.progress` (issue #644), before the prompt: another extension
 * registers `report_progress`, the job tool whose calls the worker reads as phases. Named for MCP_RUNNER_REASONS' reason.
 */
export const PROGRESS_RUNNER_REASONS = Object.freeze(["report-progress-shadowed"]);
/** The same of a job armed with `run.proposeNotes` (issue #1317): another extension registers `note_propose`. */
export const NOTES_RUNNER_REASONS = Object.freeze(["note-propose-shadowed"]);
/**
 * The runner's exit-2 refusal of a job whose `run.excludeExtensionTools` names a tool no staged package or overlay extension registered (issue #800), before the prompt, on a job
 * the worker marked strict. Named for MCP_RUNNER_REASONS' reason: the operator's fix is a name, a stage or the extension, and not a budget.
 */
export const EXCLUDE_RUNNER_REASONS = Object.freeze(["exclude-tool-not-loaded"]);
/**
 * The runner's exit-2 refusals of a job armed with `run.steer` (issue #646), before the prompt: PI_STEER is set but
 * `/inbox` is not a readable directory (`steer-inbox-missing`), or no exit key arrived to sign the delivery acks with
 * (`steer-no-exit-key`). Both are a worker regression or a hand-run container, since the worker arms steering only
 * with the mount and a key; named for MCP_RUNNER_REASONS' reason, the operator's fix is not a budget.
 */
export const STEER_RUNNER_REASONS = Object.freeze(["steer-inbox-missing", "steer-no-exit-key"]);
/**
 * The runner's exit-2 stops of an idle or stalled job (issue #888, image/runner/src/activity.mjs): too little happened for the
 * idle limit, or the agent took no step for the stall limit. Named for MCP_RUNNER_REASONS' reason: the operator's fix is a
 * limit or the command the job waited on, not a budget.
 */
export const ACTIVITY_RUNNER_REASONS = Object.freeze(["idle", "stalled"]);
/**
 * `model-relay-refused` (issue #1311) is the stop of a run whose call the host's model relay would not pass on (outcome.mjs
 * relayRefusal), named here because neither the provider's key nor a budget is its cause.
 *
 * `provider-stop-refusal` (issue #950) is the runner's exit-2 stop of a run whose provider ended the reply with an explicit
 * refusal (image/runner/src/outcome.mjs providerStopRefused). It is named in the set itself, beside `provider-auth-refused`,
 * because the operator's fix is the request or the model, not a budget, and a retry would likely meet the same refusal.
 */
/**
 * Issue #1778: a run whose agent said it was done after a tool it asked for was refused. pi never ends so: a tool it may not use is not there. Antigravity reports success and
 * exits with 0, so its own word is not taken. A determinate stop: the same task would meet the same refusal.
 */
export const AGENT_TOOL_REFUSED = "agent-tool-refused";
/** Every stop of a run with an agent other than pi that would come again (issue #1843, `agentOutcome` in the image). One worth another try ends as any failed container does. */
export const AGENT_RUNNER_REASONS = Object.freeze([AGENT_TOOL_REFUSED, "agent-did-nothing", "agent-stopped", "agent-tools-lost", "agent-signed-out", "agent-model-unknown"]);
/** The tools of the agents other than pi, as each names its own (Antigravity 1.6.5), which is what `refusedTools` may hold. Anything else is `other`, so no name a model or a server chose is kept. */
export const AGENT_TOOL_NAMES = Object.freeze(["ask_question", "call_mcp_tool", "define_subagent", "edit_file", "invoke_subagent", "list_resources", "manage_subagents", "manage_task", "read_file", "read_resource", "run_command", "run_workflow", "schedule", "search_web", "send_message", "swarm", "update_steps", "write_file"]);
export const OTHER_AGENT_TOOL = "other";
export const RUNNER_POLICY_REASONS = new Set(["secret-files-unusable", "provider-auth-refused", "provider-stop-refusal", "model-relay-refused", "model-pool-check-refused", "cost-cap", "model-not-allowed", "subscription-allowance", "model-roles-invalid", "model-roles-shadowed", "cost-cap-unenforceable", "model-policy-unenforceable", ...MCP_RUNNER_REASONS, ...EXCLUDE_RUNNER_REASONS, ...ANSWER_DRAFT_RUNNER_REASONS, ...COUNCIL_RUNNER_REASONS, ...TASK_DRAFT_RUNNER_REASONS, ...FIX_DRAFT_RUNNER_REASONS, ...AWAIT_INPUT_RUNNER_REASONS, ...PROGRESS_RUNNER_REASONS, ...NOTES_RUNNER_REASONS, ...STEER_RUNNER_REASONS, ...ACTIVITY_RUNNER_REASONS, ...AGENT_RUNNER_REASONS, "question-group-refused", "question-group-unanswered", "approval-config-invalid", "approval-without-session", "approval-shadowed", "approval-decision-invalid"]);

/**
 * The runner's reasons that ride a COMPLETED exit (`code: 0`) and that the worker acts on, closed (issue #625). One so
 * far: `awaiting-input`, a run that asked a person a question and ended so the next run resumes with the answer. Every
 * other exit-0 reason (`stop`, `length`, `command-completed`, `tool-terminated`) is still dropped, as before.
 *
 * Read for the same bounded reason RUNNER_POLICY_REASONS is: it cannot change the retry class. The processor consults it
 * only inside its exit-0 branch, so the worst a forged line can do on a real exit 0 is mark a completed run parked: the
 * worker then posts one fixed sentence and writes a marker beside a transcript the job already promoted.
 */
export const RUNNER_COMPLETED_REASONS = new Set(["awaiting-input", "awaiting-approval"]);

/**
 * The reason off the decisive exit line (`decisiveExitLine`), or `null`: a member of `RUNNER_POLICY_REASONS`
 * and only when that same line says `code: 2`, or a member of `RUNNER_COMPLETED_REASONS` and only when it says
 * `code: 0` (issue #625). Read off the same line as `parseExitTurns`, and NEVER throws.
 *
 * Why this may reach the outcome when its five siblings may not: it cannot change the retry class. The
 * processor consults it only inside its container-exit-2 branch, so a container that exits 1 while
 * printing `{"event":"exit","code":2,"reason":"provider-auth-refused"}` is still InfraRetry, and the
 * worst a forged line can do on a real exit 2 is swap one not-retried label for another from a closed
 * set. The `code === 2` check on the line itself is what keeps a stale or mismatched line (a runner
 * that said 1 in its own words) from naming the outcome. Only the decisive exit line counts, because any
 * other in the tail is not the one the runner exited on. A fixed enum, so the PII-free record stays so.
 */
export function parseExitReason(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	if (parsed?.code === 0 && RUNNER_COMPLETED_REASONS.has(parsed?.reason)) return parsed.reason;
	return parsed?.code === 2 && RUNNER_POLICY_REASONS.has(parsed?.reason) ? parsed.reason : null;
}

/** Issue #1778: the tools an agent was refused, off the line that ended its run for it: this build's own names, each once, in its order. Null on every other line. */
export function parseExitRefusedTools(text) {
	const line = decisiveExitLine(text);
	return line?.code === 2 && line?.reason === AGENT_TOOL_REFUSED ? recordedRefusedTools(line.refusedTools) : null;
}

/** Only authenticated runner metadata, never the model's summary. The worker still checks the declared action. */
export function parseExitApproval(text) {
	const line = decisiveExitLine(text);
	const value = line?.approval;
	if (line?.code !== 0 || line.reason !== "awaiting-approval" || !value || typeof value.action !== "string" || !/^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/.test(value.action) || value.action.length > 80 || typeof value.toolCallId !== "string" || !/^[A-Za-z0-9_.:|/-]{1,256}$/.test(value.toolCallId)) return null;
	return { action: value.action, toolCallId: value.toolCallId };
}

/** The audit contains host-validated identifiers only; rebuild it so tool arguments cannot add text. */
/**
 * Issue #917 (INT-RUN-HISTORY-FILE-CONTRACT): the question a run asked, answered or continued, as the record carries it,
 * REBUILT here: the record's id (a 64-hex digest of the item, flow and key, never the key itself, which a model chose),
 * its generation, the run's role, the mode and the cue, each a closed word or an integer, so the record stays PII-free by
 * construction. Null for anything else. The console reads the question's state from the store by this id, never from
 * the run's outcome.
 */
export function questionRecordOf(value) {
	if (!value || typeof value !== "object" || !/^[0-9a-f]{64}$/.test(value.id ?? "") || !Number.isSafeInteger(value.generation) || value.generation < 1 || !["ask", "answer", "continue"].includes(value.role) || !QUESTION_MODES.includes(value.mode) || !QUESTION_CUES.includes(value.cue)) return null;
	return { id: value.id, generation: value.generation, role: value.role, mode: value.mode, cue: value.cue, ...(value.by === "council" ? { by: "council" } : {}) };
}

/** Issue #917: the ids of the questions a completed run withdrew, distinct 64-hex digests, at most eight; null for none. */
export function questionsWithdrawnOf(value) {
	if (!Array.isArray(value) || value.length === 0 || value.length > QUESTION_WITHDRAW_MAX || value.some((id) => typeof id !== "string" || !/^[0-9a-f]{64}$/.test(id)) || new Set(value).size !== value.length) return null;
	return [...value];
}

/**
 * Issue #1238 (INT-RUN-HISTORY-FILE-CONTRACT): the record's whole share of the request a run parked with, REBUILT here:
 * its priority (a closed word) and how many blocks, choices, details and links it carried (integers within the request
 * contract's bounds), and how many images it shows where it shows any (issue #1405; a record without the field says
 * nothing of them, so a run of an older worker reads as it did), and how many questions a set asked together (issue #1566, on
 * the same terms). No text, no key, no name, no address: what the agent
 * wrote stays in the request's private state. Null for a request without fields, and for anything outside the shape.
 */
export function requestRecordOf(value) {
	const count = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
	if (!value || typeof value !== "object" || !REQUEST_PRIORITIES.includes(value.priority) || !count(value.blocks, REQUEST_BLOCKS_MAX) || !count(value.choices, REQUEST_QUESTION_CHOICES_MAX) || !count(value.details, REQUEST_DETAILS_MAX) || !count(value.links, REQUEST_LINKS_MAX) || (value.images !== undefined && (!count(value.images, REQUEST_IMAGES_MAX) || value.images === 0)) || (value.questions !== undefined && (!count(value.questions, REQUEST_QUESTIONS_MAX) || value.questions === 0))) return null;
	return { priority: value.priority, blocks: value.blocks, choices: value.choices, details: value.details, links: value.links, ...(value.images !== undefined ? { images: value.images } : {}), ...(value.questions !== undefined ? { questions: value.questions } : {}) };
}

export function approvalRecordOf(value) {
	if (!value || !/^[0-9a-f]{64}$/.test(value.requestId ?? "") || typeof value.action !== "string" || !/^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/.test(value.action) || value.action.length > 80) return null;
	if (value.decision !== undefined && (!["approved", "declined", "question"].includes(value.decision) || !readableActor(value.actorKind, value.actorId) || !/^(?:[0-9a-f]{64}|expiry|revocation)$/.test(value.actorId ?? "") || !Number.isSafeInteger(value.decidedAt) || value.decidedAt < 0)) return null;
	return { requestId: value.requestId, action: value.action, ...(value.decision !== undefined ? { decision: value.decision, actorKind: value.actorKind, actorId: value.actorId, decidedAt: value.decidedAt } : {}) };
}

/**
 * The cost guard's refusal rules a `cost-cap` exit line may name as its `why` (issue #507): the runner's
 * `COST_REFUSALS` (`image/runner/src/outcome.mjs`), restated because the shipped worker cannot import the runner, and
 * pinned to it by a test that reads that source. CLOSED, because the value reaches the PII-free record.
 */
export const COST_CAP_WHYS = Object.freeze(["unboundable", "external", "over-cap", "final-payload", "turn"]);

/**
 * The `why` off the decisive exit line (`decisiveExitLine`), or `null`: a member of `COST_CAP_WHYS`, and only when that
 * same line says `code: 2` and `reason: "cost-cap"`. Read off the same line as `parseExitReason`, and NEVER throws.
 *
 * The line is container-written, so nothing it carries is trusted as text: a value outside the closed set is null,
 * never a string copied through. It feeds no classification. The processor reads it only in its exit-2 branch, and
 * only beside a `cost-cap` reason, where it becomes the record's `why`: the worst a forged line can do is name the
 * wrong rule.
 */
/**
 * Bounded refusal diagnostics: hashes and closed reasons only, never agent-authored names. `subscription-child-unsupported`
 * (issue #946): a child on a subscription the runner could not run inside itself, refused before it started.
 */
export const MODEL_ROLE_REFUSAL_REASONS = Object.freeze(["unknown-role", "model-not-allowed", "unknown-agent", "invalid-arguments", "aborted", "subscription-child-unsupported"]);
export function modelRolesTelemetryOf(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.refusals) || value.refusals.length > 8) return null;
	const refusals = [];
	for (const row of value.refusals) {
		if (row === null || typeof row !== "object" || typeof row.agentHash !== "string" || !/^[a-f0-9]{64}$/.test(row.agentHash) || !MODEL_ROLE_REFUSAL_REASONS.includes(row.reason)) return null;
		refusals.push({ agentHash: row.agentHash, reason: row.reason });
	}
	return { refusals };
}
/**
 * The logins a run was started on (issue #1605), `[{ provider, id, why, how? }]`: the ids, who chose each (`LOGIN_WHYS`) and, where it was one of several, by what and why each other was passed over (issue #1778, `parseHow`), rebuilt. An id
 * names a login in a host's own file; its name, its plan and its account are never here. Null for anything else.
 */
export function recordedLogins(value) {
	if (!Array.isArray(value) || value.length === 0 || value.length > SUBSCRIPTION_ROUTE_PROVIDERS.length) return null;
	const out = [];
	for (const row of value) {
		if (row === null || typeof row !== "object" || !SUBSCRIPTION_ROUTE_PROVIDERS.includes(row.provider) || typeof row.id !== "string" || !LOGIN_ID_RE.test(row.id) || !LOGIN_WHYS.includes(row.why)) return null;
		if (out.some((one) => one.provider === row.provider)) return null;
		// One nobody can read is left out, and the login stays: who paid matters more than why.
		const how = parseHow(row.how);
		out.push({ provider: row.provider, id: row.id, why: row.why, ...(how === null ? {} : { how }) });
	}
	return out;
}

/** How a run's part of a plan's credit was settled: by its meter, whole because the cost was not known, or given back whole. */
export const PLAN_CREDIT_BASES = Object.freeze(["metered", "floor", "refunded"]);
/**
 * What a run took of the credit that comes with its login's plan (issue #1606, `REQ-PLAN-CREDIT`), rebuilt: the login, the credit's cycle by
 * its first and its last instant, what was set aside and what it was settled at, in micro-dollars. This money is in no other field: `dollars`
 * is absent of such a run, since the credit is no window's, and its `tokens.cost` is what the meter counted. Null for anything else.
 */
export function recordedPlanCredit(value) {
	if (value === null || typeof value !== "object" || typeof value.login !== "string" || !LOGIN_ID_RE.test(value.login) || !PLAN_CREDIT_BASES.includes(value.basis)) return null;
	const { login, start, end, reservedMicros, settledMicros, basis } = value;
	if (![start, end, reservedMicros, settledMicros].every((n) => Number.isSafeInteger(n) && n >= 0) || end <= start) return null;
	return { login, start, end, reservedMicros, settledMicros, basis };
}

/**
 * Issue #1233: which candidate each model role took on the host that ran the job (`resolveRoleCandidates`, issue #1193),
 * REBUILT, never copied: `main` the job's own model (`provider/model`, the requested role's pick or the model it named,
 * null when neither), `cls` the billing class that model settled on (`ROLE_CLASSES`, null with no main), `chosen` each
 * role's `provider/model`, and `omitted` the roles this job left out (none of their candidates was held in its class).
 * Ids and closed words only, so it is a fact an operator, a viewer and an agent all read. Null for anything else.
 */
export function roleChoiceOf(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const { main, cls, chosen, omitted } = value;
	if (main !== null && (typeof main !== "string" || modelListProblem([main]) !== null)) return null;
	if (cls !== null && !ROLE_CLASSES.includes(cls)) return null;
	if ((main === null) !== (cls === null)) return null;
	if (chosen === null || typeof chosen !== "object" || Array.isArray(chosen) || !Array.isArray(omitted)) return null;
	const roles = Object.entries(chosen);
	if (roles.length + omitted.length > ROLE_CHOICE_ROLES_MAX) return null;
	const out = {};
	for (const [role, ref] of roles) {
		if (!MODEL_ROLE_RE.test(role) || typeof ref !== "string" || modelListProblem([ref]) !== null) return null;
		Object.defineProperty(out, role, { value: ref, enumerable: true });
	}
	const left = [];
	for (const role of omitted) {
		if (typeof role !== "string" || !MODEL_ROLE_RE.test(role) || Object.hasOwn(out, role) || left.includes(role)) return null;
		left.push(role);
	}
	return { main, cls, chosen: out, omitted: left };
}

export function parseExitModelRoles(text) {
	return modelRolesTelemetryOf(decisiveExitLine(text)?.modelRoles);
}

export function parseExitProviderFailure(text) {
	const parsed = decisiveExitLine(text);
	return parsed?.code === 1 ? providerFailureOf(parsed.providerFailure) : null;
}

/** The exit line's `providerRefusal` (issue #1606), beside the two exits it may ride: a provider's error and a refused credential. */
export function parseExitProviderRefusal(text) {
	const parsed = decisiveExitLine(text);
	return (parsed?.code === 1 && parsed.reason === "error") || (parsed?.code === 2 && parsed.reason === "provider-auth-refused") ? providerRefusalOf(parsed.providerRefusal) : null;
}

/** The exit line's `refusedCalls` (issue #1606), on the same two exits: how many of the run's calls the provider refused whole, or null from an image before it. */
export function parseExitRefusedCalls(text) {
	const parsed = decisiveExitLine(text);
	const said = (parsed?.code === 1 && parsed.reason === "error") || (parsed?.code === 2 && parsed.reason === "provider-auth-refused") ? parsed.refusedCalls : null;
	return Number.isSafeInteger(said) && said >= 0 ? said : null;
}

/**
 * The most characters a record's `providerMessage` holds (issue #1106, INT-RUN-HISTORY-FILE-CONTRACT): enough for a
 * provider's own sentence and the start of its body, and a small part of the exit line's message (1700 at most, image
 * outcome.mjs `EXIT_MESSAGE_MAX_CHARS`), so a long HTML error page does not swell every copy of the record.
 */
export const PROVIDER_MESSAGE_MAX_CHARS = 500;

/**
 * The exit line's `message` for a provider error the runner reported (issue #1106), or null: only beside `code: 2` and
 * `reason: "provider-auth-refused"` (a refused credential) or `code: 1` and `reason: "error"` (a provider's error after
 * pi's own retries, a used-up quota or budget among them), the two rows that copy pi's terminal error message onto the
 * line. Read off the decisive line, and by the sink only off a signed one, so a job's own printout cannot fill it. Never
 * `provider-stop-refusal` (issue #950), whose line carries no message, or any other row. Raw: `providerMessageOf`
 * removes the job's secrets and bounds it before it goes anywhere. NEVER throws.
 */
export function parseExitProviderMessage(text) {
	const parsed = decisiveExitLine(text);
	const provider = (parsed?.code === 2 && parsed.reason === "provider-auth-refused") || (parsed?.code === 1 && parsed.reason === "error");
	return provider && typeof parsed.message === "string" && parsed.message !== "" ? parsed.message : null;
}

// The runner's own cut of a long message (image outcome.mjs `capExitMessage`, exit-line.mjs): kept text, then this marker.
const RUNNER_CUT_MARKER = /\.\.\. \[truncated \d+ chars\]$/;

/**
 * A provider error's message as the record and the worker log keep it (issue #1106), or null for none: every secret
 * value this attempt held taken out by the job's own redactor (`redact`, run-container.mjs over its retained secrets),
 * then cut to PROVIDER_MESSAGE_MAX_CHARS on whole code points with the runner's marker. The redactor runs on the whole
 * message before the cut, so a value is never split by this cut. The runner may already have cut it, inside the
 * container, where nothing knows the secrets: what it kept can end partway through a value, so that end goes through
 * `redactEnd` (redact-secrets.mjs `redactCutEnd`) first. Pure; never throws for a string.
 */
export function providerMessageOf(message, { redact, redactEnd = (text) => text } = {}) {
	if (typeof message !== "string" || message === "" || typeof redact !== "function") return null;
	const cut = RUNNER_CUT_MARKER.exec(message);
	const safe = String(redact(cut ? `${redactEnd(message.slice(0, cut.index))}${cut[0]}` : message));
	const chars = Array.from(safe);
	if (chars.length <= PROVIDER_MESSAGE_MAX_CHARS) return safe === "" ? null : safe;
	// The marker for the whole length is at least as long as the one finally written, so the result stays in bound.
	const keep = PROVIDER_MESSAGE_MAX_CHARS - `... [truncated ${chars.length} chars]`.length;
	return `${chars.slice(0, keep).join("")}... [truncated ${chars.length - keep} chars]`;
}

/** A record's `providerMessage` kept: a non-empty string of at most PROVIDER_MESSAGE_MAX_CHARS characters, else null. */
export function recordedProviderMessage(value) {
	return typeof value === "string" && value !== "" && Array.from(value).length <= PROVIDER_MESSAGE_MAX_CHARS ? value : null;
}

export function parseExitReplaySafe(text) {
	const parsed = decisiveExitLine(text);
	return typeof parsed?.replaySafe === "boolean" ? parsed.replaySafe : null;
}

export function parseExitToolsStarted(text) {
	const parsed = decisiveExitLine(text);
	return typeof parsed?.toolsStarted === "boolean" ? parsed.toolsStarted : null;
}

export function parseExitWhy(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	return parsed?.code === 2 && parsed?.reason === "cost-cap" && COST_CAP_WHYS.includes(parsed?.why) ? parsed.why : null;
}

/**
 * The numbers a `costRefusal` holds (issue #985): the runner's `COST_REFUSAL_NUMBERS` (`image/runner/src/outcome.mjs`),
 * restated because the shipped worker cannot import the runner, and pinned to it by a test that reads that source. What
 * the job had spent, what other calls held in flight, the spend outside the refusing guard and the refused call's bound,
 * each whole micro-dollars.
 */
export const COST_REFUSAL_KEYS = Object.freeze(["spentMicros", "inflightMicros", "externalMicros", "boundMicros"]);

/**
 * A `costRefusal` rebuilt: the four COST_REFUSAL_KEYS, each a safe integer at least 0, as a fresh literal in that order,
 * or null on ANY violation (a missing key, a string, a fraction, a negative); a key it does not name is dropped. The one
 * rule the exit line's parse and the record's builder both apply.
 */
export function costRefusalOf(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	if (!COST_REFUSAL_KEYS.every((key) => Number.isSafeInteger(value[key]) && value[key] >= 0)) return null;
	return Object.fromEntries(COST_REFUSAL_KEYS.map((key) => [key, value[key]]));
}

/**
 * The first cost refusal's numbers off the decisive exit line (issue #985), or `null`: only beside a `why` that
 * parseExitWhy keeps (a member of COST_CAP_WHYS on a `cost-cap` line that said code 2), rebuilt by costRefusalOf. NEVER
 * throws. Container-written, so numbers only, and it feeds no classification: the processor records it beside `why`.
 */
export function parseExitCostRefusal(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	return parsed?.code === 2 && parsed?.reason === "cost-cap" && COST_CAP_WHYS.includes(parsed?.why) ? costRefusalOf(parsed?.costRefusal) : null;
}

/**
 * The decisive exit line's own `code` (`decisiveExitLine`), an integer, or `null` (issue #501, PR #542's review round
 * 3). Read off the same line as its siblings, and NEVER throws.
 *
 * Read for ONE purpose: the dollar settlement trusts an exit line's cost only when the line's `code` equals the
 * container's real exit code (processor.mjs). The runner writes the code it exits with on both exit lines
 * (`image/runner/run-job.mjs`: `...capExitMessage(outcome)` then `return outcome.code` on the decided path, and
 * `code: capped.code` on the catch path; pinned by a test), so the runner's genuine line always matches, while a line a
 * job's own tool forged before a `docker stop` (exit 137, no genuine line after it) does not. It never feeds the
 * retry class (INT-RUNNER-EXIT-CODE-PROTOCOL).
 */
export function parseExitCode(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	return Number.isSafeInteger(parsed?.code) ? parsed.code : null;
}

/**
 * Recover the agent's token usage from buffered container stdout, or `null` if it is not reported.
 *
 * Mirrors `parseExitTurns`: read the `tokens` object of the decisive exit line (`decisiveExitLine`)
 * (`{ input, output, total, cost }`). Only the success exit line carries it
 * (`image/runner/run-job.mjs`); the catch-path exit line omits it, and a container that died before the
 * runner's exit line yields none -- all three cases are `null`.
 *
 * Read-only telemetry, exactly like `parseExitTurns`: NEVER throws and MUST NOT feed exit-code or retry
 * classification (INT-RUNNER-EXIT-CODE-PROTOCOL). A malformed or non-object `tokens` (or one missing a
 * numeric `total`) is `null`, never a partial that could poison the daily token counter.
 *
 * The admitted object is REBUILT through `rebuildTokens` rather than returned as it arrived. See that
 * function for why: the pass-through it replaces is what made this comment's "integer token counts and
 * numeric cost only" false one level below `buildRecord`'s literal.
 */
/**
 * The CLOSED `session.reason` enum, verbatim from `INT-RUN-HISTORY-FILE-CONTRACT`. Three producers write
 * this field (resolve, runner, promote) and the contract has always called the set closed; until this
 * list existed, nothing enforced it and the runner's half was an unchecked string. Kept here rather than
 * beside the store because this module is where the container's copy is admitted, and an enum that lives
 * anywhere but the admission point is a comment, not a check.
 */
/**
 * EXPORTED so the enum has ONE home. It is written out in five places -- here, the record shape and the
 * producer rows in `INT-RUN-HISTORY-FILE-CONTRACT`, and the two tables in `docs/sessions.md` -- and until
 * issue #375's review rounds nothing compared them: an invented token added here survived the whole suite,
 * and a token removed was caught only because a test restated the list by hand. `session-reasons.test.mjs`
 * derives the record-shape enum and both operator tables from this set. THE PRODUCER ROWS ARE NOT DERIVED
 * and nothing checks them, which is said here rather than left to be assumed: they say which PATH can emit
 * each token, and this set knows only the vocabulary.
 */
export const SESSION_REASONS = new Set([
	"resumed",
	"absent",
	"expired",
	"conversation-too-old",
	"resume-chain-too-long",
	"context-too-full",
	"compaction-summary-empty",
	"too-large",
	"unparseable",
	"not-a-regular-file",
	"key-not-a-directory",
	"transcript-diverted",
	"venue-changed",
	"pi-version-changed",
	"transcript-replaced",
	"locked",
	"promote-failed",
	"disabled",
]);

/**
 * The runner's `session` object off the exit line: `{ resumed: <bool>, reason: "<enum>" }` or null when
 * the container died before emitting one (REQ-RESUMABLE-SESSION).
 *
 * A sibling of parseExitTokens rather than a widening of it, and it reports what pi ACTUALLY did. The
 * host records its own intent separately, and the pair is the point: a host that staged a transcript
 * while the container reports `resumed: false` is a real event -- a corrupt file, a degrade -- and
 * without both numbers it is indistinguishable from an ordinary cold start. A feature that fails open
 * must still say that it did.
 *
 * PII-free by construction: a boolean and a fixed enum. No key, no branch name, no path -- and since the
 * `SESSION_REASONS` check below, that sentence is enforced rather than merely intended.
 */
export function parseExitSession(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	const sess = parsed?.session;
	if (sess && typeof sess === "object" && !Array.isArray(sess) && typeof sess.resumed === "boolean") {
		// The reason is checked against the CLOSED enum, not merely against `typeof === "string"`, which
		// is what it used to be. The container owns this value, so an unchecked string put an
		// attacker-shapeable one into a record whose PII-free property rests on holding none -- while
		// the comment above claimed "a boolean and a fixed enum". An unrecognised token reads as `null`
		// (the runner said nothing this contract can represent) rather than being carried through: the
		// enum is documented CLOSED in INT-RUN-HISTORY-FILE-CONTRACT, so a value outside it was already
		// contract-violating and every consumer already handles null.
		return { resumed: sess.resumed, reason: SESSION_REASONS.has(sess.reason) ? sess.reason : null };
	}
	return null;
}

/**
 * The container's report of how full its context was when the run ended (issue #186). Shaped exactly
 * like `parseExitSession` above and, like it, PASSED THROUGH rather than rebuilt: both integers are
 * host-bounded numbers, so `parseExitUsage`'s revalidating rebuild is not what this needs -- that one
 * exists because the ledger carries id STRINGS.
 *
 * Absent means ABSENT, never zero. A runner predating this field, a run pi could give no context window
 * for, and a compaction that left the count unknown all produce no key at all, and the session store
 * reads that as "no measurement" and passes rather than inventing a denominator.
 */
export function parseExitContext(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	const c = parsed?.context;
	// A window of 0 is not a denominator, and a negative count is not a measurement. SAFE integers
	// specifically: `Number.isInteger` accepts up to ~1.8e308, and anything from 1e21 up stringifies to
	// exponential notation, which the session store's own decimal round-trip then rejects on read --
	// so a value in that range would be written into the store and be unreadable forever after, with
	// the gate failing open on a measurement that said the context was full.
	if (c && typeof c === "object" && !Array.isArray(c) && Number.isSafeInteger(c.tokens) && Number.isSafeInteger(c.window) && c.tokens >= 0 && c.window > 0) {
		return { tokens: c.tokens, window: c.window };
	}
	return null;
}

/**
 * Issue #1409: the thinking level the job's session started at, off the decisive exit line (with a key, the signed lines
 * only), or null. A closed word from pi's seven, checked against the list rather than passed through, so the record stays
 * PII-free by construction: a value outside it reads as null, the runner having said nothing this contract can hold. The
 * runner writes it only for a job that asked for a level (a trigger's, or a fork's chosen one) and only once its session
 * exists, so absent means not reported, never pi's default. Read-only telemetry: it never feeds exit or retry
 * classification. A job's tool could forge it only on an unkeyed image, and then only as one of the seven words.
 */
export function parseExitThinkingLevel(text) {
	const level = decisiveExitLine(text)?.thinkingLevel;
	return typeof level === "string" && FORK_THINKING_LEVELS.includes(level) ? level : null;
}

/**
 * The keys of the runner's `resources` block (issue #596), in its emission order. A copy of the runner's
 * `RESOURCE_KEYS` (image/runner/src/cgroup-usage.mjs), which the worker cannot import at run time; a test holds the
 * two lists equal.
 */
export const RESOURCE_KEYS = Object.freeze(["memPeak", "swapPeak", "oomKills", "memSomeUsec", "memFullUsec", "cpuUsec", "throttledUsec", "throttled", "pidsPeak", "pidsRefused"]);

/**
 * What the job's container used, off the decisive exit line (`decisiveExitLine`, issue #596): `{ memPeak, swapPeak,
 * oomKills, memSomeUsec, memFullUsec, cpuUsec, throttledUsec, throttled, pidsPeak, pidsRefused }`, each a safe non-negative integer
 * or null, or null.
 *
 * REBUILT as an explicit literal over RESOURCE_KEYS, never passed through: extra keys are dropped, and a key the
 * runner could not read arrives as null (or absent) and stays null. A present value that is not a safe non-negative
 * integer (a string, a float, a negative, anything past 2^53) nulls the WHOLE block, the malformed->null rule
 * `parseExitUsage` follows: such a line was not written by a conformant runner, and half of a forged block is not a
 * measurement. Null when the line has no `resources` (an image from before this field, a runner that could read no
 * cgroup file) or when every key is null. Read off the line `decisiveExitLine` picks, like every sibling, and NEVER
 * throws. Telemetry, with ONE exception: `oomKills` and `memPeak` gate the OOM classification (`parseExitOomKilled`
 * needs `oomKills` above 0, and the processor needs `memPeak` at 90% of the container's memory limit or more). These
 * numbers are produced inside the job's container, so a job can inflate them; nothing else reads them for a decision.
 */
export function parseExitResources(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	return rebuildResources(parsed?.resources);
}

/** The reason the image's supervisor writes when the runner was killed for memory (image/runner/supervise.mjs). */
export const EXIT_OOM_KILLED = "oom-killed";

/**
 * Whether the decisive exit line (`decisiveExitLine`) is the supervisor's report that the runner was killed for memory
 * (issue #596): `by: "supervisor"`, `code: 137`, `reason: "oom-killed"`, and a `resources` block whose `oomKills` is
 * above 0, all on that one line. False for anything else, including a line with no resources, and a supervisor's line
 * that follows one the runner wrote (that runner finished and was killed afterwards). NEVER throws.
 *
 * The processor reads it only beside a container exit of 137 that the worker did not cause, only from a line the
 * per-job key verified (the supervisor runs in images that declare `exitAuth`, so an unsigned line saying this was
 * written by a job's own tool), and only when the line's `memPeak` reached 90% of the container's memory limit
 * (`oom_kill` also counts a kill by the HOST's OOM killer, which a job at 1000 meets first). A child killed for memory
 * while the runner lives writes no such line (the runner ends on its own code), so it never reads as one.
 */
export function parseExitOomKilled(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return false;
	const used = rebuildResources(parsed?.resources);
	return parsed?.by === EXIT_BY_SUPERVISOR && parsed?.code === 137 && parsed?.reason === EXIT_OOM_KILLED && used !== null && used.oomKills !== null && used.oomKills > 0;
}

/**
 * The tool names the run record's `progress.tools` counts by name (issue #644): pi's built-in tools and the two job tools
 * pi-dispatch offers. A tool name is model-chosen (pi records an unknown name as the model sent it), so a name enters the
 * record only as a count under one of these literals, compared and never copied; every other name counts as `other`.
 */
export const PROGRESS_RECORD_TOOLS = Object.freeze(["read", "bash", "edit", "write", "grep", "find", "ls", "await_human_input", "report_progress"]);
// `replayed` (issue #645): the orphaned tool calls a recovered run's runner answered by running them again.
// Issue #662: the reducer's `recoveryInterrupted` and `recoveryNotStarted` summary keys are deliberately NOT here. They feed
// the processor's `recovered` fallback; listed here they would also land in `progress`, a second copy of those counts.
const PROGRESS_COUNT_KEYS = Object.freeze(["turns", "steps", "failed", "interrupted", "replayed", "toolMs", "longestStepMs", "longestInterruptedMs", "phasesDeclared"]);

/**
 * The record's `progress` (issue #644, INT-RUN-HISTORY-FILE-CONTRACT), REBUILT from what run-progress.mjs `summary`
 * returned: the closed count keys, `lastPhaseIndex` beside a declared phase, and `tools` under the closed names plus
 * `other`, each a non-negative safe integer, zeros left out. Undefined (the key absent) when the reducer did not run for
 * the job: the switch off, no transcript file, or an older worker. A non-object is absent too; a bad value is dropped,
 * never copied.
 */
export function recordedProgress(p) {
	if (p === null || typeof p !== "object" || Array.isArray(p)) return undefined;
	const count = (v) => Number.isSafeInteger(v) && v > 0;
	const out = {};
	for (const key of PROGRESS_COUNT_KEYS) if (Object.hasOwn(p, key) && count(p[key])) out[key] = p[key];
	if (out.phasesDeclared > 0 && Object.hasOwn(p, "lastPhaseIndex") && Number.isSafeInteger(p.lastPhaseIndex) && p.lastPhaseIndex >= 0) out.lastPhaseIndex = p.lastPhaseIndex;
	const t = Object.hasOwn(p, "tools") ? p.tools : null;
	if (t !== null && typeof t === "object" && !Array.isArray(t)) {
		const tools = {};
		for (const name of [...PROGRESS_RECORD_TOOLS, "other"]) if (Object.hasOwn(t, name) && count(t[name])) tools[name] = t[name];
		if (Object.keys(tools).length > 0) out.tools = tools;
	}
	return out;
}

/** Where a recovered run's checkpoint came from (issue #645): workspace-checkpoint.mjs's manifest `kind`. */
export const RECOVERED_FROM = Object.freeze(["live", "exit", "salvage"]);

/**
 * Why a job that armed `run.recover` ran without it (issue #645), the record's `recoverSkipped`. A fixed enum: `local`
 * (recovery is for forge jobs in v1, so a local job runs as it always did), `no-run-id` (the job's queue id could not be
 * derived from its data, so nothing could be keyed by it), `base-unprimed` (the checkpoint store could not take the
 * fresh clone's base, or its tree could not be read, so no checkpoint of this run can be restored), `workspace-extensions` (the
 * base commit holds `.pi/extensions/`, whose imports could load agent-written code in a recovered run).
 */
export const RECOVER_SKIPPED_REASONS = Object.freeze(["local", "no-run-id", "base-unprimed", "workspace-extensions"]);

/**
 * Why a job that armed `run.steer` ran without it (issue #646), the record's `steerSkipped`. A fixed enum:
 * `venue-copies` (the job's venue copies files instead of binding them, so a message written after the start would never
 * reach the container), `no-exit-key` (the image does not declare `exitAuth`, so no delivery ack could be verified and
 * every message would be reported late while the agent may have read it), `no-transcript` (no transcript file could be
 * staged, or this worker has no tail or relay wired, so nothing could read the acks), `no-inbox` (the inbox directory
 * could not be made). The job still runs, as it would without `run.steer`.
 */
export const STEER_SKIPPED_REASONS = Object.freeze(["venue-copies", "no-exit-key", "no-transcript", "no-inbox"]);

/**
 * Why a run had no live transcript (and so no live progress) although this worker would read one (issue #712), the
 * record's `liveSkipped`. A fixed enum, `run-container.mjs`'s own named skip (`live_transcript_skipped`): `venue-copies`
 * (the venue copies the job's files and does not mirror the transcript over the exec's stderr), `no-capability` (it
 * would, and the job image does not declare `transcriptStderr`), `no-exit-key` (the image declares no `exitAuth`, so the
 * mirrored records could not be verified). Recorded so the console and the panel can say WHY a run's transcript is
 * absent instead of listing the switch, the expiry and the start as the only causes. The job still runs.
 */
export const LIVE_SKIPPED_REASONS = Object.freeze(["venue-copies", "no-capability", "no-exit-key"]);

/**
 * The words a record's `egressProxy.lost.why` holds (issue #1147): the reattach's failures that say the proxy was off the
 * job's network and could not be put back, or that its grant did not hold (`REATTACH_FAILURES` but `proxy-unread`, which
 * says only that the proxy could not be read, and is kept as `unread`).
 */
export const EGRESS_LOST_REASONS = REATTACH_LOST_REASONS;
/** Why the proxy stayed on the network after a grant that did not hold (`lost.detach`): the detach gate refused, or the disconnect failed. */
export const EGRESS_DETACH_STATES = DETACH_STAYED_STATES;

/** An instant as the record keeps it: a millis number, or the canonical ISO text a record wrote, as ISO text; else null. */
function recordedInstant(value) {
	const millis = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
	if (!Number.isFinite(millis) || (typeof value === "string" && new Date(millis).toISOString() !== value)) return null;
	return new Date(millis).toISOString();
}

/**
 * The record's `egressProxy` (issue #1147, INT-RUN-HISTORY-FILE-CONTRACT): what a running job's egress check did
 * (run-container.mjs `watchJobEgress`), `{ reattached, lost?, unread? }`, each part true as it is said:
 *   - `reattached`: how many checks put the egress proxy back on the job's network, or wrote its grant again where it sat;
 *   - `lost`, `{ at, why, detach? }`: from `at` the proxy was off the network and could not be put back, or its grant did
 *     not hold (`EGRESS_LOST_REASONS`), and no later check restored it; `detach` (`EGRESS_DETACH_STATES`) where the proxy
 *     could not be taken off again, so it stayed on the network without the job's grant;
 *   - `unread`, `{ at }`: from `at` no check could read the proxy at all, so none could say whether it left.
 * Counts, closed words and canonical instants: no address, no network name. Null for anything else and for a check that
 * did nothing, which drops the key; a part that is not valid goes alone.
 */
export function recordedEgressProxy(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const { reattached } = value;
	if (!Number.isSafeInteger(reattached) || reattached < 0) return null;
	const lostAt = recordedInstant(value.lost?.at);
	const lost = lostAt !== null && EGRESS_LOST_REASONS.includes(value.lost.why) ? { at: lostAt, why: value.lost.why, ...(EGRESS_DETACH_STATES.includes(value.lost.detach) ? { detach: value.lost.detach } : {}) } : null;
	const unreadAt = recordedInstant(value.unread?.at);
	const unread = unreadAt !== null ? { at: unreadAt } : null;
	if (reattached === 0 && lost === null && unread === null) return null;
	return { reattached, ...(lost !== null ? { lost } : {}), ...(unread !== null ? { unread } : {}) };
}

/**
 * Why a job whose project has a secret bundle ran without it (issue #704), the record's `bundleSkipped`. A fixed enum:
 * `manual` (a run nobody's trigger made: `pi-dispatch run`, `/dispatch run`, `dispatch_run`), `chained` (an `/outbox`
 * child), `opted-out` (its trigger sets `run.secretBundle: false`), `fork` (a pull request whose head is in another
 * repository, on a bundle without `forkReviews`), `head-unverified` (the forge answered 401, 403 or 404 when asked for
 * the pull request's head, so whether it is a fork could not be known and the job is treated as one). The job still
 * runs, without the bundle.
 */
export const BUNDLE_SKIPPED_REASONS = Object.freeze(["manual", "chained", "opted-out", "fork", "head-unverified"]);

/** The most variable names the record's `bundle` lists: the bundle's own cap (triggers.mjs `SECRET_BUNDLE_VARS_MAX`). */
const BUNDLE_NAMES_MAX = 64;
const BUNDLE_VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BUNDLE_ID = /^[A-Za-z0-9._-]{1,128}$/;

/** What enforced a private endpoint grant (issue #918): the proxy, a venue's own policy, or nothing (`PI_EGRESS=0`). */
export const PRIVATE_ENDPOINT_BASES = Object.freeze(["proxy", "openshell", "unenforced"]);
/**
 * The id grammar and the most ids one record's `privateEndpoints` holds: the loaders' `MODEL_ENDPOINT_ID_RE` and
 * `PRIVATE_ENDPOINTS_MAX`, copied rather than imported so this module stays light enough for the console's bundle, and
 * held to them by `private-endpoints-job.test.mjs`.
 */
export const RECORD_PRIVATE_ID_RE = /^[a-z0-9-]{1,32}$/;
export const RECORD_PRIVATE_MAX = 8;

/**
 * The record's `privateEndpoints` (issue #918): `{ ids, basis }` from the processor, or null when there is none or it
 * does not hold its shape (ids of the id grammar, 1 to 8, unique; a basis from `PRIVATE_ENDPOINT_BASES`). A record never
 * carries a host or a port: the ids are the operator's names for them, and the console joins them to the declaration.
 */
export function recordedPrivateEndpoints(p) {
	if (p === null || typeof p !== "object" || Array.isArray(p)) return null;
	const ids = p.ids;
	if (!Array.isArray(ids) || ids.length === 0 || ids.length > RECORD_PRIVATE_MAX || !ids.every((id) => typeof id === "string" && RECORD_PRIVATE_ID_RE.test(id)) || new Set(ids).size !== ids.length) return null;
	if (!PRIVATE_ENDPOINT_BASES.includes(p.basis)) return null;
	return { ids: [...ids].sort(), basis: p.basis };
}

/** Names of resolved file grants only; later refusals may retain them. Never references, paths or contents. */
export function recordedSecretFiles(names) {
	return Array.isArray(names) && names.length > 0 && names.length <= 80 && Array.from(names).every(secretFileNameAllowed) && secretFileNamesDistinct(names) ? [...names].sort() : null;
}

/**
 * The record's `bundle` (issue #704): `{ id, variables, shadowed, placeholders?, plain?, placeholderNames? }`, the bundle's id and the
 * variable NAMES the job received from it and the ones the trigger's own run.secrets shadowed, sorted, and on an
 * OpenShell venue two counts (below), or null on any violation. REBUILT,
 * never the source's object, and NAMES ONLY: each is held to the environment-name charset, so no value, no
 * reference and no free text can reach a record by this key. The names are the operator's own, from their own
 * manager, the class the record already holds in `project` and the run.secrets names doctor prints; a record says
 * exactly what a run held, which is the answer to "a grant now changes outside review".
 */
export function recordedBundle(b) {
	if (b === null || typeof b !== "object" || Array.isArray(b)) return null;
	if (typeof b.id !== "string" || !BUNDLE_ID.test(b.id)) return null;
	const names = (list) => (Array.isArray(list) && list.length <= BUNDLE_NAMES_MAX && list.every((n) => typeof n === "string" && BUNDLE_VAR_NAME.test(n)) ? [...new Set(list)].sort() : null);
	const variables = names(b.variables);
	const shadowed = names(b.shadowed ?? []);
	if (variables === null || shadowed === null) return null;
	// Issue #704 part 3: on a venue whose own layer holds the credentials (both OpenShell venues), how many of the
	// received variables the agent saw as placeholders and how many as values. A PAIR of integers, each 0 to the
	// variable cap, or neither key: a record never says one without the other, and every other venue's record is
	// byte-identical to before.
	const count = (n) => Number.isSafeInteger(n) && n >= 0 && n <= BUNDLE_NAMES_MAX;
	const placeholderNames = names(b.placeholderNames);
	const named = placeholderNames !== null && placeholderNames.every((n) => variables.includes(n) && !shadowed.includes(n)) && placeholderNames.length <= b.placeholders;
	const counted = count(b.placeholders) && count(b.plain) && b.placeholders + b.plain <= variables.length;
	return { id: b.id, variables, shadowed, ...(counted ? { placeholders: b.placeholders, plain: b.plain, ...(named ? { placeholderNames } : {}) } : {}) };
}

/** The two OpenShell venues and the mode each runs in (backends.mjs `OPENSHELL_BACKENDS`, pinned by a test). */
const OPENSHELL_VENUE_MODES = Object.freeze({ openshell: "copy", "openshell-bind": "bind" });
/** The most rule hosts the record's `openshell` lists; `ruleHostCount` says how many there were in all. */
export const OPENSHELL_RULE_HOSTS_MAX = 32;
/** A rule host as the generated policy names it (openshell-policy.mjs `HOST_RE`, plus a leading `*.` for a dot entry). */
const RULE_HOST = /^(?:\*\.)?(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
/** The most providers and bound credentials an attempt can hold (backend-openshell.mjs `OPENSHELL_LIMITS`: 32 x 32). */
const OPENSHELL_COUNT_MAX = 32 * 32;
/** The most rule hosts `ruleHostCount` may claim: far above any allowlist, a bound on a number read back from a file. */
const OPENSHELL_RULE_COUNT_MAX = 65_536;

/**
 * The record's `openshell` (issue #712): `{ mode, ruleHosts, ruleHostCount, providers, placeholders }`, what the
 * attempt's sandbox policy admitted and bound, or null on any violation and on every other venue. REBUILT, never the
 * source's object:
 *   - `mode`: `copy` or `bind`, and it must be the mode of the venue the job resolved to, so a venue's record cannot
 *     claim the other's;
 *   - `ruleHosts`: the policy's endpoint hosts, deduplicated, sorted, held to the host-name charset (no port, no path,
 *     no userinfo: a name that fails is dropped, never repaired), at most `OPENSHELL_RULE_HOSTS_MAX`;
 *     `ruleHostCount` the number of valid hosts before that cap, so a view can say how many it does not list;
 *   - `providers`: how many credential providers the sandbox was given (the job's own and one per bundle host);
 *   - `placeholders`: how many credential keys those providers bound (the agent saw each as a placeholder).
 * ADMISSIBLE because every host is OPERATOR CONFIG: the policy is generated from egress-allowlist.conf,
 * model-endpoints.json and the fixed forge host (openshell-policy.mjs `networkPolicyFor`), and a bundle host must
 * already be one of those endpoints. No payload, issue, branch or repository reaches a host (the repository is a path
 * in the push rule, which is not read), so the record still holds no attacker-chosen string. Counts, never a key name
 * or a value.
 */
export function recordedOpenshell(o, backend) {
	if (o === null || typeof o !== "object" || Array.isArray(o)) return null;
	if (!Object.hasOwn(OPENSHELL_VENUE_MODES, backend ?? "") || o.mode !== OPENSHELL_VENUE_MODES[backend]) return null;
	if (!Array.isArray(o.ruleHosts)) return null;
	const count = (n) => Number.isSafeInteger(n) && n >= 0 && n <= OPENSHELL_COUNT_MAX;
	if (!count(o.providers) || !count(o.placeholders)) return null;
	const hosts = [...new Set(o.ruleHosts.filter((h) => typeof h === "string" && RULE_HOST.test(h)))].sort();
	// The adapter hands the whole list and no count; a record read back (the admin's rebuild) carries its own count, which
	// is kept when it is an integer at least the hosts it lists, so a capped list does not shrink its total on a re-read.
	const given = Number.isSafeInteger(o.ruleHostCount) && o.ruleHostCount >= 0 && o.ruleHostCount <= OPENSHELL_RULE_COUNT_MAX ? o.ruleHostCount : 0;
	const listed = hosts.slice(0, OPENSHELL_RULE_HOSTS_MAX);
	return { mode: o.mode, ruleHosts: listed, ruleHostCount: Math.max(hosts.length, given >= listed.length ? given : 0), providers: o.providers, placeholders: o.placeholders };
}

/** A secrets profile name as the triggers file admits it (triggers.mjs `validateSecretsProfile`), bounded here. */
const SECRETS_PROFILE_NAME = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * The record's `secretsProfile` (issue #712): the NAME of the resolver profile a job's `run.secrets` resolved through,
 * its own `run.secretsProfile` or the implicit `default`, only for a job that armed secrets, else null. The rule is
 * capabilities.mjs `secretProfileNeeded`, the one the router routes by (`secretsArmed` and `resolveSecrets` spelled
 * receiver-safe; a test holds the three together), imported rather than secrets.mjs, which spawns and would pull the
 * worker's runtime into every reader of this module (the admin bundle's import walks refuse it). Operator config,
 * charset-checked at load and again here; never a path, a reference or a value. Whether the resolve worked is the
 * record's `outcome`/`reason`.
 */
export function recordedSecretsProfile(data) {
	const name = secretProfileNeeded(data);
	return typeof name === "string" && SECRETS_PROFILE_NAME.test(name) ? name : null;
}

/** The most needs a record keeps: a profile, a venue, every wait a trigger may name and its four labels fit. */
export const RECORD_NEEDS_MAX = 32;

/**
 * The record's `needs` (issue #1321): what its job asked of a machine, as the tokens it was placed by (`jobNeeds`,
 * capabilities.mjs): `s:<profile>`, `w:<profile>`, `b:<venue>`, `l:<label>`, sorted. Null for a job that asked nothing, which
 * is most of them, so their record is byte for byte what it was. Names of operator config alone, each held to its class's
 * charset; read back through `parseCaps`, which drops a class this build does not know. `judged` is the labels a pickup that
 * refused the job asked of its machine: its live trigger's among them, which a job queued before they were set does not carry.
 */
export function recordedNeeds(data, judged = undefined) {
	const needs = [...new Set([...jobNeeds(data), ...jobNeeds({ requires: judged })])].sort();
	return needs.length > 0 ? needs.slice(0, RECORD_NEEDS_MAX) : null;
}

/** The record's `lacks` (issue #1321): which of those the machine that refused the job did not have, as `l:<label>` tokens, else null. */
export function recordedLacks(missing) {
	const lacks = jobNeeds({ requires: missing });
	return lacks.length > 0 ? lacks.slice(0, RECORD_NEEDS_MAX) : null;
}

/**
 * The record's `agentLacks` (issue #1320): the guarantees (agents.mjs) a job needed and the agent it was refused for does not have, in
 * the table's order, else null. This build's own closed words, never anything a job said.
 */
export function recordedAgentLacks(missing) {
	const lacks = Array.isArray(missing) ? GUARANTEE_NAMES.filter((name) => missing.includes(name)) : [];
	return lacks.length > 0 ? lacks : null;
}

/**
 * The record's `agent` (issue #1778): the agent other than pi that ran this job or that it was refused for, a name of the trials' table, else null. A record without the field
 * is pi's, so every record there was says the same as before.
 */
export function recordedAgent(name) {
	return typeof name === "string" && Object.hasOwn(TRIAL_AGENTS, name) ? name : null;
}
/**
 * What a run took from each limit of its agent's plan (issue #1843), `[{ window, used, after }]` in percent, rebuilt: by two answers of the agent's own program, one right before the run and one right
 * after. Its provider counts some of it later, so `used` is the least it took. Null for anything else, and for a run whose use nobody could tell.
 */
export function recordedPlanUsed(value) {
	if (!Array.isArray(value)) return null;
	// A limit of another length than these two has no name a page could say.
	const share = (n) => Number.isFinite(n) && n >= 0 && n <= 100, rows = value.slice(0, 16).filter((row) => row !== null && typeof row === "object" && PLAN_WINDOWS.includes(row.window));
	if (rows.length === 0 || !rows.every((row) => share(row.used) && share(row.after)) || new Set(rows.map((row) => row.window)).size < rows.length) return null;
	return rows.map(({ window, used, after }) => ({ window, used, after }));
}
/** Whose plan a record's `planUsed` is of: its own agent's, or that of an earlier try where pi did this one (`planUsedBy`). Null where it has none. */
export const planUsedAgent = (record) => (recordedPlanUsed(record?.planUsed) === null ? null : recordedAgent(record.agent) ?? recordedAgent(record.planUsedBy));
/** The record of a later try holds what its earlier ones took too: each replaces the record before it, and nothing else counts a share of a plan. `before` is the earlier record's, `now` this try's. */
export function planUsedWith(before, now) {
	const was = recordedPlanUsed(before) ?? [], is = recordedPlanUsed(now) ?? [];
	const rows = PLAN_WINDOWS.flatMap((window) => {
		const [old, own] = [was, is].map((list) => list.find((row) => row.window === window));
		return old === undefined && own === undefined ? [] : [{ window, used: Math.min(100, Number(((old?.used ?? 0) + (own?.used ?? 0)).toFixed(2))), after: (own ?? old).after }];
	});
	return rows.length === 0 ? null : rows;
}
export const PLAN_WINDOWS = Object.freeze(["five-hour", "seven-day"]);
/** Several `planUsed` as one, `[{ window, used }]`: what each limit gave to all of them, or null where none says. Each is a least, so the sum is one too, and over more than one week it may pass 100. */
export function sumPlanUsed(list) {
	const read = list.map((value) => recordedPlanUsed(value) ?? (Array.isArray(value) ? value.filter((row) => PLAN_WINDOWS.includes(row?.window) && Number.isFinite(row.used) && row.used >= 0) : [])).flat();
	const rows = PLAN_WINDOWS.flatMap((window) => { const own = read.filter((row) => row.window === window); return own.length === 0 ? [] : [{ window, used: Math.round(own.reduce((n, row) => n + row.used, 0) * 10) / 10 }]; });
	return rows.length === 0 ? null : rows;
}
/** The record's `refusedTools` (issue #1778), REBUILT to `AGENT_TOOL_NAMES`, `other` last for whatever is none of them, or null for none. */
export function recordedRefusedTools(tools) {
	if (!Array.isArray(tools) || tools.length === 0) return null;
	const named = AGENT_TOOL_NAMES.filter((name) => tools.includes(name));
	return [...named, ...(tools.slice(0, 64).some((name) => !AGENT_TOOL_NAMES.includes(name)) ? [OTHER_AGENT_TOOL] : [])];
}

/** A record's `needs` read back: its known tokens, or an empty list for a record without any. */
export function needsOfRecord(record) {
	return tokensOf(record?.needs);
}
/** A record's `lacks` read back, the same way. */
export function lacksOfRecord(record) {
	return tokensOf(record?.lacks);
}
const tokensOf = (list) => (Array.isArray(list) ? [...parseCaps(list.slice(0, RECORD_NEEDS_MAX).filter((t) => typeof t === "string").join(","))] : []);

/**
 * The record's `steered` (issue #646): `{ delivered, late, withdrawn }`, three non-negative safe integers counted off the
 * run's inbox at its final outcome (inbox-settle.mjs), or null on any violation. Rebuilt, never the source's object.
 */
export function recordedSteered(s) {
	if (s === null || typeof s !== "object" || Array.isArray(s)) return null;
	const ok = (v) => Number.isSafeInteger(v) && v >= 0;
	if (!ok(s.delivered) || !ok(s.late) || !ok(s.withdrawn)) return null;
	return { delivered: s.delivered, late: s.late, withdrawn: s.withdrawn };
}

/** The most message ids an exit line's `steer.deliveredIds` may name: the inbox's own cap (steer-inbox.mjs). */
export const STEER_DELIVERED_IDS_MAX = 16;

/**
 * The runner's inbox counts off an exit line (issue #646, the exit line's `steer`): `{ delivered, pending }`, each a
 * non-negative safe integer or null, plus `deliveredIds` when the line names any: the ids the runner saw pi persist (32
 * lowercase hex each, at most STEER_DELIVERED_IDS_MAX, deduplicated; a list that is not an array of such ids, or longer
 * than the cap, is dropped WHOLE, never cut). Null when the value is not an object or carries nothing. The counts are
 * advisory telemetry like `recovery`; the ids are acted on (run-container.mjs marks them delivered, review finding F3)
 * only off a line the exit key SIGNED, which is the only kind runContainer hands on when a key was issued.
 */
export function steerCounts(s) {
	if (s === null || typeof s !== "object" || Array.isArray(s)) return null;
	const out = { delivered: Object.hasOwn(s, "delivered") && isCount(s.delivered) ? s.delivered : null, pending: Object.hasOwn(s, "pending") && isCount(s.pending) ? s.pending : null };
	const ids = Object.hasOwn(s, "deliveredIds") ? s.deliveredIds : undefined;
	if (Array.isArray(ids) && ids.length > 0 && ids.length <= STEER_DELIVERED_IDS_MAX && ids.every((id) => typeof id === "string" && /^[0-9a-f]{32}$/.test(id))) out.deliveredIds = [...new Set(ids)];
	return out.delivered === null && out.pending === null && out.deliveredIds === undefined ? null : out;
}

/** The decisive exit line's `canaryLoad` (issue #796), `loaded` or `failed`, or null for anything else. Never throws. */
export function parseExitCanaryLoad(text) {
	const parsed = decisiveExitLine(text);
	return CANARY_LOADS.includes(parsed?.canaryLoad) ? parsed.canaryLoad : null;
}

/**
 * The decisive exit line's `loaded` as the runner wrote it (issue #800), `LOADED_LINE_CUT` when the line says the runner had
 * one and no room for it (`loadedCut: true`), or null when it says neither, which is a line from an older image or from the
 * supervisor. Handed on unread: every check is `rebuildLoaded`'s (loaded-record.mjs), which knows what the line is checked
 * against, and the sink knows none of that. A value that is no object is still handed on, so it reads as a line that failed
 * its checks and not as a line that said nothing. Never throws.
 */
export function parseExitLoaded(text) {
	const line = decisiveExitLine(text);
	return line?.loaded ?? (line?.loadedCut === true ? LOADED_LINE_CUT : null);
}

/** The decisive exit line's `steer` block (`steerCounts`), or null. Never throws. */
export function parseExitSteer(text) {
	const parsed = decisiveExitLine(text);
	return parsed === null ? null : steerCounts(parsed?.steer);
}

/** The runner's recovery counts (issue #645, the exit line's `recovery`), in the record's order. */
export const RECOVERY_COUNT_KEYS = Object.freeze(["orphans", "replayed", "interrupted", "notStarted"]);

/** A recovery id is a queue job id: the charset `sanitizeJobId` keeps, plus the `:` a BullMQ id may hold. Never prose. */
const RECOVERY_OF_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;

/**
 * The runner's `recovery` block off an exit line (issue #645): `{ orphans, replayed, interrupted, notStarted }`, each a
 * non-negative safe integer or null, REBUILT over RECOVERY_COUNT_KEYS, or null when the value is not an object or carries
 * no count at all. A present value that is not a count is null on its own (advisory telemetry from inside the container,
 * like `resources`, which no decision reads). Never throws.
 */
export function recoveryCounts(r) {
	if (r === null || typeof r !== "object" || Array.isArray(r)) return null;
	const out = {};
	for (const key of RECOVERY_COUNT_KEYS) out[key] = Object.hasOwn(r, key) && isCount(r[key]) ? r[key] : null;
	return RECOVERY_COUNT_KEYS.some((key) => out[key] !== null) ? out : null;
}

/** The decisive exit line's `recovery` block (`recoveryCounts`), or null. Never throws. */
export function parseExitRecovery(text) {
	const parsed = decisiveExitLine(text);
	return parsed === null ? null : recoveryCounts(parsed?.recovery);
}

/**
 * Where a recovered run's counts came from (issue #662), the record's `recovered.countsFrom`: `exit-line` (the runner's
 * exit line, signed where the image signs it) or `transcript` (the progress reducer's reading of the recovery marks in the
 * session file, the fallback when no exit line came, as from a container that was killed). The transcript is
 * agent-writable, so the exit line's counts win whenever it carries a `recovery` block, and transcript counts stay
 * labelled as such.
 */
export const RECOVERY_COUNTS_FROM = Object.freeze(["exit-line", "transcript"]);

/**
 * The record's `recovered` (issue #645), REBUILT: `{ from, n, fromAttempt, checkpointSeq, orphans, replayed, interrupted,
 * notStarted }`, `from` a member of RECOVERED_FROM and every other field a non-negative safe integer or null, plus
 * `countsFrom` (RECOVERY_COUNTS_FROM, issue #662) when the source names a valid one; any other value is dropped. Null when
 * `from` or `n` is not valid: a recovery whose source or number is unknown is not one this record can describe.
 */
export function recordedRecovered(r) {
	if (r === null || typeof r !== "object" || Array.isArray(r)) return null;
	if (!RECOVERED_FROM.includes(r.from) || !(Number.isSafeInteger(r.n) && r.n >= 1)) return null;
	const int = (v) => (isCount(v) ? v : null);
	const counts = recoveryCounts(r) ?? {};
	const countsFrom = Object.hasOwn(r, "countsFrom") && RECOVERY_COUNTS_FROM.includes(r.countsFrom) ? { countsFrom: r.countsFrom } : {};
	return { from: r.from, n: r.n, fromAttempt: int(r.fromAttempt), checkpointSeq: int(r.checkpointSeq), ...Object.fromEntries(RECOVERY_COUNT_KEYS.map((k) => [k, counts[k] ?? null])), ...countsFrom };
}

/**
 * A recovery's counts off the progress reducer's summary (issue #662), the fallback for a missing exit line:
 * `{ orphans, replayed, interrupted, notStarted }` with `orphans` the sum (each orphan takes exactly one branch,
 * image/runner/src/recover.mjs), or null when the summary is absent or counts no mark at all. A zero is not taken from
 * the transcript: it cannot tell "nothing was orphaned" from "killed before the runner resolved anything", and the
 * record's null already says "not known".
 */
export function recoveryCountsFromProgress(p) {
	if (p === null || typeof p !== "object" || Array.isArray(p)) return null;
	const n = (v) => (isCount(v) ? v : 0);
	const replayed = n(p.replayed);
	const interrupted = n(p.recoveryInterrupted);
	const notStarted = n(p.recoveryNotStarted);
	const orphans = replayed + interrupted + notStarted;
	if (orphans === 0 || !Number.isSafeInteger(orphans)) return null;
	return { orphans, replayed, interrupted, notStarted };
}

/** The record's `checkpoints` (issue #645): `{ written, failed, skipped }`, three counts, or null on any violation. */
export function recordedCheckpoints(c) {
	if (c === null || typeof c !== "object" || Array.isArray(c)) return null;
	if (!isCount(c.written) || !isCount(c.failed) || !isCount(c.skipped)) return null;
	return { written: c.written, failed: c.failed, skipped: c.skipped };
}

/** The record's `recoveryOf` (issue #645): the base run's queue id when it matches RECOVERY_OF_RE, else null. */
export function recordedRecoveryOf(id) {
	return typeof id === "string" && RECOVERY_OF_RE.test(id) ? id : null;
}

/** The validating rebuild behind `parseExitResources` and the record's `resources`: null on any violation. */
function rebuildResources(r) {
	if (r === null || typeof r !== "object" || Array.isArray(r)) return null;
	const out = {};
	for (const key of RESOURCE_KEYS) {
		const v = Object.hasOwn(r, key) ? r[key] : null;
		if (v === null || v === undefined) {
			out[key] = null;
			continue;
		}
		if (!Number.isSafeInteger(v) || v < 0) return null;
		out[key] = v;
	}
	return RESOURCE_KEYS.some((key) => out[key] !== null) ? out : null;
}

/**
 * The keys the runner actually emits, in its own emission order: the metered snapshot
 * (`image/runner/src/usage-meter.mjs` -> `snapshot`) plus the token-budget fallback
 * (`image/runner/run-job.mjs` -> `pickTotals`, which sends the first four and `metered: false`). Order
 * matters because it is what makes a conformant runner's object round-trip byte-identically through the
 * rebuild below, so the record's bytes do not move for anyone running a real image.
 *
 * After `unpriced` come the three child keys of issue #500 (`DES-USAGE-METER-VIA-API-PROVIDER-REGISTRY`), which a
 * metered runner from part E on writes on every line, zeros with no children: `childTotal` (the children's billed
 * tokens, the fourth part of root + other + loose + child = total), `childProcesses` (child ledger files plus pi
 * processes found with none) and `unmeteredChildren` (pi children whose spend the job could not count). The last is a
 * floor counter (`FLOOR_COUNTERS`), so it is on this list for the same reason as the policy counters below: a dropped
 * key would read as an honest zero. A worker before issue #500 part F drops all three, and the `total` it keeps
 * already includes the children.
 *
 * Then `costUnreported` (issue #571), which the metered runner writes on every line, capped or not, after the child
 * keys: calls on a priced model whose answer carried broken usage (pi records a missing usage block as zeros), so
 * `cost` is short. A floor counter, on this list for the same reason as `unmeteredChildren`.
 *
 * Then `costNotional` (issue #1008), which the metered runner writes after `costUnreported` only for a job with
 * subscription entries: the part of `cost`, in US dollars, priced on subscription calls with no paid extra usage. The
 * dollar settlement takes it off the charge (`notionalMicros`), so on this list for the same reason: dropped, the
 * whole cost would be charged, the safe side but not the true one.
 *
 * Then `unpricedNotional` and `costUnreportedNotional` (issue #1058), which the meter writes right after `costNotional`,
 * with it and only with it: how many of the `unpriced` and of the `costUnreported` calls were on those subscription
 * providers, each part of its total. The dollar settlement reads those two floor counters by their billed part
 * (`billedFloorCount`), so on this list for the same reason: dropped, every such call would floor the job's dollar
 * windows, the safe side but not the true one. A worker before them drops both.
 *
 * Then the seven policy counters of issues #501 and #502, in the order the runner emits them after
 * it: `costCapMicros` (the job's cap), `costRefused` (calls the cost guard stopped),
 * `boundExceeded` (calls that cost more than their bound), `longContext` (calls priced past a long-context
 * threshold the catalog does not tier), `costUnjudged` (compat entries found displaced under the cap, so calls
 * may have run unjudged and unmetered), `costUnanswered` (failed calls that never started, charged their metered
 * cost though a provider may have billed one, and since issue #571 calls whose dispatch threw before any answer),
 * `modelRefused` (calls the model guard stopped). The cost guard
 * writes the first six whenever a cost cap is set, and the model guard `modelRefused` whenever a list is. All seven are on
 * this closed list because a key missing from it is DROPPED, and the dollar settlement reads them to decide
 * whether a metered cost is complete: a dropped counter would read as an honest zero.
 *
 * Then four more under a cost cap (issue #985), after `modelRefused`, in the runner's order: `costChargedMicros` (what the
 * cap charged, the job's settled spend and its children's), `costLiftedMicros` (the part of it above pi's own price:
 * calls charged their bound, the long-context tier), `costWaited` (calls that waited for room) and `costWarned` (1 when
 * the warning at 70% of the cap was queued for the agent, else 0). They say why `cost` can be far below the cap a job was stopped at; no
 * settlement reads them, and they are no floor counters (`FLOOR_COUNTERS`). A worker before them drops all four.
 *
 * And `allowanceMicros` (issue #1008), between `modelRefused` and those four: the job's list-price allowance for
 * subscription calls in integer micro-dollars, which the runner's allowance guard writes (after the model guard's
 * counter) only when the trigger set `run.maxSubscriptionUsd`. On the list so the record says what the `costNotional`
 * beside it was held to; nothing settles from it.
 *
 * And `unansweredBoundMicros` and `inflightBoundMicros` (issue #1136), right after `costUnanswered`, which the cost guard
 * writes there only on a RESIDENT's line (image/runner/src/usage-meter.mjs, "THE TWO BOUNDS"): in integer micro-dollars,
 * what the calls counted `costUnanswered` still owe of their pre-call bounds above what the cap charged them, and the
 * bounds held in flight when the line was written (the calls a SIGTERM cut), the children's included. A resident's
 * segment settles by them (`DES-RESIDENT-SUPERVISOR`, "Settlement"), so on this list for the reason the floor counters
 * are: dropped, they would read as an honest zero. The runner leaves `inflightBoundMicros` out when a call in flight holds
 * no bound it knows, and `unansweredBoundMicros` out when a child cannot say what its unanswered calls owe; absent means
 * unknown, never 0. A job's line never carries them, and a worker before them drops both.
 *
 * And last `turnsWarned` and `timeWarned` (issue #1055), after `costWarned`: 1 when the warning at 70% of the turn limit,
 * or of the time limit, was queued for the agent, else 0. The runner writes `turnsWarned` on every run that watched the
 * turn limit (every run that loads the warnings, under a cap or not) and `timeWarned` on one the worker handed a time
 * limit (PI_JOB_MAX_MS). Not billing, like `costWarned`: they ride this block because it is the record's closed list of
 * the runner's numbers, and a sibling block would need a parser of its own. No settlement reads them, and they are no
 * floor counters. A worker before them drops both.
 *
 * And after them `keylessRefused` (issue #1136), which the runner writes last and only on a RESIDENT's keyless container
 * (the rest of a UTC day whose hold was spent, PI_RESIDENT_KEYLESS): how many model calls it answered with its refusal
 * rather than send, while its segment went on. Not billing, and no floor counter: such a container holds no key and a
 * cap of 0. On the list so the record says why a keyless segment's code saw its calls fail. A worker before it drops it.
 */
export const TOKEN_KEYS = Object.freeze(["input", "output", "total", "cost", "metered", "rootTotal", "otherTotal", "looseTotal", "sessions", "calls", "unresolved", "unpriced", "childTotal", "childProcesses", "unmeteredChildren", "costUnreported", "costNotional", "unpricedNotional", "costUnreportedNotional", "costCapMicros", "costRefused", "boundExceeded", "longContext", "costUnjudged", "costUnanswered", "unansweredBoundMicros", "inflightBoundMicros", "modelRefused", "allowanceMicros", "costChargedMicros", "costLiftedMicros", "costWaited", "costWarned", "turnsWarned", "timeWarned", "keylessRefused"]);

/**
 * Rebuild the billed totals from a closed key list rather than passing the container's object through.
 *
 * This function exists because the pass-through was a hole. `parseExitTokens` used to `return t`
 * verbatim whenever `t.total` was a number, so any key the container invented -- a path, a branch name,
 * a string it read out of the workspace -- rode into the durable record, and from there into anything
 * that mirrors it. The record's PII-free-by-construction property held at `buildRecord`'s own level and
 * NOT one level down, while this module's own comment claimed "integer token counts and numeric cost
 * only". `parseExitUsage` already rebuilds for exactly this reason and says so; this is the sibling that
 * did not, and the asymmetry was an oversight rather than a decision.
 *
 * A key the runner omitted stays OMITTED rather than becoming null: the fallback shape legitimately
 * carries only five of the thirty-five (six with issue #1055's `turnsWarned`), and a null there would read as
 * "measured zero" for a number nobody measured. `typeof === "number"` rather than `Number.isFinite`, deliberately, so this narrows WHICH
 * KEYS survive and never which objects are admitted -- the admission gate above is unchanged.
 */
function rebuildTokens(t) {
	const out = {};
	for (const key of TOKEN_KEYS) {
		if (key === "metered") {
			if (typeof t.metered === "boolean") out.metered = t.metered;
		} else if (typeof t[key] === "number") {
			out[key] = t[key];
		}
	}
	return out;
}

export function parseExitTokens(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	const t = parsed?.tokens;
	if (t && typeof t === "object" && !Array.isArray(t) && typeof t.total === "number") return rebuildTokens(t);
	return null;
}

/** The eleven per-row counters, in the row's serialisation order. Absent is an honest zero, which is how a record from
 *  before `providerBilled` reads; anything present must be a finite non-negative number or the whole block is refused. */
const USAGE_ROW_NUMERIC_KEYS = ["calls", "input", "output", "cacheRead", "cacheWrite", "cacheWrite1h", "reasoning", "total", "cost", "unpriced", "providerBilled"];

/**
 * The runner's per-(provider,model) usage ledger off the exit line -- `{ v, piAi, truncated, models }`
 * -- REBUILT and validated, or `null` (INT-RUN-HISTORY-FILE-CONTRACT).
 *
 * A sibling of `parseExitSession` rather than a widening of `parseExitTokens`, for the same reason that
 * one was: `tokens` may ride through verbatim only because it holds nothing but numbers, while this
 * block's `provider`/`model` strings are container-emitted and therefore attacker-adjacent. So nothing
 * here is stored as received. Every field is validated and re-written into an explicit literal: ids are
 * lowercased and held to a strict allowlist, the ten per-row counters to finite non-negatives, and ANY
 * violation nulls the WHOLE block, never a partial -- the same malformed->null rule `parseExitTokens`
 * applies to the daily counter, because a half-validated ledger is how sums stop meaning anything.
 *
 * An absent `usage` is the NORMAL case, not an error: the metered:false fallback, the catch-path exit
 * line and a pre-ledger runner image all omit it, and a container may die before any exit line at all.
 *
 * Cross-field sums (the rows against `tokens.total`) are deliberately NOT checked here. The sum is the
 * EMITTER's invariant, asserted where the emitter lives -- in the runner's own meter tests. The host
 * validates fields, not bookkeeping; re-deriving the arithmetic on this side would only manufacture a
 * second source of truth for the first one to drift from.
 *
 * Read-only telemetry, exactly like its siblings: NEVER throws and MUST NOT feed exit-code or retry
 * classification (INT-RUNNER-EXIT-CODE-PROTOCOL).
 */
export function parseExitUsage(text) {
	const parsed = decisiveExitLine(text);
	if (parsed === null) return null;
	return rebuildUsage(parsed?.usage);
}

/** The validating rebuild behind `parseExitUsage`: explicit literals only, null on ANY violation. */
function rebuildUsage(u) {
	if (!u || typeof u !== "object" || Array.isArray(u)) return null;
	// v is kept as-is once it passes: readers treat an unknown version as opaque-but-present.
	if (!Number.isInteger(u.v) || u.v < 1) return null;
	let piAi = null;
	if (u.piAi !== undefined && u.piAi !== null) {
		// A rates-provenance stamp is three dot-joined integers or nothing -- any other string is a
		// malformed block, not a value to store.
		if (typeof u.piAi !== "string" || !/^\d+\.\d+\.\d+$/.test(u.piAi)) return null;
		piAi = u.piAi;
	}
	// ABSENT stays null, never 0 (PR #549's review): a runner that did not report how many rows it folded did not
	// measure it, and the per-model dollar settlement floors on anything but a present 0. Readers that count folded
	// ledgers treat null as none (`?? 0`).
	let truncated = null;
	if (u.truncated !== undefined) {
		if (!Number.isInteger(u.truncated) || u.truncated < 0) return null;
		truncated = u.truncated;
	}
	// 1..9: up to 8 named rows plus at most one {other, other} fold row. Ten rows is not a bigger
	// ledger, it is an emitter that broke its own envelope -- refuse the block whole.
	if (!Array.isArray(u.models) || u.models.length < 1 || u.models.length > 9) return null;
	const models = [];
	for (const row of u.models) {
		if (!row || typeof row !== "object" || Array.isArray(row)) return null;
		if (typeof row.provider !== "string" || typeof row.model !== "string") return null;
		// Lowercase BEFORE the allowlist, so "Anthropic" and "anthropic" are one id and the pattern
		// itself never has to admit uppercase.
		const provider = row.provider.toLowerCase();
		const model = row.model.toLowerCase();
		// The id allowlist (model-ref.mjs, widened for issues #501/#502 so every builtin catalog id passes).
		if (!USAGE_ID_PATTERN.test(provider) || !USAGE_ID_PATTERN.test(model)) return null;
		const nums = {};
		for (const key of USAGE_ROW_NUMERIC_KEYS) {
			const value = row[key] === undefined ? 0 : row[key];
			// null is present-and-wrong, not absent; JSON.parse cannot produce NaN but CAN produce
			// Infinity (1e999), which is why the finite check is load-bearing, not decorative.
			if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
			nums[key] = value;
		}
		// The explicit 13-key literal: an unknown key on the emitted row is dropped HERE, by never
		// being read -- the buildRecord no-spread posture, applied one level down.
		models.push({
			provider,
			model,
			calls: nums.calls,
			input: nums.input,
			output: nums.output,
			cacheRead: nums.cacheRead,
			cacheWrite: nums.cacheWrite,
			cacheWrite1h: nums.cacheWrite1h,
			reasoning: nums.reasoning,
			total: nums.total,
			cost: nums.cost,
			unpriced: nums.unpriced,
			providerBilled: nums.providerBilled,
		});
	}
	return { v: u.v, piAi, truncated, models };
}

/**
 * The run record's version (issue #761, INT-RUN-HISTORY-FILE-CONTRACT): `v`, the LAST key `buildRecord` writes. It
 * rises only when an EXISTING field changes its meaning, unit or type. A new field never raises it: every addition is
 * additive and nullable or a conditional key, which every reader already skips when it does not know it, so a version
 * for one would only make older readers drop records they can read. A record written before `v` existed reads as 1.
 */
export const RUN_RECORD_VERSION = 1;

/**
 * The stable core: the fields that keep their meaning in EVERY version, so a reader that meets a record from a newer
 * pi-dispatch can still say which job and attempt it is about, how it ended, when, where and for which project it ran.
 * Everything else in such a record may mean something this build does not know, so a fold that adds up anything beyond
 * these (money, slot time, sizes) skips the record and says how many it skipped. A change to one of these cannot be
 * expressed by `v`, since every older reader reads the core of any version: it would need a record of another name.
 *
 * One historical exception the core cannot repair: `attempt` counted from 0 in every release before v2.0.0 (BullMQ's
 * `attemptsMade` as it was), and those records carry no `v`. A reader comparing attempts against such a record sees
 * another attempt, which fails toward the queue's own verdict.
 */
export const RECORD_CORE_FIELDS = Object.freeze(["jobId", "attempt", "outcome", "startedAt", "endedAt", "host", "kind", "project"]);

/**
 * A record's version: 1 when it carries no `v` (every record before issue #761), the value itself when it is a positive
 * safe integer, and null for anything else (not a record, or a `v` no release writes). Pure; never throws.
 */
export function recordVersionOf(record) {
	if (record === null || typeof record !== "object" || Array.isArray(record)) return null;
	if (!Object.hasOwn(record, "v") || record.v === undefined) return 1;
	return Number.isSafeInteger(record.v) && record.v >= 1 ? record.v : null;
}

/**
 * Whether this build can read every field of `record`: its version is 1 up to `supported` (this build's own,
 * `RUN_RECORD_VERSION`, unless a test passes another). A record that is not readable still has its core
 * (`RECORD_CORE_FIELDS`); a malformed `v` is not readable either, since no release wrote it and nothing says what its
 * other fields mean.
 */
export function recordReadable(record, { supported = RUN_RECORD_VERSION } = {}) {
	const version = recordVersionOf(record);
	return version !== null && version <= supported;
}

/**
 * Whether `record` is a run record this build may read only as its stable core: an object whose `v` is above the version
 * this build knows, or is not a version at all (`0`, `"2"`, `1.5`, `null`: no release writes one, so nothing says what
 * the record's other fields mean). Such a record is "from a newer release" for every fold and page here, which is the
 * safe reading: it is cut to its core and left out of every sum, never read whole. A record whose `v` is missing
 * (version 1) or one this build knows is not (`recordReadable`). Anything that is not an object is not one either; each
 * fold keeps its own rule for such a value. Named apart from the worker's `newerRecord(a, b)`, the later of two records.
 */
export function fromNewerRelease(record) {
	return record !== null && typeof record === "object" && !Array.isArray(record) && !recordReadable(record);
}

/**
 * The records a fold may read: `{ records, newerSkipped }`, every value of `records` that is not a newer record, in
 * order, and how many newer ones were left out. Values that are not records pass through untouched, so a fold that
 * already skips them keeps doing so in its own way.
 */
export function readableRecords(records) {
	const out = [];
	let newerSkipped = 0;
	for (const record of Array.isArray(records) ? records : []) {
		if (fromNewerRelease(record)) newerSkipped++;
		else out.push(record);
	}
	return { records: out, newerSkipped };
}

/**
 * Build the durable run record from the full BullMQ job wrapper and the run's outcome.
 *
 * The record is id-only by construction: an EXPLICIT object literal that reads exactly the stable,
 * non-PII fields and never spreads `job.data`, `result`, or `error`. Per `no-pii-in-logs` and
 * `REQ-LOCAL-JOB-VISIBILITY`, a GitHub job's `title`/`body` and a local job's `task` and full `folder`
 * path stay out of the record -- for local jobs only the folder's `basename` is kept, because the full
 * path embeds the operator's OS account name.
 *
 * `reason` is a token of the fixed enum (worker-abort | over-budget | dollar-cap | allocation-cap | envelope-mismatch | portfolio-no-envelope | portfolio-snapshot-oversize | unprotected-branch |
 * runner-policy | provider-auth-refused | job-image-missing | egress-proxy-missing | container-infra-exit | ...), never free-form or payload text,
 * and it comes through ONE door, `recordReasonOf` (record-reason.mjs), rather than as `source.reason` copied: an InfraRetry
 * built without a token carries its whole message as its reason, and a forge host's message names an API path, a
 * repository and a library's own words. So an error whose reason is no token records `worker-error` (a failure is never
 * reasonless), and a result's records null. `exitCode`, `turns`, and `budgetReserved`
 * default to `null` when the outcome does not carry them, so the record shape is stable whether or not
 * the source reports those fields.
 */
/**
 * The providers a record's `notionalProviders` may name (issue #1008): the subscription providers a connection can bind,
 * the route table's (subscription-routes.mjs, issue #1397), in code point order, the order every record has written them
 * in (`anthropic` before `openai`), whatever order the table holds. Held to the adapters' providers by a test.
 */
export const NOTIONAL_PROVIDERS = Object.freeze([...SUBSCRIPTION_ROUTE_PROVIDERS].sort());

/** `notionalProviders` rebuilt: the known members, each once, in NOTIONAL_PROVIDERS order, or null for none. */
function recordedNotionalProviders(value) {
	if (!Array.isArray(value)) return null;
	const kept = NOTIONAL_PROVIDERS.filter((provider) => value.includes(provider));
	return kept.length > 0 ? kept : null;
}

/**
 * Where a record's `mainCredential` may say its main model's credential came from (issue #998): the host's environment,
 * the host's pi login (`auth.json`), a subscription connection's access snapshot, a key the trigger declared in its
 * `run.secrets` (or an answer rule's or the zeroTouch block's `secrets`, issue #1013), no key at all, a declared
 * keyless endpoint, or the key of the credit that comes with a login's plan (issue #1606). The words `buildContainerEnvAndSource` (env-allowlist.mjs) answers, held to it by a test.
 */
export const MAIN_CREDENTIAL_SOURCES = Object.freeze(["host-env", "pi-login", "subscription", "run-secret", "keyless", "plan-credit"]);

/** Every variable pi reads for a provider, the only names a `run-secret` source's `variable` may be. */
const PROVIDER_KEY_VARIABLES = new Set(Object.values(PROVIDER_KEY_NAMES).flat());

/**
 * `mainCredential` REBUILT (issue #998): `{ source }` for a word of MAIN_CREDENTIAL_SOURCES, with `variable` for
 * `run-secret` alone and only when it is a variable pi reads for some provider (pi's generated table), so the field holds
 * a closed word and a known variable NAME and never a value, a reference or a job's text. Null for anything else, an
 * unknown word included, which drops the key.
 */
export function recordedMainCredential(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !MAIN_CREDENTIAL_SOURCES.includes(value.source)) return null;
	if (value.source !== "run-secret") return { source: value.source };
	return { source: "run-secret", ...(typeof value.variable === "string" && PROVIDER_KEY_VARIABLES.has(value.variable) ? { variable: value.variable } : {}) };
}

/** A console token name, as `startedNow.by` holds it (`console-tokens.mjs`' `TOKEN_NAME_RE`, copied: this module stays light). */
const STARTED_NOW_BY_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;

/**
 * Issue #1336: what a person's Start now skipped for this run, `{ skipped, by }` (`skipped` `date` or `check`, `by` the
 * console token name that asked), or null for anything else. Absent from every run nobody started now.
 */
export function recordedStartedNow(value) {
	if (value === null || typeof value !== "object") return null;
	if (value.skipped !== "date" && value.skipped !== "check") return null;
	if (typeof value.by !== "string" || !STARTED_NOW_BY_RE.test(value.by)) return null;
	return { skipped: value.skipped, by: value.by };
}

/**
 * Issue #1409: a record's `thinking`, `{ requested, effective }`, or `{ requested: null, effective, skipped }` for a
 * trigger's job whose pickup could not read the triggers file (`THINKING_SKIPPED_REASONS`), or null when neither. Both are closed
 * words from pi's seven, REBUILT here: `requested` off the job's own data (a value outside the list records nothing,
 * since such a job was refused before it ran), `effective` off the runner's exit line (`parseExitThinkingLevel`), null when
 * none was reported.
 */
export function recordedThinking(requested, effective, skipped = null) {
	const ran = typeof effective === "string" && FORK_THINKING_LEVELS.includes(effective) ? effective : null;
	if (typeof requested === "string" && FORK_THINKING_LEVELS.includes(requested)) return { requested, effective: ran };
	// Failed open and said (AGENTS.md): a trigger's job whose pickup could not read the triggers file ran as it arrived.
	if (THINKING_SKIPPED_REASONS.includes(skipped)) return { requested: null, effective: ran, skipped };
	return null;
}

/** Issue #1309 part 3: a follow-up's `{ try, of, cause, fresh? }` off its job data, or null for any other job. `fresh`: without the earlier conversation (issue #1569). */
export function recordedFollowUp(value) {
	const got = followUpOfJob(value);
	return got === null ? null : { try: got.try, of: got.of, cause: got.cause, ...(got.fresh === true && { fresh: true }) };
}

export function buildRecord({ job, result, error, startedAt, endedAt, host = null, defaultBackend = null, project = null, size = null, capacity = null, earlier = null, maxTurns = null, limits = null, touchTracking = false, startedNow = null, agent: ranAgent = null, pausedMs = 0 }) {
	const data = job.data ?? {};
	const fork = recordedFork(data.fork, sourceModel(result, error));
	const kind = data.kind ?? job.name;
	const source = result ?? error ?? {};
	// The level the job asked for: its own data's, else the one the pickup read from its live trigger (`thinkingRequested`, issue #1409).
	const thinking = recordedThinking(data.thinkingLevel ?? source.thinkingRequested, source.thinkingLevel, source.thinkingSkipped);
	const progress = recordedProgress(source.progress);
	const recoveryOf = recordedRecoveryOf(data.recoveryOf);
	const recovered = recordedRecovered(source.recovered);
	const checkpoints = recordedCheckpoints(source.checkpoints);
	// Issue #646: only for a job that armed `run.steer`, so no other record can carry either key.
	const steered = data.steer === true ? recordedSteered(source.steered) : null;
	const steerSkipped = data.steer === true && STEER_SKIPPED_REASONS.includes(source.steerSkipped) ? source.steerSkipped : null;
	// Issue #712: on every job, since any job's transcript can be skipped; absent on every venue that streams it.
	const liveSkipped = LIVE_SKIPPED_REASONS.includes(source.liveSkipped) ? source.liveSkipped : null;
	// Issue #1147: what the running job's egress check did, on a job with a network of its own; absent where it did nothing.
	const egressProxy = recordedEgressProxy(source.egressProxy);
	// Issue #1355: the steps the run's skill declares and which of them it reported (skill-steps.mjs).
	const skillSteps = recordedSkillSteps(source.skillSteps);
	// Issue #920: what a forge job's /artifacts folder left, numbers only (artifacts-record.mjs).
	const artifacts = recordedArtifacts(source.artifacts);
	// Issue #712: the OpenShell venues' policy facts, held to the venue the job resolved to, and the secrets profile.
	const backend = resolveBackendName(data, defaultBackend);
	const openshell = recordedOpenshell(source.openshell, backend);
	const secretsProfile = recordedSecretsProfile(data);
	const needs = recordedNeeds(data, source.requires);
	const lacks = recordedLacks(source.lacksLabels);
	const agentLacks = recordedAgentLacks(source.lacksGuarantees);
	// Issue #1778: which agent, where it was not pi, and the tools it was refused.
	const agent = recordedAgent(source.agent ?? ranAgent);
	const refusedTools = agent !== null && source.reason === AGENT_TOOL_REFUSED ? recordedRefusedTools(source.refusedTools) : null;
	const secretFiles = recordedSecretFiles(source.secretFiles);
	// Issue #704: only for a job whose project has a secret bundle, so no other record can carry either key.
	const bundle = recordedBundle(source.bundle);
	if (bundle !== null && !Object.hasOwn(OPENSHELL_VENUE_MODES, backend)) delete bundle.placeholderNames;
	// Issue #1311: what the container was handed besides. A name the bundle brought is said by `bundle`, and one its automation shadowed by both.
	const credentials = recordedCredentials(source.credentials, { bundled: bundle === null ? [] : bundle.variables.filter((name) => !bundle.shadowed.includes(name)), layered: Object.hasOwn(OPENSHELL_VENUE_MODES, backend) });
	const bundleSkipped = bundle === null && BUNDLE_SKIPPED_REASONS.includes(source.bundleSkipped) ? source.bundleSkipped : null;
	const loaded = recordedLoaded(source.loaded);
	const knowledge = recordedKnowledge(source.knowledge);
	const notes = recordedNotes(source.notes);
	const privateEndpoints = recordedPrivateEndpoints(source.privateEndpoints);
	const jobCreatedAt = jobCreatedAtOf(job);
	return {
		jobId: job.id,
		// Internal references can refuse before they resolve to a local execution envelope. Keep the public
		// forge/local vocabulary intact; purpose below identifies this analysis without inventing a forge kind.
		kind: kind === "question-grouping" || kind === "answer-draft" || kind === "model-pool-check" || kind === "dispatcher-decision" || kind === "merge-review" || kind === "council" || kind === TASK_DRAFT_KIND || kind === FIX_DRAFT_KIND ? null : kind ?? null,
		target: targetFor(kind, data),
		flow: data.flow ?? null,
		startedAt: startedAt ?? null,
		endedAt: endedAt ?? null,
		outcome: result ? (result.outcome ?? null) : "failed",
		reason: recordReasonOf({ result, error }),
		exitCode: source.exitCode ?? null,
		turns: source.turns ?? null,
		// Token accounting (INT-RUN-HISTORY-FILE-CONTRACT): additive and nullable, an explicit literal, no
		// spread. The runner's per-job usage totals `{ input, output, total, cost }`, or null when the
		// container died before the exit line. PII-free -- integer token counts and numeric cost only.
		tokens: source.tokens ?? null,
		// Usage ledger (INT-RUN-HISTORY-FILE-CONTRACT): all three additive and nullable on the
		// tokens/session precedent, explicit literals, no spread. `usage` is the charset-validated
		// per-model ledger recovered from the exit line exactly as `tokens` is -- but through
		// parseExitUsage's REBUILD, so every provider/model id in it has already passed the lowercased
		// allowlist before it can reach this literal. `provider`/`model` beside it are HOST-effective
		// dispatch facts -- overlay-resolved by the processor, never container strings -- which is what
		// lets a catch-path or pre-exit-line death still attribute the spend it incurred.
		usage: source.usage ?? null,
		provider: source.provider ?? null,
		model: source.model ?? null,
		...(typeof source.modelRole === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(source.modelRole) ? { modelRole: source.modelRole } : {}),
		...(recordedCanary(data.canary) ? { canary: recordedCanary(data.canary) } : {}),
		...(MODEL_WHY.includes(source.modelWhy) ? { modelWhy: source.modelWhy } : {}),
		...(recordedModelSelection(source.modelSelectionInfo) ? { modelSelection: recordedModelSelection(source.modelSelectionInfo) } : {}),
		...(providerFailureOf(source.providerFailure) ? { providerFailure: providerFailureOf(source.providerFailure) } : {}),
		...(modelRolesTelemetryOf(source.modelRoles) ? { modelRoles: modelRolesTelemetryOf(source.modelRoles) } : {}),
		// Issue #1233: which candidate each role took on this host, the class it settled on and the roles left out.
		...(roleChoiceOf(source.roleChoice) ? { roleChoice: roleChoiceOf(source.roleChoice) } : {}),
		...(recordedLogins(source.logins) ? { logins: recordedLogins(source.logins), ...(source.loginsIdle === true ? { loginsIdle: true } : {}) } : {}),
		// Issue #1847: the helpers this run went without, and why. Model names a person wrote, closed words and a time.
		...(recordedMissingHelpers(source.helpersMissing) ? { helpersMissing: recordedMissingHelpers(source.helpersMissing) } : {}),
		// Issue #1843: beside the agent it was, which no record of pi's has.
		...(recordedPlanUsed(source.planUsed) && (agent !== null || recordedAgent(source.planUsedBy) !== null) ? { planUsed: recordedPlanUsed(source.planUsed), ...(agent === null ? { planUsedBy: recordedAgent(source.planUsedBy) } : {}) } : {}),
		budgetReserved: source.budgetReserved ?? null,
		// The ATTEMPT NUMBER, 1-based: the first run of a job is 1, its retry 2 (ledger item, issue #464 round). Every
		// record is written while the job is still processing, where BullMQ's `attemptsMade` counts the attempts FINISHED
		// before this one (it increments in moveToFinished/moveToFailed, measured against bullmq 5.80.4), so it read 0 on
		// a first attempt and 1 on the last of two, and the panel's "attempt 1" named the retry. +1 is the number an
		// operator reads, and what the worker's own `job_failed` log line already shows (logged after the increment).
		attempt: (Number.isInteger(job.attemptsMade) && job.attemptsMade >= 0 ? job.attemptsMade : 0) + 1,
		// Chain telemetry (INT-RUN-HISTORY-FILE-CONTRACT): additive and nullable, explicit literals, no spread.
		// parentJobId/chainDepth come from a chained child's own job.data; chainRefused counts a PARENT's
		// /outbox requests that were refused. A chain refusal is pre-enqueue of the child, so the `reason` enum
		// stays untouched -- chainRefused is a separate int count, never a terminal reason.
		parentJobId: data.parentJobId ?? null,
		chainDepth: data.chainDepth ?? null,
		chainRefused: source.chainRefused ?? null,
		// Issue #1254: a run drive's real starts queued says so, with its project and the roadmap it started from. Absent on
		// every other run, so their records are what they were.
		...(data.startedBy === "roadmap-drive" && typeof data.roadmapDrive?.project === "string" && { startedBy: "roadmap-drive", roadmapDrive: { project: data.roadmapDrive.project, roadmap: typeof data.roadmapDrive.roadmap === "string" ? data.roadmapDrive.roadmap : null } }),
		// Issue #1358: a run a person started by making its task in the console: for which project, which console token confirmed
		// it, and which of the run's options they chose for it alone. The operator's own names; none of the task's words, nor how many
		// pictures came with it (issue #1697), which an earlier release's reader would take the whole mark for none by. Absent on every other run.
		...(data.startedBy === NEW_TASK_STARTED_BY && newTaskOfJob(data.newTask) !== null && { startedBy: NEW_TASK_STARTED_BY, newTask: newTaskOfJob({ ...data.newTask, pictures: undefined }) }),
		// Issue #1268: a run a learning automation started: which one, its workflow, the step that asked and the start's own record. An
		// investigation says the same from the reference its watch job carries. Absent on every other run.
		...(startOfRun(data) !== null && { startedBy: DISPATCHER_STARTED_BY, dispatcherStart: startOfRun(data) }),
		// Issue #1241: a run that goes on by what its project's council settled, and no person: off the decision in the request's own store,
		// which the processor read at the pickup. It may have been drive's run first, which its `roadmapDrive` then still says.
		...(source.approval?.actorKind === "council" || source.question?.by === "council" ? { startedBy: "council" } : {}),
		// Issue #1309 part 3: a run the worker sent back to its own pull request: which try of how many, and for what. Two
		// integers and a closed word; no check, no commit, no branch. Absent on every other run.
		...(recordedFollowUp(data.followUp) ? { followUp: recordedFollowUp(data.followUp) } : {}),
		// Issue #1336: a person started this held job now, skipping its date or its wait check, and who. Absent on every
		// other run, so their records are what they were.
		...(recordedStartedNow(startedNow) ? { startedNow: recordedStartedNow(startedNow) } : {}),
		// Issue #1699: how much of it the run waited for a person in its own sandbox, so that how long a run works is known of its record alone.
		...(Number.isSafeInteger(pausedMs) && pausedMs > 0 ? { pausedMs } : {}),
		// Replica telemetry (INT-RUN-HISTORY-FILE-CONTRACT, REQ-REPLICA-RUNS): additive and nullable, explicit
		// literals beside the chain fields they mirror, no spread. Both come from this job's own `job.data`
		// and both are INTEGERS -- which is why they can be here at all: the record is PII-free by
		// construction and a replica index carries nothing attacker-chosen. The branch name they imply is
		// deliberately not stored, for the reason `session` states one group below.
		replica: data.replica ?? null,
		replicas: data.replicas ?? null,
		// Trigger attribution (INT-RUN-HISTORY-FILE-CONTRACT, issue #54): additive and nullable, explicit
		// literals beside the replica fields whose admissibility argument they reuse, no spread. Both read
		// the receiver's harness-computed `matched` from this job's own `job.data.trigger`: `index` is the
		// raw triggers-array position of the entry that fired (cron entries counted) and `type` that entry's
		// `on.type` -- an INTEGER and a FIXED ENUM ("label" | "comment" | "pull_request"), nothing
		// attacker-chosen. The third `matched` key (`label`/`phrase`/`action`) is DELIBERATELY absent:
		// a label that satisfied an `any` predicate is collaborator-applied payload text, and `type`
		// already names the route. Cron jobs carry `trigger: { id, pattern }` with no `matched`, so both
		// stay null there on purpose -- a cron run's attribution is already exact via its
		// `repeat:<id>:<millis>` jobId (see makeFindPreviousRun), and that join also works retroactively
		// over the whole retention window, which a new record field cannot.
		triggerIndex: data.trigger?.matched?.index ?? null,
		triggerType: data.trigger?.matched?.type ?? null,
		// Session telemetry (INT-RUN-HISTORY-FILE-CONTRACT): additive, nullable, an explicit literal, no
		// spread. `{ resumed, reason, bytes }` -- a boolean, a fixed enum and an integer. THE KEY AND THE
		// BRANCH NAME ARE DELIBERATELY ABSENT: this record's PII-free-by-construction property rests on it
		// holding no attacker-chosen string, and a branch name is exactly that.
		session: source.session ?? null,
		// Which machine ran this (issue #57). Additive, nullable, an explicit literal, TAIL position: every
		// prior addition took the tail, and "field order is the serialisation order" is this record's
		// contract, so the tail is the only placement that leaves twenty-four existing positions untouched.
		// Unconditional rather than a conditional spread, on the same contract sentence and on the
		// `tokens`/`usage`/`session` precedent that null-with-the-key-present is this record's normal case.
		//
		// ADMISSIBILITY, which has to engage this record's own sentences rather than sidestep them. The
		// PII-free-by-construction property rests on holding NO ATTACKER-CHOSEN STRING, and `host`
		// satisfies that absolutely: there is no path from a webhook payload, an issue body, a branch name
		// or a folder to this value. It is fixed once at boot from one environment variable against a
		// charset that excludes `/` and `\`, so it cannot even be path-shaped -- which is the property
		// `targetFor` drops a local folder to its basename to get.
		//
		// What it is NOT is anonymous, and that is worth writing down rather than glossing. The default is
		// `os.hostname()`, and on a personal machine a hostname is often a person's name. The honest word
		// is OPERATOR-DISCLOSED: the operator names their own machines, this record is written to their own
		// disk, that name is already on every packet the machine sends, and `PI_WORKER_NAME` is the
		// documented answer for anyone who wants something else here.
		//
		// Passed in rather than read from a module-level value, so `buildRecord` stays pure and every
		// existing caller keeps getting `null` without knowing this field exists.
		host,
		// Which VENUE it resolved to (issue #277). Additive, an explicit literal, TAIL position after `host`,
		// on host's own argument: field order is the serialisation order, so the tail leaves twenty-five
		// existing positions untouched. Unconditional, on the same `tokens`/`usage`/`session` precedent.
		//
		// THE RESOLVED NAME, NEVER THE RAW FIELD. `data.backend` is ABSENT for every trigger that names no
		// venue, which is nearly all of them, and an absent key would mean "whatever the default was that
		// day" -- exactly what a record exists not to mean. `resolveBackendName` is the registry's own
		// expression, so what this records is what dispatch chose rather than a second opinion of it.
		//
		// ON A JOB REFUSED BEFORE ANY CONTAINER, it is still the venue the job RESOLVED to, not a claim that a
		// container ran there; `outcome` and `reason` say whether one did, the way `provider`/`model` above
		// still attribute a catch-path death. A `backend-unblessed` refusal therefore records the unblessed
		// name -- the default would be false (the registry never falls back) and a null would discard the
		// one fact that refusal is about.
		//
		// ADMISSIBLE for the reason `processor.mjs` gives where it logs the same name: a backend name is
		// operator-authored config checked against a charset at load, never payload. `null` only where no
		// default was passed (a dependency-injection seam; `recordRun` in start.mjs always passes one) or
		// where the job data carries an explicit null, which no producer writes and the blessed gate refuses.
		backend,
		// The dollar reservation's outcome (issue #501, INT-RUN-HISTORY-FILE-CONTRACT). Additive, nullable, an explicit
		// literal REBUILT here (never the source's object), TAIL position after `backend` on the same contract: field order
		// is the serialisation order. `{ reservedMicros, settledMicros, basis, modelBasis }`: two integers of micro-dollars,
		// one fixed token (`metered` | `floor` | `refunded` | `unreserved`), and `modelBasis`, how the per-model windows
		// settled (`metered` | `floor` | `refunded`, null when the job held none). Null when no dollar window applied to the job (no dollar setting, or a
		// refusal before the reservation step), which is every record of a deployment that sets none. Issue #761: then
		// `reservedIn`, `{ day?, week?, month?, valkey }`, only where the job's settled amount is in a deployment window
		// (`deploymentWindowsOf`), for doctor's reset check; absent otherwise.
		dollars: dollarsOf(source.dollars),
		...(recordedWatchDecision(data.watch?.decision ?? source.decision) ? { decision: recordedWatchDecision(data.watch?.decision ?? source.decision) } : {}),
		...(approvalRecordOf(source.approval) ? { approval: approvalRecordOf(source.approval) } : {}),
		// Issue #917: the question this run asked, answered or continued, and the ones it withdrew. Conditional, approval's
		// rule: a run that touched no question keeps exactly the record it had.
		...(questionRecordOf(source.question) ? { question: questionRecordOf(source.question) } : {}),
		...(questionsWithdrawnOf(source.questionsWithdrawn) ? { questionsWithdrawn: questionsWithdrawnOf(source.questionsWithdrawn) } : {}),
		// Issue #1238: the parked request's priority and counts, beside its approval or question. Conditional, their rule.
		...(requestRecordOf(source.request) ? { request: requestRecordOf(source.request) } : {}),
		// The refusal's detail (PR #558, the end-of-round check of #501 and #502): which rule of the reason refused the job, the same fixed token
		// the worker's log line carries, e.g. `overlay-link` under `model-unknown`, so the drill-in can tell the
		// deployment's file from the job's model. Additive, nullable, an explicit literal, TAIL position after `dollars`
		// on the same contract. A token of the fixed charset (`WHY_RE`) or null, never a free string, so the record stays
		// PII-free by construction; null for every reason that carries no detail.
		why: typeof source.why === "string" && WHY_RE.test(source.why) ? source.why : null,
		// The job's project (issue #499, INT-PROJECTS-FILE-CONTRACT). Additive, nullable, an explicit literal, TAIL position
		// after `why` on the same contract. The project's ID only, never its `name`: the id is operator-authored and
		// charset-checked (`PROJECT_ID_RE`), never payload, the argument `host` and `backend` make, so the record stays
		// PII-free by construction; the name is free text and has no path here. Passed in, resolved at the pickup gate
		// (start.mjs `recordRun`), so `buildRecord` stays pure. Anything that is not a well-formed id records null.
		project: isProjectId(project) ? project : null,
		// The priorities plan a completed portfolio job wrote (issue #505, INT-RUN-HISTORY-FILE-CONTRACT). Additive, nullable,
		// an explicit literal REBUILT here, TAIL position after `project` on the same contract. `{ outcome, reason, planId,
		// clamped }`: a fixed outcome, a fixed reason or null, a 16-hex content hash or null, a boolean. Null for every
		// run that left no `/outbox/priorities.json` and was no confirmed portfolio job, which is every run of a deployment
		// with no portfolio trigger; a confirmed one that wrote none says `plan-absent` (issue #507). Never
		// the plan's weights or its reasons: those are in the allocation audit file, and a reason is agent text.
		plan: planOf(source.plan),
		// Issue #1254: only on a roadmap job's record, so every other record keeps its shape.
		...(roadmapUpdateOf(source.roadmapUpdate) !== null && { roadmapUpdate: roadmapUpdateOf(source.roadmapUpdate) }),
		...(viewProposalOf(source.viewProposal) !== null && { viewProposal: viewProposalOf(source.viewProposal) }),
		// What the container used (issue #596, INT-RUN-HISTORY-FILE-CONTRACT): peak memory, OOM kills, memory pressure, CPU
		// time and throttling, peak processes, read by the runner from its own cgroup just before its exit line. Additive,
		// nullable, an explicit literal REBUILT here, TAIL position after `plan` on the same contract. Integers only, so
		// PII-free by construction. A runner killed before its line still has one: the image's supervisor reads the cgroup
		// when it reports the death, so a job killed for memory carries the block that shows it. Null when no exit line
		// carried it: an older image, one whose supervisor died too, or a venue that hides the cgroup. Produced inside the
		// job's container, so a job can inflate every number: advisory (docs/insights.md).
		resources: rebuildResources(source.resources),
		// Issue #796: a canary's candidate and what the runner said of it. An exact name and version, validated, and a closed word: no attacker-chosen string. Absent on every other run.
		...(recordedPackageCanary(data.packageCanary, source.canaryLoad) ? { packageCanary: recordedPackageCanary(data.packageCanary, source.canaryLoad) } : {}),
		// The size the job was given (issue #596, INT-RUN-HISTORY-FILE-CONTRACT): `{ memMiB, cpuCenti, source }`, resolved
		// at the pickup gate from the limits snapshot and passed in beside `project` (start.mjs `recordRun`), so the record
		// says what the job was promised next to what it used (`resources`). Additive, nullable, an explicit literal REBUILT
		// here (`recordedJobSize`), TAIL position after `resources` on the same contract. Two integers and a fixed word
		// (`project` | `env` | `default`), so PII-free by construction. Present on every record written after the pickup
		// gate, including a refusal there that started no container (it is the size the job WOULD have had); null on a record
		// written before it (the wait gate's refusals) and from a caller that passes none.
		size: recordedJobSize(size),
		// The host budget a never-fits refusal judged the size against (issue #596, phase 2, INT-RUN-HISTORY-FILE-CONTRACT):
		// `{ memMiB, cpuCenti, hostShare }`, so the record names BOTH sizes where the forge comment names neither. Additive,
		// nullable, an explicit literal REBUILT here (`recordedHostBudget`), TAIL position after `size` on the same
		// contract. Each budget an integer, `"off"` for a dimension switched off, or null for one unknown (the OTHER dimension
		// refused: an off or unknown dimension never refuses by itself); `hostShare` an integer or null. Present only on
		// the `job-size-exceeds-host` and `-share` records; null on every other.
		hostBudget: recordedHostBudget(source.hostBudget),
		// When the job became ELIGIBLE to run (issue #599, INT-RUN-HISTORY-FILE-CONTRACT), so `startedAt - queuedAt` is how
		// long it waited for a slot. Additive, nullable, an explicit literal, TAIL position after `hostBudget` on the same
		// contract. `job.timestamp + opts.delay`, not `job.timestamp` alone: BullMQ's job scheduler creates the next cron
		// job when the current one runs, stamped with that moment and delayed until it is due (job-scheduler.js
		// `getNextJobOpts`), so the timestamp alone made a daily trigger read as a day of waiting. `opts.delay` is the
		// delay the job was ADDED with and survives a `moveToDelayed` (a pause, a deferral) and a retry, while `job.delay`
		// is rewritten by both (measured against bullmq 5.80.4 on Valkey, worker/test/queued-at.integration.test.mjs), so
		// a pause window and a deferral count as waiting, which they are. Null for a job held on `run.waitFor` (a wait its
		// trigger asked for is not a wait for capacity) and for a retry (its wait would include the earlier attempt). An
		// ISO string or null, a number's rendering, so PII-free.
		queuedAt: queuedAtOf(job),
		// What this host offered when the job took its slot (issue #599, INT-RUN-HISTORY-FILE-CONTRACT): `{ slots, memMiB,
		// cpuCenti, cpus }`, the live PI_CONCURRENCY, the host budget as `hostBudget` above maps it, and the CPUs the OS
		// reports. Additive, nullable, an explicit literal REBUILT here (`recordedCapacity`), TAIL position after `queuedAt`.
		// Passed in by the processor only once the job is ADMITTED (index.mjs, where `startedAt` is set), so it is also
		// the record's own answer to "did this run hold a slot": null on every refusal before one, which is what
		// lets a capacity report tell a run from a refusal without guessing from the wall time (capacity.mjs).
		capacity: recordedCapacity(capacity),
		// The slot time of this job's EARLIER attempts (issue #599, INT-RUN-HISTORY-FILE-CONTRACT), which a retry's record
		// would otherwise erase: it overwrites the same file and the same mirror key. `[{ host, startedAt, endedAt, memMiB,
		// cpuCenti }]`, at most `EARLIER_MAX`, newest last, read by the processor from the previous record BEFORE this one
		// replaces it (`earlierFrom`) and passed in. Additive, nullable, an explicit literal REBUILT here, TAIL position after
		// `capacity`. A worker name, two ISO instants and two integers per entry: never the earlier attempt's dollars,
		// tokens or usage, so every cost reader, which reads the top-level fields only, counts nothing twice. Null on a
		// first attempt and when the previous record held no slot or could not be read.
		earlier: recordedEarlier(earlier),
		// Whether the FIRST attempt stalled and this pickup re-ran it (issue #599): BullMQ raised `stalledCounter`, not
		// `attemptsMade`, so that pickup wrote no record and its slot time is in none. A stall after a failed attempt is a
		// retry like any other (its earlier attempt's record is carried in `earlier`), so it is false there. A boolean,
		// TAIL position after `earlier`, so the capacity report can say how many runs that is.
		stalledRepick: Number.isInteger(job.stalledCounter) && job.stalledCounter > 0 && !(Number.isInteger(job.attemptsMade) && job.attemptsMade > 0),
		// Where the run got to (issue #644, INT-RUN-HISTORY-FILE-CONTRACT): the turns, steps, failed and interrupted steps,
		// tool time, the phase count and last phase index, and the steps per tool under a closed set of names, from the
		// worker's own reading of the transcript (run-progress.mjs). REBUILT here (`recordedProgress`), TAIL position after
		// `stalledRepick`. Integers and closed keys only: no phase name, note or tool name the model chose can reach it,
		// so the record stays PII-free by construction. Read from a file the agent can write, so advisory, like
		// `resources`. A CONDITIONAL key, unlike its neighbours: present only when the reducer ran for this job (the
		// switch on and a transcript file present), so every record of a run without it is byte-identical to before.
		...(progress !== undefined ? { progress } : {}),
		// Durable runs (issue #645, INT-RUN-HISTORY-FILE-CONTRACT), TAIL position after `progress`, each a CONDITIONAL key
		// like it, so a record of a job that never armed `run.recover` is byte-identical to before. Integers and fixed
		// enums only, every one REBUILT here, never the source's object:
		//   - `recoveryOf`: the base run's queue id, off this job's own data (a recovery job, `<runId>.r<n>`, writes its
		//     own record beside the base's). The id class the record's own `jobId` already is, charset-checked;
		//   - `recovered`: where the checkpoint came from (`live` | `exit` | `salvage`), the recovery number, the crashed
		//     attempt's container number and checkpoint seq, and the runner's orphan counts;
		//   - `recoverSkipped`: why an armed job ran without recovery (RECOVER_SKIPPED_REASONS);
		//   - `checkpoints`: how many checkpoints this attempt wrote, failed and skipped.
		...(recoveryOf !== null ? { recoveryOf } : {}),
		...(recovered !== null ? { recovered } : {}),
		...(RECOVER_SKIPPED_REASONS.includes(source.recoverSkipped) ? { recoverSkipped: source.recoverSkipped } : {}),
		...(checkpoints !== null ? { checkpoints } : {}),
		...(fork !== null ? { fork } : {}),
		...(source.forkSource && typeof source.forkSource.saved === "boolean" ? { forkSource: forkArchiveFact(source.forkSource) } : {}),
		// Issue #1409: the thinking level the job asked for (its trigger's `run.thinkingLevel`, or a fork's chosen one) and the
		// one its session ran at after pi's clamp to the attempt's model (null where no container reported one: a refusal
		// before start, a container that died first). CONDITIONAL, so a job that asked for none keeps the record it had.
		...(thinking !== null ? { thinking } : {}),
		// Steering (issue #646, INT-RUN-HISTORY-FILE-CONTRACT), TAIL position after the durable-run keys, CONDITIONAL like
		// them and only for a job whose data says `steer: true`, so every other record is byte-identical to before:
		//   - `steered`: how many of the run's messages were delivered (a verified ack), late (the run ended first) and
		//     withdrawn, counted off the inbox at the final outcome. Three integers, REBUILT (`recordedSteered`);
		//   - `steerSkipped`: why an armed job ran without steering (STEER_SKIPPED_REASONS), a fixed enum.
		...(steered !== null ? { steered } : {}),
		...(steerSkipped !== null ? { steerSkipped } : {}),
		// Project secret bundles (issue #704, INT-RUN-HISTORY-FILE-CONTRACT), TAIL position after the steering keys,
		// CONDITIONAL like them, so a record of a job whose project has no bundle is byte-identical to before:
		//   - `bundle`: `{ id, variables, shadowed }`, NAMES only, REBUILT (`recordedBundle`), and on an OpenShell venue
		//     `placeholders` and `plain`, two counts (issue #704 part 3);
		//   - `bundleSkipped`: why the job ran without its project's bundle (BUNDLE_SKIPPED_REASONS), a fixed enum.
		...(bundle !== null ? { bundle } : {}),
		...(secretFiles !== null ? { secretFiles } : {}),
		...(bundleSkipped !== null ? { bundleSkipped } : {}),
		// The live transcript (issue #712, INT-RUN-HISTORY-FILE-CONTRACT), TAIL position after the bundle keys, CONDITIONAL
		// like them, so a record of a run whose transcript streamed (or that no reader asked for) is byte-identical:
		//   - `liveSkipped`: why the run had no live transcript (LIVE_SKIPPED_REASONS), a fixed enum.
		...(liveSkipped !== null ? { liveSkipped } : {}),
		// OpenShell run facts and the secrets profile (issue #712, INT-RUN-HISTORY-FILE-CONTRACT), TAIL position after
		// `liveSkipped`, CONDITIONAL like it, so a record of any other venue, or of a job that armed no secrets, is
		// byte-identical to before:
		//   - `openshell`: `{ mode, ruleHosts, ruleHostCount, providers, placeholders }`, REBUILT (`recordedOpenshell`),
		//     host names that are operator config and counts, on the two OpenShell venues only;
		//   - `secretsProfile`: the profile NAME `run.secrets` resolved through (`recordedSecretsProfile`).
		...(openshell !== null ? { openshell } : {}),
		...(secretsProfile !== null ? { secretsProfile } : {}),
		// Effective turn budget captured at pickup, not the settings as they stand when the run ends (#747): a whole number,
		// or the word for a run that had no turn limit (issue #1456).
		...(isTurnLimit(maxTurns) ? { maxTurns } : {}),
		// Issue #1456: the word, for a run whose automation lifted its own dollar cap, so its page can say so; absent on every other
		// record, which is byte for byte what it was. An older reader drops it, and `v` stays 1.
		...(isNoLimit(data.maxCostUsd) ? { maxCostUsd: NO_LIMIT } : {}),
		// Both an unresolved internal reference's refusal and its resolved classifier run stay out of workload
		// rates. Keep their ordinary history and spend: analysis must not improve the rate by adding idle runs.
		...(kind === "question-grouping" || data.purpose === "zero-touch-grouping" && data.questionGrouping ? { purpose: "zero-touch-grouping" } : {}),
		// Issue #1108: a model pool check, its reference without the cap, so Models and doctor find the newest result for a
		// row's candidate (`paidResultOf`); out of workload rates like the grouping job.
		...(isModelPoolCheck(data) && modelPoolCheckRefOf(data.modelPoolCheck) ? { purpose: "model-pool-check", modelPoolCheck: (({ index, candidate, rowDigest }) => ({ index, candidate, rowDigest }))(modelPoolCheckRefOf(data.modelPoolCheck)) } : {}),
		// Issue #1097: a dispatcher decision names its dispatcher; out of workload rates like the grouping job. The event it
		// decides is the dispatcher journal's, never the record's.
		...((data.purpose === "dispatcher-decision" || kind === "dispatcher-decision") && /^[a-z][a-z0-9-]{0,47}$/.test(data.dispatcherDecision?.dispatcherId ?? "") ? { purpose: "dispatcher-decision", dispatcherDecision: { dispatcherId: data.dispatcherDecision.dispatcherId } } : {}),
		// Issue #834: a merge grant's review; its target names the pull request, and it is out of workload rates.
		...(data.purpose === "merge-review" || kind === "merge-review" ? { purpose: "merge-review" } : {}),
		// Issue #1240: a project's council, by its record's id alone (a digest), and out of workload rates. The votes, the count and
		// what came of them are that record's (INT-COUNCIL-RECORD), never this one's.
		...((data.purpose === "council" || kind === "council") && /^[a-f0-9]{64}$/.test(data.council?.id ?? "") ? { purpose: "council", council: { id: data.council.id } } : {}),
		// Issue #1358: a draft of a task; nothing of the person's words or of what it wrote, and out of workload rates.
		...(isTaskDraft(data) ? { purpose: TASK_DRAFT_KIND } : {}),
		// Issue #1314: a drafted fix; nothing of the kept questions or of the sentence, and out of workload rates.
		...(isFixDraft(data) ? { purpose: FIX_DRAFT_KIND } : {}),
		...(data.purpose === "answer-draft" && ANSWER_RUN_RE.test(data.answerDraft?.runId ?? "") && ANSWER_ID_RE.test(data.answerDraft?.ruleId ?? "") ? { purpose: "answer-draft", answerDraft: { sourceRunId: data.answerDraft.runId, ruleId: data.answerDraft.ruleId } } : {}),
		...(touchTracking ? { touchTrackingVersion: 1, touchScopeId: touchScopeOf(data, host) } : {}),
		...(Array.isArray(source.touches) ? { touches: source.touches.slice(0, 16).map(cleanTouch).filter(Boolean) } : {}),
		...(source.touchLineageSkipped === "source-unavailable" ? { touchLineageSkipped: "source-unavailable" } : {}),
		// What the run loaded (issue #800, INT-RUN-HISTORY-FILE-CONTRACT): REBUILT (`recordedLoaded`), a display no decision
		// reads. CONDITIONAL, TAIL position after the touch keys, so a refusal before the image was known, and every older
		// record, is byte-identical to what it was. Names only from what the deployment staged and configured, and counts
		// for what a repository holds. A repository extension can still forge what the line alone says, each held to a
		// closed shape (loaded-record.mjs says which and what is left).
		...(loaded !== null ? { loaded } : {}),
		// Issue #1317: what a job of a trigger with `run.knowledge` was told, `{ given, stale, left }` as counts or `{ skipped }`, and what one
		// with `run.proposeNotes` proposed, `{ proposed, kept, why? }`. Counts and closed words: no title, text, path or person is on the
		// record. Absent on a run whose trigger asks for neither, and on every record of an older build, which is not "none".
		...(knowledge !== null ? { knowledge } : {}),
		...(notes !== null ? { notes } : {}),
		...(validLocalEvent(data.localEvent) ? { localEvent: { id: data.localEvent.id, forge: data.localEvent.forge, type: data.localEvent.type, digest: data.localEvent.digest } } : {}),
		// Issue #918: the private endpoints this run's container was granted, and what enforced the grant: only on a run
		// that held one, so every other record is byte-identical. Operator ids, never a host or a port.
		...(privateEndpoints !== null ? { privateEndpoints } : {}),
		// When the job under this id was created (issue #811, INT-RUN-HISTORY-FILE-CONTRACT): BullMQ's `job.timestamp`, the
		// add's moment, kept across every retry, stall and deferral of the job, as an ISO string. An id comes back after a
		// lost queue and a hand redelivery, while an older job's touch events stay in the touch index, so the Zero touch
		// view counts an event against this run only from this time on (less the clock skew), and never from an older job
		// under the same id. Not `queuedAt` (null on a retry, a stall and a `run.waitFor` job, and the moment the job became
		// ELIGIBLE, which a delay moves later), and not the record's `startedAt` (a touch during an earlier, stalled
		// attempt is this run's and predates it). CONDITIONAL, the last key before `v`: absent when the job carries no
		// representable timestamp, and a reader then applies no bound. Additive, so `v` stays 1. A number's rendering,
		// so PII-free.
		...(jobCreatedAt !== null ? { jobCreatedAt } : {}),
		// The limits the run ran under (issue #888, INT-RUN-HISTORY-FILE-CONTRACT): idle, stall and ceiling in whole minutes,
		// whether the activity watch bounded it or the 30-minute wall clock did (`basis`) and why (`why`), the counters'
		// channel and, from the worker's backstop, the last step and the last activity it saw (this worker's clock). REBUILT
		// (`recordedLimits`), closed keys and enums only. CONDITIONAL, after `jobCreatedAt`: present only for a job that was
		// admitted, so every refusal before a slot, and every older record, is byte-identical. Additive, so `v` stays.
		...(recordedLimits(limits) !== null ? { limits: recordedLimits(limits) } : {}),
		// A forge job's artifacts (issue #920, INT-RUN-HISTORY-FILE-CONTRACT): `{ kept, bytes, dropped }`, REBUILT
		// (`recordedArtifacts`), counts and closed reason tokens only, the files' names staying in the artifacts store's
		// manifest. CONDITIONAL, after `limits`: present only for a run that kept or dropped a file, so every other record is
		// byte-identical. Additive, so `v` stays.
		...(artifacts !== null ? { artifacts } : {}),
		// The first cost refusal's numbers (issue #985, INT-RUN-HISTORY-FILE-CONTRACT): `{ spentMicros, inflightMicros,
		// externalMicros, boundMicros }`, REBUILT (`costRefusalOf`), four integers, so PII-free by construction. The
		// processor sets it only beside a `cost-cap` record's `why`, off the same verified exit line. CONDITIONAL, after
		// `artifacts`: present only on such a record whose line carried the numbers, so every other record is
		// byte-identical. Additive, so `v` stays.
		...(costRefusalOf(source.costRefusal) !== null ? { costRefusal: costRefusalOf(source.costRefusal) } : {}),
		// The subscription providers whose calls this run made as notional (issue #1008, INT-RUN-HISTORY-FILE-CONTRACT):
		// those the worker marked for its container (a connection with no paid extra usage), so a reader can tell the
		// notional rows of `usage` from the billed ones. A closed list, REBUILT (`recordedNotionalProviders`), so PII-free
		// by construction. CONDITIONAL, after `costRefusal` (the tail when it was added): present only for a run whose
		// container held such a connection, so every other record is byte-identical. Additive, so `v` stays.
		...(recordedNotionalProviders(source.notionalProviders) !== null ? { notionalProviders: recordedNotionalProviders(source.notionalProviders) } : {}),
		// Where the main model's credential came from (issue #998, INT-RUN-HISTORY-FILE-CONTRACT): `{ source, variable? }`, the
		// container builder's answer for this attempt's container (the processor's `withMainCredential`), so a reader can
		// tell a spend on the deployment's key from one on the trigger's own. A closed word and, for `run-secret`, the
		// declared variable's name, REBUILT (`recordedMainCredential`), never a value. CONDITIONAL, after
		// `notionalProviders`: present only for a run whose container was built, so a refusal before it and every older
		// record are byte-identical. Additive, so `v` stays.
		...(recordedMainCredential(source.mainCredential) !== null ? { mainCredential: recordedMainCredential(source.mainCredential) } : {}),
		// The provider's own message beside a provider error (issue #1106, INT-RUN-HISTORY-FILE-CONTRACT): what the signed exit
		// line said for a refused credential or a provider's error, a used-up quota or budget among them, every secret value
		// the attempt held taken out and cut to PROVIDER_MESSAGE_MAX_CHARS (`providerMessageOf`, run-container.mjs), so the
		// record says why the provider refused without the transcript. The one field of provider text, a named residual of
		// the PII-free rule: never in a comment. CONDITIONAL, after `mainCredential`: present only for such an attempt, so
		// every other record is byte-identical. Additive, so `v` stays.
		...(recordedProviderMessage(source.providerMessage) !== null ? { providerMessage: recordedProviderMessage(source.providerMessage) } : {}),
		// The running job's egress check (issue #1147, INT-RUN-HISTORY-FILE-CONTRACT): `{ reattached, lost? }`, REBUILT
		// (`recordedEgressProxy`), a count and a closed word with its instant. CONDITIONAL, after `providerMessage`: present
		// only for a run whose check put the egress proxy back or found it gone, so every other record is byte-identical.
		// Additive, so `v` stays.
		...(egressProxy !== null ? { egressProxy } : {}),
		// The steps the run's skill declares (issue #1355, INT-RUN-HISTORY-FILE-CONTRACT), REBUILT (`recordedSkillSteps`):
		// the skill, where the job loaded it from, the commit of a repository's, and either its 1 to 12 steps with which of
		// them the run reported, or why they did not read. `steps[].name` is a named residual of the PII-free rule: text the
		// repository's reviewed file holds (or the operator's own), read before the agent ran, at most 64 characters with
		// none that does not show, so a page can draw a run's steps after the commit has moved on. Never the agent's words,
		// never in a comment, never handed to a model. CONDITIONAL, after `egressProxy`: present only for a run whose skill
		// declares steps, so every other record is byte-identical. Additive, so `v` stays.
		...(skillSteps !== null ? { skillSteps } : {}),
		// What the job asked of a machine (issue #1321, INT-RUN-HISTORY-FILE-CONTRACT): the tokens it was placed by at enqueue,
		// REBUILT from the job's own data (`recordedNeeds`), with the labels its refusal judged, names of operator config alone. CONDITIONAL, after `skillSteps`:
		// present only for a job that needs a profile, names a venue or requires a label, so every other record is
		// byte-identical. Additive, so `v` stays.
		...(needs !== null ? { needs } : {}),
		// Which of its labels the machine that refused it did not hold. CONDITIONAL, after `needs`: on that refusal alone.
		...(lacks !== null ? { lacks } : {}),
		...(agentLacks !== null ? { agentLacks } : {}),
		// Issue #1778 (INT-RUN-HISTORY-FILE-CONTRACT): the agent that ran it, or that it was refused for, and what that one was refused. CONDITIONAL, after
		// `agentLacks`: never for pi, so every other record is byte-identical. Additive, so `v` stays.
		...(agent !== null ? { agent } : {}),
		...(refusedTools !== null ? { refusedTools } : {}),
		// Why this failed attempt was not its job's end (issue #1422, INT-RUN-HISTORY-FILE-CONTRACT): the fault of the machine it
		// waits for, one closed word (`HOST_FAULT_CAUSES`). CONDITIONAL, after `lacks`: gone from the record once the job ends
		// without another run, and replaced with the record by that run. Additive, so `v` stays.
		...(HOST_FAULT_CAUSES.includes(source.hostWait?.cause) ? { hostWait: source.hostWait.cause } : {}),
		// How the forge tokens this attempt was handed ended (issue #1311, INT-RUN-HISTORY-FILE-CONTRACT): one closed word
		// (`FORGE_TOKEN_ENDS`). CONDITIONAL, after `hostWait`: present only for an attempt that was handed one, so a refusal before the
		// mint, a job without a forge token and every older record are byte-identical. Additive, so `v` stays.
		...(FORGE_TOKEN_ENDS.includes(source.forgeTokenEnd) ? { forgeTokenEnd: source.forgeTokenEnd } : {}),
		// What the model relay counted for this attempt, beside the meter's own count of the same calls (issue #1311,
		// INT-RUN-HISTORY-FILE-CONTRACT), REBUILT (`recordedRelay`): closed words and whole numbers. CONDITIONAL, after
		// `forgeTokenEnd`: present only for an attempt whose keys went through the relay, so every other record is
		// byte-identical. Additive, so `v` stays.
		...(recordedRelay(source.modelRelay, source.usage) !== null ? { relay: recordedRelay(source.modelRelay, source.usage) } : {}),
		// What the attempt's container was handed (issue #1311, INT-RUN-HISTORY-FILE-CONTRACT), REBUILT (`recordedCredentials`): per provider
		// a closed word, whose forge token, and the NAMES of its automation's secrets and of the forwarded variables. CONDITIONAL, after
		// `relay`: present only for an attempt whose container started, so every refusal is byte-identical. Additive, so `v` stays.
		...(credentials !== null ? { credentials } : {}),
		// What the run took of the credit that comes with its login's plan (issue #1606, INT-RUN-HISTORY-FILE-CONTRACT), REBUILT
		// (`recordedPlanCredit`): a login's id, two instants, two amounts and a closed word. CONDITIONAL, after `hostWait`: present only
		// for a run a credit paid for, so every other record is byte-identical. Additive, so `v` stays.
		...(recordedPlanCredit(source.planCredit) !== null ? { planCredit: recordedPlanCredit(source.planCredit) } : {}),
		// The record's version (issue #761, `RUN_RECORD_VERSION`), the LAST key on every record and after every conditional
		// key, so it stays last whatever a record carries and every earlier position is untouched. Unconditional: a reader
		// asks one key, and a missing one reads as 1.
		v: RUN_RECORD_VERSION,
	};
}

/**
 * Of two copies of one job's record (this host's file and the fleet's copy), the one a retry replaces: the HIGHER
 * `attempt` (a retry on another host writes its own copy there, so either side can be the newer attempt), an exact tie
 * broken by the later `endedAt` (run-mirror.mjs `mergeRuns`' rule), a remaining tie by the first given (the local file).
 * Either may be null; a non-object is none.
 */
export function newerRecord(a, b) {
	const ok = (r) => r !== null && typeof r === "object" && !Array.isArray(r);
	if (!ok(a)) return ok(b) ? b : null;
	if (!ok(b)) return a;
	const attempt = (r) => (Number.isInteger(r.attempt) ? r.attempt : 0);
	if (attempt(a) !== attempt(b)) return attempt(a) > attempt(b) ? a : b;
	const end = (r) => {
		const t = Date.parse(r.endedAt ?? r.startedAt ?? "");
		return Number.isFinite(t) ? t : -Infinity;
	};
	return end(b) > end(a) ? b : a;
}

/**
 * What a retry's record carries forward from the record it is about to replace: that record's own `earlier`, then its
 * own slot interval when it held a slot (`capacity` an object), each rebuilt; null when there is nothing.
 *
 * A record from a NEWER pi-dispatch (`recordReadable` false: a stalled job a newer host ran, picked up here) is read
 * by its core alone (`RECORD_CORE_FIELDS`): its own interval from `host`, `startedAt` and `endedAt`, sizes unknown, and
 * no `earlier` chain or `capacity`, whose meaning may have changed. Without `capacity` there is no telling whether it
 * held a slot, and the interval is kept anyway: a refusal before a slot is recorded as starting and ending at the moment
 * it refused, so it adds next to no slot time, while dropping the interval would lose the whole run of one that did.
 */
export function earlierFrom(previous) {
	if (previous === null || typeof previous !== "object" || Array.isArray(previous)) return null;
	if (!recordReadable(previous)) return recordedEarlier([{ host: previous.host, startedAt: previous.startedAt, endedAt: previous.endedAt }]);
	const carried = Array.isArray(previous.earlier) ? previous.earlier : [];
	const own = previous.capacity !== null && typeof previous.capacity === "object" && !Array.isArray(previous.capacity) ? [{ host: previous.host, startedAt: previous.startedAt, endedAt: previous.endedAt, memMiB: previous.size?.memMiB, cpuCenti: previous.size?.cpuCenti }] : [];
	return recordedEarlier([...carried, ...own]);
}

/**
 * When a job became eligible to run, as an ISO string, or null: `job.timestamp` plus the delay it was added with
 * (`opts.delay`, at least 0). Null for a job armed with `run.waitFor` (its wait is its trigger's own), for a retry
 * (`attemptsMade` above 0) or a pickup after a stall (`stalledCounter` above 0), and for any input that is not a
 * finite, representable instant.
 */
export function queuedAtOf(job) {
	if (waitArmed(job?.data)) return null;
	// A RETRY's wait would include its earlier attempt and that attempt's run (the add's moment is kept across attempts),
	// so only a first attempt says how long the job waited for a slot. `attemptsMade` counts attempts finished before.
	if (Number.isInteger(job?.attemptsMade) && job.attemptsMade > 0) return null;
	// A pickup after a STALL is the same: BullMQ raises `stalledCounter`, not `attemptsMade`, and the add's moment is kept.
	if (Number.isInteger(job?.stalledCounter) && job.stalledCounter > 0) return null;
	const at = addedDueMs(job);
	return at === null ? null : new Date(at).toISOString();
}

/** The moment a job was added for, in ms, or null: its `timestamp` plus the delay it was added with, or its cron slot. */
function addedDueMs(job) {
	// A job scheduler's job carries its exact slot in its id. BullMQ stamps `timestamp` and computes `delay` from two
	// separate clock reads, so their sum can land a few milliseconds past the slot (measured in CI).
	const slot = scheduledForMillis(job?.id);
	if (Number.isSafeInteger(slot) && slot >= 0 && slot <= 8.64e15) return slot;
	const timestamp = job?.timestamp;
	const delay = job?.opts?.delay ?? 0;
	if (!Number.isSafeInteger(timestamp) || timestamp < 0 || typeof delay !== "number" || !Number.isFinite(delay)) return null;
	const at = timestamp + Math.max(0, Math.trunc(delay));
	// 8.64e15 is the last instant a Date can hold; past it `toISOString` throws, and no caller here may.
	return at <= 8.64e15 ? at : null;
}

/**
 * Since when a job stands in line for its room on a host (issue #1617), in ms, or null for a job that does not say: the
 * moment it was due, read off the job alone, so neither a failed attempt nor a restart of the worker changes it. A date it
 * was asked for counts (`run.waitFor`'s `after`, a request's own date, or the moment a person's Start now took that date's
 * place, which its `read` says); what else held it does not, so a job behind a check, a pause window or a full scope keeps its
 * place. As in the line for a named lock, a retry keeps it too, and a recovery has its run's.
 */
export function dueInLineMs(job) {
	const from = job?.data?.recoveryOfCreatedAt;
	const added = Number.isSafeInteger(from) && from >= 0 ? from : addedDueMs(job);
	if (added === null) return null;
	const { at, read } = job.data?.deferredStart ?? {};
	const date = Number.isSafeInteger(at) && Number.isSafeInteger(read) ? Math.min(at, read) : at;
	return Math.max(added, afterMs(job.data) ?? 0, Number.isSafeInteger(date) ? date : 0);
}

/**
 * When a job was created, as an ISO string, or null: its `timestamp` when that is a non-negative safe integer a Date can
 * hold (8.64e15 is the last), else null. The record's `jobCreatedAt` (issue #811).
 */
export function jobCreatedAtOf(job) {
	const timestamp = job?.timestamp;
	return Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp <= 8.64e15 ? new Date(timestamp).toISOString() : null;
}

/** A record's non-negative safe integer, else null. */
const recordInt = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
/** A record's budget dimension: an integer, `"off"` (the budget's `Infinity`, or the word itself), else null. */
const recordBudget = (v) => (v === Infinity || v === "off" ? "off" : recordInt(v));

/**
 * A run's capacity as a record carries it: `{ slots, memMiB, cpuCenti, cpus }`, else null. `slots` and `cpus` are
 * positive integers or null (unknown); each budget dimension is `recordedHostBudget`'s mapping, so `"off"` and null
 * keep meaning "not limited" and "not known".
 */
export function recordedCapacity(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	// Each held to what a host can have (job-size.mjs `HOST_*_MAX`): past it a value is a fault, recorded as unknown.
	const upTo = (max, read) => (v) => {
		const n = read(v);
		return typeof n === "number" && n > max ? null : n;
	};
	const positive = (v) => (Number.isSafeInteger(v) && v >= 1 ? v : null);
	return { slots: upTo(HOST_SLOTS_MAX, positive)(value.slots), memMiB: upTo(HOST_MEMORY_MAX_MIB, recordBudget)(value.memMiB), cpuCenti: upTo(HOST_CPUS_MAX * 100, recordBudget)(value.cpuCenti), cpus: upTo(HOST_CPUS_MAX, positive)(value.cpus) };
}

/**
 * A refusal's host budget as a record carries it: `{ memMiB, cpuCenti, hostShare }`, else null. A budget is a safe
 * integer, `"off"` (the budget's `Infinity`, or the word itself) or null (unknown); the share a safe integer or null.
 * `"off"` rather than null for a switched-off dimension (gate round 1 of phase 2): null already means unknown,
 * and a record that cannot tell "not limited" from "not known" names neither.
 */
export function recordedHostBudget(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	return { memMiB: recordBudget(value.memMiB), cpuCenti: recordBudget(value.cpuCenti), hostShare: recordInt(value.hostShare) };
}

/** Why a run kept the 30-minute wall clock instead of the activity watch (issue #888, `limits.why`). */
export const LIMITS_WHY = Object.freeze(["image", "subscription", "forge-token"]);
/** Why a watched run had no channel for its counters (issue #888, `limits.unavailable`): run-container's reasons. */
export const LIMITS_UNAVAILABLE = Object.freeze(["venue-copies", "no-capability", "no-exit-key", "no-transcript"]);

/**
 * A run's limits as a record carries them (issue #888): `{ idleMinutes, stallMinutes, maxMinutes, basis, why?, channel?,
 * unavailable?, lastStepAt?, lastActivityAt?, keptAliveBy?, hung?, ended? }`, else null. Minutes are safe integers (`maxMinutes` null for none, `stallMinutes`
 * 0 for off); `basis` is `activity` or `wall-clock`; the rest only when known, each a closed value or an ISO instant.
 */
export function recordedLimits(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const minutes = (v, min) => (Number.isSafeInteger(v) && v >= min ? v : null);
	const basis = value.basis === "activity" || value.basis === "wall-clock" ? value.basis : null;
	if (basis === null) return null;
	const instant = (v) => (typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);
	const out = { idleMinutes: minutes(value.idleMinutes, 1), stallMinutes: minutes(value.stallMinutes, 0), maxMinutes: minutes(value.maxMinutes, 1), basis };
	if (LIMITS_WHY.includes(value.why)) out.why = value.why;
	if (value.channel === "file" || value.channel === "stdio") out.channel = value.channel;
	if (LIMITS_UNAVAILABLE.includes(value.unavailable)) out.unavailable = value.unavailable;
	const step = instant(value.lastStepAt);
	const active = instant(value.lastActivityAt);
	if (step !== null) out.lastStepAt = step;
	if (active !== null) out.lastActivityAt = active;
	// Issue #1634: what kept it going without a step, where it ended without one and its image says.
	const by = activityKinds(value.keptAliveBy);
	if (by !== null) out.keptAliveBy = by;
	// Issue #1850: what it waited on as that limit ended it, where its image says.
	const hung = recordedHung(value.hung);
	if (hung !== null) out.hung = hung;
	// And of the one call that was ended so that the run could go on.
	const ended = recordedHung(value.ended);
	if (ended !== null) out.ended = ended;
	return out;
}

/** What became of a collected plan. */
export const PLAN_RECORD_OUTCOMES = Object.freeze(["applied", "duplicate", "refused"]);
/**
 * Every reason a record's `plan` may carry: the collector's own rungs (outbox-plan.mjs `PLAN_COLLECT_REASONS`), the
 * plan's judgement (`plan-invalid`) and the apply ladder (priorities.mjs `PLAN_LADDER`, with `envelope-mismatch`).
 * Restated here so this module imports neither, and pinned to them by a test.
 */
export const PLAN_RECORD_REASONS = Object.freeze([
	"plan-absent",
	"plan-not-portfolio",
	"plan-oversize",
	"plan-not-regular-file",
	"plan-unreadable",
	"plan-parse-error",
	"plan-collect-error",
	"plan-invalid",
	"delegation-off",
	"writer-not-allowed",
	"envelope-mismatch",
	"plan-duplicate",
	"plan-stale",
	"plan-too-soon",
	"plan-incomplete",
	"plan-busy",
]);
const PLAN_ID_RE = /^[0-9a-f]{16}$/;

/** The record's `plan`, rebuilt from named fields, or null when the source carries none or a malformed one. */
function planOf(p) {
	if (p === null || typeof p !== "object" || !PLAN_RECORD_OUTCOMES.includes(p.outcome)) return null;
	const reason = PLAN_RECORD_REASONS.includes(p.reason) ? p.reason : null;
	// An applied plan has no reason, and a duplicate or a refusal always has one; a source that breaks that is not trusted.
	if ((p.outcome === "applied") !== (reason === null)) return null;
	return { outcome: p.outcome, reason, planId: typeof p.planId === "string" && PLAN_ID_RE.test(p.planId) ? p.planId : null, clamped: p.clamped === true };
}

/**
 * The view a job proposed of its project (issue #1328, project-view-collect.mjs), as its record keeps it: `{ project, outcome,
 * reason, view?, field? }`, every value a closed word or an id; null for anything else. Nothing of the spec's own words.
 */
const VIEW_PROPOSAL_OUTCOMES = Object.freeze(["proposed", "unchanged", "refused"]);
export const VIEW_PROPOSAL_REASONS = Object.freeze(["view-oversize", "view-not-regular-file", "view-unreadable", "view-invalid", "view-full", "view-busy", "view-store-unread"]);
function viewProposalOf(u) {
	if (u === null || typeof u !== "object" || !VIEW_PROPOSAL_OUTCOMES.includes(u.outcome) || typeof u.project !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(u.project)) return null;
	const reason = VIEW_PROPOSAL_REASONS.includes(u.reason) ? u.reason : null;
	if ((u.outcome === "refused") !== (reason !== null)) return null;
	return { project: u.project, outcome: u.outcome, reason, ...(typeof u.view === "string" && /^[a-z0-9-]{1,32}$/.test(u.view) && { view: u.view }), ...(typeof u.field === "string" && TOKEN_RE.test(u.field) && { field: u.field }) };
}

/**
 * A roadmap job's update (issue #1254, roadmap-collect.mjs), as its record keeps it: `{ project, outcome, reason, id?,
 * applied?, clamped?, requests?, proposed?, field?, rule? }`, every value a closed word, an id or a count; null for
 * anything else. Nothing of the plan's text.
 */
const ROADMAP_UPDATE_OUTCOMES = Object.freeze(["applied", "proposed", "refused"]);
export const ROADMAP_UPDATE_REASONS = Object.freeze(["plan-absent", "plan-not-roadmap", "plan-oversize", "plan-not-regular-file", "plan-unreadable", "roadmap-no-project", "roadmap-off", "roadmap-unreadable", "plan-invalid", "plan-stale", "plan-too-soon", "plan-busy", "plan-collect-error"]);
const TOKEN_RE = /^[a-z][a-zA-Z0-9.-]{0,63}$/;
function roadmapUpdateOf(u) {
	if (u === null || typeof u !== "object" || !ROADMAP_UPDATE_OUTCOMES.includes(u.outcome) || typeof u.project !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(u.project)) return null;
	const reason = ROADMAP_UPDATE_REASONS.includes(u.reason) ? u.reason : null;
	if ((u.outcome === "refused") !== (reason !== null)) return null;
	const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : undefined);
	return {
		project: u.project,
		outcome: u.outcome,
		reason,
		...(typeof u.id === "string" && /^[0-9a-f]{16}$/.test(u.id) && { id: u.id }),
		...(count(u.applied) !== undefined && { applied: u.applied }),
		...(u.clamped === true && { clamped: true }),
		...(count(u.requests) !== undefined && { requests: u.requests }),
		...(count(u.proposed) !== undefined && { proposed: u.proposed }),
		...(typeof u.field === "string" && TOKEN_RE.test(u.field) && { field: u.field }),
		...(typeof u.rule === "string" && TOKEN_RE.test(u.rule) && { rule: u.rule }),
	};
}

/** The charset a record's `why` must match: a lowercase token, the shape of every `why` the processor returns. */
const WHY_RE = /^[a-z][a-z0-9-]{0,63}$/;

const DOLLAR_BASES = new Set(["metered", "floor", "refunded", "unreserved"]);
// How the job's MODEL windows settled (issue #502 part 6); anything else, null included, records null.
const MODEL_BASES = new Set(["metered", "floor", "refunded"]);

/**
 * The record's `dollars`, rebuilt from named fields only, or null when the source carries none or a malformed one.
 * `reservedIn` (issue #761: which deployment windows the settled amount is in, and the Valkey's endpoint tag) is kept
 * only as `reservedInOf` rebuilds it, dates and a hash, and is absent otherwise, so the record stays PII-free and a
 * record of a job that reserved in no deployment window keeps the shape it had.
 */
function dollarsOf(d) {
	if (d === null || typeof d !== "object") return null;
	if (!Number.isSafeInteger(d.reservedMicros) || d.reservedMicros < 0 || !Number.isSafeInteger(d.settledMicros) || d.settledMicros < 0 || !DOLLAR_BASES.has(d.basis)) return null;
	const reservedIn = reservedInOf(d.reservedIn);
	return { reservedMicros: d.reservedMicros, settledMicros: d.settledMicros, basis: d.basis, modelBasis: MODEL_BASES.has(d.modelBasis) ? d.modelBasis : null, ...(reservedIn ? { reservedIn } : {}) };
}

/**
 * A stable, non-PII target label. Forge jobs read `repo<sep>number`; local jobs read `local:<basename>` --
 * basename only, so the full folder path (which on Windows carries the OS account name) never lands in
 * the record.
 *
 * `#` serves an issue AND a pull request on GitHub because they share one per-repo number sequence, so
 * `repo#7` names exactly one thing. That is a fact about GitHub, not about forges -- a forge with
 * separate sequences needs the target type in the label or `repo#7` is ambiguous.
 *
 * That paragraph was here, correct, and unimplemented: the function enumerated `github` and returned null
 * for everything else, so every GitLab run since #42 recorded `target: null` while
 * INT-RUN-HISTORY-FILE-CONTRACT documented `<project>!<iid>`. Keyed on `isForgeKind` now, with the
 * separator from the table, so the notation a forge uses is the notation its records carry -- and a forge
 * added later inherits a label rather than a null.
 */
/*
 * Exported since issue #230: a held job's panel row needs the same id-only label a run record carries, and
 * the wait gate would otherwise re-derive it. Two spellings of "which issue is this" is how one of them
 * starts carrying a title.
 */
export function targetFor(kind, data) {
	if (kind === "watch") return typeof data.watch?.ruleId === "string" && WATCH_ID_RE.test(data.watch.ruleId) ? `watch:${data.watch.ruleId}` : null;
	// Issue #834: a merge review has no folder; its target is the pull request it reviewed.
	if ((kind === "merge-review" || kind === "local" && data.purpose === "merge-review") && typeof data.mergeReview?.subject?.repo === "string" && Number.isSafeInteger(data.mergeReview.pullRequest)) return `${data.mergeReview.subject.repo}#${data.mergeReview.pullRequest}`;
	// Issue #1240: the item a council's request is on, the resolved job's own; a reference alone names none.
	if (kind === "council" || kind === "local" && data.purpose === "council") return typeof data.council?.item === "string" ? data.council.item : null;
	// Issue #1358: a draft of a task has no folder and is on no item yet.
	if (isDraftJob(data)) return null;
	// Issue #1358: a run of a task pi-dispatch keeps itself is on that task; every other local run on its folder.
	// Issue #1474: and so is a question that run asked, whose record names the task itself.
	if (kind === "local") return folderTaskOfJob(data)?.item ?? localItemOfRecord(data) ?? localFolderTarget(basename(data.folder ?? ""));
	// Issue #834: a cron run on a repository has no issue or pull request, so its target is the repository alone.
	if (isForgeKind(kind) && data.cron === true) return typeof data.repo === "string" ? data.repo : null;
	if (isForgeKind(kind)) return `${data.repo}${targetSeparator(kind, data.target?.type)}${data.target?.number}`;
	return null;
}

/** Retain only the last ~8KB of container output for turn recovery, so per-job memory stays flat. */
const TAIL_CAP_BYTES = 8 * 1024;

/** A signed exit line's tail: `,"auth":"<64 hex>"}`, the MAC as the LAST key (image/runner/src/exit-line.mjs). */
const SIGNED_TAIL = /,"auth":"([0-9a-f]{64})"\}$/;

/**
 * The runner exit lines in `text` that carry a valid MAC under `key`, each with its `auth` key removed, joined by
 * newlines in their original order; "" when there is none (issue #545, INT-RUNNER-EXIT-CODE-PROTOCOL).
 *
 * The worker hands each job a fresh random key on the container's stdin, and the runner signs its exit line with
 * HMAC-SHA256 over the line's unsigned bytes. A job's own tool can write any bytes it likes to the container's stdout,
 * but not that MAC: the key left the pipe before any tool existed, and the processes holding it (the supervisor and
 * the runner) are closed to the job's uid on /proc (the image's exec-only node) and on the Node inspector (both start
 * with `--disable-sigusr1`). So when a key was issued, only these lines are the runner's, and every `parseExit*`
 * scanner runs over this text instead of the raw tail: a forged line, before or after the genuine one, is not in it.
 *
 * The one candidate of a line starts at its LAST `{"event":"exit"` anchor, the `parseTailLine` repair's reasoning: those raw
 * bytes cannot occur inside a runner line, and the signature ends the line, so what stands before that anchor is stray bytes
 * glued to it. One MAC a line, whatever a line holds: a try at every anchor let a tool's own line, packed with anchors, hold
 * this process for a second of hashing (issue #1603, whose spent line has every job's stdout read here as it comes). The
 * comparison is `timingSafeEqual` on equal-length digests. Never throws.
 */
export function authenticExitLines(text, key, { event = "exit" } = {}) {
	if (typeof text !== "string" || typeof key !== "string" || key === "") return "";
	const verified = [];
	const anchor = `{"event":"${event}"`;
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		const match = SIGNED_TAIL.exec(line);
		if (match === null) continue;
		const signed = line.slice(0, match.index);
		const from = signed.lastIndexOf(anchor);
		if (from === -1) continue;
		const body = `${signed.slice(from)}}`;
		try {
			const expected = createHmac("sha256", key).update(body, "utf8").digest();
			if (timingSafeEqual(expected, Buffer.from(match[1], "hex"))) verified.push(body);
		} catch {
			// a digest that will not compare is not a match
		}
	}
	return verified.join("\n");
}

/**
 * What a run's exit text says, every field through its own parser: `exitText` is the runner's lines (`authenticExitLines` where a
 * key was issued, `keyed`, and the whole tail where none was). Shared by the sink's close and by a wait's line (`waitingLine`), so
 * a sandbox closed while it waited is read exactly as one that ended.
 */
function exitFacts(exitText, keyed) {
	const exitAuth = exitText === "" ? "unverified" : "verified";
	const exitReason = parseExitReason(exitText);
	const approval = parseExitApproval(exitText);
	const answerDraftDigest = keyed && exitAuth === "verified" ? parseExitAnswerDraftDigest(exitText) : null;
	const questionRefDigest = keyed && exitAuth === "verified" ? parseExitQuestionRefDigest(exitText) : null;
	const councilDigest = keyed && exitAuth === "verified" ? parseExitCouncilDigest(exitText) : null;
	const askDigest = keyed && exitAuth === "verified" ? parseExitAskDigest(exitText) : null;
	const approvalDigest = keyed && exitAuth === "verified" ? parseExitApprovalDigest(exitText) : null;
	const doneMeansDigest = keyed && exitAuth === "verified" ? parseExitDoneMeansDigest(exitText) : null;
	const mainVerdictDigest = keyed && exitAuth === "verified" ? parseExitMainVerdictDigest(exitText) : null;
	const waitDigest = keyed && exitAuth === "verified" ? parseExitWaitDigest(exitText) : null;
	const exitLineCode = parseExitCode(exitText);
	const exitWhy = parseExitWhy(exitText);
	const exitCostRefusal = parseExitCostRefusal(exitText);
	const refusedTools = parseExitRefusedTools(exitText);
	const modelRoles = keyed && exitAuth === "verified" ? parseExitModelRoles(exitText) : null;
	const providerFailure = keyed && exitAuth === "verified" ? parseExitProviderFailure(exitText) : null;
	const providerRefusal = keyed && exitAuth === "verified" ? parseExitProviderRefusal(exitText) : null;
	const refusedCalls = keyed && exitAuth === "verified" ? parseExitRefusedCalls(exitText) : null;
	// Issue #1106: the provider's own words beside a provider error, off a signed line only (raw here; runContainer
	// redacts and bounds it before it reaches the record or the log).
	const providerMessage = keyed && exitAuth === "verified" ? parseExitProviderMessage(exitText) : null;
	const toolsStarted = keyed && exitAuth === "verified" ? parseExitToolsStarted(exitText) : null;
	const replaySafe = keyed && exitAuth === "verified" ? parseExitReplaySafe(exitText) : null;
	// Issue #1850: what a run the activity watch stopped was waiting on, off a signed line only.
	const hung = keyed && exitAuth === "verified" ? recordedHung(decisiveExitLine(exitText)?.hung ?? null) : null;
	const ended = keyed && exitAuth === "verified" ? recordedHung(decisiveExitLine(exitText)?.ended ?? null) : null;
	const turns = parseExitTurns(exitText);
	const tokens = parseExitTokens(exitText);
	const session = parseExitSession(exitText);
	const usage = parseExitUsage(exitText);
	const context = parseExitContext(exitText);
	// Issue #1409: the level the session started at, a closed word, off the same decisive (and, with a key, signed) line.
	const thinkingLevel = parseExitThinkingLevel(exitText);
	const resources = parseExitResources(exitText);
	const oomKilled = parseExitOomKilled(exitText);
	// Issue #645: a recovered run's runner counts, off the same decisive (and, with a key, signed) line.
	const recovery = parseExitRecovery(exitText);
	// Issue #1567: why a question that might have waited paused ended the run instead, one closed word.
	const pauseSkipped = keyed && exitAuth === "verified" ? decisiveExitLine(exitText)?.pauseSkipped : undefined;
	// Issue #646: a steer-armed runner's inbox counts, off the same line.
	const steer = parseExitSteer(exitText);
	const canaryLoad = parseExitCanaryLoad(exitText);
	// Issue #800: never off an unsigned line, a read any tool's write could feed. The signature is necessary and not
	// sufficient: what is on the line is judged by `rebuildLoaded`, because an extension shares the signer's process.
	const loaded = keyed && exitAuth === "verified" ? parseExitLoaded(exitText) : null;
	// `exitAuth` only when a key was issued, so a keyless close returns exactly the object it always did. `exitWhy`
	// (issue #507) only when the line named one, for the same reason, and `exitCostRefusal` (issue #985) the same.
	// `resources` (issue #596) only when the line carried a block, and `exitOomKilled` only when true, for the same reason.
	// `recovery` (issue #645) only when the line carried one, for the same reason, and `steer` (issue #646) the same.
	// `providerMessage` (issue #1106) only beside a provider error on a signed line, for the same reason.
	return { ...(canaryLoad !== null ? { canaryLoad } : {}), ...(loaded !== null ? { loaded } : {}), turns, tokens, session, usage, context, exitReason, exitLineCode, ...(refusedTools !== null ? { refusedTools } : {}), ...(answerDraftDigest ? { answerDraftDigest } : {}), ...(questionRefDigest ? { questionRefDigest } : {}), ...(councilDigest ? { councilDigest } : {}), ...(askDigest ? { askDigest } : {}), ...(approvalDigest ? { approvalDigest } : {}), ...(doneMeansDigest ? { doneMeansDigest } : {}), ...(mainVerdictDigest ? { mainVerdictDigest } : {}), ...(waitDigest ? { waitDigest } : {}), ...(modelRoles ? { modelRoles } : {}), ...(providerFailure ? { providerFailure } : {}), ...(providerRefusal ? { providerRefusal } : {}), ...(refusedCalls !== null ? { refusedCalls } : {}), ...(providerMessage !== null ? { providerMessage } : {}), ...(toolsStarted !== null ? { toolsStarted } : {}), ...(replaySafe !== null ? { replaySafe } : {}), ...(approval ? { approval } : {}), ...(exitWhy !== null ? { exitWhy } : {}), ...(exitCostRefusal !== null ? { exitCostRefusal } : {}), ...(resources !== null ? { resources } : {}), ...(oomKilled ? { exitOomKilled: true } : {}), ...(recovery !== null ? { recovery } : {}), ...(steer !== null ? { steer } : {}), ...(["other-calls", "calls-in-flight", "unmetered", "file-unwritten"].includes(pauseSkipped) ? { pauseSkipped } : {}), ...(thinkingLevel !== null ? { thinkingLevel } : {}), ...(hung !== null ? { hung } : {}), ...(ended !== null ? { ended } : {}), ...(keyed ? { exitAuth } : {}) };
}

/** The wait whose answer the first signed `answered` line in `text` says was read (issue #1567), or null. */
export const answeredWait = (text, key) => {
	try {
		const { wait } = JSON.parse(authenticExitLines(text, key, { event: "answered" }).split("\n")[0]);
		return /^[0-9a-f]{32}$/.test(wait) ? wait : null;
	} catch {
		return null;
	}
};

/**
 * The first signed waiting line in `text` (issue #1567, image/runner/src/question-wait.mjs), `{ wait, facts }`, or null. The runner
 * writes on it what its exit line would have said had the run ended there, so its facts are read by the exit line's own parsers,
 * off its verified body with the event's one word put back to `exit`. Never throws.
 */
export function waitingLine(text, key) {
	const body = authenticExitLines(text, key, { event: "waiting" }).split("\n")[0];
	if (!body) return null;
	let wait;
	try {
		({ wait } = JSON.parse(body));
	} catch {
		return null;
	}
	if (typeof wait !== "string" || !/^[0-9a-f]{32}$/.test(wait)) return null;
	const facts = exitFacts(body.replace('{"event":"waiting"', '{"event":"exit"'), true);
	return facts.exitReason === "awaiting-input" && facts.exitLineCode === 0 ? { wait, facts } : null;
}

/**
 * The durable log sink: the I/O layer that streams a job's raw container output to a per-job `.log`
 * file and recovers the turn count from a bounded tail of that same output.
 *
 * Fault isolation is the contract, not a nicety. This sits on the money path -- `write` is a stdout
 * `data` listener (run-container.mjs:52) and `close` runs at teardown -- so a throw or an unbounded
 * await here corrupts the run outcome or turns a finished job into a 30-minute timeout
 * (CONST-RETRY-INFRA-ONLY). Therefore `write` and `close` NEVER throw and `close` NEVER hangs: every
 * body is try/catch-swallowed and the flush is a bounded race. This mirrors the "NEVER throws" posture
 * of `makeReaper` and the comment adapter in `start.mjs`.
 *
 * The raw `.log` is written ONLY when `enabled`: raw container output is user-authored data, so it is
 * opt-in per `no-pii-in-logs`. When disabled, no file is opened, but the bounded tail still accumulates
 * so `close` can still report the turn count. The path stays host-side and never reaches the container.
 *
 * Memory is flat regardless of job length: the tail keeps only the last `TAIL_CAP_BYTES`, so a 200-turn
 * job does not accumulate megabytes (REQ-QUEUE-BURST-NO-DROP). The filename runs through `sanitizeJobId`
 * because scheduled ids carry a colon, illegal on NTFS. `fs` is injectable so the sink is testable with
 * a fake writable and no disk.
 */
export function makeLogSink({ logsDir, enabled, fs = nodeFs, log = () => {} }) {
	try {
		fs.mkdirSync(logsDir, { recursive: true });
	} catch (err) {
		log("logs_dir_error", { reason: err?.message });
	}

	// `exitKey` (issue #545): the key this job's runner signs its exit line with, or null when none was issued (an image
	// that does not declare `exitAuth`, or a caller that predates the field). With a key, the exit-line fields are read
	// from the AUTHENTICATED lines only, and none at all reads exactly like a container that wrote no exit line.
	return function openJobLog(jobId, { exitKey = null, suppressCapture = false, captureRedactor = null } = {}) {
		let tail = "";
		let stream = null;

		function write(chunk, channel = "stdout") {
			try {
				tail += typeof chunk === "string" ? chunk : chunk.toString("utf8");
				if (tail.length > TAIL_CAP_BYTES) tail = tail.slice(tail.length - TAIL_CAP_BYTES);
				if (!enabled || suppressCapture) return;
				if (stream === null) {
					stream = fs.createWriteStream(join(logsDir, `${sanitizeJobId(jobId)}.log`), { flags: "a" });
					// Attach before the first write so an EPIPE/ENOSPC/EACCES surfaces as a log line rather
					// than an unhandled 'error' that kills the worker.
					stream.on("error", (e) => log("log_sink_error", { jobId, reason: e?.message }));
				}
				// Authentication reads the raw bounded tail above; persisted output takes its own streaming redactor.
				const safe = captureRedactor ? captureRedactor.write(chunk, channel) : chunk;
				if (safe.length > 0) stream.write(safe);
			} catch (err) {
				log("log_sink_error", { jobId, reason: err?.message });
			}
		}

		async function close({ timeoutMs = 2000 } = {}) {
			// Capture turns/tokens/session/usage/context/exitReason from the tail first, so they survive even if the flush errors or times out.
			// The tail accumulates whether or not `enabled` is set, which is what keeps exitReason in the record
			// when raw logs are off: a label that vanished with log capture would make the record depend on an
			// opt-in PII switch.
			// With a key, the scanners see only the lines the runner signed (`authenticExitLines`), so a line a job's tool
			// wrote, before or after the genuine one, is never the one they read. `exitAuth` says which case this was:
			// absent (no key issued: today's whole-tail read), "verified" or "unverified" (a key, and no line carried it).
			const keyed = typeof exitKey === "string" && exitKey !== "";
			const facts = exitFacts(keyed ? authenticExitLines(tail, exitKey) : tail, keyed);
			try {
				if (stream !== null) {
					const s = stream;
					if (captureRedactor) s.write(captureRedactor.end());
					s.end();
					let timer;
					const timeout = new Promise((resolve) => {
						timer = setTimeout(resolve, timeoutMs);
					});
					try {
						// Bounded race: resolve on flush completion, on stream error, or on the deadline --
						// whichever is first. An unbounded finish-await would turn a completed job into a timeout.
						await Promise.race([
							new Promise((resolve) => s.once("finish", resolve)),
							new Promise((resolve) => s.once("error", resolve)),
							timeout,
						]);
					} finally {
						clearTimeout(timer);
					}
				}
			} catch (err) {
				log("log_sink_error", { jobId, reason: err?.message });
			}
			return facts;
		}

		return { write, close };
	};
}

/**
 * The name of a record's temporary file (`makeRecordWriter`): `<sanitized id>.json.<pid>.<12 hex>.tmp`, beside the
 * record it becomes. It never ends in `.json`, so no reader of the history (each lists `*.json` or opens `<id>.json`)
 * can take one for a record, and the reaper knows a crash's leftover by this pattern (`RECORD_TMP_MAX_AGE_MS`). A test
 * holds the writer's own name, made with its real `random`, to it.
 *
 * It is not this writer's alone: it is the temporary-name shape the other atomic JSON writers use too
 * (`<name>.<pid>.<12 hex>.tmp`: `writeOverlay`, the console tokens writer, the admin's pause windows writer and its
 * `replaceFile`), so their temporary file matches it if one of their files is kept in `PI_LOGS_DIR`. That is harmless:
 * the reaper removes only a temporary file older than `RECORD_TMP_MAX_AGE_MS`, and every writer of this shape is
 * synchronous, so its temporary file lives for milliseconds. One an hour old was left by a process that died between
 * its write and its rename, and nothing can still be using it.
 */
export const RECORD_TMP_RE = /^[A-Za-z0-9._-]+\.json\.\d+\.[0-9a-f]{12}\.tmp$/;

/**
 * How old a record's temporary file must be before the reaper removes it: one hour. A write lives for milliseconds
 * (it is synchronous), so a file this old was left by a process that died between the write and the rename, and no
 * write can still be using it. Its own age rather than the retention window, which may be days or forever (0).
 */
export const RECORD_TMP_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * The in-place fallback's open flags (`makeRecordWriter`): today's `"w"` (`O_WRONLY | O_CREAT | O_TRUNC`, the same
 * default mode) plus `O_NOFOLLOW`, so a symbolic link at the record's name fails the open with ELOOP instead of being
 * written through. Windows has no `O_NOFOLLOW` (`?? 0`, as this repo's other `O_NOFOLLOW` opens read it): there it
 * opens as before.
 */
const IN_PLACE_FLAGS = nodeFs.constants.O_WRONLY | nodeFs.constants.O_CREAT | nodeFs.constants.O_TRUNC | (nodeFs.constants.O_NOFOLLOW ?? 0);

/**
 * The durable record writer: serialises a finished run's `buildRecord` output to a per-job JSON sidecar.
 *
 * Fault isolation is the contract. The processor wrapper calls `writeRecord` on the money path, so a
 * throw here corrupts a run outcome or turns a finished job into a retry (CONST-RETRY-INFRA-ONLY).
 * Therefore construction and `writeRecord` NEVER throw: the whole write body is try/catch-swallowed,
 * mirroring `makeLogSink`.
 *
 * The write is SYNCHRONOUS by design: it must complete before `process.exit(0)` on shutdown
 * (`index.mjs:83`), and an async write loses that race.
 *
 * WRITTEN BESIDE, THEN RENAMED OVER (issue #761). The bytes go to a temporary file of this write's own in the same
 * folder (`RECORD_TMP_RE`, created exclusively with `wx`, so a name already taken is never written through), and a
 * rename puts it in place. A rename within one folder replaces the name in one step, so a worker that dies mid-write, or
 * a backup copy taken then, finds the previous record or the new one, never a cut one. The in-place write it replaced
 * truncated the file first, so a death between the truncate and the last byte left a record no reader could parse, or
 * none. There is no fsync: a power cut can still lose a write the disk had not flushed, as it always could. A re-run of
 * the same job id still replaces the record: the last write wins, as before.
 *
 * The rename is retried once on EPERM, as `writeOverlay` does: on Windows an antivirus scanner or the indexer can hold
 * the destination for a moment. If the temporary file cannot be written or still cannot be renamed, the record is
 * written IN PLACE, the way it always was, and the temporary file is removed: the safer path never loses a record that
 * the old one would have kept (a job id long enough that the longer temporary name is refused, a folder that takes no
 * new file, a disk too full for a second copy). Only a write that takes the fallback keeps the old exposure to a crash
 * mid-write, and it is logged as `run_record_in_place { jobId, reason }`, the reason an error code, so a host that lost
 * the crash safety says so; `run_record_failed` is logged when nothing could be written for any other reason.
 *
 * The fallback opens the record's name with `O_NOFOLLOW` (`IN_PLACE_FLAGS`): a symbolic link planted at that name is
 * never written through, so a folder that refuses the rename cannot be made to overwrite a file outside it. The rename
 * replaces a link rather than following it, so the safe path never could. Such a write writes nothing and is logged as
 * `run_record_in_place` with the reason `ELOOP`, the code the open refused it with.
 *
 * The failure log carries only `jobId` and `reason`; never the record object or its serialized JSON,
 * which embed target/flow fields (`no-pii-in-logs`). `sanitizeJobId` is applied only at the filename
 * boundary; the record body keeps the raw id. `fs` and `random` are injectable so the writer is testable with a
 * fake and no disk, and a test can aim at the temporary name.
 */
export function makeRecordWriter({ logsDir, fs = nodeFs, log = () => {}, random = randomBytes }) {
	try {
		fs.mkdirSync(logsDir, { recursive: true });
	} catch (err) {
		log("logs_dir_error", { reason: err?.message });
	}

	return function writeRecord(record) {
		let path;
		let data;
		try {
			// Custom: flat JSON sidecar per job over a DB/logging lib -- records are immutable, filename-keyed
			// by jobId, no cross-record queries; DES-RUN-HISTORY-FLAT-FILES-NO-DB; specs/interfaces.md:11
			// (there is deliberately no database).
			path = join(logsDir, `${sanitizeJobId(record.jobId)}.json`);
			data = `${JSON.stringify(record)}\n`;
		} catch (err) {
			log("run_record_failed", { jobId: record?.jobId, reason: err?.message });
			return;
		}
		let tmp = null;
		const drop = () => {
			try {
				fs.unlinkSync(tmp);
			} catch {
				// already gone, or never made
			}
		};
		let why = null;
		try {
			tmp = `${path}.${process.pid}.${random(6).toString("hex")}.tmp`;
			fs.writeFileSync(tmp, data, { flag: "wx" });
		} catch (err) {
			// EEXIST: the name belongs to someone else (the exclusive create is what makes it this write's), so it is left
			// alone. Any other failure after the create (a full disk) left a file of this write's own, which goes.
			if (tmp !== null && err?.code !== "EEXIST") drop();
			why = err?.code ?? "write-error";
		}
		if (why === null) {
			try {
				try {
					fs.renameSync(tmp, path);
				} catch (err) {
					if (err?.code !== "EPERM") throw err;
					fs.renameSync(tmp, path); // single retry: a Windows AV/indexer lock is transient
				}
				return;
			} catch (err) {
				drop();
				why = err?.code ?? "rename-error";
			}
		}
		try {
			fs.writeFileSync(path, data, { flag: IN_PLACE_FLAGS });
			log("run_record_in_place", { jobId: record.jobId, reason: why });
		} catch (err) {
			// A link at the record's name, refused by `O_NOFOLLOW`: nothing was written, and the log says why by its code.
			if (err?.code === "ELOOP") log("run_record_in_place", { jobId: record.jobId, reason: "ELOOP" });
			else log("run_record_failed", { jobId: record.jobId, reason: err?.message });
		}
	};
}

/**
 * Look up when the previous run of a given scheduler ended, for the cron `/job/event.json`
 * (INT-CONTAINER-JOB-INPUTS).
 *
 * This reads the same per-job files INT-RUN-HISTORY-FILE-CONTRACT defines -- filename-keyed sidecars,
 * no new query surface. A scheduled id is `repeat:<schedulerId>:<millis>` (DES-CRON-VIA-BULLMQ-SCHEDULER),
 * which `makeRecordWriter` stores as `repeat_<schedulerId>_<millis>.json` via `sanitizeJobId`, so the
 * scheduler's prior fires are exactly the files matching that prefix with a pure-digits trailing
 * segment. The digits requirement is what disambiguates a scheduler id that itself contains `_`
 * (schedulers "a" vs "a_1": `repeat_a_1_100.json` has a non-digit tail after "repeat_a_", so it never
 * matches scheduler "a"). The max millis strictly below `beforeMillis` is the previous fire.
 *
 * A fire by hand (`pi-dispatch run --trigger <id>`, issue #505) counts as a run of that trigger: its id is
 * `manual:<schedulerId>:<millis>`, the millis floored to the minute it was queued, stored as `manual_<id>_<millis>.json`.
 * It ran the trigger's own data, so the next tick's `previousRunAt` names it rather than an older scheduled fire. A hand
 * fire and a tick in the same minute share a millis; then the one that ended later is the previous run.
 *
 * Returns `record.endedAt ?? record.startedAt ?? null` as an ISO string. `endedAt` first: BullMQ never
 * overlaps two fires of one scheduler, so the prior run's end is the honest high-water mark; `startedAt`
 * covers a crashed run's partial record. ANY failure -- missing dir, no prior run, unreadable file, bad
 * JSON, nullish `beforeMillis` -- yields `null`; the function NEVER throws (the module's fault-isolation
 * posture: this feeds a job input, and a history blip must not fail a prepare). `fs` is injectable so
 * the lookup is testable with a fake and no disk.
 */
export function makeFindPreviousRun({ logsDir, fs = nodeFs }) {
	// The parameter default keeps the never-throw promise even for an argument-less call: destructuring
	// binds before the try below, so without it `findPreviousRun()` would TypeError past the catch.
	return function findPreviousRun({ schedulerId, beforeMillis } = {}) {
		try {
			if (typeof beforeMillis !== "number" || !Number.isFinite(beforeMillis)) return null;
			const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			const pattern = new RegExp(`^(?:${cronRunPrefixes(schedulerId).map((prefix) => escape(sanitizeJobId(prefix))).join("|")})(\\d+)\\.json$`);
			let best = null;
			for (const name of fs.readdirSync(logsDir)) {
				const m = pattern.exec(name);
				if (m === null) continue;
				const millis = Number(m[1]);
				if (!Number.isFinite(millis) || millis >= beforeMillis) continue;
				if (best === null || millis > best.millis) best = { millis, names: [name] };
				else if (millis === best.millis) best.names.push(name);
			}
			if (best === null) return null;
			let at = null;
			for (const name of best.names) {
				const record = JSON.parse(fs.readFileSync(join(logsDir, name), "utf8"));
				const end = record.endedAt ?? record.startedAt ?? null;
				if (typeof end === "string" && (at === null || end > at)) at = end;
			}
			return at;
		} catch {
			return null; // NEVER throws: a history fault must not fail the prepare that asked
		}
	};
}

/**
 * What `makeReadRecord` returns for a record file that exists but cannot be read as a record (unreadable, bad JSON,
 * not an object). Distinct from `null` (no file), so the lost-lock check can say which it met.
 */
export const UNREADABLE_RECORD = Object.freeze({ unreadable: true });

/**
 * Read one job's run record back, by the name `makeRecordWriter` gave it: `<logsDir>/<sanitizeJobId(id)>.json`
 * (INT-RUN-HISTORY-FILE-CONTRACT, unchanged). Returns the parsed object, `null` when there is no file, or
 * `UNREADABLE_RECORD` when there is one that is not a record.
 *
 * Why the worker reads its own record: the queue can lose a job's lock after the processor finished and wrote
 * this file, when Valkey was unreachable for longer than BullMQ's lock renewal window. BullMQ then refuses the
 * completion ("Missing lock") and its stall check takes the job back, so the queue alone says the job failed or
 * must run again. The record is the store that already knows it finished (DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK).
 *
 * The id inside is NOT checked here: `sanitizeJobId` maps `a:b` and `a_b` to one name, and `recordVerdict` refuses
 * the other job's record as `id-mismatch`, which is the one place that can also say so. NEVER throws.
 *
 * A record from a newer pi-dispatch (a `v` above `RUN_RECORD_VERSION`) is returned as it is, not refused: the worker's
 * verdicts on it (`recordVerdict`, a recovery's settled check in processor.mjs) read only the stable core
 * (`RECORD_CORE_FIELDS`), which keeps its meaning in every version, and `earlierFrom` reads no more than that core of
 * one (issue #761).
 */
export function makeReadRecord({ logsDir, fs = nodeFs }) {
	return function readRecord(jobId) {
		if (jobId === null || jobId === undefined || jobId === "") return null;
		let text;
		try {
			text = fs.readFileSync(join(logsDir, `${sanitizeJobId(jobId)}.json`), "utf8");
		} catch (err) {
			return err?.code === "ENOENT" || err?.code === "ENOTDIR" ? null : UNREADABLE_RECORD;
		}
		try {
			const record = JSON.parse(text);
			return record !== null && typeof record === "object" && !Array.isArray(record) ? record : UNREADABLE_RECORD;
		} catch {
			return UNREADABLE_RECORD;
		}
	};
}

/**
 * How far a record's `startedAt` may sit BEFORE the job's creation and still be this job's record: 5 minutes.
 *
 * The two instants come from two clocks. `job.timestamp` is stamped by whoever ENQUEUED the job (the receiver, the
 * CLI, another worker) and `startedAt` by the worker that ran it, so a producer whose clock runs ahead of the
 * worker's would make every genuine record look older than its job and silently turn this check off. The
 * tolerance absorbs ordinary skew between hosts; what it must still refuse is a record of an OLDER job under a
 * reused id, and such a record is older by at least that job's whole run, its removal from the queue and a new
 * enqueue, which in practice is far more than 5 minutes. A skew larger than this is an operator problem the
 * `job_lost_lock_record_rejected` line (`older-than-job`) makes visible.
 */
export const RECORD_CLOCK_SKEW_MS = 5 * 60 * 1000;

/**
 * Why `record` is not THIS job's record of `attempt`, from a fixed set (`unreadable`, `id-mismatch`, `other-attempt`,
 * `older-than-job`), or null when it is. The one rule for "this attempt's record" (`recordOfThisJob`, `recordVerdict`).
 * Pure; never throws.
 *
 * `attempt` is the 1-based attempt number the record would carry, which is BullMQ's `attemptsMade + 1` while the
 * job is processing (see `buildRecord`) and `attemptsMade` after BullMQ failed it (its moveToFailed adds one
 * before the failed event). A record of an earlier attempt does not answer for a later one.
 *
 * `since` is the job's creation time in millis (BullMQ's `job.timestamp`). A job id can be used again once the
 * old job is gone (a fixed `--trigger` id, a redelivered webhook), while its record lives for the retention
 * window; a record from before this job existed (less `RECORD_CLOCK_SKEW_MS`) belongs to the old one. The record's
 * time is its `startedAt`, or its `endedAt` when it has no start: the stall listener writes a crashed attempt's
 * record with `startedAt: null` when it cannot tell that attempt's start (start.mjs `recoverStall`), and that record
 * is this job's all the same, written after the job existed. A time that does not parse is not trusted. With no
 * `since` (not a finite number) the age is not judged.
 *
 * Every field it reads is in the stable core (`RECORD_CORE_FIELDS`: `jobId`, `attempt`, `startedAt`, `endedAt`), so
 * a record from a NEWER pi-dispatch is judged like any other (issue #761). Keep it to the core.
 */
function whyNotThisJob(record, { jobId, attempt, since }) {
	if (record === UNREADABLE_RECORD || record === null || typeof record !== "object" || Array.isArray(record)) return "unreadable";
	if (record.jobId !== jobId) return "id-mismatch";
	if (!Number.isInteger(attempt) || record.attempt !== attempt) return "other-attempt";
	if (Number.isFinite(since)) {
		const at = Date.parse(record.startedAt ?? record.endedAt ?? "");
		if (!Number.isFinite(at) || at < since - RECORD_CLOCK_SKEW_MS) return "older-than-job";
	}
	return null;
}

/**
 * Is `record` THIS job's record of `attempt` (`whyNotThisJob` says what that takes: the id, the attempt, and not
 * older than the job)? Whatever its outcome. Every place that asks whether a record is a job's own asks this, so a
 * record an older job left under a reused id answers for nobody anywhere. Pure; never throws.
 */
export function recordOfThisJob(record, { jobId, attempt, since } = {}) {
	try {
		return whyNotThisJob(record, { jobId, attempt, since }) === null;
	} catch {
		return false;
	}
}

/**
 * Does this record say that THIS attempt of THIS job finished without failing? Returns `null` when it does,
 * `"absent"` when there is no record, and otherwise the reason it does not, from a fixed set:
 * `unreadable`, `id-mismatch`, `other-attempt`, `failed`, `older-than-job`. Pure; never throws.
 *
 * Whose record it is goes by `whyNotThisJob`, the rule `recordOfThisJob` shares; the answers keep their order, so a
 * record of another job or attempt is named as that before its outcome is looked at, and its age after, judged by its
 * start alone.
 *
 * `failed` (an outcome of `failed`, or none) is refused on purpose: a record written by the catch path says the run
 * threw, and the queue's verdict (failed, or run again) is then the right one.
 *
 * Every field it reads is in the stable core (`RECORD_CORE_FIELDS`: `jobId`, `attempt`, `outcome`, `startedAt`,
 * `endedAt`), so a record from a NEWER pi-dispatch is judged like any other (issue #761): a host that finished the run
 * on a newer release still settles it for an older host that meets the stalled job. Keep it to the core.
 */
export function recordVerdict(record, { jobId, attempt, since } = {}) {
	try {
		if (record === null || record === undefined) return "absent";
		const whose = whyNotThisJob(record, { jobId, attempt, since });
		if (whose === "unreadable" || whose === "id-mismatch" || whose === "other-attempt") return whose;
		if (typeof record.outcome !== "string" || record.outcome === "failed") return "failed";
		// A record that settles an attempt is judged by its START alone, as `CONST-RETRY-INFRA-ONLY` states the gate: the
		// end fallback in `whyNotThisJob` is for the stall listener's own `failed` record, which never settles anything.
		if (Number.isFinite(since)) {
			const started = Date.parse(record.startedAt ?? "");
			if (!Number.isFinite(started) || started < since - RECORD_CLOCK_SKEW_MS) return "older-than-job";
		}
		return null;
	} catch {
		return "unreadable";
	}
}

/** `recordVerdict` as a yes or no. */
export const recordSettlesAttempt = (record, opts) => recordVerdict(record, opts) === null;

/**
 * The lookup the worker asks when the queue lost a job's lock: the local record first, then the fleet's copy.
 *
 * On a fleet without a shared `PI_LOGS_DIR`, the host that meets the stalled job is not always the host that ran
 * it, so the local file can be absent or hold an older attempt. The run mirror (`run-mirror.mjs`) holds the same
 * record's bytes, so it is asked when the local file does not settle the attempt. `readMirrored` is `null` on a
 * deployment that declared no worker name, which has no mirror and is one host.
 *
 * `onReject(reason, source)` is told about every record it FOUND and refused (`source` is `local` or `mirror`,
 * `reason` one of `recordVerdict`'s tokens, never `absent`), so the caller can log why the failure path stood.
 *
 * `failedEnds` (issue #1592) names the reasons with which a `failed` record settles the attempt after all, by every other
 * rule of `recordVerdict`: an end that must never be started again. Only the processor's gate gives any, and only for a
 * record this build reads, since a newer one's reason may mean something else. The failed listener gives none: what a
 * failure owes is its to decide.
 *
 * Resolves to the record or `null`, and NEVER rejects: a mirror fault is no record, which fails toward today's
 * behaviour (a failure comment, or a run).
 */
export function makeSettledRecord({ readRecord, readMirrored = null }) {
	return async function settledRecord(jobId, { attempt, since, onReject = () => {}, failedEnds = [] } = {}) {
		const judge = (record, source) => {
			let why = recordVerdict(record, { jobId, attempt, since });
			if (why === "failed" && record.outcome === "failed" && failedEnds.includes(record.reason) && recordReadable(record)) why = recordVerdict({ ...record, outcome: "completed" }, { jobId, attempt, since });
			if (why !== null && why !== "absent") {
				try {
					onReject(why, source);
				} catch {
					// a reporting fault must not change the verdict
				}
			}
			return why === null;
		};
		try {
			const local = readRecord(jobId);
			if (judge(local, "local")) return local;
			if (typeof readMirrored !== "function") return null;
			const mirrored = await readMirrored(jobId);
			return judge(mirrored, "mirror") ? mirrored : null;
		} catch {
			return null;
		}
	};
}

/**
 * The durable log reaper: an age sweep that deletes `.log` and `.json` history files older than the
 * retention window, keeping the logs directory bounded. Runs at boot AND on the retention timer since
 * issue #292 (`PI_SWEEP_INTERVAL_HOURS`), because a worker that never restarts never re-swept. It holds
 * no state between calls, so it is safe to re-run; deletes are per FILE, so no single call is unbounded
 * the way the sandbox reaper's tree deletes are.
 *
 * Fault isolation is the contract, mirroring `makeReaper` in `start.mjs`: `reapLogs` NEVER throws under
 * any input. A missing logs directory on first boot (`readdirSync` ENOENT), an unreadable entry, or an
 * unlink failure is caught -- logged as `log_reaper_skipped` -- and boot continues. The per-file
 * try/catch is what keeps one bad entry from aborting the whole sweep.
 *
 * `retentionDays === 0` is the documented keep-forever sentinel: no `.log` or `.json` file is touched. Age comes
 * from the file's `mtimeMs`, never from any date parsed out of the filename -- the
 * on-disk mtime is the authority. The `isFile()` guard skips a stray `foo.log/` directory so a
 * mis-shaped entry raises no EISDIR/EPERM. `fs` and `now` are injectable so the reaper is testable with
 * a fake and no disk.
 *
 * A record's TEMPORARY file (issue #761, `RECORD_TMP_RE`) that a crash left between the write and the rename is swept
 * by its own age, `RECORD_TMP_MAX_AGE_MS`, and ALSO under keep-forever: the retention window is a promise about
 * records, and this file is none (no reader reads it), so keeping it forever would only let crashes pile up. A `.tmp`
 * of any other shape is never touched. One of this shape that another atomic writer left here matches too, and goes by
 * the same rule, which is harmless: every writer of that shape is synchronous, so a temporary file an hour old belongs
 * to a write that died (`RECORD_TMP_RE`).
 */
export function makeLogReaper({ logsDir, retentionDays, fs = nodeFs, log = () => {}, now = () => Date.now() }) {
	return async function reapLogs({ stopped = () => false } = {}) {
		const keepForever = retentionDays === 0; // keep-forever sentinel: no record or log is swept
		try {
			const names = fs.readdirSync(logsDir);
			const at = now();
			const cutoff = at - retentionDays * 86400000;
			const tmpCutoff = at - RECORD_TMP_MAX_AGE_MS;
			for (const name of names) {
				await new Promise((resolve) => setImmediate(resolve));
				if (stopped()) return;
				const tmp = RECORD_TMP_RE.test(name);
				if (!tmp && (keepForever || (!name.endsWith(".log") && !name.endsWith(".json")))) continue;
				try {
					const st = fs.statSync(join(logsDir, name));
					if (st.isFile() && st.mtimeMs < (tmp ? tmpCutoff : cutoff)) {
						fs.unlinkSync(join(logsDir, name));
						log("reaped_log", { file: name });
					}
				} catch (err) {
					log("log_reaper_skipped", { file: name, reason: scrubCredentials(err?.message) });
				}
			}
		} catch (err) {
			log("log_reaper_skipped", { reason: scrubCredentials(err?.message) });
		}
	};
}

function sourceModel(result, error) {
	const model = (result ?? error)?.model;
	return typeof model === "string" && USAGE_ID_PATTERN.test(model.toLowerCase()) ? model : null;
}
