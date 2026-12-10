/**
 * The console's host operations (issue #1293, `REQ-OPERATOR-CONSOLE-ACTIONS`, `INT-HOST-REQUESTS`): four entries of the
 * one action table, each a person's (`action-policy.mjs`), previewed and confirmed through the one pipeline
 * (`actions.mjs`), each confirm through `auditedWrite` (its row's kind the action's name):
 *
 *   host-doctor       run doctor on a host now, as its worker's scheduled run does
 *   host-restart      restart a host's worker, `drained` (with a deadline in minutes) or `now` (a danger confirm)
 *   receiver-restart  restart a host's receiver through its service manager (a danger confirm, as Setup's is)
 *   egress-start      start a host's stopped egress proxy
 *   host-leftover-remove  remove one leftover job container by its name, or every one (issue #1293 PR 6; a danger
 *                     confirm: what ran in it is gone, and it cannot be taken back)
 *   host-import-pi    import the host's own pi setup into its overlay, its packages staged (issue #1293 PR 6; a danger
 *                     confirm where it stages code that loads in every job)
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

export const HOST_ACTION_NAMES = Object.freeze(["host-doctor", "host-restart", "receiver-restart", "egress-start", "host-leftover-remove", "host-import-pi"]);
const OP_OF = Object.freeze({ "host-doctor": "doctor", "host-restart": "worker-restart", "receiver-restart": "receiver-restart", "egress-start": "egress-start", "host-leftover-remove": "leftover-remove", "host-import-pi": "import-pi" });
/** A leftover job container's name, as the host's runtime lists it (`leftoverName` in the worker's contract). */
const LEFTOVER_NAME_RE = /^pi-job-[A-Za-z0-9._-]{1,121}$/;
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
    "leftover-gone": `${host}'s runtime lists no such leftover now, so there is nothing to remove: it is gone already, or the host budget gave its room back.`,
    "leftover-held": `A job running on ${host} holds that container now, so it is not a leftover and was not removed.`,
    "no-pi-setup": `${host} has no pi setup of its own to import (its worker's account has no pi folder). Nothing was asked.`,
    "pi-literal-secret": `${host}'s pi setup keeps a key written into its models.json, and the import never copies a key into the overlay every job mounts. Move the key out of models.json on that host first; nothing was imported.`,
    "no-overlay-dir": `${host} names no global pi overlay folder, so an import there would stage nothing any job loads. Nothing was asked.`,
  };
  return own[reason] ?? SETUP_REASON_WORDS[reason] ?? `${host} answered ${reason}; nothing was changed.`;
}

/** The body's host and the operation's input, or a refusal. */
function requestOf(name, body) {
  // Every field the action takes is read first, so what a preview reads is exactly its fields, whatever it refuses.
  const host = body.host;
  const mode = name === "host-restart" ? body.mode ?? "drained" : undefined;
  const raw = name === "host-restart" ? body.deadlineMin ?? 30 : undefined;
  const leftover = name === "host-leftover-remove" ? body.name : undefined;
  const all = name === "host-leftover-remove" ? body.all : undefined;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
  if (name === "host-leftover-remove") {
    // One container by its name, or every one: never both, never neither.
    if (leftover !== undefined && all === undefined) return typeof leftover === "string" && LEFTOVER_NAME_RE.test(leftover) ? { host, input: { name: leftover } } : { refusal: "name must be a leftover job container's name; nothing was changed", status: 400 };
    if (leftover === undefined && (all === true || all === "1" || all === "true")) return { host, input: { all: true } };
    return { refusal: "name one leftover, or all; nothing was changed", status: 400 };
  }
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
  if (name === "host-leftover-remove") return leftoverLines(host, plan);
  if (name === "host-import-pi") return importLines(host, plan);
  const extra = plan.effects.includes("write-stack-files") ? ["It also writes the runtime's stack files the proxy is started from."] : [];
  return [
    `Start the egress proxy on ${host}`,
    `${host}'s worker starts its stopped proxy (${plan.engine}) after checking it is this deployment's and local to the host. Jobs behind the egress policy can reach their providers again.`,
    ...extra,
  ];
}

