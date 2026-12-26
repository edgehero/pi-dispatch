/**
 * A test only a person can do, as a To do (issue #1573, `REQ-DELEGATED-MERGE` "a test nobody ran"). A review names it with a closed word
 * (review-stage.mjs `reviewTestedOf`), and once nothing else of its findings holds the change back, the person is asked on the task
 * itself: the To do any run can leave (issue #1470), in pi-dispatch's own words around the review's lines, with one step a test.
 *
 * WHO ASKS is the run whose change was reviewed, under its automation as the file has it now. That automation need not ask questions
 * itself: the record says a review asked (`asker.review`), and what holds it is that the automation still has a review
 * (question-runtime.mjs `askerEntryOf`). Its report starts that automation's next run on the task, as every To do's report does, so pi
 * reads what the person saw and goes on with it or has nothing left to do. Until they say it is done the test is open on the task, and no merge
 * grant merges it (person-tests.mjs, which also says how often one is asked).
 *
 * ONE A TASK, under one key: a later review that still misses a test asks under the same record, and a person who holds it keeps holding it.
 *
 * NOWHERE TO ASK: a schedule's run has no issue of its own and so no task to answer on. `ask` then answers false, as it does where the
 * forge or Valkey did not answer, and the page says in the review's place that a person's test is left (the record's `asked: false`).
 */
import { queuedByOf } from "./trigger-identity.mjs";
import { driveRunFields, driveScopeOf } from "./roadmap-drive-start.mjs";
import { grantEntryOf, stageEntryOf } from "./merge-gate.mjs";
import { REQUEST_TODO_STEP_MAX, REQUEST_TODO_STEPS_MAX } from "./request-contract.mjs";

export const REVIEW_TODO_KEY = "review-test";

const cut = (line, max) => { const chars = [...line]; return chars.length <= max ? line : `${chars.slice(0, max - 1).join("").trimEnd()}…`; };

/**
 * The To do for these tests (`yours`, `[{ key, line }]`): what the store's publish takes of an ask. It names the commit, which is what a person is to
 * try. `rejected`: the review said no to that commit, so that no report frees it: its merge stays a person's.
 */
export function reviewTodoAsk({ yours, change, head, rejected }) {
	const one = yours.length === 1;
	const text = [
		`The review of ${change} at ${head.slice(0, 7)} found ${one ? "a test" : `${yours.length} tests`} that only a person can do, and nothing else to change. Please do ${one ? "it" : "them"} and say what you saw:`,
		"",
		...yours.map((f, i) => `${i + 1}. ${f.line}`),
	].join("\n");
	const steps = yours.slice(0, REQUEST_TODO_STEPS_MAX).map((f) => cut(f.line, REQUEST_TODO_STEP_MAX));
	return {
		key: REVIEW_TODO_KEY, cue: "action", options: "todo", text,
		request: { priority: "normal", todo: { steps, report: { note: true }, effects: { done: rejected ? "pi reads what you saw. The merge of this change stays yours." : "pi reads what you saw. After that a merge grant may merge this change.", cannot: "pi reads why. The merge of this change is yours." } } },
	};
}

/**
 * `ask(seen)`, `seen` what a review's `onYours` hands over: whether the To do stands. `entriesNow()` is the triggers file as written;
 * `readItem(job)` the issue as its forge has it; `projectIdOf(path)` GitLab's; `publish` the question runtime's `askForReview`.
 */
export function makeReviewTodo({ entriesNow, readItem, projectIdOf = async () => null, publish, log = () => {} }) {
	return async function ask({ subject, pullRequest, head, verdict, runId, at, yours }) {
		try {
			if (subject?.target?.type !== "issue" || !Array.isArray(yours) || yours.length === 0) return false;
			const entries = entriesNow();
			const found = subject.stage === true ? stageEntryOf(entries, subject) : grantEntryOf(entries, subject);
			if (found === null) return false;
			const kind = subject.kind ?? "github";
			const { number } = subject.target;
			const scope = await driveScopeOf({ member: `${kind}:${subject.repo}`, ref: `${kind}:${kind === "azure" ? subject.repo.split("/")[0] : subject.repo}#${number}`, trigger: found.entry, projectIdOf });
			if (scope === null) return false;
			const item = await readItem({ ...scope, target: { type: "issue", number } });
			if (item?.state === "closed") return false;
			const job = {
				...scope,
				target: { type: "issue", number, title: item?.title ?? "", body: item?.body ?? "" },
				...driveRunFields(found.entry.run, found.entry.on, subject.repo),
				queuedBy: queuedByOf(found.entry),
				trigger: { event: "issues", action: "review-todo", sender: {}, matched: { ...subject.trigger.matched, index: entries.indexOf(found.entry) } },
			};
			const change = `${kind === "gitlab" || kind === "azure" ? "!" : "#"}${pullRequest}`;
			const stands = await publish({ job, runId: subject.runId, entry: found.entry, ask: reviewTodoAsk({ yours, change, head, rejected: verdict !== "approve" }), at });
			log("review_todo", { runId, tests: yours.length, stands });
			return stands;
		} catch (error) {
			log("review_todo_failed", { runId, reason: Number.isSafeInteger(error?.status) ? `status-${error.status}` : error?.code ?? "error" });
			return false;
		}
	};
}
