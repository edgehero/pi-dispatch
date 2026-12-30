import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { computeOutcomes } from "@edgehero/pi-dispatch/outcomes";
import { paidOf, paidPartsOf, recordPaidOf } from "@edgehero/pi-dispatch/spend-money";
import { assembleInsightsView } from "../src/insights-assembly.mjs";
import { spendChange } from "../src/console/panels/spend-change.mjs";
import { PAID_DIMENSIONS, cheapestInUse, deliveredIn, paidChange, paidTables } from "../src/spend-data.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361: the money Spend's tables show, added up another way, and what was merged. A number that may be too low says so.

const NOW = Date.parse("2026-12-24T10:00:00.000Z");
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
const usd = (n) => Math.round(n * 1e6);
const pricing = { listPricedModels: () => [], getPricedModel: () => null, isZeroRated: () => false, reprice: (q) => ({ usd: ((q.input ?? 0) + (q.output ?? 0)) / 1e6 }), piAiVersion: () => "test" };
const subscriptions = [{ id: "claude-max", vendor: "Anthropic", provider: "anthropic", models: ["claude-*"], price: { amount: 100, currency: "USD", per: "month" }, windows: [], counterfactualModel: { provider: "anthropic", id: "claude-5" } }];
const row = (provider, model, cost, over = {}) => ({ provider, model, input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, cost, turns: 1, ...over });
const run = (id, { daysAgo = 1, project = "web", flow = "fix", repo = "acme/web", trigger = 1, rows = [row("openrouter", "qwen", 1)], settled, tokens, host = "ada", over = {} } = {}) => {
  const cost = rows.reduce((n, r) => n + (r.cost ?? 0), 0);
  return {
    jobId: id, kind: "github", target: `${repo}#4`, project, flow, host, triggerIndex: trigger, triggerType: "label", provider: rows[0].provider, model: rows[0].model, exitCode: 0, outcome: "completed",
    startedAt: iso(NOW - daysAgo * DAY - 60_000), endedAt: iso(NOW - daysAgo * DAY), tokens: tokens === undefined ? { input: 1000, output: 100, total: 1100, cost, metered: true } : tokens,
    usage: tokens === null ? null : { models: rows }, dollars: { basis: "metered", settledMicros: settled ?? usd(cost) }, ...over,
  };
};
/** Metered, mixed with a plan, a plan alone, a project of its own, no project, no flow, and one whose cost nobody knows. */
const RUNS = [
  run("a", { rows: [row("openrouter", "qwen", 1.25)] }),
  run("b", { project: "api", repo: "acme/api", flow: "review", trigger: 2, rows: [row("anthropic", "claude-5", 2), row("openrouter", "qwen", 0.4)] }),
  run("c", { rows: [row("anthropic", "claude-5", 3)] }),
  run("d", { project: null, flow: null, trigger: null, rows: [row("openrouter", "glm", 0.333333), row("openrouter", "qwen", 0.1)], settled: 433_334 }),
  run("e", { project: "api", repo: "acme/api", tokens: null, over: { dollars: null } }),
];
const TRIGGERS = [{ index: 1, type: "label", any: ["fix"] }, { index: 2, type: "label", any: ["review"] }];
const join_ = { byJobId: { a: { key: "trigger:1", index: 1, type: "label", label: "fix" }, b: { key: "trigger:2", index: 2, type: "label", label: "review" }, c: { key: "trigger:1", index: 1, type: "label", label: "fix" }, d: { key: "unattributed", index: null, type: null, label: null }, e: { key: "unattributed", index: null, type: null, label: null } } };

