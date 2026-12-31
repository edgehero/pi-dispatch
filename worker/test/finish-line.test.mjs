import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DONE_MEANS_FILE as RUNNER_FILE, DONE_MEANS_LINE_MAX, DONE_MEANS_MAX } from "../../image/runner/src/done-means.mjs";
import {
	ADDED_LATER, DONE_MEANS_FILE, FINISH_DRAFT_MAX, FINISH_LINE_CHARS, FINISH_LINES_MAX, FOUND_MAX, finishDigest, finishJudged, finishLinesOf, finishOf, finishText, finishTyped, finishWith,
	doneWhenPlace, issueLinesOf, makeFinishLines, proofOf, readDoneMeans, textRows, withCodeClosed, withFinishLine,
} from "../src/finish-line.mjs";
import { withCameBack } from "../src/came-back.mjs";
import { NEW_TASK_DONE_WHEN_MAX, taskWordsOf } from "../src/new-task.mjs";
import { WORK_KEPT_MS } from "../src/retention.mjs";
import { makeWorkStore, workFinishKey, workJoinedKey } from "../src/work-record.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** Issue #1568 (REQ-FINISH-LINE): the few lines that are true once a task is done, who may set them and what a review makes of them. */

const AT = Date.parse("2026-12-23T10:00:00Z");
const HEAD = "a".repeat(40);
const LINES = ["A key gets 60 exports a minute", "At the limit the answer says when to try again"];

test("the bounds are the ones beside it: New task's list fits, and pi's own are the runner's", () => {
	assert.equal(FINISH_LINES_MAX, NEW_TASK_DONE_WHEN_MAX, "New task writes the list that becomes this one");
	assert.deepEqual([FINISH_DRAFT_MAX, FINISH_LINE_CHARS, DONE_MEANS_FILE], [DONE_MEANS_MAX, DONE_MEANS_LINE_MAX, RUNNER_FILE]);
});

test("the issue's own list: under one of four names, check boxes and marks left out, a line that goes on joined, and never another heading's", () => {
	const both = `- ${LINES[0]}\n- [ ] ${LINES[1]}`;
	for (const heading of ["## Done when", "### Done means:", "**Definition of done**", "Acceptance criteria:", "## ACCEPTANCE CRITERIA ##", "Done when"]) assert.deepEqual(issueLinesOf(`Exports time out.\n\n${heading}\n\n${both}\n\n## Notes\n- not this`), LINES, heading);
	assert.deepEqual(issueLinesOf(`## Done when\r\n1. ${LINES[0]}\r\n2) ${LINES[1]}\r\n`), LINES);
	assert.deepEqual(issueLinesOf("## Done when\n- One thing\n  goes on here\n  - and nested\n- Another\n\nWords after the list."), ["One thing goes on here and nested", "Another"]);
	assert.deepEqual(issueLinesOf("## Done when\n<!-- one line each -->\n- a\n<!-- - b -->\n- a"), ["a"], "a template's comment is no line, and one said twice is one");
	assert.deepEqual(issueLinesOf("## Done when\nWhen it works.\n- a"), ["a"], "words before the first entry are passed over");
	// What somebody added later (issue #1698) has a list of its own, which takes the place of none.
	assert.equal(issueLinesOf(`Exports time out.\n\n${ADDED_LATER}\n\nAlso on a phone.\n\n## Done when\n\n- one toast shows`), null);
	assert.deepEqual(issueLinesOf(`## Done when\n- a\n\n${ADDED_LATER}\n\n## Done when\n\n- b`), ["a"]);
	for (const none of [null, undefined, "", "Done when the export works", "- a\n- b", "## Done when\n\nIt works.", "## Done when\n## Notes\n- a", "## Done whenever\n- a", `## Done when\n- ${"x".repeat(301)}`, `## Done when\n${Array.from({ length: 21 }, (_, i) => `- line ${i}`).join("\n")}`]) assert.equal(issueLinesOf(none), null, String(none).slice(0, 40));
	assert.deepEqual(issueLinesOf("## Done when\n- The key hunter2 is gone", (text) => text.replace("hunter2", "[redacted]")), ["The key [redacted] is gone"]);
});

