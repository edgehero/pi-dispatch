import assert from "node:assert/strict";
import * as fs from "node:fs";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { addToken, invitedByOf, readTokensFile, rotateToken, revokeToken, endAllSessions } from "@edgehero/pi-dispatch/console-tokens";
import { estimateReserve } from "@edgehero/pi-dispatch/reserve-estimate";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeSetupActions, SETUP_ACTION_NAMES, SETUP_CHILD_NAMES, SETUP_SERVICES_KEEP_MS, isSetupKeyAction } from "../src/setup-actions.mjs";
import { setupFacts } from "../src/setup-view.mjs";
import { PROVIDER_KEY_NAMES } from "../src/provider-key-names.mjs";
import { apiKeyVariable } from "@edgehero/pi-dispatch/provider-key";
import { actionNamed, previewAction, confirmAction, cancelAction, readSetupExposure } from "../src/console/actions.mjs";
import { makeConfirmTickets } from "../src/console/confirm.mjs";
import { consumeLoginCode, forgetEndedInvitations, invitationMatches, loginCodesDir, mintLoginCode, pendingInvitations } from "../src/console/login-codes.mjs";
import { makeSessionStore } from "../src/console/sessions.mjs";
import { SETUP_OPERATIONS } from "@edgehero/pi-dispatch/setup-contract";
import { acquireSetupLock } from "@edgehero/pi-dispatch/setup-lock";

const T0 = Date.UTC(2026, 10, 1, 0, 0, 0);
const KEY = "setup-provider-private-canary-739c";
const keySlot = provider => apiKeyVariable(PROVIDER_KEY_NAMES[provider] ?? []);
const keyPlan = (provider, action = "setup-provider-key", extra = {}) => ({ digest: "d".repeat(64), component: "provider", host: "host1", account: "account", manager: "systemd", effects: ["write-provider-key"], provider, key: keySlot(provider), mode: action === "setup-provider-key-replace" ? "replace" : "add", aliases: Object.keys(PROVIDER_KEY_NAMES).filter(name => keySlot(name) === keySlot(provider)).sort(), source: action === "setup-provider-key-replace" ? "deployment-env" : "none", ...extra });
function delayedPlanner() {
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const seen = new Promise(resolve => { started = resolve; });
  const calls = [];
  return { calls, started: seen, release, broker: { async preview(action, input, { signal } = {}) {
    const call = { action, input: structuredClone(input), signal };
    calls.push(call);
    started(call);
    await gate;
    return { state: "planned", plan: keyPlan(input.provider, action) };
  } } };
}
function fixture(t, options = {}) {
  let at = T0, sweep;
  const now = () => at;
  const dir = tempDir("pd-setup-actions-");
  const path = join(dir, "tokens.json");
  const operator = addToken({ path, name: "operator", role: "operator", now });
  delete operator.token;
  const readTokens = () => readTokensFile({ path });
  const sessions = makeSessionStore({ now });
  const { id } = sessions.create({ name: "operator", role: "operator", tokenHash: operator.entry.sha256, generation: 0 });
  const session = sessions.peek(id, readTokens().file);
  const calls = [];
  const broker = {
    async preview(action, input) { calls.push(["plan", action, input]); return { state: "planned", plan: isSetupKeyAction(action) ? keyPlan(input.provider, action) : { digest: "d".repeat(64), component: "worker", host: "host1", account: "account", manager: "systemd", effects: [action === "setup-worker-stop" ? "stop-worker" : "start-worker"] } }; },
    async apply(action, entry) { calls.push(["apply", action, structuredClone(entry)]); if (isSetupKeyAction(action)) fs.writeFileSync(join(dir, ".env"), `${entry.input.key}=${entry.input.value}\n`, { mode: 0o600 }); return { state: "applied", reason: "ready" }; },
    ...options.broker,
  };
  const service = makeSetupActions({ broker, enabled: true, deployment: dir, tokensPath: path, provider: "anthropic", sessions, readTokens, now, readPausedClose: async () => ["1 sandbox waits there for an answer."], interval: fn => { sweep = fn; return { unref() {} }; }, clearIntervalFn() {}, readExposure: async () => ({ complete: true, at: now(), lines: ["No queued jobs; zero cron triggers. Future arrivals remain possible."], identity: "known" }), ...options, broker });
  t.after(() => service.close());
  const audit = [], flash = [];
  const deps = { now, fs, tickets: makeConfirmTickets({ now }), sessions: { setFlash: (_id, change) => flash.push(structuredClone(change)) }, actionDeps: { setup: service }, audit: { append(row) { if (deps.failAudit) throw Object.assign(new Error("full"), { code: "ENOSPC" }); audit.push(structuredClone(row)); return { seq: audit.length }; } }, log() {} };
  function ctx(body, as = session) { return { body, session: as, deps, route: { path: "/api/act/setup-test" }, actor: () => ({ name: as.name, role: as.role, session: null }), record: row => audit.push(row), json: (status, body) => ({ status, body }) }; }
  return { service, now, path, dir, calls, session, sessions, readTokens, deps, audit, flash, advance: ms => { at += ms; }, tick: () => sweep(), ctx,
    preview: (name, body = {}, as = session) => previewAction(ctx(isSetupKeyAction(name) && !Object.hasOwn(body, "provider") ? { provider: typeof options.provider === "function" ? options.provider() : options.provider ?? "anthropic", ...body } : body, as), actionNamed(name)),
    confirm: (name, ticket, as = session) => confirmAction(ctx({ ticket }, as), actionNamed(name)),
  };
}

test("setup registrations and policy cover every worker operation plus the three private viewer operations", () => {
  // Issue #1293 (PR 4): the child's two .env operations are no Set up action: a host's settings actions reach them.
  const envOps = ["setup-env-set", "setup-env-unset"];
  assert.deepEqual(SETUP_ACTION_NAMES, [...SETUP_OPERATIONS.filter((name) => !envOps.includes(name)), "setup-viewer-add", "setup-viewer-withdraw", "setup-viewer-revoke"]);
  assert.deepEqual(SETUP_CHILD_NAMES, [...SETUP_ACTION_NAMES, ...envOps]);
  for (const name of SETUP_ACTION_NAMES) assert.equal(actionNamed(name).agent.mode, "person", name);
  for (const name of envOps) assert.equal(actionNamed(name), null, `${name} is no console action of its own`);
});

test("confirmed API key reaches only its host writer; ordinary tickets, previews, flash and audit hold neither value nor input digest", async t => {
  const f = fixture(t);
  const p = await f.preview("setup-provider-key", { value: KEY });
  assert.equal(p.status, 200);
  assert.equal(p.body.expiresAt, T0 + 60_000);
  assert.equal(f.service.privateSize(), 1);
  assert.equal(fs.existsSync(join(f.dir, ".env")), false, "preview never writes");
  assert.doesNotMatch(JSON.stringify(p), new RegExp(KEY));
  assert.ok(!JSON.stringify(p).includes("d".repeat(64)), "private expected input digest is not response metadata");
  const result = await f.confirm("setup-provider-key", p.body.ticket);
  assert.equal(result.status, 200);
  assert.equal(fs.readFileSync(join(f.dir, ".env"), "utf8"), `ANTHROPIC_API_KEY=${KEY}\n`);
  assert.equal(f.calls.filter(row => row[0] === "apply").length, 1);
  assert.equal(f.service.privateSize(), 0);
  assert.ok(!JSON.stringify([result, f.audit, f.flash]).includes(KEY));
  assert.equal((await f.confirm("setup-provider-key", p.body.ticket)).status, 409, "replay has no second effect");
});

test("redeeming a key drops the parent's submitted value before a delayed host apply returns", async t => {
  let input, entered, release;
  const started = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const f = fixture(t, { broker: { async apply(_action, entry) {
    input = entry.input;
    assert.equal(input.value, KEY, "the transport receives the confirmed value before the parent drops it");
    entered();
    await gate;
    return { state: "applied", reason: "ready" };
  } } });
  t.after(release);
  const preview = await f.preview("setup-provider-key", { provider: "deepseek", value: KEY });
  assert.equal(preview.status, 200);
  const pending = f.confirm("setup-provider-key", preview.body.ticket);
  try {
    await started;
    assert.equal(input.value, undefined, "waiting on the child must not retain the plaintext in its parent input object");
    assert.equal(input.provider, "deepseek");
    assert.equal(input.key, "DEEPSEEK_API_KEY");
    assert.equal(f.service.privateSize(), 0, "redemption releases the private ticket before the child finishes");
    assert.doesNotMatch(JSON.stringify([f.audit, f.flash]), new RegExp(KEY));
  } finally { release(); }
  assert.equal((await pending).status, 200);
});

