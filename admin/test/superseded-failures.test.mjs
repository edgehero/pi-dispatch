import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { RUNS_INDEX, runRecordKey } from "@edgehero/pi-dispatch/run-mirror";
import { SUPERSEDED_PAGE, WIDE_RUNS, createFleetReader, makeSuperseded, supersededFailures } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #897: a failed job the queue still keeps, whose work a later run of the same work has since completed, asks
// nothing of anyone. These pin which later run counts, and that anything the records cannot settle is not judged.

const T = Date.parse("2026-11-14T21:48:30Z");
const iso = (ms) => new Date(ms).toISOString();
/** A run record as the wide window holds one. */
const rec = (jobId, { kind = "local", target = "local:ops", flow = null, outcome = "completed", from = 60, to = 120 } = {}) => ({
  jobId, kind, target, flow, outcome, startedAt: from === null ? null : iso(T + from * 1000), endedAt: to === null ? null : iso(T + to * 1000),
});
const failedRow = (jobId, endedAt = T) => ({ jobId, endedAt });

test("a cron trigger's failed run is superseded by a later completed run of the same trigger, hand-fired or scheduled", () => {
  const runs = [
    rec("repeat:ops-sweep:1794693600000", { from: 30 * 60, to: 30 * 60 + 2 }),
    rec("manual:ops-sweep:1794692940000", { from: 52, to: 54 }),
    rec("repeat:ops-sweep:1794691800000", { outcome: "failed", from: -2, to: 0 }),
    rec("manual:ops-sweep:1794691140000", { outcome: "failed", from: -7, to: -3 }),
  ];
  const got = supersededFailures([failedRow("repeat:ops-sweep:1794691800000"), failedRow("manual:ops-sweep:1794691140000", T - 3000)], runs);
  // The newest completed run stands in for both: it is the one a person would open.
  assert.deepEqual(Object.fromEntries(got), {
    "repeat:ops-sweep:1794691800000": "repeat:ops-sweep:1794693600000",
    "manual:ops-sweep:1794691140000": "repeat:ops-sweep:1794693600000",
  });
  assert.equal(supersededFailures([failedRow("repeat:other:1")], runs).size, 0, "another trigger's runs are not this one's work");
});

test("a forge run's work is its target and its flow: the same issue in any case, and a different flow is not it", () => {
  const failed = rec("gh-poll-e1", { kind: "github", target: "Acme/Web#0012", flow: "deliver", outcome: "failed", from: -60, to: 0 });
  const later = rec("gh-poll-e2", { kind: "github", target: "acme/web#12", flow: "deliver", from: 600, to: 900 });
  assert.equal(supersededFailures([failedRow("gh-poll-e1")], [later, failed]).get("gh-poll-e1"), "gh-poll-e2");
  const review = { ...later, flow: "review" };
  assert.equal(supersededFailures([failedRow("gh-poll-e1")], [review, failed]).size, 0, "a later review does not deliver the issue");
  const otherIssue = { ...later, target: "acme/web#13" };
  assert.equal(supersededFailures([failedRow("gh-poll-e1")], [otherIssue, failed]).size, 0);
  const otherForge = { ...later, kind: "gitlab" };
  assert.equal(supersededFailures([failedRow("gh-poll-e1")], [otherForge, failed]).size, 0);
  const noFlow = { ...failed, flow: null };
  assert.equal(supersededFailures([failedRow("gh-poll-e1")], [{ ...later, flow: null }, noFlow]).get("gh-poll-e1"), "gh-poll-e2", "no flow on both is the same work");
});

