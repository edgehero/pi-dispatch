import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { COUNTER_RESTORE_KEY, deploymentWindowsAt, deploymentWindowsOf, holdDeltas, releaseDollars, reserveDollars, settleDollars } from "@edgehero/pi-dispatch/dollar-budget";
import { makeRedisClient } from "../../worker/src/connection.mjs";
import { makeCountedDollars } from "../../worker/src/counted-dollars.mjs";
import { makeHostOperations } from "../../worker/src/host-operations.mjs";
import { makeRunBudgetLedger } from "../../worker/src/run-budget-ledger.mjs";
import { makeCounterRestore } from "../src/counter-restore.mjs";
import { SPEND_ACTIONS } from "../src/console/spend-actions.mjs";
import * as readModel from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361: the restore of a lost counter against what runs do meanwhile, on a real Valkey with the real scripts on both sides:
// the worker's reserve, settle and answer, and the console's read, token and write.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the counter restore tests require VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const redis = url ? makeRedisClient(url) : null;
after(() => redis?.disconnect());
const restore = SPEND_ACTIONS.find((a) => a.name === "dollar-counter-restore");
const usd = (n) => Math.round(n * 1e6);
const TAG = "0123456789abcdef";
const MONTHS = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2032, i, 1)).toISOString().slice(0, 7));

/** One machine and one console over the lane's own Valkey, in a month no other test uses. */
async function deployment() {
  const now = Date.parse(`${MONTHS.shift()}-15T12:00:00.000Z`);
  const at = deploymentWindowsAt(now);
  const key = at.month.key;
  const lose = () => redis.del(COUNTER_RESTORE_KEY, ...["day", "week", "month"].map((w) => at[w].key));
  await lose();
  const logsDir = tempDir("counter-restore-");
  const running = [];
  const counted = makeCountedDollars({ host: "ada", logsDir, valkey: TAG, retentionDays: 0, running: () => running, now: () => now });
  const ops = makeHostOperations({ host: "ada", countedDollars: counted, now: () => now });
  const told = (hold, over = {}) => deploymentWindowsOf(hold, { applied: 0, target: hold.amountMicros, recorded: hold.amountMicros, valkey: TAG, ...over });
  const d = {
    now, key, lose, running, ops, hooks: [],
    get: () => redis.get(key),
    /** A job as the processor runs it: reserved, and its money on its running entry. */
    async start(id, dollars, caps = { day: usd(500), week: usd(500), month: usd(500) }) {
      const { hold } = await reserveDollars(redis, { ledgers: [{ keyPrefix: "budget:usd", caps }], amountMicros: usd(dollars), now: new Date(now) });
      const job = { id, at: now - 1000, hold, counted: { moving: false, parts: [{ micros: hold.amountMicros, in: told(hold) ?? {} }] } };
      running.push(job);
      return job;
    },
    /** Its settlement, which a run that waits for a person makes long before its record. */
    async settle(job, dollars) {
      job.counted = { moving: true, parts: job.counted.parts };
      await settleDollars(redis, job.hold, usd(dollars));
      job.counted = { moving: false, parts: [{ micros: usd(dollars), in: told(job.hold) ?? {} }] };
      job.dollars = { basis: "metered", settledMicros: usd(dollars), reservedIn: told(job.hold) };
    },
    record(job) {
      const path = join(logsDir, `${job.id}.json`);
      writeFileSync(path, JSON.stringify({ jobId: job.id, host: "ada", startedAt: new Date(now - 1000).toISOString(), endedAt: new Date(now).toISOString(), outcome: "completed", dollars: job.dollars }));
      utimesSync(path, now / 1000, now / 1000);
      running.splice(running.indexOf(job), 1);
    },
    async ran(id, dollars) { const job = await d.start(id, dollars); await d.settle(job, dollars); d.record(job); },
  };
  d.console = ({ answered = async () => {}, asked = async () => {} } = {}) => {
    const rm = {
      ...readModel,
      deploymentCaps: () => ({ day: usd(500), week: usd(500), month: usd(500) }),
      readHosts: async () => ({ hosts: [{ name: "ada", version: "5.9.0" }] }),
      readFleetRecords: async () => ({ records: [], unread: false }),
    };
    const hostRequests = { async askHost({ op, phase, input }) { await asked(); const out = await d.ops[phase](op, input); await answered(); return out; } };
    const counterRestore = makeCounterRestore({ rm, paths: { valkeyUrl: url, settingsFile: "s" }, env: {}, hostRequests, now: () => now });
    const ctx = { session: { role: "operator", name: "rob" }, a: { counterRestore } };
    return { preview: () => restore.preview({ window: "month" }, ctx), confirm: (out) => restore.apply(out, ctx) };
  };
  return d;
}

