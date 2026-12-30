/**
 * The wire words of a person's changes to a host's logins (issue #1605, `INT-HOST-REQUESTS`), done by host-logins.mjs:
 *
 *   auth-add      a login of `provider` under the id `connection`, with its `name` and `plan` where given. A Google one says
 *                 `client`, `"pi"` or the id of a login of this host whose client it takes, and `terms: true`.
 *   auth-edit     what people call it (`name`) and its `plan`: a text sets one, null takes it away
 *   auth-default  the login its provider's work uses where nobody chose one
 *   auth-next     `provider`'s list of next logins, whole and in order, with `terms: true`; an empty list takes it away
 *   auth-credit   the API credit that comes with its plan (issue #1606): `usd`, `renews`, `nextBilling`, `confirmed: true` that no paid
 *                 credits are behind the key, and where given `usedBy`, its `key`'s slot and what was `spent` of it already. The key
 *                 itself is a sealed `env-set` on that slot, and never in an input here.
 *   auth-credit-stop   take that credit away again; what was counted stays
 *   auth-credit-count  what was `spent` of it this cycle, as the provider's page shows it
 *   auth-extra    what a job may cost on it once the provider can bill for it (issue #1640): `usd`, and `confirmed: true` that this can be
 *                 on the person's bill
 *   auth-extra-stop    take that away again
 *   auth-remove   take the login out of the file
 *   auth-link     a login that the machine `owner` keeps, under its own id, so that a list of next logins here can name it (issue #1642).
 *                 A Google one says `terms: true`, which its row holds. Nothing is signed in here and no credential comes over
 *   auth-unlink   take such a row away again
 *
 * Reasons of their own: `login-exists`, `login-name-taken`, `login-file-full`, `login-file-invalid` (the file is not one the worker
 * takes), `login-file-unsafe` (a link, or not this account's own closed file), `login-package-missing` and `login-package-unclear`
 * (no reviewed package here to sign Claude in with, or more than one), `login-client-missing`, `login-terms-missing`,
 * `login-in-use` and `login-use-unread` (their plan says what), and `login-signed-in`; for a credit `credit-provider`,
 * `credit-unconfirmed`, `credit-key-taken`, `credit-missing` and `credit-count-unwritten`; for paid extra usage `extra-provider`,
 * `extra-unconfirmed` and `extra-missing`; for another machine's login `link-own`, `link-owner-missing`, `link-owner-unread` and
 * `link-missing`. Their one effect is `write-logins`.
 *
 * Data alone, so both ends read it. A plan holds ids, a person's own two texts, dollar amounts, a credit's slot by its name and closed
 * words: never a path, a digest, a client or a key.
 */
import { LOGIN_ID_RE } from "./login-choice.mjs";
import { CREDIT_KEY_STATES, CREDIT_RENEWS, CREDIT_USED_BY, creditOf, creditUsdOf, creditMicros, isCreditKeyName, spentMicrosOf } from "./plan-credit.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

export const HOST_LOGIN_OPERATIONS = Object.freeze(["auth-add", "auth-edit", "auth-default", "auth-next", "auth-credit", "auth-credit-stop", "auth-credit-count", "auth-extra", "auth-extra-stop", "auth-remove", "auth-link", "auth-unlink"]);
export const LOGIN_REASONS = Object.freeze(["login-exists", "login-name-taken", "login-file-full", "login-file-invalid", "login-file-unsafe", "login-package-missing", "login-package-unclear", "login-client-missing", "login-terms-missing", "login-in-use", "login-use-unread", "login-signed-in", "credit-provider", "credit-unconfirmed", "credit-key-taken", "credit-missing", "credit-count-unwritten", "extra-provider", "extra-unconfirmed", "extra-missing", "link-own", "link-owner-missing", "link-owner-unread", "link-missing"]);
/** How many uses a refused removal names, and how many ids a list of next logins holds (`NEXT_LOGINS_MAX`, pinned equal by a test). */
export const LOGIN_USES_LISTED = 12;
export const LOGIN_LIST_MAX = 16;
/** What can name a login (login-uses.mjs), and what could not be read when one was to be taken away, or an amount set (login-over.mjs). */
export const LOGIN_USE_KINDS = Object.freeze(["default", "next", "project", "group", "automation", "resident", "job", "run", "machine"]);
export const LOGIN_UNREAD = Object.freeze(["projects", "automations", "jobs", "runs", "machines", "settings"]);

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

