/** Issue #1626: what a starter measures, through its apply, its upgrade over a person's edits, its roll back and its Undo. */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeHealthIssues } from "../../worker/src/health-issue.mjs";
import { builtinStarters, starterFromFiles } from "@edgehero/pi-dispatch/starter-format";
import { createStarterActions } from "../src/starter-apply.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const DIGEST = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
const ROLES = { default: { strong: { model: "anthropic/claude-sonnet-5-5" }, cheap: { model: "openrouter/qwen/qwen3-coder" } } };
const PERSON = { surface: "console", role: "operator" };
const NAME = "maintenance", SOURCE = "maintenance-health";
const now = builtinStarters().find((s) => s.name === NAME);
/** A copy of the starter with its document changed. */
function copyWith(change) {
  const files = now.files.map((f) => ({ ...f }));
  const json = files.find((f) => f.path === "starter.json");
  const doc = JSON.parse(json.text);
  change(doc);
  json.text = `${JSON.stringify(doc, null, 2)}\n`;
  const got = starterFromFiles(files);
  assert.ok(got.doc, got.refused);
  return { name: NAME, doc: got.doc, files: got.files };
}
/** The starter as releases before this one shipped it: no health, and a triage every morning. */
const before = copyWith((doc) => {
  delete doc.health;
  delete doc.parts.find((p) => p.key === "ci-triage").trigger.run.onlyWhenOff;
});
/** A later one with a target more, and one whose triage waits for another target. */
const wider = copyWith((doc) => doc.health.targets.push({ id: "stale", measure: "oldest-open-days", repo: "{{forge}}:{{repo}}", label: "bug", max: 30 }));
const renamed = copyWith((doc) => {
  doc.health.targets[0].id = "main-ok";
  doc.parts.find((p) => p.key === "ci-triage").trigger.run.onlyWhenOff.target = "main-ok";
});

/** One that adds a schedule which waits for a target the starter had before. */
const more = copyWith((doc) => {
  const triage = doc.parts.find((p) => p.key === "ci-triage");
  doc.parts.push({ ...structuredClone(triage), key: "ci-noon", trigger: { on: { type: "cron", pattern: "0 12 * * *" }, run: structuredClone(triage.trigger.run) } });
});

