import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ANSWER_TEXT_MAX_BYTES } from "../src/console-answer.mjs";
import { isOwnComment } from "../src/own-comments.mjs";
import { parkedComment, PARKED_COMMENT, PARKED_COMMENT_PR, QUESTION_OPEN_CHOICE_COMMENT, QUESTION_OPEN_COMMENT, QUESTION_SET_COMMENT, QUESTION_UNSAVED_COMMENT, questionOpenComment } from "../src/comment-tables.mjs";
import { askDigestOf, questionFileText } from "../src/question-contract.mjs";
import { readQuestionHandoff } from "../src/question-runtime.mjs";
import { parseSetInput, questionSetOf, SET_COMMANDS, SET_WORDS_MAX, setAnswerOf, setAnswerSaid } from "../src/question-set.mjs";
import { questionSetText, REQUEST_QUESTIONS_MAX } from "../src/request-contract.mjs";
import { settleRequestImages } from "../src/request-images.mjs";
import { requestRecordOf } from "../src/run-history.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1566: several questions asked in one call and answered together. What a person gave is judged and written in one place,
 * a suggestion is never an answer, and what the worker keeps of a set is its cleaned questions.
 */

const GITHUB = { kind: "github", base: "https://github.com", repo: "acme/web" };
const SET = Object.freeze([
	{ key: "limit", name: "Limit", question: "Who does the limit count for?", choices: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }], suggested: "per-key" },
	{ key: "old-keys", name: "Old keys", question: "What happens to keys nobody used this year?", choices: [{ key: "keep", label: "Keep them" }, { key: "end", label: "End them" }], suggested: "keep" },
	{ key: "start", name: "Start", question: "When may the limit start?" },
]);

test("a set is answered as one text: each question by number and name, a choice by label and key, own words set in", () => {
	const got = setAnswerOf(SET, [{ key: "start", words: "After the release.\n2. Not before Monday" }, { key: "limit", choice: "per-key" }, { key: "old-keys", words: "Mail them first" }]);
	assert.equal(got.text, "My answers to all 3 questions:\n\n1. Limit: Per API key (per-key)\n2. Old keys, in my own words: Mail them first\n3. Start, in my own words: After the release.\n   2. Not before Monday");
	assert.equal(got.asks, false);
	assert.deepEqual(got.rows.map((r) => [r.n, r.key, r.way, r.choice ?? r.words]), [[1, "limit", "choice", "per-key"], [2, "old-keys", "words", "Mail them first"], [3, "start", "words", "After the release.\n2. Not before Monday"]]);
	assert.equal(setAnswerOf([SET[2]], [{ key: "start", words: "Today" }]).text, "My answer:\n\n1. Start, in my own words: Today");
});

test("a suggestion is never an answer: a question nobody answered is refused by name, and nothing is made up", () => {
	assert.deepEqual(setAnswerOf(SET, []), { refusal: "question 1 (Limit) and question 2 (Old keys) and question 3 (Start) have no answer yet; nothing was queued" });
	assert.deepEqual(setAnswerOf(SET, [{ key: "limit", choice: "per-key" }, { key: "start", words: "Today" }]), { refusal: "question 2 (Old keys) has no answer yet; nothing was queued" });
});

test("a question back sends what is decided and names what stays open, by key", () => {
	const got = setAnswerOf(SET, [{ key: "limit", choice: "per-account" }, { key: "start", ask: "What does a release change?" }]);
	assert.equal(got.asks, true);
	assert.equal(got.text, [
		"I have a question first. The rest of the set stays open until you answer it.",
		"3. Start, my question: What does a release change?",
		"Decided already:\n1. Limit: Per account (per-account)",
		"Ask 2 (old-keys), 3 (start) again under the same key, with the answer to my question in that question's text.",
	].join("\n\n"));
	assert.deepEqual(got.rows.map((r) => r.way), ["choice", null, "ask"]);
	assert.doesNotMatch(setAnswerOf(SET, [{ key: "limit", ask: "Why?" }]).text, /Decided already/);
});

