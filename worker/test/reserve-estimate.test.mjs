import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateReserve, reserveVerdict, zeroRatedFor } from "../src/reserve-estimate.mjs";
import { effectiveJobOf } from "../src/index.mjs";
import { allowedModelsFrom } from "../src/config.mjs";
import { resolveSettings } from "../src/runtime-settings.mjs";

// Issue #642: the console's reserve figure is the worker's own rule. These pin the inputs the worker reads that the
// estimate must read the same way: the deployment's allowed-model list, overlay over env, and an empty env value.

const USD = 1_000_000;
const forge = { kind: "github", repo: "org/repo", target: { type: "issue", number: 7 }, flow: "fix" };
/** One declared endpoint serving `local-ollama/q` at zero cost: the only zero-rated model here. */
const modelEndpoints = { endpoints: [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 2, keyless: true }], models: { providers: { "local-ollama": { api: "openai-completions", baseUrl: "http://host.docker.internal:11434/v1", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "q" }] } } } };
const local = { ...forge, provider: "local-ollama", model: "q" };

/** Whether the WORKER judges `data` zero-rated under `env`/`overlay`: its own effectiveJobOf, allowed list and check. */
function workerZero(data, { env = {}, overlay = {} } = {}) {
	const settings = resolveSettings({ provider: env.PI_PROVIDER ?? "anthropic", model: env.PI_MODEL ?? "claude-sonnet-5-5", maxTurns: 20, maxCostUsd: env.PI_MAX_COST_USD === "" ? null : (env.PI_MAX_COST_USD ?? null), dailyCostUsd: null, weeklyCostUsd: null, monthlyCostUsd: null }, { overlay });
	return zeroRatedFor(effectiveJobOf(data, settings, allowedModelsFrom(env)), { modelEndpoints }).zeroRated === true;
}

test("PI_ALLOWED_MODELS is respected: a job that may switch to a priced listed model is never shown as $0", () => {
	const env = { PI_MAX_COST_USD: "2", PI_ALLOWED_MODELS: "local-ollama/q,anthropic/claude-sonnet-5-5" };
	const est = estimateReserve(local, { env, modelEndpoints });
	assert.deepEqual(est, { slots: 1, dollarsMicros: 2 * USD, capMicros: 2 * USD, zeroRated: false }, "the cap, because the list holds a hosted model");
	assert.equal(workerZero(local, { env }), false, "and the worker holds the cap for the same job");
	// A list of zero-rated models only: $0, and the worker agrees.
	const onlyLocal = { PI_MAX_COST_USD: "2", PI_ALLOWED_MODELS: "local-ollama/q" };
	assert.equal(estimateReserve(local, { env: onlyLocal, modelEndpoints }).dollarsMicros, 0);
	assert.equal(workerZero(local, { env: onlyLocal }), true);
	// The trigger's own list outranks the deployment's, as in effectiveJobOf.
	assert.equal(estimateReserve({ ...local, models: ["local-ollama/q"] }, { env, modelEndpoints }).dollarsMicros, 0);
	assert.equal(workerZero({ ...local, models: ["local-ollama/q"] }, { env }), true);
});

test("an empty PI_ALLOWED_MODELS is unset, and a list the worker would refuse names the cap (never a smaller figure)", () => {
	assert.equal(estimateReserve(local, { env: { PI_MAX_COST_USD: "2", PI_ALLOWED_MODELS: "" }, modelEndpoints }).dollarsMicros, 0, "empty: no list, the main model alone");
	assert.deepEqual(estimateReserve(local, { env: { PI_MAX_COST_USD: "2", PI_ALLOWED_MODELS: "local-ollama/q, anthropic/x" }, modelEndpoints }), { slots: 1, dollarsMicros: 2 * USD, capMicros: 2 * USD, zeroRated: false });
});

test("overlay over env, per key: the overlay's maxCostUsd and model win over PI_MAX_COST_USD and PI_MODEL", () => {
	const env = { PI_MAX_COST_USD: "2", PI_PROVIDER: "anthropic", PI_MODEL: "claude-sonnet-5-5" };
	assert.equal(estimateReserve(forge, { overlay: { maxCostUsd: "0.75" }, env }).capMicros, 750_000, "the overlay's cap, not env's");
	// The overlay names the zero-rated model; env names a hosted one. The overlay's is the one the job runs, so $0.
	const overlay = { provider: "local-ollama", model: "q" };
	assert.equal(estimateReserve(forge, { overlay, env, modelEndpoints }).dollarsMicros, 0);
	assert.equal(workerZero(forge, { overlay, env }), true, "the worker runs the overlay's model too");
	// And the other way round: env's zero-rated model is outranked by the overlay's hosted one.
	const envLocal = { PI_MAX_COST_USD: "2", PI_PROVIDER: "local-ollama", PI_MODEL: "q" };
	const hosted = { provider: "anthropic", model: "claude-sonnet-5-5" };
	assert.equal(estimateReserve(forge, { overlay: hosted, env: envLocal, modelEndpoints }).dollarsMicros, 2 * USD);
	assert.equal(workerZero(forge, { overlay: hosted, env: envLocal }), false);
	// The job's own model outranks both.
	assert.equal(estimateReserve(local, { overlay: hosted, env, modelEndpoints }).dollarsMicros, 0);
});

