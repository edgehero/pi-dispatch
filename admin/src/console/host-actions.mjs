/**
 * The console's host operations (issue #1293, `REQ-OPERATOR-CONSOLE-ACTIONS`, `INT-HOST-REQUESTS`): four entries of the
 * one action table, each a person's (`action-policy.mjs`), previewed and confirmed through the one pipeline
 * (`actions.mjs`), each confirm through `auditedWrite` (its row's kind the action's name):
 *
 *   host-doctor       run doctor on a host now, as its worker's scheduled run does
 *   host-restart      restart a host's worker, `drained` (with a deadline in minutes) or `now` (a danger confirm)
 *   receiver-restart  restart a host's receiver through its service manager (a danger confirm, as Setup's is)
 *   egress-start      start a host's stopped egress proxy
 *
 * The preview is the host's own plan in words (what runs, what it interrupts, what it cannot undo), and the ticket binds
 * the plan's digest; the confirm sends the apply with that digest, which the host refuses `plan-stale` when its fresh plan
 * differs. The request goes the way `host-requests-client.mjs` chooses by capability: the host's queue, or on this
 * console's own host the setup child (`setup-actions.mjs`, its grant and its private preview) for what only it can reach.
 * A viewer, an agent token, the fleet chat, a kept page and a read-only console are refused before anything is asked.
 */
import { createHash } from "node:crypto";
import { SETUP_REASON_WORDS } from "../setup-actions.mjs";
import { ageText } from "./panels/common.mjs";
import { plural } from "./confirm-view.mjs";

export const HOST_ACTION_NAMES = Object.freeze(["host-doctor", "host-restart", "receiver-restart", "egress-start"]);
const OP_OF = Object.freeze({ "host-doctor": "doctor", "host-restart": "worker-restart", "receiver-restart": "receiver-restart", "egress-start": "egress-start" });
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const MANAGER_WORDS = Object.freeze({ systemd: "its systemd user service", launchd: "its LaunchAgent", nssm: "its nssm service" });

/**
 * What a refusal says, by its closed reason (the setup child's words where it has them). `host` and `version` fill the
 * host request's own: a page never names a command here, only what happened and what to do in the console.
 */
export function hostReasonWords(reason, { host = "the host", version = null } = {}) {
  const own = {
    "host-takes-no-requests": `${host}'s worker${version ? ` (version ${version})` : ""} takes no requests from the console: it is from before them, or its own settings turn them off. Nothing was asked.`,
    "host-not-live": `No worker on ${host} is running now, so nothing there can answer. Nothing was asked.`,
    "registry-unread": `${host}'s registry row could not be read just now, so whether its worker can answer is not known. Nothing was asked; try again.`,
    "host-did-not-answer": `${host}'s worker did not answer in time. Nothing was changed by this preview; the request expires on its own in two minutes.`,
    expired: `The request waited too long before ${host}'s worker took it, so it did nothing. Preview it again.`,
    "wrong-host": `The request reached another host's worker, which did nothing. Preview it again.`,
    running: `A doctor run is already going on ${host}, so none was started; its result shows here when it publishes.`,
    restarting: `${host}'s worker is already restarting, so no second restart was asked.`,
    "not-managed": `No service manager runs ${host}'s worker, so nothing would start it again after it stops. Install it as a service on that host first; nothing was changed.`,
    "requests-full": `${host} already has 32 requests waiting. Wait for them to finish, then preview again.`,
    "plan-stale": `${host} changed since the preview, so nothing was done. Preview it again.`,
    "missing-service": `No receiver service is installed on ${host}, so there is none to restart.`,
    "missing-receiver": `The receiver package is not installed beside ${host}'s worker, so there is no receiver to restart.`,
    "already-running": `The egress proxy on ${host} is already running.`,
    "egress-off": `${host} runs no egress policy, so it has no proxy to start.`,
    "unsafe-proxy": `${host}'s egress proxy is not set up the way its worker can start it safely: its files are missing or writable by another account, or another proxy holds its name. Nothing was started. Setting the proxy up the first time is done on the host.`,
    "proxy-refresh-required": `${host}'s egress proxy files are older than its worker and need writing again before it starts. Nothing was started.`,
    unavailable: `${host}'s worker could not make this plan just now. Nothing was changed; try again.`,
    "invalid-request": "The request did not hold to the host request contract, so nothing was asked.",
    unsupported: `${host}'s worker cannot do this operation on its platform. Nothing was changed.`,
  };
  return own[reason] ?? SETUP_REASON_WORDS[reason] ?? `${host} answered ${reason}; nothing was changed.`;
}

