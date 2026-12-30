import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { gateSubjectOf, makeMergeGate } from "../src/merge-gate.mjs";
import { makeMergeReview, reviewPrompt } from "../src/merge-review.mjs";
import { makePersonTests, openTests, PERSON_ASKS_MAX, PERSON_TESTS_MAX, personTestsOf, personTestsText, testsForReview, testsHold, testsMerged, testsReported, testsReviewed, toAsk } from "../src/person-tests.mjs";
import { REVIEW_FINDINGS_CAPABILITY, REVIEW_FINISH_CAPABILITY, REVIEW_TESTS_CAPABILITY, reviewIdentityOf, stageReviewKey } from "../src/review-stage.mjs";
import { entriesAsWritten, parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { makeReviewedBefore, makeWorkReviewNote, makeWorkStore, reviewedItemOf, workTestsKey } from "../src/work-record.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";

// Issue #1573 (REQ-DELEGATED-MERGE, a test nobody ran): what only a person can test stays open on its task until they say it is done, and no merge
// grant merges while it is, whatever path led to the look that would.

const [A, B, C, D, E] = ["a", "b", "c", "d", "e"].map((c) => c.repeat(40));
const BUTTON = { key: "press-button", line: "Press the reset button for five seconds: the light should go green." };
const PRINT = { key: "look", line: "Look at the print." };
const ID = "0123456789abcdef";

/** The reports a review of the list as it stands has read, as `forReview` hands them over. */
const readOf = (kept) => kept.tests.filter((t) => t.report).map((t) => `${t.report.id}@${t.report.at}`);
/** A person asked at `at` for each test, on the head it was reviewed at. */
const askedAt = (kept, at) => ({ ...kept, tests: kept.tests.map((t) => ({ ...t, asks: [{ at, head: t.head }] })) });

test("a test is open until a person reports it done, stays done for that change, and is open again where a changed one is named", () => {
	const named = testsReviewed(null, { yours: [BUTTON], head: A, pr: 5, at: 1 });
	assert.deepEqual(named, { tests: [{ ...BUTTON, pr: 5, head: A, at: 1 }], reports: [] });
	const asked = askedAt(named, 1);
	// A review that says nothing of it changes nothing of it.
	assert.equal(openTests(testsReviewed(asked, { yours: [], head: B, pr: 5, at: 2 })).length, 1);
	const cannot = testsReported(asked, { id: `${ID}-1`, outcome: "cannot", note: "The unit is in the field.", askedAt: 1, at: 3 });
	assert.deepEqual(cannot.tests[0], { ...BUTTON, pr: 5, head: A, at: 1, report: { id: `${ID}-1`, outcome: "cannot", head: A, at: 3, note: "The unit is in the field." } });
	assert.deepEqual([toAsk(cannot, A), toAsk(cannot, B).asks.length], [{ asks: [], why: "reported" }, 1], "said already for this change, and asked for the next one");
	assert.equal(openTests(testsReviewed(cannot, { yours: [], head: B, pr: 5, at: 4, read: readOf(cannot) })).length, 1, "read, and still nobody did it");
	const done = testsReported(asked, { id: `${ID}-1`, outcome: "done", askedAt: 1, at: 3 });
	const read = readOf(done);
	assert.deepEqual([openTests(done), toAsk(done, A)], [[], { asks: [], why: "reported" }]);
	assert.equal(testsReported(done, { id: `${ID}-1`, outcome: "done", askedAt: 1, at: 3 }), done, "noted twice is once");
	// Named again for the same change, main brought in or not, it stays done; for another change it is open.
	assert.deepEqual(openTests(testsReviewed(done, { yours: [BUTTON], head: A, at: 4 })), []);
	const carried = testsReviewed(done, { yours: [BUTTON], head: B, was: A, at: 4 });
	assert.deepEqual([openTests(carried), carried.tests[0].report.head], [[], B]);
	assert.equal(openTests(testsReviewed(done, { yours: [BUTTON], head: C, pr: 5, at: 4, read })).length, 1);
	// A review of a changed one that read the report and names nothing leaves it done, and one that had not read it does not.
	assert.deepEqual([read, []].map((r) => openTests(testsReviewed(done, { yours: [], head: C, pr: 5, at: 4, read: r })).length), [0, 1]);
	// Read once is done for that change, whatever a slower review of the same one had read; and for the one after it, it is read again.
	const once = testsReviewed(done, { yours: [], head: C, pr: 5, at: 4, read });
	assert.deepEqual([[C, []], [D, []], [D, read]].map(([head, r]) => openTests(testsReviewed(once, { yours: [], head, pr: 5, at: 5, read: r })).length), [0, 1, 0]);
	// Its run never started, and the person says it otherwise.
	assert.equal(openTests(testsReported(done, { id: `${ID}-1`, outcome: "cannot", askedAt: 1, at: 9 })).length, 1);
	// A test nobody was asked for yet is in no report.
	const two = testsReviewed(asked, { yours: [PRINT], head: A, pr: 5, at: 2 });
	assert.deepEqual(openTests(testsReported(two, { id: `${ID}-1`, outcome: "done", askedAt: 1, at: 4 })).map((t) => t.key), ["look"]);
	// What is about security says so for as long as it is kept.
	const secret = testsReviewed(asked, { yours: [PRINT], head: A, pr: 5, at: 2, security: ["look"] });
	assert.deepEqual(personTestsOf(personTestsText(testsReviewed(secret, { yours: [PRINT], head: B, pr: 5, at: 3 }))).tests.map((t) => t.security), [undefined, true]);
});

test("two tests are one only by their line: a key used again takes nothing away", () => {
	const other = { key: BUTTON.key, line: "Print one label." };
	const kept = testsReviewed(testsReviewed(null, { yours: [BUTTON], head: A, pr: 5, at: 1 }), { yours: [other, { ...PRINT, line: BUTTON.line }], head: B, pr: 5, at: 2 });
	assert.deepEqual(openTests(kept).map((t) => t.line), [BUTTON.line, other.line]);
	const done = testsReported({ ...kept, tests: [{ ...kept.tests[0], asks: [{ at: 2, head: B }] }, kept.tests[1]] }, { id: `${ID}-1`, outcome: "done", askedAt: 2, at: 3 });
	assert.deepEqual([openTests(done).map((t) => t.line), testsHold(done, { pr: 5, head: B })], [[other.line], true]);
});

test("a report is about the change its To do asked for: one of an older ask closes nothing on a newer change", () => {
	const kept = { tests: [{ ...BUTTON, pr: 5, head: B, at: 1, asks: [{ at: 1, head: A }, { at: 7, head: B }] }], reports: [] };
	const late = testsReported(kept, { id: `${ID}-1`, outcome: "done", askedAt: 1, at: 9 });
	assert.deepEqual([openTests(late).length, late.tests[0].report.head, late.tests[0].asks], [1, A, undefined]);
	assert.deepEqual(testsForReview(late).map((t) => [t.state, t.commit]), [["done", A]], "the next review reads it, and may leave it at that");
	assert.equal(openTests(testsReviewed(late, { yours: [], head: C, pr: 5, at: 10, read: readOf(late) })).length, 0);
	assert.equal(openTests(testsReported(kept, { id: `${ID}-1`, outcome: "done", askedAt: 7, at: 9 })).length, 0);
});

test("a merged pull request takes its tests, and one an earlier pull request left open holds that one alone", () => {
	const both = testsReviewed(testsReviewed(null, { yours: [BUTTON], head: A, pr: 5, at: 1 }), { yours: [PRINT], head: B, pr: 6, at: 2 });
	assert.equal(testsMerged(both, 4), both);
	assert.deepEqual(testsMerged(both, 5).tests.map((t) => [t.key, t.past]), [["look", undefined]]);
	const merged = testsMerged(both, 6);
	assert.deepEqual([openTests(merged), testsHold(merged, { pr: 7, head: C }), testsHold(merged, { pr: 5, head: B }), testsForReview(merged, 7), testsForReview(merged, 5).length], [[], false, true, [], 1]);
	assert.equal(testsMerged(merged, 6), merged, "looked at again it is as it was");
	// A review of the new one names it: it holds the task again.
	assert.equal(testsHold(testsReviewed(merged, { yours: [BUTTON], head: C, pr: 7, at: 3 }), { pr: 7, head: C }), true);
	assert.deepEqual(testsMerged(testsMerged(both, 6), 5), { tests: [], reports: [] });
});

test(`a person is asked ${PERSON_ASKS_MAX} times on one task and not again, and the test stays open`, () => {
	let kept = null;
	const heads = [A, B, C, D];
	const asks = heads.map((head, i) => {
		kept = testsReviewed(kept, { yours: [BUTTON], head, pr: 5, at: i * 10 });
		const got = toAsk(kept, head);
		// Reviewed twice before anybody reports it, it is still one ask.
		assert.deepEqual(toAsk(testsReviewed(kept, { yours: [BUTTON], head: E, pr: 5, at: i * 10 + 1 }), E).why, got.why);
		kept = testsReported(askedAt(kept, i * 10), { id: `${ID}-${i + 1}`, outcome: "done", askedAt: i * 10, at: i * 10 + 5 });
		return got.why ?? got.asks.length;
	});
	assert.deepEqual(asks, [1, 1, 1, "limit"]);
	assert.equal(openTests(testsReviewed(kept, { yours: [BUTTON], head: E, at: 90 })).length, 1);
});

test("the kept value says nothing done without a report, and that it is not whole where a part is damaged or did not fit", () => {
	const kept = { tests: [{ ...BUTTON, pr: 5, head: A, at: 1, asks: [{ at: 1, head: A }] }], reports: [`${ID}-1`] };
	assert.deepEqual(personTestsOf(personTestsText(kept)), kept);
	assert.deepEqual([null, ""].map(personTestsOf), [null, null]);
	for (const raw of ["{", "[]", JSON.stringify({ v: 1 }), JSON.stringify({ v: 0, tests: [] })]) assert.deepEqual(personTestsOf(raw), { tests: [], reports: [], lost: true }, raw);
	assert.deepEqual(personTestsOf(JSON.stringify({ v: 1, tests: [{ ...kept.tests[0], done: A }], reports: ["x"] })), { tests: kept.tests, reports: [] });
	const damaged = personTestsOf(JSON.stringify({ v: 1, tests: [{ ...kept.tests[0], line: "" }] }));
	assert.deepEqual([damaged, testsHold(damaged, { pr: 5, head: A })], [{ tests: [], reports: [], lost: true }, null]);
	// It stays so, whatever is kept, reported and merged after it.
	const after = testsMerged(testsReported(askedAt(testsReviewed(damaged, { yours: [PRINT], head: B, pr: 5, at: 2 }), 2), { id: `${ID}-1`, outcome: "done", askedAt: 2, at: 3 }), 5);
	assert.deepEqual([personTestsOf(personTestsText(after)), testsHold(after, { pr: 6, head: B })], [{ tests: [], reports: [`${ID}-1`], lost: true }, null]);
	const many = Array.from({ length: PERSON_TESTS_MAX }, (_, i) => ({ key: `k${i}`, line: `Test ${i}`, pr: 5, head: A, at: i, ...(i === 7 && { done: A, report: { id: `${ID}-1`, outcome: "done", head: A, at: 8 } }) }));
	assert.equal(personTestsOf(personTestsText({ tests: many, reports: [] })).lost, undefined);
	const next = testsReviewed({ tests: many, reports: [] }, { yours: [BUTTON], head: A, at: 99 });
	assert.deepEqual([next.tests.length, next.tests.some((t) => t.key === "k7"), next.tests[0].key, next.lost], [PERSON_TESTS_MAX, false, "k0", true]);
});

/** The same numbers every time for one `seed`, so a sequence that fails can be run again. */
function numbers(seed) {
	let a = seed;
	return (n) => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) % n;
	};
}

