import { test } from "node:test";
import assert from "node:assert/strict";
import { SETUP_FAILED_REASONS, SETUP_REASONS } from "../src/setup-reasons.mjs";
import { WORK_DONE_MS, WORK_LANES, laneOf, waitsForTest } from "../src/work-lanes.mjs";
import { emptyWorkRecord, mergeWorkRun, workFactsOf, workRunOf } from "../src/work-record.mjs";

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
    ["a draft, though green and approved: no forge merges it as it is", OPEN({ pr: { ...OPEN().pr, draft: true }, checks: { state: "passed", failed: 0, pending: 0 }, review: "approved" }), {}, "review", pushed],
    ["a draft the gate would merge", OPEN({ pr: { ...OPEN().pr, draft: true }, gate: { outcome: "would-merge", reason: null, mode: "shadow", at: NOW - 8 } }), {}, "review", pushed],
    ["a draft the gate waits to merge", OPEN({ pr: { ...OPEN().pr, draft: true }, gate: { outcome: "waiting", reason: null, mode: "merge", at: NOW - 8 } }), {}, "review", pushed],
    ["a draft that does not merge cleanly still needs a person", OPEN({ pr: { ...OPEN().pr, draft: true }, checks: { state: "passed", failed: 0, pending: 0 }, review: "approved", mergeable: "conflict" }), {}, "you", pushed],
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

test("issue #1357: a run that could not start for its setup is a person's, from when it was refused, until something else says more", () => {
  const last = (over = {}) => ({ runId: "gh-e9a0", flow: "fix", triggerIndex: 0, cause: "start", outcome: "policy", reason: "egress-proxy-stopped", final: true, ...over });
  const item = (over = {}) => ({ item: "github:acme/billing#260", pr: null, itemState: "open", lastRunAt: NOW - 9, last: last(), ...over });
  assert.deepEqual(laneOf(item(), {}, NOW), { lane: "you", since: NOW - 9 });
  assert.deepEqual(laneOf(item({ itemState: null }), {}, NOW), { lane: "you", since: NOW - 9 }, "no look has read it yet");
  assert.deepEqual(laneOf(item({ pr: { ...OPEN().pr, state: "closed", closedAt: NOW - 60 } }), {}, NOW), { lane: "you", since: NOW - 9 }, "its earlier pull request ended; the issue is still open");
  const others = [
    ["a job of it runs again", item(), { running: true, runningSince: NOW - 2 }, "work"],
    ["a job of it waits", item(), { queued: true, queuedSince: NOW - 2 }, "line"],
    ["its pull request is open, whose checks and review say where it is", item({ ...OPEN(), last: last(), lastRunAt: NOW - 9 }), {}, "review"],
    ["its issue closed", item({ itemState: "closed", closedAt: NOW - 5 }), {}, "done"],
  ];
  for (const [what, facts, live, lane] of others) assert.equal(laneOf(facts, live, NOW)?.lane, lane, what);
  // No person mends a budget, a pause or an item that closed, and an attempt the queue tries again is not over.
  for (const over of [{ reason: "over-budget" }, { reason: "item-closed" }, { reason: "wait-expired" }, { reason: "max-minutes" }, { reason: null }, { outcome: "failed" }, { outcome: "completed" }, { final: false }]) assert.equal(laneOf(item({ last: last(over) }), {}, NOW), null, JSON.stringify(over));
  assert.equal(laneOf(item({ last: undefined }), {}, NOW), null, "facts an older worker wrote name no last run");
});

test("issue #1470: an item whose To do a person holds is in line with its day, whatever its pull request needs, until something asks or runs", () => {
  const held = { held: true, heldSince: NOW - 50, heldUntil: NOW + 900 };
  const want = { lane: "line", since: NOW - 50, until: NOW + 900 };
  assert.deepEqual(laneOf({ item: "github:acme/ops#16", pr: null, itemState: "open" }, held, NOW), want, "an issue with no pull request");
  assert.deepEqual(laneOf(OPEN({ checks: { state: "failed" } }), held, NOW), want, "a red pull request waits for the same day");
  for (const [over, lane] of [[{ asks: true, askedSince: NOW - 9 }, "you"], [{ running: true, runningSince: NOW - 9 }, "work"], [{ queued: true, queuedSince: NOW - 9 }, "line"]]) assert.deepEqual(laneOf(OPEN(), { ...held, ...over }, NOW), { lane, since: NOW - 9 }, lane);
});