/** Issue #1837: texts that quote a list, each with the lines that are the issue's own and the row its list stands under, or null where it has neither. */
const F = "```";
const QUOTED = [
	["a block of code", `The form says:\n\n${F}\nDone when\n- the old words\n${F}`, null, null],
	["a language behind the fence", `${F}md\n## Done when\n- the old words\n${F}\n\n## Done when\n- the new words`, ["the new words"], 5],
	["tildes", "~~~\nDone when\n- the old words\n~~~\n\nDone when\n- the new words", ["the new words"], 5],
	["a fence that is never closed", `It says:\n${F}\nDone when\n- the old words`, null, null],
	["tildes that are never closed, with a fence in them", `~~~ log\nDone when\n- the old words\n${F}\nDone when\n- and these`, null, null],
	["a line with a language in a block, which closes nothing", `${F}\n${F}js\nDone when\n- the old words\n${F}\n\nDone when\n- the new words`, ["the new words"], 6],
	["a longer fence around a shorter one", `${F}\`md\n${F}\nx\n${F}\nDone when\n- the old words\n${F}\`\nDone when\n- the new words`, ["the new words"], 7],
	["a list in a block under the real heading", `Done when\n\n${F}\n- the old words\n${F}\n\n- the new words`, ["the new words"], 0],
	["a block under a heading that has no list", `Done when\n\n${F}\n- the old words\n${F}`, null, 0],
	["a block inside an entry of another list", `1. Do this:\n\n   ${F}\n   Done when\n   - the old words\n   ${F}\n\nDone when\n- the new words`, ["the new words"], 7],
	["a block that its list's entry ends", `- Do this:\n  ${F}\n  Done when\n  - the old words\n\nDone when\n- the new words`, ["the new words"], 5],
	["a block that begins on an entry's own row", `- ${F}\n  Done when\n  - the old words\n  ${F}\n\nDone when\n- the new words`, ["the new words"], 5],
	["a comment that begins a block", `<!-- ${F} -->\nDone when\n- the new words`, ["the new words"], 1],
	["a comment that begins inside a block", `${F}\n<!--\n${F}\nDone when\n- the new words\n-->`, ["the new words"], 3],
	["marks in a sentence, which begin nothing", `${F} is \`code\` ${F}\nDone when\n- the new words`, ["the new words"], 1],
	["Windows' line ends", `${F}\r\nDone when\r\n- the old words\r\n${F}\r\nDone when\r\n- the new words`, ["the new words"], 4],
];

test("a list in a block of code or a comment is no finish line, and who writes beside the list finds the same one (issue #1837)", () => {
	for (const [what, text, lines, at] of QUOTED) {
		assert.deepEqual(issueLinesOf(text), lines, what);
		assert.equal(doneWhenPlace(text)?.at ?? null, at, what);
		assert.equal((doneWhenPlace(text)?.end ?? null) !== null, lines !== null, what);
	}
	// A block inside an entry is that entry's, and one that stands apart ends the list.
	assert.deepEqual(issueLinesOf(`Done when\n- It prints\n  ${F}\n  - ok\n  ${F}\n- It ends`), [`It prints ${F} ok ${F}`, "It ends"]);
	assert.deepEqual([issueLinesOf(`Done when\n- One\n${F}\n- x\n${F}\n- Two`), doneWhenPlace(`Done when\n- One\n${F}\n- x\n${F}\n- Two`)], [["One"], { at: 0, end: 1 }]);
	assert.equal(doneWhenPlace("Done when\n- One <!-- more\n- of it -->\n\nEnd.").end, 2, "what is written after the list stands after the comment too");
});