test("an empty PI_MAX_COST_USD is unset: no cap and no throw, so the overlay's cap or none applies", () => {
	assert.deepEqual(estimateReserve(forge, { env: { PI_MAX_COST_USD: "" } }), { slots: 1, dollarsMicros: null, capMicros: null, zeroRated: false });
	assert.equal(estimateReserve(forge, { env: { PI_MAX_COST_USD: "" }, overlay: { maxCostUsd: "1" } }).capMicros, USD);
	assert.equal(estimateReserve({ ...forge, maxCostUsd: "0.5" }, { env: { PI_MAX_COST_USD: "" } }).capMicros, 500_000, "a trigger-only cap applies alone");
});

test("issue #1008: named notional providers make a job that reaches only them hold nothing, keep its cap, and say so; a billed route keeps the cap's figure", () => {
	const env = { PI_MAX_COST_USD: "150" };
	const claude = { ...forge, provider: "anthropic", model: "claude-opus-5-5", models: ["anthropic/claude-opus-5-5"] };
	const notional = new Set(["anthropic"]);
	assert.deepEqual(estimateReserve(claude, { env, notional }), { slots: 1, dollarsMicros: 0, capMicros: 150 * USD, zeroRated: false, unreserved: true });
	assert.equal(reserveVerdict({ ...claude, maxCostMicros: 150 * USD }, { notional }).reserve, "none", "the worker's own rule agrees");
	// An auxiliary on an API key is a billed route, and so is a job with no finite list: the cap, as before.
	assert.deepEqual(estimateReserve({ ...claude, models: ["anthropic/claude-opus-5-5", "openrouter/qwen-max"], auxiliaryModels: ["openrouter/qwen-max"] }, { env, notional }), { slots: 1, dollarsMicros: 150 * USD, capMicros: 150 * USD, zeroRated: false });
	assert.equal(estimateReserve({ ...claude, models: undefined }, { env, notional }).dollarsMicros, 150 * USD);
	// No providers named (a status that could not be read): the cap's figure, never a smaller one.
	assert.deepEqual(estimateReserve(claude, { env }), { slots: 1, dollarsMicros: 150 * USD, capMicros: 150 * USD, zeroRated: false });
	assert.equal(estimateReserve(claude, { env, notional: new Set() }).dollarsMicros, 150 * USD);
});

test("issue #1457: a random pool job reports its pool composition before the draw, and its own billing kind once drawn", () => {
	const env = { PI_MAX_COST_USD: "2" };
	const notional = new Set(["anthropic", "google-ai-ultra"]);
	const mixed = {
		...forge,
		flow: "strong",
		maxCostUsd: "2",
		modelSelection: { strategy: "random", candidates: ["anthropic/claude-opus-4-6", "google-ai-ultra/gemini-3.5-flash-lite", "openrouter/openai/gpt-5"] },
	};
	const beforeMixed = estimateReserve(mixed, { env, notional });
	assert.equal(beforeMixed.dollarsMicros, 2 * USD);
	assert.equal(beforeMixed.unreserved, undefined);
	assert.deepEqual(beforeMixed.pool, {
		mixed: true,
		billedProviders: ["openrouter"],
		planProviders: ["anthropic", "google-ai-ultra"],
		zeroRatedCount: 0,
		candidates: 3,
		name: "strong",
	});

	// All-plan pool: holds no dollars in dollar windows and names its plan providers.
	const planOnly = {
		...forge,
		flow: "plans",
		maxCostUsd: "2",
		modelSelection: { strategy: "random", candidates: ["anthropic/claude-opus-4-6", "google-ai-ultra/gemini-3.5-flash-lite"] },
	};
	const beforePlan = estimateReserve(planOnly, { env, notional });
	assert.equal(beforePlan.unreserved, true);
	assert.equal(beforePlan.dollarsMicros, 0);
	assert.equal(beforePlan.pool.mixed, false);
	assert.deepEqual(beforePlan.pool.planProviders, ["anthropic", "google-ai-ultra"]);
	assert.deepEqual(beforePlan.pool.billedProviders, []);

	// Once drawn on a plan: keeps the drawn model, no pool, unreserved.
	const drawnPlan = estimateReserve(mixed, { env, notional, drawn: { provider: "google-ai-ultra", model: "gemini-3.5-flash-lite" } });
	assert.equal(drawnPlan.pool, undefined);
	assert.equal(drawnPlan.unreserved, true);
	assert.equal(drawnPlan.dollarsMicros, 0);
	assert.deepEqual(drawnPlan.drawn, { provider: "google-ai-ultra", model: "gemini-3.5-flash-lite", ref: "google-ai-ultra/gemini-3.5-flash-lite" });

	// Once drawn on an API key: keeps the drawn model, no pool, holds the cap.
	const drawnPaid = estimateReserve(mixed, { env, notional, drawn: { provider: "openrouter", model: "openai/gpt-5" } });
	assert.equal(drawnPaid.pool, undefined);
	assert.equal(drawnPaid.unreserved, undefined);
	assert.equal(drawnPaid.dollarsMicros, 2 * USD);
	assert.deepEqual(drawnPaid.drawn, { provider: "openrouter", model: "openai/gpt-5", ref: "openrouter/openai/gpt-5" });
});
