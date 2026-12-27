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

/**
 * The model as pi's catalog has it for this provider, or null. One id can be two models with two prices, a chat model and one that
 * only decides, so the route a call takes says which kind is looked at first.
 */
export function relayModel(provider, id, usage = null) {
	const chat = [getBuiltinModels, getBuiltinClassifierModels, getBuiltinImageModels];
	for (const list of usage === "decisions" ? [getBuiltinClassifierModels, getBuiltinModels] : usage === "images" ? [getBuiltinImageModels, getBuiltinModels] : chat) {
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
 * `{ usage, reported, tier, model, whole, id }` or null where the answer did not say: cut off, not in a form this route has, or past the
 * bound. `whole` says that the answer reached its own end.
 */
export function createRelayReader(kind, { stream }) {
	const decoder = new TextDecoder();
	let held = "";
	let lost = false;
	let found = null;
	let whole = false;
	let named = null;
	let id = null;
	let looked = 0;
	const take = (body) => {
		const event = object(body);
		if (event === null) return;
		const about = object(event.message) ?? object(event.response) ?? event;
		if (typeof about.model === "string") named ??= about.model;
		if (typeof about.id === "string" && (about !== event || !stream)) id ??= about.id;
		if (!stream || event.type === "message_stop" || event.type === "response.completed" || event.type === "response.incomplete") whole = true;
		const holder = kind === "anthropic" ? (event.type === "message_start" ? object(event.message) : event) : kind === "responses" ? (object(event.response) ?? event) : event;
		const usage = object(holder?.usage);
		if (usage === null) return;
		const read = kind === "anthropic" ? foldAnthropic(found?.usage, usage) : kind === "responses" ? responsesUsage(usage) : kind === "decisions" ? decisionsUsage(usage) : completionsUsage(usage);
		found = {
			usage: read,
			reported: typeof usage.cost === "number" ? { cost: usage.cost, is_byok: usage.is_byok, cost_details: object(usage.cost_details) ?? undefined } : (found?.reported ?? null),
			// Each attempt by itself, where a model declined and another answered: `usage` is the last one's alone.
			iterations: kind === "anthropic" && Array.isArray(usage.iterations) && usage.iterations.length > 1 ? usage.iterations.slice(0, 64).map((row) => ({ usage: foldAnthropic(null, object(row) ?? {}), model: typeof row?.model === "string" ? row.model : null })) : (found?.iterations ?? null),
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
			if (!line.startsWith("data:")) continue;
			if (line.slice(5).trim() === "[DONE]") {
				whole = true;
				continue;
			}
			if (line.includes('"usage"') || line.includes('"message_stop"')) parse(line.slice(5));
			// The first lines say which model answers, and under which id: what a call that breaks off later was, and what a next one goes on from.
			else if ((named === null || id === null) && looked < 4) {
				looked += 1;
				parse(line.slice(5));
			}
		}
	};
	return {
		/** The model that answers, by its own word, also where the answer never came to its usage. */
		named: () => named,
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
			return found === null ? null : { ...found, whole, id };
		},
	};
}

/** OpenAI's service tier as pi prices it: the tier the answer names, over the whole cost. */
const tierFactor = (provider, model, tier) => (provider !== "openai" ? 1 : tier === "flex" ? 0.5 : tier === "priority" || tier === "fast" ? (model === "gpt-5.5" ? 2.5 : 2) : 1);

/** The grant's price for a model on this route. It is the chat model's where the id is one, and says nothing of another model with that id. */
export function grantCost(entry, provider, model, usage) {
	const cost = entry.costs?.[model] ?? null;
	return ["decisions", "images"].includes(usage) && relayModel(provider, model) !== relayModel(provider, model, usage) ? null : cost;
}

/** The tokens past which Anthropic bills a dearer price that the catalog does not have, and that price (the meter's synthetic tier). */
export const LONG_CONTEXT_TOKENS = 200_000;
export const longContextApplies = (api, cost, input) => api === "anthropic-messages" && !(cost.tiers?.length > 0) && input > LONG_CONTEXT_TOKENS;
export const longContextCost = (cost) => ({ ...cost, input: 2 * cost.input, output: 1.5 * cost.output, cacheRead: 2 * cost.cacheRead, cacheWrite: 2 * cost.cacheWrite, ...(cost.imageOutput === undefined ? {} : { imageOutput: 1.5 * cost.imageOutput }) });

/**
 * What a call cost, in whole micro-dollars rounded up, or null where the model has no known price. `cost` is the grant's price for
 * the model, where the operator's models.json sets one. OpenRouter says what it billed, and that is taken over the list price, as
 * pi does (on its image route it may say so without naming whose key it was). `lift` prices a long Anthropic call as it
 * is billed, and every attempt of a call that fell back, which is what a cap is judged by: the counts stay at pi's own price, so that
 * they can be held beside the meter's.
 */
export function relayCostMicros({ provider, model, found, cost = null, usage: kind = null, lift = false }) {
	if (lift && provider === "anthropic" && (found.iterations ?? null) !== null) {
		const parts = found.iterations.map((row) => relayCostMicros({ provider, model: row.model ?? model, found: { ...found, ...row, iterations: null, model: null }, cost: (row.model ?? model) === model ? cost : null, usage: kind, lift }));
		return parts.includes(null) ? null : parts.reduce((sum, part) => sum + part, 0);
	}
	const listed = relayModel(provider, model, kind);
	// Anthropic may answer with a model the request names as its fallback, and bills that one's price.
	const fallback = found.model !== null && found.model !== model ? listed?.compat?.allowedFallbackModels?.find((row) => row.provider === provider && row.model === found.model) : undefined;
	const plainPriced = fallback !== undefined ? { ...listed, id: found.model, cost: fallback.cost } : cost !== null ? { ...(listed ?? { id: model }), cost } : listed;
	if (!plainPriced?.cost) return null;
	const side = found.usage.input + found.usage.cacheRead + found.usage.cacheWrite;
	const priced = lift && longContextApplies(listed?.api ?? (provider === "anthropic" ? "anthropic-messages" : null), plainPriced.cost, side) ? { ...plainPriced, cost: longContextCost(plainPriced.cost) } : plainPriced;
	const usage = { ...found.usage, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
	calculateCost(priced, usage);
	usage.cost.total *= tierFactor(provider, model, found.tier);
	if (provider === "openrouter" && found.reported !== null) {
		if (kind === "images" && found.reported.is_byok === undefined && found.reported.cost >= 0) usage.cost.total = found.reported.cost;
		else applyOpenRouterReportedCost(usage, found.reported);
	}
	return Number.isFinite(usage.cost.total) && usage.cost.total >= 0 ? Math.ceil(usage.cost.total * 1e6 - 1e-6) : null;
}
