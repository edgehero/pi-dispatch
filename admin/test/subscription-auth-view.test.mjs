import { COMMUNITY_AUTH_ADAPTERS } from "../../worker/src/community-auth-patches.mjs";
import { SUBSCRIPTION_QUOTA_LIMITS } from "../../worker/src/subscription-quota.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { subscriptionAuthView, readSubscriptionAuthView, subscriptionAuthForAgent, notionalBoundProviders, SUBSCRIPTION_ADAPTERS, SUBSCRIPTION_VIEW_LIMITS } from "../src/subscription-auth-view.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { consoleSubscriptionFixture } from "./helpers/subscription-auth-fixture.mjs";

const NOW = Date.UTC(2026, 9, 31, 12);

test("subscription projection retains only closed safe facts, including in model context", () => {
  const raw = consoleSubscriptionFixture(NOW);
  const row = raw.connections[0];
  Object.assign(row, { token: "access-secret-sentinel", refresh: "refresh-secret-sentinel", email: "private@example.test", accountGroup: "opaque-account-sentinel", path: "/private/auth-sentinel", error: "provider prose sentinel" });
  row.quota.windows[0].label = "private window sentinel";
  row.quota.extraUsage.email = "extra-private@example.test";
  raw.secret = "top-level sentinel";
  const safe = subscriptionAuthView(raw, { now: NOW });
  assert.equal(safe.connections[0].quota.windows[0].usedPercent, 100);
  assert.equal(safe.connections[0].quota.windows[1].usedPercent, 42);
  for (const value of [safe, subscriptionAuthForAgent(raw)]) {
    assert.doesNotMatch(JSON.stringify(value), /sentinel|private@|extra-private@/);
    assert.equal(value.connections[0].adapter, "pi-anthropic-oauth@0.3.6");
  }
});

test("missing metadata stays unknown, zero is observed zero and freshness expires under the injected clock", () => {
  const missing = subscriptionAuthView(null, { now: NOW });
  assert.equal(missing.state, "unknown"); assert.equal(missing.connections.length, 0);
  const base = consoleSubscriptionFixture(NOW, v => { const r = v.connections[0]; delete r.compatibility; r.quota.state = "available"; r.quota.windows[0].usedPercent = 0; });
  assert.equal(base.connections[0].compatibility, "unknown");
  assert.equal(base.connections[0].quota.windows[0].usedPercent, 0);
  assert.equal(subscriptionAuthView(base, { now: NOW + 300_001 }).connections[0].quota.fresh, false);
  const unknown = consoleSubscriptionFixture(NOW, v => { v.connections[0].quota = null; });
  assert.deepEqual(unknown.connections[0].quota.windows.map(w => [w.window, w.usedPercent, w.resetAt]), [["five-hour", null, null], ["seven-day", null, null]]);
});

test("access expiry retains refreshable credential state, and pin recognition cannot claim compatibility", () => {
  const expired = consoleSubscriptionFixture(NOW, v => { v.connections[0].expiresAt = NOW; });
  assert.equal(expired.connections[0].state, "connected");
  assert.equal(expired.connections[0].expired, true);
  const unknown = consoleSubscriptionFixture(NOW, v => { v.connections[0].adapter = "pi-anthropic-oauth@latest"; });
  assert.equal(unknown.connections[0].adapter, null); assert.equal(unknown.connections[0].compatibility, "unavailable");
  const wrongProvider = consoleSubscriptionFixture(NOW, v => { v.connections[0].provider = "openai"; });
  assert.equal(wrongProvider.connections[0].compatibility, "unavailable");
  assert.deepEqual(Object.keys(SUBSCRIPTION_ADAPTERS), ["openai-chatgpt", "pi-anthropic-oauth@0.3.6", "pi-anthropic-oauth@0.3.11", "@gotgenes/pi-anthropic-auth@3.4.3", "google-ai-ultra"]);
});

test("published snapshot and optional reader seam are read-only, and unavailable reads retain unknown", async () => {
  const safe = consoleSubscriptionFixture(NOW); let calls = 0;
  const read = await readSubscriptionAuthView({ snapshot: {}, now: NOW, read: async () => { calls++; return safe; } });
  assert.equal(calls, 1); assert.deepEqual(read, safe);
  assert.deepEqual(await readSubscriptionAuthView({ snapshot: { subscriptionAuth: safe }, now: NOW }), safe);
  const unavailable = await readSubscriptionAuthView({ now: NOW, read: async () => { throw Error("secret diagnostic sentinel"); } });
  assert.equal(unavailable.state, "unknown"); assert.doesNotMatch(JSON.stringify(unavailable), /sentinel/);
});

test("invalid date, percentage, identifiers and provider text cannot become safe status", () => {
  const safe = consoleSubscriptionFixture(NOW, v => {
    const r = v.connections[0]; r.state = "secret-state"; r.ownerHost = "email@example.test"; r.expiresAt = Infinity;
    r.quota.observedAt = NOW + 1; r.quota.windows[0].usedPercent = -1; r.quota.windows[1].resetAt = NaN;
    v.connections.push({ id: "email@example.test" });
  });
  assert.equal(safe.connections.length, 1); assert.equal(safe.connections[0].ownerHost, null);
  assert.equal(safe.connections[0].state, "unknown"); assert.equal(safe.connections[0].expiresAt, null);
  assert.equal(safe.connections[0].quota.fresh, false); assert.equal(safe.connections[0].quota.windows[0].usedPercent, null);
});

