/**
 * Queue a confirmed model pool check (issue #1108, INT-MODEL-POOL-CHECK-JOB): one reference job per candidate, on the
 * queue the row's own jobs take (its `run.worker`'s, `pi-jobs@<worker>`, else the shared one), each a reference the worker
 * resolves at pickup against the triggers file as it then stands. The file is read again first: a row whose JSON moved since the preview queues
 * nothing. Each job's id is the ticket's digest and the candidate's place, so a second confirm of one ticket queues
 * nothing new (BullMQ keeps the first). A candidate whose check is still in line or running gets no second one (#1361).
 */
import * as nodeFs from "node:fs";
import { closeWithin, enqueueModelPoolCheckJob, hostQueueName, makeQueue, QUEUE } from "@edgehero/pi-dispatch/queue";
import { parseConnection } from "@edgehero/pi-dispatch/connection";
import { poolRowDigest } from "@edgehero/pi-dispatch/model-pool-checks";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { QUEUE_CLOSE_TIMEOUT_MS } from "./read-model.mjs";
import { addNeverLeft, connectedQueue, CONFIRM_READ_TIMEOUT_MS, dropDeadQueue } from "./job-actions.mjs";

export const POOL_CHECK_CHANGED = "The trigger row changed since the preview. Preview the check again. Nothing was queued.";
export const POOL_CHECK_UNCONFIRMED = "A check may have been queued: the queue did not confirm it. Look at Runs before you start it again.";

/** The job id of a ticket's `n`th candidate: the ticket digest's first 32 hex and the place, inside the queue's rule. */
export const poolCheckJobId = (ticketDigest, n) => `model-pool-check-${ticketDigest.slice(0, 32)}-${n}`;

export async function enqueueModelPoolChecks(payload, { url, triggersPath, ticketDigest, fs = nodeFs, queueFn = makeQueue, parseConnectionFn = parseConnection, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS } = {}) {
  const { index, rowDigest, capMicros, candidates } = payload ?? {};
  if (!Number.isSafeInteger(index) || !Array.isArray(candidates) || candidates.length === 0 || candidates.length > 16 || !/^[a-f0-9]{64}$/.test(ticketDigest ?? "")) return { refusal: "Not a model pool check. Nothing was queued." };
  let name;
  try {
    const row = JSON.parse(fs.readFileSync(triggersPath, "utf8"))?.triggers?.[index];
    if (row === undefined || poolRowDigest(row) !== rowDigest) return { refusal: POOL_CHECK_CHANGED };
    name = typeof row.run?.worker === "string" && WORKER_NAME_RE.test(row.run.worker) ? hostQueueName(row.run.worker) : QUEUE;
  } catch { return { refusal: POOL_CHECK_CHANGED }; }
  const connected = await connectedQueue({ url, options: { name }, queueFn, parseConnectionFn, connectTimeoutMs });
  if (!connected.queue) return { unreachable: "The deployment's queue could not be reached. Nothing was queued." };
  const { queue } = connected;
  const jobIds = [], waiting = [];
  try {
    for (const [n, candidate] of candidates.entries()) {
      const jobId = poolCheckJobId(ticketDigest, n);
      if (await enqueueModelPoolCheckJob(queue, { index, candidate, rowDigest, capMicros }, { jobId }) === jobId) jobIds.push(jobId);
      else waiting.push(candidate);
    }
    if (waiting.length === candidates.length) return { refusal: "Each of these checks is already in line or running. Nothing was queued." };
    if (waiting.length > 0) return { invalid: `${jobIds.length} of ${candidates.length} checks were queued (${jobIds.join(", ")}). A check of ${waiting.join(" and of ")} was already in line or running.`, partial: true, jobIds };
    return { ok: true, jobIds, queue: name };
  } catch (err) {
    if (jobIds.length === 0 && addNeverLeft(err)) {
      dropDeadQueue(queue);
      return { unreachable: "The deployment's queue could not be reached. Nothing was queued." };
    }
    return { invalid: jobIds.length ? `${jobIds.length} of ${candidates.length} checks were queued (${jobIds.join(", ")}), and the rest were not confirmed. Look at Runs before you start it again.` : POOL_CHECK_UNCONFIRMED, partial: true, jobIds };
  } finally { void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS); }
}
