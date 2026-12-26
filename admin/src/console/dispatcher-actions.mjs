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
 * Issue #1268, what a learning automation may start (`CONST-TRIGGER-AUTHOR-GATE` "Dispatcher exception"), each a person's:
 *
 *   dispatcher-start-mark        right or wrong, for one start in shadow: what counts to the bar. One press, taken back by another.
 *   dispatcher-start-on          lets one listed automation that changes code start by itself, judged again at the Confirm: the bar met
 *                                (nine of its newest ten), and the instruction, model, list and automation as the preview read them.
 *   dispatcher-start-off         puts it back in shadow; a run in line for it is refused at its pickup.
 *   dispatcher-starts-stop       stops every learning automation's starts at once, `dispatcher-starts-resume` takes that back.
 *   dispatcher-proposal-dismiss  a person's Not now on what one proposed. Adopting one is New automation's own add.
 *
 * Each is one compare-and-set on the workflow's record (the worker's `controlWorkflow`), so a race with a step or a wake
 * changes nothing and says so.
 */
import { dispatcherIdRefusal, WORKFLOW_ID_RE, workflowResumeHold } from "../dispatchers-view.mjs";
import { workflowConfigDigest } from "@edgehero/pi-dispatch/dispatcher-workflow-runtime";
import { SHADOW_BAR } from "@edgehero/pi-dispatch/shadow-bar";
import { START_ID_RE } from "../dispatchers-view.mjs";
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

/** The starts of the learning automation a body names, read for a preview: `{ id, facts }` or the refusal. */
async function startsTarget(body, ctx) {
  const named = idOf(body);
  if (named.refusal) return named;
  const { id } = named;
  const found = entryOf(ctx, id);
  if (found.refusal) return found;
  const facts = await ctx.a.dispatchers.startsRead(id);
  if (facts.missing || facts.none) return { refusal: `${id} has no list of what it may start; nothing was changed`, status: 409 };
  if (facts.unreadable) return { refusal: STARTS_UNREAD, status: 503, state: "valkey" };
  return { id, facts };
}
/** The entry of its list a body names, one that changes code: only those are ever in shadow. */
async function listedTarget(body, ctx) {
  const name = body?.name;
  const t = await startsTarget(body, ctx);
  if (t.refusal) return t;
  const listed = typeof name === "string" ? t.facts.list.find((s) => s.name === name && s.kind === "automation") : undefined;
  return listed === undefined ? { refusal: `${t.id} has no automation of that name on its list that changes code; nothing was changed`, status: 404 } : { ...t, listed };
}
const wroteOr = (out, what) => (out?.ok ? { ok: true } : { invalid: `Valkey did not answer (${codeOf(out?.unreadable)}), so ${what} may or may not have changed: look at its page before trying again`, partial: true });
/** A read Valkey did not answer, before anything was written. */
export const STARTS_UNREAD = "the deployment's Valkey did not answer the read of what it started, so this could not be previewed; nothing was changed; try again";
const barSaid = (bar) => `${bar.same} of its last ${bar.compared} in shadow ${bar.same === 1 ? "was" : "were"} right`;

