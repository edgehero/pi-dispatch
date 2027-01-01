import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { FAILURE_KINDS, MAX_RESET_MS, PROVIDER_REFUSALS as RUNNER_REFUSALS, SUBSCRIPTION_QUOTA_CODES as RUNNER_QUOTA_CODES } from "../../image/runner/src/provider-failure.mjs";
import { PROVIDER_FAILURE_KINDS, PROVIDER_REFUSALS, SUBSCRIPTION_QUOTA_CODES, providerFailureOf } from "../src/model-failover-protocol.mjs";
import { SUBSCRIPTION_QUOTA_CODES as STORE_QUOTA_CODES } from "../src/subscription-quota.mjs";
import { modelAttemptIdOf } from "../src/model-attempts.mjs";
import { authError } from "../src/auth-store.mjs";
import { test } from "node:test";
import { failoverListUsable } from "../src/model-ref.mjs";
import { FAILOVER_PRICED_APIS, MODEL_COOLDOWN_MAX_MS, checkFailoverCandidate, failoverEgressRequired, failoverModelView, markModelCooldown, modelAttemptKey, modelCooldownKey, readModelAttempt, readModelCooldown, readModelCooldowns, selectFailoverJob, writeModelAttempt } from "../src/model-failover.mjs";
import { makeProcessor } from "../src/index.mjs";
import { InfraRetry } from "../src/processor.mjs";
import { parseExitProviderFailure, parseExitReplaySafe, parseExitToolsStarted, buildRecord, makeLogSink } from "../src/run-history.mjs";
import { modelDollarRows, parseScopedLimits, makeInFlight } from "../src/scoped-limits.mjs";
import { dayKey } from "../src/budget.mjs";
import { makeCollectChain } from "../src/outbox.mjs";

const NOW = Date.parse("2026-10-28T12:00:00Z");
const primary = "openai/primary";
const fallback = "anthropic/fallback";
const job = () => ({ kind: "github", repo: "org/repo", provider: "openai", model: "primary", models: [primary, fallback], fallbackModels: [fallback], maxCostMicros: 100 });
function fakeRedis() {
	const store = new Map();
	const writes = [];
	return {
		store, writes,
		get: async (key) => store.get(key) ?? null,
		hgetall: async () => ({}),
		set: async (key, value, ...args) => { writes.push({ key, value, args }); store.set(key, value); return "OK"; },
		incr: async (key) => { const n = Number(store.get(key) ?? 0) + 1; store.set(key, String(n)); return n; },
		decr: async (key) => { const n = Number(store.get(key) ?? 0) - 1; store.set(key, String(n)); return n; },
		expire: async () => 1,
		eval: async (_script, _count, key, until, value, ttl) => {
			const old = JSON.parse(store.get(key) ?? "null");
			if (old?.until > Number(until)) return 0;
			writes.push({ key, value, ttl }); store.set(key, value); return 1;
		},
	};
}
const select = (redis, overrides = {}) => selectFailoverJob(job(), { redis, id: "queue:j", now: () => NOW, checkCandidate: async () => null, ...overrides });

