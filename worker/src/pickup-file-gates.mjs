/**
 * The pickup checks that read the triggers file, in the worker's order, as one list (issues #1140 and #1141): what the
 * trigger edit preview asks of each queued job, so it names the refusal the worker records at pickup under a proposed
 * file, and no other. Each gate is the worker's own piece, never a copy: the pool check (`makeCheckModelSelectionPolicy`,
 * which the model selection in index.mjs asks before `runJob`), then, inside `runJob` (worker/src/processor.mjs), the
 * question decision (`decideQuestionPickup`, the reads of the question runtime's `before`), the approval decision
 * (`decideApprovalPickup`, the reads of the approval runtime's `before`), the one-shot check (`makeCheckOnceSpent`), the
 * merge permission (`makeCheckMergePolicy`), the private endpoints' grant (`makeCheckPrivateEndpoints`) and the skew check
 * (`makeCheckWaitSkew`).
 *
 * READ ONLY: each store is handed on with its reads alone, so a write is a TypeError, answered as unknown.
 */
import * as nodeFs from "node:fs";
import { approvalPolicyOf, decideApprovalPickup } from "./approval-runtime.mjs";
import { makeCheckApprovalPolicy } from "./approval-policy.mjs";
import { MERGE_POLICY_COMMENTS } from "./comment-tables.mjs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { makeCheckMergePolicy, mergePolicyJobProblem } from "./merge-policy.mjs";
import { makeCheckModelSelectionPolicy } from "./model-selection-policy.mjs";
import { decideQuestionPickup, isAnswerCandidate, makeCheckQuestionPolicy, savedAnswerQuestion } from "./question-runtime.mjs";
import { makeCheckAutomationGone, makeCheckOnceSpent, makeCheckPrivateEndpoints, makeCheckWaitSkew } from "./triggers-file.mjs";
import { parseTriggers as loaderParseTriggers } from "./triggers.mjs";
import { cronJobId } from "./trigger-identity.mjs";

// The digests a parked record is held to (a question's `configDigest`, an approval request's), for the preview's counts
// of the open questions an edit withdraws and the parked approvals it cancels: the checks' own functions, never copies.
export { askerEntryOf, askerRunDigest, entryQuestionDigest, makeCheckQuestionPolicy, withTriggerNow } from "./question-runtime.mjs";
export { approvalConfigDigest } from "./approval-policy.mjs";

/** The gates, in the order the worker asks them at pickup. A job two gates refuse is recorded as the earlier one's. */
export const PICKUP_FILE_GATES = Object.freeze(["pool", "question", "approval", "once-spent", "gone", "merge", "private-endpoints", "skew"]);

/**
 * The refusals each gate can owe to the triggers file, by gate. Any other answer of a gate that ends the job (a question
 * answered or superseded, an approval pending or already declined by its deadline, a malformed merge half) ends it there,
 * so the job is settled: not refused by the file, and never judged by a later gate.
 */
export const PICKUP_FILE_REFUSALS = Object.freeze({
	pool: Object.freeze(["model-selection-policy-changed", "automation-gone"]),
	question: Object.freeze(["question-policy-changed"]),
	approval: Object.freeze(["approval-policy-changed"]),
	"once-spent": Object.freeze(["once-already-spent"]),
	gone: Object.freeze(["automation-gone"]),
	merge: Object.freeze(["merge-policy-changed"]),
	"private-endpoints": Object.freeze(["private-endpoint-withdrawn"]),
	skew: Object.freeze(["trigger-skew", "wait-skew"]),
});

/**
 * `judge(jobData, { queueJobId, queuedAt })` over the file at `triggersPath` read through `fs` (a preview's dry run), one
 * of:
 *
 *   - `{ pass: true }`: no gate here stops the job;
 *   - `{ refused, gate }`: the file makes the worker refuse it, by that gate's reason (`field` or `conditions` beside a
 *     skew refusal, as the skew check says them);
 *   - `{ settled: true, gate }`: the worker ends the job at that gate for a reason the file does not cause;
 *   - `{ newer: true }`: a file or a record a newer release wrote, which the worker holds the job for;
 *   - `{ unknown: true }`: a read that failed, or an answer that hangs on something unread.
 *
 * `allowedModels` is the deployment's list as the worker's pickup reads it (`config.allowedModels`: the list, or null
 * where PI_ALLOWED_MODELS is unset), undefined where it could not be read. `queueJobId` is the queue job's id and
 * `queuedAt` its queue timestamp, as the worker passes them. Only what reads the file is asked: a host's own state
 * between the gates (its secret file placement, its declared private endpoints and their slots, an approval's session on
 * its disk) is not this list's, so a job that passes here may still end there on the host that takes it.
 */