test("every table's paid column adds up to the window, run by run and by hand, and so does what plans carried", () => {
  const opts = { subscriptions, pricing };
  const whole = paidOf(RUNS, opts);
  // By hand: 1.25 + 0.40 + nothing + 0.433334; the plan carried 2 + 3. One run has no known cost, so it is a floor.
  assert.deepEqual([whole.paidMicros, whole.planListMicros, whole.paidUnpriced, whole.paidFloor, whole.planRuns], [usd(1.25) + usd(0.4) + 433_334, usd(5), 1, true, 2]);
  assert.equal(RUNS.map((r) => recordPaidOf(r, opts).paidMicros ?? 0).reduce((a, b) => a + b, 0), whole.paidMicros);
  const tables = paidTables(RUNS, { ...opts, join: join_ });
  for (const name of PAID_DIMENSIONS.filter((d) => !["plan", "login", "credit"].includes(d))) {
    assert.equal(tables[name].reduce((n, r) => n + (r.paidMicros ?? 0), 0), whole.paidMicros, `${name}: paid`);
    assert.equal(tables[name].reduce((n, r) => n + r.planListMicros, 0), whole.planListMicros, `${name}: on plans`);
  }
  assert.equal(tables.plan.reduce((n, r) => n + r.planListMicros, 0), whole.planListMicros);
  assert.deepEqual(tables.plan.map((r) => [r.key, r.runs, r.paidMicros]), [["claude-max", 2, undefined]], "a plan has no paid column");
  assert.deepEqual(tables.model.map((r) => [r.key, r.runs, r.paidMicros, r.planListMicros]), [["openrouter/qwen", 4, usd(1.25) + usd(0.4) + usd(0.1), 0], ["openrouter/glm", 1, 333_334, 0], ["anthropic/claude-5", 2, 0, usd(5)]]);
  for (const r of RUNS) {
    const parts = paidPartsOf(r, opts);
    const paid = recordPaidOf(r, opts);
    if (paid.paidMicros !== null) assert.equal(parts.models.reduce((n, p) => n + p.paidMicros, 0), paid.paidMicros, r.jobId);
    assert.equal(parts.models.reduce((n, p) => n + p.listMicros, 0), paid.listMicros, r.jobId);
  }
});

test("a run whose cost nobody knows is counted beside the sum, never a zero in it; a group of only those has no amount", () => {
  const tables = paidTables(RUNS, { subscriptions, pricing, join: join_ });
  const api = tables.project.find((r) => r.key === "api");
  assert.deepEqual([api.runs, api.paidMicros, api.paidFloor, api.paidUnpriced], [2, usd(0.4), true, 1]);
  const cut = run("cut", { rows: [row("openrouter", "qwen", 1)] });
  cut.dollars.basis = "floor";
  const floor = paidTables([cut], { subscriptions, pricing, join: join_ });
  for (const name of ["model", "flow", "project"]) assert.equal(floor[name][0].paidFloor, true, `${name}: its counter stood at a floor, so it is the least it cost`);
  const only = paidTables([RUNS[4]], { subscriptions, pricing, join: join_ });
  for (const name of ["trigger", "repository", "model", "flow", "project"]) assert.equal(only[name][0].paidMicros, null, name);
  assert.equal(paidTables(RUNS, { subscriptions, pricing }).trigger, null, "no triggers file read is not an empty table");
  assert.deepEqual(tables.project.map((r) => r.key).sort(), ["api", null, "web"].sort());
});

const T = (days) => NOW - days * DAY;
const outcome = (runId, pullRequest, over = {}) => ({
  v: 1, runId, repo: "github:acme/web", pullRequest, change: "pushed", head: "h", openedAt: iso(T(over.openedDays ?? 6)), endedAt: iso(T(over.endedDays ?? 6)), delivery: "merged", mergedAt: iso(T(over.mergedDays ?? 2)), mergedBy: "human", mergeSeenAt: iso(T(1)), firstPass: true, after: "stable", looks: [{ step: "look-1", at: iso(T(1)), read: true }], ...over.set,
});
const reportOf = (outcomes, records) => ({ ...computeOutcomes({ outcomes, records, nowMs: NOW, windowDays: 90, coverage: { fromMs: T(90), touchFromMs: T(90) } }), state: "ready" });

