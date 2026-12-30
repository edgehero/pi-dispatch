/** Issue #1762: the setup talk's answers, its one look, what Set it up writes and what Undo puts back (setup-talk.mjs). */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { startKey, startsOf } from "../src/task-start-view.mjs";
import { TALK_FILE, TALK_UNDO_FILE, askedNext, createSetupTalk, hearingHere, nameOf, newTalk, picksOf, placeOf, placesFor, talkOf } from "../src/setup-talk.mjs";

const T0 = Date.parse("2026-12-29T10:00:00Z");
const PERSON = { surface: "console", role: "operator" };
const MODELS = { held: [{ provider: "anthropic", kind: "subscription" }], suggested: { strong: ["anthropic/claude-opus-5-5"], cheap: ["anthropic/claude-haiku-4-5"] } };

function world({ projects = null, limits = null, triggers = '{\n    "version": 17,\n    "triggers": []\n}\n', models = MODELS, over = {} } = {}) {
  const dir = tempDir("setup-talk-"), deploy = join(dir, "deploy"), folder = join(dir, "notes");
  fs.mkdirSync(deploy);
  fs.mkdirSync(join(folder, ".git"), { recursive: true });
  const paths = { triggersPath: join(deploy, "triggers.json"), projectsFile: join(deploy, "projects.json"), scopedLimitsPath: join(deploy, "scoped-limits.json") };
  fs.writeFileSync(paths.triggersPath, triggers);
  if (projects !== null) fs.writeFileSync(paths.projectsFile, projects);
  if (limits !== null) fs.writeFileSync(paths.scopedLimitsPath, limits);
  const talk = createSetupTalk({ paths, hearing: () => ({ ingest: "poll", repos: null, ours: null }), now: () => T0, models: () => models, ...over });
  const bytes = () => Object.fromEntries(Object.values(paths).map((p) => [p, fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null]));
  const say = (change) => { const res = talk.save("owner", (t) => ({ ...t, ...change, place: { ...t.place, ...(change.place ?? {}) } })); assert.ok(res.ok, res.refusal); return res.talk; };
  return { dir, deploy, folder, paths, talk, bytes, say };
}
const ON_GITHUB = { forge: "github", connected: true, found: ["acme/web", "acme/handbook"], repos: ["acme/web", "acme/handbook"] };
const ready = (w, picks = ["fix", "docs"], place = ON_GITHUB) => w.say({ names: { owner: "Sam" }, picks, place });
/** What Undo leaves on GitHub, and says: the list is of this machine's settings, not of the three files. */
const WATCHES = ["On GitHub pi still watches web and handbook alone, by POLL_REPOS in its settings."];
const doc = (path) => JSON.parse(fs.readFileSync(path, "utf8"));

test("a sentence is matched on its words, and what it says not to do is left out", () => {
  assert.deepEqual(picksOf("Fix bugs in my web shop and keep the docs true"), ["fix", "docs"]);
  assert.deepEqual(picksOf("review my PRs, but never fix anything"), ["review"]);
  assert.deepEqual(picksOf("water the plants"), []);
  assert.deepEqual(picksOf(undefined), []);
});

test("a name is what is left of the sentence around it", () => {
  for (const said of ["Sam", "I'm Sam", "Hi, my name is Sam.", "call me  Sam"]) assert.equal(nameOf(said), "Sam", said);
  assert.equal(nameOf("   "), null);
  assert.equal(nameOf("x".repeat(41)), null);
  assert.equal(nameOf("Sam\u202eevil"), "Sam evil");
});

test("a place is a forge, a whole path or a folder still to name", () => {
  assert.deepEqual(placeOf("it is on GitHub"), { forge: "github" });
  assert.deepEqual(placeOf("our Codeberg"), { forge: "forgejo" });
  assert.deepEqual(placeOf("/srv/notes."), { folder: "/srv/notes" });
  assert.deepEqual(placeOf("a folder on this machine"), { aFolder: true });
  assert.equal(placeOf("somewhere"), null);
});

test("kept answers are held to their shape, and hold no more than that", () => {
  const talk = talkOf({ v: 1, step: "where", names: { owner: "Sam", "../x": "No" }, picks: ["docs", "nothing", "fix"], place: { forge: "github", connected: true, found: ["acme/web"], repos: ["acme/web", "other/one"], token: "secret" }, key: "secret" });
  assert.deepEqual(talk.names, { owner: "Sam" });
  assert.deepEqual(talk.picks, ["fix", "docs"]);
  assert.deepEqual(talk.place.repos, ["acme/web"], "only a repository the forge named");
  assert.doesNotMatch(JSON.stringify(talk), /secret/);
  assert.equal(talkOf({ v: 2, step: "name" }), null);
});

