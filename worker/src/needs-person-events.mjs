/**
 * What a person is told of, in closed words (issue #1326, `INT-ON-NEEDS-PERSON-HOOK-CONTRACT`): each event of `PI_ON_NEEDS_PERSON`
 * and the cues it may carry. A leaf, so the history (hook-runs.mjs), the script's runner and the console judge by the one table.
 *
 * Every word here is this project's own. Nothing an agent, an issue or a page wrote can stand in one: a cue off its event's list
 * is no event at all, and a priority off its list is left out.
 */
import { FAULT_CAUSES } from "./fault-reasons.mjs";
import { REQUEST_PRIORITIES, REQUEST_STEP_KINDS } from "./request-contract.mjs";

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
	// A login's sign-in ends soon, or has ended (issue #1756). The login's name stands where a job's id does.
	"sign-in": Object.freeze(["ends", "ended"]),
	// A task somebody asked to hear of is over (issue #1724). Finished work says nothing otherwise.
	done: Object.freeze(["merged", "closed"]),
	// Another machine that work waits for does not answer, or is back (issue #1734). Its name stands where a job's id does.
	machine: Object.freeze(["away", "back"]),
	// A task takes longer than the longest of the last ones like it (issue #1699): the step it is at. It waits for nobody.
	late: Object.freeze(["build", "test", "review", "merge", "main"]),
});

/** Where the steps of a To do are done, in one word: the place they share, or `several` (issue #1743). */
export const NEEDS_PLACES = Object.freeze([...REQUEST_STEP_KINDS, "several"]);

/**
 * How many steps a To do has and where they are done, `{ steps, where }`, so a phone can say "2 steps, on your computer" (issue #1743).
 * Counts and closed words, never what a step says. Null where no step names its place, as each one before that issue: nothing is known then.
 */
export function todoPlaceOf(request) {
	const steps = Array.isArray(request?.todo?.steps) ? request.todo.steps : [];
	const kinds = new Set(steps.map((step) => (REQUEST_STEP_KINDS.includes(step?.where?.kind) ? step.where.kind : null)));
	if (steps.length === 0 || (kinds.size === 1 && kinds.has(null))) return null;
	return { steps: steps.length, where: kinds.size === 1 ? [...kinds][0] : "several" };
}

/** `{ event, cue, priority }` in the closed words, with a To do's `steps` and `where` where both are known, or null for what is no event of these. */
export function needsPersonOf(fields) {
	const { event, cue, priority, steps, where } = fields ?? {};
	if (typeof event !== "string" || !Object.hasOwn(NEEDS_PERSON_EVENTS, event) || !NEEDS_PERSON_EVENTS[event].includes(cue)) return null;
	const placed = event === "todo" && Number.isSafeInteger(steps) && steps > 0 && steps < 100 && NEEDS_PLACES.includes(where);
	return { event, cue, priority: REQUEST_PRIORITIES.includes(priority) ? priority : null, ...(placed ? { steps, where } : {}) };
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
	...askedEventOf(record), priority: record.request?.priority ?? null, ...todoPlaceOf(record),
	jobId: String(record.asker?.main ?? record.askedRunId ?? record.id), id: record.id, generation: record.generation,
});