test("merged is counted on the day it was merged, and what is not known is neither merged nor not merged", () => {
  const records = ["r1", "r2", "r3", "r4", "r5"].map((id, i) => run(id, { daysAgo: 6, project: i === 1 ? "api" : "web", rows: [row("openrouter", "qwen", 1 + i)], ...(id === "r3" ? { tokens: null, over: { dollars: null } } : {}) }));
  const report = reportOf([
    outcome("r1", 1), outcome("r2", 2, { mergedDays: 5 }), outcome("r3", 3),
    outcome("r4", 4, { set: { delivery: "open", mergedAt: null, mergeSeenAt: null, looks: [{ step: "look-1", at: iso(T(1)), read: false }] } }),
    outcome("r5", 5, { set: { delivery: "closed", mergedAt: null, mergeSeenAt: null } }),
  ], records);
  const week = deliveredIn(report, { sinceMs: T(7), nowMs: NOW });
  assert.deepEqual([week.merged, week.priced, week.billedMicros, week.costPerMergedMicros, week.costUnknown, week.notKnown], [3, 2, usd(3), usd(1.5), 1, 1]);
  assert.equal(Object.values(week.byDay).reduce((a, b) => a + b, 0), week.merged, "the days add up to the window");
  assert.equal(week.undated, 0, "one closed without merging is not merged on a day nobody knows");
  assert.equal(week.partial, true, "one it could not read");
  assert.equal(deliveredIn(report, { sinceMs: T(3), nowMs: NOW }).merged, 2);
  assert.equal(deliveredIn(report, { sinceMs: T(7), nowMs: NOW, project: "api" }).merged, 1);
  const none = deliveredIn(report, { sinceMs: T(1), nowMs: NOW });
  assert.deepEqual([none.merged, none.costPerMergedMicros], [0, null], "nothing merged has no cost, not $0.00");
  for (const state of ["off", "not-started", "unavailable"]) assert.deepEqual([deliveredIn({ ...report, state }, { sinceMs: T(7), nowMs: NOW }).merged, deliveredIn({ ...report, state }, { sinceMs: T(7), nowMs: NOW }).state], [null, state]);
  assert.equal(deliveredIn(null, { sinceMs: T(7), nowMs: NOW }).state, "unavailable");
  const young = { ...report, coverage: { ...report.coverage, fromMs: T(4) } };
  assert.ok(deliveredIn(young, { sinceMs: T(7), nowMs: NOW }).reasons.includes("window-cut"));
  assert.deepEqual([deliveredIn(young, { sinceMs: T(7), nowMs: NOW }).followedFromMs, deliveredIn(young, { sinceMs: T(4), nowMs: NOW }).followedFromMs, deliveredIn({ ...report, state: "off" }, { sinceMs: T(7), nowMs: NOW }).followedFromMs], [T(4), null, null], "since when, only where the window begins before it");
});

test("a project's merged number is short where the record of a run that may be its own is gone, and only where that could move it", () => {
  const records = ["r1", "r2", "r3"].map((id, i) => run(id, { daysAgo: 6, project: i === 1 ? "api" : "web", rows: [row("openrouter", "qwen", 1 + i)] }));
  const outcomes = [outcome("r1", 1), outcome("r2", 2, { mergedDays: 5 }), outcome("r3", 3, { mergedDays: 4 })];
  const of = (gone, over = {}, list = outcomes) => { const d = deliveredIn(reportOf(list, records.filter((r) => !gone.includes(r.jobId))), { sinceMs: T(7), nowMs: NOW, project: "web", ...over }); return [d.merged, d.partial, d.reasons, d.recordsGone, d.unplacedByDay]; };
  const day = (days) => iso(T(days)).slice(0, 10);
  assert.deepEqual(of([]), [2, false, [], false, {}]);
  assert.deepEqual(of(["r3"]), [1, true, ["run-records-missing"], true, { [day(4)]: 1 }], "the day it was merged on, which says no zero");
  // Merged before the range: it is in no number of it, whoever's it was.
  assert.deepEqual(of(["r3"], { sinceMs: T(3) }), [1, false, [], false, {}]);
  // Another run on the same pull request says whose it is.
  assert.deepEqual(of(["r3"], {}, [...outcomes.slice(0, 2), outcome("r3", 1)]), [1, false, [], false, {}]);
  assert.deepEqual(of(["r3"], {}, [...outcomes.slice(0, 2), outcome("r3", 2, { mergedDays: 5 })]), [1, false, [], false, {}], "another project's run on it says so too");
  // Closed and read: it was merged on no day. Not read, or merged with no date: it may have been.
  const ended = (set) => of(["r3"], {}, [...outcomes.slice(0, 2), outcome("r3", 3, { set: { delivery: "closed", mergedAt: null, mergeSeenAt: null, ...set } })]);
  assert.deepEqual(ended({}), [1, false, [], false, {}]);
  assert.deepEqual(ended({ delivery: "open", looks: [{ step: "look-1", at: iso(T(1)), read: false }] }), [1, true, ["run-records-missing"], true, {}]);
  assert.deepEqual(ended({ delivery: "merged" }), [1, true, ["run-records-missing"], true, {}]);
  assert.deepEqual(ended({ delivery: "unknown", change: "unknown", pullRequest: null }), [1, true, ["run-records-missing"], true, {}], "whether it opened one is not known");
  // Over every project it is in the number, on its day, and the number is whole: only its project and its cost are not known.
  assert.deepEqual(of(["r3"], { project: null }), [3, false, [], true, {}]);
});

