/**
 * What a triggers file alone says of the shared pools its automations name (issue #1683), for `pi-dispatch triggers check`: the file
 * loads, and these automations' jobs are refused all the same. Pure: which providers this deployment has on a plan is in no triggers
 * file, so a mix is said as what it needs where one is; doctor, which reads the connections, says it for this host.
 */
import { effectiveCostCapMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { AGENT_NOT_ALLOWED, agentLabel, agentOfJob, agentShut, linesOf, openIfPlanned, openOfList, openPool } from "./model-agents.mjs";
import { DEFAULT_AGENT, agentOpen } from "./agents.mjs";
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

/**
 * Issue #1778: `[{ index, agents }]`, the automations that are on and whose every model belongs to an agent that takes no jobs, so each of their jobs is refused. One that names no
 * provider runs on the deployment's, which is in no triggers file: the console says it for that one.
 */
export function modelAgentNotes(triggers, { modelPools = {}, modelAgents: choice = {}, allowed = agentOpen } = {}) {
	const isShut = (agent) => agentShut(agent, allowed), labels = (agents) => [...new Set(agents.filter(isShut))].map(agentLabel);
	return triggers.flatMap((entry, index) => {
		const run = entry?.run;
		if (isOff(entry) || run === undefined || run.command !== undefined) return [];
		const named = poolsNamedBy(run).find((one) => one.part === "work"), pools = named === undefined ? (run.modelSelection === undefined ? [] : [run.modelSelection]) : modelPoolVersions(modelPools, named.name, [null, ...Object.keys(modelPools)]).map(({ pool }) => pool);
		if (pools.length > 0) {
			const none = pools.filter((pool) => openPool(pool, { job: run, choice, allowed }).open.size === 0);
			// Pi helps only a pool that has a share for it: one that gives these models to another agent alone needs that split taken out.
			const split = none.some((pool) => openPool(pool, { job: { ...run, agent: DEFAULT_AGENT }, choice, allowed }).open.size === 0);
			return none.length === 0 ? [] : [{ index, ...(split ? { split } : {}), agents: labels(none.flatMap((pool) => pool.candidates.flatMap((ref) => linesOf(pool, ref, { job: run, choice }).map((line) => line.agent)))) }];
		}
		if (named !== undefined || typeof run.provider !== "string" || typeof run.model !== "string") return [];
		const agentOf = (ref) => agentOfJob(run, splitModelEntry(ref)?.provider, { choice }), refs = [`${run.provider}/${run.model}`, ...(run.fallbackModels ?? [])], shut = refs.filter((ref) => isShut(agentOf(ref)));
		// Who pays for a model is each machine's to know, not this file's.
		const ifPlanned = openIfPlanned(refs, shut);
		return shut.length === 0 || (openOfList(refs, shut).length > 0 && !ifPlanned) ? [] : [{ index, ...(ifPlanned ? { ifPlanned } : {}), agents: labels(shut.map(agentOf)) }];
	});
}
/** One such note as a line. */
export function modelAgentNoteText({ index, agents, split = false, ifPlanned = false }, ruleOf) {
	const names = agents.join(" and "), those = agents.length === 1 ? "that" : "those";
	if (ifPlanned) return `${ruleOf(index)}: its first model runs with ${names}, and this release runs no job with ${those}, so its jobs go on with the others only on a machine where a plan pays for one of them, and are refused as ${AGENT_NOT_ALLOWED} anywhere else: set run.agent to "pi", or give pi these models in modelAgents`;
	const why = agents.length === 0 ? "it is kept with pi, and its pool has no share with pi" : `its models run with ${names}, and this release runs no job with ${those}`;
	return `${ruleOf(index)}: ${why}, so its jobs are refused as ${AGENT_NOT_ALLOWED} before anything is spent: ${split ? "take that split out of the pool's agents, or give it a share with pi" : 'set run.agent to "pi", or give pi these models in modelAgents'}`;
}
