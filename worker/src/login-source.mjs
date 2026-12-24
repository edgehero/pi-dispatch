/**
 * Which logins one pickup runs its job on (issue #1605, `REQ-WORK-LOGINS`): the one place it is decided, from this worker's own files
 * and its own record, never from the job's data. In this order, and the first that has an answer has the whole of it:
 *
 *   1. THE RUN IT ALREADY IS, or goes on with (login-pins.mjs). A later attempt has its own pin; a recovery, a run after an answer
 *      or an approval and a reply to a parked conversation have the pin of the run they go on with (`sourceOf`). No choice, no
 *      default and no list of next logins is asked then.
 *   2. THE CHOICE, for work that never started: the automation's `run.logins`, then its project's `logins`, provider by provider,
 *      then this host's defaults. For a chained child what its parent's choice was, since its own data names no automation.
 *
 * NOT FOUND IS NOT "NOTHING CHOSEN". Every doubt has an answer with a name, and none of them is the default:
 *   - `{ refused: "login-automation-changed" }`: the automation is gone or is no longer the job's, and it may have chosen;
 *   - `{ refused: "login-project-unknown" }`: a council of a project this file does not hold;
 *   - `{ refused: "login-pin-missing" }`: this run was started on a login and the record of which is gone or damaged;
 *   - `{ wait: "login-choice" }`: the triggers file was never read here, or is not here while the job says its automation chose;
 *   - `{ newer: true }`: a newer pi-dispatch wrote the pin.
 * A read of Valkey that fails is thrown, for the pickup's own retry: nothing was spent.
 */
import { LOGIN_PIN_FINISHED_TTL_MS, LOGIN_PIN_TTL_MS, readLoginPin, writeLoginPin } from "./login-pins.mjs";
import { subscriptionRoutes } from "./model-ref.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

/** A council's job, its reference or what it resolved to (council-runtime.mjs `isCouncil`, whose module runs councils). */
const isCouncil = (data) => data.kind === "council" || data.council !== undefined;

/** A plain copy of `map`'s string entries, over `under`. */
const over = (under, map) => ({ ...under, ...(map ?? {}) });

/**
 * `findLogins(data)` triggers-file.mjs `makeFindLogins`; `projects()` this host's projects as last read; `sourceOf(job)` the
 * run this one goes on with, `{ runId, at }` with when it ended where known, or null (login-runs.mjs); `defaults()` this host's default
 * logins, null where it has no connections file.
 *
 * Answers `{ logins, why, chosen, pinned, from }`: `logins` for `withLogins` (a provider to an id, or to null where the pin says an
 * API key paid), null for nothing to say; `why` who chose each; `chosen` what a child of this job inherits; `pinned` whether a run
 * decided it; `own` where that is this very job, `from` the other run it is, `parked` where a conversation says so, `host` the machine
 * that wrote it. `goesOnWith` in place of `sourceOf`, null for new work (`makeSettleLogins`).
 */