test("display adapter pins and quota bounds are bolted to the authoritative worker contracts", () => {
  assert.deepEqual(SUBSCRIPTION_ADAPTERS, Object.fromEntries(Object.entries(COMMUNITY_AUTH_ADAPTERS).map(([id, row]) => [id, { provider: row.provider, package: row.package ?? null, version: row.version ?? null, community: row.community, usage: row.usage }])));
  assert.equal(SUBSCRIPTION_VIEW_LIMITS.freshMs, SUBSCRIPTION_QUOTA_LIMITS.freshMs);
  assert.equal(SUBSCRIPTION_VIEW_LIMITS.windows, SUBSCRIPTION_QUOTA_LIMITS.windows);
});

test("fleet display truncation and malformed rows explicitly retain partial coverage", () => {
  const base = consoleSubscriptionFixture(NOW).connections[0];
  const many = subscriptionAuthView({ state: "ready", partial: false, connections: Array.from({ length: 129 }, (_, n) => ({ ...base, id: `account-${n}` })) }, { now: NOW });
  assert.equal(many.connections.length, 128); assert.equal(many.partial, true); assert.equal(many.truncated, true);
  assert.equal(subscriptionAuthForAgent(many).truncated, true);
  const invalid = subscriptionAuthView({ state: "ready", partial: false, connections: [{ id: "bad@example.test" }] }, { now: NOW });
  assert.equal(invalid.partial, true);
});

test("monitoring preferences survive safe machine projection and malformed choices never hide evidence", () => {
  for (const quotaWindows of [[], ["five-hour"], ["seven-day"], ["five-hour", "seven-day"]]) {
    const value = consoleSubscriptionFixture(NOW, v => { v.connections[0].quotaWindows = quotaWindows; });
    assert.deepEqual(value.connections[0].quotaWindows, quotaWindows);
    assert.deepEqual(subscriptionAuthForAgent(value).connections[0].quotaWindows, quotaWindows);
    assert.equal(value.connections[0].quota.windows.length, 2, "the machine view retains the full observed evidence");
  }
  for (const quotaWindows of [undefined, null, "five-hour", ["private-window-sentinel"], ["five-hour", "five-hour"]]) {
    const value = consoleSubscriptionFixture(NOW, v => { v.connections[0].quotaWindows = quotaWindows; });
    assert.equal(value.connections[0].quotaWindows, null);
    assert.doesNotMatch(JSON.stringify(value), /private-window-sentinel/);
  }
});

test("issue #1008: notionalBoundProviders names each provider bound to a connection with no paid extra usage, and nothing for a doubt", () => {
  const row = (over) => ({ id: "c1", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini2", active: true, state: "connected", extraUsageCreditMicros: null, ...over });
  const providers = (connections) => [...notionalBoundProviders({ state: "ready", partial: false, connections }, { now: 1 })];
  assert.deepEqual(providers([row({}), row({ id: "c2", provider: "openai", adapter: "openai-chatgpt", state: "reauth-required" })]), ["anthropic", "openai"], "a bound provider never falls back to a key, whatever its state");
  assert.deepEqual(providers([row({ extraUsageCreditMicros: 0 })]), ["anthropic"], "a credit of 0 is none, the worker's rule");
  assert.deepEqual(providers([row({ extraUsageCreditMicros: 5_000_000 })]), [], "paid overage: its calls may be billed");
  assert.deepEqual(providers([row({ active: false })]), [], "not bound");
  assert.deepEqual(providers([row({ provider: "radius" })]), [], "a provider no connection can bind");
  assert.deepEqual([...notionalBoundProviders(null, { now: 1 })], []);
  assert.deepEqual([...notionalBoundProviders({ connections: [row({})] }, { now: -1 })], [], "a status that cannot be read names none");
});

test("an agent's copy has no word of how full a plan is or what ran on it, in the logins and in the snapshot (issue #1746)", () => {
  const raw = consoleSubscriptionFixture(NOW), own = raw.connections[0];
  const use = { provider: "anthropic", reading: { observedAt: NOW - 60_000, windows: [{ window: "seven-day", scope: "scoped", name: "Fable only", usedPercent: 73.5, resetAt: NOW + 3_600_000, state: "available" }], models: [] }, failedAt: null, full: null, runs7d: 7131, runsToday: 41, workedAt: NOW - 1000 };
  const status = { ...raw, uses: { [own.ownerHost]: { [own.id]: use }, "mini-off": { "claude-off": use } } }, view = subscriptionAuthView(status, { now: NOW });
  assert.equal(view.connections.find((row) => row.id === own.id).use.runs7d, 7131, "a person's has it"); assert.equal(view.away.length, 1);
  for (const [what, copy] of [["the logins", subscriptionAuthForAgent(view)], ["the snapshot", agentReadProjection({ subscriptionAuth: status }, "snapshot").subscriptionAuth], ["the snapshot of a view", agentReadProjection({ subscriptionAuth: view }, "snapshot").subscriptionAuth]]) {
    assert.ok(copy.connections.some((row) => row.id === own.id), `${what}: the login itself stays`);
    assert.doesNotMatch(JSON.stringify(copy), /"use"|"uses"|"away"|runs7d|7131|73\.5|Fable only|claude-off/, what);
  }
});
