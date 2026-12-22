import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { configError } from "../src/config.mjs";
import { RESIDENT_MODELS_CONTAINER_PATH, makeResidentModelStart, residentModelAdmission, residentModelDials, residentModelEndpointIds, residentModelsJson, residentModelsPath, resolveResidentModelKeys, writeResidentModelsFile } from "../src/resident-models.mjs";
import { RESIDENT_MOUNTS } from "../src/resident-container.mjs";
import { RESIDENT_REFUSAL_REASONS } from "../src/residents.mjs";

// A model-side resident's models at each start (issue #1136): admission against the catalog and the overlay (Radius's
// pi-decision refused as unknown, drex max admitted priced on input only), the provider keys resolved again at every
// start through the decision models' key path, and the per-resident models.json copy without apiKey.

const DREX = "openrouter/nace-ai/drex-max-v2";
const SONNET = "anthropic/claude-sonnet-5-5";
const entry = (models, over = {}) => ({ name: "triage", models, secrets: null, secretsProfile: null, ...over });
const admit = (models, readOverlay = () => null) => residentModelAdmission(entry(models), { readOverlay });

test("admission: drex max is admitted as a classifier priced on input only, with no session model; a chat model beside it is the session model (#1136)", () => {
	assert.deepEqual(admit([DREX]), { ok: true, sessionModel: null }, "a classifier-only entry has no session model");
	assert.deepEqual(admit([DREX, SONNET]), { ok: true, sessionModel: { provider: "anthropic", model: "claude-sonnet-5-5" } });
	assert.deepEqual(admit([SONNET, DREX]).sessionModel, { provider: "anthropic", model: "claude-sonnet-5-5" }, "the first listed chat model");
});

test("admission: Radius's pi-decision models are unpriced, a name the catalog lists none of unknown; a Radius chat model is unpriced; an image model is neither (#1136, #1204)", () => {
	// pi 1.8.0 lists Radius's decision models in its catalog (pi-decision), so they are known now and refused as unpriced:
	// their cost comes from Radius's server.
	for (const ref of ["radius/clef", "radius/jev"]) assert.deepEqual(admit([ref]), { refused: "model-unpriced" }, ref);
	assert.deepEqual(admit(["radius/pi-decision"]), { refused: "model-unknown" });
	assert.deepEqual(admit([DREX, "radius/decision-small"]), { refused: "model-unknown" }, "one unknown model refuses the entry");
	assert.deepEqual(admit(["radius/deepseek-v4.1-flash"]), { refused: "model-unpriced" }, "pi-messages: its cost comes from Radius's server");
	assert.deepEqual(admit(["radius/balanced"]), { refused: "model-unknown" }, "pi 1.9.1 retired the virtual model; never silently substitute its replacement");
	assert.deepEqual(admit(["openrouter/black-forest-labs/flux.2-pro"]), { refused: "model-unpriced" }, "an image call is refused under any cap");
	assert.deepEqual(admit(["anthropic/claude-fable-5"]), { refused: "model-fallback-unlisted" }, "its server-side fallbacks are not listed");
	assert.deepEqual(admit(["anthropic/no-such-model"]), { refused: "model-unknown" });
});