test("question 3 asks one thing at a time, and only what the picks need", () => {
  const base = newTalk({ at: T0, by: "owner" });
  const at = (picks, place = {}, extra = {}) => askedNext(talkOf({ ...base, picks, place: { ...base.place, ...place }, extra }));
  assert.equal(at(["fix"]), "where");
  assert.equal(at(["fix"], { forge: "github" }), "connect");
  assert.equal(at(["fix"], { forge: "github", connected: true, found: ["acme/web"] }), "repositories");
  assert.equal(at(["fix"], ON_GITHUB), null);
  assert.equal(at(["digest"]), "folder");
  assert.equal(at(["digest"], { folder: "/srv/notes" }), "sources");
  assert.equal(at(["digest"], { folder: "/srv/notes" }, { sources: "" }), null, "an empty answer is an answer");
  assert.equal(at(["fix", "digest"], ON_GITHUB), "folder");
});

test("what a forge cannot do is said, never planned", () => {
  const base = newTalk({ at: T0, by: "owner" });
  const talk = talkOf({ ...base, picks: ["fix", "sort"], place: { forge: "gitlab", connected: true, found: ["a/b"], repos: ["a/b"] } });
  assert.deepEqual(placesFor(talk), { repo: ["fix"], folder: [], cannot: [{ key: "sort", why: "other-forge" }] });
});

test("the look is made without writing, and says the projects, the caps and who pays", async () => {
  const w = world();
  ready(w);
  const before = w.bytes();
  const plan = await w.talk.plan();
  assert.ok(plan.look, plan.refusal);
  assert.deepEqual(w.bytes(), before);
  assert.equal(fs.existsSync(join(w.deploy, "starters")), false);
  assert.deepEqual(plan.look.projects.map((p) => [p.id, p.member, p.usd]), [["web", "github:acme/web", 10], ["handbook", "github:acme/handbook", 6]]);
  assert.equal(plan.look.cap, 16);
  assert.deepEqual(plan.look.payer, { kind: "subscription", provider: "anthropic" });
  assert.equal(plan.look.homes.docs, "acme/handbook", "the docs work goes where the docs are");
  assert.equal(plan.look.name, "Sam");
});

test("Set it up writes what the look said, and Undo puts every byte back", async () => {
  // One file in a person's own layout, one there with a project in it, one not there.
  const w = world({ projects: '{"version":1,"projects":[{"id":"old","members":["/srv/old"]}]}' });
  ready(w);
  const before = w.bytes();
  const plan = await w.talk.plan();
  assert.ok(plan.look, plan.refusal);
  const res = await w.talk.setUp(plan.digest, "owner", PERSON);
  assert.equal(res.ok, true, res.invalid);
  const rules = doc(w.paths.triggersPath);
  assert.deepEqual(rules.modelRoles.default, { strong: "anthropic/claude-opus-5-5", cheap: "anthropic/claude-haiku-4-5" });
  assert.ok(rules.triggers.length >= 2);
  assert.deepEqual(doc(w.paths.projectsFile).projects.map((p) => p.id), ["old", "web", "handbook"]);
  assert.deepEqual(doc(w.paths.scopedLimitsPath).limits.map((l) => [l.scope, Number(l.dayUsd)]), [["project:web", 10], ["project:handbook", 6]]);
  assert.equal(w.talk.read().talk.step, "task");
  assert.equal(fs.statSync(join(w.deploy, TALK_UNDO_FILE)).mode & 0o777, 0o600);
  assert.match((await w.talk.plan()).refusal, /set up already/);

  const undo = w.talk.undoPlan();
  assert.equal(undo.whole, true);
  assert.deepEqual(await w.talk.undo(undo.digest, "owner", PERSON), { ok: true, said: WATCHES });
  assert.deepEqual(w.bytes(), before);
  assert.equal(fs.existsSync(join(w.deploy, "starters")), false);
  assert.equal(fs.existsSync(join(w.deploy, TALK_UNDO_FILE)), false);
  assert.equal(w.talk.read().talk.step, "look");
  assert.equal((await w.talk.plan()).digest, plan.digest, "the same answers make the same look again");
});

