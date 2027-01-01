/**
 * Spend's numbers, once (issues #1361 and #1312): the page and `GET /api/spend` both read `spendNumbers`, so a dashboard and the
 * console never give two amounts for one thing. PURE: the assembled payload in, numbers, ids and closed words out.
 *
 * THE MONEY RULE. Every sum of money carries `atLeast`, true where something that belongs in it is missing or could not be priced,
 * and `estimated`. Money nobody could price is null beside the count of its runs, never 0. What a plan carried at list price is a
 * field of its own and is in no paid sum, and so is what the credit that comes with a plan paid (issue #1606): it is in neither, and one
 * login's is never added to another's. A login is its id and its machine, never what a person called it.
 */
import { basename } from "node:path";
import { creditShut } from "@edgehero/pi-dispatch/plan-credit";
import { creditOfRow } from "./login-reach.mjs";

export const SPEND_API_VERSION = 1;
export const ZERO_TOUCH_API_VERSION = 1;
const amount = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** One sum of `paidOf`'s shape, `short` where the runs under it are not all read. */
export function moneyOf(row, short = false) {
  if (!row) return null;
  return {
    runs: count(row.runs), paidMicros: amount(row.paidMicros), atLeast: row.paidFloor === true || (row.paidUnpriced ?? 0) > 0 || short, estimated: row.paidEstimated === true, notPriced: count(row.paidUnpriced) ?? 0,
    planRuns: count(row.planRuns) ?? 0, planListMicros: amount(row.planListMicros) ?? 0, planListAtLeast: (row.planListUnknown ?? 0) > 0 || short,
    // Only once a credit paid for one, as in `paidOf`.
    ...(row.creditRuns > 0 ? { creditRuns: count(row.creditRuns), creditMicros: amount(row.creditMicros), creditAtLeast: short } : {}),
    // Issue #1843: only once another agent than pi ran some of `planRuns`, which have no list price.
    ...(row.agentRuns > 0 ? { agentRuns: count(row.agentRuns) } : {}),
  };
}

/**
 * The credit that comes with each login's plan, as its machine counts it now: `{ rows, unsaid }`, or null where that was not read. A count its
 * machine could not read is null in every amount but the whole, and `closed` is the word for why nothing is spent of it. `unsaid` are the
 * logins of which nobody can say whether they have one: their machine is "away" or does not say ("silent").
 */
export function creditsNow(status) {
  if (!Array.isArray(status?.connections) || status.state === "unavailable") return null;
  const rows = [], unsaid = [];
  for (const row of status.connections) {
    const said = creditOfRow(row, status.hosts), at = { login: row.id, machine: row.ownerHost, provider: row.provider };
    if (said.unsaid !== null) unsaid.push({ ...at, why: said.unsaid });
    if (said.credit === null) continue;
    const { credit } = said;
    rows.push({ ...at, amountMicros: credit.amount, spentMicros: credit.spent, setAsideMicros: credit.reserved, leftMicros: credit.left === null ? null : Math.max(0, credit.left), renews: credit.renews, fromMs: credit.start, renewsAtMs: credit.end, closed: creditShut(credit) });
  }
  return { rows, unsaid };
}

/** A run's place as a table names it: a repository by its name, a folder by its last part, or whole where `fullPaths` says so. */
export function placeOf(key, fullPaths = false) {
  if (typeof key !== "string") return { name: null, folder: false };
  const path = key.replace(/^(folder|local):/, "");
  if (path.startsWith("github:")) return { name: path.slice("github:".length), folder: false };
  const folder = path !== key || path.startsWith("/");
  return { name: folder && !fullPaths ? basename(path) || path : path, folder };
}

/**
 * Every number Spend draws of money and of what it delivered, or null where the payload has none (`paid` absent: the run records
 * were not read). `coverage.short` says that some of the range's runs are missing, and every sum over the range is then `atLeast`;
 * a day is only where it began before the records are whole, or where they were read in part. `lacking` is a caller's own word that the
 * range misses runs `short` does not speak of: a newer pi-dispatch's, which belong in the sums and in no day anybody can name.
 */
