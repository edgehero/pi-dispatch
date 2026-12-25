// What the Outcomes page draws, over the worker's one report (issue #1308, REQ-RUN-OUTCOMES): which runs stand behind a number, when a
// count is a floor and when a zero is not known, what each role gets, and each state that has no number at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { OUTCOME_KINDS } from "@edgehero/pi-dispatch/outcome-record";
import { makeOutcomeService } from "../src/outcome-view.mjs";
import { OUTCOME_ROWS, OUTCOME_SHOWS, OUTCOME_SPLITS, leftNoChange, outcomeCount, outcomesView } from "../src/outcomes-view.mjs";
import { outcomeChangeText, outcomeFirstPassText, outcomeReviewText, notFollowedText, pullText } from "../src/console/outcome-words.mjs";
import { countText, outcomeNumbers } from "../src/console/panels/outcome-parts.mjs";
import { OUTCOME_NAMES, fewWorld, missedWorld, outcomeReport, outcomeWorld } from "./helpers/outcome-goldens.mjs";
import { endedOutcome } from "./helpers/run-ended-goldens.mjs";

const viewOf = (query = {}, over = {}, options = {}) => outcomesView(outcomeReport(over.world ?? outcomeWorld(), { days: query.days ?? 7, ...options }), { query, role: over.role ?? "operator", names: OUTCOME_NAMES });
const numbers = (o) => Object.fromEntries(outcomeNumbers(o.totals, o).map((x) => [x.title, x]));

test("#1308 the runs a number lists are the runs that make it: each count agrees with its own list, over every window", () => {
  for (const days of [7, 30, 90]) {
    const { totals } = viewOf({ days });
    const on = (show) => viewOf({ days, show }).list;
    for (const [show, count] of [["pulls", totals.pullRequests], ["merged", totals.merged], ["closed", totals.closedUnmerged], ["open", totals.open], ["first-pass", totals.firstPass], ["no-touch", totals.mergedNoTouch], ["reverted", totals.reverted], ["checks-failed", totals.checksFailed], ["stable", totals.stable], ["no-cost", totals.costUnknown]]) {
      assert.equal(on(show).pulls, count, `${days} days: ${show}`);
      assert.equal(on(show).show, show);
    }
    assert.equal(on("no-change").runs, totals.noChange, `${days} days: no change counts runs`);
    assert.equal(viewOf({ days }).list.runs, totals.runs);
  }
  assert.deepEqual(Object.keys(OUTCOME_SHOWS).length, 11, "a number that is added is added above");
  assert.equal(viewOf({ show: "constructor" }).list.show, null, "a name of the language is no number");
});

test("#1308 a merge whose touches are not known is behind no number of those with none", () => {
  const report = outcomeReport(outcomeWorld(), { days: 7 }), of = () => outcomesView(report, { query: { show: "no-touch" }, role: "operator" }).list;
  const pull = report.pulls.find((p) => p.delivery === "merged" && p.touched === false), was = of();
  pull.touched = null;
  const now = of();
  assert.deepEqual([now.pulls, now.runs], [was.pulls - 1, was.runs - pull.runs.length]);
  assert.ok(now.rows.every((r) => !pull.runs.includes(r.runId)));
});

test("#1308 the list is newest first, 25 a page, and a page past its end is its last", () => {
  const first = viewOf().list, ends = first.rows.map((r) => r.endedAt);
  assert.deepEqual(ends, [...ends].sort((a, b) => b - a));
  assert.deepEqual([first.rows.length, first.part, first.parts, first.runs], [OUTCOME_ROWS, 1, 2, 30]);
  const second = viewOf({ part: 2 }).list;
  assert.deepEqual([second.rows.length, second.part], [5, 2]);
  assert.equal(new Set([...first.rows, ...second.rows].map((r) => r.runId)).size, 30, "no run twice, none left out");
  assert.equal(viewOf({ part: 99 }).list.part, 2);
});

