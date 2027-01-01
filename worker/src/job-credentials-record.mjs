/**
 * The record's `credentials` (issue #1311, INT-RUN-HISTORY-FILE-CONTRACT): its closed words and its rebuild, apart from what fills it
 * (`job-credentials.mjs`), because the console reads records too and needs none of the environment's rules.
 */

/**
 * What a job held for a model provider: a token of its own for this machine's relay, the key itself, a placeholder its venue fills in
 * outside the sandbox, a subscription's access token (never the sign-in that renews it), or nothing, for an endpoint that takes no key.
 * `apart` (issue #1843): nothing either, because the agent signs in by itself, as a user of its own that the job can't look into.
 */
export const MODEL_CREDENTIALS_HELD = Object.freeze(["relay", "key", "placeholder", "lease", "keyless", "apart"]);
/** Whose forge token it was: the GitHub App's own, minted for the run, a token the operator made, or the host's own `gh` login. */
export const FORGE_TOKEN_SOURCES = Object.freeze(["app", "pat", "gh"]);
/** As many names as a record keeps of each kind; `more` counts the rest. */
export const CREDENTIAL_NAMES_MAX = 64;

const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MCP_SERVER = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const PROVIDERS_MAX = 16;

/**
 * `credentials` REBUILT for a record, or null when there is nothing to say. `bundled` are the variables that came from a project's secret
 * bundle, which the record's own `bundle` names, so `secrets` holds the automation's alone. `layered` says that the venue's own layer
 * keeps the values: what the job's environment names is a placeholder there.
 */
export function recordedCredentials(value, { bundled = [], layered = false } = {}) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const model = (Array.isArray(value.model) ? value.model : [])
		.filter((row) => row !== null && typeof row === "object" && typeof row.provider === "string" && PROVIDER_ID.test(row.provider) && MODEL_CREDENTIALS_HELD.includes(row.held))
		.slice(0, PROVIDERS_MAX)
		.map((row) => ({ provider: row.provider, held: layered && row.held === "key" ? "placeholder" : row.held }));
	const names = (key, leave = []) => {
		const all = [...new Set((Array.isArray(value[key]) ? value[key] : []).filter((name) => typeof name === "string" && VARIABLE.test(name) && !leave.includes(name)))].sort();
		const before = Number.isSafeInteger(value.more?.[key]) && value.more[key] > 0 ? value.more[key] : 0;
		return { kept: all.slice(0, CREDENTIAL_NAMES_MAX), more: Math.max(0, all.length - CREDENTIAL_NAMES_MAX) + before };
	};
	const secrets = names("secrets", bundled), forwarded = names("forwarded");
	const mcp = [...new Set((Array.isArray(value.mcp) ? value.mcp : []).filter((name) => typeof name === "string" && MCP_SERVER.test(name)))].slice(0, CREDENTIAL_NAMES_MAX);
	const more = { ...(secrets.more > 0 ? { secrets: secrets.more } : {}), ...(forwarded.more > 0 ? { forwarded: forwarded.more } : {}) };
	const out = {
		...(model.length > 0 ? { model } : {}),
		...(FORGE_TOKEN_SOURCES.includes(value.forge) ? { forge: value.forge } : {}),
		...(mcp.length > 0 ? { mcp } : {}),
		...(secrets.kept.length > 0 ? { secrets: secrets.kept } : {}),
		...(forwarded.kept.length > 0 ? { forwarded: forwarded.kept } : {}),
		...(Object.keys(more).length > 0 ? { more } : {}),
	};
	return Object.keys(out).length > 0 ? out : null;
}

/** The same for a reader who may not know the names: the words as they are, and how many of each. A viewer and an agent get this one. */
export function countedCredentials(value) {
	const c = recordedCredentials(value);
	if (c === null) return null;
	const of = (key) => (c[key]?.length ?? 0) + (c.more?.[key] ?? 0);
	return { ...(c.model ? { model: c.model } : {}), ...(c.forge ? { forge: c.forge } : {}), ...(c.mcp ? { mcp: c.mcp.length } : {}), secrets: of("secrets"), forwarded: of("forwarded") };
}
