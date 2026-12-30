/**
 * What the Outcomes page draws (issue #1308, `REQ-RUN-OUTCOMES`): the worker's one report (`readOutcomes`), narrowed to what the page
 * asked for. PURE: nothing here counts a pull request again, so a number is the reader's own on every page.
 *
 * WHO READS WHAT. The records hold no text, so an operator and a viewer read the same numbers and rows. An agent token reads the
 * numbers and the runs, and no repository: its split by repository is left out, a page narrowed to one has no number (`withheld`), and a
 * row's task and repository are left out too.
 */
import { outcomeModelOf } from "@edgehero/pi-dispatch/outcomes";
import { outcomeKey } from "./words.mjs";

export const OUTCOME_DAYS = Object.freeze([7, 30, 90]);
/** The splits the page offers, in its order: the reader's dimension by the word a person reads. */
export const OUTCOME_SPLITS = Object.freeze([["project", "Project"], ["repository", "Repository"], ["trigger", "Automation"], ["flow", "Skill"], ["model", "Model"], ["forge", "Forge"]]);
/** How many runs one page of the list draws. */
export const OUTCOME_ROWS = 25;
/** How many of the newest runs the page itself names. */
export const OUTCOMES_NEWEST = 4;
const newestFirst = (a, b) => b.endedAt - a.endedAt || (a.runId < b.runId ? -1 : 1);

const merged = (p) => p?.delivery === "merged";
/** Whether a run, by its record, completed and left its branch as it was. One that stopped to ask did not complete, and a change nobody read is not no change. */
export const leftNoChange = (record, change) => change === "none" && outcomeKey(record?.outcome, record?.reason) === "completed";
/** Each number a person can open, by the runs that stand behind it: `(row, its pull request or null)`. */
export const OUTCOME_SHOWS = Object.freeze({
  pulls: (_row, p) => p !== null,
  merged: (_row, p) => merged(p),
  closed: (_row, p) => p?.delivery === "closed",
  open: (_row, p) => p?.delivery === "open",
  "first-pass": (_row, p) => merged(p) && p.firstPass === true,
  "no-touch": (_row, p) => merged(p) && p.touched === false,
  "no-change": (row) => leftNoChange(row, row.change),
  reverted: (_row, p) => merged(p) && p.after === "reverted",
  "checks-failed": (_row, p) => merged(p) && p.after === "checks-failed",
  stable: (_row, p) => merged(p) && p.after === "stable",
  "no-cost": (_row, p) => merged(p) && p.billedMicros === null,
});
/**
 * The reasons that are said of one number beside it, and those that make no count short: a window that begins where the records do is
 * whole from there on, which the page says. Every other reason means a run or a pull request may be missing from every count.
 */
const NOT_SHORT = Object.freeze(["window-cut", "costs-unknown", "touches-unknown", "pull-requests-cut"]);
/** Whether a run may be missing from every count of a report, by the reasons it or one of its groups gives: the one rule of every page. */
export const outcomesShort = (reasons) => (Array.isArray(reasons) ? reasons : []).some((r) => !NOT_SHORT.includes(r));

/**
 * How many pull requests merged in each week (issue #1710): `{ rows: [{ from, n }], before, undated }`, `starts` the weeks' first moments, the oldest
 * first. `before` counts those merged before the first week and `undated` those whose time was not kept: neither is in a bar, and a page says so.
 */
function mergedByWeek(pulls, starts) {
  const got = pulls.filter(merged);
  return { rows: starts.map((from, i) => ({ from, n: got.filter((p) => Number.isFinite(p.mergedAt) && p.mergedAt >= from && (i + 1 === starts.length || p.mergedAt < starts[i + 1])).length })), before: got.filter((p) => Number.isFinite(p.mergedAt) && p.mergedAt < starts[0]).length, undated: got.filter((p) => !Number.isFinite(p.mergedAt)).length };
}

/** Whether what a page is narrowed to is not this reader's to ask: nothing is read then, and no number of a wider question stands in. */
export const outcomesWithheld = (query, role) => role === "agent" && typeof query?.repository === "string";

const nothing = (state, { days, followedHere }) => ({ state, days, followedHere, coverage: null, short: true, totals: null, onPulls: null, by: null, list: null });

