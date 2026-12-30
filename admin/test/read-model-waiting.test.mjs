import { test } from "node:test";
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createFleetReader, readWaiting, readWaitingRow, RUN_ID_RE, WAITING_DISCOVERY_TTL_MS, WAITING_DUE_GRACE_MS, WAITING_PER_LIST_MAX, WAITING_QUEUES_MAX, WAITING_STATES, WAITING_TTL_MS } from "../src/read-model.mjs";
import { stateOf } from "../src/console/live.mjs";
import { discoverHostQueuesReporting } from "@edgehero/pi-dispatch/queue";
import { DEFER_BUCKETS, DEFER_ID_RE, DEFER_TIME_MAX_MS, deferHsetArgs, deferKey } from "@edgehero/pi-dispatch/defer-reasons";

/**
 * Issue #737: the waiting jobs and why each waits, read from the worker's own records and BullMQ's ids and scores alone.
 * The property that matters most is what is NOT read: a waiting forge job's `data` holds the issue's title and body, so
 * the fake below records every command, and the job hashes carry a secret in every field the reader must never ask for.
 * The score decoding against a real Valkey is read-model-waiting.valkey.test.mjs's.
 */

const AT = Date.parse("2026-10-14T12:00:00.000Z");
const SECRET = "SECRET ISSUE BODY";

/**
 * An in-memory Valkey of zsets, lists, hashes and sets, every command logged; `pipeline()` logs each exec. `hexists`
 * adds that command, which a client without it (the default here) lacks.
 */
function fakeValkey({ hexists = false } = {}) {
  const zsets = new Map();
  const lists = new Map();
  const hashes = new Map();
  const sets = new Map();
  const log = [];
  const execs = [];
  const run = {
    zrange(key, start, stop, withScores) {
      const z = [...(zsets.get(key) ?? [])].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
      const slice = z.slice(start, stop + 1);
      return withScores === "WITHSCORES" ? slice.flatMap(([m, s]) => [m, String(s)]) : slice.map(([m]) => m);
    },
    lrange(key, start, stop) {
      const l = lists.get(key) ?? [];
      const n = l.length;
      const a = start < 0 ? Math.max(0, n + start) : start;
      const b = stop < 0 ? n + stop : Math.min(stop, n - 1);
      return l.slice(a, b + 1);
    },
    hget(key, field) {
      const h = hashes.get(key);
      return h && Object.hasOwn(h, field) ? h[field] : null;
    },
    hmget(key, ...fields) {
      const h = hashes.get(key);
      return fields.map((f) => (h && Object.hasOwn(h, f) ? h[f] : null));
    },
    hgetall(key) {
      return { ...(hashes.get(key) ?? {}) };
    },
    smembers(key) {
      return [...(sets.get(key) ?? [])];
    },
    zscore(key, member) {
      const hit = (zsets.get(key) ?? []).find(([m]) => m === member);
      return hit ? String(hit[1]) : null;
    },
  };
  if (hexists) {
    run.hexists = (key, field) => {
      const h = hashes.get(key);
      return h && Object.hasOwn(h, field) ? 1 : 0;
    };
  }
  const redis = {
    log,
    execs,
    direct: 0,
    pipeline() {
      const queued = [];
      const p = {};
      for (const cmd of Object.keys(run)) {
        p[cmd] = (...args) => {
          queued.push([cmd, args]);
          return p;
        };
      }
      p.exec = async () => {
        execs.push(queued.length);
        return queued.map(([cmd, args]) => {
          log.push([cmd, ...args]);
          try {
            return [null, run[cmd](...args)];
          } catch (err) {
            return [err, null];
          }
        });
      };
      return p;
    },
  };
  for (const cmd of Object.keys(run)) {
    redis[cmd] = async (...args) => {
      redis.direct += 1;
      log.push([cmd, ...args]);
      return run[cmd](...args);
    };
  }
  return {
    redis,
    zadd: (key, member, score) => zsets.set(key, [...(zsets.get(key) ?? []).filter(([m]) => m !== member), [member, score]]),
    lpush: (key, ...ids) => lists.set(key, [...ids.reverse(), ...(lists.get(key) ?? [])]),
    setList: (key, ids) => lists.set(key, [...ids]),
    hset: (key, obj) => hashes.set(key, { ...(hashes.get(key) ?? {}), ...obj }),
    sadd: (key, ...ids) => sets.set(key, new Set([...(sets.get(key) ?? []), ...ids])),
  };
}

/** A queue as the reader takes one: a name and BullMQ's key function. Any job read through it is recorded. */
function fakeQueue(name, asked = []) {
  return {
    name,
    toKey: (type) => `bull:${name}:${type}`,
    async getJob(id) {
      asked.push(["getJob", id]);
      return null;
    },
    async getJobs(...args) {
      asked.push(["getJobs", ...args]);
      return [];
    },
  };
}

/** A job's hash as BullMQ writes one, with a secret in every field the reader must never read. */
function jobHash(fields = {}) {
  return { name: "github", data: JSON.stringify({ title: SECRET, body: SECRET }), opts: JSON.stringify({ attempts: 3, note: SECRET }), stacktrace: `["${SECRET}"]`, returnvalue: SECRET, timestamp: String(AT - 60_000), atm: "0", ...fields };
}

/** Put a job in a state: its hash, and its id in the delayed set (by due), the prioritized set, or a list. */
function addJob(v, queue, jobId, { state = "delayed", dueAt = AT + 60_000, fields = {}, record = null } = {}) {
  v.hset(`bull:${queue}:${jobId}`, jobHash(fields));
  if (state === "delayed") v.zadd(`bull:${queue}:delayed`, jobId, dueAt * 4096 + 1);
  else if (state === "prioritized") v.zadd(`bull:${queue}:prioritized`, jobId, 1);
  else v.lpush(`bull:${queue}:${state === "waiting" ? "wait" : "paused"}`, jobId);
  if (record) {
    // The worker hands BullMQ the record's own `until`, so a current record's `until` is the job's due instant.
    const args = deferHsetArgs({ until: dueAt, ...record });
    const h = {};
    for (let i = 0; i < args.length; i += 2) h[args[i]] = args[i + 1];
    v.hset(deferKey(jobId), h);
  }
}

const rec = (why, extra = {}) => ({ why, at: AT - 1000, project: null, host: "build3", n: "0123456789abcdef", ...extra });

test("readWaiting reads no job's data: every command is a pipelined id, score, short field or the worker's own hash", async () => {
  const v = fakeValkey();
  const asked = [];
  addJob(v, "pi-jobs", "gh-1", { record: rec("host-slot") });
  addJob(v, "pi-jobs", "gh-2", { state: "waiting", fields: { deid: "acme/web#2:triage" } });
  addJob(v, "pi-jobs", "gh-3", { state: "prioritized" });
  addJob(v, "pi-jobs@mini1", "gh-4", { state: "paused" });
  v.hset("wait:job:gh-1", { since: String(AT - 5000), label: "jira", target: SECRET });
  v.sadd("wait:held", "gh-1");
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs", asked), fakeQueue("pi-jobs@mini1", asked)], now: () => AT });
  assert.equal(got.rows.length, 4);
  const banned = new Set(["data", "opts", "stacktrace", "returnvalue"]);
  for (const [cmd, key, ...rest] of v.redis.log) {
    assert.ok(!["scan", "keys", "get"].includes(cmd), `no ${cmd}`);
    if (cmd === "hgetall") assert.ok(!String(key).startsWith("bull:"), `no HGETALL of a job hash: ${key}`);
    if (cmd === "hget" || cmd === "hmget") for (const f of rest) assert.ok(!banned.has(f), `${cmd} ${key} asks for ${f}`);
  }
  assert.deepEqual(asked, [], "no getJob or getJobs: each hydrates the data");
  assert.equal(v.redis.direct, 0, "every command went through a pipeline");
  assert.ok(v.redis.execs.length <= 3, `three rounds at most (${v.redis.execs.length})`);
  assert.ok(!JSON.stringify(got).includes("SECRET"), "nothing secret in the result");
  // The rounds asked exactly the bounded reads the docblock names: one past the bound marks truncation.
  const first = v.redis.log.filter(([cmd]) => cmd === "zrange" || cmd === "lrange");
  assert.deepEqual(first.slice(0, 4), [
    ["zrange", "bull:pi-jobs:delayed", 0, WAITING_PER_LIST_MAX, "WITHSCORES"],
    ["zrange", "bull:pi-jobs:prioritized", 0, WAITING_PER_LIST_MAX],
    ["lrange", "bull:pi-jobs:wait", -(WAITING_PER_LIST_MAX + 1), -1],
    ["lrange", "bull:pi-jobs:paused", -(WAITING_PER_LIST_MAX + 1), -1],
  ]);
  assert.deepEqual(Object.keys(got.rows[0]), ["jobId", "queue", "state", "bucket", "why", "known", "dueAt", "queuedAt", "recordedAt", "untilAt", "resetAt", "project", "projectFrom", "host", "holder", "endpoint", "budgetWhy", "trigger", "attempt", "attempts", "attemptsMade", "stalled", "kind", "item", "recovery", "schedulerNext", "held"], "the row is a closed set of keys");
  assert.deepEqual(Object.keys(got).sort(), ["at", "byBucket", "byQueue", "queuesCut", "rows", "scheduled", "truncated"]);
  assert.deepEqual([...WAITING_STATES], ["delayed", "waiting", "prioritized", "paused"]);
});

test("readWaiting: each bucket from the worker's record, a hold with no record, no record at all, the lists, and a reason this console does not know", async () => {
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-slot", { dueAt: AT + 1000, record: rec("host-slot") });
  addJob(v, "pi-jobs", "gh-run", { dueAt: AT + 2000, record: rec("chained", { holder: "gh-parent" }) });
  addJob(v, "pi-jobs", "gh-check", { dueAt: AT + 3000, record: rec("wait-hold") });
  addJob(v, "pi-jobs", "gh-retry", { dueAt: AT + 4000, fields: { atm: "1" }, record: rec("retry", { attempt: 2, attempts: 3 }) });
  addJob(v, "pi-jobs", "gh-pause", { dueAt: AT + 5000, record: rec("pause-window") });
  addJob(v, "pi-jobs", "gh-ready", { dueAt: AT + 6000, record: rec("podman-restart") });
  addJob(v, "pi-jobs", "gh-held", { dueAt: AT + 7000 });
  addJob(v, "pi-jobs", "gh-none", { dueAt: AT + 8000 });
  addJob(v, "pi-jobs", "gh-new", { dueAt: AT + 9000 });
  v.hset(deferKey("gh-new"), { why: "newer-reason", at: String(AT), until: String(AT + 9000) });
  addJob(v, "pi-jobs", "gh-wait", { state: "waiting" });
  addJob(v, "pi-jobs", "gh-prio", { state: "prioritized" });
  addJob(v, "pi-jobs", "gh-paused", { state: "paused" });
  v.hset("wait:job:gh-held", { since: String(AT - 10_000), label: "jira + after 2026-10-15T09:00:00Z", checks: "3", after: String(AT + 3_600_000), "a:jira": `hold:${AT - 60_000}` });
  // A member whose hash is gone is no hold (and is not pruned: this reader writes nothing).
  v.sadd("wait:held", "gh-held", "gh-none");
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  const by = Object.fromEntries(got.rows.map((r) => [r.jobId, r]));
  assert.deepEqual(
    Object.fromEntries(got.rows.map((r) => [r.jobId, [r.bucket, r.why, r.known]])),
    {
      "gh-slot": ["slot", "host-slot", true],
      "gh-run": ["run", "chained", true],
      "gh-check": ["check", "wait-hold", true],
      "gh-retry": ["retry", "retry", true],
      "gh-pause": ["pause", "pause-window", true],
      "gh-ready": ["ready", "podman-restart", true],
      "gh-held": ["check", null, false],
      "gh-none": ["none", null, false],
      // A reason a newer worker recorded and this console has no words for: its own bucket, never "no reason recorded".
      "gh-new": ["unknown", "newer-reason", false],
      "gh-wait": ["slot", null, false],
      "gh-prio": ["slot", null, false],
      "gh-paused": ["paused", null, false],
    },
  );
  assert.equal(by["gh-run"].holder, "gh-parent");
  assert.deepEqual([by["gh-retry"].attempt, by["gh-retry"].attempts, by["gh-retry"].attemptsMade], [2, 3, 1]);
  assert.deepEqual([by["gh-slot"].host, by["gh-slot"].untilAt, by["gh-slot"].recordedAt, by["gh-slot"].dueAt], ["build3", AT + 1000, AT - 1000, AT + 1000]);
  assert.deepEqual(by["gh-held"].held, { since: AT - 10_000, label: "jira + after 2026-10-15T09:00:00Z", checks: 3, after: AT + 3_600_000, answers: [{ profile: "jira", answer: "hold", at: AT - 60_000 }], from: null });
  assert.equal(by["gh-none"].held, null, "a stale member is no hold");
  assert.equal(by["gh-wait"].dueAt, null, "only a delayed job has a due instant");
  assert.equal(v.redis.log.filter(([cmd]) => cmd === "srem").length, 0);
  const counts = Object.fromEntries(DEFER_BUCKETS.map((b) => [b, got.rows.filter((r) => r.bucket === b).length]));
  assert.deepEqual(got.byBucket, counts);
  assert.deepEqual(got.byBucket, { slot: 3, run: 1, check: 2, retry: 1, pause: 1, ready: 1, paused: 1, due: 0, unknown: 1, none: 1 }, "the unknown reason is counted apart from none");
  assert.deepEqual(got.byQueue, [{ queue: "pi-jobs", inLine: 12, scheduled: 0, truncated: false }]);
});

