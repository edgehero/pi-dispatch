/** Explicit subscription credentials outrank models.json placeholders and request auth headers. */
import { runnerCarriesRoute, validateSubscriptionRequest } from "./community-auth-adapter.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute, subscriptionTokenShaped } from "./subscription-routes.mjs";

/** Every route's credential and account headers (`authHeaders`), taken off a subscribed call and an override when set. */
const AUTH_HEADERS = new Set(SUBSCRIPTION_ROUTE_PROVIDERS.flatMap((provider) => subscriptionRoute(provider).authHeaders));
/** The token's variable, the option it is put in and its shape are the provider's route's (issue #1397); none, a throw. */
export const subscriptionAccess = (provider, env) => env[subscriptionRoute(provider).env];
/** Every route's key variables: an option env setting one to anything but the access token is an override. */
const KEY_ENV = new Set(SUBSCRIPTION_ROUTE_PROVIDERS.flatMap((provider) => subscriptionRoute(provider).keyEnv));
/**
 * The request options a route puts its token in (pi's `apiKey`, `inject: "apiKey"`): one set by a caller to another value
 * is an override. A route whose token goes in the `authorization` header (Google AI Ultra, issue #1397) sets no option,
 * and a caller's own header is taken by `AUTH_HEADERS`.
 */
const INJECTED = [...new Set(SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => subscriptionRoute(provider).inject).filter((inject) => inject === "apiKey"))];
/**
 * The request options that carry `provider`'s token into pi: `{ apiKey: token }` for a route pi reads a key from, and
 * nothing for one whose token is a header the runner adds to the final request (`inject: "authorization"`, issue #1397).
 * The model guard (usage-meter.mjs `prepare`) and the wrapper below read it, so neither names an option pi has no use
 * for, where the token would ride to the provider's stream untouched.
 */
export const subscriptionInjectOptions = (provider, token) => (subscriptionRoute(provider).inject === "apiKey" ? { apiKey: token } : {});
export function subscriptionRequestOverrides(options, access) {
	if (INJECTED.some((name) => options?.[name] !== undefined && options[name] !== access)) return true;
	if (Object.keys(options?.headers ?? {}).some((name) => AUTH_HEADERS.has(name.toLowerCase()))) return true;
	return Object.entries(options?.env ?? {}).some(([name, value]) => KEY_ENV.has(name) && value !== access);
}
/**
 * Issue #1245: the variables that carry a subscribed provider's credential, or would point its calls elsewhere. A second
 * pi runtime in this process (the fleet chat's harness builds one per conversation) is built without them, so it never
 * registers a provider of its own from the subscription's token, which the registration guard refuses; the token still
 * reaches every call through `getAuth` and `prepareRequest` below. Each provider's are its route's `clearEnv`
 * (subscription-routes.mjs, issue #1397), which `withoutSubscriptionEnv` reads.
 */
export const SUBSCRIPTION_ENV_NAMES = Object.freeze(Object.fromEntries(SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => [provider, subscriptionRoute(provider).clearEnv])));

/** What a subscribed provider's entry in `subscriptionAuthStore` holds: a stand-in, never a credential. */
export const SUBSCRIPTION_STORE_KEY = "pi-dispatch-subscription";
/** 9999-12-31T23:59:59.999Z: the `expires` of an `oauth` stand-in, a time pi's refresh window never reaches. */
export const SUBSCRIPTION_OAUTH_EXPIRES = 253402300799999;

/**
 * Issue #1397: what pi's credential store holds for a subscribed provider whose route stores `oauth` (Google AI Ultra):
 * a stand-in, never the token, the refresh token or a key. pi 1.9.0's google-ai-ultra provider has an OAuth handler and
 * no API key handler, so an `api_key` entry leaves it unconfigured (models.js `checkProviderAuth`): the session refuses
 * before any request, and `prepareRequest` throws `Provider is not configured`. An `oauth` entry counts as configured.
 * Its `expires` is far ahead, so pi's own renewal (auth/resolve.js `resolveStoredOAuth`, five minutes before `expires`,
 * which would need the DPoP key the owner host keeps) is never tried; the lease's real deadline and expiry are the
 * runner's to hold (community-auth-adapter.mjs `validateSubscriptionRequest`, on every call). Its `access` is this fixed
 * text, which pi turns into an `Authorization` header that the wrappers below take off every call the runtime makes.
 * One path sends it as it is: pi's inner model collection (`runtime.models`, `private` in pi's typings), whose own
 * `stream` and `complete` the wrappers do not see. No job's call takes that path: the runtime never calls them itself
 * (image/runner/test/google-ai-ultra-auth.test.mjs reads that off the pinned pi), and pi's sessions, a role child and
 * the fleet chat all dispatch through the runtime's own methods. Only code inside the runner's process reaching into
 * pi's private field gets there, and what it can send is this public text, which Google refuses (401), never the token.
 * Null for a route that stores `api_key`, whose stand-in is a key (`subscriptionAuthStore`).
 */