test("the worker's eligibility APIs equal the runner's pinned cost-bound APIs", () => {
	const source = readFileSync(new URL("../../image/runner/src/usage-meter.mjs", import.meta.url), "utf8");
	const body = source.match(/export const PRICED_APIS = Object\.freeze\(\[([\s\S]*?)\]\)/)[1];
	assert.deepEqual(FAILOVER_PRICED_APIS, [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
	assert.deepEqual(PROVIDER_FAILURE_KINDS, FAILURE_KINDS, "the signed wire vocabulary has one closed meaning");
	assert.deepEqual(PROVIDER_REFUSALS, RUNNER_REFUSALS, "issue #1606: and so are the words of a certain refusal");
	assert.deepEqual(SUBSCRIPTION_QUOTA_CODES, RUNNER_QUOTA_CODES, "the quota codes the runner signs are the ones the wire accepts");
	assert.equal(STORE_QUOTA_CODES, SUBSCRIPTION_QUOTA_CODES, "and the ones the quota store records, one list");
	assert.equal(MODEL_COOLDOWN_MAX_MS, MAX_RESET_MS, "worker TTL and measured runner reset use the same bound");
});

test("overlay token defaults agree with the pinned composer, and explicit default OpenShell requires egress", async () => {
	const entry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
	const source = readFileSync(join(dirname(entry), "core/provider-composer.js"), "utf8");
	const contextWindow = Number(source.match(/contextWindow: definition\.contextWindow \?\? (\d+)/)[1]);
	const maxTokens = Number(source.match(/maxTokens: definition\.maxTokens \?\? (\d+)/)[1]);
	const models = { providers: { custom: { api: "openai-completions", baseUrl: "https://custom.example/v1", models: [{ id: "m" }] } } };
	const view = failoverModelView("custom/m", { models });
	assert.equal(view.contextWindow, contextWindow);
	assert.equal(view.maxTokens, maxTokens);
	assert.equal(failoverEgressRequired({}, { defaultBackend: "openshell", egress: false }), true);
	assert.equal(failoverEgressRequired({}, { defaultBackend: "openshell-bind", egress: false }), true);
	assert.equal(failoverEgressRequired({ backend: "local" }, { defaultBackend: "openshell", egress: false }), false);
	assert.equal(failoverEgressRequired({}, { defaultBackend: "local", egress: true }), true);
});

test("cooldowns cap resets, keep the longest concurrent reset, expire by the injected clock and expose only closed facts", async () => {
	const redis = fakeRedis();
	await markModelCooldown(redis, primary, { kind: "quota-exhausted", resetAt: NOW + 90 * MODEL_COOLDOWN_MAX_MS, secret: "never" }, { now: () => NOW });
	await markModelCooldown(redis, primary, { kind: "overloaded", resetAt: NOW + 10_000 }, { now: () => NOW });
	assert.deepEqual(await readModelCooldown(redis, primary, { now: () => NOW }), { ref: primary, kind: "quota-exhausted", until: NOW + MODEL_COOLDOWN_MAX_MS });
	assert.equal(redis.writes[0].ttl, MODEL_COOLDOWN_MAX_MS);
	assert.deepEqual(await readModelCooldowns(redis, [primary, primary, fallback], { now: () => NOW }), [{ ref: primary, kind: "quota-exhausted", until: NOW + MODEL_COOLDOWN_MAX_MS }]);
	assert.equal(await readModelCooldown(redis, primary, { now: () => NOW + MODEL_COOLDOWN_MAX_MS }), null);
	assert.equal(await markModelCooldown(redis, primary, { kind: "context-overflow" }, { now: () => NOW }), null);
	assert.ok(!JSON.stringify(redis.writes).includes("never"));
	redis.store.set(modelCooldownKey(primary), "broken");
	await assert.rejects(() => readModelCooldown(redis, primary, { now: () => NOW }), /invalid model cooldown/);
	for (const row of [{ kind: "context-overflow", until: NOW + 1000 }, { kind: "rate-limited", until: Number.MAX_SAFE_INTEGER }]) {
		redis.store.set(modelCooldownKey(primary), JSON.stringify(row));
		await assert.rejects(() => readModelCooldown(redis, primary, { now: () => NOW }), /invalid model cooldown/);
	}
});

test("selection keeps the reviewed ceiling intact, chooses ordered singleton executable models and records why", async () => {
	const redis = fakeRedis();
	const seen = [];
	const picked = await select(redis, { checkCandidate: async (candidate) => { seen.push(candidate.models); return null; } });
	assert.deepEqual(picked.job.models, [primary]);
	assert.equal(picked.job.modelWhy, "primary");
	await markModelCooldown(redis, primary, { kind: "rate-limited", resetAt: NOW + 120_000 }, { now: () => NOW });
	const next = await select(redis);
	assert.equal(next.ref, fallback);
	assert.equal(next.job.modelWhy, "fallback-cooldown");
	assert.deepEqual(next.job.models, [fallback]);
	assert.deepEqual(job().models, [primary, fallback]);
	assert.deepEqual(seen, [[primary]]);
});

test("candidate rejection is named and free; absent ceiling and malformed lists never run", async () => {
	for (const reason of ["model-unknown", "model-unpriced", "provider-unconfigured", "model-host-unlisted"]) {
		const logs = [];
		const redis = fakeRedis();
		const picked = await select(redis, { checkCandidate: async (candidate) => candidate.model === "primary" ? reason : null, log: (event, fields) => logs.push({ event, fields }) });
		assert.equal(picked.ref, fallback);
		assert.equal(picked.job.modelWhy, "fallback-unavailable");
		assert.deepEqual(logs[0], { event: "model_candidate_skipped", fields: { model: primary, reason } });
		assert.equal(redis.writes.length, 0);
	}
	for (const overrides of [{ models: undefined }, { fallbackModels: ["openai/off-list"] }, { fallbackModels: "bad" }]) {
		assert.equal((await selectFailoverJob({ ...job(), ...overrides }, { redis: fakeRedis(), now: () => NOW })).refused, "model-failover-no-candidate");
	}
	assert.equal((await select(fakeRedis(), { checkCandidate: async () => "model-unpriced" })).refused, "model-failover-no-candidate");
});

test("all cooling defers without spending; a busy endpoint skips to the next candidate", async () => {
	const redis = fakeRedis();
	for (const ref of [primary, fallback]) await markModelCooldown(redis, ref, { kind: "quota-exhausted" }, { now: () => NOW });
	// Issue #1298: the wait names every candidate it looked at, what held it and until when.
	const cooling = NOW + 6 * 3600_000;
	assert.deepEqual(await select(redis), { wait: "model-cooldown", until: NOW + 60_000, strategy: "failover", models: [{ ref: primary, blocker: "cooldown", freeAt: cooling }, { ref: fallback, blocker: "cooldown", freeAt: cooling }] });
	assert.equal((await select(fakeRedis(), { acquireEndpoints: async (candidate) => candidate.model !== "primary" })).ref, fallback);
	assert.equal((await select(fakeRedis(), { acquireEndpoints: async () => false })).wait, "endpoint");
});

test("a quota-blocked subscription primary cannot fall back to an unbound API billing route", async () => {
	const redis = fakeRedis();
	const logs = [], checked = [];
	let reads = 0;
	redis.get = async () => { reads++; return null; };
	const result = await select(redis, {
		subscriptionCheck: async candidate => candidate.provider === "openai"
			? { ok: false, managed: true, wait: "subscription-quota", until: NOW + 7 * 86_400_000 }
			: { ok: true, managed: [] },
		checkCandidate: async candidate => { checked.push(candidate); return null; },
		reservationFor: () => assert.fail("no reservation calculation for an inadmissible subscription route"),
		acquireEndpoints: async () => assert.fail("no endpoint holds for an inadmissible subscription route"),
		log: (event, fields) => logs.push({ event, fields }),
	});
	assert.deepEqual(result, { wait: "subscription-quota", until: NOW + 60_000, strategy: "failover", models: [{ ref: primary, blocker: "subscription-quota", freeAt: null }, { ref: fallback, blocker: "other-class", freeAt: null }] }, "the API-key fallback is another class, never a move");
	assert.deepEqual([checked, reads, redis.writes], [[], 0, []]);
	assert.deepEqual(logs, [
		{ event: "model_candidate_skipped", fields: { model: primary, reason: "subscription-quota" } },
		{ event: "model_candidate_skipped", fields: { model: fallback, reason: "auth-mixed-billing" } },
	]);
});

test("a successful managed-array primary also fences API fallback when its ordinary candidate gate refuses", async () => {
	const seen = [], logs = [];
	const result = await select(fakeRedis(), {
		subscriptionCheck: async candidate => ({ ok: true, managed: candidate.provider === "openai" ? [{ id: "chatgpt" }] : [] }),
		checkCandidate: async candidate => { seen.push(candidate.provider); return "model-unpriced"; },
		acquireEndpoints: async () => assert.fail("neither candidate may acquire endpoint holds"),
		log: (_event, fields) => logs.push(fields),
	});
	assert.deepEqual(result, { refused: "model-failover-no-candidate" });
	assert.deepEqual(seen, ["openai"]);
	assert.equal(logs[1].reason, "auth-mixed-billing");
});

test("reviewed cross-provider subscription fallback passes ordinary gates with a singleton executable policy", async () => {
	const admitted = [], endpoints = [];
	const result = await select(fakeRedis(), {
		subscriptionCheck: async candidate => candidate.provider === "openai"
			? { ok: false, managed: true, wait: "subscription-quota" }
			: { ok: true, managed: [{ id: "claude", provider: "anthropic" }] },
		checkCandidate: async candidate => { admitted.push(candidate); return null; },
		acquireEndpoints: async candidate => { endpoints.push(candidate.models); return true; },
	});
	assert.equal(result.ref, fallback);
	assert.equal(result.job.modelWhy, "fallback-unavailable");
	assert.deepEqual(result.job.models, [fallback]);
	assert.deepEqual(admitted.map(candidate => [candidate.provider, candidate.models]), [["anthropic", [fallback]]]);
	assert.deepEqual(endpoints, [[fallback]]);
	assert.deepEqual(job().models, [primary, fallback], "the reviewed ceiling remains intact");
});

test("two quota-blocked subscription connections wait without credential checks, ledger reads or endpoint holds", async () => {
	const redis = fakeRedis();
	let reads = 0;
	redis.get = async () => { reads++; return null; };
	const result = await select(redis, {
		subscriptionCheck: async () => ({ ok: false, managed: true, wait: "subscription-quota" }),
		checkCandidate: async () => assert.fail("no candidate credential or pricing read for blocked quota"),
		reservationFor: () => assert.fail("no reservation calculation for blocked quota"),
		acquireEndpoints: async () => assert.fail("no endpoint holds for blocked quota"),
	});
	assert.deepEqual(result, { wait: "subscription-quota", until: NOW + 60_000, strategy: "failover", models: [{ ref: primary, blocker: "subscription-quota", freeAt: null }, { ref: fallback, blocker: "subscription-quota", freeAt: null }] });
	assert.deepEqual([reads, redis.writes], [0, []]);
});

test("an unmanaged primary retains ordinary API fallback for both unbound result shapes", async () => {
	for (const managed of [false, []]) {
		const seen = [];
		const result = await select(fakeRedis(), {
			subscriptionCheck: async () => ({ ok: true, managed }),
			checkCandidate: async candidate => { seen.push(candidate.models); return candidate.provider === "openai" ? "provider-unconfigured" : null; },
		});
		assert.equal(result.ref, fallback);
		assert.deepEqual(seen, [[primary], [fallback]]);
	}
});

test("transient subscription availability throws while permanently inadmissible candidates return a refusal", async () => {
	for (const transient of [true, false]) {
		const action = () => select(fakeRedis(), {
			subscriptionCheck: async () => ({ ok: false, managed: true, reason: "auth-adapter-unavailable", ...(transient ? { unavailable: true } : {}) }),
			checkCandidate: async () => assert.fail("no provider credential read after subscription refusal"),
			acquireEndpoints: async () => assert.fail("no endpoint hold after subscription refusal"),
		});
		if (transient) await assert.rejects(action, /subscription state unavailable/);
		else assert.deepEqual(await action(), { refused: "model-failover-no-candidate" });
	}
});

test("per-model dollar windows select only a model that can cover the entire reservation", async () => {
	const redis = fakeRedis();
	const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: `model:${primary}`, dayUsd: "0.0001" }] }), "limits.json");
	const row = modelDollarRows(limits, [primary])[0];
	redis.store.set(dayKey(new Date(NOW), row.keyPrefix), "1");
	const picked = await select(redis, { limits });
	assert.equal(picked.ref, fallback);
	assert.equal(picked.job.modelWhy, "fallback-window");
	assert.equal(redis.writes.length, 0);
	const uncapped = { ...job(), maxCostMicros: null, fallbackModels: [primary], models: [primary] };
	assert.equal((await selectFailoverJob(uncapped, { redis, limits, now: () => NOW, checkCandidate: async () => null })).refused, "model-failover-no-candidate", "missing cap is a permanent candidate problem, never an infinite window wait");
	assert.equal((await selectFailoverJob(uncapped, { redis, limits, now: () => NOW, checkCandidate: async () => null, reservationFor: () => 0 })).ref, primary, "a proven zero-rated model reserves zero even without a configured cap");
});

test("retries switch only with persisted safe provider failure; crashes and tools keep the previous model", async () => {
	const redis = fakeRedis();
	await markModelCooldown(redis, primary, { kind: "overloaded" }, { now: () => NOW });
	assert.equal((await select(redis, { retry: true })).refused, "model-failover-no-candidate", "missing attempt state never guesses a previous model");
	assert.equal((await select(redis, { retry: true, retryNeverStarted: true })).ref, primary, "a trusted never-started record proves no model ran");
	await writeModelAttempt(redis, "queue:j", { ref: fallback });
	assert.ok(redis.writes.every((row) => !row.args?.includes("PX")), "attempt locks cannot expire during an arbitrarily long pause");
	assert.equal((await select(redis, { retry: true })).ref, fallback, "even a prior fallback stays fixed after a crash");
	assert.equal((await select(redis, { retry: true, now: () => NOW + 90 * 24 * 3600_000 })).ref, fallback, "a pause longer than retention never permits unsafe cross-model replay");
	await writeModelAttempt(redis, "queue:j", { ref: primary, safe: true, failure: { kind: "rate-limited" } });
	assert.equal((await select(redis, { retry: true })).ref, fallback);
	assert.equal((await readModelAttempt(redis, "queue:j")).worked ?? false, false, "a failure that is safe did none of the work, so a later try stays free too");
	assert.equal((await select(redis, { retry: true, recoveryModel: primary })).ref, primary, "checkpoint model outranks cooldown and safe retry");
});

