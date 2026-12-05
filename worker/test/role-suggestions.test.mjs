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
