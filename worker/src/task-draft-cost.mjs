/**
 * What one draft of a task needs at least to be made (issue #1358 part 2), worked out where a person presses: the console refuses a
 * draft whose cap has no room for pi's answer, before a container is started or one of the day's drafts is taken.
 *
 * The number is the runner's own: the most the one call that writes the draft can cost (`taskDraftCostBound`,
 * image/runner/src/usage-meter.mjs), with its rules, the person's words and a first look at the repository in it. The worker package does not ship
 * the runner, so what it takes of it is copied here and held equal over pi's whole catalog by task-draft-cost.test.mjs.
 */
import { clampThinkingLevel } from "@earendil-works/pi-ai/models";
import { FIRST_CALL_OVERHEAD_TOKENS, MAX_TOKENS_UNSENT_APIS, boundModelOf, serviceTierMultiplier } from "./model-catalog.mjs";
import { runnerPricesApi } from "./model-status.mjs";
import { completionsOwnServer, outputCapView } from "./output-cap.mjs";

/** The runner's `TASK_DRAFT_MAX_TOKENS`: the most one call may write. */
export const TASK_DRAFT_MAX_TOKENS = 2048;
/** The runner's rules, the message's own words and the provider's shape of a request, in bytes, with a little over. */
export const TASK_DRAFT_FIXED_BYTES = 2060;
/** The least of the repository a draft is asked for with: some of its file list or its README. */
export const TASK_DRAFT_VIEW_BYTES = 600;
/** The words a need is told for where nobody has written any yet: a few sentences. */
export const TASK_DRAFT_TYPICAL_WORDS = "x".repeat(500);
/** The runner's `ANTHROPIC_ADDED_TOKENS`, its models alone, and `TASK_DRAFT_OVERHEAD_TOKENS`. */
export const DRAFT_DOCUMENTED_MODELS = Object.freeze(["claude-opus-5-5", "claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "claude-opus-4-5", "claude-opus-4-5-20251101", "claude-sonnet-5-5", "claude-sonnet-5", "claude-sonnet-4-6", "claude-haiku-5-5", "claude-haiku-4-5", "claude-haiku-4-5-20251001"]);
export const DRAFT_OVERHEAD_TOKENS = 1024;
/** The runner's `THINKING_IN_THE_CAP`. */
const THINKING_IN_THE_CAP = Object.freeze({
	"anthropic-messages": /^api\.anthropic\.com$/,
	"openai-responses": /^api\.openai\.com$/, "openai-completions": /^api\.openai\.com$/,
	"google-generative-ai": /^generativelanguage\.googleapis\.com$/, "google-interactions": /^generativelanguage\.googleapis\.com$/,
	"google-vertex": /^(?:(?:\{location\}|[a-z0-9-]+)-)?aiplatform\.googleapis\.com$/,
});

const bytes = (text) => Buffer.byteLength(text, "utf8");
const own = (model, at) => {
	try {
		const url = new URL(model.baseUrl);
		return url.protocol === "https:" && url.port === "" && at.test(url.hostname);
	} catch {
		return false;
	}
};
const thinkingInTheCap = (model) => Object.hasOwn(THINKING_IN_THE_CAP, model.api ?? "") && (model.api !== "anthropic-messages" || model.compat?.forceAdaptiveThinking === true) && own(model, THINKING_IN_THE_CAP[model.api]);

/** The bytes of the request that asks for a draft from these words, at the least view of the repository. */
export function draftRequestBytes({ repo = "", words = "", automations = [] } = {}) {
	// The fence around the words is one longer than the longest run of backticks in them.
	const fence = (words.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0);
	return TASK_DRAFT_FIXED_BYTES + TASK_DRAFT_VIEW_BYTES + bytes(repo) + bytes(JSON.stringify(words)) + 2 * fence + automations.reduce((n, a) => n + bytes(a.flow) + 20, 0);
}

/** The same of the job that proposes a project's parts (issue #1668): its rules, the shape and the least view of one repository, and what each other repository adds. */
export const PARTS_DRAFT_FIXED_BYTES = 3430;
export const PARTS_DRAFT_REPOSITORY_BYTES = 310;
/** The bytes of the request that asks for a project's parts, at the least view of its repositories: `repositories` their names, `taken` the names of the parts it has. */
export function partsDraftRequestBytes({ project = "", repositories, taken = [] }) {
	const said = (text) => bytes(JSON.stringify(text)) - 2;
	return PARTS_DRAFT_FIXED_BYTES + (repositories.length - 1) * PARTS_DRAFT_REPOSITORY_BYTES + [project, ...repositories].reduce((n, text) => n + said(text), 0) + (taken.length === 0 ? 0 : taken.reduce((n, name) => n + said(name) + 2, 70));
}

/** The same of the job that drafts the tasks of a goal (issue #1707): its rules, its form and the least view of one repository, and what each other repository adds. */
export const PLAN_DRAFT_FIXED_BYTES = 3300;
export const PLAN_DRAFT_REPOSITORY_BYTES = 275;
/** The bytes of the request that asks for a goal's tasks, at the least view of its repositories: `repositories` their names, `goal` the person's words, or a few sentences where nobody has written any yet. */
export function planDraftRequestBytes({ project = "", repositories, goal = TASK_DRAFT_TYPICAL_WORDS }) {
	const said = (text) => bytes(JSON.stringify(text)) - 2;
	const fence = (goal.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0);
	return PLAN_DRAFT_FIXED_BYTES + (repositories.length - 1) * PLAN_DRAFT_REPOSITORY_BYTES + [project, goal, ...repositories].reduce((n, text) => n + said(text), 0) + 2 * fence;
}

/** The runner's `GOALS_DRAFT_MAX_TOKENS`: a list of changes is longer than one task. */
export const GOALS_DRAFT_MAX_TOKENS = 4096;
/** The same of a look at the goals (issue #1674): its rules, its forms and the least view of the lists, all of them long. */
export const GOALS_DRAFT_FIXED_BYTES = 5300;
/** The bytes of the request that asks what pi would change about the goals, with a person's `words` or none, at the least view of the lists. */
export function goalsDraftRequestBytes({ words = null } = {}) {
	if (words === null) return GOALS_DRAFT_FIXED_BYTES;
	const fence = (words.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0);
	return GOALS_DRAFT_FIXED_BYTES + 150 + bytes(JSON.stringify(words)) + 2 * fence;
}

/** The runner's `STEPS_DRAFT_MAX_TOKENS`: several whole commands. */
export const STEPS_DRAFT_MAX_TOKENS = 4096;
/** The same of the job that writes a request's steps anew (issue #1743): its rules, its form and the least view of three files, the issue and the request, all of them long. */
export const STEPS_DRAFT_FIXED_BYTES = 10_100;
/** The bytes of the request that asks for a To do's steps, at the least view of what it reads: `steps` as the request has them. */
export function stepsDraftRequestBytes({ steps }) {
	const said = steps.map((step, i) => `${i + 1}. ${typeof step === "string" ? step : JSON.stringify(step)}`).join("\n");
	const fence = (said.match(/`+/g) ?? []).reduce((most, run) => Math.max(most, run.length), 0);
	return STEPS_DRAFT_FIXED_BYTES + bytes(JSON.stringify(said)) + 2 * fence;
}

/**
 * The most the call that writes a draft can cost on `model`, a request of `request` bytes and an answer of `maxTokens` at most, in micro-dollars: `taskDraftCostBound`'s rule for a
 * call that names its cap and thinks the least the model can. 0 for a model that costs nothing, Infinity where the runner can bound no
 * call to it (an api its bound does not price, as Radius', among them), null where its price or its limit is not known here. An OpenAI
 * model is taken to be called with an API key: without one the runner weighs it by its whole limit, and refuses it there before it is
 * asked. Over a page's own words the number is at most 6.3% above the runner's, never below it: a draft it lets through has room.
 */
export function draftNeedsMicros(model, request, maxTokens = TASK_DRAFT_MAX_TOKENS) {
	const usable = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
	if (typeof model?.api === "string" && !runnerPricesApi(model.api)) return Infinity;
	const fields = ["input", "output", "cacheRead", "cacheWrite"];
	const bases = [model?.cost, ...(Array.isArray(model?.compat?.allowedFallbackModels) ? model.compat.allowedFallbackModels.map((f) => f?.cost) : [])];
	for (const table of bases) {
		if (!table || ![table, ...(Array.isArray(table.tiers) ? table.tiers : [])].every((t) => fields.every((f) => usable(t?.[f]))) || (table.imageOutput !== undefined && !usable(table.imageOutput))) return null;
	}
	const tables = bases.flatMap((table) => [table, ...(table.tiers ?? [])]);
	if (tables.every((t) => fields.every((f) => t[f] === 0)) && bases.every((t) => (t.imageOutput ?? 0) === 0)) return 0;
	const limit = usable(model.maxTokens) && model.maxTokens > 0 ? model.maxTokens : null;
	if (typeof model.api !== "string" || limit === null) return null;
	let output = maxTokens;
	if (completionsOwnServer(model)) {
		if (model.compat?.maxTokensField !== "max_tokens") return Infinity;
	} else if (MAX_TOKENS_UNSENT_APIS.includes(model.api) || (model.api === "openai-responses" && model.compat?.supportsMaxOutputTokens === false)) output = limit;
	if (clampThinkingLevel(model, "off") !== "off" && !thinkingInTheCap(model)) output = Math.max(output, limit);
	const documented = model.api === "anthropic-messages" && model.provider === "anthropic" && own(model, /^api\.anthropic\.com$/) && DRAFT_DOCUMENTED_MODELS.includes(model.id);
	const input = (documented ? DRAFT_OVERHEAD_TOKENS : FIRST_CALL_OVERHEAD_TOKENS) + request;
	let dearest = 0;
	for (const table of bases) for (const rates of [table, ...(table.tiers ?? []).filter((tier) => input > tier.inputTokensAbove)]) {
		dearest = Math.max(dearest, input * Math.max(rates.input, rates.cacheRead, rates.cacheWrite) + output * Math.max(rates.output, table.imageOutput ?? 0));
	}
	return Math.ceil(dearest * serviceTierMultiplier(model));
}

/** The model a draft would be made with, as the overlay `models.json` (parsed, or null) and the catalog compose it, or null where that is not known here. */
export function draftModelOf({ provider, model }, { overlay = null, builtinModel, builtinChatModels }) {
	const found = boundModelOf({ provider, id: model }, { builtinModel, overlay });
	const view = outputCapView({ models: overlay, provider, modelId: model, builtinModel, builtinChatModels });
	if (found === null || view === null) return null;
	return { ...found, id: model, provider, api: view.api, baseUrl: view.baseUrl, compat: { ...found.compat, maxTokensField: view.maxTokensField } };
}
