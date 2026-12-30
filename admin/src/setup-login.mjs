/**
 * The console's browser sign-in for a subscription connection (issue #1193): the person's page
 * starts `pi-dispatch auth login <connection> --frames` on this host (the worker's own entry, as host setup runs it), reads
 * its frames and sends their answers. The login runs where `pi-dispatch auth login` runs at a terminal and writes the same
 * auth store; the console relays a link, a code and a question, and never a token.
 *
 * One sign-in at a time on this console, bound to the person who started it: another person's read, answer or cancel is
 * a 404. It ends on its last frame, on a cancel (a cancel line, then the child killed after 2 seconds), or at
 * `SETUP_LOGIN_MS`, killed and failed as `auth-login-timeout`. Only the frames `auth-login-frames.mjs` writes are kept,
 * each held to its shape again here, at most `SETUP_LOGIN_FRAMES_MAX`.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { LOGIN_LINK_ORIGINS, LOGIN_NOTICES, SETUP_LOGIN_PROVIDERS } from "@edgehero/pi-dispatch/auth-login-frames";

export const SETUP_LOGIN_MS = 10 * 60_000;
export const SETUP_LOGIN_FRAMES_MAX = 32;
export const SETUP_LOGIN_OUTPUT_MAX = 64 * 1024;
const CONNECTION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// The providers' sign-in pages, the worker's own list (issue #1397 added Google's), never a copy that could drift.
const ORIGINS = LOGIN_LINK_ORIGINS;
const STATE_RE = /^[a-z][a-z-]{0,40}$/;
const CODE_RE = /^(?:auth|subscription)-[a-z-]{1,60}$/;

/** A frame as the child wrote it, held to its shape again, or null. */
export function setupLoginFrame(frame) {
  if (frame === null || typeof frame !== "object") return null;
  switch (frame.t) {
    case "link":
      return typeof frame.url === "string" && frame.url.length <= 2048 && URL.canParse(frame.url) && ORIGINS.includes(new URL(frame.url).origin) && new URL(frame.url).protocol === "https:" ? { t: "link", url: frame.url } : null;
    case "code":
      return typeof frame.code === "string" && /^[A-Z0-9-]{4,16}$/.test(frame.code) ? { t: "code", code: frame.code } : null;
    case "notice":
      // Issue #1397: a notice by its closed id; the page renders that id's fixed words, never text from the child.
      return typeof frame.id === "string" && Object.hasOwn(LOGIN_NOTICES, frame.id) ? { t: "notice", id: frame.id } : null;
    case "ask":
      if (frame.kind === "select" && Array.isArray(frame.options)) return { t: "ask", kind: "select", options: frame.options.slice(0, 8).filter((o) => Number.isSafeInteger(o?.n) && typeof o?.label === "string").map((o) => ({ n: o.n, label: o.label.slice(0, 60) })) };
      return frame.kind === "text" ? { t: "ask", kind: "text", hint: frame.hint === "callback-url" ? "callback-url" : "code" } : null;
    case "done":
      return { t: "done", state: typeof frame.state === "string" && STATE_RE.test(frame.state) ? frame.state : "unknown" };
    case "failed":
      return { t: "failed", code: typeof frame.code === "string" && CODE_RE.test(frame.code) ? frame.code : "auth-unavailable" };
    default:
      return null;
  }
}

/**
 * `makeSetupLogins({ cliPath, deployment, env })` -> `{ start, read, answer, cancel, close, busy }`. `cliPath` is the
 * worker's checked entry (`setupWorkerEntry`); its argv, cwd and env come from the host wiring alone. `signedIn({ person })` is told of each
 * first sign-in of Set up that worked.
 */
