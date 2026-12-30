import assert from "node:assert/strict";
import { test } from "node:test";
import { AWAY_SINCE, drawAway, goalId } from "./helpers/task-goldens.mjs";

// Issue #1724: Today opens on the time its reader was away. When that was is last-here.mjs's, and `last-here.test.mjs`.

const today = (page) => /<section id="p-whc-today"[^>]*>(.*?)<\/section>/s.exec(page)[1];
const said = (html) => html.replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const read = async (opts) => said(today(await drawAway(opts)));

test("Today opens with what was merged, failed and proven since its reader was last here, over the runs of a day", async () => {
  const html = today(await drawAway());
  const text = said(html);
  assert.match(text, /since you were last here, yesterday 18:05 UTC/);
  assert.match(text, /3 merged 1 still failed 1 goal proven 1 goal completed/, "the one merged before that is not counted, nor the goal, and one that was done after it failed is not still failed");
  assert.match(text, /Customers can sign in is proven web/);
  assert.match(text, /The API is safe to build on is completed api/);
  assert.match(text, /failed twice web/, "the task by its title, once");
  assert.doesNotMatch(text, /acme\/api#131|api#126/, "one that was done after it failed is no failure, and one of before is not of this time");
  assert.match(html, /<a class="cl-more" href="\/runs">All that pi did/);
  assert.match(text, /24h/);
  assert.match(html, /href="\/\?window=3h"/, "Home's own range is one press away");
});

test("what failed keeps one of the three lines, however many goals came to their end", async () => {
  const at = Date.UTC(2026, 9, 8, 10);
  const events = [4, 5, 6].map((n, i) => ({ at: at + i, goal: goalId(n), k: n === 5 ? "proven" : "completed" }));
  assert.equal((await read({ events })).match(/ is (completed|proven) /g).length, 2);
  assert.match(await read({ events }), /failed twice/);
  assert.equal((await read({ events, runs: () => [] })).match(/ is (completed|proven) /g).length, 3);
});

test("what was merged is at least that many where a part of it was not read", async () => {
  assert.match(await read(), / 3 merged /);
  assert.doesNotMatch(await read(), /at least 3 merged/);
  assert.match(await read({ delivered: { partial: true } }), /at least 3 merged/);
});

test("with no failure that was mended after, the number is of what failed", async () => {
  assert.match(await read({ runs: (run) => [run("gh-n1", "acme/web#524", 8, "failed")] }), / 1 failed /);
});

test("a range somebody chose, a reader who was here all day, and a time out of reach have the Today of every day", async () => {
  for (const opts of [{ since: AWAY_SINCE - 86_400_000 }, { since: Date.UTC(2030, 0, 1) }]) assert.doesNotMatch(await read(opts), /last here|merged|the last 24 hours/);
});

test("away for longer than a day it speaks of the last 24 hours, and what happened to nobody's knowledge is said, never a 0", async () => {
  assert.match(await read({ since: Date.UTC(2026, 9, 7, 15, 39, 30) }), /the last 24 hours/);
  const unread = await read({ unread: true, snapshot: { runsDay: { unreachable: "timeout" } } });
  assert.match(unread, /What was merged could not be read\./);
  assert.match(unread, /Whether a goal was completed or proven could not be read\./);
  assert.doesNotMatch(unread, /\b0\b (merged|failed)/);
});

test("nothing happened is two zeros and no line", async () => {
  const text = await read({ merged: [], runs: () => [], events: [] });
  assert.match(text, /0 merged 0 failed All that pi did/);
});

test("a run that another one goes on from is no failure of its task, and one that failed in the end is", async () => {
  const cut = (run) => run("gh-n1", "acme/web#524", 8, "failed", { reason: "recovery-enqueued" });
  assert.match(await read({ runs: (run) => [cut(run)] }), /3 merged 0 still failed/);
  assert.match(await read({ runs: (run) => [cut(run), run("gh-n1.r1", "acme/web#524", 7, "failed")] }), /3 merged 1 still failed/);
});

test("a viewer reads the numbers and the projects, and no goal's or task's name", async () => {
  const text = await read({ role: "viewer" });
  assert.match(text, /3 merged 1 still failed/);
  assert.match(text, /A goal is proven web/);
  assert.doesNotMatch(text, /Customers can sign in|The API is safe/);
});

test("each hour under Today is written again in the reader's own zone, as every time beside it", async () => {
  const axis = /<svg class="rsum__r rsum__r--axis"[^]*?<\/svg>/.exec(String(await drawAway()))?.[0] ?? "";
  const hours = axis.match(/<text /g)?.length ?? 0;
  assert.ok(hours > 3);
  assert.equal(axis.match(/data-axis-at="\d{13}" data-axis="hour"/g)?.length, hours);
});
