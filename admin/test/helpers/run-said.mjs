import { runEndedOutcome } from "../../src/console/panels/run-ended.mjs";
import { runHeadline, runJourney, runRefused, runState } from "../../src/console/panels/run-live.mjs";

/**
 * What the run page says of how the run stands and what to do about it (issue #1360), as one text: its head's line, an ended run's
 * Outcome, any other run's one state line or why it was refused, and what happens next. Which panel says it is
 * `console-run-states.test.mjs`'s and `console-run-ended.test.mjs`'s to hold.
 */
export const runSaid = (view) => [runHeadline, runEndedOutcome, runState, runRefused, runJourney].map((draw) => String(draw(view))).join("\n");
