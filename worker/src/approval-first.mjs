/**
 * What has to be over on an item before an answer there can start a run (issue #1571, `DES-PROTECTED-CHANGE`), for the two answer planners, the
 * page that draws the answer box and the worker that takes a reply.
 *
 * AN APPROVAL HOLDS ITS ITEM UNTIL THE RUN THAT GOES ON HAS ENDED, not until a person decided it (approval-state.mjs): a run that has to look at
 * the approvals (`startsChecked`) is refused on that item all that time, for an approved change up to two hours of checks and a run. Said
 * only afterwards, the person had typed their answer for nothing. So it is asked before, in the words of where the approval stands, and
 * where a reply was typed all the same, its item hears the same and that the question is still open.
 *
 * An answer that needs no new run is none of this: a sandbox that waits paused takes it at once, and a trigger with neither gates nor a
 * kept conversation starts its run beside the approval.
 */
import { approvalCarried, changeOf } from "./approval-state.mjs";

/** Whether a run of `job` asks the approvals on its item before it starts, the pickup's own condition (processor.mjs). */
export const startsChecked = (job) => job?.gates !== undefined || job?.resume === true;
/** Whether an answer to the open question `record` starts such a run; `next` is that run where the caller read its trigger, else as it was asked. */
export const answerStartsChecked = (record, next = record?.continueJob) => record?.mode === "resume" || (record?.mode === "fresh" && startsChecked(next));

/** Where an approval that is not over stands: `{ change, state }`, or null for one that is. `lost` where the job that took it is gone, `undone` where its change was taken back. */
export function approvalFirstOf(request, { lost = false, undone = false } = {}) {
	if (!request || request.state === "finished") return null;
	const change = request.change !== undefined;
	if (lost) return { change, state: "lost" };
	if (request.state === "pending") return { change, state: "waits" };
	if (request.state === "claimed") return { change, state: "working" };
	if (!change || !approvalCarried(request)) return { change, state: "queued" };
	const is = changeOf(request);
	if (is?.step === "sent-back") return { change, state: "sent-back" };
	if (undone || is?.checks === "taken-back") return { change, state: "taken-back" };
	return { change, state: { applying: "approved", applied: "checks" }[is?.step] ?? "queued" };
}

/** Each state's words: of an approval, and of a change to a protected file. One a person can end is told to them in the console, and to the item. */
const WAITS = Object.freeze({
	change: Object.freeze(["Decide the change to a protected file first.", "A change to a protected file waits here first: an operator approves or declines it in the console."]),
	approval: Object.freeze(["Decide the approval that waits on this task first.", "An approval waits here first."]),
});
const goesOn = (what) => ({
	queued: `The run that goes on after the ${what} waits in line, and it goes first.`,
	working: `The run that goes on after the ${what} works now, and it goes first.`,
	lost: `The run that was to go on after the ${what} is gone, and an operator ends that approval on its task first.`,
});
const SAYS = Object.freeze({
	approval: Object.freeze(goesOn("approval")),
	change: Object.freeze({
		...goesOn("change to a protected file"),
		approved: "The change to a protected file was approved and is being put on its branch, and pi goes on after that first.",
		checks: "The approved change to a protected file is on its branch: its checks run, for two hours at most, and then pi goes on first.",
		"taken-back": "The approved change to a protected file was taken back, and pi goes on without it first.",
		"sent-back": "The change to a protected file went back to pi, which goes on first.",
	}),
});
export const APPROVAL_FIRST_STATES = Object.freeze(["waits", ...Object.keys(SAYS.change)]);
const of = (first) => (first.change ? "change" : "approval");
const NEEDS_A_PERSON = Object.freeze(["waits", "lost"]);

/** What the console says in place of an answer box, and as its refusal: what comes first, and why the answer cannot go beside it. `report` for a To do's. */
export function answerFirstText(first, { report = false } = {}) {
	const yours = report ? "Your report" : "Your answer";
	if (first.state === "waits") return `${WAITS[of(first)][0]} ${yours} starts a new run, and this task has one at a time.`;
	const after = first.state === "lost" ? `${yours} starts a new run` : report ? "Report it after that run: a report starts a new one" : "Answer after that run: your answer starts a new one";
	return `${SAYS[of(first)][first.state] ?? SAYS[of(first)].queued} ${after}, and this task has one at a time.`;
}

