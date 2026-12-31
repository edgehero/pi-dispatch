import assert from "node:assert/strict";
import { test } from "node:test";
import { makeSubscriptionRuntime, subscriptionIdentity, subscriptionRoutes, subscriptionBindingDigest } from "../src/subscription-runtime.mjs";

import { makePlanCredits } from "../src/plan-credit-runtime.mjs";
import { makeSubscriptionQuotaStore, normalizeSubscriptionQuotaError } from "../src/subscription-quota.mjs";
import { publishSubscriptionStatus, readSubscriptionStatus } from "../src/subscription-status.mjs";

const instant = 1_800_000_000_000;
const connection = { id: "claude", connectionId: "claude", provider: "anthropic", ownerHost: "owner", adapter: "pi-anthropic-oauth@0.3.6", accountGroup: "opaque-group", generation: 2 };
const job = { provider: "anthropic", model: "sonnet", models: ["anthropic/sonnet"], maxCostMicros: 500_000 };
function fixture({ row = connection, quotaResult = { ok: true }, checkResult, stageResult } = {}) {
	const calls = [];
	const auth = {
		check: async (provider) => checkResult ?? (provider === row.provider ? { ok: true, managed: true, ...row } : { ok: true, managed: false }),
		prepareSnapshot: async () => (calls.push("refresh"), { ok: true, snapshot: { ...row, expiresAt: instant + 4_000_000, deadlineAt: instant + 1_800_000, env: { ANTHROPIC_OAUTH_TOKEN: "private-access" } } }),
		validateSnapshot: async () => true,
		status: async () => [row],
	};
	const quota = { admit: async (identity, policy) => (calls.push({ identity, policy }), quotaResult), record: async (...args) => (calls.push(args), { ok: true }), read: async () => ({ state: "unknown" }) };
	const runtime = makeSubscriptionRuntime({ auth, quota, now: () => instant, lookup: (provider) => ({ api: provider === "openai" ? "openai-responses" : "anthropic-messages", baseUrl: provider === "openai" ? "https://api.openai.com/v1" : "https://api.anthropic.com" }), packageRootFor: () => stageResult ?? ({ root: "/opt/pi-global/packages/claude", digest: "a".repeat(64) }) });
	return { runtime, calls, auth };
}

test("current generation copies only the same route with exactly the existing lease", async () => {
	const { runtime, auth, calls } = fixture();
	const snapshot = { ...connection, bindingSignature: "bound", deadlineAt: instant + 20 * 60_000, renewable: true };
	let patch = { generation: 3 };
	auth.readSnapshot = async (_provider, options) => {
		assert.equal(options.deadlineAt, snapshot.deadlineAt);
		return { ok: true, snapshot: { ...snapshot, ...patch } };
	};
	assert.equal((await runtime.current(snapshot)).generation, 3);
	for (const bad of [{ generation: 2 }, { provider: "openai" }, { connectionId: "other" }, { bindingSignature: "other" }, { adapter: "other" }, { accountGroup: "other" }, { deadlineAt: snapshot.deadlineAt + 1 }, { deadlineAt: snapshot.deadlineAt - 1 }]) {
		patch = { generation: 3, ...bad };
		assert.equal(await runtime.current(snapshot), null, JSON.stringify(bad));
	}
	assert.deepEqual(calls, [], "neither quota admission nor refresh is invoked");
});
test("subscription routes include every finite model and decision role exactly once", () => {
	assert.deepEqual(subscriptionRoutes({ ...job, models: [...job.models, "openai/gpt"], watchDecisionModel: { provider: "openai", id: "gpt" }, answerDecisionModel: { provider: "other", id: "small" } }), [{ provider: "anthropic", id: "sonnet" }, { provider: "openai", id: "gpt" }, { provider: "other", id: "small" }]);
});

test("whole-pool policy inspection classifies exhausted and unavailable routes without quota, trial or refresh calls", async () => {
	for (const models of [["anthropic/sonnet", "openai/gpt"], ["openai/gpt", "anthropic/sonnet"]]) {
		const { runtime, calls } = fixture({ quotaResult: { ok: false, reason: "subscription-quota", until: instant + 100_000 } });
		assert.equal((await runtime.inspectPolicy({ models })).reason, "auth-mixed-billing");
		assert.deepEqual(calls, []);
	}
	const { runtime, calls } = fixture({ checkResult: { ok: false, managed: true, reason: "auth-store-unavailable", unavailable: true } });
	assert.equal((await runtime.inspectPolicy(job)).unavailable, true);
	assert.deepEqual(calls, []);
});

