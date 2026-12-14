import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DRAFT_DOCUMENTED_MODELS, DRAFT_OVERHEAD_TOKENS, TASK_DRAFT_MAX_TOKENS, TASK_DRAFT_TYPICAL_WORDS, TASK_DRAFT_VIEW_BYTES, draftModelOf, draftNeedsMicros, draftRequestBytes } from "../src/task-draft-cost.mjs";
import { TASK_DRAFT_WORDS_BYTES } from "../src/task-draft.mjs";
import { TASK_DRAFT_CAP_MICROS } from "../src/task-draft-cap.mjs";

// Issue #1358 part 2: the console's number for what a draft needs is the runner's own, over pi's whole catalog, so a draft it
// offers is one the runner can make and one it refuses could not have been.

let runner = null, pi = null, importError = null;
try {
	runner = { ...(await import("../../image/runner/src/usage-meter.mjs")), ...(await import("../../image/runner/src/task-draft.mjs")) };
	pi = await import("@earendil-works/pi-ai/providers/all");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`REQUIRED here but not importable\n${importError}`);
const skip = pi ? false : "pi not installed; CI runs these";
const catalog = () => pi.getBuiltinProviders().flatMap((p) => pi.getBuiltinModels(p)).filter((m) => m.type === undefined || m.type === "chat");
const modelOf = (ref) => catalog().find((m) => `${m.provider}/${m.id}` === ref) ?? assert.fail(ref);

test("over pi's whole catalog the number is the runner's bound for the same request", { skip }, async () => {
	const { clampThinkingLevel } = await import("@earendil-works/pi-ai/models");
	assert.deepEqual([TASK_DRAFT_MAX_TOKENS, DRAFT_OVERHEAD_TOKENS, [...DRAFT_DOCUMENTED_MODELS].sort()], [runner.TASK_DRAFT_MAX_TOKENS, runner.TASK_DRAFT_OVERHEAD_TOKENS, Object.keys(runner.ANTHROPIC_ADDED_TOKENS).sort()]);
	let judged = 0;
	const unpriced = new Set();
	for (const m of catalog()) for (const size of [2500, 12_000]) {
		const context = { messages: [], systemPrompt: "" };
		context.systemPrompt = "x".repeat(size - JSON.stringify(context).length);
		const level = clampThinkingLevel(m, "off");
		const options = { maxTokens: 2048, ...(level === "off" ? {} : { reasoning: level }), ...(m.provider === "openai" ? { apiKey: "sk-x" } : {}) };
		const theirs = runner.taskDraftCostBound("streamSimple", m, context, options, {});
		const ours = draftNeedsMicros(m, size);
		judged += 1;
		// An api the runner does not price at all (Radius') is one it bounds no call of: the console offers no draft there, where one
		// would start a container, take one of the day's drafts and be refused.
		if (!runner.PRICED_APIS.includes(m.api)) unpriced.add(m.api);
		assert.equal(ours, theirs, `${m.provider}/${m.id} at ${size}`);
	}
	assert.ok(judged > 1500, String(judged));
	assert.ok(unpriced.size > 0, "and the catalog has such an api");
	for (const m of catalog().filter((x) => unpriced.has(x.api))) assert.equal(draftNeedsMicros(m, 2500), Infinity, `${m.provider}/${m.id}`);
});

test("the bytes it counts hold the runner's own request, whatever the words are, and not much more", { skip }, async () => {
	const chat = modelOf("anthropic/claude-haiku-5-5");
	for (const words of ["Show it is busy.", "é\n\"quoted\" `code` ```\n".repeat(80), "x".repeat(TASK_DRAFT_WORDS_BYTES), "```````` long fence ````````"]) for (const n of [0, 1, 20]) {
		const input = { repo: "acme/a-long-repository-name", words, automations: Array.from({ length: n }, (_, i) => ({ key: `automation-${i + 1}`, flow: `flow-number-${i}` })) };
		let bytes = null;
		await runner.executeTaskDraft({ input, provider: "anthropic", model: chat.id, capMicros: 1_000_000, outbox: "/nonexistent", env: {}, reader: { list: () => ({ paths: [], partial: false }), read: () => { throw new Error("none"); } }, runtime: { getModel: () => chat, completeSimple: async (_m, context, options) => {
			if (options.maxTokens === 2048 && !context.messages[0].content.includes("First say what you need to see")) bytes ??= Buffer.byteLength(JSON.stringify(context));
			return { stopReason: "stop", content: [{ type: "text", text: "NONE" }] };
		} } });
		const over = draftRequestBytes(input) - TASK_DRAFT_VIEW_BYTES - (bytes + runner.TASK_DRAFT_SHAPE_BYTES);
		assert.ok(over >= 0 && over < 400, `${over} over, ${n} automations, ${words.length} characters`);
	}
});

