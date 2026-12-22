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

// Issue #1252: a ChatGPT sign-in reaches only its Codex catalog.
test("a ChatGPT sign-in: its offered models, setup's suggestions from them, and a preview's line for a model it does not offer (#1252)", async () => {
  const { catalogAdapterOf, catalogNotes, heldForNotes, offeredOf, readHeldModels } = await import("../src/held-models.mjs");
  assert.equal(catalogAdapterOf("openai"), "openai-chatgpt");
  assert.equal(catalogAdapterOf("anthropic"), null);
  const held = [{ provider: "openai", kind: "subscription" }, { provider: "anthropic", kind: "subscription" }, { provider: "openrouter", kind: "key" }];
  const offered = offeredOf(held);
  assert.deepEqual(Object.keys(offered), ["openai"], "a Claude sign-in and a key list no catalog");
  assert.ok(offered.openai.includes("openai/gpt-5.6-luna") && !offered.openai.includes("openai/gpt-5.4-mini"));
  assert.deepEqual(heldModelsView({ inventory: { rows: [{ provider: "openai", status: "managed" }] } }).roles.cheap, ["openai/gpt-6-luna"], "setup's suggestion is one it offers");
  // The lines: a model it does not offer, said once; a candidate passed over; an offered one, a key's and an unbound provider's, nothing.
  const lines = catalogNotes(["openai/gpt-5.4-mini", "openai/gpt-5.4-mini", "openai/gpt-5.6-luna", "openrouter/openai/gpt-5.4-mini", "anthropic/claude-haiku-5-5"], { held, candidates: ["openai/gpt-5.5"] });
  assert.equal(lines.length, 2, JSON.stringify(lines));
  assert.match(lines[0], /^openai\/gpt-5\.4-mini is not offered by the ChatGPT sign-in openai is bound to on this console's host \(its Codex catalog\): there, a job or resident naming it is refused \(auth-model-not-offered\)\. It offers openai\/gpt-.* and openai\/gpt-[^ ]+\.$/);
  assert.match(lines[1], /^openai\/gpt-5\.5 is not offered by .*: there, a role passes it over for its next candidate\./);
  assert.deepEqual(catalogNotes(["openai/gpt-5.4-mini"], { held: [{ provider: "openai", kind: "key" }] }), [], "a key reaches the whole openai catalog");
  // What this host holds, from its inventory; an inventory that cannot be read holds nothing, so no line.
  assert.deepEqual(heldForNotes({ readInventory: () => ({ rows: [{ provider: "openai", status: "managed" }] }) }), [{ provider: "openai", kind: "subscription" }]);
  assert.deepEqual(heldForNotes({ readInventory: () => { throw new Error("EACCES"); } }), []);
  // dispatch_models' read carries the offered list for a ChatGPT sign-in, and none without one.
  const fs = { readFileSync: () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); } };
  const read = readHeldModels({ deploymentDir: "/d", paths: {}, fs, readInventory: () => ({ rows: [{ provider: "openai", status: "managed" }] }) });
  assert.ok(read.offered.openai.includes("openai/gpt-6.2-sol"));
  assert.equal(Object.hasOwn(readHeldModels({ deploymentDir: "/d", paths: {}, fs, readInventory: () => ({ rows: [{ provider: "openai", status: "configured", present: true }] }) }), "offered"), false);
});

test("a Google AI Ultra sign-in: the plan's five models offered, setup's suggestions from them, and a preview's line in its own words (#1397)", async () => {
  const { catalogAdapterOf, catalogNotes, offeredOf } = await import("../src/held-models.mjs");
  assert.equal(catalogAdapterOf("google-ai-ultra"), "google-ai-ultra");
  const held = [{ provider: "google-ai-ultra", kind: "subscription" }];
  assert.deepEqual(offeredOf(held), { "google-ai-ultra": ["google-ai-ultra/gemini-3.5-flash-lite", "google-ai-ultra/gemini-4-carbon", "google-ai-ultra/gemini-4-hydrogen", "google-ai-ultra/gemini-4-neon", "google-ai-ultra/gemini-helium"] });
  const view = heldModelsView({ inventory: { rows: [{ provider: "google-ai-ultra", status: "managed" }] } });
  assert.deepEqual([view.roles.strong, view.roles.cheap], [["google-ai-ultra/gemini-4-hydrogen"], ["google-ai-ultra/gemini-3.5-flash-lite"]]);
  const lines = catalogNotes(["google-ai-ultra/gemini-2.5-pro", "google-ai-ultra/gemini-4-neon"], { held });
  assert.equal(lines.length, 1, JSON.stringify(lines));
  assert.match(lines[0], /^google-ai-ultra\/gemini-2\.5-pro is not offered by the Google AI Ultra sign-in google-ai-ultra is bound to on this console's host \(the plan's models\): there, a job or resident naming it is refused \(auth-model-not-offered\)\. It offers google-ai-ultra\/gemini-3\.5-flash-lite, .* and google-ai-ultra\/gemini-helium\.$/);
  assert.doesNotMatch(lines[0], /ChatGPT|Codex/);
});
