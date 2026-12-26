/**
 * The GitHub App made from the console (issue #1265, closes `OQ-054`; `REQ-OPERATOR-CONSOLE-ACTIONS`,
 * `INT-CONSOLE-SETUP-HOST` "The GitHub App", `DES-GH-APP-MANIFEST-SETUP`): six person-only entries of the one action
 * table, each previewed, confirmed and audited through the one pipeline (`actions.mjs`, `auditedWrite`), over the relay
 * to `setup github --frames` on this console's own host (`setup-github-app.mjs`):
 *
 *   github-app-create        Create on GitHub. Writes NOTHING on the host: the confirm starts the setup, whose listener
 *                            serves GitHub's form, and its answer carries the form's address for this person alone; the
 *                            page opens it in a new tab, so the console's own `form-action 'self'` stays as it is. The
 *                            jobs' App (a webhook, or none for the poller) or the merge identity's (issue #834).
 *   github-app-callback      A browser that is not on the host: the address GitHub sent it back to, pasted, handed to the
 *                            setup, which checks its state and converts GitHub's code once. The address carries a
 *                            one-time code, so it is a private input (`private-inputs.mjs`): never in a ticket, a diff,
 *                            the flash, a log or an audit row.
 *   github-app-write         Write the key on <host>: the App's private key at 0600, its id and the key's path, and the
 *                            webhook secret where the `.env` has none, as `setup github` writes them, bound to the plan.
 *   github-app-installation  The installation id GitHub lists for the App, read with the App's own JWT, written.
 *   github-app-share         The App's key to another host, sealed to that host's key by the setup that holds it
 *                            (`INT-HOST-SEAL-KEY`): this console never holds the key, and Valkey only ciphertext.
 *   github-app-end           Stop the setup: its listener closes and the key it holds in memory is dropped.
 *
 * Each but the first acts on the setup its own session started (the session's id and its person): another sign-in's
 * confirm is refused. None is a tool's, an agent token's, the fleet chat's or a kept page's (`action-policy.mjs`,
 * `PAGE_UNASKABLE`), and a read-only console offers none.
 */
import { createHash } from "node:crypto";
import { hostname as osHostname } from "node:os";
import { GITHUB_APP_GATE_PERMISSIONS, GITHUB_APP_PERMISSIONS, MERGE_APP_PERMISSIONS } from "@edgehero/pi-dispatch/identity";
import { githubAppKeysOf, githubAppName, githubCallbackOf, githubWebhookUrlOf } from "@edgehero/pi-dispatch/setup-contract";
import { secretReasonWords } from "./host-secrets.mjs";
import { confirmPin, firstPin, sealPinLine } from "../seal-pins.mjs";
import { githubAppReasonWords } from "./github-app-words.mjs";

export { githubAppReasonWords };
import { ageText } from "./panels/common.mjs";

export const GITHUB_APP_ACTION_NAMES = Object.freeze(["github-app-create", "github-app-callback", "github-app-write", "github-app-installation", "github-app-share", "github-app-end"]);
const OWNER = "github-app";
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ID_RE = /^[a-f0-9]{32}$/;
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const problem = (refusal, status = 409) => ({ refusal, status });
const invalid = (text, partial = false) => ({ invalid: text, ...(partial ? { partial: true } : {}) });
const blank = (v) => v === undefined || v === null || v === "";

/** A permission map in words: "contents write, pull requests write, ...". */
const permissionWords = (map) => Object.entries(map).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ");

/**
 * What a console reached on its local network says before Create on GitHub (security review of #1265, `OQ-054`'s
 * residuals): the form and GitHub's way back cross that network in plain HTTP, as a sign-in there does, and a browser on
 * another machine is sent to its own 127.0.0.1, where whatever listens on that port takes GitHub's code.
 */
export const LAN_LINE = (host) => `This console was reached over your local network, so GitHub's form and the address GitHub sends your browser back to cross it unencrypted: anyone who can alter that traffic could change where GitHub sends its one-time code and take the App's key and secrets with it, and whatever listens on that port of your own machine's 127.0.0.1 gets the code too. The safer way is a browser on ${host}, or an ssh tunnel that forwards both this console's port and the setup's port the next step names.`;

