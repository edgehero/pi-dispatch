import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { layoutDailyChart, layoutBarList, layoutFlowLines, layoutCumulative, layoutSplitBars, layoutCapacityChart, microsUsd, capMilliText, capPercentText, capShare, capShareText, INSIGHTS_CAPACITY_HOST_NAME, INSIGHTS_CAPACITY_JOBS_ONLY, INSIGHTS_SPLIT_REFUSALS, INSIGHTS_COST_CLASSES, INSIGHTS_PROJECT_ID_RE } from "../src/insights-html.mjs";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { buildGraphModel } from "../src/graph-model.mjs";
import { buildGraphScene, drawnColumns, PAGE_THEME } from "../src/graph-html.mjs";
import { COST_CLASSES, foldTriggerCosts } from "../src/costs.mjs";
import { insightsBody } from "../src/console/panels.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { CONSOLE_CSS } from "../src/console/style.mjs";

/**
 * The insights sections as the operator console's spend screen draws them (`insightsBody`, the `p-insights` panel's
 * body), as a string. The static insights export these tests were written against is retired (the insights move to
 * the console); every pin that guarded a property of the drawn sections is held here on the renderer that ships, and
 * the pins on the page's behaviour are held on the console's one script (`CONSOLE_SCRIPT`).
 */
const insightsHtml = (payload, { now, fullPaths } = {}) => String(insightsBody(payload, now, { fullPaths: fullPaths === true }));

const NOW = 1770000000000;

// The same canned deployment graph-html.test.mjs uses (inlined, not imported: test files do not
// import each other), built THROUGH buildGraphModel so the topology half of this page is exercised
// against the assembler's real output shape.
const CANNED = () => ({
  triggers: {
    triggers: [
      { type: "cron", index: 0, id: "nightly", pattern: "0 3 * * *", folder: "/srv/site", flow: "build-report", model: null, packages: true, image: null, skillsDir: null, instructions: false, resume: false },
      { type: "label", index: 1, any: ["ai"], all: [], none: [], flow: "triage", packages: true, image: null, skillsDir: null, instructions: false, resume: false, replicas: null, forge: "github" },
      { type: "cron", index: 2, id: "gone", pattern: "0 4 * * *", folder: "/srv/site", flow: "deleted-flow", model: null, packages: true, image: null, skillsDir: null, instructions: false, resume: false },
    ],
  },
  schedulers: [{ key: "nightly", name: "nightly", pattern: "0 3 * * *", every: null, next: "2026-08-12T03:00:00.000Z", overdueMs: null }],
  folderSkills: {
    "/srv/site": {
      head: "abc123",
      truncated: false,
      unreachable: null,
      skills: [
        { name: "build-report", isSub: false, group: null, aiTrigger: true, meta: { name: "build-report", description: "d" }, mentions: [{ name: "notify", strong: true }], loops: [{ hint: "until the report renders right" }], unread: false },
        { name: "notify", isSub: false, group: null, aiTrigger: true, meta: null, mentions: [], unread: false },
        { name: "old-import", isSub: false, group: null, aiTrigger: false, meta: null, mentions: [], unread: false },
        { name: "group/sub", isSub: true, group: "group", aiTrigger: false, meta: null, mentions: [], unread: false },
        { name: "group", isSub: false, group: null, aiTrigger: false, meta: null, mentions: [], unread: false },
      ],
    },
  },
  injectedSkills: { "/inj": { skills: [{ name: "tidy", aiTrigger: true }], truncated: false, unreachable: null } },
  // Known-empty tier reads (issue #188), mirroring the two graph suites: deleted-flow stays a KNOWN
  // miss (red), so the topology pane's pins keep their meaning.
  overlaySkills: { skills: [], truncated: false, unreachable: null },
  stagedSkills: { skills: [], unenumerable: [], truncated: false },
  forgeRepos: { github: ["acme/website", "acme/api"] },
  cronStats: { byId: { nightly: { runs: 41, lastOutcome: "completed", lastEndedAt: "2026-08-11T00:00:00.000Z" }, gone: { runs: 0, lastOutcome: null, lastEndedAt: null } } },
  runJoin: { byIndex: { 1: { runs: 12, lastOutcome: "completed", lastEndedAt: "2026-08-11T01:00:00.000Z" } }, unattributed: 2 },
  chainEdges: { edges: [{ parentFlow: "build-report", childFlow: "notify", target: "local:site", count: 3, lastEndedAt: "2026-08-10T00:00:00.000Z" }], refusals: { "build-report": 1 }, truncated: false },
  caps: { chainDepthMax: 1, chainMaxPerJob: 2, windowDays: 30 },
  nowMs: NOW,
});

/** A typed dollar literal (the costs.mjs shape): the fold is hand-built rather than run, because
 * this page's contract is the SHAPES foldCosts documents, and canned literals keep every dollar
 * assertion hand-computable. */
const usd = (n, cls, over = {}) => ({ usd: n, class: cls, floor: false, ...over });

/**
 * One realistic canned fold: an owned SAVING plan with a null-limit rolling window plus a range
 * window, a hypothetical WOULD_LOSE plan with a numeric limit, a daily series with a zero-run gap
 * day and a floored estimated day, byFlow with a plan row + metered row + apiEquiv, byModel with a
 * zero-rated row, byTrigger with real trigger rows + honesty tail rows + a failedCost, byRepo, and
 * a provenance with every counter nonzero.
 */
const CANNED_FOLD = () => ({
  window: { fromMs: Date.parse("2026-07-20T00:00:00.000Z"), toMs: Date.parse("2026-08-01T00:00:00.000Z"), days: 12, firstRunMs: Date.parse("2026-07-29T10:00:00.000Z") },
  daily: [
    { day: "2026-07-29", cost: usd(1.1, "metered"), runs: 3 },
    { day: "2026-07-30", cost: usd(0, "metered"), runs: 0 }, // the gap day: zero runs, never compressed away
    { day: "2026-07-31", cost: usd(3.1, "estimated", { coverage: 0.5, floor: true }), runs: 4 },
  ],
  dailyByFlow: [
    {
      flow: "fix",
      flowKey: "fix",
      days: [
        { day: "2026-07-29", cost: usd(0.9, "metered"), runs: 2 },
        { day: "2026-07-30", cost: usd(0, "metered"), runs: 0 },
        { day: "2026-07-31", cost: usd(2.4, "estimated", { coverage: 0.5, floor: true }), runs: 3 },
      ],
    },
    {
      flow: "tidy",
      flowKey: "tidy",
      days: [
        { day: "2026-07-29", cost: usd(0.2, "metered"), runs: 1 },
        { day: "2026-07-30", cost: usd(0, "metered"), runs: 0 },
        { day: "2026-07-31", cost: usd(0.7, "metered"), runs: 1 },
      ],
    },
  ],
  byFlow: [
    { flow: "fix", flowKey: "fix", runs: 12, tokens: 5400000, cost: usd(0, "plan", { planId: "kimi" }), apiEquiv: usd(44.49, "estimated") },
    { flow: "tidy", flowKey: "tidy", runs: 3, tokens: 90000, cost: usd(1.25, "metered"), apiEquiv: null },
  ],
  byModel: [
    { provider: "kimi-coding", model: "kimi-k2", runs: 12, calls: 24, input: 4000000, output: 1400000, cacheRead: 0, cacheWrite: 0, tokens: 5400000, cost: usd(0, "plan", { planId: "kimi" }) },
    { provider: "anthropic", model: "claude-sonnet-4", runs: 3, calls: 6, input: 60000, output: 30000, cacheRead: 0, cacheWrite: 0, tokens: 90000, cost: usd(1.25, "metered") },
    { provider: "qwen-token-plan", model: "deepseek-v4-pro", runs: 1, calls: 1, input: 800, output: 200, cacheRead: 0, cacheWrite: 0, tokens: 1000, cost: usd(0, "zero-rated") },
  ],
  byTrigger: [
    { key: "trigger:0", index: 0, type: "cron", label: "nightly 0 3 * * *", runs: 9, tokens: 4000000, cost: usd(0, "plan", { planId: "kimi" }), outcomes: { completed: 9, policy: 0, failed: 0 }, failedCost: null },
    { key: "trigger:1", index: 1, type: "label", label: "any[ai]", runs: 3, tokens: 90000, cost: usd(1.25, "metered"), outcomes: { completed: 2, policy: 0, failed: 1 }, failedCost: usd(0.4, "metered") },
    { key: "chained", index: null, type: null, label: "(chained runs)", runs: 2, tokens: 200000, cost: usd(0.2, "metered"), outcomes: { completed: 2, policy: 0, failed: 0 }, failedCost: null },
    { key: "manual", index: null, type: null, label: "(manual/local)", runs: 2, tokens: 1000, cost: usd(0, "zero-rated"), outcomes: { completed: 2, policy: 0, failed: 0 }, failedCost: null },
  ],
  byRepo: [
    { key: "acme/api", label: "acme/api", kind: "github", runs: 12, tokens: 5400000, cost: usd(0, "plan", { planId: "kimi" }) },
    { key: "local:site", label: "local:site", kind: "local", runs: 4, tokens: 91000, cost: usd(1.25, "metered") },
  ],
  plans: [
    {
      id: "kimi",
      vendor: "Moonshot AI",
      hypothetical: false,
      price: { amount: 99, currency: "USD", per: "month" },
      attributedRuns: 12,
      attributedTokens: 5400000,
      amortizedPerRun: usd(3.3, "estimated"),
      apiEquiv: usd(44.49, "estimated"),
      verdict: { kind: "SAVING", usd: usd(4.89, "estimated") },
      windows: [
        { per: "5h", rolling: true, unit: "tokens", limit: null, peakRuns: 4, peakTokens: 1200000 },
        { per: "7d", rolling: true, unit: "tokens", limit: [1000000, 2000000], peakRuns: 9, peakTokens: 3000000 },
      ],
    },
    {
      id: "zai-max",
      vendor: "Z.ai",
      hypothetical: true,
      price: { amount: 15, currency: "USD", per: "month" },
      attributedRuns: 1,
      attributedTokens: 1000,
      amortizedPerRun: usd(6, "estimated"),
      apiEquiv: null,
      verdict: { kind: "WOULD_LOSE", usd: usd(2.4, "estimated") },
      windows: [{ per: "month", rolling: false, unit: "tokens", limit: 5000000, peakRuns: 1, peakTokens: 1000 }],
    },
  ],
  provenance: {
    total: usd(4.45, "estimated", { floor: true, coverage: 0.5 }),
    runsTotal: 16,
    runsUnmetered: 1,
    runsUnledgered: 2,
    runsLedgerTruncated: 1,
    ratesDrifted: 1,
    piAiPin: "0.9.7",
  },
});

const CANNED_BUDGET = () => ({
  unreachable: null,
  softHoldPct: 20,
  day: { reserved: 3, cap: 25, state: "ok" },
  week: { reserved: 4, cap: null, state: "ok" }, // cap in the worker's env, unknown to the admin
  month: { reserved: 9, cap: 40, state: "soft-hold" },
  tokens: { spent: 5400000, cap: 8000000, state: "ok", maxTokens: 200000 },
});

const CANNED_PAYLOAD = () => ({
  graph: buildGraphModel(CANNED()),
  fold: CANNED_FOLD(),
  costsUnreachable: null,
  window: "30d",
  costByTrigger: {
    "trigger:0": { cost: usd(0, "plan", { planId: "kimi" }), runs: 9 },
    "trigger:1": { cost: usd(1.25, "estimated", { coverage: 0.5 }), runs: 3 },
  },
  budget: CANNED_BUDGET(),
});

const cannedHtml = () => insightsHtml(CANNED_PAYLOAD(), { now: NOW });

// ---- 1. purity / import allowlist ----

test("insights-html.mjs imports only graph-html and panel, and reads no clock, randomness or environment", () => {
  const src = readFileSync(fileURLToPath(new URL("../src/insights-html.mjs", import.meta.url)), "utf8");
  const specs = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...specs].sort(), ["./graph-html.mjs", "./panel.mjs"], "exactly the two sanctioned imports, nothing else");
  assert.ok(!src.includes("require("), "no CJS loads");
  assert.ok(!src.includes("Date.now"), "the generation instant is injected as `now`, never read");
  assert.ok(!src.includes("Math.random"), "determinism is a test below");
  assert.ok(!/process\./.test(src), "no environment access");
  assert.ok(!src.includes("node:"), "no builtins, not even for a comment to name");
  assert.ok(!src.includes("readFileSync"), "no filesystem");
  assert.ok(!src.includes("innerHTML"), "the page script assigns text only");
});

// ---- 2. class parity vs the fold ----

test("INSIGHTS_COST_CLASSES is costs.mjs's COST_CLASSES byte for byte, frozen", () => {
  // The module may not import costs.mjs (that would drag in the worker's day bucketing), so this
  // deepEqual IS the anti-drift wire: a class minted in the fold without a drawing arm here goes
  // red instead of rendering as "unknown".
  assert.deepEqual([...INSIGHTS_COST_CLASSES], [...COST_CLASSES]);
  assert.ok(Object.isFrozen(INSIGHTS_COST_CLASSES));
});

// ---- 3. escaping / breakout ----

