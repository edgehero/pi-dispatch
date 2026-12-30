/**
 * What the setup talk has this console's own machine do (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`, `INT-CONSOLE-SETUP-HOST`): get ready by
 * itself, look at a forge or a folder, be GitHub's App, and hear of what happens on the forge. Each is a child of the worker's checked entry
 * (`setup-host-client.mjs`, `setup-github-app.mjs`); this holds no key and no code, and says in closed words how each stands.
 *
 * BY ITSELF. `tick()` starts `setup ready` while the deployment's one yes is not carried out, and again where only Docker did not answer, since
 * starting Docker is all a person has to do then. Any other failure waits for Try again. The same goes for `setup listen`, once it was asked.
 *
 * ONE PRESS FOR GITHUB. Create on GitHub is the press for the App, for writing its key on this machine and for reading which repositories were
 * chosen: the talk goes on by itself, as the WorkFirstRunCalm card has it. It stays the setup of the sign-in that pressed it (`apps.owns`), and
 * it stops before writing where that would replace a value this machine has: that is a second question, and Connections asks it.
 */
import { SETUP_READY_PARTS, readSetupListen, readSetupReady, setupReadyDone } from "@edgehero/pi-dispatch/setup-files";

export const TALK_HOST_TICK_MS = 5_000;
/** How long after a try that found no Docker the next one goes. */
export const TALK_ENGINE_AGAIN_MS = 15_000;
export const TALK_GITHUB_TICK_MS = 1_500;
const LOOK_MS = 60_000;
const NO = Object.freeze(["invalid-request", "not-connected", "refused", "unreachable", "not-absolute", "missing", "not-a-folder", "not-git", "no-commit", "logins-unread", "no-installation", "not-installed", "installations-many", "unwritten"]);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const names = (v) => (Array.isArray(v) ? v.filter((r) => typeof r === "string" && r.length <= 201) : []);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);

/** How long `setup listen` may take: its service, and the worker once more. */
const LISTEN_MS = 5 * 60_000;
const sameRepos = (a, b) => (Array.isArray(a) && Array.isArray(b) ? a.join(",") === b.join(",") : (a ?? null) === (b ?? null));
/**
 * `broker` is the setup child's transport (null where this console may not set its machine up), `apps` GitHub's relay. `connected(forge, got, by)`
 * is told which repositories a forge opened. `renew()` starts this console again where it holds settings of before the forge was connected
 * (its address); it is called once, when what hears of the forge stands and no child of this console runs. `every` is the one timer, injected in tests.
 */
