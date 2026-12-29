import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
	MAIN_FAILED_LINE_MAX, MAIN_FAILED_MAX, MAIN_MERGES_MAX, MAIN_RETRY_MS, MAIN_ROUNDS_KEPT, MAIN_TRIES_MAX, MAIN_VERDICT_FILE, branchMoved, buildMainCheckPrompt, freshMain, holdsBack, inTested, mainTurn,
	MAIN_PART_RESULTS, resultOf, readMainVerdict, roundUsed, suspectsOf, testBegan, testDue, testEnded, testQueued, tokenAskOf, touchesMain,
} from "../src/main-check.mjs";
import * as runner from "../../image/runner/src/main-verdict.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1581: the state of main and every step it takes, with no clock, no forge and no Valkey.
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const paths = ["src/**"];
const merge = (number, files = ["src/a.js"], at = number) => ({ number, title: `change ${number}`, by: "sam", at, sha: null, files });
const start = () => branchMoved(freshMain({ id: "main", kind: "github", repo: "acme/web" }), { branch: "main", tip: A, at: 1, files: null, paths });
const moved = (state, tip, at, merges, files = ["src/a.js"]) => branchMoved(state, { branch: "main", tip, at, files, merges, paths });
const run = (state, said, { at = 100, jobId = "main-1" } = {}) => testEnded(testBegan(testQueued(state, { jobId, sha: testDue(state, at), at }), jobId), { jobId, said, runId: "r1", at });
const FAILED = { result: "failed", what: ["Export answers 500"] };
const PASSED = { result: "passed", what: [] };

test("the first look remembers where main stands and tests nothing", () => {
	const s = start();
	assert.deepEqual([s.word, s.want, s.seen], ["untested", null, { sha: A, at: 1 }]);
	assert.equal(testDue(s, 1), null);
	assert.equal(moved(s, A, 5, [merge(1)]), s, "the same commit again changes nothing");
});

test("a merge that touches a named file asks for a test, and one that touches none does not", () => {
	const s = moved(start(), B, 5, [merge(7)]);
	assert.equal(testDue(s, 5), B);
	assert.deepEqual(s.merges.map((m) => [m.number, m.test]), [[7, "waiting"]]);
	const other = moved(start(), B, 5, [merge(8, ["docs/a.md"])], ["docs/a.md"]);
	assert.equal(testDue(other, 5), null);
	assert.deepEqual(other.merges.map((m) => [m.number, m.test]), [[8, "not-needed"]]);
	assert.equal(testDue(moved(start(), B, 5, [], null), 5), B, "what nobody could read counts as touching");
	assert.equal(touchesMain(paths, null), true);
});

test("three merges while a test runs lead to one more, of the newest commit", () => {
	let s = moved(start(), B, 5, [merge(1)]);
	s = testBegan(testQueued(s, { jobId: "main-1", sha: B, at: 6 }), "main-1");
	assert.equal(s.run.sha, B);
	const tips = ["1", "2", "3"].map((n) => n.repeat(40));
	for (const [i, tip] of tips.entries()) s = moved(s, tip, 10 + i, [merge(10 + i)]);
	assert.equal(testDue(s, 20), null, "one test at a time");
	s = testEnded(s, { jobId: "main-1", said: PASSED, runId: "r1", at: 21 });
	assert.equal(s.word, "works");
	assert.equal(s.tested.sha, B);
	assert.deepEqual(s.merges.map((m) => [m.number, m.test]), [[12, "waiting"], [11, "waiting"], [10, "waiting"], [1, "passed"]]);
	assert.equal(testDue(s, 22), tips[2]);
	s = run(s, PASSED, { at: 22, jobId: "main-2" });
	assert.equal(testDue(s, 99), null, "and no more after it");
	assert.ok(s.merges.every((m) => m.test === "passed"));
});

