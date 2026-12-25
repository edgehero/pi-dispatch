import assert from "node:assert/strict";
import { test } from "node:test";
import { outcomeCostOf } from "@edgehero/pi-dispatch/outcomes";
import { runBilledMicros } from "@edgehero/pi-dispatch/work-record";
import { runCost } from "../src/console/panels/common.mjs";
import { foldCosts } from "../src/costs.mjs";
import { recordSpendOf } from "../src/insights-assembly.mjs";
import { fmtCost } from "../src/panel.mjs";
import { drawnRunBillingLine } from "../src/pool-cost-words.mjs";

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
	const spends = [paid, onPlan, credit].map((record) => recordSpendOf(record, { pricing: PRICING }));
	assert.deepEqual(spends.map((s) => [s.micros, s.notionalMicros ?? 0, s.creditMicros ?? 0]), [[1_000_000, 0, 0], [0, 2_000_000, 0], [0, 0, 4_000_000]]);
	const costs = [paid, onPlan, credit].map((record) => runCost(record));
	assert.deepEqual(costs.map((c) => [c.class, c.usd, c.notional ?? 0, c.credit ?? 0]), [["metered", 1, 0, 0], ["subscription", 0, 2, 0], ["plan-credit", 0, 0, 4]]);
	assert.deepEqual(costs.map(fmtCost), ["$1.00", "$2.00 notional", "$4.00 of plan credit"]);
});

test("a fold of the three keeps three amounts apart, and says one class only where one is alone", () => {
	const fold = (records, subscriptions = []) => foldCosts({ records, subscriptions, pricing: PRICING, nowMs: NOW, sinceMs: NOW - 7 * 86_400_000 });
	const all = fold([paid, onPlan, credit]);
	assert.deepEqual(all.byFlow.map(({ cost }) => cost), [{ usd: 1, class: "metered", floor: false, notional: 2, credit: 4 }]);
	assert.equal(fmtCost(all.byFlow[0].cost), "$1.00 + $2.00 notional + $4.00 of plan credit");
	assert.deepEqual(fold([credit]).byFlow[0].cost, { usd: 0, class: "plan-credit", floor: false, credit: 4 });
	// A declared plan of the same provider does not take the run: the credit has one payer, and it was that.
	const declared = [{ id: "max", vendor: "Anthropic", provider: "anthropic", models: ["*"], price: { amount: 100, currency: "USD", period: "month" } }];
	assert.equal(fold([credit], declared).byFlow[0].cost.class, "plan-credit");
	// A run whose cost nobody could read keeps its whole limit on the credit, and puts no floor on what was billed.
	const unread = { ...credit, tokens: null, usage: null, planCredit: { ...credit.planCredit, settledMicros: 5_000_000, basis: "floor" } };
	const cost = fold([paid, unread]).byFlow[0].cost;
	assert.deepEqual([cost.usd, cost.floor, cost.credit], [1, false, 5]);
	assert.equal(drawnRunBillingLine(credit, runCost(credit)), "claude-opus-5-5 on the credit that comes with its plan ($4.00 of it, not billed)");
});