test("what New task and It came back add to such a text is read as its finish line, and the text is not changed", () => {
	for (const [what, text, lines] of QUOTED) {
		const own = text.replace(/\r\n/g, "\n"), { body } = taskWordsOf({ title: "A", body: text, doneWhen: "It works" });
		assert.deepEqual(issueLinesOf(body), [...(lines ?? []), "It works"], `${what}\n${body}`);
		const back = withCameBack(body, [{ ref: "github:acme/web#1", title: "It", at: AT, pr: null }], "github:acme/web");
		assert.deepEqual([issueLinesOf(back), textRows(back).rows.find((row) => row.text === "## It came back")?.code], [issueLinesOf(body), false], `${what}\n${back}`);
		for (const row of own.split("\n")) assert.ok(body.includes(row), what);
	}
	assert.equal(withCodeClosed(`a\n~~~~\nb\n`), "a\n~~~~\nb\n~~~~");
	assert.equal(withCodeClosed(`- a\n  ${F}\n  b`), `- a\n  ${F}\n  b`, "the next heading ends the entry, and the block with it");
	assert.equal(taskWordsOf({ title: "A", body: `${F}\nlog` }).body, `${F}\nlog`, "with no line of Done when nothing is added");
});

test("a run that is not on the issue works to the list the issue gave, and a text nobody reads moves nothing (issue #1837)", async () => {
	const began = finishWith(null, { lines: ["the tests pass"], by: "issue", at: AT - 1 }), said = [];
	let kept = began;
	const lines = makeFinishLines({ store: { changeFinish: async (item, by) => ({ finish: (kept = by(kept)) }) }, now: () => AT, log: (event) => said.push(event) });
	// A run on its pull request has no text of the issue, and one past the bound is read by nobody.
	for (const body of [null, undefined, "<!-- ".repeat(60_000)]) assert.deepEqual([await lines.forRun({ item: "github:acme/api#131", body }), kept === began], [{ lines: ["the tests pass"] }, true]);
	const from = Date.now();
	for (const body of ["<!-- ".repeat(50_000), "<!---->".repeat(35_000), `${"<!--\n-->".repeat(30_000)}`, `-->${"<!-- ".repeat(50_000)}`]) assert.deepEqual((await lines.forRun({ item: "github:acme/api#131", body })).lines, ["the tests pass"]);
	assert.ok(Date.now() - from < 1500, "no text holds the worker up");
	assert.deepEqual(said, []);
});

test("a task that already works to a list from a block of code keeps it, until somebody writes another (issue #1837)", async () => {
	const quoted = `The form says:\n\n${F}\nDone when\n- the old words\n${F}\n\n## Done when\n- the new words`;
	let kept = null;
	const lines = makeFinishLines({ store: { changeFinish: async (item, by) => ({ finish: (kept = by(kept)) }) }, now: () => AT });
	const run = async (body) => (await lines.forRun({ item: "github:acme/api#131", body })).lines;
	assert.deepEqual(await run(quoted), ["the new words"], "a new task takes its own list");
	const began = finishWith(null, { lines: ["the old words"], by: "issue", at: AT - 1 });
	kept = began;
	assert.deepEqual(await run(quoted), ["the old words"]);
	assert.deepEqual({ ...kept, beside: undefined }, { ...began, beside: undefined }, "what a review proved stands");
	const noted = kept;
	assert.deepEqual([await run(quoted), kept === noted, finishOf(finishText(kept)).beside], [["the old words"], true, noted.beside], "and it is noted once, and kept as it is stored");
	assert.deepEqual(await run(`${quoted}\n- and more`), ["the new words", "and more"], "an edit of the issue's own list counts");
	kept = noted;
	assert.deepEqual(await run(quoted.replace("the new words", "other words")), ["other words"]);
	kept = noted;
	assert.deepEqual(await run(quoted.replace("- the old words\n", "- the old words\n- one more\n")), ["the new words"], "that list was changed, so the issue is read again");
	kept = began;
	assert.deepEqual(await run(`${F}\nDone when\n- the old words\n${F}`), ["the old words"], "no list of its own takes none away");
	assert.deepEqual(await run(quoted), ["the new words"], "a first list of its own, written after that, counts too");
	kept = began;
	await run(quoted);
	assert.deepEqual(await run(`${F}\nDone when\n- the old words\n${F}`), ["the old words"], "taking its own list away writes none");
	kept = finishWith(null, { lines: ["the old words"], by: "pi", at: AT });
	assert.deepEqual(await run(quoted), ["the new words"], "pi's own gives way to the issue's, as ever");
});

