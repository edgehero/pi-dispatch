/**
 * The console's relay to the GitHub App's browser setup (issue #1265, closes `OQ-054`; `INT-CONSOLE-SETUP-HOST`, "The
 * GitHub App"): `pi-dispatch setup github --frames` on this console's own host, the worker's checked entry, its argv,
 * cwd and environment fixed by the host wiring, as the subscription sign-in starts `auth login --frames`
 * (`setup-login.mjs`). Every input reaches the child on stdin, never as a flag; every frame it writes is held to the
 * contract's shape again here (`githubAppFrameOf`) and anything else is dropped.
 *
 * ONE SETUP AT A TIME, bound to the console session that confirmed Create on GitHub (its id and its person): another
 * session's ask is refused, and a sign-in that ends (`isAuthorized`, asked every second) ends the setup, since nobody is
 * left who may confirm its write. What the page shows of it (`view()`) is what every operator may read: the step, the
 * App's id, slug and owner, the port, and the refusals said; never the form's door, which only the confirm's own answer
 * carries, and never a code, a state, a key or a secret, which this process never holds. A pasted address is handed
 * to the child and dropped here.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { GITHUB_APP_LIMITS, githubAppFrameOf, githubAppStartOf } from "@edgehero/pi-dispatch/setup-contract";

/** How long a setup that ended stays on the page, saying how it ended. */
export const GITHUB_APP_ENDED_SHOWN_MS = 10 * 60_000;
const ID_RE = /^[a-f0-9]{32}$/;

