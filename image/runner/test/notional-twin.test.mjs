import assert from "node:assert/strict";
import { test } from "node:test";
import { callCostBound, createAllowanceGuard, createPolicyGuard, createUsageMeter, makeHardStopStream, notionalCallBound, notionalProviders, notionalTwinEntry, notionalTwinOf, pinPriceTable, resolvePiAiCompat, STOP_MESSAGES, wrapModelRuntime } from "../src/usage-meter.mjs";
import { decideExit, EXIT_POLICY, SUBSCRIPTION_ALLOWANCE } from "../src/outcome.mjs";
import { residentExitFields, RESIDENT_HOLD_SPENT } from "../src/resident.mjs";
import { loadPiAuthStorage } from "../src/model-runtime.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "../src/subscription-routes.mjs";

/**
 * Issue #1397, decision 4: a Google AI Ultra plan call is counted at the Gemini API list price of the same model id,
 * `google/<id>`, since pi prices the plan's models at $0. The route names its twin (subscription-routes.mjs
 * `notionalTwin`); the allowance guard bounds a plan call at the twin's rates before it is sent, and the meter settles it
 * at the twin's price for the tokens it reported, with pi's own calculateCost on the twin's table pinned at install. The
 * call still bills nothing: `cost - costNotional` stays 0, and the cost cap never counts it.
 *
 * The pinned table and pi's function come from the pinned pi (1.9.0) itself, never a hand-written copy, so a pi bump that
 * reprices a twin or drops one fails here. Gated like loader.test.mjs: a skip is NOT a pass, and CI sets
 * PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
let pi;
let importError;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`the notional twin proof is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const PLAN = "google-ai-ultra";
const MODEL = "gemini-4-hydrogen";
const TOKEN = "ya29.synthetic-google-access-0001";
const DOLLAR = 1_000_000;
const instant = 1_800_000_000_000;
const now = () => instant;
const entry = (extra = {}) => ({ provider: PLAN, adapter: PLAN, connectionId: "ultra", generation: 1, expiresAt: instant + 3_600_000, deadlineAt: instant + 1_800_000, notional: true, ...extra });
const context = () => ({ messages: [{ role: "user", content: "Reply with ok.", timestamp: 0 }] });
const flush = () => new Promise((resolve) => setImmediate(resolve));
/** pi's own usage block for a plan call: the counts the call reported, priced by pi at the plan's $0. */
const planUsage = (counts) => ({ cacheWrite: 0, ...counts, totalTokens: Object.values(counts).reduce((sum, value) => sum + value, 0), cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });

/** The job's runtime as the runner builds it (no models.json, an in-memory store), its pinned table and pi's function. */
async function pinned() {
	const AuthStorage = await loadPiAuthStorage();
	const runtime = await pi.ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: AuthStorage.inMemory({}) });
	const compat = await import(resolvePiAiCompat()[0].url);
	return { runtime, prices: pinPriceTable(runtime), calculateCost: compat.calculateCost };
}

/** pi's price of `usage` on `model`, by the very function the meter is handed (a fresh usage block, as pi builds one). */
const piPrice = (calculateCost, model, usage) => calculateCost(model, { ...usage, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }).total;

