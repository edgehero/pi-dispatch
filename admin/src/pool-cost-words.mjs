/**
 * Issue #1457: mixed model pool cost words, shared by Confirm, New task, Automations, Run, Runs, Board, Needs you,
 * Spend and Home. One place for:
 *   - naming the plan or API key a provider runs on (Claude, ChatGPT, Google AI Ultra, OpenRouter, etc.);
 *   - before-draw pool bounds (never a single "up to $X": names the pool and each billing kind's bound);
 *   - after-draw kept-model confirm words and run cost lines (model, plan or key, cost in its own unit);
 *   - each subscription plan's window summary, kept apart from Paid dollars and never summed with them.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { recordCreditMicros, recordNotionalProviders } from "./costs.mjs";
import { notionalBasisText } from "./notional-basis.mjs";

const API_KEY_NAMES = Object.freeze({
  openrouter: "OpenRouter",
  anthropic: "Anthropic API",
  openai: "OpenAI API",
  google: "Gemini API",
  "openai-codex": "ChatGPT",
});

/**
 * The plan or API key name for `provider`.
 * - Subscription route when `subscription` is true, `provider` is in `notional`, or `provider === "google-ai-ultra"`
 *   (which has no API key variable): uses `subscriptionRoute(provider).name` ("Claude", "ChatGPT", "Google AI Ultra").
 * - Declared `subscriptions.json` plan when `planId` is given: `plan:<planId>`.
 * - Otherwise the known API key name (e.g. "OpenRouter", "Anthropic API", "OpenAI API"), or `provider` itself.
 */
export function providerPlanOrKey(provider, { notional = null, planId = null, subscription = false } = {}) {
  if (typeof provider !== "string" || provider === "") return null;
  if (SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) {
    const route = subscriptionRoute(provider);
    if (subscription || route.keyEnv.length === 0 || (notional instanceof Set && notional.has(provider))) {
      return route.name;
    }
  }
  if (typeof planId === "string" && planId !== "") return `plan:${planId}`;
  return API_KEY_NAMES[provider] ?? provider;
}

/** Whether `said` (`providerPlanOrKey`'s word for a provider) names a plan, and not the key its calls are billed on. */
export const isPlanName = (provider, said) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && said === subscriptionRoute(provider).name;

