import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";

/**
 * The requests whose token is renewed here, each as its route's `refreshFetch` says (subscription-routes.mjs, issue
 * #1397; today Claude's direct messages request, its bearer in `authorization`): a POST to that path on the route's
 * origin, whose header holds the scheme, a space and a token this job was issued, and that carries none of the `unless`
 * headers. Every other request, another route's included, goes out untouched.
 */
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const REFRESHED = Object.freeze(SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => subscriptionRoute(provider)).filter((route) => route.refreshFetch !== null).map((route) => Object.freeze({
	provider: route.provider,
	origin: new URL(route.baseUrl).origin,
	path: route.refreshFetch.path,
	header: route.refreshFetch.header,
	scheme: route.refreshFetch.scheme,
	token: new RegExp(`^${escaped(route.refreshFetch.scheme)} (.+)$`),
	unless: route.refreshFetch.unless,
})));

/** Replace only this connection's superseded access bearer, never its model, account or billing route. */
export function subscriptionRefreshFetch({ credentials, refresh = () => {}, fetch = globalThis.fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = () => performance.now(), checks = 20 }) {
	return async (input, init) => {
		let url;
		try { url = new URL(input); } catch { return fetch(input, init); }
		const route = REFRESHED.find((candidate) => url.origin === candidate.origin && url.pathname === candidate.path);
		if (!route || url.username || url.password || init?.method !== "POST" || typeof init.body !== "string") return fetch(input, init);
		const headers = new Headers(init.headers);
		const bearer = headers.get(route.header)?.match(route.token)?.[1];
		const admitted = credentials?.issued?.(route.provider, bearer);
		if (!admitted || route.unless.some((name) => headers.has(name))) return fetch(input, init);
		let sent = admitted;
		const update = () => {
			refresh();
			const next = credentials.current(route.provider);
			if (!next || next.connectionId !== sent.connectionId || next.generation <= sent.generation || next.token === sent.token) return false;
			sent = next;
			headers.set(route.header, `${route.scheme} ${next.token}`);
			return true;
		};
		// Request shaping may await after model admission. Catch a rotation during those awaits
		// at the transport boundary, leaving the already-checked body and every other header intact.
		update();
		init.signal?.throwIfAborted();
		const request = { ...init, headers };
		const response = await fetch(input, request);
		if (response.status !== 401) return response;
		const deadline = now() + 2000;
		// A 401 supplies no model output. It is retried ONCE only if the trusted drop proves this
		// very connection has a newer generation. A revoked current grant still returns the 401.
		for (let i = 0; i <= checks; i++) {
			init.signal?.throwIfAborted();
			if (now() >= deadline) return response;
			if (update()) {
				if (now() >= deadline) return response;
				void response.body?.cancel().catch(() => {});
				return fetch(input, { ...request, headers: new Headers(headers) });
			}
			if (i < checks) await sleep(100);
		}
		return response;
	};
}
