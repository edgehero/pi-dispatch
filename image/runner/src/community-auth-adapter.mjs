import { COMMUNITY_AUTH_ADAPTERS } from "./community-auth-metadata.mjs";
/** Host-approved community sources are rechecked inside the container before extension code is loaded. */
import { verifyCommunityAuthAdapter } from "./community-auth-patches.mjs";
export { verifyCommunityAuthAdapter as verifyRunnerCommunityAuthAdapter } from "./community-auth-patches.mjs";

// A rolling lease must remain usable until the provider allows its renewal. The former five-minute
// request floor left only one minute after OpenAI's six-minute refresh boundary, less than delivery can take.
// The worker's subscriptionLease capability gate and its own margin are held to this value by a test.
export const SUBSCRIPTION_ACCESS_MARGIN_MS = 60_000;

export function validateSubscriptionRequest({ provider, api, baseUrl }, entries, { now = () => Date.now() } = {}) {
	const entry = entries.find((row) => row.provider === provider);
	if (!entry) return true;
	if (!Number.isSafeInteger(entry.expiresAt) || !Number.isSafeInteger(entry.deadlineAt) || entry.deadlineAt <= now() || entry.expiresAt <= now() + SUBSCRIPTION_ACCESS_MARGIN_MS || entry.expiresAt <= entry.deadlineAt) return false;
	return api === (provider === "openai" ? "openai-responses" : "anthropic-messages") && baseUrl?.replace(/\/$/, "") === (provider === "openai" ? "https://api.openai.com/v1" : "https://api.anthropic.com");
}

export function verifySubscriptionAuthEntries(entries, { now = () => Date.now(), verify = verifyCommunityAuthAdapter } = {}) {
	if (!Array.isArray(entries) || entries.length > 2) throw new Error("auth-snapshot-invalid");
	const providers = new Set();
	for (const row of entries) {
		if (!row || !["openai", "anthropic"].includes(row.provider) || providers.has(row.provider) || !Number.isSafeInteger(row.generation) || row.generation < 0 || typeof row.connectionId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(row.connectionId)) throw new Error("auth-snapshot-invalid");
		providers.add(row.provider);
		if (!validateSubscriptionRequest({ provider: row.provider, api: row.provider === "openai" ? "openai-responses" : "anthropic-messages", baseUrl: row.provider === "openai" ? "https://api.openai.com/v1" : "https://api.anthropic.com" }, entries, { now })) throw new Error("auth-snapshot-expired");
		if (COMMUNITY_AUTH_ADAPTERS[row.adapter]?.provider !== row.provider) throw new Error("auth-adapter-unsupported");
		if (row.provider === "anthropic") verify({ adapter: row.adapter, root: row.root, digest: row.digest });
	}
	return entries;
}

