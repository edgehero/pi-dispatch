import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { tempDir } from "./helpers/temp-dir.mjs";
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
  assert.match(out.summary.join(" "), /Add the starter Dev team.*6 triggers and the desk dev-team-triage, in project dev-team with a day cap of \$30/);
  assert.deepEqual(out.diffs.map((x) => x.file), ["triggers.json (added entries)", "projects.json", "scoped-limits.json (rows)", "starters/ (new files)"]);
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

test("an outside starter is a person's: a folder is read with its guards, a repository at one commit through a bounded fetch, and the fleet chat proposes neither (#1193)", async () => {
  assert.match(starterProposalRefusal({ source: "github:a/b@" + "0".repeat(40) }), /yours to add/);
  assert.equal(starterProposalRefusal({}), null);
  assert.deepEqual(parseStarterSource(`github:acme/starters@${"a".repeat(40)}:ops/tiny`), { kind: "github", owner: "acme", repo: "starters", sha: "a".repeat(40), subpath: "ops/tiny" });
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
  assert.ok(out.diffs.some((x) => x.file === "starters/ (every file, from outside this release)" && x.after.includes("a night pass over the folder")));

  // The same starter in a repository archive, as codeload serves it: a pax global header, a root folder, a subfolder.
  const tar = tarOf([["pax_global_header", "52 comment=" + "a".repeat(40) + "\n", "g"], ["starters-aaa/", "", "5"], ["starters-aaa/LICENSE", "MIT"], ["starters-aaa/ops/tiny/starter.json", JSON.stringify(tiny)], ["starters-aaa/ops/tiny/skills/night/SKILL.md", "---\nname: night\ndescription: a night pass over the folder for the test\n---\n"]]);
  assert.deepEqual(starterFilesFromTar(tar, "ops/tiny").files.map((f) => f.path), ["skills/night/SKILL.md", "starter.json"]);
  assert.match(starterFilesFromTar(tarOf([["r/ops/tiny/starter.json", "{}"], ["r/ops/tiny/skills/x/link", "", "2"]]), "ops/tiny").refused, /link/);
  assert.match(starterFilesFromTar(tarOf([["r/../../etc/passwd", "x"]]), "").refused, /outside itself/);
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
