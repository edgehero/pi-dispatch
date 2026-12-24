/**
 * What else of a task is open when its merge is decided (issues #834 and #1571, `DES-DELEGATED-MERGE`), read right before it.
 *
 * WHY. A grant judges the pull request of one run. Another run of the same task may have asked a person something since, proposed a change, or still work
 * towards its next push, with the head where that first run left it. Merged then, the answer comes too late and an approved change has no branch to go to.
 *
 * NO READING OF ITS OWN. Questions, To dos and approvals are read as the follow-ups read them (`makeItemOpen`), the jobs as they do (`makeItemBusy`), the
 * last question as its page asks it (`mayEndTask`), and a take back off the ledger of the changes. A sandbox that waits paused has its question open and its
 * job on the queue, so it needs no look of its own.
 *
 * THE JOBS ARE READ BEFORE AND AFTER THE REST. A run that ends writes its question down first and leaves the queue then, and an answer is
 * written down while its own job is on the queue, so whatever passes from one to the other is met by one of the two.
 *
 * NEITHER WAITS FOR THE OTHER. A person's thing leaves the merge to a person at once. Another run is waited for, by the gate and for a bounded time
 * (`run-open`), and no run waits for a merge.
 */
import { mayEndTask, roundToCome, taskEndOf } from "./follow-up.mjs";
import { cronJobId } from "./trigger-identity.mjs";
import { workItemOf } from "./work-record.mjs";

/** Every word for what is open, in the order the gate names the first: a person's no, then what a person is asked, then a run. */
export const TASK_OPEN_REASONS = Object.freeze(["take-back", "change-open", "approval-open", "question-open", "todo-open", "end-open", "run-open"]);

/**
 * How the task ends, where that is still somebody's: the last question is asked, or a close is on its way (`end-open`), or its last round is
 * still to be sent. A question the record holds of an earlier commit is one the next look at the pull request may take back, since a run pushed after
 * it: that look is waited for as a run is.
 */
function endOpen(record, head) {
	if (record === null) return null;
	const end = taskEndOf(record);
	if (roundToCome(end)) return "run-open";
	if (end !== null) return end.choice === "close" ? "end-open" : null;
	return !mayEndTask(record).ok ? null : record.pr.head === head ? "end-open" : "run-open";
}

/**
 * `taskOpen(subject, { number, head, branch })` for a gate subject and its pull request: one of `TASK_OPEN_REASONS`, or null where nothing is open. Throws where anything could not be read.
 * `itemOpen` is `makeItemOpen`'s, `busy` `makeItemBusy`'s, `backAsked` the changes' own, and `recordOf(item)` the item's work record or null.
 */
export function makeTaskOpen({ itemOpen, busy, backAsked, recordOf }) {
	return async function taskOpen(subject, { number: pullRequest, head, branch }) {
		const { kind, repo } = subject;
		const number = subject.type === "cron" ? null : subject.target.number;
		const itemOf = (type, n) => workItemOf(kind, repo, { type, number: n });
		const item = number === null ? itemOf("pull_request", pullRequest) : itemOf("issue", number);
		const items = new Set([item, itemOf("pull_request", pullRequest)]);
		if (items.has(null)) throw new Error("the merge gate's task has no item");
		const same = (other) => typeof other === "string" && other.toLowerCase() === repo.toLowerCase();
		const work = async () => {
			let back = false;
			const is = await busy(items, {
				// The run itself, whose record is written a moment before its job leaves the queue.
				skip: (job) => job.id === subject.runId,
				also: (data, state) => {
					const step = data.protectedChange;
					// A take back that somebody pressed and no worker took yet names its branch.
					if (step?.step === "take-back" && step.kind === kind && same(step.repo) && step.branch === branch) return (back = true);
					// A schedule's runs share a branch and name no item. Its next run always waits, delayed until its time: that one is no run yet.
					return subject.type === "cron" && state !== "delayed" && data.cron === true && data.kind === kind && same(data.repo) && cronJobId(data) === subject.trigger.id;
				},
			});
			return back ? "take-back" : is ? "run-open" : null;
		};
		const first = await work();
		const open = await itemOpen({ kind, repo, number, pullRequest });
		const end = endOpen(await recordOf(item), head);
		const found = [
			await backAsked({ kind, repo, branch, pr: pullRequest }) ? "take-back" : null,
			open.approvals.some((a) => a.change !== undefined) ? "change-open" : null,
			open.approvals.some((a) => a.change === undefined) ? "approval-open" : null,
			open.questions > open.todos ? "question-open" : null,
			open.todos > 0 ? "todo-open" : null,
			end, first, await work(),
		];
		return TASK_OPEN_REASONS.find((word) => found.includes(word)) ?? null;
	};
}
