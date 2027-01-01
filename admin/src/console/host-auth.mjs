/**
 * A subscription connection's sign-in, sign-out, usage read and quota trial from the console, done by the worker of the
 * host that owns the connection (issue #1293 PR 6b, `INT-HOST-REQUESTS`, `REQ-OPERATOR-CONSOLE-ACTIONS`). The credentials
 * stay where they are kept: the console asks, the owner acts, and nothing of them crosses Valkey.
 *
 * FOUR ACTIONS of the one action table, each a person's (`action-policy.mjs`), previewed and confirmed through the one
 * pipeline (`actions.mjs`), audited through `auditedWrite` under its own name with the host and the connection as its
 * target, and never asked by a kept page (`PAGE_UNASKABLE`):
 *
 *   host-auth-login    start a sign-in on the owner host. The preview is the host's plan; the confirm starts the worker's
 *                      bounded `auth login --frames` child and answers the session's id, which this person's page then
 *                      reads (`GET /api/host/login`).
 *   host-auth-logout   sign the connection out there (a danger confirm: its jobs wait until it is signed in again)
 *   host-auth-usage    read the connection's usage now, its windows said in the confirm's answer
 *   host-auth-trial    authorize one quota trial on an exhausted connection whose reset is not known
 *
 * THE SESSION'S THREE ROUTES, not actions: a provider's question is answered as it is asked, within the session's five
 * minutes, so it has no preview of its own (the start's preview said what the session does). Each is the operator who
 * confirmed the start alone (another's session is a 404, as `setup-login.mjs`'s is), and each is a write audited with no
 * answer in it:
 *
 *   GET  /api/host/login?host=&session=                     the session's frames: the provider's link, a code, its question
 *   GET  /api/host/login?host=&connection=&op=              this person's session of that connection, to pick it up again
 *   POST /api/host/login/answer { host, session, ask, text } the answer, SEALED to the host's key and bound to the session
 *                                                           and the question's number (`INT-HOST-SEAL-KEY`); a plan of the
 *                                                           open question first, then the apply carrying the sealed text
 *   POST /api/host/login/cancel { host, session }           the session ended on the host
 *
 * THE ANSWER. It may carry an authorization code, so it is held as the confirm holds a secret: taken from the body at once,
 * never in a ticket, a flash, an audit row, a log line or an answer, copied into a Buffer that `askHost` seals and zeroes,
 * and refused in fixed words that never echo it. It is sealed only to the key id the host's row published when the
 * session started (`seal-key-changed` otherwise, nothing sent): a key that changed mid-session is not one the person saw.
 *
 * AN MCP SERVER'S SIGN-IN (issue #1264, `host-mcp.mjs`) is the same session under `op: "mcp-login"`, whose `connection` is
 * the server's name. An agent's, for a machine's jobs (issue #1870, `host-agents.mjs`), is one under `op: "agent-login"` with the agent's name, and may take longer. An MCP server's links go to a vendor no list here holds, so the person's preview names the one site they may go to,
 * and a record that names another, or a subscription's that names any, is not read: whoever could write Valkey could
 * otherwise put a sign-in page of their own behind this page's link.
 */
import { createHash } from "node:crypto";
import { HOST_LIMITS, INSTANT_MAX_MS, loginBoundMsOf, loginOp } from "@edgehero/pi-dispatch/setup-contract";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { auditedWrite } from "../audited-write.mjs";
import { hostReasonWords } from "./host-actions.mjs";
import { ageText } from "./panels/common.mjs";
import { plural } from "./confirm-view.mjs";
import { signedInUntil } from "../sign-in-view.mjs";
import { confirmPin, firstPin, sealPinLine } from "../seal-pins.mjs";

export const HOST_AUTH_ACTION_NAMES = Object.freeze(["host-auth-login", "host-auth-logout", "host-auth-usage", "host-auth-trial"]);
const OP_OF = Object.freeze({ "host-auth-login": "auth-login", "host-auth-logout": "auth-logout", "host-auth-usage": "auth-usage", "host-auth-trial": "auth-trial" });
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CONNECTION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SESSION_RE = /^[a-f0-9]{32}$/;
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const STATE_WORDS = Object.freeze({ connected: "connected", disconnected: "disconnected", "reauth-required": "waiting for a sign-in", "refresh-uncertain": "of an uncertain refresh", "adapter-unavailable": "without a working adapter", unknown: "of a state not known" });
/** How long the console keeps a session it started (the host's bound for its kind and the record's keep), and how many. */
export const loginKeepMsOf = (op) => loginBoundMsOf(op) + HOST_LIMITS.loginKeepMs;
export const HOST_LOGINS_MAX = 32;