test("what it offers to start an issue with is what Start it takes, from the files it just wrote", async () => {
  const w = world();
  ready(w);
  assert.equal(w.talk.starts("github", "acme/web"), null, "nothing starts there yet");
  const { digest } = await w.talk.plan();
  const set = await w.talk.setUp(digest, "owner", PERSON);
  assert.equal(set.ok, true, set.refusal);
  const got = w.talk.starts("github", "acme/web"), on = startsOf("github:acme/web#41", { projects: doc(w.paths.projectsFile).projects ?? doc(w.paths.projectsFile), triggers: { entries: doc(w.paths.triggersPath).triggers } });
  assert.deepEqual([got.project, got.with], [on.project, startKey(on.offers[0].automation)]);
  assert.equal(w.talk.starts("github", "acme/other"), null);
});

test("a first task is offered for an automation that works on issues alone, by its label, whatever comes first in the file", async () => {
  const label = { fix: "pi:fix", answer: "pi:answer" };
  for (const [picks, takes] of [[["deps"], null], [["review", "sort", "deps", "docs", "answer"], "answer"], [["answer", "deps", "fix"], "fix"]]) {
    const w = world();
    ready(w);
    w.talk.save("owner", (talk) => ({ ...talk, picks }));
    const { digest, refusal } = await w.talk.plan();
    assert.equal(refusal, undefined);
    assert.equal((await w.talk.setUp(digest, "owner", PERSON)).ok, true);
    const got = w.talk.starts("github", "acme/web");
    assert.equal(got?.label ?? null, takes === null ? null : label[takes], picks.join(" "));
    if (got !== null) assert.deepEqual(doc(w.paths.triggersPath).triggers[Number(got.with.split(".")[0])].on.any, [label[takes]]);
  }
});

test("a project that spells the repository with other capitals is asked to be corrected, since no run would count under it", async () => {
  const w = world();
  ready(w);
  const text = `${JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:Acme/Web"] }] })}\n`;
  fs.writeFileSync(w.paths.projectsFile, text);
  assert.equal((await w.talk.plan()).refusal, "projects.json has Acme/Web, and acme/web is how the repository is written on its git host. Change it there first, so its limit holds.");
  assert.equal(fs.readFileSync(w.paths.projectsFile, "utf8"), text);
  fs.writeFileSync(w.paths.projectsFile, text.replace("Acme/Web", "acme/web"));
  const { digest, look } = await w.talk.plan();
  assert.deepEqual(look.projects.map((p) => [p.id, p.held])[0], ["shop", true]);
  assert.equal((await w.talk.setUp(digest, "owner", PERSON)).ok, true);
  assert.equal(w.talk.starts("github", "acme/web").project, "shop");
  assert.equal(doc(w.paths.projectsFile).projects.filter((p) => p.members.includes("github:acme/web")).length, 1);
});

test("a look that no longer holds writes nothing", async () => {
  const w = world();
  ready(w);
  const plan = await w.talk.plan();
  fs.writeFileSync(w.paths.projectsFile, '{"version":1,"projects":[{"id":"web","members":["/srv/web"]}]}');
  const before = w.bytes();
  assert.match((await w.talk.setUp(plan.digest, "owner", PERSON)).invalid, /changed since you looked/);
  assert.deepEqual(w.bytes(), before);
});

test("a write that fails halfway takes back what went before it", async () => {
  let armed = false;
  const broken = { ...fs, renameSync: (from, to) => { if (armed && String(to).endsWith("scoped-limits.json")) throw Object.assign(new Error("full"), { code: "ENOSPC" }); return fs.renameSync(from, to); } };
  const w = world({ over: { fs: broken } });
  ready(w);
  const before = w.bytes(), plan = await w.talk.plan();
  armed = true;
  const res = await w.talk.setUp(plan.digest, "owner", PERSON);
  assert.match(res.invalid, /Nothing was changed/);
  assert.equal(res.partial, undefined);
  assert.deepEqual(w.bytes(), before);
  assert.equal(w.talk.undoPlan(), null);
});

test("an agent or a viewer is refused by the starters too, and nothing stays behind", async () => {
  const w = world();
  ready(w);
  const before = w.bytes(), plan = await w.talk.plan();
  for (const who of [undefined, { surface: "chat", role: "operator" }, { surface: "console", role: "viewer" }]) {
    const res = await w.talk.setUp(plan.digest, "owner", who);
    assert.notEqual(res.ok, true);
    assert.deepEqual(w.bytes(), before);
  }
});

