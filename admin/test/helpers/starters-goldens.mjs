/**
 * The starters pages (issue #1359, #1324, the WorkAutomations card's starters) in the states the card draws, through the console's
 * own page load and render, over a real deployment the real apply wrote: kept at `/srv/pi` under a temp folder (`rootedFs`), so
 * every path and digest a page shows is the same on every run.
 *
 *   dev-light       applied from 5.7.9, then edited here (a flow and the comment part's cap); this release is 5.8.0, whose copy
 *                   differs (fix costs more, tidy goes, ci-note comes, review is offered); build3's doctor read other files
 *   docs            applied on the folder alone, up to date
 *   founder-weekly  applied by 5.6.0's writer: a version 1 ledger, whose files the frozen record knows, so it offers its record
 *   oncall          from a GitHub repository at one commit
 *   nightly         from a folder, by 5.6.0's writer: a version 1 ledger of an outside starter, Not known
 *
 * The world `desk` is the same with a person's own words in the page docs keeps, and a release whose docs changes that page.
 *
 * The world is made on first use, and the temp folder helper is loaded then: a module that imports it at its top starts the test
 * runner in a process that only draws.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { BUILTIN_STARTERS_DIR, builtinStarters, readAppliedStarterFiles, readStarterFolder, starterFilesDigestOf, starterFromFiles } from "@edgehero/pi-dispatch/starter-format";
import { readTriggers } from "../../src/read-model.mjs";
import { createStarterActions } from "../../src/starter-apply.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { rootedFs } from "./rooted-fs.mjs";
import { tempDir } from "./temp-dir.mjs";

export const STARTERS_ROOT = "/srv/pi";
const ROLES = { default: { strong: { model: "anthropic/claude-sonnet-5-5" }, cheap: { candidates: ["openrouter/qwen/qwen3-coder", "ollama/qwen3:8b"] } } };
const IMAGE = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
const HOUR = 3_600_000;
/** The commit oncall was applied at, and a newer one a person types. */
export const ONCALL_COMMIT = "4f21a9e0d3b7c6e5a10b2c8d9e7f6a5b4c3d2e1f";

