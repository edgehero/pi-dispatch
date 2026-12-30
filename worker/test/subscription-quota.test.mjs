import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { makeSubscriptionQuotaStore, normalizeClaudeQuota, normalizeOpenAIQuota, normalizeSubscriptionQuotaError, subscriptionQuotaKey, SUBSCRIPTION_QUOTA_LIMITS } from "../src/subscription-quota.mjs";

const NOW = Date.UTC(2030, 0, 1);
const DAY = 86_400_000;
const identity = (overrides = {}) => ({ connectionId: "claude-one", owner: "worker-one", accountDigest: "12345678-1234-1234-1234-123456789abc", bucket: "anthropic:subscription", generation: 1, ...overrides });
const claude = (raw, at = NOW) => normalizeClaudeQuota(raw, { observedAt: at });
const failure = (raw = {}, at = NOW) => normalizeSubscriptionQuotaError({ provider: "anthropic", code: "usage_limit_reached", status: 429, ...raw }, { observedAt: at });
const known = (used = 10, overrides = {}) => ({ five_hour: { utilization: used }, seven_day: { utilization: used }, extra_usage: { is_enabled: false }, ...overrides });
function fakeRedis() {
	const rows = new Map(), writes = [];
	return {
		rows, writes, reads: 0, collide: null,
		async get(key) { this.reads++; return rows.get(key) ?? null; },
		async eval(_script, count, key, before, after) {
			assert.equal(count, 1);
			if (this.collide) { const collision = this.collide; this.collide = null; await collision(key); }
			if ((rows.get(key) ?? "") !== before) return 0;
			rows.set(key, after); writes.push({ key, after }); return 1;
		},
	};
}
function fixture(at = NOW) {
	let clock = at;
	const redis = fakeRedis();
	return { redis, store: makeSubscriptionQuotaStore({ redis, now: () => clock }), setTime(value) { clock = value; } };
}

test("Claude missing, inactive and malformed windows stay unknown rather than invented zero", () => {
	for (const raw of [{}, null, [], "not-json", { five_hour: null }, { five_hour: { utilization: "0" } }, { limits: [{ kind: "weekly_scoped", scope: { model: { display_name: "Fable" } }, percent: null }] }]) {
		const value = claude(raw);
		assert.equal(value.complete, false);
		assert.equal(value.windows[0].state, "unknown");
		assert.equal(value.windows[1].usedPercent, null);
		assert.ok(value.windows.every(row => row.usedPercent === null));
	}
});

test("Claude legacy, modern scoped limits and extra usage retain measured fields without profile prose", () => {
	const raw = known(15, {
		limits: [{ kind: "session", percent: 100, resets_at: new Date(NOW + 5 * 3_600_000).toISOString() }, { kind: "weekly_scoped", scope: { model: { display_name: "private@example.com" }, surface: "secret-token" }, utilization: 101, resets_at: new Date(NOW + 7 * DAY).toISOString() }],
		seven_day_sonnet: { utilization: 42 },
		extra_usage: { is_enabled: true, utilization: 8, used_credits: 1234, monthly_limit: 5000, currency: "USD", decimal_places: 2 },
		account: { email: "private@example.com" },
	});
	const value = claude(raw);
	assert.equal(value.complete, true);
	assert.equal(value.windows[0].state, "exhausted");
	assert.equal(value.windows[0].resetAt, NOW + 5 * 3_600_000);
	assert.deepEqual(value.windows.filter(row => row.scope === "scoped").map(row => [row.state, row.usedPercent]), [["exhausted", 101], ["available", 42]]);
	assert.deepEqual(value.extraUsage, { enabled: true, usedPercent: 8, usedCredits: 1234, monthlyLimit: 5000, currency: "USD", decimalPlaces: 2 });
	assert.doesNotMatch(JSON.stringify(value), /private@example|secret-token|email|display_name/);
});

test("duplicate account limits cannot replace exhaustion with a lower utilization", () => {
	for (const limits of [[{ kind: "session", percent: 100 }, { kind: "session", percent: 20 }], [{ kind: "session", percent: 20 }, { kind: "session", percent: 100 }]]) {
		assert.equal(claude({ limits }).windows[0].state, "exhausted");
	}
});

test("parsers bound payloads, collection sizes, percentages and resets without assuming USD", () => {
	const oversized = JSON.stringify({ ignored: "x".repeat(SUBSCRIPTION_QUOTA_LIMITS.payloadBytes) });
	const circular = {}; circular.self = circular;
	for (const raw of [oversized, circular, { limits: Array.from({ length: 33 }, () => ({ kind: "session", percent: 100 })) }]) assert.equal(claude(raw).windows[0].state, "unknown");
	const result = claude({ five_hour: { utilization: -1, resets_at: "tomorrow" }, seven_day: { utilization: Infinity, resets_at: new Date(NOW + 100 * DAY).toISOString() }, extra_usage: { is_enabled: "false", currency: "invalid", used_credits: -1, decimal_places: 8 } });
	assert.ok(result.windows.every(row => row.state === "unknown" && row.resetAt === null));
	assert.deepEqual(result.extraUsage, { enabled: null, usedPercent: null, usedCredits: null, monthlyLimit: null, currency: null, decimalPlaces: null });
	assert.throws(() => normalizeClaudeQuota({}, {}), { code: "subscription-invalid-observation" });
});

