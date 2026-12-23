/**
 * What one council's votes may need of its cap, before it is asked anything (issue #1242): the number the settings' preview shows
 * beside `maxCostUsd`. The runner refuses a vote whose bound does not fit in what the cap has left (`councilCostBound`,
 * image/runner/src/usage-meter.mjs), so a cap below the first vote starts no council, and one below all of them can end it
 * halfway, `failed`, with what its votes cost spent. This is that bound again, on the worker's side, over a request that fills
 * the room the members have: the worker does not ship the runner, so the rule is copied, and
 * `image/runner/test/council-cost.test.mjs` holds the two together over pi's whole catalog.
 *
 * Never a price: what a council cost is what its meter says. A bound counts a byte as a token and an answer at its longest, so
 * a vote costs a fraction of it. And never a gate: the runner's own bound is what refuses.
 */
import { clampThinkingLevel } from "@earendil-works/pi-ai/models";
import { COUNCIL_CLASS_MAX_BYTES, COUNCIL_CONTEXT_MAX_BYTES } from "./council-bounds.mjs";
import { councilLooks } from "./council-count.mjs";
import { FIRST_CALL_OVERHEAD_TOKENS, MAX_TOKENS_UNSENT_APIS, builtinModel, isBuiltinProviderHost, serviceTierMultiplier } from "./model-catalog.mjs";
import { modelEntryOf } from "./model-endpoints.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { failoverModelView, runnerPricesApi } from "./model-status.mjs";
import { parseUsdMicros } from "./money.mjs";
import { thinkingModel } from "./thinking-level.mjs";

/** The most one vote may write, by the least a model thinks (image/runner/src/council.mjs, held equal by the test above). */
export const COUNCIL_VOTE_TOKENS = Object.freeze({ off: 1200, low: 4000, deep: 16_000 });
/** What each further question of a set (issue #1566) adds to that, and to what a member reads of another's vote in round 2. */
export const COUNCIL_SET_VOTE_TOKENS = 600;
const OTHER_QUESTION_BYTES = 512;
/** A member's rules, what the others' first votes take in round 2 each, and the marks around a request: rounded up, in bytes. */
const RULES_BYTES = 3 * 1024;
const OTHER_VOTE_BYTES = 1024;
const MARKS_BYTES = 1536;
/** The three texts of a class (`COUNCIL_CLASSED`): the question alone is short, the other two may be whole. */
const CLASS_BYTES = Object.freeze([2 * 1024, COUNCIL_CLASS_MAX_BYTES, COUNCIL_CLASS_MAX_BYTES]);
const LONG_CONTEXT_TOKENS = 200_000;

const usable = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const FIELDS = Object.freeze(["input", "output", "cacheRead", "cacheWrite"]);
/** A model's own table and its fallbacks', or null where one of them cannot be read. */
function tablesOf(model) {
	const fallbacks = Array.isArray(model?.compat?.allowedFallbackModels) ? model.compat.allowedFallbackModels.map((f) => f?.cost) : [];
	const bases = [model?.cost, ...fallbacks];
	const readable = bases.every((table) => table && FIELDS.every((f) => usable(table[f])) && (table.imageOutput === undefined || usable(table.imageOutput)) && (Array.isArray(table.tiers) ? table.tiers : []).every((tier) => tier && FIELDS.every((f) => usable(tier[f])) && usable(tier.inputTokensAbove)));
	return readable ? bases : null;
}

/** The hosts, by api, whose provider counts thinking inside the output cap (the runner's `THINKING_IN_THE_CAP`). */
const THINKING_IN_THE_CAP = Object.freeze({
	"anthropic-messages": /^api\.anthropic\.com$/, "openai-responses": /^api\.openai\.com$/, "openai-completions": /^api\.openai\.com$/,
	"google-generative-ai": /^generativelanguage\.googleapis\.com$/, "google-interactions": /^generativelanguage\.googleapis\.com$/,
	"google-vertex": /^(?:(?:\{location\}|[a-z0-9-]+)-)?aiplatform\.googleapis\.com$/,
});
const addressOf = (model) => { try { return new URL(model.baseUrl); } catch { return null; } };
function thinksInTheCap(model) {
	const url = addressOf(model);
	return Object.hasOwn(THINKING_IN_THE_CAP, model.api ?? "") && (model.api !== "anthropic-messages" || model.compat?.forceAdaptiveThinking === true) && url !== null && url.protocol === "https:" && url.port === "" && THINKING_IN_THE_CAP[model.api].test(url.hostname);
}

/** The most output one vote of `model` is counted at: its cap where the api sends one and the provider holds thinking to it, else all the model may write. Null where nothing bounds it. */
function voteOutput(model, questions) {
	const level = clampThinkingLevel(model, "off");
	const cap = (level === "off" ? COUNCIL_VOTE_TOKENS.off : ["minimal", "low"].includes(level) ? COUNCIL_VOTE_TOKENS.low : COUNCIL_VOTE_TOKENS.deep) + (questions - 1) * COUNCIL_SET_VOTE_TOKENS;
	const whole = usable(model.maxTokens) && model.maxTokens > 0 ? model.maxTokens : null;
	// An operator's own server takes a cap as `max_tokens` alone; a host of pi's catalog takes it either way.
	const own = model.api === "openai-completions" && !isBuiltinProviderHost(addressOf(model)?.hostname ?? "");
	const sent = !MAX_TOKENS_UNSENT_APIS.includes(model.api) && !(model.api === "openai-responses" && model.compat?.supportsMaxOutputTokens === false);
	if (own && model.compat?.maxTokensField !== "max_tokens") return null;
	if (level !== "off" && !thinksInTheCap(model)) return whole === null ? null : Math.max(whole, own || sent ? cap : 0);
	return own || sent ? cap : whole;
}

