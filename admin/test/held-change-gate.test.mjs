import assert from "node:assert/strict";
import { test } from "node:test";
import { HELD_CHECK_KEEP, HELD_CHECK_NONE, heldChangeOf } from "../src/held-change.mjs";

/**
 * Issue #1361: changing when a held job starts, through the worker's own processor and its wait gate. The job is taken once as it
 * stands and once as the change left it, by a runner that counts each container it is asked for: a change starts nothing, whatever
 * stands in the job's data. Skips where the worker cannot be imported, and refuses to when CI requires it.
 */

let worker;
let importError;
try {
  worker = await import("../../worker/src/index.mjs");
} catch (error) {
  importError = error;
}
if (!worker && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`held-change-gate is REQUIRED here but the worker could not be imported.\n${importError}`);
const skip = worker ? false : `the worker could not be imported on node ${process.version}; CI runs these`;

const NOW = Date.UTC(2026, 11, 1, 10);
const HOUR = 3_600_000;
const iso = (hours) => new Date(NOW + hours * HOUR).toISOString();
const LIMITS = { now: NOW, datedMaxMs: 60 * 24 * HOUR, afterMaxMs: 30 * 24 * HOUR, declared: ["ci-green", "nightly-ok"] };

/** The few commands the gate and the budget ask of Valkey. */
function memoryRedis() {
  const hashes = new Map();
  const keys = new Map();
  const at = (k) => hashes.get(k) ?? hashes.set(k, new Map()).get(k);
  return {
    incr: async () => 1, decr: async () => 0, expire: async () => 1, pexpire: async () => 1, sadd: async () => 1, srem: async () => 1,
    hsetnx: async (k, f, v) => (at(k).has(f) ? 0 : (at(k).set(f, v), 1)),
    hset: async (k, ...kv) => { for (let i = 0; i < kv.length; i += 2) at(k).set(kv[i], kv[i + 1]); return 1; },
    hget: async (k, f) => hashes.get(k)?.get(f) ?? null,
    hdel: async (k, ...f) => { for (const one of f) hashes.get(k)?.delete(one); return 1; },
    hincrby: async (k, f, by) => { const next = (Number(at(k).get(f)) || 0) + by; at(k).set(f, String(next)); return next; },
    get: async (k) => keys.get(k) ?? null,
    set: async (k, v, ...o) => (o.includes("NX") && keys.has(k) ? null : (keys.set(k, v), "OK")),
    del: async (k) => (keys.delete(k), hashes.delete(k), 1),
  };
}

/** A worker takes a job with `data`: the containers it asked for, and how often it put the job back to wait. */
async function taken(data, { verdict = "hold" } = {}) {
  const seen = { containers: 0, held: 0 };
  const processor = worker.makeProcessor({
    cancelJob: () => {}, stopContainer: () => {}, redis: memoryRedis(), now: () => NOW, recordRun: () => {}, timeoutMs: 100_000,
    getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
    deps: {
      mintToken: async () => "tok", isDefaultBranchProtected: async () => true, prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
      runContainer: async () => (seen.containers++, { code: 0, aborted: false, turns: 3 }), cleanup: async () => {}, comment: async () => {}, log: () => {},
      checkWait: async () => ({ verdict }), waitProfileDeclared: () => true,
    },
  });
  const job = { id: "gh-1", attemptsMade: 0, name: data.kind, data, deduplicationId: "acme/web#7:deploy", timestamp: NOW - 5 * HOUR, moveToDelayed: async () => { seen.held++; } };
  await processor(job, "t", new AbortController().signal).catch(() => {});
  return seen;
}
const jobOf = (more) => ({ kind: "github", repo: "acme/web", target: { number: 7 }, flow: "deploy", trigger: { deliveryId: "d", sender: { id: 1 }, matched: { index: 0, type: "label" } }, ...more });
const HELD = { containers: 0, held: 1 };

test("the runner these tests count is the one a job that waits for nothing starts", { skip }, async () => {
  assert.deepEqual(await taken(jobOf({ waitFor: [{ profile: "ci-green" }] }), { verdict: "go" }), { containers: 1, held: 0 });
  assert.deepEqual(await taken(jobOf({ waitFor: [{ after: iso(-1) }] })), { containers: 1, held: 0 }, "a time that has passed holds nothing");
});

