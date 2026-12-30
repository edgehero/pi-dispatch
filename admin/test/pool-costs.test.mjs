import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateReserve } from "@edgehero/pi-dispatch/reserve-estimate";
import { reserveText } from "../src/console/actions.mjs";
import { drawnPaidLabel, drawnReserveText, poolPaidLabel, poolReserveText } from "../src/pool-cost-words.mjs";
import { limitHtml } from "../src/console/panels/new-task.mjs";
import { SPEND_PANELS } from "../src/console/panels/spend.mjs";
import { homeWeek } from "../src/console/panels/home.mjs";
import { runsTableModel } from "../src/console/panels/runs.mjs";
import { runCostPanel } from "../src/console/panels/run.mjs";
import { spentHtml } from "../src/console/panels/tasks.mjs";
import { modelsViewOf } from "../src/models-view.mjs";
import { modelsPools } from "../src/console/panels/models.mjs";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const [spendEach, spendToday, spendHow, spendPlans, ...spendFront] = ["p-wspc-each", "p-wspc-today", "p-wspc-planrows", "p-wspc-planall", "p-wspc-days", "p-wspc-where", "p-wspc-plans", "p-wspc-if"].map((id) => SPEND_PANELS.insights.find(([panel]) => panel === id)[1]);
const USD = 1_000_000;
const plain = (markup) => String(markup).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("issue #1457: before the draw, a pool job never shows a single 'up to $X': it names the pool and each billing kind's bound; a drawn job shows its own kind", () => {
  const notional = new Set(["anthropic", "google-ai-ultra"]);
  const mixedJob = {
    kind: "github",
    flow: "strong",
    maxCostUsd: "2.00",
    modelSelection: {
      strategy: "random",
      candidates: ["anthropic/claude-opus-4-6", "google-ai-ultra/gemini-3.5-flash-lite", "openrouter/openai/gpt-5"],
    },
  };
  const before = estimateReserve(mixedJob, { env: { PI_MAX_COST_USD: "2.00" }, notional });
  const label = poolPaidLabel("Re-run", before);
  const text = reserveText(before);
  assert.doesNotMatch(label, /^Re-run for up to \$2\.00$/);
  assert.match(label, /pool:.*up to \$2\.00 on OpenRouter, or a plan/);
  assert.match(text, /Drawn from strong: up to \$2\.00 on OpenRouter, or a plan \(Claude and Google AI Ultra\) within its window\./);

  // New task limit line for a mixed pool names the pool and both bounds.
  const limit = plain(limitHtml({ cap: before.capMicros, left: 8 * USD, pool: before.pool }));
  assert.doesNotMatch(limit, /\$2\.00 a run/);
  assert.match(limit, /drawn from strong: up to \$2\.00 on OpenRouter, or a plan within its window/);

  // All-plan pool before the draw never shows "up to $".
  const planOnly = estimateReserve({
    kind: "github",
    flow: "plans",
    maxCostUsd: "2.00",
    modelSelection: { strategy: "random", candidates: ["anthropic/claude-opus-4-6", "google-ai-ultra/gemini-3.5-flash-lite"] },
  }, { env: { PI_MAX_COST_USD: "2.00" }, notional });
  assert.doesNotMatch(poolPaidLabel("Re-run", planOnly), /up to \$/);
  assert.match(poolReserveText(planOnly), /Drawn from plans: Claude and Google AI Ultra within its window\./);

  // Drawn job on a plan keeps its model and shows no dollar reserve.
  const drawnPlan = estimateReserve(mixedJob, { env: { PI_MAX_COST_USD: "2.00" }, notional, drawn: { provider: "google-ai-ultra", model: "gemini-3.5-flash-lite" } });
  assert.match(drawnPaidLabel("Answer", drawnPlan), /keeps gemini-3\.5-flash-lite on Google AI Ultra \(no dollar reserve\)/);
  assert.match(drawnReserveText(drawnPlan), /Keeps gemini-3\.5-flash-lite on Google AI Ultra, within its window\./);

  // Drawn job on OpenRouter keeps its model and shows its dollar cap on OpenRouter.
  const drawnPaid = estimateReserve(mixedJob, { env: { PI_MAX_COST_USD: "2.00" }, notional, drawn: { provider: "openrouter", model: "openai/gpt-5" } });
  assert.match(drawnPaidLabel("Answer", drawnPaid), /keeps openai\/gpt-5 on OpenRouter for up to \$2\.00/);
  assert.match(drawnReserveText(drawnPaid), /Keeps openai\/gpt-5 on OpenRouter:.*\$2\.00/);
});