test("a random pool's inspection names each root candidate's own class, and a broken binding stays subscription (issue #968)", async () => {
	const models = ["anthropic/sonnet", "openai/gpt"];
	const pool = { models, modelSelection: { strategy: "random", candidates: models } };
	const { runtime, calls } = fixture({ quotaResult: { ok: false, reason: "subscription-quota", until: instant + 100_000 } });
	const inspected = await runtime.inspectPolicy(pool);
	assert.equal(inspected.ok, true, "a pool may mix classes: each draw bills its own, under the trigger's cap (model-selection.mjs)");
	assert.deepEqual(inspected.classes, { "anthropic/sonnet": "subscription", "openai/gpt": "api" });
	assert.equal(inspected.bindings["anthropic/sonnet"], subscriptionBindingDigest(connection));
	assert.deepEqual(calls, [], "classification reserves no quota");
	for (const failure of [{ ok: false, managed: true, reason: "auth-reauth-required" }, { ok: false, managed: true, reason: "auth-owner-host" }]) {
		const broken = fixture();
		broken.auth.check = async (provider) => provider === "anthropic" ? failure : { ok: true, managed: false };
		assert.deepEqual((await broken.runtime.inspectPolicy(pool)).classes, { "anthropic/sonnet": "subscription", "openai/gpt": "api" }, `${failure.reason} never reads as an API-key route`);
	}
});

test("random selected billing/account binding survives preparation while ordinary credential refresh remains valid", async () => {
	const { runtime, auth, calls } = fixture();
	const binding = subscriptionBindingDigest(connection);
	const selected = { ...job, modelSelection: { strategy: "random", candidates: job.models }, modelSelectionBilling: "subscription", modelSelectionBinding: binding };
	assert.equal(subscriptionBindingDigest({ ...connection, generation: connection.generation + 1 }), binding);
	assert.notEqual(subscriptionBindingDigest({ ...connection, accountGroup: "another" }), binding);
	auth.check = async (_provider, request) => { assert.equal(request.readOnly, true); return { ok: true, managed: true, ...connection }; };
	assert.equal((await runtime.inspectPolicy(selected)).bindings["anthropic/sonnet"], binding);
	auth.check = async () => ({ ok: true, managed: false });
	assert.equal((await runtime.prepare(selected)).reason, "auth-binding-changed");
	assert.deepEqual(calls, []);
	auth.check = async () => ({ ok: true, managed: true, ...connection, accountGroup: "changed" });
	assert.equal((await runtime.prepare(selected)).reason, "auth-binding-changed");
	auth.check = async () => ({ ok: true, managed: true, ...connection });
	auth.prepareSnapshot = async () => ({ ok: true, snapshot: { ...connection, accountGroup: "changed" } });
	assert.equal((await runtime.prepare(selected)).reason, "auth-binding-changed", "changed connection after quota admission cannot become the run's snapshot");
	auth.prepareSnapshot = async () => ({ ok: true, snapshot: { ...connection, generation: 3 } });
	assert.equal((await runtime.prepare(selected)).ok, true);
});

