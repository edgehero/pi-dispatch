/**
 * Whether a changed limit lets a job do more, and how that is said: the one rule for a host's settings,
 * the console's own settings and a turn limit on an automation or a task (issue #1456). A leaf, so the console can take it.
 *
 * Each side is the value that APPLIES, not what one file says: a number or an amount, the word `"none"` or null for no limit, and
 * undefined where the caller cannot know it (another environment's value). A change is judged by what a job gets, since taking
 * a number out of the settings file over an `.env` that says none lifts the limit as surely as writing the word does.
 */
import { isNoLimit } from "./no-limit.mjs";

/** The settings whose raise lets jobs spend more. */
export const CAP_KEYS = Object.freeze(["maxTurns", "dailyCap", "weeklyCap", "monthlyCap", "maxTokens", "dailyTokenCap", "concurrency", "maxCostUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd"]);

const boundOf = (value) => (value === null || isNoLimit(value) ? Infinity : Number(value));

/** Why `key` going from `before` to `after` widens what jobs may do, as a clause after "This widens what jobs may do:", or null. */
export function capWidens(key, before, after) {
	if (!CAP_KEYS.includes(key)) return null;
	// Not known what applies then: said, and never taken for no change.
	if (after === undefined) return before === undefined || boundOf(before) === Infinity ? null : "the environment's own value applies then, and it is not known here";
	const to = boundOf(after);
	if (Number.isNaN(to) || (before !== undefined && boundOf(before) >= to)) return null;
	if (to === Infinity) return key === "maxTurns" ? "with no turn limit a job goes on until it is done or something else stops it" : "that cap is gone, so jobs can spend more";
	// A number over one that is not known: it may be higher or lower, and the value itself is in the plan.
	return before === undefined ? null : "a higher cap lets jobs spend more";
}