test("anything else than one way for a question of this set is refused, and never cut to fit", () => {
	const refused = (answers, pattern) => assert.match(setAnswerOf(SET, answers).refusal, pattern);
	refused(null, /one for each question/);
	refused([null], /one for each question/);
	refused([...SET, ...SET].map((q) => ({ key: q.key, words: "x" })), /one for each question/);
	refused([{ key: "limit" }], /takes one way/);
	refused([{ key: "limit", choice: "per-key", words: "x" }], /takes one way/);
	refused([{ key: "limit", choice: 3 }], /takes one way/);
	refused([{ key: "limit", choice: "per-key", by: "me" }], /takes one way/);
	refused([{ key: "gone", words: "x" }], /names no question of this set: pi may have asked again/);
	refused([{ key: "limit", words: "x" }, { key: "limit", choice: "per-key" }], /answered twice/);
	refused([{ key: "limit", choice: "keep" }], /question 1 \(Limit\) names none of its choices/);
	refused([{ key: "start", choice: "today" }], /question 3 \(Start\) names none of its choices/);
	refused([{ key: "start", words: " \u0007 " }], /question 3 \(Start\) has no words/);
	refused([{ key: "start", words: "x".repeat(SET_WORDS_MAX + 1) }], /are 1,401 characters, above the 1,400/);
	assert.deepEqual(setAnswerOf([], []), { refusal: "this request holds no set of questions; nothing was queued" });
	// Five full answers in plain letters fit; in letters of three bytes each they do not, and are refused whole.
	const five = Array.from({ length: REQUEST_QUESTIONS_MAX }, (_, i) => ({ key: `q${i}`, name: "n".repeat(20), question: "Which?" }));
	assert.ok(Buffer.byteLength(setAnswerOf(five, five.map((q) => ({ key: q.key, words: "x".repeat(SET_WORDS_MAX) }))).text) <= ANSWER_TEXT_MAX_BYTES);
	assert.match(setAnswerOf(five, five.map((q) => ({ key: q.key, words: "漢".repeat(SET_WORDS_MAX) }))).refusal, /above the 8192-byte limit/);
});

test("questionSetOf reads a set and nothing else", () => {
	assert.equal(questionSetOf({ questions: SET }), SET);
	for (const none of [null, undefined, {}, { questions: [] }, { questions: "x" }, { questions: Array(6).fill(SET[0]) }]) assert.equal(questionSetOf(none), null);
});

test("the worker keeps a set cleaned, writes its text from what it kept, and settles its pictures", () => {
	const dir = tempDir("question-set-");
	mkdirSync(dir, { recursive: true });
	const secret = "sk-live-0123456789";
	const redact = (text) => text.split(secret).join("[redacted]");
	const questions = [
		{ key: "limit", name: "Limit", question: `Is ${secret} still used?`, text: `Seen in ${secret}`, details: [{ title: "The page", body: `It shows ${secret}`, images: [{ file: "page.png", caption: `With ${secret}` }, { file: "gone.png", caption: "Another" }] }], choices: [{ key: "yes", label: `Yes, and keep ${secret}`, note: secret, why: "It works.", effect: `I keep ${secret}`, undo: "Say so." }, { key: "no", label: "No" }], suggested: "yes" },
		{ key: "start", name: "Start", question: "When may it start?" },
	];
	// The runner writes the text; a file with another one is not believed.
	const text = questionFileText({ ask: { key: "limit", cue: "decision", options: "free-text", question: "Something else entirely", request: { priority: "high", questions } } });
	writeFileSync(join(dir, "question.json"), text);
	const { ask } = readQuestionHandoff({ dir, digest: askDigestOf(text), redact, forge: GITHUB });
	assert.doesNotMatch(JSON.stringify(ask), new RegExp(secret));
	assert.equal(ask.question, questionSetText(ask.request.questions));
	const [first, second] = ask.request.questions;
	assert.deepEqual([first.question, first.text, first.choices[0].label, first.choices[0].note, first.choices[0].effect, first.suggested], ["Is [redacted] still used?", "Seen in [redacted]", "Yes, and keep [redacted]", "[redacted]", "I keep [redacted]", "yes"]);
	assert.deepEqual(second, questions[1]);
	assert.deepEqual(ask.request.held, { secrets: 7, links: 0 });
	const settled = settleRequestImages(ask.request, { kept: { files: [{ name: "page.png", requested: true, type: "image/png", size: 12 }] }, host: "mini1" });
	assert.deepEqual(settled.questions[0].details[0].images, [{ file: "page.png", caption: "With [redacted]", size: 12 }, { file: "gone.png", caption: "Another", held: "not-kept" }]);
	assert.equal(settled.imagesHost, "mini1");
	assert.deepEqual(settled.questions[1], questions[1]);
	assert.equal(settled.details, undefined, "a set gains no list of its own");
});

