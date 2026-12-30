/**
 * What a host holds of a model role's candidates (issue #1193, interchangeable models): the pickup asks it about each
 * candidate a role lists, in order, and the role takes the first one this host holds (`resolveRoleCandidates`,
 * model-roles.mjs). ONE judge for the worker's pickup and the console's per-host preview, so the preview's "strong is the
 * subscription on a and b, OpenRouter on c" is the pickup's own answer.
 *
 * A candidate is HELD when:
 *   - its provider is bound to a subscription connection on this host (the subscription runtime's check says the route is
 *     managed). Such a candidate is held whatever its quota or sign-in says: the job then waits or is refused by the
 *     subscription's own step after the roles are chosen, and a role never moves on to a paid candidate because a
 *     subscription ran out or needs signing in again (the owner's 5 Dec decision). Class `subscription`. The one
 *     exception is a model the connection can never reach (issue #1252, `auth-model-not-offered`: a ChatGPT sign-in
 *     offers only its Codex catalog): not held, with that reason, so the role goes on to its next candidate;
 *   - or it passes the failover candidate check (`checkFailoverCandidate`: a model the catalog or the overlay knows,
 *     priced, and a credential for its provider on this host: a key, a keyless endpoint, or a pi login). Class `free` when
 *     it is served by a declared endpoint and zero-rated as pi composes it (`zeroRatedVerdict`), else `api`.
 * Anything else is not held, with the check's reason (`why`), and the role goes on to its next candidate.
 *
 * Issue #1298: a held subscription candidate whose window the quota store confirms used up also carries `limited`
 * (`{ why, freeAt }`), so the role may move to another subscription candidate it holds; the cooldown and dollar window of
 * any candidate are the pickup's own `limited` seam.
 *
 * `subscriptionCheck(candidate)` is the subscription runtime's `check` (null where none is configured); `credential` the
 * worker's `checkProviderCredential`; `models` the overlay's models.json (null for none), or a function that reads it,
 * asked once and only when a candidate needs it; `lookup` the builtin catalog. The answer for each ref is kept, so one
 * pickup asks each candidate once.
 */
import { creditPayer, heldLogin } from "./job-logins.mjs";
import { readModelCooldown } from "./model-cooldowns.mjs";
import { byProvider, creditCouldPay } from "./login-next.mjs";
import { checkFailoverCandidate, modelWindowHasRoom } from "./model-failover.mjs";
import { zeroRatedVerdict } from "./model-endpoints.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { candidateWindowReservation, paidByCredit } from "./reserve-estimate.mjs";
import { modelDollarRows } from "./scoped-limits.mjs";
import { SUBSCRIPTION_MODEL_NOT_OFFERED } from "./subscription-catalog.mjs";

/** The billing classes a held candidate is in (model-roles.mjs holds them, for the run record's role choice too). */
export { ROLE_CLASSES } from "./model-roles.mjs";

const managedOf = (s) => s?.rootManaged ?? (s?.managed === true || (Array.isArray(s?.managed) && s.managed.length > 0));

