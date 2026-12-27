import assert from "node:assert/strict";
import { test } from "node:test";
import { computeOutcomes, outcomeCostOf } from "@edgehero/pi-dispatch/outcomes";
import { dollarWindowFloors } from "@edgehero/pi-dispatch/dollar-budget";
import { paidOf, paidPartsOf, recordPaidOf, spendChartsOf, spendSummaryOf } from "@edgehero/pi-dispatch/spend-money";
import { runBilledMicros } from "@edgehero/pi-dispatch/work-record";
import { runCost } from "../src/console/panels/common.mjs";
import { foldCosts, meteredRunMicros } from "../src/costs.mjs";
import { recordSpendOf } from "../src/insights-assembly.mjs";
import { beats, compareModels, comparisonForAgent, deliveredWords } from "../src/model-comparison.mjs";
import { modelsCompared } from "../src/console/panels/models.mjs";
import { evidenceCells } from "../src/console/panels/spend-parts.mjs";
import { perMergedText } from "../src/console/panels/spend.mjs";
import { fmtCost } from "../src/panel.mjs";
import { drawnRunBillingLine } from "../src/pool-cost-words.mjs";
import { deliveredIn, lostCounters, paidTables } from "../src/spend-data.mjs";
import { POOL_A, POOL_B, comparisonWorld } from "./helpers/comparison-fixture.mjs";

// Issue #1606: one run a paid key was billed for, one a plan carried and one the credit that comes with a plan paid for, each of another
// amount, through every reader of a run's money. The credit's is in neither of the other two anywhere.
const NOW = Date.parse("2026-12-20T12:00:00Z");
const PRICING = { getPricedModel: () => null, isZeroRated: () => false, reprice: () => null, listPricedModels: () => [], piAiVersion: () => "1.0.0" };
const run = (jobId, cost, more) => ({
	jobId, kind: "local", target: "local:repo", flow: "fix", startedAt: "2026-12-19T09:00:00.000Z", endedAt: "2026-12-19T10:00:00.000Z", outcome: "completed", reason: null, exitCode: 0,
	provider: "anthropic", model: "claude-opus-5-5", budgetReserved: true, attempt: 1,
	tokens: { input: 10, output: 5, total: 15, cost, metered: true, calls: 1, sessions: 1, unresolved: 0, unpriced: 0 },
	usage: { v: 1, truncated: 0, models: [{ provider: "anthropic", model: "claude-opus-5-5", calls: 1, input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, totalTokens: 15, cost, unpriced: 0 }] },
	...more,
});
const paid = run("paid", 1, { dollars: { settledMicros: 1_000_000, reservedMicros: 3_000_000, basis: "metered" } });
const onPlan = run("plan", 2, { notionalProviders: ["anthropic"], dollars: { settledMicros: 0, reservedMicros: 3_000_000, basis: "metered" } });
onPlan.tokens.costNotional = 2;
const credit = run("credit", 4, { dollars: null, planCredit: { login: "claude-a", start: NOW - 86_400_000, end: NOW + 86_400_000, reservedMicros: 5_000_000, settledMicros: 4_000_000, basis: "metered" } });

test("a run a plan's credit paid for is in neither what was paid nor what the plans carried, in every reader", () => {
	assert.deepEqual([paid, onPlan, credit].map((record) => runBilledMicros(record)), [1_000_000, 0, 0]);
	const outcomes = [paid, onPlan, credit].map((record) => outcomeCostOf(record));
	assert.deepEqual(outcomes.map(({ billed, notional }) => [billed > 0, notional > 0]), [[true, false], [false, true], [false, false]], JSON.stringify(outcomes));
  assert.deepEqual(outcomes.map((one) => one.credit ?? 0), [0, 0, 4_000_000], "and it is said, so nobody takes that run for one that cost nothing");
	const spends = [paid, onPlan, credit].map((record) => recordSpendOf(record, { pricing: PRICING }));
	assert.deepEqual(spends.map((s) => [s.micros, s.notionalMicros ?? 0, s.creditMicros ?? 0]), [[1_000_000, 0, 0], [0, 2_000_000, 0], [0, 0, 4_000_000]]);
	const costs = [paid, onPlan, credit].map((record) => runCost(record));
	assert.deepEqual(costs.map((c) => [c.class, c.usd, c.notional ?? 0, c.credit ?? 0]), [["metered", 1, 0, 0], ["subscription", 0, 2, 0], ["plan-credit", 0, 0, 4]]);
	assert.deepEqual(costs.map(fmtCost), ["$1.00", "$2.00 notional", "$4.00 of included credit"]);
});