test("each of the plan's models has a priced twin at the pin, and pi still prices the plan itself at $0", { skip }, async () => {
	const { runtime, prices } = await pinned();
	const routes = SUBSCRIPTION_ROUTE_PROVIDERS.filter((provider) => notionalTwinOf(provider) !== null);
	assert.deepEqual(routes, [PLAN], "the plan is the one route counted at a twin");
	assert.equal(subscriptionRoute(PLAN).notionalTwin, "google");
	for (const provider of routes) {
		const models = runtime.getModels(provider);
		assert.deepEqual(models.map((model) => model.id).sort(), ["gemini-3.5-flash-lite", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-neon", "gemini-helium"], "the plan's five models at the pin");
		for (const model of models) {
			assert.ok(["input", "output", "cacheRead", "cacheWrite"].every((field) => model.cost[field] === 0), `${model.id}: pi prices the plan at $0; once it does not, re-read whether the twin still decides`);
			const twin = notionalTwinEntry(prices, provider, model.id);
			assert.ok(twin, `${provider}/${model.id} has a twin, google/${model.id}, in the pinned table: a pi bump that drops it fails here`);
			const own = runtime.getModels("google").find((row) => row.id === model.id);
			assert.deepEqual(twin.cost, own.cost, "the twin's rates are pi's own for google/<id>");
			assert.ok(own.cost.input > 0 && own.cost.output > 0, `${model.id}: the twin is priced`);
		}
	}
	// Every other route is counted at its own models' prices: no twin, and nothing to look up.
	for (const provider of ["openai", "anthropic", "google", "openrouter", undefined]) assert.equal(notionalTwinEntry(prices, provider, MODEL), undefined, String(provider));
});

test("a plan call's notional bound and settlement equal its google twin's price for the same call and usage, cache included, and the billed part stays 0", { skip }, async () => {
	const { runtime, prices, calculateCost } = await pinned();
	const plan = runtime.getModels(PLAN).find((model) => model.id === MODEL);
	const google = runtime.getModels("google").find((model) => model.id === MODEL);
	const twin = notionalTwinEntry(prices, PLAN, MODEL);
	// The settlement: pi priced the call at $0; the meter recomputes it from the counts at the twin's rates.
	const usage = planUsage({ input: 120_000, output: 4_000, cacheRead: 30_000 });
	const meter = createUsageMeter({ maxTokens: null, notionalProviders: new Set([PLAN]) });
	meter.priceTwins({ prices, calculateCost });
	meter.record(usage, { provider: PLAN, modelId: MODEL });
	const expected = piPrice(calculateCost, google, usage);
	assert.ok(Math.abs(expected - (120_000 * 1.5 + 4_000 * 7.5 + 30_000 * 0.075) / 1e6) < 1e-12, "google/gemini-4-hydrogen at the pin: $1.50 in, $7.50 out, $0.075 cache read per million");
	const snapshot = meter.snapshot();
	assert.equal(snapshot.cost, expected, "the call's cost is the twin's price");
	assert.equal(snapshot.costNotional, expected, "all of it notional");
	assert.equal(snapshot.cost - snapshot.costNotional, 0, "billed: nothing, as any notional call");
	assert.equal(snapshot.unpriced, 0);
	assert.equal(meter.notionalMicros(), Math.ceil(expected * 1e6));
	assert.deepEqual(meter.rows().map((row) => [row.provider, row.model, row.cost, row.notional]), [[PLAN, MODEL, expected, expected]], "and on the call's own row, all of it notional");
	assert.equal(usage.cost.total, 0, "pi's own block is left as pi wrote it");
	// The bound: the call as it is sent (the plan's api, context and options) at the twin's rates, which for a model whose
	// output limit the twin shares is exactly the bound of the same call on google/<id>.
	const options = { maxTokens: 2048 };
	const bound = notionalCallBound("streamSimple", plan, context(), options, twin, {});
	assert.ok(Number.isFinite(bound) && bound > 0);
	assert.equal(bound, callCostBound("streamSimple", google, context(), options, {}));
	// The plan's own output limit decides where it differs from the twin's, and a call with no cap of its own is bounded at the
	// plan's. The catalog had gemini-4-carbon at 65536 on the plan and 32768 on the Gemini API up to pi 1.11.0, and has both at 65536
	// since 1.12.0, so the API's half is set back here.
	const carbon = runtime.getModels(PLAN).find((model) => model.id === "gemini-4-carbon");
	const googleCarbon = { ...runtime.getModels("google").find((model) => model.id === "gemini-4-carbon"), maxTokens: 32_768 };
	assert.equal(carbon.maxTokens, 65_536, "the plan's own limit at the pin");
	const uncapped = notionalCallBound("streamSimple", carbon, context(), {}, notionalTwinEntry(prices, PLAN, "gemini-4-carbon"), {});
	assert.equal(uncapped, callCostBound("streamSimple", { ...googleCarbon, maxTokens: carbon.maxTokens }, context(), {}, {}));
	assert.ok(uncapped > callCostBound("streamSimple", googleCarbon, context(), {}, {}));
});

test("a twin with a tier: a call past its threshold settles and is bounded at the tier's rates, through pi's own function", { skip }, async () => {
	const { runtime, calculateCost } = await pinned();
	const plan = runtime.getModels(PLAN).find((model) => model.id === MODEL);
	// No twin at the pin has a tier, so the table is the test's own: google/<id> with a tier above 200k input tokens.
	const cost = { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0, tiers: [{ inputTokensAbove: 200_000, input: 2, output: 4, cacheRead: 0.2, cacheWrite: 0 }] };
	const prices = new Map([[`google\u0000${MODEL}\u0000google-generative-ai`, { api: "google-generative-ai", cost, compat: undefined }]]);
	const meter = createUsageMeter({ maxTokens: null, notionalProviders: new Set([PLAN]) });
	meter.priceTwins({ prices, calculateCost });
	meter.record(planUsage({ input: 100_000, output: 1_000, cacheRead: 10_000 }), { provider: PLAN, modelId: MODEL });
	const below = (100_000 * 1 + 1_000 * 2 + 10_000 * 0.1) / 1e6;
	assert.ok(Math.abs(meter.snapshot().costNotional - below) < 1e-12, "below the threshold, the base rates");
	meter.record(planUsage({ input: 250_000, output: 1_000, cacheRead: 10_000 }), { provider: PLAN, modelId: MODEL });
	const above = (250_000 * 2 + 1_000 * 4 + 10_000 * 0.2) / 1e6;
	assert.ok(Math.abs(meter.snapshot().costNotional - (below + above)) < 1e-12, "above it (input and cache read together), the tier's");
	const twin = notionalTwinEntry(prices, PLAN, MODEL);
	const big = { messages: [{ role: "user", content: "x".repeat(300_000), timestamp: 0 }] };
	assert.equal(notionalCallBound("streamSimple", plan, big, { maxTokens: 100 }, twin, {}), callCostBound("streamSimple", { ...plan, cost }, big, { maxTokens: 100 }, {}), "the bound reads the tier too");
	assert.ok(notionalCallBound("streamSimple", plan, big, { maxTokens: 100 }, twin, {}) >= Math.ceil((300_000 + 8192) * 2 + 100 * 4));
});

test("a twin that is missing, or priced at zero throughout, is never counted as 0: the allowance refuses the call and the meter reads it unread", { skip }, async () => {
	const { runtime, prices, calculateCost } = await pinned();
	const plan = runtime.getModels(PLAN).find((model) => model.id === MODEL);
	const without = new Map([...prices].filter(([key]) => !key.startsWith(`google\u0000${MODEL}\u0000`)));
	const zero = new Map([...without, [`google\u0000${MODEL}\u0000google-generative-ai`, { api: "google-generative-ai", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tiers: [{ inputTokensAbove: 1, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }] } }]]);
	const twice = new Map([...prices, [`google\u0000${MODEL}\u0000google-vertex`, prices.get(`google\u0000${MODEL}\u0000google-generative-ai`)]]);
	const broken = new Map([...without, [`google\u0000${MODEL}\u0000google-generative-ai`, { api: "google-generative-ai", cost: { input: 1, output: Number.NaN, cacheRead: 0, cacheWrite: 0 } }]]);
	for (const [why, table, fn] of [["no google twin", without, calculateCost], ["a twin priced at zero throughout", zero, calculateCost], ["two twins", twice, calculateCost], ["a twin whose rates are not numbers", broken, calculateCost], ["no table", null, calculateCost], ["no pi function", prices, null], ["a pi function that throws", prices, () => { throw new Error("broken"); }]]) {
		const meter = createUsageMeter({ maxTokens: null, notionalProviders: new Set([PLAN]) });
		meter.priceTwins({ prices: table, calculateCost: fn });
		const logs = [];
		const guard = createAllowanceGuard({ allowanceMicros: 1000 * DOLLAR, notional: new Set([PLAN]), settled: () => meter.notionalMicros(), log: (event, fields) => logs.push([event, fields]), env: {} });
		const twin = notionalTwinEntry(table, PLAN, MODEL);
		if (fn === calculateCost) {
			assert.equal(twin, null, `${why}: no twin`);
			assert.equal(notionalCallBound("streamSimple", plan, context(), { maxTokens: 10 }, twin, {}), Infinity, `${why}: unbounded`);
			assert.equal(guard.admit({ method: "streamSimple", model: plan, args: [context(), { maxTokens: 10 }], twin }), SUBSCRIPTION_ALLOWANCE, `${why}: refused before it is sent`);
			assert.deepEqual(logs, [["subscription_allowance_refused", { why: "unboundable", allowance: 1000 * DOLLAR }]]);
		}
		meter.record(planUsage({ input: 1_000, output: 100 }), { provider: PLAN, modelId: MODEL });
		const snapshot = meter.snapshot();
		assert.equal(meter.notionalMicros(), Infinity, `${why}: the total is known to be short, so the next plan call is refused`);
		assert.deepEqual([snapshot.cost, snapshot.costNotional, snapshot.unpriced, snapshot.unpricedNotional], [0, 0, 1, 1], `${why}: unpriced, and notional, never a price of 0`);
	}
	// A call pi did not settle (a rejected result, no usage block) is unread on the twin too, never priced from zeros.
	const meter = createUsageMeter({ maxTokens: null, notionalProviders: new Set([PLAN]) });
	meter.priceTwins({ prices, calculateCost });
	meter.record(undefined, { provider: PLAN, modelId: MODEL });
	assert.equal(meter.notionalMicros(), Infinity);
	// A count that is not a number at or above 0 is unread too.
	for (const counts of [{ input: -1, output: 1 }, { input: 1, output: Number.NaN }, { input: 1, output: "2" }]) {
		const odd = createUsageMeter({ maxTokens: null, notionalProviders: new Set([PLAN]) });
		odd.priceTwins({ prices, calculateCost });
		odd.record({ ...counts, cacheRead: 0, cacheWrite: 0, totalTokens: 1, cost: { total: 0 } }, { provider: PLAN, modelId: MODEL });
		assert.equal(odd.notionalMicros(), Infinity, JSON.stringify(counts));
	}
	// The table and the function are handed over once: a second call keeps the first.
	const once = createUsageMeter({ maxTokens: null, notionalProviders: new Set([PLAN]) });
	once.priceTwins({ prices, calculateCost });
	once.priceTwins({ prices: zero, calculateCost: () => ({ total: 0 }) });
	once.record(planUsage({ input: 1_000_000, output: 0 }), { provider: PLAN, modelId: MODEL });
	assert.equal(once.notionalMicros(), 1_500_000);
});

test("a plan call that is not notional, and a billed call, are pi's own price as before: the twin is the notional figure alone", { skip }, async () => {
	const { prices, calculateCost } = await pinned();
	const billed = createUsageMeter({ maxTokens: null, notionalProviders: new Set() });
	billed.priceTwins({ prices, calculateCost });
	billed.record(planUsage({ input: 1_000_000, output: 0 }), { provider: PLAN, modelId: MODEL });
	assert.deepEqual([billed.snapshot().cost, billed.snapshot().costNotional, billed.snapshot().unpriced], [0, 0, 0], "no proven subscription: pi's $0, which nobody bills");
	const google = createUsageMeter({ maxTokens: null, notionalProviders: new Set([PLAN]) });
	google.priceTwins({ prices, calculateCost });
	google.record({ input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 1_000_000, cost: { total: 1.5 } }, { provider: "google", modelId: MODEL });
	assert.deepEqual([google.snapshot().cost, google.snapshot().costNotional], [1.5, 0], "an API-key call keeps pi's own price and is billed");
});

/** The job's policy guard as run-job builds it for a plan subscription, over the pinned table and the meter's own total. */
function planPolicy({ meter, allowance, cap = null, bounds = null }) {
	const subscriptions = [entry()];
	const admission = (provider) => provider === PLAN;
	const allowedModels = [{ provider: PLAN, model: MODEL }];
	const notional = notionalProviders({ subscriptions, subscriptionAdmission: admission, allowedModels });
	assert.deepEqual([...notional], [PLAN], "the plan's entry is notional");
	return createPolicyGuard({ maxCostMicros: cap, allowedModels, subscriptions, subscriptionAdmission: admission, env: { [subscriptionRoute(PLAN).env]: TOKEN }, now, notional, allowanceMicros: allowance, settledNotional: () => meter.notionalMicros(), bounds });
}

/** A runtime whose every plan call answers `counts` at pi's $0, under the meter's wrapper over the pinned table. */
async function wrappedPlan({ allowance, cap = null, counts, resident = false }) {
	const { runtime, prices, calculateCost } = await pinned();
	const plan = runtime.getModels(PLAN).find((model) => model.id === MODEL);
	const dispatched = [];
	class FakeRuntime {
		streamSimple(model) {
			dispatched.push(model.id);
			return { result: () => Promise.resolve({ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: planUsage(counts) }) };
		}
	}
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: cap, allowedModels: [{ provider: PLAN, model: MODEL }], notionalProviders: new Set([PLAN]) });
	meter.priceTwins({ prices, calculateCost });
	const guard = planPolicy({ meter, allowance, cap, bounds: resident ? { unresolved: () => meter.state.unresolved } : null });
	const hardStop = makeHardStopStream({ createStream: () => ({ push() {}, end(message) { this.message = message; }, result() { return Promise.resolve(this.message); } }) });
	const layer = wrapModelRuntime({ ModelRuntime: FakeRuntime, meter, hardStop, guard, prices });
	const call = async () => {
		const message = await new FakeRuntime().streamSimple(plan, context(), { maxTokens: 1000 }).result();
		await flush();
		return message;
	};
	return { meter, guard, dispatched, call, restore: () => layer.restore(), google: runtime.getModels("google").find((model) => model.id === MODEL), calculateCost };
}