test("quota replay permission is returned only after an authoritative exhausted write succeeds for the attempt binding", async () => {
	const snapshot = { ...connection, provider: "openai", adapter: "openai-chatgpt" };
	const result = { code: 1, exitLineCode: 1, exitAuth: "verified", providerFailure: { kind: "quota-exhausted", subscriptionProvider: "openai", subscriptionCode: "usage_limit_reached" } };
	for (const written of [{ ok: true, status: { state: "exhausted", bindingValid: true } }, { ok: false, status: { state: "exhausted" } }, { ok: true, status: { state: "unknown" } }, { ok: true, status: { state: "exhausted", bindingValid: false } }]) {
		const runtime = makeSubscriptionRuntime({ now: () => instant, auth: { check: async () => ({ ok: true, managed: true, ...snapshot }) }, quota: { record: async () => written } });
		assert.equal((await runtime.observe({ provider: "openai", model: "gpt" }, result, [snapshot]))?.quotaExhausted === true, written.ok && written.status.state === "exhausted" && written.status.bindingValid !== false);
		assert.equal(await runtime.observe(job, { ...result, providerFailure: { kind: "rate-limited", subscriptionProvider: "openai" } }, [snapshot]), undefined, "generic 429 is not subscription exhaustion");
	}
	const runtime = makeSubscriptionRuntime({ now: () => instant, auth: { check: async () => ({ ok: true, managed: true, ...snapshot, accountGroup: "another-account" }) }, quota: { record: async () => assert.fail("changed binding cannot record attempt evidence") } });
	// Issue #1592: no replay permission, and no word either that the attempt's own limit is over.
	assert.deepEqual(await runtime.observe(job, result, [snapshot]), { limitStands: true });
});
test("observe says what became of a limit: confirmed, not ruled out, or a passing throttle, and never of another provider's (issue #1592)", async () => {
	const failure = (providerFailure) => ({ code: 1, exitLineCode: 1, exitAuth: "verified", providerFailure });
	const STANDS = { limitStands: true };
	// A route with a usage read: the fresh reading decides, whatever word the refusal came with.
	const read = (state, { bound = {}, answer = {} } = {}) => makeSubscriptionRuntime({
		now: () => instant,
		auth: {
			check: async () => ({ ok: true, managed: true, ...connection, ...bound }),
			status: async () => [{ ...connection, id: connection.connectionId, active: true }],
			usage: async () => ({ kind: "observation", ...connection, payload: {}, observedAt: instant, ...answer }),
		},
		quota: { invalidate: async () => ({ ok: true }), read: async () => ({ version: 1 }), record: async () => ({ ok: true, status: { state, windows: [], bindingValid: true } }) },
	});
	for (const kind of ["quota-exhausted", "rate-limited"]) {
		const refusal = failure({ kind, subscriptionProvider: "anthropic" });
		assert.deepEqual(await read("exhausted").observe(job, refusal, [connection]), { quotaExhausted: true }, kind);
		assert.equal(await read("available").observe(job, refusal, [connection]), undefined, `${kind}: room, so a passing throttle`);
		assert.deepEqual(await read("unknown").observe(job, refusal, [connection]), STANDS, `${kind}: a reading that names no state`);
		for (const patch of [{ connectionId: "other" }, { accountGroup: "other" }, { ownerHost: "other" }, { adapter: "other" }, { bindingSignature: "other" }]) assert.deepEqual(await read("available", { bound: patch }).observe(job, refusal, [connection]), STANDS, `${kind}: another ${Object.keys(patch)[0]}`);
		await assert.rejects(read("available", { answer: { kind: "unavailable", reason: "auth-usage-unavailable" } }).observe(job, refusal, [connection]), /usage unavailable/, `${kind}: a read that fails`);
	}
	// An auxiliary's confirmed limit stops a second start, and grants the root no other draw.
	assert.deepEqual(await read("exhausted").observe({ provider: "openai", model: "gpt", models: ["openai/gpt", "anthropic/sonnet"], auxiliaryModels: ["anthropic/sonnet"] }, failure({ kind: "rate-limited", subscriptionProvider: "anthropic" }), [connection]), STANDS);
	// A used-up quota that names no provider is the root's where the root runs on a connection of this attempt.
	const none = makeSubscriptionRuntime({ now: () => instant, auth: { check: async () => assert.fail("no read") }, quota: {} });
	assert.deepEqual(await none.observe(job, failure({ kind: "quota-exhausted" }), [connection]), STANDS);
	assert.equal(await none.observe({ ...job, provider: "openrouter" }, failure({ kind: "quota-exhausted" }), [connection]), undefined, "an API key's quota is no subscription's");
	assert.equal(await none.observe(job, failure({ kind: "quota-exhausted" }), []), undefined, "a job on no subscription");
	assert.equal(await none.observe(job, failure({ kind: "rate-limited" }), [connection]), undefined, "a throttle that names no connection");
	for (const kind of ["authentication", "unavailable", "context-overflow"]) assert.equal(await none.observe(job, failure({ kind }), [connection]), undefined, kind);
	// ChatGPT has no usage read: its coded refusal is recorded, and one without a code this build knows is not ruled out.
	const openai = { ...connection, provider: "openai", adapter: "openai-chatgpt" };
	const chatgpt = makeSubscriptionRuntime({ now: () => instant, auth: { check: async () => ({ ok: true, managed: true, ...openai }) }, quota: { record: async () => ({ ok: true, status: { state: "exhausted", bindingValid: true } }) } });
	const root = { provider: "openai", model: "gpt" };
	assert.deepEqual(await chatgpt.observe(root, failure({ kind: "quota-exhausted", subscriptionProvider: "openai", subscriptionCode: "usage_limit_reached" }), [openai]), { quotaExhausted: true });
	assert.deepEqual(await chatgpt.observe(root, failure({ kind: "quota-exhausted", subscriptionProvider: "openai" }), [openai]), STANDS);
});
test("candidate preview never refreshes or consumes an operator trial; selected preparation does", async () => {
	const { runtime, calls } = fixture();
	assert.equal((await runtime.check(job)).ok, true);
	assert.equal(calls[0].policy.consumeTrial, false);
	assert.equal(calls[0].policy.modelRef, "anthropic/sonnet");
	assert.equal(calls.includes("refresh"), false);
	const prepared = await runtime.prepare(job, { deadlineAt: instant + 1_800_000, attemptId: "delivery-1" });
	assert.equal(prepared.snapshots[0].env.ANTHROPIC_OAUTH_TOKEN, "private-access");
	assert.equal(calls[2].policy.consumeTrial, true);
	assert.equal(calls[2].policy.requireExtraUsageKnownDisabled, true);
	assert.deepEqual(calls[0].identity, subscriptionIdentity(connection));
});
test("weekly and unknown-reset exhaustion defer without refreshing or inference", async () => {
	for (const until of [instant + 7 * 86_400_000, null]) {
		const { runtime, calls } = fixture({ quotaResult: { ok: false, reason: "subscription-quota", until } });
		const result = await runtime.prepare(job, { deadlineAt: instant + 1_800_000 });
		assert.equal(result.wait, "subscription-quota");
		assert.equal(result.until, until ?? instant + 60_000);
		assert.equal(result.connection, "claude", "issue #1298: the wait names its connection, which the job's record carries");
		assert.equal(calls.includes("refresh"), false);
	}
});
test("an explicit binding refuses unrestricted, excluded-package and unsupported-venue jobs, and one that withholds the staged packages runs (issue #1840)", async () => {
	for (const [patch, reason] of [[{ models: null }, "auth-route-unbounded"], [{ packages: false, excludeExtensions: ["pi-anthropic-oauth"] }, "auth-adapter-disabled"], [{ backend: "openshell" }, "auth-venue-unsupported"]]) {
		const { runtime, calls } = fixture();
		assert.equal((await runtime.check({ ...job, ...patch })).reason, reason);
		assert.deepEqual(calls, []);
	}
});
test("paid overage requires an explicit positive policy ceiling and a job bound no greater than it", async () => {
	const { runtime, calls } = fixture({ row: { ...connection, extraUsageCreditMicros: 400_000 } });
	assert.equal((await runtime.check(job)).reason, "auth-credit-cap-required");
	assert.deepEqual(calls, []);
	assert.equal((await runtime.check({ ...job, maxCostMicros: 300_000 })).ok, true);
	assert.equal(calls[0].policy.maxCreditMicros, 400_000);
});
test("issue #1057: a ChatGPT connection with purchased credits is paid; its job cap is held to the credit and an exhausted window still waits", async () => {
	const chatgpt = { id: "chatgpt", connectionId: "chatgpt", provider: "openai", ownerHost: "owner", adapter: "openai-chatgpt", accountGroup: "opaque-group", generation: 2, extraUsageCreditMicros: 400_000 };
	const gpt = { provider: "openai", model: "gpt-5.5", models: ["openai/gpt-5.5"] };
	for (const maxCostMicros of [400_001, undefined, null]) {
		const { runtime, calls } = fixture({ row: chatgpt });
		assert.equal((await runtime.check({ ...gpt, maxCostMicros })).reason, "auth-credit-cap-required", String(maxCostMicros));
		assert.deepEqual(calls, [], "refused before any quota claim");
	}
	for (const maxCostMicros of [400_000, 300_000]) {
		const { runtime, calls } = fixture({ row: chatgpt });
		const checked = await runtime.check({ ...gpt, maxCostMicros });
		assert.equal(checked.ok, true, String(maxCostMicros));
		assert.equal(checked.managed[0].extraUsageCreditMicros, 400_000, "the admitted row keeps its credit for the snapshot and pickup readers");
		const { policy } = calls[0];
		assert.deepEqual([policy.allowExtraUsage, policy.maxCreditMicros, policy.requireExtraUsageKnownDisabled, policy.modelRef], [true, 400_000, false, "openai/gpt-5.5"]);
	}
	// The credit authorizes billed calls, not a pass over the quota: an exhausted window is a wait, never a throw.
	const until = instant + 3_600_000;
	const { runtime, calls } = fixture({ row: chatgpt, quotaResult: { ok: false, reason: "subscription-quota", until } });
	const waiting = await runtime.prepare({ ...gpt, maxCostMicros: 400_000 }, { deadlineAt: instant + 1_800_000, attemptId: "delivery-1" });
	assert.deepEqual([waiting.ok, waiting.wait, waiting.until], [false, "subscription-quota", until]);
	assert.equal(calls.includes("refresh"), false);
});
test("OpenAI subscription classifier roles refuse before any quota claim", async () => {
	const { runtime, calls } = fixture({ row: { ...connection, provider: "openai", adapter: "openai-chatgpt" } });
	const result = await runtime.check({ provider: "openai", model: "gpt", models: ["openai/gpt"], watchDecisionModel: { provider: "openai", id: "gpt" } });
	assert.equal(result.reason, "auth-capability-unsupported");
	assert.deepEqual(calls, []);
});
test("only authenticated matching terminal quota evidence can latch a connection", async () => {
	const openai = { ...connection, provider: "openai", adapter: "openai-chatgpt" };
	const { runtime, calls } = fixture({ row: openai });
	const result = { code: 1, exitLineCode: 1, exitAuth: "verified", providerFailure: { kind: "quota-exhausted", subscriptionCode: "usage_limit_reached", subscriptionProvider: "openai" } };
	for (const patch of [{ exitAuth: "unverified" }, { exitLineCode: 2 }, { aborted: true }, { providerFailure: { kind: "overloaded" } }]) await runtime.observe(job, { ...result, ...patch }, [openai]);
	assert.deepEqual(calls, []);
	await runtime.observe(job, result, [openai]);
	assert.equal(calls.length, 1);
	assert.equal(calls[0][1].windows[0].state, "exhausted");
	assert.equal(calls[0][1].windows[0].resetAt, null);
});


