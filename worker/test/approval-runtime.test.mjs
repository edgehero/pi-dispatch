import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { approvalAudit, approvalConfigDigest, approvalRequestId, makeCheckApprovalPolicy } from "../src/approval-policy.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { APPROVAL_END_PREFIX, APPROVAL_EXPIRED_COMMENT, APPROVAL_REVOKED_COMMENT, approvalExpiryJobId, approvalPolicyOf, endChangedApproval, judgeApprovalEnd, makeApprovalRuntime } from "../src/approval-runtime.mjs";
import { makeApprovalStore, approvalDueKey, approvalTargetKey } from "../src/approval-state.mjs";
import { cleanTouch, makeTouchStore, TOUCH_CAUSES, WAIT_END_REASONS } from "../src/touch-state.mjs";
import { makeTouchOutbox } from "../src/touch-outbox.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const AT = Date.parse("2026-10-28T10:00:00Z");
const clock = () => AT;
const job = (extra = {}) => ({ id: "job-1", approvalRequestId: "request-1", kind: "github", resume: true, repo: "org/repo", maxCostUsd: "1.00", target: { type: "issue", number: 649 }, gates: ["deploy:staging", "budget-raise"], gateTimeout: 1, gateBudgetRaiseUsd: "3.00", trigger: { sender: { id: 123 }, deliveryId: "delivery-1", comment: { body: "/approve" } }, ...extra });
const request = (extra = {}) => ({ requestId: "request-1", runId: "parked-1", kind: "github", repo: "org/repo", target: { type: "issue", number: 649 }, host: "host-1", configDigest: "digest", action: "budget-raise", toolCallId: "call-1", sessionKey: "session-1", state: "pending", createdAt: AT, resumeJob: job(), ...extra });
const accepted = (extra = {}) => request({ state: "decided", decision: { decisionId: "job-1", decision: "approved", text: "private reason", actor: { kind: "forge", id: "123" }, at: AT }, ...extra });

function setup({ pending = request(), checkPolicy = () => ({ ok: true, digest: "digest" }), hooks = {}, methods = {} } = {}) {
	const calls = [];
	const store = {
		async find() { calls.push("find"); return { ok: true, request: pending }; },
		async read() { return { ok: true, request: null }; },
		async decide(value) { calls.push(["decide", value]); return { ok: true, request: accepted({ decision: { ...value, at: AT } }) }; },
		async claim(value) { calls.push(["claim", value]); return { ok: true, request: accepted() }; },
		async publish(value) { calls.push(["publish", value]); return { ok: true, request: { ...value, state: "pending" } }; },
		async cancel(value) { calls.push(["cancel", value]); return { ok: true, request: accepted({ state: "finished", decision: { decisionId: "revocation-request-1", decision: "declined", actor: { kind: "system", id: "revocation" }, text: "", at: AT } }) }; },
		async tidyOpen() { return { ok: true, removed: 0 }; },
		...methods,
	};
	return { calls, store, runtime: makeApprovalRuntime({ store, checkPolicy, now: clock, host: "host-1", ...hooks }) };
}

test("no active request leaves ordinary parked behavior alone, but explicit stale IDs refuse", async () => {
	const { runtime } = setup({ pending: null });
	assert.deepEqual(await runtime.before(job({ approvalRequestId: undefined, parkedReply: true, gates: undefined, gateTimeout: undefined, gateBudgetRaiseUsd: undefined })), { ok: true });
	assert.deepEqual(await runtime.before(job({ approvalRequestId: "stale" })), { refused: "approval-request-stale" });
});

test("initial gated runs validate queued configuration and the current policy before spending", async () => {
	const changed = setup({ pending: null, checkPolicy: () => ({ refused: "approval-policy-changed" }) });
	assert.deepEqual(await changed.runtime.before(job({ approvalRequestId: undefined })), { refused: "approval-policy-changed" });
	const valid = setup({ pending: null });
	assert.equal((await valid.runtime.before(job({ approvalRequestId: undefined }))).ok, true);
	for (const extra of [{ gates: ["push"] }, { resume: false }, { gates: ["budget-raise"], gateBudgetRaiseUsd: "0.01" }, { gateTimeout: 0 }, { recover: true }]) {
		const { runtime, calls } = setup({ pending: null });
		assert.deepEqual(await runtime.before(job({ ...extra, approvalRequestId: undefined })), { refused: "approval-config-invalid" });
		assert.deepEqual(calls, ["find"]);
	}
});

test("free host, policy, identity and noncomment refusals never decide or claim", async () => {
	for (const [options, input, reason] of [
		[{ pending: request({ host: "elsewhere" }) }, job(), "approval-host-mismatch"],
		[{}, job({ approvalRequestId: "old" }), "approval-request-stale"],
		[{}, job({ approvalRequestId: undefined }), "approval-request-unbound"],
		// Issue #1736: the words of an agent's session decide no approval, not even in a job that names it.
		[{}, job({ console: { by: "mac", for: "rob" } }), "approval-request-unbound"],
		[{ checkPolicy: () => ({ ok: true, digest: "changed" }) }, job(), "approval-policy-changed"],
		[{ checkPolicy: () => ({ refused: "approval-policy-changed" }) }, job(), "approval-policy-changed"],
		[{}, job({ trigger: {} }), "approval-pending"],
		[{}, job({ trigger: { comment: { body: "/approve" } } }), "approval-author-missing"],
		[{}, job({ id: undefined }), "approval-job-id-missing"],
	]) {
		const { runtime, calls } = setup(options);
		assert.equal((await runtime.before(input)).refused, reason);
		assert.deepEqual(calls, reason === "approval-policy-changed" ? ["find", ["cancel", { requestId: "request-1", jobId: "job-1" }]] : ["find"]);
	}
});

test("approved budget decision uses the private canonical result and an audit without text", async () => {
	const { runtime, calls } = setup();
	const out = await runtime.before(job());
	assert.equal(out.ok, true);
	assert.equal(out.budgetCapUsd, "3.00");
	assert.deepEqual(out.decision, { requestId: "request-1", action: "budget-raise", toolCallId: "call-1", decision: "approved", text: "private reason" });
	assert.deepEqual(out.audit, approvalAudit(accepted()));
	assert.equal(JSON.stringify(out.audit).includes("private reason"), false);
	assert.equal(calls[1][1].decision, "approved");
	assert.deepEqual(calls[2], ["claim", { requestId: "request-1", jobId: "job-1" }]);
});