test("issue #1869: a try says whether a plan was to pay for it, and a later one keeps to that, also on a machine that has keys alone", async () => {
	const redis = fakeRedis(), plan = async (candidate) => ({ ok: true, managed: candidate.provider === "openai" ? [{ id: "chatgpt", provider: "openai" }] : [] }), keys = async () => ({ ok: true, managed: [] });
	assert.deepEqual([(await select(redis, { subscriptionCheck: plan })).onPlan, "onPlan" in (await select(redis, { subscriptionCheck: keys })), "onPlan" in (await select(redis))], [true, false, false]);
	await writeModelAttempt(redis, "queue:j", { ref: primary, modelWhy: "primary", onPlan: true, worked: true });
	assert.deepEqual(await readModelAttempt(redis, "queue:j"), { ref: primary, safe: false, failure: null, modelWhy: "primary", onPlan: true, worked: true });
	for (const subscriptionCheck of [keys, null]) assert.deepEqual(await select(redis, { retry: true, subscriptionCheck }), { refused: "auth-mixed-billing" });
	assert.equal((await select(redis, { retry: true, subscriptionCheck: plan })).ref, primary);
	// That may have done some of the work, so a try after it that never began changes nothing of it.
	assert.equal((await readModelAttempt(redis, "queue:j")).worked, true);
	for (const subscriptionCheck of [keys, null]) assert.deepEqual(await select(redis, { retry: true, retryNeverStarted: true, subscriptionCheck }), { refused: "auth-mixed-billing" });
	await writeModelAttempt(redis, "queue:j", { ref: primary, modelWhy: "primary", onPlan: true });
	assert.equal((await readModelAttempt(redis, "queue:j")).worked, false, "a mark says that nothing was done where nobody says otherwise");
	// Nothing of it ran, and every model is a key's since: it is a new job, and its next try is a key's.
	for (const subscriptionCheck of [keys, null]) { const got = await select(redis, { retry: true, retryNeverStarted: true, subscriptionCheck }); assert.deepEqual([got.ref, "onPlan" in got], [primary, false]); }
	// One that an older worker wrote says nothing, and is read as before.
	const older = () => redis.set(modelAttemptKey("queue:j"), JSON.stringify({ ref: primary, safe: false, failure: null, modelWhy: "primary" }));
	await older();
	assert.deepEqual(await readModelAttempt(redis, "queue:j"), { ref: primary, safe: false, failure: null, modelWhy: "primary" });
	assert.equal((await select(redis, { retry: true, subscriptionCheck: keys })).ref, primary);
	assert.equal((await readModelAttempt(redis, "queue:j")).worked, true, "it may have done some of the work, which is written down from here on");
	await older();
	assert.equal((await select(redis, { retry: true, retryNeverStarted: true, subscriptionCheck: keys })).ref, primary);
	assert.equal((await readModelAttempt(redis, "queue:j")).worked !== true, true, "its record says that no container of it began");
});

test("context overflow requires strictly larger known context, never a global cooldown", async () => {
	const redis = fakeRedis();
	await writeModelAttempt(redis, "queue:j", { ref: primary, safe: true, failure: { kind: "context-overflow" } });
	const picked = await select(redis, { retry: true, modelView: (ref) => ({ contextWindow: ref === primary ? 100 : 200 }) });
	assert.equal(picked.ref, fallback);
	assert.equal(picked.job.modelWhy, "fallback-context");
	assert.equal((await select(redis, { retry: true, modelView: () => ({ contextWindow: 100 }) })).refused, "model-failover-no-candidate");
	assert.equal((await select(redis, { retry: true, modelView: () => ({ contextWindow: null }) })).refused, "model-failover-no-candidate");
});

test("the next attempt excludes its failed model even when retry backoff outlasted Retry-After", async () => {
	const redis = fakeRedis();
	await markModelCooldown(redis, primary, { kind: "rate-limited", resetAt: NOW + 1000 }, { now: () => NOW });
	await writeModelAttempt(redis, "queue:j", { ref: primary, safe: true, failure: { kind: "rate-limited" } });
	assert.equal((await select(redis, { retry: true, now: () => NOW + 60_000 })).ref, fallback);
	assert.equal((await select(redis, { now: () => NOW + 60_000 })).ref, primary, "a different job can use the expired primary");
	assert.equal((await selectFailoverJob({ ...job(), fallbackModels: [primary] }, { redis, id: "queue:j", retry: true, now: () => NOW + 60_000, checkCandidate: async () => null })).refused, "model-failover-no-candidate", "the same failed model is not a transient wait when no alternative exists");
});

test("corrupt safe-attempt state never authorizes a model switch", async () => {
	const redis = fakeRedis();
	await writeModelAttempt(redis, "queue:j", { ref: primary, safe: true });
	await assert.rejects(() => readModelAttempt(redis, "queue:j"), /invalid model attempt/);
});

test("catalog candidate checks reject unknown/unboundable/credential/host candidates before spend", async () => {
	const models = { providers: { custom: { api: "openai-completions", baseUrl: "https://allowed.example/v1", models: [{ id: "m", name: "m", reasoning: false, input: ["text"], contextWindow: 1000, maxTokens: 100, cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }] } } };
	const candidate = { provider: "custom", model: "m", models: ["custom/m"] };
	const options = { models, credential: async () => ({ ok: true }), allowlist: ["allowed.example"], egress: true };
	assert.equal(await checkFailoverCandidate(candidate, options), "model-unpriced", "own completions require explicit max_tokens cap");
	models.providers.custom.compat = { maxTokensField: "max_tokens" };
	assert.equal(await checkFailoverCandidate(candidate, options), null);
	assert.equal(await checkFailoverCandidate(candidate, { ...options, credential: async () => ({ ok: false }) }), "provider-unconfigured");
	assert.equal(await checkFailoverCandidate(candidate, { ...options, allowlist: [] }), "model-host-unlisted");
	assert.equal(await checkFailoverCandidate(candidate, { ...options, allowlist: [], siteOpen: (host) => host === "allowed.example" }), null, "a project that reaches any site (issue #1876)");
	assert.equal(await checkFailoverCandidate({ ...candidate, model: "missing" }, options), "model-unknown");
	models.providers.custom.api = "pi-messages";
	assert.equal(await checkFailoverCandidate(candidate, options), "model-unpriced");
});

test("exit signal parsers accept closed data only and record the actual selected model", () => {
	const line = (fields) => JSON.stringify({ event: "exit", code: 1, ...fields });
	assert.deepEqual(parseExitProviderFailure(line({ providerFailure: { kind: "quota-exhausted", resetAt: NOW, text: "secret" } })), { kind: "quota-exhausted", resetAt: NOW });
	assert.equal(parseExitProviderFailure(line({ providerFailure: { kind: "arbitrary" } })), null);
	assert.equal(parseExitProviderFailure(line({ code: 2, providerFailure: { kind: "rate-limited" } })), null);
	assert.equal(parseExitToolsStarted(line({ toolsStarted: false })), false);
	assert.equal(parseExitReplaySafe(line({ replaySafe: "false" })), null);
	const record = buildRecord({ job: { id: "j", data: job() }, result: { outcome: "completed", provider: "anthropic", model: "fallback", modelWhy: "fallback-cooldown" } });
	assert.equal(record.provider, "anthropic");
	assert.equal(record.model, "fallback");
	assert.equal(record.modelWhy, "fallback-cooldown");
});

test("a real sink accepts failover evidence only from the signed decisive line, even when logs are disabled", async () => {
	const key = "ab".repeat(32);
	const genuine = { event: "exit", code: 1, reason: "error", providerFailure: { kind: "rate-limited", resetAt: NOW + 1000 }, toolsStarted: false, replaySafe: true };
	const body = JSON.stringify(genuine);
	const signed = `${body.slice(0, -1)},"auth":"${createHmac("sha256", key).update(body).digest("hex")}"}`;
	const forged = JSON.stringify({ ...genuine, providerFailure: { kind: "quota-exhausted" } });
	const read = async (text, options) => {
		const sink = makeLogSink({ enabled: false })("j", options);
		sink.write(Buffer.from(text));
		return sink.close();
	};
	const verified = await read(`${signed}\n${forged}\n`, { exitKey: key });
	assert.deepEqual(verified.providerFailure, genuine.providerFailure);
	assert.equal(verified.toolsStarted, false);
	assert.equal(verified.replaySafe, true);
	for (const options of [{ exitKey: key }, {}]) {
		const unsigned = await read(`${forged}\n`, options);
		assert.equal(unsigned.providerFailure, undefined);
		assert.equal(unsigned.toolsStarted, undefined);
		assert.equal(unsigned.replaySafe, undefined);
	}
});

