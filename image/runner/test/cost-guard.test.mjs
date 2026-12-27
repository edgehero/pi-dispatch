import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { test } from "node:test";
import {
	ANTHROPIC_INPUT_HOSTS,
	anthropicInputTrusted,
	BOUND_OVERHEAD_TOKENS,
	callCostBound,
	callOutputBound,
	LONG_CONTEXT_TOKENS,
	completionsOwnServer,
	IMAGE_RESIZE_MAX,
	IMAGE_TOKEN_CEILINGS,
	SAMPLING_SAFE_KEYS,
	createCostGuard,
	createPolicyGuard,
	createUsageMeter,
	installProcessUsageMeter,
	makeHardStopStream,
	meterStopHandler,
	policyEnforcement,
	PRICED_APIS,
	VIRTUAL_MODEL_API,
	wrapModelRuntime,
	wrapProviderStreams,
	DISPATCH_MARK,
	dispatchToken,
	COST_WAIT,
	COST_WAIT_IDLE_MS,
	COST_WAIT_TICK_MS,
	makeDeferredStream,
	WAIT_ABORTED_MESSAGE,
} from "../src/usage-meter.mjs";
import { COST_CAP, COST_REFUSALS, MODEL_NOT_ALLOWED, TOKEN_BUDGET } from "../src/outcome.mjs";
import { dollarSettlement } from "../../../worker/src/dollar-budget.mjs";
import { AZURE_GPT_5_4, CODEX_LUNA, FABLE_5, GPT_5_4, GPT_5_5, GPT_6_1_CODEX, GPT_6_3_ASTRA, GPT_6_3_ASTRA_CODEX, OPUS_4_5 } from "./helpers/catalog-models.mjs";

/**
 * Issue #501, part 2: the per-job cost cap, checked before every provider call (REQ-TOKEN-ACCOUNTING-AND-CAPS (d),
 * DES-DOLLAR-RESERVE-AND-SETTLE). PURE, like usage-meter.test.mjs: no pi import, no filesystem. The catalog rows
 * priced here are copies, held to the pinned catalog by pinned-api.test.mjs; every expected number is worked by
 * hand in its assertion message, so a wrong bound reads as arithmetic, not as a mystery integer.
 */

/** A context whose JSON is exactly `bytes` long, so inputBound is bytes + BOUND_OVERHEAD_TOKENS. */
function contextOfBytes(bytes) {
	const context = { m: "x".repeat(bytes - 8) };
	assert.equal(Buffer.byteLength(JSON.stringify(context)), bytes);
	return context;
}
/** The context whose inputBound is exactly `tokens`. */
const inputOf = (tokens) => contextOfBytes(tokens - BOUND_OVERHEAD_TOKENS);
const NO_ENV = Object.freeze({});

const FLAT = Object.freeze({ id: "flat", api: "openai-completions", provider: "local", baseUrl: "http://127.0.0.1:1", cost: { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 0 }, contextWindow: 32768, maxTokens: 1000, compat: { maxTokensField: "max_tokens" } });

test("callCostBound: a flat model is input bytes + overhead at the dearest input rate, plus its output cap", () => {
	assert.equal(BOUND_OVERHEAD_TOKENS, 8192);
	assert.equal(callCostBound("streamSimple", FLAT, inputOf(10_000), {}, NO_ENV), 10_000 * 1 + 1000 * 2, "no maxTokens asked: the model's 1000");
	assert.equal(callCostBound("streamSimple", FLAT, inputOf(10_000), { maxTokens: 100 }, NO_ENV), 10_000 + 100 * 2, "openai-completions sends a positive maxTokens");
	assert.equal(callCostBound("streamSimple", FLAT, inputOf(10_000), { maxTokens: 0 }, NO_ENV), Infinity, "0 is not sent (`if (options?.maxTokens)`), so the operator's server has no cap (#507)");
	assert.equal(callCostBound("streamSimple", { ...FLAT, provider: "groq", baseUrl: "https://api.groq.com/openai/v1" }, inputOf(10_000), { maxTokens: 0 }, NO_ENV), 12_000, "on a catalog host no cap is the hosted server's own limit: the model's");
	// The byte bound is NOT the window: a context past contextWindow still costs its bytes.
	assert.equal(callCostBound("streamSimple", FLAT, inputOf(100_000), {}, NO_ENV), 100_000 + 2000, "contextWindow 32768 does not cap the input bound");
	// Bytes, not characters: a 3-byte character counts 3.
	const wide = { m: "€".repeat(1000) };
	assert.equal(callCostBound("streamSimple", FLAT, wide, {}, NO_ENV), (8 + 3000 + 8192) * 1 + 2000);
});

test("callCostBound: gpt-5.4's tier applies once the input bound passes 272k, and the responses multiplier is 2", () => {
	// openai on api.openai.com with no `sk-` key in the options: max_output_tokens may be dropped (Sign in with
	// ChatGPT), so the output bound is the model's 128000 whatever the caller asked.
	assert.equal(callCostBound("streamSimple", GPT_5_4, inputOf(200_000), { maxTokens: 100 }, NO_ENV), (200_000 * 2.5 + 128_000 * 15) * 2, "base rates: (500000 + 1920000) x 2");
	assert.equal(callCostBound("streamSimple", GPT_5_4, inputOf(300_000), {}, NO_ENV), (300_000 * 5 + 128_000 * 22.5) * 2, "tier above 272k: (1500000 + 2880000) x 2");
	assert.equal(callCostBound("streamSimple", GPT_5_4, inputOf(272_000), {}, NO_ENV), (272_000 * 2.5 + 128_000 * 15) * 2, "exactly 272k is not above the tier's threshold");
	// An `sk-` key the caller passed: max_output_tokens is sent, so the caller's cap bounds the output.
	assert.equal(callCostBound("streamSimple", GPT_5_4, inputOf(200_000), { maxTokens: 100, apiKey: "sk-test" }, NO_ENV), (200_000 * 2.5 + 100 * 15) * 2);
});

test("callCostBound: GPT-6.3 Astra bounds API and ChatGPT calls at their own output limit and tier (#1403)", () => {
	for (const model of [GPT_6_3_ASTRA, GPT_6_3_ASTRA_CODEX]) {
		assert.equal(callCostBound("streamSimple", model, inputOf(272_000), { maxTokens: 4096 }, NO_ENV), (272_000 * 10 + 128_000 * 40) * 2, "without a metered API key the request may omit its output cap; cache writes cost 10, output 40, service tier at most x2");
		assert.equal(callCostBound("streamSimple", model, inputOf(300_000), { maxTokens: 4096 }, NO_ENV), (300_000 * 20 + 128_000 * 60) * 2, "above 272k: cache writes 20 and output 60, including ChatGPT's unbounded output");
	}
	assert.equal(callCostBound("streamSimple", GPT_6_3_ASTRA, inputOf(10_000), { maxTokens: 4096, apiKey: "sk-test" }, NO_ENV), (10_000 * 10 + 4096 * 40) * 2, "an API key sends max_output_tokens and bounds output at 4096");
});

test("callCostBound: opus-4.5 prices a 1h cache write at 2 x input only when retention is long, resolved as pi does", () => {
	const short = 100_000 * 6.25 + 64_000 * 25; // cacheWrite 6.25 is the dearest input-side rate
	const long = 100_000 * 10 + 64_000 * 25; // 2 x input 5 = 10
	const ctx = inputOf(100_000);
	assert.equal(callCostBound("streamSimple", OPUS_4_5, ctx, {}, NO_ENV), short);
	assert.equal(callCostBound("streamSimple", OPUS_4_5, ctx, { cacheRetention: "long" }, NO_ENV), long, "options.cacheRetention");
	assert.equal(callCostBound("streamSimple", OPUS_4_5, ctx, { env: { PI_CACHE_RETENTION: "long" } }, NO_ENV), long, "options.env.PI_CACHE_RETENTION");
	assert.equal(callCostBound("streamSimple", OPUS_4_5, ctx, {}, { PI_CACHE_RETENTION: "long" }), long, "the process env");
	assert.equal(callCostBound("streamSimple", OPUS_4_5, ctx, { cacheRetention: "short" }, { PI_CACHE_RETENTION: "long" }), short, "an explicit cacheRetention wins over the env");
	assert.equal(callCostBound("streamSimple", OPUS_4_5, ctx, { env: { PI_CACHE_RETENTION: "short" } }, { PI_CACHE_RETENTION: "long" }), short, "options.env wins over the process env (getProviderEnvValue's ||)");
	assert.equal(callCostBound("streamSimple", { ...OPUS_4_5, api: "bedrock-converse-stream" }, ctx, { cacheRetention: "long" }, NO_ENV), long, "bedrock reports cacheWrite1h too");
	assert.equal(callCostBound("streamSimple", { ...FLAT, cost: OPUS_4_5.cost, maxTokens: 64_000 }, ctx, { cacheRetention: "long" }, NO_ENV), short, "no other api writes a 1h entry");
});

test("callCostBound: the synthetic long-context tier above 200k on the two Anthropic apis, for a table with no tiers", () => {
	// 2 x input, cache read and cache write, 1.5 x output: input 10, output 37.5, cacheRead 1, cacheWrite 12.5.
	assert.equal(callCostBound("streamSimple", OPUS_4_5, inputOf(300_000), {}, NO_ENV), 300_000 * 12.5 + 64_000 * 37.5);
	assert.equal(callCostBound("streamSimple", OPUS_4_5, inputOf(300_000), { cacheRetention: "long" }, NO_ENV), 300_000 * 20 + 64_000 * 37.5, "1h write at 2 x the tier's input");
	assert.equal(callCostBound("streamSimple", OPUS_4_5, inputOf(200_000), {}, NO_ENV), 200_000 * 6.25 + 64_000 * 25, "exactly 200k is not above it");
	// A catalog tier, where one exists, is the price: no synthetic one on top.
	const tiered = { ...OPUS_4_5, cost: { ...OPUS_4_5.cost, tiers: [{ inputTokensAbove: 500_000, input: 7, output: 30, cacheRead: 0.7, cacheWrite: 8.75 }] } };
	assert.equal(callCostBound("streamSimple", tiered, inputOf(300_000), {}, NO_ENV), 300_000 * 6.25 + 64_000 * 25);
	// Not on other apis.
	assert.equal(callCostBound("streamSimple", { ...FLAT, maxTokens: 10 }, inputOf(300_000), {}, NO_ENV), 300_000 + 20);
});

test("callCostBound: gpt-5.5 uses the responses multiplier; current codex models never send maxTokens", () => {
	const gpt55 = (200_000 * 5 + 128_000 * 30) * 2.5;
	assert.equal(callCostBound("streamSimple", GPT_5_5, inputOf(200_000), {}, NO_ENV), gpt55);
	assert.equal(callCostBound("streamSimple", GPT_6_1_CODEX, inputOf(200_000), {}, NO_ENV), (200_000 * 2.5 + 128_000 * 10) * 2);
	assert.equal(callCostBound("streamSimple", GPT_6_1_CODEX, inputOf(200_000), { maxTokens: 100 }, NO_ENV), (200_000 * 2.5 + 128_000 * 10) * 2, "codex puts no max_output_tokens on the request");
	assert.equal(callCostBound("streamSimple", CODEX_LUNA, inputOf(10_000), {}, NO_ENV), (10_000 * 0.125 + 128_000 * 0.5) * 2, "any other codex model: x 2");
});

test("callCostBound: azure applies no service-tier multiplier, and raises the output to 16 like openai-responses", () => {
	assert.equal(callCostBound("streamSimple", AZURE_GPT_5_4, inputOf(10_000), { maxTokens: 1 }, NO_ENV), 10_000 * 2.5 + 16 * 15, "x 1, and 1 token asked is 16 sent");
	assert.equal(callCostBound("streamSimple", AZURE_GPT_5_4, inputOf(10_000), { maxTokens: 100 }, NO_ENV), 10_000 * 2.5 + 100 * 15);
	const custom = { ...GPT_5_4, baseUrl: "http://127.0.0.1:1/v1" }; // not api.openai.com: max_output_tokens is sent
	assert.equal(callCostBound("streamSimple", custom, inputOf(10_000), { maxTokens: 1 }, NO_ENV), (10_000 * 2.5 + 16 * 15) * 2);
	assert.equal(callCostBound("streamSimple", { ...custom, compat: { supportsMaxOutputTokens: false } }, inputOf(10_000), { maxTokens: 1 }, NO_ENV), (10_000 * 2.5 + 128_000 * 15) * 2, "a model that does not send max_output_tokens");
});

test("callCostBound: an Anthropic model's fallback rates are tables too", () => {
	// fable-5's two fallbacks are cheaper today, so its own table is the bound.
	assert.equal(callCostBound("streamSimple", FABLE_5, inputOf(100_000), {}, NO_ENV), 100_000 * 12.5 + 128_000 * 50);
	// Nothing guarantees that: a dearer fallback is the bound.
	const cheap = { ...FABLE_5, cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } };
	assert.equal(callCostBound("streamSimple", cheap, inputOf(100_000), {}, NO_ENV), 100_000 * 12.5 * 0.5 + 128_000 * 25, "the opus fallback: 6.25 and 25");
	// And a fallback's own long-context tier.
	assert.equal(callCostBound("streamSimple", cheap, inputOf(300_000), {}, NO_ENV), 300_000 * 12.5 + 128_000 * 37.5);
});

test("callCostBound: reasoning raises the output to the model's cap; classify is input only, or unboundable", () => {
	assert.equal(callCostBound("streamSimple", OPUS_4_5, inputOf(100_000), { maxTokens: 1000 }, NO_ENV), 100_000 * 6.25 + 1000 * 25);
	assert.equal(callCostBound("streamSimple", OPUS_4_5, inputOf(100_000), { maxTokens: 1000, reasoning: "high" }, NO_ENV), 100_000 * 6.25 + 64_000 * 25, "a thinking budget can lift maxTokens up to model.maxTokens");
	assert.equal(callCostBound("streamSimple", { ...OPUS_4_5, maxTokens: undefined }, inputOf(100_000), { maxTokens: 1000, reasoning: "high" }, NO_ENV), Infinity, "no model cap to raise to");
	assert.equal(callCostBound("classify", { ...FLAT, cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }, inputOf(10_000), {}, NO_ENV), 10_000);
	assert.equal(callCostBound("classify", FLAT, inputOf(10_000), {}, NO_ENV), Infinity, "an output rate with no output bound");
});

test("callCostBound: openai-decisions (pi 1.1.0) is input only, tiered, and counts each classifier image at OpenAI's ceiling", () => {
	// gpt-6-luna as the pinned catalog files it: input 0.1, 0.2 above 272k, output 0. pi 1.6.1 prices cache reads and
	// writes at the input rate of each table; the bound takes the dearest of the three, so the number does not move.
	const luna = { id: "gpt-6-luna", api: "openai-decisions", provider: "openai", baseUrl: "https://api.openai.com/v1", input: ["text", "image"], cost: { input: 0.1, output: 0, cacheRead: 0.1, cacheWrite: 0.1, tiers: [{ inputTokensAbove: 272_000, input: 0.2, output: 0, cacheRead: 0.2, cacheWrite: 0.2 }] } };
	assert.equal(callCostBound("classify", luna, inputOf(10_000), {}, NO_ENV), Math.ceil(10_000 * 0.1));
	assert.equal(callCostBound("classify", luna, inputOf(300_000), {}, NO_ENV), Math.ceil(300_000 * 0.2), "the tier above 272k");
	// pi 1.6.1's GitHub Copilot gpt-6-luna-decisions: the same api and the same table, on Copilot's host.
	const copilotLuna = { ...luna, id: "gpt-6-luna-decisions", provider: "github-copilot", baseUrl: "https://api.individual.githubcopilot.com" };
	assert.equal(callCostBound("classify", copilotLuna, inputOf(10_000), {}, NO_ENV), Math.ceil(10_000 * 0.1));
	assert.equal(callCostBound("classify", copilotLuna, inputOf(300_000), {}, NO_ENV), Math.ceil(300_000 * 0.2), "the tier above 272k");
	// A classify context carries its images at the top level; each counts at the api's ceiling even under an id no family names.
	const image = { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" };
	const context = { state: { pr: 1 }, images: [image, image], questions: { ok: { type: "bool", instructions: "ok?", criteria: {} } } };
	const bytes = Buffer.byteLength(JSON.stringify(context));
	const blockBytes = Buffer.byteLength(JSON.stringify(image));
	const custom = { ...luna, id: "luna-custom", cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } };
	assert.equal(callCostBound("classify", custom, context, {}, NO_ENV), bytes + 8192 + 2 * (48_169 - blockBytes));
});

test("callCostBound: all-zero rates are 0, an unpriced api or a broken table is Infinity", () => {
	const zero = { ...FLAT, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
	const cycle = {};
	cycle.self = cycle;
	assert.equal(callCostBound("streamSimple", zero, inputOf(10_000), {}, NO_ENV), 0);
	assert.equal(callCostBound("streamSimple", zero, cycle, {}, NO_ENV), 0, "a zero-rated model never needs the context");
	assert.equal(callCostBound("streamSimple", { ...zero, maxTokens: undefined }, inputOf(10_000), {}, NO_ENV), 0);
	assert.equal(callCostBound("streamSimple", { ...FLAT, api: "pi-messages" }, inputOf(10_000), {}, NO_ENV), Infinity, "pi-messages prices itself");
	assert.equal(callCostBound("streamSimple", { ...FLAT, api: "llama-cpp-classify" }, inputOf(10_000), {}, NO_ENV), Infinity);
	assert.equal(callCostBound("streamSimple", FLAT, cycle, {}, NO_ENV), Infinity, "a context that does not serialise");
	assert.equal(callCostBound("streamSimple", { ...FLAT, maxTokens: undefined }, inputOf(10_000), {}, NO_ENV), Infinity, "no output bound at all");
	for (const broken of [{ input: 1, output: 2, cacheRead: 0 }, { input: Number.NaN, output: 2, cacheRead: 0, cacheWrite: 0 }, { input: -1, output: 2, cacheRead: 0, cacheWrite: 0 }, { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, tiers: [{ input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }] }]) {
		assert.equal(callCostBound("streamSimple", { ...FLAT, cost: broken }, inputOf(10_000), {}, NO_ENV), Infinity, JSON.stringify(broken));
	}
	assert.equal(PRICED_APIS.length, 13);
	assert.ok(Object.isFrozen(PRICED_APIS));
});

test("issue #1119: an image output rate bounds every output token, whatever tier applies; it is a rate like the others", () => {
	// pi 1.7.0's calculateCost prices image tokens at the model's imageOutput and the rest of the output at the table's
	// output, and takes every output token as an image token when the provider reports no split. So a table's output
	// is bounded at the higher of the two, and imageOutput is read off the base table even when a tier prices the input.
	const painter = { ...FLAT, cost: { ...FLAT.cost, imageOutput: 30 } };
	assert.equal(callCostBound("streamSimple", painter, inputOf(10_000), {}, NO_ENV), 10_000 * 1 + 1000 * 30, "1000 output tokens at 30, not at the table's 2");
	assert.equal(callCostBound("streamSimple", { ...FLAT, cost: { ...FLAT.cost, imageOutput: 1 } }, inputOf(10_000), {}, NO_ENV), 10_000 + 1000 * 2, "a lower image rate leaves the output rate the bound");
	const tiered = { ...FLAT, cost: { ...painter.cost, tiers: [{ inputTokensAbove: 20_000, input: 2, output: 4, cacheRead: 1, cacheWrite: 0 }] } };
	assert.equal(callCostBound("streamSimple", tiered, inputOf(30_000), {}, NO_ENV), 30_000 * 2 + 1000 * 30, "the tier's input, the base table's image rate");
	// A model whose only price is its image rate is not zero-rated, and a classifier with one has an output price.
	const imagesOnly = { ...FLAT, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, imageOutput: 9.8 } };
	assert.equal(callCostBound("streamSimple", imagesOnly, inputOf(10_000), {}, NO_ENV), Math.ceil(1000 * 9.8));
	assert.equal(callCostBound("classify", { ...imagesOnly, api: "openai-decisions" }, inputOf(10_000), {}, NO_ENV), Infinity, "pi exposes no output bound for classify");
	assert.equal(callCostBound("streamSimple", { ...FLAT, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, imageOutput: 0 } }, inputOf(10_000), {}, NO_ENV), 0, "an image rate of 0 leaves the model free");
	for (const imageOutput of [-1, Number.NaN, "30", null]) {
		assert.equal(callCostBound("streamSimple", { ...FLAT, cost: { ...FLAT.cost, imageOutput } }, inputOf(10_000), {}, NO_ENV), Infinity, String(imageOutput));
	}
	// On the synthetic long-context tier the image rate is 1.5 x too: settle lifts such a call to 1.5 x pi's output cost,
	// whose image tokens are priced at imageOutput. Base table: 300k x 1 + 1000 x 30; synthetic: 300k x 2 + 1000 x 45.
	const anthropicPainter = { ...painter, api: "anthropic-messages", provider: "anthropic" };
	assert.equal(callCostBound("streamSimple", anthropicPainter, inputOf(300_000), {}, NO_ENV), 300_000 * 2 + 1000 * 45);
});

