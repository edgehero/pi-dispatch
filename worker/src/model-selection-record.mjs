import { MAX_MODEL_WEIGHT, MODEL_POOL_NAME_RE, modelSelectionProblem, splitModelEntry } from "./model-ref.mjs";
import { agentsOfProvider } from "./model-agent-names.mjs";

/** A draw's weights as a record holds them: a model that two agents share weighs what both have together (issue #1778), so up to a full weight for each. */
const weightsRead = (weights, candidates) => weights !== null && typeof weights === "object" && !Array.isArray(weights) && Object.keys(weights).length > 0
	&& Object.entries(weights).every(([ref, weight]) => candidates.includes(ref) && Number.isSafeInteger(weight) && weight >= 1 && weight <= MAX_MODEL_WEIGHT * agentsOfProvider(splitModelEntry(ref)?.provider).length);

/** Only reviewed physical identities cross into public history; never the host's selection state. */
export function recordedModelSelection(value) {
	if (!value || modelSelectionProblem({ strategy: value.strategy, candidates: value.candidates }) !== null) return null;
	if (value.previous !== undefined && modelSelectionProblem({ strategy: "random", candidates: [value.previous] }) !== null) return null;
	// Issue #1683: a shared pool's name with its weights as they stood at the draw, so the record explains itself after the pool changed.
	if (value.pool !== undefined && (typeof value.pool !== "string" || !MODEL_POOL_NAME_RE.test(value.pool) || (value.weights !== undefined && !weightsRead(value.weights, value.candidates)))) return null;
	return { strategy: "random", candidates: [...value.candidates], ...(value.previous !== undefined ? { previous: value.previous } : {}), ...(value.pool !== undefined ? { pool: value.pool, ...(value.weights !== undefined ? { weights: { ...value.weights } } : {}) } : {}) };
}

// In-process queue acknowledgement only: never serialized into job data, a result or public history.
export const MODEL_SELECTION_FINISH = Symbol("model-selection-finish");
