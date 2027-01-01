/**
 * The insights payload's assembly (issues #53/#54/#175/#181, moved out of `index.ts` for the operator console, #641):
 * the reads and folds behind the console's Spend pages and its map (`console/pages.mjs`), in the console, a
 * separate process that never loads pi.
 *
 * Pi-free by contract: nothing this module reaches imports `@earendil-works/pi-coding-agent` or `typebox`
 * (`insights-assembly.test.mjs` walks the import graph). That is why the pricing façade is a parameter and not an
 * import here: `@edgehero/pi-dispatch/pricing` loads `pi-ai`, which loads `typebox`. A caller hands in
 * `{ listPricedModels, getPricedModel, isZeroRated, reprice, piAiVersion }` (`index.ts` builds it from that worker
 * export), the same injectable shape `costs.mjs`'s pure folds take. The deployment's environment is a parameter too
 * (`envFn`): the extension reads it through the deployment pointer, which is its own process state.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { restoreHolders } from "./counter-restore.mjs";
import { CHANGE_MS, cheapestInUse, deliveredIn, lostCounters, paidByDay, paidChange, paidTables, spendPartOf } from "./spend-data.mjs";
import { planFieldsOf } from "./subscription-plans.mjs";
import { recordTypeMatches } from "@edgehero/pi-dispatch/trigger-identity";
import { basename } from "node:path";
import {
  readSchedulers,
  readBudget,
  readDollarWindows,
  readSettingsView,
  readModelsInUse,
  readTriggers,
  readScopedLimits,
  readScopedBudget,
  readSizeSuggestions,
  hostBudgetsOf,
  readHosts,
  readCapacity,
  readProjects,
  scanRunRecords,
  scanRunRecordsInSlices,
  readSubscriptions,
  GRAPH_LIMITS,
  cronRunStats,
  joinRunsToTriggers,
  attributeRunsToTriggers,
  observedChainEdges,
  collectGraphInputs,
  forgeRepoTargets,
  readEnvelope,
  readAllocations,
  envelopeJobCap,
} from "./read-model.mjs";
import { buildGraphModel } from "./graph-model.mjs";
import { readGraphTriggers } from "./graph-triggers.mjs";
import { INSIGHTS_SPLIT_REFUSALS } from "./spend-slices.mjs";
import { costsSinceMs, foldCosts, foldTriggerCosts, recordInProject, recordInRepo, matchesGlob, repoKeyOf, projectKeyOf } from "./costs.mjs";
import { sizeBits, outsideEdit, expectedOther, historyBehind, splitTotalMicros } from "./render.mjs";
import { escapeInterpreted } from "./panel.mjs";
import { valkeyEndpointTag } from "@edgehero/pi-dispatch/dollar-budget";
import { agentUseOf, heldMoneyOf, inProject, paidOf, recordInstant, recordSpendOf, spendChartsOf, spendSummaryOf } from "@edgehero/pi-dispatch/spend-money";
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { SUGGEST_WINDOW_DAYS } from "@edgehero/pi-dispatch/size-suggest";
import { coverageNotes, historyNotes, hostCaveats, hostFacts, noRunText, notSharedWhy } from "@edgehero/pi-dispatch/capacity-cli";
// The worker's OWN window classifier (the same one reserveBudget enforces), so the budget states the
// insights payload carries are words the page never derives and the panel and enforcement cannot drift.
import { parseHostBackends } from "@edgehero/pi-dispatch/backends";
import { DEFAULT_MODEL, DEFAULT_PROVIDER } from "@edgehero/pi-dispatch/config";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { deploymentDollarCaps } from "./dollar-windows.mjs";
import { fromNewerRelease, readableRecords } from "./newer-release.mjs";
import { inSlices } from "./in-slices.mjs";
import { windowState } from "@edgehero/pi-dispatch/budget";
import { fileCaseOfView } from "./file-case.mjs";

/** The environment a caller that names none reads: this process's own. */
export function processEnv() {
  return process.env;
}

/** Refuse an assembly without the pricing façade: a fold priced by nothing would draw every cost as unknown. */
function needPricing(pricing) {
  if (pricing === null || typeof pricing !== "object" || typeof pricing.piAiVersion !== "function") {
    throw new TypeError("the insights assembly needs the pricing façade ({ listPricedModels, getPricedModel, isZeroRated, reprice, piAiVersion })");
  }
}

// TEST-ONLY seams for the allocation reads (the insights split here, and the extension's allocation tools and commands,
// which import these two): the Valkey client factory and the clock. Production leaves both unset, so the read-model's
// real defaults (makeRedisClient, the wall clock) apply.
let allocSeams = {};
/** TEST-ONLY: inject the allocation reads' Valkey client factory, clock and key prefix; `{}` restores the defaults. */
export function _setAllocationSeamsForTests(seams) {
  allocSeams = seams ?? {};
}
export function allocRedis() {
  return { ...(allocSeams.redisFn ? { redisFn: allocSeams.redisFn } : {}), ...(allocSeams.prefix ? { prefix: allocSeams.prefix } : {}) };
}
export function allocNow() {
  return allocSeams.now ? allocSeams.now() : new Date();
}

/** Why there is no envelope to work with, in one sentence (the read's own words, escaped). */
export function envelopeProblem(r) {
  if (r.unset) return "PI_ENVELOPE_FILE is unset: there is no envelope, so delegation is off (docs/allocation.md)";
  if (r.missing) return "the envelope file (PI_ENVELOPE_FILE) does not exist";
  if (r.unreadable) return `the envelope file (PI_ENVELOPE_FILE) could not be read (${r.unreadable})`;
  return `the envelope file does not load: ${escapeInterpreted(String(r.invalid ?? "unknown"))}`;
}

/**
 * Assemble the costs fold exactly as the dashboard view does: scan the run records for the window, read
 * the declared subscriptions (a missing/invalid file degrades to none -- the fold then simply has no plans
 * to score), and fold both with the real pricing façade. An optional `flow` filters the fold's INPUT
 * records, so every aggregate -- daily, plans, provenance -- is scoped, not just one table. Returns
 * `{ fold }`, or scanRunRecords' `{ unreachable }` passed through for the caller to surface. `pricing` is the
 * façade (`needPricing`).
 *
 * A record from a NEWER pi-dispatch is left out before any scope (issue #761, `readableRecords`): its flow, target and
 * money are past the stable core, so no filter or fold here can read it. The fold says how many in `newerSkipped`
 * (present only when there were any), counted over the window the fold reads and narrowed by `project`, a core field,
 * but never by `flow` or `repo`, which are not; the `records` returned beside it hold none, so a caller's further
 * folds never meet one.
 */
export function assembleCosts(paths, window, { flow, repo, project, pricing, nowMs = Date.now(), records: given = null } = {}) {
  needPricing(pricing);
  const sinceMs = costsSinceMs(window, nowMs);
  // Issue #1361: the console hands in the fleet's records; every other caller folds this host's files.
  const scanned = given ?? scanRunRecords({ logsDir: paths.logsDir, sinceMs, nowMs });
  if (!Array.isArray(scanned)) return scanned; // { unreachable }
  const { records } = readableRecords(scanned);
  const subs = readSubscriptions({ subscriptionsPath: paths.subscriptionsPath });
  const byProject = typeof project === "string" && project !== "";
  // A flow or repo filter cannot be judged on a newer record, so under one the count stays the window's (the
  // project's, when one is given), as `dispatch_costs` describes it.
  const newerSkipped = newerInScope(scanned, { nowMs, project: byProject ? project : null });
  const flowScoped = typeof flow === "string" && flow !== "" ? records.filter((r) => (r?.flow ?? null) === flow) : records;
  // The repo filter applies at the same records level as the flow one, so EVERY fold arm scopes --
  // one table filtered against unscoped siblings would misread as attribution. `recordInRepo` (issue #498): a bare
  // "acme/web" selects that repo on every forge, a qualified "github:acme/web" (the byRepo rollup's key) one forge.
  const repoScoped = typeof repo === "string" && repo !== "" ? flowScoped.filter((r) => recordInRepo(r, repo)) : flowScoped;
  // Issue #499 part C: the project filter at the same records level, by the id each record carries (never re-derived).
  const projectScoped = byProject ? repoScoped.filter((r) => recordInProject(r, project)) : repoScoped;
  const scoped = projectScoped.filter((r) => recordInstant(r) <= nowMs);
  // The trigger join over the SCOPED records (a flow-filtered fold attributes only what it folds),
  // the same file-read-plus-pure-fold path the dashboard seam takes.
  const triggersView = readTriggers({ triggersPath: paths.triggersPath });
  // No join for a file nobody could read, nor for one that was read and is refused (issue #988): `byTrigger` then reads as
  // not computed, where an empty list of triggers would file every forge run under no trigger, and a page would report
  // that as what the runs were. `triggersFile` on the fold says which case, for the page's word.
  const triggersCase = fileCaseOfView(triggersView, "triggers");
  const triggerJoin = triggersCase === "unreadable" || triggersCase === "refused" ? null : attributeRunsToTriggers({ records: scoped, triggers: Array.isArray(triggersView?.triggers) ? triggersView.triggers : [] });
  const fold = foldCosts({
    records: scoped,
    subscriptions: Array.isArray(subs?.subscriptions) ? subs.subscriptions : [],
    pricing,
    nowMs,
    piAiPin: pricing.piAiVersion(),
    sinceMs, // the same instant the scan cut at -- proration denominates on the requested window
    triggerJoin,
  });
  if (newerSkipped > 0) fold.newerSkipped = newerSkipped;
  if (triggerJoin === null) fold.triggersFile = triggersCase;
  return { fold, records: scoped, triggerJoin };
}

