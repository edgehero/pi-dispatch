/**
 * What is settled on this job's issue or pull request (issue #1568), and what a person keeps for its whole project (`for: "project"`):
 * the questions earlier runs asked and what people answered,
 * which the worker writes to /job/event.json under `settled`. `await_human_input` refuses a question on one of them, before it
 * parks anything and before a person sees it, unless the call says in `changed` which fact changed or what the answer left open.
 *
 * WHICH QUESTION IS THE SAME. One under the same key, which names a question within the flow that asked it (the worker leaves the
 * key off another flow's, and off one kept for the whole project), or one whose first line reads the same (`questionLine`, the worker's own reading). Two different
 * questions that share a key are told apart by the agent: the refusal shows what was asked, and says to take another key. No
 * model judges whether two texts ask the same: a wrong yes would keep a real question from a person.
 *
 * A TO DO (issue #1745) is settled by a no alone: a person who said to look it up, to do it another way or to leave it out. Those
 * entries hold `todo: true` and count for To dos only, and a question's for questions only, since "do it yourself, and ask for what you
 * lack" sends the run to ask a question about the very same thing.
 *
 * A file that is missing, unreadable or of another shape settles nothing: the tool then asks as it always did.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LAYOUT } from "./layout.mjs";
import { QUESTION_DEFAULT_KEY } from "./question-contract.mjs";
import { questionLine } from "./request-contract.mjs";

/** The shortest line two texts are held to be the same by: a greeting or a heading of a word or two is every question's. */
const LINE_MIN = 15;
/** The most of an answer a refusal quotes. */
const QUOTED_MAX = 600;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value !== "";

/** The settled answers in the job's event file, `[{ key?, question, answer, answered, covers?, for? }]`, the project's before the task's own and the oldest first. */
export function readSettled({ jobDir = LAYOUT.job, readFile = readFileSync } = {}) {
	try {
		const { settled } = JSON.parse(readFile(join(jobDir, "event.json"), "utf8"));
		return Array.isArray(settled) ? settled.filter((e) => isObject(e) && isText(e.question) && isText(e.answer)) : [];
	} catch {
		return [];
	}
}

const same = (line) => line.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** The newest answer to the question or the To do `{ key, line, todo }`, or null. */
function answerTo(settled, { key, line, todo }) {
	const reads = same(line);
	for (const e of [...settled].reverse()) {
		// A person's rule for the whole project answers no question: it is read, and refuses nothing.
		if (e.rule === true || (e.todo === true) !== todo) continue;
		for (const asked of Array.isArray(e.covers) ? e.covers : [e]) {
			if (isText(asked?.key) && asked.key === key && key !== QUESTION_DEFAULT_KEY) return e;
			if (reads.length >= LINE_MIN && isText(asked?.question) && same(asked.question) === reads) return e;
		}
	}
	return null;
}

/**
 * The questions of a call that are settled and do not say what changed: `[{ at, question, answer, answered }]`, `at` where the call
 * holds each (`the question`, `the To do`, or `questions[1] (start)`). `questions` is a set's list, or null for one question under `key` with
 * its text and its own `changed`.
 */
export function settledAlready(settled, { key = QUESTION_DEFAULT_KEY, question = "", changed, questions = null, todo = false }) {
	const asks = questions === null ? [{ at: todo ? "the To do" : "the question", key, line: questionLine(question), changed }] : questions.map((q, i) => ({ at: `questions[${i}] (${q.key})`, key: q.key, line: q.question, changed: q.changed }));
	return asks.flatMap((ask) => {
		if (ask.changed !== undefined) return [];
		const found = answerTo(settled, { ...ask, todo });
		return found === null ? [] : [{ at: ask.at, question: found.question, answer: found.answer, answered: found.answered, ...(found.for === "project" ? { for: "project" } : {}) }];
	});
}

/** The refusal the agent reads: each settled question with its answer, and the three ways on. */
export function settledRefusalText(found) {
	const one = (f) => {
		const answer = f.answer.length > QUOTED_MAX ? `${f.answer.slice(0, QUOTED_MAX).trimEnd()} (the rest is in /job/event.json)` : f.answer;
		return `- ${f.at}: "${f.question}" was answered${isText(f.answered) ? ` on ${f.answered}` : ""}${f.for === "project" ? " for the whole project" : ""}: ${answer}`;
	};
	return [
		"Nothing was asked: a person settled this already.",
		...found.map(one),
		"Go on with that answer. If a fact behind it changed since, or it left something open, ask again and say which in changed.",
		"If this is another question, ask it under another key and in its own words.",
	].join("\n");
}

/** The words await_human_input adds with this (PI_REQUEST_SETTLED). A test pins them, word for word. */
export const REQUEST_SETTLED_WORDS = [
	"What a person answered earlier on this issue or pull request, or for its whole project, is settled: it is in /job/event.json under settled. Work by it.",
	"A question on it is refused, unless changed says in one line which fact behind the answer changed since, or what the answer left open.",
].join(" ");
/** The same words for a task on a folder (issue #1474), which has no issue. */
export const REQUEST_SETTLED_LOCAL_WORDS = REQUEST_SETTLED_WORDS.replace("on this issue or pull request, or for its whole project,", "on this task, or for its whole project,");
