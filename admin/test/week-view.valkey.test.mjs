// The week and What it learned as the console reads them, over a real Valkey and the worker's own stores (issue #1572, epic #1327).
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { instantOf, newOutcome } from "@edgehero/pi-dispatch/outcome-record";
import { makeOutcomeStore, outcomeKey, outcomeFoldersKey, outcomeLaterKey } from "@edgehero/pi-dispatch/outcome-store";
import { WEEK_ZONE_KEY, weekKey } from "@edgehero/pi-dispatch/week-store";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { makeWeekService, sayZoneOnce } from "../src/week-view.mjs";
import { WEEK_ROWS, weekKept } from "./helpers/outcome-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// No file starts a console on database 15: a console says its own time zone, which is the week's (`week:zone`).
const url = process.env.VALKEY_TEST_URL ? Object.assign(new URL(process.env.VALKEY_TEST_URL), { pathname: "/15" }).toString() : undefined;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the week view's tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the week view reads a real Valkey";
const NOW = Date.parse("2026-12-08T10:00:00.000Z");
const DAY = 86_400_000;
const PROJECT = "week-view-api";
const IDS = [1, 2, 3].map((n) => `week-view-run-${n}`);
let redis = null;
let zoneBefore = null;
const made = [];
before(async () => {
  if (skip) return;
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  redis = makeRedisClient(url);
  redis.on("error", () => {});
  zoneBefore = await redis.get(WEEK_ZONE_KEY);
});
after(async () => {
  if (redis === null) return;
  await redis.del(weekKey(PROJECT), ...IDS.flatMap((id) => [outcomeKey(id), outcomeFoldersKey(id)]), ...made);
  if (zoneBefore === null) await redis.del(WEEK_ZONE_KEY); else await redis.set(WEEK_ZONE_KEY, zoneBefore);
  await redis.quit();
});
const service = (over = {}) => makeWeekService({ redis, paths: { logsDir: join(tempDir("week-view-"), "logs") }, envFn: () => ({ VALKEY_URL: url }), now: () => NOW, zone: () => "Europe/Amsterdam", ...over });

test("#1572 a kept week is read as it was kept, one nobody kept is not known, and this week is counted now", { skip }, async () => {
  const weeks = service();
  for (const row of WEEK_ROWS.slice(1)) await redis.hset(weekKey(PROJECT), row[0], JSON.stringify(weekKept(row, { project: PROJECT })));
  const last = await weeks.read({ project: { id: PROJECT, members: [] } });
  assert.deepEqual([last.week, last.closed, last.now, last.record.finished.product], ["2026-11-30", true, "2026-12-07", 3]);
  assert.deepEqual(last.weeks.map((w) => [w.week, w.record?.finished.product ?? null]), [["2026-11-09", null], ["2026-11-16", 4], ["2026-11-23", 4], ["2026-11-30", 3]]);
  const old = await weeks.read({ project: { id: PROJECT, members: [] }, week: "2026-11-09" });
  assert.deepEqual([old.record, old.closed], [null, false], "an old week nobody kept is not counted from what is left of it");
  for (const week of ["2026-12-14", "2025-11-24", "2026-12-08", "../x"]) await assert.rejects(weeks.read({ project: { id: PROJECT, members: [] }, week }), RangeError, week);
  assert.deepEqual([...(await weeks.lastOf([PROJECT, "week-view-none"]))].map(([id, r]) => [id, r?.week ?? null]), [[PROJECT, "2026-11-30"], ["week-view-none", null]]);
  // A week that is kept for the project's parts alone (issue #1668) has no numbers here either.
  const parts = { ...weekKept(WEEK_ROWS[3], { project: "week-view-parts" }), days: Array.from({ length: 7 }, (_, i) => `2026-11-${23 + i}`), runs: 0, tasks: [], progress: { parts: [{ id: "a", name: "A", state: "works", done: 0 }], repair: { product: 0, none: 0 }, asked: 0, picture: null, decided: [] } };
  const bare = service({ reader: { store: { read: async (_, list) => list.map(() => parts) }, read: async () => [parts] } });
  for (const week of [null, "now"]) assert.deepEqual((({ record, weeks: w }) => [record, w.map((x) => x.record)])(await bare.read({ project: { id: PROJECT }, ...(week && { week }) })), [null, [null, null, null, null]]);
  assert.equal((await bare.lastOf(["x"])).get("x"), null);
  let asked = null;
  const counted = service({ reader: { store: { read: async () => [null, null, null, null] }, read: async ({ weeks: w }) => { asked = w.map((x) => x.week); return [weekKept(WEEK_ROWS[3], { project: PROJECT, week: asked[0] })]; } } });
  assert.deepEqual([(await counted.read({ project: { id: PROJECT } })).closed, asked], [false, ["2026-11-30"]], "a last week no worker closed yet");
  assert.deepEqual([(await counted.read({ project: { id: PROJECT }, week: "now" })).closed, asked], [false, ["2026-12-07"]]);
});

