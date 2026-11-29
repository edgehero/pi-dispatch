import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import {
	exposedQuestion,
	makeQuestionStore,
	publicQuestion,
	QUESTION_CHECK_INTERVAL_MS,
	QUESTION_EXPIRY_MS,
	QUESTION_FINISHED_TTL_MS,
	QUESTION_PREFIX,
	questionId,
	questionItemKey,
	questionKeys,
} from "../src/question-record.mjs";
import { FORGE_JOB_RETENTION_MS } from "../src/retention.mjs";

// This file's own key prefix: the store's indexes are global by design, so another suite's records never meet these.
const PREFIX = `run:question-test-${randomBytes(6).toString("hex")}:`;
const keys = questionKeys(PREFIX);

/**
 * Issue #917: the question record, one per item, flow and key, and the only truth the console reads. Every transition
 * is a compare-and-set in one Valkey script; these tests drive the real script against the suite's Valkey.
 */

const AT = Date.parse("2026-11-29T12:00:00Z");

test("the id is a digest of the item, flow and key: the repository's case does not split a record, anything else does", () => {
	const base = { kind: "github", repo: "Org/Repo", target: { type: "pull_request", number: 1360 }, flow: "review", key: "owner-decision" };
	const id = questionId(base);
	assert.match(id, /^[a-f0-9]{64}$/);
	assert.equal(questionId({ ...base, repo: "org/repo" }), id);
	for (const changed of [{ kind: "gitlab" }, { repo: "org/other" }, { target: { type: "issue", number: 1360 } }, { target: { type: "pull_request", number: 1361 } }, { flow: "fix" }, { key: "other" }]) assert.notEqual(questionId({ ...base, ...changed }), id, JSON.stringify(changed));
	for (const bad of [{ key: "Bad" }, { flow: "" }, { target: { type: "commit", number: 1 } }, { target: { type: "issue", number: 0 } }]) assert.equal(questionId({ ...base, ...bad }), null, JSON.stringify(bad));
	assert.match(questionItemKey(base), /^run:question:item:[a-f0-9]{64}$/);
	assert.equal(QUESTION_PREFIX, "run:question:");
	assert.deepEqual([questionKeys().open, questionKeys().due, questionKeys().check, questionKeys().record("x")], ["run:question:open", "run:question:due", "run:question:check", "run:question:q:x"]);
});

test("a newer record reads as newer, a broken one as nothing, and the public shape carries no text or private field", () => {
	assert.deepEqual(exposedQuestion(JSON.stringify({ version: 2, id: "a".repeat(64) })), { newer: true, id: "a".repeat(64) });
	assert.equal(exposedQuestion("{"), null);
	assert.equal(exposedQuestion(JSON.stringify({ version: 1, id: "x" })), null);
	const record = { version: 1, id: "b".repeat(64), state: "open", mode: "fresh", kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, flow: "f", key: "k", cue: "decision", options: "free-text", generation: 1, askCount: 1, askedRunId: "run-1", askedAt: AT, expiresAt: AT + 1, runs: ["run-1"], text: "PRIVATE", commentId: "42", continueJobJson: "{\"kind\":\"github\"}", sessionKey: "s" };
	const exposed = exposedQuestion(JSON.stringify(record));
	assert.deepEqual(exposed.continueJob, { kind: "github" });
	const shown = JSON.stringify(publicQuestion(exposed));
	for (const secret of ["PRIVATE", "\"42\"", "continueJob", "sessionKey"]) assert.equal(shown.includes(secret), false, secret);
});

