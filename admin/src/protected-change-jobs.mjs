/**
 * A person's two steps on a proposed change (issue #1571), planned and sent: approve it, and take it back. Neither writes to a repository
 * or decides anything here. Each puts a reference on the queue, a person's name and what they looked at, and the worker that takes it
 * judges it again against its own record and the branch (worker/src/protected-change.mjs). Both are a person's, by the action policy.
 */
import { randomBytes } from "node:crypto";
import { changeOf, makeApprovalStore } from "@edgehero/pi-dispatch/approval-state";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { TAKE_BACK_TRY_MS, makeProtectedChangeStore } from "@edgehero/pi-dispatch/protected-change-store";
import { QUEUE, closeWithin, enqueueProtectedChangeJob, makeQueue } from "@edgehero/pi-dispatch/queue";
import { CONFIRM_READ_TIMEOUT_MS, addNeverLeft, approvalStandingOf, boundedClient, boundedText, connectedQueue, dropDeadQueue, enqueueUnconfirmed, refusedByValkey, within } from "./job-actions.mjs";
import { modeSays } from "./protected-change-view.mjs";
import { QUEUE_CLOSE_TIMEOUT_MS } from "./read-model.mjs";

const ID = /^[a-f0-9]{64}$/;
export const CHANGE_REFUSED = Object.freeze({
  id: "a change is named by its request's id and what the page showed of it; nothing was changed",
  unread: "the change could not be read; nothing was changed, try again",
  gone: "this change is no longer waiting: it was approved, declined, or its deadline passed; nothing was changed",
  moved: "this is not the change the page showed: its lines moved since. Reload the page and look at them again; nothing was changed",
  policy: "its automation changed or moved since pi asked, so nothing can approve it until that is put back; nothing was changed",
  underWay: "it is being taken back now; its task's page says when it is done",
  notApplied: "this change does not stand on its branch any more; nothing was changed",
});

async function reading({ url, redisFn, timeoutMs }, use) {
  const redis = boundedClient(redisFn, url);
  try {
    return await within(use(redis), timeoutMs, () => ({ refusal: CHANGE_REFUSED.unread }));
  } catch {
    return { refusal: CHANGE_REFUSED.unread };
  } finally {
    try { redis.disconnect?.(); } catch { /* already closed */ }
  }
}

/** Plan a person's approval of exactly the lines they saw, `digest` its name: `{ plan }` or `{ refusal }`. Refused where its automation asks under other terms now. */
export async function planChangeApprove({ url, requestId, digest, triggersPath = null, redisFn = makeRedisClient, random = randomBytes, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (!ID.test(requestId ?? "") || !ID.test(digest ?? "")) return { refusal: CHANGE_REFUSED.id };
  return reading({ url, redisFn, timeoutMs }, async (redis) => {
    const read = await makeApprovalStore({ redis, now }).read(requestId);
    if (!read.ok) return { refusal: CHANGE_REFUSED.unread };
    const change = changeOf(read.request);
    if (change === null || read.request.state !== "pending" || change.step !== "ask" || (Number.isSafeInteger(read.request.expiresAt) && read.request.expiresAt <= now())) return { refusal: CHANGE_REFUSED.gone };
    if (change.digest !== digest) return { refusal: CHANGE_REFUSED.moved };
    const stands = await approvalStandingOf(requestId, { redis, triggersPath, now });
    if (stands?.unreachable === true) return { refusal: CHANGE_REFUSED.unread };
    if (stands?.moved === true) return { refusal: CHANGE_REFUSED.policy };
    const { kind, repo, pr, head, added, removed } = change;
    return { plan: { kind: "change-approve", requestId, digest, jobId: read.request.runId, forge: kind, repo, pr, head, added, removed, paths: change.files.map((f) => f.path), modes: change.files.flatMap((f) => { const says = modeSays(f); return says === null ? [] : [`${f.path} ${says}`]; }), queue: read.request.hostQueue ?? QUEUE, nonce: random(12).toString("hex") } };
  });
}

/** Plan taking an applied change back: `commit` is the one the page named. */
export async function planChangeTakeBack({ url, kind, repo, branch, requestId, commit, redisFn = makeRedisClient, random = randomBytes, now = () => Date.now(), timeoutMs = 2500 } = {}) {
  if (!ID.test(requestId ?? "") || !/^[0-9a-f]{40}$/.test(commit ?? "") || ![kind, repo, branch].every((v) => typeof v === "string" && v !== "" && v.length <= 300)) return { refusal: CHANGE_REFUSED.id };
  return reading({ url, redisFn, timeoutMs }, async (redis) => {
    const change = (await makeProtectedChangeStore({ redis }).list({ kind, repo, branch })).find((c) => c.requestId === requestId && c.commit === commit) ?? null;
    // One whose take back has had its time goes on from where it stands: the worker reads the branch before it writes.
    if (change?.state === "undoing" && now() - (change.undo?.at ?? 0) < TAKE_BACK_TRY_MS) return { refusal: CHANGE_REFUSED.underWay };
    if (change === null || !["applied", "undoing"].includes(change.state)) return { refusal: CHANGE_REFUSED.notApplied };
    return { plan: { kind: "change-take-back", requestId, commit, again: change.undo?.commit !== undefined, forge: kind, repo, branch, pr: change.pr, jobId: change.runId, by: change.by, added: change.added, removed: change.removed, paths: change.files.map((f) => f.path), queue: QUEUE, nonce: random(12).toString("hex") } };
  });
}

/** Put a planned step on the queue, once: `{ ok: true, jobId }`, `{ refusal }` or `{ unreachable }`, which says what is known of it. */
export async function sendChangeStep(plan, { url, by, queueFn = makeQueue, parseConnectionFn = parseConnection, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS } = {}) {
  const approve = plan?.kind === "change-approve";
  if (!approve && plan?.kind !== "change-take-back") return { refusal: "not a planned change" };
  if (!(plan.queue === QUEUE || String(plan.queue).startsWith(`${QUEUE}@`))) return { refusal: "the plan names no queue" };
  const connected = await connectedQueue({ url, options: { name: plan.queue }, queueFn, parseConnectionFn, connectTimeoutMs });
  if (!connected.queue) return { unreachable: connected.unreachable };
  const { queue } = connected;
  try {
    // One id for one plan, so a Confirm that is sent twice is one step.
    const { nonce } = plan;
    const jobId = await enqueueProtectedChangeJob(queue, approve ? "apply" : "take-back", { nonce, requestId: plan.requestId, by, ...(approve ? { digest: plan.digest } : { commit: plan.commit, kind: plan.forge, repo: plan.repo, branch: plan.branch }) });
    return { ok: true, jobId };
  } catch (err) {
    if (/^invalid protected change/.test(err?.message ?? "")) return { refusal: "the change's reference is out of range; nothing was queued" };
    if (refusedByValkey(err)) return { unreachable: `${boundedText(err?.message ?? String(err))}; nothing was queued` };
    if (addNeverLeft(err)) { dropDeadQueue(queue); return { unreachable: "Valkey could not be reached, so nothing was queued; try again" }; }
    return enqueueUnconfirmed(approve ? "the approval" : "the step");
  } finally {
    void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
  }
}
