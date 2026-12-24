import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { makeSubscriptionQuotaStore, normalizeClaudeQuota, normalizeSubscriptionQuotaError, subscriptionQuotaKey } from "../src/subscription-quota.mjs";
import { makeSubscriptionRuntime, subscriptionIdentity } from "../src/subscription-runtime.mjs";

const NOW = 1_800_000_000_000;
const WEEK = 7 * 86_400_000;
const connection = {
	id: "claude", connectionId: "claude", provider: "anthropic", active: true, ownerHost: "worker-one",
	adapter: "pi-anthropic-oauth@0.3.6", accountGroup: "12345678-1234-1234-1234-123456789abc", generation: 2,
};
const job = { provider: "anthropic", model: "sonnet", models: ["anthropic/sonnet"], maxCostMicros: 500_000 };
const available = () => ({ five_hour: { utilization: 20 }, seven_day: { utilization: 30 }, extra_usage: { is_enabled: false } });
const throttled = { code: 1, exitLineCode: 1, exitAuth: "verified", providerFailure: { kind: "rate-limited", subscriptionProvider: "anthropic" } };

// `redis` a live client (the real Lua compare-and-set) or none for the in-memory one; `row` the connection.
function fixture({ redis: live = null, row = connection } = {}) {
	const records = new Map();
	let writes = 0;
	const redis = live ?? {
		async get(key) { return records.get(key) ?? null; },
		async eval(_script, count, key, before, after) {
			assert.equal(count, 1);
			if ((records.get(key) ?? "") !== before) return 0;
			records.set(key, after);
			writes++;
			return 1;
		},
	};
	const quota = makeSubscriptionQuotaStore({ redis, now: () => NOW });
	const identity = subscriptionIdentity(row);
	const calls = [];
	let current = { ...row };
	let fetchUsage = async () => available();
	let usageAt = NOW;
	const auth = {
		check: async provider => provider === current.provider ? { ok: true, managed: true, ...current } : { ok: true, managed: false },
		status: async () => [current],
		async usage() {
			calls.push("usage");
			// Stamped before the fetch, as auth-connections.mjs `usage` stamps a reading.
			const bound = { ...current }, observedAt = usageAt;
			const payload = await fetchUsage();
			return payload?.kind === "unavailable" ? payload : { kind: "observation", observedAt, ...bound, payload };
		},
		async prepareSnapshot() { calls.push("snapshot"); return { ok: true, snapshot: { ...current } }; },
	};
	const runtime = makeSubscriptionRuntime({
		auth, quota, now: () => NOW,
		lookup: provider => ({ api: provider === "anthropic" ? "anthropic-messages" : "openai-responses", baseUrl: provider === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com/v1" }),
		packageRootFor: () => ({ root: "/opt/pi-global/packages/claude", digest: "a".repeat(64) }),
	});
	return {
		auth, quota, runtime, identity, calls,
		get writes() { return writes; },
		setUsage(fn) { fetchUsage = fn; },
		setUsageAt(at) { usageAt = at; },
		changeBinding(patch) { current = { ...current, ...patch }; },
		seed: raw => quota.record(identity, normalizeClaudeQuota(raw ?? available(), { observedAt: NOW })),
	};
}

test("a measured Claude throttle invalidates fresh availability before usage, then a versioned same-clock response restores it", async () => {
	const f = fixture();
	await f.seed();
	f.setUsage(async () => {
		const status = await f.quota.read(f.identity);
		assert.equal(status.version, 2);
		assert.equal(status.probeRequired, true);
		assert.equal(status.state, "unknown");
		assert.equal(status.extraUsage.enabled, null);
		const blocked = await f.quota.admit(f.identity, { attemptId: "another-model" });
		assert.equal(blocked.reason, "subscription-observation-required");
		assert.equal(blocked.ok, false, "the previous fresh observation cannot authorize another physical model");
		return available();
	});
	assert.equal(await f.runtime.observe(job, throttled, [connection]), undefined, "an available authoritative refresh does not authorize random reselection");
	const status = await f.quota.read(f.identity);
	assert.deepEqual([status.version, status.probeRequired, status.state, status.extraUsage.enabled, f.writes], [3, false, "available", false, 3]);
	assert.equal((await f.quota.admit(f.identity, { attemptId: "ordinary-next", requireExtraUsageKnownDisabled: true })).ok, true);
	assert.deepEqual(f.calls, ["usage"]);
});

test("failed usage after a Claude throttle persists the shared probe and selected preparation fetches before credentials", async () => {
	const f = fixture();
	await f.seed();
	f.setUsage(async () => ({ kind: "unavailable", reason: "auth-usage-unavailable" }));
	await assert.rejects(f.runtime.observe(job, throttled, [connection]), /subscription usage unavailable after throttling/);
	assert.equal((await f.quota.read(f.identity)).probeRequired, true);
	const preview = await f.quota.admit(f.identity, { consumeTrial: false });
	assert.deepEqual([preview.ok, preview.requiresUsage, f.writes], [true, true, 2]);
	assert.equal((await f.quota.admit(f.identity, { attemptId: "different-attempt" })).ok, false);
	const result = await f.runtime.prepare({ ...job, model: "opus", models: ["anthropic/opus"] }, { deadlineAt: NOW + 60_000, attemptId: "different-model" });
	assert.deepEqual([result.ok, result.reason, result.unavailable], [false, "auth-usage-unavailable", true]);
	assert.deepEqual(f.calls, ["usage", "usage"], "no access snapshot is prepared while required usage is unavailable");
	assert.equal(f.writes, 2);
});

test("a newer same-clock invalidation rejects an in-flight usage response by CAS version", async () => {
	const f = fixture();
	await f.seed();
	f.setUsage(async () => {
		assert.equal((await f.quota.read(f.identity)).version, 2);
		await f.quota.invalidate(f.identity, { observedAt: NOW });
		return available();
	});
	await assert.rejects(f.runtime.observe(job, throttled, [connection]), /subscription usage unavailable after throttling/);
	assert.deepEqual([(await f.quota.read(f.identity)).version, (await f.quota.read(f.identity)).probeRequired, f.writes], [3, true, 3]);
	f.setUsage(async () => available());
	const recovered = await f.runtime.usage(connection.id);
	assert.deepEqual([recovered.kind, recovered.quota.version, recovered.quota.probeRequired, recovered.quota.state], ["observation", 4, false, "available"]);
});

test("usage bound to an old credential generation cannot clear an invalidation", async () => {
	const f = fixture();
	await f.seed();
	await f.quota.invalidate(f.identity, { observedAt: NOW });
	f.setUsage(async () => { f.changeBinding({ generation: 3 }); return available(); });
	const result = await f.runtime.usage(connection.id);
	assert.deepEqual(result, { kind: "unavailable", reason: "auth-binding-changed" });
	assert.deepEqual([(await f.quota.read(f.identity)).probeRequired, f.writes], [true, 2]);
});

test("a partial usage observation cannot erase prior weekly exhaustion during a throttle probe", async () => {
	const f = fixture();
	await f.seed({ five_hour: { utilization: 20 }, seven_day: { utilization: 100, resets_at: new Date(NOW + WEEK).toISOString() }, extra_usage: { is_enabled: false } });
	f.setUsage(async () => ({ five_hour: { utilization: 30 }, extra_usage: { is_enabled: false } }));
	assert.deepEqual(await f.runtime.observe(job, throttled, [connection]), { quotaExhausted: true });
	const status = await f.quota.read(f.identity);
	assert.deepEqual([status.probeRequired, status.state, status.until], [false, "exhausted", NOW + WEEK]);
	assert.equal((await f.quota.admit(f.identity, { attemptId: "still-exhausted" })).reason, "subscription-quota");
});

test("authoritative usage refreshed after a random attempt remains bound to its original account and credential generation", async () => {
	const f = fixture();
	await f.seed();
	f.setUsage(async () => { f.changeBinding({ generation: 3 }); return { ...available(), seven_day: { utilization: 100 } }; });
	await assert.rejects(f.runtime.observe(job, throttled, [connection]), /subscription usage unavailable after throttling/);
	assert.equal((await f.quota.read(f.identity)).probeRequired, true);
});

test("issue #1592: a token renewed while the job ran is the same login, read and recorded as it is now", async () => {
	for (const [weekly, expected, state] of [[30, undefined, "available"], [100, { quotaExhausted: true }, "exhausted"]]) {
		const f = fixture();
		await f.seed();
		f.changeBinding({ generation: 3 });
		f.setUsage(async () => ({ ...available(), seven_day: { utilization: weekly, resets_at: new Date(NOW + WEEK).toISOString() } }));
		assert.deepEqual(await f.runtime.observe(job, throttled, [connection]), expected);
		const status = await f.quota.read({ ...f.identity, generation: 3 });
		assert.deepEqual([f.calls, status.state, status.generation, status.bindingValid, status.probeRequired], [["usage"], state, 3, true, false]);
	}
	// Another job already read the plan under the renewed token: the refusal still takes that reading's word away.
	const f = fixture();
	await f.seed();
	const renewed = { ...f.identity, generation: 3 };
	await f.quota.record(renewed, normalizeClaudeQuota({ ...available(), five_hour: { utilization: 100, resets_at: new Date(NOW + 3_600_000).toISOString() } }, { observedAt: NOW }));
	f.changeBinding({ generation: 3 });
	f.setUsage(async () => { throw new Error("no answer"); });
	await assert.rejects(f.runtime.observe(job, throttled, [connection]));
	assert.equal((await f.quota.read(renewed)).probeRequired, true);
});

test("issue #1592: the reading after a throttle counts for the job's own models, as admission counts it", async () => {
	const FABLE = { limits: [{ kind: "weekly_scoped", group: "weekly", percent: 100, resets_at: new Date(NOW + WEEK).toISOString(), scope: { model: { id: null, display_name: "Fable" }, surface: null } }] };
	const opus = { provider: "anthropic", model: "claude-opus-5-5", models: ["anthropic/claude-opus-5-5"] };
	const fable = { provider: "anthropic", model: "claude-fable-5-2", models: ["anthropic/claude-fable-5-2"] };
	const both = { ...opus, models: [...opus.models, ...fable.models] };
	const spent = { five_hour: { utilization: 100, resets_at: new Date(NOW + 3_600_000).toISOString() } };
	for (const [name, asked, usage, expected] of [
		["only the Fable week is used up: a passing throttle for Opus 5.5", opus, FABLE, undefined],
		["and the limit of a Fable job", fable, FABLE, { quotaExhausted: true }],
		["the window every model shares is Opus 5.5's too", opus, { ...FABLE, ...spent }, { quotaExhausted: true }],
		["a job that may call both: not ruled out, and not the root's own", both, FABLE, { limitStands: true }],
		["the same with Fable as an auxiliary", { ...opus, auxiliaryModels: fable.models, maxCostMicros: 1 }, FABLE, { limitStands: true }],
	]) {
		const f = fixture();
		await f.seed();
		f.setUsage(async () => ({ ...available(), ...usage }));
		assert.deepEqual(await f.runtime.observe(asked, throttled, [connection]), expected, name);
		// Admission says the same of the same reading.
		assert.equal((await f.runtime.check(asked)).ok, expected === undefined, name);
	}
});

test("untrusted, aborted, mismatched and unattributed failures cannot invalidate a subscription", async () => {
	const f = fixture();
	await f.seed();
	for (const patch of [
		{ exitAuth: "unverified" }, { exitLineCode: 2 }, { aborted: true },
		{ providerFailure: { kind: "rate-limited" } },
		{ providerFailure: { kind: "rate-limited", subscriptionProvider: "openai" } },
		{ providerFailure: { kind: "overloaded", subscriptionProvider: "anthropic" } },
	]) await f.runtime.observe(job, { ...throttled, ...patch }, [connection]);
	assert.deepEqual([f.writes, f.calls, (await f.quota.read(f.identity)).state], [1, [], "available"]);
});

test("mixed subscription and API routes refuse before usage or credentials; two explicitly bound subscription providers remain admissible", async () => {
	const f = fixture();
	await f.seed();
	const mixed = { ...job, models: ["anthropic/sonnet", "openai/gpt"] };
	assert.equal((await f.runtime.prepare(mixed, { deadlineAt: NOW + 60_000, attemptId: "mixed" })).reason, "auth-mixed-billing");
	assert.deepEqual([f.calls, f.writes], [[], 1]);
	const apiOnly = await f.runtime.check({ provider: "openai", model: "gpt", models: ["openai/gpt"] });
	assert.deepEqual(apiOnly, { ok: true, managed: [] });
	f.auth.check = async provider => ({ ok: true, managed: true, ...(provider === "anthropic" ? connection : { ...connection, id: "chatgpt", connectionId: "chatgpt", provider: "openai", adapter: "openai-chatgpt" }) });
	const both = await f.runtime.check(mixed);
	assert.deepEqual([both.ok, both.managed.map(row => row.provider)], [true, ["anthropic", "openai"]]);
	assert.equal(f.writes, 1, "candidate inspection is read-only for both connections");
});

// Issue #1172: a fetch held until `open()`, the first call only. `started` settles once that call has read the record's
// version and is fetching, so another write can land between its read and its write.
function held(answer) {
	let open, entered, holding = false;
	const opened = new Promise(resolve => { open = resolve; });
	const started = new Promise(resolve => { entered = resolve; });
	return { started, open, fetch: async () => { if (!holding) { holding = true; entered(); await opened; } return answer(); } };
}

test("a reading older than the stored fresh one answers with the stored reading and writes nothing (issue #1172)", async () => {
	const f = fixture();
	await f.seed();
	f.setUsageAt(NOW - 1_000);
	const answer = await f.runtime.usage(connection.id);
	assert.deepEqual([answer.kind, answer.reason, answer.quota.version, answer.quota.observedAt, answer.quota.fresh, f.writes], ["observation", "subscription-stale-evidence", 1, NOW, true, 1]);
});

test("only a lost race answers from the stored reading: a stale binding stays unavailable, however fresh the record (issue #1172)", async () => {
	const f = fixture();
	// The record is bound to a newer credential generation than this connection's: a fresh reading, but not this binding's.
	await f.quota.record({ ...f.identity, generation: 3 }, normalizeClaudeQuota(available(), { observedAt: NOW }));
	const answer = await f.runtime.usage(connection.id);
	assert.deepEqual([answer.kind, answer.reason, answer.quota.fresh, answer.quota.bindingValid], ["unavailable", "subscription-stale-binding", true, false]);
	assert.deepEqual([f.writes, f.calls], [1, ["usage"]], "nothing written over it, and no second write tried");
});

test("an unavailable usage read names its branch to the processor as a token, never the adapter's text (issue #1172)", async () => {
	for (const [fetch, why] of [
		[async f => { await f.quota.invalidate(f.identity, { observedAt: NOW }); return available(); }, "subscription-stale-state"],
		[async f => { f.changeBinding({ generation: 3 }); return available(); }, "auth-binding-changed"],
		[async () => ({ kind: "unavailable", reason: "auth-usage-unsupported" }), "auth-usage-unsupported"],
		[async () => ({ kind: "unavailable", reason: "Usage endpoint answered 500 for /api/oauth/usage" }), "unavailable"],
	]) {
		const f = fixture();
		await f.seed();
		await f.quota.invalidate(f.identity, { observedAt: NOW });
		f.setUsage(() => fetch(f));
		const result = await f.runtime.prepare(job, { deadlineAt: NOW + 60_000, attemptId: "names-its-branch" });
		assert.deepEqual(result, { ok: false, managed: true, reason: "auth-usage-unavailable", unavailable: true, connection: "claude", why });
		assert.deepEqual(f.calls, ["usage"], "no access snapshot is prepared");
	}
});

// Issue #1172, through the real Lua compare-and-set: two admissions on one connection, or an admission beside another
// write to its quota record, so the version a usage read started from has moved when it writes.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("subscription-usage REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
async function liveFixture(t) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const id = `claude-${randomUUID()}`;
	const f = fixture({ redis, row: { ...connection, id, connectionId: id } });
	t.after(async () => { try { await redis.del(subscriptionQuotaKey(f.identity)); } finally { redis.disconnect(); } });
	// A reading older than the freshness bound, so admission asks for usage.
	await f.quota.record(f.identity, normalizeClaudeQuota(available(), { observedAt: NOW - 600_000 }));
	return f;
}

test("real Valkey: of two admissions racing on one connection, the one whose write lost is admitted on the fresh reading the other stored (issue #1172)", { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async t => {
	const f = await liveFixture(t);
	const gate = held(available);
	f.setUsage(gate.fetch);
	const first = f.runtime.prepare(job, { deadlineAt: NOW + 60_000, attemptId: "first-admission" });
	await gate.started;
	const second = await f.runtime.usage(f.identity.connectionId);
	assert.deepEqual([second.kind, second.reason, second.quota.version, second.quota.fresh], ["observation", null, 2, true]);
	gate.open();
	const admitted = await first;
	assert.deepEqual([admitted.ok, admitted.reason, admitted.snapshots?.length], [true, undefined, 1]);
	assert.deepEqual(f.calls, ["usage", "usage", "snapshot"]);
	const stored = await f.quota.read(f.identity);
	assert.deepEqual([stored.version, stored.observedAt, stored.state], [2, NOW, "available"], "the losing read wrote nothing over the stored one");
});

test("real Valkey: a provider error recorded between a usage read and its write still answers unavailable and keeps the probe, at the same millisecond too (issue #1172)", { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async t => {
	for (const takenAt of [NOW - 1_000, NOW]) {
		const f = await liveFixture(t);
		const gate = held(available);
		f.setUsage(gate.fetch);
		f.setUsageAt(takenAt);
		const reading = f.runtime.usage(f.identity.connectionId);
		await gate.started;
		assert.equal((await f.quota.invalidate(f.identity, { observedAt: NOW })).ok, true);
		gate.open();
		const answer = await reading;
		assert.deepEqual([answer.kind, answer.reason], ["unavailable", "subscription-stale-state"], `a reading taken at ${takenAt - NOW} ms`);
		const stored = await f.quota.read(f.identity);
		assert.deepEqual([stored.version, stored.probeRequired, stored.invalidatedAt], [2, true, NOW], "the reading taken before the error cleared no probe");
		assert.deepEqual(f.calls, ["usage"]);
	}
});

test("real Valkey: a trial claim between a usage read and its write leaves a stale record, so the same reading is written once more on the claim's version (issue #1172)", { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async t => {
	const f = await liveFixture(t);
	await f.quota.record(f.identity, normalizeSubscriptionQuotaError({ provider: "anthropic", code: "usage_limit_reached", status: 429 }, { observedAt: NOW - 400_000 }));
	assert.equal((await f.quota.grantOneTrial(f.identity, { expectedVersion: 2, actorKind: "person" })).ok, true);
	const gate = held(available);
	f.setUsage(gate.fetch);
	const reading = f.runtime.usage(f.identity.connectionId);
	await gate.started;
	const claim = await f.quota.admit(f.identity, { attemptId: "claims-the-trial" });
	assert.deepEqual([claim.ok, claim.reason, claim.status.version, claim.status.fresh], [true, "subscription-trial", 4, false]);
	gate.open();
	const answer = await reading;
	assert.deepEqual([answer.kind, answer.reason, answer.quota.version, answer.quota.state, answer.quota.observedAt], ["observation", null, 5, "available", NOW]);
	assert.deepEqual(f.calls, ["usage"], "the same reading, no second fetch");
});
