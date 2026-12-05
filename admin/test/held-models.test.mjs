import assert from "node:assert/strict";
import { test } from "node:test";
import { heldModelsView, heldProvidersOf, localModelsOf } from "../src/held-models.mjs";

test("what the person holds: a managed provider is a subscription, a configured key a key, an overlay keyless provider's models local; each role's candidates in order (issue #1193)", () => {
  const inventory = { rows: [
    { provider: "anthropic", status: "managed", present: false },
    { provider: "openrouter", status: "configured", present: true },
    { provider: "openai", status: "missing", present: false },
    { provider: "google", status: "configured", present: false },
    { provider: "anthropic", status: "configured", present: true },
  ] };
  assert.deepEqual(heldProvidersOf(inventory), [{ provider: "anthropic", kind: "key" }, { provider: "openrouter", kind: "key" }], "one row per provider, the last one read; a missing key or a fallback with no key holds nothing");
  assert.deepEqual(heldProvidersOf({ rows: [{ provider: "anthropic", status: "managed" }] }), [{ provider: "anthropic", kind: "subscription" }]);
  assert.deepEqual(heldProvidersOf(null), []);
  const overlay = { providers: { ollama: { apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "qwen3:8b" }, { id: "" }] }, paid: { apiKey: "PAID_KEY", models: [{ id: "x" }] } } };
  assert.deepEqual(localModelsOf(overlay), ["ollama/qwen3:8b"]);
  const view = heldModelsView({ inventory: { rows: [{ provider: "anthropic", status: "managed" }, { provider: "openrouter", status: "configured", present: true }] }, overlay });
  assert.deepEqual(view.roles.strong, ["anthropic/claude-sonnet-5-5", "openrouter/anthropic/claude-sonnet-5.5", "ollama/qwen3:8b"]);
  assert.deepEqual(view.roles.cheap, ["ollama/qwen3:8b", "anthropic/claude-haiku-5-5", "openrouter/anthropic/claude-haiku-5.5"]);
  assert.deepEqual(view.roles.explorer, view.roles.cheap);
});
