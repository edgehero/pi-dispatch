import { test } from "node:test";
import assert from "node:assert/strict";
import { WORK_DONE_MS, WORK_LANES, laneOf } from "../src/work-lanes.mjs";
import { emptyWorkRecord, workFactsOf } from "../src/work-record.mjs";

const NOW = Date.parse("2026-12-12T12:00:00.000Z");
const OPEN = (over = {}) => ({ item: "github:acme/web#12", pr: { number: 40, state: "open", draft: false, ours: true, closedAt: null, movedAt: NOW - 3_600_000 }, checks: { state: "pending", failed: 0, pending: 2 }, review: "none", mergeable: "clean", gate: null, lookedAt: NOW - 60_000, since: NOW - 7_200_000, ...over });

test("issue #1309: the six lanes, in the board's order", () => {
  assert.deepEqual(WORK_LANES, ["line", "work", "you", "review", "merge", "done"]);
});

test("issue #1309: each lane, and which holds when several could", () => {
  const pushed = NOW - 3_600_000;
  const cases = [
    ["a question waits on it, though it is also queued", OPEN(), { asks: true, askedSince: NOW - 5, queued: true }, "you", NOW - 5],
    ["a job of it runs", OPEN(), { running: true, runningSince: NOW - 7 }, "work", NOW - 7],
    ["a first run with no record yet", null, { running: true, runningSince: NOW - 3 }, "work", NOW - 3],
    ["its checks failed but a job of it runs: the job is at it", OPEN({ checks: { state: "failed", failed: 1, pending: 0 } }), { running: true, runningSince: NOW - 7 }, "work", NOW - 7],
    ["a job of it waits", OPEN(), { queued: true, queuedSince: NOW - 4 }, "line", NOW - 4],
    ["a merge-mode gate left it for a person", OPEN({ gate: { outcome: "left", reason: "checks-failed", mode: "merge", at: NOW - 9 } }), {}, "you", NOW - 9],
    ["its checks failed and nothing runs on it", OPEN({ checks: { state: "failed", failed: 1, pending: 0 } }), {}, "you", pushed],
    ["it does not merge cleanly, though approved and green", OPEN({ checks: { state: "passed", failed: 0, pending: 0 }, review: "approved", mergeable: "conflict" }), {}, "you", pushed],
    ["the gate would merge it", OPEN({ gate: { outcome: "would-merge", reason: null, mode: "shadow", at: NOW - 8 } }), {}, "merge", NOW - 8],
    ["checks passed and approved", OPEN({ checks: { state: "passed", failed: 0, pending: 0 }, review: "approved" }), {}, "merge", pushed],
    ["checks passed, no approval yet", OPEN({ checks: { state: "passed", failed: 0, pending: 0 } }), {}, "review", pushed],
    ["a draft", OPEN({ pr: { ...OPEN().pr, draft: true } }), {}, "review", pushed],
    ["merged an hour ago", OPEN({ pr: { ...OPEN().pr, state: "merged", closedAt: NOW - 3_600_000 } }), {}, "done", NOW - 3_600_000],
    ["merged by hand after a merge-mode gate left it", OPEN({ pr: { ...OPEN().pr, state: "merged", closedAt: NOW - 60 }, gate: { outcome: "left", reason: "paths", mode: "merge", at: NOW - 900 } }), {}, "done", NOW - 60],
    ["its issue closed with no pull request", { item: "github:acme/web#12", pr: null, itemState: "closed", closedAt: NOW - 10 }, {}, "done", NOW - 10],
  ];
  for (const [what, facts, live, lane, since] of cases) assert.deepEqual(laneOf(facts, live, NOW), { lane, since }, what);
  // A look rewrites lookedAt; how long an item has been in its lane does not move with it.
  assert.equal(laneOf(OPEN({ checks: { state: "failed" }, lookedAt: NOW }), {}, NOW).since, pushed);
});

test("issue #1309: an item in no lane, and a shadow gate's left that asks no person", () => {
  assert.equal(laneOf({ item: "github:acme/web#12", pr: null, itemState: "open" }, {}, NOW), null, "no pull request and nothing running");
  assert.equal(laneOf(OPEN({ pr: { ...OPEN().pr, state: "merged", closedAt: NOW - WORK_DONE_MS } }), {}, NOW), null, "merged a day ago: out of Done");
  assert.equal(laneOf(null, {}, NOW), null);
  assert.equal(laneOf(OPEN({ gate: { outcome: "left", reason: "paths", mode: "shadow", at: NOW } }), {}, NOW).lane, "review", "in shadow mode a person merges anyway");
});

