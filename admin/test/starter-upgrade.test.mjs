import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { rootedFs } from "./helpers/rooted-fs.mjs";
import { BUILTIN_STARTERS_DIR, readStarterFolder, resolveStarter, starterFilesDigestOf, starterFromFiles } from "@edgehero/pi-dispatch/starter-format";
import { createStarterActions, starterEntryDigestOf } from "../src/starter-apply.mjs";
import { APPLIED_STARTER_STATES, appliedStateOf, limitRowAsWritten, planStarterChange, previousRecordOf, startsInAWeek, writtenOf } from "../src/starter-upgrade.mjs";

// Issue #1324: an applied starter's upgrade, its roll back, and its state. Every clock is injected.
const DIGEST = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
const ROLES = { default: { strong: { model: "anthropic/claude-sonnet-5-5" }, cheap: { candidates: ["openrouter/qwen/qwen3-coder", "ollama/qwen3:8b"] } } };
const T0 = Date.parse("2026-12-05T10:00:00Z");
const PERSON = { surface: "console", role: "operator" };

/** dev-light as this release ships it, and as a later release might: fix costs more, tidy goes, ci-note comes, review is offered. */
const shipped = () => readStarterFolder(join(BUILTIN_STARTERS_DIR, "dev-light")).files;
/** dev-light as 5.6.0 shipped it, from the deployment the tests keep. */
function shipped560() {
  const got = starterFromFiles(readStarterFolder(new URL("./fixtures/starters/ledger-5.6.0/starters/dev-light/", import.meta.url).pathname, { applied: true }).files.filter((f) => f.path !== "applied.json"));
  assert.ok(got.doc, got.refused);
  return { name: "dev-light", doc: got.doc, files: got.files };
}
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

/** A deployment as 5.6.0 left it (`fixtures/starters/ledger-5.6.0/`): dev-light applied with a version 1 ledger, at /srv/pi. */
function deployment560(over = {}) {
  const dir = tempDir("starter-upgrade-560-");
  fs.cpSync(new URL("./fixtures/starters/ledger-5.6.0/", import.meta.url).pathname, join(dir, "deploy"), { recursive: true });
  fs.mkdirSync(join(dir, "web", ".git"), { recursive: true });
  const rooted = rootedFs(dir);
  const paths = { triggersPath: "/srv/pi/deploy/triggers.json", projectsFile: "/srv/pi/deploy/projects.json", scopedLimitsPath: "/srv/pi/deploy/scoped-limits.json" };
  const actions = (more = {}) => createStarterActions({ paths, fs: rooted, now: () => T0, readHosts: async () => ({ hosts: [] }), workerName: "mini1", release: "5.7.9", ...over, ...more });
  const at = (...p) => join(dir, "deploy", "starters", "dev-light", ...p);
  const ledger = () => JSON.parse(fs.readFileSync(at("applied.json"), "utf8"));
  return { dir, rooted, paths, actions, at, ledger };
}

