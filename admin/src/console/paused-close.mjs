/**
 * What stopping a worker does to the sandboxes that wait on it for an answer (issue #1567, docs/questions.md), one line for the preview
 * of every action that stops one: a restart, a stop or a restart on Set up, an upgrade, going on with the fleet's or putting a machine back, a rename, a retirement, a backup, a restore, and a setting or a secret of its
 * `.env` whose write restarts it. Counted off the machine's own
 * row, read at the preview (`w` beside a job, `INT-HOST-REGISTRY-CONTRACT`). A worker from before a sandbox could wait marks none and has
 * none. A row that was not read, or whose jobs do not read, is said as not known and never as none.
 */
import { parseJobsMore, parseLiveJobs } from "@edgehero/pi-dispatch/live-jobs";
import { plural } from "../words.mjs";

const closed = (n, more, where) => `${more ? "At least " : ""}${plural(n, "sandbox waits", "sandboxes wait")} ${where} for an answer. This closes ${n === 1 && !more ? "it. Its question stays open" : "them. Their questions stay open"}, and an answer then starts a new run.`;
const notKnown = (where) => `Whether a sandbox waits ${where} for an answer could not be read. This closes one that does. Its question stays open, and an answer then starts a new run.`;

/** The line for `rows`, registry rows or null for one that was not read, `where` in words; empty where none waits. */
export function pausedCloseLines(rows, where) {
  let n = 0, more = false, unread = false;
  for (const row of rows) {
    const { jobs } = parseLiveJobs(row?.jobs);
    if (row === null || row.jobsUnreadable === true || (jobs === null && row.jobs !== undefined && row.jobs !== null && row.jobs !== "")) { unread = true; continue; }
    n += (jobs ?? []).filter((j) => j.w === true).length;
    // The oldest are listed, so one past the end may wait too.
    if (n > 0 && parseJobsMore(row.jobsMore) > 0) more = true;
  }
  return n > 0 ? [closed(n, more || unread, where)] : unread ? [notKnown(where)] : [];
}

/** The same for one machine of an action's `ctx`, read now. */
export async function pausedCloseOf(ctx, host) {
  let got = null;
  try { got = await ctx.a.hostRequests.rowOf?.(host); } catch { got = null; }
  if (got?.row === null) return [];
  return pausedCloseLines([got?.row ?? null], "there");
}

/** The same after a write to `host`'s `.env`, by its plan's `restart`: a worker that stops now or once its jobs finish, never one left for later. */
export const envPausedCloseOf = async (ctx, host, restart) => (["drained", "now"].includes(restart?.mode) && (restart.services ?? []).includes("worker") ? pausedCloseOf(ctx, host) : []);