test("invalid input is refused before the store is touched, and a store fault is a code only", async () => {
	const store = makeQuestionStore({ redis: { eval() { throw new Error("must not touch"); }, get() { throw new Error("must not touch"); } }, now: () => AT });
	assert.deepEqual(await store.publish({ kind: "github" }), { refused: "question-invalid" });
	assert.deepEqual(await store.publish({ ...ask("o/r"), text: undefined }), { refused: "question-invalid" }, "fresh mode needs the question");
	assert.deepEqual(await store.publish({ ...ask("o/r"), continueJob: { big: "x".repeat(128 * 1024) } }), { refused: "question-invalid" });
	assert.deepEqual(await store.publish({ ...ask("o/r"), mode: "resume" }), { refused: "question-invalid" }, "resume mode names its session and host");
	assert.deepEqual(await store.read("nope"), { refused: "question-invalid" });
	assert.deepEqual(await store.answer({ id: "a".repeat(64), generation: 1, decisionId: "d", actor: { kind: "system", id: "x" }, continuation: "c" }), { refused: "answer-invalid" });
	assert.deepEqual(await store.withdraw({ id: "a".repeat(64), cause: "flow" }), { refused: "withdraw-invalid" });
	const fail = () => { throw Object.assign(new Error("private text"), { code: "ECONNREFUSED" }); };
	const broken = makeQuestionStore({ redis: { eval: fail, get: fail, smembers: fail, zrevrange: fail }, now: () => AT });
	for (const operation of [() => broken.publish(ask("o/r")), () => broken.read("a".repeat(64)), () => broken.openOnItem(ask("o/r")), () => broken.openIds()]) assert.deepEqual(await operation(), { error: "ECONNREFUSED" });
});

function ask(repo, over = {}) {
	return { kind: "github", repo, target: { type: "pull_request", number: 1360 }, flow: "review", key: "owner-decision", cue: "owner-decision", options: "approve-decline", mode: "fresh", runId: "run-1", at: AT, text: "Merge the owner-only change?", triggerIndex: 0, configDigest: "c".repeat(64), continueJob: { kind: "github", repo, flow: "review", trigger: { deliveryId: "d-1" } }, queue: "pi-jobs", ...over };
}

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("question-record tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; atomic transitions need real Valkey";
let redis;
async function setup() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	let at = AT;
	const clock = { now: () => at, set: (value) => { at = value; } };
	const repo = `org/question-test-${randomBytes(8).toString("hex")}`;
	return { store: makeQuestionStore({ redis, now: clock.now, prefix: PREFIX }), clock, repo };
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

test("publish opens one record; asking again under the same key updates it (generation, count, newest run) and opens nothing more", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const first = await store.publish(ask(repo));
	assert.equal(first.role, "opened");
	assert.equal(first.record.state, "open");
	assert.equal(first.record.generation, 1);
	assert.equal(first.record.expiresAt, AT + QUESTION_EXPIRY_MS);
	assert.equal((await store.publish(ask(repo))).role, "unchanged", "a retried publish of the same run changes nothing");
	clock.set(AT + 60_000);
	const again = await store.publish(ask(repo, { runId: "run-2", text: "Still waiting on the owner." }));
	assert.equal(again.role, "re-asked");
	assert.equal(again.record.id, first.record.id);
	assert.equal(again.record.askCount, 2);
	assert.equal(again.record.generation, 2);
	assert.equal(again.record.askedRunId, "run-2");
	assert.deepEqual(again.record.runs, ["run-2", "run-1"]);
	assert.equal(again.record.text, "Still waiting on the owner.");
	const open = await store.openOnItem(ask(repo));
	assert.equal(open.records.length, 1, "one row however many times it is asked");
	assert.equal(await redis.zscore(keys.open, first.record.id), String(AT + 60_000));
	assert.equal(await redis.pttl(keys.record(first.record.id)), -1, "an open question never expires as a key");
	for (let i = 3; i <= 7; i++) await store.publish(ask(repo, { runId: `run-${i}` }));
	assert.deepEqual((await store.read(first.record.id)).record.runs, ["run-7", "run-6", "run-5", "run-4", "run-3"], "the last five runs");
});

test("the caps: a fourth key of one flow supersedes the oldest, a ninth question on the item the oldest there", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const ids = [];
	for (const [i, key] of ["a", "b", "c"].entries()) {
		clock.set(AT + i);
		ids.push((await store.publish(ask(repo, { key, runId: `run-${key}` }))).record.id);
	}
	clock.set(AT + 10);
	const fourth = await store.publish(ask(repo, { key: "d", runId: "run-d" }));
	assert.deepEqual(fourth.superseded, [ids[0]]);
	const oldest = (await store.read(ids[0])).record;
	assert.equal(oldest.state, "superseded");
	assert.deepEqual(oldest.closed, { cause: "cap", at: AT + 10 });
	assert.ok(await redis.pttl(keys.record(ids[0])) > 0, "a terminal record expires");
	assert.equal((await store.openOnItem(ask(repo))).records.length, 3);
	// Other flows on the same item, up to eight open in all.
	for (const [i, key] of ["a", "b", "c"].entries()) { clock.set(AT + 20 + i); await store.publish(ask(repo, { flow: "fix", key, runId: `fix-${key}` })); }
	for (const [i, key] of ["a", "b"].entries()) { clock.set(AT + 30 + i); await store.publish(ask(repo, { flow: "other", key, runId: `other-${key}` })); }
	assert.equal((await store.openOnItem(ask(repo))).records.length, 8);
	clock.set(AT + 40);
	const ninth = await store.publish(ask(repo, { flow: "other", key: "c", runId: "other-c" }));
	assert.equal(ninth.superseded.length, 1, "the item cap supersedes one");
	assert.equal((await store.openOnItem(ask(repo))).records.length, 8);
	assert.equal((await store.read(ids[1])).record.state, "superseded", "the oldest open on the item");
});

