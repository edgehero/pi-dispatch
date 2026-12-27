/**
 * The most one call through the model relay can cost (issue #1311, `INT-MODEL-RELAY`): enforce mode's own check of a job's cap, on the
 * request itself, outside the job.
 *
 * The run's meter judges the same call first, from pi's context and options (`callCostBound`, image/runner/src/usage-meter.mjs). The
 * relay sees neither, only what is sent. It counts by the same rules from there, and never above the meter for a call pi makes, so it
 * refuses nothing the meter let through: model-relay-cap.test.mjs has pi write its requests for the pinned catalog and holds the two
 * together. A request pi would not make is bounded only where everything it asks for is known here (`KNOWN`): providers sell
 * faster answers, helpers with a model of their own and searches through one more key, and a list of those would miss the next one.
 */

import { imageAllowance } from "./picture-tokens.mjs";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { longContextApplies, longContextCost, relayModel } from "./model-relay-usage.mjs";

/** What a provider adds around a request, in tokens: more than any number Anthropic documents, and no more than the meter counts. */
export const RELAY_OVERHEAD_TOKENS = 1024;
const API_OF = Object.freeze({ anthropic: "anthropic-messages", responses: "openai-responses", completions: "openai-completions", decisions: "openai-decisions" });
const RATES = Object.freeze(["input", "output", "cacheRead", "cacheWrite"]);
/** What a request may ask for and still have a bound, per route: what pi sends, and what changes no price and brings in nothing to read. */
const EVERYWHERE = ["model", "models", "stream", "temperature", "top_p", "top_k", "tools", "tool_choice", "metadata", "user", "session_id", "service_tier", "safety_identifier", "provider"];
const KNOWN = Object.freeze({
	anthropic: new Set([...EVERYWHERE, "messages", "system", "max_tokens", "thinking", "output_config", "output_format", "stop_sequences", "cache_control", "fallbacks", "thread", "speed", "inference_geo"]),
	responses: new Set([...EVERYWHERE, "input", "instructions", "max_output_tokens", "max_tool_calls", "reasoning", "store", "include", "text", "truncation", "top_logprobs", "parallel_tool_calls", "previous_response_id", "prompt_cache_key", "prompt_cache_retention", "prompt_cache_options", "stream_options", "background"]),
	completions: new Set([...EVERYWHERE, "messages", "max_tokens", "max_completion_tokens", "reasoning", "reasoning_effort", "verbosity", "store", "stop", "seed", "n", "min_p", "top_a", "presence_penalty", "frequency_penalty", "repetition_penalty", "logprobs", "top_logprobs", "logit_bias", "response_format", "parallel_tool_calls", "prompt_cache_key", "prompt_cache_retention", "prompt_cache_options", "stream_options", "cache_control", "usage"]),
	decisions: new Set(["model", "input", "questions", "state", "images", "metadata", "user"]),
	images: new Set(),
});
/** The tools a job runs itself. Any other is the provider's: it calls its model again, or another one, as often as it likes. */
const OWN_TOOL = /^(?:function|custom|bash_\d+|text_editor_\d+|computer_\d+|memory_\d+)$/;
/**
 * The parts of a conversation, and of its settings, that hold what they say. Any other kind may be read as far more than its bytes: an answer kept
 * at the provider, a file of a few KB with a hundred pages, a film. So it counts as the most the model can read.
 */
const HOLDS = new Set([
	"text", "thinking", "redacted_thinking", "tool_result", "document", "content", "tool_addition", "tool_removal", "tool_definition", "tool_reference",
	"message", "input_text", "output_text", "refusal", "reasoning", "summary_text", "reasoning_text", "reasoning.text", "reasoning.summary", "reasoning.encrypted", "function_call", "function_call_output",
	"custom_tool_call", "custom_tool_call_output", "additional_tools", "configuration_update", "tool_search_call", "tool_search_output", "function", "custom", "grammar",
	"image", "image_url", "input_image", "tool_use", "char_location", "page_location", "content_block_location", "ephemeral", "adaptive", "enabled", "disabled", "create", "continue", "json_schema", "json_object", "auto", "any", "none", "tool",
]);
/**
 * The one field of a picture that holds it, and what makes it one here: its own bytes, or a web address on a route that reads a picture there and
 * nothing else. Behind OpenRouter an address may be a PDF.
 */