test("audit failure, cancellation, wrong-session redemption and proactive expiry all dispose the private key without applying", async t => {
  for (const mode of ["audit", "cancel", "foreign", "expiry", "revocation", "role", "shutdown"]) {
    const f = fixture(t);
    const p = await f.preview("setup-provider-key", { value: KEY });
    assert.equal(p.status, 200);
    if (mode === "audit") { f.deps.failAudit = true; assert.equal((await f.confirm("setup-provider-key", p.body.ticket)).status, 500); }
    if (mode === "cancel") assert.equal(cancelAction(f.ctx({ ticket: p.body.ticket }), actionNamed("setup-provider-key")).status, 200);
    if (mode === "foreign") assert.equal((await f.confirm("setup-provider-key", p.body.ticket, { ...f.session, id: "different" })).status, 409);
    if (mode === "expiry") { f.advance(60_000); f.tick(); }
    if (mode === "revocation") { endAllSessions({ path: f.path }); f.tick(); }
    if (mode === "role") { const file = f.readTokens().file; file.tokens[0].role = "viewer"; fs.writeFileSync(f.path, JSON.stringify(file)); f.tick(); }
    if (mode === "shutdown") f.service.close();
    assert.equal(f.service.privateSize(), 0, mode);
    assert.equal(f.calls.filter(row => row[0] === "apply").length, 0, mode);
    assert.equal(fs.existsSync(join(f.dir, ".env")), false, mode);
  }
});

test("key preview capacity never evicts another pending key, and unsupported input never reaches the host planner", async t => {
  const f = fixture(t, { maxPrivate: 1 });
  const first = await f.preview("setup-provider-key", { value: KEY });
  assert.equal(first.status, 200);
  assert.equal((await f.preview("setup-provider-key", { value: "another" })).status, 409);
  assert.equal(f.service.privateSize(), 1);
  for (const value of ["", "a b", "a\nsecret", "$(id)", "x".repeat(4097)]) assert.equal((await f.preview("setup-provider-key", { value })).status, 400);
  assert.equal(f.calls.filter(row => row[0] === "plan").length, 1, "capacity and malformed values refuse before another child is dispatched");
  assert.equal((await f.confirm("setup-provider-key", first.body.ticket)).status, 200, "the first preview survives capacity refusal");
});

test("a planning key already consumes the shared Add/Replace session and process limits before another child can start", async t => {
  const delayed = delayedPlanner();
  t.after(delayed.release);
  const f = fixture(t, { maxPrivate: 1, broker: delayed.broker });
  const body = { provider: "openai", value: KEY };
  const pending = previewAction(f.ctx(body), actionNamed("setup-provider-key"));
  const child = await delayed.started;
  assert.deepEqual(child.input, { provider: "openai" }, "the metadata planner never receives entered credentials");
  assert.equal(body.value, undefined, "the HTTP input no longer retains the value while planning");
  assert.equal(f.service.privateSize(), 1, "bounded private state begins at input receipt, not planner completion");
  assert.equal((await f.preview("setup-provider-key-replace", { provider: "deepseek", value: "second-private-value" })).status, 409);
  const file = f.readTokens().file;
  const second = f.sessions.create({ name: "operator", role: "operator", tokenHash: file.tokens[0].sha256, generation: file.generation });
  const otherSession = f.sessions.peek(second.id, file);
  assert.equal((await f.preview("setup-provider-key", { provider: "deepseek", value: "another-session-private-value" }, otherSession)).status, 429);
  assert.equal(delayed.calls.length, 1, "neither cross-action nor cross-session capacity refusal invokes the broker");
  delayed.release();
  const preview = await pending;
  assert.equal(preview.status, 200);
  assert.equal(f.service.privateSize(), 1, "a refused concurrent request cannot dispose the original entry");
  assert.equal((await f.confirm("setup-provider-key", preview.body.ticket)).status, 200);
  assert.equal(fs.readFileSync(join(f.dir, ".env"), "utf8"), `OPENAI_API_KEY=${KEY}\n`);
  assert.doesNotMatch(JSON.stringify([preview, f.audit, f.flash]), new RegExp(KEY));
});

test("planning time consumes the original private lifetime and never grants a fresh minute when the planner returns", async t => {
  const delayed = delayedPlanner();
  t.after(delayed.release);
  const f = fixture(t, { broker: delayed.broker });
  const pending = f.preview("setup-provider-key-replace", { provider: "deepseek", value: KEY });
  await delayed.started;
  f.advance(45_000);
  delayed.release();
  const preview = await pending;
  assert.equal(preview.status, 200);
  assert.equal(preview.body.expiresAt, T0 + 60_000, "expiresAt stays bound to first receipt");
  assert.match(preview.body.html, /data-expires="15000"/, "the displayed countdown uses only the remaining lifetime");
  f.advance(15_000);
  f.tick();
  assert.equal(f.service.privateSize(), 0);
  assert.equal((await f.confirm("setup-provider-key-replace", preview.body.ticket)).status, 409);
  assert.equal(f.calls.filter(call => call[0] === "apply").length, 0);
});

test("expiry, ended sessions, revocation, role loss and shutdown abort a planning key and cannot resurrect it from a late reply", async t => {
  for (const mode of ["expiry", "session-end", "generation", "revoke", "role", "shutdown"]) {
    const delayed = delayedPlanner();
    t.after(delayed.release);
    const f = fixture(t, { broker: delayed.broker });
    const body = { provider: "openrouter", value: KEY };
    const pending = previewAction(f.ctx(body), actionNamed("setup-provider-key"));
    const child = await delayed.started;
    assert.ok(child.signal instanceof AbortSignal, mode);
    assert.equal(child.signal.aborted, false, mode);
    assert.equal(body.value, undefined, mode);
    if (mode === "expiry") { f.advance(60_000); f.tick(); }
    if (mode === "session-end") f.service.endSession(f.session.id);
    if (mode === "generation") { endAllSessions({ path: f.path }); f.tick(); }
    if (mode === "revoke") { revokeToken({ path: f.path, name: "operator" }); f.tick(); }
    if (mode === "role") { const file = f.readTokens().file; file.tokens[0].role = "viewer"; fs.writeFileSync(f.path, JSON.stringify(file)); f.tick(); }
    if (mode === "shutdown") f.service.close();
    assert.equal(child.signal.aborted, true, mode);
    assert.equal(f.service.privateSize(), 0, mode);
    delayed.release();
    const refused = await pending;
    assert.ok(refused.status >= 400, mode);
    assert.equal(refused.body.ticket, undefined, mode);
    assert.equal(f.service.privateSize(), 0, mode);
    assert.equal(f.calls.filter(call => call[0] === "apply").length, 0, mode);
    assert.equal(fs.existsSync(join(f.dir, ".env")), false, mode);
    assert.doesNotMatch(JSON.stringify([refused, f.audit, f.flash, f.service.state("operator", {})]), new RegExp(KEY), mode);
  }
});

test("a disconnected preview response aborts and disposes its planning key before a late planner reply", async t => {
  const delayed = delayedPlanner();
  t.after(delayed.release);
  const f = fixture(t, { broker: delayed.broker });
  const res = Object.assign(new EventEmitter(), { writableFinished: false, destroyed: false });
  const ctx = { ...f.ctx({ provider: "openai", value: KEY }), res };
  const pending = previewAction(ctx, actionNamed("setup-provider-key"));
  const child = await delayed.started;
  assert.equal(f.service.privateSize(), 1);
  res.destroyed = true;
  res.emit("close");
  assert.equal(child.signal.aborted, true, "response disconnect reaches the running metadata child");
  assert.equal(f.service.privateSize(), 0, "disconnected input is disposed without waiting for its planner");
  delayed.release();
  const response = await pending;
  assert.equal(response?.body?.ticket, undefined, "a late plan cannot create an undelivered private ticket");
  assert.equal(f.service.privateSize(), 0);
  assert.equal(f.calls.filter(call => call[0] === "apply").length, 0);
  assert.doesNotMatch(JSON.stringify([response, f.audit, f.flash]), new RegExp(KEY));
});