test("OpenAI normalizes typed primary/secondary durations and seconds while retaining missing windows", () => {
	const result = normalizeOpenAIQuota({ rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: NOW / 1000 + 300 }, secondary: { usedPercent: 25, windowDurationMins: 10_080, resetsAt: NOW / 1000 + 7 * DAY / 1000 }, credits: { balance: "private" } } }, { observedAt: NOW });
	assert.equal(result.complete, true);
	assert.deepEqual(result.windows.map(row => [row.window, row.state, row.resetAt]), [["five-hour", "exhausted", NOW + 300_000], ["seven-day", "available", NOW + 7 * DAY]]);
	const missing = normalizeOpenAIQuota({ primary: { usedPercent: 50, windowDurationMins: 60, resetsAt: "tomorrow" } }, { observedAt: NOW });
	assert.equal(missing.complete, false);
	assert.equal(missing.windows[0].usedPercent, null);
	assert.equal(missing.windows.at(-1).window, "other");
	assert.doesNotMatch(JSON.stringify(result), /private|credits|balance/);
});

const said = (value) => [value.complete, ...value.windows.map((row) => `${row.window} ${row.usedPercent}`)];
test("a plan without a 5-hour limit is read by the limits it has, and only a field sent as null says that one is not there (#1646)", () => {
	const week = { utilization: 40, resets_at: new Date(NOW + 3 * DAY).toISOString() };
	assert.deepEqual(said(claude({ five_hour: null, seven_day: week })), [true, "seven-day 40"]);
	assert.deepEqual(said(claude({ five_hour: { utilization: 5 }, seven_day: null })), [true, "five-hour 5"]);
	// Missing, damaged, or named elsewhere without a use: not known, so never whole.
	for (const raw of [{ seven_day: week }, { five_hour: {}, seven_day: week }, { five_hour: "none", seven_day: week }, { five_hour: null, seven_day: week, limits: [{ kind: "session", percent: null }] }]) assert.deepEqual(said(claude(raw)), [false, "five-hour null", "seven-day 40"], JSON.stringify(raw));
	for (const raw of [{ five_hour: null, seven_day: null }, { five_hour: null, seven_day: { utilization: "40" } }, { five_hour: null, seven_day: null, seven_day_opus: { utilization: 9 } }]) assert.deepEqual(said(claude(raw)).slice(0, 3), [false, "five-hour null", "seven-day null"], JSON.stringify(raw));
	assert.equal(claude({ five_hour: null, seven_day: week, seven_day_opus: {} }).complete, false, "a limit of some models that could not be read");
	for (const more of [{ limits: ["x", 7, null] }, { seven_day_opus: "bad" }]) assert.deepEqual(said(claude({ five_hour: null, seven_day: week, ...more })), [false, "five-hour null", "seven-day 40"], JSON.stringify(more));
	assert.equal(claude({ five_hour: null, seven_day: week, seven_day_opus: null, limits: null }).complete, true, "a part that is null is not there");
	const openai = (rateLimits) => said(normalizeOpenAIQuota({ rateLimits }, { observedAt: NOW }));
	const place = (usedPercent, windowDurationMins) => ({ usedPercent, windowDurationMins, resetsAt: NOW / 1000 + 600 });
	assert.deepEqual(openai({ primary: place(30, 10_080), secondary: null }), [true, "seven-day 30"]);
	assert.deepEqual(openai({ primary: place(30, 43_200), secondary: null }), [true, "monthly 30"]);
	assert.deepEqual(openai({ primary: place(30, 10_080), secondary: place(10, 44_640) }), [true, "seven-day 30", "monthly 10"]);
	assert.deepEqual(openai({ primary: place(30, 10_080) }), [false, "five-hour null", "seven-day 30"], "the second place is not said");
	assert.deepEqual(openai({ primary: place(30, 10_080), secondary: {} }), [false, "five-hour null", "seven-day 30", "other null"]);
	for (const bad of [place(10, undefined), place(10, 0), place(10, -5), place(null, 300)]) assert.equal(openai({ primary: place(30, 10_080), secondary: bad })[0], false, JSON.stringify(bad));
	for (const [minutes, window] of [[27 * 1440, "other"], [28 * 1440, "monthly"], [31 * 1440, "monthly"], [32 * 1440, "other"]]) assert.deepEqual(openai({ primary: place(30, minutes), secondary: null }), [true, `${window} 30`]);
	assert.deepEqual(openai({ primary: null, secondary: null }), [false, "five-hour null", "seven-day null"]);
});

