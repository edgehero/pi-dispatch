/**
 * The machines that do not answer, and those that are back since less than a day (issue #1734, REQ-HOST-AWAY-IS-SAID): when each was last seen
 * (`host-seen.mjs`), and what became of all that was on it. One answer for the machine's page, System, Home and the page of each task.
 *
 * WHAT BECAME OF A JOB, in one closed word (`AWAY_WORDS`), read off where the job is now and never off what should happen to it:
 *
 *   kept    a run with a checkpoint on that machine: it goes on from there, and only there
 *   again   it was cut short with nothing kept: it runs again from its start once that machine is well (host-outage.mjs)
 *   line    in line for that machine alone: `moves` is whether another one could be given it (`goesTo`, what `host-jobs-move` asks)
 *   taken   another machine runs it now (`by`, once that one says so)
 *   any     in line for any machine
 *   cut     it was cut short with nothing kept, and the queue ended it for good: it runs again only where somebody asks
 *   left    it was to go on from its checkpoint, and a person took it out of that line: to start it elsewhere, or for good
 *   ended   it is over: its run says how
 *   on      the machine is back and runs it
 *   unknown nothing says it yet: a queue takes up to a minute to notice that a run was cut short
 *
 * A machine's row says `cut: true` where more waits there than is looked up, so nothing counts its rows as all of them.
 *
 * Of a job's data only its target is read, by the run record's own rule (`targetFor`): a title is a stranger's text and never enters the snapshot.
 */
import { STALLED_FAILED_REASON } from "@edgehero/pi-dispatch/bullmq-internals";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { parseLiveJobs } from "@edgehero/pi-dispatch/live-jobs";
import { hostRetryKey, parseLost } from "@edgehero/pi-dispatch/host-lost";
import { AWAY_SHOWN_MS, isLost, readSeen } from "@edgehero/pi-dispatch/host-seen";
import { goesTo } from "@edgehero/pi-dispatch/machine-names";
import { QUEUE, hostQueueName } from "@edgehero/pi-dispatch/queue";
import { recoveryClaimKey, runIdOf } from "@edgehero/pi-dispatch/recovery-queue";
import { normalizeHost, readCheckpointPointer } from "@edgehero/pi-dispatch/run-checkpoint";
import { targetFor } from "@edgehero/pi-dispatch/run-history";
import { workItemOfRun } from "./work-view.mjs";

export const AWAY_WORDS = Object.freeze(["kept", "again", "line", "taken", "any", "cut", "left", "ended", "on", "unknown"]);
/** How long a page says that a machine is back. */
export const BACK_SHOWN_MS = 86_400_000;
/** The most machines and the most jobs of one that are looked up. */
export const AWAY_HOSTS_MAX = 10;
export const AWAY_JOBS_MAX = 20;
const HELD = ["waiting", "paused", "prioritized", "delayed"];
const WAITS = new Set([...HELD, "waiting-children"]);
const RUN_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/;
const isId = (id) => typeof id === "string" && RUN_ID_RE.test(id);

/** The task a job is for, by its kind and target alone, or null. */
function itemOfJob(job, runId) {
  const data = job?.data;
  const target = isForgeKind(data?.kind) && data.cron !== true ? targetFor(data.kind, data) : null;
  return workItemOfRun({ jobId: runId, kind: data?.kind, ...(typeof target === "string" && { target }) });
}