/** What a refusal of an auth operation says, by its closed reason; a host request's own words for the rest. */
export function authReasonWords(reason, { host = "the host", connection = "this connection", version = null } = {}) {
  const own = {
    "auth-unconfigured": `${host} configures no subscription connection, so it has none to sign in or out. Nothing was asked.`,
    "auth-connection-unknown": `${host}'s connection policy names no connection ${connection}. Nothing was asked.`,
    "auth-other-host": `${connection} is owned by another host, so ${host} does not sign it in or out: its credentials stay on the host that owns it. Use that host's button.`,
    "auth-connection-inactive": `${connection} is not its provider's selected connection on ${host}, so a quota trial would admit nothing. Nothing was changed.`,
    "auth-usage-unsupported": `${connection}'s adapter reads no usage, so its quota is known only from refusals and the automatic retest.`,
    "usage-unavailable": `${host} could not read ${connection}'s usage just now: it may need a sign-in, or its provider did not answer. Nothing was recorded; try again later.`,
    "trial-not-needed": `${connection}'s quota is not exhausted with an unknown reset, or a trial already waits for it, so no trial is needed. Nothing was changed.`,
    "login-busy": `A sign-in is already under way on ${host}; it ends when it finishes, when it is cancelled, or when its time is up. Nothing was started.`,
    "login-gone": `That sign-in is no longer running on ${host}: it finished, was cancelled, or reached its bound. Start another if it is still needed.`,
    "login-not-asking": `The sign-in on ${host} is not asking that now, so nothing was sent. Read what it shows and answer the question it asks.`,
    "worker-stopping": `${host}'s worker is stopping, so no sign-in was started: it would outlive the worker. Start it again once the worker is back.`,
    "no-seal-key": `${host}'s worker publishes no seal key, so what the provider asks could not be sent to it sealed. Nothing was asked: it is from before sealed values, or it refused its key file (its log says host_seal_key_refused).`,
    "seal-invalid": `${host}'s worker could not open the sealed answer for this question, so nothing reached the sign-in. Its key may have changed; start the sign-in again.`,
    "seal-key-changed": `${host}'s seal key changed during the sign-in, so nothing was sealed or sent. Cancel it and start it again, and read the key line.`,
    "invalid-value": "That answer is not one the sign-in takes: one line of at most 4096 characters, no control character. It is not shown back, and nothing was sent.",
    unsupported: `${host}'s worker cannot sign a connection in. Nothing was asked.`,
  };
  return own[reason] ?? hostReasonWords(reason, { host, version });
}

/** The body's host and connection, or a refusal; every field the action takes read first. */
function requestOf(name, body) {
  const host = body.host;
  const connection = body.connection;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
  if (typeof connection !== "string" || !CONNECTION_RE.test(connection)) return { refusal: "connection must be a subscription connection's id; nothing was changed", status: 400 };
  return { host, connection, input: name === "host-auth-login" ? { connection, step: "start" } : { connection } };
}

export function byOf(session) {
  const name = typeof session?.name === "string" ? session.name : "";
  return /^[a-z0-9][a-z0-9._-]{0,31}$/.test(name) ? name : "console";
}

/** A plan's provider, the route table's `company` (issue #1397), or "its provider" for one the table does not hold. */
const providerOf = (plan) => (SUBSCRIPTION_ROUTE_PROVIDERS.includes(plan?.provider) ? subscriptionRoute(plan.provider).company : "its provider");