test("readWaiting: a scheduler's next run is scheduled, not in line; a repeat: job a gate deferred after the next was minted is in line, waiting since its slot", async () => {
  const v = fakeValkey();
  const next = AT + 3_600_000;
  const slot = AT - 600_000;
  v.zadd("bull:pi-jobs:repeat", "nightly", next);
  addJob(v, "pi-jobs", `repeat:nightly:${next}`, { dueAt: next, fields: { name: "local", rjk: "nightly", timestamp: String(AT - 3_000_000) } });
  addJob(v, "pi-jobs", `repeat:nightly:${slot}`, { dueAt: AT + 30_000, fields: { name: "local", rjk: "nightly", timestamp: String(slot - 3_600_000) }, record: rec("host-slot") });
  // The scheduler's next run that its slot reached while no worker was free: in the wait list, and BullMQ's next still.
  v.zadd("bull:pi-jobs:repeat", "hourly", AT - 1000);
  addJob(v, "pi-jobs", `repeat:hourly:${AT - 1000}`, { state: "waiting", fields: { name: "local", rjk: "hourly", timestamp: String(AT - 3_601_000) } });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(got.scheduled, [{ jobId: `repeat:nightly:${next}`, queue: "pi-jobs", schedulerId: "nightly", dueAt: next }]);
  const deferred = got.rows.find((r) => r.jobId === `repeat:nightly:${slot}`);
  assert.equal(deferred.bucket, "slot");
  assert.equal(deferred.schedulerNext, false);
  assert.equal(deferred.queuedAt, slot, "queued since its slot, not since the run before minted it");
  const due = got.rows.find((r) => r.jobId === `repeat:hourly:${AT - 1000}`);
  assert.equal(due.schedulerNext, true, "in line, and still the one BullMQ refuses to remove");
  assert.deepEqual(got.byQueue, [{ queue: "pi-jobs", inLine: 2, scheduled: 1, truncated: false }]);
  assert.equal(got.byBucket.slot, 2, "the scheduled run is not counted in line");
});

test("readWaiting: a hand-fired manual: run is never a scheduler's next run, and waits since its own enqueue, never a slot", async () => {
  const v = fakeValkey();
  const minute = AT - 600_000;
  // Even with a scheduler key in its hash and the scheduler's score equal to its number, a `manual:` run is no slot.
  v.zadd("bull:pi-jobs:repeat", "nightly", minute);
  addJob(v, "pi-jobs", `manual:nightly:${minute}`, { dueAt: AT + 30_000, fields: { name: "local", rjk: "nightly", timestamp: String(minute - 3_600_000) }, record: rec("host-slot") });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(got.scheduled, []);
  const row = got.rows.find((r) => r.jobId === `manual:nightly:${minute}`);
  assert.equal(row.schedulerNext, false);
  assert.equal(row.queuedAt, minute - 3_600_000, "its hash's enqueue instant, not its number");
});

test("readWaiting: a paused queue's lists and its prioritized set wait on the pause; a running queue's prioritized jobs wait for a slot", async () => {
  const v = fakeValkey();
  addJob(v, "pi-jobs@mini1", "gh-p1", { state: "paused" });
  addJob(v, "pi-jobs@mini1", "gh-p2", { state: "prioritized" });
  v.hset("bull:pi-jobs@mini1:meta", { paused: "1" });
  addJob(v, "pi-jobs", "gh-r1", { state: "prioritized" });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs"), fakeQueue("pi-jobs@mini1")], now: () => AT });
  assert.deepEqual(got.rows.map((r) => [r.jobId, r.state, r.bucket]).sort(), [["gh-p1", "paused", "paused"], ["gh-p2", "prioritized", "paused"], ["gh-r1", "prioritized", "slot"]]);
});

/** Make the fake answer the look at `queue`'s paused flag with `error`, as a pipeline hands one command's failure. */
function flagAnswersWith(v, queue, error) {
  const pipeline = v.redis.pipeline.bind(v.redis);
  v.redis.pipeline = () => {
    const p = pipeline();
    const exec = p.exec;
    p.exec = async () => {
      const from = v.redis.log.length;
      const out = await exec();
      return out.map((pair, i) => (["hget", "hexists"].includes(v.redis.log[from + i][0]) && v.redis.log[from + i][1] === `bull:${queue}:meta` ? [error, null] : pair));
    };
    return p;
  };
}

/** Make the fake answer every read of `key` with `error`, as a pipeline hands one command's failure. */
function keyAnswersWith(v, key, error) {
  const pipeline = v.redis.pipeline.bind(v.redis);
  v.redis.pipeline = () => {
    const p = pipeline();
    const exec = p.exec;
    p.exec = async () => {
      const from = v.redis.log.length;
      const out = await exec();
      return out.map((pair, i) => (v.redis.log[from + i][1] === key ? [error, null] : pair));
    };
    return p;
  };
}

// Issue #1036: a list Valkey answered with an error read as an EMPTY list, so the jobs in it were in no row and no
// count, and nothing said so: "nothing is waiting" over a job that waits.
test("readWaiting: a queue one of whose four lists was not read is named with the reply's code, its rows are a floor, and the jobs of its other lists are still rows (#1036)", async () => {
  const wrongtype = () => Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" });
  const LISTS = [["wait", "waiting"], ["paused", "paused"], ["prioritized", "prioritized"], ["delayed", "delayed"]];
  for (const [list, lost] of LISTS) {
    const v = fakeValkey();
    for (const [, state] of LISTS) addJob(v, "pi-jobs@hostb", `gh-${state}`, { state });
    addJob(v, "pi-jobs", "gh-shared", { state: "waiting" });
    keyAnswersWith(v, `bull:pi-jobs@hostb:${list}`, wrongtype());
    const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs"), fakeQueue("pi-jobs@hostb")], now: () => AT });
    assert.deepEqual(got.listsUnread, [{ queue: "pi-jobs@hostb", error: "WRONGTYPE" }], list);
    assert.deepEqual(got.byQueue.map((q) => [q.queue, q.inLine, q.truncated, q.listsUnread === true]), [["pi-jobs", 1, false, false], ["pi-jobs@hostb", 3, true, true]], `${list}: the queue's three other jobs are rows, and its rows are a floor`);
    assert.equal(got.truncated, true, `${list}: so the read's rows are a floor`);
    assert.deepEqual(got.rows.map((r) => r.jobId).sort(), ["gh-shared", ...LISTS.map(([, state]) => `gh-${state}`).filter((id) => id !== `gh-${lost}`)].sort(), `${list}: the job in the list that was not read is in no row`);
    assert.equal(Object.hasOwn(got, "pausedUnread"), false, `${list}: the paused flag was read, and is not named`);
    assert.ok(!JSON.stringify(got).includes("Operation against"), "the reply's code alone");
  }
  // Two lists of one queue: one entry, the first code. A list that got no answer has none.
  const two = fakeValkey();
  addJob(two, "pi-jobs", "gh-a", { state: "waiting" });
  keyAnswersWith(two, "bull:pi-jobs:wait", new Error("Command timed out"));
  keyAnswersWith(two, "bull:pi-jobs:paused", wrongtype());
  const both = await readWaiting(two.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual([both.listsUnread, both.rows, both.truncated], [[{ queue: "pi-jobs", error: "WRONGTYPE" }], [], true], "no row, and never a whole count of none");
  const silent = fakeValkey();
  addJob(silent, "pi-jobs", "gh-a", { state: "waiting" });
  keyAnswersWith(silent, "bull:pi-jobs:wait", new Error("Command timed out"));
  assert.deepEqual((await readWaiting(silent.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT })).listsUnread, [{ queue: "pi-jobs", error: null }]);
  // Read whole: no such key, on the read or on a queue.
  const whole = fakeValkey();
  addJob(whole, "pi-jobs", "gh-ok", { state: "waiting" });
  const fine = await readWaiting(whole.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual([Object.hasOwn(fine, "listsUnread"), Object.hasOwn(fine.byQueue[0], "listsUnread"), fine.truncated], [false, false, false]);
  // One delayed job's row, the cancel planner's read: its due instant not read is a row not read, never a job with none.
  const one = fakeValkey();
  addJob(one, "pi-jobs", "gh-d1", { state: "delayed" });
  assert.ok((await readWaitingRow(one.redis, { q: fakeQueue("pi-jobs"), jobId: "gh-d1", state: "delayed", now: () => AT })).row, "the control: read, it is a row");
  keyAnswersWith(one, "bull:pi-jobs:delayed", wrongtype());
  assert.deepEqual(await readWaitingRow(one.redis, { q: fakeQueue("pi-jobs"), jobId: "gh-d1", state: "delayed", now: () => AT }), { unreachable: true });
});

// Issue #1036: the waiting read is the only read that looks at the paused flag of a queue the registry does not name,
// and a look Valkey answered with an error read as "not paused".
test("readWaiting: a queue whose paused flag Valkey answered with an error is named with the code, and its jobs in the wait list and the prioritized set are in neither the slot nor the paused bucket (#1036)", async () => {
  const v = fakeValkey();
  addJob(v, "pi-jobs@gone", "gh-w1", { state: "waiting" });
  addJob(v, "pi-jobs@gone", "gh-w2", { state: "prioritized" });
  addJob(v, "pi-jobs@gone", "gh-w3", { state: "paused" });
  addJob(v, "pi-jobs@gone", "gh-w4", { state: "delayed", record: rec("retry", { attempt: 2, attempts: 3 }) });
  addJob(v, "pi-jobs", "gh-r1", { state: "waiting" });
  flagAnswersWith(v, "pi-jobs@gone", Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }));
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs"), fakeQueue("pi-jobs@gone")], now: () => AT });
  assert.deepEqual(got.pausedUnread, [{ queue: "pi-jobs@gone", error: "WRONGTYPE" }]);
  assert.deepEqual(got.byQueue.map((q) => [q.queue, q.inLine, q.pausedUnread === true]), [["pi-jobs", 1, false], ["pi-jobs@gone", 4, true]], "its rows are kept: the jobs are there and wait");
  const by = Object.fromEntries(got.rows.map((r) => [r.jobId, [r.state, r.bucket, r.pausedUnknown === true]]));
  assert.deepEqual(by, {
    "gh-w1": ["waiting", "unknown", true],
    "gh-w2": ["prioritized", "unknown", true],
    "gh-w3": ["paused", "paused", false],
    "gh-w4": ["delayed", "retry", false],
    "gh-r1": ["waiting", "slot", false],
  }, "the paused list says so itself, a delayed job keeps its record's bucket, and the other queue is as read");
  assert.deepEqual([got.byBucket.slot, got.byBucket.paused, got.byBucket.unknown, got.byBucket.retry], [1, 1, 2, 1]);
  assert.ok(!JSON.stringify(got).includes("Operation against"), "the reply's code alone");
  // A look that got no answer is the same unknown, with no code.
  const silent = fakeValkey();
  addJob(silent, "pi-jobs", "gh-s1", { state: "waiting" });
  flagAnswersWith(silent, "pi-jobs", new Error("Command timed out"));
  const none = await readWaiting(silent.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual([none.pausedUnread, none.rows.map((r) => [r.bucket, r.pausedUnknown])], [[{ queue: "pi-jobs", error: null }], [["unknown", true]]]);
  // Read whole: no such key, on the read or on a row.
  const whole = fakeValkey();
  addJob(whole, "pi-jobs", "gh-ok", { state: "waiting" });
  const fine = await readWaiting(whole.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual([Object.hasOwn(fine, "pausedUnread"), Object.hasOwn(fine.byQueue[0], "pausedUnread"), Object.hasOwn(fine.rows[0], "pausedUnknown"), fine.rows[0].bucket], [false, false, false, "slot"]);
  // One job's row, the cancel planner's read, by the same rule.
  const one = await readWaitingRow(v.redis, { q: fakeQueue("pi-jobs@gone"), jobId: "gh-w1", state: "waiting", now: () => AT });
  assert.deepEqual([one.row.bucket, one.row.pausedUnknown], ["unknown", true]);
});

test("readWaiting: the project from the record, a forge job's dedup id, a cron trigger's folder, or not known", async () => {
  const v = fakeValkey();
  const projects = [{ id: "shop", members: ["github:acme/web"] }, { id: "ops", members: ["/srv/ops"] }];
  const triggers = [{ type: "cron", id: "nightly", folder: "/srv/ops" }, { type: "label", id: null }];
  addJob(v, "pi-jobs", "gh-rec", { record: rec("host-slot", { project: "billing" }), fields: { deid: "acme/web#1:triage" } });
  addJob(v, "pi-jobs", "gh-deid", { state: "waiting", fields: { deid: "acme/web#12:triage" } });
  addJob(v, "pi-jobs", "gh-other-forge", { state: "waiting", fields: { name: "gitlab", deid: "acme/web!3:triage" } });
  addJob(v, "pi-jobs", "manual:nightly:1760443200000", { state: "waiting", fields: { name: "local" } });
  addJob(v, "pi-jobs", "local-ab12", { state: "waiting", fields: { name: "local" } });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT, projects, triggers: { triggers } });
  const by = Object.fromEntries(got.rows.map((r) => [r.jobId, [r.project, r.projectFrom]]));
  assert.deepEqual(by, {
    "gh-rec": ["billing", "record"],
    "gh-deid": ["shop", "deid"],
    "gh-other-forge": [null, null],
    "manual:nightly:1760443200000": ["ops", "trigger"],
    "local-ab12": [null, null],
  });
  const none = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(none.rows.map((r) => r.projectFrom).sort(), ["record", null, null, null, null].sort(), "without the projects, only the record names one");
});

