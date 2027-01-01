/**
 * What Spend's pages and `/api/spend` add up beside the counters (issue #1361): what was paid and what plans carried by every way
 * a run can be grouped, and what was delivered in a window. PURE: the records, the outcome report and the clock are handed in.
 *
 * THE MONEY RULE. Paid is what was billed. What a plan carried is a list price nobody was billed for, a column of its own. A run
 * whose cost is not known is counted (`paidUnpriced`) and makes its sum a floor; it is never a zero. Each table's paid column adds
 * up to the window's own `paidOf`, which `spend-data.test.mjs` holds.
 *
 * A run that the credit of a plan paid for (issue #1606) was billed to nobody and is no plan's use: a table of its own, by the login whose
 * credit it was, and `creditRuns` and `creditMicros` on the other rows it counts in.
 */
import { DEPLOYMENT_WINDOWS, deploymentWindowsAt, dollarWindowFloors } from "@edgehero/pi-dispatch/dollar-budget";
import { paidOf, paidPartsOf, recordInstant } from "@edgehero/pi-dispatch/spend-money";
import { roleRefsOf } from "@edgehero/pi-dispatch/model-roles";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { projectKeyOf, repoKeyOf, whatIfRuns } from "./costs.mjs";
import { readableRecords } from "./newer-release.mjs";

/** The ways a run is grouped, in the order the Breakdown card draws them. */
export const PAID_DIMENSIONS = Object.freeze(["trigger", "repository", "model", "plan", "login", "credit", "flow", "project"]);
const byAmount = (a, b) => (b.paidMicros ?? -1) - (a.paidMicros ?? -1) || (b.planListMicros ?? 0) - (a.planListMicros ?? 0) || b.runs - a.runs || String(a.key).localeCompare(String(b.key));

const byName = (a, b) => String(a.key).localeCompare(String(b.key)) || String(a.host ?? "").localeCompare(String(b.host ?? ""));
const byList = (a, b) => b.planListMicros - a.planListMicros || b.runs - a.runs || byName(a, b);

/** Several `paidOf` sums of different runs as one, by its own rule: a cost that is not known is counted and makes the sum a floor, never a zero. */
export function paidSum(sums) {
  const add = (field) => sums.reduce((n, s) => n + (s[field] ?? 0), 0);
  const [runs, paidUnpriced, creditRuns, agentRuns] = [add("runs"), add("paidUnpriced"), add("creditRuns"), add("agentRuns")];
  return {
    runs, paidMicros: runs > 0 && paidUnpriced === runs ? null : add("paidMicros"), paidFloor: sums.some((s) => s.paidFloor === true), paidEstimated: sums.some((s) => s.paidEstimated === true), paidUnpriced,
    planRuns: add("planRuns"), planListMicros: add("planListMicros"), planListUnknown: add("planListUnknown"),
    ...(creditRuns > 0 ? { creditRuns, creditMicros: sums.some((s) => s.creditMicros === null) ? null : add("creditMicros") } : {}),
    ...(agentRuns > 0 ? { agentRuns } : {}),
  };
}

/**
 * One run's part in a view of a project's spend (issue #1328): `{ record, paid, models }`, `paid` its `paidOf` and `models` the same of each model
 * it asked, `[{ model, paid }]`, as `paidTables` splits a run between them. `model` is null where nobody can say which one.
 */
export function spendPartOf(record, opts) {
  const { creditRuns, creditMicros, ...paid } = paidOf([record], opts);
  const credited = creditRuns > 0;
  const models = new Map();
  for (const part of paidPartsOf(record, opts).models) {
    const name = part.key === null ? null : part.key.slice(part.key.indexOf("/") + 1);
    const model = UNNAMED_MODELS.includes(name) ? null : name;
    models.set(model, [...(models.get(model) ?? []), part]);
  }
  return {
    record, paid: { ...paid, ...(credited ? { creditRuns, creditMicros } : {}) },
    models: [...models].map(([model, parts]) => {
      const list = parts.reduce((n, p) => n + p.listMicros, 0);
      const unpriced = parts.some((p) => p.paidMicros === null);
      return { model, paid: { ...paid, paidMicros: unpriced ? null : parts.reduce((n, p) => n + p.paidMicros, 0), paidUnpriced: unpriced ? 1 : 0, planListMicros: list, planRuns: list > 0 || paid.agentRuns > 0 ? 1 : 0, planListUnknown: 0, ...(credited ? { creditRuns: 1, creditMicros: parts.reduce((n, p) => n + (p.creditMicros ?? 0), 0) } : {}) } };
    }),
  };
}
/** What a ledger calls the models past the eight it names, and a run whose model it was not told. */
const UNNAMED_MODELS = Object.freeze(["unknown", "other"]);