/** The preview's words for a host's plan: the title first, then what runs, what it changes and what it cannot undo. */
export function authPlanLines(name, { host, connection, plan, keyId = null, keeps = false }) {
  if (name === "host-auth-login") {
    return [
      `Sign in ${connection} on ${host}`,
      `${host}'s worker starts the sign-in there, where ${connection}'s credentials are kept; they never leave that host. It is ${STATE_WORDS[plan.state] ?? STATE_WORDS.unknown} now, and ${keeps ? "the sign-in it has stays until the new one works: running jobs go on, and new ones start." : plan.state === "connected" ? "signing in again logs it out until the sign-in finishes, so its jobs wait meanwhile." : "its jobs wait until this is done."}`,
      `After you confirm, this page shows ${providerOf(plan)}'s sign-in page as a link to open in a new tab, and asks here what it asks: a code, or the whole address the browser ended on.`,
      `What you paste is sealed to ${host}'s key${keyId ? ` ${keyId}` : ""} and opened only there; Valkey holds only the sealed form, and the request is removed once ${host} answers.`,
      `It stops at ${plural(Math.round(plan.boundSec / 60), "minute")} if it has not finished, and Cancel ends it sooner.`,
    ];
  }
  if (name === "host-auth-logout") {
    return [
      `Sign ${connection} out on ${host}`,
      `${host}'s worker removes its credentials from the host's store and asks ${providerOf(plan)} to revoke them where it can. It is ${STATE_WORDS[plan.state] ?? STATE_WORDS.unknown} now.`,
      `Jobs that need ${connection} wait from then on until it is signed in again.`,
      "It cannot be taken back: signing in again is a new sign-in.",
    ];
  }
  if (name === "host-auth-usage") {
    return [
      `Read ${connection}'s usage on ${host}`,
      `${host}'s worker asks ${providerOf(plan)} for the connection's usage now, as its own pickup check does, and records what it reads; the answer says the windows it read.`,
      "It starts no job and spends nothing.",
    ];
  }
  return [
    `Authorize one quota trial for ${connection} on ${host}`,
    `${connection}'s quota is exhausted and when it resets is not known. A trial lets one fresh, normally budgeted pickup check through; a trial job the provider answers clears the refusal.`,
    "It starts no job here, and it does not clear an exhaustion whose reset is known.",
  ];
}

/** A usage answer's windows in one sentence: each window, its percent used and its reset. */
export function usageLine(host, connection, plan) {
  const windows = Array.isArray(plan?.windows) ? plan.windows : [];
  // A reset time a `Date` cannot hold (past 8.64e15 ms `toISOString` throws) is no reset time: said as unknown, never a 500
  // over a read that landed (security review of #1293 PR 6b; the host's contract refuses one too, `INSTANT_MAX_MS`).
  const when = (at) => (Number.isSafeInteger(at) && at >= 0 && at <= INSTANT_MAX_MS ? `, resets ${new Date(at).toISOString().replace("T", " ").slice(0, 16)} UTC` : "");
  const used = (p) => (Number.isSafeInteger(p) && p >= 0 && p <= 10_000 ? `${p}% used` : "usage unknown");
  const words = windows.map((w) => `${w.window === "five-hour" ? "five-hour" : w.window === "seven-day" ? "seven-day" : w.window === "monthly" ? "monthly" : "other"} ${w.scope === "scoped" ? "scoped " : ""}window ${used(w.usedPercent)}${when(w.resetAt)}${w.state === "exhausted" ? " (exhausted)" : ""}`);
  return `${host} read ${connection}'s usage: ${words.length > 0 ? words.join("; ") : "no window was reported"}. ${plan?.quota === "exhausted" ? "Its quota is exhausted." : plan?.quota === "available" ? "Its quota is available." : "Whether its quota is available is not known."}`;
}

/**
 * The console's side of sign-in sessions: which person started which session on which host (this process, at most 32,
 * each kept the host's bound for its kind plus its record's keep), and the session's read, answer and cancel. `hostRequests` is the
 * host request client; `pins` the seal key ids seen per host (`seal-pins.mjs`, kept on disk and shared with
 * `host-secrets.mjs`, so a key changed since either saw it, before or after a restart, is said on its own line).
 */
