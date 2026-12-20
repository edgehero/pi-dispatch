/**
 * A dispatcher's pause and resume (issue #1097, `INT-CONSOLE-AUDIT-LOG` "Dispatchers", `REQ-OPERATOR-CONSOLE-ACTIONS`):
 * two entries of the console's one action table, previewed and confirmed through its one pipeline (`actions.mjs`), each
 * confirm through `auditedWrite`, so a pause or resume that cannot be audited does not happen. Both are a person's
 * (`action-policy.mjs`): an agent token is refused.
 *
 *   dispatcher-pause   stores `dispatcher:pause:<id>` (`INT-DISPATCHER-STATE`). From then on a new event is journaled
 *                      as paused and a queued decision is refused at pickup, before its hold; a decision already
 *                      running finishes. It spends nothing, so its press applies it at once with its Undo (`atOnce`, the
 *                      WorkWatchLearn card's "Pause needs no Confirm", issue #1359), and it never writes over a pause stored
 *                      since its preview: that one keeps who made it.
 *   dispatcher-resume  clears that key alone, and only the pause its preview read (a pause stored since is left, and the
 *                      confirm says so). The dispatcher decides again as the triggers file reads then, which spends, so its
 *                      preview is a paid one (issue #1359); one removed from the file stays removed, and nothing broader (a
 *                      fleet pause, a deployment's pause window) is cleared.
 *
 * Neither writes the `dispatchers` block, which only a person changes, in the triggers file.
 *
 * Issue #789: one workflow of a workflow dispatcher, a person's too, through the same pipeline (fields `id` and `wf`):
 *
 *   workflow-pause    a waiting or woken workflow takes no wake; a step queued for it is refused before it holds anything.
 *   workflow-resume   a paused workflow, or one stopped for review, wakes at once, if its dispatcher's step, waits and
 *                     inputs are what it started with (its bounds may have been raised: they are read at every hold). Its next
 *                     step spends, so its preview is a paid one (issue #1359).
 *   workflow-cancel   ends it and deletes its checkpoint; it cannot be taken back.
 *
 * Each is one compare-and-set on the workflow's record (the worker's `controlWorkflow`), so a race with a step or a wake
 * changes nothing and says so.
 */
import { dispatcherIdRefusal, WORKFLOW_ID_RE } from "../dispatchers-view.mjs";
import { workflowConfigDigest } from "@edgehero/pi-dispatch/dispatcher-workflow-runtime";
import { usdText, utcText } from "./panels/common.mjs";

/** A preview whose read of the pause Valkey did not answer: nothing is written at a preview, so nothing was changed. */
export const DISPATCHER_PAUSE_UNREAD = "the deployment's Valkey did not answer the read of the dispatcher's pause, so this could not be previewed; nothing was changed; try again";

const NEEDS = Object.freeze(["dispatchers"]);
const codeOf = (e) => (typeof e === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(e) ? e : "error");

/** The id the body gives, or the refusal: the worker's id rule, before any read. */
function idOf(body) {
  const why = dispatcherIdRefusal(body?.id);
  return why === null ? { id: body.id } : { refusal: `${why}; nothing was changed` };
}

/** The declaration the triggers file holds for `id`, or the refusal saying why there is none to act on. */
function entryOf(ctx, id) {
  const block = ctx.a.dispatchers.block();
  if (block.unreadable) return { refusal: `the triggers file ${block.unreadable}, so whether ${id} is a dispatcher is not known; nothing was changed`, status: 503 };
  if (block.invalid) return { refusal: `the triggers file does not load${block.newer ? ": a newer pi-dispatch wrote it" : ""}, so its dispatchers are not known here; nothing was changed`, status: 503 };
  if (!Object.hasOwn(block.entries, id)) return { refusal: `no dispatcher is named ${id} in the triggers file; nothing was changed`, status: 404 };
  return { entry: block.entries[id] };
}

/** Who the console says confirmed a write: the session's name, or the console's word. */
function byOf(ctx) {
  const name = typeof ctx.session?.name === "string" ? ctx.session.name : "";
  return name !== "" && name.length <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(name) ? name : "console";
}

/** A workflow as the console names it (issue #1359, the card's `wf-3c1a`): `wf-` and the first six characters of its id. */
export const shortWorkflowId = (wfId) => (typeof wfId === "string" ? `wf-${wfId.slice(0, 6)}` : "a workflow");

