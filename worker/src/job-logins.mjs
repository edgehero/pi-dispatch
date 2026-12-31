/**
 * Which login a job uses for a provider (issue #1605). A login is a row of the subscription connections file, named by its
 * `id`. A host may keep several of one provider, and an attempt uses at most one of them, decided once, before it is
 * admitted. Everything after works from that id and never asks a host for "the login of this provider" again: the host's
 * default may have moved meanwhile, and the job would run, be measured or be paid for on another person's plan.
 *
 * `job.logins` maps a provider to the id. The WORKER sets it, on the job it hands its own steps (`loginsAtPickup`,
 * `withLogins`, `pinLogins`). A map in a queued job's data is never read: whoever writes the queue would choose who pays.
 *
 * `job.payers` is the same for what pays at that login (issue #1606): its plan, or the API credit that comes with it (`payerOf`).
 *
 * It imports nothing.
 */

/** A login no connections file can hold (an id has at least one character), so whoever is asked for it refuses. */
const NO_SUCH_LOGIN = "";

/** A plain object alone. A Promise nobody awaited or a Map holds no login that can be read here, and must not pass for "none". */
const plainMap = (value) => value !== null && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value));

/**
 * THE one answer to "which login does this job use for this provider": the id its map names, or undefined where the job says
 * nothing of the provider, which is the host's default (`bindings`), or null where it is held to having NONE: an API key paid for its
 * first attempt (login-pins.mjs), and a default set since pays for nothing of it. Any other map or id that is not one names a login no host
 * has. It is never read as "the job said nothing": that would let the default, or an API key, pay for it.
 */
export function loginOf(job, provider) {
	const logins = job?.logins;
	if (logins === undefined || logins === null) return undefined;
	if (!plainMap(logins)) return NO_SUCH_LOGIN;
	if (!Object.hasOwn(logins, provider)) return undefined;
	return typeof logins[provider] === "string" || logins[provider] === null ? logins[provider] : NO_SUCH_LOGIN;
}

/** What a job can be paid by at its login (issue #1606). */
export const PAYERS = Object.freeze(["plan", "credit"]);
/**
 * What pays for `job` at its login for `provider`: `plan` or `credit` where that is decided, undefined where new work has it still to
 * decide (the plan first, then the credit), and null where nobody asked: no map at all, as of a canary or an always-on automation, or
 * one that says something else. Null opens no credit.
 */
export function payerOf(job, provider) {
	const payers = job?.payers;
	if (!plainMap(payers)) return null;
	if (!Object.hasOwn(payers, provider)) return undefined;
	return PAYERS.includes(payers[provider]) ? payers[provider] : null;
}

/** The payer a login's credit is cooled by: a word no login's id can be (`LOGIN_ID_RE` has no colon), so neither is ever read as the other. */
export const creditPayer = (login) => `credit:${login}`;
/**
 * The payer a cooldown is kept by (model-cooldowns.mjs): the id of the login `job` is on for `provider`, that login's credit where the
 * credit pays, or null for an API key. A plan at its limit says nothing of the credit, nor the credit of the plan.
 */
export const heldLogin = (job, provider) => { const login = loginOf(job, provider); return typeof login !== "string" ? null : payerOf(job, provider) === "credit" ? creditPayer(login) : login; };

/**
 * Whether only a login's plan may pay for `job` at `provider`: it is on a login there, and not on that login's credit. No API key of the
 * machine stands in for it, also on one that has no connections file and so knows of no login (issue #1778).
 */
export const needsLogin = (job, provider) => typeof loginOf(job, provider) === "string" && payerOf(job, provider) !== "credit";

/** The login a private snapshot was taken of. One that names none is a login no host has, never the default. */
export const snapshotLogin = (snapshot) => (typeof snapshot?.connectionId === "string" ? snapshot.connectionId : NO_SUCH_LOGIN);

/**
 * The packages these leased snapshots sign in with (issue #1840), as container paths: a reviewed community adapter's root, whose content was compared with the
 * approved digest at this pickup. A login whose provider pi carries itself has no such package, and its snapshot no root. What a job that withholds the staged packages still loads.
 */
export const loginPackagesOf = (snapshots) => (Array.isArray(snapshots) ? snapshots : []).filter((row) => typeof row?.root === "string" && row.root !== "").map((row) => row.root);

/**
 * The logins a pickup starts with: the ones the job's source names, and for every other provider the host's default as it is
 * now (`defaults`, provider to id, null where it could not be read). Read once, so a default that moves during the pickup
 * leaves the job on one login. A provider with no default stays out: it has no login to hold to. A map that is not one is
 * passed on as it is, for `loginOf` to refuse. Null for nothing to say.
 */
export function loginsAtPickup(named, defaults) {
	if (named !== null && named !== undefined && !plainMap(named)) return named;
	const logins = { ...(plainMap(defaults) ? defaults : {}), ...named };
	return Object.keys(logins).length === 0 ? null : logins;
}

/**
 * `job` with the worker's own `logins`, and without any it carried. With none it has no such field, as before there were any.
 * `planOnly` names the providers whose login the list of next logins chose (login-next.mjs): such a job spends no paid extra usage.
 * `payers` what is decided of who pays at each login (`payerOf`), `{}` for new work; without it no credit is open to the job.
 */
export function withLogins(job, logins = null, { planOnly = [], payers = null } = {}) {
	if (job === null || typeof job !== "object") return logins === null || logins === undefined ? job : { logins };
	const { logins: _queued, planOnly: _too, payers: _nor, ...rest } = job;
	if (logins === null || logins === undefined) return ["logins", "planOnly", "payers"].some((field) => Object.hasOwn(job, field)) ? rest : job;
	return { ...rest, logins, ...(planOnly.length > 0 ? { planOnly: [...planOnly] } : {}), ...(plainMap(payers) ? { payers: { ...payers } } : {}) };
}

/** Whether `job` may use no more than the plan of its login for `provider`: a next login, which spends no paid extra usage of its owner's. */
export const onPlanOnly = (job, provider) => Array.isArray(job?.planOnly) && job.planOnly.includes(provider);

/**
 * `job` held to the logins it was admitted on: `managed` is the admission's own list, one row a provider. A provider that
 * was not on a subscription then stays as it was. A job admitted on none is the same object, unchanged. What pays at each is
 * decided with it: the credit on a row that says `onCredit` (subscription-runtime.mjs `check`), else the plan.
 */
export function pinLogins(job, managed) {
	const rows = (Array.isArray(managed) ? managed : []).filter((row) => typeof row?.provider === "string" && typeof row.connectionId === "string");
	if (rows.length === 0) return job;
	return {
		...job,
		logins: { ...(plainMap(job.logins) ? job.logins : {}), ...Object.fromEntries(rows.map((row) => [row.provider, row.connectionId])) },
		...(plainMap(job.payers) ? { payers: { ...job.payers, ...Object.fromEntries(rows.map((row) => [row.provider, row.onCredit === true ? "credit" : "plan"])) } } : {}),
	};
}