/** How long one read of every project's spend stands, for every view, tab and reader of the console. */
export const PROJECT_SPEND_KEEP_MS = 15_000;

/**
 * What the projects' own views of their spend are folded from (issue #1328), as `read(project)`: `{ parts, newer }`, `parts` the project's runs of the
 * last 30 days each with what it was paid (`spendPartOf`, the Spend page's own rule), `newer` how many a newer pi-dispatch wrote, or the scan's `{ unreachable }`.
 *
 * ONE SCAN FOR THEM ALL. The records are one folder whatever the project, so the folder is walked once and split by project, kept
 * `PROJECT_SPEND_KEEP_MS` and shared while it runs: eight tabs on eight projects cost what one does. The walk and the split give the event loop back
 * as they go (`inSlices`). A read that failed is not kept. The records are chosen as `assembleCosts` chooses them, and a test holds the two equal.
 */
export function makeProjectSpendReader({ paths, pricing, now = () => Date.now(), scanFn = scanRunRecordsInSlices }) {
  let held = null;
  function* split(scanned, subscriptions, nowMs) {
    const projects = new Map();
    for (const record of scanned) {
      yield;
      const id = projectKeyOf(record);
      if (id === null || !(recordInstant(record) <= nowMs)) continue;
      if (!projects.has(id)) projects.set(id, { parts: [], newer: 0 });
      const own = projects.get(id);
      if (fromNewerRelease(record)) { own.newer += 1; continue; }
      own.parts.push(spendPartOf(record, { subscriptions, pricing }));
    }
    return projects;
  }
  const readAll = async (nowMs) => {
    needPricing(pricing);
    const scanned = await scanFn({ logsDir: paths.logsDir, sinceMs: costsSinceMs("30d", nowMs), nowMs });
    if (!Array.isArray(scanned)) return scanned;
    const subs = readSubscriptions({ subscriptionsPath: paths.subscriptionsPath });
    return inSlices(split(scanned, Array.isArray(subs?.subscriptions) ? subs.subscriptions : [], nowMs));
  };
  const none = Object.freeze({ parts: Object.freeze([]), newer: 0 });
  return async (project) => {
    const at = now();
    if (held === null || at < held.at || at >= held.at + PROJECT_SPEND_KEEP_MS) {
      const entry = { at, promise: readAll(at) };
      held = entry;
      const drop = () => { if (held === entry) held = null; };
      entry.promise.then((got) => { if (!(got instanceof Map)) drop(); }, drop);
    }
    const got = await held.promise;
    return got instanceof Map ? got.get(project) ?? none : got;
  };
}

/**
 * Assemble the trigger/flow graph model for the insights payload: a FRESH triggers read
 * every call (the file live-reloads, OQ-008 -- a cached topology is a stale topology), the resident
 * schedulers, one bounded record scan for the window, the folder/injected enumerations through
 * `collectGraphInputs`, and the pure fold. All I/O lives in the read-model; this function only
 * aggregates its outputs into buildGraphModel's input shape. `pricing` is the façade (`needPricing`).
 */
export async function assembleGraph(paths, { pricing, project, fullPaths = false, nowMs = Date.now(), readSchedulersFn = readSchedulers, timeoutMs, recordsUnreadFn = null, scanFn = scanRunRecords } = {}) {
  needPricing(pricing);
  const triggers = readGraphTriggers({ triggersPath: paths.triggersPath, fullPaths });
  if (triggers.missing || triggers.invalid) return buildGraphModel({ triggers, nowMs });
  const triggerList = Array.isArray(triggers?.triggers) ? triggers.triggers : [];
  // `timeoutMs` (issue #1073): the schedulers' bound where a caller names one (a page's, from its deadline).
  const schedulers = await readSchedulersFn({ url: paths.valkeyUrl, readOnly: true, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  const records = scanFn({ logsDir: paths.logsDir, sinceMs: nowMs - GRAPH_LIMITS.windowDays * 24 * 60 * 60 * 1000, nowMs });
  // Issue #1359: the map's runs and money are these records alone now, so a scan that did not read them is a part of the
  // view not read (`partsUnread`), as the Spend fold's was for the same records.
  if (!Array.isArray(records)) recordsUnreadFn?.();
  // A newer release's record is left out of every count below (issue #761): its trigger, chain and target are past the
  // stable core.
  const recs = Array.isArray(records) ? readableRecords(records).records.filter((r) => !project || recordInProject(r, project)) : [];
  // Spend badges (issue #175): the dashboard seam's twin -- one subscriptions read, two pure folds.
  const subsView = readSubscriptions({ subscriptionsPath: paths.subscriptionsPath });
  const triggerJoin = attributeRunsToTriggers({ records: recs, triggers: triggerList });
  return buildGraphModel({
    triggers,
    schedulers: Array.isArray(schedulers) ? schedulers : [],
    ...collectGraphInputs({ triggers: triggerList, globalPiDir: paths.globalPiDir }),
    cronStats: cronRunStats({ records: recs, schedulerIds: triggerList.filter((t) => t.type === "cron" && typeof t.id === "string").map((t) => t.id) }),
    runJoin: joinRunsToTriggers({ records: recs, triggers: triggerList, triggerCount: triggers?.count, triggerTypes: Object.fromEntries(triggerList.map((t) => [t.index, t.type])) }),
    chainEdges: observedChainEdges({ records: recs }),
    forgeRepos: forgeRepoTargets({ records: recs }),
    caps: { chainDepthMax: paths.chainDepthMax, chainMaxPerJob: paths.chainMaxPerJob, windowDays: GRAPH_LIMITS.windowDays },
    nowMs,
    triggerCosts: foldTriggerCosts({ records: recs, subscriptions: Array.isArray(subsView?.subscriptions) ? subsView.subscriptions : [], pricing, triggerJoin }),
  });
}

/** A positive integer or null -- the shape every overlay cap takes on its way into the payload. */
function posIntOrNull(v) {
  return Number.isInteger(v) && v > 0 ? v : null;
}

/**
 * The budget slice of the insights payload (issue #181): reserved-vs-cap FACTS for the three job-slot
 * windows and the daily token counter, with the per-window state computed HERE by the worker's own
 * `windowState` (tokens have no soft hold: equality with their cap is already over). States ride
 * the payload as WORDS the page never derives: the artifact builder cannot load the worker
 * (its import allowlist is the two pure siblings), and duplicating threshold arithmetic behind a
 * parity test would put policy in two places. Caps come from the settings overlay ALONE -- a cap the
 * overlay does not set is null unless the console passes its deployment environment; then the worker
 * precedence applies. The static export keeps its former overlay-only contract.
 * `readBudget` is GET-only (CONST-BUDGET-BEFORE-TOKENS: observing the budget spends nothing). Exported with a Valkey
 * client seam (`redisFn`) for its tests, as `assembleAllocationView` is.
 */
export async function assembleBudgetView(paths, { redisFn, env, nowMs = Date.now(), timeoutMs } = {}) {
  // Its three Valkey reads are made together (issue #1073): the job-slot counters, the scoped rows' and the dollar
  // windows' need nothing of each other, and one after another a Valkey that does not answer cost three bounds.
  // `timeoutMs` is each read's bound where a caller names one (a page's, from its deadline), their own otherwise.
  const bound = timeoutMs === undefined ? {} : { timeoutMs };
  const limitsView = readScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath });
  const limits = Array.isArray(limitsView?.limits) ? limitsView.limits : [];
  const [raw, scopedCounters, dollars] = await Promise.all([
    readBudget({ url: paths.valkeyUrl, redisFn, now: new Date(nowMs), ...bound }),
    limits.length > 0 ? readScopedBudget({ url: paths.valkeyUrl, limits, redisFn, now: new Date(nowMs), ...bound }) : { rows: [] },
    env ? readDollarWindows({ paths, env, now: new Date(nowMs), redisFn, ...bound }) : null,
  ]);
  const view = readSettingsView({ settingsFile: paths.settingsFile });
  const overlay = view && !view.invalid && view.overlay ? { ...view.overlay } : {};
  if (env) {
    const keys = { dailyCap: "PI_DAILY_CAP", weeklyCap: "PI_WEEKLY_CAP", monthlyCap: "PI_MONTHLY_CAP", dailyTokenCap: "PI_DAILY_TOKEN_CAP", maxTokens: "PI_MAX_TOKENS", softHoldPct: "PI_SOFT_HOLD_PCT" };
    for (const [key, variable] of Object.entries(keys)) if (overlay[key] === undefined && /^\d+$/.test(env[variable] ?? "")) overlay[key] = Number(env[variable]);
  }
  const pct = Number.isInteger(overlay.softHoldPct) ? overlay.softHoldPct : null;
  const unreachable = raw?.unreachable ? String(raw.unreachable) : null;
  const slotWindow = (key, capKey) => {
    const cap = posIntOrNull(overlay[capKey]);
    const reserved = unreachable === null ? Number(raw[key] ?? 0) : null;
    const state = cap !== null && reserved !== null ? windowState(reserved, cap, pct) : "ok";
    return { reserved, cap, state };
  };
  const tokensSpent = unreachable === null ? Number(raw.tokensToday ?? 0) : null;
  const tokenCap = posIntOrNull(overlay.dailyTokenCap);
  const tokenState =
    tokenCap !== null && tokensSpent !== null
      ? tokensSpent >= tokenCap
        ? "over"
        : "ok"
      : "ok";
  // The scoped rows (issue #242): the configured limits joined to their live counters, states computed
  // ASSEMBLER-side with the worker's own windowState so they ride the payload as words (the insights
  // page's import allowlist forbids the worker import). Concurrency is CONFIG-only here -- per-scope
  // in-flight is worker-process state no redis read can see, and the panel never invents a number.
  const scoped = limits.map((l, i) => {
    const used = scopedCounters?.rows?.[i] ?? null;
    const win = (cap, key) => {
      if (cap === null) return null;
      const u = used && Number.isFinite(used[key]) ? used[key] : null;
      return { used: u, cap, state: u !== null ? windowState(u, cap, null) : "ok" };
    };
    // The row's dollar windows (issue #507), from the `usdMicros` the same read already returned: a `model:` row, or a
    // `project:` row with only `weekUsd`, has no job-count window, and the page drew its scope with no number beside
    // it. Integer micro-dollars both ways (the cap through the worker's own parser), so the page formats them exactly.
    const usdWin = (field, key) => {
      let cap = null;
      try {
        cap = typeof l[field] === "string" ? parseUsdMicros(l[field], field) : null;
      } catch {
        cap = null; // the shared parser already refused such a file; a hand-built row is skipped, never guessed
      }
      if (cap === null) return null;
      const u = used?.usdMicros?.[key];
      return { usedMicros: Number.isSafeInteger(u) && u >= 0 ? u : null, capMicros: cap };
    };
    return {
      scope: l.scope,
      day: win(l.day, "day"),
      week: win(l.week, "week"),
      month: win(l.month, "month"),
      concurrent: l.concurrent,
      usd: { day: usdWin("dayUsd", "day"), week: usdWin("weekUsd", "week"), month: usdWin("monthUsd", "month") },
      // A project row's size (issue #596) in the words the panel and `/dispatch budget` use (`sizeBits`): a size-only
      // row has no window, and the page drew its scope with nothing beside it.
      size: sizeBits(l),
    };
  });
  return {
    unreachable,
    // The scoped rows' counters not read (issue #1073): each row's `used` is then null, which the page draws as unknown;
    // this says it for a caller that keeps the view, which must not keep a read that failed for a good one's window.
    ...(scopedCounters?.unreachable ? { scopedUnreachable: String(scopedCounters.unreachable) } : {}),
    ...(env ? { dollars, settingsInvalid: Boolean(view?.invalid), ...(view?.invalid ? { settingsCase: fileCaseOfView(view) } : {}), settings: overlay } : {}),
    softHoldPct: pct,
    day: slotWindow("day", "dailyCap"),
    week: slotWindow("week", "weeklyCap"),
    month: slotWindow("month", "monthlyCap"),
    tokens: { spent: tokensSpent, cap: tokenCap, state: tokenState, maxTokens: posIntOrNull(overlay.maxTokens) },
    scoped,
    scopedInvalid: limitsView?.invalid ? String(limitsView.invalid) : null,
  };
}

