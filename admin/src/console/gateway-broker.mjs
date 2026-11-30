/** Console-owned human authorization. No runtime socket or terminal bytes enter this process (#754). */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { makeGatewayStore, gatewaySessionKey, GATEWAY_AUTH_MS } from "@edgehero/pi-dispatch/sandbox-gateway-protocol";
import { readSandboxSessions } from "@edgehero/pi-dispatch/sandbox-sessions";
import { gatewayRunFacts } from "./gateway-run-facts.mjs";

const SECRET = /^[A-Za-z0-9_-]{43}$/;
const digest = (v) => createHash("sha256").update(v).digest("hex");
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const idOk = (v) => typeof v === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(v);
const hostOk = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);
const tuple = (v) => JSON.stringify([v?.host, v?.id, v?.venue, v?.containerId, v?.nonce]);
const input = (v, keys) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).every((k) => keys.includes(k));
export const GATEWAY_BROKER_LIMITS = Object.freeze({ pending: 256, perSession: 4, pendingMs: 300000, tickMs: 1000 });
// How long an authorized attachment the broker cannot judge stays held after its last renewal (issue #1128): its lease,
// plus a tick. Its owner key expires by then whatever the hosts' clocks say, since the lease ran from a Redis instant
// read before that renewal, so the store would refuse any renewal and its gateway has ended the terminal.
const UNRENEWED_HOLD_MS = GATEWAY_AUTH_MS + GATEWAY_BROKER_LIMITS.tickMs;
export const GATEWAY_REFUSALS = Object.freeze({
  disabled: "Browser terminals are not enabled for this host. Use Open in Terminal or copy its command.",
  configuration: "Gateway enrollment changed or could not be read. Restart from Sandboxes after checking the console host.",
  origin: "Open the console at the exact origin recorded in gateway enrollment, then restart from Sandboxes.",
  phone: "Browser terminals require a window wider than 760 pixels. Copy the sandbox command on this screen.",
  target: "This exact sandbox shell is no longer registered. Open it in your terminal first, then reload Sandboxes.",
  changed: "This launch belongs to another tab or sign-in, or has expired. Restart from Sandboxes.",
  token: "The token did not match this session's current operator. Enter that operator's token again.",
  busy: "This sign-in has too many pending terminal launches. Finish or restart an existing launch.",
  unavailable: "Browser-terminal authorization could not be read. No attachment was authorized; retry from Sandboxes.",
  audit: "The authorization audit could not be written. No terminal was authorized; inspect the console audit directory.",
  watch: "No browser driver currently permits watching this exact shell. Reload its run page or Sandboxes.",
  "watch-limit": "Three watch slots, including pending openings, are already in use. Wait until a watch stops, then verify again.",
  "watch-disabled": "The driver turned watching off or renewed consent. Reload the run page or Sandboxes before opening a fresh watch.",
  "watch-removed": "This watch was removed. Reload the run page or Sandboxes before requesting a fresh watch.",
  "driver-ended": "The browser driver disconnected or changed. Reload the run page or Sandboxes; a native-only shell cannot be watched.",
  "self-watch": "This sign-in already drives this sandbox. Use its existing workspace. Watching requires a separate operator sign-in.",
});