test("a version 1 ledger as 5.6.0 wrote it: its files are the frozen record's, so it is current, its Record writes version 2, and a release that changes it is A newer copy (#1324)", async () => {
  const d = deployment560();
  // Beside the built-in as 5.6.0 shipped it: a release that changed one since is what `later()` stands for below.
  const a = d.actions({ builtins: () => [shipped560()] });
  const v1 = await a.appliedView("dev-light");
  assert.deepEqual(v1.states, ["current"], "the built-ins' files as 5.6.0 shipped them are known");
  assert.equal(v1.upgrade.summary[0], "Record what Light dev help wrote", "a version 1 ledger is offered its record");
  assert.equal(v1.upgrade.recordOnly, true);
  const preview = await a.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.equal(preview.free, true, "a record changes no file and no entry: nothing it does can spend");
  const { res } = await confirm(a, "starter-upgrade", { name: "dev-light" });
  assert.deepEqual(res, { ok: true, upgraded: "dev-light" });
  const ledger = d.ledger();
  assert.deepEqual([ledger.version, ledger.release, ledger.filesDigest], [2, "5.7.9", "sha256:223d024c6f3b796bce6a8a0343a1b61f3527e7d1f4608064b097fd4b353fb0ee"]);
  assert.deepEqual(ledger.entries.triggers.map((e) => e.part), ["fix", "comment", "tidy"]);
  assert.equal(fs.existsSync(d.at(".previous")), false, "nothing changed, so nothing is kept to roll back to");
  assert.deepEqual((await a.appliedView("dev-light")).states, ["current"]);
  assert.equal((await a.appliedView("dev-light")).upgrade, null, "recorded: nothing more to offer");

  // A release that changes dev-light: A newer copy, the unedited files replaced, an edited one kept as the person's.
  const e = deployment560({ release: "5.8.0", builtins: () => [later()] });
  fs.appendFileSync(e.at("skills", "answer", "SKILL.md"), "\nKeep it under 200 words.\n");
  const newer = await e.actions().appliedView("dev-light");
  assert.deepEqual([newer.states, newer.newer], [["newer", "edited"], { release: "5.8.0", files: 6, parts: 4 }]);
  const out = await e.actions().preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.ok(out.payload, out.refusal);
  const acts = Object.fromEntries(out.plan.view.files.map((f) => [f.path, f.why ? `${f.act}:${f.why}` : f.act]));
  assert.deepEqual(acts, { "README.md": "replace", "skills/answer/SKILL.md": "keep:edited", "skills/ci-note/SKILL.md": "add", "skills/fix/SKILL.md": "replace", "skills/review/SKILL.md": "add", "skills/tidy/SKILL.md": "remove", "starter.json": "replace" });
  assert.equal(out.plan.view.parts.find((p) => p.key === "fix").act, "replace", "its entries' digests say they are as written");
});

test("an edit survives upgrade, Roll back and upgrade again: the record a roll back keeps is what was written, never the copy on the disk (#1324)", async () => {
  const d = deployment560({ release: "5.8.0", builtins: () => [later()] });
  fs.appendFileSync(d.at("skills", "answer", "SKILL.md"), "\nMy house rule.\n");
  await confirm(d.actions(), "starter-upgrade", { name: "dev-light" });
  const kept = JSON.parse(fs.readFileSync(d.at(".previous", "applied.json"), "utf8"));
  assert.equal(kept.filesDigest, "sha256:223d024c6f3b796bce6a8a0343a1b61f3527e7d1f4608064b097fd4b353fb0ee", "the files as 5.6.0 wrote them, not the edited copy");
  await confirm(d.actions(), "starter-rollback", { name: "dev-light" });
  assert.equal(d.ledger().filesDigest, kept.filesDigest);
  const again = await d.actions().preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.equal(again.plan.view.files.find((f) => f.path === "skills/answer/SKILL.md").why, "edited", "still the person's");
  await d.actions().apply(again, PERSON);
  assert.match(fs.readFileSync(d.at("skills", "answer", "SKILL.md"), "utf8"), /My house rule/);
});

test("an outside starter's version 1 ledger keeps no files in its record, so a roll back never calls an edited copy written (#1324)", () => {
  const ledger = { version: 1, name: "tiny", state: "applied", source: "folder", body: {}, triggers: [], residents: {} };
  const copy = { files: [{ path: "starter.json", text: "{}" }, { path: "skills/night/SKILL.md", text: "edited by a person\n" }] };
  const record = previousRecordOf({ ledger, copy, mine: { parts: new Map(), desks: new Map(), other: [] }, limitsRaw: [] });
  assert.equal(record.version, 2);
  assert.equal("files" in record, false, "not known stays not known");
  assert.equal(writtenOf(record).files, null);
  assert.equal(writtenOf({ ...ledger, source: "builtin", name: "dev-light" }).filesDigest, "sha256:223d024c6f3b796bce6a8a0343a1b61f3527e7d1f4608064b097fd4b353fb0ee");
});