test("issue #1357: a waiting job names the item its work record is kept under, lower case whatever the webhook wrote, and a job on none names none", async () => {
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-cased", { state: "waiting", fields: { deid: "Acme/Web#14:triage" } });
  addJob(v, "pi-jobs", "gl-mr", { state: "waiting", fields: { name: "gitlab", deid: "Group/Sub/API!3:review" } });
  addJob(v, "pi-jobs", "gh-recovery", { state: "waiting" });
  addJob(v, "pi-jobs", "gh-odd", { state: "waiting", fields: { deid: "acme/web#12 or so:triage" } });
  addJob(v, "pi-jobs", "local-ab12", { state: "waiting", fields: { name: "local", deid: "acme/web#1:triage" } });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(Object.fromEntries(got.rows.map((r) => [r.jobId, r.item])), { "gh-cased": "github:acme/web#14", "gl-mr": "gitlab:group/sub/api!3", "gh-recovery": null, "gh-odd": null, "local-ab12": null });
});

test("readWaiting: a record whose span disagrees with the job's due instant is an earlier episode's, read as no reason recorded", async () => {
  const v = fakeValkey();
  const due = AT + 60_000;
  // A deferral: BullMQ was handed the record's own `until`.
  addJob(v, "pi-jobs", "gh-exact", { dueAt: due, record: rec("host-slot", { until: due }) });
  // A retry: BullMQ's own clock, a little after the record's `until`.
  addJob(v, "pi-jobs", "gh-retry", { dueAt: due, record: rec("retry", { until: due - 2_000, attempt: 2, attempts: 3 }) });
  // A past instant the move clamped to its own clock: the due is just after the record was written.
  addJob(v, "pi-jobs", "gh-clamped", { dueAt: AT + 1_500, record: rec("pause-window", { at: AT, until: AT - 30_000 }) });
  // An earlier episode's record, still alive inside its slack, beside a due that is not its own: either way out.
  addJob(v, "pi-jobs", "gh-stale-early", { dueAt: due, record: rec("host-slot", { until: due - 5_001 }) });
  addJob(v, "pi-jobs", "gh-stale-late", { dueAt: due, record: rec("chained", { at: due - 70_000, until: due - 60_000, holder: "gh-parent" }) });
  addJob(v, "pi-jobs", "gh-stale-ahead", { dueAt: due, record: rec("host-slot", { at: AT, until: due + 5_001 }) });
  // A stale record on a held job: the hold still says why.
  addJob(v, "pi-jobs", "gh-stale-held", { dueAt: due, record: rec("host-slot", { until: due - 600_000, at: due - 660_000 }) });
  v.hset("wait:job:gh-stale-held", { since: String(AT - 1000) });
  v.sadd("wait:held", "gh-stale-held");
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  const by = Object.fromEntries(got.rows.map((r) => [r.jobId, [r.bucket, r.why, r.untilAt, r.holder]]));
  assert.deepEqual(by, {
    "gh-exact": ["slot", "host-slot", due, null],
    "gh-retry": ["retry", "retry", due - 2_000, null],
    "gh-clamped": ["pause", "pause-window", AT - 30_000, null],
    "gh-stale-early": ["none", null, null, null],
    "gh-stale-late": ["none", null, null, null],
    "gh-stale-ahead": ["none", null, null, null],
    "gh-stale-held": ["check", null, null, null],
  });
});

test("readWaiting: hostile values in the record, the job hash, the hold and the lists are dropped, never shown", async () => {
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-bad", { dueAt: AT + 1, fields: { name: "<script>", atm: "x", stc: "-1", timestamp: "1e12" } });
  v.hset(deferKey("gh-bad"), { why: "host-slot", at: "12abc", until: String(AT + 1), project: "Shop!", host: "<b>bad</b>", holder: "a b", endpoint: "UPPER", budgetWhy: "Not A Token", trigger: "10000", attempt: "0", attempts: "1001" });
  addJob(v, "pi-jobs", "gh-badwhy", {});
  v.hset(deferKey("gh-badwhy"), { why: "Host Slot\u001b[2J", until: String(AT) });
  v.hset("wait:job:gh-bad", { since: String(AT - 1), label: `jira\u0007`, checks: "many", after: "soon", source: "fax", dateLabel: "pi:after:<b>", "a:jira": `go:${AT}`, "a:bad field": `go:${AT}`, "a:x": "maybe:1", "a:y": "hold:abc", "a:z": `fault:${AT - 5}`, "a:a1": `refuse:${AT}`, "a:b2": `unclear:${AT}`, "a:c3": `go:${AT}` });
  v.sadd("wait:held", "gh-bad");
  v.zadd("bull:pi-jobs:delayed", "bad id with spaces", AT * 4096);
  v.lpush("bull:pi-jobs:wait", "x".repeat(201));
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(got.rows.map((r) => r.jobId).sort(), ["gh-bad", "gh-badwhy"], "an id outside the job-id charset is no row");
  assert.equal(got.truncated, true, "and the read that met one is a floor");
  const bad = got.rows.find((r) => r.jobId === "gh-bad");
  assert.deepEqual(
    [bad.kind, bad.attemptsMade, bad.stalled, bad.queuedAt, bad.recordedAt, bad.untilAt, bad.project, bad.host, bad.holder, bad.endpoint, bad.budgetWhy, bad.trigger, bad.attempt, bad.attempts],
    [null, null, null, null, null, AT + 1, null, null, null, null, null, null, null, null],
  );
  assert.equal(bad.bucket, "slot", "the reason itself was good");
  assert.deepEqual(bad.held, {
    since: AT - 1,
    label: null,
    checks: 0,
    after: null,
    // At most four, sorted by profile, each with an answer the worker writes and a decimal instant.
    answers: [{ profile: "a1", answer: "refuse", at: AT }, { profile: "b2", answer: "unclear", at: AT }, { profile: "c3", answer: "go", at: AT }, { profile: "jira", answer: "go", at: AT }],
    // Issue #1126: a source no worker writes, and a date label outside the quotable charset, name no source.
    from: null,
  });
  const badwhy = got.rows.find((r) => r.jobId === "gh-badwhy");
  assert.deepEqual([badwhy.why, badwhy.known, badwhy.bucket], [null, false, "none"], "a reason outside the charset is none at all");
  assert.ok(RUN_ID_RE.source === DEFER_ID_RE.source, "the leaf's id rule is the reader's");
});

