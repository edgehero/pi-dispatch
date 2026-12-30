import assert from "node:assert/strict";
import { PLAN_USE_NORMALIZERS } from "../src/plan-use.mjs";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SUBSCRIPTION_ROUTE_LIMIT, SUBSCRIPTION_ROUTE_PROVIDERS, SUBSCRIPTION_ROUTES, SUBSCRIPTION_TOKEN_SHAPES, subscriptionRoute, subscriptionTokenShaped } from "../src/subscription-routes.mjs";
import * as runnerRoutes from "../../image/runner/src/subscription-routes.mjs";
import { parseAuthConnections, SUBSCRIPTION_PROVIDERS } from "../src/auth-policy.mjs";
import { COMMUNITY_AUTH_ADAPTERS } from "../src/community-auth-metadata.mjs";
import { makeCredentialRefresher } from "../src/credential-refresh.mjs";
import { NOTIONAL_PROVIDERS } from "../src/run-history.mjs";
import { PROVIDER_KEY_NAMES } from "../src/provider-key-names.mjs";
import { residentEnv } from "../src/resident-container.mjs";
import { SUBSCRIPTION_CATALOG_PROVIDERS, SUBSCRIPTION_CATALOGS } from "../src/subscription-catalog.mjs";
import { builtinChatModels, builtinModel } from "../src/model-catalog.mjs";
import { normalizeSubscriptionQuotaError, SUBSCRIPTION_QUOTA_NORMALIZERS } from "../src/subscription-quota.mjs";
import { installSubscriptionRegistrationGuard, validateSubscriptionRequest, verifySubscriptionAuthEntries } from "../../image/runner/src/community-auth-adapter.mjs";
import { parseCredentialDrop } from "../../image/runner/src/credential-refresh.mjs";
import { installSubscriptionCredentials, SUBSCRIPTION_ENV_NAMES, subscriptionAccess, subscriptionAuthStore, subscriptionRequestOverrides, withoutSubscriptionEnv } from "../../image/runner/src/subscription-credentials.mjs";
import { RUNNER_ROUTE_MODES, runnerCarriesRoute } from "../../image/runner/src/community-auth-adapter.mjs";
import { JOB_ROUTE_MODES } from "../src/auth-connections.mjs";
import { CONTAINER_ENV_NAMES } from "../src/reserved-env.mjs";

/**
 * Issue #1397: the subscription route table. Before it, about fifteen places chose between ChatGPT and Claude with a
 * two-way test, so every provider that was not `openai` got Claude's values. These tests hold the table to every value
 * those branches held, the two copies to each other, the table to the sources it restates, and every place that used
 * to default to Claude to refusing a provider the table does not hold.
 */

const instant = 1_800_000_000_000;
const now = () => instant;
const HOUR = 3_600_000;
/** An access token of each shape the table names, for the rows these tests build. */
const SHAPED = Object.freeze({ "not-sk": "eyJ.access-token", "sk-ant-oat": "sk-ant-oat01-token", "google-bearer": "ya29.a0-google-access-token-fixture" });

