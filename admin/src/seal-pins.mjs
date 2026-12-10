/**
 * The seal key ids this console has seen, per host, kept on disk (issue #1293, `INT-HOST-SEAL-KEY`'s pin, `OQ-063`): what a
 * secret's write and a sign-in's answer are sealed to is a public key a host publishes in its registry row, and anyone who
 * can write Valkey can publish another. The console pins each host's key id at first sight and says, on its own line behind
 * a danger confirm, when a preview reads another. Kept only in this process, the pin was forgotten at every restart, so a
 * writer of Valkey who swapped a host's key before the first preview after one was trusted in silence. On disk, trust on
 * first sight covers only the first contact ever.
 *
 *   The file    `console-seal-pins.json` beside the console tokens file (`sealPinsPath`), the console's own state folder:
 *               `{ "version": 1, "pins": { "<host>": { "keyId": "<16 hex>", "at": <epoch ms> } } }`, at most 1,024 hosts.
 *   Its trust   the remembered-device records' checks (`console-devices.mjs`): opened with O_NOFOLLOW and judged by that
 *               descriptor's own fstat, a regular file, this account's, no group or other bit, one name, at most 64 KiB,
 *               JSON of exactly this shape. Anything else is `problem` and never written over: a page then says it cannot
 *               tell whether a key changed, behind a danger confirm, and pins nothing.
 *   Its writes  the whole file at once: a private temporary made exclusive at 0600, fsync, rename over, fsync of the
 *               folder, so a crash leaves the old pins or the new ones. Read again just before each write, so two consoles
 *               of one deployment never drop each other's pins.
 *
 * Map-shaped (`get`, `has`, `set`), so the two that pin (`host-secrets.mjs`, `host-auth.mjs`) take it where they took a
 * `Map`. On Windows, where no owner and mode can be checked, it keeps the pins in this process alone, as before.
 */
import * as nodeFs from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, join } from "node:path";

export const SEAL_PINS_FILE = "console-seal-pins.json";
export const SEAL_PINS_VERSION = 1;
export const SEAL_PINS_MAX = 1024;
const FILE_MAX_BYTES = 64 * 1024;
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KEY_ID_RE = /^[a-f0-9]{16}$/;
const errCode = (e) => (typeof e?.code === "string" ? e.code : "error");

/** Where the pins live: beside the console tokens file, the folder the console keeps its own state in. */
export const sealPinsPath = (tokensPath) => join(dirname(tokensPath), SEAL_PINS_FILE);

/** The pins of a file's text, or null where it is not exactly this shape. */
export function parseSealPins(text) {
  let doc;
  try { doc = JSON.parse(text); } catch { return null; }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc) || Object.keys(doc).some((k) => k !== "version" && k !== "pins") || doc.version !== SEAL_PINS_VERSION) return null;
  const pins = doc.pins;
  if (pins === null || typeof pins !== "object" || Array.isArray(pins)) return null;
  const entries = Object.entries(pins);
  if (entries.length > SEAL_PINS_MAX) return null;
  const out = new Map();
  for (const [host, pin] of entries) {
    if (!WORKER_NAME_RE.test(host) || pin === null || typeof pin !== "object" || Object.keys(pin).some((k) => k !== "keyId" && k !== "at")) return null;
    if (typeof pin.keyId !== "string" || !KEY_ID_RE.test(pin.keyId) || !Number.isSafeInteger(pin.at) || pin.at < 0) return null;
    out.set(host, { keyId: pin.keyId, at: pin.at });
  }
  return out;
}

/** The file read through one no-follow descriptor: `{ pins }` (empty where there is no file yet) or `{ problem }`. */
export function readSealPins({ path, fs = nodeFs, uid = process.geteuid?.() }) {
  let fd;
  try {
    fd = fs.openSync(path, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW | nodeFs.constants.O_NONBLOCK);
  } catch (e) {
    if (e?.code === "ENOENT") return { pins: new Map() };
    return { problem: e?.code === "ELOOP" ? "it is a symbolic link" : `it could not be opened (${errCode(e)})` };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { problem: "it is not a regular file" };
    if (uid !== undefined && st.uid !== uid) return { problem: "it belongs to another account" };
    if ((st.mode & 0o077) !== 0) return { problem: "other accounts can reach it" };
    if (st.nlink > 1) return { problem: "it has more than one name" };
    if (st.size > FILE_MAX_BYTES) return { problem: "it is too large to be this console's" };
    const pins = parseSealPins(fs.readFileSync(fd, "utf8"));
    return pins ? { pins } : { problem: "it is not one this console wrote" };
  } catch (e) {
    return { problem: `it could not be read (${errCode(e)})` };
  } finally {
    try { fs.closeSync(fd); } catch { /* the answer above stands */ }
  }
}

