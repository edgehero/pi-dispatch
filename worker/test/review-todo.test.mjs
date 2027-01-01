import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { queueKey } from "../src/bullmq-internals.mjs";
import { LOGIN_PIN_FINISHED_TTL_MS, finishLoginPin, keepLoginPin, loginPinKey, writeLoginPin } from "../src/login-pins.mjs";
import { REVIEW_TODO_COMMENT } from "../src/comment-tables.mjs";
import { makeQuestionStore, publicQuestion, QUESTION_CHECK_INTERVAL_MS } from "../src/question-record.mjs";
import { makeCheckQuestionPolicy, makeQuestionRuntime, questionContinuationJobId } from "../src/question-runtime.mjs";
import { questionTextValid } from "../src/question-contract.mjs";
import { requestFieldProblems, requestWireProblems } from "../src/request-contract.mjs";
import { makeReviewTodo, REVIEW_TODO_KEY, reviewTodoAsk } from "../src/review-todo.mjs";
import { entriesAsWritten, parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";

// Issue #1573 (REQ-DELEGATED-MERGE, a test nobody ran): what only a person can test is a To do on the task, asked by a review of an
// automation that need not ask questions itself.

const AT = Date.parse("2026-12-23T10:00:00Z");
const YOURS = [{ key: "press-button", line: "Press the reset button for five seconds: the light should go green." }, { key: "look", line: "Look at the print." }];
const LABEL = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", resume: true, review: { flow: "review", maxCostUsd: "0.30" } } };
const file = (triggers) => JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers });
const entriesOf = (triggers) => entriesAsWritten(parseTriggers(file(triggers), "/triggers.json"));
const subjectOf = (repo, over = {}) => ({ v: 1, runId: "gh-made", type: "label", kind: "github", repo, flow: "fix", target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } }, stage: true, ...over });
const seenOf = (repo, over = {}) => ({ subject: subjectOf(repo), head: "a".repeat(40), pullRequest: 40, runId: "merge-review-1", at: AT, yours: YOURS, ...over });

test("the To do says what to test in pi-dispatch's words around the review's lines, one step a test, within a To do's own bounds", () => {
	const at = { head: "a".repeat(40), rejected: true };
	const ask = reviewTodoAsk({ yours: YOURS, change: "#40", ...at });
	assert.equal(ask.text, "The review of #40 at aaaaaaa found 2 tests that only a person can do, and nothing else to change. Please do them and say what you saw:\n\n1. Press the reset button for five seconds: the light should go green.\n2. Look at the print.");
	assert.match(reviewTodoAsk({ yours: YOURS.slice(1), change: "!40", ...at }).text, /^The review of !40 at aaaaaaa found a test that only a person can do, and nothing else to change\. Please do it and say/);
	assert.deepEqual(ask.request.todo.steps, YOURS.map((f) => f.line));
	// Ten of the longest lines a review may write still make a To do that every reader takes.
	const most = reviewTodoAsk({ yours: Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, line: "é".repeat(300) })), change: "#40", ...at });
	// Done is enough only where the review approved: a commit it rejected is a person's to merge.
	const effects = [ask, reviewTodoAsk({ yours: YOURS, change: "#40", ...at, rejected: false })].map((a) => a.request.todo.effects);
	assert.deepEqual(effects.map((e) => e.done), ["pi reads what you saw. The merge of this change stays yours.", "pi reads what you saw. After that a merge grant may merge this change."]);
	assert.deepEqual(effects.map((e) => e.cannot), Array(2).fill("pi reads why. The merge of this change is yours."));
	assert.equal(questionTextValid(most.text), true);
	assert.deepEqual([most.request.todo.steps.length, [...most.request.todo.steps[0]].length], [8, 200]);
	for (const { text, request, cue, options, key } of [ask, most]) assert.deepEqual([requestFieldProblems({ question: text, cue, options, key, ...request }, { kind: "question", options }), requestWireProblems(request, { kind: "question", options })], [[], []]);
});