test("a job with an allowance on the plan is admitted, counts each call at the twin's price, and stops at the allowance after the call that reaches it", { skip }, async () => {
	// $0.10 of allowance; each call settles at the twin's $0.1365 (80k fresh input, 20k cached, 2k output on hydrogen).
	const counts = { input: 80_000, cacheRead: 20_000, output: 2_000 };
	const job = await wrappedPlan({ allowance: 100_000, counts });
	try {
		const first = await job.call();
		assert.equal(first.errorMessage, undefined, "admitted: nothing settled yet");
		const price = piPrice(job.calculateCost, job.google, planUsage(counts));
		assert.ok(Math.abs(price - 0.1365) < 1e-12);
		assert.equal(job.meter.notionalMicros(), 136_500, "settled at the twin's price, past the $0.10 allowance");
		const second = await job.call();
		assert.equal(second.errorMessage, STOP_MESSAGES[SUBSCRIPTION_ALLOWANCE], "the next plan call is refused before it is sent");
		assert.deepEqual(job.dispatched, [MODEL], "one call reached the provider");
		assert.equal(job.meter.state.stopReason, SUBSCRIPTION_ALLOWANCE);
		assert.deepEqual(decideExit({ budgetAborted: false, meterStop: job.meter.state.stopReason }), { code: EXIT_POLICY, reason: "subscription-allowance" });
		const snapshot = job.meter.snapshot();
		assert.deepEqual([snapshot.cost, snapshot.costNotional, snapshot.cost - snapshot.costNotional], [price, price, 0], "billed: nothing");
	} finally {
		job.restore();
	}
	// Under a cost cap too: the plan's calls take nothing from it, so a cap of $0.01 never refuses one.
	const capped = await wrappedPlan({ allowance: 1000 * DOLLAR, cap: 10_000, counts });
	try {
		for (let i = 0; i < 3; i++) assert.equal((await capped.call()).errorMessage, undefined, `call ${i}: the cap counts no notional call`);
		assert.deepEqual(capped.guard.spend(), { spentMicros: 0, inflightMicros: 0 });
		assert.ok(Math.abs(capped.meter.notionalMicros() - 3 * 136_500) <= 1, "three calls at the twin's price, rounded up once");
	} finally {
		capped.restore();
	}
});