/** One call's bound over `bytes` of input and `output` tokens, in integer micro-dollars. */
function boundOf(model, tables, bytes, output) {
	const input = FIRST_CALL_OVERHEAD_TOKENS + bytes;
	let dearest = 0;
	for (const table of tables) {
		const tiers = (Array.isArray(table.tiers) ? table.tiers : []).filter((tier) => input > tier.inputTokensAbove);
		const long = ["anthropic-messages", "bedrock-converse-stream"].includes(model.api) && !(table.tiers?.length > 0) && input > LONG_CONTEXT_TOKENS;
		for (const rates of [table, ...tiers]) dearest = Math.max(dearest, (input * Math.max(rates.input, rates.cacheRead, rates.cacheWrite) * (long ? 2 : 1)) + output * Math.max(rates.output, table.imageOutput ?? 0) * (long ? 1.5 : 1));
	}
	return Math.ceil(dearest * serviceTierMultiplier(model));
}

/** What `model` is counted at for each round's vote on `questions` at once, `[first, second]`, or null where its price or its length is not known. */
export function councilVoteMicros(model, { members, questions = 1 }) {
	const tables = tablesOf(model);
	if (tables === null || !runnerPricesApi(model.api)) return null;
	const output = voteOutput(model, questions);
	if (output === null) return null;
	const first = COUNCIL_CONTEXT_MAX_BYTES + MARKS_BYTES + RULES_BYTES;
	return [first, first + members * (OTHER_VOTE_BYTES + (questions - 1) * OTHER_QUESTION_BYTES)].map((bytes) => boundOf(model, tables, bytes, output));
}

/**
 * A chat model as a job composes it, in what its votes are counted by: the catalog's or the overlay's own (`models`, as
 * `readOverlayModels` answers), its price, where it is asked, what it may write, whether it thinks and its compat, the provider's
 * below the model's below an override's. Null for one neither has.
 */
export function councilModelIn(models, { provider, id }) {
	const view = failoverModelView(`${provider}/${id}`, { models });
	if (view === null) return null;
	const { entry, defined, override } = modelEntryOf(models, provider, id);
	const layers = defined ? [entry?.compat, defined.compat] : [builtinModel(provider, id)?.compat, entry?.compat];
	return { id, api: view.api, baseUrl: view.baseUrl, cost: view.cost, maxTokens: view.maxTokens, ...thinkingModel({ models, provider, modelId: id, builtinModel }), compat: Object.assign({}, ...layers, override?.compat) };
}

/** What the three readings of a class are counted at together, or null for a decision model whose price is not known. */
export function councilClassMicros(model) {
	const tables = tablesOf(model);
	if (tables === null || !runnerPricesApi(model.api) || tables.some((table) => [table, ...(table.tiers ?? [])].some((rates) => rates.output > 0) || (table.imageOutput ?? 0) > 0)) return null;
	return CLASS_BYTES.reduce((sum, bytes) => sum + boundOf(model, tables, bytes, 0), 0);
}

/**
 * A council's settings against its own cap. `modelOf({ provider, id })` and `classifierOf` find a model as a job would (the
 * catalog's, or the overlay's own), or null. Answers `{ capMicros, calls, startMicros, allMicros, unknown, holds }`: `startMicros`
 * what has to fit before anything is sent, `calls` its votes, `allMicros` every call of it at its longest, the questions before the votes among them, `unknown` the models whose price is not
 * known here, and `holds` one of
 *   `all`      the cap holds every vote: no council of these ends for money
 *   `part`     it can end halfway, and what its votes cost is spent
 *   `none`     it never starts: the cap does not hold what comes before the votes and one of them
 *   `unknown`  a price is missing, so nobody can say
 * It is for a request with one question; `questions` counts a set of that many (issue #1566), whose members answer all of them in each call and whose classes are
 * read for each.
 */
export function councilCostOf(c, { modelOf, classifierOf, questions = 1 }) {
	const capMicros = parseUsdMicros(c.maxCostUsd, "maxCostUsd");
	const unknown = [];
	const found = (entry, of, micros) => {
		const ref = splitModelEntry(entry);
		const model = ref === null ? null : of({ provider: ref.provider, id: ref.model });
		const got = model === null || model === undefined ? null : micros(model);
		if (got === null) unknown.push(entry);
		return got;
	};
	const classes = c.decisionModel === null || c.decisionModel === undefined ? 0 : found(c.decisionModel, classifierOf, (model) => { const one = councilClassMicros(model); return one === null ? null : one * questions; });
	const votes = c.members.map((m) => found(m.model, modelOf, (model) => councilVoteMicros(model, { members: c.members.length, questions }))?.slice(0, c.rounds) ?? null);
	// What each member is asked of the request before it votes (issue #1241) holds less than its first vote, and is counted as one.
	const looks = councilLooks(c.mode) ? 1 : 0;
	const calls = c.members.length * c.rounds;
	if (unknown.length > 0) return { capMicros, calls, startMicros: null, allMicros: null, unknown, holds: "unknown" };
	// The runner asks before anything is sent that the readings, every member's look and the dearest last vote fit together (`council-over-cap`).
	const first = classes + votes.reduce((sum, v) => sum + looks * v[0], 0);
	const startMicros = first + Math.max(0, ...votes.map((v) => v.at(-1)));
	const allMicros = first + votes.reduce((sum, v) => sum + v.reduce((all, one) => all + one, 0), 0);
	return { capMicros, calls, startMicros, allMicros, unknown, holds: capMicros >= allMicros ? "all" : capMicros >= startMicros ? "part" : "none" };
}