test("forge replies with the configured trigger phrase still parse typed decisions", async () => {
	const { runtime, calls } = setup();
	await runtime.before(job({ trigger: { sender: { id: 123 }, matched: { phrase: "@pi" }, comment: { body: "@pi /approve" } } }));
	assert.equal(calls.find((call) => call[0] === "decide")[1].decision, "approved");
});

test("declines and questions cannot elevate the cap, and a failed claim never grants a decision", async () => {
	for (const decision of ["declined", "question"]) {
		const { runtime } = setup({ methods: { async claim() { return { ok: true, request: accepted({ decision: { ...accepted().decision, decision } }) }; } } });
		const out = await runtime.before(job());
		assert.equal(out.decision.decision, decision);
		assert.equal("budgetCapUsd" in out, false);
	}
	const { runtime } = setup({ methods: { async claim() { return { refused: "not-decided" }; } } });
	assert.deepEqual(await runtime.before(job()), { refused: "approval-state-conflict" });
});

test("only a bound synthetic job consumes an immutable system expiry decision", async () => {
	const expired = accepted({ decision: { ...accepted().decision, decision: "declined", actor: { kind: "system", id: "expiry" } } });
	const { runtime, calls } = setup({ pending: expired, methods: { async claim() { return { ok: true, request: expired }; } } });
	assert.deepEqual(await runtime.before(job()), { refused: "approval-expired" });
	const out = await runtime.before(job({ id: approvalExpiryJobId("request-1"), approvalRequestId: "request-1", trigger: { deliveryId: "expiry-request-1" } }));
	assert.equal(out.decision.decision, "declined");
	assert.equal(calls.some((call) => Array.isArray(call) && call[0] === "decide"), false);
	const plain = setup();
	assert.deepEqual(await plain.runtime.before(job({ id: approvalExpiryJobId("request-1"), approvalRequestId: "request-1", trigger: { deliveryId: "expiry-request-1" } })), { refused: "approval-expiry-invalid" });
});

test("the human losing the deadline race cannot consume the system decline", async () => {
	const { runtime, calls } = setup({ methods: { async decide() { return { ok: true, request: accepted({ decision: { ...accepted().decision, decision: "declined", actor: { kind: "system", id: "expiry" } } }) }; } } });
	assert.deepEqual(await runtime.before(job()), { refused: "approval-expired" });
	assert.equal(calls.some((call) => Array.isArray(call) && call[0] === "claim"), false);
});

test("parking publishes bound metadata without the model summary and strips effective-only fields", async () => {
	const { runtime, calls } = setup();
	const out = await runtime.afterPark({ job: job({ maxCostMicros: 123, logins: { openai: "two" } }), session: { key: "session-1" }, metadata: { action: "budget-raise", toolCallId: "call-1", summary: "private summary" } });
	const value = calls.find((call) => call[0] === "publish")[1];
	assert.equal(value.requestId, approvalRequestId("job-1", "call-1"));
	assert.equal(value.expiresAt, AT + 86400_000);
	assert.equal(value.sessionKey, "session-1");
	assert.equal(value.resumeJob.id, undefined);
	assert.equal(value.resumeJob.maxCostMicros, undefined);
	assert.equal(value.resumeJob.logins, undefined, "the run that goes on has its logins decided at its own pickup (issue #1605)");
	assert.equal(JSON.stringify(value).includes("private summary"), false);
	assert.equal(out.audit.requestId, value.requestId);
});

test("parking retry reuses the durable request instead of moving its deadline", async () => {
	const prior = request({ requestId: approvalRequestId("job-1", "call-1"), runId: "job-1" });
	const { runtime, calls } = setup({ methods: { async read() { return { ok: true, request: prior }; } } });
	const out = await runtime.afterPark({ job: job(), session: { key: "session-1" }, metadata: { action: "budget-raise", toolCallId: "call-1" } });
	assert.deepEqual(out.request, prior);
	assert.equal(calls.length, 0);
});

test("every sweep takes what an earlier release's worker left out of the list of open requests, and one that could not is no failure of the sweep (issue #1309)", async () => {
	let tidied = 0;
	const due = [{ ok: true, requestIds: [] }, { ok: true, requestIds: [] }, { error: "ECONNREFUSED" }];
	const { runtime } = setup({ methods: { async tidyOpen() { tidied += 1; return tidied === 2 ? { error: "ECONNREFUSED" } : { ok: true, removed: 3 }; }, async due() { return due.shift(); } } });
	assert.deepEqual([await runtime.sweep(), await runtime.sweep()], [{ ok: true, enqueued: 0, failures: [] }, { ok: true, enqueued: 0, failures: [] }]);
	assert.equal((await runtime.sweep()).ok, undefined, "what is due could not be read");
	assert.equal(tidied, 3);
});

