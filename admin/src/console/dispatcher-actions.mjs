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

/** A workflow's phase in the page's words (issue #1359): never its phase or reason codes. */
const PHASE_WORDS = Object.freeze({ starting: "starting, its first step in line", woken: "woken, its step in line", running: "running a step", waiting: "waiting", paused: "paused", review: "stopped for a person", finished: "finished", expired: "expired", cancelled: "cancelled", refused: "refused on wake" });
const phaseWords = (record) => `${PHASE_WORDS[record.phase] ?? "in a state this console does not know"}, after step ${record.step ?? 0}`;
/** "Steps 1 and 2", "Step 1": the steps a record keeps, by their numbers. */
const stepsWords = (record) => {
  const ns = (Array.isArray(record.steps) ? record.steps : []).map((x) => x?.n).filter((x) => Number.isSafeInteger(x));
  return ns.length === 0 ? null : ns.length === 1 ? `Step ${ns[0]} keeps its run record` : `Steps ${ns.slice(0, -1).join(", ")} and ${ns.at(-1)} keep their run records`;
};
/** The record's `gen` the preview read, which its confirm acts on and no other (issue #1359). */
const genOf = (record) => (Number.isSafeInteger(record?.gen) ? record.gen : 0);

/**
 * One control's confirm: the worker's compare-and-set on the record as its preview read it (`gen`), its refusal said as it is.
 * A record written since (a step that ran, a wake, another person) is refused: a paid resume previewed after step 1 never pays
 * for step 3, nor a cancel previewed while it waited lands on a step at work.
 */
function applyControl(action) {
  return async (entry, ctx) => {
    const { id, wf, gen } = entry.payload;
    const found = entryOf(ctx, id);
    if (found.refusal) return { invalid: found.refusal };
    const out = await ctx.a.dispatchers.controlWorkflow(found.entry, wf, action, { expectGen: Number.isSafeInteger(gen) ? gen : null });
    if (out?.ok === true) return { ok: true };
    if (out?.unreadable) return { invalid: `Valkey did not answer (${codeOf(out.unreadable)}), so workflow ${shortWorkflowId(wf)} may or may not have changed: look at its page before trying again`, partial: true };
    if (out?.changed) return { invalid: `Workflow ${shortWorkflowId(wf)} of ${id} changed since the preview (a step ran or ended, it woke, or another person acted), so nothing was changed: preview it again to see it as it is` };
    return { invalid: `${out?.refusal ?? "The workflow could not be changed."} Nothing was changed.` };
  };
}

/**
 * Issue #1359: what would hold a resumed workflow's next step before it spends, read before its paid preview promises the step:
 * its own bounds as the triggers file reads now (steps, dollars, age, wakes this hour), each a refusal, since the worker would stop
 * it for a person again at once, and its dispatcher's pause, a line, since the step then waits until a person resumes the dispatcher.
 */
