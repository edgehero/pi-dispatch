/**
 * What a worker says of its sign-ins to MCP servers, on its registry row (issue #1264, `INT-WORKER-REGISTRY`, field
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