test("the first answer wins; a second answer and a stale generation are refused; the continuation claims once", { skip }, async () => {
	const { store, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const answer = (decisionId, over = {}) => store.answer({ id: record.id, generation: 1, decisionId, actor: { kind: "forge", id: "h1" }, decision: "approved", text: "", continuation: `cont-${decisionId}`, ...over });
	assert.deepEqual(await answer("job-1", { generation: 2 }), { refused: "question-stale" });
	const won = await answer("job-1");
	assert.equal(won.record.state, "answered");
	assert.equal(won.record.answer.decision, "approved");
	assert.equal((await answer("job-1")).record.state, "answered", "the same decision again is the same answer");
	assert.deepEqual(await answer("job-2"), { refused: "question-already-answered" });
	assert.equal(await redis.zscore(keys.open, record.id), null, "an answered question needs nobody");
	assert.deepEqual(await store.claim({ id: record.id, generation: 1, jobId: "cont-job-2" }), { refused: "question-continuation-mismatch" });
	const claimed = await store.claim({ id: record.id, generation: 1, jobId: "cont-job-1" });
	assert.equal(claimed.record.state, "claimed");
	assert.equal((await store.claim({ id: record.id, generation: 1, jobId: "cont-job-1" })).record.state, "claimed", "a claim retried by the same job is the same claim");
	const ttl = await redis.pttl(keys.record(record.id));
	assert.ok(ttl > FORGE_JOB_RETENTION_MS && ttl <= QUESTION_FINISHED_TTL_MS, `a claimed record lives the forge retention plus a day (${ttl})`);
	// A re-ask after the continuation started reopens the record under a new generation, and that is a new question.
	const reopened = await store.publish(ask(repo, { runId: "run-9" }));
	assert.equal(reopened.role, "reopened");
	assert.equal(reopened.record.generation, 2);
	assert.equal(reopened.record.askCount, 1);
	assert.equal(reopened.record.answer, undefined);
	assert.equal(await redis.pttl(keys.record(record.id)), -1, "reopened, it no longer expires as a key");
});

test("a re-ask while an answer waits for its continuation keeps the answer", { skip }, async () => {
	const { store, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	await store.answer({ id: record.id, generation: 1, decisionId: "job-1", actor: { kind: "forge", id: "h1" }, text: "yes", continuation: "cont-1" });
	const kept = await store.publish(ask(repo, { runId: "run-2" }));
	assert.equal(kept.role, "kept");
	assert.equal(kept.record.state, "answered");
	assert.equal(kept.record.generation, 1);
});

test("withdraw: a flow withdraws only after its ask and only its own flow; an operator withdraws any open one; both end it", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	assert.deepEqual(await store.withdraw({ id: record.id, cause: "flow", flow: "review", startedAt: AT - 1, by: "run-0" }), { refused: "question-withdraw-stale" }, "a run that started before the ask cannot withdraw it");
	assert.deepEqual(await store.withdraw({ id: record.id, cause: "flow", flow: "fix", startedAt: AT + 1, by: "run-x" }), { refused: "question-withdraw-stale" }, "another flow cannot withdraw it");
	clock.set(AT + 5);
	const gone = await store.withdraw({ id: record.id, cause: "flow", flow: "review", startedAt: AT + 1, by: "run-2" });
	assert.equal(gone.record.state, "withdrawn");
	assert.deepEqual(gone.record.closed, { cause: "flow", at: AT + 5, by: "run-2" });
	assert.equal(await redis.zscore(keys.open, record.id), null);
	const other = (await store.publish(ask(repo, { key: "b", runId: "run-b" }))).record;
	assert.deepEqual(await store.withdraw({ id: other.id, cause: "operator", by: "h-operator", generation: 9 }), { refused: "question-stale" }, "an operator acts on the generation the page showed");
	assert.equal((await store.withdraw({ id: other.id, cause: "operator", by: "h-operator", generation: 1 })).record.closed.cause, "operator");
	assert.deepEqual(await store.withdraw({ id: other.id, cause: "operator", by: "h-other" }), { refused: "question-closed" });
});

test("close and expire end an open question, and neither touches an answered one", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	assert.equal((await store.close({ id: record.id, cause: "merged" })).record.closed.cause, "merged");
	assert.equal((await store.close({ id: record.id, cause: "merged" })).record.state, "closed", "closing twice is closing once");
	const late = (await store.publish(ask(repo, { key: "b", runId: "run-b" }))).record;
	assert.deepEqual(await store.expire(late.id), { refused: "question-not-expired" });
	clock.set(AT + QUESTION_EXPIRY_MS);
	assert.deepEqual((await store.due()).ids.includes(late.id), true);
	assert.equal((await store.expire(late.id)).record.state, "expired");
	assert.equal(await redis.zscore(keys.due, late.id), null);
	const answered = (await store.publish(ask(repo, { key: "c", runId: "run-c" }))).record;
	await store.answer({ id: answered.id, generation: 1, decisionId: "job-c", actor: { kind: "panel", id: "h" }, text: "ok", continuation: "cont-c" });
	assert.deepEqual(await store.close({ id: answered.id, cause: "closed" }), { refused: "question-closed" });
	assert.equal((await store.withdraw({ id: answered.id, cause: "policy" })).record.state, "withdrawn", "a trigger change ends even an answered question before its continuation runs");
});