/** dev-light as a later release ships it: fix costs more, tidy goes, ci-note comes, review is offered (`starter-upgrade.test.mjs`'s). */
export function laterDevLight() {
  const files = readStarterFolder(join(BUILTIN_STARTERS_DIR, "dev-light")).files.filter((f) => !f.path.startsWith("skills/tidy/")).map((f) => ({ ...f }));
  const doc = JSON.parse(files.find((f) => f.path === "starter.json").text);
  doc.parts = doc.parts.filter((p) => p.key !== "tidy").map((p) => (p.key === "fix" ? { ...p, trigger: { ...p.trigger, run: { ...p.trigger.run, maxCostUsd: "4" } } } : p));
  doc.parts.push({ key: "ci-note", where: "folder", trigger: { on: { type: "cron", pattern: "0 7 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "ci-note", task: "Sort yesterday's CI failures.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.5" } } });
  doc.parts.push({ key: "review", where: "repo", optional: true, trigger: { on: { type: "label", any: ["pi:review"] }, run: { kind: "{{forge}}", flow: "review", skillsDir: "{{skillsDir}}", model: "role:strong", maxCostUsd: "2" } } });
  doc.egressNeeds = [...(doc.egressNeeds ?? []), "registry.npmjs.org"];
  files.find((f) => f.path === "starter.json").text = `${JSON.stringify(doc, null, 2)}\n`;
  const fix = files.find((f) => f.path === "skills/fix/SKILL.md");
  fix.text = fix.text.replace(/300/g, "200");
  files.push({ path: "skills/ci-note/SKILL.md", text: "---\nname: ci-note\ndescription: Sort yesterday's CI failures into one note, each with the commit that brought it.\n---\n\nRead the failed runs of the last day and write one note.\n" });
  files.push({ path: "skills/review/SKILL.md", text: "---\nname: review\ndescription: A first review of a new pull request, serious problems only.\n---\n\nComment on serious problems only, at most five times.\n" });
  const got = starterFromFiles(files);
  assert.ok(got.doc, got.refused);
  return { name: "dev-light", doc: got.doc, files: got.files };
}

/** oncall, a starter from a repository: two parts on a folder, its skill and its README. */
const ONCALL = Object.freeze({
  "starter.json": `${JSON.stringify({ version: 1, name: "oncall", label: "On call notes", summary: "Reads each alert and writes what to check first.", does: ["Each morning it reads the night's alerts and writes one note of what to check first."], typicalDayUsd: "0.5", cap: { dayUsd: "2" }, roles: ["cheap"], where: ["folder"], parts: [{ key: "morning", where: "folder", trigger: { on: { type: "cron", pattern: "0 6 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "page-oncall", task: "The night's alerts, in one note.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.5" } } }] }, null, 2)}\n`,
  "README.md": "# On call notes\n\nReads each alert and writes what to check first. It changes nothing.\n",
  "skills/page-oncall/SKILL.md": "---\nname: page-oncall\ndescription: Read the alert, look at the last release, and write what to check first.\n---\n\nWrite one note.\n",
});
/** A ustar archive of the files under one root folder, as codeload serves one. */
function tarOf(files, root = "starters-4f21a9e") {
  const blocks = [];
  for (const [name, text] of Object.entries(files).map(([p, t]) => [`${root}/${p}`, t])) {
    const body = Buffer.from(text);
    const header = Buffer.alloc(512);
    header.write(name.slice(0, 100), 0);
    header.write("0000644\0", 100);
    header.write("0000000\0", 108);
    header.write("0000000\0", 116);
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    header.write("00000000000\0", 136);
    header.write("        ", 148);
    header.write("0", 156);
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
export const oncallFetch = async () => new Response(gzipSync(tarOf(ONCALL)), { status: 200 });

/** nightly, a starter in a folder of its own: one schedule on a folder. */
const NIGHTLY = Object.freeze({
  "starter.json": `${JSON.stringify({ version: 1, name: "nightly", label: "Nightly notes", summary: "A note of the day's changes, each night.", typicalDayUsd: "0.1", cap: { dayUsd: "1" }, roles: ["cheap"], where: ["folder"], parts: [{ key: "note", where: "folder", trigger: { on: { type: "cron", pattern: "0 22 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "note", task: "The day's changes, in one note.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.1" } } }] }, null, 2)}\n`,
  "skills/note/SKILL.md": "---\nname: note\ndescription: One note of the day's changes in the folder.\n---\n\nWrite one note.\n",
});
/** The words a person gave the page docs keeps, which a viewer never reads. */
export const DOCS_DESK_WORDS = "Our own words for the steward: release notes first, and nothing goes out on a Friday.";
/** docs as a later release ships it: its page holds more a day, in words of its own. */
function laterDocs() {
  const files = readStarterFolder(join(BUILTIN_STARTERS_DIR, "docs")).files.map((f) => ({ ...f }));
  const doc = JSON.parse(files.find((f) => f.path === "starter.json").text);
  doc.residents.steward.entry = { ...doc.residents.steward.entry, purpose: "A page of the docs sweeps, audits and the pages that link nowhere.", dayHoldUsd: "0.30" };
  files.find((f) => f.path === "starter.json").text = `${JSON.stringify(doc, null, 2)}\n`;
  const got = starterFromFiles(files);
  assert.ok(got.doc, got.refused);
  return { name: "docs", doc: got.doc, files: got.files };
}

/**
 * The built-ins with founder-weekly as 5.6.0 shipped it: the one whose version 1 ledger is current and offers its Record. #1264
 * changed every built-in's README and #1778 one of its skills, so the files of then are kept as fixtures.
 */
function builtinsOfThen() {
  const THEN = ["README.md", "skills/state-of-things/SKILL.md"];
  const then = (path) => fs.readFileSync(new URL(`../fixtures/starters/founder-weekly-5.6.0/${path}`, import.meta.url), "utf8");
  return builtinStarters().map((s) => {
    if (s.name !== "founder-weekly") return s;
    const got = starterFromFiles(readStarterFolder(join(BUILTIN_STARTERS_DIR, s.name)).files.map((f) => (THEN.includes(f.path) ? { ...f, text: then(f.path) } : f)));
    assert.ok(got.doc, got.refused);
    return { ...s, doc: got.doc, files: got.files };
  });
}

const worlds = new Map();
/**
 * The deployment, made once per `kind`: `start` as above; `upgraded`, the same after dev-light's upgrade to 5.8.0 (its `.previous/`
 * kept for Roll back). Answers `{ actions, fs, paths, starters, hostLoads }`, `starters` the console's own page read (`cli.mjs`
 * `pageDeps.starters`).
 */
export async function startersWorld(kind = "start") {
  if (worlds.has(kind)) return worlds.get(kind);
  const dir = tempDir("pd-starters-golden-");
  const rooted = rootedFs(dir, STARTERS_ROOT);
  fs.mkdirSync(join(dir, "deploy"));
  for (const folder of ["web", "docs", "notes", "ops", "site", "lab"]) fs.mkdirSync(join(dir, folder, ".git"), { recursive: true });
  for (const [path, text] of Object.entries(NIGHTLY)) {
    fs.mkdirSync(join(dir, "incoming", "nightly", path, ".."), { recursive: true });
    fs.writeFileSync(join(dir, "incoming", "nightly", path), text);
  }
  // A starter in a folder of its own, not applied: what From a folder or GitHub previews.
  fs.mkdirSync(join(dir, "incoming", "tiny", "skills", "night"), { recursive: true });
  fs.writeFileSync(join(dir, "incoming", "tiny", "starter.json"), `${JSON.stringify({ version: 1, name: "tiny", label: "Tiny nights", summary: "A nightly pass over the folder.", typicalDayUsd: "0.1", cap: { dayUsd: "1" }, roles: ["cheap"], where: ["folder"], parts: [{ key: "night", where: "folder", trigger: { on: { type: "cron", pattern: "0 3 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "night", task: "A nightly pass.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "0.1" } } }] }, null, 2)}\n`);
  fs.writeFileSync(join(dir, "incoming", "tiny", "skills", "night", "SKILL.md"), "---\nname: night\ndescription: A nightly pass over the folder, which changes nothing it is not asked to.\n---\n\nLook at the folder once, and write one line.\n");
  const paths = { triggersPath: `${STARTERS_ROOT}/deploy/triggers.json`, projectsFile: `${STARTERS_ROOT}/deploy/projects.json`, scopedLimitsPath: `${STARTERS_ROOT}/deploy/scoped-limits.json` };
  rooted.writeFileSync(paths.triggersPath, `${JSON.stringify({ version: 17, modelRoles: ROLES, triggers: [] }, null, 2)}\n`);
  let t = NOW - 18 * 24 * HOUR;
  const base = { paths, fs: rooted, now: () => t, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [IMAGE] }] }), workerName: "mini1" };
  const person = { surface: "console", role: "operator" };
  const confirm = async (a, op, body) => {
    const out = await a.preview(op, body, person);
    assert.ok(out.payload, out.refusal ?? out.unchanged);
    const res = await a.apply(out, person);
    assert.ok(res.ok, res.invalid);
  };
  const before = createStarterActions({ ...base, release: "5.7.9", builtins: builtinsOfThen });
  // founder-weekly first, by the writer 5.6.0 shipped: its ledger is rewritten as version 1, its fields alone.
  await confirm(before, "starter-apply", { starters: [{ name: "founder-weekly" }], folder: `${STARTERS_ROOT}/notes` });
  const ledgerPath = `${STARTERS_ROOT}/deploy/starters/founder-weekly/applied.json`;
  const v2 = JSON.parse(rooted.readFileSync(ledgerPath, "utf8"));
  const { release: _r, files: _f, filesDigest: _d, entries: _e, ...v1 } = v2;
  rooted.writeFileSync(ledgerPath, `${JSON.stringify({ ...v1, version: 1, at: new Date(NOW - 40 * 24 * HOUR).toISOString() }, null, 2)}\n`);
  t += 2 * 24 * HOUR;
  await confirm(before, "starter-apply", { starters: [{ name: "dev-light" }], forge: "github", repo: "acme/api", folder: `${STARTERS_ROOT}/web` });
  t += 24 * HOUR;
  await confirm(before, "starter-apply", { starters: [{ name: "docs" }], folder: `${STARTERS_ROOT}/docs` });
  t += 24 * HOUR;
  await confirm(createStarterActions({ ...base, release: "5.7.9", fetchFn: oncallFetch }), "starter-apply", { starters: [{ name: "oncall" }], source: `github:acme/starters@${ONCALL_COMMIT}`, folder: `${STARTERS_ROOT}/ops` });
  // nightly from a folder, by 5.6.0's writer too: an outside starter's version 1 ledger, whose files nothing knows.
  t += 3 * HOUR;
  await confirm(before, "starter-apply", { starters: [{ name: "nightly" }], source: `folder:${STARTERS_ROOT}/incoming/nightly`, folder: `${STARTERS_ROOT}/lab` });
  const nightlyPath = `${STARTERS_ROOT}/deploy/starters/nightly/applied.json`;
  const { release: _r2, files: _f2, filesDigest: _d2, entries: _e2, ...nightlyV1 } = JSON.parse(rooted.readFileSync(nightlyPath, "utf8"));
  rooted.writeFileSync(nightlyPath, `${JSON.stringify({ ...nightlyV1, version: 1, at: new Date(NOW - 35 * 24 * HOUR).toISOString() }, null, 2)}\n`);
  // dev-light, edited here since: a line of its answer flow, and the comment part's cap lowered.
  rooted.appendFileSync(`${STARTERS_ROOT}/deploy/starters/dev-light/skills/answer/SKILL.md`, "\nKeep it under 200 words unless the comment asks for more.\n");
  const file = JSON.parse(rooted.readFileSync(paths.triggersPath, "utf8"));
  const comment = file.triggers.findIndex((x) => x.starter === "dev-light" && x.on.type === "comment");
  file.triggers[comment].run.maxCostUsd = "0.5";
  if (kind === "desk") file.residents["docs-steward"].purpose = DOCS_DESK_WORDS;
  rooted.writeFileSync(paths.triggersPath, `${JSON.stringify(file, null, 2)}\n`);
  const later = kind === "desk" ? ["dev-light", "docs"] : ["dev-light"];
  const shipped = () => [...builtinsOfThen().filter((s) => !later.includes(s.name)), laterDevLight(), ...(kind === "desk" ? [laterDocs()] : [])];
  t = NOW - 2 * HOUR;
  const actions = createStarterActions({ ...base, release: "5.8.0", builtins: shipped, fetchFn: oncallFetch });
  if (kind === "upgraded") await confirm(actions, "starter-upgrade", { name: "dev-light" });
  t = NOW;
  // What each machine's doctor published: build3 read other files in its dev-light; mini1 holds this computer's copies; mini2's
  // record is old, so it says nothing.
  const digestOf = (name) => starterFilesDigestOf(readAppliedStarterFiles(`${STARTERS_ROOT}/deploy/starters/${name}`, { fs: rooted }).files);
  const hosts = [
    { name: "build3", state: "current", ageMs: 14 * 60_000, starters: [{ name: "dev-light", filesDigest: `sha256:77b0${"3".repeat(60)}` }, { name: "docs", filesDigest: digestOf("docs") }] },
    { name: "mini1", state: "current", ageMs: 4 * 60_000, starters: ["dev-light", "docs", "founder-weekly", "nightly", "oncall"].map((name) => ({ name, filesDigest: digestOf(name) })) },
    { name: "mini2", state: "old", ageMs: 30 * HOUR, starters: [] },
  ];
  // As `cli.mjs` reads it, with the reader's role.
  const starters = async ({ name = null, hosts: h = hosts, role = null } = {}) => {
    const view = actions.galleryView({ hosts: h });
    if (typeof name !== "string" || !view.applied.some((a) => a.name === name)) return view;
    return { ...view, appliedView: await actions.appliedView(name, { hosts: h, role }) };
  };
  const world = { actions, fs: rooted, paths, starters, hosts, hostLoads: async () => ({ hosts }) };
  worlds.set(kind, world);
  return world;
}

/** What a week of each rule came to, by its row: runs, and what they cost. */
const WEEKS = Object.freeze([[1, 0.62], [9, 12.4], [14, 3.1], [7, 1.2], [6, 2.35], [1, 0.4]]);
/** The deployment those files are of: its projects, its rules with their week, and its always-on automations, one of them the Assistant. */
export function snapshotOf(world, { assistant = true } = {}) {
  const read = (path) => { try { return JSON.parse(world.fs.readFileSync(path, "utf8")); } catch { return {}; } };
  const raw = read(world.paths.triggersPath), projects = read(world.paths.projectsFile).projects ?? [];
  const { triggers } = readTriggers({ triggersPath: world.paths.triggersPath, projects, fs: world.fs });
  const rows = [...Object.keys(raw.residents ?? {}).map((name) => ({ name, entry: raw.residents[name], status: null })), ...(assistant ? [{ name: "assistant", entry: { console: true, worker: "mini1" }, status: null }] : [])];
  const list = { rows: (triggers ?? []).map((trigger) => { const [n, usd] = WEEKS[trigger.index % WEEKS.length]; return { index: trigger.index, trigger, stats: { weekRuns: n, runs30d: n * 4, weekCost: { class: "metered", usd, floor: false } }, recent: [], nextFire: null, lastRun: null }; }) };
  return { snapshot: { projects: { projects }, triggers: { triggers, modelRoles: raw.modelRoles }, residents: { state: "read", rows }, doctor: { hosts: [{ name: "mini1", ageMs: 240_000, checks: [{ id: "github.app", level: "ok" }] }] } }, list };
}

/** Page `page` (`starters`, `starter` or `automation`) of `world` as `role` reads it, on a console that takes changes or not. */
export async function startersPage(page, { kind = "start", query = "", role = "operator", readOnly = false, fleet = {}, assistant = true, none = false, starters = null } = {}) {
  const world = await startersWorld(kind);
  const parsed = parsePageQuery(page, query);
  const { snapshot, list } = snapshotOf(world, { assistant });
  const deps = { now: () => NOW, fleet: { snapshot: async () => snapshot, parkedCount: async () => 0, ...fleet }, triggerList: async () => list, starters: starters ?? (none ? async (asked) => ({ ...(await world.starters(asked)), applied: [] }) : world.starters), hostLoads: world.hostLoads };
  const data = await loadPageData(page, parsed.query, deps, { role, readOnly });
  const name = role === "operator" ? "ops" : role === "viewer" ? "watcher" : "bot";
  const out = await renderPage(page, { data, query: parsed.query, session: { role, name }, readOnly });
  assert.equal(out.status, 200, `${page}?${query}`);
  return String(out.html);
}

export const STARTERS_DRAW = Object.freeze({
  // /automation/starters: what is applied with the five states, the nine, one from outside and the Assistant's card.
  "starters-states.operator": () => startersPage("starters"),
  // One kind, on a deployment that has none yet and no Assistant.
  "starters-first.operator": () => startersPage("starters", { query: "kind=text", none: true, assistant: false }),
  // One from outside, the rest that is asked before it is read.
  "starters-place.operator": () => startersPage("starters", { query: `from=folder:${STARTERS_ROOT}/incoming/tiny` }),
  "starters-states.viewer": () => startersPage("starters", { role: "viewer" }),
  // A starter's own page: dev-light applied, with its upgrade to 5.8.0 file by file and part by part, and no step kept yet.
  "starter-upgrade.operator": () => startersPage("starter", { query: "name=dev-light" }),
  "starter-upgrade.viewer": () => startersPage("starter", { query: "name=dev-light", role: "viewer" }),
  // After the upgrade: Roll back, one step.
  "starter-back.operator": () => startersPage("starter", { kind: "upgraded", query: "name=dev-light" }),
  // An outside starter's version 1 ledger: Not known.
  "starter-unknown.operator": () => startersPage("starter", { query: "name=nightly" }),
  // A built-in one's: its files are the frozen record's, so it is up to date, and offers its record.
  "starter-record.operator": () => startersPage("starter", { query: "name=founder-weekly" }),
  // A page a person gave words of their own, which a newer copy changes: the operator reads both, a viewer neither.
  "starter-desk.operator": () => startersPage("starter", { kind: "desk", query: "name=docs" }),
  "starter-desk.viewer": () => startersPage("starter", { kind: "desk", query: "name=docs", role: "viewer" }),
  // One from a repository: its digest and a newer commit typed here.
  "starter-outside.operator": () => startersPage("starter", { query: "name=oncall" }),
  // Not applied: its README, parts, the apply form and its files.
  "starter-apply.operator": () => startersPage("starter", { query: "name=marketing" }),
  "starter-apply.viewer": () => startersPage("starter", { query: "name=marketing", role: "viewer" }),
  // One whose label and phrase start something already.
  "starter-taken.operator": () => startersPage("starter", { query: "name=dev-team" }),
  "starter-readonly.operator": () => startersPage("starter", { query: "name=dev-light", readOnly: true }),
});
export const STARTERS_PANEL_STATES = Object.freeze(Object.keys(STARTERS_DRAW));