/** What a job may cost on a login's paid extra usage, in micro-dollars: a dollar amount above 0. Null for anything else. */
export const extraMicrosOf = (value) => spentMicrosOf(value) || null;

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
	if (op === "auth-credit") {
		const { connection, confirmed, spent, usd, renews, nextBilling, key, usedBy } = input;
		if (!keys(input, ["connection", "usd", "renews", "nextBilling", "key", "usedBy", "spent", "confirmed"]) || !(confirmed === undefined || confirmed === true)) return null;
		// Its shape alone; a login with no slot named gets its own from its host, and an amount left unconfirmed is refused there by name.
		if (creditOf({ usd, renews, nextBilling, key: key ?? "PI_PLAN_CREDIT_KEY_LOGIN", ...(usedBy === undefined ? {} : { usedBy }), confirmsNoPaidCredits: true }) === null || (spent !== undefined && spentMicrosOf(spent) === null)) return null;
		return { connection, usd, renews, nextBilling, ...(key === undefined ? {} : { key }), ...(usedBy === undefined ? {} : { usedBy }), ...(spent === undefined ? {} : { spent }), ...(confirmed ? { confirmed: true } : {}) };
	}
	if (op === "auth-credit-count") return keys(input, ["connection", "spent"]) && spentMicrosOf(input.spent) !== null ? { connection: input.connection, spent: input.spent } : null;
	if (op === "auth-extra") {
		const { connection, usd, confirmed } = input;
		if (!keys(input, ["connection", "usd", "confirmed"]) || extraMicrosOf(usd) === null || !(confirmed === undefined || confirmed === true)) return null;
		return { connection, usd, ...(confirmed ? { confirmed: true } : {}) };
	}
	if (op === "auth-link") {
		const { connection, provider: of, owner, terms } = input;
		if (!keys(input, ["connection", "provider", "owner", "terms"]) || !provider(of) || !id(owner) || !(terms === undefined || (terms === true && of === "google-ai-ultra"))) return null;
		return { connection, provider: of, owner, ...(terms ? { terms: true } : {}) };
	}
	return HOST_LOGIN_OPERATIONS.includes(op) && keys(input, ["connection"]) ? { connection: input.connection } : null;
}

const texts = (v) => keys(v, ["name", "plan"]) && orNull(text)(v.name) && orNull(text)(v.plan);
const micros = (v) => Number.isSafeInteger(v) && v >= 0;
/** A credit as a plan shows it: its settings without the confirmation, which its apply has. */
export const creditFacts = (credit) => (credit ? { usd: creditUsdOf(creditMicros(credit)), renews: credit.renews, nextBilling: credit.nextBilling, key: credit.key, usedBy: credit.usedBy } : null);
const credited = (v) => keys(v, ["usd", "renews", "nextBilling", "key", "usedBy"]) && typeof v.usd === "number" && CREDIT_RENEWS.includes(v.renews) && short(v.nextBilling, 10) && isCreditKeyName(v.key) && CREDIT_USED_BY.includes(v.usedBy);
const usesOk = (uses, kinds) => Array.isArray(uses) && uses.length <= LOGIN_USES_LISTED && uses.every((use) => keys(use, ["kind", "name"]) && kinds.includes(use.kind) && short(use.name, 300));
/** What a plan says it saw, `states` the closed words of a sign-in. */
export function loginPlanOk(op, plan, states) {
	if (!object(plan) || !provider(plan.provider) || !orNone(bool)(plan.rewrites)) return false;
	if (op === "auth-next") return keys(plan, ["provider", "before", "after", "away", "credits", "rewrites"]) && [plan.before, plan.after].every(orNull((ids) => list(ids, id, LOGIN_LIST_MAX))) && list(plan.away, id, LOGIN_LIST_MAX) && orNone((ids) => list(ids, id, LOGIN_LIST_MAX))(plan.credits);
	if (!id(plan.connection)) return false;
	const with_ = (...more) => keys(plan, ["connection", "provider", "rewrites", ...more]);
	if (op === "auth-add") return with_("adapter", "from", "after", "defaultNow", "alsoOn") && short(plan.adapter, 128) && ["built-in", "login", "staged"].includes(plan.from) && texts(plan.after) && orNull(id)(plan.defaultNow) && orNull((hosts) => list(hosts, id, 16))(plan.alsoOn);
	if (op === "auth-edit") return with_("before", "after") && texts(plan.before) && texts(plan.after);
	if (op === "auth-credit") return with_("before", "after", "spent", "counted", "keyState", "end") && orNull(credited)(plan.before) && credited(plan.after) && (plan.spent === null ? plan.counted === true : micros(plan.spent)) && bool(plan.counted) && CREDIT_KEY_STATES.includes(plan.keyState) && micros(plan.end);
	if (op === "auth-credit-stop") return with_("before") && credited(plan.before);
	if (op === "auth-credit-count") return with_("usd", "before", "after", "previous", "sure", "end") && typeof plan.usd === "number" && orNull(micros)(plan.before) && micros(plan.after) && micros(plan.previous) && orNull(micros)(plan.sure) && micros(plan.end);
	if (op === "auth-extra") return with_("before", "after", "credit", "stops", "stopsMore", "unread") && orNull(micros)(plan.before) && micros(plan.after) && plan.after > 0 && bool(plan.credit) && usesOk(plan.stops, ["automation", "resident", "dispatcher"]) && micros(plan.stopsMore) && list(plan.unread, (word) => LOGIN_UNREAD.includes(word), LOGIN_UNREAD.length);
	if (op === "auth-link") return with_("owner") && id(plan.owner);
	if (op === "auth-unlink") return with_("owner", "uses") && id(plan.owner) && usesOk(plan.uses, ["default", "next"]);
	if (op === "auth-extra-stop") return with_("before") && micros(plan.before);
	if (op === "auth-default") return with_("defaultNow", "state") && orNull(id)(plan.defaultNow) && states.includes(plan.state);
	if (op === "auth-remove") return with_("uses", "usesMore", "unread", "only") && orNone(bool)(plan.only) && usesOk(plan.uses, LOGIN_USE_KINDS) && Number.isSafeInteger(plan.usesMore) && plan.usesMore >= 0 && list(plan.unread, (word) => LOGIN_UNREAD.includes(word), LOGIN_UNREAD.length);
	return false;
}