export function makeHostAuth({ hostRequests, now = Date.now, pins = new Map(), keepMsOf = loginKeepMsOf, max = HOST_LOGINS_MAX } = {}) {
  const sessions = new Map();
  const prune = () => {
    const at = Number(now());
    for (const [id, s] of sessions) if (at - s.at > keepMsOf(s.op)) sessions.delete(id);
    while (sessions.size > max) sessions.delete(sessions.keys().next().value);
  };
  /** The pin's line for a key id read now, or null where it is the one this console saw (or the first it ever sees). */
  const pinLine = (host, keyId) => (typeof keyId === "string" ? sealPinLine(pins, host, keyId, { now, ageText }) : null);
  /** The first contact this console ever has with the host's key pins it; a later one changes it only at a confirm. */
  const pin = (host, keyId) => firstPin(pins, host, keyId, { now });
  const owned = (person, host, session) => {
    prune();
    const s = typeof session === "string" ? sessions.get(session) : undefined;
    return s && s.person === person && s.host === host ? s : null;
  };
  const notYours = { refusal: "No sign-in of yours has that id on that host.", status: 404 };

  async function read({ person, host, session, connection, op = "auth-login" }) {
    prune();
    let s = null;
    if (session === undefined || session === null) {
      // Picked up again after a reload: this person's newest session of that connection on that host, if any is kept.
      for (const [id, entry] of sessions) if (entry.person === person && entry.host === host && entry.connection === connection && entry.op === op) s = { id, ...entry };
      if (!s) return { none: true };
    } else {
      const own = owned(person, host, session);
      if (!own) return notYours;
      s = { id: session, ...own };
    }
    const got = await hostRequests.readLogin(host, s.id);
    if (got?.unreachable) return { refusal: "Valkey did not answer the read of the sign-in; this page tries again.", status: 503 };
    if (!got?.record) return { session: s.id, host, connection: s.connection, state: "gone", frames: [], ask: null, outcome: null };
    const r = got.record;
    if ((r.site ?? null) !== s.site || r.connection !== s.connection) return { refusal: "Valkey's record of this sign-in is not the one you confirmed, so nothing of it is shown. Look at who can write to Valkey before you start another.", status: 409 };
    // Issue #1756: until when, in the words of every page, at once: the status with the new day follows some seconds later.
    const until = r.outcome?.t === "done" ? signedInUntil(r.outcome.ends, now()) : null;
    return { session: s.id, host, connection: r.connection, state: r.state, frames: r.frames, ask: r.ask, outcome: r.outcome, startedAt: r.startedAt, endsAt: r.endsAt, endedAt: r.endedAt, ...(until === null ? {} : { until }) };
  }

  /** The answer, sealed to the key the session started under. `text` is the body's, taken and never returned. */
  async function answer({ person, host, session, ask, text, by }) {
    const s = owned(person, host, session);
    if (!s) return notYours;
    if (!Number.isSafeInteger(ask) || ask < 1 || ask > HOST_LIMITS.loginAsksMax) return { refusal: "Name the question you answer; nothing was sent.", status: 400 };
    const trimmed = typeof text === "string" ? text.trim() : "";
    if (trimmed === "" || Buffer.byteLength(trimmed, "utf8") > HOST_LIMITS.loginAnswerMax || /[\u0000-\u001f\u007f]/.test(trimmed)) return { refusal: authReasonWords("invalid-value"), status: 400 };
    const input = { connection: s.connection, step: "answer", session, ask };
    const plan = await hostRequests.askHost({ host, op: s.op, phase: "plan", input, by });
    if (plan?.state !== "planned" || !plan.digest) return { refusal: authReasonWords(plan?.reason ?? "unavailable", { host, connection: s.connection, version: plan?.version ?? null }), status: plan?.reason === "host-did-not-answer" ? 504 : 409 };
    if (plan.sealKeyId !== s.keyId) return { refusal: authReasonWords("seal-key-changed", { host }), status: 409 };
    const got = await hostRequests.askHost({ host, op: s.op, phase: "apply", input, expected: plan.digest, by, secret: { value: Buffer.from(trimmed, "utf8"), keyId: s.keyId } });
    if (got?.state === "applied") return { ok: true };
    if (got?.state === "unknown") return { refusal: `${host}'s worker did not answer in time, so whether the sign-in got the answer is not known. Read what it shows now before you answer again.`, status: 504, partial: true };
    return { refusal: authReasonWords(got?.reason ?? "unavailable", { host, connection: s.connection, version: got?.version ?? null }), status: 409 };
  }

  async function cancel({ person, host, session, by }) {
    const s = owned(person, host, session);
    if (!s) return notYours;
    const input = { connection: s.connection, step: "cancel", session };
    const plan = await hostRequests.askHost({ host, op: s.op, phase: "plan", input, by });
    if (plan?.state === "unchanged") return { ok: true, ended: true };
    if (plan?.state !== "planned" || !plan.digest) return { refusal: authReasonWords(plan?.reason ?? "unavailable", { host, connection: s.connection }), status: plan?.reason === "host-did-not-answer" ? 504 : 409 };
    const got = await hostRequests.askHost({ host, op: s.op, phase: "apply", input, expected: plan.digest, by });
    if (got?.state === "applied" || got?.state === "unchanged") return { ok: true };
    return { refusal: authReasonWords(got?.reason ?? "unavailable", { host, connection: s.connection }), status: got?.state === "unknown" ? 504 : 409 };
  }

  return {
    pinLine,
    pin,
    /** A person confirmed a sign-in sealed to this key: the pin from now on; the audit note where it changed one. */
    confirmPin: (host, keyId) => confirmPin(pins, host, keyId, { now }),
    /** A session this person's confirm started, kept for its reads and answers. */
    started({ person, host, connection, session, keyId, op = "auth-login", site = null }) {
      if (typeof person !== "string" || !WORKER_NAME_RE.test(host) || !CONNECTION_RE.test(connection) || !SESSION_RE.test(session) || !loginOp(op)) return;
      sessions.set(session, { person, host, connection, op, site, keyId: typeof keyId === "string" ? keyId : null, at: Number(now()) });
      prune();
    },
    read,
    answer,
    cancel,
    /** The sign-in this console started last on a machine that says one is under way, while its time runs. */
    busyOn(host) {
      const last = [...sessions.values()].filter((s) => s.host === host).at(-1), until = last === undefined ? 0 : last.at + loginBoundMsOf(last.op);
      return until <= Number(now()) ? null : { person: last.person, connection: last.connection, until };
    },
    size: () => (prune(), sessions.size),
  };
}

