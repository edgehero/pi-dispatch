import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SUBSCRIPTION_ACCESS_MARGIN_MS, verifySubscriptionAuthEntries, validateSubscriptionRequest, installSubscriptionRegistrationGuard } from "../src/community-auth-adapter.mjs";
import { AUTH_RENEWABLE_MARGIN_MS } from "../../../worker/src/auth-connections.mjs";

const instant = 1_800_000_000_000;
const now = () => instant;
const openai = () => ({ provider: "openai", adapter: "openai-chatgpt", connectionId: "chatgpt", generation: 1, expiresAt: instant + 3600_000, deadlineAt: instant + 30 * 60_000 });
const anthropic = () => ({ ...openai(), provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", root: "/opt/pi-package", digest: "a".repeat(64) });

test("subscription metadata validates lifetime, provider ownership and exact adapter before extension loading", () => {
	let verified = 0;
	const entries = [openai(), anthropic()];
	assert.equal(verifySubscriptionAuthEntries(entries, { now, verify(args) { verified++; assert.equal(args.root, "/opt/pi-package"); assert.equal(args.digest, "a".repeat(64)); } }), entries);
	assert.equal(verified, 1);
	for (const adapter of ["pi-anthropic-oauth@0.3.6", "pi-anthropic-oauth@0.3.11", "@gotgenes/pi-anthropic-auth@3.4.3"]) {
		const rows = [{ ...anthropic(), adapter }];
		assert.equal(verifySubscriptionAuthEntries(rows, { now, verify() {} }), rows);
	}
	for (const row of [{ ...openai(), expiresAt: instant }, { ...openai(), deadlineAt: instant }, { ...openai(), generation: -1 }, { ...openai(), expiresAt: Infinity }, { ...openai(), adapter: "unreviewed" }, { ...anthropic(), adapter: "openai-chatgpt" }, { ...anthropic(), adapter: "pi-anthropic-oauth@0.3.12" }]) assert.throws(() => verifySubscriptionAuthEntries([row], { now, verify() {} }), /auth-/);
	assert.throws(() => verifySubscriptionAuthEntries([openai(), openai()], { now }), /auth-snapshot-invalid/);
	assert.throws(() => verifySubscriptionAuthEntries([anthropic()], { now, verify() { throw new Error("auth-adapter-unpinned"); } }), /auth-adapter-unpinned/);
});

test("subscription calls reject Decisions, alternate hosts and expired snapshots while unmanaged routes pass", () => {
	const entries = [openai()];
	assert.equal(validateSubscriptionRequest({ provider: "openai", api: "openai-responses", baseUrl: "https://api.openai.com/v1" }, entries, { now }), true);
	assert.equal(validateSubscriptionRequest({ provider: "openai", api: "openai-decisions", baseUrl: "https://api.openai.com/v1" }, entries, { now }), false);
	assert.equal(validateSubscriptionRequest({ provider: "openai", api: "openai-responses", baseUrl: "https://proxy.invalid/v1" }, entries, { now }), false);
	assert.equal(validateSubscriptionRequest({ provider: "openai", api: "openai-responses", baseUrl: "https://api.openai.com/v1" }, entries, { now: () => instant + 31 * 60_000 }), false);
	assert.equal(validateSubscriptionRequest({ provider: "other", api: "anything", baseUrl: "anything" }, entries, { now }), true);
});

test("a rolling lease stays usable through refresh eligibility but refuses at either expiry safety or its own deadline", () => {
	assert.equal(SUBSCRIPTION_ACCESS_MARGIN_MS, AUTH_RENEWABLE_MARGIN_MS, "worker and compatible runner share the lease safety margin");
	const model = { provider: "openai", api: "openai-responses", baseUrl: "https://api.openai.com/v1" };
	const entry = { ...openai(), deadlineAt: instant + 59 * 60_000 - 1 };
	assert.equal(validateSubscriptionRequest(model, [entry], { now: () => instant + 55 * 60_000 }), true, "the former five-minute floor must not stop a renewable lease");
	assert.equal(validateSubscriptionRequest(model, [entry], { now: () => entry.deadlineAt - 1 }), true);
	assert.equal(validateSubscriptionRequest(model, [entry], { now: () => entry.deadlineAt }), false);
	const beyondMargin = { ...entry, deadlineAt: entry.expiresAt - 1 };
	assert.equal(validateSubscriptionRequest(model, [beyondMargin], { now: () => entry.expiresAt - SUBSCRIPTION_ACCESS_MARGIN_MS - 1 }), true);
	assert.equal(validateSubscriptionRequest(model, [beyondMargin], { now: () => entry.expiresAt - SUBSCRIPTION_ACCESS_MARGIN_MS }), false);
});

test("worker and runner source pins and deterministic adaptations remain byte identical", () => {
	for (const file of ["community-auth-patches.mjs", "community-auth-metadata.mjs", "community-auth-pins.mjs", "community-auth-output-pins.mjs", "subscription-routes.mjs"]) assert.equal(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"), readFileSync(new URL(`../../../worker/src/${file}`, import.meta.url), "utf8"));
});

const marker = Symbol.for("pi-dispatch.subscription-adapter");
function marked(adapter, fn = () => {}) { Object.defineProperty(fn, marker, { value: adapter }); return fn; }
class FakeRuntime {
	constructor() { this.configs = new Map(); }
	registerProvider(provider, config) { this.configs.set(provider, config); }
	registerNativeProvider(provider) { this.configs.set(provider.id, provider); }
	unregisterProvider(provider) { this.configs.delete(provider); }
	getRegisteredProviderConfig(provider) { return this.configs.get(provider); }
	getRegisteredProviderIds() { return [...this.configs.keys()]; }
}

test("registered adapter is mandatory before sealing and later provider mutation latches refusal", () => {
	const guard = installSubscriptionRegistrationGuard({ ModelRuntime: FakeRuntime, entries: [anthropic()] });
	try {
		const runtime = new FakeRuntime();
		assert.equal(guard.admitted("anthropic"), false);
		assert.throws(() => guard.seal(runtime), /auth-adapter-conflicting/);
		runtime.unregisterProvider("anthropic");
		runtime.registerProvider("anthropic", { api: "anthropic-messages", streamSimple: marked(anthropic().adapter) });
		guard.seal(runtime);
		assert.equal(guard.admitted("anthropic"), true);
		assert.throws(() => runtime.registerProvider("anthropic", { api: "anthropic-messages", streamSimple() {} }), /auth-adapter-conflicting/);
		assert.equal(guard.admitted("anthropic"), false);
	} finally { guard.uninstall(); }
});

test("conflicting earlier factories, wrong adapter markers and native overrides cannot be hidden by later registration", () => {
	for (const attempt of [(r) => r.registerProvider("anthropic", { api: "anthropic-messages", streamSimple() {} }), (r) => r.registerProvider("anthropic", { api: "anthropic-messages", streamSimple: marked("wrong") }), (r) => r.registerNativeProvider({ id: "anthropic" })]) {
		const guard = installSubscriptionRegistrationGuard({ ModelRuntime: FakeRuntime, entries: [anthropic()] });
		try {
			const runtime = new FakeRuntime();
			assert.throws(() => attempt(runtime), /auth-adapter-conflicting/);
			runtime.registerProvider("anthropic", { api: "anthropic-messages", streamSimple: marked(anthropic().adapter) });
			assert.throws(() => guard.seal(runtime), /auth-adapter-conflicting/);
		} finally { guard.uninstall(); }
	}
});

test("OpenAI extension overrides are refused while unrelated providers remain usable", () => {
	const guard = installSubscriptionRegistrationGuard({ ModelRuntime: FakeRuntime, entries: [openai()] });
	try {
		const runtime = new FakeRuntime();
		runtime.registerProvider("other", { streamSimple() {} });
		guard.seal(runtime);
		assert.equal(guard.admitted("openai"), true);
		assert.equal(guard.admitted("other"), true);
		assert.throws(() => runtime.unregisterProvider("openai"), /auth-adapter-conflicting/);
		assert.equal(guard.admitted("openai"), false);
	} finally { guard.uninstall(); }
});

test("actual pinned ModelRuntime composes the marked transport and catches direct config mutation", async () => {
	const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
	const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai");
	const runtime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: { async read() {}, async list() { return []; }, async modify() {}, async delete() {} } });
	const guard = installSubscriptionRegistrationGuard({ ModelRuntime, entries: [anthropic()] });
	try {
		let calls = 0;
		const streamSimple = marked(anthropic().adapter, (model) => {
			calls++;
			const stream = createAssistantMessageEventStream();
			const message = { role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: instant };
			stream.push({ type: "done", reason: "stop", message }); stream.end(); return stream;
		});
		runtime.registerProvider("anthropic", { api: "anthropic-messages", streamSimple });
		guard.seal(runtime);
		assert.equal(guard.admitted("anthropic"), true);
		const model = runtime.getModels("anthropic")[0];
		const result = await runtime.streamSimple(model, { messages: [] }, { apiKey: "sk-ant-oat-fixture" }).result();
		assert.equal(calls, 1);
		assert.equal(result.model, model.id);
		const child = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: { async read() {}, async list() { return []; }, async modify() {}, async delete() {} } });
		let wire = 0;
		assert.throws(() => child.streamSimple(model, { messages: [] }, { apiKey: "sk-ant-oat-fixture", fetch: async () => { wire++; throw new Error("must not dispatch"); } }), /auth-adapter-conflicting/);
		assert.equal(wire, 0);
		assert.equal(calls, 1);
		runtime.getRegisteredProviderConfig("anthropic").apiKey = "different-billing-key";
		assert.equal(guard.admitted("anthropic"), false);
	} finally { guard.uninstall(); await runtime.refresh({ allowNetwork: false }); }
});

