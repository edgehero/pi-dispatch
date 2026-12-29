import assert from "node:assert/strict";
import test from "node:test";
import { lifecycleLineOf } from "../../worker/src/lifecycle-feed.mjs";
import { RESIDENT_WEEK_DAYS, residentToday, residentWeek } from "../src/resident-week.mjs";

const at = (text) => Date.parse(`2026-12-${text}Z`);
const NOW = at("10T15:39:00");
const seg = (from, to, more = {}) => ({ startedAt: `2026-12-${from}Z`, endedAt: `2026-12-${to}Z`, reason: "segment-end", reservedMicros: 3_000_000, settledMicros: 100_000, ...more });
// A line of the feed as its writer builds it, so that this file cannot invent a field (#1712: it once dated a line by `at`).
const line = (when, event, jobId) => lifecycleLineOf({ v: 1, ts: new Date(at(when)).toISOString(), event, writer: "worker", host: "build3", jobId });
const row = (when, event, more = {}) => ({ at: `2026-12-${when}Z`, event, ...more });

test("#1712 today's counts are its worker's records of this UTC day, each issue and each run once", () => {
  const audit = [
    row("10T09:00:00", "item-read", { item: "github:acme/api#1" }), row("10T09:05:00", "item-read", { item: "github:acme/api#1" }), row("10T10:00:00", "item-read", { item: "github:acme/api#2" }),
    row("09T23:59:59", "item-read", { item: "github:acme/api#3" }), row("10T11:00:00", "item-read-refused", { item: "github:acme/api#4" }),
    row("10T12:00:00", "message-delivered"), row("10T12:01:00", "message-refused"),
    row("10T12:02:00", "message-sent", { peer: "ops" }), row("10T12:03:00", "message-sent", { peer: "labeler" }), row("10T12:04:00", "message-sent", { peer: "labeler" }),
  ];
  const feed = [line("10T01:00:00", "ended", "a"), line("10T01:00:00", "ended", "a"), line("10T01:00:00", "started", "b"), line("09T01:00:00", "ended", "c")];
  assert.deepEqual(residentToday({ audit, feed, questions: [{ state: "open" }, { state: "answered" }], now: NOW }), {
    hears: { items: 2, runs: 1, messages: 1 },
    sets: { peers: [{ peer: "labeler", count: 2 }, { peer: "ops", count: 1 }], asks: 1 },
    atLeast: { audit: false, feed: false },
  });
});

test("#1712 a machine that did not answer, or a list at its bound, makes the counts a floor", () => {
  assert.deepEqual(residentToday({ audit: [], auditShort: true, now: NOW }).atLeast, { audit: true, feed: false });
  assert.deepEqual(residentToday({ audit: null, auditShort: true, now: NOW }).atLeast, { audit: false, feed: false }, "what was not read at all is null, and no floor");
  assert.equal(residentToday({ feed: [line("10T02:00:00", "ended", "a"), line("10T01:00:00", "ended", "b")], feedMax: 2, now: NOW }).atLeast.feed, true);
  assert.equal(residentToday({ feed: [line("10T02:00:00", "ended", "a"), line("09T01:00:00", "ended", "b")], feedMax: 2, now: NOW }).atLeast.feed, false, "a line of before today: today is whole");
});

test("#1712 what was not read is not a 0", () => {
  assert.deepEqual(residentToday({ now: NOW }), { hears: { items: null, runs: null, messages: null }, sets: { peers: null, asks: null }, atLeast: { audit: false, feed: false } });
  assert.equal(residentToday({ audit: [], feed: null, questions: [], now: NOW }).hears.items, 0);
  assert.equal(residentWeek({ now: NOW }), null);
});

test("#1712 a week has a line for each day since its first start, today first, with what ran, what ran without its models and what was paused", () => {
  const got = residentWeek({
    segments: [
      seg("09T18:48:00", "10T00:00:00", { reservedMicros: null, settledMicros: null }),
      seg("09T11:16:00", "09T18:48:00", { reason: "crashed", settledMicros: 2_520_000 }),
      seg("09T00:00:00", "09T10:02:00", { reason: "paused", settledMicros: 480_000 }),
      seg("07T00:00:00", "08T00:00:00", { settledMicros: 260_000 }),
    ],
    running: { startedAt: "2026-12-10T14:52:00Z" },
    questions: [{ state: "open", askedAt: at("10T15:19:00") }, { state: "answered", askedAt: at("07T09:00:00") }],
    todayMicros: 840_000, now: NOW,
  });
  assert.deepEqual(got.days.map((d) => new Date(d.dayMs).toISOString().slice(8, 10)), ["10", "09", "08", "07"]);
  assert.deepEqual(got.days[1].parts.map((p) => p.kind), ["ran", "paused", "ran", "keyless"]);
  assert.deepEqual(got.days[1].events, [{ at: at("09T18:48:00"), kind: "crash", reason: "crashed" }]);
  assert.deepEqual([got.days[0].events[0].kind, got.days[3].events[0].kind], ["asks", "answered"]);
  assert.deepEqual(got.days.map((d) => d.paidMicros), [840_000, 3_000_000, 0, 260_000]);
  assert.deepEqual(got.days[2].parts, []);
  assert.deepEqual([got.paidMicros, got.starts, got.crashes, got.atLeast], [4_100_000, 5, 1, false]);
});