test("a known staged provider conflict refuses before quota or refresh", async () => {
	const { runtime, calls } = fixture({ stageResult: { refused: "auth-adapter-conflicting" } });
	assert.equal((await runtime.check(job)).reason, "auth-adapter-conflicting");
	assert.deepEqual(calls, []);
});

test("lifecycle diagnostics map to closed actionable run-record reasons", async () => {
	for (const [code, reason] of [["auth-credential-invalid", "auth-reauth-required"], ["auth-adapter-unpinned", "auth-adapter-unavailable"], ["auth-store-permissions", "auth-store-unavailable"]]) {
		const { runtime, calls } = fixture({ checkResult: { ok: false, managed: true, reason: code, unavailable: false } });
		assert.equal((await runtime.check(job)).reason, reason);
		assert.deepEqual(calls, []);
	}
});
test("issue #888, part 3: a running job's snapshot is extended for the same connection and binding only, with no quota admission", async () => {
	const { runtime, calls, auth } = fixture();
	const started = (await runtime.prepare(job, { deadlineAt: instant + 1_800_000, attemptId: "delivery-1" })).snapshots[0];
	const admissions = calls.filter((c) => typeof c === "object" && c?.policy).length;
	auth.prepareSnapshot = async (provider, { deadlineAt }) => (calls.push("extend"), { ok: true, snapshot: { ...connection, generation: 3, expiresAt: deadlineAt + 3_600_000, deadlineAt, env: { ANTHROPIC_OAUTH_TOKEN: "renewed-access" } } });
	const extended = await runtime.extend(started, { deadlineAt: instant + 3_600_000 });
	assert.equal(extended.deadlineAt, instant + 3_600_000);
	assert.equal(extended.env.ANTHROPIC_OAUTH_TOKEN, "renewed-access");
	assert.equal(extended.connectionId, started.connectionId);
	assert.equal(calls.filter((c) => typeof c === "object" && c?.policy).length, admissions, "no second quota admission or trial");
	// Another connection, another account group or a refused preparation: nothing is handed to the job.
	for (const swap of [{ connectionId: "other" }, { accountGroup: "another-group" }, { adapter: "@gotgenes/pi-anthropic-auth@3.4.3" }]) {
		auth.prepareSnapshot = async (provider, { deadlineAt }) => ({ ok: true, snapshot: { ...connection, ...swap, deadlineAt, env: { ANTHROPIC_OAUTH_TOKEN: "x" } } });
		assert.equal(await runtime.extend(started, { deadlineAt: instant + 3_600_000 }), null, JSON.stringify(swap));
	}
	auth.prepareSnapshot = async () => ({ ok: false, reason: "auth-reauth-required" });
	assert.equal(await runtime.extend(started, { deadlineAt: instant + 3_600_000 }), null);
});

