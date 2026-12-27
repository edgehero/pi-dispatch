/**
 * What a project's work delivered (issue #1363), as the Projects list, a project's Overview and its own views count it: the one report
 * of `readOutcomes` (issue #1308) over 30 days, read once for every project. READS ONLY, and asks no forge.
 *
 * WHO READS IT. The numbers, the closed words, the commits and the times are every role's, as they are on a run's page. Who merged a
 * pull request is a person's name: it is on no row here.
 *
 * WHAT IS NOT KNOWN IS SAID. `deliveredOf` answers null only for a report that could not be read; a project of which nothing was
 * followed has zeros, and one whose numbers may be short is `partial`.
 */
import { DELIVERED_NUMBERS } from "./project-facts.mjs";
import { OUTCOME_AFTER_WORDS as AFTER_WORDS } from "./console/outcome-words.mjs";
import { outcomesShort } from "./outcomes-view.mjs";

/** The days a project's page counts: one of Outcomes' own three, so its page for these days has the same numbers. */
export const DELIVERED_DAYS = 30;

/** The outcomes' closed words as a view's cells say them: what followed a merge in the words of a run's page and Outcomes' list. */
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export const OUTCOME_DELIVERY_WORDS = Object.freeze({ open: "Open", merged: "Merged", closed: "Closed unmerged", moved: "Moved on without it", none: "No pull request", unknown: "Not known" });
export const OUTCOME_AFTER_WORDS = Object.freeze(Object.fromEntries(Object.entries(AFTER_WORDS).map(([key, words]) => [key, cap(words)])));
export const OUTCOME_CHANGE_WORDS = Object.freeze({ none: "Changed nothing", pushed: "Pushed a change", unknown: "Not known" });

/** What of a report a page calls it: `ready`, `off`, `not-started` or `unread`. */
export const deliveredState = (report) => (["ready", "off", "not-started"].includes(report?.state) ? report.state : "unread");

/** When the records of a report begin, where that is inside the days asked for; else null. */
const cutFromOf = (report) => (report.coverage.reasons.includes("window-cut") ? report.coverage.fromMs : null);

/**
 * Every project's numbers, as plain data for a page: `{ state, partial, cutFromMs, projects: { [id]: numbers } }`. Numbers alone, every
 * role's. `partial` says that a run may be missing from every count, by Outcomes' own rule (`outcomesShort`); `cutFromMs` is when the
 * records begin where that is later than the days asked for, from which on they are whole, and null where they reach back that far.
 */
export function deliveredOf(report) {
  const state = deliveredState(report);
  if (state !== "ready") return { state, partial: false, cutFromMs: null, projects: {} };
  const projects = {};
  for (const g of report.groups.project) if (typeof g.key === "string") projects[g.key] = { ...Object.fromEntries(DELIVERED_NUMBERS.map((k) => [k, g[k]])), ...(g.creditPerMergedMicros > 0 ? { creditPerMergedMicros: g.creditPerMergedMicros } : {}), partial: outcomesShort(g.reasons) };
  return { state, partial: outcomesShort(report.coverage.reasons), cutFromMs: cutFromOf(report), projects };
}

/** One project's followed runs, newest first, each with what became of its pull request: a view's rows (`project-view-sources.mjs`). */
export function outcomeRowsOf(report, project) {
  const state = deliveredState(report);
  if (state !== "ready") return { state, rows: [] };
  const pulls = new Map(report.pulls.map((p) => [p.key, p]));
  const own = report.rows.filter((r) => r.project === project);
  const rows = own.map((r) => {
    const p = r.pull === null ? null : pulls.get(r.pull) ?? null;
    return { runId: r.runId, endedAt: r.endedAt, target: r.target, repository: r.repository, flow: r.flow, trigger: r.trigger, model: r.model, change: r.change, delivery: p?.delivery ?? r.delivery, after: p?.after ?? null, firstPass: p?.firstPass ?? null, pull: p === null ? null : { repo: p.repo, number: p.number }, mergedAt: p?.mergedAt ?? null };
  }).sort((a, b) => b.endedAt - a.endedAt);
  const short = outcomesShort(report.coverage.reasons) || outcomesShort(report.groups.project.find((g) => g.key === project)?.reasons);
  return { state: short ? "partial" : "read", cutFromMs: cutFromOf(report), rows };
}