test("hostile flow, plan, repo, trigger and day strings cannot break out of markup or the json", () => {
  const payload = CANNED_PAYLOAD();
  payload.fold.byFlow[0].flow = '"><script>alert(1)</script>';
  payload.fold.byFlow[0].cost.planId = "</script><script>";
  payload.fold.plans[0].id = "</script><script>";
  payload.fold.byRepo[0].label = 'acme" onmouseover="alert(2)';
  payload.fold.byTrigger[1].label = "</script><script>evil()";
  // A hostile day string is not escaped but DROPPED: a day is an axis coordinate, and a non-date
  // coordinate has nowhere truthful to draw. The $77 canary proves the whole entry went with it.
  payload.fold.daily.push({ day: '"><script>', cost: usd(77, "metered"), runs: 1 });
  const out = insightsHtml(payload, { now: NOW });

  assert.equal(out.split("<script").length - 1, 0, "no script element at all: the console's one script is served by URL");
  assert.equal(out.split("</script").length - 1, 0, "and nothing a value carries can spell its close");
  assert.ok(!out.includes("<script>alert"), "the attack string never appears unescaped");
  assert.ok(out.includes("&lt;script&gt;") || out.includes("&lt;/script&gt;"), "it appears as entities instead");
  assert.ok(!out.includes("$77.00"), "the malformed-day entry is dropped whole, cost and all");
});

// ---- 4. determinism ----

test("same payload + same now is byte-identical, and every input array order is irrelevant", () => {
  assert.equal(cannedHtml(), cannedHtml());

  const base = insightsHtml(CANNED_PAYLOAD(), { now: NOW });
  const p = CANNED_PAYLOAD();
  p.fold.daily.reverse();
  p.fold.byFlow.reverse();
  p.fold.byModel.reverse();
  p.fold.byTrigger.reverse();
  p.fold.byRepo.reverse();
  p.fold.plans.reverse();
  p.fold.plans.find((pl) => pl.id === "kimi").windows.reverse();
  p.graph.nodes.reverse();
  p.graph.edges.reverse();
  p.graph.flags.reverse();
  p.graph.folders.reverse();
  p.costByTrigger = Object.fromEntries(Object.entries(p.costByTrigger).reverse());
  p.fold.dailyByFlow.reverse();
  for (const r of p.fold.dailyByFlow) r.days.reverse();
  p.budget = Object.fromEntries(Object.entries(p.budget).reverse());
  assert.equal(insightsHtml(p, { now: NOW }), base, "normalisation re-sorts everything; a permuted payload may not move a byte");
});

// ---- 5. well-formedness smoke ----

test("balanced markup, finite numbers everywhere, path grammar, and labelled chart svgs", () => {
  const out = cannedHtml();
  assert.equal(out.split("<svg").length, out.split("</svg>").length, "balanced <svg>");
  assert.equal((out.match(/<g[ >]/g) ?? []).length, (out.match(/<\/g>/g) ?? []).length, "balanced <g>");
  for (const word of ["NaN", "undefined", "Infinity"]) {
    assert.ok(!out.includes(word), `a non-finite value leaked into the page as ${word}`);
  }
  const vbs = [...out.matchAll(/viewBox="([^"]+)"/g)];
  assert.ok(vbs.length >= 1, "the topology svg carries a viewBox");
  for (const [, vb] of vbs) {
    const nums = vb.split(" ").map(Number);
    assert.equal(nums.length, 4);
    assert.ok(nums.every(Number.isFinite), "every viewBox is four finite numbers");
  }
  for (const [, d] of out.matchAll(/ d="([^"]*)"/g)) {
    assert.match(d, /^[MmCcLlHhVvZzAaQq0-9eE .,+-]+$/, `path grammar violated: ${d}`);
  }
  // Every svg is either decorative (a legend swatch, aria-hidden) or a labelled image: the daily
  // chart, the four breakdown lists, and the topology itself all carry role + aria-label.
  for (const [tag] of out.matchAll(/<svg[^>]*>/g)) {
    assert.ok(tag.includes('aria-hidden="true"') || (tag.includes('role="img"') && tag.includes("aria-label=")), `unlabelled svg: ${tag}`);
  }
  assert.ok(out.includes('aria-label="daily spend"'));
  for (const label of ["spend by flow", "spend by trigger", "spend by model", "spend by repo"]) {
    assert.ok(out.includes(`aria-label="${label}"`), `chart labelled: ${label}`);
  }
});

// ---- 6. zero external requests ----

test("nothing in the drawn sections can reach outside the console", () => {
  // The console's CSP (`default-src 'none'`, `self` for script, style, image and connect) is the browser's half of
  // this; the drawn sections hold no reference to load at all, which is the server's half.
  const out = cannedHtml();
  for (const needle of ["src=", "<link", "url(", "@import", "fetch", "XMLHttpRequest", "innerHTML"]) {
    assert.ok(!out.includes(needle), `forbidden over file://: ${needle}`);
  }
});

// ---- 7. money discipline (fmtCost is the only dollar renderer) ----

test("plan chips never become dollars, estimates wear tildes, floors wear ≥, nothing says free", () => {
  const out = cannedHtml();
  assert.ok(out.includes("plan:kimi"), "a plan-class cost renders as its chip text");
  assert.ok(!out.includes("$0.00"), "a covered or unrated run must never read as $0.00");
  assert.ok(!/free/i.test(out), "the fold cannot know that anything is free, so the page never says it");
  assert.ok(out.includes("~≥$3.10 est."), "the floored estimated day carries both marks");
  assert.ok(out.includes("~≥$4.45 est."), "the window total is floored and estimated, and says so");
  assert.ok(out.includes("$0 (unrated)"), "zero-rated renders the rate-table fact");
  assert.ok(out.includes("~$44.49 est. @ API"), "the flow api-equivalent is labelled and estimated");
  assert.ok(out.includes("SAVING"), "the owned verdict word renders");
  assert.ok(out.includes("WOULD LOSE") && out.includes(" (hypothetical)"), "the what-if verdict is worded and suffixed");
  assert.ok(out.includes("~$3.30 est./run"), "amortized is estimated, per run");
});

test("a null window limit renders undisclosed with no burn-down, and NO_BASELINE never shows a number", () => {
  const out = cannedHtml();
  assert.ok(out.includes("peak 5h rolling: 4 runs · 1200000 tok · limit undisclosed by vendor"));
  assert.ok(out.includes("peak 7d rolling: 9 runs · 3000000 tok · limit 1000000–2000000 tokens"));
  assert.ok(out.includes("peak month: 1 runs · 1000 tok · limit 5000000 tokens"));
  assert.ok(!/remaining/i.test(out), "no room-left arithmetic against a number the vendor never published");
  assert.ok(!/burn[- ]?down/i.test(out));

  const p = CANNED_PAYLOAD();
  p.fold.plans[0].apiEquiv = null;
  p.fold.plans[0].verdict = { kind: "NO_BASELINE", usd: usd(9.99, "estimated") }; // a smuggled number
  const page = insightsHtml(p, { now: NOW });
  assert.ok(page.includes("no API-rate baseline declared, set counterfactualModel to compare"));
  assert.ok(!page.includes("$9.99"), "NO_BASELINE renders the sentence and never a number, even a smuggled one");
});

// ---- 8. chart geometry via the exported helpers ----

test("layoutDailyChart: bars inside the plot, monotone x, gap days present, all-zero safe", () => {
  const lay = layoutDailyChart(CANNED_FOLD().daily, { width: 920, height: 160 });
  assert.equal(lay.bars.length, 3, "every day draws, gap day included");
  for (let i = 1; i < lay.bars.length; i += 1) {
    assert.ok(lay.bars[i].x > lay.bars[i - 1].x, "x advances monotonically with the day sequence");
  }
  for (const b of lay.bars) {
    assert.ok(b.x >= lay.plot.x && b.x + b.w <= lay.plot.x + lay.plot.w + 0.001, `bar ${b.day} inside the plot (x)`);
    assert.ok(b.y >= lay.plot.y - 0.001 && b.y + b.h <= lay.plot.y + lay.plot.h + 0.001, `bar ${b.day} inside the plot (y)`);
  }
  const gap = lay.bars.find((b) => b.day === "2026-07-30");
  assert.equal(gap.runs, 0);
  assert.equal(gap.cls, "zero");
  assert.equal(gap.h, 1, "a zero-run day is a 1px baseline tick, never skipped");
  const est = lay.bars.find((b) => b.day === "2026-07-31");
  assert.equal(est.cls, "estimated");
  assert.equal(est.floor, true);
  assert.equal(lay.yTicks.length, 4, "four nice-step gridlines");
  for (const t of lay.yTicks) assert.match(t.label, /^[<$~]/, "axis labels come from fmtUsd");

  const zero = layoutDailyChart([{ day: "2026-01-01", cost: usd(0, "metered"), runs: 0 }], { width: 920, height: 160 });
  assert.equal(zero.yTicks.length, 0, "an all-zero window draws no gridlines rather than dividing by zero");
  assert.equal(zero.bars.length, 1);
  assert.deepEqual(layoutDailyChart(null, {}).bars, [], "junk input lays out to nothing, never a throw");
});

test("layoutBarList: plan rows chip with no bar, estimated dashed class, unknown dash, nodeId guarded", () => {
  const rows = [
    { label: "fix", cost: usd(0, "plan", { planId: "kimi" }), runs: 12, apiEquiv: usd(44.49, "estimated") },
    { label: "tidy", cost: usd(1.25, "metered"), runs: 3 },
    { label: "est", cost: usd(2, "estimated", { floor: true }), runs: 1, nodeId: "n4" },
    { label: "zr", cost: usd(0, "zero-rated"), runs: 1 },
    { label: "junk", cost: null, runs: 0, nodeId: "constructor" },
  ];
  const laid = layoutBarList(rows, { width: 430 });
  const [fix, tidy, est, zr, junk] = laid;
  assert.equal(fix.barW, null, "a plan row draws NO bar");
  assert.equal(fix.chipText, "plan:kimi", "it draws the chip instead");
  assert.ok(fix.apiW > 0 && fix.apiText.includes("@ API"), "the api-equivalent ghost bar rides along");
  assert.ok(tidy.barW > 0 && tidy.cls === "metered");
  assert.equal(est.cls, "estimated");
  assert.equal(est.nodeId, "n4", "a minted ordinal rides through to the row");
  assert.ok(est.valueText.startsWith("~≥") && est.valueText.endsWith(" est."));
  assert.equal(zr.barW, 1, "zero-rated is a hairline tick");
  assert.equal(zr.valueText, "$0 (unrated)");
  assert.equal(junk.barW, null);
  assert.equal(junk.chipText, null);
  assert.equal(junk.valueText, "—", "a null cost degrades to the em dash");
  assert.equal(junk.nodeId, null, "a non-minted id (here a prototype-chain key) never rides through");
  laid.forEach((row, i) => assert.equal(row.y, i * 22, "rows stack at a fixed pitch"));
  assert.ok(tidy.barW < est.barW, "bars share one section scale (1.25 under 2)");
  assert.deepEqual(layoutBarList(null, {}), [], "junk input lays out to nothing");
});

// ---- 9. content canary / path leak ----

test("unexpected fields and host paths never reach the page; fullPaths widens group labels only", () => {
  const payload = CANNED_PAYLOAD();
  const inputs = CANNED();
  inputs.folderSkills["/Users/someone/private"] = {
    head: "def456",
    truncated: false,
    unreachable: null,
    skills: [{ name: "solo", isSub: false, group: null, aiTrigger: false, meta: null, mentions: [], unread: false }],
  };
  payload.graph = buildGraphModel(inputs);
  payload.fold.plans[0].secret = "CANARY-9f3"; // fields no allowlist names; a spread would leak them
  payload.fold.byFlow[0].secret = "CANARY-9f3";
  payload.fold.byTrigger[0].secret = "CANARY-9f3";
  payload.costByTrigger["trigger:0"].secret = "CANARY-9f3";
  const out = insightsHtml(payload, { now: NOW });
  assert.ok(!out.includes("CANARY-9f3"), "unknown fields must be structurally unreachable, not merely unused");
  assert.ok(!out.includes("/Users/someone/private"), "groups render their basename label by DEFAULT, never the path");
  assert.ok(out.includes("private"), "the basename label itself still renders");
  assert.ok(!out.includes('"trigger:0"'), "original trigger ids are server-side join vocabulary only");

  const full = insightsHtml(payload, { now: NOW, fullPaths: true });
  assert.ok(full.includes("/Users/someone/private"), "fullPaths: true labels local groups with their path");
  assert.ok(!full.includes("CANARY-9f3"), "the opt-in widens labels, not the allowlist");
});

// ---- 10. honesty counters, dual windows, retention ----

