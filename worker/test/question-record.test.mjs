import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { queueKey } from "../src/bullmq-internals.mjs";
import { QUESTION_NEXT_SETTLE_MS,
	exposedQuestion,
	makeQuestionStore,
	publicQuestion,
	QUESTION_CHECK_INTERVAL_MS,
	QUESTION_EXPIRY_MS,
	QUESTION_FINISHED_TTL_MS,
	QUESTION_PREFIX,
	questionId,
	questionItemKey,
	questionChoicesOf,
	questionKeys,
	questionRecordVersionFor,
	questionResidentOf,
	questionSubjectKey,
	QUESTION_CAP_PER_FLOW,
	QUESTION_CLOSE_CAUSES,
	QUESTION_RECORD_MODES,
	residentQuestionId,
	residentQuestionWordsOf,
} from "../src/question-record.mjs";
import { semanticItemOf } from "../src/forges.mjs";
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
	assert.deepEqual(exposedQuestion(JSON.stringify({ version: 11, id: "a".repeat(64) })), { newer: true, id: "a".repeat(64) });
	assert.equal(exposedQuestion("{"), null);
	assert.equal(exposedQuestion(JSON.stringify({ version: 1, id: "x" })), null);
	const record = { version: 1, id: "b".repeat(64), state: "open", mode: "fresh", kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, flow: "f", key: "k", cue: "decision", options: "free-text", generation: 1, askCount: 1, askedRunId: "run-1", askedAt: AT, expiresAt: AT + 1, runs: ["run-1"], text: "PRIVATE", commentId: "42", continueJobJson: "{\"kind\":\"github\"}", sessionKey: "s" };
	const exposed = exposedQuestion(JSON.stringify(record));
	assert.deepEqual(exposed.continueJob, { kind: "github" });
	const shown = JSON.stringify(publicQuestion(exposed));
	for (const secret of ["PRIVATE", "\"42\"", "continueJob", "sessionKey"]) assert.equal(shown.includes(secret), false, secret);
});

test("issue #1461: the public shape of a flow's question carries when it opened under its key, which a re-ask leaves, and a record without one carries none", () => {
	const record = { version: 1, id: "b".repeat(64), state: "open", mode: "fresh", kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, flow: "f", key: "k", cue: "decision", options: "free-text", generation: 3, askCount: 3, askedRunId: "run-3", askedAt: AT, firstAskedAt: AT - 7_200_000, openedAt: AT - 7_200_000, expiresAt: AT + 1, runs: ["run-3", "run-2", "run-1"], text: "PRIVATE" };
	const shown = publicQuestion(exposedQuestion(JSON.stringify(record)));
	assert.deepEqual([shown.askedAt, shown.firstAskedAt, shown.openedAt], [AT, AT - 7_200_000, AT - 7_200_000]);
	assert.equal(Object.hasOwn(publicQuestion(exposedQuestion(JSON.stringify({ ...record, openedAt: undefined }))), "openedAt"), false);
	assert.equal(Object.hasOwn(publicQuestion(exposedQuestion(JSON.stringify({ ...record, openedAt: "yesterday" }))), "openedAt"), false, "a time or nothing");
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
	// Before its container started, nobody has used the answer, and no other ask takes its place.
	assert.equal((await store.publish(ask(repo, { runId: "run-8" }))).role, "kept");
	assert.equal((await store.claim({ id: record.id, generation: 1, jobId: "cont-job-1", started: true })).wrote, true);
	// A re-ask after the continuation started, and is over, reopens the record under a new generation, and that is a new question.
	const reopened = await store.publish(ask(repo, { runId: "run-9" }));
	assert.equal(reopened.role, "reopened");
	assert.equal(reopened.record.generation, 2);
	assert.equal(reopened.record.askCount, 1);
	assert.equal(reopened.record.answer, undefined);
	assert.equal(await redis.pttl(keys.record(record.id)), -1, "reopened, it no longer expires as a key");
});