/** `read({ hosts })` with the live registry rows -> `{ rows }`. Throws where Valkey did not answer. */
export function makeAwayReads({ redis, queueNamed, now = () => Date.now() }) {
  async function one(row, live, hosts) {
    const own = queueNamed(hostQueueName(row.name)), shared = queueNamed(QUEUE);
    const [held, active, retries] = await Promise.all([own.getJobs(HELD, 0, AWAY_JOBS_MAX - 1), own.getJobs(["active"], 0, AWAY_JOBS_MAX - 1), redis.hgetall(hostRetryKey(row.name))]);
    // A schedule's next run is no work that waits: whoever has the schedule makes it.
    const here = new Map([...held.filter((job) => job && !(job.repeatJobKey && job.delay > 0)).map((job) => [String(runIdOf(job)), { job, runs: false }]), ...active.filter(Boolean).map((job) => [String(runIdOf(job)), { job, runs: true }])]);
    const again = new Set(Object.values(retries ?? {}).map(parseLost).filter(Boolean).map((lost) => lost.id));
    const ran = new Map((row.away ? row.jobs : row.back?.jobs ?? []).map((job) => [job.id, job]));
    // What it ran is named by its run: a run that already went on from a checkpoint has a job of another name.
    const jobs = new Map([...ran].map(([id, job]) => [id.replace(/\.r\d+$/, ""), job]));
    const all = [...new Set([...jobs.keys(), ...again, ...here.keys()])].filter(isId), ids = all.slice(0, AWAY_JOBS_MAX);
    // The queue gives at most that many of each of its lists.
    const cut = all.length > ids.length || held.length >= AWAY_JOBS_MAX;
    const work = await Promise.all(ids.map(async (runId) => {
      const mine = here.get(runId) ?? null;
      const was = jobs.has(runId);
      const pointer = was || mine?.job.data?.recoveryOf !== undefined ? await readCheckpointPointer({ redis, runId }) : null;
      const kept = pointer !== null && pointer.host === normalizeHost(row.name) ? pointer.at : null;
      // The last of its jobs, in either line: a run that went on from a checkpoint ended there, whatever became of the first.
      const found = mine !== null ? null : (await Promise.all([`${runId}.r2`, `${runId}.r1`, runId].flatMap((id) => [shared, own].map(async (queue) => ({ queue, job: await queue.getJob(id) }))))).find(({ job }) => Boolean(job)) ?? null;
      const other = found?.job ?? null;
      const state = other === null ? null : await other.getState();
      const by = live.find((host) => host.name !== row.name && host.ids.some((id) => id === other?.id));
      // Taken when this machine was silent already: another one has it, also before that one's next beat names it.
      const elsewhere = row.away && state === "active" && now() - other.processedOn < row.ageMs - AWAY_SHOWN_MS;
      // In line again, and whoever picks it up ends it: `over` once somebody did.
      const lost = WAITS.has(state) && isLost(other);
      // In this machine's own line, behind more than was listed.
      const behind = found?.queue === own && WAITS.has(state) && !lost;
      const what = mine !== null ? (!row.away && mine.runs ? "on" : kept !== null || mine.job.data?.recoveryOf !== undefined ? "kept" : was && mine.runs ? "unknown" : "line")
        : again.has(runId) ? "again"
          : behind ? (kept !== null || other.data?.recoveryOf !== undefined ? "kept" : "line")
          : state === "active" ? (by !== undefined || elsewhere ? "taken" : !row.away && live.some((host) => host.name === row.name && host.ids.includes(other.id)) ? "on" : kept !== null ? "kept" : "unknown")
            : lost ? (kept !== null ? "kept" : "cut")
            : WAITS.has(state) ? "any"
              : kept !== null ? "kept"
                : was && state === "failed" && other.failedReason === STALLED_FAILED_REASON ? (await redis.exists(recoveryClaimKey(runId, 1)) === 1 ? "left" : "cut")
                : state === "completed" || state === "failed" ? "ended" : "unknown";
      const project = jobs.get(runId)?.p ?? null;
      return { runId, jobId: (mine?.job ?? other)?.id ?? runId, was, what, item: itemOfJob(mine?.job ?? other, runId), project, keptAt: kept, by: what === "taken" ? by?.name ?? null : null, ...(what === "cut" && { over: !lost }), ...(what === "line" && { moves: goesTo({ hosts, host: row.name, job: mine?.job ?? other }) !== null }) };
    }));
    return { name: row.name, at: row.at, ageMs: row.ageMs, away: row.away, back: row.back === null ? null : { from: row.back.from, at: row.back.at, all: row.back.all === true }, work, ...(cut && { cut }) };
  }
  return {
    async read({ hosts = [] } = {}) {
      const seen = await readSeen(redis);
      const live = hosts.map((host) => ({ name: host?.name, ids: (parseLiveJobs(host?.jobs).jobs ?? []).map((job) => job.id) }));
      const shown = seen.filter((row) => row.away || (row.back !== null && now() - row.back.at < BACK_SHOWN_MS)).slice(0, AWAY_HOSTS_MAX);
      return { rows: await Promise.all(shown.map((row) => one(row, live, hosts))) };
    },
  };
}
