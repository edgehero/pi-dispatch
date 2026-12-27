import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ALLOCATION_CAP_REASON, ENVELOPE_MISMATCH_REASON } from "@edgehero/pi-dispatch/allocation";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { PORTFOLIO_SNAPSHOT_OVERSIZE } from "../../worker/src/portfolio-snapshot.mjs";
import { PORTFOLIO_NO_ENVELOPE } from "../../worker/src/processor.mjs";
import { COST_CLASSES } from "../src/costs.mjs";
import { INSIGHTS_COST_CLASSES, INSIGHTS_PROJECT_ID_RE, INSIGHTS_SPLIT_REFUSALS, normAllocation, normFold } from "../src/spend-slices.mjs";
import { drawSpend, spendFixture } from "./helpers/spend-goldens.mjs";

/** What Spend's pages read of the assembled payload (`spend-slices.mjs`), and the pages over hostile and junk payloads. */

const usd = (n, cls, over = {}) => ({ usd: n, class: cls, floor: false, ...over });
const FOLD = () => ({
  window: { fromMs: 1, toMs: 2, days: 12, firstRunMs: 1 },
  daily: [{ day: "2026-07-29", cost: usd(1.1, "metered"), runs: 3 }, { day: "2026-07-30", cost: usd(0, "metered"), runs: 0 }, { day: "2026-07-31", cost: usd(3.1, "estimated", { coverage: 0.5, floor: true }), runs: 4 }],
  byFlow: [{ flow: "fix", flowKey: "fix", runs: 12, tokens: 54, cost: usd(0, "plan", { planId: "kimi" }), apiEquiv: usd(44.49, "estimated") }, { flow: "tidy", flowKey: "tidy", runs: 3, tokens: 9, cost: usd(1.25, "metered"), apiEquiv: null }],
  byModel: [{ provider: "b", model: "m", runs: 1, tokens: 1, cost: usd(0, "zero-rated") }, { provider: "a", model: "m", runs: 1, tokens: 1, cost: usd(0, "zero-rated") }],
  byTrigger: [
    { key: "trigger:1", index: 1, type: "label", label: "any[ai]", runs: 3, tokens: 9, cost: usd(1.25, "metered"), outcomes: { completed: 2, policy: 0, failed: 1 }, failedCost: usd(0.4, "metered") },
    { key: "chained", index: null, type: null, label: "(chained runs)", runs: 2, tokens: 2, cost: usd(9, "metered"), outcomes: { completed: 2, policy: 0, failed: 0 }, failedCost: null },
    { key: "manual", index: null, type: null, label: "(manual/local)", runs: 2, tokens: 1, cost: usd(20, "metered"), outcomes: {}, failedCost: null },
  ],
  byRepo: [{ key: "acme/api", label: "acme/api", kind: "github", runs: 12, tokens: 5, cost: usd(0, "plan", { planId: "kimi" }) }, { key: "local:site", label: "local:site", kind: "local", runs: 4, tokens: 9, cost: usd(1.25, "metered") }],
  plans: [{
    id: "kimi", vendor: "Moonshot AI", hypothetical: false, price: { amount: 99, per: "month" }, attributedRuns: 12, attributedTokens: 5, amortizedPerRun: usd(3.3, "estimated"), apiEquiv: usd(44.49, "estimated"),
    verdict: { kind: "SAVING", usd: usd(4.89, "estimated") },
    windows: [{ per: "5h", rolling: true, unit: "tokens", limit: null, peakRuns: 4, peakTokens: 12 }, { per: "7d", rolling: true, unit: "tokens", limit: [1, 2], peakRuns: 9, peakTokens: 30 }],
  }],
  provenance: { total: usd(4.45, "estimated", { floor: true, coverage: 0.5 }), runsTotal: 16, runsUnmetered: 1, runsUnledgered: 2, runsLedgerTruncated: 1, ratesDrifted: 1, piAiPin: "0.9.7" },
});

test("spend-slices.mjs loads three plain modules, and reads no clock, randomness, file or environment", () => {
  const src = readFileSync(new URL("../src/spend-slices.mjs", import.meta.url), "utf8");
  assert.deepEqual([...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]).sort(), ["./panel.mjs", "./slice-values.mjs", "./text-fit.mjs"]);
  assert.doesNotMatch(src, /require\(|Date\.now|Math\.random|process\.|node:|innerHTML/);
});

