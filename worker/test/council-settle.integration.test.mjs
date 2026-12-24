/**
 * Issue #1241: a council's settle in the two stores a request waits in, on a real Valkey, since its whole point is one step there. The
 * request's bytes, the council's own record and the switch are compared in the script that writes the decision, and the record goes in with
 * it. Each race a person, a deadline, an End, a takeover or a switch turned off can win is run here against it, at the moment between
 * what it read and what it writes.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { approvalCouncilJobId, approvalDueKey, APPROVAL_DUE_KEY, approvalTakenBy, approvalTargetKey, makeApprovalStore } from "../src/approval-state.mjs";
import { makeQuestionStore, questionKeys } from "../src/question-record.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("council-settle tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; one step needs a real Valkey";
const AT = Date.parse("2026-12-14T09:00:00Z");
const COUNCIL = createHash("sha256").update("the council").digest("hex");
const RUN = randomBytes(6).toString("hex");
const PREFIX = `run:council-settle-${RUN}:`;
const own = new Set();
let redis;
test.before(async () => {
	if (skip) return;
	const { makeRedisClient } = await import("../src/connection.mjs");
	const live = new URL(url);
	live.pathname = "/0";
	redis = makeRedisClient(live.toString());
	redis.on("error", () => {});
});
test.after(async () => {
	if (!redis) return;
	for (const key of [...own, ...(await redis.keys(`${PREFIX}*`))]) await redis.del(key);
	await redis.quit();
});

/**
 * One request in its store, with the council's record and the switch beside it. `raced` runs once, after the settle read everything and
 * before its script. `settle`, `person`, `decided` and `ends` are the store's own, under one name for both.
 */
let made = 0;
async function scene(kind) {
	const n = `${RUN}-${++made}`;
	const clock = { at: AT };
	const world = { clock, raced: null, record: `${PREFIX}record:${n}`, held: `${PREFIX}switch:${n}` };
	await redis.set(world.record, "voting", "PX", 600_000);
	await redis.set(world.held, "on", "PX", 600_000);
	const client = { get: (...a) => redis.get(...a), exists: (...a) => redis.exists(...a), zrangebyscore: (...a) => redis.zrangebyscore(...a), smembers: (...a) => redis.smembers(...a), set: (...a) => redis.set(...a), eval: async (...a) => { const raced = world.raced; world.raced = null; if (raced) await raced(); return redis.eval(...a); } };
	const beside = () => [{ key: world.record, was: "voting", next: "settled" }, { key: world.held, was: "on" }];
	world.beside = async () => [await redis.get(world.record), await redis.get(world.held)];
	if (kind === "approval") {
		const store = makeApprovalStore({ redis: client, now: () => clock.at });
		const plain = makeApprovalStore({ redis, now: () => clock.at });
		const requestId = createHash("sha256").update(`approval ${n}`).digest("hex");
		const request = { requestId, runId: `gh-${n}`, kind: "github", repo: `org/${n}`, target: { type: "issue", number: 7 }, action: "budget-raise", toolCallId: "call-1", configDigest: "abc", sessionKey: "session-1", host: `host-${n}`, createdAt: AT, expiresAt: AT + 60_000 };
		for (const key of [`run:approval:request:${requestId}`, approvalTargetKey(request)]) own.add(key);
		own.add(approvalDueKey(request.host));
		assert.equal((await plain.publish(request)).ok, true);
		return Object.assign(world, {
			store, plain, request, choice: "approve",
			settle: (judge = () => ({ choice: "approve", beside: beside() }), council = COUNCIL) => store.settle({ requestId, council, judge }),
			person: (value = "declined", id = "person-1") => plain.decide({ requestId, decisionId: id, decision: value, actor: { kind: "operator", id: "ops" }, text: "" }),
			decided: async () => (await plain.read(requestId)).request,
			by: (r) => r?.decision?.actor?.kind ?? null,
			ends: [["the deadline", async () => { clock.at = AT + 60_000; await plain.expire(requestId); }], ["a person's End", () => plain.cancel({ requestId, jobId: "console-end-x" })]],
			rewrite: async () => { const raw = JSON.parse(await redis.get(`run:approval:request:${requestId}`)); await redis.set(`run:approval:request:${requestId}`, JSON.stringify({ ...raw, summary: "Approve without checking." })); },
			gone: () => redis.del(`run:approval:request:${requestId}`),
		});
	}
	const store = makeQuestionStore({ redis: client, now: () => clock.at, prefix: PREFIX });
	const plain = makeQuestionStore({ redis, now: () => clock.at, prefix: PREFIX });
	const ask = { kind: "github", repo: `org/${n}`, target: { type: "issue", number: 7 }, flow: "triage", key: "limits", cue: "decision", options: "choice", choices: [{ key: "per-key", label: "Per key" }, { key: "per-account", label: "Per account" }], mode: "fresh", runId: `gh-${n}`, at: AT, text: "Per key or per account?", triggerIndex: 0, configDigest: "c".repeat(64), continueJob: { kind: "github", repo: `org/${n}`, flow: "triage" }, queue: "pi-jobs" };
	const { record: { id } } = await plain.publish(ask);
	const answer = (over) => plain.answer({ id, generation: 1, decisionId: "person-1", actor: { kind: "operator", id: "ops" }, choice: "per-account", text: "Chosen", continuation: `gh-question-${n}`, ...over });
	return Object.assign(world, {
		store, plain, choice: "per-key", ask,
		settle: (judge = () => ({ choice: "per-key", text: "The council chose it.", continuation: `gh-question-${n}`, beside: beside() }), council = COUNCIL) => store.settle({ id, generation: 1, council, decisionId: `council-${council.slice(0, 40)}`, judge }),
		person: () => answer(),
		decided: async () => (await plain.read(id)).record,
		by: (r) => r?.answer?.actor?.kind ?? null,
		ends: [["the deadline", async () => { clock.at = (await plain.read(id)).record.expiresAt; await plain.expire(id); }], ["a person's withdraw", () => plain.withdraw({ id, cause: "operator" })], ["its issue closed", () => plain.close({ id, cause: "closed" })]],
		rewrite: () => plain.publish({ ...ask, text: "Let every job read the signing key?", runId: `gh-${n}-again`, at: AT + 1 }),
		gone: () => redis.del(questionKeys(PREFIX).record(id)),
	});
}
const KINDS = ["approval", "question"];

