/**
 * Shared model pools (issue #1683, `REQ-MODEL-POLICY`, `INT-TRIGGERS-FILE-CONTRACT` `modelPools`): a random pool with a name, which
 * any number of automations draw from. Pure and fs-free, as model-roles.mjs is, so the receiver and the console judge the block by
 * the loader's rule. `modelPools` stands beside `modelRoles` and is scoped as it is: `default`, or a project's id, then the name.
 *
 *   "modelPools": { "default": { "strong": { "candidates": ["openai/gpt-x", "anthropic/claude-y"], "weights": { "openai/gpt-x": 3 } } } }
 *
 * A NAME BECOMES MODELS IN ONE PLACE. An automation says `run.modelSelection: { "strategy": "random", "pool": "strong" }`, and its
 * jobs, its schedule and its fork carry that name alone. `resolveModelPool` puts the pool as it stands in the name's place, at the
 * start of a job (index.mjs) and wherever a page or a check asks what a job would draw from. From there on every step reads an
 * ordinary pool, `{ strategy, candidates, weights? }`, and `modelPool` beside it says which one it was.
 *
 * WHY A BARE NAME STAYS A REFUSAL ELSEWHERE. `modelSelectionProblem` (model-ref.mjs) knows no `pool`, so a step that was handed a
 * job nobody resolved refuses it rather than draw from nothing.
 */
import { MODEL_POOL_NAME_RE, copyModelSelection, modelSelectionProblem, modelSelectionWeight, namedPoolOf } from "./model-ref.mjs";
import { DEFAULT_AGENT } from "./agents.mjs";
import { isProjectId } from "./project-id.mjs";

/** A row's most pools and the most rows, as `modelRoles` has them. */
export const MODEL_POOLS_PER_SCOPE = 16;
export const MODEL_POOL_SCOPES = 128;
/** The reason a job, a run or a page gives for a name that no pool has. */
export const MODEL_POOL_UNKNOWN = "model-pool-unknown";

const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const scopeOf = (pools, id) => (object(pools) && typeof id === "string" && Object.hasOwn(pools, id) ? pools[id] : {});

/** Whether `name` may be a pool's: the rule of a role's name. */
export const isModelPoolName = (name) => typeof name === "string" && MODEL_POOL_NAME_RE.test(name) && !["inherit", "constructor", "prototype"].includes(name);

/** A misspelt block would leave every automation that names a pool without one, so it is refused by name (`isModelRolesField`'s reason). */
export function isModelPoolsNearMiss(key) {
	if (key === "modelPools") return false;
	const shape = String(key).normalize("NFKC").replace(/[^a-z]/gi, "").toLowerCase();
	return ["modelpools", "modelpool", "sharedmodelpools", "sharedmodelpool"].includes(shape);
}

/**
 * The validated `modelPools`, `{}` when the file has none: scope, then name, to `{ candidates, weights?, agents? }`, each a pool as an
 * automation's own is judged (`modelSelectionProblem`): 1 to 16 exact models, no role and no other pool. Throws a config error that
 * names the pool and never a model.
 */
export function validateModelPools(value) {
	if (value === undefined) return {};
	const bad = (message) => { throw Object.assign(new Error(message), { piDispatchConfig: true }); };
	if (!object(value) || Object.keys(value).length > MODEL_POOL_SCOPES) bad(`modelPools must map default or a project's id to at most ${MODEL_POOLS_PER_SCOPE} pools, in at most ${MODEL_POOL_SCOPES} rows`);
	const out = {};
	for (const [project, pools] of Object.entries(value)) {
		if (!isProjectId(project) || !object(pools)) bad("modelPools: each row must be default or a project's id, with an object of pools");
		if (Object.keys(pools).length > MODEL_POOLS_PER_SCOPE) bad(`modelPools.${project} holds more than ${MODEL_POOLS_PER_SCOPE} pools`);
		const row = {};
		for (const [name, pool] of Object.entries(pools)) {
			if (!isModelPoolName(name)) bad(`modelPools.${project} holds a pool with no valid name: a lowercase letter, then letters, digits, dash and underscore, at most 32 characters`);
			const at = `modelPools.${project}.${name}`;
			if (!object(pool)) bad(`${at} must be an object with candidates`);
			if (Object.keys(pool).some((key) => key !== "candidates" && key !== "weights" && key !== "agents")) bad(`${at} has an unknown field (only candidates, weights and agents are supported)`);
			const problem = modelSelectionProblem({ strategy: "random", ...pool });
			if (problem !== null) bad(`${at} ${problem}`);
			const { strategy: _strategy, ...copy } = copyModelSelection({ strategy: "random", ...pool });
			row[name] = copy;
		}
		out[project] = row;
	}
	return out;
}

