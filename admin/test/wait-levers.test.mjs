import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { clearModelCooldown, planCooldownClear, planStartNow, startNowJob, startNowRefusal } from "../src/read-model.mjs";
import { makeQueue } from "@edgehero/pi-dispatch/queue";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { deferHsetArgs, deferKey } from "@edgehero/pi-dispatch/defer-reasons";
import { loginCooldownsKey, modelCooldownKey } from "@edgehero/pi-dispatch/model-cooldowns";
import { parseStartNow, startNowKey } from "@edgehero/pi-dispatch/wait-state";

/**
 * Issues #1336 and #1337: the console's Start now and Clear cooldown planners and funnels against a LIVE Valkey and the
 * pinned BullMQ (5.80.4): the mark the worker's wait gate reads and the promote, a wait that moved since the preview
 * refused with nothing written, a cooldown deleted only while it is the one the preview read, and the jobs it held
 * woken. Each test's queue is a host queue of its own (`pi-jobs@wl-<now>-<n>-<random>`, which `openFleet` finds), job ids
 * and model references carry a random tail, and only this test's keys are deleted. Skips without VALKEY_TEST_URL, and
 * refuses to skip when CI requires the integration tests. The argument refusals run on any machine.
 */

const URL_ = process.env.VALKEY_TEST_URL;
if (!URL_ && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") {
  throw new Error("wait-levers REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
}
const live = { skip: URL_ ? false : "VALKEY_TEST_URL not set; the wait levers' live checks skipped locally", timeout: 30_000 };

let counter = 0;
const uniqueQueueName = () => `pi-jobs@wl-${Date.now()}-${counter++}-${Math.random().toString(36).slice(2, 8)}`;
const tail = () => `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, { timeoutMs = 10_000, intervalMs = 25 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await fn()) return;
    if (Date.now() >= deadline) throw new Error(`timed out after ${timeoutMs}ms`);
    await sleep(intervalMs);
  }
}

/** A host queue of its own, a raw client, and a teardown that removes only what this test made. */
async function setup() {
  const redis = makeRedisClient(URL_);
  const name = uniqueQueueName();
  const queue = makeQueue(parseConnection(URL_, { failFast: true }), { name });
  await until(async () => (await redis.exists(`bull:${name}:meta`)) === 1);
  const ids = new Set();
  const keys = new Set();
  return {
    redis,
    queue,
    name,
    id: (what) => {
      const id = `wl-${what}-${tail()}`;
      ids.add(id);
      return id;
    },
    key: (k) => (keys.add(k), k),
    async done() {
      await queue.obliterate({ force: true }).catch(() => {});
      await queue.close().catch(() => {});
      for (const id of ids) await redis.del(deferKey(id), startNowKey(id), `wait:job:${id}`).catch(() => {});
      for (const k of keys) await redis.del(k).catch(() => {});
      redis.disconnect();
    },
  };
}

const forgeData = (n, extra = {}) => ({ kind: "github", repo: "acme/web", target: { type: "issue", number: n }, title: "SECRET TITLE", ...extra });

/** A defer record as the worker writes it, its `until` the job's due, `at` the instant it was written. */
async function writeRecord(redis, jobId, rec) {
  await redis.hset(deferKey(jobId), ...deferHsetArgs({ n: randomBytes(8).toString("hex"), ...rec }));
}

test("the planners and funnels refuse a malformed id, expect or model before any read", async () => {
  const never = () => {
    throw new Error("no read");
  };
  assert.equal((await planStartNow({ url: "redis://x", jobId: "a b", redisFn: never, queueFn: never })).status, 400);
  assert.equal((await planStartNow({ url: "redis://x", jobId: "gh-1", queue: 5, redisFn: never, queueFn: never })).status, 400);
  for (const expect of [null, {}, { queue: "pi-jobs", why: "host-slot", recordedAt: 1 }, { queue: "pi-jobs", why: "wait-hold" }, { queue: "", why: "wait-hold", recordedAt: 1 }]) {
    assert.ok(typeof (await startNowJob({ url: "redis://x", jobId: "gh-1", expect, by: "alice", redisFn: never, queueFn: never })).invalid === "string", JSON.stringify(expect));
  }
  assert.match((await startNowJob({ url: "redis://x", jobId: "gh-1", expect: { queue: "pi-jobs", why: "wait-hold", recordedAt: 1 }, by: "Not A Name", redisFn: never, queueFn: never })).invalid, /console name/);
  assert.equal((await planCooldownClear({ url: "redis://x", model: "no-slash", redisFn: never })).status, 400);
  assert.match((await clearModelCooldown({ url: "redis://x", model: "openai/gpt-a", expect: {}, redisFn: never })).invalid, /cooldown end/);
  assert.match(startNowRefusal("changed", { jobId: "gh-1" }), /nothing was changed \(job gh-1\)$/);
});

test("Start now on a job held on its check: the plan names what is skipped; the confirm writes the mark and promotes it", live, async () => {
  const v = await setup();
  try {
    const jobId = v.id("held");
    const due = Date.now() + 120_000;
    await v.queue.add("github", forgeData(3, { waitFor: [{ profile: "ci-green" }] }), { jobId, delay: 120_000 });
    const at = Date.now();
    await writeRecord(v.redis, jobId, { why: "wait-hold", at, until: due });
    const planned = await planStartNow({ url: URL_, jobId, queue: v.name });
    assert.ok(planned.plan, JSON.stringify(planned));
    const { waiting, ...plan } = planned.plan;
    assert.deepEqual(plan, { jobId, queue: v.name, why: "wait-hold", skip: "check", recordedAt: at, untilAt: due, target: "acme/web#3", profiles: ["ci-green"], afterAhead: false });
    assert.equal(waiting.why, "wait-hold");
    assert.ok(!JSON.stringify(planned).includes("SECRET"), "the job's data never leaves the planner but as its profiles' names");
    const done = await startNowJob({ url: URL_, jobId, expect: { queue: v.name, why: "wait-hold", recordedAt: at }, by: "alice" });
    assert.deepEqual(done, { ok: true, jobId, queue: v.name, skip: "check" });
    const mark = parseStartNow(await v.redis.get(startNowKey(jobId)));
    assert.deepEqual([mark.skip, mark.by], ["check", "alice"]);
    const ttl = await v.redis.pttl(startNowKey(jobId));
    assert.ok(ttl > 23 * 3600_000 && ttl <= 24 * 3600_000, `a day: ${ttl}`);
    assert.equal(await (await v.queue.getJob(jobId)).getState(), "waiting", "promoted: picked up at the next pickup");
  } finally {
    await v.done();
  }
});

test("Start now refuses a job whose wait moved since the preview, and a job that is not held, writing nothing", live, async () => {
  const v = await setup();
  try {
    const jobId = v.id("moved");
    const due = Date.now() + 120_000;
    await v.queue.add("github", forgeData(4), { jobId, delay: 120_000 });
    const at = Date.now();
    await writeRecord(v.redis, jobId, { why: "deferred-start", at, until: due });
    assert.equal((await planStartNow({ url: URL_, jobId, queue: v.name })).plan.skip, "date");
    // Another deferral since the preview: a new record, a new `at`.
    await writeRecord(v.redis, jobId, { why: "deferred-start", at: at + 5, until: due });
    const refused = await startNowJob({ url: URL_, jobId, expect: { queue: v.name, why: "deferred-start", recordedAt: at }, by: "alice" });
    assert.equal(refused.invalid, startNowRefusal("changed", { jobId }));
    assert.equal(await v.redis.exists(startNowKey(jobId)), 0, "no mark");
    assert.equal(await (await v.queue.getJob(jobId)).getState(), "delayed", "not promoted");
    // A reason Start now does not lift.
    await writeRecord(v.redis, jobId, { why: "host-slot", at: at + 9, until: due });
    const slot = await planStartNow({ url: URL_, jobId, queue: v.name });
    assert.deepEqual([slot.status, slot.refusal], [409, startNowRefusal("reason", { jobId, why: "host-slot" })]);
    // A job in the wait list is not held.
    const waiting = v.id("waiting");
    await v.queue.add("github", forgeData(5), { jobId: waiting });
    const notHeld = await planStartNow({ url: URL_, jobId: waiting, queue: v.name });
    assert.deepEqual([notHeld.status, notHeld.refusal], [409, startNowRefusal("notHeld", { jobId: waiting, state: "waiting" })]);
  } finally {
    await v.done();
  }
});

test("Clear cooldown clears every payer's of the model, each named, and none where one moved since the preview (#1605)", live, async () => {
  const v = await setup();
  const ref = `openai/gpt-wl-${tail()}`;
  const [key, logins] = [v.key(modelCooldownKey(ref)), v.key(loginCooldownsKey(ref))];
  const until = Date.now() + 3_600_000;
  const row = (at) => JSON.stringify({ kind: "rate-limited", until: at });
  try {
    await v.redis.hset(logins, "two", row(until), "old", row(Date.now() - 1_000));
    assert.deepEqual(await planCooldownClear({ url: URL_, model: ref }), { plan: { model: ref, kind: "rate-limited", until, rows: [{ login: "two", kind: "rate-limited", until }] } });
    await v.redis.set(key, row(until - 5), "PX", 3_600_000);
    await v.redis.hset(logins, "one", row(until - 9));
    const { plan } = await planCooldownClear({ url: URL_, model: ref });
    assert.deepEqual([plan.until, plan.rows.map(({ login }) => login)], [until, [null, "one", "two"]]);
    await v.redis.hset(logins, "one", row(until + 1));
    assert.match((await clearModelCooldown({ url: URL_, model: ref, expect: plan })).invalid, /failed again since the preview/);
    assert.deepEqual([await v.redis.exists(key), await v.redis.hlen(logins)], [1, 3], "nothing was cleared");
    const again = (await planCooldownClear({ url: URL_, model: ref })).plan;
    // A failure that lands between the confirm's own read and its delete: the script compares each value it read.
    const racing = (...args) => { const client = makeRedisClient(...args); const send = client.eval.bind(client); client.eval = async (...rest) => { await v.redis.hset(logins, "two", row(until + 2)); return send(...rest); }; return client; };
    assert.match((await clearModelCooldown({ url: URL_, model: ref, expect: again, redisFn: racing })).invalid, /changed while it was being cleared/);
    assert.deepEqual([await v.redis.exists(key), await v.redis.hlen(logins)], [1, 3], "nothing was cleared");
    await v.redis.hset(logins, "two", row(until));
    assert.equal((await clearModelCooldown({ url: URL_, model: ref, expect: { until: again.until, rows: again.rows } })).ok, true);
    assert.deepEqual([await v.redis.exists(key), await v.redis.hkeys(logins)], [0, ["old"]]);
  } finally {
    await v.done();
  }
});

test("Clear cooldown: the plan reads the cooldown; the confirm deletes it only as read, and wakes the jobs it held", live, async () => {
  const v = await setup();
  const ref = `openai/gpt-wl-${tail()}`;
  const other = `openai/gpt-wl-other-${tail()}`;
  const key = v.key(modelCooldownKey(ref));
  try {
    const until = Date.now() + 3_600_000;
    await v.redis.set(key, JSON.stringify({ kind: "rate-limited", until }), "PX", 3_600_000);
    const planned = await planCooldownClear({ url: URL_, model: ref });
    assert.deepEqual(planned, { plan: { model: ref, kind: "rate-limited", until, rows: [{ login: null, kind: "rate-limited", until }] } });
    // Two jobs wait on models: one held by this model's cooldown, one by another's.
    const held = v.id("cooling");
    const elsewhere = v.id("elsewhere");
    for (const [jobId, models] of [[held, [{ ref, blocker: "cooldown", freeAt: until }]], [elsewhere, [{ ref: other, blocker: "cooldown", freeAt: until }]]]) {
      await v.queue.add("github", forgeData(6), { jobId, delay: 60_000 });
      const due = Number((await v.redis.zscore(`bull:${v.name}:delayed`, jobId))) / 4096;
      await writeRecord(v.redis, jobId, { why: "model-cooldown", at: Date.now(), until: Math.floor(due), models, strategy: "failover" });
    }
    // A newer failure since the preview: another end, refused with the key untouched.
    await v.redis.set(key, JSON.stringify({ kind: "rate-limited", until: until + 1 }), "PX", 3_600_000);
    const again = await clearModelCooldown({ url: URL_, model: ref, expect: { until } });
    assert.match(again.invalid, /failed again since the preview/);
    assert.equal(await v.redis.exists(key), 1);
    const cleared = await clearModelCooldown({ url: URL_, model: ref, expect: { until: until + 1 } });
    assert.equal(cleared.ok, true, JSON.stringify(cleared));
    assert.equal(cleared.woken, 1);
    assert.equal(await v.redis.exists(key), 0, "the cooldown is gone");
    assert.equal(await (await v.queue.getJob(held)).getState(), "waiting", "the job it held asks for its model again now");
    assert.equal(await (await v.queue.getJob(elsewhere)).getState(), "delayed", "a job another model holds sleeps on");
    // A row whose end has passed (its key outlived it): nothing to clear, as for one that is gone.
    await v.redis.set(key, JSON.stringify({ kind: "rate-limited", until: Date.now() - 1000 }), "PX", 60_000);
    const ended = await planCooldownClear({ url: URL_, model: ref });
    assert.deepEqual([ended.status, ended.refusal], [409, `${ref}'s cooldown has ended; nothing to clear`]);
    await v.redis.set(key, "not json", "PX", 60_000);
    assert.match((await planCooldownClear({ url: URL_, model: ref })).refusal, /is not one this console can read/);
    await v.redis.del(key);
    // Gone now: nothing to clear.
    const gone = await planCooldownClear({ url: URL_, model: ref });
    assert.deepEqual([gone.status, gone.refusal], [409, `${ref} is not cooling down; nothing to clear`]);
    assert.match((await clearModelCooldown({ url: URL_, model: ref, expect: { until } })).invalid, /ended or was cleared since the preview/);
  } finally {
    await v.done();
  }
});