/** Human-joined list: "A", "A and B", "A, B and C". */
export function joinNames(items) {
  const unique = [...new Set(items.filter((x) => typeof x === "string" && x !== ""))];
  if (unique.length === 0) return "";
  if (unique.length === 1) return unique[0];
  return `${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
}

/**
 * Before-draw confirm button label and reserve sentence for a random pool (`r.pool`).
 * Never produces a single "for up to $X" for a pool not drawn yet: names the pool and each billing kind's bound.
 */
export function poolPaidLabel(verb, r) {
  const p = r?.pool;
  if (!p) return null;
  if (r.zeroRated) return `${verb} (pool: zero-rated)`;
  const billedNames = joinNames((p.billedProviders ?? []).map((pr) => providerPlanOrKey(pr)));
  const planNames = joinNames((p.planProviders ?? []).map((pr) => providerPlanOrKey(pr, { subscription: true })));
  if (r.unreserved || (p.billedProviders?.length === 0 && p.planProviders?.length > 0)) {
    return `${verb} (pool: ${planNames || "a plan"} within its window)`;
  }
  const cap = Number.isSafeInteger(r.dollarsMicros) ? `up to $${formatMicros(r.dollarsMicros)}` : "no dollar cap";
  const billedPart = billedNames ? `${cap} on ${billedNames}` : cap;
  if (p.mixed) {
    return `${verb} (pool: ${billedPart}, or a plan)`;
  }
  return `${verb} (pool: ${billedPart})`;
}

export function poolReserveText(r) {
  const p = r?.pool;
  if (!p) return null;
  const poolLabel = typeof p.name === "string" && p.name !== "" ? p.name : "its random pool";
  if (r.zeroRated) {
    return `Drawn from ${poolLabel}: every model in the pool is zero-rated. Holds 1 job slot and $0.00.`;
  }
  const billedNames = joinNames((p.billedProviders ?? []).map((pr) => providerPlanOrKey(pr)));
  const planNames = joinNames((p.planProviders ?? []).map((pr) => providerPlanOrKey(pr, { subscription: true })));
  if (r.unreserved || (p.billedProviders?.length === 0 && p.planProviders?.length > 0)) {
    return `Drawn from ${poolLabel}: ${planNames || "a plan"} within its window. Holds 1 job slot and $0.00 in the dollar windows.`;
  }
  const cap = Number.isSafeInteger(r.dollarsMicros) ? `up to $${formatMicros(r.dollarsMicros)}` : "no dollar cap";
  const billedPart = billedNames ? `${cap} on ${billedNames}` : cap;
  if (p.mixed) {
    return `Drawn from ${poolLabel}: ${billedPart}, or a plan (${planNames}) within its window. Holds 1 job slot; dollar windows hold only if a paid model is drawn.`;
  }
  if (!Number.isSafeInteger(r.dollarsMicros)) {
    return `Drawn from ${poolLabel}: ${billedPart}. Holds 1 job slot; no per-job dollar cap is set, so the worker refuses it where a dollar window applies.`;
  }
  return `Drawn from ${poolLabel}: ${billedPart}. Holds 1 job slot and $${formatMicros(r.dollarsMicros)} (the per-job cap) in each dollar window that applies, until it settles.`;
}

/** Short pool bound line for New task and automation summaries. */
export function poolBoundLine(pool, capMicros) {
  if (!pool) return null;
  const poolLabel = typeof pool.name === "string" && pool.name !== "" ? pool.name : "its pool";
  const billedNames = joinNames((pool.billedProviders ?? []).map((pr) => providerPlanOrKey(pr)));
  const planNames = joinNames((pool.planProviders ?? []).map((pr) => providerPlanOrKey(pr, { subscription: true })));
  if (pool.billedProviders?.length === 0 && pool.planProviders?.length > 0) {
    return `drawn from ${poolLabel}: ${planNames || "a plan"} within its window`;
  }
  const cap = Number.isSafeInteger(capMicros) ? `up to $${formatMicros(capMicros)}` : "no dollar cap";
  const billedPart = billedNames ? `${cap} on ${billedNames}` : cap;
  if (pool.mixed) {
    return `drawn from ${poolLabel}: ${billedPart}, or a plan within its window`;
  }
  return `drawn from ${poolLabel}: ${billedPart}`;
}

/**
 * After-draw confirm button label and reserve sentence for a job that keeps its drawn model (`r.drawn`).
 */
export function drawnPaidLabel(verb, r) {
  const d = r?.drawn;
  if (!d || typeof d.model !== "string" || d.model === "") return null;
  const where = providerPlanOrKey(d.provider, { subscription: r.unreserved === true });
  const on = where ? `${d.model} on ${where}` : d.model;
  if (r.zeroRated) return `${verb}, keeps ${on} (zero-rated)`;
  if (r.unreserved) return `${verb}, keeps ${on} (no dollar reserve)`;
  if (!Number.isSafeInteger(r.dollarsMicros)) return `${verb}, keeps ${on}, 1 job slot`;
  return `${verb}, keeps ${on} for up to $${formatMicros(r.dollarsMicros)}`;
}

export function drawnReserveText(r) {
  const d = r?.drawn;
  if (!d || typeof d.model !== "string" || d.model === "") return null;
  const where = providerPlanOrKey(d.provider, { subscription: r.unreserved === true });
  const on = where ? `${d.model} on ${where}` : d.model;
  if (r.zeroRated) return `Keeps ${on}: zero-rated. Holds 1 job slot and $0.00.`;
  if (r.unreserved) return `Keeps ${on}, within its window. Holds 1 job slot and $0.00 in the dollar windows.`;
  if (!Number.isSafeInteger(r.dollarsMicros)) return `Keeps ${on}: holds 1 job slot. No per-job dollar cap is set, so nothing is held for it in dollars, and the worker refuses it before it starts where a dollar window applies to it.`;
  return `Keeps ${on}: holds 1 job slot and $${formatMicros(r.dollarsMicros)} (the per-job cap) in each dollar window that applies, until it settles.`;
}

/**
 * The plan or API key a run record ran on, from its own `provider`, `notionalProviders` and declared `subscriptions`.
 */
export function runPlanOrKey(record, subscriptions = [], login = null) {
  const provider = record?.provider;
  if (typeof provider !== "string" || provider === "") return null;
  // Issue #1605: the login itself, as this reader knows it (`runLoginOf`), where its plan's name would not say which one.
  if (login !== null) return login;
  // Issue #1606: neither the plan nor a paid key.
  if (recordCreditMicros(record) !== null) return "its plan's included credit";
  const notional = recordNotionalProviders(record);
  const declared = Array.isArray(subscriptions) ? subscriptions.find((s) => s?.provider === provider && typeof s?.id === "string") : null;
  return providerPlanOrKey(provider, { notional, planId: declared?.id ?? null });
}

/**
 * A drawn run's model + plan/key label, e.g. "gemini-3.5-flash-lite on Google AI Ultra" or "gpt-5 on OpenRouter".
 * Returns null if the record has no model.
 */
export function runModelWhereText(record, subscriptions = [], login = null) {
  const model = typeof record?.model === "string" && record.model !== "" ? record.model : null;
  if (model === null) return null;
  const where = runPlanOrKey(record, subscriptions, login);
  return where ? `${model} on ${where}` : model;
}

/**
 * A drawn run's cost in its own unit, naming the model and its plan or key:
 * - Subscription run: "gemini-3.5-flash-lite on Google AI Ultra ($0.45 at the Gemini API list price, not billed)"
 * - Billed run with cap: "$1.12 of $3.00 on OpenRouter (gpt-5)"
 * - Billed run without cap: "$1.12 on OpenRouter (gpt-5)"
 * Never adds paid dollars and list price into one figure.
 */
export function drawnRunBillingLine(record, cost, capMicros = null, subscriptions = [], login = null) {
  const model = typeof record?.model === "string" && record.model !== "" ? record.model : null;
  const where = runPlanOrKey(record, subscriptions, login);
  if (!model && !where) return null;
  const on = model && where ? `${model} on ${where}` : model ?? where;
  if (!cost) return on;
  if (cost.class === "subscription") {
    const notional = recordNotionalProviders(record);
    const basis = notionalBasisText(notional ?? (record?.provider ? [record.provider] : []));
    const listPart = Number.isFinite(cost.notional) && cost.notional > 0 ? ` ($${cost.notional.toFixed(2)} at ${basis}, not billed)` : " (within plan window, not billed)";
    return `${on}${listPart}`;
  }
  if (cost.class === "plan-credit") return `${on} ($${(cost.credit ?? 0).toFixed(2)} of included credit, not billed)`;
  if (cost.class === "plan") {
    return `${on} (billed by plan:${cost.planId ?? "?"})`;
  }
  if (cost.class === "zero-rated") {
    return `${on} ($0, zero-rated)`;
  }
  if (Number.isFinite(cost.usd)) {
    const paid = `${cost.floor ? "≥" : ""}$${cost.usd.toFixed(2)}`;
    const capPart = Number.isSafeInteger(capMicros) && capMicros > 0 ? ` of $${formatMicros(capMicros)}` : "";
    return where ? `${paid}${capPart} on ${where}${model ? ` (${model})` : ""}` : `${paid}${capPart}${model ? ` (${model})` : ""}`;
  }
  return on;
}

/**
 * What a page says of the plans it does not show (issue #1361). The first stands only where something a machine published did
 * not arrive whole; the second where machines answered with nothing, which is what one with no connections file does.
 */
export const PLAN_MAY_BE_MISSING = "What a machine says of its plans was not read whole, so one may be missing here.";
export const NO_PLAN_REPORTED = "No machine says that a plan is signed in.";

/**
 * One subscription connection's window usage in its own unit (for Spend's "On plans", Home and Models):
 * - Claude: 5-hour and 7-day windows with percent used (and reserve if set)
 * - Google AI Ultra: monthly allowance (available / exhausted)
 * - ChatGPT: limit reported only when met (available / exhausted)
 * Never expressed as paid dollars.
 */
export function planWindowSummary(conn) {
  if (!conn || typeof conn !== "object") return "status unknown";
  if (conn.state === "reauth-required" || conn.expired === true) return "needs signing in again";
  if (conn.state === "disconnected") return "disconnected";
  if (conn.state === "refresh-uncertain") return "refresh uncertain";
  if (conn.state === "adapter-unavailable") return "adapter unavailable";
  const quota = conn.quota;
  const provider = conn.provider;
  if (provider === "google-ai-ultra") {
    const monthly = Array.isArray(quota?.windows) ? quota.windows.find((w) => w.window === "monthly") : null;
    if (monthly?.state === "exhausted" || quota?.state === "exhausted") return "monthly allowance exhausted";
    return "monthly allowance available";
  }
  if (provider === "openai") {
    if (quota?.state === "exhausted") return "limit met";
    return "within limit (reported when met)";
  }
  const windows = Array.isArray(quota?.windows) ? quota.windows.filter((w) => w.scope === "account" && (["five-hour", "seven-day", "monthly"].includes(w.window) || (w.window === "other" && Number.isFinite(w.usedPercent)))) : [];
  if (windows.length > 0) {
    const parts = windows.map((w) => {
      const label = { "five-hour": "5h", "seven-day": "7d", monthly: "month", other: "other limit" }[w.window];
      if (w.state === "exhausted") return `${label}: exhausted`;
      if (Number.isFinite(w.usedPercent)) return `${label}: ${Math.round(w.usedPercent)}% used`;
      return `${label}: unknown`;
    });
    const reserve = Number.isInteger(conn.reservePercent) ? ` (${conn.reservePercent}% reserve)` : "";
    return `${parts.join(", ")}${reserve}`;
  }
  if (quota?.state === "exhausted") return "window exhausted";
  if (quota?.state === "available") return "within window";
  return "window unknown";
}