/** The assembly over files on disk and an injected fleet. */
async function view(name, { records = RUNS, wholeFrom = T(400), partial = false, unread = false, live = ["ada"], range = "7d", project = null, subs = subscriptions, throws = false } = {}) {
  const dir = tempDir("spend-data-");
  mkdirSync(join(dir, "logs"));
  writeFileSync(join(dir, "triggers.json"), JSON.stringify({ version: 5, triggers: [] }));
  if (subs === "bad") writeFileSync(join(dir, "subscriptions.json"), "{ torn");
  else if (subs) writeFileSync(join(dir, "subscriptions.json"), JSON.stringify({ version: 1, subscriptions: [] }));
  const asked = [];
  const got = await assembleInsightsView({ logsDir: join(dir, "logs"), triggersPath: join(dir, "triggers.json"), subscriptionsPath: join(dir, "subscriptions.json"), valkeyUrl: "redis://fixture.invalid/0", settingsFile: join(dir, "settings.json") }, range, {
    view: name, project, pricing, nowMs: NOW, envFn: () => ({}),
    reads: {
      hosts: async () => (live === null ? { unreachable: "down" } : { hosts: live.map((n) => ({ name: n, jobs: "[]" })) }), projects: () => ({ projects: [{ id: "web", name: "Web" }, { id: "api", name: "API" }] }),
      budget: async () => ({ dollars: { windows: [] } }), allocation: async () => ({ unset: true }),
      records: async (args) => { asked.push(args); if (throws) throw new Error("no"); return { records, unread, wholeWith: (names) => ({ fromMs: wholeFrom, partial, others: names === null || names.length > 1 }) }; },
      delivered: async () => null,
    },
  });
  return { got, asked };
}

test("Spend and Breakdown read every machine's runs, and a sum that may be too low is marked", async () => {
  const two = [...RUNS, run("z", { host: "bob", rows: [row("openrouter", "qwen", 7)] })];
  const spend = (await view("spend", { records: two })).got;
  const breakdown = (await view("breakdown", { records: two })).got;
  assert.equal(spend.paid.window.paidMicros, paidOf(two, { subscriptions: [], pricing }).paidMicros, "another machine's run counts");
  assert.deepEqual(breakdown.paid, spend.paid, "one number on both pages");
  assert.equal(spend.fold.provenance.runsTotal, 6);
  assert.deepEqual(spend.records, { fromMs: T(400), partial: false, others: false, short: false });
  assert.equal((await view("spend", { wholeFrom: T(3) })).got.records.short, true, "the records begin inside the window");
  assert.equal((await view("spend", { wholeFrom: T(3), range: "24h" })).got.records.short, false, "and before a shorter one");
  assert.equal((await view("spend", { partial: true })).got.records.short, true);
  const unread = (await view("spend", { unread: true })).got;
  assert.deepEqual([unread.records.short, unread.partsUnread], [true, true]);
});

