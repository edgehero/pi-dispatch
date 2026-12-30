/**
 * The lanes of work in flight (issue #1309 part 2): which of six an item is in, from its lane facts (work-record.mjs
 * `workFactsOf`) and what runs and waits on it now. One pure function, the console's only way to a lane, so Home's
 * strip, the board (#1357) and a project's views (#1328) cannot disagree. A lane is worked out on every read and never
 * stored: what runs and what waits changes between two looks.
 *
 * A leaf: no import but the closed list beside it, so the console reads the same rule the worker's tests hold.
 */
import { SETUP_FAILED_REASONS, SETUP_REASONS } from "./setup-reasons.mjs";

export { SETUP_RERUN_REASONS } from "./setup-reasons.mjs";

/** The lanes, in the board's order. `done` is folded on the board. */
export const WORK_LANES = Object.freeze(["line", "work", "you", "review", "merge", "done"]);
/** How long a merged or closed item stays in Done. */
export const WORK_DONE_MS = 24 * 3_600_000;
/** The merge gate's words that mean it will merge, or would in shadow mode, once its wait is over. */
const GATE_READY = new Set(["would-merge", "waiting"]);

/**
 * The lane of one item, `{ lane, since }` (and `until` for a held To do's), or null for an item in none (no pull request, nothing running or waiting,
 * nothing asked: its record still shows on its run's page).
 *
 * `facts` the item's lane facts, or null for an item with no record yet (a first run under way); `live` what the
 * fleet says of it now: `{ running, runningSince, queued, queuedSince, asks, askedSince, held, heldSince, heldUntil }`. In order:
 *
 *   you     a question or approval waits on it, and nobody's answer is being worked
 *   work    a job of it runs
 *   line    a job of it is queued, delayed, dated or held, and none runs
 *   line    a person holds its To do until a day (`held`, issue #1470): they ordered it or asked to be reminded, so the task
 *           asks nobody until then. Before everything its pull request or its last run may need, since what it waits for is
 *           that day: its answer carries it, `until`. On that day the To do asks again (`asks`), with nothing written for it
 *   you     its last run could not start for the setup (`SETUP_REASONS`): no pull request is open that says more, or the one
 *           that is open is red, whose job, sent back or asked for, is the run that was refused; and neither the item nor its
 *           pull request closed since (issue #1357)
 *   merge   a person chose to merge it as it is (issue #1568), and it is no draft and still merges
 *   line    a person chose to close it, and pi-dispatch has not yet
 *   you     its open pull request needs a person: a merge-mode gate left it (not for a missing test alone, `waitsForTest`), or its checks failed or it does not merge
 *           cleanly and no follow-up goes back to its job for that (it is off, only recorded, stopped, or cannot be sent)
 *   line    its checks failed or it does not merge cleanly, and a follow-up waits to go back to its job, held or asked for once
 *           more by a person (#1309 part 3)
 *   merge   its open pull request is not a draft, and its checks passed and it is approved or the gate would merge it or waits to
 *   review  its pull request is open (a draft too) and nothing above holds
 *   done    its pull request merged or closed, or its issue closed with none open, in the last 24 hours
 *
 * A task pi-dispatch keeps itself (issue #1358) has no pull request and no look: `facts.folder` (folder-tasks.mjs `folderTaskFacts`) says
 * where it stands. What asks, runs or waits holds it as it holds any task; then it is in review while its change waits for a person,
 * in line until a machine took its run, and a person's once a run ended with nothing to apply.
 *
 * `since` is when the item entered what holds it, from times a look does not rewrite: when it was asked, when its job
 * started or was queued, when the gate decided, when its pull request was found or last pushed, when it ended. So the
 * longest waiting comes first and "how long in the lane" grows.
 *
 * The lanes' readers (`readWorkLanes`) ask this only of the items the looks follow and of those a job or a question names.
 * An item whose looks stopped or that is past their bounds is not among them, so with nothing live on it it is on no lane;
 * `look` is judged here all the same, for facts read in the moment between.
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
	if (live.held === true) return { lane: "line", since: at(live.heldSince), until: at(live.heldUntil) };
	if (facts?.folder) return folderLane(facts.folder, now);
	// Before the follow-ups: one the setup refused leaves its state behind until a look comes, and the next meets the same.
	if (refusedBySetup(facts)) return { lane: "you", since: at(facts.lastRunAt) };
	// A gate that left it for its failed checks waits with the follow-up that goes back to the job for them.
	// Only while the looks go on: it is a look that sends what it holds, so for an item no look comes to any more nothing is
	// on its way.
	// Or that a person asked for once more: the next look sends it, or says why not and drops the ask. It waits since they did.
	const asked = at(facts?.followUp?.asked);
	const goesBack = (facts?.followUp?.word === "held" || asked !== null) && facts.look !== "stopped" && facts.look !== "capped";
	// Issue #1310: so does one it left for a review's rejection, while that rejection's findings go back to the job.
	const backFor = (reason) => goesBack && (reason === "checks-failed" || (reason === "review-rejected" && facts.followUp?.cause === "review"));
	// How a person ended the task (issue #1568) stands over what is still wrong with its pull request: that is what they decided on.
	const end = facts?.followUp?.word === "stopped" ? facts.followUp.end ?? null : null;
	if (open && end?.choice === "merge" && pr.draft !== true && facts.mergeable !== "conflict") return { lane: "merge", since: at(end.at) ?? pushed };
	if (open && end?.choice === "close" && end.refused === undefined) return { lane: "line", since: at(end.at) ?? pushed };
	// Issue #1573: nor is one its review rejected for a test the pipeline can run, and nothing else. That is pi's to add, whether or not
	// a round can go back for it now: it waits in line or in review, and Needs you says how many do. Once its rounds ended, a person says how it ends.
	const lacksTest = gate?.reason === "review-rejected" && waitsForTest(facts);
	if (open && gate?.mode === "merge" && gate.outcome === "left" && !backFor(gate.reason) && !lacksTest) return { lane: "you", since: at(gate.at) ?? pushed };
	if (open && isRed(facts)) return goesBack ? { lane: "line", since: asked ?? pushed } : { lane: "you", since: pushed };
	// Issue #1310: a review's rejection that goes back to its job waits in line with it; one whose follow-ups stopped (the same
	// findings twice) is a person's. Any other rejection stands in review, where the card says it.
	if (open && facts?.followUp?.cause === "review" && (goesBack || facts.followUp.word === "stopped")) return goesBack ? { lane: "line", since: asked ?? pushed } : { lane: "you", since: pushed };
	// A draft is never ready to merge, whatever its checks, its review or the gate say: no forge merges one as it is, and a
	// job may keep its pull request a draft until its work is done, so an approval of its head is not the last word. It
	// waits in review (issue #1520). The gate itself never decides `would-merge` or `waiting` on a draft; its word meets
	// one only when the pull request went back to draft after the decision.
	const undrafted = open && pr.draft !== true;
	if (undrafted && GATE_READY.has(gate?.outcome)) return { lane: "merge", since: at(gate.at) ?? pushed };
	if (undrafted && facts.checks?.state === "passed" && facts.review === "approved") return { lane: "merge", since: pushed };
	if (open) return { lane: "review", since: pushed };
	const ended = endedOf(facts);
	if (ended !== null && now - ended.at < WORK_DONE_MS) return { lane: "done", since: ended.at };
	return null;
}

/**
 * When a task ended and how, `{ at, how }` with `how` `merged` or `closed`, or null for one that did not: its pull request merged or closed, or its issue
 * closed with none; one pi-dispatch keeps itself, closed. What the lane Done shows for a day, and what `needs:done` (issue #1724) waits for.
 */
