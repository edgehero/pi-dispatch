import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { getBuiltinClassifierModels, getBuiltinImageModels, getBuiltinModel, getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { streamSimple as anthropicSimple } from "@earendil-works/pi-ai/api/anthropic-messages";
import { streamSimple as responsesSimple } from "@earendil-works/pi-ai/api/openai-responses";
import { streamSimple as completionsSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { callCostBound, councilCostBound, taskDraftCostBound } from "../../image/runner/src/usage-meter.mjs";
import { RELAY_PROVIDERS } from "../src/model-relay-contract.mjs";
import { relayCallBound, relayCharge } from "../src/model-relay-cap.mjs";

const SIMPLE = { "anthropic-messages": anthropicSimple, "openai-responses": responsesSimple, "openai-completions": completionsSimple };
const tools = [{ name: "read", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }];
const user = (content) => ({ role: "user", content, timestamp: 0 });
/** A real 40 x 30 PNG's head, and enough behind it that its bytes read as tokens would be more than any cap holds. */
const png = (width, height, bytes) => {
	const head = Buffer.alloc(bytes);
	Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(head);
	head.writeUInt32BE(width, 16);
	head.writeUInt32BE(height, 20);
	return head.toString("base64");
};

/** What pi puts on the wire for one call: the path and the body, as the relay would get them. */
async function piSends(model, context, options) {
	let sent = null;
	const fetch = async (url, init) => {
		sent ??= { path: new URL(url).pathname, text: String(init.body) };
		return new Response(JSON.stringify({ error: { message: "no" } }), { status: 400, headers: { "content-type": "application/json" } });
	};
	let final;
	await SIMPLE[model.api](model, context, { apiKey: "sk-test-key-0000", maxRetries: 0, fetch, ...options, onPayload: (payload) => { final = payload; } }).result();
	assert.notEqual(sent, null, `${model.provider}/${model.id}: pi sent nothing`);
	return { ...sent, final };
}
const boundOf = (model, { path, text }, more = {}) => relayCallBound({ provider: model.provider, usage: RELAY_PROVIDERS[model.provider].routes.find((row) => row.path === path).usage, model: model.id, body: JSON.parse(text), bytes: Buffer.byteLength(text), ...more });

test("the two copies of the rule for pictures are one", () => {
	const copy = (path) => readFileSync(new URL(path, import.meta.url));
	assert.ok(copy("../src/picture-tokens.mjs").equals(copy("../../image/runner/src/picture-tokens.mjs")));
	assert.doesNotMatch(copy("../src/picture-tokens.mjs").toString(), /^import /m);
});

test("no call pi makes on a model of the pinned catalog is bounded above the meter's own bound, whatever it asks for, and none is left without one", async () => {
	const short = { systemPrompt: "Work.", messages: [user("hi")], tools };
	const long = { systemPrompt: "Work.", messages: [user("word ".repeat(60_000))], tools };
	const photo = { systemPrompt: "Look.", messages: [user([{ type: "text", text: "what" }, { type: "image", mimeType: "image/png", data: png(1600, 1200, 600_000) }])], tools };
	let seen = 0;
	const near = [];
	for (const provider of Object.keys(RELAY_PROVIDERS)) {
		for (const model of getBuiltinModels(provider)) {
			const cases = [[short, {}], [short, { maxTokens: 500 }], [short, { reasoning: "high" }], [short, { reasoning: "low", maxTokens: 900 }], [long, { maxTokens: 500, cacheRetention: "long", sessionId: "s1" }]];
			if (model.input?.includes("image")) cases.push([photo, { maxTokens: 500 }]);
			for (const [context, options] of cases) {
				const sent = await piSends(model, context, options);
				const meter = callCostBound("streamSimple", model, context, options, {}, sent.final);
				const { micros } = boundOf(model, sent);
				assert.ok(micros <= meter, `${provider}/${model.id} ${JSON.stringify(options)}: relay ${micros}, meter ${meter}`);
				assert.equal(Number.isFinite(micros), Number.isFinite(meter), `${provider}/${model.id} ${JSON.stringify(options)}`);
				if (meter > 0) near.push(micros / meter);
				seen += 1;
			}
		}
	}
	assert.ok(seen > 2000, `${seen} calls`);
	// Not only below: a bound that forgot the output or the prices would pass the line above.
	assert.ok(near.toSorted((a, b) => a - b)[Math.floor(near.length / 2)] > 0.5, "half of them are within a factor two");
});

test("a council's votes and a draft of a task, which the meter bounds closer, are not refused by the relay either", async () => {
	const context = { systemPrompt: "Judge.", messages: [user("a request")], tools };
	for (const [provider, id] of [["anthropic", "claude-opus-5-5"], ["anthropic", "claude-haiku-5-5"], ["openai", "gpt-5.5"]]) {
		const model = getBuiltinModel(provider, id);
		const options = { maxTokens: 700, reasoning: "low" };
		const sent = await piSends(model, context, options);
		for (const meter of [councilCostBound, taskDraftCostBound]) assert.ok(boundOf(model, sent).micros <= meter("streamSimple", model, context, options, {}, sent.final), `${id} ${meter.name}`);
	}
});

test("a bound is what the request can cost at the model's own prices, dearer with a cache of an hour, more answers, a fallback or a price of the operator's", () => {
	const model = "claude-haiku-5-5";
	const { cost } = getBuiltinModel("anthropic", model);
	const at = (body, more = {}) => relayCallBound({ provider: "anthropic", usage: "anthropic", model, body, bytes: 1_000, ...more });
	const input = 1_000 + 1_024;
	const plain = at({ model, max_tokens: 200 });
	assert.deepEqual(plain, { micros: Math.ceil(input * Math.max(cost.input, cost.cacheWrite) + 200 * cost.output), output: 200 });
	assert.equal(at({ model, max_tokens: 200, system: [{ type: "text", text: "a", cache_control: { type: "ephemeral", ttl: "1h" } }] }).micros, Math.ceil(input * 2 * cost.input + 200 * cost.output));
	assert.equal(at({ model, max_tokens: 200 }, { cost: { input: 100, output: 0, cacheRead: 0, cacheWrite: 0 } }).micros, input * 100);
	assert.equal(at({ model, max_tokens: 200 }, { cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }).micros, 0);
	const fallback = getBuiltinModel("anthropic", "claude-opus-4-8").cost;
	assert.equal(at({ model, max_tokens: 200, fallbacks: [{ model: "claude-opus-4-8" }] }).micros, Math.ceil(input * fallback.cacheWrite + 200 * fallback.output));
	assert.equal(at({ model, max_tokens: 200, fallbacks: [{ model: "nobody-knows" }] }).micros, Infinity);
	const chat = (body) => relayCallBound({ provider: "openai", usage: "completions", model: "gpt-5.5", body: { model: "gpt-5.5", ...body }, bytes: 1_000 });
	assert.equal(chat({ max_completion_tokens: 100, n: 3 }).output, 300);
	assert.equal(chat({ max_completion_tokens: 100, max_tokens: 400 }).output, 400);
	for (const body of [{ max_completion_tokens: "100" }, { max_completion_tokens: 100, n: 0 }]) assert.equal(chat(body).micros, Infinity, JSON.stringify(body));
	assert.equal(chat({}).output, getBuiltinModel("openai", "gpt-5.5").maxTokens, "no cap named is the model's own");
});

test("what a request reads that is not in it counts as the most the model can read", () => {
	const model = "claude-haiku-5-5";
	const listed = getBuiltinModel("anthropic", model);
	const at = (body, more = {}) => relayCallBound({ provider: "anthropic", usage: "anthropic", model, body: { model, max_tokens: 1, messages: [], ...body }, bytes: 100, ...more }).micros;
	const full = Math.floor(listed.contextWindow * listed.cost.cacheWrite);
	assert.ok(at({}) < full / 10);
	for (const body of [
		{ tools: [{ type: "web_search_20250305", name: "web_search" }] },
		{ mcp_servers: [{ url: "https://example.com" }] },
		{ messages: [{ role: "user", content: [{ type: "document", source: { type: "url", url: "https://example.com/a.pdf" } }] }] },
		{ messages: [{ role: "user", content: [{ type: "document", source: { type: "file", file_id: "f" } }] }] },
		{ thread: { type: "continue", previous_message_id: "msg_1" } },
	]) assert.ok(at(body) >= full, JSON.stringify(body));
	assert.ok(at({ tools: [{ name: "read", input_schema: {} }, { type: "bash_20250124", name: "bash" }] }) < full / 10, "a tool the job runs itself is only its words");
	// pi goes on in a thread the provider holds: the relay saw how large the last answer's was.
	const went = at({ thread: { type: "continue", previous_message_id: "msg_1" } }, { largest: 50_000 });
	assert.equal(went, Math.ceil((100 + 1_024 + 50_000) * listed.cost.cacheWrite + listed.cost.output));
});

test("pictures a model makes have no bound, and a classifier only where its words are free", () => {
	const image = getBuiltinImageModels("openrouter").find((model) => Object.values(model.cost ?? {}).some((value) => value > 0));
	assert.equal(relayCallBound({ provider: "openrouter", usage: "images", model: image.id, body: { model: image.id }, bytes: 10 }).micros, Infinity);
	for (const provider of ["openai", "openrouter"]) for (const model of getBuiltinClassifierModels(provider)) {
		const { micros } = relayCallBound({ provider, usage: "decisions", model: model.id, body: { model: model.id, input: "a" }, bytes: 10 });
		assert.equal(Number.isFinite(micros), Number.isFinite(callCostBound("classify", model, { input: "a" }, {}, {})), model.id);
	}
});

test("a call that ended counts what it cost, its bound where nobody can tell, and nothing where nobody answered", () => {
	const bound = { micros: 900, output: 50 };
	const found = { usage: { input: 10, output: 3, cacheRead: 0, cacheWrite: 0 } };
	const price = (read) => read.usage.input + 10 * read.usage.output;
	const charge = (more) => relayCharge({ bound, found, answered: true, cut: false, price, ...more });
	assert.equal(charge({}), 40);
	assert.equal(charge({ cut: true }), 510, "all it could still have written");
	assert.equal(charge({ found: null }), 900);
	assert.equal(charge({ found: null, answered: false }), 0);
	assert.equal(charge({ price: () => null }), 900);
});
