import { test } from "node:test";
import assert from "node:assert/strict";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { NOTIONAL_TWIN_NAMES, notionalBasisText } from "../src/notional-basis.mjs";
import { classifyRow, foldCosts, recordNotionalMicros, recordNotionalProviders } from "../src/costs.mjs";
import { recordSpendOf } from "../src/insights-assembly.mjs";
import { notionalRows, runCostPanel, runModels } from "../src/console/panels/run.mjs";
import { RESIDENT_LOGIN_WORDS, residentNotionalWords } from "../src/console/panels/residents.mjs";
import { runCost } from "../src/console/panels/common.mjs";

/**
 * Issue #1397, decision 4: a Google AI Ultra plan call is counted at the Gemini API list price of the same model id, for
 * the job's allowance and the insights. The runner writes that figure as the call's cost and `costNotional` alike, so the
 * console's cost views class the plan's row `subscription` (never `zero-rated`), show its list price apart as notional
 * with nothing billed, and name the basis where they name one.
 */

const AT = Date.UTC(2026, 11, 10, 12);
/** One plan call counted at google/gemini-4-hydrogen's price, as the runner's exit line carries it. */
const planRecord = (extra = {}) => ({
  jobId: "plan-1",
  kind: "github",
  target: "acme/web#7",
  flow: "fix",
  outcome: "completed",
  reason: null,
  startedAt: new Date(AT - 120_000).toISOString(),
  endedAt: new Date(AT - 60_000).toISOString(),
  provider: "google-ai-ultra",
  model: "gemini-4-hydrogen",
  tokens: { input: 100_000, output: 2_000, total: 102_000, cost: 0.1365, metered: true, calls: 1, unpriced: 0, unresolved: 0, costNotional: 0.1365, allowanceMicros: 100_000 },
  usage: { v: 1, piAi: "1.9.0", truncated: 0, models: [{ provider: "google-ai-ultra", model: "gemini-4-hydrogen", calls: 1, input: 80_000, output: 2_000, cacheRead: 20_000, cacheWrite: 0, cacheWrite1h: 0, total: 102_000, cost: 0.1365 }] },
  notionalProviders: ["google-ai-ultra"],
  dollars: { reservedMicros: 0, settledMicros: 0, basis: "unreserved" },
  ...extra,
});
const PRICING = { getPricedModel: () => null, isZeroRated: () => true, piAiVersion: () => "1.9.0", reprice: () => null };
const view = (record) => ({ data: { run: { record } }, role: "operator", env: {}, query: { id: record.jobId }, now: AT, readOnly: false });

test("every route's twin has the name the console says it by, and the basis reads the route table", () => {
  for (const provider of SUBSCRIPTION_ROUTE_PROVIDERS) {
    const twin = subscriptionRoute(provider).notionalTwin;
    if (twin !== null) assert.equal(typeof NOTIONAL_TWIN_NAMES[twin], "string", `${provider}: its twin ${twin} has a name`);
  }
  assert.deepEqual(Object.keys(NOTIONAL_TWIN_NAMES), [...new Set(SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => subscriptionRoute(provider).notionalTwin).filter((twin) => twin !== null))], "and no name for a twin no route has");
  assert.equal(notionalBasisText(["google-ai-ultra"]), "the Gemini API list price");
  assert.equal(notionalBasisText(["anthropic"]), "list price");
  assert.equal(notionalBasisText(["anthropic", "openai"]), "list price");
  assert.equal(notionalBasisText([]), "list price");
  assert.equal(notionalBasisText(["anthropic", "google-ai-ultra"]), "list price (the Gemini API's for google-ai-ultra)");
  assert.equal(notionalBasisText(["not-a-route"]), "list price");
});

