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
	// A conversation that is under way: thoughts, a tool's call and answer with a picture, and tools that came later.
	const under = (model) => ({ systemPrompt: "Work.", tools, messages: [
		user("look"),
		{ role: "assistant", api: model.api, provider: model.provider, model: model.id, stopReason: "toolUse", timestamp: 0, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			content: [{ type: "thinking", thinking: "hm", thinkingSignature: model.api === "openai-responses" ? JSON.stringify({ type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "hm" }], encrypted_content: "abc" }) : "sig" }, { type: "text", text: "I read it" }, { type: "toolCall", id: "call_1|fc_1", name: "read", arguments: { path: "a", type: "item_reference" } }] },
		{ role: "toolResult", toolCallId: "call_1|fc_1", toolName: "read", isError: false, timestamp: 0, content: [{ type: "text", text: "word" }, ...(model.input?.includes("image") ? [{ type: "image", mimeType: "image/png", data: png(40, 30, 200) }] : [])] },
		user([{ type: "text", text: "and now" }]),
	] });
	let seen = 0;
	const near = [];
	for (const provider of Object.keys(RELAY_PROVIDERS)) {
		for (const model of getBuiltinModels(provider)) {
			const cases = [[short, {}], [short, { maxTokens: 500 }], [short, { reasoning: "high" }], [short, { reasoning: "low", maxTokens: 900 }], [long, { maxTokens: 500, cacheRetention: "long", sessionId: "s1" }]];
			if (model.input?.includes("image")) cases.push([photo, { maxTokens: 500 }]);
			cases.push([under(model), { maxTokens: 500, reasoning: "low", sessionId: `s-${model.id}` }]);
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
		{ thread: { type: "continue", previous_message_id: "msg_1" } }, { thread: { previous_message_id: "msg_1" } }, { thread: { type: "create", previous_message_id: "msg_1" } },
	]) assert.ok(at(body) >= full, JSON.stringify(body));
	assert.ok(at({ tools: [{ name: "read", input_schema: {} }, { type: "bash_20250124", name: "bash" }] }) < full / 10, "a tool the job runs itself is only its words");
	// pi goes on in a thread the provider holds: the relay saw how large that answer's was. Of any other it knows nothing.
	const replyTokens = (id) => (id === "msg_1" ? 50_000 : undefined);
	assert.equal(at({ thread: { type: "continue", previous_message_id: "msg_1" } }, { replyTokens }), Math.ceil((100 + 1_024 + 50_000) * listed.cost.cacheWrite + listed.cost.output));
	for (const thread of [{ type: "continue", previous_message_id: "msg_2" }, { type: "continue" }]) assert.ok(at({ thread }, { replyTokens }) >= full, JSON.stringify(thread));
	const content = (part) => ({ messages: [{ role: "user", content: [part] }] });
	assert.ok(at(content({ type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERg==" } })) >= full, "a few KB of PDF can be a hundred pages");
	assert.ok(at(content({ type: "a_kind_of_next_year", ref: "r" })) >= full);
	assert.ok(at(content({ type: "document", source: { type: "text", media_type: "text/plain", data: "words" } })) < full / 10, "a document of plain words is its words");
	const gpt = getBuiltinModel("openai", "gpt-5.5");
	const responses = (body) => relayCallBound({ provider: "openai", usage: "responses", model: "gpt-5.5", body: { model: "gpt-5.5", max_output_tokens: 16, ...body }, bytes: 100, replyTokens: (id) => (id === "resp_1" ? 40 : undefined) }).micros;
	const most = Math.floor(gpt.contextWindow * gpt.cost.input);
	for (const body of [{ input: [{ type: "item_reference", id: "msg_1" }] }, { input: [{ id: "msg_1" }] }, { input: [{ role: "user", content: [{ type: "input_file", filename: "a.pdf", file_data: "data:application/pdf;base64,JVBERg==" }] }] }, { previous_response_id: "resp_2", input: "go on" }]) assert.ok(responses(body) >= most, JSON.stringify(body));
	assert.ok(responses({ previous_response_id: "resp_1", input: [{ role: "user", content: "go on" }] }) < most / 10);
	const chat = relayCallBound({ provider: "openrouter", usage: "completions", model: "openai/gpt-5.5", body: { model: "openai/gpt-5.5", max_tokens: 1, messages: [{ role: "user", content: [{ type: "video_url", video_url: { url: "https://example.com/a.mp4" } }] }] }, bytes: 100 }).micros;
	const read = Math.floor(getBuiltinModel("openrouter", "openai/gpt-5.5").contextWindow * getBuiltinModel("openrouter", "openai/gpt-5.5").cost.input);
	assert.ok(chat >= read, "a film by its address");
	// What a part or its message calls itself on the outside hides nothing that it holds.
	const says = (message) => relayCallBound({ provider: "openrouter", usage: "completions", model: "openai/gpt-5.5", body: { model: "openai/gpt-5.5", max_tokens: 1, messages: [{ role: "user", ...message }] }, bytes: 100 }).micros;
	const pdf = "data:application/pdf;base64,JVBERg==";
	const file = { type: "file", file: { filename: "a.pdf", file_data: pdf } };
	const png = { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } };
	for (const message of [
		{ content: [file] }, { type: "tool_use", content: [file] }, { type: "image_url", content: [file] }, { type: "image_url", image_url: png.image_url, content: [file] },
		{ content: [{ file: file.file }] }, { content: { file: file.file } }, { content: [{ video_url: { url: "https://example.com/a.mp4" } }] }, { content: [{ input_audio: { data: "a", format: "mp3" } }] }, { content: [{ of: "a kind nobody named" }] },
		{ content: [{ ...png, file: file.file }] }, { content: [{ type: "text", text: "a", video_url: { url: "https://example.com/a.mp4" } }] },
		{ content: [{ type: "image_url", image_url: { url: pdf } }] }, { content: [{ type: "image_url", image_url: pdf }] }, { content: [{ type: "image_url", image_url: { url: "https://example.com/a" } }] }, { content: [{ type: "image_url" }] },
	]) assert.ok(says(message) >= read, JSON.stringify(message));
	for (const message of [{ content: [png] }, { content: [{ type: "text", text: "a" }, png] }, { content: "a" }, { role: "assistant", content: null, tool_calls: [{ id: "c", type: "function", function: { name: "a", arguments: "{\"file\":\"a\"}" } }] }]) assert.ok(says(message) < read / 2, JSON.stringify(message));
	assert.ok(at(content({ type: "image", source: { type: "base64", media_type: "application/pdf", data: "JVBERg==" } })) >= full);
	// Anthropic and OpenAI read a picture at an address and nothing else, so it counts as the most a picture can be.
	const inline = at(content({ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } }));
	assert.ok(inline < full / 5 && at(content({ type: "image", source: { type: "url", url: "https://example.com/a" } })) >= inline, "by its address no less than by its bytes");
	assert.ok(at(content({ type: "image", source: { type: "url", url: "https://example.com/a" } })) < full / 5);
	assert.ok(at(content({ type: "image", source: { type: "file", file_id: "file_1" } })) >= full);
	const seen = (image_url) => responses({ input: [{ role: "user", content: [{ type: "input_image", image_url }] }] });
	assert.ok(seen("https://example.com/a") >= seen("data:image/png;base64,iVBORw0KGgo=") && seen("https://example.com/a") < most / 2);
	assert.ok(seen("ftp://example.com/a") >= most);
	assert.ok(at(content({ type: "text", text: "a", citations: [{ type: "char_location", cited_text: "a", document_index: 0, start_char_index: 0, end_char_index: 1 }] })) < full / 10, "a citation is only its words");
	assert.ok(at({ tools: [{ name: "a", input_schema: { properties: { file: { type: "a_word_of_its_own" } } }, input_examples: [{ file: "a" }] }] }) < full / 10, "what describes a tool is only its words");
	// OpenAI bills what it kept of a model's thoughts, however little of it the request holds.
	for (const none of [undefined, null, "", false]) assert.ok(responses({ input: [{ type: "reasoning", id: "rs_1", summary: [], encrypted_content: none }] }) >= most, String(none));
	assert.ok(responses({ input: [{ type: "reasoning", id: "rs_1", summary: [], encrypted_content: "gAAA" }] }) < most / 10);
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

test("a request is bounded only where all it asks for has a price here", () => {
	const at = (provider, usage, model) => (body) => relayCallBound({ provider, usage, model, body: { model, ...body }, bytes: 100 }).micros;
	const claude = at("anthropic", "anthropic", "claude-opus-5-5");
	const ask = (body) => claude({ max_tokens: 10, messages: [], ...body });
	const plain = ask({});
	assert.ok(plain > 0 && Number.isFinite(plain));
	for (const body of [{ speed: "standard" }, { inference_geo: "global" }, { service_tier: "auto" }, { mcp_servers: null }, { tools: [{ name: "a", input_schema: {} }] }]) assert.equal(ask(body), plain, JSON.stringify(body));
	for (const body of [
		{ speed: "fast" }, { inference_geo: "us" }, { service_tier: "priority" }, { service_tier: "next-year" }, { container: "c" }, { a_key_of_next_year: 1 },
		{ context_management: { edits: [{ type: "compact_20260112" }] } }, { fallbacks: [{ model: "claude-opus-4-8", speed: "fast" }] },
		{ tools: [{ type: "web_search_20250305", name: "web_search" }] }, { tools: [{ type: "advisor_20260301", name: "advisor", model: "claude-opus-5-5" }] },
		{ tools: [{ name: "a", input_schema: {}, model: "claude-opus-5-5" }] }, { messages: [{ role: "user", content: [{ type: "added", tools: [{ type: "next_year_1" }] }] }] },
	]) assert.equal(ask(body), Infinity, JSON.stringify(body));
	const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "" } };
	const pictures = (more) => ask({ messages: [{ role: "user", content: [{ ...image, ...more }] }] });
	assert.ok(pictures({ cache_control: { type: "ephemeral", ttl: "1h" } }) > 1.5 * pictures({}), "a picture kept for an hour is dearer, as words are");
	assert.equal(ask({ messages: [{ role: "assistant", content: [{ type: "tool_use", id: "t", name: "a", input: { file_id: "f", tools: ["b"] } }] }] }), plain, "a tool's own arguments ask for nothing");

	const chat = at("openai", "completions", "gpt-5.5");
	assert.equal(chat({ max_completion_tokens: 10, service_tier: "priority" }), Math.ceil(2.5 * chat({ max_completion_tokens: 10 })));
	for (const body of [{ web_search_options: {} }, { audio: { voice: "a" } }, { prediction: { type: "content", content: "a" } }]) assert.equal(chat(body), Infinity, JSON.stringify(body));
	assert.equal(at("openai", "responses", "gpt-5.5")({ prompt: { id: "p" } }), Infinity);
	assert.equal(at("openai", "responses", "gpt-5.5")({ max_output_tokens: 20, input: [{ type: "additional_tools", tools: [{ type: "web_search" }] }] }), Infinity);
});