/**
 * One task through `steps` random steps: reviews that start and end in any order, reports, new changes, changes that only brought the default branch in, an
 * old one pushed back, merges, reads and writes that fail and entries that are damaged. Beside it a log of what happened, and the rule judged over that log
 * alone: `yes` where every test ever named is known, and each was reported done on this change, or in a report that a review of this change had read, with
 * no review of another change naming it after. The gate may say yes only there. A `calm` task, where nothing fails and every head is a change of its own, gets
 * that yes too once its change was reviewed last: which of two heads are one change is known only from the review that took a verdict over.
 */
async function randomTask(seed, steps, seen) {
	const pick = numbers(seed);
	const LINES = ["Press the button.", "Print a label.", "Listen to it."];
	const fail = { read: false, write: false, mark: false };
	const kept = { raw: null, mark: undefined };
	const store = {
		aliasOf: async () => null,
		read: async () => ({ record: { personTests: kept.mark } }),
		testsLost: async () => { if (fail.mark) return false; kept.mark = "lost"; return true; },
		changeTests: async (_item, by) => {
			const current = personTestsOf(kept.raw);
			const next = by(current);
			if (next === current) return fail.read ? { error: "valkey" } : { tests: current };
			if (fail.write) return { error: "contended" };
			kept.raw = personTestsText(next);
			return { tests: personTestsOf(kept.raw), wrote: true };
		},
	};
	const tests = makePersonTests({ store, itemOf: () => "github:acme/web#12" });
	let at = 0, pr = 5, change = 0, lost = false, todo = null, asked = 0;
	const heads = [{ sha: A, change: 0 }];
	const newHead = (of) => { const head = { sha: `${heads.length}`.padStart(40, "0"), change: of, pr }; heads.push(head); return head; };
	let head = heads[0];
	head.pr = pr;
	const [running, named, reports, reviews] = [[], [], [], []];
	let last = null;
	const holds = (line, on) => {
		const names = named.filter((n) => n.line === line && !(n.merged < on.pr));
		if (names.length === 0) return true;
		const report = reports.findLast((r) => r.lines.includes(line));
		if (report?.outcome !== "done" || names.some((n) => n.at > report.at && n.change !== report.change)) return false;
		return report.change === on.change || reviews.some((r) => r.change === on.change && r.read.includes(`${report.id}@${report.said}`));
	};
	const settle = async (review) => {
		at += 1;
		const yours = review.names.map((line) => ({ key: `k${pick(2)}`, line }));
		const may = pick(4) > 0;
		const got = await tests.reviewed({ subject: {}, pullRequest: review.head.pr, head: review.head.sha, at, yours, may, was: review.was, read: review.read });
		if (got === null) return;
		if (fail.write) { lost ||= yours.length > 0; return; }
		reviews.push({ change: review.head.change, read: review.read });
		for (const { line } of yours) named.push({ line, change: review.head.change, pr: review.head.pr, at });
		last = review;
		// The To do that stands is asked for again, or is not where the forge did not answer.
		if (got.asks.length > 0 && pick(5) > 0) todo = { at, change: review.head.change, lines: got.asks.map((t) => t.line), n: todo?.n ?? (asked += 1) };
	};
	for (let i = 0; i < steps; i++) {
		at += 1;
		for (const what of Object.keys(fail)) fail[what] = !seen.calm && pick(12) === 0;
		const step = pick(20);
		if (step < 5) {
			const { read } = await tests.forReview("github:acme/web#12", pr);
			running.push({ head, read, was: null, names: LINES.filter(() => pick(5) === 0) });
		} else if (step < 11 && running.length > 0) await settle(running.splice(pick(running.length), 1)[0]);
		else if (step < 14 && todo !== null) {
			const report = { ...todo, id: `${ID}-${todo.n}`, outcome: pick(4) > 0 ? "done" : "cannot", said: at };
			const told = await tests.reported({ id: ID.repeat(4), generation: todo.n, target: {}, asker: { review: true }, askedAt: todo.at, answer: { report: { outcome: report.outcome }, at } });
			if (told) { reports.push({ ...report, at }); todo = null; }
		} else if (step === 14) head = newHead(change = heads.length);
		else if (step === 15 && !seen.calm && last !== null && last.head.pr === pr) {
			// Only the default branch came in: the verdict before it is taken over with what it named, and nothing is read.
			head = newHead(last.head.change);
			await settle({ head, read: [], was: last.head.sha, names: last.names });
		} else if (step === 16 && !seen.calm) { const old = heads[pick(heads.length)]; if (old.pr === pr) head = old; }
		else if (step === 17 && pick(3) === 0) {
			if ((await tests.merged("github:acme/web#12", pr)) !== null) {
				for (const n of named) if (n.merged === undefined && !named.some((o) => o.line === n.line && o.pr > pr)) n.merged = pr;
				pr += 1;
				head = newHead(change = heads.length);
			}
		} else if (step === 18 && !seen.calm && pick(4) === 0 && kept.raw !== null) {
			const value = JSON.parse(kept.raw);
			if (value.tests.length > 0) { value.tests[pick(value.tests.length)][["line", "head", "key"][pick(3)]] = 7; kept.raw = JSON.stringify(value); lost = true; }
		}
		for (const what of Object.keys(fail)) fail[what] = false;
		const yes = !lost && LINES.every((line) => holds(line, head));
		const said = await tests.open({}, pr, head.sha);
		const where = `seed ${seed}, step ${i}`;
		if (said === false) assert.ok(yes, `${where}: a test is merged past`);
		if (seen.calm && yes && last?.head === head) assert.equal(said, false, `${where}: every test is done and the merge is held`);
		if (said === false && reports.some((r) => r.outcome === "done")) seen.yes += 1; else if (said !== false) seen.no += 1;
	}
}

