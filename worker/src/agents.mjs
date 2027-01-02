/**
 * THE AGENT TABLE (issue #1320, `REQ-AGENT-GUARANTEES`): what runs a model inside a job, and what each such agent is able to
 * promise. pi is the default and the reference. Another has its row by a trial that measured it (issues #1778 and #1843), never by what its maker says of it, and each machine
 * measures it again before its first job (`agent-runtime.mjs`).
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
import { createHash } from "node:crypto";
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
	costCapPerCall: { can: "stop at your limit in dollars", want: ENFORCED },
	childMetering: { can: "count what its helpers spend", want: ENFORCED },
	// Apart from money (issue #1843): a job on a plan has to name its models, and an agent on a plan alone can't spend a dollar by taking another. What it asks is seen, and nothing here could stop it.
	modelList: { can: "keep to the models you allow", want: ASSERTED },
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
	antigravity: {
		describe: "Google's own agent",
		// Pinned with its address and checksum in `agent-trial-record.mjs`.
		version: null,
		// WHAT A JOB CAN DO WITH IT, which is less than its trial saw: it went on after it was killed, and no job of it does that yet, since what a crash leaves behind is kept in pi's own
		// form. What no job of it does is absent, tried or not. Money is absent: it calls Google by itself, so a call is known once it is spent.
		declares: {
			...Object.fromEntries(["modelList", "tokenBudget", "excludeTools", "awaitInput", "resumeTranscript", "liveTranscript", "subscriptionAuth", "personaInSystemPrompt", "skills", "mcpTools", "thinkingLevel"].map((name) => [name, ASSERTED])),
			...Object.fromEntries(["costCapPerCall", "childMetering", "roleHelpers", "loadedRecord", "steer", "piExtensions", "mcpServers", "recoverTranscript"].map((name) => [name, ABSENT])),
		},
	},
};
/** What stands for the sign-in of another agent where a pool compares on which login a choice was made: the agent, and never whose account it is, which nobody here knows. */
export const agentBinding = (agent) => createHash("sha256").update(`agent:${agent}`).digest("hex");
/** What a job of another agent waits for before it starts, and what ends it there (`agent-runtime.mjs`, issue #1843). */
export const AGENT_WAITS = Object.freeze(["agent-limit", "agent-busy", "agent-trial"]);
export const AGENT_REFUSALS = Object.freeze(["agent-venue-unsupported", "agent-address-blocked", "agent-trial-failed", "agent-signed-out"]);
/**
 * How a machine stands with such an agent, as its row says it (`agentJobs`, `INT-HOST-REGISTRY-CONTRACT`): `ready` for a job, `trial-needed` where the first job starts a trial and waits for it, `trial-failed`,
 * `signed-out`, `address-blocked` where a blocklist for every job here closes an address its program needs, or `no-venue` where it runs jobs in neither Docker nor Podman. `since` (issue #1870) is when a person signed in there, where one did. Never an account, a sign-in or a limit.
 */
export const AGENT_STANDINGS = Object.freeze(["ready", "trial-needed", "trial-failed", "signed-out", "address-blocked", "no-venue"]);
/** The runtimes a job of another agent can run in, by venue: the ones that can start a second user in a container that runs. */
export const AGENT_VENUE_BINS = Object.freeze({ local: "docker", podman: "podman" });

/** Frozen whole, the venues' own rule: a shared table one reader could write is a promise anybody could change. */
export const AGENTS = Object.freeze(Object.fromEntries(Object.entries(AGENTS_TABLE).map(([name, entry]) => [name, Object.freeze({ ...entry, declares: Object.freeze({ ...entry.declares }) })])));
export const AGENT_NAMES = Object.freeze(Object.keys(AGENTS));
/** That row's field: `{ "<agent>": { state, venue, since? } }` as JSON, "" while it is not known. What is no agent or no such word is left out, also as it is read back, and null is a worker that says nothing. */
export const agentJobsField = (rows) => (rows === null ? "" : JSON.stringify(agentJobsOf(rows)));
export function agentJobsOf(rows) {
	return Object.fromEntries(Object.entries(rows ?? {}).filter(([name, row]) => name !== DEFAULT_AGENT && AGENT_NAMES.includes(name) && AGENT_STANDINGS.includes(row?.state)).map(([name, { state, venue, since }]) => [name, { state, venue: Object.hasOwn(AGENT_VENUE_BINS, String(venue)) ? venue : null, ...(Number.isSafeInteger(since) && since >= 0 && since <= 8_640_000_000_000_000 ? { since } : {}) }]));
}
export function parseAgentJobs(raw) {
	if (typeof raw !== "string" || raw === "" || raw.length > 4096) return null;
	try { const got = JSON.parse(raw); return got === null || typeof got !== "object" || Array.isArray(got) ? null : agentJobsOf(got); } catch { return null; }
}
/**
 * What a machine that says `jobs` (its `agentJobs`) would answer a job of `agent` on `venue`, in the runtime's own words: `{ ok }`, `{ ok: false, reason }`, `{ ok: false, wait, until }`, or null where it says nothing. Whether its five
 * hours or its week are full is asked right before a start, and no row says it.
 */
export function agentAnswerOf(jobs, agent, venue, { image = false } = {}) {
	const no = (more) => ({ ok: false, managed: true, agent, ...more });
	if (image || !Object.hasOwn(AGENT_VENUE_BINS, venue)) return no({ reason: "agent-venue-unsupported" });
	const row = jobs?.[agent];
	if (row === undefined) return null;
	if (row.state === "no-venue" || (row.venue !== null && row.venue !== venue)) return no({ reason: "agent-venue-unsupported" });
	if (row.state === "trial-needed") return no({ wait: "agent-trial", until: null });
	if (row.state !== "ready") return no({ reason: { "signed-out": "agent-signed-out", "address-blocked": "agent-address-blocked" }[row.state] ?? "agent-trial-failed" });
	return { ok: true, managed: [], rootManaged: true, agent, binding: agentBinding(agent) };
}

/**
 * THE SWITCH (issues #1778 and #1843, `DES-AGENT-OF-A-MODEL`): the agents that real jobs may run with. No setting, file or page adds one: another came here in a reviewed change, once its trial
 * proved what `trialSafety` asks and the owner said yes. An agent outside this list is refused before anything is spent (`agent-not-allowed`), and a pool leaves its lines out. One inside it still
 * has to be chosen by a person for its models, and to pass on each machine (`agent-runtime.mjs`).
 */
export const JOB_AGENTS = Object.freeze([DEFAULT_AGENT, "antigravity"]);
export const agentOpen = (name = DEFAULT_AGENT) => JOB_AGENTS.includes(name);
/** The names a trigger's `run.agent` takes: it holds an automation to pi. Another agent comes with its model (`modelAgents`, or a pool's split), so an older worker can't read a name here and run pi for it. */
export const RUN_AGENT_NAMES = Object.freeze([DEFAULT_AGENT]);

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
	models: needs("modelList", some), auxiliaryModels: needs(["costCapPerCall", "childMetering"], some),
	maxTurns: needs("tokenBudget", (turns) => !isNoLimit(turns)),
	provider: null, model: null, fallbackModels: null, modelSelection: null, logins: null, onlyLogins: null, planCredit: null, quotaReserve: null, optionalModels: null, agent: null,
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