/** Whether a login's machine keeps its old sign-in until the new one works (issue #1756): one that says until when it is signed in does. Not read is no. */
async function keepsSignIn(ctx, { host, connection }) {
  try {
    const status = await ctx.a.fleet?.subscriptionAuth?.();
    return (Array.isArray(status?.connections) ? status.connections : []).some((row) => row?.id === connection && row.ownerHost === host && Object.hasOwn(row, "loginEnds"));
  } catch { return false; }
}
/** One sign-in at a time on a machine: who is at it and until when at most, where this console started it. */
export function busyWords(ctx, host) {
  const busy = ctx.a.hostAuth.busyOn?.(host) ?? null;
  if (busy === null) return authReasonWords("login-busy", { host });
  return `${busy.person === ctx.session?.name ? "You are" : `${busy.person} is`} signing in to ${busy.connection} on ${host}, until ${new Date(busy.until).toISOString().slice(11, 16)} UTC at most. One at a time on a machine, so nothing was started.`;
}

export const HOST_AUTH_ACTIONS = HOST_AUTH_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests", "hostAuth"],
  async preview(body, ctx) {
    const req = requestOf(name, body);
    if (req.refusal) return req;
    const op = OP_OF[name];
    const got = await ctx.a.hostRequests.askHost({ host: req.host, op, phase: "plan", input: req.input, by: byOf(ctx.session) });
    const words = (reason) => reason === "login-busy" ? busyWords(ctx, req.host) : authReasonWords(reason, { host: req.host, connection: req.connection, version: got?.version ?? null });
    if (got?.state === "unchanged") return { unchanged: got.reason === "ready" ? (name === "host-auth-logout" ? `${req.connection} is already signed out on ${req.host}.` : `Nothing to do for ${req.connection} on ${req.host}.`) : words(got.reason) };
    if (got?.state !== "planned" || !got.plan || !got.digest || got.transport === "child") return { refusal: words(got?.reason ?? "unavailable"), status: got?.reason === "host-did-not-answer" ? 504 : 409 };
    if (got.plan.connection !== req.connection) return { refusal: "The connection the host planned is not the one asked for. Nothing was changed.", status: 409 };
    const keyId = name === "host-auth-login" && typeof got.sealKeyId === "string" ? got.sealKeyId : null;
    const changed = keyId ? ctx.a.hostAuth.pinLine(req.host, keyId) : null;
    if (keyId) ctx.a.hostAuth.pin(req.host, keyId);
    const keeps = name === "host-auth-login" && got.plan.state === "connected" && await keepsSignIn(ctx, req);
    const summary = [...authPlanLines(name, { host: req.host, connection: req.connection, plan: got.plan, keyId, keeps }), ...(changed ? [changed] : [])];
    return {
      target: `${req.host}/${req.connection}`,
      payload: { host: req.host, connection: req.connection, op, input: req.input, digest: got.digest, ...(keyId ? { keyId } : {}) },
      beforeDigest: got.digest,
      afterDigest: sha({ host: req.host, op, input: req.input }),
      summary,
      // A sign-out is a danger confirm by its write rule; a seal key that changed makes any preview one.
      danger: changed !== null,
      // Issue #1756: it loses nothing where the old sign-in stays, or where there is none, so the press on the sign-in page starts it. A seal key
      // that changed is read and confirmed first.
      ...(name === "host-auth-login" ? { extra: { atOnce: changed === null && (keeps || ["disconnected", "reauth-required"].includes(got.plan.state)) } } : {}),
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    const got = await ctx.a.hostRequests.askHost({ host: p.host, op: p.op, phase: "apply", input: p.input, expected: p.digest, by: byOf(ctx.session) });
    const words = (reason) => reason === "login-busy" ? busyWords(ctx, p.host) : authReasonWords(reason, { host: p.host, connection: p.connection, version: got?.version ?? null });
    if (got?.state === "applied") {
      if (name === "host-auth-login") {
        const session = got.plan?.session;
        if (typeof session !== "string" || !SESSION_RE.test(session)) return { invalid: `${p.host} started the sign-in but did not name it, so this page cannot follow it. Cancel it from ${p.host}'s page by starting again once it ends.`, partial: true };
        // The key the session's answers are sealed to: the one the preview named, which the host's plan bound.
        ctx.a.hostAuth.started({ person: ctx.session?.name, host: p.host, connection: p.connection, session, keyId: p.keyId ?? got.sealKeyId ?? null });
        // The person confirmed a sign-in whose answers are sealed to this key, which the host's plan bound: the pin from now on.
        const repinned = ctx.a.hostAuth.confirmPin(p.host, p.keyId ?? null);
        return { ok: true, state: "applied", host: p.host, connection: p.connection, loginSession: session, ...(repinned ? { auditNote: repinned } : {}) };
      }
      if (name === "host-auth-usage") return { ok: true, state: "applied", host: p.host, connection: p.connection, usageLine: usageLine(p.host, p.connection, got.plan) };
      return { ok: true, state: "applied", host: p.host, connection: p.connection };
    }
    if (got?.state === "unchanged") return { ok: true, state: "unchanged", host: p.host, connection: p.connection };
    if (got?.state === "unknown" || got?.state === "partial") return { invalid: got.reason === "host-did-not-answer" ? `${p.host}'s worker did not answer in time, so whether it acted is not known; the request expires two minutes after it was asked. Look again on this page.` : words(got.reason), partial: true };
    return { invalid: words(got?.reason ?? "unavailable") };
  },
}));

