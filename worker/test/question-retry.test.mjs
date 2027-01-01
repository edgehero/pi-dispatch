import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import {
	makeQuestionStore,
	QUESTION_CHECK_INTERVAL_MS,
	QUESTION_EXPIRY_MS,
	QUESTION_FINISHED_TTL_MS,
	questionKeys,
	questionStateForRun,
} from "../src/question-record.mjs";
import { continuationFields, ITEM_GONE_STATUSES, makeQuestionRuntime, questionContinuationJobId } from "../src/question-runtime.mjs";

/**
 * Issue #917: a question never dies with a job, and a job never pays twice for an answer. A retried answering job (its
 * enqueue threw, or its worker restarted between the bind and the enqueue) queues the same continuation again, on the
 * forge path and the console path; an answered record its continuation never claims is queued again by the sweep and
 * ends `unclaimed`, after which its key opens a new question; a reply binds against when the question last OPENED, so a
 * re-ask before its pickup does not lose it; a re-ask keeps the item-check schedule; a run reads its record's state as
 * `asked-again` once a later ask is the open one; and a forge's 410 reads as gone. Against the suite's Valkey.
 */

const AT = Date.parse("2026-11-29T12:00:00Z");
const PREFIX = `run:question-retry-${randomBytes(6).toString("hex")}:`;