test("each finite subscription route carries its exact physical model into quota admission", async () => {
	const { runtime, calls } = fixture();
	const models = ["anthropic/claude-opus-5-5", "anthropic/claude-fable-5-2"];
	assert.equal((await runtime.check({ ...job, model: "claude-opus-5-5", models })).ok, true);
	assert.deepEqual(calls.filter(call => call.policy).map(call => call.policy.modelRef), models);
});

test("explicit auxiliary routes admit paid panel models while root candidates retain their billing boundary", async () => {
	const { runtime, calls } = fixture();
	const panel = { ...job, models: [...job.models, "openrouter/frontier"], auxiliaryModels: ["openrouter/frontier"] };
	assert.equal((await runtime.inspectPolicy(panel)).ok, true);
	assert.deepEqual(calls, [], "policy inspection never reserves quota");
	assert.equal((await runtime.check(panel)).ok, true);
	assert.equal((await runtime.check(panel)).rootManaged, true);
	assert.equal((await runtime.check({ ...panel, auxiliaryModels: undefined })).reason, "auth-mixed-billing");
	// Issue #968: a random pool may mix classes, and an auxiliary listing does not hide a root candidate's own class. The
	// pool is inspected before its draw, with no provider or model yet, as the selection asks.
	const pooled = await runtime.inspectPolicy({ ...panel, provider: undefined, model: undefined, modelSelection: { strategy: "random", candidates: panel.models } });
	assert.equal(pooled.ok, true);
	assert.equal(pooled.classes["openrouter/frontier"], "api", "an auxiliary grant cannot make a paid root candidate a subscription route");
	assert.equal(pooled.classes["anthropic/sonnet"], "subscription");
});