test("a fold of the three keeps three amounts apart, and says one class only where one is alone", () => {
	const fold = (records, subscriptions = []) => foldCosts({ records, subscriptions, pricing: PRICING, nowMs: NOW, sinceMs: NOW - 7 * 86_400_000 });
	const all = fold([paid, onPlan, credit]);
	assert.deepEqual(all.byFlow.map(({ cost }) => cost), [{ usd: 1, class: "metered", floor: false, notional: 2, credit: 4 }]);
	assert.equal(fmtCost(all.byFlow[0].cost), "$1.00 + $2.00 notional + $4.00 of included credit");
	assert.deepEqual(fold([credit]).byFlow[0].cost, { usd: 0, class: "plan-credit", floor: false, credit: 4 });
	// A declared plan of the same provider does not take the run: the credit has one payer, and it was that.
	const declared = [{ id: "max", vendor: "Anthropic", provider: "anthropic", models: ["*"], price: { amount: 100, currency: "USD", period: "month" } }];
	assert.equal(fold([credit], declared).byFlow[0].cost.class, "plan-credit");
	// A run whose cost nobody could read keeps its whole limit on the credit, and puts no floor on what was billed.
	const unread = { ...credit, tokens: null, usage: null, planCredit: { ...credit.planCredit, settledMicros: 5_000_000, basis: "floor" } };
	const cost = fold([paid, unread]).byFlow[0].cost;
	assert.deepEqual([cost.usd, cost.floor, cost.credit], [1, false, 5]);
	assert.equal(drawnRunBillingLine(credit, runCost(credit)), "claude-opus-5-5 on its plan's included credit ($4.00 of included credit, not billed)");
});

// A plan a person declared for the same provider, which a run on a credit is no use of.
const DECLARED = [{ id: "max", vendor: "Anthropic", provider: "anthropic", models: ["*"], price: { amount: 100, currency: "USD", per: "month" }, hypothetical: false }];

test("what was paid and what plans carried hold no run on a credit, also where a plan is declared for its provider", () => {
  for (const subscriptions of [[], DECLARED]) {
    const opts = { subscriptions, pricing: PRICING };
    assert.deepEqual(recordPaidOf(credit, opts), { paidMicros: 0, floor: false, estimated: false, onPlan: false, listMicros: 0, listUnknown: false, creditMicros: 4_000_000 });
    assert.deepEqual(paidPartsOf({ ...credit, host: "mini1" }, opts), { models: [{ key: "anthropic/claude-opus-5-5", paidMicros: 0, listMicros: 0, creditMicros: 4_000_000 }], plans: [], credits: [{ key: "claude-a", host: "mini1", creditMicros: 4_000_000 }] });
    const sum = paidOf([paid, onPlan, credit], opts), without = paidOf([paid, onPlan], opts);
    assert.deepEqual(sum, { ...without, runs: 3, creditRuns: 1, creditMicros: 4_000_000 });
    assert.equal("creditRuns" in without, false, "and nothing is said of a credit where none paid");
    assert.deepEqual(paidTables([paid, onPlan, credit], opts).plan, paidTables([paid, onPlan], opts).plan);
  }
  // One whose cost nobody could read took its whole limit of the credit: it leaves no mark on what was paid.
  const unread = { ...credit, tokens: null, usage: null, planCredit: { ...credit.planCredit, settledMicros: 5_000_000, basis: "floor" } };
  assert.deepEqual(paidOf([paid, unread], { pricing: PRICING }), { runs: 2, paidMicros: 1_000_000, paidFloor: false, paidEstimated: false, paidUnpriced: 0, planRuns: 0, planListMicros: 0, planListUnknown: 0, creditRuns: 1, creditMicros: 5_000_000 });
});

