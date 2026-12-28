/**
 * What a triggers file alone says of the shared pools its automations name (issue #1683), for `pi-dispatch triggers check`: the file
 * loads, and these automations' jobs are refused all the same. Pure: which providers this deployment has on a plan is in no triggers
 * file, so a mix is said as what it needs where one is; doctor, which reads the connections, says it for this host.
 */
import { effectiveCostCapMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { MODEL_POOL_UNKNOWN, modelPoolVersions, poolsNamedBy } from "./model-pools.mjs";
import { reviewCapOf, reviewOfEntry } from "./review-stage.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";
import { isOff } from "./triggers.mjs";

/**
 * `[{ index, part, name, reason, scopes }]` over the loader's `triggers`, by row, those that are on: `model-pool-unknown` for a name no pool has (`scopes`: the
 * projects that do have one of it, where the others' jobs are refused), and `auth-route-unbounded` for a pool, in any of its versions,
 * that holds models of more than one provider, a plan-capable one among them, on an automation with no dollar limit and no "none".
 */
export function modelPoolNotes(triggers, modelPools = {}) {
	const plans = new Set(SUBSCRIPTION_ROUTE_PROVIDERS);
	const notes = [];
	for (const [index, entry] of triggers.entries()) {
		if (isOff(entry)) continue;
		const run = entry?.run;
		for (const { part, name } of poolsNamedBy(run)) {
			const versions = modelPoolVersions(modelPools, name, [null, ...Object.keys(modelPools)]);
			if (!versions.some(({ scope }) => scope === "default")) notes.push({ index, part, name, reason: MODEL_POOL_UNKNOWN, scopes: versions.map(({ scope }) => scope) });
			const cap = part === "review" ? reviewCapOf(reviewOfEntry(entry), run) : run.maxCostUsd;
			if (isNoLimit(cap) || effectiveCostCapMicros(cap, null) > 0) continue;
			const mixes = versions.filter(({ pool }) => {
				const providers = new Set(pool.candidates.map((ref) => splitModelEntry(ref).provider));
				return providers.size > 1 && [...providers].some((provider) => plans.has(provider));
			});
			if (mixes.length > 0) notes.push({ index, part, name, reason: "auth-route-unbounded", scopes: mixes.map(({ scope }) => scope) });
		}
	}
	return notes;
}

/** One note as a line, with its automation named by `ruleOf(index)`. */
export function modelPoolNoteText({ index, part, name, reason, scopes }, ruleOf) {
	const what = `${ruleOf(index)}${part === "review" ? ", its review" : ""}`;
	if (reason === MODEL_POOL_UNKNOWN) {
		return scopes.length === 0
			? `${what}: no shared pool is named ${name} in modelPools, so its jobs are refused as ${MODEL_POOL_UNKNOWN} before anything is spent`
			: `${what}: only project ${scopes.join(", ")} has a shared pool named ${name}, so its jobs anywhere else are refused as ${MODEL_POOL_UNKNOWN} before anything is spent`;
	}
	return `${what}: the shared pool ${name} holds models of more than one provider, and it sets no dollar limit. Where a subscription pays for some of them and an API key for the others, its jobs are refused as auth-route-unbounded before anything is spent: set run.maxCostUsd to an amount, or to "none"`;
}
