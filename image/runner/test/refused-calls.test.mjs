import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { creditRefusalOf, refusedTokens } from "../../../worker/src/plan-credit.mjs";
import { dollarSettlement } from "../../../worker/src/dollar-budget.mjs";
import { jobSettings } from "../src/config.mjs";
import { createJobModelRuntime, loadPiAuthStorage } from "../src/model-runtime.mjs";
import { callRefused, installProviderFailureObserver } from "../src/provider-failure.mjs";
import { createCostGuard, createUsageMeter, installProcessUsageMeter } from "../src/usage-meter.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1606: what a run that the provider refused costs the credit of a plan. pi's own session and adapters, the runner's meter, cost guard and
// observer and the worker's settlement, over answers made up here: nothing leaves this process. pi sends some refused calls three times.

let pi = null;
try { pi = await import("@earendil-works/pi-coding-agent"); } catch {}

const CAP = 30_000_000;
const json = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sse = (...events) => () => new Response(events.map((one) => `event: ${one.type}\ndata: ${JSON.stringify(one)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const refusal = (status, error) => json(status, { error });
const BALANCE = { type: "credit_balance_exhausted", code: "credit_balance_exhausted", message: "Your credit balance is exhausted." };
const balance = refusal(429, BALANCE);
const inStream = { ...BALANCE, type: "error" };
const created = { type: "response.created", response: { id: "r", status: "in_progress", output: [] } };
const item = (one) => ({ type: "response.output_item.added", output_index: 0, item: one });
const message = item({ type: "message", id: "m", role: "assistant", status: "in_progress", content: [] });
const part = { type: "response.content_part.added", output_index: 0, content_index: 0, item_id: "m", part: { type: "output_text", text: "", annotations: [] } };
const delta = { type: "response.output_text.delta", output_index: 0, content_index: 0, item_id: "m", delta: "partly" };
const answered = sse(created, message, part, delta,
	{ type: "response.output_item.done", output_index: 0, item: { type: "message", id: "m", role: "assistant", status: "completed", content: [{ type: "output_text", text: "partly", annotations: [] }] } },
	{ type: "response.completed", response: { id: "r", status: "completed", usage: { input_tokens: 1000, output_tokens: 100, total_tokens: 1100, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } } });
const lost = () => { throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) }); };
const claude = (type, text) => ({ type: "error", error: { type, message: text } });
const TOO_LOW = claude("invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.");
const begun = (input, output) => ({ type: "message_start", message: { id: "a", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, usage: { input_tokens: input, output_tokens: output } } });

// Provider, name, its answers in order (the last one repeats), `[calls, refused whole]`, whether the credit pays nothing, and what else the run did.
const CASES = [
	["openai", "a used-up balance, at once", [balance], [3, 3], true],
	["openai", "a 429 with no code", [refusal(429, { message: "Too many", type: "requests", code: null })], [3, 3], true],
	["openai", "a 429 that pi does not send again", [refusal(429, { message: "You exceeded your current quota, please check your plan and billing details.", type: "insufficient_quota", code: "insufficient_quota" })], [1, 1], true],
	["openai", "a 403", [refusal(403, { message: "no access", code: "model_not_found" })], [1, 1], true],
	["openai", "text, then a used-up balance", [sse(created, message, part, delta, inStream)], [1, 0], false],
	["openai", "a message opened with no text, then a used-up balance", [sse(created, message, inStream)], [1, 0], false],
	["openai", "reasoning opened, then a used-up balance", [sse(created, item({ type: "reasoning", id: "q", summary: [] }), inStream)], [1, 0], false],
	["openai", "one stream with nothing in it but the used-up balance", [sse(created, inStream)], [1, 0], true],
	["openai", "a lost connection, then a used-up balance", [lost, balance], [3, 2], false],
	["openai", "a 500, then a used-up balance", [refusal(500, { message: "server error" }), balance], [3, 2], false],
	["openai", "an answer, and the second call refused", [answered, balance], [4, 3], false, "again"],
	["openai", "a stream cut off, then a used-up balance", [sse(created, message, part, delta), balance], [3, 2], false],
	["openai", "a refusal, and another model's call refused too", [balance], [4, 0], false, "auxiliary"],
	["openai", "a lost connection alone", [lost], [3, 0], false],
	["anthropic", "the words of a used-up balance", [json(400, TOO_LOW)], [1, 1], true],
	["anthropic", "input reported, then the words", [sse(begun(900, 1), TOO_LOW)], [1, 0], false],
	["anthropic", "a stream begun with nothing counted, then the words", [sse(begun(0, 0), TOO_LOW)], [1, 0], true],
	["anthropic", "a 403", [json(403, claude("permission_error", "no"))], [1, 1], true],
	["anthropic", "a 529, then the words", [json(529, claude("overloaded_error", "Overloaded")), json(400, TOO_LOW)], [2, 1], false],
];

for (const [provider, name, answers, expected, free, more = null] of CASES) {
	test(`issue #1606: ${provider}, ${name}: ${free ? "the credit pays nothing" : "the whole limit counts"}`, { skip: !pi }, async (t) => {
		let sent = 0;
		t.mock.method(globalThis, "fetch", async (url) => { assert.match(String(url?.url ?? url), /^https:\/\/api\.(openai|anthropic)\.com\//); return answers[Math.min(sent++, answers.length - 1)](); });
		const root = tempDir("pi-refused-");
		const runtime = await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, AuthStorage: await loadPiAuthStorage(), agentDir: root, modelsPath: join(root, "models.json"), readFile: () => "{}" });
		await runtime.setRuntimeApiKey?.(provider, "fake-key");
		const model = runtime.getModels(provider).find((one) => one.api === (provider === "openai" ? "openai-responses" : "anthropic-messages") && /sol|sonnet/.test(one.id));
		const sessionManager = pi.SessionManager.inMemory(root), rootSessionId = sessionManager.getSessionId();
		const meter = createUsageMeter({ maxTokens: null, maxCostMicros: CAP, rootSessionId }), guard = createCostGuard({ capMicros: CAP, log: () => {} });
		const observer = installProviderFailureObserver({ ModelRuntime: pi.ModelRuntime, rootSessionId });
		const installed = await installProcessUsageMeter({ ModelRuntime: pi.ModelRuntime, runtime, meter, guard, log: () => {} });
		const settingsManager = pi.SettingsManager.inMemory(jobSettings({ maxRetries: 2, baseDelayMs: 1 }));
		const resourceLoader = new pi.DefaultResourceLoader({ cwd: root, agentDir: root, settingsManager, noContextFiles: true, noSkills: true, noExtensions: true });
		await resourceLoader.reload();
		const { session } = await pi.createAgentSession({ cwd: root, agentDir: root, modelRuntime: runtime, model, settingsManager, sessionManager, resourceLoader, noTools: "all" });
		try {
			await session.prompt("hello");
			if (more === "again") await session.prompt("again");
			// As a compaction does too: a session id of its own.
			if (more === "auxiliary") await runtime.streamSimple(model, { messages: [{ role: "user", content: "x", timestamp: 0 }], tools: [] }, { apiKey: "fake-key", sessionId: "another", maxRetries: 0 }).result();
			const terminal = session.messages.findLast((one) => one.role === "assistant");
			const refused = /^\D*40[13]\b/.test(terminal.errorMessage);
			const line = observer.exitFields(refused ? { code: 2, reason: "provider-auth-refused" } : { code: 1, reason: "error" }, terminal);
			const tokens = { ...meter.snapshot(), ...guard.snapshot(), unmeteredChildren: 0 };
			assert.deepEqual([tokens.calls, line.refusedCalls], expected, terminal.errorMessage);
			assert.deepEqual(observer.exitFields({ code: 0, reason: "stop" }, terminal), {}, "no other end says it");
			const cost = (counted) => dollarSettlement({ tokens: counted, usage: { models: [{ provider, model: model.id, calls: counted.calls, cost: counted.cost }], truncated: 0 }, reservedMicros: CAP, trusted: true }).settledMicros;
			const said = { failure: line.providerFailure ?? null, refusal: line.providerRefusal ?? null, refused, refusedCalls: line.refusedCalls };
			assert.equal(cost(refusedTokens(tokens, said)), free ? 0 : CAP);
			assert.equal(cost(tokens), CAP, "a job on a plain API key counts as before");
			// An image from before the field says it of one refused call alone.
			assert.equal(cost(refusedTokens(tokens, { ...said, refusedCalls: null })), free && tokens.calls === 1 && creditRefusalOf(said) !== null ? 0 : CAP);
		} finally { session.dispose(); installed.uninstall(); observer.uninstall(); }
	});
}

test("issue #1606: a call is refused whole only where every request of it was", () => {
	const failed = { stopReason: "error", content: [], errorMessage: "sentinel" };
	for (const [answers, whole, said = failed] of [
		[[429], true], [[429, 401], true], [[], false], [[null], false], [[null, 429], false], [[500, 429], false], [[200], false], [[400], false],
		[[429], false, { ...failed, content: [{ type: "text", text: "" }] }], [[429], false, { ...failed, stopReason: "stop" }], [[429], false, { ...failed, stopReason: "aborted" }],
	]) assert.equal(callRefused(said, null, answers), whole, JSON.stringify([answers, said.stopReason]));
});
