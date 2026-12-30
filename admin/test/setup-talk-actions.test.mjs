/** Issue #1762: the setup talk's buttons (setup-talk-actions.mjs), over the real talk in a folder of its own. No forge or child is asked. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { SETUP_TALK_ACTION_NAMES, SETUP_TALK_WRITE_RULES, makeSetupTalkActions, stepAfter, withRepositories } from "../src/console/setup-talk-actions.mjs";
import { actionNamed, PAGE_ASKABLE_ACTIONS } from "../src/console/actions.mjs";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { createSetupTalk, newTalk, talkOf } from "../src/setup-talk.mjs";

const T0 = Date.parse("2026-12-29T10:00:00Z");
function world({ looks = {}, github = true } = {}) {
  const dir = tempDir("setup-talk-actions-"), folder = join(dir, "notes");
  fs.mkdirSync(join(folder, ".git"), { recursive: true });
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), scopedLimitsPath: join(dir, "scoped-limits.json") };
  fs.writeFileSync(paths.triggersPath, '{"version":17,"triggers":[]}\n');
  const talk = createSetupTalk({ paths, hearing: () => ({ ingest: "poll", repos: null, ours: null }), now: () => T0, models: () => ({ held: [{ provider: "anthropic", kind: "subscription" }], suggested: { strong: ["anthropic/claude-opus-5-5"], cheap: ["anthropic/claude-haiku-4-5"] } }) });
  const w = { dir, folder, paths, talk, asked: [], heard: 0, lines: { line: null, lines: [] }, cancelled: 0 };
  const host = {
    available: () => true, githubAvailable: () => github, view: () => w.view ?? null, again: () => ({ ok: true }), hear: (o) => { w.heard += 1; w.repos = o?.repos ?? null; },
    look: async (request) => { w.asked.push(request); return looks[request.look === "folder" ? request.path : request.look === "installation" ? "installation" : request.forge] ?? { refusal: "not-connected" }; },
    createApp: async (o) => { w.made = o; return { id: "f", open: { url: "http://127.0.0.1:1/start/x", expiresAt: 9 } }; },
  };
  const actions = new Map(makeSetupTalkActions({ undoLine: { plan: async () => w.lines, moved: async () => w.moved ?? null, cancel: async () => { w.cancelled += 1; return {}; } } }).map((a) => [a.name, a]));
  const ctx = { a: { setupTalk: { talk, host, hostName: () => "mini1" } }, session: { id: "s", name: "owner", role: "operator" } };
  w.press = async (name, body = {}, session = ctx.session) => {
    const out = await actions.get(name).preview(body, { ...ctx, session });
    if (out.refusal) return out;
    // A ticket holds what is JSON, and nothing else.
    assert.deepEqual(JSON.parse(JSON.stringify(out.payload)), JSON.parse(JSON.stringify({ ...out.payload })));
    return { out, res: await actions.get(name).apply({ payload: JSON.parse(JSON.stringify(out.payload)) }, { ...ctx, session }) };
  };
  w.say = async (question, body = {}) => { const got = await w.press("setup-talk-say", { question, ...body }); assert.ok(got.res?.ok, got.refusal ?? got.res?.invalid); return talk.read().talk; };
  return w;
}
const TWO = { repositories: ["acme/web", "acme/docs"], more: 0, left: 0 };

test("each is a person's alone, is in the one table, and no page a job wrote may ask for one", () => {
  for (const name of SETUP_TALK_ACTION_NAMES) {
    assert.equal(actionNamed(name)?.name, name);
    assert.equal(ACTION_AGENT_POLICIES[name].mode, "person", name);
    assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name));
    assert.ok(SETUP_TALK_WRITE_RULES[name]);
  }
});

test("five answers, each kept for the deployment, and the look and the first task after them", async () => {
  const w = world({ looks: { github: TWO } });
  assert.equal((await w.say("name", { text: "I'm Sam" })).step, "jobs");
  // Own words pick what they name, and the person presses These.
  let talk = await w.say("jobs", { text: "we fix bugs and keep the docs true" });
  assert.deepEqual([talk.step, talk.picks, talk.own], ["jobs", ["fix", "docs"], null]);
  talk = await w.say("jobs", { picks: ["fix", "docs"] });
  assert.equal(talk.step, "where");
  talk = await w.say("where", { forge: "github" });
  assert.deepEqual([talk.step, talk.place.repos], ["look", ["acme/web", "acme/docs"]], "one that is connected is asked nothing");
  const { look, digest } = await w.talk.plan();
  assert.equal(look.projects.length, 2);
  const done = await w.press("setup-talk-apply", { digest });
  assert.equal(done.res.ok, true, done.res.invalid);
  assert.equal(done.out.extra.atOnce, true);
  assert.equal(w.heard, 1, "the machine is told to hear of the forge");
  assert.equal(w.talk.read().talk.step, "task");
  assert.match((await w.press("setup-talk-say", { question: "jobs", picks: ["fix"] })).refusal, /set up already/);
  assert.equal((await w.say("task")).step, "done");
});

test("the audit gets the question and never the answer", async () => {
  const w = world();
  const { out } = await w.press("setup-talk-say", { question: "name", text: "Sam" });
  assert.doesNotMatch(JSON.stringify([out.summary, out.target, out.plan]), /Sam/);
});

test("a forge that is not connected becomes the next question, and Go on reads it", async () => {
  const looks = {}, w = world({ looks });
  await w.say("name", { text: "Sam" });
  await w.say("jobs", { picks: ["fix"] });
  let talk = await w.say("where", { text: "on our gitlab" });
  assert.deepEqual([talk.step, talk.place.forge, talk.place.connected], ["where", "gitlab", false]);
  assert.match((await w.press("setup-talk-say", { question: "connected" })).refusal, /GitLab is not connected yet/);
  looks.gitlab = { repositories: Array.from({ length: 9 }, (_, i) => `acme/r${i}`), more: 3, left: 1 };
  talk = await w.say("connected");
  assert.deepEqual([talk.step, talk.place.repos.length, talk.place.more], ["where", 0, 4], "many are a question");
  assert.match((await w.press("setup-talk-say", { question: "repositories", repos: ["other/one"] })).refusal, /Pick one/);
  assert.equal((await w.say("repositories", { repos: ["acme/r1"] })).step, "look");
});

test("a folder is looked at on the machine, its no is a sentence, and its work asks one thing more", async () => {
  const w = world();
  w.asked.length = 0;
  const looks = { [w.folder]: { folder: w.folder }, "/srv/plain": { refusal: "not-git" } };
  const v = world({ looks });
  await v.say("name", { text: "Sam" });
  await v.say("jobs", { picks: ["digest"] });
  assert.match((await v.press("setup-talk-say", { question: "folder", path: "/srv/plain" })).refusal, /git init/);
  let talk = await v.say("folder", { path: w.folder });
  assert.equal(talk.step, "where");
  talk = await v.say("extra", { ask: "sources", text: "" });
  assert.equal(talk.step, "look");
});

test("a look somebody changed is not written, and a wrong amount is refused", async () => {
  const w = world({ looks: { github: TWO } });
  await w.say("name", { text: "Sam" });
  await w.say("jobs", { picks: ["fix"] });
  await w.say("where", { forge: "github" });
  const { digest } = await w.talk.plan();
  await w.say("change", { repo: "acme/web", usd: "4" });
  assert.match((await w.press("setup-talk-apply", { digest })).refusal, /Something changed/);
  const next = await w.talk.plan();
  assert.equal(next.look.projects.find((p) => p.id === "web").usd, 4);
  for (const usd of ["0", "-1", "501", "x"]) assert.match((await w.press("setup-talk-say", { question: "change", repo: "acme/web", usd })).refusal, /most for a day/);
});

test("Undo cancels what waits, and an answer to an earlier question keeps the later ones", async () => {
  const w = world({ looks: { github: TWO } });
  await w.say("name", { text: "Sam" });
  await w.say("jobs", { picks: ["fix"] });
  await w.say("where", { forge: "github" });
  let talk = await w.say("back", { step: "jobs" });
  assert.equal(talk.step, "jobs");
  talk = await w.say("jobs", { picks: ["fix", "review"] });
  assert.deepEqual([talk.step, talk.place.forge], ["look", "github"], "the place was said, so it is not asked again");
  const before = fs.readFileSync(w.paths.triggersPath, "utf8");
  await w.press("setup-talk-apply", { digest: (await w.talk.plan()).digest });
  w.lines = { line: { cancels: [], listed: [], removed: [] }, lines: ["one waits"] };
  const { out, res } = await w.press("setup-talk-undo");
  assert.ok(out.summary.includes("one waits"));
  assert.equal(out.extra?.atOnce, undefined, "it says first what goes");
  assert.equal(res.ok, true, res.invalid);
  assert.equal(w.cancelled, 1);
  assert.equal(fs.readFileSync(w.paths.triggersPath, "utf8"), before);
});

test("GitHub's form goes to who pressed alone, and nothing to try again is said", async () => {
  const w = world();
  const { out, res } = await w.press("setup-talk-github", {});
  assert.equal(res.githubApp.id, "f");
  assert.doesNotMatch(JSON.stringify(out), /127\.0\.0\.1/, "the preview names no door");
  assert.equal(w.made.session.name, "owner");
  assert.match((await world({ github: false }).press("setup-talk-github", {})).refusal, /./);
  assert.match((await w.press("setup-ready-again")).refusal, /Nothing is waiting/);
  w.view = { failed: { part: "image", reason: "image" }, listen: null };
  assert.equal((await w.press("setup-ready-again")).res.ok, true);
});

test("where the talk goes on", () => {
  const talk = talkOf({ ...newTalk({ at: T0, by: "owner" }), picks: ["fix"] });
  assert.equal(stepAfter(talk, "name"), "jobs");
  assert.equal(stepAfter(talk, "where"), "where");
  assert.equal(withRepositories(talk, "github", TWO).step, "look");
});

test("GitHub that does not answer forgets nothing, and one that opens nothing yet is read again", async () => {
  const looks = { github: { refusal: "unreachable" } }, w = world({ looks });
  await w.say("name", { text: "Sam" });
  await w.say("jobs", { picks: ["fix"] });
  assert.match((await w.press("setup-talk-say", { question: "where", forge: "github" })).refusal, /GitHub did not answer/);
  assert.equal(w.talk.read().talk.place.forge, null);
  looks.github = { repositories: [], more: 0, left: 0 };
  const talk = await w.say("where", { forge: "github" });
  assert.deepEqual([talk.place.connected, talk.place.found], [true, []], "it is connected: only a repository is missing");
  looks.github = TWO;
  assert.equal((await w.say("connected")).step, "look");
});

test("an App that was made and not finished is gone on with, never made again", async () => {
  const looks = { github: { refusal: "no-installation", app: "pi-mini1" }, installation: { refusal: "not-installed" } }, w = world({ looks });
  await w.say("name", { text: "Sam" });
  await w.say("jobs", { picks: ["fix"] });
  assert.equal((await w.say("where", { forge: "github" })).place.app, "pi-mini1");
  assert.match((await w.press("setup-talk-say", { question: "connected" })).refusal, /nobody installed the App yet/);
  looks.installation = { installed: false };
  const real = w.asked.length;
  Object.defineProperty(looks, "installation", { get: () => ({ installed: w.asked.at(-1).write === true }) });
  let writes = 0;
  Object.defineProperty(looks, "github", { get: () => (w.asked.slice(real).some((r) => r.write === true) ? TWO : { refusal: "no-installation", app: "pi-mini1" }) });
  const done = await w.press("setup-talk-say", { question: "connected" });
  assert.deepEqual([done.res, done.out.payload.installs], [{ ok: true }, true]);
  for (const r of w.asked.slice(real).filter((r) => r.look === "installation")) { assert.equal(r.write, writes === 0 ? undefined : true, "asked first, and written at the Confirm alone"); writes += 1; }
  assert.equal(writes, 2);
});

test("a folder said before is asked for anew, and one repository is one label's on Azure DevOps", async () => {
  const looks = {}, w = world({ looks });
  looks[w.folder] = { folder: w.folder };
  await w.say("name", { text: "Sam" });
  await w.say("jobs", { picks: ["monday"] });
  assert.equal((await w.say("folder", { path: w.folder })).step, "look");
  await w.say("back", { step: "jobs" });
  assert.equal((await w.say("jobs", { picks: ["monday"] })).step, "look", "nothing is left to ask");
  const again = await w.say("where", { forge: "folder" });
  assert.deepEqual([again.place.folder, again.place.wantsFolder], [null, true], "which folder is the question now");
  looks.azure = { repositories: ["Shop/web", "Shop/api"], more: 0, left: 0 };
  await w.say("back", { step: "jobs" });
  await w.say("jobs", { picks: ["fix"] });
  assert.deepEqual((await w.say("where", { forge: "azure" })).place.repos, [], "two are a question there");
  assert.match((await w.press("setup-talk-say", { question: "repositories", repos: ["Shop/web", "Shop/api"] })).refusal, /Pick one here/);
});

test("Undo stops where the waiting line moved since it was looked at, and what is picked is what is heard", async () => {
  const w = world({ looks: { github: { ...TWO, more: 3 } } });
  await w.say("name", { text: "Sam" });
  await w.say("jobs", { picks: ["fix"] });
  await w.say("where", { forge: "github" });
  await w.press("setup-talk-apply", { digest: (await w.talk.plan()).digest });
  assert.deepEqual(w.repos, ["acme/web", "acme/docs"]);
  const set = fs.readFileSync(w.paths.triggersPath, "utf8");
  w.moved = "A job joined the line since. Look again.";
  assert.match((await w.press("setup-talk-undo")).res.invalid, /joined the line/);
  assert.equal(fs.readFileSync(w.paths.triggersPath, "utf8"), set);
});
