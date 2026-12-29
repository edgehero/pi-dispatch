/**
 * What Spend's pages read out of the payload `insights-assembly.mjs` puts together: the cost fold (`normFold`) and the
 * budget split (`normAllocation`), each through an allowlist. A field a page does not name never reaches it, a value of
 * the wrong kind becomes one that says it is not known, and every list has a total order, so one payload draws one page.
 *
 * Pure: no clock, no randomness, no environment. costs.mjs is deliberately NOT loaded: it reaches into the worker for its
 * day bucketing, and one worker coupling would drag the queue stack into a page. What is restated here of the worker and
 * of costs.mjs is held to them by `spend-slices.test.mjs`.
 */
import { escapeInterpreted } from "./panel.mjs";
import { cmpStr, finOr, intOr, posInt, strOr } from "./slice-values.mjs";
import { clip } from "./text-fit.mjs";

// Must equal costs.mjs's COST_CLASSES; the parity test compares the two literals. Duplicated rather
// than re-exported because loading costs.mjs is exactly the worker coupling this module refuses.
export const INSIGHTS_COST_CLASSES = Object.freeze(["metered", "plan", "zero-rated", "estimated", "seeded", "unknown", "subscription", "plan-credit"]);

// The verdict vocabulary buildPlans emits; anything else degrades to NO_BASELINE, which renders a
// sentence and never a number -- the safe direction for a malformed verdict to fail in.
const VERDICT_KINDS = Object.freeze(["SAVING", "LOSING", "WOULD_SAVE", "WOULD_LOSE", "NO_BASELINE"]);