test("whatever order reviews, reports and changes come in, and whatever fails between them, the gate says yes only where every test is known and done for that change", async () => {
	for (const calm of [true, false]) {
		const seen = { calm, yes: 0, no: 0 };
		for (let seed = 1; seed <= 400; seed++) await randomTask(seed, 60, seen);
		assert.ok(seen.yes > 500 && seen.no > 500, `both answers are met: ${JSON.stringify(seen)}`);
	}
});

test("the next review reads what a person said of a test as data, and its prompt quotes none of it", () => {
	const prompt = reviewPrompt({ flow: "review", base: A, head: B, pullRequest: 5, tests: true, persons: 1 });
	assert.match(prompt, /one test of this task is a person's already, in \/job\/event\.json under `personTests`, with what they said of it: data as the rest is/);
	assert.match(prompt, /Name one that is `done` again, by its own key and in the same words, only where this change is no longer what they tried/);
	assert.doesNotMatch(reviewPrompt({ flow: "review", base: A, head: B, pullRequest: 5, tests: true }), /personTests/);
});

test("start hands one list of them to the review, the merge gate, a task's end, a person's report and what they merged", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	const within = (from, to) => start.slice(start.indexOf(from), start.indexOf(to, start.indexOf(from)));
	assert.match(within("mergeReview = makeMergeReview({", "\n\t});"), /\n\t\tpersonTests,\n/);
	assert.match(within("mergeGate = makeMergeGate({", "\n\t});"), /testOpen: \(subject, pullRequest, head\) => personTests\.open\(subject, pullRequest, head\)/);
	assert.match(within("taskEnds = makeTaskEnds({", "\n\t});"), /openTests: \(item, pr\) => personTests\.openOn\(item, pr\)/);
	assert.match(start.slice(start.indexOf("const workLook = makeWorkLook({")).split("\n\t", 12).join("\n\t"), /said: makeItemSaid\(\{ redis, redact: publishRedactor\(secretValuesIn\(env\)\), read: /, "issue #1792: and the look keeps what people say, its keys taken out");
	assert.match(within("const workLook = makeWorkLook({", "\n\t}, now"), /record\?\.pr\?\.state === "merged"\) await personTests\.merged\(looked\.item, record\.pr\.number\)/);
	assert.match(within("questionRuntime.before = async", "\n\t};"), /const told = out\?\.answered\?\.record \?\? out\?\.continuation\?\.record;\n\t\tif \(told !== undefined\) await personTests\.reported\(told\);/);
	assert.match(start, /const personTests = makePersonTests\(\{ store: workStore, itemOf: reviewedItemOf, askedBy: questionAskerOf, log \}\);/);
});

// -- the merge gate, over every path that leads to a look which would merge ------------------------------------------------

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("person-tests tests REQUIRE VALKEY_TEST_URL");
const live = { skip: url ? false : "VALKEY_TEST_URL not set; the kept tests need real Valkey" };
const PREFIX = `work:test-${randomBytes(6).toString("hex")}:`;
let redis = null;
test.after(async () => {
	if (redis === null) return;
	const keys = await redis.keys(`${PREFIX}*`);
	if (keys.length > 0) await redis.del(...keys);
	await redis.quit();
});
async function valkey() {
	if (redis === null) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const at = new URL(url);
		at.pathname = "/0";
		redis = makeRedisClient(at.toString());
		redis.on("error", () => {});
	}
	return redis;
}