test("a test takes the newest commit at its pickup, and only the job that was asked for does", () => {
	let s = testQueued(moved(start(), B, 5, [merge(1)]), { jobId: "main-1", sha: B, at: 6 });
	s = moved(s, C, 7, [merge(2)]);
	assert.equal(testBegan(s, "main-other"), null);
	const began = testBegan(s, "main-1");
	assert.deepEqual([began.run.sha, began.run.covers, began.want], [C, [2, 1], null]);
	assert.equal(testBegan(began, "main-1").run.sha, C, "picked up again after a hold");
});

test("a test that says nothing is not a pass: main keeps its word and is tried again, three times at most", () => {
	let s = run(moved(start(), B, 5, [merge(1)]), FAILED);
	assert.equal(s.word, "fails");
	s = moved(s, C, 200, [merge(2)]);
	for (let n = 1; n <= MAIN_TRIES_MAX; n++) {
		const at = 1_000_000_000 * n;
		assert.equal(testDue(s, at), C, `try ${n}`);
		s = run(s, null, { at, jobId: `main-${n}` });
		assert.equal(s.word, "fails");
		assert.equal(s.tested.sha, B, "what was tested stays the commit that said something");
		if (n < MAIN_TRIES_MAX) assert.deepEqual([testDue(s, at + MAIN_RETRY_MS - 1), testDue(s, at + MAIN_RETRY_MS)], [null, C]);
	}
	assert.equal(testDue(s, Number.MAX_SAFE_INTEGER), null);
	assert.notEqual(testDue(moved(s, A, 9, [merge(3)]), 9e12), null, "a new merge asks again");
});

test("broke, still, mended, and a pass ends what a person let go", () => {
	const first = moved(start(), B, 5, [merge(1)]);
	const broke = run(first, FAILED, { at: 10 });
	assert.equal(mainTurn(first, broke), "broke");
	assert.deepEqual(suspectsOf(broke).map((m) => m.number), [1]);
	const again = run(moved({ ...broke, letGo: true }, C, 20, [merge(2)]), FAILED, { at: 21, jobId: "main-2" });
	assert.deepEqual([mainTurn(broke, again), again.letGo, again.since], ["still", true, 10]);
	assert.deepEqual(suspectsOf(again).map((m) => m.number), [2, 1]);
	const works = run(moved(again, A, 30, [merge(3)]), PASSED, { at: 31, jobId: "main-3" });
	assert.deepEqual([mainTurn(again, works), works.letGo, mainTurn(works, works)], ["mended", false, null]);
});

test("what waits: the same files while main fails, never the fix, and nothing while a test merely runs", () => {
	const main = { hold: true };
	const change = { number: 40, branch: "pi/issue-4", files: ["src/b.js"] };
	const fails = run(moved(start(), B, 5, [merge(1)]), FAILED);
	const held = (state, over = {}, m = main) => holdsBack(state, { paths, main: m }, { ...change, ...over });
	assert.equal(held(fails), true);
	assert.equal(held(fails, { files: null }), true, "files nobody could read");
	assert.equal(held(fails, { files: ["docs/x.md"] }), false);
	assert.equal(held(fails, {}, { hold: false }), false);
	assert.equal(held({ ...fails, letGo: true }), false);
	assert.equal(held({ ...fails, fix: { branch: "pi/issue-4" } }), false);
	assert.equal(held({ ...fails, fix: { branch: "pi/issue-9", pullRequest: 40 } }), false);
	assert.equal(held({ ...fails, fix: { branch: "pi/issue-9", takeOut: { branch: "pi/issue-4" } } }), false);
	assert.equal(held({ ...fails, fix: { not: "no-project" } }), true, "a fix that is none has no branch to match");
	assert.equal(held(null), false);
	const running = testBegan(testQueued(moved(start(), B, 5, [merge(1)]), { jobId: "main-1", sha: B, at: 6 }), "main-1");
	assert.equal(held(running), false);
});

