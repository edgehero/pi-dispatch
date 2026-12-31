import assert from "node:assert/strict";
import { test } from "node:test";
import { aboutText, beyondForecast, lengthText, rangeText, runWhen, shortText, turnOf, whenOf, whenShort } from "../src/when-done.mjs";

// Issue #1699: about when a task or a run is done, in words.

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, NOW = 1_800_000_000_000, MARK = "0123456789abcdef";
const rows = (...took) => took.map((ms, i) => ({ item: `github:acme/api#${i + 1}`, took: ms, at: { merge: ms - 5 * MIN }, end: NOW - i }));
const SOME = rows(HOUR, 2 * HOUR, 3 * HOUR, 5 * HOUR, 8 * HOUR);
/** A task that was worked on for `counted`, at `step`. */
const times = (counted, { step = "build", goes = true, list = SOME, part, at = {} } = {}) => ({ clock: { item: "github:acme/api#9", seen: NOW, goes, step, counted, autos: [{ mark: MARK, from: 0, at, ...(part && { part: true }) }] }, rows: list, told: null });
const say = (t, turn, over = {}) => { const w = whenOf(t, turn, { now: NOW, operator: true, ...over }); return w === null ? null : [w.lead, w.at === null ? w.text : `+${(w.at - NOW) / MIN}`, w.most]; };

test("a length is said as a person does, and says about once", () => {
  assert.deepEqual([0, 2 * MIN, 4 * MIN, 22 * MIN, 52 * MIN, 53 * MIN, 89 * MIN, 91 * MIN, 35 * HOUR, 36 * HOUR, 3 * DAY].map(aboutText), ["a few minutes", "a few minutes", "about 5 minutes", "about 20 minutes", "about 50 minutes", "about 1 hour", "about 1 hour", "about 2 hours", "about 35 hours", "about 2 days", "about 3 days"]);
  assert.deepEqual([MIN, 20 * MIN, HOUR, 26 * HOUR, 2 * DAY].map(shortText), ["5m", "20m", "1h", "26h", "2d"]);
  assert.equal(lengthText(9 * HOUR), "9 hours");
  const range = (a, b, beside) => rangeText(a, b, beside);
  assert.deepEqual([range(2 * HOUR, 5 * HOUR), range(40 * MIN, 75 * MIN), range(MIN, 10 * MIN), range(MIN, 2 * MIN), range(20 * MIN, 5 * HOUR), range(2 * HOUR, 2.2 * HOUR), range(20 * HOUR, 3 * DAY)],
    ["2 to 5 hours", "40 to 75 minutes", "up to 10 minutes", "a few minutes", "up to 5 hours", "about 2 hours", "1 to 3 days"]);
  assert.deepEqual([range(2 * HOUR, 5 * HOUR, 9 * HOUR), range(40 * MIN, 75 * MIN, 2 * HOUR), range(2 * HOUR, 2 * HOUR, 9 * HOUR), range(20 * MIN, 5 * HOUR, 9 * HOUR)], ["2 to 5", "40 to 75 minutes", "about 2", "up to 5"]);
});

test("each turn has its own words: pi's, a person's answer, a line, a merge, and later than usual with both numbers", () => {
  const half = times(0);
  assert.deepEqual(say(half, "goes"), ["Done in about 3 hours", "+180", "2 to 5 hours"]);
  assert.deepEqual(say(half, "you"), ["About 3 hours", "after your answer", "2 to 5 hours"]);
  assert.deepEqual(say(half, "you", { operator: false }), ["About 3 hours", "after a person answers", "2 to 5 hours"]);
  assert.deepEqual(say(half, "line"), ["About 3 hours", "after it starts", "2 to 5 hours"]);
  for (const t of [half, null, times(0, { list: [] })]) assert.deepEqual(say(t, "ready"), ["Ready now", "Done when you merge it", null]);
  assert.deepEqual(say(null, "ready", { operator: false, main: true }), ["Ready now", "Done when a person merges it, and main works with it", null]);
  for (const turn of ["goes", "you", "line"]) assert.deepEqual(say(times(9 * HOUR), turn), ["Later than usual", "9 hours, and most take 2 to 5", null], turn);
  assert.deepEqual(say(times(8 * HOUR + 5 * MIN, { step: "merge", at: { merge: 8 * HOUR } }), "you", {}), ["Later than usual", "8 hours, and most take 2 to 5", null]);
  // At its merge with a grant only what the others needed from there is left.
  assert.deepEqual(say(times(3 * HOUR, { step: "merge", at: { merge: 3 * HOUR } }), "goes"), ["Done in about 5 minutes", "+5", "about 5 minutes"]);
});

