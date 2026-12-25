/** Exact subscription-policy parser shared with read-only metadata consumers. */
import { isAbsolute } from "node:path";
import { SUBSCRIPTION_CONNECTION_LIMIT } from "./subscription-limits.mjs";
import { AUTH_ID_RE, GOOGLE_CLIENT_ID_RE, authError } from "./auth-store.mjs";
import { COMMUNITY_AUTH_ADAPTERS } from "./community-auth-metadata.mjs";
import { MAX_USD_MICROS } from "./money.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";
import { outOfSight } from "./unseen.mjs";
import { CREDIT_PROVIDERS, creditOf } from "./plan-credit.mjs";
/**
 * The providers a subscription connection may bind: the route table's (issue #1397). Issue #1155 reads them too: a job
 * routed to none needs no subscription authentication on any host.
 */
export const SUBSCRIPTION_PROVIDERS = SUBSCRIPTION_ROUTE_PROVIDERS;
const PROVIDERS = new Set(SUBSCRIPTION_PROVIDERS);
const onlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));

/**
 * Issue #1397: the (store, inject) pairs the job path carries a subscription's access token in: pi's `api_key` credential
 * type with pi's `apiKey` request option (ChatGPT, Claude), and an `oauth` stand-in with the token as the `Authorization`
 * bearer of each request (Google AI Ultra, on an image that declares `googleAiUltraAuth`, which the preflight asks of
 * such a job: image-preflight.mjs). Pairs, since each store goes with its own injection. A route of any other pair is
 * refused as `auth-capability-unsupported` (auth-connections.mjs `check`), before anything is leased. The runner refuses
 * such an entry too (image/runner/src/community-auth-adapter.mjs `RUNNER_ROUTE_MODES`, held equal to this by a test).
 * Here, beside the parser, so the console reads the same rule (`jobCarriesRoute`).
 */
export const JOB_ROUTE_MODES = Object.freeze([Object.freeze({ store: "api_key", inject: "apiKey" }), Object.freeze({ store: "oauth", inject: "authorization" })]);
/** Whether a job can use a connection of `provider`: its route's (store, inject) pair is one of `modes`. Throws for a provider with no route. */
export const jobCarriesRoute = (provider, modes = JOB_ROUTE_MODES) => modes.some((mode) => mode.store === subscriptionRoute(provider).store && mode.inject === subscriptionRoute(provider).inject);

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
 * Issue #1605: what a person writes beside a login for people to read, on a row of any provider: what they call it (`name`,
 * one login's alone in a file) and which plan it is (`plan`). They choose nothing: no login is picked, admitted or refused
 * by them. Both are an operator's words, so they go to no viewer, agent, log or record. They need version 2 of the file:
 * a worker from before them refuses the file whole, as it refuses any field it does not know, and never runs on half of it.
 */
export const CONNECTION_TEXT_FIELDS = Object.freeze(["name", "plan"]);
export const CONNECTION_NAME_MAX = 60;
export const CONNECTION_PLAN_MAX = 40;
/**
 * Issue #1605: `next`, the logins that stand in for each other: per provider an ordered list of two or more login ids of this file,
 * and `acceptsNextLoginTerms`, in which a person says they read the terms of those plans and that they allow it. Off when absent.
 * A list without the field exactly `true` is refused, never ignored. It needs version 2.
 */
export const NEXT_LOGINS_MAX = 16;
function nextLoginsOf(value, connections) {
	if (value === undefined) return {};
	if (value === null || typeof value !== "object" || Array.isArray(value)) throw authError("auth-policy-invalid");
	return Object.fromEntries(Object.entries(value).map(([provider, list]) => {
		if (!PROVIDERS.has(provider) || list === null || typeof list !== "object" || Array.isArray(list) || !onlyKeys(list, ["logins", "acceptsNextLoginTerms"])) throw authError("auth-policy-invalid");
		if (list.acceptsNextLoginTerms !== true) throw authError("auth-policy-next-terms");
		const { logins } = list;
		if (!Array.isArray(logins) || logins.length < 2 || logins.length > NEXT_LOGINS_MAX || new Set(logins).size !== logins.length || !logins.every((id) => connections.some((row) => row.id === id && row.provider === provider))) throw authError("auth-policy-invalid");
		return [provider, { logins: [...logins], acceptsNextLoginTerms: true }];
	}));
}

/**
 * Issue #1606: `credit`, the API credit that comes with a login's plan (plan-credit.mjs `creditOf` says what it holds), on a Claude or
 * a ChatGPT row alone. It says, exactly `true`, that no paid credits are behind the key: the amount a person writes is then all there
 * is to spend. Two rows never name one key. One that is not so refuses the file as `auth-policy-credit`. It needs version 2, as the
 * fields above do.
 */
function creditField(row, keys) {
	if (row.credit === undefined) return {};
	const credit = CREDIT_PROVIDERS.includes(row.provider) ? creditOf(row.credit) : null;
	if (credit === null || keys.has(credit.key)) throw authError("auth-policy-credit");
	keys.add(credit.key);
	return { credit };
}

