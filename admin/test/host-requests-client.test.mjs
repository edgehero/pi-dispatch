import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomBytes } from "node:crypto";
import { parseConnection, makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { hostRequestSlotKey, startHostRequestsWorker } from "@edgehero/pi-dispatch/host-requests";
import { HOST_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { hostTransport, scriptKeyOp, makeHostRequestsClient, makeHostRequestsQueue, rowOfRead } from "../src/host-requests-client.mjs";

// Issue #1293 (INT-HOST-REQUESTS): the console's side. The transport is chosen by capability, and a request asked
// through the queue is answered by the host's own consumer (a real Valkey in the CI posture).

const VALKEY = process.env.VALKEY_TEST_URL;
if (!VALKEY && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS) throw new Error("host-requests-client.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS is set");
const live = { skip: VALKEY ? false : "needs VALKEY_TEST_URL (CI sets it)", timeout: 60_000 };

test("the transport is chosen by capability: the queue where the row answers, the setup child on this console's own host for what only it reaches, else a closed refusal", () => {
  const child = { selfHost: "mini1", childGranted: true, childOperations: ["setup-doctor", "setup-worker-restart", "setup-receiver-restart", "setup-egress-start"] };
  assert.deepEqual(hostTransport({ host: "mini2", op: "doctor", row: { hostRequests: 1 }, ...child }), { transport: "queue" });
  assert.deepEqual(hostTransport({ host: "mini1", op: "doctor", row: { hostRequests: 1 }, ...child }), { transport: "queue" }, "its own host too, where its worker answers");
  assert.deepEqual(hostTransport({ host: "mini1", op: "doctor", row: null, ...child }), { transport: "child", operation: "setup-doctor" }, "a stopped worker answers no queue: the child");
  assert.deepEqual(hostTransport({ host: "mini1", op: "egress-start", row: { hostRequests: null, version: "5.6.1" }, ...child }), { transport: "child", operation: "setup-egress-start" });
  assert.deepEqual(hostTransport({ host: "mini1", op: "worker-restart", input: { mode: "now" }, row: { hostRequests: null }, ...child }), { transport: "child", operation: "setup-worker-restart" });
  assert.deepEqual(hostTransport({ host: "mini1", op: "worker-restart", input: { mode: "drained", deadlineMin: 5 }, row: { hostRequests: null, version: "5.6.1" }, ...child }), { refused: "host-takes-no-requests", version: "5.6.1" }, "the child cannot drain a live worker, so it is not asked to do another thing");
  assert.deepEqual(hostTransport({ host: "mini1", op: "doctor", row: null, ...child, childGranted: false }), { refused: "host-not-live" });
  assert.deepEqual(hostTransport({ host: "mini1", op: "egress-start", row: null, ...child, childOperations: ["setup-doctor"] }), { refused: "host-not-live" }, "an operation the child is not offered here");
  assert.deepEqual(hostTransport({ host: "mini2", op: "doctor", row: { hostRequests: null, version: "5.6.1" }, ...child }), { refused: "host-takes-no-requests", version: "5.6.1" }, "another host never gets the child");
  assert.deepEqual(hostTransport({ host: "mini2", op: "doctor", row: { hostRequests: null, version: "a b; c" }, ...child }), { refused: "host-takes-no-requests", version: null }, "a version off its charset is not repeated");
});

test("a .env change of a local key never takes the queue: the setup child on this console's own host, key-local everywhere else (#1293 PR 4)", async () => {
  const child = { selfHost: "mini1", childGranted: true, childOperations: ["setup-doctor", "setup-env-set", "setup-env-unset"] };
  assert.deepEqual(hostTransport({ host: "mini1", op: "env-set", row: { hostRequests: 1 }, local: true, ...child }), { transport: "child", operation: "setup-env-set" }, "even where the worker answers a queue");
  assert.deepEqual(hostTransport({ host: "mini2", op: "env-set", row: { hostRequests: 1 }, local: true, ...child }), { refused: "key-local" });
  assert.deepEqual(hostTransport({ host: "mini1", op: "env-unset", row: null, local: true, ...child, childGranted: false }), { refused: "key-local" }, "no grant, no child");
  assert.deepEqual(hostTransport({ host: "mini1", op: "env-set", row: { hostRequests: 1 }, local: false, ...child }), { transport: "queue" }, "a remote key goes to the queue");
  assert.deepEqual(hostTransport({ host: "mini1", op: "env-set", row: { hostRequests: 1 }, local: true, ...child, rowUnread: true }), { transport: "child", operation: "setup-env-set" }, "the child writes its own file: the row is not asked");
  const asked = [];
  const c = makeHostRequestsClient({ queueFor: (h) => { asked.push(h); throw new Error("no queue"); }, readRow: async () => ({ row: { name: "mini2", hostRequests: 1 } }), selfHost: () => "mini1", child: { granted: () => true, operations: () => ["setup-env-set"] } });
  assert.deepEqual(await c.askHost({ host: "mini2", op: "env-set", phase: "plan", input: { key: "PI_SECRET_RESOLVER_ROOTS", value: "/srv/r", restart: "later" }, by: "alice" }), { state: "refused", reason: "key-local" });
  assert.deepEqual(await c.askHost({ host: "mini1", op: "env-set", phase: "plan", input: { key: "PI_ARTIFACTS_SCRIPTS", value: "1", restart: "now" }, by: "alice" }), { transport: "child", operation: "setup-env-set" });
  assert.deepEqual(asked, [], "nothing was put on any queue");
});

test("a machine's own script is asked of the machine itself, from any console: the child where it serves, the queue elsewhere (#1362)", async () => {
  const child = { selfHost: "mini1", childGranted: true, childOperations: ["setup-env-set"] };
  const way = (over) => hostTransport({ host: "mini2", op: "env-set", row: { hostRequests: 1 }, local: true, script: true, ...child, ...over });
  assert.deepEqual(way({}), { transport: "queue" });
  assert.deepEqual(way({ host: "mini1" }), { transport: "child", operation: "setup-env-set" });
  for (const over of [{ row: null }, { row: { hostRequests: null } }, { rowUnread: true }, { script: false }]) assert.deepEqual(way(over), { refused: "key-local" }, JSON.stringify(over));
  assert.deepEqual(["PI_ON_FAILURE", "PI_WAIT_PROFILES", "PI_SCRIPT_ROOTS", "PI_SECRET_PROFILES", "PI_JOB_IMAGE", "PI_EGRESS"].map((key) => scriptKeyOp("env-set", { key })), [true, true, false, false, false, false]);
});

test("askHost refuses before asking: a bad host, op, phase or input, a host that takes no requests, and a registry nobody could read", async () => {
  const asked = [];
  const client = (row, extra = {}) => makeHostRequestsClient({ queueFor: (h) => { asked.push(h); throw new Error("no queue should be built"); }, readRow: async () => row, ...extra });
  const c = client({ row: { name: "mini2", hostRequests: null, version: "5.6.1" } });
  for (const bad of [{ host: "a:b" }, { op: "exec" }, { phase: "status" }, { op: "worker-restart", input: { mode: "drained" } }]) assert.equal((await c.askHost({ host: "mini2", op: "doctor", phase: "plan", by: "alice", ...bad })).reason, "invalid-request", JSON.stringify(bad));
  assert.deepEqual(await c.askHost({ host: "mini2", op: "doctor", phase: "plan", by: "alice" }), { state: "refused", reason: "host-takes-no-requests", version: "5.6.1" });
  assert.deepEqual(await client({ row: null }).askHost({ host: "mini2", op: "doctor", phase: "plan", by: "alice" }), { state: "refused", reason: "host-not-live" });
  assert.deepEqual(await client({ unreachable: true }).askHost({ host: "mini2", op: "doctor", phase: "plan", by: "alice" }), { state: "refused", reason: "unavailable" });
  assert.deepEqual(asked, [], "nothing was put on any queue");
  const own = client({ row: null }, { selfHost: () => "mini1", child: { granted: () => true, operations: () => ["setup-doctor"] } });
  assert.deepEqual(await own.askHost({ host: "mini1", op: "doctor", phase: "plan", by: "alice" }), { transport: "child", operation: "setup-doctor" });
});

test("a request asked through the queue is answered by the host's own consumer, plan then apply, and an applied one is remembered for the pages", live, async (t) => {
  const host = `console-req-${randomBytes(6).toString("hex")}`;
  const connection = parseConnection(VALKEY);
  const queues = new Map();
  const queueFor = (h) => { if (!queues.has(h)) queues.set(h, makeHostRequestsQueue(connection, { host: h })); return queues.get(h); };
  const redis = makeRedisClient(VALKEY);
  let runs = 0;
  let running = false;
  const digest = "d".repeat(64);
  const worker = startHostRequestsWorker({ connection, host, operations: {
    plan: async (op) => ({ state: "planned", reason: "ready", digest, plan: { boundSec: 120, running, lastAt: null, lastByWorker: null, everyHours: 24 } }),
    apply: async (op, input, expected) => { if (expected !== digest) return { state: "refused", reason: "plan-stale" }; if (running) return { state: "unchanged", reason: "running" }; runs++; running = true; return { state: "applied", reason: "ready", effects: ["start-doctor"] }; },
  } });
  t.after(async () => {
    await worker.close(true).catch(() => {});
    for (const q of queues.values()) { await q.obliterate({ force: true }).catch(() => {}); await q.close().catch(() => {}); }
    for (let i = 0; i < HOST_LIMITS.pendingMax; i++) await redis.del(hostRequestSlotKey(host, i));
    redis.disconnect();
  });
  let clock = Date.now();
  const client = makeHostRequestsClient({ queueFor, readRow: async (h) => ({ row: h === host ? { name: host, hostRequests: 1, startedAt: "1" } : null }), now: () => clock, pollMs: 50 });
  const plan = await client.askHost({ host, op: "doctor", phase: "plan", by: "alice" });
  assert.deepEqual([plan.state, plan.digest, plan.transport], ["planned", digest, "queue"]);
  assert.equal(runs, 0);
  const stale = await client.askHost({ host, op: "doctor", phase: "apply", expected: "0".repeat(64), by: "alice" });
  assert.deepEqual([stale.state, stale.reason], ["refused", "plan-stale"]);
  const applied = await client.askHost({ host, op: "doctor", phase: "apply", expected: plan.digest, by: "alice" });
  assert.deepEqual([applied.state, applied.effects], ["applied", ["start-doctor"]]);
  assert.equal(runs, 1);
  assert.deepEqual(client.recent().map(({ host: h, op }) => [h, op]), [[host, "doctor"]]);
  clock += 11 * 60_000;
  assert.deepEqual(client.recent(), [], "remembered ten minutes");
  // A host whose consumer does not answer: the plan stops waiting and changed nothing.
  const quiet = `${host}-quiet`;
  const silent = makeHostRequestsClient({ queueFor, readRow: async () => ({ row: { name: quiet, hostRequests: 1 } }), planWaitMs: 300, pollMs: 50 });
  t.after(async () => { for (let i = 0; i < 2; i++) await redis.del(hostRequestSlotKey(quiet, i)).catch(() => {}); });
  assert.deepEqual(await silent.askHost({ host: quiet, op: "doctor", phase: "plan", by: "alice" }), { state: "refused", reason: "host-did-not-answer" });
  const silentApply = makeHostRequestsClient({ queueFor, readRow: async () => ({ row: { name: quiet, hostRequests: 1 } }), applyWaitMs: 300, pollMs: 50 });
  const unknown = await silentApply.askHost({ host: quiet, op: "doctor", phase: "apply", expected: digest, by: "alice" });
  assert.deepEqual([unknown.state, unknown.reason], ["unknown", "host-did-not-answer"], "an apply nobody answered may still be taken until it expires");
});

// Security review of #1293: a registry read that is not whole is no proof a host's worker is stopped, so it never lets the
// console's own host fall to the setup child (whose restart interrupts what a drained one waits for).
test("a row the registry read did not reach is unread, never absent: every operation is refused registry-unread, never the child", async () => {
  assert.deepEqual(rowOfRead({ hosts: [{ name: "mini1", hostRequests: 1 }] }, "mini1"), { row: { name: "mini1", hostRequests: 1 } });
  assert.deepEqual(rowOfRead({ hosts: [] }, "mini1"), { row: null }, "a whole read without it: its worker is not running");
  assert.deepEqual(rowOfRead({ hosts: [], incomplete: "1 of 2 host rows not read", unreadHosts: ["mini1"] }, "mini1"), { unread: true });
  assert.deepEqual(rowOfRead({ hosts: [], incomplete: "1 of 2 host rows not read" }, "mini1"), { unread: true }, "a read that names none it missed");
  assert.deepEqual(rowOfRead({ hosts: [{ name: "mini1", hostRequests: 1 }], incomplete: "x", unreadHosts: ["mini2"] }, "mini1"), { row: { name: "mini1", hostRequests: 1 } });
  assert.deepEqual(rowOfRead({ unreachable: "down" }, "mini1"), { unreachable: true });
  assert.deepEqual(rowOfRead(null, "mini1"), { unreachable: true });
  const child = { selfHost: "mini1", childGranted: true, childOperations: ["setup-doctor", "setup-worker-restart", "setup-receiver-restart", "setup-egress-start"] };
  for (const [op, input] of [["doctor", {}], ["worker-restart", { mode: "drained", deadlineMin: 5 }], ["worker-restart", { mode: "now" }], ["receiver-restart", {}], ["egress-start", {}]]) {
    assert.deepEqual(hostTransport({ host: "mini1", op, input, row: null, rowUnread: true, ...child }), { refused: "registry-unread" }, `${op}: never the child`);
  }
  const asked = [];
  const client = makeHostRequestsClient({ queueFor: (h) => { asked.push(h); throw new Error("no queue"); }, readRow: async () => ({ unread: true }), selfHost: () => "mini1", child: { granted: () => true, operations: () => child.childOperations } });
  assert.deepEqual(await client.askHost({ host: "mini1", op: "worker-restart", phase: "plan", input: { mode: "drained", deadlineMin: 5 }, by: "alice" }), { state: "refused", reason: "registry-unread" });
  assert.deepEqual(asked, []);
  assert.equal((await client.askHost({ host: ["mini1"], op: "doctor", phase: "plan", by: "alice" })).reason, "invalid-request", "a host is a string");
});

test("every closed reason a host request can answer has its own words, never the bare code (#1293)", async () => {
  await import("../src/console/actions.mjs"); // the console loads host-actions through the action list, never alone
  const { hostReasonWords } = await import("../src/console/host-actions.mjs");
  const { SETUP_REASONS } = await import("@edgehero/pi-dispatch/setup-contract");
  for (const reason of ["unsafe-proxy", "proxy-refresh-required", "host-takes-no-requests", "registry-unread", "not-managed", "plan-stale"]) {
    assert.ok(SETUP_REASONS.includes(reason), `${reason} is a closed reason`);
    const words = hostReasonWords(reason, { host: "build3" });
    assert.ok(!words.includes(reason), `${reason}: the page says what happened, not the code`);
    assert.ok(words.includes("build3"), `${reason}: the words name the host`);
  }
});

// Issue #1293 (PR 5, INT-HOST-SEAL-KEY): a secret's set takes the queue alone, to a host that publishes a seal key; its
// value is sealed in askHost to the key id the preview named, after the request's id is made, and the buffer zeroed.
test("a secret's set: the queue alone and only to a host with a seal key, never the child; its value sealed to the key its preview named", async () => {
  const child = { selfHost: "mini1", childGranted: true, childOperations: ["setup-env-set", "setup-doctor"] };
  const secret = { key: "WEBHOOK_SECRET", mode: "add", restart: "now" };
  const keyed = { hostRequests: 1, sealKey: "A".repeat(43), sealKeyId: "0123456789abcdef" };
  assert.deepEqual(hostTransport({ host: "mini2", op: "env-set", input: secret, row: keyed, ...child }), { transport: "queue" });
  assert.deepEqual(hostTransport({ host: "mini1", op: "env-set", input: secret, row: keyed, ...child }), { transport: "queue" }, "this console's own host too");
  assert.deepEqual(hostTransport({ host: "mini2", op: "env-set", input: secret, row: { hostRequests: 1 }, ...child }), { refused: "no-seal-key" });
  assert.deepEqual(hostTransport({ host: "mini1", op: "env-set", input: secret, row: null, ...child }), { refused: "host-not-live" }, "a stopped worker's host: never the child");
  assert.deepEqual(hostTransport({ host: "mini1", op: "env-set", input: secret, row: { hostRequests: null, version: "5.6.1" }, ...child }), { refused: "host-takes-no-requests", version: "5.6.1" });
  assert.deepEqual(hostTransport({ host: "mini1", op: "env-set", input: secret, row: null, rowUnread: true, ...child }), { refused: "registry-unread" });
  const { loadHostSealKey, openSealed } = await import("@edgehero/pi-dispatch/host-seal");
  const { tempDir } = await import("./helpers/temp-dir.mjs");
  const key = loadHostSealKey({ dir: tempDir("seal-client-") }).key;
  const row = { name: "mini2", hostRequests: 1, sealKey: key.sealKey, sealKeyId: key.keyId };
  const sent = [];
  const captured = [];
  const queue = { name: "pi-host-requests@mini2", client: Promise.resolve({ set: async () => "OK", eval: async () => 1 }), getJob: async (id) => sent.find((j) => j.id === id) ?? null, add: async (_n, data, opts) => { const job = { id: opts.jobId, data, opts, getState: async () => "waiting", remove: async () => { sent.splice(sent.indexOf(job), 1); } }; sent.push(job); captured.push(structuredClone({ id: job.id, data })); return job; } };
  let clock = 0;
  const client = makeHostRequestsClient({ queueFor: () => queue, readRow: async () => ({ row }), now: () => clock, applyWaitMs: 1, pollMs: 1, sleep: async () => { clock += 5; } });
  const value = Buffer.from("whsec-client-canary");
  assert.deepEqual(await client.askHost({ host: "mini2", op: "env-set", phase: "plan", input: secret, by: "alice", secret: { value: Buffer.from("x"), keyId: key.keyId } }), { state: "refused", reason: "invalid-request" }, "a plan never carries a value");
  assert.deepEqual(await client.askHost({ host: "mini2", op: "env-set", phase: "apply", input: { ...secret, sealed: {} }, expected: "e".repeat(64), by: "alice" }), { state: "refused", reason: "invalid-request" }, "a caller never hands a sealed value in");
  const changed = Buffer.from("whsec-changed");
  assert.deepEqual(await client.askHost({ host: "mini2", op: "env-set", phase: "apply", input: secret, expected: "e".repeat(64), by: "alice", secret: { value: changed, keyId: "fedcba9876543210" } }), { state: "refused", reason: "seal-key-changed" });
  assert.ok(changed.every((b) => b === 0), "a value not sent is zeroed too");
  assert.equal(sent.length, 0, "nothing was put on the queue");
  const got = await client.askHost({ host: "mini2", op: "env-set", phase: "apply", input: secret, expected: "e".repeat(64), by: "alice", secret: { value, keyId: key.keyId } });
  assert.deepEqual(got, { state: "unknown", reason: "host-did-not-answer", transport: "queue" });
  assert.ok(value.every((b) => b === 0), "the plaintext buffer is zeroed once sealed");
  assert.equal(sent.length, 0, "a sealed request still waiting when the console stops waiting is taken off the queue");
  // What reached the queue: the sealed form alone, bound to that request's id, which only the host's key opens.
  assert.equal(captured.length, 1);
  assert.ok(!JSON.stringify(captured[0].data).includes("whsec-client-canary"));
  assert.deepEqual(Object.keys(captured[0].data.input).sort(), ["key", "mode", "restart", "sealed"]);
  // Sealed under the request's own stamp, the one the job carries.
  const binding = { id: captured[0].id, host: "mini2", key: "WEBHOOK_SECRET", op: "env-set", requestedAt: captured[0].data.requestedAt };
  assert.equal(captured[0].data.requestedAt, 0, "the clock the client was given, at the apply");
  assert.equal(openSealed({ sealed: captured[0].data.input.sealed, hostKey: key, binding }).value.toString("utf8"), "whsec-client-canary");
  assert.deepEqual(openSealed({ sealed: captured[0].data.input.sealed, hostKey: key, binding: { ...binding, id: "0".repeat(32) } }), { refusal: "seal-invalid" });
  assert.deepEqual(openSealed({ sealed: captured[0].data.input.sealed, hostKey: key, binding: { ...binding, requestedAt: 5 } }), { refusal: "seal-invalid" }, "another stamp");
});

// Issue #1293 (PR 6b): a sign-in takes the queue alone and only where the row publishes a seal key; its answer is sealed in
// askHost, bound to the request, the host, the connection, the session and the question's number, and its buffer zeroed.
test("a sign-in: the queue alone, every step, and only to a host with a seal key; its answer sealed to the session and question it answers", async () => {
  const child = { selfHost: "mini1", childGranted: true, childOperations: ["setup-doctor"] };
  const start = { connection: "claude-work", step: "start" };
  const keyed = { hostRequests: 1, sealKey: "A".repeat(43), sealKeyId: "0123456789abcdef" };
  assert.deepEqual(hostTransport({ host: "mini1", op: "auth-login", input: start, row: keyed, ...child }), { transport: "queue" }, "this console's own host too");
  assert.deepEqual(hostTransport({ host: "mini2", op: "auth-login", input: start, row: { hostRequests: 1 }, ...child }), { refused: "no-seal-key" }, "refused before the session starts, not at its first question");
  assert.deepEqual(hostTransport({ host: "mini1", op: "auth-login", input: start, row: null, ...child }), { refused: "host-not-live" }, "never the child");
  assert.deepEqual(hostTransport({ host: "mini1", op: "auth-logout", input: { connection: "claude-work" }, row: null, ...child }), { refused: "host-not-live" }, "a sign-out has no child operation");
  assert.deepEqual(hostTransport({ host: "mini1", op: "auth-usage", input: { connection: "claude-work" }, row: { hostRequests: null, version: "5.6.1" }, ...child }), { refused: "host-takes-no-requests", version: "5.6.1" });
  const { loadHostSealKey, openSealed } = await import("@edgehero/pi-dispatch/host-seal");
  const { hostLoginKey, loginSealKey } = await import("@edgehero/pi-dispatch/host-auth");
  const { tempDir } = await import("./helpers/temp-dir.mjs");
  const key = loadHostSealKey({ dir: tempDir("seal-login-client-") }).key;
  const row = { name: "mini2", hostRequests: 1, sealKey: key.sealKey, sealKeyId: key.keyId };
  const sent = [];
  const captured = [];
  const values = new Map();
  const redis = { set: async () => "OK", eval: async () => 1, get: async (k) => values.get(k) ?? null };
  const queue = { name: "pi-host-requests@mini2", client: Promise.resolve(redis), getJob: async (id) => sent.find((j) => j.id === id) ?? null, add: async (_n, data, opts) => { const job = { id: opts.jobId, data, opts, getState: async () => "waiting", remove: async () => { sent.splice(sent.indexOf(job), 1); } }; sent.push(job); captured.push(structuredClone({ id: job.id, data })); return job; } };
  let clock = 0;
  const client = makeHostRequestsClient({ queueFor: () => queue, readRow: async () => ({ row }), now: () => clock, applyWaitMs: 1, pollMs: 1, sleep: async () => { clock += 5; } });
  const session = "5e".repeat(16);
  const answer = { connection: "claude-work", step: "answer", session, ask: 2 };
  assert.deepEqual(await client.askHost({ host: "mini2", op: "auth-login", phase: "apply", input: start, expected: "e".repeat(64), by: "alice", secret: { value: Buffer.from("x"), keyId: key.keyId } }), { state: "refused", reason: "invalid-request" }, "a start carries no sealed value");
  assert.deepEqual(await client.askHost({ host: "mini2", op: "auth-login", phase: "apply", input: answer, expected: "e".repeat(64), by: "alice" }), { state: "refused", reason: "invalid-request" }, "an answer's apply carries it sealed");
  const value = Buffer.from("code-client-canary#state");
  const got = await client.askHost({ host: "mini2", op: "auth-login", phase: "apply", input: answer, expected: "e".repeat(64), by: "alice", secret: { value, keyId: key.keyId } });
  assert.deepEqual(got, { state: "unknown", reason: "host-did-not-answer", transport: "queue" });
  assert.ok(value.every((b) => b === 0), "the answer's buffer is zeroed once sealed");
  assert.equal(sent.length, 0, "taken off the queue when the console stops waiting");
  assert.ok(!JSON.stringify(captured[0].data).includes("code-client-canary"));
  assert.deepEqual(Object.keys(captured[0].data.input).sort(), ["ask", "connection", "sealed", "session", "step"]);
  const binding = { id: captured[0].id, host: "mini2", key: loginSealKey(answer), op: "auth-login", requestedAt: captured[0].data.requestedAt };
  assert.equal(openSealed({ sealed: captured[0].data.input.sealed, hostKey: key, binding }).value.toString("utf8"), "code-client-canary#state");
  for (const other of [{ key: loginSealKey({ ...answer, ask: 1 }) }, { key: loginSealKey({ ...answer, session: "f".repeat(32) }) }, { op: "env-set" }]) assert.deepEqual(openSealed({ sealed: captured[0].data.input.sealed, hostKey: key, binding: { ...binding, ...other } }), { refusal: "seal-invalid" }, JSON.stringify(other));
  // The session's record, read through the host's queue's client and held to its shape.
  assert.deepEqual(await client.readLogin("mini2", session), { gone: true });
  const record = { v: 1, host: "mini2", session, connection: "claude-work", state: "running", frames: [{ t: "link", url: "https://claude.ai/oauth/authorize" }, { t: "code", code: "ABCD-1234" }], ask: { n: 1, kind: "text", hint: "code" }, outcome: null, startedAt: 1, endsAt: 300_001, endedAt: null };
  values.set(hostLoginKey("mini2", session), JSON.stringify(record));
  assert.deepEqual((await client.readLogin("mini2", session)).record.ask, { n: 1, t: "ask", kind: "text", hint: "code" });
  values.set(hostLoginKey("mini2", session), JSON.stringify({ ...record, frames: [{ t: "link", url: "https://evil.example/x" }] }));
  assert.deepEqual(await client.readLogin("mini2", session), { gone: true }, "a record off its shape is none");
  values.set(hostLoginKey("mini2", session), JSON.stringify({ ...record, answer: "x", host: "mini3" }));
  assert.deepEqual(await client.readLogin("mini2", session), { gone: true }, "another host's record");
  const down = makeHostRequestsClient({ queueFor: () => ({ client: Promise.reject(new Error("down")) }), readRow: async () => ({ row }) });
  assert.deepEqual(await down.readLogin("mini2", session), { unreachable: true });
});

test("a sealer in place of a value (#1265): called with the request's own binding, its answer sent only where it holds the seal's shape and the row's key id", async () => {
  const { loadHostSealKey, openSealed, sealForHost } = await import("@edgehero/pi-dispatch/host-seal");
  const { tempDir } = await import("./helpers/temp-dir.mjs");
  const key = loadHostSealKey({ dir: tempDir("seal-sealer-") }).key;
  const row = { name: "mini2", hostRequests: 1, sealKey: key.sealKey, sealKeyId: key.keyId };
  const secret = { key: "GITHUB_APP_PRIVATE_KEY", mode: "add", restart: "later" };
  const sent = [];
  const queue = { name: "pi-host-requests@mini2", client: Promise.resolve({ set: async () => "OK", eval: async () => 1 }), getJob: async (id) => sent.find((j) => j.id === id) ?? null, add: async (_n, data, opts) => { const job = { id: opts.jobId, data: structuredClone(data), opts, getState: async () => "waiting", remove: async () => {} }; sent.push(job); return job; } };
  let clock = 7;
  const client = makeHostRequestsClient({ queueFor: () => queue, readRow: async () => ({ row }), now: () => clock, applyWaitMs: 1, pollMs: 1, sleep: async () => { clock += 5; } });
  const ask = (seal) => client.askHost({ host: "mini2", op: "env-set", phase: "apply", input: secret, expected: "e".repeat(64), by: "alice", secret: { keyId: key.keyId, seal } });
  const calls = [];
  const real = async (args) => { calls.push(structuredClone(args)); return sealForHost({ sealKey: args.sealKey, sealKeyId: args.sealKeyId, binding: args.binding, value: "-----BEGIN RSA PRIVATE KEY-----\\nabc\\n-----END RSA PRIVATE KEY-----" }); };
  // A sealer that answers anything but a sealed value for the row's key sends nothing.
  assert.deepEqual(await ask(async () => ({ v: 1 })), { state: "refused", reason: "process-failed" });
  assert.deepEqual(await ask(async (args) => ({ ...(await real(args)), keyId: "fedcba9876543210" })), { state: "refused", reason: "process-failed" }, "another key id");
  assert.deepEqual(await ask(async () => { throw new Error("child gone"); }), { state: "refused", reason: "no-seal-key" });
  assert.equal(sent.length, 0, "nothing reached the queue");
  calls.length = 0;
  const got = await ask(real);
  assert.equal(got.state, "unknown", "the host does not answer in this test; what matters is what was sent");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].binding, { id: sent[0].id, host: "mini2", key: "GITHUB_APP_PRIVATE_KEY", op: "env-set", requestedAt: sent[0].data.requestedAt }, "the binding is the request's own");
  assert.deepEqual([calls[0].sealKey, calls[0].sealKeyId], [key.sealKey, key.keyId], "sealed to the key the row publishes");
  assert.match(openSealed({ sealed: sent[0].data.input.sealed, hostKey: key, binding: calls[0].binding }).value.toString("utf8"), /^-----BEGIN RSA PRIVATE KEY-----/);
  // A value and a sealer are one or the other; neither on a plan.
  assert.deepEqual(await client.askHost({ host: "mini2", op: "env-set", phase: "plan", input: secret, by: "alice", secret: { keyId: key.keyId, seal: real } }), { state: "refused", reason: "invalid-request" });
  assert.deepEqual(await client.askHost({ host: "mini2", op: "env-set", phase: "apply", input: secret, expected: "e".repeat(64), by: "alice", secret: { keyId: key.keyId } }), { state: "refused", reason: "invalid-request" });
});