/** The groups of one way: `[{ key, label?, runs, ...paidOf }]`, most paid first. `key` is null for the runs that have none. */
function groupsOf(records, keyOf, opts) {
  const groups = new Map();
  for (const record of records) {
    const { key, ...named } = keyOf(record);
    if (!groups.has(key)) groups.set(key, { named, list: [] });
    groups.get(key).list.push(record);
  }
  return [...groups].map(([key, { named, list }]) => ({ key, ...named, ...paidOf(list, opts) })).sort(byAmount);
}

/**
 * `{ trigger, repository, model, plan, login, credit, flow, project }` over a window's records. A run that asked two models counts in both rows
 * of `model`, and its money is split between them. `plan` has no paid column: a plan's calls are billed to nobody. `login` is the
 * same by the login each run was on (issue #1605), for the runs whose record names one, and `credit` what each login's credit paid. `join` is
 * `attributeRunsToTriggers`' answer, or null where the triggers file was not read: then `trigger` is null, not empty.
 */
export function paidTables(records, { subscriptions = [], pricing, join = null } = {}) {
  const opts = { subscriptions, pricing };
  const { records: own } = readableRecords(records);
  const models = new Map();
  const plans = new Map();
  const logins = new Map();
  const credits = new Map();
  // A login is one machine's own: two machines may each have one of the same id.
  const loginRow = (rows, part, blank) => { const at = `${part.host}\n${part.key}`; if (!rows.has(at)) rows.set(at, { key: part.key, host: part.host, ...blank }); return rows.get(at); };
  for (const record of own) {
    const parts = paidPartsOf(record, opts);
    const single = paidOf([record], opts);
    for (const part of parts.models) {
      const row = models.get(part.key) ?? { key: part.key, runs: 0, paidMicros: 0, paidFloor: false, paidEstimated: false, paidUnpriced: 0, planRuns: 0, planListMicros: 0, planListUnknown: 0 };
      row.runs++;
      if (part.paidMicros === null) row.paidUnpriced++;
      else row.paidMicros += part.paidMicros;
      row.paidFloor ||= single.paidFloor;
      row.paidEstimated ||= single.paidEstimated;
      row.planListMicros += part.listMicros;
      if (part.listMicros > 0 || part.agentPlan) row.planRuns++;
      if (part.agentPlan) row.agentRuns = (row.agentRuns ?? 0) + 1;
      if (part.creditMicros !== undefined) { row.creditRuns = (row.creditRuns ?? 0) + 1; row.creditMicros = (row.creditMicros ?? 0) + part.creditMicros; }
      models.set(part.key, row);
    }
    for (const part of parts.plans) {
      const row = plans.get(part.key) ?? { key: part.key, runs: 0, planListMicros: 0, planListUnknown: 0 };
      row.runs++;
      row.planListMicros += part.listMicros;
      if (single.planListUnknown > 0) row.planListUnknown++;
      if (part.agentPlan) row.agentRuns = (row.agentRuns ?? 0) + 1;
      plans.set(part.key, row);
    }
    for (const part of parts.logins ?? []) {
      const row = loginRow(logins, part, { provider: part.provider, runs: 0, planListMicros: 0, planListUnknown: 0 });
      row.runs++;
      row.planListMicros += part.listMicros;
      if (single.planListUnknown > 0) row.planListUnknown++;
    }
    for (const part of parts.credits ?? []) {
      const row = loginRow(credits, part, { runs: 0, creditMicros: 0 });
      row.runs++;
      row.creditMicros += part.creditMicros;
    }
  }
  for (const row of models.values()) if (row.paidUnpriced === row.runs) row.paidMicros = null;
  const triggerOf = (record) => { const t = join.byJobId[record.jobId] ?? { key: "manual", index: null, type: null, label: null }; return { key: t.key, index: t.index, type: t.type, label: t.label }; };
  return {
    trigger: join === null ? null : groupsOf(own, triggerOf, opts),
    repository: groupsOf(own, (r) => ({ key: repoKeyOf(r) }), opts),
    model: [...models.values()].sort(byAmount),
    plan: [...plans.values()].sort(byList),
    login: [...logins.values()].sort(byList),
    credit: [...credits.values()].sort((a, b) => b.creditMicros - a.creditMicros || b.runs - a.runs || byName(a, b)),
    flow: groupsOf(own, (r) => ({ key: typeof r.flow === "string" && r.flow !== "" ? r.flow : null }), opts),
    project: groupsOf(own, (r) => ({ key: projectKeyOf(r) }), opts),
  };
}

