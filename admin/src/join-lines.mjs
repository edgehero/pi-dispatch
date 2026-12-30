/**
 * The lines of Add a machine and the password each machine has for Valkey (issue #1762, `INT-JOIN-CODE`, `INT-VALKEY-MACHINES`), for a
 * console on Valkey's own machine: the list of who has one stands there (`valkey-machines.json`), and Valkey is only ours to change there.
 *
 * WHO CAN. A person who may set this machine up (`--host-setup`), on a console that may change things, where Valkey lets its connection make
 * users. `cannot()` says which of these is missing, and the page then has the steps by hand.
 *
 * A CODE is kept in this process alone and never written, logged or audited: the page an operator opens again shows it, and after a restart of
 * the console the line that waits is told without its code. Each operator of this console sees it: whoever may see a line may make one.
 *
 * WHAT A NEW MACHINE GETS is this machine's own files and limits as they stand now (`join.mjs` says which): never a key, a path or a label.
 *
 * A KEY IS SENT, NOT KEPT: read from this deployment's `.env` at the Confirm, sealed to the machine it is for, and gone from memory after.
 */
import * as nodeFs from "node:fs";
import { networkInterfaces } from "node:os";
import { joinBoxOf, shownCode } from "@edgehero/pi-dispatch/join-code";
import { flattenPem } from "@edgehero/pi-dispatch/env-registry";
import { JOIN_ENV_KEYS, JOIN_FILES, JOIN_SETTINGS_KEYS } from "@edgehero/pi-dispatch/join-parts";
import { providerKeyNames } from "@edgehero/pi-dispatch/provider-key-names";
import { JOINED_PREFIX, JOIN_LINES_MAX, dropMachines, giveMachineItsOwn, keepMachines, machinesPath, makeJoinLine, mayMakeUsers, readMachines } from "@edgehero/pi-dispatch/valkey-machines";
import { confirmPin, firstPin, sealPinLine } from "./seal-pins.mjs";

/** How long a machine that came stands on Add a machine as new. */
export const JOIN_NEW_MS = 24 * 60 * 60_000;
const FILE_MAX = 2 * 1024 * 1024;

/** Why no line is made here, in the words a refusal and the page share. */
export const CANNOT_WORDS = Object.freeze({
  "read-only": "This console is read-only, so it adds no machine.",
  elsewhere: "A line is made on the machine that has the queue. This console runs on another one.",
  "no-grant": "This console may not set its machine up, so it makes no line.",
  "list-unread": "valkey-machines.json on this machine could not be read, so no line is made until it can.",
  "valkey-refuses": "This Valkey lets nobody add a password from here. It is not one that pi-dispatch started.",
  "valkey-unread": "Valkey did not answer just now, so no line is made. Reload to try again.",
});

/** An address of this machine on a private network, the likeliest first: what "Let them in" proposes. */
export function privateAddresses(interfaces = networkInterfaces) {
  let all = [];
  try { all = Object.entries(interfaces()).flatMap(([name, list]) => (list ?? []).filter((i) => i?.family === "IPv4" && !i.internal && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(i.address)).map((i) => [name, i.address])); } catch { return []; }
  // A bridge of Docker, Podman or a virtual machine is an address no other computer reaches.
  return all.filter(([name]) => !/^(?:docker|br-|veth|virbr|podman|cni|bridge|vmnet|lxc)/.test(name)).map(([, address]) => address).slice(0, 8);
}

/** The address of the line: what the new machine reaches Valkey at, as short as it can be said. Null where it listens on its own machine alone. */
export function lineAddress(at) {
  const host = at.local ? at.listen : at.host;
  if (!host) return null;
  const shown = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host, port = Number(at.port) === 6379 ? "" : `:${at.port}`, db = at.db === null || at.db === undefined ? "" : `/${at.db}`;
  return `${/^(?:rediss|valkeys)$/.test(at.scheme) ? `${at.scheme}://` : ""}${shown}${port}${db}`;
}