test("admission: the overlay's own models and overrides are judged as the job path judges them; an overlay pi would not load, or one read in a moment that may clear, refuses (#1136)", () => {
	const overlay = { providers: { lab: { baseUrl: "http://llm.lab.internal/v1", api: "openai-completions", apiKey: "$LAB_KEY", compat: { maxTokensField: "max_tokens" }, models: [{ id: "small", cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32000, maxTokens: 4096 }] } } };
	assert.deepEqual(admit(["lab/small"], () => overlay), { ok: true, sessionModel: { provider: "lab", model: "small" } });
	const unbounded = { ...overlay.providers.lab };
	delete unbounded.compat;
	assert.deepEqual(admit(["lab/small"], () => ({ providers: { lab: unbounded } })), { refused: "model-unpriced" }, "a priced model on its own server whose output the bound cannot hold, as for a job");
	// A decision model's override is its own map since pi 1.11.0 (classifierModelOverrides); pi applies modelOverrides to
	// chat models alone (as it did before), so an output price set there changes nothing pi runs.
	const pricedOutput = { providers: { openrouter: { classifierModelOverrides: { "nace-ai/drex-max-v2": { cost: { output: 1 } } } } } };
	assert.deepEqual(admit([DREX], () => pricedOutput), { refused: "model-unpriced" }, "a classifier whose output is priced is outside the input-only rule");
	const chatMap = { providers: { openrouter: { modelOverrides: { "nace-ai/drex-max-v2": { cost: { output: 1 } } } } } };
	assert.deepEqual(admit([DREX], () => chatMap), { ok: true, sessionModel: null }, "modelOverrides is not a decision model's");
	assert.deepEqual(admit([DREX], () => { throw configError("overlay models.json is not JSON: x"); }), { refused: "model-unknown" });
	assert.deepEqual(admit([DREX], () => { throw Object.assign(new Error("busy"), { code: "EAGAIN" }); }), { refused: "model-overlay-unreadable" });
	for (const reason of ["model-unknown", "model-unpriced", "model-fallback-unlisted", "model-overlay-unreadable"]) assert.ok(RESIDENT_REFUSAL_REASONS.includes(reason), reason);
});

/** Six OpenRouter decision models of the pinned pi 1.7.0 catalog, each a classifier priced on input only (issue #1163). */
const POOL = ["openrouter/nace-ai/drex-max-v2", "openrouter/typesafe/jev-1.14", "openrouter/perplexity/pplx-decider-v1.2", "openrouter/upstage/solar-decide", "openrouter/google/gemini-decision-1", "openrouter/baseten/bison-1"];
const OR_SONNET = "openrouter/anthropic/claude-sonnet-5.5";

test("a decision pool: six OpenRouter decision models are admitted, each held to the classifier rule, with no session model; five and one chat model make the chat model the session model (#1163)", () => {
	assert.deepEqual(admit(POOL), { ok: true, sessionModel: null });
	assert.deepEqual(admit([...POOL.slice(0, 5), OR_SONNET]), { ok: true, sessionModel: { provider: "openrouter", model: "anthropic/claude-sonnet-5.5" } });
	assert.deepEqual(admit([OR_SONNET, ...POOL.slice(0, 5)]).sessionModel, { provider: "openrouter", model: "anthropic/claude-sonnet-5.5" }, "wherever it is listed");
	// Every member is judged: one whose output an override prices leaves the input-only rule, and refuses the pool.
	const priced = { providers: { openrouter: { classifierModelOverrides: { "baseten/bison-1": { cost: { output: 1 } } } } } };
	assert.deepEqual(admit(POOL, () => priced), { refused: "model-unpriced" });
	// A free model and a moving alias are classifiers of the catalog too, admitted like any other.
	assert.deepEqual(admit(["openrouter/perplexity/pplx-decider-v1.3:free", "openrouter/~perplexity/pplx-decider-latest"]), { ok: true, sessionModel: null });
	// Radius's decision models are still refused, inside a pool as alone.
	assert.deepEqual(admit([...POOL.slice(0, 5), "radius/pi-decision"]), { refused: "model-unknown" });
});