const REVIEW = { flow: "review" };
const IMAGE = ["mergeReview", REVIEW_FINDINGS_CAPABILITY, REVIEW_FINISH_CAPABILITY, REVIEW_TESTS_CAPABILITY];
const TRIGGER = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", mergeGrant: { mode: "merge", from: ["label"], paths: ["**"], maxFiles: 10, maxLines: 300, review: REVIEW } } };

/** One task under a merge grant: the real review, the real gate and the real store, around a forge that merges what it is asked to. */
async function world({ grantReview = true, asks = async () => true } = {}) {
	const entry = grantReview ? TRIGGER : { ...TRIGGER, run: { ...TRIGGER.run, mergeGrant: { ...TRIGGER.run.mergeGrant, review: undefined } } };
	const triggersPath = join(tempDir("pi-person-tests-"), "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [entry] }));
	const [{ run }] = entriesAsWritten(parseTriggers(JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [TRIGGER] }), "t"));
	const repo = `acme/web-${randomBytes(4).toString("hex")}`;
	const item = `github:${repo}#12`;
	let at = 1_000;
	const work = makeWorkStore({ redis: await valkey(), now: () => at, prefix: PREFIX });
	// What Valkey does not take, by the store's own method: `w.fails.testsLost` and `w.fails.changeTests` (the writes of it alone).
	const fails = {};
	const failing = { ...work, testsLost: async (of) => (fails.testsLost ? false : work.testsLost(of)), changeTests: async (of, by, options) => {
		let writes = false;
		const got = await work.changeTests(of, (current) => { const next = by(current); writes = next !== current; return fails.changeTests ? current : next; }, options);
		return fails.changeTests && writes ? { error: "contended" } : got;
	} };
	const personTests = makePersonTests({ store: failing, itemOf: reviewedItemOf });
	const reviews = new Map();
	const w = { item, work, fails, personTests, merges: [], asked: [], events: [], head: A, lines: [] };
	const store = {
		reviewOf: async (key) => reviews.get(key) ?? null, setReview: async ({ runId, review }) => !reviews.has(runId) && (reviews.set(runId, review), true), markReviewMissed: async () => 0,
		...barStandIn(), record: async () => true, decisionOf: async () => null, agreement: async () => {},
	};
	const review = makeMergeReview({
		triggersPath, store, now: () => (at += 1), enqueueStep: async () => {}, mint: async () => "tok", materialize: async () => ({ written: [] }), personTests,
		// A git to whom every later head is the one before it with the default branch brought in.
		git: async (_cwd, args) => (args.some((a) => ["rev-parse", "merge-tree"].includes(a)) ? `${D}\n` : ""),
		finishOn: async () => ({ lines: w.lines, digest: null, found: [] }),
		reviewedBefore: async (of) => (w.same === true ? makeReviewedBefore({ store: work })(of) : []),
		onReview: makeWorkReviewNote({ store: work }), onYours: async (seen) => (w.askedAt = seen.at, w.said = seen.verdict, w.asked.push(seen.yours.map((y) => y.key)), asks()),
	});
	const gate = makeMergeGate({
		triggersPath, store, now: () => at, selfId: () => 42, enqueue: async () => {}, enqueueReview: async () => { throw new Error("the review is run by hand here"); },
		testOpen: (subject, pullRequest, head) => personTests.open(subject, pullRequest, head),
		reads: async () => ({ request: null, token: "t" }), mergeAccess: async () => ({ request: null }), merge: async ({ head }) => (w.merges.push(head), { merged: true, mergeCommit: E }),
		read: {
			issueAuthorCanWrite: async () => true, defaultBranchOf: async () => "main", findJobPullRequest: async () => ({ number: 5, head: w.head, base: "main", authorId: 42, draft: false }),
			branchRequirementsOf: async () => ({ approvals: 1, dismissStale: true, lastPush: false, checks: ["test"] }), classicProtectionOf: async () => ({ approvals: 0, dismissStale: false, lastPush: false, checks: null }), mergeBaseOf: async () => E,
			readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "src/a.mjs" }], lines: 4 }), checksStateOf: async () => ({ state: "passed", names: ["test"] }), pullRequestStateOf: async () => null,
		},
	});
	const subject = (runId) => ({ ...gateSubjectOf({ data: { kind: "github", repo, flow: "fix", target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } } }, { jobId: runId, outcome: "completed", endedAt: new Date(at).toISOString(), loaded: { runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } } }), head: w.head, pin: "push" });
	/** What a review of the head now standing says, `findings` as the image's tool writes them. */
	w.review = async (...args) => (await w.start(...args))();
	/** The same review begun and not yet judged: what it answers ends it. */
	w.start = async (runId, verdict, findings = [], { stage = false } = {}) => {
		const ref = { subject: { ...subject(runId), reviewKey: stageReviewKey("github", repo, w.head, reviewIdentityOf(REVIEW, run)), ...(stage && { stage: true }) }, head: w.head, base: E, pullRequest: 5 };
		const jobDir = tempDir("pi-person-tests-job-");
		const job = { kind: "local", purpose: "merge-review", flow: "review", mergeReview: ref };
		const prepared = await review.prepare(job, { jobDir, capabilities: IMAGE });
		if (prepared.outcome === "policy") return () => prepared.reason;
		w.events.push(JSON.parse(readFileSync(join(jobDir, "event.json"), "utf8")));
		mkdirSync(prepared.outboxDir, { recursive: true });
		writeFileSync(join(prepared.outboxDir, "merge-verdict.json"), JSON.stringify({ v: 4, head: w.head, verdict, findings }));
		return async () => (await review.collect({ job, prepared, completed: true })).verdict;
	};
	w.look = async (runId) => gate.check(subject(runId));
	w.report = async (outcome, note = "", generation = 1) => {
		at += 10;
		assert.equal(await personTests.reported({ id: ID.repeat(4), generation, kind: "github", repo, target: { type: "issue", number: 12 }, asker: { flow: "fix", review: true }, askedAt: w.askedAt, answer: { report: { outcome }, text: note, at } }), true);
	};
	return w;
}

