import assert from "node:assert/strict";
import { test } from "node:test";
import { recordsWholeFrom } from "../src/capacity-records.mjs";
import { valkeyEndpointTag } from "../src/dollar-budget.mjs";
import { classifiedRows } from "../src/cost-fold.mjs";
import { agentUseOf, moneyByModel, paidOf, paidPartsOf, recordPaidOf, recordSpendOf, spendSummaryOf } from "../src/spend-money.mjs";

const NOW = Date.parse("2026-12-24T10:00:00.000Z");
const KIMI = { id: "kimi", vendor: "Moonshot", provider: "kimi-coding", models: ["kimi-*"], price: { amount: 19, currency: "USD", per: "month" }, sharedWithOtherProducts: false, hypothetical: false, counterfactualModel: { provider: "moonshotai", id: "kimi-k2" }, windows: [] };
const pricing = { reprice: () => ({ usd: 0.42 }), isZeroRated: () => false, ratesVersion: () => "test" };
const row = (provider, model, cost, over = {}) => ({ provider, model, calls: 1, input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, cost, ...over });
const run = (id, models, over = {}) => {
	const cost = models.reduce((n, m) => n + m.cost, 0);
	return { jobId: id, kind: "issue", target: "a/b#1", flow: "fix", host: "ada", startedAt: "2026-12-24T08:00:00.000Z", endedAt: "2026-12-24T09:00:00.000Z", outcome: "completed", reason: null, exitCode: 0, provider: models[0]?.provider ?? "openrouter", model: models[0]?.model ?? "m1", tokens: { input: 100, output: 10, total: 110, cost, metered: true }, usage: { models, truncated: 0 }, dollars: { basis: "metered", settledMicros: Math.round(cost * 1e6) }, ...over };
};

test("a run with another agent was billed nothing, also where its meter said nothing or a limit in dollars was settled for it (issue #1843)", () => {
	const nothing = { micros: 0, ledgerMicros: 0, floor: false, estimated: false, unknown: false };
	for (const over of [{}, { tokens: { metered: false } }, { tokens: null, usage: null }, { dollars: { settledMicros: 900_000, basis: "floor" } }]) {
		const one = run("a", [row("google-ai-ultra", "gemini-4-neon", 0.3)], over);
		assert.deepEqual(recordSpendOf({ ...one, agent: "antigravity" }, { pricing }), nothing, JSON.stringify(over));
		assert.notDeepEqual(recordSpendOf(one, { pricing }), nothing, `pi's own counts as it did: ${JSON.stringify(over)}`);
	}
});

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

test("issue #1843: a run with another agent was billed to nobody and has no list price, whatever its meter or a declared plan says, also where it died before its meter did", () => {
	const GOOGLE = { ...KIMI, id: "google", provider: "google-ai-ultra", models: ["*"] };
	const opts = { subscriptions: [KIMI, GOOGLE], pricing };
	const its = (id, over = {}) => run(id, [row("google-ai-ultra", "gemini-4-neon", 0)], { provider: "google-ai-ultra", model: "gemini-4-neon", agent: "antigravity", ...over });
	const died = its("d", { usage: null, tokens: null, dollars: null });
	for (const record of [its("a"), died, its("priced", { usage: { models: [row("google-ai-ultra", "gemini-4-neon", 0.5)], truncated: 0 }, dollars: null })]) {
		assert.deepEqual(recordPaidOf(record, opts), { paidMicros: 0, floor: false, estimated: false, onPlan: true, listMicros: 0, listUnknown: false, agentPlan: true });
		const parts = paidPartsOf(record, opts);
		assert.deepEqual(parts, { models: [{ key: "google-ai-ultra/gemini-4-neon", paidMicros: 0, listMicros: 0, agentPlan: true }], plans: [{ key: "antigravity", listMicros: 0, agentPlan: true }] }, "its own plan, by its name, and never the month of pi");
	}
	assert.deepEqual(classifiedRows(its("a"), opts.subscriptions, pricing).map((r) => [r.class, r.planId]), [["subscription", null]]);
	const sum = paidOf([its("a"), died, run("b", [row("openrouter", "m1", 0.25)])], opts);
	assert.deepEqual([sum.runs, sum.planRuns, sum.agentRuns, sum.paidMicros, sum.paidFloor, sum.paidUnpriced, sum.planListUnknown], [3, 2, 2, 250_000, false, 0, 0]);
	assert.equal(paidOf([run("b", [row("openrouter", "m1", 0.25)])], opts).agentRuns, undefined, "no field where no other agent ran");
	// pi on the same provider is as it was.
	assert.equal(recordPaidOf({ ...its("p"), agent: undefined }, opts).agentPlan, undefined);
});

test("issue #1843: what another agent took of its plan is added up for each machine, a run that did not say is counted, and one that was refused took nothing", () => {
	const its = (id, planUsed, over = {}) => run(id, [], { provider: "google-ai-ultra", model: "gemini-4-neon", agent: "antigravity", ...(planUsed ? { planUsed } : {}), ...over });
	const used = (five, week) => [{ window: "five-hour", used: five, after: 50 }, { window: "seven-day", used: week, after: 60 }];
	const refused = its("r", used(9, 9), { outcome: "policy", reason: "over-budget", exitCode: null, tokens: null, usage: null, dollars: null, budgetReserved: false });
	assert.deepEqual(agentUseOf([its("a", used(4, 1.2)), its("b", used(60, 70)), its("c", used(50.1, 40)), its("d", null), its("e", null, { host: "bob" }), { ...refused, planUsed: undefined }, run("pi", [])]), [
		{ agent: "antigravity", host: "ada", runs: 4, unsaid: 1, used: [{ window: "five-hour", used: 114.1 }, { window: "seven-day", used: 111.2 }] },
		{ agent: "antigravity", host: "bob", runs: 1, unsaid: 1, used: null },
	], "over more than one week it may be more than the whole of one");
	// Issue #1843: each try replaces the record of the one before it, so what an earlier one took stands on the last one's, whoever did that.
	const last = [run("p", [row("openrouter", "m1", 0.25)], { planUsed: used(60, 8), planUsedBy: "antigravity" }), { ...refused, planUsed: used(20, 2) }];
	assert.deepEqual(agentUseOf(last), [{ agent: "antigravity", host: "ada", runs: 2, unsaid: 0, used: [{ window: "five-hour", used: 80 }, { window: "seven-day", used: 10 }] }]);
	assert.deepEqual(agentUseOf([{ ...refused, planUsed: undefined }, run("q", [], { planUsed: used(60, 8) }), run("q", [], { planUsed: used(60, 8), planUsedBy: "pi" })]), [], "one that took nothing is none of its runs, and nobody's share is no one's");
	assert.deepEqual(agentUseOf([run("pi", [])]), []);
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
