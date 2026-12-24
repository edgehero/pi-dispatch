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
import { deploymentFacts } from "@edgehero/pi-dispatch/capacity-cli";
import { outcomesEnabled } from "@edgehero/pi-dispatch/config";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { readOutcomes } from "@edgehero/pi-dispatch/outcomes";
import { DELIVERED_NUMBERS } from "./project-facts.mjs";

/** The days a project's page counts, and how long one report is kept for every project, page and tab. */
export const DELIVERED_DAYS = 30;
export const DELIVERED_KEEP_MS = 60_000;
/** How long a read that failed, or was cut short, stands before the next reader asks again. */
export const DELIVERED_RETRY_MS = 5_000;

/** The outcomes' closed words as a page says them. */
export const OUTCOME_DELIVERY_WORDS = Object.freeze({ open: "Open", merged: "Merged", closed: "Closed unmerged", moved: "Moved on without it", none: "No pull request", unknown: "Not known" });
export const OUTCOME_AFTER_WORDS = Object.freeze({ watching: "Being watched", stable: "Held", reverted: "Reverted", "checks-failed": "Checks failed after it", unknown: "Not known" });
export const OUTCOME_CHANGE_WORDS = Object.freeze({ none: "Changed nothing", pushed: "Pushed a change", unknown: "Not known" });

/** The deployment's report, or null where it could not be asked for. */
export async function readProjectOutcomes({ url, env = process.env, now = Date.now, redisFn = makeRedisClient, timeoutMs = 2_500, fs } = {}) {
  const facts = await deploymentFacts(env);
  if (facts.problem) return null;
  let enabled = true;
  try { enabled = outcomesEnabled(env); } catch { /* a value the worker refuses to start with: what is kept is still read */ }
  let redis = null;
  try {
    parseConnection(url, { failFast: true });
    redis = redisFn(url);
    redis.on?.("error", () => {});
    return await readOutcomes({ redis, logsDir: facts.logsDir, retentionDays: facts.retentionDays, localHost: facts.localHost, indexMax: facts.runMirrorMaxRuns, now, windowDays: DELIVERED_DAYS, timeoutMs, enabled, ...(fs ? { fs } : {}) });
  } catch {
    return null;
  } finally {
    try { redis?.disconnect?.(); } catch { /* already closed */ }
  }
}

/** `read()` kept for every reader: a good report `DELIVERED_KEEP_MS`, one that failed `DELIVERED_RETRY_MS`, and one read at a time. */
export function makeProjectOutcomes({ read, now = Date.now }) {
  let held = null;
  let running = null;
  return () => {
    const at = now();
    if (held !== null && at >= held.at && at < held.at + (held.report === null || held.report.state === "unavailable" ? DELIVERED_RETRY_MS : DELIVERED_KEEP_MS)) return Promise.resolve(held.report);
    running ??= Promise.resolve().then(read).catch(() => null).then((report) => { held = { at, report }; return report; }).finally(() => { running = null; });
    return running;
  };
}

/** What of a report a page calls it: `ready`, `off`, `not-started` or `unread`. */
export const deliveredState = (report) => (["ready", "off", "not-started"].includes(report?.state) ? report.state : "unread");

/** Every project's numbers, as plain data for a page: `{ state, partial, projects: { [id]: numbers } }`. Numbers alone, every role's. */
export function deliveredOf(report) {
  const state = deliveredState(report);
  if (state !== "ready") return { state, partial: false, projects: {} };
  const projects = {};
  for (const g of report.groups.project) if (typeof g.key === "string") projects[g.key] = { ...Object.fromEntries(DELIVERED_NUMBERS.map((k) => [k, g[k]])), partial: g.partial === true };
  return { state, partial: report.coverage.partial === true, projects };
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
  const short = report.coverage.partial === true && (report.groups.project.find((g) => g.key === project)?.partial === true || report.coverage.reasons.some((r) => r.startsWith("run") || r === "window-cut"));
  return { state: short ? "partial" : "read", rows };
}
