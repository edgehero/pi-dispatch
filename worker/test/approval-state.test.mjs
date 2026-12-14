import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { APPROVAL_OPEN_KEY, APPROVAL_OPEN_SINCE, APPROVAL_FINISHED_TTL_MS, approvalDueKey, approvalTargetKey, makeApprovalStore } from "../src/approval-state.mjs";
import { compareRelease } from "../src/host-upgrade.mjs";

const AT = Date.parse("2026-10-28T12:00:00Z");
const clock = () => AT;
const request = (id = "request-1") => ({ requestId: id, runId: "run-1", kind: "github", repo: "org/repo", target: { type: "issue", number: 649 }, action: "budget-raise", toolCallId: "call-1", configDigest: "abc", sessionKey: "session-1", host: "host-1", createdAt: AT, expiresAt: AT + 1000 });
const decision = (requestId, decisionId = "reply-1", value = "approved") => ({ requestId, decisionId, decision: value, actor: { kind: "forge", id: "123" }, text: "Proceed" });

test("target lookup hashes the entire forge/repository/type/number tuple", () => {
	const a = request();
	const first = approvalTargetKey(a);
	assert.match(first, /^run:approval:target:[a-f0-9]{64}$/);
	for (const changed of [{ kind: "gitlab" }, { repo: "org/other" }, { target: { type: "pull_request", number: 649 } }, { target: { type: "issue", number: 650 } }]) assert.notEqual(approvalTargetKey({ ...a, ...changed }), first);
	assert.equal(approvalTargetKey({ ...a, target: { type: "issue", number: 0 } }), null);
});

test("invalid input refuses before touching the store", async () => {
	const store = makeApprovalStore({ redis: { eval() { throw new Error("must not touch"); } }, now: clock });
	assert.deepEqual(await store.publish({ ...request(), expiresAt: AT }), { refused: "request-invalid" });
	assert.deepEqual(await store.publish({ ...request(), resumeJob: "bad" }), { refused: "request-invalid" });
	assert.deepEqual(await store.publish({ ...request(), sessionDigest: "not-a-digest" }), { refused: "request-invalid" });
	for (const hostQueue of ["pi-jobs@other", "pi-jobs", "pi-jobs@host-1:bad", 7]) assert.deepEqual(await store.publish({ ...request(), hostQueue }), { refused: "request-invalid" });
	assert.deepEqual(await store.read("bad/id"), { refused: "request-invalid" });
	assert.deepEqual(await store.decide({ ...decision("a"), actor: { kind: "system", id: "expiry" } }), { refused: "decision-invalid" });
	assert.deepEqual(await store.decide({ ...decision("a"), text: "x".repeat(8193) }), { refused: "decision-invalid" });
	assert.deepEqual(await store.claim({ requestId: "a", jobId: "bad/id" }), { refused: "job-invalid" });
	assert.deepEqual(await store.due(1001), { refused: "limit-invalid" });
});