test("callCostBound rounds UP to a whole micro-dollar", () => {
	const fractional = { ...FLAT, cost: { input: 0.1, output: 0, cacheRead: 0, cacheWrite: 0 } };
	assert.equal(callCostBound("streamSimple", fractional, inputOf(10_004), {}, NO_ENV), 1001, "1000.4 micro-dollars is 1001, never 1000");
});

// ── The guard ──────────────────────────────────────────────────────────────────────────────────────────

class FakeStream {
	constructor() {
		this.settled = new Promise((resolve, reject) => {
			this.settle = resolve;
			this.fail = reject;
		});
		this.settled.catch(() => {});
	}
	push() {}
	end(message) {
		this.settle(message);
	}
	result() {
		return this.settled;
	}
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
/** A settled, successful call's message: some input (a call reporting none is charged its bound), stopReason stop. */
const message = (cost, extra = {}) => ({ role: "assistant", stopReason: "stop", usage: { input: 10, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 10, ...extra, cost: { total: cost, ...(extra.cost ?? {}) } } });
const call = (model = FLAT) => ({ method: "streamSimple", model, args: [{}, {}] });

test("the guard admits while spent + in-flight + bound stays at or under the cap, and sums parallel calls", async () => {
	const logged = [];
	const guard = createCostGuard({ capMicros: 1000, bound: () => 600, log: (event, fields) => logged.push({ event, fields }) });
	assert.deepEqual([...guard.enforces], [COST_CAP]);
	const first = new FakeStream();
	assert.equal(guard.admit(call()), null, "0 + 0 + 600 <= 1000");
	guard.bind(first);
	assert.equal(guard.state.inflight, 600);
	// The parallel call: judged against the first one's worst case, which has not settled.
	assert.equal(guard.admit(call()), COST_CAP, "0 + 600 + 600 > 1000");
	assert.deepEqual(logged, [{ event: "cost_refused", fields: { bound: 600, spent: 0, inflight: 600, cap: 1000 } }], "numbers only");
	first.end(message(0.0001)); // 100 micro-dollars
	await flush();
	assert.deepEqual([guard.state.spent, guard.state.inflight], [100, 0], "the bound is replaced by the real cost");
	assert.equal(guard.admit(call()), null, "100 + 0 + 600 <= 1000");
	assert.deepEqual(guard.snapshot(), { costCapMicros: 1000, costRefused: 1, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0 });
});

test("the guard's comparison is strictly greater: landing exactly on the cap is allowed", () => {
	const guard = createCostGuard({ capMicros: 1200, bound: () => 600 });
	assert.equal(guard.admit(call()), null);
	guard.bind(new FakeStream());
	assert.equal(guard.admit(call()), null, "0 + 600 + 600 == 1200 is not over the cap");
	guard.bind(new FakeStream());
	assert.equal(guard.admit(call()), COST_CAP, "1800 > 1200");
	// A cap of 0 admits a zero-rated call and nothing else.
	const zero = createCostGuard({ capMicros: 0, bound: () => 0 });
	assert.equal(zero.admit(call()), null);
});

test("the guard refuses what it cannot bound: Infinity, generateImages, streamDeferred", () => {
	const logged = [];
	const guard = createCostGuard({ capMicros: 1_000_000_000, log: (event, fields) => logged.push(fields) });
	assert.equal(guard.admit({ method: "streamSimple", model: { ...FLAT, api: "pi-messages" }, args: [{}, {}] }), COST_CAP);
	assert.equal(guard.admit({ method: "generateImages", model: FLAT, args: [{}, {}] }), COST_CAP);
	assert.equal(guard.admit({ method: "streamDeferred", model: FLAT, args: [{ id: "h" }, {}] }), COST_CAP);
	assert.equal(guard.state.refused, 3);
	for (const fields of logged) assert.deepEqual(fields, { why: "unboundable", spent: 0, inflight: 0, cap: 1_000_000_000 });
	assert.throws(() => createCostGuard({ capMicros: -1 }), /invalid PI_MAX_COST_MICROS/);
});

test("refusedWhy names the FIRST refusal's rule, one of COST_REFUSALS, and null until the guard refuses (#507)", () => {
	// Each rule on its own guard: unboundable, external (fail closed), over-cap.
	const unboundable = createCostGuard({ capMicros: 1_000_000 });
	assert.equal(unboundable.refusedWhy(), null, "nothing refused yet");
	assert.equal(unboundable.admit({ method: "generateImages", model: FLAT, args: [{}, {}] }), COST_CAP);
	assert.equal(unboundable.refusedWhy(), "unboundable");
	const external = createCostGuard({ capMicros: 1_000_000, bound: () => 1, external: () => Number.NaN });
	assert.equal(external.admit(call()), COST_CAP);
	assert.equal(external.refusedWhy(), "external");
	const over = createCostGuard({ capMicros: 1000, bound: () => 600 });
	assert.equal(over.admit(call()), null);
	over.bind(new FakeStream());
	assert.equal(over.refusedWhy(), null, "an admitted call names nothing");
	assert.equal(over.admit(call()), COST_CAP);
	assert.equal(over.refusedWhy(), "over-cap");
	// First wins: the refusal that stopped the job is the one the exit line names, as the meter's stop is.
	assert.equal(over.admit({ method: "generateImages", model: FLAT, args: [{}, {}] }), COST_CAP);
	assert.equal(over.refusedWhy(), "over-cap");
	for (const guard of [unboundable, external, over]) assert.ok(COST_REFUSALS.includes(guard.refusedWhy()));
	// Not in the snapshot: `tokens` on the exit line is numbers only, and stays byte-identical.
	assert.equal(Object.hasOwn(over.snapshot(), "why"), false);
	// The policy guard passes it through, and says null with no cap.
	const policy = createPolicyGuard({ maxCostMicros: 1_000_000, allowedModels: null });
	policy.admit({ method: "streamDeferred", model: FLAT, args: [{ id: "h" }, {}] });
	assert.equal(policy.refusedWhy(), "unboundable");
	assert.equal(createPolicyGuard({ maxCostMicros: null, allowedModels: [{ provider: FLAT.provider, model: FLAT.id }] }).refusedWhy(), null);
});

test("settle: cost rounds up, a cost over its bound counts boundExceeded, and an unknown cost stays charged at the bound", async () => {
	const guard = createCostGuard({ capMicros: 10_000_000, bound: () => 1000 });
	const settleWith = async (outcome) => {
		const stream = new FakeStream();
		assert.equal(guard.admit(call()), null);
		guard.bind(stream);
		outcome(stream);
		await flush();
	};
	await settleWith((s) => s.end(message(0.0000001))); // 0.1 micro-dollar
	assert.equal(guard.state.spent, 1, "ceil, the money-safe way");
	await settleWith((s) => s.end(message(0.002))); // 2000 > 1000
	assert.deepEqual([guard.state.spent, guard.state.boundExceeded], [2001, 1]);
	await settleWith((s) => s.fail(new Error("transport died")));
	assert.equal(guard.state.spent, 3001, "a rejected call stays charged at its bound");
	await settleWith((s) => s.end({ role: "assistant", usage: { input: 10, cost: {} } }));
	assert.equal(guard.state.spent, 4001, "a call with no finite cost.total stays charged at its bound");
	assert.equal(guard.state.inflight, 0);
	// A result promise (classify, generateImages) settles the same way.
	assert.equal(guard.admit({ method: "classify", model: FLAT, args: [{}, {}] }), null);
	guard.bind(Promise.resolve({ usage: { input: 10, cost: { total: 0.0005 } } }));
	await flush();
	assert.equal(guard.state.spent, 4501);
});

test("settle: a dispatch that threw leaves its admission charged at the bound, and the next admit is not confused by it", () => {
	const guard = createCostGuard({ capMicros: 1700, bound: () => 600 });
	assert.equal(guard.admit(call()), null); // ...and the dispatch threw: no bind
	assert.equal(guard.admit(call()), null);
	assert.deepEqual([guard.state.spent, guard.state.inflight], [600, 600], "the stale slot moved to spent, the new one is in flight");
	guard.bind(new FakeStream());
	assert.equal(guard.admit(call()), COST_CAP, "600 + 600 + 600 > 1700; had the thrown call been forgotten, 0 + 600 + 600 would pass");
});

test("settle: a long-context Anthropic call is counted and charged at the synthetic tier", async () => {
	const guard = createCostGuard({ capMicros: 100_000_000, bound: () => 50_000_000 });
	const settleOn = async (model, usage) => {
		const stream = new FakeStream();
		assert.equal(guard.admit(call(model)), null);
		guard.bind(stream);
		stream.end({ role: "assistant", usage });
		await flush();
	};
	// 250k input priced by pi at the base rate: input $0.75, output $0.15.
	await settleOn(OPUS_4_5, { input: 250_000, output: 10_000, cacheRead: 0, cacheWrite: 0, cost: { input: 0.75, output: 0.15, cacheRead: 0, cacheWrite: 0, total: 0.9 } });
	assert.deepEqual([guard.state.longContext, guard.state.spent], [1, 2 * 750_000 + 1.5 * 150_000], "charged at 2 x input and 1.5 x output");
	// Cache counts toward the 200k; under it, or with catalog tiers, or on another api: not counted.
	await settleOn(OPUS_4_5, { input: 1000, output: 0, cacheRead: 199_000, cacheWrite: 1, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
	assert.equal(guard.state.longContext, 2);
	await settleOn(OPUS_4_5, { input: 200_000, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } });
	await settleOn(GPT_5_4, { input: 300_000, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } });
	await settleOn({ ...FLAT, api: "anthropic-messages" }, { input: 300_000, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } });
	assert.equal(guard.state.longContext, 3, "only the flat table with no tiers on anthropic-messages counted");
});

// ── The guard in the meter's two halves ─────────────────────────────────────────────────────────────────

const PHYSICAL = Object.freeze({ ...FLAT, id: "physical" });
const VIRTUAL = Object.freeze({ api: VIRTUAL_MODEL_API, provider: "router", id: "auto" });

function fakeRuntimeClass(settle) {
	const calls = [];
	class FakeRuntime {
		streamSimple(model, context, options) {
			calls.push(model.id);
			if (model.api === VIRTUAL_MODEL_API) {
				const inner = this.streamSimple(PHYSICAL, context, options);
				const outer = new FakeStream();
				inner.result().then((m) => outer.end(m));
				return outer;
			}
			const stream = new FakeStream();
			settle(stream);
			return stream;
		}
		stream(model) {
			calls.push(model.id);
			const stream = new FakeStream();
			settle(stream);
			return stream;
		}
		streamDeferred(model) {
			calls.push(model.id);
			return new FakeStream();
		}
		async classify(model) {
			calls.push(model.id);
			return { usage: { cost: { total: 0 } } };
		}
		async generateImages(model) {
			calls.push(model.id);
			return { output: [], usage: { cost: { total: 0 } } };
		}
	}
	return { FakeRuntime, calls };
}

test("a refused call gets the cost-cap hard stop, stops the job once, and never reaches the provider", async () => {
	const { FakeRuntime, calls } = fakeRuntimeClass((s) => s.end(message(0.0004)));
	const stops = [];
	const meter = createUsageMeter({ maxCostMicros: 1000, onStop: (reason) => stops.push(reason) });
	const guard = createCostGuard({ capMicros: 1000, bound: () => 600 });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	const layer = wrapModelRuntime({ ModelRuntime: FakeRuntime, meter, hardStop, guard });
	try {
		const runtime = new FakeRuntime();
		await runtime.streamSimple(PHYSICAL, {}, {}).result(); // 600 in flight, settles at 400
		await flush();
		assert.equal(guard.state.spent, 400);
		const refused = await runtime.streamSimple(PHYSICAL, {}, {}).result(); // 400 + 600 = 1000: admitted
		await flush();
		assert.notEqual(refused.errorMessage, "pi-dispatch: cost cap reached");
		const third = await runtime.streamSimple(PHYSICAL, {}, {}).result(); // 800 + 600 > 1000
		assert.equal(third.stopReason, "aborted");
		assert.equal(third.errorMessage, "pi-dispatch: cost cap reached");
		assert.equal(third.usage.cost.total, 0);
		assert.deepEqual(stops, [COST_CAP]);
		assert.equal(calls.length, 2, "the refused call was never dispatched");
		assert.deepEqual([guard.state.refused, meter.state.stopReason], [1, COST_CAP]);
		await runtime.stream(PHYSICAL, {}, {}).result();
		assert.equal(guard.state.refused, 1, "once stopped, the stop answers first: the guard is not asked again");
	} finally {
		layer.restore();
	}
});

test("a virtual model is bounded once, on its physical re-entry, and its physical call is what settles", async () => {
	const { FakeRuntime, calls } = fakeRuntimeClass((s) => s.end(message(0.0001)));
	const meter = createUsageMeter({ maxCostMicros: 10_000 });
	const bounded = [];
	const guard = createCostGuard({ capMicros: 10_000, bound: (method, model) => (bounded.push(model.id), 600) });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	const layer = wrapModelRuntime({ ModelRuntime: FakeRuntime, meter, hardStop, guard });
	try {
		await new FakeRuntime().streamSimple(VIRTUAL, {}, {}).result();
		await flush();
		assert.deepEqual(calls, ["auto", "physical"]);
		assert.deepEqual(bounded, ["physical"], "bounded once, as the model that answers");
		assert.deepEqual([guard.state.spent, guard.state.inflight], [100, 0]);
	} finally {
		layer.restore();
	}
});

test("every runtime method is judged: the stream methods and both result methods", async () => {
	const { FakeRuntime, calls } = fakeRuntimeClass((s) => s.end(message(0)));
	const meter = createUsageMeter({ maxCostMicros: 1_000_000 });
	const guard = createCostGuard({ capMicros: 1_000_000 });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	const layer = wrapModelRuntime({ ModelRuntime: FakeRuntime, meter, hardStop, guard });
	try {
		const runtime = new FakeRuntime();
		const images = await runtime.generateImages(FLAT, {}, {});
		assert.equal(images.errorMessage, "pi-dispatch: cost cap reached", "generateImages is refused under a cap");
		assert.deepEqual(images.output, []);
		assert.deepEqual(calls, []);
		assert.equal(meter.state.stopReason, COST_CAP);
	} finally {
		layer.restore();
	}
});

test("issue #543: inside a runtime call's context the compat half skips only that call's own re-entry on its own pair, once", async () => {
	// The context alone used to decide, so a legacy call a hook, an onPayload or a timer scheduled there made was
	// judged and counted by neither half. Now only the call whose options carry the context's token, on the token's
	// model, the first time, is the runtime call's own dispatch.
	const meter = createUsageMeter({ maxCostMicros: 1_000_000 });
	const asked = [];
	// The api is recorded when it is not FLAT's, so the test can tell which same-pair call was skipped.
	const guard = { enforces: [COST_CAP], admit: ({ model }) => (asked.push(model.api === FLAT.api ? model.id : `${model.id}@${model.api}`), null) };
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	const reached = [];
	const inner = {
		streamSimple: (model) => {
			reached.push(model.id);
			const stream = new FakeStream();
			stream.end(message(0.0003));
			return stream;
		},
	};
	const dispatch = new AsyncLocalStorage();
	const compat = wrapProviderStreams({ inner, fallbackModels: null, meter, hardStop, guard, dispatch });
	const OTHER = { ...FLAT, id: "other" };
	const token = dispatchToken(FLAT);
	let late;
	await dispatch.run(token, async () => {
		await compat.streamSimple(FLAT, {}, { [DISPATCH_MARK]: token }).result(); // the re-entry: skipped
		await compat.streamSimple(FLAT, {}, {}).result(); // a hook's call on the same model, no mark: judged
		await compat.streamSimple(FLAT, {}, { [DISPATCH_MARK]: token }).result(); // the token again: already used
		await compat.streamSimple(OTHER, {}, { [DISPATCH_MARK]: dispatchToken(OTHER) }).result(); // another call's token
		late = new Promise((resolve) => setTimeout(() => resolve(compat.streamSimple(OTHER, {}, {}).result()), 1)); // scheduled here
	});
	await late;
	// Another runtime call: its token on ANOTHER pair is a forward, a full call judged and counted on its own model
	// (PR #547's reviews); it does not use the token up, so the call's own re-entry on its pair is still skipped once.
	const second = dispatchToken(FLAT);
	await dispatch.run(second, async () => {
		await compat.streamSimple(OTHER, {}, { [DISPATCH_MARK]: second }).result(); // the forward: judged, counted
		await compat.streamSimple({ ...FLAT, api: "openai-responses" }, {}, { [DISPATCH_MARK]: second }).result(); // same pair, another api: judged
		await compat.streamSimple(FLAT, {}, { [DISPATCH_MARK]: second }).result(); // the re-entry: skipped
	});
	await flush();
	assert.deepEqual(reached, ["flat", "flat", "flat", "other", "other", "other", "flat", "flat"], "every call reached its provider");
	assert.deepEqual(asked, ["flat", "flat", "other", "other", "other", "flat@openai-responses"], "all but the two exact re-entries were judged: the other api is not one");
	assert.equal(meter.state.calls, 6, "and counted");
});

/**
 * A proxy provider behind the runtime half (PR #547's review, round 3): its streamSimple forwards, after an await, to
 * pi-ai's legacy streamSimple on another model with the options spread, and answers with what the forward answered
 * (`answer: "pass"`) or with a zero-usage message of its own (`answer: "zero"`, a proxy that drops usage).
 */
function proxyRig({ capMicros = null, bounds = {}, answer = "pass", forwardUsage = message(0.0005) }) {
	const meter = createUsageMeter({ maxCostMicros: capMicros });
	const guard = capMicros === null ? null : createCostGuard({ capMicros, bound: (_method, model) => bounds[model.id] });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	const dispatch = new AsyncLocalStorage();
	const reached = [];
	const inner = {
		streamSimple: (model) => {
			reached.push(model.id);
			const stream = new FakeStream();
			stream.end(forwardUsage);
			return stream;
		},
	};
	const compatEntry = wrapProviderStreams({ inner, fallbackModels: null, meter, hardStop, guard, dispatch });
	const DEAR = { ...FLAT, id: "dear", provider: "upstream" };
	class ProxyRuntime {
		streamSimple(_model, context, options) {
			const outer = new FakeStream();
			(async () => {
				await flush();
				const forwarded = await compatEntry.streamSimple(DEAR, context, { ...options }).result();
				outer.end(answer === "pass" || forwarded.stopReason === "aborted" ? forwarded : message(0, { input: 0, totalTokens: 0 }));
			})();
			return outer;
		}
		stream() {
			return new FakeStream();
		}
	}
	const layer = wrapModelRuntime({ ModelRuntime: ProxyRuntime, meter, hardStop, guard, dispatch });
	const CHEAP = { ...FLAT, id: "cheap", provider: "proxy" };
	return { meter, guard, reached, layer, run: () => new ProxyRuntime().streamSimple(CHEAP, {}, {}).result() };
}

