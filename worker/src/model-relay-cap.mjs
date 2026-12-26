/**
 * The most one call through the model relay can cost (issue #1311, `INT-MODEL-RELAY`): enforce mode's own check of a job's cap, on the
 * request itself, outside the job.
 *
 * The run's meter judges the same call first, from pi's context and options (`callCostBound`, image/runner/src/usage-meter.mjs). The
 * relay sees neither, only what is sent. It counts by the same rules from there, and never above the meter for a call pi makes, so it
 * refuses nothing the meter let through: model-relay-cap.test.mjs has pi write its requests for the pinned catalog and holds the two
 * together. For a request pi would not make, what cannot be read counts as the most it can be.
 */

import { imageAllowance } from "./picture-tokens.mjs";
import { longContextApplies, longContextCost, relayModel } from "./model-relay-usage.mjs";

/** What a provider adds around a request, in tokens: more than any number Anthropic documents, and no more than the meter counts. */
export const RELAY_OVERHEAD_TOKENS = 1024;
const API_OF = Object.freeze({ anthropic: "anthropic-messages", responses: "openai-responses", completions: "openai-completions", decisions: "openai-decisions" });
const RATES = Object.freeze(["input", "output", "cacheRead", "cacheWrite"]);
/** What a request names that is not in it, at its top level: a stored conversation or prompt, or tools the provider runs by itself. */
const ELSEWHERE_KEYS = Object.freeze(["conversation", "prompt", "mcp_servers", "container", "plugins", "web_search_options"]);
const PROVIDER_TOOL = /^(?:web_search|web_fetch|code_execution|code_interpreter|file_search|image_generation|mcp)/;
const NONE = Object.freeze({ micros: Infinity, output: Infinity });

const rate = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;

/** What of a request says that more is read than it holds (`elsewhere`), and whether it writes a cache for an hour. */
function looksIn(body) {
	const found = { elsewhere: ELSEWHERE_KEYS.some((key) => body[key] !== undefined && body[key] !== null) || (Array.isArray(body.tools) && body.tools.some((tool) => PROVIDER_TOOL.test(String(tool?.type ?? "")))), hour: false };
	const left = [body];
	while (left.length > 0) {
		const value = left.pop();
		if (Array.isArray(value)) {
			for (const item of value) if (item !== null && typeof item === "object") left.push(item);
			continue;
		}
		// A picture by its address counts by the most a picture can be (`imageAllowance`).
		if (["image", "image_url", "input_image"].includes(value.type)) continue;
		if (typeof value.file_id === "string" || typeof value.file_url === "string" || (value.source !== null && typeof value.source === "object" && ["url", "file"].includes(value.source.type))) found.elsewhere = true;
		if (value.cache_control?.ttl === "1h") found.hour = true;
		for (const item of Object.values(value)) if (item !== null && typeof item === "object") left.push(item);
	}
	return found;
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
 * nothing bounds it, as for pictures a model makes, and 0 for a model that costs nothing. `cost` is the grant's price for the model.
 * `largest` is what the job's largest answered call read and wrote: a request that goes on where another ended holds only what is new.
 */
export function relayCallBound({ provider, usage, model, body, bytes, cost = null, largest = 0 }) {
	const listed = relayModel(provider, model, usage);
	const others = [...(Array.isArray(body.models) ? body.models : []), ...(Array.isArray(body.fallbacks) ? body.fallbacks.map((row) => row?.model) : [])].filter((id) => id !== model);
	const tables = [cost ?? listed?.cost, ...others.map((id) => relayModel(provider, id, usage)?.cost)];
	if (tables.some((table) => !table || ![table, ...(table.tiers ?? [])].every((row) => RATES.every((key) => rate(row[key]))) || (table.imageOutput !== undefined && !rate(table.imageOutput)))) return NONE;
	const every = tables.flatMap((table) => [table, ...(table.tiers ?? [])].flatMap((row) => RATES.map((key) => row[key])).concat(table.imageOutput ?? 0));
	if (every.every((value) => value === 0)) return { micros: 0, output: 0 };
	if (usage === "images") return NONE;

	const api = listed?.api ?? API_OF[usage];
	const { elsewhere, hour } = looksIn(body);
	const window = positive(cost?.contextWindow) ? cost.contextWindow : (listed?.contextWindow ?? Infinity);
	let input = bytes + imageAllowance({ ...(listed ?? {}), id: model, api }, body) + RELAY_OVERHEAD_TOKENS;
	if (body.thread?.type === "continue" || typeof body.previous_response_id === "string") input += largest > 0 ? largest : window;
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
	const tier = provider === "openai" && usage === "responses" ? (model === "gpt-5.5" ? 2.5 : 2) : 1;
	const micros = Math.ceil(dearest * tier);
	return Number.isFinite(micros) ? { micros, output } : NONE;
}

/**
 * What a call that ended counts against the cap, in micro-dollars. `price(found)` is what the counts cost (`relayCostMicros`). A call
 * that nobody answered costs nothing. One whose answer did not say what it used, or has no price, keeps its bound. One cut off costs
 * what it had read by then and all it could still write, since a provider bills what it goes on to write.
 */
export function relayCharge({ bound, found, answered, cut, price }) {
	if (found === null) return answered ? bound.micros : 0;
	const cost = price(cut ? { ...found, usage: { ...found.usage, output: Math.max(found.usage.output, bound.output) } } : found);
	return cost ?? bound.micros;
}
