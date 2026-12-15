import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as runner from "../../image/runner/src/question-contract.mjs";
import * as worker from "../src/question-contract.mjs";

/**
 * Issue #917: the question contract's two copies (the worker's and the runner's) are one file, byte for byte, and the
 * grammar each side holds the other to is exactly the one written here. The job layout's rule: the copies live on
 * different hosts at run time, so the copy is forced, and this is the bolt that keeps it a copy.
 */

test("the runner's copy of the question contract is the worker's, byte for byte", () => {
	const a = readFileSync(new URL("../src/question-contract.mjs", import.meta.url));
	const b = readFileSync(new URL("../../image/runner/src/question-contract.mjs", import.meta.url));
	assert.ok(a.equals(b), "worker/src/question-contract.mjs and image/runner/src/question-contract.mjs differ");
	assert.deepEqual(Object.keys(runner).sort(), Object.keys(worker).sort());
	assert.deepEqual(runner.QUESTION_CUE_WORDS, worker.QUESTION_CUE_WORDS);
});

test("the worker's package exports the contract, so the console reads the cue words from it", () => {
	const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	assert.equal(pkg.exports["./question-contract"], "./src/question-contract.mjs");
});

test("every cue has fixed words, and the words name no model text", () => {
	assert.deepEqual([...worker.QUESTION_CUES], ["input", "decision", "owner-decision", "information", "action"]);
	for (const cue of worker.QUESTION_CUES.slice(0, 4)) assert.match(worker.questionCueWords(cue), /^Awaiting [a-z ]+$/);
	assert.equal(worker.questionCueWords("action"), "To do", "issue #1470: nobody is awaited for an answer");
	assert.equal(worker.questionCueWords("owner-decision"), "Awaiting owner decision");
	for (const bad of ["", "Owner-decision", "toString", "__proto__", null, undefined, 1]) assert.equal(worker.questionCueWords(bad), null, String(bad));
});

test("an ask is normalized with its defaults, and anything outside the contract is refused", () => {
	assert.deepEqual(worker.normalizeAsk({}), { key: "default", cue: "input", options: "free-text" });
	assert.deepEqual(worker.normalizeAsk({ key: "owner-decision", cue: "owner-decision", options: "approve-decline", question: "Ship it?" }), { key: "owner-decision", cue: "owner-decision", options: "approve-decline", question: "Ship it?" });
	assert.equal(worker.normalizeAsk({}, { requireQuestion: true }), null, "fresh mode requires the question");
	const refused = [
		{ key: "Owner" }, { key: "1st" }, { key: "a".repeat(49) }, { key: "a_b" }, { key: "" },
		{ cue: "urgent" }, { options: "yes-no" }, { question: "" }, { question: "   " }, { question: "x".repeat(4001) },
		{ question: "\ud800" }, { questionCommentId: "https://example.invalid/1" }, { questionCommentId: "0" }, { extra: 1 }, null, [], "ask",
	];
	for (const ask of refused) assert.equal(worker.normalizeAsk(ask), null, JSON.stringify(ask));
	assert.equal(worker.normalizeAsk({ key: "a".repeat(48) }).key.length, 48, "48 characters is the bound");
	assert.equal(worker.normalizeAsk({ question: "x".repeat(4000) }).question.length, 4000);
});

test("the question file round-trips through its digest, and the parser refuses a file outside the contract", () => {
	const text = worker.questionFileText({ ask: { key: "k", cue: "decision", options: "free-text", question: "Which?" }, withdraw: ["old", "k"] });
	const parsed = worker.parseQuestionFile(text);
	assert.deepEqual(parsed, { version: 1, ask: { key: "k", cue: "decision", options: "free-text", question: "Which?" }, withdraw: ["old"] }, "a key asked and withdrawn stays asked");
	assert.match(worker.askDigestOf(text), /^[a-f0-9]{64}$/);
	assert.notEqual(worker.askDigestOf(text), worker.askDigestOf(`${text} `), "the digest is of the exact bytes");
	assert.deepEqual(worker.parseQuestionFile(worker.questionFileText({ withdraw: ["a"] })), { version: 1, withdraw: ["a"] });
	for (const bad of ["", "{", "null", "[]", '{"version":2,"withdraw":[]}', '{"version":1,"withdraw":["A"]}', '{"version":1,"withdraw":["a","a"]}', '{"version":1,"withdraw":[],"x":1}', '{"version":1,"ask":{"cue":"loud"},"withdraw":[]}', '{"version":1,"ask":{"key":"a"},"withdraw":["a"]}', JSON.stringify({ version: 1, withdraw: Array.from({ length: 9 }, (_, i) => `k${i}`) })]) {
		assert.equal(worker.parseQuestionFile(bad), null, bad);
	}
});

