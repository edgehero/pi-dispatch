import assert from "node:assert/strict";
import { test } from "node:test";
import { getBuiltinClassifierModels, getBuiltinImageModels, getBuiltinModel, getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { stream as anthropicStream } from "@earendil-works/pi-ai/api/anthropic-messages";
import { stream as responsesStream } from "@earendil-works/pi-ai/api/openai-responses";
import { stream as completionsStream } from "@earendil-works/pi-ai/api/openai-completions";
import { RELAY_PROVIDERS } from "../src/model-relay-contract.mjs";
import { createRelayReader, grantCost, relayCostMicros, relayModel } from "../src/model-relay-usage.mjs";

const sse = (events, named = false) => events.map((event) => `${named ? `event: ${event.type}\n` : ""}data: ${JSON.stringify(event)}\n\n`).join("");
const context = { messages: [{ role: "user", content: [{ type: "text", text: "hi" }], timestamp: 0 }] };
/** pi's own reading of these bytes: its usage, with its price. */
async function piReads(stream, model, text) {
	const fetch = async () => new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
	const message = await stream(model, context, { apiKey: "sk-test-key-0000", fetch }).result();
	assert.notEqual(message.stopReason, "error", message.errorMessage);
	return message.usage;
}
/** The relay's, over the same bytes cut into pieces of 7, so no line arrives whole. */
function relayReads(kind, text, { stream = true } = {}) {
	const reader = createRelayReader(kind, { stream });
	const bytes = Buffer.from(text);
	for (let at = 0; at < bytes.length; at += 7) reader.push(bytes.subarray(at, at + 7));
	return reader.end();
}
function same(found, usage, { provider, model }) {
	assert.deepEqual([found.usage.input, found.usage.output, found.usage.cacheRead, found.usage.cacheWrite], [usage.input, usage.output, usage.cacheRead, usage.cacheWrite]);
	assert.equal(relayCostMicros({ provider, model, found }), Math.ceil(usage.cost.total * 1e6 - 1e-6));
}

const anthropicEvents = (usage, last) => [
	{ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage } },
	{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
	{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "é \"usage\": {\"input_tokens\": 9}" } },
	{ type: "content_block_stop", index: 0 },
	{ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: last },
	{ type: "message_stop" },
];

test("Anthropic: the relay reads and prices an answer as pi does, cache writes of an hour included, and an answer's own words change nothing", async () => {
	const model = getBuiltinModel("anthropic", "claude-haiku-5-5");
	for (const [first, last] of [
		[{ input_tokens: 1200, output_tokens: 3, cache_read_input_tokens: 5000, cache_creation_input_tokens: 900, cache_creation: { ephemeral_5m_input_tokens: 500, ephemeral_1h_input_tokens: 400 } }, { output_tokens: 412 }],
		[{ input_tokens: 10, output_tokens: 1 }, { input_tokens: 250_000, output_tokens: 90, cache_read_input_tokens: null }],
	]) {
		const text = sse(anthropicEvents(first, last), true);
		same(relayReads("anthropic", text), await piReads(anthropicStream, model, text), { provider: "anthropic", model: model.id });
	}
});

test("OpenAI: the relay reads and prices a response as pi does, on each service tier", async () => {
	const model = getBuiltinModel("openai", "gpt-5.5");
	const id = "resp_1";
	for (const tier of ["default", "flex", "priority"]) {
		const response = { id, object: "response", status: "completed", model: model.id, service_tier: tier, output: [], usage: { input_tokens: 9000, input_tokens_details: { cached_tokens: 4000 }, output_tokens: 700, output_tokens_details: { reasoning_tokens: 300 }, total_tokens: 9700 } };
		const text = sse([{ type: "response.created", response: { ...response, status: "in_progress", usage: null } }, { type: "response.completed", response }], true);
		same(relayReads("responses", text), await piReads(responsesStream, model, text), { provider: "openai", model: model.id });
	}
});

test("OpenRouter: what it says it billed is taken over the list price, as pi does, with a key of ours and with the operator's own", async () => {
	const model = getBuiltinModel("openrouter", "openai/gpt-5.5");
	const chunk = (more) => ({ id: "gen-1", object: "chat.completion.chunk", model: model.id, choices: [], ...more });
	for (const billing of [{}, { cost: 0.0123, is_byok: false }, { cost: 0.0006, is_byok: true, cost_details: { upstream_inference_cost: 0.02 } }, { cost: 0.5, is_byok: true }]) {
		const usage = { prompt_tokens: 3000, completion_tokens: 200, total_tokens: 3200, prompt_tokens_details: { cached_tokens: 1000, cache_write_tokens: 500 }, ...billing };
		const text = `: OPENROUTER PROCESSING\n\n${sse([chunk({ choices: [{ index: 0, delta: { role: "assistant", content: "hi" }, finish_reason: null }] }), chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }), chunk({ usage })])}data: [DONE]\n\n`;
		same(relayReads("completions", text), await piReads(completionsStream, model, text), { provider: "openrouter", model: model.id });
	}
});

test("a whole answer in JSON is read too, and one that says nothing, is cut off or is no JSON says so", () => {
	const usage = { input_tokens: 10, output_tokens: 5 };
	assert.deepEqual(relayReads("anthropic", JSON.stringify({ type: "message", model: "claude-haiku-5-5", usage }), { stream: false }).usage, { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 });
	assert.equal(relayReads("completions", sse([{ choices: [] }])), null, "a client that did not ask for usage");
	assert.equal(relayReads("completions", "<html>no</html>", { stream: false }), null);
	assert.equal(relayReads("responses", `data: {"type":"response.completed","response":{"usage":{"input_`), null, "cut off");
	assert.equal(relayReads("responses", `data: ${JSON.stringify({ type: "response.completed", response: { usage: { input_tokens: 7, output_tokens: 1 } } })}`).usage.input, 7, "a last line with no line end");
});

