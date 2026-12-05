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
 *     subscription ran out or needs signing in again (the owner's 5 Dec decision). Class `subscription`;
 *   - or it passes the failover candidate check (`checkFailoverCandidate`: a model the catalog or the overlay knows,
 *     priced, and a credential for its provider on this host: a key, a keyless endpoint, or a pi login). Class `free` when
 *     it is served by a declared endpoint and zero-rated as pi composes it (`zeroRatedVerdict`), else `api`.
 * Anything else is not held, with the check's reason (`why`), and the role goes on to its next candidate.
 *
 * `subscriptionCheck(candidate)` is the subscription runtime's `check` (null where none is configured); `credential` the
 * worker's `checkProviderCredential`; `models` the overlay's models.json (null for none), or a function that reads it,
 * asked once and only when a candidate needs it; `lookup` the builtin catalog. The answer for each ref is kept, so one
 * pickup asks each candidate once.
 */
import { checkFailoverCandidate } from "./model-failover.mjs";
import { zeroRatedVerdict } from "./model-endpoints.mjs";
import { splitModelEntry } from "./model-ref.mjs";

/** The billing classes a held candidate is in. A job's roles take candidates of one paid class, beside `free` ones. */
export const ROLE_CLASSES = Object.freeze(["subscription", "api", "free"]);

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
		if (typeof subscriptionCheck === "function") {
			const checked = await subscriptionCheck(candidate);
			if (checked?.unavailable) throw new Error("subscription state unavailable");
			if (managedOf(checked)) return { held: true, cls: "subscription" };
		}
		const read = overlayNow();
		const bad = await checkFailoverCandidate(candidate, { models: read, endpoints, credential, ...(lookup ? { lookup } : {}) });
		if (bad) return { held: false, why: bad };
		const zero = zeroRatedVerdict({ models: read, endpoints, refs: [{ provider: split.provider, id: split.model }], ...(lookup ? { builtinModel: lookup } : {}) });
		return { held: true, cls: zero.zeroRated ? "free" : "api" };
	};
	return async (ref) => {
		if (!kept.has(ref)) kept.set(ref, judge(ref));
		return kept.get(ref);
	};
}