test("a job that settles into the missing counter between its machine's answer and the write refuses it", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 4);
  const job = await d.start("two", 2);
  assert.equal(await d.get(), "6000000");
  await d.lose();
  const out = await d.console().preview();
  assert.equal(out.plan.to, usd(6));
  const got = await d.console({ answered: () => d.settle(job, 0.5) }).confirm(out);
  assert.match(got.invalid, /^A run ended meanwhile.*Nothing was changed\. Look again\.$/);
  assert.equal(await d.get(), null, "the counter still reads as it did, and nothing was written");
  // Look again: the run has settled and waits for its person, so no record says it yet, and the sum is the truth.
  const again = await d.console().preview();
  assert.equal(again.plan.to, usd(4.5));
  assert.deepEqual(await d.console().confirm(again), { ok: true });
  assert.equal(await d.get(), "4500000");
  d.record(job);
  assert.match((await d.console().preview()).unchanged, /come to \$4\.50/, "and its record then says the same, once");
});

test("a counter that a settlement clamps at 0 reads the same and refuses the write too", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 4);
  const job = await d.start("two", 2);
  await redis.set(d.key, "0");
  const out = await d.console().preview();
  assert.match((await d.console({ answered: () => d.settle(job, 0.5) }).confirm(out)).invalid, /^A run ended meanwhile/);
  assert.equal(await d.get(), "0");
});

test("a refund and a recorded hold's settlement refuse it as well, and one at exactly what was held does not", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 4);
  const job = await d.start("two", 2);
  await d.lose();
  const out = await d.console().preview();
  assert.match((await d.console({ answered: () => releaseDollars(redis, job.hold) }).confirm(out)).invalid, /^A run ended meanwhile/);
  await redis.del("run:budget:armed");
  const ledger = makeRunBudgetLedger({ redis, now: () => d.now });
  const ledgers = [{ keyPrefix: "budget:usd", caps: { day: usd(500), week: null, month: usd(500) } }];
  const { hold } = await ledger.reserveHold("armed", 1, { ledgers, amountMicros: usd(1), now: new Date(d.now) });
  await d.lose();
  const moved = () => ledger.settleHold("armed", 1, hold, { deltas: holdDeltas(hold, () => usd(0.25)) });
  assert.match((await d.console({ answered: moved }).confirm(out)).invalid, /^A run ended meanwhile/);
  assert.equal(await d.get(), null);
  // Settled at its whole hold: the sum is as true as before, and nothing came off anything.
  assert.deepEqual(await d.console({ answered: () => settleDollars(redis, job.hold, usd(2)) }).confirm(out), { ok: true });
  assert.equal(await d.get(), "6000000");
  await redis.del("run:budget:armed");
});

test("a job that reserves after the counter was read and is refunded before the write leaves the value as it was, and refuses it", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 4);
  await redis.set(d.key, "1000000");
  const out = await d.console().preview();
  let job;
  const got = await d.console({ asked: async () => { job = await d.start("two", 0.5); d.running.pop(); }, answered: () => releaseDollars(redis, job.hold) }).confirm(out);
  assert.match(got.invalid, /^A run ended meanwhile/);
  assert.equal(await d.get(), "1000000");
});