test("a part a person removed stays removed through two upgrades, a Roll back and a Record (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  const t = d.read(d.paths.triggersPath);
  t.triggers = t.triggers.filter((x) => x.run.flow !== "answer");
  d.write(d.paths.triggersPath, t);
  const flows = () => d.read(d.paths.triggersPath).triggers.map((x) => x.run.flow).sort();
  await confirm(d.actions({ builtins: () => [later()], release: "5.8.0" }), "starter-upgrade", { name: "dev-light" });
  assert.deepEqual(flows(), ["ci-note", "fix"]);
  assert.ok(d.read(d.at("applied.json")).entries.triggers.some((e) => e.part === "comment"), "the ledger keeps knowing comment was written");
  const evenLater = () => { const l = later(); const doc = { ...l.doc, label: "Light dev help, again" }; const files = l.files.map((f) => (f.path === "starter.json" ? { ...f, text: `${JSON.stringify(doc, null, 2)}\n` } : f)); return starterFromFiles(files); };
  const second = await d.actions({ builtins: () => [{ name: "dev-light", ...evenLater() }], release: "5.9.0" }).preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.ok(second.payload, second.refusal ?? second.unchanged);
  assert.equal(second.plan.view.parts.find((p) => p.key === "comment")?.why, "removed", "the second upgrade leaves it out too");
  const back = await d.actions({ builtins: () => [later()], release: "5.8.0" }).preview("starter-rollback", { name: "dev-light" }, PERSON);
  assert.ok(back.payload, back.refusal);
  await d.actions().apply(back, PERSON);
  assert.deepEqual(flows(), ["fix", "tidy"], "Roll back puts back what the upgrade changed, and not comment");
  assert.ok(d.read(d.at("applied.json")).entries.triggers.some((e) => e.part === "comment"), "and keeps knowing it was removed");
  const third = await d.actions({ builtins: () => [later()], release: "5.8.0" }).preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.equal(third.plan.view.parts.find((p) => p.key === "comment")?.why, "removed");
  // And through a Record: a version 1 ledger whose comment was removed before it was recorded.
  const e = deployment560();
  const raw = JSON.parse(fs.readFileSync(join(e.dir, "deploy", "triggers.json"), "utf8"));
  raw.triggers = raw.triggers.filter((x) => x.run.flow !== "answer");
  fs.writeFileSync(join(e.dir, "deploy", "triggers.json"), `${JSON.stringify(raw, null, 2)}\n`);
  await confirm(e.actions(), "starter-upgrade", { name: "dev-light" });
  assert.ok(e.ledger().entries.triggers.some((x) => x.part === "comment"), "the record lists it as removed");
  const after = await e.actions({ release: "5.8.0", builtins: () => [later()] }).preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.equal(after.plan.view.parts.find((p) => p.key === "comment")?.why, "removed");
});

