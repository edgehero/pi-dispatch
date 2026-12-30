/** Issue #1724, After a change: what an automation was before its last change is kept with it, one change an automation. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";
import { CHANGED_KEEP_MS, CHANGED_MAX, ONE_CHANGE_MS, automationChanges, automationsMade, changeAfter, changedOf, changedAutomation, madeOf, makeAutomationChanged, stillChanged } from "../src/automation-changed.mjs";

const LIVE = process.env.VALKEY_TEST_URL;
const NOW = Date.parse("2026-12-24T10:00:00.000Z");
const entry = (any, run = {}) => ({ on: { type: "label", any: [any] }, run: { kind: "github", flow: "fix", ...run } });
const file = (...triggers) => JSON.stringify({ version: 5, triggers });

test("what a write changes of an automation's models, limits and instructions, by its own mark: never by its place, and nothing else of it", () => {
  const [a, b] = [entry("fix", { model: "x", maxTurns: 10 }), entry("bug", { maxTurns: 5 })];
  const more = entry("fix", { model: "x", maxTurns: 20, instructions: "Be brief." });
  assert.deepEqual(automationChanges(file(a, b), file(b, more)), [{ mark: automationMark(a), was: { maxTurns: 10, instructions: null }, now: { maxTurns: 20, instructions: "Be brief." } }], "its row moved with it");
  assert.deepEqual(automationChanges(file(a, b), file(b, a)), []);
  assert.deepEqual(automationChanges(file(a), file(entry("fix", { model: "x", maxTurns: 10, image: "i", secrets: { K: "op://v/k" } }))), [], "its image and its secrets are none of these");
  assert.deepEqual(automationChanges(file(entry("fix", { modelSelection: { a: 1, b: 2 } })), file(entry("fix", { modelSelection: { b: 2, a: 1 } }))), [], "the order of keys is no change");
  assert.deepEqual(automationChanges(file(a), file(a, b)), [], "a new one was nothing before");
  assert.deepEqual(automationChanges(file(a, a), file(a, more)), [], "two that cannot be told apart");
  for (const [x, y] of [["{", file(a)], [file(a), "{"], [undefined, file(a)], [file(a), undefined], [JSON.stringify({ windows: [] }), JSON.stringify({ windows: [1] })]]) assert.deepEqual(automationChanges(x, y), []);
});

test("a write that adds an automation keeps who made it; a new name, a move or a copy is no new one", () => {
  const [a, b] = [entry("fix"), entry("bug")];
  assert.deepEqual(automationsMade(file(a), file(b, a)), [{ mark: automationMark(b), made: true }]);
  assert.deepEqual(automationsMade(file(a), file(b)), [], "its label changed");
  assert.deepEqual(automationsMade(file(a, b), file(b, a)), []);
  assert.deepEqual(automationsMade(file(a, b), file(a)), []);
  assert.deepEqual(automationsMade(file(a), file(a, a)), [], "two that cannot be told apart");
  for (const [x, y] of [["{", file(a)], [file(a), "{"], [undefined, file(a)], [file(a), null]]) assert.deepEqual(automationsMade(x, y), []);
  assert.deepEqual(madeOf(JSON.stringify({ v: 1, at: NOW, by: "ops" })), { at: NOW, by: "ops" });
  for (const bad of ["{", "null", JSON.stringify({ v: 2, at: NOW, by: "ops" }), JSON.stringify({ v: 1, at: "x", by: "ops" }), JSON.stringify({ v: 1, at: NOW, by: "ops", was: {}, now: {} })]) assert.equal(madeOf(bad), null);
});

test("changes within an hour are one, from what stood before the first; one that ends where it began is none", () => {
  const first = { at: NOW, by: "ops", was: { maxTurns: 10 }, now: { maxTurns: 20 } };
  const next = (ms, was, now) => changeAfter(first, { at: NOW + ms, by: "sam", was, now });
  assert.deepEqual(next(ONE_CHANGE_MS - 1, { maxTurns: 20 }, { maxTurns: 30 }), { at: NOW + ONE_CHANGE_MS - 1, by: "sam", was: { maxTurns: 10 }, now: { maxTurns: 30 } });
  assert.deepEqual(next(1, { model: "x" }, { model: "y" }), { at: NOW + 1, by: "sam", was: { model: "x", maxTurns: 10 }, now: { maxTurns: 20, model: "y" } });
  assert.equal(next(1, { maxTurns: 20 }, { maxTurns: 10 }), null);
  assert.deepEqual(next(ONE_CHANGE_MS, { maxTurns: 20 }, { maxTurns: 10 }).was, { maxTurns: 20 }, "a later one is a change of its own");
  assert.equal(stillChanged(first, { maxTurns: 20, model: "z" }), true);
  assert.equal(stillChanged(first, { maxTurns: 25 }), false);
  assert.equal(stillChanged({ ...first, now: { maxTurns: null } }, {}), true, "not set is what a null says");
  for (const bad of ["{", "null", JSON.stringify({ v: 2, ...first }), JSON.stringify({ v: 1, ...first, now: {} }), JSON.stringify({ v: 1, ...first, was: { image: "x" }, now: { image: "y" } }), JSON.stringify({ v: 1, ...first, was: {}, now: {} })]) assert.equal(changedOf(bad), null, bad);
});

test("a store that does not answer fails no write and is said to be unread", async () => {
  const lines = [];
  const down = makeAutomationChanged({ redis: { hgetall: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); } }, log: (l) => lines.push(l) });
  assert.equal(await down.keep([{ mark: "m", was: { maxTurns: 1 }, now: { maxTurns: 2 } }], "ops"), false);
  assert.deepEqual([lines.length, await down.read()], [1, { unread: true }]);
  const late = makeAutomationChanged({ redis: { hgetall: () => new Promise(() => {}) }, commandMs: 20 });
  assert.deepEqual([await late.keep([{ mark: "m", was: {}, now: {} }], "ops"), await late.read()], [false, { unread: true }]);
});

test("a change somebody else kept between its read and its write stays as they left it", { skip: LIVE ? false : "needs VALKEY_TEST_URL" }, async () => {
  const redis = makeRedisClient(LIVE);
  const key = `test:changed:${randomBytes(6).toString("hex")}`;
  const change = (was, is) => [{ mark: "a", was: { maxTurns: was }, now: { maxTurns: is } }];
  const other = makeAutomationChanged({ redis, key, now: () => NOW });
  // The other console writes as soon as this one has read.
  const between = new Proxy(redis, { get: (r, name) => (name === "hgetall" ? async (k) => { const got = await r.hgetall(k); await other.keep(change(2, 9), "sam"); return got; } : typeof r[name] === "function" ? r[name].bind(r) : r[name]) });
  try {
    await other.keep(change(1, 2), "ops");
    await makeAutomationChanged({ redis: between, key, now: () => NOW }).keep(change(2, 3), "lee");
    assert.deepEqual((await other.read()).changes.get("a"), { at: NOW, by: "sam", was: { maxTurns: 1 }, now: { maxTurns: 9 } });
  } finally {
    await redis.del(key);
    redis.disconnect();
  }
});

test("on Valkey: the newest of each automation, an old one gone, never more than there is room for", { skip: LIVE ? false : "needs VALKEY_TEST_URL" }, async () => {
  const redis = makeRedisClient(LIVE);
  const key = `test:changed:${randomBytes(6).toString("hex")}`;
  let now = NOW;
  const store = makeAutomationChanged({ redis, key, now: () => now });
  const change = (mark, was, is) => ({ mark, was: { maxTurns: was }, now: { maxTurns: is } });
  try {
    assert.equal(await store.keep([change("a", 1, 2), change("b", 5, 6)], "ops"), true);
    now += 60_000;
    await store.keep([change("a", 2, 3)], "sam");
    const { changes } = await store.read();
    assert.deepEqual([changes.get("a"), changes.get("b").by], [{ at: now, by: "sam", was: { maxTurns: 1 }, now: { maxTurns: 3 } }, "ops"]);
    await store.keep([change("a", 3, 1)], "sam");
    assert.deepEqual([...(await store.read()).changes.keys()], ["b"], "put back within the hour");
    // One that was made again under a mark has none of the changes of the one before it, and its page says who made it.
    await store.keep([{ mark: "b", made: true }], "lee");
    const again = await store.read();
    assert.deepEqual([[...again.changes.keys()], again.made.get("b")], [[], { at: now, by: "lee" }]);
    const bug = entry("bug");
    await store.keep([{ mark: automationMark(bug), made: true }], "lee");
    const told = await changedAutomation({ store, triggersPath: "/t.json", fs: { readFileSync: () => file(bug) }, index: 0, detail: null, report: null });
    assert.deepEqual(told, { made: { at: now, by: "lee" }, changed: null });
    now += CHANGED_KEEP_MS + 1;
    assert.deepEqual([(await store.read()).changes.size, (await store.read()).made.size], [0, 0], "an old one is said no more, also before it is taken away");
    await store.keep([change("c", 1, 2)], "ops");
    assert.deepEqual(await redis.hkeys(key), ["c"]);
    for (let i = 0; i < CHANGED_MAX + 3; i++) { now += 1; await store.keep([change(`m${i}`, 1, 2)], "ops"); }
    const left = await redis.hkeys(key);
    assert.equal(left.length, CHANGED_MAX);
    assert.equal(left.includes("c"), false, "the oldest went");
    await store.keep([{ mark: "big", was: { instructions: "x".repeat(20_000) }, now: { instructions: null } }], "ops");
    assert.equal(await redis.hexists(key, "big"), 0, "one too large to keep is not kept in part");
  } finally {
    await redis.del(key);
    redis.disconnect();
  }
});