test("#1327 a folder the follower kept becomes a pattern with its automation's row, until a person says Not now", { skip }, async () => {
  const store = makeOutcomeStore({ redis, now: () => NOW });
  const wrong = async (n, after) => {
    const record = newOutcome({ runId: IDS[n - 1], kind: "github", repo: "acme/api", branch: "issue", endedAt: NOW - 5 * DAY });
    await store.create({ ...record, delivery: "merged", pullRequest: 200 + n, openedAt: instantOf(NOW - 5 * DAY), mergedAt: instantOf(NOW - 4 * DAY), mergeSeenAt: instantOf(NOW - 4 * DAY), mergeCommit: "a".repeat(40), after, revertedAt: after === "reverted" ? instantOf(NOW - DAY) : null });
    await store.keepFolders(IDS[n - 1], ["db/migrations"]);
  };
  await wrong(1, "reverted");
  await wrong(2, "reverted");
  await wrong(3, "watching");
  const entry = { name: "Fix api issues", on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", mergeGrant: { mode: "shadow", from: ["label"], paths: ["**"], maxFiles: 9, maxLines: 90 } } };
  const report = { state: "ready", coverage: { partial: false }, rows: IDS.map((runId, i) => ({ runId, project: "api", pull: `github:acme/api!${201 + i}`, trigger: "rule:0" })) };
  const got = { report, names: [{ key: "rule:0", label: "Fix api issues", index: 0, type: "label" }] };
  const weeks = service();
  const { state, list: [one, ...more] } = await weeks.learned({ got, doc: { triggers: [entry] } });
  assert.deepEqual([state, more, one.folder, one.of, one.called, one.answer, one.pageDigest], ["ready", [], "db/migrations", 3, "Fix api issues", "propose", triggerEntryDigest(entry)]);
  assert.deepEqual(one.pulls.map((p) => p.number).sort(), [201, 202]);
  assert.deepEqual((await weeks.learned({ got, doc: null })).list.map((l) => [l.answer, l.pageDigest]), [["gone", null]], "a triggers file that does not read proposes nothing");
  assert.deepEqual((await weeks.learned({ got, doc: { triggers: [entry] }, project: "web" })).list, []);
  assert.equal((await weeks.learned({ got: { report: null } })).state, "unread");
  assert.equal((await weeks.learned({ got: { report: { state: "off" } } })).state, "off");
  made.push(outcomeLaterKey(one.id));
  assert.equal(await weeks.later(one.id, true), true);
  assert.deepEqual((await weeks.learned({ got, doc: { triggers: [entry] } })).list, []);
  await weeks.later(one.id, false);
  assert.equal((await weeks.learned({ got, doc: { triggers: [entry] } })).list.length, 1);
});

test("#1572 the console says its zone, and tries again until Valkey took it", { skip }, async () => {
  await service({ zone: () => "Asia/Tokyo" }).sayZone();
  assert.equal(await redis.get(WEEK_ZONE_KEY), "Asia/Tokyo");
  let tries = 0, tick = null, cleared = 0;
  sayZoneOnce({ sayZone: async () => { tries += 1; if (tries < 3) throw new Error("down"); } }, { setIntervalFn: (fn) => { tick = fn; return 1; }, clearIntervalFn: () => { cleared += 1; } });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  await settle();
  for (let i = 0; i < 2; i += 1) { tick(); await settle(); }
  assert.deepEqual([tries, cleared], [3, 1], "and then no more");
});
