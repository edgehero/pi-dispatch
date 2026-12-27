/**
 * Which login a project's or an automation's work uses, as their files say it (issue #1605): `logins`, provider to the id of a
 * login (`auth-connections.json`), on a project (projects.json), on an automation (`run.logins`) and on a resident's entry. The
 * last one set wins, provider by provider: the automation's, the project's, then the default of the host that runs it.
 *
 * It decides who pays, so a person alone writes it, and a key that is nearly the name is refused rather than dropped: the file
 * would read as though its work ran on one login while it ran on another. Whether a host keeps a login is no file's business but
 * that host's, so an id nobody keeps loads here and is refused at the pickup, by name.
 *
 * `LOGINS_ASKED` is what a job carries of it: what its automation named when it was queued. It places the job
 * (capabilities.mjs) and holds it back where this worker cannot read the choice itself (login-source.mjs). It never chooses.
 *
 * It imports the route table alone, which imports nothing, so the files' readers and the receiver can use it.
 */
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

/** The job data field above. Never `logins`, which is the worker's own and is dropped from a queued job (job-logins.mjs). */
export const LOGINS_ASKED = "loginsAsked";

/** A login's id. A copy of `auth-store.mjs`'s `AUTH_ID_RE`, pinned equal to it by a test: that module opens files. */
export const LOGIN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function configError(message) {
	return Object.assign(new Error(message), { piDispatchConfig: true });
}

/** A `logins` map as a file holds it, checked and in the route table's order, or a refusal that names where it sits. */
export function parseLogins(raw, at, path) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw configError(`${at} must be an object of a provider and the id of its login: ${path}`);
	for (const provider of Object.keys(raw)) {
		if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) throw configError(`${at}: ${JSON.stringify(provider).slice(0, 40)} is not a provider with logins (${SUBSCRIPTION_ROUTE_PROVIDERS.join(", ")}): ${path}`);
		if (typeof raw[provider] !== "string" || !LOGIN_ID_RE.test(raw[provider])) throw configError(`${at}.${provider} must be the id of a login: 1 to 64 letters, digits, dot, underscore or dash, starting with a letter or digit: ${path}`);
	}
	const logins = Object.fromEntries(SUBSCRIPTION_ROUTE_PROVIDERS.filter((provider) => Object.hasOwn(raw, provider)).map((provider) => [provider, raw[provider]]));
	if (Object.keys(logins).length === 0) throw configError(`${at} names no login: leave it out: ${path}`);
	return Object.freeze(logins);
}

/** A `logins` map as a writer stores it, or undefined where it names none. */
export function storedLogins(logins) {
	return logins === null || typeof logins !== "object" || Object.keys(logins).length === 0 ? undefined : { ...logins };
}

const NEAR = Object.freeze(["login", "logins", "loggin", "loggins", "logiins", "loginid", "loginids", "loginchoice", "loginchoices", "loginsasked"]);
/** Whether `key` is a miss of `logins`: refused rather than dropped, since the file would read as though it chose who pays. */
export function isLoginsNearMiss(key) {
	return key !== "logins" && NEAR.includes(String(key).normalize("NFKC").replace(/[^a-z0-9]/gi, "").toLowerCase());
}

/** What a queued job says its automation named: a map that is one, `null` for none said, `undefined` for one nobody can read. */
export function loginsAskedOf(job) {
	const asked = job?.[LOGINS_ASKED];
	if (asked === undefined || asked === null) return null;
	try { return parseLogins(asked, LOGINS_ASKED, "job"); } catch { return undefined; }
}

/** The field a producer puts on a job of `run` (an automation's), and nothing where it chooses no login. */
export const askedLogins = (run) => (storedLogins(run?.logins) === undefined ? {} : { [LOGINS_ASKED]: { ...run.logins } });