test("a change that leaves nothing ahead is refused, with the job still held: a time that has passed is no wait", { skip }, async () => {
  const cases = [
    ["its check taken away, its time passed", { waitFor: [{ after: iso(-1) }, { profile: "ci-green" }] }, { check: HELD_CHECK_NONE }],
    ["its check taken away and its passed time emptied", { waitFor: [{ after: iso(-1) }, { profile: "ci-green" }] }, { after: "", check: HELD_CHECK_NONE }],
    ["its date taken away, its automation's own time passed", { deferredStart: { at: NOW + 24 * HOUR, source: "console" }, waitFor: [{ after: iso(-1) }] }, { after: "" }],
    ["its date and its check taken away, its automation's own time passed", { deferredStart: { at: NOW + 24 * HOUR, source: "console" }, waitFor: [{ after: iso(-1) }, { profile: "ci-green" }] }, { after: "", check: HELD_CHECK_NONE }],
    ["its date taken away, with no other wait", { deferredStart: { at: NOW + 24 * HOUR, source: "console" } }, { after: "" }],
    ["its only check taken away", { waitFor: [{ profile: "ci-green" }] }, { check: HELD_CHECK_NONE }],
    ["its only time taken away", { waitFor: [{ after: iso(2) }] }, { after: "" }],
  ];
  for (const [name, wait, change] of cases) {
    assert.deepEqual(await taken(jobOf(wait)), HELD, `${name}: held before`);
    assert.deepEqual(heldChangeOf(jobOf(wait), change, LIMITS), { refusal: "now" }, name);
  }
});

test("a change that is made leaves the job held by the worker's gate, on what it now waits for", { skip }, async () => {
  const cases = [
    ["another check, its time passed", { waitFor: [{ after: iso(-1) }, { profile: "ci-green" }] }, { check: "nightly-ok" }],
    ["its passed time emptied, another check", { waitFor: [{ after: iso(-1) }, { profile: "ci-green" }] }, { after: "", check: "nightly-ok" }],
    ["no check, its time ahead", { waitFor: [{ after: iso(2) }, { profile: "ci-green" }] }, { check: HELD_CHECK_NONE }],
    ["a later time", { waitFor: [{ after: iso(2) }] }, { after: iso(5) }],
    ["no time, its check stays", { waitFor: [{ after: iso(2) }, { profile: "ci-green" }] }, { after: "" }],
    ["its date taken away, its automation's own time ahead", { deferredStart: { at: NOW + 24 * HOUR, source: "console" }, waitFor: [{ after: iso(3) }] }, { after: "" }],
    ["a date by a comment that has passed, another check", { deferredStart: { at: NOW - HOUR, source: "comment", read: NOW - HOUR }, waitFor: [{ profile: "ci-green" }] }, { check: "nightly-ok" }],
  ];
  for (const [name, wait, change] of cases) {
    const made = heldChangeOf(jobOf(wait), { check: HELD_CHECK_KEEP, ...change }, LIMITS);
    assert.equal(made.refusal, undefined, name);
    assert.deepEqual(await taken(made.data), HELD, name);
  }
});

// Issue #1605: which login the job's automation chose, and which row queued it, stand in the job's own data. A change of its start keeps them.
test("a change of when a job starts leaves the login it was queued for as it was", () => {
  const login = { loginsAsked: { anthropic: "claude-own" }, loginsRow: "a".repeat(64) };
  for (const [what, data, ask] of [
    ["a later date", jobOf({ ...login, deferredStart: { at: NOW + HOUR, source: "comment" } }), { after: iso(4) }],
    ["a later time of its own wait", jobOf({ ...login, waitFor: [{ after: iso(1) }] }), { after: iso(4) }],
    ["another check", jobOf({ ...login, waitFor: [{ profile: "ci-green" }] }), { check: "nightly-ok" }],
  ]) {
    const { data: next, refusal } = heldChangeOf(data, ask, LIMITS);
    assert.equal(refusal, undefined, what);
    assert.deepEqual([next.loginsAsked, next.loginsRow], [login.loginsAsked, login.loginsRow], what);
  }
});