/** The pool `name` stands for in `project`: `{ scope, pool }`, the project's own before the default's, or null when neither has it. */
export function modelPoolFor(pools, name, project = null) {
	for (const scope of new Set([project ?? "default", "default"])) {
		const row = scopeOf(pools, scope);
		if (Object.hasOwn(row, name)) return { scope, pool: row[name] };
	}
	return null;
}

/**
 * `data` (a job's data, or a trigger's `run`) with the pool it names in the place of the name: `{ data }`, or
 * `{ refused: "model-pool-unknown" }`. Data that names none is answered as it is, but for a `modelPool` of its own, which only this
 * function may say.
 *
 * NAMING A POOL ALLOWS ITS MODELS, as naming a role does, so the pool is the job's allowed list until a model is drawn. The draw then
 * narrows that list to the one it took and the auxiliary models (`drawnModels`), as it does for every pool. A `models` list beside
 * the name is therefore no ceiling of the pool's: it stays what an auxiliary grant is checked against, before this is asked.
 */
export function resolveModelPool(data, pools, project = null) {
	const { modelPool: _said, ...own } = data ?? {};
	const name = namedPoolOf(own.modelSelection);
	if (name === null) return { data: Object.hasOwn(data ?? {}, "modelPool") ? own : data };
	const found = modelPoolFor(pools, name, project);
	if (found === null) return { refused: MODEL_POOL_UNKNOWN };
	return { data: { ...own, models: [...found.pool.candidates], modelSelection: copyModelSelection({ strategy: "random", ...found.pool }), modelPool: { name, scope: found.scope } } };
}

/** Every version of the pool `name` that a job of one of `projects` (ids, null for none) can meet, each once: `{ scope, pool }`. */
export function modelPoolVersions(pools, name, projects = [null]) {
	const met = new Map();
	for (const project of projects) {
		const found = modelPoolFor(pools, name, project);
		if (found !== null && !met.has(found.scope)) met.set(found.scope, found);
	}
	return [...met.values()];
}

/** The pools an automation's `run` names: `{ part, name }`, `work` for its own work and `review` for its review, in that order. */
export function poolsNamedBy(run) {
	const work = namedPoolOf(run?.modelSelection);
	const review = run?.mergeGrant?.review?.pool ?? run?.review?.pool;
	return [...(work === null ? [] : [{ part: "work", name: work }]), ...(typeof review === "string" ? [{ part: "review", name: review }] : [])];
}

/** Whether two pools draw alike: the same models, each with the same weight and the same split between its agents (issue #1778), in whatever order they are written. */
export function samePoolDraw(a, b) {
	return sameModels(a, b) && a.candidates.every((ref) => modelSelectionWeight(a, ref) === modelSelectionWeight(b, ref) && splitOf(a, ref) === splitOf(b, ref));
}
const splitOf = (pool, ref) => (object(pool.agents) && Object.hasOwn(pool.agents, ref) ? JSON.stringify(Object.entries(pool.agents[ref]).sort(([x], [y]) => (x < y ? -1 : 1))) : null);
const sameModels = (a, b) => a.candidates.length === b.candidates.length && a.candidates.every((ref) => b.candidates.includes(ref));

/** Whether the same models are in both, and the share of one of them is another where an agent that is not pi has a part in it, before or after (issue #1843). Its shares are written as its split, so they change along, and the weights of the others may be another too: a person who gives a model to an agent often sets both at once. */
export const poolChangedHands = (a, b) => sameModels(a, b) && a.candidates.some((ref) => splitOf(a, ref) !== splitOf(b, ref) && [a, b].some((pool) => object(pool.agents) && Object.keys(pool.agents[ref] ?? {}).some((agent) => agent !== DEFAULT_AGENT)));
