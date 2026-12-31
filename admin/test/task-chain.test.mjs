import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAIN_STEPS, cameBackText, taskChain, wentWrongText } from "../src/task-chain.mjs";

// Issue #1568 (the WorkChain card): where a task is, in five steps. Every case of the card's own table, and what else a record can hold.

const OPEN = { number: 529, state: "open", head: "c".repeat(40), ours: true, draft: false };
const PASSED = { state: "passed", passed: 9, failed: 0, pending: 0 };
const FAILED = { state: "failed", passed: 7, failed: 2, pending: 0 };
const GITHUB = { forge: "GitHub" };
const round = (cause, found, n, over = {}) => ({ cause, found, n, of: 3, ahead: false, ...over });
const had = (...causes) => causes.map((cause) => ({ cause, n: 1 }));
/** A case as one line a step, `state: text`, with what it adds to it. */
const said = (t) => taskChain({ ...GITHUB, ...t }).map(({ state, text, since, when }) => `${state}: ${text}${since ? `, since ${since}` : ""}${when ? `, at ${when}` : ""}`.trim().replace(/:$/, ""));

const CASES = {
  // The card's `p-wtc-states`, row by row.
  "pi builds it": [{ lane: "work", working: "step 3 of 5", runs: 0 }, ["now: step 3 of 5", "later", "later", "later", "later: yours, on GitHub"]],
  "pi builds it and says no step": [{ lane: "work", since: 7 }, ["now: at work, since 7", "later", "later", "later", "later: yours, on GitHub"]],
  "pi has a question": [{ lane: "you", ask: { kind: "question", n: 3 } }, ["you: 3 questions", "later", "later", "later", "later: yours, on GitHub"]],
  "a test failed": [{ lane: "work", pr: OPEN, checks: FAILED, round: round("checks", 2, 1), rounds: had("checks"), working: "step 1 of 5" }, ["now: round 1 of 3", "back: 2 of 9 failed", "later", "later", "later: yours, on GitHub"]],
  "the reviewer found something": [{ lane: "work", pr: OPEN, checks: PASSED, verdict: { verdict: "reject", count: 1 }, round: round("review", 1, 2), rounds: had("checks", "review") }, ["now: round 2 of 3", "done: 9 of 9 passed", "back: 1 thing", "later", "later: yours, on GitHub"]],
  "it waits in line": [{ lane: "line", queued: true, since: 6, pr: OPEN, checks: FAILED, round: round("checks", 2, 1), rounds: had("checks") }, ["now: in line, since 6", "back: 2 of 9 failed", "later", "later", "later: yours, on GitHub"]],
  "the rounds are used": [{ lane: "you", need: "task-end", pr: OPEN, checks: PASSED, verdict: { verdict: "reject", count: 3 }, rounds: had("checks", "review", "review"), reviews: true }, ["done: 4 times", "done: 9 of 9 passed", "back: 3 things", "you: how should it end?", "later: yours, on GitHub"]],
  "no tests and no review": [{ lane: "review", pr: OPEN, checks: { state: "none" }, reviews: false }, ["done: once", "skip: no checks here", "skip: not switched on", "skip: nothing to decide", "you: yours, on GitHub"]],
  merged: [{ lane: "done", pr: { ...OPEN, state: "merged", closedAt: 16 }, checks: PASSED, verdict: { verdict: "approve", count: null }, rounds: had("review") }, ["done: twice", "done: 9 of 9 passed", "done: approved", "skip: nothing to decide", "done: merged, at 16"]],
  "closed without a merge": [{ lane: "done", pr: { ...OPEN, state: "closed" }, checks: PASSED, verdict: { verdict: "reject", count: 3 }, rounds: had("checks", "review", "review"), end: { choice: "close" } }, ["done: 4 times", "done: 9 of 9 passed", "back: 3 things", "done: close it", "skip: not merged"]],
  // The card's `p-wkc-done` and `p-wtc-yours`.
  "a second agent reads it": [{ lane: "review", pr: OPEN, checks: PASSED, reviews: true, reviewing: { running: true, since: 3 }, rounds: had("review") }, ["done: twice", "done: 9 of 9 passed", "now: reads the change, since 3", "skip: nothing to decide", "later: yours, on GitHub"]],
  "a protected file": [{ lane: "you", need: "merge-left", gate: { mode: "merge", outcome: "left", reason: "floor" }, grant: true, pr: OPEN, checks: PASSED, verdict: { verdict: "approve", count: 0 } }, ["done: once", "done: 9 of 9 passed", "done: found nothing", "you: a protected file", "later: by its merge grant"]],
  // A question stands at the step it came from; a gate is a person's to decide.
  "an approval": [{ lane: "you", ask: { kind: "approval", n: 1 } }, ["done: once", "later", "later", "you: an approval", "later: yours, on GitHub"]],
  "a To do": [{ lane: "you", ask: { kind: "todo", n: 1 } }, ["you: a To do", "later", "later", "later", "later: yours, on GitHub"]],
  "a test only a person can do": [{ lane: "you", ask: { kind: "review", n: 1 }, pr: OPEN, checks: PASSED, verdict: { verdict: "reject", count: 0, yours: 1, asked: true } }, ["done: once", "done: 9 of 9 passed", "you: a test for a person", "skip: nothing to decide", "later: yours, on GitHub"]],
  "a To do held until a day": [{ lane: "line", held: "pi", queued: false }, ["now: waits for a day", "later", "later", "later", "later: yours, on GitHub"]],
  "a review's test held until a day": [{ lane: "line", held: "review", queued: false, pr: OPEN, checks: PASSED, verdict: { verdict: "reject", count: 0, yours: 1 } }, ["done: once", "done: 9 of 9 passed", "now: waits for a day", "skip: nothing to decide", "later: yours, on GitHub"]],
  "approved, with a person's test still open": [{ lane: "you", need: "merge-left", gate: { mode: "merge", outcome: "left", reason: "test-open" }, grant: true, pr: OPEN, checks: PASSED, verdict: { verdict: "approve", count: 0, yours: 1 } }, ["done: once", "done: 9 of 9 passed", "done: a test for a person", "you: a test for a person", "later: by its merge grant"]],
  "a question while its checks failed and it conflicts": [{ lane: "you", ask: { kind: "question", n: 1 }, pr: OPEN, checks: FAILED, mergeable: "conflict" }, ["you: 1 question", "back: 2 of 9 failed", "later", "later", "back: does not merge"]],
  // On its way round, and what a person said of it.
  "it goes back at the next look": [{ lane: "line", queued: false, pr: OPEN, checks: FAILED, round: round("checks", 2, 1, { ahead: true }) }, ["now: round 1 of 3", "back: 2 of 9 failed", "later", "later", "later: yours, on GitHub"]],
  "a conflict goes back": [{ lane: "work", pr: OPEN, checks: PASSED, mergeable: "conflict", round: round("conflict", null, 1), rounds: had("conflict") }, ["now: round 1 of 3", "later", "later", "later", "back: does not merge"]],
  "a comment's run on what was approved": [{ lane: "work", pr: OPEN, checks: PASSED, verdict: { verdict: "approve", count: 0 }, forgeReview: "approved", working: "step 1 of 2" }, ["now: step 1 of 2", "later", "later", "later", "later: yours, on GitHub"]],
  "being closed": [{ lane: "line", queued: false, end: { choice: "close" }, pr: OPEN, checks: PASSED, verdict: { verdict: "reject", count: 3 } }, ["done: once", "done: 9 of 9 passed", "back: 3 things", "now: being closed", "skip: not merged"]],
  "to merge as it is": [{ lane: "merge", end: { choice: "merge" }, pr: OPEN, checks: PASSED, verdict: { verdict: "reject", count: 3 } }, ["done: once", "done: 9 of 9 passed", "back: 3 things", "done: merge it as it is", "you: yours, on GitHub"]],
  "its last round left something": [{ lane: "you", need: "task-ended", pr: OPEN, checks: FAILED }, ["done: once", "back: 2 of 9 failed", "later: not known", "you: yours to finish", "later: yours, on GitHub"]],
  "it could not start": [{ lane: "you", need: "setup", runs: 1 }, ["you: could not start", "later", "later", "later", "later: yours, on GitHub"]],
  "a red one nothing goes back for": [{ lane: "you", need: "checks-failed", pr: OPEN, checks: FAILED, reviews: true }, ["done: once", "back: 2 of 9 failed", "later", "you: a failed check", "later: yours, on GitHub"]],
  "a gate that left it for another reason": [{ lane: "you", need: "merge-left", gate: { mode: "merge", outcome: "left", reason: "constructor" }, pr: OPEN, checks: PASSED, reviews: false }, ["done: once", "done: 9 of 9 passed", "skip: not switched on", "you: its merge", "later: yours, on GitHub"]],
  // In review.
  "its checks run": [{ lane: "review", pr: OPEN, checks: { state: "pending", passed: 4, failed: 0, pending: 5 }, reviews: true }, ["done: once", "now: 4 of 9 done", "later", "later", "later: yours, on GitHub"]],
  "nobody looked yet": [{ lane: "review", pr: OPEN, checks: null, reviews: true }, ["done: once", "now: not looked at yet", "later", "later", "later: yours, on GitHub"]],
  "its review is next": [{ lane: "review", pr: OPEN, checks: PASSED, reviews: true }, ["done: once", "done: 9 of 9 passed", "now: is next", "skip: nothing to decide", "later: yours, on GitHub"]],
  "its review is in line": [{ lane: "review", pr: OPEN, checks: PASSED, reviews: true, reviewing: { running: false, since: 2 } }, ["done: once", "done: 9 of 9 passed", "now: in line, since 2", "skip: nothing to decide", "later: yours, on GitHub"]],
  "a rejection that goes nowhere": [{ lane: "review", pr: OPEN, checks: PASSED, reviews: true, verdict: { verdict: "reject", count: 1, missing: 1 } }, ["done: once", "done: 9 of 9 passed", "back: 1 thing", "skip: nothing to decide", "you: yours, on GitHub"]],
  "a review that did not come back": [{ lane: "review", pr: OPEN, checks: PASSED, reviews: true, verdict: { verdict: null, reason: "timed-out" } }, ["done: once", "done: 9 of 9 passed", "skip: none came back", "skip: nothing to decide", "you: yours, on GitHub"]],
  "a person asked for changes": [{ lane: "review", pr: OPEN, checks: PASSED, reviews: false, forgeReview: "changes-requested" }, ["done: once", "done: 9 of 9 passed", "back: changes requested", "skip: nothing to decide", "you: yours, on GitHub"]],
  "a draft": [{ lane: "review", pr: { ...OPEN, draft: true }, checks: PASSED, reviews: false }, ["done: once", "done: 9 of 9 passed", "skip: not switched on", "skip: nothing to decide", "you: a draft"]],
  "a forge whose checks are not read": [{ lane: "review", pr: OPEN, measured: false, checks: null, reviews: null }, ["done: once", "later: not known", "later: not known", "skip: nothing to decide", "you: yours, on GitHub"]],
  // Ready, and over.
  "its grant merges it": [{ lane: "merge", grant: true, gate: { mode: "merge", outcome: "waiting" }, pr: OPEN, checks: PASSED, verdict: { verdict: "approve", count: 2 } }, ["done: once", "done: 9 of 9 passed", "done: noted 2 things", "skip: nothing to decide", "now: by its merge grant"]],
  "its grant merged it": [{ lane: "done", grant: true, granted: true, gate: { mode: "merge", outcome: "merged" }, pr: { ...OPEN, state: "merged", closedAt: 9 }, checks: PASSED }, ["done: once", "done: 9 of 9 passed", "skip: not reviewed", "skip: nothing to decide", "done: by its merge grant, at 9"]],
  "its grant merged an earlier one": [{ lane: "done", grant: true, gate: { mode: "merge", outcome: "merged" }, pr: { ...OPEN, state: "merged", closedAt: 9 }, checks: PASSED }, ["done: once", "done: 9 of 9 passed", "skip: not reviewed", "skip: nothing to decide", "done: merged, at 9"]],
  "ended with no pull request": [{ lane: null, runs: 1 }, ["done: once", "skip: no pull request", "skip: no pull request", "skip: nothing to decide", "skip: no pull request"]],
  "a viewer": [{ lane: "you", need: "task-ended", viewer: true, pr: OPEN, checks: PASSED, reviews: false }, ["done: once", "done: 9 of 9 passed", "skip: not switched on", "you: a person's to finish", "later: a person's, on GitHub"]],
};

