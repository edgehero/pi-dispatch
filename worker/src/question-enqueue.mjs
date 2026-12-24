/**
 * How the run that an answered question starts is queued (issue #917, issue #1470): the `enqueueContinuation` of the question
 * runtime, apart from it because it needs the queue and the runtime's other readers do not.
 *
 * A QUESTION ASKED WITHOUT A CONVERSATION is queued past its item's window, as a late message is: the comment that answered it
 * holds that window, and the run is exactly what must not be joined to it.
 *
 * A TO DO'S REPORT TAKES THE WINDOW, as the answer of a parked run does. It comes from the console, so nothing of its own holds
 * the window, and in resume mode its run goes on in the item's saved conversation: beside a run a comment or a label started it
 * would be two paid runs writing one conversation, and the later save would win. Where another job holds the window this one is
 * not queued (`{ busy: true }`) and the report asks again in a minute; while it runs, what arrives on the item meets its window.
 *
 * THE WINDOW LASTS TEN MINUTES AND A RUN MAY LAST HOURS, so in resume mode the report waits for a run that works in that
 * conversation too: an active job of the item that resumes, on the queue it asked from or the shared one. A job that only waits
 * is not one, since it can wait for days (a date, a label), and neither is an answer's own, which starts no container. One that
 * waits for its machine is: it ran, and goes on in that conversation (issue #1422).
 */
import { lostJobsOf } from "./host-lost.mjs";
import { enqueueForgeJob, enqueueLateForgeJob } from "./queue.mjs";
import { isTodo } from "./question-todo.mjs";
import { questionContinuationJobId } from "./question-runtime.mjs";
import { workItemOf } from "./work-record.mjs";

/** How many active jobs of one queue are read: more than every slot of a fleet. */
const ACTIVE_READ = 1_000;

/** Whether a run works now in the conversation that `record`'s report would go on in. Throws where a queue does not answer. */
async function conversationBusy(queues, record) {
	const item = workItemOf(record.kind, record.repo, record.target);
	const own = questionContinuationJobId(record);
	for (const queue of new Set(queues)) {
		for (const job of [...(await queue.getJobs(["active"], 0, ACTIVE_READ - 1)), ...(await lostJobsOf(queue))]) {
			const data = job?.data;
			if (data?.resume === true && data.questionAnswer === undefined && String(job.id) !== own && workItemOf(data.kind, data.repo, data.target) === item) return true;
		}
	}
	return false;
}

export function makeEnqueueContinuation({ queueNamed, now = Date.now, enqueue = enqueueForgeJob, enqueueLate = enqueueLateForgeJob }) {
	return async (record, fields) => {
		const queue = queueNamed(record.queue);
		if (!isTodo(record)) return enqueueLate(queue, record.kind, fields);
		if (record.mode === "resume" && await conversationBusy([queue, queueNamed()], record)) return { busy: true };
		const queued = await enqueue(queue, record.kind, fields, { now });
		// The window names another job: BullMQ answered with that one and made none of this.
		return queued.deduplicated === true ? { busy: true } : queued;
	};
}
