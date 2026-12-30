import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { changeHeldJob, clearModelCooldown, planCooldownClear, planHeldChange, planOtherModel, planStartNow, startNowJob, startNowRefusal, startOnOtherModel } from "../src/read-model.mjs";
import { HELD_CHECK_KEEP, HELD_CHECK_NONE, heldChangeOf, heldChangeRefusal, waitChecksOf } from "../src/held-change.mjs";
import { OTHER_MODEL_REFUSALS } from "../src/other-model.mjs";
import { makeQueue } from "@edgehero/pi-dispatch/queue";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { deferHsetArgs, deferKey } from "@edgehero/pi-dispatch/defer-reasons";
import { loginCooldownsKey, modelCooldownKey } from "@edgehero/pi-dispatch/model-cooldowns";
import { parseStartNow, startNowKey } from "@edgehero/pi-dispatch/wait-state";

/**
 * Issues #1336, #1337 and #1361: the console's Start now, Clear cooldown and held job's change planners and funnels against a LIVE Valkey and the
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
    const planned = await planCooldownClear({ url: URL_, model: ref, now: Date.now });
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
    const again = await clearModelCooldown({ url: URL_, model: ref, expect: { until }, now: Date.now });
    assert.match(again.invalid, /failed again since the preview/);
    assert.equal(await v.redis.exists(key), 1);
    const cleared = await clearModelCooldown({ url: URL_, model: ref, expect: { until: until + 1 }, now: Date.now });
    assert.equal(cleared.ok, true, JSON.stringify(cleared));
    assert.equal(cleared.woken, 1);
    assert.equal(await v.redis.exists(key), 0, "the cooldown is gone");
    assert.equal(await (await v.queue.getJob(held)).getState(), "waiting", "the job it held asks for its model again now");
    assert.equal(await (await v.queue.getJob(elsewhere)).getState(), "delayed", "a job another model holds sleeps on");
    // A row whose end has passed (its key outlived it): nothing to clear, as for one that is gone.
    await v.redis.set(key, JSON.stringify({ kind: "rate-limited", until: Date.now() - 1000 }), "PX", 60_000);
    const ended = await planCooldownClear({ url: URL_, model: ref, now: Date.now });
    assert.deepEqual([ended.status, ended.refusal], [409, `${ref}'s cooldown has ended; nothing to clear`]);
    await v.redis.set(key, "not json", "PX", 60_000);
    assert.match((await planCooldownClear({ url: URL_, model: ref, now: Date.now })).refusal, /is not one this console can read/);
    await v.redis.del(key);
    // Gone now: nothing to clear.
    const gone = await planCooldownClear({ url: URL_, model: ref, now: Date.now });
    assert.deepEqual([gone.status, gone.refusal], [409, `${ref} is not cooling down; nothing to clear`]);
    assert.match((await clearModelCooldown({ url: URL_, model: ref, expect: { until }, now: Date.now })).invalid, /ended or was cleared since the preview/);
  } finally {
    await v.done();
  }
});

// ── Issue #1361: change when a held job starts ───────────────────────────────────────────────────────────────────────

const NOW = Date.parse("2026-12-01T10:00:00Z");
const LIMITS = { now: NOW, datedMaxMs: 60 * 86_400_000, afterMaxMs: 30 * 86_400_000, declared: ["ci-green", "nightly-ok"] };
const iso = (ms) => new Date(ms).toISOString();
const inHours = (h) => NOW + h * 3_600_000;

test("a held job's change, pure: its time is the requester's date or the trigger's own, its check a declared one, and the rest of its data stays", () => {
  const held = forgeData(1, { waitFor: [{ after: iso(inHours(2)) }, { profile: "ci-green" }], trigger: { matched: { index: 2 } } });
  const moved = heldChangeOf(held, { after: iso(inHours(5)) }, LIMITS);
  assert.deepEqual(moved.data, { ...held, waitFor: [{ after: iso(inHours(5)) }, { profile: "ci-green" }] }, "nothing else moves");
  assert.deepEqual([moved.was, moved.will], [{ at: inHours(2), checks: ["ci-green"] }, { at: inHours(5), checks: ["ci-green"] }]);
  assert.deepEqual(heldChangeOf(held, { check: "nightly-ok" }, LIMITS).data.waitFor, [{ after: iso(inHours(2)) }, { profile: "nightly-ok" }]);
  assert.deepEqual(heldChangeOf(held, { check: HELD_CHECK_NONE }, LIMITS).data.waitFor, [{ after: iso(inHours(2)) }]);
  assert.deepEqual(heldChangeOf(held, { after: "" }, LIMITS).data.waitFor, [{ profile: "ci-green" }], "no time, its check stays");
  // A dated job: the date moves, its trigger's own wait stays beside it, and what else the date carries is kept.
  const dated = forgeData(2, { deferredStart: { at: inHours(24), source: "comment" }, waitFor: [{ after: iso(inHours(3)) }, { profile: "ci-green" }] });
  const later = heldChangeOf(dated, { after: "2026-12-04T09:00+01:00" }, LIMITS);
  assert.deepEqual(later.data.deferredStart, { at: Date.parse("2026-12-04T08:00:00Z"), source: "comment" });
  assert.deepEqual([later.data.waitFor, later.ownAfter], [dated.waitFor, inHours(3)]);
  // No date on a dated job with a check: the date has come, and the check decides.
  assert.deepEqual(heldChangeOf(dated, { after: "" }, LIMITS).data.deferredStart, { at: NOW, source: "comment" });
  // A dated job with no wait of its own can take a check.
  const plain = forgeData(3, { deferredStart: { at: inHours(24), source: "console" } });
  assert.deepEqual(heldChangeOf(plain, { check: "ci-green" }, LIMITS).data.waitFor, [{ profile: "ci-green" }]);
  // Its item was read again at its date: what it waits for now is its trigger's own wait, never the date behind it.
  const read = forgeData(4, { deferredStart: { at: inHours(-1), source: "comment", read: inHours(-1) }, waitFor: [{ profile: "ci-green" }] });
  const reread = heldChangeOf(read, { check: "nightly-ok" }, LIMITS);
  assert.deepEqual([reread.data.deferredStart, reread.data.waitFor], [read.deferredStart, [{ profile: "nightly-ok" }]]);
  // So it is where the date came and nobody wrote that it was read: a new time is its trigger's, and the date behind it stays as it was.
  const came = forgeData(5, { deferredStart: { at: inHours(-1), source: "comment" }, waitFor: [{ profile: "ci-green" }] });
  const given = heldChangeOf(came, { after: iso(inHours(5)) }, LIMITS);
  assert.deepEqual([given.was.at, given.data.deferredStart, given.data.waitFor], [null, came.deferredStart, [{ after: iso(inHours(5)) }, { profile: "ci-green" }]]);
  assert.deepEqual(heldChangeOf(came, { after: "", check: "nightly-ok" }, LIMITS).data.waitFor, [{ profile: "nightly-ok" }]);
});

test("a held job's change refuses what its worker would end it for, what its item says, and what would start it", () => {
  const check = forgeData(1, { waitFor: [{ profile: "ci-green" }] });
  const time = forgeData(1, { waitFor: [{ after: iso(inHours(2)) }] });
  const console_ = forgeData(1, { deferredStart: { at: inHours(24), source: "console" } });
  const refused = (data, change, limits = LIMITS) => heldChangeOf(data, change, limits).refusal;
  assert.equal(refused(check, { check: HELD_CHECK_NONE }), "now", "with no wait left it would start: that is Start now, which says what it reserves");
  assert.equal(refused(time, { after: "" }), "now");
  // A time that has passed is no wait (the worker's own gate is asked in held-change-gate.test.mjs).
  const passed = forgeData(1, { waitFor: [{ after: iso(inHours(-1)) }, { profile: "ci-green" }] });
  assert.equal(refused(passed, { check: HELD_CHECK_NONE }), "now");
  assert.equal(refused(passed, { after: "" }), "same", "an empty field over a time that has passed changes nothing");
  assert.deepEqual(heldChangeOf(passed, { after: "", check: "nightly-ok" }, LIMITS).data.waitFor, [{ after: iso(inHours(-1)) }, { profile: "nightly-ok" }]);
  // A date that has come, by a comment or a label, is behind the job: its automation's check changes like any other.
  for (const source of ["comment", "label"]) {
    const come = forgeData(1, { deferredStart: { at: inHours(-1), source }, waitFor: [{ profile: "ci-green" }] });
    const other = heldChangeOf(come, { after: "", check: "nightly-ok" }, LIMITS);
    assert.deepEqual([other.data?.deferredStart, other.data?.waitFor], [come.deferredStart, [{ profile: "nightly-ok" }]], source);
    assert.equal(refused(come, { check: HELD_CHECK_NONE }), "now", source);
  }
  assert.equal(refused(console_, { after: "" }), "now", "that is Start now, which says what it reserves");
  assert.equal(refused(forgeData(1, { deferredStart: { at: inHours(24), source: "console" }, waitFor: [{ profile: "ci-green" }] }), { check: HELD_CHECK_NONE }), "none", "its trigger's wait never becomes empty");
  assert.equal(refused(forgeData(1, { deferredStart: { at: inHours(24), source: "label", label: "pi:after:2026-12-02" } }), { after: iso(inHours(30)) }), "label");
  for (const after of ["tomorrow", "2026-12-04T09:00", "2026-02-30"]) assert.equal(refused(time, { after }), "shape", after);
  assert.equal(refused(time, { after: iso(NOW) }), "past");
  assert.equal(refused(time, { after: iso(NOW + LIMITS.afterMaxMs + 1000) }), "beyond");
  assert.equal(heldChangeOf(console_, { after: iso(NOW + LIMITS.afterMaxMs + 1000) }, LIMITS).refusal, undefined, "a date has its own, longer bound");
  assert.equal(refused(console_, { after: iso(NOW + LIMITS.datedMaxMs + 1000) }), "beyond");
  assert.equal(refused(check, { check: "no-such" }), "check");
  assert.equal(refused(check, { check: "no such; rm" }), "check");
  assert.equal(heldChangeOf(check, { check: "no-such" }, { ...LIMITS, declared: null }).refusal, undefined, "with no list to hold it to, its worker decides");
  assert.equal(refused(check, {}), "same");
  assert.equal(refused(time, { after: iso(inHours(2)) }), "same");
  assert.equal(refused({ kind: "local", folder: "/x", deferredStart: { at: inHours(24), source: "cli" } }, { check: "ci-green" }), "schedule");
  assert.equal(refused(forgeData(1), { check: "ci-green" }), "reason");
  assert.equal(refused(forgeData(1, { deferredStart: { invalid: true, source: "comment" } }), { after: iso(inHours(3)) }), "reason");
  for (const kind of ["none", "now", "label", "beyond", "past", "shape", "check", "same", "schedule", "reason", "moved", "changed", "unread", "notHeld"]) assert.match(heldChangeRefusal(kind, { jobId: "gh-1" }), /nothing was changed \(job gh-1\)$/, kind);
});

test("the checks a held job can take are those every machine that may take it can ask, and not known where a machine did not say", () => {
  const hosts = [{ name: "a", caps: ["l:arm", "w:ci", "w:jira"] }, { name: "b", caps: ["w:ci"] }];
  assert.deepEqual(waitChecksOf("pi-jobs", hosts), ["ci"], "any machine takes a shared job, and one without the check ends it");
  assert.deepEqual(waitChecksOf("pi-jobs@a", hosts), ["ci", "jira"]);
  assert.deepEqual(waitChecksOf("pi-jobs@b", [{ name: "b", caps: [] }]), [], "a machine that says it has none has none");
  // A worker of an earlier release says nothing of its checks: the reader gives it no capability and `capsSeen` false.
  for (const rows of [null, [], [...hosts, { name: "c", caps: [], capsSeen: false }], [...hosts, { name: "c", caps: [], notRead: true }]]) assert.equal(waitChecksOf("pi-jobs", rows), null);
  assert.equal(waitChecksOf("pi-jobs@gone", hosts), null);
});

test("changing a held job: the plan names was and will be; the confirm writes its data and its hold in one step and wakes it", live, async () => {
  const v = await setup();
  try {
    const jobId = v.id("change");
    const now = Date.now();
    const old = now + 7_200_000;
    const next = now + 18_000_000;
    await v.queue.add("github", forgeData(3, { waitFor: [{ after: iso(old) }, { profile: "ci-green" }] }), { jobId, delay: 120_000 });
    await writeRecord(v.redis, jobId, { why: "wait-hold", at: now, until: now + 120_000 });
    await v.redis.hset(`wait:job:${jobId}`, { since: String(now - 60_000), after: String(old), checks: "14", faults: "4", "a:ci-green": "exit 1", label: "old" });
    await v.redis.set(startNowKey(jobId), "x", "PX", 60_000);
    const limits = { ...LIMITS, declared: ["nightly-ok"] };
    const change = { after: iso(next), check: "nightly-ok" };
    const { plan } = await planHeldChange({ url: URL_, jobId, queue: v.name, ...change, limits });
    assert.deepEqual([plan.was, plan.will, plan.checked, plan.why], [{ at: old, checks: ["ci-green"] }, { at: next, checks: ["nightly-ok"] }, 14, "wait-hold"]);
    assert.ok(!JSON.stringify(plan).includes("SECRET"), "the job's data never leaves the planner");
    const expect = { queue: v.name, why: plan.why, recordedAt: plan.recordedAt, digest: plan.digest };
    assert.deepEqual(await changeHeldJob({ url: URL_, jobId, ...change, limits, expect }), { ok: true, jobId, queue: v.name, woken: true });
    const job = await v.queue.getJob(jobId);
    assert.deepEqual([job.data.waitFor, job.data.title], [[{ after: iso(next) }, { profile: "nightly-ok" }], "SECRET TITLE"]);
    assert.equal(await job.getState(), "waiting", "woken, so its worker holds it to the new wait now");
    const hold = await v.redis.hgetall(`wait:job:${jobId}`);
    assert.deepEqual([hold.after, hold.checks, hold["a:ci-green"], hold.since], [String(next), "14", undefined, String(now - 60_000)], "the checks it used stay used");
    assert.equal(hold.faults, undefined, "how often in a row the old check could not tell is not the new one's");
    assert.ok(Number(hold.wakeAt) >= now, "marked woken, so a dated job reads its new date");
    assert.equal(await v.redis.exists(startNowKey(jobId)), 0, "an older Start now would skip the new wait");
    // Sent again with the same preview: it left the delayed set.
    assert.equal((await changeHeldJob({ url: URL_, jobId, ...change, limits, expect })).invalid, heldChangeRefusal("moved", { jobId }));
  } finally {
    await v.done();
  }
});

test("changing a held job refuses one that changed since the preview, one that waits for something else, and one in line, writing nothing", live, async () => {
  const v = await setup();
  try {
    const jobId = v.id("race");
    const now = Date.now();
    await v.queue.add("github", forgeData(4, { waitFor: [{ after: iso(now + 7_200_000) }] }), { jobId, delay: 120_000 });
    await writeRecord(v.redis, jobId, { why: "wait-after", at: now, until: now + 120_000 });
    const ask = { url: URL_, jobId, after: iso(now + 9_000_000), check: HELD_CHECK_KEEP, limits: LIMITS };
    const { plan } = await planHeldChange({ ...ask, queue: v.name });
    const expect = { queue: v.name, why: plan.why, recordedAt: plan.recordedAt, digest: plan.digest };
    // Someone else's change in between: the same record, other data.
    const theirs = forgeData(4, { waitFor: [{ after: iso(now + 8_000_000) }] });
    await (await v.queue.getJob(jobId)).updateData(theirs);
    assert.equal((await changeHeldJob({ ...ask, expect })).invalid, heldChangeRefusal("changed", { jobId }));
    const job = await v.queue.getJob(jobId);
    assert.deepEqual([job.data, await job.getState(), await v.redis.exists(`wait:job:${jobId}`)], [theirs, "delayed", 0]);
    // Another change that lands between this one's last read and its write: the write itself compares the job's data.
    const second = (await planHeldChange({ ...ask, queue: v.name })).plan;
    const between = forgeData(4, { waitFor: [{ after: iso(now + 8_500_000) }] });
    const racing = (...args) => {
      const client = makeRedisClient(...args);
      const write = client.eval.bind(client);
      client.eval = async (...a) => { await (await v.queue.getJob(jobId)).updateData(between); return write(...a); };
      return client;
    };
    const raced = await changeHeldJob({ ...ask, expect: { queue: v.name, why: second.why, recordedAt: second.recordedAt, digest: second.digest }, redisFn: racing });
    assert.equal(raced.invalid, heldChangeRefusal("changed", { jobId }));
    const kept = await v.queue.getJob(jobId);
    assert.deepEqual([kept.data, await kept.getState()], [between, "delayed"], "theirs stands, and nothing was woken");
    // What it would still wait for is judged at the write: a time ahead at the preview and passed by the press leaves nothing.
    await kept.updateData(forgeData(4, { waitFor: [{ after: iso(now + 600_000) }, { profile: "ci-green" }] }));
    const drop = { ...ask, after: null, check: HELD_CHECK_NONE };
    const third = (await planHeldChange({ ...drop, queue: v.name })).plan;
    const late = await changeHeldJob({ ...drop, expect: { queue: v.name, why: third.why, recordedAt: third.recordedAt, digest: third.digest }, now: () => now + 700_000 });
    assert.equal(late.invalid, heldChangeRefusal("now", { jobId }));
    assert.equal(await (await v.queue.getJob(jobId)).getState(), "delayed");
    await writeRecord(v.redis, jobId, { why: "host-slot", at: now + 5, until: now + 120_000 });
    assert.deepEqual(await planHeldChange({ ...ask, queue: v.name }), { refusal: heldChangeRefusal("reason", { jobId }), status: 409 });
    const waiting = v.id("inline");
    await v.queue.add("github", forgeData(5), { jobId: waiting });
    assert.deepEqual(await planHeldChange({ ...ask, jobId: waiting, queue: v.name }), { refusal: heldChangeRefusal("notHeld", { jobId: waiting, state: "waiting" }), status: 409 });
  } finally {
    await v.done();
  }
});

test("issue #1734: a job that waits for its plan goes on with another model, once, and nothing else of it changes", live, async () => {
  const v = await setup();
  try {
    const jobId = v.id("other"), now = Date.now(), ref = "openrouter/qwen/qwen3-coder", onPlans = ["anthropic"];
    const data = forgeData(3, { provider: "anthropic", model: "claude-sonnet-5-5", maxCostUsd: "2.00" });
    await v.queue.add("github", data, { jobId, delay: 120_000 });
    const waits = (row) => writeRecord(v.redis, jobId, { at: now, until: now + 120_000, ...row });
    const ask = { url: URL_, jobId, ref, onPlans };
    await waits({ why: "wait-hold" });
    assert.equal((await planOtherModel({ ...ask, queue: v.name })).refusal, `${jobId}: ${OTHER_MODEL_REFUSALS.reason}`);
    await waits({ why: "subscription-quota", connection: "claude-team" });
    assert.equal((await planOtherModel({ ...ask, ref: "anthropic/claude-haiku-5-5" })).refusal, `${jobId}: ${OTHER_MODEL_REFUSALS.plan}`);
    const { plan } = await planOtherModel(ask);
    assert.deepEqual([plan.queue, plan.was, plan.data.provider, plan.data.model, plan.data.maxCostUsd], [v.name, "claude-sonnet-5-5", "openrouter", "qwen/qwen3-coder", "2.00"]);
    const expect = { queue: plan.queue, digest: plan.digest };
    // Somebody changed the job after the preview: nothing of it is written over.
    await v.redis.hset(`bull:${v.name}:${jobId}`, "data", JSON.stringify({ ...data, title: "OTHER" }));
    assert.equal((await startOnOtherModel({ ...ask, expect })).invalid, `${jobId}: ${OTHER_MODEL_REFUSALS.changed}`);
    assert.equal((await v.queue.getJob(jobId)).data.model, "claude-sonnet-5-5");
    const again = (await planOtherModel(ask)).plan;
    // Two people press at once: one starts it.
    const both = await Promise.all([1, 2].map(() => startOnOtherModel({ ...ask, expect: { queue: again.queue, digest: again.digest } })));
    assert.deepEqual(both.map((one) => one.ok === true).sort(), [false, true], JSON.stringify(both));
    const job = await v.queue.getJob(jobId);
    assert.deepEqual([job.data, await job.getState()], [{ ...data, title: "OTHER", provider: "openrouter", model: "qwen/qwen3-coder" }, "waiting"]);
  } finally {
    await v.done();
  }
});

test("issue #1734: a job held to the credit of its plan keeps its model, and nothing is written once the answer was that nothing was reached", live, async () => {
  const v = await setup();
  try {
    const jobId = v.id("credit"), now = Date.now();
    const data = forgeData(4, { provider: "anthropic", model: "claude-sonnet-5-5" });
    await v.queue.add("github", data, { jobId, delay: 120_000 });
    const row = { why: "subscription-quota", connection: "claude-team", at: now, until: now + 120_000 };
    const ask = { url: URL_, jobId, ref: "openrouter/qwen/qwen3-coder", onPlans: ["anthropic"], queue: v.name };
    await writeRecord(v.redis, jobId, { ...row, payer: "credit" });
    assert.equal((await planOtherModel(ask)).refusal, `${jobId}: ${OTHER_MODEL_REFUSALS.credit}`);
    await v.redis.del(deferKey(jobId));
    await writeRecord(v.redis, jobId, row);
    const { plan } = await planOtherModel(ask);
    // Its last read comes later than the answer: by then the person was told that nothing was changed.
    let wrote = 0, late;
    const read = new Promise((resolve) => { late = resolve; });
    const redisFn = (...args) => {
      const redis = makeRedisClient(...args), { hgetall, eval: run } = redis;
      redis.hgetall = async (...a) => { const got = await hgetall.apply(redis, a); if (a[0] === `wait:job:${jobId}`) { await sleep(1_800); setTimeout(late, 200); } return got; };
      redis.eval = (...a) => { wrote += 1; return run.apply(redis, a); };
      return redis;
    };
    const got = await startOnOtherModel({ ...ask, expect: { queue: plan.queue, digest: plan.digest }, redisFn, timeoutMs: 1_000 });
    assert.deepEqual(got, { unreachable: "timed out reaching the queue" });
    await read;
    assert.deepEqual([wrote, (await v.queue.getJob(jobId)).data], [0, data]);
  } finally {
    await v.done();
  }
});

test("issue #1734: a schedule's next run keeps the schedule's own model", live, async () => {
  const v = await setup();
  try {
    const template = { kind: "local", folder: "/x", task: "t", provider: "anthropic", model: "claude-sonnet-5-5" };
    await v.queue.upsertJobScheduler("nightly", { every: 60_000 }, { name: "local", data: template });
    const [job] = await v.queue.getJobs(["delayed", "waiting"]);
    await v.redis.hset(`bull:${v.name}:${job.id}`, "data", JSON.stringify({ ...template, provider: "openrouter", model: "q" }));
    // What a worker does as it takes a schedule's job.
    const taken = await v.queue.getJob(job.id);
    await (await v.queue.jobScheduler).upsertJobScheduler("nightly", { every: 60_000 }, taken.name, taken.data, taken.opts, { override: false, producerId: taken.id });
    const next = (await v.queue.getJobs(["delayed", "waiting"])).find((one) => one.id !== job.id);
    assert.deepEqual(next?.data, template);
  } finally {
    await v.done();
  }
});