test("the two modes map to the runner's two env values", () => {
	assert.deepEqual([...worker.QUESTION_MODES], ["resume", "fresh"]);
	assert.deepEqual({ ...worker.AWAIT_INPUT_ENV_VALUES }, { resume: "1", fresh: "fresh" });
});

// --- issue #1165: the `choice` option and its named choices ---

const CHOICES = [{ key: "fix", label: "Fix it now" }, { key: "review", label: "Ask for a review" }, { key: "skip", label: "Leave it" }];

test("issue #1165: a choice ask carries 2 to 4 named choices, each label trimmed, and only a choice ask carries any", () => {
	assert.deepEqual([...worker.QUESTION_OPTIONS], ["free-text", "approve-decline", "choice", "todo"]);
	assert.deepEqual([worker.QUESTION_CHOICES_MIN, worker.QUESTION_CHOICES_MAX, worker.QUESTION_CHOICE_LABEL_MAX, worker.QUESTION_CHOICE_KEY_RE.source], [2, 4, 40, "^[a-z][a-z0-9-]{0,23}$"]);
	assert.deepEqual(worker.normalizeAsk({ key: "triage", options: "choice", choices: CHOICES, question: "Fix, review or skip?" }), { key: "triage", cue: "input", options: "choice", choices: CHOICES, question: "Fix, review or skip?" });
	assert.deepEqual(worker.normalizeAsk({ options: "choice", choices: [{ label: " Fix it now  ", key: "fix" }, { key: "a".repeat(24), label: "x".repeat(40) }] }).choices, [{ key: "fix", label: "Fix it now" }, { key: "a".repeat(24), label: "x".repeat(40) }], "trimmed, and the bounds are inclusive");
	assert.equal(worker.normalizeAsk({ options: "choice", choices: [...CHOICES, { key: "later", label: "Later" }] }).choices.length, 4);
	const refused = {
		"one choice": { options: "choice", choices: CHOICES.slice(0, 1) },
		"five choices": { options: "choice", choices: [...CHOICES, { key: "d", label: "d" }, { key: "e", label: "e" }] },
		"no choices": { options: "choice" },
		"choices without choice": { options: "free-text", choices: CHOICES },
		"choices beside approve-decline": { options: "approve-decline", choices: CHOICES },
		"choices with the default option": { choices: CHOICES },
		"a key in capitals": { options: "choice", choices: [{ key: "Fix", label: "Fix" }, CHOICES[1]] },
		"a key that starts with a digit": { options: "choice", choices: [{ key: "1st", label: "First" }, CHOICES[1]] },
		"a key with an underscore": { options: "choice", choices: [{ key: "a_b", label: "A" }, CHOICES[1]] },
		"a key of 25 characters": { options: "choice", choices: [{ key: "a".repeat(25), label: "A" }, CHOICES[1]] },
		"two choices of one key": { options: "choice", choices: [CHOICES[0], { key: "fix", label: "Fix it later" }] },
		"a label of 41 characters": { options: "choice", choices: [{ key: "fix", label: "x".repeat(41) }, CHOICES[1]] },
		"a blank label": { options: "choice", choices: [{ key: "fix", label: "   " }, CHOICES[1]] },
		"an empty label": { options: "choice", choices: [{ key: "fix", label: "" }, CHOICES[1]] },
		"a label on two lines": { options: "choice", choices: [{ key: "fix", label: "Fix\nnow" }, CHOICES[1]] },
		"a label with a line separator": { options: "choice", choices: [{ key: "fix", label: "Fix now" }, CHOICES[1]] },
		"a label with a control byte": { options: "choice", choices: [{ key: "fix", label: "Fix\u0007" }, CHOICES[1]] },
		"a label ending in a tab": { options: "choice", choices: [{ key: "fix", label: "Fix\t" }, CHOICES[1]] },
		"a label with a bidirectional override": { options: "choice", choices: [{ key: "fix", label: "Fix‮now" }, CHOICES[1]] },
		"a label that is not well formed": { options: "choice", choices: [{ key: "fix", label: "\ud800" }, CHOICES[1]] },
		"a label that is not text": { options: "choice", choices: [{ key: "fix", label: 7 }, CHOICES[1]] },
		"a choice without a label": { options: "choice", choices: [{ key: "fix" }, CHOICES[1]] },
		"another field in a choice": { options: "choice", choices: [{ ...CHOICES[0], hint: "x" }, CHOICES[1]] },
		"a choice that is a list": { options: "choice", choices: [["fix", "Fix"], CHOICES[1]] },
		"choices that are not a list": { options: "choice", choices: { fix: "Fix", review: "Review" } },
	};
	for (const [why, ask] of Object.entries(refused)) assert.equal(worker.normalizeAsk(ask), null, why);
	assert.equal(worker.normalizeChoices(null), null);
	assert.equal(worker.questionChoiceLabel(" Fix "), "Fix");
});