/**
 * The run-record refusals that belong to the split (issue #507): the page's own list, so the assembler counts exactly
 * the reasons the page draws. `spend-slices.test.mjs` holds it to the worker's constants.
 */
const SPLIT_REFUSALS = INSIGHTS_SPLIT_REFUSALS;

/**
 * The split's counts over the SPEND window (issue #507), from the records the assembler already scanned: governed
 * jobs refused for a reason of the split, by `record.reason`, and what each portfolio run's plan came to, by
 * `record.plan.reason` (an applied plan has none, so it counts as `applied`). Null when the scan could not be read:
 * the page then says "not counted", because a 0 would claim a count nobody made.
 */
export function splitCounts(records) {
  if (!Array.isArray(records)) return null;
  const refusals = Object.fromEntries(SPLIT_REFUSALS.map((r) => [r, 0]));
  const plans = {};
  // A newer release's record is not counted (issue #761): its `reason` is core, its `plan` is not, and half a record is
  // a count nobody made. `newerSkipped` says how many, only when there were any.
  const { records: readable, newerSkipped } = readableRecords(records);
  for (const r of readable) {
    if (typeof r?.reason === "string" && SPLIT_REFUSALS.includes(r.reason)) refusals[r.reason] += 1;
    const p = r?.plan;
    if (p !== null && typeof p === "object" && typeof p.outcome === "string") {
      const key = typeof p.reason === "string" && p.reason !== "" ? p.reason : p.outcome;
      plans[key] = (plans[key] ?? 0) + 1;
    }
  }
  return { refusals, plans, ...(newerSkipped > 0 ? { newerSkipped } : {}) };
}

/**
 * The copy of the last portfolio snapshot's two blocks (issue #1318, `alloc:snapshot`) as the split slice carries it: null
 * for none, `{ newer: true }` or `{ corrupt: true }` as the reader said, else when it was made, by which trigger, and each
 * project's blocks; the trigger and the job only in the console's view, as the applied state's are.
 */
function snapshotEvidence(read, consoleView) {
  if (read === null || read === undefined) return null;
  if (read.newer || read.corrupt) return read.newer ? { newer: true } : { corrupt: true };
  return { at: read.at, ...(consoleView ? { triggerId: read.triggerId, jobId: read.jobId } : {}), projects: read.projects };
}

/** How many rows of `alloc:log` the split slice reads and shows: what `historyBehind` is told was asked for. */
const SPLIT_HISTORY_ROWS = 20;

/**
 * The budget split slice of the insights payload (issue #507): the envelope, the applied split and its spend, and the
 * newest `alloc:log` outcomes, through the same `readAllocations` the panel's `b` view and `/dispatch priorities` use,
 * read WITHOUT reasons (a plan's reasons are agent text, and the panel's view is the one place they are drawn). Valkey
 * is read only when an envelope is set. Each row is cut to its enum fields here, so no host name and no reason text
 * reaches a file meant to be shared. A problem text has the envelope path cut to its basename for the same reason,
 * unless an operator asked for `?paths=full`, the page's one opt-in for host paths. The cut is made on the parser's RAW
 * text, before `envelopeProblem` escapes it: a path holding a character the escape rewrites would no longer match.
 * `outsideEdit` is the panel's notice, by its rule, over the same 20 rows. `expectedOther` and `historyBehind` (issue
 * #987) are what a budget write whose answer was lost leaves to be seen, each by its rule in render.mjs: the expected
 * key naming an envelope that is not this host's, and an applied split with no row among those 20 (the history read
 * with the clock the spend is read at). Exported for its tests, as `splitCounts` is: the rest of the insights assembly
 * dials the real queue. `envFn` is the deployment's environment (`processEnv`).
 * `timeoutMs` (issue #988) is the Valkey read's bound where a caller names one, `readAllocations`' own otherwise.
 * `askStored` (issue #1361) is Budget split's alone: without an envelope that loads, `stored` says whether Valkey still holds a split
 * (true, false, or null where it did not answer), which the page removes and must never call none.
 */
