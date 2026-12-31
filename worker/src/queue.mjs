import { answerStartsChecked } from "./approval-first.mjs";
import { makeApprovalStore } from "./approval-state.mjs";
import { forkAskOf, validateFork } from "./fork-job.mjs";
import { councilHears, councilWordOf } from "./council-said.mjs";
import { followUpOfJob } from "./follow-up.mjs";
import { NEW_TASK_STARTED_BY, laneFlowOf, newTaskOfJob } from "./new-task-job.mjs";
import { DRIVE_STARTED_BY } from "./roadmap-drive.mjs";
import { DISPATCHER_STARTED_BY, dispatcherStartOf } from "./dispatcher-start-job.mjs";
import { withModelSelectionGeneration } from "./model-selection-generation.mjs";
import { createHash, randomUUID } from "node:crypto";
import { Queue } from "bullmq";
// The cron pattern judge the boot reconcile's upsertJobScheduler runs, passed on so `pi-dispatch triggers check` asks
// BullMQ the very question the boot asks without a second module importing the library.
export { defaultRepeatStrategy } from "bullmq";
import { metaKeyPattern, queueNameOfMetaKey, readSemanticWindowOwner, releaseCompletedSemanticWindow } from "./bullmq-internals.mjs";
import { windowsLeft } from "./machine-queue.mjs";
import { semanticWindowDisposition } from "./semantic-window-policy.mjs";
import { DUPLICATE_NOTICE_SUFFIX, duplicateNoticeData } from "./duplicate-notice.mjs";
import { DEFERRED_START_WAKE_SUFFIX, deferredStartKeyPart, deferredStartOf, deferredStartWakeData } from "./deferred-start.mjs";
import { windowAsk } from "./ask-time.mjs";
import { afterMs } from "./wait-for.mjs";
import { VALKEY_COMMAND_TIMEOUT_MS, assertJudgedConnection, givesUp, onValkeyError, parseConnection, replyErrorCode } from "./connection.mjs";
import { chainedJobId, localJobId, deliveryJobId, gitlabDeliveryJobId, forgeDeliveryJobId, manualCanaryJobId, manualTriggerJobId } from "./job-id.mjs";
import { semanticItemOf } from "./forges.mjs";
import { queuedByField } from "./trigger-identity.mjs";
import { PR_CLOSE_ACTIONS } from "./triggers.mjs";
import { consoleAnswerBy, consoleDraftOf, consoleForOf, consoleQuestionOf } from "./console-answer.mjs";
import { makeQuestionPauseStore } from "./question-pause-store.mjs";
import { makeQuestionStore } from "./question-record.mjs";
import { questionTakes, readReply } from "./question-runtime.mjs";
import { isTodo, normalizeTodoReport } from "./question-todo.mjs";
import { JOB_DATA_FIELD_VERSIONS, JOB_DATA_VERSION_FIELD, withJobDataVersion } from "./job-data-version.mjs";
import { FORGE_JOB_RETENTION_S, LOCAL_JOB_KEPT_COMPLETED_S, LOCAL_JOB_KEPT_FAILED_S, WATCH_JOB_KEPT_S, finishedJobKept } from "./retention.mjs";
import { fixDraftJobId, isFixDraftId } from "./fix-draft-ref.mjs";
import { goalsDraftJobId, isTaskDraftId, partsDraftJobId, planDraftJobId, stepsDraftJobId, taskDraftJobId } from "./task-draft-ref.mjs";
import { folderTaskOfJob } from "./local-item.mjs";
import { outcomeStepJobId } from "./outcome-record.mjs";

// The close words in every forge's spelling, derived from the one table (never re-typed here): a
// matched PR action in this set marks a close job for the semantic-key discriminant below.
const PR_CLOSE_WORDS = new Set(Object.values(PR_CLOSE_ACTIONS));

export const QUEUE = "pi-jobs";

/**
 * A builder's job data stamped with the version it needs (issue #761, `DES-STORE-VERSION-WHEN-NEEDED`). `dataVersion`
 * is the version the builder's INPUT arrived with: a job a newer release stored that this build re-enqueues (a held
 * reply, a late message's fallback, a rerun), so the stamp never falls below it. Throws when that version is one this
 * build cannot read, above its own or not a whole number of 1 or more (`withJobDataVersion`'s RangeError): such input
 * cannot be rebuilt here without dropping what this build does not know, and the error carries `code: "newer-release"`,
 * so a caller that falls back to a reply logs why. Nothing is stamped while the data needs 1, so every job of today's
 * fields is stored byte for byte as before. `dataVersions` (`{ table, valueTable, supported }`) is the version rule,
 * injectable for tests.
 */
function stampJobData(data, dataVersion, dataVersions = {}) {
	try {
		return withJobDataVersion(dataVersion === undefined ? data : { ...data, [JOB_DATA_VERSION_FIELD]: dataVersion }, dataVersions);
	} catch (error) {
		if (error instanceof RangeError && error.code === undefined) error.code = "newer-release";
		throw error;
	}
}