test("it asks under the automation as the file has it now, about the issue as its forge has it", async () => {
	const got = [];
	const make = (over = {}) => makeReviewTodo({ entriesNow: () => entriesOf([{ ...LABEL, on: { type: "label", any: ["pi:other"] } }, LABEL]), readItem: async (job) => ({ state: "open", title: `Issue ${job.target.number}`, body: "The reset does nothing." }), publish: async (options) => (got.push(options), true), ...over });
	const asked = (over = {}) => ({ subject: subjectOf("acme/web", { trigger: { matched: { index: 1, type: "label", label: "pi:fix" } }, ...over }) });
	assert.equal(await make()(seenOf("acme/web", asked())), true);
	// What the review said of the commit goes along: only one it approved may still be merged by a grant.
	assert.equal(await make()(seenOf("acme/web", { ...asked(), verdict: "approve" })), true);
	assert.deepEqual(got.map((g) => /may merge/.test(g.ask.request.todo.effects.done)), [false, true]);
	const [{ job, runId, entry }] = got;
	assert.equal(runId, "gh-made", "the run whose change was reviewed");
	assert.deepEqual([job.kind, job.repo, job.target, job.flow, job.model], ["github", "acme/web", { type: "issue", number: 12, title: "Issue 12", body: "The reset does nothing." }, "fix", "claude-sonnet-5-5"]);
	assert.deepEqual([job.trigger.matched, entry.run.flow], [{ index: 1, type: "label", label: "pi:fix" }, "fix"]);
	// Nowhere to ask, or nobody to say so: the review's own place says it.
	const cases = {
		"a schedule's run": [{}, { subject: { runId: "r", type: "cron", kind: "github", repo: "acme/web", trigger: { id: "docs" }, stage: true } }],
		"an automation that has no review any more": [{ entriesNow: () => entriesOf([LABEL, { ...LABEL, run: { ...LABEL.run, review: undefined } }].slice(1)) }],
		"an issue that closed": [{ readItem: async () => ({ state: "closed" }) }],
		"a forge that does not answer": [{ readItem: async () => { throw Object.assign(new Error("no"), { status: 502 }); } }],
		"GitLab's project not known": [{ entriesNow: () => entriesOf([{ ...LABEL, on: { type: "label", any: ["pi:other"] } }, { ...LABEL, run: { ...LABEL.run, kind: "gitlab" } }]) }, asked({ kind: "gitlab" })],
		"no test": [{}, { yours: [] }],
		"a question that was not kept": [{ publish: async () => false }],
	};
	for (const [what, [over, seen = {}]] of Object.entries(cases)) assert.equal(await make(over)(seenOf("acme/web", { ...asked(), ...seen })), false, what);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("review-todo tests REQUIRE VALKEY_TEST_URL");
const PREFIX = `run:question-test-${randomBytes(6).toString("hex")}:`;
let redis;
const pins = [];
test.after(async () => {
	if (!redis) return;
	const keys = [...await redis.keys(`${PREFIX}*`), ...pins];
	if (keys.length > 0) await redis.del(...keys);
	await redis.quit();
});

test("the record stands without the automation asking questions, its report starts that automation's next run, and it goes with the review", { skip: url ? false : "VALKEY_TEST_URL not set; the question record needs real Valkey" }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const live = new URL(url);
	live.pathname = "/0";
	redis = makeRedisClient(live.toString());
	redis.on("error", () => {});
	let at = AT;
	let triggers = [LABEL];
	const store = makeQuestionStore({ redis, now: () => at, prefix: PREFIX });
	const [comments, queued] = [[], []];
	// The reviewed run finished before its review: its login note was cut to the life of a finished job's.
	const pinned = `gh-again-${randomBytes(6).toString("hex")}`;
	await writeLoginPin(redis, { runId: pinned, queuedAt: AT, logins: { openai: "gpt-b" }, host: "host-1", payers: { openai: "credit" } });
	await finishLoginPin(redis, { id: pinned, data: { kind: "github" } });
	pins.push(loginPinKey(pinned));
	const runtime = makeQuestionRuntime({
		keepLogins: (runId) => keepLoginPin(redis, runId), store, now: () => at, host: "host-1", readItem: async () => ({ state: "open" }), comment: async (job, text) => void comments.push([job.target.number, text]),
		checkPolicy: makeCheckQuestionPolicy({ triggersPath: "/triggers.json", parseTriggers, fs: { readFileSync: () => file(triggers) } }),
		enqueueContinuation: async (record, fields) => { queued.push({ fields, jobId: questionContinuationJobId(record) }); return { jobId: questionContinuationJobId(record) }; },
	});
	const repo = `org/review-todo-${randomBytes(6).toString("hex")}`;
	const ask = makeReviewTodo({ entriesNow: () => entriesOf(triggers), readItem: async () => ({ state: "open", title: "t", body: "b" }), publish: (options) => runtime.askForReview(options) });
	assert.equal(await ask(seenOf(repo)), true);
	assert.equal(await ask(seenOf(repo, { at: AT + 1, subject: subjectOf(repo, { runId: pinned }) })), true, "a later review that misses it still");
	assert.ok((await redis.pttl(loginPinKey(pinned))) > LOGIN_PIN_FINISHED_TTL_MS + 300 * 86_400_000, "a person may report long after that run's month: its next run keeps the login and the payer");
	assert.deepEqual(comments, [[12, REVIEW_TODO_COMMENT]], "one To do, and one comment");
	const open = await store.openOnItem({ kind: "github", repo, target: { type: "issue", number: 12 } });
	assert.equal(open.records.length, 1);
	const [record] = open.records;
	assert.deepEqual([record.key, record.options, record.mode, record.askedRunId, record.todo.steps.length], [REVIEW_TODO_KEY, "todo", "fresh", pinned, 2]);
	assert.equal(publicQuestion(record).review, true, "every page can say that the review asked");
	// The sweep judges it by the review its automation has.
	at = AT + QUESTION_CHECK_INTERVAL_MS + 1;
	assert.equal((await runtime.sweep()).withdrawn, 0);
	const report = { kind: "github", repo, target: { type: "issue", number: 12 }, flow: "fix", id: "gh-console-1", questionAnswer: { id: record.id, generation: record.generation }, todoReport: { outcome: "done", note: "It went green." }, console: { by: "rob" }, trigger: { deliveryId: "console-1", comment: { body: "Done" } } };
	const reported = await runtime.before(report, {});
	assert.equal(reported.answered?.record.state, "answered", JSON.stringify(reported));
	const { fields, jobId } = queued[0];
	assert.deepEqual([fields.flow, fields.resume, fields.target.number, fields.questionContinuation], ["fix", true, 12, { id: record.id, generation: record.generation }]);
	const taken = await runtime.before({ ...fields, id: jobId }, {});
	assert.deepEqual([taken.continuation.question.report, taken.continuation.question.todo.steps.length], [{ outcome: "done", note: "It went green." }, 2]);
	// That run is over.
	pins.push(queueKey("pi-jobs", jobId));
	await redis.hset(pins.at(-1), { data: "{}", finishedOn: String(at), returnvalue: JSON.stringify({ outcome: "completed" }) });
	// Asked again after its report, and then the automation's review is taken away.
	assert.equal(await ask(seenOf(repo, { at: at + 1, subject: subjectOf(repo, { runId: "gh-third" }) })), true);
	assert.equal(comments.length, 2, "opened anew, so said again");
	triggers = [{ ...LABEL, run: { ...LABEL.run, review: undefined } }];
	at += QUESTION_CHECK_INTERVAL_MS + 2;
	assert.equal((await runtime.sweep()).withdrawn, 1);
});