test("expiry enqueue faults are loud and retry the same durable decline", async () => {
	const expired = accepted({ decision: { ...accepted().decision, decision: "declined", actor: { kind: "system", id: "expiry" } } });
	let attempts = 0;
	const comments = [];
	const { runtime } = setup({ methods: {
		async due() { return { ok: true, requestIds: ["request-1"] }; },
		async read() { return { ok: true, request: expired }; },
		async expire() { return { ok: true, request: expired }; },
	}, hooks: {
		async enqueueExpiry(r) { assert.equal(r.requestId, "request-1"); if (++attempts === 1) throw new Error("offline"); return { ok: true }; },
		async comment(r, text) { comments.push([r.requestId, text]); },
	} });
	assert.equal((await runtime.sweep()).ok, false);
	assert.deepEqual(await runtime.sweep(), { ok: true, enqueued: 1, failures: [] });
	assert.deepEqual(comments, [["request-1", APPROVAL_EXPIRED_COMMENT]]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("approval-runtime tests REQUIRE VALKEY_TEST_URL");
const live = url ? false : "VALKEY_TEST_URL not set; durable orchestration needs real Valkey";

test("durable park, restart, approved resume and another park reject replies bound to the old request", { skip: live }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	// The suite never flushes database 0; unique request/target keys and exact cleanup keep concurrent tests apart.
	const liveUrl = new URL(url);
	liveUrl.pathname = "/0";
	const redis = makeRedisClient(liveUrl.toString());
	redis.on("error", () => {});
	const root = job({ id: `approval-runtime-test-${randomBytes(12).toString("hex")}`, approvalRequestId: undefined });
	root.repo = `org/${root.id}`;
	const requestIds = [];
	t.after(async () => {
		for (const id of requestIds) { await redis.del(`run:approval:request:${id}`); await redis.zrem("run:approval:due", id); await redis.zrem(approvalDueKey("host-1"), id); }
		await redis.del(approvalTargetKey(root));
		await redis.quit();
	});
	const runtime = () => makeApprovalRuntime({ store: makeApprovalStore({ redis, now: clock }), now: clock, host: "host-1", checkPolicy: (j) => ({ ok: true, digest: approvalConfigDigest(j) }) });
	const parked = await runtime().afterPark({ job: root, session: { key: "saved-session" }, metadata: { action: "budget-raise", toolCallId: "gate-1" } });
	assert.equal(parked.ok, true);
	requestIds.push(parked.request.requestId);
	const reply = { ...root, id: `${root.id}-reply`, approvalRequestId: parked.request.requestId };
	const approved = await runtime().before(reply);
	assert.equal(approved.ok, true);
	assert.equal(approved.budgetCapUsd, "3.00");
	assert.equal(approved.decision.toolCallId, "gate-1");
	assert.deepEqual(await runtime().before(reply), approved, "a retry after process restart sees the canonical decision");
	assert.equal((await runtime().before({ ...reply, gateBudgetRaiseUsd: "9.00" })).refused, "approval-policy-changed");
	assert.equal((await runtime().finish({ requestId: parked.request.requestId, jobId: reply.id })).ok, true);
	const next = await runtime().afterPark({ job: reply, session: { key: "saved-session" }, metadata: { action: "deploy:staging", toolCallId: "gate-2" } });
	assert.equal(next.ok, true);
	requestIds.push(next.request.requestId);
	assert.deepEqual(await runtime().before(reply), { refused: "approval-request-stale" });
	assert.deepEqual(await runtime().before({ ...reply, id: `${root.id}-unbound`, approvalRequestId: undefined }), { refused: "approval-request-unbound" });
	assert.equal((await makeApprovalStore({ redis, now: clock }).read(next.request.requestId)).request.state, "pending");
});


test("parking carries the configured host queue while a single-host deployment leaves routing absent", async () => {
	for (const hostQueue of [null, "pi-jobs@host-1"]) {
		const { runtime, calls } = setup({ hooks: { hostQueue } });
		const out = await runtime.afterPark({ job: job(), session: { key: "session-1" }, metadata: { action: "budget-raise", toolCallId: "call-1" } });
		assert.ok(out.audit);
		const published = calls.find((call) => Array.isArray(call) && call[0] === "publish")[1];
		assert.equal(published.hostQueue, hostQueue ?? undefined);
	}
});

test("the wired runtime requires transcript generation binding both when publishing and when granting a decision", async () => {
	const missing = setup({ hooks: { requireSessionDigest: true } });
	assert.deepEqual(await missing.runtime.before(job()), { refused: "approval-session-unavailable" });
	assert.equal(missing.calls.some((call) => call[0] === "decide"), false);
	assert.deepEqual(await missing.runtime.afterPark({ job: job(), session: { key: "session-1" }, metadata: { action: "budget-raise", toolCallId: "call-1" } }), { refused: "approval-session-unavailable" });
	const present = setup({ hooks: { requireSessionDigest: true } });
	const out = await present.runtime.afterPark({ job: job(), session: { key: "session-1", digest: "a".repeat(64) }, metadata: { action: "budget-raise", toolCallId: "call-1" } });
	assert.equal(out.ok, true);
	assert.equal(present.calls.find((call) => call[0] === "publish")[1].sessionDigest, "a".repeat(64));
});

test("a bound reply retires revoked policy without returning a runnable decision; unavailable policy stays pending", async () => {
	const changed = setup({ checkPolicy: () => ({ refused: "approval-policy-changed" }) });
	const out = await changed.runtime.before(job());
	assert.equal(out.refused, "approval-policy-changed");
	assert.equal(out.request.state, "finished");
	assert.equal(out.audit.actorId, "revocation");
	assert.equal(out.decision, undefined);
	assert.equal(out.budgetCapUsd, undefined);
	assert.deepEqual(changed.calls, ["find", ["cancel", { requestId: "request-1", jobId: "job-1" }]]);
	const unknown = setup({ checkPolicy: () => ({ refused: "approval-policy-unavailable" }) });
	assert.deepEqual(await unknown.runtime.before(job()), { refused: "approval-policy-unavailable" });
	assert.deepEqual(unknown.calls, ["find"]);
	const unbound = setup({ checkPolicy: () => ({ refused: "approval-policy-changed" }) });
	assert.deepEqual(await unbound.runtime.before(job({ approvalRequestId: undefined })), { refused: "approval-request-unbound" });
	assert.deepEqual(unbound.calls, ["find"], "an older unbound queue entry cannot cancel a newer request");
});

test("expiry withdraws revoked policy without enqueuing; unavailable policy remains retryable", async () => {
	for (const reason of ["approval-policy-changed", "approval-policy-unavailable"]) {
		const comments = [];
		let cancelled = 0;
		let enqueued = 0;
		const { runtime } = setup({
			checkPolicy: () => ({ refused: reason }),
			methods: {
				async due(limit, host) { assert.equal(host, "host-1"); return { ok: true, requestIds: ["request-1"] }; },
				async read() { return { ok: true, request: request() }; },
				async cancel() { cancelled++; return { ok: true, request: accepted({ state: "finished" }) }; },
				async expire() { throw new Error("revoked or unknown policy must not expire into a runnable job"); },
			},
			hooks: { async enqueueExpiry() { enqueued++; }, async comment(r, text) { comments.push(text); } },
		});
		const out = await runtime.sweep();
		assert.equal(enqueued, 0);
		assert.equal(cancelled, reason === "approval-policy-changed" ? 1 : 0);
		assert.equal(out.ok, reason === "approval-policy-changed");
		assert.deepEqual(comments, reason === "approval-policy-changed" ? [APPROVAL_REVOKED_COMMENT] : []);
	}
});

// Issue #761: a triggers file written by a newer pi-dispatch is neither a changed policy nor an unreadable one here. The
// runtime hands `{ newer: true }` through untouched (the processor defers the job), and on the way it cancels, decides,
// claims, publishes, expires and enqueues nothing, and the sweep leaves the request due for a build that reads the file.
test("a newer triggers file passes through as { newer: true } and moves no request: before, park and sweep", async () => {
	const newer = () => ({ newer: true });
	const initial = setup({ pending: null, checkPolicy: newer });
	assert.deepEqual(await initial.runtime.before(job({ approvalRequestId: undefined })), { newer: true });
	assert.deepEqual(initial.calls, ["find"]);
	const bound = setup({ checkPolicy: newer });
	assert.deepEqual(await bound.runtime.before(job()), { newer: true }, "a bound reply is neither decided nor claimed, and its request not cancelled");
	assert.deepEqual(bound.calls, ["find"]);
	const parked = setup({ checkPolicy: newer });
	assert.deepEqual(await parked.runtime.afterPark({ job: job(), session: { key: "session-1" }, metadata: { action: "budget-raise", toolCallId: "call-1" } }), { newer: true });
	assert.deepEqual(parked.calls, [], "nothing published");
	let touched = 0;
	const { runtime } = setup({
		checkPolicy: newer,
		methods: {
			async due() { return { ok: true, requestIds: ["request-1"] }; },
			async read() { return { ok: true, request: request() }; },
			async cancel() { touched++; return { ok: true, request: accepted() }; },
			async expire() { touched++; return { ok: true, request: accepted() }; },
		},
		hooks: { async enqueueExpiry() { touched++; }, async comment() { touched++; } },
	});
	assert.deepEqual(await runtime.sweep(), { ok: true, enqueued: 0, failures: [] }, "not a failure: the request stays due and the next sweep asks again");
	assert.equal(touched, 0);
});

// Issue #1144: a gated GitLab merge request rule that matches by label. Its jobs carry `matched.type: "label"` (the
// receiver's `routeMergeRequest`) while the rule's `on.type` is `pull_request`, and the live policy check held the two
// apart, so every such job was refused `approval-policy-changed` at its first pickup and again when it parked. The real
// check over a real triggers file, and each forge's pull request match as its receiver writes it.
test("a gated, label-matched GitLab merge request passes its approval policy at pickup and at its park, as GitHub's and Forgejo's do (issue #1144)", async () => {
	for (const [what, kind, on, matched] of [
		["GitLab, matched by label", "gitlab", { type: "pull_request", action: ["update"], any: ["pi:ask"] }, { index: 0, type: "label", label: "pi:ask" }],
		["GitHub", "github", { type: "pull_request", action: ["labeled"], any: ["pi:ask"] }, { index: 0, type: "pull_request", action: "labeled" }],
		["Forgejo", "forgejo", { type: "pull_request", action: ["label_updated"], any: ["pi:ask"] }, { index: 0, type: "pull_request", action: "label_updated" }],
	]) {
		const run = { kind, flow: "plan", resume: true, gates: ["deploy:staging"] };
		const text = JSON.stringify({ triggers: [{ on, run }] });
		const checkPolicy = makeCheckApprovalPolicy({ triggersPath: "/triggers.json", parseTriggers, fs: { readFileSync: () => text } });
		const gated = { ...run, id: `${kind}-gated`, repo: "group/proj", target: { type: "pull_request", number: 12 }, trigger: { matched } };
		const { runtime } = setup({ pending: null, checkPolicy });
		const picked = await runtime.before(gated);
		assert.equal(picked.ok, true, `${what}: its first pickup (${JSON.stringify(picked)})`);
		const parked = await runtime.afterPark({ job: gated, session: { key: "saved-session" }, metadata: { action: "deploy:staging", toolCallId: "call-1" } });
		assert.equal(parked.ok, true, `${what}: its park opens the request (${JSON.stringify(parked)})`);
	}
});

test("a valid comment reply cannot approve a timeless request after its initiating label declaration is withdrawn", { skip: live }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const liveUrl = new URL(url);
	liveUrl.pathname = "/0";
	const redis = makeRedisClient(liveUrl.toString());
	redis.on("error", () => {});
	const records = [];
	t.after(async () => {
		for (const r of records) {
			await redis.del(`run:approval:request:${r.requestId}`, approvalTargetKey(r));
			await redis.zrem("run:approval:due", r.requestId);
			await redis.zrem(approvalDueKey(r.host), r.requestId);
		}
		await redis.quit();
	});
	for (const state of ["unchanged", "removed", "changed"]) {
		const id = `approval-source-${randomBytes(12).toString("hex")}`;
		const run = { kind: "github", flow: "fix", resume: true, gates: ["deploy:staging"] };
		const label = { on: { type: "label", any: ["pi:fix"] }, run };
		const comment = { on: { type: "comment", phrase: "@pi" }, run };
		let text = JSON.stringify({ triggers: [label, comment] });
		const checkPolicy = makeCheckApprovalPolicy({ triggersPath: "/triggers.json", parseTriggers, fs: { readFileSync: () => text } });
		const original = { ...run, id, repo: `org/${id}`, target: { type: "issue", number: 649 }, trigger: { matched: { index: 0, type: "label" } } };
		const actualStore = makeApprovalStore({ redis, now: clock });
		let decisions = 0;
		const store = { ...actualStore, async decide(value) { decisions++; return actualStore.decide(value); } };
		const runtime = makeApprovalRuntime({ store, checkPolicy, host: "host-1", now: clock });
		const parked = await runtime.afterPark({ job: original, session: { key: "saved-session" }, metadata: { action: "deploy:staging", toolCallId: "source-call" } });
		assert.equal(parked.ok, true);
		records.push(parked.request);
		assert.equal(parked.request.expiresAt, undefined, "the request cannot depend on a timeout sweep to notice withdrawal");
		const reply = { ...original, id: `${id}-reply`, approvalRequestId: parked.request.requestId, trigger: { sender: { id: 123 }, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "/approve" } } };
		if (state !== "unchanged") text = JSON.stringify({ triggers: [{ ...label, run: { ...run, gates: state === "removed" ? undefined : ["deploy:production"] } }, comment] });
		assert.equal(checkPolicy(reply).ok, true, "the independent comment declaration is still unchanged and valid");
		const out = await runtime.before(reply);
		if (state === "unchanged") {
			assert.equal(out.ok, true);
			assert.equal(out.decision.decision, "approved");
			assert.equal(decisions, 1);
		} else {
			assert.equal(out.refused, "approval-policy-changed");
			assert.equal(out.decision, undefined);
			assert.equal(decisions, 0, "no approval was accepted and no continuation authority was returned");
			assert.equal((await actualStore.read(parked.request.requestId)).request.state, "finished");
			assert.equal((await actualStore.find(original)).request, null);
		}
	}
});

