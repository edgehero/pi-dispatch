/**
 * The pure cost fold (issue #53): where FACTS meet OPINIONS.
 *
 * The run records are immutable facts -- what ran, what the meter counted, what the stream-time rate
 * tables priced it at. The subscriptions file and the pricing facade are opinions -- what the operator
 * says a plan costs, what a rate table says a token is worth, which counterfactual model a covered run
 * should be compared against. This module folds the two AT READ TIME and stores nothing: classification
 * is never persisted, so editing subscriptions.json retroactively reclassifies history -- correctly. An
 * operator fixing a wrong declaration should fix every view of the past, not just the future.
 *
 * Pure by contract: no filesystem, no redis, no clock of its own (`nowMs` is an argument), and the
 * pricing facade (worker/src/pricing.mjs) arrives as an injected `pricing` argument, never a
 * module-scope worker import -- the view layer wires the real one, the tests inject a canned fake. The
 * single permitted worker coupling is budget's `dayKey`: the fold's daily buckets and the worker's
 * spend windows must agree on where a UTC day boundary falls, and sharing the one function is how the
 * two sides cannot drift.
 *
 * Every dollar this module emits is a TYPED value `{ usd, class, floor, coverage?, planId?, notional? }` -- never
 * a bare number. The class system makes a mislabeled estimate structurally impossible: a renderer
 * cannot print a dollar without also holding what KIND of dollar it is, and the panel's fmtCost is the
 * only renderer. `usd` is what was billed; `notional` (issue #1008), present only beside rows of class
 * "subscription", is their list price, which nobody was billed, so it is never added into `usd`.
 */

import { dayKey } from "@edgehero/pi-dispatch/budget";
import { fromNewerRelease, readableRecords } from "./newer-release.mjs";

/** Every class a typed dollar can carry. Note what is NOT here: "free". A $0 is always "zero-rated"
 * (a rate table said zero), "plan" (prepaid) or "subscription" (issue #1008: the record says a subscription with no
 * paid extra usage carried the call, so its list price is notional) -- the fold has no way to assert that anything is free. */
export const COST_CLASSES = ["metered", "plan", "zero-rated", "estimated", "seeded", "unknown", "subscription"];

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** The spend windows every costs surface offers, in `t`-cycle order. */
export const COSTS_WINDOWS = ["7d", "30d", "mtd"];

/**
 * A window's inclusive start: 7d/30d count back from now; mtd is the start of the current UTC month.
 * This lives HERE, beside the fold, because proration denominates on the requested window: the scan
 * cutoff and the fold's `sinceMs` must be the same instant, and two implementations of "where does
 * mtd start" (the drift this module's dayKey import already guards against at day grain) once let the
 * command and the view disagree by a whole month edge.
 */
export function costsSinceMs(windowKey, nowMs) {
  if (windowKey === "24h") return nowMs - DAY_MS;
  if (windowKey === "week") {
    const now = new Date(nowMs);
    const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return day - ((now.getUTCDay() + 6) % 7) * DAY_MS;
  }
  if (windowKey === "7d") return nowMs - 7 * DAY_MS;
  if (windowKey === "30d") return nowMs - 30 * DAY_MS;
  const now = new Date(nowMs);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
}

/** The ledger row fields that form a reprice quad -- the full cache split, exactly as recorded. */
const QUAD_KEYS = ["input", "output", "cacheRead", "cacheWrite", "cacheWrite1h"];

/** The worker's own UTC day bucket (budget.mjs `dayKey`) with the redis namespace stripped to a bare
 * `YYYY-MM-DD`. Deriving the date here instead would be the drift this import exists to prevent. */
function utcDay(ms) {
  return dayKey(new Date(ms), "day").slice("day:".length);
}

/** Construct a typed dollar -- the only shape a number leaves this module in. */
function typed(usd, cls, { floor = false, coverage, planId, notional } = {}) {
  const value = { usd, class: cls, floor };
  if (coverage !== undefined) value.coverage = coverage;
  if (planId !== undefined) value.planId = planId;
  if (notional !== undefined) value.notional = notional;
  return value;
}

/**
 * The providers whose calls a record says were notional (issue #1008), as a Set, or null. Both keys are required: the
 * record's `notionalProviders` (the subscription providers whose calls its container ran with no paid extra usage) AND
 * `tokens.costNotional` (the meter's sum of those calls' list prices). An older image under a newer worker records
 * `notionalProviders` without `costNotional`: its runner charged those calls to the cap like any other, and the
 * worker settled them as billed, so such a record names no notional provider here either. The record's own word, never
 * the subscriptions file's: the model guard ties a call's provider to the credential that carried it. A `costNotional`
 * above the cost it is part of names none either: the worker settles such a line at the floor on the whole cost
 * (dollar-budget.mjs `notionalMicros`), so it is billed in full here too (`recordNotionalMicros`).
 */
export function recordNotionalProviders(record) {
  const named = record?.notionalProviders;
  if (!Array.isArray(named) || named.length === 0 || recordNotionalMicros(record) === null) return null;
  const providers = new Set(named.filter((provider) => typeof provider === "string" && provider !== ""));
  return providers.size > 0 ? providers : null;
}

/**
 * A record's cost split the worker's way (issue #1008, dollar-budget.mjs `meteredMicros` and `notionalMicros`, restated
 * because this module imports nothing from the worker but `dayKey`): `{ costMicros, notionalMicros, billedMicros }` in
 * micro-dollars, the cost rounded up and `costNotional` down, billed the difference; or null when `costNotional` is
 * absent, not a number at or above 0, or above the cost, and when the cost does not convert. What the dollar windows
 * were settled to, with or without a usage ledger.
 */
export function recordNotionalMicros(record) {
  const tokens = record?.tokens;
  const value = tokens?.costNotional;
  const cost = tokens?.cost;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return null;
  const costMicros = Math.ceil(cost * 1e6);
  const notionalMicros = Math.floor(value * 1e6);
  if (!Number.isSafeInteger(costMicros) || !Number.isSafeInteger(notionalMicros) || notionalMicros > costMicros) return null;
  return { costMicros, notionalMicros, billedMicros: costMicros - notionalMicros };
}

/**
 * Match a model id against an operator glob: `*` is the only metacharacter (prefix, suffix, or middle),
 * everything else matches literally, case-insensitively -- ledger ids are lowercased by the host, but
 * the glob is operator-typed and should not fail on casing.
 */