export function makeSetupGithubApps({ cliPath, deployment, env = process.env, execPath = process.execPath, spawn = nodeSpawn, random = randomBytes, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, interval = setInterval, clearIntervalFn = clearInterval, limits = GITHUB_APP_LIMITS, isAuthorized = () => true } = {}) {
  let current = null;
  let closed = false;

  const refused = (reason) => ({ state: "refused", reason });
  const available = () => !closed && typeof cliPath === "string" && cliPath !== "" && typeof deployment === "string" && deployment !== "";

  function settle(flow, ref, frame) {
    const waiting = flow.pending.get(ref);
    if (!waiting) return;
    flow.pending.delete(ref);
    clearTimer(waiting.timer);
    waiting.resolve(frame);
  }

  function ended(flow, reason) {
    if (flow.state === "ended") return;
    flow.state = "ended";
    flow.step = "ended";
    flow.ended = reason;
    flow.endedAt = Number(now());
    // A child that went away answers what waits for it as failed, so a start an older worker cannot run says so.
    // A write that was in flight may have landed: unknown, never refused.
    for (const [ref, waiting] of [...flow.pending.entries()]) settle(flow, ref, waiting.writes ? { state: "unknown", reason: "process-failed" } : refused(reason === "process-failed" ? "process-failed" : "session-ended"));
    const killer = setTimer(() => { try { flow.child.kill?.("SIGKILL"); } catch { /* gone */ } }, 2_000);
    killer?.unref?.();
  }

  function onFrame(flow, frame) {
    if (frame.t === "answer") {
      // The steps follow what the child answered, never what was asked.
      if (frame.app && flow.app === null) { flow.app = frame.app; flow.step = "created"; }
      settle(flow, frame.ref, frame);
      return;
    }
    if (frame.t === "created") { flow.app = frame.app; if (flow.step === "waiting") flow.step = "created"; return; }
    if (frame.t === "refused") { if (flow.refusals.length < limits.refusalsKept) flow.refusals.push(frame.reason); return; }
    if (frame.t === "ended") ended(flow, frame.reason);
  }

  /** Write one command and wait for its answer: the frame, or a closed refusal when the setup ended or did not answer. */
  function ask(flow, msg, timeoutMs = limits.answerMs) {
    if (flow.state !== "running") return Promise.resolve(refused("session-ended"));
    const ref = flow.nextRef++;
    return new Promise((resolve) => {
      const timer = setTimer(() => { flow.pending.delete(ref); resolve({ state: msg.write || msg.installation ? "unknown" : "refused", reason: "process-failed" }); }, timeoutMs);
      timer?.unref?.();
      flow.pending.set(ref, { resolve, timer, writes: Boolean(msg.write || msg.installation) });
      try {
        flow.child.stdin.write(`${JSON.stringify({ ref, ...msg })}\n`);
      } catch {
        settle(flow, ref, refused("process-failed"));
      }
    });
  }

  const owned = (owner, id) => current !== null && typeof id === "string" && ID_RE.test(id) && current.id === id && owner?.sessionId === current.sessionId && owner?.person === current.person;

  const sweeper = interval(() => {
    if (current?.state !== "running") return;
    let ok = false;
    try { ok = isAuthorized({ id: current.sessionId, name: current.person }) === true; } catch { ok = false; }
    if (!ok) endFlow(current, "session-ended");
  }, 1_000);
  sweeper?.unref?.();

  function endFlow(flow, reason) {
    if (flow.state !== "running") return;
    try { flow.child.stdin.write(`${JSON.stringify({ ref: flow.nextRef++, end: true })}\n`); } catch { /* gone */ }
    ended(flow, reason);
  }

  /**
   * Start a setup: `{ id, open: { url, port, expiresAt } }`, the form's address for the person who confirmed it alone, or
   * `{ refusal: reason }`.
   */
  async function start({ sessionId, person, input }) {
    if (!available()) return { refusal: "unavailable" };
    if (typeof sessionId !== "string" || sessionId === "" || typeof person !== "string" || person === "") return { refusal: "invalid-request" };
    const wire = githubAppStartOf(input);
    if (wire === null) return { refusal: "invalid-request" };
    if (current?.state === "running") return { refusal: "setup-busy" };
    const id = random(16).toString("hex");
    let child;
    try {
      child = spawn(execPath, [cliPath, "setup", "github", "--frames"], { cwd: deployment, env, stdio: ["pipe", "pipe", "ignore"], shell: false });
    } catch {
      return { refusal: "process-failed" };
    }
    const flow = { id, sessionId, person, shape: wire.shape, name: wire.name, org: wire.org ?? null, child, state: "running", step: "waiting", app: null, port: null, refusals: [], ended: null, startedAt: Number(now()), endedAt: null, pending: new Map(), nextRef: 1, bytes: 0, buffer: "" };
    current = flow;
    child.stdout?.setEncoding?.("utf8");
    child.stdout?.on?.("data", (chunk) => {
      flow.bytes += chunk.length;
      if (flow.bytes > limits.outputBytes) { ended(flow, "process-failed"); try { child.kill?.("SIGKILL"); } catch { /* gone */ } return; }
      flow.buffer += chunk;
      let at;
      while ((at = flow.buffer.indexOf("\n")) >= 0) {
        const line = flow.buffer.slice(0, at);
        flow.buffer = flow.buffer.slice(at + 1);
        let parsed;
        try { parsed = JSON.parse(line); } catch { continue; }
        const frame = githubAppFrameOf(parsed);
        if (frame !== null) onFrame(flow, frame);
      }
    });
    child.stdin?.on?.("error", () => ended(flow, "process-failed"));
    child.on?.("error", () => ended(flow, "process-failed"));
    child.on?.("close", () => ended(flow, flow.state === "running" ? "process-failed" : flow.ended));
    const answer = await new Promise((resolve) => {
      const timer = setTimer(() => { flow.pending.delete(0); resolve(refused("process-failed")); }, limits.answerMs);
      timer?.unref?.();
      flow.pending.set(0, { resolve, timer });
      try { child.stdin.write(`${JSON.stringify({ ref: 0, start: wire })}\n`); } catch { settle(flow, 0, refused("process-failed")); }
    });
    if (answer.state !== "applied" || !answer.open) {
      endFlow(flow, answer.reason ?? "process-failed");
      return { refusal: answer.reason ?? "process-failed" };
    }
    flow.port = answer.open.port;
    return { id, open: { ...answer.open } };
  }

  return {
    available,
    start,
    busy: () => current?.state === "running",
    /** The running setup's owner, for a refusal that names who holds it. */
    holder: () => (current?.state === "running" ? current.person : null),
    /** Whether `owner` (`{ sessionId, person }`) started setup `id`, which still runs. */
    owns: (owner, id) => owned(owner, id) && current.state === "running",
    /** What every operator may read of the current setup, or of one that ended in the last ten minutes; null for none. */
    view() {
      if (current === null) return null;
      if (current.state === "ended" && Number(now()) - current.endedAt > GITHUB_APP_ENDED_SHOWN_MS) return null;
      return { id: current.id, running: current.state === "running", step: current.step, shape: current.shape, name: current.name, org: current.org, person: current.person, app: current.app ? { ...current.app } : null, port: current.port, refusals: [...current.refusals], ended: current.ended, startedAt: current.startedAt, endedAt: current.endedAt };
    },
    /** One command of the owner's running setup: its answer frame, or a closed refusal. */
    async command(owner, id, msg) {
      if (!owned(owner, id)) return refused(current !== null && current.id === id && current.state !== "running" ? "session-ended" : "invalid-request");
      const got = await ask(current, msg);
      if (current?.id === id && current.state === "running") {
        if (msg.write && (got.state === "applied" || got.state === "partial")) current.step = "written";
        if (msg.installation && (got.state === "applied" || got.state === "unchanged")) current.step = "installed";
      }
      return got;
    },
    /** End the owner's setup. */
    end(owner, id) {
      if (!owned(owner, id) || current.state !== "running") return refused("session-ended");
      endFlow(current, "cancelled");
      return { state: "applied", reason: "ready" };
    },
    close() {
      closed = true;
      clearIntervalFn(sweeper);
      if (current?.state === "running") endFlow(current, "cancelled");
    },
  };
}