export function makeRoleHolds({ job, models = null, endpoints = [], credential = null, subscriptionCheck = null, lookup = undefined } = {}) {
	const kept = new Map();
	let overlay;
	let overlayRead = false;
	const overlayNow = () => {
		if (!overlayRead) {
			overlay = typeof models === "function" ? models() : models;
			overlayRead = true;
		}
		return overlay ?? null;
	};
	const judge = async (ref) => {
		const split = splitModelEntry(ref);
		if (!split || split.model.startsWith("role:")) return { held: false, why: "model-unknown" };
		const candidate = { ...job, provider: split.provider, model: split.model, models: [ref] };
		delete candidate.modelRole;
		delete candidate.modelRoles;
		delete candidate.fallbackModels;
		// A candidate is judged alone: the job's auxiliary grant names models the singleton list does not, which the
		// subscription check answers as an unbounded managed route, so every candidate read as a held subscription.
		delete candidate.auxiliaryModels;
		// Issue #1751: whether its plan's credit may pay is a question about the whole job: one that may call another provider's model has no
		// credit, and judged alone each candidate would seem to have it, be no limit, and start on paid extra usage before the role's next model.
		if (!creditCouldPay(job, split.provider, { aux: byProvider(job.auxiliaryModels ?? []) })) delete candidate.payers;
		if (typeof subscriptionCheck === "function") {
			const checked = await subscriptionCheck(candidate);
			if (checked?.unavailable) throw new Error("subscription state unavailable");
			// Issue #1252: a model the connection's catalog does not offer is not held, so the role goes on to its next
			// candidate: that model fails at its first call however much quota is left. Every other refusal of a managed
			// route keeps it held (the owner's 5 Dec rule below).
			if (managedOf(checked) && checked.reason === SUBSCRIPTION_MODEL_NOT_OFFERED) return { held: false, why: SUBSCRIPTION_MODEL_NOT_OFFERED, cls: "subscription" };
			// Issue #1298: still held (the 5 Dec rule), but a subscription whose window is confirmed used up is `limited`, so a
			// role may move to another SUBSCRIPTION candidate of its own; never to a paid one (`resolveRoleCandidates`).
			// Issue #1606: and one whose used-up plan has a credit that pays for this job is not limited at all: the same model goes before the next.
			if (paidByCredit(checked)) return { held: true, cls: "subscription", credit: true };
			// Issue #1751: one that would start on paid extra usage has a full plan, so another subscription candidate of the role goes before it.
			const extra = Array.isArray(checked?.managed) ? checked.managed.find((row) => row.onExtraUsage === true) : undefined;
			if (extra) return { held: true, cls: "subscription", limited: { why: "subscription-quota", freeAt: Number.isSafeInteger(extra.planUntil) ? extra.planUntil : null } };
			if (managedOf(checked)) return { held: true, cls: "subscription", ...(checked.ok !== true && checked.wait === "subscription-quota" && checked.status?.state === "exhausted" && checked.status?.bindingValid !== false ? { limited: { why: "subscription-quota", freeAt: Number.isSafeInteger(checked.status?.until) ? checked.status.until : null } } : {}) };
		}
		const read = overlayNow();
		const bad = await checkFailoverCandidate(candidate, { models: read, endpoints, credential, ...(lookup ? { lookup } : {}) });
		if (bad) return { held: false, why: bad };
		const zero = zeroRatedVerdict({ models: read, endpoints, refs: [{ provider: split.provider, id: split.model }], ...(lookup ? { builtinModel: lookup } : {}) });
		return { held: true, cls: zero.zeroRated ? "free" : "api" };
	};
	const holds = async (ref) => {
		if (!kept.has(ref)) kept.set(ref, judge(ref));
		return kept.get(ref);
	};
	/** The same questions for a job that may call `all` these models. */
	holds.over = (all) => makeRoleHolds({ job: { ...job, models: all }, models, endpoints, credential, subscriptionCheck, lookup });
	return holds;
}

/**
 * Issue #1298: a role candidate's own limit, a cooldown or a full dollar window (`{ why, freeAt }`, null for none), so the
 * role takes the next one of its class (`resolveRoleCandidates`); a used-up subscription is the holds' own mark. A read that
 * fails says nothing is limited, so the role takes the candidate it always took. `overlay` reads the overlay models.json.
 * `logins` are the job's own (issue #1605), as the pickup resolved them: never the ones its data names, which `base` may hold.
 * `hold` is the candidate's own from above: one the credit pays for (issue #1606) is cooled by its credit alone, and has no window.
 */
export function makeRoleLimited({ redis, limits, now, logins = null, endpoints = [], overlay = () => null, builtinModel = undefined }) {
	return async (ref, base, hold = null) => {
		try {
			const login = heldLogin({ logins }, splitModelEntry(ref)?.provider);
			const onCredit = hold?.credit === true && login !== null;
			const cooldown = await readModelCooldown(redis, ref, { now, login: onCredit ? creditPayer(login) : login });
			if (cooldown) return { why: "cooldown", freeAt: cooldown.until };
			if (onCredit || modelDollarRows(limits, [ref]).length === 0) return null;
			const split = splitModelEntry(ref);
			if (!split) return null;
			// The effective job (pickupModelRoles hands it): its `maxCostMicros` is what the window is judged against.
			const candidate = { ...base, provider: split.provider, model: split.model, models: [ref] };
			const reservation = candidateWindowReservation(candidate, null, { modelEndpoints: { endpoints, models: overlay(), set: [] }, builtinModel });
			if (!Number.isSafeInteger(reservation)) return null;
			return (await modelWindowHasRoom(redis, ref, { ...candidate, maxCostMicros: reservation }, limits, now())) ? null : { why: "window", freeAt: null };
		} catch {
			return null;
		}
	};
}