/** The workflow a body names, read for a preview: `{ id, wf, entry, record }` or the refusal. */
async function workflowTarget(body, ctx) {
  const named = idOf(body);
  if (named.refusal) return named;
  const { id } = named;
  if (typeof body?.wf !== "string" || !WORKFLOW_ID_RE.test(body.wf)) return { refusal: "a workflow id is 32 lowercase hex characters; nothing was changed" };
  const found = entryOf(ctx, id);
  if (found.refusal) return found;
  if (found.entry.mode !== "workflow") return { refusal: `${id} is not a workflow dispatcher, so it has no workflows; nothing was changed`, status: 409 };
  const stored = await ctx.a.dispatchers.workflowOf(id, body.wf);
  if (stored.unreadable) return { refusal: "the deployment's Valkey did not answer the read of the workflow, so this could not be previewed; nothing was changed; try again", status: 503, state: "valkey" };
  if (!stored.row) return { refusal: `${id} keeps no workflow ${shortWorkflowId(body.wf)}: it never started, or it ended more than 15 days ago; nothing was changed`, status: 404 };
  return { id, wf: body.wf, entry: found.entry, record: stored.row };
}

const phaseWords = (record) => `${record.phase}${record.phase === "review" && record.reason ? ` (${record.reason})` : ""}, after step ${record.step ?? 0}`;

/** One control's confirm: the worker's compare-and-set, its refusal said as it is. */
function applyControl(action) {
  return async (entry, ctx) => {
    const { id, wf } = entry.payload;
    const found = entryOf(ctx, id);
    if (found.refusal) return { invalid: found.refusal };
    const out = await ctx.a.dispatchers.controlWorkflow(found.entry, wf, action);
    if (out?.ok) return { ok: true };
    if (out?.unreadable) return { invalid: `Valkey did not answer (${codeOf(out.unreadable)}), so workflow ${shortWorkflowId(wf)} may or may not have changed: look at its page before trying again`, partial: true };
    return { invalid: `${out?.refusal ?? "The workflow could not be changed."} Nothing was changed.` };
  };
}

