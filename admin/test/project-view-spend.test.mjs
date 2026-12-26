import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { inSlices, whole } from "../src/in-slices.mjs";
import { assembleCosts, makeProjectSpendReader, PROJECT_SPEND_KEEP_MS } from "../src/insights-assembly.mjs";
import { projectViewBody } from "../src/console/project-view-draw.mjs";
import { projectViewModel, spendFigures, spentText } from "../src/console/project-view-sources.mjs";
import { PAID_DIMENSIONS, paidSum, paidTables } from "../src/spend-data.mjs";
import { paidOf } from "@edgehero/pi-dispatch/spend-money";
import { makeLocalRunIndex, readRunsPage, scanRunRecords, scanRunRecordsInSlices } from "../src/read-model.mjs";
import { pricing, run, spec, viewDeps, viewOf, VIEWS_NOW } from "./helpers/project-view-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1328: what a project's own view of its spend adds up to. A figure is folded from runs by the Spend page's own rules, in every
// layout, so nothing is dropped where several models, spellings or kinds of money meet in one group; and it is read once for everybody.

const text = (h) => String(h).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const call = (provider, model, cost) => ({ provider, model, calls: 1, input: 10, output: 5, cacheRead: 0, cacheWrite: 0, total: 15, cost });
const usage = (...models) => ({ models });
/** A run's calls, and what they cost together, as a record says both. */
const used = (...models) => ({ usage: usage(...models), tokens: { cost: models.reduce((n, m) => n + m.cost, 0), metered: true } });
const RUNS = Object.freeze([
  run(2, { ...used(call("anthropic", "alpha", 5)) }),
  run(4, { ...used(call("anthropic", "beta", 3)) }),
  run(6, { ...used(call("anthropic", "alpha", 1), call("anthropic", "beta", 2)) }),
  run(1, { flow: "none", ...used(call("openrouter", "alpha", 7)) }),
  run(3, { flow: undefined, target: "acme/api#131", ...used(call("anthropic", "gamma", 4)) }),
]);
/** A run that measured nothing, one refused before it reached a model, one a plan paid for, and one with calls past the ledger's names. */
const UNMETERED = run(8, { tokens: null, usage: undefined });
const REFUSED = run(10, { tokens: null, usage: undefined, exitCode: null, budgetReserved: false, outcome: "policy", reason: "budget-exceeded" });
const PLANNED = run(12, { ...used(call("sub", "alpha", 0)) });
const MANY = run(14, { ...used(call("anthropic", "alpha", 2), call("other", "other", 6)) });
/** Issue #1606: one the credit of a plan paid for, of two models, so each must have its own part of it. */
const CREDITED = run(36, { ...used(call("anthropic", "alpha", 3), call("anthropic", "beta", 1)), dollars: null, planCredit: { login: "claude-a", start: 1, end: 2, reservedMicros: 5_000_000, settledMicros: 4_000_000, basis: "metered" } });
const SUBS = [{ id: "team", vendor: "Acme", provider: "sub", models: ["*"], price: { amount: 90, currency: "USD", per: "month" } }];

/** A deployment with these records on disk, its reader as the console wires it, and Spend's own answer for a filter. */
async function deployment(records, { subscriptions = null, project = "web" } = {}) {
  const logsDir = tempDir("pd-1328-spend-");
  for (const r of records) nodeFs.writeFileSync(join(logsDir, `${r.jobId}.json`), JSON.stringify(r));
  const subscriptionsPath = join(logsDir, "subscriptions");
  if (subscriptions !== null) nodeFs.writeFileSync(subscriptionsPath, JSON.stringify({ version: 1, subscriptions }));
  const paths = { logsDir, triggersPath: join(logsDir, "none"), subscriptionsPath };
  const read = makeProjectSpendReader({ paths, pricing, now: () => VIEWS_NOW });
  const deps = { ...(await viewDeps()), projectSpend: read };
  return {
    paths, read, deps,
    page: (filter = {}) => { const got = assembleCosts(paths, "30d", { ...filter, project, pricing, nowMs: VIEWS_NOW }); assert.ok(got.fold, JSON.stringify(got)); return got.records; },
    async draw(s, role = "operator") { const view = await viewOf(role, [s], { deps }); return { words: text(projectViewBody(s, view)), m: projectViewModel(s, view) }; },
  };
}
const spend = (layout, over) => spec("money", { layout, source: "spend", ...over });