const VENUE_WORDS = Object.freeze({ local: "Docker", podman: "Podman", openshell: "OpenShell", "openshell-bind": "OpenShell (bind)" });
const venueText = (v) => VENUE_WORDS[v] ?? v;
const leftoverList = (rows) => rows.map((r) => `${r.name} (${venueText(r.venue)})`).join(", ");

/** A leftover removal's preview: which containers, on which runtime, what is kept, and that it cannot be taken back. */
function leftoverLines(host, plan) {
  const rows = plan.leftovers;
  return [
    plan.scope === "one" ? `Remove the leftover ${rows[0]?.name ?? "container"} on ${host}` : `Remove ${plural(rows.length, "leftover job container")} on ${host}`,
    `${host}'s runtime lists ${rows.length === 1 ? "it" : "them"} in this deployment's job namespace, and no job running there holds ${rows.length === 1 ? "it" : "any of them"}: ${leftoverList(rows)}.`,
    `${host}'s worker removes exactly ${rows.length === 1 ? "this one" : "these"} by name, asking again right before each whether a job took it since; whatever still runs inside is stopped. The host budget gives the room back within seconds of each one going.`,
    ...(plan.held > 0 ? [`${plural(plan.held, "container")} a running job holds ${plan.held === 1 ? "is" : "are"} left alone.`] : []),
    ...(plan.more > 0 ? [`${plural(plan.more, "more leftover")} ${plan.more === 1 ? "waits" : "wait"} for another Remove all: one request removes at most 32.`] : []),
    ...(plan.unread.length > 0 ? [`The runtime of ${plan.unread.map(venueText).join(" and ")} could not be listed, so a leftover there is not in this list.`] : []),
    "A container removed cannot be brought back. A sandbox and a resident service are never touched: they are not in the job namespace.",
  ];
}

/** An import's preview: what it would copy and stage, by count and name, and that what it stages loads in every job. */
function importLines(host, plan) {
  const names = (list, more) => `${list.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  const copies = [plan.models ? "models.json (definitions only)" : null, plan.skills > 0 ? plural(plan.skills, "skill") : null, plan.append ? "APPEND_SYSTEM.md" : null, plan.mcp ? "the MCP servers a job may connect" : null].filter(Boolean);
  const extensions = plan.extensions.length + plan.extensionsMore;
  const packages = plan.packages.length + plan.packagesMore;
  return [
    `Import pi packages on ${host}`,
    `${host}'s worker copies the credential-free part of its own pi setup into the overlay every job there mounts, and stages its pi packages from npm, as the import does on the host. It stops the import at ${plural(Math.round(plan.boundSec / 60), "minute")} if it has not finished.`,
    copies.length > 0 ? `It copies ${copies.join(", ")}.` : "It finds no models, skills, persona or MCP servers to copy.",
    ...(extensions > 0 ? [`Extensions that load in every job from now on: ${names(plan.extensions, plan.extensionsMore)}. Their code runs against each job's input; vet each one.`] : []),
    ...(packages > 0 ? [`Packages staged at the version the host runs, loaded in every job but those whose trigger turns packages off: ${names(plan.packages, plan.packagesMore)}.`] : []),
    ...(plan.blocked > 0 ? [`${plural(plan.blocked, "admin extension")} ${plan.blocked === 1 ? "is" : "are"} never copied: it could start paid jobs from inside one.`] : []),
    ...(plan.disabled > 0 ? [`${plural(plan.disabled, "extension")} turned off in the host's pi settings ${plan.disabled === 1 ? "stays" : "stay"} behind.`] : []),
    "Its sign-ins, settings and sessions are never copied.",
    ...(plan.running ? ["An import is going there now: confirming starts no second one."] : []),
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
    if (name === "host-import-pi" && got.plan.running) return { unchanged: `An import is already going on ${req.host}; its staged packages show on Connections when it finishes.` };
    const summary = planLines(name, req.host, got.plan, typeof ctx.now === "function" ? ctx.now() : Date.now());
    return {
      target: req.host,
      payload: { transport: "queue", host: req.host, op, input: req.input, digest: got.digest },
      beforeDigest: got.digest,
      afterDigest: sha({ host: req.host, op, input: req.input }),
      summary,
      // An import that stages code loading in every job is a widening. A removal is a danger confirm by its write rule.
      danger: name === "receiver-restart" || (name === "host-restart" && req.input.mode === "now") || (name === "host-import-pi" && got.plan.extensions.length + got.plan.extensionsMore + got.plan.packages.length + got.plan.packagesMore > 0),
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
    // A removal answers each container's outcome: said per container, whether it removed them all or not.
    if (name === "host-leftover-remove" && Array.isArray(got?.plan?.leftovers) && ["applied", "partial", "refused"].includes(got.state) && got.reason !== "plan-stale") {
      const done = leftoverOutcomes(p.host, got.plan.leftovers);
      if (got.state === "applied") return { ok: true, state: "applied", host: p.host, op: p.op, removed: got.plan.leftovers.map((r) => r.name) };
      return { invalid: done, ...(got.state === "partial" ? { partial: true } : {}) };
    }
    if (got?.state === "applied") return { ok: true, state: "applied", host: p.host, op: p.op };
    const words = hostReasonWords(got?.reason ?? "unavailable", { host: p.host, version: got?.version ?? null });
    if (got?.state === "partial" || got?.state === "unknown") return { invalid: got.reason === "host-did-not-answer" ? `${p.host}'s worker did not answer in time, so whether it acted is not known; the request expires two minutes after it was asked. Look again on its page.` : words, partial: true };
    return { invalid: words };
  },
}));