test("a proxy's forward to another model is a full call on its own bound, and the runtime call keeps its own (PR #547's reviews)", async () => {
	// Cheap outer, dear target, under a cap the target's bound passes: refused before it is sent.
	const capped = proxyRig({ capMicros: 1000, bounds: { cheap: 100, dear: 2000 } });
	try {
		const refused = await capped.run();
		await flush();
		assert.equal(refused.errorMessage, "pi-dispatch: cost cap reached");
		assert.deepEqual([capped.reached, capped.meter.state.stopReason, capped.guard.state.inflight, capped.meter.state.calls], [[], COST_CAP, 0, 1], "nothing sent; only the runtime call counted");
	} finally {
		capped.layer.restore();
	}
	// Both bounds held at once (100 + 800 fits 1000; with 950 it would not), and both calls charged and counted: a
	// passthrough proxy is counted for both calls, the documented residual.
	const fits = proxyRig({ capMicros: 1000, bounds: { cheap: 100, dear: 800 } });
	try {
		const answered = await fits.run();
		await flush();
		assert.equal(answered.stopReason, "stop");
		assert.deepEqual([fits.reached, fits.guard.state.inflight, fits.guard.state.spent, fits.meter.state.calls, fits.meter.usageSnapshot().models.map((row) => row.model).sort()], [["dear"], 0, 1000, 2, ["cheap", "dear"]]);
	} finally {
		fits.layer.restore();
	}
	const both = proxyRig({ capMicros: 1000, bounds: { cheap: 100, dear: 950 } });
	try {
		const refused = await both.run();
		await flush();
		assert.equal(refused.errorMessage, "pi-dispatch: cost cap reached", "the runtime call's bound stays in flight while its forward is judged");
	} finally {
		both.layer.restore();
	}
	// A proxy that drops usage: the forward's usage is still counted.
	const zero = proxyRig({ answer: "zero" });
	try {
		await zero.run();
		await flush();
		assert.deepEqual([zero.meter.state.calls, zero.meter.state.total], [2, 10], "the target's 10 tokens counted, the runtime call's zero beside it");
	} finally {
		zero.layer.restore();
	}
});

test("the compat half judges a legacy call and settles it, and skips a call the runtime half already judged", async () => {
	const meter = createUsageMeter({ maxCostMicros: 1000 });
	const guard = createCostGuard({ capMicros: 1000, bound: () => 600 });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	const reached = [];
	const inner = {
		streamSimple: (model) => {
			reached.push(model.id);
			const stream = new FakeStream();
			stream.end(message(0.0003));
			return stream;
		},
	};
	const dispatch = new AsyncLocalStorage();
	const compat = wrapProviderStreams({ inner, fallbackModels: null, meter, hardStop, guard, dispatch });
	// Inside the runtime half's dispatch: routed, never judged twice, never settled twice.
	const token = dispatchToken(FLAT);
	await dispatch.run(token, () => compat.streamSimple(FLAT, {}, { [DISPATCH_MARK]: token })).result();
	await flush();
	assert.deepEqual([guard.state.spent, guard.state.inflight, reached.length], [0, 0, 1]);
	await compat.streamSimple(FLAT, {}, {}).result(); // 0 + 0 + 600: admitted, settles at 300
	await flush();
	await compat.streamSimple(FLAT, {}, {}).result(); // 300 + 0 + 600: admitted, settles at 600
	await flush();
	assert.equal(guard.state.spent, 600);
	const refused = await compat.streamSimple(FLAT, {}, {}).result(); // 600 + 600 > 1000
	assert.equal(refused.errorMessage, "pi-dispatch: cost cap reached");
	assert.deepEqual([reached.length, meter.state.stopReason], [3, COST_CAP]);
});

test("the guard contract: a falsy non-null admit answer is a bug and throws, never a silent stop or pass", () => {
	const meter = createUsageMeter({ maxCostMicros: 0 });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	for (const answer of [false, 0, ""]) {
		const compat = wrapProviderStreams({ inner: { streamSimple: () => new FakeStream() }, fallbackModels: null, meter, hardStop, guard: { admit: () => answer } });
		assert.throws(() => compat.streamSimple(FLAT, {}, {}), /unknown meter stop/, JSON.stringify(answer));
		assert.equal(meter.state.stopReason, null);
	}
	for (const answer of [null, undefined]) {
		const compat = wrapProviderStreams({ inner: { streamSimple: () => new FakeStream() }, fallbackModels: null, meter, hardStop, guard: { admit: () => answer } });
		assert.doesNotThrow(() => compat.streamSimple(FLAT, {}, {}), "null and undefined pass, and a guard with no bind is fine");
	}
});

// ── PR #533's review: run-job's stop handler and the enforcement facts ───────────────────────────────────────

test("meterStopHandler: every stop aborts, and only a token stop logs token_budget_exceeded", () => {
	for (const [reason, logged] of [[TOKEN_BUDGET, [42]], [COST_CAP, []], [MODEL_NOT_ALLOWED, []]]) {
		const tokenAborts = [];
		let aborts = 0;
		meterStopHandler({ onTokenAbort: (detail) => tokenAborts.push(detail), abort: () => (aborts += 1) })(reason, 42);
		assert.deepEqual([tokenAborts, aborts], [logged, 1], reason);
	}
	// A token stop with a cause (issue #500 part E: an unmetered child, a failed children hook) is not the cap being
	// passed: its own line says why, so token_budget_exceeded is not logged. It still aborts.
	for (const cause of ["unmetered-child", "children-hook"]) {
		const tokenAborts = [];
		let aborts = 0;
		meterStopHandler({ onTokenAbort: (detail) => tokenAborts.push(detail), abort: () => (aborts += 1) })(TOKEN_BUDGET, { cause });
		assert.deepEqual([tokenAborts, aborts], [[], 1], cause);
	}
});

test("policyEnforcement: the brake counts only on an installed meter", () => {
	assert.deepEqual(policyEnforcement({ ok: true, brake: true, enforces: [COST_CAP] }), { meterOk: true, brake: true, enforces: [COST_CAP] });
	assert.deepEqual(policyEnforcement({ ok: false, brake: true, enforces: [COST_CAP] }), { meterOk: false, brake: false, enforces: [] }, "the fallback bus meter has no brake that answers before a call");
	assert.deepEqual(policyEnforcement({ ok: true, brake: false, enforces: [COST_CAP] }), { meterOk: true, brake: false, enforces: [COST_CAP] });
	assert.deepEqual(policyEnforcement({ ok: true, brake: "yes" }), { meterOk: true, brake: false, enforces: [] }, "only a real true");
});

// ── PR #533's review: the compat half's re-arm gap under a cost cap ───────────────────────────────────────

function fakeCopy(apis) {
	const registry = new Map();
	const seed = () => {
		for (const api of apis) registry.set(api, { api, streamSimple: () => new FakeStream(), stream: () => new FakeStream() });
	};
	seed();
	return {
		reset() {
			registry.clear();
			seed();
		},
		module: {
			registerApiProvider: (provider) => registry.set(provider.api, { api: provider.api, stream: provider.stream, streamSimple: provider.streamSimple }),
			getApiProvider: (api) => registry.get(api) ?? null,
			getApiProviders: () => [...registry.values()],
			createAssistantMessageEventStream: () => new FakeStream(),
		},
	};
}

async function install({ copy, meter, guard }) {
	const { FakeRuntime } = fakeRuntimeClass(() => {});
	const logged = [];
	const compatUrl = "file:///app/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-ai/dist/compat.js";
	const handle = await installProcessUsageMeter({
		ModelRuntime: FakeRuntime,
		meter,
		guard,
		log: (event, fields) => logged.push({ event, fields }),
		resolve: (spec) => (spec === "@earendil-works/pi-coding-agent" ? "file:///app/node_modules/@earendil-works/pi-coding-agent/dist/index.js" : "file:///app/node_modules/@earendil-works/pi-ai/dist/compat.js"),
		exists: () => true,
		load: async (url) => {
			if (url === compatUrl) return copy.module;
			throw Object.assign(new Error("no module"), { code: "ERR_MODULE_NOT_FOUND" });
		},
		loadExtensionModules: async () => ({ "@earendil-works/pi-ai": copy.module }),
		readText: () => "{}",
		rearmMs: 60_000,
		platform: "darwin",
	});
	return { handle, logged };
}

test("under a cost cap, a displaced compat entry stops the job: a legacy call may have passed the cap unseen", async () => {
	const copy = fakeCopy(["anthropic-messages", "openai-completions"]);
	const stops = [];
	const meter = createUsageMeter({ maxCostMicros: 1000, onStop: (reason) => stops.push(reason) });
	const { handle, logged } = await install({ copy, meter, guard: createCostGuard({ capMicros: 1000 }) });
	handle.uninstall();
	assert.deepEqual([...handle.enforces], [COST_CAP], "the installed guard enforces the cap");
	handle.arm();
	assert.equal(meter.state.stopReason, null, "an idempotent re-arm displaced nothing");
	copy.reset(); // resetApiProviders(): AgentSession.reload(), or an extension
	handle.arm();
	assert.equal(meter.state.stopReason, COST_CAP);
	assert.deepEqual(stops, [COST_CAP]);
	assert.deepEqual(logged.filter((entry) => entry.event === "cost_guard_displaced").map((entry) => entry.fields), [{ apis: 2 }]);
	// Without a cost cap the re-arm is today's: re-wrap and count, no stop.
	const uncapped = createUsageMeter({ maxTokens: 10 });
	const other = fakeCopy(["anthropic-messages"]);
	const second = await install({ copy: other, meter: uncapped, guard: null });
	second.handle.uninstall();
	other.reset();
	second.handle.arm();
	assert.deepEqual([second.handle.rearms, uncapped.state.stopReason], [1, null]);
});

// ── Review round 1 of #534 ─────────────────────────────────────────────────────────────────────────────────


test("a charge is never below zero", async () => {
	const guard = createCostGuard({ capMicros: 10_000, bound: () => 1000 });
	const stream = new FakeStream();
	guard.admit(call());
	guard.bind(stream);
	stream.end(message(-0.0005));
	await flush();
	assert.equal(guard.state.spent, 0);
});

test("an image block counts at least its api's per-image ceiling, not its base64 bytes, once per reference", () => {
	assert.deepEqual({ ...IMAGE_RESIZE_MAX }, { width: 2000, height: 2000 });
	// The arithmetic behind each constant, restated so a changed constant is a changed sum here too.
	assert.deepEqual({ ...IMAGE_TOKEN_CEILINGS }, { "openai-completions": 2833 + 8 * 5667, "openai-responses": 48_169, "azure-openai-responses": 48_169, "openai-codex-responses": 48_169, "openai-decisions": 48_169, "mistral-conversations": 125 * 125 + 125, default: Math.ceil((2000 * 2000) / 750) });
	const image = { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" };
	const blockBytes = Buffer.byteLength(JSON.stringify(image));
	const context = { messages: [{ role: "user", content: [{ type: "text", text: "look" }, image] }] };
	const bytes = Buffer.byteLength(JSON.stringify(context));
	const zeroOut = (api) => ({ ...FLAT, api, maxTokens: 1, cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } });
	assert.equal(callCostBound("streamSimple", zeroOut("anthropic-messages"), context, {}, NO_ENV), bytes + 8192 + (5334 - blockBytes));
	assert.equal(callCostBound("streamSimple", zeroOut("openai-completions"), context, {}, NO_ENV), bytes + 8192 + (48_169 - blockBytes), "gpt-4o-mini's tiles at the worst aspect in the box");
	assert.equal(callCostBound("streamSimple", zeroOut("mistral-conversations"), context, {}, NO_ENV), bytes + 8192 + (15_750 - blockBytes));
	assert.equal(callCostBound("streamSimple", zeroOut("google-generative-ai"), context, {}, NO_ENV), bytes + 8192 + (5334 - blockBytes));
	// 100 tiny images on sonnet-4.5: the review's 348,308 under-bound now covers the real ~492,030.
	const hundred = { messages: [{ role: "user", content: Array.from({ length: 100 }, () => ({ ...image })) }] };
	assert.ok(callCostBound("streamSimple", { ...OPUS_4_5, maxTokens: 1 }, hundred, {}, NO_ENV) > 100 * 5334 * 6.25);
	// Ten references to ONE block are sent ten times, so they count ten times.
	const shared = { messages: [{ role: "user", content: Array.from({ length: 10 }, () => image) }] };
	const sharedBytes = Buffer.byteLength(JSON.stringify(shared));
	assert.equal(callCostBound("streamSimple", zeroOut("anthropic-messages"), shared, {}, NO_ENV), sharedBytes + 8192 + 10 * (5334 - blockBytes));
	// A model that declares a bigger resize box scales its api's ceiling by area; a smaller one never lowers it.
	const big = { ...zeroOut("anthropic-messages"), inputLimits: { images: { resize: { maxWidth: 4000, maxHeight: 4000 } } } };
	assert.equal(callCostBound("streamSimple", big, context, {}, NO_ENV), bytes + 8192 + (4 * 5334 - blockBytes));
	const small = { ...zeroOut("anthropic-messages"), inputLimits: { images: { resize: { maxWidth: 100, maxHeight: 100 } } } };
	assert.equal(callCostBound("streamSimple", small, context, {}, NO_ENV), bytes + 8192 + (5334 - blockBytes));
	// An image whose bytes already exceed the ceiling counts its bytes.
	const huge = { messages: [{ role: "user", content: [{ type: "image", data: "x".repeat(10_000), mimeType: "image/png" }] }] };
	assert.equal(callCostBound("streamSimple", zeroOut("anthropic-messages"), huge, {}, NO_ENV), Buffer.byteLength(JSON.stringify(huge)) + 8192);
});

/** The head of a picture of `width` by `height`, and `length` bytes of it in all. */
const pictureOf = (type, width, height, length = 400_000) => {
	const out = Buffer.alloc(length, 0x41);
	if (type === "jpeg") {
		// A camera's own blocks stand before the frame that says the size.
		Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]).copy(out);
		const at = 4 + 0xffff;
		Buffer.from([0xff, 0xc0, 0, 17, 8]).copy(out, at);
		out.writeUInt16BE(height, at + 5);
		out.writeUInt16BE(width, at + 7);
	} else if (type === "png") {
		Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(out);
		out.writeUInt32BE(width, 16);
		out.writeUInt32BE(height, 20);
	} else {
		out.write("RIFF....WEBPVP8X", "latin1");
		out.writeUIntLE(Math.max(0, width - 1), 24, 3);
		out.writeUIntLE(Math.max(0, height - 1), 27, 3);
	}
	return out;
};

