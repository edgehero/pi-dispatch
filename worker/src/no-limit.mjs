/**
 * "No limit", said in one place (issue #1456, `REQ-RUNNER-TURN-BUDGET`, `CONST-BUDGET-BEFORE-TOKENS`).
 *
 * The word is `"none"`: `run.maxTurns` and `run.maxCostUsd` of a trigger, `PI_MAX_TURNS` and the settings file's
 * `maxTurns`. A WORD, never 0 and never an empty value: 0 reads as "nothing at all" to the runner and as "off" to a
 * person skimming a file, and a limit that a template left empty must not be a limit someone lifted. Both keep failing
 * closed, as does every other spelling (`None`, `unlimited`, `-1`).
 *
 * For dollars the word lifts the trigger's own cap and nothing else: the deployment's `PI_MAX_COST_USD` still applies
 * (money.mjs `effectiveCostCapMicros`).
 *
 * PURE and import-free, so the two leaves that judge a trigger's fields (model-ref.mjs, money.mjs), the receiver and the
 * console's bundle can all take it.
 */

/** The word. */
export const NO_LIMIT = "none";
/** Whether a limit was lifted by that word: the one test for it, so no reader spells the word a second time. */
export const isNoLimit = (value) => value === NO_LIMIT;

/** The deployment's turn limit where `PI_MAX_TURNS` is unset, and what a job that always keeps a number gets under "none". */
export const DEFAULT_MAX_TURNS = 30;

/** Whether `value` is a turn limit a file, a setting or a job may hold: a whole number of 1 or more, or the word. */
export const isTurnLimit = (value) => isNoLimit(value) || (Number.isSafeInteger(value) && value >= 1);

/**
 * What a container is told in place of the word: the largest whole number the runner reads exactly. A runner before this
 * release exits 2 on `PI_MAX_TURNS=none` after its container started, so the word never crosses and no job image needs a
 * new capability: its parse (`String(parseInt(x)) === x`), its one comparison (`turns > maxTurns`) and the warning's
 * threshold (`warningThreshold`, exact for every safe integer) all take this number, and no run reaches any of them. The
 * runner of this release knows the number too (`NO_TURN_LIMIT`, image/runner/src/turn-budget.mjs, held equal by a test)
 * and says no word of a turn limit for it.
 */
export const NO_TURN_LIMIT_IN_CONTAINER = Number.MAX_SAFE_INTEGER;
/** A job's turn limit as its container is told it (`PI_MAX_TURNS`). */
export const turnsForContainer = (maxTurns) => (isNoLimit(maxTurns) ? NO_TURN_LIMIT_IN_CONTAINER : maxTurns);

/** The first of `values` that is a number, skipping the word and what is absent, else the default. */
export const turnsAsNumber = (...values) => values.find((value) => value !== undefined && value !== null && !isNoLimit(value)) ?? DEFAULT_MAX_TURNS;

/**
 * A job's turn limit, a number or the word, from its own (`data.maxTurns`, its trigger's) and the deployment's. The one rule,
 * for the worker (effective-job.mjs) and for what the console says of a running job.
 *
 * Any automation may be lifted, and a schedule, an event or a roadmap's drive then starts it so: a person wrote the word on it,
 * or on the deployment. A drive runs only in a project a person set to drive, and its real starts may be switched on by an
 * agent once its shadow record is at the bar; what it starts takes the word as a schedule's run does. The closed list of what keeps a number, and never takes the word from
 * either: a merge grant's review, a follow-up, a chained child, whose task an agent wrote, a run an agent started by itself
 * (`agentStart`) and one that goes on by what a project's council settled (`byCouncil`, issue #1241), since with the word no person
 * would stand anywhere between it and its bill, one that gets its patch back (`byChange`, issue #1571), whom nobody answered either, and a resident, at the supervisor (start.mjs). The paid internal jobs (a council vote, a draft, a dispatcher's step, a pool check) each carry a
 * number of their own.
 */
export function turnLimitOf(data, deployment) {
	const own = data?.maxTurns ?? undefined;
	const keeps = data?.mergeReview !== undefined || data?.followUp !== undefined || data?.agentStart === true || data?.byCouncil === true || data?.byChange === "sent-back" || isChild(data);
	return keeps ? turnsAsNumber(own, deployment) : own ?? deployment;
}
/** A job an agent asked for from inside its own run (outbox.mjs), by the two marks its queue add puts on it. */
const isChild = (data) => data?.parentJobId !== undefined || data?.chainDepth !== undefined;

/**
 * The jobs whose dollar cap is always an amount of their own: the loader asks one of a review and a follow-up beside a
 * lifted cap, and of every watch rule. A chained child is not one: it runs under its parent's cap, the lifted one too.
 */
export const keepsDollarCap = (job) => job?.mergeReview !== undefined || job?.followUp !== undefined || job?.watch !== undefined;

/**
 * The refusal of the word where a number must stand, or null: `field` by its name and `why` it keeps one. Said apart from
 * a malformed amount's refusal, since a person who wrote "none" meant it and would look for a typo.
 */
export const noLimitRefusal = (value, field, why) => (isNoLimit(value) ? `${field} must be a number, and "none" (no limit) is not accepted here: ${why}` : null);