// Issue #1877: a run an event started in a folder is its automation's work there, so its next good run did it.
test("a folder run an event started is superseded by a later run of the same automation in the same folder, and by no other", () => {
  const event = { id: "deploy-after-merge", forge: "github", type: "pull_request", digest: "a".repeat(64) };
  const run = (jobId, over = {}) => ({ ...rec(jobId, { from: 600, to: 900, ...over }), localEvent: "localEvent" in over ? over.localEvent : event });
  const failed = run("local-event-1", { outcome: "failed", from: -60, to: 0 });
  const by = (...later) => supersededFailures([failedRow("local-event-1")], [...later, failed]).get("local-event-1") ?? null;
  assert.equal(by(run("local-event-2")), "local-event-2");
  assert.equal(by(run("local-event-2", { localEvent: { ...event, digest: "b".repeat(64) } })), "local-event-2", "an automation that was edited since is the same one");
  assert.equal(by(run("local-event-2", { target: "local:other" })), null, "another folder");
  assert.equal(by(run("local-event-2", { localEvent: { ...event, id: "deploy" } })), null, "another automation");
  assert.equal(by(run("local-event-2", { localEvent: { ...event, forge: "gitlab" } })), null, "the same name on another forge");
  assert.equal(by(run("local-event-2", { outcome: "failed" })), null, "one that failed too");
  assert.equal(by(run("local-event-2", { localEvent: null })), null, "a task a person ran in that folder");
  for (const broken of [{ ...event, id: "../x" }, { ...event, forge: "svn" }, "deploy-after-merge"]) assert.equal(by(run("local-event-2", { localEvent: broken })), null, JSON.stringify(broken));
});

test("only a later run that COMPLETED and STARTED after the failure ended stands in for it", () => {
  const job = "repeat:nightly:1";
  for (const outcome of ["failed", "policy", "aborted", "awaiting-input", null]) {
    assert.equal(supersededFailures([failedRow(job)], [rec("repeat:nightly:2", { outcome, from: 60 })]).size, 0, String(outcome));
  }
  // A run that started before the failure ended can be its sibling or an attempt of its own, never the work done since.
  assert.equal(supersededFailures([failedRow(job)], [rec("repeat:nightly:2", { from: -10, to: 300 })]).size, 0);
  assert.equal(supersededFailures([failedRow(job)], [rec("repeat:nightly:2", { from: 0, to: 300 })]).size, 0, "the same instant is not after");
  assert.equal(supersededFailures([failedRow(job)], [rec("repeat:nightly:2", { from: null, to: 300 })]).size, 0, "no start, no judgement");
  assert.equal(supersededFailures([failedRow(job)], [rec(job, { from: 60 })]).size, 0, "the job itself never supersedes itself");
});

test("what the records cannot settle is not judged, and keeps asking", () => {
  const later = rec("gh-poll-e2", { kind: "github", target: "acme/web#12", flow: "deliver", from: 600 });
  // A forge job's target and flow are its own record's: without it in the window there is nothing to compare.
  assert.equal(supersededFailures([failedRow("gh-poll-e1")], [later]).size, 0);
  // A local `run --task` is its own prompt's work, never another run's.
  assert.equal(supersededFailures([failedRow("local-ab12")], [rec("local-ab12", { outcome: "failed", from: -5, to: 0 }), rec("local-cd34", { from: 60 })]).size, 0);
  // Its end: the queue's finishedOn, else its record's; with neither, not judged.
  const own = rec("gh-poll-e1", { kind: "github", target: "acme/web#12", flow: "deliver", outcome: "failed", from: -60, to: 0 });
  assert.equal(supersededFailures([{ jobId: "gh-poll-e1", endedAt: 0 }], [later, own]).get("gh-poll-e1"), "gh-poll-e2", "a missing finishedOn falls back to the record");
  assert.equal(supersededFailures([{ jobId: "gh-poll-e1" }], [later, { ...own, endedAt: null }]).size, 0);
  // A record a newer release wrote is cut to its core, which has no target or flow: it supersedes no forge job.
  const core = { jobId: "gh-poll-e3", kind: "github", outcome: "completed", startedAt: iso(T + 600_000), endedAt: iso(T + 900_000), v: 99 };
  assert.equal(supersededFailures([failedRow("gh-poll-e1")], [core, own]).size, 0);
  // Not a run id, not an array: nothing, never a throw.
  assert.equal(supersededFailures([failedRow("<script>"), { jobId: 7 }, null], [rec("repeat:a:1", { from: 60 })]).size, 0);
  assert.equal(supersededFailures(null, null).size, 0);
  assert.equal(supersededFailures([failedRow("repeat:a:1")], [{ ...rec("<x>", { from: 60 }) }]).size, 0, "a later record without a run id is no run");
});

