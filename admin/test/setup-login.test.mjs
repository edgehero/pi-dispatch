import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { SETUP_LOGIN_FRAMES_MAX, makeSetupLogins, setupLoginFrame } from "../src/setup-login.mjs";

/** A child as spawn returns one: stdout to write frames into, stdin to read answers from, kill and close. */
function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stdin = new PassThrough();
  child.killed = [];
  child.kill = (sig) => { child.killed.push(sig); child.emit("close", null); };
  return child;
}
const frame = (child, f) => child.stdout.write(`${JSON.stringify(f)}\n`);
const tick = () => new Promise((r) => setImmediate(r));

test("a browser sign-in: the worker's own entry with --frames, its frames relayed held to their shape, an answer sent, the outcome kept, one person's alone (#1193)", async () => {
  const spawned = [];
  let child;
  const logins = makeSetupLogins({ cliPath: "/opt/pd/src/cli.mjs", deployment: "/srv/deploy", env: { PATH: "/usr/bin" }, execPath: "/usr/bin/node", spawn: (bin, args, opts) => (spawned.push({ bin, args, cwd: opts.cwd }), (child = fakeChild())), random: () => Buffer.alloc(16, 0xab), setTimer: () => ({ unref() {} }), clearTimer: () => {} });
  const started = logins.start({ person: "rob", connection: "chatgpt" });
  assert.deepEqual(started, { id: "ab".repeat(16), connection: "chatgpt" });
  assert.deepEqual(spawned, [{ bin: "/usr/bin/node", args: ["/opt/pd/src/cli.mjs", "auth", "login", "chatgpt", "--frames"], cwd: "/srv/deploy" }]);
  assert.match(logins.start({ person: "rob", connection: "claude" }).refusal, /under way/);
  frame(child, { t: "link", url: "https://auth.openai.com/oauth/authorize?x=1" });
  frame(child, { t: "link", url: "https://evil.example/" });
  frame(child, { t: "code", code: "WXYZ-9876" });
  frame(child, { t: "ask", kind: "text", hint: "callback-url" });
  child.stdout.write("not json\n");
  await tick();
  const read = logins.read({ person: "rob", id: started.id });
  assert.deepEqual(read.frames, [{ t: "link", url: "https://auth.openai.com/oauth/authorize?x=1" }, { t: "code", code: "WXYZ-9876" }]);
  assert.deepEqual(read.ask, { t: "ask", kind: "text", hint: "callback-url" });
  assert.equal(logins.read({ person: "someone-else", id: started.id }).status, 404, "another person's read is a 404");
  const sent = [];
  child.stdin.on("data", (d) => sent.push(String(d)));
  assert.deepEqual(logins.answer({ person: "rob", id: started.id, text: " http://127.0.0.1:1455/auth/callback?code=c " }), { ok: true });
  await tick();
  assert.deepEqual(sent.map((l) => JSON.parse(l)), [{ answer: "http://127.0.0.1:1455/auth/callback?code=c" }]);
  assert.equal(logins.answer({ person: "rob", id: started.id, text: "again" }).status, 409, "nothing is asked now");
  frame(child, { t: "done", state: "connected" });
  await tick();
  const done = logins.read({ person: "rob", id: started.id });
  assert.equal(done.state, "done");
  assert.deepEqual(done.frames.at(-1), { t: "done", state: "connected" });
  assert.equal(logins.busy(), false);
  assert.ok(logins.start({ person: "rob", connection: "claude" }).id, "a new sign-in once the last ended");
});

