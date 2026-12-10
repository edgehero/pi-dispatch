/**
 * The models setup suggests for each role, per provider (issue #1193): a short, reviewed table, never a ranking of the
 * catalog. A starter names roles (`strong` writes what a person reads as finished, `cheap` checks, ranks and reads
 * structured data; `explorer` takes cheap's), and setup proposes candidates for each from the providers the person holds,
 * which the person can change before the one Confirm. Each entry is a model pi's pinned catalog knows and prices; a test
 * holds that, so a pi bump that drops one fails here rather than in a person's setup.
 *
 * Order matters only within a provider. Across providers the console orders what the person holds (a subscription first
 * for `strong`, a free local model first for `cheap`), never this table.
 */
export const ROLE_SUGGESTIONS = Object.freeze({
	anthropic: Object.freeze({ strong: "anthropic/claude-sonnet-5-5", cheap: "anthropic/claude-haiku-5-5" }),
	openai: Object.freeze({ strong: "openai/gpt-5.5", cheap: "openai/gpt-5.4-mini" }),
	openrouter: Object.freeze({ strong: "openrouter/anthropic/claude-sonnet-5.5", cheap: "openrouter/anthropic/claude-haiku-5.5" }),
	google: Object.freeze({ strong: "google/gemini-pro-latest", cheap: "google/gemini-flash-latest" }),
	mistral: Object.freeze({ strong: "mistral/mistral-large-latest", cheap: "mistral/ministral-8b-latest" }),
	deepseek: Object.freeze({ strong: "deepseek/deepseek-v4-pro", cheap: "deepseek/deepseek-flash" }),
});

/**
 * Issue #1252: what a provider held as a SUBSCRIPTION is suggested, where its sign-in reaches fewer models than its key
 * would. A ChatGPT sign-in reaches only its Codex catalog (subscription-catalog.mjs), and `openai/gpt-5.5` and
 * `openai/gpt-5.4-mini` above are not in it at pi 1.9.0: a fleet chat set up on them started and failed every message.
 * Chosen from the offered models by the catalog's own facts: the newest sol model for `strong`, the cheapest for `cheap`.
 * Issue #1397: a Google AI Ultra plan (`google-ai-ultra`, a provider only a subscription holds) reaches its four models:
 * Gemini 4 Hydrogen for `strong`, the model pi itself picks first for the plan (model-resolver.js), and Gemini 3.5
 * Flash-Lite for `cheap`, the plan's light model. A test holds each entry offered, so a pi bump that drops one fails here.
 */
export const SUBSCRIPTION_SUGGESTIONS = Object.freeze({
	openai: Object.freeze({ strong: "openai/gpt-6.2-sol", cheap: "openai/gpt-6-luna" }),
	"google-ai-ultra": Object.freeze({ strong: "google-ai-ultra/gemini-4-hydrogen", cheap: "google-ai-ultra/gemini-3.5-flash-lite" }),
});

/** The roles a starter may name, and the one each falls back to when a person maps none. */
export const STARTER_ROLES = Object.freeze({ strong: null, cheap: null, explorer: "cheap" });

/**
 * Candidates for `role` from what a person holds: `held` is `[{ provider, kind }]` (kind `subscription`, `key` or
 * `keyless`), and `local` the person's own local models (`provider/model` refs on a keyless endpoint, which the table
 * cannot know). `strong` puts a subscription first, then keys, then a local model; `cheap` puts a local model first, then
 * a subscription, then keys. At most 8, none twice. `explorer` is cheap's.
 */
export function suggestRoleCandidates(role, { held = [], local = [] } = {}) {
	const pick = role === "explorer" ? "cheap" : role;
	if (!["strong", "cheap"].includes(pick)) return [];
	const table = (kind, provider) => (kind === "subscription" && Object.hasOwn(SUBSCRIPTION_SUGGESTIONS, provider) ? SUBSCRIPTION_SUGGESTIONS : Object.hasOwn(ROLE_SUGGESTIONS, provider) ? ROLE_SUGGESTIONS : null);
	const of = (kind) => held.filter((h) => h?.kind === kind && table(kind, h.provider) !== null).map((h) => table(kind, h.provider)[h.provider][pick]);
	const order = pick === "strong" ? [...of("subscription"), ...of("key"), ...local] : [...local, ...of("subscription"), ...of("key")];
	return [...new Set(order.filter((ref) => typeof ref === "string"))].slice(0, 8);
}
