/**
 * The one way a sign-in to an MCP server leaves this host (issue #1264, `mcp-auth.mjs`): discovery, client
 * registration, the code exchange, a renewal and a revocation. Every address in them but the first is chosen by the
 * server an operator named, so a hostile or taken-over one could point the worker's own network position at something
 * only this host reaches (a cloud metadata address, a router, a service on loopback). So each request:
 *   - is https, to a url with no user name or password;
 *   - follows no redirect (a token request that did would post a secret wherever the answer says);
 *   - goes to a public address: the name is resolved ONCE and the connection made to the very addresses judged, in the
 *     connector's own lookup, so an answer that changes between a check and the connect cannot pass (DNS rebinding);
 *   - is bounded in time and in the size of its answer.
 * With an egress proxy for the worker itself (`HTTPS_PROXY`), the proxy resolves the name, so there only an address
 * written in the url can be judged; the proxy's own rules are then the boundary.
 */
import { lookup as dnsLookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import { Agent, ProxyAgent, fetch as undiciFetch } from "undici";
import { authError } from "./auth-store.mjs";

export const MCP_AUTH_TIMEOUT_MS = 15_000;
export const MCP_AUTH_MAX_BYTES = 256 * 1024;

/** Every range that is not a public unicast address (the IANA special-purpose registries). */
const REFUSED = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]]) REFUSED.addSubnet(net, bits, "ipv4");
/** Public IPv6 is 2000::/3 alone; inside it, the ranges that carry another address or are documentation. */
const GLOBAL6 = new BlockList();
GLOBAL6.addSubnet("2000::", 3, "ipv6");
const REFUSED6 = new BlockList();
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) REFUSED6.addSubnet(net, bits, "ipv6");

/** Whether `address` is a public one a sign-in may connect to. */
export function publicAddress(address) {
	const family = isIP(address);
	if (family === 4) return !REFUSED.check(address, "ipv4");
	if (family === 6) return GLOBAL6.check(address, "ipv6") && !REFUSED6.check(address, "ipv6");
	return false;
}

/** The connector's lookup: every address the name has must be public, and the connection goes to one of these. */
export function publicLookup(lookup = dnsLookup) {
	return (hostname, options, callback) => {
		lookup(hostname, { ...options, all: true }, (error, addresses) => {
			if (error) return callback(error);
			const list = Array.isArray(addresses) ? addresses : [];
			if (list.length === 0 || !list.every((entry) => publicAddress(entry?.address))) return callback(authError("mcp-auth-address-refused"));
			if (options?.all) return callback(null, list);
			return callback(null, list[0].address, list[0].family);
		});
	};
}

/** Why `value` is no address a sign-in may use, or null. */
export function authUrlProblem(value) {
	if (!URL.canParse(String(value))) return "mcp-auth-address-refused";
	const url = new URL(String(value));
	if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return "mcp-auth-address-refused";
	const host = url.hostname.replace(/^\[|\]$|\.$/g, "");
	if (isIP(host) !== 0 && !publicAddress(host)) return "mcp-auth-address-refused";
	if (host === "localhost" || host.endsWith(".localhost")) return "mcp-auth-address-refused";
	return null;
}

/**
 * Errors that say the request never left: the vendor saw nothing, so what it would have done has not happened. A certificate that is refused ends
 * the connection before anything is asked over it (issue #1756): a machine that starts with its clock behind meets one that is "not yet valid".
 */
const NOT_SENT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT", "mcp-auth-address-refused", "ERR_TLS_CERT_ALTNAME_INVALID", "HOSTNAME_MISMATCH", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT"]);
const CERTIFICATE_RE = /^(?:CERT|UNABLE_TO)_[A-Z_]+$/;
export const neverSent = (error) => {
	for (let at = error, i = 0; at && i < 5; at = at.cause, i += 1) if (NOT_SENT.has(at.code) || CERTIFICATE_RE.test(String(at.code))) return true;
	return false;
};

function noProxyFor(host, list) {
	return String(list ?? "").split(",").map((entry) => entry.trim().toLowerCase().replace(/^\*?\./, "").replace(/:\d+$/, "")).filter(Boolean)
		.some((entry) => entry === "*" || host === entry || host.endsWith(`.${entry}`));
}

/**
 * `fetch` for a sign-in. Each call has its own dispatcher, closed with the answer read, so a changed address is asked
 * again and nothing is kept open between a sign-in and its next renewal.
 */
export function makeMcpAuthFetch({ env = process.env, request = undiciFetch, lookup = dnsLookup, timeoutMs = MCP_AUTH_TIMEOUT_MS, maxBytes = MCP_AUTH_MAX_BYTES } = {}) {
	// env-internal HTTPS_PROXY: the host's own convention for outgoing requests, not a setting of pi-dispatch's.
	// env-internal NO_PROXY: the same convention's exceptions.
	const proxy = env.HTTPS_PROXY ?? env.https_proxy ?? null;
	return async (input, init = {}) => {
		const url = new URL(String(input));
		const problem = authUrlProblem(url);
		if (problem) throw authError(problem);
		const proxied = proxy && !noProxyFor(url.hostname.toLowerCase(), env.NO_PROXY ?? env.no_proxy);
		const dispatcher = proxied ? new ProxyAgent(proxy) : new Agent({ connect: { lookup: publicLookup(lookup), timeout: timeoutMs } });
		const timeout = AbortSignal.timeout(timeoutMs);
		const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
		try {
			const response = await request(url, { ...init, headers: Object.fromEntries(new Headers(init.headers)), body: init.body === undefined ? undefined : String(init.body), signal, redirect: "manual", dispatcher });
			if (response.status >= 300 && response.status < 400) throw authError("mcp-auth-redirect-refused", { uncertain: true });
			const chunks = [];
			let size = 0;
			if (response.body) for await (const chunk of response.body) {
				size += chunk.byteLength;
				if (size > maxBytes) throw authError("mcp-auth-answer-too-long", { uncertain: true });
				chunks.push(chunk);
			}
			const empty = [101, 204, 205, 304].includes(response.status);
			return new Response(empty ? null : Buffer.concat(chunks), { status: response.status, headers: Object.fromEntries(response.headers) });
		} finally {
			void Promise.resolve(dispatcher.destroy?.()).catch(() => {});
		}
	};
}