export const DISPATCHER_ACTIONS = [
  {
    name: "dispatcher-pause",
    kind: "dispatcher-pause",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const named = idOf(body);
      if (named.refusal) return named;
      const { id } = named;
      const found = entryOf(ctx, id);
      if (found.refusal) return found;
      const stored = await ctx.a.dispatchers.pauseOf(id);
      if (stored.unreadable) return { refusal: DISPATCHER_PAUSE_UNREAD, status: 503, state: "valkey" };
      if (stored.row) return { unchanged: `${id} is already paused, by ${stored.row.by} at ${utcText(stored.row.at)}; nothing was changed` };
      return {
        target: id,
        payload: { id },
        summary: found.entry.mode === "workflow" ? [
          `Pause ${id}`,
          "A new event its watch rules admit starts no workflow, and a step queued for one of its workflows waits, looking again every five minutes",
          "A step already running finishes; its workflows keep their records and checkpoints; a pause spends nothing",
          `Its watch rules (${found.entry.inputs.map((input) => input.watchRule).join(", ")}) keep running as they do`,
          "Resume clears this pause alone, after a Confirm that says what it may spend",
          "Audited as dispatcher-pause",
        ] : [
          `Pause ${id}`,
          "A new event its watch rules admit is written down as paused, and a decision already queued is refused before it holds anything",
          "A decision already running finishes and is written down; a pause spends nothing",
          `Its watch rules (${found.entry.inputs.map((input) => input.watchRule).join(", ")}) keep running as they do`,
          "Resume clears this pause alone, after a Confirm that says what it may spend",
          "Audited as dispatcher-pause",
        ],
        // Issue #1359 (the WorkWatchLearn card): a pause only stops it and spends nothing, so a press applies it at once, with its
        // Undo (Resume, a paid Confirm), as an always-on automation's pause does.
        extra: { atOnce: true },
      };
    },
    async apply(entry, ctx) {
      const { id } = entry.payload;
      const out = await ctx.a.dispatchers.setPause(id, byOf(ctx));
      if (out?.ok) return { ok: true };
      if (out?.exists) {
        const stored = await ctx.a.dispatchers.pauseOf(id);
        return { invalid: `${id} was paused since the preview${stored.row ? `, by ${stored.row.by} at ${utcText(stored.row.at)}` : ""}, and that pause is kept; nothing was changed` };
      }
      return { invalid: `Valkey did not answer the pause (${codeOf(out?.unreadable)}), so ${id} may or may not be paused: look at its page before trying again`, partial: true };
    },
  },
  {
    name: "dispatcher-resume",
    kind: "dispatcher-resume",
    paid: true,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const named = idOf(body);
      if (named.refusal) return named;
      const { id } = named;
      const found = entryOf(ctx, id);
      if (found.refusal) return found;
      const stored = await ctx.a.dispatchers.pauseOf(id);
      if (stored.unreadable) return { refusal: DISPATCHER_PAUSE_UNREAD, status: 503, state: "valkey" };
      if (!stored.row) return { unchanged: `${id} has no stored pause; nothing was changed` };
      const { entry } = found;
      return {
        target: id,
        // The pause as the preview read it: the confirm clears that one, never one stored since (issue #1359).
        payload: { id, expect: stored.raw },
        summary: [
          `Resume ${id}`,
          `It was paused by ${stored.row.by} at ${utcText(stored.row.at)}`,
          entry.mode === "workflow"
            ? `Its watch rules start workflows again, and its waiting steps run, as the triggers file reads then: each step at most $${entry.workflow.step.maxCostUsd}, each workflow at most $${entry.workflow.limits.maxUsdPerWorkflow}, at most ${entry.workflow.limits.maxActive} open at once`
            : `It decides again each event its watch rules admit, as the triggers file reads then: at most ${entry.limits.decisionsPerDay} decisions and $${entry.limits.maxUsdPerDay} a day, each at most $${entry.decide.maxCostUsd}`,
          entry.mode === "workflow" ? "An event that came while it was paused started nothing, and is not started now" : "Events written down while it was paused stay paused",
          "Clears only this pause: a paused fleet or a pause window stays",
          "Audited as dispatcher-resume",
        ],
      };
    },
    async apply(entry, ctx) {
      const { id, expect } = entry.payload;
      const out = await ctx.a.dispatchers.clearPause(id, { expect: typeof expect === "string" ? expect : null });
      if (out?.unreadable) return { invalid: `Valkey did not answer the resume (${codeOf(out.unreadable)}), so ${id} may or may not be resumed: look at its page before trying again`, partial: true };
      if (out?.ok !== true) return { invalid: `${id}'s pause changed since the preview (another person resumed it, or paused it again), so nothing was cleared: preview the resume again to see it` };
      return { ok: true };
    },
  },
  {
    name: "workflow-pause",
    kind: "workflow-pause",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const t = await workflowTarget(body, ctx);
      if (t.refusal) return t;
      const short = shortWorkflowId(t.wf);
      if (t.record.phase === "paused") return { unchanged: `Workflow ${short} of ${t.id} is already paused; nothing was changed` };
      if (!["waiting", "woken", "starting"].includes(t.record.phase)) return { refusal: `Workflow ${short} of ${t.id} is ${phaseWords(t.record)}, and only a waiting or woken one can be paused; nothing was changed`, status: 409 };
      return {
        target: `${t.id}/${short}`,
        payload: { id: t.id, wf: t.wf },
        summary: [
          `Pause workflow ${short} of ${t.id}`,
          `It is ${phaseWords(t.record)}. No time and no event wakes it while it is paused, and a step already in line for it is refused before it holds anything`,
          "Its checkpoint and its spend are kept; a pause spends nothing",
          "Resume wakes it at once, as long as its dispatcher's step, waits and inputs are what it started with",
          "Audited as workflow-pause",
        ],
      };
    },
    apply: applyControl("pause"),
  },
  {
    name: "workflow-resume",
    kind: "workflow-resume",
    paid: true,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const t = await workflowTarget(body, ctx);
      if (t.refusal) return t;
      const short = shortWorkflowId(t.wf);
      if (!["paused", "review"].includes(t.record.phase)) return { unchanged: `Workflow ${short} of ${t.id} is ${phaseWords(t.record)}: it is neither paused nor stopped for review; nothing was changed` };
      if (workflowConfigDigest(t.entry) !== t.record.configDigest) return { refusal: `The step, waits or inputs of ${t.id} changed since workflow ${short} started, so it cannot be resumed under them: cancel it, and the next event its inputs admit starts a new one; nothing was changed`, status: 409 };
      const L = t.entry.workflow.limits;
      return {
        target: `${t.id}/${short}`,
        payload: { id: t.id, wf: t.wf },
        summary: [
          `Resume workflow ${short} of ${t.id}`,
          `It is ${phaseWords(t.record)}. It wakes at once and runs step ${(t.record.step ?? 0) + 1}, at most $${t.entry.workflow.step.maxCostUsd}, in a fresh container`,
          `Its totals go on from ${usdText(t.record.spentMicros ?? 0)} of $${L.maxUsdPerWorkflow} and ${t.record.step ?? 0} of ${L.maxSteps} steps, at most ${L.maxAgeHours} hours from its start, as the triggers file reads now`,
          "Audited as workflow-resume",
        ],
      };
    },
    apply: applyControl("resume"),
  },
  {
    name: "workflow-cancel",
    kind: "workflow-cancel",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const t = await workflowTarget(body, ctx);
      if (t.refusal) return t;
      const short = shortWorkflowId(t.wf);
      if (["finished", "expired", "cancelled", "refused"].includes(t.record.phase)) return { unchanged: `Workflow ${short} of ${t.id} is ${t.record.phase} already; nothing was changed` };
      const steps = Array.isArray(t.record.steps) ? t.record.steps.length : 0;
      return {
        target: `${t.id}/${short}`,
        payload: { id: t.id, wf: t.wf },
        summary: [
          `Cancel workflow ${short} of ${t.id}`,
          `It is ${phaseWords(t.record)}, with ${usdText(t.record.spentMicros ?? 0)} spent: no wake starts a step after this`,
          `Its checkpoint is deleted.${steps > 0 ? ` ${steps === 1 ? "Its step keeps its run record" : `Its ${steps} steps keep their run records`}` : ""}`,
          ...(t.record.phase === "running" ? ["Its step already running finishes; what it decides is dropped, and its hold stays counted"] : []),
          "The next event its watch rules admit starts a new workflow",
          "Audited as workflow-cancel",
        ],
        // The card's: an act that is itself a cancel says its way out in other words (issue #1359).
        wayOut: "Keep it",
      };
    },
    apply: applyControl("cancel"),
  },
];