test("where a task is, for every case of the card's table and what else its record can hold", () => {
  for (const [what, [t, want]] of Object.entries(CASES)) assert.deepEqual(said(t), want, what);
});

test("at most one step is where it stands, the five stand in their order, and one that is not known is never said as passed", () => {
  const lanes = ["line", "work", "you", "review", "merge", "done", null];
  const checks = [null, PASSED, FAILED, { state: "none" }, { state: "pending" }, { state: "unreadable" }];
  const needs = ["setup", "task-end", "task-ended", "merge-left", "follow-ups-stopped", "checks-failed", "conflict", "one of a later release", null];
  for (const lane of lanes) for (const c of checks) for (const need of lane === "you" ? needs : [null]) for (const pr of [null, OPEN]) for (const measured of [true, false]) {
    const steps = taskChain({ ...GITHUB, lane, need, checks: c, pr, measured });
    assert.deepEqual(steps.map((s) => s.step), CHAIN_STEPS);
    assert.equal(steps.filter((s) => s.state === "now" || s.state === "you").length, lane === "done" || lane === null ? 0 : 1, `${lane} ${need} ${c?.state}`);
    if (steps[1].state === "done") assert.equal(c?.state, "passed");
    if (!measured) assert.notEqual(steps[1].state, "done");
  }
});