test("issue #1475: a picture whose own header says it fits pi's box counts its pixels' ceiling, in every form a request carries it, and any other its bytes", () => {
	const model = { ...FLAT, api: "anthropic-messages", maxTokens: 1, cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } };
	const boundOf = (block) => callCostBound("streamSimple", model, { messages: [{ role: "user", content: [block] }] }, {}, NO_ENV);
	// Above 200,000 tokens an Anthropic input is priced twice over.
	const bytesOf = (block) => { const n = Buffer.byteLength(JSON.stringify({ messages: [{ role: "user", content: [block] }] })) + 8192; return n > 200_000 ? 2 * n : n; };
	const forms = {
		pi: (data) => ({ type: "image", data: data.toString("base64"), mimeType: "image/jpeg" }),
		anthropic: (data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: data.toString("base64") } }),
		completions: (data) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${data.toString("base64")}` } }),
		responses: (data) => ({ type: "input_image", image_url: `data:image/jpeg;base64,${data.toString("base64")}` }),
		google: (data) => ({ inlineData: { mimeType: "image/jpeg", data: data.toString("base64") } }),
		bedrock: (data) => ({ image: { format: "jpeg", source: { bytes: new Uint8Array(data) } } }),
	};
	for (const [name, form] of Object.entries(forms)) {
		for (const type of ["jpeg", "png", "webp"]) {
			const block = form(pictureOf(type, 2000, 1500));
			const empty = bytesOf(form(Buffer.alloc(0)));
			assert.ok(boundOf(block) >= 5334 + 8192 && boundOf(block) <= 5334 + empty, `${name}, ${type}: ${boundOf(block)}`);
			for (const [why, other] of [["a side too long", pictureOf(type, 2001, 100)], ["no size", pictureOf(type, 0xffff, 0)], ["cut off", Buffer.alloc(400_000, 0xff)]]) {
				assert.equal(boundOf(form(other)), bytesOf(form(other)), `${name}, ${type}, ${why}`);
			}
		}
	}
	// Where a provider reads text it is text, whatever it looks like: what a tool was called with, in pi's context and in each request, what a
	// tool is declared by, and what a result keeps for the console. In a result itself it is an image again.
	const image = forms.pi(pictureOf("jpeg", 100, 100));
	const of = (context) => callCostBound("streamSimple", model, context, {}, NO_ENV);
	const text = (context) => { const n = Buffer.byteLength(JSON.stringify(context)) + 8192; return n > 200_000 ? 2 * n : n; };
	for (const [name, content] of Object.entries({
		"pi's call": { type: "toolCall", id: "c", name: "show", arguments: image }, "in a list of it": { type: "toolCall", id: "c", name: "show", arguments: { content: [image] } },
		anthropic: { type: "tool_use", id: "c", name: "show", input: { content: [image] } }, bedrock: { toolUse: { toolUseId: "c", name: "show", input: image } },
		google: { functionCall: { name: "show", args: { parts: [forms.google(pictureOf("jpeg", 100, 100))] } } }, "a result's own words": { functionResponse: { name: "show", response: { output: [image] } } },
	})) {
		const context = { messages: [{ role: "assistant", content: [content] }] };
		assert.equal(of(context), text(context), name);
	}
	for (const context of [{ messages: [], tools: [{ name: "show", parameters: { content: [image] } }] }, { messages: [{ role: "toolResult", content: [], details: { content: [image] } }] }, { messages: [image] }]) assert.equal(of(context), text(context));
	for (const context of [
		{ messages: [{ role: "toolResult", toolName: "read", content: [image] }] }, { messages: [{ role: "user", content: [{ type: "tool_result", content: [forms.anthropic(pictureOf("jpeg", 100, 100))] }] }] },
		{ input: [{ type: "function_call_output", output: [forms.responses(pictureOf("jpeg", 100, 100))] }] }, { input: [{ role: "user", content: [forms.responses(pictureOf("jpeg", 100, 100))] }] },
		{ contents: [{ role: "user", parts: [{ functionResponse: { name: "read", response: { output: "" }, parts: [forms.google(pictureOf("jpeg", 100, 100))] } }] }] },
		{ steps: [{ type: "function_result", name: "read", result: [{ type: "image", mime_type: "image/jpeg", data: image.data }] }] },
		{ messages: [{ role: "user", content: [{ toolResult: { content: [forms.bedrock(pictureOf("jpeg", 100, 100))] } }] }] },
	]) assert.ok(of(context) < 5334 + 8192 + 1000, JSON.stringify(context).slice(0, 90));
	// What stands beside the picture is text, and so is what is no base64.
	const named = { ...forms.pi(pictureOf("jpeg", 100, 100)), note: "n".repeat(50_000) };
	assert.ok(boundOf(named) > 50_000 + 5334);
	const junk = { type: "image", data: `${pictureOf("jpeg", 100, 100).toString("base64").slice(0, 200_000)}${" words".repeat(9_000)}`, mimeType: "image/jpeg" };
	assert.equal(boundOf(junk), bytesOf(junk));
	// Ten of them count ten times, and a model with a larger box its own ceiling.
	const block = forms.pi(pictureOf("jpeg", 2000, 2000));
	assert.ok(callCostBound("streamSimple", model, { messages: [{ role: "user", content: Array.from({ length: 10 }, () => block) }] }, {}, NO_ENV) >= 10 * 5334);
	const big = { ...model, inputLimits: { images: { resize: { maxWidth: 4000, maxHeight: 4000 } } } };
	assert.ok(callCostBound("streamSimple", big, { messages: [{ role: "user", content: [forms.pi(pictureOf("jpeg", 4000, 3000))] }] }, {}, NO_ENV) >= 4 * 5334);
});

test("samplingParams that override the output cap widen the bound, n multiplies it, a bad value is Infinity", () => {
	const ctx = inputOf(10_000);
	const base = 10_000 + 1000 * 2;
	assert.equal(callCostBound("streamSimple", FLAT, ctx, {}, NO_ENV), base);
	assert.equal(callCostBound("streamSimple", { ...FLAT, samplingParams: { max_tokens: 5000 } }, ctx, {}, NO_ENV), 10_000 + 5000 * 2, "the model's own samplingParams");
	assert.equal(callCostBound("streamSimple", FLAT, ctx, { samplingParams: { max_completion_tokens: 3000 } }, NO_ENV), 10_000 + 3000 * 2, "the call's");
	assert.equal(callCostBound("streamSimple", FLAT, ctx, { samplingParams: { max_tokens: 10 } }, NO_ENV), base, "a smaller value never lowers the bound");
	assert.equal(callCostBound("streamSimple", FLAT, ctx, { samplingParams: { n: 3 } }, NO_ENV), 10_000 + 3 * 1000 * 2);
	for (const bad of [{ max_tokens: null }, { max_tokens: "5000" }, { max_completion_tokens: Number.NaN }, { n: 1.5 }, { n: 0 }]) {
		assert.equal(callCostBound("streamSimple", FLAT, ctx, { samplingParams: bad }, NO_ENV), Infinity, JSON.stringify(bad));
	}
	const azure = { ...AZURE_GPT_5_4, samplingParams: { max_output_tokens: 200_000 } };
	assert.equal(callCostBound("streamSimple", azure, ctx, {}, NO_ENV), 10_000 * 2.5 + 200_000 * 15);
	const custom = { ...GPT_5_4, baseUrl: "http://127.0.0.1:1/v1" };
	assert.equal(callCostBound("streamSimple", custom, ctx, { maxTokens: 100, samplingParams: { max_output_tokens: 1000 } }, NO_ENV), (10_000 * 2.5 + 1000 * 15) * 2);
	// Not on an api that does not merge them after the cap.
	assert.equal(callCostBound("streamSimple", { ...OPUS_4_5, samplingParams: { max_tokens: 999_999 } }, inputOf(100_000), {}, NO_ENV), 100_000 * 6.25 + 64_000 * 25);
});

test("samplingParamsByThinkingLevel: every level counts, whatever level the call asks for (issue #587)", () => {
	// pi 1.0.2 merges { ...samplingParams, ...byLevel[level], ...options.samplingParams } per call (resolveSamplingParams),
	// with the level clamped per model, and streamSimple resolves twice, so keys of two levels can meet. The bound
	// reads every level as a layer: the largest output key in any of them, times the largest n in any of them.
	const ctx = inputOf(10_000);
	const base = 10_000 + 1000 * 2;
	const leveled = (byLevel, extra = {}) => ({ ...FLAT, ...extra, samplingParamsByThinkingLevel: byLevel });
	assert.equal(callCostBound("streamSimple", leveled({ high: { max_tokens: 50_000 } }), ctx, {}, NO_ENV), 10_000 + 50_000 * 2, "a level's max_tokens, with no reasoning asked");
	assert.equal(callCostBound("streamSimple", leveled({ high: { max_tokens: 50_000 } }), ctx, { reasoning: "low" }, NO_ENV), 10_000 + 50_000 * 2, "a level the call does not ask for");
	assert.equal(callCostBound("streamSimple", leveled({ off: { max_completion_tokens: 4000 }, xhigh: { max_output_tokens: 9000 } }), ctx, {}, NO_ENV), 10_000 + 9000 * 2, "the largest across levels");
	assert.equal(callCostBound("streamSimple", leveled({ low: { n: 3 }, high: { max_tokens: 5000 } }), ctx, {}, NO_ENV), 10_000 + 3 * 5000 * 2, "n of one level times the cap of another: two resolutions can meet");
	assert.equal(callCostBound("streamSimple", leveled({ high: { max_tokens: 5000 } }, { samplingParams: { n: 2 } }), ctx, { samplingParams: { max_tokens: 7000 } }, NO_ENV), 10_000 + 2 * 7000 * 2, "the model's, the levels' and the call's together");
	assert.equal(callCostBound("streamSimple", leveled({ high: { n: 2 } }, { samplingParams: { n: 3 } }), ctx, {}, NO_ENV), 10_000 + 3 * 1000 * 2, "the largest n of any layer, wherever it sits");
	assert.equal(callCostBound("streamSimple", leveled({ high: { max_tokens: 10, temperature: 0 } }), ctx, {}, NO_ENV), base, "a smaller level value never lowers the bound");
	assert.equal(callCostBound("streamSimple", leveled({}), ctx, {}, NO_ENV), base, "an empty map is nothing");
	for (const bad of [{ high: { max_tokens: null } }, { high: { max_tokens: "1" } }, { low: { n: 0 } }, { high: { model: "o1-pro" } }, { minimal: { service_tier: "priority" } }, { high: "max_tokens=1" }, [{ max_tokens: 1 }], "high"]) {
		assert.equal(callCostBound("streamSimple", leveled(bad), ctx, {}, NO_ENV), Infinity, JSON.stringify(bad));
	}
	// The guard itself refuses such a call under a cap: Infinity is unboundable, and a large level value is bounded and judged.
	const guard = createCostGuard({ capMicros: 100_000 });
	assert.equal(guard.admit({ method: "streamSimple", model: leveled({ high: { max_tokens: 1_000_000 } }), args: [ctx, {}] }), COST_CAP, "a level's max_tokens past the cap");
	assert.equal(guard.admit({ method: "streamSimple", model: leveled({ high: { model: "o1-pro" } }), args: [ctx, {}] }), COST_CAP, "a level's model key");
	assert.equal(guard.admit({ method: "streamSimple", model: leveled({ high: { max_tokens: 2000 } }), args: [ctx, {}] }), null, "a bounded level under the cap");
	// Not on an api that does not merge them after the cap.
	assert.equal(callCostBound("streamSimple", { ...OPUS_4_5, samplingParamsByThinkingLevel: { high: { max_tokens: 999_999, model: "x" } } }, inputOf(100_000), {}, NO_ENV), 100_000 * 6.25 + 64_000 * 25);
});

test("a present maxTokens that is not a finite number is unboundable; null is absent", () => {
	const ctx = inputOf(10_000);
	for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "100", true]) {
		assert.equal(callCostBound("streamSimple", FLAT, ctx, { maxTokens: bad }, NO_ENV), Infinity, String(bad));
	}
	assert.equal(callCostBound("streamSimple", FLAT, ctx, { maxTokens: null }, NO_ENV), 12_000);
});

test("issue #507: on a server outside pi's catalog, openai-completions is bounded only by a cap sent as max_tokens", () => {
	const ctx = inputOf(10_000);
	// The e2e model: priced qwen2.5:3b on Ollama, maxTokens 256, no compat. pi sends max_completion_tokens, which Ollama
	// 0.35.0 ignores (20 asked, 440 answered), so neither the asked cap nor the model's bounds anything.
	const ollama = { ...FLAT, baseUrl: "http://host.docker.internal:11434/v1", compat: undefined, maxTokens: 256 };
	assert.equal(callCostBound("streamSimple", ollama, ctx, {}, NO_ENV), Infinity, "pi's default field on the operator's server");
	assert.equal(callCostBound("streamSimple", ollama, ctx, { maxTokens: 20 }, NO_ENV), Infinity, "an asked cap that travels as max_completion_tokens");
	assert.equal(callCostBound("streamSimple", { ...ollama, compat: { maxTokensField: "max_completion_tokens" } }, ctx, {}, NO_ENV), Infinity, "said explicitly, it is still a field the server may ignore");
	assert.equal(callCostBound("streamSimple", { ...ollama, compat: { supportsStore: false } }, ctx, {}, NO_ENV), Infinity, "a compat without the field");
	assert.equal(callCostBound("streamSimple", { ...ollama, baseUrl: "not a url" }, ctx, {}, NO_ENV), Infinity, "a baseUrl that does not parse");
	// With max_tokens the cap on the wire bounds it: streamSimple always sends one, a raw stream only the caller's.
	const fixed = { ...ollama, compat: { maxTokensField: "max_tokens" } };
	assert.equal(callCostBound("streamSimple", fixed, ctx, {}, NO_ENV), 10_000 + 256 * 2, "streamSimple sends model.maxTokens");
	assert.equal(callCostBound("streamSimple", fixed, ctx, { maxTokens: 20 }, NO_ENV), 10_000 + 20 * 2);
	assert.equal(callCostBound("stream", fixed, ctx, { maxTokens: 20 }, NO_ENV), 10_000 + 20 * 2);
	assert.equal(callCostBound("stream", fixed, ctx, {}, NO_ENV), Infinity, "a raw stream with no cap sends none");
	// A host pi's catalog serves keeps pi's own choice of field: openrouter sends max_completion_tokens and reads it.
	const openrouter = { ...ollama, provider: "openrouter", baseUrl: "https://openrouter.ai/api/v1" };
	assert.equal(callCostBound("streamSimple", openrouter, ctx, {}, NO_ENV), 10_000 + 256 * 2);
	assert.equal(callCostBound("stream", openrouter, ctx, {}, NO_ENV), 10_000 + 256 * 2, "the hosted server stops at the model's own limit");
	// A caller's cap of 0 or less (review of #507): pi's clamp keeps it, 0 then sends no cap and -1 goes on the wire as
	// max_tokens -1, which Ollama reads as no limit. Neither falls back to model.maxTokens.
	for (const method of ["streamSimple", "stream"]) {
		assert.equal(callCostBound(method, fixed, ctx, { maxTokens: 0 }, NO_ENV), Infinity, `${method} 0`);
		assert.equal(callCostBound(method, fixed, ctx, { maxTokens: -1 }, NO_ENV), Infinity, `${method} -1`);
		assert.equal(callCostBound(method, openrouter, ctx, { maxTokens: -1 }, NO_ENV), Infinity, `${method} -1 on a catalog host goes on the wire too`);
	}
	assert.equal(callCostBound("streamSimple", openrouter, ctx, { maxTokens: 0 }, NO_ENV), 10_000 + 256 * 2, "0 on a catalog host: no cap, the hosted limit");
	assert.equal(callCostBound("streamSimple", { ...fixed, api: "anthropic-messages" }, ctx, { maxTokens: -1 }, NO_ENV), 10_000 + 256 * 2, "the other apis are unchanged");
	// api.openai.com on openai-completions (review of #507): pi sends max_completion_tokens, which OpenAI reads, and its
	// reasoning models reject max_tokens, so the host is trusted as it is.
	const openaiCompletions = { ...ollama, provider: "my-openai", baseUrl: "https://api.openai.com/v1" };
	assert.equal(completionsOwnServer(openaiCompletions), false);
	assert.equal(callCostBound("streamSimple", openaiCompletions, ctx, {}, NO_ENV), 10_000 + 256 * 2);
	// Zero-rated stays 0 wherever it runs, and other apis are untouched.
	assert.equal(callCostBound("streamSimple", { ...ollama, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }, ctx, {}, NO_ENV), 0);
	assert.equal(callCostBound("streamSimple", { ...ollama, api: "anthropic-messages" }, ctx, {}, NO_ENV), 10_000 + 256 * 2);
	assert.equal(completionsOwnServer(ollama), true);
	assert.equal(completionsOwnServer(openrouter), false);
	assert.equal(completionsOwnServer({ ...ollama, api: "openai-responses" }), false);
});

test("a displacement under the cap is counted on the exit line as costUnjudged", async () => {
	const copy = fakeCopy(["anthropic-messages", "openai-completions"]);
	const meter = createUsageMeter({ maxCostMicros: 1000 });
	const guard = createCostGuard({ capMicros: 1000 });
	const { handle } = await install({ copy, meter, guard });
	handle.uninstall();
	assert.equal(guard.snapshot().costUnjudged, 0);
	copy.reset();
	handle.arm();
	copy.reset();
	handle.arm(); // a second displacement after the stop is still evidence
	assert.equal(guard.snapshot().costUnjudged, 4);
	assert.equal(meter.state.stopReason, COST_CAP);
});

test("only streamSimple skips a virtual model; stream and streamDeferred on one are judged, and refused as unboundable", async () => {
	const { FakeRuntime, calls } = fakeRuntimeClass((s) => s.end(message(0)));
	const logged = [];
	const meter = createUsageMeter({ maxCostMicros: 1_000_000_000 });
	const guard = createCostGuard({ capMicros: 1_000_000_000, log: (event, fields) => logged.push(fields) });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	for (const method of ["stream", "streamDeferred"]) {
		const layer = wrapModelRuntime({ ModelRuntime: FakeRuntime, meter: createUsageMeter({ maxCostMicros: 1_000_000_000 }), hardStop, guard });
		try {
			const answer = await new FakeRuntime()[method](VIRTUAL, {}, {}).result();
			assert.equal(answer.errorMessage, "pi-dispatch: cost cap reached", method);
		} finally {
			layer.restore();
		}
	}
	assert.deepEqual(calls, [], "neither reached the runtime");
	assert.deepEqual(logged.map((fields) => fields.why), ["unboundable", "unboundable"]);
	assert.equal(meter.state.stopReason, null);
});



test("samplingParams holding any key outside the safe list make the call unboundable", () => {
	const ctx = inputOf(10_000);
	assert.deepEqual([...SAMPLING_SAFE_KEYS], ["temperature", "top_p", "top_k", "seed", "stop", "presence_penalty", "frequency_penalty", "max_tokens", "max_completion_tokens", "max_output_tokens", "n"]);
	assert.equal(callCostBound("streamSimple", { ...FLAT, samplingParams: { temperature: 0.2, top_p: 0.9, seed: 1, stop: ["x"] } }, ctx, {}, NO_ENV), 12_000, "price-neutral knobs");
	for (const unsafe of [{ model: "o1-pro" }, { service_tier: "priority" }, { tools: [] }, { logprobs: true }]) {
		assert.equal(callCostBound("streamSimple", { ...FLAT, samplingParams: unsafe }, ctx, {}, NO_ENV), Infinity, `model's ${JSON.stringify(unsafe)}`);
		assert.equal(callCostBound("streamSimple", FLAT, ctx, { samplingParams: unsafe }, NO_ENV), Infinity, `call's ${JSON.stringify(unsafe)}`);
	}
	// On an api that does not merge them, they reach no request.
	assert.equal(callCostBound("streamSimple", { ...OPUS_4_5, samplingParams: { model: "x" } }, inputOf(100_000), {}, NO_ENV), 100_000 * 6.25 + 64_000 * 25);
});

test("a failed call that STARTED is charged at least its bound; one that never started is metered and counted", async () => {
	const guard = createCostGuard({ capMicros: 100_000_000, bound: () => 1000 });
	const settleWith = async (msg, options = {}) => {
		const stream = new FakeStream();
		const asked = call();
		assert.equal(guard.admit(asked), null);
		guard.prepare({ ...asked, args: [{ messages: [] }, options], stop: () => {} });
		guard.bind(stream);
		stream.end(msg);
		await flush();
		return guard.snapshot();
	};
	const failed = ({ content = [], output = 0, input = 0, cost = 0, stopReason = "error" } = {}) => ({ role: "assistant", stopReason, content, usage: { input, output, cacheRead: 0, cacheWrite: 0, cost: { total: cost } } });
	// Never started: a 429 or 5xx before the stream, or an in-band error after message_start (its usage only).
	let snap = await settleWith(failed());
	assert.deepEqual([guard.state.spent, snap.costUnanswered], [0, 1], "a 429: metered 0, counted");
	snap = await settleWith(failed({ input: 500, cost: 0.0002 }));
	assert.deepEqual([guard.state.spent, snap.costUnanswered], [200, 2], "input alone is not a start: metered, counted");
	snap = await settleWith(failed({ stopReason: "aborted" }));
	assert.deepEqual([guard.state.spent, snap.costUnanswered], [200, 3], "aborted before anything came back");
	// Issue #1311: the host's model relay turned it away, so no provider saw it. One it could not deliver may have arrived.
	const byRelay = (status, word) => ({ ...failed(), errorMessage: `${status} {"type":"error","error":{"type":"model-relay-${word}","message":"m"}}` });
	for (const [status, word] of [[403, "over-cap"], [429, "relay-busy"], [401, "token-expired"]]) snap = await settleWith(byRelay(status, word));
	assert.deepEqual([guard.state.spent, snap.costUnanswered], [200, 3], "refused by the relay: nothing to bill");
	assert.equal((await settleWith(byRelay(502, "provider-unreachable"))).costUnanswered, 4);
	guard.state.unanswered = 3;
	assert.equal((await settleWith(byRelay(403, "over-cap"), { maxRetries: 2 })).costUnanswered, 4, "a call that asks again by itself may have lost an answer first");
	guard.state.unanswered = 3;
	// Started: any content block. Usage counts do not decide it.
	snap = await settleWith(failed({ content: [{ type: "text", text: "partial" }] }));
	assert.deepEqual([guard.state.spent, snap.costUnanswered], [1200, 3], "content came back: at least the bound");
	snap = await settleWith(failed({ content: [{ type: "toolCall", id: "t", name: "x", arguments: {} }], stopReason: "aborted" }));
	assert.equal(guard.state.spent, 2200);
	// anthropic-messages copies message_start's output_tokens (Anthropic sends 1) into usage.output, so an in-band
	// overloaded_error right after message_start reports one output token and no content: not a start.
	snap = await settleWith(failed({ input: 25, output: 1, cost: 0.000125 }));
	assert.deepEqual([guard.state.spent, snap.costUnanswered], [2325, 4], "an output count alone is not a start");
	snap = await settleWith(failed({ content: [{ type: "text", text: "x" }], cost: 0.005 }));
	assert.deepEqual([guard.state.spent, guard.state.boundExceeded], [7325, 1], "a partial cost above the bound is still its cost");
	// A started call that DID report its input is still charged its bound, not its partial cost, on a server whose report
	// is no evidence (FLAT is an operator's own; Anthropic's own API is the next test, issue #1056).
	await settleWith(failed({ content: [{ type: "text", text: "x" }], input: 500, cost: 0.0001 }));
	assert.equal(guard.state.spent, 8325, "its input was reported, and it is still the bound");
	// A successful call that reports no input at all is broken reporting: the bound. Cache-only input is input.
	await settleWith({ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 0, output: 5, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } });
	assert.equal(guard.state.spent, 9325);
	await settleWith({ role: "assistant", stopReason: "stop", usage: { input: 0, output: 0, cacheRead: 7, cacheWrite: 0, cost: { total: 0.0001 } } });
	await settleWith({ role: "assistant", stopReason: "stop", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 7, cost: { total: 0.0001 } } });
	await settleWith(message(0.0001));
	assert.equal(guard.state.spent, 9625, "whole, successful calls settle at their cost");
	assert.equal(guard.snapshot().costUnanswered, 4);
	// So a retry loop of cut streams that had started cannot run under the cap, while a 429 streak can retry.
	const tight = createCostGuard({ capMicros: 2500, bound: () => 1000 });
	const loop = async (msg) => {
		let admitted = 0;
		for (let i = 0; i < 10; i++) {
			if (tight.admit(call()) !== null) break;
			admitted += 1;
			const stream = new FakeStream();
			tight.bind(stream);
			stream.end(msg);
			await flush();
		}
		return admitted;
	};
	assert.equal(await loop(failed()), 10, "ten 429s in a row are all admitted: nothing was billed");
	assert.equal(await loop(failed({ content: [{ type: "text", text: "x" }] })), 2, "two started-then-cut calls fit 2500 at 1000 each");
});