test("whether a merge was in the last test: by what it covered, else by when the forge merged it", () => {
	const state = { merges: ["waiting", "not-needed", "passed", "failed", "mended"].map((word, i) => ({ number: i + 1, test: word })), tested: { seenAt: 100 } };
	assert.deepEqual([1, 2, 3, 4, 5].map((n) => inTested(state, n, 1)), [false, false, true, true, true]);
	assert.deepEqual([99, 100, 101, null].map((at) => inTested(state, 9, at)), [true, false, false, false]);
	assert.equal(inTested({ merges: [], tested: null }, 9, 1), false);
});

test("issue #1719: a round that is used up is remembered, with its pull request and what still failed, and a fix from before this has none", () => {
	const tested = { sha: "c".repeat(40), at: 50, runId: "main-1", failed: ["Paying with a saved card stays on One moment", "The receipt is empty", "A third"], more: true };
	const first = roundUsed({ number: 9, round: 1, at: 1, fault: { n: 1 }, gone: { job: null, at: 2 } }, { at: 60, number: 31, tested });
	assert.deepEqual(first.rounds, [{ n: 1, at: 60, number: 31, sha: tested.sha, runId: "main-1", failed: tested.failed.slice(0, 2), count: 3, more: true }]);
	assert.deepEqual([first.round, first.judged, first.due, "fault" in first, "gone" in first], [2, 31, 2, false, false], "the rest is as it was");
	// One that opened no pull request had no test of its own: the last test says nothing of it.
	const second = roundUsed(first, { at: 70, tested });
	assert.deepEqual(second.rounds[1], { n: 2, at: 70, number: null });
	const third = roundUsed(second, { at: 80, number: 33, tested });
	assert.deepEqual([third.question, third.rounds.map((r) => r.n)], ["rounds", [1, 2, 3]], "the question has all three beside it");
	// A person may give more rounds, and a fix an older worker wrote has no list.
	let long = { number: 9, round: 1, more: 40, at: 1 };
	for (let i = 0; i < 20; i += 1) long = roundUsed(long, { at: 100 + i, number: 100 + i, tested });
	assert.deepEqual([long.rounds.length, long.rounds.at(-1).n, long.rounds[0].n], [MAIN_ROUNDS_KEPT, 20, 20 - MAIN_ROUNDS_KEPT + 1]);
	assert.equal(roundUsed({ number: 9, round: 1, at: 1 }, { at: 5 }).rounds.length, 1);
});

test("the state stays small", () => {
	let s = start();
	for (let n = 1; n <= MAIN_MERGES_MAX + 5; n++) s = moved(s, n.toString(16).padStart(40, "0"), n, [merge(n, Array.from({ length: 400 }, (_, i) => `src/${i}`))]);
	assert.equal(s.merges.length, MAIN_MERGES_MAX);
	assert.ok(s.merges.every((m) => m.files === null && m.touches));
});