/** A job Valkey refuses, held between its reserve and its give-back: `{ back() }` lets it give back and waits until it has. */
async function refusedJob(d, dollars) {
  let go;
  let reached;
  const gate = new Promise((resolve) => { go = resolve; });
  const added = new Promise((resolve) => { reached = resolve; });
  const client = { incrby: (...a) => redis.incrby(...a), expire: (...a) => redis.expire(...a), async eval(...a) { reached(); await gate; return redis.eval(...a); } };
  const done = reserveDollars(client, { ledgers: [{ keyPrefix: "budget:usd", caps: { day: null, week: null, month: usd(1) } }], amountMicros: usd(dollars), now: new Date(d.now) });
  await added;
  return { async back() { go(); const got = await done; assert.deepEqual([got.allowed, got.stranded], [false, 0]); } };
}

test("a refused job whose money was in the counter as it was read, and a new one that takes as much: the counter reads the same, and the write is refused", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 6);
  await redis.set(d.key, "1000000");
  const refused = await refusedJob(d, 2);
  assert.equal(await d.get(), "3000000");
  const out = await d.console().preview();
  const got = await d.console({ answered: async () => { await refused.back(); await d.start("two", 2); } }).confirm(out);
  assert.equal(await d.get(), "3000000", "as it was read, and $8.00 is what a sum would have to say");
  assert.match(got.invalid, /^A run ended meanwhile/);
});

test("a counter lost between a refused job's reserve and its give-back is not made again below zero, and can be put back", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 6);
  const refused = await refusedJob(d, 2);
  await d.lose();
  await refused.back();
  assert.equal(await d.get(), null);
  assert.deepEqual(await d.console().confirm(await d.console().preview()), { ok: true });
  assert.equal(await d.get(), "6000000");
});

test("a flush between the answers and the write takes the token along, and refuses it", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 4);
  await d.lose();
  const out = await d.console().preview();
  assert.match((await d.console({ answered: d.lose }).confirm(out)).invalid, /^A run ended meanwhile, or another console is restoring a counter/);
  assert.equal(await d.get(), null);
});

test("two consoles at once: the later one's token stands, the other is refused, and the counter is raised once", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 4);
  await d.lose();
  const out = await d.console().preview();
  let second;
  const first = await d.console({ answered: async () => { second = await d.console().confirm(out); } }).confirm(out);
  assert.deepEqual(second, { ok: true });
  assert.match(first.invalid, /another console is restoring a counter/);
  assert.equal(await d.get(), "4000000");
  assert.equal(await redis.get(COUNTER_RESTORE_KEY), null, "a token writes once");
});

test("a job that started before the cap was set holds nothing in its counter, so it is not in the sum", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 4);
  const early = await d.start("early", 2, { day: usd(500), week: null, month: null });
  assert.equal(await d.get(), "4000000", "it is in the day's counter alone");
  await d.lose();
  const out = await d.console().preview();
  assert.equal(out.plan.to, usd(4));
  assert.deepEqual(await d.console().confirm(out), { ok: true });
  await d.settle(early, 0.5);
  assert.equal(await d.get(), "4000000", "and its settlement takes nothing off it");
});

test("a worker from before the question, whose settlement leaves the token, refuses the restore by its version", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 4);
  await d.lose();
  // What an older worker answers to an operation it does not have.
  d.ops = makeHostOperations({ host: "ada", now: () => d.now });
  assert.equal((await d.ops.plan("counted-dollars", {})).reason, "unsupported");
  assert.match((await d.console().preview()).refusal, /ada's worker \(version 5\.9\.0\) is from before the console could ask this\. Nothing was changed\./);
  assert.equal(await d.get(), null);
  assert.equal(await redis.get(COUNTER_RESTORE_KEY), null, "and a look puts no token");
});

test("a job that takes or settles money while its machine answers refuses, whichever step it is at", { skip }, async () => {
  const d = await deployment();
  await d.ran("one", 4);
  const job = await d.start("two", 2);
  await d.lose();
  job.counted = { ...job.counted, moving: true };
  assert.match((await d.console().preview()).refusal, /a job on ada is taking or settling money right now, or what it has in this counter is not known/);
});