test("a whole reading of a weekly plan clears a refusal with no reset, and never a limit that was met (#1646)", async () => {
	const weekly = (used, at, more = {}) => claude({ five_hour: null, seven_day: { utilization: used }, ...more }, at);
	const refused = async () => { const f = fixture(NOW + 100); await f.store.record(identity(), failure({}, NOW)); return f.store; };
	const states = (status) => [status.state, ...status.windows.map((row) => `${row.id} ${row.state}`).sort()];
	const store = await refused();
	assert.equal((await store.read(identity())).state, "exhausted");
	await store.record(identity(), weekly(40, NOW + 1));
	assert.deepEqual(states(await store.read(identity())), ["available", "seven-day available"]);
	assert.equal((await store.admit(identity(), { attemptId: "one" })).ok, true);
	const damaged = await refused();
	await damaged.record(identity(), claude({ seven_day: { utilization: 40 } }, NOW + 1));
	assert.equal((await damaged.read(identity())).state, "exhausted", "one that does not say the 5-hour limit clears nothing");
	const full = await refused();
	await full.record(identity(), weekly(100, NOW + 1));
	assert.deepEqual(states(await full.read(identity())), ["exhausted", "seven-day exhausted"]);
	// A refusal that said when it ends holds until then, also against a reading of both limits.
	for (const reading of [weekly(40, NOW + 1), claude(known(10), NOW + 1)]) {
		const { store: told } = fixture(NOW + 100);
		await told.record(identity(), failure({ resetAt: NOW + 3 * 3_600_000 }, NOW));
		await told.record(identity(), reading);
		const { state, until } = await told.read(identity());
		assert.deepEqual([state, until], ["exhausted", NOW + 3 * 3_600_000]);
	}
	// Met with no reset known: a reading that does not name it opens nothing, one with room in it does. A limit of some models is not touched.
	const { store: open } = fixture(NOW + 100);
	await open.record(identity(), claude({ five_hour: { utilization: 100 }, seven_day: { utilization: 5 }, seven_day_opus: { utilization: 20 } }, NOW));
	await open.record(identity(), claude({ seven_day: { utilization: 6 } }, NOW + 1));
	assert.equal((await open.read(identity())).state, "exhausted");
	await open.record(identity(), weekly(7, NOW + 2));
	assert.equal((await open.read(identity())).state, "exhausted");
	await open.record(identity(), claude({ five_hour: { utilization: 1 }, seven_day: { utilization: 7 } }, NOW + 3));
	await open.record(identity(), weekly(7, NOW + 4));
	const left = await open.read(identity());
	assert.deepEqual([left.state, left.windows.map((row) => `${row.window} ${row.scope}`).sort()], ["available", ["seven-day account", "seven-day scoped"]]);
	// A reset that a later word of the same limit left out does not open it early.
	const { store: lost } = fixture(NOW + 100);
	for (const [resets_at, at] of [[new Date(NOW + 4 * 3_600_000).toISOString(), NOW], [null, NOW + 1]]) await lost.record(identity(), claude({ five_hour: { utilization: 100, resets_at }, seven_day: { utilization: 5 } }, at));
	await lost.record(identity(), weekly(6, NOW + 2));
	assert.equal((await lost.read(identity())).state, "exhausted");
	const month = (windowDurationMins, at) => normalizeOpenAIQuota({ rateLimits: { primary: { usedPercent: 5, windowDurationMins }, secondary: null } }, { observedAt: at });
	const { store: moved } = fixture(NOW + 100);
	await moved.record(identity(), month(43_200, NOW));
	await moved.record(identity(), month(10_080, NOW + 1));
	assert.deepEqual(states(await moved.read(identity())), ["available", "seven-day available"], "a month the plan no longer has");
	// A plan that had both, as an earlier release kept it: what the plan no longer has goes, unless it was met and has not passed.
	const { store: both, setTime } = fixture(NOW + 100);
	await both.record(identity(), claude(known(10), NOW));
	await both.record(identity(), weekly(40, NOW + 1));
	assert.deepEqual(states(await both.read(identity())), ["available", "seven-day available"]);
	const met = { five_hour: { utilization: 100, resets_at: new Date(NOW + 3_600_000).toISOString() } };
	await both.record(identity(), claude(known(10, met), NOW + 2));
	await both.record(identity(), weekly(40, NOW + 3));
	assert.deepEqual(states(await both.read(identity())), ["exhausted", "five-hour exhausted", "seven-day available"]);
	setTime(NOW + 3_600_001);
	await both.record(identity(), weekly(41, NOW + 3_600_001));
	assert.deepEqual(states(await both.read(identity())), ["available", "seven-day available"]);
});

test("typed quota errors reject arbitrary diagnostic prose, auth, overload and unknown codes", () => {
	for (const raw of [{ code: "You have hit your ChatGPT usage limit" }, { code: "insufficient_quota" }, { provider: "attacker" }, { status: 401 }, { status: 403 }, { status: 400 }, { status: 500 }]) assert.equal(failure(raw), null);
	const result = failure({ provider: "openai-codex", code: "usage_not_included", resetAt: NOW + 7 * DAY, errorMessage: "private" });
	assert.equal(result.windows[0].state, "exhausted");
	assert.equal(result.windows[0].resetAt, NOW + 7 * DAY);
	assert.equal(result.complete, false);
	assert.doesNotMatch(JSON.stringify(result), /private|errorMessage/);
});

