/**
 * What each model delivered on the same work (issue #1313, Spend > Models), and what the numbers advise. PURE: the outcome report
 * (`readOutcomes`, 90 days), the run records and the clock are handed in, and nothing here writes, asks a forge or picks a model.
 *
 * ONLY THE SAME WORK IS COMPARED. A group is one automation's random pool, where chance gave each model its runs (`randomized`), or
 * one role with one skill in one scope of the role map, where it did not. A pool's runs count while they drew from the models it has now: one that drew from
 * another set is counted beside the table (`otherPool`) and is in no row. A pool that many automations share (issue #1683) is a group for each of
 * them, since each does other work, and has no total. Its review, which opens no pull request, has its runs alone.
 *
 * A PULL REQUEST COUNTS FOR THE MODEL THAT PUSHED TO IT FIRST, with every run on it, in its cost too. REJECTED: counting it for each
 * model that worked on it, as `computeOutcomes` splits by model, since a repair by the stronger model would then raise the weaker
 * one's merges and lower its own; and leaving out one that two models worked on, which takes the hard ones out of every row.
 *
 * UNKNOWN IS NEVER ZERO. With no outcome report a row has its runs, turns and time and no share (`pulls` null); a merged one with no
 * known cost is out of the mean and counted (`costUnknown`), and where a run nobody followed may be missing from a cost
 * (`costInDoubt`) it is drawn and advises nothing.
 *
 * A RUN IS ONE RUN, also when a recovery ended it: the attempt it was handed over from has a record of its own, which is no run
 * here, and what it spent and how long it took are the run's.
 */
import { createHash } from "node:crypto";
import { outcomeCostOf, outcomeModelKey, outcomeModelOf } from "@edgehero/pi-dispatch/outcomes";
import { recordedAgent } from "@edgehero/pi-dispatch/run-history";
import { OUTCOME_UNFOLLOWED_PURPOSES } from "@edgehero/pi-dispatch/outcome-record";
import { MODEL_ROLE_RE } from "@edgehero/pi-dispatch/model-roles";
import { SKILL_NAME_RE } from "@edgehero/pi-dispatch/flow-gate";
import { modelSelectionProblem, modelSelectionShares, modelSelectionWeight, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { isProjectId } from "@edgehero/pi-dispatch/projects";
import { recordCreditMicros } from "./costs.mjs";
import { readableRecords } from "./newer-release.mjs";

const DAY = 86_400_000;
/** The ranges the page takes, the first its default. */
export const COMPARISON_DAYS = Object.freeze([30, 90]);
/** Fewer merged or closed pull requests than this, and a model's shares are not compared. */
export const COMPARE_AT_LEAST = 10;
/** The bar an advice passes (accepted by the owner on 9 Dec), drawn on the page from these. */
export const ADVICE_BAR = Object.freeze({ decided: 20, sharePointsLower: 5, cheaperPercent: 15, sharePointsHigher: 10 });
export const COMPARISON_LIMITS = Object.freeze({ groups: 128, models: 16, weightMax: 100 });
const RANDOM_WHYS = Object.freeze(["random", "random-subscription-limit"]);

const refOf = (record) => { const ref = `${record?.provider}/${record?.model}`; return splitModelEntry(ref) ? ref : null; };
const endOf = (record) => Date.parse(record?.endedAt ?? "");
const median = (values) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : Math.round((sorted[i - 1] + sorted[i]) / 2);
};
const share = (part, whole) => (whole > 0 ? part / whole : null);
const sameSet = (a, b) => a.length === b.length && a.every((ref) => b.includes(ref));

/** The attempts that ended by handing their run to a recovery. */
const HANDED_OVER = Object.freeze(["recovery-enqueued", "recovery-superseded"]);
const runOf = (record) => (typeof record.recoveryOf === "string" && record.recoveryOf !== "" ? record.recoveryOf : record.jobId);

