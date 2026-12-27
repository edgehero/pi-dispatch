import assert from "node:assert/strict";
import { test } from "node:test";
import { PROJECT_VIEW_SOURCES } from "@edgehero/pi-dispatch/project-view";
import { projectViewSnapshot } from "../src/console/project-view-snapshot.mjs";
import { RUNS, VIEWS_NOW, VIEW_ROADMAP, run, spec, viewDeps, viewOf } from "./helpers/project-view-goldens.mjs";
import { MANY_TITLES } from "./helpers/task-goldens.mjs";

// Issue #1329: what a custom view's page is given. The same closed snapshot for every reader, from the agent's copy, with no word anyone wrote.

const PAGE = { resident: "triage", name: "deps.html" };
const SOURCES = Object.keys(PROJECT_VIEW_SOURCES).filter((s) => s !== "resident");
const custom = (source, more = {}) => spec("deps", { layout: "custom", source, page: PAGE, ...more });
const of = async (s, role = "operator", opts = {}) => projectViewSnapshot(s, await viewOf(role, [s], opts));

test("a page gets the same numbers whoever watches, live or not, and each value in its own type", async () => {
  const deps = await viewDeps();
  for (const source of SOURCES) {
    const s = custom(source);
    const got = await of(s, "operator", { deps });
    assert.deepEqual([got.type, got.v, got.source, got.at, got.state], ["pi-dispatch.snapshot", 1, source, new Date(VIEWS_NOW).toISOString(), "read"]);
    assert.ok(got.rows.length > 0 && got.total === got.rows.length && got.cut === undefined, source);
    for (const [role, live] of [["viewer", false], ["agent", false], ["operator", true], ["viewer", true]]) assert.deepEqual(await of(s, role, { deps, live }), got, `${source} for ${role}`);
    const columns = Object.keys(PROJECT_VIEW_SOURCES[source].columns);
    for (const row of got.rows) for (const key of Object.keys(row)) assert.ok(key !== "title" && columns.includes(key), `${source}.${key}`);
  }
  const tasks = (await of(custom("work"), "operator", { deps })).rows;
  assert.deepEqual(tasks.find((r) => r.item === "github:acme/web#521"), { item: "github:acme/web#521", lane: "review", repository: "github:acme/web", checks: "pending", review: "none", followUp: "none", ask: "none", flow: "fix", trigger: "row 2", pull: "PR #529", runs: 1, spent: 0.64, since: "2026-10-08T15:21:08.000Z" });
  assert.equal(tasks.find((r) => r.lane === "line").spent, null, "not known is null, and never 0");
  assert.ok(tasks.filter((r) => r.lane === "you").every((r) => ["question", "approval", "to-do", "look"].includes(r.ask)), "what waits for a person holds in the copy too");
  const plan = (await of(custom("roadmap"), "operator", { deps })).rows;
  assert.deepEqual(plan.find((r) => r.item.endsWith("#15")).dependsOn, ["github:acme/web#520"]);
  assert.ok((await of(custom("outcomes"), "operator", { deps })).rows.every((r) => !("item" in r) && !("pull" in r) && !("repository" in r)), "what an agent's copy leaves out is absent, not unknown");
});

test("no word a person or a model wrote is in it, nor a name the project does not have", async () => {
  const W = ["CANARYTITLE", "CANARYWHY", "CANARYVIEW", "CANARYMODEL", "CANARYFLOW", "canary-secret", "CANARYSAID"];
  const titles = Object.fromEntries([...Object.keys(MANY_TITLES), "github:acme/web#520", "github:acme/web#15"].map((i) => [i, W[0]]));
  const roadmap = { ...VIEW_ROADMAP, current: { ...VIEW_ROADMAP.current, roadmap: { ...VIEW_ROADMAP.current.roadmap, why: { "github:acme/web#15": W[1] } } } };
  const deps = await viewDeps({ titles, roadmap, runs: [run(1, { model: `<b>${W[3]}</b>`, flow: `${W[4]} <i>` }), run(2, { result: W[6], message: W[6] })] });
  for (const source of SOURCES) for (const role of ["operator", "agent"]) {
    const filter = source === "roadmap" ? {} : { filter: source === "runs" ? { flow: W[5] } : { trigger: W[5] } };
    for (const s of [custom(source, { title: W[2] }), custom(source, { title: W[2], ...filter })]) {
      const text = JSON.stringify(await of(s, role, { deps }));
      for (const word of W) assert.ok(!text.includes(word), `${source} as ${role}: ${word}`);
    }
  }
});

test("its filter, its order and its limit are the view's own, by an automation's name too", async () => {
  const deps = await viewDeps();
  const all = await of(custom("work"), "operator", { deps });
  const some = await of(custom("work", { filter: { trigger: "row 2" }, sort: "-since", limit: 2 }), "operator", { deps });
  assert.deepEqual([some.total, some.rows.length], [all.rows.filter((r) => r.trigger === "row 2").length, 2]);
  assert.ok(some.rows[0].since > some.rows[1].since);
  // A page of spend is split by what its spec says, and its rows keep the spec's order and not their groups'.
  const spend = await of(custom("spend", { groupBy: "flow", sort: "spent" }), "operator", { deps });
  assert.deepEqual(spend.rows, [{ group: "fix", runs: 4, spent: 1.68 }, { group: "triage", runs: 5, spent: 2.1 }]);
  assert.deepEqual((await of(custom("spend", { groupBy: "trigger" }), "operator", { deps })).rows.map((r) => r.group).sort(), ["row 1", "row 2"]);
});

test("money that is not whole is marked, as it is on Spend", async () => {
  const deps = await viewDeps({ spend: [...RUNS, run(10, { tokens: { cost: 0.1, metered: false } })], runs: [run(1), run(2, { tokens: { cost: 0.1, metered: false } })] });
  assert.ok((await of(custom("spend", { groupBy: "flow" }), "operator", { deps })).rows.some((r) => r.atLeast === true));
  const rows = (await of(custom("runs"), "operator", { deps })).rows;
  assert.deepEqual(rows.map((r) => [r.run, r.atLeast]), [["gh-v1", undefined], ["gh-v2", true]]);
});

test("a source that was not read says so and has no rows, and past 256 KiB the last rows are left out and said", async () => {
  const none = await of(custom("runs"), "operator", { deps: await viewDeps({ runs: null }) });
  assert.deepEqual([none.state, none.rows, none.total], ["unread", [], 0]);
  assert.equal(projectViewSnapshot(custom("work"), { role: "operator", now: VIEWS_NOW, query: { id: "web" }, data: {} }), null);
  const view = await viewOf("operator", [custom("runs")]);
  const [whole, cut] = [projectViewSnapshot(custom("runs"), view), projectViewSnapshot(custom("runs"), view, { max: 1500 })];
  assert.deepEqual([cut.cut, cut.total, cut.rows], [true, whole.total, whole.rows.slice(0, cut.rows.length)]);
  assert.ok(cut.rows.length > 0 && cut.rows.length < whole.rows.length && Buffer.byteLength(JSON.stringify(cut)) <= 1500);
});
