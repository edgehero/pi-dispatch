import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createJobModelRuntime, loadPiAuthStorage } from "../src/model-runtime.mjs";
import { callCostBound, callOutputBound, createPolicyGuard, createUsageMeter, installProcessUsageMeter } from "../src/usage-meter.mjs";
import { installProviderFailureObserver } from "../src/provider-failure.mjs";

let pi;
try { pi = await import("@earendil-works/pi-coding-agent"); } catch (error) {
	if (process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw error;
}

/**
 * Issue #1056, through pi's real anthropic-messages adapter and the runner's own meter and guard. The per-call fetch the
 * failure observer passes (installProviderFailureObserver's `fetch`) answers in place of the network, so the model keeps
 * its catalog baseUrl, https://api.anthropic.com, and nothing leaves the process. The answer is Anthropic's event stream
 * for a call cut after content: message_start with the input it bills, one text delta, then an in-band overloaded error.
 */
const sse = (events) => events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
const cutAfterContent = (usage) => sse([
	["message_start", { type: "message_start", message: { id: "msg_cut", type: "message", role: "assistant", model: "claude-opus-4-5-20251101", content: [], stop_reason: null, stop_sequence: null, usage: { output_tokens: 1, ...usage } } }],
	["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
	["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "partial" } }],
	["error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }],
]);

async function chargeOf({ baseUrl, usage }) {
	const root = tempDir("pi-1056-");
	const AuthStorage = await loadPiAuthStorage();
	const runtime = await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, AuthStorage, agentDir: root, modelsPath: join(root, "models.json"), readFile: () => "{}" });
	await runtime.setRuntimeApiKey("anthropic", "fake-key");
	const catalog = runtime.getModel("anthropic", "claude-opus-4-5-20251101");
	assert.equal(catalog.baseUrl, "https://api.anthropic.com", "the premise: the catalog model is on Anthropic's own API");
	const model = baseUrl === undefined ? catalog : { ...catalog, baseUrl };
	const requests = [];
	const observer = installProviderFailureObserver({ ModelRuntime: pi.ModelRuntime, fetch: async (url) => {
		requests.push(String(url));
		return new Response(cutAfterContent(usage), { status: 200, headers: { "content-type": "text/event-stream" } });
	} });
	const allowedModels = [{ provider: model.provider, model: model.id }];
	const meter = createUsageMeter({ allowedModels, maxCostMicros: 100_000_000 });
	const guard = createPolicyGuard({ allowedModels, maxCostMicros: 100_000_000, env: {} });
	const installed = await installProcessUsageMeter({ ModelRuntime: pi.ModelRuntime, runtime, meter, guard });
	assert.equal(installed.ok, true);
	// A context of about 100,000 bytes, so the 20,000 input tokens the stub reports are a part of what was sent.
	const context = { messages: [{ role: "user", content: "x ".repeat(50_000), timestamp: 1 }] };
	try {
		const message = await runtime.streamSimple(model, context, { maxTokens: 4000 }).result();
		assert.equal(message.stopReason, "error", `the call failed: ${message.errorMessage}`);
		assert.ok(message.content.length > 0, "after it started");
		assert.equal(requests.length, 1, "one request, answered by the stub");
		return { spent: guard.spend().spentMicros, message, bound: callCostBound("streamSimple", model, context, { maxTokens: 4000 }, {}), output: callOutputBound("streamSimple", model, context, { maxTokens: 4000 }, {}) };
	} finally { installed.uninstall(); observer.uninstall(); }
}

test("issue #1056: pi's anthropic adapter keeps message_start's input on a call cut after content, and the guard charges it plus the output part", { skip: !pi }, async () => {
	const { spent, message, bound, output } = await chargeOf({ usage: { input_tokens: 20_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
	assert.equal(message.usage.input, 20_000, "pi kept the reported input");
	assert.equal(output, 4000 * 25);
	assert.ok(bound > output + 20_000 * 5, "the premise: the whole bound is larger");
	assert.equal(spent, 20_000 * 5 + 4000 * 25, "its input as reported, plus 4,000 output tokens at $25/M");
});

test("issue #1056: the same answer from a server whose report is no evidence is charged the whole bound", { skip: !pi }, async () => {
	// The whole bound the guard held: the larger of the context's and the final body's (callCostBound's `body`), so at
	// least the context's bound, and far above the reported input plus the output part.
	for (const baseUrl of ["https://openrouter.ai/api", "http://127.0.0.1:9"]) {
		const { spent, bound, output } = await chargeOf({ baseUrl, usage: { input_tokens: 20_000 } });
		assert.ok(spent >= bound && spent > 20_000 * 5 + output, `${baseUrl}: the whole bound, ${spent} >= ${bound}`);
	}
	const { spent, bound, output } = await chargeOf({ usage: { input_tokens: 0 } });
	assert.ok(spent >= bound && spent > output, `Anthropic's own API with no input reported: the whole bound, ${spent} >= ${bound}`);
});