/** Issue #1268: the actions on what a learning automation starts and proposes. */
const START_ACTIONS = [
  {
    name: "dispatcher-start-mark",
    kind: "dispatcher-start-mark",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const { start, word } = body ?? {};
      const named = idOf(body);
      if (named.refusal) return named;
      if (typeof start !== "string" || !START_ID_RE.test(start)) return { refusal: "a start's id is 32 lowercase hex characters; nothing was changed" };
      if (!["right", "wrong"].includes(word)) return { refusal: "say whether it was right or wrong; nothing was changed" };
      const t = await startsTarget(body, ctx);
      if (t.refusal) return t;
      const row = t.facts.recent.find((r) => r.id === start);
      if (row === undefined) return { refusal: "that start is no longer kept; nothing was changed", status: 404 };
      if (row.phase !== "would") return { refusal: "only a start in shadow is right or wrong: this one ran, or a check said no; nothing was changed", status: 409 };
      if (row.mark?.right === (body.word === "right")) return { unchanged: `it is marked ${body.word} already; nothing was changed` };
      const was = typeof row.mark?.right === "boolean" ? (row.mark.right ? "right" : "wrong") : null;
      return {
        target: `${t.id}/${row.name}`,
        payload: { id: t.id, start: row.id, word: body.word, name: row.name, was },
        summary: [`Mark this start of ${row.name} ${body.word}${row.ref ? `, on ${row.ref}` : ""}`, `It counts to whether ${row.name} may start by itself: ${SHADOW_BAR.same} right of its newest ${SHADOW_BAR.compared}`, "Audited as dispatcher-start-mark"],
        extra: { atOnce: true },
      };
    },
    async apply(entry, ctx) {
      const { id, start, word } = entry.payload;
      const out = await ctx.a.dispatchers.markStart(id, start, word === "right", byOf(ctx));
      return out?.gone ? { invalid: "that start is no longer kept in shadow, so nothing was marked" } : wroteOr(out, "the mark");
    },
  },
  {
    name: "dispatcher-start-on",
    kind: "dispatcher-start-on",
    paid: true,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const t = await listedTarget(body, ctx);
      if (t.refusal) return t;
      const { id, listed, facts } = t;
      if (listed.state === "on") return { unchanged: `${id} starts ${listed.name} by itself already; nothing was changed` };
      if (["gone", "off"].includes(listed.state)) return { refusal: `${listed.name} is ${listed.state === "off" ? "switched off" : "gone from the triggers file"}, so ${id} cannot start it; nothing was changed`, status: 409 };
      if (!listed.bar.met) return { refusal: `${listed.bar.compared === 0 ? "No start of it was judged yet" : barSaid(listed.bar)}; it takes ${SHADOW_BAR.same} right of the newest ${SHADOW_BAR.compared}; nothing was changed`, status: 409 };
      return {
        target: `${id}/${listed.name}`,
        payload: { id, name: listed.name, digest: facts.digestOf(listed.name), perDay: listed.maxPerDay },
        confirmCost: `$${listed.capUsd}`,
        summary: [
          `Let ${id} start ${listed.name}`,
          `${listed.name} changes code: each start is a job of at most $${listed.capUsd}, at most ${listed.maxPerDay} a day, on the issue that ${listed.issues.join(" or ")} keeps for the event`,
          barSaid(listed.bar),
          "Checked again before each start: this switch, the list, the issue is open, nothing else works on it, every budget and pause",
          ...(facts.stopped ? ["Every learning automation's starts are stopped now: it starts nothing until a person resumes them"] : []),
          "A change to its instruction, its model, its list or the automation puts it back in shadow and starts the count again",
          "Audited as dispatcher-start-on",
        ],
      };
    },
    async apply(entry, ctx) {
      // Judged again at the Confirm: the bar and what is set, as they are now.
      const { id, name, digest } = entry.payload;
      const t = await listedTarget({ id, name }, ctx);
      if (t.refusal) return { invalid: t.refusal };
      if (t.facts.digestOf(name) !== digest) return { invalid: `the instruction, the model, the list or ${name} itself changed since the preview; nothing was changed: preview it again` };
      if (t.listed.state === "off" || !t.listed.bar.met) return { invalid: `${name} is switched off, or its record in shadow no longer meets its bar; nothing was changed` };
      return wroteOr(await ctx.a.dispatchers.switchStart(id, name, { on: true, by: byOf(ctx), digest }), "the switch");
    },
  },
  {
    name: "dispatcher-start-off",
    kind: "dispatcher-start-off",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const t = await listedTarget(body, ctx);
      if (t.refusal) return t;
      if (t.listed.state !== "on") return { unchanged: `${t.listed.name} is in shadow for ${t.id} already; nothing was changed` };
      return {
        target: `${t.id}/${t.listed.name}`,
        payload: { id: t.id, name: t.listed.name },
        summary: [`Put ${t.listed.name} back in shadow for ${t.id}`, "A run in line for it and not started yet is refused at its pickup; one that runs finishes", "What it would start is written down again, for your word", "Audited as dispatcher-start-off"],
      };
    },
    async apply(entry, ctx) {
      return wroteOr(await ctx.a.dispatchers.switchStart(entry.payload.id, entry.payload.name, { on: false }), "the switch");
    },
  },
  {
    name: "dispatcher-starts-stop",
    kind: "dispatcher-starts-stop",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(_body, ctx) {
      const is = await ctx.a.dispatchers.startsStop();
      if (is.unreadable) return { refusal: STARTS_UNREAD, status: 503, state: "valkey" };
      if (is.row) return { unchanged: "every learning automation's starts are stopped already; nothing was changed" };
      return { target: "dispatcher-starts", payload: {}, summary: ["Stop every start of every learning automation", "None starts a job, read-only ones too, until a person resumes them; one in line and not started yet is refused at its pickup, and one that runs finishes", "They go on reading, waiting and writing down", "Audited as dispatcher-starts-stop"] };
    },
    apply: async (_entry, ctx) => wroteOr(await ctx.a.dispatchers.stopStarts(true, byOf(ctx)), "the stop"),
  },
  {
    name: "dispatcher-starts-resume",
    kind: "dispatcher-starts-resume",
    paid: true,
    bulk: false,
    needs: NEEDS,
    async preview(_body, ctx) {
      const is = await ctx.a.dispatchers.startsStop();
      if (is.unreadable) return { refusal: STARTS_UNREAD, status: 503, state: "valkey" };
      if (!is.row) return { unchanged: "no stop is set on the starts of learning automations; nothing was changed" };
      return { target: "dispatcher-starts", payload: { seen: is.row.seen }, summary: ["Let learning automations start again", `${is.row.by ? `Stopped by ${is.row.by} at ${utcText(is.row.at)}. ` : ""}Each starts what its list lets it, from its next step on: read-only investigations, and the automations a person let it start`, "What was asked for while they were stopped is not started now", "Audited as dispatcher-starts-resume"] };
    },
    async apply(entry, ctx) {
      const out = await ctx.a.dispatchers.stopStarts(false, byOf(ctx), entry.payload.seen);
      return out?.gone ? { invalid: "the stop you saw is gone or somebody set another one since, so nothing was changed; look again" } : wroteOr(out, "the stop");
    },
  },
  {
    name: "dispatcher-proposal-dismiss",
    kind: "dispatcher-proposal-dismiss",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(body, ctx) {
      const named = idOf(body);
      if (named.refusal) return named;
      if (typeof body?.proposal !== "string" || !START_ID_RE.test(body.proposal)) return { refusal: "a proposal's id is 32 lowercase hex characters; nothing was changed" };
      const read = await ctx.a.dispatchers.proposed("operator");
      if (read.unreadable) return { refusal: STARTS_UNREAD, status: 503, state: "valkey" };
      if (!(read.rows ?? []).some((p) => p.dispatcher === named.id && p.id === body.proposal)) return { unchanged: "that proposal no longer waits; nothing was changed" };
      return { target: named.id, payload: { id: named.id, proposal: body.proposal }, summary: [`Put aside what ${named.id} proposed`, "The same one is not proposed again for 30 days", "Audited as dispatcher-proposal-dismiss"] };
    },
    async apply(entry, ctx) {
      const out = await ctx.a.dispatchers.dismissProposal(entry.payload.id, entry.payload.proposal, byOf(ctx));
      return out?.gone ? { invalid: "that proposal no longer waits; nothing was changed" } : wroteOr(out, "the proposal");
    },
  },
];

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
      // The rule its Needs you item says (`workflowResumeHold`): a resume that would stop it for a person again at once is refused.
      const held = workflowResumeHold(t.record, t.entry, typeof ctx.now === "function" ? ctx.now() : Date.now());
      if (held) return { refusal: `Workflow ${short} of ${t.id} is not resumed: ${held.words}; nothing was changed`, status: 409 };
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
  ...START_ACTIONS,
];

