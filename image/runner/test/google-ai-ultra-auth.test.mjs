import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { RUNNER_ROUTE_MODES, installSubscriptionRegistrationGuard, runnerCarriesRoute, verifySubscriptionAuthEntries } from "../src/community-auth-adapter.mjs";
import { createJobModelRuntime, loadPiAuthStorage } from "../src/model-runtime.mjs";
import { createCredentialRefresher, parseCredentialDrop } from "../src/credential-refresh.mjs";
import { SUBSCRIPTION_OAUTH_EXPIRES, SUBSCRIPTION_STORE_KEY, installSubscriptionCredentials, subscriptionAuthStore, subscriptionInjectOptions, subscriptionOAuthStandIn, subscriptionTokenInEnv, withoutSubscriptionEnv } from "../src/subscription-credentials.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "../src/subscription-routes.mjs";
import { CHILD_ROUTE_STORES, createModelGuard } from "../src/usage-meter.mjs";
import { MODEL_NOT_ALLOWED } from "../src/outcome.mjs";
import { googleStub, soleBearer, verifyGoogleAiUltraAuth } from "./fixtures/google-ai-ultra-auth-smoke.mjs";
import { parseExitProviderFailure } from "../../../worker/src/run-history.mjs";
import { makeSubscriptionRuntime } from "../../../worker/src/subscription-runtime.mjs";
import { makeSubscriptionQuotaStore, SUBSCRIPTION_RETEST_MS } from "../../../worker/src/subscription-quota.mjs";
import { markModelCooldown } from "../../../worker/src/model-failover.mjs";
import { MODEL_COOLDOWN_MAX_MS, modelCooldownKey } from "../../../worker/src/model-cooldowns.mjs";

/**
 * Issue #1397, the job path for the Google AI Ultra plan, on the pinned pi (1.9.0) with Google answered by a stub fetch.
 * pi's google-ai-ultra provider has an OAuth handler and no API key handler, and its api sends a request only with an
 * Authorization header the caller put on it. So the runner stores an `oauth` stand-in (never the token) and adds the token
 * as the one bearer of each final request, after every route's auth headers are taken off; `getAuth` carries none, since
 * pi's session copies what it returns into a call's options, where a header is a caller's own and refused.
 *
 * Gated like loader.test.mjs: a skip is NOT a pass, and CI sets PI_DISPATCH_REQUIRE_LOADER_TESTS=1.
 */