test("the table holds exactly the values the two-way branches held before issue #1397, and the Google AI Ultra plan's", () => {
	assert.deepEqual(SUBSCRIPTION_ROUTE_PROVIDERS, ["openai", "anthropic", "google-ai-ultra"]);
	assert.equal(SUBSCRIPTION_ROUTE_LIMIT, 3, "the count bound of the drop, a resident's snapshots, the runner's entries and a child's roots: one per provider");
	assert.deepEqual(SUBSCRIPTION_ROUTES, {
		openai: {
			provider: "openai",
			name: "ChatGPT",
			company: "OpenAI",
			env: "OPENAI_API_KEY",
			keyEnv: ["OPENAI_API_KEY"],
			clearEnv: ["OPENAI_API_KEY", "OPENAI_BASE_URL"],
			store: "api_key",
			inject: "apiKey",
			authHeaders: ["authorization", "api-key", "openai-organization", "openai-project"],
			api: "openai-responses",
			baseUrl: "https://api.openai.com/v1",
			token: "not-sk",
			native: true,
			decisions: false,
			catalog: "openai-codex",
			notionalTwin: null,
			quota: { usage: false, needsUsage: false, extraUsage: false, reserve: false, normalizer: "openai", shown: null, events: true, allowance: null },
			refreshFetch: null,
		},
		anthropic: {
			provider: "anthropic",
			name: "Claude",
			company: "Anthropic",
			env: "ANTHROPIC_OAUTH_TOKEN",
			keyEnv: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"],
			clearEnv: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_BASE_URL"],
			store: "api_key",
			inject: "apiKey",
			authHeaders: ["authorization", "x-api-key", "anthropic-organization-id"],
			api: "anthropic-messages",
			baseUrl: "https://api.anthropic.com",
			token: "sk-ant-oat",
			native: false,
			decisions: true,
			catalog: null,
			notionalTwin: null,
			quota: { usage: true, needsUsage: true, extraUsage: true, reserve: true, normalizer: "claude", shown: null, events: false, allowance: null },
			refreshFetch: { path: "/v1/messages", header: "authorization", scheme: "Bearer", unless: ["x-api-key"] },
		},
		// Issue #1397, the owner's decisions of 10 Dec: pi's own provider, its token in a variable of pi-dispatch's own (pi
		// reads none for the plan), sent as a plain bearer, no decisions, the plan's catalog, priced at $0 by pi and so
		// counted at its Gemini API twin's list price (`google/<id>`, decision 4), no usage read.
		"google-ai-ultra": {
			provider: "google-ai-ultra",
			name: "Google AI Ultra",
			company: "Google",
			env: "PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN",
			keyEnv: [],
			clearEnv: ["PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN"],
			store: "oauth",
			inject: "authorization",
			authHeaders: ["authorization", "x-goog-api-key", "x-goog-user-project"],
			api: "google-interactions",
			baseUrl: "https://generativelanguage.googleapis.com/v1beta",
			token: "google-bearer",
			native: true,
			decisions: false,
			catalog: "google-ai-ultra",
			notionalTwin: "google",
			quota: { usage: false, needsUsage: false, extraUsage: false, reserve: false, normalizer: null, shown: "google", events: false, allowance: "monthly" },
			refreshFetch: null,
		},
	});
	// The lists once written out by hand, now read from the table, in the orders they had.
	assert.deepEqual(SUBSCRIPTION_PROVIDERS, ["openai", "anthropic", "google-ai-ultra"], "auth-policy.mjs");
	assert.deepEqual(NOTIONAL_PROVIDERS, ["anthropic", "google-ai-ultra", "openai"], "run-history.mjs, code point order, the order every record wrote");
	assert.deepEqual(SUBSCRIPTION_ENV_NAMES, { openai: ["OPENAI_API_KEY", "OPENAI_BASE_URL"], anthropic: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_BASE_URL"], "google-ai-ultra": ["PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN"] });
	// The token shapes: ChatGPT's is anything but an `sk-` key, Claude's an `sk-ant-oat` token, each case-sensitive as before.
	assert.equal(subscriptionTokenShaped("openai", "eyJhbGciOiJSUzI1NiJ9.payload.sig"), true);
	assert.equal(subscriptionTokenShaped("openai", "sk-proj-abc"), false);
	assert.equal(subscriptionTokenShaped("openai", "SK-upper"), true, "the drop and the runner never refused another case; the store does (auth-store.mjs)");
	assert.equal(subscriptionTokenShaped("anthropic", "sk-ant-oat01-abc"), true);
	assert.equal(subscriptionTokenShaped("anthropic", "sk-ant-api03-abc"), false);
	assert.equal(subscriptionTokenShaped("anthropic", "eyJhbGciOiJSUzI1NiJ9.payload.sig"), false);
	assert.equal(subscriptionTokenShaped("anthropic", undefined), false);
	// A Google OAuth bearer: printable, no space, 20 to 4096 characters, never a Gemini API key; `ya29.` is not required.
	for (const ok of ["ya29.a0AfH6SMBx-google-access", "opaque-google-bearer-0123456789", "x".repeat(4096), "sk-ant-oat01-not-a-claude-check"]) assert.equal(subscriptionTokenShaped("google-ai-ultra", ok), true, ok.slice(0, 40));
	for (const bad of ["AIzaSyD-gemini-api-key-0123456789", "ya29.short", "ya29.with space inside-0123456789", "ya29.tab\tinside-0123456789012", `ya29.${"x".repeat(4092)}`, "ya29.é-not-ascii-0123456789", ""]) assert.equal(subscriptionTokenShaped("google-ai-ultra", bad), false, bad.slice(0, 40));
	// The access token's variable a job is handed, the key list that marks an override, and the option it rides in.
	assert.equal(subscriptionAccess("openai", { OPENAI_API_KEY: "o", ANTHROPIC_OAUTH_TOKEN: "a" }), "o");
	assert.equal(subscriptionAccess("anthropic", { OPENAI_API_KEY: "o", ANTHROPIC_OAUTH_TOKEN: "a" }), "a");
	for (const name of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"]) assert.equal(subscriptionRequestOverrides({ env: { [name]: "other" } }, "token"), true, name);
	for (const name of ["OPENAI_BASE_URL", "ANTHROPIC_BASE_URL", "OPENROUTER_API_KEY"]) assert.equal(subscriptionRequestOverrides({ env: { [name]: "other" } }, "token"), false, name);
	// The headers taken off a subscribed call, the union of the routes', as the hand-written set held them.
	for (const name of ["authorization", "x-api-key", "api-key", "openai-organization", "openai-project", "anthropic-organization-id", "Authorization", "X-API-KEY", "x-goog-api-key", "X-Goog-User-Project"]) assert.equal(subscriptionRequestOverrides({ headers: { [name]: "token" } }, "token"), true, name);
	for (const name of ["x-trace", "anthropic-version", "openai-beta"]) assert.equal(subscriptionRequestOverrides({ headers: { [name]: "token" } }, "token"), false, name);
	assert.equal(subscriptionRequestOverrides({ apiKey: "other" }, "token"), true);
	assert.equal(subscriptionRequestOverrides({ apiKey: "token" }, "token"), false);
	// A quota refusal may name a route's provider or its catalog, as the list ["anthropic", "openai", "openai-codex"] did,
	// and since issue #1397 the plan's, whose one code is its allowance's (`quota.allowance`), which no other route takes.
	for (const provider of ["anthropic", "openai", "openai-codex"]) {
		assert.notEqual(normalizeSubscriptionQuotaError({ provider, code: "usage_limit_reached", status: 429 }, { observedAt: instant }), null, provider);
		assert.equal(normalizeSubscriptionQuotaError({ provider, code: "plan_allowance_exhausted", status: 429 }, { observedAt: instant }), null, provider);
	}
	assert.equal(normalizeSubscriptionQuotaError({ provider: "google-ai-ultra", code: "plan_allowance_exhausted", status: 429 }, { observedAt: instant }).windows[0].window, "monthly");
	assert.equal(normalizeSubscriptionQuotaError({ provider: "google-ai-ultra", code: "usage_limit_reached", status: 429 }, { observedAt: instant }), null);
	for (const provider of ["google", "anthropic-codex", "claude"]) for (const code of ["usage_limit_reached", "plan_allowance_exhausted"]) assert.equal(normalizeSubscriptionQuotaError({ provider, code, status: 429 }, { observedAt: instant }), null, provider);
});

/**
 * Issue #1397: the job path carries a token in two pairs of modes: `api_key` with pi's `apiKey` option (ChatGPT, Claude),
 * and since the plan's job path an `oauth` stand-in with an `authorization` bearer (Google AI Ultra). The worker refuses a
 * job on any other route before it leases anything, and the runner refuses its entry before spend; the two lists are one
 * rule and are held equal here.
 */
test("the job path's modes: the worker's and the runner's lists are equal, and every route of the table is inside them", () => {
	assert.deepEqual(JOB_ROUTE_MODES, RUNNER_ROUTE_MODES);
	assert.deepEqual(JOB_ROUTE_MODES, [{ store: "api_key", inject: "apiKey" }, { store: "oauth", inject: "authorization" }]);
	// Pairs, never a cross product: a store with the other route's injection is carried by neither list.
	for (const [store, inject] of [["api_key", "authorization"], ["oauth", "apiKey"]]) {
		assert.equal(runnerCarriesRoute({ store, inject }), false, `${store} + ${inject}`);
		assert.equal(JOB_ROUTE_MODES.some((mode) => mode.store === store && mode.inject === inject), false, `${store} + ${inject}`);
	}
	assert.deepEqual(SUBSCRIPTION_ROUTE_PROVIDERS.filter((provider) => runnerCarriesRoute(subscriptionRoute(provider))), ["openai", "anthropic", "google-ai-ultra"]);
	// A route's `store` and `inject` go together: the oauth stand-in is useless without the bearer, and the reverse.
	for (const route of Object.values(SUBSCRIPTION_ROUTES)) assert.equal(route.store === "oauth", route.inject === "authorization", route.provider);
	// A route's own variable is reserved where pi reads none for it: no trigger or forwarded value can set it.
	for (const route of Object.values(SUBSCRIPTION_ROUTES)) if (!route.keyEnv.includes(route.env)) assert.ok(CONTAINER_ENV_NAMES.has(route.env), `${route.provider}: ${route.env} is reserved`);
});

test("the runner's copy is byte-identical to the worker's, and every entry is frozen to its leaves", () => {
	assert.equal(readFileSync(new URL("../../image/runner/src/subscription-routes.mjs", import.meta.url), "utf8"), readFileSync(new URL("../src/subscription-routes.mjs", import.meta.url), "utf8"));
	assert.deepEqual(runnerRoutes.SUBSCRIPTION_ROUTES, SUBSCRIPTION_ROUTES);
	const frozen = (value) => Object.isFrozen(value) && Object.values(value).every((inner) => inner === null || typeof inner !== "object" || frozen(inner));
	assert.equal(frozen(SUBSCRIPTION_ROUTES), true);
	assert.equal(Object.isFrozen(SUBSCRIPTION_ROUTE_PROVIDERS), true);
	assert.equal(Object.isFrozen(SUBSCRIPTION_TOKEN_SHAPES), true);
	// No import: the read-only policy parser, the console and the runner read it (auth-policy.test.mjs bundles the parser).
	assert.doesNotMatch(readFileSync(new URL("../src/subscription-routes.mjs", import.meta.url), "utf8"), /^\s*import\b|\bimport\(|\brequire\(/m);
});

test("a provider the table does not hold throws, whatever its name", () => {
	for (const provider of ["google", "gemini-plan", "openai-codex", "OpenAI", "", "__proto__", "constructor", "toString", "hasOwnProperty", undefined, null, 1, {}]) {
		assert.throws(() => subscriptionRoute(provider), /^Error: subscription-route-unknown$/, String(provider));
		assert.throws(() => subscriptionTokenShaped(provider, "sk-ant-oat01-abc"), /subscription-route-unknown/, String(provider));
	}
	for (const provider of SUBSCRIPTION_ROUTE_PROVIDERS) assert.equal(subscriptionRoute(provider), SUBSCRIPTION_ROUTES[provider]);
});

test("the table is held to the sources it restates: adapters, pi's key names, the catalogs, the normalizers and the shapes", () => {
	const routes = SUBSCRIPTION_ROUTE_PROVIDERS.map(subscriptionRoute);
	for (const route of routes) {
		assert.equal(SUBSCRIPTION_ROUTES[route.provider].provider, route.provider);
		assert.ok(Object.hasOwn(SUBSCRIPTION_TOKEN_SHAPES, route.token), `${route.provider}: a token shape the table defines`);
		// A normalizer subscription-quota.mjs has, or none for a route whose adapters read no usage (issue #1397), or one whose usage is
		// only shown: that has a normalizer of plan-use.mjs, and never both, so what is shown is judged by no admission (issue #1746).
		const reads = Object.values(COMMUNITY_AUTH_ADAPTERS).filter((adapter) => adapter.provider === route.provider).some((adapter) => adapter.usage);
		assert.ok(route.quota.normalizer === null ? reads === (route.quota.shown !== null) && !route.quota.usage : Object.hasOwn(SUBSCRIPTION_QUOTA_NORMALIZERS, route.quota.normalizer), `${route.provider}: a normalizer subscription-quota.mjs has`);
		assert.ok(route.quota.shown === null || route.quota.normalizer === null && !route.quota.needsUsage && Object.hasOwn(PLAN_USE_NORMALIZERS, route.quota.shown), `${route.provider}: a number that is shown is not the one admission reads`);
		// pi's own key variables for the provider (its env-api-keys table, generated into provider-key-names.mjs) are
		// exactly the ones a request may not set to another value, and the token travels in one of them; where pi reads
		// none (the Google AI Ultra plan, issue #1397), in a variable of pi-dispatch's own that the runner clears too.
		assert.deepEqual([...route.keyEnv].sort(), [...PROVIDER_KEY_NAMES[route.provider]].sort(), `${route.provider}: keyEnv is pi's key list`);
		assert.ok(route.keyEnv.includes(route.env) || (route.keyEnv.length === 0 && route.env.startsWith("PI_DISPATCH_") && route.clearEnv.includes(route.env)), `${route.provider}: env is one of its key variables, or its own reserved one`);
		assert.deepEqual(route.clearEnv.filter((name) => route.keyEnv.includes(name)), route.keyEnv, `${route.provider}: clearEnv starts with keyEnv`);
		assert.equal(new URL(route.baseUrl).protocol, "https:");
		assert.ok(route.refreshFetch === null || (route.refreshFetch.path.startsWith("/") && route.authHeaders.includes(route.refreshFetch.header) && route.refreshFetch.unless.every((name) => route.authHeaders.includes(name))), `${route.provider}: refreshFetch swaps one of its own credential headers`);
		assert.ok(route.authHeaders.every((name) => name === name.toLowerCase()), `${route.provider}: authHeaders are lower case, as they are compared`);
		// An adapter of a native route is pi's own (not a community package), and every adapter of the other kind is one.
		const adapters = Object.values(COMMUNITY_AUTH_ADAPTERS).filter((adapter) => adapter.provider === route.provider);
		assert.ok(adapters.length > 0, `${route.provider}: a reviewed adapter binds it`);
		for (const adapter of adapters) assert.equal(adapter.community, !route.native, `${route.provider}: native is the opposite of its adapters' community`);
		// The catalog is the one subscription-catalog.mjs gives that provider's adapters.
		const catalogs = Object.keys(SUBSCRIPTION_CATALOGS).filter((adapter) => SUBSCRIPTION_CATALOG_PROVIDERS[adapter] === route.provider).map((adapter) => SUBSCRIPTION_CATALOGS[adapter]);
		assert.deepEqual(catalogs, route.catalog === null ? [] : [route.catalog], `${route.provider}: catalog`);
		// Issue #1397: a twin is a pi provider that holds every model of the route's catalog under the same id, priced. A
		// route with none is counted at its own models' prices. The runner's pin of each plan model's twin is
		// image/runner/test/notional-twin.test.mjs.
		if (route.notionalTwin !== null) {
			assert.ok(route.catalog !== null && route.notionalTwin !== route.provider, `${route.provider}: a twin is another provider, of a route with a catalog`);
			const models = builtinChatModels(route.catalog);
			assert.ok(models.length > 0, `${route.provider}: its catalog has models`);
			for (const model of models) {
				assert.ok(["input", "output", "cacheRead", "cacheWrite"].every((field) => model.cost[field] === 0), `${route.provider}/${model.id}: pi prices it at $0, the reason for a twin`);
				const twin = builtinModel(route.notionalTwin, model.id);
				assert.ok(twin && twin.cost.input > 0 && twin.cost.output > 0, `${route.provider}/${model.id}: ${route.notionalTwin}/${model.id} is in pi's catalog, priced`);
			}
		}
	}
	// Every adapter binds a provider the table holds, and every catalog's provider has a route.
	assert.deepEqual([...new Set(Object.values(COMMUNITY_AUTH_ADAPTERS).map((adapter) => adapter.provider))].sort(), [...SUBSCRIPTION_ROUTE_PROVIDERS].sort());
	for (const adapter of Object.keys(SUBSCRIPTION_CATALOGS)) assert.ok(SUBSCRIPTION_ROUTE_PROVIDERS.includes(SUBSCRIPTION_CATALOG_PROVIDERS[adapter]), adapter);
});

/**
 * BREAK CHECK. A third provider built by spreading Claude's entry under another name: Claude's api, endpoint, token
 * shape and variables, everything but a route of its own. Every place below gave such a provider Claude's values
 * before issue #1397 (its two-way test read "not openai" as "anthropic"), or held the count of subscriptions to a
 * literal 2. Each must now refuse it. If one of them answers as Claude, a fallback has come back.
 */
test("break check: a provider with no route of its own never runs on Claude's values, and the counts stay the table's", () => {
	const fake = { ...SUBSCRIPTION_ROUTES.anthropic, provider: "example-plan" };
	const extended = { ...SUBSCRIPTION_ROUTES, [fake.provider]: fake };
	assert.equal(Object.keys(extended).length, SUBSCRIPTION_ROUTE_PROVIDERS.length + 1);
	const token = "sk-ant-oat01-fake-third-provider";
	const entry = { provider: fake.provider, adapter: "pi-anthropic-oauth@0.3.11", connectionId: "ultra", generation: 1, expiresAt: instant + HOUR, deadlineAt: instant + 30 * 60_000, root: "/opt/pi-package", digest: "a".repeat(64) };
	const env = { [fake.env]: token };

	// The token shape: was Claude's `sk-ant-oat` test.
	assert.throws(() => subscriptionTokenShaped(fake.provider, token), /subscription-route-unknown/);
	// The access variable: was ANTHROPIC_OAUTH_TOKEN.
	assert.throws(() => subscriptionAccess(fake.provider, env), /subscription-route-unknown/);
	// The api and endpoint of a call: was anthropic-messages at api.anthropic.com.
	assert.throws(() => validateSubscriptionRequest({ provider: fake.provider, api: fake.api, baseUrl: fake.baseUrl }, [entry], { now }), /subscription-route-unknown/);
	// The credential guard: took the token as Claude-shaped and installed it.
	class Runtime { async getAuth() { return null; } async prepareRequest() { return null; } }
	assert.throws(() => installSubscriptionCredentials({ ModelRuntime: Runtime, entries: [entry], env, now }), /subscription-route-unknown/);
	// A second runtime's store and environment: were Claude's stand-in and, for the environment, nothing at all.
	assert.throws(() => subscriptionAuthStore([fake.provider]), /subscription-route-unknown/);
	assert.throws(() => withoutSubscriptionEnv(env, [fake.provider]), /subscription-route-unknown/);
	// The registration guard: accepted a registration on Claude's api and endpoint as the community adapter's.
	class Registry {
		constructor() { this.configs = new Map(); }
		registerProvider(provider, config) { this.configs.set(provider, config); }
		registerNativeProvider(provider) { this.configs.set(provider.id, provider); }
		unregisterProvider(provider) { this.configs.delete(provider); }
		getRegisteredProviderConfig(provider) { return this.configs.get(provider); }
		getRegisteredProviderIds() { return [...this.configs.keys()]; }
	}
	const guard = installSubscriptionRegistrationGuard({ ModelRuntime: Registry, entries: [entry] });
	try {
		const streamSimple = Object.defineProperty(() => {}, Symbol.for("pi-dispatch.subscription-adapter"), { value: entry.adapter });
		assert.throws(() => new Registry().registerProvider(fake.provider, { api: fake.api, baseUrl: fake.baseUrl, streamSimple }), /subscription-route-unknown/);
	} finally { guard.uninstall(); }
	// The runner's entries and the policy: a provider with no route is no subscription provider.
	assert.throws(() => verifySubscriptionAuthEntries([entry], { now, verify() {} }), /auth-snapshot-invalid/);
	assert.throws(() => parseAuthConnections({ version: 1, connections: [{ id: "ultra", provider: fake.provider, adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "worker", root: "/opt/pi-package", digest: "a".repeat(64) }], bindings: {} }), /auth-adapter-unsupported|auth-policy-invalid/);

	// The counts: exactly the table's length passes and one more is refused at every bound. That the bounds READ the
	// table, rather than equal it today, is the source scan's below (SUBSCRIPTION_ROUTE_LIMIT on each bound's line).
	const n = SUBSCRIPTION_ROUTE_PROVIDERS.length;
	const dropRow = (provider, i) => ({ provider, connectionId: `c${i}`, generation: 1, expiresAt: instant + HOUR, deadlineAt: instant + 30 * 60_000, token: extended[provider].token === "not-sk" ? "eyJ.access-token" : token });
	assert.equal(subscriptionTokenShaped("google-ai-ultra", token), true, "the fake's token is of the Google shape too, so only the count refuses below");
	const drop = (rows) => JSON.stringify({ v: 1, seq: 1, forge: null, subscriptions: rows });
	assert.equal(parseCredentialDrop(drop(SUBSCRIPTION_ROUTE_PROVIDERS.map(dropRow))).subscriptions.length, n);
	assert.equal(parseCredentialDrop(drop(Object.keys(extended).map(dropRow))), null, "a drop with a row for each provider of a longer table");
	assert.equal(parseCredentialDrop(drop([...SUBSCRIPTION_ROUTE_PROVIDERS, SUBSCRIPTION_ROUTE_PROVIDERS[0]].map(dropRow))), null, "one row more than the table, all of known providers");
	const entries = (providers) => providers.map((provider, i) => ({ ...entry, provider, adapter: Object.keys(COMMUNITY_AUTH_ADAPTERS).find((id) => COMMUNITY_AUTH_ADAPTERS[id].provider === provider) ?? entry.adapter, connectionId: `c${i}` }));
	// One entry per provider passes the count, every route's mode carried since the plan's job path (issue #1397). One
	// more entry is refused by the count itself.
	assert.equal(verifySubscriptionAuthEntries(entries(SUBSCRIPTION_ROUTE_PROVIDERS), { now, verify() {} }).length, n);
	assert.throws(() => verifySubscriptionAuthEntries(entries([...SUBSCRIPTION_ROUTE_PROVIDERS, SUBSCRIPTION_ROUTE_PROVIDERS[0]]), { now, verify() {} }), /auth-snapshot-invalid/);
	const snapshot = (provider) => ({ provider, connectionId: "c", env: { [subscriptionRoute(provider).env]: token } });
	const resident = (subscriptions) => residentEnv({ name: "triage", command: "/triage", heartbeat: false, segmentEndMs: instant, maxTurns: 30, models: ["anthropic/claude-opus-5-5"], subscriptions });
	assert.equal(resident(SUBSCRIPTION_ROUTE_PROVIDERS.map(snapshot)).PI_CREDENTIAL_REFRESH, "1");
	assert.throws(() => resident([...SUBSCRIPTION_ROUTE_PROVIDERS, SUBSCRIPTION_ROUTE_PROVIDERS[0]].map(snapshot)), /subscriptions are the leased snapshots/);
});

test("break check: the worker's drop holds the same count, publishing one subscription per provider and refusing one more", async () => {
	const publish = async (providers) => {
		const writes = [];
		const logs = [];
		let t = 0;
		const subscriptions = providers.map((provider, i) => ({ provider, connectionId: `c${i}`, adapter: "a", generation: 1, expiresAt: 4 * HOUR, deadlineAt: 30 * 60_000, env: { [subscriptionRoute(provider).env]: SHAPED[subscriptionRoute(provider).token] } }));
		const refresher = makeCredentialRefresher({ dir: "/unused", subscriptions, extend: async (snap, { deadlineAt }) => ({ ...snap, generation: snap.generation + 1, deadlineAt, expiresAt: deadlineAt + 6 * HOUR }), now: () => t, log: (event, fields) => logs.push({ event, ...fields }), write: (payload) => writes.push(payload) });
		t = 25 * 60_000;
		await refresher.check();
		refresher.stop();
		return { writes, failed: logs.filter((line) => line.event === "credential_renew_failed" && line.kind === "drop").length };
	};
	const all = await publish(SUBSCRIPTION_ROUTE_PROVIDERS);
	assert.equal(all.failed, 0);
	assert.equal(all.writes.at(-1).subscriptions.length, SUBSCRIPTION_ROUTE_PROVIDERS.length);
	const over = await publish([...SUBSCRIPTION_ROUTE_PROVIDERS, SUBSCRIPTION_ROUTE_PROVIDERS[0]]);
	assert.equal(over.writes.length, 0);
	assert.ok(over.failed > 0, "a drop one longer than the table is never written");
});

/**
 * The rule, not the site: no file that reads the table compares a provider with `openai` or `anthropic`, lists the two
 * by hand or keys a map by them, outside a comment, so a new two-way branch cannot bring the fallback back unseen. A line
 * at a time, comments stripped; it sees the shapes the files used before the table (each planted below), not a spelling
 * built across lines or from variables, which only reading the change catches. Each exemption must match exactly one
 * line.
 */
const SCANNED = [
	...["auth-policy", "auth-store", "auth-connections", "credential-refresh", "subscription-runtime", "subscription-quota", "model-failover-protocol", "host-auth", "setup-contract", "run-history", "resident-container", "doctor"].map((name) => `worker/src/${name}.mjs`),
	...["subscription-credentials", "community-auth-adapter", "credential-refresh", "provider-failure", "model-runtime", "usage-meter", "child-route", "subscription-refresh-fetch"].map((name) => `image/runner/src/${name}.mjs`),
	"image/runner/run-job.mjs",
	"admin/src/subscription-auth-view.mjs",
	"admin/src/console/host-auth.mjs",
	".github/scripts/subscription-auth-image.mjs",
];
const PROVIDER_LITERAL = /[!=]==?\s*"(?:openai|anthropic)"|"(?:openai|anthropic)"\s*[!=]==?|\[\s*"(?:openai|anthropic)"\s*,\s*"(?:openai|anthropic)"\s*\]|\(\s*"(?:openai|anthropic)"\s*[,)]|\{\s*"?(?:openai|anthropic)"?\s*:|^\s*"?(?:openai|anthropic)"?\s*:/;
const SCAN_EXEMPTIONS = [
	// The observation's `source` word, which the stored quota keeps, not a provider.
	["worker/src/subscription-quota.mjs", 'return observation("openai", at, withoutAbsent([...rows.values()], new Set(said ? ["five-hour", "seven-day"] : [])));'],
	// pi's own rules for the provider, whatever pays for the call: which input is Anthropic's, and pi's ChatGPT sign-in
	// (openai-responses.js `isChatGPTSignIn`), which leaves out the output cap.
	// The words of Anthropic's own API for a balance that is too low, which say it for no other provider (issue #1606).
	["image/runner/src/provider-failure.mjs", 'const head = terminal.provider === "anthropic" ? STATUS_WITH_BODY.exec(text) : null;'],
	["image/runner/src/usage-meter.mjs", 'if (model?.api !== "anthropic-messages" || model.provider !== "anthropic") return false;'],
	["image/runner/src/usage-meter.mjs", 'if (model.provider === "openai" && model.baseUrl === "https://api.openai.com/v1"'],
];
/**
 * The count bounds: the files that bound a count of subscriptions hold no literal count bound, each bound reads
 * `SUBSCRIPTION_ROUTE_LIMIT` on exactly one line, and the exemptions are bounds of something else. A bound added in
 * another file is caught only by reading the change.
 */
const BOUNDS = [
	["worker/src/credential-refresh.mjs", "drop.subscriptions.length > SUBSCRIPTION_ROUTE_LIMIT ||"],
	["worker/src/resident-container.mjs", "subscriptions.length > SUBSCRIPTION_ROUTE_LIMIT ||"],
	["image/runner/src/credential-refresh.mjs", "if (subscriptions.length > SUBSCRIPTION_ROUTE_LIMIT) return null;"],
	["image/runner/src/community-auth-adapter.mjs", "entries.length > SUBSCRIPTION_ROUTE_LIMIT) throw new Error(\"auth-snapshot-invalid\");"],
	["image/runner/src/child-route.mjs", "return [...new Set(roots)].slice(0, SUBSCRIPTION_ROUTE_LIMIT);"],
];
const COUNT_LITERAL = /\.length\s*(?:[<>]=?|[!=]==?)\s*[23]\b|\.slice\(\s*0\s*,\s*[23]\s*\)/;
const COUNT_SCANNED = [...new Set([...BOUNDS.map(([file]) => file), "worker/src/auth-policy.mjs", "admin/src/subscription-auth-view.mjs"])];
const COUNT_EXEMPTIONS = [
	// A connection's quota windows, five-hour and seven-day, not subscriptions.
	["worker/src/auth-policy.mjs", "quotaWindows.length > 2 ||"],
	// A list of next logins, which are logins of one provider: two at least, and a limit of its own (issue #1605).
	["worker/src/auth-policy.mjs", "logins.length < 2 || logins.length > NEXT_LOGINS_MAX"],
	["admin/src/subscription-auth-view.mjs", "row.quotaWindows.length <= 2 &&"],
	// A command's length: a slash and at least one letter.
	["worker/src/resident-container.mjs", 'command.length < 2) throw new TypeError("residentEnv: command'],
];
const codeLines = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " ")).split("\n").map((line) => line.replace(/(^|\s)\/\/.*$/, "$1"));
const scan = (files, pattern) => files.flatMap((file) => codeLines(readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")).flatMap((line, i) => (pattern.test(line) ? [{ file, line: i + 1, text: line.trim() }] : [])));
const unexempted = (found, exemptions) => {
	for (const [file, text] of exemptions) assert.equal(found.filter((row) => row.file === file && row.text.includes(text)).length, 1, `exemption matches exactly one line: ${file} ${text}`);
	return found.filter((row) => !exemptions.some(([file, text]) => row.file === file && row.text.includes(text))).map((row) => `${row.file}:${row.line}: ${row.text.slice(0, 120)}`);
};

test("no reader of the table branches on a provider's name: every such line is gone or a named exemption", () => {
	for (const planted of ['ref.provider === "openai" ? a : b', 'if (snapshot?.provider === "anthropic") {', 'provider == "openai"', 'provider != "anthropic"', '["openai", "anthropic"].includes(p)', '["anthropic", "openai"]', 'subscriptionKeys.has("anthropic")', 'credentials.current("anthropic")', '"openai" !== provider', 'const VARS = Object.freeze({ openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_OAUTH_TOKEN" });', '({ openai: "OpenAI", anthropic: "Anthropic" })[provider]', '\topenai: Object.freeze(["OPENAI_API_KEY"]),', '\t"anthropic": 1,']) assert.match(planted, PROVIDER_LITERAL, planted);
	for (const fine of ['provider: "openai",', '"openai-chatgpt": { provider: "openai" },', '// provider === "openai"', 'const x = 1; // was provider === "anthropic"']) assert.doesNotMatch(codeLines(fine)[0], PROVIDER_LITERAL, fine);
	assert.deepEqual(unexempted(scan(SCANNED, PROVIDER_LITERAL), SCAN_EXEMPTIONS), [], "read the provider's route (subscription-routes.mjs) instead");
});

test("every count of subscriptions is SUBSCRIPTION_ROUTE_LIMIT: no literal bound in the files that bound one, each bound reads the table", () => {
	for (const planted of ["drop.subscriptions.length > 2 ||", "if (subscriptions.length > 2) return null;", "entries.length >= 2", "rows.length <= 2", "list.length === 2", "list.length < 3", "return [...new Set(roots)].slice(0, 2);"]) assert.match(planted, COUNT_LITERAL, planted);
	for (const fine of ["entries.length > SUBSCRIPTION_ROUTE_LIMIT", "list.length > 20", "list.length > 0", ".slice(0, 24)"]) assert.doesNotMatch(fine, COUNT_LITERAL, fine);
	assert.equal(SUBSCRIPTION_ROUTE_LIMIT, SUBSCRIPTION_ROUTE_PROVIDERS.length);
	assert.equal(runnerRoutes.SUBSCRIPTION_ROUTE_LIMIT, SUBSCRIPTION_ROUTE_LIMIT);
	for (const [file, text] of BOUNDS) assert.equal(scan([file], { test: (line) => line.includes(text) }).length, 1, `${file}: its bound reads SUBSCRIPTION_ROUTE_LIMIT: ${text}`);
	assert.deepEqual(unexempted(scan(COUNT_SCANNED, COUNT_LITERAL), COUNT_EXEMPTIONS), [], "bound the count by SUBSCRIPTION_ROUTE_LIMIT (subscription-routes.mjs) instead");
});