/**
 * `{ state, days, followedHere, coverage, short, totals, names, onPulls, by, list }`. `state` is the reader's (`ready`, `off`, `not-started`,
 * `unavailable`), or `withheld` (`outcomesWithheld`); any but `ready` has no number at all. `short` says that a run may be missing from every count. `by` is
 * `{ dimension, rows }`, `rows` null for a reader who may not have that split, and a row of `recorded` false the runs whose record is gone; `list` the runs behind one number (`query.show`) or
 * all of them, newest first, `weeks` is the last weeks' (`outcomesByWeek`) or null, and `newest` the last runs whatever number is open. `list` is `{ show, runs, pulls, part, parts, rows }`, each row with its pull request's own facts. With `starts`
 * (the first moments of weeks, the oldest first) `mergedWeeks` says how many merged in each. With `dashboard`
 * (`GET /api/outcomes`) it gives `splits`, every split's rows but the repositories', and no run and no name.
 */
export function outcomesView(report, { query = {}, role = "viewer", names = [], dashboard = false, starts = null } = {}) {
  const days = OUTCOME_DAYS.includes(query.days) ? query.days : OUTCOME_DAYS[0];
  const followedHere = report?.followedHere !== false;
  if (outcomesWithheld(query, role)) return nothing("withheld", { days, followedHere: true });
  if (report === null || report === undefined || report.state !== "ready") return nothing(["off", "not-started"].includes(report?.state) ? report.state : "unavailable", { days, followedHere });
  const { coverage: c } = report;
  const whole = {
    state: "ready", days, followedHere,
    coverage: { fromMs: c.fromMs, toMs: c.toMs, cut: c.reasons.includes("window-cut"), reasons: [...c.reasons], unfollowed: c.unfollowed, unfollowedFromMs: c.unfollowedFromMs ?? null, elsewhere: c.elsewhere ?? [] },
    short: outcomesShort(c.reasons),
    totals: report.totals,
    // How many of the runs worked on a pull request at all.
    onPulls: report.rows.filter((row) => row.pull !== null).length,
    ...(starts === null ? {} : { mergedWeeks: mergedByWeek(report.pulls, starts) }),
  };
  if (dashboard) {
    const { project, trigger, flow, model, forge } = report.groups;
    return { ...whole, splits: { project, trigger: trigger.map((g) => ({ ...g, ...placeOfAutomation(g.key, names) })), flow, model, forge } };
  }
  const agent = role === "agent";
  const split = OUTCOME_SPLITS.some(([key]) => key === query.by) ? query.by : OUTCOME_SPLITS[0][0];
  const label = (key) => names.find((n) => n.key === key) ?? null;
  const groups = agent && split === "repository" ? null : report.groups[split].map((g) => ({ ...g, ...(split === "trigger" && label(g.key) !== null ? { label: label(g.key).label, index: label(g.key).index } : {}) }));
  const pulls = new Map(report.pulls.map((p) => [p.key, p]));
  const show = Object.hasOwn(OUTCOME_SHOWS, query.show ?? "") ? query.show : null;
  const behind = report.rows.map((row) => ({ row, pull: row.pull === null ? null : pulls.get(row.pull) ?? null })).filter(({ row, pull }) => show === null || OUTCOME_SHOWS[show](row, pull)).sort((a, b) => b.row.endedAt - a.row.endedAt || (a.row.runId < b.row.runId ? -1 : 1));
  const parts = Math.max(1, Math.ceil(behind.length / OUTCOME_ROWS));
  const part = Math.min(Number.isSafeInteger(query.part) && query.part > 0 ? query.part : 1, parts);
  return {
    ...whole,
    names: names.map(({ key, label: words, index }) => ({ key, label: words, index })),
    by: { dimension: split, rows: groups },
    weeks: report.weeks ?? null,
    newest: [...report.rows].sort(newestFirst).slice(0, OUTCOMES_NEWEST).map((row) => rowOf(row, row.pull === null ? null : pulls.get(row.pull) ?? null, agent)),
    list: {
      show, runs: behind.length, pulls: new Set(behind.map(({ row }) => row.pull).filter((key) => key !== null)).size, part, parts,
      rows: behind.slice((part - 1) * OUTCOME_ROWS, part * OUTCOME_ROWS).map(({ row, pull }) => rowOf(row, pull, agent)),
    },
  };
}

function rowOf(row, pull, agent) {
  return {
    runId: row.runId, endedAt: row.endedAt, outcome: row.outcome, reason: row.reason, change: row.change, unread: row.unread, pending: row.pending, project: row.project, forge: row.forge,
    kind: row.forge, target: agent ? null : row.target, checks: row.checks, checksEditable: row.checksEditable, review: row.review, billedMicros: row.billedMicros, notionalMicros: row.notionalMicros, ...(row.creditMicros > 0 ? { creditMicros: row.creditMicros } : {}),
    delivery: row.delivery,
    pull: pull === null ? null : { number: pull.number, repo: agent ? null : pull.repo, delivery: pull.delivery, unread: pull.unread, firstPass: pull.firstPass, after: pull.after, mergedBy: pull.mergedBy },
  };
}