export function subscriptionOAuthStandIn(provider) {
	return subscriptionRoute(provider).store === "oauth" ? { type: "oauth", access: SUBSCRIPTION_STORE_KEY, refresh: "", expires: SUBSCRIPTION_OAUTH_EXPIRES } : null;
}

/**
 * Issue #1245: a pi credential store for that second runtime. pi checks a provider has SOME key before a prompt (its
 * session's `_validateModelAndAuth`), which the variables kept out above would have answered; this store answers it
 * for the subscribed `providers` alone, with `SUBSCRIPTION_STORE_KEY`. The key of every call still comes from
 * `getAuth`/`prepareRequest` below, which put the current token over anything stored; nothing is ever written here.
 */
export function subscriptionAuthStore(providers) {
	// The credential type is the route's `store` (issue #1397), read here so a provider with no route throws at once, and
	// one this runner does not carry is refused rather than given a stand-in of the wrong type.
	const held = new Map(providers.map((provider) => {
		if (!runnerCarriesRoute(subscriptionRoute(provider))) throw new Error("auth-capability-unsupported");
		return [provider, subscriptionOAuthStandIn(provider) ?? { type: subscriptionRoute(provider).store, key: SUBSCRIPTION_STORE_KEY }];
	}));
	return {
		async read(providerId) { return held.has(providerId) ? { ...held.get(providerId) } : undefined; },
		async list() { return []; },
		async modify() {},
		async delete() {},
	};
}

/** `env`'s string values less the subscribed `providers`' variables, as a new object. */
export function withoutSubscriptionEnv(env, providers) {
	const drop = new Set(providers.flatMap((provider) => subscriptionRoute(provider).clearEnv));
	return Object.fromEntries(Object.entries(env).filter(([name, value]) => typeof value === "string" && !drop.has(name)));
}
const withoutAuthHeaders = (headers) => Object.fromEntries(Object.entries(headers ?? {}).filter(([name]) => !AUTH_HEADERS.has(name.toLowerCase())));

const tokenShaped = (provider, token) => typeof token === "string" && token !== "" && !/\s/.test(token) && subscriptionTokenShaped(provider, token);

/**
 * Issue #1397: whether `provider`'s token stays in the runner's environment, where every tool and child it starts
 * inherits it. A route pi reads a key variable for (`inject: "apiKey"`: ChatGPT, Claude) keeps it: a pi child the job
 * starts on that subscription uses it through its own admission (usage-meter.mjs startChildMeter). A bearer route
 * (`inject: "authorization"`: Google AI Ultra) does not: no child may use it (a pi child holds no sign-in for the plan,
 * and role children and the fleet chat run in this process, on the access map below), so in the environment it would
 * only let a job's own shell call Google past the model guard, the model list and the lease's deadline.
 * `installSubscriptionCredentials` takes it out once read, and a renewal from the drop goes to the access map alone
 * (credential-refresh.mjs). The value the container started with stays in this process's `/proc/<pid>/environ`, which
 * the exec-only runner node keeps unreadable to the job's own processes (image/Dockerfile); the OpenShell venues, where
 * the runner is readable, take no subscription.
 */
export const subscriptionTokenInEnv = (provider) => subscriptionRoute(provider).inject !== "authorization";

