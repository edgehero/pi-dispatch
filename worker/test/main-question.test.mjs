import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { queueKey } from "../src/bullmq-internals.mjs";
import { councilRequestOf } from "../src/council-request.mjs";
import { makeMainAsk, makeMainFixes } from "../src/main-check-fix.mjs";
import { openedNeedOf } from "../src/needs-person-events.mjs";
import { runJob } from "../src/processor.mjs";
import { makeQuestionStore, publicQuestion, QUESTION_CHECK_INTERVAL_MS } from "../src/question-record.mjs";
import { makeCheckQuestionPolicy, makeQuestionRuntime, questionContinuationJobId } from "../src/question-runtime.mjs";
import { questionTextValid } from "../src/question-contract.mjs";
import { parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";

// Issue #1581: after three rounds a person is asked on the task that fixes main, and what they choose is done without a run where none is needed.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the question about main REQUIRES VALKEY_TEST_URL");
const PREFIX = `run:question-test-${randomBytes(6).toString("hex")}:`;
let redis;
const jobs = [];
test.after(async () => {
	if (!redis) return;
	const keys = [...await redis.keys(`${PREFIX}*`), ...jobs];
	if (keys.length > 0) await redis.del(...keys);
	await redis.quit();
});

test("the question stands on the task, its words are said there, and its answer reaches the look at main before any run", { skip: url ? false : "VALKEY_TEST_URL not set" }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	redis = makeRedisClient(url);
	redis.on("error", () => {});
	const repo = `org/main-${randomBytes(6).toString("hex")}`;
	const FIXER = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", provider: "openai", model: "gpt-x" } };
	const MAIN = { on: { type: "after_merge", id: "works", paths: ["src/**"] }, run: { kind: "github", repository: repo, flow: "smoke", task: "Test it.", main: { fix: "pi:fix" } } };
	const file = JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [FIXER, MAIN] });
	let at = Date.parse("2026-12-23T10:00:00Z");
	const store = makeQuestionStore({ redis, now: () => at, prefix: PREFIX });
	const [comments, queued, told] = [[], [], []];
	const runtime = makeQuestionRuntime({
		store, onOpened: (opened) => void told.push(openedNeedOf(opened)), now: () => at, host: "host-1", readItem: async () => ({ state: "open" }), comment: async (job, text) => void comments.push([job.target.number, text]),
		checkPolicy: makeCheckQuestionPolicy({ triggersPath: "/triggers.json", parseTriggers, fs: { readFileSync: () => file } }),
		enqueueContinuation: async (record, fields) => { queued.push({ fields, jobId: questionContinuationJobId(record) }); return { jobId: questionContinuationJobId(record) }; },
	});
	const entries = parseTriggers(file, "/triggers.json");
	const fixes = makeMainFixes({ entriesNow: () => entries, projects: () => [{ id: "shop", members: [`github:${repo}`] }], readItem: async () => ({ title: "main does not work", body: "b", closedAt: 5 }), questionOf: (id) => store.read(id) });
	const state = { id: "works", kind: "github", repo, branch: "main", since: 900, merges: [{ number: 4, touches: true, test: "failed", sha: "4".repeat(40) }], tested: { sha: "9".repeat(40), runId: "main-works-1", failed: Array.from({ length: 10 }, (_, i) => `${i}${"é".repeat(199)}`) }, fix: { number: 77, round: 3 } };
	assert.equal(await makeMainAsk({ fixes, publish: (options) => runtime.askForReview(options) })(state, entries[1]), true);
	const [record] = (await store.openOnItem({ kind: "github", repo, target: { type: "issue", number: 77 } })).records;
	assert.equal(questionTextValid(record.text), true, "ten of the longest lines still make a question");
	assert.deepEqual([record.options, record.mode, record.asker.main, record.choices.map((c) => c.key)], ["choice", "fresh", "works", ["take-4", "test-again", "one-more", "let-go"]]);
	assert.deepEqual(told, [{ event: "main", cue: "question", priority: null, jobId: "works", id: record.id, generation: record.generation }], "a phone hears it as main's, once (issue #1326)");
	// What the look at main reads of it later, for as long as it stands.
	const stands = (live = false) => fixes.asked(state, entries[1], async () => (live ? "live" : "ended"));
	assert.equal(await stands(), "stands");
	assert.equal(councilRequestOf("question", record).settles, false, "never a council's to settle");
	const shown = publicQuestion(record);
	assert.deepEqual([shown.main, shown.review], ["works", undefined]);
	assert.equal(comments.length, 1);
	assert.match(comments[0][1], /still does not work after 3 tries[\s\S]*Take #4 out: `\/choose take-4`/);
	at += QUESTION_CHECK_INTERVAL_MS + 1;
	assert.equal((await runtime.sweep()).withdrawn, 0, "the automation asks no questions itself, and this one stands all the same");
	const answer = { kind: "github", repo, target: { type: "issue", number: 77 }, flow: "fix", id: "gh-console-1", questionAnswer: { id: record.id, generation: record.generation }, console: { by: "panel" }, trigger: { event: "issue_comment", action: "created", deliveryId: "console-1", sender: {}, comment: { body: "/choose take-4" }, matched: { index: 0, type: "label", label: "pi:fix" } } };
	const bound = await runtime.before(answer, {});
	assert.equal(bound.answered?.record.state, "answered", JSON.stringify(bound));
	const { fields, jobId } = queued[0];
	const asked = [];
	const ran = [];
	const pickUp = (done) => runJob({ ...fields, kind: "github" }, {
		queueJobId: jobId, questionRuntime: runtime, mainChecks: { answered: async (a) => (asked.push(a), done) }, comment: async () => {}, log: () => {},
		mintToken: async () => { ran.push("mint"); throw Object.assign(new Error("a run"), { piDispatchConfig: true }); },
	});
	const result = await pickUp(true);
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved, asked, ran], ["completed", "main-answered", false, [{ id: "works", choice: "take-4", since: 900, jobId }], []]);
	// As its queue keeps it: no container of it started.
	jobs.push(queueKey("pi-jobs", jobId));
	await redis.hset(jobs[0], { data: "{}", finishedOn: String(at), returnvalue: JSON.stringify(result) });
	await pickUp(false).catch(() => {});
	assert.equal(asked.length, 2, "one more round is a run like any other, which goes on past here");
	// Its answer is at work, or came to nothing; then a person takes it back, or closes the task.
	assert.equal(await stands(true), "stands");
	assert.equal(await stands(), "gone");
	const ask = async () => { at += 1000; assert.equal(await makeMainAsk({ fixes, publish: (options) => runtime.askForReview(options) })(state, entries[1]), true); const got = (await store.read(record.id)).record; assert.equal(got.state, "open"); return got; };
	const back = await ask();
	assert.equal((await store.withdraw({ id: back.id, cause: "operator", by: "panel", generation: back.generation })).ok, true);
	assert.equal(await stands(), "left");
	await ask();
	assert.equal((await store.close({ id: record.id, cause: "closed" })).ok, true);
	assert.equal(await stands(), "closed");
	assert.equal(await fixes.closedAt(state, entries[1]), 5, "when the task was closed, as the forge says it");
	await ask();
	assert.equal((await store.close({ id: record.id, cause: "gone" })).ok, true);
	assert.equal(await stands(), "gone", "the task was deleted: another is opened");
	assert.equal(await fixes.asked({ ...state, fix: { number: 78 } }, entries[1], async () => "live"), "gone", "none was ever there");
	assert.equal(await makeMainFixes({ entriesNow: () => entries, projects: () => [{ id: "shop", members: [`github:${repo}`] }], questionOf: async () => ({ error: "down" }) }).asked(state, entries[1], async () => "ended"), "stands", "what could not be read stands");
});