test("a completed preview response removes its close hook and keeps only the delivered single-use key ticket", async t => {
  const delayed = delayedPlanner();
  t.after(delayed.release);
  const f = fixture(t, { broker: delayed.broker });
  const res = Object.assign(new EventEmitter(), { writableFinished: false, destroyed: false });
  const ctx = { ...f.ctx({ provider: "deepseek", value: KEY }), res, json(status, body) {
    res.writableFinished = true;
    res.emit("finish");
    return { status, body };
  } };
  const pending = previewAction(ctx, actionNamed("setup-provider-key"));
  await delayed.started;
  delayed.release();
  const response = await pending;
  assert.equal(response.status, 200);
  assert.equal(res.listenerCount("close"), 0, "delivered responses retain no abandoned-preview listener");
  res.destroyed = true;
  res.emit("close");
  assert.equal(f.service.privateSize(), 1, "ordinary connection close after finish does not cancel a delivered ticket");
  assert.equal((await f.confirm("setup-provider-key", response.body.ticket)).status, 200);
  assert.equal(fs.readFileSync(join(f.dir, ".env"), "utf8"), `DEEPSEEK_API_KEY=${KEY}\n`);
  assert.equal(f.service.privateSize(), 0);
});

test("a failed, refused, unchanged or mismatched key plan releases its early reservation instead of blocking a later preview", async t => {
  for (const result of ["throw", "refused", "unchanged", "mismatch"]) {
    let attempt = 0;
    const f = fixture(t, { maxPrivate: 1, broker: { async preview(action, input) {
      if (++attempt === 1) {
        if (result === "throw") throw Object.assign(new Error("planner unavailable"), { code: "EPIPE" });
        if (result === "refused") return { state: "refused", reason: "provider-shadowed" };
        if (result === "unchanged") return { state: "unchanged", reason: "ready" };
        return { state: "planned", plan: keyPlan("anthropic", action) };
      }
      return { state: "planned", plan: keyPlan(input.provider, action) };
    } } });
    const first = await f.preview("setup-provider-key", { provider: "openai", value: KEY });
    assert.equal(first.body.ticket, undefined, result);
    assert.equal(f.service.privateSize(), 0, result);
    const next = await f.preview("setup-provider-key-replace", { provider: "deepseek", value: "next-private-value" });
    assert.equal(next.status, 200, result);
    assert.equal(f.service.privateSize(), 1, result);
    assert.equal(f.calls.filter(call => call[0] === "apply").length, 0, result);
    assert.doesNotMatch(JSON.stringify([first, next, f.audit, f.flash]), new RegExp(`${KEY}|next-private-value`), result);
  }
});

test("viewers and agents cannot preview a setup action or read its private dependencies", async t => {
  const f = fixture(t);
  for (const role of ["viewer", "agent"]) for (const name of SETUP_ACTION_NAMES) {
    const res = await f.preview(name, {}, { ...f.session, role });
    assert.equal(res.status, 403, `${role} ${name}`);
  }
  assert.deepEqual(f.calls, []);
  assert.equal(f.service.privateSize(), 0);
  for (const role of ["viewer", "agent"]) {
    const view = f.service.state(role, {});
    assert.deepEqual(view.actions, []);
    assert.equal(view.providerKey, null);
    assert.ok(!JSON.stringify(view).includes("account"));
  }
});

test("viewer invitation is private, bound to its exact incarnation/generation, consumed once, and Undo cannot revoke a replacement", async t => {
  const f = fixture(t);
  const p = await f.preview("setup-viewer-add", { name: "observer" });
  assert.equal(p.status, 200);
  assert.equal(f.readTokens().file.tokens.length, 1);
  const result = await f.confirm("setup-viewer-add", p.body.ticket);
  assert.equal(result.status, 200);
  assert.match(result.body.invitation.href, /^\/login\/code#[A-Za-z0-9_-]{43}&invite=1$/);
  const code = result.body.invitation.href.split("#")[1].split("&")[0];
  assert.ok(!JSON.stringify([f.audit, f.flash, f.service.state("operator", {})]).includes(code));
  const taken = consumeLoginCode({ dir: loginCodesDir(f.path), code, now: f.now });
  const file = f.readTokens().file;
  const viewer = file.tokens.find(row => row.name === "observer");
  assert.equal(invitationMatches(taken.binding, viewer, file), true);
  assert.ok(consumeLoginCode({ dir: loginCodesDir(f.path), code, now: f.now }).refusal);
  for (const replacement of [{ ...viewer, role: "operator" }, { ...viewer, sha256: "a".repeat(64) }, { ...viewer, createdAt: new Date(T0 + 1).toISOString() }]) assert.equal(invitationMatches(taken.binding, replacement, file), false);
  assert.equal(invitationMatches(taken.binding, viewer, { ...file, generation: 1 }), false);
  const undo = await f.preview("setup-viewer-revoke", { name: "observer" });
  assert.equal(undo.status, 200);
  rotateToken({ path: f.path, name: "observer", now: f.now });
  assert.equal((await f.confirm("setup-viewer-revoke", undo.body.ticket)).status, 409);
  assert.equal(f.readTokens().file.tokens.some(row => row.name === "observer"), true);
});

// Issue #1734: an invitation is a link for a day that somebody else opens, so it can be taken back, made again and ended.
const invite = async (f, name = "observer") => {
  const p = await f.preview("setup-viewer-add", { name });
  const done = await f.confirm("setup-viewer-add", p.body.ticket);
  return { p, done, code: done.body.invitation?.href.split("#")[1].split("&")[0] };
};
const waits = (f) => pendingInvitations({ dir: loginCodesDir(f.path), now: f.now, file: f.readTokens().file });
const names = (f) => f.readTokens().file.tokens.map((row) => row.name);

test("an invitation says who invites, shows on Access while nobody used it, and one taken back lets nobody in and leaves no entry", async t => {
  const f = fixture(t);
  const { code, done } = await invite(f);
  assert.equal(done.body.invitation.expiresAt, f.now() + 24 * 3600000);
  const by = waits(f)[0].by;
  assert.equal(typeof by, "string");
  assert.deepEqual(waits(f), [{ name: "observer", by, expiresAt: f.now() + 24 * 3600000 }]);
  assert.equal(invitedByOf(f.readTokens().file, "observer"), by);
  const back = await f.preview("setup-viewer-withdraw", { name: "observer" });
  assert.equal(back.status, 200);
  assert.equal((await f.confirm("setup-viewer-withdraw", back.body.ticket)).status, 200);
  assert.deepEqual(waits(f), []);
  assert.ok(consumeLoginCode({ dir: loginCodesDir(f.path), code, now: f.now }).refusal);
  assert.ok(!names(f).includes("observer"), "nobody ever came in by it, so its entry goes too");
  assert.equal((await f.preview("setup-viewer-withdraw", { name: "observer" })).status, 409);
});

test("somebody who came in between the preview and the confirm keeps their access: Take it back says so, and Revoke ends it", async t => {
  const f = fixture(t);
  const { code } = await invite(f);
  const back = await f.preview("setup-viewer-withdraw", { name: "observer" });
  assert.equal(consumeLoginCode({ dir: loginCodesDir(f.path), code, now: f.now }).name, "observer");
  const late = await f.confirm("setup-viewer-withdraw", back.body.ticket);
  assert.equal(late.status, 409);
  assert.match(late.body.error, /came in a moment ago/);
  assert.ok(names(f).includes("observer"));
  const end = await f.preview("setup-viewer-revoke", { name: "observer" });
  assert.equal((await f.confirm("setup-viewer-revoke", end.body.ticket)).status, 200);
  assert.ok(!names(f).includes("observer"));
});

test("a viewer who is known is invited again with the same entry; the older link stops, and taking the new one back keeps the entry", async t => {
  const f = fixture(t);
  const first = await invite(f);
  assert.equal(consumeLoginCode({ dir: loginCodesDir(f.path), code: first.code, now: f.now }).name, "observer");
  const entry = f.readTokens().file.tokens.find((row) => row.name === "observer");
  const second = await invite(f), third = await invite(f);
  assert.notEqual(second.code, third.code);
  assert.deepEqual(f.readTokens().file.tokens.find((row) => row.name === "observer"), entry);
  assert.ok(consumeLoginCode({ dir: loginCodesDir(f.path), code: second.code, now: f.now }).refusal, "one link at a time");
  assert.equal(waits(f).length, 1);
  const back = await f.preview("setup-viewer-withdraw", { name: "observer" });
  assert.equal((await f.confirm("setup-viewer-withdraw", back.body.ticket)).status, 200);
  assert.ok(names(f).includes("observer"), "they were in before, so Take it back ends the link alone");
});

test("one who never came in leaves no entry behind, also where an earlier invitation ended unused; one who did keeps theirs", async t => {
  const f = fixture(t), day = 24 * 3600000;
  // The operator signs in anew each day: their own session is over by then.
  let me = f.session;
  const nextDay = () => {
    f.advance(day + 3600000);
    const file = f.readTokens().file, own = file.tokens.find((row) => row.name === "operator");
    me = f.sessions.peek(f.sessions.create({ name: "operator", role: "operator", tokenHash: own.sha256, generation: file.generation ?? 0 }).id, file);
  };
  const invited = async () => { const p = await f.preview("setup-viewer-add", { name: "observer" }, me); const done = await f.confirm("setup-viewer-add", p.body.ticket, me); assert.equal(done.status, 200, JSON.stringify(done.body)); return done.body.invitation.href.split("#")[1].split("&")[0]; };
  const takeBack = async () => { const back = await f.preview("setup-viewer-withdraw", { name: "observer" }, me); const done = await f.confirm("setup-viewer-withdraw", back.body.ticket, me); assert.equal(done.status, 200, JSON.stringify([back.body, done.body])); };
  const first = await invited();
  nextDay();
  assert.deepEqual(waits(f), [], "it ended");
  assert.ok(consumeLoginCode({ dir: loginCodesDir(f.path), code: first, now: f.now }).refusal);
  // A link for somebody else cleans up what is over, and not what the first one still says.
  mintLoginCode({ dir: loginCodesDir(f.path), name: "operator", now: f.now });
  await invited();
  await takeBack();
  assert.ok(!names(f).includes("observer"));
  await invited();
  nextDay();
  const used = await invited();
  assert.equal(consumeLoginCode({ dir: loginCodesDir(f.path), code: used, now: f.now }).name, "observer");
  await invited();
  await takeBack();
  assert.ok(names(f).includes("observer"), "they came in by the second one");
  // Somebody whose first link ended came in by a link that the host made: a later one that is taken back leaves them in.
  await invited();
  nextDay();
  const all = () => fs.readdirSync(loginCodesDir(f.path)).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(fs.readFileSync(join(loginCodesDir(f.path), n), "utf8")));
  revokeToken({ path: f.path, name: "observer", identity: { ...(({ sha256, createdAt }) => ({ sha256, createdAt }))(f.readTokens().file.tokens.find((row) => row.name === "observer")), role: "viewer" } });
  await invited();
  nextDay();
  mintLoginCode({ dir: loginCodesDir(f.path), name: "operator", now: f.now });
  assert.deepEqual(all().filter((one) => one.name === "observer").map((one) => [one.made, Object.hasOwn(one, "by")]), [[true, false]], "what ended says no more who invited them");
  forgetEndedInvitations({ dir: loginCodesDir(f.path), name: "observer", now: f.now });
  assert.deepEqual(all().filter((one) => one.name === "observer"), []);
  await invited();
  forgetEndedInvitations({ dir: loginCodesDir(f.path), name: "observer", now: f.now });
  assert.equal(waits(f).length, 1, "a link that still works stays");
  await takeBack();
  assert.ok(names(f).includes("observer"));
  await invited();
  f.advance(31 * day);
  mintLoginCode({ dir: loginCodesDir(f.path), name: "operator", now: f.now });
  assert.equal(fs.readdirSync(loginCodesDir(f.path)).filter((n) => n.endsWith(".json")).length, 1, "nothing stays for ever");
});