test("Undo after somebody changed a file keeps their change and says what stays", async () => {
  const w = world();
  ready(w);
  await w.talk.setUp((await w.talk.plan()).digest, "owner", PERSON);
  const projects = doc(w.paths.projectsFile);
  projects.projects.push({ id: "mine", members: ["/srv/mine"] });
  fs.writeFileSync(w.paths.projectsFile, JSON.stringify(projects));
  const undo = w.talk.undoPlan();
  assert.equal(undo.whole, false);
  assert.deepEqual(undo.changed, ["projects.json"]);
  const res = await w.talk.undo(undo.digest, "owner", PERSON);
  assert.equal(res.ok, true, res.invalid);
  assert.match(res.said[0], /projects\.json changed since/);
  assert.ok(doc(w.paths.projectsFile).projects.some((p) => p.id === "mine"));
  assert.deepEqual(doc(w.paths.triggersPath).triggers, [], "the starters' rules are gone");
});

test("a folder's work gets the person's own words in its file, and never over one that is there", async () => {
  const w = world();
  w.say({ picks: ["digest"], place: { folder: w.folder }, extra: { sources: "https://example.com/feed" } });
  const plan = await w.talk.plan();
  assert.ok(plan.look, plan.refusal);
  assert.equal((await w.talk.setUp(plan.digest, "owner", PERSON)).ok, true);
  assert.equal(fs.readFileSync(join(w.folder, "sources.md"), "utf8"), "https://example.com/feed\n");
  await w.talk.undo(undefined, "owner", PERSON);
  assert.equal(fs.existsSync(join(w.folder, "sources.md")), false);
  fs.writeFileSync(join(w.folder, "sources.md"), "mine\n");
  assert.equal((await w.talk.setUp((await w.talk.plan()).digest, "owner", PERSON)).ok, true);
  await w.talk.undo(undefined, "owner", PERSON);
  assert.equal(fs.readFileSync(join(w.folder, "sources.md"), "utf8"), "mine\n");
});

test("without a model the look says so, and the answers stay", async () => {
  const w = world({ models: { held: [], suggested: {} } });
  ready(w);
  const plan = await w.talk.plan();
  assert.equal(plan.needs, "model");
  assert.deepEqual(w.talk.read().talk.picks, ["fix", "docs"]);
});

test("a file of answers that is not ours or does not read is never written over", () => {
  const w = world();
  const path = join(w.deploy, TALK_FILE);
  for (const [text, mode] of [["{", 0o600], ['{"v":1,"step":"name"}', 0o666]]) {
    fs.writeFileSync(path, text);
    fs.chmodSync(path, mode);
    assert.equal(w.talk.read().unread, true);
    assert.match(w.talk.save("owner", (t) => t).refusal, /could not be read/);
    assert.equal(fs.readFileSync(path, "utf8"), text);
  }
});

/** `renameSync` that stops at one file as a console that was killed does, or fails there while `w.broken` says so. */
const breaking = (w, name) => ({ ...fs, renameSync: (from, to) => { if (w.broken === "fails" && String(to).endsWith(name)) throw Object.assign(new Error("full"), { code: "ENOSPC" }); return fs.renameSync(from, to); }, unlinkSync: (path) => { if (w.broken === "fails" && String(path).endsWith(name)) throw Object.assign(new Error("no"), { code: "EPERM" }); return fs.unlinkSync(path); } });

test("Undo keeps a change made while it runs, and says so", async () => {
  const w = world();
  ready(w);
  await w.talk.setUp((await w.talk.plan()).digest, "owner", PERSON);
  const undoing = w.talk.undo(w.talk.undoPlan().digest, "owner", PERSON);
  const projects = doc(w.paths.projectsFile);
  projects.projects.push({ id: "mine", members: ["/srv/mine"] });
  fs.writeFileSync(w.paths.projectsFile, JSON.stringify(projects));
  const res = await undoing;
  assert.match(res.said[0], /projects\.json changed since/);
  assert.ok(doc(w.paths.projectsFile).projects.some((p) => p.id === "mine"));
});

test("an Undo that stopped halfway goes on at the next press, to the byte", async () => {
  const holder = {}, w = world({ over: { fs: breaking(holder, "scoped-limits.json") } });
  ready(w);
  const before = w.bytes();
  await w.talk.setUp((await w.talk.plan()).digest, "owner", PERSON);
  holder.broken = "fails";
  const first = await w.talk.undo(w.talk.undoPlan().digest, "owner", PERSON);
  assert.equal(first.partial, true, JSON.stringify(first));
  assert.match(first.invalid, /Press Undo again/);
  holder.broken = null;
  const again = w.talk.undoPlan();
  assert.deepEqual([again.whole, again.changed], [true, []], "what it did itself is no change of a person's");
  assert.deepEqual(await w.talk.undo(again.digest, "owner", PERSON), { ok: true, said: WATCHES });
  assert.deepEqual(w.bytes(), before);
});

