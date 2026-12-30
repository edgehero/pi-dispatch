import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthService } from "../src/auth-connections.mjs";
import { makeSubscriptionQuotaStore, normalizeClaudeQuota, publishedAdmission } from "../src/subscription-quota.mjs";
import { publishSubscriptionStatus, publishedConnection, readSubscriptionStatus, subscriptionStatusKey } from "../src/subscription-status.mjs";

test("published status excludes private binding digests at every quota nesting", async () => {
	let published;
	await publishSubscriptionStatus({ set: async (...args) => { published = args; } }, "host1", { status: async () => ({ state: "ready", partial: false, connections: [{ id: "connection", ownerHost: "host1", accountGroup: "private-group", generation: 2, quota: { accountDigest: "private-group", bucket: "anthropic:subscription", generation: 2, state: "exhausted", until: null } }] }) });
	assert.equal(published[0], subscriptionStatusKey("host1"));
	assert.deepEqual(published.slice(2), ["PX", 90_000]);
	assert.equal(published[1].includes("private-group"), false);
	assert.equal(published[1].includes("generation"), false);
	assert.equal(JSON.parse(published[1]).connections[0].quota.state, "exhausted");
});
test("an owner's publication wins over other-host copies and is shown only once", async () => {
	const row = { id: "claude", ownerHost: "owner", state: "connected" };
	const values = { owner: { connections: [row] }, peer: { connections: [{ ...row, state: "other-host" }] } };
	const redis = { get: async (key) => JSON.stringify({ state: "ready", partial: false, ...values[key.split(":").at(-1)] }) };
	for (const hosts of [["owner", "peer"], ["peer", "owner"]]) {
		const result = await readSubscriptionStatus(redis, hosts);
		assert.equal(result.connections.length, 1);
		assert.equal(result.connections[0].state, "connected");
		assert.equal(result.partial, false);
	}
});
test("unpublished, corrupt and owner-absent status never claims a complete empty configuration", async () => {
	assert.equal((await readSubscriptionStatus({ get: async () => null }, ["host1"])).partial, true);
	assert.equal((await readSubscriptionStatus({ get: async () => "{" }, ["host1"])).partial, true);
	// Issue #1361: a host that published nothing is no failure, and one whose status is damaged is.
	for (const [value, missing, silent] of [[null, false, true], ["{", true, false]]) {
		const said = await readSubscriptionStatus({ get: async () => value }, ["host1"]);
		assert.deepEqual([said.missing, said.silent], [missing, silent], String(value));
	}
	const result = await readSubscriptionStatus({ get: async () => JSON.stringify({ state: "ready", connections: [{ id: "claude", ownerHost: "owner", state: "connected" }] }) }, ["peer"]);
	assert.equal(result.partial, true);
	assert.equal(result.connections[0].state, "other-host");
});

test("maximum supported connection and window status roundtrips without losing exhaustion", async () => {
	const { SUBSCRIPTION_CONNECTION_LIMIT } = await import("../src/subscription-limits.mjs");
	const { SUBSCRIPTION_QUOTA_LIMITS } = await import("../src/subscription-quota.mjs");
	const connections = Array.from({ length: SUBSCRIPTION_CONNECTION_LIMIT }, (_, i) => ({ id: `connection-${i}`, provider: "anthropic", ownerHost: "host1", state: "connected", quota: { state: "exhausted", until: null, extraUsage: { enabled: false }, windows: Array.from({ length: SUBSCRIPTION_QUOTA_LIMITS.windows }, (_, j) => ({ id: `scope-${j}-${"a".repeat(100)}`, window: "seven-day", scope: "scoped", usedPercent: 100, resetAt: null, observedAt: 1_800_000_000_000, fresh: true, state: "exhausted" })) } }));
	let payload;
	const redis = { set: async (_key, value) => { payload = value; }, get: async () => payload };
	await publishSubscriptionStatus(redis, "host1", { status: async () => ({ state: "ready", partial: false, connections }) });
	assert.ok(Buffer.byteLength(payload) > 131_072, "the old reader ceiling rejected valid maximum-size states");
	const read = await readSubscriptionStatus(redis, ["host1"]);
	assert.equal(read.partial, false);
	assert.deepEqual(read.connections, connections);
	assert.equal(read.connections.flatMap(row => row.quota.windows).length, SUBSCRIPTION_CONNECTION_LIMIT * SUBSCRIPTION_QUOTA_LIMITS.windows);
});

