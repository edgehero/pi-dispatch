// Issue #1242: the model a council's settings are priced by is the model a job composes, over the overlay's own files. What a vote of a
// given model is counted at is held to the runner's bound beside that bound (image/runner/test/council-cost.test.mjs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { councilCostOf, councilModelIn, councilVoteMicros } from "../src/council-cost.mjs";
import { parseCouncilSettings } from "../src/council-settings.mjs";
import { builtinChatModels, builtinModel } from "../src/model-catalog.mjs";

const piRoot = dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent")));
const { composeModelProvider } = await import(pathToFileURL(join(piRoot, "core/provider-composer.js")).href);
const RATES = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };

test("a member's model is priced as pi composes it: the catalog's, the overlay's own, and an override over either", () => {
	const [thinker, plain] = ["claude-opus-5-5", "claude-haiku-4-5"];
	const configs = [
		{ apiKey: "K" },
		{ apiKey: "K", baseUrl: "https://proxy.example/v1" },
		{ apiKey: "K", compat: { forceAdaptiveThinking: true } },
		{ apiKey: "K", modelOverrides: { [thinker]: { cost: { output: 90 } }, [plain]: { reasoning: true, thinkingLevelMap: { off: null } } } },
		{ apiKey: "K", modelOverrides: { [thinker]: { maxTokens: 5000, compat: { forceAdaptiveThinking: false } }, [plain]: { reasoning: false } } },
		{ apiKey: "K", models: [{ id: thinker, cost: RATES }, { id: plain, cost: RATES, reasoning: true, thinkingLevelMap: { off: null }, maxTokens: 9000 }] },
		{ apiKey: "K", compat: { maxTokensField: "max_tokens" }, api: "openai-completions", baseUrl: "http://127.0.0.1:9/v1", models: [{ id: thinker, cost: RATES }, { id: plain, cost: RATES, compat: { maxTokensField: "max_completion_tokens" } }] },
	];
	const seen = new Set();
	for (const config of configs) {
		const models = { providers: { anthropic: config } };
		const composed = composeModelProvider("anthropic", { getModels: () => builtinChatModels("anthropic"), auth: {} }, { getProvider: () => config }).getModels();
		for (const id of [thinker, plain]) {
			const said = councilVoteMicros(councilModelIn(models, { provider: "anthropic", id }), { members: 3 });
			assert.deepEqual(said, councilVoteMicros(composed.find((m) => m.id === id), { members: 3 }), `${id} ${JSON.stringify(config)}`);
			seen.add(JSON.stringify(said));
		}
	}
	assert.ok(seen.size > 7, `the cases price ${seen.size} ways, so none of them is the same one again`);
	assert.equal(councilModelIn(null, { provider: "acme", id: "none" }), null);
	assert.deepEqual(councilVoteMicros(councilModelIn(null, { provider: "anthropic", id: thinker }), { members: 2 }), councilVoteMicros(builtinModel("anthropic", thinker), { members: 2 }));
});

test("a cap holds every vote, or some, or not the first, and a model without a price is named", () => {
	const of = { modelOf: (ref) => ({ a: { ...builtinModel("anthropic", "claude-haiku-4-5") }, b: { ...builtinModel("openai", "gpt-5.2") } })[ref.id] ?? null, classifierOf: () => null };
	const council = (over) => parseCouncilSettings({ mode: "shadow", members: [{ role: "risk", model: "x/a" }, { role: "cost", model: "x/b" }], ...over }, "council", "x");
	const at = (over) => councilCostOf(council(over), of);
	const whole = at({ maxCostUsd: "3", dayUsd: "3" });
	assert.equal(whole.calls, 4);
	assert.ok(whole.startMicros > 0 && whole.allMicros > whole.startMicros);
	const usd = (micros) => (micros / 1e6).toFixed(6);
	for (const [micros, holds] of [[whole.allMicros, "all"], [whole.allMicros - 1, "part"], [whole.startMicros, "part"], [whole.startMicros - 1, "none"]]) assert.equal(at({ maxCostUsd: usd(micros) }).holds, holds, String(micros));
	// One round is the first votes alone, so it needs less than both and no less than half of it.
	const once = at({ rounds: 1 });
	assert.equal(once.calls, 2);
	assert.ok(once.allMicros < whole.allMicros);
	const unknown = councilCostOf(council({ members: [{ role: "risk", model: "x/a" }, { role: "cost", model: "x/none" }], decisionModel: "x/jev" }), of);
	assert.deepEqual([unknown.holds, unknown.unknown, unknown.allMicros], ["unknown", ["x/jev", "x/none"], null]);
});