/**
 * The window's money by UTC day, and each skill's: `{ days: [{ date, today, ...paidOf }], skills: [{ key, days }] }`, every day of the
 * window in both, one with no run as nothing paid. A run counts on the day it ended, as in `paidOf`'s window.
 */
export function paidByDay(records, { sinceMs, nowMs, subscriptions = [], pricing }) {
  const opts = { subscriptions, pricing };
  const { records: own } = readableRecords(records);
  const dates = [];
  for (let at = Math.floor(sinceMs / DAY_MS) * DAY_MS; at <= nowMs; at += DAY_MS) dates.push(utcDay(at));
  const daysOf = (list) => {
    const by = new Map(dates.map((date) => [date, []]));
    for (const r of list) by.get(utcDay(recordInstant(r)))?.push(r);
    return dates.map((date) => ({ date, today: date === utcDay(nowMs), ...paidOf(by.get(date), opts) }));
  };
  const skills = new Map();
  for (const r of own) { const key = typeof r.flow === "string" && r.flow !== "" ? r.flow : null; if (!skills.has(key)) skills.set(key, []); skills.get(key).push(r); }
  return { days: daysOf(own), skills: [...skills].map(([key, list]) => ({ key, days: daysOf(list) })) };
}

/** How long the days are that Spend sets beside the ones before them (issue #1724). */
export const CHANGE_MS = 7 * 86_400_000;
/**
 * How much more or less was paid in the 7 days to `nowMs` than in the 7 before, and what made most of it (issue #1724): `{ nowMicros, beforeMicros, moreMicros, runsBefore, most }`, or null where
 * nobody can say, since a sum of either is too low: a run whose cost is not known, or one known in part. PAID DOLLARS ONLY: what a plan or its credit carried is in none of them.
 *
 * `most` is the one automation that made at least half of the difference, in its own direction, `{ index, label, moreMicros }`: `moreMicros` may pass the whole difference where others went the other way.
 * Null where no one automation did, or where the triggers file was not read.
 */
export function paidChange(records, { nowMs, subscriptions = [], pricing, join = null }) {
  const at = (from, to) => records.filter((r) => { const t = recordInstant(r); return t >= from && t < to; });
  const [now, before] = [at(nowMs - CHANGE_MS, nowMs + 1), at(nowMs - 2 * CHANGE_MS, nowMs - CHANGE_MS)].map((own) => paidTables(own, { subscriptions, pricing, join }));
  const sum = (tables) => paidSum(tables.project);
  const [a, b] = [sum(now), sum(before)];
  if ([a, b].some((s) => s.paidMicros === null || s.paidFloor || s.paidUnpriced > 0)) return null;
  const moreMicros = a.paidMicros - b.paidMicros;
  const was = new Map((before.trigger ?? []).map((row) => [row.key, row]));
  const rows = [...(now.trigger ?? []), ...(before.trigger ?? []).filter((row) => !now.trigger.some((r) => r.key === row.key)).map((row) => ({ ...row, paidMicros: 0 }))];
  const moved = rows.filter((row) => Number.isInteger(row.index)).map((row) => ({ index: row.index, label: row.label, moreMicros: row.paidMicros - (was.get(row.key)?.paidMicros ?? 0) }));
  const most = moved.filter((row) => Math.sign(row.moreMicros) === Math.sign(moreMicros) && Math.abs(row.moreMicros) * 2 >= Math.abs(moreMicros)).sort((x, y) => Math.abs(y.moreMicros) - Math.abs(x.moreMicros) || x.index - y.index)[0] ?? null;
  return { nowMicros: a.paidMicros, beforeMicros: b.paidMicros, moreMicros, runsBefore: b.runs, most: moreMicros === 0 ? null : most };
}

