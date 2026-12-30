import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { SEEN_SET, SEEN_TTL_MS, markSeen, seenKey } from "@edgehero/pi-dispatch/host-seen";
import { hostRetryKey } from "@edgehero/pi-dispatch/host-lost";
import { awayFrom } from "@edgehero/pi-dispatch/machine-names";
import { makeQueue } from "@edgehero/pi-dispatch/queue";
import { recoveryClaimKey } from "@edgehero/pi-dispatch/recovery-queue";
import { checkpointPointerKey } from "@edgehero/pi-dispatch/run-checkpoint";
import { makeAwayReads } from "../src/away-reads.mjs";

const base = process.env.VALKEY_TEST_URL;
const skip = base ? false : "needs VALKEY_TEST_URL";
// The set of machines is the whole fleet's, so no other file on this database starts a worker (worker/test/host-seen.integration.test.mjs is on another). Its queues have names of their own there.
const url = base ? Object.assign(new URL(base), { pathname: "/11" }).href : null;
const NAMES = ["build3", "mini1"];
let redis;
const queues = new Map();
const ownName = (name) => `host-away-${name}`;
const queueNamed = (name) => { if (!queues.has(name)) queues.set(name, makeQueue(parseConnection(url), { name: ownName(name) })); return queues.get(name); };
const clear = async () => {
  for (const name of ["pi-jobs", "pi-jobs@build3"]) await queueNamed(name).obliterate({ force: true });
  await redis.del(SEEN_SET, ...NAMES.map(seenKey), hostRetryKey("build3"), checkpointPointerKey("gh-kept"), checkpointPointerKey("gh-new"), recoveryClaimKey("gh-cut", 1));
};
before(async () => { if (!skip) { redis = makeRedisClient(url); await clear(); } });
after(async () => { if (redis) { await clear(); for (const q of queues.values()) await q.close(); await redis.quit(); } });

const issue = (n) => ({ kind: "github", repo: "acme/api", target: { type: "issue", number: n }, title: "a stranger's words" });
const pointer = (at) => JSON.stringify({ v: 1, host: "build3", hostQueue: "pi-jobs@build3", seq: 1, attempt: 1, at, jobDir: "job-abc" });

