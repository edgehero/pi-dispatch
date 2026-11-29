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
	assert.deepEqual([...worker.QUESTION_CUES], ["input", "decision", "owner-decision", "information"]);
	for (const cue of worker.QUESTION_CUES) assert.match(worker.questionCueWords(cue), /^Awaiting [a-z ]+$/);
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