const OUTCOME_WORDS = Object.freeze({ removed: "removed", held: "left alone: a job took it since the preview", running: "not removed: its runtime would not remove it", unknown: "not known: its runtime did not answer" });
/** What a removal did, per container. */
function leftoverOutcomes(host, rows) {
  return `On ${host}: ${rows.map((r) => `${r.name} ${OUTCOME_WORDS[r.outcome] ?? "not known"}`).join("; ")}. Look again on its page.`;
}

const DOCTOR_UNDO = "Doctor changes nothing on the host, so there is nothing to put back; a later run replaces its result.";
const RESTART_UNDO = "A restart cannot be taken back. Jobs it interrupted are not started again by this console; a durable run recovers on its own.";
export const HOST_WRITE_RULES = Object.freeze({
  "host-doctor": { fields: ["host"], danger: false, undo: () => DOCTOR_UNDO, inverse: () => null, confirmLabel: () => "Run doctor", done: (out) => `Started doctor on ${out.target}; its result shows here when it publishes` },
  "host-restart": { fields: ["host", "mode", "deadlineMin"], danger: false, undo: () => RESTART_UNDO, inverse: () => null, confirmLabel: (out) => (out.danger ? "Restart now" : "Restart when its jobs finish"), done: (out) => `Asked ${out.target}'s worker to restart; Fleet shows it back when its start time changes` },
  "receiver-restart": { fields: ["host"], danger: true, undo: () => "A restart cannot be taken back.", inverse: () => null, confirmLabel: () => "Restart the receiver", done: (out) => `${out.target}'s service manager restarted the receiver. Connections shows its beat once it is back; one that stops again at boot drops off the list.` },
  "egress-start": { fields: ["host"], danger: false, undo: () => "Stopping the proxy is left to the host: this page cannot tell that no job still needs it.", inverse: () => null, confirmLabel: () => "Start the proxy", done: (out) => `Started the egress proxy on ${out.target}` },
  "host-leftover-remove": { fields: ["host", "name", "all"], danger: true, undo: () => "A removed container cannot be brought back; what ran in it ended with it.", inverse: () => null, confirmLabel: (out) => (out.payload?.input?.all ? "Remove them" : "Remove it"), done: (out) => (out.payload?.input?.all ? `Removed the leftovers on ${out.target}; the host budget gives their room back within seconds` : `Removed ${out.payload?.input?.name ?? "the leftover"} on ${out.target}; the host budget gives its room back within seconds`) },
  "host-import-pi": { fields: ["host"], danger: false, undo: () => "The import replaces the overlay's copy each time; to change what jobs load, change the host's own pi setup and import again.", inverse: () => null, confirmLabel: () => "Import", done: (out) => `Started the import on ${out.target}; its staged packages show on Connections when it finishes` },
});