test("issue #1397: the plan's allowance code is taken for the Google AI Ultra route alone, as its monthly window, and no other code for it", () => {
	const plan = (raw = {}) => normalizeSubscriptionQuotaError({ provider: "google-ai-ultra", code: "plan_allowance_exhausted", status: 429, ...raw }, { observedAt: NOW });
	assert.deepEqual(plan().windows, [{ id: "provider-error", window: "monthly", scope: "account", usedPercent: null, resetAt: null, state: "exhausted" }]);
	assert.deepEqual([plan().complete, plan().code], [false, "plan_allowance_exhausted"]);
	assert.equal(plan({ window: "five-hour" }).windows[0].window, "monthly", "the route's allowance, whatever window a caller names");
	assert.equal(plan({ resetAt: NOW + 20 * DAY }).windows[0].resetAt, NOW + 20 * DAY);
	for (const raw of [{ status: 401 }, { status: 403 }, { code: "usage_limit_reached" }, { code: "quota_exhausted" }]) assert.equal(plan(raw), null, JSON.stringify(raw));
	for (const provider of ["anthropic", "openai", "openai-codex"]) assert.equal(failure({ provider, code: "plan_allowance_exhausted" }), null, provider);
	// Another route's refusal keeps its `other` row, and a five-hour or seven-day one it names.
	assert.equal(failure().windows[0].window, "other");
	assert.deepEqual([failure({ window: "seven-day" }).windows[0].id, failure({ window: "monthly" }).windows[0].window], ["seven-day", "other"]);
});

test("initial unknown quota admits only after the separate Claude billing policy passes", async () => {
	const { store, redis } = fixture();
	assert.equal((await store.admit(identity())).reason, "subscription-unknown");
	assert.equal((await store.admit(identity(), { requireExtraUsageKnownDisabled: true })).reason, "subscription-extra-usage");
	assert.equal(redis.writes.length, 0);
	await assert.rejects(store.admit(identity(), { allowExtraUsage: true }), { code: "subscription-invalid-policy" });
	const authorized = await store.admit(identity(), { allowExtraUsage: true, maxCreditMicros: 1000, requireExtraUsageKnownDisabled: true });
	assert.equal(authorized.ok, true);
	assert.equal(authorized.creditCapMicros, 1000, "root admission must also narrow the normal per-job dollar cap");
});

test("fresh available evidence becomes honest stale unknown without manufacturing exhaustion", async () => {
	const { store, setTime } = fixture();
	await store.record(identity(), claude(known()));
	assert.equal((await store.read(identity())).state, "available");
	assert.equal((await store.admit(identity(), { requireExtraUsageKnownDisabled: true })).ok, true);
	setTime(NOW + SUBSCRIPTION_QUOTA_LIMITS.freshMs + 1);
	const status = await store.read(identity());
	assert.equal(status.fresh, false);
	assert.equal(status.state, "unknown");
	assert.ok(status.windows.every(row => !row.fresh && row.state === "unknown"));
	assert.equal((await store.admit(identity())).reason, "subscription-unknown");
});

test("known weekly reset is preserved for the whole week despite monitoring preferences", async () => {
	const { store, setTime } = fixture();
	await store.record(identity(), claude(known(10, { seven_day: { utilization: 100, resets_at: new Date(NOW + 7 * DAY).toISOString() } })));
	const blocked = await store.admit(identity());
	assert.equal(blocked.ok, false);
	assert.equal(blocked.until, NOW + 7 * DAY, "subscription reset is not the six-hour model cooldown cap");
	assert.equal((await store.admit(identity(), { windows: ["five-hour"] })).until, NOW + 7 * DAY, "an unmonitored exhausted window is still authority to stop spending");
	setTime(NOW + 6 * DAY);
	assert.equal((await store.read(identity())).state, "exhausted", "stale evidence cannot erase a known future reset");
	setTime(NOW + 7 * DAY);
	assert.equal((await store.admit(identity())).reason, "subscription-unknown", "a reset permits normal admission but does not prove unused quota");
});

test("both exhausted windows wait until the last applicable reset", async () => {
	const { store } = fixture();
	await store.record(identity(), claude(known(100, { five_hour: { utilization: 100, resets_at: new Date(NOW + 3_600_000).toISOString() }, seven_day: { utilization: 100, resets_at: new Date(NOW + 7 * DAY).toISOString() } })));
	assert.equal((await store.admit(identity())).until, NOW + 7 * DAY);
	assert.equal((await store.admit(identity(), { windows: ["five-hour"] })).until, NOW + 7 * DAY);
	assert.equal((await store.admit(identity(), { windows: [] })).ok, false);
});

test("unknown-reset exhaustion never expires or clears from missing, stale or partial evidence", async () => {
	const { store, setTime, redis } = fixture();
	await store.record(identity(), failure());
	setTime(NOW + 90 * DAY);
	assert.equal((await store.read(identity())).blockedUnknownReset, true);
	// Past the retest (issue #960) a pickup may TRY the connection once; the block itself stays.
	assert.equal((await store.admit(identity(), { consumeTrial: false })).reason, "subscription-trial");
	await store.record(identity(), claude({}, NOW + 90 * DAY));
	assert.equal((await store.read(identity())).state, "exhausted");
	assert.equal((await store.admit(identity(), { consumeTrial: false })).reason, "subscription-trial", "an unknown read admits nothing but the retest");
	const stale = await store.record(identity(), claude(known(), NOW + DAY));
	assert.equal(stale.reason, "subscription-stale-evidence");
	assert.equal((await store.read(identity())).blockedUnknownReset, true);
	assert.equal(redis.writes.length, 2);
});