test("a run reads its record as asked-again once the open ask is a later one; every other state is the record's own", () => {
	const record = (over) => ({ id: "a".repeat(64), state: "open", generation: 2, ...over });
	assert.equal(questionStateForRun(record(), { generation: 2 }), "open");
	assert.equal(questionStateForRun(record(), { generation: 1 }), "asked-again", "a later run of the chain asked again");
	assert.equal(questionStateForRun(record({ state: "claimed" }), { generation: 1 }), "claimed");
	assert.equal(questionStateForRun(record(), null), "open", "without a run's fact, the record's own state");
	assert.equal(questionStateForRun(null, { generation: 1 }), null);
	assert.deepEqual([...ITEM_GONE_STATUSES], [404, 410]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("question-retry tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the lifecycle needs real Valkey";
let redis;
async function world({ failEnqueue = 0, readItem = null } = {}) {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		redis = makeRedisClient(url);
		redis.on("error", () => {});
	}
	let at = AT;
	const clock = { now: () => at, set: (v) => { at = v; } };
	const prefix = `${PREFIX}${randomBytes(4).toString("hex")}:`;
	const store = makeQuestionStore({ redis, now: clock.now, prefix });
	const enqueued = [];
	let failures = failEnqueue;
	const runtime = makeQuestionRuntime({
		store, now: clock.now, host: "host-1",
		checkPolicy: () => ({ ok: true }),
		enqueueContinuation: async (record) => {
			if (failures > 0) {
				failures -= 1;
				throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
			}
			enqueued.push({ jobId: questionContinuationJobId(record), fields: continuationFields(record) });
			return {};
		},
		readItem,
	});
	return { store, runtime, clock, enqueued, keys: questionKeys(prefix), repo: `org/question-retry-${randomBytes(6).toString("hex")}` };
}
test.after(async () => {
	if (!redis) return;
	let cursor = "0";
	do {
		const [next, found] = await redis.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await redis.del(...found);
		cursor = next;
	} while (cursor !== "0");
	await redis.quit();
});

const asker = (repo, over = {}) => ({ kind: "github", repo, target: { type: "pull_request", number: 1360, title: "t", body: "b" }, flow: "review", awaitInput: true, trigger: { deliveryId: "pr-1", sender: { id: 7 }, matched: { index: 0, type: "pull_request" } }, ...over });
const ownerAsk = { ask: { key: "owner-decision", cue: "owner-decision", options: "approve-decline", question: "Merge the owner-only change?" }, withdraw: [] };
const reply = (repo, body, id) => ({ kind: "github", repo, target: { type: "pull_request", number: 1360 }, flow: "fix", id, trigger: { deliveryId: id, sender: { id: 42 }, matched: { type: "comment", phrase: "@pi" }, comment: { body } } });
const ask = (w, runId, over = {}) => w.runtime.afterRun({ job: asker(w.repo, over), runId, startedAt: w.clock.now() - 1, handoff: ownerAsk, parked: true, verified: true });

test("a forge answer whose continuation could not be queued: the retry finds its own answer by its job id and queues the same continuation", { skip }, async () => {
	const w = await world({ failEnqueue: 1 });
	const asked = await ask(w, "run-1");
	w.clock.set(AT + 60_000);
	const job = reply(w.repo, "@pi /approve", "gh-c-retry");
	await assert.rejects(w.runtime.before(job, { queuedAt: AT + 30_000 }), /connection reset/);
	assert.equal((await w.store.read(asked.question.id)).record.state, "answered", "the first attempt bound the answer");
	assert.equal((await w.store.openOnItem(job)).records.length, 0, "and the record left the open index");
	const retry = await w.runtime.before(job, { queuedAt: AT + 30_000 });
	assert.equal(retry.answered?.retried, true, JSON.stringify(retry));
	assert.equal(retry.answered.continuation, questionContinuationJobId(retry.answered.record));
	assert.deepEqual(w.enqueued.map((e) => e.jobId), [retry.answered.continuation], "queued once, under the record's own id");
	// Claimed by its continuation, a further retry queues nothing and still ends answered.
	await w.store.claim({ id: asked.question.id, generation: 1, jobId: retry.answered.continuation });
	assert.equal((await w.runtime.before(job, { queuedAt: AT + 30_000 })).answered?.retried, true);
	assert.equal(w.enqueued.length, 1, "a claimed record queues no second continuation");
	// Any OTHER comment on the item is no answer: the question is answered, so it runs as it would have.
	assert.deepEqual(await w.runtime.before(reply(w.repo, "@pi /approve", "gh-c-other"), { queuedAt: AT + 30_000 }), { pass: true });
});

test("a console answer whose continuation could not be queued: the retry is its own answer, never refused as already answered", { skip }, async () => {
	const w = await world({ failEnqueue: 1 });
	const asked = await ask(w, "run-1");
	w.clock.set(AT + 60_000);
	const job = { kind: "github", repo: w.repo, target: { type: "pull_request", number: 1360 }, flow: "review", id: "gh-console-retry", questionAnswer: { id: asked.question.id, generation: 1 }, console: { by: "ops" }, trigger: { deliveryId: "console-1", sender: { id: null }, comment: { body: "/approve" } } };
	await assert.rejects(w.runtime.before(job), /connection reset/);
	const retry = await w.runtime.before(job);
	assert.equal(retry.answered?.retried, true, JSON.stringify(retry.refused ?? retry));
	assert.equal(w.enqueued.length, 1);
	// Another console answer to the same question is the true race: refused, nothing queued.
	const other = await w.runtime.before({ ...job, id: "gh-console-other" });
	assert.equal(other.refused, "question-already-answered");
	assert.equal(w.enqueued.length, 1);
});

test("a console answer to an approve-decline question without a decision is refused before anything binds", { skip }, async () => {
	const w = await world();
	const asked = await ask(w, "run-1");
	w.clock.set(AT + 60_000);
	const job = { kind: "github", repo: w.repo, target: { type: "pull_request", number: 1360 }, flow: "review", id: "gh-console-text", questionAnswer: { id: asked.question.id, generation: 1 }, console: { by: "ops" }, trigger: { deliveryId: "console-2", sender: { id: null }, comment: { body: "ship it" } } };
	assert.equal((await w.runtime.before(job)).refused, "question-superseded");
	assert.equal((await w.store.read(asked.question.id)).record.state, "open", "nothing bound");
	assert.equal(w.enqueued.length, 0);
});

test("an answered record its continuation never claims: queued again on the check schedule, then ended unclaimed, and its key asks anew", { skip }, async () => {
	const w = await world();
	const asked = await ask(w, "run-1");
	w.clock.set(AT + 60_000);
	const bound = await w.runtime.before(reply(w.repo, "@pi /approve", "gh-c-1"), { queuedAt: AT + 30_000 });
	assert.ok(bound.answered);
	const id = asked.question.id;
	const ttl = await redis.pttl(w.keys.record(id));
	assert.ok(ttl > QUESTION_EXPIRY_MS && ttl <= QUESTION_EXPIRY_MS + QUESTION_FINISHED_TTL_MS, `an answered record never lives forever (${ttl})`);
	assert.equal(await redis.zscore(w.keys.due, id), String(AT + 60_000 + QUESTION_EXPIRY_MS), "due at its claimBy");
	assert.equal((await w.store.read(id)).record.answer.claimBy, AT + 60_000 + QUESTION_EXPIRY_MS);
	// The continuation was cancelled (or failed every attempt): the next check queues it again, the same id.
	w.clock.set(AT + 60_000 + QUESTION_CHECK_INTERVAL_MS);
	const tick = await w.runtime.sweep();
	assert.equal(tick.requeued, 1, JSON.stringify(tick));
	assert.deepEqual(w.enqueued.map((e) => e.jobId), [bound.answered.continuation, bound.answered.continuation]);
	assert.equal((await w.runtime.sweep()).requeued, 0, "at most once per check interval");
	// A re-ask while it waits keeps the answer.
	assert.equal((await ask(w, "run-2")).opened, null);
	assert.equal((await w.store.read(id)).record.state, "answered");
	// At claimBy the sweep ends it: expired, cause unclaimed, the finished TTL.
	w.clock.set(AT + 60_000 + QUESTION_EXPIRY_MS);
	const last = await w.runtime.sweep();
	assert.equal(last.unclaimed, 1, JSON.stringify(last));
	const ended = (await w.store.read(id)).record;
	assert.equal(ended.state, "expired");
	assert.equal(ended.closed.cause, "unclaimed");
	assert.ok(await redis.pttl(w.keys.record(id)) <= QUESTION_FINISHED_TTL_MS);
	assert.equal(await redis.zscore(w.keys.check, id), null, "off every index");
	// The next ask opens a new question under the same key.
	const again = await ask(w, "run-3");
	assert.equal(again.opened?.state, "open");
	assert.equal(again.question.generation, 2);
});

test("an answered record past its claimBy is reopened by the next ask even before the sweep ran", { skip }, async () => {
	const w = await world();
	const asked = await ask(w, "run-1");
	w.clock.set(AT + 60_000);
	await w.runtime.before(reply(w.repo, "@pi /approve", "gh-c-1"), { queuedAt: AT + 30_000 });
	w.clock.set(AT + 60_000 + QUESTION_EXPIRY_MS + 1);
	const again = await ask(w, "run-9");
	assert.equal(again.opened?.id, asked.question.id, "reopened, not kept");
	assert.equal((await w.store.openOnItem(asker(w.repo))).records.length, 1);
});

test("a reply written while the question was open binds even when a re-ask lands before its pickup", { skip }, async () => {
	const w = await world();
	await ask(w, "run-1");
	// The owner answers at AT+60s; a push asks again at AT+120s; the reply is picked up at AT+180s.
	w.clock.set(AT + 120_000);
	const again = await ask(w, "run-2", { trigger: { deliveryId: "pr-2", sender: { id: 7 }, matched: { index: 0, type: "pull_request" } } });
	assert.equal(again.question.generation, 2);
	const record = (await w.store.read(again.question.id)).record;
	assert.equal(record.openedAt, AT, "a re-ask keeps when the question opened");
	assert.equal(record.askedAt, AT + 120_000);
	w.clock.set(AT + 180_000);
	const out = await w.runtime.before(reply(w.repo, "@pi /approve", "gh-c-early"), { queuedAt: AT + 60_000 });
	assert.equal(out.answered?.record.state, "answered", JSON.stringify(out));
	assert.equal(out.answered.record.generation, 2, "it answers the question as it stands");
	// A reply queued before the question opened at all still answers nothing.
	const w2 = await world();
	w2.clock.set(AT + 10_000);
	await ask(w2, "run-1");
	assert.deepEqual(await w2.runtime.before(reply(w2.repo, "@pi /approve", "gh-c-before"), { queuedAt: AT }), { pass: true });
});

test("a re-ask keeps the item-check schedule its question opened with", { skip }, async () => {
	const w = await world();
	const asked = await ask(w, "run-1");
	assert.equal(await redis.zscore(w.keys.check, asked.question.id), String(AT + QUESTION_CHECK_INTERVAL_MS));
	w.clock.set(AT + 10 * 60_000);
	await ask(w, "run-2");
	assert.equal(await redis.zscore(w.keys.check, asked.question.id), String(AT + QUESTION_CHECK_INTERVAL_MS), "a review that asks on every push never postpones its item read");
});

test("the sweep reads a forge's 410 for a deleted item as gone, like a 404", { skip }, async () => {
	const w = await world({ readItem: async () => { throw Object.assign(new Error("gone"), { status: 410 }); } });
	const asked = await ask(w, "run-1");
	w.clock.set(AT + QUESTION_CHECK_INTERVAL_MS);
	const tick = await w.runtime.sweep();
	assert.equal(tick.closed, 1, JSON.stringify(tick));
	assert.equal((await w.store.read(asked.question.id)).record.closed.cause, "gone");
});

test("an operator withdraws an ANSWERED question: its continuation is never queued again and refuses at pickup; a claimed one cannot be withdrawn", { skip }, async () => {
	const w = await world();
	const asked = await ask(w, "run-1");
	w.clock.set(AT + 60_000);
	const bound = await w.runtime.before(reply(w.repo, "@pi /approve", "gh-c-1"), { queuedAt: AT + 30_000 });
	const id = asked.question.id;
	// The operator cancelled the queued continuation; that alone would not hold, so the operator withdraws the question.
	const out = await w.store.withdraw({ id, cause: "operator", by: "a".repeat(64), generation: 1 });
	assert.equal(out.record?.state, "withdrawn", JSON.stringify(out));
	assert.equal(out.record.closed.cause, "operator");
	assert.equal(await redis.zscore(w.keys.check, id), null, "off the check schedule");
	assert.equal(await redis.zscore(w.keys.due, id), null);
	w.clock.set(AT + 60_000 + QUESTION_CHECK_INTERVAL_MS);
	const tick = await w.runtime.sweep();
	assert.equal(tick.requeued, 0, JSON.stringify(tick));
	assert.equal(w.enqueued.length, 1, "only the answer's own enqueue");
	// A continuation still queued (or put back before the withdraw) refuses at its pickup.
	const { fields } = w.enqueued[0];
	const refused = await w.runtime.before({ ...fields, id: bound.answered.continuation });
	assert.equal(refused.refused, "question-superseded");
	// A claimed question ran: an operator cannot withdraw it.
	const w2 = await world();
	const asked2 = await ask(w2, "run-1");
	w2.clock.set(AT + 60_000);
	const bound2 = await w2.runtime.before(reply(w2.repo, "@pi /approve", "gh-c-2"), { queuedAt: AT + 30_000 });
	await w2.store.claim({ id: asked2.question.id, generation: 1, jobId: bound2.answered.continuation });
	assert.deepEqual(await w2.store.withdraw({ id: asked2.question.id, cause: "operator", by: "a".repeat(64) }), { refused: "question-already-answered" });
	// A flow's withdraw_question still ends only an open one.
	const w3 = await world();
	const asked3 = await ask(w3, "run-1");
	w3.clock.set(AT + 60_000);
	await w3.runtime.before(reply(w3.repo, "@pi /approve", "gh-c-3"), { queuedAt: AT + 30_000 });
	assert.deepEqual(await w3.store.withdraw({ id: asked3.question.id, cause: "flow", flow: "review", startedAt: AT + 120_000, by: "run-2" }), { refused: "question-already-answered" });
});

test("a reopened question takes its own open time: a reply queued before it reopened answers nothing", { skip }, async () => {
	const w = await world();
	const asked = await ask(w, "run-1");
	w.clock.set(AT + 60_000);
	const bound = await w.runtime.before(reply(w.repo, "@pi /approve", "gh-c-1"), { queuedAt: AT + 30_000 });
	await w.store.claim({ id: asked.question.id, generation: 1, jobId: bound.answered.continuation });
	await w.store.claim({ id: asked.question.id, generation: 1, jobId: bound.answered.continuation, started: true });
	w.clock.set(AT + 3_600_000);
	const again = await ask(w, "run-2");
	assert.equal(again.opened?.openedAt, AT + 3_600_000, "reopened now");
	w.clock.set(AT + 3_700_000);
	assert.deepEqual(await w.runtime.before(reply(w.repo, "@pi /approve", "gh-c-old"), { queuedAt: AT + 120_000 }), { pass: true }, "a reply written while the earlier question was open does not answer the new one");
});

test("an answer's decision key expires with its record, and a claim leaves every index but the checks', which its container's start leaves too", { skip }, async () => {
	const w = await world();
	const asked = await ask(w, "run-1");
	w.clock.set(AT + 60_000);
	const bound = await w.runtime.before(reply(w.repo, "@pi /approve", "gh-c-ttl"), { queuedAt: AT + 30_000 });
	const ttl = await redis.pttl(w.keys.decision("gh-c-ttl"));
	assert.ok(ttl > QUESTION_EXPIRY_MS && ttl <= QUESTION_EXPIRY_MS + QUESTION_FINISHED_TTL_MS, `the decision key is bounded (${ttl})`);
	const id = asked.question.id;
	assert.notEqual(await redis.zscore(w.keys.check, id), null, "answered: on the check schedule");
	await w.store.claim({ id, generation: 1, jobId: bound.answered.continuation });
	for (const index of [w.keys.open, w.keys.due]) assert.equal(await redis.zscore(index, id), null, index);
	// Issue #1470: until its container starts, a run may still end with nobody to give its answer back, so the sweep looks.
	assert.equal(Number(await redis.zscore(w.keys.check, id)), AT + 60_000 + QUESTION_CHECK_INTERVAL_MS);
	await w.store.claim({ id, generation: 1, jobId: bound.answered.continuation, started: true });
	assert.equal(await redis.zscore(w.keys.check, id), null);
	w.clock.set(AT + 60_000 + QUESTION_CHECK_INTERVAL_MS);
	assert.deepEqual((await w.store.claimChecks(20)).ids, [], "and one that started is never handed to a sweep again");
});
