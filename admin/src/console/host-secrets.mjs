/**
 * A host's secret values, set from the console (issue #1293 PR 5, `INT-HOST-SEAL-KEY`, `INT-HOST-REQUESTS`,
 * `INT-CONSOLE-SETUP-HOST`'s private key state): three person-only actions of the one action table, previewed and
 * confirmed through the one pipeline and audited through `auditedWrite` under their own names.
 *
 *   host-secret-add       write a secret into a host's `.env` where its slot is empty, then restart what reads it
 *   host-secret-replace   overwrite a secret that is set (a danger confirm; nothing of the old value is kept for Undo)
 *   host-webhook-secret   generate a forge's webhook secret for a receiver's host (32 random bytes, hex, made here at
 *                         the confirm); with GitHub's App held on that host, the host sets the App's webhook secret too,
 *                         else the value is shown once in the confirm's answer, to paste into the forge's webhook form
 *
 * THE VALUE. The browser posts it over the console's own same-origin JSON write, as a provider key is posted; the
 * preview moves it into the console's one private input store (`private-inputs.mjs`: at most 60 seconds from receipt,
 * one key per session, never in the ticket's payload, a diff, the flash, a live event or a cache, gone on cancel, expiry,
 * sign-out and shutdown) and clears the body's field. The host's plan never sees it: it reads the slot (set or not) and
 * binds the file, the mode and the restart. At the confirm the value is sealed to the key the host's registry row
 * publishes, bound to that request's id, the host, the key and `env-set` (`host-requests-client.mjs`), and only the
 * ciphertext reaches Valkey; the buffer is zeroed once sealed.
 *
 * THE KEY. A host's seal key id is pinned here the first time a preview reads it (this console process), and a preview
 * that reads another says so on its own line behind a danger confirm: a worker whose key file was deleted makes a new
 * one at its next start, and anyone who can write Valkey could publish their own (`OQ-063`). A value is sealed only to
 * the key id its own preview showed (`seal-key-changed` otherwise, nothing sent).
 */
import { createHash, randomBytes } from "node:crypto";
import { envKeyOf, envKeyOrSlotOf, envValueProblem } from "@edgehero/pi-dispatch/env-registry";
import { settingReasonWords } from "./host-settings.mjs";
import { plural } from "./confirm-view.mjs";
import { WEBHOOK_SECRET_KEYS, ageText } from "./panels/common.mjs";
import { envPausedCloseOf } from "./paused-close.mjs";
import { confirmPin, firstPin, sealPinLine } from "../seal-pins.mjs";

export const HOST_SECRET_ACTION_NAMES = Object.freeze(["host-secret-add", "host-secret-replace", "host-webhook-secret"]);
/** The receivers' webhook secrets and the forge each is pasted into (`panels/common.mjs`, a leaf a page reads too). */
export { WEBHOOK_SECRET_KEYS };
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESTARTS = Object.freeze(["drained", "now", "later"]);
const OWNER = "host-secret";
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const problem = (refusal, status = 409) => ({ refusal, status });
const invalid = (text, partial = false) => ({ invalid: text, ...(partial ? { partial: true } : {}) });
const modeOf = (name, body) => (name === "host-secret-add" ? "add" : name === "host-secret-replace" ? "replace" : body.mode);
const MANAGER_WORDS = Object.freeze({ systemd: "its systemd user service", launchd: "its LaunchAgent", nssm: "its nssm service" });

