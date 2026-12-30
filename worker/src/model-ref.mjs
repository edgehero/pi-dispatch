import { agentsOfProvider } from "./model-agent-names.mjs";
import { isNoLimit, isTurnLimit } from "./no-limit.mjs";

/**
 * The one spelling of "what a model or provider id may look like" in a record (issues #501, #502).
 *
 * PURE, with no import but the leaf that spells "no limit", on purpose: `triggers.mjs` is the shared validator the
 * receiver loads and the admin bundle inlines, and the model-reference checks that land on top of this (a trigger's
 * `run.provider` and `run.model`, an allowed-model list) must be importable there without dragging anything in.
 *
 * Applied AFTER lowercasing, as the run record's ledger always has (`parseExitUsage`), so the pattern never
 * has to admit uppercase.
 *
 * WHY IT WIDENED. The ledger's old pattern, `^[a-z0-9][a-z0-9._:/-]{0,63}$`, refused real catalog ids, and
 * one refused row nulls the whole `usage` block, so a job on such a model recorded no ledger at all. Measured
 * on 2026-10-02 against pi-ai 0.99.1's builtin catalog (`getAllBuiltinModels` over all 42 providers, chat,
 * image and classifier models, 1,589 ids): the old pattern refused 55. Two shapes:
 *   - 37 contain an `@` or start with `~`: `cloudflare-ai-gateway`'s `workers-ai/@cf/...` and openrouter's
 *     `~vendor/model` aliases;
 *   - 18 START with `@`: `cloudflare-workers-ai`'s own `@cf/vendor/model` ids.
 * Ollama tags (`qwen2.5:0.5b-instruct-q4_K_M`) carry `_`, which it refused too. This pattern admits all 1,589
 * builtin ids and every provider id. The longest builtin id is 56 characters, inside the 64 cap.
 *
 * What it still refuses, and why that is kept: a first character (after one optional `~` or `@`) that is
 * not a letter or digit, so `.hidden`, `../etc`, `/abs` and `:x` fail at character one, as before; any
 * character outside the class (space, quote, backslash, control bytes); and anything over 64 characters.
 */
export const MODEL_REF_PATTERN = /^(?=.{1,64}$)[~@]?[a-z0-9][a-z0-9._:/@_-]*$/;

/**
 * A trigger's provider id (issue #502). Narrower than a model id: no `/`, `:` or `@` and no leading `~`.
 * Those characters exist in MODEL ids (`@cf/...`, `openrouter/~...`, Ollama `name:tag`), never in a provider
 * id, and an allowed-model entry (`provider/model`) splits at the first `/`, so a provider carrying one could
 * never be listed. Applied after lowercasing, like `MODEL_REF_PATTERN`.
 */
export const PROVIDER_REF_PATTERN = /^(?=.{1,64}$)[a-z0-9][a-z0-9._-]*$/;
/** What a model id may be, in words: the sentence every source's refusal ends with. */
const MODEL_ID_SHAPE = "a model id of 1 to 64 characters: letters, digits and . _ - : / @, starting with a letter or digit (or ~ or @ then one)";
/** What a provider id may be, in words. */
const PROVIDER_ID_SHAPE = "a provider id of 1 to 64 characters: letters, digits, dot, dash and underscore, starting with a letter or digit";

/**
 * Is `value` a model id a record may carry (issue #673)? Null when it is, else the shape it must have, as a
 * sentence ("must be a model id of ..."). ONE rule for every source of a job's model: a trigger's `run.model`
 * (`validateModelRef`), `PI_MODEL` (`loadConfig`), the settings overlay's `model` (`validateOverlay`) and
 * `pi-dispatch run --model`. Held to one rule because the run record writes whichever of them won, and the
 * console's runs filter (`RUN_MODEL_RE`, admin) accepts exactly the ids this rule does and more, so a run on a model
 * the worker accepted is always one the console can find.
 *
 * ASCII is checked on the ORIGINAL before lowercasing, because lowercasing is not closed over ASCII: the Kelvin
 * sign (U+212A) lowercases to a plain `k`, so a lowercase-then-match check alone would pass a homoglyph that then
 * reaches the job verbatim and names a model nobody listed. Only the CHECK lowercases: the caller keeps the
 * original case, because pi resolves model ids exactly and case-sensitively, and the pinned catalog holds
 * uppercase ids. The sentence never carries the value.
 */
