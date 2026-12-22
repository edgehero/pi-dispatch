/**
 * The operator session's write guard (issue #504 part C; `DES-ADMIN-VIA-PI-EXTENSION`, `SECURITY.md`).
 *
 * The admin's confirm-gated tools are the model's door to the deployment's money files. pi's own built-in file tools
 * are a second door: a session that can call `write` or `edit` can rewrite `projects.json` or the allocation envelope
 * with no confirm at all, and with the envelope that is the operator's outer bound itself. So a `tool_call` handler
 * blocks the built-in mutating tools when their target IS one of the guarded files:
 *
 *   - the allocation envelope (`PI_ENVELOPE_FILE`), `projects.json`, `scoped-limits.json`, `triggers.json` and the
 *     settings overlay, at the paths this deployment resolves (the pointer and the deployment `.env` included), and
 *     the two files that NAME those paths, the deployment's `.env` and the pointer itself (index.ts `guardedFiles`,
 *     whose set only grows within a session);
 *   - not the overlay's `models.json`: the admin never writes it, so no tool's confirm is bypassed there;
 *   - and, as a DIRECTORY (`dir: true`: every path under it, and the directory itself), the console's one-time login
 *     codes beside the tokens file (issue #708). The login-codes directory joins the guarded files, as the tokens file
 *     is: a code file planted there signs a browser in as the token it names.
 *
 * WHICH TOOLS is pinned against pi 0.99.1's `dist/core/tools/` (`allToolNames`) by a test: `write` and `edit` name
 * their target in `input.path`; `powershell` runs a command, judged by its text (a command that names a guarded file's
 * basename is blocked; one that builds the name at run time is not, a named residual); `bash` is NOT judged. An
 * operator's shell is the operator's own (`SECURITY.md`'s shell-access bullet), its commands are too free-form to read,
 * and blocking every mention of `projects.json` in it would block the operator's own `cat`. `read`, `grep`, `find` and
 * `ls` do not write.
 *
 * HOW A TARGET IS RESOLVED mirrors pi's own (`dist/core/tools/path-utils.js`, over `dist/utils/paths.js`). Since pi 1.11.0
 * `write` opens `resolveToCwd(path)`, the path as written: `~` and `~/` expand to the home directory, a `file://` URL
 * becomes its path, then it is resolved against the call's `ctx.cwd`. `edit` opens the first of `readCandidates(path)`
 * that names an entry: the path as written, then the spellings macOS gives a name (a narrow no-break space before AM/PM,
 * NFD, a curly apostrophe), then the path with its Unicode spaces as plain ones and that path's spellings, a `file://`
 * URL's decoded names varied alike. The guard judges every candidate, not only the one pi would find first: which one
 * exists can change between the check and the edit, and blocking a candidate pi would not reach costs an edit of a
 * guarded file's near-namesake only. And because the extension loads on a host pi that differs from its pin (issue #96,
 * an advisory, never a refusal), it also judges the rule before 1.11.0 (`legacyResolveToCwd`: Unicode spaces as plain,
 * one leading `@` dropped), so a host pi older than 1.11.0 writing `@envelope.json` to the envelope is still blocked.
 * pi exports none of it, so the rules are copied, and a test pins them against the pinned source and pi's functions.
 *
 * WHICH FILE IT IS is decided by identity, never by the path string: an existing target is its `(dev, ino)` (stat
 * follows links), so a symlink to a guarded file, a hard link to it and, on a case-insensitive volume, a case variant
 * of its name are the guarded file. A target that does not exist yet is its nearest existing ancestor's `(dev, ino)`
 * plus the rest of the path, case-folded (`fold`): a dangling symlink on the way is followed as the kernel
 * would follow it when the file is created. The fold is applied on every volume, not only a case-insensitive one: on a
 * case-sensitive volume it also blocks creating `Projects.json` beside a missing `projects.json`, which costs nothing
 * and needs no probe of the volume. A resolution that fails for any other reason than "not there" BLOCKS (fail
 * closed), naming the code.
 *
 * NESTED CALLS are covered by pi itself: a codemode script's `ctx.executeTool` runs through the session's tool pipeline
 * with the same `tool_call` hooks (`dist/core/agent-session.js` `_executeNestedToolCall`), with `parentToolCallId` set.
 * The handler treats it like any other call. Residuals, named: a LATER extension that mutates `event.input.path`
 * after this handler ran (pi runs handlers in load order and does not re-validate), the operator's own `!` commands,
 * and `bash`.
 */

