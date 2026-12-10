import assert from "node:assert/strict";
import { test } from "node:test";
import { PRIVATE_INPUT_FULL, PRIVATE_KEY_PENDING, makePrivateInputs } from "../src/private-inputs.mjs";

// Issue #1293 (PR 5, INT-CONSOLE-SETUP-HOST "Private key state"): the console's one private input store, shared by the
// setup child's provider keys and a host's sealed secrets.

const quiet = { interval: () => ({ unref() {} }), clearIntervalFn() {} };

test("one key per session across both writers, 32 in all, refused at capacity rather than evicting", () => {
  let t = 0;
  const store = makePrivateInputs({ ...quiet, now: () => t, max: 3 });
  const a = store.hold({ owner: "setup", session: { id: "s1" }, value: "k1", key: true });
  assert.match(a.ref, /^[0-9a-f]{32}$/);
  assert.equal(a.expiresAt, 60_000);
  assert.deepEqual(store.hold({ owner: "host-secret", session: { id: "s1" }, value: "k2", key: true }), { refusal: PRIVATE_KEY_PENDING, status: 409 }, "the other writer shares the place");
  assert.ok(store.hold({ owner: "setup", session: { id: "s1" }, value: null }).ref, "a non-key private preview is not a key");
  assert.ok(store.hold({ owner: "host-secret", session: { id: "s2" }, value: "k3", key: true }).ref);
  assert.deepEqual(store.hold({ owner: "host-secret", session: { id: "s3" }, value: "k4", key: true }), { refusal: PRIVATE_INPUT_FULL, status: 429 });
  assert.equal(store.size(), 3);
});

test("at most 60 seconds, without new traffic; an ended sign-in, endSession, take and close each discard and zero the value", () => {
  let t = 0;
  let sweep = null;
  const store = makePrivateInputs({ now: () => t, interval: (fn) => { sweep = fn; return { unref() {} }; }, clearIntervalFn() {}, ttlMs: 600_000 });
  const held = store.hold({ owner: "x", session: { id: "s1" }, value: "expiring", key: true });
  assert.equal(held.expiresAt, 60_000, "never more than 60 seconds, whatever is asked");
  const buffer = store.held.get(held.ref).value;
  t = 60_000;
  sweep();
  assert.equal(store.size(), 0);
  assert.ok(buffer.every((b) => b === 0), "zeroed as it is discarded");
  let signedIn = true;
  store.hold({ owner: "x", session: { id: "s2" }, value: "v", key: true, authorized: () => signedIn });
  signedIn = false;
  sweep();
  assert.equal(store.size(), 0, "a sign-in that ended");
  store.hold({ owner: "x", session: { id: "s3" }, value: "v", key: true });
  store.hold({ owner: "y", session: { id: "s4" }, value: "w", key: true });
  store.endSession("s3");
  assert.equal(store.size(), 1);
  const taken = store.hold({ owner: "y", session: { id: "s5" }, value: "z" });
  const entry = store.take(taken.ref);
  assert.equal(entry.value.toString("utf8"), "z");
  assert.equal(store.take(taken.ref), null, "redeemed once");
  store.close();
  assert.equal(store.size(), 0);
  assert.equal(store.hold({ owner: "x", session: { id: "s6" }, value: "v" }).status, 503, "a closed store holds nothing");
});