test("a plan run's row is a subscription row, never zero-rated, its list price notional and nothing billed, in the fold and the insights", () => {
  const record = planRecord();
  assert.deepEqual([...recordNotionalProviders(record)], ["google-ai-ultra"]);
  assert.deepEqual(recordNotionalMicros(record), { costMicros: 136_500, notionalMicros: 136_500, billedMicros: 0 });
  assert.deepEqual(classifyRow(record.usage.models[0], [], PRICING, recordNotionalProviders(record)), { class: "subscription", planId: null }, "the record's own word, before any rate table");
  assert.deepEqual(classifyRow({ ...record.usage.models[0], cost: 0 }, [], PRICING, recordNotionalProviders(record)), { class: "subscription", planId: null }, "a plan row the twin could not price is a subscription row too");
  const fold = foldCosts({ records: [record], subscriptions: [], pricing: PRICING, nowMs: AT });
  const row = fold.byModel.find((m) => m.model === "gemini-4-hydrogen");
  assert.deepEqual(row.cost, { usd: 0, class: "subscription", floor: false, notional: 0.1365 });
  assert.equal(fold.provenance.total.notional, 0.1365);
  assert.equal(fold.provenance.total.usd, 0);
  // The insights' per-record amount: nothing billed, the twin's figure beside it.
  const spend = recordSpendOf(record, { pricing: PRICING });
  assert.deepEqual([spend.micros, spend.notionalMicros, spend.unknown], [0, 136_500, false]);
  assert.deepEqual(runCost(record, []), { usd: 0, class: "subscription", floor: false, planId: null, notional: 0.1365 });
});

test("the run page names the plan's basis where it names one: Notional and Subscription allowance at the Gemini API list price", () => {
  const record = planRecord();
  assert.deepEqual(notionalRows(record), [
    ["Billed", "$0.00: the calls the job cap and the dollar windows count"],
    ["Notional", "$0.1365 at the Gemini API list price on google-ai-ultra's subscription: not billed, so no cap or dollar window counts it"],
    ["Subscription allowance", "$0.1365 of $0.10 at the Gemini API list price (136%)"],
  ]);
  const out = String(runCostPanel(view(record)));
  assert.match(out, /<dt>Cost<\/dt><dd>\$0\.14 notional<\/dd>/);
  assert.match(out, /<dt>Cost class<\/dt><dd>subscription<\/dd>/);
  assert.match(out, /<dt>Notional<\/dt><dd>\$0\.1365 at the Gemini API list price on google-ai-ultra&#39;s subscription/);
  assert.match(out, /<dt>Subscription allowance<\/dt><dd>\$0\.1365 of \$0\.10 at the Gemini API list price \(136%\)<\/dd>/);
  assert.match(String(runModels(view(record))), /<td>\$0\.1365 notional<\/td>/);
  // A run on another subscription keeps its words, and a mix names the plan's basis apart.
  const claude = planRecord({ provider: "anthropic", model: "claude-opus-5-5", notionalProviders: ["anthropic"], usage: { v: 1, truncated: 0, models: [{ provider: "anthropic", model: "claude-opus-5-5", calls: 1, input: 1, output: 1, cost: 0.1365 }] } });
  assert.equal(notionalRows(claude)[1][1], "$0.1365 at list price on anthropic's subscription: not billed, so no cap or dollar window counts it");
  assert.equal(notionalRows(claude)[2][1], "$0.1365 of $0.10 at list price (136%)");
  const mixed = planRecord({ notionalProviders: ["anthropic", "google-ai-ultra"] });
  assert.match(notionalRows(mixed)[1][1], /^\$0\.1365 at list price \(the Gemini API's for google-ai-ultra\) on anthropic and google-ai-ultra's subscription/);
});

test("a resident on the plan says its day hold counts each call at the Gemini API list price; any other keeps its words", () => {
  assert.equal(residentNotionalWords(["google-ai-ultra"]), "included in the subscription: each call counted at the Gemini API list price against its day hold, never billed; past the hold it waits for midnight");
  assert.equal(residentNotionalWords(["anthropic"]), RESIDENT_LOGIN_WORDS.notional);
  assert.equal(RESIDENT_LOGIN_WORDS.notional, "included in the subscription: each call counted at list price against its day hold, never billed; past the hold it waits for midnight", "the words a ChatGPT or Claude session had");
});
