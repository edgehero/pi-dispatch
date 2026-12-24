import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { InfraRetry, ItemBusyHold, NewerReleaseHold, runJob } from "../src/processor.mjs";
import { makeApprovalRuntime } from "../src/approval-runtime.mjs";
import { approvalConfigDigest } from "../src/approval-policy.mjs";
import { approvalChangeJobId, approvalDueKey, approvalTargetKey, makeApprovalStore } from "../src/approval-state.mjs";
import { APPROVAL_COMMENTS, APPROVAL_PARK_NEWER_COMMENT, PROTECTED_CHANGE_COMMENT } from "../src/comment-tables.mjs";
import { imageCapabilityNeeds } from "../src/image-preflight.mjs";
import { approvalFileText } from "../src/request-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const AT = Date.parse("2026-10-28T12:00:00Z");
const USD = 1_000_000;
const request = { requestId: "a".repeat(64), sessionKey: "session-1", action: "deploy:staging" };
const decision = { requestId: request.requestId, action: request.action, toolCallId: "call-1", decision: "approved", text: "private human text" };
const audit = { requestId: request.requestId, action: request.action, decision: "approved", actorKind: "forge", actorId: "b".repeat(64), decidedAt: AT };
const jobOf = (overrides = {}) => ({ kind: "github", repo: "org/repo", target: { type: "issue", number: 649 }, provider: "anthropic", model: "m", maxTurns: 20, resume: true, awaitInput: true, gates: ["deploy:staging"], approvalRequestId: request.requestId, trigger: { deliveryId: "reply-649", sender: { id: 123 }, matched: { type: "comment", index: 0 }, comment: { body: "/approve", author_association: "COLLABORATOR" } }, ...overrides });