const TEST = { ...BUTTON, test: "person" };
const FINDING = { key: "cursor", line: "The cursor is lost." };
const LEFT = { outcome: "left", reason: "test-open" };

/** Each path from a review that named a test to a look whose head is approved and whose every other condition holds. */
const PATHS = {
	"a last round, judged by what it was sent for": async (w) => { await w.review("r1", "reject", [FINDING, TEST]); w.head = B; w.lines = ["Fixed: The cursor is lost."]; await w.review("r2", "approve"); return "r2"; },
	"Make it smaller": async (w) => { await w.review("r1", "reject", [FINDING, TEST]); w.head = B; w.lines = ["Fixed: The cursor is lost."]; await w.review("r2", "approve", [{ ...PRINT, holds: "outside" }]); return "r2"; },
	"a person's own finish line": async (w) => { await w.review("r1", "reject", [FINDING, TEST]); w.head = B; w.lines = ["The export opens in Excel"]; await w.review("r2", "approve"); return "r2"; },
	"follow-ups off or in shadow, and somebody pushed": async (w) => { await w.review("r1", "reject", [FINDING, TEST]); w.head = B; await w.review("r2", "approve"); return "r2"; },
	"the rounds used, each for something else": async (w) => {
		for (const [i, head] of [A, B, C].entries()) { w.head = head; await w.review(`r${i}`, "reject", [{ key: `k${i}`, line: `Round ${i}` }, ...(i === 0 ? [TEST] : [])]); }
		w.head = D;
		await w.review("r4", "approve");
		return "r4";
	},
	"a verdict taken over because only main came in": async (w) => { await w.review("r1", "reject", [FINDING, TEST]); w.head = B; await w.review("r2", "approve"); w.head = C; w.same = true; assert.equal(await w.review("r3", "approve"), "merge-review-same-change"); return "r3"; },
	"the label put on again, and nothing pushed": async (w) => { await w.review("r1", "reject", [FINDING, TEST]); w.head = B; await w.review("r2", "approve"); return "r9"; },
	"a person who was asked and could not do it": async (w) => { await w.review("r1", "reject", [TEST]); await w.report("cannot", "The unit is in the field."); w.head = B; await w.review("r2", "approve"); return "r2"; },
};