export function makeSetupLogins({ cliPath, deployment, env = process.env, execPath = process.execPath, spawn = nodeSpawn, random = randomBytes, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, loginMs = SETUP_LOGIN_MS, signedIn = () => {} } = {}) {
  let current = null;
  const CANCELLED = Object.freeze({ t: "failed", code: "auth-login-cancelled" });
  const finish = (session, said) => {
    if (session.state !== "running") return;
    // Issue #1756: however a cancelled one fails, the person stopped it.
    const frame = said?.t === "failed" && session.cancelled ? CANCELLED : said;
    if (frame) session.frames.push(frame);
    session.state = frame?.t === "done" ? "done" : "failed";
    session.endedAt = now();
    clearTimer(session.timer);
    // Issue #1762: what stood here before this sign-in says that a key is missing, so this machine is looked at again.
    if (session.state === "done" && session.provider !== null) signedIn({ person: session.person });
  };
  /** A person's own that still runs, for a page that was read again: its id. */
  const mine = ({ person, provider }) => (current !== null && current.state === "running" && current.person === person && current.provider === provider ? current.id : null);
  const owned = (person, id) => current !== null && current.person === person && current.id === id;

  /**
   * One of a connection, or since issue #1762 the first of a `provider` from Set up: then the child is `setup login`, which puts in place
   * what a login stands on, `another` asks for a second one of it, and `terms` is the person's word on Google's.
   */
  function start({ person, connection = null, provider = null, another = false, terms = false }) {
    if (typeof cliPath !== "string" || typeof deployment !== "string") return { refusal: "Signing in from the browser needs host setup on this console (pi-dispatch service install --console --host-setup).", status: 409 };
    if (typeof person !== "string" || person === "") return { refusal: "Only a signed-in person can sign a connection in.", status: 403 };
    if (provider !== null && !Object.hasOwn(SETUP_LOGIN_PROVIDERS, provider)) return { refusal: "Name the provider to sign in at.", status: 400 };
    if (provider !== null) connection = SETUP_LOGIN_PROVIDERS[provider];
    if (typeof connection !== "string" || !CONNECTION_RE.test(connection)) return { refusal: "Name the connection to sign in.", status: 400 };
    if (current !== null && current.state === "running") return { refusal: `A sign-in of ${current.connection} is under way on this console; finish or cancel it first.`, status: 409 };
    const id = random(16).toString("hex");
    let child;
    try {
      child = spawn(execPath, provider === null ? [cliPath, "auth", "login", connection, "--frames"] : [cliPath, "setup", "login", provider, "--frames", ...(another === true ? ["--another"] : []), ...(terms === true ? ["--accept-terms"] : [])], { cwd: deployment, env, stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      return { refusal: "The sign-in could not be started on this host.", status: 503 };
    }
    const session = { id, person, connection, provider, child, frames: [], state: "running", startedAt: now(), endedAt: null, asks: 0, answered: 0, timer: null, bytes: 0, buffer: "" };
    current = session;
    child.stdout?.setEncoding?.("utf8");
    child.stdout?.on?.("data", (chunk) => {
      session.bytes += chunk.length;
      if (session.bytes > SETUP_LOGIN_OUTPUT_MAX) {
        finish(session, { t: "failed", code: "auth-login-output-too-long" });
        child.kill?.("SIGKILL");
        return;
      }
      session.buffer += chunk;
      let at;
      while ((at = session.buffer.indexOf("\n")) >= 0) {
        const line = session.buffer.slice(0, at);
        session.buffer = session.buffer.slice(at + 1);
        let parsed;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        const frame = setupLoginFrame(parsed);
        if (frame === null) continue;
        if (frame.t === "done" || frame.t === "failed") finish(session, frame);
        else if (session.frames.length < SETUP_LOGIN_FRAMES_MAX) {
          session.frames.push(frame);
          if (frame.t === "ask") session.asks += 1;
        }
      }
    });
    child.on?.("error", () => finish(session, { t: "failed", code: "auth-unavailable" }));
    child.on?.("close", () => finish(session, { t: "failed", code: "auth-unavailable" }));
    session.timer = setTimer(() => {
      finish(session, { t: "failed", code: "auth-login-timeout" });
      child.kill?.("SIGKILL");
    }, loginMs);
    session.timer?.unref?.();
    return { id, connection };
  }

  function read({ person, id }) {
    if (!owned(person, id)) return { refusal: "No sign-in of yours has that id.", status: 404 };
    const s = current;
    const open = s.state === "running" && !s.cancelled && s.asks > s.answered ? s.frames.filter((f) => f.t === "ask").at(-1) : null;
    return { id: s.id, connection: s.connection, state: s.state, frames: s.frames.filter((f) => f.t !== "ask"), ask: open ?? null, startedAt: s.startedAt, endedAt: s.endedAt };
  }

  function answer({ person, id, text }) {
    if (!owned(person, id)) return { refusal: "No sign-in of yours has that id.", status: 404 };
    const s = current;
    if (s.state !== "running" || s.cancelled || s.asks <= s.answered) return { refusal: "The sign-in asks nothing now.", status: 409 };
    if (typeof text !== "string" || text.trim() === "" || text.length > 4096) return { refusal: "The answer is text of at most 4096 characters.", status: 400 };
    s.answered += 1;
    s.child.stdin?.write?.(`${JSON.stringify({ answer: text.trim() })}\n`);
    return { ok: true };
  }

  function cancel({ person, id }) {
    if (!owned(person, id)) return { refusal: "No sign-in of yours has that id.", status: 404 };
    const s = current;
    if (s.state !== "running" || s.cancelled) return { ok: true };
    // The new sign-in may be written just then, and "cancelled" would be untrue of it: the child says how it ended, within the grace.
    s.cancelled = true;
    s.child.stdin?.write?.(`${JSON.stringify({ cancel: true })}\n`);
    const killer = setTimer(() => { finish(s, CANCELLED); s.child.kill?.("SIGKILL"); }, 2000);
    killer?.unref?.();
    return { ok: true };
  }

  return {
    start,
    mine,
    read,
    answer,
    cancel,
    busy: () => current !== null && current.state === "running",
    close() {
      if (current?.state === "running") {
        current.child.kill?.("SIGKILL");
        finish(current, { t: "failed", code: "auth-login-cancelled" });
      }
    },
  };
}