test("a new schedule, a part that becomes one and a schedule that starts more often each say so; one that starts less often does not (#1324)", () => {
  assert.equal(startsInAWeek("0 3 * * *"), 7);
  assert.equal(startsInAWeek("*/10 * * * *"), 1008);
  assert.equal(startsInAWeek("not a pattern"), null);
  const d = deployment();
  return (async () => {
    await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
    const with_ = (edit) => {
      const l = later();
      const doc = JSON.parse(l.files.find((f) => f.path === "starter.json").text);
      edit(doc);
      const got = starterFromFiles(l.files.map((f) => (f.path === "starter.json" ? { ...f, text: `${JSON.stringify(doc, null, 2)}\n` } : f)));
      assert.ok(got.doc, got.refused);
      return { name: "dev-light", ...got };
    };
    const local = (pattern) => (doc) => { const fix = doc.parts.find((p) => p.key === "fix"); fix.where = "folder"; fix.trigger = { on: { type: "cron", pattern }, run: { kind: "local", folder: "{{folder}}", flow: "fix", task: "Fix what the night's run found.", skillsDir: "{{skillsDir}}", model: "role:strong", maxCostUsd: "3" } }; };
    const becomes = with_(local("0 */2 * * *"));
    const out = await d.actions({ builtins: () => [becomes], release: "5.8.0" }).preview("starter-upgrade", { name: "dev-light" }, PERSON);
    assert.ok(out.payload, out.refusal);
    assert.ok(out.widenings.includes("A new schedule: fix, 0 */2 * * * UTC, up to $3.00 a run"), out.widenings.join(" | "));
    await confirm(d.actions({ builtins: () => [becomes], release: "5.8.0" }), "starter-upgrade", { name: "dev-light" });
    const faster = with_(local("*/30 * * * *"));
    const more = await d.actions({ builtins: () => [faster], release: "5.9.0" }).preview("starter-upgrade", { name: "dev-light" }, PERSON);
    assert.ok(more.widenings.includes("A schedule that starts more often: fix, */30 * * * * UTC, was 0 */2 * * *, up to $3.00 a run"), more.widenings.join(" | "));
    const slower = with_(local("0 9 * * *"));
    const less = await d.actions({ builtins: () => [slower], release: "5.9.0" }).preview("starter-upgrade", { name: "dev-light" }, PERSON);
    assert.ok(!less.widenings.some((w) => /fix/.test(w)), less.widenings.join(" | "));
  })();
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

/** dev-light as a later release has it, with its own fix cap, the fix flow's words and the day cap. */
function variant({ fixCap = "3", words = null, dayUsd = null } = {}) {
  const files = shipped().map((f) => ({ ...f }));
  const doc = JSON.parse(files.find((f) => f.path === "starter.json").text);
  doc.parts.find((p) => p.key === "fix").trigger.run.maxCostUsd = fixCap;
  if (dayUsd !== null) doc.cap = { ...doc.cap, dayUsd };
  files.find((f) => f.path === "starter.json").text = `${JSON.stringify(doc, null, 2)}\n`;
  if (words !== null) files.find((f) => f.path === "skills/fix/SKILL.md").text += `\n${words}\n`;
  const got = starterFromFiles(files);
  assert.ok(got.doc, got.refused);
  return { name: "dev-light", ...got };
}

/** An fs that stops for good at one rename: every write after it throws, as a console killed there writes nothing more. */
function killedAt(match) {
  let dead = false;
  const die = (name) => (...args) => {
    if (dead) throw Object.assign(new Error("killed"), { code: "EKILLED" });
    if (name === "renameSync" && match(String(args[1]))) {
      dead = true;
      throw Object.assign(new Error("killed"), { code: "EKILLED" });
    }
    return fs[name](...args);
  };
  return { ...fs, ...Object.fromEntries(["writeFileSync", "renameSync", "rmSync", "mkdirSync", "rmdirSync", "openSync", "writeSync", "fsyncSync", "unlinkSync", "linkSync", "cpSync"].map((n) => [n, die(n)])) };
}

test("a console killed half way through an upgrade: the ledger still says what was, the upgrade waits, and Roll back puts back what was there from .previous.next (#1324)", async () => {
  const ledgers = { count: 0 };
  for (const [where, at] of [["at the first flow it writes", (to) => to.endsWith("dev-light/skills/fix/SKILL.md")], ["at the triggers file", (to) => to.endsWith("deploy/triggers.json")], ["at the last ledger", (to) => to.endsWith("dev-light/applied.json") && ledgers.count++ > 0]]) {
    ledgers.count = 0;
    const d = deployment();
    await confirm(d.actions({ builtins: () => [variant({ words: "copy zero" })] }), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
    await confirm(d.actions({ builtins: () => [variant({ fixCap: "4", words: "copy one" })] }), "starter-upgrade", { name: "dev-light" });
    const before = { triggers: fs.readFileSync(d.paths.triggersPath, "utf8"), limits: fs.readFileSync(d.paths.scopedLimitsPath, "utf8"), files: starterFilesDigestOf(readStarterFolder(d.at(), { applied: true }).files), previous: starterFilesDigestOf(readStarterFolder(d.at(".previous"), { applied: true }).files) };
    const two = { builtins: () => [variant({ fixCap: "5", words: "copy two", dayUsd: "12" })], now: () => T0 };
    const out = await d.actions(two).preview("starter-upgrade", { name: "dev-light" }, PERSON);
    assert.ok(out.payload, out.refusal);
    await d.actions({ ...two, fs: killedAt(at) }).apply(out, PERSON).catch(() => null);
    // Later, as a restarted console: a triggers lock the killed writer left is stale by then.
    Object.assign(two, { now: () => Date.now() + 3_600_000 });
    assert.ok(fs.existsSync(d.at(".previous.next")), `${where}: the copy of what was there stays`);
    const waits = await d.actions(two).preview("starter-upgrade", { name: "dev-light" }, PERSON);
    assert.match(waits.refusal, /stopped half way: what was there before it is kept in starters\/dev-light\/\.previous\.next\. Roll back puts it back/, where);
    assert.doesNotMatch(waits.refusal, /remove/i, "never tells a person to remove the only copy");
    const back = await d.actions(two).preview("starter-rollback", { name: "dev-light" }, PERSON);
    assert.ok(back.payload, `${where}: ${back.refusal ?? back.unchanged}`);
    assert.deepEqual(await d.actions(two).apply(back, PERSON), { ok: true, rolledBack: "dev-light" }, where);
    assert.equal(fs.readFileSync(d.paths.triggersPath, "utf8").replace(/"writtenAt": "[^"]*"/, ""), before.triggers.replace(/"writtenAt": "[^"]*"/, ""), `${where}: the triggers as they were`);
    assert.equal(JSON.parse(fs.readFileSync(d.paths.scopedLimitsPath, "utf8")).limits.find((l) => l.scope === "project:dev-light").dayUsd.replace(/\.00$/, ""), "10", `${where}: the day cap as it was`);
    assert.equal(starterFilesDigestOf(readStarterFolder(d.at(), { applied: true }).files), before.files, `${where}: the files as they were`);
    assert.equal(starterFilesDigestOf(readStarterFolder(d.at(".previous"), { applied: true }).files), before.previous, `${where}: and the step before that, still there to roll back to`);
    assert.deepEqual([fs.existsSync(d.at(".previous.next")), fs.existsSync(d.at(".previous.stopped"))], [false, false]);
    const ledger = d.read(d.at("applied.json"));
    assert.deepEqual([ledger.state, "next" in ledger], ["applied", false], where);
    const halves = fs.readdirSync(d.at(), { recursive: true }).filter((p) => !String(p).startsWith(".") && /\.\d+\.tmp$/.test(String(p)));
    assert.deepEqual(halves, [], `${where}: a half file the stopped change left is taken away once Roll back is made`);
    const again = await d.actions(two).preview("starter-upgrade", { name: "dev-light" }, PERSON);
    assert.ok(again.payload, `${where}: and the upgrade can be made again: ${again.refusal}`);
  }
});

test(".previous.next is the lock: a second change while it is there writes nothing, and says Roll back, never remove it (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  const a = d.actions({ builtins: () => [later()], release: "5.8.0" });
  const out = await a.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  const triggers = fs.readFileSync(d.paths.triggersPath, "utf8");
  fs.mkdirSync(d.at(".previous.next"));
  fs.writeFileSync(d.at(".previous.next", "README.md"), "another change's copy\n");
  const res = await a.apply(out, PERSON);
  assert.match(res.invalid, /^Another change of dev-light is under way, or one stopped half way .*Roll back puts that back\. Nothing was written\.$/);
  assert.doesNotMatch(res.invalid, /remove/i);
  assert.equal(fs.readFileSync(d.at(".previous.next", "README.md"), "utf8"), "another change's copy\n", "the other change's copy is untouched");
  assert.equal(fs.readFileSync(d.paths.triggersPath, "utf8"), triggers);
  assert.equal(d.read(d.at("applied.json")).release, "5.7.9");
});

test("Roll back takes .previous/applied.json only where it is what .previous/starter.json makes: another scope, rule, model or cap is refused whole (#1324)", async () => {
  const setup = async () => {
    const d = deployment();
    await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
    await confirm(d.actions({ builtins: () => [later()], release: "5.8.0" }), "starter-upgrade", { name: "dev-light" });
    return d;
  };
  const edits = {
    "a direct model": (r) => { r.entries.triggers[0].entry.run.model = "openrouter/some/model"; },
    "a new rule": (r) => { r.entries.triggers.push({ part: "fix2", entry: { ...r.entries.triggers[0].entry, run: { ...r.entries.triggers[0].entry.run, maxCostUsd: "50" } } }); },
    "a higher cap a run": (r) => { r.entries.triggers[0].entry.run.maxCostUsd = "50"; },
    "another day cap": (r) => { r.limit.row = { scope: "project:other", dayUsd: "500" }; },
    "a day cap past the starter's": (r) => { r.limit.row = { ...r.limit.row, dayUsd: "500" }; },
  };
  for (const [what, edit] of Object.entries(edits)) {
    const d = await setup();
    const record = d.read(d.at(".previous", "applied.json"));
    edit(record);
    d.write(d.at(".previous", "applied.json"), record);
    const out = await d.actions().preview("starter-rollback", { name: "dev-light" }, PERSON);
    assert.match(out.refusal ?? "", /^Roll back is refused: .*changed by hand/, `${what}: ${out.refusal ?? out.summary}`);
  }
  // The day cap goes back on the ledger's own scope, whatever the record names.
  const d = await setup();
  const record = d.read(d.at(".previous", "applied.json"));
  record.limit.scope = "project:other";
  d.write(d.at(".previous", "applied.json"), record);
  const out = await d.actions().preview("starter-rollback", { name: "dev-light" }, PERSON);
  assert.ok(out.payload, out.refusal);
  assert.equal(out.payload.next.limit.scope, "project:dev-light");
});

test("Replace my edits replaces the files the ledger lists, never one a person added (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  fs.writeFileSync(d.at("skills", "fix", "house-rules.md"), "Our own rules: never touch vendor/.\n");
  fs.appendFileSync(d.at("skills", "answer", "SKILL.md"), "\nKeep it short.\n");
  const a = d.actions({ builtins: () => [variant({ fixCap: "4" })] });
  const out = await a.preview("starter-upgrade", { name: "dev-light", replace: true }, PERSON);
  assert.ok(out.payload, out.refusal);
  const rows = Object.fromEntries(out.plan.view.files.map((f) => [f.path, f.why ? `${f.act}:${f.why}` : f.act]));
  assert.equal(rows["skills/fix/house-rules.md"], "keep:yours");
  assert.match(out.summary.join(" "), /keeps skills\/fix\/house-rules\.md, which you added/, "a file the person added is not called edited");
  await a.apply(out, PERSON);
  assert.ok(fs.existsSync(d.at("skills", "fix", "house-rules.md")), "the person's own file stays");
  assert.doesNotMatch(fs.readFileSync(d.at("skills", "answer", "SKILL.md"), "utf8"), /Keep it short/, "an edit of a listed file is replaced, as ticked");
});

test("a card asked by the fleet chat or a page never ticks Replace my edit or Add it (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  const a = d.actions({ builtins: () => [later()], release: "5.8.0" });
  for (const asked of [{ chat: "c1" }, { page: "starters" }]) {
    for (const body of [{ name: "dev-light", replace: true }, { name: "dev-light", include: true }, { name: "dev-light", replace: [] }]) {
      const out = await a.preview("starter-upgrade", body, { ...PERSON, asked });
      assert.equal(out.status, 403, JSON.stringify([asked, body]));
    }
    const plain = await a.preview("starter-upgrade", { name: "dev-light" }, { ...PERSON, asked });
    assert.ok(plain.payload, plain.refusal);
  }
});

