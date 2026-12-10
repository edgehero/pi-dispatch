import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { GITHUB_APP_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { GITHUB_APP_ENDED_SHOWN_MS, makeSetupGithubApps } from "../src/setup-github-app.mjs";

// Issue #1265 (INT-CONSOLE-SETUP-HOST, "The GitHub App"): the console's relay to `setup github --frames` on its own host.

/** A child as spawn returns one: stdout to write frames into, stdin to read commands from, kill and close. */
function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stdin = new PassThrough();
  child.killed = [];
  child.kill = (sig) => { child.killed.push(sig); child.emit("close", null); };
  child.lines = [];
  child.stdin.on("data", (d) => String(d).split("\n").filter(Boolean).forEach((l) => child.lines.push(JSON.parse(l))));
  return child;
}
const frame = (child, f) => child.stdout.write(`${JSON.stringify(f)}\n`);
const tick = () => new Promise((r) => setImmediate(r));
const OPEN = { url: `http://127.0.0.1:41234/start/${"D".repeat(43)}`, port: 41234, expiresAt: 1_000 };
const START = { shape: "webhook", webhookUrl: "https://hooks.example.test/github", name: "pi-dispatch-mini1" };
const OWNER = { sessionId: "s1", person: "rob" };

function relay({ authorized = () => true, t = { now: 0 } } = {}) {
  const spawned = [];
  let child = null;
  const sweeps = [];
  const apps = makeSetupGithubApps({
    cliPath: "/opt/pd/src/cli.mjs", deployment: "/srv/deploy", env: { PATH: "/usr/bin" }, execPath: "/usr/bin/node",
    spawn: (bin, args, opts) => (spawned.push({ bin, args, cwd: opts.cwd, shell: opts.shell }), (child = fakeChild())),
    random: () => Buffer.alloc(16, 0xab), now: () => t.now,
    setTimer: (fn, ms) => ({ fn, ms, unref() {} }), clearTimer: () => {},
    interval: (fn) => (sweeps.push(fn), { unref() {} }), clearIntervalFn: () => {},
    isAuthorized: authorized,
  });
  return { apps, spawned, child: () => child, sweep: () => sweeps.forEach((fn) => fn()), t };
}

async function started(r) {
  const p = r.apps.start({ ...OWNER, input: START });
  await tick();
  frame(r.child(), { t: "answer", ref: 0, state: "applied", reason: "ready", open: OPEN });
  return p;
}

test("a start: the worker's entry with exactly `setup github --frames`, every input on stdin, the form's address answered once", async () => {
  const r = relay();
  const got = await started(r);
  assert.deepEqual(got, { id: "ab".repeat(16), open: OPEN });
  assert.deepEqual(r.spawned, [{ bin: "/usr/bin/node", args: ["/opt/pd/src/cli.mjs", "setup", "github", "--frames"], cwd: "/srv/deploy", shell: false }]);
  assert.deepEqual(r.child().lines, [{ ref: 0, start: START }]);
  const view = r.apps.view();
  assert.equal(view.step, "waiting");
  assert.equal(view.port, 41234);
  assert.ok(!JSON.stringify(view).includes("D".repeat(43)), "what a page reads never holds the form's door");
  assert.equal(r.apps.busy(), true);
  assert.deepEqual(await r.apps.start({ sessionId: "s2", person: "ann", input: START }), { refusal: "setup-busy" }, "one at a time");
  assert.equal(r.apps.holder(), "rob");
});

test("a start's input is the contract's: anything else is refused before a child starts", async () => {
  const r = relay();
  for (const input of [{ ...START, webhookUrl: undefined }, { ...START, shape: "merge-identity" }, { ...START, name: "Not Clean" }, { ...START, extra: 1 }, { shape: "no-webhook", name: "x", lan: "127.0.0.1" }]) {
    assert.deepEqual(await r.apps.start({ ...OWNER, input }), { refusal: "invalid-request" }, JSON.stringify(input));
  }
  assert.deepEqual(r.spawned, []);
  const none = makeSetupGithubApps({ cliPath: null, deployment: "/d", interval: () => ({ unref() {} }) });
  assert.equal(none.available(), false);
  assert.deepEqual(await none.start({ ...OWNER, input: START }), { refusal: "unavailable" });
});