test("provenance counters, the pi-ai pin, the dual window statement and the date span all render", () => {
  const out = cannedHtml();
  assert.ok(out.includes("unmetered 1 · no ledger (not re-priceable) 2 · rates drifted 1 · ledgers truncated 1"));
  assert.ok(out.includes("pi-ai 0.9.7"));
  assert.ok(out.includes("~ marks estimates · metered = pi-ai computed prices, not invoices"));
  assert.ok(out.includes("spend window: last 30d"), "the spend window label");
  assert.ok(out.includes("topology: fixed 30d record window"), "the topology window beside it");
  assert.ok(out.includes("series bounded by retention (PI_LOG_RETENTION_DAYS) and the 92-day scan cap"));
  assert.ok(out.includes("topology (fixed 30d window)"), "the topology section restates its own window");
  assert.ok(out.includes("chip run counts use the topology window; spend badges use the spend window"));
  assert.ok(out.includes("spend window 2026-07-20 – 2026-08-01 UTC"), "the UTC date span of the fold window");
  assert.ok(out.includes("13 of 16"), "the fully-ledgered KPI: 16 - 1 unmetered - 2 unledgered");
  assert.ok(out.includes("top flow · tidy"), "the top flow is the biggest metered spender, not the plan bucket");

  // The bracketed counters only appear when nonzero: "rates drifted 0" reads as an accusation.
  const p = CANNED_PAYLOAD();
  p.fold.provenance.ratesDrifted = 0;
  p.fold.provenance.runsLedgerTruncated = 0;
  const quiet = insightsHtml(p, { now: NOW });
  assert.ok(!quiet.includes("rates drifted"));
  assert.ok(!quiet.includes("ledgers truncated"));

  const mtd = CANNED_PAYLOAD();
  mtd.window = "mtd";
  assert.ok(insightsHtml(mtd, { now: NOW }).includes("spend window: month to date"));
});

test("the spend layer badges triggers under their chips, amber only for estimated dollars", () => {
  const out = cannedHtml();
  const spendLayer = /<g id="spend">([\s\S]*?)<\/g>/.exec(out);
  assert.ok(spendLayer, "the spend layer exists inside the topology svg");
  assert.ok(spendLayer[1].includes("plan:kimi"), "the covered trigger badges its chip, not a dollar");
  assert.ok(spendLayer[1].includes(">~$1.25 est.</text>"), "the estimated trigger badges its typed dollar");
  assert.ok(spendLayer[1].includes('fill="#d29922"'), "estimated badges use the amber");
  assert.ok(out.includes('height="1" fill="#8b949e"'), "the gap day renders as a dim baseline tick");
});

test("breakdown lists cap at 8 rows and state the tail as one estimated aggregate", () => {
  const p = CANNED_PAYLOAD();
  p.fold.byRepo = Array.from({ length: 11 }, (_, i) => ({
    key: `r${i}`,
    label: `repo-${String(i).padStart(2, "0")}`,
    kind: "github",
    runs: 1,
    tokens: 10,
    cost: usd(11 - i, "metered"),
  }));
  const out = insightsHtml(p, { now: NOW });
  // Rows 9..11 carry $3 + $2 + $1: the tail is their sum, demoted to an estimate because a fold of
  // heterogeneous rows is no longer one measured number.
  assert.ok(out.includes("(+3 more · ~$6.00 est.)"), "totals never silently truncate");
  assert.ok(!out.includes("repo-10"), "the tail rows do not render individually");
  assert.ok(out.includes("repo-07"), "the eighth row still does");
});

// ---- 11. script hardening ----

/** The texts of a hidden list the body carries (`#insights-tips`, `#graph-nodes`), entity-decoded. */
function listTexts(out, id) {
  const m = new RegExp(`<ol id="${id}" class="hidden-tips" hidden>([^]*?)</ol>`).exec(out);
  assert.ok(m, `the body carries #${id}`);
  const dec = (t) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  return [...m[1].matchAll(/<li([^>]*)>([^<]*)<\/li>/g)].map((x) => ({ attrs: x[1], text: dec(x[2]) }));
}

test("one script that parses, minted-only data-node ids, bounded tips, one guarded node read", () => {
  const out = cannedHtml();
  new Function(CONSOLE_SCRIPT); // parse check: a syntax break in the served script goes red here, not in a browser
  assert.equal((CONSOLE_SCRIPT.match(/NODES\[(?!nid\])/g) ?? []).length, 1, "exactly one indexed read of the chips' data: the own-property guard's");
  assert.ok(CONSOLE_SCRIPT.includes("Object.prototype.hasOwnProperty.call(NODES, id)"), "and it is guarded");
  assert.ok(CONSOLE_SCRIPT.includes("/^n\\d+$/"), "the click replay guards its id before any DOM lookup");
  assert.ok(CONSOLE_SCRIPT.includes('MouseEvent("click"'), "row clicks replay through the DOM so the topology owns selection");
  assert.ok(CONSOLE_SCRIPT.includes("tip.textContent = TIPS[i]"), "tips reach the DOM as text only");

  const nodeIds = [...out.matchAll(/data-node="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(nodeIds.length >= 2, "the canned trigger rows link to their chips");
  for (const id of nodeIds) assert.match(id, /^n\d+$/, "only minted ordinals ride the DOM");

  const tips = listTexts(out, "insights-tips").map((t) => t.text);
  const refs = [...out.matchAll(/data-tip="([^"]*)"/g)].map((m) => Number(m[1]));
  assert.ok(refs.length > 0 && tips.length > 0);
  for (const i of refs) assert.ok(Number.isInteger(i) && i >= 0 && i < tips.length, "every data-tip ordinal is in bounds");
  assert.ok(tips.includes("2026-07-29 · $1.10 · 3 runs"), "daily tips carry the typed dollar");
  assert.ok(tips.some((t) => t.includes("1 failed (") && t.includes("$0.40")), "a trigger with failures states their cost in its tip");
});

test("the topology's chip data rides a hidden escaped list the script reads, and the view survives a reload via the hash", () => {
  const out = cannedHtml();
  assert.ok(out.includes('<div id="wrap">') && out.includes('<div id="tip">'), "the ids the script expects");
  const nodes = listTexts(out, "graph-nodes");
  const scene = buildGraphScene(CANNED_PAYLOAD().graph, { now: NOW });
  assert.deepEqual(nodes.map((n) => /data-id="([^"]*)"/.exec(n.attrs)[1]).sort(), Object.keys(scene.graphData.nodes).sort(), "one item per chip, by minted id");
  for (const n of nodes) {
    const id = /data-id="([^"]*)"/.exec(n.attrs)[1];
    assert.equal(n.text, scene.graphData.nodes[id].tip, `${id}: the chip's tooltip, as text`);
    for (const attr of ["data-nb", "data-w"]) {
      const words = new RegExp(`${attr}="([^"]*)"`).exec(n.attrs)[1].split(" ").filter(Boolean);
      for (const w of words) assert.match(w, /^[nw]\d+$/, `${id} ${attr}: minted ids only`);
    }
  }
  assert.ok(!out.includes('"trigger:'), "no original id reaches the list");
  // The behaviour the offline page's script had, in the console's: the hash keeps the view, the page never reloads
  // itself (the console's range picker is its refresh), and nothing is fetched for the topology.
  assert.ok(CONSOLE_SCRIPT.includes("location.hash") && CONSOLE_SCRIPT.includes("history.replaceState"), "view state survives a reload via the hash");
  const spend = CONSOLE_SCRIPT.slice(CONSOLE_SCRIPT.indexOf("// ---- the spend screen"), CONSOLE_SCRIPT.indexOf("// ---- the action forms"));
  assert.ok(spend.includes("function insightsPage()"), "the spend screen's part of the script is where this test looks");
  for (const word of ["location.reload", "setInterval", "fetch(", "XMLHttpRequest", "EventSource", "innerHTML", "insertAdjacentHTML"]) assert.ok(!spend.includes(word), `the spend screen's script holds no ${word}`);
});

// ---- 12. degrades ----

test("null payload, unreachable costs, missing joins and junk all degrade to a stated page", () => {
  const nothing = insightsHtml(null);
  assert.ok(nothing.includes("no graph model supplied; the page has nothing to draw"));
  assert.ok(nothing.includes("No cost data could be read for this window."), "a null fold is a stated absence");

  const unreachable = insightsHtml(
    { graph: buildGraphModel(CANNED()), fold: null, costsUnreachable: "records dir unreadable", window: "7d", costByTrigger: null },
    { now: NOW },
  );
  assert.ok(unreachable.includes("costs unreachable: records dir unreadable"), "the reason renders, escaped");
  assert.ok(unreachable.includes('<g id="root">') && unreachable.includes('<g id="spend">'), "the topology still renders whole");
  assert.ok(unreachable.includes("spend window: last 7d"), "the window statement survives a dead cost side");

  const noJoin = CANNED_PAYLOAD();
  noJoin.fold.byTrigger = null;
  assert.ok(insightsHtml(noJoin, { now: NOW }).includes("not computed (no list of triggers to join its runs to)"), "absence, not an empty table");

  const empty = CANNED_PAYLOAD();
  empty.fold.daily = [];
  assert.ok(insightsHtml(empty, { now: NOW }).includes("no runs in the spend window"));

  const zeroRuns = CANNED_PAYLOAD();
  zeroRuns.fold.provenance.runsTotal = 0;
  assert.ok(insightsHtml(zeroRuns, { now: NOW }).includes("no runs in the spend window"), "the zero-run banner");

  const allZero = CANNED_PAYLOAD();
  allZero.fold.daily = [
    { day: "2026-07-29", cost: usd(0, "metered"), runs: 0 },
    { day: "2026-07-30", cost: usd(0, "metered"), runs: 0 },
  ];
  assert.ok(insightsHtml(allZero, { now: NOW }).includes("no spend recorded"), "an all-zero window keeps its axis frame and says so");

  const noSubs = CANNED_PAYLOAD();
  noSubs.fold.plans = [];
  noSubs.subscriptionsInvalid = true;
  assert.ok(insightsHtml(noSubs, { now: NOW }).includes("subscriptions file missing or invalid: plans not scored"));
  const noFlag = CANNED_PAYLOAD();
  noFlag.fold.plans = [];
  assert.ok(!insightsHtml(noFlag, { now: NOW }).includes("subscriptions file missing"), "no flag, no accusation");

  for (const junk of [null, 42, "x", { graph: "no", fold: 7, window: 9, costByTrigger: [] }]) {
    const page = insightsHtml(junk, { now: NOW });
    assert.ok(page.includes("<svg"), "malformed input still yields a page, never a throw");
  }
});

// ---- 13. the budget panel (issue #181): facts only, states as words, the lever named ----

test("budget rows render used-vs-cap FACTS: known caps get a bar, unknown caps get words and nothing else", () => {
  const out = cannedHtml();
  assert.ok(out.includes("reserved 3 / cap 25 (overlay)"), "the day window's facts, byte for byte");
  assert.ok(out.includes("reserved 4 / cap unknown (worker env/default)"), "an overlay-unset cap is UNKNOWN, never guessed");
  assert.ok(out.includes("reserved 9 / cap 40 (overlay)"), "the month window's facts");
  assert.ok(out.includes(">soft-hold</span>"), "the state is a WORD; color only reinforces it");
  assert.ok(out.includes("5400000 / cap 8000000 tok"), "the token counter vs its overlay cap -- counts, never dollars");
  assert.ok(out.includes("per-job maxTokens 200000"), "the per-job budget rides the token row");
  assert.ok(out.includes("soft-hold band: 20% of each cap"), "the band caption renders only because pct is set");
  assert.ok(out.includes("adjust: /dispatch set dailyCap|weeklyCap|monthlyCap|dailyTokenCap|softHoldPct"), "the lever is named -- the panel exists to point at it");
  assert.ok(!/remaining/i.test(out), "used-vs-cap facts only; room-left arithmetic is the burn-down lie");

  // The unknown-cap row draws NO bar: count meter tracks (aria-hidden 220-wide svgs) -- one per
  // known-cap row (day, month, tokens), none for the week row.
  const meters = (out.match(/<svg width="220" height="12" aria-hidden="true">/g) ?? []).length;
  assert.equal(meters, 3, "three known caps, three meter tracks; the unknown-cap week row draws none");
});

test("budget degrades: off windows, an unreachable queue, junk states, and a missing slice", () => {
  const offPayload = CANNED_PAYLOAD();
  offPayload.budget.week = { reserved: 0, cap: null, state: "ok" };
  const off = insightsHtml(offPayload, { now: NOW });
  assert.ok(off.includes("off · no cap set"), "week/month with no cap and nothing reserved is OFF, not zero");

  const downPayload = CANNED_PAYLOAD();
  downPayload.budget.unreachable = "timed out reaching the queue";
  downPayload.budget.day = { reserved: null, cap: 25, state: "ok" };
  downPayload.budget.tokens = { spent: null, cap: 8000000, state: "ok", maxTokens: null };
  const down = insightsHtml(downPayload, { now: NOW });
  assert.ok(down.includes("budget unreachable: timed out reaching the queue"), "the banner states the absence");
  assert.ok(down.includes("cap 25 (overlay) · reserved unavailable (queue unreachable)"), "caps stay facts; reserved does not invent a zero");

  const junkPayload = CANNED_PAYLOAD();
  junkPayload.budget.day.state = "critical!!";
  const junk = insightsHtml(junkPayload, { now: NOW });
  assert.ok(!junk.includes("critical"), "a junk state degrades toward SILENCE -- it can hide an alarm, never invent one");

  const bare = CANNED_PAYLOAD();
  delete bare.budget;
  assert.ok(insightsHtml(bare, { now: NOW }).includes("no budget data in this payload"), "a missing slice is a stated absence");
});