const DAY_MS = 86_400_000;
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * What was merged in a window, from a 90 day outcome report (`readOutcomes`): `{ state, merged, priced, billedMicros,
 * costPerMergedMicros, costUnknown, inDoubt, notKnown, undated, byDay, passByDay, lastDay, partial, reasons }`. `lastDay` is when each of the last 24 hours was merged (#1724). `passByDay` is how many of a day were merged at the first pass, and of how many that is not known. A pull request counts on the day it was merged.
 * One whose last look read nothing is `notKnown`, never merged and never not merged. The cost of one is the mean over the merged
 * ones with a known cost, null where there is none; `costUnknown` are the others, and `inDoubt` is true where a run nobody followed
 * may be missing from one that has a cost. `followedFromMs` is the instant the report reaches back to where the window begins before it, else null: of a day before it nobody can say that nothing was merged. `missedFromMs` is when
 * the first run nobody followed ended, else null: what it opened may have been merged on any day since. `recordsGone` is true where a
 * run's own record is gone and what it opened was, or may have been, merged in the window: its project and its cost are not known. The
 * numbers are short of it, a reason and `unplacedByDay` (those merges by day), only where they are one project's, for it may be its
 * own: over every project a merge counts without its run's record. `followedHere` is false where this
 * machine follows none of its runs. `state` other than `ready` has no number.
 */
export function deliveredIn(report, { sinceMs, nowMs, project = null }) {
  if (!report || report.state !== "ready") return { state: report?.state ?? "unavailable", merged: null, priced: null, billedMicros: null, costPerMergedMicros: null, costUnknown: null, inDoubt: null, notKnown: null, undated: null, byDay: null, recordsGone: false, unplacedByDay: null, followedFromMs: null, missedFromMs: null, followedHere: report?.followedHere !== false, partial: true, reasons: report?.coverage?.reasons ?? [] };
  const own = project === null ? null : new Set(report.rows.filter((r) => r.project === project).map((r) => r.pull));
  const pulls = report.pulls.filter((p) => own === null || own.has(p.key));
  const all = pulls.filter((p) => p.delivery === "merged");
  const merged = all.filter((p) => p.mergedAt !== null && p.mergedAt >= sinceMs && p.mergedAt <= nowMs);
  const priced = merged.filter((p) => p.billedMicros !== null);
  const billedMicros = priced.reduce((n, p) => n + p.billedMicros, 0);
  // What plans' included credits paid of the same ones (#1606), beside what was billed: such work is no change that cost $0.00.
  const creditMicros = priced.reduce((n, p) => n + (p.creditMicros ?? 0), 0);
  const byDay = {};
  const passByDay = {};
  for (const p of merged) byDay[utcDay(p.mergedAt)] = (byDay[utcDay(p.mergedAt)] ?? 0) + 1;
  for (const p of merged) if (p.firstPass !== false) { const day = (passByDay[utcDay(p.mergedAt)] ??= { yes: 0, unknown: 0 }); day[p.firstPass === true ? "yes" : "unknown"]++; }
  const notKnown = pulls.filter((p) => p.unread).length;
  const undated = all.filter((p) => p.mergedAt === null).length;
  // The report's own reasons but those a number here already says, and its start where the window begins before it.
  const reasons = report.coverage.reasons.filter((r) => !["window-cut", "costs-unknown", "touches-unknown", "outcomes-unread", "run-records-missing"].includes(r));
  // A run whose record is gone matters here only where what it opened was, or may have been, merged in these days; and to one project
  // only where no other run on the same pull request says whose it is, its own or another's.
  const byKey = new Map(report.pulls.map((p) => [p.key, p]));
  const placed = new Set(own === null ? [] : report.rows.filter((r) => r.recorded && r.pull !== null).map((r) => r.pull));
  const lost = report.rows.filter((r) => !r.recorded && !placed.has(r.pull));
  const lostPulls = [...new Set(lost.map((r) => r.pull))].filter((key) => key !== null).map((key) => byKey.get(key));
  const lostMerged = lostPulls.filter((p) => p.delivery === "merged" && p.mergedAt !== null && p.mergedAt >= sinceMs && p.mergedAt <= nowMs);
  const recordsGone = lostMerged.length > 0 || lostPulls.some((p) => (p.delivery === "merged" ? p.mergedAt === null : p.unread)) || lost.some((r) => r.pull === null && r.unread);
  if (recordsGone && own !== null) reasons.push("run-records-missing");
  const unplacedByDay = {};
  if (own !== null) for (const p of lostMerged) unplacedByDay[utcDay(p.mergedAt)] = (unplacedByDay[utcDay(p.mergedAt)] ?? 0) + 1;
  if (sinceMs < report.coverage.fromMs) reasons.push("window-cut");
  return {
    state: "ready", merged: merged.length, priced: priced.length, billedMicros: priced.length > 0 ? billedMicros : null, costPerMergedMicros: priced.length > 0 ? Math.round(billedMicros / priced.length) : null,
    ...(creditMicros > 0 ? { creditPerMergedMicros: Math.round(creditMicros / priced.length) } : {}),
    costUnknown: merged.length - priced.length, inDoubt: priced.some((p) => p.costInDoubt === true), notKnown, undated, byDay, passByDay, lastDay: merged.map((p) => p.mergedAt).filter((at) => at > nowMs - 86_400_000).sort((a, b) => a - b), recordsGone, unplacedByDay, followedFromMs: sinceMs < report.coverage.fromMs ? report.coverage.fromMs : null, missedFromMs: report.coverage.unfollowedFromMs ?? null, followedHere: report.followedHere !== false, partial: reasons.length > 0 || notKnown > 0 || undated > 0, reasons,
  };
}

/** A run that ended this recently is left out: the counter and the records are two reads, and its money may be in only one. */
const LOST_MARGIN_MS = 60_000;

/**
 * The deployment's counters that hold less than the readable runs settled in them: `[{ window, holdsMicros, atLeastMicros,
 * capMicros }]`. Only lost history explains one (doctor's `dollars.window-reset`, over every machine's runs in place of one's).
 * `atLeastMicros` is a floor whatever is missing from `records`, so a window is never named wrongly, and may be missed. `valkey` is
 * the tag of the Valkey the counters were read from: a run that another one counted says nothing of these.
 */
export function lostCounters({ records, windows, valkey, nowMs }) {
  const { records: own } = readableRecords(records);
  const seen = own.filter((r) => recordInstant(r) <= nowMs - LOST_MARGIN_MS);
  if (seen.length === 0 || typeof valkey !== "string") return [];
  const at = deploymentWindowsAt(nowMs);
  const buckets = Object.fromEntries(DEPLOYMENT_WINDOWS.map((w) => [w, at[w].bucket]));
  const floors = [...new Set(seen.map((r) => r.host))].map((host) => dollarWindowFloors(seen, { host, valkey, buckets }));
  return DEPLOYMENT_WINDOWS.flatMap((window) => {
    const row = (windows ?? []).find((r) => r.ledger === "deployment" && r.window === window);
    if (!row || !Number.isSafeInteger(row.counterMicros)) return [];
    const atLeastMicros = floors.reduce((n, f) => n + f[window], 0);
    return atLeastMicros > row.counterMicros ? [{ window, holdsMicros: row.counterMicros, atLeastMicros, capMicros: row.capMicros ?? null }] : [];
  });
}

/** The models a triggers document gives a role or a pool, in any scope, each once: what a person has chosen here already (issue #1716). */
export function modelsInUse({ modelRoles = {}, modelPools = {} } = {}) {
  const refs = [...Object.values(modelRoles).flatMap((scope) => Object.values(scope).flatMap(roleRefsOf)), ...Object.values(modelPools).flatMap((scope) => Object.values(scope).flatMap((pool) => pool.candidates))];
  return [...new Set(refs)];
}

/**
 * What the paid runs among `records` would have cost on the cheapest of `refs` (issue #1716): `{ model, usd, originalUsd, runs, paidRuns, compared }`.
 * Runs on a plan or on its credit are left out, for nobody was billed them and "not $X" would be untrue. `model` is null where none of
 * them can be priced, and the answer is null where no run was paid. A model without a price of its own is not compared: $0.00 is not what it costs.
 */
export function cheapestInUse({ refs, records, pricing, subscriptions = [] }) {
  const paid = readableRecords(records).records.filter((record) => { const sum = paidOf([record], { subscriptions, pricing }); return sum.paidMicros > 0 && !(sum.planRuns > 0); });
  if (paid.length === 0) return null;
  const answers = refs.flatMap((ref) => {
    const target = splitModelEntry(ref);
    if (target === null) return [];
    const { usd, originalUsd, runs } = whatIfRuns({ records: paid, target: { provider: target.provider, id: target.model }, pricing });
    return runs === 0 || !(usd > 0) ? [] : [{ model: ref, usd, originalUsd, runs }];
  }).sort((a, b) => b.runs - a.runs || a.usd - b.usd || a.model.localeCompare(b.model));
  return { ...(answers[0] ?? { model: null, usd: null, originalUsd: null, runs: 0 }), paidRuns: paid.length, compared: answers.length };
}
