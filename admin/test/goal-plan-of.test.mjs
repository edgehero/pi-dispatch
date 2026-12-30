import assert from "node:assert/strict";
import { test } from "node:test";
import { hrefOf } from "../src/console/addresses.mjs";
import { pageQueryString, parsePageQuery } from "../src/console/pages.mjs";
import { drawGoals, ENDS, ID, BARE_GOAL as NEW, SAMPLE, ago, bareGoal } from "./helpers/goals-goldens.mjs";

// Issue #1724: a new goal opens with the ways to its first task, and Plan its tasks opens New task with the goal, its project and its day filled in.

const panel = (html, id) => { const from = html.indexOf(`<section id="${id}"`); return from < 0 ? "" : html.slice(from, html.indexOf("</section>", from)); };
const said = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();
const page = async (over, opts = {}) => (await drawGoals("goal", { query: `id=${NEW}`, sample: bareGoal(over), ...opts })).html;

test("a goal that was just made opens with Plan its tasks, Give it a task and Undo", async () => {
  const html = await page();
  const just = panel(html, "p-wgp-just");
  assert.match(said(just), /Just made It has no tasks yet, so nothing says when it is completed\. Plan its tasks Give it a task Undo/);
  assert.ok(just.includes(`href="${hrefOf("task-new", { goal: "1", of: NEW, project: "api" }).replaceAll("&", "&amp;")}"`), just);
  assert.match(just, /data-action="goal-unmake"/);
  assert.doesNotMatch(said(panel(html, "p-wgp-needs")), /What it still needs/, "not said twice");
  assert.match(said(panel(html, "p-wgp-rest")), /Plan its tasks several at once Give it a task/);
});

test("where no project of it keeps a roadmap it says so instead of that it has no tasks, and leads to that roadmap", async () => {
  const sample = (made, off) => ({ ...bareGoal({ ...made, projects: ["api", "web"] }), projects: SAMPLE.projects.map((p) => (off.includes(p.id) ? { ...p, roadmap: { mode: "off" } } : p)) });
  const just = async (made, off) => panel((await drawGoals("goal", { query: `id=${NEW}`, sample: sample(made, off) })).html, "p-wgp-just");
  const both = await just({}, ["api", "web"]);
  assert.match(said(both), /Just made api and web keep no roadmap, so what the goal needs there is not known\. Open the roadmap Undo$/);
  assert.ok(both.includes(`href="${hrefOf("project-roadmap", { id: "api" })}"`));
  const old = { made: { at: ago(3), by: "sam", role: "person" } };
  assert.match(said(await just(old, ["web"])), /What it still needs web keeps no roadmap, so what the goal needs there is not known\. Plan its tasks Give it a task$/, "the other one can have tasks");
});

test("a roadmap that waits for its first update is no missing roadmap: it says so, and the tasks can be planned", async () => {
  const sample = { ...bareGoal({ projects: ["api"] }), roadmaps: { ...SAMPLE.roadmaps, api: { current: null, facts: null } } };
  const just = panel((await drawGoals("goal", { query: `id=${NEW}`, sample })).html, "p-wgp-just");
  assert.match(said(just), /The roadmap of api waits for its first update, so what the goal needs there is not known\. Plan its tasks Give it a task Undo$/);
});

test("a day later it says that it has no tasks and has no Undo; a goal with a task has neither, and a reader who changes nothing no button", async () => {
  const older = said(panel(await page({ made: { at: ago(3), by: "sam", role: "person" } }), "p-wgp-just"));
  assert.match(older, /It has no tasks It has no tasks yet/);
  assert.doesNotMatch(older, /Undo/);
  assert.equal(said(panel((await drawGoals("goal", { query: `id=${ID.exports}` })).html, "p-wgp-just")), "");
  for (const more of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.equal(said(panel(await page({}, more), "p-wgp-just")), "", JSON.stringify(more));
  const [id, sample, told] = ENDS.said;
  assert.doesNotMatch((await drawGoals("goal", { query: `id=${id}`, sample, told })).html, /Plan its tasks/, "nor one whose work is done");
});

test("the address names the goal only on the form of several tasks", () => {
  const q = (s) => parsePageQuery("task-new", new URLSearchParams(s));
  assert.deepEqual(q(`goal=1&project=api&of=${NEW}`).query, { goal: true, project: "api", of: NEW });
  assert.deepEqual(q(pageQueryString("task-new", q(`goal=1&project=api&of=${NEW}`).query)).query, { goal: true, project: "api", of: NEW });
  for (const bad of [`of=${NEW}`, "goal=1&of=x%20y"]) assert.ok(q(bad).refusal, bad);
});