test("rules are matched to parts by the ledger's digest first: a person's copy of a rule above the starter's own is the person's (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  const t = d.read(d.paths.triggersPath);
  const copy = structuredClone(t.triggers[0]);
  copy.on.any = ["pi:fix-docs"];
  t.triggers.unshift(copy);
  d.write(d.paths.triggersPath, t);
  const v = await d.actions().appliedView("dev-light");
  assert.ok(!v.edited.includes("the part fix"), v.edited.join(", "));
  assert.equal(v.edited.length, 1, "the copy is named once, as a rule of the person's");
  const a = d.actions({ builtins: () => [variant({ fixCap: "4" })] });
  const out = await a.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.equal(out.plan.view.parts.find((p) => p.key === "fix").act, "replace");
  await a.apply(out, PERSON);
  const after = d.read(d.paths.triggersPath).triggers.filter((x) => x.run.flow === "fix").map((x) => [x.on.any[0], x.run.maxCostUsd]);
  assert.deepEqual(after, [["pi:fix-docs", "3"], ["pi:fix", "4"]], "the starter's own rule is upgraded; the person's copy stays");
});

test("a refused triggers write puts the day cap back too (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: d.work });
  const a = d.actions({ builtins: () => [variant({ fixCap: "4", dayUsd: "12" })] });
  const out = await a.preview("starter-upgrade", { name: "dev-light" }, PERSON);
  assert.equal(out.payload.limit?.row.dayUsd, "12", "the upgrade raises the day cap");
  const limits = fs.readFileSync(d.paths.scopedLimitsPath, "utf8");
  fs.appendFileSync(d.paths.triggersPath, "\n");
  const res = await a.apply(out, PERSON);
  assert.match(res.invalid, /^triggers\.json: .*The files and the day cap were put back/);
  assert.equal(JSON.parse(fs.readFileSync(d.paths.scopedLimitsPath, "utf8")).limits.find((l) => l.scope === "project:dev-light").dayUsd.replace(/\.00$/, ""), "10");
  void limits;
});

