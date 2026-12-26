import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { tempDir } from "./helpers/temp-dir.mjs";
import { rootedFs } from "./helpers/rooted-fs.mjs";
import { builtinStarters, starterFilesDigestOf } from "@edgehero/pi-dispatch/starter-format";
import { createStarterActions, roleModelOf, starterEntryDigestOf, starterProposalRefusal } from "../src/starter-apply.mjs";
import { parseStarterSource, starterFilesFromTar } from "../src/starter-sources.mjs";
import { planProjectsWrite } from "../src/read-model.mjs";

const DIGEST = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
const ROLES = { default: { strong: { model: "anthropic/claude-sonnet-5-5" }, cheap: { candidates: ["openrouter/qwen/qwen3-coder", "ollama/qwen3:8b"] } } };
const T0 = Date.parse("2026-12-05T10:00:00Z");
const PERSON = { surface: "console", role: "operator" };

function deployment({ roles = ROLES, triggers = [], projects = null, limits = null } = {}) {
  const dir = tempDir("starter-apply-");
  const deploy = join(dir, "deploy");
  const work = join(dir, "web");
  fs.mkdirSync(deploy);
  fs.mkdirSync(join(work, ".git"), { recursive: true });
  const paths = { triggersPath: join(deploy, "triggers.json"), projectsFile: join(deploy, "projects.json"), scopedLimitsPath: join(deploy, "scoped-limits.json") };
  fs.writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 17, ...(roles ? { modelRoles: roles } : {}), triggers }, null, 2)}\n`);
  if (projects) fs.writeFileSync(paths.projectsFile, `${JSON.stringify({ version: 1, projects }, null, 2)}\n`);
  if (limits) fs.writeFileSync(paths.scopedLimitsPath, `${JSON.stringify({ version: 2, limits }, null, 2)}\n`);
  const actions = (over = {}) => createStarterActions({ paths, now: () => T0, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [DIGEST] }] }), workerName: "mini1", ...over });
  return { dir, deploy, work, paths, actions, read: (p) => JSON.parse(fs.readFileSync(p, "utf8")) };
}
const confirm = async (a, op, body, ctx = PERSON) => {
  const out = await a.preview(op, body, ctx);
  assert.ok(out.payload, out.refusal ?? out.unchanged);
  return { out, res: await a.apply(out, PERSON) };
};

test("a role entry's model: a string, { model }, or the first candidate", () => {
  assert.equal(roleModelOf("a/b"), "a/b");
  assert.equal(roleModelOf({ model: "a/c" }), "a/c");
  assert.equal(roleModelOf({ candidates: ["a/d", "a/e"] }), "a/d");
  assert.equal(roleModelOf({}), null);
});

test("dev-team on a repository and its clone: one preview writes nothing, one Confirm writes its files, project, cap, triggers and desk, and Undo takes them all back (#1193)", async () => {
  const d = deployment({ projects: [{ id: "other", members: ["/srv/other"] }] });
  const a = d.actions();
  const body = { starters: [{ name: "dev-team" }], forge: "github", repo: "acme/web", folder: d.work };
  const before = fs.readFileSync(d.paths.triggersPath, "utf8");
  const out = await a.preview("starter-apply", body, PERSON);
  assert.ok(out.payload, out.refusal);
  assert.equal(fs.readFileSync(d.paths.triggersPath, "utf8"), before, "a preview writes nothing");
  assert.equal(fs.existsSync(join(d.deploy, "starters")), false);
  assert.deepEqual(out.summary.slice(0, 3), ["Apply Dev team", "Adds 6 rules, the always-on automation dev-team-triage and the project dev-team, with a day cap of $30.00", "It can spend from its first start: tidy, on its schedule, learn-rules, on its schedule and dev-team-triage, all day. Each run holds its own cap first"]);
  assert.deepEqual(out.summary.slice(-2), ["Its skills go to starters/dev-team on this computer. A worker on another machine that runs them needs the same folder", "Nothing of the same name exists, so nothing is overwritten"]);
  assert.deepEqual(out.diffs.map((x) => x.file), ["triggers.json: 6 rules and an always-on automation added", "projects.json: 1 project added", "scoped-limits.json: its day cap"]);
  assert.deepEqual(out.files.map((f) => f.path), builtinStarters().find((x) => x.name === "dev-team").files.map((f) => `starters/dev-team/${f.path}`), "every file it writes, each in full");
  const res = await a.apply(out, PERSON);
  assert.deepEqual(res, { ok: true, applied: ["dev-team"] });
  const doc = d.read(d.paths.triggersPath);
  assert.equal(doc.triggers.length, 6);
  assert.ok(doc.triggers.every((t) => t.starter === "dev-team"));
  assert.ok(doc.triggers.every((t) => t.run.skillsDir === join(d.deploy, "starters", "dev-team", "skills")));
  assert.deepEqual(doc.triggers.filter((t) => t.on.type === "cron").map((t) => [t.on.id, t.run.kind]), [["dev-team_tidy", "local"], ["dev-team_learn-rules", "github"]], "the house rules run on the repository itself");
  assert.equal(doc.triggers.find((t) => t.on.type === "label").run.model, "role:strong");
  const desk = doc.residents["dev-team-triage"];
  assert.deepEqual([desk.image, desk.worker, desk.venue, desk.starter, desk.project, desk.command], [DIGEST, "mini1", "local", "dev-team", "dev-team", "/desk triage-board"]);
  assert.deepEqual(desk.models, ["openrouter/qwen/qwen3-coder"], "cheap's first candidate");
  assert.deepEqual(desk.egress, ["openrouter.ai"]);
  assert.equal(fs.statSync(desk.folder).mode & 0o777, 0o700);
  assert.deepEqual(d.read(d.paths.projectsFile).projects.map((p) => p.id), ["other", "dev-team"]);
  assert.deepEqual(d.read(d.paths.projectsFile).projects[1].members, ["github:acme/web", d.work]);
  assert.deepEqual(d.read(d.paths.scopedLimitsPath).limits, [{ scope: "project:dev-team", dayUsd: "30" }]);
  assert.ok(fs.existsSync(join(d.deploy, "starters", "dev-team", "skills", "review", "SKILL.md")));
  assert.ok(fs.existsSync(join(d.deploy, "starters", "dev-team", "desk", "triage-board", "SKILL.md")));
  const ledger = d.read(join(d.deploy, "starters", "dev-team", "applied.json"));
  assert.equal(ledger.state, "applied");
  assert.equal(fs.statSync(join(d.deploy, "starters", "dev-team", "applied.json")).mode & 0o777, 0o600);
  assert.deepEqual(a.listApplied().map((x) => [x.name, x.state]), [["dev-team", "applied"]]);
  assert.match((await a.preview("starter-apply", body, PERSON)).refusal, /applied already/);

  // A person changes one trigger; Undo keeps that one and its folder, and takes back the rest.
  const changed = d.read(d.paths.triggersPath);
  changed.triggers[0].run.maxCostUsd = "2";
  fs.writeFileSync(d.paths.triggersPath, `${JSON.stringify(changed, null, 2)}\n`);
  const undo = await a.preview("starter-undo", { names: ["dev-team"] }, PERSON);
  assert.match(undo.summary.join(" "), /Removes 5 triggers, the desk dev-team-triage.*Kept: trigger 1 \(changed since dev-team added it\); starters\/dev-team\/, which a kept entry still uses/);
  assert.equal(undo.plan.inverseBody.repo, "acme/web", "Undo's own Undo applies it again");
  assert.deepEqual(await a.apply(undo, PERSON), { ok: true, undone: ["dev-team"] });
  const after = d.read(d.paths.triggersPath);
  assert.equal(after.triggers.length, 1);
  assert.equal(after.residents, undefined);
  assert.deepEqual(d.read(d.paths.scopedLimitsPath).limits, []);
  assert.deepEqual(d.read(d.paths.projectsFile).projects.map((p) => p.id), ["other"]);
  assert.ok(fs.existsSync(join(d.deploy, "starters", "dev-team", "skills")), "a kept trigger still names its flows");
  after.triggers = [];
  fs.writeFileSync(d.paths.triggersPath, `${JSON.stringify(after, null, 2)}\n`);
  const rest = await a.preview("starter-undo", { names: ["dev-team"] }, PERSON);
  await a.apply(rest, PERSON);
  assert.equal(fs.existsSync(join(d.deploy, "starters", "dev-team")), false, "nothing names it now, so its folder goes");
});

test("a starter's apply refuses before it writes: roles not mapped, a comment trigger or label taken, two comment parts, a folder that is not a repository (#1193)", async () => {
  const unmapped = deployment({ roles: null });
  const body = (d, over = {}) => ({ starters: [{ name: "dev-light" }], forge: "github", repo: "acme/web", folder: d.work, ...over });
  assert.match((await unmapped.actions().preview("starter-apply", body(unmapped), PERSON)).refusal, /Map the roles strong and cheap to models you hold first/);
  const comment = deployment({ triggers: [{ on: { type: "comment", phrase: "@bot" }, run: { kind: "github", flow: "x", model: "role:cheap" } }] });
  assert.match((await comment.actions().preview("starter-apply", body(comment), PERSON)).refusal, /answers github comments already \(trigger 1\): leave Light dev help's comment part out/);
  assert.ok((await comment.actions().preview("starter-apply", body(comment, { starters: [{ name: "dev-light", leaveOut: ["comment"] }] }), PERSON)).payload);
  const label = deployment({ triggers: [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "x", model: "role:cheap" } }] });
  assert.match((await label.actions().preview("starter-apply", body(label), PERSON)).refusal, /The label pi:fix starts trigger 1 already/);
  const two = deployment();
  assert.match((await two.actions().preview("starter-apply", body(two, { starters: [{ name: "dev-light" }, { name: "dev-team" }] }), PERSON)).refusal, /The label pi:fix starts trigger 1 already: leave Dev team's part/, "the second starter's own parts clash with the first's");
  assert.match((await two.actions().preview("starter-apply", body(two, { starters: [{ name: "dev-light" }, { name: "dev-team", leaveOut: ["fix"] }] }), PERSON)).refusal, /answers github comments already \(trigger 2\): leave Dev team's comment part out/);
  const plain = deployment();
  fs.rmSync(join(plain.work, ".git"), { recursive: true });
  assert.match((await plain.actions().preview("starter-apply", body(plain), PERSON)).refusal, /is not a git repository/);
  assert.match((await plain.actions().preview("starter-apply", { starters: [{ name: "dev-light" }] }, PERSON)).refusal, /Say where the work lives/);
  fs.mkdirSync(join(plain.work, ".git"));
  assert.match((await plain.actions().preview("starter-apply", { starters: [{ name: "nope" }], folder: plain.work }, PERSON)).refusal, /No built-in starter is named nope/);
  assert.equal((await plain.actions().preview("starter-apply", body(plain), { surface: "tool", role: "agent" })).status, 403);
  assert.equal(fs.existsSync(join(plain.deploy, "starters")), false);
});

test("a starter's Undo keeps the project a person opted out of follow-ups since, and its cap: without it they would be on again, paid (#1309)", async () => {
  const d = deployment();
  const a = d.actions();
  await confirm(a, "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/web", folder: d.work });
  const file = d.read(d.paths.projectsFile);
  const mine = file.projects.find((p) => p.members.includes("github:acme/web"));
  mine.followUps = false;
  fs.writeFileSync(d.paths.projectsFile, `${JSON.stringify({ ...file, version: 3 }, null, 2)}\n`);
  const limits = d.read(d.paths.scopedLimitsPath).limits;
  const { out, res } = await confirm(a, "starter-undo", { names: ["dev-light"] });
  assert.match(out.summary.join(" "), new RegExp(`Kept: [^.]*the project ${mine.id}[^.]*since it opted out of follow-ups and without it they would be on again`));
  assert.equal(res.ok, true);
  assert.equal(d.read(d.paths.projectsFile).projects.find((p) => p.id === mine.id).followUps, false);
  assert.deepEqual(d.read(d.paths.scopedLimitsPath).limits, limits);
});

test("issue #1315: a starter's Undo keeps the project that keeps Back to shadow for a person since", async () => {
  const d = deployment();
  const a = d.actions();
  await confirm(a, "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/web", folder: d.work });
  const file = d.read(d.paths.projectsFile);
  const mine = file.projects.find((p) => p.members.includes("github:acme/web"));
  mine.optOut = ["merge-shadow"];
  fs.writeFileSync(d.paths.projectsFile, `${JSON.stringify({ ...file, version: 6 }, null, 2)}\n`);
  const { out, res } = await confirm(a, "starter-undo", { names: ["dev-light"] });
  assert.match(out.summary.join(" "), new RegExp(`Kept: [^.]*the project ${mine.id}[^.]*since it keeps Back to shadow for a person`));
  assert.equal(res.ok, true);
  assert.deepEqual(d.read(d.paths.projectsFile).projects.find((p) => p.id === mine.id).optOut, ["merge-shadow"]);
});

test("issue #1363: a starter's Undo keeps the project a person gave a goal since: its name and its day are nowhere else", async () => {
  const d = deployment();
  const a = d.actions();
  await confirm(a, "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/web", folder: d.work });
  const file = d.read(d.paths.projectsFile);
  const mine = file.projects.find((p) => p.members.includes("github:acme/web"));
  mine.goal = { name: "Billing launch", date: "2027-01-15" };
  fs.writeFileSync(d.paths.projectsFile, `${JSON.stringify({ ...file, version: 5 }, null, 2)}\n`);
  const { out, res } = await confirm(a, "starter-undo", { names: ["dev-light"] });
  assert.match(out.summary.join(" "), new RegExp(`the project ${mine.id}[^.]*since a person gave it a goal`));
  assert.doesNotMatch(out.summary.join(" "), /Billing launch/);
  assert.equal(res.ok, true);
  assert.deepEqual(d.read(d.paths.projectsFile).projects.find((p) => p.id === mine.id).goal, { name: "Billing launch", date: "2027-01-15" });
});

test("two starters on one folder share one project and the larger cap, and a folder already in a project shares that project (#1193)", async () => {
  const d = deployment();
  const { out } = await confirm(d.actions(), "starter-apply", { starters: [{ name: "docs" }, { name: "research", capUsd: "1" }], folder: d.work });
  assert.match(out.summary.join(" "), /share one project, docs, with a day cap of \$6/);
  assert.deepEqual(d.read(d.paths.projectsFile).projects.map((p) => p.id), ["docs"]);
  assert.deepEqual(d.read(d.paths.scopedLimitsPath).limits, [{ scope: "project:docs", dayUsd: "6" }]);
  assert.equal(d.read(d.paths.triggersPath).residents["research-morning"].project, "docs");
  const shared = deployment({ projects: [{ id: "site", members: [] }] });
  fs.writeFileSync(shared.paths.projectsFile, `${JSON.stringify({ version: 1, projects: [{ id: "site", members: [shared.work] }] }, null, 2)}\n`);
  const s = await shared.actions().preview("starter-apply", { starters: [{ name: "founder-weekly" }], folder: shared.work }, PERSON);
  assert.match(s.summary.join(" "), /shares project site and its cap/);
  assert.equal(s.payload.projects.length, 0);
});

test("the Confirm re-checks each file it read, and a refused later write takes back the earlier ones (#1193)", async () => {
  const d = deployment();
  const a = d.actions();
  const body = { starters: [{ name: "founder-weekly" }], folder: d.work };
  const stale = await a.preview("starter-apply", body, PERSON);
  fs.appendFileSync(d.paths.triggersPath, "\n");
  const res = await a.apply(stale, PERSON);
  assert.ok(res.invalid, "an edit after the preview refuses the Confirm");
  assert.equal(fs.existsSync(join(d.deploy, "starters", "founder-weekly")), false, "its folder was taken back");
  assert.equal(fs.existsSync(d.paths.projectsFile), false, "and so was its project");
  const fresh = await a.preview("starter-apply", body, PERSON);
  assert.deepEqual(await a.apply(fresh, PERSON), { ok: true, applied: ["founder-weekly"] });
});

test("an outside starter is a person's: a folder is read with its guards, a repository at one commit through a bounded fetch, and the Assistant proposes neither (#1193)", async () => {
  assert.match(starterProposalRefusal({ source: "github:a/b@" + "0".repeat(40) }), /yours to add/);
  assert.equal(starterProposalRefusal({}), null);
  assert.deepEqual(parseStarterSource(`github:acme/starters@${"a".repeat(40)}:ops/tiny`), { kind: "github", owner: "acme", repo: "starters", sha: "a".repeat(40), subpath: "ops/tiny", digest: null });
  for (const bad of ["github:acme/starters@main", "github:acme/starters", `github:../x@${"a".repeat(40)}`, "folder:relative", "folder:/a/../b", "https://example.com"]) assert.ok(parseStarterSource(bad).refused, bad);
  const d = deployment();
  const src = join(d.dir, "tiny");
  const tiny = { version: 1, name: "tiny", label: "Tiny", summary: "One schedule.", typicalDayUsd: "0.1", cap: { dayUsd: "1" }, roles: ["cheap"], where: ["folder"], parts: [{ key: "night", where: "folder", trigger: { on: { type: "cron", pattern: "0 3 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "night", task: "A night pass.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.1" } } }] };
  fs.mkdirSync(join(src, "skills", "night"), { recursive: true });
  fs.writeFileSync(join(src, "starter.json"), JSON.stringify(tiny));
  fs.writeFileSync(join(src, "skills", "night", "SKILL.md"), "---\nname: night\ndescription: a night pass over the folder for the test\n---\n");
  const body = { starters: [{ name: "tiny" }], source: `folder:${src}`, folder: d.work };
  assert.equal((await d.actions().preview("starter-apply", body, { ...PERSON, asked: { chat: "c1" } })).status, 403);
  const out = await d.actions().preview("starter-apply", body, PERSON);
  assert.match(out.summary.join(" "), new RegExp(`Not part of this release: folder:${src}. Read every file below`));
  assert.ok(out.files.some((x) => x.path === "starters/tiny/skills/night/SKILL.md" && x.text.includes("a night pass over the folder")), "every file in full");

  // The same starter in a repository archive, as codeload serves it: a pax global header, a root folder, a subfolder.
  const tar = tarOf([["pax_global_header", "52 comment=" + "a".repeat(40) + "\n", "g"], ["starters-aaa/", "", "5"], ["starters-aaa/LICENSE", "MIT"], ["starters-aaa/ops/tiny/starter.json", JSON.stringify(tiny)], ["starters-aaa/ops/tiny/skills/night/SKILL.md", "---\nname: night\ndescription: a night pass over the folder for the test\n---\n"]]);
  assert.deepEqual(starterFilesFromTar(tar, "ops/tiny").files.map((f) => f.path), ["skills/night/SKILL.md", "starter.json"]);
  assert.match(starterFilesFromTar(tarOf([["r/ops/tiny/starter.json", "{}"], ["r/ops/tiny/skills/x/link", "", "2"]]), "ops/tiny").refused, /link/);
  assert.match(starterFilesFromTar(tarOf([["r/../../etc/passwd", "x"]]), "").refused, /outside itself/);
  // Issue #1324: what is written must be what the digest covers: one path twice, two that differ only in case, a name that
  // starts with a dot (which no read of a copy sees), and bytes that are not UTF-8 are each refused.
  const json = ["r/starter.json", "{}"];
  assert.match(starterFilesFromTar(tarOf([json, ["r/skills/night/SKILL.md", "a"], ["r/skills/night/SKILL.md", "b"]]), "").refused, /^skills\/night\/SKILL\.md is there twice$/);
  assert.match(starterFilesFromTar(tarOf([json, ["r/skills/night/SKILL.md", "a"], ["r/skills/night/Skill.md", "b"]]), "").refused, /differ only in case/);
  assert.match(starterFilesFromTar(tarOf([json, ["r/skills/night/.gitkeep", ""]]), "").refused, /starts with a dot/);
  assert.match(starterFilesFromTar(tarOf([json, ["r/skills/night/steps.1.tmp", "x"]]), "").refused, /steps\.1\.tmp is named as a half-written file is/, "a name every read of a copy passes over");
  assert.match(starterFilesFromTar(tarOf([json, ["r/skills/night/SKILL.md", Buffer.from([0x68, 0x69, 0xff])]]), "").refused, /is not UTF-8 text/);
  assert.ok(starterFilesFromTar(tarOf([json, ["r/.github/workflows/ci.yml", "x"], ["r/skills/night/SKILL.md", "a"]]), "").files, "a dot folder of the repository's, outside the starter's own places, is passed over as before");
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push([url, init.redirect]);
    return new Response(gzipSync(tar), { status: 200 });
  };
  const gh = await d.actions({ fetchFn }).preview("starter-apply", { ...body, source: `github:acme/starters@${"a".repeat(40)}:ops/tiny` }, PERSON);
  assert.ok(gh.payload, gh.refusal);
  assert.deepEqual(seen, [[`https://codeload.github.com/acme/starters/tar.gz/${"a".repeat(40)}`, "error"]]);
  const big = await d.actions({ fetchFn: async () => new Response("x", { status: 200, headers: { "content-length": String(6 * 1024 * 1024) } }) }).preview("starter-apply", { ...body, source: `github:acme/starters@${"a".repeat(40)}` }, PERSON);
  assert.match(big.refusal, /larger than/);
  const missing = await d.actions({ fetchFn: async () => new Response("", { status: 404 }) }).preview("starter-apply", { ...body, source: `github:acme/starters@${"a".repeat(40)}` }, PERSON);
  assert.match(missing.refusal, /no public repository at that commit/);
});

