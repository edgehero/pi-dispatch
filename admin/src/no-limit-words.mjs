/**
 * How this console and the pi panel say a lifted limit (issue #1456): `"none"` in `run.maxTurns` or `run.maxCostUsd`, and
 * in the deployment's turns. One place, so no page prints the stored word beside a dollar sign or a unit. A leaf beside the
 * worker's own spelling of the word, so the panel and every page can take it.
 *
 * WHAT STILL STOPS A RUN (issue #1456, the owner's decisions of 15 Dec) is said here too, once, for the four pages that say it:
 * an automation's Limits and its Confirm (the WorkAutomationEdit card), a run's page (WorkRunCalm), New task (WorkNewTaskCalm) and the
 * settings page (WorkDefaultsCalm). No limit lifts the automation's own turn limit and dollar cap and nothing else: the idle
 * limit, the stall and time limits where they are set, a plan's window and reserve, the day's windows, the deployment's
 * `PI_MAX_COST_USD` where it is set, and Stop all still end a run. A fact that was not read is said as not known, never as none.
 */
import { NO_LIMIT, isNoLimit, DEFAULT_MAX_TURNS } from "@edgehero/pi-dispatch/no-limit";
import { JOB_IDLE_MINUTES_DEFAULT } from "@edgehero/pi-dispatch/job-limit-rules";
import { formatMicros, parseUsdMicros } from "@edgehero/pi-dispatch/money";

export { NO_LIMIT, isNoLimit };

/** An automation's own dollar cap as a phrase holds it: `$5.00`, or `no limit`. */
export const capText = (value) => (isNoLimit(value) ? "no limit" : `$${value}`);
/** A turn limit in the same place: `40 turns at most`, or `no turn limit`. */
export const turnsText = (value) => (isNoLimit(value) ? "no turn limit" : `${value} turns at most`);
/** A turn limit alone, where its name stands beside it: the number, or `no limit`. */
export const turnLimitText = (value) => (isNoLimit(value) ? "no limit" : String(value));

/** The words the pages say of No limit, for the ledgers, the docs and the tests. */
export const NO_LIMIT_WORDS = Object.freeze({
  label: "No limit",
  stopsTitle: "With No limit ticked, what still stops a run",
  runTitle: "What can still stop it",
  lifts: "No limit lifts only the automation's own turn limit and dollar cap. Turns then read as taken, never \"of\" a number.",
  task: "No limit lifts this task's own turn limit and no other: its dollar limit, the idle limit and Stop still stop it.",
  keeps: "A review, a follow-up and an always-on automation keep 30 turns and their own caps, since nobody presses for those.",
  settings: `No limit as this deployment's maxTurns holds for a run whose automation sets no number of its own. Always-on automations, reviews and follow-ups then use ${DEFAULT_MAX_TURNS} turns, since nobody presses for those.`,
  schedule: "Turns may have no limit there too. Set a stall limit beside it: with it off, only idle ends a run that gets nowhere. A lost run may be paid for again.",
  noCapWindow: "Refused: a window must know what to hold, so every job would be refused before it spends. Set a limit here, or PI_MAX_COST_USD",
  agent: "An agent's proposal of it waits for a person",
});

/** A paid Confirm's words for a job whose automation lifted its own dollar cap (the WorkConfirmCalm card's No limit, `reserveText`). */
export const NO_LIMIT_CONFIRM = Object.freeze({
  lifts: "Its automation has No limit, which lifts only its own dollar cap and turn limit.",
  rest: "a plan's window, the idle limit, the stall and time limits where they are set, and Stop.",
  noCap: "Its automation has No limit, and this deployment sets no cap for one run (PI_MAX_COST_USD). Where a dollar window applies to it, it is refused before it starts, since a window needs a cap to hold: the deployment's day, week or month, or a row for its repository, its project or a model. With no window, what can still stop it: a plan's window, the idle limit, the stall and time limits where they are set, and Stop.",
});

const minutesText = (n) => (n === 1 ? "1 minute" : `${n} minutes`);
const known = (value) => value !== undefined && value !== null && value !== "";
/** A count of tokens as the cards write it: 40M, 900k. */
export function tokensShort(n) {
  if (!Number.isFinite(n)) return String(n);
  if (n >= 1_000_000 && n % 100_000 === 0) return `${n / 1_000_000}M`;
  if (n >= 1000 && n % 100 === 0) return `${n / 1000}k`;
  return String(n);
}

/**
 * The deployment's facts these sentences need, from its environment and its settings overlay as the worker reads them: the
 * overlay over `.env` for the dollar cap and the day's dollars, `.env` alone for the rest (`runtime-settings.mjs`). Each value
 * that does not parse is said as not known (`undefined`), never as unset.
 */