export function makePickupFileGates({ triggersPath, fs = nodeFs, allowedModels, parseTriggers = loaderParseTriggers, questionStore = null, approvalStore = null, now = () => Date.now() } = {}) {
	const checkPool = allowedModels === undefined ? null : makeCheckModelSelectionPolicy({ triggersPath, allowedModels, fs });
	const checkPolicy = makeCheckQuestionPolicy({ triggersPath, parseTriggers, fs });
	const approvalPolicy = approvalPolicyOf(makeCheckApprovalPolicy({ triggersPath, parseTriggers, fs }));
	const checkOnceSpent = makeCheckOnceSpent({ triggersPath, fs });
	const checkGone = makeCheckAutomationGone({ triggersPath, fs, parseTriggers });
	const checkMerge = makeCheckMergePolicy({ triggersPath, fs });
	const checkPrivate = makeCheckPrivateEndpoints({ triggersPath, fs });
	const checkSkew = makeCheckWaitSkew({ triggersPath, fs });
	const store = questionStore ? { read: questionStore.read, answeredBy: questionStore.answeredBy, openOnItem: questionStore.openOnItem } : null;
	const approvals = approvalStore ? { find: approvalStore.find, read: approvalStore.read } : null;
	const jobIdOf = (job, queueJobId) => queueJobId ?? forgeDeliveryJobId(job.kind, job.trigger?.deliveryId, job.replica);

	const gates = {
		// The model selection's (worker/src/index.mjs, its `checkModelSelectionPolicy` call): only a job that carries a pool,
		// on the queued data. Without the deployment's list a pooled job cannot be judged either way.
		async pool(job, { queueJobId, queuedAt }) {
			if (job.modelSelection === undefined) return null;
			if (checkPool === null) return { unknown: true };
			const pool = await checkPool(job, { queueJobId });
			if (pool?.newer === true) return { newer: true };
			if (typeof pool?.refused !== "string") return null;
			// A pool whose automation was deleted is refused for that, here as at the pickup (index.mjs).
			return (await checkGone(job, { queuedAt }))?.gone === true ? { refused: "automation-gone" } : { refused: pool.refused };
		},
		// `runJob`'s first check (worker/src/processor.mjs): a console answer, a continuation, or a forge comment that may
		// answer, by the processor's own test, with the job's id as the processor gives it.
		async question(job, { queueJobId, queuedAt }) {
			if (job.questionAnswer === undefined && job.questionContinuation === undefined && !isAnswerCandidate(job) && savedAnswerQuestion(job) === null) return null;
			if (store === null) return { unknown: true };
			const decided = await decideQuestionPickup({ ...job, id: jobIdOf(job, queueJobId) }, { queuedAt: Number.isSafeInteger(queuedAt) ? queuedAt : null, store, checkPolicy, now });
			if (decided.error) return { unknown: true };
			if (decided.newer === true) return { newer: true };
			if (typeof decided.refused === "string") return { refused: decided.refused };
			if (decided.bind || decided.rebind) return { settled: true };
			return null;
		},
		// `runJob`'s approval check: a gated job, a reply to a parked request, or a resumed job, by the processor's own test.
		// As the request's own host, which the queue routes a reply to (`enqueueForgeJob`), with the session digest the worker
		// requires. A reply that decides or the request's expiry job goes on with the parked job's flow, as the processor
		// sets it, and meets every later gate.
		async approval(job, { queueJobId }) {
			if (job.gates === undefined && job.approvalRequestId === undefined && job.resume !== true) return null;
			if (approvals === null) return { unknown: true };
			const decided = await decideApprovalPickup({ ...job, id: jobIdOf(job, queueJobId) }, { store: approvals, policy: approvalPolicy, host: null, requireSessionDigest: true });
			if (decided.error) return { unknown: true };
			if (decided.newer === true) return { newer: true };
			if (typeof decided.refused === "string") return { refused: decided.refused };
			if (decided.expired) return { settled: true };
			const request = decided.decide ?? decided.expiry ?? decided.council;
			// What the store's compare-and-set will answer a decision, read off the request the decision read: another
			// reply decided it first, or a finished request is no longer its item's (the worker records
			// `approval-state-conflict`), or its deadline passed before the sweep declined it (the store writes the deadline's
			// decline, `approval-expired`). Either ends the job here, after the policy check, as in the worker.
			if (decided.decide) {
				if (request.state === "finished" || (request.state !== "pending" && request.decision?.decisionId !== jobIdOf(job, queueJobId))) return { settled: true };
				if (request.state === "pending" && Number.isSafeInteger(request.expiresAt) && request.expiresAt <= now()) return { settled: true };
			}
			return typeof request?.resumeJob?.flow === "string" ? { job: { ...job, flow: request.resumeJob.flow } } : null;
		},
		// A one-shot's (issue #231), only for a job its matched rule fired as one; the queue job's id excuses its own retry.
		async "once-spent"(job, { queueJobId }) {
			if (job.trigger?.matched?.once !== true) return null;
			const spent = await checkOnceSpent(job, { queueJobId });
			if (spent?.newer === true) return { newer: true };
			return spent?.refused ? { refused: "once-already-spent" } : null;
		},
		// The automation itself (issue #1542): deleted, by what the job says queued it, or by a schedule's id.
		async gone(job, { queuedAt }) {
			const gone = await checkGone(job, { queuedAt });
			if (gone?.newer === true) return { newer: true };
			return gone?.gone === true ? { refused: "automation-gone" } : null;
		},
		// The merge permission, the processor's own branch: a malformed job half refuses before the file is read.
		async merge(job, { queueJobId }) {
			if (job.mayMerge === undefined && job.mayMergePolicy === undefined) return null;
			const invalid = mergePolicyJobProblem(job);
			const permission = invalid ? { refused: invalid } : job.mayMerge === true ? await checkMerge(job, { queueJobId }) : { ok: true };
			if (permission?.newer === true) return { newer: true };
			if (permission?.unreadable === true) return { unknown: true };
			if (permission?.ok === true) return null;
			return { refused: Object.hasOwn(MERGE_POLICY_COMMENTS, permission?.refused) ? permission.refused : "merge-policy-unavailable" };
		},
		// The private endpoints' grant against the live file (issue #918). What this host declares is the host's, not the file's.
		async "private-endpoints"(job, { queueJobId }) {
			if (job.privateEndpoints === undefined) return null;
			const live = await checkPrivate(job, { queueJobId });
			if (live?.newer === true) return { newer: true };
			if (live?.unreadable === true) return { unknown: true };
			return live?.ok === true ? null : { refused: "private-endpoint-withdrawn" };
		},
		// `runJob`'s skew check, on the job as it arrived: the pickup hands the check the queued `models`, cap and pool fields
		// (index.mjs, its `checkWaitSkew` wrapper), never the ones `effectiveJobOf` fills from the deployment.
		async skew(job) {
			const skew = await checkSkew(job);
			if (skew?.newer === true) return { newer: true };
			if (!skew?.skewed) return null;
			return typeof skew.field === "string" ? { refused: "trigger-skew", field: skew.field } : { refused: "wait-skew", conditions: skew.conditions };
		},
	};

	return async function judge(jobData, { queueJobId, queuedAt } = {}) {
		if (!jobData || typeof jobData !== "object") return { unknown: true };
		try {
			let job = jobData;
			for (const gate of PICKUP_FILE_GATES) {
				const said = await gates[gate](job, { queueJobId, queuedAt });
				if (said === null) continue;
				if (said.job) { job = said.job; continue; }
				if (said.unknown || said.newer) return said;
				if (said.settled) return { settled: true, gate };
				// A refusal the file does not cause ends the job at this gate all the same.
				return PICKUP_FILE_REFUSALS[gate].includes(said.refused) ? { ...said, gate } : { settled: true, gate };
			}
			return { pass: true };
		} catch {
			return { unknown: true };
		}
	};
}