test("what is restated of costs.mjs and of the worker is theirs: the cost classes, a project's id and the split's refusals", () => {
  // The module may load neither, so these comparisons are what keeps them one: a class the fold gains without a word here goes red
  // instead of reading as "unknown".
  assert.deepEqual([...INSIGHTS_COST_CLASSES], [...COST_CLASSES]);
  assert.deepEqual([INSIGHTS_PROJECT_ID_RE.source, INSIGHTS_PROJECT_ID_RE.flags], [PROJECT_ID_RE.source, PROJECT_ID_RE.flags]);
  assert.deepEqual([...INSIGHTS_SPLIT_REFUSALS], [ALLOCATION_CAP_REASON, ENVELOPE_MISMATCH_REASON, PORTFOLIO_NO_ENVELOPE, PORTFOLIO_SNAPSHOT_OVERSIZE]);
  assert.ok(Object.isFrozen(INSIGHTS_COST_CLASSES) && Object.isFrozen(INSIGHTS_SPLIT_REFUSALS));
  assert.match(readFileSync(new URL("../src/insights-assembly.mjs", import.meta.url), "utf8"), /const SPLIT_REFUSALS = INSIGHTS_SPLIT_REFUSALS;/, "the assembler counts by this list, not a copy");
});

test("the fold's order is its own, whatever order the payload came in, and what no automation started stands last", () => {
  const p = FOLD();
  for (const key of ["daily", "byFlow", "byModel", "byTrigger", "byRepo", "plans"]) p[key].reverse();
  p.plans[0].windows.reverse();
  assert.deepEqual(normFold(p), normFold(FOLD()));
  const n = normFold(p);
  assert.deepEqual(n.byTrigger.map((r) => r.key), ["trigger:1", "chained", "manual"], "the most expensive row is no automation, and is still not first");
  assert.deepEqual(n.byModel.map((r) => r.provider), ["a", "b"], "a tie is broken by name");
});

test("a field no page names is dropped, a day that is no date goes whole, and a cost of an unknown kind says unknown", () => {
  const p = FOLD();
  for (const row of [p.byFlow[0], p.byTrigger[0], p.byRepo[0], p.byModel[0], p.plans[0], p.daily[0], p.byFlow[0].cost]) row.secret = "CANARY-9f3";
  p.daily.push({ day: '"><script>', cost: usd(77, "metered"), runs: 1 });
  p.byFlow[1].cost = usd(1, "free");
  const n = normFold(p);
  assert.ok(!JSON.stringify(n).includes("CANARY-9f3"));
  assert.deepEqual(n.daily.map((d) => d.day), ["2026-07-29", "2026-07-30", "2026-07-31"], "and a day without a run stays");
  assert.equal(n.byFlow.find((r) => r.flow === "tidy").cost.class, "unknown");
});

test("the list price of a plan's calls is kept as an amount of 0 or more, and is absent otherwise (#1008)", () => {
  const cost = (notional) => normFold({ byFlow: [{ flow: "a", cost: { usd: 1, class: "subscription", notional } }] }).byFlow[0].cost;
  assert.deepEqual([cost(2.5).notional, cost(0).notional], [2.5, 0]);
  for (const junk of [-1, Number.NaN, Infinity, "3", null, undefined]) assert.equal(Object.hasOwn(cost(junk), "notional"), false, String(junk));
});

test("a verdict without a baseline carries no number, and one nobody knows is one without", () => {
  for (const kind of ["NO_BASELINE", "BEST_DEAL", undefined]) {
    const p = FOLD();
    p.plans[0].verdict = { kind, usd: usd(4.89, "estimated") };
    assert.deepEqual(normFold(p).plans[0].verdict, { kind: "NO_BASELINE", usd: null }, String(kind));
  }
  assert.equal(normFold(FOLD()).plans[0].windows.find((w) => w.per === "5h").limit, null, "a limit the vendor does not tell stays not told");
});