export const HOST_AUTH_WRITE_RULES = Object.freeze({
  "host-auth-login": { fields: ["host", "connection"], danger: false, undo: () => "Nothing to undo until it is done. To take the new sign-in back, sign the login out.", inverse: () => null, confirmLabel: () => "Start the sign-in", done: (out) => `Started the sign-in of ${out.payload.connection} on ${out.payload.host}; answer what it asks on this page` },
  "host-auth-logout": { fields: ["host", "connection"], danger: true, undo: () => "Signing out cannot be taken back; sign the connection in again.", inverse: () => null, confirmLabel: () => "Sign it out", done: (out) => `Signed ${out.payload.connection} out on ${out.payload.host}` },
  "host-auth-usage": { fields: ["host", "connection"], danger: false, undo: () => "A usage read changes nothing to take back; a later read replaces it.", inverse: () => null, confirmLabel: () => "Read usage", done: (out) => `Read ${out.payload.connection}'s usage on ${out.payload.host}; this page shows the windows ${out.payload.host} publishes within 15 seconds` },
  "host-auth-trial": { fields: ["host", "connection"], danger: false, undo: () => "A trial is used by the next pickup that needs it; one not used yet ends with the next usage read or refusal.", inverse: () => null, confirmLabel: () => "Authorize the trial", done: (out) => `Authorized one quota trial for ${out.payload.connection} on ${out.payload.host}` },
});

