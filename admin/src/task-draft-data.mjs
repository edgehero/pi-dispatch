/**
 * Queue the one job of a kept draft (issue #1358 part 2, INT-TASK-DRAFTS) on the deployment's shared queue. Its id is the
 * draft's, so asking twice queues nothing new.
 */
import { parseConnection } from "@edgehero/pi-dispatch/connection";
import { QUEUE, closeWithin, enqueueFixDraftJob, enqueueGoalsDraftJob, enqueuePartsDraftJob, enqueuePlanDraftJob, enqueueStepsDraftJob, enqueueTaskDraftJob, makeQueue } from "@edgehero/pi-dispatch/queue";
import { CONFIRM_READ_TIMEOUT_MS, addNeverLeft, connectedQueue, dropDeadQueue } from "./job-actions.mjs";
import { QUEUE_CLOSE_TIMEOUT_MS } from "./read-model.mjs";

/** `pictures`: the draft's task has some (issue #1697), so that no worker of an earlier release takes the job. `{ ok: true, jobId }`, `{ unreachable: true }` where it was certainly not queued, or `{ unknown: true }` where it may have been. */
async function enqueueOnce(enqueue, id, { url, queueFn = makeQueue, parseConnectionFn = parseConnection, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS, pictures = false } = {}) {
  const connected = await connectedQueue({ url, options: { name: QUEUE }, queueFn, parseConnectionFn, connectTimeoutMs });
  if (!connected.queue) return { unreachable: true };
  const { queue } = connected;
  try {
    return { ok: true, jobId: await enqueue(queue, { id, ...(pictures && { pictures: true }) }) };
  } catch (error) {
    if (!addNeverLeft(error)) return { unknown: true };
    dropDeadQueue(queue);
    return { unreachable: true };
  } finally { void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS); }
}
export const enqueueTaskDraft = (id, options) => enqueueOnce(enqueueTaskDraftJob, id, options);
/** The same for a drafted fix (issue #1314, INT-FIX-DRAFTS). */
export const enqueueFixDraft = (id, options) => enqueueOnce(enqueueFixDraftJob, id, options);
/** And for proposed parts (issue #1668, INT-PARTS-DRAFTS). */
export const enqueuePartsDraft = (id, options) => enqueueOnce(enqueuePartsDraftJob, id, options);
/** And for the tasks of a goal (issue #1707, INT-PLAN-DRAFTS). */
export const enqueuePlanDraft = (id, options) => enqueueOnce(enqueuePlanDraftJob, id, options);
/** The same of a request's new steps (issue #1743). */
export const enqueueStepsDraft = (id, options) => enqueueOnce(enqueueStepsDraftJob, id, options);
/** And for a look at the goals (issue #1674, INT-GOALS-DRAFTS). */
export const enqueueGoalsDraft = (id, options) => enqueueOnce(enqueueGoalsDraftJob, id, options);