test("a decision model the pinned catalog does not list is refused; since pi 1.11.0 one the overlay declares as a decision model is one, held to the classifier rule, and an untyped entry on a decision api loses its provider (#1163, #1563)", () => {
	const later = "openrouter/acme/decider-2";
	assert.deepEqual(admit([later]), { refused: "model-unknown" }, "not in the pinned catalog: waits for a pi bump or an overlay entry");
	const cost = { input: 0.05, output: 0, cacheRead: 0, cacheWrite: 0 };
	// pi 1.11.0 reads `"type": "classifier"`: the entry is a decision model, classified through pi-ai's typesafe-system-one,
	// and the resident holds it to the rule a catalog one meets, so it is no session model.
	// A decision entry takes no other model's address: a new id names its own baseUrl (or the provider's).
	const declared = { providers: { openrouter: { models: [{ type: "classifier", id: "acme/decider-2", api: "typesafe-system-one", baseUrl: "https://openrouter.ai/api/v1", cost, contextWindow: 65536 }] } } };
	const { baseUrl: _baseUrl, ...noAddress } = declared.providers.openrouter.models[0];
	assert.deepEqual(admit([later], () => ({ providers: { openrouter: { models: [noAddress] } } })), { refused: "model-unknown" }, "with no baseUrl pi refuses the entry, and drops the provider's");
	assert.deepEqual(admit([...POOL.slice(0, 5), later], () => declared), { ok: true, sessionModel: null });
	assert.deepEqual(admit([...POOL.slice(0, 5), later, OR_SONNET], () => declared).sessionModel, { provider: "openrouter", model: "anthropic/claude-sonnet-5.5" });
	// Held to that rule like any other: its output priced (by its own cost or its classifierModelOverrides entry), or an api
	// the runner's bound does not price (Radius's pi-decision), refuses it as unpriced.
	const outputPriced = { providers: { openrouter: { models: [{ ...declared.providers.openrouter.models[0], cost: { ...cost, output: 1 } }] } } };
	assert.deepEqual(admit([later], () => outputPriced), { refused: "model-unpriced" });
	const overridden = { providers: { openrouter: { ...declared.providers.openrouter, classifierModelOverrides: { "acme/decider-2": { cost: { output: 1 } } } } } };
	assert.deepEqual(admit([later], () => overridden), { refused: "model-unpriced" });
	const radius = { providers: { openrouter: { models: [{ ...declared.providers.openrouter.models[0], api: "pi-decision" }] } } };
	assert.deepEqual(admit([later], () => radius), { refused: "model-unpriced" });
	// The entry before 1.11.0, no `type`: a chat model on a decision api, which pi 1.11.0 refuses ("is a classifier API"),
	// dropping the provider's whole entry, so every model of it is refused, the catalog's included.
	const untyped = { providers: { openrouter: { models: [{ id: "acme/decider-2", api: "typesafe-system-one", baseUrl: "https://openrouter.ai/api/v1", cost, contextWindow: 65536 }] } } };
	assert.deepEqual(admit([later], () => untyped), { refused: "model-unknown" });
	assert.deepEqual(admit([DREX], () => untyped), { refused: "model-unknown" }, "its provider's catalog models with it");
	// A decision entry with a chat model's id is a second model: the chat one stays the session model, the decision one is
	// held to the classifier rule beside it.
	const twin = { providers: { openrouter: { models: [{ type: "classifier", id: "anthropic/claude-sonnet-5.5", api: "typesafe-system-one", baseUrl: "https://openrouter.ai/api/v1", cost, contextWindow: 65536 }] } } };
	assert.deepEqual(admit([OR_SONNET], () => twin), { ok: true, sessionModel: { provider: "openrouter", model: "anthropic/claude-sonnet-5.5" } });
});

/** A resolver that answers the declared names with values that change at every call: the rotation. */
function resolver() {
	const asked = [];
	let calls = 0;
	const resolve = async (job, opts) => {
		asked.push({ job, opts });
		calls += 1;
		return { ok: true, secrets: Object.fromEntries(Object.keys(job.secrets).map((name) => [name, `sk-test-${name.toLowerCase()}-${calls}`])) };
	};
	return { asked, resolve };
}