test("a viewer reads an upgrade's rows and costs, never an operator's words: no entry, no file's text, nothing to tick (#1324)", async () => {
  const { DOCS_DESK_WORDS, startersPage, startersWorld } = await import("./helpers/starters-goldens.mjs");
  const operator = await startersPage("starter", { kind: "desk", query: "name=docs" });
  const viewer = await startersPage("starter", { kind: "desk", query: "name=docs", role: "viewer" });
  assert.ok(operator.includes(DOCS_DESK_WORDS), "an operator reads the page's words beside the new version");
  assert.ok(!viewer.includes(DOCS_DESK_WORDS));
  assert.doesNotMatch(viewer, /name="(replace|include):|Tick it|kept: you changed/);
  assert.match(viewer, /kept: changed here/);
  const world = await startersWorld("desk");
  const view = await world.actions.appliedView("docs", { role: "viewer" });
  const said = JSON.stringify(view);
  assert.ok(!said.includes(DOCS_DESK_WORDS) && !said.includes("release notes first"), "nor does the view it is drawn from");
  assert.deepEqual(view.upgrade.summary, [], "the summary's lines name the answers given at apply");
  assert.ok(view.upgrade.files.every((f) => f.before === null && f.after === null));
  assert.ok(JSON.stringify(await world.actions.appliedView("docs", { role: "operator" })).includes("release notes first"));
});

test("an outside starter's version 1 ledger: upgrade, Roll back and upgrade again keep a person's edit, which stays not known (#1324)", async () => {
  const d = deployment();
  const src = join(d.dir, "incoming", "tiny");
  fs.mkdirSync(join(src, "skills", "night"), { recursive: true });
  fs.writeFileSync(join(src, "starter.json"), `${JSON.stringify({ version: 1, name: "tiny", label: "Tiny nights", summary: "A nightly pass over the folder.", typicalDayUsd: "0.1", cap: { dayUsd: "1" }, roles: ["cheap"], where: ["folder"], parts: [{ key: "night", where: "folder", trigger: { on: { type: "cron", pattern: "0 3 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "night", task: "A nightly pass.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.1" } } }] }, null, 2)}\n`);
  fs.writeFileSync(join(src, "skills", "night", "SKILL.md"), "---\nname: night\ndescription: a night pass over the folder for the test\n---\n");
  const source = `folder:${src}`;
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "tiny" }], source, folder: d.work });
  const at = (...p) => join(d.deploy, "starters", "tiny", ...p);
  const { release: _r, commit: _c, files: _f, filesDigest: _d, entries: _e, ...v1 } = d.read(at("applied.json"));
  d.write(at("applied.json"), { ...v1, version: 1 });
  fs.appendFileSync(at("skills", "night", "SKILL.md"), "\nMy own line.\n");
  fs.writeFileSync(join(src, "README.md"), "# Tiny nights\n");
  await confirm(d.actions(), "starter-upgrade", { name: "tiny", source });
  assert.equal("files" in d.read(at(".previous", "applied.json")), false, "what the version 1 ledger wrote is not known");
  await confirm(d.actions(), "starter-rollback", { name: "tiny" });
  assert.equal("files" in d.read(at("applied.json")), false, "and stays not known after the roll back");
  const again = await d.actions().preview("starter-upgrade", { name: "tiny", source }, PERSON);
  assert.ok(again.payload, again.refusal);
  assert.equal(again.plan.view.files.find((f) => f.path === "skills/night/SKILL.md").why, "not-known");
  await d.actions().apply(again, PERSON);
  assert.match(fs.readFileSync(at("skills", "night", "SKILL.md"), "utf8"), /My own line/);
});

