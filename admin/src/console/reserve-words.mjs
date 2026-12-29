import { formatMicros } from "@edgehero/pi-dispatch/money";
import { NO_LIMIT_CONFIRM } from "../no-limit-words.mjs";
import { drawnReserveText, poolReserveText } from "../pool-cost-words.mjs";
import { plural } from "../words.mjs";

/**
 * The words of a reserve (`estimateReserve`), in one place: a paid action's preview says them (`actions.mjs`), and the run page
 * beside the form that leads to that preview (issue #1360), so the two never name different figures.
 */

/** What a start on a plan's included credit sets aside of it (issue #1606): its whole limit at most. */
export const creditHeld = (r) => (Number.isSafeInteger(r.capMicros) ? `up to $${formatMicros(r.capMicros)} of the included credit` : "its limit of the included credit");

/** What a paid action will hold, in words (CONST-BUDGET-BEFORE-TOKENS: the worker reserves at pickup; this says what). */
export function reserveText(r) {
  if (!r) return null;
  // Issue #1293 (PR 6c): a model canary's replays, one at a time, each its share; the cap is what they hold together.
  if (r.canary) return `It runs ${plural(r.runs, "replay")}, one at a time, each holding 1 job slot and at most $${formatMicros(r.shareMicros)} in each dollar window that applies; together at most $${formatMicros(r.dollarsMicros)}.`;
  if (r.bulk) {
    const known = r.slots - r.unknown;
    const dollars = r.dollarsMicros > 0 ? ` and $${formatMicros(r.dollarsMicros)}${r.unknown > 0 ? ` for the ${plural(known, "job whose reserve is", "jobs whose reserve is")} known` : ""} in each dollar window that applies` : "";
    // A list of one is "It holds", as a single act's sentence reads; "Together they" is for two or more.
    const credit = r.creditMicros > 0 ? ` and up to $${formatMicros(r.creditMicros)} of included credit` : "";
    return `${r.slots === 1 ? "It holds" : "Together they hold"} ${plural(r.slots, "job slot")}${dollars}${credit}${r.unknown > 0 ? `; the reserve of ${plural(r.unknown, "job")} is unknown (${r.unknown === 1 ? "its" : "their"} data could not be read), so the total is at least this` : ""}.`;
  }
  if (r.unknown) return "Reserve unknown: the job's data could not be read, so what the worker will hold for it cannot be said.";
  if (r.invalid) return `The deployment's dollar setting does not parse (${r.invalid}), so the worker refuses every job until it is fixed.`;
  if (r.onCredit) return `It holds 1 job slot and ${creditHeld(r)} of ${r.onCredit}, the credit it started on, and $0.00 in the dollar windows.`;
  if (r.pool) return poolReserveText(r);
  if (r.drawn) return drawnReserveText(r);
  if (r.zeroRated) return "It holds 1 job slot and $0.00: every model it may call is zero-rated.";
  if (r.unreserved) return `It holds 1 job slot and $0.00 in the dollar windows: every model it may call runs on a subscription with no paid extra usage, which bills nothing (as the machines publish their connections now). Its ${Number.isSafeInteger(r.capMicros) ? `$${formatMicros(r.capMicros)} ` : ""}job cap still applies to any call that could be billed.`;
  // Issue #1456 (the WorkConfirmCalm card's No limit): its automation lifted its own dollar cap, and what still stops it is said.
  if (r.noLimit && !Number.isSafeInteger(r.dollarsMicros)) return `It holds 1 job slot. ${NO_LIMIT_CONFIRM.noCap}`;
  if (r.noLimit) return `It holds 1 job slot and $${formatMicros(r.dollarsMicros)} (this deployment's cap, PI_MAX_COST_USD) in each dollar window that applies, until it settles. ${NO_LIMIT_CONFIRM.lifts} What can still stop it: that $${formatMicros(r.dollarsMicros)}, ${NO_LIMIT_CONFIRM.rest}`;
  if (!Number.isSafeInteger(r.dollarsMicros)) return "It holds 1 job slot. No per-job dollar cap is set, so nothing is held for it in dollars, and the worker refuses it before it starts where a dollar window applies to it.";
  return `It holds 1 job slot and $${formatMicros(r.dollarsMicros)} (the per-job cap) in each dollar window that applies, until it settles.`;
}
