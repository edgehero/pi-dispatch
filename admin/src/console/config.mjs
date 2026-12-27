/**
 * The console's configuration (issue #640): which deployment, its environment, and the validated settings the server
 * runs with. Every problem is a refusal sentence; nothing here throws for bad input and nothing falls back silently to
 * a default the operator did not ask for (a bound out of range is refused, not clamped, because a clamped idle timeout
 * is a session living longer than the operator configured).
 *
 * WHICH DEPLOYMENT: `--deployment <dir>`, else the deployment pointer's folder (the one the setup wizard wrote, read
 * through `readPointer`), else the current directory. Its `.env` is read with the worker's `deploymentServiceEnv`, the
 * resolver the panel uses (`panelEnv`, read-model.mjs): one descriptor, nothing taken from a file another account can
 * write, an export in this shell outranking the file. Only the keys below are taken from it.
 */
import * as nodeFs from "node:fs";
import { isAbsolute, resolve as resolvePath } from "node:path";
import { DEFAULT_VALKEY_URL, logsDirPath } from "@edgehero/pi-dispatch/config";
import { sandboxHostsPath } from "@edgehero/pi-dispatch/sandbox-hosts";
import { deploymentServiceEnv } from "@edgehero/pi-dispatch/service-env";
import { pointerPath, readPointer } from "../deployment-pointer.mjs";
import { GATEWAY_HOSTS, hostnameOf } from "./guards.mjs";
import { parseListen } from "./listen.mjs";

/** The keys the console reads from the deployment's `.env`. */
export const CONSOLE_ENV_KEYS = Object.freeze([
  "PI_SANDBOX_GATEWAYS_FILE",
  "PI_SANDBOX_HOSTS_FILE",
  "PI_CONSOLE_LISTEN",
  "PI_CONSOLE_TOKENS_FILE",
  "PI_CONSOLE_ALLOWED_HOSTS",
  "PI_CONSOLE_READ_ONLY",
  "PI_CONSOLE_BIND_PUBLIC",
  "PI_CONSOLE_IDLE_MINUTES",
  "PI_CONSOLE_MAX_HOURS",
  "PI_CONSOLE_MAX_STREAMS",
  "PI_LOGS_DIR",
  "VALKEY_URL",
  "PI_PAUSE_WINDOWS_FILE",
  "PI_CONSOLE_LAN",
  "PI_CONSOLE_LAN_PORT",
  // Issue #1192: the two settings that decide how a kept HTML page opens. Read from the deployment's `.env` like the
  // console's own keys: the service unit loads no EnvironmentFile (deploy/console.service), so a key missing here is
  // one an operator writes into `.env` and the console never sees, which is what PI_ARTIFACTS_RENDER_HTML was until now.
  "PI_ARTIFACTS_RENDER_HTML",
  "PI_ARTIFACTS_SCRIPTS",
  // Issue #1329: whether this console draws a page somebody made as a view of a project.
  "PI_CUSTOM_VIEWS",
]);

// Path-valued keys a `.env` may write relative; resolved against the deployment folder, as panelEnv does.
// PI_SANDBOX_HOSTS_FILE is not one: sandboxHostsPath trims it and resolves it against the same folder, and resolving it
// here first would turn a quoted blank, which means unset, into the deployment folder itself.
const PATH_KEYS = new Set(["PI_SANDBOX_GATEWAYS_FILE", "PI_CONSOLE_TOKENS_FILE", "PI_LOGS_DIR", "PI_PAUSE_WINDOWS_FILE"]);

export const DEFAULT_LISTEN = "127.0.0.1:4790";

/**
 * The deployment folder: the flag, else the pointer's, else `cwd`. Returns `{dir, source, notice}`; `notice` names an
 * ignored pointer (never fatal: a broken pointer leaves the console where it would be without one, as for the panel).
 */
export function deploymentDirOf({ arg = null, env = process.env, fs = nodeFs, cwd = process.cwd() } = {}) {
  if (typeof arg === "string" && arg !== "") return { dir: resolvePath(cwd, arg), source: "--deployment", notice: undefined };
  const res = readPointer({ path: pointerPath(env), fs });
  if (res.pointer) return { dir: res.pointer.deploymentDir, source: "pointer", notice: undefined };
  const notice = res.ignored ? `the deployment pointer was ignored (${res.ignored}), so the current directory is used` : undefined;
  return { dir: cwd, source: "cwd", notice };
}