test("issue #1309: an item in no lane, and a shadow gate's left that asks no person", () => {
  assert.equal(laneOf({ item: "github:acme/web#12", pr: null, itemState: "open" }, {}, NOW), null, "no pull request and nothing running");
  assert.equal(laneOf(OPEN({ pr: { ...OPEN().pr, state: "merged", closedAt: NOW - WORK_DONE_MS } }), {}, NOW), null, "merged a day ago: out of Done");
  assert.equal(laneOf(null, {}, NOW), null);
  assert.equal(laneOf(OPEN({ gate: { outcome: "left", reason: "paths", mode: "shadow", at: NOW } }), {}, NOW).lane, "review", "in shadow mode a person merges anyway");
});

test("issue #1309: an item's lane facts are a few closed words and numbers, never a check name", () => {
  const record = { ...emptyWorkRecord("github:acme/web#12", NOW - 10), type: "issue", project: "web", runs: [{ runId: "a", endedAt: NOW - 5, settledMicros: 3 }, { runId: "b", flow: "fix", triggerIndex: 2, cause: "comment", outcome: "completed", reason: "ok", final: true, endedAt: NOW - 2, settledMicros: 4 }], spentMicros: 7,
    pr: { number: 40, state: "open", draft: true, head: "a".repeat(40), baseHash: "b".repeat(16), ours: true, closedAt: null, movedAt: NOW - 9 }, checks: { state: "failed", unit: "check", passed: 1, failed: 1, pending: 0, names: ["<b>evil</b>"] },
    review: "approved", mergeable: "conflict", gate: { runId: "a", outcome: "left", reason: "checks-failed", mode: "merge", at: NOW - 4 }, lookedAt: NOW - 1, etags: { pr: 'W/"x"' } };
  const facts = workFactsOf(record);
  assert.equal(JSON.stringify(facts).includes("evil"), false);
  assert.equal(JSON.stringify(facts).includes("W/"), false);
  assert.deepEqual(facts, { v: 1, item: "github:acme/web#12", type: "issue", project: "web", pr: { number: 40, state: "open", draft: true, ours: true, closedAt: null, movedAt: NOW - 9 }, checks: { state: "failed", unit: "check", passed: 1, failed: 1, pending: 0 }, review: "approved", mergeable: "conflict", measured: true, gate: { outcome: "left", reason: "checks-failed", mode: "merge", at: NOW - 4 }, itemState: null, closedAt: null, look: null, runs: 2, lastRunAt: NOW - 2, last: { runId: "b", flow: "fix", triggerIndex: 2, cause: "comment", outcome: "completed", reason: "ok", final: true, ran: null }, verdict: null, followUp: null, spentMicros: 7, since: NOW - 10, lookedAt: NOW - 1 });
  assert.ok(JSON.stringify(facts).length < 750, "small enough to read hundreds in one MGET");
  // Issue #1310: the newest review's word and how many it found; never a signature, a key or a line.
  const reviewed = workFactsOf({ ...record, verdicts: [{ head: "a".repeat(40), pr: 40, of: "a", runId: "r", verdict: "reject", reason: null, count: 3, sig: "SIG", at: NOW - 1, by: "automation" }] });
  assert.deepEqual(reviewed.verdict, { head: "a".repeat(40), pr: 40, verdict: "reject", reason: null, count: 3, by: "automation", at: NOW - 1 });
  assert.ok(JSON.stringify(reviewed).length < 900 && !JSON.stringify(reviewed).includes("SIG"));
  // Issue #1357: what goes back, and which try of how many, for the board; the failure's signature stays in the record.
  const state = { word: "held", why: "in-flight", cause: "checks", sig: "checks:SECRET", try: 1, of: 3, at: NOW - 3 };
  assert.deepEqual(workFactsOf({ ...record, followUps: { sent: [], state } }).followUp, { word: "held", why: "in-flight", cause: "checks", try: 1, of: 3, ran: 0 });
  // How many went (one refused at its pickup is none), what one task may cost, and that the item had the most one ever gets.
  const sent = (n, over = {}) => Array.from({ length: n }, (_, i) => ({ sig: `s${i}`, jobId: `j${i}`, pr: 40, at: NOW - i, ...over }));
  assert.deepEqual(workFactsOf({ ...record, followUps: { sent: [...sent(2), ...sent(3, { unrun: true })], state: { ...state, limit: 3_000_000 } } }).followUp, { word: "held", why: "in-flight", cause: "checks", try: 1, of: 3, limit: 3_000_000, ran: 2 });
  assert.deepEqual(workFactsOf({ ...record, followUps: { sent: sent(20, { unrun: true }), state } }).followUp, { word: "held", why: "in-flight", cause: "checks", try: 1, of: 3, ran: 0, full: true });
  // And when a person asked for one more, which a look has not answered yet: the item then goes back to its job by itself.
  const asked = workFactsOf({ ...record, gate: null, followUps: { sent: [], state: { ...state, word: "stopped", why: "follow-up-cap", try: 3 }, again: { pr: 40, head: "a".repeat(40), at: NOW } } });
  assert.deepEqual(asked.followUp, { word: "stopped", why: "follow-up-cap", cause: "checks", try: 3, of: 3, ran: 0, asked: NOW });
  assert.deepEqual([laneOf(asked, {}, NOW), laneOf({ ...asked, followUp: { ...asked.followUp, asked: undefined } }, {}, NOW).lane], [{ lane: "line", since: NOW }, "you"], "in line since the person asked, not since the pull request went red");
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
  assert.equal(lane({ followUp: { word: "held", cause: "review" }, gate: { ...left, reason: "review-rejected" } }), "line", "issue #1310: as the review's rejection does, whose findings go back");
  assert.equal(lane({ followUp: { word: "held" }, gate: { ...left, reason: "floor" } }), "you", "anything else the gate left is a person's");
  assert.equal(lane({ followUp: null, gate: { ...left, reason: "checks-failed" } }), "you");
  assert.equal(lane({ followUp: { word: "held", why: "in-flight" }, checks: { state: "passed" } }), "review", "a state left over says nothing once nothing is wrong");
});