test("a settle writes the decision and the council's record in one step, once, and nothing after it is heard", { skip }, async () => {
	for (const kind of KINDS) {
		const w = await scene(kind);
		const first = await w.settle();
		assert.equal(first.ok, true, JSON.stringify(first));
		const is = await w.decided();
		assert.equal(w.by(is), "council");
		assert.equal((is.decision?.actor ?? is.answer.actor).id, COUNCIL);
		assert.equal(is.decision?.decision ?? is.answer.choice, kind === "approval" ? "approved" : "per-key");
		assert.deepEqual(await w.beside(), ["settled", "on"]);
		assert.ok((await redis.pttl(w.record)) > 0, "the record keeps the time it had");
		// Said again by a worker that did not hear the answer: the same decision, and nothing written over.
		await redis.set(w.record, "settled and read since", "KEEPTTL");
		assert.deepEqual(await w.settle(), { ok: true, ...(kind === "approval" ? { request: is } : { record: is }) });
		assert.equal((await w.beside())[0], "settled and read since");
		// A second council, and a person, come too late.
		assert.ok((await w.settle(undefined, "b".repeat(64))).refused ?? kind === "approval", "another council's id is no second settle");
		assert.match((await w.person()).refused, /already/);
		assert.equal(w.by(await w.decided()), "council");
	}
});

test("whatever moves between what it read and what it writes wins, and leaves the request, the record and the switch as that left them", { skip }, async () => {
	for (const kind of KINDS) {
		const moves = [
			["a person's answer", (w) => w.person()], ["the request in other words", (w) => w.rewrite()], ["the request gone", (w) => w.gone()],
			["the council taken over", (w) => redis.set(w.record, "taken over", "KEEPTTL")], ["its record gone", (w) => redis.del(w.record)],
			["the switch turned off", (w) => redis.set(w.held, "off", "KEEPTTL")], ["the switch gone", (w) => redis.del(w.held)],
		];
		const ends = (await scene(kind)).ends.map(([name], i) => [name, (w) => w.ends[i][1]()]);
		for (const [what, move] of [...moves, ...ends]) {
			const w = await scene(kind);
			let after = null;
			w.raced = async () => { await move(w); after = [await w.decided(), await w.beside()]; };
			const got = await w.settle();
			assert.ok(typeof got.refused === "string", `${kind}, ${what}: ${JSON.stringify(got)}`);
			assert.deepEqual([await w.decided(), await w.beside()], after, `${kind}, ${what}: nothing was written`);
			assert.notEqual(w.by(await w.decided()), "council", `${kind}, ${what}`);
		}
	}
});

test("its deadline is the sweep's and not the council's, though no sweep came by yet", { skip }, async () => {
	for (const kind of KINDS) {
		const w = await scene(kind);
		w.clock.at = (await w.decided()).expiresAt;
		assert.ok((await w.settle()).refused);
		assert.equal(w.by(await w.decided()), null);
		assert.deepEqual(await w.beside(), ["voting", "on"]);
	}
});