test("issue #1457: Spend and Home never add paid dollars and plan list prices into one figure, and show plan windows separately", () => {
  const subscriptionAuth = {
    state: "ready",
    connections: [
      {
        id: "claude-1",
        provider: "anthropic",
        adapter: "pi-anthropic-oauth@0.3.11",
        ownerHost: "host-a",
        active: true,
        state: "connected",
        compatibility: "verified",
        reservePercent: 10,
        quota: {
          observedAt: NOW - 60_000,
          fresh: true,
          state: "available",
          windows: [
            { id: "5h", window: "five-hour", scope: "account", usedPercent: 42, state: "available" },
            { id: "7d", window: "seven-day", scope: "account", usedPercent: 18, state: "available" },
          ],
        },
      },
      {
        id: "google-1",
        provider: "google-ai-ultra",
        adapter: "google-ai-ultra",
        ownerHost: "host-a",
        active: true,
        state: "connected",
        compatibility: "verified",
        quota: { observedAt: NOW - 60_000, fresh: true, state: "available", windows: [] },
      },
      {
        id: "openai-1",
        provider: "openai",
        adapter: "openai-chatgpt",
        ownerHost: "host-a",
        active: true,
        state: "connected",
        compatibility: "verified",
        quota: { observedAt: NOW - 60_000, fresh: true, state: "available", windows: [] },
      },
    ],
  };

  // Paid = $1.25, Plan list price = $40.00. Sum ($41.25) must NEVER appear anywhere.
  const day = { runs: 3, planRuns: 2, paidMicros: 1_250_000, paidUnpriced: 0, paidFloor: false, paidEstimated: false, planListMicros: 40_000_000, planListUnknown: 0 };
  const plan = { ...day, runs: 2, paidMicros: 0 }, metered = { ...day, runs: 1, planRuns: 0, planListMicros: 0 };
  const spendView = {
    role: "viewer",
    now: NOW,
    query: { range: "24h" },
    data: {
      subscriptionAuth,
      insights: {
        nowMs: NOW,
        window: "24h",
        paid: { window: day },
        paidDays: { days: [{ date: "2026-12-18", today: true, ...day }], skills: [] },
        paid24h: [{ key: "anthropic/claude-opus-4-6", ...plan }, { key: "openrouter/openai/gpt-5", ...metered }],
        spend: { today: { usedMicros: 1_250_000, settledMicros: 1_250_000, notionalMicros: 40_000_000, heldMicros: 0, heldJobs: 0, counterConfigured: true, capMicros: 10_000_000 }, daily: [{ date: "2026-12-18", heldMicros: 0, today: true }] },
      },
    },
  };

  const [eachText, todayText, howText, plansText, ...front] = [spendEach, spendToday, spendHow, spendPlans, ...spendFront].map((draw) => plain(draw(spendView)));
  assert.match(front[0], /\$1\.25 in 24 hours/);
  for (const text of [eachText, todayText, howText, plansText, ...front]) assert.ok(!text.includes("$41.25"), `never sums paid + list price: ${text}`);
  assert.match(eachText, /Paid, 24 hours \$1\.25 /);
  assert.match(eachText, /On plans, 24 hours 2 runs \$40\.00 at list price, not paid/);
  assert.match(todayText, /Paid, in runs that ended \$1\.25 /);
  assert.match(todayText, /On plans, at list price \$40\.00/);
  assert.match(eachText, /18 Dec \$1\.25, \$0\.00 held, \$40\.00 at list price on plans/);
  assert.match(howText, /claude-opus-4-6 on a plan 2 \$0\.00 \$40\.00 openai\/gpt-5 paid 1 \$1\.25/);
  assert.match(plansText, /Claude read 11:59 UTC 5 hours 42% Week 18% /);
  assert.match(plansText, /Google AI Ultra read 11:59 UTC Google gave no number, so how much is used is not known\./);
  assert.match(plansText, /ChatGPT OpenAI gives apps no number\./);
  assert.doesNotMatch(plansText, /has room|within limit|ChatGPT[^.]*%/, "nobody but OpenAI knows that (#1746)");
  assert.ok(!plansText.includes("$"), "a plan's own windows hold no money");

  // Home panel: 7 days and Today both keep Paid ($1.25) apart from On plans ($40.00 at list price) and never show $41.25.
  const homeBase = {
    role: "viewer",
    now: NOW,
    data: {
      snapshot: {
        readAt: NOW,
        subscriptionAuth,
        dollars: { rows: [{ ledger: "deployment", window: "day", counterMicros: 1_250_000, capMicros: 10_000_000 }] },
      },
      weekSpend: {
        days: [{ date: "2026-12-18", settledMicros: 1_250_000, notionalMicros: 40_000_000 }],
      },
    },
  };
  const home7d = plain(homeWeek({ ...homeBase, query: {} }));
  const homeToday = plain(homeWeek({ ...homeBase, query: { week: "today" } }));
  for (const text of [home7d, homeToday]) {
    assert.ok(!text.includes("$41.25"), `Home never sums paid + list price: ${text}`);
    assert.match(text, /\$1\.25/);
    assert.ok(!text.includes("$40.00"), "what ran on a plan is on Spend, not in what Home says was paid");
  }
});