// The fold pins its honesty buckets to the table's tail whatever the dollars say (a bucket named
// "(unattributed)" sorting above real triggers would read as the biggest spender when it is really
// the biggest unknown); re-sorting here must preserve that or a permuted payload changes the story.
const TRIGGER_TAIL = Object.freeze(["chained", "manual", "unattributed"]);

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The typed-cost allowlist: usd finite-or-0, class from the known list else "unknown", floor only on
 * an exact true, coverage clamped into 0..1 or null, planId clipped or null, and (issue #1008) `notional`,
 * the list price of a bucket's subscription rows, kept only when it is a finite amount at least 0 and
 * absent otherwise, so every value without one is what it was. Nullish input stays null
 * so fmtCost renders the em dash -- inventing a zero here would be the exact mislabeling the class
 * system exists to prevent.
 */
function normCost(v) {
  if (v === null || v === undefined || typeof v !== "object") return null;
  return {
    usd: finOr(v.usd, 0),
    class: INSIGHTS_COST_CLASSES.includes(v.class) ? v.class : "unknown",
    floor: v.floor === true,
    coverage: Number.isFinite(v.coverage) ? Math.min(1, Math.max(0, v.coverage)) : null,
    planId: typeof v.planId === "string" ? clip(v.planId, 40) : null,
    ...(Number.isFinite(v.notional) && v.notional >= 0 ? { notional: v.notional } : {}),
    ...(Number.isFinite(v.credit) && v.credit >= 0 ? { credit: v.credit } : {}),
  };
}

function unknownCost() {
  return { usd: 0, class: "unknown", floor: false, coverage: null, planId: null };
}

/** `limit` verbatim shapes only: null (vendor undisclosed, first-class), a finite number, or a
 * finite [low, high] pair. Anything else collapses to null, the honest "we do not know" shape. */
function normLimit(v) {
  if (Number.isFinite(v)) return v;
  if (Array.isArray(v) && v.length === 2 && Number.isFinite(v[0]) && Number.isFinite(v[1])) return [v[0], v[1]];
  return null;
}

function normVerdict(v) {
  const kind = v !== null && v !== undefined && typeof v === "object" && VERDICT_KINDS.includes(v.kind) ? v.kind : "NO_BASELINE";
  // NO_BASELINE never carries a number, even when a malformed payload smuggles one in: the whole
  // point of the kind is that no comparable figure exists.
  return { kind, usd: kind === "NO_BASELINE" ? null : normCost(v.usd) };
}

/** Daily entries: the day string must be a bare UTC date or the entry is dropped whole -- a day
 * label is an axis coordinate here, and a non-date coordinate has nowhere truthful to draw. */
function normDailyEntries(daily) {
  const out = [];
  for (const d of Array.isArray(daily) ? daily : []) {
    if (d === null || typeof d !== "object" || typeof d.day !== "string" || !DAY_RE.test(d.day)) continue;
    out.push({ day: d.day, cost: normCost(d.cost) ?? unknownCost(), runs: posInt(d.runs) });
  }
  // Total sort (day, then the tie fields) so a permuted payload cannot move a byte of the chart.
  out.sort((a, b) => cmpStr(a.day, b.day) || a.runs - b.runs || a.cost.usd - b.cost.usd);
  return out;
}

/**
 * The fold allowlist, mirroring normalizeModel's approach: explicit fields, clipped strings, and a
 * total re-sort of every array with the fold's OWN comparators -- "top 8 by the fold's order" must
 * survive a shuffled payload, so the order is re-derived here rather than trusted.
 */
export function normFold(fold) {
  if (fold === null || fold === undefined || typeof fold !== "object") return null;
  const win = fold.window !== null && typeof fold.window === "object" ? fold.window : {};
  const window = {
    fromMs: finOr(win.fromMs, null),
    toMs: finOr(win.toMs, null),
    days: posInt(win.days),
    firstRunMs: finOr(win.firstRunMs, null),
  };

  const byFlow = [];
  for (const r of Array.isArray(fold.byFlow) ? fold.byFlow : []) {
    if (r === null || typeof r !== "object") continue;
    byFlow.push({
      flow: clip(strOr(r.flow, "(no flow)"), 60),
      flowKey: typeof r.flowKey === "string" ? clip(r.flowKey, 60) : null,
      runs: posInt(r.runs),
      tokens: posInt(r.tokens),
      cost: normCost(r.cost) ?? unknownCost(),
      apiEquiv: normCost(r.apiEquiv),
    });
  }
  byFlow.sort((a, b) => b.cost.usd - a.cost.usd || cmpStr(a.flow, b.flow));

  const byModel = [];
  for (const r of Array.isArray(fold.byModel) ? fold.byModel : []) {
    if (r === null || typeof r !== "object") continue;
    byModel.push({
      provider: clip(strOr(r.provider, "?"), 40),
      model: clip(strOr(r.model, "?"), 40),
      runs: posInt(r.runs),
      tokens: posInt(r.tokens),
      cost: normCost(r.cost) ?? unknownCost(),
    });
  }
  byModel.sort((a, b) => b.cost.usd - a.cost.usd || cmpStr(a.provider, b.provider) || cmpStr(a.model, b.model));

  // null stays null: "not computed" and "nothing attributed" are different sentences, and the
  // breakdown panel says which one it is.
  let byTrigger = null;
  if (Array.isArray(fold.byTrigger)) {
    byTrigger = [];
    for (const r of fold.byTrigger) {
      if (r === null || typeof r !== "object") continue;
      const o = r.outcomes !== null && r.outcomes !== undefined && typeof r.outcomes === "object" ? r.outcomes : {};
      byTrigger.push({
        key: clip(strOr(r.key, "?"), 40),
        index: intOr(r.index, null),
        type: typeof r.type === "string" ? clip(r.type, 20) : null,
        label: clip(strOr(r.label, "(trigger)"), 60),
        runs: posInt(r.runs),
        tokens: posInt(r.tokens),
        cost: normCost(r.cost) ?? unknownCost(),
        outcomes: { completed: posInt(o.completed), policy: posInt(o.policy), failed: posInt(o.failed) },
        failedCost: normCost(r.failedCost),
      });
    }
    byTrigger.sort((a, b) => {
      const ta = TRIGGER_TAIL.indexOf(a.key);
      const tb = TRIGGER_TAIL.indexOf(b.key);
      if (ta !== -1 || tb !== -1) return ta === -1 ? -1 : tb === -1 ? 1 : ta - tb;
      return b.cost.usd - a.cost.usd || cmpStr(a.label, b.label) || cmpStr(a.key, b.key);
    });
  }

  const byRepo = [];
  for (const r of Array.isArray(fold.byRepo) ? fold.byRepo : []) {
    if (r === null || typeof r !== "object") continue;
    byRepo.push({
      key: typeof r.key === "string" ? clip(r.key, 60) : null,
      label: clip(strOr(r.label, "(no target)"), 60),
      kind: typeof r.kind === "string" ? clip(r.kind, 20) : null,
      runs: posInt(r.runs),
      tokens: posInt(r.tokens),
      cost: normCost(r.cost) ?? unknownCost(),
    });
  }
  byRepo.sort((a, b) => b.cost.usd - a.cost.usd || cmpStr(a.label, b.label) || cmpStr(a.key ?? "", b.key ?? ""));

  // Issue #499 part C: by the project id each record carries. null (no section) for a fold that predates the arm, so
  // its absence never reads as "nothing spent in any project". A key that is not an id is the "(no project)" bucket.
  let byProject = null;
  if (Array.isArray(fold.byProject)) {
    // Keyed in a Map, and a key that is not an id JOINS the one "(no project)" row (PR #569's review): two bars with one
    // label would read as two buckets. Merged costs keep their class only when both agree; else "estimated".
    const rows = new Map();
    for (const r of fold.byProject) {
      if (r === null || typeof r !== "object") continue;
      const key = typeof r.key === "string" && PROJECT_ID.test(r.key) ? r.key : null;
      const row = { key, label: key ?? "(no project)", runs: posInt(r.runs), tokens: posInt(r.tokens), cost: normCost(r.cost) ?? unknownCost() };
      const had = rows.get(key);
      if (!had) {
        rows.set(key, row);
        continue;
      }
      const cls = had.cost.class === row.cost.class ? had.cost.class : "estimated";
      had.runs += row.runs;
      had.tokens += row.tokens;
      had.cost = { usd: had.cost.usd + row.cost.usd, class: cls, floor: had.cost.floor === true || row.cost.floor === true };
    }
    byProject = [...rows.values()];
    byProject.sort((a, b) => b.cost.usd - a.cost.usd || cmpStr(a.label, b.label));
  }

  const plans = [];
  for (const r of Array.isArray(fold.plans) ? fold.plans : []) {
    if (r === null || typeof r !== "object") continue;
    const price = r.price !== null && r.price !== undefined && typeof r.price === "object" ? r.price : {};
    plans.push({
      id: clip(strOr(r.id, "?"), 40),
      vendor: clip(strOr(r.vendor, "?"), 60),
      hypothetical: r.hypothetical === true,
      price: { amount: finOr(price.amount, 0), per: clip(strOr(price.per, "month"), 10) },
      attributedRuns: posInt(r.attributedRuns),
      attributedTokens: posInt(r.attributedTokens),
      amortizedPerRun: normCost(r.amortizedPerRun),
      apiEquiv: normCost(r.apiEquiv),
      verdict: normVerdict(r.verdict),
      windows: (Array.isArray(r.windows) ? r.windows : [])
        .flatMap((w) => (w !== null && typeof w === "object"
          ? [{
              per: clip(strOr(w.per, "?"), 10),
              rolling: w.rolling === true,
              unit: clip(strOr(w.unit, "units"), 20),
              limit: normLimit(w.limit),
              peakRuns: posInt(w.peakRuns),
              peakTokens: posInt(w.peakTokens),
            }]
          : []))
        .sort((a, b) => cmpStr(a.per, b.per) || (a.rolling ? 1 : 0) - (b.rolling ? 1 : 0) || cmpStr(a.unit, b.unit)),
    });
  }
  // Owned plans first (a bill that exists outranks a thought experiment), id order within each band.
  plans.sort((a, b) => (a.hypothetical ? 1 : 0) - (b.hypothetical ? 1 : 0) || cmpStr(a.id, b.id));

  const prov = fold.provenance !== null && fold.provenance !== undefined && typeof fold.provenance === "object" ? fold.provenance : {};
  const provenance = {
    total: normCost(prov.total),
    runsTotal: posInt(prov.runsTotal),
    runsUnmetered: posInt(prov.runsUnmetered),
    runsUnledgered: posInt(prov.runsUnledgered),
    runsLedgerTruncated: posInt(prov.runsLedgerTruncated),
    ratesDrifted: posInt(prov.ratesDrifted),
    piAiPin: typeof prov.piAiPin === "string" ? clip(prov.piAiPin, 20) : null,
  };

  return {
    window,
    daily: normDailyEntries(fold.daily),
    // null when the fold predates the series (absence, never an empty grid that looks exhaustive).
    dailyByFlow: Array.isArray(fold.dailyByFlow) ? normFlowSeries(fold.dailyByFlow) : null,
    byFlow,
    byModel,
    byTrigger,
    // Issue #988: why `byTrigger` is null, where the fold says: the triggers file's case, a closed word.
    triggersFile: ["unreadable", "refused"].includes(fold.triggersFile) ? fold.triggersFile : null,
    byRepo,
    byProject,
    plans,
    provenance,
    // Issue #761: how many records from a newer pi-dispatch the fold left out, only when there were any.
    ...(Number.isSafeInteger(fold.newerSkipped) && fold.newerSkipped > 0 ? { newerSkipped: fold.newerSkipped } : {}),
  };
}

/**
 * The project id rule (worker/src/project-id.mjs), restated: this module loads nothing from the worker. Exported for
 * its bolt: `spend-slices.test.mjs` holds it equal to the worker's `PROJECT_ID_RE`.
 */
export const INSIGHTS_PROJECT_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

const PROJECT_ID = INSIGHTS_PROJECT_ID_RE;

/** The per-flow daily series rows, allowlisted like every fold arm: label clipped, machine key kept
 * beside it, days through the same normDailyEntries the global series uses (day-regex drop, total
 * sort), rows re-sorted by window total so "top N flows" survives a permuted payload byte-identically. */
function normFlowSeries(v) {
  const rows = [];
  for (const r of Array.isArray(v) ? v : []) {
    if (r === null || typeof r !== "object") continue;
    rows.push({
      flow: clip(strOr(r.flow, "(no flow)"), 60),
      flowKey: typeof r.flowKey === "string" ? clip(r.flowKey, 60) : null,
      days: normDailyEntries(r.days),
    });
  }
  rows.sort((a, b) => {
    const sum = (x) => x.days.reduce((s, d) => s + d.cost.usd, 0);
    return sum(b) - sum(a) || cmpStr(a.flow, b.flow);
  });
  return rows;
}

// The words a split row may carry: the worker's own enums and ids, never free text. A writer, an outcome or a reason is
// a lowercase token (the record's `why` charset), a plan id its 16-hex content hash, an instant an ISO string. Anything
// else degrades to "?" or absence, so a row another writer set cannot put text on a shareable page.
const SPLIT_WORD = /^[a-z][a-z0-9-]{0,63}$/;

const SPLIT_PLAN_ID = /^[0-9a-f]{16}$/;
const SPLIT_AT = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/;
const SPLIT_WINDOWS = Object.freeze(["day", "week", "month"]);
const SPLIT_PROBLEMS = Object.freeze(["newer", "unreadable"]);

// The four refusals of the split a run record can carry. The assembler counts by this list (index.ts imports it), and
// `spend-slices.test.mjs` holds it to the worker's constants: this module may not load the worker.
export const INSIGHTS_SPLIT_REFUSALS = Object.freeze(["allocation-cap", "envelope-mismatch", "portfolio-no-envelope", "portfolio-snapshot-oversize"]);

const SPLIT_REFUSALS = INSIGHTS_SPLIT_REFUSALS;
const SPLIT_LOG_ROWS = 20;

// The entry no project lists (worker/src/priorities.mjs `OTHER`): an envelope id, though not a project id.
const SPLIT_OTHER = "_other";

function microsOr(v) {
  return Number.isSafeInteger(v) && v >= 0 ? v : null;
}

function splitWord(v) {
  return typeof v === "string" && SPLIT_WORD.test(v) ? v : null;
}

/**
 * An instant as `YYYY-MM-DD HH:MM UTC`, or "?" for anything that is not one. The shape alone admitted 2026-99-99T99:99.
 */
function splitAt(v) {
  const m = typeof v === "string" ? SPLIT_AT.exec(v) : null;
  if (!m) return "?";
  // Round-tripped through Date, so a day the calendar does not have (02-31) is "?" too, not only an out-of-range field.
  const t = Date.parse(`${m[1]}T${m[2]}:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 16) !== `${m[1]}T${m[2]}`) return "?";
  return `${m[1]} ${m[2]} UTC`;
}

/** The outside-edit facts the assembler sends: two 8-hex digests (or "?") and an `MM-DD HH:MM` instant, else none. */
function normOutsideEdit(v) {
  if (v === null || v === undefined || typeof v !== "object") return null;
  const hex = (d) => (typeof d === "string" && /^(?:[0-9a-f]{8}|\?)$/.test(d) ? d : null);
  const at = typeof v.at === "string" && /^\d{2}-\d{2} \d{2}:\d{2}$/.test(v.at) ? v.at : "?";
  const digest = hex(v.digest);
  const split = hex(v.split);
  return digest !== null && split !== null ? { digest, at, split } : null;
}

/** The stray-key facts the assembler sends (issue #987): two 8-hex digests (or "?"), else none. */
function normExpectedOther(v) {
  if (v === null || v === undefined || typeof v !== "object") return null;
  const hex = (d) => (typeof d === "string" && /^(?:[0-9a-f]{8}|\?)$/.test(d) ? d : null);
  const expected = hex(v.expected);
  const file = hex(v.file);
  return expected !== null && file !== null ? { expected, file } : null;
}

/** The missing-row facts the assembler sends (issue #987): the split's writer, a word, and an `MM-DD HH:MM` instant. */
function normHistoryBehind(v) {
  if (v === null || v === undefined || typeof v !== "object") return null;
  return { writer: splitWord(v.writer) ?? "?", at: typeof v.at === "string" && /^\d{2}-\d{2} \d{2}:\d{2}$/.test(v.at) ? v.at : "?" };
}

/**
 * The two notices of a budget write whose answer was lost (issue #987), in words: render.mjs `expectedOtherText`'s and
 * `historyBehindText`'s, restated because this module may load neither, and held equal by a test. Exported for the
 * console's split panel, which says them as a state.
 */
export const splitExpectedOtherText = (e) => `alloc:envelope:expected names envelope ${e.expected}, not this host's (${e.file}): an envelope write that did not finish, or one made on another host. A file with that digest re-bases the fleet. If no write is under way, Re-base on the budget split sets the key back to this host's envelope.`;

export const splitHistoryBehindText = (h) => `the applied split (written by ${h.writer} at ${h.at}) has no row in this history: a write whose answer was lost landed, or its row could not be pushed. The allocations file of the host that wrote it may hold the row.`;

/**
 * A plan id: null when there is none (an empty string included, which the panel and `/dispatch priorities` read as no
 * plan too), the 16-hex hash, or "?" for a value that is neither (never read as "no plan").
 */
function splitPlanId(v) {
  if (v === null || v === undefined || v === "") return null;
  return typeof v === "string" && SPLIT_PLAN_ID.test(v) ? v : "?";
}

/** A `{ id: micros }` map with ids the envelope can name (a project id or `_other`), sorted; junk entries drop. */
function splitMicrosMap(v) {
  const out = new Map();
  if (v === null || typeof v !== "object" || Array.isArray(v)) return out;
  for (const id of Object.keys(v).sort()) {
    if (id !== SPLIT_OTHER && !PROJECT_ID.test(id)) continue;
    out.set(id, microsOr(v[id]));
  }
  return out;
}

/**
 * `{ reason: count }` over the allowed keys. Undefined for a block that is not a map: the counts arrived and cannot be
 * read, which is not the unread scan (null, decided by the caller), so it reads "?" and blames no scan.
 */
function splitCountMap(v, keys) {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out = new Map();
  for (const k of keys ?? Object.keys(v).sort()) {
    if (splitWord(k) === null) continue;
    const n = v[k];
    // A count that is not one is "?", never 0: a 0 claims a count nobody made. An absent reason was counted as none.
    out.set(k, n === undefined ? 0 : Number.isSafeInteger(n) && n >= 0 ? n : null);
  }
  return out;
}

/**
 * The split slice's allowlist (issue #507), shaped like normBudget: explicit fields, never a spread, and FOUR shapes the
 * renderer keeps apart. `{ unset }`: no envelope file is set. `{ problem }`: an envelope is named and does not load,
 * with its text. `{ unreachable }`: the envelope loads and Valkey could not be read, so no number is drawn. Otherwise
 * live. Null when the payload has no slice (an older payload): no section at all, the stated-absence idiom's other half.
 */
export function normAllocation(v) {
  if (v === null || v === undefined || typeof v !== "object") return null;
  // `stored` (issue #1361): whether Valkey still holds a split, null where nobody asked or it did not answer.
  const stored = typeof v.stored === "boolean" ? v.stored : null;
  if (v.unset === true) return { kind: "unset", stored };
  // `fileCase` (issue #988): which case the envelope file is in, a closed word; a payload that says none was refused.
  // An agent's copy has a yes in the place of the text of either (issue #1716).
  if (v.problem === true || typeof v.problem === "string" && v.problem !== "") return { kind: "problem", problem: v.problem === true ? null : clip(escapeInterpreted(v.problem), 240), fileCase: ["absent", "unreadable", "refused"].includes(v.envelopeCase) ? v.envelopeCase : "refused", stored };
  const window = SPLIT_WINDOWS.includes(v.window) ? v.window : null;
  const totalMicros = microsOr(v.totalMicros);
  if (v.unreachable === true || typeof v.unreachable === "string" && v.unreachable !== "") return { kind: "unreachable", unreachable: v.unreachable === true ? null : clip(escapeInterpreted(v.unreachable), 160), window };
  const st = v.state !== null && v.state !== undefined && typeof v.state === "object" ? v.state : null;
  const floors = splitMicrosMap(v.floors);
  const spend = v.spend !== null && v.spend !== undefined && typeof v.spend === "object" ? v.spend : {};
  const spent = splitMicrosMap(spend.projects);
  const allocations = st ? splitMicrosMap(st.allocations) : new Map();
  // One row per entry the envelope floors (the panel's rule: the floors name every entry, `_other` included).
  const rows = [...floors.keys()].map((id) => ({ id, floor: floors.get(id), allocation: allocations.get(id) ?? null, spent: spent.get(id) ?? null, splitOnly: false }));
  // During a mismatch, every entry the split allocates and this host's file does not name, marked (issue #507): render.mjs
  // `allocationRowIds`' rule, restated because this module may load neither, and held equal by a test.
  if (v.mismatch === true) {
    for (const id of allocations.keys()) if (!floors.has(id)) rows.push({ id, floor: null, allocation: allocations.get(id), spent: null, splitOnly: true });
  }
  const log = [];
  for (const h of Array.isArray(v.log) ? v.log.slice(0, SPLIT_LOG_ROWS) : []) {
    if (h === null || typeof h !== "object") continue;
    log.push({ at: splitAt(h.at), writer: splitWord(h.writer) ?? "?", outcome: splitWord(h.outcome) ?? "?", reason: splitWord(h.reason), planId: splitPlanId(h.planId) });
  }
  const c = v.counts !== null && v.counts !== undefined && typeof v.counts === "object" ? v.counts : null;
  return {
    kind: "live",
    window,
    totalMicros,
    // This host's envelope file's total, only to say it differs from the split's (issue #507); null when it agrees.
    fileTotal: Number.isSafeInteger(v.fileTotalMicros) && v.fileTotalMicros !== totalMicros ? microsOr(v.fileTotalMicros) : null,
    delegation: v.delegation === true,
    stateProblem: SPLIT_PROBLEMS.includes(v.stateProblem) ? v.stateProblem : null,
    state: st && {
      planId: splitPlanId(st.planId),
      writer: splitWord(st.writer) ?? "?",
      appliedAt: splitAt(st.appliedAt),
      validUntil: typeof st.validUntil === "string" ? splitAt(st.validUntil) : null,
      clamped: st.clamped === true,
      unallocated: microsOr(st.unallocated),
    },
    mismatch: v.mismatch === true,
    outsideEdit: normOutsideEdit(v.outsideEdit),
    expectedOther: normExpectedOther(v.expectedOther),
    historyBehind: normHistoryBehind(v.historyBehind),
    deploymentSpent: microsOr(spend.deployment),
    rows,
    log,
    refusals: c === null ? null : splitCountMap(c.refusals, SPLIT_REFUSALS),
    plans: c === null ? null : splitCountMap(c.plans, null),
  };
}