/** One model's numbers over its runs, each with the attempts before it, and the pull requests that count for it; `pulls` null where no outcome could be read. */
function rowOf(ref, records, pulls, attemptsOf) {
  // A number of the whole run, or none where one attempt's is not known.
  const whole = (read) => records.map((r) => attemptsOf(r).map(read)).filter((parts) => parts.every((v) => Number.isFinite(v) && v >= 0)).map((parts) => parts.reduce((n, v) => n + v, 0));
  // A run that an included credit paid any attempt of is no run of $0 (#1606): it is counted beside the middle one, never in it.
  const onCredit = (r) => attemptsOf(r).some((one) => recordCreditMicros(one) !== null), creditRuns = records.filter(onCredit).length;
  const costs = whole((r) => (recordCreditMicros(r) !== null ? NaN : outcomeCostOf(r).billed ?? NaN));
  const turns = whole((r) => (Number.isSafeInteger(r.turns) ? r.turns : NaN));
  const times = whole((r) => endOf(r) - Date.parse(r.startedAt ?? ""));
  const own = {
    ref, runs: records.length, completed: records.filter((r) => r.outcome === "completed").length,
    paidPerRunMicros: median(costs), paidRuns: costs.length, ...(creditRuns > 0 ? { creditRuns } : {}), medianTurns: median(turns), turnRuns: turns.length, medianMs: median(times), timedRuns: times.length,
  };
  if (pulls === null) return { ...own, pulls: null };
  const merged = pulls.filter((p) => p.delivery === "merged");
  const closed = pulls.filter((p) => p.delivery === "closed").length;
  const passes = merged.filter((p) => p.firstPass !== null);
  const priced = merged.filter((p) => p.billedMicros !== null);
  const after = (word) => merged.filter((p) => p.after === word).length;
  const touches = merged.filter((p) => p.touched !== null);
  const decided = merged.length + closed;
  const looked = after("stable") + after("reverted") + after("checks-failed");
  const sum = (key) => priced.reduce((n, p) => n + (p[key] ?? 0), 0);
  return {
    ...own,
    pulls: {
      opened: pulls.length, merged: merged.length, closed, decided, mergeShare: share(merged.length, decided), notKnown: pulls.filter((p) => p.unread).length,
      firstPass: passes.filter((p) => p.firstPass).length, firstPassOf: passes.length, firstPassShare: share(passes.filter((p) => p.firstPass).length, passes.length),
      sentBack: pulls.filter((p) => p.runs.length > 1).length, sentBackShare: share(pulls.filter((p) => p.runs.length > 1).length, pulls.length),
      stood: after("stable"), stoodOf: looked, stoodShare: share(after("stable"), looked), reverted: after("reverted"), checksFailed: after("checks-failed"),
      paidPerMergedMicros: priced.length > 0 ? Math.round(sum("billedMicros") / priced.length) : null,
      listPerMergedMicros: priced.length > 0 ? Math.round((sum("billedMicros") + sum("notionalMicros") + sum("creditMicros")) / priced.length) : null,
      ...(sum("creditMicros") > 0 ? { creditPerMergedMicros: Math.round(sum("creditMicros") / priced.length) } : {}),
      pricedOf: priced.length, costUnknown: merged.length - priced.length, costInDoubt: merged.filter((p) => p.costInDoubt === true).length,
      touched: touches.filter((p) => p.touched).length, touchedOf: touches.length, touchedShare: share(touches.filter((p) => p.touched).length, touches.length),
      enough: decided >= COMPARE_AT_LEAST,
    },
  };
}

/**
 * What a merged one took of a person's money: what was paid, and what the credit that comes with a plan paid (issue #1606). That credit is an
 * amount that ends, so work on it is no more free than work on a key, and no model is called cheaper for it.
 */
const spentPerMerged = (pulls) => pulls.paidPerMergedMicros + (pulls.creditPerMergedMicros ?? 0);