test("issue #1165: the question file carries the choices through its digest, and the parser refuses a choice outside the contract", () => {
	const ask = { key: "triage", cue: "decision", options: "choice", choices: CHOICES, question: "Fix, review or skip?" };
	const text = worker.questionFileText({ ask, withdraw: [] });
	assert.deepEqual(worker.parseQuestionFile(text), { version: 1, ask, withdraw: [] });
	const relabelled = worker.questionFileText({ ask: { ...ask, choices: [CHOICES[0], CHOICES[1], { key: "skip", label: "Skip it" }] }, withdraw: [] });
	assert.notEqual(worker.askDigestOf(relabelled), worker.askDigestOf(text), "the signed digest covers every label");
	for (const choices of [CHOICES.slice(0, 1), [CHOICES[0], CHOICES[0]], [{ key: "fix", label: "x".repeat(41) }, CHOICES[1]]]) {
		assert.equal(worker.parseQuestionFile(JSON.stringify({ version: 1, ask: { ...ask, choices }, withdraw: [] })), null, JSON.stringify(choices));
	}
	assert.equal(worker.parseQuestionFile(JSON.stringify({ version: 1, ask: { key: "k", options: "free-text", choices: CHOICES }, withdraw: [] })), null);
	// A file of today's options is the same bytes it was before the option existed.
	assert.equal(worker.questionFileText({ ask: { key: "k", cue: "decision", options: "free-text", question: "Which?" }, withdraw: [] }), '{"version":1,"ask":{"key":"k","cue":"decision","options":"free-text","question":"Which?"},"withdraw":[]}');
	assert.equal(runner.normalizeAsk(ask) !== null && JSON.stringify(runner.normalizeAsk(ask)) === JSON.stringify(worker.normalizeAsk(ask)), true, "the runner's copy reads it the same");
});

test("issue #1470: a To do is its cue, its options and its words, in either mode, and neither half alone", () => {
	const todo = { key: "ups", cue: "action", options: "todo", question: "Buy two batteries." };
	assert.deepEqual(worker.normalizeAsk(todo), todo);
	for (const bad of [{ ...todo, options: undefined }, { ...todo, cue: undefined }, { ...todo, cue: "input" }, { ...todo, options: "choice", choices: CHOICES }, { ...todo, question: undefined }]) assert.equal(worker.normalizeAsk(bad), null, JSON.stringify(bad));
	const forge = { kind: "github", base: "https://github.com", repo: "acme/ops" };
	const request = { todo: { steps: ["Buy 2 batteries"] } };
	assert.deepEqual(worker.normalizeAsk({ ...todo, request }, { forge }).request, request);
	assert.equal(worker.normalizeAsk({ key: "q", question: "x", request }, { forge }), null, "a plain question carries none");
});