/** A host request queue in memory: each request answered at once by `answer(data)`, or held in `state`. */
function memoryQueue(host, { answer = () => null, state = "completed" } = {}) {
  const jobs = new Map();
  return {
    name: `pi-host-requests@${host}`,
    client: Promise.resolve({ set: async () => "OK", eval: async () => 1 }),
    async getJob(id) { return jobs.get(id) ?? null; },
    async add(_name, data, opts) { const job = { id: opts.jobId, data, returnvalue: answer(data), getState: async () => state }; jobs.set(opts.jobId, job); return job; },
  };
}

test("upgrade (PR 8): its plan gets its own longer wait, it never takes the setup child, and an applied one is remembered with its target and the start it waits to change", async () => {
  const row = { name: "mini1", hostRequests: 1, version: "5.6.0", startedAt: 1_700 };
  let clock = 0;
  const timing = (state) => makeHostRequestsClient({ queueFor: (h) => memoryQueue(h, { state }), readRow: async () => ({ row }), now: () => clock, sleep: async (ms) => { clock += ms; }, planWaitMs: 10_000, pollMs: 1_000 });
  clock = 0;
  assert.equal((await timing("active").askHost({ host: "mini1", op: "doctor", phase: "plan", by: "alice" })).reason, "host-did-not-answer");
  assert.equal(clock, 10_000, "an ordinary plan waits ten seconds");
  clock = 0;
  assert.equal((await timing("active").askHost({ host: "mini1", op: "upgrade", phase: "plan", input: { version: "5.7.0" }, by: "alice" })).reason, "host-did-not-answer");
  assert.equal(clock, 30_000, "an upgrade's plan reads the registry, so it waits thirty");
  // No child operation exists for it: on this console's own host with the grant and no live worker, it is refused.
  const own = makeHostRequestsClient({ queueFor: () => { throw new Error("no queue"); }, readRow: async () => ({ row: null }), selfHost: () => "mini1", child: { granted: () => true, operations: () => ["setup-doctor", "setup-worker-restart"] } });
  assert.deepEqual(await own.askHost({ host: "mini1", op: "upgrade", phase: "plan", input: { version: "5.7.0" }, by: "alice" }), { state: "refused", reason: "host-not-live" });
  assert.equal((await own.askHost({ host: "mini1", op: "upgrade", phase: "plan", input: { version: "latest" }, by: "alice" })).reason, "invalid-request");
  const applied = makeHostRequestsClient({
    queueFor: (h) => memoryQueue(h, { answer: (data) => ({ version: 1, id: data.id, op: "upgrade", phase: data.phase, state: "applied", reason: "ready", effects: ["start-upgrade"] }) }),
    readRow: async () => ({ row }), now: () => 5_000, pollMs: 1,
  });
  const got = await applied.askHost({ host: "mini1", op: "upgrade", phase: "apply", input: { version: "5.7.0" }, expected: "d".repeat(64), by: "alice" });
  assert.equal(got.state, "applied");
  assert.deepEqual(applied.recent(), [{ host: "mini1", op: "upgrade", at: 5_000, startedAt: 1_700, to: "5.7.0" }]);
});

