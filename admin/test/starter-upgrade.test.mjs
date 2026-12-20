import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { rootedFs } from "./helpers/rooted-fs.mjs";
import { BUILTIN_STARTERS_DIR, readStarterFolder, starterFilesDigestOf, starterFromFiles } from "@edgehero/pi-dispatch/starter-format";
import { createStarterActions, starterEntryDigestOf } from "../src/starter-apply.mjs";
import { APPLIED_STARTER_STATES, appliedStateOf, limitRowAsWritten, planStarterChange } from "../src/starter-upgrade.mjs";

// Issue #1324: an applied starter's upgrade, its roll back, and its state. Every clock is injected.
const DIGEST = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
const ROLES = { default: { strong: { model: "anthropic/claude-sonnet-5-5" }, cheap: { candidates: ["openrouter/qwen/qwen3-coder", "ollama/qwen3:8b"] } } };
const T0 = Date.parse("2026-12-05T10:00:00Z");
const PERSON = { surface: "console", role: "operator" };

/** dev-light as this release ships it, and as a later release might: fix costs more, tidy goes, ci-note comes, review is offered. */
const shipped = () => readStarterFolder(join(BUILTIN_STARTERS_DIR, "dev-light")).files;
function later() {
  const files = shipped().filter((f) => !f.path.startsWith("skills/tidy/")).map((f) => ({ ...f }));
  const doc = JSON.parse(files.find((f) => f.path === "starter.json").text);
  doc.parts = doc.parts.filter((p) => p.key !== "tidy").map((p) => (p.key === "fix" ? { ...p, trigger: { ...p.trigger, run: { ...p.trigger.run, maxCostUsd: "4" } } } : p));
  doc.parts.push({ key: "ci-note", where: "folder", trigger: { on: { type: "cron", pattern: "0 7 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "ci-note", task: "Sort yesterday's CI failures.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.5" } } });
  doc.parts.push({ key: "review", where: "repo", optional: true, trigger: { on: { type: "label", any: ["pi:review"] }, run: { kind: "{{forge}}", flow: "review", skillsDir: "{{skillsDir}}", model: "role:strong", maxCostUsd: "2" } } });
  doc.egressNeeds = [...(doc.egressNeeds ?? []), "registry.npmjs.org"];
  files.find((f) => f.path === "starter.json").text = `${JSON.stringify(doc, null, 2)}\n`;
  files.find((f) => f.path === "skills/fix/SKILL.md").text = files.find((f) => f.path === "skills/fix/SKILL.md").text.replace(/300/g, "200");
  files.push({ path: "skills/ci-note/SKILL.md", text: "---\nname: ci-note\ndescription: sort yesterday's CI failures into one note\n---\n" });
  files.push({ path: "skills/review/SKILL.md", text: "---\nname: review\ndescription: a first review of a new pull request\n---\n" });
  const got = starterFromFiles(files);
  assert.ok(got.doc, got.refused);
  return { name: "dev-light", doc: got.doc, files: got.files };
}

function deployment({ builtins = null, release = "5.7.9", fsOver = null } = {}) {
  const dir = tempDir("starter-upgrade-");
  const deploy = join(dir, "deploy");
  const work = join(dir, "web");
  fs.mkdirSync(deploy);
  fs.mkdirSync(join(work, ".git"), { recursive: true });
  const paths = { triggersPath: join(deploy, "triggers.json"), projectsFile: join(deploy, "projects.json"), scopedLimitsPath: join(deploy, "scoped-limits.json") };
  fs.writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 17, modelRoles: ROLES, triggers: [] }, null, 2)}\n`);
  const actions = (over = {}) => createStarterActions({ paths, fs: fsOver ?? fs, now: () => T0, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [DIGEST] }] }), workerName: "mini1", release, ...(builtins ? { builtins } : {}), ...over });
  const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
  const write = (p, doc) => fs.writeFileSync(p, `${JSON.stringify(doc, null, 2)}\n`);
  const at = (...p) => join(deploy, "starters", "dev-light", ...p);
  return { dir, deploy, work, paths, actions, read, write, at };
}
const confirm = async (a, op, body, ctx = PERSON) => {
  const out = await a.preview(op, body, ctx);
  assert.ok(out.payload, out.refusal ?? out.unchanged);
  return { out, res: await a.apply(out, PERSON) };
};
const view = (a) => a.appliedView("dev-light");

test("an applied starter's state: up to date, a newer copy with what differs, edited here, and differs on a machine that published another digest (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  assert.deepEqual((await view(d.actions())).states, ["current"]);
  const newer = await view(d.actions({ builtins: () => [later()], release: "5.8.0" }));
  assert.deepEqual(newer.states, ["newer"]);
  assert.deepEqual(newer.newer, { release: "5.8.0", files: 5, parts: 4 }, "README is the same; starter.json, fix, tidy, ci-note and review differ; fix, tidy, ci-note and review are the parts");
  fs.appendFileSync(d.at("skills", "answer", "SKILL.md"), "\nKeep it under 200 words.\n");
  const t = d.read(d.paths.triggersPath);
  t.triggers[1].run.maxCostUsd = "0.5";
  d.write(d.paths.triggersPath, t);
  const both = await view(d.actions({ builtins: () => [later()], release: "5.8.0" }));
  assert.deepEqual(both.states, ["newer", "edited"]);
  assert.deepEqual(both.edited, ["skills/answer/SKILL.md", "the part comment"]);
  const here = starterFilesDigestOf(readStarterFolder(d.at(), { applied: true }).files);
  const hosts = [
    { name: "build3", state: "current", starters: [{ name: "dev-light", filesDigest: `sha256:${"0".repeat(64)}` }] },
    { name: "mini2", state: "current", starters: [{ name: "dev-light", filesDigest: here }] },
    { name: "old1", state: "old", starters: [{ name: "dev-light", filesDigest: `sha256:${"1".repeat(64)}` }] },
    { name: "pre", state: "current" },
    { name: "nocopy", state: "current", starters: [] },
  ];
  const differs = await d.actions({ builtins: () => [later()], release: "5.8.0" }).appliedView("dev-light", { hosts });
  assert.deepEqual([differs.states, differs.differsOn], [["differs", "newer", "edited"], ["build3"]], "an old record, one that says nothing and one with no copy are not named");
  assert.deepEqual(APPLIED_STARTER_STATES, ["differs", "newer", "edited", "current", "unknown"]);
});

test("an upgrade replaces what is as written, keeps a file and a part a person changed with the new version beside them, adds a required part, offers an optional one, removes a dropped one, and says each widening (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  fs.appendFileSync(d.at("skills", "answer", "SKILL.md"), "\nKeep it under 200 words.\n");
  const t = d.read(d.paths.triggersPath);
  t.triggers[1].run.maxCostUsd = "0.5";
  d.write(d.paths.triggersPath, t);
  const before = fs.readFileSync(d.paths.triggersPath, "utf8");
  const a = d.actions({ builtins: () => [later()], release: "5.8.0" });
  const out = await a.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.ok(out.payload, out.refusal);
  assert.equal(fs.readFileSync(d.paths.triggersPath, "utf8"), before, "a preview writes nothing");
  const files = Object.fromEntries(out.plan.view.files.map((f) => [f.path, f.why ? `${f.act}:${f.why}` : f.act]));
  assert.deepEqual(files, { "skills/answer/SKILL.md": "keep:edited", "skills/ci-note/SKILL.md": "add", "skills/fix/SKILL.md": "replace", "skills/review/SKILL.md": "add", "skills/tidy/SKILL.md": "remove", "starter.json": "replace" });
  const parts = Object.fromEntries(out.plan.view.parts.map((p) => [p.key, p.why ? `${p.act}:${p.why}` : p.act]));
  assert.deepEqual(parts, { fix: "replace", comment: "keep:changed", "ci-note": "add", tidy: "remove", review: "offer:it is optional, and you did not choose it" });
  assert.deepEqual(out.widenings, ["A higher cap: fix may cost up to $4.00 a run, was $3.00", "A new schedule: ci-note, 0 7 * * * UTC, up to $0.50 a run", "A new host: registry.npmjs.org. Allow it under Network, or the parts that need it say they could not reach it"]);
  assert.deepEqual(out.summary.slice(0, 3), ["Upgrade Light dev help to 5.8.0", "Replaces 2 files, adds 2, removes 1; keeps skills/answer/SKILL.md, which you edited", "Replaces fix, adds ci-note, removes tidy; keeps comment, which you changed"]);
  assert.match(out.summary.join(" "), /Offers review, which 5.8.0 adds as optional/);
  assert.match(out.summary.join(" "), /Uses the answers you gave when you applied it: GitHub, acme\/api, the folder .*web\. It runs in project dev-light, whose day cap stays as it is/);
  const comment = out.plan.view.parts.find((x) => x.key === "comment");
  assert.deepEqual([comment.before.run.maxCostUsd, comment.after.run.maxCostUsd], ["0.5", "1"], "the new version beside the person's");
  assert.deepEqual(out.diffs.map((x) => x.file), ["triggers.json"], "a built-in starter's files and parts are on the card that asked; its bar holds the file it writes");
  assert.equal(out.plan.inverseBody.name, "dev-light");

  const res = await a.apply(out, PERSON);
  assert.deepEqual(res, { ok: true, upgraded: "dev-light" });
  const after = d.read(d.paths.triggersPath);
  assert.deepEqual(after.triggers.map((x) => [x.run.flow, x.run.maxCostUsd]), [["fix", "4"], ["answer", "0.5"], ["ci-note", "0.5"]]);
  assert.match(fs.readFileSync(d.at("skills", "answer", "SKILL.md"), "utf8"), /under 200 words/, "the edit is kept");
  assert.equal(fs.existsSync(d.at("skills", "tidy")), false, "a dropped skill goes with its folder");
  assert.ok(fs.existsSync(d.at("skills", "review", "SKILL.md")), "every file of a starter, whatever part is left out");
  const ledger = d.read(d.at("applied.json"));
  assert.deepEqual([ledger.version, ledger.state, ledger.release], [2, "applied", "5.8.0"]);
  assert.equal(ledger.filesDigest, starterFilesDigestOf(later().files));
  assert.deepEqual(ledger.entries.triggers.map((e) => e.part), ["fix", "comment", "ci-note"]);
  assert.ok(!ledger.triggers.includes(starterEntryDigestOf(after.triggers[1])), "the kept part is not as written, so Undo keeps it");
  assert.ok(fs.existsSync(d.at(".previous", "skills", "tidy", "SKILL.md")));
  assert.equal(d.read(d.at(".previous", "applied.json")).release, "5.7.9");
  assert.equal(fs.existsSync(d.at(".previous.next")), false);
  assert.deepEqual((await a.appliedView("dev-light")).states, ["edited"], "up to date with 5.8.0 but for what the person changed");
});

test("Roll back puts back what the last upgrade replaced in one Confirm, keeps what a person changed, and goes one step only (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  const t = d.read(d.paths.triggersPath);
  t.triggers[1].run.maxCostUsd = "0.5";
  d.write(d.paths.triggersPath, t);
  const a = d.actions({ builtins: () => [later()], release: "5.8.0" });
  assert.match((await a.preview("starter-rollback", { name: "dev-light" }, PERSON)).refusal, /Nothing of dev-light is kept to go back to/, "never upgraded: nothing is kept yet");
  await confirm(a, "starter-upgrade", { name: "dev-light" });
  const out = await a.preview("starter-rollback", { name: "dev-light" }, PERSON);
  assert.ok(out.payload, out.refusal);
  assert.deepEqual(out.summary, ["Roll back Light dev help to 5.7.9", "Puts back 3 files, and removes the 2 files the upgrade added, from starters/dev-light/.previous", "Puts back fix and tidy; removes ci-note", "Leaves comment as it is: the upgrade kept your change", "Audited as starter-rollback"]);
  assert.deepEqual(await a.apply(out, PERSON), { ok: true, rolledBack: "dev-light" });
  const back = d.read(d.paths.triggersPath);
  assert.deepEqual(back.triggers.map((x) => [x.run.flow, x.run.maxCostUsd]).sort(), [["answer", "0.5"], ["fix", "3"], ["tidy", "0.5"]]);
  assert.equal(starterFilesDigestOf(readStarterFolder(d.at(), { applied: true }).files), starterFilesDigestOf(shipped()));
  const ledger = d.read(d.at("applied.json"));
  assert.deepEqual([ledger.version, ledger.release, ledger.filesDigest], [2, "5.7.9", starterFilesDigestOf(shipped())]);
  assert.equal(fs.existsSync(d.at(".previous")), false, "one step only");
  assert.match((await a.preview("starter-rollback", { name: "dev-light" }, PERSON)).refusal, /Nothing of dev-light is kept/);
  // Undo still takes back what is as written, and keeps the part the person changed.
  const undo = await a.preview("starter-undo", { names: ["dev-light"] }, PERSON);
  assert.match(undo.summary.join(" "), /Removes 2 triggers.*Kept: trigger \d \(changed since dev-light added it\)/);
});

test("replace my edit replaces that file; a part a person removed is not added again; an offered part is added when ticked (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  fs.appendFileSync(d.at("skills", "fix", "SKILL.md"), "\nMy own rule.\n");
  const t = d.read(d.paths.triggersPath);
  t.triggers = t.triggers.filter((x) => x.run.flow !== "answer");
  d.write(d.paths.triggersPath, t);
  const a = d.actions({ builtins: () => [later()], release: "5.8.0" });
  const kept = await a.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.equal(kept.plan.view.files.find((f) => f.path === "skills/fix/SKILL.md").act, "keep");
  assert.equal(kept.plan.view.parts.find((p) => p.key === "comment").why, "removed", "the person removed comment: it stays removed");
  const out = await a.preview("starter-upgrade", { name: "dev-light", replace: ["skills/fix/SKILL.md"], include: ["review"] }, PERSON);
  assert.deepEqual(out.plan.view.files.find((f) => f.path === "skills/fix/SKILL.md").act, "replace");
  assert.equal(out.plan.view.parts.find((p) => p.key === "review").act, "add");
  await a.apply(out, PERSON);
  const after = d.read(d.paths.triggersPath);
  assert.deepEqual(after.triggers.map((x) => x.run.flow).sort(), ["ci-note", "fix", "review"]);
  assert.doesNotMatch(fs.readFileSync(d.at("skills", "fix", "SKILL.md"), "utf8"), /My own rule/);
  assert.deepEqual(d.read(d.at("applied.json")).body.starters[0].include, ["review"], "the next upgrade keeps the part chosen now");
});

test("the Confirm re-checks the folder and the files it read, and a refused triggers write puts the files back (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  const a = d.actions({ builtins: () => [later()], release: "5.8.0" });
  const stale = await a.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  fs.appendFileSync(d.at("README.md"), "\nedited after the preview\n");
  assert.match((await a.apply(stale, PERSON)).invalid, /changed after the preview: preview it again\. Nothing was written/);
  const fresh = await a.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  fs.appendFileSync(d.paths.triggersPath, "\n");
  const res = await a.apply(fresh, PERSON);
  assert.match(res.invalid, /^triggers\.json: .*The files and the day cap were put back; nothing was changed\./);
  assert.equal(starterFilesDigestOf(readStarterFolder(d.at(), { applied: true }).files), starterFilesDigestOf([...shipped().filter((f) => f.path !== "README.md"), { path: "README.md", text: `${shipped().find((f) => f.path === "README.md").text}\nedited after the preview\n` }]));
  assert.equal(d.read(d.at("applied.json")).release, "5.7.9");
  assert.equal(fs.existsSync(d.at(".previous.next")), false);
  assert.equal(fs.existsSync(d.at(".previous")), false);
});

test("a version 1 ledger as 5.6.0 wrote it is Not known, and its upgrade records it as version 2 in one Confirm (#1324)", async () => {
  const dir = tempDir("starter-upgrade-560-");
  fs.cpSync(new URL("./fixtures/starters/ledger-5.6.0/", import.meta.url).pathname, join(dir, "deploy"), { recursive: true });
  fs.mkdirSync(join(dir, "web", ".git"), { recursive: true });
  const rooted = rootedFs(dir);
  const paths = { triggersPath: "/srv/pi/deploy/triggers.json", projectsFile: "/srv/pi/deploy/projects.json", scopedLimitsPath: "/srv/pi/deploy/scoped-limits.json" };
  const a = createStarterActions({ paths, fs: rooted, now: () => T0, readHosts: async () => ({ hosts: [] }), workerName: "mini1", release: "5.7.9" });
  const unknown = await a.appliedView("dev-light");
  assert.deepEqual(unknown.states, ["unknown"]);
  assert.equal(unknown.upgrade.summary[0], "Record what Light dev help wrote", "the 5.6.0 copy is this release's: nothing but the record changes");
  const { res } = await confirm(a, "starter-upgrade", { name: "dev-light" });
  assert.deepEqual(res, { ok: true, upgraded: "dev-light" });
  const ledger = JSON.parse(rooted.readFileSync("/srv/pi/deploy/starters/dev-light/applied.json", "utf8"));
  assert.deepEqual([ledger.version, ledger.release, ledger.filesDigest], [2, "5.7.9", "sha256:223d024c6f3b796bce6a8a0343a1b61f3527e7d1f4608064b097fd4b353fb0ee"]);
  assert.deepEqual(ledger.entries.triggers.map((e) => e.part), ["fix", "comment", "tidy"]);
  assert.equal(rooted.existsSync("/srv/pi/deploy/starters/dev-light/.previous"), false, "nothing changed, so nothing is kept to roll back to");
  assert.deepEqual((await a.appliedView("dev-light")).states, ["current"]);
  // A 5.6.0 deployment whose release then changes dev-light: what differs is kept unless ticked, since no file of it can be called as written.
  const e = tempDir("starter-upgrade-560-");
  fs.cpSync(new URL("./fixtures/starters/ledger-5.6.0/", import.meta.url).pathname, join(e, "deploy"), { recursive: true });
  fs.mkdirSync(join(e, "web", ".git"), { recursive: true });
  const b = createStarterActions({ paths, fs: rootedFs(e), now: () => T0, readHosts: async () => ({ hosts: [] }), workerName: "mini1", release: "5.8.0", builtins: () => [later()] });
  const out = await b.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.ok(out.payload, out.refusal);
  assert.equal(out.plan.view.files.find((f) => f.path === "skills/fix/SKILL.md").why, "not-known");
  assert.equal(out.plan.view.parts.find((p) => p.key === "fix").act, "replace", "its entries' digests say they are as written");
});

test("an upgrade of a starter whose role is not mapped, a desk with no image, or a roll back asked by the fleet chat is refused before anything is written (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  const a = d.actions({ builtins: () => [later()], release: "5.8.0" });
  await confirm(a, "starter-upgrade", { name: "dev-light" });
  assert.equal((await a.preview("starter-rollback", { name: "dev-light" }, { ...PERSON, asked: { chat: "c1" } })).status, 403);
  assert.equal((await a.preview("starter-upgrade", { name: "dev-light" }, { surface: "tool", role: "agent" })).status, 403);
  const t = d.read(d.paths.triggersPath);
  t.modelRoles = { default: { strong: { model: "anthropic/claude-sonnet-5-5" } } };
  d.write(d.paths.triggersPath, t);
  assert.match((await d.actions({ builtins: () => [later()], release: "5.9.0" }).preview("starter-rollback", { name: "dev-light" }, PERSON)).summary?.[0] ?? "", /Roll back/, "a roll back resolves nothing, so an unmapped role does not stop it");
  const reresolved = (() => { const l = later(); return { ...l, doc: { ...l.doc, parts: l.doc.parts.map((p) => (p.key === "comment" ? { ...p, trigger: { ...p.trigger, run: { ...p.trigger.run, maxTurns: 9 } } } : p)) } }; })();
  assert.match((await d.actions({ builtins: () => [reresolved], release: "5.9.0" }).preview("starter-upgrade", { name: "dev-light" }, PERSON)).refusal, /Map the roles cheap to models you hold first/);
  assert.equal(typeof planStarterChange, "function");
  assert.equal(typeof appliedStateOf, "function");
});

test("a day cap row is judged by its amount: the writer spells every row again when another starter adds one, and Undo still takes the first one's cap back (#1324)", async () => {
  const d = deployment();
  const a = d.actions();
  await confirm(a, "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  const other = join(d.dir, "notes");
  fs.mkdirSync(join(other, ".git"), { recursive: true });
  await confirm(a, "starter-apply", { starters: [{ name: "founder-weekly" }], folder: other });
  assert.deepEqual(d.read(d.paths.scopedLimitsPath).limits.find((l) => l.scope === "project:dev-light"), { scope: "project:dev-light", dayUsd: "10.00" }, "the apply wrote 10; the next write spells it 10.00");
  const ledger = d.read(d.at("applied.json"));
  assert.ok(limitRowAsWritten({ scope: "project:dev-light", dayUsd: "10.00" }, ledger.limit.digest));
  assert.ok(!limitRowAsWritten({ scope: "project:dev-light", dayUsd: "9" }, ledger.limit.digest), "another amount is a person's");
  assert.ok(!limitRowAsWritten({ scope: "project:dev-light", dayUsd: "10", concurrent: 2 }, ledger.limit.digest), "and so is another key");
  const out = await a.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.equal(out.unchanged, "Light dev help is up to date with 5.7.9: its files and entries are the same.", "no day cap line of a changed cap");
  const undo = await confirm(a, "starter-undo", { names: ["dev-light"] });
  assert.match(undo.out.summary.join(" "), /the project dev-light and its day cap/);
  assert.deepEqual(d.read(d.paths.scopedLimitsPath).limits.map((l) => l.scope), ["project:founder-weekly"]);
});