test("readWaiting: each list is read to its bound, one more marks the queue truncated, and the rows kept are the soonest due and the oldest", async () => {
  const v = fakeValkey();
  for (let i = 0; i <= WAITING_PER_LIST_MAX; i += 1) {
    addJob(v, "pi-jobs", `gh-d${i}`, { dueAt: AT + i * 1000, fields: { timestamp: String(AT - 10_000_000 + i) } });
    // Pushed oldest first, as BullMQ adds them: the oldest ends at the list's right.
    addJob(v, "pi-jobs", `gh-w${i}`, { state: "waiting", fields: { timestamp: String(AT - 5_000_000 + i) } });
  }
  addJob(v, "pi-jobs@mini1", "gh-small", { state: "waiting" });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs"), fakeQueue("pi-jobs@mini1")], now: () => AT });
  const ids = new Set(got.rows.map((r) => r.jobId));
  assert.equal(got.rows.filter((r) => r.queue === "pi-jobs").length, 2 * WAITING_PER_LIST_MAX);
  assert.ok(ids.has("gh-d0") && !ids.has(`gh-d${WAITING_PER_LIST_MAX}`), "the delayed set keeps its soonest due");
  assert.ok(ids.has("gh-w0") && !ids.has(`gh-w${WAITING_PER_LIST_MAX}`), "the wait list keeps its oldest");
  assert.equal(got.truncated, true);
  assert.deepEqual(got.byQueue.map((q) => [q.queue, q.truncated]), [["pi-jobs", true], ["pi-jobs@mini1", false]]);
  assert.equal(got.rows[0].jobId, "gh-d0", "oldest queued first");
  const exact = fakeValkey();
  for (let i = 0; i < WAITING_PER_LIST_MAX; i += 1) addJob(exact, "pi-jobs", `gh-e${i}`, { state: "prioritized" });
  const full = await readWaiting(exact.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.equal(full.rows.length, WAITING_PER_LIST_MAX);
  assert.equal(full.truncated, false, "exactly the bound is whole");
});

test("readWaiting: a member that is no run id is no row, and makes its queue's read a floor, never a whole count that misses it", async () => {
  // A cron trigger's run id is repeat:<id>:<ms>, so a legal 190-character id mints a 211-character one; anything with the
  // Valkey's URL can push a member of its own. Each of the four lists, one queue each, beside a queue read whole.
  const v = fakeValkey();
  const queues = ["pi-jobs", "pi-jobs@a", "pi-jobs@b", "pi-jobs@c", "pi-jobs@whole"];
  for (const q of queues) addJob(v, q, `gh-ok-${q.length}`, { state: "waiting" });
  v.zadd("bull:pi-jobs:delayed", `repeat:report-${"m".repeat(176)}-weekly:1791460800000`, (AT - 60_000) * 4096);
  v.zadd("bull:pi-jobs@a:prioritized", "bad key!", 1);
  v.lpush("bull:pi-jobs@b:wait", "x".repeat(3000));
  v.lpush("bull:pi-jobs@c:paused", "<b>x</b>");
  const got = await readWaiting(v.redis, { queues: queues.map((q) => fakeQueue(q)), now: () => AT });
  assert.equal(got.rows.length, queues.length, "only the run ids are rows");
  assert.deepEqual(got.byQueue.map((q) => [q.queue, q.truncated]), [["pi-jobs", true], ["pi-jobs@a", true], ["pi-jobs@b", true], ["pi-jobs@c", true], ["pi-jobs@whole", false]]);
  assert.equal(got.truncated, true);
  assert.equal(got.queuesCut, 0, "no queue was cut: the floor is the refused members'");
  const whole = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs@whole")], now: () => AT });
  assert.equal(whole.truncated, false, "a queue whose every member is a run id is read whole");
});

test("readWaiting never throws: an exec that fails or hangs is unreachable, a client without a pipeline is asked direct, no queues read nothing", async () => {
  const failing = { pipeline: () => ({ zrange() {}, lrange() {}, hget() {}, smembers() {}, async exec() { throw new Error("ECONNREFUSED"); } }) };
  assert.deepEqual(await readWaiting(failing, { queues: [fakeQueue("pi-jobs")], now: () => AT }), { unreachable: true });
  const hung = { pipeline: () => ({ zrange() {}, lrange() {}, hget() {}, smembers() {}, exec: () => new Promise(() => {}) }) };
  // The bound's timer is unref'd (a reader's socket keeps a real process alive); here nothing else would, so hold it.
  const alive = setInterval(() => {}, 1000);
  try {
    assert.deepEqual(await readWaiting(hung, { queues: [fakeQueue("pi-jobs")], now: () => AT, timeoutMs: 20 }), { unreachable: true });
  } finally {
    clearInterval(alive);
  }
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-1", { record: rec("host-slot") });
  const direct = { ...v.redis, pipeline: undefined };
  const got = await readWaiting(direct, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(got.rows.map((r) => [r.jobId, r.bucket]), [["gh-1", "slot"]]);
  const empty = await readWaiting(v.redis, { queues: null, now: () => AT });
  assert.deepEqual(empty, { at: AT, rows: [], scheduled: [], byBucket: Object.fromEntries(DEFER_BUCKETS.map((b) => [b, 0])), byQueue: [], truncated: false, queuesCut: 0 });
});

test("readWaitingRow: one job's row by readWaiting's rules, its hold read whatever wait:held says; a scheduler's next and a gone job say so", async () => {
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-1", { dueAt: AT + 5000, record: rec("endpoint", { endpoint: "gpu-a" }) });
  v.hset("wait:job:gh-1", { since: String(AT - 1000), label: "jira" });
  const q = fakeQueue("pi-jobs");
  const { row } = await readWaitingRow(v.redis, { q, jobId: "gh-1", state: "delayed", now: () => AT });
  assert.deepEqual([row.bucket, row.why, row.endpoint, row.dueAt, row.held?.label], ["slot", "endpoint", "gpu-a", AT + 5000, "jira"]);
  const all = await readWaiting(v.redis, { queues: [q], now: () => AT });
  assert.equal(all.rows[0].held, null, "the fleet read asks only wait:held's members");
  v.zadd("bull:pi-jobs:repeat", "nightly", AT + 9000);
  addJob(v, "pi-jobs", `repeat:nightly:${AT + 9000}`, { dueAt: AT + 9000, fields: { rjk: "nightly" } });
  assert.deepEqual(await readWaitingRow(v.redis, { q, jobId: `repeat:nightly:${AT + 9000}`, state: "delayed", now: () => AT }), { scheduled: { jobId: `repeat:nightly:${AT + 9000}`, queue: "pi-jobs", schedulerId: "nightly", dueAt: AT + 9000 } });
  assert.deepEqual(await readWaitingRow(v.redis, { q, jobId: "gh-gone", state: "waiting" }), { gone: true });
  assert.deepEqual(await readWaitingRow(v.redis, { q, jobId: "gh-1", state: "active" }), { gone: true }, "a job that is not waiting has no waiting row");
});

test("readWaiting: a delayed job past its due by more than the grace is due, whatever its record says; at the grace it is not", async () => {
  const v = fakeValkey();
  const edge = AT - WAITING_DUE_GRACE_MS;
  // At the grace exactly: still its record's reason (a free worker takes a due job within about a second).
  addJob(v, "pi-jobs", "gh-edge", { dueAt: edge, record: rec("host-slot", { at: edge - 1000 }) });
  // One millisecond past it: due, its record and its hold notwithstanding.
  addJob(v, "pi-jobs", "gh-late", { dueAt: edge - 1, record: rec("host-slot", { at: edge - 2000 }) });
  addJob(v, "pi-jobs", "gh-late-held", { dueAt: edge - 60_000 });
  v.hset("wait:job:gh-late-held", { since: String(AT - 600_000), label: "jira" });
  v.sadd("wait:held", "gh-late-held");
  addJob(v, "pi-jobs", "gh-late-none", { dueAt: AT - 3_600_000 });
  // A scheduler's next run whose fire time passed with no worker taking it is in line too, never "scheduled".
  const slot = AT - 120_000;
  v.zadd("bull:pi-jobs:repeat", "nightly", slot);
  addJob(v, "pi-jobs", `repeat:nightly:${slot}`, { dueAt: slot, fields: { name: "local", rjk: "nightly", timestamp: String(slot - 3_600_000) } });
  // In the future, or in a list: never due.
  addJob(v, "pi-jobs", "gh-soon", { dueAt: AT + 1000, record: rec("host-slot") });
  addJob(v, "pi-jobs", "gh-wait", { state: "waiting", fields: { timestamp: String(AT - 3_600_000) } });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  const by = Object.fromEntries(got.rows.map((r) => [r.jobId, [r.bucket, r.why]]));
  assert.deepEqual(by, {
    "gh-edge": ["slot", "host-slot"],
    "gh-late": ["due", "host-slot"],
    "gh-late-held": ["due", null],
    "gh-late-none": ["due", null],
    [`repeat:nightly:${slot}`]: ["due", null],
    "gh-soon": ["slot", "host-slot"],
    "gh-wait": ["slot", null],
  });
  assert.equal(got.rows.find((r) => r.jobId === `repeat:nightly:${slot}`).schedulerNext, true, "still the run BullMQ refuses to remove");
  assert.deepEqual(got.scheduled, []);
  assert.equal(got.byBucket.due, 4);
  assert.equal(WAITING_DUE_GRACE_MS, 10_000);
  // The one row's read judges by the clock it is given.
  const q = fakeQueue("pi-jobs");
  assert.equal((await readWaitingRow(v.redis, { q, jobId: "gh-late", state: "delayed", now: () => AT })).row.bucket, "due");
  assert.equal((await readWaitingRow(v.redis, { q, jobId: "gh-late", state: "delayed", now: () => edge - 1 })).row.bucket, "slot");
});

test("readWaiting: a queue's paused field is BullMQ's presence test, so 0 and the empty string are paused too", async () => {
  for (const [flag, want] of [["1", "paused"], ["0", "paused"], ["", "paused"], [null, "slot"]]) {
    const v = fakeValkey();
    addJob(v, "pi-jobs", "gh-1", { state: "waiting" });
    addJob(v, "pi-jobs", "gh-2", { state: "prioritized" });
    if (flag !== null) v.hset("bull:pi-jobs:meta", { paused: flag });
    const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
    assert.deepEqual(got.rows.map((r) => r.bucket), [want, want], JSON.stringify(flag));
    // The one row's read for the cancel's preview says the same: a waiting job in a paused queue waits on the pause.
    assert.equal((await readWaitingRow(v.redis, { q: fakeQueue("pi-jobs"), jobId: "gh-1", state: "waiting", now: () => AT })).row.bucket, want, JSON.stringify(flag));
  }
});

test("readWaiting: a record whose reason fails the charset is no record, so a held job with one waits on its check", async () => {
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-held-bad", { dueAt: AT + 60_000 });
  v.hset(deferKey("gh-held-bad"), { why: "Host Slot", at: String(AT), until: String(AT + 60_000), host: "build3" });
  v.hset("wait:job:gh-held-bad", { since: String(AT - 1000), label: "jira" });
  v.sadd("wait:held", "gh-held-bad");
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(got.rows.map((r) => [r.bucket, r.why, r.known, r.host, r.untilAt]), [["check", null, false, null, null]], "nothing of that hash is read as the worker's");
});

test("readWaiting: a job in a list keeps no reason a record still holds, and its record is not even asked for", async () => {
  const v = fakeValkey();
  // A record left from the deferral before the job was promoted: the job waits for a slot now, not for that.
  addJob(v, "pi-jobs", "gh-promoted", { state: "waiting", record: rec("pause-window") });
  addJob(v, "pi-jobs", "gh-prio", { state: "prioritized", record: rec("chained", { holder: "gh-parent" }) });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(got.rows.map((r) => [r.jobId, r.bucket, r.why, r.untilAt, r.holder]).sort(), [["gh-prio", "slot", null, null, null], ["gh-promoted", "slot", null, null, null]]);
  assert.deepEqual(v.redis.log.filter(([cmd, key]) => cmd === "hmget" && String(key).startsWith("defer:")), [], "no defer HMGET for a job not in the delayed set");
});

test("readWaiting: rows oldest queued first and scheduled runs soonest due first, whatever order the lists hold them in", async () => {
  const v = fakeValkey();
  // The delayed set is ordered by due, the opposite of the queued order here.
  addJob(v, "pi-jobs", "gh-a", { dueAt: AT + 1000, fields: { timestamp: String(AT - 1000) }, record: rec("host-slot") });
  addJob(v, "pi-jobs", "gh-b", { dueAt: AT + 2000, fields: { timestamp: String(AT - 3000) }, record: rec("host-slot") });
  addJob(v, "pi-jobs", "gh-c", { dueAt: AT + 3000, fields: { timestamp: String(AT - 2000) }, record: rec("host-slot") });
  // Two schedulers whose next runs sit in the delayed set in an order their ids would not sort them in.
  v.zadd("bull:pi-jobs:repeat", "zeta", AT + 10_000);
  v.zadd("bull:pi-jobs:repeat", "alpha", AT + 20_000);
  addJob(v, "pi-jobs", `repeat:alpha:${AT + 20_000}`, { dueAt: AT + 20_000, fields: { rjk: "alpha" } });
  addJob(v, "pi-jobs", `repeat:zeta:${AT + 10_000}`, { dueAt: AT + 10_000, fields: { rjk: "zeta" } });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(got.rows.map((r) => r.jobId), ["gh-b", "gh-c", "gh-a"]);
  assert.deepEqual(got.scheduled.map((x) => x.schedulerId), ["zeta", "alpha"]);
  // Equal due instants order by id, so two reads agree.
  const tie = fakeValkey();
  tie.zadd("bull:pi-jobs:repeat", "b", AT + 5000);
  tie.zadd("bull:pi-jobs:repeat", "a", AT + 5000);
  addJob(tie, "pi-jobs", `repeat:b:${AT + 5000}`, { dueAt: AT + 5000, fields: { rjk: "b" } });
  addJob(tie, "pi-jobs", `repeat:a:${AT + 5000}`, { dueAt: AT + 5000, fields: { rjk: "a" } });
  tie.zadd("bull:pi-jobs:delayed", `repeat:b:${AT + 5000}`, (AT + 5000) * 4096);
  tie.zadd("bull:pi-jobs:delayed", `repeat:a:${AT + 5000}`, (AT + 5000) * 4096 + 7);
  assert.deepEqual((await readWaiting(tie.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT })).scheduled.map((x) => x.jobId), [`repeat:a:${AT + 5000}`, `repeat:b:${AT + 5000}`]);
});

test("readWaiting: the row's own facts, each by its rule: a recovery's id, BullMQ's older attempts field, a record with no until, one id in two lists", async () => {
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-run.r1", { state: "waiting" });
  addJob(v, "pi-jobs", "gh-plain", { state: "waiting" });
  // An older BullMQ wrote `attemptsMade`, which its own reader takes before `atm`.
  addJob(v, "pi-jobs", "gh-legacy", { state: "waiting", fields: { attemptsMade: "2", atm: "0" } });
  addJob(v, "pi-jobs", "gh-legacy-atm", { state: "waiting", fields: { atm: "3" } });
  // A record whose until fails its rule has nothing to judge the due by, so it stands.
  addJob(v, "pi-jobs", "gh-no-until", { dueAt: AT + 60_000 });
  v.hset(deferKey("gh-no-until"), { why: "chained", at: String(AT - 1000), until: "soon", holder: "gh-parent" });
  // A job seen in two lists as it moved between them while they were read is one row.
  addJob(v, "pi-jobs", "gh-moving", { dueAt: AT + 5000 });
  v.lpush("bull:pi-jobs:wait", "gh-moving");
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  const by = Object.fromEntries(got.rows.map((r) => [r.jobId, r]));
  assert.deepEqual([by["gh-run.r1"].recovery, by["gh-plain"].recovery], [true, false]);
  assert.deepEqual([by["gh-legacy"].attemptsMade, by["gh-legacy-atm"].attemptsMade], [2, 3]);
  assert.deepEqual([by["gh-no-until"].bucket, by["gh-no-until"].why, by["gh-no-until"].holder, by["gh-no-until"].untilAt], ["run", "chained", "gh-parent", null]);
  assert.equal(got.rows.filter((r) => r.jobId === "gh-moving").length, 1);
  assert.equal(by["gh-moving"].state, "delayed", "the first list read is the one it is shown in");
});

test("readWaiting: hostile ids with a job hash, hostile hold counters, a field that only looks like an answer, and a bound above the most are judged", async () => {
  const v = fakeValkey();
  // An id outside the job-id charset is no row, even with a hash under it.
  addJob(v, "pi-jobs", "<b>x</b>", { state: "waiting" });
  addJob(v, "pi-jobs", "gh-ok", { state: "waiting" });
  // Counters a decimal rule refuses and `Number` would take.
  addJob(v, "pi-jobs", "gh-held", { dueAt: AT + 60_000 });
  v.hset("wait:job:gh-held", { since: String(AT - 1000), checks: "1e3", after: "0x10", "a:jira": `hold:${AT}`, note: `go:${AT}` });
  v.sadd("wait:held", "gh-held");
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  assert.deepEqual(got.rows.map((r) => r.jobId).sort(), ["gh-held", "gh-ok"]);
  const held = got.rows.find((r) => r.jobId === "gh-held").held;
  assert.deepEqual([held.checks, held.after], [0, null]);
  assert.deepEqual(held.answers, [{ profile: "jira", answer: "hold", at: AT }], "only an a: field is a profile's answer");
  for (const [checks, after] of [["16", "1e12"], [" 3", "12abc"]]) {
    v.hset("wait:job:gh-held", { checks, after });
    const again = (await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT })).rows.find((r) => r.jobId === "gh-held").held;
    assert.deepEqual([again.checks, again.after], [checks === "16" ? 16 : 0, null], `${checks} ${after}`);
  }
  // A bound above the most is the most, never a longer read.
  const big = fakeValkey();
  await readWaiting(big.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT, perList: WAITING_PER_LIST_MAX * 5 });
  assert.deepEqual(big.redis.log.find(([cmd]) => cmd === "zrange"), ["zrange", "bull:pi-jobs:delayed", 0, WAITING_PER_LIST_MAX, "WITHSCORES"]);
  const small = fakeValkey();
  await readWaiting(small.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT, perList: 3 });
  assert.deepEqual(small.redis.log.find(([cmd]) => cmd === "zrange"), ["zrange", "bull:pi-jobs:delayed", 0, 3, "WITHSCORES"]);
});