/** What each git host's account is on a machine: `plain` settings, and the one `secret`. `last` is written after the secret, so a machine never has half of it. */
const FORGE_SETS = Object.freeze({
  gitlab: { secret: "GITLAB_TOKEN", plain: ["GITLAB_URL"] },
  forgejo: { secret: "FORGEJO_TOKEN", plain: ["FORGEJO_URL", "FORGEJO_BOT_ID"] },
  azure: { secret: "AZURE_TOKEN", plain: ["AZURE_ORG_URL"] },
});
const GITHUB_KEYS = ["GITHUB_AUTH_SOURCE", "GITHUB_PAT", "GITHUB_PAT_VAR", "GITHUB_APP_ID", "GITHUB_APP_INSTALLATION_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_PRIVATE_KEY_PATH"];
const FORGE_KEYS = Object.values(FORGE_SETS).flatMap((s) => [s.secret, ...s.plain]);

/**
 * What this machine holds and can send, `[{ id, kind: "provider" | "forge", name, secret, plain: [[key, value]], file? }]`, never a value of a
 * secret. `env` is the deployment's `.env` and `providers` those to look for. GitHub's own `gh` login is a person's whole account and stays.
 */
export function sendableOf(env, providers) {
  const has = (key) => typeof env[key] === "string" && env[key] !== "";
  const plain = (keys) => keys.filter(has).map((key) => [key, env[key]]);
  const out = [], seen = new Set();
  for (const provider of providers) {
    const secret = providerKeyNames(provider).find((key) => has(key) && !seen.has(key));
    if (secret) { seen.add(secret); out.push({ id: `provider:${provider}`, kind: "provider", name: provider, secret, plain: [] }); }
  }
  if (env.GITHUB_AUTH_SOURCE === "app" && has("GITHUB_APP_ID") && (has("GITHUB_APP_PRIVATE_KEY") || has("GITHUB_APP_PRIVATE_KEY_PATH"))) {
    out.push({ id: "forge:github", kind: "forge", name: "github", secret: "GITHUB_APP_PRIVATE_KEY", ...(has("GITHUB_APP_PRIVATE_KEY") ? {} : { file: env.GITHUB_APP_PRIVATE_KEY_PATH }), plain: plain(["GITHUB_APP_ID", "GITHUB_APP_INSTALLATION_ID", "GITHUB_AUTH_SOURCE"]) });
  } else if (env.GITHUB_AUTH_SOURCE === "pat" && has("GITHUB_PAT") && !has("GITHUB_PAT_VAR")) out.push({ id: "forge:github", kind: "forge", name: "github", secret: "GITHUB_PAT", plain: plain(["GITHUB_AUTH_SOURCE"]) });
  for (const [name, set] of Object.entries(FORGE_SETS)) if (has(set.secret)) out.push({ id: `forge:${name}`, kind: "forge", name, secret: set.secret, plain: plain(set.plain) });
  return out;
}

const refuse = (refusal, status = 409) => ({ refusal, status });

/**
 * `at()` is `valkeyAtOf`'s answer, `readEnv(keys)` this deployment's `.env` as its services read it, `providers()` the ones to look for a key of,
 * `hostRequests` and `pins` the console's own. Nothing here throws to its caller but what a test should see.
 */
