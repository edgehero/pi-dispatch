import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { clearLeftLogin, hostLoginKey, hostLoginNowKey, loginFrameShape, loginSealKey, makeAuthOperations, makeHostLogins, parseLoginRecord } from "../src/host-auth.mjs";
import { hostSealOpener, loadHostSealKey, sealForHost } from "../src/host-seal.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { carriesSealed, enqueueHostRequest, hostRequestOf, hostRequestsQueueName } from "../src/host-requests.mjs";
import { HOST_LIMITS, HOST_REQUESTS_VERSION, hostInputOf, validHostResult } from "../src/setup-contract.mjs";
import { LOGIN_ASKS_MAX, LOGIN_ANSWER_MAX } from "../src/auth-login-frames.mjs";

// Issue #1293 (PR 6b, INT-HOST-REQUESTS): a subscription connection's sign-in, sign-out, usage and trial on the host that
// owns it, every dependency a fake: the CLI child, its clock, the auth service, the published record.

const instant = 1_800_000_000_000;
const SESSION = "f".repeat(32);
const valid = (op, phase, got) => validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got });

function childFake() {
	const c = new EventEmitter();
	c.pid = 4242;
	c.stdout = new EventEmitter();
	c.stdout.setEncoding = () => {};
	c.stdin = { lines: [], write(line) { this.lines.push(line); return true; }, on() {} };
	c.kill = (sig) => { c.killed = sig; };
	c.say = (frame) => c.stdout.emit("data", `${JSON.stringify(frame)}\n`);
	return c;
}