test("under five of them, for a task that is over or that nobody works on, and where its start was not seen, there is no time or none that is late", () => {
  assert.equal(say(times(HOUR, { list: SOME.slice(0, 4) }), "goes"), null);
  assert.deepEqual([say(null, "goes"), say(times(HOUR), null), say(times(HOUR, { goes: false }), "goes")], [null, null, null]);
  assert.deepEqual(say(times(HOUR, { goes: false }), "you"), ["About 2 hours", "after your answer", "2 to 5 hours"]);
  assert.equal(say(times(9 * HOUR, { part: true }), "goes"), null);
  assert.deepEqual([whenShort(times(2 * HOUR), "goes", NOW), whenShort(times(9 * HOUR), "goes", NOW), whenShort(times(HOUR), "you", NOW), whenShort(null, "goes", NOW), whenShort(null, "ready", NOW)], ["done in 3h", "later than usual", null, null, null]);
  // More than a day and a half on, no hour is named.
  assert.equal(whenOf(times(0, { list: rows(4 * DAY, 4 * DAY, 4 * DAY, 4 * DAY, 4 * DAY) }), "goes", { now: NOW, operator: true }).at, null);
});

test("a clock that goes on and that no machine looked at for five minutes names no time; one that stands still is not looked at, and has it", () => {
  const later = (t, turn, ms) => whenOf(t, turn, { now: NOW + ms, operator: true });
  assert.notEqual(later(times(HOUR), "goes", 5 * MIN), null);
  for (const ms of [5 * MIN + 1, 9 * HOUR, 7 * DAY]) assert.deepEqual([later(times(HOUR), "goes", ms), whenShort(times(HOUR), "goes", NOW + ms)], [null, null], `${ms / MIN} minutes`);
  assert.equal(later(times(HOUR, { goes: false }), "you", 9 * HOUR).lead, "About 2 hours", "it waits for a person, and nothing wrote its clock again");
  assert.equal(later(times(9 * HOUR), "goes", 9 * HOUR).lead, "Later than usual", "that it is late stays true");
});

test("the plan's day is named beside the measured one only where the two are more than a day apart", () => {
  const today = Math.floor(NOW / DAY), when = whenOf(times(0), "goes", { now: NOW, operator: true });
  const ends = Math.floor((NOW + 3 * HOUR) / DAY);
  assert.deepEqual([-2, -1, 0, 1, 2].map((d) => beyondForecast(when, ends + d)), [true, false, false, false, true]);
  assert.equal(beyondForecast(whenOf(times(HOUR, { goes: false }), "you", { now: NOW, operator: true }), today + 9), true, "whatever it waits for");
  for (const none of [null, whenOf(null, "ready", { now: NOW, operator: true }), whenOf(times(9 * HOUR), "goes", { now: NOW, operator: true })]) assert.equal(beyondForecast(none, today + 9), false, "nothing was measured to set beside it");
  assert.equal(beyondForecast(when, null), false);
});

test("whose turn it is comes from the steps the page draws, and a folder task's from its lane", () => {
  const at = (step, state, lane = null) => turnOf([{ step: "build", state: "done" }, { step, state }], lane);
  assert.deepEqual([at("build", "now", "work"), at("build", "now", "line"), at("build", "wait", "line"), at("build", "you", "you"), at("review", "now", "review"), at("you", "you", "you"), at("merge", "you", "merge"), at("merge", "now", "merge")],
    ["goes", "line", "line", "you", "goes", "you", "ready", "goes"]);
  assert.deepEqual([at("merge", "you", "review"), at("main", "now", "done"), at("main", "back", "done"), at("merge", "done", "done")], [null, "goes", null, null]);
  assert.deepEqual(["you", "line", "work", "review", "done", null].map((lane) => turnOf(null, lane)), ["you", "line", "goes", null, null, null]);
});

test("a run at work is compared with the last ones like it", () => {
  const took = [40, 45, 60, 75, 90].map((m) => m * MIN);
  assert.deepEqual(runWhen({ ran: 0, took }), { lead: "Done in about 1 hour", sub: "most like it took 45 to 75 minutes", late: false });
  assert.deepEqual(runWhen({ ran: 50 * MIN, took }).lead, "Done in about 25 minutes");
  assert.deepEqual(runWhen({ ran: 90 * MIN, took }).lead, "Done in a few minutes");
  assert.deepEqual(runWhen({ ran: 2 * HOUR, took }), { lead: "Later than usual", sub: "2 hours, and most took 45 to 75 minutes", late: true });
  assert.deepEqual([runWhen({ ran: 0, took: took.slice(1) }), runWhen({ ran: Number.NaN, took }), runWhen({ ran: -5, took })], [null, null, null]);
  // Older than the last twenty says nothing any more.
  assert.equal(runWhen({ ran: 2 * HOUR, took: [...Array.from({ length: 20 }, () => HOUR), 9 * HOUR] }).late, true);
});
