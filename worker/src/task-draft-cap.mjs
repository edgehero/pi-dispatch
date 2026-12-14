/**
 * What one draft of a task may spend (issue #1358 part 2), as the deployment sets it. Apart from the draft (task-draft.mjs), so
 * the worker's config reads the setting and takes in none of the rest.
 */
import { MICROS_PER_USD, parseUsdMicros } from "./money.mjs";

/** A draft's cap where the deployment says nothing else, and the most it may say. */
export const TASK_DRAFT_CAP_MICROS = 50_000;
export const TASK_DRAFT_CAP_MAX_MICROS = MICROS_PER_USD;

/**
 * `PI_TASK_DRAFT_COST_USD` in micros: unset is `TASK_DRAFT_CAP_MICROS`, 0 turns drafts off, and one over
 * `TASK_DRAFT_CAP_MAX_MICROS` refuses the start, since a draft is a sentence made into a page.
 */
export function taskDraftCap(env = {}) {
	const raw = env?.PI_TASK_DRAFT_COST_USD;
	if (raw === undefined || raw === null || raw === "") return TASK_DRAFT_CAP_MICROS;
	if (/^0+(?:\.0*)?$/.test(String(raw))) return 0;
	const micros = parseUsdMicros(raw, "PI_TASK_DRAFT_COST_USD");
	if (micros > TASK_DRAFT_CAP_MAX_MICROS) throw Object.assign(new Error("PI_TASK_DRAFT_COST_USD must be at most 1.00: it caps one draft of a task"), { piDispatchConfig: true });
	return micros;
}