test("a newer complete quota snapshot clears generic error exhaustion; partial availability cannot", async () => {
	const { store, setTime } = fixture();
	await store.record(identity(), failure());
	setTime(NOW + 1);
	await store.record(identity(), claude({ five_hour: { utilization: 10 } }, NOW + 1));
	assert.equal((await store.admit(identity())).ok, false);
	setTime(NOW + 2);
	await store.record(identity(), claude(known(), NOW + 2));
	assert.equal((await store.admit(identity())).ok, true);
});

test("an unavailable scoped window is not invented zero and known scoped exhaustion blocks conservatively", async () => {
	const { store } = fixture();
	await store.record(identity(), claude(known(10, { limits: [{ kind: "weekly_scoped", percent: 100, scope: { model: { display_name: "a model with no reviewed alias" } } }] })));
	assert.equal((await store.admit(identity())).ok, false);
	assert.equal((await store.admit(identity(), { windows: ["five-hour"] })).ok, false);
	assert.ok((await store.read(identity())).windows.some(row => row.scope === "scoped" && row.state === "exhausted"));
});

test("enabled or unknown extra usage never authorizes paid credits by default", async () => {
	for (const extra of [{ is_enabled: true }, {}]) {
		const { store } = fixture();
		await store.record(identity(), claude(known(10, { extra_usage: extra })));
		assert.equal((await store.admit(identity(), { requireExtraUsageKnownDisabled: true })).reason, "subscription-extra-usage");
	}
	const { store } = fixture();
	await store.record(identity(), claude(known(100, { extra_usage: { is_enabled: true } })));
	assert.equal((await store.admit(identity(), { allowExtraUsage: true, maxCreditMicros: 25_000, requireExtraUsageKnownDisabled: true })).creditCapMicros, 25_000);
	assert.equal((await store.admit(identity())).ok, false);
});

test("issue #1057: a ChatGPT connection's purchased credits are admitted with their cap, and never pass an exhausted window", async () => {
	const chatgpt = identity({ connectionId: "chatgpt-one", bucket: "openai:subscription" });
	// The runtime's ask for a ChatGPT row with a credit (subscription-runtime.mjs `check`): no Claude extra-usage gate.
	const paid = { modelRef: "openai/gpt-5.5", allowExtraUsage: true, maxCreditMicros: 400_000, requireExtraUsageKnownDisabled: false };
	const { store } = fixture();
	assert.deepEqual(await store.admit(chatgpt, paid).then(({ ok, reason, creditCapMicros }) => ({ ok, reason, creditCapMicros })), { ok: true, reason: "subscription-unknown", creditCapMicros: 400_000 });
	await store.record(chatgpt, normalizeOpenAIQuota({ rateLimits: { primary: { usedPercent: 30, windowDurationMins: 300 }, secondary: { usedPercent: 10, windowDurationMins: 10_080 } } }, { observedAt: NOW }));
	assert.deepEqual(await store.admit(chatgpt, paid).then(({ ok, reason, creditCapMicros }) => ({ ok, reason, creditCapMicros })), { ok: true, reason: "subscription-available", creditCapMicros: 400_000 });
	// Exhausted by the provider's refusal, and by a usage reading: ChatGPT publishes no extra-usage state, so the credit
	// never reads as enabled and the job waits for the reset, as one without a credit does.
	const resetAt = NOW + 3_600_000;
	for (const exhaust of [normalizeSubscriptionQuotaError({ provider: "openai", code: "usage_limit_reached", status: 429, window: "five-hour", resetAt }, { observedAt: NOW }), normalizeOpenAIQuota({ rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: resetAt / 1000 } } }, { observedAt: NOW })]) {
		const { store: fresh } = fixture();
		await fresh.record(chatgpt, exhaust);
		const held = await fresh.admit(chatgpt, paid);
		assert.deepEqual([held.ok, held.reason, held.until, held.status.extraUsage.enabled], [false, "subscription-quota", resetAt, null], exhaust.source);
		assert.equal(Object.hasOwn(held, "creditCapMicros"), false);
	}
});

test("one person's trial is previewed without consumption and atomically belongs to one durable attempt", async () => {
	const { store, redis } = fixture();
	await store.record(identity(), failure());
	await assert.rejects(store.grantOneTrial(identity(), { expectedVersion: 1, actorKind: "agent" }), { code: "subscription-trial-person-required" });
	assert.equal((await store.grantOneTrial(identity(), { expectedVersion: 1, actorKind: "person" })).ok, true);
	const writes = redis.writes.length;
	for (let i = 0; i < 3; i++) assert.equal((await store.admit(identity(), { consumeTrial: false })).reason, "subscription-trial");
	assert.equal(redis.writes.length, writes);
	const results = await Promise.all(["queue:one:1", "queue:two:1"].map(attemptId => store.admit(identity(), { attemptId })));
	assert.equal(results.filter(row => row.ok).length, 1);
	const attemptId = results[0].ok ? "queue:one:1" : "queue:two:1";
	assert.equal((await store.admit(identity(), { attemptId })).reason, "subscription-trial");
	assert.equal((await store.admit(identity(), { attemptId: "queue:three:1" })).ok, false);
	assert.equal((await store.read(identity())).trialAvailable, false);
	assert.doesNotMatch([...redis.rows.values()].join(""), /queue:one|queue:two/);
});

