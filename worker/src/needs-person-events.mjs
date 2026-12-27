/**
 * What can need a person, in closed words (issue #1326, `INT-ON-NEEDS-PERSON-HOOK-CONTRACT`): each event of `PI_ON_NEEDS_PERSON`
 * and the cues it may carry. A leaf, so the history (hook-runs.mjs), the script's runner and the console judge by the one table.
 *
 * Every word here is this project's own. Nothing an agent, an issue or a page wrote can stand in one: a cue off its event's list
 * is no event at all, and a priority off its list is left out.
 */
import { FAULT_CAUSES } from "./fault-reasons.mjs";
import { REQUEST_PRIORITIES } from "./request-contract.mjs";

export const NEEDS_PERSON_EVENTS = Object.freeze({
	// A job asked a question.
	question: Object.freeze(["input", "decision", "owner-decision", "information"]),
	// A job waits for a yes or a no: at a gate, by a question that asks for one, or for a change to a protected file.
	approval: Object.freeze(["approval", "change"]),
	// An always-on automation asked on its page. Its name stands where a job's id does.
	"resident-question": Object.freeze(["page"]),
	// A step only a person can do.
	todo: Object.freeze(["action"]),
	// Several runs stopped by one cause. The fault's id stands where a job's id does.
	fault: Object.freeze(Object.keys(FAULT_CAUSES)),
	// The main branch stays broken, and what comes next is a person's.
	main: Object.freeze(["question", "take-out"]),
});

/** `{ event, cue, priority }` in the closed words, or null for what is no event of these. */
export function needsPersonOf(fields) {
	const { event, cue, priority } = fields ?? {};
	if (typeof event !== "string" || !Object.hasOwn(NEEDS_PERSON_EVENTS, event) || !NEEDS_PERSON_EVENTS[event].includes(cue)) return null;
	return { event, cue, priority: REQUEST_PRIORITIES.includes(priority) ? priority : null };
}

/** The event a question's record is, by what it asks for: `{ event, cue }`. `resident` one of an always-on automation, `asker.main` one about main. */
export function askedEventOf({ cue, options, resident = false, asker = null }) {
	if (typeof asker?.main === "string") return { event: "main", cue: "question" };
	if (options === "todo") return { event: "todo", cue: "action" };
	if (resident) return { event: "resident-question", cue: "page" };
	if (options === "approve-decline") return { event: "approval", cue: "approval" };
	return { event: "question", cue: NEEDS_PERSON_EVENTS.question.includes(cue) ? cue : "input" };
}

/** What is told of a question the store opened itself: a review's To do, or an After a merge automation's question, whose id stands where a job's does. */
export const openedNeedOf = (record) => ({
	...askedEventOf(record), priority: record.request?.priority ?? null,
	jobId: String(record.asker?.main ?? record.askedRunId ?? record.id), id: record.id, generation: record.generation,
});