export function matchesGlob(id, glob) {
  if (typeof id !== "string" || typeof glob !== "string") return false;
  const pattern = glob
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${pattern}$`, "i").test(id);
}

/** The first subscription covering (provider, model): exact provider equality plus any models-glob hit.
 * `includeHypothetical: false` is classification's view -- a what-if plan never covers anything real. */
function coveringSubscription(provider, model, subscriptions, { includeHypothetical = false } = {}) {
  for (const sub of subscriptions) {
    if (!includeHypothetical && sub.hypothetical) continue;
    if (sub.provider !== provider) continue;
    if (Array.isArray(sub.models) && sub.models.some((glob) => matchesGlob(model, glob))) return sub;
  }
  return null;
}

/**
 * Classify one attribution row. Order matters:
 *   1. a matched OWNED (non-hypothetical) subscription wins outright -> "plan": the row's recorded cost
 *      is not what the plan charged, whether it is $0 (an all-zero rate table: kimi-coding, zai and
 *      zai-coding-cn under pi 0.80.7, the qwen and xiaomi token plans under 0.99.1) or an implied
 *      API-equivalent price (kimi-coding, zai and zai-coding-cn under pi 0.99.1, issue #509). History holds
 *      both shapes for one plan, and a plan row contributes $0 either way;
 *   2. a positive stream-time cost is metered truth -> "metered" -- the fold never re-prices it. For an
 *      UNDECLARED coding plan pi 0.99.1 prices, that is the implied price the rate table recorded, which is
 *      why a plan is known only from subscriptions.json and never from the provider or the rate;
 *   3. zero cost -> "zero-rated", whether the rate table says so (isZeroRated) or the model is unknown
 *      to the tables entirely. NEVER "free": "zero-rated" says a table rated it zero, which is a fact;
 *      "free" would claim nobody paid, which this fold cannot know. Nor "subscription": a $0 rate was
 *      once the mark of a coding plan, and 0.99.1 prices most of those plans while free models of
 *      metered providers stay at zero.
 * Between 1 and 2 (issue #1008): a row whose provider is in `notional` (`recordNotionalProviders`, the record's own word that
 * a subscription with no paid extra usage carried every call of that provider) -> "subscription". Nobody was billed for
 * it, so it adds nothing to a billed total, and its recorded cost is its list price, said apart as notional. A declared
 * plan still comes first: the record says which credential carried a call, and the subscriptions file still says what
 * that credential costs (DES-SUBSCRIPTIONS-ARE-COUNTERFACTUAL-ONLY).
 */
export function classifyRow(row, subscriptions, pricing, notional = null) {
  const sub = coveringSubscription(row.provider, row.model, Array.isArray(subscriptions) ? subscriptions : []);
  if (sub) return { class: "plan", planId: sub.id };
  if (notional instanceof Set && notional.has(row.provider)) return { class: "subscription", planId: null };
  const cost = typeof row.cost === "number" ? row.cost : 0;
  if (cost > 0) return { class: "metered", planId: null };
  const priced = pricing?.getPricedModel?.(row.provider, row.model) ?? null;
  if ((priced !== null && pricing.isZeroRated(priced)) || cost === 0) return { class: "zero-rated", planId: null };
  // Unreachable for well-formed records (the host validates costs finite and non-negative), kept so a
  // malformed number can never masquerade as any priced class.
  return { class: "unknown", planId: null };
}

/**
 * One record's attribution rows -- the degradation ladder, newest shape first:
 *   1. ledgered (a `usage` block with rows): per-(provider,model) rows with the full cache split and a
 *      real reprice quad;
 *   2. pre-ledger (`tokens` but `usage` null -- also the fallback meter and mid-run deaths): ONE
 *      whole-run row from the HOST-effective record.provider/model. No cache split, so `quad` is null:
 *      a quad back-derived from flat totals would be a guess, and this fold does not guess;
 *   3. legacy (not even provider/model): one ("unknown","unknown") row -- attributed honestly to
 *      ignorance rather than to a plausible model;
 *   4. pre-#25 (`tokens` null): NO rows at all -- the run spent something and measured nothing.
 * The 1h cache-write tier is folded into `cacheWrite` for display fields (one column per concept), but
 * the quad keeps the full split -- reprice rates may distinguish the tiers.
 */
function attributionRows(record) {
  if (hasLedger(record)) {
    // A ledger row that is not an object (a damaged record) is skipped, never a throw and never a row with no provider
    // or model: the run page reads its cost through these rows too (`classifiedRows`), so both say the same rows.
    return record.usage.models.filter(isLedgerRow).map((m) => {
      const quad = {};
      for (const key of QUAD_KEYS) quad[key] = m[key] ?? 0;
      return {
        provider: m.provider,
        model: m.model,
        calls: m.calls ?? 0,
        input: m.input ?? 0,
        output: m.output ?? 0,
        cacheRead: m.cacheRead ?? 0,
        cacheWrite: (m.cacheWrite ?? 0) + (m.cacheWrite1h ?? 0),
        total: m.total ?? 0,
        cost: m.cost ?? 0,
        quad,
      };
    });
  }
  const tokens = record.tokens;
  if (!tokens) return [];
  return [
    {
      provider: record.provider ?? "unknown",
      model: record.model ?? "unknown",
      calls: tokens.calls ?? 0,
      input: tokens.input ?? 0,
      output: tokens.output ?? 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: tokens.total ?? 0,
      cost: tokens.cost ?? 0,
      quad: null,
    },
  ];
}

/**
 * The exit-line counters that say this run's metered cost is short of what it spent, so its dollar is a floor
 * (REQ-COST-ANALYTICS (d)). `unresolved` and `unpriced`: calls the meter could not finish or price. `unmeteredChildren`
 * (issue #500): pi child processes whose spend the runner could not count. `costUnreported` (issue #571): calls on a
 * priced model whose answer carried broken usage, which pi records at about $0; the meter writes it on every line.
 * Then the cost guard's (GUARD_FLOOR_KEYS): `longContext` (pi priced a call at base rates the provider bills higher),
 * `costUnjudged` (legacy calls may have run unmetered) and `costUnanswered` (a lost answer may still have been billed).
 *
 * The rule, per key:
 *   - PRESENT: a floor unless it is a whole number at least 0 and equal to 0. A negative, fractional or non-number
 *     value is a floor, as the worker's settlement reads anything but 0 (PR #572's review).
 *   - ABSENT: not a floor for `unresolved`, `unpriced` and `unmeteredChildren`: absent means an image that never
 *     looked (for `unmeteredChildren`, one from before issue #500 part E), and reading that as a floor would put `≥`
 *     on all history, so such a record that did spawn a pi child shows as exact (a named residual,
 *     DES-USAGE-METER-VIA-API-PROVIDER-REGISTRY).
 *   - ABSENT, for `costUnreported` and the guard's three: a floor ONLY when the record carries `costCapMicros`. A
 *     capped record is from an image with the cost guard, and such an image that does not write one of them did not
 *     measure it (before issue #571 a capped call with no usage settled at $0 with no counter). A record with no
 *     `costCapMicros` (one from before the guard, or uncapped from an image before issue #571) stays exact, so
 *     history keeps its exact dollars. Only unreleased images wrote the guard counters, and a plan-only bucket
 *     holding one reads as an estimate.
 *
 * `boundExceeded` is NOT here. It says a call cost more than its pre-call bound, which is the worker's settlement concern
 * (the reservation did not bound the run, so `dollarSettlement` floors it); the metered cost itself is pi's full price,
 * so this fold's dollar is not short.
 *
 * `unpriced` and `costUnreported` are read by their BILLED part (issue #1058, `notionalFloorPart`), the worker's rule:
 * a call on a subscription with no paid extra usage bills nothing, so its unknown cost leaves the billed dollar exact.
 */
const FLOOR_KEYS = Object.freeze(["unresolved", "unpriced", "unmeteredChildren"]);
const GUARD_FLOOR_KEYS = Object.freeze(["costUnreported", "longContext", "costUnjudged", "costUnanswered"]);
/** The floor keys that may count notional calls, and the key of that part (dollar-budget.mjs `NOTIONAL_FLOOR_PARTS`). */
const NOTIONAL_FLOOR_PARTS = Object.freeze({ unpriced: "unpricedNotional", costUnreported: "costUnreportedNotional" });

/**
 * How many of a floor counter's calls were notional (issue #1058, dollar-budget.mjs `billedFloorCount`, restated as
 * `recordNotionalMicros` restates the split): `tokens[NOTIONAL_FLOOR_PARTS[key]]`, read only beside a `costNotional`
 * the worker reads as valid (`recordNotionalMicros`). 0 when it is not read: absent (an image from before the key, so
 * every such call is billed), no valid `costNotional` beside it, or a key with no notional part. null when it is read
 * and is not a safe integer at or above 0, or the count it is part of is not one, or it is above that count: the worker
 * settles such a line at the floor.
 */
export function notionalFloorPart(tokens, key) {
  const part = Object.hasOwn(NOTIONAL_FLOOR_PARTS, key) ? NOTIONAL_FLOOR_PARTS[key] : null;
  if (part === null || tokens === null || typeof tokens !== "object" || !Object.hasOwn(tokens, part) || recordNotionalMicros({ tokens }) === null) return 0;
  const count = tokens[key];
  const notional = tokens[part];
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(notional) || notional < 0 || notional > count) return null;
  return notional;
}

/** Whether a run's exit-line counters make its dollar a floor (FLOOR_KEYS and GUARD_FLOOR_KEYS above). */
function floorCounted(tokens) {
  const short = (value) => !(Number.isSafeInteger(value) && value >= 0) || value > 0;
  // Issue #1058: the billed part. A notional part that cannot be read is a floor, as the worker settles it; with none,
  // the value is judged as it is (a part above 0 was read beside a count that is one).
  const billed = (key) => {
    const notional = notionalFloorPart(tokens, key);
    return notional === null ? NaN : notional === 0 ? tokens[key] : tokens[key] - notional;
  };
  if (FLOOR_KEYS.some((key) => tokens[key] !== undefined && short(billed(key)))) return true;
  const guarded = tokens.costCapMicros !== undefined;
  return GUARD_FLOOR_KEYS.some((key) => (tokens[key] === undefined ? guarded : short(billed(key))));
}

/**
 * Whether a record is a refusal before any spend (issue #507): no tokens, no container exit, and the worker's own word
 * that no global budget slot is held (`budgetReserved: false`). Most pre-spend refusals write exactly that. All three,
 * because each alone is also true of a run that spent: a pre-meter record (before issue #25) has no tokens, a
 * container killed before its exit line may have no exit code, and an old record has no `budgetReserved`. A record
 * that does not SAY `false` (null, or absent on an old record) keeps the floor below.
 *
 * Not every refusal before spend matches, and those stay floors, on purpose (a residual, DES-COST-FOLD-BY-SCAN): a
 * refusal by the global count ledger (`over-budget`, the soft hold) keeps the global slot it reserved
 * (`budgetReserved: true`), and so does any other refusal whose job-count give-back failed. A container the runtime
 * failed to start (`container-never-started` with an exit code, often 125) carries that code, so it stays a floor too. Telling those
 * apart would mean keying on the reason, a list every new gate would have to join; a fact the record states itself
 * would be the way to count them as $0.
 */
export function refusedBeforeSpend(record) {
  return (record.tokens === null || record.tokens === undefined) && (record.exitCode === null || record.exitCode === undefined) && record.budgetReserved === false;
}

/**
 * One run's contribution to every aggregate: its classified rows, its metered dollars, the set of
 * classes it carries, and whether its number is a floor.
 */
function runContribution(record, subscriptions, pricing) {
  const tokens = record.tokens ?? null;
  // A refusal before any spend (issue #507): an exact $0, never a floor, and CLASSLESS: it measured nothing, so it
  // takes no part in a bucket's class or coverage (combineContributions), and a plan-only bucket stays `plan:<id>`.
  // Before this it fell to the branch below and put a floor on every bucket it joined, so a lab of refusals read
  // "≥$0.00" and counted as unmetered runs (REQ-COST-ANALYTICS (d)).
  if (refusedBeforeSpend(record)) return { rows: [], usd: 0, classes: [], floor: false, refused: true };
  // Pre-#25: the run spent real money and recorded nothing. $0 of class "unknown", and a FLOOR -- any
  // total containing it understates by construction.
  if (!tokens) return { rows: [], usd: 0, classes: ["unknown"], floor: true };
  // Floor rule: unpriced or unresolved calls are dollars the meter could not price, and the fallback
  // meter (metered:false) missed subagent/compaction spend entirely. Either way this run's number is a
  // floor, and floors are sticky -- any aggregate containing one is a floor.
  const floor = tokens.metered === false || floorCounted(tokens);
  const rows = classifiedRows(record, subscriptions, pricing).map((row) => ({ ...row, floor }));
  // Metered truth: the run's stream-time cost IS the number -- never re-priced here -- except that
  // plan-covered rows contribute $0 metered to totals: the plan already paid, and their recorded cost
  // is an all-zero rate table artifact anyway. Their api-equivalent surfaces separately. Subscription rows
  // (issue #1008) contribute $0 too, nobody was billed for them, and their list price rides apart as `notional`.
  const usd = rows.reduce((sum, row) => sum + (row.class === "plan" || row.class === "subscription" ? 0 : row.cost), 0);
  const classes = [...new Set(rows.map((row) => row.class))];
  return { rows, usd, classes, floor, ...notionalPart(rows) };
}

/** A usage ledger row the fold can read: an object. */
function isLedgerRow(entry) {
  return entry !== null && typeof entry === "object" && !Array.isArray(entry);
}

/** Whether a record carries a usage ledger with a row it can read (`attributionRows`' first rung); one whose rows are all
 * damaged falls to the whole-run row, as a record with no ledger does. */
export function hasLedger(record) {
  return Array.isArray(record?.usage?.models) && record.usage.models.some(isLedgerRow);
}

/**
 * A record's attribution rows, each classed (`attributionRows`, `classifyRow`), for the fold and the run page alike. With
 * a usage ledger each row names the provider of its own calls, so a row of a notional provider (`recordNotionalProviders`)
 * is classed by it. Without one (issue #1008) the record's cost is split the worker's way (`recordNotionalMicros`),
 * because that is what its settlement did with no ledger: `costNotional` is the list price of the notional calls and the
 * rest was billed. The notional part is one row on the host-effective provider when that one is notional, else on the
 * first notional provider (model `unknown`), classed as a ledger row of it would be (a declared plan still wins); the
 * billed rest, when above 0, is a row of its own on the host-effective provider when that one is not notional, else
 * `unknown`, never matched against a plan, since nothing says which model billed it. The tokens stay on the first row.
 */
export function classifiedRows(record, subscriptions, pricing) {
  const subs = Array.isArray(subscriptions) ? subscriptions : [];
  const notional = recordNotionalProviders(record);
  if (hasLedger(record) || notional === null) return attributionRows(record).map((row) => ({ ...row, ...classifyRow(row, subs, pricing, hasLedger(record) ? notional : null) }));
  const [whole] = attributionRows(record);
  const split = recordNotionalMicros(record);
  const own = notional.has(whole.provider);
  const notionalRow = { ...whole, provider: own ? whole.provider : [...notional][0], model: own ? whole.model : "unknown", cost: split.notionalMicros / 1e6 };
  const rows = [{ ...notionalRow, ...classifyRow(notionalRow, subs, pricing, notional) }];
  if (split.billedMicros > 0) {
    const billedRow = { ...whole, provider: own ? "unknown" : whole.provider, model: own ? "unknown" : whole.model, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: split.billedMicros / 1e6 };
    rows.push({ ...billedRow, ...classifyRow(billedRow, [], pricing, null) });
  }
  return rows;
}

/** `{ notional }`, the list price of the subscription rows among `rows` (issue #1008), or `{}` when there are none. */
function notionalPart(rows) {
  const subscription = rows.filter((row) => row.class === "subscription");
  return subscription.length > 0 ? { notional: subscription.reduce((sum, row) => sum + (Number.isFinite(row.cost) && row.cost > 0 ? row.cost : 0), 0) } : {};
}

/**
 * The classes that decide a typed dollar's own class (issue #1008): every class but "subscription". A subscription row is
 * an exact $0 of billed money (nobody was billed), so it never demotes a metered sum to an estimate; its list price is
 * said beside the sum as `notional`. A bucket holding nothing else is of class "subscription", an exact $0 billed.
 */
function billedClasses(classes) {
  return classes.filter((cls) => cls !== "subscription");
}

/** The `notional` option for `typed`: the sum over parts that carry one, or undefined when none does. */
function notionalSum(parts) {
  const carrying = parts.filter((part) => part.notional !== undefined);
  return carrying.length > 0 ? { notional: carrying.reduce((sum, part) => sum + part.notional, 0) } : {};
}

/**
 * Fold run contributions into one typed dollar. Aggregation demotion: a sum stays "metered" only when
 * EVERY addend is purely metered; one plan/zero-rated/estimated/unknown addend demotes the sum to
 * "estimated", because the number no longer says what was spent -- only what was spent on the metered
 * part -- and `coverage` then reports what fraction of the bucket's runs contributed metered dollars.
 * One exception (issue #492): a bucket whose runs ONE declared plan covers, every row of them, with no run a
 * floor, keeps `plan:<id>` (REQ-COST-ANALYTICS (b): a plan-covered run never renders as $0.00, and "~$0 est."
 * is that $0 with a tilde). The model table already kept it (combineRowCosts); the trigger badge and every
 * other bucket read "~$0 est." beside it. The two conditions are what (d) and the id grammar leave: a floor's
 * `≥` has no place in `plan:<id>` and may never be dropped by aggregation (a fallback-metered run cannot see
 * subagent spend), and a subscription id may hold any character, so no separator could join two ids without
 * ambiguity. Such buckets, and any mixing plan and billed runs, stay "estimated" with coverage, as before.
 * An empty bucket is vacuously metered: $0, fully measured.
 */
function combineContributions(contribs) {
  const usd = contribs.reduce((sum, c) => sum + c.usd, 0);
  const floor = contribs.some((c) => c.floor);
  // A refusal before any spend (issue #507) is classless: it is left out of every class test and of the coverage
  // denominator, so it neither demotes a bucket nor dilutes its coverage. A bucket of refusals alone is then
  // vacuously metered, an exact $0, like an empty bucket.
  const measured = contribs.filter((c) => c.refused !== true);
  // Issue #1008: subscription rows take no part in the class (billedClasses), and their list price rides as `notional`.
  const notional = notionalSum(measured);
  const billed = measured.map((c) => billedClasses(c.classes));
  if (notional.notional !== undefined && billed.every((classes) => classes.length === 0)) return typed(usd, "subscription", { floor, ...notional });
  const allMetered = billed.every((classes) => classes.length === 0 || (classes.length === 1 && classes[0] === "metered"));
  if (allMetered) return typed(usd, "metered", { floor, ...notional });
  const allPlan = !floor && measured.length > 0 && measured.every((c, i) => c.rows.length > 0 && billed[i].length === 1 && billed[i][0] === "plan");
  const ids = allPlan ? [...new Set(measured.flatMap((c) => c.rows.filter((row) => row.class === "plan").map((row) => row.planId)))] : [];
  if (ids.length === 1) return typed(usd, "plan", { floor, planId: ids[0], ...notional });
  const meteredRuns = measured.filter((c) => c.classes.includes("metered")).length;
  return typed(usd, "estimated", { floor, coverage: meteredRuns / measured.length, ...notional });
}

/** A record's bucketing instant: `endedAt`, or `startedAt` for a record that never ended; null when
 * neither parses -- such a record cannot be placed in any bucket and is dropped by the fold. */
function recordMs(record) {
  const at = Date.parse(record?.endedAt ?? record?.startedAt ?? "");
  return Number.isFinite(at) ? at : null;
}

/**
 * Re-price ledgered rows at a counterfactual model. Only rows carrying a real ledger quad participate:
 * a pre-ledger run has no cache split, and an api-equivalent back-derived from its flat totals would be
 * a guess wearing a number's clothing -- such rows are EXCLUDED here and surface through
 * coverage/provenance instead, and the exclusion makes the result a floor. Returns null when the
 * counterfactual is undeclared or nothing could be re-priced: no baseline, no number.
 */
function repriceRows(rows, counterfactual, pricing, { extraExcluded = 0 } = {}) {
  if (counterfactual === null || counterfactual === undefined) return null;
  let usd = 0;
  let repriced = 0;
  let excluded = extraExcluded;
  for (const row of rows) {
    const result = row.quad === null ? null : pricing.reprice(row.quad, counterfactual);
    if (result === null || result === undefined) {
      excluded += 1;
      continue;
    }
    usd += result.usd;
    repriced += 1;
  }
  return repriced === 0 ? null : typed(usd, "estimated", { floor: excluded > 0 });
}

/**
 * Fold scanned run records against declared subscriptions and the injected pricing facade into the one
 * read-model the costs view renders. Everything below is derived per call and thrown away -- nothing
 * classified here is ever written anywhere.
 *
 * A record from a NEWER pi-dispatch is not folded (issue #761, `readableRecords`): its tokens, usage and dollars may
 * mean something else in that release, and a misread one is a wrong dollar on every aggregate. It is counted in
 * `newerSkipped`, present only when there were any, so the view can say its totals leave them out.
 */
export function foldCosts({ records, subscriptions, pricing, nowMs, piAiPin = null, sinceMs = null, triggerJoin = null }) {
  const subs = Array.isArray(subscriptions) ? subscriptions : [];
  const runs = [];
  const { records: readable, newerSkipped } = readableRecords(records);
  for (const record of readable) {
    if (!record || typeof record !== "object") continue;
    const at = recordMs(record);
    if (at === null) continue;
    runs.push({ record, at, contribution: runContribution(record, subs, pricing) });
  }
  runs.sort((a, b) => a.at - b.at);

  // The window the caller ASKED about versus the window the records happen to span. Proration must
  // denominate on the requested window (`sinceMs`, the same instant the caller cut the scan at):
  // deriving days from the first observed run understates plan cost on any sparse window -- two runs
  // yesterday against a month-to-date question made every verdict read SAVING -- so that derivation
  // survives only for callers that fold an arbitrary record set with no window to ask about.
  const firstRunMs = runs.length > 0 ? runs[0].at : null;
  const requested = Number.isFinite(sinceMs);
  const fromMs = requested ? Math.min(sinceMs, nowMs) : (firstRunMs ?? nowMs);
  const toMs = nowMs;
  const days = requested || runs.length > 0 ? Math.max(1, Math.ceil((toMs - fromMs) / DAY_MS)) : 0;

  return {
    // `firstRunMs` rides along (null when nothing ran) so a renderer can pad or trim the daily series
    // against the requested edge without re-deriving what the fold already knows.
    window: { fromMs, toMs, days, firstRunMs },
    // Daily buckets still start at the first observed run, NOT the requested edge: the sparkline's
    // gap-day discipline covers interior quiet days, but a month of leading zeros on a young
    // deployment would compress the visible history into the last few cells.
    daily: buildDaily(runs, firstRunMs ?? fromMs, toMs),
    // The per-flow daily series shares daily's origin and span, so the flow multiples and the
    // global columns describe the same days (issue #181).
    dailyByFlow: buildDailyByFlow(runs, firstRunMs ?? fromMs, toMs),
    byFlow: buildByFlow(runs, subs, pricing),
    byModel: buildByModel(runs),
    // null, not [], without a join: "not computed" and "nothing attributed" are different sentences,
    // and a caller that wired no triggers must not render an empty table that looks exhaustive.
    byTrigger: triggerJoin ? buildByTrigger(runs, triggerJoin) : null,
    byRepo: buildByRepo(runs),
    // Issue #499 part C: by the project the record carries, never by the projects file as it is now.
    byProject: buildByProject(runs),
    plans: buildPlans(runs, subs, pricing, days),
    provenance: buildProvenance(runs, piAiPin),
    ...(newerSkipped > 0 ? { newerSkipped } : {}),
  };
}

/** UTC daily buckets over each run's `endedAt`, ascending. Gap days are PRESENT as zero-run entries:
 * a sparkline over this array renders quiet days as quiet rather than silently compressing history. */
function buildDaily(runs, fromMs, toMs) {
  if (runs.length === 0) return [];
  const buckets = new Map();
  for (const r of runs) {
    const day = utcDay(r.at);
    if (!buckets.has(day)) buckets.set(day, []);
    buckets.get(day).push(r.contribution);
  }
  const daily = [];
  // The epoch is UTC-midnight-aligned, so flooring to DAY_MS lands the cursor on each day's boundary.
  for (let cursor = Math.floor(fromMs / DAY_MS) * DAY_MS; cursor <= toMs; cursor += DAY_MS) {
    const day = utcDay(cursor);
    const contribs = buckets.get(day) ?? [];
    daily.push({ day, cost: combineContributions(contribs), runs: contribs.length });
  }
  return daily;
}

/** One label rule for both flow folds: a null/empty flow reads "(no flow)" -- a display label, not
 * an id, so it can never collide with a real skill-charset flow name. Extracted so buildByFlow and
 * buildDailyByFlow cannot drift on what a flow is called. */
function flowLabelOf(record) {
  return typeof record.flow === "string" && record.flow !== "" ? record.flow : "(no flow)";
}

/**
 * Per-flow DAILY series (issue #181, the line charts): the same composite facts buildDaily and
 * buildByFlow fold separately, folded together -- Map<flow, Map<day, contribs>> over the one sorted
 * runs pass. Every flow is gap-padded over the SAME span (the shared cursor loop), because small
 * multiples are only comparable when they share an x-domain; a flow's quiet day is a zero-run entry
 * exactly as the global series keeps it. Rows sort by window total descending then label, the
 * byFlow comparator applied to the sum, so "top N flows" means the same flows in both tables.
 */
function buildDailyByFlow(runs, fromMs, toMs) {
  if (runs.length === 0) return [];
  const byFlow = new Map();
  for (const r of runs) {
    const flow = flowLabelOf(r.record);
    if (!byFlow.has(flow)) byFlow.set(flow, new Map());
    const days = byFlow.get(flow);
    const day = utcDay(r.at);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(r.contribution);
  }
  const rows = [];
  for (const [flow, buckets] of byFlow) {
    const days = [];
    for (let cursor = Math.floor(fromMs / DAY_MS) * DAY_MS; cursor <= toMs; cursor += DAY_MS) {
      const day = utcDay(cursor);
      const contribs = buckets.get(day) ?? [];
      days.push({ day, cost: combineContributions(contribs), runs: contribs.length });
    }
    rows.push({
      flow,
      // The machine key beside the display label -- the byFlow lesson (issue #175) held here too.
      flowKey: flow === "(no flow)" ? null : flow,
      days,
    });
  }
  return rows.sort((a, b) => {
    const sum = (row) => row.days.reduce((acc, d) => acc + d.cost.usd, 0);
    return sum(b) - sum(a) || a.flow.localeCompare(b.flow);
  });
}

/** Per-flow rollup, sorted by metered cost descending. The label rule is flowLabelOf's. */
function buildByFlow(runs, subs, pricing) {
  const groups = new Map();
  for (const r of runs) {
    const flow = flowLabelOf(r.record);
    if (!groups.has(flow)) groups.set(flow, []);
    groups.get(flow).push(r);
  }
  const byFlow = [];
  for (const [flow, members] of groups) {
    // The flow's api-equivalent re-prices its plan-covered rows at each row's OWN plan's declared
    // counterfactual (rows of different plans re-price differently); metered rows already carry their
    // real dollars in `cost` and take no part here.
    const planRows = members.flatMap((m) => m.contribution.rows.filter((row) => row.class === "plan"));
    let apiEquiv = null;
    for (const sub of subs) {
      const rows = planRows.filter((row) => row.planId === sub.id);
      if (rows.length === 0) continue;
      const part = repriceRows(rows, sub.counterfactualModel, pricing);
      if (part === null) continue;
      apiEquiv = apiEquiv === null ? part : typed(apiEquiv.usd + part.usd, "estimated", { floor: apiEquiv.floor || part.floor });
    }
    byFlow.push({
      flow,
      // The machine key beside the display label: null for the no-flow bucket, the raw flow name
      // otherwise. The display label once leaked into the what-if filter, where `"(no flow)"` matches
      // no record and a fully ledgered bucket rendered the seeded band -- key and label never share a
      // field again (issue #175).
      flowKey: flow === "(no flow)" ? null : flow,
      runs: members.length,
      tokens: members.reduce((sum, m) => sum + (m.record.tokens?.total ?? 0), 0),
      cost: combineContributions(members.map((m) => m.contribution)),
      apiEquiv,
    });
  }
  return byFlow.sort((a, b) => b.cost.usd - a.cost.usd || a.flow.localeCompare(b.flow));
}

// The honesty buckets a run lands in when no trigger claims it, pinned to the table's tail in this
// order however the dollars compare: a bucket named "(unattributed)" sorting above real triggers on
// cost would read as the biggest spender when it is really the biggest unknown.
const TRIGGER_TAIL = ["chained", "manual", "unattributed"];
const TRIGGER_TAIL_LABELS = { chained: "(chained runs)", manual: "(manual/local)", unattributed: "(unattributed)" };

/**
 * Per-trigger rollup over the attribution the read-model passed IN (`attributeRunsToTriggers` --
 * the index+type agreement doctrine and the raw cron jobId grammar live there and are not re-derived
 * by this fold). Every run lands somewhere: a joined run under its trigger's graph node id
 * (`trigger:<index>`), a forge run the join refused under "unattributed", a run with a parentJobId
 * under "chained" (not rolled up to the ancestor trigger: walking parent chains across the retention
 * boundary would attribute partially, and a partial rollup wearing a trigger's name is a lie), and
 * everything else under "manual". `key` is the machine key, `label` display-only -- the byFlow
 * lesson. The outcome split rides along because "what did failed runs cost" is a per-trigger
 * question: a trigger whose spend is mostly failures is a different problem than an expensive one.
 */
function buildByTrigger(runs, triggerJoin) {
  const byJobId = triggerJoin?.byJobId && typeof triggerJoin.byJobId === "object" ? triggerJoin.byJobId : {};
  const groups = new Map();
  for (const r of runs) {
    const record = r.record;
    const entry = typeof record.jobId === "string" ? byJobId[record.jobId] : undefined;
    let bucket;
    if (entry && entry.key !== "unattributed") {
      bucket = { key: entry.key, index: entry.index ?? null, type: entry.type ?? null, label: entry.label ?? entry.key };
    } else if (entry) {
      bucket = { key: "unattributed", index: null, type: null, label: TRIGGER_TAIL_LABELS.unattributed };
    } else if (typeof record.parentJobId === "string" && record.parentJobId !== "") {
      bucket = { key: "chained", index: null, type: null, label: TRIGGER_TAIL_LABELS.chained };
    } else {
      bucket = { key: "manual", index: null, type: null, label: TRIGGER_TAIL_LABELS.manual };
    }
    if (!groups.has(bucket.key)) groups.set(bucket.key, { ...bucket, members: [] });
    groups.get(bucket.key).members.push(r);
  }
  const rows = [];
  for (const g of groups.values()) {
    const outcomes = { completed: 0, policy: 0, failed: 0 };
    for (const m of g.members) {
      const o = m.record.outcome;
      if (o === "completed" || o === "policy" || o === "failed") outcomes[o] += 1;
    }
    const failedMembers = g.members.filter((m) => m.record.outcome === "failed");
    rows.push({
      key: g.key,
      index: g.index,
      type: g.type,
      label: g.label,
      runs: g.members.length,
      tokens: g.members.reduce((sum, m) => sum + (m.record.tokens?.total ?? 0), 0),
      cost: combineContributions(g.members.map((m) => m.contribution)),
      outcomes,
      failedCost: failedMembers.length > 0 ? combineContributions(failedMembers.map((m) => m.contribution)) : null,
    });
  }
  return rows.sort((a, b) => {
    const tailA = TRIGGER_TAIL.indexOf(a.key);
    const tailB = TRIGGER_TAIL.indexOf(b.key);
    if (tailA !== -1 || tailB !== -1) return tailA === -1 ? -1 : tailB === -1 ? 1 : tailA - tailB;
    return b.cost.usd - a.cost.usd || a.label.localeCompare(b.label);
  });
}

/** A target's repo shape: the forge issue/MR tail stripped (`repo#12` -> `repo`, `proj!3` -> `proj`);
 * targets without a numeric tail (local:<basename>) ride through whole; null stays null. The one
 * grammar forgeRepoTargets (read-model) also strips by -- shared so the two can never disagree. */
export function repoOfTarget(target) {
  if (typeof target !== "string" || target === "") return null;
  const repo = target.replace(/[#!]\d+$/, "");
  return repo === "" ? null : repo;
}

/**
 * A record's by-repo key (issue #498): `<kind>:<repo>` for a forge record (`github:acme/web`), so one repo served by two
 * forges is two rows, and the target's repo shape otherwise (`local:site`); null when the record has no target. The
 * same spelling a qualified scoped-limits row or pause window uses. "Forge" is every kind but `local`, the rule
 * `scopeOf` uses: this module may import nothing from the worker but `dayKey`, and a kind list here could miss a forge.
 */
export function repoKeyOf(record) {
  const repo = repoOfTarget(record?.target);
  if (repo === null) return null;
  return isForgeRecordKind(record?.kind) ? `${record.kind}:${repo}` : repo;
}

/** Every record kind but `local` is a forge's (`repoKeyOf` says why this is not `isForgeKind`). */
function isForgeRecordKind(kind) {
  return typeof kind === "string" && kind !== "" && kind !== "local";
}

/**
 * Does this record belong to `repo` as an operator wrote it (issue #498)? A qualified `github:acme/web` selects that
 * forge's records only; a bare `acme/web` selects the repo on every forge (what it always selected), and any other
 * spelling (`local:site`) compares with the target's repo shape. NFC on both sides, the scoped limits' rule. A prefix
 * that names no forge a record carries (`gitub:`) selects nothing, which is what a filter for an unknown forge means.
 */
export function recordInRepo(record, repo) {
  if (typeof repo !== "string" || repo === "") return false;
  const want = repo.normalize("NFC");
  const have = repoOfTarget(record?.target);
  if (have === null) return false;
  const colon = want.indexOf(":");
  if (colon > 0 && isForgeRecordKind(want.slice(0, colon))) return record?.kind === want.slice(0, colon) && have.normalize("NFC") === want.slice(colon + 1);
  return have.normalize("NFC") === want;
}

/** Per-repo/target rollup. `key` null (with the "(no target)" display label) for records carrying no
 * target at all; a forge record keys and labels as `<kind>:<repo>` (`repoKeyOf`, issue #498), so its `kind` is
 * uniform; `kind` is still null for a key that saw mixed kinds. */
function buildByRepo(runs) {
  const groups = new Map();
  for (const r of runs) {
    const repo = repoKeyOf(r.record);
    const mapKey = repo ?? "\u0000none";
    if (!groups.has(mapKey)) groups.set(mapKey, { key: repo, label: repo ?? "(no target)", kinds: new Set(), members: [] });
    const g = groups.get(mapKey);
    if (typeof r.record.kind === "string") g.kinds.add(r.record.kind);
    g.members.push(r);
  }
  const rows = [];
  for (const g of groups.values()) {
    rows.push({
      key: g.key,
      label: g.label,
      kind: g.kinds.size === 1 ? [...g.kinds][0] : null,
      runs: g.members.length,
      tokens: g.members.reduce((sum, m) => sum + (m.record.tokens?.total ?? 0), 0),
      cost: combineContributions(g.members.map((m) => m.contribution)),
    });
  }
  return rows.sort((a, b) => b.cost.usd - a.cost.usd || a.label.localeCompare(b.label));
}

/**
 * The project id rule, restated because this module may import nothing from the worker but `dayKey` (the purity test
 * pins it). `worker/src/project-id.mjs` owns it, and `costs.test.mjs` holds the two equal.
 */
export const PROJECT_KEY_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/**
 * A record's by-project key (issue #499 part C): the `project` id it was written with, or null. Null for a record
 * written before projects existed, for a run outside every project, and for a value that is not an id (a hand-edited
 * record): those fold into "(no project)". The record's own field and nothing else, deliberately: membership changes,
 * and a fold that re-derived it from the current projects file would rewrite history (a local record names its folder
 * by basename only, so it could not be re-derived anyway).
 */
export function projectKeyOf(record) {
  const id = record?.project;
  return typeof id === "string" && PROJECT_KEY_RE.test(id) ? id : null;
}

/** Does this record belong to project `id`? An id selects the runs recorded under it; anything else selects none. */
export function recordInProject(record, id) {
  return typeof id === "string" && PROJECT_KEY_RE.test(id) && projectKeyOf(record) === id;
}

/**
 * Per-project rollup (issue #499 part C), keyed by `projectKeyOf`, with the same typed dollars as every bucket. `key`
 * null with the "(no project)" label for runs that carry no project. A MAP, not a plain object: `constructor` is a valid
 * project id, and an object literal already "has" that key through its prototype, so a run recorded under it would
 * be added to a function and vanish from the fold.
 */
function buildByProject(runs) {
  const groups = new Map();
  for (const r of runs) {
    const id = projectKeyOf(r.record);
    const mapKey = id ?? "\u0000none";
    if (!groups.has(mapKey)) groups.set(mapKey, { key: id, label: id ?? "(no project)", members: [] });
    groups.get(mapKey).members.push(r);
  }
  const rows = [];
  for (const g of groups.values()) {
    rows.push({
      key: g.key,
      label: g.label,
      runs: g.members.length,
      tokens: g.members.reduce((sum, m) => sum + (m.record.tokens?.total ?? 0), 0),
      cost: combineContributions(g.members.map((m) => m.contribution)),
    });
  }
  return rows.sort((a, b) => b.cost.usd - a.cost.usd || a.label.localeCompare(b.label));
}

/**
 * The per-trigger spend map for the topology surfaces, keyed by GRAPH NODE ID (`trigger:<index>` --
 * graph-model mints exactly this, so a badge lands on its node with no second join vocabulary).
 * Only real triggers appear: the chained/manual/unattributed honesty buckets have no node to badge
 * and live in byTrigger instead.
 */
export function foldTriggerCosts({ records, subscriptions, pricing, triggerJoin }) {
  const subs = Array.isArray(subscriptions) ? subscriptions : [];
  const byJobId = triggerJoin?.byJobId && typeof triggerJoin.byJobId === "object" ? triggerJoin.byJobId : {};
  const groups = new Map();
  // A newer release's record is left out, as `foldCosts` leaves it out (issue #761); the map has no place to count it.
  for (const record of readableRecords(records).records) {
    if (!record || typeof record !== "object") continue;
    if (recordMs(record) === null) continue; // the fold's own bucketing rule: unplaceable records are dropped
    const entry = typeof record.jobId === "string" ? byJobId[record.jobId] : undefined;
    if (!entry || entry.key === "unattributed" || !entry.key.startsWith("trigger:")) continue;
    if (!groups.has(entry.key)) groups.set(entry.key, []);
    groups.get(entry.key).push(runContribution(record, subs, pricing));
  }
  const out = {};
  for (const [key, contribs] of groups) {
    out[key] = { cost: combineContributions(contribs), runs: contribs.length };
  }
  return out;
}

/** Per-(provider,model) rollup from the attribution rows, sorted by cost descending. A run appears in
 * a model's `runs` count once, however many of its calls landed there. */
function buildByModel(runs) {
  const groups = new Map();
  for (const r of runs) {
    for (const row of r.contribution.rows) {
      const key = `${row.provider}\u0000${row.model}`;
      if (!groups.has(key)) {
        groups.set(key, { provider: row.provider, model: row.model, runs: 0, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, rows: [] });
      }
      const g = groups.get(key);
      g.runs += 1; // one ledger row per (provider,model) per record, so rows count runs
      g.calls += row.calls;
      g.input += row.input;
      g.output += row.output;
      g.cacheRead += row.cacheRead;
      g.cacheWrite += row.cacheWrite;
      g.tokens += row.total;
      g.rows.push(row);
    }
  }
  const byModel = [];
  for (const g of groups.values()) {
    byModel.push({
      provider: g.provider,
      model: g.model,
      runs: g.runs,
      calls: g.calls,
      input: g.input,
      output: g.output,
      cacheRead: g.cacheRead,
      cacheWrite: g.cacheWrite,
      tokens: g.tokens,
      cost: combineRowCosts(g.rows),
    });
  }
  return byModel.sort((a, b) => b.cost.usd - a.cost.usd || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
}

/**
 * A model bucket's typed cost. Rows of one (provider,model) usually share a class, and a uniform class
 * is KEPT -- "plan" and "zero-rated" at the model grain are the whole point of the classification, not
 * impurities to demote away. Only a genuinely mixed bucket (the same model both billed and $0 across
 * runs) demotes to "estimated" with run-grain coverage.
 */
function combineRowCosts(rows) {
  const usd = rows.reduce((sum, row) => sum + (row.class === "plan" || row.class === "subscription" ? 0 : row.cost), 0);
  const floor = rows.some((row) => row.floor);
  // Issue #1008: a model reached on a subscription in one run and on a key in another keeps the key's class, and
  // says the subscription's list price beside it (billedClasses).
  const notional = notionalPart(rows);
  const classes = billedClasses([...new Set(rows.map((row) => row.class))]);
  if (classes.length === 0) return typed(usd, "subscription", { floor, ...notional });
  const priced = rows.filter((row) => row.class !== "subscription");
  if (classes.length === 1) {
    return typed(usd, classes[0], classes[0] === "plan" ? { floor, planId: priced[0].planId, ...notional } : { floor, ...notional });
  }
  const meteredRows = priced.filter((row) => row.class === "metered").length;
  return typed(usd, "estimated", { floor, coverage: meteredRows / priced.length, ...notional });
}

/** Score every declared plan -- owned and hypothetical -- against the window's attributed runs. */
function buildPlans(runs, subs, pricing, windowDays) {
  return subs.map((sub) => {
    // Attribution ignores `hypothetical`: a what-if plan attributes the SAME rows an owned one would
    // (provider equality + models glob); the flag changes how the rows are SCORED below, never which
    // rows are in scope.
    const attributed = [];
    for (const r of runs) {
      // A refusal before any spend (issue #507) never ran on the plan, whatever provider and model it names: it is no
      // attributed run, no amortization share, no excluded row and no peak-window event.
      if (r.contribution.refused === true) continue;
      const covered = r.contribution.rows.filter((row) => row.provider === sub.provider && sub.models.some((glob) => matchesGlob(row.model, glob)));
      if (covered.length > 0) {
        attributed.push({ at: r.at, rows: covered, floor: r.contribution.floor });
        continue;
      }
      // A pre-#25 record carries no rows at all, but the host-effective provider/model can still name
      // this plan: the run happened ON the plan even though it measured nothing. It counts against the
      // plan's windows and amortization, and it floors every derived number.
      if (r.contribution.rows.length === 0 && r.record.provider === sub.provider && typeof r.record.model === "string" && sub.models.some((glob) => matchesGlob(r.record.model, glob))) {
        attributed.push({ at: r.at, rows: [], floor: true });
      }
    }
    const attributedRuns = attributed.length;
    const attributedTokens = attributed.reduce((sum, a) => sum + a.rows.reduce((s, row) => s + row.total, 0), 0);
    const anyFloor = attributed.some((a) => a.floor);

    // Proration: the declared monthly price scaled by window-days over a 30-day-month proxy. Coarse on
    // purpose -- billing anniversaries, leap months and partial cycles are vendor bookkeeping this fold
    // has no facts about, so 30 is the honest round number, not an attempt at calendar precision.
    const prorated = sub.price.amount * (windowDays / 30);

    const amortizedPerRun = attributedRuns > 0 ? typed(prorated / attributedRuns, "estimated", { floor: anyFloor }) : null;
    const apiEquiv = repriceRows(attributed.flatMap((a) => a.rows), sub.counterfactualModel, pricing, {
      extraExcluded: attributed.filter((a) => a.rows.length === 0).length,
    });

    let verdict;
    if (attributedRuns === 0) {
      // Nothing attributed: any verdict would score the plan against runs it never touched.
      verdict = { kind: "NO_BASELINE", usd: null };
    } else if (sub.hypothetical) {
      // A hypothetical plan is scored against what the covered rows ACTUALLY cost today (their metered
      // stream-time dollars) versus the prorated plan price: would buying it have saved money?
      const actual = attributed.reduce((sum, a) => sum + a.rows.reduce((s, row) => s + row.cost, 0), 0);
      verdict =
        actual > prorated
          ? { kind: "WOULD_SAVE", usd: typed(actual - prorated, "estimated", { floor: anyFloor }) }
          : { kind: "WOULD_LOSE", usd: typed(prorated - actual, "estimated", { floor: anyFloor }) };
    } else if (apiEquiv === null) {
      // Owned plan, no counterfactual declared (or nothing re-priceable): the covered spend has no
      // API-rate baseline, and inventing one is exactly what this fold refuses to do.
      verdict = { kind: "NO_BASELINE", usd: null };
    } else {
      // Owned plan: what the covered runs would have cost at API rates versus the prorated plan price.
      verdict =
        apiEquiv.usd > prorated
          ? { kind: "SAVING", usd: typed(apiEquiv.usd - prorated, "estimated", { floor: apiEquiv.floor }) }
          : { kind: "LOSING", usd: typed(prorated - apiEquiv.usd, "estimated", { floor: apiEquiv.floor }) };
    }

    return {
      id: sub.id,
      vendor: sub.vendor,
      hypothetical: sub.hypothetical,
      price: sub.price,
      attributedRuns,
      attributedTokens,
      amortizedPerRun,
      apiEquiv,
      verdict,
      windows: (sub.windows ?? []).map((w) => peakWindow(w, attributed)),
    };
  });
}

/**
 * The observed peak inside one declared plan window -- FACTS ONLY. `limit` rides through verbatim
 * (null = vendor undisclosed, first-class per the subscriptions schema) and nothing here computes
 * remaining/burn-down: the fold reports what happened, never how much room is "left" against a number
 * the vendor may not even have published.
 */
function peakWindow(w, attributed) {
  // A window may be scoped to a subset of the plan's models; a run whose covered rows all fall outside
  // the scope does not count. A row-less attributed run (pre-#25) cannot be scope-checked and counts
  // regardless -- the floor mentality: over-count the peak rather than hide a run.
  const events = [];
  for (const a of [...attributed].sort((x, y) => x.at - y.at)) {
    const scopedRows = w.scope === null || w.scope === undefined ? a.rows : a.rows.filter((row) => w.scope.some((glob) => matchesGlob(row.model, glob)));
    if (w.scope !== null && w.scope !== undefined && a.rows.length > 0 && scopedRows.length === 0) continue;
    events.push({ at: a.at, tokens: scopedRows.reduce((sum, row) => sum + row.total, 0) });
  }

  let peakRuns = 0;
  let peakTokens = 0;
  if (w.rolling) {
    // True sliding max: each event in turn is the window's right edge; shrink the left edge to the
    // span and take the running maximum. A rolling "month" uses the same 30-day proxy as proration.
    const span = w.per === "5h" ? 5 * HOUR_MS : w.per === "7d" ? 7 * DAY_MS : 30 * DAY_MS;
    let left = 0;
    let runsInWindow = 0;
    let tokensInWindow = 0;
    for (let right = 0; right < events.length; right++) {
      runsInWindow += 1;
      tokensInWindow += events[right].tokens;
      while (events[left].at <= events[right].at - span) {
        runsInWindow -= 1;
        tokensInWindow -= events[left].tokens;
        left += 1;
      }
      peakRuns = Math.max(peakRuns, runsInWindow);
      peakTokens = Math.max(peakTokens, tokensInWindow);
    }
  } else {
    // Calendar buckets: "month" folds on the UTC calendar month; every other size folds on the UTC
    // day -- a day-grain approximation (a non-rolling 5h vendor window publishes no anchor to do
    // better against, and a coarser bucket can only OVER-count a peak, never hide a breach).
    const buckets = new Map();
    for (const e of events) {
      const key = w.per === "month" ? utcDay(e.at).slice(0, 7) : utcDay(e.at);
      const b = buckets.get(key) ?? { runs: 0, tokens: 0 };
      b.runs += 1;
      b.tokens += e.tokens;
      buckets.set(key, b);
    }
    for (const b of buckets.values()) {
      peakRuns = Math.max(peakRuns, b.runs);
      peakTokens = Math.max(peakTokens, b.tokens);
    }
  }
  return { per: w.per, rolling: w.rolling, unit: w.unit, limit: w.limit, peakRuns, peakTokens };
}

/**
 * One run's part in a view of a project's spend (issue #1328): `{ record, spend }`, `spend` being the contribution every fold above
 * is made of, or null for a record no fold counts (one without a time). `readableRecords` has left a newer release's out before.
 */
export function runSpendOf(record, { subscriptions, pricing }) {
  if (!record || typeof record !== "object" || recordMs(record) === null) return null;
  return { record, spend: runContribution(record, Array.isArray(subscriptions) ? subscriptions : [], pricing) };
}

/** What the fold says of a call whose model is not known: a run without a ledger and without a model, or the rows past the ledger's eight. */
const UNNAMED_MODELS = Object.freeze(["unknown", "other"]);
export const namedModel = (model) => (typeof model === "string" && model !== "" && !UNNAMED_MODELS.includes(model) ? model : null);

/**
 * Some runs' spend as one figure, `{ runs, cost, unnamed }`: how many runs, each once however many models it used, and their typed
 * cost. Without `models` that is `provenance.total` of the same runs; with some, the calls of those models alone, combined as the
 * model table combines a row. `unnamed` is how many of the runs made calls whose model nobody can say, so a figure of some models can say what it
 * leaves out. `models` may hold null, the calls of no known model, and then a run that measured nothing is one of them.
 */
export function combineRunSpend(parts, models = null) {
  const unnamed = parts.filter(({ spend }) => spend.refused !== true && (spend.rows.length === 0 || spend.rows.some((row) => namedModel(row.model) === null))).length;
  if (models === null) return { runs: parts.length, cost: combineContributions(parts.map((p) => p.spend)), unnamed };
  const wanted = parts.map(({ spend }) => ({ spend, rows: spend.rows.filter((row) => models.includes(namedModel(row.model))) }));
  const own = wanted.filter(({ spend, rows }) => rows.length > 0 || (spend.rows.length === 0 && spend.refused !== true && models.includes(null)));
  const rows = own.flatMap((w) => w.rows);
  const dark = own.filter((w) => w.rows.length === 0).map((w) => w.spend);
  const priced = rows.length === 0 ? null : combineRowCosts(rows);
  const cost = dark.length === 0 ? priced ?? combineContributions([]) : priced === null ? combineContributions(dark) : addCosts([priced, combineContributions(dark)]);
  return { runs: own.length, cost, unnamed };
}

/** The models some runs' calls were made with, each once; null among them where a run's model is not known. */
export function modelsOfSpend(parts) {
  const models = new Set();
  for (const { spend } of parts) {
    if (spend.refused === true) continue;
    if (spend.rows.length === 0) models.add(null);
    for (const row of spend.rows) models.add(namedModel(row.model));
  }
  return [...models];
}

/**
 * Typed costs of separate runs as one, by the rules a bucket is summed by (`combineContributions`): dollars and notional prices added
 * apart, a floor anywhere a floor, one class kept where every part with a class has it, and "estimated" where they differ. A plan keeps its name
 * only where all of it is one plan's. So an estimate beside an actual reads as an estimate, never as the actual.
 */
export function addCosts(costs) {
  const usd = costs.reduce((sum, c) => sum + c.usd, 0);
  const floor = costs.some((c) => c.floor === true);
  const notional = notionalSum(costs);
  const billed = costs.filter((c) => c.class !== "subscription");
  if (billed.length === 0 && costs.length > 0) return typed(usd, "subscription", { floor, ...notional });
  // An exact $0 of runs that never reached a model is no class of its own, as a refusal is none in a bucket.
  const classed = billed.filter((c) => !(c.class === "metered" && c.usd === 0 && c.floor !== true));
  const classes = [...new Set(classed.map((c) => c.class))];
  if (classes.length === 0) return typed(usd, "metered", { floor, ...notional });
  if (classes.length > 1) return typed(usd, "estimated", { floor, ...notional });
  if (classes[0] !== "plan") return typed(usd, classes[0], { floor, ...notional });
  const plans = [...new Set(classed.map((c) => c.planId))];
  return plans.length === 1 && !floor ? typed(usd, "plan", { floor, planId: plans[0], ...notional }) : typed(usd, "estimated", { floor, ...notional });
}

/** The honesty ledger beside the numbers: how much of the window was actually measured, and whether
 * any of it was priced by a different pi-ai than the one this build pins. */
function buildProvenance(runs, piAiPin) {
  let runsUnmetered = 0;
  let runsUnledgered = 0;
  let runsLedgerTruncated = 0;
  let ratesDrifted = 0;
  for (const { record } of runs) {
    // A refusal before any spend (issue #507) is neither unmetered nor unledgered: it has nothing to meter, and its $0
    // is exact. It still counts in `runsTotal`, so the insights page's "fully ledgered" reads it as fully accounted.
    if (refusedBeforeSpend(record)) continue;
    if (!record.tokens) runsUnmetered += 1;
    // An empty ledger degrades exactly like an absent one -- the flat totals are all the reader has.
    else if (!(record.usage && Array.isArray(record.usage.models) && record.usage.models.length > 0)) runsUnledgered += 1;
    // The meter caps the ledger at 8 named rows and folds the rest into `other` (usage.truncated,
    // INT-RUN-HISTORY-FILE-CONTRACT). Such a run's per-model attribution is partly anonymous, and a
    // fold that states unmetered and unledgered runs but not this one would be selectively honest.
    if ((record.usage?.truncated ?? 0) > 0) runsLedgerTruncated += 1;
    const piAi = record.usage?.piAi ?? null;
    // Drift needs BOTH versions: an unknown pin cannot accuse a record of having been priced elsewhere.
    if (piAi !== null && piAiPin !== null && piAi !== piAiPin) ratesDrifted += 1;
  }
  return {
    total: combineContributions(runs.map((r) => r.contribution)),
    runsTotal: runs.length,
    runsUnmetered,
    runsUnledgered,
    runsLedgerTruncated,
    ratesDrifted,
    piAiPin,
  };
}

/**
 * "What would this flow cost per run on model X?" -- the median per-run quad over the flow's ledgered
 * runs, re-priced at the target. MEDIAN, not mean: one 10x outlier run must not move the estimate.
 * With no ledgered run to measure from (or a target the tables cannot price), degrade to the seeded
 * band rather than emit a $0 that looks like an answer.
 */
export function whatIfFlow({ records, flow, target, pricing }) {
  // A refusal before any spend (issue #507) is no run of the flow: it would be extrapolated at the flow's per-run cost
  // and counted as an unmeasured run in `excluded` and `coverage`. A newer release's record is not read at all (issue
  // #761): its `flow` and `usage` are past the stable core, so it is counted in `newerSkipped`, never as a member.
  const { records: readable, newerSkipped } = readableRecords(records);
  const skipped = newerSkipped > 0 ? { newerSkipped } : {};
  const members = readable.filter((r) => r && typeof r === "object" && (r.flow ?? null) === flow && !refusedBeforeSpend(r));
  const ledgered = members.filter((r) => r.usage && Array.isArray(r.usage.models) && r.usage.models.length > 0);
  if (ledgered.length === 0) return { ...seededBand(members.length), ...skipped };
  const quads = ledgered.map((r) => sumQuads(r.usage.models));
  const priced = pricing.reprice(medianQuad(quads), target);
  if (priced === null || priced === undefined) return { ...seededBand(members.length), ...skipped };
  return {
    ...skipped,
    class: "estimated",
    // The per-run estimate times ALL observed runs of the flow -- the un-ledgered ones presumably cost
    // something too; `coverage`/`excluded` say how much of that extrapolation is measured.
    usd: priced.usd * members.length,
    perRun: priced.usd,
    coverage: ledgered.length / members.length,
    excluded: members.length - ledgered.length,
    ratesVersion: priced.ratesVersion,
  };
}

/**
 * The zero-knowledge estimate: no ledgered run has ever measured this flow, so the only available
 * number is requirements.md's unmeasured $0.5-$5/job band (tracked at OQ-002), times the flow's
 * observed run count -- or the bare per-run band when the flow has never run at all. `class: "seeded"`
 * is the label that keeps this band from ever being mistaken for a measurement.
 */
function seededBand(runCount) {
  const n = Math.max(1, runCount);
  return { class: "seeded", low: 0.5 * n, high: 5 * n, note: "unmeasured (OQ-002)" };
}

/** Componentwise sum of a run's ledger rows into one per-run quad (full cache split). */
function sumQuads(rows) {
  const quad = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 };
  for (const row of rows) {
    for (const key of QUAD_KEYS) quad[key] += row[key] ?? 0;
  }
  return quad;
}

/** Componentwise median across per-run quads (even counts average the two middle values). */
function medianQuad(quads) {
  const quad = {};
  for (const key of QUAD_KEYS) {
    const sorted = quads.map((q) => q[key]).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    quad[key] = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return quad;
}

/**
 * Re-price the SAME ledgered runs, never a median multiplied by an unrelated scan's run count (#749).
 * A partial ledger cannot tell the whole run's cache split, so it is excluded and counted beside the answer.
 */
export function whatIfRuns({ records, target, pricing, subscriptions = [] }) {
  let usd = 0;
  let originalUsd = 0;
  let runs = 0;
  let excluded = 0;
  let ratesVersion = null;
  // A newer release's record is not re-priced (issue #761): its usage rows may mean something else there.
  const { records: readable, newerSkipped } = readableRecords(records);
  for (const record of readable) {
    if (refusedBeforeSpend(record)) continue;
    const usage = record?.usage;
    const rows = usage?.models;
    if (!Array.isArray(rows) || rows.length === 0 || usage.truncated > 0 || rows.some((r) => QUAD_KEYS.some((key) => !Number.isSafeInteger(r?.[key] ?? 0) || (r[key] ?? 0) < 0))) {
      excluded++;
      continue;
    }
    const repriced = pricing.reprice(sumQuads(rows), target);
    const original = rows.reduce((sum, r) => sum + (Number.isFinite(r.cost) && r.cost >= 0 ? r.cost : NaN), 0);
    if (!Number.isFinite(repriced?.usd) || repriced.usd < 0 || !Number.isFinite(original)) {
      excluded++;
      continue;
    }
    usd += repriced.usd;
    originalUsd += original;
    ratesVersion = repriced.ratesVersion ?? ratesVersion;
    runs++;
  }
  const plan = coveringSubscription(target.provider, target.id, subscriptions);
  return { class: "estimated", usd, originalUsd, runs, excluded, coverage: runs + excluded > 0 ? runs / (runs + excluded) : 0, ratesVersion, planId: plan?.id ?? null, ...(newerSkipped > 0 ? { newerSkipped } : {}) };
}

/**
 * A metered-only run's cost, using the same row classification as every cost chart; mixed plan runs are excluded. A
 * run's subscription rows (issue #1008) count as the $0 they billed, so a run that called a subscription and a key is
 * measured by its billed part, which is all the job cap counted, and a run on subscriptions alone billed an exact $0.
 */
export function meteredRunMicros(record, { subscriptions = [], pricing = { getPricedModel: () => null, isZeroRated: () => false } } = {}) {
  if (fromNewerRelease(record)) return null; // a newer release's record: its cost is past the stable core (issue #761)
  if (record?.tokens?.metered !== true) return null;
  const contribution = runContribution(record, subscriptions, pricing);
  const billedRows = contribution.rows.filter((r) => r.class !== "subscription");
  if (contribution.refused || contribution.floor || contribution.rows.length === 0 || !billedRows.every((r) => r.class === "metered" || r.class === "zero-rated")) return null;
  const micros = Math.round(contribution.usd * 1_000_000);
  return Number.isSafeInteger(micros) && micros >= 0 ? micros : null;
}