export function spendNumbers(p, { fullPaths = false, lacking = false } = {}) {
  const records = p?.records ?? null;
  const unread = records?.short === true;
  const short = unread || lacking;
  const wholeFrom = records === null ? null : records.partial ? Number.POSITIVE_INFINITY : records.fromMs;
  const paid = p?.paid ?? null;
  const rows = (list, name) => (Array.isArray(list) ? list.map((row) => ({ ...name(row), ...moneyOf(row, short) })) : null);
  const today = p?.spend?.today ?? null;
  const week = p?.spend?.week ?? null;
  const d = p?.delivered ?? null;
  // A day is short where it began before the records are whole; every day is, where they were read in part.
  const missing = (date) => wholeFrom !== null && Date.parse(`${date}T00:00:00Z`) < wholeFrom;
  // A day whose runs may be missing and that shows none is not known: "nothing was paid" is what nobody can say of it.
  const dayMoney = (day) => { const m = moneyOf(day, missing(day.date)); return m.runs === 0 && m.atLeast ? { ...m, paidMicros: null } : m; };
  const heldToday = amount((p?.spend?.daily ?? []).find((day) => day.today === true)?.heldMicros);
  // A day that began before the outcomes do, or since a run nobody followed, or, for one project, on which something was merged that
  // nobody can say the project of: what was merged on it is known only as far as it was seen, and none seen is not known.
  const mergedOn = (date) => {
    if (!d?.byDay) return { merged: null };
    const seen = d.byDay[date] ?? 0, from = Date.parse(`${date}T00:00:00Z`);
    const unsure = (Number.isFinite(d.followedFromMs) && from < d.followedFromMs) || (Number.isFinite(d.missedFromMs) && from + 86_400_000 > d.missedFromMs) || (d.unplacedByDay?.[date] ?? 0) > 0;
    return !unsure ? { merged: seen } : seen === 0 ? { merged: null, mergedNotFollowed: true } : { merged: seen, mergedAtLeast: true };
  };
  const evidence = p?.allocation?.snapshot ?? null;
  const evidenceRead = evidence !== null && !evidence.newer && !evidence.corrupt;
  return {
    range: p?.window ?? null, project: p?.project || null,
    coverage: {
      // null: this machine's own files alone, whole as far as they go.
      fleet: records !== null, wholeFromMs: records !== null && Number.isFinite(records.fromMs) ? records.fromMs : null, short: unread,
      runsRead: paid !== null, plansRead: p?.plansUnread !== true, notReadNewer: count(p?.spend?.newerSkipped ?? p?.fold?.newerSkipped) ?? 0,
    },
    paid: moneyOf(paid?.window, short),
    today: today === null ? null : {
      usedMicros: amount(today.usedMicros), atLeast: today.usedFloor === true, estimated: today.usedEstimated === true, capMicros: amount(today.capMicros), capRead: today.usedSource !== "unknown-counter",
      endedMicros: amount(today.settledMicros), endedAtLeast: today.settledFloor === true || (today.unpriced ?? 0) > 0, heldMicros: amount(today.heldMicros), heldJobs: count(today.heldJobs), ofProject: typeof today.basis === "string" && today.basis.startsWith("project:"),
    },
    week: week === null ? null : { usedMicros: amount(week.usedMicros), capMicros: amount(week.capMicros), ofProject: week.projectFallback !== true && typeof week.basis === "string" && week.basis.startsWith("project:") },
    days: Array.isArray(p?.paidDays?.days) ? p.paidDays.days.map((day) => ({ date: day.date, today: day.today === true, ...dayMoney(day), heldMicros: !day.today ? 0 : heldToday, ...mergedOn(day.date) })) : null,
    delivered: d === null ? null : { state: d.state, merged: count(d.merged), priced: count(d.priced), costUnknown: count(d.costUnknown), costPerMergedMicros: amount(d.costPerMergedMicros), ...(d.creditPerMergedMicros > 0 ? { creditPerMergedMicros: amount(d.creditPerMergedMicros) } : {}), followedFromMs: d.followedFromMs ?? null, missedFromMs: d.missedFromMs ?? null, followedHere: d.followedHere !== false, costInPart: short || d.inDoubt === true, notKnown: count(d.notKnown), undated: count(d.undated), partial: d.partial === true, recordsGone: d.recordsGone === true, reasons: d.reasons ?? [] },
    byAutomation: rows(paid?.trigger, (r) => ({ row: Number.isSafeInteger(r.index) ? r.index + 1 : null, kind: r.key === "manual" || r.type === null ? r.key : r.type, key: r.key, label: r.label ?? null })),
    byRepository: rows(paid?.repository, (r) => { const at = placeOf(r.key, fullPaths); return { name: at.name, folder: at.folder, projects: (p?.repoProjects?.[r.key ?? "(no target)"] ?? []).filter((id) => typeof id === "string" && ID.test(id)) }; }),
    byModel: rows(paid?.model, (r) => ({ model: r.key })),
    // A plan's own calls are paid to nobody: runs and their list price, and no paid number.
    byPlan: Array.isArray(paid?.plan) ? paid.plan.map((r) => ({ plan: r.key, runs: count(r.runs), planListMicros: amount(r.planListMicros), planListAtLeast: (r.planListUnknown ?? 0) > 0 || short, ...(r.agentRuns > 0 ? { agentRuns: count(r.agentRuns) } : {}) })) : null,
    // Issue #1843: what another agent took of its own plan, in percent of each of its limits and at least; null where no run says. No field where no run was with one.
    ...(Array.isArray(paid?.agents) && paid.agents.length > 0 ? { agentUse: paid.agents.map((r) => ({ agent: r.agent, machine: r.host, runs: count(r.runs), unsaid: count(r.unsaid) ?? 0, used: r.used === null ? null : r.used.map(({ window, used }) => ({ window, percent: used })) })) } : {}),
    byLogin: Array.isArray(paid?.login) ? paid.login.map((r) => ({ login: r.key, machine: r.host, provider: r.provider, runs: count(r.runs), planListMicros: amount(r.planListMicros), planListAtLeast: (r.planListUnknown ?? 0) > 0 || short })) : null,
    byCredit: Array.isArray(paid?.credit) ? paid.credit.map((r) => ({ login: r.key, machine: r.host, runs: count(r.runs), creditMicros: amount(r.creditMicros), creditAtLeast: short })) : null,
    bySkill: rows(paid?.flow, (r) => ({ skill: r.key })),
    byProject: rows(paid?.project, (r) => ({ project: r.key })),
    // Issue #1716: what each project's work came to in 30 days, whatever the range is, by Outcomes' own report. A project nobody can say it of is null.
    mergedByProject: p?.deliveredByProject === undefined ? null : Object.fromEntries(Object.entries(p.deliveredByProject).filter(([id]) => ID.test(id)).map(([id, one]) => [id, { days: 30, merged: count(one.merged), atLeast: one.partial === true, eachMicros: amount(one.costPerMergedMicros), inPart: one.inDoubt === true || (one.costUnknown ?? 0) > 0 }])),
    skillDays: Array.isArray(p?.paidDays?.skills) ? p.paidDays.skills.map((s) => ({ skill: s.key, days: s.days.map((day) => ({ date: day.date, ...dayMoney(day) })) })) : null,
    // What the last portfolio snapshot gave its job (#1318): the numbers a plan was made from, not worked out again here.
    snapshot: !evidenceRead ? null : { at: evidence.at ?? null, projects: Object.fromEntries(Object.entries(evidence.projects ?? {}).filter(([id]) => ID.test(id)).map(([id, row]) => [id, { roadmap: row.roadmap ?? null, itemCost: row.itemCost ?? null, outcomes30d: row.outcomes30d ?? null }])) },
    lostCounters: Array.isArray(p?.lostCounters) ? p.lostCounters : [],
  };
}