test("after a random draw only the drawn ref is a root: an undrawn candidate listed as auxiliary neither mixes nor pins the attempt (issue #968)", async () => {
	const candidates = ["anthropic/sonnet", "openrouter/frontier"];
	const base = { models: candidates, auxiliaryModels: candidates, modelSelection: { strategy: "random", candidates }, maxCostMicros: 500_000 };
	const binding = subscriptionBindingDigest(connection);
	const drawnSubscription = await fixture().runtime.check({ ...base, provider: "anthropic", model: "sonnet", modelSelectionBilling: "subscription", modelSelectionBinding: binding });
	assert.equal(drawnSubscription.ok, true, "the undrawn API-key candidate is an auxiliary route of this attempt");
	assert.equal(drawnSubscription.rootManaged, true);
	assert.equal(drawnSubscription.binding, binding);
	const drawnApi = await fixture().runtime.check({ ...base, provider: "openrouter", model: "frontier", modelSelectionBilling: "api", modelSelectionBinding: null });
	assert.equal(drawnApi.ok, true, "the undrawn subscription candidate is an auxiliary route of this attempt");
	assert.equal(drawnApi.rootManaged, false);
	assert.equal(drawnApi.binding, null);
	// The drawn root's own class is still pinned: an API-key draw whose provider was bound since refuses.
	const rebound = fixture({ row: { ...connection, provider: "openai", adapter: "openai-chatgpt" } });
	const gpt = ["openai/gpt", "anthropic/sonnet"];
	assert.equal((await rebound.runtime.check({ models: gpt, auxiliaryModels: ["anthropic/sonnet"], modelSelection: { strategy: "random", candidates: gpt }, maxCostMicros: 500_000, provider: "openai", model: "gpt", modelSelectionBilling: "api", modelSelectionBinding: null })).reason, "auth-binding-changed");
});

test("auxiliary authority requires a finite exact allowlist and positive explicit cap before auth or quota", async () => {
	const { runtime, auth, calls } = fixture();
	auth.check = async () => assert.fail("invalid authority reaches no credential store");
	for (const patch of [{ models: ["anthropic/*"] }, { auxiliaryModels: ["openrouter/unlisted"] }, { maxCostMicros: null }, { maxCostMicros: 0 }]) {
		const panel = { ...job, models: [...job.models, "openrouter/frontier"], auxiliaryModels: ["openrouter/frontier"], ...patch };
		assert.equal((await runtime.inspectPolicy(panel)).reason, "auth-route-unbounded");
		assert.equal((await runtime.check(panel)).reason, "auth-route-unbounded");
	}
	assert.deepEqual(calls, []);
});

test("selected root identity does not reject a separately bound subscription auxiliary", async () => {
	const { runtime, auth } = fixture();
	const other = { ...connection, id: "gpt", connectionId: "gpt", provider: "openai", adapter: "openai-chatgpt", accountGroup: "other-account" };
	auth.check = async (provider) => ({ ok: true, managed: true, ...(provider === "openai" ? other : connection) });
	auth.prepareSnapshot = async (provider) => ({ ok: true, snapshot: provider === "openai" ? other : connection });
	const panel = { ...job, models: [...job.models, "openai/gpt"], auxiliaryModels: ["anthropic/sonnet", "openai/gpt"], modelSelection: { strategy: "random", candidates: job.models }, modelSelectionBilling: "subscription", modelSelectionBinding: subscriptionBindingDigest(connection) };
	const checked = await runtime.check(panel);
	assert.equal(checked.ok, true);
	assert.equal(checked.binding, subscriptionBindingDigest(connection));
	assert.deepEqual((await runtime.prepare(panel)).snapshots.map(row => row.provider), ["anthropic", "openai"]);
});

test("API roots stay API when an auxiliary subscription is unavailable or exhausted", async () => {
	const panel = { provider: "openrouter", model: "frontier", models: ["openrouter/frontier", "anthropic/sonnet"], auxiliaryModels: ["anthropic/sonnet"], maxCostMicros: 500_000, modelSelectionBilling: "api" };
	for (const failure of [{ ok: false, managed: true, reason: "auth-reauth-required" }, { ok: false, managed: true, reason: "auth-owner-host" }]) {
		const { runtime, auth } = fixture();
		auth.check = async provider => provider === "openrouter" ? { ok: true, managed: false } : failure;
		const result = await runtime.check(panel);
		assert.equal(result.rootManaged, false);
		assert.equal(result.ok, false);
		assert.notEqual(result.reason, "auth-binding-changed");
	}
	const { runtime } = fixture({ quotaResult: { ok: false, reason: "subscription-quota", status: { state: "exhausted" } } });
	const result = await runtime.check(panel);
	assert.equal(result.rootManaged, false);
	assert.equal(result.wait, "subscription-quota");
	assert.equal(result.auxiliary, true);
});


