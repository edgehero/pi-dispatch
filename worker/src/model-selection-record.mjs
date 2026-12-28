import { MODEL_POOL_NAME_RE, modelSelectionProblem } from "./model-ref.mjs";

/** Only reviewed physical identities cross into public history; never the host's selection state. */
export function recordedModelSelection(value) {
	if (!value || modelSelectionProblem({ strategy: value.strategy, candidates: value.candidates }) !== null) return null;
	if (value.previous !== undefined && modelSelectionProblem({ strategy: "random", candidates: [value.previous] }) !== null) return null;
	// Issue #1683: a shared pool's name with its weights as they stood at the draw, so the record explains itself after the pool changed.
	if (value.pool !== undefined && (typeof value.pool !== "string" || !MODEL_POOL_NAME_RE.test(value.pool) || (value.weights !== undefined && modelSelectionProblem({ strategy: "random", candidates: value.candidates, weights: value.weights }) !== null))) return null;
	return { strategy: "random", candidates: [...value.candidates], ...(value.previous !== undefined ? { previous: value.previous } : {}), ...(value.pool !== undefined ? { pool: value.pool, ...(value.weights !== undefined ? { weights: { ...value.weights } } : {}) } : {}) };
}

// In-process queue acknowledgement only: never serialized into job data, a result or public history.
export const MODEL_SELECTION_FINISH = Symbol("model-selection-finish");
