/**
 * `GET /api/failed` (issue #1885, `INT-CONSOLE-FAILED-API`): the failed jobs, newest first, for `pi-dispatch failed`. An operator and an
 * agent token read it, since both may remove them; a viewer does not. Every field is an id, a name from a closed charset, a number or a
 * time: the queue's own words about a failure are never among them, so an agent's answer and a person's are the same one.
 */
import { SKILL_NAME_RE } from "@edgehero/pi-dispatch/flow-gate";
import { RUN_KINDS } from "@edgehero/pi-dispatch/forges";
import { recordReason } from "../words.mjs";
import { supersededAmong } from "./actions.mjs";

const iso = (ms) => (Number.isSafeInteger(ms) && ms > 0 && ms <= 8.64e15 ? new Date(ms).toISOString() : null);

export async function getFailed(ctx) {
  if (ctx.session?.role !== "operator" && ctx.session?.role !== "agent") return ctx.json(403, { error: "A viewer's token does not read the list of failed jobs here. Sign in with an operator's or an agent's token." });
  if ([...ctx.searchParams.keys()].length > 0) return ctx.json(400, { error: "This list takes nothing: it is every failed job, newest first." });
  const a = ctx.deps.actionDeps ?? {};
  if (typeof a.rm?.listFailedJobs !== "function" || !a.paths?.valkeyUrl) return ctx.json(503, { error: "This console has no queue to read failed jobs from; see its log." });
  const read = await a.rm.listFailedJobs({ url: a.paths.valkeyUrl });
  if (read?.unreachable || read?.invalid || !Array.isArray(read?.jobs)) return ctx.json(503, { error: "The failed jobs could not be read. Is Valkey reachable?" });
  const [later, records] = await Promise.all([supersededAmong({ a }, read.jobs), Promise.resolve().then(() => a.fleet?.recordsOfRuns?.(read.jobs.map((j) => j.jobId))).then((got) => got ?? new Map(), () => new Map())]);
  return ctx.json(200, {
    count: read.jobs.length + read.more,
    // The list's own bound, and whether `count` is a number or only the least it can be.
    ...(read.more > 0 ? { more: read.more } : {}),
    ...(read.examinedAll === false ? { atLeast: true } : {}),
    // Which of them a later run did is not known: then no row can say so, and none of them says "no".
    ...(later === null ? { laterRunsUnread: true } : {}),
    jobs: read.jobs.map((j) => {
      const record = records.get(j.jobId);
      const flow = typeof j.flow === "string" ? j.flow : record?.flow;
      return {
        id: j.jobId, queue: j.queue, kind: RUN_KINDS.includes(j.kind) ? j.kind : null, item: j.target ?? null, flow: typeof flow === "string" && SKILL_NAME_RE.test(flow) ? flow : null,
        failedAt: iso(j.finishedOn), reason: recordReason(record), attempts: j.attemptsMade,
        ...(later === null ? {} : { laterRun: later.get(j.jobId) ?? null }),
      };
    }),
  });
}
