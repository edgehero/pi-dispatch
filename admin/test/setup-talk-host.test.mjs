/** Issue #1762: what the setup talk has this machine do (setup-talk-host.mjs): no child, network, service or GitHub is used. */
import assert from "node:assert/strict";
import test from "node:test";
import { readSetupTalk } from "../src/console/setup-talk-read.mjs";
import { TALK_ENGINE_AGAIN_MS, makeTalkHost } from "../src/setup-talk-host.mjs";

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const doc = (parts = {}) => ({ v: 1, engine: "docker", saw: "what it saw", parts: { queue: { state: "ready" }, proxy: { state: "ready" }, worker: { state: "ready" }, image: { state: "ready" }, ...parts } });
const SESSION = { id: "s1", name: "owner" };

function world({ ready = doc(), listen = null, answers = {}, relay = null, hears = () => null, alive = () => false } = {}) {
  const w = { ready, listen, at: 1_000_000, asked: [], timers: [], opened: [], renewed: 0, hold: null };
  const broker = { talk: async (word, request) => { w.asked.push(request === null ? word : request); if (w.hold) await w.hold; return { code: 0, body: request === null ? null : answers[request.look] ?? null }; } };
  w.host = makeTalkHost({ hears, alive, broker, apps: relay, dir: "/deploy", now: () => w.at, readReady: () => w.ready, readListen: () => w.listen, connected: (...a) => w.opened.push(a), renew: () => { w.renewed += 1; }, every: (fn, ms) => { const t = { fn, ms, off: false }; w.timers.push(t); return () => { t.off = true; }; } });
  w.tick = async (ms) => { for (const t of w.timers.filter((x) => !x.off && (ms === undefined || x.ms === ms))) t.fn(); await settle(); };
  return w;
}

test("a machine with its yes gets ready by itself, once at a time, and one without it is left alone", async () => {
  const w = world({ ready: doc({ image: { state: "to-do" } }) });
  let go;
  w.hold = new Promise((r) => { go = r; });
  await w.tick();
  await w.tick();
  assert.deepEqual(w.asked, ["ready"]);
  assert.deepEqual([w.host.view().ready, w.host.view().of], [3, 4]);
  go();
  await settle();
  for (const ready of [null, doc()]) { const other = world({ ready }); await other.tick(); assert.deepEqual(other.asked, []); }
});

test("Docker that does not answer is asked again by itself, another failure waits for Try again", async () => {
  const w = world({ ready: doc({ image: { state: "failed", reason: "engine" } }) });
  await w.tick();
  await w.tick();
  assert.equal(w.asked.length, 1, "not before its time");
  w.at += TALK_ENGINE_AGAIN_MS;
  await w.tick();
  assert.equal(w.asked.length, 2);
  const other = world({ ready: doc({ image: { state: "failed", reason: "image" } }) });
  other.at += TALK_ENGINE_AGAIN_MS;
  await other.tick();
  assert.deepEqual(other.asked, []);
  assert.deepEqual(other.host.view().failed, { part: "image", reason: "image" });
  assert.deepEqual(other.host.again(), { ok: true });
  assert.deepEqual(other.asked, ["ready"]);
});

test("it hears of its forge once its worker is there, and not twice", async () => {
  const w = world({ ready: doc({ worker: { state: "to-do" } }) });
  w.host.hear();
  await settle();
  assert.ok(!w.asked.includes("listen"));
  w.ready = doc();
  await w.tick();
  assert.equal(w.asked.filter((a) => a === "listen").length, 1);
  assert.equal(w.renewed, 0, "the console stays while what it started is not there yet");
  w.listen = { v: 1, at: w.at, state: "ready" };
  await w.tick();
  await w.tick();
  assert.equal(w.asked.filter((a) => a === "listen").length, 1);
  assert.equal(w.renewed, 1, "then it starts again by itself, once, with the forge's address");
  assert.equal(w.host.view().listen, "ready");
});