test("the runner's tool and the worker's reading hold the same bounds, and a file that is not the run's own is refused", () => {
	assert.deepEqual([runner.MAIN_FAILED_MAX, runner.MAIN_FAILED_LINE_MAX, runner.MAIN_VERDICT_FILE], [MAIN_FAILED_MAX, MAIN_FAILED_LINE_MAX, MAIN_VERDICT_FILE]);
	const dir = tempDir("main-verdict-");
	const { factories, state } = runner.createMainVerdict();
	assert.equal(factories.length, 1);
	assert.deepEqual(readMainVerdict({ dir, digest: "0".repeat(64), head: A }), { refused: "main-verdict-file-missing" });
	state.said = runner.mainVerdictOfCall({ result: "failed", what: ["Export  answers\n500 for sk-123"] });
	const digest = runner.writeMainVerdictFile({ sessionFile: join(dir, "current.jsonl"), head: A, state });
	assert.deepEqual(readMainVerdict({ dir, digest, head: A, redact: (t) => t.replace("sk-123", "[secret]") }), { result: "failed", what: ["Export answers 500 for [secret]"] });
	assert.deepEqual(readMainVerdict({ dir, digest, head: B }), { refused: "main-verdict-other-commit" });
	assert.deepEqual(readMainVerdict({ dir, digest: "0".repeat(64), head: A }), { refused: "main-verdict-file-mismatch" });
	const put = (doc) => { const text = JSON.stringify(doc); rmSync(join(dir, MAIN_VERDICT_FILE), { force: true }); writeFileSync(join(dir, MAIN_VERDICT_FILE), text); return createHash("sha256").update(text).digest("hex"); };
	for (const doc of [{ v: 1, head: A, result: "passed", what: ["x"] }, { v: 1, head: A, result: "failed", what: [] }, { v: 1, head: A, result: "maybe", what: [] }, { v: 2, head: A, result: "passed", what: [] }, { v: 1, head: A, result: "passed", what: [], more: 1 }, { v: 1, head: A, result: "failed", what: ["x".repeat(MAIN_FAILED_LINE_MAX + 1)] }, null]) {
		assert.deepEqual(readMainVerdict({ dir, digest: put(doc), head: A }), { refused: "main-verdict-file-invalid" }, JSON.stringify(doc)?.slice(0, 60));
	}
	const good = put({ v: 1, head: A, result: "passed", what: [] });
	assert.deepEqual(readMainVerdict({ dir, digest: good, head: A }), { result: "passed", what: [] });
	rmSync(join(dir, MAIN_VERDICT_FILE));
	symlinkSync("/etc/hosts", join(dir, MAIN_VERDICT_FILE));
	assert.deepEqual(readMainVerdict({ dir, digest: good, head: A }), { refused: "main-verdict-file-invalid" });
});

test("issue #1668: the words of the parts are read as they were asked, and by the runner's own words", () => {
	const dir = tempDir("main-parts-");
	const parts = [{ id: "checkout", name: "Checkout" }, { id: "exports", name: "Exports" }];
	assert.deepEqual(MAIN_PART_RESULTS, runner.MAIN_PART_RESULTS);
	const put = (doc) => { const text = JSON.stringify({ v: 1, head: A, result: "failed", what: ["x"], ...doc }); rmSync(join(dir, MAIN_VERDICT_FILE), { force: true }); writeFileSync(join(dir, MAIN_VERDICT_FILE), text); return createHash("sha256").update(text).digest("hex"); };
	const read = (doc, asked = parts) => readMainVerdict({ dir, digest: put(doc), head: A, parts: asked, redact: (t) => t.replace("sk-123", "[secret]") });
	const [broke, skipped] = [{ id: "checkout", result: "broke", what: "pay says sk-123" }, { id: "exports", result: "not-tested" }];
	assert.deepEqual(read({ parts: [broke, skipped] }).parts, [{ ...broke, what: "pay says [secret]" }, skipped]);
	for (const bad of [{}, { parts: [broke] }, { parts: [skipped, broke] }, { parts: [{ ...broke, what: undefined }, skipped] }, { parts: [{ ...broke, result: "merged" }, skipped] }, { parts: [broke, { ...skipped, what: "x" }] }, { result: "passed", what: [], parts: [broke, skipped] }]) {
		assert.deepEqual(read(bad), { refused: "main-verdict-file-invalid" }, JSON.stringify(bad));
	}
	assert.deepEqual(read({ parts: [broke, skipped] }, []), { refused: "main-verdict-file-invalid" }, "words nobody asked for");
	assert.deepEqual(resultOf(start(), { sha: A, covers: [], said: { ...PASSED, partless: true }, at: 5 }).tested.partless, true);
});

