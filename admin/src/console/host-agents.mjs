/**
 * A machine's sign-in to an agent that is not pi, for its jobs, from the console, and its end (issue #1870, `REQ-AGENT-SIGN-IN-BY-BUTTON`, `INT-HOST-REQUESTS`), done by the worker there.
 *
 *   host-agent-login   start a sign-in. The confirm starts the session `host-auth.mjs` follows: the worker's own `agent sign-in <agent> --frames`, in a container as at a terminal. What the person pastes goes sealed to that machine.
 *   host-agent-logout  end it there: the machine forgets it. Google is told nothing, so the answer says where the person ends the access.
 *
 * Both are a person's alone (`action-policy.mjs`) and never a kept page's (`PAGE_UNASKABLE`): whoever signs in decides whose plan the jobs draw from. Nobody is signed in while something runs that could read where it is kept, and the
 * answer names that.
 */
import { createHash } from "node:crypto";
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { HOST_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { listed } from "../words.mjs";
import { authReasonWords, busyWords, byOf } from "./host-auth.mjs";
import { GOOGLE_ACCESS_URL, plural } from "./confirm-view.mjs";

export const HOST_AGENT_ACTION_NAMES = Object.freeze(["host-agent-login", "host-agent-logout"]);
const OP_OF = Object.freeze({ "host-agent-login": "agent-login", "host-agent-logout": "agent-logout" });
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** As `AGENT_NAME_RE`: whether the machine has an agent of that name is its own to say. */
const AGENT_RE = /^[a-z][a-z0-9-]{0,31}$/;
const SESSION_RE = /^[a-f0-9]{32}$/;
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

/** What a refusal says, by its closed reason; a sign-in's and a host request's own words for the rest. `above` are the containers it is about. */
export function agentReasonWords(reason, { host = "the host", agent = "antigravity", version = null, above = [] } = {}) {
  const label = agentLabel(agent);
  const own = {
    "agent-unknown": `${host} knows no agent of that name. Nothing was asked.`,
    "agent-no-runtime": `${host} runs no job in Docker or Podman, and ${label} needs one of them. Nothing was asked.`,
    "agent-auth-exposed": `${host} would keep the sign-in in a folder that every job can read, so nobody is signed in there. Move its settings file, or set PI_AUTH_STORE_DIR.`,
    "agent-auth-at-work": `${above.length === 0 ? "Something" : listed(above)} ${above.length > 1 ? "work" : "works"} in a folder that holds the place where ${host} keeps the sign-in, and could read it. Nothing was started. Ask again when nothing works there.`,
    "host-older-for-agents": `${host}'s worker${version === null ? "" : ` (version ${version})`} did not say how it stands with ${label}: it is too old for it, or has just started. Nothing was asked. Try again in a minute, or upgrade it.`,
    unavailable: `${host} could not look at its sign-in to ${label}, or at what runs there now. Nothing was changed.`,
  };
  return own[reason] ?? authReasonWords(reason, { host, connection: label, version });
}

function requestOf(name, body) {
  const { host, agent } = body;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
  if (typeof agent !== "string" || !AGENT_RE.test(agent)) return { refusal: "agent must be the name of an agent; nothing was changed", status: 400 };
  return { host, agent, input: name === "host-agent-login" ? { connection: agent, step: "start" } : { connection: agent } };
}

/** The preview's words for the host's plan: the title first. */
export function agentPlanLines(name, { host, agent, plan, keyId = null }) {
  const label = agentLabel(agent);
  if (name === "host-agent-login") {
    return [
      `Sign in to ${label} on ${host}`,
      `You sign in at Google, with the account whose plan the jobs of ${host} use for the models you give to ${label}. It is another sign-in than that of an agy there, which is not touched.`,
      `${host} keeps it in a private folder, and hands it to ${label} alone. A job can't read it.`,
      `What you paste is sealed to ${host}'s key${keyId ? ` ${keyId}` : ""} and opened only there.`,
      ...(plan.since === null ? [] : ["The sign-in in use stays until the new one works."]),
      `It stops after ${plural(Math.round(plan.boundSec / 60), "minute")} if it has not finished. Cancel ends it sooner.`,
    ];
  }
  return [
    `Sign out of ${label} on ${host}`,
    `${host} forgets the sign-in. No job starts with ${label} there until someone signs in again. A job at work goes on with it until it ends.`,
    `Google still lists it. End its access there too: ${GOOGLE_ACCESS_URL}`,
  ];
}

export const HOST_AGENT_ACTIONS = HOST_AGENT_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests", "hostAuth"],
  async preview(body, ctx) {
    const req = requestOf(name, body), op = OP_OF[name], login = name === "host-agent-login";
    if (req.refusal) return req;
    const got = await ctx.a.hostRequests.askHost({ host: req.host, op, phase: "plan", input: req.input, by: byOf(ctx.session) });
    const words = (reason) => (reason === "login-busy" ? busyWords(ctx, req.host) : agentReasonWords(reason, { host: req.host, agent: req.agent, version: got?.version ?? null, above: got?.plan?.above }));
    if (got?.state === "unchanged") return { unchanged: got.reason === "ready" ? `Nobody is signed in to ${agentLabel(req.agent)} on ${req.host}, so there is nothing to end.` : words(got.reason) };
    if (got?.state !== "planned" || !got.plan || !got.digest || got.transport === "child") return { refusal: words(got?.reason ?? "unavailable"), status: got?.reason === "host-did-not-answer" ? 504 : 409 };
    if (got.plan.connection !== req.agent) return { refusal: "The agent the host planned is not the one asked for. Nothing was changed.", status: 409 };
    const keyId = login && typeof got.sealKeyId === "string" ? got.sealKeyId : null, changed = keyId ? ctx.a.hostAuth.pinLine(req.host, keyId) : null;
    if (keyId) ctx.a.hostAuth.pin(req.host, keyId);
    return {
      target: `${req.host}/${req.agent}`,
      payload: { host: req.host, agent: req.agent, op, input: req.input, digest: got.digest, ...(keyId ? { keyId } : {}) },
      beforeDigest: got.digest,
      afterDigest: sha({ host: req.host, op, input: req.input }),
      summary: [...agentPlanLines(name, { host: req.host, agent: req.agent, plan: got.plan, keyId }), ...(changed ? [changed] : [])],
      danger: changed !== null,
      // As a subscription's: the sign-in in use stays until the new one works, so the press on the page starts it. A seal key that changed is read first.
      ...(login ? { extra: { atOnce: changed === null } } : {}),
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    const got = await ctx.a.hostRequests.askHost({ host: p.host, op: p.op, phase: "apply", input: p.input, expected: p.digest, by: byOf(ctx.session) });
    const words = (reason) => (reason === "login-busy" ? busyWords(ctx, p.host) : agentReasonWords(reason, { host: p.host, agent: p.agent, version: got?.version ?? null, above: got?.plan?.above }));
    if (got?.state === "applied" && name === "host-agent-login") {
      const session = got.plan?.session;
      if (typeof session !== "string" || !SESSION_RE.test(session)) return { invalid: `${p.host} started the sign-in but did not name it, so this page cannot follow it. It ends by itself in ${plural(Math.round(HOST_LIMITS.agentLoginBoundMs / 60_000), "minute")}.`, partial: true };
      ctx.a.hostAuth.started({ person: ctx.session?.name, host: p.host, connection: p.agent, session, keyId: p.keyId ?? got.sealKeyId ?? null, op: p.op });
      const repinned = ctx.a.hostAuth.confirmPin(p.host, p.keyId ?? null);
      return { ok: true, state: "applied", host: p.host, connection: p.agent, loginOp: p.op, loginSession: session, ...(repinned ? { auditNote: repinned } : {}) };
    }
    if (got?.state === "applied") return { ok: true, state: "applied", host: p.host, connection: p.agent, todo: `Your turn: Google still lists it. End its access at ${GOOGLE_ACCESS_URL}` };
    if (got?.state === "unchanged") return { ok: true, state: "unchanged", host: p.host, connection: p.agent };
    if (got?.state === "unknown" || got?.state === "partial") return { invalid: got.reason === "host-did-not-answer" ? `${p.host}'s worker did not answer in time, so whether it acted is not known. Look again on this page.` : words(got.reason), partial: true };
    return { invalid: words(got?.reason ?? "unavailable") };
  },
}));

export const HOST_AGENT_WRITE_RULES = Object.freeze({
  "host-agent-login": { fields: ["host", "agent"], danger: false, undo: () => "Nothing to undo until it is done. To take the new sign-in back, sign out.", inverse: () => null, confirmLabel: () => "Start the sign-in", done: (out) => `Started the sign-in to ${agentLabel(out.payload.agent)} on ${out.payload.host}; go on with its steps on this page` },
  "host-agent-logout": { fields: ["host", "agent"], danger: true, undo: () => "Signing out cannot be taken back; signing in again is a new sign-in.", inverse: () => null, confirmLabel: () => "Sign out", done: (out) => `Signed out of ${agentLabel(out.payload.agent)} on ${out.payload.host}` },
});