test("a console that ends while it writes leaves an Undo that puts every byte back, wherever it stopped", async () => {
  for (const name of ["triggers.json", "projects.json", "scoped-limits.json"]) {
    const w = world();
    ready(w);
    const before = w.bytes(), plan = await w.talk.plan();
    // What stands after the rename of one file and nothing after it: the files as they are then, and the Undo kept before the first write.
    const undoPath = join(w.deploy, TALK_UNDO_FILE);
    await w.talk.setUp(plan.digest, "owner", PERSON);
    const full = w.bytes(), kept = doc(undoPath);
    const order = ["triggers.json", "projects.json", "scoped-limits.json"], upTo = order.indexOf(name);
    for (const [path, was] of Object.entries(before)) if (order.findIndex((o) => path.endsWith(o)) > upTo) { if (was === null) fs.rmSync(path, { force: true }); else fs.writeFileSync(path, was); } else fs.writeFileSync(path, full[path]);
    fs.writeFileSync(undoPath, JSON.stringify({ ...kept, done: false }), { mode: 0o600 });
    const undo = w.talk.undoPlan();
    assert.deepEqual([undo.whole, undo.halfway], [true, true], name);
    assert.deepEqual(await w.talk.undo(undo.digest, "owner", PERSON), { ok: true, said: WATCHES });
    assert.deepEqual(w.bytes(), before, name);
  }
});

test("the Undo is kept before the first write, and one that is a minute old is read again", async () => {
  const seen = [], w = world({ over: { fs: { ...fs, renameSync: (from, to) => { seen.push(String(to).split("/").at(-1)); return fs.renameSync(from, to); } } } });
  ready(w);
  const plan = await w.talk.plan();
  seen.length = 0;
  await w.talk.setUp(plan.digest, "owner", PERSON);
  assert.equal(seen[0], TALK_UNDO_FILE);
  const old = w.talk.undoPlan().digest;
  fs.writeFileSync(w.paths.projectsFile, `${fs.readFileSync(w.paths.projectsFile, "utf8")}\n`);
  assert.match((await w.talk.undo(old, "owner", PERSON)).invalid, /changed since you looked/);
});

test("a person's own words stay: a file made meanwhile is not written over, one they changed is not taken away, and the folder made for it goes", async () => {
  const w = world();
  w.say({ names: { owner: "Sam" }, picks: ["posts"], place: { folder: w.folder }, extra: { voice: "short and dry" } });
  const seed = join(w.folder, "brand", "voice.md"), plan = await w.talk.plan();
  assert.ok(plan.look, plan.refusal);
  assert.equal((await w.talk.setUp(plan.digest, "owner", PERSON)).ok, true);
  await w.talk.undo(undefined, "owner", PERSON);
  assert.equal(fs.existsSync(join(w.folder, "brand")), false);
  assert.equal((await w.talk.setUp((await w.talk.plan()).digest, "owner", PERSON)).ok, true);
  fs.writeFileSync(seed, "my own\n");
  assert.match((await w.talk.undo(undefined, "owner", PERSON)).said.join(" "), /voice\.md stays, since you changed it/);
  assert.equal(fs.readFileSync(seed, "utf8"), "my own\n");
  // Made between the look and the write: `wx` refuses it, and all of it is taken back.
  fs.rmSync(join(w.folder, "brand"), { recursive: true });
  const holder = { armed: false }, v = createSetupTalk({ paths: w.paths, hearing: () => ({ ingest: "poll", repos: null, ours: null }), now: () => T0, models: () => ({ held: [{ provider: "anthropic", kind: "subscription" }], suggested: { strong: ["anthropic/claude-opus-5-5"], cheap: ["anthropic/claude-haiku-4-5"] } }), fs: { ...fs, mkdirSync: (path, o) => { const made = fs.mkdirSync(path, o); if (holder.armed && String(path).endsWith("brand")) fs.writeFileSync(seed, "first\n"); return made; } } });
  const before = w.bytes(), next = await v.plan();
  holder.armed = true;
  assert.match((await v.setUp(next.digest, "owner", PERSON)).invalid, /could not be written/);
  assert.equal(fs.readFileSync(seed, "utf8"), "first\n");
  assert.deepEqual(w.bytes(), before);
});