test("#1226's read: undoing one of two starters that share a project keeps the project and its cap for the other; its Undo applies it alone; a ledger is whole while applying", async () => {
  const d = deployment();
  const a = d.actions();
  await confirm(a, "starter-apply", { starters: [{ name: "docs" }, { name: "founder-weekly" }], folder: d.work });
  const ledgers = Object.fromEntries(["docs", "founder-weekly"].map((n) => [n, d.read(join(d.deploy, "starters", n, "applied.json"))]));
  assert.deepEqual([ledgers.docs.projectId, ledgers["founder-weekly"].projectId], ["docs", "docs"], "every sibling names the project they share");
  assert.deepEqual(ledgers["founder-weekly"].body.starters.map((x) => x.name), ["founder-weekly"], "its own slice of the Confirm");
  // Undo docs, the one that made the project: founder-weekly still runs under its project and cap.
  const { out } = await confirm(a, "starter-undo", { names: ["docs"] });
  assert.match(out.summary.join(" "), /Kept: .*the project docs and its day cap, which founder-weekly still runs under/);
  assert.deepEqual(d.read(d.paths.scopedLimitsPath).limits, [{ scope: "project:docs", dayUsd: "6" }]);
  assert.deepEqual(d.read(d.paths.projectsFile).projects.map((x) => x.id), ["docs"]);
  // The Undo of that undo applies docs alone.
  assert.deepEqual(out.plan.inverseBody.starters.map((x) => x.name), ["docs"]);
  // A triggers write that throws (its writer's contract on a filesystem failure) takes back what the apply wrote.
  const e = deployment();
  const throwing = { ...fs, renameSync: (from, to) => { if (String(to).endsWith("triggers.json")) throw Object.assign(new Error("no space"), { code: "ENOSPC" }); return fs.renameSync(from, to); } };
  const b = e.actions({ fs: throwing });
  const pre = await b.preview("starter-apply", { starters: [{ name: "founder-weekly" }], folder: e.work }, PERSON);
  const res = await b.apply(pre, PERSON);
  assert.match(res.invalid ?? "", /triggers.json: it could not be written \(ENOSPC\)/);
  assert.equal(fs.existsSync(join(e.deploy, "starters", "founder-weekly")), false, "its folder taken back");
  assert.equal(fs.existsSync(e.paths.projectsFile) && e.read(e.paths.projectsFile).projects.length > 0, false, "and its project");
});