test("the snapshot's failed rows carry it end to end: read off the run records beside the queue, null where the records cannot settle it", async () => {
  const { createFleetReader } = await import("../src/read-model.mjs");
  const { tempDir } = await import("./helpers/temp-dir.mjs");
  const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const logsDir = tempDir("superseded-");
  const write = (r) => writeFileSync(join(logsDir, `${r.jobId.replace(/:/g, "_")}.json`), JSON.stringify({ v: 1, ...r }));
  write(rec("gh-poll-e1", { kind: "github", target: "acme/web#12", flow: "deliver", outcome: "failed", from: -60, to: 0 }));
  write(rec("gh-poll-e2", { kind: "github", target: "acme/web#12", flow: "deliver", from: 600, to: 900 }));
  write(rec("gh-poll-e3", { kind: "github", target: "acme/web#13", flow: "deliver", outcome: "failed", from: -60, to: 0 }));
  const failed = [{ id: "gh-poll-e1", attemptsMade: 2, failedReason: "x", finishedOn: T }, { id: "gh-poll-e3", attemptsMade: 2, failedReason: "y", finishedOn: T }];
  const queue = { name: "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return { waiting: 0, active: 0, paused: 0, delayed: 0, failed: 2 }; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return failed; }, async close() {} };
  const redis = { async get() { return "0"; }, async hgetall() { return {}; }, async smembers() { return []; }, on() {}, disconnect() {} };
  const fleet = createFleetReader({ valkeyUrl: "redis://x", logsDir }, { makeQueueFn: () => queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [], nowFn: () => T + 3_600_000, readOnly: true });
  try {
    const snap = await fleet.snapshot();
    const by = Object.fromEntries(snap.failed.rows.map((r) => [r.jobId, r.supersededBy]));
    assert.deepEqual(by, { "gh-poll-e1": "gh-poll-e2", "gh-poll-e3": null });
    // The reader's own method, for a bulk Retry's preview, answers from the same window.
    assert.deepEqual(Object.fromEntries(await fleet.supersededOf([{ jobId: "gh-poll-e1", endedAt: T }, { jobId: "gh-poll-e3", endedAt: T }])), { "gh-poll-e1": "gh-poll-e2" });
  } finally {
    await fleet.dispose();
  }
});

// Issue #1883: the window holds the newest WIDE_RUNS runs, and the queue keeps a failed job for longer than a busy
// deployment takes to finish that many. `makeSuperseded` keeps the answer and looks past the window for what it lacks.

/** A mirror in memory: its index by the run's end, and what was asked of it. `fail` makes a read reject once it is set. */
function mirrorOf(runs) {
  const rows = new Map(runs.map((r) => [r.jobId, r]));
  const state = { asked: [], fail: null, rows };
  const say = (name, ...args) => {
    state.asked.push([name, ...args]);
    if (state.fail?.(name)) throw new Error("no answer");
  };
  state.redis = {
    async zrevrangebyscore(key, max, _min, ...rest) {
      assert.equal(key, RUNS_INDEX);
      say("page", max);
      const top = max === "+inf" ? Infinity : max.startsWith("(") ? Number(max.slice(1)) - 1 : Number(max);
      const scores = rest[0] === "WITHSCORES";
      const [offset, limit] = rest.slice(rest.indexOf("LIMIT") + 1);
      return [...rows.values()].map((r) => [r.jobId, Date.parse(r.endedAt)]).filter(([, at]) => at <= top).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1)).slice(offset, offset + limit).flatMap(([id, at]) => (scores ? [id, String(at)] : [id]));
    },
    async mget(...keys) { say("bodies", keys.length); return keys.map((k) => { const r = rows.get(k.slice(runRecordKey("").length)); return r ? JSON.stringify(r) : null; }); },
    async get(key) { const id = key.slice(runRecordKey("").length); say("own", id); return rows.has(id) ? JSON.stringify(rows.get(id)) : null; },
  };
  return state;
}
const newest = (runs, n) => [...runs].sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt)).slice(0, n);
/** The reader's window over `runs`, cut at `n`, as `wideOf` makes it. */
const windowOf = (runs, n, at = Date.parse(newest(runs, 1)[0].endedAt)) => ({ at, mirrorFrom: Date.parse(newest(runs, n).at(-1).endedAt), runs: newest(runs, n), mirror: runs.length >= n ? "truncated" : "ok", partial: null, whole: runs.length < n });
/** `n` runs of other work, a minute apart, the first `from` minutes after T. */
const others = (n, from = 60) => Array.from({ length: n }, (_, i) => rec(`gh-other-${from + i}`, { kind: "github", target: `acme/web#${5_000 + from + i}`, flow: "fix", from: (from + i) * 60, to: (from + i) * 60 + 30 }));
const ownRec = (n = 1, at = 0) => rec(`gh-fail-${n}`, { kind: "github", target: `acme/web#${n}`, flow: "fix", outcome: "failed", from: at - 60, to: at });
const doneRec = (n = 1, from = 600) => rec(`gh-done-${n}`, { kind: "github", target: `acme/web#${n}`, flow: "fix", from, to: from + 60 });

