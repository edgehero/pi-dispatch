/**
 * WHICH AGENT WORKED ON A RUN (issue #1778, `REQ-AGENT-ON-A-TASK`), off its record. pi works on every run whose record says nothing, so a deployment that never chose another
 * agent reads as it always did: every helper here answers null for it.
 *
 * And when a person may let pi go on. One agent can't read what another said and thought, so pi never takes a task over by itself: it would draw from another limit.
 */
import { poolOfJob } from "./pool-names.mjs";
import { AGENT_NOT_ALLOWED, agentLabel, openPool } from "@edgehero/pi-dispatch/model-agents";
import { DEFAULT_AGENT } from "@edgehero/pi-dispatch/agents";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "@edgehero/pi-dispatch/subscription-routes";
import { recordedAgent, recordedRefusedTools, sumPlanUsed } from "@edgehero/pi-dispatch/run-history";

/** The name of the agent other than pi that ran it, or that it was refused for; null for pi's. */
export const otherAgentOf = (record) => { const name = recordedAgent(record?.agent); return name === null ? null : agentLabel(name); };

/** Who a page says did a run: the agent by its name, `pi` for every run that says nothing. */
export const didBy = (record) => otherAgentOf(record) ?? DEFAULT_AGENT;

/**
 * Who worked on the runs of a task, by name. `["pi"]` where nothing says another agent did, and none where every run was refused for its agent, so nobody began. Beside another
 * agent, pi is named for a run that started alone: one refused before that is no work of pi's.
 */
export function workersOf(runs) {
  const all = Array.isArray(runs) ? runs : [], begun = all.filter((run) => run?.reason !== AGENT_NOT_ALLOWED);
  if (begun.length === 0) return all.length === 0 ? [DEFAULT_AGENT] : [];
  const others = begun.some((run) => otherAgentOf(run) !== null);
  return [...new Set((others ? begun.filter((run) => otherAgentOf(run) !== null || run?.ran !== false) : begun).map((run) => otherAgentOf(run) ?? DEFAULT_AGENT))];
}

/** The tools an agent was refused that ended its run, as one line, or null. */
export const refusedToolsText = (record) => (otherAgentOf(record) === null ? null : recordedRefusedTools(record?.refusedTools)?.join(", ") ?? null);

/**
 * What a run, or several, took of the plan of their agent (issue #1843), `[{ limit, said }]` with the week first: `its week` and `at least 3%`. The agent's own program was asked right before and right
 * after, and its provider counts some of it later, so it is never less than this. Nothing counted yet is said so, never as 0%. None where no run says.
 */
export function planUsedParts(planUsed) {
  const said = (used) => (used > 0 ? `at least ${used < 10 ? used : Math.round(used)}%` : "nothing counted yet");
  return [...(sumPlanUsed([planUsed]) ?? [])].reverse().map(({ window, used }) => ({ limit: LIMIT_WORDS[window], said: said(used), none: !(used > 0) }));
}
const LIMIT_WORDS = Object.freeze({ "five-hour": "5 hours", "seven-day": "week" });
/** The same as one line: `at least 3% of its week and at least 12% of its 5 hours`, or null. */
export function planUsedText(planUsed) {
  const parts = planUsedParts(planUsed);
  return parts.length === 0 ? null : parts.every((p) => p.none) ? `nothing counted yet of its ${parts.map((p) => p.limit).join(" or its ")}` : parts.filter((p) => !p.none).map((p) => `${p.said} of its ${p.limit}`).join(" and ");
}

/** What each agent draws from, by its provider: Google gives its own agent other limits than apps such as pi. */
const DRAWS = Object.freeze({ "google-ai-ultra": Object.freeze({ [DEFAULT_AGENT]: "the month Google gives apps such as pi", antigravity: "its own 5 hours and week, and not pi's month" }) });
export const agentDraws = (provider, agent) => DRAWS[provider]?.[agent] ?? null;

/**
 * What pi draws from on a job that is given to it, by the models it can really get there: those its pool has open for pi, its own with its next ones, or the deployment's own
 * (`deployment`, `{ provider, model }`, null where the service's own `.env` was not read). Null where that is not known, as for a role or a shared pool nobody could read, so a page
 * names no limit it is not sure of. A next model that only a key pays for is left out after a plan's, since a key never takes over from a plan.
 */
export function piDrawsFrom(job, pool, deployment) {
  if (pool === null && job?.modelSelection !== undefined) return null;
  const model = job?.model ?? deployment?.model;
  if (pool === null && (typeof model !== "string" || model.startsWith("role:"))) return null;
  const providers = pool !== null ? [...openPool(pool, { job: { agent: DEFAULT_AGENT } }).open.keys()].map((ref) => ref.split("/")[0]) : [job?.provider ?? deployment?.provider, ...(job?.fallbackModels ?? []).map((ref) => String(ref).split("/")[0])];
  if (providers.length === 0 || providers.some((name) => typeof name !== "string" || name === "")) return null;
  const planned = pool === null && agentDraws(providers[0], DEFAULT_AGENT) !== null, hasPlan = (name) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(name);
  return [...new Set(planned ? providers.filter(hasPlan) : providers)].map((name) => agentDraws(name, DEFAULT_AGENT) ?? (hasPlan(name) ? `your ${name} plan${planned ? "" : " or key"}` : name)).join(", or ");
}

/** Whether a person may let pi go on with it: another agent ran it, or it was refused for one. */
export const piMayGoOn = (record) => otherAgentOf(record) !== null || record?.reason === AGENT_NOT_ALLOWED;

/** Why pi can't be let go on with a run, or null. `pool` is what the job draws from, where it draws. */
export function piGoesOnRefusal(record, { pool = null } = {}) {
  if (!piMayGoOn(record)) return `pi ran ${String(record?.jobId)} itself, so there is nothing to hand over; run it again instead`;
  if (pool !== null && openPool(pool, { job: { agent: DEFAULT_AGENT } }).open.size === 0) return `the pool that ${String(record?.jobId)} draws from has no share of a model with pi; give pi a share of it on Spend > Models first`;
  return null;
}

/** The pool a job draws from, its own or the shared one it names, or null for a job of one model and for a pool nobody can read. */
export function drawnFrom(job, pools) {
  const own = job?.modelSelection;
  if (Array.isArray(own?.candidates)) return own;
  const shared = typeof pools === "function" ? poolOfJob(job, pools) : null;
  return Array.isArray(shared?.candidates) ? shared : null;
}