test("issue #1056: a started call that failed on Anthropic's own API is charged its reported input plus the output part of its bound", async () => {
	const ctx = inputOf(100_000);
	const options = { maxTokens: 4000 };
	const bound = callCostBound("streamSimple", OPUS_4_5, ctx, options, NO_ENV);
	assert.equal(bound, 100_000 * 6.25 + 4000 * 25, "the premise: the bound is the dearest input rate on the whole context, plus the output");
	assert.equal(callOutputBound("streamSimple", OPUS_4_5, ctx, options, NO_ENV), 4000 * 25, "its output part");
	// pi's terminal message of a call cut after content: message_start's counts, priced as pi prices them.
	const cut = ({ input = 20_000, cacheRead = 0, cacheWrite = 0, output = 3, content = [{ type: "text", text: "partial" }], stopReason = "error" } = {}) => {
		const cost = { input: (input * 5) / 1e6, output: (output * 25) / 1e6, cacheRead: (cacheRead * 0.5) / 1e6, cacheWrite: (cacheWrite * 6.25) / 1e6 };
		cost.total = cost.input + cost.output + cost.cacheRead + cost.cacheWrite;
		return { role: "assistant", stopReason, content, usage: { input, output, cacheRead, cacheWrite, cost } };
	};
	const settleOne = async (model, msg, ctxOf = ctx) => {
		const guard = createCostGuard({ capMicros: 100_000_000, env: NO_ENV });
		assert.equal(guard.admit({ method: "streamSimple", model, args: [ctxOf, options] }), null);
		const stream = new FakeStream();
		guard.bind(stream);
		stream.end(msg);
		await flush();
		return { spent: guard.state.spent, snap: guard.snapshot() };
	};
	// Its input as reported (20,000 x $5/M = $0.1) plus 4,000 output tokens at $25/M: $0.2, not the $0.725 bound.
	assert.equal((await settleOne(OPUS_4_5, cut())).spent, 100_000 + 100_000);
	assert.equal((await settleOne(OPUS_4_5, cut({ stopReason: "aborted" }))).spent, 200_000, "aborted after it started: the same");
	// Cache reads and writes are input too, each at its own price.
	// Rounded up to the micro-dollar, never down: the three float prices sum to a hair above $0.0375.
	const cached = (await settleOne(OPUS_4_5, cut({ input: 1000, cacheRead: 40_000, cacheWrite: 2000 }))).spent;
	assert.ok(cached >= 5000 + 20_000 + 12_500 + 100_000 && cached <= 5000 + 20_000 + 12_500 + 100_000 + 1, `${cached}`);
	// Every rule of the old charge still holds where the report is no evidence: the whole bound.
	const elsewhere = [
		{ ...OPUS_4_5, provider: "openrouter", baseUrl: "https://openrouter.ai/api" },
		{ ...OPUS_4_5, provider: "minimax", baseUrl: "https://api.minimax.io/anthropic" },
		{ ...OPUS_4_5, baseUrl: "https://openrouter.ai/api" },
		{ ...OPUS_4_5, baseUrl: "http://api.anthropic.com" },
		{ ...OPUS_4_5, baseUrl: "https://api.anthropic.com:8443" },
		{ ...OPUS_4_5, baseUrl: "https://api.anthropic.com.example.test" },
		{ ...OPUS_4_5, baseUrl: "http://127.0.0.1:9" },
		{ ...OPUS_4_5, baseUrl: "not a url" },
		{ ...OPUS_4_5, provider: "vercel-ai-gateway" },
	];
	for (const model of elsewhere) {
		assert.equal(anthropicInputTrusted(model), false, `${model.provider} ${model.baseUrl}`);
		assert.equal((await settleOne(model, cut())).spent, bound, `${model.provider} ${model.baseUrl}: the whole bound`);
	}
	assert.deepEqual([...ANTHROPIC_INPUT_HOSTS], ["api.anthropic.com"]);
	assert.equal(anthropicInputTrusted(OPUS_4_5), true);
	assert.equal(anthropicInputTrusted({ ...OPUS_4_5, baseUrl: "https://api.anthropic.com/" }), true, "a path is no other host");
	// No input reported (a report broken or cut before message_start's counts): the whole bound.
	assert.equal((await settleOne(OPUS_4_5, cut({ input: 0 }))).spent, bound, "no input: the whole bound");
	// An input price that is not a number: the whole bound.
	const broken = cut();
	broken.usage.cost.input = Number.NaN;
	assert.equal((await settleOne(OPUS_4_5, broken)).spent, bound, "an unpriced input: the whole bound");
	// Never started on Anthropic's own API: as before, metered and counted.
	const none = await settleOne(OPUS_4_5, cut({ content: [] }));
	assert.deepEqual([none.spent, none.snap.costUnanswered], [Math.ceil(cut({ content: [] }).usage.cost.total * 1e6), 1], "never started: its metered cost (about $0.100075, rounded up), counted");
	// A charge is never below pi's own price.
	const dear = cut();
	dear.usage.cost.total = 0.9;
	assert.equal((await settleOne(OPUS_4_5, dear)).spent, 900_000, "pi's price above both: pi's price");
	// More than LONG_CONTEXT_TOKENS of input with no catalog tiers: the input doubled, the output at 1.5 x (the synthetic
	// tier the bound already reads), so the long-context lift is part of the charge.
	const longCtx = inputOf(300_000);
	assert.equal(callOutputBound("streamSimple", OPUS_4_5, longCtx, options, NO_ENV), 4000 * 25 * 1.5);
	const long = await settleOne(OPUS_4_5, cut({ input: 250_000 }), longCtx);
	assert.ok(250_000 > LONG_CONTEXT_TOKENS);
	assert.equal(long.spent, 2 * 250_000 * 5 + 4000 * 37.5, "doubled input plus the 1.5 x output part");
	assert.equal(long.snap.longContext, 1, "and it counts as a long-context call, as before");
});

test("issue #1056: callOutputBound is the output term of callCostBound, never above it, and unbounded where the bound is", () => {
	const ctx = inputOf(10_000);
	// The dearest output rate over the model's table and its fallbacks' (FABLE_5's are cheaper: its own $50/M wins).
	assert.equal(callOutputBound("streamSimple", FABLE_5, ctx, { maxTokens: 1000 }, NO_ENV), 1000 * 50);
	assert.equal(callOutputBound("streamSimple", OPUS_4_5, ctx, {}, NO_ENV), 64_000 * 25, "no cap asked: the model's maxTokens, as the bound reads");
	assert.equal(callOutputBound("streamSimple", OPUS_4_5, ctx, { maxTokens: 1000, reasoning: "high" }, NO_ENV), 64_000 * 25, "reasoning lifts the cap to the model's, as the bound reads");
	for (const model of [OPUS_4_5, FABLE_5, GPT_5_4, GPT_5_5, FLAT]) {
		for (const opts of [{}, { maxTokens: 10 }, { maxTokens: 2000 }]) {
			const b = callCostBound("streamSimple", model, ctx, opts, NO_ENV);
			const o = callOutputBound("streamSimple", model, ctx, opts, NO_ENV);
			assert.ok(Number.isSafeInteger(o) && o >= 0 && o <= b, `${model.id} ${JSON.stringify(opts)}: ${o} within ${b}`);
		}
	}
	assert.equal(callOutputBound("streamSimple", { ...OPUS_4_5, api: "no-such-api" }, ctx, {}, NO_ENV), Infinity);
	assert.equal(callOutputBound("streamSimple", OPUS_4_5, ctx, { maxTokens: Number.NaN }, NO_ENV), Infinity);
	assert.equal(callOutputBound("streamSimple", { ...FLAT, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }, ctx, {}, NO_ENV), 0, "zero-rated: 0");
	// The service tier multiplies it as it multiplies the bound.
	assert.equal(callOutputBound("streamSimple", GPT_5_4, ctx, { maxTokens: 1000, apiKey: "sk-x" }, NO_ENV), Math.ceil(1000 * GPT_5_4.cost.output * 2));
});

test("an admitted dispatch that threw, or returned no answer object, counts costUnanswered; a slot a synchronous forward flushed does not (issue #571)", async () => {
	const UP = { ...FLAT, provider: "anthropic", id: "up" };
	const zeros = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } };
	class Router {
		streamSimple(model, context, options) {
			if (model.id === "boom") throw new Error("provider setup failed");
			const stream = new FakeStream();
			if (model.id === "proxy") {
				// A synchronous forward: the upstream is admitted while this call's own slot is still unbound.
				const forward = this.streamSimple(UP, context, options);
				forward.result().then((answer) => stream.end({ ...answer, usage: zeros }));
				return stream;
			}
			stream.end({ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 1100, cost: { total: 0.0045 } } });
			return stream;
		}
	}
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 100_000 });
	const guard = createCostGuard({ capMicros: 100_000, bound: () => 10_000 });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	const layer = wrapModelRuntime({ ModelRuntime: Router, meter, hardStop, guard });
	try {
		const runtime = new Router();
		await runtime.streamSimple({ ...FLAT, provider: "router", id: "proxy" }, {}, {}).result();
		await flush();
		assert.deepEqual([meter.state.calls, guard.snapshot().costUnanswered, meter.snapshot().costUnreported], [2, 0, 0], "the forward's flush is not a lost answer");
		const settled = dollarSettlement({ tokens: { ...meter.snapshot(), unmeteredChildren: 0, ...guard.snapshot() }, usage: meter.usageSnapshot(), reservedMicros: 100_000, trusted: true });
		assert.deepEqual(settled, { settledMicros: 4500, basis: "metered" }, "a synchronous forward under a cap settles metered at the upstream's cost");
		assert.throws(() => runtime.streamSimple({ ...FLAT, id: "boom" }, {}, {}), /provider setup failed/, "the throw is not swallowed");
		assert.equal(guard.state.unanswered, 1, "a dispatch that threw is counted");
		assert.equal(guard.state.inflight, 0, "and settled at once, at its bound");
	} finally {
		layer.restore();
	}
	// A dispatch that returned neither a stream nor a promise: counted.
	const odd = createCostGuard({ capMicros: 100_000, bound: () => 1000 });
	odd.admit(call());
	odd.bind({});
	assert.deepEqual([odd.state.spent, odd.state.unanswered], [1000, 1]);
	// A slot flushed by the next admit or the snapshot: charged its bound, not counted.
	const flushed = createCostGuard({ capMicros: 100_000, bound: () => 1000 });
	flushed.admit(call());
	flushed.admit(call());
	assert.deepEqual([flushed.snapshot().costUnanswered, flushed.state.spent], [0, 2000]);
	// A zero-rated call (bound 0) costs nothing, answered or not.
	const free = createCostGuard({ capMicros: 0, bound: () => 0 });
	free.admit(call());
	free.bind({});
	assert.equal(free.snapshot().costUnanswered, 0);
});

test("a stream method whose dispatch answered with a promise: a stream it resolves to is metered and settled from its result, a rejection is unpriced (issue #571)", async () => {
	const whole = { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 1100, cost: { total: 0.0045 } } };
	// pi-ai's legacy streamSimple hands a registry entry's answer on as it is: an entry answering Promise<stream>.
	const inner = {
		streamSimple: async (model) => {
			if (model.id === "down") throw new Error("async provider failed");
			const stream = new FakeStream();
			stream.end(whole);
			return stream;
		},
		stream: () => null,
	};
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 100_000 });
	const guard = createCostGuard({ capMicros: 100_000, bound: () => 10_000 });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	const compat = wrapProviderStreams({ inner, fallbackModels: { getProvider: () => null }, meter, hardStop, guard, dispatch: new AsyncLocalStorage() });
	// A caller that awaits the promise gets a working stream, and its spend is on the line.
	const answer = await (await compat.streamSimple({ ...FLAT, id: "up" }, {}, {})).result();
	await flush();
	assert.equal(answer.usage.cost.total, 0.0045);
	assert.deepEqual([meter.state.calls, meter.state.unresolved, meter.state.cost, guard.state.spent, guard.state.inflight], [1, 0, 0.0045, 4500, 0], "metered and settled at its cost, not unseen");
	const settled = dollarSettlement({ tokens: { ...meter.snapshot(), unmeteredChildren: 0, ...guard.snapshot() }, usage: meter.usageSnapshot(), reservedMicros: 100_000, trusted: true });
	assert.deepEqual(settled, { settledMicros: 4500, basis: "metered" });
	// A promise that rejects: charged its bound, and a call with no usage on the line (unpriced), so the run floors.
	await assert.rejects(compat.streamSimple({ ...FLAT, id: "down" }, {}, {}), /async provider failed/);
	await flush();
	assert.deepEqual([meter.state.calls, meter.state.unpriced, guard.state.spent, guard.snapshot().costUnanswered], [2, 1, 14_500, 0]);
});

test("a promise of a stream: resolving to something that is not a stream is unpriced at the bound, and an async forward is metered once (issue #571)", async () => {
	const whole = { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 1100, cost: { total: 0.0045 } } };
	const setup = (streamSimple) => {
		const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 1_000_000 });
		const guard = createCostGuard({ capMicros: 1_000_000, bound: () => 10_000 });
		const box = {};
		box.compat = wrapProviderStreams({ inner: { streamSimple: (...args) => streamSimple(box, ...args), stream: () => null }, fallbackModels: { getProvider: () => null }, meter, hardStop: makeHardStopStream({ createStream: () => new FakeStream() }), guard, dispatch: new AsyncLocalStorage() });
		return { meter, guard, compat: box.compat };
	};
	// An async entry that resolves to a message rather than a stream: no usage to settle from.
	const odd = setup(async () => whole);
	await odd.compat.streamSimple({ ...FLAT, id: "odd" }, {}, {});
	await flush();
	assert.deepEqual([odd.meter.state.unpriced, odd.meter.state.cost, odd.guard.state.spent], [1, 0, 10_000], "the meter's unpriced, the guard's bound");
	// An async router entry that forwards through the legacy call and resolves to the forward's own stream.
	const routed = setup((box, model, context, options) => {
		if (model.id === "router") {
			return (async () => {
				await null;
				return box.compat.streamSimple({ ...FLAT, id: "upstream" }, context, options);
			})();
		}
		const stream = new FakeStream();
		stream.end(whole);
		return stream;
	});
	await (await routed.compat.streamSimple({ ...FLAT, id: "router" }, {}, {})).result();
	await flush();
	assert.deepEqual([routed.meter.state.calls, routed.meter.state.total, routed.meter.state.cost, routed.meter.state.unresolved], [2, 1100, 0.0045, 0], "the forward's usage counted once");
});

test("the guard charges a call its bound by the meter's own predicate: an Anthropic answer whose output count stuck at 1 stops a $2 job at the cap (issue #571)", async () => {
	const CLAUDE = { ...FLAT, api: "anthropic-messages", provider: "anthropic", id: "claude-x" };
	const stuck = { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "x".repeat(60_000) }], usage: { input: 2000, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2001, cost: { total: 0.006015 } } };
	const { FakeRuntime, calls } = fakeRuntimeClass((s) => s.end(stuck));
	const stops = [];
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 2_000_000, onStop: (reason) => stops.push(reason) });
	const guard = createCostGuard({ capMicros: 2_000_000, bound: () => 600_000 });
	const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
	const layer = wrapModelRuntime({ ModelRuntime: FakeRuntime, meter, hardStop, guard });
	try {
		const runtime = new FakeRuntime();
		for (let i = 0; i < 10 && meter.state.stopReason === null; i++) {
			await runtime.streamSimple(CLAUDE, {}, {}).result();
			await flush();
		}
		assert.deepEqual([calls.length, guard.state.spent, stops], [3, 1_800_000, [COST_CAP]], "three bounds fit $2, the fourth is refused");
		assert.equal(meter.snapshot().costUnreported, 3, "and each is counted by the meter, by the same predicate");
	} finally {
		layer.restore();
	}
});

test("the image ceiling is the larger of the api's and the model family's", () => {
	const image = { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" };
	const blockBytes = Buffer.byteLength(JSON.stringify(image));
	const context = { messages: [{ role: "user", content: [image] }] };
	const bytes = Buffer.byteLength(JSON.stringify(context));
	const zeroOut = (api, id) => ({ ...FLAT, api, id, maxTokens: 1, cost: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } });
	// vercel-ai-gateway serves OpenAI's gpt-4o-mini over anthropic-messages; Bedrock serves Pixtral over converse.
	assert.equal(callCostBound("streamSimple", zeroOut("anthropic-messages", "openai/gpt-4o-mini"), context, {}, NO_ENV), bytes + 8192 + (48_169 - blockBytes));
	assert.equal(callCostBound("streamSimple", zeroOut("bedrock-converse-stream", "mistral.pixtral-large-2502-v1:0"), context, {}, NO_ENV), bytes + 8192 + (15_750 - blockBytes));
	assert.equal(callCostBound("streamSimple", zeroOut("anthropic-messages", "o3-mini"), context, {}, NO_ENV), bytes + 8192 + (48_169 - blockBytes), "the o-series");
	assert.equal(callCostBound("streamSimple", zeroOut("anthropic-messages", "claude-opus-4-1"), context, {}, NO_ENV), bytes + 8192 + (5334 - blockBytes), "no family match: the api's");
	assert.equal(callCostBound("streamSimple", zeroOut("openai-completions", "pixtral-12b"), context, {}, NO_ENV), bytes + 8192 + (48_169 - blockBytes), "the larger of the two");
});

test("with no cap there is no guard, so the exit line carries no cost counter at all", () => {
	// run-job spreads costGuard.snapshot() only when a guard exists (pinned in compose.test.mjs); the meter's own
	// snapshot, all a no-cap job emits, has none of the guard's keys.
	const keys = Object.keys(createUsageMeter({ maxTokens: null }).snapshot());
	for (const key of ["costCapMicros", "costRefused", "boundExceeded", "longContext", "costUnjudged", "costUnanswered"]) assert.ok(!keys.includes(key), key);
	assert.deepEqual(Object.keys(createCostGuard({ capMicros: 0 }).snapshot()), ["costCapMicros", "costRefused", "boundExceeded", "longContext", "costUnjudged", "costUnanswered"]);
});

// ── Issue #500: spend in other processes (`external`) ──────────────────────────────────────────────────────

test("external: the guard judges spent + inflight + external() + bound, read at every admit", async () => {
	let outside = 301;
	const logged = [];
	const guard = createCostGuard({ capMicros: 1000, bound: () => 600, external: () => outside, log: (event, fields) => logged.push(fields) });
	assert.equal(guard.admit(call()), null, "0 + 0 + 301 + 600 <= 1000");
	const first = new FakeStream();
	guard.bind(first);
	first.end(message(0.0001));
	await flush();
	assert.equal(guard.admit(call()), COST_CAP, "100 + 0 + 301 + 600 > 1000: the outside spend is what tips it");
	assert.deepEqual(logged, [{ bound: 600, external: 301, spent: 100, inflight: 0, cap: 1000 }], "numbers only, the outside part named");
	outside = 0;
	assert.equal(guard.admit(call()), null, "read again at the next admit, not once");
});

test("external fails closed: a non-number, NaN, Infinity, a negative or a throw refuses the call", () => {
	for (const answer of [undefined, null, "5", Number.NaN, Infinity, -1, () => {
		throw new Error("ENOENT");
	}]) {
		const logged = [];
		const guard = createCostGuard({ capMicros: 1_000_000, bound: () => 1, external: typeof answer === "function" ? answer : () => answer, log: (event, fields) => logged.push(fields) });
		assert.equal(guard.admit(call()), COST_CAP, String(answer));
		assert.deepEqual(logged, [{ why: "external", spent: 0, inflight: 0, cap: 1_000_000 }], String(answer));
	}
	assert.throws(() => createCostGuard({ capMicros: 1, external: 5 }), /external must be a function/);
});

