/**
 * WHICH AGENT RUNS A MODEL (issue #1778, `REQ-AGENT-OF-A-MODEL`, `INT-TRIGGERS-FILE-CONTRACT` `modelAgents`). pi runs every model until a person says otherwise, once,
 * for all models of a provider:
 *
 *   "modelAgents": { "google-ai-ultra": "antigravity" }
 *
 * Automations and pools go on naming models. An agent brings a limit of its own, so the same model with each of its agents can be two lines of one pool, each with its share:
 *
 *   "modelSelection": { "strategy": "random", "candidates": ["google-ai-ultra/gemini-4-neon"], "agents": { "google-ai-ultra/gemini-4-neon": { "antigravity": 35, "pi": 10 } } }
 *
 * WHY THE SPLIT STANDS BESIDE THE CANDIDATES, and is no candidate of its own: a candidate is a model everywhere else, in its price, its limits, its login and its cooldown, and
 * two entries of one model would count each of those twice. A model's weight is the sum of its lines (model-ref.mjs `modelSelectionWeight`).
 *
 * NOTHING CHANGES AGENT BY ITSELF. A line whose agent takes no jobs leaves the draw, as a model that can't run does, and the other lines keep their relative shares. A job whose
 * only model is another agent's is refused before anything is spent, and pi does not take it over: it would draw from another limit.
 *
 * Pure, and beside the pools' own module, so the loader, the worker and the console judge the block by one rule.
 */
import { AGENT_NAMES, DEFAULT_AGENT, agentOpen } from "./agents.mjs";
import { TRIAL_AGENTS } from "./agent-trial-record.mjs";
import { modelSelectionWeight, splitModelEntry } from "./model-ref.mjs";
import { MODEL_AGENT_NAMES, agentsOfProvider } from "./model-agent-names.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";

export { MODEL_AGENT_NAMES, agentsOfProvider } from "./model-agent-names.mjs";

/** The reason of a job, and of a pool, whose only agent takes no jobs. */
export const AGENT_NOT_ALLOWED = "agent-not-allowed";

/** An agent's name in a sentence. */
export const agentLabel = (name) => (name === DEFAULT_AGENT || name === undefined ? DEFAULT_AGENT : Object.hasOwn(TRIAL_AGENTS, name) ? TRIAL_AGENTS[name].label : String(name));

/** A misspelt block would leave every model with pi while the file reads as though it chose, so it is refused by name. */
export function isModelAgentsNearMiss(key) {
	if (key === "modelAgents") return false;
	return ["modelagents", "modelagent", "agentsofmodels", "agentofmodel", "provideragents", "agents"].includes(String(key).normalize("NFKC").replace(/[^a-z]/gi, "").toLowerCase());
}

/** The validated `modelAgents`, provider to agent, `{}` when the file has none. Throws a config error that names the provider. */
export function validateModelAgents(value) {
	if (value === undefined) return {};
	const bad = (message) => { throw Object.assign(new Error(message), { piDispatchConfig: true }); };
	const can = Object.keys(MODEL_AGENT_NAMES);
	if (value === null || typeof value !== "object" || Array.isArray(value)) bad('modelAgents must be an object from a provider to the agent that runs its models, such as { "google-ai-ultra": "antigravity" }');
	for (const [provider, agent] of Object.entries(value)) {
		if (!Object.hasOwn(MODEL_AGENT_NAMES, provider)) bad(`modelAgents names a provider whose models only pi runs (another agent can run those of ${can.join(", ")})`);
		if (agent === DEFAULT_AGENT) bad(`modelAgents.${provider} is "pi", which is what it is without an entry: leave it out`);
		if (!MODEL_AGENT_NAMES[provider].includes(agent)) bad(`modelAgents.${provider} must be ${MODEL_AGENT_NAMES[provider].map((name) => JSON.stringify(name)).join(" or ")}`);
	}
	return { ...value };
}

/**
 * Jobs that are pi's own, whatever runs the models: they are made of pi (its session, its tools, its extensions), or are one small question of pi-dispatch's own. A resident never
 * comes here at all. A fork goes on in the talk of a run that pi had. What of them uses such a model goes on drawing from pi's limit.
 */
const PI_ONLY = Object.freeze(["command", "packageCanary", "watch", "answerDraft", "questionGrouping", "watchDecisionModel", "answerDecisionModel", "questionGroupModel", "modelPoolCheck", "dispatcherDecision", "dispatcherDecisionModel", "council", "taskDraft", "fixDraft", "workflowStep", "fork"]);
export const staysWithPi = (job) => job?.canary === true || PI_ONLY.some((field) => job?.[field] !== undefined && job[field] !== null);