export function makeJoinLines({ redis, paths, at, hostSetup = () => false, readOnly = () => false, readEnv, providers = () => [], hostRequests = null, pins = new Map(), interfaces = networkInterfaces, fs = nodeFs, uid = process.geteuid?.(), now = Date.now, random, log = () => {}, tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone }) {
  const path = machinesPath(paths.triggersPath), codes = new Map(), sent = new Map(), files = { fs, uid, ...(random ? { random } : {}) };
  let mayAt = -Infinity, may = null;
  const kept = redis && !readOnly() ? keepMachines({ client: redis, path, log, now, fs, uid }) : null;

  /** Why no line is made here: `null`, or `read-only`, `elsewhere`, `no-grant`, `list-unread`, `valkey-refuses`, `valkey-unread`. */
  async function cannot() {
    const place = at();
    if (place.unread || !redis) return "valkey-unread";
    if (!place.here) return "elsewhere";
    if (readOnly()) return "read-only";
    if (!hostSetup()) return "no-grant";
    if (readMachines(path, files).unread) return "list-unread";
    if (now() - mayAt > 60_000 || may?.reason === "unread") { may = await mayMakeUsers(redis); mayAt = now(); }
    return may.ok ? null : may.reason === "refused" ? "valkey-refuses" : "valkey-unread";
  }

  const textOf = (file) => {
    try { const st = fs.statSync(file); return st.isFile() && st.size <= FILE_MAX ? String(fs.readFileSync(file, "utf8")) : { unread: true }; } catch (error) { return error?.code === "ENOENT" ? null : { unread: true }; }
  };
  /** This deployment's `.env`, or null where it does not read just now. */
  const envNow = (keys) => { try { return readEnv(keys); } catch { return null; } };
  /** What the box holds: `{ settings }`, or `{ unread: file }` where one of this machine's own files does not read, since a machine without it would differ. */
  function settingsNow() {
    const from = at().self, out = { v: 1, from, tz: null, files: {}, env: {}, settings: {} };
    const read = envNow([...JOIN_ENV_KEYS, "TZ", "PI_SETTINGS_FILE"]);
    if (read === null || (read.unread ?? []).length > 0) return { unread: ".env" };
    for (const key of JOIN_ENV_KEYS) if (typeof read.env[key] === "string" && read.env[key] !== "") out.env[key] = read.env[key];
    out.tz = read.env.TZ || tz();
    const places = { triggers: paths.triggersPath, projects: paths.projectsPath, scopedLimits: paths.scopedLimitsPath, pauseWindows: paths.pauseWindowsPath };
    for (const key of Object.keys(JOIN_FILES)) {
      const text = typeof places[key] === "string" ? textOf(places[key]) : null;
      if (text?.unread) return { unread: JOIN_FILES[key] };
      if (text !== null) out.files[key] = text;
    }
    const own = read.env.PI_SETTINGS_FILE ? textOf(read.env.PI_SETTINGS_FILE) : null;
    if (own?.unread) return { unread: "settings.json" };
    if (own !== null) {
      let doc;
      try { doc = JSON.parse(own); } catch { return { unread: "settings.json" }; }
      for (const key of JOIN_SETTINGS_KEYS) if (["string", "number"].includes(typeof doc?.[key])) out.settings[key] = doc[key];
    }
    return { settings: out };
  }

  /** The key `host` reads with now, and the line for a person where it is not the one seen before. */
  const pinned = (host, keyId) => { const changed = sealPinLine(pins, host, keyId, { now }); firstPin(pins, host, keyId, { now }); return { keyId, changed }; };

  /** What a machine has by this console's own word, for a day: no row says which git accounts a machine holds. A restart forgets it, and then a press says so again. */
  const ownOf = (host) => (readMachines(path, files).machines ?? []).filter((m) => m.until === null && m.name === host).at(-1)?.user ?? null;
  // Kept with the user the machine is: another one that takes its name was sent nothing.
  const noteSent = (host, id) => { sent.set(`${host} ${id}`, { at: now(), user: ownOf(host) }); };
  const sentNow = () => { const out = {}; for (const [key, was] of sent) { const [host, id] = key.split(" "); if (now() - was.at >= JOIN_NEW_MS || ownOf(host) !== was.user) { sent.delete(key); continue; } (out[host] ??= []).push(id); } return out; };

  let lookedAt = -Infinity;
  /** A line that is out is looked at sooner than each minute: the machine that uses it is waited for. */
  const lookSoon = (why) => { if (why === null && now() - lookedAt >= 5_000) { lookedAt = now(); void kept?.look(); } };

  const service = {
    cannot,
    words: CANNOT_WORDS,
    address: () => lineAddress(at()),
    addresses: () => privateAddresses(interfaces),
    /** One line made: `{ ok, user, until }`, or a refusal in words. */
    async make() {
      const why = await cannot();
      if (why !== null) return refuse(CANNOT_WORDS[why]);
      if (service.address() === null) return refuse("Other machines can't reach this one yet. Let them in first.");
      const got = settingsNow();
      if (got.unread) return refuse(`${got.unread} of this machine could not be read, so a new one would not get what it has. Nothing was made.`);
      try {
        const line = await makeJoinLine({ client: redis, path, settings: got.settings, now, ...files });
        codes.set(line.user, shownCode(line.code));
        return { ok: true, user: line.user, until: line.until };
      } catch (error) {
        return refuse(error?.code === "MACHINES_LINES" ? `${JOIN_LINES_MAX} lines wait already. Use one of those, or take one back.` : error?.code === "MACHINES_FULL" ? "There is no room for another machine." : "Valkey did not take a new machine just now. Nothing was made. Try again.", error?.code === undefined ? 503 : 409);
      }
    },
    /** Who `user` is in the list, or null. */
    of: (user) => readMachines(path, files).machines?.find((m) => m.user === user) ?? null,
    /**
     * Who loses the queue where `host` goes back to a release that does not know the list: `{ names }`, `{ unread: true }`, or null where `host` is
     * not Valkey's own machine or this console does not run there. `rows` is the live machines. One that the list still names and that
     * started since on the shared password needs its own no longer; one whose row names a user of its own does, whatever the list says.
     */
    needs({ host, rows }) {
      const place = at();
      // Without its own .env this console does not know whether Valkey runs here, which is not the same as elsewhere.
      if (place.unread) return { unread: true };
      if (!place.here || place.self !== host) return null;
      const read = readMachines(path, files);
      if (read.unread || !Array.isArray(rows)) return { unread: true };
      const shares = (m) => rows.some((r) => r.name === m.name && r.valkeyUser === "" && r.startedAt > m.at);
      const listed = (read.machines ?? []).filter((m) => (m.until === null || m.line === null) && !shares(m));
      const known = new Set(listed.map((m) => m.user)), more = rows.filter((r) => typeof r.valkeyUser === "string" && r.valkeyUser !== "" && !known.has(r.valkeyUser));
      return { names: [...new Set([...listed.map((m) => m.name ?? rows.find((r) => r.valkeyUser === m.user)?.name ?? "the machine that just joined"), ...more.map((r) => r.name)])] };
    },
    /** The way in of one machine, or of a line, ended at once. `line`: a person said it of a line nobody had used, so one that was used since is not theirs to lose. */
    async drop(user, { line = false } = {}) {
      const m = service.of(user);
      if (m === null) return refuse("It has no password here any more.");
      if (line) {
        let waits;
        // Past its hour its box is gone by itself: then only a machine that said its name used it.
        try { waits = m.line !== null && (m.until > now() ? Number(await redis.call("EXISTS", joinBoxOf(m.line))) === 1 : !(await redis.get(`${JOINED_PREFIX}${user}`))); } catch { return refuse("Valkey did not answer, so whether somebody used the line is not known. Nothing was changed. Try again.", 503); }
        if (!waits) return refuse("A machine used this line meanwhile, so it was not taken back. The page shows which one, with its own button to take it off.");
      }
      try { await dropMachines({ client: redis, path, of: (m) => m.user === user, ...files }); } catch (error) { return refuse(service.of(user) === null ? "It is off the list, and Valkey did not answer. It is shut out as soon as Valkey answers." : error?.code === "MACHINES_BUSY" ? "Nothing was changed: another change waits for Valkey, which is slow to answer. Try again in ten seconds." : "Nothing was changed: the list of machines could not be written. Try again.", 503); }
      codes.delete(user);
      return { ok: true };
    },
    /** Asked before a person confirms a password of its own: `{ keyId, changed }`, or why `host` cannot take one. Nobody is made for it. */
    async canGive({ host, by }) {
      const why = await cannot();
      if (why !== null) return refuse(CANNOT_WORDS[why]);
      const got = await hostRequests.askHost({ host, op: "valkey-own", phase: "plan", input: { user: "machine-00000000" }, by });
      return got?.state === "planned" && typeof got.sealKeyId === "string" ? pinned(host, got.sealKeyId) : refuse(ownWords(got?.reason, host));
    },
    /** A password of its own for a machine that is here on the shared one: made, sealed to it, tried there, and taken away again where it was not taken. */
    async give({ host, by, keyId }) {
      const why = await cannot();
      if (why !== null) return refuse(CANNOT_WORDS[why]);
      let own;
      try { own = await giveMachineItsOwn({ client: redis, path, name: host, now, ...files }); } catch (error) { return error?.code === "MACHINES_FULL" ? refuse("There is no room for another machine's password. Take off one that is gone first.") : refuse("Valkey did not take a new password just now. Nothing was changed. Try again.", 503); }
      const undo = () => dropMachines({ client: redis, path, of: (m) => m.user === own.user, ...files }).catch(() => {});
      const plan = await hostRequests.askHost({ host, op: "valkey-own", phase: "plan", input: { user: own.user }, by });
      if (plan?.state !== "planned" || plan.sealKeyId !== keyId) { await undo(); return refuse(plan?.state === "planned" ? `${host} has another key now than when you looked. Look again.` : ownWords(plan?.reason, host)); }
      const got = await hostRequests.askHost({ host, op: "valkey-own", phase: "apply", input: { user: own.user, confirm: { at: Number(now()), name: host } }, expected: plan.digest, by, secret: { value: Buffer.from(own.password, "utf8"), keyId } });
      if (got?.state === "applied") return { ok: true, note: confirmPin(pins, host, keyId, { now }) };
      // Not known whether it has it: the password stays, since taking it away could shut the machine out.
      if (got?.state === "unknown" || got?.state === "partial") return { ...refuse(`Whether ${host} took it is not known. Its page says so once it reports.`), unknown: true };
      await undo();
      return refuse(ownWords(got?.reason, host));
    },
    /** What `host` could be sent from here, by `sendableOf`: `{ rows, unread }`, `unread` where this machine may have more than its `.env` said just now. */
    held() {
      const keys = [...new Set([...GITHUB_KEYS, ...FORGE_KEYS, ...providers().flatMap(providerKeyNames)])];
      const read = envNow(keys);
      if (read === null) return { rows: [], unread: true };
      return { rows: sendableOf(Object.fromEntries(Object.entries(read.env).filter(([key]) => !(read.unread ?? []).includes(key))), providers()), unread: (read.unread ?? []).length > 0 };
    },
    sendable: () => service.held().rows,
    /** Asked before a person confirms: `{ keyId, changed }`, or why it cannot be sent. */
    async canSend({ id, host, by }) {
      const row = service.sendable().find((r) => r.id === id);
      if (!row) return refuse("This machine has no such key to send.", 400);
      const got = await hostRequests.askHost({ host, op: "env-set", phase: "plan", input: { key: row.secret, mode: "add", restart: "later" }, by });
      if (got?.state === "unchanged" || got?.reason === "key-present") noteSent(host, id);
      if (got?.state === "unchanged" || got?.reason === "key-present") return refuse(`${host} has a ${row.secret} already.`);
      if (got?.state !== "planned" || typeof got.sealKeyId !== "string") return refuse(ownWords(got?.reason, host));
      return { row, ...pinned(host, got.sealKeyId) };
    },
    /** The key and what goes with it, one write after the other. The worker there starts again after the last. */
    async send({ id, host, by, keyId }) {
      const row = service.sendable().find((r) => r.id === id);
      if (!row) return refuse("This machine has no such key any more.");
      const steps = [{ key: row.secret }, ...row.plain.map(([key, value]) => ({ key, value }))], done = [];
      for (const [i, step] of steps.entries()) {
        const restart = i === steps.length - 1 ? "drained" : "later", input = step.value === undefined ? { key: step.key, mode: "add", restart } : { key: step.key, value: step.value, restart };
        const plan = await hostRequests.askHost({ host, op: "env-set", phase: "plan", input, by });
        if (plan?.state === "unchanged") { done.push(step.key); continue; }
        let got = plan;
        if (plan?.state === "planned") {
          if (step.value === undefined && plan.sealKeyId !== keyId) return refuse(`${host} has another key now than when you looked. Nothing was sent. Look again.`);
          const value = step.value === undefined ? secretNow(row) : null;
          if (step.value === undefined && value === null) return refuse(`${row.secret} could not be read on this machine. Nothing was sent.`);
          got = await hostRequests.askHost({ host, op: "env-set", phase: "apply", input, expected: plan.digest, by, ...(value === null ? {} : { secret: { value, keyId } }) });
        }
        // Not known whether it was written: that is never told as nothing changed.
        if (got?.state === "unknown" || got?.state === "partial") return { ...refuse(`Whether ${host} has ${step.key} now is not known. Look at its Settings before you send it again.`), unknown: true };
        if (got?.state !== "applied" && got?.state !== "unchanged") return refuse(done.length === 0 ? ownWords(got?.reason, host) : `${host} has ${done.join(" and ")}, and not ${step.key}: ${ownWords(got?.reason, host)} Send it again.`);
        done.push(step.key);
      }
      noteSent(host, id);
      return { ok: true, sent: done, note: confirmPin(pins, host, keyId, { now }) };
    },
    /**
     * What the pages draw: `{ cannot, words, address, addresses, waiting: [{ user, at, until, code }], opened: [{ user, name, at, line }], came: [{ user, name, at, line }],
     * undone, own: { name: user }, since: { name: at } }`, the newest first; `at` of one that was opened or came is when its line was used, `line` when it was made. One that was
     * opened has no name until its machine said it. `undone` is when the line was made of a machine that took itself away again, for a day or until a line is made after it, or null.
     * `sendable`, `sendUnread` and `sent` only where they are asked for.
     */
    async view({ send = false } = {}) {
      const why = await cannot(), read = readMachines(path, files), list = read.machines ?? [], t = now(), newest = (a, b) => b.at - a.at;
      if (list.some((m) => m.until !== null)) lookSoon(why);
      const opened = [];
      for (const m of list.filter((m) => m.until !== null && m.line === null)) opened.push({ user: m.user, at: m.used ?? m.at, line: m.at, name: await Promise.resolve(redis.get(`${JOINED_PREFIX}${m.user}`)).catch(() => null) });
      return {
        cannot: why, words: why === null ? null : CANNOT_WORDS[why], address: service.address(), addresses: service.addresses(),
        waiting: list.filter((m) => m.line !== null && m.until > t).sort(newest).map((m) => ({ user: m.user, at: m.at, until: m.until, code: codes.get(m.user) ?? null })),
        opened: opened.map((m) => ({ ...m, name: typeof m.name === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(m.name) ? m.name : null })).sort(newest),
        // One that was here before it got a password of its own did not come by a line.
        came: list.filter((m) => m.until === null && m.name !== null && m.used !== null && t - m.used < JOIN_NEW_MS).map((m) => ({ user: m.user, name: m.name, at: m.used, line: m.at })).sort(newest),
        undone: (read.undone ?? []).filter((u) => t - u.at < JOIN_NEW_MS && !list.some((m) => m.at > u.at && (m.line !== null || m.used !== null))).at(-1)?.line ?? null,
        own: Object.fromEntries(list.filter((m) => m.until === null && m.name !== null).sort((a, b) => a.at - b.at).map((m) => [m.name, m.user])),
        since: Object.fromEntries(list.filter((m) => m.until === null && m.name !== null).sort((a, b) => a.at - b.at).map((m) => [m.name, m.at])),
        ...(send ? ((held) => ({ sendable: held.rows.map(({ id, kind, name }) => ({ id, kind, name })), sendUnread: held.unread, sent: sentNow() }))(service.held()) : {}),
      };
    },
    /** For a machine's own page: which machines have a password of their own, and whether one can be given here. Never a line. */
    async machines() { const { cannot: why, own, since } = await service.view(); return { cannot: why, words: why === null ? null : CANNOT_WORDS[why], own, since }; },
    close: () => kept?.stop(),
  };
  const secretNow = (row) => {
    let value;
    if (row.file) { try { value = fs.readFileSync(row.file, "utf8"); } catch { return null; } } else value = envNow([row.secret])?.env[row.secret];
    if (typeof value !== "string" || value === "") return null;
    // A key of several lines as the one line an `.env` takes; how it stands there on this machine is this machine's own.
    return Buffer.from(row.secret === "GITHUB_APP_PRIVATE_KEY" ? flattenPem(value) : value, "utf8");
  };
  return service;
}

