import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinModel } from "../src/model-catalog.mjs";
import { failoverModelStatus } from "../src/model-status.mjs";
import { ROLE_SUGGESTIONS, STARTER_ROLES, suggestRoleCandidates } from "../src/role-suggestions.mjs";

test("every suggested model is one pi's pinned catalog knows and prices, so a pi bump that drops one fails here (issue #1193)", () => {
	for (const [provider, row] of Object.entries(ROLE_SUGGESTIONS)) {
		for (const role of ["strong", "cheap"]) {
			const ref = row[role];
			assert.ok(ref.startsWith(`${provider}/`), ref);
			const id = ref.slice(provider.length + 1);
			assert.ok(builtinModel(provider, id), `${ref} is in the catalog`);
			assert.equal(failoverModelStatus(ref).reason, null, `${ref} is known and priced`);
		}
	}
	assert.deepEqual(STARTER_ROLES, { strong: null, cheap: null, explorer: "cheap" });
});

test("suggestions from what a person holds: strong puts a subscription first, cheap a local model; explorer is cheap's; none twice, at most 8", () => {
	const held = [{ provider: "openrouter", kind: "key" }, { provider: "anthropic", kind: "subscription" }, { provider: "acme", kind: "key" }];
	assert.deepEqual(suggestRoleCandidates("strong", { held, local: ["ollama/qwen3:8b"] }), ["anthropic/claude-sonnet-5-5", "openrouter/anthropic/claude-sonnet-5.5", "ollama/qwen3:8b"]);
	assert.deepEqual(suggestRoleCandidates("cheap", { held, local: ["ollama/qwen3:8b"] }), ["ollama/qwen3:8b", "anthropic/claude-haiku-5-5", "openrouter/anthropic/claude-haiku-5.5"]);
	assert.deepEqual(suggestRoleCandidates("explorer", { held }), suggestRoleCandidates("cheap", { held }));
	assert.deepEqual(suggestRoleCandidates("planner", { held }), []);
	assert.deepEqual(suggestRoleCandidates("strong", {}), []);
	const many = Object.keys(ROLE_SUGGESTIONS).map((provider) => ({ provider, kind: "key" }));
	assert.ok(suggestRoleCandidates("strong", { held: many, local: ["a/1", "b/2", "c/3"] }).length <= 8);
});

test("a ChatGPT sign-in is suggested models its Codex catalog offers, a key the key's own; each subscription entry is offered (issue #1252)", async () => {
	const { SUBSCRIPTION_SUGGESTIONS } = await import("../src/role-suggestions.mjs");
	const { SUBSCRIPTION_CATALOG_PROVIDERS, subscriptionModelOffered } = await import("../src/subscription-catalog.mjs");
	// Each entry against the catalog of the sign-in that binds its provider (issue #1397: a Google AI Ultra one too).
	const adapterOf = (provider) => Object.entries(SUBSCRIPTION_CATALOG_PROVIDERS).find(([, bound]) => bound === provider)?.[0];
	assert.deepEqual(Object.keys(SUBSCRIPTION_SUGGESTIONS), ["openai", "google-ai-ultra"]);
	for (const [provider, row] of Object.entries(SUBSCRIPTION_SUGGESTIONS)) {
		const adapter = adapterOf(provider);
		assert.ok(adapter, `${provider} is bound by a sign-in with a catalog`);
		for (const role of ["strong", "cheap"]) {
			const ref = row[role];
			const id = ref.slice(provider.length + 1);
			assert.ok(ref.startsWith(`${provider}/`) && builtinModel(provider, id), `${ref} is in the catalog`);
			assert.equal(failoverModelStatus(ref).reason, null, `${ref} is known and priced`);
			assert.equal(subscriptionModelOffered(adapter, id), true, `${ref} is offered by its sign-in (${adapter})`);
		}
	}
	// The key's table stays the key's: those models are not in the Codex catalog, which is why the tables differ.
	assert.equal(subscriptionModelOffered("openai-chatgpt", ROLE_SUGGESTIONS.openai.cheap.slice(7)), false);
	assert.deepEqual(suggestRoleCandidates("strong", { held: [{ provider: "openai", kind: "subscription" }] }), ["openai/gpt-6.2-sol"]);
	assert.deepEqual(suggestRoleCandidates("cheap", { held: [{ provider: "openai", kind: "subscription" }] }), ["openai/gpt-6-luna"]);
	assert.deepEqual(suggestRoleCandidates("cheap", { held: [{ provider: "openai", kind: "key" }] }), ["openai/gpt-5.4-mini"]);
	// A Claude sign-in has no narrower catalog here: its suggestions are the key's.
	assert.deepEqual(suggestRoleCandidates("strong", { held: [{ provider: "anthropic", kind: "subscription" }] }), ["anthropic/claude-sonnet-5-5"]);
});

test("a Google AI Ultra plan is suggested Gemini 4 Hydrogen for strong and Gemini 3.5 Flash-Lite for cheap, from the plan's four (issue #1397)", () => {
	const held = [{ provider: "google-ai-ultra", kind: "subscription" }];
	assert.deepEqual(suggestRoleCandidates("strong", { held }), ["google-ai-ultra/gemini-4-hydrogen"]);
	assert.deepEqual(suggestRoleCandidates("cheap", { held }), ["google-ai-ultra/gemini-3.5-flash-lite"]);
	assert.deepEqual(suggestRoleCandidates("explorer", { held }), ["google-ai-ultra/gemini-3.5-flash-lite"]);
	// The plan beside a Gemini API key: the plan first for strong, both in their own tables.
	assert.deepEqual(suggestRoleCandidates("strong", { held: [...held, { provider: "google", kind: "key" }] }), ["google-ai-ultra/gemini-4-hydrogen", "google/gemini-pro-latest"]);
	// The plan is a sign-in only: no key table entry, so a key of that name (none exists) is suggested nothing.
	assert.equal(Object.hasOwn(ROLE_SUGGESTIONS, "google-ai-ultra"), false);
	assert.deepEqual(suggestRoleCandidates("strong", { held: [{ provider: "google-ai-ultra", kind: "key" }] }), []);
});