test("what a look answers is held to its shape, and one that did not answer is not an empty one", async () => {
  const w = world({ answers: { repositories: { repositories: ["a/b", 7], more: -1, token: "x" }, folder: { refusal: "made up" } } });
  assert.deepEqual(await w.host.look({ look: "repositories", forge: "github" }), { repositories: ["a/b"], more: 0, left: 0 });
  assert.deepEqual(await w.host.look({ look: "folder", path: "/x" }), { refusal: "unreachable" });
  assert.deepEqual(await w.host.look({ look: "issues", forge: "github", repo: "a/b" }), { refusal: "unreachable" });
});

/** GitHub's relay, as `setup-github-app.mjs` answers. `at` is where its setup stands. */
function relayOf({ lines = [{ key: "GITHUB_APP_ID", before: { set: false, value: null }, after: { value: "1" } }], installations = [{ id: 5, account: "acme" }], current = { set: false, value: null } } = {}) {
  const r = { step: "waiting", asked: [], ended: 0, running: true };
  return Object.assign(r, {
    available: () => true, start: async (o) => { r.started = o; return { id: "f1", open: { url: "http://127.0.0.1:1/x", port: 1 } }; },
    view: () => ({ id: "f1", running: r.running, step: r.step, ended: r.running ? null : "cancelled" }), end: () => { r.ended++; },
    command: async (owner, id, msg) => {
      r.asked.push(msg);
      if (msg.plan === "write") return { state: "planned", digest: "d1", plan: { lines } };
      if (msg.write) { r.step = "written"; return { state: "applied" }; }
      if (msg.plan === "installation") return installations.length === 0 ? { state: "refused", reason: "installations-none" } : { state: "planned", digest: "d2", plan: { installations, more: 0, current } };
      r.step = "installed";
      return { state: "applied" };
    },
  });
}

test("one press for GitHub: its key is written, the installation read, and the talk is told the repositories", async () => {
  const relay = relayOf(), w = world({ relay, answers: { repositories: { repositories: ["acme/web"], more: 0, left: 0 } } });
  assert.ok((await w.host.createApp({ session: SESSION, name: "pi" })).open);
  assert.equal(relay.started.input.shape, "no-webhook");
  await w.tick(1500);
  assert.deepEqual(relay.asked, [], "nothing before GitHub made the App");
  relay.step = "created";
  for (let i = 0; i < 4; i++) await w.tick(1500);
  assert.deepEqual(relay.asked, [{ plan: "write" }, { write: { expected: "d1" } }, { plan: "installation" }, { installation: { id: 5, expected: "d2" } }]);
  assert.deepEqual(w.opened, [["github", { repositories: ["acme/web"], more: 0, left: 0 }, "owner"]]);
  assert.equal(w.host.github(SESSION), null);
  assert.equal(relay.ended, 1);
});

test("it never writes over a value that is set, and waits while no repository is chosen", async () => {
  const set = relayOf({ lines: [{ key: "GITHUB_APP_ID", before: { set: true, value: "9" }, after: { value: "1" } }] }), w = world({ relay: set });
  await w.host.createApp({ session: SESSION, name: "pi" });
  set.step = "created";
  await w.tick(1500);
  assert.deepEqual(set.asked, [{ plan: "write" }]);
  assert.deepEqual([w.host.github(SESSION).step, w.host.github(SESSION).reason], ["stopped", "set-already"]);
  assert.equal(w.host.github({ id: "other" }).mine, false);
  const none = relayOf({ installations: [] }), v = world({ relay: none });
  await v.host.createApp({ session: SESSION, name: "pi" });
  none.step = "written";
  await v.tick(1500);
  await v.tick(1500);
  assert.equal(v.host.github(SESSION).step, "choosing");
  none.running = false;
  await v.tick(1500);
  assert.equal(v.host.github(SESSION).step, "stopped");
});