import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, parse as parsePath, resolve as nodeResolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { loginCodesDir } from "./console/login-codes.mjs";
import { consoleDevicesDir } from "@edgehero/pi-dispatch/console-devices";

/** pi's Unicode-space class (`dist/utils/paths.js` `UNICODE_SPACES`), copied; a test pins the literal. */
export const PI_UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

/** The built-in tools that write the file named by `input.path`. */
export const PATH_WRITE_TOOLS = Object.freeze(["write", "edit"]);
/** The built-in tool whose command text is judged (by the guarded files' basenames). */
export const JUDGED_COMMAND_TOOLS = Object.freeze(["powershell"]);
/** The built-in tools that are NOT judged, each for its reason above: `bash` (a named residual) and the four readers. */
export const UNJUDGED_TOOLS = Object.freeze(["bash", "read", "grep", "find", "ls"]);

/** pi's `normalizeWindowsShellPath` (`dist/utils/paths.js`), copied for win32: Git Bash, MSYS, Cygwin and WSL drive paths. */
function normalizeWindowsShellPath(filePath) {
  if (!filePath.startsWith("/") || filePath.startsWith("//") || filePath.includes("\\")) return filePath;
  const match = filePath.match(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i);
  if (!match) return filePath;
  const suffix = match[2]?.replaceAll("/", "\\");
  return `${match[1].toUpperCase()}:\\${suffix ?? ""}`;
}