test("#1308 a count nobody can vouch for is at least what it says, and its zero is not known", () => {
  assert.deepEqual([outcomeCount(3, true), outcomeCount(0, true), outcomeCount(0, false)], [{ n: 3, atLeast: true }, { n: null, atLeast: false }, { n: 0, atLeast: false }]);
  assert.deepEqual([countText(3, true), countText(0, true), countText(0, false), countText(3, false)], ["≥3", "not known", "0", "3"]);
  assert.equal(viewOf().short, false, "a followed deployment's numbers are whole");
  // A window the records do not reach back to is whole from there on: no count of it is short.
  const cut = viewOf({ days: 30 }, {}, { fromMs: NOW - 12 * 86_400_000 });
  assert.deepEqual([cut.short, cut.coverage.cut], [false, true]);
  for (const reason of ["run-history-partial", "run-history-unavailable", "outcomes-index-lost", "outcomes-missing", "outcomes-trimmed", "outcomes-newer", "a-reason-to-come"]) assert.equal(viewOf({}, {}, { reasons: [reason] }).short, true, reason);
  // Runs nobody followed.
  const missed = viewOf({}, { world: missedWorld() }), said = numbers(missed);
  assert.equal(missed.short, true);
  assert.match(said.Merged.value, /^≥\d+$/);
  const few = numbers(viewOf({}, { world: fewWorld() }));
  for (const title of ["Merged", "First pass", "Time to merge", "Paid, each merged", "On plans, each merged", "Merged with no touch", "Completed, no change", "Reverted", "Checks failed after", "Stable"]) assert.equal(few[title].value, "not known", title);
  // Where every run was followed and nothing merged, that is what it says, and no zero stands for a share.
  const none = numbers(viewOf({}, { world: outcomeWorld({ rows: [["web", 1, { delivery: "open" }]] }) }));
  assert.deepEqual([none.Merged.value, none["Merge share"].value, none["First pass"].value, none["Paid, each merged"].value, none.Reverted.value], ["0", "none decided", "none merged", "none merged", "none merged"]);
});

test("#1308 what is not known of a merge is said beside its number, and takes the zero away", () => {
  const one = (over) => numbers(viewOf({}, { world: outcomeWorld({ rows: [["web", 1, { delivery: "merged", firstPass: true, checks: { passed: 9, failed: 0 }, review: "approve", after: "watching", usd: 0.4, ...over }]] }) }));
  const known = one({});
  assert.deepEqual([known.Reverted.value, known.Reverted.under, known["Paid, each merged"].value, known["Paid, each merged"].under], ["0", "of 1 merged", "$0.40", "every run on it"]);
  const after = one({ after: "unknown" });
  assert.deepEqual([after.Reverted.value, after["Checks failed after"].value, after.Stable.value, after.Merged.value], ["not known", "not known", "not known", "1"]);
  assert.match(after.Reverted.under, /1 not known/);
  const cost = one({ usd: null })["Paid, each merged"];
  assert.deepEqual([cost.value, cost.under, cost.noCost], ["not known", "1 of 1 with no known cost", true]);
  // What a plan carried is a number of its own, never in what was paid.
  const plan = one({ usd: 0, plan: 1.1 });
  assert.deepEqual([plan["Paid, each merged"].value, plan["On plans, each merged"].value, plan["On plans, each merged"].under], ["$0.00", "$1.10", "at list price, not paid"]);
});

test("#1308 off, not started, unread and an empty window are four states, and none of the first three has a number", () => {
  for (const [state, want] of [["off", "off"], ["not-started", "not-started"], ["unavailable", "unavailable"], ["a-state-to-come", "unavailable"]]) {
    const o = viewOf({}, {}, { state });
    assert.deepEqual([o.state, o.totals, o.list, o.by, o.short], [want, null, null, null, true], state);
  }
  assert.equal(outcomesView(null).state, "unavailable");
  assert.equal(outcomesView(undefined).state, "unavailable");
  const empty = viewOf({}, { world: outcomeWorld({ rows: [] }) });
  assert.deepEqual([empty.state, empty.totals.runs, empty.short], ["ready", 0, false]);
  // Which machine follows its runs is each one's own setting: numbers beside a machine that is off are still numbers.
  const here = viewOf({}, {}, { followedHere: false });
  assert.deepEqual([here.state, here.followedHere, here.totals.runs], ["ready", false, 30]);
});