test("accepted human approval decisions are touches even when the later continuation cannot claim, system expiry is not", async () => {
	const writes = [];
	const { runtime } = setup({ hooks: { touchStore: { write: async (e) => { writes.push(e); return { ok: true }; } } }, methods: { async claim() { return { refused: "claim-conflict" }; } } });
	await runtime.before(job());
	assert.equal(writes.length, 1);
	assert.equal(writes[0].runId, "parked-1");
	assert.equal(writes[0].cause, "approval-decision");
	assert.equal(writes[0].at, AT);
	assert.ok(!JSON.stringify(writes).includes("private reason"));
	writes.length = 0;
	const system = accepted({ decision: { ...accepted().decision, actor: { kind: "system", id: "expiry" }, decision: "declined" } });
	const expired = setup({ pending: system, hooks: { touchStore: { write: async (e) => writes.push(e) } } });
	assert.equal((await expired.runtime.before(job())).refused, "approval-expired");
	assert.equal(writes.length, 1);
	assert.equal(writes[0].type, "wait-end");
	assert.equal(writes[0].reason, "approval-expired");
	assert.equal(writes[0].cause, undefined, "system expiry ends waiting but never creates a human touch");
});

test("terminal approval wait facts have a closed vocabulary separate from all six human causes", () => {
	assert.deepEqual(WAIT_END_REASONS, ["approval-expired", "approval-policy-changed", "council-settled"]);
	assert.equal(TOUCH_CAUSES.length, 6);
	const event = cleanTouch({ type: "wait-end", reason: "approval-expired", runId: "parked", at: AT, nonce: "request", text: "private answer" });
	assert.equal(event.reason, "approval-expired");
	assert.equal(event.cause, undefined);
	assert.ok(!JSON.stringify(event).includes("private"));
	assert.notEqual(event.id, cleanTouch({ ...event, id: undefined, reason: "approval-policy-changed", nonce: "request" }).id);
	for (const value of [{ ...event, reason: "config-invalid" }, { ...event, cause: "approval-decision" }, { ...event, reason: undefined }]) assert.equal(cleanTouch(value), null);
});