function setup(overrides = {}) {
	const calls = [];
	const values = new Map();
	let captured;
	const redis = {
		async incr(key) { calls.push(["count", key]); const value = (values.get(key) ?? 0) + 1; values.set(key, value); return value; },
		async decr(key) { const value = (values.get(key) ?? 0) - 1; values.set(key, value); return value; },
		async incrby(key, amount) { calls.push(["dollars", key, amount]); const value = (values.get(key) ?? 0) + amount; values.set(key, value); return value; },
		async decrby(key, amount) { const value = (values.get(key) ?? 0) - amount; values.set(key, value); return value; },
		async expire() {},
		async get(key) { calls.push(["read", key]); return null; },
		async eval(_script, _count, key, delta) { const value = Math.max(0, (values.get(key) ?? 0) + Number(delta)); values.set(key, value); return [0, value]; },
	};
	const runtime = {
		async before(input) { calls.push(["approval-before", input]); return { ok: true, request, decision, audit }; },
		async finish() { calls.push(["approval-finish"]); return { ok: true }; },
		async afterPark() { calls.push(["approval-publish"]); return { ok: true, audit: { requestId: "c".repeat(64), action: "deploy:staging" } }; },
	};
	const deps = {
		redis,
		approvalRuntime: runtime,
		queueJobId: "gh-reply-649",
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		sessionsDir: "/sessions",
		isParked: () => true,
		imagePreflight: async () => ({ ok: true, piVersion: "1.2.0", capabilities: ["exitAuth", "approvalGates"] }),
		mintToken: async () => (calls.push(["mint"]), "token"),
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => (calls.push(["prepare"]), { workspaceDir: "/workspace", jobDir: "/job", session: { key: request.sessionKey, resume: true } }),
		runContainer: async ({ job }) => { calls.push(["container"]); captured = job; return { code: 0, aborted: false, exitAuth: "verified" }; },
		promoteSession: (_session, options) => (calls.push(["promote", options]), { promoted: true }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => {},
		parkedLabel: async (_job, on, approval) => calls.push(["label", on, approval]),
		releaseParkedWindow: async () => calls.push(["release-window"]),
		takeHeldReplies: async () => (calls.push(["take-held"]), null),
		comment: async (_job, text) => calls.push(["comment", text]),
		now: new Date(AT),
		...overrides,
	};
	return { deps, calls, values, runtime, captured: () => captured };
}

function assertNoSpend(calls) {
	assert.equal(calls.some(([name]) => ["mint", "prepare", "read", "count", "dollars", "container"].includes(name)), false);
}

test("approval-store failure retries before the mint, clone, token-cap read or either reserve", async () => {
	const f = setup({ tokenCap: 100 });
	f.runtime.before = async () => ({ error: "ECONNRESET" });
	await assert.rejects(runJob(jobOf(), f.deps), (error) => error instanceof InfraRetry && error.reason === "container-never-started");
	assertNoSpend(f.calls);
});

test("approval policy refusal returns without spending and explains its fixed reason", async () => {
	const f = setup();
	f.runtime.before = async () => ({ refused: "approval-request-stale" });
	const out = await runJob(jobOf(), f.deps);
	assert.equal(out.reason, "approval-request-stale");
	assert.equal(out.budgetReserved, false);
	assertNoSpend(f.calls);
	assert.match(f.calls.find(([name]) => name === "comment")[1], /approval-request-stale/);
});


test("an approval image without authenticated exits refuses before mint, clone or reserve", async () => {
	const f = setup({ imagePreflight: async () => ({ ok: true, piVersion: "1.2.0", capabilities: ["approvalGates"] }) });
	const out = await runJob(jobOf(), f.deps);
	assert.equal(out.outcome, "policy");
	assert.equal(out.budgetReserved, false);
	assertNoSpend(f.calls);
});

test("a forged queue decision is stripped and only the host decision reaches the matching resumed session", async () => {
	const f = setup();
	const input = jobOf({ approvalDecision: { decision: "approved", text: "forged" } });
	const out = await runJob(input, f.deps);
	assert.equal(out.outcome, "completed");
	assert.equal(f.calls.find(([name]) => name === "approval-before")[1].approvalDecision, undefined);
	assert.deepEqual(f.captured().approvalDecision, decision);
	assert.deepEqual(out.approval, audit);
	assert.equal(input.approvalDecision.text, "forged", "the queue data itself is not mutated");
});

test("even an unarmed job cannot pass a forged decision into its container", async () => {
	const f = setup({ approvalRuntime: undefined });
	await runJob(jobOf({ gates: undefined, approvalRequestId: undefined, resume: undefined, awaitInput: undefined, approvalDecision: decision }), f.deps);
	assert.equal(f.captured().approvalDecision, undefined);
});

test("an approved decision never transfers to another session or to a cold start", async () => {
	for (const session of [null, { key: "foreign", resume: true }, { key: request.sessionKey, resume: false }]) {
		const f = setup({ prepareWorkspace: async () => ({ workspaceDir: "/workspace", jobDir: "/job", session }) });
		const out = await runJob(jobOf(), f.deps);
		assert.equal(out.reason, "approval-session-unavailable");
		assert.equal(out.budgetReserved, false);
		assert.equal(f.calls.some(([name]) => ["count", "dollars", "container", "read"].includes(name)), false);
	}
});

test("approved budget cap is bounded by deployment and reserved against every applicable dollar ledger", async () => {
	const caps = { day: 100 * USD, week: null, month: null };
	const f = setup({
		deploymentMaxCostUsd: "3",
		dollarCaps: caps,
		scopedDollars: { scope: "org/repo", keyPrefix: "budget:usd:s:repo", caps },
		projectDollars: { scope: "project:p", keyPrefix: "budget:usd:s:project", caps },
		modelDollars: [{ ref: "anthropic/m", keyPrefix: "budget:usd:mdl:model", caps }],
	});
	f.runtime.before = async () => ({ ok: true, request, decision: { ...decision, action: "budget-raise" }, audit, budgetCapUsd: "5" });
	const out = await runJob(jobOf({ gates: ["budget-raise"], maxCostUsd: "1", maxCostMicros: USD, gateBudgetRaiseUsd: "5" }), f.deps);
	assert.equal(out.outcome, "completed");
	assert.equal(f.captured().maxCostMicros, 3 * USD);
	assert.equal(out.dollars.reservedMicros, 3 * USD);
	const holds = f.calls.filter(([name]) => name === "dollars");
	assert.equal(holds.length, 4);
	assert.ok(holds.every(([, , amount]) => amount === 3 * USD));
	const containerAt = f.calls.findIndex(([name]) => name === "container");
	assert.ok(holds.every((hold) => f.calls.indexOf(hold) < containerAt));
});

test("completed approval repark promotes, finishes old authority, publishes new authority, then invites replies", async () => {
	const f = setup({ runContainer: async () => ({ code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-approval", approval: { action: "deploy:staging", toolCallId: "call-2" } }) });
	const out = await runJob(jobOf(), f.deps);
	assert.equal(out.reason, "awaiting-approval");
	assert.deepEqual(f.calls.filter(([name]) => ["promote", "approval-finish", "approval-publish", "label", "release-window", "take-held"].includes(name)).map(([name]) => name), ["promote", "approval-finish", "approval-publish", "label", "release-window", "take-held"]);
	assert.equal(f.calls.find(([name]) => name === "promote")[1].parked, true);
	assert.equal(out.approval.requestId, "c".repeat(64));
	assert.ok(f.calls.findIndex(([name]) => name === "approval-publish") < f.calls.findIndex(([name]) => name === "comment"));
});

test("publication failure keeps the saved transcript, returns a policy result and loudly refuses an unarmed approval", async () => {
	const f = setup({ runContainer: async () => ({ code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-approval", approval: { action: "deploy:staging", toolCallId: "call-2" } }) });
	f.runtime.afterPark = async () => ({ error: "ECONNRESET" });
	const out = await runJob(jobOf(), f.deps);
	assert.equal(out.outcome, "policy");
	assert.equal(out.reason, "approval-state-unavailable");
	assert.equal(out.budgetReserved, true);
	assert.equal(f.calls.filter(([name]) => name === "promote").length, 1);
	assert.match(f.calls.find(([name]) => name === "comment")[1], /could not be saved durably/);
	assert.equal(f.calls.some(([name, on]) => name === "label" && on === true), false);
});

// Issue #761: a triggers file written by a newer pi-dispatch. Before the run it is a hold the processor's caller defers
// (`newer-release`), before any decision, mint, clone or reserve; after a paid run it is never a hold (that would run the
// container again): the park is refused, recorded as the declaration that could not be read, and no approval is armed.
test("a newer triggers file at the approval check holds the job before any decision, mint, clone or reserve", async () => {
	const f = setup({ tokenCap: 100 });
	f.runtime.before = async () => (f.calls.push(["approval-before"]), { newer: true });
	await assert.rejects(runJob(jobOf(), f.deps), (error) => error instanceof NewerReleaseHold && error instanceof InfraRetry && error.newerRelease === true && error.what === "the triggers file" && error.budgetReserved === false);
	assertNoSpend(f.calls);
	assert.equal(f.calls.some(([name]) => name === "comment" || name === "approval-finish"), false, "nothing posted, no request closed");
});

test("a newer triggers file at the park (after the paid run) refuses the park, never holds or reruns it", async () => {
	const logs = [];
	const f = setup({ runContainer: async () => ({ code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-approval", approval: { action: "deploy:staging", toolCallId: "call-2" } }), log: (event, fields) => logs.push([event, fields]) });
	f.runtime.afterPark = async () => (f.calls.push(["approval-publish"]), { newer: true });
	const out = await runJob(jobOf(), f.deps);
	assert.equal(out.outcome, "policy");
	assert.equal(out.reason, "approval-policy-unavailable", "the declaration could not be read here, never a store fault");
	assert.equal(out.budgetReserved, true, "the run was paid for");
	assert.equal(f.calls.filter(([name]) => name === "approval-publish").length, 1);
	assert.equal(f.calls.some(([name, on]) => name === "label" && on === true), false, "no parked marker: nothing can resume it");
	assert.equal(f.calls.find(([name]) => name === "comment")[1], APPROVAL_PARK_NEWER_COMMENT, "its own sentence, which names the upgrade, never the store comment");
	assert.equal(APPROVAL_PARK_NEWER_COMMENT, "No approval is armed: the triggers file was written by a newer pi-dispatch; upgrade this worker.");
	assert.deepEqual(logs.filter(([event]) => event === "approval_park_newer_release"), [["approval_park_newer_release", {}]]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("processor-approval integration requires VALKEY_TEST_URL");
test("real durable runtime and processor consume only the current bound approval once", { skip: !url && "VALKEY_TEST_URL not set" }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	redis.on("error", () => {});
	const unique = randomBytes(12).toString("hex");
	const input = jobOf({ repo: `org/approval-${unique}`, approvalRequestId: unique });
	const store = makeApprovalStore({ redis, now: () => AT });
	const r = { requestId: unique, runId: `run-${unique}`, kind: input.kind, repo: input.repo, target: input.target, action: "deploy:staging", toolCallId: "call-1", configDigest: approvalConfigDigest(input), sessionKey: request.sessionKey, host: "host-1", createdAt: AT, resumeJob: input };
	try {
		assert.equal((await store.publish(r)).ok, true);
		const runtime = makeApprovalRuntime({ store, checkPolicy: async (job) => ({ ok: true, digest: approvalConfigDigest(job) }), now: () => AT, host: "host-1" });
		const f = setup({ approvalRuntime: runtime });
		const out = await runJob(input, f.deps);
		assert.equal(out.outcome, "completed");
		assert.equal(f.captured().approvalDecision.decision, "approved");
		assert.equal((await store.read(unique)).request.state, "finished");
		const again = setup({ approvalRuntime: runtime });
		assert.equal((await runJob(input, again.deps)).reason, "approval-request-stale");
		assertNoSpend(again.calls);
	} finally {
		await redis.del(`run:approval:request:${unique}`, approvalTargetKey(r));
		await redis.zrem("run:approval:due", unique);
		await redis.zrem(approvalDueKey(r.host), unique);
		await redis.quit();
	}
});

test("a terminal policy refusal after approval closes the consumed request without retrying a container", async () => {
	const f = setup({ prepareWorkspace: async () => ({ workspaceDir: "/workspace", jobDir: "/job", session: null }) });
	const out = await runJob(jobOf(), f.deps);
	assert.equal(out.reason, "approval-session-unavailable");
	assert.equal(f.calls.filter(([name]) => name === "approval-finish").length, 1);
	assert.equal(f.calls.some(([name]) => ["container", "count", "dollars"].includes(name)), false);
});

test("a real claimed decision survives infrastructure retry but a later policy stop releases its target", { skip: !url && "VALKEY_TEST_URL not set" }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	redis.on("error", () => {});
	const unique = randomBytes(12).toString("hex");
	const input = jobOf({ repo: `org/approval-${unique}`, approvalRequestId: unique });
	const store = makeApprovalStore({ redis, now: () => AT });
	const r = { requestId: unique, runId: `run-${unique}`, kind: input.kind, repo: input.repo, target: input.target, action: "deploy:staging", toolCallId: "call-1", configDigest: approvalConfigDigest(input), sessionKey: request.sessionKey, host: "host-1", createdAt: AT, resumeJob: input };
	try {
		assert.equal((await store.publish(r)).ok, true);
		const runtime = makeApprovalRuntime({ store, checkPolicy: async (job) => ({ ok: true, digest: approvalConfigDigest(job) }), now: () => AT, host: "host-1" });
		const infra = setup({ approvalRuntime: runtime, runContainer: async () => ({ code: 1, aborted: false }) });
		await assert.rejects(runJob(input, infra.deps), (error) => error instanceof InfraRetry);
		assert.equal((await store.read(unique)).request.state, "claimed", "retry keeps the same job's authority");
		const retry = setup({ approvalRuntime: runtime, prepareWorkspace: async () => ({ workspaceDir: "/workspace", jobDir: "/job", session: null }) });
		assert.equal((await runJob(input, retry.deps)).reason, "approval-session-unavailable");
		assert.equal((await store.read(unique)).request.state, "finished");
		assert.equal((await store.find(input)).request, null, "terminal policy no longer locks this target");
		assert.equal((await store.publish({ ...r, requestId: `${unique}-new`, runId: `new-${unique}` })).ok, true, "a later explicitly authorized run can ask a new question");
	} finally {
		await redis.del(`run:approval:request:${unique}`, `run:approval:request:${unique}-new`, approvalTargetKey(r));
		await redis.zrem("run:approval:due", unique, `${unique}-new`);
		await redis.zrem(approvalDueKey(r.host), unique, `${unique}-new`);
		await redis.quit();
	}
});

test("a completed park publishes the fingerprint of the promoted canonical transcript", async () => {
	const digest = "d".repeat(64);
	const check = Object.assign(() => ({ ok: true }), { fingerprint: (candidate) => {
		assert.equal(candidate.sessionKey, request.sessionKey);
		assert.equal(candidate.toolCallId, "call-2");
		assert.ok(f.calls.some(([name]) => name === "promote"));
		return { ok: true, digest };
	} });
	const f = setup({ approvalSessionCheck: check, runContainer: async () => ({ code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-approval", approval: { action: "deploy:staging", toolCallId: "call-2" } }) });
	let published;
	f.runtime.afterPark = async (input) => { published = input; return { ok: true, audit: { requestId: "c".repeat(64), action: "deploy:staging" } }; };
	assert.equal((await runJob(jobOf(), f.deps)).reason, "awaiting-approval");
	assert.equal(published.session.digest, digest);
});

test("a changed canonical conversation closes its claim before mint, clone, token-cap read or reservation", async () => {
	const f = setup({ approvalSessionCheck: () => ({ refused: "approval-session-unavailable" }) });
	const out = await runJob(jobOf(), f.deps);
	assert.equal(out.reason, "approval-session-unavailable");
	assert.equal(out.budgetReserved, false);
	assert.deepEqual(f.calls.map(([name]) => name), ["approval-before", "approval-finish"]);
});

test("a phrase-prefixed approval continues its requesting flow rather than treating the command as a flow", async () => {
	const f = setup();
	f.runtime.before = async () => ({ ok: true, request: { ...request, resumeJob: { flow: "original-flow" } }, decision, audit });
	assert.equal((await runJob(jobOf({ flow: "/approve" }), f.deps)).outcome, "completed");
	assert.equal(f.captured().flow, "original-flow");
});


test("accepted human text is staged in the event input without changing the retained command or queued data", async () => {
	const input = jobOf({ console: { by: "operator" }, parkedReply: true });
	let staged;
	const f = setup({ prepareWorkspace: async (job) => {
		staged = job;
		return { workspaceDir: "/workspace", jobDir: "/job", session: { key: request.sessionKey, resume: true } };
	} });
	f.deps.redis.set = async () => "OK";
	assert.equal((await runJob(input, f.deps)).outcome, "completed");
	assert.equal(staged.trigger.comment.body, decision.text);
	assert.equal(input.trigger.comment.body, "/approve");
	assert.equal(f.captured().trigger.comment.body, "/approve");
	assert.ok(f.calls.some(([name, text]) => name === "comment" && text.includes("/approve")), "the existing console trail still says what was decided");
});

test("issue #1241: a run that goes on by a council's decision is known for one before anything is spent, meets every gate with a reserve of its own, and its record names the council", async () => {
	const council = "e".repeat(64);
	const told = [];
	const f = setup({ councilRuntime: { decided: async () => false, started: async (args) => { told.push([...f.calls.map(([name]) => name)]); told.push(args); } } });
	const text = "The council of project api settled this request, and no person did: approve.";
	const actor = { kind: "council", id: council };
	f.runtime.before = async (input) => { f.calls.push(["approval-before", input]); return { ok: true, request: { ...request, decision: { ...request.decision, actor, text } }, decision: { ...decision, text }, audit: { ...audit, actorKind: "council", actorId: council } }; };
	const out = await runJob(jobOf({ maxCostMicros: 3_000_000 }), f.deps);
	assert.equal(out.outcome, "completed");
	assert.deepEqual(told, [["approval-before"], { council, runId: "gh-reply-649" }]);
	const order = f.calls.map(([name]) => name);
	assert.ok(order.includes("count") && order.indexOf("count") < order.indexOf("container"), "its own reserve, before its container");
	assert.equal(f.captured().approvalDecision.text, text, "and the agent reads whose word it is not");
	assert.deepEqual([out.approval.actorKind, out.approval.actorId], ["council", council]);
	// One that reads its decision as a person's tells no council anything.
	told.length = 0;
	const person = setup({ councilRuntime: { decided: async () => false, started: async (args) => told.push(args) } });
	await runJob(jobOf(), person.deps);
	assert.deepEqual(told, []);
});

test("issue #1241: no run goes on by a council's word without a dollar cap: refused by the worker that takes it, before the mint and every reserve, and the question is a person's again", async () => {
	const council = "e".repeat(64);
	const question = (uncapped) => {
		const f = setup({ councilRuntime: { decided: async () => false, started: async () => {}, uncapped: async (args) => { f.calls.push(["uncapped", args]); return uncapped(); } } });
		f.deps.approvalRuntime = null;
		const answer = { actor: { kind: "council", id: council }, text: "x", continuation: "gh-reply-649" };
		f.deps.questionRuntime = { started: async () => ({ ok: true, at: 1 }), notStarted: async () => {}, afterRun: async () => ({ question: null, opened: null, superseded: [], withdrawn: [], failed: null }), before: async () => ({ continuation: { record: { id: "f".repeat(64), generation: 1, mode: "fresh", cue: "decision", answer }, question: {}, commentBody: "x", jobId: "gh-reply-649" } }) };
		return f;
	};
	const job = (over = {}) => { const { approvalRequestId: _a, gates: _g, ...rest } = jobOf(over); return { ...rest, resume: undefined, questionContinuation: { id: "f".repeat(64), generation: 1 } }; };
	for (const [maxCostMicros, open, words] of [[null, true, /so the question is open again and waits for a person/], [undefined, true, /open again/], [null, false, /ask for it on the item/]]) {
		const f = question(async () => open);
		const out = await runJob(job({ maxCostMicros }), f.deps);
		assert.deepEqual([out.outcome, out.reason, out.budgetReserved, out.question.id], ["policy", "council-uncapped", false, "f".repeat(64)]);
		assert.deepEqual(f.calls.map(([name]) => name), ["uncapped", "comment"], "nothing else was asked: no mint, no reserve, no container");
		assert.deepEqual(f.calls[0][1], { council, runId: "gh-reply-649" });
		assert.match(f.calls[1][1], words);
	}
	// A store that did not answer starts nothing and is tried again.
	const down = question(async () => { throw new Error("down"); });
	await assert.rejects(runJob(job({ maxCostMicros: null }), down.deps), (e) => e.reason === "container-never-started" && e.budgetReserved === false);
	assert.deepEqual(down.calls.map(([name]) => name), ["uncapped"]);
	// The store gave it back and its answer was lost: the retry finds its question open, and says so too.
	const back = question(async () => assert.fail("given back already"));
	back.deps.questionRuntime.before = async () => ({ refused: "council-uncapped", record: { id: "f".repeat(64), generation: 1, mode: "fresh", cue: "decision", state: "open" } });
	const retried = await runJob(job({ maxCostMicros: null }), back.deps);
	assert.deepEqual([retried.outcome, retried.reason, back.calls.map(([name]) => name)], ["policy", "council-uncapped", ["comment"]]);
	assert.match(back.calls[0][1], /so the question is open again and waits for a person/);
	// With a cap it goes on, a cap of nothing included; and a person's own answer needs none.
	for (const maxCostMicros of [2_000_000, 0]) { const f = question(async () => assert.fail("a run with a cap")); assert.equal((await runJob(job({ maxCostMicros }), f.deps)).outcome, "completed", String(maxCostMicros)); }
	const person = question(async () => assert.fail("a person's own"));
	const before = person.deps.questionRuntime.before;
	person.deps.questionRuntime.before = async () => { const got = await before(); got.continuation.record.answer.actor = { kind: "operator", id: council }; return got; };
	assert.equal((await runJob(job({ maxCostMicros: null }), person.deps)).outcome, "completed");
	// A run that is recovered keeps what it was started by, and there is no question left to give back.
	const again = question(async () => assert.fail("nothing to give back"));
	again.deps.questionRuntime = null;
	const { questionContinuation: _q, ...recovery } = job({ maxCostMicros: null });
	const out = await runJob({ ...recovery, byCouncil: true, recoveryOf: "gh-reply-649" }, again.deps);
	assert.deepEqual([out.outcome, out.reason, again.calls.map(([name]) => name)], ["policy", "council-uncapped", ["comment"]]);
});

test("issue #1241: a bare answer on an item whose request a council settled ends there: said on the issue, recorded, no run, and nothing spent", async () => {
	for (const [word, reason] of [["overruled", "council-overruled"], ["same", "council-decided"]]) {
		const asked = [];
		const f = setup({ councilRuntime: { personSays: async ({ job }) => (asked.push(job.kind), { word, text: `Said: ${word}.` }), decided: async () => false } });
		const out = await runJob(jobOf({ approvalRequestId: undefined }), f.deps);
		assert.deepEqual([out.outcome, out.reason, out.budgetReserved, asked], ["policy", reason, false, ["github"]]);
		assert.deepEqual(f.calls, [["comment", `Said: ${word}.`]], "the comment alone: no approval read, no mint, no reserve, no container");
	}
	// Where a council settled and something did not answer: tried again, with nothing said and nothing started.
	const down = setup({ councilRuntime: { personSays: async () => ({ error: true }), decided: async () => false } });
	await assert.rejects(runJob(jobOf({ approvalRequestId: undefined }), down.deps), (e) => e.reason === "container-never-started" && e.budgetReserved === false);
	assert.deepEqual(down.calls, []);
	// Any other comment is the ordinary way's.
	const f = setup({ councilRuntime: { personSays: async () => null, decided: async () => false } });
	assert.equal((await runJob(jobOf(), f.deps)).outcome, "completed");
});

test("issue #1240: an approval a run parks on goes to the project's council after the park, and its decision is told before anything is spent", async () => {
	const seen = [];
	const councilRuntime = { afterPark: async (args) => (seen.push(["park", args]), { council: "d".repeat(64) }), decided: async (args) => (seen.push(["decided", args]), true) };
	const f = setup({ councilRuntime, pickupProject: "api", replyReceivedAt: AT - 900, takeHeldReplies: async () => (f.calls.push(["take-held"]), { taken: "here" }), runContainer: async () => ({ code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-approval", approval: { action: "deploy:staging", toolCallId: "call-2" } }) });
	const publish = councilRuntime.afterPark;
	councilRuntime.afterPark = async (args) => (f.calls.push(["council"]), publish(args));
	const out = await runJob(jobOf(), f.deps);
	assert.equal(out.reason, "awaiting-approval");
	assert.deepEqual(seen[0], ["decided", { kind: "approval", id: request.requestId, at: AT - 900 }], "the decision this run carries");
	assert.equal(seen.length, 2);
	assert.deepEqual([seen[1][1].project, seen[1][1].baseSha, seen[1][1].request, seen[1][1].taken], ["api", null, { kind: "approval", id: "c".repeat(64) }, true], "and the new request, with the reply that was already held");
	const order = f.calls.map(([name]) => name);
	assert.ok(order.indexOf("council") > order.indexOf("take-held") && order.indexOf("council") < order.lastIndexOf("comment"));
	// A run whose approval could not be published asks nobody: no request waits.
	seen.length = 0;
	const failed = setup({ councilRuntime, pickupProject: "api", runContainer: async () => ({ code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-approval", approval: { action: "deploy:staging", toolCallId: "call-2" } }) });
	failed.runtime.afterPark = async () => ({ error: "ECONNRESET" });
	await runJob(jobOf(), failed.deps);
	assert.deepEqual(seen.map(([name]) => name), ["decided"]);
});

/** A run that hands over a patch for a protected file (issue #1571), as its runner writes it: a file and the digest of its bytes. */
function proposing(made, overrides = {}) {
	const jobDir = tempDir("pi-protected-park-");
	mkdirSync(join(jobDir, "session"));
	const text = approvalFileText({ action: "protected-change", toolCallId: "call-2", summary: "why", patch: "THE PATCH" });
	writeFileSync(join(jobDir, "session", "approval.json"), text);
	const seen = { proposed: [], published: [], carried: [] };
	const f = setup({
		prepareWorkspace: async () => ({ workspaceDir: "/workspace", jobDir, questionRedact: (value) => value, session: { key: request.sessionKey, resume: true, hostDir: join(jobDir, "session") } }),
		imagePreflight: async () => ({ ok: true, piVersion: "1.2.0", capabilities: ["exitAuth", "approvalGates", "protectedChange"] }),
		runContainer: async () => ({ code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-approval", approval: { action: "protected-change", toolCallId: "call-2" }, approvalDigest: createHash("sha256").update(text).digest("hex") }),
		protectedChanges: { propose: async (ask) => (seen.proposed.push(ask), typeof made === "function" ? made() : made), carry: async (r) => seen.carried.push(r) },
		councilRuntime: { decided: async () => true, afterPark: async () => { throw new Error("a council is never asked"); } },
		...overrides,
	});
	f.runtime.afterPark = async (args) => (seen.published.push(args), { ok: true, request: { requestId: "c".repeat(64) }, audit: { requestId: "c".repeat(64), action: "protected-change" } });
	return { ...f, seen, comments: () => f.calls.filter(([name]) => name === "comment").map(([, text_]) => text_) };
}
const proposes = (over = {}) => jobOf({ gates: ["deploy:staging", "protected-change"], ...over });

test("issue #1571: a proposed change is judged before it is asked; its item hears that it waits, and no council is asked", async () => {
	const change = { v: 1, step: "ask" };
	const f = proposing({ change });
	const out = await runJob(proposes(), f.deps);
	assert.equal(out.reason, "awaiting-approval");
	assert.deepEqual(f.seen.proposed.map(({ redact: _, ...ask }) => ask), [{ kind: "github", repo: "org/repo", target: { type: "issue", number: 649 }, patch: "THE PATCH" }]);
	assert.equal(typeof f.seen.proposed[0].redact, "function");
	assert.deepEqual(f.seen.published[0].proposed, { change });
	assert.deepEqual([f.comments().at(-1), f.seen.carried.length], [PROTECTED_CHANGE_COMMENT, 0]);
	assert.ok(f.calls.some(([name, on]) => name === "label" && on === true));
	assert.equal(JSON.stringify(f.comments()).includes("THE PATCH"), false, "the lines are an operator's, never the item's");
});

test("issue #1571: a patch that goes back to its run asks nobody: no comment, no label, and the run goes on at once", async () => {
	const f = proposing({ change: { v: 1, step: "sent-back" }, sentBack: "why it does not hold" });
	const out = await runJob(proposes(), f.deps);
	assert.equal(out.reason, "awaiting-approval");
	assert.equal(f.seen.published[0].proposed.sentBack, "why it does not hold");
	assert.deepEqual([f.seen.carried, f.comments(), f.calls.some(([name, on]) => name === "label" && on === true)], [[{ requestId: "c".repeat(64) }], [], false]);
});

test("issue #1571: one that could not be judged arms nothing and never runs the paid container again", async () => {
	for (const [made, reason, over] of [[{ given: "x" }, "protected-change-refused"], [() => { throw new Error("private"); }, "approval-state-unavailable"], [{ change: {} }, "protected-change-refused", { protectedChanges: undefined }]]) {
		const f = proposing(made, over);
		const out = await runJob(proposes(), f.deps);
		assert.deepEqual([out.outcome, out.reason, f.seen.published.length, f.comments()], ["policy", reason, 0, [APPROVAL_COMMENTS[reason]]]);
	}
	const fork = proposing({ change: {} });
	await runJob(proposes({ fork: { repo: "me/repo" } }), fork.deps).catch(() => {});
	assert.equal(fork.seen.proposed.length, 0);
});

test("issue #1571: how a run goes on after a change is read off its request, never off the queue", async () => {
	const own = { ...request, kind: "github", change: "{}" };
	const carried = (kind, over = {}) => ({ ...own, decision: { decision: "approved", decisionId: approvalChangeJobId(own), actor: { kind, id: "protected-change" }, ...over } });
	for (const [held, said, want] of [[carried("operator"), undefined, "approved"], [carried("system", { decision: "declined" }), "approved", "sent-back"], [request, "approved", undefined]]) {
		const f = setup();
		f.runtime.before = async () => ({ ok: true, request: held, decision, audit });
		await runJob(jobOf({ byChange: said }), f.deps);
		assert.equal(f.captured().byChange, want);
	}
});

test("issue #1571: a run that may propose a change needs an image that hands one over", async () => {
	const caps = (capabilities) => imageCapabilityNeeds(proposes(), {}).flatMap(({ tokens }) => tokens).filter((token) => !capabilities.includes(token));
	assert.deepEqual(caps(["approvalGates", "exitAuth"]).includes("protectedChange"), true);
	assert.equal(imageCapabilityNeeds(jobOf(), {}).flatMap(({ tokens }) => tokens).includes("protectedChange"), false);
});

test("issue #1571: an answer to a question waits while another run of its item waits for an approval, and any other run there is refused as it was", async () => {
	const id = "f".repeat(64);
	const continuation = { record: { id, generation: 1, mode: "fresh", cue: "decision", answer: { actor: { kind: "operator", id: "x" } } }, jobId: "gh-reply-649", question: { cue: "decision" }, commentBody: "go left" };
	const answers = [{ questionContinuation: { id, generation: 1 } }, { parkedReply: true, console: { by: "ops", question: { id, generation: 1 } } }];
	for (const refused of ["approval-pending", "approval-request-unbound"]) {
		for (const answer of answers) {
			const f = setup({ questionRuntime: { before: async (job) => (job.questionContinuation ? { continuation } : { pass: true }) } });
			f.runtime.before = async () => ({ refused });
			await assert.rejects(runJob(jobOf({ approvalRequestId: undefined, ...answer }), f.deps), (error) => error instanceof ItemBusyHold && error.budgetReserved === false);
			assertNoSpend(f.calls);
			assert.deepEqual(f.calls.filter(([name]) => name === "comment"), [], "nobody is told that it did not run: it will");
		}
		const f = setup();
		f.runtime.before = async () => ({ refused });
		assert.equal((await runJob(jobOf({ approvalRequestId: undefined }), f.deps)).reason, refused);
	}
	const f = setup({ questionRuntime: { before: async () => ({ continuation }) } });
	f.runtime.before = async () => ({ refused: "approval-policy-changed" });
	assert.equal((await runJob(jobOf({ approvalRequestId: undefined, ...answers[0] }), f.deps)).reason, "approval-policy-changed", "nothing to wait for");
});

test("issue #1571: a run that asks for an approval while another run's waits on the item is told that one stands, and never that the store failed", async () => {
	for (const made of [{ change: { v: 1 } }, { change: { v: 1 }, sentBack: "why it does not hold" }]) {
		const f = proposing(made);
		f.runtime.afterPark = async () => ({ refused: "target-pending" });
		const out = await runJob(jobOf({ gates: ["protected-change"] }), f.deps);
		assert.deepEqual([out.outcome, out.reason, f.comments(), f.seen.carried], ["policy", "approval-target-pending", [APPROVAL_COMMENTS["approval-target-pending"]], []]);
	}
	assert.match(APPROVAL_COMMENTS["approval-target-pending"], /Another run on this item already waits for an approval/);
});