/** Whether `a` is better than `b` by the bar: `"cheaper"`, `"better"` or null. A cost nobody knows, one of part of the merged ones, or one that may lack a run passes no bar. */
export function beats(a, b, bar = ADVICE_BAR) {
  const [x, y] = [a?.pulls, b?.pulls];
  if (!x || !y || x.decided < bar.decided || y.decided < bar.decided) return null;
  if (x.paidPerMergedMicros === null || y.paidPerMergedMicros === null || x.costUnknown > 0 || y.costUnknown > 0 || x.costInDoubt > 0 || y.costInDoubt > 0) return null;
  // In whole points of the counts, so no rounding of a share decides (58 of 72 against 15 of 26).
  const points = (100 * (x.merged * y.decided - y.merged * x.decided)) / (x.decided * y.decided);
  const [spentX, spentY] = [spentPerMerged(x), spentPerMerged(y)];
  if (points >= -bar.sharePointsLower && spentX < spentY && spentX * 100 <= spentY * (100 - bar.cheaperPercent)) return "cheaper";
  if (points >= bar.sharePointsHigher && spentX <= spentY) return "better";
  return null;
}

/** The row that beats `base` most clearly: the cheapest, then the one merged most. */
function bestOver(base, rows) {
  const won = rows.filter((row) => row !== base).map((row) => ({ row, by: beats(row, base) })).filter((x) => x.by !== null);
  return won.sort((a, b) => spentPerMerged(a.row.pulls) - spentPerMerged(b.row.pulls) || b.row.pulls.mergeShare - a.row.pulls.mergeShare || a.row.ref.localeCompare(b.row.ref))[0] ?? null;
}

/**
 * What an advice stands on, for an editor opened from it to find it again: the group, the range and the two rows' own counts and
 * costs. Not the whole table: a run that ends elsewhere in a busy group would ask everyone who reads the page to start over.
 */
function adviceDigest(advice, days) {
  const facts = (row) => [row.ref, row.pulls.merged, row.pulls.decided, row.pulls.paidPerMergedMicros, ...(row.pulls.creditPerMergedMicros > 0 ? [row.pulls.creditPerMergedMicros] : [])];
  return createHash("sha256").update(JSON.stringify([advice.kind, advice.group, days, facts(advice.to), facts(advice.from), advice.weights ?? null])).digest("hex");
}

/**
 * A pool's weights after one step: the beaten model's halved, or where it weighs 1 already the better one's doubled. One step, so
 * every model goes on being drawn and the next look has numbers of all of them. Null where the pool has no step left.
 */
function steppedWeights(selection, from, to) {
  const now = Object.fromEntries(selection.candidates.map((ref) => [ref, modelSelectionWeight(selection, ref)]));
  // A model two agents run (issue #1778) keeps a share with each of them.
  const least = Object.keys(selection.agents?.[from] ?? { one: 1 }).length;
  if (now[from] > least) return { ...now, [from]: Math.max(least, Math.floor(now[from] / 2)) };
  return now[to] * 2 <= COMPARISON_LIMITS.weightMax ? { ...now, [to]: now[to] * 2 } : null;
}

/** Whether a group can judge `ref`: that model and another one each have enough pull requests there. */
const judges = (g, ref) => { const enough = (row) => row.pulls !== null && row.pulls.decided >= ADVICE_BAR.decided; return g.rows.some((row) => row.ref === ref && enough(row)) && g.rows.some((row) => row.ref !== ref && enough(row)); };

/**
 * What the numbers advise of the shared pools (issue #1683), at most one a pool: the model beaten most clearly somewhere. Where it is beaten for
 * every automation that can judge it, and those are more than one or the pool has no other, the pool itself moves one step (`change`).
 * Else the automation where it is beaten gets a copy without it (`own`), and the others keep the pool as it is.
 */