test("at OpenRouter a free model costs nothing, and a name that picks a model has no price before its answer", () => {
	const at = (model, more = {}) => relayCallBound({ provider: "openrouter", usage: "completions", model, body: { model, messages: [], max_tokens: 10, ...more.body }, bytes: 100, cost: more.cost ?? null });
	const free = getBuiltinModels("openrouter").filter((model) => Object.values(model.cost).every((value) => value === 0));
	const picks = free.filter((model) => at(model.id).alone === true).map((model) => model.id);
	for (const id of ["auto", "openrouter/auto", "openrouter/fusion", "openrouter/pareto-code", "typesafe/jev-router"]) assert.ok(picks.includes(id), id);
	assert.deepEqual(picks.filter((id) => id.endsWith(":free") || id === "openrouter/free"), []);
	assert.deepEqual(at("openrouter/free"), { micros: 0, output: 0 });
	assert.equal(at("openai/gpt-5.5", { body: { models: ["openrouter/auto"] } }).alone, true);
	const priced = at("openrouter/auto", { cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 } });
	assert.ok(priced.alone === undefined && priced.micros > 0, "with a price of the operator's own it is a model like another");
	const bound = { micros: 5_000_000, output: 0, alone: true, as: at("openrouter/auto").as };
	const charge = (reported, more = {}) => relayCharge({ bound, found: { usage: { output: 1 }, reported }, answered: true, cut: false, price: () => 0, ...more });
	assert.equal(charge({ cost: 0 }), 0);
	// One that broke off before its cost: the most it can have been on the model that answered, never all that is left of the cap.
	const small = getBuiltinModel("openrouter", "openai/gpt-5.5");
	const as = charge(null, { found: null, named: "openai/gpt-5.5", cut: true });
	assert.equal(as, at("openai/gpt-5.5").micros);
	assert.ok(as > 10 * small.cost.output && as < 50_000, String(as));
	const dearest = charge(null, { found: null, cut: true });
	for (const model of getBuiltinModels("openrouter")) assert.ok(!(at(model.id).micros > dearest), `${model.id} costs more than the dearest`);
	assert.ok(dearest < 5_000_000);
	for (const named of ["openrouter/auto", "nobody/knows"]) assert.equal(charge(null, { named }), dearest, named);
	assert.equal(relayCharge({ bound: { ...bound, micros: 7 }, found: null, answered: true, cut: true, price: () => 0 }), 7, "and never more than the room it took");
});
