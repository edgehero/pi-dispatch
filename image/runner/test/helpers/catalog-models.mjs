/**
 * Catalog rows the cost-bound tests price against (issue #501). GENERATED from the pinned pi-ai catalog
 * (`dist/providers/data/*.json`) by .github/scripts/pi-derived.mjs, and held to it by worker/test/pi-derived.test.mjs:
 * do not edit a fixture by hand. CATALOG_ROWS at the end is the input: add a row there and run the generator.
 * pinned-api.test.mjs also finds each row in the pinned copy by its (provider, api, id), whatever file holds it, so a
 * pin bump that reprices or renames one of these models fails there and in cost-guard.test.mjs rather than leaving the
 * tests asserting yesterday's prices. Keyed by identity rather than by file name since pi 1.0.3 renamed the Azure
 * provider from `azure-openai-responses` to `azure` and its file with it (issue #587). Only the fields callCostBound
 * reads are kept.
 */
/** openai.json openai-responses chat:gpt-5.4 */
export const GPT_5_4 = Object.freeze({"id":"gpt-5.4","api":"openai-responses","provider":"openai","baseUrl":"https://api.openai.com/v1","cost":{"input":2.5,"output":15,"cacheRead":0.25,"cacheWrite":0,"tiers":[{"inputTokensAbove":272000,"input":5,"output":22.5,"cacheRead":0.5,"cacheWrite":0}]},"contextWindow":272000,"maxTokens":128000});
/** openai.json openai-responses chat:gpt-5.5 */
export const GPT_5_5 = Object.freeze({"id":"gpt-5.5","api":"openai-responses","provider":"openai","baseUrl":"https://api.openai.com/v1","cost":{"input":5,"output":30,"cacheRead":0.5,"cacheWrite":0,"tiers":[{"inputTokensAbove":272000,"input":10,"output":45,"cacheRead":1,"cacheWrite":0}]},"contextWindow":272000,"maxTokens":128000});
/** openai.json openai-responses chat:gpt-6.3-astra */
export const GPT_6_3_ASTRA = Object.freeze({"id":"gpt-6.3-astra","api":"openai-responses","provider":"openai","baseUrl":"https://api.openai.com/v1","cost":{"input":8,"output":40,"cacheRead":0.4,"cacheWrite":10,"tiers":[{"inputTokensAbove":272000,"input":16,"output":60,"cacheRead":0.8,"cacheWrite":20}]},"contextWindow":272000,"maxTokens":128000});
/** openai-codex.json openai-codex-responses chat:gpt-6.3-astra */
export const GPT_6_3_ASTRA_CODEX = Object.freeze({"id":"gpt-6.3-astra","api":"openai-codex-responses","provider":"openai-codex","baseUrl":"https://chatgpt.com/backend-api","cost":{"input":8,"output":40,"cacheRead":0.4,"cacheWrite":10,"tiers":[{"inputTokensAbove":272000,"input":16,"output":60,"cacheRead":0.8,"cacheWrite":20}]},"contextWindow":272000,"maxTokens":128000});
/** openai-codex.json openai-codex-responses chat:gpt-6.1-sol */
export const GPT_6_1_CODEX = Object.freeze({"id":"gpt-6.1-sol","api":"openai-codex-responses","provider":"openai-codex","baseUrl":"https://chatgpt.com/backend-api","cost":{"input":2,"output":10,"cacheRead":0.1,"cacheWrite":2.5,"tiers":[{"inputTokensAbove":272000,"input":4,"output":15,"cacheRead":0.2,"cacheWrite":5}]},"contextWindow":500000,"maxTokens":128000});
/** openai-codex.json openai-codex-responses chat:gpt-6-luna */
export const CODEX_LUNA = Object.freeze({"id":"gpt-6-luna","api":"openai-codex-responses","provider":"openai-codex","baseUrl":"https://chatgpt.com/backend-api","cost":{"input":0.1,"output":0.5,"cacheRead":0.01,"cacheWrite":0.125,"tiers":[{"inputTokensAbove":272000,"input":0.2,"output":0.75,"cacheRead":0.02,"cacheWrite":0.25}]},"contextWindow":272000,"maxTokens":128000});
/** azure.json azure-openai-responses chat:gpt-5.4 */
export const AZURE_GPT_5_4 = Object.freeze({"id":"gpt-5.4","api":"azure-openai-responses","provider":"azure","baseUrl":"","cost":{"input":2.5,"output":15,"cacheRead":0.25,"cacheWrite":0,"tiers":[{"inputTokensAbove":272000,"input":5,"output":22.5,"cacheRead":0.5,"cacheWrite":0}]},"contextWindow":1050000,"maxTokens":128000});
/** anthropic.json anthropic-messages chat:claude-opus-4-5-20251101 */
export const OPUS_4_5 = Object.freeze({"id":"claude-opus-4-5-20251101","api":"anthropic-messages","provider":"anthropic","baseUrl":"https://api.anthropic.com","cost":{"input":5,"output":25,"cacheRead":0.5,"cacheWrite":6.25},"contextWindow":200000,"maxTokens":64000});
/** anthropic.json anthropic-messages chat:claude-fable-5 */
export const FABLE_5 = Object.freeze({"id":"claude-fable-5","api":"anthropic-messages","provider":"anthropic","baseUrl":"https://api.anthropic.com","cost":{"input":10,"output":50,"cacheRead":1,"cacheWrite":12.5},"contextWindow":1000000,"maxTokens":128000,"compat":{"allowedFallbackModels":[{"provider":"anthropic","model":"claude-opus-4-8","cost":{"input":5,"output":25,"cacheRead":0.5,"cacheWrite":6.25}},{"provider":"anthropic","model":"claude-opus-5","cost":{"input":5,"output":25,"cacheRead":0.5,"cacheWrite":6.25}}]}});
/** openrouter.json typesafe-system-one classifier:nace-ai/drex-max-v2 */
export const DREX_MAX = Object.freeze({"id":"nace-ai/drex-max-v2","api":"typesafe-system-one","provider":"openrouter","baseUrl":"https://openrouter.ai/api/v1","cost":{"input":0.06,"output":0,"cacheRead":0.06,"cacheWrite":0},"contextWindow":262144});
/** Each fixture's row in the pinned catalog, as [provider, api, id]. CATALOG_ROWS is hand-written: the input. */
export const CATALOG_ROWS = Object.freeze({
	GPT_5_4: ["openai", "openai-responses", "gpt-5.4"],
	GPT_5_5: ["openai", "openai-responses", "gpt-5.5"],
	GPT_6_3_ASTRA: ["openai", "openai-responses", "gpt-6.3-astra"],
	GPT_6_3_ASTRA_CODEX: ["openai-codex", "openai-codex-responses", "gpt-6.3-astra"],
	GPT_6_1_CODEX: ["openai-codex", "openai-codex-responses", "gpt-6.1-sol"],
	CODEX_LUNA: ["openai-codex", "openai-codex-responses", "gpt-6-luna"],
	AZURE_GPT_5_4: ["azure", "azure-openai-responses", "gpt-5.4"],
	OPUS_4_5: ["anthropic", "anthropic-messages", "claude-opus-4-5-20251101"],
	FABLE_5: ["anthropic", "anthropic-messages", "claude-fable-5"],
	DREX_MAX: ["openrouter", "typesafe-system-one", "nace-ai/drex-max-v2"],
});
