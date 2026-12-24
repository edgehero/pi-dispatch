/**
 * What a worker says of its sign-ins to MCP servers, on its registry row (issue #1264, `INT-HOST-REGISTRY-CONTRACT`, field
 * `mcpSignIns`): one row per server, names, closed words and instants alone. Never a token, a client id, a scope or a
 * path. This module imports nothing, so the console's page and the worker read one grammar.
 *
 * A host that has none publishes `[]`; a worker from before the field publishes nothing, which reads as null: that is
 * how the console tells "no sign-in" from "this host cannot sign in yet".
 */

/**
 * `connected`; `refresh-uncertain`, a renewal whose answer never came, still in use; `reauth-required`, the vendor ended
 * it; `disconnected`; `changed`, the entry was edited since the sign-in, so its token is not used; `left-over`, a sign-in
 * this host still holds for a server whose entry is gone or names another host; `other-host`; `unavailable`, its file
 * could not be read.
 */
export const MCP_SIGN_IN_STATES = Object.freeze(["connected", "disconnected", "reauth-required", "refresh-uncertain", "changed", "left-over", "other-host", "unavailable"]);
export const MCP_SIGN_INS_MAX = 32;
/** Where every sign-in returns: one fixed address, since a vendor that takes an app of your own compares it as text. */
export const MCP_SIGN_IN_PORT = 47264;
export const MCP_SIGN_IN_REDIRECT = `http://127.0.0.1:${MCP_SIGN_IN_PORT}/callback`;
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SITE_RE = /^[A-Za-z0-9.-]{1,253}(?::\d{1,5})?$/;
const at = (value) => (Number.isSafeInteger(value) && value > 0 && value <= 8.64e15 ? value : null);
const flag = (value) => (typeof value === "boolean" ? value : null);

function rowOf(raw) {
	if (raw === null || typeof raw !== "object" || !NAME_RE.test(raw.server ?? "") || !HOST_RE.test(raw.ownerHost ?? "") || !MCP_SIGN_IN_STATES.includes(raw.state)) return null;
	return { server: raw.server, ownerHost: raw.ownerHost, state: raw.state, where: SITE_RE.test(raw.where ?? "") ? raw.where : null, issuer: SITE_RE.test(raw.issuer ?? "") ? raw.issuer : null, signedInAt: at(raw.signedInAt), lastRefreshAt: at(raw.lastRefreshAt), expiresAt: at(raw.expiresAt), lifetimeMs: at(raw.lifetimeMs), renewable: flag(raw.renewable), revocable: flag(raw.revocable) };
}

/** The registry field: the rows as JSON, at most `MCP_SIGN_INS_MAX` of them. */
export const mcpSignInsField = (rows) => JSON.stringify((Array.isArray(rows) ? rows : []).map(rowOf).filter(Boolean).slice(0, MCP_SIGN_INS_MAX));

/** The field read back: the rows, or null for a worker that publishes none, or a value that is not one. */
export function parseMcpSignIns(raw) {
	if (typeof raw !== "string" || raw === "" || raw.length > MCP_SIGN_INS_MAX * 1024) return null;
	try {
		const rows = JSON.parse(raw);
		return Array.isArray(rows) ? rows.slice(0, MCP_SIGN_INS_MAX).map(rowOf).filter(Boolean) : null;
	} catch { return null; }
}

/** What each failure means and what to do, at the terminal and in the console's sign-in box; any other is its code alone. */
export const MCP_AUTH_WORDS = Object.freeze({
	"mcp-auth-server-unknown": "mcp.json has no such server",
	"mcp-auth-no-sign-in": "that server's entry has no `signIn`: add `\"signIn\": { \"host\": \"<this worker's name>\" }`",
	"mcp-auth-other-host": "another host holds that server's sign-in: run this there",
	"mcp-auth-config-unreadable": "mcp.json could not be read: `pi-dispatch doctor` says why",
	"mcp-auth-discovery-failed": "the server did not say where to sign in",
	"mcp-auth-address-refused": "the server named an address that is not a public https one, so nothing was sent there",
	"mcp-auth-redirect-refused": "the vendor answered with a redirect, which a sign-in does not follow",
	"mcp-auth-registration-refused": "the vendor refused to register pi-dispatch",
	"mcp-auth-client-invalid": "that client id or secret is not one",
	"mcp-auth-unsupported": "the vendor's sign-in lacks something pi-dispatch needs (a code sign-in with PKCE)",
	"mcp-auth-answer-refused": "the address was not the one this sign-in ended on, or the vendor said no: start again",
	"mcp-auth-exchange-refused": "the vendor did not give a token for the sign-in",
	"mcp-auth-client-refused": "the vendor no longer knows the app this host had there, which is now set aside: sign in again to make or name another",
	"mcp-auth-token-unusable": "the vendor's token is not one a job can carry",
	"mcp-auth-token-too-short": "the vendor's tokens last under 10 minutes, too short to keep a job on",
	"mcp-auth-changed": "the server or its entry changed since the preview: look again",
	"auth-store-invalid": "the file that holds this sign-in is damaged: sign in again, which replaces it",
	"auth-store-permissions": "others may read the folder that holds sign-ins, or it is not yours: correct its owner and permissions",
	"auth-store-location": "the folder for sign-ins would lie inside the overlay, the jobs folder or the sandbox folder: set PI_AUTH_STORE_DIR elsewhere",
	"auth-login-cancelled": "it was cancelled or ran out of time",
	"auth-terminal-required": "it needs a terminal to ask you in",
});