test("junk in place of the fold is no fold, and junk inside it is empty or not known, never a throw", () => {
  for (const junk of [null, undefined, 42, "x"]) assert.equal(normFold(junk), null);
  const n = normFold({ daily: 7, byFlow: [null, 5, {}], byTrigger: null, plans: "x", window: 3 });
  assert.deepEqual([n.daily, n.byFlow.length, n.byFlow[0].cost.class, n.byTrigger, n.plans], [[], 1, "unknown", null, []], "and not joined is null, no empty list");
});

test("by project: a fold that has none says so, and every key that is no id joins the one row of no project", () => {
  assert.equal(normFold(FOLD()).byProject, null, "never an empty list, which reads as nothing spent");
  const p = { ...FOLD(), byProject: [
    { key: null, runs: 1, tokens: 10, cost: usd(1, "metered") }, { key: "Bad Key", runs: 2, tokens: 5, cost: usd(2, "metered") },
    { key: "constructor", runs: 1, tokens: 1, cost: usd(0.5, "metered") }, { key: "<script>", runs: 1, tokens: 1, cost: usd(0.25, "plan") },
  ] };
  assert.deepEqual(normFold(p).byProject.map((r) => [r.key, r.label, r.runs, r.cost.usd, r.cost.class]), [[null, "(no project)", 4, 3.25, "estimated"], ["constructor", "constructor", 1, 0.5, "metered"]], "costs of two kinds are an estimate together");
});

// ---- the budget split (issue #507) ----

const M = 1_000_000;
const SPLIT = () => ({
  window: "week", totalMicros: 100 * M, floors: { _other: 0, platform: 10 * M, shop: 10 * M }, delegation: true, stateProblem: null,
  state: { planId: "3f9a0c1d2e4b5a67", writer: "portfolio-job", appliedAt: "2026-10-05T06:01:12.000Z", validUntil: "2026-10-19T06:01:12.000Z", clamped: true, allocations: { _other: 0, platform: 30 * M, shop: 70 * M }, unallocated: 0, reasons: { shop: "CANARY-REASON" } },
  mismatch: false, spend: { deployment: 82_500_000, projects: { _other: 1_250_000, platform: 4_250_000, shop: 77 * M } },
  log: [{ at: "2026-10-05T12:30:00.000Z", host: "CANARY-HOST", writer: "operator-session", outcome: "refused", reason: "plan-too-soon", planId: "aaaaaaaaaaaaaaaa" }],
  counts: { refusals: { "allocation-cap": 3 }, plans: { applied: 2, "plan-stale": 1 } },
});

test("a live split keeps its numbers, whatever order its maps came in, and drops a plan's reasons and the machine's name", () => {
  const n = normAllocation(SPLIT());
  assert.equal(n.kind, "live");
  assert.deepEqual(n.rows.find((r) => r.id === "shop"), { id: "shop", floor: 10 * M, allocation: 70 * M, spent: 77 * M, splitOnly: false });
  assert.doesNotMatch(JSON.stringify(n), /CANARY/, "the page reads both from the split itself, and shows reasons to operators alone");
  const p = SPLIT();
  p.floors = Object.fromEntries(Object.entries(p.floors).reverse());
  p.spend.projects = Object.fromEntries(Object.entries(p.spend.projects).reverse());
  assert.deepEqual(normAllocation(p), n);
});

test("a split that is not there, does not load or was not read carries no number", () => {
  assert.equal(normAllocation(null), null);
  assert.deepEqual(normAllocation({ unset: true, stored: true }), { kind: "unset", stored: true });
  assert.deepEqual([normAllocation({ problem: "x" }).fileCase, normAllocation({ problem: "x", envelopeCase: "absent" }).fileCase, normAllocation({ problem: "x", envelopeCase: "odd" }).fileCase], ["refused", "absent", "refused"]);
  assert.deepEqual(normAllocation({ window: "week", totalMicros: M, unreachable: "ECONNREFUSED" }), { kind: "unreachable", unreachable: "ECONNREFUSED", window: "week" });
});

test("a machine's file that does not name an entry of the split marks it only while the two do not match", () => {
  const p = { ...SPLIT(), floors: { shop: 0 } };
  assert.deepEqual(normAllocation(p).rows.map((r) => r.id), ["shop"]);
  assert.deepEqual(normAllocation({ ...p, mismatch: true }).rows.filter((r) => r.splitOnly).map((r) => [r.id, r.floor, r.spent]).sort(), [["_other", null, null], ["platform", null, null]]);
});