export async function assembleAllocationView(paths, counts, { fullPaths = false, envFn = processEnv, consoleView = false, role = "viewer", nowMs, timeoutMs, askStored = false } = {}) {
  const bound = timeoutMs === undefined ? {} : { timeoutMs };
  const storedWithout = async () => {
    if (!askStored) return {};
    const got = await readAllocations({ url: paths.valkeyUrl, limit: 1, ...bound, ...allocRedis() });
    return { stored: got?.unreachable ? null : splitStored(got) };
  };
  if (!paths.envelopeFile) return { unset: true, ...(await storedWithout()) };
  const read = readEnvelope({ envelopeFile: paths.envelopeFile, projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, maxCostMicros: envelopeJobCap({ settingsFile: paths.settingsFile, env: envFn() }) });
  if (!read.envelope) {
    const file = String(paths.envelopeFile);
    const invalid = read.invalid !== undefined && !fullPaths ? String(read.invalid).split(file).join(basename(file)) : read.invalid;
    // `envelopeCase` (issue #988): which case the file is in, for a page that says it in one word (`file-case.mjs`).
    return { problem: envelopeProblem({ ...read, invalid }), envelopeCase: read.missing ? "absent" : read.unreadable ? "unreadable" : "refused", ...(await storedWithout()) };
  }
  const e = read.envelope;
  const head = { window: e.window, totalMicros: e.totalMicros, floors: { ...e.floors }, delegation: e.delegation?.enabled === true, ...(consoleView ? { envelope: e, digest: read.digest, file: fullPaths && role === "operator" ? paths.envelopeFile : basename(paths.envelopeFile) } : {}) };
  const at = nowMs === undefined ? allocNow() : new Date(nowMs);
  const alloc = await readAllocations({ url: paths.valkeyUrl, envelope: e, projects: read.projects, now: at, withReasons: consoleView && role === "operator", limit: SPLIT_HISTORY_ROWS, ...bound, ...allocRedis() });
  if (alloc?.unreachable) return { ...head, unreachable: String(alloc.unreachable) };
  const st = alloc.state ?? null;
  return {
    ...head,
    // The split's own total beside the split (issue #507, `splitTotalMicros`); the file's rides beside it for the
    // mismatch line, which says this host's file holds another total.
    totalMicros: splitTotalMicros(st, e.totalMicros),
    fileTotalMicros: e.totalMicros,
    stateProblem: alloc.stateProblem ?? null,
    stored: splitStored(alloc),
    state: st && { ...(consoleView ? { weights: { ...(st.weights ?? {}) }, jobId: st.jobId ?? null, triggerId: st.triggerId ?? null, ...(role === "operator" ? { reasons: { ...(st.reasons ?? {}) } } : {}) } : {}), planId: st.planId ?? null, writer: st.writer ?? null, appliedAt: st.appliedAt ?? null, validUntil: st.validUntil ?? null, clamped: st.clamped === true, allocations: { ...(st.allocations ?? {}) }, unallocated: st.unallocated ?? null },
    mismatch: st !== null && st.envelopeDigest !== read.digest,
    outsideEdit: outsideEdit(alloc.log, st?.envelopeDigest),
    expectedOther: expectedOther({ expected: alloc.expected, fileDigest: read.digest, splitDigest: st?.envelopeDigest }),
    historyBehind: historyBehind(st, alloc.log, { limit: SPLIT_HISTORY_ROWS, nowMs: at.getTime() }),
    spend: {
      deployment: alloc.spend?.deployment?.micros ?? null,
      projects: Object.fromEntries(Object.entries(alloc.spend?.projects ?? {}).map(([id, v]) => [id, v?.micros ?? null])),
    },
    log: (Array.isArray(alloc.log) ? alloc.log : []).slice(0, SPLIT_HISTORY_ROWS).map((h) => ({ at: h.at, writer: h.writer, outcome: h.outcome, reason: h.reason ?? null, planId: h.planId ?? null, ...(consoleView ? { host: h.host ?? null, weights: h.weights ?? null, jobId: h.jobId ?? null, triggerId: h.triggerId ?? null } : {}) })),
    // Issue #1318: what the last portfolio snapshot gave per project, counts and why words only; its trigger and job for the page.
    snapshot: snapshotEvidence(alloc.snapshot, consoleView),
    counts,
  };
}

/** Whether Valkey holds a split, one this console cannot read and the expected envelope's own key too: what `removeRawSplit` takes away. */
const splitStored = (alloc) => alloc?.state != null || alloc?.stateProblem != null || alloc?.expected != null;

/**
 * The insights page's job sizes (issue #596, phase 3): each live host's budget and what its jobs hold now (the registry
 * rows), and per project its size, the peaks its suggestion reads (oldest first) and the suggestion, each raise capped
 * by the hosts' budgets judged per host. The page draws peak against size over the window; ids, integers and fixed
 * words only. `hosts` is `{ unreachable }` when the registry could not be read, and a raise then offers no call.
 * `envFn` is the deployment's environment (`processEnv`).
 */
export async function assembleSizingView(paths, nowMs, { readHostsFn = readHosts, envFn = processEnv } = {}) {
  const read = await readHostsFn({ url: paths.valkeyUrl, prune: false });
  const rows = Array.isArray(read?.hosts) ? read.hosts : [];
  // A registry read in part (issue #1062): the rows that answered are drawn, `readInPart` says how many did not, and a
  // raise offers no call, as over an unread registry, since the host it would fit on may be one not read.
  const part = !read?.unreachable && typeof read?.incomplete === "string" && read.incomplete !== "" ? read.incomplete : null;
  const hosts = read?.unreachable ? { unreachable: String(read.unreachable) } : { rows: rows.map((h) => ({ name: h?.name, budgetMemMiB: h?.budgetMemMiB, budgetCpuCenti: h?.budgetCpuCenti, usedMemMiB: h?.usedMemMiB, usedCpuCenti: h?.usedCpuCenti })), ...(part ? { readInPart: part } : {}) };
  const sizing = projectSizing(paths, { hostBudgets: read?.unreachable || part ? null : hostBudgetsOf(rows), nowMs, withSeries: true, envFn });
  return { hosts, ...sizing, windowDays: SUGGEST_WINDOW_DAYS };
}

/**
 * The bucket each insights window splits its capacity chart into (issue #599, phase 4): an hour over 7 days (168 bars),
 * six hours over 30 days or the month so far (at most 124). Finer than `CAPACITY_WINDOWS`' own (the CLI prints no
 * chart), coarse enough that a bar stays wider than a few pixels on the page. The headline numbers do not depend on it.
 */
export const INSIGHTS_CAPACITY_BUCKET_MS = Object.freeze({ "24h": 60 * 60 * 1000, "7d": 60 * 60 * 1000, "30d": 6 * 60 * 60 * 1000, "90d": 24 * 60 * 60 * 1000, mtd: 6 * 60 * 60 * 1000 });

/**
 * One capacity report as the insights page draws it (issue #599, phase 4, REQ-CAPACITY-INSIGHTS): every sentence and
 * headline number in the CLI's own words (capacity-cli `hostFacts`, `hostCaveats`, `historyNotes`, `notSharedWhy`,
 * `coverageLines`), so the page cannot say a number or a caveat differently from `pi-dispatch capacity`; the buckets
 * as the report has them, for the chart. The page only lays this out. Exported for its tests.
 */
export function capacityViewOf(report, { consoleDetails = false } = {}) {
  const cov = report.coverage ?? {};
  const hosts = (Array.isArray(report.hosts) ? report.hosts : []).map((h) => {
    const base = {
      name: h.name,
      fromMs: h.coverage?.fromMs ?? null,
      truncated: h.coverage?.truncated === true,
      slots: h.capacity?.slots ?? null,
      buckets: (Array.isArray(h.buckets) ? h.buckets : []).map((b) => ({ fromMs: b.fromMs, coveredMs: b.coveredMs, busyMs: b.busyMs, fullMs: b.fullMs, peak: b.peak, avgMilli: b.avgMilli })),
    };
    if (!h.shared) return { ...base, notShared: notSharedWhy(h, cov) };
    if (!(h.coveredMs > 0)) return { ...base, empty: true };
    const f = hostFacts(h);
    const caveats = [...(f.basis ? [`slots: ${f.basis}`] : []), ...hostCaveats(h.coverage)];
    // The hours by project as numbers too, for the console's bars (issue #1715); the static export keeps the words alone.
    const projectMs = consoleDetails ? { projectMs: [...h.projects.map((p) => ({ project: p.project ?? null, runMs: p.runMs })), ...(h.projects.length > 0 && h.otherProjects ? [{ others: h.otherProjects.count, runMs: h.otherProjects.runMs }] : [])] } : {};
    // Issue #1716: what its jobs kept and used on average, as numbers beside the words, each of what it is a share of, or null where that is not known.
    const of = (perMille, whole) => (Number.isSafeInteger(perMille) && Number.isSafeInteger(whole) && whole > 0 ? { value: Math.round((perMille * whole) / 1000), of: whole } : null);
    const cap = h.capacity ?? {}, cores = Number.isFinite(cap.cpus) ? Math.round(cap.cpus * 100) : null;
    const kept = consoleDetails ? { kept: { cpuCenti: of(h.promisedCpuPerMille, Number.isSafeInteger(cap.cpuCenti) && cap.cpuCenti > 0 ? cap.cpuCenti : cores), usedCpuCenti: of(h.usedCpuPerMille, cores), memMiB: of(h.promisedMemPerMille, cap.memMiB) } } : {};
    return { ...base, facts: { ...f, projects: [...f.projects] }, ...projectMs, ...kept, caveats, notes: historyNotes(h).join("; ") };
  });
  // The coverage clauses one by one (the CLI joins them into one line), so a long list of hosts whose history is not here
  // can never push out what follows it: the records no host holds, the jobs running now, why a source was not read.
  const coverage = coverageNotes({ ...cov, historyNotShared: Array.isArray(cov.historyNotShared) ? cov.historyNotShared : [] }, { namesShown: INSIGHTS_CAPACITY_NAMES_SHOWN });
  // The static export keeps the historical words-only coverage shape. The console needs explicit zero counts too:
  // coverageNotes intentionally omits most zero clauses, which cannot tell a card "0 retried" from "not read".
  const coverageCounts = consoleDetails ? Object.fromEntries(["used", "refusedBeforeSlot", "retried", "withoutSize", "withoutResources", "live", "liveNotCounted", "liveUnreadable", "running", "unreadable", "withoutHost", "earlier", "earlierDropped", "orphans", "legacyOccupied", "legacyRefused", "stalledRepick", "capacityOutOfRange", "cpuClamped"].map((key) => [key, Number.isSafeInteger(cov[key]) && cov[key] >= 0 ? cov[key] : null])) : null;
  return { ...(report.fleet ? { fleet: report.fleet } : {}), ...(consoleDetails ? { coverageCounts: { source: ["mirror", "mirror+local", "local", "records"].includes(cov.source) ? cov.source : null, ...coverageCounts }, hostCount: hosts.length } : {}), window: { ...report.window }, truncated: cov.truncated === true, coverage, hosts, noRun: noRunText(cov, "in this window") };
}

