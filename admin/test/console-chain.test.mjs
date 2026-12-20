import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAIN_BUILD_CAUSES, sumChain } from "../src/chain-view.mjs";

// An automation's chain, counted (issue #1310, WorkAutomation's `p-wa1-chain`): what passed each stage over 30 days, what went to a
// person there and what was paid, from the work records of the items its runs worked on. Counts and money, no words.

const NOW = Date.UTC(2026, 11, 20, 12);
const DAY = 86_400_000;
const run = (cause, more = {}) => ({ runId: `r-${cause}-${Math.random().toString(36).slice(2, 8)}`, triggerIndex: 1, cause, outcome: "completed", reason: null, endedAt: NOW - DAY, settledMicros: 1_000_000, final: true, ...more });

test("each stage counted from the items' records, for this automation alone and within 30 days", () => {
  const records = [
    // Built, passed its checks first time, reviewed by the grant, merged.
    { runs: [run("start"), run("review", { settledMicros: 300_000 })], pr: { number: 5, state: "merged", closedAt: NOW - DAY }, checks: { state: "passed" }, followUps: { sent: [] } },
    // Built, went red, one follow-up sent for its checks, then green: it did not pass first time.
    { runs: [run("drive"), run("follow-up", { settledMicros: 500_000 })], pr: { number: 6, state: "open" }, checks: { state: "passed" }, followUps: { sent: [{ cause: "checks", jobId: "f1", at: NOW - DAY, pr: 6 }] } },
    // Asked a person, and another automation's run, and one older than 30 days: neither counts here.
    { runs: [run("start", { reason: "awaiting-input" }), run("start", { triggerIndex: 2 }), run("start", { endedAt: NOW - 31 * DAY })], pr: null },
  ];
  const c = sumChain(records, { index: 1, now: NOW });
  assert.deepEqual(c.build, { started: 3, asked: 1, paidMicros: 3_000_000 });
  assert.deepEqual(c.checks, { prs: 2, passedFirst: 1 });
  assert.deepEqual(c.review, { reviewed: 1, paidMicros: 300_000 });
  assert.equal(c.repair.paidMicros, 500_000);
  assert.deepEqual(c.land, { merged: 1 });
  assert.deepEqual(CHAIN_BUILD_CAUSES, ["start", "drive", "answer", "expiry", "comment"]);
});