test("#1712 a segment that is not settled, or a day nobody could count, makes the sum not known", () => {
  assert.equal(residentWeek({ segments: [seg("09T00:00:00", "09T01:00:00", { settledMicros: null })], todayMicros: 0, now: NOW }).paidMicros, null);
  assert.equal(residentWeek({ segments: [seg("09T00:00:00", "09T01:00:00")], todayMicros: null, now: NOW }).paidMicros, null);
  const writer = residentWeek({ segments: [seg("09T00:00:00", "09T01:00:00", { reservedMicros: null, settledMicros: null })], side: "writer", now: NOW });
  assert.deepEqual([writer.paidMicros, writer.days[1].parts[0].kind], [0, "ran"]);
});

test("#1712 a store that is full makes the week a floor only where it does not reach back over it", () => {
  const short = residentWeek({ segments: [seg("08T10:00:00", "08T11:00:00")], todayMicros: 0, full: true, now: NOW });
  assert.deepEqual([short.atLeast, short.days.length], [true, 3]);
  const long = residentWeek({ segments: [seg("08T10:00:00", "08T11:00:00"), seg("01T10:00:00", "01T11:00:00")], todayMicros: 0, full: true, now: NOW });
  assert.deepEqual([long.atLeast, long.days.length, long.starts], [false, RESIDENT_WEEK_DAYS, 1]);
});

test("#1712 an automation that never ran has no day, and a pause still on reaches until now", () => {
  assert.deepEqual(residentWeek({ segments: [], todayMicros: 0, now: NOW }).days, []);
  const paused = [seg("10T00:00:00", "10T14:00:00", { reason: "paused" })];
  assert.deepEqual(residentWeek({ segments: paused, todayMicros: 0, now: NOW }).days[0].parts[1], { from: at("10T14:00:00"), to: NOW, kind: "paused" });
  // Resumed, and not started again yet: it is not paused any more.
  assert.deepEqual(residentWeek({ segments: paused, audit: [row("10T14:30:00", "resume")], todayMicros: 0, now: NOW }).days[0].parts[1].to, at("10T14:30:00"));
  // A pause that began last week and still held on Monday is drawn in each day it reached into.
  const over = residentWeek({ segments: [seg("08T12:00:00", "08T13:00:00"), seg("05T10:00:00", "06T00:00:00", { reason: "kill-switch" })], todayMicros: 0, now: NOW });
  assert.deepEqual(over.days.map((d) => d.parts.filter((p) => p.kind === "paused").length), [0, 0, 1, 1, 1, 0]);
});

test("#1712 a read that stopped at its bound inside today says that its counts are floors", () => {
  const rows = (n, day) => Array.from({ length: n }, () => row(`${day}T09:00:00`, "message-delivered"));
  assert.deepEqual(residentToday({ audit: rows(3, "10"), auditMax: 3, feed: [], feedMax: 3, now: NOW }).atLeast, { audit: true, feed: false });
  assert.equal(residentToday({ audit: [...rows(2, "10"), ...rows(1, "09")], auditMax: 3, now: NOW }).atLeast.audit, false);
});

test("#1712 a question nobody answered in time is not drawn as answered, and a crash loop's last start is a crash", () => {
  const got = residentWeek({ segments: [seg("10T01:00:00", "10T02:00:00", { reason: "crash-loop" })], questions: [{ state: "expired", askedAt: at("10T01:30:00") }], todayMicros: 0, now: NOW });
  assert.deepEqual([got.days[0].events.map((e) => e.kind), got.crashes], [["crash"], 1]);
});

test("#1712 a container that ended by itself is a crash, an answer it took is answered, and a reason nobody may read is not counted", () => {
  const got = residentWeek({
    segments: [seg("10T03:00:00", "10T04:00:00", { reason: "missed-heartbeat" }), seg("10T01:00:00", "10T02:00:00", { reason: "restart" }), seg("09T01:00:00", "09T02:00:00", { reason: "restart-asked" })],
    questions: [{ state: "claimed", askedAt: at("10T01:30:00") }], todayMicros: 0, now: NOW,
  });
  assert.deepEqual([got.crashes, got.days[0].events.map((e) => e.kind)], [2, ["answered", "crash", "crash"]]);
  const viewer = residentWeek({ segments: [seg("10T01:00:00", "10T02:00:00", { reason: undefined })], todayMicros: 0, now: NOW });
  assert.deepEqual([viewer.crashes, viewer.days[0].parts.map((p) => p.kind)], [null, ["ran"]]);
});