export function modelIdProblem(value) {
	if (typeof value === "string" && value.startsWith("role:") && !/^role:[a-z][a-z0-9_-]{0,31}$/.test(value)) return "must name role:<lowercase-role>, with a role of 1 to 32 letters, digits, underscores or dashes";
	if (typeof value !== "string" || !/^[\x21-\x7E]+$/.test(value) || !MODEL_REF_PATTERN.test(value.toLowerCase())) return `must be ${MODEL_ID_SHAPE}`;
	return null;
}

/** `modelIdProblem` for a provider id (issue #673), against `PROVIDER_REF_PATTERN`, by the same rule. */
export function providerIdProblem(value) {
	if (typeof value !== "string" || !/^[\x21-\x7E]+$/.test(value) || !PROVIDER_REF_PATTERN.test(value.toLowerCase())) return `must be ${PROVIDER_ID_SHAPE}`;
	return null;
}

/**
 * Validate the optional `run.provider`, `run.model`, `run.maxTurns`, `run.models` and `run.fallbackModels` of one trigger (issue #502) and return
 * the fields that were present, so a normalizer can spread them and an absent field stays absent. Shared by
 * the trigger loader and the console, so both refuse with the same words.
 *
 * A model is checked against `MODEL_REF_PATTERN`, the ledger's own pattern, so any model a trigger can name
 * is one whose usage row the host keeps. The original case is what the job runs with, because pi matches
 * model ids case-sensitively; only the CHECK lowercases.
 *
 * Errors name the trigger and the key and never echo the value: an operator-typed id is not secret, but the
 * console renders this message to a model, and a key name is all an operator needs to find the line.
 */