test("counts nobody made stay not made, a reason that never happened is 0, and a count that is no count is not known", () => {
  const counts = (c) => { const n = normAllocation({ ...SPLIT(), counts: c }); return [n.refusals, n.plans].map((m) => (m instanceof Map ? Object.fromEntries(m) : m)); };
  assert.deepEqual(counts(null), [null, null]);
  assert.deepEqual(counts({ refusals: { "allocation-cap": -1, "envelope-mismatch": "3", odd: 4 }, plans: { applied: 1.5 } }), [{ "allocation-cap": null, "envelope-mismatch": null, "portfolio-no-envelope": 0, "portfolio-snapshot-oversize": 0 }, { applied: null }]);
  assert.deepEqual(counts({ refusals: "junk", plans: [1] }), [undefined, undefined], "a block that is no map holds no number");
});

test("junk in a split is not known or absent: a date the calendar lacks, a plan id, a writer, an id and a notice's digest", () => {
  const p = SPLIT();
  p.log = [{ at: "2026-02-31T23:59:00Z", writer: "<script>", outcome: "applied\u001b[31m", reason: "has space", planId: "not-a-hash" }, null, { at: "2026-10-05T12:30:00.000Z", writer: "default", outcome: "neutral", reason: null, planId: "" }];
  p.state.writer = "Bad Writer";
  p.floors = { ...p.floors, "<b>": 5, constructor: 1 };
  const n = normAllocation(p);
  assert.deepEqual([n.log[0].at, n.log[0].writer, n.log[0].outcome, n.log[0].reason], [normAllocation({ ...p, log: [{ at: "junk" }] }).log[0].at, "?", "?", null]);
  assert.equal(n.log.length, 2);
  assert.equal(n.state.writer, "?");
  assert.notEqual(n.log[0].planId, null, "an id nobody can read is not the split of the default weights");
  assert.equal(n.log[1].planId, null);
  assert.ok(!n.rows.some((r) => r.id === "<b>") && n.rows.some((r) => r.id === "constructor"));
  const edit = (digest) => normAllocation({ ...SPLIT(), outsideEdit: { digest, at: "10-05 13:00", split: "d1d1d1d1" } }).outsideEdit;
  assert.ok(edit("e2e2e2e2") !== null && edit("<b>") === null);
});

// ---- the pages over the same slices ----

const VIEWS = ["insights", "insights-breakdown", "insights-budget-split", "insights-capacity"];
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
/** `tail` put on every free text of a payload, wherever it stands. */
const FREE = /^(name|label|flow|flowKey|model|provider|vendor|repo|target|key|skill|plan|triggerId|reason|title)$/;
const tainted = (o, tail) => Array.isArray(o) ? o.map((x) => tainted(x, tail)) : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "string" && FREE.test(k) ? v + tail : tainted(v, tail)])) : o;
const taintedPayload = (tail) => { const p = spendFixture(); return { ...p, ...Object.fromEntries(["fold", "recent24h", "paid", "paid24h", "paidDays", "repoProjects", "allocation"].map((k) => [k, tainted(p[k], tail)])) }; };

for (const page of VIEWS) test(`${page}: hostile names are text, no half character is drawn, and no number is NaN`, async () => {
  const hostile = await drawSpend(page, { payload: taintedPayload('"><script>alert(1)</script>') });
  assert.ok(!hostile.includes("<script>alert") && !hostile.includes('"><script'));
  const wide = await drawSpend(page, { payload: taintedPayload("x" + "\u{1f600}".repeat(100)) });
  assert.doesNotMatch(wide, LONE);
  if (page === "insights-breakdown") assert.ok(hostile.includes("&lt;script&gt;alert(1)") && wide.includes("\u{1f600}"), "the names reached the page, or this checks nothing");
  for (const html of [hostile, wide, await drawSpend(page)]) assert.doesNotMatch(html, /NaN|undefined|Infinity|\[object Object\]/);
  assert.equal(await drawSpend(page), await drawSpend(page), "one payload draws one page");
});
