/** Exact subscription-policy parser shared with read-only metadata consumers. */
import { isAbsolute } from "node:path";
import { SUBSCRIPTION_CONNECTION_LIMIT } from "./subscription-limits.mjs";
import { AUTH_ID_RE, GOOGLE_CLIENT_ID_RE, authError } from "./auth-store.mjs";
import { COMMUNITY_AUTH_ADAPTERS } from "./community-auth-metadata.mjs";
import { MAX_USD_MICROS } from "./money.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";
/**
 * The providers a subscription connection may bind: the route table's (issue #1397). Issue #1155 reads them too: a job
 * routed to none needs no subscription authentication on any host.
 */
export const SUBSCRIPTION_PROVIDERS = SUBSCRIPTION_ROUTE_PROVIDERS;
const PROVIDERS = new Set(SUBSCRIPTION_PROVIDERS);
const onlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));

/**
 * Issue #1397: the store and injection modes the job path carries a subscription's access token in: a stand-in under
 * pi's `api_key` credential type, and pi's `apiKey` request option. A route of another mode (Google AI Ultra's OAuth
 * bearer in an `Authorization` header) signs in on its owner host, and every job on it is refused as
 * `auth-capability-unsupported` (auth-connections.mjs `check`), before anything is leased, until the job image carries
 * it; so nothing renews its token either, since a renewal runs only when a job needs one. The runner refuses such an
 * entry too (image/runner/src/community-auth-adapter.mjs `RUNNER_ROUTE_MODES`, held equal to this by a test). Here,
 * beside the parser, so the console reads the same rule (`jobCarriesRoute`).
 */
export const JOB_ROUTE_MODES = Object.freeze({ store: Object.freeze(["api_key"]), inject: Object.freeze(["apiKey"]) });
/** Whether a job can use a connection of `provider` (`JOB_ROUTE_MODES`). Throws for a provider with no route. */
export const jobCarriesRoute = (provider, modes = JOB_ROUTE_MODES) => modes.store.includes(subscriptionRoute(provider).store) && modes.inject.includes(subscriptionRoute(provider).inject);
/**
 * Whether any of `refs` (`provider/model`) is on a subscription provider no job can use yet (a Google AI Ultra plan), so
 * a resident's `auth-capability-unsupported` is said in that plan's words, and any other's as before.
 */
export const refsOnUncarriedRoute = (refs) => (Array.isArray(refs) ? refs : []).some((ref) => {
	const provider = typeof ref === "string" && ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : null;
	return SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && !jobCarriesRoute(provider);
});

/**
 * Issue #1397: the fields a connection row of a provider may carry besides `id`, `provider`, `adapter` and `ownerHost`.
 * A Google AI Ultra row names the Google OAuth client it signs in with and accepts Google's Unpaid Services terms, and
 * carries none of the others: its adapter is pi's own (no `root` or `digest`), Google reports no usage windows for the
 * plan (`quotaWindows`) and sells no extra usage on it (`extraUsageCreditMicros`). Every other provider's row keeps the
 * fields it always had, and neither Google field. doctor reads this to name a credit only where a row can set one.
 */
const GOOGLE_PROVIDER = "google-ai-ultra";
const GOOGLE_ROW_FIELDS = Object.freeze(["client", "acceptsGoogleUnpaidServicesTerms"]);
const ROW_FIELDS = Object.freeze(["root", "digest", "extraUsageCreditMicros", "quotaWindows"]);
export const connectionRowFields = (provider) => (provider === GOOGLE_PROVIDER ? GOOGLE_ROW_FIELDS : ROW_FIELDS);

/**
 * Issue #1397: the operator's own Google OAuth client for a Desktop app, `{ "id", "secret" }`. Bounded, so a row cannot
 * carry text a client could not be: an id is Google's `<project number>-<name>.apps.googleusercontent.com`
 * (auth-store.mjs `GOOGLE_CLIENT_ID_RE`, which the stored grant's `clientId` is held to as well), a secret is
 * base64url-ish (`GOCSPX-` and 28 characters today, 24 characters for older clients). The secret stays in the parsed
 * policy on the owner host; no status, snapshot or log line carries it.
 */