function sharedAdvice(groups) {
  const by = new Map();
  for (const g of groups.filter((one) => one.part === "work")) { const key = `${g.shared.scope}:${g.shared.name}`; by.set(key, [...(by.get(key) ?? []), g]); }
  return [...by.values()].flatMap((of) => {
    const beaten = of.flatMap((g) => g.rows.map((from) => ({ g, from, won: bestOver(from, g.rows) }))).filter((x) => x.won !== null)
      .sort((a, b) => spentPerMerged(b.from.pulls) - spentPerMerged(a.from.pulls) || a.from.pulls.mergeShare - b.from.pulls.mergeShare)[0];
    if (beaten === undefined) return [];
    const { g, from, won } = beaten, ref = from.ref, able = of.filter((one) => judges(one, ref));
    const said = { shared: g.shared, group: g.group, index: g.index, flow: g.flow, randomized: true, by: won.by, to: won.row, from, able: able.length, uses: of.length };
    const everywhere = able.every((one) => bestOver(one.rows.find((row) => row.ref === ref), one.rows) !== null) && (able.length > 1 || of.length === 1);
    if (everywhere) {
      const weights = steppedWeights(g.selection, ref, won.row.ref);
      return weights === null ? [] : [{ kind: "shared-change", ...said, weights }];
    }
    const others = g.rows.filter((row) => row.ref !== ref && row.pulls !== null);
    return g.selection.candidates.length < 2 ? [] : [{ kind: "shared-own", ...said, without: ref, others: { models: others.length, merged: others.reduce((n, row) => n + row.pulls.merged, 0), decided: others.reduce((n, row) => n + row.pulls.decided, 0) } }];
  });
}

/**
 * `{ state, days, sinceMs, followedFromMs, historyShort, unreadRuns, groups, advice }`. `state` is the outcome report's (`ready`, `off`,
 * `not-started`, `unavailable`); `followedHere` false where this console's own machine follows none of its runs; `unreadRuns` true where no run could be read at all. `entries` are the triggers file's rows as
 * `{ index, type, id, run }`, `join` is `attributeRunsToTriggers`' `byJobId`, `roles` the role map's rows (`{ scope, role, model }`).
 */