// ---- 14. the line charts (issue #181): shared scales, dashed estimates, honest gaps ----

test("layoutFlowLines: one scale across panels, band-center x, dashed segments where an estimated day touches", () => {
  const lay = layoutFlowLines(CANNED_FOLD().dailyByFlow, {});
  assert.equal(lay.panels.length, 2);
  const [fix, tidy] = lay.panels;
  assert.equal(fix.flow, "fix", "window total desc: fix outspends tidy");
  for (const panel of lay.panels) {
    for (let i = 1; i < panel.points.length; i += 1) {
      assert.ok(panel.points[i].x > panel.points[i - 1].x, "monotone x");
    }
    for (const pt of panel.points) {
      assert.ok(pt.x >= panel.plot.x - 0.001 && pt.x <= panel.plot.x + panel.plot.w + 0.001, "inside the plot in x");
      assert.ok(pt.y >= panel.plot.y - 0.001 && pt.y <= panel.plot.y + panel.plot.h + 0.001, "inside the plot in y");
    }
  }
  assert.deepEqual(fix.points.map((p) => p.x), tidy.points.map((p) => p.x), "the SAME band centers: one x-domain across multiples");
  assert.deepEqual(fix.segments.map((s) => s.dashed), [false, true], "the segment touching the estimated day wears the estimate");
  assert.deepEqual(tidy.segments.map((s) => s.dashed), [false, false], "an all-metered flow stays solid, gap day included");
  const zeroDay = fix.points[1];
  assert.equal(zeroDay.y, fix.plot.y + fix.plot.h, "a zero-run day sits ON the baseline -- a $0 day is a measured fact");
  assert.ok(lay.scaleMax > 0);
  assert.equal(fix.yTicks.length, 2, "two gridlines; four in a 96px panel is noise");
});

test("layoutFlowLines: top-N cut aggregates the rest honestly, junk never throws", () => {
  const rows = CANNED_FOLD().dailyByFlow;
  const lay = layoutFlowLines(rows, { top: 1 });
  assert.equal(lay.panels.length, 1);
  assert.equal(lay.restCount, 1);
  assert.equal(lay.restAgg.class, "estimated", "an aggregate over heterogeneous rows is at best an estimate");
  assert.deepEqual(layoutFlowLines(null, {}).panels, []);
  assert.deepEqual(layoutFlowLines([{ flow: 7, days: "x" }], {}).panels.length, 1, "junk rows normalize instead of throwing");
});

test("layoutCumulative: monotone running total, demoted from the first estimated day onward, typed end label", () => {
  const lay = layoutCumulative(CANNED_FOLD().daily, {});
  assert.equal(lay.points.length, 3);
  for (let i = 1; i < lay.points.length; i += 1) {
    assert.ok(lay.points[i].total >= lay.points[i - 1].total, "a running total never goes down");
    assert.ok(lay.points[i].y <= lay.points[i - 1].y + 0.001, "so the line never rises in SVG y");
  }
  assert.deepEqual(lay.points.map((p) => p.demoted), [false, false, true], "the estimate enters on the estimated day and never leaves");
  assert.deepEqual(lay.segments.map((s) => s.dashed), [false, true]);
  assert.deepEqual(lay.endTotal, { usd: 4.2, class: "estimated", floor: true }, "the end label is the running TYPED total");
  assert.deepEqual(layoutCumulative([], {}).points, []);
  assert.deepEqual(layoutCumulative(null, {}).points, []);
});

test("the flow panels render with text-borne identity; an absent series is an absent section", () => {
  const out = cannedHtml();
  assert.ok(out.includes("daily spend by flow"), "the section renders when the fold carries the series");
  assert.ok(/aria-label="daily spend · fix"/.test(out), "each panel is labelled by its flow -- identity by TEXT, never hue");
  assert.ok(out.includes(">cumulative</div>"), "the cumulative mini-chart rides under the daily columns");

  const bare = CANNED_PAYLOAD();
  delete bare.fold.dailyByFlow;
  const page = insightsHtml(bare, { now: NOW });
  assert.ok(!page.includes("daily spend by flow"), "a fold that predates the series gets NO section -- absence, never an empty grid");
});

test("a hostile flow name in the series stays entity-escaped in panel titles and aria labels", () => {
  const p = CANNED_PAYLOAD();
  p.fold.dailyByFlow[0].flow = '"><script>alert(1)</script>';
  p.fold.dailyByFlow[0].flowKey = "x";
  const out = insightsHtml(p, { now: NOW });
  assert.equal((out.match(/<script/g) ?? []).length, 0, "still no script element");
  assert.ok(out.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "the hostile name renders as entities");
});

// ---- scoped limits in the budget panel (issue #242) ----

test("scoped rows render facts with the assembler's state words; config-only concurrency; junk state falls to ok", () => {
  const p = CANNED_PAYLOAD();
  p.budget = {
    ...CANNED_BUDGET(),
    scoped: [
      { scope: "acme/web", day: { used: 3, cap: 10, state: "ok" }, week: { used: 12, cap: 40, state: "over" }, month: null, concurrent: 1 },
      { scope: "/srv/site", day: { used: null, cap: 4, state: "junk-word" }, week: null, month: null, concurrent: null },
    ],
    scopedInvalid: null,
  };
  const page = insightsHtml(p, { now: NOW });
  assert.ok(page.includes("scoped limits (scoped-limits.json)"), "the scoped block is labeled");
  assert.ok(page.includes("day used 3 / cap 10"), "used/cap as words");
  assert.ok(page.includes("week used 12 / cap 40"), "every capped window rides");
  assert.ok(page.includes("concurrent ≤1 (config; in-flight not shown)"), "concurrency is config-only, said so");
  assert.ok(page.includes("day used ? / cap 4"), "an unreadable counter cell renders as ?, never an invented zero");
  assert.ok(!page.includes("junk-word"), "a junk state falls to ok and never reaches the page");
  assert.ok(page.includes("dispatch_limit_add/edit/delete"), "the scoped lever is named");
});

test("a scoped row's dollar windows render as exact micro-dollars; junk and an old payload draw none (#507)", () => {
  const p = CANNED_PAYLOAD();
  p.budget = {
    ...CANNED_BUDGET(),
    scoped: [
      { scope: "project:shop", day: null, week: null, month: null, concurrent: null, usd: { day: null, week: { usedMicros: 6_340_917, capMicros: 45_000_000 }, month: null } },
      { scope: "model:anthropic/claude-sonnet-4-5", day: null, week: null, month: null, concurrent: null, usd: { day: { usedMicros: null, capMicros: 5_000_000 }, week: { usedMicros: 1, capMicros: 0 }, month: "junk" } },
      { scope: "acme/web", day: { used: 2, cap: 10, state: "ok" }, week: null, month: null, concurrent: 1 },
    ],
    scopedInvalid: null,
  };
  const page = insightsHtml(p, { now: NOW });
  const row = (scope) => page.match(new RegExp(`<div class="row"><span class="wl">${scope.replace(/[/:]/g, "\\$&")}</span><span>([^<]*)</span>`))?.[1] ?? null;
  assert.equal(row("project:shop"), "week spent+held $6.340917 / cap $45.00");
  assert.equal(row("model:anthropic/claude-sonnet-4-5"), "day spent+held ? / cap $5.00", "an unread counter is ?, a zero cap and junk draw nothing");
  assert.equal(row("acme/web"), "day used 2 / cap 10 · concurrent ≤1 (config; in-flight not shown)", "a payload row without the key draws what it always did");
});

test("a project row's size rides beside its scope, so a size-only row is never a bare label (#599)", () => {
  const p = CANNED_PAYLOAD();
  p.budget = {
    ...CANNED_BUDGET(),
    scoped: [
      { scope: "project:billing", day: null, week: null, month: null, concurrent: null, usd: {}, size: ["memory 8g", "4 CPUs", 7, ""] },
      { scope: "project:web", day: null, week: null, month: null, concurrent: null, usd: { week: { usedMicros: 1_000_000, capMicros: 45_000_000 } }, size: [] },
    ],
    scopedInvalid: null,
  };
  const page = insightsHtml(p, { now: NOW });
  const row = (scope) => page.match(new RegExp(`<div class="row"><span class="wl">${scope.replace(/[/:]/g, "\\$&")}</span><span>([^<]*)</span>`))?.[1] ?? null;
  assert.equal(row("project:billing"), "memory 8g · 4 CPUs", "the size in sizeBits' words; junk entries dropped");
  assert.equal(row("project:web"), "week spent+held $1.00 / cap $45.00");
});

test("a pre-#242 payload (no scoped key) and an invalid limits file both state their absence honestly", () => {
  const base = cannedHtml(); // CANNED_BUDGET carries no `scoped` -- the pre-#242 payload shape
  assert.ok(!base.includes("scoped limits (scoped-limits.json)"), "no scoped block invented for an old payload");
  const p = CANNED_PAYLOAD();
  p.budget = { ...CANNED_BUDGET(), scoped: [], scopedInvalid: "scoped-limits file is not valid JSON: x" };
  const page = insightsHtml(p, { now: NOW });
  assert.ok(page.includes("scoped limits: file invalid"), "an invalid file is a stated absence, not a silent gap");
});

// ---- issue #418: no half character reaches the page, and labels are cut in columns ----

test("no field of the page carries half a character, raw or escaped (#418)", () => {
  // THE INJECTION: an odd prefix and a run of emoji appended to every free-text field of the topology
  // input and of the fold, so that every even code-unit cap on the page lands between the halves of a
  // pair. Before issue #418 the page carried dozens of raw lone surrogates and the embedded JSON the
  // escaped text of as many more, which a scan of the page text alone cannot see.
  const tail = "x" + "\u{1f600}".repeat(100);
  const FREE = /^(name|label|flow|flowKey|hint|description|model|provider|key|planId|id|vendor|command|package|scope|target|childFlow|parentFlow|per|unit|any|all)$/;
  const inject = (o) => {
    if (Array.isArray(o)) return o.map((v) => (typeof v === "string" ? v + tail : inject(v)));
    if (o && typeof o === "object") {
      const out = {};
      for (const [k, v] of Object.entries(o)) out[k] = typeof v === "string" && FREE.test(k) ? v + tail : FREE.test(k) && Array.isArray(v) ? v.map((s) => (typeof s === "string" ? s + tail : inject(s))) : inject(v);
      return out;
    }
    return o;
  };
  const payload = { ...CANNED_PAYLOAD(), graph: buildGraphModel(inject(CANNED())), fold: inject(CANNED_FOLD()) };
  const page = insightsHtml(payload, { now: NOW });
  assert.ok(page.includes("\u{1f600}"), "the injection reached the page, or this test checks nothing");
  const raw = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  assert.doesNotMatch(page, raw, "no raw half character");
  const escaped = /\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f][0-9a-f]{2})|(?<!\\ud[89ab][0-9a-f]{2})\\ud[c-f][0-9a-f]{2}/i;
  assert.doesNotMatch(page, escaped, "and no escaped one anywhere");
});

test("a list label and a plan chip are sized in columns (#418)", () => {
  // The label column is a fixed 150px at 11px: twenty CJK characters ran into the bars beside them.
  const [row] = layoutBarList([{ label: "\u4f1a\u793e\u306e\u30ea\u30dd\u30b8\u30c8\u30ea\u540d\u524d\u30c6\u30b9\u30c8", cost: usd(0, "plan", { planId: "\u4f1a\u793e\u30d7\u30e9\u30f3" }), runs: 1 }], { width: 430 });
  assert.equal(row.labelText, "\u4f1a\u793e\u306e\u30ea\u30dd\u30b8\u30c8\u30ea\u540d\u2026", "cut to twenty columns, the ellipsis costing two");
  assert.equal(row.chipText, "plan:\u4f1a\u793e\u30d7\u30e9\u30f3");
  // The chip's width is drawn from its text: 5 + 5 * 2 columns at 6px, plus 12 (it was 72, by code units).
  const page = insightsHtml({ ...CANNED_PAYLOAD(), fold: { ...CANNED_FOLD(), byFlow: [{ flow: "fix", flowKey: "fix", cost: usd(0, "plan", { planId: "\u4f1a\u793e\u30d7\u30e9\u30f3" }), runs: 1 }] } }, { now: NOW });
  assert.match(page, /<rect x="150" y="3" width="102" height="15" rx="7"/, "the plan chip is 102px wide");
  // A plan id too long for the chip's capped rect is cut to what the rect holds: the text ran past the
  // rect and past the SVG. Five and twelve emoji at three columns and the two-column ellipsis, at 6px.
  const long = insightsHtml({ ...CANNED_PAYLOAD(), fold: { ...CANNED_FOLD(), byFlow: [{ flow: "fix", flowKey: "fix", cost: usd(0, "plan", { planId: "\u{1f600}".repeat(20) }), runs: 1 }] } }, { now: NOW });
  assert.match(long, new RegExp(`<rect x="150" y="3" width="270" height="15" rx="7"[^>]*/><text x="157" y="[0-9.]+" font-size="10" fill="[^"]+">plan:${"\u{1f600}".repeat(12)}\u2026</text>`, "u"));
  // AT THE CAP: a plan chip that fits its capped rect is left exactly as it was (forty-three columns is
  // 270px of a 272px rect), and one column more is cut.
  const plan = (id) => insightsHtml({ ...CANNED_PAYLOAD(), fold: { ...CANNED_FOLD(), byFlow: [{ flow: "fix", flowKey: "fix", cost: usd(0, "plan", { planId: id }), runs: 1 }] } }, { now: NOW });
  assert.match(plan("p".repeat(38)), new RegExp(`width="270" height="15" rx="7"[^>]*/><text[^>]*>plan:${"p".repeat(38)}</text>`));
  assert.match(plan("p".repeat(39)), new RegExp(`width="270" height="15" rx="7"[^>]*/><text[^>]*>plan:${"p".repeat(37)}\u2026</text>`, "u"));
  const ascii = layoutBarList([{ label: "a-label-that-is-longer-than-twenty", cost: null, runs: 0 }], { width: 430 })[0];
  assert.equal(ascii.labelText, "a-label-that-is-long\u2026", "an ASCII label is cut exactly where it was");
});

