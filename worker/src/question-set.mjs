/**
 * The answer to a set (issue #1566, REQ-QUESTION-LIFECYCLE "A set"): several questions asked in one call, answered together. What
 * the console and `pi-dispatch chat` take from a person is judged and written here, so both send the same text. The set itself is
 * a request field (`questions`, request-contract.mjs) on a free-text question. Imports only leaves, so the console's bundle
 * takes it.
 *
 * ONE ANSWER, AS TEXT. A set is answered once: every question has a choice or a person's own words, and the whole becomes the one
 * text a free-text question's answer has always been. So a comment on the forge, a console of an earlier release and this one all
 * give the run the same kind of thing, and no store, job field or event file has a shape of its own for it. Each line names its
 * question by number and name and a choice by label and key, which is what the agent acts on.
 *
 * A SUGGESTION IS NEVER AN ANSWER. A question nobody answered is refused by name, whatever pi suggested for it, because an answer
 * a person did not give must not reach a run under their name.
 *
 * A QUESTION BACK (`ask`) goes in place of an answer. The set is then sent with what is answered so far and what is still open, and
 * the run answers it and asks what is open again under the same key: one more run, which the preview says.
 */
import { boundAnswerText, scrubAnswerText } from "./console-answer.mjs";
import { REQUEST_QUESTIONS_MAX } from "./request-contract.mjs";

