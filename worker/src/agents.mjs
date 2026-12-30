/**
 * THE AGENT TABLE (issue #1320, `REQ-AGENT-GUARANTEES`): what runs a model inside a job, and what each such agent is able to
 * promise. pi is the default, the reference and today the only row. A second one is added by a trial that measured it
 * (issue #1778), never by what its maker says of it.
 *
 * The venues' table (`backends.mjs`) says where the box stands; this one says what works inside it. It takes the venues' three
 * words, and their rule: a declaration says WHO MAKES IT TRUE. `enforced`: pi-dispatch builds it around that agent and a test
 * reads it back. `asserted`: the agent does it by itself, and pi-dispatch can only see that it does. `absent`: it can't. A guarantee nobody tried has no
 * word at all, and counts as absent wherever it is asked for: not tried is never read as yes.
 *
 * WHAT A JOB NEEDS is worked out from its own fields (`RUN_NEEDS`), and compared with that row before anything is spent
 * (`agent-guarantee-missing`). Every `run` field a trigger can hold has a line there, one that needs nothing of the agent
 * too, and a test holds the list equal to the fields: a field added later has to say which it is, or it would be dropped in
 * silence by an agent that doesn't know it.
 *
 * What stands AROUND the agent is not in this table, because no agent changes it: the container, the network list, the
 * repository's token, the queue, the locks and the merge rule.
 *
 * A leaf beside the venues' own, so the loader, the worker and the console read one table.
 */
import { ABSENT, ASSERTED, ENFORCED, meets } from "./backends.mjs";
import { isNoLimit } from "./no-limit.mjs";

/** The agent of every job that names none, which is every job of a release before this one. */
export const DEFAULT_AGENT = "pi";

/**
 * The guarantees, each with:
 *   - `can`: what a person knows it as, after "it can". It is what a refusal and a page say, never the key.
 *   - `want`: the weakest word a job that needs it accepts. Money takes `enforced` alone (`CONST-BUDGET-BEFORE-TOKENS`): a limit
 *     the agent keeps by itself is one nothing here could hold it to. Everything else takes what its trial saw it do.
 */
const GUARANTEES_TABLE = {
	costCapPerCall: { can: "stop at your limit in dollars, or keep to the models you allow", want: ENFORCED },
	childMetering: { can: "count what its helpers spend", want: ENFORCED },
	roleHelpers: { can: "start the helpers you set up, each on its own model", want: ASSERTED },
	tokenBudget: { can: "stop at your limit of turns or tokens", want: ASSERTED },
	loadedRecord: { can: "say what it loaded", want: ASSERTED },
	excludeTools: { can: "leave out tools you forbid", want: ASSERTED },
	awaitInput: { can: "ask you, and go on with the answer", want: ASSERTED },
	steer: { can: "take a message while it works", want: ASSERTED },
	recoverTranscript: { can: "go on after a crash", want: ASSERTED },
	resumeTranscript: { can: "go on in the same talk in a later run", want: ASSERTED },
	liveTranscript: { can: "show live what it does", want: ASSERTED },
	subscriptionAuth: { can: "run on a subscription", want: ASSERTED },
	personaInSystemPrompt: { can: "keep to the rules you set for every job", want: ASSERTED },
	skills: { can: "use your skills", want: ASSERTED },
	piExtensions: { can: "run your pi extensions and their commands", want: ASSERTED },
	mcpTools: { can: "use pi-dispatch's own tools", want: ASSERTED },
	mcpServers: { can: "use the MCP servers you allow", want: ASSERTED },
	thinkingLevel: { can: "think as hard as you set it to", want: ASSERTED },
};
export const GUARANTEES = Object.freeze(Object.fromEntries(Object.entries(GUARANTEES_TABLE).map(([name, g]) => [name, Object.freeze({ ...g })])));
export const GUARANTEE_NAMES = Object.freeze(Object.keys(GUARANTEES));

