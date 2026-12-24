/**
 * The wire words of a person's changes to a host's logins (issue #1605, `INT-HOST-REQUESTS`), done by host-logins.mjs:
 *
 *   auth-add      a login of `provider` under the id `connection`, with its `name` and `plan` where given. A Google one says
 *                 `client`, `"pi"` or the id of a login of this host whose client it takes, and `terms: true`.
 *   auth-edit     what people call it (`name`) and its `plan`: a text sets one, null takes it away
 *   auth-default  the login its provider's work uses where nobody chose one
 *   auth-next     `provider`'s list of next logins, whole and in order, with `terms: true`; an empty list takes it away
 *   auth-remove   take the login out of the file
 *
 * Reasons of their own: `login-exists`, `login-name-taken`, `login-file-full`, `login-file-invalid` (the file is not one the worker
 * takes), `login-file-unsafe` (a link, or not this account's own closed file), `login-package-missing` and `login-package-unclear`
 * (no reviewed package here to sign Claude in with, or more than one), `login-client-missing`, `login-terms-missing`,
 * `login-in-use` and `login-use-unread` (their plan says what), and `login-signed-in`. Their one effect is `write-logins`.
 *
 * Data alone, so both ends read it. A plan holds ids, a person's own two texts and closed words: never a path, a digest or a client.
 */
import { LOGIN_ID_RE } from "./login-choice.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

export const HOST_LOGIN_OPERATIONS = Object.freeze(["auth-add", "auth-edit", "auth-default", "auth-next", "auth-remove"]);
export const LOGIN_REASONS = Object.freeze(["login-exists", "login-name-taken", "login-file-full", "login-file-invalid", "login-file-unsafe", "login-package-missing", "login-package-unclear", "login-client-missing", "login-terms-missing", "login-in-use", "login-use-unread", "login-signed-in"]);
/** How many uses a refused removal names, and how many ids a list of next logins holds (`NEXT_LOGINS_MAX`, pinned equal by a test). */
export const LOGIN_USES_LISTED = 12;
export const LOGIN_LIST_MAX = 16;
/** What can name a login, and what could not be read when one was to be taken away (login-uses.mjs). */
export const LOGIN_USE_KINDS = Object.freeze(["default", "next", "project", "automation", "resident", "job", "run", "machine"]);
export const LOGIN_UNREAD = Object.freeze(["projects", "automations", "jobs", "runs", "machines"]);

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (value, allowed) => object(value) && Object.keys(value).every((key) => allowed.includes(key));
const id = (v) => typeof v === "string" && LOGIN_ID_RE.test(v);
const provider = (v) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(v);
const bool = (v) => typeof v === "boolean";
const short = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const orNull = (ok) => (v) => v === null || ok(v);
const orNone = (ok) => (v) => v === undefined || ok(v);
const list = (v, ok, max) => Array.isArray(v) && v.length <= max && new Set(v).size === v.length && v.every(ok);
/** A name or a plan's shape here; its length as a reader counts it and what it may hold are the file's own rule (auth-policy.mjs). */
const text = (v) => short(v, 240);

/** An operation's input, rebuilt from its closed fields, or null. */
export function loginInputOf(op, input) {
	const texts = () => ({ ...(input.name === undefined ? {} : { name: input.name }), ...(input.plan === undefined ? {} : { plan: input.plan }) });
	if (op === "auth-next") {
		if (!keys(input, ["provider", "logins", "terms"]) || !provider(input.provider) || !list(input.logins, id, LOGIN_LIST_MAX) || !(input.terms === undefined || input.terms === true)) return null;
		return { provider: input.provider, logins: [...input.logins], ...(input.terms ? { terms: true } : {}) };
	}
	if (!object(input) || !id(input.connection)) return null;
	if (op === "auth-add") {
		if (!keys(input, ["connection", "provider", "name", "plan", "client", "terms"]) || !provider(input.provider) || ![input.name, input.plan].every(orNone(text)) || !orNone(id)(input.client) || !(input.terms === undefined || input.terms === true)) return null;
		if (input.provider !== "google-ai-ultra" && (input.client !== undefined || input.terms !== undefined)) return null;
		return { connection: input.connection, provider: input.provider, ...texts(), ...(input.client === undefined ? {} : { client: input.client }), ...(input.terms ? { terms: true } : {}) };
	}
	if (op === "auth-edit") {
		if (!keys(input, ["connection", "name", "plan"]) || (input.name === undefined && input.plan === undefined) || ![input.name, input.plan].every(orNone(orNull(text)))) return null;
		return { connection: input.connection, ...texts() };
	}
	return HOST_LOGIN_OPERATIONS.includes(op) && keys(input, ["connection"]) ? { connection: input.connection } : null;
}

const texts = (v) => keys(v, ["name", "plan"]) && orNull(text)(v.name) && orNull(text)(v.plan);
/** What a plan says it saw, `states` the closed words of a sign-in. */
export function loginPlanOk(op, plan, states) {
	if (!object(plan) || !provider(plan.provider) || !orNone(bool)(plan.rewrites)) return false;
	if (op === "auth-next") return keys(plan, ["provider", "before", "after", "away", "rewrites"]) && [plan.before, plan.after].every(orNull((ids) => list(ids, id, LOGIN_LIST_MAX))) && list(plan.away, id, LOGIN_LIST_MAX);
	if (!id(plan.connection)) return false;
	const with_ = (...more) => keys(plan, ["connection", "provider", "rewrites", ...more]);
	if (op === "auth-add") return with_("adapter", "from", "after", "defaultNow", "alsoOn") && short(plan.adapter, 128) && ["built-in", "login", "staged"].includes(plan.from) && texts(plan.after) && orNull(id)(plan.defaultNow) && orNull((hosts) => list(hosts, id, 16))(plan.alsoOn);
	if (op === "auth-edit") return with_("before", "after") && texts(plan.before) && texts(plan.after);
	if (op === "auth-default") return with_("defaultNow", "state") && orNull(id)(plan.defaultNow) && states.includes(plan.state);
	if (op === "auth-remove") return with_("uses", "usesMore", "unread", "only") && orNone(bool)(plan.only) && Array.isArray(plan.uses) && plan.uses.length <= LOGIN_USES_LISTED && plan.uses.every((use) => keys(use, ["kind", "name"]) && LOGIN_USE_KINDS.includes(use.kind) && short(use.name, 300)) && Number.isSafeInteger(plan.usesMore) && plan.usesMore >= 0 && list(plan.unread, (word) => LOGIN_UNREAD.includes(word), LOGIN_UNREAD.length);
	return false;
}