test("a run on a credit is in no dollar counter: not in today's, not in a day's, and it makes no counter look lost", () => {
  const today = { startedAt: "2026-12-20T09:00:00.000Z", endedAt: "2026-12-20T10:00:00.000Z", host: "mini1" };
  const records = [{ ...paid, ...today }, { ...credit, ...today }];
  const budget = { dollars: { windows: [{ ledger: "deployment", window: "day", capMicros: 25_000_000, counterMicros: 1_000_000 }] } };
  const said = spendSummaryOf({ records, hosts: [], budget, nowMs: NOW, pricing: PRICING, subscriptions: DECLARED });
  assert.deepEqual([said.today.settledMicros, said.today.paidMicros, said.today.unattributedMicros, said.today.creditMicros, said.today.creditRuns], [1_000_000, 0, 0, 4_000_000, 1], "the declared plan covers the paid run; the counter still adds up");
  const day = spendChartsOf({ records, sinceMs: NOW - 86_400_000, nowMs: NOW, jobCapMicros: 5_000_000, pricing: PRICING }).daily.find((d) => d.today);
  assert.deepEqual([day.settledMicros, day.paidMicros, day.creditMicros], [1_000_000, 1_000_000, 4_000_000]);
  const windows = [{ ledger: "deployment", window: "day", capMicros: 25_000_000, counterMicros: 0 }];
  assert.deepEqual(lostCounters({ records: [{ ...credit, ...today }], windows, valkey: "tag", nowMs: NOW }), []);
  const buckets = { day: "day:2026-12-20", week: "week:2026-W51", month: "month:2026-12" };
  assert.deepEqual(dollarWindowFloors([{ ...credit, ...today }], { host: "mini1", valkey: "tag", buckets }), dollarWindowFloors([], { host: "mini1", valkey: "tag", buckets }));
});

test("a run on a credit was billed an exact nothing, so no sum of its automation is called incomplete for it", () => {
  assert.equal(meteredRunMicros(credit), 0);
  assert.equal(meteredRunMicros({ ...credit, tokens: null, usage: null }), 0, "its meter's silence is the credit's, not the bill's");
  assert.equal(meteredRunMicros({ ...paid, tokens: null, usage: null, dollars: null }), null);
});

test("a model whose merged work a credit paid for is never called cheaper for it", () => {
  const row = (ref, over) => ({ ref, pulls: { merged: 20, decided: 24, paidPerMergedMicros: 1_000_000, costUnknown: 0, costInDoubt: 0, ...over } });
  const key = row("a/one"), onCredit = row("b/two", { paidPerMergedMicros: 0, creditPerMergedMicros: 2_000_000 }), plan = row("c/three", { paidPerMergedMicros: 0 });
  assert.equal(beats(plan, key), "cheaper");
  assert.equal(beats(onCredit, key), null);
  assert.equal(beats(key, onCredit), "cheaper", "the credit is money that ends");
  assert.equal(deliveredWords(onCredit), "merged 20 of 24 at $0.00 paid each and $2.00 of included credit");
  assert.equal(deliveredWords(key), "merged 20 of 24 at $1.00 paid each");
});

test("no mean and no size of the paid runs holds one a credit paid for, and a sum of them all is as it was", () => {
  const at = (records) => spendSummaryOf({ records, hosts: [], budget: { dollars: { windows: [] } }, nowMs: Date.parse("2026-12-19T12:00:00Z"), subscriptions: [], pricing: PRICING }).average;
  assert.deepEqual(at([paid, credit, { ...credit, jobId: "credit-2" }]), at([paid]), "one run of $1.00, not three of $0.33");
  assert.deepEqual([at([paid]).costMicros, at([paid]).runs, at([credit]).costMicros, at([credit]).runs], [1_000_000, 1, null, 0]);
  const charts = (records) => { const c = spendChartsOf({ records, sinceMs: NOW - 7 * 86_400_000, nowMs: NOW, jobCapMicros: 5_000_000, pricing: PRICING }); return [c.histogram.map((bin) => bin.runs), c.meteredRangeRuns, c.largestRangeMicros]; };
  assert.deepEqual(charts([paid, credit]), charts([paid]));
});