test("readWaiting: a cron trigger's folder names the project, never another trigger type's that shares its id", async () => {
  const v = fakeValkey();
  const projects = [{ id: "shop", members: ["/srv/shop"] }, { id: "ops", members: ["/srv/ops"] }];
  const triggers = [{ type: "label", id: "nightly", folder: "/srv/shop" }, { type: "cron", id: "nightly", folder: "/srv/ops" }];
  addJob(v, "pi-jobs", "manual:nightly:1760443200000", { state: "waiting", fields: { name: "local" } });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT, projects, triggers });
  assert.deepEqual(got.rows.map((r) => [r.project, r.projectFrom]), [["ops", "trigger"]]);
});

test("readWaiting and readWaitingRow say unreachable as a boolean: a client's words, markup and all, never reach the answer", async () => {
  const words = 'connect ECONNREFUSED 10.9.8.7:6379 <img src=x onerror="alert(1)">';
  const failing = { pipeline: () => ({ zrange() {}, lrange() {}, hget() {}, hmget() {}, hgetall() {}, zscore() {}, smembers() {}, async exec() { throw new Error(words); } }) };
  assert.deepEqual(await readWaiting(failing, { queues: [fakeQueue("pi-jobs")], now: () => AT }), { unreachable: true });
  assert.deepEqual(await readWaitingRow(failing, { q: fakeQueue("pi-jobs"), jobId: "gh-1", state: "delayed", now: () => AT }), { unreachable: true });
});

// --- the fleet reader's `waiting` -------------------------------------------------------------------------------------

/** A queue that answers every other read of the snapshot with nothing. */
const quietQueue = (_c, opts) => {
  const name = opts?.name ?? "pi-jobs";
  return {
    name,
    toKey: (type) => `bull:${name}:${type}`,
    async isPaused() { return false; },
    async getJobCounts() { return { waiting: 0, active: 0, paused: 0, delayed: 0, failed: 0 }; },
    async getWorkers() { return []; },
    async getJobSchedulers() { return []; },
    async getActive() { return []; },
    async getFailed() { return []; },
    async close() {},
  };
};

/** The fake Valkey above with what the rest of the snapshot reads, all answering nothing. */
function snapshotValkey(v) {
  return Object.assign(v.redis, {
    on() {},
    async get() { return null; },
    async mget(...keys) { return keys.map(() => null); },
    async zrevrangebyscore() { return []; },
    async exists() { return 0; },
    disconnect() {},
  });
}

const readerOf = (logsDir, redis, { now, hosts = [] } = {}) =>
  createFleetReader(
    { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 },
    { makeQueueFn: quietQueue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts }), discoverHostQueuesFn: async () => [], nowFn: now },
  );

/** What the overview's load asks the snapshot for (`pages.mjs` `PAGE_READS`): the waiting jobs too. */
const ASK = Object.freeze({ waiting: true });

test("snapshot({ waiting: true }): the waiting jobs once per 5 s for the same queues, on the reader's clock; a call that does not ask reads none", async () => {
  const logsDir = tempDir("pd-737-waiting-cache-");
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-1", { record: rec("host-slot") });
  const redis = snapshotValkey(v);
  let t = AT;
  const reader = readerOf(logsDir, redis, { now: () => t });
  const reads = () => v.redis.log.filter(([cmd, key]) => cmd === "zrange" && key === "bull:pi-jobs:delayed").length;
  const first = await reader.snapshot(ASK);
  assert.deepEqual(first.waiting.rows.map((r) => r.jobId), ["gh-1"]);
  assert.equal(reads(), 1);
  t += WAITING_TTL_MS - 1;
  assert.equal((await reader.snapshot(ASK)).waiting, first.waiting, "inside the window: the same read");
  assert.equal(reads(), 1);
  t += 1;
  await reader.snapshot(ASK);
  assert.equal(reads(), 2, "the window passed: read again");
  // Issue #1329: a page that draws a custom view says a task that got in line within 2 s, so it asks for a read of a second ago.
  t += 999;
  await reader.snapshot({ ...ASK, workQuick: true });
  assert.equal(reads(), 2);
  t += 1;
  await reader.snapshot({ ...ASK, workQuick: true });
  assert.equal(reads(), 3);
  // A different set of queues is a different read, inside the window.
  const fleet = readerOf(logsDir, redis, { now: () => t, hosts: [{ name: "mini1", routes: "true" }] });
  const both = await fleet.snapshot(ASK);
  assert.deepEqual(both.waiting.byQueue.map((q) => q.queue), ["pi-jobs", "pi-jobs@mini1"]);
  // A call that does not ask (every screen but the overview, /api/state, the TUI) has no waiting field and pays no read
  // for one, on the same reader, inside the window and past it; asking with anything but true is not asking.
  const ranges = () => v.redis.log.filter(([cmd]) => cmd === "zrange" || cmd === "lrange").length;
  const before = ranges();
  for (const opts of [undefined, null, {}, { waiting: false }, { waiting: "true" }, { waiting: 1 }]) {
    assert.equal(Object.hasOwn(await fleet.snapshot(opts), "waiting"), false, `asked ${JSON.stringify(opts)}: no waiting field`);
  }
  assert.equal(ranges(), before, "and no read for them");
  assert.equal((await fleet.snapshot(ASK)).waiting, both.waiting, "a call that asks inside the window still shares the one read");
  t += WAITING_TTL_MS;
  assert.equal(Object.hasOwn(await fleet.snapshot(), "waiting"), false);
  assert.equal(ranges(), before, "past the window a call that does not ask reads none either");
});

test("waiting(): the waiting jobs and nothing a snapshot reads besides, sharing the snapshot's one read, and a failed read is no empty line", async () => {
  const logsDir = tempDir("pd-800-waiting-only-");
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-1", { record: rec("host-slot") });
  const redis = snapshotValkey(v);
  let t = AT;
  let queueCalls = 0;
  const reader = createFleetReader(
    { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 },
    { makeQueueFn: (conn, opts) => {
      const queue = quietQueue(conn, opts);
      for (const key of Object.keys(queue)) {
        if (typeof queue[key] !== "function" || key === "toKey" || key === "close") continue;
        const real = queue[key];
        queue[key] = (...args) => { queueCalls += 1; return real(...args); };
      }
      return queue;
    }, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [], nowFn: () => t },
  );
  const first = await reader.waiting();
  assert.deepEqual(first.rows.map((r) => r.jobId), ["gh-1"]);
  assert.equal(queueCalls, 0, "no queue's counts, no workers, no schedulers");
  const zranges = () => v.redis.log.filter(([cmd, key]) => cmd === "zrange" && key === "bull:pi-jobs:delayed").length;
  assert.equal(zranges(), 1);
  assert.equal(await reader.waiting(), first, "inside the window: the same read");
  assert.equal(zranges(), 1);
  t += WAITING_TTL_MS;
  // Nothing waiting is a list, empty, and read as whole by the skew check.
  nodeFs.writeFileSync(join(logsDir, "none.json"), JSON.stringify({ triggers: [] }));
  const empty = fakeValkey();
  const whole = readerOf(logsDir, snapshotValkey(empty), { now: () => t });
  const none = await whole.waiting();
  assert.deepEqual(none.rows, []);
  assert.deepEqual(await whole.triggerSkew(0, none), { rows: [], queued: [], incomplete: false });
  // A read that failed says so, and the skew check calls that incomplete: "could not read" is not "nothing waiting".
  const broken = snapshotValkey(fakeValkey());
  broken.pipeline = () => { throw new Error("ECONNREFUSED"); };
  const down = readerOf(logsDir, broken, { now: () => t });
  assert.deepEqual(await down.waiting(), { unreachable: true });
  assert.deepEqual(await down.triggerSkew(0, await down.waiting()), { rows: [], incomplete: true });
});

test("snapshot({ waiting: true }): an unreachable read is kept for the window like a good one, so a Valkey that times out is not sent the whole pipeline on every snapshot", async () => {
  const logsDir = tempDir("pd-737-waiting-down-");
  const v = fakeValkey();
  const redis = snapshotValkey(v);
  let down = true;
  let sent = 0;
  const real = redis.pipeline;
  redis.pipeline = () => {
    const p = real();
    const exec = p.exec;
    p.exec = async () => {
      sent += 1;
      if (down) throw new Error("ECONNREFUSED");
      return exec();
    };
    return p;
  };
  let t = AT;
  const reader = readerOf(logsDir, redis, { now: () => t });
  assert.deepEqual((await reader.snapshot(ASK)).waiting, { unreachable: true });
  assert.equal(sent, 1);
  down = false;
  addJob(v, "pi-jobs", "gh-1", { state: "waiting" });
  t += WAITING_TTL_MS - 1;
  assert.deepEqual((await reader.snapshot(ASK)).waiting, { unreachable: true }, "inside the window: the same answer");
  assert.equal(sent, 1, "and no pipeline sent for it");
  t += 1;
  assert.deepEqual((await reader.snapshot(ASK)).waiting.rows.map((r) => r.jobId), ["gh-1"], "the window passed: asked again");
  assert.equal(sent, 3, "the queues' round and the jobs' round");
});

test("snapshot({ waiting: true }): a client error, markup and all, is unreachable: true in the snapshot and its words are nowhere in it", async () => {
  const logsDir = tempDir("pd-737-waiting-words-");
  const v = fakeValkey();
  const redis = snapshotValkey(v);
  const words = 'ECONNREFUSED 10.9.8.7:6379 <script>alert("x")</script>';
  const real = redis.pipeline;
  redis.pipeline = () => {
    const p = real();
    p.exec = async () => {
      throw new Error(words);
    };
    return p;
  };
  const snap = await readerOf(logsDir, redis, { now: () => AT }).snapshot(ASK);
  assert.deepEqual(snap.waiting, { unreachable: true });
  const text = JSON.stringify(snap);
  for (const part of ["10.9.8.7", "<script>", "ECONNREFUSED"]) assert.ok(!text.includes(part), `${part} is not in the snapshot`);
});

