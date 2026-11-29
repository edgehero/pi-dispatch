/**
 * The pickup checks that read the triggers file, in the worker's order, as one list (issue #1140): what the trigger edit
 * preview asks of each queued job, so it names the refusal the worker records at pickup under a proposed file, and no
 * other. Each gate is the worker's own piece, never a copy: the pool check (`makeCheckModelSelectionPolicy`, which the
 * model selection in index.mjs asks before `runJob`), the question decision (`decideQuestionPickup`, the reads of the
 * question runtime's `before`, which `runJob` asks first) and the skew check (`makeCheckWaitSkew`, inside `runJob`).
 *
 * READ ONLY: the question store is handed on with its three reads alone, so a write is a TypeError, answered as unknown.
 */
import * as nodeFs from "node:fs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { makeCheckModelSelectionPolicy } from "./model-selection-policy.mjs";
import { decideQuestionPickup, isAnswerCandidate, makeCheckQuestionPolicy } from "./question-runtime.mjs";
import { makeCheckWaitSkew } from "./triggers-file.mjs";
import { parseTriggers as loaderParseTriggers } from "./triggers.mjs";

// The digest a record's `configDigest` is held to by the question check, for the preview's count of the open questions an
// edit withdraws: the question check's own function, never a copy.
export { entryQuestionDigest } from "./question-runtime.mjs";

/** The gates, in the order the worker asks them at pickup. A job two gates refuse is recorded as the earlier one's. */
export const PICKUP_FILE_GATES = Object.freeze(["pool", "question", "skew"]);

/**
 * The refusals each gate can owe to the triggers file, by gate. Any other answer of a gate that ends the job (a question
 * answered, superseded or already answered) ends it there, so the job is settled: not refused by the file, and never
 * judged by a later gate.
 */
export const PICKUP_FILE_REFUSALS = Object.freeze({
	pool: Object.freeze(["model-selection-policy-changed"]),
	question: Object.freeze(["question-policy-changed"]),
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
 * `queuedAt` its queue timestamp, as the worker passes them.
 */
export function makePickupFileGates({ triggersPath, fs = nodeFs, allowedModels, parseTriggers = loaderParseTriggers, questionStore = null, now = () => Date.now() } = {}) {
	const checkPool = allowedModels === undefined ? null : makeCheckModelSelectionPolicy({ triggersPath, allowedModels, fs });
	const checkPolicy = makeCheckQuestionPolicy({ triggersPath, parseTriggers, fs });
	const checkSkew = makeCheckWaitSkew({ triggersPath, fs });
	const store = questionStore ? { read: questionStore.read, answeredBy: questionStore.answeredBy, openOnItem: questionStore.openOnItem } : null;

	const gates = {
		// The model selection's (worker/src/index.mjs, its `checkModelSelectionPolicy` call): only a job that carries a pool,
		// on the queued data. Without the deployment's list a pooled job cannot be judged either way.
		async pool(job, { queueJobId }) {
			if (job.modelSelection === undefined) return null;
			if (checkPool === null) return { unknown: true };
			const pool = await checkPool(job, { queueJobId });
			if (pool?.newer === true) return { newer: true };
			return typeof pool?.refused === "string" ? { refused: pool.refused } : null;
		},
		// `runJob`'s first check (worker/src/processor.mjs): a console answer, a continuation, or a forge comment that may
		// answer, by the processor's own test, with the job's id as the processor gives it.
		async question(job, { queueJobId, queuedAt }) {
			if (job.questionAnswer === undefined && job.questionContinuation === undefined && !isAnswerCandidate(job)) return null;
			if (store === null) return { unknown: true };
			const id = queueJobId ?? forgeDeliveryJobId(job.kind, job.trigger?.deliveryId, job.replica);
			const decided = await decideQuestionPickup({ ...job, id }, { queuedAt: Number.isSafeInteger(queuedAt) ? queuedAt : null, store, checkPolicy, now });
			if (decided.error) return { unknown: true };
			if (decided.newer === true) return { newer: true };
			if (typeof decided.refused === "string") return { refused: decided.refused };
			if (decided.bind || decided.rebind) return { settled: true };
			return null;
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
			for (const gate of PICKUP_FILE_GATES) {
				const said = await gates[gate](jobData, { queueJobId, queuedAt });
				if (said === null) continue;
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