test("only what the look names is set up: no desk beside the work, and on Azure DevOps the repository a label works in", async () => {
  const sales = world();
  sales.say({ names: { owner: "Sam" }, picks: ["sales"], place: { folder: sales.folder } });
  const plan = await sales.talk.plan();
  assert.equal((await sales.talk.setUp(plan.digest, "owner", PERSON)).ok, true);
  assert.deepEqual(Object.keys(doc(sales.paths.triggersPath).residents ?? {}), []);
  assert.ok(doc(sales.paths.triggersPath).triggers.some((t) => /pipeline/.test(t.on.id ?? "")), "the page each Monday is still its work");
  const azure = world();
  ready(azure, ["fix", "answer"], { forge: "azure", connected: true, found: ["Shop/web"], repos: ["Shop/web"] });
  const on = await azure.talk.plan();
  assert.ok(on.look, on.refusal);
  assert.equal((await azure.talk.setUp(on.digest, "owner", PERSON)).ok, true);
  assert.equal(azure.talk.starts("azure", "Shop/web")?.label, "pi:fix", "a work item belongs to its project, and this repository's automation takes it");
  for (const t of doc(azure.paths.triggersPath).triggers.filter((r) => ["label", "comment"].includes(r.on.type))) assert.equal(t.run.repository, "web");
  const { projects, ...rest } = doc(azure.paths.projectsFile);
  fs.writeFileSync(azure.paths.projectsFile, JSON.stringify({ ...rest, projects: [{ id: "one", members: ["azure:Shop/api"] }, ...projects] }));
  assert.equal(azure.talk.starts("azure", "Shop/web")?.label, "pi:fix", "beside a project with another repository of the same Azure project");
});

test("pi listens to the repositories that were picked alone, and the lines say so", async () => {
  const w = world();
  ready(w, ["fix"], { ...ON_GITHUB, repos: ["acme/web"] });
  const plan = await w.talk.plan();
  assert.deepEqual(plan.look.watch, ["acme/web"]);
  assert.equal(plan.look.files.find((f) => f.file === ".env").after, "POLL_REPOS=acme/web\n");
  const res = await w.talk.setUp(plan.digest, "owner", PERSON);
  assert.deepEqual(res.watch, ["acme/web"]);
  assert.deepEqual(w.talk.hears(), { at: T0, repos: ["acme/web"] });
  assert.match((await w.talk.undo(undefined, "owner", PERSON)).said.join(" "), /still watches web alone/);
  assert.equal(w.talk.hears(), null);
  ready(w, ["fix"]);
  assert.deepEqual((await w.talk.plan()).look.watch, ON_GITHUB.repos, "also where they are all: one that is added on GitHub later is in no project");
  ready(w, ["docs"], { ...ON_GITHUB, repos: ["acme/web"] });
  assert.equal((await w.talk.plan()).look.watch, null, "nor does what the clock starts");
});

test("what cannot be held to the picked repositories is said and not promised", async () => {
  const at = (is, repos) => { const w = world({ over: { hearing: () => is } }); ready(w, ["fix"], { ...ON_GITHUB, repos }); return w.talk.plan(); };
  const sent = (await at({ ingest: "webhook", repos: null, ours: null }, ["acme/web"])).look;
  assert.deepEqual([sent.watch, sent.all, sent.files.some((f) => f.file === ".env")], [null, true, false], "GitHub sends of each repository, whatever the poller's list says");
  assert.equal((await at({ ingest: "webhook", repos: null, ours: null }, ON_GITHUB.repos)).look.all, true, "one that is added to the App later starts work too");
  assert.equal((await at({ ingest: "both", repos: "acme/web", ours: null }, ["acme/web"])).look.all, true);
  const theirs = (await at({ ingest: "poll", repos: "acme/WEB", ours: null }, ON_GITHUB.repos)).look;
  assert.deepEqual([theirs.watch, theirs.misses, theirs.files.some((f) => f.file === ".env")], [null, ["acme/handbook"], false], "a person's own list stays, and what it leaves out is named");
  for (const ingest of ["poll", null]) {
    const wide = (await at({ ingest, repos: "acme/web, acme/secret", ours: null }, ["acme/web"])).look;
    assert.deepEqual([wide.watch, wide.all, wide.misses, wide.wider], [null, false, [], ["acme/secret"]], `${ingest}: what a person's list names beside the picks starts work as well`);
  }
  assert.equal((await at({ ingest: null, repos: null, ours: null }, ["acme/web"])).look.all, true);
  assert.equal((await at({ ingest: null, repos: "acme/web", secret: true, ours: null }, ["acme/web"])).look.all, true, "a list left behind beside GitHub's own events holds none of them");
  assert.throws(() => world({ over: { hearing: undefined } }), /has to be given/);
  assert.deepEqual((await at({ ingest: "poll", repos: "acme/web", ours: "acme/web" }, ON_GITHUB.repos)).look.watch, ON_GITHUB.repos, "its own list is changed");
  const unread = world({ over: { hearing: () => { throw new Error("no"); } } });
  ready(unread, ["fix"], { ...ON_GITHUB, repos: ["acme/web"] });
  assert.equal((await unread.talk.plan()).look.all, true);
});