test("a start the child refuses ends it and says why", async () => {
  const r = relay();
  const p = r.apps.start({ ...OWNER, input: START });
  await tick();
  frame(r.child(), { t: "answer", ref: 0, state: "refused", reason: "listen-failed" });
  assert.deepEqual(await p, { refusal: "listen-failed" });
  assert.equal(r.apps.busy(), false);
  assert.equal(r.apps.view().ended, "listen-failed");
});

test("commands: the owner's alone, each answered by its ref, frames held to the contract, the steps following the answers", async () => {
  const r = relay();
  const { id } = await started(r);
  // Another session of the same person, and another person, are refused before anything is written to the child.
  assert.deepEqual(await r.apps.command({ sessionId: "s9", person: "rob" }, id, { plan: "write" }), { state: "refused", reason: "invalid-request" });
  assert.deepEqual(await r.apps.command({ sessionId: "s1", person: "ann" }, id, { plan: "write" }), { state: "refused", reason: "invalid-request" });
  assert.deepEqual(await r.apps.command(OWNER, "f".repeat(32), { plan: "write" }), { state: "refused", reason: "invalid-request" });
  assert.equal(r.child().lines.length, 1);
  const paste = r.apps.command(OWNER, id, { callback: "http://127.0.0.1:41234/callback?code=c&state=s" });
  await tick();
  assert.deepEqual(r.child().lines.at(-1), { ref: 1, callback: "http://127.0.0.1:41234/callback?code=c&state=s" });
  // A frame that does not hold to the contract is dropped: a created App that carries its key, an answer with a stray field.
  frame(r.child(), { t: "created", app: { id: 1, slug: "x", owner: null, htmlUrl: "https://github.com/apps/x", pem: "-----BEGIN" } });
  frame(r.child(), { t: "answer", ref: 1, state: "applied", reason: "ready", app: { id: 4242, slug: "pi-dispatch-mini1", owner: "edgehero", htmlUrl: "https://github.com/apps/pi-dispatch-mini1" }, code: "c" });
  r.child().stdout.write("not json\n");
  frame(r.child(), { t: "refused", reason: "state-mismatch" });
  frame(r.child(), { t: "answer", ref: 1, state: "applied", reason: "ready", app: { id: 4242, slug: "pi-dispatch-mini1", owner: "edgehero", htmlUrl: "https://github.com/apps/pi-dispatch-mini1" } });
  const pasted = await paste;
  assert.equal(pasted.state, "applied");
  assert.equal(r.apps.view().step, "created");
  assert.deepEqual(r.apps.view().app, { id: 4242, slug: "pi-dispatch-mini1", owner: "edgehero", htmlUrl: "https://github.com/apps/pi-dispatch-mini1" });
  assert.deepEqual(r.apps.view().refusals, ["state-mismatch"]);
  const write = r.apps.command(OWNER, id, { write: { expected: "e".repeat(64) } });
  await tick();
  frame(r.child(), { t: "answer", ref: 2, state: "applied", reason: "ready" });
  assert.equal((await write).state, "applied");
  assert.equal(r.apps.view().step, "written");
  const inst = r.apps.command(OWNER, id, { installation: { id: 5, expected: "e".repeat(64) } });
  await tick();
  frame(r.child(), { t: "answer", ref: 3, state: "unchanged", reason: "ready" });
  await inst;
  assert.equal(r.apps.view().step, "installed");
});