test("issue #1309: an item's lane facts are a few closed words and numbers, never a check name", () => {
  const record = { ...emptyWorkRecord("github:acme/web#12", NOW - 10), type: "issue", project: "web", runs: [{ runId: "a", endedAt: NOW - 5, settledMicros: 3 }, { runId: "b", endedAt: NOW - 2, settledMicros: 4 }], spentMicros: 7,
    pr: { number: 40, state: "open", draft: true, head: "a".repeat(40), baseHash: "b".repeat(16), ours: true, closedAt: null, movedAt: NOW - 9 }, checks: { state: "failed", unit: "check", passed: 1, failed: 1, pending: 0, names: ["<b>evil</b>"] },
    review: "approved", mergeable: "conflict", gate: { runId: "a", outcome: "left", reason: "checks-failed", mode: "merge", at: NOW - 4 }, lookedAt: NOW - 1, etags: { pr: 'W/"x"' } };
  const facts = workFactsOf(record);
  assert.equal(JSON.stringify(facts).includes("evil"), false);
  assert.equal(JSON.stringify(facts).includes("W/"), false);
  assert.deepEqual(facts, { v: 1, item: "github:acme/web#12", type: "issue", project: "web", pr: { number: 40, state: "open", draft: true, ours: true, closedAt: null, movedAt: NOW - 9 }, checks: { state: "failed", failed: 1, pending: 0 }, review: "approved", mergeable: "conflict", measured: true, gate: { outcome: "left", reason: "checks-failed", mode: "merge", at: NOW - 4 }, itemState: null, closedAt: null, look: null, runs: 2, lastRunAt: NOW - 2, followUp: null, spentMicros: 7, since: NOW - 10, lookedAt: NOW - 1 });
  assert.ok(JSON.stringify(facts).length < 600, "small enough to read hundreds in one MGET");
});

test("issue #1309 part 3, the lanes: what goes back to its job is in line, and what a person has to do is with them", () => {
  const now = Date.UTC(2026, 11, 13);
  const facts = (over) => ({ item: "github:acme/web#7", pr: { number: 40, state: "open", movedAt: now - 10 }, checks: { state: "failed" }, mergeable: "clean", since: now - 20, ...over });
  const lane = (over, live = {}) => laneOf(facts(over), live, now).lane;
  assert.equal(lane({ followUp: { word: "held", why: "in-flight" } }), "line");
  assert.equal(lane({ followUp: { word: "held", why: "busy" }, checks: { state: "passed" }, mergeable: "conflict" }), "line");
  for (const word of ["stopped", "unable", "would", "would-stop"]) assert.equal(lane({ followUp: { word } }), "you", word);
  for (const look of ["stopped", "capped"]) {
    assert.equal(lane({ followUp: { word: "held", why: "in-flight" }, look }), "you", `looks ${look}: nothing will send it`);
    assert.equal(lane({ followUp: { word: "held", why: "in-flight" }, look }, { queued: true }), "line", "a job of it that does wait is in line still");
  }
  assert.equal(lane({ followUp: null }), "you", "follow-ups off: as it was");
  assert.equal(lane({ followUp: { word: "held" } }, { running: true }), "work");
  assert.equal(lane({ followUp: { word: "held", why: "asked" } }, { asks: true }), "you", "a question comes first");
  const left = { outcome: "left", mode: "merge", at: now - 5 };
  assert.equal(lane({ followUp: { word: "held" }, gate: { ...left, reason: "checks-failed" } }), "line", "the gate left it for the very checks that go back");
  assert.equal(lane({ followUp: { word: "held" }, gate: { ...left, reason: "floor" } }), "you", "anything else the gate left is a person's");
  assert.equal(lane({ followUp: null, gate: { ...left, reason: "checks-failed" } }), "you");
  assert.equal(lane({ followUp: { word: "held", why: "in-flight" }, checks: { state: "passed" } }), "review", "a state left over says nothing once nothing is wrong");
});