export function noLimitFacts(env = {}, overlay = {}) {
  const num = (raw) => (known(raw) && /^\d+$/.test(String(raw).trim()) ? Number(String(raw).trim()) : undefined);
  // The worker's own parse: 0, 08 or a seventh decimal stops it from starting, so none of them is an amount here.
  const usd = (raw) => { try { return formatMicros(parseUsdMicros(raw, "a limit")); } catch { return undefined; } };
  const pick = (key, envKey) => (known(overlay?.[key]) ? overlay[key] : env?.[envKey]);
  const stall = num(env?.PI_JOB_STALL_MINUTES);
  return {
    idleMinutes: known(env?.PI_JOB_IDLE_MINUTES) ? num(env.PI_JOB_IDLE_MINUTES) : JOB_IDLE_MINUTES_DEFAULT,
    stallMinutes: known(env?.PI_JOB_STALL_MINUTES) ? (stall === 0 ? null : stall) : null,
    maxMinutes: known(env?.PI_JOB_MAX_MINUTES) ? num(env.PI_JOB_MAX_MINUTES) : null,
    capUsd: known(pick("maxCostUsd", "PI_MAX_COST_USD")) ? usd(pick("maxCostUsd", "PI_MAX_COST_USD")) : null,
    dayJobs: known(pick("dailyCap", "PI_DAILY_CAP")) ? num(pick("dailyCap", "PI_DAILY_CAP")) : null,
    dayTokens: known(pick("dailyTokenCap", "PI_DAILY_TOKEN_CAP")) ? num(pick("dailyTokenCap", "PI_DAILY_TOKEN_CAP")) : null,
    dayUsd: known(pick("dailyCostUsd", "PI_DAILY_COST_USD")) ? usd(pick("dailyCostUsd", "PI_DAILY_COST_USD")) : null,
  };
}

/** The day's windows in a few words: "200 jobs, 40M tokens, $25.00", or null where none is set; "not known" where one was not read. */
function dayText(f) {
  const parts = [];
  for (const [value, say] of [[f.dayJobs, (n) => `${n} jobs`], [f.dayTokens, (n) => `${tokensShort(n)} tokens`], [f.dayUsd, (n) => `$${n}`]]) {
    if (value === undefined) return "not known";
    if (value !== null) parts.push(say(value));
  }
  return parts.length === 0 ? null : parts.join(", ");
}

/** The stall and time limits of a run, its automation's over the deployment's: "both are off here", or what is set. */
function stallText(f, own = {}) {
  const stall = known(own.stallTimeoutMinutes) ? own.stallTimeoutMinutes : f.stallMinutes;
  const max = known(own.maxMinutes) ? own.maxMinutes : f.maxMinutes;
  if (stall === undefined || max === undefined) return "not known here";
  if ((stall === null || stall === 0) && max === null) return "both are off here";
  return [stall === null || stall === 0 ? "no stall limit" : `a stall after ${minutesText(stall)}`, max === null ? "no time limit" : `${minutesText(max)} at most`].join(", ");
}

/**
 * What still stops a run with No limit, as the Edit tab lists it under its dollars (`wae-paid`): `[bold, rest]` pairs in the card's order.
 * `own` is the automation's `run`, whose idle, stall and time limits come before the deployment's.
 */
export function noLimitStopItems(facts = {}, own = {}) {
  const idle = known(own.idleTimeoutMinutes) ? own.idleTimeoutMinutes : facts.idleMinutes;
  const day = dayText(facts);
  return [
    [idle === undefined ? "Idle" : `Idle for ${minutesText(idle)}`, "nothing, or next to nothing, happened in it"],
    ["A stall or a time limit", `where you set one: ${stallText(facts, own)}`],
    ["A plan's window", "full, or at the reserve an operator kept"],
    ["The deployment's own cap", facts.capUsd === undefined ? "PI_MAX_COST_USD, where one is set: not known here" : facts.capUsd === null ? "PI_MAX_COST_USD, where one is set: none is set here" : `PI_MAX_COST_USD, where one is set: $${facts.capUsd} a run here`],
    ["The day's windows", day === null ? "the jobs, tokens and dollars an operator sets: none is set here" : day === "not known" ? "the jobs, tokens and dollars an operator set: not known here" : `the jobs, tokens and dollars an operator set (${day}): past one, no further run starts`],
    ["Stop", "yours, at any time"],
  ];
}

/**
 * The Confirm's lines for a change that sets No limit (the card's `p-wae-nolimit`): what a run with it still meets. `turns` and
 * `dollars` say which was lifted; an amount the deployment sets is named.
 */
export function noLimitConfirmLines({ turns = false, dollars = false, facts = {}, own = {} } = {}) {
  if (!turns && !dollars) return [];
  const idle = known(own.idleTimeoutMinutes) ? own.idleTimeoutMinutes : facts.idleMinutes;
  const stall = stallText(facts, own);
  const day = dayText(facts);
  return [
    ...(turns ? [`Turns: no limit. A run goes on until it is done, ${idle === undefined ? "idle" : `idle for ${minutesText(idle)}`}, or stopped. ${stall === "both are off here" ? "No stall limit and no time limit is set." : `Stall and time: ${stall}.`}`] : []),
    ...(dollars ? [facts.capUsd === null ? "Dollars: no limit of its own, and this deployment sets no cap for one run (PI_MAX_COST_USD). Where a dollar window applies to it, a job is refused before it starts, since a window needs a cap to hold." : facts.capUsd === undefined ? "Dollars: no limit of its own. The deployment's cap for one run (PI_MAX_COST_USD) still applies where it is set; it could not be read here." : `Dollars: no limit of its own. The deployment's $${facts.capUsd} a run still applies (PI_MAX_COST_USD).`] : []),
    "On a plan its window still ends it, and the reserve an operator kept.",
    ...(day === null ? [] : [day === "not known" ? "The day's windows could not be read here; past one, no further run starts." : `No further run starts past the day's windows: ${day}.`]),
    "Stop still ends it, at any time.",
  ];
}