test("an Undo whose folder is emptied and then not removed, as from Node 23, keeps the ledger; the second one finishes and names no cap as kept that is gone (#1543)", async () => {
  const d = deployment();
  let stuck = true;
  const emptied = { ...fs, rmSync: (path, opts) => {
    if (!stuck || !String(path).endsWith(join("starters", "founder-weekly"))) return fs.rmSync(path, opts);
    for (const file of fs.readdirSync(path)) fs.rmSync(join(path, file), { recursive: true, force: true });
    throw Object.assign(new Error("denied"), { code: "EACCES" });
  } };
  const a = d.actions({ fs: emptied });
  await confirm(a, "starter-apply", { starters: [{ name: "founder-weekly" }], folder: d.work });
  assert.equal(d.read(d.paths.scopedLimitsPath).limits.length, 1, "it added a cap, or this proves nothing of one");
  const half = await a.apply(await a.preview("starter-undo", { names: ["founder-weekly"] }, PERSON), PERSON);
  assert.deepEqual(half, { invalid: "The triggers were removed, but starters/founder-weekly/ (EACCES) could not be changed; Undo again finishes it.", partial: true });
  assert.equal(d.read(join(d.deploy, "starters", "founder-weekly", "applied.json")).state, "partial");
  assert.deepEqual(d.read(d.paths.scopedLimitsPath).limits, []);
  stuck = false;
  const again = await a.preview("starter-undo", { names: ["founder-weekly"] }, PERSON);
  assert.ok(again.payload, again.refusal);
  assert.ok(!again.summary.some((l) => l.startsWith("Kept:")), again.summary.join(" | "));
  assert.deepEqual(await a.apply(again, PERSON), { ok: true, undone: ["founder-weekly"] });
  assert.equal(fs.existsSync(join(d.deploy, "starters", "founder-weekly")), false);
});

