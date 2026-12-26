/**
 * A host's settings, changed from the console (issue #1293 PR 4, `REQ-OPERATOR-CONSOLE-ACTIONS`, `INT-HOST-REQUESTS`,
 * `INT-ENV-REGISTRY`): five person-only actions of the one action table, previewed and confirmed through the one pipeline
 * and audited through `auditedWrite` under their own names.
 *
 *   host-env-set        set a key of a host's `.env`, then restart what reads it: once its jobs finish, now, or later
 *   host-env-unset      take a key out of a host's `.env`, the same way
 *   host-setting-set    set a setting of a host's settings.json, which its worker reads at each job's start
 *   host-setting-unset  take one out
 *   console-restart     restart this console, where a service manager runs it
 *
 * The registry of keys says where each key may be changed from (`remote`: any host's worker; `local`: this console's own
 * host, through its setup child; `never`: no browser path) and whether a change widens what jobs may do, which then gets
 * its own line and a danger confirm. A secret is never sent here: its row stays write-only until sealed values. The
 * preview is the host's own plan (its value now and after, the restart and what it interrupts); the confirm sends the
 * plan's digest, refused `plan-stale` where the host's file moved since. Undo is the inverse write with the value the
 * plan saw, under the same restart.
 */
import { createHash } from "node:crypto";
import { envKeyOf, envValueProblem } from "@edgehero/pi-dispatch/env-registry";
import { HOST_PERSON_KEYS, HOST_PERSON_TEXT_MAX, hostDescriptionProblem, hostLabelsProblem, labelsFromText } from "@edgehero/pi-dispatch/host-labels";
import { HOST_SET_KEYS } from "@edgehero/pi-dispatch/runtime-settings";
import { capWidens } from "@edgehero/pi-dispatch/cap-widens";
import { ownProbes } from "../health-view.mjs";
import { PROBES_KEY, probeChangeLines, probesMoved } from "./probe-change.mjs";
import { hostReasonWords } from "./host-actions.mjs";
import { ageText } from "./panels/common.mjs";
import { envPausedCloseOf } from "./paused-close.mjs";
import { plural } from "../words.mjs";

export const HOST_SETTING_ACTION_NAMES = Object.freeze(["host-env-set", "host-env-unset", "host-setting-set", "host-setting-unset"]);
export const CONSOLE_RESTART_ACTION = "console-restart";
const OP_OF = Object.freeze({ "host-env-set": "env-set", "host-env-unset": "env-unset", "host-setting-set": "overlay-set", "host-setting-unset": "overlay-unset" });
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESTARTS = Object.freeze(["drained", "now", "later"]);
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const isEnv = (name) => name === "host-env-set" || name === "host-env-unset";
/** The settings a person takes away by emptying their field (issue #1361): the form's empty value is then the unset. Every other needs one. */
const EMPTY_UNSETS = Object.freeze([...HOST_PERSON_KEYS, "PI_BACKEND_FLOOR"]);
/** Whether it puts a value in: not one whose field was emptied. */
const sets = (name, op = null) => (name === "host-env-set" || name === "host-setting-set") && !String(op).endsWith("-unset");

/** The words for a settings refusal, the host's own reasons first (`hostReasonWords`). */
export function settingReasonWords(reason, { host = "the host", key = "this key" } = {}) {
  const own = {
    "key-unknown": `${key} is not a setting this deployment knows, so nothing was asked.`,
    "key-never": `${key} is never changed from a browser: ${envKeyOf(key)?.reason ?? "it guards the console itself"}. Nothing was asked.`,
    "key-local": envKeyOf(key)?.scripts ? `${host} takes no choice of its scripts from here: its own .env names no folders for them, or its worker is of an earlier release. Set PI_SCRIPT_ROOTS on ${host} first. Nothing was changed.` : `${key} is changed only on this console's own host, through its setup child: ${envKeyOf(key)?.reason ?? "it names something the host would read, run or mount"}. Nothing was asked of ${host}.`,
    "script-outside": `That script's real path is in none of the folders ${host} names for its scripts (PI_SCRIPT_ROOTS). Nothing was changed.`,
    "script-not-runnable": `${host} has no executable file there. Nothing was changed.`,
    "script-writable": `Another account on ${host} can change that script, or a folder above it, so it is not run there. Nothing was changed.`,
    "script-job-reach": `A job can write where that script lies on ${host}, so it is not run there. Nothing was changed.`,
    "folder-missing": `${host} has no such folder. Make it there first. Nothing was changed.`,
    "folder-own-files": `That folder holds, or lies in, files ${host} keeps for itself: pi-dispatch's own folder, a file or folder its settings name, or an account's keys. A run edits its folder in place, so choose the folder of the work alone. Nothing was changed.`,
    "key-secret": `${key} is a secret: its value is never shown or sent from this page, so nothing was asked.`,
    "invalid-value": `That is not a value ${key} takes${envKeyOf(key) ? `: ${envKeyOf(key).sentence.replace(/\.$/, "")}` : ""}. The value is not shown back, and nothing was asked.`,
    "settings-invalid": `${host}'s settings file does not load as it stands, so it is never written over. Doctor on ${host} names what to fix.`,
    "env-unsafe": `${host}'s .env could not be read as its services read it (another account can change it, or a line its loader reads differently), so it was not written.`,
  };
  return own[reason] ?? hostReasonWords(reason, { host });
}