test("the last question offers the first repository with something to do, read one after another", async () => {
  const issue = { number: 3, title: "Total is wrong" }, some = { issues: [issue], unlisted: false, guarded: true }, none = { issues: [], unlisted: false, guarded: null }, open = { ...some, guarded: false };
  for (const [answers, repo, others] of [[[none, some], "a/two", false], [[some, some], "a/one", false], [[none, none], "a/one", true], [[{ refusal: "unreachable" }, some], "a/two", false], [[none, { refusal: "refused" }], "a/two", false], [[open, some], "a/two", false], [[open, none], "a/one", false]]) {
    const asked = [];
    const talk = { undoPlan: () => ({}), fresh: () => false, held: () => ({}), starts: (_forge, r) => ({ repository: r }), read: () => ({ talk: { v: 1, step: "task", at: 1, by: "owner", names: {}, picks: ["fix"], own: null, place: { forge: "github", connected: true, found: ["a/one", "a/two"], more: 0, repos: ["a/one", "a/two"], folder: null, wantsFolder: false }, extra: {}, change: { homes: {}, usd: {} } } }) };
    const host = { available: () => true, view: () => null, github: () => null, look: async ({ repo: r }) => { asked.push(r); return answers[r === "a/one" ? 0 : 1]; } };
    const read = async () => { const t = await readSetupTalk({ talk, host, hostName: () => "mini1" }, { page: "setup-talk", role: "operator", now: 1_000 }); await settle(); return t; };
    assert.equal((await read()).issues, undefined, "the page does not wait for the forge");
    const t = await read();
    assert.deepEqual([t.repo.repo, t.repo.starts.repository, t.repo.others], [repo, repo, others]);
    assert.deepEqual(asked, answers[0] === some ? ["a/one"] : ["a/one", "a/two"], "each is read once, and none after one that has something");
  }
});

test("after an Undo the talk is open again, whatever ran meanwhile, and only for who began it here", async () => {
  const at = (talk, fresh = true) => readSetupTalk({ talk: { undoPlan: () => null, fresh: () => fresh, held: () => ({}), read: () => ({ talk }) }, host: { available: () => true, view: () => ({ failed: null }), github: () => null }, hostName: () => "mini1" }, { page: "overview", role: "viewer", now: 1, firstRun: false }).then((t) => t.state);
  assert.deepEqual([await at({ step: "look" }), await at(null), await at({ step: "look" }, false)], ["open", "by-hand", "by-hand"]);
});

test("an installation that is set stays, more than one is a choice, and what was made is kept for later", async () => {
  for (const [relay, reason] of [[relayOf({ current: { set: true, value: "9" } }), "set-already"], [relayOf({ installations: [{ id: 5 }, { id: 6 }] }), "installation-unknown"]]) {
    const w = world({ relay });
    await w.host.createApp({ session: SESSION, name: "pi" });
    relay.step = "written";
    await w.tick(1500);
    assert.deepEqual(relay.asked, [{ plan: "installation" }], "nothing is written");
    assert.deepEqual([w.host.github(SESSION).step, w.host.github(SESSION).reason], ["stopped", reason]);
  }
});

test("the console does not start again while a child of it runs", async () => {
  const w = world({ listen: null });
  let go;
  w.hold = new Promise((r) => { go = r; });
  w.host.hear();
  await settle();
  w.listen = { v: 1, at: w.at, state: "ready" };
  await w.tick();
  await w.tick();
  assert.equal(w.renewed, 0);
  w.hold = null;
  go();
  await settle();
  await w.tick();
  assert.equal(w.renewed, 1);
});

test("the repositories that were picked go with it, also from a console that was ended before it could ask", async () => {
  const w = world();
  w.host.hear({ repos: ["acme/web"] });
  await settle();
  assert.deepEqual(w.asked, [{ repos: ["acme/web"] }]);
  const asked = [], timers = [];
  let listen = null;
  makeTalkHost({ broker: { talk: async (word, request) => { asked.push([word, request]); return { code: 0, body: null }; } }, dir: "/deploy", now: () => 50, readReady: () => doc(), readListen: () => listen, hears: () => ({ at: 40, repos: ["acme/web"] }), every: (fn) => { timers.push(fn); return () => {}; } });
  timers[0]();
  await settle();
  assert.deepEqual(asked, [["listen", { repos: ["acme/web"] }]]);
  listen = { v: 1, at: 45, state: "ready" };
  asked.length = 0;
  const fresh = [];
  makeTalkHost({ broker: { talk: async (word) => { asked.push(word); return { code: 0, body: null }; } }, dir: "/deploy", now: () => 50, readReady: () => doc(), readListen: () => listen, hears: () => ({ at: 40, repos: null }), every: (fn) => { fresh.push(fn); return () => {}; } });
  fresh[0]();
  await settle();
  assert.deepEqual(asked, [], "it heard already");
});

