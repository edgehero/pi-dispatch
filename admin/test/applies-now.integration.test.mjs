import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { modelCooldownKey } from "@edgehero/pi-dispatch/model-cooldowns";
import { markModelCooldown } from "@edgehero/pi-dispatch/model-failover";
import { lockClaimKey, lockFactsKey, lockQueueKey, makeLockStore } from "@edgehero/pi-dispatch/named-locks";
import { enqueueForgeJob, makeQueue, semanticWindowIdOf } from "@edgehero/pi-dispatch/queue";
import { readAppliesNow } from "../src/applies-view.mjs";

// Issue #1325: the one round trip beside a page's snapshot, against what the worker and the receiver really write: a model's
// cooldown, a named lock's claim and the ten-minute window a producer's add takes. The database is other files' too, at the
// same time: every name here is this run's own, the job stands in a queue of its own that no worker takes from, nothing is
// flushed, and only what this file wrote is deleted. The canary's lease is one key for a whole deployment, so it is left to
// the unit tests: taken here, it would hold every job another file runs.
const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("applies-now REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");

test("readAppliesNow reads what the worker and the receiver wrote, with reads alone", { skip: BASE ? false : "needs VALKEY_TEST_URL", timeout: 60_000 }, async () => {
  const url = BASE.replace(/\/\d+$/, "").concat("/6");
  const mine = `read-${randomUUID().slice(0, 8)}`;
  const redis = makeRedisClient(url);
  const queue = makeQueue(parseConnection(url), { name: mine });
  const asked = [];
  // The same reader, asking this file's own queue where it would ask the shared one.
  const reader = { pipeline: (commands) => { const own = commands.map(([op, ...rest]) => [op, ...rest.map((word, i) => (i === 0 ? word.replace("bull:pi-jobs:", `bull:${mine}:`) : word))]); asked.push(...own.map(([op]) => op)); return redis.pipeline(own); } };
  const [cooling, warm] = [`openrouter/${mine}`, `openrouter/${mine}-b`], [held, free] = [`${mine}-a`, `${mine}-b`];
  const store = makeLockStore({ redis, holderPrefix: "mini1", ttlMs: 60_000 });
  let taken = null;
  try {
    const item = { repo: `acme/${mine}`, target: { type: "issue", number: 41 }, flow: "fix", trigger: { deliveryId: mine, matched: { index: 0, type: "label" } } };
    const needs = { refs: [cooling, warm], locks: [held, free], windows: [semanticWindowIdOf("github", item)] };
    const idle = await readAppliesNow(reader, needs);
    assert.deepEqual([idle.cooldowns.get(cooling), idle.locks.get(held), idle.windows], [null, { held: false, jobId: null, asked: [] }, [{ jobId: null, leftMs: -2 }]]);

    const mark = await markModelCooldown(redis, cooling, { kind: "rate-limited" });
    taken = await store.take([held], { jobId: "gh-9", score: 1 });
    assert.equal(taken.granted, true);
    // A second job asks for the held lock, so it stands in its line and is seen there.
    assert.equal((await store.take([held], { jobId: "gh-10", score: 2 })).granted, false);
    const added = await enqueueForgeJob(queue, "github", item);
    const keys = [modelCooldownKey(cooling), lockClaimKey(held)];
    const before = await Promise.all(keys.map((key) => redis.get(key)));
    asked.length = 0;
    const busy = await readAppliesNow(reader, needs);
    assert.deepEqual([busy.locks.get(held).held, busy.locks.get(held).jobId, busy.locks.get(free)], [true, "gh-9", { held: false, jobId: null, asked: [] }]);
    // The age is the server's own, whatever this machine's clock says.
    const [ago, ...others] = busy.locks.get(held).asked;
    assert.ok(ago >= 0 && ago < 60_000, `the job in line asked ${ago} ms ago`);
    assert.deepEqual(others, []);
    assert.equal(busy.windows[0].jobId, added.jobId, "the window this read asks is the one the producer's add holds");
    assert.ok(busy.windows[0].leftMs > 0 && busy.windows[0].leftMs <= 600_000);
    assert.deepEqual([busy.cooldowns.get(cooling), busy.cooldowns.get(warm)], [mark.until, null]);
    assert.ok(asked.every((op) => ["get", "pttl", "zrange", "hgetall", "time"].includes(op)), asked.join(" "));
    assert.deepEqual(await Promise.all(keys.map((key) => redis.get(key))), before);
  } finally {
    for (const hold of taken?.holds ?? []) await hold.release();
    await redis.del(modelCooldownKey(cooling), lockClaimKey(held), lockQueueKey(held), lockFactsKey(held)).catch(() => {});
    await queue.obliterate({ force: true }).catch(() => {});
    await queue.close().catch(() => {});
    redis.disconnect();
  }
});
