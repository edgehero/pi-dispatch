import assert from "node:assert/strict";
import { test } from "node:test";
import Redis from "ioredis";
import { NEEDS_LATE_KEY, taskClockKey, tookKey } from "@edgehero/pi-dispatch/task-times";
import { makeTaskTimes } from "../src/task-times.mjs";
import { drawTask, gh, taskData } from "./helpers/task-page-goldens.mjs";
import { taskTimesOf } from "./helpers/task-times-goldens.mjs";
import { TASKS_NOW, drawTasks, tasksData } from "./helpers/task-goldens.mjs";

// Issue #1699: what the console reads of how long tasks take, and who is told.

const url = process.env.VALKEY_TEST_URL ?? null;
if (url === null && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("task-times tests REQUIRE VALKEY_TEST_URL");

test("on Valkey: the clock of each task, the tasks its automation finished, and whether its message went out", { skip: url === null ? "VALKEY_TEST_URL not set; CI requires it" : false }, async (t) => {
  const redis = new Redis(url, { maxRetriesPerRequest: 1 }), run = `${process.pid}-${Date.now().toString(36)}`;
  const mark = (n) => `${n}`.repeat(16), A = `github:acme/${run}#1`, B = `github:acme/${run}#2`, NEWER = `github:acme/${run}#3`, NONE = `github:acme/${run}#4`;
  t.after(async () => { await redis.del(...[A, B, NEWER].map(taskClockKey), tookKey(mark(1)), tookKey(mark(2))); await redis.hdel(NEEDS_LATE_KEY, A, B); redis.disconnect(); });
  const clock = (item, autos, v = 1) => redis.set(taskClockKey(item), JSON.stringify({ v, item, seen: 5, goes: true, step: "build", counted: 60_000, autos }));
  await clock(A, [{ mark: mark(1), from: 0, at: {} }]); await clock(B, [{ mark: mark(1), from: 0, at: {} }, { mark: mark(2), from: 10, at: {} }]); await clock(NEWER, [{ mark: mark(1), from: 0, at: {} }], 2);
  await redis.hset(tookKey(mark(1)), "github:acme/api#7", JSON.stringify({ v: 1, took: 70_000, at: {}, end: 9 }));
  await redis.hset(NEEDS_LATE_KEY, A, JSON.stringify({ v: 1, at: 1, step: "build", job: "gh-1", said: 2 }), B, JSON.stringify({ v: 1, at: 1, step: "build", job: "gh-2", off: 2 }));
  const { byItem } = await makeTaskTimes({ redis }).of([A, B, NEWER, NONE, A]);
  assert.deepEqual(Object.keys(byItem).sort(), [A, B], "a newer release's clock is not read, and one that is not there is not made up");
  assert.deepEqual([byItem[A].told, byItem[A].rows.map((r) => [r.item, r.took])], [2, [["github:acme/api#7", 70_000]]]);
  assert.deepEqual([byItem[B].told, byItem[B].rows], [null, []], "it goes by the automation that works on it now, and one switched off was told to nobody");
  assert.deepEqual(await makeTaskTimes({ redis }).of([]), { byItem: {} });
});

test("a Valkey that is slow, refuses or answers with something else gives no time, and never throws", async () => {
  for (const redis of [{ mget: async () => { throw new Error("down"); }, hmget: async () => [] }, { mget: () => new Promise(() => {}), hmget: async () => [] }]) assert.deepEqual(await makeTaskTimes({ redis, commandMs: 20 }).of([gh("api", 1)]), { unread: true });
  assert.deepEqual(await makeTaskTimes({ redis: { mget: async () => ["{", null], hmget: async () => ["7", null], hgetall: async () => ({}) } }).of([gh("api", 1), gh("api", 2)]), { byItem: {} });
});

test("a page asks for the tasks it says a time of: the open one, or those worked on; no agent and no chat is given one, and one not read is not drawn", async () => {
  const asked = [], times = { of: async (items) => { asked.push(items); return taskTimesOf(TASKS_NOW, { [gh("web", 520)]: { worked: 40 * 60_000 } }).of(items); } };
  for (const role of ["operator", "viewer"]) assert.ok((await taskData(gh("web", 520), { role, beside: { taskTimes: times } })).data.taskTimes.byItem[gh("web", 520)], role);
  assert.deepEqual(asked.splice(0), [[gh("web", 520)], [gh("web", 520)]]);
  assert.ok((await tasksData({ beside: { taskTimes: times } })).data.taskTimes);
  assert.deepEqual(asked.splice(0).map((items) => [...items].sort()), [[gh("api", 165), gh("billing", 261), gh("web", 520)].sort()]);
  for (const over of [{ role: "agent" }, { chat: true }]) assert.equal((await taskData(gh("web", 520), { ...over, beside: { taskTimes: times } })).data.taskTimes, undefined);
  assert.equal((await tasksData({ role: "agent", beside: { taskTimes: times } })).data.taskTimes, undefined);
  assert.deepEqual(asked, []);
  const taskTimes = { of: async () => ({ unread: true }) };
  for (const page of [await drawTask(gh("web", 520), { beside: { taskTimes } }), await drawTasks({ beside: { taskTimes } })]) assert.doesNotMatch(page, /Done in|[Ll]ater than usual|Most took|done in/);
});