test("what became of each job of a machine that is away, off where the job is now, and no title of any", { skip }, async (t) => {
  // The records are in Valkey's own time; this process's clock may stand elsewhere, as it does in the suite's run 399 days ahead.
  const [s] = await redis.time(), off = Number(s) * 1000 - Date.now(), now = () => Date.now() + off;
  const ran = ["gh-kept", "gh-new", "gh-shared", "gh-again", "gh-gone"].map((id) => ({ id, p: "api", at: 5 }));
  await markSeen(redis, "build3", JSON.stringify(ran));
  await markSeen(redis, "mini1", "");
  await redis.pexpire(seenKey("build3"), SEEN_TTL_MS - 42 * 60_000);
  const own = queueNamed("pi-jobs@build3"), shared = queueNamed("pi-jobs");
  // A run with a checkpoint went on its machine's own queue; one of the last minute has only its checkpoint yet.
  await redis.set(checkpointPointerKey("gh-kept"), pointer(1_000)); await redis.set(checkpointPointerKey("gh-new"), pointer(2_000));
  await own.add("github", { ...issue(1), recoveryOf: "gh-kept", recovery: 1 }, { jobId: "gh-kept.r1" });
  await own.add("github", issue(9), { jobId: "gh-line" });
  await own.add("github", { ...issue(10), worker: "build3" }, { jobId: "gh-pinned" });
  await shared.add("github", issue(3), { jobId: "gh-shared" });
  await redis.hset(hostRetryKey("build3"), "f", JSON.stringify({ v: 1, host: "build3", queue: "pi-jobs", id: "gh-again", born: 1, attemptsMade: 1, at: 1, began: 1, cause: "runtime-not-answering", container: "pi-job-x", venue: "local" }));
  const reads = makeAwayReads({ redis, queueNamed, now });
  const { rows } = await reads.read({ hosts: [{ name: "mini1", jobs: [] }] });
  assert.deepEqual(rows.map((r) => [r.name, r.away]), [["build3", true]], "a machine that answers is no row");
  const by = Object.fromEntries(rows[0].work.map((w) => [w.runId, w]));
  assert.deepEqual(Object.entries(by).map(([id, w]) => [id, w.what, w.was, w.keptAt]), [
    ["gh-kept", "kept", true, 1_000], ["gh-new", "kept", true, 2_000], ["gh-shared", "any", true, null], ["gh-again", "again", true, null], ["gh-gone", "unknown", true, null], ["gh-pinned", "line", false, null], ["gh-line", "line", false, null],
  ]);
  // Whether another machine could be given it is the move's own answer.
  const goes = (await awayFrom(redis, "build3", { open: () => makeQueue(parseConnection(url), { name: ownName("pi-jobs@build3") }) })).goes.map(({ id }) => id);
  assert.deepEqual([by["gh-line"].moves, by["gh-pinned"].moves, by["gh-kept"].moves, rows[0].cut], [true, false, undefined, undefined]);
  assert.deepEqual(goes, ["gh-line"]);
  assert.deepEqual([by["gh-kept"].item, by["gh-line"].item, by["gh-kept"].project], ["github:acme/api#1", "github:acme/api#9", "api"]);
  assert.ok(!JSON.stringify(rows).includes("stranger"));
  // More than is looked up: said, so that nobody counts them as all.
  const many = Array.from({ length: 25 }, (_, i) => `gh-many-${i}`);
  for (const [i, id] of many.entries()) await own.add("github", issue(100 + i), { jobId: id });
  const [full] = (await reads.read({ hosts: [{ name: "mini1", jobs: [] }] })).rows;
  assert.deepEqual([full.cut, full.work.length], [true, 20]);
  // A run kept there is behind them all: still kept there, and in line for no other machine.
  assert.deepEqual(full.work.filter((w) => w.runId === "gh-kept").map((w) => [w.what, w.jobId, w.item]), [["kept", "gh-kept.r1", "github:acme/api#1"]]);
  for (const id of many) await (await own.getJob(id)).remove();
  // Another machine runs one of them.
  const worker = new (await import("bullmq")).Worker(ownName("pi-jobs"), null, { connection: parseConnection(url) });
  t.after(() => worker.close());
  await worker.getNextJob("t");
  const taken = async () => { const { what, by } = (await reads.read({ hosts: [{ name: "mini1", jobs: [] }] })).rows[0].work.find((w) => w.runId === "gh-shared"); return [what, by]; };
  assert.deepEqual(await taken(), ["taken", null], "before the machine that has it says so");
  await redis.hset(shared.toKey("gh-shared"), "processedOn", String(now() - 42 * 60_000));
  assert.deepEqual(await taken(), ["unknown", null], "one that ran before it went silent may be its own");
  assert.deepEqual((await reads.read({ hosts: [{ name: "mini1", jobs: JSON.stringify([{ id: "gh-shared", p: "api", at: 5 }]) }] })).rows[0].work.find((w) => w.runId === "gh-shared").by, "mini1");
  // The queue ends for good a run that nothing was kept of (`maxStalledCount: 0`); any other failure is a run that says how it ended.
  const { STALLED_FAILED_REASON } = await import("@edgehero/pi-dispatch/bullmq-internals");
  const over = { finishedOn: "2", processedOn: "1" };
  for (const [id, n, failedReason] of [["gh-cut", 5, STALLED_FAILED_REASON], ["gh-fail", 6, "it did not work"]]) {
    await shared.add("github", issue(n), { jobId: id });
    await redis.lrem(shared.toKey("wait"), 0, id);
    await redis.hset(shared.toKey(id), { ...over, failedReason });
    await redis.zadd(shared.toKey("failed"), 2, id);
  }
  await redis.hset(seenKey("build3"), "jobs", JSON.stringify([...ran, ...["gh-cut", "gh-fail"].map((id) => ({ id, p: "api", at: 5 }))]));
  const ends = (await reads.read({ hosts: [] })).rows[0].work;
  assert.deepEqual(["gh-cut", "gh-fail"].map((id) => ends.find((w) => w.runId === id)).map((w) => [w.what, w.item, w.over]), [["cut", "github:acme/api#5", true], ["ended", "github:acme/api#6", undefined]]);
  await redis.set(recoveryClaimKey("gh-cut", 1), "x", "PX", 60_000);
  assert.equal((await reads.read({ hosts: [] })).rows[0].work.find((w) => w.runId === "gh-cut").what, "left", "it had a recovery, which is in no line any more");
  // One that went on from its checkpoint and ended, on its machine's own line: what its first job says is over.
  await own.add("github", { ...issue(5), recoveryOf: "gh-cut", recovery: 1 }, { jobId: "gh-cut.r1" });
  await redis.lrem(own.toKey("wait"), 0, "gh-cut.r1");
  await redis.hset(own.toKey("gh-cut.r1"), { finishedOn: "4", processedOn: "3", returnvalue: "{}" });
  await redis.zadd(own.toKey("completed"), 4, "gh-cut.r1");
  assert.equal((await reads.read({ hosts: [] })).rows[0].work.find((w) => w.runId === "gh-cut").what, "ended");
  // While no other machine has a slot the queue keeps such a run in line, and whoever picks it up ends it: no machine runs it as it stands.
  const inLine = async () => { const w = (await reads.read({ hosts: [] })).rows[0].work.find((x) => x.runId === "gh-line2"); return [w.what, w.over]; };
  await shared.add("github", issue(7), { jobId: "gh-line2" });
  await redis.hset(seenKey("build3"), "jobs", JSON.stringify([...ran, { id: "gh-line2", p: "api", at: 5 }]));
  assert.deepEqual(await inLine(), ["any", undefined]);
  await redis.hset(shared.toKey("gh-line2"), "defa", STALLED_FAILED_REASON);
  assert.deepEqual(await inLine(), ["cut", false]);
  await redis.set(checkpointPointerKey("gh-line2"), pointer(3_000));
  assert.deepEqual(await inLine(), ["kept", undefined]);
  await redis.del(checkpointPointerKey("gh-line2"));
  await (await shared.getJob("gh-line2")).remove();
  await redis.hset(seenKey("build3"), "jobs", JSON.stringify(ran));
  // And it is back: what it ran is still said, with how long it was away.
  await markSeen(redis, "build3", "");
  const [back] = (await reads.read({ hosts: [] })).rows;
  assert.deepEqual([back.away, back.back.from, back.work.filter((w) => w.was).length], [false, rows[0].at, 5]);
  assert.deepEqual((await makeAwayReads({ redis, queueNamed, now: () => now() + 86_402_000 }).read({})).rows, [], "a day later nobody is told any more");
});