export function validateModelRef(run, at, path) {
	// `configError`'s exact shape (config.mjs), built here rather than imported so this module stays
	// a leaf: run-history.mjs imports it too, and must not drag config.mjs's fs and os in with it.
	const configError = (message) => Object.assign(new Error(message), { piDispatchConfig: true });
	const out = {};
	if (run?.modelSelection !== undefined) {
		const problem = authoredSelectionProblem(run.modelSelection);
		if (problem !== null) throw configError(`${at}: run.modelSelection ${problem}: ${path}`);
		for (const key of ["provider", "model", "fallbackModels"]) {
			if (Object.hasOwn(run, key) && run[key] !== undefined) throw configError(`${at}: run.modelSelection cannot be combined with run.${key}: ${path}`);
		}
		if (run.command !== undefined) throw configError(`${at}: run.modelSelection is not supported on command-only jobs: ${path}`);
		out.modelSelection = copyModelSelection(run.modelSelection);
	}
	// The shape checks (ASCII on the original, then the pattern on the lowercased value) are `providerIdProblem`
	// and `modelIdProblem`, shared with PI_MODEL, PI_PROVIDER, the settings overlay and `pi-dispatch run` (#673).
	// NULL IS ABSENT, for all three. Before #502 a hand-written cron entry's `"model": null` loaded and
	// meant the deployment default (the worker fills `job.data ?? overlay ?? env`, and `??` passes over
	// null), so refusing it now would turn a working file into one that refuses to load for no gain.
	if (run?.provider != null) {
		const provider = run.provider;
		const problem = providerIdProblem(provider);
		if (problem !== null) {
			throw configError(`${at}: run.provider ${problem}: ${path}`);
		}
		out.provider = provider;
	}
	if (run?.model != null) {
		const model = run.model;
		const problem = modelIdProblem(model);
		if (problem !== null) {
			throw configError(`${at}: run.model ${problem}: ${path}`);
		}
		out.model = model;
	}
	if (run?.maxTurns != null) {
		// Issue #1456: or the word that lifts it. 0, an empty string and every other spelling stay refused.
		if (!isTurnLimit(run.maxTurns)) {
			throw configError(`${at}: run.maxTurns must be a positive integer, or "none" for no turn limit: ${path}`);
		}
		out.maxTurns = run.maxTurns;
	}
	// `run.models` (issue #502): the models this trigger's job may call. Null is absent, the rule above.
	if (run?.models != null) {
		const problem = modelListProblem(run.models);
		if (problem !== null) throw configError(`${at}: run.models ${problem}: ${path}`);
		// The main model must be on its own list, refused HERE when the trigger names all three, because the
		// file alone answers it. When the provider or the model comes from the deployment default instead,
		// the worker answers it at job start (`model-not-allowed`, pre-spend).
		if (out.provider !== undefined && out.model !== undefined && !out.model.startsWith("role:") && !modelOnList(run.models, out.provider, out.model)) {
			throw configError(`${at}: run.models does not list this trigger's own run.provider/run.model, so every job it starts would be refused: ${path}`);
		}
		out.models = [...run.models];
	}
	// Fallbacks are operator-reviewed candidates, never an implicit widening of the allowed list.
	// The deployment list is checked at pickup when this pure loader cannot see it.
	if (run?.fallbackModels != null) {
		const problem = modelListProblem(run.fallbackModels);
		if (problem !== null) throw configError(`${at}: run.fallbackModels ${problem}: ${path}`);
		for (const entry of run.fallbackModels) {
			const ref = splitModelEntry(entry);
			if (out.models !== undefined && !modelOnList(out.models, ref.provider, ref.model)) {
				throw configError(`${at}: run.models does not list a run.fallbackModels entry: ${path}`);
			}
		}
		out.fallbackModels = [...run.fallbackModels];
	}
	// A shared pool (issue #1683) allows its own models, so a list beside its name holds nothing back.
	if (out.modelSelection?.candidates !== undefined && out.models !== undefined) {
		for (const entry of out.modelSelection.candidates) {
			const ref = splitModelEntry(entry);
			if (!modelOnList(out.models, ref.provider, ref.model)) throw configError(`${at}: run.models does not list a run.modelSelection candidate: ${path}`);
		}
	}
	if (run?.auxiliaryModels !== undefined) {
		const problem = auxiliaryModelsProblem(run.auxiliaryModels, out.models);
		if (problem !== null) throw configError(`${at}: run.auxiliaryModels ${problem}: ${path}`);
		if (run.maxCostUsd === undefined || run.maxCostUsd === null) throw configError(`${at}: run.auxiliaryModels requires an explicit positive run.maxCostUsd: ${path}`);
		if (isNoLimit(run.maxCostUsd)) throw configError(`${at}: run.auxiliaryModels requires an explicit positive run.maxCostUsd, and "none" is no cap: ${path}`);
		out.auxiliaryModels = [...run.auxiliaryModels];
	}
	return out;
}

/**
 * Whether a job's fallbacks can be tried at all: each must be on its allowed list, the trigger's or else the deployment's, and
 * with no list none is. Without this a job with fallbacks is refused as `model-failover-no-candidate`, before it spends. One
 * rule for the failover's selection and the console's preview.
 */
export function failoverListUsable(job) {
	if (modelListProblem(job?.fallbackModels) !== null || modelListProblem(job?.models) !== null) return false;
	return job.fallbackModels.every((ref) => {
		const split = splitModelEntry(ref);
		return split !== null && modelOnList(job.models, split.provider, split.model);
	});
}

/** The most entries an allowed-model list may carry (issue #502). Past this a list is a catalog, not a policy. */
export const MAX_ALLOWED_MODELS = 16;

/**
 * One allowed-model entry, `provider/model`, split at the FIRST `/` (issue #502): a provider id carries no `/`
 * while a model id may (`openrouter`'s `vendor/model`, cloudflare's `@cf/vendor/model`). The runner splits the
 * same way (`image/runner/src/config.mjs`). Each half passes the same rule `run.provider` and `run.model` do,
 * ASCII checked before lowercasing for the reason `validateModelRef` gives. Returns `{ provider, model }` in
 * the ORIGINAL case, or `null` when the entry is malformed.
 */