// ---- nothing on the page overlaps a wire, a loop or another label (issue #483) ----

test("the cumulative end label sits inside its chart, above its line and off every point (issue #483)", () => {
  // It started 6px right of the last point, which is the plot's right edge whenever the window's last day
  // ran, so it ran past the svg and was cut. A total equal to the scale maximum puts the last point on the
  // plot's top line, the case where a label above it has least room.
  const series = [
    CANNED_FOLD().daily,
    Array.from({ length: 30 }, (_, i) => ({ day: `2026-07-${String(i + 1).padStart(2, "0")}`, cost: usd(0.4 + (i % 3) * 0.1, i > 20 ? "estimated" : "metered", { floor: i === 29 }), runs: 2 })),
    [{ day: "2026-07-01", cost: usd(1, "metered"), runs: 1 }, { day: "2026-07-02", cost: usd(1, "metered"), runs: 1 }],
    [{ day: "2026-07-01", cost: usd(12345.67, "estimated", { floor: true }), runs: 1 }],
  ];
  let lifted = 0;
  for (const daily of series) {
    const lay = layoutCumulative(daily, {});
    const el = lay.endLabel;
    const left = el.anchor === "end" ? el.x - el.width : el.x;
    const box = { x0: left, x1: left + el.width, y0: el.y - 9, y1: el.y + 2 };
    assert.ok(box.x0 >= 0 && box.x1 <= lay.width, `the end label spans ${box.x0}..${box.x1} in a ${lay.width}px chart`);
    assert.ok(box.y0 >= 0, `the end label's top is at ${box.y0}`);
    for (const t of lay.yTicks) assert.ok(!(box.y0 < t.y + 0.5 && box.y1 > t.y - 0.5), `the end label crosses the ${t.label} gridline`);
    if (lay.yTicks.some((t) => lay.endLabel.y === t.y - 3)) lifted++;
    for (const pt of lay.points) {
      const hit = pt.x + 2 > box.x0 && pt.x - 2 < box.x1 && pt.y + 2 > box.y0 && pt.y - 2 < box.y1;
      assert.ok(!hit, `the end label covers the point of ${pt.day}`);
    }
    for (const sg of lay.segments) {
      for (let k = 0; k <= 16; k++) {
        const x = sg.x1 + ((sg.x2 - sg.x1) * k) / 16;
        const y = sg.y1 + ((sg.y2 - sg.y1) * k) / 16;
        assert.ok(!(x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1), "the end label sits on its own line");
      }
    }
  }
  assert.ok(lifted >= 1, "a series whose label would cross a gridline is among them");
  const out = cannedHtml();
  const el = layoutCumulative(CANNED_FOLD().daily, {}).endLabel;
  assert.ok(out.includes(`<text x="${el.x}" y="${el.y}" text-anchor="end" font-size="9"`), "the page draws the label where the layout put it, anchored at its end");
});

test("a trigger's spend badge sits above its re-arm loop on the page (issue #483)", () => {
  // The badge was drawn at the chip's top + 53 and the loop ran at + 55, so the dollars sat on the dashed
  // loop. The badge now takes the scene's own line, and the scene routes the loop below it.
  const p = CANNED_PAYLOAD();
  p.costByTrigger["trigger:0"] = { cost: usd(1.55, "metered"), runs: 4 };
  const out = insightsHtml(p, { now: NOW });
  const spend = /<g id="spend">(.*?)<\/g>/.exec(out)[1];
  const badges = [...spend.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*>([^<]*)<\/text>/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), text: m[3] }));
  const loops = [...out.matchAll(/<g class="gwire gcron" id="[^"]+"><path d="([^"]+)"/g)].map((m) => m[1].match(/-?\d+(?:\.\d+)?/g).map(Number));
  assert.ok(badges.some((b) => b.text === "$1.55") && loops.length >= 1, "the scene has a badged cron trigger to check");
  let checked = 0;
  for (const nums of loops) {
    const xs = nums.filter((_, i) => i % 2 === 0);
    const ys = nums.filter((_, i) => i % 2 === 1);
    const run = Math.max(...ys);
    for (const b of badges) {
      // The badge under this loop's chip: its start is inside the loop's span and above the loop's run.
      if (b.x < Math.min(...xs) || b.x > Math.max(...xs) || b.y > run || b.y < Math.min(...ys)) continue;
      assert.ok(b.y + 3 < run - 1, `badge ${JSON.stringify(b.text)} at y ${b.y} sits on the loop running at ${run}`);
      checked++;
    }
  }
  assert.ok(checked >= 1, "at least one badge sits over a loop's chip");
});

test("a small topology is not blown up past a real deployment's scale (issue #483)", () => {
  // With the viewBox fitted to what is drawn, a one-trigger scene filled the whole pane at several times the
  // scale of a real page. The pane holds at most 1.35 page pixels per scene unit, and a small scene sits centred.
  const one = CANNED();
  one.triggers.triggers = [one.triggers.triggers[0]];
  one.folderSkills["/srv/site"].skills = [one.folderSkills["/srv/site"].skills[1]];
  one.triggers.triggers[0].flow = "notify";
  one.chainEdges.edges = [];
  for (const graph of [buildGraphModel(one), buildGraphModel(CANNED())]) {
    const out = insightsHtml({ graph, fold: null, costsUnreachable: null, window: "30d", costByTrigger: null }, { now: NOW });
    const m = /<svg id="graph" class="canvas" width="([\d.]+)" viewBox="[\d. -]+ ([\d.]+) [\d.]+"/.exec(out);
    assert.ok(m, "the pane carries its scale cap");
    assert.ok(Number(m[1]) <= Number(m[2]) * 1.35 + 0.1, `width ${m[1]} for a ${m[2]}-unit scene`);
  }
});

test("a plan-covered trigger's badge reads plan:<id>, never a dollar, from the real fold (issue #492)", () => {
  // The fold demoted a bucket of plan-covered runs to "estimated", so the badge read "~$0 est." beside a
  // by-model table saying plan:kimi. Built here through foldTriggerCosts itself, not a hand-typed badge.
  const row = { provider: "kimi-coding", model: "kimi-k2", calls: 2, input: 4000000, output: 2000000, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 6000000, cost: 0, unpriced: 0 };
  const run = (jobId) => ({
    jobId, kind: "local", target: "local:site", flow: "build-report", startedAt: "2026-08-10T03:00:00.000Z", endedAt: "2026-08-10T03:04:00.000Z", outcome: "completed",
    tokens: { input: 4000000, output: 2000000, total: 6000000, cost: 0, metered: true, calls: 2, unpriced: 0, unresolved: 0 },
    usage: { v: 1, piAi: "1.2.3", truncated: 0, models: [row] }, provider: "kimi-coding", model: "kimi-k2",
  });
  const subs = [{ id: "kimi", vendor: "Moonshot AI", provider: "kimi-coding", models: ["*"], price: { amount: 99, currency: "USD", per: "month" }, hypothetical: false, counterfactualModel: null, windows: [] }];
  const pricing = { getPricedModel: () => null, isZeroRated: () => false, reprice: () => null, listPricedModels: () => [], piAiVersion: () => "1.2.3" };
  const triggerJoin = { byJobId: { "r-1": { key: "trigger:0", index: 0, type: "cron", label: "nightly 0 3 * * *" }, "r-2": { key: "trigger:0", index: 0, type: "cron", label: "nightly 0 3 * * *" } } };
  const costByTrigger = foldTriggerCosts({ records: [run("r-1"), run("r-2")], subscriptions: subs, pricing, triggerJoin });
  const p = CANNED_PAYLOAD();
  p.costByTrigger = costByTrigger;
  const out = insightsHtml(p, { now: NOW });
  const spend = /<g id="spend">(.*?)<\/g>/.exec(out)[1];
  assert.ok(spend.includes(">plan:kimi</text>"), `trigger:0's plan-covered spend reads plan:kimi: ${spend}`);
  assert.ok(!/>~?\$0(\.00)? ?(est\.)?<\/text>/.test(spend), "and no badge reads $0");
});

test("a trigger's spend badge fits its chip, the whole text in a tooltip (issue #492)", () => {
  // A plan badge carries the plan's free-form id, and a long one ran past the chip onto the wires beside it.
  const long = "customer-facing-enterprise-plan-2026"; // under the page's 40-character id clip
  const p = CANNED_PAYLOAD();
  p.costByTrigger["trigger:0"] = { cost: usd(0, "plan", { planId: long }), runs: 9 };
  const out = insightsHtml(p, { now: NOW });
  const layout = buildGraphScene(p.graph, { now: NOW }).layout;
  const chip = layout.nodes.find((n) => n.node.id === "trigger:0");
  const m = new RegExp(`<text x="${chip.x + 16}" y="${chip.y + 53}" font-size="10" fill="[^"]+">([^<]*)<title>([^<]*)</title></text>`).exec(out);
  assert.ok(m, "the long badge is cut and carries its tooltip");
  assert.equal(m[2], `plan:${long}`, "the tooltip holds the whole badge");
  assert.ok(m[1].endsWith("…") && 16 + drawnColumns(m[1]) * 6 <= chip.w - 4, `the cut badge ${JSON.stringify(m[1])} fits a ${chip.w}px chip`);
  // A badge that fits is drawn whole and carries no tooltip, byte for byte as before.
  assert.ok(insightsHtml(CANNED_PAYLOAD(), { now: NOW }).includes(">plan:kimi</text>"), "a short badge is untouched");
});

// ---- issue #499 part C: by project ----

test("the breakdown gains a by-project list keyed by id, with names escaped and isolated under it", () => {
  const p = CANNED_PAYLOAD();
  p.fold.byProject = [
    { key: "shop", label: "shop", runs: 3, tokens: 100, cost: usd(1.25, "metered") },
    { key: "constructor", label: "constructor", runs: 1, tokens: 10, cost: usd(0.5, "metered") },
    { key: null, label: "(no project)", runs: 2, tokens: 10, cost: usd(0.25, "metered") },
    { key: "<script>", label: "<script>", runs: 1, tokens: 1, cost: usd(0.1, "metered") },
  ];
  p.projects = [
    { id: "shop", name: "Web‮shop <b>" },
    { id: "constructor", name: null },
    { id: "Bad Id", name: "ignored" },
  ];
  const out = insightsHtml(p, { now: NOW });
  assert.ok(out.includes("<h3>by project</h3>"), "the section renders");
  assert.ok(out.includes('aria-label="spend by project"'));
  assert.ok(out.includes(">shop</text>") && out.includes(">constructor</text>") && out.includes(">(no project)</text>"), "bars carry the id, and the no-project bucket");
  assert.ok(!out.includes(">&lt;script&gt;</text>"), "a non-id key never renders as a bar label");
  assert.ok(!out.includes("‮"), "the override never reaches the page");
  assert.ok(out.includes('<span class="pid">shop</span> <bdi>Web\\u{202E}shop &lt;b&gt;</bdi>'), "escaped, HTML-escaped and isolated in a bdi");
  assert.ok(!out.includes("ignored"), "a name for an id that is not an id is dropped");
  assert.equal(insightsHtml(p, { now: NOW }), out, "byte-deterministic");
});

test("a fold without byProject draws no by-project section, never an empty list that reads as no spend", () => {
  const out = insightsHtml(CANNED_PAYLOAD(), { now: NOW });
  assert.ok(!out.includes("by project"));
});

test("the page's restated project id rule is the worker's rule (PR #569's review: the third copy, bolted)", () => {
  assert.equal(INSIGHTS_PROJECT_ID_RE.source, PROJECT_ID_RE.source);
  assert.equal(INSIGHTS_PROJECT_ID_RE.flags, PROJECT_ID_RE.flags);
});

test("a key that is not an id JOINS the one (no project) bar, never a second one with the same label", () => {
  const p = CANNED_PAYLOAD();
  p.fold.byProject = [
    { key: null, label: "(no project)", runs: 1, tokens: 10, cost: usd(1, "metered") },
    { key: "Bad Key", label: "Bad Key", runs: 2, tokens: 5, cost: usd(2, "metered") },
    { key: "shop", label: "shop", runs: 1, tokens: 1, cost: usd(0.5, "metered") },
  ];
  const out = insightsHtml(p, { now: NOW });
  assert.equal(out.split(">(no project)</text>").length - 1, 1, "one bar");
  assert.ok(out.includes("$3.00"), "it carries both rows' spend");
});