test("publisher and reader share the same explicit payload ceiling", async () => {
	const { SUBSCRIPTION_STATUS_BYTES } = await import("../src/subscription-status.mjs");
	const oversized = { state: "ready", partial: false, connections: [], padding: "x".repeat(SUBSCRIPTION_STATUS_BYTES) };
	let writes = 0;
	await assert.rejects(() => publishSubscriptionStatus({ set: async () => writes++ }, "host1", { status: async () => oversized }), /exceeds its bounds/);
	assert.equal(writes, 0);
	const read = await readSubscriptionStatus({ get: async () => JSON.stringify(oversized) }, ["host1"]);
	assert.equal(read.partial, true);
	assert.deepEqual(read.connections, []);
});

test("the bounded host read explicitly reports omitted hosts", async () => {
	let reads = 0;
	const view = await readSubscriptionStatus({ get: async () => (reads++, JSON.stringify({ state: "ready", partial: false, connections: [] })) }, Array.from({ length: 65 }, (_, i) => `host${i}`));
	assert.equal(reads, 64);
	assert.equal(view.partial, true);
});

// ── The published row, read as a check (issue #1325) ───────────────────────────────────────────────────────────────

const AT = Date.UTC(2026, 11, 15, 12, 0);
const HOUR = 3_600_000;
const GROUP = "12345678-1234-4234-8234-123456789abc";
const CLAUDE = { id: "max", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini1", root: "/opt/pi/adapter", digest: "a".repeat(64) };
const CHATGPT = { id: "codex", provider: "openai", adapter: "openai-chatgpt", ownerHost: "mini1" };

/** The real sign-in service of one host over a saved state, and what it publishes, read back. */
async function published(row, { host = "mini1", state = "connected", saved = {}, broken = false } = {}) {
	const kept = { version: 1, id: row.id, provider: row.provider, adapter: row.adapter, generation: 3, accountGroup: GROUP, state, credential: state === "connected" ? { access: "a", refresh: "r", expires: AT + 8 * HOUR } : null, registration: { hostId: GROUP }, lastRefreshAt: AT, ...saved };
	const adapter = { validate: async () => { if (broken) throw Object.assign(new Error("x"), { code: "auth-adapter-unavailable" }); } };
	const service = createAuthService({ policy: { version: 1, connections: [row], bindings: { [row.provider]: row.id } }, host, now: () => AT, adapters: { [row.adapter]: adapter }, store: { read: () => kept, transaction: async (_id, fn) => fn(kept, async () => {}) } });
	let payload;
	const store = { set: async (_key, value) => { payload = value; }, get: async () => payload };
	await publishSubscriptionStatus(store, host, { status: async () => ({ state: "ready", partial: false, connections: (await service.status()).map((r) => ({ ...r, quota: { state: "unknown", windows: [] } })) }) });
	return { service, status: await readSubscriptionStatus(store, [host]) };
}

test("what a host publishes answers as its own check does, for every state and every route", async () => {
	const models = { anthropic: { model: "claude-sonnet-5-5" }, openai: { model: "gpt-5.5" } };
	const cases = [
		[CLAUDE, {}], [CLAUDE, { state: "reauth-required" }], [CLAUDE, { state: "disconnected" }], [CLAUDE, { state: "refresh-uncertain" }], [CLAUDE, { broken: true }], [CLAUDE, { host: "mini2" }],
		[CLAUDE, {}, { model: "claude-sonnet-5-5", api: "openai-responses" }], [CLAUDE, {}, { model: "claude-sonnet-5-5", baseUrl: "https://proxy.example.com" }],
		[CHATGPT, {}], [CHATGPT, {}, { model: "gpt-5.4-mini" }], [CHATGPT, { host: "mini2" }],
	];
	const reasons = new Set();
	for (const [row, shape, requested = models[row.provider]] of cases) {
		const { service, status } = await published(row, shape);
		const real = await service.check(row.provider, requested);
		const read = publishedConnection(status, shape.host ?? "mini1", row.provider, requested);
		assert.deepEqual([read.ok, read.managed, read.reason ?? null], [real.ok, real.managed, real.reason ?? null], JSON.stringify([row.id, shape, requested]));
		if (real.ok) assert.deepEqual([read.connectionId, read.extraUsageCreditMicros, read.ownerHost], [real.connectionId, real.extraUsageCreditMicros, real.ownerHost]);
		reasons.add(real.reason ?? "ok");
	}
	assert.deepEqual([...reasons].sort(), ["auth-adapter-unavailable", "auth-capability-unsupported", "auth-endpoint-unsupported", "auth-model-not-offered", "auth-owner-host", "auth-reauth-required", "auth-refresh-uncertain", "ok"]);
});

test("which plan carries a provider is each host's own word, and a status nobody read is none", async () => {
	const row = { id: "max", provider: "anthropic", adapter: CLAUDE.adapter, ownerHost: "mini1", active: true, state: "connected" };
	const values = { mini1: { connections: [row] }, mini2: { connections: [] } };
	const status = await readSubscriptionStatus({ get: async (key) => { const name = key.split(":").at(-1); return name === "mini3" ? null : name === "mini4" ? "{" : JSON.stringify({ state: "ready", partial: false, ...values[name] }); } }, ["mini1", "mini2", "mini3", "mini4"]);
	assert.deepEqual(status.hosts, { mini1: { bound: { anthropic: { id: "max", ownerHost: "mini1" } }, logins: { max: { provider: "anthropic", ownerHost: "mini1" } } }, mini2: { bound: {}, logins: {} }, mini3: { bound: {}, logins: {} }, mini4: null });
	assert.equal(publishedConnection(status, "mini1", "anthropic").managed, true);
	assert.equal(publishedConnection(status, "mini2", "anthropic").managed, false, "a host that binds none runs the provider on a key");
	assert.equal(publishedConnection(status, "mini3", "anthropic").managed, false, "as does one with no connections file, which publishes nothing");
	assert.equal(publishedConnection(status, "mini4", "anthropic"), null, "and one whose status is broken says neither");
	assert.equal(publishedConnection(status, "mini4", "openrouter").managed, false, "no plan carries such a provider anywhere");
	assert.equal(publishedConnection({ state: "unavailable", connections: [] }, "mini1", "anthropic"), null);
	assert.equal(publishedConnection({ state: "ready", connections: [] }, "mini1", "anthropic").managed, false);
});

test("a published quota admits as the stored one does, and never claims a trial", async () => {
	const identity = { connectionId: "max", owner: "mini1", accountDigest: GROUP, bucket: "anthropic:subscription", generation: 3 };
	const iso = (at) => new Date(at).toISOString();
	const reading = (used, extra) => ({ five_hour: { utilization: used, resets_at: iso(AT + HOUR) }, seven_day: { utilization: 5, resets_at: iso(AT + 40 * HOUR) }, extra_usage: { is_enabled: extra } });
	for (const [used, extra, later] of [[20, false, 0], [100, false, 0], [100, false, 2 * HOUR], [20, true, 0], [20, false, 10 * 60_000]]) {
		const kept = new Map();
		let at = AT;
		const quota = makeSubscriptionQuotaStore({ redis: { get: async (key) => kept.get(key) ?? null, eval: async (_s, _n, key, _old, next) => { kept.set(key, next); return 1; } }, now: () => at });
		await quota.record(identity, normalizeClaudeQuota(reading(used, extra), { observedAt: AT }));
		const said = JSON.parse(JSON.stringify(await quota.read(identity)));
		at = AT + later;
		const before = JSON.stringify([...kept]);
		const options = { modelRef: "anthropic/claude-sonnet-5-5", requireExtraUsageKnownDisabled: true };
		const real = await quota.admit(identity, { ...options, consumeTrial: false });
		const read = publishedAdmission(said, { provider: "anthropic", at, ...options });
		assert.deepEqual([read.ok, read.reason, read.until ?? null, read.status.state, read.status.fresh], [real.ok, real.reason, real.until ?? null, real.status.state, real.status.fresh], JSON.stringify([used, extra, later]));
		assert.equal(JSON.stringify([...kept]), before);
	}
	assert.equal(publishedAdmission({ state: "exhausted", until: AT + HOUR, extraUsage: { enabled: false } }, { provider: "anthropic", at: AT }).until, AT + HOUR, "a status that names no window is taken at its word");
});

test("a login a job names answers from the published status as its host's own check does (issue #1605)", async () => {
	const second = { ...CLAUDE, id: "max-two", root: "/opt/pi/two" };
	const far = { ...CLAUDE, id: "far", ownerHost: "mini2" };
	const kept = (row, state) => ({ version: 1, id: row.id, provider: row.provider, adapter: row.adapter, generation: 3, accountGroup: GROUP, state, credential: state === "connected" ? { access: "a", refresh: "r", expires: AT + 8 * HOUR } : null, registration: { hostId: GROUP }, lastRefreshAt: AT });
	const saved = { max: kept(CLAUDE, "connected"), "max-two": kept(second, "reauth-required"), codex: kept(CHATGPT, "connected") };
	const service = createAuthService({ policy: { version: 1, connections: [CLAUDE, second, far, CHATGPT], bindings: { anthropic: "max" } }, host: "mini1", now: () => AT, adapters: { [CLAUDE.adapter]: {}, [CHATGPT.adapter]: {} }, store: { read: (id) => saved[id], transaction: async (id, fn) => fn(saved[id], async () => {}) } });
	let payload;
	const redis = { set: async (_key, value) => { payload = value; }, get: async () => payload };
	await publishSubscriptionStatus(redis, "mini1", { status: async () => ({ state: "ready", partial: false, connections: await service.status() }) });
	const status = await readSubscriptionStatus(redis, ["mini1"]);
	assert.deepEqual(Object.keys(status.hosts.mini1.logins), ["max", "max-two", "far", "codex"]);
	const answers = [];
	for (const [provider, login] of [["anthropic", undefined], ["anthropic", "max"], ["anthropic", "max-two"], ["anthropic", "far"], ["anthropic", "codex"], ["anthropic", "gone"], ["anthropic", ""], ["anthropic", "__proto__"], ["openai", undefined], ["openai", "codex"], ["openrouter", undefined], ["openrouter", "max"]]) {
		const real = await service.check(provider, { login });
		const read = publishedConnection(status, "mini1", provider, { login });
		assert.deepEqual([read.ok, read.managed, read.reason ?? null, read.connectionId ?? null], [real.ok, real.managed, real.reason ?? null, real.connectionId ?? null], `${provider} ${login}`);
		answers.push(real.reason ?? real.connectionId ?? "none");
	}
	assert.deepEqual(answers, ["max", "max", "auth-reauth-required", "auth-owner-host", "auth-connection-missing", "auth-connection-missing", "auth-connection-missing", "auth-connection-missing", "none", "codex", "none", "auth-connection-missing"]);
	assert.equal(publishedConnection({ ...status, hosts: { mini1: null } }, "mini1", "anthropic", { login: "max" }), null, "a status nobody read says nothing of a login either");
});

test("what a person calls a login reaches only a reader that asks for it (issue #1605)", async () => {
	const row = { id: "max", provider: "anthropic", adapter: CLAUDE.adapter, ownerHost: "mini1", active: true, state: "connected", name: "Name-of-a-person", plan: "Plan-of-a-person", sameAccount: "same-as:two" };
	let payload;
	const redis = { set: async (_key, value) => { payload = value; }, get: async () => payload };
	await publishSubscriptionStatus(redis, "mini1", { status: async () => ({ state: "ready", partial: false, connections: [row] }) });
	assert.match(payload, /Name-of-a-person/);
	const status = await readSubscriptionStatus(redis, ["mini1"]);
	assert.doesNotMatch(JSON.stringify(status), /of-a-person/);
	assert.equal(status.connections[0].sameAccount, "same-as:two", "a reference and a closed word stay");
	const asked = await readSubscriptionStatus(redis, ["mini1"], { text: true });
	assert.deepEqual([asked.connections[0].name, asked.connections[0].plan], ["Name-of-a-person", "Plan-of-a-person"]);
});

test("GOLDEN: a host with one login a provider publishes byte for byte what it did before issue #1605, and until when it is signed in (issue #1756)", async () => {
	const row = { ...CLAUDE, quotaWindows: ["five-hour", "seven-day"] };
	const kept = { version: 1, id: "max", provider: "anthropic", adapter: CLAUDE.adapter, generation: 3, accountGroup: GROUP, state: "connected", credential: { access: "a", refresh: "r", expires: AT + 8 * HOUR }, registration: { hostId: GROUP }, lastRefreshAt: AT };
	const service = createAuthService({ policy: { version: 1, connections: [row], bindings: { anthropic: "max" } }, host: "mini1", now: () => AT, adapters: { [CLAUDE.adapter]: {} }, store: { read: () => kept, transaction: async (_id, fn) => fn(kept, async () => {}) } });
	let payload;
	await publishSubscriptionStatus({ set: async (_key, value) => { payload = value; } }, "mini1", { status: async () => ({ state: "ready", partial: false, connections: await service.status() }) });
	assert.equal(payload, `{"state":"ready","partial":false,"connections":[{"id":"max","provider":"anthropic","adapter":"pi-anthropic-oauth@0.3.11","ownerHost":"mini1","active":true,"state":"connected","compatibility":"verified","expiresAt":${AT + 8 * HOUR},"lastRefreshAt":${AT},"extraUsage":"unknown","extraUsageCreditMicros":null,"quotaWindows":["five-hour","seven-day"],"loginEnds":{"basis":"unknown","from":null,"to":null}}]}`);
	const { snapshot } = await service.prepareSnapshot("anthropic", { deadlineAt: AT + HOUR });
	assert.deepEqual(Object.keys(snapshot), ["kind", "provider", "connectionId", "adapter", "accountGroup", "signInId", "generation", "expiresAt", "deadlineAt", "bindingSignature", "env"]);
});