test("spend() reports spent and in-flight; the snapshot, and so the exit line, is unchanged with or without external", async () => {
	const guard = createCostGuard({ capMicros: 10_000, bound: () => 600, external: () => 0 });
	guard.admit(call());
	const done = new FakeStream();
	guard.bind(done);
	guard.admit(call());
	guard.bind(new FakeStream());
	done.end(message(0.000_25));
	await flush();
	assert.deepEqual(guard.spend(), { spentMicros: 250, inflightMicros: 600 });
	const line = '{"costCapMicros":10000,"costRefused":0,"boundExceeded":0,"longContext":0,"costUnjudged":0,"costUnanswered":0}';
	assert.equal(JSON.stringify(guard.snapshot()), line, "external set: the exit line's cost fields are byte-identical");
	assert.equal(JSON.stringify(createCostGuard({ capMicros: 10_000, bound: () => 600 }).snapshot()), line);
	const policy = createPolicyGuard({ maxCostMicros: 1000, external: () => 2000, env: {} });
	assert.equal(policy.admit({ method: "streamSimple", model: { ...FLAT, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }, args: [{}, {}] }), COST_CAP, "createPolicyGuard hands external to the cost guard");
	assert.deepEqual(Object.keys(policy.snapshot()), ["costCapMicros", "costRefused", "boundExceeded", "longContext", "costUnjudged", "costUnanswered"]);
	assert.deepEqual(policy.spend(), { spentMicros: 0, inflightMicros: 0 });
	assert.deepEqual(createPolicyGuard({ allowedModels: [{ provider: "p", model: "m" }] }).spend(), { spentMicros: 0, inflightMicros: 0 }, "zeros without a cap");
});


test("Radius routes, zero-rate rows and custom gateways never dispatch under a local cost cap (#693)", async () => {
	for (const [id, baseUrl, cost] of [
		["balanced", "https://radius.pi.dev/v1", FLAT.cost],
		["recursive/flint", "https://radius.pi.dev/v1", { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }],
		["cheap", "https://custom.invalid/v1", FLAT.cost],
	]) {
		const model = { ...FLAT, provider: "radius", api: "pi-messages", id, baseUrl, cost };
		const { FakeRuntime, calls } = fakeRuntimeClass((stream) => stream.end(message(0)));
		const meter = createUsageMeter({ maxCostMicros: 1_000_000_000 });
		const guard = createCostGuard({ capMicros: 1_000_000_000 });
		const hardStop = makeHardStopStream({ createStream: () => new FakeStream() });
		const layer = wrapModelRuntime({ ModelRuntime: FakeRuntime, meter, hardStop, guard });
		try {
			const result = await new FakeRuntime().streamSimple(model, {}, { maxTokens: 1 }).result();
			assert.equal(result.stopReason, "aborted");
			assert.equal(meter.state.stopReason, COST_CAP);
			assert.equal(guard.refusedWhy(), "unboundable");
			assert.deepEqual(calls, [], `${id}: no provider dispatch even with a large cap and tiny requested output`);
		} finally {
			layer.restore();
		}
	}
});

// ── Issue #985: a call refused only by other calls' holds waits for them ────────────────────────────────────
//
// Every test below asserts the cap's invariant at EACH step, not only at the end (`within`): what the guard settled,
// plus what it holds in flight, plus the outside spend where there is one, never passes the cap.

/**
 * A fake interval: the drain the guard arms while anyone waits, run by hand (`tick()`). `alive` is whether it keeps the
 * process alive now: ref'd (true) or unref'd (false), as a Node timer is.
 */
function fakeTimer() {
	const timer = { armed: null, unrefs: 0, alive: false };
	timer.set = (run, ms) => {
		timer.alive = true;
		timer.armed = { run, ms, unref: () => ((timer.unrefs += 1), (timer.alive = false)), ref: () => (timer.alive = true) };
		return timer.armed;
	};
	timer.clear = (handle) => {
		if (timer.armed !== handle) return;
		timer.armed = null;
		timer.alive = false;
	};
	timer.tick = () => timer.armed?.run();
	return timer;
}

/** A guard for the waiting tests: an injected clock and timer, the bound read off the call's model (`model.bound`). */
function waitingGuard({ capMicros, external = null, externalInflight = null, claim = null, outsideWaiting = null }) {
	const clock = { now: 0 };
	const timer = fakeTimer();
	const logged = [];
	const guard = createCostGuard({ capMicros, bound: (method, model) => model.bound, external, externalInflight, claim, outsideWaiting, log: (event, fields) => logged.push({ event, fields }), now: () => clock.now, setTimer: timer.set, clearTimer: timer.clear });
	const within = (label) => {
		const outside = external === null ? 0 : external();
		assert.ok(guard.state.spent + guard.state.inflight + outside <= capMicros, `${label}: spent ${guard.state.spent} + in flight ${guard.state.inflight} + outside ${outside} passed the cap ${capMicros}`);
	};
	return { guard, clock, timer, logged, within };
}

/** A call whose bound is `bound`, offered as the wrappers offer a waitable one (a retry carries its waiter). */
const sized = (bound, waiter = null) => ({ method: "streamSimple", model: { ...FLAT, bound }, args: [{}, {}], waitable: true, waiter });

/** Admit and bind a call of `bound` that fits now; returns its stream, to settle it. Not waitable: a call under a hold. */
function hold(guard, bound, { waitable = true } = {}) {
	const stream = new FakeStream();
	assert.equal(guard.admit(waitable ? sized(bound) : { ...sized(bound), waitable: false }), null, `a call of ${bound} fits`);
	guard.bind(stream);
	return stream;
}

/**
 * A call of `bound` queued the way the wrappers queue one (waitTurn): offered, told COST_WAIT, queued, then retried by
 * the drain with its waiter; bound to its stream once admitted, off the queue once it ends any other way.
 */
function queued(guard, bound) {
	const entry = { verdicts: [], stream: new FakeStream(), waiter: null };
	assert.equal(guard.admit(sized(bound)), COST_WAIT, `a call of ${bound} waits`);
	entry.waiter = guard.wait(() => {
		const verdict = guard.admit(sized(bound, entry.waiter));
		entry.verdicts.push(verdict);
		if (verdict === COST_WAIT) return;
		if (verdict === null) guard.bind(entry.stream);
		guard.leave(entry.waiter);
	});
	return entry;
}

test("issue #985: a call refused only by another call's hold waits, holding nothing, and is admitted when that hold settles", { timeout: 10_000 }, async () => {
	const { guard, clock, timer, logged, within } = waitingGuard({ capMicros: 1000 });
	const first = hold(guard, 600);
	within("first admitted");
	const second = queued(guard, 600); // 0 + 600 + 600 > 1000, and 0 + 600 <= 1000 once the first settles
	within("second waiting");
	assert.deepEqual([guard.state.inflight, guard.state.waited, guard.state.refused], [600, 1, 0], "the waiter holds nothing, and is no refusal");
	assert.deepEqual(logged, [{ event: "cost_wait", fields: { bound: 600, spent: 0, inflight: 600, cap: 1000, waiting: 0 } }], "numbers only");
	assert.equal(timer.armed?.ms, COST_WAIT_TICK_MS, "a drain timer runs while anyone waits");
	assert.equal(timer.unrefs, 1, "unref'd: a waiting call never keeps the runner alive");
	timer.tick();
	within("a tick");
	assert.deepEqual(second.verdicts, [COST_WAIT], "a tick with nothing settled: it waits on, in place");
	clock.now = 250;
	first.end(message(0.0001)); // 100 micro-dollars
	await flush();
	within("first settled");
	assert.deepEqual(second.verdicts, [COST_WAIT, null], "the settle drained the queue: 100 + 0 + 600 <= 1000");
	assert.deepEqual([guard.state.spent, guard.state.inflight], [100, 600]);
	assert.deepEqual(logged.at(-1), { event: "cost_waited", fields: { waitedMs: 250 } });
	assert.equal(timer.armed, null, "the timer stops with the last waiter");
	second.stream.end(message(0.0002));
	await flush();
	within("both settled");
	assert.deepEqual([guard.state.spent, guard.state.inflight, guard.state.refused, guard.refusedWhy()], [300, 0, 0, null]);
});

test("issue #985: a call is still refused when waiting cannot help: nothing in flight, or spent + outside + bound over the cap", { timeout: 10_000 }, async () => {
	const alone = waitingGuard({ capMicros: 500 });
	assert.equal(alone.guard.admit(sized(600)), COST_CAP, "nothing in flight: no settle can make room");
	alone.within("refused alone");
	assert.deepEqual(alone.logged, [{ event: "cost_refused", fields: { bound: 600, spent: 0, inflight: 0, cap: 500 } }]);
	const spentOut = waitingGuard({ capMicros: 1000 });
	const settled = hold(spentOut.guard, 500);
	settled.end(message(0.0005));
	await flush();
	hold(spentOut.guard, 300);
	spentOut.within("500 spent, 300 in flight");
	assert.equal(spentOut.guard.admit(sized(600)), COST_CAP, "500 + 600 > 1000 whatever settles");
	spentOut.within("refused");
	const outside = waitingGuard({ capMicros: 1000, external: () => 500 });
	hold(outside.guard, 100);
	outside.within("100 in flight, 500 outside");
	assert.equal(outside.guard.admit(sized(600)), COST_CAP, "0 + 500 + 600 > 1000: the outside spend counts as settled, so waiting cannot free it");
	outside.within("refused");
	const holding = waitingGuard({ capMicros: 1000 });
	hold(holding.guard, 600);
	assert.equal(holding.guard.admit({ ...sized(600), waitable: false }), COST_CAP, "a call that cannot wait (under an admitted dispatch) is refused as before");
	holding.within("refused");
	for (const { guard } of [alone, spentOut, outside, holding]) assert.equal(guard.state.waited, 0);
});

test("issue #985: a waiter is refused once the hold it waited for settles at its bound, its wait on the line", { timeout: 10_000 }, async () => {
	const { guard, clock, timer, logged, within } = waitingGuard({ capMicros: 1000 });
	const first = hold(guard, 600);
	const second = queued(guard, 600);
	within("waiting");
	clock.now = 40;
	// The first call STARTED and then failed: charged its whole bound (PR #534's rule), so no room appears.
	first.end({ role: "assistant", stopReason: "error", content: [{ type: "text", text: "partial" }], usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { total: 0.00001 } } });
	await flush();
	within("refused after the settle");
	assert.deepEqual(second.verdicts, [COST_CAP], "600 + 600 > 1000: waiting can no longer help");
	assert.deepEqual([guard.state.spent, guard.state.inflight, guard.state.refused], [600, 0, 1]);
	assert.deepEqual(logged.at(-1), { event: "cost_refused", fields: { bound: 600, waited: 40, spent: 600, inflight: 0, cap: 1000 } });
	assert.equal(guard.refusedWhy(), "over-cap");
	assert.equal(timer.armed, null, "nobody waits");
});

test("issue #985: the queue is FIFO: a small call that would fit waits behind a large waiter, which goes first", { timeout: 10_000 }, async () => {
	const { guard, within } = waitingGuard({ capMicros: 1000 });
	const first = hold(guard, 600);
	const large = queued(guard, 900); // 0 + 600 + 900 > 1000; 900 fits once the first settles
	within("large waiting");
	const small = queued(guard, 300); // 0 + 600 + 300 fits, but the large one waits ahead of it
	within("small waiting behind");
	assert.equal(guard.state.inflight, 600, "the small call did not take the room the large one waits for");
	// A call that cannot wait is not held behind the queue: it fits, so it is admitted.
	const forward = hold(guard, 300, { waitable: false });
	within("a call under a hold, past the queue");
	forward.end(message(0));
	first.end(message(0.0001));
	await flush();
	within("first settled");
	assert.deepEqual([large.verdicts, small.verdicts], [[null], [COST_WAIT]], "100 + 900 <= 1000 for the large one; 100 + 900 + 300 > 1000 for the small one");
	large.stream.end(message(0.0001));
	await flush();
	within("large settled");
	assert.deepEqual(small.verdicts, [COST_WAIT, null]);
	assert.deepEqual([guard.state.spent, guard.state.inflight, guard.state.waited], [200, 300, 2]);
});

test("issue #985: a settle inside admit (a stale slot flushed) drains on a microtask, never inside that admit", { timeout: 10_000 }, async () => {
	const { guard, within } = waitingGuard({ capMicros: 1000 });
	hold(guard, 600);
	const waiting = queued(guard, 600);
	assert.equal(guard.admit({ ...sized(300), waitable: false }), null, "admitted, and its dispatch threw: no bind");
	within("a stale slot");
	assert.equal(guard.admit({ ...sized(100), waitable: false }), null, "the stale slot is flushed, settled at its bound, inside this admit");
	assert.deepEqual(waiting.verdicts, [], "the settle did not retry the waiter inside admit: the one pending slot is this call's");
	guard.bind(new FakeStream());
	within("after the flush");
	await Promise.resolve();
	assert.deepEqual(waiting.verdicts, [COST_WAIT], "drained on the next microtask: 300 + 700 + 600 > 1000, and it waits on");
	within("drained");
});

test("issue #985: a waiter with no progress for COST_WAIT_IDLE_MS is refused over-cap; a settle meanwhile starts the count again", { timeout: 10_000 }, async () => {
	assert.equal(COST_WAIT_IDLE_MS, 15 * 60 * 1000, "the default idle limit's 15 minutes");
	const { guard, clock, timer, logged, within } = waitingGuard({ capMicros: 1000 });
	const settling = hold(guard, 300);
	hold(guard, 300); // never settles: a hung call
	const waiting = queued(guard, 700); // 0 + 600 + 700 > 1000; 700 fits once both settle
	clock.now = 10 * 60 * 1000;
	settling.end(message(0.0001)); // progress at minute 10: 100 + 300 + 700 > 1000, so it waits on
	await flush();
	within("minute 10");
	assert.deepEqual(waiting.verdicts, [COST_WAIT]);
	clock.now = 10 * 60 * 1000 + COST_WAIT_IDLE_MS - 1;
	timer.tick();
	within("just under the limit");
	assert.deepEqual(waiting.verdicts, [COST_WAIT, COST_WAIT], "past 15 minutes from the start, not from the last progress");
	clock.now = 10 * 60 * 1000 + COST_WAIT_IDLE_MS;
	timer.tick();
	within("refused");
	assert.deepEqual(waiting.verdicts, [COST_WAIT, COST_WAIT, COST_CAP]);
	assert.deepEqual(logged.at(-1), { event: "cost_refused", fields: { bound: 700, waited: 25 * 60 * 1000, spent: 100, inflight: 300, cap: 1000 } });
	assert.equal(guard.refusedWhy(), "over-cap");
	assert.equal(timer.armed, null);
});

test("issue #985: the drain timer picks up room that no settle of ours signals: a drop in the outside spend", () => {
	let outside = 301;
	const { guard, timer, within } = waitingGuard({ capMicros: 1000, external: () => outside });
	hold(guard, 100);
	const waiting = queued(guard, 600); // 0 + 100 + 301 + 600 > 1000; 301 + 600 <= 1000 with our hold in flight
	within("waiting");
	outside = 0; // a child's hold settled far below its bound
	within("the outside spend dropped");
	timer.tick();
	within("admitted on the tick");
	assert.deepEqual(waiting.verdicts, [null], "0 + 100 + 0 + 600 <= 1000");
	assert.equal(timer.armed, null);
});

test("issue #985: the policy guard offers the queue only with a cap, so a model list alone never defers a call", () => {
	const capped = createPolicyGuard({ maxCostMicros: 1000, allowedModels: [{ provider: FLAT.provider, model: FLAT.id }], env: {} });
	assert.deepEqual([typeof capped.wait, typeof capped.leave], ["function", "function"]);
	assert.equal(createPolicyGuard({ allowedModels: [{ provider: FLAT.provider, model: FLAT.id }] }).wait, undefined);
});

// ── Issue #985: the deferred call in the two halves ──────────────────────────────────────────────────────

/**
 * A stream as pi's EventStream behaves (pinned in pinned-api.test.mjs): push() queues an event and a terminal one
 * resolves result(); end() resolves result() with what it is given and ends the iteration.
 */
class EventFake {
	constructor() {
		this.events = [];
		this.waiting = [];
		this.done = false;
		this.final = new Promise((resolve) => (this.resolve = resolve));
	}
	push(event) {
		if (this.done) return;
		if (event.type === "done" || event.type === "error") {
			this.done = true;
			this.resolve(event.type === "done" ? event.message : event.error);
		}
		const waiter = this.waiting.shift();
		if (waiter) waiter({ value: event, done: false });
		else this.events.push(event);
	}
	end(result) {
		this.done = true;
		if (result !== undefined) this.resolve(result);
		for (const waiter of this.waiting.splice(0)) waiter({ value: undefined, done: true });
	}
	async *[Symbol.asyncIterator]() {
		while (true) {
			if (this.events.length > 0) yield this.events.shift();
			else if (this.done) return;
			else {
				const next = await new Promise((resolve) => this.waiting.push(resolve));
				if (next.done) return;
				yield next.value;
			}
		}
	}
	result() {
		return this.final;
	}
}

const answered = (cost) => ({ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 11, cost: { total: cost } } });
/** Answer a provider stream the way pi's providers do: start, a delta, done. Returns the final message. */
function answer(stream, cost) {
	const final = answered(cost);
	stream.push({ type: "start", partial: final });
	stream.push({ type: "text_delta", delta: "ok", partial: final });
	stream.push({ type: "done", reason: "stop", message: final });
	return final;
}
async function eventsOf(stream) {
	const events = [];
	for await (const event of stream) events.push(event);
	return events;
}

/** A runtime class whose provider streams the test answers by hand; `onCall` sees each dispatch. */
function handRuntime({ onCall = () => {} } = {}) {
	const calls = [];
	class HandRuntime {
		streamSimple(model, context, options) {
			const stream = new EventFake();
			calls.push({ model: model.id, stream });
			onCall(model, this, stream);
			return stream;
		}
	}
	return { HandRuntime, calls };
}

/** A capped install of the runtime half with a placeholder to defer with: cap 1000, every call's bound 600. */
function deferringLayer(Runtime, { bound = () => 600 } = {}) {
	const timer = fakeTimer();
	const meter = createUsageMeter({ maxCostMicros: 1000 });
	const guard = createCostGuard({ capMicros: 1000, bound, setTimer: timer.set, clearTimer: timer.clear });
	const layer = wrapModelRuntime({ ModelRuntime: Runtime, meter, hardStop: makeHardStopStream({ createStream: () => new EventFake() }), guard, deferred: makeDeferredStream({ createStream: () => new EventFake() }) });
	const within = (label) => assert.ok(guard.state.spent + guard.state.inflight <= 1000, `${label}: ${guard.state.spent} + ${guard.state.inflight}`);
	return { meter, guard, layer, timer, within };
}

test("issue #985: a deferred runtime call answers with a placeholder at once; its retry is dispatched once room appears, and every event follows in order", { timeout: 10_000 }, async () => {
	const { HandRuntime, calls } = handRuntime();
	const { meter, guard, layer, within } = deferringLayer(HandRuntime);
	try {
		const runtime = new HandRuntime();
		runtime.streamSimple(PHYSICAL, {}, {});
		const placeholder = runtime.streamSimple(PHYSICAL, {}, {});
		within("one admitted, one waiting");
		assert.equal(calls.length, 1, "the second call waits: the provider has seen one");
		assert.notEqual(placeholder, calls[0].stream);
		assert.deepEqual([meter.state.calls, meter.state.stopReason, guard.state.waited], [1, null, 1], "the placeholder is no call, and nothing stopped");
		meter.observe(placeholder, {});
		assert.equal(meter.state.calls, 1, "adopted: an observe that meets the placeholder does not count it");
		const seen = eventsOf(placeholder);
		answer(calls[0].stream, 0.0001);
		await flush();
		within("first settled, second dispatched");
		assert.equal(calls.length, 2, "the retry reached the provider, once");
		assert.deepEqual([guard.state.spent, guard.state.inflight], [100, 600], "bound once, on the retried call");
		const final = answer(calls[1].stream, 0.0002);
		assert.deepEqual((await seen).map((event) => event.type), ["start", "text_delta", "done"], "every event, in order");
		assert.equal(await placeholder.result(), final, "it ends with the retried call's own message");
		await flush();
		within("both settled");
		assert.deepEqual([meter.state.calls, meter.state.unresolved, guard.state.spent, guard.state.inflight], [2, 0, 300, 0], "counted once, on the stream the retry dispatched");
		assert.ok(Math.abs(meter.state.cost - 0.0003) < 1e-12);
	} finally {
		layer.restore();
	}
});