/**
 * The one comment an item gets for a reply or an answer that could start nothing. `what`: `reply` a comment no question takes, `start` a run nobody
 * wrote a word for, `answer` a reply an open question would take, `started` an answer that was taken and whose run could not start, `report` and `council` the same for a To do's
 * report and for what a council chose. `typed` where its words stand on the item, so that it can say that none of them is lost.
 */
export function replyFirstText(first, what, { typed = true } = {}) {
	const says = first.state === "waits" ? WAITS[of(first)][1] : SAYS[of(first)][first.state] ?? SAYS[of(first)].queued;
	const then = NEEDS_A_PERSON.includes(first.state) ? "after that, once the run that goes on has ended" : "once that run has ended";
	const again = typed ? `your words still stand in your comment, so send them again ${then}` : `it can be answered again in the console ${then}`;
	return `Not run: this item has one run at a time. ${says} ${{
		reply: typed ? `Nothing was lost: ${again}.` : `Give the answer again in the console ${then}.`,
		start: `Start it again ${then}.`,
		answer: `The question is still open, and ${again}.`,
		started: `The question is open again, and ${again}.`,
		report: `The To do is open again: an operator can send the same report again ${then}.`,
		council: `What the project's council settled was not carried out, so the question is open again and waits for a person: answer it ${then}.`,
	}[what]}`;
}

/** Every comment `replyFirstText` can make, for whoever has to know pi-dispatch's own words again (own-comments.mjs). */
export const approvalFirstComments = () => [true, false].flatMap((change) => Object.keys({ waits: 1, ...SAYS[change ? "change" : "approval"] }).flatMap((state) => ["reply", "start", "answer", "started", "report", "council"].flatMap((what) => [true, false].map((typed) => replyFirstText({ change, state }, what, { typed })))));

/** Whether the change `request` put on its branch was taken back, by the ledger `changes`. Of the words alone: one that cannot be read leaves the ones for a change that stands. */
export async function changeUndone(request, changes) {
	const change = approvalCarried(request) && changes !== null ? changeOf(request) : null;
	if (change?.commit === undefined) return false;
	return Promise.resolve().then(() => changes.list(change)).then((all) => all.some((c) => c.requestId === request.requestId && c.commit === change.commit && c.state === "taken-back")).catch(() => false);
}

/**
 * `on(item)` answers `{ first }`, null in it where nothing on the item comes first, or `{ error }` where that could not be read. `before(record, next)`
 * is the same for an answer to an open question, whose run is `next`, and `asked(id)` for the question of that id in `questions`. `approvals` is the
 * approval store; `changes` the ledger of the changes on a branch and `pauses` the paused sandboxes' store, each left out where there is none.
 */
export function makeApprovalFirst({ approvals, questions = null, changes = null, pauses = null }) {
	const on = async (item) => {
		const found = await approvals.find(item);
		if (!found.ok) return { error: found.error ?? found.refused };
		if (approvalFirstOf(found.request) === null) return { first: null };
		const taken = await approvals.taken(found.request);
		if (!taken.ok) return { error: taken.error ?? taken.refused };
		return { first: approvalFirstOf(found.request, { lost: taken.gone, undone: await changeUndone(found.request, changes) }) };
	};
	const before = async (record, next = record?.continueJob) => {
		if (!answerStartsChecked(record, next)) return { first: null };
		const got = await on(record);
		if (!got.first) return got;
		if (record.mode === "resume" || pauses === null) return got;
		const standing = await pauses.standing(record.id, record.generation);
		return standing === "live" ? { first: null } : standing === "unread" ? { error: "question-state-unavailable" } : got;
	};
	return {
		on, before,
		async asked(id) {
			const got = await questions.read(id);
			if (!got.ok) return { error: got.error ?? got.refused };
			return got.record && got.record.state === "open" ? before(got.record) : { first: null };
		},
	};
}