export function compareModels({ report = null, records = null, unread = false, wholeFromMs = null, pools = [], join = {}, roles = [], now, days = COMPARISON_DAYS[0] } = {}) {
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("compareModels requires the caller's clock");
  if (!COMPARISON_DAYS.includes(days)) throw new TypeError("days must be 30 or 90");
  const sinceMs = now - days * DAY;
  const state = report?.state ?? "unavailable";
  const ready = state === "ready";
  if (!Array.isArray(records)) return { state, days, sinceMs, followedFromMs: null, historyShort: true, unreadRuns: true, costsUncertain: false, groups: [], advice: [] };
  const byId = new Map(readableRecords(records).records.filter((r) => typeof r?.jobId === "string").map((r) => [r.jobId, r]));
  const ended = [...byId.values()].filter((r) => refOf(r) !== null && r.canary === undefined && !OUTCOME_UNFOLLOWED_PURPOSES.includes(r.purpose) && Number.isInteger(r.exitCode) && endOf(r) <= now);
  const worked = ended.filter((r) => !HANDED_OVER.includes(r.reason));
  const handed = new Map();
  for (const r of ended) if (HANDED_OVER.includes(r.reason)) handed.set(runOf(r), [...(handed.get(runOf(r)) ?? []), r]);
  const attemptsOf = (r) => [r, ...(handed.get(runOf(r)) ?? [])];
  const change = new Map((ready ? report.rows : []).map((row) => [row.runId, row.change]));
  // The run whose model a pull request counts for: the first on it that may have pushed, by the report's own order. One whose first
  // run is on no record counts for nobody.
  const byOpener = new Map();
  for (const pull of ready ? report.pulls : []) {
    const opener = pull.runs.find((id) => change.get(id) !== "none");
    if (change.has(opener) && byId.has(opener)) byOpener.set(opener, [...(byOpener.get(opener) ?? []), pull]);
  }
  const rowsOf = (own, extra = []) => {
    const by = new Map(extra.map((ref) => [ref, []]));
    // Issue #1778: the same model with another agent is a row of its own, `agent` its name.
    for (const r of own) { const key = outcomeModelKey(refOf(r), r.agent); by.set(key, [...(by.get(key) ?? []), r]); }
    return [...by].map(([key, list]) => { const { model: ref, agent } = outcomeModelOf(key); return { ...rowOf(ref, list, ready ? list.flatMap((r) => byOpener.get(r.jobId) ?? []) : null, attemptsOf), ...(agent === null ? {} : { agent }) }; }).slice(0, COMPARISON_LIMITS.models);
  };
  const recent = worked.filter((r) => endOf(r) >= sinceMs);

  // Reviews are followed by no outcome, so they are beside the runs above, and their record names no automation: their pool and their skill tell them.
  const reviews = [...byId.values()].filter((r) => r.purpose === "merge-review" && refOf(r) !== null && Number.isInteger(r.exitCode) && endOf(r) <= now && endOf(r) >= sinceMs);
  const drawnOf = (pool) => (pool.part === "review" ? reviews.filter((r) => r.modelSelection?.pool === pool.shared.name && r.flow === pool.flow) : recent.filter((r) => join[r.jobId]?.index === pool.index)).filter((r) => RANDOM_WHYS.includes(r.modelWhy));
  // Where an automation meets more than one version of a pool, a run counts for the one its project draws from (issue #1683).
  // A review's record names no project, so its versions are counted together, and the page says so.
  const scopesOf = (pool) => (pool.shared === undefined ? [] : pools.filter((one) => one.index === pool.index && one.part === pool.part && one.shared?.name === pool.shared.name).map((one) => one.shared.scope));
  const itsVersion = (r, pool) => {
    const scopes = scopesOf(pool);
    return scopes.length < 2 || pool.part === "review" || (scopes.includes(r.project) ? r.project : "default") === pool.shared.scope;
  };
  const poolGroups = pools.filter((pool) => modelSelectionProblem(pool.selection) === null).slice(0, COMPARISON_LIMITS.groups).map((pool) => {
    const drawn = drawnOf(pool).filter((r) => itsVersion(r, pool));
    const told = pool.part !== "review" || scopesOf(pool).length < 2 && pools.filter((one) => one.part === "review" && one.shared.name === pool.shared.name && one.flow === pool.flow).every((one) => one.index === pool.index);
    const own = drawn.filter((r) => sameSet(r.modelSelection?.candidates ?? [], pool.selection.candidates) && pool.selection.candidates.includes(refOf(r)));
    const week = own.filter((r) => endOf(r) >= now - 7 * DAY);
    return {
      kind: "pool", group: pool.shared === undefined ? `pool:${pool.index}` : `pool:${pool.index}:${pool.part}:${pool.shared.scope}:${pool.shared.name}`, ...(pool.shared === undefined ? {} : { shared: { name: pool.shared.name, scope: pool.shared.scope }, part: pool.part, ...(told ? {} : { together: true }) }), index: pool.index, flow: pool.flow ?? null, randomized: true, otherPool: drawn.length - own.length,
      draws7: Object.fromEntries(pool.selection.candidates.map((ref) => [ref, week.filter((r) => refOf(r) === ref).length])),
      rows: rowsOf(own, pool.selection.candidates), selection: pool.selection,
    };
  });

  // A project that says another model for the role does its own work with it, so its runs are a group of their own.
  const scopeOf = (r) => (roles.some((x) => x.role === r.modelRole && x.scope === r.project) ? r.project : "default");
  const byRole = new Map();
  for (const r of recent) {
    if (!MODEL_ROLE_RE.test(r.modelRole ?? "") || !SKILL_NAME_RE.test(r.flow ?? "")) continue;
    const at = { role: r.modelRole, flow: r.flow, scope: scopeOf(r) };
    const group = `role:${at.role}:${at.flow}:${at.scope}`;
    byRole.set(group, { ...at, own: [...(byRole.get(group)?.own ?? []), r] });
  }
  const roleGroups = [...byRole].map(([group, { own, ...at }]) => ({ kind: "role", group, ...at, randomized: false, rows: rowsOf(own).sort((a, b) => b.runs - a.runs || a.ref.localeCompare(b.ref)) }))
    .filter((g) => g.rows.length > 1).sort((a, b) => a.group.localeCompare(b.group)).slice(0, COMPARISON_LIMITS.groups);

  const advice = [];
  const advise = (item) => advice.push({ ...item, digest: adviceDigest(item, days) });
  // An advice weighs one model against another, so it looks at pi's rows alone: another agent's draw from another limit, and no share of a model moves between two agents by itself.
  const own = (g) => (g.rows.every((row) => row.agent === undefined) ? g : { ...g, rows: g.rows.filter((row) => row.agent === undefined) });
  if (ready) {
    for (const g of poolGroups.filter((one) => one.shared === undefined).map(own)) {
      // One step a pool: the model beaten most clearly, by the one that beats it.
      const beaten = g.rows.map((from) => ({ from, won: bestOver(from, g.rows) })).filter((x) => x.won !== null)
        .sort((a, b) => spentPerMerged(b.from.pulls) - spentPerMerged(a.from.pulls) || a.from.pulls.mergeShare - b.from.pulls.mergeShare)[0];
      const weights = beaten ? steppedWeights(g.selection, beaten.from.ref, beaten.won.row.ref) : null;
      if (weights === null) continue;
      const moved = g.selection.candidates.find((ref) => weights[ref] !== modelSelectionWeight(g.selection, ref));
      const shareOf = (selection) => modelSelectionShares(selection).find((x) => x.ref === moved).share;
      advise({ kind: "pool", group: g.group, index: g.index, flow: g.flow, randomized: true, by: beaten.won.by, to: beaten.won.row, from: beaten.from, weights, moved, weight: weights[moved], shareWas: shareOf(g.selection), shareNew: shareOf({ strategy: "random", candidates: g.selection.candidates, weights }) });
    }
    for (const item of sharedAdvice(poolGroups.filter((one) => one.shared !== undefined).map(own))) advise(item);
    for (const g of roleGroups.map(own)) {
      const ref = roles.find((r) => r.role === g.role && r.scope === g.scope)?.model ?? null;
      const from = g.rows.find((row) => row.ref === ref);
      const won = from ? bestOver(from, g.rows) : null;
      if (won) advise({ kind: "role", group: g.group, role: g.role, flow: g.flow, scope: g.scope, randomized: false, by: won.by, to: won.row, from });
    }
  }
  const short = unread || (wholeFromMs !== null && wholeFromMs > sinceMs) || (ready && report.coverage.reasons.some((r) => ["runs-not-followed", "run-history-partial", "run-history-unavailable"].includes(r)))
    // The report reaches back 90 days: a run whose record is gone is missing from these days only where it ended in them.
    || (ready && report.rows.some((row) => !row.recorded && row.endedAt >= sinceMs));
  return {
    state, followedHere: report?.followedHere !== false, days, sinceMs, followedFromMs: ready && report.coverage.fromMs > sinceMs ? report.coverage.fromMs : null, historyShort: short, historyFromMs: wholeFromMs !== null && wholeFromMs > sinceMs ? wholeFromMs : null, unreadRuns: false,
    // Whether a model that has enough to be compared has a cost too uncertain to advise on, so the page can say why nothing is advised.
    costsUncertain: [...poolGroups, ...roleGroups].some((g) => g.rows.some((r) => r.pulls !== null && r.pulls.decided >= ADVICE_BAR.decided && (r.pulls.costUnknown > 0 || r.pulls.costInDoubt > 0))),
    groups: [...poolGroups.map(({ selection: _selection, ...g }) => g), ...roleGroups], advice,
  };
}

