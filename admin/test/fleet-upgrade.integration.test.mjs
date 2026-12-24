/**
 * The fleet upgrade over a real Valkey (issue #1361, `INT-FLEET-UPGRADE`): one place per fleet, nothing left of a Start that was
 * refused, and a refused run that runs again once. The place is one key for a whole fleet, so this file has a database of its own.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { QUEUE_KEY, queueKey } from "@edgehero/pi-dispatch/bullmq-internals";
import { hostChangingKey } from "@edgehero/pi-dispatch/machine-names";
import { pauseKey, pausedRunKey } from "@edgehero/pi-dispatch/question-pause";
import { FLEET_UPGRADE_FILE, FLEET_UPGRADE_KEY, FLEET_UPGRADE_LEASE_KEY, FLEET_UPGRADE_RERUNS_KEY, confirmedHere, makeFleetUpgradeService, newFleetUpgrade } from "../src/fleet-upgrade.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("fleet-upgrade REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = BASE ? false : "needs VALKEY_TEST_URL";
const redis = BASE ? makeRedisClient(BASE.replace(/\/\d+$/, "").concat("/11")) : null;
const KEYS = [FLEET_UPGRADE_KEY, FLEET_UPGRADE_LEASE_KEY, FLEET_UPGRADE_RERUNS_KEY, hostChangingKey("m9")];
after(async () => { if (redis) { await redis.del(...KEYS); redis.disconnect(); } });

/** A console: its folder, and a fleet whose queues are `paused` and one of which runs a job, so the upgrade stays where it is. */
function consoleOf({ fs, dir = tempDir("pd-fleet-up-") } = {}) {
  const fleet = {
    paused: 0,
    pause: async () => { fleet.paused += 1; return { results: [{ res: { ok: true } }] }; },
    pauseQueue: async () => ({ ok: true }),
    snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: true, counts: { active: 1 } }] }),
    runsPage: async (opts) => fleet.pages.shift()(opts),
    pages: [],
  };
  const service = makeFleetUpgradeService({ redis, fleet, hostRequests: { askHost: async () => null }, readRows: async () => [], doctorOf: async () => null, dir, version: "5.8.1", ...(fs ? { fs } : {}), timers: { setTimer: () => ({ unref() {} }), clearTimer() {} } });
  return { service, fleet, dir };
}
const upgrade = (over = {}) => newFleetUpgrade({ to: "5.9.0", by: "ann", at: 1_000, pausedBefore: [], machines: [{ name: "m1", from: "5.8.1" }], ...over });
const kept = async () => JSON.parse(await redis.get(FLEET_UPGRADE_KEY));

test("a second Start touches nothing of the first: the one that runs goes on", { skip }, async () => {
  await redis.del(...KEYS);
  const c = consoleOf();
  const [first, second] = [upgrade(), upgrade({ to: "5.9.1" })];
  assert.deepEqual(await c.service.start(first), { begun: true });
  assert.deepEqual(await c.service.start(second), { begun: false });
  assert.deepEqual([(await kept()).id, confirmedHere(c.dir, first), confirmedHere(c.dir, second)], [first.id, true, false]);
  await c.service.kick();
  await c.service.kick();
  await c.service.kick();
  assert.deepEqual([(await kept()).phase, (await kept()).waits.why, c.fleet.paused], ["wait", "jobs", 1], "it still drives");
  assert.equal((await c.service.read()).stranded, undefined);
  await c.service.close();
});

test("issue #1567: it does not wait for a job that waits in a paused sandbox, and does for one that went on", { skip }, async () => {
  await redis.del(...KEYS);
  const c = consoleOf(), id = "a".repeat(64), mine = [queueKey("pi-jobs", QUEUE_KEY.active), pausedRunKey("pi-jobs", "asks"), pauseKey(id)];
  try {
    await redis.del(...mine);
    await redis.lpush(mine[0], "asks");
    await redis.set(mine[1], JSON.stringify({ question: { id } }));
    const stands = (state) => redis.set(mine[2], JSON.stringify({ v: 1, generation: 1, state }));
    await stands("waking");
    await c.service.start(upgrade());
    for (let i = 0; i < 3; i++) await c.service.kick();
    assert.deepEqual([(await kept()).phase, (await kept()).waits.why], ["wait", "jobs"], "it works again");
    await stands("paused");
    await c.service.kick();
    assert.equal((await kept()).phase, "machines");
  } finally { await c.service.close(); await redis.del(...mine); }
});