test("run records nobody could read leave no amount, never $0.00", async () => {
  for (const name of ["spend", "breakdown"]) {
    const { got } = await view(name, { throws: true });
    assert.deepEqual([got.fold, got.paid, got.partsUnread, got.records.short], [null, undefined, true, true], name);
    if (name === "spend") assert.deepEqual([got.spend.today.paidMicros, got.spend.today.settledMicros], [null, null]);
  }
  assert.equal((await view("spend", { subs: "bad" })).got.plansUnread, true, "plans nobody could read would count as paid");
});

const paid = (id, daysAgo, usdPaid, over = {}) => run(id, { daysAgo, rows: [row("openrouter", "qwen", usdPaid)], ...over });
const two = (records) => ({ byJobId: Object.fromEntries(records.map((r) => [r.jobId, r.triggerIndex === null ? { key: "unattributed", index: null, type: null, label: null } : { key: `trigger:${r.triggerIndex}`, index: r.triggerIndex, type: "label", label: `no ${r.triggerIndex}` }])) });
const changeOf = (records, over = {}) => paidChange(records, { nowMs: NOW, subscriptions, pricing, join: two(records), ...over });

test("issue #1724: how much more or less than the 7 days before, in paid dollars alone, and the automation that made at least half of it", () => {
  const up = changeOf([paid("a", 1, 5), paid("b", 6.9, 3, { trigger: 2 }), paid("c", 7.1, 1), paid("d", 13.9, 2, { trigger: 2 }), paid("old", 14.1, 90)]);
  assert.deepEqual(up, { nowMicros: usd(8), beforeMicros: usd(3), moreMicros: usd(5), runsBefore: 2, most: { index: 1, label: "no 1", moreMicros: usd(4) } });
  assert.deepEqual(changeOf([paid("a", 1, 1), paid("b", 8, 1), paid("c", 8, 6, { trigger: 2 })]).most, { index: 2, label: "no 2", moreMicros: -usd(6) }, "one that did not run any more made it less");
  assert.equal(changeOf([paid("a", 1, 4), paid("b", 1, 3, { trigger: 2 }), paid("c", 1, 3, { trigger: 3 }), paid("d", 8, 1)]).most, null, "nobody made half of it");
  assert.equal(changeOf([paid("a", 1, 4, { trigger: null })]).most, null, "runs of no automation are nobody's");
  assert.equal(changeOf([paid("a", 1, 4)], { join: null }).most, null, "nor where the file was not read");
  assert.equal(changeOf([paid("a", 1, 4), run("p", { daysAgo: 8, rows: [row("anthropic", "claude-5", 60)] })]).moreMicros, usd(4), "what a plan carried is no dollar less");
  for (const daysAgo of [1, 8]) assert.equal(changeOf([paid("a", 1, 4), paid("b", 8, 1), run("e", { daysAgo, tokens: null, over: { dollars: null } })]), null, "a run whose cost is not known makes no sum");
});

test("issue #1724: Spend sets its 7 days beside the 7 before only where every machine's runs of both were read", async () => {
  const records = [paid("a", 1, 5), paid("b", 8, 1), paid("w", 8, 9, { project: "api", repo: "acme/api" })];
  const { got, asked } = await view("spend", { records });
  assert.deepEqual([got.change.moreMicros, asked[0].sinceMs <= T(14)], [usd(5) - usd(10), true]);
  assert.equal((await view("spend", { records, project: "web" })).got.change.moreMicros, usd(4), "a project's own");
  assert.equal(got.paid.window.paidMicros, usd(5), "and the 7 days are as they were");
  for (const over of [{ wholeFrom: T(13) }, { partial: true }, { unread: true }, { subs: "bad" }, { range: "30d" }, { range: "24h" }]) assert.equal((await view("spend", { records, ...over })).got.change, undefined, JSON.stringify(over));
});