export const DISPATCHER_WRITE_RULES = {
  "dispatcher-start-mark": {
    fields: ["id", "start", "word"],
    danger: false,
    undo: (out) => (out.payload.was === null ? `Mark it ${out.payload.word === "right" ? "wrong" : "right"} instead; a mark is not taken off again` : `Mark it ${out.payload.was} again`),
    inverse: (out) => (out.payload.was === null ? null : { action: "dispatcher-start-mark", body: { id: out.payload.id, start: out.payload.start, word: out.payload.was } }),
    confirmLabel: (out) => `Mark it ${out.payload.word}`,
    done: (out) => `Marked a start of ${out.payload.name} ${out.payload.word}`,
  },
  "dispatcher-start-on": {
    fields: ["id", "name"],
    danger: false,
    undo: (out) => `Put ${out.payload.name} back in shadow; a run it started keeps running`,
    inverse: (out) => ({ action: "dispatcher-start-off", body: { id: out.payload.id, name: out.payload.name } }),
    confirmLabel: (out) => `Let it start ${out.payload.name}`,
    done: (out) => `${out.payload.id} may start ${out.payload.name}`,
  },
  "dispatcher-start-off": {
    fields: ["id", "name"],
    danger: false,
    undo: (out) => `Let it start ${out.payload.name} again, once its record in shadow meets its bar`,
    inverse: () => null,
    confirmLabel: (out) => `Put ${out.payload.name} back in shadow`,
    done: (out) => `${out.payload.name} is in shadow for ${out.payload.id}`,
  },
  "dispatcher-starts-stop": {
    fields: [],
    danger: false,
    undo: () => "Let them start again, with Confirm",
    inverse: () => ({ action: "dispatcher-starts-resume", body: {} }),
    confirmLabel: () => "Stop every start",
    done: () => "Stopped every start of every learning automation",
  },
  "dispatcher-starts-resume": {
    fields: [],
    danger: false,
    undo: () => "Stop every start again",
    inverse: () => ({ action: "dispatcher-starts-stop", body: {} }),
    confirmLabel: () => "Let them start again",
    done: () => "Learning automations may start again",
  },
  "dispatcher-proposal-dismiss": {
    fields: ["id", "proposal"],
    danger: false,
    undo: () => "it is not brought back; New automation makes one like it",
    inverse: () => null,
    confirmLabel: () => "Not now",
    done: (out) => `Put aside what ${out.payload.id} proposed`,
  },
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