test("trial cannot bypass known resets, billing policy, or new evidence racing the person's confirmation", async () => {
	const { store, setTime } = fixture();
	await store.record(identity(), failure({ resetAt: NOW + 7 * DAY }));
	assert.equal((await store.grantOneTrial(identity(), { expectedVersion: 1, actorKind: "person" })).ok, false);
	setTime(NOW + 1);
	await store.record(identity(), failure({}, NOW + 1));
	assert.equal((await store.grantOneTrial(identity(), { expectedVersion: 1, actorKind: "person" })).reason, "subscription-stale-state");
	assert.equal((await store.grantOneTrial(identity(), { expectedVersion: 2, actorKind: "person" })).ok, true);
	assert.equal((await store.admit(identity(), { attemptId: "run:1", requireExtraUsageKnownDisabled: true })).reason, "subscription-extra-usage");
	assert.equal((await store.read(identity())).trialAvailable, true);
});

test("new evidence revokes a granted trial and an unknown scoped row cannot clear old exhaustion", async () => {
	const { store, setTime } = fixture();
	await store.record(identity(), failure({ window: "seven-day" }));
	await store.grantOneTrial(identity(), { expectedVersion: 1, actorKind: "person" });
	setTime(NOW + 1);
	await store.record(identity(), claude({}, NOW + 1));
	assert.equal((await store.read(identity())).trialAvailable, false);
	assert.equal((await store.admit(identity(), { attemptId: "run:1" })).ok, false);
});

test("connection, account and application bucket isolation persist across credential generation changes", async () => {
	const { store } = fixture();
	await store.record(identity(), failure());
	for (const changed of [{ connectionId: "claude-two" }, { accountDigest: "a".repeat(64) }, { bucket: "other-product:subscription" }]) assert.equal((await store.admit(identity(changed))).ok, true);
	assert.equal(subscriptionQuotaKey(identity()), subscriptionQuotaKey(identity({ generation: 2, owner: "worker-two" })));
	assert.equal((await store.admit(identity({ generation: 2, owner: "worker-two" }), { consumeTrial: false })).ok, false, "a reconnect does not erase exhaustion");
	await store.grantOneTrial(identity({ generation: 2, owner: "worker-two" }), { expectedVersion: 1, actorKind: "person" });
	assert.equal((await store.admit(identity())).reason, "subscription-stale-binding");
	assert.equal((await store.record(identity(), claude(known()))).reason, "subscription-stale-binding");
});

test("selected prepare promotes a newer generation atomically without erasing its quota refusal", async () => {
	const { store, redis } = fixture();
	await store.record(identity(), failure());
	const next = identity({ generation: 2, owner: "worker-two" });
	await store.admit(next, { consumeTrial: false });
	assert.equal(redis.writes.length, 1, "candidate preview cannot publish a binding");
	assert.equal((await store.admit(next)).reason, "subscription-quota");
	assert.equal((await store.read(next)).generation, 2);
	assert.equal((await store.admit(identity())).reason, "subscription-stale-binding");
});

test("same-generation wrong owner is refused, and incoming arbitrary identity fields are never stored", async () => {
	const { store, redis } = fixture();
	await store.record(identity({ ignored: "never-store-me" }), failure());
	assert.equal((await store.admit(identity({ owner: "other-worker" }))).reason, "subscription-stale-binding");
	assert.doesNotMatch([...redis.rows.values()].join(""), /never-store-me/);
	await assert.rejects(store.read(identity({ accountDigest: "person@example.com" })), { code: "subscription-invalid-binding" });
});

test("CAS collision re-reads new evidence instead of overwriting it with an earlier observation", async () => {
	const { store, redis, setTime } = fixture(NOW + 2);
	await store.record(identity(), claude(known(), NOW));
	redis.collide = async () => { await store.record(identity(), failure({}, NOW + 2)); };
	const result = await store.record(identity(), claude(known(), NOW + 1));
	assert.equal(result.reason, "subscription-stale-evidence");
	assert.equal((await store.read(identity())).state, "exhausted");
	setTime(NOW + 3);
	assert.equal((await store.record(identity(), claude(known(), NOW + 3), { expectedVersion: 1 })).reason, "subscription-stale-state");
});

test("same-millisecond evidence ties preserve exhaustion in either arrival order", async () => {
	for (const reverse of [false, true]) {
		const { store } = fixture();
		const observations = [claude(known()), failure()];
		if (reverse) observations.reverse();
		for (const evidence of observations) await store.record(identity(), evidence);
		assert.equal((await store.admit(identity())).ok, false);
		assert.equal((await store.read(identity())).blockedUnknownReset, true);
	}
});

test("a measured 429 invalidates cached availability and billing facts without inventing exhaustion", async () => {
	const { store } = fixture();
	await store.record(identity(), claude(known()));
	const invalidated = await store.invalidate(identity(), { observedAt: NOW });
	assert.equal(invalidated.ok, true);
	assert.equal(invalidated.status.state, "unknown");
	assert.equal(invalidated.status.fresh, false);
	assert.equal(invalidated.status.extraUsage.enabled, null);
	assert.equal(invalidated.status.probeRequired, true);
	assert.equal(invalidated.status.blockedUnknownReset, false, "a short provider throttle is not a plan-exhaustion claim");
	assert.equal(invalidated.status.until, null);
	const preview = await store.admit(identity(), { consumeTrial: false, requireExtraUsageKnownDisabled: true });
	assert.equal(preview.ok, true);
	assert.equal(preview.requiresUsage, true);
	const selected = await store.admit(identity(), { requireExtraUsageKnownDisabled: true });
	assert.equal(selected.ok, false);
	assert.equal(selected.reason, "subscription-observation-required");
});