/**
 * This shell's environment with the deployment `.env` filled in for `CONSOLE_ENV_KEYS`. Returns `{env, notice}`;
 * `notice` names keys and files, never a value (a VALKEY_URL may carry a password).
 */
export function consoleEnv({ env = process.env, dir, fs = nodeFs, platform = process.platform, uid = process.geteuid?.() }) {
  const res = deploymentServiceEnv({ env, dir, keys: CONSOLE_ENV_KEYS, platform, fs, uid });
  const out = res.env;
  for (const [key, value] of Object.entries(res.fromFile)) {
    if (PATH_KEYS.has(key) && value !== "" && !isAbsolute(value)) out[key] = resolvePath(dir, value);
  }
  const said = [];
  if (res.unreadable) said.push(`${res.path} could not be read (${res.unreadable}), so only this shell's environment is used`);
  if (res.untrusted) said.push(`${res.path} ${res.untrusted}, so nothing was taken from it`);
  if (res.hazardSkipped.length > 0) said.push(`${res.path} line ${res.hazard.line} ${res.hazard.what}, so none of ${res.hazardSkipped.join(", ")} was read from it`);
  if (res.unread.length > 0) said.push(`${res.path} assigns ${res.unread.map((u) => u.key).join(", ")} in a form the service's loader may read differently, so those values were not used`);
  if (res.disagreements.length > 0) said.push(`this shell and ${res.path} set ${res.disagreements.map((d) => d.key).join(", ")} differently; the shell's value is used`);
  return { env: out, notice: said.length > 0 ? said.join("; ") : undefined };
}

/** A whole number in [min, max] from `raw`, else `fallback` when unset, else a refusal naming the key. */
function boundedInt(raw, name, fallback, min, max) {
  if (raw === undefined || raw === "") return { value: fallback };
  const text = String(raw).trim();
  if (!/^[0-9]{1,6}$/.test(text) || Number(text) < min || Number(text) > max) {
    return { refusal: `${name} must be a whole number from ${min} to ${max} (got ${JSON.stringify(String(raw).slice(0, 20))})` };
  }
  return { value: Number(text) };
}

/** `1` turns a switch on; unset or empty is off; anything else is refused rather than guessed at. */
function flag(raw, name) {
  if (raw === undefined || raw === "" || raw === "0") return { value: false };
  if (raw === "1") return { value: true };
  return { refusal: `${name} must be 1 or unset (got ${JSON.stringify(String(raw).slice(0, 20))})` };
}

/**
 * The validated console settings for `env` (already layered by `consoleEnv`) in deployment folder `dir`. Returns the
 * config object or `{refusal}`.
 *
 * `tokensPath` follows `tokensFilePath` in worker/src/console-tokens.mjs (PI_CONSOLE_TOKENS_FILE, else
 * `console-tokens.json`, resolved against the deployment folder); the CLI passes that function in as `tokensFilePath`
 * so the rule has one home, and the fallback here exists only so this module loads without it.
 */