export function makeLoginSource({ redis, findLogins, projects = () => [], sourceOf = async () => null, defaults = async () => null, now = Date.now }) {
	/** The pin of `runId`, its three bad answers turned into the pickup's. */
	const pinOf = async (runId, options) => {
		const pin = await readLoginPin(redis, runId, options);
		return pin?.newer ? { newer: true } : pin?.invalid ? { refused: "login-pin-missing" } : pin;
	};
	const held = (pin, more = {}) => ({ logins: { ...pin.logins }, why: { ...pin.why }, chosen: { ...pin.chosen }, pinned: true, from: null, host: pin.host, ...more });

	return async function loginsOf(job, { project = null, priorRecord = null, goesOnWith } = {}) {
		const data = job.data ?? {};
		const own = await pinOf(job.id, { queuedAt: job.timestamp });
		if (own?.newer || own?.refused) return own;
		if (own) return held(own, { own: true });
		// The attempt before this one says it ran on a login, and what holds this one to it is gone.
		if (Array.isArray(priorRecord?.logins) && priorRecord.logins.length > 0) return { refused: "login-pin-missing" };
		const source = goesOnWith === undefined ? await sourceOf(job) : goesOnWith;
		if (source?.newer) return { newer: true };
		if (source) {
			const pin = await pinOf(source.runId);
			if (pin?.newer || pin?.refused) return pin;
			if (pin) return held(pin, { from: source.runId, parked: source.parked === true });
			// None there: that run is of a release before this one, and this goes on as it did then. Unless it ended so long ago that a
			// pin would be gone by now, and nobody can tell.
			if (Number.isSafeInteger(source.at) && now() - source.at >= LOGIN_PIN_TTL_MS) return { refused: "login-pin-missing" };
		}

		const automation = await automationLogins(data, job.timestamp);
		if (automation.wait || automation.refused || automation.newer) return automation;
		if (project === null && isCouncil(data)) return { refused: "login-project-unknown" };
		const ofProject = project === null ? undefined : (projects() ?? []).find((row) => row.id === project)?.logins;
		const host = await defaults();
		const chosen = over(ofProject, automation.logins);
		const logins = over(host, chosen);
		const why = Object.fromEntries(Object.keys(logins).map((provider) => [provider, Object.hasOwn(automation.logins ?? {}, provider) ? "automation" : Object.hasOwn(chosen, provider) ? "project" : "default"]));
		// A run of a release before this one, gone on with: no list of next logins is asked for it (login-next.mjs).
		return { logins: Object.keys(logins).length === 0 ? null : logins, why, chosen, pinned: false, from: null, ...(source ? { goesOn: true } : {}) };
	};

	async function automationLogins(data, queuedAt) {
		// A chained child carries its parent's work on, on what a person chose for it. Its data names no automation to ask.
		if (typeof data.parentJobId === "string" && data.parentJobId !== "") {
			const parent = await pinOf(data.parentJobId);
			if (parent?.newer || parent?.refused) return parent;
			// Queued as its parent ended. After this long the parent's own is gone, and what was chosen for it cannot be told.
			if (parent === null && Number.isSafeInteger(queuedAt) && now() - queuedAt >= LOGIN_PIN_FINISHED_TTL_MS) return { refused: "login-pin-missing" };
			return { logins: parent?.chosen };
		}
		const found = findLogins(data);
		if (found.unreadable !== undefined) return { wait: "login-choice" };
		if (found.changed === true) return { refused: "login-automation-changed" };
		return { logins: found.logins };
	}
}

/**
 * Every provider with logins, to what this run has for it: an id, or null for none, which holds a later attempt to a key where a key
 * paid. `admitted` is the job's own map once it was admitted, which has the same ids and is the one it started on.
 */
export const wholeLogins = (logins, admitted = null) => Object.fromEntries(SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => [provider, admitted?.[provider] ?? logins?.[provider] ?? null]));

/** What the run record says of a job's logins: the id and who chose it, for each provider it may call that has one. */
export const recordedLoginsOf = (job, { logins, why }) => [...new Set(subscriptionRoutes(job).map((ref) => ref.provider))].filter((provider) => typeof logins?.[provider] === "string")
	.map((provider) => ({ provider, id: logins[provider], why: why?.[provider] ?? "default" }));

/** Whether two answers put a job on the same logins. */
export const sameLogins = (a, b) => JSON.stringify(wholeLogins(a)) === JSON.stringify(wholeLogins(b));

/**
 * Once the workspace is prepared and before anything is spent: the conversation a run resumes is known for certain, and it may not be
 * the one its logins were taken from. A pull request's is known only after its branch was read; one that was parked may turn out too
 * old to resume, and the run starts afresh, which is new work and chooses again. `true` where they were written down anew, as this
 * job's own pin, for it to be taken up again (`LoginsMovedHold`): the login a container starts on is never changed on the way.
 */
export function makeSettleLogins({ redis, loginsOf, host = null }) {
	return async function settleLogins(job, source, session, { project = null } = {}) {
		const parked = session?.resume === true && session.parkedSource?.todo !== true ? session.parkedSource?.runId ?? null : null;
		// An approval and an answer name the run that asked themselves, whatever the conversation says of itself.
		if (source.own === true || (source.from !== null && source.parked !== true) || parked === source.from || (parked === null && source.parked !== true)) return false;
		const right = await loginsOf(job, { project, goesOnWith: parked === null ? null : { runId: parked, at: session.parkedSource.at } });
		if (right.newer || right.refused || right.wait) return right;
		if (sameLogins(right.logins, source.logins)) return false;
		await writeLoginPin(redis, pinOfSource(job, { ...right, logins: wholeLogins(right.logins) }, host));
		return true;
	};
}

/** The pin of `job` on what its pickup decided. */
export const pinOfSource = (job, source, host = null) => ({ runId: job.id, queuedAt: job.timestamp, logins: source.logins, why: source.why ?? {}, chosen: source.chosen ?? {}, host });