const GOOGLE_CLIENT_SECRET_RE = /^[A-Za-z0-9_-]{16,128}$/;
function googleClient(value) {
	// `"pi"` is pi's own client, which pi says Google approved for pi only (docs/subscription-auth.md says what that means
	// here, and OQ-064 what is not known). No
	// default: a row that names none is refused, so which client signs in is always the operator's written choice.
	if (value === "pi") return "pi";
	if (!value || typeof value !== "object" || Array.isArray(value) || !onlyKeys(value, ["id", "secret"]) || typeof value.id !== "string" || !GOOGLE_CLIENT_ID_RE.test(value.id) || typeof value.secret !== "string" || !GOOGLE_CLIENT_SECRET_RE.test(value.secret)) throw authError("auth-policy-google-client");
	return { id: value.id, secret: value.secret };
}

export function parseAuthConnections(text) {
	let value;
	try { value = typeof text === "string" ? JSON.parse(text) : text; } catch { throw authError("auth-policy-invalid"); }
	if (!value || value.version !== 1 || !onlyKeys(value, ["version", "connections", "bindings"]) || !Array.isArray(value.connections) || value.connections.length > SUBSCRIPTION_CONNECTION_LIMIT || !value.bindings || typeof value.bindings !== "object" || Array.isArray(value.bindings)) throw authError("auth-policy-invalid");
	const ids = new Set();
	const connections = value.connections.map((row) => {
		if (!row || !onlyKeys(row, ["id", "provider", "adapter", "ownerHost", ...ROW_FIELDS, ...GOOGLE_ROW_FIELDS]) || typeof row.id !== "string" || !AUTH_ID_RE.test(row.id) || ids.has(row.id) || !PROVIDERS.has(row.provider) || typeof row.ownerHost !== "string" || !AUTH_ID_RE.test(row.ownerHost)) throw authError("auth-policy-invalid");
		ids.add(row.id);
		const adapter = COMMUNITY_AUTH_ADAPTERS[row.adapter];
		if (!adapter || adapter.provider !== row.provider) throw authError("auth-adapter-unsupported");
		// A row holds only its own provider's fields (`connectionRowFields`): another provider's is refused, never ignored.
		const own = connectionRowFields(row.provider);
		if ([...ROW_FIELDS, ...GOOGLE_ROW_FIELDS].some((field) => !own.includes(field) && row[field] !== undefined)) throw authError("auth-policy-invalid");
		if (row.provider === GOOGLE_PROVIDER) {
			const client = googleClient(row.client);
			// The plan's requests follow Google's Unpaid Services terms (Google may log and review prompts and responses), so
			// the row says it accepts them in a field of its own, exactly `true`: missing, false or any other value is refused.
			if (row.acceptsGoogleUnpaidServicesTerms !== true) throw authError("auth-policy-unpaid-terms");
			return { id: row.id, provider: row.provider, adapter: row.adapter, ownerHost: row.ownerHost, client, acceptsGoogleUnpaidServicesTerms: true };
		}
		if (adapter.community && (typeof row.root !== "string" || !isAbsolute(row.root) || typeof row.digest !== "string" || !/^[a-f0-9]{64}$/.test(row.digest))) throw authError("auth-adapter-unapproved");
		if (!adapter.community && (row.root !== undefined || row.digest !== undefined)) throw authError("auth-policy-invalid");
		if (row.extraUsageCreditMicros !== undefined && (!Number.isSafeInteger(row.extraUsageCreditMicros) || row.extraUsageCreditMicros <= 0 || row.extraUsageCreditMicros > MAX_USD_MICROS)) throw authError("auth-policy-invalid");
		const quotaWindows = row.quotaWindows ?? ["five-hour", "seven-day"];
		if (!Array.isArray(quotaWindows) || quotaWindows.length > 2 || new Set(quotaWindows).size !== quotaWindows.length || quotaWindows.some((item) => !["five-hour", "seven-day"].includes(item))) throw authError("auth-policy-invalid");
		return { id: row.id, provider: row.provider, adapter: row.adapter, ownerHost: row.ownerHost, quotaWindows: [...quotaWindows], ...(row.extraUsageCreditMicros === undefined ? {} : { extraUsageCreditMicros: row.extraUsageCreditMicros }), ...(adapter.community ? { root: row.root, digest: row.digest } : {}) };
	});
	const bindings = {};
	for (const [provider, id] of Object.entries(value.bindings)) {
		if (!PROVIDERS.has(provider) || !connections.some((row) => row.id === id && row.provider === provider)) throw authError("auth-policy-invalid");
		bindings[provider] = id;
	}
	return { version: 1, connections, bindings };
}