/** The file versions this build reads. A file is written as the lowest that holds it: 2 only for a row with a field above, or `next`. */
export const AUTH_CONNECTIONS_VERSIONS = Object.freeze([1, 2]);

/**
 * The fields of a row its binding signature leaves out (auth-connections.mjs `authBindingSignature`): what may change while
 * a job runs on the login without making it another login. Every other field is signed, so a new one is until it is named here.
 */
export const UNSIGNED_CONNECTION_FIELDS = Object.freeze([...CONNECTION_TEXT_FIELDS, "credit"]);

/**
 * Whether `value` is text a row may carry: one line, 1 to `max` characters as a reader counts them, no space around it and
 * nothing in it that a reader does not see: the rule of every name a person types here (`outOfSight`, automation-name.mjs).
 */
export const connectionText = (value, max) => typeof value === "string" && value !== "" && value === value.trim() && [...value].length <= max && !/[\r\n\u0085\u2028\u2029]/.test(value) && outOfSight(value) === null;
/**
 * Two names a person reads as one are one: `Work` and `work`, a letter with its accent written in two ways, one space or two,
 * and an emoji with or without the selector of its colour form. Not letters of two alphabets that look alike.
 */
export const nameKey = (name) => name.normalize("NFKC").replace(/[\ufe0e\ufe0f]/g, "").replace(/\s+/g, " ").toLowerCase();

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
	if (!value || !AUTH_CONNECTIONS_VERSIONS.includes(value.version) || !onlyKeys(value, ["version", "connections", "bindings", ...(value.version === 1 ? [] : ["next"])]) || !Array.isArray(value.connections) || value.connections.length > SUBSCRIPTION_CONNECTION_LIMIT || !value.bindings || typeof value.bindings !== "object" || Array.isArray(value.bindings)) throw authError("auth-policy-invalid");
	const ids = new Set();
	const names = new Set();
	const creditKeys = new Set();
	const textFields = value.version === 1 ? [] : UNSIGNED_CONNECTION_FIELDS;
	const connections = value.connections.map((row) => {
		if (!row || !onlyKeys(row, ["id", "provider", "adapter", "ownerHost", ...ROW_FIELDS, ...GOOGLE_ROW_FIELDS, ...textFields]) || typeof row.id !== "string" || !AUTH_ID_RE.test(row.id) || ids.has(row.id) || !PROVIDERS.has(row.provider) || typeof row.ownerHost !== "string" || !AUTH_ID_RE.test(row.ownerHost)) throw authError("auth-policy-invalid");
		ids.add(row.id);
		if (row.name !== undefined && (!connectionText(row.name, CONNECTION_NAME_MAX) || names.has(nameKey(row.name)))) throw authError("auth-policy-invalid");
		if (row.plan !== undefined && !connectionText(row.plan, CONNECTION_PLAN_MAX)) throw authError("auth-policy-invalid");
		if (row.name !== undefined) names.add(nameKey(row.name));
		// Last in the parsed row, and only when written, so a row without them is the row it always was.
		const text = { ...(row.name === undefined ? {} : { name: row.name }), ...(row.plan === undefined ? {} : { plan: row.plan }), ...creditField(row, creditKeys) };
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
			return { id: row.id, provider: row.provider, adapter: row.adapter, ownerHost: row.ownerHost, client, acceptsGoogleUnpaidServicesTerms: true, ...text };
		}
		if (adapter.community && (typeof row.root !== "string" || !isAbsolute(row.root) || typeof row.digest !== "string" || !/^[a-f0-9]{64}$/.test(row.digest))) throw authError("auth-adapter-unapproved");
		if (!adapter.community && (row.root !== undefined || row.digest !== undefined)) throw authError("auth-policy-invalid");
		if (row.extraUsageCreditMicros !== undefined && (!Number.isSafeInteger(row.extraUsageCreditMicros) || row.extraUsageCreditMicros <= 0 || row.extraUsageCreditMicros > MAX_USD_MICROS)) throw authError("auth-policy-invalid");
		const quotaWindows = row.quotaWindows ?? ["five-hour", "seven-day"];
		if (!Array.isArray(quotaWindows) || quotaWindows.length > 2 || new Set(quotaWindows).size !== quotaWindows.length || quotaWindows.some((item) => !["five-hour", "seven-day"].includes(item))) throw authError("auth-policy-invalid");
		return { id: row.id, provider: row.provider, adapter: row.adapter, ownerHost: row.ownerHost, quotaWindows: [...quotaWindows], ...(row.extraUsageCreditMicros === undefined ? {} : { extraUsageCreditMicros: row.extraUsageCreditMicros }), ...(adapter.community ? { root: row.root, digest: row.digest } : {}), ...text };
	});
	const bindings = {};
	for (const [provider, id] of Object.entries(value.bindings)) {
		if (!PROVIDERS.has(provider) || !connections.some((row) => row.id === id && row.provider === provider)) throw authError("auth-policy-invalid");
		bindings[provider] = id;
	}
	const next = nextLoginsOf(value.next, connections);
	return { version: value.version, connections, bindings, ...(Object.keys(next).length === 0 ? {} : { next }) };
}