/**
 * `GET /api/spend`'s body: the page's numbers under a version that only gains fields. An automation is its row and its kind, never
 * the words a person gave it, and a folder its last part, for every role: a dashboard's file is copied further than a page is. `credits` is
 * `creditsNow`'s, over what the machines published (`status`), null where that was not read.
 */
export function spendApi(p, status = null) {
  const { byAutomation, ...n } = spendNumbers(p);
  return { version: SPEND_API_VERSION, asOf: new Date(p.nowMs).toISOString(), money: "millionths of a US dollar", ...n, byAutomation: byAutomation?.map(({ label: _label, key: _key, ...row }) => row) ?? null, credits: creditsNow(status) };
}

/**
 * `GET /api/zero-touch`'s body, over the role's own view (`zeroTouchView`). A viewer's has no question group, and says none of them:
 * an empty list there would read as a deployment that asks nothing.
 */
export function zeroTouchApi(view, { role = "viewer" } = {}) {
  const { nowMs, groups = [], ungroupedRunIds = [], ...rest } = view;
  // A group's name is a person's own words, so it stays on the page.
  return { version: ZERO_TOUCH_API_VERSION, asOf: Number.isFinite(nowMs) ? new Date(nowMs).toISOString() : null, ...rest, ...(role === "operator" ? { groups: groups.map(({ name: _name, ...group }) => group), ungroupedRunIds } : {}) };
}
