/**
 * The lanes of work in flight (issue #1309 part 2): which of six an item is in, from its lane facts (work-record.mjs
 * `workFactsOf`) and what runs and waits on it now. One pure function, the console's only way to a lane, so Home's
 * strip, the board (#1357) and a project's views (#1328) cannot disagree. A lane is worked out on every read and never
 * stored: what runs and what waits changes between two looks.
 *
 * A leaf: no import, so the console reads the same rule the worker's tests hold.
 */

/** The lanes, in the board's order. `done` is folded on the board. */
export const WORK_LANES = Object.freeze(["line", "work", "you", "review", "merge", "done"]);
/** How long a merged or closed item stays in Done. */
export const WORK_DONE_MS = 24 * 3_600_000;
/** The merge gate's words that mean it will merge, or would in shadow mode, once its wait is over. */
const GATE_READY = new Set(["would-merge", "waiting"]);

/**
 * The lane of one item, `{ lane, since }`, or null for an item in none (no pull request, nothing running or waiting,
 * nothing asked: its record still shows on its run's page).
 *
 * `facts` the item's lane facts, or null for an item with no record yet (a first run under way); `live` what the
 * fleet says of it now: `{ running, runningSince, queued, queuedSince, asks, askedSince }`. In order:
 *
 *   you     a question or approval waits on it, and nobody's answer is being worked
 *   work    a job of it runs
 *   line    a job of it is queued, delayed, dated or held, and none runs
 *   you     its open pull request needs a person: a merge-mode gate left it, or its checks failed or it does not merge
 *           cleanly and no follow-up goes back to its job for that (it is off, only recorded, stopped, cannot be sent, or
 *           the looks that would send it ended)
 *   line    its checks failed or it does not merge cleanly, and a follow-up waits to go back to its job (#1309 part 3)
 *   merge   its open pull request's checks passed and it is approved, or the gate would merge it or waits to
 *   review  its pull request is open (a draft too) and nothing above holds
 *   done    its pull request merged or closed, or its issue closed with none open, in the last 24 hours
 *
 * `since` is when the item entered what holds it, from times a look does not rewrite: when it was asked, when its job
 * started or was queued, when the gate decided, when its pull request was found or last pushed, when it ended. So the
 * longest waiting comes first and "how long in the lane" grows.
 */
export function laneOf(facts, live = {}, now = Date.now()) {
	const pr = facts?.pr ?? null;
	const open = pr !== null && pr.state === "open";
	const gate = facts?.gate ?? null;
	const at = (v) => (Number.isSafeInteger(v) ? v : null);
	const pushed = at(pr?.movedAt) ?? at(facts?.since);
	if (live.asks === true) return { lane: "you", since: at(live.askedSince) ?? pushed };
	if (live.running === true) return { lane: "work", since: at(live.runningSince) };
	if (live.queued === true) return { lane: "line", since: at(live.queuedSince) };
	// A gate that left it for its failed checks waits with the follow-up that goes back to the job for them.
	// Only while the looks go on: it is a look that sends what it holds, so on an item no look comes to any more (it stopped
	// moving, or it is past the bounds) nothing is on its way, and it is a person's.
	const goesBack = facts?.followUp?.word === "held" && facts.look !== "stopped" && facts.look !== "capped";
	if (open && gate?.mode === "merge" && gate.outcome === "left" && !(goesBack && gate.reason === "checks-failed")) return { lane: "you", since: at(gate.at) ?? pushed };
	if (open && (facts.checks?.state === "failed" || facts.mergeable === "conflict")) return { lane: goesBack ? "line" : "you", since: pushed };
	if (open && GATE_READY.has(gate?.outcome)) return { lane: "merge", since: at(gate.at) ?? pushed };
	if (open && facts.checks?.state === "passed" && facts.review === "approved") return { lane: "merge", since: pushed };
	if (open) return { lane: "review", since: pushed };
	const ended = pr !== null ? at(pr.closedAt) : facts?.itemState === "closed" ? at(facts.closedAt) : null;
	if (ended !== null && now - ended < WORK_DONE_MS) return { lane: "done", since: ended };
	return null;
}