test("snapshot({ waiting: true }): a queue no registry row names is read too, by the keyspace discovery, kept for a minute", async () => {
  const logsDir = tempDir("pd-737-waiting-stopped-");
  const v = fakeValkey();
  // A host that stopped: no registry row, and its queue still holds a job.
  addJob(v, "pi-jobs@stopped", "gh-left", { state: "waiting" });
  addJob(v, "pi-jobs", "gh-shared", { state: "waiting" });
  const redis = snapshotValkey(v);
  let t = AT;
  const scans = [];
  let answer = { names: ["pi-jobs@stopped"], incomplete: null };
  const reader = createFleetReader(
    { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 },
    {
      makeQueueFn: quietQueue,
      parseConnectionFn: () => ({}),
      redisFn: () => redis,
      readLiveHostsFn: async () => ({ hosts: [] }),
      discoverHostQueuesFn: async (_r, opts) => (scans.push(opts), typeof answer === "function" ? answer() : answer),
      nowFn: () => t,
    },
  );
  const first = await reader.snapshot(ASK);
  assert.deepEqual(first.waiting.rows.map((r) => [r.jobId, r.queue]).sort(), [["gh-left", "pi-jobs@stopped"], ["gh-shared", "pi-jobs"]]);
  assert.deepEqual(first.waiting.byQueue.map((q) => q.queue), ["pi-jobs", "pi-jobs@stopped"]);
  // Issue #1361: the registry was read whole and does not name that machine, so its queue and its job say that it is gone.
  assert.deepEqual([...first.waiting.rows, ...first.waiting.byQueue].map((r) => [r.jobId ?? r.queue, r.goneHost]).sort(), [["gh-left", "stopped"], ["gh-shared", undefined], ["pi-jobs", undefined], ["pi-jobs@stopped", "stopped"]]);
  assert.equal((await reader.waiting()).rows.find((r) => r.jobId === "gh-left").goneHost, "stopped", "a run's page reads the waiting jobs alone");
  assert.deepEqual(first.queueCounts.map((c) => c.queue), ["pi-jobs"], "the per-tick reads stay the registry's");
  assert.equal(scans.length, 1);
  // Inside the minute the discovery is not asked again, though the waiting read is.
  t += WAITING_TTL_MS;
  await reader.snapshot(ASK);
  t += WAITING_DISCOVERY_TTL_MS - WAITING_TTL_MS - 1;
  await reader.snapshot(ASK);
  assert.equal(scans.length, 1, "one keyspace scan per minute, never one per tick");
  assert.equal(WAITING_DISCOVERY_TTL_MS, 60_000);
  // Past it, asked again: the snapshot that starts the scan is handed the last set, the next one the scan's. A scan
  // that did not finish adds what it read and drops nothing it found before.
  const queuesOf = async () => (await reader.snapshot(ASK)).waiting.byQueue.map((q) => q.queue);
  t += 1;
  answer = { names: ["pi-jobs@other"], incomplete: "the queue scan ran out of time" };
  assert.deepEqual(await queuesOf(), ["pi-jobs", "pi-jobs@stopped"], "the last set while the scan runs");
  assert.equal(scans.length, 2);
  assert.deepEqual(await queuesOf(), ["pi-jobs", "pi-jobs@other", "pi-jobs@stopped"]);
  assert.equal(scans.length, 2, "and that scan's set is kept for the minute");
  t += WAITING_DISCOVERY_TTL_MS;
  answer = () => {
    throw new Error("down");
  };
  await queuesOf();
  assert.deepEqual(await queuesOf(), ["pi-jobs", "pi-jobs@other", "pi-jobs@stopped"], "a scan that failed keeps the last set");
  assert.equal((await reader.snapshot(ASK)).waiting.queuesShort, true, "and calls it short");
  // The registry answered, so this was no outage (a SCAN Valkey refuses, a keyspace too big for the bound): asking
  // again would not end it, and the set is kept for the minute like any other (issue #986 shortens only an outage's).
  t += WAITING_TTL_MS;
  await queuesOf();
  assert.equal(scans.length, 3, "not asked again inside the minute");
  // A whole scan is the set: a queue it no longer finds is not read.
  t += WAITING_DISCOVERY_TTL_MS;
  answer = ["pi-jobs@stopped"];
  await queuesOf();
  assert.deepEqual(await queuesOf(), ["pi-jobs", "pi-jobs@stopped"]);
  assert.equal(scans.length, 4);
});

test("snapshot({ waiting: true }): queuesShort is judged on THIS snapshot's own registry read, never on what another call read while it waited (#1073)", async () => {
  // Issue #1073 names it: two calls of one reader each read the registry, and the reader keeps the last read's word in
  // a variable. A snapshot waits on its run history between its registry read and its waiting read, so a call beside
  // it can read the registry in that wait. Its `queuesShort` is its own read's, either way round. `waiting()` hands its
  // own read's word the same way, with no wait between the two reads in which another call could read the registry, so
  // the snapshot is the case a test can race.
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  for (const [mine, beside] of [[{ unreachable: "timed out reaching the host registry" }, { hosts: [] }], [{ hosts: [] }, { unreachable: "timed out reaching the host registry" }]]) {
    const logsDir = tempDir("pd-1073-own-view-");
    const v = fakeValkey();
    addJob(v, "pi-jobs", "gh-1", { state: "waiting" });
    const redis = snapshotValkey(v);
    // The first snapshot's run history waits on a gate: the mirror's first read.
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    let mirrorReads = 0;
    redis.zrevrangebyscore = async () => ((mirrorReads += 1) === 1 ? gate.then(() => []) : []);
    const answers = [mine, beside];
    const reader = createFleetReader(
      { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 },
      { makeQueueFn: quietQueue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => answers.shift() ?? { hosts: [] }, discoverHostQueuesFn: async () => ["pi-jobs"], nowFn: () => AT },
    );
    try {
      const first = reader.snapshot(ASK);
      while (answers.length > 1) await tick();
      await tick();
      // Beside it, a whole snapshot: its registry read is the reader's last word by the time the first one goes on.
      const second = await reader.snapshot(ASK);
      open();
      const own = await first;
      const what = `own ${JSON.stringify(mine)}, beside ${JSON.stringify(beside)}`;
      assert.deepEqual([Boolean(own.queue.fleetDegraded), own.waiting.queuesShort === true], [Boolean(mine.unreachable), Boolean(mine.unreachable)], `${what}: the first call's own read`);
      assert.deepEqual([Boolean(second.queue.fleetDegraded), second.waiting.queuesShort === true], [Boolean(beside.unreachable), Boolean(beside.unreachable)], `${what}: the call beside it`);
      assert.deepEqual(own.waiting.rows.map((r) => r.jobId), ["gh-1"], "the one kept read, judged per call");
    } finally {
      await reader.dispose();
    }
  }
});

test("snapshot({ waiting: true }): a look for queues made while Valkey did not answer is made again a window later, so the floor ends with the outage", async () => {
  // Issue #986, on the real scan (`discoverHostQueuesReporting`, which answers `{ names: [], incomplete }` for a scan
  // that got no answer and never throws for it) and a registry read that got no answer either: the pages said that not
  // every queue could be found for 48 s after a 20 s outage, the look made in it kept for the minute.
  const logsDir = tempDir("pd-986-waiting-outage-");
  const v = fakeValkey();
  addJob(v, "pi-jobs@stopped", "gh-left", { state: "waiting" });
  const redis = snapshotValkey(v);
  let t = AT;
  let down = true;
  const scans = [];
  const keyspace = {
    scan: async (cursor) => {
      scans.push(t);
      if (down) throw new Error("Connection is closed.");
      return ["0", ["bull:pi-jobs@stopped:meta"]];
    },
  };
  const reader = createFleetReader(
    { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 },
    {
      makeQueueFn: quietQueue,
      parseConnectionFn: () => ({}),
      redisFn: () => redis,
      readLiveHostsFn: async () => (down ? { unreachable: "timed out reaching the host registry" } : { hosts: [] }),
      discoverHostQueuesFn: (_r, opts) => discoverHostQueuesReporting(keyspace, opts),
      nowFn: () => t,
    },
  );
  try {
    const queuesOf = async () => {
      const { waiting } = await reader.snapshot(ASK);
      return [waiting.byQueue.map((q) => q.queue), waiting.queuesShort === true];
    };
    assert.deepEqual(await queuesOf(), [["pi-jobs"], true], "in the outage: the shared queue alone, a set that may be short");
    assert.equal(scans.length, 1);
    // Valkey answers again. Inside the window the look made in the outage stands; past it, it is made again, and the
    // snapshot after the one that started it is whole.
    down = false;
    t += WAITING_TTL_MS - 1;
    await queuesOf();
    assert.equal(scans.length, 1, "inside the window it is not asked again");
    t += 1;
    await queuesOf();
    assert.equal(scans.length, 2, "past it, asked again");
    t += 1;
    assert.deepEqual(await queuesOf(), [["pi-jobs", "pi-jobs@stopped"], false], "whole again, where it waited out the minute");
  } finally {
    await reader.dispose();
  }
});

test("snapshot({ waiting: true }): the cached read is the same queues' only, on a clock that moves forward", async () => {
  const logsDir = tempDir("pd-737-waiting-key-");
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-1", { state: "waiting" });
  const redis = snapshotValkey(v);
  let t = AT;
  let hosts = [];
  const reader = createFleetReader(
    { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 },
    { makeQueueFn: quietQueue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts }), discoverHostQueuesFn: async () => [], nowFn: () => t },
  );
  const reads = () => v.redis.log.filter(([cmd, key]) => cmd === "zrange" && key === "bull:pi-jobs:delayed").length;
  await reader.snapshot(ASK);
  assert.equal(reads(), 1);
  // A host joined inside the window: another set of queues, read now, in the same reader.
  hosts = [{ name: "mini1", routes: "true" }];
  t += 1;
  const joined = await reader.snapshot(ASK);
  assert.equal(reads(), 2);
  assert.deepEqual(joined.waiting.byQueue.map((q) => q.queue), ["pi-jobs", "pi-jobs@mini1"]);
  // A clock that went back is no proof the read is fresh: read again.
  t -= 2;
  await reader.snapshot(ASK);
  assert.equal(reads(), 3);
});

test("readWaiting reads at most WAITING_QUEUES_MAX queues, the first it is given, counts the rest, and calls its rows a floor", async () => {
  const v = fakeValkey();
  const names = Array.from({ length: WAITING_QUEUES_MAX + 6 }, (_, i) => `pi-jobs@h${String(i).padStart(3, "0")}`);
  for (const name of names) addJob(v, name, `gh-${name.slice(8)}`, { state: "waiting" });
  const got = await readWaiting(v.redis, { queues: names.map((n) => fakeQueue(n)), now: () => AT });
  assert.equal(WAITING_QUEUES_MAX, 64);
  assert.deepEqual(got.byQueue.map((q) => q.queue), names.slice(0, WAITING_QUEUES_MAX));
  assert.deepEqual([got.queuesCut, got.truncated, got.rows.length], [6, true, WAITING_QUEUES_MAX]);
  assert.equal(new Set(v.redis.log.filter(([cmd]) => cmd === "zrange" || cmd === "lrange").map(([, key]) => key.split(":")[1])).size, WAITING_QUEUES_MAX, "a queue past the bound is asked nothing");
  // Exactly the bound is whole.
  const exact = await readWaiting(v.redis, { queues: names.slice(0, WAITING_QUEUES_MAX).map((n) => fakeQueue(n)), now: () => AT });
  assert.deepEqual([exact.queuesCut, exact.truncated], [0, false]);
});

test("snapshot({ waiting: true }): the registry's queues first, then the discovered ones in name order, so a live host's queue is never the one cut", async () => {
  const logsDir = tempDir("pd-737-waiting-many-");
  const v = fakeValkey();
  addJob(v, "pi-jobs@zz", "gh-live", { state: "waiting" });
  const found = Array.from({ length: WAITING_QUEUES_MAX + 4 }, (_, i) => `pi-jobs@a${String(i).padStart(3, "0")}`);
  const reader = createFleetReader(
    { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 },
    { makeQueueFn: quietQueue, parseConnectionFn: () => ({}), redisFn: () => snapshotValkey(v), readLiveHostsFn: async () => ({ hosts: [{ name: "zz", routes: "true" }] }), discoverHostQueuesFn: async () => ["pi-jobs@zz", ...[...found].reverse()], nowFn: () => AT },
  );
  const { waiting } = await reader.snapshot(ASK);
  assert.deepEqual(waiting.byQueue.map((q) => q.queue), ["pi-jobs", "pi-jobs@zz", ...found.slice(0, WAITING_QUEUES_MAX - 2)]);
  assert.deepEqual(waiting.rows.map((r) => r.jobId), ["gh-live"], "the live host's job is read");
  assert.deepEqual([waiting.queuesCut, waiting.truncated], [6, true]);
  await reader.dispose();
});

test("snapshot({ waiting: true }): a snapshot that has a set of queues never waits for the keyspace scan; it is handed the last set while the next one runs", async () => {
  const logsDir = tempDir("pd-737-waiting-slow-scan-");
  const v = fakeValkey();
  addJob(v, "pi-jobs@a", "gh-a", { state: "waiting" });
  addJob(v, "pi-jobs@b", "gh-b", { state: "waiting" });
  let t = AT;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const scans = [];
  const reader = createFleetReader(
    { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 },
    {
      makeQueueFn: quietQueue,
      parseConnectionFn: () => ({}),
      redisFn: () => snapshotValkey(v),
      readLiveHostsFn: async () => ({ hosts: [] }),
      // The first scan answers at once; the next takes longer than any bound, until the test lets it go.
      discoverHostQueuesFn: async () => (scans.push(t), scans.length === 1 ? ["pi-jobs@a"] : (await gate, ["pi-jobs@a", "pi-jobs@b"])),
      nowFn: () => t,
    },
  );
  const queuesOf = (snap) => snap.waiting.byQueue.map((q) => q.queue);
  assert.deepEqual(queuesOf(await reader.snapshot(ASK)), ["pi-jobs", "pi-jobs@a"], "the first read waits for its set");
  t += WAITING_DISCOVERY_TTL_MS;
  const alive = setInterval(() => {}, 1000);
  let timer;
  try {
    const snap = await Promise.race([reader.snapshot(ASK), new Promise((resolve) => (timer = setTimeout(() => resolve("hung"), 2_000)))]);
    assert.notEqual(snap, "hung", "the scan in flight held the snapshot");
    assert.deepEqual(queuesOf(snap), ["pi-jobs", "pi-jobs@a"], "the last set");
    assert.equal(scans.length, 2, "while the next scan runs");
    t += WAITING_TTL_MS;
    assert.deepEqual(queuesOf(await reader.snapshot(ASK)), ["pi-jobs", "pi-jobs@a"]);
    assert.equal(scans.length, 2, "one scan at a time");
  } finally {
    clearTimeout(timer);
    clearInterval(alive);
  }
  release();
  await gate;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(queuesOf(await reader.snapshot(ASK)), ["pi-jobs", "pi-jobs@a", "pi-jobs@b"], "the scan's set once it settles");
  await reader.dispose();
});