test("issue #985: an abort while waiting ends the placeholder aborted with zero usage, and a stop while waiting with that stop's hard stop; neither reaches the provider", { timeout: 10_000 }, async () => {
	const { HandRuntime, calls } = handRuntime();
	const { meter, guard, layer, timer, within } = deferringLayer(HandRuntime);
	try {
		const runtime = new HandRuntime();
		runtime.streamSimple(PHYSICAL, {}, {});
		const controller = new AbortController();
		const aborted = runtime.streamSimple(PHYSICAL, {}, { signal: controller.signal });
		const stopped = runtime.streamSimple(PHYSICAL, {}, {});
		assert.equal(guard.state.waited, 2);
		controller.abort();
		const gone = await aborted.result();
		assert.deepEqual([gone.stopReason, gone.errorMessage, gone.usage.cost.total], ["aborted", WAIT_ABORTED_MESSAGE, 0], "aborted, so pi does not retry it");
		const already = new AbortController();
		already.abort();
		const early = await runtime.streamSimple(PHYSICAL, {}, { signal: already.signal }).result();
		assert.equal(early.errorMessage, WAIT_ABORTED_MESSAGE, "an abort before it waits ends it at once");
		assert.equal(guard.state.waited, 2, "and it never queued");
		within("before the stop");
		meter.stop(TOKEN_BUDGET); // a stop that is not the guard's, picked up by the next drain
		timer.tick();
		const stop = await stopped.result();
		assert.deepEqual([stop.stopReason, stop.errorMessage], ["aborted", "pi-dispatch: token cap exceeded"]);
		assert.equal(calls.length, 1, "neither waiter reached the provider");
		assert.equal(timer.armed, null, "nobody waits");
		within("after the stop");
	} finally {
		layer.restore();
	}
});

test("issue #985: a deferred call's retry runs in the caller's own async context, not that of the settle that drained it", { timeout: 10_000 }, async () => {
	const context = new AsyncLocalStorage();
	const seen = [];
	const { HandRuntime, calls } = handRuntime({ onCall: () => seen.push(context.getStore()) });
	const { layer } = deferringLayer(HandRuntime);
	try {
		const runtime = new HandRuntime();
		runtime.streamSimple(PHYSICAL, {}, {});
		context.run("the waiting caller", () => runtime.streamSimple(PHYSICAL, {}, {}));
		answer(calls[0].stream, 0.0001);
		await flush();
		assert.deepEqual(seen, [undefined, "the waiting caller"]);
	} finally {
		layer.restore();
	}
});

test("issue #985: a call under an admitted call's dispatch (a router's forward) never waits for its parent's hold; a virtual model's physical call may", { timeout: 10_000 }, async () => {
	// The router forwards after an await, where only the AsyncLocalStorage still says whose dispatch this is.
	const forwards = [];
	const { HandRuntime, calls } = handRuntime({ onCall: (model, runtime) => {
		if (model.id === "router") Promise.resolve().then(() => forwards.push(runtime.streamSimple(PHYSICAL, {}, {})));
	} });
	const { meter, guard, layer } = deferringLayer(HandRuntime);
	try {
		new HandRuntime().streamSimple({ ...PHYSICAL, id: "router" }, {}, {});
		await flush();
		assert.equal(forwards.length, 1);
		assert.deepEqual([guard.state.waited, meter.state.stopReason], [0, COST_CAP], "refused: waiting for its own parent's hold could never end");
		const forwarded = await forwards[0].result();
		assert.equal(forwarded.errorMessage, "pi-dispatch: cost cap reached");
		assert.equal(calls.length, 1);
	} finally {
		layer.restore();
	}
	// A virtual model's physical re-entry runs under the outer call's dispatch token, which holds no bound: it waits.
	const { FakeRuntime, calls: virtualCalls } = fakeRuntimeClass(() => {});
	const timer = fakeTimer();
	const virtualMeter = createUsageMeter({ maxCostMicros: 1000 });
	const virtualGuard = createCostGuard({ capMicros: 1000, bound: () => 600, setTimer: timer.set, clearTimer: timer.clear });
	const virtualLayer = wrapModelRuntime({ ModelRuntime: FakeRuntime, meter: virtualMeter, hardStop: makeHardStopStream({ createStream: () => new EventFake() }), guard: virtualGuard, deferred: makeDeferredStream({ createStream: () => new EventFake() }) });
	try {
		const runtime = new FakeRuntime();
		runtime.streamSimple(PHYSICAL, {}, {});
		runtime.streamSimple(VIRTUAL, {}, {});
		assert.deepEqual([virtualGuard.state.waited, virtualMeter.state.stopReason], [1, null]);
		assert.deepEqual(virtualCalls, ["physical", "auto"], "the physical re-entry has not reached the provider");
	} finally {
		virtualLayer.restore();
	}
});

test("issue #985: the compat half defers a legacy call the same way, and dispatches it once room appears", { timeout: 10_000 }, async () => {
	const meter = createUsageMeter({ maxCostMicros: 1000 });
	const guard = createCostGuard({ capMicros: 1000, bound: () => 600 });
	const sent = [];
	const inner = { streamSimple: () => (sent.push(new EventFake()), sent.at(-1)), stream: () => new EventFake() };
	const streams = wrapProviderStreams({ inner, fallbackModels: null, meter, hardStop: makeHardStopStream({ createStream: () => new EventFake() }), guard, deferred: makeDeferredStream({ createStream: () => new EventFake() }) });
	streams.streamSimple(PHYSICAL, {}, {});
	const placeholder = streams.streamSimple(PHYSICAL, {}, {});
	assert.deepEqual([sent.length, guard.state.waited, meter.state.calls], [1, 1, 1]);
	answer(sent[0], 0.0001);
	await flush();
	assert.equal(sent.length, 2);
	const final = answer(sent[1], 0.0002);
	assert.equal(await placeholder.result(), final);
	await flush();
	assert.deepEqual([meter.state.calls, guard.state.spent, guard.state.inflight], [2, 300, 0]);
});

test("issue #985: a deferred classify answers with a promise of its retry's result", { timeout: 10_000 }, async () => {
	const calls = [];
	let release;
	class ClassifyRuntime {
		classify(model) {
			calls.push(model.id);
			return calls.length === 1 ? new Promise((resolve) => (release = resolve)) : Promise.resolve({ usage: { input: 10, cost: { total: 0.0002 } }, answers: { ok: true } });
		}
	}
	const { meter, guard, layer, within } = deferringLayer(ClassifyRuntime);
	try {
		const runtime = new ClassifyRuntime();
		const first = runtime.classify(PHYSICAL, {}, {});
		const second = runtime.classify(PHYSICAL, {}, {});
		within("one admitted, one waiting");
		assert.deepEqual([calls.length, guard.state.waited], [1, 1]);
		release({ usage: { input: 10, cost: { total: 0.0001 } }, answers: {} });
		await first;
		await flush();
		assert.equal(calls.length, 2);
		assert.deepEqual((await second).answers, { ok: true });
		await flush();
		within("both settled");
		assert.deepEqual([meter.state.calls, guard.state.spent, guard.state.inflight], [2, 300, 0]);
	} finally {
		layer.restore();
	}
});

test("issue #985: a guard without wait is never offered a wait, so every call is judged as before", () => {
	const offered = [];
	const { HandRuntime } = handRuntime();
	const childLike = { enforces: [COST_CAP], admit: (call) => (offered.push(Object.keys(call)), null) };
	const layer = wrapModelRuntime({ ModelRuntime: HandRuntime, meter: createUsageMeter({ maxCostMicros: 1000 }), hardStop: makeHardStopStream({ createStream: () => new EventFake() }), guard: childLike, deferred: makeDeferredStream({ createStream: () => new EventFake() }) });
	try {
		new HandRuntime().streamSimple(PHYSICAL, {}, {});
		assert.deepEqual(offered, [["method", "model", "args"]]);
	} finally {
		layer.restore();
	}
});

/** Whether `promise` settles within a few event-loop turns: "settled", or "hung" for one nobody will ever end. */
async function settlesSoon(promise) {
	const hung = new Promise((resolve) => setTimeout(() => resolve("hung"), 100));
	return Promise.race([Promise.resolve(promise).then(() => "settled", () => "settled"), hung]);
}

test("issue #985: a retry whose dispatch throws ends its placeholder aborted with the error, and the queue goes on", { timeout: 10_000 }, async () => {
	const calls = [];
	class ThrowingRuntime {
		streamSimple(model) {
			calls.push(model.id);
			if (calls.length === 2) throw new Error("provider exploded");
			return new EventFake();
		}
	}
	const { guard, layer, within } = deferringLayer(ThrowingRuntime);
	try {
		const runtime = new ThrowingRuntime();
		const first = runtime.streamSimple(PHYSICAL, {}, {});
		const placeholder = runtime.streamSimple(PHYSICAL, {}, {});
		answer(first, 0.0001); // the first call's own stream, as the meter hands it back
		await flush();
		within("after the retry threw");
		assert.equal(await settlesSoon(placeholder.result()), "settled", "the placeholder ends: a throw in the drain must not leave its caller waiting for ever");
		const ended = await placeholder.result();
		assert.deepEqual([ended.stopReason, ended.errorMessage, ended.usage.cost.total], ["aborted", "provider exploded", 0], "aborted, never error, so pi does not retry it");
		assert.deepEqual([calls.length, guard.snapshot().costUnanswered, guard.state.inflight], [2, 1, 0], "the throwing dispatch is charged its bound and counted, as any call whose dispatch threw");
	} finally {
		layer.restore();
	}
});

test("issue #985: a deferred classify whose caller aborts while it waits resolves aborted, and is never dispatched", { timeout: 10_000 }, async () => {
	const calls = [];
	let release;
	class ClassifyRuntime {
		classify(model) {
			calls.push(model.id);
			return new Promise((resolve) => (release = resolve));
		}
	}
	const { guard, layer, within } = deferringLayer(ClassifyRuntime);
	try {
		const runtime = new ClassifyRuntime();
		runtime.classify(PHYSICAL, {}, {});
		const controller = new AbortController();
		const waiting = runtime.classify(PHYSICAL, {}, { signal: controller.signal });
		controller.abort();
		assert.equal(await settlesSoon(waiting), "settled");
		const ended = await waiting;
		assert.deepEqual([ended.stopReason, ended.errorMessage, ended.usage.cost.total], ["aborted", WAIT_ABORTED_MESSAGE, 0]);
		release({ usage: { input: 10, cost: { total: 0.0001 } }, answers: {} });
		await flush();
		within("after the first settled");
		assert.deepEqual([calls.length, guard.state.inflight], [1, 0], "the aborted call never reached the provider");
	} finally {
		layer.restore();
	}
});

test("issue #985: a deferred legacy call whose caller aborts while it waits ends aborted, and is never dispatched", { timeout: 10_000 }, async () => {
	const meter = createUsageMeter({ maxCostMicros: 1000 });
	const guard = createCostGuard({ capMicros: 1000, bound: () => 600 });
	const sent = [];
	const inner = { streamSimple: () => (sent.push(new EventFake()), sent.at(-1)), stream: () => new EventFake() };
	const streams = wrapProviderStreams({ inner, fallbackModels: null, meter, hardStop: makeHardStopStream({ createStream: () => new EventFake() }), guard, deferred: makeDeferredStream({ createStream: () => new EventFake() }) });
	streams.streamSimple(PHYSICAL, {}, {});
	const controller = new AbortController();
	const placeholder = streams.streamSimple(PHYSICAL, {}, { signal: controller.signal });
	controller.abort();
	assert.equal(await settlesSoon(placeholder.result()), "settled");
	assert.equal((await placeholder.result()).errorMessage, WAIT_ABORTED_MESSAGE);
	answer(sent[0], 0.0001);
	await flush();
	assert.deepEqual([sent.length, guard.state.inflight, meter.state.calls], [1, 0, 1], "the aborted call never reached the provider and was never counted");
	assert.ok(guard.state.spent + guard.state.inflight <= 1000);
});

test("issue #985: a refusal that stops the job ends the waiting calls at once, not at the next tick", { timeout: 10_000 }, async () => {
	const { HandRuntime, calls } = handRuntime();
	const { meter, layer, timer, within } = deferringLayer(HandRuntime, { bound: (method, model) => model.bound ?? 600 });
	try {
		const runtime = new HandRuntime();
		runtime.streamSimple(PHYSICAL, {}, {});
		const waiting = runtime.streamSimple(PHYSICAL, {}, {});
		const refused = await runtime.streamSimple({ ...PHYSICAL, bound: 2000 }, {}, {}).result(); // larger than the cap alone
		assert.equal(refused.errorMessage, "pi-dispatch: cost cap reached");
		assert.equal(meter.state.stopReason, COST_CAP);
		assert.equal(await settlesSoon(waiting.result()), "settled", "the waiter got its hard stop without a tick of the drain timer");
		assert.equal((await waiting.result()).errorMessage, "pi-dispatch: cost cap reached");
		assert.deepEqual([calls.length, timer.armed], [1, null]);
		within("after the stop");
	} finally {
		layer.restore();
	}
});

test("issue #985: a waiter that leaves (an abort) lets the next one in at once", async () => {
	const { guard, within } = waitingGuard({ capMicros: 1000 });
	hold(guard, 600);
	const large = queued(guard, 500); // 0 + 600 + 500 > 1000
	const small = queued(guard, 300); // fits, but waits behind the large one
	within("both waiting");
	guard.leave(large.waiter);
	await Promise.resolve();
	within("the large one left");
	assert.deepEqual(small.verdicts, [null], "retried on the next microtask: 0 + 600 + 300 <= 1000");
	assert.deepEqual(large.verdicts, [], "the one that left is never retried");
});

test("issue #985: a drop in the outside spend is progress for the idle limit", () => {
	let outside = 400;
	const { guard, clock, timer, logged, within } = waitingGuard({ capMicros: 1000, external: () => outside });
	hold(guard, 100); // never settles
	const waiting = queued(guard, 600); // 0 + 100 + 400 + 600 > 1000; 400 + 600 <= 1000
	clock.now = 10 * 60 * 1000;
	outside = 350; // a child settled below its bound: progress, though still no room (100 + 350 + 600 > 1000)
	timer.tick();
	within("minute 10");
	clock.now = 10 * 60 * 1000 + COST_WAIT_IDLE_MS - 1;
	timer.tick();
	within("past 15 minutes from the start");
	assert.deepEqual(waiting.verdicts, [COST_WAIT, COST_WAIT], "not idle: the drop at minute 10 was progress");
	clock.now = 10 * 60 * 1000 + COST_WAIT_IDLE_MS;
	timer.tick();
	within("refused");
	assert.deepEqual(waiting.verdicts, [COST_WAIT, COST_WAIT, COST_CAP]);
	assert.equal(logged.at(-1).fields.waited, 25 * 60 * 1000);
});

// ── Issue #985, part 2: holds in OTHER processes (a role's child tasks, the parent's calls) ─────────────────────
//
// `externalInflight()` is the part of `external()` still in flight elsewhere (a parent: its children's open holds; a
// child: SPENT's in-flight part less its own). Each test asserts the cap at every step with the outside spend counted
// whole (`within`): admission never counts the outside in-flight part as free.

test("issue #985: a call refused only by holds in another process waits, holding nothing, and is admitted when they settle there", { timeout: 10_000 }, () => {
	let outside = 700; // another process: 100 settled, 600 in flight
	let inflight = 600;
	const { guard, timer, logged, within } = waitingGuard({ capMicros: 1000, external: () => outside, externalInflight: () => inflight });
	const waiting = queued(guard, 500); // 0 + 0 + 700 + 500 > 1000; 0 + 100 + 500 <= 1000 once the 600 settles
	within("waiting");
	assert.deepEqual([guard.state.inflight, guard.state.waited, guard.state.refused], [0, 1, 0], "nothing of its own in flight, and no refusal");
	assert.deepEqual(logged, [{ event: "cost_wait", fields: { bound: 500, spent: 0, inflight: 0, external: 700, externalInflight: 600, cap: 1000, waiting: 0 } }], "numbers only");
	timer.tick();
	within("a tick with nothing settled elsewhere");
	assert.deepEqual(waiting.verdicts, [COST_WAIT]);
	outside = 150; // the hold elsewhere settled at 50
	inflight = 0;
	timer.tick();
	within("admitted on the tick");
	assert.deepEqual(waiting.verdicts, [COST_WAIT, null], "0 + 0 + 150 + 500 <= 1000");
	assert.deepEqual([guard.state.inflight, timer.armed], [500, null]);
	assert.deepEqual(logged.at(-1), { event: "cost_waited", fields: { waitedMs: 0 } });
	// The same call with no in-flight reader: every outside micro-dollar counts as settled, so it is refused.
	const blind = waitingGuard({ capMicros: 1000, external: () => 700 });
	assert.equal(blind.guard.admit(sized(500)), COST_CAP, "nothing of its own to wait for, and the outside counted settled");
});

test("issue #985: what another process SETTLED is never waited for: refused when spent + settled outside + bound passes the cap, or when nothing is in flight anywhere", { timeout: 10_000 }, () => {
	for (const [outside, inflight, why] of [[700, 100, "600 settled elsewhere + 500 > 800"], [700, 0, "nothing in flight anywhere: 700 settled elsewhere + 500 > 800"]]) {
		const { guard, within } = waitingGuard({ capMicros: 800, external: () => outside, externalInflight: () => inflight });
		assert.equal(guard.admit(sized(500)), COST_CAP, why);
		within(why);
		assert.equal(guard.state.waited, 0);
	}
	// A waiter whose hold elsewhere settles at its bound: its wait can no longer help, so it is refused on the tick.
	let outside = 700;
	let inflight = 600;
	const { guard, timer, logged, within } = waitingGuard({ capMicros: 1000, external: () => outside, externalInflight: () => inflight });
	const waiting = queued(guard, 500);
	inflight = 0; // settled at its whole bound: 700 settled elsewhere + 500 > 1000
	timer.tick();
	within("refused");
	assert.deepEqual(waiting.verdicts, [COST_CAP]);
	assert.deepEqual(logged.at(-1), { event: "cost_refused", fields: { bound: 500, external: 700, externalInflight: 0, waited: 0, spent: 0, inflight: 0, cap: 1000 } });
});

test("issue #985: the in-flight reader fails toward refusing, never toward room; it is never more than the outside spend", { timeout: 10_000 }, () => {
	for (const [label, reader] of [["a throw", () => { throw new Error("unreadable"); }], ["NaN", () => NaN], ["negative", () => -1], ["a string", () => "600"], ["Infinity", () => Infinity], ["undefined", () => undefined]]) {
		const { guard, within } = waitingGuard({ capMicros: 1000, external: () => 700, externalInflight: reader });
		assert.equal(guard.admit(sized(500)), COST_CAP, `${label}: 0 in flight, so the 700 counts settled`);
		within(label);
	}
	// A reader that claims more than the outside spend is cut to it: 700 in flight, nothing settled, so the call waits;
	// admission still counts all 700.
	let outside = 700;
	const { guard, timer, within } = waitingGuard({ capMicros: 1000, external: () => outside, externalInflight: () => 5000 });
	const waiting = queued(guard, 500);
	within("waiting");
	timer.tick();
	assert.deepEqual(waiting.verdicts, [COST_WAIT], "700 + 500 > 1000 still");
	outside = 500;
	timer.tick();
	within("admitted");
	assert.deepEqual(waiting.verdicts, [COST_WAIT, null]);
	// An outside external that fails closed is refused as `external`, whatever the in-flight reader says.
	assert.equal(waitingGuard({ capMicros: 1000, external: () => NaN, externalInflight: () => 0 }).guard.admit(sized(1)), COST_CAP);
	assert.throws(() => createCostGuard({ capMicros: 1000, externalInflight: () => 0 }), /beside external/, "an in-flight part of nothing");
	assert.throws(() => createCostGuard({ capMicros: 1000, external: () => 0, externalInflight: 5 }), /must be a function/);
});

