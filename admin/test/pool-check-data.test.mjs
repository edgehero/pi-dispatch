// Issue #1108: a confirmed model pool check queues one reference per call, where the row's own jobs go, and only for the
// row the preview read.
import assert from "node:assert/strict";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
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
