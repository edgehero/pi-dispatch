/** The failover price verdict shared with operator displays. Looking never reserves or calls a provider. */
import { builtinChatModels, builtinClassifier, builtinModel, checkModelsKnown } from "./model-catalog.mjs";
import { modelEntryOf } from "./model-endpoints.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { outputCapView, outputUnboundable } from "./output-cap.mjs";

// This copy is pinned to the runner's PRICED_APIS by model-failover.test.mjs. The published worker cannot import
// the image workspace, and a new runner API must not silently become eligible before its free bound is verified.
export const FAILOVER_PRICED_APIS = Object.freeze(["anthropic-messages", "azure-openai-responses", "bedrock-converse-stream", "cloudflare-workers-ai-system-one", "google-generative-ai", "google-interactions", "google-vertex", "mistral-conversations", "openai-codex-responses", "openai-completions", "openai-decisions", "openai-responses", "typesafe-system-one"]);
/**
 * Whether the runner's cost bound prices an api, read through the pinned copy above. Every decision feature (a watch
 * rule's `decide`, an answer rule's decision model, the question grouping model) runs under a dollar cap, and inside the
 * container a capped call on any other api is refused as unboundable. So the worker refuses such a decision model
 * before a container starts, where it already resolves the model. pi 1.6.1's `pi-decision` (Radius's decision models)
 * is the first classifier api the bound does not price.
 */
export const runnerPricesApi = (api) => typeof api === "string" && FAILOVER_PRICED_APIS.includes(api);

/**
 * Whether a resolved model (overlay first, as the job resolves it) is a decision model a capped job can call: a
 * classifier on an api the runner's bound prices, with a known input price and no output price. Shared by the question
 * grouping and answer draft pickups (issue #1097, the #1094 leftover), so neither starts a container for a model the
 * runner would refuse.
 */
export const inputOnlyClassifier = (model) => model !== null && typeof model === "object" && model.type === "classifier" && runnerPricesApi(model.api) && Number.isFinite(model.cost?.input) && model.cost.input >= 0 && model.cost.output === 0;

/**
 * The decision model as a job resolves it, or null: an entry of the overlay's own first (`models`, `readOverlayModels`' answer), else the
 * catalog's classifier of that id, not whichever model the catalog lists first under it (`builtinClassifier`), with the overlay's
 * override over it. Shared by the pickups that ask one (issue #1097) and the console's preview of a council's settings (issue #1242).
 */
export function decisionModelIn(models, { provider, id }) {
	const entry = models?.providers?.[provider];
	const custom = entry?.models?.find((model) => model.id === id);
	if (custom) return custom;
	const base = builtinClassifier(provider, id);
	const override = entry?.modelOverrides?.[id];
	return base ? { ...base, ...override, cost: { ...base.cost, ...override?.cost } } : null;
}

/** Catalog/overlay composition is shared with the existing output-cap gate, rather than guessed from a URL or id. */
export function failoverModelView(ref, { models = null, lookup = builtinModel } = {}) {
	const split = splitModelEntry(ref);
	if (!split) return null;
	const { provider, model } = split;
	const view = outputCapView({ models, provider, modelId: model, builtinModel: lookup, builtinChatModels });
	const { defined, override } = modelEntryOf(models, provider, model);
	// pi provider-composer.js modelFromJson defaults, held to the pinned artifact by the test.
	const base = defined ? { ...defined, contextWindow: defined.contextWindow ?? 128000, maxTokens: defined.maxTokens ?? 16384 } : lookup(provider, model);
	return view ? { ...view, contextWindow: override?.contextWindow ?? base?.contextWindow, maxTokens: override?.maxTokens ?? base?.maxTokens } : null;
}

/**
 * Whether the runner's cost bound can price a call on this view: a priced api, an output it can bound, a positive
 * `maxTokens`, and every rate a finite number of 0 or more, pi 1.7.0's optional `imageOutput` included when present
 * (issue #1119: the bound reads it, and makes a call on a broken one unboundable).
 */
export function failoverPriceEligible(view) {
	const rate = (value) => Number.isFinite(value) && value >= 0;
	return Boolean(view && FAILOVER_PRICED_APIS.includes(view.api) && !outputUnboundable(view) && Number.isFinite(view.maxTokens) && view.maxTokens > 0 && ["input", "output", "cacheRead", "cacheWrite"].every((key) => rate(view.cost?.[key])) && (view.cost.imageOutput === undefined || rate(view.cost.imageOutput)));
}

export function failoverModelStatus(ref, { models = null, lookup = builtinModel } = {}) {
	const split = splitModelEntry(ref);
	if (!split) return { known: false, priced: false, reason: "model-unknown", api: null };
	const refs = [{ provider: split.provider, id: split.model, main: true }, { provider: split.provider, id: split.model }];
	const known = checkModelsKnown(refs, { readOverlay: () => models });
	const view = failoverModelView(ref, { models, lookup });
	const reason = known.unknown || known.unavailable ? "model-unknown" : known.fallbackUnlisted ? "model-not-allowed" : !failoverPriceEligible(view) ? "model-unpriced" : null;
	return { known: !known.unknown && !known.unavailable, priced: reason === null, reason, api: typeof view?.api === "string" ? view.api : null };
}
