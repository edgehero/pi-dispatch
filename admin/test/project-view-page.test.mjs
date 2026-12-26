import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { PROJECT_VIEW_SOURCES } from "@edgehero/pi-dispatch/project-view";
import { projectViewKeys } from "@edgehero/pi-dispatch/project-view-store";
import { CHAT_TOOLS, inputRefusal } from "../src/chat-service.mjs";
import { PAGES } from "../src/console/pages.mjs";
import { DEFAULT_VIEW_ENTRY } from "../src/console/project-view-draw.mjs";
import { drawProjectViewPreview, loadProjectViews, projectViewEntry } from "../src/console/project-view-page.mjs";
import { PROJECT_VIEW_TOOL_WORDS, projectViewsPage } from "../src/project-views.mjs";
import { executeToolAction } from "../src/tool-actions.mjs";
import { VIEWS_NOW, VIEW_SPECS, VIEW_STATE, viewDeps } from "./helpers/project-view-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1328, `INT-PROJECT-VIEW`: what a page that draws a project's views loads, for whom, and the fleet chat's and an agent's tools.
// The tools' test is gated on VALKEY_TEST_URL.
const url = process.env.VALKEY_TEST_URL;
const skip = url ? false : "needs VALKEY_TEST_URL";

test("a load for anyone but an operator holds no word of a view, its author or its repository's files; a live one does, and the drawing keeps them", async () => {
  const deps = { ...await viewDeps(), projectViews: { read: async () => ({ ...VIEW_STATE, files: { ...VIEW_STATE.files, refused: [{ file: "Say hello.json", why: "name" }] } }) } };
  const load = (who) => loadProjectViews(deps, { project: "web", who, now: VIEWS_NOW, snapshot: deps.snapshot, wanted: (s) => s.views.map((v) => v.spec) });
  const words = /Exports migration|Which task|Which part of the migration|"sam"|Say hello|Date format/;
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }]) {
    const got = await load(who);
    assert.doesNotMatch(JSON.stringify(got), words, JSON.stringify(who));
    assert.deepEqual([got.projectViews.views.length, got.projectViews.default], [VIEW_STATE.views.length, "lag"], "the views themselves are there");
  }
  for (const who of [{ role: "operator" }, { live: true }]) assert.match(JSON.stringify(await load(who)), /Exports migration/, JSON.stringify(who));
});

test("the view a page opens: the address's, else the project's choice, else the built-in board; one that is gone is no other's", () => {
  assert.equal(projectViewEntry(VIEW_STATE).id, "lag");
  assert.equal(projectViewEntry(VIEW_STATE, "task-table").id, "task-table");
  for (const id of ["gone", "constructor", "__proto__"]) assert.equal(projectViewEntry(VIEW_STATE, id), null, id);
  assert.equal(projectViewEntry(VIEW_STATE, "work-board"), DEFAULT_VIEW_ENTRY);
  for (const state of [{ unread: true }, null, { views: [], default: null }, { views: [], default: null, missingDefault: "lag" }]) assert.equal(projectViewEntry(state), DEFAULT_VIEW_ENTRY);
});

test("views that were not read, or not understood, are said and never an empty list", async () => {
  const deps = await viewDeps();
  const at = { project: "web", who: { role: "operator" }, now: VIEWS_NOW, snapshot: deps.snapshot };
  assert.deepEqual((await loadProjectViews(deps, at)).projectViews, { unread: true });
  assert.deepEqual((await loadProjectViews({ ...deps, projectViews: { read: async () => ({ unread: true }) } }, { ...at, who: { role: "agent" } })).projectViews, { unread: true });
  assert.equal(projectViewsPage({ newer: true, proposals: { list: [] } }, null).wrong, "newer");
  assert.equal(projectViewsPage({ corrupt: true, proposals: { list: [] } }, null).wrong, "corrupt");
  assert.equal(projectViewsPage({ views: [], default: null, repository: null, proposals: { corrupt: true } }, null).proposals, null);
});

