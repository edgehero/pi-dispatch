/**
 * Whether this machine may run a job on the logins chosen for it (issue #1605, `REQ-WORK-LOGINS`). A login lives on the host that
 * signed in to it and is never copied, so the job goes to the login and not the other way round. The receiver and every start of
 * this deployment place a job by what its automation names (capabilities.mjs `loginToken`); a project's choice, and one changed
 * since, are met here, at the pickup.
 *
 * Only for a login somebody CHOSE or a run is held to. A job on the host's default is asked nothing here and goes as it always did.
 *
 *   - this host keeps every one: `{ here: true }`;
 *   - another host does: `{ wait, owner }`. The pickup hands the job back without an attempt, as it does for a secret bundle's
 *     profile or an MCP sign-in, and names the machine. Nothing is moved from here: a claim on a machine's own queue says which
 *     queue its job is on (machine-claims.mjs), so a job moved while its claims stand is added a second time and paid for twice.
 *     So two hosts cannot send one back and forth either: each only leaves it, and only the one that keeps the login starts it;
 *   - its host is known and not there (this host's own file names it, or the run's pin does): the same, for as long as it takes. A host
 *     that is there and shows its logins without this one is named for nothing: it keeps it no longer. A host that was renamed since is
 *     named as it is called now, and one that retired is not named at all: nobody comes back by that name;
 *   - the machines could not be read: `{ wait }`;
 *   - nobody keeps it: `{ refused: "auth-connection-missing" }`. On a fleet after `LOGIN_MISSING_MS`, since the row of a machine that
 *     restarts is gone for a moment; with no other machine, at once.
 */
import { ROUTE_FRESH_MS, loginToken, parseCaps, saysLogins } from "./capabilities.mjs";

/**
 * How long a login no live machine keeps is waited for before its job is refused: a restart, an upgrade or a reboot. Counted in looks,
 * as the wait for a plan's usage is (subscription-usage-wait.mjs): each adds the time since the last one, at most `LOGIN_MISSING_STEP_MS`
 * of it. So a fleet that was off for a night adds two minutes and not the night: the first machine back does not refuse the job of a
 * login whose machine is still starting.
 */
export const LOGIN_MISSING_MS = 10 * 60_000;
export const LOGIN_MISSING_STEP_MS = 2 * 60_000;

/**
 * The logins a job must have on its machine: of its model, its auxiliary models and the one it decides with, or where a random pool has not drawn yet of its
 * candidates (`any`: one is enough, a candidate whose login is elsewhere leaves this draw). A fallback's is not asked: it is only
 * for a primary that failed, and the walk passes over one that is not here. Only what was chosen or is held to; never a default.
 */
export function loginNeedsOf(job, { logins, why, pinned }) {
	const held = (provider) => typeof logins?.[provider] === "string" && (pinned === true || (why?.[provider] ?? "default") !== "default");
	const provider = (ref) => String(ref).slice(0, String(ref).indexOf("/"));
	const drawn = typeof job.provider === "string" && job.provider !== "";
	const pool = drawn ? [] : [...new Set((job.modelSelection?.candidates ?? []).map(provider))];
	const must = [...new Set([...(drawn ? [job.provider] : []), ...(job.auxiliaryModels ?? []).map(provider), ...[job.watchDecisionModel, job.questionGroupModel, job.answerDecisionModel].flatMap((role) => (role?.provider ? [role.provider] : []))])].filter(held);
	return {
		must: must.map((one) => ({ provider: one, id: logins[one] })),
		any: pool.length > 0 && pool.every(held) ? pool.map((one) => ({ provider: one, id: logins[one] })) : [],
	};
}

/**
 * `keeps(provider, id)` whether this host's own connections file has the login as its own, `ownerOf(provider, id)` the machine that file
 * names for it, null for none: both throw where the file cannot be read, which the pickup tries again. `readFleet` `readLiveHosts`' answer.
 * `nameNow(name)` what the machine of that name is called now, null where it retired (machine-journal.mjs `nameNowOf`); one that could not
 * be read is as it was written.
 */
