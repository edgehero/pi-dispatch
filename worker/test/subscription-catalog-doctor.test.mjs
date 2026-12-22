// Issue #1252: doctor names each model a ChatGPT sign-in does not offer, where it is named, and what the sign-in offers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { subscriptionCatalogChecks } from "../src/subscription-catalog-doctor.mjs";

const chatgpt = { id: "chatgpt-main", provider: "openai", adapter: "openai-chatgpt", active: true };
const deployment = { provider: "openai", model: "gpt-5.6-luna" };

test("a trigger's model, a plain role's model and a resident's model the sign-in does not offer fail; a candidate and a pool's warn (#1252)", () => {
	const checks = subscriptionCatalogChecks({
		connections: [chatgpt, { id: "claude", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.6", active: true }],
		deployment,
		runs: [
			{ label: "trigger 2 (label \"fix\")", model: "gpt-5.4-mini", models: ["openai/gpt-5.4-mini", "anthropic/claude-haiku-5-5"] },
			{ label: "trigger 3 (cron \"docs\")", model: "role:strong" },
			{ label: "trigger 4 (cron \"pool\")", modelSelection: { candidates: ["openai/gpt-5.1", "openai/gpt-6-luna"] } },
		],
		modelRoles: { default: { strong: { candidates: ["openai/gpt-5.5", "openai/gpt-6.2-sol"] }, cheap: "openai/gpt-5.4-nano" }, web: { cheap: { candidates: ["openai/gpt-5.5"] } } },
		residents: { "fleet-chat": { models: [{ ref: "openai/gpt-5.4-mini", decision: false }] }, desk: { models: ["anthropic/claude-sonnet-5-5"] } },
	});
	const byRef = Object.fromEntries(checks.map((c) => [c.label.split(" ")[0], c]));
	assert.deepEqual(Object.keys(byRef).sort(), ["openai/gpt-5.1", "openai/gpt-5.4-mini", "openai/gpt-5.4-nano", "openai/gpt-5.5"], JSON.stringify(checks));
	const mini = byRef["openai/gpt-5.4-mini"];
	assert.deepEqual([mini.ok, mini.warn], [false, undefined]);
	assert.match(mini.label, /every job whose model or allowed list holds it \(a role's model joins the allowed list of each job in its scope\), and every resident that names it, is refused auth-model-not-offered before it starts \(named by trigger 2 \(label "fix"\), resident fleet-chat\)$/);
	assert.match(mini.fix, /^name a model the sign-in offers \(openai\/gpt-[^)]*openai\/gpt-6\.2-sol[^)]*\), or bind openai to an API key instead/);
	assert.deepEqual([byRef["openai/gpt-5.4-nano"].ok, byRef["openai/gpt-5.4-nano"].warn], [false, undefined], "a plain role's model stops every job in its scope");
	assert.match(byRef["openai/gpt-5.5"].label, /the pickup passes it over for the role's next candidate on this host \(named by model role strong, model role cheap \(project web\)\)$/);
	assert.equal(byRef["openai/gpt-5.5"].warn, true);
	assert.match(byRef["openai/gpt-5.1"].label, /the random pool passes it over for another of its candidates \(named by trigger 4 \(cron "pool"\) \(its random pool\)\)$/);
	assert.ok(!checks.some((c) => c.label.includes("anthropic")), "a Claude sign-in is not judged");
});

test("a model a trigger names that is also a role's candidate is still a failure, naming the trigger (#1252)", () => {
	const [line] = subscriptionCatalogChecks({ connections: [chatgpt], deployment, runs: [{ label: "trigger 1 (label \"fix\")", provider: "openai", model: "gpt-5.4-mini" }], modelRoles: { default: { cheap: { candidates: ["openai/gpt-5.4-mini", "openai/gpt-6-luna"] } } } });
	assert.deepEqual([line.ok, line.warn], [false, undefined]);
	assert.match(line.label, /is refused auth-model-not-offered before it starts \(named by trigger 1 \(label "fix"\), model role cheap\)$/);
});

test("all offered is one ✓; no ChatGPT binding, an unbound connection or nothing named says nothing; places past four are counted (#1252)", () => {
	assert.deepEqual(subscriptionCatalogChecks({ connections: [chatgpt], deployment }), [{ ok: true, label: "every model named for openai is one ChatGPT connection chatgpt-main offers (its Codex catalog)" }]);
	assert.deepEqual(subscriptionCatalogChecks({ connections: [{ ...chatgpt, active: false }], runs: [{ label: "x", provider: "openai", model: "gpt-5.4-mini" }] }), []);
	assert.deepEqual(subscriptionCatalogChecks({ connections: null, runs: [{ label: "x", provider: "openai", model: "gpt-5.4-mini" }] }), []);
	assert.deepEqual(subscriptionCatalogChecks({ connections: [chatgpt], deployment: { provider: "anthropic", model: "claude-haiku-5-5" } }), []);
	assert.match(subscriptionCatalogChecks({ connections: [chatgpt], deployment, envList: ["openai/gpt-5.5"] })[0].label, /named by PI_ALLOWED_MODELS\)$/);
	const many = subscriptionCatalogChecks({ connections: [{ ...chatgpt, id: "bad id!" }], deployment, runs: Array.from({ length: 6 }, (_, i) => ({ label: `trigger ${i + 1}`, model: "gpt-5.4-mini" })) });
	assert.match(many[0].label, /^openai\/gpt-5\.4-mini is not offered by ChatGPT connection CONNECTION,.*\(named by trigger 1, trigger 2, trigger 3, trigger 4 and 2 more\)$/);
});

test("a Google AI Ultra sign-in is named as itself, with the plan's models, never as a ChatGPT one (#1397)", async () => {
	const { SUBSCRIPTION_CATALOGS, SUBSCRIPTION_CATALOG_WORDS } = await import("../src/subscription-catalog.mjs");
	assert.deepEqual(Object.keys(SUBSCRIPTION_CATALOG_WORDS).sort(), Object.keys(SUBSCRIPTION_CATALOGS).sort(), "one entry of words per catalog adapter");
	const ultra = { id: "ultra-main", provider: "google-ai-ultra", adapter: "google-ai-ultra", active: true };
	const checks = subscriptionCatalogChecks({ connections: [ultra], runs: [{ label: "trigger 1 (label \"plan\")", provider: "google-ai-ultra", model: "gemini-2.5-pro" }], residents: { desk: { models: ["google-ai-ultra/gemini-4-neon"] } } });
	assert.equal(checks.length, 1, JSON.stringify(checks));
	assert.equal(checks[0].ok, false);
	assert.match(checks[0].label, /^google-ai-ultra\/gemini-2\.5-pro is not offered by Google AI Ultra connection ultra-main, which this host binds google-ai-ultra to \(the plan's models\): every job/);
	assert.match(checks[0].fix, /^name a model the sign-in offers \(google-ai-ultra\/gemini-3\.5-flash-lite, google-ai-ultra\/gemini-4-carbon, google-ai-ultra\/gemini-4-hydrogen, google-ai-ultra\/gemini-4-neon and google-ai-ultra\/gemini-helium\)/);
	assert.doesNotMatch(JSON.stringify(checks), /ChatGPT|Codex/);
	const offered = subscriptionCatalogChecks({ connections: [ultra], runs: [{ label: "t", provider: "google-ai-ultra", model: "gemini-4-hydrogen" }] });
	assert.deepEqual(offered, [{ ok: true, label: "every model named for google-ai-ultra is one Google AI Ultra connection ultra-main offers (the plan's models)" }]);
});