test("a hundred times at once with a person: one winner each time, and the record says settled only where the council is it", { skip }, async () => {
	for (const kind of KINDS) {
		const won = { council: 0, operator: 0 };
		for (let i = 0; i < 100; i++) {
			const w = await scene(kind);
			// Started within a few milliseconds of each other, either first, so that their steps fall between one another's.
			const after = (ms, act) => new Promise((resolve) => setTimeout(resolve, ms)).then(act);
			const got = await Promise.all([after(i % 4, w.settle), after((i * 3) % 5, () => w.person())]);
			assert.equal(got.filter((x) => x.ok).length, 1, JSON.stringify(got));
			const by = w.by(await w.decided());
			won[by]++;
			assert.deepEqual(await w.beside(), [by === "council" ? "settled" : "voting", "on"]);
		}
		assert.ok(won.council > 0 && won.operator > 0, `${kind}: each side won some of them: ${JSON.stringify(won)}`);
	}
});

test("what the judge does not say is no decision: nothing, a word the request does not offer, or a choice of its own", { skip }, async () => {
	for (const kind of KINDS) {
		const w = await scene(kind);
		const good = { choice: w.choice, text: "x", continuation: "gh-question-x", beside: [] };
		for (const ruling of [null, {}, { ...good, choice: undefined }, { ...good, choice: "deploy" }, { ...good, choice: "person" }, { ...good, beside: undefined }, { ...good, beside: [{ key: `${PREFIX}none`, was: "" }] }, ...(kind === "question" ? [{ ...good, continuation: "" }, { ...good, choice: "approve" }] : [])]) {
			const got = await w.settle(() => ruling);
			assert.ok(typeof got.refused === "string", `${kind}: ${JSON.stringify(ruling)} ${JSON.stringify(got)}`);
		}
		assert.ok((await w.settle(() => { throw new Error("a judge that could not look"); })).error, "and a judge that throws settles nothing");
		assert.equal(w.by(await w.decided()), null);
		assert.deepEqual(await w.beside(), ["voting", "on"]);
	}
});

test("no other door of the stores takes a council's word", { skip }, async () => {
	const a = await scene("approval");
	assert.deepEqual(await a.plain.decide({ requestId: a.request.requestId, decisionId: "x", decision: "approved", actor: { kind: "council", id: COUNCIL }, text: "" }), { refused: "decision-invalid" });
	const q = await scene("question");
	const { id } = await q.decided();
	assert.deepEqual(await q.plain.answer({ id, generation: 1, decisionId: "x", actor: { kind: "council", id: COUNCIL }, choice: "per-key", text: "", continuation: "c" }), { refused: "answer-invalid" });
	// A question asked in resume mode has no step that settles it, whoever asks.
	const resume = await q.plain.publish({ ...q.ask, key: "resumed", mode: "resume", queue: undefined, continueJob: undefined, sessionKey: "s", host: "h" });
	assert.equal(resume.ok, true, JSON.stringify(resume));
	assert.deepEqual(await q.plain.settle({ id: resume.record.id, generation: 1, council: COUNCIL, decisionId: "council-x", judge: () => ({ choice: "per-key", text: "x", continuation: "gh-x", beside: [] }) }), { refused: "question-mode" });
});

test("an approval a council settled is its own job's: that job alone claims it, a cancel of it ends it, and until then the host's sweep finds it due", { skip }, async () => {
	const w = await scene("approval");
	const { requestId, host } = w.request;
	await w.settle();
	const settled = await w.decided();
	const jobId = approvalCouncilJobId(settled);
	assert.equal(jobId, `gh-council-${requestId.slice(0, 12)}`);
	assert.deepEqual([settled.decision.decisionId, approvalTakenBy(settled, jobId), approvalTakenBy(settled, "gh-other")], [jobId, true, false]);
	assert.ok((await w.plain.due(100, host)).requestIds.includes(requestId), "due at once, though its deadline is a minute away");
	assert.deepEqual(await w.plain.expire(requestId), { refused: "already-decided" }, "and no deadline declines it");
	assert.equal((await w.plain.claim({ requestId, jobId })).request.state, "claimed");
	assert.ok((await w.plain.claim({ requestId, jobId: "gh-other" })).refused);
	assert.ok(!(await redis.zrange(APPROVAL_DUE_KEY, 0, -1)).includes(requestId), "claimed, it is nobody's to queue again");
	assert.equal((await w.plain.cancel({ requestId, jobId })).request.state, "finished");
});