// ---- the budget split (issue #507) ----

const SM = 1_000_000;
/** The assembler's split slice for a live envelope, with a host, a plan's reason and junk the page must not carry. */
const SPLIT = () => ({
  window: "week",
  totalMicros: 100 * SM,
  floors: { _other: 0, platform: 10 * SM, shop: 10 * SM },
  delegation: true,
  stateProblem: null,
  state: { planId: "3f9a0c1d2e4b5a67", writer: "portfolio-job", appliedAt: "2026-10-05T06:01:12.000Z", validUntil: "2026-10-19T06:01:12.000Z", clamped: true, allocations: { _other: 0, platform: 30 * SM, shop: 70 * SM }, unallocated: 0, reasons: { shop: "CANARY-REASON-TEXT" } },
  mismatch: false,
  spend: { deployment: 82_500_000, projects: { _other: 1_250_000, platform: 4_250_000, shop: 77 * SM } },
  log: [
    { at: "2026-10-05T12:30:00.000Z", host: "CANARY-HOST", writer: "operator-session", outcome: "refused", reason: "plan-too-soon", planId: "aaaaaaaaaaaaaaaa" },
    { at: "2026-10-05T06:01:12.000Z", host: "CANARY-HOST", writer: "portfolio-job", outcome: "applied", reason: null, planId: "3f9a0c1d2e4b5a67" },
  ],
  counts: { refusals: { "allocation-cap": 3, "envelope-mismatch": 0, "portfolio-no-envelope": 0, "portfolio-snapshot-oversize": 1 }, plans: { applied: 2, "plan-stale": 1 } },
});
const splitPage = (allocation, over = {}) => insightsHtml({ ...CANNED_PAYLOAD(), allocation, ...over }, { now: NOW });

test("the budget split's live shape: the envelope, the plan, the headroom, the counts and the history, composed exactly (#507)", () => {
  const out = splitPage(SPLIT());
  assert.ok(out.includes("<section><h2>budget split</h2>"), "a section under the caps");
  assert.ok(out.indexOf("<h2>budget split</h2>") > out.indexOf("<h2>budget</h2>") && out.indexOf("<h2>budget split</h2>") < out.indexOf("<h2>daily spend</h2>"));
  assert.ok(out.includes('<div class="row"><span class="wl">envelope</span><span>$100.00 per week · delegation on</span></div>'));
  assert.ok(out.includes('<div class="row"><span class="wl">plan</span><span>plan 3f9a0c1d2e4b5a67 · written by portfolio-job · applied <time datetime="2026-10-05T06:01:00Z" data-time="exact">2026-10-05 06:01 UTC</time> · until <time datetime="2026-10-19T06:01:00Z" data-time="exact">2026-10-19 06:01 UTC</time> · clamped by the step</span></div>'), "the instants as <time>, UTC text inside (#710, review round 1)");
  assert.ok(out.includes('<div class="row"><span class="wl">headroom</span><span>unallocated $0.00 · deployment spent $82.50 of $100.00</span></div>'));
  assert.ok(out.includes('<div class="small">refusals in runs on this host, last 30d: allocation-cap 3 · envelope-mismatch 0 · portfolio-no-envelope 0 · portfolio-snapshot-oversize 1</div>'));
  assert.ok(out.includes('<div class="small">plans collected in runs on this host, last 30d: applied 2 · plan-stale 1</div>'));
  assert.ok(out.includes('<tr><td><time datetime="2026-10-05T12:30:00Z" data-time="exact">2026-10-05 12:30 UTC</time></td><td>operator-session</td><td>refused</td><td>plan-too-soon</td><td class="pid">aaaaaaaaaaaaaaaa</td></tr>'));
  assert.ok(out.includes('<tr><td><time datetime="2026-10-05T06:01:00Z" data-time="exact">2026-10-05 06:01 UTC</time></td><td>portfolio-job</td><td>applied</td><td></td><td class="pid">3f9a0c1d2e4b5a67</td></tr>'));
  assert.ok(out.includes('$77.00 spent of $70.00 · floor $10.00 <tspan fill="'), "the overspent row says over in words");
  assert.ok(out.includes(">$4.25 spent of $30.00 · floor $10.00</text>"), "a row within its allocation carries no word");
  const tips = listTexts(out, "insights-tips").map((t) => t.text);
  assert.ok(tips.includes("shop · allocated $70.00 · spent $77.00 · floor $10.00 · over its allocation"));
  assert.ok(tips.includes("platform · allocated $30.00 · spent $4.25 · floor $10.00"));
  assert.ok(!out.includes("CANARY-HOST"), "no host reaches a page meant to be shared");
  assert.ok(!out.includes("CANARY-REASON-TEXT"), "a plan's reason text is the panel's alone");
  assert.equal(splitPage(SPLIT()), out, "byte-deterministic");
  const permuted = SPLIT();
  permuted.floors = Object.fromEntries(Object.entries(permuted.floors).reverse());
  permuted.spend.projects = Object.fromEntries(Object.entries(permuted.spend.projects).reverse());
  assert.equal(splitPage(permuted), out, "a permuted map does not move a byte");
});

test("the split's counts say not counted when the spend scan was unread, never 0 (#507)", () => {
  const out = splitPage({ ...SPLIT(), counts: null });
  assert.ok(out.includes('<div class="small">refusals in runs on this host, last 30d: not counted (the spend scan could not be read)</div>'));
  assert.ok(out.includes('<div class="small">plans collected in runs on this host, last 30d: not counted (the spend scan could not be read)</div>'));
  assert.ok(!out.includes("allocation-cap 0"), "no invented zero");
  const none = splitPage({ ...SPLIT(), counts: { refusals: { "allocation-cap": 0 }, plans: {} } });
  assert.ok(none.includes("refusals in runs on this host, last 30d: allocation-cap 0 · envelope-mismatch 0 · portfolio-no-envelope 0 · portfolio-snapshot-oversize 0</div>"), "a count that was made says 0 for every reason");
  assert.ok(none.includes("plans collected in runs on this host, last 30d: none</div>"));
});

test("the split's other three shapes: unset is one line, a problem its text, unreachable a banner and no number (#507)", () => {
  const unset = splitPage({ unset: true });
  assert.ok(unset.includes('<section><h2>budget split</h2><div id="split" class="dim">no envelope (PI_ENVELOPE_FILE is unset), so there is no split and delegation is off</div></section>'));
  const problem = splitPage({ problem: "the envelope file does not load: envelope file: window must be one of day, week, month: envelope.json <b>" });
  assert.ok(problem.includes('<div id="split"><div class="row"><span class="state over">envelope problem</span><span>the envelope file does not load: envelope file: window must be one of day, week, month: envelope.json &lt;b&gt;</span></div></div>'));
  const down = splitPage({ window: "week", totalMicros: 100 * SM, unreachable: "connect ECONNREFUSED 127.0.0.1:6379" });
  assert.ok(down.includes('<div class="banner">budget split unreachable: connect ECONNREFUSED 127.0.0.1:6379</div>'));
  assert.ok(down.includes('<section><h2>budget split</h2><div id="split" class="dim">the split could not be read from the queue, so no number is shown (see the banner)</div></section>'));
  assert.ok(!/\$100/.test(down), "the envelope total is not drawn either");
  assert.ok(!splitPage(undefined).includes("budget split"), "a payload without the slice draws no section at all");
});

test("junk in a split row degrades to ? or absence, and hostile text is escaped (#507)", () => {
  const p = SPLIT();
  p.log = [{ at: "<script>", writer: "<script>alert(1)</script>", outcome: "applied\u001b[31m", reason: "has space", planId: "not-a-hash" }];
  p.state.writer = "Bad Writer";
  p.floors = { ...p.floors, "<b>": 5, constructor: 1 };
  const out = splitPage(p);
  assert.ok(out.includes('<tr><td>?</td><td>?</td><td>?</td><td></td><td class="pid">?</td></tr>'));
  assert.ok(out.includes("written by ? ·"));
  assert.ok(!out.includes("&lt;b&gt;</text>"), "an id that no envelope can name is no row");
  assert.ok(out.includes(">constructor</text>"), "an id-shaped key is a row like any other");
  const long = splitPage({ ...SPLIT(), floors: { "customer-data-platform-migration": 0 } });
  assert.ok(long.includes(">customer-data-pl…</text>"), "a long id is cut to the label column");
  assert.ok(listTexts(long, "insights-tips").map((t) => t.text).includes("customer-data-platform-migration · allocated - · spent - · floor $0.00"), "and its tip carries it whole");
  assert.equal(out.split("<script").length - 1, 0, "still no script element");
  const down = splitPage({ unreachable: "</script><script>x" });
  assert.equal(down.split("<script").length - 1, 0);
  assert.ok(down.includes("budget split unreachable: &lt;/script&gt;&lt;script&gt;x"));
});

test("the page's micro-dollar text is the worker's formatMicros, to the micro (#507)", () => {
  for (const m of [0, 1, 10, 999_999, 1_000_000, 1_250_000, 70_000_000, 82_500_000, 123_456_789, Number.MAX_SAFE_INTEGER]) {
    assert.equal(microsUsd(m), `$${formatMicros(m)}`, `${m}`);
  }
  for (const junk of [-1, 1.5, null, undefined, "70", NaN]) assert.equal(microsUsd(junk), "-", "never a $0 for a number nobody has");
});

test("layoutSplitBars: one scale for every row, the envelope total or a larger amount, and overspend flagged (#507)", () => {
  const laid = layoutSplitBars([
    { id: "a", floor: 10 * SM, allocation: 70 * SM, spent: 77 * SM },
    { id: "b", floor: 0, allocation: 30 * SM, spent: null },
  ], 100 * SM);
  assert.deepEqual(laid, [
    { y: 0, allocW: 266, spentW: 293, floorX: 38, over: true },
    { y: 22, allocW: 114, spentW: 0, floorX: null, over: false },
  ]);
  // A spend above the total stretches the scale, so it still ends inside its track.
  const big = layoutSplitBars([{ id: "a", floor: 0, allocation: 50 * SM, spent: 200 * SM }], 100 * SM);
  assert.deepEqual(big, [{ y: 0, allocW: 95, spentW: 380, floorX: null, over: true }]);
  assert.deepEqual(layoutSplitBars([{ id: "a", floor: 0, allocation: 0, spent: 0 }], 0), [{ y: 0, allocW: 0, spentW: 0, floorX: null, over: false }], "an all-zero envelope is safe");
});

test("the console script runs under a DOM stub on the spend screen, and a split bar's tooltip is the composed text (#507)", () => {
  const out = splitPage(SPLIT());
  const tips = listTexts(out, "insights-tips").map((t) => t.text);
  const handlers = {};
  const el = (extra = {}) => ({ textContent: "", className: "", style: {}, getBoundingClientRect: () => ({ left: 0, top: 0 }), addEventListener() {}, getElementsByTagName: () => [], ...extra });
  const tipsList = el({ getElementsByTagName: (tag) => (tag === "li" ? tips.map((t) => ({ textContent: t })) : []) });
  const nodes = { tip: el(), wrap: el(), "insights-tips": tipsList };
  // No graph svg and no node list: the script wires the chart tooltips and the row replay, and returns before pan/zoom.
  const document = {
    body: { getAttribute: (n) => (n === "data-page" ? "insights" : null) },
    getElementById: (id) => nodes[id] ?? null,
    getElementsByTagName: () => [],
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (type, fn) => (handlers[type] = fn),
  };
  new Function("document", "setTimeout", "location", "history", "MouseEvent", "EventSource", "fetch", CONSOLE_SCRIPT)(document, () => 0, {}, {}, function () {}, undefined, () => { throw new Error("no fetch on the spend screen"); });
  const idx = tips.indexOf("shop · allocated $70.00 · spent $77.00 · floor $10.00 · over its allocation");
  assert.ok(idx >= 0 && out.includes(`<g data-tip="${idx}">`), "the shop bar carries that tip's ordinal");
  const bar = { getAttribute: (n) => (n === "data-tip" ? String(idx) : null) };
  handlers.pointermove({ target: { closest: (sel) => (sel === "[data-tip]" ? bar : null) }, clientX: 5, clientY: 5 });
  assert.equal(nodes.tip.textContent, "shop · allocated $70.00 · spent $77.00 · floor $10.00 · over its allocation");
  assert.equal(nodes.tip.style.display, "block");
  assert.equal(nodes.tip.style.left, "19px", "placed beside the pointer, inside the topology pane's frame");
  // An index the list does not hold shows nothing, and moving off a bar hides only what a bar showed.
  handlers.pointermove({ target: { closest: () => ({ getAttribute: () => "999" }) }, clientX: 1, clientY: 1 });
  assert.equal(nodes.tip.style.display, "none");
  assert.equal(typeof handlers.click, "function", "the breakdown row replay is wired");
});