/** pi's `normalizePath` (`dist/utils/paths.js`) as `resolvePath` calls it: win32 shell paths, `~`, `file://`. */
function piNormalizePath(raw, { home, platform }) {
  let s = raw;
  if (platform === "win32") s = normalizeWindowsShellPath(s);
  if (s === "~") return home;
  if (s.startsWith("~/") || (platform === "win32" && s.startsWith("~\\"))) return join(home, s.slice(2));
  if (/^file:\/\//.test(s)) return fileURLToPath(s);
  return s;
}

/**
 * pi's `resolveToCwd(path, cwd)` since 1.11.0, the path the built-in `write` opens: `resolvePath` against `cwd`, both
 * normalized by `normalizePath` alone, the path as written. `home` and `platform` are seams for the test that compares
 * this with pi's own function.
 */
export function piResolveToCwd(input, cwd, { home = homedir(), platform = process.platform } = {}) {
  const target = piNormalizePath(String(input), { home, platform });
  const base = piNormalizePath(String(cwd), { home, platform });
  return isAbsolute(target) ? nodeResolve(target) : nodeResolve(base, target);
}

/**
 * pi's `resolveToCwd` before 1.11.0: Unicode spaces as plain ones and one leading `@` dropped from the path (never from
 * `cwd`), then as above. Judged beside pi's own rule for a host pi older than the pin (see HOW A TARGET IS RESOLVED).
 */
export function legacyResolveToCwd(input, cwd, { home = homedir(), platform = process.platform } = {}) {
  let s = String(input).replace(PI_UNICODE_SPACES, " ");
  if (s.startsWith("@")) s = s.slice(1);
  return piResolveToCwd(s, cwd, { home, platform });
}

const NARROW_NO_BREAK_SPACE = "\u202F";

/** pi's `variants` (`path-utils.js`): the path, then the spellings macOS gives a name a model types otherwise. */
function piVariants(filePath) {
  const decomposed = filePath.normalize("NFD");
  return [filePath, filePath.replace(/ (AM|PM)\./gi, `${NARROW_NO_BREAK_SPACE}$1.`), decomposed, filePath.replace(/'/g, "\u2019"), decomposed.replace(/'/g, "\u2019")];
}

/** pi's `forms`: the variants of the path, then those of the path with its Unicode spaces as plain ones. */
function piForms(path) {
  return [...piVariants(path), ...piVariants(path.replace(PI_UNICODE_SPACES, " "))];
}

/** pi's `urlForms`: a file URL's other spellings, its decoded names varied form by form, each written back encoded. */
function piUrlForms(href) {
  let url;
  let names;
  try {
    url = new URL(href);
    names = url.pathname.split("/").map((name) => piForms(decodeURIComponent(name)));
  } catch {
    return [];
  }
  const changed = new Set();
  for (let form = 1; form < names[0].length; form++) {
    if (names.every((name) => name[form] === name[0])) continue;
    const varied = new URL(url);
    varied.pathname = names.map((name) => encodeURIComponent(name[form]).replace(/%3A/gi, ":")).join("/");
    changed.add(varied.href);
  }
  return [...changed];
}

/**
 * pi's `readCandidates(path, cwd)` since 1.11.0 (`path-utils.js`), as absolute paths: every place the built-in `edit`
 * may open, the path as written first, deduplicated by place. Throws where pi's own would (a malformed `file://` URL).
 */
export function piReadCandidates(input, cwd, { home = homedir(), platform = process.platform } = {}) {
  const filePath = String(input);
  const spellings = filePath.startsWith("file://") ? [filePath, ...piUrlForms(filePath)] : piForms(filePath);
  return [...new Set(spellings.map((spelling) => piResolveToCwd(spelling, cwd, { home, platform })))];
}

/**
 * Every place a call of `tool` on `path` may write, as the guard judges it: pi's own rule for the tool, and the rule
 * before 1.11.0 beside it.
 */
export function guardedTargets(tool, path, cwd, { home = homedir(), platform = process.platform } = {}) {
  const own = tool === "edit" ? piReadCandidates(path, cwd, { home, platform }) : [piResolveToCwd(path, cwd, { home, platform })];
  return [...new Set([...own, legacyResolveToCwd(path, cwd, { home, platform })])];
}

/** `(dev, ino)` of a bigint stat, the one identity a name, a link and a case variant of one file share. */
function idOf(st) {
  return `${st.dev}:${st.ino}`;
}

/**
 * The fold of a not-yet-existing path's tail, at least as wide as a case-insensitive volume's: NFKC (APFS is
 * normalization-insensitive, and NFKC also maps the KELVIN SIGN to K), then upper case before lower case, which is the
 * part a plain `toLowerCase` misses: U+017F LATIN SMALL LETTER LONG S upper-cases to S, and APFS treats `ſettings.json`
 * as `settings.json` (measured in review: a write of it created the real file). Folding WIDER than a volume only
 * blocks a name that differs from a guarded one by such a character, which costs nothing.
 */
export function fold(rest) {
  // Lower, upper, lower: U+1E9E LATIN CAPITAL LETTER SHARP S lowers to ß, which only upper-casing turns into SS, and
  // APFS folds it to "ss" (measured in review: `busineẞ-envelope.json` created `business-envelope.json`).
  return rest.normalize("NFKC").toLowerCase().toUpperCase().toLowerCase().normalize("NFKC");
}

/**
 * Does a command's text name `base` (a guarded file's basename) as a path segment? Both folded (`fold`), so a long s
 * or a sharp s cannot spell the name past the match, and matched only where no file-name character (a letter, a
 * digit, `.`, `_` or `-`) touches it on either side, so `.env` is not found in `process.env.HOME`, `.envrc` or
 * `.env.example` (review round 2). A best effort, as SECURITY.md says: a name built at run time passes, and so does an
 * 8.3 short name (`PROJEC~1.JSO`).
 */
export function commandNames(command, base) {
  const name = fold(String(base)).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The tail allows trailing dots and spaces, which Windows strips from a name (`projects.json.` IS projects.json there,
  // review round 3), while `.env.example` still is not `.env`: after the dots, no file-name character may follow.
  return new RegExp(`(?<![\\p{L}\\p{N}._-])${name}(?=[. ]*(?![\\p{L}\\p{N}._-]))`, "u").test(fold(String(command)));
}

const GONE = new Set(["ENOENT", "ENOTDIR"]);
const MAX_LINKS = 40;

/**
 * The identity of the file an absolute path names, as the kernel would resolve it when the file is opened for writing:
 * `{ kind: "file", id }` for an existing file (links followed), or `{ kind: "new", id, rest }` for one that does not
 * exist yet: the nearest existing ancestor's identity and the folded path below it, with every symlink on the way
 * (a dangling one included) followed. THROWS on anything but "not there", for the caller to block on.
 */
export function targetIdentity(absPath, { fs = nodeFs } = {}) {
  try {
    return { kind: "file", id: idOf(fs.statSync(absPath, { bigint: true })) };
  } catch (err) {
    if (!GONE.has(err?.code)) throw err;
  }
  let path = nodeResolve(absPath);
  for (let hops = 0; hops <= MAX_LINKS; hops++) {
    const { root } = parsePath(path);
    const segments = path.slice(root.length).split(sep).filter(Boolean);
    let cur = root;
    let restarted = false;
    for (let i = 0; i < segments.length; i++) {
      const next = join(cur, segments[i]);
      let st;
      try {
        st = fs.lstatSync(next);
      } catch (err) {
        if (!GONE.has(err?.code)) throw err;
        return { kind: "new", id: idOf(fs.statSync(cur, { bigint: true })), rest: fold(segments.slice(i).join("/")) };
      }
      if (st.isSymbolicLink()) {
        // Followed as the kernel follows it on create: the link's text, against the directory holding the link.
        path = nodeResolve(dirname(next), fs.readlinkSync(next), ...segments.slice(i + 1));
        restarted = true;
        break;
      }
      cur = next;
    }
    if (!restarted) {
      // Every component exists, yet the first stat said it does not: it vanished in between. Judge it again as a file.
      return { kind: "file", id: idOf(fs.statSync(path, { bigint: true })) };
    }
  }
  const loop = new Error("too many symbolic links on the way");
  loop.code = "ELOOP";
  throw loop;
}

/** The keys of a `.env` that name a guarded file, with the label and the tool a blocked call is pointed at. */
export const GUARDED_ENV_KEYS = Object.freeze({
  PI_ENVELOPE_FILE: { label: "the allocation envelope (PI_ENVELOPE_FILE)", tool: "dispatch_envelope_set" },
  PI_PROJECTS_FILE: { label: "projects.json (PI_PROJECTS_FILE)", tool: "dispatch_project_add, _edit or _delete" },
  PI_SCOPED_LIMITS_FILE: { label: "scoped-limits.json (PI_SCOPED_LIMITS_FILE)", tool: "dispatch_limit_add, _edit or _delete" },
  PI_TRIGGERS_FILE: { label: "triggers.json (PI_TRIGGERS_FILE)", tool: "dispatch_trigger_add, _edit or _delete" },
  PI_SETTINGS_FILE: { label: "the settings overlay (PI_SETTINGS_FILE)", tool: "dispatch_set" },
  // Issue #640: a token here is a login to the operator console, which no tool of this session may mint. Issue #708:
  // the key also places the login-codes directory beside the file (`LOGIN_CODES_GUARD`), which no key names itself.
  PI_CONSOLE_TOKENS_FILE: { label: "the console tokens file (PI_CONSOLE_TOKENS_FILE)", tool: "`pi-dispatch-console token add`, `revoke` or `rotate`, in the operator's own shell" },
});

/** The login-codes directory's guard entry (issue #708), minus its path: guarded as a directory. */
export const LOGIN_CODES_GUARD = Object.freeze({ label: "the console's one-time login codes (console-login-codes, beside the tokens file)", tool: "`/dispatch console --link` or `pi-dispatch-console link`, typed by the operator", dir: true });

/**
 * The remembered-device folder's guard entry (issue #849), minus its path: guarded as a directory. A record there is a standing sign-in as the
 * token it names, so a model that could `write` one could make itself a permanent operator, the same reach as adding a token.
 */
export const DEVICE_STORE_GUARD = Object.freeze({ label: "the console's remembered devices (console-devices, beside the tokens file)", tool: "the console's own sign-in", dir: true });

/** The most of a `.env` the guard reads: far above any real one, far below what a device or a huge file could cost. */
export const ENV_READ_MAX = 1024 * 1024;

/**
 * A regular file's text, or null, NEVER hanging and never reading more than `max` bytes (review round 3). Opened
 * O_NONBLOCK, so a FIFO planted as `.env` cannot block the open; `fstat` on the descriptor, so the check is of the
 * file that was opened, not of a name that can be swapped; a regular file only (a FIFO, `/dev/zero` behind a symlink,
 * a directory is null) and at most `max` bytes (a larger one is null, not a prefix); read through that descriptor.
 * A link to a regular file is followed, as a service's loader follows it. Any failure is null.
 */
export function readSmallRegularFile(path, { fs = nodeFs, max = ENV_READ_MAX } = {}) {
  let fd;
  try {
    fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > max) return null;
    const buf = Buffer.alloc(Math.min(Number(st.size), max) + 1);
    let n = 0;
    for (;;) {
      const r = fs.readSync(fd, buf, n, buf.length - n, null);
      if (r === 0) break;
      n += r;
      if (n > max) return null; // it grew past the cap while being read
    }
    return buf.subarray(0, n).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/**
 * The guarded files a folder's `.env` NAMES, and that `.env` itself when it names any (issue #504 part C, review rounds
 * 2 and 3): a deployment built with `init` and `up` and no pointer keeps its paths in its own `.env`, which the panel
 * does not read for configuration (`panelEnv` reads the pointer's folder alone, gate round 1 of issue #471, because a
 * repository can commit a `.env`). So this read may only ADD to the guard, never change what the panel connects to
 * or writes, and it OVER-reads on purpose: a wrongly guarded file costs a refused write, a missed one the bound.
 *
 * For the LAST assignment of each guarded key (`KEY=value`, an `export` prefix allowed; the loaders take the last), it
 * adds every reading a service loader might make of the value: as written, without a trailing ` # comment`, without
 * one surrounding pair of quotes, with every quote removed (`/dep/"projects".json`), and each of those with a leading
 * `~`, `$HOME` or `${HOME}` expanded to `home`. A relative reading resolves against `dir`, the folder the service
 * runs in. Other expansions (`$OTHER`, command substitution) are not followed: a deployment that builds its paths
 * that way is guarded only through the keys the panel itself sees. Read through `readSmallRegularFile`, so a FIFO or a
 * device planted as `.env` adds nothing and cannot hang the session. Never throws.
 */
export function envNamedFiles(dir, { fs = nodeFs, home = homedir() } = {}) {
  const text = readSmallRegularFile(join(dir, ".env"), { fs });
  if (text === null) return [];
  const last = new Map();
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?(PI_[A-Z_]+_FILE)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && Object.hasOwn(GUARDED_ENV_KEYS, m[1])) last.set(m[1], m[2]);
  }
  const out = [];
  for (const [key, raw] of last) {
    const readings = new Set();
    for (const v of [raw, raw.replace(/\s+#.*$/, "")]) {
      for (const w of [v, v.replace(/^(["'])(.*)\1$/, "$2"), v.replace(/["']/g, "")]) {
        readings.add(w);
        readings.add(w.replace(/^(?:~(?=\/|$)|\$HOME(?![A-Za-z0-9_])|\$\{HOME\})/, home));
      }
    }
    for (const r of readings) {
      if (r.trim() === "") continue;
      out.push({ path: nodeResolve(dir, r), ...GUARDED_ENV_KEYS[key] });
      if (key === "PI_CONSOLE_TOKENS_FILE") out.push({ path: loginCodesDir(nodeResolve(dir, r)), ...LOGIN_CODES_GUARD }, { path: consoleDevicesDir(nodeResolve(dir, r)), ...DEVICE_STORE_GUARD });
    }
  }
  if (out.length > 0) out.push({ path: join(dir, ".env"), label: "the deployment's .env, which names these files (PI_*_FILE)", tool: "the operator's own editor" });
  return out;
}

/**
 * Where an absolute path really is, as the kernel would resolve it on create: `{ real, rest }`, `real` the nearest
 * existing ancestor reached with every symlink on the way followed (so it holds no link), `rest` the folded segments
 * below it that do not exist yet. THROWS on anything but "not there", like `targetIdentity`, whose walk this is.
 */
export function realLocation(absPath, { fs = nodeFs } = {}) {
  let path = nodeResolve(absPath);
  for (let hops = 0; hops <= MAX_LINKS; hops++) {
    const { root } = parsePath(path);
    const segments = path.slice(root.length).split(sep).filter(Boolean);
    let cur = root;
    let restarted = false;
    for (let i = 0; i < segments.length; i++) {
      const next = join(cur, segments[i]);
      let st;
      try {
        st = fs.lstatSync(next);
      } catch (err) {
        if (!GONE.has(err?.code)) throw err;
        return { real: cur, rest: segments.slice(i).map(fold) };
      }
      if (st.isSymbolicLink()) {
        path = nodeResolve(dirname(next), fs.readlinkSync(next), ...segments.slice(i + 1));
        restarted = true;
        break;
      }
      cur = next;
    }
    if (!restarted) return { real: cur, rest: [] };
  }
  const loop = new Error("too many symbolic links on the way");
  loop.code = "ELOOP";
  throw loop;
}

/**
 * Is `absPath` the directory `dirPath` or anything under it (issue #708, a `dir: true` guard)? Decided by identity,
 * never by a path string, since a volume can be reached by more than one path that is not a symlink (a macOS firmlink
 * such as `/System/Volumes/Data/...`, a bind mount):
 *   - where the directory exists: some existing ancestor of the target's real location (`realLocation`, links
 *     followed) is the directory's `(dev, ino)`, so a symlink into it, a case variant of its name and `..` all land
 *     on it;
 *   - where it does not exist yet (no code was ever made), as `targetIdentity` judges a file that does not exist: the
 *     directory is its nearest existing ancestor's `(dev, ino)` plus the folded segments below it, and the target is
 *     inside when one of its existing ancestors IS that ancestor (by identity) and the folded path from there down to
 *     the target begins with those segments. A string comparison here was bypassed through a firmlink alias (review
 *     round 1): pi's `write` then made the directory and the code file under the alias.
 * macOS's `/.vol/`, `/.resolve/`, `/.nofollow/` and `/.file/` are the exceptions this walk cannot see through, and `makeWriteGuard` refuses them outright.
 * THROWS like `targetIdentity`.
 */
export function insideDirectory(absPath, dirPath, { fs = nodeFs } = {}) {
  const target = realLocation(absPath, { fs });
  let dirId = null;
  try {
    const st = fs.statSync(dirPath, { bigint: true });
    if (st.isDirectory()) dirId = idOf(st);
  } catch (err) {
    if (!GONE.has(err?.code)) throw err;
  }
  let wantId = dirId;
  let wantRest = [];
  if (dirId === null) {
    const where = realLocation(dirPath, { fs });
    wantId = idOf(fs.statSync(where.real, { bigint: true }));
    wantRest = where.rest;
  }
  for (let p = target.real; ; p = dirname(p)) {
    if (idOf(fs.statSync(p, { bigint: true })) === wantId) {
      const below = [...target.real.slice(p.length).split(sep).filter(Boolean).map(fold), ...target.rest];
      if (wantRest.every((seg, i) => below[i] === seg)) return true;
    }
    if (dirname(p) === p) return false;
  }
}

/** Two identities name one file: the same existing file, or the same not-yet-existing name under the same directory. */
function sameFile(a, b) {
  if (a.kind !== b.kind || a.id !== b.id) return false;
  return a.kind === "file" || a.rest === b.rest;
}

/**
 * The `tool_call` handler. `guardedFiles()` returns `[{ path, label }]`, read per call so a pointer or `.env` change
 * reaches the next call (`label` names the file and its tool, never a full path, for the reason the model sees).
 * Returns `{ block: true, reason }` or undefined. NEVER throws: an error is a block (pi treats a throw as a block too,
 * but with a reason this module did not choose).
 */
export function makeWriteGuard({ guardedFiles, fs = nodeFs, home = homedir(), platform = process.platform, processCwd = () => process.cwd() }) {
  return function writeGuard(event, ctx) {
    const tool = event?.toolName;
    const judgedPath = PATH_WRITE_TOOLS.includes(tool);
    const judgedCommand = JUDGED_COMMAND_TOOLS.includes(tool);
    if (!judgedPath && !judgedCommand) return undefined;
    let guarded;
    try {
      guarded = (guardedFiles() ?? []).filter((g) => typeof g?.path === "string" && g.path !== "");
    } catch (err) {
      return { block: true, reason: `pi-dispatch could not read which files it guards (${codeOf(err)}), so this ${tool} is blocked; run /dispatch to see why` };
    }
    if (guarded.length === 0) return undefined;
    if (judgedCommand) {
      const command = String(event?.input?.command ?? "");
      const hit = guarded.find((g) => commandNames(command, baseName(g.path)));
      return hit ? blocked(tool, hit) : undefined;
    }
    const raw = event?.input?.path;
    if (typeof raw !== "string" || raw === "") {
      return { block: true, reason: `pi-dispatch blocked this ${tool}: its path is not a string, so it cannot tell which file it writes` };
    }
    try {
      for (const abs of guardedTargets(tool, raw, typeof ctx?.cwd === "string" && ctx.cwd !== "" ? ctx.cwd : processCwd(), { home, platform })) {
        const hit = guardedAt(abs);
        if (hit) return blocked(tool, hit);
      }
      return undefined;
    } catch (err) {
      return { block: true, reason: `pi-dispatch blocked this ${tool}: it could not resolve the target path (${codeOf(err)}), and a write it cannot place could be one of the deployment's guarded files` };
    }

    /** The guarded entry `abs` writes, or null. Throws where the target cannot be resolved (the caller blocks). */
    function guardedAt(abs) {
      const target = targetIdentity(abs, { fs });
      for (const g of guarded) {
        if (g.dir === true) {
          // macOS's own root entries: `/.vol/<dev>/<ino>` names any file by number, and `/.resolve/`, `/.nofollow/` and `/.file/` re-resolve what follows them,
          // in combination too. `lstat` answers ENOENT or EINVAL on the way through them, or stops short without an error, so the identity walk below
          // never reaches the folder. These four are every such entry a macOS root holds, and nothing legitimate writes a guarded folder through one.
          if (platform === "darwin" && /^\/\.(?:vol|resolve|nofollow|file)\//.test(fold(abs))) return g;
          const dirAbs = nodeResolve(processCwd(), g.path);
          let inside;
          try {
            inside = insideDirectory(abs, dirAbs, { fs });
          } catch {
            // As for a file below: judged by name, folded, when the identity cannot be read. But only the guarded folder's own identity may go missing:
            // a target whose own path cannot be walked may be a spelling of the folder that the string compare cannot see.
            const f = fold(abs);
            const d = fold(dirAbs);
            let walkable = true;
            try { realLocation(abs, { fs }); } catch { walkable = false; }
            inside = !walkable || f === d || f.startsWith(`${d}${sep}`);
          }
          if (inside) return g;
          continue;
        }
        let id;
        try {
          id = targetIdentity(nodeResolve(processCwd(), g.path), { fs });
        } catch {
          // A guarded file this process cannot resolve: judged by its name instead, folded, which still catches the
          // spelling the operator configured.
          if (fold(abs) === fold(nodeResolve(processCwd(), g.path))) return g;
          continue;
        }
        if (sameFile(target, id)) return g;
      }
      return null;
    }
  };
}

function baseName(p) {
  return parsePath(String(p)).base;
}

function codeOf(err) {
  return typeof err?.code === "string" ? err.code : "error";
}

function blocked(tool, g) {
  return {
    block: true,
    reason: `pi-dispatch blocked this ${tool}: it writes ${g.label}, which only the operator changes (${g.tool ? `the way to ask: ${g.tool}` : "by hand"}). Ask the operator instead.`,
  };
}