test("revocation preserves an earlier decision's wait end and never invents closure when cancellation is refused", async () => {
	const writes = [];
	const hooks = { touchStore: { write: async (event) => { writes.push(event); return { ok: true }; } } };
	const earlier = AT - 3600_000;
	const changed = setup({ checkPolicy: () => ({ refused: "approval-policy-changed" }), hooks, methods: { cancel: async () => ({ ok: true, request: accepted({ state: "finished", decision: { ...accepted().decision, at: earlier } }) }) } });
	assert.equal((await changed.runtime.before(job())).refused, "approval-policy-changed");
	assert.equal(writes[0].at, earlier, "withdrawal cannot extend a wait that already ended at an immutable human decision");
	const refused = setup({ checkPolicy: () => ({ refused: "approval-policy-changed" }), hooks, methods: { cancel: async () => ({ refused: "not-claimed" }) } });
	assert.equal((await refused.runtime.before(job())).refused, "approval-state-conflict");
	assert.equal(writes.length, 1, "a refused cancellation publishes no terminal proof");
});

test("real approval transitions publish nonhuman wait ends, and outbox repair never repeats a transition or continuation", { skip: live }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	const prefix = `pi-test-approval-wait-${randomBytes(12).toString("hex")}:`;
	let at = AT - 86400_000;
	const touches = makeTouchStore({ redis, prefix, now: () => at, retentionDays: 90 });
	let available = true;
	const outboxDir = join(tempDir("pd-approval-wait-"), "outbox");
	const writer = { ...touches, write: (event) => available ? touches.write(event) : Promise.resolve({ error: "touch-index-unavailable" }) };
	const outbox = makeTouchOutbox({ dir: outboxDir, store: writer });
	const retained = [];
	t.after(async () => {
		for (const r of retained) { await redis.del(`run:approval:request:${r.requestId}`, approvalTargetKey(r)); await redis.zrem("run:approval:due", r.requestId); await redis.zrem(approvalDueKey(r.host), r.requestId); }
		const keys = await redis.keys(`${prefix}*`); if (keys.length) await redis.del(...keys);
		await redis.quit();
	});
	await touches.initialize();
	const modes = ["sweep-expiry", "bound-expiry", "deadline-race", "reply-revocation", "sweep-revocation", "synthetic-expiry"];
	for (const [index, mode] of modes.entries()) {
		at = AT + index * 5 * 86400_000;
		const id = `wait-${randomBytes(8).toString("hex")}`;
		const host = `${id}-host`;
		const original = job({ id, approvalRequestId: undefined, repo: `org/${id}`, gateTimeout: mode === "reply-revocation" ? undefined : 1 });
		const actualStore = makeApprovalStore({ redis, now: () => at });
		const moves = { expire: 0, cancel: 0, decide: 0, claim: 0, enqueue: 0 };
		const store = { ...actualStore };
		for (const name of ["expire", "cancel", "decide", "claim"]) store[name] = async (...args) => { moves[name]++; return actualStore[name](...args); };
		let revoked = false;
		const runtime = makeApprovalRuntime({ store, now: () => at, host, touchOutbox: outbox, checkPolicy: () => revoked ? { refused: "approval-policy-changed" } : { ok: true, digest: "digest" }, enqueueExpiry: async () => { moves.enqueue++; return { ok: true }; } });
		const parked = await runtime.afterPark({ job: original, session: { key: "saved-session" }, metadata: { action: "budget-raise", toolCallId: "call" } });
		assert.equal(parked.ok, true);
		retained.push(parked.request);
		at += 2 * 86400_000;
		const reply = { ...original, id: `${id}-reply`, approvalRequestId: parked.request.requestId };
		if (mode.includes("revocation")) revoked = true;
		if (["bound-expiry", "synthetic-expiry"].includes(mode)) assert.equal((await actualStore.expire(parked.request.requestId)).ok, true);
		available = mode !== "sweep-expiry";
		if (mode.startsWith("sweep")) assert.equal((await runtime.sweep()).ok, true);
		else if (mode === "synthetic-expiry") assert.equal((await runtime.before({ ...reply, id: approvalExpiryJobId(parked.request.requestId), trigger: { deliveryId: `expiry-${parked.request.requestId}` } })).ok, true);
		else assert.equal((await runtime.before(reply)).refused, mode === "reply-revocation" ? "approval-policy-changed" : "approval-expired");
		if (mode === "bound-expiry") assert.equal((await runtime.before(reply)).refused, "approval-expired", "an already terminal read may republish proof, never move its original time");
		const expectedAt = revoked ? at : parked.request.expiresAt;
		if (!available) {
			assert.equal((await touches.read()).coverage.partial, true, "an unpublished terminal transition remains visible as uncertainty");
			const priorMoves = { ...moves };
			available = true;
			at += 3600_000;
			assert.deepEqual(await makeTouchOutbox({ dir: outboxDir, store: writer }).repair(), { repaired: 1, pending: 0, invalid: 0 });
			assert.deepEqual(moves, priorMoves, "publication repair cannot repeat approval operations or enqueue a continuation");
			assert.equal((await touches.read()).coverage.partial, false);
		}
		const events = (await touches.read()).events.filter((event) => event.runId === id);
		assert.equal(events.length, 1, mode);
		assert.equal(events[0].type, "wait-end");
		assert.equal(events[0].reason, revoked ? "approval-policy-changed" : "approval-expired");
		assert.equal(events[0].at, expectedAt, "expiry uses the original deadline; revocation uses its trusted cancellation clock");
		assert.equal(events[0].cause, undefined);
		assert.equal(moves.enqueue, mode === "sweep-expiry" ? 1 : 0);
		if (mode === "deadline-race") assert.equal(moves.claim, 0, "the late human cannot consume the system decline");
	}
	assert.equal((await touches.read()).events.length, modes.length);
});