function deployment({ projects = true, doc = {} } = {}) {
  // One level down: a starter's always-on automation keeps its folder beside the deployment's.
  const dir = join(tempDir("starter-health-"), "deployment");
  fs.mkdirSync(dir);
  const paths = { triggersPath: join(dir, "triggers.json"), scopedLimitsPath: join(dir, "scoped-limits.json"), ...(projects ? { projectsFile: join(dir, "projects.json") } : {}) };
  fs.writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 17, modelRoles: ROLES, triggers: [], ...doc }, null, 2)}\n`);
  let ships = now;
  const actions = createStarterActions({ paths, fs, now: () => Date.parse("2026-12-26T10:00:00Z"), readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [DIGEST] }] }), workerName: "mini1", release: "5.9.0", builtins: () => [ships] });
  const read = () => JSON.parse(fs.readFileSync(paths.triggersPath, "utf8"));
  const write = (change) => { const d = read(); change(d); fs.writeFileSync(paths.triggersPath, `${JSON.stringify(d, null, 2)}\n`); };
  const go = async (op, body) => {
    const out = await actions.preview(op, body, PERSON);
    assert.ok(out.payload, out.refusal ?? out.unchanged);
    const res = await actions.apply(out, PERSON);
    assert.equal(res.ok, true, res.invalid);
    return out;
  };
  const triage = (d = read()) => d.triggers.find((t) => t.on.id === "maintenance_ci-triage" || t.run.flow === "ci-triage");
  const rule = (d = read()) => d.triggers.find((t) => t.on.type === "watch");
  return { dir, paths, actions, read, write, go, triage, rule, ship: (s) => { ships = s; } };
}
const APPLY = { starters: [{ name: NAME }], forge: "github", repo: "acme/web" };
const line = (out, re) => out.summary.concat(out.widenings ?? []).find((l) => re.test(l));

test("applied to a repository it measures two targets, keeps an issue for each, and only the CI triage waits for one", async () => {
  const d = deployment();
  const out = await d.go("starter-apply", APPLY);
  const doc = d.read();
  assert.deepEqual(doc.watchSources[SOURCE], { project: NAME, health: { intervalMinutes: 60, targets: [{ id: "main-green", measure: "ci-red-hours", repo: "github:acme/web", max: 24 }, { id: "security", measure: "open-items", repo: "github:acme/web", label: "security", max: 0 }] } });
  assert.deepEqual(d.rule().run, { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/web", closeAfter: "6h" } });
  assert.deepEqual(doc.triggers.filter((t) => t.run.onlyWhenOff).map((t) => [t.on.id, t.run.onlyWhenOff]), [["maintenance_ci-triage", { source: SOURCE, target: "main-green" }]], "the vulnerability check runs every day");
  assert.equal(doc.version, 26);
  assert.ok(line(out, /Measures main-green and security of acme\/web every 60 minutes, without a model\. It keeps an issue in acme\/web/), out.summary.join("\n"));
  await d.go("starter-undo", { names: [NAME] });
  assert.deepEqual([d.read().triggers, d.read().watchSources, d.read().residents], [[], undefined, undefined], "and its Undo takes all of it back");
  assert.equal(JSON.parse(fs.readFileSync(d.paths.projectsFile, "utf8")).projects.length, 0);
});

test("where it is not measured the triage runs every morning, and the preview says why", async () => {
  const NIGHT = { ...now, ...copyWith((doc) => { doc.health.forges = ["gitlab"]; }) };
  for (const [why, opts, body, ships] of [
    [/measured on gitlab only/, {}, APPLY, NIGHT],
    [/you left it out/, {}, { ...APPLY, starters: [{ name: NAME, leaveOut: ["health"] }] }, now],
    [/no projects file/, { projects: false }, APPLY, now],
  ]) {
    const d = deployment(opts);
    d.ship(ships);
    const out = await d.go("starter-apply", body);
    assert.equal(d.triage().run.onlyWhenOff, undefined, String(why));
    assert.deepEqual([d.read().watchSources, d.rule()], [undefined, undefined]);
    assert.ok(line(out, why), out.summary.join("\n"));
    assert.ok(line(out, /^ci-triage runs at every hour of its schedule, since what Maintenance measures is left out\.$/), out.summary.join("\n"));
  }
});

test("a project shared by its folder alone does not hold the repository, so nothing is measured for it", async () => {
  const d = deployment();
  const work = join(d.dir, "web");
  fs.mkdirSync(join(work, ".git"), { recursive: true });
  const project = (members) => fs.writeFileSync(d.paths.projectsFile, `${JSON.stringify({ version: 1, projects: [{ id: "web", name: "Web", members }] })}\n`);
  project([work]);
  const out = await d.go("starter-apply", { ...APPLY, folder: work });
  assert.ok(line(out, /health, as acme\/web is not a member of project web/), out.summary.join("\n"));
  assert.deepEqual([d.read().watchSources, d.triage().run.onlyWhenOff], [undefined, undefined]);
  // Once the repository is in the project, the next upgrade offers what it could not measure before.
  project([work, "github:acme/web"]);
  d.ship(wider);
  await d.go("starter-upgrade", { name: NAME });
  assert.equal(d.read().watchSources[SOURCE].project, "web");
  assert.deepEqual(d.triage().run.onlyWhenOff, { source: SOURCE, target: "main-green" });
});

test("a watch source of that name is a person's own, and stops the apply", async () => {
  const mine = { project: "web", health: { intervalMinutes: 60, targets: [{ id: "mine", measure: "ci-red-hours", repo: "github:acme/other", max: 1 }] } };
  const d = deployment({ doc: { version: 24, watchSources: { [SOURCE]: mine } } });
  const out = await d.actions.preview("starter-apply", APPLY, PERSON);
  assert.match(out.refusal, /A watch source is named maintenance-health already/);
});

test("an upgrade adds the targets, says what the rule does, keeps a person's edit, and Roll back takes it out again", async () => {
  const d = deployment();
  d.ship(before);
  await d.go("starter-apply", APPLY);
  assert.equal(d.read().watchSources, undefined);
  d.ship(now);
  const up = await d.go("starter-upgrade", { name: NAME });
  assert.ok(line(up, /^It keeps an issue in acme\/web for each health target that is off, and closes it once the target was met for 6h$/), up.widenings.join("\n"));
  assert.deepEqual([d.triage().run.onlyWhenOff, Object.keys(d.read().watchSources), d.rule().on.source], [{ source: SOURCE, target: "main-green" }, [SOURCE], SOURCE]);
  const back = await d.go("starter-rollback", { name: NAME });
  assert.ok(line(back, /Spend: ci-triage no longer ends free/), back.widenings.join("\n"));
  assert.deepEqual([d.triage().run.onlyWhenOff, d.read().watchSources, d.rule()], [undefined, undefined, undefined]);
  // A person's own hour on the triage: their entry stays as it is, every day, while the targets are added beside it.
  d.write((doc) => { d.triage(doc).on.pattern = "0 5 * * *"; });
  await d.go("starter-upgrade", { name: NAME });
  assert.deepEqual([d.triage().on.pattern, d.triage().run.onlyWhenOff, Object.keys(d.read().watchSources)], ["0 5 * * *", undefined, [SOURCE]]);
});

test("a person's own limit on a target survives an upgrade, a roll back and the next upgrade, and stays the starter's to say so", async () => {
  const d = deployment();
  await d.go("starter-apply", APPLY);
  d.write((doc) => { doc.watchSources[SOURCE].health.targets[0].max = 4; });
  const max = () => d.read().watchSources[SOURCE].health.targets[0].max;
  d.ship(wider);
  await d.go("starter-upgrade", { name: NAME });
  assert.deepEqual([max(), d.read().watchSources[SOURCE].health.targets.length], [4, 2]);
  const back = await d.go("starter-rollback", { name: NAME });
  assert.equal(back.plan.view.parts.find((p) => p.key === SOURCE).why, "changed", "the version before measured it too, so nothing is dropped");
  assert.equal(max(), 4);
  await d.go("starter-upgrade", { name: NAME });
  assert.equal(max(), 4);
  assert.ok((await d.actions.appliedView(NAME)).edited.includes(`what ${SOURCE} measures`));
  const undo = await d.go("starter-undo", { names: [NAME] });
  assert.match(undo.summary.join(" | "), /Kept: what maintenance-health measures \(changed since maintenance added it\)/);
  assert.ok(d.read().watchSources[SOURCE], "a changed source is a person's");
  assert.equal(JSON.parse(fs.readFileSync(d.paths.projectsFile, "utf8")).projects[0].id, NAME, "and so is the project it speaks for");
});

test("a target a kept automation asks for is never taken away under it", async () => {
  const d = deployment();
  await d.go("starter-apply", APPLY);
  // A person's own hour on the triage makes that entry theirs; the new version calls its target something else.
  d.write((doc) => { d.triage(doc).on.pattern = "0 5 * * *"; });
  d.ship(renamed);
  const up = await d.go("starter-upgrade", { name: NAME });
  assert.ok(up.plan.view.parts.some((p) => p.key === SOURCE && p.act === "keep" && p.why === "used"));
  assert.deepEqual(d.triage().run.onlyWhenOff, { source: SOURCE, target: "main-green" });
  assert.equal(d.read().watchSources[SOURCE].health.targets[0].id, "main-green");
  d.ship(before);
  await d.go("starter-upgrade", { name: NAME });
  assert.ok(d.read().watchSources[SOURCE], "nor by a version that measures nothing");
  const undo = await d.go("starter-undo", { names: [NAME] });
  assert.match(undo.summary.join(" | "), /what maintenance-health measures, which an automation that stays still asks for/);
  assert.ok(d.read().watchSources[SOURCE]);
});

test("a person who took the targets out keeps it so: an upgrade adds neither them nor a schedule that waits for one", async () => {
  const d = deployment();
  await d.go("starter-apply", APPLY);
  d.write((doc) => {
    doc.triggers = doc.triggers.filter((t) => t.on.type !== "watch");
    delete d.triage(doc).run.onlyWhenOff;
    delete doc.watchSources;
  });
  for (const ships of [wider, renamed]) {
    d.ship(ships);
    await d.go("starter-upgrade", { name: NAME });
    assert.deepEqual([d.read().watchSources, d.rule(), d.triage().run.onlyWhenOff], [undefined, undefined, undefined]);
  }
  await d.go("starter-rollback", { name: NAME });
  assert.deepEqual([d.read().watchSources, d.rule(), d.triage().run.onlyWhenOff], [undefined, undefined, undefined]);
  d.ship(more);
  await d.go("starter-upgrade", { name: NAME });
  const noon = d.read().triggers.find((t) => t.on.id === "maintenance_ci-noon");
  assert.deepEqual([noon.on.pattern, noon.run.onlyWhenOff], ["0 12 * * *", undefined], "a new schedule runs every day rather than wait for nothing");
});

test("a source a person changed stays the starter's through a roll back to a version that measures nothing", async () => {
  const d = deployment();
  d.ship(before);
  await d.go("starter-apply", APPLY);
  d.ship(now);
  await d.go("starter-upgrade", { name: NAME });
  d.write((doc) => { doc.watchSources[SOURCE].health.targets[1].max = 2; });
  await d.go("starter-rollback", { name: NAME });
  assert.equal(d.read().watchSources[SOURCE].health.targets[1].max, 2, "kept, as any entry a person changed");
  await d.go("starter-upgrade", { name: NAME });
  assert.equal(d.read().watchSources[SOURCE].health.targets[1].max, 2, "and the next upgrade knows it, where a stranger's source of that name refuses");
});

test("the triage of a target that is off looks first for the issue pi-dispatch keeps for it, by the title that issue gets", async () => {
  const d = deployment();
  await d.go("starter-apply", APPLY);
  const { describe } = makeHealthIssues({ triggersPath: d.paths.triggersPath, store: { read: async () => new Map() } });
  for (const [target, skill] of [["main-green", "ci-triage"], ["security", "cve-triage"]]) {
    const { title } = await describe({ source: SOURCE, finding: { fields: { target, value: "3", bound: "max 0" } } });
    const text = now.files.find((f) => f.path === `skills/${skill}/SKILL.md`).text.replace(/\s+/g, " ");
    const said = /Look first for the open issue whose title starts with `([^`]+)` and ends with `([^`]+)`/.exec(text);
    assert.ok(said, skill);
    assert.ok(title.startsWith(said[1]) && title.endsWith(said[2]) && said[2] === target, `${skill} looks for ${said[1]} ... ${said[2]}, and the issue is ${title}`);
    assert.match(text, /pi-dispatch keeps that issue itself, so never edit, comment on or close it/);
    assert.match(text, /link to that health issue/);
  }
});
