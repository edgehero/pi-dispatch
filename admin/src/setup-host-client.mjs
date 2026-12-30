/** The console's fixed, bounded transport to the local setup child (#774). No provider SDK enters this graph. */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SETUP_LIMITS, SETUP_VERSION, validSetupRequest, validSetupResult } from "@edgehero/pi-dispatch/setup-contract";
import { setupDeploymentIdentity } from "@edgehero/pi-dispatch/setup-lock";
import { resolveSetupWorkerEntry } from "@edgehero/pi-dispatch/setup-host-entry";

/**
 * Resolve from the deployment first; a globally installed console may share its durable worker's module tree. A refusal
 * keeps the first path a check refused for its mode (`loose`, issue #1371), the deployment's before the console's own, so
 * the setup page can name it as `up --console` does (#1354).
 */
export function setupWorkerEntry(deployment, { resolveFrom = () => join(deployment, "node_modules", "@edgehero", "pi-dispatch", "src", "entry.mjs"), resolveOwn = (specifier) => fileURLToPath(import.meta.resolve(specifier)), check = resolveSetupWorkerEntry } = {}) {
  let loose = null;
  for (const lookup of [resolveFrom, resolveOwn]) {
    try {
      const entry = join(dirname(lookup("@edgehero/pi-dispatch/entry")), "cli.mjs");
      const checked = check({ entry });
      if (!checked.refusal) return checked;
      loose ??= checked.loose ?? null;
    } catch { /* the next installed tree may contain the worker */ }
  }
  return { refusal: "unsafe-entry", ...(loose ? { loose } : {}) };
}

/** Private identity also detects a replaced entry between previews without publishing source hashes. */
export function checkedSetupEntry(entry, { check = resolveSetupWorkerEntry, readFile = readFileSync } = {}) {
  const trusted = check({ entry });
  if (trusted.refusal || trusted.entry !== entry) return null;
  try {
    const hash = createHash("sha256").update(readFile(entry)).update(readFile(join(dirname(entry), "..", "package.json"))).digest("hex");
    return { ...trusted, identity: hash };
  } catch { return null; }
}

/** valkey-listen.mjs' journal, by its name alone: that module is the worker's, and never loaded here. */
const LISTEN_JOURNAL = ".pi-dispatch-valkey-listen.json";

/** The parent and private viewer writer bind the same canonical deployment incarnation. */
export const checkedSetupDeployment = setupDeploymentIdentity;