/** How many names the page's coverage lists of the hosts whose history is not here, before "and N more". */
export const INSIGHTS_CAPACITY_NAMES_SHOWN = 5;

/**
 * The insights page's capacity slice (issue #599, phase 4): the report `pi-dispatch capacity` and `dispatch_capacity`
 * compute (`readCapacity`, read-only), over the page's own window (`mtd` from the start of the month, as the spend
 * is) and the page's instant, cut to `capacityViewOf`. `{ unreachable }` when it could not be read; nothing here is
 * ever drawn as idle for that. `env` is the deployment's environment, `envFn()` when not given (`processEnv`).
 */
export async function assembleCapacityView(paths, window, nowMs, { readCapacityFn = readCapacity, envFn = processEnv, env = envFn(), consoleDetails = false, sources = false, timeoutMs } = {}) {
  const bucketMs = INSIGHTS_CAPACITY_BUCKET_MS[window] ?? INSIGHTS_CAPACITY_BUCKET_MS["30d"];
  // The month's very first millisecond: a window of no time, which has nothing to read and is not a failure to read.
  const sinceMs = costsSinceMs(window, nowMs);
  if (sinceMs >= nowMs) return { noTime: true, fromMs: sinceMs };
  try {
    // `timeoutMs` (issue #1073): the report's Valkey bound where a caller names one (a page's, from its deadline).
    const res = await readCapacityFn({ url: paths.valkeyUrl, env, window, now: () => nowMs, span: { sinceMs: (n) => costsSinceMs(window, n), bucketMs }, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
    if (!res?.report) return { unreachable: String(res?.error ?? "no report") };
    // Inside the try: a report this cannot word (a host without its capacity, a coverage that is not an object) is this
    // section's own degraded state, never a failure of the whole page.
    // `sources` (issue #962): whether the registry and the mirror both answered, for a caller that reads the absence
    // of a host from this report. True only on the reader's own word; a reader that does not say is not taken as read.
    return { ...capacityViewOf(res.report, { consoleDetails }), ...(sources ? { sourcesRead: Array.isArray(res.unread) && res.unread.length === 0 } : {}) };
  } catch (err) {
    return { unreachable: `the capacity report could not be read (${err?.message ?? err})` };
  }
}

/**
 * One host's seven days for its page (issue #962): the capacity view cut to that host, with `sourcesRead`. A host the
 * report does not name leaves `hosts` empty, which says the host has no history only where `sourcesRead` is true: in an
 * outage the report is built from this host's files alone and names no other host either.
 */
export async function assembleHostCapacity(paths, host, nowMs, options = {}) {
  const capacity = await assembleCapacityView(paths, "7d", nowMs, { ...options, sources: true, consoleDetails: true });
  return { ...capacity, hosts: (capacity?.hosts ?? []).filter((row) => row.name === host) };
}

/**
 * Assemble the unified insights payload: the graph model and the cost fold the two existing
 * assemblers already build, plus the per-trigger spend map keyed by graph node id. The spend map is
 * derived from the SPEND window's records (the operator's question), not the graph's fixed record
 * window -- the artifact states both windows, and a badge whose window differed from the table
 * beside it would be the quiet inconsistency this surface exists to kill.
 * The whole payload the console's spend screen draws, for `window` (a `COSTS_WINDOWS` word) at the instant `nowMs`.
 * `pricing` is the façade (`needPricing`), `fullPaths` the page's opt-in for host paths (the split's problem text),
 * `envFn` the deployment's environment (`processEnv`).
 */
export async function assembleInsights(paths, window, { pricing, fullPaths = false, nowMs = Date.now(), envFn = processEnv } = {}) {
  needPricing(pricing);
  const graph = await assembleGraph(paths, { pricing });
  const costs = assembleCosts(paths, window, { pricing });
  // The budget slice rides BOTH return shapes: the caps are the operator's one real lever on cost,
  // and the lever does not depend on the spend scan being readable.
  const budget = await assembleBudgetView(paths);
  if (costs?.unreachable) {
    // The split too, for the budget's reason; its counts are the records', so here they were not made.
    const allocation = await assembleAllocationView(paths, null, { fullPaths, envFn });
    const sizing = await assembleSizingView(paths, nowMs, { envFn });
    const capacity = await assembleCapacityView(paths, window, nowMs, { envFn });
    return { graph, fold: null, costsUnreachable: String(costs.unreachable), window, costByTrigger: null, budget, allocation, sizing, capacity };
  }
  const fold = costs?.fold ?? null;
  // Re-fold the spend map at the requested window so badge and table agree. assembleCosts already
  // scanned; scanning again here costs one directory pass and keeps the two assemblers untouched.
  const sinceMs = costsSinceMs(window, nowMs);
  const scanned = scanRunRecords({ logsDir: paths.logsDir, sinceMs, nowMs });
  // Without a newer release's records (issue #761), as the fold reads them; `fold.newerSkipped` already says how many.
  const records = Array.isArray(scanned) ? readableRecords(scanned).records : scanned;
  let costByTrigger = null;
  if (Array.isArray(records)) {
    const triggersView = readTriggers({ triggersPath: paths.triggersPath });
    const subsView = readSubscriptions({ subscriptionsPath: paths.subscriptionsPath });
    if (!triggersView?.unreadable) {
      const triggerJoin = attributeRunsToTriggers({ records, triggers: Array.isArray(triggersView?.triggers) ? triggersView.triggers : [] });
      costByTrigger = foldTriggerCosts({ records, subscriptions: Array.isArray(subsView?.subscriptions) ? subsView.subscriptions : [], pricing, triggerJoin });
    }
  }
  // Issue #499 part C: the projects' ids and display names for the by-project list. The page escapes and isolates a
  // name; members are not carried, the page shows spend by id.
  const pv = readProjects({ projectsPath: paths.projectsFile });
  const projects = Array.isArray(pv?.projects) ? pv.projects.map((x) => ({ id: x.id, name: x.name })) : [];
  const allocation = await assembleAllocationView(paths, splitCounts(records), { fullPaths, envFn });
  const sizing = await assembleSizingView(paths, nowMs, { envFn });
  const capacity = await assembleCapacityView(paths, window, nowMs, { envFn });
  return { graph, fold, costsUnreachable: null, window, costByTrigger, budget, projects, allocation, sizing, capacity };
}

/**
 * The projects' size suggestions (issue #596, phase 3, DES-SIZE-SUGGESTIONS) for the PROJECTS view, the edit preview and
 * the insights page: the worker's own `suggestSize` over this host's run records, read once for every project, each
 * raise capped by the live hosts' budgets judged per host (`hostBudgets`, `hostBudgetsOf`; null where no budget was read,
 * and a raise then offers no call). `projectIds` defaults to every project in the projects file. `{ projects, hosts,
 * skipped, newerSkipped? }` (`hosts` how many budgets were judged against, null for none read; `newerSkipped` how many
 * of the window's records a newer pi-dispatch wrote, which no suggestion reads, present only when there were any, issue
 * #761), or `{ unreachable }` when the records or the scoped-limits file cannot be read: a size resolved without the
 * file would be the default, which is not the project's. `envFn` is the deployment's environment (`processEnv`).
 */
export function projectSizing(paths, { hostBudgets = null, projectIds = null, nowMs, withSeries = false, envFn = processEnv }) {
  const sl = readScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath });
  if (sl?.invalid) return { unreachable: "the scoped-limits file does not load" };
  const limits = Array.isArray(sl?.limits) ? sl.limits : [];
  const pv = readProjects({ projectsPath: paths.projectsFile });
  const ids = projectIds ?? (Array.isArray(pv?.projects) ? pv.projects.map((p) => p.id) : []);
  const res = readSizeSuggestions({ logsDir: paths.logsDir, projectIds: ids, limits, env: envFn(), hostBudgets, nowMs, withSeries, triggersPath: paths.triggersPath, projects: pv?.projects ?? [] });
  if (res.unreachable) return { unreachable: String(res.unreachable) };
  return { projects: res.projects, hostBudgetCount: Array.isArray(hostBudgets) ? hostBudgets.length : null, skipped: res.skipped, ...(res.newerSkipped > 0 ? { newerSkipped: res.newerSkipped } : {}) };
}

const INSIGHTS_DAY_MS = 24 * 60 * 60 * 1000;
/** Over how many days Spend says what each project's work came to. */
export const DELIVERED_PROJECT_DAYS = 30;
export { heldMoneyOf, recordSpendOf, spendChartsOf, spendSummaryOf };