test("a failed job whose own record and whose later run both left the window is still judged, by a reader that never saw them (#1883)", async () => {
  const all = [ownRec(), doneRec(), ...others(40)];
  const m = mirrorOf(all);
  const window = windowOf(all, 10);
  assert.equal(supersededFailures([failedRow("gh-fail-1")], window.runs).size, 0, "the window alone can't tell");
  const s = makeSuperseded({ redis: m.redis, localIndex: null, page: 7 });
  assert.deepEqual([...await s.of([failedRow("gh-fail-1")], window)], [["gh-fail-1", "gh-done-1"]]);
  // Asked again: nothing is read, whatever the window holds by now.
  m.asked.length = 0;
  const later = [...all, ...others(40, 200)];
  for (const r of later) m.rows.set(r.jobId, r);
  assert.deepEqual([...await s.of([failedRow("gh-fail-1")], windowOf(later, 10))], [["gh-fail-1", "gh-done-1"]]);
  assert.deepEqual(m.asked, []);
});

test("the look goes back to the failure and no further, and what was read once is not read again (#1883)", async () => {
  const all = [...Array.from({ length: 60 }, (_, i) => rec(`gh-old-${i}`, { kind: "github", target: `acme/web#${9_000 + i}`, flow: "fix", from: -(i + 10) * 60, to: -(i + 10) * 60 + 30 })), ownRec(), ...others(30)];
  const m = mirrorOf(all);
  const s = makeSuperseded({ redis: m.redis, localIndex: null, page: 5 });
  const rows = [failedRow("gh-fail-1")];
  assert.equal((await s.of(rows, windowOf(all, 10))).size, 0, "no later run did its work");
  const pages = m.asked.filter(([name]) => name === "page").length;
  assert.ok(pages >= 4 && pages <= 6, `20 runs between the window and the failure, 5 a page: ${pages}`);
  m.asked.length = 0;
  assert.equal((await s.of(rows, windowOf(all, 10))).size, 0);
  assert.deepEqual(m.asked, [], "the same window: nothing new to read");
  // 15 newer runs, 10 of them in the window: only the 5 that passed unseen are read, and the minutes that were not settled yet.
  const grown = [...all, ...others(15, 300)];
  for (const r of grown) m.rows.set(r.jobId, r);
  await s.of(rows, windowOf(grown, 10));
  assert.ok(m.asked.filter(([name]) => name === "page").length <= 3, `the 5, and the last minutes before the first look, which were never counted as read: ${JSON.stringify(m.asked)}`);
});

