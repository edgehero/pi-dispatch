/**
 * What one draft of a task may spend (issue #1358 part 2), and one look at the goals (issue #1674), as the deployment sets it. Apart from the draft (task-draft.mjs), so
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
export const taskDraftCap = (env = {}) => capOf(env, "PI_TASK_DRAFT_COST_USD", TASK_DRAFT_CAP_MICROS, "it caps one draft of a task");

/** The same of one whose task has pictures (issue #1697), where the deployment says nothing else: a picture is more to read than all of the words. */
export const TASK_DRAFT_PICTURES_CAP_MICROS = 150_000;
/** The same setting, `PI_TASK_DRAFT_COST_USD`, where it is set: an operator's own amount holds for every draft. */
export const taskDraftPicturesCap = (env = {}) => capOf(env, "PI_TASK_DRAFT_COST_USD", TASK_DRAFT_PICTURES_CAP_MICROS, "it caps one draft of a task");

/** What pi may spend on writing a To do's steps anew where the deployment says nothing else (issue #1743): it reads whole files, and an answer holds whole commands. */
export const STEPS_DRAFT_CAP_MICROS = 200_000;
/** The same setting as a draft of a task's, `PI_TASK_DRAFT_COST_USD`, where it is set: 0 turns this off too. */
export const stepsDraftCap = (env = {}) => capOf(env, "PI_TASK_DRAFT_COST_USD", STEPS_DRAFT_CAP_MICROS, "it caps one draft of a task");

/** What one look of pi at the goals may spend where the deployment says nothing else (issue #1674). */
export const GOALS_LOOK_CAP_MICROS = 400_000;
/** `PI_GOALS_LOOK_COST_USD` in micros, by the same rules: 0 turns every look off, the ones pi begins itself and the ones a person asks for. */
export const goalsLookCap = (env = {}) => capOf(env, "PI_GOALS_LOOK_COST_USD", GOALS_LOOK_CAP_MICROS, "it caps one look at the goals");

function capOf(env, key, ships, what) {
	const raw = env?.[key];
	if (raw === undefined || raw === null || raw === "") return ships;
	if (/^0+(?:\.0*)?$/.test(String(raw))) return 0;
	const micros = parseUsdMicros(raw, key);
	if (micros > TASK_DRAFT_CAP_MAX_MICROS) throw Object.assign(new Error(`${key} must be at most 1.00: ${what}`), { piDispatchConfig: true });
	return micros;
}