/**
 * How many of `records` a newer pi-dispatch wrote within a fold's scope (issue #761): up to `nowMs`, as every fold here
 * cuts (a scan keeps every record from its window's start on, a later one included), and of `project` when one is
 * given. Judged only on fields every release keeps the meaning of (the times and `project`), as the project page
 * counts them (`readProjectView`): a project's fold that counted every project's newer records would say it left out
 * runs that project never had. The one count `assembleCosts` (`fold.newerSkipped`, `dispatch_costs`'
 * `dollars.newerSkipped`) and the insights spend view (`spend.newerSkipped`) give.
 */
function newerInScope(records, { nowMs, project = null }) {
  return records.filter((r) => fromNewerRelease(r) && recordInstant(r) <= nowMs && (!project || recordInProject(r, project))).length;
}

/**
 * The bounds the console assembly's Valkey reads have of their own (issue #1073), named because under a page's deadline
 * each is handed its own or what is left of the deadline, whichever is sooner (`within`): 2.5 s for the budget
 * counters, the scoped rows', the dollar windows', the registry's, the split's and the schedulers' reads (each of those
 * readers' own default), and 2 s for the capacity report's (`readCapacity`'s). A caller with no deadline passes none,
 * and each reader keeps its own. `insights-views.test.mjs` holds each to the reader's signature.
 */
export const INSIGHTS_READ_MS = 2_500;
export const INSIGHTS_CAPACITY_READ_MS = 2_000;

/**
 * Residents' share of memory (issue #1136, Spend's Capacity): what the live hosts' workers say their residents reserve
 * (the registry rows' `residentMemMiB` and `residentCount`, integers as text), taken off each host's budget before any
 * job is admitted. `{ count, memMiB, budgetMemMiB, hosts, readInPart }`, `budgetMemMiB` the reserving hosts' memory
 * budgets added (null where one of them has its budget off or unread, so no share is given), or null where no host
 * publishes a reservation above none. Numbers, so an agent's projection keeps them.
 */
export function residentsShareOf(rows, { readInPart = false } = {}) {
  const int = (x) => (typeof x === "string" && /^\d{1,9}$/.test(x) ? Number(x) : Number.isSafeInteger(x) && x >= 0 ? x : null);
  const reserving = (Array.isArray(rows) ? rows : []).map((h) => ({ memMiB: int(h?.residentMemMiB), count: int(h?.residentCount), budget: int(h?.budgetMemMiB) })).filter((h) => h.memMiB !== null && h.count !== null && h.count > 0);
  if (reserving.length === 0) return null;
  const sum = (key) => reserving.reduce((n, h) => n + h[key], 0);
  return { count: sum("count"), memMiB: sum("memMiB"), budgetMemMiB: reserving.every((h) => h.budget !== null) ? sum("budget") : null, hosts: reserving.length, readInPart: readInPart === true };
}

/**
 * The automation that writes the budget split, as Budget split's card draws it (issue #1361): `{ state, index, id, pattern, tz, off,
 * folder, project }`. `state` is `on`, `off` (no automation does) or `unread` (the triggers file did not read, so nobody knows). The
 * folder is an operator's.
 */
export function managerOf(view, { projects = null, operator = false } = {}) {
  if (!Array.isArray(view?.triggers)) return { state: "unread" };
  const t = view.triggers.find((row) => row.portfolio === true);
  if (!t) return { state: "off" };
  const project = Array.isArray(projects) ? projects.find((p) => (p.members ?? []).includes(t.folder))?.id ?? null : null;
  return { state: "on", index: t.index, id: t.id, pattern: t.pattern, tz: t.tz ?? null, off: t.off === true, project, ...(operator ? { folder: t.folder } : {}) };
}

/**
 * Console-only assemblies (#749). Each route reads its own slices, so an unavailable capacity report cannot spoil
 * Breakdown and an operator's plan text is never even read for a viewer. The old static export stays unchanged.
 * `reads` injects the I/O boundaries for tests; every fallback names its failed slice instead of inventing zero.
 *
 * UNDER THE PAGE'S DEADLINE (issue #1073). A view's Valkey reads need nothing of each other, and were made one after
 * another, so on a Valkey that does not answer `/spend` took the sum of their bounds (11.3 s measured with an
 * envelope, a scoped limit and a dollar cap): the counters, the scoped rows, the dollar windows, the registry and the
 * split. They are now made together, before the folds over the run records, and each is handed its
 * own bound or what is left of the page's deadline (`within`, the page's `pageDeadline`), whichever is sooner. Before
 * the folds and not after them: the folds hold the event loop, so a read started before one would see its own timer
 * fire first and call a Valkey that answered unread. The folds read files alone and are not timed, as on every page.
 *
 * `partsUnread: true` (issue #1073) when a part of the view was not read: a Valkey read that failed or that the
 * deadline cut (each answers in its own words, so a cut read reads as one that failed), or this host's run records.
 * Nothing draws it; the console's cache keeps such a view for the short floor and not its whole window
 * (`FAILED_READ_KEEP_MS`), so a page reads whole again within seconds of Valkey answering.
 */
