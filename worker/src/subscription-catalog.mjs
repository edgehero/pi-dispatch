/**
 * Which models a subscription connection reaches (issue #1252).
 *
 * A ChatGPT sign-in reaches only the models of its account's Codex catalog. A model pi knows and prices under `openai`
 * that the Codex catalog does not list (`openai/gpt-5.4-mini`, measured in the #1219 lab) passed every check before, a
 * resident started on it and the console showed it running, and every call failed at OpenAI with
 * `model_not_in_accessible_catalog`. The catalog pi ships for the ChatGPT route is `openai-codex`: a model is OFFERED by
 * a ChatGPT connection when that catalog lists its id as a chat model. The connection's adapter says which catalog
 * applies (`openai-chatgpt`); an adapter with none here (a Claude sign-in) is not judged (null), as before.
 *
 * ONE judge, asked by the connection check (auth-connections.mjs, so the subscription check, a role's holds and a
 * resident's start all refuse the same model the same way, `auth-model-not-offered`, before the sign-in, quota or credit
 * is asked), setup's suggestions, doctor and the console's previews.
 */
import { builtinChatModels, isBuiltinModel } from "./model-catalog.mjs";
import { subscriptionRoute } from "./subscription-routes.mjs";

/**
 * The pi catalog each subscription adapter's models must be in. Issue #1397: a Google AI Ultra sign-in reaches the plan's
 * own models, the ones pi lists under `google-ai-ultra`.
 */
export const SUBSCRIPTION_CATALOGS = Object.freeze({ "openai-chatgpt": "openai-codex", "google-ai-ultra": "google-ai-ultra" });

/** The provider each adapter in `SUBSCRIPTION_CATALOGS` binds (community-auth-metadata.mjs holds the same). */
export const SUBSCRIPTION_CATALOG_PROVIDERS = Object.freeze({ "openai-chatgpt": "openai", "google-ai-ultra": "google-ai-ultra" });

/**
 * Issue #1397: how doctor's lines and the console's notes name each catalog adapter's sign-in and the catalog it reaches,
 * one entry per `SUBSCRIPTION_CATALOGS` key (worker/test/subscription-catalog.test.mjs holds the two equal).
 */
export const SUBSCRIPTION_CATALOG_WORDS = Object.freeze({
	"openai-chatgpt": Object.freeze({ sign: "ChatGPT", catalog: "its Codex catalog" }),
	"google-ai-ultra": Object.freeze({ sign: "Google AI Ultra", catalog: "the plan's models" }),
});

/** The refusal a route gets for a model its connection does not offer: a closed reason, the record's and a resident's. */
export const SUBSCRIPTION_MODEL_NOT_OFFERED = "auth-model-not-offered";

/** Whether `adapter` limits its connection's models to a catalog. */
export function adapterHasCatalog(adapter) {
	return typeof adapter === "string" && Object.hasOwn(SUBSCRIPTION_CATALOGS, adapter);
}

/**
 * Whether a connection of `adapter` offers model `id`: true or false for an adapter with a catalog, null for one without
 * (not judged). Exact id, as the catalog lists it.
 */
export function subscriptionModelOffered(adapter, id) {
	if (!adapterHasCatalog(adapter)) return null;
	return typeof id === "string" && isBuiltinModel(SUBSCRIPTION_CATALOGS[adapter], id, { chatOnly: true });
}

/**
 * The ids a connection of `adapter` offers that pi also knows as chat models of the provider it binds (a job names
 * `openai/<id>`, priced from the `openai` catalog), sorted; null for an adapter without a catalog.
 */
export function offeredModels(adapter) {
	if (!adapterHasCatalog(adapter)) return null;
	const provider = SUBSCRIPTION_CATALOG_PROVIDERS[adapter];
	return builtinChatModels(SUBSCRIPTION_CATALOGS[adapter])
		.map((m) => m?.id)
		.filter((id) => typeof id === "string" && isBuiltinModel(provider, id, { chatOnly: true }))
		.sort();
}

/** The words for a list of offered ids, for a doctor line or a preview: "openai/a, openai/b and openai/c". */
export function offeredModelsText(adapter) {
	const ids = offeredModels(adapter) ?? [];
	const refs = ids.map((id) => `${SUBSCRIPTION_CATALOG_PROVIDERS[adapter]}/${id}`);
	return refs.length <= 1 ? refs.join("") : `${refs.slice(0, -1).join(", ")} and ${refs.at(-1)}`;
}

/**
 * Why a connection (`provider`, `adapter`) cannot carry the model asked of it, as its closed code, or null. `requested` is
 * the model with the api and endpoint the catalog gives it. The connection check asks it before the sign-in and the quota
 * (auth-connections.mjs), and a reader of what a host published asks the same (subscription-status.mjs, issue #1325).
 */
export function connectionRouteProblem({ provider, adapter }, requested = {}) {
	// The route's one api and endpoint (subscription-routes.mjs, issue #1397); a bound provider always has a route.
	const route = subscriptionRoute(provider);
	if (requested.api && requested.api !== route.api) return "auth-capability-unsupported";
	if (requested.baseUrl && requested.baseUrl.replace(/\/$/, "") !== route.baseUrl) return "auth-endpoint-unsupported";
	// Issue #1252: a model the connection's own catalog does not list (a ChatGPT sign-in reaches only its Codex
	// catalog) fails at its first call whatever the sign-in or the quota says, so it is refused here, before both.
	if (typeof requested.model === "string" && subscriptionModelOffered(adapter, requested.model) === false) return SUBSCRIPTION_MODEL_NOT_OFFERED;
	return null;
}
