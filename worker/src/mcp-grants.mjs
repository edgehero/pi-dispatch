import { mcpTokenEnvName } from "./reserved-env.mjs";

/**
 * The access tokens a job is handed for the MCP servers this host is signed in to (issue #1264, REQ-MCP-HOST-SIGN-IN,
 * DES-MCP-HOST-SIGN-IN). `mcp-auth.mjs` keeps each sign-in and renews it; this is what a pickup makes of its answer.
 *
 * A grant is `{ server, binding, generation, expiresAt, renewAt, token }`: one server's CURRENT access token and when it ends,
 * never the refresh token or the client, which no function here is ever given. `binding` is the entry it was granted for, so
 * a server whose `url` changes under a running job hands it nothing more.
 */

/** What the store's closed codes come to for a job. A code not here is this host's own trouble, which another try may not meet. */
const REFUSED = Object.freeze({
	"mcp-auth-signed-out": ["mcp-sign-in-needed", "nobody is signed in to it on this host: pi-dispatch mcp login <server>, or Connections in the console"],
	"mcp-auth-reauth-required": ["mcp-sign-in-ended", "its vendor ended the sign-in, or its token ran out and cannot be renewed: sign in again"],
	"mcp-auth-token-too-short": ["mcp-sign-in-ended", "its vendor's tokens now last under 10 minutes, too short to keep a job on"],
	"mcp-auth-token-unusable": ["mcp-sign-in-ended", "its vendor renewed the sign-in with a token no job can carry"],
	"mcp-auth-changed": ["mcp-sign-in-changed", "its url, host or scopes changed in mcp.json since someone signed in: sign in again"],
});
/** The codes that say only that the vendor did not answer: tried again, and said as a reason once no try is left. */
const UNCONFIRMED = new Set(["mcp-auth-refresh-uncertain", "mcp-auth-unreachable"]);

/**
 * `mcpGrantsFor(service, servers, { grants, signal })` -> `{ ok: true, grants }`, `{ refused, name, why }` (determinate, a
 * person has to act), or `{ unavailable, name, unconfirmed }` (another try may do better, as where the entry changed since the
 * caller read it). `grants`, each `{ server, binding }`, holds each token to the entry the caller read.
 */
export async function mcpGrantsFor(service, servers, { grants = null, signal } = {}) {
	const out = [];
	for (const name of servers) {
		const before = grants?.find((grant) => grant.server === name) ?? null;
		const read = await service.snapshot(name, { signal, ...(before ? { binding: before.binding } : {}) });
		if (read.ok) { out.push(read.snapshot); continue; }
		if (read.unavailable !== true && Object.hasOwn(REFUSED, read.reason)) {
			const [refused, why] = REFUSED[read.reason];
			return { refused, name, why };
		}
		return { unavailable: read.reason, name, unconfirmed: UNCONFIRMED.has(read.reason) };
	}
	return { ok: true, grants: out };
}

/** The variables the grants travel in, by name: `PI_DISPATCH_MCP_TOKEN_<SERVER>`, which only the worker writes. */
export const mcpTokenEnv = (grants) => Object.fromEntries((Array.isArray(grants) ? grants : []).map((grant) => [mcpTokenEnvName(grant.server), grant.token]));

/** Whether a grant ends by itself, so that a job holding it needs the renewals of `credential-refresh.mjs`. */
export const mcpGrantEnds = (grant) => grant.expiresAt !== null;