export function consoleConfig({ env, dir, platform = process.platform, tokensFilePath = null }) {
  const bindPublic = flag(env.PI_CONSOLE_BIND_PUBLIC, "PI_CONSOLE_BIND_PUBLIC");
  if (bindPublic.refusal) return bindPublic;
  const readOnly = flag(env.PI_CONSOLE_READ_ONLY, "PI_CONSOLE_READ_ONLY");
  if (readOnly.refusal) return readOnly;
  // Issue #1162: whether an HTML page a job or a resident kept is rendered (sandboxed, `ARTIFACT_HTML_CSP`) rather than
  // shown as its text. Off unless this host says 1.
  const renderHtml = flag(env.PI_ARTIFACTS_RENDER_HTML, "PI_ARTIFACTS_RENDER_HTML");
  if (renderHtml.refusal) return renderHtml;
  // Issue #1192: whether such a page's own scripts run, inside the console's sealed frame (`ARTIFACT_SCRIPTS_CSP`,
  // artifact-api.mjs). Off unless this host says 1, and only beside PI_ARTIFACTS_RENDER_HTML=1: scripts in a page that is
  // shown as text would be a setting that does nothing, so the pair is refused rather than quietly ignored.
  const scripts = flag(env.PI_ARTIFACTS_SCRIPTS, "PI_ARTIFACTS_SCRIPTS");
  if (scripts.refusal) return scripts;
  if (scripts.value && !renderHtml.value) return { refusal: "PI_ARTIFACTS_SCRIPTS=1 needs PI_ARTIFACTS_RENDER_HTML=1: a page's scripts run only where it is opened as a page" };
  // Issue #1329: a project's custom views, on unless this host says 0. They need the two settings above, which are off by default.
  if (!["", "0", "1"].includes(env.PI_CUSTOM_VIEWS ?? "")) return { refusal: `PI_CUSTOM_VIEWS must be 0, 1 or unset (got ${JSON.stringify(String(env.PI_CUSTOM_VIEWS).slice(0, 20))})` };
  const listen = parseListen(String(env.PI_CONSOLE_LISTEN ?? "").trim() || DEFAULT_LISTEN, { bindPublic: bindPublic.value, platform });
  if (listen.refusal) return listen;

  const allowedHosts = [];
  for (const entry of String(env.PI_CONSOLE_ALLOWED_HOSTS ?? "").split(",").map((s) => s.trim()).filter((s) => s !== "")) {
    const name = hostnameOf(entry);
    if (name === null || (entry.includes(":") && !entry.startsWith("["))) {
      return { refusal: `PI_CONSOLE_ALLOWED_HOSTS entry ${JSON.stringify(entry.slice(0, 64))} is not a hostname; list bare names, comma separated, without a port or scheme` };
    }
    if (GATEWAY_HOSTS.includes(name)) {
      return { refusal: `PI_CONSOLE_ALLOWED_HOSTS lists ${name}, a container gateway name; a job container reaches the host by that name, so the console never answers it. Remove it` };
    }
    allowedHosts.push(name);
  }

  const idle = boundedInt(env.PI_CONSOLE_IDLE_MINUTES, "PI_CONSOLE_IDLE_MINUTES", 60, 5, 1440);
  if (idle.refusal) return idle;
  const maxHours = boundedInt(env.PI_CONSOLE_MAX_HOURS, "PI_CONSOLE_MAX_HOURS", 12, 1, 168);
  if (maxHours.refusal) return maxHours;
  const streams = boundedInt(env.PI_CONSOLE_MAX_STREAMS, "PI_CONSOLE_MAX_STREAMS", 4, 1, 32);
  if (streams.refusal) return streams;
  // Issue #882: the opt-in listener on the local network, announced as pi-dispatch.local (lan.mjs). Its port is the console's
  // own, or 80 on macOS where that binds, unless PI_CONSOLE_LAN_PORT names one.
  const lan = flag(env.PI_CONSOLE_LAN, "PI_CONSOLE_LAN");
  if (lan.refusal) return lan;
  const lanPortSet = String(env.PI_CONSOLE_LAN_PORT ?? "").trim() !== "";
  const lanPort = lanPortSet ? boundedInt(env.PI_CONSOLE_LAN_PORT, "PI_CONSOLE_LAN_PORT", 4790, 1, 65535) : { value: null };
  if (lanPort.refusal) return lanPort;

  const inDir = (p) => (isAbsolute(p) ? p : resolvePath(dir, p));
  const tokensPath = typeof tokensFilePath === "function" ? tokensFilePath(env, dir) : inDir(env.PI_CONSOLE_TOKENS_FILE || "console-tokens.json");
  return {
    dir,
    listen,
    tokensPath,
    allowedHosts,
    readOnly: readOnly.value,
    renderHtml: renderHtml.value,
    scripts: scripts.value,
    customViews: env.PI_CUSTOM_VIEWS !== "0",
    bindPublic: bindPublic.value,
    idleMs: idle.value * 60_000,
    maxMs: maxHours.value * 3_600_000,
    maxStreams: streams.value,
    lan: { on: lan.value, port: lanPort.value },
    logsDir: inDir(logsDirPath(env)),
    // The worker's own default, by its one constant: a Valkey client compares the URL it dials with the one a `.env`
    // names (issue #845), so a second spelling of the default would be a second Valkey there.
    valkeyUrl: env.VALKEY_URL || DEFAULT_VALKEY_URL,
    // The panel's default (resolvePaths): the deployment folder's pause-windows.json, which `init` scaffolds.
    pauseWindowsPath: inDir(env.PI_PAUSE_WINDOWS_FILE || "pause-windows.json"),
    // The worker's one rule for this file (issue #806): the sandbox service reads and writes the same path.
    sandboxHostsFile: sandboxHostsPath(env, dir),
    sandboxGatewaysFile: inDir(env.PI_SANDBOX_GATEWAYS_FILE || "sandbox-gateways.json"),
  };
}