/** A stage receipt is not proof that pi loaded its provider. Registrations are checked before inference. */
export function installSubscriptionRegistrationGuard({ ModelRuntime, entries }) {
	const expected = new Map(entries.map((row) => [row.provider, row.adapter]));
	const marker = Symbol.for("pi-dispatch.subscription-adapter");
	const selected = new WeakMap();
	const originals = new Map();
	const wrappers = new Map();
	const conflicts = new Set();
	let sealed = false;
	let sealedRuntime = null;
	const unmirrors = new Set();
	function validConfig(provider, config) { return typeof config?.streamSimple === "function" && config.streamSimple[marker] === expected.get(provider) && config.api === "anthropic-messages" && (config.baseUrl === undefined || config.baseUrl === "https://api.anthropic.com") && !["apiKey", "headers", "authHeader", "models", "refreshModels", "images", "classifiers"].some((key) => config[key] !== undefined); }
	function refuse(provider) { conflicts.add(provider); throw new Error("auth-adapter-conflicting"); }
	for (const name of ["registerProvider", "registerNativeProvider", "unregisterProvider"]) {
		const original = ModelRuntime?.prototype?.[name];
		if (typeof original !== "function") throw new Error("auth-adapter-unavailable");
		const wrapper = function (providerOrId, config) {
			const provider = name === "registerNativeProvider" ? providerOrId?.id : providerOrId;
			if (!expected.has(provider)) return original.apply(this, arguments);
			if (sealed || provider === "openai" || name === "registerNativeProvider") return refuse(provider);
			if (name === "unregisterProvider") { selected.get(this)?.delete(provider); return original.apply(this, arguments); }
			const stream = config?.streamSimple;
			if (!validConfig(provider, config)) return refuse(provider);
			const result = original.apply(this, arguments);
			if (!selected.has(this)) selected.set(this, new Map());
			selected.get(this).set(provider, stream);
			return result;
		};
		originals.set(name, original);
		wrappers.set(name, wrapper);
		ModelRuntime.prototype[name] = wrapper;
	}
	function actual(runtime, provider) {
		if (typeof runtime?.getRegisteredProviderConfig !== "function" || typeof runtime?.getRegisteredProviderIds !== "function") return false;
		if (provider === "openai") return runtime.getRegisteredProviderConfig(provider) === undefined && !runtime.getRegisteredProviderIds().includes(provider);
		const stream = selected.get(runtime)?.get(provider);
		const config = runtime.getRegisteredProviderConfig(provider);
		return typeof stream === "function" && validConfig(provider, config) && config.streamSimple === stream;
	}
	for (const name of ["stream", "streamSimple", "streamDeferred", "classify", "generateImages"]) {
		const original = ModelRuntime?.prototype?.[name];
		if (typeof original !== "function") continue;
		const wrapper = function (model) {
			const provider = model?.provider;
			if (expected.has(provider) && (!sealed || conflicts.has(provider) || !actual(this, provider))) throw new Error("auth-adapter-conflicting");
			return original.apply(this, arguments);
		};
		originals.set(name, original); wrappers.set(name, wrapper); ModelRuntime.prototype[name] = wrapper;
	}
	return {
		seal(runtime) {
			if (conflicts.size || [...expected.keys()].some((provider) => !actual(runtime, provider))) throw new Error("auth-adapter-conflicting");
			sealedRuntime = runtime;
			sealed = true;
		},
		admitted(provider) {
			if (!expected.has(provider)) return true;
			if (!sealed || conflicts.has(provider) || !actual(sealedRuntime, provider)) return false;
			return true;
		},
		/**
		 * Issue #1245: a second pi runtime in this process (the fleet chat's harness builds one per conversation) gets the
		 * approved adapter's transport, the very object the sealed runtime composed, and nothing else. Until the returned
		 * function is called, each runtime `ModelRuntime.create` makes is given it as it is made; any later registration
		 * there is refused as anywhere else. `openai` needs nothing: its check is that no runtime registers it at all.
		 * Refused before the seal and after a conflict.
		 */
		mirrorCreated() {
			if (!sealed || conflicts.size || [...expected.keys()].some((provider) => !actual(sealedRuntime, provider))) throw new Error("auth-adapter-conflicting");
			const create = ModelRuntime.create;
			if (typeof create !== "function") throw new Error("auth-adapter-unavailable");
			const mirror = (runtime) => {
				for (const provider of expected.keys()) {
					if (provider === "openai") continue;
					if (conflicts.size || !actual(sealedRuntime, provider)) throw new Error("auth-adapter-conflicting");
					const config = sealedRuntime.getRegisteredProviderConfig(provider);
					originals.get("registerProvider").call(runtime, provider, config);
					if (!selected.has(runtime)) selected.set(runtime, new Map());
					selected.get(runtime).set(provider, config.streamSimple);
				}
				return runtime;
			};
			const wrapper = async function (...args) { return mirror(await create.apply(this, args)); };
			ModelRuntime.create = wrapper;
			const unmirror = () => { unmirrors.delete(unmirror); if (ModelRuntime.create === wrapper) ModelRuntime.create = create; };
			unmirrors.add(unmirror);
			return unmirror;
		},
		uninstall() {
			for (const unmirror of [...unmirrors]) unmirror();
			for (const [name, original] of originals) if (ModelRuntime.prototype[name] === wrappers.get(name)) ModelRuntime.prototype[name] = original;
		},
	};
}
