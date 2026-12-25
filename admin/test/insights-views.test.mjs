import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleInsightsView, heldMoneyOf, spendSummaryOf, spendChartsOf, recordSpendOf, assembleBudgetView, assembleGraph, INSIGHTS_CAPACITY_READ_MS, INSIGHTS_READ_MS } from "../src/insights-assembly.mjs";
import { costsSinceMs, whatIfRuns } from "../src/costs.mjs";
import { makeWhatIfReader } from "../src/console/whatif.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { valkeyEndpointTag } from "@edgehero/pi-dispatch/dollar-budget";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const NOW = Date.parse("2026-10-29T12:00:00Z");
const DAY = 86_400_000;
const pricing = { piAiVersion: () => "test", getPricedModel: () => ({}), isZeroRated: () => false, reprice: (q) => ({ usd: q.input + 2 * q.output + 3 * q.cacheRead + 4 * q.cacheWrite + 5 * q.cacheWrite1h, ratesVersion: "test" }) };
const run = (id, over = {}) => ({ jobId: id, flow: "fix", project: "site", endedAt: new Date(NOW - 1000).toISOString(), usage: { v: 1, truncated: 0, models: [{ input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cacheWrite1h: 5, cost: 7 }] }, tokens: { cost: 7, metered: true }, ...over });

function readsFixture() {
  const calls = [];
  const watch = (name, value) => (...args) => (calls.push({ name, args }), typeof value === "function" ? value(...args) : value);
  return { calls, reads: {
    projects: watch("projects", { projects: [{ id: "site", name: "Site" }] }),
    costs: watch("costs", { fold: { byFlow: [] }, records: [] }),
    graph: watch("graph", {}), budget: watch("budget", { tokens: {}, dollars: { windows: [] } }),
    allocation: watch("allocation", { window: "week" }), capacity: watch("capacity", {}), sizing: watch("sizing", {}),
    hosts: watch("hosts", { hosts: [] }), scan: watch("scan", []), subscriptions: watch("subscriptions", { subscriptions: [] }), settings: watch("settings", { overlay: {} }),
  } };
}