test("a text of any shape is read in time", () => {
	for (const text of ["<!-- ".repeat(50_000), "<!---->".repeat(35_000), "- ".repeat(120_000), `${F}${" ".repeat(250_000)}x`, `<!--${"\n".repeat(250_000)}`, `${"<!--\n-->".repeat(30_000)}`, `Done when\n${"\n".repeat(200_000)}`]) {
		const from = performance.now();
		issueLinesOf(text);
		assert.ok(performance.now() - from < 2000, text.slice(0, 20));
	}
});

test("what a person types is a line for each line; an emptied box is no list, and past a bound nothing is cut", () => {
	assert.deepEqual(finishTyped(` - ${LINES[0]}\r\n\r\n* [x] ${LINES[1]}  \n- ${LINES[0]}`), { lines: LINES });
	assert.deepEqual(finishTyped(" \n\n"), { lines: [] });
	assert.deepEqual(finishTyped("One\u202e line\u200b"), { lines: ["One line"] }, "nothing invisible is kept");
	assert.match(finishTyped(`a\n${"x".repeat(301)}`).refusal, /^line 2 is longer than 300 characters$/);
	assert.match(finishTyped(Array.from({ length: 21 }, (_, i) => `l${i}`).join("\n")).refusal, /holds 21 lines; it may hold 20/);
	assert.ok(finishTyped(null).refusal);
	assert.equal(finishLinesOf("x"), null);
	assert.equal(finishLinesOf([]), null);
});

test("who sets it: a person over everything, the issue until a person did, pi where there is none; new lines were judged by nobody", () => {
	const by = (current, who, lines, at = AT) => finishWith(current, { lines, by: who, at });
	const pi = by(null, "pi", ["p"]);
	const judged = { runId: "gh-1", head: HEAD, verdict: "reject", at: AT, open: [1] };
	assert.equal(by(pi, "pi", ["q"]), pi, "the first list stands");
	const issue = by(pi, "issue", ["i"]);
	assert.deepEqual([issue.lines, issue.by], [["i"], "issue"]);
	assert.equal(by(issue, "issue", ["i"], AT + 1), issue, "the same list read again changes nothing");
	assert.deepEqual(by(issue, "issue", ["i2"]).lines, ["i2"], "an edit of the issue counts");
	const person = by({ ...issue, judged, found: [] }, "person", ["me"]);
	assert.deepEqual([person.by, person.judged], ["person", undefined]);
	assert.equal(by(person, "issue", ["i3"]), person);
	assert.equal(by(person, "pi", ["p2"]), person);
	assert.deepEqual(by({ ...issue, judged }, "person", ["i"]).judged, judged, "a person who takes the issue's list as it is keeps what the review made of it");
	const empty = by(person, "person", []);
	assert.deepEqual([empty.lines, by(empty, "pi", ["p"]).lines, by(empty, "issue", ["i"]).lines], [[], ["p"], ["i"]], "an emptied list hands the task back");
	assert.equal(by(null, "person", []), null, "an emptied box where nothing stood writes nothing");
});

test("what a review made of it is kept for the lines it judged, the newest one alone", () => {
	const current = finishWith(null, { lines: LINES, by: "issue", at: AT });
	const digest = finishDigest(current);
	const judged = { runId: "gh-1", head: HEAD, verdict: "reject", at: AT + 5, open: [2] };
	const after = finishJudged(current, { digest, judged });
	assert.deepEqual(after.judged, judged);
	assert.equal(finishJudged(after, { digest, judged: { ...judged, at: AT + 4 } }), after, "an older review");
	const changed = finishWith(after, { lines: ["x"], by: "person", at: AT + 6 });
	assert.equal(finishJudged(changed, { digest, judged: { ...judged, at: AT + 9 } }), changed, "a review of lines that no longer stand");
	assert.equal(finishJudged(null, { digest, judged }), null);
});