test("backup and restore (#1322): their plans wait a minute and their applies a minute and a half, they never take the setup child, and a path is no input", async () => {
  const row = { name: "mini1", hostRequests: 1, version: "5.7.0" };
  let clock = 0;
  const timing = (state) => makeHostRequestsClient({ queueFor: (h) => memoryQueue(h, { state }), readRow: async () => ({ row }), now: () => clock, sleep: async (ms) => { clock += ms; }, pollMs: 1_000 });
  for (const [op, input] of [["backup", { jobs: "drain", sessions: false }], ["restore", { backup: "2026-12-01T080000Z", jobs: "interrupt" }]]) {
    clock = 0;
    assert.equal((await timing("active").askHost({ host: "mini1", op, phase: "plan", input, by: "alice" })).reason, "host-did-not-answer");
    assert.equal(clock, 60_000, `${op}: the plan runs the command's own check`);
    clock = 0;
    assert.equal((await timing("active").askHost({ host: "mini1", op, phase: "apply", input, expected: "d".repeat(64), by: "alice" })).state, "unknown");
    assert.equal(clock, 90_000, `${op}: the apply checks again before it starts the run`);
  }
  for (const input of [{ backup: "../etc", jobs: "drain" }, { backup: "/srv/x", jobs: "drain" }, { backup: "x", jobs: "drain", folder: "/srv" }]) {
    assert.equal((await timing("completed").askHost({ host: "mini1", op: "restore", phase: "plan", input, by: "alice" })).reason, "invalid-request", JSON.stringify(input));
  }
  // No child operation exists for either: on this console's own host with the grant and no live worker, refused.
  const own = makeHostRequestsClient({ queueFor: () => { throw new Error("no queue"); }, readRow: async () => ({ row: null }), selfHost: () => "mini1", child: { granted: () => true, operations: () => ["setup-doctor", "setup-worker-restart"] }, now: () => clock });
  assert.deepEqual(await own.askHost({ host: "mini1", op: "backup", phase: "plan", input: { jobs: "drain", sessions: false }, by: "alice" }), { state: "refused", reason: "host-not-live" });
  assert.equal(own.self(), "mini1", "the console's own host, which a backup there stops too");
});