test("a link that could not be taken away is said to work still, and Revoke ends it", { skip: process.geteuid?.() === 0 && "root may remove any file" }, async t => {
  const f = fixture(t), dir = loginCodesDir(f.path);
  const { code } = await invite(f);
  const back = await f.preview("setup-viewer-withdraw", { name: "observer" });
  fs.chmodSync(dir, 0o500);
  const got = await f.confirm("setup-viewer-withdraw", back.body.ticket);
  fs.chmodSync(dir, 0o700);
  assert.deepEqual([got.status, /could not be taken back, so its link may still work\. Revoke observer instead/.test(got.body.error)], [409, true], got.body.error);
  assert.ok(names(f).includes("observer"));
  const end = await f.preview("setup-viewer-revoke", { name: "observer" });
  assert.equal((await f.confirm("setup-viewer-revoke", end.body.ticket)).status, 200);
  assert.ok(consumeLoginCode({ dir, code, now: f.now }).refusal || !names(f).includes("observer"));
});

test("no link is made for an entry that changed after the preview", async t => {
  const f = fixture(t), known = () => f.readTokens().file.tokens.find((row) => row.name === "observer");
  const { code } = await invite(f);
  assert.equal(consumeLoginCode({ dir: loginCodesDir(f.path), code, now: f.now }).name, "observer");
  const p = await f.preview("setup-viewer-add", { name: "observer" });
  const { sha256, createdAt } = known();
  revokeToken({ path: f.path, name: "observer", identity: { sha256, createdAt, role: "viewer" } });
  addToken({ path: f.path, name: "observer", role: "viewer", now: f.now });
  assert.notEqual(known().sha256, sha256);
  const got = await f.confirm("setup-viewer-add", p.body.ticket);
  assert.equal(got.status, 409);
  assert.match(got.body.error, /changed after the preview, so no link was made|entry or tokens file changed/);
  assert.deepEqual(waits(f), []);
});

test("a revoke ends the link too, and an operator's or an agent's token is never ended or invited from the browser", async t => {
  const f = fixture(t);
  const { code } = await invite(f);
  const end = await f.preview("setup-viewer-revoke", { name: "observer" });
  assert.equal((await f.confirm("setup-viewer-revoke", end.body.ticket)).status, 200);
  assert.deepEqual(pendingInvitations({ dir: loginCodesDir(f.path), now: f.now }), []);
  assert.ok(consumeLoginCode({ dir: loginCodesDir(f.path), code, now: f.now }).refusal);
  addToken({ path: f.path, name: "robot", role: "agent", now: f.now });
  for (const name of ["robot", names(f)[0]]) for (const action of ["setup-viewer-add", "setup-viewer-withdraw", "setup-viewer-revoke"]) assert.equal((await f.preview(action, { name })).status, 409, `${action} ${name}`);
});

test("failed code mint reports its retained viewer entry and recovery rather than hiding the token-file mutation", async t => {
  const f = fixture(t, { mintCode: () => ({ refusal: "unavailable" }) });
  const p = await f.preview("setup-viewer-add", { name: "observer" });
  const result = await f.confirm("setup-viewer-add", p.body.ticket);
  assert.equal(result.status, 409);
  assert.match(result.body.error, /was saved.*no invitation.*token revoke --name observer/);
  assert.doesNotMatch(result.body.html, /Nothing was changed/);
  assert.equal(f.readTokens().file.tokens.some(row => row.name === "observer"), true);
  assert.equal(f.audit.at(-1).outcome, "failed");
});

test("viewer creation refuses stale input and request role escalation before changing the file", async t => {
  const f = fixture(t);
  assert.equal((await f.preview("setup-viewer-add", { name: "observer", role: "operator" })).status, 400);
  const p = await f.preview("setup-viewer-add", { name: "observer" });
  addToken({ path: f.path, name: "another", role: "viewer", now: f.now });
  assert.equal((await f.confirm("setup-viewer-add", p.body.ticket)).status, 409);
  assert.equal(f.readTokens().file.tokens.some(row => row.name === "observer"), false);
});

