import { ENDED_AFTER_TOOLS, TERMINAL_RECEIPT_SENTENCE } from "./comment-tables.mjs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { textMayMatchPhrase } from "./artifacts-comment.mjs";
import { recordReasonOf } from "./record-reason.mjs";
import { REASONS } from "./reason-catalog.mjs";
import { SILENT_REFUSALS } from "./refusal-net.mjs";
import { ITEM_CLOSED_REASON } from "./item-closed.mjs";
import { OWN_LABEL_REASON, TASK_NOT_STARTED_REASON } from "./new-task-job.mjs";

/**
 * The binding both receipts share (`INT-FORGE-TERMINAL-RECEIPT`, `INT-FORGE-ENDED-RECEIPT`): an ORIGINAL GitHub polling
 * label delivery whose queue job is exactly the one that delivery made, after the queue's terminal transition. Returns
 * `{ phrase }` (the source trigger's phrase, for the collision guard) or null. Recoveries and replicas need a separate
 * whole-run proof and are deliberately excluded; answer drafts never post.
 */
function labelDelivery(job) {
	const data = job?.data;
	const trigger = data?.trigger;
	if (!Number.isSafeInteger(job?.finishedOn) || job.finishedOn <= 0) return null;
	if (data?.kind !== "github" || data.answerDraft || data.purpose === "answer-draft" || data.recoveryOf !== undefined || data.recovery !== undefined || data.replica !== undefined || data.replicas !== undefined) return null;
	if (trigger?.action !== "labeled") return null;
	const issue = trigger.event === "issues" && trigger.matched?.type === "label" && data.target?.type === "issue";
	const pr = trigger.event === "pull_request" && trigger.matched?.type === "pull_request" && trigger.matched.action === "labeled" && data.target?.type === "pull_request";
	if ((!issue && !pr) || !Number.isSafeInteger(data.target?.number) || data.target.number <= 0) return null;
	const match = typeof trigger.deliveryId === "string" && /^poll-e([1-9][0-9]{0,15})$/.exec(trigger.deliveryId);
	if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
	if (job.id !== forgeDeliveryJobId(data.kind, trigger.deliveryId)) return null;
	return { phrase: trigger.matched?.phrase };
}

/**
 * Scheduling evidence, never a judgment of the work. Call ONLY from BullMQ's completed event: writing a run record
 * precedes the queue transition, which can still fail. Failed jobs can be retried under the same id, so they cannot
 * carry this receipt. Recoveries and replicas need a separate whole-run proof and are deliberately excluded.
 */
export function terminalReceipt({ job, result }) {
	if (result?.outcome !== "completed" || result.exitCode !== 0 || result.reason != null || result.aborted === true || result.detached === true || result.lingering === true) return null;
	const bound = labelDelivery(job);
	if (bound === null) return null;
	const text = `<!-- pi-dispatch-terminal:v1 job=${job.id} -->\n${TERMINAL_RECEIPT_SENTENCE}`;
	return textMayMatchPhrase(bound.phrase, text) ? null : text;
}

/**
 * The dated request's ends that post no receipt (issue #1126): derived from the refusal net's silent list, so a silent
 * dated end added there is silent here too, never one list per place.
 */
export const SILENT_DATED_ENDS = new Set(Object.keys(SILENT_REFUSALS).filter((reason) => reason.startsWith("deferred-start-")));

/** The fixed sentence under an ended receipt's marker: how the job ended is the marker's, why is the comment before it. */
export const ENDED_RECEIPT_SENTENCE = "pi-dispatch ended this job without completing it. The label that started it stays on this item: to ask again, remove the label and add it again. This receipt records how the job ended only; it does not explain or verify anything.";

/**
 * Issue #971: the receipt for a label job that ended WITHOUT completing, so a consumer that asked for the job can bind
 * its end to its request without parsing English. `refused` is a returned policy outcome that reserved nothing (a
 * refusal before spend), `stopped` one that did (a paid stop: `cost-cap`, `max-minutes`, a cancel), `failed` the queue's
 * final failure (`error`, from the failed listener with `finishedOn` set) or the returned one that ends a job after its
 * tools ran (`subscription-limit-after-tools`, issue #1592, `plan-credit-after-tools`, issue #1606). The class names the reservation exactly as
 * the record's `budgetReserved` does, so a refusal whose refund failed reads `stopped`. `reason=` is the record's token,
 * and only a token the reason catalog explains (`docs/reasons.md`), else it is left out: a consumer looks a written
 * reason up, and never meets one no page names.
 *
 * Call ONLY after the queue's terminal transition: from the completed event with the returned `result`, or from the
 * failed event's terminal branch with the `error`. A failed job an operator retries runs again under the same id and
 * may end with a later receipt; the newest receipt for a job id is its end. Everything else is null: a completion (the
 * v1 receipt's), a park, a returned failure (`recovery-enqueued`: the run goes on), a result whose reservation is
 * unknown (a lost-lock replay of a newer worker's record), and every job `labelDelivery` does not bind.
 */