test("issue #1457: a drawn run names its model and its plan or key on Run rows, the Run page and Board cards", () => {
  const planRun = {
    jobId: "gh-101",
    endedAt: new Date(NOW - 60_000).toISOString(),
    outcome: "completed",
    provider: "google-ai-ultra",
    model: "gemini-3.5-flash-lite",
    modelWhy: "random",
    notionalProviders: ["google-ai-ultra"],
    tokens: { total: 12_000, input: 10_000, output: 2_000, calls: 3, cost: 0.45, costNotional: 0.45, costCapMicros: 2_000_000 },
    dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" },
  };
  const paidRun = {
    jobId: "gh-102",
    endedAt: new Date(NOW - 120_000).toISOString(),
    outcome: "completed",
    provider: "openrouter",
    model: "gpt-5",
    modelWhy: "random",
    tokens: { total: 30_000, input: 20_000, output: 10_000, calls: 5, cost: 1.12, costCapMicros: 3_000_000 },
    dollars: { reservedMicros: 3_000_000, settledMicros: 1_120_000, basis: "metered" },
  };

  // Run rows
  const table = runsTableModel({
    role: "operator",
    now: NOW,
    env: {},
    query: { filter: {} },
    data: { runsPage: { runs: [planRun, paidRun], nextCursor: null, hostOk: true, mirrorState: "off" } },
  });
  const dataRows = table.rows.filter((r) => r.cells);
  assert.equal(plain(dataRows[0].cells[3]), "- gemini-3.5-flash-lite on Google AI Ultra");
  assert.equal(plain(dataRows[1].cells[3]), "- gpt-5 on OpenRouter");

  // Run page
  const planCostPanel = plain(runCostPanel({ role: "operator", now: NOW, data: { run: { record: planRun }, subscriptions: [] } }));
  assert.match(planCostPanel, /Model and billing gemini-3\.5-flash-lite on Google AI Ultra \(\$0\.45 at the Gemini API list price, not billed\)/);
  const paidCostPanel = plain(runCostPanel({ role: "operator", now: NOW, data: { run: { record: paidRun }, subscriptions: [] } }));
  assert.match(paidCostPanel, /Model and billing \$1\.12 of \$3\.00 on OpenRouter \(gpt-5\)/);

  // Board cards
  assert.equal(plain(spentHtml({ spentMicros: 0, last: { provider: "google-ai-ultra", model: "gemini-3.5-flash-lite", notional: true } })), "gemini-3.5-flash-lite on Google AI Ultra");
  assert.equal(plain(spentHtml({ spentMicros: 1_120_000, last: { provider: "openrouter", model: "gpt-5" } })), "$1.12 (gpt-5 on OpenRouter)");
});