test("issue #1573: a pull request rejected for a test the pipeline can run, and for nothing else, is no person's, whether or not a round goes back for it", () => {
  const now = Date.UTC(2026, 11, 24);
  const lacks = { head: "a".repeat(40), pr: 40, verdict: "reject", reason: null, count: 2, missing: 2, at: now - 5 };
  const facts = (over = {}, verdict = {}) => ({ item: "github:acme/web#12", pr: { number: 40, state: "open", draft: false, ours: true, movedAt: now - 9 }, checks: { state: "passed" }, look: "open", gate: { outcome: "left", mode: "merge", reason: "review-rejected", at: now - 4 }, followUp: null, verdict: { ...lacks, ...verdict }, ...over });
  const at = (...a) => [laneOf(facts(...a), {}, now).lane, waitsForTest(facts(...a))];
  for (const followUp of [null, { word: "would", cause: "review" }, { word: "unable", cause: "review" }]) assert.deepEqual(at({ followUp }), ["review", true], JSON.stringify(followUp));
  assert.deepEqual(at({ followUp: { word: "held", cause: "review" } }), ["line", true], "it goes back within the limit");
  assert.deepEqual(at({ followUp: { word: "stopped", why: "follow-up-cap", cause: "review" } }), ["you", true], "past it a person says how the task ends");
  assert.deepEqual(at({}, { missing: 1 }), ["you", false], "a finding beside it that is no missing test");
  assert.deepEqual(at({}, { missing: undefined }), ["you", false], "a review of a job image that names none");
  assert.deepEqual(at({}, { yours: 1 }), ["you", false], "a test only a person can do beside it");
  assert.deepEqual(at({}, { at: now - 10 }), ["you", false], "a review of an earlier push says nothing of this one");
  assert.deepEqual(at({}, { pr: 39 }), ["you", false]);
  assert.deepEqual(at({ gate: { ...facts().gate, reason: "floor" } }), ["you", true], "a file only a person may merge is a person's all the same");
  assert.deepEqual(at({ checks: { state: "failed" } }), ["you", true], "and so are failed checks that nothing goes back for");
  assert.deepEqual([waitsForTest(null), waitsForTest({ ...facts(), pr: { number: 40, state: "merged" } }), waitsForTest(facts({ verdict: { ...lacks, verdict: "approve" } }))], [false, false, false]);
});