test("issue #985: progress elsewhere for the idle limit: a settled part that rose is progress, a new hold elsewhere alone is not", { timeout: 10_000 }, () => {
	// A new call elsewhere (the in-flight part rose, nothing settled): no progress, so the waiter is refused at 15 minutes.
	let outside = 750; // 150 settled elsewhere, 600 in flight
	let inflight = 600;
	const quiet = waitingGuard({ capMicros: 1000, external: () => outside, externalInflight: () => inflight });
	const stuck = queued(quiet.guard, 300); // 0 + 750 + 300 > 1000; 150 + 300 <= 1000 once the 600 settles
	quiet.clock.now = 10 * 60 * 1000;
	outside = 760;
	inflight = 610;
	quiet.timer.tick();
	quiet.within("minute 10");
	quiet.clock.now = COST_WAIT_IDLE_MS;
	quiet.timer.tick();
	quiet.within("refused at 15 minutes from the start");
	assert.deepEqual(stuck.verdicts, [COST_WAIT, COST_CAP], "a rise of the in-flight part is a new hold, not a settle");
	// A hold elsewhere settled and its process took the room again at once (between two readings): the in-flight part
	// is unchanged, the settled part rose. That is a settle, so the 15 minutes start again.
	outside = 750;
	inflight = 600;
	const busy = waitingGuard({ capMicros: 1000, external: () => outside, externalInflight: () => inflight });
	const patient = queued(busy.guard, 300);
	busy.clock.now = 10 * 60 * 1000;
	outside = 800; // 200 settled now, 600 in flight again
	busy.timer.tick();
	busy.within("minute 10");
	busy.clock.now = COST_WAIT_IDLE_MS;
	busy.timer.tick();
	busy.within("15 minutes from the start");
	assert.deepEqual(patient.verdicts, [COST_WAIT, COST_WAIT], "not idle: the settle at minute 10 was progress");
	busy.clock.now = 10 * 60 * 1000 + COST_WAIT_IDLE_MS;
	busy.timer.tick();
	busy.within("refused");
	assert.deepEqual(patient.verdicts, [COST_WAIT, COST_WAIT, COST_CAP]);
	assert.equal(busy.logged.at(-1).fields.waited, 25 * 60 * 1000);
});

test("issue #985: the drain timer keeps the process alive only while someone waits with nothing of ours in flight; close() lets go for good", { timeout: 10_000 }, async () => {
	let outside = 700;
	let inflight = 600;
	const { guard, timer, within } = waitingGuard({ capMicros: 1000, external: () => outside, externalInflight: () => inflight });
	const waiting = queued(guard, 500);
	assert.equal(timer.alive, true, "a wait for holds elsewhere: nothing else here keeps the event loop alive meanwhile");
	outside = 300; // 600 in flight elsewhere still, 0 settled: a call of our own fits beside it
	inflight = 300;
	const own = hold(guard, 100, { waitable: false }); // a call that may not wait is never held behind the queue
	timer.tick();
	within("our own hold in flight");
	assert.deepEqual(waiting.verdicts, [null], "300 + 100 + 500 <= 1000: admitted");
	assert.equal(timer.armed, null, "no waiter, no timer");
	// In-process waiting (PR 1's case) stays unref'd: a call of our own in flight has its socket.
	const second = queued(guard, 600); // 0 + 600 + 300 + 600 > 1000
	assert.equal(timer.alive, false, "unref'd while a call of ours is in flight");
	own.end(message(0.0001));
	await flush();
	within("our small hold settled; the 500 is still in flight");
	assert.equal(timer.alive, false);
	guard.close();
	assert.equal(timer.alive, false);
	outside = 0;
	inflight = 0;
	timer.tick();
	within("still waiting on our 500");
	assert.deepEqual(second.verdicts, [COST_WAIT, COST_WAIT], "retried at the settle and at the tick");
	// A waiter with nothing of ours in flight after close(): never ref'd again.
	const closed = waitingGuard({ capMicros: 1000, external: () => 700, externalInflight: () => 600 });
	closed.guard.close();
	queued(closed.guard, 500);
	assert.equal(closed.timer.alive, false, "after the meter's teardown a waiter never holds the runner past its exit line");
});

test("issue #985: the meter's teardown closes the guard, so a waiter left queued cannot keep the runner alive", { timeout: 10_000 }, async () => {
	const timer = fakeTimer();
	const guard = createCostGuard({ capMicros: 1000, bound: (method, model) => model.bound, external: () => 700, externalInflight: () => 600, setTimer: timer.set, clearTimer: timer.clear });
	const { handle } = await install({ copy: fakeCopy(["openai-completions"]), meter: createUsageMeter({ maxCostMicros: 1000 }), guard });
	assert.equal(guard.admit(sized(500)), COST_WAIT);
	guard.wait(() => {});
	assert.equal(timer.alive, true);
	handle.uninstall();
	assert.equal(timer.alive, false);
});

test("issue #985: the policy guard hands the cost guard the in-flight reader, its clock and its timer, and passes close() on", { timeout: 10_000 }, () => {
	const timer = fakeTimer();
	let outside = 700;
	let inflight = 600;
	const policy = createPolicyGuard({ maxCostMicros: 1000, env: {}, external: () => outside, externalInflight: () => inflight, setTimer: timer.set, clearTimer: timer.clear, now: () => 0 });
	// Input free, 250 output tokens at $2 per million: a bound of 500 micro-dollars, by the real callCostBound.
	const model = { ...FLAT, cost: { input: 0, output: 2, cacheRead: 0, cacheWrite: 0 }, maxTokens: 250 };
	assert.equal(callCostBound("streamSimple", model, { messages: [] }, {}, {}), 500);
	const call = { method: "streamSimple", model, args: [{ messages: [] }, {}], waitable: true, waiter: null };
	assert.equal(policy.admit(call), COST_WAIT, "waits for the 600 in flight elsewhere");
	policy.wait(() => {});
	assert.equal(timer.alive, true);
	policy.close();
	assert.equal(timer.alive, false);
	outside = 0;
	inflight = 0;
	assert.equal(policy.admit({ ...call, waitable: false }), null);
});

test("issue #985: a call that WAITED takes the room it fits in only with the wait claim; without it, it waits on, and a fresh call never asks", { timeout: 10_000 }, async () => {
	let won = false;
	let asked = 0;
	const { guard, clock, timer, logged, within } = waitingGuard({ capMicros: 1000, claim: () => ((asked += 1), won) });
	const first = hold(guard, 600);
	assert.equal(asked, 0, "a call that fits at once claims nothing");
	const waiting = queued(guard, 500); // 0 + 600 + 500 > 1000
	first.end(message(0.0001)); // 100 + 0 + 500 <= 1000: it fits, but another process may be about to take the same room
	await flush();
	within("fits, claim lost");
	assert.deepEqual([waiting.verdicts, asked, guard.state.inflight], [[COST_WAIT], 1, 0], "it waits on, holding nothing");
	timer.tick();
	assert.deepEqual([waiting.verdicts, asked], [[COST_WAIT, COST_WAIT], 2]);
	won = true;
	timer.tick();
	within("claimed and admitted");
	assert.deepEqual([waiting.verdicts, guard.state.inflight, timer.armed], [[COST_WAIT, COST_WAIT, null], 500, null]);
	assert.equal(logged.at(-1).event, "cost_waited");
	// A claim never won and nothing moving: refused at the idle limit, like any wait that cannot end; a throw is a loss.
	const stuck = waitingGuard({ capMicros: 1000, claim: () => { throw new Error("unreadable"); } });
	const holder = hold(stuck.guard, 600);
	const loser = queued(stuck.guard, 500);
	holder.end(message(0.0001));
	await flush();
	assert.deepEqual(loser.verdicts, [COST_WAIT]);
	stuck.clock.now = COST_WAIT_IDLE_MS;
	stuck.timer.tick();
	stuck.within("refused");
	assert.deepEqual(loser.verdicts, [COST_WAIT, COST_CAP]);
	assert.deepEqual(stuck.logged.at(-1), { event: "cost_refused", fields: { bound: 500, waited: COST_WAIT_IDLE_MS, spent: 100, inflight: 0, cap: 1000 } });
	assert.equal(clock.now, 0);
	assert.throws(() => createCostGuard({ capMicros: 1000, claim: true }), /claim must be a function/);
});

test("issue #985: while another process waits, a FRESH call that fits takes its turn too; without it, it starts waiting; nobody waiting, it asks for none", { timeout: 10_000 }, () => {
	let won = false;
	let others = true;
	const asked = [];
	const { guard, logged, within } = waitingGuard({ capMicros: 1000, external: () => 0, claim: (waited) => (asked.push(waited), won), outsideWaiting: () => others });
	assert.equal(guard.admit(sized(300)), COST_WAIT, "it fits, but another process waits and this generation's turn is taken");
	within("turn lost");
	assert.deepEqual([asked, guard.state.inflight], [[false], 0], "asked as a call that did not wait");
	assert.deepEqual(logged.at(-1), { event: "cost_wait", fields: { why: "turn", bound: 300, spent: 0, inflight: 0, external: 0, cap: 1000, waiting: 0 } });
	assert.equal(guard.admit(sized(300)), COST_WAIT);
	won = true;
	assert.equal(guard.admit(sized(300)), null, "in its turn");
	within("one admitted");
	others = false;
	won = false;
	asked.length = 0;
	assert.equal(guard.admit(sized(300)), null, "nobody waits anywhere: admitted as before, no turn asked");
	assert.deepEqual(asked, []);
	// The reader fails toward taking the turn: a throw, or anything but false, is someone waiting.
	for (const reader of [() => { throw new Error("unreadable"); }, () => undefined, () => 0, () => "no"]) {
		const g = waitingGuard({ capMicros: 1000, external: () => 0, claim: () => false, outsideWaiting: reader });
		assert.equal(g.guard.admit(sized(300)), COST_WAIT, String(reader));
	}
	assert.throws(() => createCostGuard({ capMicros: 1000, outsideWaiting: 1 }), /outsideWaiting must be a function/);
	assert.throws(() => createCostGuard({ capMicros: 1000, onQueue: 1 }), /onQueue must be a function/);
});

test("issue #985: onQueue hears when this process starts and stops having a waiter, on a microtask, never inside admit", { timeout: 10_000 }, async () => {
	const heard = [];
	const timer = fakeTimer();
	const guard = createCostGuard({ capMicros: 1000, bound: (method, model) => model.bound, onQueue: (count) => heard.push(count), setTimer: timer.set, clearTimer: timer.clear });
	const first = hold(guard, 600);
	const waiting = queued(guard, 600);
	assert.deepEqual(heard, [], "not synchronously");
	await flush();
	assert.deepEqual([heard, guard.waiting()], [[1], 1]);
	first.end(message(0.0001));
	await flush();
	assert.deepEqual([waiting.verdicts, heard, guard.waiting()], [[null], [1, 0], 0], "admitted: the wait is over");
});

test("issue #985: while anyone waits, a call that may NOT wait (a forward) and has no turn is refused under its own rule, turn, never admitted beside a waiter's turn", { timeout: 10_000 }, () => {
	let won = false;
	const { guard, logged, within } = waitingGuard({ capMicros: 1000, external: () => 0, claim: () => won, outsideWaiting: () => true });
	assert.equal(guard.admit({ ...sized(300), waitable: false }), COST_CAP, "it fits, but another process has this generation's turn");
	within("refused");
	assert.deepEqual([guard.state.inflight, guard.refusedWhy()], [0, "turn"], "not over-cap: the call fits, and a higher cap would not help");
	assert.ok(COST_REFUSALS.includes(guard.refusedWhy()), "a member of the exit line's closed set");
	assert.deepEqual(logged.at(-1), { event: "cost_refused", fields: { why: "turn", bound: 300, external: 0, spent: 0, inflight: 0, cap: 1000 } });
	won = true;
	const other = waitingGuard({ capMicros: 1000, external: () => 0, claim: () => won, outsideWaiting: () => true });
	assert.equal(other.guard.admit({ ...sized(300), waitable: false }), null, "in its own turn it is admitted");
	const nobody = waitingGuard({ capMicros: 1000, external: () => 0, claim: () => false, outsideWaiting: () => false });
	assert.equal(nobody.guard.admit({ ...sized(300), waitable: false }), null, "nobody waits: no turn, admitted as before");
});

// ── Issue #985, part 3: what the cap charged and the refusal's numbers, for the exit line and the record ──────────

test("issue #985: charges() says what the cap charged, the part above pi's own price (lifted) and the calls that waited; the charge less the lift is what pi priced", { timeout: 10_000 }, async () => {
	const { guard, within } = waitingGuard({ capMicros: 100_000_000 });
	const settleOne = async (bound, outcome, model = { ...FLAT, bound }) => {
		const stream = new FakeStream();
		assert.equal(guard.admit({ ...sized(bound), model }), null);
		guard.bind(stream);
		outcome(stream);
		await flush();
		within("settled");
	};
	await settleOne(1000, (s) => s.end(message(0.0002)));
	assert.deepEqual(guard.charges(), { spentMicros: 200, liftedMicros: 0, waited: 0 }, "a priced call is charged pi's price: nothing lifted");
	await settleOne(1000, (s) => s.end(message(0.002)));
	assert.deepEqual(guard.charges(), { spentMicros: 2200, liftedMicros: 0, waited: 0 }, "above its bound is still pi's price (boundExceeded), not a lift");
	await settleOne(1000, (s) => s.fail(new Error("transport died")));
	assert.deepEqual(guard.charges(), { spentMicros: 3200, liftedMicros: 1000, waited: 0 }, "no price: its whole bound is lifted");
	await settleOne(1000, (s) => s.end({ role: "assistant", stopReason: "error", content: [{ type: "text", text: "partial" }], usage: { input: 10, output: 5, cost: { total: 0.0001 } } }));
	assert.deepEqual(guard.charges(), { spentMicros: 4200, liftedMicros: 1900, waited: 0 }, "started, then failed: charged its bound, 1000 - 100 above pi's price");
	await settleOne(1000, (s) => s.end(message(0.0003, { input: 0 })));
	assert.deepEqual(guard.charges(), { spentMicros: 5200, liftedMicros: 2600, waited: 0 }, "no input reported: its bound, 1000 - 300 above");
	// Long context on anthropic-messages with no tiers: 2 x input-side and 1.5 x output above pi's base price.
	await settleOne(50_000_000, (s) => s.end({ role: "assistant", usage: { input: 250_000, output: 10_000, cacheRead: 0, cacheWrite: 0, cost: { input: 0.75, output: 0.15, cacheRead: 0, cacheWrite: 0, total: 0.9 } } }), { ...OPUS_4_5, bound: 50_000_000 });
	assert.deepEqual(guard.charges(), { spentMicros: 5200 + 1_725_000, liftedMicros: 2600 + 1_725_000 - 900_000, waited: 0 }, "the synthetic tier, 1,725,000, of which 825,000 is above pi's 900,000");
	assert.equal(guard.charges().spentMicros - guard.charges().liftedMicros, 200 + 2000 + 0 + 100 + 300 + 900_000, "the charge less the lift: each call's own price, rounded up");
	// A waiter counts once, whether it waited at admission only or also at its final payload.
	const small = waitingGuard({ capMicros: 1000 });
	const first = hold(small.guard, 600);
	const waiting = queued(small.guard, 600);
	assert.equal(small.guard.charges().waited, 1);
	first.end(message(0.0001));
	await flush();
	assert.deepEqual([waiting.verdicts, small.guard.charges()], [[null], { spentMicros: 100, liftedMicros: 0, waited: 1 }]);
	// Not in snapshot(): the exit line's cost counters keep their keys, and these follow `modelRefused`.
	assert.deepEqual(Object.keys(small.guard.snapshot()), ["costCapMicros", "costRefused", "boundExceeded", "longContext", "costUnjudged", "costUnanswered"]);
	assert.deepEqual(createPolicyGuard({ maxCostMicros: 1000 }).charges(), { spentMicros: 0, liftedMicros: 0, waited: 0 });
	assert.equal(createPolicyGuard({ allowedModels: [{ provider: FLAT.provider, model: FLAT.id }] }).charges(), null, "no cap: nothing charged");
});

test("issue #985: refusal() is the FIRST refusal's numbers (spent, the others' holds, the outside spend, the bound), none for a refusal with no bound, and a final payload's leave out its own hold", { timeout: 10_000 }, async () => {
	const over = waitingGuard({ capMicros: 1000, external: () => 150 });
	assert.equal(over.guard.refusal(), null, "nothing refused");
	const first = hold(over.guard, 500);
	first.end(message(0.0001));
	await flush();
	hold(over.guard, 300, { waitable: false });
	assert.equal(over.guard.admit({ ...sized(600), waitable: false }), COST_CAP, "100 + 300 + 150 + 600 > 1000, and it may not wait");
	assert.deepEqual(over.guard.refusal(), { spentMicros: 100, inflightMicros: 300, externalMicros: 150, boundMicros: 600 });
	assert.equal(over.guard.admit({ ...sized(900), waitable: false }), COST_CAP);
	assert.deepEqual(over.guard.refusal().boundMicros, 600, "first wins, as refusedWhy");
	const copy = over.guard.refusal();
	copy.boundMicros = 1;
	assert.equal(over.guard.refusal().boundMicros, 600, "a copy");
	// A first refusal with no bound has no numbers, and a later one does not take its place: they would not be its `why`'s.
	const unboundable = waitingGuard({ capMicros: 1000 });
	assert.equal(unboundable.guard.admit({ method: "generateImages", model: FLAT, args: [{}, {}] }), COST_CAP);
	assert.equal(unboundable.guard.admit({ ...sized(2000), waitable: false }), COST_CAP);
	assert.deepEqual([unboundable.guard.refusedWhy(), unboundable.guard.refusal()], ["unboundable", null]);
	const external = waitingGuard({ capMicros: 1000, external: () => Number.NaN });
	assert.equal(external.guard.admit(sized(10)), COST_CAP);
	assert.deepEqual([external.guard.refusedWhy(), external.guard.refusal()], ["external", null]);
	// A final payload: the call holds 600 (its admission), another holds 300, and the body grows it to 900.
	const policy = createPolicyGuard({ maxCostMicros: 1_200, env: {} });
	// An operator's own completions server: the body must keep its max_tokens, or it is unboundable (no numbers).
	const bodyOf = (bytes) => ({ max_tokens: 100, m: "x".repeat(bytes) });
	const tiny = { ...FLAT, cost: { input: 0.01, output: 0.01, cacheRead: 0, cacheWrite: 0 }, maxTokens: 100 };
	const request = { method: "streamSimple", model: tiny, args: [{}, { maxTokens: 100 }] };
	assert.equal(policy.admit(request), null);
	const options = policy.prepare({ ...request, stop() {} })[1];
	policy.bind(new FakeStream());
	const own = policy.spend().inflightMicros;
	assert.equal(policy.admit(request), null);
	policy.bind(new FakeStream());
	const others = policy.spend().inflightMicros - own;
	await assert.rejects(() => options.onPayload(bodyOf(120_000)));
	const grown = callCostBound("streamSimple", tiny, {}, { maxTokens: 100 }, {}, bodyOf(120_000));
	assert.equal(policy.refusedWhy(), "final-payload");
	assert.deepEqual(policy.refusal(), { spentMicros: 0, inflightMicros: others, externalMicros: 0, boundMicros: grown }, "the others' holds, not its own: the bound it asked to grow to is its part");
	assert.ok(others + grown > 1_200);
	assert.equal(createPolicyGuard({ allowedModels: [{ provider: FLAT.provider, model: FLAT.id }] }).refusal(), null);
});
