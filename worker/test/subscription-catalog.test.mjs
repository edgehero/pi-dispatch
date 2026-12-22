// Issue #1252: a ChatGPT sign-in reaches only its Codex catalog; one judge says which models a connection offers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SUBSCRIPTION_CATALOG_PROVIDERS, SUBSCRIPTION_MODEL_NOT_OFFERED, adapterHasCatalog, offeredModels, offeredModelsText, subscriptionModelOffered } from "../src/subscription-catalog.mjs";
import { COMMUNITY_AUTH_ADAPTERS } from "../src/community-auth-metadata.mjs";
import { REASONS } from "../src/reason-catalog.mjs";
import { RESIDENT_REFUSAL_REASONS } from "../src/residents.mjs";

test("the judge: a ChatGPT connection offers its Codex catalog's chat models, a Claude one is not judged (#1252)", () => {
	assert.equal(subscriptionModelOffered("openai-chatgpt", "gpt-5.6-luna"), true);
	assert.equal(subscriptionModelOffered("openai-chatgpt", "gpt-6.2-sol"), true);
	// Known and priced under openai at pi 1.9.0, and not in the Codex catalog: the #1219 lab's case.
	assert.equal(subscriptionModelOffered("openai-chatgpt", "gpt-5.4-mini"), false);
	assert.equal(subscriptionModelOffered("openai-chatgpt", "gpt-5.5"), false);
	assert.equal(subscriptionModelOffered("openai-chatgpt", ""), false);
	assert.equal(subscriptionModelOffered("openai-chatgpt", null), false);
	for (const adapter of Object.keys(COMMUNITY_AUTH_ADAPTERS).filter((a) => a !== "openai-chatgpt" && a !== "google-ai-ultra")) assert.equal(subscriptionModelOffered(adapter, "claude-sonnet-5-5"), null, adapter);
	assert.equal(adapterHasCatalog("pi-anthropic-oauth@0.3.6"), false);
	assert.equal(adapterHasCatalog("constructor"), false);
});

test("a Google AI Ultra connection offers the plan's own models, the ones pi lists under google-ai-ultra (#1397)", () => {
	assert.deepEqual(offeredModels("google-ai-ultra"), ["gemini-3.5-flash-lite", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-neon", "gemini-helium"]);
	for (const id of offeredModels("google-ai-ultra")) assert.equal(subscriptionModelOffered("google-ai-ultra", id), true, id);
	// The plan's models, not the Gemini API's: a model pi prices under `google` alone is not offered.
	assert.equal(subscriptionModelOffered("google-ai-ultra", "gemini-2.5-pro"), false);
	assert.equal(subscriptionModelOffered("google-ai-ultra", "claude-sonnet-5-5"), false);
	assert.match(offeredModelsText("google-ai-ultra"), /^google-ai-ultra\/gemini-[^,]+(, google-ai-ultra\/gemini-[^,]+)* and google-ai-ultra\/gemini-\S+$/);
});

test("the offered list is the catalog's ids that pi also knows under the bound provider, and each binds the provider its metadata says (#1252)", () => {
	const ids = offeredModels("openai-chatgpt");
	assert.ok(ids.length >= 5, ids.join());
	assert.deepEqual(ids, [...ids].sort());
	for (const id of ["gpt-5.6-luna", "gpt-5.6-sol", "gpt-6-luna", "gpt-6.2-sol"]) assert.ok(ids.includes(id), id);
	assert.ok(!ids.includes("gpt-5.4-mini"));
	assert.match(offeredModelsText("openai-chatgpt"), /^openai\/gpt-[^,]+(, openai\/gpt-[^,]+)* and openai\/gpt-\S+$/);
	assert.equal(offeredModels("pi-anthropic-oauth@0.3.6"), null);
	for (const [adapter, provider] of Object.entries(SUBSCRIPTION_CATALOG_PROVIDERS)) assert.equal(COMMUNITY_AUTH_ADAPTERS[adapter]?.provider, provider, adapter);
});

test("the refusal is a closed reason the catalog explains and a resident can carry (#1252)", () => {
	assert.equal(SUBSCRIPTION_MODEL_NOT_OFFERED, "auth-model-not-offered");
	assert.ok(Object.hasOwn(REASONS, SUBSCRIPTION_MODEL_NOT_OFFERED));
	assert.ok(RESIDENT_REFUSAL_REASONS.includes(SUBSCRIPTION_MODEL_NOT_OFFERED));
});