const PICTURES = new Set(["image", "image_url", "input_image"]);
const isPicture = (part, provider) => {
	const { source } = part;
	const at = part.type !== "image" ? String(part.image_url?.url ?? part.image_url ?? "") : source?.type === "base64" ? `data:${source.media_type}` : source?.type === "url" ? String(source.url ?? "") : "";
	return /^data:image\//i.test(at) || (provider !== "openrouter" && /^https?:\/\//i.test(at));
};
/** Names a file or a film stands under, whatever the part that holds it calls itself. */
const FILE_KEYS = Object.freeze(["file_id", "file_url", "file_data", "file", "video_url", "input_audio"]);
/** What only describes a tool, and is no more than its words. */
const WORDS_ONLY = new Set(["input_schema", "input_examples", "parameters", "schema", "metadata"]);
/** What the providers charge no more for than the list price. A dearer one has its own rule below, and any other word has no bound. */
const PLAIN_TIERS = Object.freeze(["auto", "default", "standard", "standard_only", "flex"]);
const DEAR_TIERS = Object.freeze(["priority", "fast"]);
const NONE = Object.freeze({ micros: Infinity, output: Infinity });
const absent = (value) => value === undefined || value === null;

const rate = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;

/**
 * What a request asks for, looked through whole: `known` where all of it has a price here, `elsewhere` where more is read than it
 * holds, `hour` where it writes a cache for an hour.
 */
function looksIn(body, usage, provider) {
	const found = { known: Object.keys(body).every((key) => absent(body[key]) || KNOWN[usage].has(key)), elsewhere: false, hour: false };
	if (![undefined, null, "standard"].includes(body.speed) || ![undefined, null, "global"].includes(body.inference_geo)) found.known = false;
	if (!absent(body.service_tier) && !PLAIN_TIERS.includes(body.service_tier) && !DEAR_TIERS.includes(body.service_tier)) found.known = false;
	// A fallback may be given settings of its own, a faster answer among them.
	if (Array.isArray(body.fallbacks) && body.fallbacks.some((row) => Object.keys(row ?? {}).some((key) => key !== "model"))) found.known = false;
	// An item of a Responses request that names no kind and nobody who said it is one the provider keeps, by its id.
	if (usage === "responses" && Array.isArray(body.input) && body.input.some((item) => absent(item?.type) && absent(item?.role))) found.elsewhere = true;
	const left = [body];
	while (left.length > 0) {
		const value = left.pop();
		if (Array.isArray(value)) {
			for (const item of value) if (item !== null && typeof item === "object") left.push(item);
			continue;
		}
		if (value.cache_control?.ttl === "1h") found.hour = true;
		// A picture counts by the most a picture can be (`imageAllowance`), and what a tool was called with is only its words. Only that one field is
		// passed over: what stands beside it is read as any other part, or a word on the outside would hide a file on the inside.
		const passed = PICTURES.has(value.type) ? (value.type === "image" ? "source" : "image_url") : value.type === "tool_use" ? "input" : null;
		if (PICTURES.has(value.type) && !isPicture(value, provider)) found.elsewhere = true;
		if (FILE_KEYS.some((key) => key !== passed && !absent(value[key]))) found.elsewhere = true;
		// OpenAI keeps what a model thought, and reads it back by its id where the request does not hold it.
		if (usage === "responses" && value.type === "reasoning" && !(typeof value.encrypted_content === "string" && value.encrypted_content !== "")) found.elsewhere = true;
		if (typeof value.type === "string" && !HOLDS.has(value.type) && !OWN_TOOL.test(value.type)) found.elsewhere = true;
		// Tools stand at the top, and in what a conversation adds later.
		if (Array.isArray(value.tools) && value.tools.some((tool) => tool === null || typeof tool !== "object" || !(tool.type === undefined || OWN_TOOL.test(String(tool.type))) || tool.model !== undefined)) found.known = false;
		for (const [key, item] of Object.entries(value)) if (item !== null && typeof item === "object" && !WORDS_ONLY.has(key) && key !== passed) {
			// A part that does not say what it is may be anything.
			if (["content", "output"].includes(key) && (Array.isArray(item) ? item : [item]).some((part) => part !== null && typeof part === "object" && absent(part.type))) found.elsewhere = true;
			left.push(item);
		}
	}
	return found;
}