/** The words for a secret's refusal: this module's own, then a host setting's (`settingReasonWords`). */
export function secretReasonWords(reason, { host = "the host", key = "this key" } = {}) {
  const own = {
    "no-seal-key": `${host}'s worker publishes no seal key, so no secret can be sealed to it: it is from before sealed values, or it refused its key file (its log says host_seal_key_refused). Nothing was asked.`,
    "seal-invalid": `${host}'s worker could not open the sealed value for this request, so it wrote nothing. Its key may have changed since the preview; preview it again.`,
    "seal-key-changed": `${host}'s seal key changed between the preview and the confirm, so nothing was sealed or sent. Preview it again and read the key line.`,
    "key-not-secret": `${key} is not a secret, so it is changed with the settings form and its value shown, never sealed. Nothing was asked.`,
    "key-present": `${key} is already set on ${host}. Choose Replace and preview its own confirm; nothing was changed.`,
    "key-missing": `${key} is not set on ${host}, so there is nothing to replace. Choose Add; nothing was changed.`,
    "key-shared": `Another variable of ${host}'s .env has that value already. A credit's key is one login's alone, so nothing was written.`,
    "app-hook-failed": `${host} wrote ${key}, but GitHub did not take it as the App's webhook secret, so the receiver was not restarted and goes on with the secret GitHub signs with.`,
    "invalid-value": `That is not a value ${key} can take: at most 4 KiB, one line, no space at either end and no control character or single quote. The value is not shown back, and nothing was asked.`,
  };
  return own[reason] ?? settingReasonWords(reason, { host, key });
}

function byOf(session) {
  const name = typeof session?.name === "string" ? session.name : "";
  return /^[a-z0-9][a-z0-9._-]{0,31}$/.test(name) ? name : "console";
}

/** The restart a secret's plan says, in words: what restarts on the host once the value is written. */
function restartLines(plan, host) {
  const r = plan.restart;
  if (r.mode === "live") return [`${host} reads it at its next use, so nothing restarts.`];
  const who = r.services.map((s) => (s === "worker" ? "the worker" : "the receiver")).join(" and ");
  if (r.mode === "later") return [`${who.charAt(0).toUpperCase()}${who.slice(1)} on ${host} ${r.services.length > 1 ? "read" : "reads"} it only when ${r.services.length > 1 ? "they start" : "it starts"}, and nothing restarts now: ${host}'s page says it runs the old value until a restart.`];
  const lines = [];
  if (r.services.includes("receiver")) lines.push(`The receiver on ${host} restarts at once; a webhook that arrives while it starts is answered 503 for a few seconds.`);
  if (r.services.includes("worker")) {
    const running = plan.jobs.length + plan.jobsMore;
    lines.push(r.mode === "drained"
      ? `The worker on ${host} stops taking jobs, waits up to ${plural(r.deadlineMin, "minute")} for the jobs it runs, then restarts through ${MANAGER_WORDS[r.manager] ?? "its service manager"}.`
      : running === 0 ? `The worker on ${host} restarts now; it runs no job, so nothing is interrupted.` : `The worker on ${host} restarts now and interrupts the ${plural(running, "job")} it runs: ${plan.jobs.map((j) => `${j.id} (${ageText(j.ageSec * 1000)})`).join(", ")}${plan.jobsMore > 0 ? ` and ${plan.jobsMore} more` : ""}.`);
  }
  return lines;
}

/** What follows a secret's write, from the host's plan, for the banner after it. */
function appliesOf(plan) {
  const r = plan?.restart;
  if (!r || r.mode === "later") return "it applies at the next restart";
  if (r.mode === "live") return "it is read at its next use";
  return [r.services.includes("receiver") ? "the receiver restarts" : null, r.services.includes("worker") ? (r.mode === "drained" ? "the worker restarts once its jobs finish" : "the worker restarts now") : null].filter(Boolean).join(" and ") || "it applies at the next restart";
}

/**
 * What a partial or unknown answer to a secret's write says: what the host is known to have done, and what is not known,
 * of the receiver and of GitHub's App, and what to do. Never the value.
 */
function outcomeWords(got, { host, key, appHook, effects, generated, forge }) {
  const paste = generated ? ` The value is below, once: ${appHook ? "it goes into the App's webhook settings" : `it goes into ${forge}'s webhook form for this receiver`}.` : "";
  if (got.state === "partial" && got.reason === "app-hook-failed") return `${host} wrote ${key}, but GitHub did not take it as the App's webhook secret, so ${host}'s receiver was not restarted and goes on verifying with the secret GitHub still signs with. Set the App's webhook secret to ${generated ? "the value below" : "the value you typed"}, then restart the receiver from ${host}'s page.${generated ? " It is shown here once." : ""}`;
  if (got.state === "partial") {
    const app = appHook ? (effects.includes("set-app-hook") ? " GitHub's App was set to it too." : " Whether GitHub's App was set to it is not known.") : "";
    return `${host} wrote ${key}, but its receiver's restart did not finish (${got.reason}), so whether the receiver verifies with it yet is not known: restart the receiver from ${host}'s page.${app}${paste}`;
  }
  const why = got.reason === "host-did-not-answer" ? `${host}'s worker did not answer in time; the request expires two minutes after it was asked` : `${host}'s answer could not be read (${got.reason ?? "unknown"})`;
  return `Whether ${host} wrote ${key} is not known: ${why}. If it did, its receiver verifies with it from its restart${appHook ? ", and whether GitHub's App was set to it is not known either" : ""}; ${host}'s page says whether the receiver restarted.${paste}`;
}