test("while a person's test is open no merge grant merges the task, whatever path led there, and once it is done the grant decides as before", live, async () => {
	for (const [what, path] of Object.entries(PATHS)) {
		const w = await world();
		const run = await path(w);
		assert.deepEqual([await w.look(run), w.merges], [LEFT, []], what);
		assert.deepEqual(w.asked.at(-1), ["press-button"], `${what}: a person is asked, as nothing goes back to pi`);
		await w.report("done", "It went green.", 2);
		assert.deepEqual([await w.look(run), w.merges], [{ outcome: "merged", reason: null }, [w.head]], what);
	}
	// A grant with no review of its own, beside an automation whose review named one.
	const beside = await world({ grantReview: false });
	await beside.review("r1", "reject", [TEST], { stage: true });
	assert.deepEqual([await beside.look("r1"), beside.merges], [LEFT, []]);
	// One about security is marked as it is kept, so that no issue is ever made of it.
	const secret = await world();
	secret.lines = ["It exports"];
	await secret.review("r1", "reject", [{ ...TEST, holds: "security" }, { ...PRINT, test: "person", holds: "1" }]);
	assert.deepEqual(await secret.personTests.openOn(secret.item), [{ ...BUTTON, security: true }, PRINT]);
	// And the same task with no test on it.
	const plain = await world();
	await plain.review("r1", "approve");
	assert.deepEqual([await plain.look("r1"), plain.merges, plain.asked], [{ outcome: "merged", reason: null }, [A], []]);
});

