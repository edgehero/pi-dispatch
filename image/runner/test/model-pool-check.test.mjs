// Issue #1108: the check's input file and its one call, against a fake runtime.
import assert from "node:assert/strict";
import { test } from "node:test";
import { executeModelPoolCheck, MODEL_POOL_CHECK_MAX_TOKENS, MODEL_POOL_CHECK_PROMPT, readModelPoolCheck, validateModelPoolCheckInput } from "../src/model-pool-check.mjs";
import { MODEL_POOL_CHECK_MAX_TOKENS as WORKER_MAX_TOKENS } from "../../../worker/src/model-catalog.mjs";

const input = { version: 1, model: { provider: "openrouter", id: "deepseek/deepseek-chat" } };

test("the input is one closed shape, and the runner sends the worker's cap", () => {
	assert.deepEqual(validateModelPoolCheckInput(input), input);
	for (const bad of [null, {}, { ...input, version: 2 }, { ...input, extra: 1 }, { version: 1, model: { provider: "x" } }, { version: 1, model: { provider: "", id: "m" } }, { version: 1, model: { provider: "p", id: "m".repeat(129) } }]) {
		assert.throws(() => validateModelPoolCheckInput(bad), (e) => e.piDispatchReason === "model-pool-check-refused", JSON.stringify(bad));
	}
	assert.equal(MODEL_POOL_CHECK_MAX_TOKENS, 16);
	assert.equal(MODEL_POOL_CHECK_MAX_TOKENS, WORKER_MAX_TOKENS, "the worker bounds the same cap the runner sends");
});

test("the marker file is read whole or refused, and its absence is no check", () => {
	const fs = (stat, text) => ({ lstatSync: () => stat, readFileSync: () => text });
	const file = { isFile: () => true, isSymbolicLink: () => false, size: 80 };
	assert.equal(readModelPoolCheck({ fs: { lstatSync: () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); } } }), null);
	assert.deepEqual(readModelPoolCheck({ fs: fs(file, JSON.stringify(input)) }), input);
	assert.throws(() => readModelPoolCheck({ fs: fs({ ...file, size: 2048 }, "{}") }));
	assert.throws(() => readModelPoolCheck({ fs: fs({ ...file, isSymbolicLink: () => true }, JSON.stringify(input)) }));
	assert.throws(() => readModelPoolCheck({ fs: fs(file, "not json") }));
});

test("one call through the runtime, with the fixed prompt and the cap; an unknown model is refused before any call", async () => {
	const calls = [];
	const model = { provider: "openrouter", id: "deepseek/deepseek-chat", type: "chat" };
	const runtime = { getModel: (p, id) => (p === model.provider && id === model.id ? model : undefined), complete: async (m, context, options) => { calls.push({ m, context, options }); return { role: "assistant", stopReason: "stop", content: [] }; } };
	const got = await executeModelPoolCheck({ input, runtime, now: () => 7 });
	assert.equal(got.terminal.stopReason, "stop");
	assert.equal(calls.length, 1);
	assert.equal(calls[0].m, model);
	assert.equal(calls[0].options.maxTokens, 16);
	assert.ok(calls[0].options.signal instanceof AbortSignal);
	assert.deepEqual(calls[0].context, { systemPrompt: MODEL_POOL_CHECK_PROMPT.systemPrompt, messages: [{ role: "user", content: MODEL_POOL_CHECK_PROMPT.user, timestamp: 7 }] });
	assert.deepEqual(await executeModelPoolCheck({ input: { version: 1, model: { provider: "openrouter", id: "other" } }, runtime }), { refused: true });
	assert.deepEqual(await executeModelPoolCheck({ input, runtime: { ...runtime, getModel: () => ({ ...model, type: "classifier" }) } }), { refused: true }, "a classifier is not a chat model");
	assert.equal(calls.length, 1);
});