test("a view drawn for a preview has a few rows and never holds the preview up: what is late leaves it out", async () => {
  const deps = await viewDeps();
  const html = String(await drawProjectViewPreview(deps, "web", VIEW_SPECS.work[1], { pages: PAGES }));
  assert.match(html, /Exports migration/);
  assert.match(html.replace(/<[^>]+>/g, ""), /2 more match this view/);
  assert.equal(await drawProjectViewPreview({ ...deps, fleet: { ...deps.fleet, snapshot: () => new Promise(() => {}) } }, "web", VIEW_SPECS.work[1], { pages: PAGES, ms: 20 }), null);
  assert.equal(await drawProjectViewPreview({ ...deps, fleet: { ...deps.fleet, snapshot: async () => { throw new Error("down"); } } }, "web", VIEW_SPECS.work[1], { pages: PAGES }), null);
});

test("the fleet chat's tool takes every spec the validator takes, and no field besides", () => {
  const tool = CHAT_TOOLS.find((t) => t.name === "dispatch_view_propose");
  for (const e of Object.values(VIEW_SPECS).flat()) assert.equal(inputRefusal(tool.input, { project: "web", spec: JSON.parse(JSON.stringify(e.spec)) }), null, e.id);
  assert.match(inputRefusal(tool.input, { project: "web", spec: { id: "a", layout: "table", source: "work", html: "<b>" } }), /html is not one/);
  assert.match(inputRefusal(tool.input, { project: "web", spec: { id: "a", layout: "table", source: "work", filter: { __proto__x: "a" } } }), /is not one/);
  for (const [id, s] of Object.entries(PROJECT_VIEW_SOURCES)) for (const f of [id, ...Object.keys(s.filter), ...s.groupBy]) assert.ok(PROJECT_VIEW_TOOL_WORDS.includes(f), `${id}.${f} is told`);
});

test("through the tools an agent and the fleet chat propose, each under its own kind, and neither opens a project with what is only proposed", { skip }, async (t) => {
  const redis = makeRedisClient(url, {});
  const P = "views-tools";
  const clear = () => redis.del(...Object.values(projectViewKeys(P)));
  await clear();
  t.after(async () => { await clear(); redis.disconnect(); });
  const dir = tempDir("pview-tools-");
  const paths = { valkeyUrl: url, logsDir: join(dir, "logs"), projectsFile: join(dir, "projects.json"), triggersPath: join(dir, "triggers.json") };
  mkdirSync(paths.logsDir);
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: P, members: ["github:acme/web"] }] }));
  const run = (name, params, over = {}) => executeToolAction(name, params, {}, { paths, env: {}, grantsEnv: {}, granted: true, fleet: { dispose: async () => {} }, actor: { name: "planner", role: "agent", session: null }, ...over });
  const spec = { id: "lag", layout: "counts", source: "work", title: "Secret words" };
  await assert.rejects(run("dispatch_view_propose", { project: P, spec }, { granted: false }), /PI_DISPATCH_AGENT_WRITES/);
  assert.equal((await run("dispatch_view_propose", { project: P, spec })).applied !== false, true);
  assert.equal((await run("dispatch_view_propose", { project: P, spec })).unchanged, true);
  await run("dispatch_view_propose", { project: P, spec: { ...spec, limit: 3 } }, { forPerson: "sam", asked: "fleet-chat:1" });
  const kept = JSON.parse(await redis.get(projectViewKeys(P).proposals)).list;
  assert.deepEqual(kept.map((r) => r.by), [{ kind: "chat" }, { kind: "agent", name: "planner" }]);
  await assert.rejects(run("dispatch_view_default", { project: P, view: "lag" }), /only proposed/);
  await assert.rejects(run("dispatch_view_propose", { project: P, spec: { ...spec, filter: { milestone: "x" } } }), /milestone/);
  assert.equal(await redis.get(projectViewKeys(P).views), null, "nothing adopted was written");
  const rows = readdirSync(paths.logsDir, { recursive: true }).filter((f) => String(f).endsWith(".jsonl")).map((f) => readFileSync(join(paths.logsDir, String(f)), "utf8")).join("");
  assert.match(rows, /project-view-propose/);
  assert.doesNotMatch(rows, /Secret words/, "no audit row holds a word of a spec");
});