test("a list that does not answer, that a newer release wrote or that is gone beside a verdict which named a test merges nothing", live, async () => {
	const w = await world();
	await w.review("r1", "reject", [FINDING, TEST]);
	w.head = B;
	await w.review("r2", "approve");
	const key = workTestsKey(w.item, PREFIX);
	const kept = await redis.get(key);
	for (const [what, raw] of [["gone", null], ["a newer release's", JSON.stringify({ v: 2 })], ["not a list", "{"]]) {
		if (raw === null) await redis.del(key); else await redis.set(key, raw);
		assert.deepEqual([await w.look("r2"), w.merges], [{ outcome: "left", reason: "unknown" }, []], what);
	}
	await redis.set(key, kept);
	assert.deepEqual(await w.look("r2"), LEFT);
	assert.ok(await redis.pttl(key) > 0, "kept as long as the record, from the last look");
	// Merged by a person, it is over: a later run of the task starts with nothing open.
	await w.personTests.merged(w.item, 5);
	assert.deepEqual(await w.look("r2"), { outcome: "merged", reason: null });
});

test("what a person said reaches the next review, the same change is not asked about twice, and a changed one a few times at most", live, async () => {
	const w = await world();
	await w.review("r1", "reject", [TEST]);
	assert.deepEqual([w.asked, w.events[0].personTests], [[["press-button"]], undefined]);
	await w.report("done", "It went green.");
	// Only the default branch came in: the verdict is taken over, and nobody is asked again.
	w.head = B;
	w.same = true;
	assert.equal(await w.review("r2", "reject"), "merge-review-same-change");
	w.same = false;
	const said = async () => { const v = (await w.work.read(w.item)).record.verdicts.at(-1); return [v.yours, v.asked, v.unasked]; };
	assert.deepEqual([w.asked.length, await said()], [1, [1, false, "reported"]]);
	// The change moved on: the review reads the report, and may ask for it again.
	for (const [i, head] of [C, D, E].entries()) {
		w.head = head;
		await w.review(`s${i}`, "reject", [TEST]);
		assert.deepEqual(w.events.at(-1).personTests.map((t) => [t.key, t.test, t.state, t.said]), [["press-button", BUTTON.line, "done", i === 0 ? "It went green." : "Again."]]);
		if (i < 2) { assert.equal(w.asked.length, 2 + i); await w.report("done", "Again.", 2 + i); }
	}
	assert.deepEqual([w.asked.length, await said()], [PERSON_ASKS_MAX, [1, false, "limit"]]);
	assert.deepEqual([await w.look("s2"), w.merges], [{ outcome: "left", reason: "review-rejected" }, []]);
	// A To do that could not be left says so by no word of its own.
	const none = await world({ asks: async () => false });
	await none.review("r1", "reject", [TEST]);
	assert.deepEqual((await none.work.read(none.item)).record.verdicts.at(-1).unasked, undefined);
});

test("what was open on a pull request is open on the issue it turns out to be for", live, async () => {
	const w = await world();
	const pull = w.item.replace("#12", "#5");
	await w.work.changeTests(pull, () => testsReviewed(null, { yours: [BUTTON], head: A, pr: 5, at: 1 }));
	await w.work.changeTests(w.item, () => testsReviewed(null, { yours: [PRINT], head: A, pr: 5, at: 1 }));
	await w.work.joinPullRequest(pull, w.item);
	await w.work.foldPullRequest(pull, w.item, "github");
	assert.deepEqual((await w.personTests.openOn(w.item)).map((t) => t.key), ["look", "press-button"]);
	assert.equal(await redis.exists(workTestsKey(pull, PREFIX)), 0);
});

test("a test is one by its line: a review that uses its key for another leaves both to a person", live, async () => {
	const w = await world();
	const [label, button] = ["Print one label.", "Press the reset button."].map((line) => ({ key: "manual-test", line, test: "person" }));
	await w.review("r1", "reject", [FINDING, label]);
	w.head = B;
	await w.review("r2", "reject", [button]);
	assert.deepEqual((await w.personTests.openOn(w.item)).map((t) => t.line), [label.line, button.line]);
	await w.report("done", "Both are fine.");
	w.head = C;
	await w.review("r3", "approve");
	assert.deepEqual(w.events.at(-1).personTests.map((t) => [t.test, t.state]), [[label.line, "done"], [button.line, "done"]]);
	assert.deepEqual(await w.look("r3"), { outcome: "merged", reason: null }, "the To do asked for both");
});