test("Roll back resolves with the parts the ledger's answers name: a record that lists an optional part nobody added is refused (#1324)", async () => {
  const d = deployment();
  await confirm(d.actions(), "starter-apply", { starters: [{ name: "docs" }], forge: "github", repo: "acme/api", folder: d.work });
  const docsAt = (...p) => join(d.deploy, "starters", "docs", ...p);
  const laterDocs = (() => {
    const files = readStarterFolder(join(BUILTIN_STARTERS_DIR, "docs")).files.map((f) => ({ ...f }));
    const doc = JSON.parse(files.find((f) => f.path === "starter.json").text);
    doc.parts = doc.parts.map((p) => (p.key === "docs-sweep" ? { ...p, trigger: { ...p.trigger, run: { ...p.trigger.run, maxCostUsd: "1.5" } } } : p));
    files.find((f) => f.path === "starter.json").text = `${JSON.stringify(doc, null, 2)}\n`;
    return { name: "docs", ...starterFromFiles(files) };
  })();
  await confirm(d.actions({ builtins: () => [laterDocs] }), "starter-upgrade", { name: "docs" });
  const record = d.read(docsAt(".previous", "applied.json"));
  assert.ok(!record.entries.triggers.some((e) => e.part === "docs-impact"), "docs-impact is optional, and was never added");
  // What the record's own starter.json makes of docs-impact, as a hand would add it.
  const old = starterFromFiles(readStarterFolder(docsAt(".previous"), { applied: true }).files).doc;
  const made = resolveStarter(old, { forge: "github", repo: "acme/api", folder: d.work, skillsDir: docsAt("skills"), project: "docs", include: ["docs-impact"], roleModels: ROLES.default });
  const entry = made.triggers[made.partKeys.indexOf("docs-impact")];
  assert.ok(entry, "the part resolves when it is asked for");
  record.entries.triggers.push({ part: "docs-impact", entry });
  d.write(docsAt(".previous", "applied.json"), record);
  const out = await d.actions({ builtins: () => [laterDocs] }).preview("starter-rollback", { name: "docs" }, PERSON);
  assert.match(out.refusal ?? "", /^Roll back is refused: what starters\/docs\/\.previous keeps of docs-impact is not what its starter\.json makes of it/, out.refusal ?? JSON.stringify(out.summary));
});