test("a run that finished the work between two looks, and left the window unseen, is found (#1883)", async () => {
  const before = [ownRec(), ...others(20)];
  const m = mirrorOf(before);
  const s = makeSuperseded({ redis: m.redis, localIndex: null, page: 6 });
  assert.equal((await s.of([failedRow("gh-fail-1")], windowOf(before, 8))).size, 0);
  const after = [...before, doneRec(1, 100 * 60), ...others(20, 110)];
  for (const r of after) m.rows.set(r.jobId, r);
  assert.deepEqual([...await s.of([failedRow("gh-fail-1")], windowOf(after, 8))], [["gh-fail-1", "gh-done-1"]]);
});

test("a retried job that failed again is judged by its new end (#1883)", async () => {
  const all = [ownRec(), doneRec(), ...others(20)];
  const s = makeSuperseded({ redis: mirrorOf(all).redis, localIndex: null });
  assert.equal((await s.of([failedRow("gh-fail-1")], windowOf(all, 5))).size, 1);
  assert.equal((await s.of([failedRow("gh-fail-1", T + 700 * 1000)], windowOf(all, 5))).size, 0, "it failed after the run that did the work");
});

test("a read that fails, or a look that ends at its bound, leaves the job asking, and the next question goes on from there (#1883)", async () => {
  const all = [ownRec(), doneRec(), ...others(40)];
  const m = mirrorOf(all);
  const rows = [failedRow("gh-fail-1")];
  const window = windowOf(all, 10);
  const s = makeSuperseded({ redis: m.redis, localIndex: null, page: 5, pagesMax: 2, failedKeepMs: 0 });
  m.fail = (name) => name === "own";
  assert.equal((await s.of(rows, window)).size, 0, "its own record was not read");
  m.fail = (name) => name === "page";
  assert.equal((await s.of(rows, window)).size, 0, "the index was not read");
  m.fail = null;
  const sizes = [];
  for (let i = 0; i < 4; i += 1) sizes.push((await s.of(rows, window)).size);
  assert.deepEqual(sizes, [0, 0, 0, 1], "ten runs a question, and the work was done 31 runs past the window");
  // A mirror that did not answer the window itself is not asked for more.
  m.asked.length = 0;
  const other = makeSuperseded({ redis: m.redis, localIndex: null });
  assert.equal((await other.of(rows, { ...window, mirror: "unreachable (x)", partial: "the run mirror could not be read" })).size, 0);
  assert.deepEqual(m.asked, []);
});

test("more runs that ended at one instant than a page takes are all read (#1883)", async () => {
  const same = Array.from({ length: 23 }, (_, i) => rec(`gh-same-${String(i).padStart(2, "0")}`, { kind: "github", target: `acme/web#${7_000 + i}`, flow: "fix", from: 1_000, to: 2_000 }));
  const all = [ownRec(), rec("gh-aaa", { kind: "github", target: "acme/web#1", flow: "fix", from: 1_000, to: 2_000 }), ...same, ...others(12)];
  const s = makeSuperseded({ redis: mirrorOf(all).redis, localIndex: null, page: 4 });
  assert.deepEqual([...await s.of([failedRow("gh-fail-1")], windowOf(all, 10))], [["gh-fail-1", "gh-aaa"]]);
});

test("this host's older file in the window does not make the gap beside it read: the mirror's own oldest run says how far that was (#1883)", async () => {
  const all = [ownRec(), doneRec(), ...others(12)];
  const m = mirrorOf(all);
  // The mirror gave its newest 5 and one whose record had expired; a file of this host from before them took the free place.
  const window = { ...windowOf(all, 5), runs: [...newest(all, 5), rec("gh-mine", { kind: "github", target: "acme/web#77", flow: "fix", from: -600, to: -540 })] };
  const s = makeSuperseded({ redis: m.redis, localIndex: null });
  assert.deepEqual([...await s.of([failedRow("gh-fail-1")], window)], [["gh-fail-1", "gh-done-1"]]);
  // And where every record of the newest runs had expired, it is read from now.
  const none = makeSuperseded({ redis: m.redis, localIndex: null });
  assert.deepEqual([...await none.of([failedRow("gh-fail-1")], { ...window, runs: [], mirrorFrom: null })], [["gh-fail-1", "gh-done-1"]]);
});