test("worker start refuses incomplete or changed exposure, waits for real heartbeat, and stop preview acknowledges arrivals/interruption", async t => {
  let exposure = { complete: false };
  const f = fixture(t, { readExposure: async () => exposure });
  assert.equal((await f.preview("setup-worker-start")).status, 409);
  exposure = { complete: true, at: T0, lines: ["One queued manual job; two cron triggers."], identity: "first" };
  const p = await f.preview("setup-worker-start");
  assert.equal(p.status, 200);
  exposure = { ...exposure, identity: "new-arrival" };
  assert.equal((await f.confirm("setup-worker-start", p.body.ticket)).status, 409);
  assert.equal(f.calls.filter(row => row[0] === "apply").length, 0);
  const second = await f.preview("setup-worker-start");
  assert.equal((await f.confirm("setup-worker-start", second.body.ticket)).status, 200);
  assert.equal(f.service.state("operator", { hostBudgets: [] }).progress[0].state, "starting");
  assert.equal(f.service.state("operator", { hostBudgets: [{ name: "other", ttlAgeMs: 1 }] }).progress[0].state, "starting");
  const beforeStart = { hostsReadAt: T0 - 1, hostBudgets: [{ name: "host1", ttlAgeMs: 1 }] };
  assert.equal(f.service.state("operator", beforeStart).progress[0].state, "starting", "a pre-start beat is not readiness for this start");
  f.advance(2);
  assert.equal(f.service.state("operator", beforeStart).progress[0].state, "starting", "rendering a cached pre-start observation later cannot make it fresh");
  for (const snapshot of [
    { hostBudgets: [{ name: "host1", ttlAgeMs: 0 }] },
    { hostsReadAt: f.now() + 1, hostBudgets: [{ name: "host1", ttlAgeMs: 0 }] },
    { hostsReadAt: f.now(), hostBudgets: [{ name: "host1", ttlAgeMs: 5 }] },
    { hostsReadAt: f.now(), hostBudgets: [{ name: "host1", staleMs: 0 }] },
    { hostsReadAt: f.now(), queue: { fleetDegraded: "unreadable" }, hostBudgets: [{ name: "host1", ttlAgeMs: 0 }] },
  ]) assert.equal(f.service.state("operator", snapshot).progress[0].state, "starting", JSON.stringify(snapshot));
  assert.equal(f.service.state("operator", { hostsReadAt: f.now(), hostBudgets: [{ name: "host1", ttlAgeMs: 1 }] }).progress[0].state, "applied");
  const stop = await f.preview("setup-worker-stop");
  assert.match(stop.body.summary.join(" "), /SIGTERM.*interrupt.*admitted after.*cannot undo/);
});

test("readiness timeout, partial host outcomes and grant loss are never represented as successful readiness", async t => {
  const f = fixture(t);
  const p = await f.preview("setup-worker-start");
  await f.confirm("setup-worker-start", p.body.ticket);
  f.advance(90_000);
  assert.equal(f.service.state("operator", {}).progress[0].state, "timeout");
  const broken = fixture(t, { broker: { apply: async () => ({ state: "unknown", reason: "readback-unavailable" }) } });
  const x = await broken.preview("setup-worker-stop");
  const result = await broken.confirm("setup-worker-stop", x.body.ticket);
  assert.equal(result.status, 409);
  assert.doesNotMatch(result.body.html, /Nothing was changed/);
  assert.equal(broken.audit.at(-1).outcome, "failed");
});

