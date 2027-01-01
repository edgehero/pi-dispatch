/**
 * What a run has spent so far (issue #1603, INT-RUNNER-EXIT-CODE-PROTOCOL "the spent line"): the job's own meter, said on
 * stdout while the run is still at work, so its page can show an amount before the exit line does.
 *
 * FOR A PAGE, NEVER FOR A SETTLEMENT. The worker settles what a run cost from its exit line alone; nothing is stopped,
 * refused or booked by this one, so a line that is lost, late or never written costs a number on a page. That there is one at
 * all also tells the worker that the run had begun to work (issue #1864), beside what else says so; its amount never does.
 *
 * SIGNED, OR NOT SAID. The line goes out through the exit writer, under the exit line's key, since a job's tools can write to
 * the same stdout. A runner that holds no key says nothing: an unsigned amount is one any tool could have written.
 *
 * At most one line per `everyMs`, and only when the numbers changed: the meter counts a call when its answer is in, so a
 * run that thinks for ten minutes says nothing for ten minutes. An older worker reads past the event.
 */
export const SPENT_EVERY_MS = 10_000;

/** The meter's fields the worker's settlement rules read an amount from (worker/src/run-spent.mjs), each only where the meter has it. */
export const SPENT_FIELDS = Object.freeze(["metered", "cost", "costNotional", "unpriced", "unpricedNotional", "costUnreported", "costUnreportedNotional", "unmeteredChildren", "boundExceeded", "longContext", "costUnjudged", "costUnanswered"]);

/**
 * The cost guard's counters that say a metered amount is not the whole of it, read off its `state` and NEVER through its
 * `snapshot()`: that one settles a call still under way at its bound, as the exit line needs it to, and here it would change
 * what the cap lets through.
 */
export const spentFloors = (state) => ({ boundExceeded: state.boundExceeded, longContext: state.longContext, costUnjudged: state.unjudged, costUnanswered: state.unanswered });

/** `{ tick, stop }`: `tick` says the numbers `read` answers when they changed since the last line. Never throws, and never keeps the process alive. */
export function startSpentReporter({ read, write, everyMs = SPENT_EVERY_MS, timers = { setInterval, clearInterval } }) {
	let last = null;
	const tick = () => {
		try {
			const now = read();
			const tokens = Object.fromEntries(SPENT_FIELDS.filter((key) => now?.[key] !== undefined).map((key) => [key, now[key]]));
			const said = JSON.stringify(tokens);
			// Nothing yet is not an amount: the first line is the first call that was metered.
			if (said === last || (last === null && !(now?.calls > 0))) return;
			if (write(tokens)) last = said;
		} catch {
			// An amount nobody hears of for ten seconds.
		}
	};
	const timer = timers.setInterval(tick, everyMs);
	timer?.unref?.();
	return { tick, stop: () => timers.clearInterval(timer) };
}
