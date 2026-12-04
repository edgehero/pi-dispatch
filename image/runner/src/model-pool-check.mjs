/**
 * A model pool check's one call (issue #1108, INT-MODEL-POOL-CHECK-JOB): the worker queued it to learn whether one random
 * pool candidate answers at all, the way a job reaches it on this host (this image, this job's egress, the key the
 * worker resolved for it). One chat call through the job's ModelRuntime, under the job's cost cap and meter like every
 * call: a fixed one-line prompt, no tools, no extension, no agent, and `MODEL_POOL_CHECK_MAX_TOKENS` as its output cap,
 * so the guard bounds it at cents rather than at the model's whole output limit. No answer text is kept or written:
 * whether the provider answered is the whole result, which the exit line and the run record carry.
 */
import { lstatSync, readFileSync } from "node:fs";
import { configError, MODEL_POOL_CHECK_REFUSED } from "./outcome.mjs";
import { LAYOUT } from "./layout.mjs";

/** The output cap the call sends: the worker's `MODEL_POOL_CHECK_MAX_TOKENS` (model-catalog.mjs), held equal by a test. */
export const MODEL_POOL_CHECK_MAX_TOKENS = 16;
/** How long the one call may take before it is given up as the provider's failure. */
export const MODEL_POOL_CHECK_TIMEOUT_MS = 60_000;
/** The fixed prompt: a few dozen bytes, so the call's input bound is the guard's overhead and little else. */
export const MODEL_POOL_CHECK_PROMPT = Object.freeze({ systemPrompt: "Reply with the one word: ok", user: "ok?" });

const fail = () => configError("invalid model pool check input", MODEL_POOL_CHECK_REFUSED);
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The input file's one shape: `{ version: 1, model: { provider, id } }`, and nothing else. */
export function validateModelPoolCheckInput(value) {
	if (!object(value) || Object.keys(value).sort().join() !== "model,version" || value.version !== 1 || !object(value.model) || Object.keys(value.model).sort().join() !== "id,provider") throw fail();
	const { provider, id } = value.model;
	if (typeof provider !== "string" || typeof id !== "string" || !provider || !id || provider.length > 64 || id.length > 128) throw fail();
	return { version: 1, model: { provider, id } };
}

/** `/job/model-pool-check.json`, the worker's marker that this job is a check, or null where there is none. */
export function readModelPoolCheck({ path = `${LAYOUT.job}/model-pool-check.json`, fs = { lstatSync, readFileSync } } = {}) {
	let stat;
	try { stat = fs.lstatSync(path); } catch (error) { if (error?.code === "ENOENT") return null; throw fail(); }
	if (!stat.isFile() || stat.isSymbolicLink?.() || stat.size > 1024) throw fail();
	try { return validateModelPoolCheckInput(JSON.parse(fs.readFileSync(path, "utf8"))); } catch { throw fail(); }
}

/**
 * The call. Answers `{ terminal }`, pi's reply message (its `stopReason` is the verdict the caller classifies like
 * any job's last message), or `{ refused: true }` where this runtime has no chat model by that id, before any call.
 */
export async function executeModelPoolCheck({ input, runtime, now = Date.now } = {}) {
	input = validateModelPoolCheckInput(input);
	const model = runtime.getModel(input.model.provider, input.model.id);
	if (!model || (model.type !== undefined && model.type !== "chat")) return { refused: true };
	const context = { systemPrompt: MODEL_POOL_CHECK_PROMPT.systemPrompt, messages: [{ role: "user", content: MODEL_POOL_CHECK_PROMPT.user, timestamp: now() }] };
	const terminal = await runtime.complete(model, context, { maxTokens: MODEL_POOL_CHECK_MAX_TOKENS, signal: AbortSignal.timeout(MODEL_POOL_CHECK_TIMEOUT_MS) });
	return { terminal };
}