/** The whole file, written so a crash leaves the old bytes or the new ones: a private temporary, fsync, rename, fsync of the folder. */
function writeSealPins({ path, pins, fs, random }) {
  const dir = dirname(path);
  const temp = join(dir, `.${basename(path)}.${random(8).toString("hex")}.tmp`);
  const doc = { version: SEAL_PINS_VERSION, pins: Object.fromEntries([...pins].sort(([a], [b]) => a.localeCompare(b))) };
  const fd = fs.openSync(temp, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, `${JSON.stringify(doc)}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // The create's mode is masked by the umask; set it exactly.
    fs.chmodSync(temp, 0o600);
    fs.renameSync(temp, path);
  } catch (e) {
    try { fs.unlinkSync(temp); } catch { /* it may be gone already */ }
    throw e;
  }
  try {
    const dirFd = fs.openSync(dir, "r");
    try { fs.fsyncSync(dirFd); } finally { fs.closeSync(dirFd); }
  } catch { /* the rename stands; a folder that cannot be synced is the platform's */ }
}

/**
 * The console's pins, read now: `{ get(host), has(host), set(host, { keyId, at }), problem(), size() }`. `set` writes the
 * file (read again first and merged); a write that fails keeps the pin in this process and logs one line, never a key.
 * `problem()` is null, or why the file cannot be trusted, which the pages say instead of a pin.
 */
export function makeSealPins({ path, fs = nodeFs, uid = process.geteuid?.(), platform = process.platform, random = randomBytes, log = () => {} } = {}) {
  const memoryOnly = platform === "win32" || typeof path !== "string";
  let pins = new Map();
  let problem = null;
  if (!memoryOnly) {
    const read = readSealPins({ path, fs, uid });
    if (read.problem) problem = `this console's record of the seal keys it has seen (${basename(path)}) cannot be trusted: ${read.problem}`;
    else pins = read.pins;
  }
  return {
    get: (host) => pins.get(host),
    has: (host) => pins.has(host),
    set(host, pin) {
      if (!WORKER_NAME_RE.test(host) || typeof pin?.keyId !== "string" || !KEY_ID_RE.test(pin.keyId) || !Number.isSafeInteger(pin.at)) return;
      // A file that cannot be trusted is never written over: a person looks at it first.
      if (problem !== null) return;
      if (memoryOnly) { pins.set(host, { keyId: pin.keyId, at: pin.at }); return; }
      const fresh = readSealPins({ path, fs, uid });
      if (fresh.problem) {
        problem = `this console's record of the seal keys it has seen (${basename(path)}) cannot be trusted: ${fresh.problem}`;
        log(`console: ${problem}; no seal key is pinned until it is removed or fixed`);
        return;
      }
      const next = fresh.pins;
      next.set(host, { keyId: pin.keyId, at: pin.at });
      while (next.size > SEAL_PINS_MAX) next.delete([...next].sort(([, a], [, b]) => a.at - b.at)[0][0]);
      pins = next;
      try {
        writeSealPins({ path, pins: next, fs, random });
      } catch (e) {
        log(`console: the seal key pin for ${host} could not be kept on disk (${errCode(e)}); it holds until this console restarts`);
      }
    },
    problem: () => problem,
    size: () => pins.size,
  };
}

/**
 * The preview's line for a host's seal key id read now (`ageText` says how long ago it was pinned), or null where it is
 * the pinned one, or the first this console ever sees (which `firstPin` then pins). A store that cannot be trusted says
 * so in place of a pin. Shared by a secret's write and a sign-in, so the two say a changed key alike.
 */
export function sealPinLine(pins, host, keyId, { now = Date.now, ageText = (ms) => `${Math.round(ms / 1000)}s` } = {}) {
  const trouble = typeof pins?.problem === "function" ? pins.problem() : null;
  if (trouble) return `${trouble.charAt(0).toUpperCase()}${trouble.slice(1)}, so whether ${host}'s seal key ${keyId} is the one it saw before is not known. Confirm only if you know it is ${host}'s.`;
  const pinned = pins.get(host);
  if (!pinned || pinned.keyId === keyId) return null;
  return `${host}'s seal key is not the one this console saw ${ageText(Math.max(0, Number(now()) - pinned.at))} ago (${pinned.keyId}, now ${keyId}). A worker whose key file was deleted makes a new one when it starts; if no one did that, someone who can write Valkey may have published their own key and could read what is sealed to it. Confirm only if you know why it changed.`;
}

/** Pin a host's key id where none is pinned yet: the first contact this console ever has with it. */
export function firstPin(pins, host, keyId, { now = Date.now } = {}) {
  if (typeof keyId === "string" && KEY_ID_RE.test(keyId) && !pins.has(host)) pins.set(host, { keyId, at: Number(now()) });
}

/**
 * A person's confirm of a write sealed to `keyId`: the pin becomes that key. Answers the audit note where it changed one
 * (`"the seal key pinned for <host> changed from <old> to <new>, confirmed by this write"`), else null.
 */
export function confirmPin(pins, host, keyId, { now = Date.now } = {}) {
  if (typeof keyId !== "string" || !KEY_ID_RE.test(keyId)) return null;
  const before = pins.get(host)?.keyId ?? null;
  if (before === keyId) return null;
  pins.set(host, { keyId, at: Number(now()) });
  return before === null ? null : `the seal key pinned for ${host} changed from ${before} to ${keyId}, confirmed by this write`;
}