test("keys: a declared key is resolved through the deployment's resolver at every call, the value its provider's credential exclusively; a provider with none takes the host's API key (#1136)", async () => {
	const { asked, resolve } = resolver();
	const e = entry([DREX, SONNET], { secrets: { OPENROUTER_API_KEY: "op://vault/openrouter" }, secretsProfile: "vault" });
	const hostEnv = { ANTHROPIC_API_KEY: "sk-test-host-anthropic", OPENROUTER_API_KEY: "sk-test-host-openrouter" };
	const first = await resolveResidentModelKeys({ entry: e, resolveSecrets: resolve, overlayProfiles: { vault: "/opt/resolve" }, hostEnv });
	assert.deepEqual(first, { ok: true, keys: { OPENROUTER_API_KEY: "sk-test-openrouter_api_key-1", ANTHROPIC_API_KEY: "sk-test-host-anthropic" }, names: ["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"] });
	assert.deepEqual(asked[0].job, { secrets: { OPENROUTER_API_KEY: "op://vault/openrouter" }, secretsProfile: "vault" }, "only the declared keys and the profile, no provider to reserve by");
	assert.deepEqual(asked[0].opts, { overlayProfiles: { vault: "/opt/resolve" } });
	const second = await resolveResidentModelKeys({ entry: e, resolveSecrets: resolve, hostEnv });
	assert.equal(second.keys.OPENROUTER_API_KEY, "sk-test-openrouter_api_key-2", "asked again, so a rotation reaches the next container");
	const none = await resolveResidentModelKeys({ entry: entry([SONNET]), resolveSecrets: () => assert.fail("nothing declared, nothing resolved"), hostEnv });
	assert.deepEqual(none.keys, { ANTHROPIC_API_KEY: "sk-test-host-anthropic" });
});

test("keys: a subscription login is never a resident's key; the resolver's answers and a missing credential are the closed refusals (#1136)", async () => {
	const oauthOnly = await resolveResidentModelKeys({ entry: entry([SONNET]), resolveSecrets: () => null, hostEnv: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat-test" } });
	assert.deepEqual(oauthOnly, { refused: "provider-unconfigured" });
	const declaredOauth = await resolveResidentModelKeys({ entry: entry([SONNET], { secrets: { ANTHROPIC_API_KEY: "op://x" } }), resolveSecrets: async () => ({ ok: true, secrets: { ANTHROPIC_API_KEY: "sk-ant-oat01-test" } }), hostEnv: {} });
	assert.deepEqual(declaredOauth, { refused: "provider-unconfigured" });
	assert.deepEqual(await resolveResidentModelKeys({ entry: entry([DREX]), resolveSecrets: () => null, hostEnv: {} }), { refused: "provider-unconfigured" });
	const declared = entry([DREX], { secrets: { OPENROUTER_API_KEY: "op://x" } });
	for (const [answer, reason] of [[{ profileUnknown: "vault" }, "secret-profile-unknown"], [{ ambiguous: "vault" }, "secret-profile-ambiguous"], [{ reserved: "OPENROUTER_API_KEY" }, "secret-name-reserved"], [{ unresolved: "OPENROUTER_API_KEY" }, "secret-unresolved"], [{ unreachable: "OPENROUTER_API_KEY" }, "secret-resolver-unreachable"], [{ ok: true, secrets: {} }, "secret-unresolved"]]) {
		assert.deepEqual(await resolveResidentModelKeys({ entry: declared, resolveSecrets: async () => answer, hostEnv: { OPENROUTER_API_KEY: "sk-test-host" } }), { refused: reason }, reason);
		assert.ok(RESIDENT_REFUSAL_REASONS.includes(reason), reason);
	}
	const logged = [];
	await resolveResidentModelKeys({ entry: entry([SONNET], { secrets: { ANTHROPIC_API_KEY: "op://a", OPENAI_API_KEY: "op://o" } }), resolveSecrets: resolver().resolve, hostEnv: {}, log: (event, fields) => logged.push([event, fields.names]) });
	assert.deepEqual(logged[0], ["declared_key_withheld", ["OPENAI_API_KEY"]], "a key no listed provider reads is withheld, by name");
});

test("the models.json copy: the listed models' providers only, their own definitions and overrides, no apiKey but a keyless endpoint's reference; none without an overlay entry (#1136)", () => {
	const overlay = {
		providers: {
			lab: { baseUrl: "http://llm.lab.internal/v1", api: "openai-completions", apiKey: "sk-literal-secret", headers: { "x-team": "ops" }, models: [{ id: "small" }, { id: "large" }] },
			anthropic: { baseUrl: "https://gateway.internal", apiKey: "$ANTHROPIC_API_KEY", modelOverrides: { "claude-sonnet-5-5": { maxTokens: 8000 }, "claude-opus-5": { maxTokens: 1 } } },
			free: { baseUrl: "http://free.internal/v1", api: "openai-completions", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "tiny" }] },
			other: { apiKey: "sk-other", models: [{ id: "x" }] },
		},
	};
	assert.deepEqual(residentModelsJson(entry(["lab/small", SONNET, "free/tiny"]), overlay), {
		providers: {
			lab: { baseUrl: "http://llm.lab.internal/v1", api: "openai-completions", headers: { "x-team": "ops" }, models: [{ id: "small" }] },
			anthropic: { baseUrl: "https://gateway.internal", modelOverrides: { "claude-sonnet-5-5": { maxTokens: 8000 } } },
			free: { baseUrl: "http://free.internal/v1", api: "openai-completions", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "tiny" }] },
		},
	});
	assert.equal(residentModelsJson(entry([DREX]), overlay), null, "no overlay entry for its provider");
	assert.equal(residentModelsJson(entry([DREX]), null), null);
	assert.equal(RESIDENT_MODELS_CONTAINER_PATH, RESIDENT_MOUNTS.models, "the runner's mount and this path are one");
});