function resumeHolds(record, entry, now) {
  const L = entry.workflow.limits;
  const step = (record.step ?? 0) + 1;
  const cap = entry.workflow.step.capMicros ?? 0;
  if (step > L.maxSteps) return { refusal: `it has run ${L.maxSteps} of its ${L.maxSteps} steps, so its next step would stop it for a person again: raise maxSteps in its workflow block and resume it, or cancel it` };
  if ((record.spentMicros ?? 0) + (record.heldMicros ?? 0) + cap > L.maxUsdPerWorkflowMicros) return { refusal: `its next step's cap would pass its $${L.maxUsdPerWorkflow} (${usdText(record.spentMicros ?? 0)} spent), so it would stop for a person again: raise maxUsdPerWorkflow and resume it, or cancel it` };
  if (Number.isSafeInteger(record.startedAt) && now - record.startedAt > L.maxAgeHours * 3_600_000) return { refusal: `it is older than its ${L.maxAgeHours} hours, so its next step would expire it: cancel it, and the next event starts a new one` };
  const wakes = (Array.isArray(record.wakes) ? record.wakes : []).filter((t) => Number.isSafeInteger(t) && now - t < 3_600_000).length;
  if (wakes + 1 > L.maxWakesPerHour) return { refusal: `it woke ${wakes} times in the last hour, its limit of ${L.maxWakesPerHour}, so waking it now would stop it for a person again: resume it once an hour has passed` };
  return {};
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
      // A pause key whose record does not parse still pauses it, as the worker judges it (issue #1359): Resume clears it.
      if (stored.raw !== null && stored.raw !== undefined) return { unchanged: `${id} is already paused, by a pause whose record this console cannot read; Resume clears it; nothing was changed` };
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
      if (!stored.row && (stored.raw === null || stored.raw === undefined)) return { unchanged: `${id} has no stored pause; nothing was changed` };
      const { entry } = found;
      return {
        target: id,
        // The pause as the preview read it: the confirm clears that one, never one stored since (issue #1359).
        payload: { id, expect: stored.raw },
        ...(entry.mode === "workflow" ? {} : { confirmCost: `$${entry.limits.maxUsdPerDay}` }),
        summary: [
          `Resume ${id}`,
          stored.row ? `It was paused by ${stored.row.by} at ${utcText(stored.row.at)}` : "It is paused by a pause whose record this console cannot read: it clears that one",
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
        payload: { id: t.id, wf: t.wf, gen: genOf(t.record) },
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
      const held = resumeHolds(t.record, t.entry, typeof ctx.now === "function" ? ctx.now() : Date.now());
      if (held.refusal) return { refusal: `Workflow ${short} of ${t.id} is not resumed: ${held.refusal}; nothing was changed`, status: 409 };
      const pause = await ctx.a.dispatchers.pauseOf(t.id);
      if (pause.unreadable) return { refusal: DISPATCHER_PAUSE_UNREAD, status: 503, state: "valkey" };
      const L = t.entry.workflow.limits;
      const step = (t.record.step ?? 0) + 1;
      return {
        target: `${t.id}/${short}`,
        payload: { id: t.id, wf: t.wf, gen: genOf(t.record) },
        confirmCost: `$${t.entry.workflow.step.maxCostUsd}`,
        summary: [
          `Resume workflow ${short} of ${t.id}`,
          pause.row
            ? `It is ${phaseWords(t.record)}. It wakes at once, and its step ${step} waits while ${t.id} is paused (by ${pause.row.by} at ${utcText(pause.row.at)}), looking again every five minutes: it runs, at most $${t.entry.workflow.step.maxCostUsd}, only once a person resumes ${t.id}`
            : `It is ${phaseWords(t.record)}. It wakes at once and runs step ${step}, at most $${t.entry.workflow.step.maxCostUsd}, in a fresh container`,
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
      const kept = stepsWords(t.record);
      return {
        target: `${t.id}/${short}`,
        payload: { id: t.id, wf: t.wf, gen: genOf(t.record) },
        summary: [
          `Cancel workflow ${short} of ${t.id}`,
          `It is ${phaseWords(t.record)}, with ${usdText(t.record.spentMicros ?? 0)} spent: no wake starts a step after this`,
          `Its checkpoint is deleted.${kept ? ` ${kept}` : ""}`,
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
    confirmLabel: (out) => `Resume ${out.payload.id}${out.confirmCost ? `, up to ${out.confirmCost} a day` : ""}`,
    done: (out) => `Resumed dispatcher ${out.payload.id}`,
  },
  "workflow-pause": {
    // `gen` rides the ticket's payload, never the body: the record as the preview read it (issue #1359).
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
    confirmLabel: (out) => `Resume workflow ${shortWorkflowId(out.payload.wf)}${out.confirmCost ? ` for up to ${out.confirmCost}` : ""}`,
    done: (out) => `Resumed workflow ${shortWorkflowId(out.payload.wf)} of ${out.payload.id}`,
  },
  "workflow-cancel": {
    fields: ["id", "wf"],
    danger: true,
    undo: () => "a cancelled workflow cannot be brought back: its checkpoint is gone. The next event its watch rules admit starts a new workflow.",
    inverse: () => null,
    confirmLabel: (out) => `Cancel workflow ${shortWorkflowId(out.payload.wf)}`,
    done: (out) => `Cancelled workflow ${shortWorkflowId(out.payload.wf)} of ${out.payload.id}`,
  },
};
