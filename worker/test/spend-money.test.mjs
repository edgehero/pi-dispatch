import assert from "node:assert/strict";
import { test } from "node:test";
import { recordsWholeFrom } from "../src/capacity-records.mjs";
import { valkeyEndpointTag } from "../src/dollar-budget.mjs";
import { moneyByModel, paidOf, recordPaidOf, spendSummaryOf } from "../src/spend-money.mjs";

const NOW = Date.parse("2026-12-24T10:00:00.000Z");
const KIMI = { id: "kimi", vendor: "Moonshot", provider: "kimi-coding", models: ["kimi-*"], price: { amount: 19, currency: "USD", per: "month" }, sharedWithOtherProducts: false, hypothetical: false, counterfactualModel: { provider: "moonshotai", id: "kimi-k2" }, windows: [] };
const pricing = { reprice: () => ({ usd: 0.42 }), isZeroRated: () => false, ratesVersion: () => "test" };
const row = (provider, model, cost, over = {}) => ({ provider, model, calls: 1, input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, cost, ...over });
const run = (id, models, over = {}) => {
	const cost = models.reduce((n, m) => n + m.cost, 0);
	return { jobId: id, kind: "issue", target: "a/b#1", flow: "fix", host: "ada", startedAt: "2026-12-24T08:00:00.000Z", endedAt: "2026-12-24T09:00:00.000Z", outcome: "completed", reason: null, exitCode: 0, provider: models[0]?.provider ?? "openrouter", model: models[0]?.model ?? "m1", tokens: { input: 100, output: 10, total: 110, cost, metered: true }, usage: { models, truncated: 0 }, dollars: { basis: "metered", settledMicros: Math.round(cost * 1e6) }, ...over };
};

test("a run on a plan was paid nothing, and what its tokens list at is never part of what was paid", () => {
	const onPlan = run("p", [row("kimi-coding", "kimi-k2", 0)]);
	const billed = run("b", [row("openrouter", "m1", 0.25)]);
	const mixed = run("m", [row("openrouter", "m1", 0.1), row("kimi-coding", "kimi-k2", 0.3)]);
	const opts = { subscriptions: [KIMI], pricing };
	assert.deepEqual(recordPaidOf(onPlan, opts), { paidMicros: 0, floor: false, estimated: false, onPlan: true, listMicros: 420_000, listUnknown: false });
	assert.equal(recordPaidOf(billed, opts).paidMicros, 250_000);
	assert.equal(recordPaidOf(billed, opts).onPlan, false);
	assert.deepEqual([recordPaidOf(mixed, opts).paidMicros, recordPaidOf(mixed, opts).listMicros, recordPaidOf(mixed, opts).onPlan], [100_000, 300_000, true]);
	const sum = paidOf([onPlan, billed, mixed], opts);
	// Added up another way: the billed rows by hand, then the plan rows by hand.
	assert.deepEqual({ paid: sum.paidMicros, list: sum.planListMicros, planRuns: sum.planRuns, runs: sum.runs, floor: sum.paidFloor }, { paid: 350_000, list: 720_000, planRuns: 2, runs: 3, floor: false });
});

test("a run with no known cost makes the sum a floor and is counted, never added as zero unsaid", () => {
	const unknown = run("u", [], { usage: { models: [], truncated: 0 }, tokens: null, dollars: null, exitCode: 0 });
	const sum = paidOf([unknown, run("b", [row("openrouter", "m1", 0.25)])], {});
	assert.deepEqual([sum.paidMicros, sum.paidFloor, sum.paidUnpriced], [250_000, true, 1]);
	assert.equal(paidOf([unknown], {}).paidMicros, null, "nothing but unknown costs is no sum");
	assert.deepEqual([paidOf([], {}).paidMicros, paidOf([], {}).paidFloor], [0, false], "no run at all is a true zero");
});

test("a run's money by model adds up to exactly its settled amount, whatever its rows say", () => {
	const r = run("x", [row("openrouter", "m1", 0.1), row("openrouter", "m2", 0.2)], { dollars: { basis: "metered", settledMicros: 300_001 } });
	const of = (micros) => moneyByModel(r, micros);
	for (const micros of [300_001, 300_000, 150_000, 0, 9_000_000]) assert.equal(of(micros).reduce((n, p) => n + p.micros, 0), micros);
	assert.deepEqual(of(300_001), [{ model: "openrouter/m1", micros: 100_001 }, { model: "openrouter/m2", micros: 200_000 }], "the rounding goes to the model the run was started on");
	assert.deepEqual(moneyByModel(run("n", [], { provider: null, model: null }), 5), [{ model: null, micros: 5 }]);
});

test("today's settled money is the same number the records add up to by hand", () => {
	const url = "redis://127.0.0.1:6508";
	const tag = valkeyEndpointTag(url);
	const records = [run("a", [row("openrouter", "m1", 0.25)]), run("b", [row("openrouter", "m1", 0.5)]), run("old", [row("openrouter", "m1", 9)], { startedAt: "2026-12-23T08:00:00.000Z", endedAt: "2026-12-23T09:00:00.000Z" })];
	const summary = spendSummaryOf({ records, hosts: [], budget: { dollars: { windows: [] } }, nowMs: NOW, pricing, valkeyTag: tag });
	assert.equal(summary.today.settledMicros, records.slice(0, 2).reduce((n, r) => n + r.dollars.settledMicros, 0));
	assert.equal(summary.today.paidMicros, 750_000);
});

const read = ({ local = {}, mirror = {}, localHosts = ["ada"], skipped = 0, newerSkipped = 0, mirrorState = "ok" } = {}) => ({
	mirrorState,
	localAbsent: null,
	coverage: { local: local === null ? null : { fromMs: 1000, ...local }, mirror: mirror === null ? null : { fromMs: 5000, hosts: ["ada"], ...mirror }, localHosts, skipped, newerSkipped },
});

test("the records are whole from the mirror's start only where another machine is there to have runs", () => {
	const of = (r, live) => recordsWholeFrom(r, { localHost: "ada", live, nowMs: 9000 });
	assert.deepEqual(of(read(), ["ada"]), { fromMs: 1000, partial: false, others: false });
	assert.deepEqual(of(read(), ["ada", "bob"]), { fromMs: 5000, partial: false, others: true });
	assert.deepEqual(of(read({ mirror: { fromMs: 5000, hosts: ["ada", "bob"] } }), ["ada"]), { fromMs: 5000, partial: false, others: true }, "a machine that is off but whose runs are mirrored");
	assert.deepEqual(of(read({ local: { fromMs: 7000 } }), ["ada", "bob"]), { fromMs: 7000, partial: false, others: true });
	assert.equal(of(read(), null).others, true, "a registry nobody could read hides no machine");
	assert.deepEqual(of(read({ mirror: null, mirrorState: "off" }), ["ada", "bob"]), { fromMs: 9000, partial: true, others: true });
	assert.deepEqual(of(read({ mirror: null, mirrorState: "unreachable (timeout)" }), ["ada"]), { fromMs: 9000, partial: true, others: false });
	assert.deepEqual(of({ ...read({ local: null }), localAbsent: { fromMs: 1000 } }, ["ada"]).fromMs, 5000, "files that are gone are no quiet machine");
	assert.deepEqual(of({ ...read({ local: null, mirror: null, mirrorState: "off" }), localAbsent: { fromMs: 1000 } }, ["ada"]), { fromMs: 1000, partial: false, others: false }, "a machine that never ran a job");
	assert.equal(of(read({ skipped: 1 }), ["ada"]).partial, true);
	assert.equal(of(read({ newerSkipped: 1 }), ["ada"]).partial, true);
});
