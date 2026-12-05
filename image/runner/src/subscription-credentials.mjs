/** Explicit subscription credentials outrank models.json placeholders and request auth headers. */
import { validateSubscriptionRequest } from "./community-auth-adapter.mjs";

const AUTH_HEADERS = new Set(["authorization", "x-api-key", "api-key", "openai-organization", "openai-project", "anthropic-organization-id"]);
export const subscriptionAccess = (provider, env) => env[provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_OAUTH_TOKEN"];
export function subscriptionRequestOverrides(options, access) {
	if (options?.apiKey !== undefined && options.apiKey !== access) return true;
	if (Object.keys(options?.headers ?? {}).some((name) => AUTH_HEADERS.has(name.toLowerCase()))) return true;
	return Object.entries(options?.env ?? {}).some(([name, value]) => ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN"].includes(name) && value !== access);
}
/**
 * Issue #1245: the variables that carry a subscribed provider's credential, or would point its calls elsewhere. A second
 * pi runtime in this process (the fleet chat's harness builds one per conversation) is built without them, so it never
 * registers a provider of its own from the subscription's token, which the registration guard refuses; the token still
 * reaches every call through `getAuth` and `prepareRequest` below.
 */
export const SUBSCRIPTION_ENV_NAMES = Object.freeze({
	openai: Object.freeze(["OPENAI_API_KEY", "OPENAI_BASE_URL"]),
	anthropic: Object.freeze(["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_BASE_URL"]),
});

/** What a subscribed provider's entry in `subscriptionAuthStore` holds: a stand-in, never a credential. */
export const SUBSCRIPTION_STORE_KEY = "pi-dispatch-subscription";

/**
 * Issue #1245: a pi credential store for that second runtime. pi checks a provider has SOME key before a prompt (its
 * session's `_validateModelAndAuth`), which the variables kept out above would have answered; this store answers it
 * for the subscribed `providers` alone, with `SUBSCRIPTION_STORE_KEY`. The key of every call still comes from
 * `getAuth`/`prepareRequest` below, which put the current token over anything stored; nothing is ever written here.
 */
export function subscriptionAuthStore(providers) {
	const held = new Set(providers);
	return {
		async read(providerId) { return held.has(providerId) ? { type: "api_key", key: SUBSCRIPTION_STORE_KEY } : undefined; },
		async list() { return []; },
		async modify() {},
		async delete() {},
	};
}

/** `env`'s string values less the subscribed `providers`' variables, as a new object. */
export function withoutSubscriptionEnv(env, providers) {
	const drop = new Set(providers.flatMap((provider) => SUBSCRIPTION_ENV_NAMES[provider] ?? []));
	return Object.fromEntries(Object.entries(env).filter(([name, value]) => typeof value === "string" && !drop.has(name)));
}
const withoutAuthHeaders = (headers) => Object.fromEntries(Object.entries(headers ?? {}).filter(([name]) => !AUTH_HEADERS.has(name.toLowerCase())));

const tokenShaped = (provider, token) => typeof token === "string" && token !== "" && !/\s/.test(token) && (provider === "openai" ? !token.startsWith("sk-") : token.startsWith("sk-ant-oat"));

export function installSubscriptionCredentials({ ModelRuntime, entries, env = process.env, now = Date.now }) {
	const access = new Map(entries.map((row) => [row.provider, subscriptionAccess(row.provider, env)]));
	const issued = new Map(entries.map((row) => [row.provider, new Map([[access.get(row.provider), { connectionId: row.connectionId, generation: row.generation, token: access.get(row.provider) }]])]));
	for (const [provider, token] of access) {
		if (!tokenShaped(provider, token)) throw new Error("auth-snapshot-invalid");
	}
	const methods = new Map();
	for (const name of ["getAuth", "prepareRequest"]) {
		const original = ModelRuntime.prototype[name];
		if (typeof original !== "function" && entries.length > 0) throw new Error("auth-capability-unsupported");
		if (typeof original !== "function") continue;
		const wrapper = async function (model, options) {
			const provider = typeof model === "string" ? model : model?.provider;
			if (!access.has(provider)) return original.call(this, model, options);
			const token = access.get(provider);
			if (subscriptionRequestOverrides(options, token) || (typeof model === "object" && !validateSubscriptionRequest(model, entries, { now }))) throw new Error("auth-request-override");
			const result = await original.call(this, model, { ...options, apiKey: token });
			if (name === "getAuth") return result ? { ...result, auth: { ...result.auth, apiKey: token, headers: withoutAuthHeaders(result.auth?.headers) } } : result;
			if (!result || !validateSubscriptionRequest(result.model, entries, { now })) throw new Error("auth-request-override");
			return { ...result, model: { ...result.model, headers: withoutAuthHeaders(result.model.headers) }, options: { ...result.options, apiKey: token, headers: withoutAuthHeaders(result.options?.headers) } };
		};
		methods.set(name, { original, wrapper });
		ModelRuntime.prototype[name] = wrapper;
	}
	return {
		issued: (provider, token) => issued.get(provider)?.get(token) ?? null,
		current(provider) {
			const entry = entries.find((row) => row.provider === provider);
			if (!entry || !validateSubscriptionRequest({ provider, api: provider === "openai" ? "openai-responses" : "anthropic-messages", baseUrl: provider === "openai" ? "https://api.openai.com/v1" : "https://api.anthropic.com" }, entries, { now })) return null;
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
