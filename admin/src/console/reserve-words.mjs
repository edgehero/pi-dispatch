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
  const said = held(r);
  return said === null ? null : `${said}${rolesText(r)}`;
}

/**
 * What the model roles make of it (issue #1859): the run's own models bill nothing, and a role adds one that does, or may on the machine that
 * takes the job. Empty where the roles change nothing a person has to know.
 */
function rolesText(r) {
  if (r.rolesUnread) return " The model roles of this deployment could not be read, so whether one of them adds a paid model is not known.";
  if (!Array.isArray(r.byRole) || r.byRole.length === 0) return "";
  const list = (rows) => (rows.length === 1 ? rows[0] : `${rows.slice(0, -1).join(", ")} and ${rows.at(-1)}`);
  const own = r.byRole.filter((row) => row.own === true), others = r.byRole.filter((row) => row.own !== true);
  // A job that runs as a role has no other model of its own to say anything of.
  const itself = own.length === 0 ? "" : ` It runs as the role ${own[0].role}, which ${r.mayBill ? "may be" : "may call"} ${list(own.map((row) => row.model))}, and that is paid.`;
  if (others.length === 0) return itself;
  const named = list(others.map(({ role, model }) => `${model} for the role ${role}`)), paid = `which ${others.length === 1 ? "is" : "are"} paid.`;
  return own.length > 0 ? `${itself} It may also call ${named}, ${paid}` : ` Its own model costs nothing extra, and it ${r.mayBill ? "may also call" : "may call"} ${named}, ${paid}`;
}

/** What it holds itself, before what its roles make of it. */
export function held(r) {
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
  // Issue #1859: a role takes the model its machine has, so nobody can say yet whether this run bills.
  if (r.mayBill && Number.isSafeInteger(r.dollarsMicros)) return `It holds 1 job slot and may cost up to $${formatMicros(r.dollarsMicros)} (${r.noLimit ? "this deployment's cap, PI_MAX_COST_USD" : "the per-job cap"}): ${r.byProject ? "which model roles it has turns on its project, which is not known here" : "which model its roles take is known once a machine takes it"}, and it holds that or nothing in each dollar window that applies.`;
  // Issue #1456 (the WorkConfirmCalm card's No limit): its automation lifted its own dollar cap, and what still stops it is said.
  if (r.noLimit && !Number.isSafeInteger(r.dollarsMicros)) return `It holds 1 job slot. ${NO_LIMIT_CONFIRM.noCap}`;
  if (r.noLimit) return `It holds 1 job slot and $${formatMicros(r.dollarsMicros)} (this deployment's cap, PI_MAX_COST_USD) in each dollar window that applies, until it settles. ${NO_LIMIT_CONFIRM.lifts} What can still stop it: that $${formatMicros(r.dollarsMicros)}, ${NO_LIMIT_CONFIRM.rest}`;
  if (!Number.isSafeInteger(r.dollarsMicros)) return "It holds 1 job slot. No per-job dollar cap is set, so nothing is held for it in dollars, and the worker refuses it before it starts where a dollar window applies to it.";
  return `It holds 1 job slot and $${formatMicros(r.dollarsMicros)} (the per-job cap) in each dollar window that applies, until it settles.`;
}