export function splitModelEntry(entry) {
	if (typeof entry !== "string" || !/^[\x21-\x7E]+$/.test(entry)) return null;
	const slash = entry.indexOf("/");
	if (slash <= 0) return null;
	const provider = entry.slice(0, slash);
	const model = entry.slice(slash + 1);
	if (!PROVIDER_REF_PATTERN.test(provider.toLowerCase()) || !MODEL_REF_PATTERN.test(model.toLowerCase())) return null;
	return { provider, model };
}

/**
 * Every model route a job may call, as `{ provider, id }` refs, each once: its main model, its allowed-model list, its
 * auxiliary models and its decision roles. An entry that does not split is left out. Moved here from
 * subscription-runtime.mjs (issue #1008), which re-exports it, so the reserve rule (reserve-estimate.mjs, which the
 * console imports) reads the same routes the subscription check does without importing pi's catalog.
 */
export function subscriptionRoutes(job) {
	const refs = new Map();
	const add = (provider, id) => { if (provider && id) refs.set(`${provider}/${id}`, { provider, id }); };
	add(job.provider, job.model);
	for (const entry of [...(job.models ?? []), ...(job.auxiliaryModels ?? [])]) { const ref = splitModelEntry(entry); if (ref) add(ref.provider, ref.model); }
	for (const role of [job.watchDecisionModel, job.questionGroupModel, job.answerDecisionModel]) add(role?.provider, role?.id);
	return [...refs.values()];
}

/**
 * An allowed-model list (issue #502), from a trigger's `run.models` or the deployment's `PI_ALLOWED_MODELS`:
 * the problem as a sentence, or null when the list is good. ONE rule for both sources, so a list an operator
 * moves from a trigger into the env (or back) means the same thing in both places.
 *   - 1 to 16 entries. EMPTY is refused, never read as "unrestricted" or as "nothing allowed": the first fails
 *     open, the second refuses every call of a job whose operator meant something else, and an empty list in a
 *     reviewed file is more likely a template bug than either. Absent (or null) is how a list says "none".
 *   - every entry `provider/model`, see `splitModelEntry`.
 *   - no duplicates, compared CASE-INSENSITIVELY. Matching at the runner is exact, so `openai/GPT-x` beside
 *     `openai/gpt-x` is at best a dead entry and at worst the one that was meant; either way it is a typo the
 *     file should not keep, and the run record's ledger lowercases ids, where the two would be one row.
 * The entry text is never echoed: the position is, and the console renders this message to a model.
 */
export function modelListProblem(list) {
	if (!Array.isArray(list)) return "must be an array of provider/model strings";
	if (list.length === 0) return "must not be empty (leave it out for no restriction)";
	if (list.length > MAX_ALLOWED_MODELS) return `must have at most ${MAX_ALLOWED_MODELS} entries`;
	const seen = new Set();
	for (let i = 0; i < list.length; i++) {
		if (splitModelEntry(list[i]) === null) return `entry ${i + 1} must be provider/model: a provider id, a slash, then a model id (each 1 to 64 characters, no spaces)`;
		const key = list[i].toLowerCase();
		if (seen.has(key)) return `entry ${i + 1} repeats an earlier entry (compared ignoring case)`;
		seen.add(key);
	}
	return null;
}

/**
 * The models a job may use once `ref` was taken from its pool: that one and its auxiliary ones. The rest of the pool is not among them, or a
 * job on one billing class would be judged by the other's too. A pickup's draw and a fork of a pool run (issue #1619) both go by it.
 */
export const drawnModels = (ref, auxiliaryModels) => [...new Set([ref, ...(auxiliaryModels ?? [])])];

/**
 * Is `provider/model` on the list? EXACT and case-sensitive, the runner guard's rule, because pi resolves model
 * ids case-sensitively: an entry differing only in case names a model pi would not pick. Both halves are
 * compared, so a list naming `openai/x` does not admit `azure-openai-responses/x`.
 */
export function modelOnList(list, provider, model) {
	if (!Array.isArray(list)) return true;
	return list.some((entry) => {
		const ref = splitModelEntry(entry);
		return ref !== null && ref.provider === provider && ref.model === model;
	});
}