test("the last minutes are never counted as read, so a clock that is ahead hides no run (#1883)", async () => {
  const now = T + 90 * 60_000;
  const ahead = rec("gh-ahead", { kind: "github", target: "acme/web#88", flow: "fix", from: 200 * 60, to: 201 * 60 });
  const before = [ownRec(), ...others(20), ahead];
  const m = mirrorOf(before);
  const s = makeSuperseded({ redis: m.redis, localIndex: null, page: 6 });
  assert.equal((await s.of([failedRow("gh-fail-1")], windowOf(before, 8, now))).size, 0);
  // The work is done and leaves the window while nobody looks, all before the time that clock wrote.
  const after = [...before, doneRec(1, 91 * 60), ...others(20, 100)];
  for (const r of after) m.rows.set(r.jobId, r);
  assert.deepEqual([...await s.of([failedRow("gh-fail-1")], windowOf(after, 8, now + 60 * 60_000))], [["gh-fail-1", "gh-done-1"]]);
});

test("questions that wait for a silent mirror are held no longer than one of them, and it is not asked again at once (#1883)", async () => {
  const all = [ownRec(), ...others(20)];
  let asked = 0;
  const silent = () => { asked += 1; return new Promise(() => {}); };
  const s = makeSuperseded({ redis: { get: silent, mget: silent, zrevrangebyscore: silent }, localIndex: null, timeoutMs: 150 });
  const began = performance.now();
  await Promise.all(Array.from({ length: 5 }, () => s.of([failedRow("gh-fail-1")], windowOf(all, 5))));
  const took = performance.now() - began;
  assert.ok(took < 450, `five questions took ${Math.round(took)} ms, and one may take 150`);
  const was = asked;
  await s.of([failedRow("gh-fail-1")], windowOf(all, 5));
  assert.equal(asked, was, "it rests after a read that failed");
});

test("a person's own question reads on while a failed read rests, so no bulk Retry offers work that was done (#1883)", async () => {
  const all = [ownRec(), doneRec(), ...others(20)];
  const m = mirrorOf(all);
  const s = makeSuperseded({ redis: m.redis, localIndex: null });
  m.fail = (name) => name === "own";
  const rows = [failedRow("gh-fail-1")];
  assert.equal((await s.of(rows, windowOf(all, 5))).size, 0);
  m.fail = null;
  assert.equal((await s.of(rows, windowOf(all, 5))).size, 0, "the snapshot's rests");
  assert.equal((await s.of(rows, windowOf(all, 5), { always: true })).size, 1);
});

test("this host's files are taken once a question: an index that is due again during the reads is not walked in one go (#1883)", async () => {
  const all = [ownRec(), doneRec(), ...others(20)];
  let taken = 0;
  const s = makeSuperseded({ redis: mirrorOf(all).redis, localIndex: { async ready() {}, records() { taken += 1; return { records: [] }; } } });
  assert.equal((await s.of([failedRow("gh-fail-1")], windowOf(all, 5))).size, 1);
  assert.equal(taken, 1);
});

test("the files of this host are read through the index's own pace, never in one go (#1883)", async () => {
  const order = [];
  const all = [ownRec(), doneRec()];
  const s = makeSuperseded({ redis: null, localIndex: { async ready() { order.push("ready"); }, records() { order.push("records"); return { records: all }; } } });
  assert.equal((await s.of([failedRow("gh-fail-1")], { runs: [], mirror: "off", partial: null })).size, 1);
  assert.equal(order[0], "ready");
});

test("this host's own files answer where there is no mirror (#1883)", async () => {
  const all = [ownRec(), doneRec(), ...others(20)];
  const s = makeSuperseded({ redis: null, localIndex: { records: () => ({ records: all }) } });
  assert.deepEqual([...await s.of([failedRow("gh-fail-1")], { runs: newest(all, 5), mirror: "off", partial: null, whole: false })], [["gh-fail-1", "gh-done-1"]]);
});