test("a sign-in that is cancelled, runs past its time, writes too much, or has no host setup ends with its own code (#1193)", async () => {
  let child;
  const timers = [];
  const logins = makeSetupLogins({ cliPath: "/c", deployment: "/d", spawn: () => (child = fakeChild()), random: () => Buffer.alloc(16, 1), setTimer: (fn, ms) => (timers.push({ fn, ms }), { unref() {} }), clearTimer: () => {} });
  const a = logins.start({ person: "rob", connection: "claude" });
  const lines = [];
  child.stdin.on("data", (d) => lines.push(JSON.parse(String(d))));
  assert.deepEqual(logins.cancel({ person: "rob", id: a.id }), { ok: true });
  await tick();
  assert.deepEqual(lines, [{ cancel: true }]);
  assert.equal(logins.read({ person: "rob", id: a.id }).state, "running", "the child says how it ended");
  child.stdout.write(`${JSON.stringify({ t: "failed", code: "auth-unavailable" })}\n`); await tick();
  assert.deepEqual(logins.read({ person: "rob", id: a.id }).frames.at(-1), { t: "failed", code: "auth-login-cancelled" });
  // The new sign-in was stored just before the child heard it: that is what it says. And one that says nothing is ended after the grace.
  const late = logins.start({ person: "rob", connection: "claude" });
  logins.cancel({ person: "rob", id: late.id }); child.stdout.write(`${JSON.stringify({ t: "done", state: "connected" })}\n`); await tick();
  assert.equal(logins.read({ person: "rob", id: late.id }).state, "done");
  const mute = logins.start({ person: "rob", connection: "claude" });
  child.stdout.write(`${JSON.stringify({ t: "ask", kind: "text" })}\n`); await tick();
  logins.cancel({ person: "rob", id: mute.id });
  assert.deepEqual([logins.read({ person: "rob", id: mute.id }).ask, logins.answer({ person: "rob", id: mute.id, text: "x" }).status, child.killed], [null, 409, []]);
  timers.filter((t) => t.ms === 2000).at(-1).fn();
  assert.deepEqual([logins.read({ person: "rob", id: mute.id }).frames.at(-1), child.killed], [{ t: "failed", code: "auth-login-cancelled" }, ["SIGKILL"]]);
  const b = logins.start({ person: "rob", connection: "claude" });
  timers.filter((t) => t.ms === 10 * 60_000).at(-1).fn();
  assert.deepEqual(logins.read({ person: "rob", id: b.id }).frames.at(-1), { t: "failed", code: "auth-login-timeout" });
  assert.deepEqual(child.killed, ["SIGKILL"]);
  const c = logins.start({ person: "rob", connection: "claude" });
  child.stdout.write("x".repeat(70 * 1024));
  await tick();
  assert.deepEqual(logins.read({ person: "rob", id: c.id }).frames.at(-1), { t: "failed", code: "auth-login-output-too-long" });
  assert.equal(makeSetupLogins({}).start({ person: "rob", connection: "claude" }).status, 409, "no host setup, no sign-in");
  assert.equal(logins.start({ person: "rob", connection: "../etc" }).status, 400);
  assert.equal(setupLoginFrame({ t: "link", url: "http://auth.openai.com/" }), null);
  // Issue #1397: Google's sign-in page is a provider's link; a notice is its closed id alone, its words never the child's;
  // the terms' page is the notice's fixed link, never a link frame.
  assert.deepEqual(setupLoginFrame({ t: "link", url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=x" }), { t: "link", url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=x" });
  assert.equal(setupLoginFrame({ t: "link", url: "https://ai.google.dev/gemini-api/terms#unpaid-services" }), null);
  assert.deepEqual(setupLoginFrame({ t: "notice", id: "google-unpaid-services", text: "child text" }), { t: "notice", id: "google-unpaid-services" });
  assert.equal(setupLoginFrame({ t: "notice", id: "unreviewed" }), null);
  assert.equal(setupLoginFrame({ t: "notice", id: "__proto__" }), null);
  assert.deepEqual(setupLoginFrame({ t: "failed", code: "rm -rf" }), { t: "failed", code: "auth-unavailable" });
  assert.ok(SETUP_LOGIN_FRAMES_MAX >= 8);
});

test("a first sign-in of Set up that worked is told once, and no other is (#1762)", async () => {
  const told = [];
  for (const [ask, end] of [[{ provider: "anthropic" }, { t: "done", state: "connected" }], [{ provider: "anthropic" }, { t: "failed", code: "auth-login-timeout" }], [{ connection: "claude" }, { t: "done", state: "connected" }]]) {
    let child;
    const logins = makeSetupLogins({ cliPath: "/opt/pd/src/cli.mjs", deployment: "/srv/deploy", env: {}, spawn: () => (child = fakeChild()), setTimer: () => 1, clearTimer: () => {}, signedIn: (who) => told.push(who) });
    assert.ok(logins.start({ person: "rob", ...ask }).id);
    frame(child, end);
    await tick();
    child.emit("close", 0);
  }
  assert.deepEqual(told, [{ person: "rob" }]);
});