test("probe invalidation preserves known exhaustion and cannot be cleared by an old or unversioned fetch", async () => {
	const { store, setTime } = fixture();
	await store.record(identity(), claude(known()));
	const before = await store.read(identity());
	await store.invalidate(identity(), { observedAt: NOW });
	assert.equal((await store.record(identity(), claude(known()), { expectedVersion: before.version })).reason, "subscription-stale-state");
	assert.equal((await store.record(identity(), claude(known()))).reason, "subscription-stale-state");
	const pending = await store.read(identity());
	await store.invalidate(identity(), { observedAt: NOW });
	assert.equal((await store.record(identity(), claude(known()), { expectedVersion: pending.version })).reason, "subscription-stale-state");
	const current = await store.read(identity());
	assert.equal((await store.record(identity(), claude(known()), { expectedVersion: current.version })).ok, true, "the fetch bound to the latest invalidation may finish in the same millisecond");
	assert.equal((await store.admit(identity(), { requireExtraUsageKnownDisabled: true })).ok, true);
	setTime(NOW + 1);
	await store.record(identity(), failure({ resetAt: NOW + 7 * DAY }, NOW + 1));
	await store.invalidate(identity(), { observedAt: NOW + 1 });
	assert.equal((await store.admit(identity(), { consumeTrial: false })).until, NOW + 7 * DAY);
});

test("invalidation before the first observation persists and does not inherit a guessed TTL", async () => {
	const { store, setTime } = fixture();
	await store.invalidate(identity(), { observedAt: NOW });
	setTime(NOW + 60 * DAY);
	const status = await store.read(identity());
	assert.equal(status.probeRequired, true);
	assert.equal(status.state, "unknown");
	assert.equal((await store.admit(identity())).reason, "subscription-observation-required");
});

test("quota store rejects corrupt, oversize or future evidence and bounds collision retries without scans", async () => {
	const { store, redis } = fixture();
	assert.equal((await store.record(identity(), claude(known(), NOW + 1))).reason, "subscription-stale-evidence");
	for (const raw of ["broken", "x".repeat(SUBSCRIPTION_QUOTA_LIMITS.payloadBytes + 1), JSON.stringify({ version: 1, source: "attacker" })]) {
		redis.rows.set(subscriptionQuotaKey(identity()), raw);
		await assert.rejects(store.read(identity()), { code: "subscription-store-invalid" });
	}
	redis.rows.clear();
	redis.eval = async () => 0;
	const before = redis.reads;
	await assert.rejects(store.record(identity(), failure()), { code: "subscription-store-conflict" });
	assert.equal(redis.reads - before, SUBSCRIPTION_QUOTA_LIMITS.casAttempts);
});

// The real Lua comparison, not a fake's implementation, establishes the multi-worker race boundary.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("subscription-quota REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
test("real Valkey shares persistent unknown exhaustion and grants only one trial across workers", { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async t => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const clients = Array.from({ length: 8 }, () => makeRedisClient(url, {}));
	t.after(() => clients.forEach(client => client.disconnect()));
	const bound = identity({ connectionId: randomUUID() });
	const stores = clients.map(redis => makeSubscriptionQuotaStore({ redis, now: () => NOW }));
	try {
		await stores[0].record(bound, failure());
		assert.equal(await clients[0].pttl(subscriptionQuotaKey(bound)), -1, "unknown reset persists without a guessed TTL");
		assert.equal((await stores[7].read(bound)).blockedUnknownReset, true);
		await stores[0].grantOneTrial(bound, { expectedVersion: 1, actorKind: "person" });
		const claims = await Promise.all(stores.map((store, index) => store.admit(bound, { attemptId: `integration:${index}:1` })));
		assert.equal(claims.filter(claim => claim.ok).length, 1);
		assert.equal((await stores[0].read(bound)).version, 3);
	} finally { await clients[0].del(subscriptionQuotaKey(bound)); }
});

test("real Valkey CAS prevents an in-flight usage response from clearing another worker's 429 invalidation", { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async t => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const clients = [makeRedisClient(url, {}), makeRedisClient(url, {})];
	t.after(() => clients.forEach(client => client.disconnect()));
	const bound = identity({ connectionId: randomUUID() });
	const stores = clients.map(redis => makeSubscriptionQuotaStore({ redis, now: () => NOW }));
	try {
		await stores[0].record(bound, claude(known()));
		await stores[0].invalidate(bound, { observedAt: NOW });
		const fetchStarted = await stores[0].read(bound);
		await stores[1].invalidate(bound, { observedAt: NOW });
		const stale = await stores[0].record(bound, claude(known()), { expectedVersion: fetchStarted.version });
		assert.equal(stale.reason, "subscription-stale-state");
		assert.equal((await stores[0].admit(bound)).reason, "subscription-observation-required");
		const current = await stores[1].read(bound);
		assert.equal((await stores[1].record(bound, claude(known()), { expectedVersion: current.version })).ok, true);
		assert.equal((await stores[0].admit(bound)).ok, true);
	} finally { await clients[0].del(subscriptionQuotaKey(bound)); }
});