/**
 * The service behind the three actions. `hostRequests` is the console's host request client; `privateInputs` the one
 * private input store; `isAuthorized(session)` whether a session is still the signed-in operator it was (asked on every
 * sweep and again at the confirm); `pins` the seal key ids seen per host (`seal-pins.mjs`, kept on disk); `readReceivers()` the live
 * receivers' published status (`readReceiverStatus`: `{ hosts: [{ name, forges }], complete }`), for the GitHub App's one
 * webhook secret.
 */
export function makeHostSecrets({ hostRequests, privateInputs, isAuthorized = () => false, readOnly = () => false, now = Date.now, random = randomBytes, pins = new Map(), readReceivers = async () => null } = {}) {
  const authorized = (session) => {
    try { return session?.role === "operator" && readOnly() !== true && isAuthorized(session) === true; } catch { return false; }
  };
  /**
   * The pin's line for a key id read now: null where it is the one this console saw (or the first it ever sees). The pins
   * are kept on disk (`seal-pins.mjs`, issue #1293 PR 6b), so a restart forgets none.
   */
  const pinLine = (host, keyId) => sealPinLine(pins, host, keyId, { now, ageText });

  /**
   * The live receivers other than `host` that serve GitHub's deliveries, which the App's one webhook secret would also
   * have to reach: `{ refusal }` naming them, or one saying they are not known, else `{}` where there are none.
   */
  async function otherGithubReceivers(host) {
    let read = null;
    try { read = await readReceivers(); } catch { read = null; }
    const hosts = Array.isArray(read?.hosts) ? read.hosts : null;
    if (hosts === null || read.complete !== true || hosts.some((h) => h?.unreadable === true)) return { refusal: `Which receivers serve GitHub's deliveries could not be read just now, and the GitHub App has one webhook secret, so ${host} was not asked: a new one set from here could stop another receiver verifying them. Try again once the receivers' status reads.` };
    const others = hosts.filter((h) => h?.name !== host && Array.isArray(h?.forges) && h.forges.includes("github")).map((h) => h.name).filter((n) => typeof n === "string" && WORKER_NAME_RE.test(n)).sort();
    if (others.length === 0) return {};
    const named = others.length === 1 ? others[0] : `${others.slice(0, -1).join(", ")} and ${others.at(-1)}`;
    return { refusal: `The GitHub App has one webhook secret, and ${named}'s receiver${others.length === 1 ? " serves" : "s serve"} GitHub's deliveries too, so a new one set from ${host} would leave ${others.length === 1 ? "it" : "them"} refusing every delivery. Nothing was asked: this form changes one host and the App together.` };
  }

  /** The body read in full first, or a refusal; never the value in a refusal. */
  function requestOf(name, body) {
    const host = body.host, key = body.key;
    const mode = modeOf(name, body);
    const restart = name === "host-webhook-secret" ? "now" : body.restart ?? "drained";
    const raw = name === "host-webhook-secret" ? undefined : body.value;
    // The body's reference to the value goes at once, whatever is refused below (as a provider key's does).
    if (name !== "host-webhook-secret") body.value = undefined;
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return problem("host must be a worker name; nothing was changed", 400);
    if (mode !== "add" && mode !== "replace") return problem("mode must be add or replace; nothing was changed", 400);
    if (!RESTARTS.includes(restart)) return problem("restart must be drained, now or later; nothing was changed", 400);
    const entry = name === "host-webhook-secret" ? (Object.hasOwn(WEBHOOK_SECRET_KEYS, key) ? envKeyOf(key) : null) : envKeyOrSlotOf(key);
    const named = typeof key === "string" && /^[A-Z_][A-Z0-9_]{0,127}$/.test(key) ? key : "That key";
    if (!entry) return problem(name === "host-webhook-secret" ? `${named} is not a receiver's webhook secret; nothing was changed.` : settingReasonWords("key-unknown", { host, key: named }), 400);
    if (entry.class === "never") return problem(settingReasonWords("key-never", { host, key }), 409);
    if (!entry.secret || entry.class !== "remote") return problem(secretReasonWords("key-not-secret", { host, key }), 409);
    if (name === "host-webhook-secret") return { host, key, mode, restart, entry, value: null };
    // A single quote is a line no POSIX `.env` writer here takes (`renderEnvValue`); the host would refuse it at the apply.
    if (typeof raw !== "string" || envValueProblem(key, raw, { secret: true }) !== null || raw.includes("'")) return problem(secretReasonWords("invalid-value", { host, key }), 400);
    return { host, key, mode, restart, entry, value: raw };
  }

  async function preview(name, body, { session, signal } = {}) {
    if (!authorized(session)) return problem("Setting a host's secret needs an operator's sign-in on a console that is not read-only. Nothing was changed.", 403);
    if (signal?.aborted) return problem("The preview was disconnected. Enter the value again; nothing was changed.");
    const req = requestOf(name, body);
    if (req.refusal) return req;
    let held = null;
    if (req.value !== null) {
      held = privateInputs.hold({ owner: OWNER, action: name, session, value: req.value, key: true, authorized, controller: new AbortController() });
      req.value = undefined;
      if (held.refusal) return problem(held.refusal, held.status);
      const abort = () => privateInputs.discard(held.ref);
      signal?.addEventListener("abort", abort, { once: true });
      privateInputs.held.get(held.ref).stopListening = () => signal?.removeEventListener("abort", abort);
      if (signal?.aborted) abort();
    }
    let keep = false;
    try {
      const got = await hostRequests.askHost({ host: req.host, op: "env-set", phase: "plan", input: { key: req.key, mode: req.mode, restart: req.restart }, by: byOf(session) });
      if (!authorized(session)) return problem("The sign-in ended while the host planned. Nothing was changed.", 403);
      if (held && (!privateInputs.held.has(held.ref) || held.expiresAt <= now())) return problem("The value expired or was cancelled while the host planned. Enter it again; nothing was changed.");
      if (got?.state !== "planned" || !got.plan || !got.digest) return problem(secretReasonWords(got?.reason ?? "unavailable", { host: req.host, key: req.key }), got?.reason === "host-did-not-answer" ? 504 : 409);
      const p = got.plan;
      if (p.secret !== true || p.key !== req.key || p.mode !== req.mode || typeof got.sealKeyId !== "string" || (p.appHook === true && req.key !== "WEBHOOK_SECRET")) return problem("The key or mode the host planned is not the one asked for. Nothing was changed.");
      // The GitHub App's webhook secret (security review of #1293 PR 5): a host that holds the App sets it to the same value,
      // typed or made here, so GitHub and this receiver agree. The App has ONE webhook secret, so where another live
      // receiver serves GitHub's deliveries, or which ones do is not known, nothing is asked: setting it from one host would
      // leave the other refusing every delivery, with nothing on its page to say why.
      const appHook = req.key === "WEBHOOK_SECRET" && p.appHook === true;
      if (appHook) {
        const others = await otherGithubReceivers(req.host);
        if (others.refusal) return problem(others.refusal, 409);
      }
      const keyId = got.sealKeyId;
      const changed = pinLine(req.host, keyId);
      firstPin(pins, req.host, keyId, { now });
      const webhook = name === "host-webhook-secret";
      const forge = WEBHOOK_SECRET_KEYS[req.key] ?? null;
      const widens = p.widens === true ? req.entry.widens?.reason ?? "it lets jobs do more" : null;
      const interrupts = p.restart.mode === "now" && p.jobs.length + p.jobsMore > 0;
      const verb = webhook ? (req.mode === "replace" ? "Generate a new" : "Generate") : req.mode === "replace" ? "Replace" : "Add";
      const summary = [
        `${verb} ${req.key} on ${req.host}`,
        req.entry.sentence,
        `Now: ${p.before.set ? "set" : "not set"}. After this: set; the value is never shown here${webhook && !appHook ? " but once, after you confirm" : ""}.`,
        ...(req.mode === "replace" ? ["The value there now is overwritten and is not kept for Undo."] : []),
        ...(appHook ? [`${req.host} holds this deployment's GitHub App and no other receiver serves GitHub's deliveries, so it also sets the App's webhook secret to ${webhook ? "the same value" : "this value"}, and GitHub signs with it from then on.${webhook ? " The value is never shown unless GitHub does not take it." : ""}`] : []),
        ...(webhook && !appHook ? [`The console makes 32 random bytes for it when you confirm and shows them once, with Copy: paste them into ${forge}'s webhook form for this receiver. They are never shown again.${req.mode === "replace" ? ` Until ${forge} has them, its deliveries are refused.` : ""}`] : []),
        `The value is sealed to ${req.host}'s key ${keyId} when you confirm; Valkey holds only the sealed form, and the request is removed once ${req.host} answers.`,
        ...restartLines(p, req.host),
        ...(await envPausedCloseOf({ a: { hostRequests } }, req.host, p.restart)),
        ...(changed ? [changed] : []),
        ...(widens ? [`This widens what jobs may do: ${widens}.`] : []),
      ];
      const payload = { host: req.host, key: req.key, mode: req.mode, restart: req.restart, applies: appliesOf(p), appHook, ...(webhook ? { digest: got.digest, keyId } : { privateRef: held.ref }) };
      // `envKey`, never `key`: the store's `key` is the one-key-per-session mark.
      if (held) Object.assign(privateInputs.held.get(held.ref), { digest: got.digest, keyId, host: req.host, envKey: req.key, mode: req.mode, restart: req.restart });
      const ttlMs = held ? held.expiresAt - now() : undefined;
      if (held && ttlMs <= 0) return problem("The value expired while the host planned. Enter it again; nothing was changed.");
      keep = true;
      return {
        target: req.host,
        payload,
        beforeDigest: sha({ host: req.host, key: req.key, set: p.before.set }),
        afterDigest: sha({ host: req.host, key: req.key, mode: req.mode, plan: got.digest }),
        summary,
        danger: req.mode === "replace" || widens !== null || interrupts || changed !== null,
        ...(held ? { ttlMs, expiresAt: held.expiresAt, onDiscard: () => privateInputs.discard(held.ref) } : {}),
      };
    } finally {
      if (held && !keep) privateInputs.discard(held.ref);
    }
  }

  async function apply(name, entry, { session } = {}) {
    const p = entry.payload ?? {};
    let value = null;
    let keyId = p.keyId ?? null;
    let digest = p.digest ?? null;
    try {
      if (name === "host-webhook-secret") {
        if (!authorized(session)) return invalid("The sign-in ended before the confirm. Nothing was sent.");
        // Made here, at the confirm, by the console: 32 random bytes as hex. Held only until it is sealed, and shown once
        // in this answer where the host keeps no App to set it in.
        value = Buffer.from(random(32).toString("hex"), "utf8");
      } else {
        // Redemption burns the private input even when the caller is wrong.
        const held = privateInputs.held.get(p.privateRef)?.owner === OWNER ? privateInputs.take(p.privateRef) : null;
        if (!held) return invalid("The value expired or was cancelled. Enter it and preview again; nothing was sent.");
        value = held.value;
        held.value = null;
        if (held.session.id !== session?.id || held.action !== name || held.expiresAt <= now() || !authorized(session) || held.host !== p.host || held.envKey !== p.key || held.mode !== p.mode) return invalid("The sign-in, the action or the private preview changed. Enter the value and preview again; nothing was sent.");
        keyId = held.keyId;
        digest = held.digest;
      }
      // The generated value's one copy for the answer (a string: best effort ends here), where it may be shown.
      const generated = name === "host-webhook-secret" ? value.toString("utf8") : null;
      const appHook = p.appHook === true && p.key === "WEBHOOK_SECRET";
      const input = { key: p.key, mode: p.mode, restart: p.restart, ...(appHook ? { appHook: true } : {}) };
      // askHost seals the buffer to the row's key (it must still be `keyId`) and zeroes it.
      const got = await hostRequests.askHost({ host: p.host, op: "env-set", phase: "apply", input, expected: digest, by: byOf(session), secret: { value, keyId } });
      value = null;
      const effects = Array.isArray(got?.effects) ? got.effects : [];
      const forge = appHook ? "GitHub" : WEBHOOK_SECRET_KEYS[p.key] ?? null;
      if (got?.state === "applied" || got?.state === "unchanged") {
        // The person confirmed a write sealed to this key: it is the pin from now on, a change of it said in the audit row.
        const repinned = confirmPin(pins, p.host, keyId, { now });
        return { ok: true, state: got.state, host: p.host, op: "env-set", effects, ...(repinned ? { auditNote: repinned } : {}), ...(generated !== null && !appHook && got.state === "applied" ? { secretShown: { host: p.host, key: p.key, forge, value: generated, written: "yes" } } : {}) };
      }
      // Partial or unknown: the host writes the .env first, so the value may be there (partial: it is), and a value made
      // here that nobody saw would leave the forge refusing every delivery. It is shown once on any such answer, with what
      // is known and not known of the receiver and of GitHub's side (security review of #1293 PR 5); never on a refusal,
      // which wrote nothing. A typed value is the person's own, so only the words go back.
      if (got?.state === "partial" || got?.state === "unknown") {
        const said = outcomeWords(got, { host: p.host, key: p.key, appHook, effects, generated: generated !== null, forge });
        return { ...invalid(said, true), ...(generated !== null ? { secretShown: { host: p.host, key: p.key, forge, value: generated, written: got.state === "partial" ? "yes" : "maybe" } } : {}) };
      }
      return invalid(secretReasonWords(got?.reason ?? "unavailable", { host: p.host, key: p.key }));
    } finally {
      value?.fill?.(0);
    }
  }

  return { preview, apply, pins, authorized };
}