for (const [view, expected] of [
  ["capacity", ["capacity", "hosts"]],
  // Its Valkey reads first, together, then the files (issue #1073).
  ["budget-split", ["allocation", "hosts", "projects", "scan"]],
  // The settings file for the daily cap its days are drawn against (issue #1361): a file, and no counter.
  ["breakdown", ["projects", "costs", "subscriptions", "settings"]],
]) test(`${view} reads only its own slices`, async () => {
  const { reads, calls } = readsFixture();
  await assembleInsightsView({}, "7d", { view, pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.deepEqual(calls.map((c) => c.name), expected);
});

test("each view's Valkey reads go out together and before its folds, each handed its own bound or what is left of the page's deadline (#1073)", async () => {
  // On a Valkey that does not answer, `/spend` took the sum of five reads' bounds (11.3 s measured): one after
  // another, each waited out before the next was asked. Here every read is held until the test lets it answer.
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  for (const [view, valkey, files] of [
    ["spend", ["budget", "hosts", "allocation"], ["costs", "scan"]],
    ["capacity", ["capacity", "hosts"], []],
    ["budget-split", ["allocation", "hosts"], ["scan"]],
  ]) {
    const { reads, calls } = readsFixture();
    const held = [];
    for (const name of valkey) {
      const answer = reads[name];
      reads[name] = (...args) => new Promise((resolve) => held.push({ name, open: () => resolve(answer(...args)) }));
    }
    const asked = [];
    const within = (own) => (asked.push(own), own - 1);
    const assembling = assembleInsightsView({}, "7d", { view, pricing, nowMs: NOW, envFn: () => ({}), reads, within });
    await tick();
    assert.deepEqual(held.map((h) => h.name).sort(), [...valkey].sort(), `${view}: every Valkey read is asked before any answers`);
    assert.deepEqual(calls.filter((c) => files.includes(c.name)), [], `${view}: no fold over the records before they answer`);
    for (const h of held) h.open();
    const got = await assembling;
    assert.equal(got.partsUnread, undefined, `${view}: every read answered`);
    // Each read's bound: its own (`within`'s argument), or what is left of the deadline (what `within` answers).
    const bounds = Object.fromEntries(calls.filter((c) => valkey.includes(c.name)).map((c) => [c.name, c.name === "hosts" ? c.args[0].timeoutMs : c.name === "capacity" ? c.args[3].timeoutMs : c.args.at(-1).timeoutMs]));
    assert.deepEqual(bounds, Object.fromEntries(valkey.map((name) => [name, (name === "capacity" ? INSIGHTS_CAPACITY_READ_MS : INSIGHTS_READ_MS) - 1])), `${view}: each read is handed within's answer`);
    assert.deepEqual(asked.sort(), valkey.map((name) => (name === "capacity" ? INSIGHTS_CAPACITY_READ_MS : INSIGHTS_READ_MS)).sort(), `${view}: and asks it with its own bound`);
  }
  // A caller with no deadline (the TUI's, a test's) names no bound, and each reader keeps its own.
  const { reads, calls } = readsFixture();
  await assembleInsightsView({}, "7d", { pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.deepEqual(calls.filter((c) => ["budget", "hosts", "allocation"].includes(c.name)).map((c) => c.args.some((a) => a && typeof a === "object" && Object.hasOwn(a, "timeoutMs"))), [false, false, false]);
});

test("a view with a part not read says so to the console's cache (partsUnread), never to the page, and a view read whole does not (#1073)", async () => {
  const cases = [
    ["spend", "the budget counters", { budget: { unreachable: "timed out reaching the queue", tokens: {}, dollars: { windows: [] } } }],
    ["spend", "a scoped row's counters", { budget: { scopedUnreachable: "timed out reaching the queue", tokens: {}, dollars: { windows: [] } } }],
    ["spend", "the dollar counters", { budget: { tokens: {}, dollars: { windows: [], countersUnreachable: "timed out reaching the queue" } } }],
    ["spend", "the registry", { hosts: { unreachable: "timed out reaching the registry" } }],
    ["spend", "the registry, read in part", { hosts: { hosts: [], incomplete: "1 of 2 host rows not read" } }],
    ["spend", "the split", { allocation: { window: "week", unreachable: "timed out" } }],
    ["spend", "this host's run records", { scan: { unreachable: "EACCES" } }],
    ["capacity", "the report", { capacity: { unreachable: "the capacity report could not be read" } }],
    ["capacity", "the report's registry or mirror", { capacity: { hosts: [], sourcesRead: false } }],
    ["capacity", "the registry", { hosts: { unreachable: "not answering" } }],
    ["budget-split", "the split", { allocation: { window: "week", unreachable: "timed out" } }],
    ["budget-split", "the registry", { hosts: { unreachable: "not answering" } }],
    ["breakdown", "this host's run records", { costs: { unreachable: "EACCES" } }],
  ];
  for (const [view, what, answers] of cases) {
    const { reads } = readsFixture();
    // The files are read synchronously, Valkey's answers are promises: each fake as its read is.
    for (const [name, answer] of Object.entries(answers)) reads[name] = ["costs", "scan"].includes(name) ? () => answer : async () => answer;
    const got = await assembleInsightsView({}, "7d", { view, pricing, nowMs: NOW, envFn: () => ({}), reads });
    assert.equal(got.partsUnread, true, `${view}: ${what} not read`);
    assert.equal(Object.hasOwn(got.capacity ?? {}, "sourcesRead"), false, `${view}: the report's own mark stays out of the page's payload`);
  }
  for (const view of ["spend", "capacity", "budget-split", "breakdown", "flows"]) {
    const { reads } = readsFixture();
    reads.capacity = async () => ({ hosts: [], sourcesRead: true });
    const got = await assembleInsightsView({}, "7d", { view, pricing, nowMs: NOW, envFn: () => ({}), reads });
    assert.equal(Object.hasOwn(got, "partsUnread"), false, `${view}: read whole`);
  }
  // The flows' one Valkey read goes through a seam that sees its answer: a schedulers list that was not read.
  const { reads } = readsFixture();
  reads.schedulers = async () => ({ unreachable: "timed out reading the job schedulers" });
  reads.graph = async (_paths, opts) => (await opts.readSchedulersFn({}), {});
  assert.equal((await assembleInsightsView({}, "7d", { view: "flows", pricing, nowMs: NOW, envFn: () => ({}), reads })).partsUnread, true);
});

test("the bounds the assembly hands under a deadline are the readers' own defaults, read from their signatures (#1073)", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/read-model.mjs", import.meta.url)), "utf8");
  const defaultOf = (name) => {
    const at = source.indexOf(`export async function ${name}(`);
    assert.ok(at >= 0, name);
    const bound = /timeoutMs = (\d+)/.exec(source.slice(at, source.indexOf("} = {}) {", at)));
    assert.ok(bound, `${name} has a bound of its own`);
    return Number(bound[1]);
  };
  for (const name of ["readBudget", "readScopedBudget", "readDollarWindows", "readHosts", "readAllocations", "readSchedulers"]) assert.equal(defaultOf(name), INSIGHTS_READ_MS, name);
  assert.equal(defaultOf("readCapacity"), INSIGHTS_CAPACITY_READ_MS, "readCapacity");
});

test("assembleBudgetView asks for the job-slot counters, the scoped rows' and the dollar windows' at once, each with the bound it is handed (#1073)", async () => {
  const dir = tempDir("pd-1073-budget-");
  const paths = { valkeyUrl: "redis://127.0.0.1:1", settingsFile: join(dir, "settings.json"), scopedLimitsPath: join(dir, "scoped-limits.json"), logsDir: join(dir, "logs") };
  writeFileSync(paths.scopedLimitsPath, JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 10 }] }));
  const sent = [];
  const never = () => new Promise(() => {});
  const redisFn = () => ({ on() {}, disconnect() {}, get: (key) => (sent.push(["get", key]), never()), mget: (...keys) => (sent.push(["mget", ...keys]), never()) });
  // The readers' bounds are unref'd timers (a CLI is never held open by one), and this fake holds no socket as a real
  // client does: with nothing else in the event loop, Node 22 ends the file with this test's promise pending. A timer of
  // the test's own holds the loop until the bounds have fired.
  const alive = setInterval(() => {}, 1_000);
  const started = performance.now();
  const assembling = assembleBudgetView(paths, { redisFn, env: { PI_DAILY_COST_USD: "10", PI_MAX_COST_USD: "1" }, nowMs: NOW, timeoutMs: 40 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([sent.filter(([cmd]) => cmd === "get").length >= 5, sent.filter(([cmd]) => cmd === "mget").length], [true, 1], "the four counters, a scoped row's and the dollar windows' MGET, before any bound fired");
  const got = await assembling.finally(() => clearInterval(alive));
  assert.ok(performance.now() - started < 3 * 40 + 500, "one bound, not three in turn");
  assert.deepEqual([Boolean(got.unreachable), got.scopedUnreachable, got.dollars.countersUnreachable], [true, "timed out reaching the queue", "timed out reaching the queue"], "each says it was not read");
});

test("allocation reasons are requested only for operator loads, viewer full paths stay off and counts use envelope window", async () => {
  const { reads, calls } = readsFixture();
  await assembleInsightsView({}, "30d", { view: "budget-split", role: "viewer", fullPaths: true, pricing, nowMs: NOW, reads });
  const options = calls.find((c) => c.name === "allocation").args[2];
  assert.equal(options.role, "viewer");
  assert.equal(options.fullPaths, false);
  assert.equal(calls.find((c) => c.name === "scan").args[0].sinceMs, costsSinceMs("week", NOW));
  calls.length = 0;
  await assembleInsightsView({}, "7d", { view: "budget-split", role: "operator", fullPaths: true, pricing, nowMs: NOW, reads });
  assert.equal(calls.find((c) => c.name === "allocation").args[2].role, "operator");
});

test("holds use actual published amounts, distinguish old rows from zero, and keep prior-day reservations out of today", () => {
  const hosts = [
    { name: "new", jobsMore: "0", jobs: JSON.stringify([{ id: "a", p: "site", at: NOW - 1000, h: 3_000_000, ha: NOW - 1000 }, { id: "b", p: "site", at: NOW - DAY, h: 5_000_000, ha: NOW - DAY }, { id: "c", p: "site", at: NOW - 1000, h: 0, ha: NOW - 1000 }]) },
    { name: "old", jobsMore: "0", jobs: JSON.stringify([{ id: "d", p: "site", at: NOW - 1000 }]) },
  ];
  assert.deepEqual(heldMoneyOf(hosts, { nowMs: NOW, project: "site" }), { heldMicros: 3_000_000, heldJobs: 1, unknownHosts: ["old"] });
});

test("missing or capped live lists are unknown rather than a claim of no holds", () => {
  const r = heldMoneyOf([{ name: "missing" }, { name: "capped", jobs: "[]", jobsMore: "1" }], { nowMs: NOW });
  assert.deepEqual(r.unknownHosts, ["missing", "capped"]);
});

test("today names the counter remainder and never turns it into held money", () => {
  const budget = { dollars: { windows: [{ ledger: "deployment", window: "day", counterMicros: 10_000_000, capMicros: 20_000_000 }] } };
  const r = spendSummaryOf({ records: [run("a", { dollars: { settledMicros: 2_000_000 } })], hosts: [], budget, nowMs: NOW });
  assert.equal(r.today.heldMicros, 0);
  assert.equal(r.today.settledMicros, 2_000_000);
  assert.equal(r.today.unattributedMicros, 8_000_000);
});

test("project windows are chosen where configured, else deployment fallback is explicit", () => {
  const budget = { dollars: { windows: [{ ledger: "deployment", window: "day", counterMicros: 9, capMicros: 20 }, { ledger: "scope", name: "project:site", window: "day", counterMicros: 3, capMicros: 10 }] } };
  assert.equal(spendSummaryOf({ records: [], hosts: [], budget, project: "site", nowMs: NOW }).today.usedMicros, 3);
  const fallback = spendSummaryOf({ records: [], hosts: [], budget, project: "other", nowMs: NOW });
  assert.equal(fallback.today.usedMicros, 9);
  assert.equal(fallback.projectFallback, true);
});

test("run-set estimate sums full cache tiers per run, excludes missing/partial ledgers and identifies plan targets", () => {
  const records = [run("a"), run("b", { flow: "review" }), run("missing", { usage: null }), run("partial", { usage: { truncated: 1, models: [{ input: 1, cost: 2 }] } })];
  const r = whatIfRuns({ records, target: { provider: "test", id: "model" }, pricing, subscriptions: [{ id: "work", provider: "test", models: ["*"] }] });
  assert.equal(r.usd, 2 * (1 + 4 + 9 + 16 + 25));
  assert.equal(r.originalUsd, 14);
  assert.equal(r.runs, 2);
  assert.equal(r.excluded, 2);
  assert.equal(r.planId, "work");
});

test("what-if cache partitions project, window and run selection over one bounded scan", async () => {
  let scans = 0;
  const records = [run("today"), run("old", { endedAt: new Date(NOW - 2 * DAY).toISOString() }), run("other", { project: "other" })];
  const reader = makeWhatIfReader({ pricing, scan: () => (scans++, records), now: () => NOW });
  const args = { model: "test/model", runs: "24h", project: "site" };
  assert.equal((await reader(args)).runSet.runs, 1);
  assert.equal((await reader({ ...args, runs: "week" })).runSet.runs, 2);
  assert.equal((await reader({ ...args, project: "other" })).runSet.runs, 1);
  assert.equal(scans, 1);
});

test("flow total uses the requested window count while the per-run median retains the scan's evidence", async () => {
  const records = [run("new"), run("old", { endedAt: new Date(NOW - 20 * DAY).toISOString() })];
  const reader = makeWhatIfReader({ pricing, scan: () => records, now: () => NOW });
  const result = (await reader({ model: "test/model", flow: "fix", range: "7d" })).result;
  assert.equal(result.windowRuns, 1);
  assert.equal(result.usd, result.perRun);
});

test("24h and Monday week starts use the injected instant", () => {
  assert.equal(costsSinceMs("24h", NOW), NOW - DAY);
  assert.equal(costsSinceMs("week", NOW), Date.parse("2026-10-26T00:00:00Z"));
});

test("tokens never enter the job soft hold band", async () => {
  const dir = tempDir("insights-token-cap-");
  const settingsFile = join(dir, "settings.json");
  writeFileSync(settingsFile, JSON.stringify({ dailyTokenCap: 100, softHoldPct: 50 }));
  const view = await assembleBudgetView({ valkeyUrl: "redis://localhost:6379", settingsFile }, { redisFn: () => ({ get: async (key) => key.includes(":t:") ? "75" : "0", disconnect() {} }), nowMs: NOW });
  assert.equal(view.tokens.spent, 75);
  assert.equal(view.tokens.state, "ok");
});

test("a host registry read in part makes held money unknown and says so as read in part, in each view that reads the hosts (#1062)", async () => {
  const part = { hosts: [{ name: "mini1", jobsMore: "0", jobs: JSON.stringify([{ id: "gh-live", at: NOW - 1000, h: 2_000_000, ha: NOW - 1000 }]), concurrency: "2", backends: "blessed=local" }], incomplete: "1 of 2 host rows not read" };
  const { reads } = readsFixture();
  reads.hosts = async () => part;
  reads.budget = async () => ({ dollars: { windows: [{ ledger: "deployment", window: "day", counterMicros: 100, capMicros: 200 }] } });
  const spend = await assembleInsightsView({}, "7d", { pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.deepEqual([spend.hostsReadInPart, spend.hostsUnreadable, spend.spend.today.heldMicros, spend.spend.today.heldJobs, spend.spend.today.hostsReadInPart, spend.spend.today.hostsUnreadable], [true, undefined, null, null, true, undefined], "the hosts not read may hold money: not known, and said read in part");
  assert.equal(spend.spend.daily.find((d) => d.today).heldMicros, null, "the chart's held money today is not known either, never the read host's $2 alone");
  reads.hosts = async () => ({ hosts: part.hosts });
  const whole = await assembleInsightsView({}, "7d", { pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.equal(whole.spend.daily.find((d) => d.today).heldMicros, 2_000_000, "the control: read whole, the chart holds it");
  reads.hosts = async () => part;
  const split = await assembleInsightsView({}, "7d", { view: "budget-split", pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.deepEqual([split.hostsReadInPart, split.hostsUnreadable, split.hosts.map((h) => h.name)], [true, undefined, ["mini1"]]);
  reads.capacity = async () => ({ hosts: [{ name: "mini1" }, { name: "mini2" }], fleet: {} });
  const capacity = await assembleInsightsView({}, "7d", { view: "capacity", pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.deepEqual([capacity.capacity.venuesReadInPart, capacity.capacity.venuesUnreadable, capacity.capacity.hosts.map((h) => h.venues), capacity.capacity.totalSlots], [true, false, [["local"], null], null], "a host not read has no venues and the fleet's slots are not known");
});

test("an unread host registry makes both held money and its reconciliation unknown", async () => {
  const { reads } = readsFixture();
  reads.hosts = async () => ({ unreachable: "not answering" });
  reads.budget = async () => ({ dollars: { windows: [{ ledger: "deployment", window: "day", counterMicros: 100, capMicros: 200 }] } });
  const got = await assembleInsightsView({}, "7d", { pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.equal(got.spend.today.heldMicros, null);
  assert.equal(got.spend.today.unattributedMicros, null);
  assert.equal(got.spend.today.hostsUnreadable, true);
});

test("a project weekly limit does not disguise a deployment daily counter as the project's", () => {
  const budget = { dollars: { windows: [{ ledger: "deployment", window: "day", counterMicros: 9, capMicros: 20 }, { ledger: "scope", name: "project:site", window: "week", counterMicros: 3, capMicros: 10 }] } };
  const got = spendSummaryOf({ records: [], hosts: [], budget, project: "site", nowMs: NOW });
  assert.equal(got.today.usedMicros, 9);
  assert.equal(got.today.basis, "deployment");
  assert.equal(got.today.projectFallback, true);
  assert.equal(got.week.usedMicros, 3);
  assert.equal(got.week.basis, "project:site");
});

test("a counter smaller than visible records is a reconciliation mismatch, never negative held money", () => {
  const budget = { dollars: { windows: [{ ledger: "deployment", window: "day", counterMicros: 1, capMicros: 20 }] } };
  const got = spendSummaryOf({ records: [run("r", { dollars: { settledMicros: 3 } })], hosts: [], budget, nowMs: NOW });
  assert.equal(got.today.heldMicros, 0);
  assert.equal(got.today.unattributedMicros, -2);
  assert.equal(got.today.reconciliationMismatch, true);
});

test("job and token counter keys use the supplied instant, even when the wall clock differs", async () => {
  const dir = tempDir("insights-injected-budget-");
  const settingsFile = join(dir, "settings.json");
  writeFileSync(settingsFile, "{}");
  const keys = [];
  await assembleBudgetView({ valkeyUrl: "redis://localhost:6379", settingsFile }, { nowMs: NOW, redisFn: () => ({ get: async (key) => (keys.push(key), "0"), disconnect() {} }) });
  assert.deepEqual(keys.sort(), ["budget:2026-10-29", "budget:m:2026-10", "budget:t:2026-10-29", "budget:w:2026-10-26"].sort());
});

test("Spend daily bars are settled facts, today's live holds are separate, and cost bins use metered runs only", () => {
  const records = [run("a", { usage: null, tokens: { cost: 2, metered: true }, dollars: { settledMicros: 2_000_000 } }), run("plan", { usage: null, provider: "plan", model: "paid", tokens: { cost: 7, metered: true }, dollars: { settledMicros: 7_000_000 } }), run("yesterday", { usage: null, endedAt: new Date(NOW - DAY).toISOString(), tokens: { cost: 4, metered: true }, dollars: { settledMicros: 4_000_000 } })];
  const r = spendChartsOf({ records, sinceMs: NOW - 2 * DAY, nowMs: NOW, jobCapMicros: 10_000_000, heldMicros: 3_000_000, subscriptions: [{ provider: "plan", models: ["paid"] }] });
  assert.equal(r.daily.at(-1).settledMicros, 9_000_000);
  assert.equal(r.daily.at(-1).heldMicros, 3_000_000);
  assert.equal(r.daily.at(-2).heldMicros, 0);
  assert.equal(r.histogram.reduce((sum, b) => sum + b.runs, 0), 2);
  assert.equal(r.histogram[2].runs, 1);
  assert.equal(r.histogram[4].runs, 1);
  assert.equal(r.largestRangeMicros, 4_000_000);
});

test("a run with paid and plan ledger children never becomes metered-only through its top-level model", () => {
  const mixed = run("mixed", { provider: "paid", model: "api", usage: { models: [{ provider: "paid", model: "api", cost: 2 }, { provider: "plan", model: "prepaid", cost: 4 }] } });
  const subs = [{ provider: "plan", models: ["prepaid"] }];
  const charts = spendChartsOf({ records: [mixed], sinceMs: NOW - DAY, nowMs: NOW, jobCapMicros: 10_000_000, subscriptions: subs });
  const summary = spendSummaryOf({ records: [mixed], hosts: [], budget: {}, nowMs: NOW, subscriptions: subs });
  assert.equal(charts.meteredRangeRuns, 0);
  assert.equal(summary.average.runs, 0);
});

test("a paid $7 run with unreserved/0 remains $7 in Today and the daily chart without dollar windows", () => {
  const paid = run("unreserved-paid", { dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" } });
  const summary = spendSummaryOf({ records: [paid], hosts: [], budget: {}, nowMs: NOW, pricing });
  const day = spendChartsOf({ records: [paid], sinceMs: NOW - DAY, nowMs: NOW, jobCapMicros: null, pricing }).daily.at(-1);
  assert.equal(summary.today.settledMicros, 7_000_000);
  assert.equal(summary.today.ledgerMicros, 0);
  assert.equal(summary.today.usedMicros, 7_000_000);
  assert.equal(summary.today.counterConfigured, false);
  assert.equal(summary.today.usedSource, "records");
  assert.equal(day.settledMicros, 7_000_000);
  assert.equal(day.settledFloor, false);
});

test("an unpriced run without a dollar ledger is unknown, not an exact empty day", () => {
  const unknown = run("unknown", { tokens: null, usage: null });
  const summary = spendSummaryOf({ records: [unknown], hosts: [], budget: {}, nowMs: NOW });
  const day = spendChartsOf({ records: [unknown], sinceMs: NOW - DAY, nowMs: NOW, jobCapMicros: null }).daily.at(-1);
  for (const result of [summary.today, day]) {
    assert.equal(result.settledMicros, null);
    assert.equal(result.settledFloor, true);
    assert.equal(result.unpriced, 1);
    assert.equal(result.ledgerMicros, null);
  }
  assert.equal(summary.today.usedMicros, null);
});

test("legacy recorded prices are retained and mixed known/unknown spend stays a floor", () => {
  const legacy = run("legacy", { usage: null, tokens: { cost: 7, metered: true } });
  const unknown = run("unknown", { tokens: null, usage: null });
  const known = recordSpendOf(legacy);
  assert.equal(known.micros, 7_000_000);
  assert.equal(known.floor, false);
  const sum = spendSummaryOf({ records: [legacy, unknown], hosts: [], budget: {}, nowMs: NOW });
  assert.equal(sum.today.settledMicros, 7_000_000);
  assert.equal(sum.today.settledFloor, true);
  assert.equal(sum.today.usedFloor, true);
  assert.equal(sum.today.unpriced, 1);
});

test("reserved settlements, refunds and floors keep the ledger semantics while unreserved prices do not enter reconciliation", () => {
  const ledger = run("settled", { dollars: { reservedMicros: 9_000_000, settledMicros: 3_000_000, basis: "metered" } });
  const refunded = run("refunded", { dollars: { reservedMicros: 9_000_000, settledMicros: 0, basis: "refunded" } });
  const floor = run("floor", { dollars: { reservedMicros: 9_000_000, settledMicros: 9_000_000, basis: "floor" } });
  const unreserved = run("unreserved", { dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" } });
  const budget = { dollars: { windows: [{ ledger: "deployment", window: "day", counterMicros: 12_000_000, capMicros: 20_000_000 }] } };
  const today = spendSummaryOf({ records: [ledger, refunded, floor, unreserved], hosts: [], budget, nowMs: NOW }).today;
  assert.equal(today.usedMicros, 12_000_000);
  assert.equal(today.settledMicros, 19_000_000);
  assert.equal(today.ledgerMicros, 12_000_000);
  assert.equal(today.unattributedMicros, 0);
  assert.equal(today.settledFloor, true);
  assert.equal(today.counterAvailable, true);
  assert.equal(today.usedSource, "counter");
});

test("a configured but unread daily counter stays unknown despite readable priced records", () => {
  const budget = { dollars: { windows: [{ ledger: "deployment", window: "day", counterMicros: null, capMicros: 20_000_000 }] } };
  const today = spendSummaryOf({ records: [run("paid", { dollars: { settledMicros: 0, basis: "unreserved" } })], hosts: [], budget, nowMs: NOW }).today;
  assert.equal(today.settledMicros, 7_000_000);
  assert.equal(today.usedMicros, null);
  assert.equal(today.counterConfigured, true);
  assert.equal(today.counterAvailable, false);
  assert.equal(today.usedSource, "unknown-counter");
});

test("recorded plan API-equivalent spend is retained, and old zero-price plans need an explicit baseline", () => {
  const subs = [{ id: "work", provider: "plan", models: ["paid"], counterfactualModel: { provider: "test", id: "api" } }];
  const paidPlan = run("plan-api", { provider: "plan", model: "paid", usage: { models: [{ provider: "plan", model: "paid", input: 1, cost: 7 }] }, dollars: { settledMicros: 0, basis: "unreserved" } });
  assert.equal(recordSpendOf(paidPlan, { subscriptions: subs, pricing }).micros, 7_000_000);
  const oldPlan = run("plan-old", { provider: "plan", model: "paid", tokens: { cost: 0, metered: true }, usage: { models: [{ provider: "plan", model: "paid", input: 1, cost: 0 }] }, dollars: { settledMicros: 0, basis: "unreserved" } });
  const estimated = recordSpendOf(oldPlan, { subscriptions: subs, pricing });
  assert.equal(estimated.micros, 1_000_000);
  assert.equal(estimated.estimated, true);
  assert.equal(recordSpendOf(oldPlan, { subscriptions: [{ ...subs[0], counterfactualModel: null }], pricing }).micros, null);
});

test("a price floor is sticky for uncapped fallback meter records and their chart totals", () => {
  const partial = run("partial", { usage: null, tokens: { cost: 7, metered: false }, dollars: { settledMicros: 0, basis: "unreserved" } });
  const day = spendChartsOf({ records: [partial], sinceMs: NOW - DAY, nowMs: NOW, jobCapMicros: null }).daily.at(-1);
  assert.equal(day.settledMicros, 7_000_000);
  assert.equal(day.settledFloor, true);
  assert.equal(day.settledEstimated, true);
});

test("project charts use that project's holds even when Today's headline falls back to deployment windows", async () => {
  const { reads } = readsFixture();
  reads.hosts = async () => ({ hosts: [{ name: "worker", jobsMore: "0", jobs: JSON.stringify([{ id: "site-job", p: "site", at: NOW - 1000, ha: NOW - 1000, h: 2_000_000 }, { id: "other-job", p: "other", at: NOW - 1000, ha: NOW - 1000, h: 3_000_000 }]) }] });
  reads.budget = async () => ({ dollars: { windows: [{ ledger: "deployment", window: "day", capMicros: 10_000_000, counterMicros: 5_000_000 }] } });
  const data = await assembleInsightsView({}, "7d", { project: "site", pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.equal(data.spend.today.basis, "deployment");
  assert.equal(data.spend.today.heldMicros, 5_000_000);
  assert.equal(data.spend.daily.at(-1).heldMicros, 2_000_000);
});

test("the spend view counts a newer pi-dispatch's records of the selected project up to now, as dispatch_costs does (#761)", async () => {
  // Only the core is judged: the project and the times. One that ends after now is past every fold here.
  const newer = (id, project, over = {}) => run(id, { project, v: 2, ...over });
  const scanned = [run("site-ok"), newer("n-site-1", "site"), newer("n-site-2", "site", { flow: "other" }), newer("n-other", "other"), newer("n-none", undefined), newer("n-later", "site", { endedAt: new Date(NOW + 60_000).toISOString() })];
  const spendOf = async (project) => {
    const { reads } = readsFixture();
    reads.scan = () => scanned;
    return (await assembleInsightsView({}, "7d", { project, pricing, nowMs: NOW, envFn: () => ({}), reads })).spend;
  };
  assert.equal((await spendOf("site")).newerSkipped, 2, "the project's own, up to now");
  assert.equal((await spendOf("other")).newerSkipped, 1);
  assert.equal((await spendOf(null)).newerSkipped, 4, "no project: every one up to now");
  assert.equal(Object.hasOwn(await spendOf("absent"), "newerSkipped"), false, "a project with none has no count");
});

// Issue #807: today's dollar counter holds a run's money in the UTC day it reserved in. The page reads the counter at
// `paths.valkeyUrl`, so a record stamped with that URL's tag says which day counter has its money.
const VALKEY_URL = "redis://127.0.0.1:6379";
const TAG = valkeyEndpointTag(VALKEY_URL);
const AFTER_MIDNIGHT = Date.parse("2026-10-29T00:15:00Z");
const reservedIn = (over = {}) => ({ day: "2026-10-28", week: "2026-10-26", month: "2026-10", valkey: TAG, ...over });
// Reserved at 23:50 UTC, ended at 00:10: by its end time it is today's, by its reservation yesterday's.
const crossing = (reserved = reservedIn()) => run("crossing", { startedAt: "2026-10-28T23:50:00.000Z", endedAt: "2026-10-29T00:10:00.000Z", dollars: { reservedMicros: 5_000_000, settledMicros: 3_000_000, basis: "metered", ...(reserved ? { reservedIn: reserved } : {}) } });
const reservedToday = run("reserved-today", { startedAt: "2026-10-29T00:01:00.000Z", endedAt: "2026-10-29T00:05:00.000Z", dollars: { reservedMicros: 2_000_000, settledMicros: 1_000_000, basis: "metered", reservedIn: reservedIn({ day: "2026-10-29" }) } });
const deploymentDay = (counterMicros) => ({ ledger: "deployment", window: "day", counterMicros, capMicros: 20_000_000 });
async function midnightToday(records, { windows = [deploymentDay(1_000_000)], project = null, paths = { valkeyUrl: VALKEY_URL } } = {}) {
  const { reads } = readsFixture();
  reads.scan = () => records;
  reads.budget = async () => ({ dollars: { windows } });
  return (await assembleInsightsView(paths, "7d", { project, pricing, nowMs: AFTER_MIDNIGHT, envFn: () => ({}), reads })).spend.today;
}

test("a run reserved before midnight UTC and ended after it is left out of today's records, so it raises no mismatch", async () => {
  const today = await midnightToday([crossing(), reservedToday]);
  assert.equal(today.settledMicros, 1_000_000, "only the run that reserved today");
  assert.equal(today.ledgerMicros, 1_000_000);
  assert.equal(today.unattributedMicros, 0);
  assert.equal(today.reconciliationMismatch, false);
});

test("a run whose record names today's day counts today, but never past now", async () => {
  const today = await midnightToday([crossing(reservedIn({ day: "2026-10-29" })), reservedToday], { windows: [deploymentDay(4_000_000)] });
  assert.equal(today.settledMicros, 4_000_000);
  assert.equal(today.unattributedMicros, 0);
  const later = run("later", { endedAt: new Date(AFTER_MIDNIGHT + 60_000).toISOString(), dollars: { settledMicros: 9_000_000, basis: "metered", reservedIn: reservedIn({ day: "2026-10-29" }) } });
  assert.equal((await midnightToday([reservedToday, later])).settledMicros, 1_000_000, "a record that ends after now is in no fold");
});

for (const [name, record] of [
  ["its reservedIn names another Valkey", crossing(reservedIn({ valkey: valkeyEndpointTag("redis://10.0.0.5:6379") }))],
  ["its reservedIn names no day", crossing({ week: "2026-10-26", month: "2026-10", valkey: TAG })],
  ["its reservedIn is malformed", crossing(reservedIn({ week: "2026-10-27" }))],
  ["it was written before reservedIn", crossing(null)],
]) test(`a midnight run keeps the end-time rule when ${name}`, async () => {
  const today = await midnightToday([record, reservedToday]);
  assert.equal(today.settledMicros, 4_000_000, "both runs ended today");
  assert.equal(today.unattributedMicros, -3_000_000);
  assert.equal(today.reconciliationMismatch, true);
});

test("a project's own day window and a deployment without a day counter keep the end-time rule", async () => {
  const project = await midnightToday([crossing(), reservedToday], { project: "site", windows: [deploymentDay(1_000_000), { ledger: "scope", name: "project:site", window: "day", counterMicros: 4_000_000, capMicros: 20_000_000 }] });
  assert.equal(project.basis, "project:site");
  assert.equal(project.settledMicros, 4_000_000, "reservedIn names deployment windows only");
  assert.equal(project.reconciliationMismatch, false);
  const uncapped = await midnightToday([crossing(), reservedToday], { windows: [] });
  assert.equal(uncapped.counterConfigured, false);
  assert.equal(uncapped.settledMicros, 4_000_000, "nothing is reconciled without a counter");
  assert.equal(uncapped.usedMicros, 4_000_000);
});

test("a counter that could not be read, or no Valkey URL to tag, keeps the end-time rule", async () => {
  const unread = await midnightToday([crossing(), reservedToday], { windows: [deploymentDay(null)] });
  assert.equal(unread.usedMicros, null);
  assert.equal(unread.settledMicros, 4_000_000, "nothing is reconciled, so the settled amount stays the overview's");
  assert.equal(unread.reconciliationMismatch, false);
  for (const paths of [{}, { valkeyUrl: "redis://127.0.0.1:6379/x" }]) {
    const untagged = await midnightToday([crossing(), reservedToday], { paths });
    assert.equal(untagged.settledMicros, 4_000_000, `no tag from ${JSON.stringify(paths)} matches the record's`);
    assert.equal(untagged.reconciliationMismatch, true);
  }
});


test("a real loader-invalid trigger file draws only the map's banner and performs no scheduler read", async () => {
  const dir = tempDir("insights-invalid-graph-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "not-a-trigger" }, run: { flow: "fix" } }] }));
  const graph = await assembleGraph({ triggersPath }, { pricing, nowMs: NOW, readSchedulersFn: () => { throw new Error("an invalid graph must not dial the scheduler"); } });
  const { renderPage, parsePageQuery } = await import("../src/console/pages.mjs");
  const out = await renderPage("automation-map", { query: parsePageQuery("automation-map", "").query, session: { role: "viewer", name: "watcher" }, data: { now: NOW, insights: { graph } } });
  const text = String(out.html);
  assert.match(text, /on.type must be one of/);
  assert.match(text, /Nothing is drawn until it loads/);
  assert.doesNotMatch(text, /class="fmap__svg"|id="p-wfm-find" data-panel><div/);
  assert.ok(!text.includes(dir));
});

test("Capacity joins current venue declarations by host name, preserving older and missing rows as unknown", async () => {
  const { reads } = readsFixture();
  reads.capacity = async (_paths, _window, _now, opts) => {
    assert.equal(opts.consoleDetails, true);
    return { hosts: [{ name: "new" }, { name: "old" }, { name: "gone" }] };
  };
  reads.hosts = async () => ({ hosts: [{ name: "new", concurrency: "4", backends: "blessed=podman,openshell;floor=;os=podman:up" }, { name: "old", concurrency: "2" }] });
  const got = await assembleInsightsView({}, "7d", { view: "capacity", pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.deepEqual(got.capacity.hosts[0].venues, ["podman", "openshell"]);
  assert.equal(got.capacity.hosts[0].defaultVenue, "podman");
  assert.equal(got.capacity.hosts[1].venues, null);
  assert.equal(got.capacity.hosts[2].venues, null);
  assert.equal(got.capacity.totalSlots, null, "a historical host without a live row has unknown current slots");
  assert.equal(got.capacity.venuesUnreadable, false);
});

test("an unread registry cannot publish venue or slot claims, while the capacity report stays readable", async () => {
  const { reads } = readsFixture();
  reads.capacity = async () => ({ hosts: [{ name: "worker" }], coverage: ["history was read"] });
  reads.hosts = async () => ({ unreachable: "not answering", hosts: [{ name: "worker", concurrency: "4", backends: "blessed=docker" }] });
  const got = await assembleInsightsView({}, "7d", { view: "capacity", pricing, nowMs: NOW, envFn: () => ({}), reads });
  assert.equal(got.capacity.hosts[0].venues, null);
  assert.equal(got.capacity.totalSlots, null);
  assert.equal(got.capacity.venuesUnreadable, true);
  assert.deepEqual(got.capacity.coverage, ["history was read"]);
});

test("issue #1008: a subscription call's list price leaves today's spend and is said apart; a settled amount is billed already", () => {
  const usage = { v: 1, truncated: 0, models: [{ provider: "anthropic", model: "claude-opus-5-5", input: 1, cost: 59.75 }, { provider: "openrouter", model: "qwen-max", input: 1, cost: 0.33 }] };
  const unreserved = run("sub-only", { usage: { v: 1, truncated: 0, models: [usage.models[0]] }, tokens: { cost: 59.75, metered: true, costNotional: 59.75 }, notionalProviders: ["anthropic"], dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" } });
  const mixed = run("mixed", { usage, tokens: { cost: 60.08, metered: true, costNotional: 59.75 }, notionalProviders: ["anthropic"], dollars: { reservedMicros: 150_000_000, settledMicros: 330_000, basis: "metered" } });
  const a = recordSpendOf(unreserved);
  assert.equal(a.micros, 0, "nothing was billed");
  assert.equal(a.notionalMicros, 59_750_000);
  const b = recordSpendOf(mixed);
  assert.equal(b.micros, 330_000);
  assert.equal(b.notionalMicros, 59_750_000);
  const today = spendSummaryOf({ records: [unreserved, mixed], hosts: [], budget: {}, nowMs: NOW }).today;
  assert.equal(today.settledMicros, 330_000);
  assert.equal(today.notionalMicros, 119_500_000);
  // An older image's record (notionalProviders without costNotional) is billed whole, as the worker settled it.
  const older = recordSpendOf(run("older", { usage: { v: 1, truncated: 0, models: [usage.models[0]] }, tokens: { cost: 59.75, metered: true }, notionalProviders: ["anthropic"], dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" } }));
  assert.equal(older.micros, 59_750_000);
  assert.equal(older.notionalMicros, undefined);
  assert.equal(spendSummaryOf({ records: [run("plain")], hosts: [], budget: {}, nowMs: NOW }).today.notionalMicros, undefined, "no key without subscription work");
});

test("issue #1008: a declared plan covering subscription work keeps it out of billed spend, and a record with no ledger is split the worker's way", () => {
  const model = { provider: "anthropic", model: "claude-opus-5-5", input: 1, cost: 59.75 };
  const plan = [{ id: "claude-max", provider: "anthropic", models: ["claude-*"], counterfactualModel: { provider: "test", id: "api" } }];
  const subOnly = run("sub", { usage: { v: 1, truncated: 0, models: [model] }, tokens: { cost: 59.75, metered: true, costNotional: 59.75 }, notionalProviders: ["anthropic"], dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" } });
  const covered = recordSpendOf(subOnly, { subscriptions: plan, pricing });
  assert.equal(covered.micros, 0, "the plan prices the plan cards, never a billed amount");
  assert.equal(covered.notionalMicros, 59_750_000, "and the list price is still said apart, so Spend says the windows hold billed spend only");
  // A notional row takes no part in the row sum, even where an old zero-price plan row elsewhere sends the amount there.
  const kimi = [{ id: "kimi", provider: "kimi-coding", models: ["*"], counterfactualModel: { provider: "test", id: "api" } }];
  const withOldPlan = run("both", { usage: { v: 1, truncated: 0, models: [model, { provider: "kimi-coding", model: "k2", input: 1, cost: 0 }] }, tokens: { cost: 59.75, metered: true, costNotional: 59.75 }, notionalProviders: ["anthropic"], dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" } });
  assert.equal(recordSpendOf(withOldPlan, { subscriptions: kimi, pricing }).micros, 1_000_000, "the repriced plan row alone");
  // No ledger: the cost less costNotional, what the worker's settlement charged.
  const unledgered = recordSpendOf(run("none", { usage: null, tokens: { cost: 60.08, metered: true, costNotional: 59.75 }, notionalProviders: ["anthropic"], dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" } }));
  assert.equal(unledgered.micros, 330_000);
  assert.equal(unledgered.notionalMicros, 59_750_000);
  // A costNotional above the cost names nothing: billed in full, as the worker's floor settles it.
  const above = recordSpendOf(run("above", { usage: { v: 1, truncated: 0, models: [model] }, tokens: { cost: 59.75, metered: true, costNotional: 60 }, notionalProviders: ["anthropic"], dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" } }));
  assert.equal(above.micros, 59_750_000);
  assert.equal(above.notionalMicros, undefined);
});

test("the what-if offers every model of an automation's pool, and never the deployment's in its place (#1619)", async () => {
  const triggersPath = join(tempDir("pd-1619-whatif-"), "triggers.json");
  const candidates = ["anthropic/claude-haiku-4-5", "openai/gpt-5-mini"];
  const label = (run) => ({ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", ...run } });
  const ids = async (run) => {
    writeFileSync(triggersPath, JSON.stringify({ triggers: [label(run)] }));
    const { reads } = readsFixture();
    const got = await assembleInsightsView({ triggersPath }, "7d", { pricing, nowMs: NOW, envFn: () => ({ PI_PROVIDER: "zai", PI_MODEL: "glm-5" }), reads });
    return got.modelChoices.map((c) => c.id);
  };
  const own = await ids({});
  assert.deepEqual((await ids({ models: candidates, modelSelection: { strategy: "random", candidates }, maxCostUsd: "1" })).filter((id) => !own.includes(id)), candidates);
  // The trigger's own provider, which its pool stands in for, is no model of its own.
  assert.ok((await ids({ provider: "openai", model: "gpt-5" })).includes("openai/gpt-5"));
});