test("the guard's copy for a second runtime: refused before the seal, the approved transport alone while asked, and gone after its undo or the guard's uninstall (#1245)", async () => {
	const { ModelRuntime } = await import("@earendil-works/pi-coding-agent");
	const empty = { async read() {}, async list() { return []; }, async modify() {}, async delete() {} };
	const create = ModelRuntime.create;
	const runtime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: empty });
	const guard = installSubscriptionRegistrationGuard({ ModelRuntime, entries: [anthropic()] });
	try {
		assert.throws(() => guard.mirrorCreated(), /auth-adapter-conflicting/, "nothing to copy before the seal");
		const streamSimple = marked(anthropic().adapter);
		runtime.registerProvider("anthropic", { api: "anthropic-messages", streamSimple });
		guard.seal(runtime);
		const undo = guard.mirrorCreated();
		const copied = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: empty });
		assert.equal(copied.getRegisteredProviderConfig("anthropic").streamSimple, streamSimple, "the very transport the sealed runtime composed");
		assert.deepEqual(Object.keys(copied.getRegisteredProviderConfig("anthropic")).sort(), ["api", "streamSimple"]);
		assert.equal(guard.admitted("anthropic"), true);
		undo();
		assert.equal(ModelRuntime.create, create);
		const after = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: empty });
		assert.equal(after.getRegisteredProviderConfig("anthropic"), undefined);
		guard.mirrorCreated();
		const again = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, credentials: empty });
		assert.throws(() => again.registerProvider("anthropic", { api: "anthropic-messages", streamSimple }), /auth-adapter-conflicting/, "a registration there is refused as anywhere");
		assert.throws(() => guard.mirrorCreated(), /auth-adapter-conflicting/, "and no copy after a conflict");
		guard.uninstall();
		assert.equal(ModelRuntime.create, create, "the guard's uninstall ends a copy left asked for");
	} finally { guard.uninstall(); }
});