test("two models on one subscription consume one trial for the same durable attempt", async () => {
	const rows = new Map();
	let writes = 0;
	const redis = { get: async key => rows.get(key) ?? null, eval: async (_script, _count, key, before, after) => {
		if ((rows.get(key) ?? "") !== before) return 0;
		rows.set(key, after); writes++; return 1;
	} };
	const quota = makeSubscriptionQuotaStore({ redis, now: () => instant });
	const native = { ...connection, provider: "openai", adapter: "openai-chatgpt", accountGroup: "12345678-1234-1234-1234-123456789abc" };
	const identity = subscriptionIdentity(native);
	await quota.record(identity, normalizeSubscriptionQuotaError({ provider: "openai", code: "usage_limit_reached", status: 429 }, { observedAt: instant }));
	assert.equal((await quota.grantOneTrial(identity, { actorKind: "person", expectedVersion: 1 })).ok, true);
	const runtime = makeSubscriptionRuntime({ now: () => instant, quota, auth: { check: async () => ({ ok: true, managed: true, ...native }), prepareSnapshot: async () => ({ ok: true, snapshot: native }) }, lookup: () => ({ api: "openai-responses", baseUrl: "https://api.openai.com/v1" }) });
	const panel = { provider: "openai", model: "sol", models: ["openai/sol", "openai/astra"], auxiliaryModels: ["openai/astra"], maxCostMicros: 500_000 };
	const before = writes;
	const prepared = await runtime.prepare(panel, { attemptId: "durable-attempt" });
	assert.equal(prepared.ok, true);
	assert.equal(prepared.snapshots.length, 1);
	assert.equal(writes - before, 1, "the shared subscription trial is consumed only once");
	assert.equal((await runtime.check(panel, { attemptId: "another-attempt", consumeTrial: true })).wait, "subscription-quota");
});


test("auxiliary snapshots stay on the independently admitted binding across preparation races", async () => {
	const { runtime, auth } = fixture();
	const other = { ...connection, id: "gpt", connectionId: "gpt", provider: "openai", adapter: "openai-chatgpt", accountGroup: "other-account" };
	auth.check = async provider => ({ ok: true, managed: true, ...(provider === "openai" ? other : connection) });
	const panel = { ...job, models: [...job.models, "openai/gpt"], auxiliaryModels: ["openai/gpt"] };
	for (const change of [{ connectionId: "new-connection" }, { accountGroup: "new-account" }, { adapter: "another-adapter" }, { bindingSignature: "changed-policy" }]) {
		auth.prepareSnapshot = async provider => ({ ok: true, snapshot: provider === "openai" ? { ...other, ...change } : connection });
		assert.equal((await runtime.prepare(panel)).reason, "auth-binding-changed");
	}
	auth.prepareSnapshot = async provider => ({ ok: true, snapshot: { ...(provider === "openai" ? other : connection), generation: 3 } });
	assert.equal((await runtime.prepare(panel)).ok, true, "refreshing the same admitted connection remains valid");
});

// Issue #1252: the connection check refuses a model a ChatGPT sign-in does not offer, and the runtime passes that on as
// the record's refusal before any quota, trial or refresh, through the real connection service.
test("a model a ChatGPT sign-in does not offer is refused before quota, trial or refresh, as auth-model-not-offered (#1252)", async () => {
	const { createAuthService } = await import("../src/auth-connections.mjs");
	const { createAuthStore } = await import("../src/auth-store.mjs");
	const { tempDir } = await import("./helpers/temp-dir.mjs");
	const { join } = await import("node:path");
	const policy = { version: 1, connections: [{ id: "chatgpt", provider: "openai", adapter: "openai-chatgpt", ownerHost: "host-a" }], bindings: { openai: "chatgpt" } };
	const store = createAuthStore({ dir: join(tempDir("subscription-not-offered-"), "private") });
	const auth = createAuthService({ policy, host: "host-a", now: () => instant, store, adapters: { "openai-chatgpt": { async login() { return { access: "a-secret", refresh: "r-secret", expires: instant + 3_600_000 }; }, async refresh() { throw new Error("no refresh"); }, async validate() {} } } });
	await auth.login("chatgpt");
	const calls = [];
	const quota = { admit: async () => (calls.push("admit"), { ok: true }), record: async () => (calls.push("record"), { ok: true }), read: async () => ({ state: "unknown" }) };
	const runtime = makeSubscriptionRuntime({ auth, quota, now: () => instant, lookup: () => ({ api: "openai-responses", baseUrl: "https://api.openai.com/v1" }) });
	const refused = await runtime.check({ provider: "openai", model: "gpt-5.4-mini", models: ["openai/gpt-5.4-mini"], maxCostMicros: 500_000 });
	assert.deepEqual([refused.ok, refused.managed, refused.reason], [false, true, "auth-model-not-offered"]);
	assert.equal((await runtime.prepare({ provider: "openai", model: "gpt-5.4-mini", models: ["openai/gpt-5.4-mini"], maxCostMicros: 500_000 }, { deadlineAt: instant + 1_800_000 })).reason, "auth-model-not-offered");
	assert.deepEqual(calls, [], "no quota read, no trial, no refresh");
	// A listed model it does not offer refuses the job as the main one does: the job could call it.
	assert.equal((await runtime.check({ provider: "openai", model: "gpt-5.6-luna", models: ["openai/gpt-5.6-luna", "openai/gpt-5.4-mini"], maxCostMicros: 500_000 })).reason, "auth-model-not-offered");
	assert.equal((await runtime.check({ provider: "openai", model: "gpt-5.6-luna", models: ["openai/gpt-5.6-luna"], maxCostMicros: 500_000 })).ok, true);
});