// Issue #1359 (row 11): each apply of work on other machines is remembered with its request's id, and read again on each load until
// its machine answered: sent and waiting, taken, its answer, or not answered in its two minutes. A log's lines are kept for the newest
// four reads alone.
test("work on other machines: each apply remembered by its request, read again until it is answered or its two minutes are past", async () => {
  const sent = [];
  const queue = { name: "pi-host-requests@mini2", client: Promise.resolve({ set: async () => "OK", eval: async () => 1, get: async () => null }), getJob: async (id) => sent.find((j) => j.id === id && !j.removed) ?? null, add: async (_n, data, opts) => { const job = { id: opts.jobId, data, opts, getState: async () => "waiting", remove: async () => { job.removed = true; } }; sent.push(job); return job; } };
  let clock = 1_000_000;
  let answer = { id: null, state: "pending" };
  const client = makeHostRequestsClient({ queueFor: () => queue, readRow: async () => ({ row: { name: "mini2", hostRequests: 1 } }), now: () => clock, applyWaitMs: 1, pollMs: 1, sleep: async () => { clock += 5; }, readRequest: async (_q, id) => ({ ...answer, id }) });
  const got = await client.askHost({ host: "mini2", op: "cron-fire", phase: "apply", input: { id: "tidy-site", entry: "a".repeat(64) }, expected: "e".repeat(64), by: "alice" });
  assert.equal(got.state, "unknown");
  assert.equal(got.reason, "host-did-not-answer");
  assert.match(got.id, /^[a-f0-9]{32}$/, "it names its request, for the page to follow");
  const one = async () => (await client.elsewhere()).find((e) => e.op === "cron-fire");
  assert.deepEqual((({ host, op, key, state, by }) => ({ host, op, key, state, by }))(await one()), { host: "mini2", op: "cron-fire", key: "tidy-site", state: "sent", by: "alice" });
  answer = { state: "active" };
  assert.equal((await one()).state, "taken");
  answer = { state: "done", result: { version: 1, id: got.id, op: "cron-fire", phase: "apply", state: "refused", reason: "folder-dirty" } };
  assert.deepEqual([(await one()).state, (await one()).reason], ["refused", "folder-dirty"]);
  // A copy its host never took within the wait: taken back off its queue, so no file is written late, and said not sent.
  answer = { state: "unknown", gone: true };
  const text = '{"triggers":[]}\n';
  const copied = await client.askHost({ host: "mini2", op: "triggers-copy", phase: "apply", input: { digest: createHash("sha256").update(text).digest("hex"), bytes: Buffer.byteLength(text), version: 1, text }, expected: "e".repeat(64), by: "alice" });
  assert.deepEqual([copied.state, copied.reason, copied.withdrawn], ["refused", "host-did-not-answer", true]);
  assert.equal(sent.find((j) => j.data.op === "triggers-copy")?.removed, true, "its job, which held the file's text, was taken off the queue");
  const copy = async () => (await client.elsewhere()).find((e) => e.op === "triggers-copy");
  assert.equal((await copy()).state, "withdrawn");
  // A Fire now never answered: still on its queue past its two minutes is no answer (its host refuses it as expired), but one
  // whose job is gone with no answer kept was taken, maybe late, and is not known, never "nothing was started".
  answer = { state: "pending" };
  await client.askHost({ host: "mini2", op: "cron-fire", phase: "apply", input: { id: "later", entry: "b".repeat(64) }, expected: "e".repeat(64), by: "alice" });
  const later = async () => (await client.elsewhere()).find((e) => e.key === "later");
  assert.equal((await later()).state, "sent");
  clock += HOST_LIMITS.requestTtlMs + 1;
  assert.equal((await later()).state, "no-answer");
  await client.askHost({ host: "mini2", op: "cron-fire", phase: "apply", input: { id: "gone", entry: "b".repeat(64) }, expected: "e".repeat(64), by: "alice" });
  answer = { state: "unknown", gone: true };
  clock += HOST_LIMITS.requestTtlMs + 1;
  const gone = (await client.elsewhere()).find((e) => e.key === "gone");
  assert.deepEqual([gone.state, gone.reason], ["unknown", "answer-gone"]);
  // A plan is never remembered: only what a person confirmed.
  await client.askHost({ host: "mini2", op: "resident-log", phase: "plan", input: { name: "triage" }, by: "alice" });
  assert.equal((await client.elsewhere()).some((e) => e.op === "resident-log"), false);
});

test("a machine's last requests are read from its own queue, and a failed read is never an empty list (#1361)", async () => {
  const asked = [];
  const client = (listRequests) => makeHostRequestsClient({ queueFor: (h) => { asked.push(h); return { name: h }; }, readRow: async () => null, listRequests });
  assert.deepEqual(await client(async (queue) => ({ rows: [{ id: "a", host: queue.name }], more: false })).requests("mini2"), { rows: [{ id: "a", host: "mini2" }], more: false });
  assert.deepEqual(await client(async () => { throw new Error("away"); }).requests("mini2"), { unreachable: true });
  assert.deepEqual(await client(async () => { throw new Error("never asked"); }).requests("a b"), { rows: [], more: false });
  assert.deepEqual(asked, ["mini2", "mini2"]);
});