test("a resident's day hold bounds the plan's calls by the same figure: its allowance is the hold's rest, and reaching it is the hold spent", { skip }, async () => {
	// A notional session's container gets the day hold's rest as both its cap and its allowance (resident-supervisor.mjs:
	// `maxCostMicros: money.cap`, `allowanceMicros: money.cap` when notional) and a guard with `bounds`.
	const hold = 250_000;
	const counts = { input: 80_000, cacheRead: 20_000, output: 2_000 };
	const resident = await wrappedPlan({ allowance: hold, cap: hold, counts, resident: true });
	try {
		assert.equal((await resident.call()).errorMessage, undefined);
		assert.equal((await resident.call()).errorMessage, undefined, "$0.1365 settled, under the $0.25 hold");
		assert.equal(resident.meter.notionalMicros(), 273_000);
		assert.equal((await resident.call()).errorMessage, STOP_MESSAGES[SUBSCRIPTION_ALLOWANCE], "past the hold: refused before it is sent");
		assert.deepEqual(resident.dispatched, [MODEL, MODEL]);
		const exit = decideExit({ budgetAborted: false, meterStop: resident.meter.state.stopReason });
		assert.deepEqual(residentExitFields(exit), { code: EXIT_POLICY, reason: RESIDENT_HOLD_SPENT }, "the segment ends as its hold spent, and the rest of the day is keyless");
		assert.deepEqual(resident.guard.spend(), { spentMicros: 0, inflightMicros: 0 }, "nothing charged to the cap: the hold is held in no dollar window");
		// What the worker settles the day's ledger by: the line's metered cost, the twin's figure (resident-segments.mjs).
		assert.equal(Math.ceil(resident.meter.snapshot().cost * 1e6), 273_000);
	} finally {
		resident.restore();
	}
});