export function makeGatewayBroker({ redis, sessions, readTokens, findToken, readRegistry, audit, readOnly = () => false, now = Date.now, random = randomBytes, store = null, readSessions = () => readSandboxSessions(redis), readRun = async () => null, schedule = true } = {}) {
  const protocol = store ?? makeGatewayStore({ redis });
  const held = new Map();
  const pending = new Map();
  let running = false, closed = false, viewCache = null;
  const refusal = (key) => ({ refused: key, error: GATEWAY_REFUSALS[key] ?? GATEWAY_REFUSALS.unavailable });
  const protocolRefusal = (result) => refusal(["watch-limit", "watch-disabled", "watch-removed", "driver-ended", "self-watch"].includes(result?.refused) ? result.refused : "changed");
  const secret = () => random(32).toString("base64url");
  const full = (sessionId) => held.size + pending.size >= GATEWAY_BROKER_LIMITS.pending || [...held.values()].filter((e) => e.sessionId === sessionId).length + [...pending.values()].filter((id) => id === sessionId).length >= GATEWAY_BROKER_LIMITS.perSession;
  // Each judgment below is "live", "lost" or "unknown" (issue #1122). Unknown is a file that could not be read: the
  // tokens file or enrollment answered `{refusal}` (half written by an editor that saves in place, say), or the session
  // store could not judge a remembered device's record. It says nothing about whether anyone revoked the operator. A
  // sign-in the store no longer holds (signed out) is lost whatever the tokens file says: that needs no file.
  const operator = (sessionId, tokens = readTokens) => {
    if (closed || readOnly() || !sessions.holds(sessionId)) return "lost";
    const read = tokens();
    if (!read?.file) return read?.refusal ? "unknown" : "lost";
    const verdict = sessions.verdict(sessionId, read.file);
    return verdict.unjudged ? "unknown" : verdict.session?.role === "operator" ? "live" : "lost";
  };
  const enrolled = (entry, enrollment = readRegistry) => {
    const read = enrollment();
    if (read.refusal) return "unknown";
    return read.config && read.digest === entry.registryDigest && read.config.consoleOrigin === entry.consoleOrigin && read.config.hosts[entry.target.host]?.origin === entry.gatewayOrigin ? "live" : "lost";
  };
  // A launch, its context and its step-up refuse anything short of live, as they always have.
  const live = (session, tokens = readTokens) => session?.role === "operator" && operator(session.id, tokens) === "live";
  const registryFor = (entry, enrollment = readRegistry) => enrolled(entry, enrollment) === "live";
  // A held attachment as both passes of a tick judge it. A loss either read proves wins over the other's unknown.
  const standing = (entry, tokens = readTokens, enrollment = readRegistry) => {
    const signedIn = operator(entry.sessionId, tokens);
    if (signedIn === "lost") return "lost";
    const host = enrolled(entry, enrollment);
    return host === "lost" ? "lost" : signedIn === "unknown" || host === "unknown" ? "unknown" : "live";
  };
  // The registrations one fleet read shows for `host:id`, or null when that read cannot say (issue #1128): it did not
  // answer (it threw, or answered `{unreachable}`), or it left the shell out of a list that may not be whole, one cut at
  // its cap (`more`) or one that left out rows it could not parse (`unreadable`). Neither proves the shell went.
  const registrationsOf = (read, host, id) => {
    if (!read || read.unreachable || !Array.isArray(read.sessions)) return null;
    const same = read.sessions.filter((s) => s?.host === host && s?.id === id);
    return same.length || !(read.more > 0 || read.unreadable > 0) ? same : null;
  };
  // A target's shell as one fleet read shows it: "live" for its exact tuple, "lost" when its `host:id` names another
  // container or nonce (replaced) or is absent from a whole list, and "unknown" when the read cannot say.
  const shellStanding = (target, read) => {
    const same = registrationsOf(read, target.host, target.id);
    return same === null ? "unknown" : same.some((s) => tuple(s) === tuple(target)) ? "live" : "lost";
  };
  async function registered(target) {
    let read;
    try { read = await readSessions(); } catch { read = null; }
    return shellStanding(target, read);
  }
  function record(actor, kind, target, outcome = "ok", reason) {
    audit.append({ actor, action: "write", kind, target, outcome, ...(reason ? { reason } : {}) });
  }
  async function revoke(id, entry, reason) {
    held.delete(id);
    await protocol.revoke({ intentId: id, owner: entry.owner, reason });
  }
  // Identity first (issues #1039, #1048). The token file, the console session and enrollment are synchronous reads,
  // so an operator whose token went, whose sign-in ended or whose host's enrollment changed is revoked here at once:
  // never after the clock and fleet reads below, and never skipped because the previous tick is still running.
  // Revoked only after the lease it last renewed ran out, the gateway's own deadline comes first and the browser
  // reads "could not confirm its authority" for a revocation the console had already decided. It renews nothing.
  // An unknown standing revokes nothing here or in the full judgment: the gateway reads no stored reason but the
  // shell's (issue #1129), so any other revocation it reads before its own deadline says "Operator session ended"
  // (issue #1122).
  function revokeLost() {
    // One read of each file serves the whole pass. A read that throws caches nothing, and each entry skips this pass.
    let tokens, enrollment;
    const tokensOnce = () => tokens ??= readTokens(), enrollmentOnce = () => enrollment ??= readRegistry();
    const revoking = [];
    for (const [id, entry] of held) {
      let judged;
      try { judged = standing(entry, tokensOnce, enrollmentOnce); } catch { continue; /* The full judgment drops it, as before. */ }
      if (judged === "lost") revoking.push(revoke(id, entry, "session-ended").catch(() => { /* Not renewed either, so its short lease expires. */ }));
    }
    return Promise.all(revoking);
  }
  async function tick() {
    if (closed || held.size === 0) return;
    const revoked = revokeLost();
    if (running || held.size === 0) { await revoked; return; }
    running = true;
    try {
      // Capture Redis's instant BEFORE the identity/registration judgment each renewal rests on (the one after the
      // fleet read, not the early one above). Carry this immutable observation into every lease write; a delayed
      // command cannot buy five new seconds.
      let clock;
      try { clock = await protocol.observeTime(); } catch { clock = null; }
      const observedAt = clock?.ok && Number.isSafeInteger(clock.nowMs) && clock.nowMs >= 0 ? clock.nowMs : null;
      // One bounded fleet read serves every intent. Serial reads per attachment could outlive the authority lease.
      let snapshot;
      try { snapshot = await readSessions(); } catch { snapshot = { unreachable: true }; }
      await Promise.all([revoked, ...[...held].map(async ([id, entry]) => {
        try {
          // The shell and the operator are judged alike, and a loss either proves wins over the other's unknown. A fleet
          // read that cannot say is unknown, never lost (issue #1128): it revoked every held terminal as a session end.
          // A token read that throws judges nobody, so it does not hold back a shell loss proven without it; with the
          // shell live or unknown, the throw drops the attachment unrenewed, as it always has.
          const shell = shellStanding(entry.target, snapshot);
          let signedIn = "unknown";
          try { signedIn = standing(entry); } catch (error) { if (shell !== "lost") throw error; }
          // Each loss carries its own reason, and the operator's wins when both hold. A shell gone or replaced is not the
          // operator's loss: the gateway reads that stored reason as "Shell no longer registered" (issue #1129), where
          // every revocation used to read "Operator session ended".
          if (signedIn === "lost") { await revoke(id, entry, "session-ended"); return; }
          if (shell === "lost") { await revoke(id, entry, "shell-unregistered"); return; }
          const judged = signedIn === "unknown" || shell === "unknown" ? "unknown" : "live";
          if (!entry.authorized && now() - entry.createdAt >= GATEWAY_BROKER_LIMITS.pendingMs) { await revoke(id, entry, "session-ended"); return; }
          // Unknown: no renewal this tick, and the attachment stays held while its lease lasts. A file or a fleet read that
          // cannot say for one tick costs nothing when the next one can; one that stays so lets the five-second lease
          // lapse, and the gateway ends the terminal as "Authorization could not be checked". Past that lease the broker
          // forgets it, unrevoked: a list that stays cut or keeps an unparsable row, a read that keeps failing or a tokens
          // file that stays unreadable would otherwise hold its sign-in's launch slots and the console's for good.
          if (judged === "unknown") {
            if (entry.authorized && now() - entry.renewedAt > UNRENEWED_HOLD_MS) held.delete(id);
            return;
          }
          if (entry.authorized) {
            if (observedAt === null) { held.delete(id); return; }
            const result = await protocol.renewAuthorization({ intentId: id, owner: entry.owner, observedAt });
            if (!result?.ok) held.delete(id);
            else entry.renewedAt = now();
          }
        } catch { held.delete(id); /* No renewal: its short lease expires even when the control store cannot answer. */ }
      })]);
    } finally { running = false; }
  }
  const timer = schedule ? setInterval(tick, GATEWAY_BROKER_LIMITS.tickMs) : null;
  timer?.unref();
  return {
    async launch({ session, body, origin, theme = null, actor }) {
      if (!live(session)) return refusal("changed");
      if (!input(body, ["host", "id", "width", "kind"]) || !hostOk(body.host) || !idOk(body.id) || !Number.isInteger(body.width) || ![undefined, "drive", "watch"].includes(body.kind)) return refusal("target");
      const kind = body.kind ?? "drive";
      const sessionKey = gatewaySessionKey(session.id);
      if (body.width <= 760) return refusal("phone");
      const read = readRegistry();
      if (read.refusal) return refusal("configuration");
      const gatewayOrigin = read.config?.hosts[body.host]?.origin;
      if (!gatewayOrigin) return refusal("disabled");
      if (origin !== read.config.consoleOrigin) return refusal("origin");
      await tick();
      if (full(session.id)) return refusal("busy");
      let shells;
      try { shells = await readSessions(); } catch { shells = null; }
      // Each refusal says what is known (issue #1128): a sign-in that ended while the read waited, a read that cannot say
      // whether the shell is registered, and only then a shell that is not (or not on a venue the gateway attaches).
      if (!live(session)) return refusal("changed");
      const registrations = registrationsOf(shells, body.host, body.id);
      if (registrations === null) return refusal("unavailable");
      const found = registrations[0];
      if (!found || !["local", "podman"].includes(found.venue)) return refusal("target");
      const target = Object.fromEntries(["host", "id", "nonce", "containerId", "venue"].map((k) => [k, found[k]]));
      let room = null;
      if (kind === "watch") {
        try { room = await protocol.readRoom(target); } catch { return refusal("unavailable"); }
        if (!room?.enabled || !room.epoch) return refusal("watch");
        if (room.sessionKey === sessionKey) return refusal("self-watch");
      }
      const intentId = secret(), tabProof = secret(), handoff = secret(), owner = secret();
      // Reserve across the asynchronous store write; parallel launch requests must share the same finite cap.
      if (full(session.id)) return refusal("busy");
      pending.set(owner, session.id);
      const driver = kind === "watch" ? { intentId: room.driverIntentId, connectionId: room.driverConnectionId, epoch: room.epoch } : null;
      const entry = { sessionId: session.id, proofHash: digest(tabProof), owner, registryDigest: read.digest, gatewayOrigin, consoleOrigin: read.config.consoleOrigin, target, createdAt: now(), authorized: false, kind, sessionKey, ...(driver ? { driver, driverName: room.driverActor.name } : {}) };
      try {
        if (closed || !registryFor(entry)) return refusal("configuration");
        try { record(actor, "sandbox-browser-launch", `${target.host}:${target.id}`); } catch { return refusal("audit"); }
        let runFacts = null;
        try { const got = await readRun(target.id); runFacts = gatewayRunFacts(target, got?.record ?? got); } catch { /* Run context is optional; it never substitutes for shell authority. */ }
        const out = await protocol.createIntent({ intentId, owner, handoffHash: digest(handoff), target, gatewayOrigin, consoleOrigin: entry.consoleOrigin, theme, kind, sessionKey, runFacts, ...(driver ? { driver } : {}) });
        if (!out?.ok) return refusal("unavailable");
        if (closed || !live(session) || !registryFor(entry)) { await protocol.revoke({ intentId, owner, reason: "session-ended" }); return refusal("changed"); }
        held.set(intentId, entry);
        return { ok: true, intentId, tabProof, launchUrl: `${gatewayOrigin}/s/${intentId}#handoff=${handoff}` };
      } catch { return refusal("unavailable"); }
      finally { pending.delete(owner); }
    },
    async context({ session, body, origin }) {
      const entry = input(body, ["intentId", "tabProof", "receipt"]) && held.get(body.intentId);
      if (!entry || !SECRET.test(body.tabProof ?? "") || !SECRET.test(body.receipt ?? "") || !same(entry.proofHash, digest(body.tabProof)) || entry.sessionId !== session?.id || !live(session) || entry.authorized || now() - entry.createdAt >= GATEWAY_BROKER_LIMITS.pendingMs) return refusal("changed");
      if (origin !== entry.consoleOrigin || !registryFor(entry)) return refusal("configuration");
      const current = () => held.get(body.intentId) === entry && !entry.authorized && live(session) && registryFor(entry);
      try {
        const remote = await protocol.readIntent(body.intentId);
        // Only the browser that ran the bootstrap has this. A tab with the launch's proof but not its receipt did not
        // follow its own link, so that step-up would arm whoever did.
        if (!remote || remote.state !== "bound" || typeof remote.receiptHash !== "string" || !same(remote.receiptHash, digest(body.receipt))) return refusal("changed");
        // A shell registration read that cannot say refuses as such, never as a launch that changed (issue #1128). A
        // shell gone or replaced is named as a launch names it (issue #1133), once the sign-in and the launch are still
        // this tab's: one that ended while the read waited is the launch that changed, whatever the read says.
        const shell = await registered(entry.target);
        if (shell === "unknown") return refusal("unavailable");
        if (shell === "lost") return refusal(current() ? "target" : "changed");
        if (entry.kind === "watch") {
          const room = await protocol.readRoom(entry.target);
          if (!room || room.driverIntentId !== entry.driver.intentId || room.driverConnectionId !== entry.driver.connectionId) return refusal("driver-ended");
          if (!room.enabled || room.epoch !== entry.driver.epoch) return refusal("watch-disabled");
          if (room.sessionKey === entry.sessionKey) return refusal("self-watch");
        }
        if (!current()) return refusal("changed");
        return { ok: true, host: entry.target.host, id: entry.target.id, by: session.name, gatewayOrigin: entry.gatewayOrigin, kind: entry.kind, ...(entry.kind === "watch" ? { driverName: entry.driverName } : {}) };
      } catch { return refusal("unavailable"); }
    },
    async authorize({ session, body, origin, actor }) {
      if (!input(body, ["intentId", "tabProof", "receipt", "token", "width"]) || !Number.isInteger(body.width) || body.width <= 760) return refusal("phone");
      if (!live(session) || !held.has(body.intentId)) return refusal("changed");
      let clock;
      try { clock = await protocol.observeTime(); } catch { return refusal("unavailable"); }
      if (!clock?.ok || !Number.isSafeInteger(clock.nowMs) || clock.nowMs < 0) return refusal("unavailable");
      const observedAt = clock.nowMs;
      const checked = await this.context({ session, body: { intentId: body.intentId, tabProof: body.tabProof, receipt: body.receipt }, origin });
      if (!checked.ok) return checked;
      const entry = held.get(body.intentId);
      if (!entry || entry.authorized) return refusal("changed");
      const file = readTokens()?.file;
      const token = typeof body.token === "string" && body.token.length <= 512 ? body.token : "";
      const matched = file && token ? findToken(file, token) : null;
      // Authenticate the original identity, never promote a different operator's token or replace the session.
      if (!matched || matched.role !== "operator" || matched.sha256 !== session.tokenHash || matched.name !== session.name || !live(session)) {
        try { record(actor, "sandbox-browser-step-up", `${entry.target.host}:${entry.target.id}`, "refused", "token-mismatch"); } catch { return refusal("audit"); }
        return refusal("token");
      }
      if (!registryFor(entry)) return refusal("configuration");
      try { record(actor, "sandbox-browser-step-up", `${entry.target.host}:${entry.target.id}`); } catch { return refusal("audit"); }
      try {
        const result = await protocol.authorizeIntent({ intentId: body.intentId, owner: entry.owner, actor, observedAt });
        if (!result?.ok) return protocolRefusal(result);
        // The store write may have waited while the operator signed out or this host changed. Its success is
        // not current authority until the live session, enrollment and immutable registration pass again.
        const current = () => held.get(body.intentId) === entry && live(session) && registryFor(entry);
        const shell = current() ? await registered(entry.target) : null, still = shell !== null && current();
        if (shell !== "live" || !still) {
          // A registration read that cannot say refuses as such (issue #1128), and a shell gone or replaced as a launch
          // names it (issue #1133), each only while the sign-in and the launch are still current; both still revoke
          // what was just written: left unrenewed, its owner key would let the bound browser redeem it until that key
          // runs out. No gateway holds it yet, so no page reads this revocation.
          await revoke(body.intentId, entry, "session-ended");
          return refusal(!still ? "changed" : shell === "unknown" ? "unavailable" : "target");
        }
        entry.authorized = true;
        entry.renewedAt = now();
        entry.proofHash = null;
        return { ok: true, returnUrl: `${entry.gatewayOrigin}/s/${body.intentId}` };
      } catch { return refusal("unavailable"); }
    },
    async view() {
      // A cache is presentation only. Launch and step-up always read current room authority again.
      const at = now();
      if (viewCache && at >= viewCache.at && at - viewCache.at < 1000) return viewCache.promise;
      const promise = (async () => {
        const read = readRegistry();
        if (!read.config) return { enabledHosts: [], sessions: [], drivers: [], ...(read.refusal ? { problem: read.refusal } : {}) };
        let shells;
        try { shells = await readSessions(); } catch { shells = { unreachable: true }; }
        const sessions = (shells?.sessions ?? []).slice(0, 256);
        let partial = Boolean(shells?.unreachable || shells?.more || shells?.unreadable || (shells?.sessions?.length ?? 0) > 256);
        // Which way the view is partial (issue #988): a read that did not answer (`unread`: the shells', or a room's
        // below), a list cut at its cap (`more`), or registrations that do not parse (`unreadable`).
        let unread = Boolean(shells?.unreachable);
        const drivers = (await Promise.all(sessions.filter((s) => read.config.hosts[s.host]).map(async (s) => {
          try {
            const room = await protocol.readRoom(s);
            if (!room) return null;
            return { host: s.host, id: s.id, containerId: s.containerId, nonce: s.nonce, by: room.driverActor.name, ownerKey: digest(room.driverConnectionId), watching: room.enabled, watchers: Object.values(room.watchers).map((watcher) => ({ name: watcher.actor.name, state: watcher.state })) };
          } catch { partial = true; unread = true; return null; }
        }))).filter(Boolean);
        return { enabledHosts: Object.keys(read.config.hosts), sessions, drivers, partial, unread, more: Math.max(shells?.more ?? 0, (shells?.sessions?.length ?? 0) - sessions.length), unreadable: shells?.unreadable ?? 0 };
      })();
      viewCache = { at, promise };
      try { return await promise; } catch { if (viewCache?.promise === promise) viewCache = null; return { enabledHosts: [], sessions: [], drivers: [], partial: true, unread: true, problem: GATEWAY_REFUSALS.unavailable }; }
    },
    tick,
    async close() {
      closed = true; clearInterval(timer);
      await Promise.allSettled([...held].map(([id, entry]) => revoke(id, entry, "session-ended")));
    },
  };
}
