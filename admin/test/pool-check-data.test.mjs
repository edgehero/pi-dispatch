// Issue #1108: a confirmed model pool check queues one reference per call, where the row's own jobs go, and only for the
// row the preview read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { hostQueueName, makeQueue } from "@edgehero/pi-dispatch/queue";
import { parseConnection } from "@edgehero/pi-dispatch/connection";
import { tempDir } from "./helpers/temp-dir.mjs";
import { poolRowDigest } from "@edgehero/pi-dispatch/model-pool-checks";
import { enqueueModelPoolChecks, poolCheckJobId, POOL_CHECK_CHANGED } from "../src/pool-check-data.mjs";

const pool = ["anthropic/claude-opus-5-5", "anthropic/claude-haiku-4-5"];
const rows = [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "deliver", models: pool, modelSelection: { strategy: "random", candidates: pool } } }, { on: { type: "label", any: ["w"] }, run: { kind: "github", flow: "deliver", worker: "mini1", models: pool, modelSelection: { strategy: "random", candidates: pool } } }];

function deployment() {
  const dir = tempDir("pool-check-data-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ triggers: rows }));
  return triggersPath;
}
function fakeQueues() {
  const added = [];
  const opened = [];
  const queueFn = (_connection, { name }) => { opened.push(name); return { name, add: async (kind, data, opts) => { added.push({ name, kind, data, opts }); }, close: async () => {} }; };
  return { added, opened, queueFn };
}
const ticketDigest = "e".repeat(64);
const common = (triggersPath, q) => ({ url: "redis://127.0.0.1:1/0", triggersPath, ticketDigest, queueFn: q.queueFn, parseConnectionFn: () => ({}) });

test("one reference per candidate, ids from the ticket, on the shared queue or the row's run.worker's", async () => {
  const triggersPath = deployment();
  const q = fakeQueues();
  const got = await enqueueModelPoolChecks({ index: 0, rowDigest: poolRowDigest(rows[0]), capMicros: 70_000, candidates: pool }, common(triggersPath, q));
  assert.deepEqual(got, { ok: true, jobIds: [poolCheckJobId(ticketDigest, 0), poolCheckJobId(ticketDigest, 1)], queue: "pi-jobs" });
  assert.equal(poolCheckJobId(ticketDigest, 1), `model-pool-check-${"e".repeat(32)}-1`);
  assert.deepEqual(q.added.map((a) => [a.name, a.kind, a.data.modelPoolCheck.candidate, a.opts.attempts]), [["pi-jobs", "model-pool-check", pool[0], 1], ["pi-jobs", "model-pool-check", pool[1], 1]]);
  const pinned = fakeQueues();
  assert.equal((await enqueueModelPoolChecks({ index: 1, rowDigest: poolRowDigest(rows[1]), capMicros: 70_000, candidates: [pool[0]] }, common(triggersPath, pinned))).queue, "pi-jobs@mini1");
});

test("a row that moved since the preview, or a payload that is not a check, queues nothing", async () => {
  const triggersPath = deployment();
  const q = fakeQueues();
  assert.deepEqual(await enqueueModelPoolChecks({ index: 0, rowDigest: "0".repeat(64), capMicros: 70_000, candidates: pool }, common(triggersPath, q)), { refusal: POOL_CHECK_CHANGED });
  assert.match((await enqueueModelPoolChecks({ index: 0, rowDigest: poolRowDigest(rows[0]), capMicros: 70_000, candidates: [] }, common(triggersPath, q))).refusal, /Not a model pool check/);
  assert.match((await enqueueModelPoolChecks({ index: 0, rowDigest: poolRowDigest(rows[0]), capMicros: 70_000, candidates: pool }, { ...common(triggersPath, q), ticketDigest: "short" })).refusal, /Not a model pool check/);
  assert.deepEqual(q.opened, [], "no queue opened");
});

test("an add that fails after the first says how many were queued, so nobody starts it again blind", async () => {
  const triggersPath = deployment();
  let n = 0;
  const queueFn = () => ({ add: async () => { if (n++ > 0) throw new Error("connection reset"); }, close: async () => {} });
  const got = await enqueueModelPoolChecks({ index: 0, rowDigest: poolRowDigest(rows[0]), capMicros: 70_000, candidates: pool }, { url: "redis://127.0.0.1:1/0", triggersPath, ticketDigest, queueFn, parseConnectionFn: () => ({}) });
  assert.equal(got.partial, true);
  assert.match(got.invalid, /^1 of 2 checks were queued/);
});

test("a candidate whose check is still in line gets no second one, whoever confirms it, and a new one once that one is gone (#1361)", { skip: !process.env.VALKEY_TEST_URL && "needs VALKEY_TEST_URL" }, async (t) => {
  // A queue of its own, as a row pinned to a host nobody has.
  const worker = `t${randomUUID().slice(0, 12)}`, triggersPath = join(tempDir("pool-check-twice-"), "triggers.json");
  const pinned = (candidates) => ({ on: { type: "label", any: ["w"] }, run: { kind: "github", flow: "deliver", worker, models: candidates, modelSelection: { strategy: "random", candidates } } });
  writeFileSync(triggersPath, JSON.stringify({ triggers: [pinned(pool)] }));
  const rowDigest = poolRowDigest(pinned(pool)), queue = makeQueue(parseConnection(process.env.VALKEY_TEST_URL, { failFast: true }), { name: hostQueueName(worker) });
  t.after(async () => { await queue.obliterate({ force: true }); await queue.close(); });
  const ask = (ticket, candidates = pool) => enqueueModelPoolChecks({ index: 0, rowDigest, capMicros: 70_000, candidates }, { url: process.env.VALKEY_TEST_URL, triggersPath, ticketDigest: ticket.repeat(64) });
  const one = await ask("a", [pool[0]]);
  assert.deepEqual(one.jobIds, [poolCheckJobId("a".repeat(64), 0)]);
  assert.deepEqual((await ask("a", [pool[0]])).jobIds, one.jobIds, "the same ticket again is the same check");
  assert.deepEqual(await ask("b", [pool[0]]), { refusal: "Each of these checks is already in line or running. Nothing was queued." });
  const both = await ask("c");
  assert.deepEqual([both.partial, both.jobIds], [true, [poolCheckJobId("c".repeat(64), 1)]]);
  assert.match(both.invalid, /^1 of 2 checks were queued .*A check of anthropic\/claude-opus-5-5 was already in line or running\.$/);
  assert.equal(await queue.count(), 2);
  await (await queue.getJob(one.jobIds[0])).remove();
  assert.equal((await ask("d", [pool[0]])).ok, true, "one that was cancelled leaves room for another");
});