test("which models a draft fits at five cents, at the catalog's prices: the default does, with all but the longest words", { skip }, () => {
	const needs = (ref, words) => draftNeedsMicros(modelOf(ref), draftRequestBytes({ repo: "acme/web", words, automations: [{ flow: "fix" }] }));
	const longest = "x".repeat(TASK_DRAFT_WORDS_BYTES);
	for (const ref of ["anthropic/claude-sonnet-5-5", "anthropic/claude-haiku-4-5", "anthropic/claude-haiku-5-5", "openai/gpt-6-luna", "google/gemini-2.5-flash"]) assert.ok(needs(ref, "Show it is busy.") <= TASK_DRAFT_CAP_MICROS && (ref.endsWith("sonnet-5-5") || needs(ref, longest) <= TASK_DRAFT_CAP_MICROS), `${ref} ${needs(ref, longest)}`);
	for (const ref of ["anthropic/claude-opus-5-5", "anthropic/claude-fable-5-2", "openai/gpt-5.5"]) assert.ok(needs(ref, "Show it is busy.") > TASK_DRAFT_CAP_MICROS, ref);
	assert.deepEqual([needs("anthropic/claude-sonnet-5-5", "x".repeat(8000)) <= TASK_DRAFT_CAP_MICROS, needs("anthropic/claude-sonnet-5-5", longest) > TASK_DRAFT_CAP_MICROS], [true, true], "only the very longest words are too long for it");
});

test("a model of the overlay is read as pi composes it: its own price, its provider's address, and a server that reads no cap is no model for a draft", { skip }, () => {
	const deps = { builtinModel: (p, id) => catalog().find((m) => m.provider === p && m.id === id) ?? null, builtinChatModels: (p) => catalog().filter((m) => m.provider === p) };
	const cost = { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 };
	const overlay = (more) => ({ providers: { own: { baseUrl: "http://llm.lan/v1", api: "openai-completions", models: [{ id: "m", cost, maxTokens: 4000, ...more }] } } });
	const of = (doc, provider = "own", model = "m") => { const found = draftModelOf({ provider, model }, { overlay: doc, ...deps }); return found && draftNeedsMicros(found, 1000); };
	assert.equal(of(overlay({ compat: { maxTokensField: "max_tokens" } })), 8192 + 1000 + 2048 * 2);
	assert.equal(of(overlay({})), Infinity);
	assert.equal(of(overlay({ cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })), 0);
	assert.equal(of(overlay({ cost: undefined })), null);
	assert.equal(of(null, "anthropic", "nobody"), null);
	assert.equal(of(null, "anthropic", "claude-haiku-5-5"), Math.ceil((1024 + 1000) * 0.125 + 2048 * 0.5));
	// The same model at another address is not Anthropic's own host any more.
	assert.equal(of({ providers: { anthropic: { baseUrl: "https://proxy.example.org" } } }, "anthropic", "claude-haiku-5-5"), Math.ceil((8192 + 1000) * 0.125 + 2048 * 0.5));
});

test("the table in docs/costs.md says what each model needs, and whether it fits, as it is at the catalog's prices", { skip }, () => {
	const doc = readFileSync(new URL("../../docs/costs.md", import.meta.url), "utf8");
	const rows = [...doc.matchAll(/^\| `((?:anthropic|openai|google)\/[^`]+)`[^|]*\| \$(0\.\d\d) \| (yes|no) \|/gm)];
	assert.equal(rows.length, 7);
	for (const [, ref, says, fits] of rows) {
		const needs = draftNeedsMicros(modelOf(ref), draftRequestBytes({ repo: "acme/web", words: TASK_DRAFT_TYPICAL_WORDS, automations: [{ flow: "frontend-fix" }] }));
		assert.deepEqual([says, fits], [(Math.ceil(needs / 10_000) / 100).toFixed(2), needs <= TASK_DRAFT_CAP_MICROS ? "yes" : "no"], `${ref} ${needs}`);
	}
});