test("a report that the review of a changed head had not read closes nothing there: the test is asked for again", live, async () => {
	const w = await world();
	await w.review("r1", "reject", [TEST]);
	w.head = B;
	const slow = await w.start("r2", "approve");
	assert.equal(w.events.at(-1).personTests[0].state, "open");
	await w.report("done", "It went green.");
	assert.equal(await slow(), "approve");
	assert.deepEqual([await w.look("r2"), w.merges, w.asked.length, w.said], [LEFT, [], 2, "approve"]);
	await w.report("done", "Still green.", 2);
	assert.deepEqual([await w.look("r2"), w.merges], [{ outcome: "merged", reason: null }, [B]]);
	// A head no review saw is not the one it was done for, also for a grant that asks for no review of its own.
	w.head = C;
	assert.deepEqual(await (await w.personTests.open({ type: "label", kind: "github", repo: w.item.slice(7, -3), target: { type: "issue", number: 12 } }, 5, C)), null);
});

test("a test that could not be written is not known from then on, and a review that cannot say even that is not finished", live, async () => {
	const w = await world();
	await w.review("r1", "reject", [TEST]);
	w.head = B;
	w.fails.changeTests = true;
	assert.equal(await w.review("r2", "reject", [FINDING, { ...PRINT, test: "person" }]), "reject");
	assert.equal(w.asked.length, 1, "nobody is asked for what no report could close");
	w.fails.changeTests = false;
	await w.report("done", "It went green.");
	w.head = C;
	await w.review("r3", "approve");
	assert.deepEqual([await w.look("r3"), w.merges], [{ outcome: "left", reason: "unknown" }, []]);
	assert.equal((await w.work.read(w.item)).record.personTests, "lost");
	const none = await world();
	none.fails.changeTests = true;
	none.fails.testsLost = true;
	assert.equal(await none.review("r1", "reject", [TEST]), null);
	assert.deepEqual([(await none.work.read(none.item)).record.verdicts.map((v) => [v.verdict, v.reason]), none.asked], [[[null, "not-completed"]], []]);
	assert.deepEqual(await none.look("r1"), { outcome: "left", reason: "review-missing" });
	// One damaged entry among good ones is a test nobody can name.
	const damaged = await world();
	await damaged.review("r1", "reject", [TEST, { ...PRINT, test: "person" }]);
	await damaged.report("done");
	const key = workTestsKey(damaged.item, PREFIX);
	const value = JSON.parse(await redis.get(key));
	value.tests[1].line = 4;
	await redis.set(key, JSON.stringify(value));
	damaged.head = B;
	await damaged.review("r2", "approve");
	assert.deepEqual([await damaged.look("r2"), damaged.merges], [{ outcome: "left", reason: "unknown" }, []]);
});

test("a list that is gone is noticed after any number of reviews since, and one still on the pull request counts for its issue", live, async () => {
	const w = await world();
	await w.review("r1", "reject", [FINDING, TEST]);
	await redis.del(workTestsKey(w.item, PREFIX));
	for (let i = 0; i < 7; i++) { w.head = `${i}`.repeat(40); await w.review(`s${i}`, "approve"); }
	assert.equal((await w.work.read(w.item)).record.verdicts.some((v) => v.yours), false);
	assert.deepEqual(await w.look("s6"), { outcome: "left", reason: "unknown" });
	const moved = await world();
	await moved.review("r1", "approve");
	const pull = moved.item.replace("#12", "#5");
	await moved.work.changeTests(pull, () => testsReviewed(null, { yours: [BUTTON], head: A, pr: 5, at: 1 }));
	await moved.work.joinPullRequest(pull, moved.item);
	assert.deepEqual(await moved.look("r1"), LEFT, "joined, and not moved yet");
	await moved.work.foldPullRequest(pull, moved.item, "github");
	assert.deepEqual(await moved.look("r1"), LEFT);
	// A later release's list is left where it is, and is not known.
	const newer = await world();
	await newer.review("r1", "approve");
	const theirs = newer.item.replace("#12", "#5");
	await redis.set(workTestsKey(theirs, PREFIX), JSON.stringify({ v: 2, tests: [] }));
	await newer.work.joinPullRequest(theirs, newer.item);
	await newer.work.foldPullRequest(theirs, newer.item, "github");
	assert.deepEqual([JSON.parse(await redis.get(workTestsKey(theirs, PREFIX))).v, await newer.look("r1")], [2, { outcome: "left", reason: "unknown" }]);
	// And what its record says of a lost one goes along.
	const lost = await world();
	await lost.review("r1", "approve");
	const own = lost.item.replace("#12", "#5");
	assert.equal(await lost.work.testsLost(own), true);
	assert.deepEqual(await lost.look("r1"), { outcome: "left", reason: "unknown" });
	await lost.work.joinPullRequest(own, lost.item);
	await lost.work.foldPullRequest(own, lost.item, "github");
	assert.deepEqual([(await lost.work.read(lost.item)).record.personTests, await lost.look("r1")], ["lost", { outcome: "left", reason: "unknown" }]);
});