test("Try again asks for the repositories Set it up wrote down, also from a console that started since", async () => {
  const w = world({ hears: () => ({ at: 5, repos: ["acme/web"] }), listen: { v: 1, at: 900_000, state: "failed", reason: "receiver", repos: "acme/web" } });
  await w.tick();
  assert.deepEqual(w.asked, [], "a failure waits for a person");
  assert.deepEqual(w.host.again(), { ok: true });
  await settle();
  assert.deepEqual(w.asked, [{ repos: ["acme/web"] }]);
  const undone = world({ listen: { v: 1, at: 900_000, state: "failed", reason: "receiver" } });
  undone.host.again();
  await settle();
  assert.deepEqual(undone.asked, ["listen"], "where nothing stands, nothing is said of the list, and it stays as it is");
});

test("a listen whose process went is started anew, and one that lives is waited for", async () => {
  const at = { v: 1, at: 990_000, state: "working", pid: 77 }, hears = () => ({ at: 5, repos: ["acme/web"] });
  const gone = world({ hears, listen: at });
  await gone.tick();
  assert.deepEqual(gone.asked, [{ repos: ["acme/web"] }]);
  const lives = world({ hears, listen: at, alive: (pid) => pid === 77 });
  await lives.tick();
  assert.deepEqual([lives.asked, lives.host.again()], [[], { refusal: "running" }]);
  lives.at += 11 * 60_000;
  assert.deepEqual(lives.host.again(), { ok: true }, "no listen takes that long: the number is another process's by now");
});

test("a second Set it up while the first is still being heard of is asked for as well", async () => {
  const w = world({ ready: doc() });
  let go;
  w.hold = new Promise((r) => { go = r; });
  w.host.hear({ repos: ["acme/web"] });
  await settle();
  w.at += 20_000;
  w.host.hear({ repos: ["acme/handbook"] });
  assert.deepEqual(w.asked, [{ repos: ["acme/web"] }], "one at a time");
  w.at += 10_000;
  w.listen = { v: 1, at: w.at, state: "ready", repos: "acme/web" };
  go();
  w.hold = null;
  await settle();
  await w.tick();
  assert.deepEqual(w.asked, [{ repos: ["acme/web"] }, { repos: ["acme/handbook"] }], "the first one ended after the second press, with the list from before it");
  w.listen = { v: 1, at: w.at, state: "ready", repos: "acme/handbook" };
  for (let n = 0; n < 3; n++) await w.tick();
  assert.equal(w.asked.length, 2, "and then it is done");
  assert.equal(w.renewed, 1);
});

test("what an earlier console asked for is known by the list it wrote", async () => {
  for (const [repos, asks] of [["acme/web", 1], ["acme/handbook", 0], [undefined, 0]]) {
    const w = world({ hears: () => ({ at: 999_000, repos: ["acme/handbook"] }), listen: { v: 1, at: 999_500, pid: 77, state: "working" }, alive: () => true });
    await w.tick();
    assert.deepEqual(w.asked, []);
    w.host.hear({ repos: ["acme/handbook"] });
    w.listen = { v: 1, at: w.at + 1, state: "ready", ...(repos ? { repos } : {}) };
    await w.tick();
    assert.equal(w.asked.length, asks, String(repos));
  }
});

test("the console does not start again while something of it still runs", async () => {
  const w = world({ ready: doc({ image: { state: "to-do" } }) });
  let go;
  w.hold = new Promise((r) => { go = r; });
  // The image is still fetched while pi already hears of the forge.
  await w.tick();
  assert.deepEqual(w.asked, ["ready"]);
  w.listen = { v: 1, at: w.at, state: "ready" };
  w.host.hear({ repos: null });
  await w.tick();
  await w.tick();
  assert.deepEqual([w.asked, w.renewed], [["ready"], 0]);
  w.ready = doc();
  go();
  await settle();
  await w.tick();
  assert.equal(w.renewed, 1);
});