test("the split's refusal list is the worker's four reasons, the one list the assembler counts by (#507)", async () => {
  // This module may not load the worker, so the words are restated here and held to the worker's own constants.
  const { PORTFOLIO_NO_ENVELOPE } = await import(new URL("../../worker/src/processor.mjs", import.meta.url).href);
  const { PORTFOLIO_SNAPSHOT_OVERSIZE } = await import(new URL("../../worker/src/portfolio-snapshot.mjs", import.meta.url).href);
  const { ALLOCATION_CAP_REASON, ENVELOPE_MISMATCH_REASON } = await import("@edgehero/pi-dispatch/allocation");
  assert.deepEqual([...INSIGHTS_SPLIT_REFUSALS], [ALLOCATION_CAP_REASON, ENVELOPE_MISMATCH_REASON, PORTFOLIO_NO_ENVELOPE, PORTFOLIO_SNAPSHOT_OVERSIZE]);
  assert.ok(Object.isFrozen(INSIGHTS_SPLIT_REFUSALS));
  const src = readFileSync(fileURLToPath(new URL("../src/insights-assembly.mjs", import.meta.url)), "utf8");
  assert.match(src, /const SPLIT_REFUSALS = INSIGHTS_SPLIT_REFUSALS;/, "the assembler counts by the page's list, not a copy");
});

test("the split says what this host sees: its mismatch, an outside edit, a plan id it cannot read, and a count it cannot read (#507)", () => {
  const mismatch = splitPage({ ...SPLIT(), mismatch: true });
  assert.ok(mismatch.includes(`<div class="row"><span class="state">the split was made for another envelope, not this host's: governed jobs on this host refuse as envelope-mismatch</span></div>`));
  const words = "a host reported envelope e2e2e2e2 at 10-05 13:00, not the one the split was made for (d1d1d1d1); a host still on it refuses governed jobs as envelope-mismatch";
  const edited = splitPage({ ...SPLIT(), outsideEdit: { digest: "e2e2e2e2", at: "10-05 13:00", split: "d1d1d1d1" } });
  assert.ok(edited.includes(`<div class="row"><span class="state">${words}</span></div>`));
  assert.ok(!splitPage(SPLIT()).includes("a host reported envelope"), "no notice without the facts");
  assert.ok(!splitPage({ ...SPLIT(), outsideEdit: { digest: "<b>", at: "10-05 13:00", split: "d1d1d1d1" } }).includes("a host reported envelope"), "a digest that is not one is no notice");
  assert.ok(splitPage({ ...SPLIT(), outsideEdit: { digest: "e2e2e2e2", at: "junk", split: "d1d1d1d1" } }).includes("a host reported envelope e2e2e2e2 at ?,"), "an instant that is not one reads ?");
  const p = SPLIT();
  p.state.planId = "not-a-hash";
  const odd = splitPage(p);
  assert.ok(odd.includes("<span>plan ? · written by portfolio-job ·"), "an unreadable id is not the neutral split");
  p.state.planId = null;
  assert.ok(splitPage(p).includes("<span>neutral split, no plan · written by portfolio-job ·"));
  const bad = SPLIT();
  bad.log = [{ at: "2026-99-99T99:99:00.000Z", writer: "default", outcome: "neutral", reason: null, planId: null }, { at: "2026-02-31T23:59:00Z", writer: "default", outcome: "neutral", reason: null, planId: "" }];
  bad.counts = { refusals: { "allocation-cap": -1, "envelope-mismatch": "3" }, plans: { applied: 1.5 } };
  const junk = splitPage(bad);
  assert.equal(junk.split("<tr><td>?</td><td>default</td><td>neutral</td><td></td><td class=\"pid\"></td></tr>").length - 1, 2, "a day the calendar lacks (02-31) is ? too, and an empty plan id is no plan");
  assert.ok(junk.includes("refusals in runs on this host, last 30d: allocation-cap ? · envelope-mismatch ? · portfolio-no-envelope 0 · portfolio-snapshot-oversize 0</div>"));
  assert.ok(junk.includes("plans collected in runs on this host, last 30d: applied ?</div>"));
  const block = splitPage({ ...SPLIT(), counts: { refusals: "junk", plans: [1] } });
  assert.ok(block.includes("refusals in runs on this host, last 30d: ?</div>") && block.includes("plans collected in runs on this host, last 30d: ?</div>"), "a block that is not a map is ?, and blames no scan");
  assert.ok(!block.includes("not counted"));
});