test("complete exposure uses real trigger validation and reserve estimates; partial queues and unreadable job data refuse", async () => {
  const dir = tempDir("pd-setup-exposure-");
  const path = join(dir, "triggers.json");
  fs.writeFileSync(path, JSON.stringify({ triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 2 * * *" }, run: { kind: "local", flow: "tidy", folder: "/repo", task: "Tidy the repository", maxCostUsd: "2" } }] }));
  let snapshot = { queue: {}, queueCounts: [{ name: "pi-jobs", counts: { waiting: 1, paused: 0, delayed: 0, active: 0 } }], waiting: { rows: [{ jobId: "local-job", queue: "pi-jobs" }], scheduled: [], truncated: false } };
  const a = { fleet: { snapshot: async opts => { assert.equal(opts.switchQueues, true); assert.equal(opts.waiting, true); assert.equal(opts.freshWaiting, true); return snapshot; } }, paths: { triggersPath: path }, env: {}, rm: { estimateReserve }, readJobsData: async () => new Map([["local-job", { maxCostUsd: "3" }]]) };
  const ctx = { a, fs, now: () => T0 };
  const got = await readSetupExposure(ctx);
  assert.equal(got.complete, true);
  assert.match(got.lines.join(" "), /\$3\.00.*\$2\.00/);
  assert.match(got.lines.join(" "), /local-job.*nightly/);
  const whole = snapshot;
  snapshot = { ...snapshot, waiting: { ...snapshot.waiting, rows: [...snapshot.waiting.rows, { jobId: "local-job", queue: "pi-jobs@other" }] } };
  assert.equal((await readSetupExposure(ctx)).complete, false, "queue data keyed only by ID cannot safely price duplicate IDs across queues");
  snapshot = { ...whole, switchIncomplete: "unreadable" };
  assert.equal((await readSetupExposure(ctx)).complete, false);
  // Issue #1053: a queue whose read Valkey answered with an error is in no row, so the read is not whole either.
  snapshot = { ...whole, queueErrors: {} };
  assert.equal((await readSetupExposure(ctx)).complete, true, "an empty map is a whole read");
  snapshot = { ...whole, queueErrors: { "pi-jobs@hostb": "WRONGTYPE" } };
  assert.equal((await readSetupExposure(ctx)).complete, false);
  snapshot = { ...snapshot, switchIncomplete: null };
  a.readJobsData = async () => new Map();
  assert.equal((await readSetupExposure(ctx)).complete, false);
});

test("revocation aborts an in-flight child without inventing rollback, and concurrent confirms never submit a second operation", async t => {
  let pendingSignal, release;
  const f = fixture(t, { broker: { apply: async (_action, _entry, { signal }) => { pendingSignal = signal; return new Promise(resolve => { release = resolve; signal.addEventListener("abort", () => resolve({ state: "unknown", reason: "readback-unavailable" }), { once: true }); }); } } });
  const first = await f.preview("setup-worker-stop");
  const second = await f.preview("setup-doctor");
  const confirming = f.confirm("setup-worker-stop", first.body.ticket);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(pendingSignal);
  const refused = await f.confirm("setup-doctor", second.body.ticket);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Another setup operation/);
  endAllSessions({ path: f.path });
  f.tick();
  assert.equal(pendingSignal.aborted, true);
  const result = await confirming;
  assert.equal(result.status, 409);
  assert.doesNotMatch(result.body.html, /Nothing was changed/);
  release({ state: "applied", reason: "ready" });
});

test("unsupported runtime operations are refused even by an operator before any local observation", async t => {
  const f = fixture(t, { operations: SETUP_ACTION_NAMES.filter(name => name !== "setup-egress-start") });
  assert.equal(f.service.state("operator", {}).actions.includes("setup-egress-start"), false);
  assert.equal((await f.preview("setup-egress-start")).status, 403);
  assert.deepEqual(f.calls, []);
});

test("canonical key slots follow the worker's pinned provider key selector, including non-API suffix names", async t => {
  for (const [provider, key] of [["huggingface", "HF_TOKEN"]]) {
    const f = fixture(t, { provider, broker: { async preview() { return { state: "planned", plan: keyPlan(provider) }; }, async apply(_action, entry) { assert.deepEqual(entry.input, { provider, key, value: KEY }); return { state: "applied", reason: "ready" }; } } });
    assert.equal(f.service.state("operator", {}).providerKey, key);
    assert.ok(f.service.state("operator", {}).actions.includes("setup-provider-key"));
    const p = await f.preview("setup-provider-key", { value: KEY });
    assert.equal(p.status, 200);
    assert.match(p.body.summary.join(" "), new RegExp(key));
    assert.equal((await f.confirm("setup-provider-key", p.body.ticket)).status, 200);
  }
});

test("readiness uses the configured worker heartbeat name rather than the physical host label", async t => {
  const f = fixture(t, { broker: { async preview() { return { state: "planned", plan: { digest: "a".repeat(64), component: "worker", host: "physical-host", workerName: "configured-worker", account: "account", manager: "systemd", effects: ["start-worker"] } }; } } });
  const p = await f.preview("setup-worker-start");
  assert.equal((await f.confirm("setup-worker-start", p.body.ticket)).status, 200);
  f.advance(20);
  assert.equal(f.service.state("operator", { hostsReadAt: f.now(), hostBudgets: [{ name: "physical-host", ttlAgeMs: 1 }] }).progress[0].state, "starting");
  assert.equal(f.service.state("operator", { hostsReadAt: f.now(), hostBudgets: [{ name: "configured-worker", ttlAgeMs: 1 }] }).progress[0].state, "applied");
});

test("a host-held deployment setup lock prevents viewer token and invitation writes, and release permits a fresh confirmation", async t => {
  const f = fixture(t);
  const before = fs.readFileSync(f.path, "utf8");
  const planned = await f.preview("setup-viewer-add", { name: "observer" });
  const lock = acquireSetupLock(f.dir);
  assert.equal(lock.refusal, undefined);
  try {
    const blocked = await f.confirm("setup-viewer-add", planned.body.ticket);
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.error, /deployment lock/);
    assert.equal(fs.readFileSync(f.path, "utf8"), before);
    assert.equal(fs.existsSync(loginCodesDir(f.path)), false);
    assert.equal(f.service.privateSize(), 0, "the blocked confirmation is still single-use and private state is disposed");
    assert.equal(f.audit.at(-1).outcome, "failed");
  } finally { lock.release(); }
  const next = await f.preview("setup-viewer-add", { name: "observer" });
  assert.equal((await f.confirm("setup-viewer-add", next.body.ticket)).status, 200);
  assert.ok(f.readTokens().file.tokens.some(entry => entry.name === "observer" && entry.role === "viewer"));
});

test("provider configuration changes refresh the default hint while each key preview binds its explicit provider", async t => {
  let provider = "anthropic";
  const f = fixture(t, { provider: () => provider, broker: {
    async preview(action, input) { assert.deepEqual(input, { provider: "openai" }); return { state: "planned", plan: keyPlan(input.provider) }; },
    async apply(_action, entry) { assert.deepEqual(entry.input, { provider: "openai", key: "OPENAI_API_KEY", value: KEY }); return { state: "applied", reason: "ready" }; },
  } });
  assert.equal(f.service.state("operator", {}).providerKey, "ANTHROPIC_API_KEY");
  provider = "openai";
  assert.equal(f.service.state("operator", {}).providerKey, "OPENAI_API_KEY");
  const p = await f.preview("setup-provider-key", { value: KEY });
  assert.equal(p.status, 200);
  assert.match(p.body.summary.join(" "), /Add OPENAI_API_KEY for openai/);
  provider = "deepseek";
  assert.equal((await f.confirm("setup-provider-key", p.body.ticket)).status, 200);
  for (provider of ["unsupported-provider", "constructor", "__proto__"]) {
    assert.equal(f.service.state("operator", {}).providerKey, null);
    assert.equal(f.service.state("operator", {}).actions.includes("setup-provider-key"), true, "an unsupported default must not hide management for other providers");
  }
});

test("an additional provider stays selected through default changes and key values never enter public metadata", async t => {
  let provider = "anthropic";
  const f = fixture(t, { provider: () => provider });
  const p = await f.preview("setup-provider-key", { provider: "openrouter", value: KEY });
  assert.equal(p.status, 200);
  assert.match(p.body.summary.join(" "), /Add OPENROUTER_API_KEY for openrouter/);
  assert.match(p.body.summary.join(" "), /Default provider, models, roles, routing, allowlists and budgets stay unchanged/);
  provider = "deepseek";
  assert.equal((await f.confirm("setup-provider-key", p.body.ticket)).status, 200);
  const applied = f.calls.find(call => call[0] === "apply");
  assert.deepEqual(applied[2].input, { provider: "openrouter", key: "OPENROUTER_API_KEY", value: KEY });
  assert.doesNotMatch(JSON.stringify([p, f.audit, f.flash, f.service.state("operator", {})]), new RegExp(KEY));
  assert.doesNotMatch(JSON.stringify(p.body), /"(?:digest|aliases|setupRef|value)":/);
});

test("Replace has a danger confirmation and names the shared slot without retaining the old key", async t => {
  const f = fixture(t);
  const old = "old-private-key-must-not-be-returned";
  fs.writeFileSync(join(f.dir, ".env"), `MOONSHOT_API_KEY=${old}\n`, { mode: 0o600 });
  const p = await f.preview("setup-provider-key-replace", { provider: "moonshotai-cn", value: KEY });
  assert.equal(p.status, 200);
  assert.equal(p.body.danger, true);
  assert.equal(p.body.confirmLabel, "Replace key");
  assert.match(p.body.summary.join(" "), /moonshotai, moonshotai-cn/);
  assert.match(p.body.summary.join(" "), /not retained for Undo/);
  assert.doesNotMatch(JSON.stringify(p), new RegExp(`${KEY}|${old}`));
  assert.equal((await f.confirm("setup-provider-key-replace", p.body.ticket)).status, 200);
  assert.equal(f.calls.find(call => call[0] === "apply")[2].input.provider, "moonshotai-cn");
  assert.doesNotMatch(JSON.stringify([f.audit, f.flash]), new RegExp(`${KEY}|${old}`));
});

test("Add and Replace share one private key slot per session, including cross-action redemption", async t => {
  const f = fixture(t);
  const p = await f.preview("setup-provider-key", { provider: "openai", value: KEY });
  assert.equal((await f.preview("setup-provider-key-replace", { provider: "anthropic", value: "replacement" })).status, 409);
  assert.equal((await f.confirm("setup-provider-key-replace", p.body.ticket)).status, 409);
  assert.equal((await f.confirm("setup-provider-key", p.body.ticket)).status, 409);
  assert.equal(f.calls.filter(call => call[0] === "apply").length, 0);
  const next = await f.preview("setup-provider-key-replace", { provider: "anthropic", value: "replacement" });
  assert.equal(next.status, 200, "a failed redemption disposes the previous private input");
});

test("a private plan cannot swap provider, mode, canonical slot, shared aliases or source", async t => {
  for (const change of [{ provider: "anthropic", key: "ANTHROPIC_API_KEY" }, { mode: "replace" }, { key: "OPENAI_AUTH_TOKEN" }, { aliases: ["openai", "anthropic"] }, { source: "browser-token" }, { source: "deployment-env" }]) {
    const f = fixture(t, { broker: { async preview() { return { state: "planned", plan: keyPlan("openai", "setup-provider-key", change) }; } } });
    const p = await f.preview("setup-provider-key", { provider: "openai", value: KEY });
    assert.equal(p.status, 409, JSON.stringify(change));
    assert.equal(f.calls.length, 0);
    assert.doesNotMatch(JSON.stringify(p), new RegExp(KEY));
  }
});

test("key management requires an explicit eligible provider even when the current default is valid", async t => {
  const f = fixture(t);
  for (const action of ["setup-provider-key", "setup-provider-key-replace"]) {
    for (const provider of [undefined, null, "amazon-bedrock", "github-copilot", "google-ai-ultra", "google-vertex", "openai-codex", "constructor", "__proto__"]) {
      const p = await previewAction(f.ctx({ provider, value: KEY }), actionNamed(action));
      assert.equal(p.status, 400, `${action} ${provider}`);
    }
    const missing = await previewAction(f.ctx({ value: KEY }), actionNamed(action));
    assert.equal(missing.status, 400, `${action}: no default-provider inference`);
  }
  assert.equal(f.calls.length, 0, "unsupported inputs never reach the private host broker");
});

test("pi API-key fallback source switching is explicit and does not request a queue scan", async t => {
  const f = fixture(t, { readExposure: () => { throw new Error("key management must not require queue access"); }, broker: { async preview() { return { state: "planned", plan: keyPlan("openai", "setup-provider-key", { source: "pi-api-key" }) }; } } });
  const p = await f.preview("setup-provider-key", { provider: "openai", value: KEY });
  assert.equal(p.status, 200);
  assert.match(p.body.summary.join(" "), /Use the deployment key.*pi API-key fallback/);
  assert.match(p.body.summary.join(" "), /pi credential file is not changed/);
  assert.equal(p.body.danger, false);
});

test("issue #1125: an Add beside the shared Qwen Token Plan variable says which key future jobs use and that the shared one stays", async t => {
  const shared = { source: "fallback-key", fallbackKey: "QWEN_TOKEN_PLAN_API_KEY" };
  const said = async (provider, extra) => {
    const f = fixture(t, { broker: { async preview() { return { state: "planned", plan: keyPlan(provider, "setup-provider-key", extra) }; } } });
    return f.preview("setup-provider-key", { provider, value: KEY });
  };
  const team = await said("qwen-token-plan", shared);
  assert.equal(team.status, 200);
  assert.ok(team.body.summary.includes("Future qwen-token-plan jobs use QWEN_TOKEN_PLAN_TEAM_API_KEY instead of QWEN_TOKEN_PLAN_API_KEY, which pi reads only while QWEN_TOKEN_PLAN_TEAM_API_KEY is unset. The write leaves QWEN_TOKEN_PLAN_API_KEY in place, since pi can still read it for qwen-token-plan-individual."), team.body.summary.join("\n"));
  assert.equal(team.body.summary.some(line => /pi API-key fallback/.test(line)), false, "no pi login is named beside the shared variable");
  const cn = await said("qwen-token-plan-individual-cn", { source: "fallback-key", fallbackKey: "QWEN_TOKEN_PLAN_CN_API_KEY" });
  assert.ok(cn.body.summary.includes("Future qwen-token-plan-individual-cn jobs use QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY instead of QWEN_TOKEN_PLAN_CN_API_KEY, which pi reads only while QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY is unset. The write leaves QWEN_TOKEN_PLAN_CN_API_KEY in place, since pi can still read it for qwen-token-plan-cn."), cn.body.summary.join("\n"));
  const plain = await said("qwen-token-plan", {});
  assert.equal(plain.status, 200);
  assert.equal(plain.body.summary.some(line => line.startsWith("Future ")), false, "a plan that names no fallback says nothing of one");
  // A plan the console cannot square with its own copy of pi's order is refused, never worded.
  for (const [label, extra] of [["no name", { source: "fallback-key" }], ["a name with another source", { source: "none", fallbackKey: "QWEN_TOKEN_PLAN_API_KEY" }], ["another region's variable", { source: "fallback-key", fallbackKey: "QWEN_TOKEN_PLAN_CN_API_KEY" }], ["the key itself", { source: "fallback-key", fallbackKey: "QWEN_TOKEN_PLAN_TEAM_API_KEY" }]]) {
    const refused = await said("qwen-token-plan", extra);
    assert.notEqual(refused.status, 200, label);
    assert.match(JSON.stringify(refused.body), /could not be verified/, label);
  }
});

test("Replace private input expires, cancels and refuses foreign sessions without effects or leaked values", async t => {
  for (const mode of ["expiry", "cancel", "foreign", "audit", "revoke"]) {
    const f = fixture(t);
    const action = "setup-provider-key-replace";
    const p = await f.preview(action, { provider: "deepseek", value: KEY });
    assert.equal(p.status, 200, mode);
    if (mode === "expiry") f.advance(60_001);
    if (mode === "cancel") assert.equal(cancelAction(f.ctx({ ticket: p.body.ticket }), actionNamed(action)).status, 200);
    if (mode === "audit") f.deps.failAudit = true;
    if (mode === "revoke") revokeToken({ path: f.path, name: "operator" });
    const result = await f.confirm(action, p.body.ticket, mode === "foreign" ? { ...f.session, id: "foreign" } : f.session);
    assert.ok(result.status >= 400, mode);
    assert.equal(f.calls.filter(call => call[0] === "apply").length, 0, mode);
    assert.doesNotMatch(JSON.stringify([result, f.audit, f.flash]), new RegExp(KEY));
  }
});

test("a timed-out worker start can recover from later fresh evidence without dispatching another mutation", async t => {
  const f = fixture(t);
  const p = await f.preview("setup-worker-start");
  await f.confirm("setup-worker-start", p.body.ticket);
  f.advance(90_000);
  assert.equal(f.service.state("operator", {}).progress[0].state, "timeout");
  f.advance(10);
  const recovered = f.service.state("operator", { hostsReadAt: f.now(), hostBudgets: [{ name: "host1", ttlAgeMs: 1 }] }).progress[0];
  assert.equal(recovered.state, "applied");
  assert.equal(recovered.stage, "complete");
  assert.equal(recovered.reason, undefined);
  assert.equal(f.calls.filter(row => row[0] === "apply").length, 1);
});

test("viewer invitation expiry is bound to the actual mint time even when the filesystem write advances the clock", async t => {
  let f;
  f = fixture(t, { mintCode: opts => { const minted = mintLoginCode(opts); f.advance(1000); return minted; } });
  const p = await f.preview("setup-viewer-add", { name: "observer" });
  const result = await f.confirm("setup-viewer-add", p.body.ticket);
  assert.equal(result.status, 200);
  assert.equal(result.body.invitation.expiresAt, T0 + 24 * 3600000);
  const record = JSON.parse(fs.readFileSync(join(loginCodesDir(f.path), fs.readdirSync(loginCodesDir(f.path))[0]), "utf8"));
  assert.equal(Date.parse(record.expiresAt), result.body.invitation.expiresAt);
});

test("changed deployment exposure configuration refuses with console recovery rather than blaming Valkey", async t => {
  let exposure = { complete: false, reason: "configuration-drift" };
  const f = fixture(t, { readExposure: async () => exposure });
  const refused = await f.preview("setup-worker-start");
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Review the shell\/deployment overrides and restart the console/);
  assert.doesNotMatch(refused.body.error, /check Valkey/);
  exposure = { complete: true, at: T0, lines: ["Current exposure read completely."], identity: "known" };
  const planned = await f.preview("setup-worker-start");
  exposure = { complete: false, reason: "configuration-drift" };
  const changed = await f.confirm("setup-worker-start", planned.body.ticket);
  assert.equal(changed.status, 409);
  assert.match(changed.body.error, /restart the console/);
  assert.match(changed.body.error, /Nothing was started/);
  assert.equal(f.calls.filter(row => row[0] === "apply").length, 0);
});

