/**
 * What a very job asks of its agent and does not get (issues #1320 and #1843, `REQ-AGENT-GUARANTEES`), as each pickup sees it: its fields with the limit in dollars that holds for it, the login it is on, and whether this machine has pi packages staged.
 */
import { DEFAULT_AGENT, agentNeedsOf, agentShortfall } from "./agents.mjs";
import { jobProviders } from "./job-providers.mjs";
import { linesOf, openOfList } from "./model-agents.mjs";

/** The needs of `job` that its agent does not meet, or null for an agent the table does not hold. */
export const jobShortfall = (job, { packages = false, agents } = {}) => agentShortfall(job.agent, agentNeedsOf(job, { capped: Number.isSafeInteger(job.maxCostMicros), subscription: jobProviders(job).some((provider) => typeof job.logins?.[provider] === "string"), packages }), agents);

/**
 * Whether one of a job's models is left out because its agent can't do what the job asks, as a model that can't run is: only where a pool or a list has a model or a line of another agent for it. `agentOf(ref)` is that of a list's model. Where the
 * job has no other, it goes on to the pickup's own refusal, which names what is missing.
 */
export function leftForNeeds(job, { choice = {}, packages = false, agentOf = () => undefined } = {}) {
	const pool = job.modelSelection, refs = pool === undefined ? [`${job.provider}/${job.model}`, ...(job.fallbackModels ?? [])] : pool.candidates, name = (agent) => agent ?? DEFAULT_AGENT;
	// A list that begins on a plan never goes on to a key's model, so one with nothing else has no other.
	const others = (own) => (pool === undefined ? openOfList(refs, refs.filter((ref) => name(agentOf(ref)) === own)).length > 0 : refs.some((ref) => linesOf(pool, ref, { job, choice }).some(({ agent }) => name(agent) !== own)));
	return (candidate) => others(name(candidate.agent)) && jobShortfall(candidate, { packages })?.length > 0;
}
export const AGENT_LACKS = "agent-guarantee-missing";
/** The same before a pool's draw (`selectRandomModelJob`'s `agentRoom`): `check` is what its machine says of the agent. */
export const poolAgentRoom = (leftOut, check) => async (candidate) => (leftOut(candidate) ? { ok: false, managed: true, agent: candidate.agent, reason: AGENT_LACKS } : check(candidate));