/**
 * The agent of a job on a model of `provider`: what its automation holds it to (`run.agent`), else what a person chose for that provider's models. `ran` says that this job already
 * worked on this very model: that was with pi, and it stays with pi, also where the choice changed under it. A job that worked on another model did not, so its other models follow
 * the choice: pi would draw from a limit it was not given.
 */
export function agentOfJob(job, provider, { choice = {}, ran = false } = {}) {
	// A job that another agent began has that one for the models it can run. A list may go on with a model it can't, which is pi's.
	if (job?.agent !== undefined) return Object.hasOwn(TRIAL_AGENTS, String(job.agent)) && !agentsOfProvider(provider).includes(job.agent) ? DEFAULT_AGENT : job.agent;
	if (ran || staysWithPi(job)) return DEFAULT_AGENT;
	return typeof provider === "string" && Object.hasOwn(choice, provider) ? choice[provider] : DEFAULT_AGENT;
}

/** The agents that are not pi which a triggers document names: for a provider's models, in a shared pool, or in an automation's own. */
export function agentsNamedIn(document) {
	const pools = [...Object.values(document?.modelPools ?? {}).flatMap((group) => Object.values(group ?? {})), ...(Array.isArray(document?.triggers) ? document.triggers : []).map((entry) => entry?.run?.modelSelection)];
	const named = [...Object.values(document?.modelAgents ?? {}), ...pools.flatMap((pool) => Object.values(pool?.agents ?? {}).flatMap((shares) => Object.keys(shares ?? {})))];
	return AGENT_NAMES.filter((agent) => agent !== DEFAULT_AGENT && named.includes(agent));
}

/** Whether a plan is all that can pay for a provider's models: pi has no key variable for it, as for Google AI Ultra. */
export const onlyPlanPays = (provider) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && subscriptionRoute(provider).keyEnv.length === 0;

/** Whether a job goes on after an answer, an approval or a crash, or goes back to a change it made. One that another agent began names it (`agent`, written at its start), so of every other one pi had it. `data` is the job's own. */
export const agentJobGoesOn = (data) => Boolean(data?.recoveryOf || data?.followUp || data?.parkedReply || data?.approvalRequestId || data?.questionContinuation);
/** Whether a queued job was tried before. That says nothing of what the try came to: one may have failed before its model was chosen. */
export const agentJobRetried = (job) => Number(job?.attemptsMade) > 0 || Number(job?.stalledCounter) > 0;
/** The model a try worked on, by its record, or null for one that started no container, and for none. */
export function modelOfTry(record) {
	if (record === null || typeof record !== "object" || record.budgetReserved === false || record.reason === "container-never-started") return null;
	const ref = `${record.provider}/${record.model}`;
	return typeof record.provider === "string" && typeof record.model === "string" && splitModelEntry(ref) !== null ? ref : null;
}

/** The models of a job in order (`refs`, one or a list) whose agent takes no jobs. `ran` is the one its last try worked on, where that is known. */
export const closedModels = (job, refs, { choice = {}, ran = null, allowed = agentOpen } = {}) => refs.filter((ref) => agentShut(agentOfJob(job, splitModelEntry(ref)?.provider, { choice, ran: ref === ran }), allowed));

/**
 * The same of a job that goes on after an answer or an approval. Which of its models it worked on before is not known here, so it follows the choice too, as long as that leaves a model it
 * can go on with. Where it leaves none, the job worked on its first with pi, and pi keeps that one: an answer is no reason to lose it. `onPlan(ref)` says whether a plan pays for a
 * model here, null where nothing on this machine can tell. A list whose first model was given to another agent begins on a plan, for no key pays for that agent, so it never goes on to one (issue #1869).
 */
export async function closedOnGoing(job, refs, { choice = {}, ran = null, onPlan = null, allowed = agentOpen } = {}) {
	const closed = closedModels(job, refs, { choice, ran, allowed }), open = refs.filter((ref) => !closed.includes(ref));
	if (!closed.includes(refs[0]) || job?.agent !== undefined) return closed;
	const goOn = onPlan === null ? open : (await Promise.all(open.map(onPlan))).filter(Boolean);
	return goOn.length > 0 ? closed : closed.slice(1);
}

/** Whether a job is another agent's whose jobs do not run (`JOB_AGENTS`). A name that is no agent at all is the later check's, which says so. */
export const agentShut = (agent, allowed = agentOpen) => !allowed(agent) && Object.hasOwn(TRIAL_AGENTS, String(agent));
/** What a worker allows that has nothing to run another agent with (`agent-runtime.mjs`). */
export const piAlone = (agent = DEFAULT_AGENT) => agent === DEFAULT_AGENT;