test("issue #1357: the order where a setup refusal, a question and a follow-up meet on one red pull request", () => {
  const now = Date.UTC(2026, 11, 13);
  const [pushed, refused, gated, asked, started, queued] = [60, 50, 40, 30, 20, 10].map((m) => now - m * 60_000);
  const red = { checks: { state: "failed", failed: 2, pending: 0 }, mergeable: "clean" };
  const conflict = { checks: { state: "passed", failed: 0, pending: 0 }, mergeable: "conflict" };
  const base = (over) => ({ item: "github:acme/web#7", pr: { number: 40, state: "open", movedAt: pushed }, itemState: "open", since: pushed, lastRunAt: refused, ...red, ...over });
  const last = (cause, over = {}) => ({ runId: "gh-f1", cause, outcome: "policy", reason: "job-image-missing", final: true, ...over });
  const HELD = { word: "held", why: "in-flight" };
  const STOPPED = { word: "stopped", why: "follow-up-repeat" };
  const is = (facts, live, lane, since, what) => assert.deepEqual(laneOf(facts, live, now), { lane, since }, what);

  // A follow-up the setup refused: its state still says it is on its way until a look comes, and no look mends a host.
  for (const wrong of [red, conflict]) {
    is(base({ ...wrong, followUp: HELD, last: last("follow-up") }), {}, "you", refused, "a follow-up refused for the setup, its state held");
    is(base({ ...wrong, followUp: STOPPED, last: last("follow-up") }), {}, "you", refused, "and once a look stopped it: the setup is still why, from when it refused");
    is(base({ ...wrong, followUp: HELD, last: last("comment") }), {}, "you", refused, "a run a person asked for on it, refused the same way");
    is(base({ ...wrong, followUp: HELD, last: last("follow-up", { outcome: "completed", reason: "ok" }) }), {}, "line", pushed, "one that ran: the next goes back");
    is(base({ ...wrong, followUp: STOPPED, last: last("follow-up", { outcome: "completed", reason: "ok" }) }), {}, "you", pushed, "one that ran and stopped");
    is(base({ ...wrong, followUp: HELD, last: last("follow-up", { reason: "follow-up-stale" }) }), {}, "line", pushed, "one with nothing left for it was refused, and not for the setup");
    is(base({ ...wrong, followUp: HELD, last: last("follow-up", { final: false }) }), {}, "line", pushed, "one the queue tries again");
  }
  // A pull request that is not red says where the task is, whatever refused the last run on it.
  is(base({ checks: { state: "pending", failed: 0, pending: 1 }, followUp: null, last: last("follow-up") }), {}, "review", pushed, "its checks run again");
  is(base({ ...conflict, mergeable: "clean", review: "approved", followUp: null, last: last("comment") }), {}, "merge", pushed, "green and approved");
  // Its pull request merged or closed after the refusal, the issue still open: the work is over, so the refusal asks nobody.
  const ended = (closedAt, over = {}) => base({ pr: { number: 40, state: "merged", closedAt, movedAt: pushed }, checks: null, mergeable: null, followUp: null, last: last("comment"), ...over });
  is(ended(gated), {}, "done", gated, "merged after the run was refused");
  is(ended(gated, { pr: { number: 40, state: "closed", closedAt: gated, movedAt: pushed } }), {}, "done", gated, "closed after it");
  is(ended(refused), {}, "done", refused, "in the same moment");
  is(ended(pushed), {}, "you", refused, "a run asked for after the merge, refused: that one waits for a person");
  assert.equal(laneOf(ended(now - 2 * 86_400_000, { lastRunAt: now - 3 * 86_400_000 }), {}, now), null, "and a day after the merge it is on no lane");
  // What a merge-mode gate left is asked after the setup, which is why nothing moved.
  is(base({ followUp: HELD, gate: { outcome: "left", reason: "floor", mode: "merge", at: gated }, last: last("follow-up") }), {}, "you", refused, "beside a gate that left it");

  // The whole order on one item where everything holds at once, the first taken away each time.
  const all = base({ followUp: HELD, gate: { outcome: "left", reason: "checks-failed", mode: "merge", at: gated }, review: "approved", last: last("follow-up") });
  const live = { asks: true, askedSince: asked, running: true, runningSince: started, queued: true, queuedSince: queued };
  is(all, live, "you", asked, "a question waits on it, beside a held follow-up, a run and a job");
  is(all, { ...live, asks: false }, "work", started, "a job of it runs");
  is(all, { queued: true, queuedSince: queued }, "line", queued, "a job of it waits: whatever refused the last one, the next is on its way");
  is(all, {}, "you", refused, "the setup refused its last run");
  is({ ...all, last: null }, {}, "line", pushed, "the follow-up that goes back, the gate having left it for those checks");
  is({ ...all, last: null, look: "stopped" }, {}, "you", gated, "no look sends it any more, so the gate's word counts");
  is({ ...all, last: null, look: "capped", gate: null }, {}, "you", pushed, "past the looks' bounds");
  is({ ...all, last: null, followUp: STOPPED }, {}, "you", gated, "none will go");
  is({ ...all, last: null, followUp: null, gate: null, checks: { state: "passed" } }, {}, "merge", pushed, "nothing wrong any more");
});

