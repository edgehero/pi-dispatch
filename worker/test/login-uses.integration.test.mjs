/**
 * Issue #1605: a run that sleeps on an answer or an approval holds its login, read from the two stores of what waits for a person as a
 * worker of this release wrote them, on a real Valkey: their indexes, not a job on a queue, are the only thing that knows such a run.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { approvalDueKey, approvalTargetKey, APPROVAL_DUE_KEY, APPROVAL_OPEN_KEY, makeApprovalStore } from "../src/approval-state.mjs";
import { loginPinKey, writeLoginPin } from "../src/login-pins.mjs";
import { makeLoginUses } from "../src/login-uses.mjs";
import { makeQuestionStore, questionId, questionKeys } from "../src/question-record.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("login-uses tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the stores' own scripts need a real Valkey";
const RUN = randomBytes(6).toString("hex");
const cleanups = [];
let redis;
test.before(async () => {
	if (skip) return;
	const { makeRedisClient } = await import("../src/connection.mjs");
	redis = makeRedisClient(url);
	redis.on("error", () => {});
});
test.after(async () => {
	if (!redis) return;
	for (const cleanup of cleanups) await cleanup();
	await redis.quit();
});

test("a login that a job waits for is used, though the job was given another", { skip }, async () => {
	const [given, held, id] = [`gpt-given-${RUN}`, `gpt-held-${RUN}`, `gh-held-${RUN}`];
	const uses = async (login) => (await makeLoginUses({ redis, queues: async () => [{ getJobs: async () => [{ id, data: {}, timestamp: 1 }] }], machines: async () => [] })({ provider: "openai", id: login }, { bindings: {} })).uses.map(({ kind, name }) => `${kind} ${name}`).filter((one, i, all) => all.indexOf(one) === i);
	const pin = (more) => writeLoginPin(redis, { runId: id, queuedAt: 1, logins: { openai: given }, allowed: { openai: [held] }, ...more });
	cleanups.push(() => redis.del(loginPinKey(id)));
	await pin({ fresh: true });
	assert.deepEqual([await uses(given), await uses(held)], [[`job ${id}`], [`job ${id}`]]);
	await pin({});
	assert.deepEqual(await uses(held), [], "one that ran stays where it is");
});

test("a login a sleeping run holds is used, by a question and by an approval, until each ended", { skip }, async () => {
	const login = `gpt-${RUN}`;
	const item = { kind: "github", repo: `acme/uses-${RUN}`, target: { type: "issue", number: 7 } };
	const pin = async (runId) => { await writeLoginPin(redis, { runId, queuedAt: 1, logins: { openai: login } }); cleanups.push(() => redis.del(loginPinKey(runId))); };
	// Other suites may leave a question or a request here: only this run's own names are looked for.
	const uses = async () => {
		const got = await makeLoginUses({ redis, queues: async () => [], machines: async () => [] })({ provider: "openai", id: login }, { bindings: {} });
		assert.deepEqual(got.unread, []);
		return got.uses.map(({ kind, name }) => `${kind} ${name}`);
	};
	const [asked, gated] = [`gh-asked-${RUN}`, `gh-gated-${RUN}`];
	await pin(asked);
	await pin(gated);
	assert.deepEqual(await uses(), [], "a run that ended and waits for nobody holds nothing");

	const keys = questionKeys();
	const questions = makeQuestionStore({ redis });
	const id = questionId({ ...item, flow: "review", key: "which-way" });
	cleanups.push(() => redis.del(keys.record(id), keys.item(item)), () => Promise.all([keys.open, keys.due, keys.check].map((key) => redis.zrem(key, id))));
	const published = await questions.publish({ ...item, flow: "review", key: "which-way", cue: "decision", options: "free-text", mode: "fresh", text: "Which way?", queue: "pi-jobs", continueJob: { ...item, flow: "review", trigger: { matched: { index: 0, type: "label" } } }, runId: asked, at: Date.now() - 60_000 });
	assert.equal(published.ok, true);
	assert.deepEqual(await uses(), [`run ${asked}`]);

	const approvals = makeApprovalStore({ redis });
	const requestId = createHash("sha256").update(RUN).digest("hex");
	cleanups.push(() => redis.del(`run:approval:request:${requestId}`, approvalTargetKey(item)), () => Promise.all([APPROVAL_DUE_KEY, APPROVAL_OPEN_KEY, approvalDueKey(`h-${RUN}`)].map((key) => redis.zrem(key, requestId))));
	assert.equal((await approvals.publish({ requestId, runId: gated, ...item, action: "deploy:staging", toolCallId: "c1", configDigest: "digest", sessionKey: "s", host: `h-${RUN}`, createdAt: Date.now(), resumeJob: item, expiresAt: Date.now() + 86_400_000 })).ok, true);
	assert.deepEqual(await uses(), [`run ${asked}`, `run ${gated}`]);
	assert.equal((await approvals.cancel({ requestId, jobId: "person" })).ok, true);
	assert.deepEqual(await uses(), [`run ${asked}`], "and one that ended no longer does");
});