test("a model's middle run leaves out one a credit paid for, and says how many: never a $0.00 of its own", () => {
  const world = comparisonWorld(NOW), of = (c, ref) => c.groups.find((g) => g.kind === "pool").rows.find((r) => r.ref === ref);
  const drawn = world.records.filter((r) => r.modelWhy === "random" && `${r.provider}/${r.model}` === POOL_B);
  const with_ = (jobs) => {
    const records = world.records.map((r) => (jobs.includes(r.jobId) ? { ...r, dollars: null, planCredit: { ...credit.planCredit, settledMicros: 600_000 } } : r));
    const report = { ...computeOutcomes({ outcomes: world.outcomes, records, nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * 86_400_000, touchFromMs: NOW - 90 * 86_400_000 } }), state: "ready" };
    return compareModels({ ...world, records, report, now: NOW });
  };
  const none = with_([]), most = with_(drawn.slice(0, 20).map((r) => r.jobId)), all = with_(drawn.map((r) => r.jobId));
  assert.deepEqual([none, most, all].map((c) => [of(c, POOL_B).paidPerRunMicros, of(c, POOL_B).paidRuns, of(c, POOL_B).creditRuns ?? 0]), [[600_000, drawn.length, 0], [600_000, drawn.length - 20, 20], [null, 0, drawn.length]]);
  assert.equal(of(most, POOL_A).creditRuns, undefined);
  assert.equal(comparisonForAgent(most).groups.find((g) => g.kind === "pool").rows.find((r) => r.ref === POOL_B).creditRuns, 20);
  const page = (comparison) => String(modelsCompared({ role: "operator", now: NOW, query: {}, data: { now: NOW, models: { state: "ready", comparison } } }));
  assert.match(page(all), new RegExp(`none paid[^]*${drawn.length} runs on included credit`));
  const HOLDS = "At list price holds all three";
  assert.deepEqual([none, most].map((c) => page(c).includes(HOLDS)), [false, true], "said only where a credit is in it");
});

test("what a merged one cost says what a credit paid of it beside what was billed, on every page that says it", () => {
  const pulls = [{ key: "a", delivery: "merged", mergedAt: NOW - 1000, billedMicros: 1_000_000 }, { key: "b", delivery: "merged", mergedAt: NOW - 1000, billedMicros: 0, creditMicros: 3_000_000 }];
  const report = { state: "ready", rows: [], pulls, coverage: { reasons: [], fromMs: NOW - 90 * 86_400_000 } };
  const got = deliveredIn(report, { sinceMs: NOW - 7 * 86_400_000, nowMs: NOW });
  assert.deepEqual([got.costPerMergedMicros, got.creditPerMergedMicros], [500_000, 1_500_000]);
  assert.equal(perMergedText({ ...got, costInPart: false }), "$0.50 and $1.50 of included credit each");
  assert.equal(Object.hasOwn(deliveredIn({ ...report, pulls: [pulls[0]] }, { sinceMs: NOW - 7 * 86_400_000, nowMs: NOW }), "creditPerMergedMicros"), false);
  const cells = evidenceCells({ outcomes30d: { merged: 2, costPerMergedMicros: 500_000, creditPerMergedMicros: 1_500_000, complete: true }, itemCost: { items: 5, medianMicros: 610_000, p80Micros: 1_400_000, medianDays: 1, p80Days: 2, creditItems: 3, complete: true } });
  assert.deepEqual([cells.each, cells.cost], ["$0.50 and $1.50 of included credit", "$0.61 median, $1.40 p80; 3 more on included credit"]);
});