export async function assembleInsightsView(paths, window, { view = "spend", project = null, role = "viewer", fullPaths = false, pricing, nowMs = Date.now(), envFn = processEnv, reads = {}, within } = {}) {
  needPricing(pricing);
  const io = { holders: restoreHolders, costs: assembleCosts, graph: assembleGraph, budget: assembleBudgetView, allocation: assembleAllocationView, capacity: assembleCapacityView, sizing: assembleSizingView, hosts: readHosts, projects: readProjects, scan: scanRunRecords, subscriptions: readSubscriptions, settings: readSettingsView, schedulers: readSchedulers, triggers: readTriggers, modelsInUse: readModelsInUse, ...reads };
  const opts = { pricing, project, nowMs, envFn, fullPaths: role === "operator" && fullPaths };
  const out = { window, view, project, nowMs };
  const bound = (ownMs) => (typeof within === "function" ? { timeoutMs: within(ownMs) } : {});
  const unread = () => { out.partsUnread = true; };
  const registryRead = () => io.hosts({ url: paths.valkeyUrl, now: () => nowMs, prune: false, ...bound(INSIGHTS_READ_MS) });
  // The registry not read whole is a part not read, beside what each view says of it.
  const hostsUnread = (hosts) => (hosts?.unreachable || hosts?.incomplete || !Array.isArray(hosts?.hosts) ? unread() : null);
  if (view === "capacity") {
    // `sources`: whether the report's registry and mirror both answered, for `partsUnread` alone.
    const [capacity, registry] = await Promise.all([io.capacity(paths, window, nowMs, { envFn, consoleDetails: true, sources: true, ...bound(INSIGHTS_CAPACITY_READ_MS) }), registryRead()]);
    const { sourcesRead, ...shown } = capacity ?? {};
    out.capacity = capacity && typeof capacity === "object" ? shown : capacity;
    if (capacity?.unreachable || sourcesRead === false) unread();
    hostsUnread(registry);
    const live = Array.isArray(registry?.hosts) ? registry.hosts : null;
    const byName = new Map((live ?? []).map((row) => [row.name, row]));
    const reportHosts = Array.isArray(out.capacity?.hosts) ? out.capacity.hosts : [];
    for (const host of reportHosts) {
      const row = byName.get(host.name);
      const backends = registry?.unreachable ? null : parseHostBackends(row?.backends);
      host.venues = backends ? [...backends.blessed] : null;
      host.defaultVenue = backends?.default ?? null;
    }
    out.capacity.venuesUnreadable = Boolean(registry?.unreachable) || live === null;
    // A registry read in part (issue #1062): the venues of the hosts it read are drawn, the others not known, and the
    // fleet's current slots are not known either (a host not read has no slot count here).
    if (!out.capacity.venuesUnreadable && registry?.incomplete) out.capacity.venuesReadInPart = true;
    // Slot context is a current registry fact, not a sum of separately timed recorded capacities.
    const slots = reportHosts.map((host) => Number(byName.get(host.name)?.concurrency));
    out.capacity.totalSlots = !out.capacity.venuesUnreadable && slots.length > 0 && slots.every((n) => Number.isSafeInteger(n) && n > 0) && Number.isSafeInteger(slots.reduce((sum, n) => sum + n, 0)) ? slots.reduce((sum, n) => sum + n, 0) : null;
    // Issue #1136: residents' share of memory, from the same registry rows (`residentsShareOf`). Not `residents`, the
    // snapshot's field, which an agent's projection rebuilds as the residents themselves.
    out.capacity.residentsShare = live === null ? null : residentsShareOf(live, { readInPart: Boolean(registry?.incomplete) });
    return out;
  }
  if (view === "budget-split") {
    const [allocation, hosts] = await Promise.all([io.allocation(paths, null, { consoleView: true, role, fullPaths: role === "operator" && fullPaths, envFn, nowMs, askStored: true, ...bound(INSIGHTS_READ_MS) }), registryRead()]);
    out.allocation = allocation;
    if (allocation?.unreachable || allocation?.stored === null) unread();
    hostsUnread(hosts);
    out.hosts = Array.isArray(hosts?.hosts) ? hosts.hosts : [];
    if (hosts?.unreachable) out.hostsUnreadable = true;
    // Issue #1062: the hosts it lists are the rows that answered; a host whose row did not is not among them.
    else if (hosts?.incomplete) out.hostsReadInPart = true;
    const pv = io.projects({ projectsPath: paths.projectsFile });
    out.projects = Array.isArray(pv?.projects) ? pv.projects.map(({ id, name }) => ({ id, name })) : [];
    if (pv?.invalid ?? pv?.unreachable) out.projectsUnreadable = true;
    const sinceMs = costsSinceMs(out.allocation.window === "day" ? "24h" : out.allocation.window === "week" ? "week" : "mtd", nowMs);
    const start = out.allocation.window === "day" ? Math.floor(nowMs / INSIGHTS_DAY_MS) * INSIGHTS_DAY_MS : sinceMs;
    const records = io.scan({ logsDir: paths.logsDir, sinceMs: start, nowMs });
    if (!Array.isArray(records)) unread();
    out.allocation.counts = splitCounts(records);
    // Beside the split's own refusals, those of any dollar limit (issue #1361): which of the two stopped a project's work.
    if (out.allocation.counts) out.allocation.counts.dollarCap = readableRecords(records).records.filter((r) => r?.reason === "dollar-cap").length;
    const writer = Array.isArray(records) && records.find((r) => r.jobId === out.allocation.state?.jobId);
    if (writer && out.allocation.state) Object.assign(out.allocation.state, { provider: writer.provider ?? null, model: writer.model ?? null });
    out.allocation.hosts = out.hosts.map((h) => ({ name: h.name, fpEnvelope: h.fpEnvelope ?? null }));
    out.manager = managerOf(io.triggers({ triggersPath: paths.triggersPath }), { projects: pv?.projects, operator: role === "operator" });
    return out;
  }
  // The flows' schedulers, the one Valkey read of that view, through a seam that notes one that was not read: the graph
  // draws such a list as none (a residual of its own), and the cache must not keep it for a good one's window.
  const schedulersRead = async (args) => {
    const got = await io.schedulers(args);
    if (!Array.isArray(got)) unread();
    return got;
  };
  // The map's runs and money are these records alone (issue #1359): a scan that did not read them is said on the map, whose
  // chips would otherwise draw no runs as none.
  const recordsUnread = () => { unread(); out.recordsUnread = true; };
  const graphRead = view === "flows" ? io.graph(paths, { ...opts, readSchedulersFn: schedulersRead, recordsUnreadFn: recordsUnread, ...bound(INSIGHTS_READ_MS) }) : null;
  // The spend view's three Valkey reads, made at once, before its folds.
  const env = view === "spend" ? envFn() : null;
  const spendReads = view === "spend"
    ? Promise.all([
      io.budget(paths, { env, nowMs, ...bound(INSIGHTS_READ_MS) }),
      registryRead(),
      io.allocation(paths, null, { consoleView: true, role: "viewer", fullPaths: role === "operator" && fullPaths, envFn, nowMs, ...bound(INSIGHTS_READ_MS) }),
    ])
    : null;
  // Issue #1361: the fleet's records and what its runs delivered, where the caller has readers for them (the console does). With
  // none the page is about this host's files alone, as every other caller of the folds is, and says so.
  const sinceMs = costsSinceMs(window, nowMs);
  // Issue #1724: Spend's 7 days stand beside the 7 before them.
  const changeSaid = view === "spend" && window === "7d";
  const fleetReads = view === "spend" || view === "breakdown"
    ? Promise.all([
      typeof reads.records === "function" ? reads.records({ sinceMs: Math.min(sinceMs, costsSinceMs("week", nowMs), costsSinceMs("mtd", nowMs), nowMs - INSIGHTS_DAY_MS, ...(changeSaid ? [nowMs - 2 * CHANGE_MS] : [])), nowMs, ...bound(INSIGHTS_READ_MS) }).catch(() => ({ records: null, unread: true })) : null,
      view === "breakdown" && typeof reads.records === "function" ? registryRead() : null,
      typeof reads.delivered === "function" ? reads.delivered({ nowMs, ...bound(INSIGHTS_READ_MS) }).catch(() => null) : undefined,
    ])
    : Promise.resolve([null, null, undefined]);
  // Awaited before the folds below hold the event loop (see above); each read handles its own failure, so none rejects.
  const graph = await graphRead;
  // Issue #1359: the map (Automations, Map) counts its runs and its money over one window, the graph's own 30 days of run
  // records (`assembleGraph`'s `triggerCosts`). It drew Spend's range beside them before, two windows on one chip.
  if (view === "flows") {
    out.graph = graph;
    return out;
  }
  const [spend, [fleet, fleetHosts, delivered]] = await Promise.all([spendReads, fleetReads]);
  const names = (hosts) => (hosts?.unreachable || hosts?.incomplete || !Array.isArray(hosts?.hosts) ? null : hosts.hosts.map((h) => h.name));
  const given = Array.isArray(fleet?.records) ? fleet.records : null;
  if (fleet !== null) {
    if (fleet.unread) unread();
    // From when on the records hold every machine's runs: a sum over a window that begins before it may be too low.
    const whole = given === null ? { fromMs: nowMs, partial: true, others: true } : fleet.wholeWith(names(view === "spend" ? spend[1] : fleetHosts));
    out.records = { fromMs: whole.fromMs, partial: whole.partial || fleet.unread, others: whole.others, short: whole.partial || fleet.unread || sinceMs < whole.fromMs };
  }
  const pv = io.projects({ projectsPath: paths.projectsFile });
  out.projects = Array.isArray(pv?.projects) ? pv.projects.map(({ id, name }) => ({ id, name })) : [];
  const projectsError = pv?.invalid ?? pv?.unreachable;
  if (projectsError) out.projectsUnreadable = true;
  const loadCosts = () => {
    const costs = fleet !== null && given === null ? { unreachable: "the fleet's run records could not be read" } : io.costs(paths, window, given === null ? opts : { ...opts, records: given.filter((r) => recordInstant(r) >= sinceMs) });
    out.fold = costs?.fold ?? null;
    out.costsUnreachable = costs?.unreachable ? String(costs.unreachable) : null;
    if (costs?.unreachable) unread();
    return costs;
  };
  const costs = loadCosts();
  // Issue #1361: what was paid and what plans carried, by every way a run is grouped, and over the window.
  const paidWith = (subscriptions) => {
    if (!Array.isArray(costs?.records)) return;
    out.paid = { window: paidOf(costs.records, { subscriptions, pricing }), ...paidTables(costs.records, { subscriptions, pricing, join: costs.triggerJoin ?? null }) };
    const agents = agentUseOf(costs.records);
    if (agents.length > 0) out.paid.agents = agents;
    // By the name every page calls it (issue #1359): the skill and its row where the file gives none.
    const rows = io.triggers({ triggersPath: paths.triggersPath })?.triggers ?? [];
    for (const row of out.paid.trigger ?? []) if (Number.isInteger(row.index)) row.label = automationName(rows.find((t) => t.index === row.index), row.index);
    out.paidDays = paidByDay(costs.records, { sinceMs, nowMs, subscriptions, pricing });
  };
  // The projects each repository's runs were paid for, beside its row on Breakdown and in the dashboards' JSON.
  const groups = new Map();
  for (const record of costs?.records ?? []) {
    const key = repoKeyOf(record) ?? "(no target)";
    if (!groups.has(key)) groups.set(key, new Set());
    groups.get(key).add(projectKeyOf(record));
  }
  out.repoProjects = Object.fromEntries([...groups].map(([key, ids]) => [key, [...ids].sort((a, b) => String(a).localeCompare(String(b)))]));
  if (view === "breakdown") {
    const declared = io.subscriptions({ subscriptionsPath: paths.subscriptionsPath });
    if (declared?.invalid || declared?.unreadable) out.plansUnread = true;
    paidWith(declared?.subscriptions ?? []);
    // What the plans form opens with: an operator's alone, null for a plan with more limits than the form holds.
    if (delivered !== undefined) out.delivered = deliveredIn(delivered, { sinceMs, nowMs, project: project || null });
    // The deployment's daily limit, which the bars of its own days are read against; a project's days are not held to it.
    if (!project) {
      const settings = io.settings({ settingsFile: paths.settingsFile });
      const { caps, invalid } = deploymentDollarCaps(settings?.overlay ?? {}, envFn());
      out.dayCapMicros = caps.day > 0 ? caps.day : null;
      if (settings?.invalid || invalid.includes("dailyCostUsd")) out.dayCapUnread = true;
    }
    if (role === "operator" && !out.plansUnread) out.planForms = (declared?.subscriptions ?? []).map((plan) => ({ id: plan.id, fields: planFieldsOf(plan) }));
    return out;
  }
  const [budget, hosts, allocation] = spend;
  const subs = io.subscriptions({ subscriptionsPath: paths.subscriptionsPath });
  const subscriptions = subs?.subscriptions ?? [];
  if (subs?.invalid || subs?.unreadable) out.plansUnread = true;
  paidWith(subscriptions);
  // Issue #1724: only where every machine's runs of both weeks were read, and the plans too: what a plan carried would count as paid.
  if (changeSaid && given !== null && !out.plansUnread && !out.records.partial && nowMs - 2 * CHANGE_MS >= out.records.fromMs) {
    const both = given.filter((r) => recordInstant(r) >= nowMs - 2 * CHANGE_MS && (!project || recordInProject(r, project)));
    const file = io.triggers({ triggersPath: paths.triggersPath });
    const known = !["unreadable", "refused"].includes(fileCaseOfView(file, "triggers"));
    out.change = paidChange(both, { nowMs, subscriptions, pricing, join: known ? attributeRunsToTriggers({ records: both, triggers: file?.triggers ?? [] }) : null });
    if (out.change?.most) out.change.most.label = automationName((file?.triggers ?? []).find((t) => t.index === out.change.most.index), out.change.most.index);
  }
  if (delivered !== undefined) {
    out.delivered = deliveredIn(delivered, { sinceMs, nowMs, project: project || null });
    // Issue #1716: what each project's work came to in 30 days, off the same report, whatever the range is: most work merges days after its run.
    out.deliveredByProject = Object.fromEntries(out.projects.map(({ id }) => [id, deliveredIn(delivered, { sinceMs: nowMs - DELIVERED_PROJECT_DAYS * INSIGHTS_DAY_MS, nowMs, project: id })]));
  }
  out.budget = budget;
  // Every machine's runs beside the counters: one that holds less lost what it had (issue #1361). Never by a project: it is the deployment's.
  if (given !== null) out.lostCounters = lostCounters({ records: given, windows: budget?.dollars?.windows, valkey: valkeyEndpointTag(paths.valkeyUrl), nowMs });
  if (budget?.unreachable || budget?.scopedUnreachable || budget?.dollars?.countersUnreachable || budget?.dollars?.recordsUnreachable) unread();
  // An always-on automation with a day hold refuses that button on every machine's behalf, so the page offers none (issue #1361).
  if (role === "operator") out.restoreHeldBy = io.holders({ triggersPath: paths.triggersPath });
  hostsUnread(hosts);
  out.hosts = Array.isArray(hosts?.hosts) ? hosts.hosts : [];
  if (hosts?.unreachable) out.hostsUnreadable = true;
  // Issue #1062: read in part, the money held is that of the hosts whose rows answered, so its total is not known.
  else if (hosts?.incomplete) out.hostsReadInPart = true;
  const settings = io.settings({ settingsFile: paths.settingsFile });
  const overlay = settings?.overlay ?? {};
  const { jobCapMicros } = deploymentDollarCaps(overlay, env);
  out.settings = { ...overlay, provider: overlay.provider ?? env.PI_PROVIDER ?? DEFAULT_PROVIDER, model: overlay.model ?? env.PI_MODEL ?? DEFAULT_MODEL, maxCostMicros: jobCapMicros };
  const recentFrom = Math.min(costsSinceMs("week", nowMs), nowMs - INSIGHTS_DAY_MS);
  const scannedAll = fleet !== null ? given?.filter((r) => recordInstant(r) >= recentFrom) ?? null : io.scan({ logsDir: paths.logsDir, sinceMs: recentFrom, nowMs });
  if (!Array.isArray(scannedAll)) unread();
  // Without a newer release's records (issue #761): every read below goes past the stable core (money, model, trigger).
  // `spendSummaryOf` would leave them out anyway; leaving them out here keeps the loops below to readable ones too.
  const scanned = Array.isArray(scannedAll) ? readableRecords(scannedAll).records : scannedAll;
  // A selected project's charts can coexist with deployment caps. For that fallback the KPI records must also be
  // deployment-wide; otherwise settled and held would describe different populations beside the same counter.
  const hasProjectWindow = project && (out.budget?.dollars?.windows ?? []).some((r) => r.ledger === "scope" && r.name === `project:${project}` && r.window === "day");
  const all = Array.isArray(scanned) ? inProject(scanned, hasProjectWindow ? project : null) : null;
  // The tag of the URL the counters above were read from (`assembleBudgetView` reads them at `paths.valkeyUrl`), the
  // VALKEY_URL as the console holds it: its client pins the address on connect but never rewrites the URL, where the
  // worker on Linux tags the URL its startup check rewrote. Null for a missing or unparsable URL, which leaves every
  // record on the end-time rule.
  out.spend = spendSummaryOf({ records: all, hosts: out.hosts, budget: out.budget, project, nowMs, jobCapMicros, subscriptions, pricing, valkeyTag: valkeyEndpointTag(paths.valkeyUrl) });
  // The selected project's newer records up to now, as `dollars.newerSkipped` counts them, whichever population the
  // headline falls back to: the charts and the recent fold beside it follow the project filter.
  const newerSkipped = Array.isArray(scannedAll) ? newerInScope(scannedAll, { nowMs, project: project || null }) : 0;
  if (newerSkipped > 0) out.spend.newerSkipped = newerSkipped;
  if (hosts?.unreachable || hosts?.incomplete) {
    out.spend.today.heldMicros = null;
    // The count of jobs money is held for is read off the same rows (issue #962): 0 would say no job holds any.
    out.spend.today.heldJobs = null;
    out.spend.today.unattributedMicros = null;
    out.spend.today.reconciliationMismatch = false;
    // Read in part (issue #1062) is said so: some hosts' rows did not answer, so what they hold is not known.
    if (hosts?.unreachable) out.spend.today.hostsUnreadable = true;
    else out.spend.today.hostsReadInPart = true;
  }
  const recent = Array.isArray(scanned) ? inProject(scanned.filter((r) => recordInstant(r) >= nowMs - INSIGHTS_DAY_MS && recordInstant(r) <= nowMs), project) : [];
  out.recent24h = Array.isArray(scanned) ? foldCosts({ records: recent, subscriptions: subs?.subscriptions ?? [], pricing, nowMs, piAiPin: pricing.piAiVersion(), sinceMs: nowMs - INSIGHTS_DAY_MS }) : null;
  // Issue #1716: what the last day's paid runs would have cost on the cheapest model a role or a pool has here.
  const inUse = io.modelsInUse({ triggersPath: paths.triggersPath });
  out.cheapest = Array.isArray(scanned) && inUse !== null ? cheapestInUse({ refs: inUse, records: recent, pricing, subscriptions }) : { unread: true };
  // The last day's money by model, with what plans carried beside it (issue #1361).
  if (Array.isArray(scanned)) out.paid24h = paidTables(recent, { subscriptions, pricing }).model;
  // The chart follows the project filter even when the headline falls back to deployment windows.
  const chartHeld = hosts?.unreachable || hosts?.incomplete ? null : heldMoneyOf(out.hosts, { nowMs, project }).heldMicros;
  Object.assign(out.spend, spendChartsOf({ records: costs?.records, sinceMs: costsSinceMs(window, nowMs), nowMs, jobCapMicros, subscriptions, pricing, heldMicros: chartHeld }));
  const choices = new Map();
  const choice = (provider, model) => {
    if (typeof provider !== "string" || typeof model !== "string") return;
    const id = `${provider}/${model}`;
    const plan = subscriptions.find((sub) => !sub.hypothetical && sub.provider === provider && sub.models?.some((m) => matchesGlob(model, m)));
    choices.set(id, { id, label: `${id}${provider === out.settings.provider && model === out.settings.model ? " (current)" : ""}${plan ? " (plan)" : ""}` });
  };
  choice(out.settings.provider, out.settings.model);
  const triggerView = readTriggers({ triggersPath: paths.triggersPath });
  for (const t of triggerView?.triggers ?? []) {
    // Issue #1619: a pool's jobs run on one of its models, and never on the deployment's in its place.
    if (t.modelSelection === undefined) choice(t.provider ?? out.settings.provider, t.model ?? out.settings.model);
    else for (const ref of t.modelSelection.candidates) { const { provider, model } = splitModelEntry(ref); choice(provider, model); }
  }
  for (const r of Array.isArray(scanned) ? scanned : []) {
    choice(r.provider, r.model);
    for (const row of r.usage?.models ?? []) choice(row.provider, row.model);
  }
  for (const sub of subscriptions) {
    for (const model of sub.models ?? []) if (!model.includes("*")) choice(sub.provider, model);
    if (sub.hypothetical) continue;
    const candidate = (pricing.listPricedModels?.() ?? []).find((m) => m.provider === sub.provider && sub.models?.some((glob) => matchesGlob(m.id, glob)));
    if (candidate) choice(candidate.provider, candidate.id);
  }
  out.modelChoices = [...choices.values()].slice(0, 4000);
  out.triggersByModel = {};
  for (const r of recent) {
    const key = `${r.provider}/${r.model}`;
    // By its name (issue #1359) where today's file has that very trigger there: the same row, forge and event.
    const here = (triggerView?.triggers ?? []).find((t) => t.index === r.triggerIndex && recordTypeMatches(r, t.type) && (t.forge ?? "local") === r.kind);
    const trigger = Number.isInteger(r.triggerIndex) ? automationName(here, r.triggerIndex, () => `row ${r.triggerIndex + 1}`) : r.triggerId ?? null;
    if (trigger && !(out.triggersByModel[key] ?? []).includes(trigger)) (out.triggersByModel[key] ??= []).push(trigger);
  }
  out.allocation = allocation;
  if (allocation?.unreachable) unread();
  const writer = Array.isArray(scanned) && scanned.find((r) => r.jobId === out.allocation.state?.jobId);
  if (writer && out.allocation.state) Object.assign(out.allocation.state, { provider: writer.provider ?? null, model: writer.model ?? null });
  return out;
}