test("the prompt names the commit, asks for the word and forbids every change; the token only reads", () => {
	const text = buildMainCheckPrompt("forgejo", "smoke", { head: A, task: "Deploy to test and order something." });
	assert.match(text, new RegExp(`at commit ${A}`));
	assert.match(text, /call the `main_verdict` tool once/);
	assert.match(text, /push no branch, open no pull request or issue/);
	assert.ok(text.endsWith('Use the "smoke" skill.\n'));
	for (const bad of [["gitea", { head: A, task: "x" }], ["github", { head: "main", task: "x" }], ["github", { head: A, task: " " }]]) assert.throws(() => buildMainCheckPrompt(bad[0], "smoke", bad[1]), (e) => e.piDispatchConfig === true);
	const job = { kind: "github", repo: "acme/web" };
	assert.equal(tokenAskOf(job), job);
	assert.deepEqual(tokenAskOf({ ...job, mainCheck: { head: A } }).permissions, { contents: "read", metadata: "read" });
});

const doc = (entry) => parseTriggersDocument(JSON.stringify({ version: 25, triggers: [entry] }), "triggers.json").triggers[0];
const ON = { type: "after_merge", id: "main-works", paths: ["src/**"] };
const RUN = { kind: "github", repository: "acme/web", flow: "smoke", task: "Test it.", main: { fix: "pi:fix-main" } };

test("the triggers file: what an after_merge trigger holds, and what it refuses", () => {
	assert.deepEqual(doc({ on: ON, run: RUN }).run.main, { proof: "skill", hold: true, fix: "pi:fix-main", status: false });
	assert.deepEqual(doc({ on: ON, run: { ...RUN, main: undefined } }).run.main, { proof: "skill", hold: true, status: false });
	const checks = { kind: "forgejo", repository: "acme/web", main: { proof: "checks", status: true, hold: false } };
	assert.deepEqual(doc({ on: ON, run: checks }).run, { kind: "forgejo", repository: "acme/web", main: { proof: "checks", hold: false, status: true } });
	for (const [entry, why] of [
		[{ on: { ...ON, paths: [] }, run: RUN }, /on\.paths must list 1 to 32/],
		[{ on: { ...ON, paths: undefined }, run: RUN }, /on\.paths must list 1 to 32/],
		[{ on: { ...ON, paths: ["/etc"] }, run: RUN }, /on\.paths/],
		[{ on: { ...ON, pattern: "* * * * *" }, run: RUN }, /on\.pattern is not a field/],
		[{ on: { ...ON, id: "a.b" }, run: RUN }, /on\.id must be 1 to 64/],
		[{ on: ON, run: { ...RUN, kind: "gitlab" } }, /one of github\|forgejo/],
		[{ on: ON, run: { ...RUN, main: { proof: "luck" } } }, /proof must be one of/],
		[{ on: ON, run: { ...RUN, main: { hold: "yes" } } }, /hold must be true or false/],
		[{ on: ON, run: { ...RUN, main: { tests: 1 } } }, /tests is not a field/],
		[{ on: ON, run: { ...RUN, mergeGrant: { mode: "shadow", paths: ["src/**"] } } }, /mergeGrant/],
		[{ on: ON, run: { ...RUN, awaitInput: true } }, /awaitInput/],
		[{ on: ON, run: { ...checks, flow: "smoke" } }, /run\.flow is not available where the checks/],
		[{ on: { type: "label", any: ["a"] }, run: { kind: "github", flow: "x", main: {} } }, /run\.main is only available/],
	]) assert.throws(() => doc(entry), why, JSON.stringify(entry).slice(0, 120));
	assert.throws(() => parseTriggersDocument(JSON.stringify({ version: 25, triggers: [{ on: ON, run: RUN }, { on: { type: "cron", id: "main-works", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "a", task: "b" } }] }), "t"), /duplicate on\.id/);
	assert.throws(() => parseTriggersDocument(JSON.stringify({ version: 24, triggers: [{ on: ON, run: RUN }] }), "t"), /version/);
});