test("a spend view in every layout draws all of a group's money: several models of one group, one model of two providers, a run of both", async () => {
  const d = await deployment(RUNS);
  const both = { filter: { model: ["alpha", "beta"] } };
  for (const role of ["operator", "viewer", "agent"]) {
    const drawn = async (layout, over) => (await d.draw(spend(layout, over), role)).words;
    assert.match(await drawn("counts", { groupBy: "flow", ...both }), /fix \$11\.00 3 runs/, role);
    assert.match(await drawn("table", { groupBy: "flow", ...both }), /fix 3 \$11\.00/, role);
    assert.match(await drawn("matrix", { rows: "flow", cols: "repository", ...both }), /fix \$11\.00 3 runs/, role);
    assert.match(await drawn("counts", { groupBy: "repository", filter: { model: "alpha" } }), /acme\/web \$13\.00 3 runs/, `${role}: two providers of one model`);
    assert.match(await drawn("counts", { groupBy: "model" }), /alpha \$13\.00 3 runs beta \$5\.00 2 runs/, role);
    // A run of two models is one run of the whole and stands under each: the whole is said, and why the groups do not add up.
    assert.match(await drawn("counts", { groupBy: "model" }), /In all \$22\.00 in 5 runs\. A run that used several models is counted under each/, role);
    assert.match(await drawn("matrix", { rows: "flow", cols: "model" }), /fix \$6\.00 2 runs \$5\.00 2 runs/, role);
  }
});

test("a view's figures are the Spend page's own for the same runs, whatever it is grouped by", async () => {
  const settled = run(30, { usage: usage(call("anthropic", "alpha", 1.0000004)), dollars: { settledMicros: 1_250_000, reservedMicros: 2_000_000, basis: "metered" } });
  const atReservation = run(32, { tokens: { cost: 0, metered: false }, usage: usage(), dollars: { settledMicros: 2_000_000, reservedMicros: 2_000_000, basis: "floor" } });
  const half = run(34, { usage: usage(call("anthropic", "alpha", 2), call("sub", "beta", 3)), tokens: { cost: 5, metered: true } });
  const d = await deployment([...RUNS, UNMETERED, REFUSED, PLANNED, MANY, CREDITED, settled, atReservation, half, run(16, { project: "api" }), run(18, { target: "acme/Web#2", ...used(call("anthropic", "alpha", 9)) }), run(20, { kind: "gitlab", ...used(call("anthropic", "alpha", 11)) }), run(22, { v: 99 }), run(24, { endedAt: new Date(VIEWS_NOW + 60_000).toISOString() })], { subscriptions: SUBS });
  const opts = { subscriptions: SUBS, pricing };
  const same = async (filter, page) => {
    for (const over of [...["flow", "day", "repository", "trigger", "model"].map((groupBy) => ({ layout: "counts", groupBy })), { layout: "matrix", rows: "flow", cols: "model" }, { layout: "table", groupBy: "flow", limit: 1 }]) {
      const { layout, ...rest } = over;
      const { m, words } = await d.draw(spend(layout, { ...rest, ...(Object.keys(filter).length === 0 ? {} : { filter }) }));
      const at = JSON.stringify([over, filter]);
      const { byModel, ...sum } = m.sum;
      assert.deepEqual(sum, page, at);
      assert.ok(words.includes(`In all ${spentText(page)} in ${page.runs} ${page.runs === 1 ? "run" : "runs"}.`), at);
      // And its groups are the same money: they add up to it, a run of several models once for each.
      if (layout !== "matrix" || filter.model === undefined) for (const key of ["paidMicros", "planListMicros", "creditMicros"]) assert.equal(m.groups.flatMap((g) => g.rows).reduce((n, r) => n + (r.item[key] ?? 0), 0), page[key] ?? 0, `${at}: its groups`);
    }
  };
  await same({}, paidOf(d.page(), opts));
  await same({ flow: "fix" }, paidOf(d.page({ flow: "fix" }), opts));
  for (const repo of ["acme/web", "github:acme/web", "gitlab:acme/web", "acme/Web"]) await same({ repository: repo }, paidOf(d.page({ repo }), opts));
  const tables = paidTables(d.page(), opts);
  const model = (name) => { const { key, ...sum } = paidSum(tables.model.filter((r) => r.key?.endsWith(`/${name}`))); return sum; };
  await same({ model: "gamma" }, model("gamma"));
  assert.deepEqual([paidOf(d.page(), opts).creditMicros, model("alpha").creditMicros, model("beta").creditMicros], [4_000_000, 3_000_000, 1_000_000], "and a credit's is in it");
  assert.ok(tables.model.filter((r) => r.key?.endsWith("/alpha")).length > 1, "more providers than one sell it");
  // Each group is that row of Spend's own table.
  assert.ok(PAID_DIMENSIONS.includes("flow"));
  const { m } = await d.draw(spend("counts", { groupBy: "flow" }));
  assert.deepEqual(m.groups.map((g) => [g.of.words, g.rows[0].item.runs, g.rows[0].item.paidMicros, g.rows[0].item.planListMicros]).sort(), tables.flow.map((r) => [r.key ?? "no skill", r.runs, r.paidMicros, r.planListMicros]).sort());
});