/** What a side of a change says: its value, or that it is not set. */
const sideText = (side, { def = null } = {}) => (side?.set ? `${side.value}` : def === null ? "not set" : `not set (${def})`);

const MANAGER_WORDS = Object.freeze({ systemd: "its systemd user service", launchd: "its LaunchAgent", nssm: "its nssm service" });
const jobsText = (jobs, more) => `${jobs.map((j) => `${j.id} (${ageText(j.ageSec * 1000)})`).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;

/** The restart line of a `.env` change's preview, from the host's plan. */
function restartLines(plan, host, entry) {
  const r = plan.restart;
  if (r.mode === "live") return [`${host} reads it at its next use, so nothing restarts.`];
  const who = r.services.map((s) => (s === "worker" ? "the worker" : "the receiver")).join(" and ");
  if (r.mode === "later") return [`${capital(who)} on ${host} ${r.services.length > 1 ? "read" : "reads"} it only when ${r.services.length > 1 ? "they start" : "it starts"}, and nothing restarts now: ${host}'s page says it runs the old value until a restart.`];
  const lines = [];
  if (r.services.includes("receiver")) lines.push(`The receiver on ${host} restarts at once; a webhook that arrives while it starts is answered 503 for a few seconds.`);
  if (r.services.includes("worker")) {
    const running = plan.jobs.length + plan.jobsMore;
    lines.push(r.mode === "drained"
      ? `The worker on ${host} stops taking jobs, waits up to ${plural(r.deadlineMin, "minute")} for the jobs it runs, then restarts through ${MANAGER_WORDS[r.manager] ?? "its service manager"}; past that what still runs is interrupted. Other hosts go on taking jobs.`
      : running === 0 ? `The worker on ${host} restarts now through ${MANAGER_WORDS[r.manager] ?? "its service manager"}; it runs no job, so nothing is interrupted.` : `The worker on ${host} restarts now and interrupts the ${plural(running, "job")} it runs: ${jobsText(plan.jobs, plan.jobsMore)}. A durable run recovers on its own; any other ends.`);
  }
  void entry;
  return lines;
}
const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** What setting a machine's labels or its description does (issue #1321), said in the preview: neither is a job's setting. */
const PERSON_KEY_LINES = Object.freeze({
  hostLabels: (host) => [`${host} says its labels within a quarter of a minute, and a job that requires one it no longer has goes to a machine that has it, or is refused where none does. A job it already runs goes on.`, `Its arch: label comes from its container runtime and is not part of this list.`],
  hostDescription: (host) => [`${host} says it within a quarter of a minute. Only people see it: no job, tool or agent session is given it.`],
});

/** The preview's words for a host's settings plan: the title, what the key does, now and after, the restart, the widening. */
export function settingPlanLines(name, host, plan, { entry = null, widens = null, op = null } = {}) {
  const key = plan.key;
  const title = `${sets(name, op) ? "Set" : "Unset"} ${key} on ${host}`;
  const what = entry ? [entry.sentence] : [];
  const change = `Now: ${sideText(plan.before)}. After this: ${sideText(plan.after, { def: plan.after.set ? null : isEnv(name) ? "its default" : key in PERSON_KEY_LINES ? null : "the .env value" })}.`;
  const how = isEnv(name) ? restartLines(plan, host, entry) : PERSON_KEY_LINES[key]?.(host) ?? [`${host}'s worker applies it at the next job's start; nothing restarts.`];
  const runs = entry?.scripts && plan.after.set ? [`${host}'s worker runs it outside every sandbox, as its own account. ${host} looked at it: it is in one of its folders for scripts, nobody else can change it, and no job can reach it. It looks again before each run.`] : [];
  return [title, ...what, change, ...runs, ...how, ...(widens ? [`This widens what jobs may do: ${widens}.`] : [])];
}

