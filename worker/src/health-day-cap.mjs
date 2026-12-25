/**
 * Whether a project's own day cap would refuse a job now, for the repair record (issue #1316, `REQ-HEALTH-TARGETS`). Both of a row's
 * day caps are asked, as a job's pickup asks them: how many jobs it may start (`day`), and what they may spend (`dayUsd`), which holds
 * a job's whole cap before it starts, so a day with less left than that refuses it too. Reads two counters and reserves nothing.
 *
 * A job on a subscription that bills nothing holds no dollars at its pickup, and is judged here as if it did: which connection it
 * would take is settled only there.
 */
import { dayKey } from "./budget.mjs";
import { dollarWindowFits } from "./dollar-budget.mjs";
import { effectiveCostCapMicros } from "./money.mjs";
import { projectDollarCapsFor, projectRowFor, scopeKeyPrefix } from "./scoped-limits.mjs";

/** `limits()` the scoped limits as they are now, `maxCostUsd()` the deployment's per-job cap or null. */
export function makeProjectDayCap({ redis, limits, maxCostUsd = () => null, now = Date.now }) {
	return async function dayCapReached(project, run) {
		const day = new Date(now());
		const used = async (prefix) => Number((await redis.get(dayKey(day, prefix))) ?? 0);
		const row = projectRowFor(limits(), project);
		if (Number.isSafeInteger(row?.day) && (await used(scopeKeyPrefix(row.scope))) >= row.day) return true;
		const dollars = projectDollarCapsFor(limits(), project);
		if (!Number.isSafeInteger(dollars?.caps.day)) return false;
		// A cap of 0 holds nothing; a job with no cap at all is never started under a dollar window, so any spent day refuses it.
		const holds = effectiveCostCapMicros(run?.maxCostUsd, maxCostUsd()) ?? 1;
		return holds > 0 && !dollarWindowFits((await used(dollars.keyPrefix)) + holds, dollars.caps.day);
	};
}