/** The body's host and the operation's input, or a refusal. */
function requestOf(name, body) {
  // Every field the action takes is read first, so what a preview reads is exactly its fields, whatever it refuses.
  const host = body.host;
  const mode = name === "host-restart" ? body.mode ?? "drained" : undefined;
  const raw = name === "host-restart" ? body.deadlineMin ?? 30 : undefined;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
  if (name !== "host-restart") return { host, input: {} };
  if (mode !== "drained" && mode !== "now") return { refusal: "mode must be drained or now; nothing was changed", status: 400 };
  if (mode === "now") return { host, input: { mode } };
  const deadlineMin = typeof raw === "number" ? raw : typeof raw === "string" && /^\d{1,3}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isSafeInteger(deadlineMin) || deadlineMin < 1 || deadlineMin > 240) return { refusal: "the deadline is a whole number of minutes from 1 to 240; nothing was changed", status: 400 };
  return { host, input: { mode, deadlineMin } };
}

const jobsText = (jobs, more) => `${jobs.map((j) => `${j.id} (${ageText(j.ageSec * 1000)})`).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;

/** The preview's words for a host's plan: the title first, then what runs, what it interrupts and what it cannot undo. */
export function planLines(name, host, plan, now = Date.now()) {
  if (name === "host-doctor") {
    return [
      `Run doctor on ${host} now`,
      `${host}'s worker runs the full doctor there, as its own scheduled run does, and stops it at ${plan.boundSec} seconds if it has not finished. Doctor changes nothing on the host; its result replaces the one this page shows.`,
      plan.lastAt === null ? "No doctor result is published for it yet." : `Its last result was published ${ageText(Math.max(0, now - plan.lastAt))} ago${plan.lastByWorker === true ? ", by the worker" : plan.lastByWorker === false ? ", from a run on the host" : ""}.`,
      ...(plan.running ? ["A doctor run is going there now: confirming starts no second one."] : []),
      plan.everyHours > 0 ? `It also runs every ${plural(plan.everyHours, "hour")} on its own.` : "It runs no schedule of its own.",
    ];
  }
  if (name === "host-restart") {
    const by = MANAGER_WORDS[plan.manager] ?? "its service manager";
    const running = plan.jobs.length + plan.jobsMore;
    const lines = plan.mode === "drained"
      ? [
          `Restart the worker on ${host} once its jobs finish`,
          running === 0 ? `It runs no job now, so it stops taking jobs and restarts at once.` : `It stops taking jobs now and waits up to ${plural(plan.deadlineMin, "minute")} for the ${plural(running, "job")} it runs: ${jobsText(plan.jobs, plan.jobsMore)}. Past ${plural(plan.deadlineMin, "minute")} it restarts anyway, and what still runs is interrupted.`,
        ]
      : [
          `Restart the worker on ${host} now`,
          running === 0 ? "It runs no job now, so nothing is interrupted." : `It interrupts the ${plural(running, "job")} it runs, as a stop does: ${jobsText(plan.jobs, plan.jobsMore)}. A durable run recovers on its own; any other ends, and may need a re-run.`,
        ];
    return [
      ...lines,
      `Only this worker stops taking jobs: the shared queue is not paused, so other hosts go on taking them.`,
      `It then exits ${plan.exitCode}, and ${by} starts it again; this page sees it back when its start time changes.`,
      "A restart cannot be taken back, and money already spent stays spent.",
    ];
  }
  if (name === "receiver-restart") {
    return [
      `Restart the receiver on ${host}`,
      `${capital(MANAGER_WORDS[plan.manager] ?? "its service manager")} restarts it. ${plan.running ? "It is running now; a webhook that arrives while it starts is answered 503 for a few seconds." : "It is not running now, so this starts it."}`,
      "A restart cannot be taken back.",
    ];
  }
  const extra = plan.effects.includes("write-stack-files") ? ["It also writes the runtime's stack files the proxy is started from."] : [];
  return [
    `Start the egress proxy on ${host}`,
    `${host}'s worker starts its stopped proxy (${plan.engine}) after checking it is this deployment's and local to the host. Jobs behind the egress policy can reach their providers again.`,
    ...extra,
  ];
}

function byOf(ctx) {
  const name = typeof ctx.session?.name === "string" ? ctx.session.name : "";
  return /^[a-z0-9][a-z0-9._-]{0,31}$/.test(name) ? name : "console";
}