test("resume mode: only the run that resumed the asking run's transcript closes it", { skip }, async () => {
	const { store, repo } = await setup();
	const { record } = await store.publish(ask(repo, { mode: "resume", sessionKey: "sess-1", host: "host-1", continueJob: undefined, queue: undefined, text: undefined }));
	assert.equal(record.mode, "resume");
	assert.deepEqual(await store.resumed({ id: record.id, askedRunId: "run-other", runId: "run-2" }), { refused: "question-stale" });
	assert.deepEqual(await store.answer({ id: record.id, generation: 1, decisionId: "d", actor: { kind: "forge", id: "h" }, continuation: "c" }), { refused: "question-mode" }, "a resume question is answered by resuming it, never bound");
	const done = await store.resumed({ id: record.id, askedRunId: "run-1", runId: "run-2" });
	assert.equal(done.record.state, "claimed");
	assert.equal(done.record.answer.continuation, "run-2");
});

test("item checks are claimed across a fleet: a claimed id is not handed out again within the interval", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	assert.equal(await redis.zscore(keys.check, record.id), String(AT + QUESTION_CHECK_INTERVAL_MS));
	clock.set(AT + QUESTION_CHECK_INTERVAL_MS);
	const a = await store.claimChecks(20);
	const b = await makeQuestionStore({ redis, now: () => AT + QUESTION_CHECK_INTERVAL_MS, prefix: PREFIX }).claimChecks(20);
	assert.ok(a.ids.includes(record.id));
	assert.equal(b.ids.includes(record.id), false, "the second worker's tick does not read the same item");
	assert.equal(await redis.zscore(keys.check, record.id), String(AT + 2 * QUESTION_CHECK_INTERVAL_MS));
	assert.deepEqual(await store.claimChecks(21), { refused: "limit-invalid" }, "twenty reads a tick at most");
});

test("a record of a newer version is read as newer and never changed", { skip }, async () => {
	const { store, repo } = await setup();
	const id = questionId(ask(repo));
	await redis.set(keys.record(id), JSON.stringify({ version: 2, id, state: "open" }));
	assert.deepEqual(await store.read(id), { ok: true, newer: true, record: null });
	assert.deepEqual(await store.publish(ask(repo)), { refused: "question-newer" });
	assert.deepEqual(await store.withdraw({ id, cause: "operator", by: "h" }), { refused: "question-newer" });
	await redis.set(keys.record(id), "{");
	assert.deepEqual(await store.read(id), { refused: "state-invalid" });
});