test("the ledger's digests are stable over key order", () => {
  assert.equal(starterEntryDigestOf({ a: 1, b: [1, { c: 2, d: 3 }] }), starterEntryDigestOf({ b: [1, { d: 3, c: 2 }], a: 1 }));
});

/** A ustar archive of `[name, text, type?]`. */
function tarOf(entries) {
  const blocks = [];
  for (const [name, text, type = "0"] of entries) {
    const body = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(name.slice(0, 100), 0);
    header.write("0000644\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("00000000000\0", 136);
    header.write("        ", 148);
    header.write(type, 156);
    header.write("ustar\0", 257);
    header.write("00", 263);
    let sum = 0;
    for (const b of header) sum += b;
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

test("a starter named as one of the console's own pages makes no project of that name, and no project write adds one (#1285)", async () => {
  for (const name of ["timeline", "lists"]) {
    const d = deployment();
    const src = join(d.dir, name);
    const doc = { version: 1, name, label: "Tiny", summary: "One schedule.", typicalDayUsd: "0.1", cap: { dayUsd: "1" }, roles: ["cheap"], where: ["folder"], parts: [{ key: "night", where: "folder", trigger: { on: { type: "cron", pattern: "0 3 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "night", task: "A night pass.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.1" } } }] };
    fs.mkdirSync(join(src, "skills", "night"), { recursive: true });
    fs.writeFileSync(join(src, "starter.json"), JSON.stringify(doc));
    fs.writeFileSync(join(src, "skills", "night", "SKILL.md"), "---\nname: night\ndescription: a night pass over the folder for the test\n---\n");
    const out = await d.actions().preview("starter-apply", { starters: [{ name }], source: `folder:${src}`, folder: d.work }, PERSON);
    assert.equal(out.payload, undefined, name);
    assert.match(out.refusal, new RegExp(`^Tiny would make a project named ${name}, which is (the address of|kept for) the Projects section's`), name);
    assert.equal(fs.existsSync(d.paths.projectsFile), false, `${name}: nothing written`);
  }
  // The writer every project change goes through refuses an id it would add, and keeps one the file names already.
  const d = deployment({ projects: [{ id: "timeline", members: ["/srv/a"] }] });
  const add = planProjectsWrite({ projectsPath: d.paths.projectsFile, mutate: (list) => [...list, { id: "lists", name: null, members: ["/srv/b"] }] });
  assert.equal(add.invalid, "lists is the address of the Projects section's Lists tab (/projects/lists); give the project another id");
  const edit = planProjectsWrite({ projectsPath: d.paths.projectsFile, mutate: (list) => list.map((p) => ({ ...p, name: "Kept" })) });
  assert.equal(edit.invalid, undefined, "an edit of a project already named so applies");
});

/** A digest as `sha256sum` would print it for these files, piped to `sha256sum` again (docs/starters.md). */
const byHand = (files) => `sha256:${createHash("sha256").update([...files].sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => `${createHash("sha256").update(f.text).digest("hex")}  ${f.path}\n`).join("")).digest("hex")}`;

test("every apply writes a version 2 ledger: each file and one digest over them, the release or the commit, and each entry as written with its part (#1324)", async () => {
  const d = deployment();
  const a = d.actions({ release: "5.7.9" });
  await confirm(a, "starter-apply", { starters: [{ name: "dev-team" }], forge: "github", repo: "acme/web", folder: d.work });
  const ledger = d.read(join(d.deploy, "starters", "dev-team", "applied.json"));
  const builtin = builtinStarters().find((s) => s.name === "dev-team");
  assert.equal(ledger.version, 2);
  assert.equal(ledger.release, "5.7.9");
  assert.equal(ledger.commit, undefined);
  assert.deepEqual(ledger.files, builtin.files.map((f) => ({ path: f.path, sha256: createHash("sha256").update(f.text).digest("hex") })).sort((x, y) => (x.path < y.path ? -1 : 1)));
  assert.equal(ledger.filesDigest, byHand(builtin.files));
  const file = d.read(d.paths.triggersPath);
  assert.deepEqual(ledger.entries.triggers.map((e) => e.entry), file.triggers, "each trigger as it was written");
  assert.deepEqual(ledger.entries.triggers.map((e) => e.part), builtin.doc.parts.map((p) => p.key).filter((k) => file.triggers.some((t) => t.run.flow === builtin.doc.parts.find((p) => p.key === k).trigger.run.flow)), "with the part each came from, in order");
  assert.deepEqual(ledger.entries.residents, { "dev-team-triage": { desk: "triage", entry: file.residents["dev-team-triage"] } });
  // Version 1's fields stay, so an older console's Undo reads this ledger as it read its own.
  assert.deepEqual(ledger.triggers, file.triggers.map(starterEntryDigestOf));
  assert.equal(ledger.residents["dev-team-triage"], starterEntryDigestOf(file.residents["dev-team-triage"]));
  assert.deepEqual(Object.keys(ledger).slice(0, 7), ["version", "name", "state", "at", "source", "body", "projectId"]);
});

test("the 5.6.0 copy of dev-light has the digest a person computes by hand with sha256sum (#1324)", () => {
  const dir = join(FIXTURE_560, "starters", "dev-light");
  const files = ["README.md", "skills/answer/SKILL.md", "skills/fix/SKILL.md", "skills/tidy/SKILL.md", "starter.json"].map((path) => ({ path, text: fs.readFileSync(join(dir, path), "utf8") }));
  // `find . -type f ! -name applied.json | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum | sha256sum` in that folder.
  assert.equal(starterFilesDigestOf(files), "sha256:223d024c6f3b796bce6a8a0343a1b61f3527e7d1f4608064b097fd4b353fb0ee");
  assert.equal(starterFilesDigestOf(files), byHand(files));
  assert.equal(starterFilesDigestOf([...files].reverse()), starterFilesDigestOf(files), "in path order, whatever order they were read in");
});

test("an outside starter's ledger names its commit, and a folder's names neither a release nor a commit (#1324)", async () => {
  const d = deployment();
  const src = join(d.dir, "tiny");
  const tiny = { version: 1, name: "tiny", label: "Tiny", summary: "One schedule.", typicalDayUsd: "0.1", cap: { dayUsd: "1" }, roles: ["cheap"], where: ["folder"], parts: [{ key: "night", where: "folder", trigger: { on: { type: "cron", pattern: "0 3 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "night", task: "A night pass.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.1" } } }] };
  const skill = "---\nname: night\ndescription: a night pass over the folder for the test\n---\n";
  fs.mkdirSync(join(src, "skills", "night"), { recursive: true });
  fs.writeFileSync(join(src, "starter.json"), JSON.stringify(tiny));
  fs.writeFileSync(join(src, "skills", "night", "SKILL.md"), skill);
  await confirm(d.actions({ release: "5.7.9" }), "starter-apply", { starters: [{ name: "tiny" }], source: `folder:${src}`, folder: d.work });
  const folder = d.read(join(d.deploy, "starters", "tiny", "applied.json"));
  assert.deepEqual([folder.version, folder.release, folder.commit, folder.source], [2, undefined, undefined, `folder:${src}`]);
  assert.equal(folder.filesDigest, byHand([{ path: "starter.json", text: JSON.stringify(tiny) }, { path: "skills/night/SKILL.md", text: skill }]));
  assert.deepEqual(folder.entries.triggers.map((e) => [e.part, e.entry.on.id]), [["night", "tiny_night"]]);
  const e = deployment();
  const sha = "b".repeat(40);
  const tar = tarOf([["r/starter.json", JSON.stringify(tiny)], ["r/skills/night/SKILL.md", skill]]);
  await confirm(e.actions({ release: "5.7.9", fetchFn: async () => new Response(gzipSync(tar), { status: 200 }) }), "starter-apply", { starters: [{ name: "tiny" }], source: `github:acme/starters@${sha}`, folder: e.work });
  const repo = e.read(join(e.deploy, "starters", "tiny", "applied.json"));
  assert.deepEqual([repo.release, repo.commit, repo.filesDigest], [undefined, sha, folder.filesDigest], "the same files read from a commit have the same digest");
});

/** The deployment 5.6.0 left after applying dev-light on acme/api and its clone /srv/pi/web, at /srv/pi, kept under a test folder. */
const FIXTURE_560 = new URL("./fixtures/starters/ledger-5.6.0/", import.meta.url).pathname;
function deployment560() {
  const dir = tempDir("starter-560-");
  fs.cpSync(FIXTURE_560, join(dir, "deploy"), { recursive: true });
  fs.mkdirSync(join(dir, "web", ".git"), { recursive: true });
  const rooted = rootedFs(dir);
  const paths = { triggersPath: "/srv/pi/deploy/triggers.json", projectsFile: "/srv/pi/deploy/projects.json", scopedLimitsPath: "/srv/pi/deploy/scoped-limits.json" };
  const actions = (over = {}) => createStarterActions({ paths, fs: rooted, now: () => T0, readHosts: async () => ({ hosts: [] }), workerName: "mini1", release: "5.7.9", ...over });
  return { dir, paths, actions, at: (p) => join(dir, p.replace(/^\/srv\/pi\//, "")), read: (p) => JSON.parse(rooted.readFileSync(p, "utf8")) };
}

test("a version 1 ledger, as 5.6.0 wrote it, still undoes as before: what is as it was written goes, and a changed entry stays (#1324)", async () => {
  const d = deployment560();
  const a = d.actions();
  const ledger = d.read("/srv/pi/deploy/starters/dev-light/applied.json");
  assert.equal(ledger.version, 1, "the fixture is the ledger 5.6.0 wrote");
  assert.equal(ledger.files, undefined);
  assert.deepEqual(a.listApplied().map((x) => [x.name, x.state, x.source]), [["dev-light", "applied", "builtin"]]);
  const { out, res } = await confirm(a, "starter-undo", { names: ["dev-light"] });
  assert.match(out.summary.join(" "), /Removes 3 triggers, the project dev-light and its day cap, and starters\/dev-light\./);
  assert.deepEqual(out.plan.inverseBody, ledger.body, "and its Undo applies it again with the answers 5.6.0 kept");
  assert.deepEqual(res, { ok: true, undone: ["dev-light"] });
  assert.deepEqual(d.read(d.paths.triggersPath).triggers, []);
  assert.deepEqual(d.read(d.paths.projectsFile).projects, []);
  assert.deepEqual(d.read(d.paths.scopedLimitsPath).limits, []);
  assert.equal(fs.existsSync(d.at("/srv/pi/deploy/starters/dev-light")), false);

  const e = deployment560();
  const changed = e.read(e.paths.triggersPath);
  changed.triggers[1].run.maxCostUsd = "0.5";
  fs.writeFileSync(e.at(e.paths.triggersPath), `${JSON.stringify(changed, null, 2)}\n`);
  const kept = await confirm(e.actions(), "starter-undo", { names: ["dev-light"] });
  assert.match(kept.out.summary.join(" "), /Removes 2 triggers.*Kept: trigger 2 \(changed since dev-light added it\); starters\/dev-light\/, which a kept entry still uses/);
  assert.deepEqual(e.read(e.paths.triggersPath).triggers.map((t) => t.run.flow), ["answer"]);
  assert.ok(fs.existsSync(e.at("/srv/pi/deploy/starters/dev-light/skills/answer/SKILL.md")));
});

test("an outside starter's preview names the digest of what it read, a source that pins another is refused with nothing written, and a branch or a tag never reads (#1324)", async () => {
  assert.deepEqual(parseStarterSource(`github:acme/starters@${"a".repeat(40)}:ops/tiny#sha256:${"9".repeat(64)}`), { kind: "github", owner: "acme", repo: "starters", sha: "a".repeat(40), subpath: "ops/tiny", digest: `sha256:${"9".repeat(64)}` });
  assert.deepEqual(parseStarterSource(`folder:/srv/tiny#sha256:${"9".repeat(64)}`), { kind: "folder", path: "/srv/tiny", digest: `sha256:${"9".repeat(64)}` });
  assert.equal(parseStarterSource("github:acme/starters@main").refused, "main is not a commit: name all 40 characters of one, so what you read is what runs. A branch or a tag is never taken.");
  assert.match(parseStarterSource("github:acme/starters@v1.2.0:ops").refused, /^v1\.2\.0 is not a commit/);
  assert.match(parseStarterSource(`github:acme/starters@${"a".repeat(12)}`).refused, /is not a commit: name all 40 characters/, "a short sha is not one either");
  assert.ok(parseStarterSource(`github:acme/starters@${"a".repeat(40)}#sha256:abc`).refused, "a pin is the whole digest");
  const d = deployment();
  const tiny = { version: 1, name: "tiny", label: "Tiny", summary: "One schedule.", typicalDayUsd: "0.1", cap: { dayUsd: "1" }, roles: ["cheap"], where: ["folder"], parts: [{ key: "night", where: "folder", trigger: { on: { type: "cron", pattern: "0 3 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "night", task: "A night pass.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.1" } } }] };
  const files = [{ path: "starter.json", text: JSON.stringify(tiny) }, { path: "skills/night/SKILL.md", text: "---\nname: night\ndescription: a night pass over the folder for the test\n---\n" }];
  const digest = byHand(files);
  const fetchFn = async () => new Response(gzipSync(tarOf(files.map((f) => [`r/${f.path}`, f.text]))), { status: 200 });
  const sha = "c".repeat(40);
  const body = (source) => ({ starters: [{ name: "tiny" }], source, folder: d.work });
  const out = await d.actions({ fetchFn }).preview("starter-apply", body(`github:acme/starters@${sha}`), PERSON);
  assert.ok(out.payload, out.refusal);
  assert.ok(out.summary.includes(`Its digest: ${digest}, over 2 files. Give it to a second reader: the same digest means the same files, and github:acme/starters@${sha}#${digest} holds a later read to it.`));
  const held = await d.actions({ fetchFn }).preview("starter-apply", body(`github:acme/starters@${sha}#${digest}`), PERSON);
  assert.ok(held.summary.some((l) => l.endsWith("and this one is the digest the source names.")));
  const other = `sha256:${"7".repeat(64)}`;
  const refused = await d.actions({ fetchFn }).preview("starter-apply", body(`github:acme/starters@${sha}#${other}`), PERSON);
  assert.equal(refused.refusal, `The starter from github:acme/starters@${sha} was refused: the files read are ${digest.slice(0, 19)}…, and the source names sha256:777777777777…. Nothing was written.`);
  assert.equal(refused.status, 409);
  assert.equal(fs.existsSync(join(d.deploy, "starters")), false, "nothing was written");
  // Applied with its pin, the ledger keeps the source as typed; a newer commit of it is typed, and a branch is refused there too.
  await d.actions({ fetchFn }).apply(held, PERSON);
  assert.equal(d.read(join(d.deploy, "starters", "tiny", "applied.json")).source, `github:acme/starters@${sha}#${digest}`);
  assert.match((await d.actions({ fetchFn }).preview("starter-upgrade", { name: "tiny" }, PERSON)).refusal, /Type the new commit of tiny/);
  assert.match((await d.actions({ fetchFn }).preview("starter-upgrade", { name: "tiny", source: "github:acme/starters@main" }, PERSON)).refusal, /main is not a commit/);
  assert.match((await d.actions({ fetchFn }).preview("starter-upgrade", { name: "tiny", source: `github:acme/other@${"d".repeat(40)}` }, PERSON)).refusal, /its upgrade is a commit of that repository and folder/);
  assert.match((await d.actions({ fetchFn }).preview("starter-upgrade", { name: "tiny", source: `github:acme/starters@${"d".repeat(40)}#${other}` }, PERSON)).refusal, /the files read are .*and the source names sha256:777777777777…\. Nothing was written\./);
  const same = await d.actions({ fetchFn }).preview("starter-upgrade", { name: "tiny", source: `github:acme/starters@${"d".repeat(40)}` }, PERSON);
  assert.match(same.unchanged, /up to date with dddddd/, "the same files at a newer commit change nothing");
  assert.equal((await d.actions({ fetchFn }).preview("starter-upgrade", { name: "tiny", source: `github:acme/starters@${"d".repeat(40)}` }, { ...PERSON, asked: { chat: "c1" } })).status, 403, "an outside starter's upgrade is a person's");
});