test("the fixed comment says how one reply answers a set, and the receiver knows it for its own", () => {
	assert.equal(questionOpenComment("free-text", { set: true }), `${QUESTION_OPEN_COMMENT} ${QUESTION_SET_COMMENT}`);
	assert.equal(questionOpenComment("free-text", { set: true, unsaved: true }), `${QUESTION_OPEN_COMMENT} ${QUESTION_SET_COMMENT} ${QUESTION_UNSAVED_COMMENT}`);
	assert.equal(questionOpenComment("choice", { set: true }), QUESTION_OPEN_CHOICE_COMMENT, "only a free-text question holds a set");
	assert.equal(parkedComment({ type: "issue" }, { set: true }), `${PARKED_COMMENT} ${QUESTION_SET_COMMENT}`);
	assert.equal(parkedComment({ type: "pull_request" }, { set: true }), `${PARKED_COMMENT_PR} ${QUESTION_SET_COMMENT}`);
	assert.equal(parkedComment({ type: "issue" }), PARKED_COMMENT);
	assert.doesNotMatch(QUESTION_SET_COMMENT, /[\u2013\u2014]/);
	for (const said of [parkedComment({ type: "issue" }, { set: true }), parkedComment({ type: "pull_request" }, { set: true }), ...[false, true].map((unsaved) => questionOpenComment("free-text", { set: true, unsaved }))]) assert.equal(isOwnComment(said), true, said);
});

test("a run record says how many questions a set asked, and a record of another shape says nothing", () => {
	const counts = { priority: "high", blocks: 0, choices: 0, details: 0, links: 0, questions: 3 };
	assert.deepEqual(requestRecordOf(counts), counts);
	const { questions, ...before } = counts;
	assert.deepEqual(requestRecordOf(before), before);
	for (const bad of [0, 6, "3", 1.5]) assert.equal(requestRecordOf({ ...counts, questions: bad }), null, String(bad));
});

test("the set module imports leaves alone, so the console's bundle can take it", () => {
	const source = readFileSync(new URL("../src/question-set.mjs", import.meta.url), "utf8");
	assert.deepEqual([...source.matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]), ["./console-answer.mjs", "./request-contract.mjs"]);
});

test("a sent answer is known again by its first lines: how many it answered, or that it asks something first", () => {
	const all = (set) => setAnswerOf(set, set.map((q) => ({ key: q.key, words: "Yes" }))).text;
	assert.deepEqual(setAnswerSaid(all(SET)), { asks: false, questions: 3 });
	assert.deepEqual(setAnswerSaid(all([SET[2]])), { asks: false, questions: 1 });
	assert.deepEqual(setAnswerSaid(setAnswerOf(SET, [{ key: "start", ask: "Why?" }]).text), { asks: true, questions: null });
	for (const other of ["Per key please", "My answer: yes", "", null, undefined, "Chosen: per-key (Per API key)"]) assert.equal(setAnswerSaid(other), null, String(other));
});

test("the terminal's commands: every one the screen names is read, and a list goes on in the questions' order", () => {
	for (const command of ["pick", "say", "ask", "take", "clear", "send"]) assert.ok(SET_COMMANDS.some((line) => line.includes(`/${command}`)), command);
	const given = { start: { words: "Today" }, limit: { choice: "per-key" } };
	assert.deepEqual(parseSetInput("/send", SET, given), { send: [{ key: "limit", choice: "per-key" }, { key: "start", words: "Today" }] });
	assert.deepEqual(parseSetInput("/ask 1 Which keys?\nAll of them?", SET, {}), { given: { limit: { ask: "Which keys?\nAll of them?" } } });
	assert.deepEqual(parseSetInput("/take", SET, { limit: { choice: "per-account" }, "old-keys": { words: "Mail them" } }), { refusal: "pi suggests nothing for a question that is still open." });
	assert.deepEqual(parseSetInput("/clear 1", SET, given), { given: { start: { words: "Today" } } });
	assert.deepEqual(given.limit, { choice: "per-key" }, "what was given is never changed in place");
});
