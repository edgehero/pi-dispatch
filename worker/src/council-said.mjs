/**
 * A person's bare word (`/approve`, `/decline`, `/choose <key>`) on an item whose request a council settled (issue #1241): what is read of it, in one spelling for
 * its two readers. The worker hears it before every gate of a pickup (council-runtime.mjs `personSays`), and the queue asks the same first, since such a word is no
 * request for a run: joined to one that waits in the item's window (`SEMANTIC_WINDOW_MS`) it would leave no job, and nobody would hear it.
 */
import { approvalActor } from "./approval-policy.mjs";
import { makeApprovalStore } from "./approval-state.mjs";
import { makeCouncilStore } from "./council-record.mjs";
import { councilItemOf } from "./council-request.mjs";
import { makeQuestionStore } from "./question-record.mjs";
import { readReply } from "./question-runtime.mjs";

/** The word of a comment, off the job alone: `{ said, reply, item }`, or null for every other job. */
export function councilWordOf(job) {
	if (job?.trigger?.matched?.type !== "comment" || typeof job.trigger.comment?.body !== "string") return null;
	// A run that goes on by an answer carries the comment its first run was started by: that one is no answer of now.
	if (["approvalRequestId", "questionContinuation", "questionAnswer", "recoveryOf", "fork"].some((field) => job[field] !== undefined)) return null;
	const reply = readReply(job.trigger.comment.body, { phrase: job.trigger.matched.phrase });
	const said = reply.decision === "approved" ? "approve" : reply.decision === "declined" ? "decline" : reply.choice ?? null;
	const item = said === null || approvalActor(job)?.kind !== "forge" ? null : councilItemOf(job);
	return item === null ? null : { said, reply, item };
}

/** Whether something on the job's item waits for a person, so that a bare word there answers that: true, false, or `{ error: true }` where a store did not say. */
export async function askedThere(job, { questions, approvals }) {
	const open = await questions.openOnItem(job);
	const asked = await approvals.find(job);
	if (open.error || asked.error) return { error: true };
	return !open.ok || open.records.length > 0 || !asked.ok || asked.request?.state === "pending";
}

/**
 * Whether `said` is a word that the settled request of a council's stored `record` took. A set of questions (issue #1566) has no key that speaks for all of it, so there
 * `/decline` is a person's no, and every other word is no answer to it.
 */
export const councilTakes = (record, said) => Boolean(record?.settled) && (Array.isArray(record.questions) ? said === "decline" : record.request.choices.includes(said));

/**
 * Whether `job` says such a word about something a council settled there and nothing there waits for one, so that the worker will hear it and start no run. Every
 * other job is a request, or an answer to what waits, and keeps the item's window: without a council this reads nothing at all. Throws where Valkey did not answer.
 */
export async function councilHears(job, redis) {
	const word = councilWordOf(job);
	if (word === null) return false;
	const store = makeCouncilStore({ redis });
	const ids = await store.settledOn(word.item);
	if (ids.length === 0) return false;
	const waits = await askedThere(job, { questions: makeQuestionStore({ redis }), approvals: makeApprovalStore({ redis }) });
	if (waits?.error) throw new Error("council-state-unavailable");
	if (waits) return false;
	for (const id of ids) if (councilTakes(await store.stored(id), word.said)) return true;
	return false;
}