test("issue #1699: what proves a line is kept with its commit, goes on with the same change alone, and is judged again as it is read", () => {
	const current = finishWith(null, { lines: LINES, by: "issue", at: AT });
	const digest = finishDigest(current);
	const NEXT = "b".repeat(40), LAST = "c".repeat(40);
	const proof = [{ line: 1, how: "test", what: "limits.test.ts, 4 tests" }];
	const at = (head, over = {}) => ({ runId: "gh-1", head, verdict: "reject", at: AT + 5, open: [2], ...over });
	const first = finishJudged(current, { digest, judged: at(HEAD, { proof }) });
	assert.deepEqual(finishOf(finishText(first)).judged, at(HEAD, { proof }));
	// The same change on a later main: nobody read it again, so the proof keeps the commit it was read at, also the time after.
	const second = finishJudged(first, { digest, judged: at(NEXT), same: HEAD });
	assert.deepEqual(second.judged, at(NEXT, { proof, proofHead: HEAD }));
	assert.deepEqual(finishOf(finishText(finishJudged(second, { digest, judged: at(LAST), same: NEXT }))).judged, at(LAST, { proof, proofHead: HEAD }));
	assert.deepEqual(finishJudged(first, { digest, judged: at(NEXT), same: LAST }).judged, at(NEXT), "what another commit was proved by says nothing here");
	assert.deepEqual(finishJudged(second, { digest, judged: at(LAST, { proof }) }).judged, at(LAST, { proof }), "one that was read again has its own");
	const stored = (value) => finishOf(finishText({ ...current, judged: at(HEAD, { proof: value, proofHead: "x" }) })).judged;
	assert.deepEqual(stored(proof), at(HEAD, { proof }), "a commit that is none is left out");
	assert.deepEqual(stored([{ line: 2, how: "read", what: "x" }]), at(HEAD), "a line that is open has none");
	assert.deepEqual(stored([{ line: 1, how: "test", what: "a\u202e b\nc" }]).proof, [{ line: 1, how: "test", what: "a b c" }]);
	for (const bad of ["x", [null], [{ line: 3, how: "test", what: "x" }], [{ line: 1, how: "guess", what: "x" }], [{ line: 1, how: "test", what: " " }], [...proof, ...proof], [{ line: 1, how: "test", what: "x".repeat(700) }]]) assert.deepEqual(stored(bad), at(HEAD), JSON.stringify(bad).slice(0, 60));
	assert.equal(stored([{ line: 1, how: "test", what: "x".repeat(200) }]).proof[0].what.length, 160);
	assert.deepEqual(proofOf([{ line: 1, how: "test", what: "token s3cret here" }], 2, (text) => text.replace("s3cret", "[redacted]")), [{ line: 1, how: "test", what: "token [redacted] here" }]);
	const changed = finishWith(first, { lines: ["x"], by: "person", at: AT + 6 });
	assert.equal(changed.judged, undefined, "new lines are proved by nothing");
});