export const HOST_SECRET_ACTIONS = HOST_SECRET_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests", "hostSecrets"],
  // Private input (`INT-CONSOLE-SETUP-HOST`): the preview is cancelled with its HTTP response, and has a Cancel route.
  // Generate secret holds none (its value is made at the confirm), so it is an ordinary action.
  private: name !== "host-webhook-secret",
  // Generate secret's value goes back once to the confirm that made it, on a refusal too where the write may have landed.
  answersOnce: name === "host-webhook-secret",
  preview(body, ctx) {
    // Every field the action takes is read here, and the body's reference to the value goes at once (as a provider key's).
    const params = name === "host-webhook-secret" ? { host: body.host, key: body.key, mode: body.mode } : { host: body.host, key: body.key, value: body.value, restart: body.restart };
    if (name !== "host-webhook-secret") body.value = undefined;
    return ctx.a.hostSecrets.preview(name, params, { session: ctx.session, signal: ctx.signal });
  },
  apply(entry, ctx) { return ctx.a.hostSecrets.apply(name, entry, { session: ctx.session }); },
}));

const NO_UNDO = "No previous value is kept, so this is not undone here: set another value through a separately confirmed Replace.";
export const HOST_SECRET_WRITE_RULES = Object.freeze({
  "host-secret-add": { fields: ["host", "key", "value", "restart"], danger: false, undo: () => NO_UNDO, inverse: () => null, confirmLabel: (out) => (out.danger ? "Confirm adding it" : "Add the secret"), done: (out) => `Added ${out.payload.key} on ${out.payload.host}; ${out.payload.applies}` },
  "host-secret-replace": { fields: ["host", "key", "value", "restart"], danger: true, undo: () => NO_UNDO, inverse: () => null, confirmLabel: () => "Replace the secret", done: (out) => `Replaced ${out.payload.key} on ${out.payload.host}; ${out.payload.applies}` },
  "host-webhook-secret": { fields: ["host", "key", "mode"], danger: false, undo: () => "Generate another through Replace; the forge then needs the new one too.", inverse: () => null, confirmLabel: (out) => (out.payload.mode === "replace" ? "Generate a new one" : "Generate it"), done: (out) => `Generated ${out.payload.key} on ${out.payload.host}; ${out.payload.applies}` },
});