test("money that is not whole says so: a run that measured nothing, a plan beside dollars, calls of no known model", async () => {
  const dark = await deployment([...RUNS, UNMETERED, REFUSED, MANY]);
  assert.match((await dark.draw(spend("counts", { groupBy: "flow" }))).words, /fix ≥\$19\.00 6 runs .*The cost of 1 run is not known\./);
  assert.match((await dark.draw(spend("counts", { groupBy: "model" }))).words, /not known \$6\.00 1 run/);
  const filtered = (await dark.draw(spend("counts", { groupBy: "flow", filter: { model: "alpha" } }))).words;
  assert.match(filtered, /1 run made calls whose model is not known: what those cost is not in these amounts/);
  assert.doesNotMatch((await dark.draw(spend("counts", { groupBy: "flow" }))).words, /whose model is not known/);
  assert.match((await deployment([UNMETERED]).then((d) => d.draw(spend("counts", { groupBy: "flow" })))).words, /fix not known 1 run/, "never $0.00");
  // What a plan carried is a list price nobody was billed for: beside the amount, never in it.
  const listed = run(12, { usage: usage(call("sub", "alpha", 4)), tokens: { cost: 4, metered: true } });
  assert.match((await deployment([...RUNS, listed], { subscriptions: SUBS }).then((d) => d.draw(spend("counts", { groupBy: "flow" })))).words, /fix \$11\.00, \$4\.00 at list price on plans 4 runs/);
  assert.match((await deployment([PLANNED], { subscriptions: SUBS }).then((d) => d.draw(spend("counts", { groupBy: "flow" })))).words, /fix \$0\.00, plan use not known 1 run/);
});

test("#1606 a run on a credit says that amount in a view, for every role, each model its own part, and a run is one run", async () => {
  const d = await deployment([RUNS[0], CREDITED]);
  for (const role of ["operator", "viewer", "agent"]) {
    const drawn = async (over) => (await d.draw(spend("counts", over), role)).words;
    assert.match(await drawn({ groupBy: "flow" }), /fix \$5\.00, \$4\.00 of included credit 2 runs/, role);
    assert.match(await drawn({ groupBy: "model" }), /alpha \$5\.00, \$3\.00 of included credit 2 runs beta \$0\.00, \$1\.00 of included credit 1 run/, role);
    assert.match(await drawn({ groupBy: "flow", filter: { model: ["alpha", "beta"] } }), /fix \$5\.00, \$4\.00 of included credit 2 runs/, role);
  }
  const both = await d.draw(spend("counts", { groupBy: "flow", filter: { model: ["alpha", "beta"] } }));
  assert.equal(both.m.sum.creditRuns, 1);
  assert.doesNotMatch((await deployment(RUNS).then((x) => x.draw(spend("counts", { groupBy: "flow" })))).words, /credit/);
});