test("a stored value is judged again part by part, and a later release's is not read", () => {
	const value = { lines: LINES, by: "pi", at: AT, runId: "gh-1", judged: { runId: "gh-2", head: HEAD, verdict: "reject", at: AT, open: [2, 2, 9, 0, 1] }, found: [
		{ key: "a", line: "x", runId: "gh-2", at: AT, state: "made", ref: "github:acme/api#141" }, { key: "b", line: "y", runId: "gh-2", at: AT, state: "refused", status: 403 }, { key: "c", line: "y", runId: "gh-2", at: AT, state: "made" }, { key: "D", line: "y", runId: "gh-2", at: AT, state: "making" }, null,
	] };
	const read = finishOf(finishText(value));
	assert.deepEqual(read.judged.open, [1, 2]);
	assert.deepEqual(read.found, [{ key: "a", line: "x", runId: "gh-2", at: AT, state: "made", ref: "github:acme/api#141" }, { key: "b", line: "y", runId: "gh-2", at: AT, state: "refused", status: 403 }]);
	assert.deepEqual(finishOf(finishText({ ...value, judged: { open: [1] }, found: "x" })), { lines: LINES, by: "pi", at: AT, runId: "gh-1", found: [] });
	for (const bad of ["", "{", "[]", null, finishText({ ...value, by: "agent" }), finishText({ ...value, lines: ["a", "a"] }), finishText({ ...value, lines: "a" }), JSON.stringify({ ...value, v: 2 })]) assert.equal(finishOf(bad), null, String(bad).slice(0, 60));
	assert.equal(finishOf(finishText({ ...value, found: Array.from({ length: 30 }, (_, i) => ({ key: `k${i}`, line: "x", runId: "g", at: AT, state: "unknown" })) })).found.length, FOUND_MAX);
});