test("issue #1457: Models shows each pool candidate's plan or key, share now when one is left out, what stops it, and draws today", () => {
  const candidates = ["anthropic/claude-opus-4-6", "google-ai-ultra/gemini-3.5-flash-lite", "openrouter/openai/gpt-5"];
  const pool = { strategy: "random", candidates, weights: { [candidates[0]]: 5, [candidates[1]]: 3, [candidates[2]]: 2 } };
  const view = modelsViewOf({
    now: NOW,
    entries: [{ run: { kind: "github", flow: "strong", modelSelection: pool } }],
    deployment: { provider: "anthropic", model: "claude-opus-4-6" },
    status: () => ({ known: true, priced: true }),
    cooldowns: [],
    snapshot: {
      subscriptionAuth: {
        state: "ready",
        connections: [
          { id: "claude-1", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "host-a", active: true, state: "reauth-required", compatibility: "verified", quota: { state: "unknown", windows: [] } },
          { id: "google-1", provider: "google-ai-ultra", adapter: "google-ai-ultra", ownerHost: "host-a", active: true, state: "connected", compatibility: "verified", quota: { state: "available", windows: [] } },
        ],
      },
    },
    records: [
      { jobId: "r-today-1", endedAt: new Date(NOW - 3_600_000).toISOString(), provider: "google-ai-ultra", model: "gemini-3.5-flash-lite", modelWhy: "random", triggerIndex: 0, outcome: "completed", logins: [{ provider: "google-ai-ultra", id: "google-1" }] },
      { jobId: "r-today-2", endedAt: new Date(NOW - 1_800_000).toISOString(), provider: "google-ai-ultra", model: "gemini-3.5-flash-lite", modelWhy: "random", triggerIndex: 0, outcome: "completed", logins: [{ provider: "google-ai-ultra", id: "google-1" }] },
      { jobId: "r-yesterday", endedAt: new Date(NOW - 30 * 3_600_000).toISOString(), provider: "google-ai-ultra", model: "gemini-3.5-flash-lite", modelWhy: "random", triggerIndex: 0, outcome: "completed", logins: [{ provider: "google-ai-ultra", id: "google-1" }] },
      { jobId: "r-today-or", endedAt: new Date(NOW - 900_000).toISOString(), provider: "openrouter", model: "openai/gpt-5", modelWhy: "random", triggerIndex: 0, outcome: "completed" },
    ],
  });

  const [claude, google, openrouter] = view.randomPools[0].candidates;
  assert.deepEqual([claude.planOrKey, claude.share, claude.shareNow, claude.stoppedBy, claude.drawsToday], ["Claude", 50, 0, "Plan needs signing in again", 0]);
  assert.deepEqual([google.planOrKey, google.share, google.shareNow, google.stoppedBy, google.drawsToday], ["Google AI Ultra", 30, 60, null, 2]);
  assert.deepEqual([openrouter.planOrKey, openrouter.share, openrouter.shareNow, openrouter.stoppedBy, openrouter.drawsToday], ["OpenRouter", 20, 40, null, 1]);

  const panelText = plain(modelsPools({ data: { models: { ...view, state: "ready" } } }));
  assert.match(panelText, /Model Draws now Can it run\? Runs in 7 days/);
  assert.doesNotMatch(panelText, /Not checked/, "a model that completed a run is never called that (#1746)");
  assert.match(panelText, /1 of 3 is left out now; the others keep their shares\./);
  assert.match(panelText, /claude-opus-4-6 Claude left out you gave it 50% Plan needs signing in again not known 0 today/);
  assert.match(panelText, /gemini-3\.5-flash-lite Google AI Ultra 60% you gave it 30% Worked 30m ago [^]*2 today/);
  assert.match(panelText, /openai\/gpt-5 OpenRouter 40% you gave it 20% Worked 15m ago [^]*1 today/);
});