export const DISPATCHER_WRITE_RULES = {
  "dispatcher-pause": {
    fields: ["id"],
    // Issue #1359: applied at once by its press (`atOnce`), so never a red preview a person waits on.
    danger: false,
    undo: (out) => `Resume ${out.payload.id}, with Confirm`,
    inverse: (out) => ({ action: "dispatcher-resume", body: { id: out.payload.id } }),
    confirmLabel: (out) => `Pause ${out.payload.id}`,
    done: (out) => `Paused dispatcher ${out.payload.id}`,
  },
  "dispatcher-resume": {
    fields: ["id"],
    danger: false,
    undo: (out) => `Pause ${out.payload.id} again`,
    inverse: (out) => ({ action: "dispatcher-pause", body: { id: out.payload.id } }),
    confirmLabel: (out) => `Resume ${out.payload.id}`,
    done: (out) => `Resumed dispatcher ${out.payload.id}`,
  },
  "workflow-pause": {
    fields: ["id", "wf"],
    danger: false,
    undo: (out) => `Resume workflow ${shortWorkflowId(out.payload.wf)}, with Confirm`,
    inverse: (out) => ({ action: "workflow-resume", body: { id: out.payload.id, wf: out.payload.wf } }),
    confirmLabel: (out) => `Pause workflow ${shortWorkflowId(out.payload.wf)}`,
    done: (out) => `Paused workflow ${shortWorkflowId(out.payload.wf)} of ${out.payload.id}`,
  },
  "workflow-resume": {
    fields: ["id", "wf"],
    danger: false,
    undo: () => "Pause it again, until its step starts",
    inverse: (out) => ({ action: "workflow-pause", body: { id: out.payload.id, wf: out.payload.wf } }),
    confirmLabel: (out) => `Resume workflow ${shortWorkflowId(out.payload.wf)}`,
    done: (out) => `Resumed workflow ${shortWorkflowId(out.payload.wf)} of ${out.payload.id}`,
  },
  "workflow-cancel": {
    fields: ["id", "wf"],
    danger: true,
    undo: () => "A cancelled workflow cannot be brought back: its checkpoint is gone. The next event its watch rules admit starts a new workflow.",
    inverse: () => null,
    confirmLabel: (out) => `Cancel workflow ${shortWorkflowId(out.payload.wf)}`,
    done: (out) => `Cancelled workflow ${shortWorkflowId(out.payload.wf)} of ${out.payload.id}`,
  },
};