test("the prompt gets the list fenced as data, and without one not a byte changes", () => {
	assert.equal(withFinishLine("Do it.\n\n", []), "Do it.\n\n");
	const got = withFinishLine("Do it.\n\n", ["a", "``` b"]);
	assert.match(got, /^Do it\.\n\n## Done means\n/);
	assert.match(got, /````text\n1\. a\n2\. ``` b\n````\n$/);
});

test("a run's list is taken only as its signed digest says: another file, a link, too many lines or another shape is refused by name", () => {
	const dir = tempDir("done-means-");
	const path = join(dir, DONE_MEANS_FILE);
	const write = (doc) => { const text = typeof doc === "string" ? doc : `${JSON.stringify(doc)}\n`; writeFileSync(path, text); return createHash("sha256").update(text).digest("hex"); };
	assert.deepEqual(readDoneMeans({ dir, digest: "0".repeat(64) }), { refused: "done-means-file-missing" });
	assert.deepEqual(readDoneMeans({ dir, digest: write({ v: 1, lines: LINES }) }), { lines: LINES });
	assert.deepEqual(readDoneMeans({ dir, digest: write({ v: 1, lines: ["token hunter2"] }), redact: (text) => text.replace("hunter2", "[redacted]") }), { lines: ["token [redacted]"] });
	write({ v: 1, lines: ["another"] });
	assert.deepEqual(readDoneMeans({ dir, digest: "0".repeat(64) }), { refused: "done-means-file-mismatch" });
	for (const bad of ["{", { v: 2, lines: LINES }, { v: 1, lines: LINES, by: "person" }, { v: 1, lines: [] }, { v: 1, lines: Array.from({ length: 9 }, (_, i) => `l${i}`) }]) assert.deepEqual(readDoneMeans({ dir, digest: write(bad) }), { refused: "done-means-file-invalid" }, JSON.stringify(bad));
	const linked = tempDir("done-means-");
	symlinkSync(path, join(linked, DONE_MEANS_FILE));
	assert.deepEqual(readDoneMeans({ dir: linked, digest: write({ v: 1, lines: LINES }) }), { refused: "done-means-file-invalid" });
	const folder = tempDir("done-means-");
	mkdirSync(join(folder, DONE_MEANS_FILE));
	assert.deepEqual(readDoneMeans({ dir: folder, digest: "0".repeat(64) }), { refused: "done-means-file-invalid" });
});

test("a store that fails costs no run: the issue's own list is given without it, pi is not asked, and a review judges as it did", async () => {
	const logged = [];
	for (const changeFinish of [async () => ({ error: "ECONNRESET" }), async () => { throw new Error("down"); }]) {
		const lines = makeFinishLines({ store: { changeFinish }, log: (event, fields) => logged.push(`${event} ${fields.reason}`) });
		assert.deepEqual(await lines.forRun({ item: "github:acme/api#131", body: "## Done when\n- a" }), { lines: ["a"], unread: true });
		assert.deepEqual(await lines.forRun({ item: "github:acme/api#131" }), { lines: [], unread: true });
		assert.equal(await lines.drafted({ item: "github:acme/api#131", lines: ["a"] }), false);
		assert.deepEqual(await lines.forReview("github:acme/api#131"), { lines: [], digest: null, found: [] });
	}
	assert.deepEqual([...new Set(logged)], ["finish_line_unread ECONNRESET", "finish_line_unread error"]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("finish line tests REQUIRE VALKEY_TEST_URL");

test("on Valkey: two first runs that write at once leave one list, a pull request's is its issue's, a run keeps it and a page's read does not, and a newer release's is left alone", { skip: url ? false : "VALKEY_TEST_URL not set" }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	redis.on("error", () => {});
	const prefix = `work-finish-${randomBytes(6).toString("hex")}:`;
	const store = makeWorkStore({ redis, now: () => AT, prefix });
	const lines = makeFinishLines({ store, now: () => AT });
	const [issue, pull] = ["github:acme/api#131", "github:acme/api#140"];
	const key = workFinishKey(issue, prefix);
	try {
		assert.deepEqual(await lines.forRun({ item: issue, body: "Exports time out." }), { lines: [] });
		assert.equal(await redis.exists(key), 0, "a task without a list keeps nothing");
		await Promise.all([1, 2, 3].map((n) => lines.drafted({ item: issue, lines: [`from run ${n}`], runId: `gh-${n}` })));
		const { finish } = await store.finishLineOf(issue);
		assert.equal(finish.lines.length, 1);
		assert.equal(finish.runId, `gh-${finish.lines[0].at(-1)}`, "one run's list, whole");
		await redis.pexpire(key, 60_000);
		await store.finishLineOf(issue);
		assert.ok((await redis.pttl(key)) <= 60_000);
		await lines.forRun({ item: issue });
		assert.ok((await redis.pttl(key)) > WORK_KEPT_MS - 60_000);
		await store.joinPullRequest(pull, issue);
		assert.deepEqual((await lines.forRun({ item: issue, body: "## Done means\n- of the issue" })).lines, ["of the issue"]);
		const read = await lines.forReview(pull);
		assert.deepEqual([read.lines, read.found], [["of the issue"], []]);
		await store.changeFinish(pull, (current) => finishWith(current, { lines: ["a person's"], by: "person", at: AT }));
		assert.deepEqual((await lines.forRun({ item: issue, body: "## Done means\n- of the issue" })).lines, ["a person's"]);
		const later = JSON.stringify({ v: 2, lines: ["x"] });
		await redis.set(key, later);
		assert.deepEqual(await store.changeFinish(issue, () => null), { error: "newer" });
		assert.deepEqual(await lines.forRun({ item: issue }), { lines: [], unread: true });
		assert.equal(await redis.get(key), later);
		assert.deepEqual(await store.changeFinish("local:ops#1", () => null), { error: "item-invalid" });
		// Issue #1835: which one it is kept under, and what went on an issue as a comment: by its title alone, whoever found it, for as long as the rest.
		await redis.del(key);
		assert.equal((await store.changeFinish(pull, (current) => current)).item, issue);
		const title = "The export asks for a login twice";
		assert.equal(await store.joinedBefore(issue, title), null);
		await store.noteJoined(issue, title, "unknown");
		assert.equal(await store.joinedBefore(issue, title), "unknown");
		await store.noteJoined(issue, title, "said");
		assert.deepEqual([await store.joinedBefore(issue, title.toUpperCase()), await store.joinedBefore(issue, `${title} or more`), await store.joinedBefore(pull, title)], ["said", null, null]);
		const [joined] = await redis.keys(`${prefix}jn:*`);
		assert.equal(joined, workJoinedKey(issue, title, prefix));
		assert.ok(!joined.includes("export") && (await redis.pttl(joined)) > WORK_KEPT_MS - 60_000);
	} finally {
		const found = await redis.keys(`${prefix}*`);
		if (found.length) await redis.del(...found);
		await redis.quit();
	}
});