const usd = (micros) => `$${(micros / 1e6).toFixed(2)}`;
/** One side of an advice in words: "merged 58 of 72 at $0.00 paid each", and "and $0.42 of included credit" where a plan's paid a part. */
export const deliveredWords = (row) => `merged ${row.pulls.merged} of ${row.pulls.decided} at ${usd(row.pulls.paidPerMergedMicros)} paid each${row.pulls.creditPerMergedMicros > 0 ? ` and ${usd(row.pulls.creditPerMergedMicros)} of included credit` : ""}`;

/** The comparison an edit was opened from, for its preview: both sides with their counts, and that chance did not hand out the runs. */
export const comparisonLines = (advice, days) => [
  `pi advises this from ${days} days of runs of ${advice.flow}: ${advice.to.ref} ${deliveredWords(advice.to)}, ${advice.from.ref} ${deliveredWords(advice.from)}.`,
  ...(advice.randomized ? [] : ["These runs were not handed out by chance, so part of the difference may be the work."]),
];

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
/** The comparison as an agent's tool gives it (`dispatch_models`): closed words, model references and whole numbers. No tool can adopt one. */
export function comparisonForAgent(comparison) {
  if (comparison === null || typeof comparison !== "object") return null;
  const model = (ref) => (splitModelEntry(ref) ? ref : null);
  const row = (r) => ({
    ref: model(r.ref), ...(recordedAgent(r.agent) === null ? {} : { agent: r.agent }), runs: count(r.runs), completed: count(r.completed), paidPerRunMicros: count(r.paidPerRunMicros), paidRuns: count(r.paidRuns), ...(r.creditRuns > 0 ? { creditRuns: count(r.creditRuns) } : {}), medianTurns: count(r.medianTurns), medianMs: count(r.medianMs),
    pulls: r.pulls === null ? null : Object.fromEntries([...["opened", "merged", "closed", "decided", "notKnown", "firstPass", "firstPassOf", "sentBack", "stood", "stoodOf", "reverted", "checksFailed", "paidPerMergedMicros", "listPerMergedMicros", "costUnknown", "costInDoubt", "touched", "touchedOf"].map((key) => [key, count(r.pulls[key])]), ...(r.pulls.creditPerMergedMicros > 0 ? [["creditPerMergedMicros", count(r.pulls.creditPerMergedMicros)]] : []), ["enough", r.pulls.enough === true]]),
  });
  const about = (g) => ({ kind: ["pool", "shared-change", "shared-own"].includes(g.kind) ? g.kind : "role", ...(g.shared ? { pool: MODEL_ROLE_RE.test(g.shared.name) ? g.shared.name : null, part: g.part === "review" ? "review" : "work", ...(g.together === true ? { together: true } : {}) } : {}), index: count(g.index), role: MODEL_ROLE_RE.test(g.role ?? "") ? g.role : null, scope: g.kind === "role" && (g.scope === "default" || isProjectId(g.scope)) ? g.scope : g.shared && (g.shared.scope === "default" || isProjectId(g.shared.scope)) ? g.shared.scope : null, flow: SKILL_NAME_RE.test(g.flow ?? "") ? g.flow : null, randomized: g.randomized === true });
  return {
    state: ["ready", "off", "not-started"].includes(comparison.state) ? comparison.state : "unavailable", days: count(comparison.days), partial: comparison.historyShort === true || comparison.followedFromMs !== null, unreadRuns: comparison.unreadRuns === true, costsUncertain: comparison.costsUncertain === true,
    comparedFrom: COMPARE_AT_LEAST, bar: { ...ADVICE_BAR },
    groups: comparison.groups.map((g) => ({ ...about(g), rows: g.rows.map(row) })),
    advice: comparison.advice.map((a) => ({ ...about(a), by: a.by === "better" ? "better" : "cheaper", from: model(a.from.ref), to: model(a.to.ref), ...(a.kind === "shared-own" ? { without: model(a.without) } : {}), ...(a.kind === "pool" || a.kind === "shared-change" ? { weights: Object.fromEntries(Object.entries(a.weights).filter(([ref]) => model(ref)).map(([ref, w]) => [ref, count(w)])), ...(a.kind === "pool" ? { moved: model(a.moved) } : {}) } : {}) })),
  };
}