// Issue #1357: a request whose trigger changed has no deadline to end it where it was asked with none, and refuses every run on
// its item until something ends it. Over the real store and the real triggers policy: what a person's End does, and to what.
const PERSON = "a".repeat(64);
const OTHER = "b".repeat(64);
const asking = { kind: "github", flow: "fix", resume: true, gates: ["budget-raise"], maxCostUsd: 5, gateBudgetRaiseUsd: 8 };
const changes = { "its raise changed": { ...asking, gateBudgetRaiseUsd: 20 }, "its gates are gone": (({ gates, gateBudgetRaiseUsd, ...rest }) => rest)(asking) };

/** One parked request on an item of its own: `trigger(run)` edits its trigger, `run(extra)` is a job on the item. */
async function parkedRequest(t, { gateTimeout } = {}) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	const runId = `gh-end-${randomBytes(8).toString("hex")}`, repo = `org/${runId}`;
	let at = AT, file = "";
	const now = () => at;
	const store = makeApprovalStore({ redis, now });
	const base = { ...asking, ...(gateTimeout ? { gateTimeout } : {}) };
	const trigger = (run, above = []) => { file = JSON.stringify({ triggers: [...above, { on: { type: "label", any: ["pi:go"] }, run: { ...run, ...(gateTimeout && run.gates ? { gateTimeout } : {}) } }] }); };
	const checkPolicy = makeCheckApprovalPolicy({ triggersPath: "/t.json", parseTriggers, fs: { readFileSync: () => file } });
	// A host of its own: a sweep takes every due request of its host, and another test file parks its own on this database at the same time.
	const host = runId;
	const enqueued = [];
	const runtime = makeApprovalRuntime({ store, now, host, checkPolicy, enqueueExpiry: async (r) => { enqueued.push(r.requestId); return { ok: true }; } });
	const run = (extra = {}) => ({ ...base, id: runId, repo, target: { type: "issue", number: 415 }, trigger: { matched: { index: 0, type: "label", label: "pi:go" } }, ...extra });
	trigger(asking);
	const parked = await runtime.afterPark({ job: run(), session: { key: "saved-session" }, metadata: { action: "budget-raise", toolCallId: "call" } });
	assert.equal(parked.ok, true, JSON.stringify(parked));
	const { requestId } = parked.request;
	t.after(async () => { await redis.del(`run:approval:request:${requestId}`, approvalTargetKey(parked.request)); await redis.zrem("run:approval:due", requestId); await redis.zrem(approvalDueKey(host), requestId); await redis.quit(); });
	const reply = (id, body) => run({ id, approvalRequestId: requestId, trigger: { ...run().trigger, comment: { body }, sender: { id: 5 }, deliveryId: id } });
	const end = (person = PERSON, over = {}) => endChangedApproval({ requestId, person }, { store, policy: approvalPolicyOf(checkPolicy), now, ...over });
	// A reply's job on one of the two queues this host drains, as BullMQ keeps it: its hash, until it is removed.
	const job = async (id, queue = "pi-jobs") => { const at = `bull:${queue}:${id}`; await redis.hset(at, "name", "github"); t.after(() => redis.del(at).catch(() => {})); return () => redis.del(at); };
	return { redis, store, runtime, host, job, run, reply, end, trigger, requestId, runId, enqueued, file: () => file, later: (ms) => { at += ms; } };
}

for (const [what, changed] of Object.entries(changes)) test(`a person ends a request when ${what}: it stands for ever until then and refuses every run on its item, and after it the item is free`, { skip: live }, async (t) => {
	const p = await parkedRequest(t);
	p.trigger(changed);
	p.later(400 * 86400_000);
	assert.deepEqual(await p.runtime.sweep(), { ok: true, enqueued: 0, failures: [] });
	assert.equal((await p.store.read(p.requestId)).request.state, "pending", "asked with no deadline, so no sweep ends it");
	const { repo, target, trigger } = p.run();
	const again = { ...changed, id: "gh-again", repo, target, trigger };
	assert.deepEqual(await p.runtime.before(again), { refused: "approval-pending" }, "the run that would do the work again");
	const ended = await p.end();
	assert.equal(ended.ok, true, JSON.stringify(ended));
	assert.equal(ended.request.state, "finished");
	assert.equal(ended.request.decision.decision, "declined", "nothing is approved");
	assert.equal(ended.request.jobId, `${APPROVAL_END_PREFIX}${PERSON}`, "who, as a digest");
	assert.equal((await p.runtime.before(again)).ok, true, "the item is free");
	assert.deepEqual(p.enqueued, [], "and nothing was started");
});