export function makeLoginPlace({ host = null, keeps, ownerOf, readFleet = async () => null, nameNow = async (name) => name, now = Date.now }) {
	return async function loginPlace(job, source, { missingSince = null, missingLast = null, multiHost = false } = {}) {
		const { must, any } = loginNeedsOf(job, source);
		const lacking = [];
		for (const login of must) if (!(await keeps(login.provider, login.id))) lacking.push(login);
		if (lacking.length === 0 && any.length > 0) {
			const kept = [];
			for (const login of any) kept.push(await keeps(login.provider, login.id));
			if (!kept.includes(true)) lacking.push(any[0]);
		}
		if (lacking.length === 0) return { here: true };

		const connection = lacking[0].id;
		const fleet = await Promise.resolve().then(readFleet).catch(() => null);
		const read = Array.isArray(fleet?.hosts) && !fleet.unreachable && !fleet.incomplete;
		const live = (read ? fleet.hosts : []).filter((row) => row?.name !== host && Number.isFinite(Number(row?.staleMs)) && Number(row.staleMs) <= ROUTE_FRESH_MS);
		const tokens = lacking.map((login) => loginToken(login.provider, login.id));
		const keeper = live.filter((row) => { const caps = parseCaps(row.caps); return tokens.every((token) => caps.has(token)); }).map((row) => row.name).sort()[0];
		if (keeper !== undefined) return { wait: true, owner: keeper, connection };
		// A machine that is off: this host's file or the run's own pin says which.
		const written = (await ownerOf(lacking[0].provider, connection)) ?? (source.pinned && source.host !== host ? source.host : null);
		const named = typeof written !== "string" || written === host ? written : await nameNow(written).catch(() => written);
		if (typeof named === "string" && named !== host && !live.some((row) => row.name === named && saysLogins(row.caps))) return { wait: true, owner: named, connection };
		if (!read) return { wait: true, owner: null, connection };
		if (!multiHost && live.length === 0) return { refused: "auth-connection-missing" };
		const at = now();
		const counted = Number.isSafeInteger(missingSince) && Number.isSafeInteger(missingLast) && missingSince <= missingLast;
		const missed = counted ? missingLast - missingSince + Math.min(LOGIN_MISSING_STEP_MS, Math.max(0, at - missingLast)) : 0;
		return missed >= LOGIN_MISSING_MS ? { refused: "auth-connection-missing" } : { wait: true, owner: null, connection, missingSince: at - missed, missingLast: at };
	};
}

/**
 * The login chosen for a job that this machine keeps and no other live one does, or null: said beside a size that never fits here, which
 * is then a size that fits nowhere (`size-never-fits`). Only that wait's words, so any doubt is null: the machines or a file could not be
 * read, or the job has no login anybody chose. A job a list moved on is asked by its own login, whose machine alone moves it.
 */
export function makeOnlyLoginHere({ host = null, loginSource, keeps, readFleet = async () => null }) {
	return async function onlyLoginHere(job, base, { project = null } = {}) {
		try {
			const source = await loginSource(job, { project });
			if (!source?.logins) return null;
			const own = Object.fromEntries(Object.entries(source.moved ?? {}).map(([provider, { from }]) => [provider, from]));
			const { must, any } = loginNeedsOf(base, { ...source, logins: { ...source.logins, ...own } });
			if (must.length === 0 && any.length === 0) return null;
			const fleet = await readFleet();
			if (!Array.isArray(fleet?.hosts) || fleet.unreachable || fleet.incomplete) return null;
			const others = fleet.hosts.filter((row) => row?.name !== host).map((row) => parseCaps(row.caps));
			const elsewhere = ({ provider, id }) => others.some((caps) => caps.has(loginToken(provider, id)));
			const here = [];
			for (const login of [...must, ...any]) if (await keeps(login.provider, login.id)) here.push(login);
			// Of a pool's candidates one is enough, so each has to be here alone.
			const only = must.length > 0 ? here.find((login) => !elsewhere(login)) : here.length > 0 && !any.some(elsewhere) ? here[0] : undefined;
			return only?.id ?? null;
		} catch { return null; }
	};
}