/** A list of names in words: "A", "A and B", "A, B and C". */
const andList = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** The person a session is, for the setup's owner check. */
const ownerOf = (session) => ({ sessionId: session?.id, person: session?.name });

/**
 * The service behind the six actions. `apps` is the relay (null on a console without the host setup grant);
 * `hostRequests` the host request client (the share); `privateInputs` the one private input store (the pasted address);
 * `isAuthorized(session)` whether a session is still the operator it was; `selfHost()` this console's own host by its
 * worker's name; `lanAddress()` the console's own address on its local network, where it listens there; `pins` the seal
 * key ids this console saw per host (`seal-pins.mjs`, kept on disk, the secrets' and the sign-ins' own).
 */
export function makeGithubAppActions({ apps = null, hostRequests = null, privateInputs = null, isAuthorized = () => false, readOnly = () => false, selfHost = () => null, lanAddress = () => null, hostName = osHostname, pins = new Map(), now = Date.now } = {}) {
  const authorized = (session) => {
    try { return session?.role === "operator" && readOnly() !== true && isAuthorized(session) === true; } catch { return false; }
  };
  const self = () => {
    try { const h = selfHost(); return typeof h === "string" && WORKER_NAME_RE.test(h) ? h : null; } catch { return null; }
  };
  const hostWord = () => self() ?? "this console's host";
  const say = (reason, extra = {}) => githubAppReasonWords(reason, { host: hostWord(), holder: apps?.holder?.() ?? null, ...extra });
  const defaultName = (shape) => githubAppName(shape === "merge-identity" ? `pi-dispatch-merge-${hostName()}` : `pi-dispatch-${hostName()}`);

  /** The running setup this session started, or a refusal: no grant, none running, another session's. */
  function ownFlow(session, id) {
    if (!apps?.available?.()) return { refusal: problem(say("unavailable"), 409) };
    if (typeof id !== "string" || !ID_RE.test(id)) return { refusal: problem("id names no GitHub App setup; nothing was changed", 400) };
    const view = apps.view();
    if (!view || view.id !== id) return { refusal: problem(say("session-ended")) };
    if (!view.running) return { refusal: problem(say(view.ended === "cancelled" ? "session-ended" : view.ended ?? "session-ended")) };
    if (!apps.owns(ownerOf(session), id)) return { refusal: problem(`This GitHub App setup was started by ${view.person} in another sign-in, and only that sign-in takes its next step. Nothing was changed.`, 403) };
    return { view };
  }

  /** The start's input from the body, every field read first; "" is no value. */
  function startOf(body) {
    const shape = body.shape, url = body.webhookUrl, org = body.org, name = body.name;
    if (!["webhook", "no-webhook", "merge-identity"].includes(shape)) return problem("shape must be webhook, no-webhook or merge-identity; nothing was changed", 400);
    if (shape === "webhook" && githubWebhookUrlOf(url) === null) return problem("Give the public address of this deployment's receiver, where GitHub delivers events (http or https, one line). For a deployment without a receiver, choose No webhook. Nothing was changed.", 400);
    if (shape !== "webhook" && !blank(url)) return problem("A webhook address goes with the webhook shape alone; nothing was changed", 400);
    if (!blank(org) && (typeof org !== "string" || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(org))) return problem("An organization is its GitHub login: letters, digits and hyphens, at most 39; nothing was changed", 400);
    if (!blank(name) && (typeof name !== "string" || name.length > 64)) return problem("A name is at most 64 characters; nothing was changed", 400);
    const finalName = blank(name) ? defaultName(shape) : githubAppName(name);
    return { shape, ...(shape === "webhook" ? { webhookUrl: url } : {}), ...(blank(org) ? {} : { org }), name: finalName };
  }

  const KEY_WORDS = Object.freeze({ GITHUB_AUTH_SOURCE: "the GitHub source", GITHUB_APP_ID: "the App's id", GITHUB_APP_PRIVATE_KEY_PATH: "the App's key file", GITHUB_INGEST: "how GitHub events arrive", MERGE_APP_ID: "the merge identity's App id", MERGE_APP_PRIVATE_KEY_PATH: "the merge identity's key file" });
  const lineWords = (l) => `${l.key} (${KEY_WORDS[l.key] ?? "a setting"}): ${l.after.value}${l.before.set ? (l.before.value === l.after.value ? ", as it is now" : `, now ${l.before.value}`) : ", not set now"}.`;

  async function preview(name, body, { session, signal, lan = false } = {}) {
    // Every field the action reads, first; a pasted address leaves the body at once, whatever is refused below.
    const address = name === "github-app-callback" ? body.address : undefined;
    if (name === "github-app-callback") body.address = undefined;
    if (!authorized(session)) return problem("The GitHub App is set up by an operator's sign-in on a console that is not read-only. Nothing was changed.", 403);
    if (signal?.aborted) return problem("The preview was disconnected; nothing was changed.");
    const host = hostWord();

    if (name === "github-app-create") {
      if (!apps?.available?.()) return problem(say("unavailable"));
      const start = startOf(body);
      if (start.refusal) return start;
      if (apps.busy()) return problem(say("setup-busy"));
      const merge = start.shape === "merge-identity";
      const perms = merge ? MERGE_APP_PERMISSIONS : { ...GITHUB_APP_PERMISSIONS, ...GITHUB_APP_GATE_PERMISSIONS };
      const summary = [
        merge ? `Create the merge identity's App ${start.name} on GitHub` : `Create the GitHub App ${start.name} on GitHub`,
        start.org ? `For the organization ${start.org}.` : "For the GitHub account signed in to the browser that opens GitHub's form.",
        `It asks for ${permissionWords(perms)}.`,
        merge ? "No events and no webhook: it only approves and merges what a merge grant's gate decided, held by the worker alone." : start.shape === "webhook" ? `Its events (issues, comments, pull requests and reviews) go to ${start.webhookUrl}.` : "Its webhook is inactive: the poller brings its events.",
        `This writes nothing on ${host}. It opens GitHub's form in a new tab, from ${host}'s own address; GitHub creates the App only when you press its button there, then sends the browser back to ${host}.`,
        `If this browser is not on ${host}, GitHub's way back cannot reach ${host}: paste the address that tab ends on into this page, and it is handed to ${host}.`,
        `The key is written on ${host} only after a second Confirm, Write the key on ${host}.`,
        // Security review of #1265: said where it applies, on its own line, behind a danger confirm.
        ...(lan === true ? [LAN_LINE(host)] : []),
      ];
      return { target: host, payload: { ...start }, beforeDigest: sha({ github: "none" }), afterDigest: sha({ github: start }), summary, ...(lan === true ? { danger: true } : {}) };
    }

    const own = ownFlow(session, body.id);
    if (own.refusal) return own.refusal;
    const view = own.view;
    const id = body.id;
    const keysOf = githubAppKeysOf(view.shape);

    if (name === "github-app-callback") {
      if (view.step !== "waiting") return problem(say(view.app ? "code-used" : "session-ended"));
      const judged = githubCallbackOf(address, view.port);
      if (judged.refusal) return problem(say(judged.refusal), 400);
      if (!privateInputs) return problem(say("unavailable"), 503);
      const held = privateInputs.hold({ owner: OWNER, action: name, session, value: address, key: true, authorized, controller: new AbortController() });
      if (held.refusal) return problem(held.refusal, held.status);
      const abort = () => privateInputs.discard(held.ref);
      signal?.addEventListener("abort", abort, { once: true });
      privateInputs.held.get(held.ref).stopListening = () => signal?.removeEventListener("abort", abort);
      Object.assign(privateInputs.held.get(held.ref), { flow: id });
      return {
        target: host,
        payload: { id, privateRef: held.ref },
        beforeDigest: sha({ flow: id, step: "waiting" }),
        afterDigest: sha({ flow: id, step: "created" }),
        summary: [
          `Hand GitHub's answer to the setup on ${host}`,
          `The address you pasted carries GitHub's one-time code. ${host} checks that it is this setup's, then turns the code into the App's credentials, once; they stay in the setup on ${host} until you write them.`,
          "The address is not shown, logged or kept here.",
        ],
        ttlMs: held.expiresAt - Number(now()),
        expiresAt: held.expiresAt,
        onDiscard: () => privateInputs.discard(held.ref),
      };
    }

    if (name === "github-app-write") {
      const got = await apps.command(ownerOf(session), id, { plan: "write" });
      if (got.state !== "planned") return problem(say(got.reason));
      const p = got.plan;
      const replaces = p.lines.filter((l) => l.before.set && l.before.value !== l.after.value);
      const summary = [
        `Write the key of ${view.app?.slug ?? view.name} on ${host}`,
        `The App's private key goes to ${p.pemFile} in the deployment folder on ${host}, readable by its account alone (mode 0600), never over a file there.`,
        ...p.lines.map(lineWords),
        ...(p.webhookSecret === "write" ? ["WEBHOOK_SECRET: the webhook secret GitHub made for the App, never shown, since none is set now."] : p.webhookSecret === "kept" ? ["WEBHOOK_SECRET stays as it is: the receiver and the hooks already set verify with it, so GitHub's new one is not written."] : []),
        ...(replaces.length > 0 ? [`This replaces what ${replaces.map((l) => l.key).join(", ")} ${replaces.length === 1 ? "says" : "say"} now, which is not kept for Undo.`] : []),
        `${view.shape === "merge-identity" ? "The worker" : "The worker and the receiver"} on ${host} read these when they start: restart them from ${host}'s page once the App is installed.`,
      ];
      const keys = [...p.lines.map((l) => l.key), ...(p.webhookSecret === "write" ? ["WEBHOOK_SECRET"] : [])];
      return { target: host, payload: { id, digest: got.digest, pemFile: p.pemFile, keys }, beforeDigest: sha({ flow: id, plan: got.digest }), afterDigest: sha({ flow: id, written: p.pemFile }), summary, danger: replaces.length > 0 };
    }

    if (name === "github-app-installation") {
      const chosen = body.installation;
      if (!blank(chosen) && (typeof chosen !== "string" || !/^[1-9][0-9]{0,19}$/.test(chosen))) return problem("installation must be the installation's number; nothing was changed", 400);
      if (!["written", "installed"].includes(view.step)) return problem(say("not-written"));
      const got = await apps.command(ownerOf(session), id, { plan: "installation" });
      if (got.state !== "planned") return problem(say(got.reason));
      const list = got.plan.installations;
      let pick = null;
      if (!blank(chosen)) pick = list.find((i) => String(i.id) === chosen) ?? null;
      else if (list.length === 1 && got.plan.more === 0) pick = list[0];
      if (pick === null) {
        if (!blank(chosen)) return problem(say("installation-unknown"));
        return problem(`GitHub lists the App on more than one account: ${list.map((i) => `${i.id} (${i.account ?? "an account it does not name"})`).join(", ")}${got.plan.more > 0 ? ` and ${got.plan.more} more` : ""}. Put the one this host's jobs use in the Installation field, then preview again; nothing was changed.`, 400);
      }
      const current = got.plan.current;
      return {
        target: host,
        payload: { id, installation: pick.id, digest: got.digest },
        beforeDigest: sha({ flow: id, current }),
        afterDigest: sha({ flow: id, installation: pick.id }),
        summary: [
          `Write the installation id ${pick.id} on ${host}`,
          `GitHub lists it ${pick.account ? `for ${pick.account}` : "for an account it does not name"}; it becomes ${keysOf.inst}, which the worker mints each job's token for.`,
          current.set ? (current.value === String(pick.id) ? "It is the one set now." : `It replaces ${current.value}, set now.`) : "None is set now.",
          `The worker on ${host} reads it when it starts: restart it from ${host}'s page.`,
        ],
        danger: current.set && current.value !== String(pick.id),
      };
    }

    if (name === "github-app-share") {
      const target = body.host;
      if (typeof target !== "string" || !WORKER_NAME_RE.test(target)) return problem("host must be a worker name; nothing was changed", 400);
      if (target === self()) return problem(`The App's key is written on ${target} already, by this setup.`);
      if (!["written", "installed"].includes(view.step)) return problem(say("not-written"));
      if (!hostRequests) return problem(say("unavailable"), 503);
      let mode = "add";
      let got = await hostRequests.askHost({ host: target, op: "env-set", phase: "plan", input: { key: keysOf.inline, mode, restart: "later" }, by: byOf(session) });
      if (got?.state === "refused" && got.reason === "key-present") {
        mode = "replace";
        got = await hostRequests.askHost({ host: target, op: "env-set", phase: "plan", input: { key: keysOf.inline, mode, restart: "later" }, by: byOf(session) });
      }
      if (!authorized(session)) return problem("The sign-in ended while the host planned. Nothing was changed.", 403);
      if (got?.state !== "planned" || !got.plan || !got.digest || typeof got.sealKeyId !== "string") return problem(secretReasonWords(got?.reason ?? "unavailable", { host: target, key: keysOf.inline }), got?.reason === "host-did-not-answer" ? 504 : 409);
      if (got.plan.secret !== true || got.plan.key !== keysOf.inline || got.plan.mode !== mode) return problem("The key or mode the host planned is not the one asked for. Nothing was changed.");
      // The seal key pins on disk, a secret's and a sign-in's own (`seal-pins.mjs`): a key that is not the one pinned, or a
      // record of pins that cannot be trusted, says so on its own line behind a danger confirm; the first contact pins.
      const changed = sealPinLine(pins, target, got.sealKeyId, { now, ageText });
      firstPin(pins, target, got.sealKeyId, { now });
      return {
        target,
        payload: { id, host: target, mode, digest: got.digest, keyId: got.sealKeyId, key: keysOf.inline },
        beforeDigest: sha({ host: target, key: keysOf.inline, set: got.plan.before.set }),
        afterDigest: sha({ host: target, key: keysOf.inline, plan: got.digest }),
        summary: [
          `Copy the App's key to ${target}`,
          `The setup on ${host}, which holds the key, seals it to ${target}'s key ${got.sealKeyId} when you confirm: this console never holds it, and Valkey holds only the sealed form, removed once ${target} answers.`,
          `${target} writes it as ${keysOf.inline} and reads it when its worker starts; nothing restarts now.`,
          ...(mode === "replace" ? [`It replaces the App key ${target} holds now, which is not kept.`] : []),
          `${target} also needs the App's id${view.app ? ` (${view.app.id})` : ""} and its installation id${view.shape === "merge-identity" ? "" : ", and its GitHub source set to the App"}: set them on ${target}'s page, then restart its worker there.`,
          ...(changed ? [changed] : []),
        ],
        danger: mode === "replace" || changed !== null,
      };
    }

    if (name === "github-app-end") {
      return {
        target: host,
        payload: { id },
        beforeDigest: sha({ flow: id, running: true }),
        afterDigest: sha({ flow: id, running: false }),
        summary: [
          `Stop the GitHub App setup on ${host}`,
          `Its listener closes, and the key it holds in memory is dropped. What it wrote on ${host} stays${view.app ? `, and the App ${view.app.slug} stays on GitHub until you delete it on its settings page` : ""}.`,
        ],
      };
    }
    return problem("Unknown GitHub App action.", 400);
  }

  async function apply(name, entry, { session, lan = false } = {}) {
    const p = entry.payload ?? {};
    if (name === "github-app-callback") {
      // Redemption burns the private input even when the caller is wrong.
      const held = privateInputs?.held.get(p.privateRef)?.owner === OWNER ? privateInputs.take(p.privateRef) : null;
      if (!held) return invalid("The pasted address expired or was cancelled. Paste it and preview again; nothing was done.");
      let address = held.value?.toString("utf8") ?? null;
      held.value?.fill(0);
      held.value = null;
      try {
        if (held.session.id !== session?.id || held.action !== name || held.expiresAt <= Number(now()) || !authorized(session) || held.flow !== p.id) return invalid("The sign-in, the action or the private preview changed. Paste the address and preview again; nothing was done.");
        const got = await apps.command(ownerOf(session), p.id, { callback: address });
        address = null;
        if (got.state === "applied" && got.app) return { ok: true, state: "applied", app: { id: got.app.id, slug: got.app.slug, owner: got.app.owner } };
        return invalid(say(got.reason));
      } finally {
        address = null;
      }
    }
    if (!authorized(session)) return invalid("The sign-in ended before the confirm. Nothing was changed.");
    if (name === "github-app-create") {
      if (apps.busy()) return invalid(say("setup-busy"));
      let lanAt = null;
      try { lanAt = lan === true ? lanAddress() : null; } catch { lanAt = null; }
      const got = await apps.start({ sessionId: session.id, person: session.name, input: { ...p, ...(typeof lanAt === "string" ? { lan: lanAt } : {}) } });
      if (got.refusal) return invalid(say(got.refusal));
      return { ok: true, state: "applied", githubApp: { id: got.id, open: got.open.url, expiresAt: got.open.expiresAt } };
    }
    if (name === "github-app-end") {
      const got = apps.end(ownerOf(session), p.id);
      return got.state === "applied" ? { ok: true, state: "applied" } : invalid(say(got.reason));
    }
    if (name === "github-app-write") {
      const got = await apps.command(ownerOf(session), p.id, { write: { expected: p.digest } });
      if (got.state === "applied") return { ok: true, state: "applied" };
      if (got.state === "partial") {
        // Security review of #1265: which lines landed and which did not, by name, and what to do with the rest.
        const done = Array.isArray(got.written) ? got.written : [];
        const planned = Array.isArray(p.keys) ? p.keys : [];
        const missing = planned.filter((k) => !done.includes(k));
        const h = hostWord();
        const landed = done.length === 0 ? "none of its settings were written" : `${andList(done)} ${done.length === 1 ? "was" : "were"} written`;
        const rest = missing.length === 0 ? "" : `, and ${andList(missing)} ${missing.length === 1 ? "was" : "were"} not`;
        const where = missing.includes("WEBHOOK_SECRET") ? ` (WEBHOOK_SECRET with its write-only form in Settings, under Forges and webhooks)` : "";
        return invalid(`The key was written to ${p.pemFile} on ${h}, but the deployment's settings file refused part of the write: ${landed}${rest}. Run doctor on ${h} to see why, then set ${missing.length === 1 ? "the one" : "the ones"} not written from ${h}'s page${where}; the key file stays.`, true);
      }
      if (got.state === "unknown") return invalid(`Whether the key was written on ${hostWord()} is not known: the setup did not answer in time. Look at ${hostWord()}'s page before you try again.`, true);
      return invalid(say(got.reason));
    }
    if (name === "github-app-installation") {
      const got = await apps.command(ownerOf(session), p.id, { installation: { id: p.installation, expected: p.digest } });
      if (got.state === "applied" || got.state === "unchanged") return { ok: true, state: got.state };
      if (got.state === "unknown") return invalid(`Whether the installation id was written on ${hostWord()} is not known: the setup did not answer in time.`, true);
      return invalid(say(got.reason));
    }
    if (name === "github-app-share") {
      const owner = ownerOf(session);
      const seal = async ({ sealKey, sealKeyId, binding }) => {
        const got = await apps.command(owner, p.id, { seal: { sealKey, sealKeyId, binding } });
        if (got.state !== "applied" || !got.sealed) throw Object.assign(new Error("not sealed"), { reason: got.reason });
        return got.sealed;
      };
      const got = await hostRequests.askHost({ host: p.host, op: "env-set", phase: "apply", input: { key: p.key, mode: p.mode, restart: "later" }, expected: p.digest, by: byOf(session), secret: { keyId: p.keyId, seal } });
      if (got?.state === "applied" || got?.state === "unchanged") {
        // The person confirmed a copy sealed to this key: it is the pin from now on, a change of it said in the audit row.
        const repinned = confirmPin(pins, p.host, p.keyId, { now });
        return { ok: true, state: got.state, host: p.host, ...(repinned ? { auditNote: repinned } : {}) };
      }
      if (got?.state === "unknown" || got?.state === "partial") return invalid(`Whether ${p.host} wrote the App's key is not known (${got.reason ?? "unknown"}): look at ${p.host}'s page before you send it again.`, true);
      return invalid(secretReasonWords(got?.reason ?? "unavailable", { host: p.host, key: p.key }));
    }
    return invalid("Unknown GitHub App action.");
  }

  return { preview, apply, authorized, view: () => apps?.view?.() ?? null, available: () => apps?.available?.() === true };
}