export const HOST_ACTIONS = HOST_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const req = requestOf(name, body);
    if (req.refusal) return req;
    const op = OP_OF[name];
    const got = await ctx.a.hostRequests.askHost({ host: req.host, op, phase: "plan", input: req.input, by: byOf(ctx) });
    if (got?.transport === "child") {
      // This console's own host, whose worker cannot answer a queue: the setup child, its grant and its private preview.
      if (!ctx.a.setup) return { refusal: hostReasonWords("host-takes-no-requests", { host: req.host }), status: 409 };
      const out = await ctx.a.setup.preview(got.operation, {}, { session: ctx.session, signal: ctx.signal });
      if (out?.refusal) return out;
      if (out?.unchanged) return out;
      const title = name === "host-restart" ? `Restart the worker on ${req.host} now` : out.summary?.[0];
      return { ...out, payload: { ...out.payload, transport: "child", operation: got.operation, host: req.host, op }, target: req.host, beforeDigest: sha({ host: req.host, op, child: got.operation }), afterDigest: sha({ host: req.host, op, input: req.input }), danger: name === "host-restart" || name === "receiver-restart", summary: [title, `${req.host}'s worker cannot take a request now, so this console's setup child does it here, as Set up does.`, ...(out.summary ?? []).slice(1)] };
    }
    if (got?.state === "unchanged") return { unchanged: hostReasonWords(got.reason, { host: req.host }) };
    if (got?.state !== "planned" || !got.plan || !got.digest) {
      return { refusal: hostReasonWords(got?.reason ?? "unavailable", { host: req.host, version: got?.version ?? null }), status: got?.reason === "host-did-not-answer" ? 504 : 409 };
    }
    if (name === "egress-start" && got.plan.running) return { unchanged: hostReasonWords("already-running", { host: req.host }) };
    const summary = planLines(name, req.host, got.plan, typeof ctx.now === "function" ? ctx.now() : Date.now());
    return {
      target: req.host,
      payload: { transport: "queue", host: req.host, op, input: req.input, digest: got.digest },
      beforeDigest: got.digest,
      afterDigest: sha({ host: req.host, op, input: req.input }),
      summary,
      danger: name === "receiver-restart" || (name === "host-restart" && req.input.mode === "now"),
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    if (p.transport === "child") {
      const out = await ctx.a.setup.apply(p.operation, entry, { session: ctx.session });
      if (out?.ok) ctx.a.hostRequests.note?.({ host: p.host, op: p.op });
      return out;
    }
    const got = await ctx.a.hostRequests.askHost({ host: p.host, op: p.op, phase: "apply", input: p.input, expected: p.digest, by: byOf(ctx) });
    if (got?.state === "applied") return { ok: true, state: "applied", host: p.host, op: p.op };
    const words = hostReasonWords(got?.reason ?? "unavailable", { host: p.host, version: got?.version ?? null });
    if (got?.state === "partial" || got?.state === "unknown") return { invalid: got.reason === "host-did-not-answer" ? `${p.host}'s worker did not answer in time, so whether it acted is not known; the request expires two minutes after it was asked. Look again on its page.` : words, partial: true };
    return { invalid: words };
  },
}));

const DOCTOR_UNDO = "Doctor changes nothing on the host, so there is nothing to put back; a later run replaces its result.";
const RESTART_UNDO = "A restart cannot be taken back. Jobs it interrupted are not started again by this console; a durable run recovers on its own.";
export const HOST_WRITE_RULES = Object.freeze({
  "host-doctor": { fields: ["host"], danger: false, undo: () => DOCTOR_UNDO, inverse: () => null, confirmLabel: () => "Run doctor", done: (out) => `Started doctor on ${out.target}; its result shows here when it publishes` },
  "host-restart": { fields: ["host", "mode", "deadlineMin"], danger: false, undo: () => RESTART_UNDO, inverse: () => null, confirmLabel: (out) => (out.danger ? "Restart now" : "Restart when its jobs finish"), done: (out) => `Asked ${out.target}'s worker to restart; Fleet shows it back when its start time changes` },
  "receiver-restart": { fields: ["host"], danger: true, undo: () => "A restart cannot be taken back.", inverse: () => null, confirmLabel: () => "Restart the receiver", done: (out) => `${out.target}'s service manager restarted the receiver. Connections shows its beat once it is back; one that stops again at boot drops off the list.` },
  "egress-start": { fields: ["host"], danger: false, undo: () => "Stopping the proxy is left to the host: this page cannot tell that no job still needs it.", inverse: () => null, confirmLabel: () => "Start the proxy", done: (out) => `Started the egress proxy on ${out.target}` },
});