test("sums of runs are added by Spend's own rule", () => {
  const c = (paidMicros, more = {}) => ({ runs: 1, paidMicros, paidFloor: false, paidEstimated: false, paidUnpriced: paidMicros === null ? 1 : 0, planRuns: 0, planListMicros: 0, planListUnknown: 0, ...more });
  const said = (...sums) => spentText(paidSum(sums));
  assert.equal(said(c(5e6), c(3e6)), "$8.00");
  assert.equal(said(c(5e6), c(3e6, { paidEstimated: true })), "~$8.00");
  assert.equal(said(c(5e6, { paidFloor: true }), c(3e6)), "≥$8.00");
  assert.equal(said(c(5e6), c(null)), "≥$5.00");
  assert.equal(said(c(null), c(null)), "not known");
  assert.equal(said(c(5e6), c(0, { planRuns: 1, planListMicros: 4e6 })), "$5.00, $4.00 at list price on plans");
  assert.equal(paidSum([]).paidMicros, 0);
});

test("rows whose places are drawn as one are one figure in a cell and a tile", async () => {
  const s = spend("counts", { groupBy: "flow" });
  const x = spend("matrix", { rows: "flow", cols: "repository" });
  const view = await viewOf("operator", [s, x]);
  for (const read of view.data.viewReads.spend) { const matrix = read.key.includes('"flow","repository"'); read.rows = [[5e6, false], [3e6, true]].map(([paidMicros, paidEstimated], i) => ({ at: matrix ? [["fix"], ["github:acme/web"]] : [["fix"]], runs: i + 1, paidMicros, paidEstimated, paidFloor: false, paidUnpriced: 0 })); }
  assert.match(text(projectViewBody(s, view)), /fix ~\$8\.00 3 runs/);
  assert.match(text(projectViewBody(x, view)), /fix ~\$8\.00 3 runs/);
});

test("a skill called none is a skill, and the runs without one stand apart", async () => {
  const d = await deployment(RUNS);
  assert.match((await d.draw(spend("counts", { groupBy: "flow" }))).words, /none \$7\.00 1 run/);
  assert.match((await d.draw(spend("counts", { groupBy: "flow" }))).words, /no skill \$4\.00 1 run/);
  const s = spec("runs", { layout: "counts", source: "runs", groupBy: "flow" });
  assert.match(text(projectViewBody(s, await viewOf("operator", [s], { deps: await viewDeps({ runs: [...RUNS] }) }))), /no skill 1 none 1/);
});

test("one scan of the records serves every project and every reader for fifteen seconds, and a failed one is not kept", async () => {
  let scans = 0;
  let now = VIEWS_NOW;
  let fail = false;
  const scanFn = async () => { scans += 1; await null; return fail ? { unreachable: "logs dir unreadable (EIO)" } : [...RUNS, run(30, { project: "api" }), run(32, { project: "api", v: 99 })]; };
  const read = makeProjectSpendReader({ paths: { subscriptionsPath: "/nonexistent" }, pricing, now: () => now, scanFn });
  const [web, api, other, again] = await Promise.all(["web", "api", "no-such", "web"].map(read));
  assert.equal(scans, 1, "asked for at once, read once");
  assert.deepEqual([web.parts.length, api.parts.length, api.newer, other.parts.length], [RUNS.length, 1, 1, 0]);
  assert.equal(web, again, "and the figures folded from it are shared too");
  now += PROJECT_SPEND_KEEP_MS - 1;
  await read("api");
  assert.equal(scans, 1);
  now += 1;
  fail = true;
  assert.deepEqual(await read("web"), { unreachable: "logs dir unreadable (EIO)" });
  fail = false;
  assert.equal((await read("web")).parts.length, RUNS.length, "a read that failed is tried again");
  assert.equal(scans, 3);
  const thrown = makeProjectSpendReader({ paths: {}, pricing, now: () => now, scanFn: async () => { scans += 1; throw new Error("no"); } });
  await assert.rejects(thrown("web"));
  await assert.rejects(thrown("web"));
  assert.equal(scans, 5);
});