function byOf(session) {
  const name = typeof session?.name === "string" ? session.name : "";
  return /^[a-z0-9][a-z0-9._-]{0,31}$/.test(name) ? name : "console";
}

/** The body keys each action takes, the write rules' `fields` below. */
const GITHUB_APP_FIELDS = Object.freeze({ "github-app-create": ["shape", "webhookUrl", "org", "name"], "github-app-callback": ["id", "address"], "github-app-write": ["id"], "github-app-installation": ["id", "installation"], "github-app-share": ["id", "host"], "github-app-end": ["id"] });

export const GITHUB_APP_ACTIONS = GITHUB_APP_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["githubApp"],
  // The pasted address carries GitHub's one-time code: a private input, cancelled with its HTTP response.
  private: name === "github-app-callback",
  preview(body, ctx) {
    // Every field the action takes is read here, by name, and a pasted address leaves the body at once.
    const params = Object.fromEntries(GITHUB_APP_FIELDS[name].map((field) => [field, body[field]]));
    if (name === "github-app-callback") body.address = undefined;
    return ctx.a.githubApp.preview(name, params, { session: ctx.session, signal: ctx.signal, lan: ctx.lan === true });
  },
  apply(entry, ctx) { return ctx.a.githubApp.apply(name, entry, { session: ctx.session, lan: ctx.lan === true }); },
}));