/** Every model a request could be answered or helped by: the one it names, those it may fall back on, and any that one of its tools names. */
export function modelsAsked(body) {
	const rows = (value) => (Array.isArray(value) ? value : []);
	const named = [body?.model, ...rows(body?.models), ...rows(body?.fallbacks).map((row) => row?.model ?? null)];
	const left = [...rows(body?.tools), ...rows(body?.plugins)];
	while (left.length > 0) {
		const value = left.pop();
		if (value === null || typeof value !== "object") continue;
		for (const [key, item] of Object.entries(value)) {
			if (["input_schema", "input_examples", "parameters", "function"].includes(key)) continue;
			if (/(?:^|_)models?$/.test(key)) named.push(...(Array.isArray(item) ? item : [item]));
			else left.push(item);
		}
	}
	return named.filter((id) => id !== undefined);
}

/** A name that is not a model but picks one, at whatever that one costs. The catalog lists it at nothing, as it does a free model. */
const picks = (provider, id, table) => provider === "openrouter" && !String(id).endsWith(":free") && id !== "openrouter/free" && [table, ...(table.tiers ?? [])].every((row) => RATES.every((key) => row[key] === 0));

/** The dearest of each price among a provider's models: no model of its catalog costs more. */
const DEAREST = new Map();
function dearestAt(provider) {
	if (!DEAREST.has(provider)) {
		const rows = (getBuiltinModels(provider) ?? []).flatMap((model) => [model.cost, ...(model.cost?.tiers ?? [])]);
		DEAREST.set(provider, Object.fromEntries(RATES.map((key) => [key, rows.reduce((most, row) => (rate(row?.[key]) ? Math.max(most, row[key]) : most), 0)])));
	}
	return DEAREST.get(provider);
}

/** Whether a request asks for thinking at all. */
const thinks = (body) => (body.reasoning !== null && typeof body.reasoning === "object" && body.reasoning.enabled !== false && body.reasoning.effort !== "none") || (body.reasoning_effort !== undefined && body.reasoning_effort !== null && body.reasoning_effort !== "none");

/** The cap a request puts on its answer, in tokens, for all of the answers it asks for. */
function outputTokens({ provider, usage, body, most }) {
	const caps = ["max_tokens", "max_completion_tokens", "max_output_tokens"].map((key) => body[key]).filter((value) => value !== undefined && value !== null);
	if (caps.some((value) => typeof value !== "number")) return Infinity;
	const named = caps.filter(positive);
	let output = named.length > 0 ? Math.max(...named) : most;
	// Behind OpenRouter a model's thinking may be billed beside the cap. Anthropic and OpenAI count it inside, and so does Anthropic's own form of a request.
	if (provider === "openrouter" && usage !== "anthropic" && thinks(body)) output = Math.max(output, most);
	if (usage === "responses") output = Math.max(output, 16);
	const answers = body.n ?? 1;
	return Number.isInteger(answers) && answers > 0 ? output * answers : Infinity;
}

/**
 * `{ micros, output }`: the most this call can cost in whole micro-dollars, and the tokens it can answer with. `micros` is Infinity where
 * nothing bounds it, as for pictures a model makes, and 0 for a model that costs nothing. `alone` is a call whose price only its answer
 * tells, since OpenRouter picks the model: it takes all the room that is left, so no other is under way beside it, and `as(id)` is the most it
 * can have cost once its answer named the model, or on any model for null. `cost` is the grant's price for the model.
 * `replyTokens(id)` is what an answer of this job read and wrote: a request that goes on from one holds only what is new. One the relay never saw
 * may be another job's, as long as the model can read.
 */