test("work in slices answers as the same work at once, and gives the loop back whenever a slice is over", async () => {
  let t = 0;
  let pauses = 0;
  function* steps() { let n = 0; for (let i = 0; i < 100; i += 1) { t += 1; n += i; yield; } return n; }
  assert.equal(whole(steps()), 4950);
  t = 0;
  assert.equal(await inSlices(steps(), { sliceMs: 10, clock: () => t, pause: async () => { pauses += 1; } }), 4950);
  assert.equal(pauses, 10, "a slice is never longer than asked by more than one step");
});

test("every long read of a project's views yields between files and between runs", async () => {
  const records = Array.from({ length: 40 }, (_, i) => run(i + 1, { flow: `f${i % 3}` }));
  const logsDir = tempDir("pd-1328-slices-");
  for (const r of records) nodeFs.writeFileSync(join(logsDir, `${r.jobId}.json`), JSON.stringify(r));
  // A timer set before a read fires in the middle of it only where the read gives the loop back: each file costs a slice of its own here.
  const slow = { ...nodeFs, readFileSync: (...a) => { const until = performance.now() + 1.5; while (performance.now() < until); return nodeFs.readFileSync(...a); } };
  const between = async (work) => { let n = 0; let on = true; const beat = () => { n += 1; if (on) setImmediate(beat); }; setImmediate(beat); const got = await work(); on = false; return [got, n]; };
  const [scanned, scanBeats] = await between(() => scanRunRecordsInSlices({ logsDir, sinceMs: VIEWS_NOW - 30 * 86_400_000, nowMs: VIEWS_NOW, fs: slow }));
  assert.ok(scanBeats >= 3, `the scan held the loop: ${scanBeats}`);
  assert.deepEqual(scanned, scanRunRecords({ logsDir, sinceMs: VIEWS_NOW - 30 * 86_400_000, nowMs: VIEWS_NOW }));
  let reads = 0;
  const index = makeLocalRunIndex({ logsDir, now: () => VIEWS_NOW, fs: { ...slow, readdirSync: (...a) => { reads += 1; return nodeFs.readdirSync(...a); } } });
  const [, indexBeats] = await between(() => Promise.all([index.ready(), index.ready(), index.ready()]));
  assert.ok(indexBeats >= 3, `the runs index held the loop: ${indexBeats}`);
  assert.equal(index.records().records.length, 40);
  await index.ready();
  assert.equal(reads, 1, "one read for everyone who asked while it ran, and after");
  let steps = 0;
  const read = await makeProjectSpendReader({ paths: { logsDir, subscriptionsPath: "/nonexistent" }, pricing, now: () => VIEWS_NOW })("web");
  for (const it of [spendFigures(read, spend("counts", { groupBy: "flow" }))]) while (!it.next().done) steps += 1;
  assert.ok(steps >= read.parts.length, "the figures' fold may stop at each run");
});

test("pages of runs asked for at once take turns on the loop, and so does every other piece of long work", async () => {
  const logsDir = tempDir("pd-1328-turns-");
  nodeFs.writeFileSync(join(logsDir, "gh-v1.json"), JSON.stringify(run(1)));
  const at = [];
  let loop = 0;
  let on = true;
  const beat = () => { loop += 1; if (on) setImmediate(beat); };
  setImmediate(beat);
  const localIndex = { ready: async () => {}, records: () => { at.push(loop); return { records: [run(1)], capped: false }; } };
  await Promise.all([1, 2, 3].map(() => readRunsPage(null, { logsDir, now: () => VIEWS_NOW, localIndex })));
  on = false;
  assert.equal(new Set(at).size, 3, `no two in one turn of the loop: ${at}`);
});