/** argv/cwd/env come only from host wiring; request input never selects any of them. */
export function makeSetupBroker({ hasJournal = existsSync, cliPath, deployment, env = process.env, execPath = process.execPath, spawn = nodeSpawn, random = randomBytes, setTimer = setTimeout, clearTimer = clearTimeout, checkEntry = checkedSetupEntry, checkDeployment = checkedSetupDeployment } = {}) {
  const children = new Set();
  let closed = false;
  const initialEntry = cliPath ? checkEntry(cliPath) : null;
  const initialDeployment = deployment ? checkDeployment(deployment) : null;
  async function request(phase, operation, input = {}, { expected, signal } = {}) {
    const id = random(16).toString("hex");
    const wire = { version: SETUP_VERSION, id, phase, operation, ...(expected ? { expected } : {}), ...(Object.keys(input).length ? { input } : {}) };
    const result = (state, reason) => ({ version: SETUP_VERSION, id, operation, state, reason });
    if (closed || signal?.aborted) return result("refused", "unavailable");
    if (!cliPath || !deployment || !validSetupRequest(wire)) return result("refused", "invalid-request");
    const currentDeployment = checkDeployment(deployment);
    if (!initialDeployment || !currentDeployment || JSON.stringify(initialDeployment) !== JSON.stringify(currentDeployment)) return result("refused", "unsafe-deployment");
    const currentEntry = checkEntry(cliPath);
    if (!initialEntry || !currentEntry || JSON.stringify(initialEntry) !== JSON.stringify(currentEntry)) return result("refused", "unsafe-entry");
    const payload = JSON.stringify(wire);
    if (Buffer.byteLength(payload) > SETUP_LIMITS.inputBytes) return result("refused", "invalid-request");
    return new Promise((done) => {
      let child, timer, killTimer, settled = false, dispatched = false, terminated = false;
      let bytes = 0;
      const chunks = [];
      const uncertain = () => phase === "apply" && dispatched ? "unknown" : "refused";
      const finish = (value) => {
        if (settled) return;
        settled = true;
        clearTimer(timer); clearTimer(killTimer);
        signal?.removeEventListener("abort", abort);
        if (child) children.delete(child);
        chunks.length = 0;
        done(value);
      };
      const terminate = (reason) => {
        if (terminated || settled) return;
        terminated = true;
        clearTimer(timer);
        try { child?.kill("SIGTERM"); } catch { /* already gone */ }
        killTimer = setTimer(() => {
          try { child?.kill("SIGKILL"); } catch { /* already gone */ }
          finish(result(uncertain(), reason));
        }, SETUP_LIMITS.killGraceMs);
        killTimer?.unref?.();
        // A normal close during the grace still reports why the request was interrupted.
        child?.once("close", () => finish(result(uncertain(), reason)));
      };
      const abort = () => terminate("unavailable");
      try {
        child = spawn(execPath, [cliPath, "setup-host"], { cwd: initialDeployment.path, env: { ...env }, shell: false, stdio: ["pipe", "pipe", "pipe"], detached: false });
        children.add(child);
        child.once("error", () => finish(result(uncertain(), "process-failed")));
        child.stdout.on("data", (chunk) => {
          bytes += Buffer.byteLength(chunk);
          if (bytes > SETUP_LIMITS.outputBytes) { terminate("process-failed"); return; }
          chunks.push(Buffer.from(chunk));
        });
        // Even discarded stderr is bounded. It never reaches a response, error or log.
        child.stderr.on("data", (chunk) => { bytes += Buffer.byteLength(chunk); if (bytes > SETUP_LIMITS.outputBytes) terminate("process-failed"); });
        child.stdin.on("error", () => terminate("process-failed"));
        child.once("close", (code) => {
          if (terminated) return;
          let value;
          try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { finish(result(uncertain(), "process-failed")); return; }
          if (!validSetupResult(value) || value.id !== id || value.operation !== operation || !(code === 0 || code === 2 && value.state === "refused")) finish(result(uncertain(), "process-failed"));
          else finish(value);
        });
        signal?.addEventListener("abort", abort, { once: true });
        timer = setTimer(() => terminate("process-timeout"), operation === "setup-doctor" ? SETUP_LIMITS.doctorMs : SETUP_LIMITS.serviceMs);
        timer?.unref?.();
        if (signal?.aborted) { abort(); return; }
        dispatched = true;
        child.stdin.end(payload);
      } catch { finish(result(uncertain(), "process-failed")); }
    });
  }
  /**
   * A change of Valkey's listen address that was cut short (issue #1361), finished by the same child, where its journal stands in the
   * deployment: at this console's start, and after an apply whose end it did not see. The child's own word, or null for none.
   */
  function finish() {
    if (closed || !initialDeployment || !initialEntry || JSON.stringify(checkEntry(cliPath)) !== JSON.stringify(initialEntry) || !hasJournal(join(initialDeployment.path, LISTEN_JOURNAL))) return Promise.resolve(null);
    return new Promise((done) => {
      try {
        const child = spawn(execPath, [cliPath, "setup-host", "--finish"], { cwd: initialDeployment.path, env: { ...env }, shell: false, stdio: ["ignore", "pipe", "ignore"], detached: false });
        children.add(child);
        let text = "";
        const over = (word) => { children.delete(child); done(word); };
        child.stdout.on("data", (chunk) => { if (text.length < 64) text += chunk; });
        child.once("error", () => over("unavailable"));
        child.once("close", () => over(/^[a-z]{1,16}\n$/.test(text) ? text.trim() : "unavailable"));
      } catch { done("unavailable"); }
    });
  }
  /**
   * One of the setup talk's own commands (issue #1762): `setup ready`, `setup listen` or `setup look`, by the entry and in the deployment
   * every other request takes, with nothing of a browser's in its arguments. `look` alone gets a request, on stdin, and answers one line.
   * `{ code, body }`; `code` null where it did not run or was stopped. Its own words go nowhere: `setup ready` keeps them in its file.
   */
  function talk(word, request = null, { timeoutMs = SETUP_LIMITS.serviceMs } = {}) {
    const gone = { code: null, body: null };
    if (closed || !["ready", "listen", "look"].includes(word) || !initialDeployment || !initialEntry || JSON.stringify(checkEntry(cliPath)) !== JSON.stringify(initialEntry) || JSON.stringify(checkDeployment(deployment)) !== JSON.stringify(initialDeployment)) return Promise.resolve(gone);
    return new Promise((done) => {
      let timer = null;
      try {
        const child = spawn(execPath, [cliPath, "setup", word], { cwd: initialDeployment.path, env: { ...env }, shell: false, stdio: [request === null ? "ignore" : "pipe", request === null ? "ignore" : "pipe", "ignore"], detached: false });
        children.add(child);
        let text = "", over = false;
        const end = (value) => { if (over) return; over = true; clearTimer(timer); children.delete(child); done(value); };
        const kill = () => { try { child.kill("SIGKILL"); } catch { /* already gone */ } end(gone); };
        if (timeoutMs !== null) { timer = setTimer(kill, timeoutMs); timer?.unref?.(); }
        child.stdout?.on("data", (chunk) => { text += chunk; if (text.length > SETUP_LIMITS.outputBytes) kill(); });
        child.once("error", () => end(gone));
        child.once("close", (code) => {
          let body = null;
          if (request !== null) { try { body = JSON.parse(text); } catch { /* no answer is null */ } }
          end({ code: Number.isInteger(code) ? code : null, body });
        });
        if (request !== null) { child.stdin.on("error", () => {}); child.stdin.end(JSON.stringify(request)); }
      } catch { done(gone); }
    });
  }
  return {
    finish,
    talk,
    preview: (action, input, opts) => request("plan", action, input, opts),
    async apply(action, { expected, input = {} }, opts = {}) {
      const got = await request("apply", action, input, { ...opts, expected });
      if (got.state === "unknown") void finish();
      return got;
    },
    status: (action, opts) => request("status", action, {}, opts),
    close() {
      closed = true;
      for (const child of children) {
        try { child.kill("SIGTERM"); } catch { /* already gone */ }
        const timer = setTimer(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } }, SETUP_LIMITS.killGraceMs);
        timer?.unref?.();
      }
    },
  };
}