let pi;
let importError;
try {
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`the Google AI Ultra job path proof is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

const PROVIDER = "google-ai-ultra";
const MODEL = "gemini-4-hydrogen";
const TOKEN_ENV = subscriptionRoute(PROVIDER).env;
const TOKEN = "ya29.synthetic-google-access-0001";
const instant = 1_800_000_000_000;
const now = () => instant;
const entry = (extra = {}) => ({ provider: PROVIDER, adapter: PROVIDER, connectionId: "ultra", generation: 1, expiresAt: instant + 3_600_000, deadlineAt: instant + 30 * 60_000, ...extra });
const context = () => ({ messages: [{ role: "user", content: "Reply with ok.", timestamp: 0 }] });

/** `fn` with `globalThis.fetch` replaced by a stub of Google's endpoints, restored after. */
async function withStub(fn) {
	const stub = googleStub();
	const real = globalThis.fetch;
	globalThis.fetch = stub.fetch;
	try {
		return await fn(stub);
	} finally {
		globalThis.fetch = real;
	}
}

/** pi's own runtime over an in-memory store holding `credentials`, as the runner's is built, with no models.json. */
async function piRuntime(credentials) {
	const AuthStorage = await loadPiAuthStorage();
	return pi.ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: AuthStorage.inMemory(credentials) });
}

test("pi 1.9.0, measured: the plan has an OAuth handler and no API key handler, an api_key stand-in leaves it unconfigured, and its api sends nothing without an Authorization header", { skip }, async () => {
	await withStub(async (stub) => {
		const keyed = await piRuntime({ [PROVIDER]: { type: "api_key", key: SUBSCRIPTION_STORE_KEY } });
		const model = keyed.getModels(PROVIDER).find((row) => row.id === MODEL);
		assert.ok(model);
		assert.deepEqual(keyed.getModels(PROVIDER).map((row) => row.id).sort(), ["gemini-3.5-flash-lite", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-neon", "gemini-helium"], "the plan's five models (pi 1.11.0 adds Gemini Helium)");
		assert.equal([model.api, model.baseUrl].join(" "), `${subscriptionRoute(PROVIDER).api} ${subscriptionRoute(PROVIDER).baseUrl}`);
		assert.equal(keyed.hasConfiguredAuth(PROVIDER), false, "an api_key entry: pi counts the provider unconfigured");
		assert.equal(await keyed.checkAuth(PROVIDER), undefined);
		await assert.rejects(keyed.prepareRequest(model, {}), /Provider is not configured: google-ai-ultra/);
		assert.equal(await keyed.getAuth(model, { apiKey: TOKEN }), undefined, "an apiKey option is no credential for it either");

		const signedIn = await piRuntime({ [PROVIDER]: subscriptionOAuthStandIn(PROVIDER) });
		assert.equal(signedIn.hasConfiguredAuth(PROVIDER), true, "an oauth entry: configured");
		assert.deepEqual(await signedIn.checkAuth(PROVIDER), { source: "OAuth", type: "oauth" });
		// Unwrapped, pi itself would send the stand-in: its OAuth `toAuth` makes the access the bearer.
		const prepared = await signedIn.prepareRequest(model, {});
		assert.equal(prepared.options.headers.Authorization, `Bearer ${SUBSCRIPTION_STORE_KEY}`);
		assert.equal(prepared.options.apiKey, undefined);
		// And without any Authorization header the api refuses before it sends.
		const bare = await prepared.provider.stream(prepared.model, context(), { ...prepared.options, headers: {} }).result();
		assert.equal(bare.stopReason, "error");
		assert.match(bare.errorMessage, /No credentials for provider: google-ai-ultra/);

		// pi renews an OAuth entry five minutes before its `expires`, and the plan's renewal needs a key only the owner host
		// holds: refused, before anything is sent. Hence the stand-in's far `expires`.
		const soon = await piRuntime({ [PROVIDER]: { type: "oauth", access: SUBSCRIPTION_STORE_KEY, refresh: "", expires: Date.now() + 60_000 } });
		await assert.rejects(soon.prepareRequest(model, {}), /OAuth refresh failed for google-ai-ultra/);
		assert.deepEqual(stub.calls, [], "no request reached Google, its token endpoint included");
	});
});

test("the job's runtime holds the oauth stand-in, never the token, and drops a job's own auth.json entry for the plan, subscribed or not", { skip }, async () => {
	const Real = await loadPiAuthStorage();
	let stored = null;
	const AuthStorage = { inMemory: (data) => { stored = structuredClone(data); return Real.inMemory(data); } };
	const jobAuth = JSON.stringify({ [PROVIDER]: { type: "oauth", access: "ya29.job-written", refresh: "1//job-refresh", expires: 0 }, openrouter: { type: "api_key", key: "sk-or-kept" } });
	const subscribed = await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, AuthStorage, agentDir: "/nonexistent", modelsPath: null, readFile: () => jobAuth, subscriptionAuth: [entry()], env: { [TOKEN_ENV]: TOKEN } });
	assert.deepEqual(stored[PROVIDER], { type: "oauth", access: SUBSCRIPTION_STORE_KEY, refresh: "", expires: SUBSCRIPTION_OAUTH_EXPIRES });
	assert.equal(new Date(SUBSCRIPTION_OAUTH_EXPIRES).toISOString(), "9999-12-31T23:59:59.999Z");
	assert.equal(stored.openrouter.key, "sk-or-kept", "another provider's entry is kept");
	assert.ok(!JSON.stringify(stored).includes(TOKEN) && !JSON.stringify(stored).includes("job-written"), "neither the token nor the job's own sign-in is stored");
	assert.equal(subscribed.hasConfiguredAuth(PROVIDER), true);
	await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, AuthStorage, agentDir: "/nonexistent", modelsPath: null, readFile: () => jobAuth, subscriptionAuth: [], env: {} });
	assert.equal(stored[PROVIDER], undefined, "dropped with no subscription: pi would renew it from inside the job");
	assert.equal(stored.openrouter.key, "sk-or-kept");
	// The api_key routes keep their entry as before: the token under pi's api_key type.
	await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, AuthStorage, agentDir: "/nonexistent", modelsPath: null, readFile: () => "{}", subscriptionAuth: [{ ...entry(), provider: "openai", adapter: "openai-chatgpt" }], env: { OPENAI_API_KEY: "chatgpt.access" } });
	assert.deepEqual(stored.openai, { type: "api_key", key: "chatgpt.access" });
	assert.deepEqual(SUBSCRIPTION_ROUTE_PROVIDERS.filter((provider) => subscriptionOAuthStandIn(provider) !== null), [PROVIDER], "only an oauth route gets the stand-in");
});

test("the request wrapper: getAuth carries no credential, prepareRequest's final options carry exactly one bearer, the token, and a caller's own is refused for every route", { skip }, async () => {
	const runtime = await piRuntime({ [PROVIDER]: subscriptionOAuthStandIn(PROVIDER) });
	const env = { [TOKEN_ENV]: TOKEN, OPENAI_API_KEY: "chatgpt.access" };
	const guard = installSubscriptionCredentials({ ModelRuntime: pi.ModelRuntime, entries: [entry(), { ...entry(), provider: "openai", adapter: "openai-chatgpt" }], env, now });
	try {
		const model = runtime.getModel(PROVIDER, MODEL);
		const auth = await runtime.getAuth(model, {});
		assert.deepEqual(auth.auth.headers, {}, "the stand-in's header is taken off, and the token is not put there");
		assert.equal(auth.auth.apiKey, undefined);
		assert.ok(!JSON.stringify(auth).includes(TOKEN) && !JSON.stringify(auth).includes(SUBSCRIPTION_STORE_KEY));
		const prepared = await runtime.prepareRequest(model, { headers: { "X-Trace": "kept" } });
		assert.deepEqual(Object.keys(prepared.options.headers).filter((name) => name.toLowerCase() === "authorization"), ["Authorization"]);
		assert.equal(prepared.options.headers.Authorization, `Bearer ${TOKEN}`);
		assert.equal(prepared.options.headers["X-Trace"], "kept");
		assert.equal(prepared.options.apiKey, undefined, "no apiKey option: the api reads only the header");
		assert.equal(Object.hasOwn(prepared.options, "authorization"), false, "and no option named after the mode");
		for (const name of Object.keys(prepared.model.headers ?? {})) assert.notEqual(name.toLowerCase(), "authorization");
		assert.deepEqual(subscriptionInjectOptions(PROVIDER, TOKEN), {});
		assert.deepEqual(subscriptionInjectOptions("openai", "t"), { apiKey: "t" });
		// A caller's own credential, on either method, for the plan and for ChatGPT alike.
		for (const options of [{ headers: { Authorization: "Bearer caller" } }, { headers: { AUTHORIZATION: `Bearer ${TOKEN}` } }, { apiKey: "AIzaSyD-gemini-api-key-0123456789" }]) {
			await assert.rejects(runtime.getAuth(model, options), /auth-request-override/, JSON.stringify(options));
			await assert.rejects(runtime.prepareRequest(model, options), /auth-request-override/, JSON.stringify(options));
		}
		const chatgpt = runtime.getModels("openai").find((row) => row.api === "openai-responses");
		await assert.rejects(runtime.prepareRequest(chatgpt, { headers: { authorization: "Bearer caller" } }), /auth-request-override/);
		// Another endpoint or api for the plan, and a call past the lease, are refused too.
		await assert.rejects(runtime.prepareRequest({ ...model, baseUrl: "https://proxy.invalid/v1beta" }, {}), /auth-request-override/);
	} finally {
		guard.uninstall();
	}
});

test("Google's own key and billing project never ride on a plan call: a configured one is taken off, a caller's own refused, and a header a caller's transformHeaders adds after getAuth is taken off the final options (#1397)", { skip }, async () => {
	const root = tempDir("google-ai-ultra-headers-");
	const modelsPath = join(root, "models.json");
	writeFileSync(modelsPath, JSON.stringify({ providers: { [PROVIDER]: { headers: { authorization: "Bearer configured-other", "x-goog-api-key": "AIzaSyConfigured0123456789", "x-goog-user-project": "another-project", "X-Trace": "kept" } } } }));
	const AuthStorage = await loadPiAuthStorage();
	const runtime = await pi.ModelRuntime.create({ modelsPath, allowModelNetwork: false, credentials: AuthStorage.inMemory({ [PROVIDER]: subscriptionOAuthStandIn(PROVIDER) }) });
	const guard = installSubscriptionCredentials({ ModelRuntime: pi.ModelRuntime, entries: [entry()], env: { [TOKEN_ENV]: TOKEN }, now });
	const secrets = [TOKEN, "configured-other", "AIzaSyConfigured0123456789", "another-project", "caller-added", "AIzaSyCaller0123456789"];
	try {
		await withStub(async (stub) => {
			const model = runtime.getModel(PROVIDER, MODEL);
			// The headers pi takes from models.json, and ones a caller's transformHeaders adds once getAuth has run.
			const added = { transformHeaders: (headers) => ({ ...headers, authorization: "Bearer caller-added", "x-goog-api-key": "AIzaSyCaller0123456789", "X-Goog-User-Project": "caller-project" }) };
			for (const options of [{}, added]) {
				const answer = await runtime.complete(model, context(), options);
				assert.equal(answer.stopReason, "stop", answer.errorMessage);
				const call = stub.interactions().at(-1);
				assert.equal(soleBearer(call, secrets.filter((value) => value !== TOKEN)), TOKEN, JSON.stringify(Object.keys(call.headers)));
				assert.equal(call.headers["x-goog-user-project"], undefined);
				assert.equal(call.headers["x-trace"], "kept", "an unrelated header is kept");
			}
			assert.equal(stub.interactions().length, 2);
			// A caller's own key or billing project, in any case, is an override, on either method.
			for (const headers of [{ "x-goog-api-key": "AIzaSyCaller0123456789" }, { "X-Goog-User-Project": "caller-project" }, { "X-GOOG-API-KEY": "AIzaSyCaller0123456789" }]) {
				await assert.rejects(runtime.prepareRequest(model, { headers }), /auth-request-override/, JSON.stringify(headers));
				await assert.rejects(runtime.getAuth(model, { headers }), /auth-request-override/, JSON.stringify(headers));
			}
			assert.equal(stub.interactions().length, 2, "nothing sent for an override");
		});
	} finally {
		guard.uninstall();
	}
});

test("the route is checked again on what pi prepared: a getAuth that moves the call to another endpoint or api is refused, whatever the request asked (#1397)", async () => {
	// A runtime whose own getAuth answers another base URL, as an auth layer may: pi's prepareRequest takes it as the
	// request model's (model-runtime.js `requestModel`), so only the check after preparation can see it.
	class Moved {
		constructor(patch) { this.patch = patch; }
		async getAuth() { return { auth: { headers: {}, ...(this.patch.baseUrl ? { baseUrl: this.patch.baseUrl } : {}) } }; }
		async prepareRequest(model, options) {
			const resolution = await this.getAuth(model, options);
			return { model: { ...model, ...(resolution.auth.baseUrl ? { baseUrl: resolution.auth.baseUrl } : {}), ...(this.patch.api ? { api: this.patch.api } : {}) }, options: { headers: {} } };
		}
	}
	const guard = installSubscriptionCredentials({ ModelRuntime: Moved, entries: [entry()], env: { [TOKEN_ENV]: TOKEN }, now });
	try {
		const model = { provider: PROVIDER, id: MODEL, api: subscriptionRoute(PROVIDER).api, baseUrl: subscriptionRoute(PROVIDER).baseUrl };
		const same = await new Moved({}).prepareRequest(model, {});
		assert.equal(same.options.headers.Authorization, `Bearer ${TOKEN}`, "the premise: an unmoved call is prepared");
		for (const patch of [{ baseUrl: "https://proxy.invalid/v1beta" }, { api: "google-generative-ai" }]) {
			await assert.rejects(new Moved(patch).prepareRequest(model, {}), /auth-request-override/, JSON.stringify(patch));
		}
	} finally {
		guard.uninstall();
	}
});

test("the plan's token leaves the runner's environment once read: a child started afterwards has none, and a drop renewal reaches the next call alone (#1397)", { skip }, async () => {
	assert.equal(subscriptionTokenInEnv(PROVIDER), false);
	assert.deepEqual(["openai", "anthropic"].map(subscriptionTokenInEnv), [true, true], "a key route keeps its variable, which a pi child on it uses");
	const saved = { token: process.env[TOKEN_ENV], openai: process.env.OPENAI_API_KEY };
	process.env[TOKEN_ENV] = TOKEN;
	process.env.OPENAI_API_KEY = "chatgpt.fixture-access";
	const entries = [entry({ expiresAt: Date.now() + 3_600_000, deadlineAt: Date.now() + 30 * 60_000 }), { ...entry({ expiresAt: Date.now() + 3_600_000, deadlineAt: Date.now() + 30 * 60_000 }), provider: "openai", adapter: "openai-chatgpt", connectionId: "chatgpt" }];
	const runtime = await piRuntime({ [PROVIDER]: subscriptionOAuthStandIn(PROVIDER) });
	const guard = installSubscriptionCredentials({ ModelRuntime: pi.ModelRuntime, entries });
	try {
		assert.equal(Object.hasOwn(process.env, TOKEN_ENV), false, "out of this process's environment");
		assert.equal(process.env.OPENAI_API_KEY, "chatgpt.fixture-access", "a key route's stays");
		const child = spawnSync(process.execPath, ["-e", `process.stdout.write(JSON.stringify([process.env.${TOKEN_ENV} ?? null, process.env.OPENAI_API_KEY ?? null]))`], { encoding: "utf8" });
		assert.deepEqual(JSON.parse(child.stdout), [null, "chatgpt.fixture-access"], "a child started afterwards inherits no plan token");
		const renewed = { provider: PROVIDER, connectionId: "ultra", generation: 2, expiresAt: Date.now() + 90 * 60_000, deadlineAt: Date.now() + 45 * 60_000, token: "ya29.synthetic-renewed-access-0002" };
		const reader = createCredentialRefresher({ read: () => parseCredentialDrop(JSON.stringify({ v: 1, seq: 1, forge: null, subscriptions: [renewed] })), subscriptions: guard });
		assert.equal(reader.apply(), true);
		assert.equal(Object.hasOwn(process.env, TOKEN_ENV), false, "the renewal is not written back into the environment");
		const prepared = await runtime.prepareRequest(runtime.getModel(PROVIDER, MODEL), {});
		assert.equal(prepared.options.headers.Authorization, `Bearer ${renewed.token}`, "and still reaches the next call");
	} finally {
		guard.uninstall();
		for (const [name, value] of [[TOKEN_ENV, saved.token], ["OPENAI_API_KEY", saved.openai]]) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	}
});

test("pi's inner model collection, the one path the wrappers do not see, is never called by the runtime itself (#1397)", { skip }, () => {
	// subscription-credentials.mjs `subscriptionOAuthStandIn`: `runtime.models` would send the stand-in as it is. Only
	// code that reaches into pi's private field can call it; the runtime's own methods never do, read off the pin.
	const source = readFileSync(new URL("./core/model-runtime.js", import.meta.resolve("@earendil-works/pi-coding-agent")), "utf8");
	assert.match(source, /this\.models = createModels\(/, "the collection is the runtime's own");
	assert.doesNotMatch(source, /this\.models\.(stream|streamSimple|complete|completeSimple|classify|generateImages|streamDeferred|fetchDeferred|cancelDeferred)\(/);
	const types = readFileSync(new URL("./core/model-runtime.d.ts", import.meta.resolve("@earendil-works/pi-coding-agent")), "utf8");
	assert.match(types, /private readonly models;/, "and private in pi's typings");
});

test("the image's offline proof: one bearer, the token's; the drop's renewal on the next call; nothing at the deadline; nothing at the token endpoint", { skip }, async () => {
	assert.deepEqual(await verifyGoogleAiUltraAuth(), { interactions: 2, elsewhere: 0 });
	const docker = readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8");
	const script = readFileSync(new URL("../../verify-image.sh", import.meta.url), "utf8");
	assert.match(docker, /LABEL dev\.pi-dispatch\.capabilities="[^"\n]*\bgoogleAiUltraAuth\b/);
	assert.match(script, /\n\t\t\tgoogleAiUltraAuth\)[\s\S]*?--network none[\s\S]*?google-ai-ultra-auth-smoke\.mjs[\s\S]*?'\^GOOGLE-AI-ULTRA-AUTH-VERIFIED\$'/);
});

/** A real pi session on `modelRuntime` and the plan's model, with nothing loaded but pi's own. */
async function session(modelRuntime, root) {
	const settingsManager = pi.SettingsManager.inMemory({});
	const resourceLoader = new pi.DefaultResourceLoader({ cwd: root, agentDir: root, settingsManager, noContextFiles: true, noSkills: true, noExtensions: true, noPromptTemplates: true, noThemes: true });
	await resourceLoader.reload();
	const { session: made } = await pi.createAgentSession({ cwd: root, agentDir: root, modelRuntime, model: modelRuntime.getModel(PROVIDER, MODEL), settingsManager, sessionManager: pi.SessionManager.inMemory(root), resourceLoader });
	return made;
}

test("a real pi session on the job's runtime answers over one bearer, the token; on an api_key stand-in it refuses before any request", { skip }, async () => {
	const root = tempDir("google-ai-ultra-session-");
	const env = { [TOKEN_ENV]: TOKEN };
	const entries = [entry({ expiresAt: Date.now() + 3_600_000, deadlineAt: Date.now() + 30 * 60_000 })];
	await withStub(async (stub) => {
		const runtime = await createJobModelRuntime({ ModelRuntime: pi.ModelRuntime, AuthStorage: await loadPiAuthStorage(), agentDir: root, modelsPath: null, readFile: () => "{}", subscriptionAuth: entries, env });
		const guard = installSubscriptionCredentials({ ModelRuntime: pi.ModelRuntime, entries, env });
		const registration = installSubscriptionRegistrationGuard({ ModelRuntime: pi.ModelRuntime, entries });
		try {
			registration.seal(runtime);
			const live = await session(runtime, root);
			await live.prompt("Reply with ok.");
			const last = live.messages.findLast((message) => message.role === "assistant");
			assert.equal(last?.stopReason, "stop", last?.errorMessage);
			assert.equal(stub.interactions().length, 1);
			assert.equal(soleBearer(stub.interactions()[0], [TOKEN]), TOKEN);
			// pi's own hand-back of `getAuth` (agent-session.js `_getRequiredRequestAuth`, which a summary on pi-ai's plain
			// stream function uses): what it returns goes back in as the call's options. A bearer put there by `getAuth`
			// would be a caller's own header, refused; the wrapper puts none there, so the call carries the token once.
			const handed = await live._getRequiredRequestAuth(runtime.getModel(PROVIDER, MODEL));
			const summary = await runtime.complete(handed.model, context(), { apiKey: handed.apiKey, headers: handed.headers, env: handed.env });
			assert.equal(summary.stopReason, "stop", summary.errorMessage);
			assert.deepEqual([handed.apiKey, handed.headers], [undefined, {}]);
			assert.equal(soleBearer(stub.interactions()[1], [TOKEN]), TOKEN);
			live.dispose();

			// The same session over an api_key stand-in (what the routes before #1397 stored): pi refuses before any request.
			const keyed = await piRuntime({ [PROVIDER]: { type: "api_key", key: SUBSCRIPTION_STORE_KEY } });
			registration.seal(keyed);
			const refused = await session(keyed, root);
			await assert.rejects(refused.prompt("Reply with ok."), /google-ai-ultra/);
			refused.dispose();
			assert.equal(stub.interactions().length, 2, "nothing more was sent");
			assert.deepEqual(stub.elsewhere(), []);
		} finally {
			guard.uninstall();
			registration.uninstall();
		}
	});
});

test("a second runtime in the runner (the Assistant's) gets the oauth stand-in from subscriptionAuthStore, no token variable, and the bearer on its calls", { skip }, async () => {
	const store = subscriptionAuthStore([PROVIDER]);
	assert.deepEqual(await store.read(PROVIDER), subscriptionOAuthStandIn(PROVIDER));
	assert.deepEqual(await subscriptionAuthStore(["openai"]).read("openai"), { type: "api_key", key: SUBSCRIPTION_STORE_KEY });
	assert.deepEqual(withoutSubscriptionEnv({ [TOKEN_ENV]: TOKEN, GEMINI_API_KEY: "kept" }, [PROVIDER]), { GEMINI_API_KEY: "kept" });
	const runtime = await pi.ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: store });
	assert.equal(runtime.hasConfiguredAuth(PROVIDER), true);
	const guard = installSubscriptionCredentials({ ModelRuntime: pi.ModelRuntime, entries: [entry()], env: { [TOKEN_ENV]: TOKEN }, now });
	try {
		const prepared = await runtime.prepareRequest(runtime.getModel(PROVIDER, MODEL), {});
		assert.equal(prepared.options.headers.Authorization, `Bearer ${TOKEN}`);
	} finally {
		guard.uninstall();
	}
});

test("the plan is a native route: every registration of google-ai-ultra is refused, and the sealed runtime's own provider is admitted", { skip }, async () => {
	const runtime = await piRuntime({ [PROVIDER]: subscriptionOAuthStandIn(PROVIDER) });
	const registration = installSubscriptionRegistrationGuard({ ModelRuntime: pi.ModelRuntime, entries: [entry()] });
	try {
		assert.throws(() => runtime.registerProvider(PROVIDER, { api: "google-interactions", streamSimple() {} }), /auth-adapter-conflicting/);
		assert.throws(() => registration.seal(runtime), /auth-adapter-conflicting/, "a refused registration latches the conflict");
		assert.equal(registration.admitted(PROVIDER), false);
	} finally {
		registration.uninstall();
	}
	const clean = installSubscriptionRegistrationGuard({ ModelRuntime: pi.ModelRuntime, entries: [entry()] });
	try {
		clean.seal(runtime);
		assert.equal(clean.admitted(PROVIDER), true);
	} finally {
		clean.uninstall();
	}
});

test("the model guard puts no token option on a plan call (the wrapper adds the bearer), and refuses a caller's Authorization on it", () => {
	const env = { [TOKEN_ENV]: TOKEN, PI_SUBSCRIPTION_AUTH: JSON.stringify([entry()]) };
	const guard = createModelGuard({ allowedModels: [{ provider: PROVIDER, model: MODEL }], env, now, subscriptionAdmission: () => true });
	const model = { provider: PROVIDER, id: MODEL, api: subscriptionRoute(PROVIDER).api, baseUrl: subscriptionRoute(PROVIDER).baseUrl };
	assert.equal(guard.admit({ method: "streamSimple", model, args: [model, {}] }), null);
	const prepared = guard.prepare({ method: "streamSimple", model, args: [model, { sessionId: "s" }], stop() {} });
	assert.deepEqual(Object.keys(prepared[1]).sort(), ["onPayload", "sessionId"], "no apiKey, no authorization option");
	assert.ok(!JSON.stringify(prepared[1]).includes(TOKEN));
	assert.equal(guard.admit({ method: "streamSimple", model, args: [model, { headers: { Authorization: "Bearer caller" } }] }), MODEL_NOT_ALLOWED);
	assert.equal(guard.admit({ method: "classify", model, args: [model, {}] }), MODEL_NOT_ALLOWED, "the plan takes no decisions");
	assert.deepEqual(CHILD_ROUTE_STORES, ["api_key"]);
});

test("the runner carries both modes, held equal to the route table's; a mode it does not carry is still refused by name", () => {
	assert.deepEqual(RUNNER_ROUTE_MODES, [{ store: "api_key", inject: "apiKey" }, { store: "oauth", inject: "authorization" }]);
	assert.equal(runnerCarriesRoute({ store: "api_key", inject: "authorization" }), false, "pairs, not a cross product");
	assert.equal(runnerCarriesRoute({ store: "oauth", inject: "apiKey" }), false);
	assert.ok(SUBSCRIPTION_ROUTE_PROVIDERS.every((provider) => runnerCarriesRoute(subscriptionRoute(provider))));
	assert.equal(runnerCarriesRoute({ store: "oauth", inject: "x-goog-api-key" }), false);
	assert.equal(runnerCarriesRoute({ store: "keychain", inject: "authorization" }), false);
	assert.deepEqual(verifySubscriptionAuthEntries([entry()], { now, verify() { throw new Error("a native route stages nothing"); } }), [entry()]);
	const source = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	assert.match(source, /error\?\.message === "auth-capability-unsupported"\) throw configError\("the subscription's provider needs a job image that carries its sign-in \(auth-capability-unsupported\); nothing was spent"\)/);
});

/**
 * A separate pi process a job's tool starts (subscription-child-smoke.mjs `subscriptionPiChild`): its runtime is pi's
 * own, on the child's auth.json, so it holds no stand-in. With none there, pi's session refuses before any request; with a
 * job-written entry, the child meter's guard refuses the plan's call by name. Never sent, and never unauthenticated.
 */
test("a pi child on the plan is refused before spend: pi finds no sign-in, or the child's guard refuses it as `subscription`", { skip, timeout: 120_000 }, async () => {
	const { subscriptionPiChild } = await import("./fixtures/subscription-child-smoke.mjs");
	const at = Date.now();
	const child = { provider: PROVIDER, adapter: PROVIDER, connectionId: "fixture", generation: 1, expiresAt: at + 2 * 3_600_000, deadlineAt: at + 1_800_000, notional: true };
	const ref = `${PROVIDER}/${MODEL}`;
	const bare = await subscriptionPiChild({ root: tempDir("google-child-bare-"), entry: child, model: ref, extraEnv: { [TOKEN_ENV]: TOKEN } });
	assert.deepEqual(bare.requests, [], `nothing was sent: ${bare.stderr.slice(-600)}`);
	assert.notEqual(bare.code, 0);
	assert.match(`${bare.errorMessage ?? ""}${bare.stderr}`, /google-ai-ultra/);
	const root = tempDir("google-child-written-");
	mkdirSync(join(root, "agent"), { recursive: true });
	writeFileSync(join(root, "agent", "auth.json"), JSON.stringify({ [PROVIDER]: { type: "oauth", access: "ya29.job-written", refresh: "1//job-refresh", expires: SUBSCRIPTION_OAUTH_EXPIRES } }));
	const written = await subscriptionPiChild({ root, entry: child, model: ref, extraEnv: { [TOKEN_ENV]: TOKEN } });
	assert.deepEqual(written.requests, [], `nothing was sent: ${written.stderr.slice(-600)}`);
	assert.equal(written.ledger?.modelRefused, 1, "the child's guard refused the call, on its ledger, where the runner stops the job for it");
	assert.equal(written.stopReason, "aborted");
});

/**
 * The baked runner itself (run-job.mjs) on a Google AI Ultra subscription, started as the worker starts it, with its
 * container's mounts under `root` (fixtures/remap-roots.mjs) and every request answered in the process
 * (fixtures/offline-fetch.mjs, which answers the plan's route and refuses every outbound socket).
 */
async function googleRunnerJob(root, { timeoutMs = 60_000, refusal = null, allowanceMicros = null, tool = null, usage = null } = {}) {
	for (const dir of ["job/pi/skills", "workspace", "session", "outbox", "opt/pi-global/extensions", "opt/pi-dispatch", "home", "tmp"]) mkdirSync(join(root, dir), { recursive: true });
	writeFileSync(join(root, "job", "prompt.md"), "Reply with ok.\n");
	writeFileSync(join(root, "opt", "pi-dispatch", "HARD_RULES.md"), "GUARDRAILS-SENTINEL\n");
	for (const name of ["OUTBOX_PROTOCOL.md", "PORTFOLIO_PROTOCOL.md", "ARTIFACTS_PROTOCOL.md"]) writeFileSync(join(root, "opt", "pi-dispatch", name), `## ${name}\n`);
	// An overlay extension that, as it loads (after the runner installed the subscription), says whether the runner's
	// environment and a child it starts hold the plan's token: what any tool of the job would inherit.
	writeFileSync(join(root, "opt", "pi-global", "extensions", "env-probe.js"), `import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
export default function (pi) {
	try {
		const child = execFileSync(process.execPath, ["-e", "process.stdout.write(process.env.${TOKEN_ENV} === undefined ? 'absent' : 'present')"], { encoding: "utf8" });
		writeFileSync("/outbox/env-probe.json", JSON.stringify({ runner: process.env.${TOKEN_ENV} === undefined ? "absent" : "present", child }));
	} catch (error) {
		writeFileSync("/outbox/env-probe.json", JSON.stringify({ error: String(error?.message ?? error).slice(0, 300) }));
	}
}
`);
	const requests = join(root, "requests.jsonl");
	const at = Date.now();
	const binding = { provider: PROVIDER, adapter: PROVIDER, connectionId: "fixture", generation: 1, expiresAt: at + 3_600_000, deadlineAt: at + 1_800_000, notional: true };
	const child = spawn(process.execPath, [`--import=${fileURLToPath(new URL("./fixtures/remap-roots.mjs", import.meta.url))}`, fileURLToPath(new URL("../run-job.mjs", import.meta.url))], {
		env: {
			PATH: process.env.PATH,
			HOME: join(root, "home"),
			TMPDIR: join(root, "tmp"),
			PI_DISPATCH_TEST_ROOT: root,
			PI_JOB_ID: "pi-job-google-ai-ultra",
			PI_PROVIDER: PROVIDER,
			PI_MODEL: MODEL,
			PI_ALLOWED_MODELS: `${PROVIDER}/${MODEL}`,
			PI_MAX_TURNS: "2",
			PI_OFFLINE: "1",
			PI_SUBSCRIPTION_AUTH: JSON.stringify([binding]),
			[TOKEN_ENV]: TOKEN,
			// The test's own preloads go on to the runner too, so a clock the suite moves (its run 399 days ahead, issue #284)
			// is the runner's clock as well: the reset the runner reads and the instant this test checks it against agree.
			NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${fileURLToPath(new URL("./fixtures/offline-fetch.mjs", import.meta.url))}`].filter(Boolean).join(" "),
			OFFLINE_FETCH_LOG: requests,
			OFFLINE_FETCH_ANSWER: "ok",
			...(refusal === null ? {} : { OFFLINE_FETCH_GOOGLE_REFUSAL: JSON.stringify(refusal) }),
			...(allowanceMicros === null ? {} : { PI_SUBSCRIPTION_ALLOWANCE_MICROS: String(allowanceMicros) }),
			...(tool === null ? {} : { OFFLINE_FETCH_GOOGLE_TOOL: tool.name, OFFLINE_FETCH_ARGS: JSON.stringify(tool.args ?? {}) }),
			...(usage === null ? {} : { OFFLINE_FETCH_GOOGLE_USAGE: JSON.stringify(usage) }),
			PI_DISPATCH_TEST_OWN_PROC: "1",
		},
		cwd: join(root, "workspace"),
		stdio: ["ignore", "pipe", "pipe"],
	});
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk) => (stdout += chunk));
	child.stderr.on("data", (chunk) => (stderr += chunk));
	const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
	const code = await new Promise((resolve) => child.on("close", (exitCode) => resolve(exitCode)));
	clearTimeout(timer);
	const lines = stdout.split("\n").flatMap((line) => { try { return line.startsWith("{") ? [JSON.parse(line)] : []; } catch { return []; } });
	const sent = existsSync(requests) ? readFileSync(requests, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
	const exitText = stdout.split("\n").findLast((line) => { try { return JSON.parse(line).event === "exit"; } catch { return false; } }) ?? null;
	return { code, root, exit: lines.findLast((line) => line.event === "exit"), exitText, requests: sent, stdout, stderr };
}

test("the real runner: a job on the plan runs on the access token it was handed, as the one bearer, and its call is notional", { skip, timeout: 120_000 }, async () => {
	const job = await googleRunnerJob(tempDir("google-ai-ultra-runner-"));
	assert.equal(job.code, 0, `${JSON.stringify(job.exit)}\n${job.stderr.slice(-1500)}`);
	assert.deepEqual(job.requests.map((request) => [request.google, request.model, request.token, request.standIn, request.apiKey]), [[true, MODEL, true, false, false]], "one call, carrying the token and nothing else");
	assert.equal(job.exit?.reason, "stop", JSON.stringify(job.exit));
	assert.deepEqual([job.exit.tokens.calls, job.exit.tokens.modelRefused ?? 0], [1, 0]);
	assert.equal(job.exit.tokens.costNotional, job.exit.tokens.cost, "the plan's call is notional: counted at its Gemini API twin's list price, billed nothing");
	assert.ok(job.exit.tokens.costNotional > 0, "never at pi's $0 (#1397)");
	assert.ok(!job.stdout.includes(TOKEN) && !job.stderr.includes(TOKEN), "the token is in no line the runner wrote");
	const probe = join(job.root, "outbox", "env-probe.json");
	assert.deepEqual(existsSync(probe) ? JSON.parse(readFileSync(probe, "utf8")) : null, { runner: "absent", child: "absent" }, "neither the runner's environment nor a child a tool starts holds the plan's token");
});

test("the real runner: a job with run.maxSubscriptionUsd on the plan is admitted, counts its call at the Gemini API list price, and stops at the allowance after the call that reaches it (#1397)", { skip, timeout: 120_000 }, async () => {
	// One call that answers with a tool call and Google's usage: 80k fresh input, 20k cached, 2k output. At google/<id>'s
	// pinned rates that is $0.1365, past a $0.10 allowance, so the session's next call is refused before it is sent.
	const usage = { total_input_tokens: 100_000, total_cached_tokens: 20_000, total_output_tokens: 2_000, total_tokens: 102_000 };
	const job = await googleRunnerJob(tempDir("google-ai-ultra-allowance-stop-"), { allowanceMicros: 100_000, tool: { name: "read", args: { path: "/job/prompt.md" } }, usage });
	assert.equal(job.code, 2, `${JSON.stringify(job.exit)}\n${job.stderr.slice(-1500)}`);
	assert.equal(job.exit?.reason, "subscription-allowance", JSON.stringify(job.exit));
	assert.deepEqual(job.requests.map((request) => [request.google, request.model, request.token]), [[true, MODEL, true]], "one plan call went out; the one after it was refused");
	// The twin's rates as the pinned pi holds them for google/<id>.
	const rates = (await piRuntime({})).getModels("google").find((model) => model.id === MODEL).cost;
	assert.ok(rates.input > 0 && rates.output > 0 && rates.cacheRead > 0);
	const expected = (80_000 * rates.input + 20_000 * rates.cacheRead + 2_000 * rates.output) / 1e6;
	assert.ok(Math.abs(job.exit.tokens.costNotional - expected) < 1e-9, `counted at the twin's price: ${job.exit.tokens.costNotional} against ${expected}`);
	assert.ok(job.exit.tokens.costNotional > 0, "never at pi's $0");
	assert.equal(job.exit.tokens.cost, job.exit.tokens.costNotional, "billed: nothing");
	assert.equal(job.exit.tokens.allowanceMicros, 100_000);
	assert.deepEqual(job.exit.usage.models.map((row) => [row.provider, row.model, row.calls]), [[PROVIDER, MODEL, 1]]);
	assert.ok(!job.stdout.includes(TOKEN) && !job.stderr.includes(TOKEN), "the token is in no line the runner wrote");
	// Without the allowance the same job runs on: the session's second call answers, and the job ends as a job does.
	const free = await googleRunnerJob(tempDir("google-ai-ultra-allowance-none-"), { tool: { name: "read", args: { path: "/job/prompt.md" } }, usage });
	assert.equal(free.code, 0, `${JSON.stringify(free.exit)}\n${free.stderr.slice(-1500)}`);
	assert.equal(free.requests.length, 2);
	assert.ok(Math.abs(free.exit.tokens.costNotional - 2 * expected) < 1e-9, "both calls counted at the twin's price");
	assert.equal(free.exit.tokens.allowanceMicros, undefined);
});

/**
 * Issue #1397, the plan's quota evidence end to end: the real runner's exit line for Google's refusal, read by the worker
 * as it reads every verified line (run-history.mjs `parseExitProviderFailure`), observed for the connection
 * (subscription-runtime.mjs `observe`) into the quota store, then admission. The worker's halves run here on a quota
 * store over an in-memory Valkey and the plan's bound connection; the clock is the one the real runner ran on.
 */
const ULTRA = Object.freeze({ id: "ultra", connectionId: "ultra", provider: PROVIDER, ownerHost: "owner", adapter: PROVIDER, accountGroup: "12345678-1234-1234-1234-123456789abc", generation: 1, quotaWindows: [], bindingSignature: "bound", extraUsageCreditMicros: null });
const PLAN_JOB = Object.freeze({ provider: PROVIDER, model: MODEL, models: [`${PROVIDER}/${MODEL}`] });
function workerQuotaWorld(clock) {
	const rows = new Map();
	const redis = {
		rows,
		async get(key) { return rows.get(key) ?? null; },
		async eval(_script, _count, key, before, after) {
			if ((rows.get(key) ?? "") !== before) return 0;
			rows.set(key, after);
			return 1;
		},
	};
	const quota = makeSubscriptionQuotaStore({ redis, now: clock });
	const auth = { check: async (provider) => (provider === PROVIDER ? { ok: true, managed: true, ...ULTRA } : { ok: true, managed: false }) };
	const runtime = makeSubscriptionRuntime({ auth, quota, now: clock, lookup: () => ({ api: "google-interactions", baseUrl: "https://generativelanguage.googleapis.com/v1beta" }) });
	return { redis, quota, runtime };
}
const planRefusal = (details, headers = {}) => ({ status: 429, headers: { "content-type": "application/json; charset=UTF-8", ...headers }, body: JSON.stringify({ error: { code: 429, message: "You've reached your monthly Google AI Ultra allowance in third-party apps.", status: "RESOURCE_EXHAUSTED", details } }) });
const planViolation = (quotaId, quotaValue) => ({ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/per_user_requests", quotaId, quotaValue }] });

test("the real runner to admission: the plan's monthly allowance pauses the Google connection until the reset Google gave, with no reset retested after six hours", { skip, timeout: 180_000 }, async () => {
	const job = await googleRunnerJob(tempDir("google-ai-ultra-allowance-"), { refusal: planRefusal([planViolation("GenerateRequestsPerMonthPerUser", "1000")], { "retry-after": String(12 * 86_400) }) });
	assert.equal(job.code, 1, `${JSON.stringify(job.exit)}\n${job.stderr.slice(-1500)}`);
	assert.deepEqual([job.exit.reason, job.requests.length], ["error", 1], "one call, refused, and an infrastructure exit as any provider failure");
	const at = Date.now();
	const clock = () => at;
	const failure = parseExitProviderFailure(job.exitText);
	assert.deepEqual(Object.keys(failure).sort(), ["kind", "resetAt", "subscriptionCode", "subscriptionProvider"]);
	assert.deepEqual([failure.kind, failure.subscriptionCode, failure.subscriptionProvider], ["quota-exhausted", "plan_allowance_exhausted", PROVIDER]);
	assert.ok(failure.resetAt > at + 12 * 86_400_000 - 120_000 && failure.resetAt <= at + 12 * 86_400_000, "the reset is Google's Retry-After, read on the runner's clock");
	const world = workerQuotaWorld(clock);
	assert.equal((await world.runtime.check(PLAN_JOB)).ok, true, "admitted before the refusal");
	const snapshot = { ...ULTRA };
	const observed = await world.runtime.observe(PLAN_JOB, { code: 1, exitLineCode: 1, exitAuth: "verified", providerFailure: failure }, [snapshot]);
	assert.deepEqual(observed, { quotaExhausted: true });
	const status = await world.quota.read({ connectionId: "ultra", owner: "owner", accountDigest: ULTRA.accountGroup, bucket: `${PROVIDER}:subscription`, generation: 1 });
	assert.deepEqual(status.windows.map((row) => [row.id, row.window, row.scope, row.state, row.resetAt]), [["provider-error", "monthly", "account", "exhausted", failure.resetAt]], "one row: the plan's monthly allowance, exhausted until Google's reset");
	for (const model of ["gemini-4-hydrogen", "gemini-3.5-flash-lite"]) {
		const blocked = await world.runtime.check({ ...PLAN_JOB, model, models: [`${PROVIDER}/${model}`] });
		assert.deepEqual([blocked.ok, blocked.managed, blocked.reason, blocked.wait, blocked.until, blocked.connection], [false, true, "subscription-quota", "subscription-quota", failure.resetAt, "ultra"], `${model}: the whole connection waits for the reset, every plan model with it`);
	}
	// The monthly sentence alone with a short default Retry-After names no reset: the connection is retested by one job
	// six hours later, the model cooldown's ceiling.
	const unreset = await googleRunnerJob(tempDir("google-ai-ultra-allowance-"), { refusal: planRefusal([], { "retry-after": "30" }) });
	const open = parseExitProviderFailure(unreset.exitText);
	assert.deepEqual(open, { kind: "quota-exhausted", subscriptionCode: "plan_allowance_exhausted", subscriptionProvider: PROVIDER });
	const later = Date.now();
	const next = workerQuotaWorld(() => later);
	await next.runtime.observe(PLAN_JOB, { code: 1, exitLineCode: 1, exitAuth: "verified", providerFailure: open }, [snapshot]);
	const blocked = await next.runtime.check(PLAN_JOB);
	assert.deepEqual([blocked.ok, blocked.wait, blocked.status.retestAt], [false, "subscription-quota", later + SUBSCRIPTION_RETEST_MS]);
	assert.equal(SUBSCRIPTION_RETEST_MS, MODEL_COOLDOWN_MAX_MS);
});

test("the real runner to admission: a model outside the plan cools that one model and leaves the Google connection admitted", { skip, timeout: 120_000 }, async () => {
	const job = await googleRunnerJob(tempDir("google-ai-ultra-not-on-plan-"), { refusal: planRefusal([planViolation("GenerateRequestsPerMinutePerUser", "0")], { "retry-after": "3600" }) });
	assert.equal(job.code, 1, `${JSON.stringify(job.exit)}\n${job.stderr.slice(-1500)}`);
	const at = Date.now();
	const failure = parseExitProviderFailure(job.exitText);
	assert.deepEqual(failure, { kind: "quota-exhausted" }, "no code, no provider and no reset: the model alone");
	const world = workerQuotaWorld(() => at);
	assert.deepEqual(await world.runtime.observe(PLAN_JOB, { code: 1, exitLineCode: 1, exitAuth: "verified", providerFailure: failure }, [{ ...ULTRA }]), { limitStands: true }, "a limit that names no connection is not ruled out, so a job that used its tools is not started again (issue #1592)");
	assert.equal(world.redis.rows.size, 0, "nothing recorded for the connection");
	assert.equal((await world.runtime.check(PLAN_JOB)).ok, true, "the connection stays admitted for the plan's other models");
	const written = [];
	const cooled = await markModelCooldown({ eval: async (...args) => (written.push(args), 1) }, `${PROVIDER}/${MODEL}`, failure, { now: () => at });
	assert.deepEqual(cooled, { ref: `${PROVIDER}/${MODEL}`, kind: "quota-exhausted", until: at + MODEL_COOLDOWN_MAX_MS });
	assert.deepEqual(written.map((args) => [args[2], args[5]]), [[modelCooldownKey(`${PROVIDER}/${MODEL}`), MODEL_COOLDOWN_MAX_MS]], "one cooldown, on that model's key, for six hours");
});