test("the copy is written 0600 beside the resident's folders and rebuilt at each start; with nothing to copy an old one is removed (#1136)", () => {
	const dir = tempDir("resident-models-");
	const json = { providers: { lab: { models: [{ id: "small" }] } } };
	const path = writeResidentModelsFile({ residentsDir: dir, name: "triage", json });
	assert.equal(path, residentModelsPath(dir, "triage"));
	assert.equal(path, join(dir, "triage", "models.json"));
	assert.equal(fs.statSync(path).mode & 0o777, 0o600);
	assert.deepEqual(JSON.parse(fs.readFileSync(path, "utf8")), json);
	assert.equal(writeResidentModelsFile({ residentsDir: dir, name: "triage", json: null }), null);
	assert.equal(fs.existsSync(path), false);
});

test("the supervisor's model seam: admission, keys and the copy at each start; a keyless start resolves no key (#1136)", async () => {
	const dir = tempDir("resident-models-start-");
	const { asked, resolve } = resolver();
	const overlay = { providers: { openrouter: { baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-literal" } } };
	const start = makeResidentModelStart({ residentsDir: dir, readOverlay: () => overlay, resolveSecrets: resolve, hostEnv: {} });
	const e = entry([DREX], { secrets: { OPENROUTER_API_KEY: "op://x" } });
	const keyed = await start.prepare(e);
	assert.deepEqual([keyed.keys, keyed.names, keyed.sessionModel, keyed.modelsFile], [{ OPENROUTER_API_KEY: "sk-test-openrouter_api_key-1" }, ["OPENROUTER_API_KEY"], null, join(dir, "triage", "models.json")]);
	assert.ok(!fs.readFileSync(keyed.modelsFile, "utf8").includes("sk-literal"), "the copy holds no key");
	const keyless = await start.prepare(e, { keys: false });
	assert.deepEqual([keyless.keys, keyless.names], [{}, []]);
	assert.equal(asked.length, 1, "no resolver call for a keyless start");
	assert.deepEqual(await makeResidentModelStart({ residentsDir: dir, readOverlay: () => null, resolveSecrets: resolve, hostEnv: {} }).prepare(entry(["radius/pi-decision"])), { refused: "model-unknown" });
});

test("residentModelDials: each listed model's overlay baseUrl, its own before its provider's, with the model endpoint and the named private endpoint there (#1219)", () => {
	const overlay = { providers: { ollama: { baseUrl: "http://host.docker.internal:11434/v1", api: "openai-completions", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "qwen3:8b" }, { id: "big", baseUrl: "http://10.0.5.30:8000/v1" }] } } };
	const modelEndpoints = [{ id: "ollama", host: "host.docker.internal", port: 11434 }];
	const privateEndpoints = [{ id: "gpu", host: "10.0.5.30", port: 8000 }, { id: "other", host: "host.docker.internal", port: 11434 }];
	const entry = { models: ["ollama/qwen3:8b", "ollama/big", "anthropic/claude-sonnet-4-5"], privateEndpoints: ["gpu"] };
	const dials = residentModelDials(entry, { overlay, modelEndpoints, privateEndpoints });
	assert.deepEqual(dials, [
		{ ref: "ollama/qwen3:8b", host: "host.docker.internal", port: 11434, modelEndpoint: "ollama", privateEndpoint: null },
		{ ref: "ollama/big", host: "10.0.5.30", port: 8000, modelEndpoint: null, privateEndpoint: "gpu" },
	], "a built-in provider's model dials its own host on 443 and is left out; a private endpoint counts only when the entry names it");
	assert.deepEqual(residentModelEndpointIds(dials), ["ollama"]);
	assert.deepEqual(residentModelDials(entry, { overlay: null, modelEndpoints, privateEndpoints }), [], "no overlay, nothing dialled through it");
	assert.deepEqual(residentModelEndpointIds([{ modelEndpoint: "b" }, { modelEndpoint: "a" }, { modelEndpoint: "b" }, { modelEndpoint: null }]), ["a", "b"]);
});

test("resolveResidentModelKeys: a provider bound to a subscription resolves no key, and a key the entry declares for it is held back (#1218)", async () => {
	const logged = [];
	const entry = { name: "chat", models: ["anthropic/claude-sonnet-5-5", "openrouter/x/y"], secrets: { ANTHROPIC_API_KEY: "op://v/a" } };
	const resolveSecrets = async () => ({ ok: true, secrets: { ANTHROPIC_API_KEY: "sk-ant-api-declared" } });
	const got = await resolveResidentModelKeys({ entry, resolveSecrets, hostEnv: { OPENROUTER_API_KEY: "sk-or-host" }, bound: ["anthropic"], log: (event, f) => logged.push([event, f]) });
	assert.deepEqual(got, { ok: true, keys: { OPENROUTER_API_KEY: "sk-or-host" }, names: ["OPENROUTER_API_KEY"] });
	assert.ok(logged.some(([event, f]) => event === "declared_key_withheld" && f.why === "subscription-bound" && f.names.includes("ANTHROPIC_API_KEY")));
	assert.deepEqual(await resolveResidentModelKeys({ entry: { name: "chat", models: ["anthropic/claude-sonnet-5-5"] }, resolveSecrets, hostEnv: {}, bound: ["anthropic"] }), { ok: true, keys: {}, names: [] }, "a subscription-only session needs no key at all");
});

test("the per-resident copy narrows all three of pi 1.11.0's override maps to the listed models (#1563)", () => {
	const overlay = { providers: { openrouter: { baseUrl: "http://or.lab/v1", apiKey: "$OPENROUTER_API_KEY", modelOverrides: { a: { name: "A" }, b: { name: "B" } }, imageModelOverrides: { a: { name: "A" }, c: { name: "C" } }, classifierModelOverrides: { "nace-ai/drex-max-v2": { contextWindow: 10 }, other: { contextWindow: 5 } } } } };
	const copy = residentModelsJson(entry([DREX, "openrouter/a"]), overlay);
	assert.deepEqual(copy, { providers: { openrouter: { baseUrl: "http://or.lab/v1", modelOverrides: { a: { name: "A" } }, imageModelOverrides: { a: { name: "A" } }, classifierModelOverrides: { "nace-ai/drex-max-v2": { contextWindow: 10 } } } } });
});