/**
 * The agent that keeps a job from running where it is refused `agent-not-allowed`, for its record and its page: the first of its lines whose agent takes no jobs, or null.
 */
export function shutAgentOf(job, { choice = {}, allowed = agentOpen } = {}) {
	const lines = job?.modelSelection === undefined ? [{ agent: agentOfJob(job, job?.provider, { choice }) }] : (job.modelSelection.candidates ?? []).flatMap((ref) => linesOf(job.modelSelection, ref, { job, choice }));
	return lines.find((line) => agentShut(line.agent, allowed))?.agent ?? null;
}

/**
 * The lines of a pool's model, `[{ agent, weight }]`: the pool's own split, or one line with the agent its jobs have. An automation that is held to one agent has that agent's line
 * alone, and none where the pool has none of it.
 */
export function linesOf(selection, ref, { job = {}, choice = {} } = {}) {
	const split = selection?.agents !== undefined && Object.hasOwn(selection.agents, ref) ? selection.agents[ref] : null;
	if (split === null) return [{ agent: agentOfJob(job, splitModelEntry(ref)?.provider, { choice }), weight: selection?.weights !== undefined && Object.hasOwn(selection.weights, ref) ? selection.weights[ref] : 1 }];
	const held = job?.agent === undefined ? (staysWithPi(job) ? DEFAULT_AGENT : null) : agentOfJob(job, splitModelEntry(ref)?.provider);
	return Object.entries(split).filter(([agent]) => held === null || agent === held).map(([agent, weight]) => ({ agent, weight }));
}

/**
 * What a draw is made from once the lines whose agent takes no jobs are left out: `{ selection, open, shut }`, `selection` the pool as it stands where every line is open, so a
 * pool without another agent draws as it always did; `open` each model's lines; and `shut` the models that have none left. `kept` is `{ ref, agent }` of a model the job already
 * worked on, which has that agent's line alone, whatever the pool says of it now. `fits(ref, agent)` takes further lines out.
 */
export function openPool(selection, { job = {}, choice = {}, allowed = agentOpen, kept = null, fits = () => true } = {}) {
	const open = new Map(), shut = [];
	let changed = selection.agents !== undefined;
	for (const ref of selection.candidates) {
		const now = linesOf(selection, ref, { job, choice }), lines = ref === kept?.ref ? [{ agent: kept.agent, weight: modelSelectionWeight(selection, ref) }] : now, left = lines.filter((line) => allowed(line.agent) && fits(ref, line.agent));
		if (left.length < lines.length || lines.length === 0) changed = true;
		if (left.length === 0) shut.push(ref); else open.set(ref, left);
	}
	if (!changed) return { selection, open, shut };
	const plain = selection.agents === undefined && selection.weights === undefined, weights = Object.fromEntries([...open].map(([ref, lines]) => [ref, lines.reduce((sum, line) => sum + line.weight, 0)]));
	return { selection: { strategy: selection.strategy, candidates: [...open.keys()], ...(plain ? {} : { weights }) }, open, shut };
}

/** One of a model's open lines, by its share. One line makes no random draw. */
export function drawnAgent(lines, randomInt) {
	if (lines.length === 1) return lines[0].agent;
	let draw = randomInt(lines.reduce((sum, line) => sum + line.weight, 0));
	for (const line of lines) { if (draw < line.weight) return line.agent; draw -= line.weight; }
	throw new RangeError("invalid random agent draw");
}

/**
 * What of a list of models in order still starts once those whose agent takes no jobs are out: a list that begins on a plan never goes on to a model only a key pays for, so where the
 * first is out, a key's model does not take its place (`selectFailoverJob`). `planned` is the providers a login pays for here, or null where that is not known: then every
 * provider that can have a plan stays in, and `openIfPlanned` says that it hangs on one.
 */
export function openOfList(refs, shut, { planned = null } = {}) {
	const providerOf = (ref) => splitModelEntry(ref)?.provider, open = refs.filter((ref) => !shut.includes(ref));
	if (!shut.includes(refs[0]) || !SUBSCRIPTION_ROUTE_PROVIDERS.includes(providerOf(refs[0])) || subscriptionRoute(providerOf(refs[0])).keyEnv.length > 0) return open;
	return open.filter((ref) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(providerOf(ref)) && (planned === null || planned.has(providerOf(ref))));
}
/** Whether such a list goes on only where a plan pays for its next models, and nobody here knows whether one does. */
export const openIfPlanned = (refs, shut, { planned = null } = {}) => planned === null && openOfList(refs, shut).length > 0 && openOfList(refs, shut, { planned: new Set() }).length === 0;