const AGENTS_TABLE = {
	pi: {
		describe: "the agent pi-dispatch is built on",
		// Its exact version is the job image's (`CONST-PI-VERSION-PINNED`), which each worker publishes and this leaf can't read.
		version: null,
		// Two are pi's own doing, which pi-dispatch only reads back: a flow that did not load is said on the run and does not stop it
		// (`flow_not_loaded`), and a level a model lacks becomes the nearest it has.
		declares: { ...Object.fromEntries(GUARANTEE_NAMES.map((name) => [name, ENFORCED])), skills: ASSERTED, thinkingLevel: ASSERTED },
	},
};
/** Frozen whole, the venues' own rule: a shared table one reader could write is a promise anybody could change. */
export const AGENTS = Object.freeze(Object.fromEntries(Object.entries(AGENTS_TABLE).map(([name, entry]) => [name, Object.freeze({ ...entry, declares: Object.freeze({ ...entry.declares }) })])));
export const AGENT_NAMES = Object.freeze(Object.keys(AGENTS));

/**
 * THE SWITCH (issue #1778, `DES-AGENT-OF-A-MODEL`): the agents that real jobs may run with, which is pi alone. No setting, file or page adds one. Another comes here only in a
 * reviewed change, once two things hold: its trial and a check with a real account proved what `trialSafety` asks, and the owner said yes. Until then a job of another agent is
 * refused before anything is spent (`agent-not-allowed`), and a pool leaves that agent's lines out.
 */
export const JOB_AGENTS = Object.freeze([DEFAULT_AGENT]);
export const agentOpen = (name = DEFAULT_AGENT) => JOB_AGENTS.includes(name);

/** What an agent's name may look like: a word of a file, so one that is shown or logged can be nothing else. */
export const AGENT_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** An agent's row in `agents`, or undefined. No name is the default; `Object.hasOwn`, so `"constructor"` is no agent. */
export function agentFor(name, agents = AGENTS) {
	const key = name ?? DEFAULT_AGENT;
	return typeof key === "string" && Object.hasOwn(agents, key) ? agents[key] : undefined;
}

const set = (value) => value !== undefined && value !== null && value !== false;
const some = (value) => Array.isArray(value) && value.length > 0;
/** A field that needs `guarantees` when `when` holds of its value: by default whenever it is set to anything but false. */
const needs = (guarantees, when = set) => Object.freeze({ guarantees: Object.freeze([].concat(guarantees)), when });

/**
 * Every field of a trigger's `run`, with what it needs of the agent, or null for one that asks nothing of it: it says when, where,
 * with which login or with what around the job. The jobs carry the same names, so one list answers for both.
 */
export const RUN_NEEDS = Object.freeze({
	// What the job is told and works with.
	flow: needs("skills"), skillsDir: needs("skills"), command: needs("piExtensions"),
	mcp: needs("mcpServers", some), progress: needs(["mcpTools", "liveTranscript"]), proposeViews: needs("mcpTools"), proposeNotes: needs("mcpTools"), healthRepair: null,
	excludeTools: needs("excludeTools", some), excludeExtensions: needs("piExtensions", some), excludeExtensionTools: needs(["piExtensions", "excludeTools"], some),
	thinkingLevel: needs("thinkingLevel"),
	// A person in it.
	awaitInput: needs(["awaitInput", "mcpTools"]), gates: needs(["awaitInput", "mcpTools"], some), gateTimeout: null, gateBudgetRaiseUsd: null,
	steer: needs("steer"), recover: needs("recoverTranscript"), resume: needs("resumeTranscript"), followUp: null,
	// Money and models. A turn limit is always there, the deployment's own where the trigger names none, unless a person lifted it.
	maxCostUsd: needs(["costCapPerCall", "childMetering"], (usd) => set(usd) && !isNoLimit(usd)), maxSubscriptionUsd: needs(["costCapPerCall", "childMetering"]),
	models: needs(["costCapPerCall", "childMetering"], some), auxiliaryModels: needs(["costCapPerCall", "childMetering"], some),
	maxTurns: needs("tokenBudget", (turns) => !isNoLimit(turns)),
	provider: null, model: null, fallbackModels: null, modelSelection: null, logins: null, onlyLogins: null, planCredit: null, quotaReserve: null, agent: null,
	// What stands around the job, the same for each agent.
	kind: null, folder: null, repository: null, task: null, instructions: null, github: null, worker: null, requires: null, image: null, backend: null,
	secrets: null, secretFiles: null, secretsProfile: null, secretBundle: null, privateEndpoints: null, egress: null, locks: null, repositoryLock: null, waitFor: null, pauseHours: null,
	replicas: null, retainSandbox: null, statusComment: needs("liveTranscript"), idleTimeoutMinutes: null, stallTimeoutMinutes: null, maxMinutes: null, memory: null, cpus: null,
	mayMerge: null, mergeGrant: null, review: null, council: null, roadmap: null, roadmapDrive: null, portfolio: null, knowledge: null, onlyWhenOff: null,
	// The staged pi packages load unless a trigger says no, so it is a need only where some are staged (`packages` below).
	packages: null,
	// A test of main says its result with a tool of pi-dispatch's own.
	main: needs("mcpTools"),
	// A watch rule's own.
	mode: null, issue: null, queryLogs: null,
});