test("why it came back: how often, the newest reason and its round, and one that is about to go before the ones it had", () => {
  assert.equal(cameBackText({}), null, "it never did");
  assert.deepEqual(cameBackText({ rounds: [{ cause: "review", n: 3 }], of: 3 }), { lead: "It came back once.", text: "The reviewer found 3 things, and pi went back for them in round 1 of 3." });
  assert.deepEqual(cameBackText({ rounds: [{ cause: "review", n: 3 }, { cause: "checks", n: 1 }], round: round("checks", 1, 2) }), { lead: "It came back twice.", text: "1 check failed, and pi went back for it in round 2 of 3." });
  assert.deepEqual(cameBackText({ rounds: [{ cause: "conflict", n: null }] }), { lead: "It came back once.", text: "The pull request did not merge, and pi went back for it in round 1." });
  assert.deepEqual(cameBackText({ rounds: [{ cause: "checks", n: 1 }, { cause: "review", n: 2, end: "last" }], of: 3 }), { lead: "It came back twice.", text: "The reviewer found 2 things, and a person gave it one last round." });
  assert.deepEqual(cameBackText({ round: round("checks", 2, 1, { ahead: true }) }), { lead: "It goes back to pi.", text: "2 checks failed, for round 1 of 3." });
  assert.deepEqual(cameBackText({ rounds: [{ cause: "checks", n: 2 }], round: round("review", null, 2, { ahead: true }) }), { lead: "It goes back to pi for the second time.", text: "The reviewer said no, for round 2 of 3." });
  assert.match(cameBackText({ rounds: had("checks", "checks", "checks", "checks"), of: 3 }).text, /in round 4\.$/, "one a person asked for past the rounds is never one of three");
  assert.equal(wentWrongText({ cause: "checks", n: null }), "A check failed");
});

test("a sixth step only where main is tested after a merge, and it is where the task stands only when nothing else is (issue #1581)", () => {
  const done = { lane: "done", pr: { ...OPEN, state: "merged", closedAt: 9 }, checks: PASSED };
  assert.equal(taskChain({ ...GITHUB, ...done }).length, 5);
  const last = (t) => { const s = taskChain({ ...GITHUB, ...t }); assert.equal(s.length, 6); return [s[5].step, s[5].state, s[5].text]; };
  assert.deepEqual(last({ ...done, main: { state: "now", text: "being tested" } }), ["main", "now", "being tested"]);
  assert.deepEqual(last({ ...done, main: { state: "back", text: "web#549 fixes it" } }), ["main", "back", "web#549 fixes it"]);
  assert.deepEqual(last({ lane: "review", pr: OPEN, checks: PASSED, main: { state: "now", text: "is next" } }), ["main", "later", ""], "its follow-up goes on, and it stands there");
});