// ---- the session's routes -------------------------------------------------------------------------------------------------

const authOf = (ctx) => ctx.deps.actionDeps?.hostAuth ?? null;
const NOT_HERE = "This console was started without host requests, so it follows no sign-in on another host.";
const send = (ctx, out) => (out.refusal ? ctx.json(out.status ?? 400, { error: out.refusal, ...(out.partial ? { partial: true } : {}) }) : ctx.json(200, out));

export async function getHostLogin(ctx) {
  const a = authOf(ctx);
  if (a === null) return ctx.json(409, { error: NOT_HERE });
  const host = ctx.searchParams.get("host");
  const session = ctx.searchParams.get("session");
  const connection = ctx.searchParams.get("connection");
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return ctx.json(400, { error: "Name the host." });
  if (session !== null && !SESSION_RE.test(session)) return ctx.json(404, { error: "No sign-in of yours has that id on that host." });
  if (session === null && (typeof connection !== "string" || !CONNECTION_RE.test(connection))) return ctx.json(400, { error: "Name the session, or the connection." });
  const op = ctx.searchParams.get("op") ?? "auth-login";
  if (!loginOp(op)) return ctx.json(400, { error: "Name the sign-in's kind as this page does." });
  return send(ctx, await a.read({ person: ctx.session.name, host, session: session ?? undefined, connection, op }));
}

export async function postHostLoginAnswer(ctx) {
  // The answer leaves the body at once, whatever is refused below: it is never in a log line, a row or an answer.
  const text = ctx.body?.text;
  if (ctx.body && typeof ctx.body === "object") ctx.body.text = undefined;
  const a = authOf(ctx);
  if (a === null) return ctx.json(409, { error: NOT_HERE });
  const host = ctx.body?.host;
  const session = ctx.body?.session;
  const ask = typeof ctx.body?.ask === "string" && /^\d{1,2}$/.test(ctx.body.ask) ? Number(ctx.body.ask) : ctx.body?.ask;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host) || typeof session !== "string" || !SESSION_RE.test(session)) return ctx.json(404, { error: "No sign-in of yours has that id on that host." });
  const out = await auditedWrite({ audit: ctx.deps.audit, actor: ctx.actor(), kind: "host-auth-login-answer", target: host, failure: (r) => r?.refusal ?? null, refusal: (s) => ({ refusal: s, status: 503 }) }, () => a.answer({ person: ctx.session.name, host, session, ask, text, by: byOf(ctx.session) }));
  return send(ctx, out);
}

export async function postHostLoginCancel(ctx) {
  const a = authOf(ctx);
  if (a === null) return ctx.json(409, { error: NOT_HERE });
  const host = ctx.body?.host;
  const session = ctx.body?.session;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host) || typeof session !== "string" || !SESSION_RE.test(session)) return ctx.json(404, { error: "No sign-in of yours has that id on that host." });
  const out = await auditedWrite({ audit: ctx.deps.audit, actor: ctx.actor(), kind: "host-auth-login-cancel", target: host, failure: (r) => r?.refusal ?? null, refusal: (s) => ({ refusal: s, status: 503 }) }, () => a.cancel({ person: ctx.session.name, host, session, by: byOf(ctx.session) }));
  return send(ctx, out);
}

export const HOST_LOGIN_ROUTES = Object.freeze([
  { method: "GET", path: "/api/host/login", auth: "operator", write: false, handler: getHostLogin },
  { method: "POST", path: "/api/host/login/answer", auth: "operator", write: true, handler: postHostLoginAnswer },
  { method: "POST", path: "/api/host/login/cancel", auth: "operator", write: true, handler: postHostLoginCancel },
]);
