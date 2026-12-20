import assert from "node:assert/strict";
import { test } from "node:test";
import { chainBuildOf, sumChain } from "../src/chain-view.mjs";
import { chainProjectOf, plansWithin } from "../src/goal-view.mjs";

// An automation's chain, counted (issue #1310, WorkAutomation's `p-wa1-chain`): what passed each stage over 30 days, what went to a
// person there and what was paid. Build from the automation's own runs (its history), the rest from the work records of the items
// those runs worked on, as the worker writes them (`mergeWorkRun`: ms times, `settledMicros`, a cause, and no trigger on a merge
// review), and Plan from the plans of the project whose goals it works on.

const NOW = Date.UTC(2026, 11, 20, 12);
const DAY = 86_400_000;
/** A work record's run, as `workRunOf` keeps it. */
const run = (cause, more = {}) => ({ runId: `gh-${cause}-${Math.random().toString(36).slice(2, 8)}`, flow: "fix", triggerIndex: 1, outcome: "completed", reason: null, ran: true, cause, endedAt: NOW - DAY, settledMicros: 1_000_000, attempts: ["1"], final: true, ...more });

test("Checks, Review, Repair and Land from the items' records: a merge review names no trigger and is this automation's by its item", () => {
  const records = [
    // Built, passed its checks first time, reviewed by the grant's second agent (a job of no trigger), merged.
    { item: "github:acme/web#5", runs: [run("start"), run("review", { triggerIndex: null, flow: "review", settledMicros: 300_000 })], pr: { number: 15, state: "merged", closedAt: NOW - DAY }, checks: { state: "passed" }, followUps: { sent: [] } },
    // Built, went red, one follow-up sent for its checks, then green: not passed first time.
    { item: "github:acme/web#6", runs: [run("drive"), run("follow-up", { settledMicros: 500_000 })], pr: { number: 16, state: "open", closedAt: null }, checks: { state: "passed" }, followUps: { sent: [{ cause: "checks", jobId: "f1", at: NOW - DAY, pr: 16 }] } },
    // Another automation's item, reviewed too: none of it is this one's; and one older than 30 days.
    { item: "github:acme/web#7", runs: [run("start", { triggerIndex: 2 }), run("review", { triggerIndex: null })], pr: { number: 17, state: "merged", closedAt: NOW - DAY }, checks: { state: "passed" } },
    { item: "github:acme/web#8", runs: [run("start", { endedAt: NOW - 31 * DAY })], pr: { number: 18, state: "merged", closedAt: NOW - 31 * DAY } },
  ];
  const c = sumChain(records, { index: 1, now: NOW });
  assert.deepEqual(c.checks, { prs: 2, passedFirst: 1 });
  assert.deepEqual(c.review, { reviewed: 1, rejected: 0, toPerson: 0, paidMicros: 300_000 }, "a record from before the verdicts counts its review runs");
  assert.equal(c.repair.paidMicros, 500_000);
  assert.deepEqual(c.land, { merged: 1 });
});

test("issue #1310: Review counts the verdicts on its items' records, what they rejected, and the same findings twice that came to a person", () => {
  const verdict = (verdict, at = NOW - DAY, more = {}) => ({ head: "c".repeat(40), pr: 15, of: "gh-1", runId: "r", verdict, reason: null, count: 2, at, by: "automation", ...more });
  const records = [
    // Reviewed twice: rejected, sent back, rejected again with the same findings, so its follow-ups stopped for a person.
    { item: "github:acme/web#5", runs: [run("start"), run("review", { triggerIndex: null, settledMicros: 90_000 }), run("follow-up"), run("review", { triggerIndex: null, settledMicros: 80_000 })], pr: { number: 15, state: "open" }, checks: { state: "passed" }, verdicts: [verdict("reject"), verdict("reject", NOW - DAY / 2, { head: "d".repeat(40) })], followUps: { sent: [{ cause: "review", jobId: "f1", at: NOW - DAY, pr: 15 }], state: { word: "stopped", why: "follow-up-repeat", cause: "review", at: NOW - DAY / 2 } } },
    // Approved; one never came back, which is no review; and one older than 30 days.
    { item: "github:acme/web#6", runs: [run("start"), run("review", { triggerIndex: null, settledMicros: 70_000 })], pr: { number: 16, state: "open" }, checks: { state: "passed" }, verdicts: [verdict("approve"), verdict(null, NOW - DAY, { reason: "timed-out" }), verdict("approve", NOW - 31 * DAY)] },
  ];
  const c = sumChain(records, { index: 1, now: NOW });
  assert.deepEqual(c.review, { reviewed: 3, rejected: 2, toPerson: 1, paidMicros: 240_000 });
});