export function endedOf(facts) {
	const at = (v, how) => (Number.isSafeInteger(v) ? { at: v, how } : null);
	if (facts?.folder) return facts.folder.state === "closed" ? at(facts.folder.closed?.at, "closed") : null;
	const pr = facts?.pr ?? null;
	if (pr !== null) return pr.state === "open" ? null : at(pr.closedAt, pr.state === "merged" ? "merged" : "closed");
	return facts?.itemState === "closed" ? at(facts.closedAt, "closed") : null;
}

/**
 * Whether an item's open pull request waits for a test the pipeline can run, and for nothing else its review found (issue #1573): the
 * newest review of it as it stands rejected it, and every finding is such a test, with none that only a person can do beside them.
 */
export function waitsForTest(facts) {
	const pr = facts?.pr ?? null;
	const v = facts?.verdict ?? null;
	if (pr === null || pr.state !== "open" || v === null || v.verdict !== "reject" || (v.pr !== null && v.pr !== undefined && v.pr !== pr.number)) return false;
	if (Number.isSafeInteger(pr.movedAt) && Number.isSafeInteger(v.at) && v.at < pr.movedAt) return false;
	return Number.isSafeInteger(v.count) && v.count > 0 && v.missing === v.count && !(v.yours > 0);
}

/** Where a task pi-dispatch keeps itself stands by its own facts, once nothing asks, runs or waits on it. */
function folderLane({ state, since, closed }, now) {
	const at = Number.isSafeInteger(since) ? since : null;
	if (state === "closed") return closed !== null && now - closed.at < WORK_DONE_MS ? { lane: "done", since: closed.at } : null;
	// A run in line or at work that no queue shows yet, or any more: the machine that has it says how it ends.
	// Issue #1474: and so is one whose question nobody is asked any more: answered a moment ago, its machine goes on with it.
	if (state === "asked" || state === "queued" || state === "question") return { lane: "line", since: at };
	return { lane: state === "change" ? "review" : "you", since: at };
}

/** Whether an item's open pull request is one nobody can merge as it is: its checks failed, or it conflicts. */
const isRed = (facts) => facts?.checks?.state === "failed" || facts?.mergeable === "conflict";

/**
 * Whether the item's last run was refused for its setup and the item waits for that: the run is over, the item is not closed,
 * and it has no open pull request, or a red one. A pull request whose checks run or passed says where the task is by itself;
 * a red one waits for the very run the setup refused, a follow-up or one a person asked for; and one that merged or closed
 * since the refusal ended the work, the issue open or not. `model-not-allowed` is also how the runner stops a run at a call,
 * which did start: only where the record says no container ran. Facts an older worker wrote name no last run, and read as no.
 */
export function refusedBySetup(facts) {
	const last = facts?.last ?? null;
	if (last === null || last.final !== true || !SETUP_REASONS.includes(last.reason)) return false;
	if (last.outcome !== (SETUP_FAILED_REASONS.includes(last.reason) ? "failed" : "policy")) return false;
	if (last.reason === "model-not-allowed" && last.ran !== false) return false;
	if (facts.itemState === "closed") return false;
	if (facts.pr?.state === "open") return isRed(facts);
	return !(Number.isSafeInteger(facts.pr?.closedAt) && facts.pr.closedAt >= (facts.lastRunAt ?? 0));
}