function byOf(ctx) {
  const name = typeof ctx.session?.name === "string" ? ctx.session.name : "";
  return /^[a-z0-9][a-z0-9._-]{0,31}$/.test(name) ? name : "console";
}

/** The body's host, key, value and restart, read in full first, or a refusal. */
function requestOf(name, body) {
  // Exactly the action's fields, each read once: a setting has no restart, and an unset no value.
  const host = body.host, key = body.key;
  const raw = sets(name) ? body.value : undefined;
  const restartRaw = isEnv(name) ? body.restart ?? "drained" : undefined;
  // Issue #1316: the value the page's form was drawn from, for the one key whose form sends back what it did not change.
  const seen = isEnv(name) ? body.seen : undefined;
  if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
  if (isEnv(name)) {
    const entry = envKeyOf(key);
    if (!entry) return { refusal: settingReasonWords("key-unknown", { host, key: typeof key === "string" && /^[A-Z_][A-Z0-9_]{0,127}$/.test(key) ? key : "That key" }), status: 400 };
    if (entry.class === "never") return { refusal: settingReasonWords("key-never", { host, key }), status: 409 };
    if (entry.secret) return { refusal: settingReasonWords("key-secret", { host, key }), status: 409 };
    if (seen !== undefined && (key !== PROBES_KEY || typeof seen !== "string")) return { refusal: `seen is a text, and for ${PROBES_KEY} alone; nothing was changed`, status: 400 };
    if (!RESTARTS.includes(restartRaw)) return { refusal: "restart must be drained, now or later; nothing was changed", status: 400 };
    if (name === "host-env-set") {
      const value = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : raw;
      // Issue #1316: a probe's rule in its own words, which name the entry and never a path.
      const probes = key === PROBES_KEY && typeof value === "string" ? ownProbes({ [key]: value }) : null;
      if (probes?.state === "refused") return { refusal: `The worker refuses that: ${probes.why}. Nothing was changed`, status: 400 };
      if (value === "" && EMPTY_UNSETS.includes(key)) return { host, key, entry, op: "env-unset", input: { key, restart: restartRaw } };
      if (envValueProblem(key, value) !== null) return { refusal: settingReasonWords("invalid-value", { host, key }), status: 400 };
      return { host, key, entry, seen, input: { key, value, restart: restartRaw } };
    }
    return { host, key, entry, seen, input: { key, restart: restartRaw } };
  }
  if (!HOST_SET_KEYS.includes(key)) return { refusal: settingReasonWords("key-unknown", { host, key: typeof key === "string" && /^[a-zA-Z]{1,32}$/.test(key) ? key : "That setting" }), status: 400 };
  if (name === "host-setting-set") {
    const value = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : null;
    if (value === "" && EMPTY_UNSETS.includes(key)) return { host, key, entry: null, op: "overlay-unset", input: { key } };
    if (value === null || value === "" || value.length > (HOST_PERSON_KEYS.includes(key) ? HOST_PERSON_TEXT_MAX : 128) || /[\u0000-\u001f\u007f]/.test(value)) return { refusal: settingReasonWords("invalid-value", { host, key }), status: 400 };
    // Issue #1321: a machine's labels and its description say which rule a value broke; the host judges it again.
    const problem = key === "hostLabels" ? hostLabelsProblem(labelsFromText(value)) : key === "hostDescription" ? hostDescriptionProblem(value) : null;
    if (problem !== null) return { refusal: `${problem}. The value is not shown back, and nothing was asked.`, status: 400 };
    return { host, key, entry: null, input: { key, value } };
  }
  return { host, key, entry: null, input: { key } };
}

/**
 * Why a settings change widens what jobs may do, or null (issue #1456). `applies` is there where the file's own two sides do not
 * say it and what applies on that host does: a number taken out over an environment that says more, or none. Else the two
 * sides are judged, and a value put in where the file had none is a widening only where it lifts the limit.
 */