test("#1308 an agent token gets the numbers and the runs, and no repository, task or pull request's place", () => {
  const seen = viewOf({ by: "repository" }, { role: "agent" });
  assert.equal(seen.by.rows, null);
  assert.deepEqual(seen.totals, viewOf().totals);
  assert.ok(seen.list.rows.every((r) => r.target === null && (r.pull === null || r.pull.repo === null)));
  assert.doesNotMatch(JSON.stringify(seen), /acme\//);
  assert.match(JSON.stringify(viewOf({ by: "repository" }, { role: "viewer" })), /acme\/web/, "a viewer reads every split");
  assert.deepEqual(OUTCOME_SPLITS.map(([key]) => viewOf({ by: key }).by.dimension), OUTCOME_SPLITS.map(([key]) => key));
});

test("#1308 a run left its branch as it was only where it completed and its record says so", () => {
  assert.equal(leftNoChange({ outcome: "completed" }, "none"), true);
  for (const [record, change] of [[{ outcome: "completed" }, "pushed"], [{ outcome: "completed" }, "unknown"], [{ outcome: "completed" }, null], [{ outcome: "completed" }, undefined], [{ outcome: "failed" }, "none"], [{ outcome: "completed", reason: "awaiting-input" }, "none"], [{ outcome: "completed", reason: "awaiting-approval" }, "none"], [null, "none"]]) assert.equal(leftNoChange(record, change), false, JSON.stringify([record, change]));
});

test("#1308 which of a list's runs left no change is one read, and one that failed marks none of them", async () => {
  const kept = { "gh-1": endedOutcome({ runId: "gh-1", head: "b".repeat(40), change: "none", pullRequest: null, openedAt: null, checks: null, checksEditable: null, review: null, delivery: "none" }), "gh-2": endedOutcome({ runId: "gh-2" }) };
  let reads = 0;
  const service = makeOutcomeService({ redis: { mget: async (...keys) => { reads += 1; return keys.flat().map((key) => { const id = Object.keys(kept).find((one) => key.endsWith(one)); return id === undefined ? null : JSON.stringify(kept[id]); }); } } });
  assert.deepEqual([[...await service.unchanged(["gh-1", "gh-2", "gh-3"])], reads], [["gh-1"], 1]);
  assert.deepEqual([...await makeOutcomeService({ redis: { mget: async () => { throw new Error("down"); } } }).unchanged(["gh-1"])], []);
});

test("#1308 a word is true of every state it is said of: still to come, asked and not told, and never followed are three", () => {
  const o = endedOutcome();
  assert.deepEqual([outcomeReviewText(null, true), outcomeReviewText(null, false), outcomeReviewText("missing", false), outcomeReviewText("none", false)], ["not read yet", "not known", "gave no verdict", "none"]);
  // A record starts as unknown: before its first look that is not read yet, after one it was asked for and not told.
  const fresh = { ...o, change: "unknown", delivery: "unknown", looks: [] }, looked = { ...fresh, looks: o.looks };
  assert.deepEqual([outcomeChangeText(fresh, true), outcomeChangeText(fresh, false), outcomeChangeText(looked, true)], ["not read yet", "not known", "not known"]);
  assert.deepEqual([outcomeFirstPassText(fresh, true), outcomeFirstPassText(looked, true)], ["not read yet", "not known"]);
  assert.equal(outcomeChangeText({ ...o, head: null }, false), "pushed");
  assert.equal(outcomeFirstPassText({ ...o, delivery: "merged", firstPass: null }, false), "not known");
  assert.equal(outcomeFirstPassText({ ...o, delivery: "none" }, false), null, "a run with no pull request has no first pass to say anything of");
  assert.equal(outcomeFirstPassText({ ...o, delivery: "open" }, true), "not yet: it is told at the merge");
  assert.equal(outcomeFirstPassText({ ...o, delivery: "closed" }, false), "no: it was closed without a merge");
  assert.deepEqual([pullText({ delivery: "open", unread: true }), pullText({ delivery: "open", unread: false }), pullText({ delivery: "merged", firstPass: null, mergedBy: "grant" }), pullText({ delivery: "unknown" })], ["open when last read", "open", "merged, by the merge grant", "not known"]);
  assert.match(notFollowedText("gitlab"), /not followed yet on GitLab/);
  assert.match(notFollowedText("azure"), /not followed yet on Azure DevOps/);
  for (const kind of OUTCOME_KINDS) assert.match(notFollowedText(kind), /no record/);
});