test("a job on the Google AI Ultra plan that sets a subscription allowance is admitted and leased as a priced route's is: the runner counts its calls at the Gemini API list price (#1397)", async () => {
	const google = { id: "ultra", connectionId: "ultra", provider: "google-ai-ultra", ownerHost: "owner", adapter: "google-ai-ultra", accountGroup: "opaque-group", generation: 1, quotaWindows: [], bindingSignature: "bound", extraUsageCreditMicros: null };
	const googleJob = { provider: "google-ai-ultra", model: "gemini-4-hydrogen", models: ["google-ai-ultra/gemini-4-hydrogen"] };
	const lookup = () => ({ api: "google-interactions", baseUrl: "https://generativelanguage.googleapis.com/v1beta" });
	const world = () => {
		const calls = [];
		const auth = { check: async (provider) => (provider === "google-ai-ultra" ? { ok: true, managed: true, ...google } : { ok: true, managed: false }), prepareSnapshot: async () => (calls.push("lease"), { ok: true, snapshot: { ...google, expiresAt: instant + 3_600_000, deadlineAt: instant + 1_800_000, env: { PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN: "ya29.private-access" } } }) };
		const quota = { admit: async () => (calls.push("quota"), { ok: true }), read: async () => ({ state: "unknown" }) };
		return { runtime: makeSubscriptionRuntime({ auth, quota, now: () => instant, lookup }), calls };
	};
	// The allowance a trigger sets, 0 included, and none at all: each is admitted, leased and notional, so the runner
	// admits the plan's calls without a charge and counts them against the allowance at the twin's price.
	for (const allowance of [5_000_000, 0, undefined]) {
		const { runtime, calls } = world();
		const asked = allowance === undefined ? googleJob : { ...googleJob, maxSubscriptionMicros: allowance };
		assert.equal((await runtime.check(asked)).ok, true, String(allowance));
		const prepared = await runtime.prepare(asked, { deadlineAt: instant + 1_800_000 });
		assert.equal(prepared.ok, true, JSON.stringify(prepared));
		assert.deepEqual(prepared.snapshots.map((snapshot) => [snapshot.provider, snapshot.notional]), [["google-ai-ultra", true]], "a plan with no extra usage is notional");
		assert.deepEqual(calls, ["quota", "quota", "quota", "lease"], "the check's admission, then the lease's two, as for any notional route");
	}
	// A resident's request carries its day hold as a cost cap, which its runner also gets as the allowance.
	assert.equal((await world().runtime.check({ kind: "resident", ...googleJob, maxCostMicros: 2_000_000 })).ok, true);
	// A route counted at its own models' prices keeps the allowance (issue #1008).
	const { runtime: claude } = fixture();
	assert.equal((await claude.check({ ...job, maxSubscriptionMicros: 5_000_000 })).ok, true);
});

test("issue #1606: a machine says that a login has no credit, and says nothing where it cannot tell or where it is not its to say", async () => {
	const rows = [{ ...connection, id: "with", connectionId: "with" }, { ...connection, id: "none", connectionId: "none" }, { ...connection, id: "unread", connectionId: "unread" }, { ...connection, id: "google", connectionId: "google", provider: "google-ai-ultra" }, { ...connection, id: "far", connectionId: "far", state: "other-host" }];
	const said = { usedBy: "every", renews: "monthly", amount: 1_000_000, key: "ok", spent: 0, reserved: 0, left: 1_000_000, before: 0, sure: null, start: 1, end: 2, closed: null, opens: null, counted: null };
	const settings = { with: said, none: null };
	const credits = makePlanCredits({ creditOf: async (id) => { if (!Object.hasOwn(settings, id)) throw new Error("the file could not be read"); return settings[id] === null ? null : { usd: 1, renews: "monthly", nextBilling: "2027-01-10", key: "PI_PLAN_CREDIT_KEY_A", usedBy: "every", confirmsNoPaidCredits: true }; }, counter: { read: async () => said }, keys: { read: () => ({ state: "ok", value: "x" }) }, priced: () => true });
	const auth = { status: async () => rows, check: async () => ({ ok: true, managed: false }) };
	const publish = async (more) => { let raw; const store = { set: async (_key, value) => { raw = value; }, get: async () => raw }; await publishSubscriptionStatus(store, "owner", makeSubscriptionRuntime({ auth, quota: { read: async () => ({ state: "unknown" }) }, now: () => instant, ...more })); return Object.fromEntries((await readSubscriptionStatus(store, ["owner"])).connections.map((row) => [row.id, row.credit])); };
	assert.deepEqual(await publish({ credits }), { with: { ...said, counted: null }, none: null, unread: undefined, google: undefined, far: undefined });
	assert.deepEqual(await publish({}), { with: undefined, none: undefined, unread: undefined, google: undefined, far: undefined }, "a machine that counts none");
});