export function relayCallBound({ provider, usage, model, body, bytes, cost = null, replyTokens = () => undefined }) {
	const listed = relayModel(provider, model, usage);
	const others = [...(Array.isArray(body.models) ? body.models : []), ...(Array.isArray(body.fallbacks) ? body.fallbacks.map((row) => row?.model) : [])].filter((id) => id !== model);
	const tables = [cost ?? listed?.cost, ...others.map((id) => relayModel(provider, id, usage)?.cost)];
	if (tables.some((table) => !table || ![table, ...(table.tiers ?? [])].every((row) => RATES.every((key) => rate(row[key]))) || (table.imageOutput !== undefined && !rate(table.imageOutput)))) return NONE;
	const { known, elsewhere, hour } = looksIn(body, usage, provider);
	if (!known) return NONE;
	if ([...(cost === null ? [model] : []), ...others].some((id) => picks(provider, id, relayModel(provider, id, usage).cost))) {
		const as = (id) => {
			const known = id !== null && relayModel(provider, id, usage) !== null && !picks(provider, id, relayModel(provider, id, usage).cost);
			const { provider: _where, models: _others, ...asked } = body;
			return relayCallBound({ provider, usage, model: known ? id : model, body: asked, bytes, replyTokens, ...(known ? {} : { cost: dearestAt(provider) }) }).micros;
		};
		return { micros: 0, output: 0, alone: true, as };
	}
	const every = tables.flatMap((table) => [table, ...(table.tiers ?? [])].flatMap((row) => RATES.map((key) => row[key])).concat(table.imageOutput ?? 0));
	if (every.every((value) => value === 0)) return { micros: 0, output: 0 };
	if (usage === "images") return NONE;

	const api = listed?.api ?? API_OF[usage];
	const window = positive(cost?.contextWindow) ? cost.contextWindow : (listed?.contextWindow ?? Infinity);
	let input = bytes + imageAllowance({ ...(listed ?? {}), id: model, api }, body) + RELAY_OVERHEAD_TOKENS;
	for (const id of [body.thread?.previous_message_id ?? (body.thread?.type === "continue" ? "" : null), body.previous_response_id ?? null]) if (id !== null) input += replyTokens(id) ?? window;
	if (elsewhere) input = Math.max(input, window);
	if (!Number.isFinite(input)) return NONE;

	const most = positive(cost?.maxTokens) ? cost.maxTokens : positive(listed?.maxTokens) ? listed.maxTokens : Infinity;
	const output = usage === "decisions" ? (tables.some((table) => [table, ...(table.tiers ?? [])].some((row) => row.output > 0) || (table.imageOutput ?? 0) > 0) ? Infinity : 0) : outputTokens({ provider, usage, body, most });
	if (!Number.isFinite(output)) return NONE;

	let dearest = 0;
	for (const table of tables) {
		const rows = [table, ...(table.tiers ?? []).filter((tier) => input > tier.inputTokensAbove)].map((row) => [row, table.imageOutput ?? 0]);
		if (longContextApplies(api, table, input)) rows.push([longContextCost(table), longContextCost(table).imageOutput ?? 0]);
		for (const [row, image] of rows) dearest = Math.max(dearest, input * Math.max(row.input, row.cacheRead, row.cacheWrite, hour && api === "anthropic-messages" ? 2 * row.input : 0) + output * Math.max(row.output, image));
	}
	// OpenAI may answer at a dearer tier than was asked for, which an account can set as its default.
	const dear = DEAR_TIERS.includes(body.service_tier);
	if (dear && provider !== "openai") return NONE;
	const tier = provider === "openai" && (usage === "responses" || dear) ? (model === "gpt-5.5" ? 2.5 : 2) : 1;
	const micros = Math.ceil(dearest * tier);
	return Number.isFinite(micros) ? { micros, output } : NONE;
}

/**
 * What a call that ended counts against the cap, in micro-dollars. `price(found)` is what the counts cost (`relayCostMicros`). A call
 * that nobody answered costs nothing. One whose answer did not say what it used, or has no price, keeps its bound. One cut off costs
 * what it had read by then and all it could still write, since a provider bills what it goes on to write. A model that OpenRouter
 * picked costs what its answer says it billed. Where it broke off before that, it costs the most it can have on the model that answered
 * (`named`), and never more than the room it took.
 */
export function relayCharge({ bound, found, answered, cut, price, named = null }) {
	const whole = () => (bound.alone ? Math.min(bound.micros, bound.as(named)) : bound.micros);
	if (found === null) return answered ? whole() : 0;
	if (bound.alone && !(found.reported?.cost >= 0)) return whole();
	const cost = price(found);
	if (cost === null || !cut) return cost ?? bound.micros;
	return Math.max(cost, price({ ...found, iterations: null, usage: { ...found.usage, output: Math.max(found.usage.output, bound.output) } }) ?? bound.micros);
}