test("a Start that is refused or cut leaves nothing, and one whose console is gone is taken up from another", { skip }, async () => {
  await redis.del(...KEYS);
  const c = consoleOf();
  // A machine that marked itself between the preview and the Start.
  await redis.set(hostChangingKey("m9"), "{}");
  assert.deepEqual(await c.service.changing(), ["m9"]);
  assert.deepEqual(await c.service.start(upgrade()), { begun: false, changing: ["m9"] });
  assert.deepEqual([await redis.get(FLEET_UPGRADE_KEY), existsSync(join(c.dir, FLEET_UPGRADE_FILE)), c.fleet.paused], [null, false, 0]);
  await redis.del(hostChangingKey("m9"));
  const full = consoleOf({ fs: { writeFileSync() { throw Object.assign(new Error("full"), { code: "ENOSPC" }); }, readFileSync() { throw new Error("none"); }, lstatSync() { throw new Error("none"); } } });
  await assert.rejects(full.service.start(upgrade()), /full/);
  assert.equal(await redis.get(FLEET_UPGRADE_KEY), null);
  // In Valkey and in no console's file: said, and gone on with only by a person.
  await redis.set(FLEET_UPGRADE_KEY, JSON.stringify(upgrade()));
  await c.service.kick();
  assert.equal(c.fleet.paused, 0);
  const got = await c.service.read();
  assert.equal(got.stranded, true);
  assert.notEqual(await c.service.change(got.record, got.record), null);
  await c.service.kick();
  assert.deepEqual([c.fleet.paused, (await c.service.read()).stranded], [1, undefined]);
  // Stopped by a person, and set running again by somebody who can write to Valkey: no console goes on.
  const { record } = await c.service.read();
  await c.service.change(record, { ...record, state: "stopped", reason: "asked" });
  await c.service.kick();
  await redis.set(FLEET_UPGRADE_KEY, JSON.stringify({ ...(await kept()), state: "running", phase: "pause" }));
  await redis.del(FLEET_UPGRADE_LEASE_KEY);
  await c.service.kick();
  assert.deepEqual([c.fleet.paused, (await c.service.read()).stranded], [1, true]);
  await c.service.close();
});

test("a refused run is claimed once, and one that sent nothing may be tried again", { skip }, async () => {
  await redis.del(...KEYS);
  const { service, fleet } = consoleOf();
  assert.deepEqual(await Promise.all([service.claimRerun("a"), service.claimRerun("a")]), [true, false]);
  assert.deepEqual(await service.reruns(["a", "b"]), { a: "asked" });
  await service.settleRerun("a", true);
  assert.deepEqual([await service.reruns(["a"]), await service.claimRerun("a")], [{ a: "done" }, false]);
  assert.deepEqual(await service.reruns(["a"]), { a: "done" }, "asked once more, it is still done");
  await service.claimRerun("b");
  await service.settleRerun("b", false);
  assert.equal(await service.claimRerun("b"), true);
  assert.ok(await redis.ttl(FLEET_UPGRADE_RERUNS_KEY) > 86_400);
  const runs = [{ jobId: "x", reason: "trigger-skew", endedAt: 2_000 }, { jobId: "y", reason: "cost-cap", endedAt: 2_000 }, { jobId: "z", reason: "wait-skew", startedAt: 500, endedAt: 900 }];
  const page = (next, short) => ({ match }) => (short ? { unreachable: true, runs: [] } : { runs: runs.filter(match), next });
  fleet.pages = [page(null)];
  assert.deepEqual([(await service.skewed(1_000)).runs.map((r) => r.jobId), fleet.pages.length], [["x"], 0]);
  fleet.pages = [page(1_500), page(null, true)];
  assert.equal((await service.skewed(1_000)).short, true);
});