test("issue #1724: the sentence", () => {
  const say = (change) => { const got = spendChange({ data: { insights: { change } } }); return got === null ? null : String(got).replace(/<[^>]+>/g, ""); };
  const of = (nowUsd, beforeUsd, most = null, runsBefore = 2) => ({ nowMicros: usd(nowUsd), beforeMicros: usd(beforeUsd), moreMicros: usd(nowUsd) - usd(beforeUsd), runsBefore, most: most === null ? null : { index: 1, label: "Fix billing issues", moreMicros: usd(most) } });
  assert.equal(say(of(66.64, 54.54, 9.4)), "$12.10 more than the 7 days before. Fix billing issues made $9.40 of it.");
  assert.equal(say(of(10, 22.1, -12.1)), "$12.10 less than the 7 days before. Fix billing issues made all of it.");
  assert.equal(say(of(10, 6, 9)), "$4.00 more than the 7 days before. Fix billing issues alone cost $9.00 more, and others went the other way.");
  assert.equal(say(of(6, 10, -9)), "$4.00 less than the 7 days before. Fix billing issues alone saved $9.00, and others went the other way.");
  assert.equal(say(of(6, 10)), "$4.00 less than the 7 days before.");
  assert.equal(say(of(6, 6)), "As much as in the 7 days before.");
  assert.equal(say(of(6, 0, 6, 0)), "Nothing ran in the 7 days before.");
  assert.deepEqual([say(of(0, 0)), say(null), say(undefined)], [null, null, null]);
});

test("the ranges: a day and 90 days beside the three, and the read reaches back far enough for each", async () => {
  for (const [range, from] of [["24h", T(1)], ["7d", T(7)], ["30d", T(30)], ["90d", T(90)], ["mtd", Date.parse("2026-12-01T00:00:00Z")]]) {
    const old = run("old", { daysAgo: (NOW - from) / DAY + 0.01, rows: [row("openrouter", "qwen", 50)] });
    const edge = run("edge", { daysAgo: (NOW - from) / DAY - 0.01, rows: [row("openrouter", "qwen", 1)] });
    const { got, asked } = await view("spend", { range, records: [old, edge], wholeFrom: 0 });
    assert.equal(got.paid.window.paidMicros, usd(1), range);
    assert.ok(asked[0].sinceMs <= from, range);
    assert.equal(got.spend.daily.reduce((n, d) => n + d.settledMicros, 0), usd(1), `${range}: the bars add up to the window`);
  }
});

test("What if compares the runs somebody was billed for, with a model that has a price", () => {
  const perToken = { "cheap/a": 1e-6, "dear/b": 5e-6, "free/c": 0 };
  const priced = { ...pricing, reprice: (q, target) => { const rate = perToken[`${target.provider}/${target.id}`]; return rate === undefined ? { usd: NaN } : { usd: ((q.input ?? 0) + (q.output ?? 0)) * rate }; } };
  const answer = (records, refs = ["dear/b", "cheap/a"]) => cheapestInUse({ refs, records, pricing: priced, subscriptions });
  const paid = run("p", { rows: [row("openrouter", "qwen", 1)] }), onPlan = run("q", { rows: [row("anthropic", "claude-5", 3)] }), mixed = run("m", { rows: [row("anthropic", "claude-5", 2), row("openrouter", "qwen", 0.4)] });
  assert.deepEqual(answer([paid]), { model: "cheap/a", usd: 1100 * 1e-6, originalUsd: 1, runs: 1, paidRuns: 1, compared: 2 });
  assert.deepEqual([answer([paid, onPlan, mixed]).originalUsd, answer([paid, onPlan, mixed]).paidRuns], [1, 1], "nobody was billed what a plan carried");
  assert.equal(answer([onPlan]), null, "no run was paid");
  const credited = { ...run("k", { rows: [row("anthropic", "claude-5", 2)] }), dollars: null, planCredit: { login: "work", start: NOW - DAY, end: NOW + DAY, reservedMicros: usd(5), settledMicros: usd(2), basis: "metered" } };
  assert.equal(paidOf([credited], { subscriptions: [], pricing: priced }).creditRuns, 1);
  assert.equal(cheapestInUse({ refs: ["cheap/a"], records: [credited], pricing: priced }), null, "nor what an included credit paid");
  assert.deepEqual([answer([paid], ["free/c", "dear/b"]).model, answer([paid], ["free/c", "dear/b"]).compared], ["dear/b", 1], "a model without a price is not the cheapest");
  assert.deepEqual([answer([paid], ["free/c", "nobody/x"]).model, answer([paid], []).model], [null, null]);
});