test("a command the child does not answer in time: a refusal for a plan, unknown for a write", async () => {
  const timers = [];
  let child;
  const apps = makeSetupGithubApps({ cliPath: "/c", deployment: "/d", spawn: () => (child = fakeChild()), random: () => Buffer.alloc(16, 1), setTimer: (fn, ms) => (timers.push({ fn, ms }), { unref() {} }), clearTimer: () => {}, interval: () => ({ unref() {} }) });
  const p = apps.start({ ...OWNER, input: START });
  await tick();
  frame(child, { t: "answer", ref: 0, state: "applied", reason: "ready", open: OPEN });
  const { id } = await p;
  const plan = apps.command(OWNER, id, { plan: "write" });
  const write = apps.command(OWNER, id, { write: { expected: "e".repeat(64) } });
  for (const t of timers.filter((x) => x.ms === GITHUB_APP_LIMITS.answerMs).slice(1)) t.fn();
  assert.deepEqual(await plan, { state: "refused", reason: "process-failed" });
  assert.deepEqual(await write, { state: "unknown", reason: "process-failed" });
});

test("hostile: a late command after the setup ended is refused as ended, and the child is gone", async () => {
  const r = relay();
  const { id } = await started(r);
  frame(r.child(), { t: "ended", reason: "callback-timeout" });
  await tick();
  assert.equal(r.apps.busy(), false);
  assert.deepEqual(await r.apps.command(OWNER, id, { callback: "http://127.0.0.1:41234/callback?code=c&state=s" }), { state: "refused", reason: "session-ended" });
  assert.equal(r.apps.view().ended, "callback-timeout");
  assert.equal(r.child().lines.length, 1, "nothing was handed to an ended setup");
  r.t.now = GITHUB_APP_ENDED_SHOWN_MS + 1;
  assert.equal(r.apps.view(), null, "an ended setup leaves the page after ten minutes");
});

test("a sign-in that ends ends its setup: nobody is left who may confirm the write", async () => {
  let ok = true;
  const r = relay({ authorized: (s) => ok && s.id === "s1" && s.name === "rob" });
  const { id } = await started(r);
  r.sweep();
  assert.equal(r.apps.busy(), true);
  ok = false;
  r.sweep();
  assert.equal(r.apps.busy(), false);
  assert.equal(r.apps.view().ended, "session-ended");
  assert.deepEqual(r.child().lines.at(-1), { ref: 1, end: true }, "the child is told to end");
  assert.deepEqual(await r.apps.command(OWNER, id, { plan: "write" }), { state: "refused", reason: "session-ended" });
});

test("end: the owner's, once; close ends a running setup", async () => {
  const r = relay();
  const { id } = await started(r);
  assert.deepEqual(r.apps.end({ sessionId: "s9", person: "rob" }, id), { state: "refused", reason: "session-ended" });
  assert.deepEqual(r.apps.end(OWNER, id), { state: "applied", reason: "ready" });
  assert.deepEqual(r.apps.end(OWNER, id), { state: "refused", reason: "session-ended" });
  const r2 = relay();
  await started(r2);
  r2.apps.close();
  assert.equal(r2.apps.busy(), false);
  assert.equal(r2.apps.available(), false);
});

test("a child that goes away: a start it never answered is process-failed, and a write in flight is unknown, never refused", async () => {
  const r = relay();
  const p = r.apps.start({ ...OWNER, input: START });
  await tick();
  r.child().emit("close", 1);
  assert.deepEqual(await p, { refusal: "process-failed" }, "an older worker without --frames says so");
  const r2 = relay();
  const { id } = await started(r2);
  const write = r2.apps.command(OWNER, id, { write: { expected: "e".repeat(64) } });
  const plan = r2.apps.command(OWNER, id, { plan: "installation" });
  await tick();
  r2.child().emit("close", null);
  assert.deepEqual(await write, { state: "unknown", reason: "process-failed" });
  assert.deepEqual(await plan, { state: "refused", reason: "process-failed" });
  assert.equal(r2.apps.view().ended, "process-failed");
});