const NOTHING_WRITTEN = "Nothing was written on the host. Stop ends the setup; an App GitHub created stays on GitHub until you delete it on its settings page.";
export const GITHUB_APP_WRITE_RULES = Object.freeze({
  "github-app-create": { fields: GITHUB_APP_FIELDS["github-app-create"], danger: false, undo: () => NOTHING_WRITTEN, inverse: () => null, confirmLabel: () => "Create on GitHub", done: (out) => `Opened GitHub's form for ${out.payload.name}; nothing is written on ${out.target} until you confirm Write the key` },
  "github-app-callback": { fields: GITHUB_APP_FIELDS["github-app-callback"], danger: false, undo: () => "GitHub's code is converted once and cannot be handed over again. Stop ends the setup.", inverse: () => null, confirmLabel: (out) => `Hand it to ${out.target}`, done: (out) => `Handed GitHub's answer to ${out.target}` },
  "github-app-write": { fields: GITHUB_APP_FIELDS["github-app-write"], danger: false, undo: () => "No undo here: the key file stays, and the settings it replaced are not kept. Remove the App's lines on the host's page.", inverse: () => null, confirmLabel: (out) => `Write the key on ${out.target}`, done: (out) => `Wrote the App's key on ${out.target}; restart its worker from its page once the App is installed` },
  "github-app-installation": { fields: GITHUB_APP_FIELDS["github-app-installation"], danger: false, undo: () => "Write another installation id from the Set up page.", inverse: () => null, confirmLabel: () => "Write the installation id", done: (out) => `Wrote the installation id ${out.payload.installation} on ${out.target}` },
  "github-app-share": { fields: GITHUB_APP_FIELDS["github-app-share"], danger: false, undo: () => "No previous key is kept. Send another from the Set up page, or remove it on the host's page.", inverse: () => null, confirmLabel: (out) => (out.payload.mode === "replace" ? `Replace the key on ${out.target}` : `Copy the key to ${out.target}`), done: (out) => `Copied the App's key to ${out.target}, sealed; it reads it when its worker starts` },
  "github-app-end": { fields: GITHUB_APP_FIELDS["github-app-end"], danger: false, undo: () => "Start a new setup from Create on GitHub.", inverse: () => null, confirmLabel: () => "Stop the setup", done: (out) => `Stopped the GitHub App setup on ${out.target}` },
});
