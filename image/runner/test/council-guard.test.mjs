// Issue #1240 (DES-DOLLAR-RESERVE-AND-SETTLE): the cost guard of a council's job and of every other, over pi's own catalog and the
// requests pi builds from it. Nothing is sent: each request is taken before it leaves.
import assert from "node:assert/strict";
import { test } from "node:test";
import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { completeSimple } from "@earendil-works/pi-ai/compat";
import { callCostBound, callOutputBound, councilCostBound, councilOutputBound, createPolicyGuard, thinkingInTheCap } from "../src/usage-meter.mjs";

// The guard of every job but a council's is the one it always was: a call that thinks is bounded by all its model may write.
const CATALOG = getBuiltinProviders().flatMap((provider) => getBuiltinModels(provider)).filter((m) => m.type === undefined || m.type === "chat");
const SMALL = { systemPrompt: "s", messages: [{ role: "user", content: "hi", timestamp: 0 }] };
const LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"];

test("over pi's whole catalog, a call that thinks outside a council is bounded by its model's whole output, as before councils", () => {
	assert.ok(CATALOG.length > 1000, String(CATALOG.length));
	let thinking = 0;
	for (const m of CATALOG) for (const maxTokens of [500, 4000, 1_000_000]) for (const apiKey of [undefined, "sk-test"]) {
		const asked = { maxTokens, ...(apiKey ? { apiKey } : {}) };
		for (const bound of [callCostBound, callOutputBound]) {
			const whole = Math.max(bound("streamSimple", m, SMALL, asked, {}), bound("streamSimple", m, SMALL, { ...asked, maxTokens: Math.max(maxTokens, m.maxTokens) }, {}));
			for (const reasoning of LEVELS) { thinking++; assert.equal(bound("streamSimple", m, SMALL, { ...asked, reasoning }, {}), whole, `${m.provider}/${m.id} ${reasoning} ${maxTokens}`); }
		}
	}
	assert.ok(thinking > 30_000);
	// And the guard itself: the one option that says a council's is handed over by a council's job alone.
	const opus = CATALOG.find((m) => m.provider === "anthropic" && m.id === "claude-opus-5-5");
	const call = { method: "streamSimple", model: opus, args: [SMALL, { maxTokens: 4000, reasoning: "low" }], priced: opus };
	const admits = (over) => createPolicyGuard({ maxCostMicros: 500_000, env: {}, ...over }).admit(call) === null;
	assert.deepEqual([admits({}), admits({ council: false }), admits({ council: true })], [false, false, true]);
});

test("a council's own bound counts thinking inside the cap on Anthropic's, Google's and OpenAI's own hosts alone, where pi sends that cap as it is", async () => {
	const lower = CATALOG.filter((m) => LEVELS.some((reasoning) => councilCostBound("streamSimple", m, SMALL, { maxTokens: 4000, reasoning, apiKey: "sk-test" }, {}) !== callCostBound("streamSimple", m, SMALL, { maxTokens: 4000, reasoning, apiKey: "sk-test" }, {})));
	assert.deepEqual([...new Set(lower.map((m) => new URL(m.baseUrl).hostname))].sort(), ["api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com", "{location}-aiplatform.googleapis.com"]);
	assert.ok(lower.length > 60 && lower.every(thinkingInTheCap), String(lower.length));
	const opus = CATALOG.find((m) => m.provider === "anthropic" && m.id === "claude-opus-5-5");
	const own = (over, model = opus) => thinkingInTheCap({ ...model, ...over });
	const gpt = { api: "openai-completions", baseUrl: "https://api.openai.com/v1" };
	const vertex = { api: "google-vertex", baseUrl: "https://europe-west4-aiplatform.googleapis.com" };
	assert.deepEqual([own({}), own(gpt), own(vertex), own({ ...vertex, baseUrl: "https://aiplatform.googleapis.com" })], [true, true, true, true]);
	for (const over of [{ compat: {} }, { compat: { forceAdaptiveThinking: "yes" } }, { baseUrl: "http://api.anthropic.com" }, { baseUrl: "https://api.anthropic.com:8443" }, { baseUrl: "https://api.anthropic.com.example.org" }, { baseUrl: "https://llm.example.org/api.anthropic.com" }, { baseUrl: undefined }, { ...gpt, baseUrl: "https://openrouter.ai/api/v1" }, { ...gpt, api: "azure-openai-responses" }, { api: "bedrock-converse-stream" }, { api: "mistral-conversations", baseUrl: "https://api.mistral.ai" }, { ...vertex, baseUrl: "https://aiplatform.googleapis.com.example.org" }, { ...vertex, baseUrl: "https://x.aiplatform.googleapis.com" }, { api: undefined }]) assert.equal(own(over), false, JSON.stringify(over));
	assert.equal(thinkingInTheCap(undefined), false);
	// The cap on the wire is the cap that was asked, at every level: taken from the request pi builds, before it is sent.
	for (const m of lower) for (const reasoning of ["low", "max"]) {
		let sent = null;
		await completeSimple({ ...m, compat: { ...m.compat, allowedFallbackModels: undefined } }, SMALL, { maxTokens: 4000, reasoning, apiKey: "sk-test", maxRetries: 0, env: { GOOGLE_CLOUD_PROJECT: "p", GOOGLE_CLOUD_LOCATION: "l" }, onPayload: (body) => { sent = JSON.parse(JSON.stringify(body)); throw new Error("taken"); } });
		const cap = sent?.max_tokens ?? sent?.max_output_tokens ?? sent?.max_completion_tokens ?? sent?.config?.maxOutputTokens ?? sent?.generation_config?.max_output_tokens;
		assert.equal(cap, 4000, `${m.provider}/${m.id} at ${reasoning}`);
		const [free, bound] = [{ ...m, cost: { input: 0, output: 1, cacheRead: 0, cacheWrite: 0 }, compat: { ...m.compat, allowedFallbackModels: undefined } }, 4000];
		assert.ok(councilOutputBound("streamSimple", free, SMALL, { maxTokens: 4000, reasoning, apiKey: "sk-test" }, {}) >= bound);
	}
});
