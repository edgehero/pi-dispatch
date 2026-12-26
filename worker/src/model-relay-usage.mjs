/**
 * What an answer that passes the relay says it used, and what that costs (issue #1311, `INT-MODEL-RELAY`).
 *
 * The run's meter prices the same calls from pi's own reading of the same answers. So the counts are read as pi reads them, field
 * by field, and priced with pi's own `calculateCost`; model-relay-usage.test.mjs runs pi's readers on the same bytes and holds the
 * two equal. The reader keeps the last of what it needs and never an answer's text.
 */

import { calculateCost } from "@earendil-works/pi-ai";
import { getBuiltinClassifierModels, getBuiltinImageModels, getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { applyOpenRouterReportedCost } from "@earendil-works/pi-ai/utils/openrouter-cost";

/** The longest event or whole answer that is read. A final `response.completed` repeats the whole answer, so it is generous. */
export const RELAY_ANSWER_MAX_BYTES = 32 * 1024 * 1024;

const object = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : null);
const tokens = (value) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** The model as pi's catalog has it for this provider, of any kind it sells there, or null. */
export function relayModel(provider, id) {
	for (const list of [getBuiltinModels, getBuiltinClassifierModels, getBuiltinImageModels]) {
		const found = (list(provider) ?? []).find((model) => model.id === id);
		if (found !== undefined) return found;
	}
	return null;
}

const quad = (input, output, cacheRead, cacheWrite, more = {}) => ({ input, output, cacheRead, cacheWrite, ...more });

/** Anthropic's usage, folded over `message_start` and each `message_delta`: a later number replaces, an absent one keeps. */
function foldAnthropic(before, usage) {
	const next = before ?? quad(0, 0, 0, 0, { cacheWrite1h: 0 });
	const over = (key, value) => (value === undefined || value === null ? next[key] : tokens(value));
	return quad(over("input", usage.input_tokens), over("output", usage.output_tokens), over("cacheRead", usage.cache_read_input_tokens), over("cacheWrite", usage.cache_creation_input_tokens), { cacheWrite1h: over("cacheWrite1h", usage.cache_creation?.ephemeral_1h_input_tokens) });
}
function responsesUsage(usage) {
	const read = tokens(usage.input_tokens_details?.cached_tokens);
	const written = tokens(usage.input_tokens_details?.cache_write_tokens);
	return quad(Math.max(0, tokens(usage.input_tokens) - read - written), tokens(usage.output_tokens), read, written);
}
function completionsUsage(usage) {
	const read = tokens(usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens ?? usage.cached_tokens);
	const written = tokens(usage.prompt_tokens_details?.cache_write_tokens);
	const images = usage.completion_tokens_details?.image_tokens;
	return quad(Math.max(0, tokens(usage.prompt_tokens) - read - written), tokens(usage.completion_tokens), read, written, typeof images === "number" && images >= 0 ? { imageOutput: images } : {});
}
function decisionsUsage(usage) {
	return "prompt_tokens" in usage ? completionsUsage(usage) : responsesUsage(usage);
}

/**
 * `createRelayReader(kind, { stream })` -> `{ push(chunk), end() }` over an answer's bytes. `end()` gives
 * `{ usage, reported, tier, model }` or null where the answer did not say: cut off, not in a form this route has, or past the bound.
 */
export function createRelayReader(kind, { stream }) {
	const decoder = new TextDecoder();
	let held = "";
	let lost = false;
	let found = null;
	const take = (body) => {
		const event = object(body);
		if (event === null) return;
		const holder = kind === "anthropic" ? (event.type === "message_start" ? object(event.message) : event) : kind === "responses" ? (object(event.response) ?? event) : event;
		const usage = object(holder?.usage);
		if (usage === null) return;
		const read = kind === "anthropic" ? foldAnthropic(found?.usage, usage) : kind === "responses" ? responsesUsage(usage) : kind === "decisions" ? decisionsUsage(usage) : completionsUsage(usage);
		found = {
			usage: read,
			reported: typeof usage.cost === "number" ? { cost: usage.cost, is_byok: usage.is_byok, cost_details: object(usage.cost_details) ?? undefined } : (found?.reported ?? null),
			tier: typeof holder.service_tier === "string" ? holder.service_tier : (found?.tier ?? null),
			model: typeof holder.model === "string" ? holder.model : (found?.model ?? null),
		};
	};
	const parse = (text) => {
		try {
			take(JSON.parse(text));
		} catch {
			// Not JSON: `[DONE]`, a comment or an error page. What it used is then simply not said.
		}
	};
	const lines = () => {
		for (let at = held.indexOf("\n"); at !== -1; at = held.indexOf("\n")) {
			const line = held.slice(0, at).trim();
			held = held.slice(at + 1);
			// A line without the word cannot say what was used, and is most of an answer.
			if (line.startsWith("data:") && line.includes('"usage"')) parse(line.slice(5));
		}
	};
	return {
		push(chunk) {
			if (lost) return;
			held += decoder.decode(chunk, { stream: true });
			if (stream) lines();
			if (held.length > RELAY_ANSWER_MAX_BYTES) {
				lost = true;
				held = "";
			}
		},
		end() {
			if (!lost) {
				held += decoder.decode();
				if (stream) {
					held += "\n";
					lines();
				} else parse(held);
			}
			held = "";
			return found;
		},
	};
}

/** OpenAI's service tier as pi prices it: the tier the answer names, over the whole cost. */
const tierFactor = (provider, model, tier) => (provider !== "openai" ? 1 : tier === "flex" ? 0.5 : tier === "priority" || tier === "fast" ? (model === "gpt-5.5" ? 2.5 : 2) : 1);

/**
 * What a call cost, in whole micro-dollars rounded up, or null where the model has no known price. `cost` is the grant's price for
 * the model, where the operator's models.json sets one. OpenRouter says what it billed, and that is taken over the list price, as
 * pi does (`direct`: on its image route it may say so without naming whose key it was).
 */
export function relayCostMicros({ provider, model, found, cost = null, direct = false }) {
	const listed = relayModel(provider, model);
	const priced = cost !== null ? { ...(listed ?? { id: model }), cost } : listed;
	if (!priced?.cost) return null;
	const usage = { ...found.usage, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
	calculateCost(priced, usage);
	usage.cost.total *= tierFactor(provider, model, found.tier);
	if (provider === "openrouter" && found.reported !== null) {
		if (direct && found.reported.is_byok === undefined && found.reported.cost >= 0) usage.cost.total = found.reported.cost;
		else applyOpenRouterReportedCost(usage, found.reported);
	}
	return Number.isFinite(usage.cost.total) && usage.cost.total >= 0 ? Math.ceil(usage.cost.total * 1e6 - 1e-6) : null;
}