test("Claude fractional-second resets are retained and rounded up to the next millisecond", () => {
	for (const [fraction, millis] of [["161931", 162], ["161000", 161], ["123456789", 124], ["999999", 1000], ["1", 100]]) {
		const resetAt = `2030-01-02T00:00:00.${fraction}+00:00`;
		assert.equal(claude({ seven_day: { utilization: 61, resets_at: resetAt } }).windows[1].resetAt, NOW + DAY + millis);
	}
	for (const resetAt of ["2030-01-02T00:00:00.1234567890Z", "2030-01-02T00:00:00.123456", "invalid"]) assert.equal(claude({ seven_day: { utilization: 61, resets_at: resetAt } }).windows[1].resetAt, null);
});

const fableScope = () => ({ model: { id: null, display_name: "Fable" }, surface: null });
const scopedLimit = (scope = fableScope()) => ({ kind: "weekly_scoped", group: "weekly", scope, percent: 100 });
const opusPolicy = { modelRef: "anthropic/claude-opus-5-5", consumeTrial: false, requireExtraUsageKnownDisabled: true };

test("a full Fable limit stops the Fable models alone, and rewrites no stored evidence (issue #1751)", async () => {
	for (const model of [{ id: null, display_name: "Fable" }, { display_name: "Fable", id: null }]) for (const scope of [{ model, surface: null }, { surface: null, model }]) {
		const { store, redis } = fixture();
		await store.record(identity(), claude(known(61, { limits: [scopedLimit(scope)] })));
		const before = await redis.get(subscriptionQuotaKey(identity()));
		for (const id of ["claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-3-5-haiku-20241022"]) {
			const eligible = await store.admit(identity(), { ...opusPolicy, modelRef: `anthropic/${id}` });
			assert.deepEqual([eligible.ok, eligible.status.state, eligible.status.windows.length], [true, "available", 2], id);
		}
		assert.equal(await redis.get(subscriptionQuotaKey(identity())), before, "eligibility does not rewrite or discard the scoped limit");
		assert.equal((await store.read(identity())).state, "exhausted", "the connection view still records Fable exhaustion");
		for (const modelRef of [undefined, "anthropic/claude-fable-5", "anthropic/claude-fable-5-2", "other/claude-opus-5-5"]) assert.equal((await store.admit(identity(), { ...opusPolicy, modelRef })).reason, "subscription-quota");
	}
});

test("every model still obeys the account, a limit or a field nobody knows, provider-error and extra-usage refusals", async () => {
	for (const raw of [
		known(100, { limits: [scopedLimit()] }),
		known(61, { limits: [scopedLimit(), scopedLimit({ model: { id: null, display_name: "Unknown" }, surface: null })] }),
		known(61, { limits: [scopedLimit({ model: { id: "different", display_name: "Fable" }, surface: null })] }),
		known(61, { limits: [scopedLimit({ ...fableScope(), surface: "code" })] }),
		known(61, { limits: [scopedLimit({ ...fableScope(), extra: "unknown" })] }),
		known(61, { limits: [{ ...scopedLimit(), group: "unknown" }] }),
	]) {
		const { store } = fixture();await store.record(identity(), claude(raw));
		for (const id of ["claude-opus-5-5", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2"]) assert.equal((await store.admit(identity(), { ...opusPolicy, modelRef: `anthropic/${id}` })).reason, "subscription-quota", id);
	}
	const { store, setTime } = fixture();
	await store.record(identity(), claude(known(61, { limits: [scopedLimit()], extra_usage: { is_enabled: true } })));
	assert.equal((await store.admit(identity(), opusPolicy)).reason, "subscription-extra-usage");
	setTime(NOW + 1);await store.record(identity(), failure({}, NOW + 1));
	assert.equal((await store.admit(identity(), { ...opusPolicy, requireExtraUsageKnownDisabled: false })).reason, "subscription-quota");
	const other = fixture();const unrelated = identity({ bucket: "openai:subscription" });
	await other.store.record(unrelated, claude(known(61, { limits: [scopedLimit()] })));
	assert.equal((await other.store.admit(unrelated, opusPolicy)).reason, "subscription-quota");
});

test("Fable-only exhaustion cannot hide Opus's required refresh or contaminate a selected binding's result", async () => {
	const { store, setTime } = fixture();
	await store.record(identity(), claude(known(61, { limits: [scopedLimit()] })));
	const selected = await store.admit(identity({ generation: 2 }), { ...opusPolicy, consumeTrial: true });
	assert.equal(selected.ok, true);assert.equal(selected.status.state, "available");assert.equal(selected.status.generation, 2);
	setTime(NOW + 1);await store.invalidate(identity({ generation: 2 }), { observedAt: NOW + 1 });
	const stale = await store.admit(identity({ generation: 2 }), opusPolicy);
	assert.equal(stale.requiresUsage, true);assert.equal(stale.status.state, "unknown");
	assert.equal((await store.admit(identity({ generation: 2 }), { ...opusPolicy, consumeTrial: true })).ok, false);
});