export function makeTalkHost({ broker = null, apps = null, dir = null, now = Date.now, fs, connected = () => {}, made = () => {}, hears = () => null, renew = () => {}, readReady = readSetupReady, readListen = readSetupListen, alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; } }, every = (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return () => clearInterval(t); }, log = () => {} }) {
  const running = new Set(), stops = [];
  let closed = false, engineAt = 0, wantsListen = false, wantsRepos, told, owed = null, renews = false, github = null;
  const deps = fs ? { fs } : {};
  const ready = () => (dir === null ? null : readReady(dir, deps));
  const listen = () => (dir === null ? null : readListen(dir, deps));

  async function start(word) {
    if (closed || broker === null || running.has(word)) return;
    running.add(word);
    if (word === "listen") told = { repos: wantsRepos };
    try { await broker.talk(word, word === "listen" && wantsRepos !== undefined ? { repos: wantsRepos } : null, { timeoutMs: word === "ready" ? null : LISTEN_MS }); } finally { running.delete(word); }
  }
  /** What Set it up wants heard, read again at each start: `null` where all its App opens is right, undefined where nothing stands, so nothing is said of it. */
  const repos = () => { const got = hears(); return got === null ? undefined : got.repos; };
  /** A run of this or an earlier console that is at it. One whose process went says so for good and does nothing. */
  const listening = (at = listen()) => running.has("listen") || (at?.state === "working" && at.pid !== null && now() - at.at < 2 * LISTEN_MS && alive(at.pid));
  /** What `parts` failed of, or null. */
  const failedOf = (doc) => { const name = SETUP_READY_PARTS.find((n) => doc?.parts[n].state === "failed"); return name === undefined ? null : { part: name, reason: doc.parts[name].reason }; };
  function tick() {
    if (closed || broker === null) return;
    const doc = ready();
    if (doc !== null && !setupReadyDone(doc) && !running.has("ready")) {
      const failed = failedOf(doc);
      if (failed === null) void start("ready");
      else if (["engine", "busy"].includes(failed.reason) && now() - engineAt >= TALK_ENGINE_AGAIN_MS) { engineAt = now(); void start("ready"); }
    }
    // A console that ended between Set it up and this machine hearing of its forge does what is left, once it runs again.
    if (owed === null) {
      owed = hears() ?? false;
      const at = listen();
      if (owed !== false && doc !== null && wantsListen === false && (at === null || at.at < owed.at || (at.state === "working" && !listening(at)))) { wantsListen = owed.at; wantsRepos = owed.repos; renews = true; }
    }
    if (wantsListen && doc?.parts.worker.state === "ready" && !listening()) {
      const at = listen();
      // One that began before another Set it up may end after it, with the list from then. What an earlier console asked for is known by what it wrote.
      const other = told !== undefined ? !sameRepos(told.repos, wantsRepos) : typeof at?.repos === "string" && Array.isArray(wantsRepos) && at.repos !== wantsRepos.join(",");
      if (at?.state === "ready" && at.at >= wantsListen && !other) wantsListen = false;
      else if (at === null || at.at < wantsListen || other || at.state === "working" || at.reason === "busy") void start("listen");
    }
    if (renews && wantsListen === false && running.size === 0 && github === null) { renews = false; renew(); }
  }

  /** How this machine stands: `{ parts, ready, failed, saw, engine }`, or null where nothing gets ready by itself here. */
  function view() {
    const doc = ready();
    if (doc === null) return null;
    const failed = failedOf(doc), at = listen();
    return {
      ready: SETUP_READY_PARTS.filter((n) => doc.parts[n].state === "ready").length, of: SETUP_READY_PARTS.length, parts: doc.parts, engine: doc.engine, failed: running.has("ready") && failed !== null ? null : failed, saw: failed === null ? "" : doc.saw,
      listen: running.has("listen") || (wantsListen !== false && at?.state !== "failed") ? "working" : at === null ? null : at.state === "failed" ? `failed-${at.reason}` : at.state,
    };
  }

  /** One look through the child, its answer held to the closed shape: `{ repositories, more, left }`, `{ issues, unlisted }`, `{ folder }` or `{ refusal }`. */
  async function look(request) {
    if (broker === null) return { refusal: "unavailable" };
    const { body } = await broker.talk("look", request, { timeoutMs: LOOK_MS });
    if (!plain(body)) return { refusal: "unreachable" };
    if (body.refusal !== undefined) return { refusal: NO.includes(body.refusal) ? body.refusal : "unreachable", ...(typeof body.app === "string" && SLUG_RE.test(body.app) ? { app: body.app } : {}) };
    if (request.look === "installation") return typeof body.installed === "boolean" ? { installed: body.installed } : { refusal: "unreachable" };
    if (request.look === "logins") {
      const said = (v) => (typeof v === "string" && v !== "" && v.length <= 80 ? v : null);
      return Array.isArray(body.logins) ? { logins: body.logins.filter((l) => said(l?.id) && said(l?.provider)).map((l) => ({ id: l.id, provider: l.provider, name: said(l.name), plan: said(l.plan), signedIn: l.state === "connected" })) } : { refusal: "unreachable" };
    }
    if (request.look === "folder") return typeof body.folder === "string" ? { folder: body.folder } : { refusal: "unreachable" };
    if (request.look === "issues") return { issues: (Array.isArray(body.issues) ? body.issues : []).filter((i) => Number.isSafeInteger(i?.number) && i.number > 0 && typeof i.title === "string").slice(0, 5).map((i) => ({ number: i.number, title: i.title.slice(0, 160) })), unlisted: body.unlisted === true, guarded: typeof body.guarded === "boolean" ? body.guarded : null };
    return { repositories: names(body.repositories), more: count(body.more), left: count(body.left) };
  }

  const githubStop = (reason) => { github = { ...github, step: "stopped", reason }; github.off?.(); };
  async function followGithub(flow) {
    if (flow.busy || github !== flow) return;
    flow.busy = true;
    try {
      const at = apps.view();
      if (typeof at?.app?.slug === "string") flow.slug = at.app.slug;
      if (at === null || at.id !== flow.id || !at.running) { githubStop(at?.ended ?? "session-ended"); return; }
      const ask = (msg) => apps.command(flow.owner, flow.id, msg);
      if (at.step === "created") {
        flow.step = "writing";
        const got = await ask({ plan: "write" });
        if (got.state !== "planned") return githubStop(got.reason);
        if (got.plan.lines.some((l) => l.before.set && l.before.value !== l.after.value)) { apps.end(flow.owner, flow.id); return githubStop("set-already"); }
        const wrote = await ask({ write: { expected: got.digest } });
        if (wrote.state !== "applied") return githubStop(wrote.reason ?? "process-failed");
        // Kept: whatever ends this flow, the App is there now, and the talk goes on from it instead of making a second.
        if (flow.slug) made(flow.slug, flow.owner.person);
        flow.step = "choosing";
      } else if (at.step === "written") {
        flow.step = "choosing";
        // Nobody chose a repository yet is no failure: the next look asks again.
        const got = await ask({ plan: "installation" });
        if (got.state !== "planned") { if (!["installations-none", "installations-unreachable"].includes(got.reason)) githubStop(got.reason); return; }
        const list = got.plan.installations, id = list[0]?.id;
        // An App of one account is installed once. More than one is a choice, and one that is set already is not this press's to replace.
        if (list.length !== 1) return githubStop("installation-unknown");
        if (got.plan.current.set && got.plan.current.value !== String(id)) { apps.end(flow.owner, flow.id); return githubStop("set-already"); }
        const put = await ask({ installation: { id, expected: got.digest } });
        if (!["applied", "unchanged"].includes(put.state)) return githubStop(put.reason ?? "process-failed");
      } else if (at.step === "installed") {
        flow.step = "reading";
        const got = await look({ look: "repositories", forge: "github" });
        if (got.refusal) return githubStop(got.refusal);
        apps.end(flow.owner, flow.id);
        github = null;
        flow.off?.();
        connected("github", got, flow.owner.person);
      }
    } catch (error) { log(`the GitHub App of the setup talk stopped: ${error?.code ?? "error"}`); githubStop("process-failed"); } finally { flow.busy = false; }
  }
  /** Create on GitHub: `{ id, open }`, the form's address for the person who pressed alone, or `{ refusal: reason }`. */
  async function createApp({ session, name, org = null }) {
    if (!apps?.available?.()) return { refusal: "unavailable" };
    const owner = { sessionId: session.id, person: session.name };
    const got = await apps.start({ ...owner, input: { shape: "no-webhook", name, ...(org ? { org } : {}) } });
    if (got.refusal) return got;
    github?.off?.();
    const flow = { id: got.id, owner, step: "waiting", reason: null, busy: false };
    flow.off = every(() => void followGithub(flow), TALK_GITHUB_TICK_MS);
    github = flow;
    return got;
  }

  if (broker !== null) stops.push(every(tick, TALK_HOST_TICK_MS));
  return {
    available: () => broker !== null, githubAvailable: () => apps?.available?.() === true, view, tick, look, createApp,
    /** Where the App stands for `session`, for its page: `{ id, step, slug, reason, mine }`, or null for none. */
    github: (session) => (github === null ? null : { id: github.id, step: github.step, slug: github.slug ?? null, reason: github.reason ?? null, mine: github.owner.sessionId === session?.id }),
    forgetGithub() { if (github?.step === "stopped") github = null; },
    /** Try again what did not start: `{ ok }`, or `{ refusal }` where it is at it. */
    again() {
      if (broker === null) return { refusal: "unavailable" };
      const doc = ready();
      if (doc !== null && !setupReadyDone(doc) && !running.has("ready")) { engineAt = now(); void start("ready"); return { ok: true }; }
      const at = listen();
      if (at !== null && at.state !== "ready" && !listening(at)) { owed = false; wantsRepos = repos(); wantsListen = now(); void start("listen"); return { ok: true }; }
      return { refusal: "running" };
    },
    /** This machine is to hear of its forge from now on: at once where its worker is there, else when it is. */
    hear({ repos = undefined } = {}) { if (broker !== null && ready() !== null) { owed = false; wantsListen = now(); wantsRepos = repos; renews = true; tick(); return true; } return false; },
    close() { closed = true; github?.off?.(); for (const stop of stops) stop(); },
  };
}