function overlayWidens(key, plan) {
  if (plan.applies) return capWidens(key, plan.applies.before, plan.applies.after);
  return plan.after.set ? capWidens(key, plan.before.set ? plan.before.value : undefined, plan.after.value) : null;
}

/** The body an Undo sends: the inverse write with the value the plan saw, under the same restart. */
function inverseOf(name, payload) {
  const b = payload?.before;
  if (!b || typeof payload.key !== "string" || typeof payload.host !== "string") return null;
  const restart = isEnv(name) ? { restart: payload.restart } : {};
  // The Undo of a change of probes is held to what that change left, as the page's own forms are.
  const seen = payload.key === PROBES_KEY && typeof payload.left === "string" ? { seen: payload.left } : {};
  if (b.set) return { action: isEnv(name) ? "host-env-set" : "host-setting-set", body: { host: payload.host, key: payload.key, value: b.value, ...seen, ...restart } };
  return { action: isEnv(name) ? "host-env-unset" : "host-setting-unset", body: { host: payload.host, key: payload.key, ...seen, ...restart } };
}

export const HOST_SETTING_ACTIONS = HOST_SETTING_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const req = requestOf(name, body);
    if (req.refusal) return req;
    const op = req.op ?? OP_OF[name];
    const got = await ctx.a.hostRequests.askHost({ host: req.host, op, phase: "plan", input: req.input, by: byOf(ctx) });
    const consoleKey = req.entry?.component.includes("console") === true;
    if (got?.transport === "child") {
      // A `local` key on this console's own host: its setup child plans and writes it, under its grant and private preview.
      if (!ctx.a.setup) return { refusal: settingReasonWords("key-local", { host: req.host, key: req.key }), status: 409 };
      // A console key is judged with this console's other settings as its next start reads them: one that would keep it
      // from starting is refused here, since the restart that follows would leave no console to undo it from.
      const bad = consoleKey && typeof ctx.a.consoleEnvCheck === "function" ? ctx.a.consoleEnvCheck(req.key, sets(name, op) ? req.input.value : null) : null;
      if (bad) return { refusal: `${req.key} cannot take that here: ${bad}. The value is not shown back, and nothing was asked.`, status: 400 };
      const out = await ctx.a.setup.preview(got.operation, { key: req.key, ...(sets(name, op) ? { value: req.input.value } : {}) }, { session: ctx.session, signal: ctx.signal });
      if (out?.refusal) return out;
      if (out?.unchanged) return { unchanged: `${req.key} on ${req.host} already reads that way, so nothing would change.` };
      const p = out.envPlan;
      const moved = req.key === PROBES_KEY ? probesMoved(req.seen, p.before, req.host) : null;
      if (moved !== null) {
        // The child holds a plan nobody will confirm.
        ctx.a.setup.cancel?.({ sessionId: ctx.session?.id, ref: out.payload?.setupRef });
        return { refusal: moved, status: 409 };
      }
      const probeLines = req.key === PROBES_KEY ? probeChangeLines(p.before, p.after) : null;
      const widens = p.widens === true ? req.entry.widens?.reason ?? "it lets jobs do more" : null;
      // The child writes the file and restarts nothing; a key of the console's own is applied by the console restarting
      // itself after the write, where a service manager runs it.
      const managed = ctx.a.consoleRestart?.managed?.() === true;
      const restartLine = consoleKey
        ? req.input.restart === "later" ? "The console reads it only when it starts; nothing restarts now, and its banner says a restart is due." : managed ? "The console restarts itself once this is written, so open pages reconnect after a few seconds." : "The console reads it only when it starts, and no service manager runs it here, so restart it on its host to use it."
        : `This console's setup child writes it and restarts nothing: ${req.entry.restart === "live" ? "it is read at its next use." : "the services that read it use it from their next start, which the host's page offers."}`;
      const summary = [`${sets(name, op) ? "Set" : "Unset"} ${req.key} on ${req.host}`, req.entry.sentence, ...(probeLines ?? [`Now: ${sideText(p.before)}. After this: ${sideText(p.after, { def: p.after.set ? null : "its default" })}.`]), restartLine, ...(widens ? [`This widens what jobs may do: ${widens}.`] : [])];
      const applies = consoleKey && req.input.restart !== "later" && managed ? "the console restarts" : req.entry.restart === "live" ? "it is read at its next use" : "it applies at the next restart";
      return { ...out, payload: { ...out.payload, transport: "child", operation: got.operation, host: req.host, op, key: req.key, restart: req.input.restart, consoleKey, before: p.before, ...(req.key === PROBES_KEY ? { left: p.after?.set ? p.after.value : "" } : {}), applies }, target: req.host, beforeDigest: sha({ host: req.host, op, key: req.key, before: p.before }), afterDigest: sha({ host: req.host, op, key: req.key, after: p.after }), summary, danger: widens !== null };
    }
    if (got?.state === "unchanged") return { unchanged: `${req.key} on ${req.host} already reads that way, so nothing would change.` };
    if (got?.state !== "planned" || !got.plan || !got.digest) {
      return { refusal: settingReasonWords(got?.reason ?? "unavailable", { host: req.host, key: req.key }), status: got?.reason === "host-did-not-answer" ? 504 : 409 };
    }
    const widens = isEnv(name) ? (got.plan.widens === true ? req.entry.widens?.reason ?? "it lets jobs do more" : null) : overlayWidens(req.key, got.plan);
    const interrupts = isEnv(name) && got.plan.restart.mode === "now" && got.plan.jobs.length + got.plan.jobsMore > 0;
    return {
      target: req.host,
      payload: { transport: "queue", host: req.host, op, input: req.input, digest: got.digest, key: req.key, ...(isEnv(name) ? { restart: req.input.restart, applies: appliesOf(got.plan) } : {}), before: got.plan.before },
      beforeDigest: got.digest,
      afterDigest: sha({ host: req.host, op, input: req.input }),
      summary: [...settingPlanLines(name, req.host, got.plan, { entry: req.entry, widens, op }), ...(isEnv(name) ? await envPausedCloseOf(ctx, req.host, got.plan.restart) : [])],
      danger: widens !== null || interrupts || (Boolean(req.entry?.scripts) && got.plan.after.set),
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    if (p.transport === "child") {
      const out = await ctx.a.setup.apply(p.operation, entry, { session: ctx.session });
      if (out?.ok && p.consoleKey && p.restart !== "later" && ctx.a.consoleRestart?.managed?.() === true) ctx.a.consoleRestart.schedule();
      return out?.ok ? { ...out, host: p.host, op: p.op } : out;
    }
    const got = await ctx.a.hostRequests.askHost({ host: p.host, op: p.op, phase: "apply", input: p.input, expected: p.digest, by: byOf(ctx) });
    if (got?.state === "applied") return { ok: true, state: "applied", host: p.host, op: p.op, effects: Array.isArray(got.effects) ? got.effects : [] };
    if (got?.state === "unchanged") return { ok: true, state: "unchanged", host: p.host, op: p.op, effects: [] };
    const words = settingReasonWords(got?.reason ?? "unavailable", { host: p.host, key: p.key });
    if (got?.state === "partial" || got?.state === "unknown") return { invalid: got.reason === "host-did-not-answer" ? `${p.host}'s worker did not answer in time, so whether it wrote ${p.key} is not known; the request expires two minutes after it was asked. Look again on its page.` : words, partial: true };
    return { invalid: words };
  },
}));