export function installSubscriptionCredentials({ ModelRuntime, entries, env = process.env, now = Date.now }) {
	// A route this runner does not carry (issue #1397) is refused before any method is wrapped.
	for (const row of entries) if (!runnerCarriesRoute(subscriptionRoute(row.provider))) throw new Error("auth-capability-unsupported");
	const access = new Map(entries.map((row) => [row.provider, subscriptionAccess(row.provider, env)]));
	const issued = new Map(entries.map((row) => [row.provider, new Map([[access.get(row.provider), { connectionId: row.connectionId, generation: row.generation, token: access.get(row.provider) }]])]));
	for (const [provider, token] of access) {
		if (!tokenShaped(provider, token)) throw new Error("auth-snapshot-invalid");
	}
	// Read once, above; a bearer route's token then leaves the environment (`subscriptionTokenInEnv`).
	for (const provider of access.keys()) if (!subscriptionTokenInEnv(provider)) delete env[subscriptionRoute(provider).env];
	// Issue #1847: said in words, since a run may go on after a helper's sign-in ended and its agent then reads this.
	const leaseEnded = (provider) => entries.some((row) => row.provider === provider && Number.isSafeInteger(row.deadlineAt) && row.deadlineAt <= now());
	const methods = new Map();
	for (const name of ["getAuth", "prepareRequest"]) {
		const original = ModelRuntime.prototype[name];
		if (typeof original !== "function" && entries.length > 0) throw new Error("auth-capability-unsupported");
		if (typeof original !== "function") continue;
		const wrapper = async function (model, options) {
			const provider = typeof model === "string" ? model : model?.provider;
			if (!access.has(provider)) return original.call(this, model, options);
			const token = access.get(provider);
			const injected = subscriptionInjectOptions(provider, token);
			if (typeof model === "object" && leaseEnded(provider)) throw new Error(`auth-lease-ended: the sign-in this run has for ${provider} is over and was not renewed, so its models answer nothing more in this run. Go on without them.`);
			if (subscriptionRequestOverrides(options, token) || (typeof model === "object" && !validateSubscriptionRequest(model, entries, { now }))) throw new Error("auth-request-override");
			const result = await original.call(this, model, { ...options, ...injected });
			// `getAuth` never carries a header route's token: pi's session copies what it returns into a call's options
			// (agent-session.js `_getRequiredRequestAuth`), where a header is a caller's own, which the check above refuses.
			if (name === "getAuth") return result ? { ...result, auth: { ...result.auth, ...injected, headers: withoutAuthHeaders(result.auth?.headers) } } : result;
			if (!result || !validateSubscriptionRequest(result.model, entries, { now })) throw new Error("auth-request-override");
			// Issue #1397: a route whose token is a bearer (`inject: "authorization"`) gets it here, on the final options alone,
			// after every route's auth headers were taken off (the stand-in's among them), so the request carries exactly one.
			const headers = withoutAuthHeaders(result.options?.headers);
			if (subscriptionRoute(provider).inject === "authorization") headers.Authorization = `Bearer ${token}`;
			return { ...result, model: { ...result.model, headers: withoutAuthHeaders(result.model.headers) }, options: { ...result.options, ...injected, headers } };
		};
		methods.set(name, { original, wrapper });
		ModelRuntime.prototype[name] = wrapper;
	}
	return {
		issued: (provider, token) => issued.get(provider)?.get(token) ?? null,
		current(provider) {
			const entry = entries.find((row) => row.provider === provider);
			if (!entry || !validateSubscriptionRequest({ provider, api: subscriptionRoute(provider).api, baseUrl: subscriptionRoute(provider).baseUrl }, entries, { now })) return null;
			return issued.get(provider)?.get(access.get(provider)) ?? null;
		},
		uninstall() { for (const [name, { original, wrapper }] of methods) if (ModelRuntime.prototype[name] === wrapper) ModelRuntime.prototype[name] = original; },
		/**
		 * Issue #888, part 3: a renewed snapshot for a running job (credential-refresh.mjs). Taken only for the SAME
		 * connection of a provider this job already holds, a generation no older, a deadline no earlier and still ahead, an
		 * expiry past that deadline, and a token of the provider's shape; then the entry the request check reads moves to
		 * it and every call from now on uses the new token. Anything else is refused (false) and changes nothing.
		 */
		refresh(row) {
			const entry = entries.find((candidate) => candidate.provider === row?.provider);
			if (!entry || row.connectionId !== entry.connectionId) return false;
			if (!Number.isSafeInteger(row.generation) || row.generation < entry.generation) return false;
			if (!Number.isSafeInteger(row.deadlineAt) || row.deadlineAt < entry.deadlineAt || row.deadlineAt <= now()) return false;
			if (!Number.isSafeInteger(row.expiresAt) || row.expiresAt <= row.deadlineAt) return false;
			if (!tokenShaped(row.provider, row.token)) return false;
			entry.generation = row.generation;
			entry.deadlineAt = row.deadlineAt;
			entry.expiresAt = row.expiresAt;
			access.set(row.provider, row.token);
			issued.get(row.provider).set(row.token, { connectionId: row.connectionId, generation: row.generation, token: row.token });
			return true;
		},
	};
}