test("a price in the operator's models.json is taken over the catalog's, and a model neither knows has no price", () => {
	const found = { usage: { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, reported: null, tier: null };
	assert.equal(relayCostMicros({ provider: "openai", model: "house-model", found }), null);
	assert.equal(relayCostMicros({ provider: "openai", model: "house-model", found, cost: { input: 2, output: 4, cacheRead: 0, cacheWrite: 0 } }), 2_000_000);
	assert.equal(relayModel("openai", "constructor"), null);
});

test("every path pi calls at a provider the relay serves is one it passes on", () => {
	const path = { "anthropic-messages": "/v1/messages", "openai-responses": "/responses", "openai-completions": "/chat/completions", "openai-decisions": "/decisions", "typesafe-system-one": "/systemone", "openrouter-images": "/images", "openrouter-chat-images": "/chat/completions" };
	for (const [name, provider] of Object.entries(RELAY_PROVIDERS)) {
		const models = [...getBuiltinModels(name), ...getBuiltinClassifierModels(name), ...getBuiltinImageModels(name)];
		assert.ok(models.length > 0, name);
		for (const model of models) {
			assert.ok(Object.hasOwn(path, model.api), `${name}: pi serves ${model.id} on ${model.api}, which the relay does not know`);
			const url = new URL(`${model.baseUrl}${path[model.api]}`);
			assert.equal(url.origin, provider.origin);
			assert.ok(provider.routes.some((row) => row.path === url.pathname), `${name}: ${url.pathname}`);
		}
	}
});

test("one id that is a chat model and a classifier is priced by the route the call took, and a grant's price for the one is not the other's", () => {
	const found = { usage: { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0 }, reported: null, tier: null, model: null };
	const both = getBuiltinClassifierModels("openai").find((model) => getBuiltinModels("openai").some((chat) => chat.id === model.id && chat.cost.output !== model.cost.output));
	assert.ok(both, "the catalog still has one");
	const chat = getBuiltinModel("openai", both.id);
	const at = (usage) => relayCostMicros({ provider: "openai", model: both.id, found: { ...found, usage: { ...found.usage, input: 1000, output: 1000 } }, usage });
	assert.deepEqual([at("responses"), at("decisions")], [chat, both].map(({ cost }) => Math.ceil(1000 * (cost.input + cost.output) - 1e-6)));
	const entry = { costs: { [both.id]: { input: 9 }, "chat-only": { input: 8 } } };
	assert.deepEqual([grantCost(entry, "openai", both.id, "responses"), grantCost(entry, "openai", both.id, "decisions"), grantCost(entry, "openai", "chat-only", "decisions"), grantCost({}, "openai", both.id, "responses")], [{ input: 9 }, null, { input: 8 }, null]);
});

test("a fallback that answered is priced as itself, a long call as it is billed where a cap is judged, and an answer says whether it reached its end", () => {
	const model = getBuiltinModel("anthropic", "claude-fable-5-2");
	const other = model.compat.allowedFallbackModels[0];
	const text = (id) => sse(anthropicEvents({ input_tokens: 1000, output_tokens: 1 }, { output_tokens: 100 }), true).replaceAll("claude-haiku-5-5", id);
	const cost = (id) => relayCostMicros({ provider: "anthropic", model: model.id, found: relayReads("anthropic", text(id)) });
	assert.equal(cost(model.id), Math.ceil(1000 * model.cost.input + 100 * model.cost.output));
	assert.equal(cost(other.model), Math.ceil(1000 * other.cost.input + 100 * other.cost.output));
	assert.equal(cost("somebody-else"), cost(model.id), "as pi prices it");

	assert.equal(model.cost.tiers, undefined, "a model with no long price of its own in the catalog");
	const found = { usage: { input: 250_000, output: 100, cacheRead: 0, cacheWrite: 0 }, reported: null, tier: null, model: null };
	const long = (more) => relayCostMicros({ provider: "anthropic", model: model.id, found, ...more });
	assert.equal(long({}), Math.ceil(250_000 * model.cost.input + 100 * model.cost.output));
	assert.equal(long({ lift: true }), Math.ceil(2 * 250_000 * model.cost.input + 1.5 * 100 * model.cost.output));

	// Both attempts are billed where the first declined on its way; pi, and so the counts, take the last alone.
	const row = (type, id, output) => ({ type, model: id, input_tokens: 1000, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
	const twice = relayReads("anthropic", sse(anthropicEvents({ input_tokens: 1000, output_tokens: 1 }, { output_tokens: 100, iterations: [row("message", model.id, 40), row("fallback_message", other.model, 100)] }), true).replaceAll("claude-haiku-5-5", other.model));
	const both = (more) => relayCostMicros({ provider: "anthropic", model: model.id, found: twice, ...more });
	assert.equal(both({}), cost(other.model));
	assert.equal(both({ lift: true }), Math.ceil(1000 * model.cost.input + 40 * model.cost.output) + cost(other.model));
	assert.equal(relayCostMicros({ provider: "anthropic", model: model.id, lift: true, found: { ...twice, iterations: [{ usage: twice.usage, model: "nobody-knows" }, ...twice.iterations] } }), null);

	const whole = text(model.id);
	assert.equal(relayReads("anthropic", whole).whole, true);
	assert.equal(relayReads("anthropic", whole.slice(0, whole.indexOf("event: message_stop"))).whole, false);
	const chat = 'data: {"model":"gpt-5.5","usage":{"prompt_tokens":5,"completion_tokens":1}}\n\n';
	assert.deepEqual([relayReads("completions", chat).whole, relayReads("completions", `${chat}data: [DONE]\n\n`).whole], [false, true]);
});
