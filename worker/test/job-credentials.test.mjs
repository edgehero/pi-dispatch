import { test } from "node:test";
import assert from "node:assert/strict";
import { jobCredentials } from "../src/job-credentials.mjs";
import { jobProviders } from "../src/job-providers.mjs";
import { KEYLESS_ENV_NAME } from "../src/reserved-env.mjs";

const job = { provider: "anthropic", model: "claude-opus-4-5", auxiliaryModels: ["groq/x"], models: ["anthropic/claude-opus-4-5", "openai/gpt-5.5", "mistral/y"] };

test("every provider a job may call is named once, its own first", () => {
	assert.deepEqual(jobProviders(job), ["anthropic", "groq", "openai", "mistral"]);
	assert.deepEqual(jobProviders({}), []);
	assert.deepEqual(jobProviders({ provider: "openai", models: [null, "nope", 3] }), ["openai"]);
});

test("what a container was handed is said in words and names: a relay's token, a key, a lease, or nothing for a model it cannot call", () => {
	const env = { ANTHROPIC_API_KEY: "pdr_token", GROQ_API_KEY: "gsk-secret-value", OPENAI_API_KEY: "sk-secret-value", PORTAL_TOKEN: "portal-value", NPM_TOKEN: "npm-value", EMPTY: "" };
	const said = jobCredentials({ env, job, relayed: ["anthropic"], subscriptionAuth: [{ provider: "openai" }], secrets: { PORTAL_TOKEN: "portal-value" }, forwardEnv: ["NPM_TOKEN", "EMPTY", "ABSENT", "PORTAL_TOKEN"], forge: "gh", mcpGrants: [{ server: "sentry", token: "mcp-value" }] });
	assert.deepEqual(said, { model: [{ provider: "anthropic", held: "relay" }, { provider: "groq", held: "key" }, { provider: "openai", held: "lease" }], forge: "gh", mcp: ["sentry"], secrets: ["PORTAL_TOKEN"], forwarded: ["NPM_TOKEN"] });
	for (const value of [...Object.values(env).filter(Boolean), "mcp-value"]) assert.ok(!JSON.stringify(said).includes(value), "no value");
});

test("a key the relay took is not named as a secret or a forwarded variable, since the job never held it", () => {
	const said = jobCredentials({ env: { ANTHROPIC_API_KEY: "pdr_token" }, job: { provider: "anthropic", model: "m" }, relayed: ["anthropic"], secrets: { ANTHROPIC_API_KEY: "sk-ant" }, forwardEnv: ["ANTHROPIC_API_KEY"] });
	assert.deepEqual(said, { model: [{ provider: "anthropic", held: "relay" }], secrets: [], forwarded: [] });
	const kept = jobCredentials({ env: { ANTHROPIC_API_KEY: "sk-ant" }, job: { provider: "anthropic", model: "m" }, secrets: { ANTHROPIC_API_KEY: "sk-ant" } });
	assert.deepEqual(kept, { model: [{ provider: "anthropic", held: "key" }], secrets: ["ANTHROPIC_API_KEY"], forwarded: [] });
});

test("an endpoint that takes no key is keyless, and a word that is no source of a forge token is left out", () => {
	assert.deepEqual(jobCredentials({ env: { [KEYLESS_ENV_NAME]: "1" }, job: { provider: "local-llm", model: "m" }, forge: "ghs_a_token" }), { model: [{ provider: "local-llm", held: "keyless" }], secrets: [], forwarded: [] });
});