/**
 * Whether a queued job is trigger `index`'s job in line, as the preview counts it (issues #1078 and #1141): the job it
 * queued (its matched index), a schedule's (its id `cronId`, on a local job), or a reply to an approval request that
 * trigger parked. A reply is queued by a comment rule, and the worker checks it against the trigger that parked the
 * request as well (the request's initiating job's matched index), so an edit of that trigger refuses it. `true`, `false`,
 * or `null` where the request could not be read. Reads only, through the approval store's `read`.
 */
export async function isTriggersJob(jobData, { index, cronId = null, approvalStore = null } = {}) {
	const matched = jobData?.trigger?.matched;
	const own = matched !== undefined ? matched?.index === index : cronId !== null && cronJobId(jobData) === cronId;
	if (own || typeof jobData?.approvalRequestId !== "string") return own;
	if (typeof approvalStore?.read !== "function") return null;
	const got = await approvalStore.read(jobData.approvalRequestId);
	if (got?.ok !== true) return null;
	return got.request?.resumeJob?.trigger?.matched?.index === index;
}

/**
 * Whether a proposed triggers file cancels a parked approval request (issue #1141), by the worker's own check of the
 * request's initiating job (`approvalPolicyOf`), which a reply to it and the sweep at its deadline both ask: `"cancels"`
 * where the file as it stands keeps the request and the proposed file would cancel it, `"keeps"` where the proposed file
 * keeps it or the file as it stands already cancels it (whatever the change says), `"unknown"` where either cannot say.
 */
export function makeParkedApprovalJudge({ triggersPath, liveFs = nodeFs, proposedFs, parseTriggers = loaderParseTriggers } = {}) {
	const live = approvalPolicyOf(makeCheckApprovalPolicy({ triggersPath, parseTriggers, fs: liveFs }));
	const next = approvalPolicyOf(makeCheckApprovalPolicy({ triggersPath, parseTriggers, fs: proposedFs }));
	return async function judgeParked(request) {
		const asItStands = await live(request?.resumeJob, request);
		if (asItStands.refused === "approval-policy-changed") return "keeps";
		if (asItStands.ok !== true) return "unknown";
		const after = await next(request.resumeJob, request);
		if (after.ok === true) return "keeps";
		return after.refused === "approval-policy-changed" ? "cancels" : "unknown";
	};
}
