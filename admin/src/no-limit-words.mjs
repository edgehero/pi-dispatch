/**
 * How this console and the pi panel say a lifted limit (issue #1456): `"none"` in `run.maxTurns` or `run.maxCostUsd`, and
 * in the deployment's turns. One place, so no page prints the stored word beside a dollar sign or a unit. A leaf beside the
 * worker's own spelling of the word, so the panel and every page can take it.
 */
import { NO_LIMIT, isNoLimit } from "@edgehero/pi-dispatch/no-limit";

export { NO_LIMIT, isNoLimit };

/** An automation's own dollar cap as a phrase holds it: `$5.00`, or `no limit`. */
export const capText = (value) => (isNoLimit(value) ? "no limit" : `$${value}`);
/** A turn limit in the same place: `40 turns at most`, or `no turn limit`. */
export const turnsText = (value) => (isNoLimit(value) ? "no turn limit" : `${value} turns at most`);
/** A turn limit alone, where its name stands beside it: the number, or `no limit`. */
export const turnLimitText = (value) => (isNoLimit(value) ? "no limit" : String(value));