test("a request that still follows its trigger, one a job carries out and one nobody can judge are never ended by a person", { skip: live }, async (t) => {
	const p = await parkedRequest(t);
	const pending = async () => assert.equal((await p.store.read(p.requestId)).request.state, "pending");
	assert.deepEqual(await p.end(), { refused: "approval-policy-current" });
	await pending();
	p.trigger({ ...asking, model: "anthropic/claude-x", flow: "other" });
	assert.deepEqual(await p.end(), { refused: "approval-policy-current" }, "what else a trigger says is no part of the policy");
	// Judged where it is ended: a trigger put back since the preview leaves the request to be decided.
	p.trigger(changes["its raise changed"]);
	assert.deepEqual(await judgeApprovalEnd((await p.store.read(p.requestId)).request, { policy: async () => ({ refused: "approval-policy-changed" }) }), { ok: true });
	// A request names its trigger by its place, so one added above moves it; put back, it is decided again.
	p.trigger(asking, [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "chat" } }]);
	const moved = { policy: approvalPolicyOf(makeCheckApprovalPolicy({ triggersPath: "/t.json", parseTriggers, fs: { readFileSync: () => p.file() } })) };
	assert.deepEqual(await judgeApprovalEnd((await p.store.read(p.requestId)).request, moved), { ok: true }, "moved, and not a word of it changed");
	p.trigger(asking);
	assert.deepEqual(await judgeApprovalEnd((await p.store.read(p.requestId)).request, moved), { refused: "approval-policy-current" });
	assert.deepEqual(await p.end(), { refused: "approval-policy-current" });
	assert.deepEqual(await p.end(PERSON, { policy: async () => ({ newer: true }) }), { newer: true });
	assert.deepEqual(await p.end(PERSON, { policy: async () => ({ refused: "approval-policy-unavailable" }) }), { refused: "approval-policy-unavailable" });
	assert.deepEqual(await p.end("not a digest"), { refused: "approval-author-missing" });
	await pending();
	const free = await p.job("gh-reply");
	const claimed = await p.runtime.before(p.reply("gh-reply", "/approve"));
	assert.equal(claimed.ok, true, JSON.stringify(claimed));
	p.trigger(changes["its raise changed"]);
	assert.deepEqual(await p.end(), { refused: "approval-state-conflict" }, "its job runs");
	await free();
	assert.deepEqual(await judgeApprovalEnd((await p.store.read(p.requestId)).request, { policy: async () => ({ refused: "approval-policy-changed" }) }), { refused: "approval-state-conflict" }, "so it is not offered either");
});

test("an end races a reply on the forge, the sweep and another person: one of them ends it, nothing starts, and the same person's second press is the first one's answer", { skip: live }, async (t) => {
	const changed = changes["its raise changed"];
	for (const order of ["end first", "reply first", "together"]) {
		const p = await parkedRequest(t);
		p.trigger(changed);
		const reply = () => p.runtime.before(p.reply("gh-reply", "/approve"));
		let ended, replied;
		if (order === "end first") { ended = await p.end(); replied = await reply(); }
		else if (order === "reply first") { replied = await reply(); ended = await p.end(); }
		else [ended, replied] = await Promise.all([p.end(), reply()]);
		assert.ok(replied.refused, `${order}: the reply starts nothing: ${JSON.stringify(replied)}`);
		assert.ok(ended.ok === true || ended.refused === "approval-already-ended", `${order}: ${JSON.stringify(ended)}`);
		if (order !== "together") assert.equal(ended.ok === true, order === "end first", order);
		const now = (await p.store.read(p.requestId)).request;
		assert.equal(now.state, "finished", order);
		assert.equal(now.decision.decision, "declined", `${order}: never approved`);
		assert.equal(await p.redis.exists(approvalTargetKey(now)), 0, `${order}: the item is free`);
	}
	const swept = await parkedRequest(t, { gateTimeout: 1 });
	swept.trigger(changed);
	swept.later(2 * 86400_000);
	const [first] = await Promise.all([swept.end(), swept.runtime.sweep()]);
	assert.ok(first.ok === true || first.refused === "approval-already-ended", JSON.stringify(first));
	assert.equal((await swept.store.read(swept.requestId)).request.state, "finished");
	assert.deepEqual(await swept.runtime.sweep(), { ok: true, enqueued: 0, failures: [] }, "no sweep meets it again");
	assert.deepEqual(swept.enqueued, []);

	const twice = await parkedRequest(t);
	twice.trigger(changed);
	const [one, two] = await Promise.all([twice.end(), twice.end()]);
	assert.deepEqual([one.ok, two.ok], [true, true], "pressed twice");
	assert.deepEqual(one.request, two.request);
	assert.deepEqual((await twice.end()).request, one.request, "and once more, later");
	assert.deepEqual(await twice.end(OTHER), { refused: "approval-already-ended" }, "another person is told it has ended");
	assert.equal((await twice.store.read(twice.requestId)).request.jobId, `${APPROVAL_END_PREFIX}${PERSON}`, "and the first one is who ended it");
});

