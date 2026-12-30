import assert from "node:assert/strict";
import { after, test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { hereOf, LAST_HERE_KEY, makeLastHere, sinceLastHere, VISIT_GAP_MS, withLastHere } from "../src/last-here.mjs";
import { pageQueryString, parsePageQuery, dataQueryOf } from "../src/console/pages.mjs";

// Issue #1724 (INT-LAST-HERE-KEY): when each person was last here, and what Home and System make of it. What Home draws of it is `console-home-away.test.mjs`.

const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-09T07:46:20Z");
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("when somebody was last here REQUIRES VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const redis = skip ? null : makeRedisClient(url.replace(/\/\d+$/, "").concat("/11"));
const NAMES = [`sam-${process.pid}`, `alice-${process.pid}`];
after(async () => { if (redis) { await redis.del(...NAMES.map((n) => `${LAST_HERE_KEY}${n}`)); redis.disconnect(); } });

test("a visit begins after half an hour without a page, and says for as long as it lasts when the one before it ended", { skip }, async () => {
  let clock = NOW;
  const here = makeLastHere({ redis, now: () => clock });
  const [sam, alice] = NAMES;
  assert.equal(await here.read(sam), null, "never here");
  assert.deepEqual(await here.visit(sam), { any: { before: null, began: NOW }, look: null });
  clock = NOW + 20 * 60_000;
  assert.deepEqual((await here.visit(sam, { look: true })).any, { before: null, began: NOW }, "the same visit");
  const left = clock;
  clock += 14 * HOUR;
  assert.deepEqual(await here.visit(sam), { any: { before: left, began: clock }, look: { before: null, began: left } }, "a page that shows nothing of what is wrong does not say it was seen");
  const back = clock;
  clock += VISIT_GAP_MS - 1;
  assert.deepEqual(await here.visit(sam, { look: true }), { any: { before: left, began: back }, look: { before: left, began: clock } });
  assert.deepEqual(await here.read(sam), await here.read(sam));
  assert.equal(await here.read(alice), null, "each person has their own");
  // Another console's clock runs a minute behind: nothing goes back.
  const now = clock;
  clock -= 60_000;
  await here.visit(sam);
  clock = now + VISIT_GAP_MS;
  assert.equal((await here.visit(sam)).any.before, left, "still the same visit");
  assert.ok((await redis.pttl(`${LAST_HERE_KEY}${sam}`)) > 50 * 24 * HOUR);
});

test("a Valkey that does not answer in time says that it is not known, and nothing throws", async () => {
  for (const redis of [{ eval: () => new Promise(() => {}), hgetall: () => new Promise(() => {}) }, { eval: async () => { throw new Error("down"); }, hgetall: async () => { throw new Error("down"); } }]) {
    const here = makeLastHere({ redis, commandMs: 20 });
    assert.deepEqual([await here.visit("sam"), await here.read("sam"), await here.visit(undefined)], [null, null, null]);
  }
  assert.equal(hereOf(["any:last", "x"]), null);
});

test("Today opens on the time somebody was away: from 3 hours on, a day at most, and for the first hour they are back", () => {
  const at = (before, began = NOW) => sinceLastHere({ any: { before, began }, look: null }, NOW);
  assert.equal(at(null), null);
  assert.equal(at(NOW - 3 * HOUR + 1), null);
  assert.deepEqual(at(NOW - 3 * HOUR), { since: NOW - 3 * HOUR, whole: true });
  assert.deepEqual(at(NOW - 80 * HOUR), { since: NOW - 24 * HOUR, whole: false });
  assert.equal(at(NOW - 14 * HOUR, NOW - HOUR - 1), null, "by then it is a day like any other");
  assert.equal(sinceLastHere(null, NOW), null);
});

test("Home and System carry it in their query, by the minute, and no other page; a window somebody chose stays theirs", () => {
  const here = { any: { before: NOW - 14 * HOUR, began: NOW }, look: { before: NOW - 15 * HOUR, began: NOW } };
  const minute = (ms) => Math.floor(ms / 60_000) * 60_000;
  assert.deepEqual(withLastHere("overview", {}, here, NOW), { since: minute(NOW - 14 * HOUR), seen: minute(NOW - 15 * HOUR) });
  assert.deepEqual(withLastHere("overview", { window: "3h" }, here, NOW), { window: "3h", seen: minute(NOW - 15 * HOUR) });
  assert.deepEqual(withLastHere("system", {}, here, NOW), { seen: minute(NOW - 15 * HOUR) });
  assert.deepEqual(withLastHere("tasks", {}, here, NOW), {});
  assert.deepEqual(withLastHere("overview", {}, null, NOW), {});
  for (const name of ["overview", "system"]) {
    const query = withLastHere(name, {}, here, NOW);
    const back = parsePageQuery(name, new URLSearchParams(pageQueryString(name, query)));
    assert.deepEqual(back.query, query, "the live stream asks for the same");
    assert.deepEqual(dataQueryOf(name, query), {}, "and everybody's page is read once");
  }
  assert.match(parsePageQuery("overview", new URLSearchParams("since=yesterday")).refusal, /since must be a time/);
});