/** The most one random candidate may weigh (issue #996). With at most 16 candidates a pool's weights sum to at most 1,600. */
export const MAX_MODEL_WEIGHT = 100;

/**
 * Reviewed physical candidates, distinct from the allowed-model ceiling. No defaults or roles enter a draw.
 *
 * `weights` (issue #996) is optional: an object from a candidate, spelled EXACTLY as in `candidates`, to a whole number
 * from 1 to `MAX_MODEL_WEIGHT`; a candidate it does not name weighs 1. An empty object is refused rather than read as
 * equal shares, which leaving the key out already says. A key that names no candidate is refused by its position, never
 * echoed (the rule `modelListProblem` keeps), and one that differs from a candidate only in case says so: the draw
 * matches exactly, so that weight would apply to nothing.
 */
export function modelSelectionProblem(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return "must be an object with strategy and candidates";
	if (Object.keys(value).some((key) => key !== "strategy" && key !== "candidates" && key !== "weights" && key !== "agents")) return "has an unknown field (only strategy, candidates, weights and agents are supported)";
	if (value.strategy !== "random") return 'strategy must be "random"';
	const problem = modelListProblem(value.candidates);
	if (problem !== null) return `candidates ${problem}`;
	if (value.candidates.some((entry) => splitModelEntry(entry).model.toLowerCase().startsWith("role:"))) return "candidates must name physical models, not roles";
	if (value.weights !== undefined) {
		const weights = value.weights;
		if (weights === null || typeof weights !== "object" || Array.isArray(weights)) return `weights must be an object from a candidate to a whole number from 1 to ${MAX_MODEL_WEIGHT} (leave it out for equal shares)`;
		const keys = Object.keys(weights);
		if (keys.length === 0) return "weights must not be empty (leave it out for equal shares)";
		for (let i = 0; i < keys.length; i++) {
			if (!value.candidates.includes(keys[i])) {
				const caseOnly = value.candidates.some((entry) => entry.toLowerCase() === keys[i].toLowerCase());
				return `weights entry ${i + 1} ${caseOnly ? "differs from a candidate only in case" : "names no candidate"}: each key must be one of candidates, spelled exactly the same`;
			}
			if (!Number.isSafeInteger(weights[keys[i]]) || weights[keys[i]] < 1 || weights[keys[i]] > MAX_MODEL_WEIGHT) return `weights entry ${i + 1} must be a whole number from 1 to ${MAX_MODEL_WEIGHT}`;
		}
	}
	return value.agents === undefined ? null : poolAgentsProblem(value);
}

/**
 * Issue #1778: `agents`, how a model's share is split between the agents that run it (model-agents.mjs). The model's own weight is the sum of these, so it has none beside them.
 * An entry is named by its place and never echoed, as above.
 */
function poolAgentsProblem({ candidates, weights, agents }) {
	const keyed = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0;
	if (!keyed(agents)) return "agents must be an object from a candidate to its share with each agent (leave it out where one agent runs each model)";
	for (const [i, ref] of Object.keys(agents).entries()) {
		const at = `agents entry ${i + 1}`, can = agentsOfProvider(splitModelEntry(ref)?.provider);
		if (!candidates.includes(ref)) return `${at} names no candidate: each key must be one of candidates, spelled exactly the same`;
		if (weights !== undefined && Object.hasOwn(weights, ref)) return `${at} has a weight too: a model's weight is the sum of its agents', so leave it out of weights`;
		if (!keyed(agents[ref])) return `${at} must be an object from an agent to a whole number from 1 to ${MAX_MODEL_WEIGHT}`;
		if (Object.keys(agents[ref]).some((name) => !can.includes(name))) return `${at} names an agent that can't run this model (it can run with ${can.join(" or ")})`;
		if (Object.values(agents[ref]).some((weight) => !Number.isSafeInteger(weight) || weight < 1 || weight > MAX_MODEL_WEIGHT)) return `${at} must give each agent a whole number from 1 to ${MAX_MODEL_WEIGHT}`;
	}
	return null;
}

/** What a shared pool may be called (issue #1683): the rule of a role's name (model-roles.mjs `MODEL_ROLE_RE`). */
export const MODEL_POOL_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;