export const SETTING_EVERYWHERE_ACTION = "setting-everywhere";
const alike = (sides) => sides.every((b) => b.set === sides[0].set && (!b.set || String(b.value) === String(sides[0].value)));
const everywhereDone = (p, hosts) => `${p?.op === "overlay-unset" ? "Unset" : "Set"} ${p?.key} on ${hosts.join(", ")}; each worker applies it at the next job's start`;
/**
 * One setting of settings.json on every machine that runs (issue #1362, WorkSettingsEdit's "Apply to every machine"): the same write each
 * machine's own form asks, planned by each at the preview and bound to its plan. `snapshotOf(ctx)` reads the machines, as an integration's add does.
 */
export const makeSettingEverywhere = ({ snapshotOf }) => ({
  name: SETTING_EVERYWHERE_ACTION, kind: SETTING_EVERYWHERE_ACTION, paid: false, bulk: false, needs: ["hostRequests", "fleet"],
  async preview(body, ctx) {
    const key = body.key, unset = body.unset === "1", value = body.value;
    if (HOST_PERSON_KEYS.includes(key)) return { refusal: `${key} says what one machine is, so it is set on that machine's page. Nothing was changed.`, status: 400 };
    if (unset === (value !== undefined)) return { refusal: "Give a value, or ask to unset it, not both. Nothing was changed.", status: 400 };
    const name = unset ? "host-setting-unset" : "host-setting-set";
    // Judged once, in the words one machine's form has, before any is asked.
    const req = requestOf(name, { host: "machine", key, value });
    if (req.refusal) return req;
    const got = await snapshotOf(ctx);
    const q = got?.snapshot?.queue ?? {};
    const names = Array.isArray(got?.snapshot?.hostBudgets) ? got.snapshot.hostBudgets.map((h) => h?.name).filter((n) => typeof n === "string") : null;
    if (names === null) return { refusal: "The machines could not be read just now, so nothing was asked of one.", status: 503 };
    if (names.length === 0) return { refusal: "No machine runs now, so there is none to set it on.", status: 409 };
    const answers = await Promise.all(names.map(async (host) => ({ host, got: await ctx.a.hostRequests.askHost({ host, op: OP_OF[name], phase: "plan", input: req.input, by: byOf(ctx) }) })));
    const asks = answers.filter(({ got: a }) => a?.state === "planned" && a.plan && a.digest);
    const failed = answers.filter(({ got: a }) => a?.state !== "unchanged" && !(a?.state === "planned" && a.plan && a.digest));
    const said = failed.map(({ host, got: a }) => settingReasonWords(a?.reason ?? "unavailable", { host, key }));
    if (asks.length === 0) return failed.length === 0 ? { unchanged: `${key} reads that way on every machine already, so nothing would change.` } : { refusal: said.join(" "), status: failed.every(({ got: a }) => a?.reason === "host-did-not-answer") ? 504 : 409 };
    const widens = [...new Set(asks.map(({ got: a }) => overlayWidens(key, a.plan)).filter(Boolean))];
    const before = asks.map(({ got: a }) => a.plan.before);
    // One step back where every machine that runs is changed and all said the same: anything else is put back machine by machine.
    const whole = asks.length === names.length;
    const undo = whole && alike(before) ? { action: SETTING_EVERYWHERE_ACTION, body: before[0].set ? { key, value: String(before[0].value) } : { key, unset: "1" } } : null;
    return {
      target: asks.map(({ host }) => host).join(", "),
      payload: { key, whole, op: OP_OF[name], input: req.input, asks: asks.map(({ host, got: a }) => ({ host, digest: a.digest })), undo },
      beforeDigest: sha(asks.map(({ host, got: a }) => [host, a.digest])),
      afterDigest: sha({ op: OP_OF[name], input: req.input }),
      summary: [
        `${unset ? "Unset" : "Set"} ${key} on ${asks.map(({ host }) => host).join(", ")}`,
        ...asks.map(({ host, got: a }) => `${host}: now ${sideText(a.plan.before)}. After this: ${sideText(a.plan.after, { def: a.plan.after.set ? null : "the .env value" })}.`),
        ...answers.filter(({ got: a }) => a?.state === "unchanged").map(({ host }) => `${host} reads that way already.`),
        "Each worker applies it at the next job's start; nothing restarts.",
        ...widens.map((why) => `This widens what jobs may do: ${why}.`), ...said,
        ...(q.fleetDegraded || q.registryReadInPart === true ? ["Some machines could not be read, and are not in this."] : []),
        "A machine whose worker does not run now is not in this either.",
      ],
      danger: widens.length > 0,
    };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    const ended = await Promise.all(p.asks.map(async ({ host, digest }) => ({ host, got: await ctx.a.hostRequests.askHost({ host, op: p.op, phase: "apply", input: p.input, expected: digest, by: byOf(ctx) }).catch(() => null) })));
    const well = ({ got }) => got?.state === "applied" || got?.state === "unchanged";
    const unsure = ({ got }) => got === null || got === undefined || ["unknown", "partial"].includes(got.state);
    const words = ended.filter((e) => !well(e)).map((e) => (unsure(e) ? `Whether ${e.host} wrote ${p.key} is not known: read its settings again.` : settingReasonWords(e.got.reason ?? "unavailable", { host: e.host, key: p.key })));
    if (words.length === 0) return { ok: true };
    const text = words.join(" ");
    if (ended.some(well)) return { ok: true, did: everywhereDone(p, ended.filter(well).map((e) => e.host)), note: text, auditNote: text };
    return { invalid: text, ...(ended.some(unsure) ? { partial: true } : {}) };
  },
});