test("how GitHub is heard of is read from the two settings that say it, and the setup's own list from its own file", () => {
  const asked = [], env = { GITHUB_INGEST: "poll", POLL_REPOS: "acme/web", OTHER: "x" };
  const read = (keys) => { asked.push(...keys); return { env: Object.fromEntries(keys.filter((k) => Object.hasOwn(env, k)).map((k) => [k, env[k]])) }; };
  assert.deepEqual(hearingHere(read, () => ({ repos: "acme/web" })), { ingest: "poll", repos: "acme/web", secret: false, ours: "acme/web" });
  assert.deepEqual(asked.sort(), ["GITHUB_INGEST", "POLL_REPOS", "WEBHOOK_SECRET"]);
  env.GITHUB_INGEST = "";
  env.WEBHOOK_SECRET = "hush";
  assert.deepEqual(hearingHere(read, () => null), { ingest: null, repos: "acme/web", secret: true, ours: null }, "an empty line says nothing, and the secret itself goes no further");
});

test("Undo of a setup that was cut short takes a starter's folder away only where nothing of a person's is in it", async () => {
  for (const mine of [false, true]) {
    const w = world();
    let made = null;
    // Gone right after the first starter's folder was made, so before that starter wrote its own list.
    const gone = () => { throw new Error("gone"); };
    const dying = createSetupTalk({ paths: w.paths, hearing: () => ({ ingest: "poll", repos: null, ours: null }), now: () => T0, models: () => MODELS, fs: { ...fs, ...Object.fromEntries(["writeFileSync", "renameSync", "unlinkSync", "rmSync", "rmdirSync"].map((n) => [n, (...a) => (made ? gone() : fs[n](...a))])), mkdirSync: (path, ...a) => { if (made) gone(); const got = fs.mkdirSync(path, ...a); if (/\/starters\/[^/]+$/.test(String(path))) made = String(path); return got; } } });
    w.say({ names: { owner: "Sam" }, picks: ["fix"], place: { ...ON_GITHUB, repos: ["acme/web"] } });
    await dying.setUp((await dying.plan()).digest, "owner", PERSON).catch(() => null);
    assert.ok(made, "a starter's folder was made");
    if (mine) fs.writeFileSync(join(made, "notes.txt"), "mine");
    for (const e of fs.readdirSync(w.dir, { recursive: true }).filter((f) => f.endsWith(".lock"))) fs.rmSync(join(w.dir, e), { recursive: true, force: true });
    for (let press = 0; press < 3; press++) await w.talk.undo(undefined, "owner", PERSON);
    assert.equal(fs.existsSync(made), mine);
    if (mine) assert.equal(fs.readFileSync(join(made, "notes.txt"), "utf8"), "mine");
  }
});