/** A session manager on fakes: its spawns, its published records, its timers and its group kills, all seen. */
function loginsWorld(over = {}) {
	const spawned = [];
	const published = [], store = new Map();
	const timers = [];
	const kills = [];
	const lines = [];
	let clock = instant;
	let n = 5;
	const logins = makeHostLogins({
		host: "mini2", cliPath: "/opt/pd/cli.mjs", cwd: "/srv/pd", env: { PI_WORKER_NAME: "mini2" }, execPath: "/usr/bin/node",
		spawn: (bin, args, opts) => { const child = childFake(); spawned.push({ bin, args, opts, child }); return child; },
		publish: async (key, value, ttlMs) => { store.set(key, value); if (key !== hostLoginNowKey("mini2")) published.push({ key, value, ttlMs, record: JSON.parse(value) }); },
		now: () => clock, random: () => Buffer.from(String(n++).repeat(32).slice(0, 32), "hex"),
		setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; }, clearTimer: (t) => { if (t) t.cleared = true; },
		platform: "linux", killGroup: (pid, sig) => kills.push([pid, sig]), log: (event, fields) => lines.push([event, fields]),
		...over,
	});
	return { logins, store, spawned, published, timers, kills, lines, tick: (ms) => { clock += ms; }, last: () => published.at(-1) };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("a frame read back holds to its shape: a provider's https link, a code, a question, how it ended; anything else is dropped", () => {
	assert.deepEqual(loginFrameShape({ t: "link", url: "https://auth.openai.com/oauth/authorize?x=1" }), { t: "link", url: "https://auth.openai.com/oauth/authorize?x=1" });
	for (const url of ["http://auth.openai.com/x", "https://evil.example/x", "javascript:alert(1)", `https://claude.ai/${"x".repeat(2100)}`]) assert.equal(loginFrameShape({ t: "link", url }), null, url);
	assert.deepEqual(loginFrameShape({ t: "code", code: "ABCD-1234" }), { t: "code", code: "ABCD-1234" });
	assert.equal(loginFrameShape({ t: "code", code: "abcd" }), null);
	assert.deepEqual(loginFrameShape({ t: "ask", kind: "text", hint: "callback-url" }), { t: "ask", kind: "text", hint: "callback-url" });
	assert.deepEqual(loginFrameShape({ t: "ask", kind: "text", hint: "<b>" }), { t: "ask", kind: "text", hint: "code" });
	assert.deepEqual(loginFrameShape({ t: "ask", kind: "select", options: [{ n: 1, label: "Pro" }, { n: 2, label: "bad\u0007" }] }), { t: "ask", kind: "select", options: [{ n: 1, label: "Pro" }] });
	assert.deepEqual(loginFrameShape({ t: "done", state: "connected" }), { t: "done", state: "connected" });
	assert.deepEqual(loginFrameShape({ t: "done", state: "owned" }), { t: "done", state: "unknown" });
	assert.deepEqual(loginFrameShape({ t: "failed", code: "Error: /home/x" }), { t: "failed", code: "auth-unavailable" });
	assert.equal(loginFrameShape({ t: "answer", answer: "x" }), null, "an answer is never a frame");
	// Issue #1397: Google's sign-in page is a provider's, a notice is its closed id alone, and the terms' origin is never a link.
	assert.deepEqual(loginFrameShape({ t: "link", url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=x" }), { t: "link", url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=x" });
	assert.equal(loginFrameShape({ t: "link", url: "https://ai.google.dev/gemini-api/terms#unpaid-services" }), null);
	assert.deepEqual(loginFrameShape({ t: "notice", id: "google-unpaid-services", text: "free text", url: "https://evil.example" }), { t: "notice", id: "google-unpaid-services" });
	for (const id of ["unreviewed", "__proto__", "constructor", 1, undefined]) assert.equal(loginFrameShape({ t: "notice", id }), null, String(id));
	assert.equal(loginFrameShape(["link"]), null);
	// The bounds the child keeps are the contract's.
	assert.equal(HOST_LIMITS.loginAsksMax, LOGIN_ASKS_MAX);
	assert.equal(HOST_LIMITS.loginAnswerMax, LOGIN_ANSWER_MAX);
	assert.equal(hostLoginKey("mini2", SESSION), `host:login:mini2:${SESSION}`);
	assert.equal(loginSealKey({ connection: "claude-work", session: SESSION, ask: 2 }), `claude-work/${"f".repeat(32)}/2`);
});

test("a sign-in session: the worker's own child, its frames published with a bounded TTL, one at a time per host, the answer written to the child and never published", async () => {
	const w = loginsWorld();
	const started = w.logins.start("claude-work");
	assert.match(started.session, /^[a-f0-9]{32}$/);
	assert.equal(w.spawned.length, 1);
	assert.deepEqual([w.spawned[0].bin, w.spawned[0].args], ["/usr/bin/node", ["/opt/pd/cli.mjs", "auth", "login", "claude-work", "--frames"]]);
	assert.deepEqual([w.spawned[0].opts.cwd, w.spawned[0].opts.stdio, w.spawned[0].opts.detached], ["/srv/pd", ["pipe", "pipe", "ignore"], true]);
	await flush();
	assert.equal(w.last().key, hostLoginKey("mini2", started.session));
	assert.equal(w.last().ttlMs, HOST_LIMITS.loginBoundMs + HOST_LIMITS.loginKeepMs, "the session's time left plus two minutes");
	assert.equal(w.last().record.state, "running");
	assert.deepEqual(w.logins.start("other").refusal, "login-busy", "one at a time per host");
	assert.equal(w.spawned.length, 1);
	const child = w.spawned[0].child;
	child.say({ t: "link", url: "https://claude.ai/oauth/authorize?code=true" });
	child.say({ t: "ask", kind: "text", hint: "code" });
	child.stdout.emit("data", "not json\n");
	await flush();
	const rec = parseLoginRecord(w.last().value, { host: "mini2", session: started.session });
	assert.deepEqual(rec.frames, [{ t: "link", url: "https://claude.ai/oauth/authorize?code=true" }]);
	// Issue #1397: a notice is a frame the record keeps, by its id alone.
	assert.deepEqual(parseLoginRecord(JSON.stringify({ ...JSON.parse(w.last().value), frames: [{ t: "notice", id: "google-unpaid-services" }, ...rec.frames] }), { host: "mini2", session: started.session }).frames, [{ t: "notice", id: "google-unpaid-services" }, ...rec.frames]);
	assert.equal(parseLoginRecord(JSON.stringify({ ...JSON.parse(w.last().value), frames: [{ t: "notice", id: "unreviewed" }] }), { host: "mini2", session: started.session }), null);
	assert.deepEqual(rec.ask, { n: 1, t: "ask", kind: "text", hint: "code" });
	assert.equal(parseLoginRecord(w.last().value, { host: "mini3", session: started.session }), null, "another host's record is none");
	assert.deepEqual(w.logins.openAsk(started.session), { op: "auth-login", connection: "claude-work", session: started.session, ask: 1, kind: "text" });
	// The answer: to the open question alone, one line on the child's stdin, never in a record.
	assert.equal(w.logins.answer(SESSION, 1, "abc").refusal, "login-gone");
	assert.equal(w.logins.answer(started.session, 2, "abc").refusal, "login-not-asking");
	assert.equal(w.logins.answer(started.session, 1, "a\u0000b").refusal, "invalid-value");
	assert.equal(w.logins.answer(started.session, 1, "  ").refusal, "invalid-value");
	assert.equal(w.logins.answer(started.session, 1, "x".repeat(HOST_LIMITS.loginAnswerMax + 1)).refusal, "invalid-value");
	assert.deepEqual(w.logins.answer(started.session, 1, "  code#state-canary  "), { ok: true });
	assert.deepEqual(child.stdin.lines, [`${JSON.stringify({ answer: "code#state-canary" })}\n`]);
	assert.equal(w.logins.answer(started.session, 1, "again").refusal, "login-not-asking", "a question is answered once");
	child.say({ t: "done", state: "connected" });
	await flush();
	const done = parseLoginRecord(w.last().value, { host: "mini2", session: started.session });
	assert.deepEqual([done.state, done.outcome, done.ask], ["done", { t: "done", state: "connected" }, null]);
	assert.equal(w.last().ttlMs, HOST_LIMITS.loginKeepMs, "an ended session's record is kept two minutes");
	assert.ok(w.published.every((p) => !p.value.includes("canary")), "no published record holds the answer");
	assert.ok(w.lines.every(([, f]) => !JSON.stringify(f).includes("canary")), "no log line either");
	assert.ok(w.timers.find((t) => t.ms === HOST_LIMITS.loginBoundMs).cleared, "the bound's timer goes with the session");
	// A child that wrote its last frame and does not exit is killed after the grace; one that closed is not.
	w.timers.find((t) => t.ms === 2000).fn();
	assert.deepEqual(w.kills, [[4242, "SIGKILL"]]);
	// Ended, so the next sign-in may start.
	assert.match(w.logins.start("claude-work").session, /^[a-f0-9]{32}$/);
});

test("a sign-in is killed at its bound, ends on a cancel, and fails on a child that dies; a new one may start after each", async () => {
	const w = loginsWorld();
	const a = w.logins.start("claude-work");
	const bound = w.timers.find((t) => t.ms === HOST_LIMITS.loginBoundMs);
	assert.equal(HOST_LIMITS.loginBoundMs, 300_000, "five minutes");
	bound.fn();
	await flush();
	assert.deepEqual(w.kills, [[4242, "SIGKILL"]], "killed, its whole group");
	assert.deepEqual(parseLoginRecord(w.last().value, { host: "mini2", session: a.session }).outcome, { t: "failed", code: "auth-login-timeout" });
	assert.equal(w.logins.busy(), false);
	const b = w.logins.start("claude-work");
	const child = w.spawned[1].child;
	assert.deepEqual(w.logins.cancel(SESSION), { refusal: "login-gone" });
	assert.deepEqual(w.logins.cancel(b.session), { ok: true });
	assert.deepEqual(w.logins.cancel(b.session), { ok: true }, "a second press is the same one");
	assert.deepEqual(child.stdin.lines, [`${JSON.stringify({ cancel: true })}\n`]);
	await flush();
	assert.equal(parseLoginRecord(w.last().value, { host: "mini2", session: b.session }).state, "running", "the child says how it ended");
	child.say({ t: "failed", code: "auth-callback-invalid" });
	await flush();
	assert.deepEqual(parseLoginRecord(w.last().value, { host: "mini2", session: b.session }).outcome, { t: "failed", code: "auth-login-cancelled" });
	assert.deepEqual(w.logins.cancel(b.session), { unchanged: true });
	// One that says nothing is ended here, and one whose sign-in was written just then is done: "cancelled" would be untrue of it.
	const silent = w.logins.start("claude-work");
	w.logins.cancel(silent.session);
	w.timers.filter((t) => t.ms === 2000).at(-1).fn();
	await flush();
	assert.deepEqual(parseLoginRecord(w.last().value, { host: "mini2", session: silent.session }).outcome, { t: "failed", code: "auth-login-cancelled" });
	assert.deepEqual(w.kills.at(-1), [4242, "SIGKILL"], "a cancelled child is killed after its grace");
	const late = w.logins.start("claude-work"), ends = { basis: "expected", from: 5, to: 9 };
	w.logins.cancel(late.session);
	w.spawned[3].child.say({ t: "done", state: "connected", ends: { ...ends, extra: 1 } });
	await flush();
	assert.deepEqual(parseLoginRecord(w.last().value, { host: "mini2", session: late.session }).outcome, { t: "done", state: "connected", ends });
	const c = w.logins.start("claude-work");
	w.spawned[4].child.emit("close", 1);
	await flush();
	assert.deepEqual(parseLoginRecord(w.last().value, { host: "mini2", session: c.session }).outcome, { t: "failed", code: "auth-unavailable" });
	// A child that keeps asking past the CLI's own bound is ended here too.
	const d = w.logins.start("claude-work");
	for (let i = 0; i <= HOST_LIMITS.loginAsksMax; i++) w.spawned[5].child.say({ t: "ask", kind: "text", hint: "code" });
	await flush();
	assert.deepEqual(parseLoginRecord(w.last().value, { host: "mini2", session: d.session }).outcome, { t: "failed", code: "auth-login-too-many-asks" });
	// A child that writes past 64 KiB is ended and killed: its output is frames, never a stream to keep.
	const e = w.logins.start("claude-work");
	w.spawned[6].child.stdout.emit("data", "x".repeat(64 * 1024 + 1));
	await flush();
	assert.deepEqual(parseLoginRecord(w.last().value, { host: "mini2", session: e.session }).outcome, { t: "failed", code: "auth-login-output-too-long" });
	assert.deepEqual(w.kills.at(-1), [4242, "SIGKILL"]);
	// A spawn that throws starts nothing and holds no slot.
	const bad = loginsWorld({ spawn: () => { throw new Error("EAGAIN"); } });
	assert.deepEqual(bad.logins.start("claude-work"), { refusal: "process-failed" });
	assert.equal(bad.logins.busy(), false);
	assert.deepEqual(w.logins.start("bad name"), { refusal: "invalid-request" });
});

/** The auth service's seams with one connection this host owns. */
function authFake(over = {}) {
	const calls = [];
	const row = { id: "claude-work", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini2", active: true, state: "connected", generation: 3, accountGroup: "g-1", ...over.row };
	return {
		calls,
		status: async () => (calls.push(["status"]), over.rows ?? [row, { id: "chatgpt-main", provider: "openai", adapter: "openai-chatgpt", ownerHost: "mini1", state: "other-host" }]),
		logout: async (id, opts) => (calls.push(["logout", id, typeof opts?.signal]), over.logout ? over.logout() : { id, state: "disconnected", remoteRevocationConfirmed: false }),
		usage: async (id) => (calls.push(["usage", id]), over.usage ?? { kind: "observation", quota: { observedAt: instant, state: "available", windows: [{ id: "five_hour", window: "five-hour", scope: "account", usedPercent: 41.6, resetAt: instant + 3_600_000, state: "available" }, { window: "seven-day", scope: "account", usedPercent: null, resetAt: null, state: "unknown", token: "sk-x" }] } }),
		quota: async () => (calls.push(["quota"]), over.quota ?? { version: 7, blockedUnknownReset: true, trialAvailable: false, windows: [{ state: "exhausted", resetAt: null }] }),
		grantTrial: async (r, version) => (calls.push(["grant", r.id, version]), over.grant ?? { ok: true }),
	};
}

function sealWorld() {
	const dir = fs.realpathSync(tempDir("host-auth-seal-"));
	const key = loadHostSealKey({ dir }).key;
	return { key, opener: hostSealOpener(key) };
}

test("auth-login start: planned on the host that owns the connection, its digest binding the command, the bound and the seal key; the apply starts the session once", async () => {
	const { opener } = sealWorld();
	const w = loginsWorld();
	const ops = makeHostOperations({ host: "mini2", auth: makeAuthOperations({ host: "mini2", auth: authFake(), logins: w.logins, seal: opener }) });
	const input = { connection: "claude-work", step: "start" };
	const plan = await ops.plan("auth-login", input);
	assert.equal(plan.state, "planned", JSON.stringify(plan));
	assert.deepEqual(plan.plan, { step: "start", connection: "claude-work", provider: "anthropic", state: "connected", boundSec: 300, busy: false });
	assert.equal(valid("auth-login", "plan", plan), true);
	assert.equal(w.spawned.length, 0, "a plan starts nothing");
	assert.deepEqual(await ops.apply("auth-login", input, "b".repeat(64)), { state: "refused", reason: "plan-stale" });
	assert.equal(w.spawned.length, 0);
	const applied = await ops.apply("auth-login", input, plan.digest);
	assert.equal(applied.state, "applied");
	assert.deepEqual(applied.effects, ["start-login"]);
	assert.match(applied.plan.session, /^[a-f0-9]{32}$/);
	assert.equal(valid("auth-login", "apply", applied), true);
	const busy = await ops.plan("auth-login", input);
	assert.deepEqual([busy.state, busy.reason, busy.plan.busy], ["refused", "login-busy", true]);
	assert.equal((await ops.apply("auth-login", input, plan.digest)).reason, "login-busy");
	assert.equal(w.spawned.length, 1, "one at a time");
	// Refusals before anything runs.
	const refuse = async (opts, connection = "claude-work") => (await makeAuthOperations({ host: "mini2", logins: loginsWorld().logins, seal: opener, ...opts }).plan("auth-login", { connection, step: "start" })).reason;
	assert.equal(await refuse({ auth: null }), "auth-unconfigured");
	assert.equal(await refuse({ auth: authFake() }, "nope"), "auth-connection-unknown");
	assert.equal(await refuse({ auth: authFake() }, "chatgpt-main"), "auth-other-host", "signed in only where its credentials live");
	assert.equal(await refuse({ auth: authFake(), seal: null }), "no-seal-key", "no answer could be opened");
	assert.equal(await refuse({ auth: { ...authFake(), status: async () => { throw new Error("EACCES /x"); } } }), "unavailable");
	assert.equal((await makeHostOperations({ host: "mini2" }).plan("auth-login", input)).reason, "unsupported");
	// The seal key is bound: a key rotated between the preview and the confirm is stale.
	const other = sealWorld().opener;
	const rotated = makeAuthOperations({ host: "mini2", auth: authFake(), logins: loginsWorld().logins, seal: other });
	assert.equal((await rotated.apply("auth-login", input, plan.digest)).reason, "plan-stale");
});

test("auth-login answer: sealed to this host for this request and question, opened and written to the child; another session's, an old stamp's, a plain one's refused, and the value is nowhere else", async () => {
	const { key, opener } = sealWorld();
	const w = loginsWorld();
	const lines = [];
	const ops = makeHostOperations({ host: "mini2", auth: makeAuthOperations({ host: "mini2", auth: authFake(), logins: w.logins, seal: opener, now: () => instant }) });
	const session = (await ops.apply("auth-login", { connection: "claude-work", step: "start" }, (await ops.plan("auth-login", { connection: "claude-work", step: "start" })).digest)).plan.session;
	const child = w.spawned[0].child;
	const ask = { connection: "claude-work", step: "answer", session, ask: 1 };
	assert.equal((await ops.plan("auth-login", ask)).reason, "login-not-asking", "nothing asked yet");
	child.say({ t: "ask", kind: "text", hint: "callback-url" });
	assert.equal((await ops.plan("auth-login", { ...ask, connection: "chatgpt-main" })).reason, "login-gone", "a session answers for its own connection alone");
	const plan = await ops.plan("auth-login", ask);
	assert.deepEqual(plan.plan, { step: "answer", connection: "claude-work", session, ask: 1, kind: "text" });
	assert.equal(valid("auth-login", "plan", plan), true);
	const PLAINTEXT = "http://localhost:1455/auth/callback?code=ac-canary-77&state=s";
	const id = "c".repeat(32);
	const seal = (over = {}) => sealForHost({ sealKey: key.sealKey, sealKeyId: key.keyId, binding: { id, host: "mini2", key: loginSealKey(ask), op: "auth-login", requestedAt: instant, ...over }, value: PLAINTEXT });
	const meta = { id, host: "mini2", requestedAt: instant };
	// A plain answer at the apply, and a sealed one at the plan, are no answer.
	assert.equal((await ops.apply("auth-login", ask, plan.digest, meta)).reason, "invalid-request");
	assert.equal(hostInputOf("auth-login", { ...ask, sealed: seal() }).sealed.keyId, key.keyId);
	// Sealed for another request, session, question, operation or stamp: seal-invalid, nothing written.
	for (const over of [{ id: "d".repeat(32) }, { key: loginSealKey({ ...ask, session: SESSION }) }, { key: loginSealKey({ ...ask, ask: 2 }) }, { op: "env-set" }, { requestedAt: instant + 1 }]) {
		assert.deepEqual(await ops.apply("auth-login", { ...ask, sealed: seal(over) }, plan.digest, meta), { state: "refused", reason: "seal-invalid" }, JSON.stringify(over));
	}
	// An old stamp is a copied request put back: expired, nothing opened.
	const old = { ...meta, requestedAt: instant - HOST_LIMITS.requestTtlMs - 1 };
	assert.deepEqual(await ops.apply("auth-login", { ...ask, sealed: seal({ requestedAt: old.requestedAt }) }, plan.digest, old), { state: "refused", reason: "expired" });
	const ahead = { ...meta, requestedAt: instant + HOST_LIMITS.aheadMs + 1 };
	assert.deepEqual(await ops.apply("auth-login", { ...ask, sealed: seal({ requestedAt: ahead.requestedAt }) }, plan.digest, ahead), { state: "refused", reason: "expired" });
	assert.deepEqual(child.stdin.lines, [], "nothing reached the child");
	// Another host's key: refused before it is tried.
	const stranger = sealWorld().key;
	assert.equal((await ops.apply("auth-login", { ...ask, sealed: sealForHost({ sealKey: stranger.sealKey, sealKeyId: stranger.keyId, binding: { ...meta, key: loginSealKey(ask), op: "auth-login" }, value: PLAINTEXT }) }, plan.digest, meta)).reason, "seal-invalid");
	const applied = await ops.apply("auth-login", { ...ask, sealed: seal() }, plan.digest, meta);
	assert.deepEqual(applied, { state: "applied", reason: "ready", effects: ["send-login-answer"] });
	assert.equal(valid("auth-login", "apply", applied), true);
	assert.deepEqual(child.stdin.lines, [`${JSON.stringify({ answer: PLAINTEXT })}\n`], "the positive control: the child got it");
	assert.ok(!JSON.stringify(applied).includes("canary") && w.published.every((p) => !p.value.includes("canary")) && !lines.join("").includes("canary"), "nowhere else");
	// Answered once: a second apply of the same plan meets no open question.
	assert.equal((await ops.apply("auth-login", { ...ask, sealed: seal() }, plan.digest, meta)).reason, "login-not-asking");
	// A cancel of the session, then of one that ended.
	const cancel = { connection: "claude-work", step: "cancel", session };
	const cplan = await ops.plan("auth-login", cancel);
	assert.deepEqual(cplan.plan, { step: "cancel", connection: "claude-work", session, running: true });
	assert.deepEqual(await ops.apply("auth-login", cancel, cplan.digest), { state: "applied", reason: "ready", effects: ["stop-login"] });
	w.spawned.at(-1).child.say({ t: "failed", code: "auth-login-cancelled" });
	assert.deepEqual((await ops.plan("auth-login", cancel)).state, "unchanged");
	assert.equal((await ops.plan("auth-login", { ...cancel, session: SESSION })).reason, "login-gone");
	assert.equal((await ops.plan("auth-login", { ...cancel, connection: "other" })).reason, "login-gone", "a session is its connection's");
});

test("a sign-in's answer travels sealed at its apply alone, and its job goes as it ends (#1293 PR 6b)", async () => {
	const sealed = { v: 1, keyId: "0123456789abcdef", epk: "A".repeat(43), nonce: "B".repeat(16), ct: "C".repeat(40) };
	const req = (n, phase, input) => ({ version: HOST_REQUESTS_VERSION, id: String(n).repeat(32), host: "mini2", by: "alice", op: "auth-login", phase, ...(phase === "apply" ? { expected: "e".repeat(64) } : {}), input });
	const ask = { connection: "claude-work", step: "answer", session: SESSION, ask: 1 };
	assert.deepEqual(hostRequestOf(req(1, "plan", ask)).request.input, ask);
	assert.equal(hostRequestOf(req(1, "plan", { ...ask, sealed })).refused, "invalid-request", "a plan never carries an answer");
	assert.equal(hostRequestOf(req(1, "apply", ask)).refused, "invalid-request", "an answer's apply carries it sealed");
	assert.equal(hostRequestOf(req(1, "apply", { connection: "claude-work", step: "start", sealed })).refused, "invalid-request", "a start carries none");
	for (const bad of [{ ...ask, ask: 0 }, { ...ask, ask: HOST_LIMITS.loginAsksMax + 1 }, { ...ask, session: "x" }, { ...ask, text: "plain" }, { connection: "claude-work", step: "exec" }, { connection: "a b", step: "start" }]) assert.equal(hostRequestOf(req(1, "plan", bad)).refused, "invalid-request", JSON.stringify(bad));
	assert.equal(carriesSealed(hostRequestOf(req(2, "apply", { ...ask, sealed })).request), true);
	assert.equal(carriesSealed(hostRequestOf(req(2, "apply", { connection: "claude-work", step: "start" })).request), false);
	const jobs = new Map();
	const values = new Map();
	const redis = { get: async (k) => values.get(k) ?? null, set: async (k, v, ...a) => { if (a.includes("NX") && values.has(k)) return null; values.set(k, v); return "OK"; }, eval: async () => 1 };
	const queue = { name: hostRequestsQueueName("mini2"), client: Promise.resolve(redis), getJob: async (id) => jobs.get(id) ?? null, add: async (name, data, opts) => { jobs.set(opts.jobId, { id: opts.jobId, data, opts }); } };
	assert.equal((await enqueueHostRequest(queue, req(3, "apply", { ...ask, sealed }), { now: () => instant })).state, "pending");
	assert.deepEqual([jobs.get("3".repeat(32)).opts.removeOnComplete, jobs.get("3".repeat(32)).opts.removeOnFail], [true, true], "its ciphertext goes when it ends");
	assert.equal((await enqueueHostRequest(queue, req(4, "plan", { connection: "claude-work", step: "start" }), { now: () => instant })).state, "pending");
	assert.notEqual(jobs.get("4".repeat(32)).opts.removeOnComplete, true);
});

test("auth-logout, auth-usage and auth-trial: request and response on the owner host, each its own plan bound by digest", async () => {
	const auth = authFake();
	const ops = makeHostOperations({ host: "mini2", auth: makeAuthOperations({ host: "mini2", auth }) });
	const c = { connection: "claude-work" };
	const out = await ops.plan("auth-logout", c);
	assert.deepEqual([out.state, out.plan], ["planned", { connection: "claude-work", provider: "anthropic", state: "connected" }]);
	assert.equal(valid("auth-logout", "plan", out), true);
	assert.equal((await ops.apply("auth-logout", c, "b".repeat(64))).reason, "plan-stale");
	assert.ok(!auth.calls.some(([k]) => k === "logout"), "a stale apply signs nothing out");
	const done = await ops.apply("auth-logout", c, out.digest);
	assert.deepEqual(done, { state: "applied", reason: "ready", effects: ["sign-out"], plan: { connection: "claude-work", provider: "anthropic", state: "disconnected", revoked: false } });
	assert.equal(valid("auth-logout", "apply", done), true);
	assert.deepEqual(auth.calls.find(([k]) => k === "logout"), ["logout", "claude-work", "object"], "bounded by its own signal");
	// A sign-in between the preview and the confirm moves the generation: stale.
	const moved = makeAuthOperations({ host: "mini2", auth: authFake({ row: { generation: 4 } }) });
	assert.equal((await moved.apply("auth-logout", c, out.digest)).reason, "plan-stale");
	assert.equal((await makeAuthOperations({ host: "mini2", auth: authFake({ row: { state: "disconnected" } }) }).plan("auth-logout", c)).state, "unchanged");
	const lost = makeAuthOperations({ host: "mini2", auth: authFake({ logout: () => { throw new Error("EIO"); } }) });
	assert.deepEqual(await lost.apply("auth-logout", c, out.digest), { state: "unknown", reason: "unavailable" }, "its write may have landed");
	assert.equal((await ops.plan("auth-logout", { connection: "chatgpt-main" })).reason, "auth-other-host");

	const usage = await ops.plan("auth-usage", c);
	assert.equal(usage.state, "planned");
	const read = await ops.apply("auth-usage", c, usage.digest);
	assert.deepEqual(read.plan.windows, [{ window: "five-hour", scope: "account", usedPercent: 42, resetAt: instant + 3_600_000, state: "available" }, { window: "seven-day", scope: "account", usedPercent: null, resetAt: null, state: "unknown" }], "closed words and whole percents; nothing else of a window");
	assert.deepEqual([read.state, read.effects, read.plan.quota, read.plan.observedAt], ["applied", ["read-usage"], "available", instant]);
	assert.equal(valid("auth-usage", "apply", read), true);
	const month = await makeAuthOperations({ host: "mini2", auth: authFake({ usage: { kind: "observation", quota: { observedAt: instant, state: "available", windows: [{ window: "monthly", scope: "account", usedPercent: 44, resetAt: null, state: "available" }] } } }) }).apply("auth-usage", c, usage.digest);
	assert.equal(month.plan.windows[0].window, "monthly", "a Google AI Ultra plan's month keeps its name (issue #1746)"); assert.equal(valid("auth-usage", "apply", month), true);
	assert.equal((await makeAuthOperations({ host: "mini2", auth: authFake({ usage: { kind: "unavailable", reason: "auth-usage-unsupported" } }) }).apply("auth-usage", c, usage.digest)).reason, "auth-usage-unsupported");
	assert.equal((await makeAuthOperations({ host: "mini2", auth: authFake({ usage: { kind: "unavailable", reason: "auth-refresh-too-early" } }) }).apply("auth-usage", c, usage.digest)).reason, "usage-unavailable", "a closed word, never the code it carried");

	const trial = await ops.plan("auth-trial", c);
	assert.deepEqual([trial.state, trial.plan], ["planned", { connection: "claude-work", provider: "anthropic", blocked: true, trialAvailable: false }]);
	const granted = await ops.apply("auth-trial", c, trial.digest);
	assert.deepEqual(granted, { state: "applied", reason: "ready", effects: ["grant-trial"], plan: { connection: "claude-work", provider: "anthropic", blocked: true, trialAvailable: true } });
	assert.deepEqual(auth.calls.find(([k]) => k === "grant"), ["grant", "claude-work", 7], "on the version read at the apply");
	assert.equal((await makeAuthOperations({ host: "mini2", auth: authFake({ quota: { version: 1, blockedUnknownReset: false, trialAvailable: false, windows: [] } }) }).plan("auth-trial", c)).reason, "trial-not-needed");
	assert.equal((await makeAuthOperations({ host: "mini2", auth: authFake({ quota: { version: 1, blockedUnknownReset: true, trialAvailable: true, windows: [] } }) }).plan("auth-trial", c)).reason, "trial-not-needed", "one waits already");
	assert.equal((await makeAuthOperations({ host: "mini2", auth: authFake({ row: { active: false } }) }).plan("auth-trial", c)).state, "planned", "issue #1605: work may run on a login that is no default");
	assert.equal((await makeAuthOperations({ host: "mini2", auth: authFake({ grant: { ok: false, reason: "subscription-stale-state" } }) }).apply("auth-trial", c, trial.digest)).reason, "plan-stale");
	for (const op of ["auth-logout", "auth-usage", "auth-trial"]) assert.equal((await makeHostOperations({ host: "mini2" }).plan(op, c)).reason, "unsupported");
});

test("a stopping worker starts no sign-in: close() ends the one running and refuses every start after it, a start still waiting on its plan included (security review of #1293 PR 6b)", async () => {
	const w = loginsWorld({ killGraceMs: 20 });
	const a = w.logins.start("claude-work");
	// Issue #1293 (PR 6c): asked the way Cancel asks first (a SIGTERM would end it at once), then killed past its grace.
	await w.logins.close();
	assert.deepEqual(w.spawned[0].child.stdin.lines, [`${JSON.stringify({ cancel: true })}\n`], "the cancel line first");
	assert.deepEqual(w.kills, [[4242, "SIGKILL"]], "the running child that did not end within its grace is killed");
	assert.equal(parseLoginRecord(w.published.at(-1).value, { host: "mini2", session: a.session }).state, "failed");
	assert.deepEqual(w.logins.start("claude-work"), { refusal: "worker-stopping" });
	assert.equal(w.spawned.length, 1, "nothing spawned after close");
	assert.equal(w.logins.busy(), false);
	// The race the review found: an apply whose plan was read before the closers ran, its start after them.
	const { opener } = sealWorld();
	const v = loginsWorld();
	const ops = makeHostOperations({ host: "mini2", auth: makeAuthOperations({ host: "mini2", auth: authFake(), logins: v.logins, seal: opener }) });
	const input = { connection: "claude-work", step: "start" };
	const plan = await ops.plan("auth-login", input);
	v.logins.close();
	assert.deepEqual(await ops.apply("auth-login", input, plan.digest), { state: "refused", reason: "worker-stopping" });
	assert.equal(v.spawned.length, 0);
	assert.equal(valid("auth-login", "apply", { state: "refused", reason: "worker-stopping" }), true, "a closed reason");
});

test("issue #1293 PR 6c: a stopping worker's sign-in child that ends on the cancel line is never killed, and the stop waits for it, bounded", async () => {
	const w = loginsWorld({ killGraceMs: 60_000 });
	w.logins.start("claude-work");
	const child = w.spawned[0].child;
	const write = child.stdin.write.bind(child.stdin);
	child.stdin.write = (line) => { write(line); setTimeout(() => child.emit("close", 0, null), 10); return true; };
	const t0 = Date.now();
	await w.logins.close();
	assert.deepEqual(w.kills, [], "it ended on its own: no SIGKILL");
	assert.ok(Date.now() - t0 < 5_000, "the stop ended with the child, not at the grace");
	assert.deepEqual(await w.logins.close(), undefined, "a second close has nothing to wait for");
	const idle = loginsWorld();
	assert.equal(await idle.logins.close(), undefined, "no session, nothing to wait for");
});

test("a usage window's reset time is one a Date can hold: past 8.64e15 ms it is no reset time, and the contract refuses one (security review of #1293 PR 6b)", async () => {
	const far = 9_000_000_000_000_000;
	const auth = authFake({ usage: { kind: "observation", quota: { observedAt: far, state: "available", windows: [{ window: "five-hour", scope: "account", usedPercent: 3, resetAt: far, state: "available" }, { window: "seven-day", scope: "account", usedPercent: 4, resetAt: 8_640_000_000_000_000, state: "available" }] } } });
	const ops = makeHostOperations({ host: "mini2", auth: makeAuthOperations({ host: "mini2", auth }) });
	const c = { connection: "claude-work" };
	const read = await ops.apply("auth-usage", c, (await ops.plan("auth-usage", c)).digest);
	assert.deepEqual(read.plan.windows.map((w) => w.resetAt), [null, 8_640_000_000_000_000]);
	assert.equal(read.plan.observedAt, null);
	assert.equal(valid("auth-usage", "apply", read), true);
	const forged = { ...read, plan: { ...read.plan, windows: [{ window: "five-hour", scope: "account", usedPercent: 3, resetAt: far, state: "available" }] } };
	assert.equal(valid("auth-usage", "apply", forged), false, "a reset time no Date holds is off the contract");
	assert.equal(valid("auth-usage", "apply", { ...read, plan: { ...read.plan, observedAt: far } }), false);
});

test("the worker after one that was killed takes back the box of its sign-in, and nothing that ended or that it starts itself (#1756)", async () => {
	const w = loginsWorld(), redis = { get: async (key) => w.store.get(key) ?? null, del: async (key) => w.store.delete(key) };
	const flush = () => new Promise((resolve) => setImmediate(resolve));
	const a = w.logins.start("claude-work");
	await flush();
	assert.ok(w.store.has(hostLoginKey("mini2", a.session)));
	await clearLeftLogin(redis, "mini1");
	assert.ok(w.store.has(hostLoginKey("mini2", a.session)), "another host's is not looked at");
	await clearLeftLogin(redis, "mini2");
	assert.equal(w.store.has(hostLoginKey("mini2", a.session)), false, "killed while it ran");
	const closing = w.logins.close();
	w.spawned[0].child.say({ t: "failed", code: "auth-login-cancelled" });
	w.spawned[0].child.emit("close", 2);
	await closing;
	await flush();
	const ended = w.store.get(hostLoginKey("mini2", a.session));
	await clearLeftLogin(redis, "mini2");
	assert.equal(JSON.parse(ended).state, "failed");
	assert.equal(w.store.get(hostLoginKey("mini2", a.session)), ended, "one that ended keeps its words");
	await clearLeftLogin({ get: async () => { throw new Error("away"); }, del: async () => assert.fail("nothing to delete") }, "mini2");
	await clearLeftLogin({ get: async () => "../x", del: async () => assert.fail("not a session") }, "mini2");
});