test("Build from the automation's own runs: a schedule's, which make no work record, count, and a follow-up is Repair's", () => {
  // Run records as the history keeps them: a cron run on a folder, one that asked a person, a follow-up, and one older than 30 days.
  const at = (ms) => new Date(ms).toISOString();
  const history = [
    { jobId: "repeat:nightly:1", kind: "local", target: "/srv/site", outcome: "completed", reason: null, startedAt: at(NOW - DAY), endedAt: at(NOW - DAY + 60_000), tokens: { cost: 0.4 } },
    { jobId: "gh-2", kind: "github", target: "acme/web#9", outcome: "completed", reason: "awaiting-input", startedAt: at(NOW - 2 * DAY), endedAt: at(NOW - 2 * DAY + 60_000), tokens: { cost: 0.6 } },
    { jobId: "gh-3", kind: "github", target: "acme/web#9", followUp: { cause: "checks" }, outcome: "completed", reason: null, startedAt: at(NOW - DAY), endedAt: at(NOW - DAY) },
    { jobId: "gh-4", kind: "github", target: "acme/web#10", outcome: "completed", reason: null, startedAt: at(NOW - 40 * DAY), endedAt: at(NOW - 40 * DAY) },
  ];
  assert.deepEqual(chainBuildOf(history, { now: NOW, costOf: (r) => ({ usd: r.tokens?.cost ?? 0 }) }), { started: 2, asked: 1, paidMicros: 1_000_000 });
});

test("Plan: the plans of the project whose goals the automation works on, over 30 days", () => {
  const entries = [{ on: { type: "cron", id: "roadmap-web", pattern: "0 6 * * *" }, run: { kind: "local", folder: "/srv", flow: "roadmap", roadmap: { project: "web" } } }, { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", roadmapDrive: { project: "web" } } }];
  const projects = [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep" } }, { id: "docs", members: ["github:acme/docs"] }];
  assert.equal(chainProjectOf({ projects, entries, index: 1 }), "web");
  assert.equal(chainProjectOf({ projects, entries, index: 0 }), null, "the schedule that keeps the roadmap works on no goal's issues");
  const iso = (ms) => new Date(ms).toISOString();
  const plans = [{ state: "open", at: iso(NOW - 40 * DAY) }, { state: "done", at: iso(NOW - 40 * DAY), endedAt: iso(NOW - 31 * DAY) }, { state: "closed", at: iso(NOW - 3 * DAY), endedAt: iso(NOW - DAY) }, { state: "expired", at: iso(NOW - DAY) }];
  assert.deepEqual(plansWithin(plans, NOW).map((p) => p.state), ["open", "closed"]);
});

test("on the page: Build says not known where the history was not read, and at least where the window of runs is not whole", async () => {
  const { drawAutomation } = await import("./helpers/automation-page-goldens.mjs");
  const build = (page) => /<b>Build<\/b>.*?<\/li>/s.exec(page.slice(page.indexOf('id="p-wa1-chain"')))?.[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") ?? "";
  assert.match(build(await drawAutomation()), /3 started/);
  assert.match(build(await drawAutomation({ state: { history: false } })), /not known now/);
  assert.doesNotMatch(build(await drawAutomation({ state: { history: false } })), /started/);
});
