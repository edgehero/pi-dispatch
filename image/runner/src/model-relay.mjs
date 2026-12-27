/**
 * A job's model calls through the host's relay (issue #1311, `INT-MODEL-RELAY`).
 *
 * The job holds a token of its own under the provider's key variable, never the key. The provider would refuse that token, so a call
 * that carries it is sent to the relay instead, which puts the key on.
 *
 * It is done at `fetch`, under pi, and not in a model's `baseUrl`: pi reads that address to decide what a provider can do (its cache
 * lifetimes, its output cap's field), and the cost guard to decide what it can trust. With another address there, both would judge
 * another server. Here nothing above the request changes. A request that carries any other key goes where it was going.
 *
 * `installModelRelay` runs before pi loads, in the runner and in every pi child (child-preload.mjs). pi's own CLI replaces the
 * global `fetch` as it starts, so what is set there later is wrapped too.
 */

import { readCredentialDrop } from "./credential-refresh.mjs";
import { configError } from "./outcome.mjs";

/** Says that a call came from pi, which the run's meter counts, and not from another program that found the token. The relay takes it off. */
export const RELAY_CALL_HEADER = "x-pi-dispatch-model-call";
export const RELAY_TOKEN_RE = /^pdr_[A-Za-z0-9_-]{43}$/;
/** Each relayed provider's one origin. The worker's `RELAY_PROVIDERS`, held equal by model-relay-contract.test.mjs. */
export const RELAY_ORIGINS = Object.freeze({ anthropic: "https://api.anthropic.com", openai: "https://api.openai.com", openrouter: "https://openrouter.ai" });

/** `PI_JOB_MODEL_RELAY`, or null where this job has no relay. Anything the worker does not write is a config error, never a job with no relay. */
export function parseModelRelay(value) {
	if (value === undefined || value === "") return null;
	let relay;
	try {
		relay = JSON.parse(value);
		const url = new URL(relay.url);
		if (url.protocol !== "http:" || url.origin !== relay.url || !Array.isArray(relay.providers) || relay.providers.length === 0 || !relay.providers.every((name) => Object.hasOwn(RELAY_ORIGINS, name))) relay = null;
	} catch {
		relay = null;
	}
	if (relay === null) throw configError("PI_JOB_MODEL_RELAY is not one the worker writes");
	return { url: relay.url, providers: [...relay.providers] };
}

/** The header of a request that holds a relay token, or null. */
function tokenHeader(headers) {
	if (RELAY_TOKEN_RE.test(headers.get("x-api-key") ?? "")) return "x-api-key";
	return RELAY_TOKEN_RE.test(/^Bearer (\S+)$/i.exec(headers.get("authorization") ?? "")?.[1] ?? "") ? "authorization" : null;
}

/**
 * `inner`, with a relayed provider's calls sent to the relay. `newest()` is the token as the worker last wrote it: a job that waited
 * for an answer goes on with another one, and a client built before that still sends the first.
 */
export function relayFetch(inner, relay, newest) {
	const byOrigin = new Map(relay.providers.map((name) => [RELAY_ORIGINS[name], name]));
	return async function fetch(input, init) {
		const asked = typeof input === "object" && input !== null && !(input instanceof URL) && typeof input.url === "string" ? input : null;
		let url;
		try {
			url = new URL(asked?.url ?? input);
		} catch {
			return inner(input, init);
		}
		const provider = byOrigin.get(url.origin);
		if (provider === undefined) return inner(input, init);
		const headers = new Headers(init?.headers ?? asked?.headers);
		const header = tokenHeader(headers);
		if (header === null) return inner(input, init);
		const token = newest();
		if (token !== null) headers.set(header, header === "authorization" ? `Bearer ${token}` : token);
		headers.set(RELAY_CALL_HEADER, "1");
		const to = `${relay.url}/${provider}${url.pathname}${url.search}`;
		const plain = Object.fromEntries(headers);
		if (asked === null) return inner(to, { ...init, headers: plain });
		// A Request's own parts, read out: a copy made from one keeps headers that cannot be set again on every fetch.
		const body = init?.body ?? (asked.body ? await asked.arrayBuffer() : undefined);
		return inner(to, { method: asked.method, signal: asked.signal, ...init, headers: plain, ...(body !== undefined ? { body } : {}) });
	};
}

/**
 * Put it under this process's `fetch`, and with `pin` under whatever is set there later too. Each value set is wrapped around itself,
 * so a wrapper that calls the one before it still ends at the real one. `pin` is for the runner and pi's own CLI alone: in a
 * script that uses pi as a library, a test that sets a `fetch` of its own has to find that one there. Gives back whether there is a relay.
 */
export function installModelRelay({ env = process.env, target = globalThis, pin = true, newest = () => readCredentialDrop()?.relay?.token ?? null } = {}) {
	// env-internal PI_JOB_MODEL_RELAY: written by the worker into the job's closed env map, and kept there for the job's own pi children.
	const relay = parseModelRelay(env.PI_JOB_MODEL_RELAY);
	if (relay === null) return false;
	const ours = new WeakSet();
	const wrap = (inner) => {
		if (typeof inner !== "function" || ours.has(inner)) return inner;
		const outer = relayFetch(inner, relay, newest);
		ours.add(outer);
		return outer;
	};
	let current = wrap(target.fetch);
	if (!pin) {
		target.fetch = current;
		return true;
	}
	Object.defineProperty(target, "fetch", {
		configurable: true,
		enumerable: true,
		get: () => current,
		set: (value) => {
			current = wrap(value);
		},
	});
	return true;
}