/** The shared pool a `modelSelection` names (issue #1683), or null for one that holds its models itself, and for none. */
export function namedPoolOf(selection) {
	return selection !== null && typeof selection === "object" && !Array.isArray(selection) && Object.hasOwn(selection, "pool") && typeof selection.pool === "string" ? selection.pool : null;
}

/**
 * `modelSelectionProblem` for what a person writes and a queue carries (issue #1683): a pool with its models, or the name of a shared
 * one, `{ strategy, pool }`, never both. Only the file says whether a pool of that name exists, and the start of a job asks it
 * (model-pools.mjs), so a name nobody has does not break the file, as a role nobody declared does not.
 */
export function authoredSelectionProblem(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, "pool")) return modelSelectionProblem(value);
	if (Object.hasOwn(value, "candidates") || Object.hasOwn(value, "weights") || Object.hasOwn(value, "agents")) return "names a pool beside candidates, weights or agents: a shared pool brings its own, so leave them out, or leave pool out";
	if (Object.keys(value).some((key) => key !== "strategy" && key !== "pool")) return "has an unknown field (beside pool only strategy is supported)";
	if (value.strategy !== "random") return 'strategy must be "random"';
	if (typeof value.pool !== "string" || !MODEL_POOL_NAME_RE.test(value.pool)) return "pool must be the name of a shared pool in modelPools: a lowercase letter, then letters, digits, dash and underscore, at most 32 characters";
	return null;
}

/**
 * A fresh copy of a pool `authoredSelectionProblem` accepts, `weights` kept when present (issue #996), or of a shared one's name. Every place that
 * rebuilds a pool copies it through here: one that spelled out strategy and candidates alone would drop the weights
 * silently, and the job would draw at equal shares while the file says otherwise.
 */
export function copyModelSelection(value) {
	if (namedPoolOf(value) !== null) return { strategy: "random", pool: value.pool };
	return { strategy: "random", candidates: [...value.candidates], ...(value.weights !== undefined ? { weights: { ...value.weights } } : {}), ...(value.agents !== undefined ? { agents: Object.fromEntries(Object.entries(value.agents).map(([ref, lines]) => [ref, { ...lines }])) } : {}) };
}

/** A candidate's weight in a valid pool (issue #996): its `weights` entry, else 1, so every candidate of an unweighted pool weighs 1. */
export function modelSelectionWeight(value, ref) {
	if (value?.agents !== undefined && Object.hasOwn(value.agents, ref)) return Object.values(value.agents[ref]).reduce((sum, weight) => sum + weight, 0);
	return value?.weights !== undefined && Object.hasOwn(value.weights, ref) ? value.weights[ref] : 1;
}

/**
 * Each candidate of a valid pool with its share of the WHOLE pool in whole percent, rounded (issue #996), in authored
 * order. The share a draw gives is of the candidates that can run at pickup: one that cannot leaves that draw, and the
 * others keep their relative shares, so this is what each gets while all of them can.
 */
export function modelSelectionShares(value) {
	const total = value.candidates.reduce((sum, ref) => sum + modelSelectionWeight(value, ref), 0);
	return value.candidates.map((ref) => ({ ref, share: Math.round((100 * modelSelectionWeight(value, ref)) / total) }));
}

/** A share in words: a whole percent, and "under 1%" for one that rounds to 0, which a draw can still pick. */
export function modelShareText(share) {
	return share < 1 ? "under 1%" : `${share}%`;
}

/** Auxiliary calls need their own finite physical grant within the reviewed overall ceiling. */
export function auxiliaryModelsProblem(value, models) {
	const problem = modelListProblem(value);
	if (problem !== null) return problem;
	if (value.some((entry) => splitModelEntry(entry).model.toLowerCase().startsWith("role:"))) return "must name physical models, not roles";
	if (modelListProblem(models) !== null) return "requires an explicit valid run.models ceiling";
	if (value.some((entry) => {
		const ref = splitModelEntry(entry);
		return !modelOnList(models, ref.provider, ref.model);
	})) return "has an entry absent from run.models";
	return null;
}
