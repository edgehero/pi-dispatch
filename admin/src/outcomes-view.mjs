/**
 * What the Outcomes page draws (issue #1308, `REQ-RUN-OUTCOMES`): the worker's one report (`readOutcomes`), narrowed to what the page
 * asked for. PURE: nothing here counts a pull request again, so a number is the reader's own on every page.
 *
 * WHO READS WHAT. The records hold no text, so an operator and a viewer read the same numbers and rows. An agent token reads the
 * numbers and the runs, and no repository: its split by repository is left out, a page narrowed to one has no number (`withheld`), and a
 * row's task and repository are left out too.
 */
import { outcomeKey } from "./words.mjs";

export const OUTCOME_DAYS = Object.freeze([7, 30, 90]);
/** The splits the page offers, in its order: the reader's dimension by the word a person reads. */
export const OUTCOME_SPLITS = Object.freeze([["project", "Project"], ["repository", "Repository"], ["trigger", "Automation"], ["flow", "Skill"], ["model", "Model"], ["forge", "Forge"]]);
/** How many runs one page of the list draws. */
export const OUTCOME_ROWS = 25;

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

/** Whether what a page is narrowed to is not this reader's to ask: nothing is read then, and no number of a wider question stands in. */
export const outcomesWithheld = (query, role) => role === "agent" && typeof query?.repository === "string";

const nothing = (state, { days, followedHere }) => ({ state, days, followedHere, coverage: null, short: true, totals: null, onPulls: null, by: null, list: null });

/**
 * `{ state, days, followedHere, coverage, short, totals, names, onPulls, by, list }`. `state` is the reader's (`ready`, `off`, `not-started`,
 * `unavailable`), or `withheld` (`outcomesWithheld`); any but `ready` has no number at all. `short` says that a run may be missing from every count. `by` is
 * `{ dimension, rows }`, `rows` null for a reader who may not have that split, and a row of `recorded` false the runs whose record is gone; `list` the runs behind one number (`query.show`) or
 * all of them, newest first, `{ show, runs, pulls, part, parts, rows }`, each row with its pull request's own facts.
 */
export function outcomesView(report, { query = {}, role = "viewer", names = [] } = {}) {
  const days = OUTCOME_DAYS.includes(query.days) ? query.days : OUTCOME_DAYS[0];
  const followedHere = report?.followedHere !== false;
  if (outcomesWithheld(query, role)) return nothing("withheld", { days, followedHere: true });
  if (report === null || report === undefined || report.state !== "ready") return nothing(["off", "not-started"].includes(report?.state) ? report.state : "unavailable", { days, followedHere });
  const agent = role === "agent";
  const split = OUTCOME_SPLITS.some(([key]) => key === query.by) ? query.by : OUTCOME_SPLITS[0][0];
  const label = (key) => names.find((n) => n.key === key) ?? null;
  const groups = agent && split === "repository" ? null : report.groups[split].map((g) => ({ ...g, ...(split === "trigger" && label(g.key) !== null ? { label: label(g.key).label, index: label(g.key).index } : {}) }));
  const pulls = new Map(report.pulls.map((p) => [p.key, p]));
  const show = Object.hasOwn(OUTCOME_SHOWS, query.show ?? "") ? query.show : null;
  const behind = report.rows.map((row) => ({ row, pull: row.pull === null ? null : pulls.get(row.pull) ?? null })).filter(({ row, pull }) => show === null || OUTCOME_SHOWS[show](row, pull)).sort((a, b) => b.row.endedAt - a.row.endedAt || (a.row.runId < b.row.runId ? -1 : 1));
  const parts = Math.max(1, Math.ceil(behind.length / OUTCOME_ROWS));
  const part = Math.min(Number.isSafeInteger(query.part) && query.part > 0 ? query.part : 1, parts);
  const { coverage: c } = report;
  return {
    state: "ready", days, followedHere,
    coverage: { fromMs: c.fromMs, toMs: c.toMs, cut: c.reasons.includes("window-cut"), reasons: [...c.reasons], unfollowed: c.unfollowed, unfollowedFromMs: c.unfollowedFromMs ?? null, elsewhere: c.elsewhere ?? [] },
    short: c.reasons.some((r) => !NOT_SHORT.includes(r)),
    totals: report.totals,
    names: names.map(({ key, label: words, index }) => ({ key, label: words, index })),
    // How many of the runs worked on a pull request at all.
    onPulls: report.rows.filter((row) => row.pull !== null).length,
    by: { dimension: split, rows: groups },
    list: {
      show, runs: behind.length, pulls: new Set(behind.map(({ row }) => row.pull).filter((key) => key !== null)).size, part, parts,
      rows: behind.slice((part - 1) * OUTCOME_ROWS, part * OUTCOME_ROWS).map(({ row, pull }) => rowOf(row, pull, agent)),
    },
  };
}

function rowOf(row, pull, agent) {
  return {
    runId: row.runId, endedAt: row.endedAt, outcome: row.outcome, reason: row.reason, change: row.change, unread: row.unread, pending: row.pending, project: row.project, forge: row.forge,
    kind: row.forge, target: agent ? null : row.target, checks: row.checks, checksEditable: row.checksEditable, review: row.review, billedMicros: row.billedMicros, notionalMicros: row.notionalMicros,
    delivery: row.delivery,
    pull: pull === null ? null : { number: pull.number, repo: agent ? null : pull.repo, delivery: pull.delivery, unread: pull.unread, firstPass: pull.firstPass, after: pull.after, mergedBy: pull.mergedBy },
  };
}

/** How many of a count, and whether it is a floor: a zero nobody can vouch for is null, which a page says as "not known". */
export const outcomeCount = (n, floor) => ({ n: floor && n === 0 ? null : n, atLeast: floor && n > 0 });