function pickupFixture({ redis = fakeRedis(), container, endpoints = [], endpointSlots = makeInFlight(), checkCandidate = async () => null, data = {}, extraDeps = {}, extraOptions = {} } = {}) {
	const seen = [];
	const records = [];
	const processor = makeProcessor({
		redis, cancelJob: () => {}, stopContainer: () => {}, now: () => NOW,
		getSettings: () => ({ provider: "openai", model: "primary", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
		modelEndpoints: () => endpoints, overlayModels: () => null, endpointSlots,
		recordRun: (record) => records.push(record),
		deps: { imagePreflight: async () => ({ ok: true, capabilities: ["exitAuth", "modelPolicy", "modelFailover"] }), now: new Date(NOW), checkFailoverCandidate: checkCandidate, mintToken: async () => (seen.push("mint"), "token"), isDefaultBranchProtected: async () => true, prepareWorkspace: async () => (seen.push("clone"), { workspaceDir: "/w", jobDir: "/j" }), cleanup: async () => {}, comment: async () => {}, log: () => {}, runContainer: async (ctx) => { seen.push(ctx.job); return container ? container(ctx) : { code: 0, aborted: false }; }, ...extraDeps },
		...extraOptions,
	});
	const queueJob = { id: "j", attemptsMade: 0, name: "github", data: { ...job(), ...data }, moveToDelayed: async () => seen.push("defer") };
	return { redis, processor, queueJob, records, seen, run: () => processor(queueJob, "lock", new AbortController().signal) };
}

test("pickup retries a signed 429 on fallback, transports singleton models and records before/after attribution", async () => {
	let attempt = 0;
	const fixture = pickupFixture({ container: async () => ++attempt === 1 ? { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, providerFailure: { kind: "rate-limited", resetAt: NOW + 120_000 }, toolsStarted: false, replaySafe: true } : { code: 0, aborted: false } });
	await assert.rejects(fixture.run, { name: "InfraRetry" });
	fixture.queueJob.attemptsMade = 1;
	assert.equal((await fixture.run()).outcome, "completed");
	const containers = fixture.seen.filter((entry) => typeof entry === "object");
	assert.deepEqual(containers.map((entry) => [entry.provider, entry.model, entry.models]), [["openai", "primary", [primary]], ["anthropic", "fallback", [fallback]]]);
	assert.equal(fixture.records[0].error.providerFailure.kind, "rate-limited");
	assert.equal(fixture.records[1].result.modelWhy, "fallback-cooldown");
});

test("issue #1030: the pickup hands the walk's primary to the processor, so the fallback's attempt holds its own declared key and not the primary's, a default primary included", async () => {
	// No provider or model in the job's data: the primary is the deployment default, which the data alone does not name.
	const secrets = { OPENAI_API_KEY: "op://ci/openai", ANTHROPIC_API_KEY: "op://ci/anthropic", STRIPE_KEY: "op://ci/stripe" };
	const declaredKey = { openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY" };
	const saw = [];
	let attempt = 0;
	const fixture = pickupFixture({
		data: { provider: undefined, model: undefined, secrets },
		extraDeps: {
			checkProviderCredential: (candidate) => (Object.hasOwn(candidate.secrets ?? {}, declaredKey[candidate.provider]) ? { ok: true, declared: declaredKey[candidate.provider] } : { ok: true }),
			resolveSecrets: async (queued) => ({ ok: true, secrets: Object.fromEntries(Object.keys(queued.secrets).map((name) => [name, `value-${name}`])) }),
		},
		container: async (ctx) => {
			saw.push([ctx.job.provider, ctx.mainCredential ?? null, Object.keys(ctx.secrets).sort()]);
			return ++attempt === 1 ? { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, providerFailure: { kind: "rate-limited", resetAt: NOW + 120_000 }, toolsStarted: false, replaySafe: true } : { code: 0, aborted: false };
		},
	});
	await assert.rejects(fixture.run, { name: "InfraRetry" });
	fixture.queueJob.attemptsMade = 1;
	assert.equal((await fixture.run()).outcome, "completed");
	assert.deepEqual(saw, [
		["openai", "OPENAI_API_KEY", ["OPENAI_API_KEY", "STRIPE_KEY"]],
		["anthropic", "ANTHROPIC_API_KEY", ["ANTHROPIC_API_KEY", "STRIPE_KEY"]],
	]);
});

/** The wired credential gate's declared answer and a resolver that hands back a value per bound name, for the #1030 pickups. */
const keyedDeps = (declaredKey) => ({
	checkProviderCredential: (candidate) => (Object.hasOwn(candidate.secrets ?? {}, declaredKey[candidate.provider] ?? "") ? { ok: true, declared: declaredKey[candidate.provider] } : { ok: true }),
	resolveSecrets: async (queued) => ({ ok: true, secrets: Object.fromEntries(Object.keys(queued.secrets).map((name) => [name, `value-${name}`])) }),
});
const rateLimited = { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, providerFailure: { kind: "rate-limited", resetAt: NOW + 120_000 }, toolsStarted: false, replaySafe: true };

test("issue #1030: a model role's primary is the one the walk starts from, so its declared key stays out of the fallback's attempt", async () => {
	// The role names the primary and its fallback list; the deployment default is another provider, which the job's data
	// (`model: "role:coder"`, no provider) would point at if the primary were taken before the role resolved.
	const roles = { default: { coder: { model: "openai/primary", fallbackModels: ["openrouter/fallback"] } } };
	const secrets = { OPENAI_API_KEY: "op://ci/openai", OPENROUTER_API_KEY: "op://ci/or", ANTHROPIC_API_KEY: "op://ci/anthropic" };
	const saw = [];
	let attempt = 0;
	const fixture = pickupFixture({
		data: { provider: undefined, model: "role:coder", models: undefined, fallbackModels: undefined, secrets },
		extraDeps: { ...keyedDeps({ openai: "OPENAI_API_KEY", openrouter: "OPENROUTER_API_KEY", anthropic: "ANTHROPIC_API_KEY" }), stageModelRoleInputs: async () => {} },
		extraOptions: { readModelRoles: () => roles, getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }) },
		container: async (ctx) => {
			saw.push([ctx.job.provider, ctx.mainCredential ?? null, Object.keys(ctx.secrets).sort()]);
			return ++attempt === 1 ? rateLimited : { code: 0, aborted: false };
		},
	});
	await assert.rejects(fixture.run, { name: "InfraRetry" });
	fixture.queueJob.attemptsMade = 1;
	assert.equal((await fixture.run()).outcome, "completed");
	// ANTHROPIC_API_KEY is no model's of this walk, so it reaches both attempts as any run secret does.
	assert.deepEqual(saw, [
		["openai", "OPENAI_API_KEY", ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"]],
		["openrouter", "OPENROUTER_API_KEY", ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"]],
	]);
});

test("issue #1030: a recovery whose checkpoint ran on the fallback keeps the walk's primary's declared key out, though the recovery pins the fallback's model first", async () => {
	const host = "h1";
	const base = "b".repeat(40);
	const manifest = { v: 1, runId: "old", seq: 4, attempt: 1, host, kind: "live", quiesced: "frozen", at: 1, transcript: { bytes: 1, sha256: "0".repeat(64) }, workspace: { commit: "c".repeat(40), baseSha: base, objectFormat: "sha1", partial: false, ignoredDropped: false, counts: {}, git: {} }, piVersion: "1.2.0", imageDigest: null, venue: "local", provider: "anthropic", model: "fallback" };
	const saw = [];
	const fixture = pickupFixture({
		data: { recover: true, recoveryOf: "old", recovery: 1, secrets: { OPENAI_API_KEY: "op://ci/openai", ANTHROPIC_API_KEY: "op://ci/anthropic", STRIPE_KEY: "op://ci/stripe" } },
		extraOptions: { hostName: host },
		extraDeps: {
			...keyedDeps({ openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY" }),
			hostName: host,
			imagePreflight: async () => ({ ok: true, image: "job:current", piVersion: "1.2.0", imageDigest: `sha256:${"d".repeat(64)}`, capabilities: ["exitAuth", "modelPolicy", "modelFailover", "recover"] }),
			prepareWorkspace: async () => ({ workspaceDir: "/w", workspace: "/j/workspace", jobDir: "/j", sha: base }),
			workspaceCheckpointer: { readManifest: async () => ({ ok: true, manifest, transcriptPath: "/store/t.jsonl" }), restore: async () => ({ written: 1, removed: 0 }), primeBase: async () => ({ ok: true }), baseSourceUrl: (id) => `file:///store/${id}/repo.git`, remove: async () => ({ removed: true }) },
			runBudgetLedger: { claimSlot: async () => "carried", nextSeq: async () => 5, settleHold: async () => ({ moved: true, statuses: [] }), releaseHold: async () => ({ moved: true, statuses: [] }), settleCrashed: async () => ({ settled: [] }), remove: async () => ({ ok: true }) },
			readCheckpointPointer: async () => ({ v: 1, host, hostQueue: null, seq: 4, attempt: 1, at: 1, jobDir: "job-abc" }),
			removeCheckpointPointer: async () => true,
			enqueueRecovery: async () => ({ enqueued: true, jobId: "old.r2", n: 2 }),
			stageRecovered: async () => ({ hostDir: "/j/session", key: null, resume: true, reason: "recovered", bytes: 1 }),
			resetTrustPaths: async () => ({ deleted: 0, written: 0 }),
			baseHasExtensions: async () => false,
		},
		container: async (ctx) => (saw.push([ctx.job.provider, ctx.mainCredential ?? null, Object.keys(ctx.secrets).sort()]), { code: 0, aborted: false }),
	});
	assert.equal((await fixture.run()).outcome, "completed");
	assert.deepEqual(saw, [["anthropic", "ANTHROPIC_API_KEY", ["ANTHROPIC_API_KEY", "STRIPE_KEY"]]]);
});

test("pickup cannot switch on tool activity, missing auth, missing replay proof or mismatched exit code", async () => {
	for (const override of [{ toolsStarted: true }, { exitAuth: "unverified" }, { replaySafe: undefined }, { exitLineCode: 0 }]) {
		const fixture = pickupFixture({ container: async () => ({ code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, providerFailure: { kind: "overloaded" }, toolsStarted: false, replaySafe: true, ...override }) });
		await assert.rejects(fixture.run, { name: "InfraRetry" });
		fixture.queueJob.attemptsMade = 1;
		await assert.rejects(fixture.run, { name: "InfraRetry" });
		assert.deepEqual(fixture.seen.filter((entry) => typeof entry === "object").map((entry) => entry.model), ["primary", "primary"]);
	}
});

test("pickup all-cooling deferral and all-invalid refusal precede mint, clone and count reservation", async () => {
	const cooling = pickupFixture();
	for (const ref of [primary, fallback]) await markModelCooldown(cooling.redis, ref, { kind: "quota-exhausted" }, { now: () => NOW });
	await assert.rejects(cooling.run, { name: "DelayedError" });
	assert.deepEqual(cooling.seen, ["defer"]);
	const invalid = pickupFixture({ checkCandidate: async () => "model-unpriced" });
	assert.equal((await invalid.run()).reason, "model-failover-no-candidate");
	assert.deepEqual(invalid.seen, []);
});

test("pickup skips a busy primary endpoint and releases every fallback lease after its container", async () => {
	const endpointSlots = makeInFlight();
	endpointSlots.tryAcquire("openai", 1);
	const released = [];
	const endpoints = ["openai", "anthropic"].map((id) => ({ id, host: `${id}.example`, port: 443, slots: 1 }));
	const fixture = pickupFixture({ endpointSlots, endpoints, extraOptions: {
		endpointSetFor: ({ job: candidate }) => endpoints.filter((endpoint) => endpoint.id === candidate.provider),
		endpointLease: { acquire: async (_id, { keyArgs }) => ({ release: async () => released.push(keyArgs) }) },
	} });
	assert.equal((await fixture.run()).model, "fallback");
	assert.equal(released.length, 1);
	assert.equal(endpointSlots.tryAcquire("anthropic", 1), true, "the selected endpoint is returned");
	assert.equal(endpointSlots.tryAcquire("openai", 1), false, "another job's busy primary is untouched");
});

test("a cooldown-store fault retries infrastructure before any paid step", async () => {
	const redis = fakeRedis();
	redis.get = async () => { throw new Error("offline"); };
	const fixture = pickupFixture({ redis });
	await assert.rejects(fixture.run, { name: "InfraRetry", reason: "container-never-started" });
	assert.deepEqual(fixture.seen, []);
});

test("signed provider failures diagnose legacy jobs without changing their executable policy", async () => {
	const fixture = pickupFixture({ data: { fallbackModels: undefined }, container: async () => ({ code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, providerFailure: { kind: "quota-exhausted" }, toolsStarted: false, replaySafe: true }) });
	await assert.rejects(fixture.run, { name: "InfraRetry" });
	assert.deepEqual(fixture.seen.find((entry) => typeof entry === "object").models, [primary, fallback]);
	assert.equal(fixture.records[0].error.providerFailure.kind, "quota-exhausted");
	assert.equal(fixture.records[0].error.modelWhy, undefined);
	assert.ok(fixture.redis.writes.every((row) => row.key.startsWith("dispatch:model-cooldown:")), "no retry lock or other fresh redis dependency for legacy jobs");
});

test("all recovering jobs pin the checkpoint model before image checks, even with no fallback configuration", async () => {
	const checked = [];
	const fixture = pickupFixture({ data: { recoveryOf: "old", recover: true, fallbackModels: undefined, models: undefined }, extraDeps: {
		workspaceCheckpointer: { readManifest: async () => ({ ok: true, manifest: { provider: "anthropic", model: "fallback" } }) },
		imagePreflight: async (candidate) => { checked.push(candidate); return { missing: "old-image" }; },
	} });
	assert.equal((await fixture.run()).reason, "job-image-missing");
	assert.deepEqual(checked.map((candidate) => [candidate.provider, candidate.model]), [["anthropic", "fallback"]]);
	assert.deepEqual(fixture.seen, []);
	const missing = pickupFixture({ data: { recoveryOf: "old", recover: true, fallbackModels: undefined }, extraDeps: { workspaceCheckpointer: { readManifest: async () => ({ absent: true }) } } });
	assert.equal((await missing.run()).reason, "recovery-checkpoint-absent");
	assert.deepEqual(missing.seen, []);
});

test("a recovery whose checkpoint a newer release wrote is deferred newer-release at the model pin, not refused: no record, no token, no clone (issue #761)", async () => {
	const reads = [];
	const logs = [];
	const fixture = pickupFixture({ data: { recoveryOf: "old", recover: true, fallbackModels: undefined }, extraDeps: { log: (event, fields) => logs.push([event, fields]), workspaceCheckpointer: { readManifest: async (runId) => (reads.push(runId), { invalid: true, reason: "field:newer", newer: true }) } } });
	await assert.rejects(fixture.run, { name: "DelayedError" });
	assert.deepEqual(fixture.seen, ["defer"], "deferred before the mint and the clone");
	assert.deepEqual(logs.filter(([event]) => event === "newer_release_hold").map(([, f]) => f.what), ["the run's checkpoint"]);
	assert.deepEqual(fixture.records, [], "nothing recorded: the recovery waits, its one attempt unspent");
	assert.deepEqual(reads, ["old"]);
});

test("checkpoint model outside the current reviewed ceiling refuses before any token or clone", async () => {
	const fixture = pickupFixture({ data: { recoveryOf: "old", recover: true, fallbackModels: undefined, models: [primary] }, extraDeps: { workspaceCheckpointer: { readManifest: async () => ({ ok: true, manifest: { provider: "anthropic", model: "fallback" } }) } } });
	assert.equal((await fixture.run()).reason, "model-not-allowed");
	assert.deepEqual(fixture.seen, []);
});

test("an opt-in job requires an image declaring authenticated model failover, before spend", async () => {
	for (const image of [{ modelFailoverUnsupported: "old", declared: ["modelPolicy", "exitAuth"] }, { ok: true, capabilities: ["modelPolicy", "modelFailover"] }]) {
		const fixture = pickupFixture({ extraDeps: { imagePreflight: async () => image } });
		assert.equal((await fixture.run()).reason, "job-image-model-failover-unsupported");
		assert.deepEqual(fixture.seen, []);
	}
});

test("post-exit cooldown persistence failure remains spent infrastructure with the actual metered fields", async () => {
	const redis = fakeRedis();
	redis.eval = async () => { throw new Error("offline after exit"); };
	const tokens = { input: 3, output: 1, total: 4, cost: 0.01, metered: true };
	const usage = { v: 1, piAi: "1.4.0", truncated: 0, models: [{ provider: "openai", model: "primary", calls: 1, cost: 0.01, total: 4 }] };
	const fixture = pickupFixture({ redis, container: async () => ({ code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, providerFailure: { kind: "rate-limited" }, toolsStarted: false, replaySafe: true, turns: 1, tokens, usage }) });
	await assert.rejects(fixture.run, (error) => {
		assert.equal(error.name, "InfraRetry");
		assert.equal(error.reason, "container-infra-exit");
		assert.equal(error.budgetReserved, true);
		assert.equal(error.exitCode, 1);
		assert.equal(error.provider, "openai");
		assert.equal(error.model, "primary");
		assert.deepEqual(error.tokens, tokens);
		assert.deepEqual(error.usage, usage);
		return true;
	});
	assert.equal(fixture.records[0].error.providerFailure.kind, "rate-limited");
});

test("a selected parent gives its outbox child the original reviewed ceiling, keeping inherited failover usable", async () => {
	const children = [];
	const request = JSON.stringify({ flow: "ok", task: "follow up", models: ["attacker/off-list"], fallbackModels: ["attacker/off-list"], reviewedModels: ["attacker/off-list"] });
	const collect = makeCollectChain({
		queue: {}, enqueue: async (_queue, child) => { children.push(child); return child.jobId; },
		readFlowGate: async () => ({ gate: "allow" }), config: { chainMaxPerJob: 2, chainDepthMax: 1 },
		fs: { readdirSync: () => ["request-1.json"], statSync: () => ({ size: Buffer.byteLength(request) }), lstatSync: () => ({ isFile: () => true }), readFileSync: () => request },
	});
	const fixture = pickupFixture({ data: { kind: "local", folder: "/srv/repo", flow: "ok", task: "parent" }, extraDeps: {
		prepareWorkspace: async () => ({ workspace: "/srv/repo", workspaceDir: "/srv/repo", jobDir: "/j", sha: "base" }),
		collectChain: collect,
	} });
	await markModelCooldown(fixture.redis, primary, { kind: "rate-limited", resetAt: NOW + 120_000 }, { now: () => NOW });
	assert.equal((await fixture.run()).outcome, "completed");
	const parentContainer = fixture.seen.find((entry) => typeof entry === "object");
	assert.equal(parentContainer.model, "fallback");
	assert.deepEqual(parentContainer.models, [fallback], "the executable policy stays narrow");
	assert.equal(children.length, 1);
	assert.deepEqual(children[0].models, [primary, fallback], "index binds the real queue job to the collector, preserving reviewed authorization");
	assert.deepEqual(children[0].fallbackModels, [fallback]);
	assert.equal(JSON.stringify(children[0]).includes("attacker"), false);
	const childChoice = await selectFailoverJob({ ...children[0], maxCostMicros: 100 }, { redis: fixture.redis, id: "queue:child", now: () => NOW, checkCandidate: async () => null });
	assert.equal(childChoice.ref, fallback, "the inherited fallback remains eligible under its inherited reviewed list");
	assert.deepEqual(childChoice.job.models, [fallback]);
});

test("subscription preparation uses the armed deadline and a distinct trial claim for each queue attempt", async () => {
	const preparations = [];
	let attempt = 0;
	const fixture = pickupFixture({ data: { fallbackModels: undefined }, extraDeps: { subscriptionRuntime: { check: async () => ({ ok: true }), prepare: async (_job, options) => { preparations.push(options); return { ok: true, snapshots: [] }; }, validate: async () => true, observe: async () => {} } }, container: async () => ({ code: ++attempt === 1 ? 1 : 0, aborted: false }) });
	await assert.rejects(fixture.run, (error) => { assert.equal(error.name, "InfraRetry", error.stack); return true; });
	fixture.queueJob.attemptsMade = 1;
	assert.equal((await fixture.run()).outcome, "completed");
	assert.equal(preparations.length, 2);
	assert.equal(preparations[0].deadlineAt, NOW + 30 * 60_000);
	assert.equal(preparations[0].signal.aborted, false);
	assert.notEqual(preparations[0].attemptId, preparations[1].attemptId);
});


test("a subscription store or transport failure after preview retries before mint or clone", async () => {
	const fixture = pickupFixture({ data: { fallbackModels: undefined }, extraDeps: { subscriptionRuntime: { check: async () => ({ ok: true }), prepare: async () => { throw Object.assign(new Error("private infrastructure diagnostic"), { code: "ECONNRESET" }); }, validate: async () => true } } });
	await assert.rejects(fixture.run, (error) => error.name === "InfraRetry" && error.reason === "container-never-started" && !error.message.includes("private infrastructure diagnostic"));
	assert.deepEqual(fixture.seen, []);
});

test("a thrown subscription prepare names its error's code token in the retry message, never its text (#1180)", async () => {
	// `job_failed` logs the retry's message alone. A provider 401 or 403 on the usage read is thrown by the adapter as
	// `authError("auth-usage-unavailable")`, and the message said only "could not be prepared". The code is a token, so
	// it is named; the error's own words, and a code that is not a token, are not. (A 429 or a 5xx is `transient` and is
	// waited for since issue #1593, `subscription-usage-hold.test.mjs`.)
	const PREFIX = "subscription authentication could not be prepared";
	const thrownBy = async (error) => {
		const fixture = pickupFixture({ data: { fallbackModels: undefined }, extraDeps: { subscriptionRuntime: { check: async () => ({ ok: true }), prepare: async () => { throw error; }, validate: async () => true } } });
		let caught;
		await assert.rejects(async () => { try { await fixture.run(); } catch (e) { caught = e; throw e; } });
		assert.deepEqual(fixture.seen, [], "before the mint and the clone");
		assert.equal(caught.name, "InfraRetry");
		assert.equal(caught.reason, "container-never-started");
		return caught.message;
	};
	assert.equal(await thrownBy(authError("auth-usage-unavailable")), `${PREFIX} (auth-usage-unavailable)`);
	assert.equal(await thrownBy(Object.assign(new Error("connect ECONNRESET 10.0.0.7:6379"), { code: "ECONNRESET" })), `${PREFIX} (ECONNRESET)`);
	assert.equal(await thrownBy(Object.assign(new Error("getaddrinfo EAI_AGAIN private.example"), { code: "EAI_AGAIN" })), `${PREFIX} (EAI_AGAIN)`);
	// An errno-shaped code is capitals and underscores after the E, so no digits, no lower case, no space, at most 32.
	for (const code of [undefined, 429, "Bearer sk-ant-oat01-private", "AKIAPRIVATE0123456789", "x".repeat(65), "auth usage unavailable", "", { code: "auth-x" }, "E1234567", "Eab12Secret", "EPRIVATE0SECRET", `E${"A".repeat(32)}`, "ECONNRESET 10.0.0.7", "E"]) {
		assert.equal(await thrownBy(Object.assign(new Error("sk-ant-oat01-private diagnostic"), { code })), PREFIX, JSON.stringify(code));
	}
	const longest = await thrownBy(authError(`a${"-".repeat(63)}`));
	assert.ok(longest.length <= 120, "the job_failed line keeps 120 characters, so a longest token still fits whole");
});

test("a subscription activated during primary selection strengthens the API billing fence", async () => {
	let primaryReads = 0;
	const result = await selectFailoverJob(job(), { redis: fakeRedis(), id: "activation-race", now: () => NOW, checkCandidate: async () => null, subscriptionCheck: async candidate => candidate.provider === "openai" ? ++primaryReads === 1 ? { ok: true, managed: [] } : { ok: false, managed: true, wait: "subscription-quota", until: NOW + 60_000 } : { ok: true, managed: [] } });
	assert.equal(primaryReads, 2);
	assert.equal(result.job, undefined);
	assert.equal(result.wait, "subscription-quota");
});

test("failoverListUsable: every fallback on the job's list, and no list leaves none usable, the rule selection refuses by", () => {
	assert.equal(failoverListUsable({ fallbackModels: ["a/x"], models: ["a/x", "a/y"] }), true);
	assert.equal(failoverListUsable({ fallbackModels: ["a/x", "b/z"], models: ["a/x"] }), false);
	assert.equal(failoverListUsable({ fallbackModels: ["a/x"] }), false, "with no allowed list a fallback cannot be tried");
	assert.equal(failoverListUsable({ models: ["a/x"] }), false, "no fallbacks to try");
	assert.equal(failoverListUsable({ fallbackModels: ["not a ref"], models: ["a/x"] }), false);
	assert.equal(failoverListUsable({ fallbackModels: ["a/x"], models: [] }), false);
});

test("fallback attempts retain explicit auxiliaries without treating their subscription as root billing", async () => {
	const auxiliaryModels = ["openrouter/frontier", "anthropic/panel"];
	const candidates = [];
	const result = await selectFailoverJob({ ...job(), models: [primary, fallback, ...auxiliaryModels], auxiliaryModels }, {
		redis: fakeRedis(), id: "auxiliary-fallback", now: () => NOW,
		subscriptionCheck: async candidate => { assert.deepEqual(candidate.models, [`${candidate.provider}/${candidate.model}`, ...auxiliaryModels]); return { ok: true, rootManaged: false, managed: [{ provider: "anthropic" }] }; },
		checkCandidate: async candidate => { candidates.push(candidate.model); return candidate.model === "primary" ? "model-unpriced" : null; },
	});
	assert.equal(result.ref, fallback);
	assert.deepEqual(candidates, ["primary", "fallback"]);
	assert.deepEqual(result.job.models, [fallback, ...auxiliaryModels]);
});

test("the wire takes ChatGPT's two usage limits as subscription codes and refuses its two passing outages (issue #960)", () => {
	for (const subscriptionCode of ["subscription_sharing_usage_limit_exceeded", "subscription_sharing_workplace_individual_usage_limit_exceeded"]) {
		assert.deepEqual(providerFailureOf({ kind: "quota-exhausted", subscriptionCode, subscriptionProvider: "openai" }), { kind: "quota-exhausted", subscriptionCode, subscriptionProvider: "openai" });
		assert.equal(providerFailureOf({ kind: "quota-exhausted", subscriptionCode }), null, "a code needs the provider it was observed on");
	}
	for (const subscriptionCode of ["subscription_sharing_usage_unavailable", "subscription_sharing_user_unavailable"]) assert.equal(providerFailureOf({ kind: "quota-exhausted", subscriptionCode, subscriptionProvider: "openai" }), null, subscriptionCode);
	const line = (fields) => JSON.stringify({ event: "exit", code: 1, reason: "error", ...fields });
	assert.deepEqual(parseExitProviderFailure(line({ providerFailure: { kind: "quota-exhausted", subscriptionCode: "subscription_sharing_usage_limit_exceeded", subscriptionProvider: "openai" } })), { kind: "quota-exhausted", subscriptionCode: "subscription_sharing_usage_limit_exceeded", subscriptionProvider: "openai" });
});

test("the wire takes the Google AI Ultra plan's allowance code for the plan alone, and no other code for the plan (issue #1397)", () => {
	const plan = { kind: "quota-exhausted", subscriptionCode: "plan_allowance_exhausted", subscriptionProvider: "google-ai-ultra" };
	assert.deepEqual(providerFailureOf(plan), plan);
	assert.deepEqual(providerFailureOf({ ...plan, resetAt: NOW }), { ...plan, resetAt: NOW });
	for (const subscriptionProvider of ["openai", "anthropic"]) assert.equal(providerFailureOf({ ...plan, subscriptionProvider }), null, `a route with no allowance never signs the plan's code: ${subscriptionProvider}`);
	for (const subscriptionCode of SUBSCRIPTION_QUOTA_CODES.filter((code) => code !== "plan_allowance_exhausted")) assert.equal(providerFailureOf({ ...plan, subscriptionCode }), null, `the plan signs its allowance's code alone: ${subscriptionCode}`);
	assert.equal(providerFailureOf({ kind: "quota-exhausted", subscriptionCode: "plan_allowance_exhausted" }), null, "a code needs the provider it was observed on");
	// A model outside the plan is the model's quota alone: no code and no provider, so no connection is paused.
	assert.deepEqual(providerFailureOf({ kind: "quota-exhausted" }), { kind: "quota-exhausted" });
	const line = (fields) => JSON.stringify({ event: "exit", code: 1, reason: "error", ...fields });
	assert.deepEqual(parseExitProviderFailure(line({ providerFailure: { ...plan, resetAt: NOW } })), { ...plan, resetAt: NOW });
});

test("a signed provider-stop-refusal exit is one policy result: no retry, no cooldown, no failover, its spend kept (issue #950)", async () => {
	// The runner writes no providerFailure beside an exit 2; one is planted here anyway, so the test holds the worker's own
	// gate (only a verified code 1 records a failure) and not the runner's restraint.
	const tokens = { input: 900, output: 40, total: 940, cost: 0.02, metered: true };
	const usage = { v: 1, piAi: "1.6.0", truncated: 0, models: [{ provider: "openai", model: "primary", calls: 3, cost: 0.02, total: 940 }] };
	const observed = [];
	const runtime = { inspectPolicy: async () => ({ ok: true }), check: async () => ({ ok: true, managed: [] }), prepare: async () => ({ ok: true, snapshots: [] }), validate: async () => true, observe: async (...args) => { observed.push(args); } };
	const fixture = pickupFixture({ extraDeps: { subscriptionRuntime: runtime }, container: async () => ({ code: 2, exitLineCode: 2, exitAuth: "verified", aborted: false, exitReason: "provider-stop-refusal", providerFailure: { kind: "rate-limited", resetAt: NOW + 120_000 }, toolsStarted: true, replaySafe: false, turns: 3, tokens, usage }) });
	const result = await fixture.run();
	assert.equal(result.outcome, "policy");
	assert.equal(result.reason, "provider-stop-refusal");
	assert.equal(result.exitCode, 2);
	assert.equal(result.budgetReserved, true);
	assert.deepEqual([result.turns, result.tokens, result.usage], [3, tokens, usage], "the paid run's spend is kept on the one result");
	assert.equal(fixture.seen.filter((entry) => typeof entry === "object").length, 1, "one container, and no fallback");
	assert.ok(!fixture.seen.includes("defer"));
	assert.deepEqual(fixture.redis.writes.filter((row) => row.key.startsWith("dispatch:model-cooldown:")), [], "no model cooldown");
	for (const row of fixture.redis.writes.filter((row) => row.key.startsWith("dispatch:model-attempt:"))) {
		const attempt = JSON.parse(row.value);
		assert.notEqual(attempt.safe, true, "no attempt marked safe for a cross-model replay");
		assert.equal(attempt.failure ?? null, null, "no provider failure recorded on the attempt (the marker written before spawn holds null)");
	}
	assert.deepEqual(observed, [], "no quota observation");
});

test("a signed ChatGPT usage-limit exit takes the existing road: a safe attempt, a six-hour cooldown, the fallback on the retry (issue #960)", async () => {
	const failure = { kind: "quota-exhausted", subscriptionCode: "subscription_sharing_usage_limit_exceeded", subscriptionProvider: "openai" };
	const observed = [];
	let attempt = 0;
	const runtime = {
		inspectPolicy: async () => ({ ok: true }),
		// The primary's connection is exhausted once the refusal was observed; the fallback is another subscription.
		check: async (candidate) => candidate.provider === "openai" && observed.length ? { ok: false, managed: true, wait: "subscription-quota", until: null } : { ok: true, managed: [{ id: candidate.provider, provider: candidate.provider }] },
		prepare: async () => ({ ok: true, snapshots: [] }), validate: async () => true,
		observe: async (_job, result) => { observed.push(result.providerFailure); return { quotaExhausted: true }; },
	};
	const fixture = pickupFixture({ extraDeps: { subscriptionRuntime: runtime }, container: async () => ++attempt === 1 ? { code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, providerFailure: failure, toolsStarted: false, replaySafe: true } : { code: 0, aborted: false } });
	await assert.rejects(fixture.run, { name: "InfraRetry", reason: "container-infra-exit" });
	assert.deepEqual(observed, [failure], "the connection's quota state is written from the signed code");
	assert.deepEqual(await readModelAttempt(fixture.redis, modelAttemptIdOf("pi-jobs", "j")), { ref: primary, safe: true, failure, modelWhy: "primary", onPlan: true, worked: false });
	assert.deepEqual(await readModelCooldown(fixture.redis, primary, { now: () => NOW }), { ref: primary, kind: "quota-exhausted", until: NOW + MODEL_COOLDOWN_MAX_MS });
	assert.deepEqual(fixture.records[0].error.providerFailure, failure);
	fixture.queueJob.attemptsMade = 1;
	assert.equal((await fixture.run()).outcome, "completed");
	assert.deepEqual(fixture.seen.filter((entry) => typeof entry === "object").map((entry) => `${entry.provider}/${entry.model}`), [primary, fallback]);
	// The primary's connection now refuses admission (as well as its model cooling down), so the fallback runs as the
	// primary being unavailable.
	assert.equal(fixture.records[1].result.modelWhy, "fallback-unavailable");
});

test("the retry after a ChatGPT usage limit skips an API-key fallback behind the subscription primary and waits (issue #960)", async () => {
	const failure = { kind: "quota-exhausted", subscriptionCode: "subscription_sharing_usage_limit_exceeded", subscriptionProvider: "openai" };
	let blocked = false;
	const runtime = {
		inspectPolicy: async () => ({ ok: true }),
		check: async (candidate) => candidate.provider === "openai" ? (blocked ? { ok: false, managed: true, wait: "subscription-quota", until: null } : { ok: true, managed: [{ id: "chatgpt", provider: "openai" }] }) : { ok: true, managed: [] },
		prepare: async () => ({ ok: true, snapshots: [] }), validate: async () => true,
		observe: async () => { blocked = true; return { quotaExhausted: true }; },
	};
	const fixture = pickupFixture({ extraDeps: { subscriptionRuntime: runtime }, container: async () => ({ code: 1, exitLineCode: 1, exitAuth: "verified", aborted: false, providerFailure: failure, toolsStarted: false, replaySafe: true }) });
	await assert.rejects(fixture.run, { name: "InfraRetry" });
	fixture.queueJob.attemptsMade = 1;
	await assert.rejects(fixture.run, { name: "DelayedError" });
	assert.deepEqual(fixture.seen.filter((entry) => typeof entry === "object").map((entry) => entry.model), ["primary"], "the API-key fallback never ran");
	assert.equal(fixture.seen.at(-1), "defer");
});

test("issue #1046: an attempt that claimed a trial and never reached the provider gives it back; a started container, and a wait, keep it", async () => {
	const snapshot = { provider: "openai", connectionId: "chatgpt", ownerHost: "worker-one", accountGroup: "group", generation: 1, adapter: "openai-chatgpt" };
	const attemptId = `${modelAttemptIdOf("pi-jobs", "j")}:0:0`;
	const spawnFault = async () => { throw new InfraRetry("the container could not be spawned", { reason: "container-never-started", budgetReserved: true }); };
	const cases = [
		// The runtime's never-started verdict, from the exit code and from a spawn fault.
		{ name: "exit 125", container: async () => ({ code: 125, aborted: false }), released: 1, outcome: "InfraRetry" },
		{ name: "exit 127", container: async () => ({ code: 127, aborted: false }), released: 1, outcome: "InfraRetry" },
		{ name: "a spawn fault", container: spawnFault, released: 1, outcome: "InfraRetry" },
		// A pre-start gate after the prepare: the snapshot no longer validates.
		{ name: "a snapshot that no longer validates", validate: async () => false, released: 1, outcome: "InfraRetry", containers: 0 },
		// Refused after admission, before any container was asked for.
		{ name: "a refusal from the prepare", prepare: async () => ({ ok: false, managed: true, reason: "auth-binding-changed" }), released: 1, outcome: "policy", containers: 0 },
		// A container ran: the provider may have been asked, so settleTrial's rule decides, never this one.
		{ name: "a clean exit", container: async () => ({ code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false }), released: 0, outcome: "completed" },
		{ name: "a killed container", container: async () => ({ code: 137, aborted: false }), released: 0 },
		// A wait keeps the attempt, and its claim with it (subscription-quota.mjs re-admits the same attempt).
		{ name: "a quota wait", prepare: async () => ({ ok: false, managed: true, wait: "subscription-quota", until: NOW + 60_000 }), released: 0, containers: 0 },
	];
	for (const c of cases) {
		const released = [];
		const runtime = {
			inspectPolicy: async () => ({ ok: true }), check: async () => ({ ok: true, managed: [{ id: "chatgpt", provider: "openai" }] }),
			prepare: c.prepare ?? (async () => ({ ok: true, snapshots: [snapshot] })), validate: c.validate ?? (async () => true), observe: async () => {}, settleTrial: async () => [],
			releaseUnstartedTrial: async (job, options) => { released.push({ job: `${job.provider}/${job.model}`, options }); return []; },
		};
		const fixture = pickupFixture({ data: { fallbackModels: undefined }, extraDeps: { subscriptionRuntime: runtime }, container: c.container });
		const outcome = await fixture.run().then((value) => value, (error) => error);
		assert.equal(released.length, c.released, c.name);
		if (c.released) assert.deepEqual(released[0], { job: primary, options: { attemptId } }, c.name);
		if (c.outcome === "InfraRetry") assert.equal(outcome.name, "InfraRetry", c.name);
		else if (c.outcome) assert.equal(outcome.outcome, c.outcome, c.name);
		if (c.containers === 0) assert.equal(fixture.seen.filter((entry) => typeof entry === "object").length, 0, `${c.name}: no container was asked for`);
	}
});

test("issue #1046: a release that throws is logged by its code and never changes the job's outcome", async () => {
	const logs = [];
	const runtime = {
		inspectPolicy: async () => ({ ok: true }), check: async () => ({ ok: true, managed: [{ id: "chatgpt", provider: "openai" }] }),
		prepare: async () => ({ ok: false, managed: true, reason: "auth-binding-changed" }), validate: async () => true, observe: async () => {},
		releaseUnstartedTrial: async () => { throw Object.assign(new Error("store offline"), { code: "subscription-store-conflict" }); },
	};
	const fixture = pickupFixture({ data: { fallbackModels: undefined }, extraDeps: { subscriptionRuntime: runtime, log: (event, fields) => logs.push({ event, fields }) } });
	const outcome = await fixture.run();
	assert.equal(outcome.outcome, "policy");
	assert.equal(outcome.reason, "auth-binding-changed");
	assert.deepEqual(logs.filter((row) => row.event === "subscription_trial_release_failed"), [{ event: "subscription_trial_release_failed", fields: { jobId: "j", reason: "subscription-store-conflict" } }]);
});

test("a verified exit hands the trial's attempt to settleTrial after observe; other exits, and a failed settlement, change nothing (issue #960)", async () => {
	const snapshot = { provider: "openai", connectionId: "chatgpt", ownerHost: "worker-one", accountGroup: "group", generation: 1, adapter: "openai-chatgpt" };
	const clean = { code: 0, exitLineCode: 0, exitAuth: "verified", aborted: false, tokens: { metered: true, calls: 1, output: 3 }, usage: { v: 1, models: [{ provider: "openai", model: "primary", calls: 1, output: 3 }] } };
	const overloaded = { ...clean, code: 1, exitLineCode: 1, toolsStarted: true, replaySafe: false, providerFailure: { kind: "overloaded" } };
	for (const [result, expected] of [[clean, 1], [{ ...clean, code: 2, exitLineCode: 2 }, 1], [overloaded, 1], [{ ...clean, exitAuth: "unverified" }, 0], [{ ...clean, exitLineCode: 1 }, 0], [{ ...clean, aborted: true }, 0], [{ ...clean, code: 137, exitLineCode: 137 }, 0]]) {
		const settled = [];
		const logs = [];
		const order = [];
		const runtime = {
			inspectPolicy: async () => ({ ok: true }), check: async () => ({ ok: true, managed: [{ id: "chatgpt", provider: "openai" }] }),
			prepare: async () => ({ ok: true, snapshots: [snapshot] }), validate: async () => true, observe: async () => { order.push("observe"); },
			settleTrial: async (job, r, snapshots, options) => { order.push("settle"); settled.push({ job: `${job.provider}/${job.model}`, code: r.code, snapshots, options }); if (expected && settled.length === 1 && result === clean) throw Object.assign(new Error("store offline"), { code: "subscription-store-conflict" }); return []; },
		};
		const fixture = pickupFixture({ data: { fallbackModels: undefined }, extraDeps: { subscriptionRuntime: runtime, log: (event, fields) => logs.push({ event, fields }) }, container: async () => result });
		const outcome = await fixture.run().then((value) => value, (error) => error);
		assert.equal(settled.length, expected, JSON.stringify(result));
		if (!expected) continue;
		assert.deepEqual(settled[0], { job: primary, code: result.code, snapshots: [snapshot], options: { attemptId: `${modelAttemptIdOf("pi-jobs", "j")}:0:0` } });
		if (result === overloaded) {
			assert.deepEqual(order, ["observe", "settle"], "a refusal the code-1 branch records drops the trial before it is settled");
			assert.equal(outcome.name, "InfraRetry", "an exit 1 is retried as before");
		}
		if (result === clean) {
			assert.equal(outcome.outcome, "completed", "a settlement that threw never fails a run that ended well");
			assert.deepEqual(logs.filter((row) => row.event === "subscription_trial_settle_failed"), [{ event: "subscription_trial_settle_failed", fields: { jobId: "j", reason: "subscription-store-conflict" } }]);
		}
	}
});