test("a person ends a request whose decision's job is gone, and never one whose job still exists, on either queue its host drains, judged in the step that ends it", { skip: live }, async (t) => {
	const { Queue } = await import("bullmq");
	const { parseConnection } = await import("../src/connection.mjs");
	const names = new Queue("pi-jobs", { connection: parseConnection(url), skipMetasUpdate: true });
	t.after(() => names.close());
	for (const decided of [false, true]) for (const shared of [true, false]) {
		const what = `${decided ? "decided" : "claimed"}, on ${shared ? "pi-jobs" : "its host's own queue"}`;
		const p = await parkedRequest(t);
		const queue = shared ? "pi-jobs" : `pi-jobs@${p.host}`;
		const gone = await p.job("gh-taker", queue);
		if (queue === "pi-jobs") assert.equal(await p.redis.exists(names.toKey("gh-taker")), 1, "the key BullMQ keeps a job at");
		if (decided) assert.equal((await p.store.decide({ requestId: p.requestId, decisionId: "gh-taker", decision: "approved", actor: { kind: "operator", id: "x" } })).ok, true);
		else assert.equal((await p.runtime.before(p.reply("gh-taker", "/approve"))).ok, true);
		const taken = (await p.store.read(p.requestId)).request;
		assert.equal(taken.state, decided ? "decided" : "claimed", what);
		assert.deepEqual(await p.store.taken(taken), { ok: true, taker: "gh-taker", gone: false }, what);
		assert.deepEqual(await p.end(), { refused: decided ? "approval-policy-current" : "approval-state-conflict" }, `${what}: its job exists`);
		// Judged gone a moment before, and there again: the step that ends it looks for itself.
		const stale = { ...p.store, taken: async () => ({ ok: true, taker: "gh-taker", gone: true }) };
		assert.deepEqual(await endChangedApproval({ requestId: p.requestId, person: PERSON }, { store: stale, policy: async () => ({ ok: true }) }), { refused: "approval-state-conflict" }, what);
		assert.deepEqual((await p.store.read(p.requestId)).request, taken, `${what}: nothing of it changed`);
		await gone();
		const { repo, target, trigger } = p.run();
		const again = { ...asking, id: "gh-again", repo, target, trigger };
		assert.deepEqual(await p.runtime.before(again), { refused: "approval-pending" }, `${what}: until it ends the task takes no run`);
		// Another job took it since it was judged: not this person's to release.
		assert.deepEqual(await p.store.release({ requestId: p.requestId, taker: "gh-other", jobId: "x" }), { refused: "not-claimed" }, what);
		p.later(60_000);
		const ended = await p.end();
		assert.deepEqual([ended.ok, ended.request.state, ended.request.decision.decision, ended.request.jobId], [true, "finished", "approved", `${APPROVAL_END_PREFIX}${PERSON}`], what);
		assert.ok(ended.request.endedAt > ended.request.decision.at, "when it ended, beside when it was decided");
		assert.deepEqual((await p.end()).request, ended.request, "pressed twice");
		assert.deepEqual(await p.end(OTHER), { refused: "approval-already-ended" });
		assert.equal((await p.runtime.before(again)).ok, true, `${what}: the task can run again`);
	}
	// A request nobody took, and one its deadline declined, whose job the sweep queues again, are no such request.
	const waiting = await parkedRequest(t, { gateTimeout: 1 });
	assert.deepEqual(await waiting.store.taken((await waiting.store.read(waiting.requestId)).request), { ok: true, taker: null, gone: false });
	waiting.later(2 * 86400_000);
	assert.equal((await waiting.store.expire(waiting.requestId)).request.state, "decided");
	assert.deepEqual(await waiting.store.taken((await waiting.store.read(waiting.requestId)).request), { ok: true, taker: null, gone: false });
	assert.deepEqual(await waiting.end(), { refused: "approval-policy-current" });
	// One a council decided (issue #1241) names the council and no job that carries it out, so it is not called lost before one takes it. But no
	// person chose that answer, so a person may end it at any time until its run has it. Once a job did, that job is the taker, whoever decided.
	const council = { state: "decided", decision: { decisionId: "council-1", decision: "approved", actor: { kind: "council", id: "c".repeat(64) }, text: "", at: AT } };
	const votedRequest = async () => {
		const p = await parkedRequest(t);
		const at = `run:approval:request:${p.requestId}`;
		await p.redis.set(at, JSON.stringify({ ...JSON.parse(await p.redis.get(at)), ...council }));
		return p;
	};
	const early = await votedRequest();
	const ended = await early.end();
	assert.deepEqual([ended.ok, ended.request.state, ended.request.decision.actor], [true, "finished", council.decision.actor]);
	const voted = await votedRequest();
	assert.deepEqual(await voted.store.taken((await voted.store.read(voted.requestId)).request), { ok: true, taker: null, gone: false });
	assert.deepEqual(await voted.store.release({ requestId: voted.requestId, taker: "council-1", jobId: "x" }), { refused: "not-claimed" }, "nor by the step itself");
	const gone = await voted.job("gh-council-run");
	assert.equal((await voted.store.claim({ requestId: voted.requestId, jobId: "gh-council-run" })).ok, true);
	assert.deepEqual(await voted.end(), { refused: "approval-state-conflict" }, "its job exists");
	await gone();
	const over = await voted.end();
	assert.deepEqual([over.ok, over.request.state, over.request.decision.actor], [true, "finished", council.decision.actor], JSON.stringify(over));
	// A read that gave no answer judges nothing.
	assert.deepEqual(await waiting.end(PERSON, { store: { ...waiting.store, taken: async () => ({ error: "ETIMEDOUT" }) } }), { error: "ETIMEDOUT" });
});

test("an end records that the wait ended, once, and one that could not be recorded stands and says so", { skip: live }, async (t) => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url);
	const prefix = `end-touch-${randomBytes(6).toString("hex")}:`;
	t.after(async () => { const keys = await redis.keys(`${prefix}*`); if (keys.length) await redis.del(...keys); await redis.quit(); });
	const touchStore = makeTouchStore({ redis, now: clock, prefix });
	await touchStore.initialize();
	const p = await parkedRequest(t);
	assert.deepEqual(await p.end(PERSON, { touchStore }), { refused: "approval-policy-current" });
	assert.equal((await touchStore.read()).events.length, 0, "a refused end ends no wait");
	p.trigger(changes["its raise changed"]);
	assert.equal((await p.end(PERSON, { touchStore })).touchWarning, undefined);
	await p.end(PERSON, { touchStore });
	const { events, coverage } = await touchStore.read();
	assert.deepEqual(events.map((e) => [e.type, e.reason, e.runId]), [["wait-end", "approval-policy-changed", p.runId]]);
	assert.equal(coverage.partial, false);
	const q = await parkedRequest(t);
	q.trigger(changes["its raise changed"]);
	const order = [];
	const cancel = async (args) => { order.push("cancel"); return q.store.cancel(args); };
	const failed = await q.end(PERSON, { store: { ...q.store, cancel }, touchStore: { begin: async () => { order.push("begin"); return { ok: true }; }, write: async () => { order.push("write"); return { error: "x" }; }, abort: async () => { order.push("abort"); return {}; } } });
	assert.deepEqual([failed.ok, failed.touchWarning], [true, "touch-tracking-incomplete"]);
	assert.deepEqual(order, ["begin", "cancel", "write"], "the intent is kept before the end, so what could not be recorded shows as unresolved");
});

test("random approval continuation context binds the originating run and preserves newer-state holds", async () => {
	const { runtime } = setup();
	assert.deepEqual(await runtime.modelSelectionContext(job()), { sessionKey: "session-1", sourceRunId: "parked-1", required: true });
	assert.equal(await runtime.modelSelectionContext(job({ approvalRequestId: undefined })), null);
	for (const options of [{ pending: null }, { pending: request({ host: "other" }) }, { pending: request({ requestId: "other" }) }]) {
		assert.deepEqual(await setup(options).runtime.modelSelectionContext(job()), { refused: "model-selection-continuation-unavailable" });
	}
	assert.deepEqual(await setup({ methods: { find: async () => ({ newer: true }) } }).runtime.modelSelectionContext(job()), { newer: true });
});