/** Deterministic source/run binding survives a lost enqueue acknowledgement. No question or draft is queued. */
export async function enqueueAnswerDraftJob(queue, { runId, ruleId, draftRunId }) {
	if (!/^[A-Za-z0-9._:-]{1,200}$/.test(runId ?? "") || !/^[a-z][a-z0-9_-]{0,63}$/.test(ruleId ?? "") || !/^answer-draft-[a-f0-9]{40}$/.test(draftRunId ?? "")) throw new Error("invalid answer draft reference");
	await queue.add("answer-draft", { kind: "answer-draft", purpose: "answer-draft", answerDraft: { runId, ruleId } }, { jobId: draftRunId, attempts: 2, backoff: { type: "exponential", delay: 5000 }, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return draftRunId;
}

/** A private evidence reference, never collector-supplied execution authority. */
export async function enqueueWatchJob(queue, fields, { now = Date.now, phase = "dispatch" } = {}) {
	if (!/^[a-f0-9]{64}$/.test(fields.id) || !/^[A-Za-z0-9_-]{1,128}$/.test(fields.ruleId) || !["dispatch", "action"].includes(phase)) throw new Error("invalid watch queue reference");
	const id = `watch-${phase}-${fields.id}`;
	await queue.add("watch", { kind: "watch", watch: { findingId: fields.id, ruleId: fields.ruleId, phase } }, { jobId: id, delay: Math.max(0, (fields.dueAt ?? now()) - now()), attempts: 2, backoff: { type: "exponential", delay: 5000 }, removeOnComplete: finishedJobKept(WATCH_JOB_KEPT_S), removeOnFail: finishedJobKept(WATCH_JOB_KEPT_S) });
	return id;
}

/**
 * A read-only investigation a learning automation's step started (issue #1268): the watch rule's own, on the event the workflow has.
 * A watch job under the start's own id, so a start tried again asks for the same one. One attempt, as a workflow's step has.
 */
export async function enqueueStartedInvestigation(queue, { findingId, ruleId, start }) {
	if (!/^[a-f0-9]{64}$/.test(findingId ?? "") || !/^[A-Za-z0-9_-]{1,128}$/.test(ruleId ?? "") || !/^[a-z][a-z0-9-]{0,47}$/.test(start?.dispatcher ?? "") || ![start?.workflow, start?.id].every((x) => typeof x === "string" && /^[a-f0-9]{32}$/.test(x))) throw new Error("invalid started investigation");
	const jobId = `watch-start-${start.id}`;
	await queue.add("watch", { kind: "watch", watch: { findingId, ruleId, phase: "start", start: { dispatcher: start.dispatcher, workflow: start.workflow, id: start.id } } }, { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/** A confirmed grouping request has no private text and one paid attempt. Collection failures never buy another. */
export async function enqueueQuestionGroupJob(queue, { runId, digest, configDigest }, { nonce = randomUUID } = {}) {
	if (!/^[A-Za-z0-9._:-]{1,200}$/.test(runId ?? "") || !/^[a-f0-9]{64}$/.test(digest ?? "") || !/^[a-f0-9]{64}$/.test(configDigest ?? "")) throw new Error("invalid question grouping reference");
	const jobId = `question-group-${nonce()}`;
	await queue.add("question-grouping", { kind: "question-grouping", questionGrouping: { runId, digest, configDigest } }, { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/**
 * A model pool check (issue #1108, INT-MODEL-POOL-CHECK-JOB): a reference only, to one candidate of one trigger row's random
 * pool, which the worker resolves at pickup against the triggers file as it then stands. One paid attempt, on the host
 * queue the person chose; its id is the caller's (the console's ticket digest and the candidate's place), so a second
 * confirm of one ticket queues nothing new. Of one candidate of one row as it stands, one check is in line or running at
 * a time (#1361): a second one, from another ticket or doctor, answers the id of the one that is there and pays nothing.
 */
export async function enqueueModelPoolCheckJob(queue, { index, candidate, rowDigest, capMicros }, { jobId } = {}) {
	if (!Number.isSafeInteger(index) || index < 0 || index > 9999 || typeof candidate !== "string" || !/^[A-Za-z0-9._:@/-]{3,200}$/.test(candidate) || !candidate.includes("/") || !/^[a-f0-9]{64}$/.test(rowDigest ?? "") || !Number.isSafeInteger(capMicros) || capMicros <= 0 || capMicros > 100_000_000 || !/^model-pool-check-[a-f0-9]{16,64}-[0-9]{1,2}$/.test(jobId ?? "")) throw new Error("invalid model pool check reference");
	const id = createHash("sha256").update(JSON.stringify(["model-pool-check", index, rowDigest, candidate])).digest("hex");
	const job = await queue.add("model-pool-check", { kind: "model-pool-check", modelPoolCheck: { index, candidate, rowDigest, capMicros } }, { jobId, deduplication: { id }, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return job?.id ?? jobId;
}

/**
 * A dispatcher decision (issue #1097, INT-DISPATCHER-STATE): a reference only, to one journaled event of one dispatcher,
 * which the worker resolves at pickup against the triggers file as it then stands. One paid attempt; its id is the
 * event's, so a second admission of the same event queues nothing new.
 */
export async function enqueueDispatcherDecisionJob(queue, { dispatcherId, eventId }) {
	if (!/^[a-z][a-z0-9-]{0,47}$/.test(dispatcherId ?? "") || !/^[a-f0-9]{64}$/.test(eventId ?? "")) throw new Error("invalid dispatcher decision reference");
	const jobId = dispatcherDecisionJobId(eventId);
	await queue.add("dispatcher-decision", { kind: "dispatcher-decision", dispatcherDecision: { dispatcherId, eventId } }, { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/**
 * Issue #789: a workflow dispatcher's step, on the shared queue: a reference to one workflow at one step, under its own
 * id (`workflowStepJobId`), so a duplicate wake while the step waits in line queues nothing.
 */
export async function enqueueWorkflowStepJob(queue, { dispatcherId, wfId, step, attempt = 0 }) {
	if (!/^[a-z][a-z0-9-]{0,47}$/.test(dispatcherId ?? "") || !/^[a-f0-9]{32}$/.test(wfId ?? "") || !Number.isSafeInteger(step) || step < 1 || !Number.isSafeInteger(attempt) || attempt < 0) throw new Error("invalid workflow step reference");
	const jobId = `dispatcher-step-${wfId}-${step}-${attempt}`;
	await queue.add("dispatcher-step", { kind: "dispatcher-step", workflowStep: { dispatcherId, wfId, step, attempt } }, { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/** The queue id of a dispatcher event's decision job. */
export const dispatcherDecisionJobId = (eventId) => `dispatcher-decision-${eventId}`;

/**
 * One step of a run's merge gate (issue #834, merge-gate.mjs): a check of its pull request or a read of a person's verdict.
 * Its id is the run's and the step's (`mergeGateJobId`), so a replay queues nothing. Deterministic worker code with no
 * container, so it holds no slot of a job's and two attempts are enough for a forge's blip.
 */
export async function enqueueMergeGateJob(queue, step, subject, { delayMs = 0, jobId }) {
	if (!/^(?:check-\d{1,3}|check-review|check-deadline|agreement-[01])$/.test(step) || subject === null || typeof subject !== "object") throw new Error("invalid merge gate step");
	await queue.add("merge-gate", stampJobData({ kind: "merge-gate", mergeGate: { step, subject } }), { jobId, delay: Math.max(0, delayMs), attempts: 2, backoff: { type: "exponential", delay: 30_000 }, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/**
 * A test of the default branch after a merge (issue #1581, main-check-start.mjs), a schedule's job but for its commit: one attempt, since a test
 * that said nothing is asked again by the look at main, and a schedule's retention. Its id is the look's, so adding it twice is one job.
 */
export async function enqueueMainCheckJob(queue, data, jobId) {
	if (!/^main-[A-Za-z0-9_-]+$/.test(jobId) || data?.cron !== true || !/^[0-9a-f]{40}$/.test(data?.mainCheck?.head ?? "")) throw new Error("invalid test of main");
	await queue.add(data.kind, stampJobData(data), { jobId, attempts: 1, removeOnComplete: finishedJobKept(LOCAL_JOB_KEPT_COMPLETED_S), removeOnFail: finishedJobKept(LOCAL_JOB_KEPT_FAILED_S) });
	return jobId;
}

/**
 * One look at what became of a run's work (issue #1308, outcome-follow.mjs), put here when it is due. Its id is the run's and
 * the step's (`outcomeStepJobId`, which refuses a step it does not know), so a look asked for twice is one job. It keeps no completed or failed job: there are up to
 * eight for every run, and the queue's own history is what stops a redelivered webhook from being run again.
 */
export async function enqueueOutcomeJob(queue, step, subject) {
	if (subject === null || typeof subject !== "object") throw new Error("invalid outcome step");
	const jobId = outcomeStepJobId(subject.runId, step);
	await queue.add("outcome", stampJobData({ kind: "outcome", outcome: { step, subject } }), { jobId, attempts: 2, backoff: { type: "exponential", delay: 30_000 }, removeOnComplete: true, removeOnFail: true });
	return jobId;
}

/**
 * Whether a reply on an item where an approval waits answers a question there instead (issue #1571): a run may wait in its sandbox for days with
 * its question while another run of the task asks for an approval, and an answer to one must not decide the other. The console says which question it
 * answers. On the forge a change to a protected file is decided in the console, so there a reply that an open question takes is that question's,
 * and /decline is so only where a question asks for one.
 *
 * A question whose answer could not start its run while the change waits (approval-first.mjs) takes only what can be meant for nothing else, the word it asked
 * for, and its person hears what comes first. Plain words are then the change's, whose own comment asks for them: taken by the question they
 * reached neither.
 * Any other approval keeps every reply, as it always did. Throws where the questions could not be read.
 */
async function answersAQuestion(data, request, redis) {
	if (data.console !== undefined) return data.console.question !== undefined;
	if (request.change === undefined) return false;
	const open = await makeQuestionStore({ redis }).openOnItem(data);
	if (open.error) throw new Error("question-state-unavailable");
	const reply = readReply(data.trigger.comment.body, { phrase: data.trigger.matched?.phrase });
	if (!open.ok) return false;
	const plain = reply.decision === null && reply.choice === undefined;
	for (const record of open.records) {
		if (isTodo(record) || (reply.decision !== null && record.options !== "approve-decline") || !questionTakes(record, reply)) continue;
		if (!plain || !answerStartsChecked(record)) return true;
		const standing = await makeQuestionPauseStore({ redis }).standing(record.id, record.generation);
		if (standing === "unread") throw new Error("question-state-unavailable");
		if (standing === "live") return true;
	}
	return false;
}

/**
 * One step of a person's on a proposed change to protected files (issue #1571, protected-change.mjs): `apply` with the digest of what they
 * saw, or `take-back` with the commit. A reference and a name: the change itself is in the worker's store, and the worker reads it
 * there. Each press is a job of its own (`nonce`), since the same person may approve again after the branch moved; the store takes one.
 */
export async function enqueueProtectedChangeJob(queue, step, { nonce, ...reference }) {
	const { requestId, digest, commit, kind, repo, branch, by } = reference;
	const id = /^[A-Za-z0-9._:-]{1,200}$/;
	if (!id.test(requestId ?? "") || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(by ?? "") || !/^[a-f0-9]{16,64}$/.test(nonce ?? "")) throw new Error("invalid protected change reference");
	if (step === "apply" ? !/^[a-f0-9]{64}$/.test(digest ?? "") : step !== "take-back" || !/^[a-f0-9]{40}$/.test(commit ?? "") || typeof kind !== "string" || typeof repo !== "string" || typeof branch !== "string") throw new Error("invalid protected change step");
	const jobId = `protected-${step}-${nonce}`;
	await queue.add("protected-change", stampJobData({ kind: "protected-change", protectedChange: { step, requestId, by, ...(step === "apply" ? { digest } : { commit, kind, repo, branch }) } }), { jobId, attempts: 6, backoff: { type: "exponential", delay: 10_000 }, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/**
 * A project's council (issue #1240, council-runtime.mjs): which council, and nothing else. The worker reads the record, the
 * request and the project's settings at pickup and resolves them into a local job of its own. Its id is the council's, so a
 * request is put to a council once, and it has one attempt: a vote that fails is advice nobody gets, never a second bill.
 */
export async function enqueueCouncilJob(queue, { id }, jobId) {
	if (!/^[a-f0-9]{64}$/.test(id ?? "") || jobId !== `council-${id.slice(0, 40)}`) throw new Error("invalid council reference");
	await queue.add("council", stampJobData({ kind: "council", council: { id } }), { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/**
 * A merge grant's review (issue #834, merge-review.mjs): a reference the worker resolves at pickup against the triggers
 * file into a local job of its own. Its id is the head's review's (`reviewJobIdOf`), or a miss's of it, so a head is reviewed once.
 * One attempt: a review that fails stores no verdict, and the gate leaves the pull request for a person.
 */
export async function enqueueMergeReviewJob(queue, reference, { jobId }) {
	await queue.add("merge-review", stampJobData({ kind: "merge-review", mergeReview: reference }), { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/**
 * A draft of a task (issue #1358, task-draft-runtime.mjs): a reference to one kept draft, which the worker resolves at pickup.
 * Its id is the draft's, so one confirm queues one job, and it has one attempt: a draft is never bought twice.
 */
export async function enqueueTaskDraftJob(queue, { id, pictures = false }) {
	if (!isTaskDraftId(id)) throw new Error("invalid task draft reference");
	const jobId = taskDraftJobId(id);
	await queue.add("task-draft", stampJobData({ kind: "task-draft", taskDraft: { id, ...(pictures === true && { pictures: true }) } }), { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/** A proposal of a project's parts (issue #1668, parts-draft-runtime.mjs): the same job, about another subject, under an id of its own. */
export async function enqueuePartsDraftJob(queue, { id }) {
	if (!isTaskDraftId(id)) throw new Error("invalid parts draft reference");
	const jobId = partsDraftJobId(id);
	await queue.add("task-draft", stampJobData({ kind: "task-draft", taskDraft: { id, parts: true } }), { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/** pi's look at the goals (issue #1674, goals-draft-runtime.mjs): the same job about a third subject, under an id of its own. */
export async function enqueueGoalsDraftJob(queue, { id }) {
	if (!isTaskDraftId(id)) throw new Error("invalid goals draft reference");
	const jobId = goalsDraftJobId(id);
	await queue.add("task-draft", stampJobData({ kind: "task-draft", taskDraft: { id, goals: true } }), { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/** The tasks pi drafts for a goal (issue #1707, plan-draft-runtime.mjs): the same job about several tasks at once, under an id of its own. */
export async function enqueuePlanDraftJob(queue, { id }) {
	if (!isTaskDraftId(id)) throw new Error("invalid plan draft reference");
	const jobId = planDraftJobId(id);
	await queue.add("task-draft", stampJobData({ kind: "task-draft", taskDraft: { id, plan: true } }), { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/** A To do's steps, written anew (issue #1743, steps-draft-runtime.mjs): the same job about a request that waits, under an id of its own. */
export async function enqueueStepsDraftJob(queue, { id }) {
	if (!isTaskDraftId(id)) throw new Error("invalid steps draft reference");
	const jobId = stepsDraftJobId(id);
	await queue.add("task-draft", stampJobData({ kind: "task-draft", taskDraft: { id, steps: true } }), { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/**
 * A drafted fix (issue #1314, fix-draft-runtime.mjs): a reference to one kept draft, which the worker resolves at pickup.
 * Its id is the draft's, so one confirm queues one job, and it has one attempt: a draft is never bought twice.
 */
export async function enqueueFixDraftJob(queue, { id }) {
	if (!isFixDraftId(id)) throw new Error("invalid fix draft reference");
	const jobId = fixDraftJobId(id);
	await queue.add("fix-draft", stampJobData({ kind: "fix-draft", fixDraft: { id } }), { jobId, attempts: 1, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } });
	return jobId;
}

/**
 * One run of a folder's task (issue #1358, folder-task-taker.mjs `folderTaskJobFields`), under the one id a task and its run have, so
 * adding it twice queues one. It is tried again as any local run is: each attempt starts from a copy of its own.
 */
export async function enqueueFolderTaskJob(queue, fields, jobId) {
	if (folderTaskOfJob(fields) === null || typeof jobId !== "string") throw Object.assign(new Error("invalid folder task job"), { code: "invalid" });
	await queue.add("local", stampJobData(withModelSelectionGeneration(fields)), { jobId, attempts: 2, backoff: { type: "exponential", delay: 60_000 }, removeOnComplete: finishedJobKept(LOCAL_JOB_KEPT_COMPLETED_S), removeOnFail: finishedJobKept(LOCAL_JOB_KEPT_FAILED_S) });
	return jobId;
}

/**
 * The queue a HOST-AFFINE job goes to (issue #57): work only one machine can do, because the folder, the
 * secret resolver or the wait-check script lives there.
 *
 * `@` is the separator because it is outside the worker-name charset (`[A-Za-z0-9._-]`), so
 * `pi-jobs@<name>` decomposes unambiguously and a name can never contain one. A SUFFIX rather than a
 * prefix so `KEYS bull:pi-jobs*` still shows an operator the whole deployment.
 *
 * Deliberately a separate queue rather than a field the pickup gate filters on. BullMQ has no selective
 * pop, so filtering would mean taking a job and putting it back -- and promotion out of the delayed set is
 * gated on each worker's OWN `Date.now()` in two places, so the host whose clock runs fastest wins every
 * hop deterministically. A job that had to reach a different host might never get there, and jitter cannot
 * fix it: it randomises WHEN the wake is, not WHO wins it.
 */
export const hostQueueName = (worker) => `${QUEUE}@${worker}`;

/**
 * Every queue name this deployment drains: the shared one, plus one per named host (issue #57).
 *
 * Derived from the REGISTRY rather than from configuration, because the reader is usually the admin or
 * the CLI, which know their own host at best and the fleet not at all. A deployment with no named worker
 * that declared NO name yields exactly `[QUEUE]`, so every existing caller is unchanged. Note that this
 * is derived from `routes`, not from a row existing: every worker publishes a row, named or not.
 *
 * This exists because a host queue that no reader knows about is worse than no host queue: the panel
 * would show zero schedulers while cron ran, and `pi-dispatch pause` would stop half a deployment while
 * reporting success -- the silent no-op its own comment already warns about for a mistyped name.
 */
export function fleetQueueNames(hosts) {
	const seen = new Set();
	for (const h of hosts ?? []) {
		// A host has a queue only when it DECLARED a name. Every worker publishes a registry row -- that is
		// what lets an unnamed fleet be seen at all -- but an undeclared one drains only the shared queue,
		// so deriving queue names from every row would invent `pi-jobs@<hostname>` for a queue nothing
		// reads: pausing it would create a real key for a phantom, and the counts would be a queue that can
		// never have jobs.
		if (h?.routes !== true && h?.routes !== "true") continue;
		const name = h?.name;
		// VALIDATED, because this is peer-written data crossing a trust boundary. `hostQueueName`'s own
		// contract leans on the charset -- `@` is the separator precisely because a name cannot contain one
		// -- and nothing else re-checks it. A name with a `:` makes `new Queue` throw, which would take the
		// kill switch out entirely; one with an `@` would not decompose.
		if (typeof name !== "string" || !WORKER_NAME_RE.test(name)) continue;
		seen.add(name);
	}
	// Deduped: two rows naming one host would double-count its jobs in a summed status.
	return [QUEUE, ...[...seen].sort().map(hostQueueName)];
}

/** The name charset, duplicated from `config.mjs` deliberately: this module imports nothing. */
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export { chainedJobId, localJobId, deliveryJobId, gitlabDeliveryJobId, forgeDeliveryJobId, manualCanaryJobId, manualTriggerJobId };

/**
 * BullMQ's `jobScheduler` and `repeat` getters are `new Promise(async (resolve) => { ... await this.client ... })` (read
 * at 5.80.4). A connection that gave up rejects `this.client` inside that async executor, where no caller can reach it:
 * the outer promise never settles and the rejection is unhandled, which ends the process. One `getJobSchedulers` on a
 * refused or absent Valkey took the whole console down, from behind every `.catch` and timeout its readers carry.
 *
 * So the connection is awaited FIRST, out here, where a rejection is the caller's. Past that `this.client` is settled and
 * resolved, so the getter's own await cannot reject. Guarding each call site instead was the other way, and one of them
 * already did (`await q.client` in trigger-schedule-zones): the next caller would have to know, and `makeQueue` is the one
 * place every queue of this project is built.
 *
 * The constructor is the same class of fault at another address. `RedisConnection.close` removes every listener, and a
 * connect still in flight then fails into `emit("error")`, which with no listener throws out of a promise chain nothing can
 * reach, so a read that closed its queue at its own bound ended the process a moment after it answered. A queue that was
 * closed has nobody left to tell, so that one emit says nothing (`quietOnceClosed`).
 *
 * The children fail in a way of their own (issue #986). Each getter builds its child once and keeps it for the queue's
 * life (`_jobScheduler`, `_repeat`), and a child has a `RedisConnection` of its own over the queue's client, whose promise
 * is one INFO, the version check. On a queue whose commands have a bound (`consoleQueueConnection`) that INFO ends at the
 * bound when Valkey has stopped answering, and the child's promise stays rejected from then on: every later
 * `getJobSchedulers` of that queue rejected at once, with Valkey long back and every other read of the same queue
 * answering, until the process was restarted. So a child whose connection gave up is not kept (`#settled`): its slot is
 * cleared and it is closed, the call that met it still rejects with the INFO's own error, and the next call builds a
 * child and sends a new INFO. Not a retry in here, which would make one bound two for a caller that owes its answer
 * within one. And not the reader's to do: it replaces a queue whose OWN client ended, which this queue's had not, and
 * it never sees a host queue's schedule read fail.
 *
 * One call at a time enters each getter (`#child`). BullMQ's getter awaits the client inside its `if (!this._jobScheduler)`,
 * so two first calls in one tick each built a child and the slot kept the second; the first stayed on the client, its
 * three listeners with it, and nothing held it to close it.
 *
 * And `close` closes the scheduler child, which BullMQ's own close never does (it closes `_repeat` alone). A child is
 * handed the queue's client as an instance, which BullMQ takes for a shared one: closing the child takes its three
 * listeners off the client and sends no QUIT, and the queue goes on reading.
 *
 * A child closed with its promise still to reject is the constructor's fault again, so every close of a child goes
 * through `closeChild`, which puts the constructor's guard on the child's connection first. There are three: `close`,
 * for the children in their slots; `#settled`'s handler, for a child whose connection gave up; and `#settled` itself,
 * for a child that arrives once the queue is closed, which nothing else would close. BullMQ's own close closes
 * `_repeat` as well, and finds there only the child `close` closed a line earlier: `close` awaits nothing before it,
 * and BullMQ's close reads the slot before its own first await (read at 5.80.4: without telemetry `trace` calls its
 * callback at once). With an await between the two, a repeat child built meanwhile was closed by BullMQ with no guard on
 * it, and on a client that had ended its promise rejects at once: `close()` and a first `getRepeatableJobs()` in one
 * tick ended the process.
 */
class SettledQueue extends Queue {
	// The children `#settled` has seen, so each is watched once however many calls it is handed to.
	#watched = new WeakSet();
	// The getter call in flight for each slot, or null.
	#building = { _jobScheduler: null, _repeat: null };
	// True from the first `close` on: a child that arrives after it is closed as it arrives (`#settled`).
	#closed = false;

	constructor(name, options) {
		super(name, options);
		quietOnceClosed(this.connection);
	}

	get jobScheduler() {
		return this.#child("_jobScheduler", () => super.jobScheduler);
	}

	get repeat() {
		return this.#child("_repeat", () => super.repeat);
	}

	// The slot's child through BullMQ's own getter (`build`), one call at a time. The promise handed out is the one that
	// clears `#building`, so by the time a caller goes on the next call enters the getter again, and finds the slot filled.
	#child(slot, build) {
		this.#building[slot] ??= this.client
			.then(build)
			.then((child) => this.#settled(slot, child))
			.finally(() => {
				this.#building[slot] = null;
			});
		return this.#building[slot];
	}

	// Watches `child`'s own connection promise, once. Attached before the child is handed to any caller, so when a
	// caller's await of that promise rejects the slot is already clear, and the child is closed.
	#settled(slot, child) {
		if (!this.#watched.has(child)) {
			this.#watched.add(child);
			child.waitUntilReady().catch(() => {
				// Never false while one call at a time enters the getter (`#child`): a slot is filled only when it is empty,
				// and only this handler empties it, so it still holds this child. Kept so that this handler is right by
				// itself: without `#child`'s rule, clearing the slot for a child that lost a race would drop the one that won.
				if (this[slot] === child) this[slot] = undefined;
				closeChild(child);
			});
			if (this.#closed) closeChild(child);
		}
		return child;
	}

	// Nothing is awaited before BullMQ's close (the class comment says what an await there cost), and nothing after it
	// needs one: a child's close ends within this call's microtasks, before the queue's own connection can have closed.
	async close() {
		this.#closed = true;
		for (const child of [this._jobScheduler, this._repeat]) if (child) closeChild(child);
		return super.close();
	}
}

// The connections `quietOnceClosed` has wrapped, so a second call for one wraps nothing.
const quieted = new WeakSet();

/**
 * From here on an "error" this BullMQ connection emits while nothing listens for it says nothing, where it threw.
 * `RedisConnection`'s constructor chains `initializing.catch((err) => this.emit("error", err))` and its `close` ends
 * with `removeAllListeners()`, so without this a connection closed before its promise rejected throws out of that chain
 * (`SettledQueue` says what that costs). While anything listens the emit is BullMQ's own.
 */
function quietOnceClosed(connection) {
	if (quieted.has(connection)) return;
	quieted.add(connection);
	const emit = connection.emit.bind(connection);
	connection.emit = (event, ...args) => (event === "error" && connection.listenerCount("error") === 0 ? false : emit(event, ...args));
}

/**
 * Close one child of a queue (`_jobScheduler`, `_repeat`): the one way `SettledQueue` closes a child. Never throws, and
 * a second call for one child closes nothing again. Guarded first, since the close is what removes the listeners.
 */
async function closeChild(child) {
	quietOnceClosed(child.connection);
	try {
		await child.close();
	} catch {
		// a child that cannot close has nothing left to close: its listeners came off in the close's own `finally`
	}
}

/**
 * A queue handle. `name` defaults to the shared queue, so every existing caller is unchanged and a
 * single-host deployment never names anything else.
 *
 * `metaWrite: false` (issue #1036) is for a reader that promises to write nothing. BullMQ's `Queue` constructor writes
 * the queue's meta hash (`version`, `opts.maxLenEvents`) as soon as its client is ready, so building a queue to READ it
 * created `bull:<queue>:meta` on a Valkey that held nothing, and that key is what the look for queues takes for a queue
 * that exists (`discoverHostQueuesReporting`). BullMQ's own `skipMetasUpdate` leaves that write out (read at 5.80.4,
 * queue.js). Nothing a queue built this way does needs it: the scripts that want `opts.maxLenEvents` set it themselves
 * when it is missing (`getOrSetMaxEvents`), the pause script writes `paused` and reads neither field, and `version` is
 * read by nobody here. So such a queue can still pause, resume and add; what it will not do is write by being built.
 * The default keeps the write, as every worker's and every producer's queue has it.
 */
export function makeQueue(connection, { name = QUEUE, metaWrite = true } = {}) {
	// Issue #464: only a connection `parseConnection` built, which judges and pins the Valkey it dials.
	assertJudgedConnection(connection);
	const queue = new SettledQueue(name, { connection, ...(metaWrite ? {} : { skipMetasUpdate: true }) });
	// Issue #468: an error of this queue is one line, its message, never BullMQ's console.error of the whole object.
	// A queue that gives up is the kind a long-lived reader replaces, so it is the kind that repeats the line per read.
	onValkeyError(queue, `queue ${name}`, undefined, { quietly: givesUp(connection) });
	return queue;
}

/**
 * The connection of a queue the operator console builds (issue #842): `failFast`, and each command bound
 * (`parseConnection`'s `commandTimeoutMs`, issue #867), so a pause, a preview's read or a page's count on a Valkey that
 * is connected and stopped answering ends at the bound rather than when Valkey wakes. A command past it that had been
 * sent carries `valkeyMayStillRun`, which is what lets the kill switch say a queue's pause "may or may not have been
 * made" instead of waiting for it. The ONE place the console passes the bound, so the queues behind the kill switch,
 * the failed-job and steer actions, the fleet reader and the status read have it by one spelling, and since issue #961
 * so do the one-shot queues of a rerun, a parked answer, a `dispatch_run`, a trigger fire, the zero touch grouping job
 * and the schedule page, and since issue #987 the queues of a held job's cancel, `cancelHeldJob` (not yet: the panel's
 * scheduler list, `readSchedulers`, under a timer of its own); never for a Worker (`parseConnection` says why).
 * `parseConnectionFn` is the caller's seam.
 *
 * The console's raw clients take the same bound by another door, the admin's `boundedClient` (`makeRedisClient`'s
 * `commandTimeoutMs`, with the offline queue kept and the socket dropped at once on disconnect): the steer inbox, a
 * re-run's and a parked answer's preview, Fire now's latch, the zero touch and answerer services, and since issue #987
 * the three cancels (a queued job's preview and confirm, a held job's). The budget writes, and since issue #987 the
 * hour's count of a `dispatch_run` and the `envelope-set` preview's read of the split, use the admin's fail fast
 * client instead (`writeClient`: the same bound, no offline queue, connected first), so a Valkey that refuses the
 * connection answers them at once. What still runs on a raw client with no command bound are reads, each ended by a
 * timer of its own and its client dropped after it: the queue discovery (`readFleetQueues`), the split and its
 * history for every other caller (`readAllocations`), the registry and the held jobs (`readHosts`, `readHeldJobs`),
 * the budget and capacity reads (`readBudget`, `readScopedBudget`, `readDollarCounters`, `readCapacity`), the run
 * mirror (`listRunsMerged`), the triggers' stalls (`readTriggersWithStalls`), the connections and models views where
 * no client is lent to them (`readConnections`, `readModelsView`) and the schedule page's host read
 * (`readScheduleHosts`).
 */
export function consoleQueueConnection(url, parseConnectionFn = parseConnection) {
	return parseConnectionFn(url, { failFast: true, commandTimeoutMs: VALKEY_COMMAND_TIMEOUT_MS });
}

/**
 * Close `queue`, or drop its connection when the close is not answered within `ms`. Never throws. BullMQ's close sends
 * QUIT and waits for the answer, which a Valkey that stopped answering on an open socket never gives, and a QUIT that
 * timed out leaves that socket open: so the close first, then `disconnect()`. The drop is started and not waited for:
 * BullMQ's `disconnect` awaits the queue's connection first, which on a queue built while Valkey takes connections and
 * answers none is not settled for over half a minute. A caller that owes its answer within a bound starts this and
 * does not wait on it either.
 */
export async function closeWithin(queue, ms) {
	let timer;
	const closed = await Promise.race([
		Promise.resolve()
			.then(() => queue.close())
			.then(() => true, () => true),
		new Promise((resolve) => (timer = setTimeout(() => resolve(false), ms))),
	]);
	clearTimeout(timer);
	if (!closed) {
		try {
			Promise.resolve(queue.disconnect?.()).catch(() => {});
		} catch {
			// a drop that throws has nothing left to drop
		}
	}
}

/**
 * Enqueue a local-folder job. Returns the jobId. The data shape is what the processor's runJob
 * consumes (kind/folder/flow/task/provider/model/maxTurns).
 *
 * Its own time (`finishedJobKept`) is its dedup window. Unlike webhooks, local jobs are not redelivered, so a modest one
 * is enough.
 */
export async function enqueueLocalJob(queue, fields, { dataVersions } = {}) {
	return (await addLocalJob(queue, fields, { dataVersions })).id;
}

/**
 * `enqueueLocalJob` for a caller that must SAY whether anything was queued (issue #524): the operator's
 * `pi-dispatch run`. Returns `{ id, existing }`, where `existing` is null for a job this call created, and
 * `{ queuedAt, state }` when the one-minute dedup answered with a job an identical earlier call made.
 *
 * The CLI printed "queued <id>" either way, so a second `run` inside the same minute announced a job while
 * running nothing, under the id of one that had already finished. The dedup itself is deliberate and stays.
 *
 * How a duplicate is told apart, and why not by asking first. BullMQ answers a jobId that already exists by
 * returning the existing id inside a Job object it built LOCALLY for this call, so the return value says nothing
 * about whether anything was stored. Each call therefore puts a random nonce of its own on the job's data
 * (`enqueueNonce`) and reads the stored job back AFTER the add: the stored nonce is this call's exactly when
 * this call's add is the one BullMQ kept. Exactly one of any number of concurrent identical calls finds its own.
 * The first version compared the add's timestamp instead, and PR #528's review refuted it: calls in the same
 * millisecond share a timestamp, and ten in parallel all reported "created" while one job existed. A lookup
 * BEFORE the add has the same flaw by construction, since every concurrent caller can see nothing.
 *
 * The nonce is on job data, never inside `trigger`, which is the object copied into /job/event.json: it is the
 * producer's bookkeeping and the agent has no use for it. Only the two reporting producers add it (this one and
 * `enqueueTriggerRunReporting`), so a job from the outbox collector or a cron tick keeps exactly the data it had.
 *
 * A separate function rather than a change to `enqueueLocalJob`'s return, because the outbox collector consumes
 * that as a bare id and prints nothing to a person. It also keeps its one Valkey round trip: only this function
 * pays for the read back.
 *
 * `state` is BullMQ's own word for where the job is (`waiting`, `active`, `completed`, `failed`, `delayed`
 * and the rest), or null when the state could not be read; the caller then says it is already queued or
 * done rather than inventing one. A read that fails outright returns `existing: undefined`: whether this
 * call queued anything is then unknown, and the caller says so instead of guessing either way.
 */
export async function enqueueLocalJobReporting(queue, fields, { dataVersions } = {}) {
	return addReporting(queue, (enqueueNonce) => addLocalJob(queue, { ...fields, enqueueNonce }, { dataVersions }));
}

/**
 * Fire one cron trigger by hand (`pi-dispatch run --trigger <id>`, issue #505), reporting like
 * `enqueueLocalJobReporting` and through the same nonce and read back, so a second call in the same minute says
 * the first job was already queued instead of announcing one it did not make.
 *
 * `schedule` is the trigger's own scheduler entry from `loadSchedules`, and its `data` is passed through WHOLE, with
 * only the nonce added: the folder, the flow or command, the task, `github`, `packages`, `resume`, the model fields,
 * `trigger: { id, pattern }` and a job-level `portfolio`. Field by field through `addLocalJob` was the other way, and
 * it is the one that drops a field the next issue adds to the schedule. The options are the schedule's too, so the
 * job is not retried, as a scheduled tick is not (a scheduler job carries no `attempts`). The id is
 * `manualTriggerJobId`'s, so `localEventContext` reports `source: "cron"` with `scheduledFor: null`. `agentStart` is the
 * one mark added beside the nonce: an agent fired it by itself, with no person's confirm (issue #1456, `addLocalJob`'s).
 */
export async function enqueueTriggerRunReporting(queue, schedule, { now = new Date(), jobId = manualTriggerJobId({ triggerId: schedule.schedulerId, now }), deferredStart, agentStart, agent } = {}) {
	return addReporting(queue, async (enqueueNonce) => {
		// `--after` (issue #1126): the fire's date, at job level, stamped so an older worker defers the job rather than run
		// it now. Absent, the data is the schedule's exactly as before, with only the nonce added.
		// `agent` (issue #1778): a person let pi go on with it. It asks for no version: an older worker has no other agent than pi.
		const extra = { ...(deferredStart !== undefined && { deferredStart }), ...(agent !== undefined && { agent }) };
		const data = Object.keys(extra).length === 0 ? withModelSelectionGeneration(schedule.data) : stampJobData({ ...withModelSelectionGeneration(schedule.data), ...extra });
		await queue.add(schedule.name, { ...data, ...(agentStart === true && { agentStart: true }), enqueueNonce }, { ...schedule.opts, jobId });
		return { id: jobId };
	});
}

/** The add, then the read back that says whether THIS call's add is the one stored (see `enqueueLocalJobReporting`). */
async function addReporting(queue, add) {
	const enqueueNonce = randomUUID();
	const { id } = await add(enqueueNonce);
	let stored;
	try {
		stored = await queue.getJob(id);
	} catch {
		return { id, existing: undefined };
	}
	// No stored job: it was removed between the add and this read (a `cancel` racing it). Nothing says it was
	// a duplicate, so it reads as created, which is what the add itself answered.
	if (!stored || stored.data?.enqueueNonce === enqueueNonce) return { id, existing: null };
	let state = null;
	try {
		const s = await stored.getState();
		state = typeof s === "string" && s !== "unknown" ? s : null;
	} catch {}
	return { id, existing: { queuedAt: Number.isFinite(stored.timestamp) ? stored.timestamp : null, state } };
}

/**
 * The one sentence for a swallowed local enqueue (issue #524), shared by `pi-dispatch run` and the admin's
 * `/dispatch run` so the two producers an operator types cannot drift apart. `existing` is
 * `enqueueLocalJobReporting`'s: the time is the first job's own, in this process's local time, and a state the
 * queue could not give is said as "already queued or done" rather than guessed.
 */
export function swallowedRunSentence(jobId, existing) {
	const at = Number.isFinite(existing?.queuedAt) ? new Date(existing.queuedAt) : null;
	const hhmm = at ? ` at ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}` : "";
	return `an identical run was queued${hhmm} as ${jobId} (${existing?.state ?? "already queued or done"}); nothing new was queued.`;
}

async function addLocalJob(queue, { folder, flow, task, command, provider, model, maxTurns, models, fallbackModels, auxiliaryModels, modelSelection, agent, thinkingLevel, requires, loginsAsked, onlyLoginsAsked, maxCostUsd, maxSubscriptionUsd, idleTimeoutMinutes, stallTimeoutMinutes, maxMinutes, packages, image, backend, excludeTools, excludeExtensions, excludeExtensionTools, mcp, skillsDir, secrets, secretFiles, secretsProfile, recover, steer, chainDepth, parentJobId, agentStart, jobId, enqueueNonce, dataVersion, now = new Date() }, { dataVersions } = {}) {
	const minute = now.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM -- the dedup window
	// A caller-supplied jobId (the outbox collector's retry-idempotent chainedJobId) wins; otherwise the
	// minute-windowed localJobId is the dedup key. A command job (issue #189) fills the flow slot with
	// `cmd:<command>` rather than leaving it empty: a command trigger carries no flow/task, so without it
	// two DIFFERENT commands on one folder in one minute would hash identically and the second would
	// vanish silently -- and the `cmd:` prefix keeps a command named X from colliding with a flow named X
	// (`:` is outside the skill-name charset, so no real flow can spell the prefixed form). A flow job's
	// key is byte-identical to before the feature.
	const id = jobId ?? localJobId({ folder, flow: command !== undefined ? `cmd:${command}` : flow, task, minute, provider, model, models, fallbackModels, auxiliaryModels, modelSelection });
	// image/chainDepth/parentJobId land on `data` only when present, so a plain non-chained job's data is
	// byte-identical. `image` is the container image this job runs in (INT-TRIGGERS-FILE-CONTRACT); absent
	// resolves the deployment default at job start, never a value frozen here.
	// Stamped with the version its fields need (issue #761, `stampJobData`): nothing while that is 1. Before the add, so
	// input from a newer release throws here and nothing is queued.
	const data = stampJobData(withModelSelectionGeneration({
		kind: "local",
		folder,
		flow,
		task,
		// The registered pi command this job dispatches instead of a flow (issue #189). Conditional like
		// `image`, so a flow job's data keeps exactly the keys it has today; the parse-level XOR means a
		// job carrying it has flow/task undefined, which JSON serialization drops.
		...(command !== undefined && { command }),
		provider,
		model,
		maxTurns,
		// Issue #502: the allowed-model list, conditional like `image`, so a job whose trigger named none keeps its
		// data byte-identical. An outbox child carries its parent's (outbox.mjs), never one its request file names.
		...(models !== undefined && { models }),
		...(fallbackModels !== undefined && { fallbackModels }),
		...(modelSelection !== undefined && { modelSelection }),
		...(auxiliaryModels !== undefined && { auxiliaryModels }),
		// Issue #1409: the thinking level, passed through for the outbox child that inherits its parent's (outbox.mjs). It asks
		// for version 20 (JOB_DATA_FIELD_VERSIONS), so an older worker defers the job rather than run it at pi's default.
		...(thinkingLevel !== undefined && { thinkingLevel }),
		// Issue #1778: the agent its automation is held to, for a review and a chained child, which have no entry of their own to read it from.
		...(agent !== undefined && { agent }),
		// Issue #1321: the labels its machine must hold, for the outbox child that inherits its parent's.
		...(requires !== undefined && { requires }),
		...(loginsAsked !== undefined && { loginsAsked }),
		...(onlyLoginsAsked !== undefined && { onlyLoginsAsked }),
		// Issue #501: the per-job dollar cap, passed through for the outbox child that inherits its parent's.
		...(maxCostUsd !== undefined && { maxCostUsd }),
		// Issue #1008: the list-price allowance for subscription calls, as written and only when set, like the cap. It asks
		// for version 12 (JOB_DATA_FIELD_VERSIONS), so an older worker defers the job rather than run it with no allowance.
		...(maxSubscriptionUsd !== undefined && { maxSubscriptionUsd }),
		// Issue #888: the trigger's limits, conditional like the cap, so a job that names none has the data it always had.
		...(idleTimeoutMinutes !== undefined && { idleTimeoutMinutes }),
		...(stallTimeoutMinutes !== undefined && { stallTimeoutMinutes }),
		...(maxMinutes !== undefined && { maxMinutes }),
		// Issue #800: the outbox child's `"packages": false`, off its parent's data. Not in this function's list before, so the collector could not have
		// passed it. A key every worker already reads, so it asks for no `dataVersion`. Conditional like `image`, so no other job's data moves.
		...(packages !== undefined && { packages }),
		...(image !== undefined && { image }),
		// #227. WHERE this job's container is built. Conditional like `image`, so a trigger that named no
		// venue produces byte-identical job data -- and at JOB level, never inside `trigger`, for the reason
		// `image` and `skillsDir` are: `trigger` is copied VERBATIM into `/job/event.json`, so a key added
		// there becomes agent-visible input, and where the box was built is the worker's business rather
		// than the agent's.
		...(backend !== undefined && { backend }),
		// #291. WHAT the session's agent may not do. Conditional like `backend`, and at JOB level for the
		// same reason: `trigger` is copied verbatim into /job/event.json, and a permission boundary is the
		// worker's business, never agent-visible input to reason about.
		...(excludeTools !== undefined && { excludeTools }),
		// Issue #800. Each its own conditional, and at JOB level, excludeTools' two reasons: a dropped list runs the job with what the
		// file takes away, and what the session may not load is the worker's business, never agent-visible input.
		...(excludeExtensions !== undefined && { excludeExtensions }),
		...(excludeExtensionTools !== undefined && { excludeExtensionTools }),
		...(mcp !== undefined && { mcp }),
		// The host directory of operator-authored skills this trigger injects (REQ-PER-TRIGGER-SKILLS).
		// Conditional like `image`, so an unflagged job's data stays byte-identical, and at JOB level rather
		// than inside `trigger` because a worker-host path is an execution knob, not a fact about the
		// delivery -- and `trigger` is the object copied into /job/event.json.
		...(skillsDir !== undefined && { skillsDir }),
		// REQ-TRIGGER-SECRETS, on the forge path's terms: references only, resolved by the worker at job
		// start. A cron trigger may bind secrets (a nightly deploy is the obvious user), which is where
		// this differs from `replicas` -- that one is refused on a local job and this one is not.
		...(secrets !== undefined && { secrets }),
		...(secretFiles !== undefined && { secretFiles }),
		...(secretsProfile !== undefined && { secretsProfile }),
		// Issue #645: durable runs, enqueueForgeJob's rule (only when armed, job level, never part of the id). No local
		// producer passes it today, and no trigger can: the loader refuses run.recover on cron. It is accepted here so a
		// local producer that gains it later cannot quietly move the minute-windowed dedup key by doing so.
		...(recover === true && { recover: true }),
		// Issue #646: steering a running job, the same rule (only when armed, job level, never part of the id). Unlike
		// recover a local producer can pass it: the loader allows run.steer on cron, and an operator's local run may ask.
		...(steer === true && { steer: true }),
		...(chainDepth !== undefined && { chainDepth }),
		...(parentJobId !== undefined && { parentJobId }),
		// Issue #1456: an agent started this run by itself, with no person's confirm, so it keeps a number of turns whatever its
		// trigger or the deployment lifted (`turnLimitOf`, no-limit.mjs). Only when so, and it asks for no `dataVersion`: a worker
		// that does not know the mark knows no lifted limit either, and a job that carries the word is stamped for that.
		...(agentStart === true && { agentStart: true }),
		// Issue #524: `enqueueLocalJobReporting`'s own mark, so it can tell whether ITS add is the one stored.
		...(enqueueNonce !== undefined && { enqueueNonce }),
	}), dataVersion, dataVersions);
	await queue.add("local", data, {
		jobId: id,
		attempts: 2,
		backoff: { type: "exponential", delay: 60_000 },
		removeOnComplete: finishedJobKept(LOCAL_JOB_KEPT_COMPLETED_S),
		removeOnFail: finishedJobKept(LOCAL_JOB_KEPT_FAILED_S),
	});
	return { id };
}

// Coalesces rapid re-label spam; the GUID jobId + its retention (`FORGE_JOB_RETENTION_S`) handle exact redelivery, so
// this window only needs to absorb burst re-labels, not the full redelivery window. A Forgejo replay is the exception:
// it carries a new delivery id, so this window is the only layer that coalesces one, and only inside it.
export const SEMANTIC_WINDOW_MS = 10 * 60 * 1000;

/**
 * Close a terminal run's semantic window (#899, REQ-DEDUP-BY-DELIVERY-GUID). Never throws.
 *
 * The window exists to coalesce rapid duplicate deliveries into one ACTIVE job. A ttl-mode key outlives the job it
 * was set for (bullmq 5.80.4, `removeDeduplicationKeyIfNeededOnFinalization.lua`: a finished job deletes its key only
 * when it has no ttl), so without this a person's answer that lands within ten minutes of the delivery that STARTED
 * the parked run is swallowed against that finished run: the receiver answers `deduplicated`, nothing runs, and the
 * marker stays. Once a run has parked, the next delivery on its key is a deliberate answer, never a duplicate.
 *
 * It asks the BullMQ job itself, rather than rebuilding the key from the job data: `job.deduplicationId` is the id
 * the add stored with the job (`deid` in its hash), so there is no second spelling of the key format to drift from
 * `enqueueForgeJob`'s, and it covers every suffix (the `closed:`/`cmd:` slot, a replica's `:r<n>`) by construction.
 * And `job.removeDeduplicationKey()` is a compare-and-delete (`removeDeduplicationKey-1.lua`: DEL only when the key
 * still holds THIS job's id), where `queue.removeDeduplicationKey(id)` is a bare DEL that could free a key a later
 * job now holds.
 *
 * Fails open with a named line: a failure only leaves today's behaviour (the answer waits out the window).
 * A job that was moved here from another machine holds that window on the queue it came from too (`windowsLeft`): both go.
 * `released` is false, logged as a release and not as a failure, when the key is already gone (the window lapsed
 * during a long run) or now names another job.
 */
export async function releaseSemanticWindow(job, log = () => {}, { cause = "parked", timeoutMs = 2_000 } = {}) {
	if (!job?.deduplicationId || typeof job.removeDeduplicationKey !== "function") return false;
	const source = ["parked", "steer", "policy"].includes(cause) ? cause : "policy";
	const note = (event, fields) => { try { log(event, { jobId: job.id ?? null, cause: source, ...fields }); } catch {} };
	let timer;
	try {
		// Worker connections wait through reconnects indefinitely. Cleanup must not keep a refused job active that
		// long; a late command remains safe because the job's method compares ownership inside its delete.
		const released = (await Promise.race([
			Promise.resolve().then(async () => {
				const freeWindows = await windowsLeft(await job.queue?.client, job.queue, job);
				const own = await job.removeDeduplicationKey();
				await freeWindows();
				return own;
			}),
			new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("semantic window release timed out"), { code: "ETIMEDOUT" })), timeoutMs); }),
		])) === true;
		note("semantic_window_released", { released });
		return released;
	} catch (error) {
		note("semantic_window_release_failed", { code: typeof error?.code === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(error.code) ? error.code : "error" });
		return false;
	} finally {
		clearTimeout(timer);
	}
}

const SEMANTIC_REPAIR_LIMIT = 3;
const semanticStateError = (code) => Object.assign(new Error(code), { code });

/**
 * Repair only a stale terminal policy owner, then ask the ordinary add to arbitrate the new delivery (#899).
 * No pre-read on a normal enqueue or GUID replay. The add's returned Job has the INCOMING data and options even
 * when its id names a different job, so it is never evidence of what the survivor did. All repair reads are of
 * that actual owner's hash and completed membership on the destination queue, through the pinned internals leaf.
 *
 * Returns `{ added, owner }`: `owner` is what that read found of the job that kept the window (`{ ended, pttlMs }`,
 * issue #932), null when nothing was swallowed or the queue has no client to read it with.
 *
 * `onAdd` (issue #987), when given, is called right before EACH add, the first and every one a repair asks for: the
 * caller's mark that an add is about to leave, so what is thrown before the first call was thrown with nothing sent.
 */
async function addForgeWithSemanticRepair(queue, kind, data, opts, onAdd = null, now = Date.now) {
	for (let repairs = 0; ; repairs++) {
		if (onAdd) onAdd();
		const added = await queue.add(kind, data, opts);
		if (!added?.id || added.id === opts.jobId) return { added, owner: null };
		// Old dependency-injected queues have only add; a real BullMQ queue always has a client. Their historical
		// comparison remains useful in producer tests, while repair itself is proved against the actual library.
		if (!("client" in queue)) return { added, owner: null };
		// Issue #1309: the owner's read also leaves this delivery's time on a live owner, in the same script, kept at least as
		// long as the two are known to wait (a date is in the window's own key, an `after` is their trigger's).
		const owner = await readSemanticWindowOwner(queue, opts.deduplication.id, added.id, windowAsk(added.id, { deliveryJobId: opts.jobId, at: now(), untilMs: Math.max(deferredStartOf(data)?.at ?? 0, afterMs(data) ?? 0) }));
		// The owner is ending without starting (its item closed, or it joined another job): its window is free now.
		if (owner.state === "left" && repairs < SEMANTIC_REPAIR_LIMIT) continue;
		const kept = { ended: owner.state === "completed" || owner.state === "failed", pttlMs: owner.pttlMs };
		if (owner.state === "invalid") throw semanticStateError("semantic-window-state-invalid");
		// A live owner, or one that used up its attempts on infrastructure: either keeps its window, as before #932.
		if (owner.state === "retained" || owner.state === "failed") return { added, owner: kept };
		if (owner.state === "completed") {
			let result;
			try { result = JSON.parse(owner.rawResult); } catch { throw semanticStateError("semantic-window-result-invalid"); }
			const disposition = semanticWindowDisposition(result);
			if (disposition === "invalid") throw semanticStateError("semantic-window-result-invalid");
			if (disposition === "retain") return { added, owner: kept };
		}
		// Every conditional delete gets its following add, including the final allowed repair. A replacement
		// that keeps changing is an enqueue failure, never a 202 claiming this event was safely coalesced.
		if (repairs >= SEMANTIC_REPAIR_LIMIT) throw semanticStateError("semantic-window-repair-contended");
		if (owner.state === "completed") await releaseCompletedSemanticWindow(queue, opts.deduplication.id, added.id, owner.rawResult, owner.at);
		// An expired/replaced key or a failed compare also asks add again; it may now be this event's turn, or a
		// different live job may own the key. No bespoke insertion and no deletion of the delivery's job hash.
	}
}

/**
 * Enqueue a GitHub-triggered job. Returns `{ jobId, deduplicated, survivingJobId? }` -- the computed
 * per-delivery id, plus whether the SEMANTIC window swallowed this delivery (issue #289; the GUID
 * layer's replays are deliberately invisible, see the comparison below). `enqueueLocalJob` keeps its
 * plain string return: it carries no `deduplication` option, so there is nothing the comparison could
 * see, and its return is consumed as a bare id by the CLI and the outbox. The data shape is what
 * prepare/runJob consumes for the github kind. No `sha` field: the commit is resolved fresh in prepare
 * (C1), so baking a possibly-stale sha here would only race the branch head.
 *
 * `target` is the discriminated subject of the job -- `{ type:"issue"|"pull_request", number, title,
 * body, ... }` -- built by the receiver's filter from the INT-WEBHOOK-PAYLOAD-SUBSET fields. Its `number`
 * keys the semantic dedup window; GitHub issues and PRs share one per-repo number sequence, so the key is
 * collision-free without encoding the type. That is a fact about GitHub, not about forges -- see
 * `enqueueGitLabJob`, where they are separate sequences and the type has to be in the key.
 *
 * Two dedup layers, ADDITIVE and independent:
 *   - `jobId` (the delivery GUID) is exact-per-delivery: a redelivered webhook resolves to the same
 *     id and BullMQ's `EXISTS jobId` rejects it -- REQ-DEDUP-BY-DELIVERY-GUID.
 *   - `deduplication` keys on `repo#number:flow` for SEMANTIC_WINDOW_MS: distinct GUIDs from rapid
 *     re-labels or repeated PR pushes coalesce to one active job. It coexists with jobId; it does not
 *     replace it. One delivery has no such window: a person's bare word on what a council settled on the item
 *     (`councilHears`, issue #1241), which starts no run.
 */
export async function enqueueGitHubJob(queue, fields, options) {
	return await enqueueForgeJob(queue, "github", fields, options);
}

/**
 * Enqueue a GitLab-triggered job. Structurally the twin of `enqueueGitHubJob` -- and now literally the
 * same body, because everything that differs between them turned out to be two table entries.
 *
 * `projectId` rides the data because every GitLab API path the worker needs takes the numeric project id.
 * A GitLab project path is `group/subgroup/project` with no fixed segment count, so the `owner/name` split
 * the GitHub path uses does not merely fail on one, it SUCCEEDS wrongly: both halves come back non-empty
 * and the project silently becomes its own parent group. Carrying the id sidesteps the grammar entirely;
 * `repo` stays as the human-readable label for logs, run history and pause-window scopes.
 */
export async function enqueueGitLabJob(queue, fields, options) {
	return await enqueueForgeJob(queue, "gitlab", fields, options);
}

/**
 * Enqueue a forge-triggered job of any kind. Returns the jobId.
 *
 * The two named wrappers above are spellings of this. They were separate bodies until a third and fourth
 * forge made that four copies of the retention window, the retry policy, the backoff and BOTH dedup
 * layers -- four places for one of them to be quietly weakened while every test stayed green.
 *
 * The semantic dedup key encodes the TARGET TYPE through `targetSeparator`, which GitHub alone does not
 * need: it numbers issues and pull requests from one per-repo sequence, so `repo#7` names exactly one
 * thing. GitLab numbers them separately, so issue #5 and merge request !5 would collide on `project#5:flow`
 * -- one silently coalescing into the other's 10-minute window and never running. The separator is each
 * forge's own notation, and it lives in the table because it is a fact about the forge.
 *
 * Forge-specific data fields are listed EXPLICITLY rather than collected with a rest spread. A spread
 * would persist whatever a caller happened to pass into durable job data, and this object is copied
 * verbatim into `/job/event.json` -- a place where an unreviewed field has no business.
 *
 * REPLICAS (REQ-REPLICA-RUNS) are the one case where one delivery becomes more than one job, and BOTH dedup
 * layers have to be told, not just the id. The caller loops and passes `replica` 1..N; each pass is an
 * ordinary enqueue with a distinct id and a distinct semantic key. The `replica` suffix on the dedup id is
 * added ONLY when a replica is set, so re-deliveries of each replica still coalesce within the 10-minute
 * window, replicas never coalesce against each other, and an unflagged job's dedup id is the same string it
 * has always been.
 *
 * `noticeOnDrop` (issue #932, `duplicate-notice.mjs`): when the window swallows this delivery against a job that has
 * already ENDED, also add a notice job the worker answers with a comment, so the item says the request was dropped.
 * The receiver's arms and the poller ask for it; the console does not, since it tells its own person on the page. A
 * notice that cannot be added is answered `noticeFailed` and never fails the enqueue: the swallow already happened.
 *
 * `routeFn` and `onAdd` (issue #987) are for a caller that must say what it sent within a bound, the operator
 * console. Left out, as the receiver, the poller and the held-reply settle leave them, nothing here changes: a
 * decision routed to the queue of the host that owns its session goes through a queue this function builds on the
 * caller's own connection and closes, waiting for that close. That queue is built after the caller connected its
 * own, and on a Valkey that takes connections and answers none its add waits for as long as the connection takes to
 * give up, which a persistent producer rides out and a person's confirm cannot. So `routeFn(name)`, when given, hands
 * back the routed queue instead (connected under the caller's own bound, or it throws and nothing was sent), and
 * whoever built that queue closes it: this function does not. `onAdd()` is called right before each add of the job,
 * the first and each one the semantic repair asks for, and never for a throw of the checks before them (a builder's
 * refusal, an approval that is stale or whose state could not be read, a routed queue that was not reached), so its
 * caller knows whether an add was ever started when this throws.
 */
export async function enqueueForgeJob(queue, kind, fields, { dataVersions, noticeOnDrop = false, now = Date.now, routeFn = null, onAdd = null, first = false } = {}) {
	const { jobId, data: built, dedupId } = forgeJobOf(kind, fields, { dataVersions });
	let data = built;
	let routedName = null;
	// Bind the delivery to the request visible at ingress: a delayed old reply must never decide a later park.
	// A reply held before publication has no binding yet; its post-park enqueue reads again here.
	if ((data.gates?.length > 0 && data.trigger?.comment) || data.approvalRequestId !== undefined) {
		const found = await makeApprovalStore({ redis: await queue.client }).find(data);
		if (!found.ok) throw new Error("approval-state-unavailable");
		if (data.approvalRequestId !== undefined) {
			if (found.request?.requestId !== data.approvalRequestId) throw new TypeError("approval-request-stale");
		} else if (found.request?.state === "pending" && !(await answersAQuestion(data, found.request, await queue.client))) {
			data.approvalRequestId = found.request.requestId;
		}
		if (data.approvalRequestId !== undefined && found.request?.hostQueue) routedName = found.request.hostQueue;
		// Issue #761: the binding above adds a field to built data, so the stamp is asked again for what is stored.
		data = stampJobData(data, undefined, dataVersions);
	}
	// Issue #1241: a person's bare word on what a council settled there is no request for a run, so it joins none: swallowed by the window of one that waits or has
	// just ended, it left no job, and neither the council nor anybody else heard the no. The GUID layer still holds, so one delivery is one job. A worker from before
	// councils settled anything would take it for a request and run it, so it says what it is (`councilWord`), and a release that does not know that
	// leaves it. By its pickup it may answer nothing any more: it ends there all the same, since outside the window each of several such words would start a run.
	if (councilWordOf(data) !== null && "client" in queue && (await councilHears(data, await queue.client))) {
		if (onAdd) onAdd();
		await queue.add(kind, stampJobData({ ...data, councilWord: true }, data[JOB_DATA_VERSION_FIELD], dataVersions), { jobId, ...forgeJobOpts() });
		return { jobId, deduplicated: false };
	}
	// Only the host owning the retained session can consume this decision. Central routing also covers console
	// answers and held replies, whose callers may have selected the shared queue before a request existed.
	// Issue #987: a caller that owes its answer within a bound opens the routed queue itself (`routeFn`) and closes it.
	const routed = routedName !== null && routedName !== queue.name ? (routeFn ? await routeFn(routedName) : makeQueue(queue.opts.connection, { name: routedName })) : null;
	// A route that handed back no queue must not fall through to the caller's: that host cannot consume this decision.
	if (routeFn && routedName !== null && routedName !== queue.name && !routed) throw new TypeError("approval-route-unavailable");
	let added;
	let owner = null;
	let notice = null;
	try {
		({ added, owner } = await addForgeWithSemanticRepair(routed ?? queue, kind, data, {
			jobId,
			deduplication: { id: dedupId, ttl: SEMANTIC_WINDOW_MS }, // ttl in ms
			...forgeJobOpts(),
			// Issue #1581: before the jobs that wait, for the task that fixes main.
			...(first === true && { lifo: true }),
		}, onAdd, now));
		if (noticeOnDrop && added?.id && added.id !== jobId && owner?.ended === true) notice = await addDuplicateNotice(routed ?? queue, kind, data, { survivingJobId: added.id, pttlMs: owner.pttlMs, now, dataVersions });
	} finally {
		if (routed && !routeFn) await routed.close();
	}
	// Issue #289: WHICH of the two dedup layers spoke is readable off `queue.add`'s return, and only one
	// of them is. Verified at bullmq 5.80.4's own Lua: a jobId collision (the GUID shield,
	// REQ-DEDUP-BY-DELIVERY-GUID) returns THE SAME id -- structurally invisible here, and correctly so,
	// because a resend of a delivery that IS queued (a hand redelivery, or Azure's own resend) deserves
	// the answer "queued" -- while the `deduplication` option (the 10-minute semantic window) returns the
	// EXISTING job's DIFFERENT id.
	// So `added.id !== jobId` means this delivery was swallowed by the window and created nothing, which
	// the receiver used to log as `enqueued` and answer as success. A defensive undefined (a fake queue
	// predating the comparison) reads as not-deduplicated, today's behaviour exactly.
	// Issue #932: `survivor` says whether the job that kept the window has ended, when it was read; `notice` is the
	// notice job's id, or `noticeFailed` that adding it threw. Issue #1136: `windowEndsAt`, when the window it was
	// swallowed by ends (epoch ms on this producer's clock), when that read gave the window's time to live.
	if (added?.id && added.id !== jobId) return { jobId, deduplicated: true, survivingJobId: added.id, ...(owner !== null ? { survivor: owner.ended ? "ended" : "live" } : {}), ...(owner !== null && Number.isSafeInteger(owner.pttlMs) && owner.pttlMs >= 0 ? { windowEndsAt: now() + owner.pttlMs } : {}), ...(notice ?? {}), ...(routed ? { queue: routedName } : {}) };
	return { jobId, deduplicated: false, ...(routed ? { queue: routedName } : {}) };
}

/**
 * Add the notice for a request the window dropped against an ended job (issue #932): `{ notice: <id> }`, or
 * `{ noticeFailed: true }` when the add threw. Its id is the delivery's replica-free id with `DUPLICATE_NOTICE_SUFFIX`,
 * so every replica of one delivery, and every replay of it, makes one notice between them (BullMQ answers an id it
 * holds with that job). No `deduplication` option: the notice holds no window and so can free none.
 */
async function addDuplicateNotice(queue, kind, data, { survivingJobId, pttlMs, now, dataVersions }) {
	try {
		const id = `${forgeDeliveryJobId(kind, data.trigger?.deliveryId)}${DUPLICATE_NOTICE_SUFFIX}`;
		const windowEndsAt = Number.isSafeInteger(pttlMs) && pttlMs >= 0 ? now() + pttlMs : null;
		await queue.add(kind, stampJobData(duplicateNoticeData(data, { survivingJobId, windowEndsAt }), undefined, dataVersions), { jobId: id, ...forgeJobOpts() });
		return { notice: id };
	} catch {
		return { noticeFailed: true };
	}
}

/**
 * Add the wake notice for a removal on an item that may hold a dated job (issue #1126, `deferred-start.mjs`). `fields` is
 * what the receiver's filter said about the delivery (`kind`, `repo`, `projectId`, `azure`, `target`, `trigger`), and the
 * notice carries no more than `deferredStartWakeData` keeps of it. Its id is the delivery's job id with
 * `DEFERRED_START_WAKE_SUFFIX`, so a replay of the delivery adds nothing (BullMQ answers an id it holds with that job). No
 * `deduplication` option: a notice holds no window, and two removals on one item a second apart must each wake. Returns
 * `{ jobId }`; throws what `queue.add` throws, which the receiver answers 503.
 */
export async function enqueueDeferredStartWake(queue, kind, fields, { dataVersions, part = 0 } = {}) {
	// `part` numbers the notices of one delivery that wakes more than one item (an Azure work item whose tag rules name
	// several repositories): the first keeps the bare suffix, so a delivery that wakes one item has one id, always.
	const jobId = `${forgeDeliveryJobId(kind, fields?.trigger?.deliveryId)}${DEFERRED_START_WAKE_SUFFIX}${Number.isSafeInteger(part) && part > 0 ? part : ""}`;
	await queue.add(kind, stampJobData(deferredStartWakeData({ ...fields, kind }), undefined, dataVersions), { jobId, ...forgeJobOpts() });
	return { jobId };
}

// A forge job's retry policy and retention, one table for both of its enqueue paths (the window-deduplicated one above
// and the late-message resume below). The retention is in SECONDS (`FORGE_JOB_RETENTION_S`, the delivery dedup window
// of REQ-DEDUP-BY-DELIVERY-GUID, retention.mjs); the semantic window's ttl is in ms.
// A function, so every add gets its own objects (bullmq keeps the options it is handed on the job).
const forgeJobOpts = () => ({
	attempts: 2,
	backoff: { type: "exponential", delay: 60_000 },
	removeOnComplete: { age: FORGE_JOB_RETENTION_S },
	removeOnFail: { age: FORGE_JOB_RETENTION_S },
});

/**
 * Enqueue the job a LATE forge message would have started (issue #646, DES-STEER-LATE-MESSAGE-RESUME-OR-REPLY, branch
 * A): `fields` is what the receiver stored as the message's fallback (the object it would have handed
 * `enqueueForgeJob`), rebuilt here through the same explicit field list, under the same delivery-GUID id and the same
 * retry policy, on whichever queue the caller names. NO `deduplication` option: the run it follows held this target's
 * semantic window, and the message is exactly the follow-up that window must not swallow. The GUID layer still holds,
 * so two runs that both ended holding the message (replicas a comment fanned out to) make one job between them.
 * Returns `{ jobId }` (an id bullmq already held answers the same, by design); throws what `queue.add` throws, and
 * the caller falls back to a reply.
 *
 * `once` (issue #1360) names what only one job at a time may stand for: the console's answer to one ask of a question. With no
 * ttl BullMQ holds it from the add until that job ends or is removed, in the add's own script, so two confirms at one moment
 * queue one answer. The second is told who holds it: `{ jobId, heldBy }`, and nothing was added.
 */
export async function enqueueLateForgeJob(queue, kind, fields, { dataVersions, once = null } = {}) {
	const { jobId, data } = forgeJobOf(kind, fields, { dataVersions });
	const added = await queue.add(kind, data, { jobId, ...(once === null ? {} : { deduplication: { id: once } }), ...forgeJobOpts() });
	return once !== null && added?.id && added.id !== jobId ? { jobId, heldBy: added.id } : { jobId };
}

/**
 * The forge job's id, its data (an explicit field list, see `enqueueForgeJob`, stamped by `stampJobData`) and its
 * semantic dedup id. Throws on a bad delivery id or console name, and on input a newer release stored with a
 * `dataVersion` above this build's (issue #761; every caller that rebuilds stored input answers with a reply then).
 */
function forgeJobOf(kind, { repo, projectId, azure, target, flow, command, trigger, queuedBy, provider, model, maxTurns, models, fallbackModels, auxiliaryModels, modelSelection, agent, maxCostUsd, maxSubscriptionUsd, idleTimeoutMinutes, stallTimeoutMinutes, maxMinutes, packages, image, backend, excludeTools, excludeExtensions, excludeExtensionTools, mcp, privateEndpoints, locks, requires, loginsAsked, onlyLoginsAsked, loginsRow, skillsDir, instructions, mayMerge, mayMergePolicy, resume, awaitInput, questionAnswer, questionContinuation, byCouncil, todoReport, gates, approvalRequestId, gateTimeout, gateBudgetRaiseUsd, progress, proposeViews, statusComment, recover, steer, fork, forkPolicy, forkReserveMicros, thinkingLevel, parkedReply, replyReceivedAt, commentAt, console: consoleMeta, secrets, secretFiles, secretsProfile, waitFor, deferredStart, replica, replicas, startedBy, roadmapDrive, dispatcherStart, newTask, followUp, dataVersion }, { dataVersions } = {}) {
	const jobId = forgeDeliveryJobId(kind, trigger?.deliveryId, replica);
	// Issue #1254: a job drive's real starts queued, and the roadmap it started from. Both or neither, closed shapes,
	// never beside a fan-out (the triggers file refuses replicas beside `run.roadmapDrive`). It may carry the drive
	// trigger's `mayMerge`, as that trigger's label job does: merging is the merge exceptions' alone (the owner, 8 Dec).
	if ((startedBy === DRIVE_STARTED_BY) !== (roadmapDrive !== undefined)) throw new TypeError("roadmap-drive-invalid");
	if (startedBy === DRIVE_STARTED_BY && (roadmapDrive === null || typeof roadmapDrive !== "object" || Array.isArray(roadmapDrive) || Object.keys(roadmapDrive).sort().join(",") !== "project,roadmap" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(roadmapDrive.project ?? "") || !/^[a-f0-9]{16,64}$/.test(roadmapDrive.roadmap ?? "") || (replicas !== undefined && replicas !== 1) || replica !== undefined)) throw new TypeError("roadmap-drive-invalid");
	// Issue #1268: a start a learning automation asked for and a person let it make, in its closed shape: on an issue, in an automation's
	// own flow, one run. Never a fan-out, a command, a fork or a job that goes on from another.
	const learned = dispatcherStart === undefined ? null : dispatcherStartOf(dispatcherStart);
	if ((startedBy === DISPATCHER_STARTED_BY) !== (dispatcherStart !== undefined)) throw new TypeError("dispatcher-start-invalid");
	if (dispatcherStart !== undefined && (learned === null || target?.type !== "issue" || command !== undefined || fork !== undefined || replica !== undefined || (replicas !== undefined && replicas !== 1))) throw new TypeError("dispatcher-start-invalid");
	// Issue #1358: a task a person made in the console, marked as theirs (`newTaskOfJob`): who confirmed it and for which project.
	// On an issue and in an automation's flow, one run: never a fan-out, a command or a fork.
	const tasked = newTask === undefined ? null : newTaskOfJob(newTask);
	if ((startedBy === NEW_TASK_STARTED_BY) !== (newTask !== undefined) || (startedBy !== undefined && startedBy !== DRIVE_STARTED_BY && startedBy !== NEW_TASK_STARTED_BY && startedBy !== DISPATCHER_STARTED_BY)) throw new TypeError("new-task-invalid");
	if (newTask !== undefined && (tasked === null || target?.type !== "issue" || command !== undefined || fork !== undefined || replica !== undefined || (replicas !== undefined && replicas !== 1))) throw new TypeError("new-task-invalid");
	// Issue #1309 part 3: a follow-up, rebuilt from its closed fields (`followUpOfJob`), so nothing else rides into durable job
	// data: on an issue alone, continuing its session or marked as starting without it (issue #1569), one of the two and never both,
	// and never a fan-out, a fork, or a job that may land its own change.
	const followed = followUp === undefined ? null : followUpOfJob(followUp);
	if (followUp !== undefined && (followed === null || target?.type !== "issue" || (resume === true) === (followed.fresh === true) || command !== undefined || mayMerge !== undefined || fork !== undefined || replica !== undefined || (replicas !== undefined && replicas !== 1))) throw new TypeError("follow-up-invalid");
	if (mayMerge !== undefined && typeof mayMerge !== "boolean") throw new TypeError("merge-policy-invalid");
	if (mayMerge === true && (command !== undefined || typeof mayMergePolicy !== "string" || !/^[a-f0-9]{64}$/.test(mayMergePolicy))) throw new TypeError("merge-policy-invalid");
	if (mayMerge !== true && mayMergePolicy !== undefined) throw new TypeError("merge-policy-invalid");
	if (approvalRequestId !== undefined && (typeof approvalRequestId !== "string" || !/^[A-Za-z0-9._:-]{1,200}$/.test(approvalRequestId))) throw new TypeError("approval-request-invalid");
	// Issue #917: a question's answer (the console's) and its continuation each name a record and its generation, nothing
	// else; rebuilt from the two fields so no other key rides into durable job data, and refused when either is malformed.
	// Issue #1542: the entry that queued it, rebuilt from its closed fields (`queuedByField`), by the same rule.
	const by = queuedBy === undefined ? null : queuedByField(queuedBy);
	if (queuedBy !== undefined && by === null) throw new TypeError("queued-by-invalid");
	const questionRef = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && /^[a-f0-9]{64}$/.test(value.id ?? "") && Number.isSafeInteger(value.generation) && value.generation > 0;
	if (questionAnswer !== undefined && !questionRef(questionAnswer)) throw new TypeError("question-answer-invalid");
	if (questionContinuation !== undefined && !questionRef(questionContinuation)) throw new TypeError("question-continuation-invalid");
	// Issue #1470: what a person reported of a To do, rebuilt within its bounds, and only beside the answer it belongs to.
	const reported = todoReport === undefined ? null : normalizeTodoReport(todoReport);
	if (todoReport !== undefined && (reported === null || questionAnswer === undefined)) throw new TypeError("todo-report-invalid");
	if (byCouncil !== undefined && (byCouncil !== true || questionContinuation === undefined)) throw new TypeError("by-council-invalid");
	if (replyReceivedAt !== undefined && (!Number.isSafeInteger(replyReceivedAt) || replyReceivedAt < 0 || resume !== true || typeof trigger?.comment?.body !== "string")) throw new TypeError("reply-receipt-invalid");
	if (commentAt !== undefined && (!Number.isSafeInteger(commentAt) || commentAt < 0)) throw new TypeError("comment-time-invalid");
	// Issue #642: an answer typed into the operator console carries WHO typed it, `{ by: <token name> }`, and nothing
	// else. Rebuilt from the one field rather than copied, `parkedReply`'s rule for durable job data, and refused when the
	// name is not a console token's: the worker prints it on the forge in the answer's trail comment, so a name outside
	// that charset (an `@`, markdown, a control byte) must never reach a queue.
	const consoleBy = consoleMeta === undefined ? null : consoleAnswerBy(consoleMeta);
	const consoleDraft = consoleDraftOf(consoleMeta);
	if (consoleDraft?.invalid) throw new TypeError("invalid answer draft provenance");
	const consoleQuestion = consoleQuestionOf(consoleMeta);
	if (consoleQuestion?.invalid) throw new TypeError("console-question-invalid");
	// Issue #1736: whom an agent's session answered for. Printed on the forge as `by` is, and held to the same rule.
	const consoleFor = consoleForOf(consoleMeta);
	if (consoleFor?.invalid) throw new TypeError("console-for-invalid");
	if (consoleMeta !== undefined && consoleBy === null) throw new TypeError("enqueueForgeJob: console.by must be a console token name ([a-z0-9][a-z0-9._-]{0,31})");
	// `packages` (whether to load the operator-staged pi packages) and `image` (which container image to run)
	// come off the MATCHED trigger (INT-TRIGGERS-FILE-CONTRACT / REQ-GLOBAL-PI-OVERLAY) and land on `data`
	// only when the filter resolved one, exactly like chainDepth/parentJobId above, so an unflagged trigger's
	// job data is byte-identical. Both sit at JOB level, never inside `trigger` -- that object is descriptive
	// and is copied verbatim into /job/event.json, where an execution knob has no business.
	const data = stampJobData(withModelSelectionGeneration({
		kind,
		repo,
		...(projectId !== undefined && { projectId }),
		// Azure's org/project/repository triple, alongside the human-readable `repo` -- the same split gitlab
		// makes with `projectId`, and for the same reason: every Azure API path takes ids and names this label
		// cannot be reassembled into without guessing.
		...(azure !== undefined && { azure }),
		target,
		flow,
		// The registered pi command this trigger dispatches instead of a flow (issue #189). Conditional
		// like `packages`/`image` below, so an unflagged trigger's job data is byte-identical -- and at
		// JOB level, never inside `trigger`, for their reason too: an execution knob is not a fact about
		// the delivery, and `trigger` is copied verbatim into /job/event.json.
		...(command !== undefined && { command }),
		trigger,
		...(by !== null && { queuedBy: by }),
		provider,
		model,
		maxTurns,
		// Issue #502: the allowed-model list, conditional like `packages` below so an unflagged trigger's job data is
		// byte-identical, and at JOB level, never inside `trigger` (copied verbatim into /job/event.json).
		...(models !== undefined && { models }),
		...(fallbackModels !== undefined && { fallbackModels }),
		...(modelSelection !== undefined && { modelSelection }),
		...(auxiliaryModels !== undefined && { auxiliaryModels }),
		...(packages !== undefined && { packages }),
		...(image !== undefined && { image }),
		// #227. WHERE this job's container is built. Conditional like `image`, so a trigger that named no
		// venue produces byte-identical job data -- and at JOB level, never inside `trigger`, for the reason
		// `image` and `skillsDir` are: `trigger` is copied VERBATIM into `/job/event.json`, so a key added
		// there becomes agent-visible input, and where the box was built is the worker's business rather
		// than the agent's.
		...(backend !== undefined && { backend }),
		// #291. WHAT the session's agent may not do. Conditional like `backend`, and at JOB level for the
		// same reason: `trigger` is copied verbatim into /job/event.json, and a permission boundary is the
		// worker's business, never agent-visible input to reason about.
		...(excludeTools !== undefined && { excludeTools }),
		// Issue #800. Each its own conditional, and at JOB level, excludeTools' two reasons: a dropped list runs the job with what the
		// file takes away, and what the session may not load is the worker's business, never agent-visible input.
		...(excludeExtensions !== undefined && { excludeExtensions }),
		...(excludeExtensionTools !== undefined && { excludeExtensionTools }),
		...(mcp !== undefined && { mcp }),
		// Issue #918: the private endpoints this job's trigger grants it, by id, at JOB level for excludeTools' reasons. A
		// grant, so the worker checks the live trigger again before each attempt and grants only what it still names.
		...(privateEndpoints !== undefined && { privateEndpoints }),
		// Issue #1394: the named locks the trigger names, at JOB level for the same reasons. The worker takes the union of
		// this list and the one its own live triggers file names for the job's trigger, so a host whose file differs holds
		// the lock all the same; it asks for version 19, so an older worker defers the job rather than run it unlocked.
		...(locks !== undefined && { locks }),
		// #501. The trigger's per-job dollar cap, as written. Conditional like `excludeTools`, at JOB level for its
		// reason, and a narrowing like it: the worker runs the job under the smaller of this and the deployment cap.
		...(maxCostUsd !== undefined && { maxCostUsd }),
		// Issue #1008: the trigger's list-price allowance for subscription calls, as written, conditional like the cap. It
		// asks for version 12, so an older worker defers the job rather than run its subscription calls with no limit.
		...(maxSubscriptionUsd !== undefined && { maxSubscriptionUsd }),
		// Issue #888: the trigger's limits, conditional like the cap: a dropped ceiling is a longer run than the file allows.
		...(idleTimeoutMinutes !== undefined && { idleTimeoutMinutes }),
		...(stallTimeoutMinutes !== undefined && { stallTimeoutMinutes }),
		...(maxMinutes !== undefined && { maxMinutes }),
		// The host directory of operator-authored skills this trigger injects (REQ-PER-TRIGGER-SKILLS).
		// Conditional like `image`, so an unflagged job's data stays byte-identical, and at JOB level rather
		// than inside `trigger` because a worker-host path is an execution knob, not a fact about the
		// delivery -- and `trigger` is the object copied into /job/event.json.
		...(skillsDir !== undefined && { skillsDir }),
		// The operator's standing instruction for this trigger (REQ-PER-TRIGGER-INSTRUCTION). Conditional like
		// the rest, and at JOB level rather than inside `trigger`: it is operator config, not a fact about the
		// delivery, and `trigger` is what /job/event.json is built from.
		...(instructions !== undefined && { instructions }),
		...(mayMerge === true && { mayMerge: true, mayMergePolicy }),
		...(resume !== undefined && { resume }),
		// REQ-AWAIT-INPUT (issue #625): only when armed, so an unflagged job's data is byte-identical, and at JOB level
		// for resume's reason: `trigger` is copied verbatim into /job/event.json.
		...(awaitInput === true && { awaitInput: true }),
		// Issue #917: a console answer to a fresh-mode question, and the continuation an answer started. NAMED here, never
		// collected (this builder keeps only what it lists, and a field left out would run the answer as a request, or the
		// continuation without its answer); each asks for version 15, so an older worker defers it. At JOB level: `trigger`
		// is copied verbatim into /job/event.json, and which record a job answers is the worker's business.
		...(questionAnswer !== undefined && { questionAnswer: { id: questionAnswer.id, generation: questionAnswer.generation } }),
		...(questionContinuation !== undefined && { questionContinuation: { id: questionContinuation.id, generation: questionContinuation.generation } }),
		// Issue #1470: a To do's report, at JOB level and NAMED here. The worker hands it to pi with the record's own words and
		// never quotes it on the item, so it asks for version 26: an older worker would post it as the answer's words.
		...(reported !== null && { todoReport: reported }),
		...(byCouncil === true && { byCouncil: true }),
		...(gates !== undefined && { gates }),
		...(approvalRequestId !== undefined && { approvalRequestId }),
		...(gateTimeout !== undefined && { gateTimeout }),
		...(gateBudgetRaiseUsd !== undefined && { gateBudgetRaiseUsd }),
		// Issue #644: the report_progress tool, and the forge status comment. Only when armed, awaitInput's rule and
		// for its reasons (byte-identical unflagged data; job level, never inside `trigger`).
		...(progress === true && { progress: true }),
		// Issue #1328: the view_propose tool, on the same terms.
		...(proposeViews === true && { proposeViews: true }),
		...(statusComment === true && { statusComment: true }),
		// Issue #645: durable runs. Only when armed, the same rule and reasons; never part of an id either, since whether a
		// lost run continues from its checkpoint says nothing about which delivery this is.
		...(recover === true && { recover: true }),
		// Issue #646: steering a running job. Only when armed, the same rule and reasons; never part of an id, since whether
		// a run accepts messages says nothing about which delivery started it.
		...(steer === true && { steer: true }),
		// A phrase-free reply to a parked issue (issue #625), gated by the worker on the key's `parked` mark. Never part
		// of an id: it says how the delivery was routed, not what it is.
		...(parkedReply === true && { parkedReply: true }),
		// The held-reply settle supplies the receiver's original clock, not a timestamp from comment text.
		// It is private accounting metadata, so /job/event.json's trigger remains byte-identical.
		...(replyReceivedAt !== undefined && { replyReceivedAt }),
		// Issue #1359: when the receiver took in a comment a steered run ended without reading, which its settle queues as a job. A
		// field of its own, since `replyReceivedAt` says the comment answers the run that was parking, and this one need not.
		// It asks for no version: a worker that passes over it judges by the queue's time, as before.
		...(commentAt !== undefined && { commentAt }),
		// Issue #642: the console answer's provenance, at JOB level and never inside `trigger` (copied verbatim into
		// /job/event.json): it is for the worker's trail comment, not for the agent. Never part of an id.
		...(consoleBy !== null && { console: { by: consoleBy, ...(consoleFor ?? {}), ...(consoleDraft ?? {}), ...(consoleQuestion === null ? {} : { question: consoleQuestion }) } }),
		// REQ-TRIGGER-SECRETS. The env variables this trigger binds and the profile whose resolver reads
		// them. REFERENCES only: no value is ever enqueued, because a queued job is durable and a resolved
		// credential in Redis would outlive the container it was scoped to. The worker resolves them at job
		// start, pre-spend. At JOB level rather than inside `trigger` for image/skillsDir's reason: `trigger`
		// is copied verbatim into /job/event.json, which an agent reads.
		...(secrets !== undefined && { secrets }),
		...(secretFiles !== undefined && { secretFiles }),
		...(secretsProfile !== undefined && { secretsProfile }),
		// Issue #230. The conditions the worker holds this job on, carried so the PICKUP gate can read them:
		// that gate runs above the per-job settings read and never re-parses the triggers file for its terms.
		// At JOB level, and here that placement is a correctness requirement rather than a convention --
		// `trigger` is copied VERBATIM into /job/event.json (prepare-local.mjs), so a `trigger.waitFor` would
		// hand the agent the operator's own gate. Conditional like every field above, so an unflagged job's
		// data keeps exactly the keys it has today. The dedup options below are deliberately NOT widened for
		// a waiting job: that key carries no trigger identity and outlives the job it was set for, so a
		// longer window would suppress an unflagged sibling's deliveries and go on suppressing them after
		// this job finished. Coalescing a held target is the worker's `wait:` keyspace's job instead.
		...(waitFor !== undefined && { waitFor }),
		// Issue #1126: the requester's own date (a `pi:after:` label, a dated comment, the console's "Run after"), at JOB
		// level for `waitFor`'s reason: `trigger` is copied verbatim into /job/event.json, and when a job may start is the
		// worker's business. NAMED here, never collected: this builder keeps only the fields it lists, so a field left out
		// would be dropped silently and the job would run now. It asks for version 14, so an older worker defers it.
		...(deferredStart !== undefined && { deferredStart }),
		...(roadmapDrive !== undefined && { startedBy, roadmapDrive: { project: roadmapDrive.project, roadmap: roadmapDrive.roadmap } }),
		// Issue #1268: which learning automation started it, at JOB level for `console`'s reason. It asks for version 29: an older worker
		// would run it without asking whether it may still start.
		...(learned !== null && { startedBy, dispatcherStart: learned }),
		// Issue #1358: that a person's confirm in the console started it, at JOB level for `console`'s reason: a forge payload can
		// never say it. Each asks for version 23, so an older worker defers it.
		...(tasked !== null && { startedBy, newTask: tasked }),
		// Issue #1309 part 3: what the follow-up is for, at JOB level and NAMED here; the preparer writes it to event.json and
		// the prompt itself. It asks for version 21, so an older worker defers it.
		...(followed !== null && { followUp: followed }),
		// Conditional for the same reason packages/image/resume are: an unflagged job's data must keep
		// exactly the keys it has today. `replica` is this job's 1-based index and `replicas` the set size;
		// both are integers, so the run record they land in stays PII-free by construction.
		...(fork !== undefined && { fork: validateFork(fork), forkPolicy, forkReserveMicros }),
		// A managed fork's chosen level (issue #648), or since issue #1409 the trigger's `run.thinkingLevel`, which every
		// producer carries by the run key's own name. Which it is, is the fork's presence: a fork's is checked strictly
		// against its one model, a trigger's is clamped per model. It asks for version 20, so an older worker defers it.
		...(thinkingLevel !== undefined && { thinkingLevel }),
		// Issue #1778: the agent its automation is held to, for a review and a chained child, which have no entry of their own to read it from.
		...(agent !== undefined && { agent }),
		// Issue #1321: the labels a machine must hold to run it (`run.requires`). It asks for version 28, so an older worker
		// defers the job rather than run it on a machine without them.
		...(requires !== undefined && { requires }),
		// Issue #1605: the logins its automation named (login-choice.mjs `LOGINS_ASKED`), which place it and never choose. Version 28 too.
		...(loginsAsked !== undefined && { loginsAsked }),
		...(onlyLoginsAsked !== undefined && { onlyLoginsAsked }),
		// Which row queued it (`loginsRowDigest`). No version: an older worker that ignores it runs the job as it always did.
		...(loginsRow !== undefined && { loginsRow }),
		...(replica !== undefined && { replica }),
		...(replicas !== undefined && { replicas }),
	}), dataVersion, dataVersions);
	const dedupId = semanticWindowIdOf(kind, { repo, target, flow, command, trigger, startedBy, newTask: tasked, fork, provider, model, thinkingLevel, deferredStart, replica });
	return { jobId, data, dedupId };
}

/**
 * The id of the 10-minute window a forge job holds (`SEMANTIC_WINDOW_MS`): the same item and the same skill asked again
 * inside it joins the job that holds it. Pure, and the one spelling: `enqueueForgeJob` adds under it, and the console reads
 * whether it is held when a person asks what an event would meet (issue #1325). `newTask` is the validated form
 * (`newTaskOfJob`), or null.
 */
export function semanticWindowIdOf(kind, { repo, target, flow, command, trigger, startedBy, newTask = null, fork, provider, model, thinkingLevel, deferredStart, replica }) {
	// A close-triggered job (issue #231) leads the semantic key's flow slot with `closed:`. Without it,
	// a label/comment/PR job on the same target and flow inside the 10-minute window silently swallows
	// the close job -- and because a swallowed close job writes no run record, the once trigger it was
	// meant to spend never disarms: a permanently dead one-shot with nothing in the panel to say why.
	// The discriminant is DERIVED from the matched rule (`issue` type, or a PR close action word) rather
	// than carried as a job field: an execution detail of dedup is not a fact about the delivery, and
	// `data`/`event.json` stay byte-identical. `:` is outside the skill-name charset -- enforced at load
	// since #231 -- so no real flow can spell either prefixed form, and `closed:cmd:<name>` composes for
	// close-dispatched commands (outermost discriminant first, then the entry-point prefix).
	const matched = trigger?.matched;
	// `type === "issue"` reads as "close" only while the issue vocabulary is close-only (it is; the
	// tables say "one word each so far"). If that type ever grows a non-close action, this test must
	// narrow to the matched action word, like the PR half already does.
	const isCloseJob = matched?.type === "issue" || (matched?.type === "pull_request" && PR_CLOSE_WORDS.has(matched?.action));
	// A task run with another skill than its automation's (issue #1358) keeps the automation's own window: the window is the
	// label's, and the label's own event, were it to start a job, would name the automation's flow.
	const flowSlot = `${isCloseJob ? "closed:" : ""}${command !== undefined ? `cmd:${command}` : laneFlowOf({ startedBy, newTask, flow })}`;
	// A command job (issue #189) fills the semantic key's flow slot with `cmd:<command>`: a command
	// trigger carries no flow, so the slot would otherwise read `undefined` for every command and one
	// command's 10-minute window would swallow a different command's delivery on the same target. The
	// `cmd:` prefix keeps a command named X from coalescing against a flow named X -- `:` is outside
	// the skill-name charset, so no real flow can spell the prefixed form -- and a flow job's key
	// stays byte-identical to before the feature.
	// A dated request (issue #1126) adds `:after:<ms>` (or `:after:x`) before the replica part, so it never joins an
	// undated job, a changed date passes the window under a new key, and two deliveries of one date still join. Nothing
	// for an undated request, whose id stays the string it has always been; `semanticItemOfId` reads the item either way.
	// Issue #1360: a fork's part is what it asks for and never its own random id, so the same fork confirmed twice joins the first.
	return `${semanticItemOf(kind, repo, target)}:${flowSlot}${fork !== undefined ? `:fork:${forkAskOf({ fork, provider, model, thinkingLevel })}` : ""}${deferredStartKeyPart(deferredStart)}${replica !== undefined ? `:r${replica}` : ""}`;
}

/**
 * Every host queue that EXISTS, read from BullMQ's own keyspace rather than from the host registry.
 *
 * The registry answers "who is alive", and for a kill switch that is the wrong question. A host whose
 * registry writes fail for ninety seconds loses its row while its BullMQ worker -- a separate connection,
 * built with `maxRetriesPerRequest: null` precisely to ride out blips -- keeps draining. Pausing "the
 * fleet" would then miss it and report success. The same gap opens for the ~15s before a booting worker's
 * first beat lands, and on every `service restart`, since a clean shutdown DELs the row.
 *
 * Worse is the direction with no recovery path: pause while a host is live durably pauses its queue, and a
 * later resume while that host is DOWN enumerates nothing for it. The queue stays paused permanently, and
 * no surface can see it, because every surface was reading the registry too.
 *
 * A queue's meta key is durable and outlives its worker, so this asks the only authority that cannot go
 * stale: the queues themselves. It also restores what `host-registry.mjs` claims about itself -- delete the
 * whole `host:*` keyspace and nothing decides differently -- which the registry-derived kill switch had
 * quietly made false.
 *
 * SCAN, not KEYS, and it is why this is NOT on the panel's per-tick path: it is for the rare command where
 * being wrong costs money, not for a reader that runs every second. Fails open to `[]`, so an unreadable
 * keyspace degrades to the registry's answer rather than refusing.
 */
export async function discoverHostQueues(redis, opts = {}) {
	return (await discoverHostQueuesReporting(redis, opts)).names;
}

/**
 * `discoverHostQueues`, and whether its answer is the whole keyspace (issue #710, review round 1): `{ names, incomplete }`,
 * `incomplete` null for a scan that reached its end, else why it did not (the scan threw, or ran out of time with
 * `names` the part it read). For a reader for which a queue it did not ask is not an answer: the console's run page
 * asks whether a job's data is still held, and "no queue holds it" off a scan that never finished is a false refusal.
 * The CLI also reads this result so status can name an incomplete scan; pause/resume still act on the names it read.
 *
 * A scan Valkey answered with an error carries the reply's code beside the words, `{ names: [], incomplete, error }`
 * (issue #1036; `replyErrorCode`: an ACL user without SCAN is `NOPERM`), so a caller can tell a scan that waiting will
 * not finish from one that ran out of time or lost its connection, which have no `error`.
 */
export async function discoverHostQueuesReporting(redis, { timeoutMs = 2_000, count = 500 } = {}) {
	const prefix = `${QUEUE}@`;
	const names = new Set();
	let cursor = "0";
	try {
		const deadline = Date.now() + timeoutMs;
		do {
			// BOUNDED, because BullMQ's connections carry `maxRetriesPerRequest: null` and a command against
			// an unreachable server therefore QUEUES FOREVER rather than rejecting -- so an unguarded await
			// here would hang the kill switch instead of failing it open. The same trap the registry's
			// `bounded` exists for.
			//
			// CLEARED on the way out, and NOT `unref`'d. Leaving it pending held the event loop open for the
			// rest of the budget after the work was done, so `pi-dispatch pause` sat for two seconds having
			// already paused everything; unref'ing instead would stop it firing when the hang is the last
			// thing on the loop, which is the one case it exists for.
			let timer;
			const [next, keys] = await Promise.race([
				redis.scan(cursor, "MATCH", metaKeyPattern(prefix), "COUNT", count),
				new Promise((_, reject) => {
					timer = setTimeout(() => reject(new Error("scan timed out")), Math.max(1, deadline - Date.now()));
				}),
			]).finally(() => clearTimeout(timer));
			cursor = next;
			for (const key of keys ?? []) {
				const queueName = queueNameOfMetaKey(String(key));
				if (queueName === null || !queueName.startsWith(prefix)) continue;
				const name = queueName.slice(prefix.length);
				// Validated like every other peer-derived name: a key an operator hand-created could hold
				// anything, and `new Queue` throws on a `:`, which would take the kill switch out entirely.
				if (WORKER_NAME_RE.test(name)) names.add(name);
			}
		} while (cursor !== "0" && Date.now() < deadline);
	} catch (err) {
		// Fail open: the registry's answer alone is still better than refusing to pause. Nothing read is kept, as before.
		const error = replyErrorCode(err);
		return { names: [], incomplete: err?.message ?? String(err), ...(error !== null ? { error } : {}) };
	}
	return { names: [...names].sort().map(hostQueueName), incomplete: String(cursor) === "0" ? null : "the queue scan ran out of time" };
}

/** The most host queues one read of every queue takes. */
export const EVERY_QUEUE_HOSTS_MAX = 64;

/**
 * `makeEveryJobQueue({ redis, queueOf })` -> `async () => [Queue]`: the shared queue and every host's own, for a read that must see
 * every job of an item wherever it waits or runs. From the keyspace and not the registry: a job on the queue of a host that
 * stopped still waits there. It throws (`queues-unread`) where the queues could not be listed whole or are more than the bound,
 * so no caller takes a short list for "no job". `queueOf(name)` opens a queue, or hands back the one already open.
 */
export function makeEveryJobQueue({ redis, queueOf, discover = discoverHostQueuesReporting }) {
	return async () => {
		const found = await discover(redis);
		if (found.incomplete || found.names.length > EVERY_QUEUE_HOSTS_MAX) throw Object.assign(new Error("the host queues could not be listed"), { code: "queues-unread" });
		return [QUEUE, ...found.names].map(queueOf);
	};
}

/**
 * The union of what is LIVE (the registry) and what EXISTS (the keyspace), which is the set a kill switch
 * must act on: a live host with no queue yet has nothing to pause, and a dead host's queue still holds
 * jobs and still has a paused flag somebody has to be able to clear.
 */
export function unionQueueNames(fromRegistry, fromKeyspace) {
	const seen = new Set([...(fromRegistry ?? []), ...(fromKeyspace ?? [])]);
	seen.delete(QUEUE);
	return [QUEUE, ...[...seen].sort()];
}