/**
 * And the fields only a job has, which no trigger writes: what the worker put on it, or what a person asked of one run. A person set up
 * the model roles, so they are a need. The tools that move a roadmap's items are not: the worker offers them after the clone, and a job goes on without. A test of main carries
 * `mainCheck` where its trigger has `main`.
 */
export const JOB_NEEDS = Object.freeze({
	maxTokens: needs("tokenBudget", (tokens) => Number.isSafeInteger(tokens)), mainCheck: needs("mcpTools"), mergeReview: needs("mcpTools"),
	modelRoles: needs(["roleHelpers", "childMetering"]), fork: needs("resumeTranscript"),
});

/**
 * What a job, or a trigger's `run`, needs of the agent that takes it, in the table's order: `[{ guarantee, from }]`, `from` the
 * fields that ask for it. `capped` and `subscription` are what the job got on its way: a dollar limit in force, the deployment's too, and
 * a subscription's login for a provider it can call. `packages` is whether this machine has pi packages staged.
 *
 * Every job needs its rules kept (`CONST-PERSONA-IN-CACHED-PREFIX`), whatever its fields say.
 */
export function agentNeedsOf(run, { capped = false, subscription = false, packages = false } = {}) {
	const from = new Map([["personaInSystemPrompt", []]]);
	const add = (guarantee, field) => from.set(guarantee, [...(from.get(guarantee) ?? []), ...(field === null ? [] : [field])]);
	for (const [field, need] of [...Object.entries(RUN_NEEDS), ...Object.entries(JOB_NEEDS)]) {
		if (need !== null && need.when(run?.[field])) for (const guarantee of need.guarantees) add(guarantee, field);
	}
	if (capped) for (const guarantee of ["costCapPerCall", "childMetering"]) add(guarantee, null);
	if (subscription) add("subscriptionAuth", null);
	if (packages && run?.packages !== false) add("piExtensions", "packages");
	return GUARANTEE_NAMES.filter((guarantee) => from.has(guarantee)).map((guarantee) => ({ guarantee, from: from.get(guarantee) }));
}

/**
 * The needs an agent does not meet, each `{ guarantee, from, have, can }`, or null for an agent the table does not hold. Empty: it
 * can take the job. `have` is `absent`, `asserted` where money asks for more, or null: not tried.
 */
export function agentShortfall(name, wanted, agents = AGENTS) {
	const row = agentFor(name, agents);
	if (row === undefined) return null;
	return wanted
		.map((need) => ({ ...need, have: row.declares[need.guarantee] ?? null, can: GUARANTEES[need.guarantee].can }))
		.filter((need) => !meets(need.have ?? ABSENT, GUARANTEES[need.guarantee].want));
}
