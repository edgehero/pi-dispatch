// Issue #1192: the pins Overview shows first, one hash for every console (INT-ARTIFACT-PINS-KEY).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRedisClient } from "../src/connection.mjs";
import { ARTIFACT_PIN_HOLD_MS, ARTIFACT_PINS_HELD_KEY, ARTIFACT_PINS_KEY, ARTIFACT_PINS_MAX, addArtifactPin, artifactPinId, artifactPinValue, parseArtifactPin, readArtifactPinHolds, readArtifactPins, removeArtifactPin } from "../src/artifact-pins.mjs";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const run = (name, over = {}) => ({ kind: "run", host: "mini1", subject: "gh-9575", name, type: "text/plain", by: { role: "operator", who: "ops" }, at: NOW, ...over });
const page = (name, over = {}) => ({ kind: "resident", host: "mini2", subject: "triage", name, type: "text/plain", by: { role: "resident", who: "triage" }, at: NOW, ...over });

test("a pin's id is its four parts, held to their rules, and splits back into exactly them; a stored value reads back only as itself", () => {
  assert.equal(artifactPinId(run("report.html")), "run|mini1|gh-9575|report.html");
  assert.equal(artifactPinId({ ...run("a.txt"), subject: "gh-1:r2" }), "run|mini1|gh-1:r2|a.txt");
  assert.equal(artifactPinId(page("decisions.html")), "resident|mini2|triage|decisions.html");
  for (const bad of [{ ...run("a"), kind: "job" }, { ...run("a"), host: "a b" }, { ...run("a"), subject: "a|b" }, { ...run("../a") }, { ...page("a"), subject: "pi-x" }, { ...page("a"), subject: "a--b" }]) assert.equal(artifactPinId(bad), null, JSON.stringify(bad));
  const stored = artifactPinValue(run("report.html"));
  assert.deepEqual(parseArtifactPin(stored.id, stored.value), { id: stored.id, kind: "run", host: "mini1", subject: "gh-9575", name: "report.html", type: "text/plain", by: { role: "operator", who: "ops" }, at: NOW });
  assert.equal(parseArtifactPin("run|mini1|gh-9575|other.html", stored.value), null, "never under another id");
  for (const value of ["", "{}", JSON.stringify({ ...JSON.parse(stored.value), type: "text/html" }), JSON.stringify({ ...JSON.parse(stored.value), by: { role: "root", who: "x" } }), JSON.stringify({ ...JSON.parse(stored.value), at: -1 }), JSON.stringify({ ...JSON.parse(stored.value), v: 2 })]) assert.equal(parseArtifactPin(stored.id, value), null, value);
  assert.equal(artifactPinValue({ ...run("a.txt"), by: { role: "operator", who: "a b" } }), null);
});

// Database 11, where no other file keeps a pin: a deployment's pins have one name, and resident-pins.test.mjs writes it too.
const VALKEY = process.env.VALKEY_TEST_URL ? Object.assign(new URL(process.env.VALKEY_TEST_URL), { pathname: "/11" }).href : undefined;
if (!VALKEY && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS) throw new Error("artifact-pins.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS is set");
const live = { skip: VALKEY ? false : "needs VALKEY_TEST_URL (CI sets it)" };
async function withValkey(fn) {
  const redis = makeRedisClient(VALKEY, {});
  const wipe = () => redis.del(ARTIFACT_PINS_KEY, ARTIFACT_PINS_HELD_KEY);
  try {
    await wipe();
    await fn(redis);
  } finally {
    await wipe().catch(() => {});
    redis.disconnect();
  }
}

test("eight pins in all: the ninth is full, a second of one is exists, and many at once never make more than eight", live, async () => {
  await withValkey(async (redis) => {
    assert.equal(ARTIFACT_PINS_MAX, 8);
    for (let i = 0; i < 7; i++) assert.equal(await addArtifactPin(redis, run(`f${i}.txt`, { at: NOW + i }), { nowMs: NOW }), "added");
    assert.equal(await addArtifactPin(redis, run("f0.txt"), { nowMs: NOW }), "exists");
    // Two consoles and a worker at seven: one lands, the others are full.
    const raced = await Promise.all([run("x.txt", { at: NOW + 100 }), run("y.txt", { at: NOW + 100 }), page("decisions.html", { at: NOW + 100 })].map((p) => addArtifactPin(redis, p, { nowMs: NOW })));
    assert.deepEqual(raced.filter((a) => a === "added").length, 1, JSON.stringify(raced));
    assert.deepEqual(raced.filter((a) => a === "full").length, 2);
    assert.equal(await redis.hlen(ARTIFACT_PINS_KEY), 8);
    const read = await readArtifactPins(redis);
    assert.equal(read.pins.length, 8);
    assert.deepEqual(read.pins.slice(0, 3).map((p) => p.name), ["f0.txt", "f1.txt", "f2.txt"], "oldest first");
    assert.equal(read.unreadable, 0);
  });
});

test("a person's unpin of a resident's page holds it for seven days against that resident, not against a person; an expired hold is pruned (#1192)", live, async () => {
  await withValkey(async (redis) => {
    const pin = page("decisions.html");
    const id = artifactPinId(pin);
    assert.equal(await addArtifactPin(redis, pin, { nowMs: NOW }), "added");
    assert.equal(await removeArtifactPin(redis, id, { nowMs: NOW, holdUntilMs: NOW + ARTIFACT_PIN_HOLD_MS }), "removed");
    assert.equal(await removeArtifactPin(redis, id, { nowMs: NOW }), "missing");
    assert.equal(await addArtifactPin(redis, pin, { nowMs: NOW + 1000 }), "held", "the resident may not put it back");
    assert.deepEqual([...(await readArtifactPinHolds(redis, { nowMs: NOW }))], [["mini2|triage|decisions.html", NOW + ARTIFACT_PIN_HOLD_MS]]);
    assert.equal(await addArtifactPin(redis, { ...pin, by: { role: "operator", who: "ops" } }, { nowMs: NOW + 1000 }), "added", "a person may");
    assert.equal(await removeArtifactPin(redis, id, { nowMs: NOW + 2000 }), "removed", "no hold asked for");
    assert.equal(await addArtifactPin(redis, pin, { nowMs: NOW + ARTIFACT_PIN_HOLD_MS + 1 }), "added", "past its seven days");
    await removeArtifactPin(redis, id, { nowMs: NOW + ARTIFACT_PIN_HOLD_MS + 2 });
    assert.equal(await redis.hlen(ARTIFACT_PINS_HELD_KEY), 0, "the expired hold was pruned by the unpin");
  });
});

test("a stored value that is not a pin is counted and never drawn; a Valkey that does not answer is said as such (#1192)", live, async () => {
  await withValkey(async (redis) => {
    await addArtifactPin(redis, run("ok.txt"), { nowMs: NOW });
    await redis.hset(ARTIFACT_PINS_KEY, "run|mini1|gh-1|x.txt", "not json", "junk", "{}");
    const read = await readArtifactPins(redis);
    assert.deepEqual([read.pins.map((p) => p.name), read.unreadable], [["ok.txt"], 2]);
  });
  const stuck = { hgetall: () => new Promise(() => {}) };
  assert.deepEqual(await readArtifactPins(stuck, { timeoutMs: 10 }), { unread: "ETIMEDOUT" });
  assert.equal(await readArtifactPinHolds(stuck, { nowMs: NOW, timeoutMs: 10 }), null);
});