test("snapshot({ waiting: true }): a clock that went back asks the keyspace again, and two snapshots in the same instant share one scan", async () => {
  const logsDir = tempDir("pd-737-waiting-scan-clock-");
  const v = fakeValkey();
  let t = AT;
  const scans = [];
  const reader = createFleetReader(
    { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 },
    { makeQueueFn: quietQueue, parseConnectionFn: () => ({}), redisFn: () => snapshotValkey(v), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => (scans.push(t), await new Promise((resolve) => setTimeout(resolve, 30)), []), nowFn: () => t },
  );
  await Promise.all([reader.snapshot(ASK), reader.snapshot(ASK)]);
  assert.equal(scans.length, 1, "the second snapshot shared the first one's scan");
  t -= 60 * 60 * 1000;
  await reader.snapshot(ASK);
  assert.equal(scans.length, 2, "a step back an hour is not an hour of a fresh set");
  await reader.dispose();
});

test("readWaiting and readWaitingRow ask a queue's paused flag by its presence (HEXISTS) where the client has it, never its value", async () => {
  const big = "x".repeat(1_000_000);
  for (const [flag, want] of [["1", "paused"], ["0", "paused"], ["", "paused"], [big, "paused"], [null, "slot"]]) {
    const v = fakeValkey({ hexists: true });
    addJob(v, "pi-jobs", "gh-1", { state: "waiting" });
    if (flag !== null) v.hset("bull:pi-jobs:meta", { paused: flag });
    const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
    const row = await readWaitingRow(v.redis, { q: fakeQueue("pi-jobs"), jobId: "gh-1", state: "waiting", now: () => AT });
    const label = flag === big ? "a megabyte" : JSON.stringify(flag);
    assert.deepEqual([got.rows[0].bucket, row.row.bucket], [want, want], label);
    const meta = v.redis.log.filter(([, key]) => key === "bull:pi-jobs:meta");
    assert.deepEqual(meta, [["hexists", "bull:pi-jobs:meta", "paused"], ["hexists", "bull:pi-jobs:meta", "paused"]], label);
  }
});

test("readWaiting: every instant it hands on is one a page can draw, at most DEFER_TIME_MAX_MS: an enqueue instant, a slot, a hold's clock, its after and an answer's instant", async () => {
  const v = fakeValkey();
  const past = String(DEFER_TIME_MAX_MS + 1);
  addJob(v, "pi-jobs", "gh-edge", { state: "waiting", fields: { timestamp: String(DEFER_TIME_MAX_MS) } });
  addJob(v, "pi-jobs", "gh-past", { state: "waiting", fields: { timestamp: past } });
  // A deferred `repeat:` run whose slot is past the last drawable instant: queued since its hash's instant, not the slot.
  addJob(v, "pi-jobs", `repeat:nightly:${past}`, { dueAt: AT + 60_000, fields: { name: "local", rjk: "nightly", timestamp: String(AT - 1000) } });
  addJob(v, "pi-jobs", "gh-held", { dueAt: AT + 60_000 });
  v.hset("wait:job:gh-held", { since: past, after: past, label: "jira", "a:jira": `hold:${past}`, "a:ci": `go:${DEFER_TIME_MAX_MS}` });
  v.sadd("wait:held", "gh-held");
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  const by = Object.fromEntries(got.rows.map((r) => [r.jobId, r]));
  assert.deepEqual([by["gh-edge"].queuedAt, by["gh-past"].queuedAt, by[`repeat:nightly:${past}`].queuedAt], [DEFER_TIME_MAX_MS, null, AT - 1000]);
  assert.deepEqual([by["gh-held"].held.since, by["gh-held"].held.after, by["gh-held"].held.answers], [null, null, [{ profile: "ci", answer: "go", at: DEFER_TIME_MAX_MS }]]);
});

test("/api/state is unchanged by the waiting jobs: the state document names none of them", async () => {
  const logsDir = tempDir("pd-737-waiting-state-");
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-waiting-secret-id", { record: rec("host-slot", { project: "shop" }) });
  const withWaiting = await readerOf(logsDir, snapshotValkey(v), { now: () => AT }).snapshot(ASK);
  assert.equal(withWaiting.waiting.rows.length, 1);
  const without = { ...withWaiting };
  delete without.waiting;
  for (const role of ["operator", "viewer"]) {
    const doc = stateOf(withWaiting, role, { now: AT });
    assert.deepEqual(doc, stateOf(without, role, { now: AT }), `${role}: byte for byte the document without them`);
    assert.equal(Object.hasOwn(doc, "waiting"), false);
    assert.ok(!JSON.stringify(doc).includes("gh-waiting-secret-id"));
  }
});

test("overview, Fleet, host and Needs you share a cached waiting read; config reads no waiting jobs", async () => {
  const { loadPageData } = await import("../src/console/pages.mjs");
  const logsDir = tempDir("pd-737-waiting-pages-");
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-1", { state: "waiting" });
  let t = AT;
  // One reader for every screen, as serve holds it.
  const deps = { fleet: readerOf(logsDir, snapshotValkey(v), { now: () => t }), now: () => t, env: {} };
  const reads = () => v.redis.log.filter(([cmd]) => cmd === "zrange" || cmd === "lrange").length;
  const others = async () => {
    for (const name of ["config"]) {
      const data = await loadPageData(name, {}, deps);
      assert.equal(Object.hasOwn(data.snapshot, "waiting"), false, `${name}: no waiting jobs in its data`);
    }
  };
  await others();
  assert.equal(reads(), 0, "the other screens' loads read no waiting job");
  const first = await loadPageData("overview", {}, deps);
  assert.deepEqual(first.snapshot.waiting.rows.map((r) => r.jobId), ["gh-1"], "the overview's load reads them");
  const once = reads();
  assert.ok(once > 0);
  for (const name of ["fleet", "host", "parked"]) {
    const data = await loadPageData(name, name === "host" ? { name: "build3" } : {}, deps);
    assert.equal(data.snapshot.waiting, first.snapshot.waiting, `${name}: reuses the overview's waiting read`);
  }
  assert.equal(reads(), once, "Fleet and host do not repeat the bounded queue read inside its window");
  await others();
  t += WAITING_TTL_MS - 1;
  const second = await loadPageData("overview", {}, deps);
  assert.equal(second.snapshot.waiting, first.snapshot.waiting, "a second overview inside the window: the same read");
  assert.equal(reads(), once, "and nothing more read for it, nor for the other screens between");
  t += 1;
  await loadPageData("overview", {}, deps);
  assert.ok(reads() > once, "past the window the overview's load reads again");
});

test("the switch's queues come from the registry read at the time: a host registered since the last read is in the preview's counts and in the pause", async () => {
  const NOW = Date.UTC(2026, 9, 26, 12, 0);
  const redis = { on() {}, async get() { return null; }, async mget(...keys) { return keys.map(() => null); }, async smembers() { return []; }, async hgetall() { return {}; }, async zrevrangebyscore() { return []; }, async exists() { return 0; }, async del() { return 1; }, disconnect() {} };
  const paused = [];
  const queue = (_c, opts) => ({ name: opts?.name ?? "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return {}; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async pause() { paused.push(opts?.name ?? "pi-jobs"); }, async resume() {}, async close() {} });
  let hosts = [];
  const logsDir = tempDir("pd-737-switch-");
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => NOW });
  try {
    assert.deepEqual((await reader.snapshot()).queueCounts.map((q) => q.queue), ["pi-jobs"]);
    // gamma registers before its worker has made its queue, so the keyspace does not name it yet.
    hosts = [{ name: "gamma", routes: "true", t: String(NOW) }];
    assert.deepEqual((await reader.snapshot({ switchQueues: true })).queueCounts.map((q) => q.queue), ["pi-jobs", "pi-jobs@gamma"], "the preview's set");
    hosts = [{ name: "gamma", routes: "true", t: String(NOW) }, { name: "delta", routes: "true", t: String(NOW) }];
    await reader.pause();
    assert.deepEqual(paused.sort(), ["pi-jobs", "pi-jobs@delta", "pi-jobs@gamma"], "the pause's set");
  } finally {
    await reader.dispose();
  }
});

test("setup's freshWaiting observation sees same-count replacement before the display cache expires", async () => {
  const logsDir = tempDir("pd-774-fresh-waiting-");
  const v = fakeValkey();
  addJob(v, "pi-jobs", "old-job", { state: "waiting" });
  let at = AT;
  const reader = readerOf(logsDir, snapshotValkey(v), { now: () => at });
  try {
    const displayed = await reader.snapshot({ waiting: true });
    assert.deepEqual(displayed.waiting.rows.map(row => row.jobId), ["old-job"]);
    v.setList("bull:pi-jobs:wait", []);
    addJob(v, "pi-jobs", "replacement-job", { state: "waiting" });
    at += 1;
    assert.equal((await reader.snapshot({ waiting: true })).waiting, displayed.waiting, "the normal display keeps its bounded polling cache");
    const confirmed = await reader.snapshot({ waiting: true, freshWaiting: true });
    assert.deepEqual(confirmed.waiting.rows.map(row => row.jobId), ["replacement-job"], "setup reads the replacement even at the same queue count within 5 seconds");
    assert.equal(confirmed.waiting.at, at);
    assert.deepEqual((await reader.snapshot({ waiting: true })).waiting.rows.map(row => row.jobId), ["replacement-job"], "the new observation also refreshes the ordinary display");
  } finally { await reader.dispose(); }
});

test("subscription reset evidence remains separate from the next bounded recheck in waiting reads", async () => {
  const v = fakeValkey();
  const resetAt = AT + 90 * 60_000;
  addJob(v, "pi-jobs", "gh-quota-known", { dueAt: AT + 60_000, record: { ...rec("subscription-quota"), resetAt } });
  addJob(v, "pi-jobs", "gh-quota-unknown", { dueAt: AT + 60_000, record: rec("subscription-quota") });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  const known = got.rows.find(row => row.jobId === "gh-quota-known");
  const unknown = got.rows.find(row => row.jobId === "gh-quota-unknown");
  assert.equal(known.untilAt, AT + 60_000);
  assert.equal(known.resetAt, resetAt);
  assert.equal(unknown.untilAt, AT + 60_000);
  assert.equal(unknown.resetAt, null);
});

test("readWaiting: a dated hold names where its date came from, from the hold record alone (issue #1126)", async () => {
  const v = fakeValkey();
  addJob(v, "pi-jobs", "gh-dated", { dueAt: AT + 3_600_000, record: rec("deferred-start") });
  v.sadd("wait:held", "gh-dated");
  v.hset("wait:job:gh-dated", { since: String(AT - 1000), label: "", after: String(AT + 3_600_000), source: "label", dateLabel: "pi:after:2026-12-01" });
  addJob(v, "pi-jobs", "gh-said", { dueAt: AT + 3_600_000, record: rec("deferred-start") });
  v.sadd("wait:held", "gh-said");
  v.hset("wait:job:gh-said", { since: String(AT - 1000), after: String(AT + 3_600_000), source: "comment", dateLabel: "" });
  const got = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  const by = Object.fromEntries(got.rows.map((r) => [r.jobId, r]));
  assert.equal(by["gh-dated"].held.from, "label pi:after:2026-12-01");
  assert.equal(by["gh-dated"].held.after, AT + 3_600_000);
  assert.equal(by["gh-dated"].bucket, "check");
  assert.equal(by["gh-said"].held.from, "comment");
});