/** The console's own restart (issue #1293 PR 4): exit 75 once it has answered, which its service manager restarts. */
export const CONSOLE_RESTART_ACTIONS = [{
  name: CONSOLE_RESTART_ACTION, kind: CONSOLE_RESTART_ACTION, paid: false, bulk: false, needs: ["consoleRestart"],
  async preview(_body, ctx) {
    if (ctx.a.consoleRestart?.managed?.() !== true) return { refusal: "No service manager runs this console, so nothing would start it again after it stops. Restart it on its host; nothing was changed.", status: 409 };
    return {
      target: "console",
      payload: { restart: true },
      beforeDigest: sha({ console: "running" }),
      afterDigest: sha({ console: "restarted" }),
      summary: ["Restart this console", "It answers this confirm, ends every open page's live stream and stops, and its service manager starts it again a few seconds later with the deployment's .env as it is now. Signed-in browsers stay signed in.", "No job, queue or host is touched."],
      danger: false,
    };
  },
  async apply(_entry, ctx) {
    if (ctx.a.consoleRestart?.managed?.() !== true) return { invalid: "No service manager runs this console, so it did not stop. Restart it on its host." };
    ctx.a.consoleRestart.schedule();
    return { ok: true, state: "applied" };
  },
}];

const undoOf = (name) => (out) => {
  const inv = inverseOf(name, out.payload);
  if (!inv) return "Change it back from the same form.";
  const where = out.payload.host;
  if (out.payload.key === PROBES_KEY) return `Put the health probes of ${where} back as they were`;
  return inv.action.endsWith("-set") ? `Set ${out.payload.key} back to ${inv.body.value} on ${where}` : `Unset ${out.payload.key} again on ${where}`;
};
// Decided at the preview (the banner's words are), from what the plan said would follow the write.
const doneOf = (name) => (out) => {
  const what = `${sets(name, out.payload.op) ? "Set" : "Unset"} ${out.payload.key} on ${out.target}`;
  if (!isEnv(name)) return out.payload.key in PERSON_KEY_LINES ? `${what}; its worker says it within a quarter of a minute` : `${what}; its worker applies it at the next job's start`;
  return `${what}; ${typeof out.payload.applies === "string" ? out.payload.applies : "it applies at the next restart"}`;
};
/** What follows a `.env` write, from the host's plan, for the banner after it. */
function appliesOf(plan) {
  const r = plan?.restart;
  if (!r || r.mode === "later") return "it applies at the next restart";
  if (r.mode === "live") return "it is read at its next use";
  const who = [r.services.includes("receiver") ? "the receiver restarts" : null, r.services.includes("worker") ? (r.mode === "drained" ? "the worker restarts once its jobs finish" : "the worker restarts now") : null].filter(Boolean);
  return who.length > 0 ? who.join(" and ") : "it applies at the next restart";
}
export const HOST_SETTING_WRITE_RULES = Object.freeze({
  [SETTING_EVERYWHERE_ACTION]: {
    fields: ["key", "value", "unset"], danger: false,
    undo: (out) => (!out.payload?.undo ? `${out.payload?.whole === false ? "Not every machine is in this change" : "Machines had different values"}, so there is no single step back: change each on its own.` : out.payload.undo.body.unset ? `Unset ${out.payload.key} again on every machine` : `Set ${out.payload.key} back to ${out.payload.undo.body.value} on every machine`),
    inverse: (out) => out.payload?.undo ?? null,
    confirmLabel: (out) => (out.danger ? "Confirm the wider setting" : "Change it on each"),
    done: (out) => everywhereDone(out.payload, [out.target]),
  },
  ...Object.fromEntries(HOST_SETTING_ACTION_NAMES.map((name) => [name, {
    fields: isEnv(name) ? (name === "host-env-set" ? ["host", "key", "value", "restart", "seen"] : ["host", "key", "restart", "seen"]) : (name === "host-setting-set" ? ["host", "key", "value"] : ["host", "key"]),
    danger: false,
    undo: undoOf(name),
    inverse: (out) => inverseOf(name, out.payload),
    confirmLabel: (out) => (out.danger ? "Confirm the wider setting" : sets(name, out.payload?.op) ? "Set it" : "Unset it"),
    done: doneOf(name),
  }])),
  [CONSOLE_RESTART_ACTION]: { fields: [], danger: false, undo: () => "A restart cannot be taken back; the console comes back on its own.", inverse: () => null, confirmLabel: () => "Restart the console", done: () => "Restarting this console; this page reconnects when it is back" },
});