const URL_ = process.env.VALKEY_TEST_URL;
test("on a real Valkey: the snapshot and a bulk Retry leave out a job whose work was done, with 1,000 newer runs than both (#1883, VALKEY_TEST_URL)", { skip: URL_ ? false : "needs VALKEY_TEST_URL", timeout: 60_000 }, async () => {
  const { Redis } = await import("ioredis");
  const prefix = `pd1883-${process.pid}-${Date.now()}:`;
  const redis = new Redis(URL_, { keyPrefix: prefix, maxRetriesPerRequest: 1 });
  const now = T + 3 * 86_400_000;
  const all = [ownRec(1), doneRec(1), ownRec(2), ...others(WIDE_RUNS + SUPERSEDED_PAGE + 20)];
  const pipe = redis.pipeline();
  for (const r of all) pipe.set(runRecordKey(r.jobId), JSON.stringify(r), "PX", 600_000).zadd(RUNS_INDEX, Date.parse(r.endedAt), r.jobId);
  await pipe.exec();
  const logsDir = tempDir("pd-1883-");
  const failed = [1, 2].map((n) => ({ id: `gh-fail-${n}`, attemptsMade: 1, finishedOn: T, failedReason: "x", data: {} }));
  const queue = (_c, opts) => ({
    name: opts?.name ?? "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return { waiting: 0, active: 0, paused: 0, delayed: 0, failed: 2 }; },
    async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed(a, b) { return failed.slice(a, b + 1); }, async close() {},
  });
  const reader = createFleetReader({ valkeyUrl: URL_, logsDir, triggersPath: join(logsDir, "none.json") }, {
    makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [] }), nowFn: () => now, readOnly: true,
  });
  try {
    const rows = (await reader.snapshot()).failed.rows;
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.jobId, r.supersededBy])), { "gh-fail-1": "gh-done-1", "gh-fail-2": null });
    assert.deepEqual([...await reader.supersededOf([failedRow("gh-fail-1"), failedRow("gh-fail-2")])], [["gh-fail-1", "gh-done-1"]]);
  } finally {
    const left = await redis.keys(`${prefix}*`);
    if (left.length > 0) await redis.del(...left.map((k) => k.slice(prefix.length)));
    await reader.dispose();
    redis.disconnect();
  }
});

test("the list of failed jobs says what could not be read, and holds a reason outside the catalog back from an agent (#1885)", async () => {
  const { getFailed } = await import("../src/console/failed-api.mjs");
  const jobs = ["gh-a", "gh-b", "gh-c"].map((jobId, i) => ({ jobId, queue: "pi-jobs", kind: "github", attemptsMade: 1, finishedOn: 1_000 + i }));
  const ask = async (role, { superseded = async () => new Map([["gh-a", "gh-z"]]), records = async () => Object.assign(new Map([["gh-a", { reason: "worker-error" }], ["gh-b", { reason: "acme-customer-word" }]]), { unread: new Set(["gh-c"]) }) } = {}) => {
    const fleet = { supersededOf: superseded, recordsOfRuns: records };
    return (await getFailed({ session: { role }, searchParams: new URLSearchParams(), deps: { actionDeps: { rm: { listFailedJobs: async () => ({ jobs, more: 2, examinedAll: true }) }, paths: { valkeyUrl: "redis://unused" }, fleet } }, json: (status, body) => ({ status, body }) })).body;
  };
  const why = (got) => got.jobs.map((j) => [j.reason, j.reasonHeld === true, j.reasonUnread === true]);
  const agent = await ask("agent"), person = await ask("operator");
  assert.deepEqual(why(agent), [["worker-error", false, false], [null, true, false], [null, false, true]]);
  assert.deepEqual(why(person), [["worker-error", false, false], ["acme-customer-word", false, false], [null, false, true]]);
  assert.deepEqual([agent.count, agent.more, Object.hasOwn(agent, "laterRunsUnread"), agent.jobs.map((j) => j.laterRun)], [5, 2, false, ["gh-z", null, null]]);
  const blind = await ask("agent", { superseded: async () => null, records: async () => { throw new Error("down"); } });
  assert.deepEqual([blind.laterRunsUnread, blind.jobs.some((j) => Object.hasOwn(j, "laterRun")), blind.jobs.every((j) => j.reasonUnread)], [true, false, true]);
});