test("wherever a console ends while it sets up, each of its writes counted, Undo puts all of it back", async () => {
  class Ended extends Error {}
  const tree = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !/^setup-talk/.test(e.name) && !e.name.endsWith(".tmp")).map((e) => join(e.parentPath, e.name)).sort();
  for (let end = 1, ended = true; ended; end++) {
    let count = 0, armed = false;
    // The process is gone from its `end`th write on: nothing after it reaches the disk, not even what would tidy up.
    const step = (name) => (...args) => { if (armed && ++count >= end) throw new Ended("gone"); return fs[name](...args); };
    const w = world(), dying = createSetupTalk({ paths: w.paths, hearing: () => ({ ingest: "poll", repos: null, ours: null }), now: () => T0, models: () => MODELS, fs: { ...fs, ...Object.fromEntries(["writeFileSync", "renameSync", "mkdirSync", "unlinkSync", "rmSync", "rmdirSync"].map((n) => [n, step(n)])) } });
    w.say({ names: { owner: "Sam" }, picks: ["fix", "docs", "posts"], place: { ...ON_GITHUB, folder: w.folder }, extra: { voice: "short" } });
    const before = w.bytes(), files = tree(w.dir), plan = await dying.plan();
    assert.ok(plan.look, plan.refusal);
    armed = true;
    ended = (await dying.setUp(plan.digest, "owner", PERSON).catch(() => ({ ok: false }))).ok !== true;
    armed = false;
    if (w.talk.undoPlan() === null) { assert.deepEqual(w.bytes(), before, `write ${end}: nothing was begun`); continue; }
    // A lock of the process that went is old by then.
    for (const e of tree(w.dir).filter((f) => f.endsWith(".lock"))) fs.rmSync(e, { recursive: true, force: true });
    let got;
    for (let press = 0; press < 3 && got?.ok !== true; press++) got = await w.talk.undo(undefined, "owner", PERSON);
    assert.equal(got.ok, true, `write ${end}: ${got.invalid}`);
    assert.deepEqual(w.bytes(), before, `write ${end}`);
    assert.deepEqual(tree(w.dir), files, `write ${end}: nothing is left`);
  }
});

test("a change that lands while Undo is at it is not lost, and what it wrote itself is known by the next press", async () => {
  const w = world();
  ready(w);
  const before = w.bytes();
  await w.talk.setUp((await w.talk.plan()).digest, "owner", PERSON);
  const kept = doc(join(w.deploy, TALK_UNDO_FILE)), wrote = kept.ours[w.paths.triggersPath].length;
  const holder = { broken: null }, stops = createSetupTalk({ paths: w.paths, hearing: () => ({ ingest: "poll", repos: null, ours: null }), now: () => T0, models: () => MODELS, fs: breaking(holder, "scoped-limits.json") });
  holder.broken = "fails";
  assert.equal((await stops.undo(undefined, "owner", PERSON)).partial, true);
  assert.ok(doc(join(w.deploy, TALK_UNDO_FILE)).ours[w.paths.triggersPath].length > wrote, "what a starter's own Undo leaves is noted before it is written");
  assert.equal(w.talk.undoPlan().whole, true);
  fs.writeFileSync(w.paths.projectsFile, '{"projects":[{"id":"mine","members":["/srv/mine"]}]}');
  assert.match((await w.talk.undo(undefined, "owner", PERSON)).said.join(" "), /projects\.json changed since/);
  assert.equal(doc(w.paths.projectsFile).projects[0].id, "mine");
  assert.notDeepEqual(w.bytes(), before);
});

test("a file that changes between Undo's look and its write is left as it is", async () => {
  const w = world();
  ready(w);
  await w.talk.setUp((await w.talk.plan()).digest, "owner", PERSON);
  const mine = '{"projects":[{"id":"mine","members":["/srv/mine"]}]}';
  const racing = createSetupTalk({ paths: w.paths, hearing: () => ({ ingest: "poll", repos: null, ours: null }), now: () => T0, models: () => MODELS, fs: { ...fs, unlinkSync: (path) => { const got = fs.unlinkSync(path); if (path === w.paths.scopedLimitsPath) fs.writeFileSync(w.paths.projectsFile, mine); return got; } } });
  const res = await racing.undo(undefined, "owner", PERSON);
  assert.equal(res.partial, true, JSON.stringify(res));
  assert.match(res.invalid, /projects\.json changed just now/);
  assert.equal(fs.readFileSync(w.paths.projectsFile, "utf8"), mine);
});

test("Set it up takes all of it back where what was written is not what stood in the look", async () => {
  const w = world(), before = w.bytes();
  const talk = createSetupTalk({ paths: w.paths, hearing: () => ({ ingest: "poll", repos: null, ours: null }), now: () => T0, models: () => MODELS, fs: { ...fs, renameSync: (from, to) => { fs.renameSync(from, to); if (armed && to === w.paths.triggersPath) fs.appendFileSync(to, "\n"); } } });
  let armed = false;
  ready(w);
  const plan = await talk.plan();
  armed = true;
  assert.match((await talk.setUp(plan.digest, "owner", PERSON)).invalid, /not what stood in the look/);
  assert.deepEqual([w.bytes()[w.paths.projectsFile], w.bytes()[w.paths.scopedLimitsPath]], [before[w.paths.projectsFile], before[w.paths.scopedLimitsPath]]);
});