test("issue #1340 (#1297 end to end): from the queue's own lists, the chat's waiting read and System's In line give the same total, reason, longest wait and cron schedules", async () => {
  const { waitingForAgent } = await import("../src/tool-reads.mjs");
  const { waitContextOf } = await import("../src/console/wait-words.mjs");
  const { systemQueues } = await import("../src/console/panels/system.mjs");
  const v = fakeValkey();
  const M = 60_000;
  const longest = (8 * 60 + 24) * M;
  // Eight jobs held on their wait check, the oldest queued 8h 24m ago, and eight cron schedules' next runs.
  for (let i = 0; i < 8; i++) addJob(v, "pi-jobs", `gh-h${i}`, { dueAt: AT + 5 * M, fields: { timestamp: String(AT - longest + i * M) }, record: rec("wait-hold") });
  for (let i = 0; i < 8; i++) {
    const next = AT + 3_600_000 + i;
    v.zadd("bull:pi-jobs:repeat", `sync-${i}`, next);
    addJob(v, "pi-jobs", `repeat:sync-${i}:${next}`, { dueAt: next, fields: { name: "local", rjk: `sync-${i}`, timestamp: String(AT - 60_000) } });
  }
  const waiting = await readWaiting(v.redis, { queues: [fakeQueue("pi-jobs")], now: () => AT });
  const chat = waitingForAgent(waiting, waitContextOf({ waiting }, "agent", AT));
  assert.deepEqual(chat.inLine, { total: 8, byBucket: [{ bucket: "check", words: "Time or check", count: 8 }], oldestQueuedAt: AT - longest, longestMs: longest });
  assert.equal(chat.scheduled, 8, "a cron schedule's next run waits for its time and is not in line");
  assert.deepEqual(chat.jobs.map((j) => j.queuedAt), waiting.rows.map((r) => r.queuedAt));
  assert.ok(chat.jobs.every((j) => Number.isSafeInteger(j.queuedAt) && j.says.startsWith("Held on its wait check")));
  const card = String(systemQueues({ role: "operator", now: AT, data: { snapshot: { waiting } } }));
  assert.match(card, /<h2>In line, by reason, and what each queue holds<\/h2><span class="wf-card__sub">8 jobs<\/span>/);
  assert.match(card, /<b>Waiting on a time or a check<\/b><span>8<\/span>/);
  assert.match(card, /Waiting longest, 8h 24m: /);
});

test("failed jobs stay in Fleet while only the newest unanswered retry for the same work reaches Needs you", async (t) => {
  const { needsOf } = await import("../src/console/panels/overview.mjs");
  const logsDir = tempDir("pd-retry-work-");
  const v = fakeValkey();
  const failed = [];
  const fail = (id, number, flow = "fix", extra = {}) => {
    const finishedOn = AT - (failed.length + 1) * 1000;
    failed.push({ id, finishedOn, attemptsMade: 1 });
    if (number === null) return;
    const run = { v: 1, jobId: id, outcome: "failed", startedAt: new Date(finishedOn - 1).toISOString(), endedAt: new Date(finishedOn).toISOString(), kind: "github", target: `Acme/Web#${number}`, flow, ...extra };
    nodeFs.writeFileSync(join(logsDir, `${id}.json`), JSON.stringify(run));
  };
  fail("gh-last", 1);
  fail("gh-earlier", 1);
  fail("gh-other-flow", 1, "review");
  fail("gh-running", 2);
  fail("gh-queued", 3);
  fail("gh-different", 3, "review");
  fail("gh-unknown", null);
  fail("gh-command", 3, null);
  fail("gh-fork", 3, "fix", { fork: { id: "another" } });
  fail("gh-replica", 3, "fix", { replica: 1 });
  fail("gh-another-forge", 3, "fix", { kind: "gitlab" });
  fail("gh-no-slot", 4);
  fail("gh-dated", 5);
  fail("gh-stale", 6);
  fail("repeat:daily:1", null);
  fail("manual:daily:2", null);
  fail("roadmap-due:weekly:3", null);
  fail("repeat:nightly:4", null);
  const active = [{ id: "gh-live", data: { kind: "github", repo: "acme/web", flow: "fix", target: { type: "issue", number: 2, title: SECRET } } }];
  for (const [id, deid] of [["gh-next", "acme/web#3:fix"], ["gh-no-flow", "acme/web#4:"], ["gh-date", "acme/web#5:fix:after:1"], ["gh-stale", "acme/web#6:fix"]]) {
    addJob(v, "pi-jobs", id, { state: "waiting", fields: { deid } });
  }
  addJob(v, "pi-jobs", "manual:weekly:5", { state: "waiting", fields: { name: "local" } });
  v.zadd("bull:pi-jobs:repeat", "nightly", AT + 10_000);
  addJob(v, "pi-jobs", `repeat:nightly:${AT + 10_000}`, { dueAt: AT + 10_000, fields: { name: "local", rjk: "nightly" } });
  const queue = { ...quietQueue(), async getActive() { return active; }, async getFailed() { return failed; } };
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir }, { makeQueueFn: () => queue, parseConnectionFn: () => ({}), redisFn: () => snapshotValkey(v), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [], nowFn: () => AT, readOnly: true });
  t.after(() => reader.dispose());
  const why = (s) => Object.fromEntries(s.failed.rows.filter((r) => r.retryAside).map((r) => [r.jobId, r.retryAside]));
  const s = await reader.snapshot(ASK);
  assert.deepEqual(why(s), { "gh-earlier": "duplicate", "gh-running": "running", "gh-queued": "queued", "manual:daily:2": "duplicate", "roadmap-due:weekly:3": "queued" });
  assert.equal(s.failed.rows.length, failed.length);
  assert.equal(needsOf(s, { now: AT }).failedJobs, failed.length - 5);
  assert.equal(s.waiting.scheduled.length, 1, "a future fire leaves the failure asking");
  assert.doesNotMatch(JSON.stringify([s.active, s.failed, s.waiting]), /SECRET|acme\/web#3:fix/);
  assert.ok(s.failed.rows.every((r) => r.supersededBy === null), "none of these jobs completed");
  assert.deepEqual(why(await reader.snapshot(ASK)), why(s), "same result with cached waiting rows");
  active.length = 0;
  v.setList("bull:pi-jobs:wait", []);
  const after = await reader.snapshot({ waiting: true, freshWaiting: true });
  assert.deepEqual(why(after), { "gh-earlier": "duplicate", "manual:daily:2": "duplicate" }, "when no replacement is in flight, a retry asks again");
});

test("a run whose recovery waits for a machine that is gone asks for no retry: its work is in line there, and only a machine that is back takes it (#1734)", async (t) => {
  const logsDir = tempDir("pd-1734-kept-");
  const v = fakeValkey();
  const failed = [["gh-kept", 7], ["gh-other", 8]].map(([id, number], i) => {
    const finishedOn = AT - (i + 1) * 1000;
    nodeFs.writeFileSync(join(logsDir, `${id}.json`), JSON.stringify({ v: 1, jobId: id, outcome: "failed", startedAt: new Date(finishedOn - 1).toISOString(), endedAt: new Date(finishedOn).toISOString(), kind: "github", target: `acme/web#${number}`, flow: "fix" }));
    return { id, finishedOn, attemptsMade: 1 };
  });
  v.hset("bull:pi-jobs:gh-kept", jobHash({ deid: "acme/web#7:fix" }));
  addJob(v, "pi-jobs@mini9", "gh-kept.r1", { state: "waiting" });
  const queue = { ...quietQueue(), async getFailed() { return failed; } };
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir }, { makeQueueFn: () => queue, parseConnectionFn: () => ({}), redisFn: () => snapshotValkey(v), readLiveHostsFn: async () => ({ hosts: [{ name: "mini1" }] }), discoverHostQueuesFn: async () => ["pi-jobs@mini9"], nowFn: () => AT, readOnly: true });
  t.after(() => reader.dispose());
  const s = await reader.snapshot(ASK);
  const row = s.waiting.rows.find((r) => r.jobId === "gh-kept.r1");
  assert.deepEqual([row.item, row.goneHost], ["github:acme/web#7", "mini9"]);
  assert.deepEqual(s.failed.rows.filter((r) => r.jobId === "gh-kept").map((r) => r.retryAside ?? null), ["queued"]);
  assert.deepEqual(s.failed.rows.filter((r) => r.jobId === "gh-other").map((r) => r.retryAside ?? null), [null]);
});

test("the snapshot shows each job in line at its trigger's size, and a fork or a chained job at its project's, which the worker gives it (#1610)", async (t) => {
  const dir = tempDir("pd-1610-waiting-");
  const at = (name, value) => { nodeFs.writeFileSync(join(dir, name), JSON.stringify(value)); return join(dir, name); };
  const triggersPath = at("triggers.json", { version: 24, triggers: [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", memory: "6g" } }] });
  const v = fakeValkey();
  const wait = (id, extra = {}, fields = {}) => addJob(v, "pi-jobs", id, { fields, record: rec("host-slot", { trigger: 0, ...extra }) });
  wait("gh-own", {}, { deid: "acme/web#1:fix" });
  wait("gh-fork", {}, { deid: `acme/web#2:fix:fork:${"a".repeat(32)}` });
  wait("chain-0123456789abcdef");
  wait("gh-room", { why: "host-budget", budgetWhy: "memory", memMiB: 3072, cpuCenti: 100 }, { deid: "acme/web#3:fix" });
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir: dir, triggersPath }, { makeQueueFn: quietQueue, parseConnectionFn: () => ({}), redisFn: () => snapshotValkey(v), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [], nowFn: () => AT, readOnly: true });
  t.after(() => reader.dispose());
  const rows = (await reader.snapshot(ASK)).waiting.rows;
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.jobId, [r.size.memMiB, r.size.source ?? "recorded", r.sizeUnsure ?? false]])), {
    "gh-own": [6144, "trigger", false], "gh-fork": [4096, "default", false], "chain-0123456789abcdef": [4096, "default", false], "gh-room": [3072, "recorded", false],
  });
});

test("switches set aside only the automation and follow-up they match, without exposing job data", async (t) => {
  const { TRIGGERS_FILE_VERSION } = await import("@edgehero/pi-dispatch/triggers");
  const logsDir = tempDir("pd-retry-off-");
  const triggersPath = join(tempDir("pd-retry-switch-"), "triggers.json");
  const projectsFile = join(tempDir("pd-retry-project-"), "projects.json");
  const cron = { off: true, on: { type: "cron", id: "roadmap-web", pattern: "0 * * * *" }, run: { kind: "local", folder: "/srv/web", command: "sync" } };
  const rule = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", resume: true, followUp: { mode: "off" } } };
  const write = () => nodeFs.writeFileSync(triggersPath, JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [cron, rule] }));
  write();
  const data = { kind: "github", repo: "acme/web", flow: "fix", trigger: { matched: { index: 1, type: "label", label: "pi:fix" } }, target: { type: "issue", number: 1, title: SECRET } };
  const followUp = { cause: "conflict", try: 1, of: 3, pullRequest: 2, base: "a".repeat(40), head: "b".repeat(40), checks: [] };
  const failed = [
    { id: "roadmap-due:roadmap-web:123", data: { ...cron.run, trigger: { id: cron.on.id } } },
    { id: "gh-follow-up-1", data: { ...data, followUp } },
    { id: "gh-first", data },
    { id: "gh-different-label", data: { ...data, followUp, trigger: { matched: { index: 1, type: "label", label: "pi:else" } } } },
    { id: "gh-different-flow", data: { ...data, followUp, flow: "review" } },
    { id: "gh-follow-up-2" },
  ];
  const queue = { ...quietQueue(), async getFailed() { return failed; } };
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir, triggersPath, projectsFile }, { makeQueueFn: () => queue, parseConnectionFn: () => ({}), redisFn: () => snapshotValkey(fakeValkey()), readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => [], nowFn: () => AT, readOnly: true });
  t.after(() => reader.dispose());
  const why = async () => {
    const s = await reader.snapshot(ASK);
    assert.doesNotMatch(JSON.stringify(s.failed), /SECRET|pi:fix|pi:else/);
    return s.failed.rows.map((r) => r.retryAside ?? null);
  };
  assert.deepEqual(await why(), ["off", "follow-up-off", null, null, null, null]);
  delete cron.off;
  rule.off = true;
  write();
  assert.deepEqual(await why(), [null, "off", "off", null, null, null]);
  delete rule.off;
  rule.run.followUp.mode = "on";
  write();
  assert.deepEqual(await why(), Array(failed.length).fill(null), "switching back on restores suggestions");
  rule.run.followUp.mode = "shadow";
  write();
  assert.deepEqual(await why(), [null, "follow-up-off", null, null, null, null]);
  rule.run.followUp.mode = "on";
  write();
  nodeFs.writeFileSync(projectsFile, JSON.stringify({ version: 3, projects: [{ id: "web", members: ["github:acme/web"], followUps: false }] }));
  assert.deepEqual(await why(), [null, "follow-up-off", null, "follow-up-off", "follow-up-off", null], "the project switch covers every follow-up but no ordinary job");
  nodeFs.unlinkSync(projectsFile);
  rule.off = true;
  cron.on.pattern = "not a schedule";
  write();
  assert.deepEqual(await why(), Array(failed.length).fill(null), "a file the loader refuses proves no switch");
});