/**
 * Issue #1397: the Google AI Ultra route's token is an OAuth bearer in an Authorization header, which this runner carries
 * since the job path landed: its entry verifies beside the others, and pi's store and calls take it (the store's stand-in
 * and the bearer are proved on the pinned pi in google-ai-ultra-auth.test.mjs). A mode the runner does not carry is still
 * refused by name before anything loads or spends.
 */
test("a Google AI Ultra entry is carried beside the others, and a mode the runner does not carry is still refused by name (#1397)", async () => {
	const { RUNNER_ROUTE_MODES, runnerCarriesRoute } = await import("../src/community-auth-adapter.mjs");
	const { installSubscriptionCredentials, subscriptionAuthStore } = await import("../src/subscription-credentials.mjs");
	const { subscriptionRoute } = await import("../src/subscription-routes.mjs");
	const google = () => ({ ...openai(), provider: "google-ai-ultra", adapter: "google-ai-ultra", connectionId: "ultra" });
	assert.deepEqual(RUNNER_ROUTE_MODES, [{ store: "api_key", inject: "apiKey" }, { store: "oauth", inject: "authorization" }]);
	assert.equal(runnerCarriesRoute(subscriptionRoute("google-ai-ultra")), true);
	let verified = 0;
	for (const entries of [[google()], [openai(), google()], [google(), anthropic()]]) {
		assert.equal(verifySubscriptionAuthEntries(entries, { now, verify() { verified++; } }), entries);
	}
	assert.equal(verified, 1, "only the Claude adapter's staged content is read; the plan's route is pi's own");
	assert.deepEqual(await subscriptionAuthStore(["google-ai-ultra"]).read("google-ai-ultra"), { type: "oauth", access: "pi-dispatch-subscription", refresh: "", expires: 253402300799999 });
	class Runtime { async getAuth() { return null; } async prepareRequest() { return null; } }
	const guard = installSubscriptionCredentials({ ModelRuntime: Runtime, entries: [google()], env: { PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN: "ya29.a0-google-access-token-fixture" }, now });
	assert.equal(guard.current("google-ai-ultra")?.token, "ya29.a0-google-access-token-fixture");
	guard.uninstall();
	// A mode outside the list is refused as before; run-job.mjs says it as itself, a refusal before spend.
	assert.equal(runnerCarriesRoute({ ...subscriptionRoute("google-ai-ultra"), inject: "x-goog-api-key" }), false);
	const source = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	assert.match(source, /error\?\.message === "auth-capability-unsupported"\) throw configError\("the subscription's provider needs a job image that carries its sign-in \(auth-capability-unsupported\); nothing was spent"\)/);
});