test("the Pulse split chart follows its panel width and keeps its labels visible (#750)", () => {
  // #749 replaced the old #split box with the viewBox-scaled sp-split chart. The removed adapter's scrolling rules
  // are no longer part of the served screen; the current SVG grows with its panel and does not clip its labels.
  assert.match(CONSOLE_CSS, /body\[data-page="insights-budget-split"\] \.sp-split\{display: block; width: 100%; overflow: visible;\}/);
  assert.doesNotMatch(CONSOLE_CSS, /#split\s*\{/);
});

// ---- the capacity section (issue #599, phase 4, REQ-CAPACITY-INSIGHTS) ----

const CH = 60 * 60 * 1000;
/** Ten one-hour buckets ending at NOW; `covered(i)` says how much of bucket i the host's history covers. */
function capBuckets(covered, { avg = () => 1500, peak = () => 2 } = {}) {
  return Array.from({ length: 10 }, (_, i) => {
    const c = covered(i);
    return { fromMs: NOW - 10 * CH + i * CH, coveredMs: c, busyMs: c > 0 ? Math.floor(c / 2) : 0, fullMs: 0, peak: c > 0 ? peak(i) : 0, avgMilli: c > 0 ? avg(i) : null };
  });
}
const CAP_FACTS = () => ({ busy: "50%", idle: "50%", missing: null, avg: "1.5", slots: 4, peak: 2, full: "0%", basis: null, memory: "memory 25% of the 16g budget", cpu: "CPU 20% of the 8 CPU budget", cpuUsed: "10% of the host's 8 CPUs", wait: "p50 40s, p95 6m (12 runs)", projects: ["web 3h", "api 1h"] });
const CAP_SLICE = () => ({
  window: { fromMs: NOW - 10 * CH, toMs: NOW, bucketMs: CH },
  truncated: true,
  coverage: ["history: the run mirror", "not shared here: laptop"],
  hosts: [
    { name: "mini1", fromMs: NOW - 10 * CH, truncated: false, slots: 4, buckets: capBuckets(() => CH), facts: CAP_FACTS(), caveats: ["2 jobs refused before a slot"], notes: "history from the run mirror" },
    // history from 4.5h in: the first four buckets and half of the fifth have none
    { name: "mini2", fromMs: NOW - 5.5 * CH, truncated: true, slots: 2, buckets: capBuckets((i) => (i < 4 ? 0 : i === 4 ? CH / 2 : CH)), facts: { ...CAP_FACTS(), missing: "45%", slots: 2 }, caveats: [], notes: "history from the run mirror; from ... on" },
    { name: "laptop", fromMs: NOW, truncated: false, slots: 1, buckets: capBuckets(() => 0), notShared: "no source here holds its runs (a worker without PI_WORKER_NAME writes no run mirror)" },
  ],
});
const capPage = (capacity, extra = {}) => insightsHtml({ window: "7d", capacity, ...extra }, { now: NOW });
const capSection = (html) => {
  const at = html.indexOf("<h2>capacity</h2>");
  return at < 0 ? null : html.slice(at, html.indexOf("</section>", at));
};

test("the capacity section's restated rules are the worker's: the host name, the per-mille words and the fleet sentence", async () => {
  const { WORKER_NAME_RE } = await import("@edgehero/pi-dispatch/config");
  const cli = await import("@edgehero/pi-dispatch/capacity-cli");
  assert.equal(INSIGHTS_CAPACITY_HOST_NAME.source, WORKER_NAME_RE.source);
  assert.equal(INSIGHTS_CAPACITY_HOST_NAME.flags, WORKER_NAME_RE.flags);
  for (let m = 0; m <= 12_345; m += 7) {
    assert.equal(capPercentText(m), cli.percentText(m));
    assert.equal(capMilliText(m), cli.milliText(m));
  }
  for (const [part, whole] of [[0, 0], [1, 3], [2, 3], [5, 1000], [604_800_000, 604_800_000], [1, 2000], [3, 2000], [123_456_789, 604_800_000], [604_799_999, 604_800_000]]) {
    assert.equal(capShare(part, whole), cli.share(part, whole));
    assert.equal(capShareText(part, whole), cli.shareText(part, whole));
  }
  const lines = cli.coverageLines({ source: "mirror", historyNotShared: [], unreadable: 0, withoutHost: 0, earlierDropped: 0, liveUnreadable: 0, running: null, liveNotCounted: 0, reason: null });
  assert.equal(lines[1], INSIGHTS_CAPACITY_JOBS_ONLY);
});

test("layoutCapacityChart: a fixed axis to now, bars only over covered time, and no data as its own rectangles", () => {
  const nc = CAP_SLICE();
  const win = nc.window;
  const mini2 = { slots: 2, buckets: nc.hosts[1].buckets };
  const lay = layoutCapacityChart(mini2, { ...win, nowMs: NOW });
  const xOf = (t) => lay.plot.x + ((t - win.fromMs) / (NOW - win.fromMs)) * lay.plot.w;
  // the no-data stretch is exactly the time before the history starts, half a bucket in
  assert.deepEqual(lay.gaps.map((g) => [g.fromMs, g.toMs]), [[win.fromMs, NOW - 5.5 * CH]]);
  assert.equal(lay.gaps[0].x, lay.plot.x);
  assert.ok(Math.abs(lay.gaps[0].x + lay.gaps[0].w - xOf(NOW - 5.5 * CH)) < 1e-9);
  // no bar starts inside it: missing history is never drawn as a bar, of any height
  assert.equal(lay.bars.length, 6);
  for (const b of lay.bars) {
    assert.ok(b.x >= lay.gaps[0].x + lay.gaps[0].w - 1e-9, "a bar inside the no-data stretch");
    assert.ok(b.y >= lay.plot.y - 1e-9 && b.y + b.h <= lay.plot.y + lay.plot.h + 1e-9, "a bar outside the plot");
  }
  assert.equal(lay.bars[0].partial, true, "the bucket the history starts inside is half covered, and says so");
  assert.ok(Math.abs(lay.bars[0].w - (xOf(NOW - 5 * CH) - xOf(NOW - 5.5 * CH))) < 1e-9);
  // the slot line, and a bar's height its average against the scale (2 slots, 1.5 on average)
  assert.equal(lay.scaleMax, 2);
  assert.equal(lay.limit.y, lay.plot.y);
  assert.ok(Math.abs(lay.bars[1].h - 0.75 * lay.plot.h) < 1e-9);
  assert.equal(lay.bars[1].peakY, lay.plot.y);
  // the axis ends at now: a report read before now leaves the rest as no data, never idle
  const early = layoutCapacityChart(mini2, { ...win, toMs: NOW - CH, nowMs: NOW });
  assert.deepEqual(early.gaps.at(-1).toMs, NOW);
  assert.ok(early.gaps.at(-1).fromMs <= NOW - CH);
  // an idle bucket (covered, nothing ran) has no height and is NOT no data
  const idle = layoutCapacityChart({ slots: 2, buckets: capBuckets(() => CH, { avg: () => 0, peak: () => 0 }) }, { ...win, nowMs: NOW });
  assert.deepEqual(idle.gaps, []);
  assert.ok(idle.bars.every((b) => b.h === 0 && b.peakY === null));
  // nothing at all: the whole axis is no data
  const none = layoutCapacityChart({ slots: null, buckets: [] }, { ...win, nowMs: NOW });
  assert.deepEqual(none.gaps.map((g) => [g.fromMs, g.toMs]), [[win.fromMs, NOW]]);
  assert.equal(none.limit, null);
  for (const xl of lay.xLabels) assert.ok(xl.x >= lay.plot.x && xl.x <= lay.plot.x + lay.plot.w);
});

test("an empty capacity section says what the report says: no host ran a job only when the whole history was read", () => {
  const empty = (noRun) => capSection(capPage({ ...CAP_SLICE(), truncated: false, hosts: [], ...(noRun === undefined ? {} : { noRun }) }));
  assert.ok(empty("no run in the history read here in this window").includes('<div class="dim">no run in the history read here in this window</div>'));
  assert.ok(empty(undefined).includes('<div class="dim">no host ran a job in this window</div>'), "a slice without the sentence keeps the old one");
});

test("the capacity section: each host's numbers and caveats, no data hatched with its reason, truncation said", () => {
  const html = capPage(CAP_SLICE());
  const sec = capSection(html);
  assert.ok(sec !== null);
  assert.ok(sec.includes(INSIGHTS_CAPACITY_JOBS_ONLY), "the jobs-only limit is always said");
  assert.match(sec, /<span class="pid">mini1<\/span> <span>busy 50%, idle 50% · avg 1\.5 of 4, peak 2 of 4 · full 0% of the time<\/span>/);
  assert.ok(sec.includes("promised: memory 25% of the 16g budget, CPU 20% of the 8 CPU budget · CPU used: 10% of the host&#39;s 8 CPUs · wait for a slot: p50 40s, p95 6m (12 runs)"));
  assert.ok(sec.includes("projects by run time: web 3h, api 1h"));
  assert.ok(sec.includes("2 jobs refused before a slot"));
  assert.ok(sec.includes("busy 50%, idle 50% (45% of the window has no history)"));
  assert.ok(sec.includes("history truncated: it starts at"), "a truncated host says so");
  // Page text instants are <time> with their UTC text (the console's script localises them); tips stay UTC text, and say so.
  assert.match(sec, /history truncated: it starts at <time datetime="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z" data-time="exact">\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC<\/time>/);
  assert.match(sec, /, from <time datetime="[^"]+Z" data-time="exact">[^<]+ UTC<\/time> to <time datetime="[^"]+Z" data-time="exact">[^<]+ UTC<\/time>\. Each bar/);
  const capTips = listTexts(html, "insights-tips").map((t) => t.text);
  assert.ok(capTips.length > 0 && capTips.every((t) => !t.includes("<time") && (!/\d{2}:\d{2}/.test(t) || / UTC\b/.test(t))), "a tip's instants say UTC");
  assert.ok(sec.includes("history truncated: the run mirror holds nothing older"), "and the section does");
  assert.match(sec, /<span class="pid">laptop<\/span> <span class="cap-warn">history not here<\/span>/);
  assert.ok(sec.includes('<div class="dim small">Coverage:</div><div class="dim small">history: the run mirror</div><div class="dim small">not shared here: laptop</div>'));
  // laptop: one hatched stretch over the whole axis, and no bar at all
  const laptopSvg = sec.slice(sec.indexOf("jobs at once on laptop"), sec.indexOf("</svg>", sec.indexOf("jobs at once on laptop")));
  assert.equal((laptopSvg.match(/class="nodata"/g) ?? []).length, 1);
  assert.ok(!laptopSvg.includes(`fill="${PAGE_THEME.accent}"`), "a host whose history is not here draws no bar, of any height");
  // its no-data tooltip carries the shared sentence
  const tips = listTexts(html, "insights-tips").map((t) => t.text);
  assert.ok(tips.some((t) => t.endsWith("no data: no source here holds its runs (a worker without PI_WORKER_NAME writes no run mirror)")));
  assert.ok(tips.some((t) => /busy 50%, avg 1\.5 of 2, peak 2, full 0% \(part of it has no data\)$/.test(t)), "the half-covered bucket says so");
  // a payload without the slice draws no section
  assert.equal(capSection(capPage(undefined)), null);
});

test("the capacity section is byte-identical for one payload and one now, whatever the hosts' order", () => {
  const a = capPage(CAP_SLICE());
  assert.equal(capPage(CAP_SLICE()), a);
  const p = CAP_SLICE();
  p.hosts.reverse();
  for (const h of p.hosts) h.buckets.reverse();
  assert.equal(capPage(p), a);
  for (const word of ["NaN", "undefined", "Infinity"]) assert.ok(!a.includes(word), word);
  assert.equal(a.split("<svg").length, a.split("</svg>").length);
  assert.equal((a.match(/<g[ >]/g) ?? []).length, (a.match(/<\/g>/g) ?? []).length);
  for (const [, d] of capSection(a).matchAll(/ d="([^"]*)"/g)) assert.match(d, /^(M[0-9.-]+ [0-9.-]+L[0-9.-]+ [0-9.-]+)*$/);
  for (const needle of ["src=", "<link", "url(", "@import", "fetch", "XMLHttpRequest", "innerHTML"]) assert.ok(!a.includes(needle), needle);
  assert.ok(!/free/i.test(capSection(a)));
});

test("hostile host, project, caveat and reason text in the capacity slice is escaped or dropped", () => {
  const evil = '"><script>alert(1)</script>';
  const p = CAP_SLICE();
  p.hosts.push({ ...p.hosts[0], name: evil });
  p.hosts[0].facts.projects = [`${evil} 3h`];
  p.hosts[0].facts.memory = `memory ${evil}`;
  p.hosts[0].caveats = [evil, "\u001b]0;title\u0007 bell"];
  p.hosts[0].notes = evil;
  p.hosts[2].notShared = `the run mirror was not read (${evil})`;
  p.coverage = [evil];
  const html = capPage(p);
  assert.equal(html.split("<script").length - 1, 0);
  assert.ok(!html.includes("<script>alert"));
  assert.ok(capSection(html).includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!html.includes("\u001b") && !html.includes("\u0007"), "control characters are made visible text");
  assert.ok(capSection(html).includes("1 host not drawn: not a worker name"), "a name that is not a worker name is dropped and counted");
  const down = capPage({ unreachable: evil });
  assert.ok(capSection(down).includes("capacity not read: &quot;&gt;&lt;script&gt;"));
  assert.ok(capSection(down).includes(INSIGHTS_CAPACITY_JOBS_ONLY));
});

test("a bad capacity slice degrades only its own section, and a junk bucket is drawn as no data, never idle", () => {
  const sizing = { hosts: { rows: [] }, projects: {}, windowDays: 30 };
  const bad = CAP_SLICE();
  Object.defineProperty(bad, "hosts", { get() { throw new Error("boom"); } });
  const html = capPage(bad, { sizing, budget: CANNED_BUDGET() });
  assert.ok(capSection(html).includes("capacity not read: the capacity slice is not readable"));
  assert.ok(html.includes("<h2>job sizes</h2>") && html.includes("<h2>budget</h2>"), "the sections beside it still render");
  // the window not one: a stated absence, no chart
  assert.ok(capSection(capPage({ ...CAP_SLICE(), window: { fromMs: NOW, toMs: NOW - 1, bucketMs: CH } })).includes("the report&#39;s window is not readable"));
  // a bucket with junk numbers is dropped: its hour is hatched, not empty
  const junk = CAP_SLICE();
  junk.hosts = [junk.hosts[0]];
  junk.hosts[0].buckets[3] = { ...junk.hosts[0].buckets[3], busyMs: CH * 2 };
  junk.hosts[0].buckets[5] = { ...junk.hosts[0].buckets[5], avgMilli: "lots" };
  const sec = capSection(capPage(junk));
  assert.equal((sec.match(/class="nodata"/g) ?? []).length, 2);
  // a host whose facts are junk says no history rather than inventing a number
  const nofacts = CAP_SLICE();
  nofacts.hosts[0].facts = { busy: 5 };
  assert.match(capSection(capPage(nofacts)), /<span class="pid">mini1<\/span> <span class="dim">no history here<\/span>/);
});

test("the host cap keeps the hosts with numbers, and says what it left out by kind", () => {
  const p = CAP_SLICE();
  const notShared = p.hosts[2];
  p.hosts = [...Array.from({ length: 22 }, (_, i) => ({ ...notShared, name: `a${String(i).padStart(2, "0")}` })), { ...CAP_SLICE().hosts[0], name: "zz-busy" }, { ...CAP_SLICE().hosts[0], name: "dup" }, { ...notShared, name: "dup" }];
  const sec = capSection(capPage(p));
  assert.match(sec, /<span class="pid">zz-busy<\/span> <span>busy 50%/, "the one host with numbers is drawn, first");
  assert.ok(sec.indexOf("zz-busy") < sec.indexOf("a00"));
  assert.equal((sec.match(/class="bl cap"/g) ?? []).length, 20);
  assert.ok(sec.includes("3 more hosts not drawn past the first 20: 3 whose history is not here"));
  assert.ok(sec.includes("1 host name given more than once, not drawn"));
  assert.ok(!sec.includes(">dup<"), "neither copy of a repeated name is believed");
  const q = JSON.parse(JSON.stringify(p));
  q.hosts.reverse();
  assert.equal(capSection(capPage(q)), sec, "the order of the slice changes nothing");
});

test("the coverage clauses are each their own line, so none is cut by a long one", () => {
  const p = CAP_SLICE();
  p.coverage = ["history: the run mirror", `14 hosts whose history is not here: ${"x".repeat(2000)}`, "3 without a host, not counted", "Valkey did not answer"];
  const sec = capSection(capPage(p));
  assert.ok(sec.includes('<div class="dim small">3 without a host, not counted</div><div class="dim small">Valkey did not answer</div>'));
});

test("layoutCapacityChart: a report read after the page's instant is cut at it, never drawn over earlier time", () => {
  const host = { slots: 2, fromMs: 0, buckets: [0, 1, 2, 3].map((i) => ({ fromMs: i * CH, coveredMs: CH, busyMs: i === 3 ? CH : 0, fullMs: 0, peak: i === 3 ? 2 : 0, avgMilli: i === 3 ? 2000 : 0 })) };
  const lay = layoutCapacityChart(host, { fromMs: 0, toMs: 4 * CH, bucketMs: CH, nowMs: 2 * CH });
  assert.deepEqual(lay.bars.map((b) => b.bucket.fromMs), [0, CH], "the buckets after the instant are not drawn");
  assert.ok(lay.bars.every((b) => b.h === 0), "the busy hour after the instant is not drawn over an idle one");
  assert.deepEqual(lay.gaps, []);
  // read before the instant: the time after the read is its own kind of no data
  const later = layoutCapacityChart({ ...host, fromMs: CH }, { fromMs: 0, toMs: 4 * CH, bucketMs: CH, nowMs: 5 * CH });
  assert.deepEqual(later.gaps.map((g) => [g.kind, g.fromMs, g.toMs]), [["after", 4 * CH, 5 * CH]]);
  const before = layoutCapacityChart({ ...host, fromMs: 1.5 * CH, buckets: host.buckets.map((b, i) => (i === 0 ? { ...b, coveredMs: 0 } : i === 1 ? { ...b, coveredMs: CH / 2 } : i === 2 ? { ...b, avgMilli: "x" } : b)).filter((b) => b.avgMilli !== "x") }, { fromMs: 0, toMs: 4 * CH, bucketMs: CH, nowMs: 4 * CH });
  assert.deepEqual(before.gaps.map((g) => [g.kind, g.fromMs, g.toMs]), [["before", 0, 1.5 * CH], ["dropped", 2 * CH, 3 * CH]]);
});

test("layoutCapacityChart: the x labels sit at UTC midnights, at most eight", () => {
  const DAY = 24 * CH;
  const now = Date.UTC(2026, 9, 8, 12, 0, 0);
  for (const days of [7, 30, 31]) {
    const lay = layoutCapacityChart({ slots: 1, buckets: [] }, { fromMs: now - days * DAY, toMs: now, bucketMs: 6 * CH, nowMs: now });
    assert.ok(lay.xLabels.length >= 3 && lay.xLabels.length <= 8, `${days}d: ${lay.xLabels.length}`);
    for (const l of lay.xLabels) {
      assert.equal(l.at % DAY, 0);
      assert.equal(l.label, new Date(l.at).toISOString().slice(5, 10));
      assert.ok(l.x >= lay.plot.x && l.x <= lay.plot.x + lay.plot.w);
    }
  }
});

test("junk buckets, a window of no time yet, and every gap's own reason", () => {
  // under a minute (it read "0m"), not whole minutes, and one minute over ten hours (600 slivers); the first two also
  // over a two-minute window, where they are few
  for (const [bucketMs, span] of [[1, 10 * CH], [29_999, 10 * CH], [90_500, 10 * CH], [60_000, 10 * CH], [30_000, 120_000], [90_000, 180_000]]) {
    const p = CAP_SLICE();
    p.window = { fromMs: NOW - span, toMs: NOW, bucketMs };
    assert.ok(capSection(capPage(p)).includes("the report&#39;s buckets are not readable"), String(bucketMs));
  }
  const none = capSection(capPage({ noTime: true, fromMs: NOW }, { window: "mtd" }));
  assert.match(none, /no time in this window yet: month to date starts at <time datetime="[^"]+Z" data-time="exact">[^<]+ UTC<\/time>/);
  assert.ok(!none.includes("not read"));
  const tips = listTexts(capPage(CAP_SLICE()), "insights-tips").map((t) => t.text);
  assert.ok(tips.some((t) => t.endsWith("no data: before this host's history starts (the run mirror holds nothing older: it started then, or its cap or a peer's shorter retention cut it)")));
  const junk = CAP_SLICE();
  junk.hosts[0].buckets[3] = { ...junk.hosts[0].buckets[3], busyMs: CH * 2 };
  const jt = listTexts(capPage(junk), "insights-tips").map((t) => t.text);
  assert.ok(jt.some((t) => t.endsWith("no data: this bucket's numbers were not readable, so they are not drawn")));
  const late = listTexts(insightsHtml({ window: "7d", capacity: CAP_SLICE() }, { now: NOW + CH }), "insights-tips").map((t) => t.text);
  assert.ok(late.some((t) => t.endsWith("no data: after the report was read")));
});

test("issue #1008: a subscription bucket draws the plan's chip with its notional list price, never a bar, and a billed bucket says its notional part", () => {
  const [sub, mixed] = layoutBarList([
    { label: "anthropic/claude-opus-5-5", runs: 2, cost: { usd: 0, class: "subscription", floor: false, notional: 59.75 } },
    { label: "fix", runs: 2, cost: { usd: 0.33, class: "metered", floor: false, notional: 59.75 } },
  ]);
  assert.equal(sub.barW, null);
  assert.equal(sub.chipText, "$59.75 notional");
  assert.equal(mixed.valueText, "$0.33 + $59.75 notional");
  assert.ok(mixed.barW > 0);
});