test("issue #1857: an answer that is taken while another ask is written is not lost, and one that an early release took holds no later ask back", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	await store.answer({ id: record.id, generation: 1, decisionId: "job-1", actor: { kind: "forge", id: "h1" }, text: "yes", continuation: "cont-1" });
	// Taken between the read and the write: the write sees another holder than it read, and looks again.
	let raced = false;
	const racing = makeQuestionStore({ now: clock.now, prefix: PREFIX, redis: new Proxy(redis, { get: (on, name) => name === "eval" && !raced
		? async (...args) => { raced = true; await store.claim({ id: record.id, generation: 1, jobId: "cont-1" }); return on.eval(...args); }
		: typeof on[name] === "function" ? on[name].bind(on) : on[name] }) });
	const got = await racing.publish(ask(repo, { runId: "run-2", text: "Another thing?" }));
	assert.deepEqual([raced, got.role, got.record.state], [true, "kept", "claimed"]);
	// No start, and on no list of the sweep.
	await redis.zrem(keys.check, record.id);
	assert.equal((await store.publish(ask(repo, { runId: "run-3", text: "Another thing?" }))).role, "reopened");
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

/** An answered question whose run waits for a slot, and what another run asks under its key. `job` is that run's in its queue: waiting, or over with `finished`. */
async function answeredAt10() {
	const all = await setup();
	const { store, clock, repo } = all;
	const cont = `cont-${randomBytes(6).toString("hex")}`;
	const { record } = await store.publish(ask(repo));
	clock.set(AT + 10);
	await store.answer({ id: record.id, generation: 1, decisionId: `job-${cont}`, actor: { kind: "forge", id: "h1" }, text: "yes", continuation: cont });
	clock.set(AT + 20);
	const other = (over = {}) => store.publish(ask(repo, { runId: "run-2", text: "Delete the old exports?", startedAt: AT + 11, ...over }));
	const made = [];
	const job = async (fields = {}, name = cont) => { made.push(queueKey("pi-jobs", name)); await redis.hset(made.at(-1), { data: "{}", ...fields }); };
	const over = (result = true, name = cont) => job({ finishedOn: String(AT + 30), ...(result ? { returnvalue: "{}" } : {}) }, name);
	const starts = async () => { await store.claim({ id: record.id, generation: 1, jobId: cont }); return store.claim({ id: record.id, generation: 1, jobId: cont, started: true }); };
	const clean = async () => { if (made.length > 0) await redis.del(...made); };
	return { ...all, id: record.id, cont, other, job, over, starts, clean, made, raw: async () => JSON.parse(await redis.get(keys.record(record.id))) };
}
const WAITS = { refused: "question-run-waits" };

test("issue #1857: another question of a run that began after the answer waits behind it, and opens once the run that took the answer is over", { skip }, async (t) => {
	const { store, clock, id, cont, other, job, over, clean, raw } = await answeredAt10();
	t.after(clean);
	const held = await other();
	assert.deepEqual([held.role, held.generation, held.record.state, held.record.generation, held.record.text, held.record.next], ["next", 2, "answered", 1, ask("r").text, true]);
	assert.equal((await raw()).version, 10, "an older build leaves it alone");
	assert.equal(JSON.stringify(held.record).includes("Delete the old exports?"), false, "its words are nobody's to read yet");
	assert.ok(await redis.pttl(keys.record(id)) > 0, "the answer's own time still runs");
	assert.deepEqual(await store.openNext({ id, generation: 1 }), WAITS, "the answer's run waits");
	await job();
	await store.claim({ id, generation: 1, jobId: cont });
	assert.deepEqual(await store.openNext({ id, generation: 1 }), WAITS, "taken, and its container may still not start");
	clock.set(AT + 30);
	await store.claim({ id, generation: 1, jobId: cont, started: true });
	assert.ok(await redis.zscore(keys.check, id), "the sweep looks at it, should nobody else open it");
	assert.deepEqual(await store.openNext({ id, generation: 1 }), WAITS, "at work, or to be tried again: the answer is that run's");
	await over();
	assert.deepEqual(await store.openNext({ id, generation: 2 }), { refused: "question-stale" });
	clock.set(AT + 40);
	const { role, record } = await store.openNext({ id, generation: 1 });
	assert.deepEqual([role, record.state, record.generation, record.askCount, record.text, record.askedRunId, record.askedAt, record.openedAt, record.answer, record.next], ["reopened", "open", 2, 1, "Delete the old exports?", "run-2", AT + 40, AT + 40, undefined, undefined], "a person is asked now");
	assert.deepEqual([await redis.zscore(keys.open, id), await redis.pttl(keys.record(id))], [String(AT + 40), -1]);
	assert.deepEqual(await store.openNext({ id, generation: 2 }), { refused: "question-none-next" }, "once");
	assert.equal(await redis.exists(`run:recover:claim:${cont}:1`, `run:recover:claim:${cont}:2`), 0, "and it wrote nothing in a recovery's place");
	// A run that began after it was asked takes it back, though it began before it opened.
	assert.equal((await store.withdraw({ id, cause: "flow", flow: "review", startedAt: AT + 21, by: "run-3" })).record.state, "withdrawn");
});

test("issue #1857: an answer's run that crashed keeps its answer: nothing opens while it is tried again, recovered, or may yet be", { skip }, async (t) => {
	const w = await answeredAt10();
	t.after(w.clean);
	const next = (ended) => w.store.openNext({ id: w.id, generation: 1, ended });
	await w.other();
	await w.starts();
	// It failed for good: whoever finds it stalled queues its recovery after that.
	await w.over(false);
	assert.deepEqual(await next(), WAITS);
	assert.equal(await redis.zscore(keys.check, w.id), String(AT + 30 + QUESTION_NEXT_SETTLE_MS), "looked at again when nobody can recover it any more");
	const claim = `run:recover:claim:${w.cont}:1`;
	w.made.push(claim);
	await redis.set(claim, "host-1");
	w.clock.set(AT + 30 + QUESTION_NEXT_SETTLE_MS);
	assert.deepEqual(await next(), WAITS, "its recovery is on its way");
	await w.job({}, `${w.cont}.r1`);
	assert.deepEqual(await next(), WAITS);
	assert.equal((await w.store.claim({ id: w.id, generation: 1, jobId: w.cont })).ok, true, "and has the answer");
	await w.store.claim({ id: w.id, generation: 1, jobId: w.cont, started: true });
	await w.over(true, `${w.cont}.r1`);
	assert.equal((await next()).record.text, "Delete the old exports?");
	// A recovery on another machine's own queue, which the record does not name: that job says so itself.
	const far = await answeredAt10();
	t.after(far.clean);
	await far.other();
	await far.starts();
	await far.over();
	far.made.push(`run:recover:claim:${far.cont}:1`);
	await redis.set(far.made.at(-1), "host-2");
	assert.deepEqual(await far.store.openNext({ id: far.id, generation: 1 }), WAITS);
	assert.deepEqual(await far.store.openNext({ id: far.id, generation: 1, ended: far.cont }), WAITS, "the run it goes on for says nothing of it");
	assert.equal((await far.store.openNext({ id: far.id, generation: 1, ended: `${far.cont}.r1` })).ok, true);
});

test("issue #1857: an answer that is taken and not used yet is not replaced either, by another question or by the same one", { skip }, async (t) => {
	const w = await answeredAt10();
	t.after(w.clean);
	await w.job();
	await w.store.claim({ id: w.id, generation: 1, jobId: w.cont });
	assert.equal((await w.other({ startedAt: AT + 9, text: ask("r").text })).role, "kept", "asked by a run that could not know of the answer");
	assert.equal((await w.other({ text: ask("r").text })).role, "kept");
	assert.equal((await w.other()).role, "next");
	assert.equal((await w.store.claim({ id: w.id, generation: 1, jobId: w.cont, started: true })).wrote, true, "its run has it still");
	// Nor where its job is gone before it started: the sweep gives the answer back.
	const lost = await answeredAt10();
	await lost.store.claim({ id: lost.id, generation: 1, jobId: lost.cont });
	assert.equal((await lost.other()).role, "next");
	// That run ends with a question of its own: it comes first, and the other one stays behind it.
	const own = await w.other({ runId: w.cont, text: "Keep the index?", startedAt: AT + 20 });
	assert.deepEqual([own.role, own.record.text, own.record.generation, own.record.next], ["reopened", "Keep the index?", 3, true]);
	// Once it is over, a later question under the key is a person's at once.
	const done = await answeredAt10();
	t.after(done.clean);
	await done.starts();
	await done.over();
	assert.equal((await done.other()).role, "reopened");
	const gone = await answeredAt10();
	await gone.starts();
	assert.equal((await gone.other()).role, "reopened", "and where the queue has let go of its job");
});

test("issue #1857: a question that waits keeps the generation its run was told, and no other question gets it", { skip }, async () => {
	const w = await answeredAt10();
	assert.deepEqual([(await w.other()).generation, (await w.other({ runId: "run-3", text: "And the newest?" })).generation], [2, 3]);
	await w.store.giveBack({ id: w.id, jobId: w.cont, reason: "budget" });
	const again = await w.other({ runId: "run-4", text: ask("r").text, startedAt: AT + 15 });
	assert.deepEqual([again.role, again.record.generation, again.record.next, again.record.same], ["re-asked", 4, true, { from: 1, to: 4 }]);
});

test("issue #1857: what a run that could not know of the answer asks is dropped as before, and so is the same question again", { skip }, async () => {
	const { other, raw } = await answeredAt10();
	for (const over of [{ startedAt: AT + 9 }, { startedAt: AT + 10 }, { startedAt: undefined }, { text: ask("r").text }]) {
		assert.equal((await other(over)).role, "kept", JSON.stringify(over));
		assert.deepEqual([(await raw()).next, (await raw()).version], [undefined, 1]);
	}
	assert.equal((await other({ startedAt: "soon" })).refused, "question-invalid");
});

test("issue #1857: an answer that is given back comes first, and what waits behind it stays there", { skip }, async () => {
	const { store, id, cont, other } = await answeredAt10();
	await other();
	await store.claim({ id, generation: 1, jobId: cont });
	const back = await store.giveBack({ id, jobId: cont, reason: "budget" });
	assert.deepEqual([back.record.state, back.record.generation, back.record.text, back.record.next], ["open", 1, ask("r").text, true]);
	assert.deepEqual(await store.openNext({ id, generation: 1 }), WAITS, "a person is asked the first one again");
	// A later run asks the one that waits: it is asked now, and not once more later.
	const asked = await other({ runId: "run-3", startedAt: AT + 19 });
	assert.deepEqual([asked.role, asked.record.text, asked.record.next], ["re-asked", "Delete the old exports?", undefined]);
});

test("issue #1857: it opens where the answer ended without a run, and goes with the item, with its place, and where a flow takes it back", { skip }, async () => {
	for (const end of [(s, id) => s.withdraw({ id, cause: "operator", by: "ops" }), (s, id, cont) => s.cancel({ id, jobId: cont })]) {
		const { store, clock, id, cont, other } = await answeredAt10();
		await other();
		assert.equal((await end(store, id, cont)).record.state, "withdrawn");
		assert.equal(await redis.zscore(keys.check, id), String(clock.now?.() ?? AT + 20), "the sweep's at once");
		assert.equal((await store.openNext({ id, generation: 1 })).record.text, "Delete the old exports?");
	}
	const closed = await answeredAt10();
	await closed.other();
	await closed.store.giveBack({ id: closed.id, jobId: closed.cont, reason: "item-closed" });
	assert.equal((await closed.store.close({ id: closed.id, cause: "merged" })).record.next, undefined);
	assert.equal(await redis.zscore(keys.check, closed.id), null);
	const taken = await answeredAt10();
	await taken.other();
	assert.deepEqual(await taken.store.withdraw({ id: taken.id, cause: "flow", flow: "review", startedAt: AT + 15, by: "run-3" }), { refused: "question-already-answered" }, "a run that began before it was asked");
	const gone = await taken.store.withdraw({ id: taken.id, cause: "flow", flow: "review", startedAt: AT + 21, by: "run-3" });
	assert.deepEqual([gone.record.state, gone.record.next], ["answered", undefined], "the answer still goes to its run");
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

test("issue #1436: a cancel ends the question its job carries the answer of: an answered one, an open one only where asked, a claimed one once its job is gone, and no other job's", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const id = record.id;
	assert.deepEqual(await store.cancel({ id, jobId: "job-a", generation: 1 }), { refused: "question-not-answered" });
	assert.deepEqual(await store.cancel({ id, jobId: "job-a", generation: 2, open: true }), { refused: "question-stale" });
	assert.deepEqual(await store.cancel({ id, jobId: "not a job" }), { refused: "job-invalid" });
	assert.deepEqual(await store.cancel({ id, jobId: "job-a", by: "somebody" }), { refused: "job-invalid" });
	assert.deepEqual(await store.withdraw({ id, cause: "cancel" }), { refused: "withdraw-invalid" }, "only a cancel ends a question as one");
	const answer = { id, generation: 1, decisionId: "job-a", actor: { kind: "operator", id: "h" }, text: "ok", continuation: "cont-a" };
	assert.equal((await store.answer(answer)).ok, true);
	assert.deepEqual(await store.cancel({ id, jobId: "job-b", open: true }), { refused: "question-already-answered" }, "another answer's job");
	clock.set(AT + 5);
	const ended = await store.cancel({ id, jobId: "cont-a", generation: 1 });
	assert.deepEqual([ended.record.state, ended.record.closed, ended.record.answer.text], ["withdrawn", { cause: "cancel", at: AT + 5 }, "ok"]);
	for (const index of [keys.open, keys.due, keys.check]) assert.equal(await redis.zscore(index, id), null, index);
	assert.ok((await redis.pttl(keys.record(id))) > 0);
	clock.set(AT + 9);
	assert.deepEqual(await store.cancel({ id, jobId: "cont-a", generation: 1 }), ended, "cancelled twice is cancelled once");
	assert.deepEqual(await store.claim({ id, generation: 1, jobId: "cont-a" }), { refused: "question-closed" }, "its run starts nothing");
	assert.equal(publicQuestion(ended.record).closed.agent, undefined);
	// Asked again, answered and claimed: only its own run's cancel ends it, and only once that job is gone.
	assert.equal((await store.publish(ask(repo, { runId: "run-2" }))).role, "reopened");
	assert.equal((await store.answer({ ...answer, generation: 2, decisionId: "job-c", continuation: "cont-c" })).ok, true);
	assert.equal((await store.claim({ id, generation: 2, jobId: "cont-c" })).ok, true);
	assert.deepEqual(await store.cancel({ id, jobId: "cont-c" }), { refused: "question-claimed" }, "its run may be on its way");
	assert.deepEqual(await store.cancel({ id, jobId: "job-c", removed: true }), { refused: "question-already-answered" }, "the answer's own job ends nothing its run has taken");
	const gone = await store.cancel({ id, jobId: "cont-c", removed: true, by: "agent" });
	assert.deepEqual([gone.record.closed.cause, gone.record.closed.by, publicQuestion(gone.record).closed], ["cancel", "agent", { cause: "cancel", at: AT + 9, agent: true }]);
	await store.publish(ask(repo, { key: "b", runId: "run-b" }));
	const closed = questionId(ask(repo, { key: "b" }));
	assert.equal((await store.close({ id: closed, cause: "merged" })).ok, true);
	assert.deepEqual(await store.cancel({ id: closed, jobId: "job-a", open: true, removed: true }), { refused: "question-closed" });
});

test("issue #1357: an operator withdraws a claimed question whose new run's job is gone, judged in the step that ends it, and never one whose job exists", { skip }, async () => {
	const { store, repo } = await setup();
	const { record } = await store.publish(ask(repo, { queue: "pi-jobs@q-lost" }));
	const id = record.id, run = `cont-${randomBytes(6).toString("hex")}`, job = `bull:pi-jobs@q-lost:${run}`;
	const withdraw = (over = {}) => store.withdraw({ id, cause: "operator", by: "h", generation: 1, lost: run, ...over });
	await store.answer({ id, generation: 1, decisionId: "job-a", actor: { kind: "operator", id: "h" }, text: "ok", continuation: run });
	assert.equal((await store.claim({ id, generation: 1, jobId: run })).ok, true);
	const claimed = (await store.read(id)).record;
	// On the queue its record names, or on the shared one.
	for (const at of [job, `bull:pi-jobs:${run}`]) {
		await redis.hset(at, "name", "github");
		assert.deepEqual(await store.taken(claimed), { ok: true, gone: false }, at);
		assert.deepEqual(await withdraw(), { refused: "job-exists" }, at);
		await redis.del(at);
	}
	assert.deepEqual(await store.taken(claimed), { ok: true, gone: true });
	assert.deepEqual(await store.withdraw({ id, cause: "operator", by: "h", generation: 1 }), { refused: "question-already-answered" }, "only where the caller says its run is lost");
	assert.deepEqual(await withdraw({ lost: "another-run" }), { refused: "question-already-answered" });
	for (const cause of ["policy", "flow"]) assert.deepEqual(await withdraw({ cause, flow: "review", startedAt: AT }), { refused: "withdraw-invalid" }, cause);
	assert.deepEqual((await store.read(id)).record, claimed, "nothing of it changed");
	const ended = await withdraw();
	assert.deepEqual([ended.record.state, ended.record.closed.cause, ended.record.answer.text], ["withdrawn", "operator", "ok"]);
	assert.deepEqual(await store.taken(ended.record), { ok: true, gone: false }, "an ended question has no run to lose");
	assert.equal((await store.publish(ask(repo, { runId: "run-2" }))).role, "reopened", "and its flow asks again");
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
	await redis.set(keys.record(id), JSON.stringify({ version: 11, id, state: "open" }));
	assert.deepEqual(await store.read(id), { ok: true, newer: true, record: null });
	assert.deepEqual(await store.publish(ask(repo)), { refused: "question-newer" });
	assert.deepEqual(await store.withdraw({ id, cause: "operator", by: "h" }), { refused: "question-newer" });
	await redis.set(keys.record(id), "{");
	assert.deepEqual(await store.read(id), { refused: "state-invalid" });
});

// --- issue #1165: a choice question's record ---

const CHOICES = [{ key: "fix", label: "Fix it now" }, { key: "review", label: "Ask for a review" }, { key: "skip", label: "Leave it" }];
const choiceAsk = (repo, over = {}) => ask(repo, { key: "triage", cue: "decision", options: "choice", choices: CHOICES, text: "Fix, review or skip?", ...over });

test("issue #1165: a choice record is written at version 2 and every other one stays at 1, never lowered once raised", { skip }, async () => {
	const { store, clock, repo } = await setup();
	assert.equal(questionRecordVersionFor({ options: "choice" }), 2);
	assert.equal(questionRecordVersionFor({ options: "free-text" }), 1);
	const plain = await store.publish(ask(repo));
	assert.equal(plain.record.version, 1, "a record of today's content stays at 1, so an older console reads it");
	assert.equal(JSON.parse(await redis.get(keys.record(plain.record.id))).version, 1);
	// A version 1 record asked again as a choice question becomes version 2, with its choices.
	const first = await store.publish(choiceAsk(repo, { options: "free-text", choices: undefined }));
	assert.equal(first.record.version, 1);
	clock.set(AT + 60_000);
	const again = await store.publish(choiceAsk(repo, { runId: "run-2" }));
	assert.equal(again.role, "re-asked");
	assert.equal(again.record.version, 2);
	assert.deepEqual(again.record.choices, CHOICES);
	const stored = JSON.parse(await redis.get(keys.record(again.record.id)));
	assert.equal(stored.version, 2);
	assert.deepEqual(stored.choices, CHOICES);
	// Asked once more without a choice: its choices go, its version stays (an older console never reads it again).
	const plainAgain = await store.publish(choiceAsk(repo, { runId: "run-3", options: "free-text", choices: undefined }));
	assert.equal(plainAgain.record.version, 2);
	assert.equal(plainAgain.record.choices, undefined);
	assert.equal(JSON.parse(await redis.get(keys.record(again.record.id))).choices, undefined);
	// A record that opens as a choice question is version 2 from the start, and reads back.
	const opened = await store.publish(choiceAsk(repo, { key: "second" }));
	assert.equal(opened.role, "opened");
	assert.equal(opened.record.version, 2);
	assert.deepEqual((await store.read(opened.record.id)).record.choices, CHOICES);
	assert.equal((await store.readMany([opened.record.id, plain.record.id])).ok, true, "a console of this release reads both");
});

test("issue #1165: a choice question is answered with a key it lists at that generation, and only it takes a choice", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(choiceAsk(repo));
	const answer = (decisionId, over = {}) => store.answer({ id: record.id, generation: 1, decisionId, actor: { kind: "forge", id: "h1" }, choice: "fix", text: "/choose fix", continuation: `cont-${decisionId}`, ...over });
	assert.deepEqual(await answer("j-1", { choice: "later" }), { refused: "question-choice-invalid" }, "a key the question does not list");
	assert.deepEqual(await answer("j-1", { choice: null, text: " \n" }), { refused: "question-choice-invalid" }, "no choice and no words");
	assert.deepEqual(await answer("j-1", { choice: "Fix" }), { refused: "answer-invalid" }, "a key outside the pattern never reaches the script");
	assert.deepEqual(await answer("j-1", { decision: "approved" }), { refused: "answer-invalid" }, "a decision and a choice together");
	clock.set(AT + 60_000);
	await store.publish(choiceAsk(repo, { runId: "run-2", choices: [CHOICES[1], CHOICES[2]] }));
	assert.deepEqual(await answer("j-1"), { refused: "question-stale" }, "the generation the page drew");
	assert.deepEqual(await answer("j-1", { generation: 2 }), { refused: "question-choice-invalid" }, "fix was dropped when it was asked again");
	const answered = await answer("j-1", { generation: 2, choice: "review", text: "/choose review" });
	assert.equal(answered.ok, true);
	assert.equal(answered.record.answer.choice, "review");
	assert.equal(answered.record.answer.decision, undefined);
	assert.equal(JSON.parse(await redis.get(keys.record(record.id))).answer.choice, "review");
	// An approve-decline record takes no choice, a free-text one neither.
	for (const options of ["approve-decline", "free-text"]) {
		const other = await store.publish(ask(repo, { key: `other-${options}`, options }));
		assert.deepEqual(await store.answer({ id: other.record.id, generation: 1, decisionId: `j-${options}`, actor: { kind: "forge", id: "h1" }, choice: "fix", text: "/choose fix", continuation: "c" }), { refused: "question-choice-invalid" }, options);
	}
});

test("issue #1566: a person's own words answer a fresh choice question in place of a choice; the record names none and still reads back", { skip }, async () => {
	const { store, repo } = await setup();
	for (const [i, kind] of ["forge", "operator"].entries()) {
		const { record } = await store.publish(choiceAsk(repo, { key: `own-${kind}` }));
		const got = await store.answer({ id: record.id, generation: 1, decisionId: `o-${i}`, actor: { kind, id: "h1" }, text: "Neither: move the test out of the way.", continuation: `cont-${i}` });
		assert.deepEqual([got.ok, got.record?.state, got.record?.answer.text, got.record?.answer.choice, got.record?.choices], [true, "answered", "Neither: move the test out of the way.", undefined, CHOICES], kind);
		assert.deepEqual((await store.read(record.id)).record.answer, got.record.answer);
	}
});

test("issue #1165: the public shape carries the choice keys alone, an operator's read the labels, and a record that breaks the rule reads as nothing", () => {
	const base = { version: 2, id: "c".repeat(64), state: "answered", mode: "fresh", kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, flow: "f", key: "triage", cue: "decision", options: "choice", choices: CHOICES, generation: 1, askCount: 1, askedRunId: "run-1", askedAt: AT, expiresAt: AT + 1, runs: ["run-1"], text: "PRIVATE", answer: { decisionId: "d", actor: { kind: "forge", id: "h" }, text: "/choose fix", choice: "fix", at: AT, continuation: "c" } };
	const exposed = exposedQuestion(JSON.stringify(base));
	assert.deepEqual(exposed.choices, CHOICES);
	const shown = publicQuestion(exposed);
	assert.deepEqual(shown.choiceKeys, ["fix", "review", "skip"]);
	assert.equal(shown.answer.choice, "fix");
	for (const label of CHOICES.map((c) => c.label)) assert.equal(JSON.stringify(shown).includes(label), false, label);
	assert.deepEqual(questionChoicesOf(exposed), CHOICES);
	assert.equal(questionChoicesOf({ ...exposed, options: "free-text" }), null);
	assert.equal(publicQuestion(exposedQuestion(JSON.stringify({ ...base, options: "free-text", choices: undefined, answer: undefined }))).choiceKeys, undefined);
	const broken = {
		"a choice record at version 1": { version: 1 },
		"a choice record without choices": { choices: undefined },
		"choices on a free-text record": { options: "free-text", answer: undefined },
		"one choice": { choices: CHOICES.slice(0, 1), answer: undefined },
		"an answer naming a key it does not list": { answer: { ...base.answer, choice: "later" } },
	};
	for (const [why, over] of Object.entries(broken)) assert.equal(exposedQuestion(JSON.stringify({ ...base, ...over })), null, why);
	assert.deepEqual(exposedQuestion(JSON.stringify({ ...base, version: 11 })), { newer: true, id: base.id }, "a version above 10 is newer");
});

// --- issue #1166: a resident's question, asked by its living page and answered on a console into its /inbox ---

const DIGEST = (n) => String(n).repeat(64).slice(0, 64);
const residentAsk = (name, over = {}) => ({ resident: name, key: "route", cue: "decision", options: "approve-decline", text: "Queue acme/api#140 as a fix?", item: "github:acme/api#140", mode: "page", runId: DIGEST("a"), at: AT, worker: "mini2", ...over });
const residentName = () => `tri-${randomBytes(4).toString("hex")}`;
const operator = (by = "rob") => ({ actor: { kind: "operator", id: "h-op" }, by });

test("issue #1166: a resident's question is keyed by its name and key, in a subject set of its own, mode page and version 2; its public shape names the resident and carries no words", () => {
	const id = residentQuestionId("triage", "route");
	assert.match(id, /^[a-f0-9]{64}$/);
	assert.notEqual(residentQuestionId("triage", "other"), id);
	assert.notEqual(residentQuestionId("labeler", "route"), id);
	for (const [name, key] of [["Triage", "route"], ["pi-x", "route"], ["triage", "Route"], ["triage", ""]]) assert.equal(residentQuestionId(name, key), null, `${name} ${key}`);
	assert.deepEqual(questionResidentOf({ mode: "page", resident: "triage" }), { resident: "triage" });
	assert.equal(questionResidentOf({ mode: "fresh", resident: "triage" }), null, "only a record of the page mode has a resident");
	assert.match(questionSubjectKey({ mode: "page", resident: "triage" }), /^run:question:item:[a-f0-9]{64}$/);
	assert.notEqual(questionSubjectKey({ mode: "page", resident: "triage" }), questionItemKey({ kind: "github", repo: "o/r", target: { type: "issue", number: 1 } }));
	assert.deepEqual([...QUESTION_RECORD_MODES], ["resume", "fresh", "page"]);
	assert.equal(questionRecordVersionFor({ options: "free-text", resident: "triage" }), 2);
	assert.equal(questionRecordVersionFor({ options: "choice", resident: "triage" }), 2);
	assert.ok(QUESTION_CLOSE_CAUSES.withdrawn.includes("page") && QUESTION_CLOSE_CAUSES.closed.includes("page"));
	const record = { version: 2, id, state: "claimed", mode: "page", resident: "triage", key: "route", cue: "decision", options: "approve-decline", generation: 2, askCount: 1, askedRunId: DIGEST("a"), askedAt: AT, expiresAt: AT + 1, runs: [], text: "PRIVATE question", item: "github:acme/api#140", worker: "mini2", answer: { decisionId: "console-1", actor: { kind: "operator", id: "h" }, by: "rob", text: "PRIVATE reason", decision: "declined", at: AT, claimBy: AT + 2, delivered: { seq: 3, at: AT + 5 } } };
	const exposed = exposedQuestion(JSON.stringify(record));
	assert.equal(exposed.resident, "triage");
	const shown = publicQuestion(exposed);
	assert.deepEqual(shown.answer, { at: AT, actorKind: "operator", decision: "declined", deliveredAt: AT + 5 });
	assert.equal(shown.resident, "triage");
	for (const secret of ["PRIVATE", "rob", "acme/api", "\"seq\"", "kind\":\"github"]) assert.equal(JSON.stringify(shown).includes(secret), false, secret);
	assert.deepEqual(residentQuestionWordsOf(exposed), { resident: "triage", text: "PRIVATE question", item: "github:acme/api#140", choices: null, answer: { by: "rob", at: AT, decision: "declined", choice: null, text: "PRIVATE reason", deliveredAt: AT + 5 } }, "who answered, what and when: an operator's read");
	assert.equal(residentQuestionWordsOf({ ...exposed, mode: "fresh" }), null);
	for (const [why, over] of Object.entries({ "version 1": { version: 1 }, "an item's fields": { kind: "github" }, "a flow": { flow: "f" }, "no resident": { resident: undefined }, "a name that is not one": { resident: "Tri" }, "an item that is not one": { item: "acme" }, "an answerer that is not a token's name": { answer: { ...record.answer, by: "Rob Boerman" } } })) assert.equal(exposedQuestion(JSON.stringify({ ...record, ...over })), null, why);
	assert.equal(exposedQuestion(JSON.stringify({ ...record, mode: "fresh", kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, flow: "f", resident: "triage" })), null, "an item's record with a resident is no record");
});

test("issue #1166: a page read every minute changes nothing in any state; a changed block asks again with a new generation and an answer to the older one is refused; a block back after it left opens again; every write is behind the holder's lease", { skip }, async () => {
	const { store, clock } = await setup();
	const name = residentName();
	const fenceKey = `${PREFIX}lease:${name}`;
	await redis.set(fenceKey, "1:mini2:u");
	const fence = { key: fenceKey, value: "1:mini2:u" };
	assert.deepEqual(await store.publish(residentAsk(name)), { refused: "question-fenced" }, "a resident's ask comes from its holder only");
	assert.deepEqual(await store.publish(residentAsk(name), { fence: { ...fence, value: "2:mini3:v" } }), { refused: "question-fenced" }, "a holder that lost its lease writes nothing");
	assert.deepEqual((await store.onResident(name)).records, []);
	const first = await store.publish(residentAsk(name), { fence });
	assert.equal(first.role, "opened");
	assert.deepEqual([first.record.version, first.record.generation, first.record.mode, first.record.askedRunId, first.record.runs, first.record.worker, first.record.expiresAt], [2, 1, "page", DIGEST("a"), [], "mini2", AT + QUESTION_EXPIRY_MS]);
	assert.equal(first.record.id, residentQuestionId(name, "route"));
	clock.set(AT + 60_000);
	assert.equal((await store.publish(residentAsk(name, { at: AT + 60_000 }), { fence })).role, "unchanged", "the same block a minute later");
	assert.equal((await store.read(first.record.id)).record.askedAt, AT, "nothing moved");
	const answered = await store.answer({ id: first.record.id, generation: 1, decisionId: "console-a1", decision: "approved", ...operator() });
	assert.equal(answered.record.state, "answered");
	assert.equal(answered.record.answer.by, "rob");
	assert.deepEqual((await store.onResident(name)).records.map((r) => r.state), ["answered"], "an answered question stays in the resident's set for its delivery");
	assert.equal((await store.publish(residentAsk(name), { fence })).role, "unchanged", "answered, the same block changes nothing");
	// A changed block asks again: the answer was to another question.
	const changed = await store.publish(residentAsk(name, { text: "Queue acme/api#140 as a review?", runId: DIGEST("b") }), { fence });
	assert.deepEqual([changed.role, changed.record.generation, changed.record.state, changed.record.answer], ["reopened", 2, "open", undefined]);
	assert.deepEqual(await store.answer({ id: first.record.id, generation: 1, decisionId: "console-a2", decision: "approved", ...operator() }), { refused: "question-stale" }, "an answer drawn on the older question is refused");
	const reasked = await store.publish(residentAsk(name, { runId: DIGEST("c") }), { fence });
	assert.deepEqual([reasked.role, reasked.record.generation, reasked.record.askCount], ["re-asked", 3, 2]);
	// Left the page, then back with the same words: opened again; withdrawn by its entry, likewise.
	assert.equal((await store.withdraw({ id: first.record.id, cause: "page", fence })).record.closed.cause, "page");
	assert.deepEqual((await store.onResident(name)).records, [], "a withdrawn question leaves the set");
	const back = await store.publish(residentAsk(name, { runId: DIGEST("c") }), { fence });
	assert.deepEqual([back.role, back.record.generation, back.record.state], ["reopened", 4, "open"]);
	assert.equal((await store.withdraw({ id: first.record.id, cause: "policy", fence })).ok, true);
	assert.equal((await store.publish(residentAsk(name, { runId: DIGEST("c") }), { fence })).role, "reopened", "its entry asking again opens it again");
	// Expired: the same block changes nothing (it is not asked again every minute for 30 days more).
	clock.set(AT + 60_000 + QUESTION_EXPIRY_MS);
	assert.equal((await store.expire(first.record.id)).record.state, "expired");
	assert.equal((await store.publish(residentAsk(name, { runId: DIGEST("c"), at: clock.now() }), { fence })).role, "unchanged");
});

test("issue #1166: only an operator answers a resident's question, by its options, once; it is delivered once behind the lease, closed when its block leaves; an operator's or a flow's withdraw is refused", { skip }, async () => {
	const { store, clock } = await setup();
	const name = residentName();
	const fenceKey = `${PREFIX}lease:${name}`;
	await redis.set(fenceKey, "1:mini2:u");
	const fence = { key: fenceKey, value: "1:mini2:u" };
	const { record } = await store.publish(residentAsk(name), { fence });
	const id = record.id;
	for (const actor of [{ kind: "forge", id: "h" }, { kind: "panel", id: "h" }]) assert.deepEqual(await store.answer({ id, generation: 1, decisionId: `x-${actor.kind}`, decision: "approved", actor, by: "rob" }), { refused: "question-actor" }, `a ${actor.kind} answer is refused`);
	assert.deepEqual(await store.answer({ id, generation: 1, decisionId: "x-nobody", decision: "approved", actor: { kind: "operator", id: "h" } }), { refused: "question-actor" }, "an answer with no console name is refused");
	assert.deepEqual(await store.answer({ id, generation: 1, decisionId: "x-text", text: "yes", ...operator() }), { refused: "answer-invalid" }, "approve-decline takes a decision");
	assert.deepEqual(await store.answer({ id, generation: 1, decisionId: "x-by", decision: "approved", actor: { kind: "operator", id: "h" }, by: "Not A Name" }), { refused: "answer-invalid" });
	assert.deepEqual(await store.cancel({ id, jobId: "gh-1", open: true, removed: true }), { refused: "question-resident" }, "no job carries a resident's answer");
	for (const cause of ["operator", "flow"]) assert.deepEqual(await store.withdraw({ id, cause, by: "x", ...(cause === "flow" ? { flow: "f", startedAt: AT + 1 } : {}) }), { refused: "question-resident" }, `${cause}: a resident's question goes when it leaves its page`);
	assert.deepEqual(await store.close({ id, cause: "page", fence }), { refused: "question-closed" }, "an open one leaving is withdrawn, never closed");
	assert.deepEqual(await store.deliver({ id, generation: 1, seq: 1, fence }), { refused: "question-not-answered" });
	clock.set(AT + 1000);
	const answered = await store.answer({ id, generation: 1, decisionId: "console-1", decision: "declined", text: "  no steps to reproduce \u0007", ...operator() });
	assert.deepEqual([answered.record.answer.decision, answered.record.answer.text, answered.record.answer.by, answered.record.answer.continuation], ["declined", "  no steps to reproduce ", "rob", undefined]);
	assert.equal((await store.answer({ id, generation: 1, decisionId: "console-1", decision: "declined", text: "no", ...operator() })).ok, true, "the same confirm again is the same answer");
	assert.deepEqual(await store.answer({ id, generation: 1, decisionId: "console-2", decision: "approved", ...operator("ann") }), { refused: "question-already-answered" }, "a replayed answer is refused");
	assert.deepEqual(await store.deliver({ id, generation: 1, seq: 1 }), { refused: "question-fenced" }, "a delivery needs the lease");
	assert.deepEqual(await store.deliver({ id, generation: 1, seq: 1, fence: { ...fence, value: "2:mini3:v" } }), { refused: "question-fenced" });
	assert.deepEqual(await store.deliver({ id, generation: 2, seq: 1, fence }), { refused: "question-stale" });
	clock.set(AT + 2000);
	const delivered = await store.deliver({ id, generation: 1, seq: 1, fence });
	assert.deepEqual([delivered.record.state, delivered.record.answer.delivered], ["claimed", { seq: 1, at: AT + 2000 }]);
	assert.equal((await store.deliver({ id, generation: 1, seq: 1, fence })).ok, true, "the same file again is the same delivery");
	assert.deepEqual(await store.deliver({ id, generation: 1, seq: 2, fence }), { refused: "question-closed" }, "never delivered twice");
	assert.ok((await redis.pttl(keys.record(id))) > 0, "a delivered record keeps the finished life");
	assert.deepEqual((await store.onResident(name)).records.map((r) => r.state), ["claimed"], "and stays in the set until its block leaves");
	assert.deepEqual(await store.withdraw({ id, cause: "policy", fence }), { refused: "question-already-answered" }, "its entry stopping does not take a delivered answer back");
	const closed = await store.close({ id, cause: "page", fence });
	assert.deepEqual([closed.record.state, closed.record.closed.cause, closed.record.answer.by], ["closed", "page", "rob"], "closed by the page, who answered still readable");
	assert.deepEqual((await store.onResident(name)).records, []);
	// A forge record takes none of these moves.
	const forge = await store.publish(ask(`org/q-${randomBytes(4).toString("hex")}`));
	assert.deepEqual(await store.withdraw({ id: forge.record.id, cause: "page", fence }), { refused: "question-mode" });
	assert.deepEqual(await store.close({ id: forge.record.id, cause: "page", fence }), { refused: "question-closed" });
	assert.deepEqual(await store.answer({ id: forge.record.id, generation: 1, decisionId: "x-nocont", decision: "approved", actor: { kind: "operator", id: "h" } }), { refused: "answer-invalid" }, "a fresh record still needs its continuation");
});

test("issue #1166: an answered resident's question not delivered within 30 days expires unclaimed; a free-text and a choice question take their answers; the open cap is never reached by one page", { skip }, async () => {
	const { store, clock } = await setup();
	const name = residentName();
	const fenceKey = `${PREFIX}lease:${name}`;
	await redis.set(fenceKey, "1:mini2:u");
	const fence = { key: fenceKey, value: "1:mini2:u" };
	const text = await store.publish(residentAsk(name, { key: "why", options: "free-text", item: undefined }), { fence });
	const choice = await store.publish(residentAsk(name, { key: "queue", options: "choice", choices: [{ key: "fix", label: "Queue a fix" }, { key: "skip", label: "Leave it" }] }), { fence });
	const third = await store.publish(residentAsk(name, { key: "third" }), { fence });
	assert.deepEqual([text.superseded, choice.superseded, third.superseded], [[], [], []], "three open questions of one resident supersede none");
	assert.ok(QUESTION_CAP_PER_FLOW >= 3);
	assert.deepEqual(await store.answer({ id: text.record.id, generation: 1, decisionId: "c-empty", text: "", ...operator() }), { refused: "answer-invalid" }, "a free-text answer has words");
	assert.deepEqual(await store.answer({ id: choice.record.id, generation: 1, decisionId: "c-bad", choice: "later", ...operator() }), { refused: "question-choice-invalid" });
	assert.deepEqual(await store.answer({ id: choice.record.id, generation: 1, decisionId: "c-words", text: "Neither", ...operator() }), { refused: "question-choice-invalid" }, "a resident's program reads a key, so its question takes no other words (issue #1566)");
	assert.equal((await store.answer({ id: choice.record.id, generation: 1, decisionId: "c-ok", choice: "skip", ...operator() })).record.answer.choice, "skip");
	assert.equal((await store.answer({ id: text.record.id, generation: 1, decisionId: "c-t", text: "Because the label is wrong.", ...operator() })).record.state, "answered");
	clock.set(AT + QUESTION_EXPIRY_MS - 1);
	assert.deepEqual(await store.expire(text.record.id), { refused: "question-not-expired" });
	clock.set(AT + QUESTION_EXPIRY_MS);
	const expired = await store.expire(text.record.id);
	assert.deepEqual([expired.record.state, expired.record.closed.cause], ["expired", "unclaimed"]);
	assert.deepEqual((await store.onResident(name)).records.map((r) => r.key).sort(), ["queue", "third"]);
});

test("issue #1166: status --target's read skips a resident's question, so an item's questions are listed beside one, never failed by it", { skip }, async () => {
	const { store, repo } = await setup();
	const name = residentName();
	const fenceKey = `${PREFIX}lease:${name}`;
	await redis.set(fenceKey, "1:mini2:u");
	await store.publish(residentAsk(name), { fence: { key: fenceKey, value: "1:mini2:u" } });
	const forge = await store.publish(ask(repo));
	const item = semanticItemOf("github", repo, { type: "pull_request", number: 1360 });
	const got = await store.openForItemName(item, { itemName: (record) => semanticItemOf(record.kind, record.repo, record.target) });
	assert.equal(got.ok, true, JSON.stringify(got));
	assert.deepEqual(got.questions.map((q) => q.id), [forge.record.id]);
	assert.equal(got.unreadable, 0);
});

// --- issue #1462: a resident's To do, asked on a version 2 page, ticked, held and reported on a console into its /inbox ---

const residentTodo = (name, over = {}) => residentAsk(name, { key: "web-access", cue: "action", options: "todo", text: "Add acme/web to labeler's App?", item: undefined, request: { priority: "high", todo: { steps: ["Open acme's installed Apps", "Add acme/web"], neededBy: { date: "2026-12-10", why: "3 issues wait" }, report: { reference: "the App's name", note: true } } }, ...over });

test("issue #1462: a resident's To do is a version 4 record: a reader of #1470 reads it as newer, this one as a To do whose public shape counts its steps", () => {
	assert.equal(questionRecordVersionFor({ options: "todo", cue: "action", resident: "triage" }), 4);
	const id = residentQuestionId("triage", "web-access");
	const record = { version: 4, id, state: "open", mode: "page", resident: "triage", key: "web-access", cue: "action", options: "todo", generation: 1, askCount: 1, askedRunId: DIGEST("a"), askedAt: AT, expiresAt: AT + 1, runs: [], text: "PRIVATE ask", worker: "mini2", todo: { steps: ["PRIVATE step one", "PRIVATE step two"], neededBy: { date: "2026-12-10", why: "PRIVATE why" } }, ticks: [{ step: 2, at: AT, by: "rob" }] };
	const exposed = exposedQuestion(JSON.stringify(record));
	assert.equal(exposed.options, "todo");
	const shown = publicQuestion(exposed);
	assert.deepEqual(shown.todo, { steps: 2, ticked: 1, neededBy: "2026-12-10" });
	for (const secret of ["PRIVATE", "rob"]) assert.equal(JSON.stringify(shown).includes(secret), false, secret);
	assert.deepEqual(exposedQuestion(JSON.stringify(record), 3), { newer: true, id }, "a build of #1470 reads it as newer, never as broken");
	for (const [why, over] of Object.entries({ "version 3": { version: 3 }, "a saved conversation's end": { sessionUntil: AT + 1 } })) assert.equal(exposedQuestion(JSON.stringify({ ...record, ...over })), null, why);
});

test("issue #1462: a resident's To do is ticked, held and reported by an operator alone, its report delivered once behind the lease, with no run", { skip }, async () => {
	const { store, clock } = await setup();
	const name = residentName();
	const fenceKey = `${PREFIX}lease:${name}`;
	await redis.set(fenceKey, "1:mini2:u");
	const fence = { key: fenceKey, value: "1:mini2:u" };
	const opened = await store.publish(residentTodo(name), { fence });
	assert.equal(opened.role, "opened", JSON.stringify(opened));
	const id = opened.record.id;
	assert.deepEqual([opened.record.version, opened.record.options, opened.record.todo.steps.length, opened.record.request.priority, opened.record.request.todo], [4, "todo", 2, "high", undefined], "its To do's object is the record's own, beside the request");
	assert.equal((await store.tick({ id, generation: 1, steps: [1], by: "rob" })).ok, true);
	clock.set(AT + 1000);
	const held = await store.hold({ id, generation: 1, kind: "ordered", until: AT + 2 * 86_400_000, note: "on its way", by: "rob" });
	assert.equal(held.record.hold.kind, "ordered", JSON.stringify(held));
	// The page reworded with the same steps and day keeps the tick and the hold, as a job's To do asked again does.
	const reworded = await store.publish(residentTodo(name, { text: "Could an owner add acme/web to the App?", runId: DIGEST("b") }), { fence });
	assert.deepEqual([reworded.role, reworded.record.ticks?.length, reworded.record.hold?.kind], ["re-asked", 1, "ordered"]);
	assert.deepEqual(publicQuestion(reworded.record).same, { from: 1, to: 2 }, "and the console knows that it is the same asking (issue #1860)");
	// Its entry stopping asking ends it only once its day has come, as a changed trigger ends a job's.
	assert.deepEqual(await store.withdraw({ id, cause: "policy", fence }), { refused: "question-held" });
	assert.deepEqual(await store.answer({ id, generation: 2, decisionId: "console-r0", report: { outcome: "done" }, actor: { kind: "forge", id: "h" }, by: "rob" }), { refused: "question-actor" }, "a person reports it, at a console");
	const reported = await store.answer({ id, generation: 2, decisionId: "console-r1", report: { outcome: "done", reference: "acme-labeler", note: "added" }, ...operator() });
	assert.deepEqual([reported.record.state, reported.record.answer.report, reported.record.answer.text, reported.record.answer.continuation], ["answered", { outcome: "done", reference: "acme-labeler" }, "added", undefined], JSON.stringify(reported));
	assert.deepEqual(await store.tick({ id, generation: 2, steps: [2], by: "rob" }), { refused: "question-already-answered" });
	clock.set(AT + 3000);
	const delivered = await store.deliver({ id, generation: 2, seq: 1, fence });
	assert.equal(delivered.record.state, "claimed");
	assert.deepEqual(publicQuestion(delivered.record).answer, { at: AT + 1000, actorKind: "operator", outcome: "done", deliveredAt: AT + 3000 });
});

test("issue #1567: of the paused run that asked and the run queued for the answer one takes it, at that ask alone; a sandbox that did not go on gives it back to the queued one, once", { skip }, async () => {
	const { store, clock, repo } = await setup();
	const { record } = await store.publish(ask(repo));
	const { id } = record;
	const wake = (over = {}) => store.wake({ id, generation: 1, runId: "run-1", ...over });
	assert.deepEqual(await wake(), { refused: "question-not-answered" });
	const answer = () => store.answer({ id, generation: 1, decisionId: "job-1", actor: { kind: "forge", id: "h1" }, decision: "approved", text: "", continuation: "cont-1" });
	await answer();
	assert.deepEqual(await wake({ runId: "run-2" }), { refused: "question-stale" }, "another run's sandbox takes nobody's answer");
	assert.deepEqual(await wake({ generation: 2 }), { refused: "question-stale" });
	clock.set(AT + 1000);
	const both = await Promise.all([wake(), store.claim({ id, generation: 1, jobId: "cont-1" })]);
	assert.equal(both.filter((got) => got.ok).length, 1, "one of the two");
	assert.equal(both[0].ok, true);
	assert.deepEqual([both[0].record.state, both[0].record.answer.continuation, both[0].record.answer.startedAt], ["claimed", "run-1", AT + 1000]);
	assert.deepEqual(await wake(), { refused: "question-closed" }, "an answer is taken once");
	assert.deepEqual(await wake({ undo: AT + 999, continuation: "cont-1" }), { refused: "question-closed" }, "only the wake that wrote it takes it back");
	const back = await wake({ undo: AT + 1000, continuation: "cont-1" });
	assert.deepEqual([back.record.state, back.record.answer.continuation, back.record.answer.startedAt, back.record.answer.decision], ["answered", "cont-1", undefined, "approved"]);
	assert.deepEqual(await wake({ undo: AT + 1000, continuation: "cont-1" }), { refused: "question-closed" });
	assert.equal((await store.claim({ id, generation: 1, jobId: "cont-1" })).record.state, "claimed");
	assert.deepEqual(await wake(), { refused: "question-closed" }, "and the sandbox comes too late for the queued run's");
	for (const bad of [{ generation: "1" }, { runId: "no spaces" }, { undo: 5 }, { undo: "x", continuation: "cont-1" }]) assert.deepEqual(await wake(bad), { refused: "job-invalid" });
});