test("a replaced or retargeted deployment cannot reuse an existing viewer/key preview even with identical token bytes", async t => {
  for (const mode of ["replace-directory", "retarget-symlink", "alias-same-inode", "unsafe-mode"]) {
    const f = fixture(t);
    const key = await f.preview("setup-provider-key", { value: KEY });
    const viewer = await f.preview("setup-viewer-add", { name: "observer" });
    assert.equal(key.status, 200);
    assert.equal(viewer.status, 200);
    const bytes = fs.readFileSync(f.path, "utf8");
    const parking = tempDir("pd-setup-incarnation-");
    if (mode === "unsafe-mode") fs.chmodSync(f.dir, 0o777);
    else {
      const original = join(parking, "original");
      fs.renameSync(f.dir, original);
      if (mode === "alias-same-inode") fs.symlinkSync(original, f.dir, "dir");
      else {
        const replacement = mode === "retarget-symlink" ? join(parking, "replacement") : f.dir;
        fs.mkdirSync(replacement, { mode: 0o700 });
        fs.writeFileSync(join(replacement, "tokens.json"), bytes, { mode: 0o600 });
        if (mode === "retarget-symlink") fs.symlinkSync(replacement, f.dir, "dir");
      }
    }
    assert.equal((await f.confirm("setup-viewer-add", viewer.body.ticket)).status, 409, mode);
    assert.equal(f.service.privateSize(), 0, "loss of deployment authority disposes all pending private payloads");
    assert.equal((await f.confirm("setup-provider-key", key.body.ticket)).status, 409, mode);
    assert.equal(f.calls.filter(row => row[0] === "apply").length, 0, mode);
    assert.equal(fs.readFileSync(f.path, "utf8"), bytes, mode);
    assert.equal(fs.existsSync(loginCodesDir(f.path)), false, mode);
    assert.equal(f.service.state("operator", {}).enabled, false, mode);
    assert.equal((await f.preview("setup-viewer-add", { name: "later" })).status, 403, mode);
    if (mode === "unsafe-mode") fs.chmodSync(f.dir, 0o700);
  }
});

test("viewer apply rechecks the captured deployment incarnation after acquiring its shared lock", async t => {
  let moveOnLock = false, f;
  const parking = tempDir("pd-setup-lock-incarnation-");
  const io = { ...fs, writeFileSync(path, ...args) {
    const result = fs.writeFileSync(path, ...args);
    if (moveOnLock && String(path).endsWith("/.pi-dispatch-setup.lock")) {
      moveOnLock = false;
      const tokens = fs.readFileSync(f.path, "utf8");
      fs.renameSync(f.dir, join(parking, "original"));
      fs.mkdirSync(f.dir, { mode: 0o700 });
      fs.writeFileSync(f.path, tokens, { mode: 0o600 });
    }
    return result;
  } };
  f = fixture(t, { fs: io });
  const before = fs.readFileSync(f.path, "utf8");
  const p = await f.preview("setup-viewer-add", { name: "observer" });
  moveOnLock = true;
  const result = await f.confirm("setup-viewer-add", p.body.ticket);
  assert.equal(result.status, 409);
  assert.equal(fs.readFileSync(f.path, "utf8"), before);
  assert.equal(fs.existsSync(loginCodesDir(f.path)), false);
  assert.equal(f.service.privateSize(), 0);
});