test("infrastructure faults return only a code and never leak private values", async () => {
	const fail = () => { throw Object.assign(new Error("private text"), { code: "ECONNREFUSED" }); };
	const store = makeApprovalStore({ redis: { eval: fail, get: fail, zrangebyscore: fail }, now: clock });
	for (const operation of [() => store.publish(request()), () => store.read("a"), () => store.find(request()), () => store.decide(decision("a")), () => store.claim({ requestId: "a", jobId: "job" }), () => store.finish({ requestId: "a", jobId: "job" }), () => store.expire("a"), () => store.due()]) assert.deepEqual(await operation(), { error: "ECONNREFUSED" });
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("approval-state tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; atomic transitions need real Valkey";
let redis;
const ids = [];
async function setup({ now = clock } = {}) {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		// Database 0 is the suite's shared never-flushed database. Every request and target is unique; cleanup
		// removes only this file's records and due-index members, so parallel queue tests keep their own keys.
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	const id = `approval-test-${randomBytes(12).toString("hex")}`;
	const r = { ...request(id), repo: `org/${id}` };
	ids.push(r);
	return { store: makeApprovalStore({ redis, now }), r };
}
test.after(async () => {
	if (!redis) return;
	for (const r of ids) {
		await redis.del(`run:approval:request:${r.requestId}`, approvalTargetKey(r));
		await redis.zrem("run:approval:due", r.requestId);
		await redis.zrem(approvalDueKey(r.host), r.requestId);
		await redis.zrem(APPROVAL_OPEN_KEY, r.requestId);
	}
	await redis.quit();
});

test("publish survives reconnection, is idempotent and protects an active target", { skip }, async () => {
	const { store, r } = await setup();
	assert.equal((await store.publish(r)).request.state, "pending");
	assert.deepEqual(await store.publish(r), await store.read(r.requestId));
	assert.deepEqual(await store.publish({ ...r, action: "deploy:staging" }), { refused: "request-conflict" });
	assert.deepEqual(await store.publish({ ...r, requestId: `${r.requestId}-other` }), { refused: "target-pending" });
	const reopened = makeApprovalStore({ redis, now: clock });
	assert.equal((await reopened.find(r)).request.requestId, r.requestId);
	assert.equal(await redis.pttl(`run:approval:request:${r.requestId}`), -1, "a deadline must not delete undecided evidence");
	assert.equal((await reopened.read("absent")).request, null);
});

test("racing decisions pick one immutable winner; duplicate delivery returns canonical text", { skip }, async () => {
	const { store, r } = await setup();
	await store.publish(r);
	const results = await Promise.all([store.decide(decision(r.requestId, "yes")), store.decide(decision(r.requestId, "no", "declined"))]);
	assert.equal(results.filter((x) => x.ok).length, 1);
	assert.equal(results.filter((x) => x.refused === "already-decided").length, 1);
	const canonical = results.find((x) => x.ok);
	const retried = await store.decide({ ...decision(r.requestId, canonical.request.decision.decisionId, "question"), text: "changed reply" });
	assert.deepEqual(retried, canonical);
});

test("claim retries remain the same job and finished requests cannot authorize later jobs", { skip }, async () => {
	const { store, r } = await setup();
	await store.publish(r);
	assert.deepEqual(await store.claim({ requestId: r.requestId, jobId: "resume-1" }), { refused: "not-decided" });
	await store.decide(decision(r.requestId));
	const claim = await store.claim({ requestId: r.requestId, jobId: "resume-1" });
	assert.equal(await redis.pttl(`run:approval:request:${r.requestId}`), -1, "claimed authority must survive until a terminal outcome");
	assert.deepEqual(await store.claim({ requestId: r.requestId, jobId: "resume-1" }), claim);
	assert.deepEqual(await store.claim({ requestId: r.requestId, jobId: "resume-2" }), { refused: "not-decided" });
	assert.deepEqual(await store.finish({ requestId: r.requestId, jobId: "resume-2" }), { refused: "not-claimed" });
	const finished = await store.finish({ requestId: r.requestId, jobId: "resume-1" });
	assert.equal(finished.request.state, "finished");
	const ttl = await redis.pttl(`run:approval:request:${r.requestId}`);
	assert.ok(ttl > 0 && ttl <= APPROVAL_FINISHED_TTL_MS, "finished evidence outlives queue retention, then expires");
	assert.equal(APPROVAL_FINISHED_TTL_MS, 32 * 86400_000);
	assert.deepEqual(await store.finish({ requestId: r.requestId, jobId: "resume-1" }), finished);
	assert.equal((await store.find(r)).request, null);
	assert.deepEqual(await store.claim({ requestId: r.requestId, jobId: "resume-2" }), { refused: "request-stale" });
});

test("expiry is a durable decline at the boundary, and races cannot approve expired requests", { skip }, async () => {
	let at = AT;
	const { store, r } = await setup({ now: () => at });
	await store.publish(r);
	assert.deepEqual(await store.expire(r.requestId), { refused: "not-expired" });
	assert.equal((await store.due()).requestIds.includes(r.requestId), false);
	at = r.expiresAt;
	assert.equal((await store.due()).requestIds.includes(r.requestId), true);
	await Promise.all([store.decide(decision(r.requestId)), store.expire(r.requestId)]);
	const state = (await store.read(r.requestId)).request;
	assert.equal(state.decision.decision, "declined");
	assert.deepEqual(state.decision.actor, { kind: "system", id: "expiry" });
	assert.equal((await store.due()).requestIds.includes(r.requestId), true, "a durable expiry remains discoverable until its resume job claims it");
	assert.deepEqual((await store.expire(r.requestId)).request, state);
	await store.claim({ requestId: r.requestId, jobId: "expiry-resume" });
	assert.equal((await store.due()).requestIds.includes(r.requestId), false);
});

test("a decision before the deadline wins over the expiry sweep; questions grant no approval", { skip }, async () => {
	let at = AT;
	const { store, r } = await setup({ now: () => at });
	await store.publish(r);
	const accepted = await store.decide(decision(r.requestId, "question", "question"));
	at = r.expiresAt + 1;
	assert.deepEqual(await store.expire(r.requestId), { refused: "already-decided" });
	assert.deepEqual(await store.read(r.requestId), accepted);
	assert.equal(accepted.request.decision.decision, "question");
});


test("the durable request retains only its matching session owner's host queue", { skip }, async () => {
	const { store, r } = await setup();
	const out = await store.publish({ ...r, hostQueue: "pi-jobs@host-1", sessionDigest: "a".repeat(64) });
	assert.equal(out.ok, true);
	assert.equal(out.request.hostQueue, "pi-jobs@host-1");
	assert.equal((await store.find(r)).request.hostQueue, "pi-jobs@host-1");
	assert.equal((await store.read(r.requestId)).request.sessionDigest, "a".repeat(64));
});

test("per-host deadlines include future work and cannot be starved by another host's older requests", { skip }, async () => {
	let at = AT;
	const own = await setup({ now: () => at });
	const foreign = await setup({ now: () => at });
	own.r.host = `${own.r.requestId}-host`;
	foreign.r.host = `${foreign.r.requestId}-host`;
	foreign.r.expiresAt = AT + 500;
	await own.store.publish(own.r);
	await foreign.store.publish(foreign.r);
	assert.deepEqual(await own.store.hasPending(own.r.host), { ok: true, pending: true });
	assert.deepEqual(await own.store.due(1, own.r.host), { ok: true, requestIds: [] });
	at = AT + 1000;
	assert.deepEqual(await own.store.due(1, own.r.host), { ok: true, requestIds: [own.r.requestId] });
	await own.store.decide(decision(own.r.requestId));
	await own.store.claim({ requestId: own.r.requestId, jobId: "expiry-job" });
	assert.deepEqual(await own.store.hasPending(own.r.host), { ok: true, pending: false });
	assert.deepEqual(await foreign.store.hasPending(foreign.r.host), { ok: true, pending: true });
});

test("host withdrawal closes pending and accepted requests, preserving an accepted decision", { skip }, async () => {
	for (const phase of ["pending", "decided", "claimed"]) {
		const { store, r } = await setup();
		await store.publish(r);
		if (phase !== "pending") await store.decide(decision(r.requestId));
		if (phase === "claimed") {
			await store.claim({ requestId: r.requestId, jobId: "owner" });
			assert.deepEqual(await store.cancel({ requestId: r.requestId, jobId: "other" }), { refused: "not-claimed" });
		}
		const closed = await store.cancel({ requestId: r.requestId, jobId: "owner" });
		assert.equal(closed.request.state, "finished");
		assert.equal(closed.request.decision.decision, phase === "pending" ? "declined" : "approved");
		if (phase === "pending") assert.deepEqual(closed.request.decision.actor, { kind: "system", id: "revocation" });
		assert.equal((await store.find(r)).request, null);
		assert.equal((await store.due(100, r.host)).requestIds.includes(r.requestId), false);
		assert.deepEqual(await store.cancel({ requestId: r.requestId, jobId: "owner" }), closed);
		assert.ok(await redis.pttl(`run:approval:request:${r.requestId}`) > 0);
	}
});

test("unknown, absent and corrupt schema versions are determinate refusals and cannot be mutated", { skip }, async () => {
	const { store, r } = await setup();
	const written = await store.publish(r);
	assert.equal(written.request.version, 1);
	assert.deepEqual(await store.publish({ ...r, version: 2 }), { refused: "request-invalid" });
	for (const raw of [JSON.stringify({ ...written.request, version: undefined }), JSON.stringify({ ...written.request, version: 2 }), "not json"]) {
		await redis.set(`run:approval:request:${r.requestId}`, raw);
		assert.deepEqual(await store.read(r.requestId), { refused: "state-invalid" });
		assert.deepEqual(await store.decide(decision(r.requestId)), { refused: "state-invalid" });
		assert.deepEqual(await store.publish(r), { refused: "state-invalid" }, "Lua must protect publish's idempotent read too");
		assert.equal(await redis.get(`run:approval:request:${r.requestId}`), raw);
	}
	await redis.set(`run:approval:request:${r.requestId}`, JSON.stringify(written.request));
	const future = JSON.stringify({ ...written.request, version: 2 });
	const raced = makeApprovalStore({ now: clock, redis: {
		get: (...args) => redis.get(...args),
		async eval(...args) {
			await redis.set(`run:approval:request:${r.requestId}`, future);
			return redis.eval(...args);
		},
	} });
	assert.deepEqual(await raced.decide(decision(r.requestId)), { refused: "state-invalid" }, "the Lua guard catches a future version substituted after the JavaScript read");
	assert.equal(await redis.get(`run:approval:request:${r.requestId}`), future);
});

// Issue #1309: the list of open requests, which the console reads. An entry is a hint, the record the truth.
const listed = async (r) => (await redis.zscore(APPROVAL_OPEN_KEY, r.requestId)) !== null;

test("a request is listed from when it is asked until somebody ends it, a deadline or none, and each of the three ends takes it out", { skip }, async () => {
	const ends = {
		finish: async (store, id) => { await store.decide(decision(id)); await store.claim({ requestId: id, jobId: "resume-1" }); return store.finish({ requestId: id, jobId: "resume-1" }); },
		cancel: (store, id) => store.cancel({ requestId: id, jobId: "owner" }),
		release: async (store, id) => { await store.decide(decision(id)); await store.claim({ requestId: id, jobId: "gone-1" }); return store.release({ requestId: id, taker: "gone-1", jobId: "owner" }); },
	};
	for (const [name, end] of Object.entries(ends)) for (const timed of [true, false]) {
		const { store, r: full } = await setup();
		const { expiresAt, ...bare } = full;
		const r = timed ? full : bare;
		assert.equal(await listed(r), false);
		await store.publish(r);
		assert.equal(await redis.zscore(APPROVAL_OPEN_KEY, r.requestId), String(r.createdAt), `${name}: by when it was asked`);
		const open = await store.open(1000);
		assert.ok(open.requestIds.includes(r.requestId) && Number.isSafeInteger(open.more));
		await store.publish(r);
		assert.equal(await listed(r), true);
		assert.equal((await end(store, r.requestId)).request?.state, "finished", name);
		assert.equal(await listed(r), false, `${name}, ${timed ? "with" : "without"} a deadline`);
	}
});

test("a request a decision waits on stays listed while its job takes it, so one whose job goes lost is still found", { skip }, async () => {
	const { store, r } = await setup();
	await store.publish(r);
	await store.decide(decision(r.requestId));
	assert.equal(await listed(r), true);
	await store.claim({ requestId: r.requestId, jobId: "resume-1" });
	assert.equal(await listed(r), true);
});

test("a worker's start lists what an earlier release asked, once and never what is over; the sweep takes out what such a worker ended, and nothing that waits", { skip }, async () => {
	const { store, r: waits } = await setup();
	const { r: over } = await setup();
	const { r: gone } = await setup();
	const { r: newer } = await setup();
	for (const r of [waits, over, gone, newer]) await store.publish(r);
	await store.cancel({ requestId: over.requestId, jobId: "owner" });
	// As an earlier release leaves them: its requests not listed, one it ended still listed, one whose record is gone, and a record this
	// build cannot read, which is nobody's to drop.
	await redis.zrem(APPROVAL_OPEN_KEY, waits.requestId);
	await redis.zadd(APPROVAL_OPEN_KEY, over.createdAt, over.requestId);
	await redis.del(`run:approval:request:${gone.requestId}`);
	await redis.set(`run:approval:request:${newer.requestId}`, JSON.stringify({ version: 2, requestId: newer.requestId, state: "pending" }));
	const filled = await store.fillOpen({ count: 50 });
	assert.deepEqual([filled.ok, filled.whole, filled.listed >= 1], [true, true, true], JSON.stringify(filled));
	assert.equal(await redis.zscore(APPROVAL_OPEN_KEY, waits.requestId), String(waits.createdAt));
	await store.tidyOpen(1000);
	assert.deepEqual([await listed(waits), await listed(over), await listed(gone), await listed(newer)], [true, false, false, true]);
	assert.equal((await store.fillOpen()).listed, 0, "a second start finds them listed, and the one that is over is not asked again");
	assert.equal(await listed(over), false);
});

test("ended entries never take the place of one that waits: a read goes past them, and says how many it did not look at; the sweep takes them all out", async () => {
	// 1,000 newer entries an earlier release's worker ended and left, over three that wait.
	const id = (n) => n.toString(16).padStart(64, "0");
	const waiting = [id(1), id(2), id(3)];
	const list = [...Array.from({ length: 1000 }, (_, i) => id(i + 10)).reverse(), ...[...waiting].reverse()];
	const records = new Map([...list.map((one, i) => [`run:approval:request:${one}`, i % 2 === 0 ? null : JSON.stringify({ state: "finished" })]), ...waiting.map((one) => [`run:approval:request:${one}`, JSON.stringify({ state: "pending" })])]);
	const redis = {
		zrevrange: async (_key, from, to) => list.slice(from, to + 1),
		zrange: async (_key, from, to) => [...list].reverse().slice(from, to + 1),
		zcard: async () => list.length,
		mget: async (...keys) => keys.map((key) => records.get(key) ?? null),
		async eval(_script, n, ...args) { const ids = args.slice(n); const over = ids.filter((one) => !String(records.get(`run:approval:request:${one}`)).includes("pending")); for (const one of over) list.splice(list.indexOf(one), 1); return over.length; },
	};
	const store = makeApprovalStore({ redis });
	assert.deepEqual(await store.open(), { ok: true, requestIds: [...waiting].reverse(), more: 0 });
	assert.deepEqual(await store.open(2), { ok: true, requestIds: [id(3), id(2)], more: 1 }, "the bound is of the ones that wait");
	assert.equal(list.length, 1003, "a read writes nothing");
	assert.deepEqual(await store.tidyOpen(), { ok: true, removed: 1000 });
	assert.deepEqual(list, [...waiting].reverse());
	// A list past what one read looks through: that is said, never an empty answer.
	const endless = { eval: async () => 0, zcard: async () => 9_000, mget: async (...keys) => keys.map(() => null), zrevrange: async (_key, from, to) => Array.from({ length: to - from + 1 }, (_, i) => id(from + i + 1)) };
	assert.deepEqual(await makeApprovalStore({ redis: endless }).open(), { ok: true, requestIds: [], more: 4_000 });
	// One this build cannot read may wait: it is listed, and its record says the rest.
	assert.deepEqual((await makeApprovalStore({ redis: { eval: async () => 0, zrevrange: async () => [id(7)], mget: async () => ["not json"] } }).open()).requestIds, [id(7)]);
});

test("the list's first release is never past the one that comes out, so that no fleet is called older for ever", () => {
	const released = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
	// 5.6.3 is the last release without the list. One that comes out under another number than the constant says sets the constant to it.
	if (released !== "5.6.3") assert.ok(compareRelease(APPROVAL_OPEN_SINCE, released) <= 0, `APPROVAL_OPEN_SINCE is ${APPROVAL_OPEN_SINCE}, and this is ${released}`);
});

test("filling goes through the keys in steps and stops at its bound, which it says; an unreachable store is an error, never an empty list", async () => {
	const asked = [];
	const endless = { async eval() { return 1; }, async scan(cursor, ...rest) { asked.push([cursor, ...rest]); return ["7", ["run:approval:request:a", "run:approval:request:not an id"]]; } };
	assert.deepEqual(await makeApprovalStore({ redis: endless }).fillOpen({ steps: 3, count: 10 }), { ok: true, listed: 3, whole: false });
	assert.deepEqual(asked, [["0", "MATCH", "run:approval:request:*", "COUNT", 10], ["7", "MATCH", "run:approval:request:*", "COUNT", 10], ["7", "MATCH", "run:approval:request:*", "COUNT", 10]]);
	const down = async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); };
	const store = makeApprovalStore({ redis: { eval: down, scan: down, zrange: down, zrevrange: down, zcard: down } });
	for (const read of [store.open(), store.tidyOpen(), store.fillOpen()]) assert.deepEqual(await read, { error: "ECONNREFUSED" });
	for (const bad of [0, 1001, 1.5]) assert.deepEqual([await store.open(bad), await store.tidyOpen(bad)], [{ refused: "limit-invalid" }, { refused: "limit-invalid" }]);
});