/** The most characters one question's own words take: five of them and every label stay inside an answer's bound in plain text. */
export const SET_WORDS_MAX = 1400;
/** The ways to answer one question of a set, and the one that asks something first. */
export const SET_WAYS = Object.freeze(["choice", "words", "ask"]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The questions of a request that holds a set, or null: what every reader asks before it draws or answers one. */
export function questionSetOf(request) {
	const questions = request?.questions;
	return Array.isArray(questions) && questions.length > 0 && questions.length <= REQUEST_QUESTIONS_MAX ? questions : null;
}

/** Own words under a numbered line: every further line set in, so none of them reads as the next question's. */
const setIn = (text) => text.split("\n").join("\n   ");

/**
 * What a person answered to a set, judged: `{ text, rows, asks }`, or `{ refusal }`. `answers` is a list of `{ key, choice }`,
 * `{ key, words }` or `{ key, ask }`, at most one a question, in any order. `rows` are the questions in their own order,
 * `{ n, key, name, question, way, choice?, label?, words? }` with `way` null for one still open, which only a set that asks
 * something back may have; `asks` says whether it does. `text` is the answer, scrubbed and inside an answer's bound.
 *
 * `council` is the project whose council settled the set (issue #1241): the same lines under a first one that says no person did, so the run reads the same kind of
 * text and `setAnswerSaid`, which answers for a person's, reads none in it.
 */
export function setAnswerOf(questions, answers, { council = null } = {}) {
	if (!Array.isArray(questions) || questions.length === 0) return { refusal: "this request holds no set of questions; nothing was queued" };
	if (!Array.isArray(answers) || answers.length > questions.length || !answers.every(isObject)) return { refusal: "the answers are one for each question of the set; nothing was queued" };
	const given = new Map();
	for (const answer of answers) {
		const ways = SET_WAYS.filter((way) => answer[way] !== undefined);
		if (typeof answer.key !== "string" || Object.keys(answer).length !== 2 || ways.length !== 1 || typeof answer[ways[0]] !== "string") return { refusal: "an answer names its question and takes one way; nothing was queued" };
		if (!questions.some((q) => q.key === answer.key)) return { refusal: "an answer names no question of this set: pi may have asked again since this page was drawn. Reload the page; nothing was queued" };
		if (given.has(answer.key)) return { refusal: "a question of the set is answered twice; nothing was queued" };
		given.set(answer.key, { way: ways[0], value: answer[ways[0]] });
	}
	const rows = [];
	for (const [i, q] of questions.entries()) {
		const named = `question ${i + 1} (${q.name})`;
		const row = { n: i + 1, key: q.key, name: q.name, question: q.question, way: null };
		const got = given.get(q.key);
		if (got?.way === "choice") {
			const choice = (q.choices ?? []).find((c) => c.key === got.value);
			if (!choice) return { refusal: `the answer to ${named} names none of its choices. Reload the page; nothing was queued` };
			rows.push({ ...row, way: "choice", choice: choice.key, label: choice.label });
			continue;
		}
		if (got !== undefined) {
			const words = scrubAnswerText(got.value).trim();
			if (words === "") return { refusal: `${named} has no words: write them, or pick a choice. Nothing was queued` };
			if (words.length > SET_WORDS_MAX) return { refusal: `the words for ${named} are ${words.length.toLocaleString("en-US")} characters, above the ${SET_WORDS_MAX.toLocaleString("en-US")} one question takes; shorten them. Nothing was queued` };
			rows.push({ ...row, way: got.way, words });
			continue;
		}
		rows.push(row);
	}
	const asks = rows.some((row) => row.way === "ask");
	const open = rows.filter((row) => row.way === null);
	if (!asks && open.length > 0) return { refusal: `${open.map((row) => `question ${row.n} (${row.name})`).join(" and ")} ${open.length === 1 ? "has" : "have"} no answer yet; nothing was queued` };
	const line = (row) => (row.way === "choice" ? `${row.n}. ${row.name}: ${row.label} (${row.choice})` : `${row.n}. ${row.name}, in my own words: ${setIn(row.words)}`);
	const answered = rows.filter((row) => row.way === "choice" || row.way === "words");
	const parts = asks
		? [
				"I have a question first. The rest of the set stays open until you answer it.",
				rows.filter((row) => row.way === "ask").map((row) => `${row.n}. ${row.name}, my question: ${setIn(row.words)}`).join("\n"),
				...(answered.length > 0 ? [`Decided already:\n${answered.map(line).join("\n")}`] : []),
				`Ask ${rows.filter((row) => row.way === "ask" || row.way === null).map((row) => `${row.n} (${row.key})`).join(", ")} again under the same key, with the answer to my question in that question's text.`,
			]
		: [council !== null ? `The council of project ${council} settled ${rows.length === 1 ? "this question" : `these ${rows.length} questions`}, and no person did:` : rows.length === 1 ? "My answer:" : `My answers to all ${rows.length} questions:`, answered.map(line).join("\n")];
	const bounded = boundAnswerText(parts.join("\n\n"));
	return bounded.refusal ? { refusal: bounded.refusal } : { text: bounded.text, rows, asks };
}

const ALL_RE = /^My answers to all ([2-5]) questions:\n\n1\. /;
const ONE_RE = /^My answer:\n\n1\. /;
const ASK_RE = /^I have a question first\. The rest of the set stays open until you answer it\.\n\n/;

/**
 * What a text `setAnswerOf` wrote says, for whoever reads a sent answer again off its job: `{ asks, questions }`, `questions` how
 * many it answered (null for one that asks something first), or null for any other text. A person who typed the same first line
 * by hand is told the same, which is true of it.
 */
export function setAnswerSaid(text) {
	if (typeof text !== "string") return null;
	const all = ALL_RE.exec(text);
	if (all) return { asks: false, questions: Number(all[1]) };
	if (ONE_RE.test(text)) return { asks: false, questions: 1 };
	return ASK_RE.test(text) ? { asks: true, questions: null } : null;
}

/**
 * What a text `setAnswerOf` wrote answered, question by question (issue #1568): its rows for `questions`, the set it was written
 * for, `{ n, key, name, question, way, choice?, label?, words? }`, `way` null for one it left open. Null for any other text, a
 * comment that answers a set among them, and for one that does not fit this set: a line that names another question, a choice the
 * question does not list, or, where nothing is asked back, a question with no line. A person's further lines are set in, so
 * every line that is not is one this module wrote, or the text is not its.
 */
export function readSetAnswer(questions, text) {
	const said = setAnswerSaid(text);
	if (said === null || !Array.isArray(questions) || (!said.asks && said.questions !== questions.length)) return null;
	const rows = questions.map((q, i) => ({ n: i + 1, key: q.key, name: q.name, question: q.question, way: null }));
	let own = null;
	for (const line of text.split("\n").slice(1)) {
		if (line.startsWith("   ")) {
			if (own === null) return null;
			own.words += `\n${line.slice(3)}`;
			continue;
		}
		const [, number] = /^([1-5])\. /.exec(line) ?? [];
		if (number === undefined) {
			if (line !== "" && !(said.asks && (line === "Decided already:" || line.startsWith("Ask ")))) return null;
			own = null;
			continue;
		}
		const row = rows[Number(number) - 1];
		if (row === undefined || row.way !== null) return null;
		const rest = line.slice(3);
		const way = [["words", `${row.name}, in my own words: `], ["ask", `${row.name}, my question: `], ["choice", `${row.name}: `]].find(([, lead]) => rest.startsWith(lead));
		if (way === undefined || (way[0] === "ask" && !said.asks)) return null;
		const value = rest.slice(way[1].length);
		own = null;
		if (way[0] === "choice") {
			const choice = (questions[row.n - 1].choices ?? []).find((c) => value === `${c.label} (${c.key})`);
			if (choice === undefined) return null;
			Object.assign(row, { way: "choice", choice: choice.key, label: choice.label });
		} else {
			Object.assign(row, { way: way[0], words: value });
			own = row;
		}
	}
	return said.asks || rows.every((row) => row.way !== null) ? rows : null;
}

/** What `pi-dispatch chat` takes for a set, one line each, as its screen says them. */
/**
 * Whether `text`, the whole reply, is a person's own words on a question that offers choices (issue #1566): it says something, and it
 * is no `/approve`, `/decline` or `/choose`. One of those typed wrong is somebody who meant the command, never an answer in words.
 */
export function ownWordsIn(text) {
	const said = String(text ?? "").trim();
	return said !== "" && !/^\/(?:approve|decline|choose)(?![\w-])/.test(said);
}

export const SET_COMMANDS = Object.freeze([
	"/pick 1 per-key takes a choice of question 1, by its key",
	"/say 2 your words answers question 2 in your own words",
	"/ask 3 your question asks pi something first",
	"/take takes what pi suggests for every question you have not answered, /clear 2 takes an answer back",
	"/send sends them all as one answer",
]);

/**
 * What a person typed for a set in the terminal (issue #1566): `{ given }`, the answers so far with that change, `{ send }`, the
 * list the console's action takes, or `{ refusal }`. Plain words are refused, since they name no question. `given` is an object of
 * question key to `{ choice }`, `{ words }` or `{ ask }`; the answer as a whole is judged by the action's planner (`setAnswerOf`).
 */
export function parseSetInput(text, questions, given = {}) {
	const said = String(text ?? "").trim();
	const [, name = "", rest = ""] = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(said) ?? [];
	const words = rest.trim();
	if (name === "send") return words !== "" ? { refusal: "/send takes nothing: it sends every answer you gave." } : { send: questions.filter((q) => given[q.key] !== undefined).map((q) => ({ key: q.key, ...given[q.key] })) };
	if (name === "take") {
		if (words !== "") return { refusal: "/take takes nothing: it takes what pi suggests where you answered nothing yet." };
		const taken = Object.fromEntries(questions.filter((q) => q.suggested !== undefined && given[q.key] === undefined).map((q) => [q.key, { choice: q.suggested }]));
		return Object.keys(taken).length === 0 ? { refusal: "pi suggests nothing for a question that is still open." } : { given: { ...given, ...taken } };
	}
	if (!["pick", "say", "ask", "clear"].includes(name)) return { refusal: "A set is answered with commands: /pick, /say, /ask, /take, /clear and /send." };
	const [, number = "", after = ""] = /^([1-9])(?:\s+([\s\S]*))?$/.exec(words) ?? [];
	const q = questions[Number(number) - 1];
	if (q === undefined) return { refusal: `/${name} starts with a question's number, 1 to ${questions.length}.` };
	const value = after.trim();
	if (name === "clear") {
		if (value !== "") return { refusal: "/clear takes one question's number and nothing else." };
		const { [q.key]: _gone, ...left } = given;
		return { given: left };
	}
	if (name === "pick") {
		const keys = (q.choices ?? []).map((c) => c.key);
		if (keys.length === 0) return { refusal: `Question ${number} has no choices: answer it with /say ${number} and your words.` };
		return keys.includes(value) ? { given: { ...given, [q.key]: { choice: value } } } : { refusal: `Question ${number} takes one of ${keys.join(", ")}, or /say ${number} and your words.` };
	}
	if (value === "") return { refusal: `/${name} ${number} takes your words after it.` };
	return { given: { ...given, [q.key]: { [name === "say" ? "words" : "ask"]: value } } };
}

/** A set as the terminal draws it, with what was answered so far under each question. */
export function setLines(questions, given = {}) {
	const answered = (q) => {
		const got = given[q.key];
		if (got === undefined) return "not answered yet";
		if (got.choice !== undefined) return `your answer: ${(q.choices ?? []).find((c) => c.key === got.choice)?.label ?? got.choice} (${got.choice})`;
		return got.words !== undefined ? `your answer: ${setIn(got.words)}` : `your question first: ${setIn(got.ask)}`;
	};
	return questions
		.map((q, i) => [
			`${i + 1}. ${q.name}: ${q.question}`,
			...(typeof q.text === "string" && q.text !== "" ? [`   ${setIn(q.text)}`] : []),
			// Issue #1568: why it asks again what a person settled.
			...(typeof q.changed === "string" && q.changed !== "" ? [`   What changed: ${setIn(q.changed)}`] : []),
			...(q.choices ?? []).map((c) => `   ${c.key}: ${c.label}${c.key === q.suggested ? " (pi suggests)" : ""}${c.effect ? `. ${c.effect}` : c.note ? `. ${c.note}` : ""}`),
			`   ${answered(q)}`,
		].join("\n"))
		.join("\n\n");
}