test("a viewer name an entry of a role this console does not know holds is taken, and that entry is no viewer to undo (issue #761)", async t => {
  const f = fixture(t);
  const raw = JSON.parse(fs.readFileSync(f.path, "utf8"));
  const kept = { name: "observer", role: "auditor", sha256: "c".repeat(64), createdAt: "2026-10-02T00:00:00.000Z" };
  raw.tokens.push(kept);
  fs.writeFileSync(f.path, JSON.stringify(raw), { mode: 0o600 });
  const before = fs.readFileSync(f.path, "utf8");
  const p = await f.preview("setup-viewer-add", { name: "observer" });
  assert.equal(p.status, 409);
  assert.match(p.body.error, /has a token here that is no viewer/);
  // A kept entry is no viewer, so the browser neither revokes it nor takes an invitation of it back.
  for (const action of ["setup-viewer-revoke", "setup-viewer-withdraw"]) assert.equal((await f.preview(action, { name: "observer" })).status, 409, action);
  assert.equal(fs.readFileSync(f.path, "utf8"), before, "nothing was written");
  assert.deepEqual(f.readTokens().file.carry.kept, [kept]);
});

test("granted alone answers whether host setup is on here, for the pages that send a person to /setup (issue #849)", (t) => {
  const on = fixture(t);
  assert.equal(on.service.granted(), true);
  const off = fixture(t, { enabled: false });
  assert.equal(off.service.granted(), false);
  on.service.close();
  assert.equal(on.service.granted(), false, "a closed service is no grant");
});

test("a stop and a restart of the worker on Set up say which sandboxes that wait they close, and a start does not", async t => {
  const f = fixture(t);
  for (const [name, says] of [["setup-worker-stop", true], ["setup-worker-restart", true], ["setup-worker-start", false]]) {
    const p = await f.preview(name);
    assert.equal(p.status, 200, name);
    assert.equal(p.body.summary.includes("1 sandbox waits there for an answer."), says, name);
    assert.equal(p.body.summary.includes("No run starts here while the worker is stopped."), name === "setup-worker-stop", name);
  }
});

test("#1365: installing a service shows the file it writes, uninstalling the one it takes away, and Undo installs it again", async t => {
  const unit = { path: "/home/u/.config/systemd/user/pi-dispatch-receiver.service", text: "[Unit]\nDescription=<receiver>\n" };
  const f = fixture(t, { broker: { async preview(action) {
    const gone = action.endsWith("-uninstall");
    return { state: "planned", plan: { digest: "d".repeat(64), component: action.split("-")[1], host: "host1", account: "account", manager: "systemd", effects: gone ? ["stop-worker", "remove-worker-unit"] : ["write-receiver-unit", "start-receiver"], ...(action.endsWith("-stop") ? {} : { unit }) } };
  }, async apply() { return { state: "applied", reason: "ready" }; } } });
  const install = await f.preview("setup-receiver-install");
  assert.equal(install.status, 200);
  assert.match(install.body.html, /pi-dispatch-receiver\.service/);
  assert.match(install.body.html, /Description=&lt;receiver&gt;/, "the file is text, never markup");
  const stop = await f.preview("setup-worker-stop");
  assert.doesNotMatch(stop.body.html, /pi-dispatch-receiver\.service/);
  const gone = await f.preview("setup-worker-uninstall");
  assert.equal(gone.status, 200);
  assert.equal(gone.body.danger, true);
  assert.match(gone.body.html, /1 sandbox waits there for an answer/);
  assert.match(gone.body.html, /No run starts here until a worker is installed again/);
  assert.match(gone.body.html, /what waits in line stay/);
  const done = await f.confirm("setup-worker-uninstall", gone.body.ticket);
  assert.equal(done.status, 200);
  assert.ok(f.flash.some(change => change.undo?.action === "setup-worker-install" || change.inverse?.action === "setup-worker-install"), "Undo previews installing it again");
});

// ---- issue #1365: what this machine's two services are doing, on Setup ----

const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test("Setup reads its two services by their status alone, once in a while, and says each in words of its own", async (t) => {
  const asked = [], answers = { "setup-worker-start": { state: "applied" }, "setup-receiver-start": { state: "refused", reason: "missing-service" } };
  const f = fixture(t, { broker: { async status(name) { asked.push(name); return answers[name]; } } });
  assert.equal(f.service.state("operator").services, null, "the first page does not wait for the read");
  await settle();
  assert.deepEqual(f.service.state("operator").services, { worker: { state: "running" }, receiver: { state: "not-installed" } });
  assert.deepEqual(asked, ["setup-worker-start", "setup-receiver-start"]);
  assert.deepEqual(f.calls, [], "nothing planned and nothing changed");
  f.advance(SETUP_SERVICES_KEEP_MS - 1);
  f.service.state("operator");
  await settle();
  assert.equal(asked.length, 2, "kept for a while");
  answers["setup-worker-start"] = { state: "unchanged" };
  answers["setup-receiver-start"] = { state: "refused", reason: "foreign-service" };
  f.advance(1);
  assert.equal(f.service.state("operator").services.worker.state, "running", "the last look stands until the next one is in");
  await settle();
  const seen = f.service.state("operator").services;
  assert.deepEqual(seen, { worker: { state: "stopped" }, receiver: { state: "refused", reason: "foreign-service" } });
  // A viewer reads the states without the reason; an agent neither.
  const facts = { ...f.service.state("viewer") };
  assert.deepEqual(setupFacts(facts, { role: "viewer" }).services?.receiver, { state: "refused", reason: null });
  assert.equal(setupFacts(f.service.state("operator"), { role: "agent" }).services, null);
});

test("a status read that failed is said as one, a reason nobody knows is unavailable, and a console without the grant reads nothing", async (t) => {
  const f = fixture(t, { broker: { async status(name) { if (name === "setup-worker-start") throw new Error("the child did not start"); return { state: "refused", reason: "/Users/private/path" }; } } });
  f.service.state("operator");
  await settle();
  assert.deepEqual(f.service.state("operator").services, { worker: { state: "refused", reason: "unavailable" }, receiver: { state: "refused", reason: "unavailable" } });
  const asked = [];
  const off = makeSetupActions({ broker: { async status(name) { asked.push(name); return { state: "applied" }; } }, enabled: false, deployment: f.dir, tokensPath: f.path, sessions: f.sessions, readTokens: f.readTokens, now: f.now, interval: () => ({ unref() {} }), clearIntervalFn() {} });
  t.after(() => off.close());
  off.state("operator");
  await settle();
  assert.equal(off.state("operator").services, null);
  assert.deepEqual(asked, []);
});

test("an operation ends what the last look said: a read that began before it never overwrites what came after", async (t) => {
  let release, state = "unchanged", hold = false;
  const f = fixture(t, { broker: { status: (name) => (hold && name === "setup-worker-start" ? new Promise((resolve) => { const old = state; release = () => resolve({ state: old }); }) : Promise.resolve({ state })) } });
  f.service.state("operator");
  await settle();
  assert.equal(f.service.state("operator").services.worker.state, "stopped");
  f.advance(SETUP_SERVICES_KEEP_MS);
  hold = true;
  f.service.state("operator"); // this read hangs over the start below
  await settle();
  const p = await f.preview("setup-worker-start");
  assert.equal(p.status, 200, JSON.stringify(p.body));
  state = "applied";
  hold = false;
  assert.equal((await f.confirm("setup-worker-start", p.body.ticket)).status, 200);
  release();
  await settle();
  f.service.state("operator");
  await settle();
  assert.equal(f.service.state("operator").services?.worker.state, "running", "never the stopped it was before");
});

test("a change that is being made is not looked at half way", async (t) => {
  const asked = [];
  let finish;
  const f = fixture(t, { broker: { async status(name) { asked.push(name); return { state: "unchanged" }; }, apply: () => new Promise((resolve) => { finish = () => resolve({ state: "applied", reason: "ready" }); }) } });
  const p = await f.preview("setup-worker-start");
  const confirmed = f.confirm("setup-worker-start", p.body.ticket);
  for (let i = 0; i < 50 && !finish; i++) await settle();
  assert.ok(finish, "the start is under way");
  f.service.state("operator");
  await settle();
  assert.deepEqual(asked, []);
  finish();
  await confirmed;
  f.service.state("operator");
  await settle();
  assert.equal(asked.length, 2, "and is looked at once it is done");
});