function endedDetails({ job, result = null, error = null } = {}) {
	let end;
	let reason;
	if (error !== null && error !== undefined) {
		end = "failed";
		reason = recordReasonOf({ error });
	} else {
		if (result === null || typeof result !== "object") return null;
		// Issue #1592: the one returned failure that ends a job this receipt binds (`labelDelivery` binds no recovery's), so the
		// requester's label is answered as for a failure the queue made.
		const limitEnded = result.outcome === "failed" && ENDED_AFTER_TOOLS.includes(result.reason);
		if (result.outcome !== "policy" && !limitEnded) return null;
		// Issue #1126: a dated request's silent ends post nothing at all. Each is a request another job carries, or one its
		// requester withdrew, or an item that is gone, and the receipt's sentence ("the label that started it stays on this
		// item: to ask again, remove the label and add it again") is false or wrong advice for every one of them.
		if (SILENT_DATED_ENDS.has(result.reason)) return null;
		// Issue #1309 part 4: and a job dropped because its item closed posts nothing on that closed item, this included.
		if (result.reason === ITEM_CLOSED_REASON) return null;
		// Issue #1358: nor the second job of one press, whose label nobody is to take off and put on again, nor one whose task was
		// given up before it came.
		if (result.reason === OWN_LABEL_REASON || result.reason === TASK_NOT_STARTED_REASON) return null;
		if (limitEnded) end = "failed";
		else if (result.budgetReserved === false) end = "refused";
		else if (result.budgetReserved === true) end = "stopped";
		else return null;
		reason = recordReasonOf({ result });
	}
	const bound = labelDelivery(job);
	if (bound === null) return null;
	const named = typeof reason === "string" && Object.hasOwn(REASONS, reason) ? ` reason=${reason}` : "";
	const text = `<!-- pi-dispatch-ended:v1 job=${job.id} end=${end}${named} -->\n${ENDED_RECEIPT_SENTENCE}`;
	return textMayMatchPhrase(bound.phrase, text) ? null : { text, end, reason: named ? reason : null };
}

/** The sentence under a receipt that says `held` (issue #1580): the job is not over, and nobody is to take its label off. */
export const HELD_RECEIPT_SENTENCE = "A fault that stopped other jobs too stopped this one. pi-dispatch holds it and runs it again by itself when the fault is over, so leave the label where it is. A later receipt for this job says how it ended.";

/**
 * Issue #1580: a label job that a fault stopped and that waits in line again. `reason` is the token its attempt ended with. A receipt it posted
 * before (`failed`, `refused`) is out of date from here on: the newest receipt for a job id counts, as it always did.
 */
export function heldReceipt({ job, reason }) {
	const bound = labelDelivery(job);
	if (bound === null) return null;
	const named = typeof reason === "string" && Object.hasOwn(REASONS, reason) ? ` reason=${reason}` : "";
	const text = `<!-- pi-dispatch-ended:v1 job=${job.id} end=held${named} -->\n${HELD_RECEIPT_SENTENCE}`;
	return textMayMatchPhrase(bound.phrase, text) ? null : { text, end: "held", reason: named ? reason : null };
}

export function endedReceipt(input) {
	return endedDetails(input)?.text ?? null;
}

/**
 * One eligibility check for two sinks. Only the queue callbacks call this, never the record writer or a
 * later attempt to post. A failed mirror must not prevent a forge post, nor a failed post produce a second
 * transition. The ISO finish time orders repeated attempts of the same job, independently of copy time.
 */
export function queueReceipt({ job, result, error, held = null }, { mirror = false, feed, target, log } = {}) {
	const completed = held === null && error == null ? terminalReceipt({ job, result }) : null;
	const receipt = held !== null ? heldReceipt({ job, reason: held }) : completed === null ? endedDetails({ job, result, error }) : { text: completed, end: "completed", reason: null };
	if (receipt === null) return null;
	if (mirror) {
		try {
			const written = feed.write("receipt", {
				jobId: job.id, finishedAt: new Date(job.finishedOn).toISOString(),
				end: receipt.end, reason: receipt.reason, target,
			});
			if (written) return receipt.text;
		} catch {
			// A diagnostic copy cannot hold up the authoritative delivery.
		}
		try { log("receipt_mirror_unavailable", { jobId: job.id }); } catch { /* Logging cannot block delivery either. */ }
	}
	return receipt.text;
}