test("issue #1357: a refusal for the setup counts by how its run really ends: refused before it starts, four after their retries, and a model not allowed only when no container ran", () => {
  const facts = (reason, outcome, ran = false) => ({ item: "github:acme/web#7", pr: null, itemState: "open", lastRunAt: 5, last: { runId: "gh-1", cause: "start", outcome, reason, final: true, ran } });
  const asks = (...a) => laneOf(facts(...a), {}, 10)?.lane === "you";
  for (const reason of SETUP_REASONS) {
    const failed = SETUP_FAILED_REASONS.includes(reason);
    assert.deepEqual([asks(reason, "policy"), asks(reason, "failed")], [!failed, failed], reason);
  }
  assert.equal(asks("model-not-allowed", "policy", true), false, "the runner stopped it at a call: the run did start");
  assert.equal(asks("model-not-allowed", "policy", null), false, "facts that do not say");
  assert.equal(asks("provider-auth-refused", "policy", true), true, "a key its provider refused is the setup's, container or not");
});

test("issue #1357: the record says whether a run's container ran to an exit, and the lane facts of its newest run with it", () => {
  const job = { id: "gh-1", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 12 } } };
  const ran = (exitCode) => workRunOf({ job, final: true, runId: "gh-1", record: { jobId: "gh-1", outcome: "policy", reason: "model-not-allowed", exitCode, endedAt: NOW } }).run.ran;
  assert.deepEqual([ran(2), ran(0), ran(null), ran(undefined)], [true, true, false, false]);
  const of = (record) => workRunOf({ job, final: false, runId: "gh-1", record: { jobId: "gh-1", outcome: "failed", exitCode: null, endedAt: NOW, ...record } }).run.ran;
  assert.deepEqual([of({ reason: "container-detached", budgetReserved: true }), of({ reason: "container-never-started", exitCode: 125, budgetReserved: false }), of({ reason: "login-sign-in-expired", budgetReserved: false }), of({ outcome: "policy", reason: "over-budget", budgetReserved: true })], [true, false, false, false], "one whose machine was lost left no exit; one the runtime never started did");
  const facts = (run) => workFactsOf({ ...emptyWorkRecord("github:acme/web#12", NOW), runs: [{ runId: "gh-1", endedAt: NOW, ...run }] }).last.ran;
  assert.deepEqual([facts({ ran: true }), facts({ ran: false }), facts({})], [true, false, null], "a run an earlier worker wrote does not say");
  // Of the attempt that decided it: one whose container died and was tried again may be refused before the next one starts.
  const add = (record, over, final) => mergeWorkRun(record, workRunOf({ job, final, runId: "gh-1", record: { jobId: "gh-1", endedAt: NOW, ...over } }), NOW);
  const tried = add(add(emptyWorkRecord("github:acme/web#12", NOW), { attempt: 1, outcome: "failed", reason: "container-infra-exit", exitCode: 1 }, false), { attempt: 2, outcome: "policy", reason: "model-not-allowed", exitCode: null }, true);
  const { last } = workFactsOf(tried);
  assert.deepEqual([last.reason, last.ran, tried.runs[0].ran], ["model-not-allowed", false, true], "the run did begin, and the attempt that ended it did not");
  const again = add(tried, { attempt: 3, endedAt: NOW + 1, outcome: "policy", reason: "model-not-allowed", exitCode: 2 }, true);
  assert.equal(workFactsOf(again).last.ran, true, "a later attempt that the runner stopped at a call");
});