const OWN_WORDS = Object.freeze({
  "host-not-live": (h) => `${h} does not run now. Start it, then try again.`,
  "host-takes-no-requests": (h) => `${h} runs a release that takes nothing from a console. Upgrade it first.`,
  "no-seal-key": (h) => `${h} has no key to seal it to, so nothing was sent.`,
  "host-did-not-answer": (h) => `${h} did not answer in time. Look at its page before you try again.`,
  "not-managed": (h) => `${h} was started by hand, so it can't start again by itself. Install its service first.`,
  "holds-valkey": (h) => `${h} has the queue itself, so it keeps the password it has.`,
  "valkey-shadowed": (h) => `${h} gets its way to Valkey from somewhere other than its .env. Change it there.`,
  "valkey-unknown": (h) => `${h} could not sign in with it, so it keeps the password it has.`,
  "seal-invalid": (h) => `${h} could not open what was sealed to it. Nothing was changed.`,
  "key-present": (h) => `${h} has one already.`,
  unsupported: (h) => `${h} runs a release from before this. Upgrade it first. Nothing was changed.`,
  "process-failed": (h) => `That did not work on ${h}, and nothing was changed there. Look if its disk is full.`,
});
const ownWords = (reason, host) => OWN_WORDS[reason]?.(host) ?? `${host} said no (${reason ?? "no answer"}). Nothing was changed.`;