/** How many of a count, and whether it is a floor: a zero nobody can vouch for is null, which a page says as "not known". */
export const outcomeCount = (n, floor) => ({ n: floor && n === 0 ? null : n, atLeast: floor && n > 0 });

// ---- the same numbers for a dashboard ------------------------------------------------------------------------------------------

export const OUTCOMES_API_VERSION = 1;

/** An automation as `GET /api/spend` names one: its row in the triggers file and its kind, never its name or a schedule's id. One that is gone from the file keeps the row its run recorded. */
function placeOfAutomation(key, names) {
  const now = names.find((n) => n.key === key);
  if (now !== undefined) return { row: now.index + 1, kind: now.type ?? null };
  const row = /^rule:(\d+)$/.exec(key ?? "");
  return { row: row === null ? null : Number(row[1]) + 1, kind: key?.startsWith("cron:") ? "cron" : null };
}

/**
 * One card's numbers. The floors are the page's (`outcomeNumbers`): `n` is null where a zero is not known, `atLeast` marks a count
 * something may be missing from, `of` says how many a share or a mean is over, and `notKnown` how many merged ones it leaves out.
 */
function numbersForDashboard(n, short) {
  const count = (v) => outcomeCount(v, short);
  const ofMerged = (v, notKnown) => ({ ...outcomeCount(v, short || notKnown > 0), notKnown });
  const decided = n.merged + n.closedUnmerged;
  return {
    runs: count(n.runs), completed: count(n.completed), noChange: count(n.noChange), runsNotRead: n.unread,
    pullRequests: count(n.pullRequests), merged: count(n.merged), closedUnmerged: count(n.closedUnmerged), open: count(n.open), pullRequestsNotRead: n.pullRequests - decided - n.open,
    mergeShare: { share: n.mergeShare, of: decided },
    firstPass: { share: n.firstPassShare, of: n.merged - n.firstPassUnknown, notKnown: n.firstPassUnknown },
    timeToMerge: { medianMs: n.timeToMergeMs, of: n.merged - n.timeToMergeUnknown, notKnown: n.timeToMergeUnknown },
    costPerMerged: { paidMicros: n.costPerMergedMicros, planListMicros: n.notionalPerMergedMicros, ...(n.creditPerMergedMicros > 0 ? { includedCreditMicros: n.creditPerMergedMicros } : {}), of: n.merged - n.costUnknown, notKnown: n.costUnknown, inPart: short || n.costInDoubt > 0 },
    mergedNoTouch: ofMerged(n.mergedNoTouch, n.touchUnknown),
    reverted: ofMerged(n.reverted, n.afterUnknown), checksFailed: ofMerged(n.checksFailed, n.afterUnknown), stable: ofMerged(n.stable, n.afterUnknown), watching: count(n.watching),
  };
}

/**
 * `GET /api/outcomes`'s body (issue #1312), over `outcomesView`'s `dashboard` view: the page's numbers and every split but the
 * repositories', one body for every role. No run, repository, pull request, task or name is in it: the page keeps repositories from an
 * agent's token, which reads this too. Any `state` but `ready` has null in place of every number.
 */
export function outcomesApi(view, { nowMs, project = null } = {}) {
  const { state, days, followedHere, short } = view;
  const ready = state === "ready";
  const rows = (dimension, name) => (ready ? view.splits[dimension].map((g) => ({ ...name(g), recorded: g.recorded, ...numbersForDashboard(g, short) })) : null);
  const c = view.coverage;
  return {
    version: OUTCOMES_API_VERSION, asOf: new Date(nowMs).toISOString(), money: "millionths of a US dollar", range: days, project, state, followedHere,
    coverage: ready ? { fromMs: c.fromMs, toMs: c.toMs, cut: c.cut, short, reasons: c.reasons, runsNotFollowed: c.unfollowed, notFollowedFromMs: c.unfollowedFromMs, elsewhere: c.elsewhere } : null,
    totals: ready ? { ...numbersForDashboard(view.totals, short), runsOnPullRequests: outcomeCount(view.onPulls, short) } : null,
    byProject: rows("project", (g) => ({ project: g.key })),
    byAutomation: rows("trigger", (g) => ({ row: g.row, kind: g.kind })),
    bySkill: rows("flow", (g) => ({ skill: g.key })),
    byModel: rows("model", (g) => { const { model, agent } = outcomeModelOf(g.key); return { model, ...(agent === null ? {} : { agent }) }; }),
    byForge: rows("forge", (g) => ({ forge: g.key })),
  };
}
