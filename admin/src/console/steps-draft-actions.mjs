/**
 * Ask pi for the steps of a To do (issue #1743, the WorkTodo card): `steps-draft`, which buys them, and `steps-draft-stop`, entries of the console's one action table.
 *
 * IT SPENDS MONEY ON A PRESS, so it is previewed and confirmed as every paid action is: the preview names the model, what goes to it and the most it can cost. Policy `person`:
 * no agent token, no tool, no fleet chat card and no kept page asks for one. A request is asked for once as it stands, so a second press, a second tab and a lost answer lead to
 * the one there is, and only a person who saw it end buys another (`again`).
 *
 * NOTHING IS WRITTEN HERE. The worker writes the steps into the request, and only while that is still open and asks what it asked at the press.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { STEPS_DRAFTS_DAY, STEPS_DRAFTS_IN_HAND, STEPS_DRAFT_WAIT_MS, isStepsDraftId, stepsDraftJobId } from "@edgehero/pi-dispatch/steps-draft";
import { writeUnanswered } from "../job-actions.mjs";
import { escapeInterpreted } from "../panel.mjs";
import { planStepsDraft, stepsTermsOf } from "../steps-draft-view.mjs";
import { draftShort, draftShortSaid } from "../task-draft-view.mjs";
import { draftLoginLive } from "./draft-login-live.mjs";
import { modelKnown } from "./new-task-actions.mjs";
import { byOf } from "./roadmap-actions.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const FULL = Object.freeze({
  busy: `pi writes the steps of ${STEPS_DRAFTS_IN_HAND} To dos at this moment, which is the most at once: try again when one is done`,
  day: `${STEPS_DRAFTS_DAY} To dos were asked for today, which is the most in a day (UTC)`,
  full: "no room is left to keep another ask: try again in a moment",
});
const listed = (ns) => (ns.length === 1 ? `Step ${ns[0]}` : `Steps ${ns.slice(0, -1).join(", ")} and ${ns.at(-1)}`);
export const STEPS_DRAFT_ACTION_NAMES = Object.freeze(["steps-draft", "steps-draft-stop"]);

export const STEPS_DRAFT_ACTIONS = [
  {
    name: "steps-draft",
    kind: "steps-draft",
    paid: true,
    bulk: false,
    forgetsQuestions: true,
    needs: Object.freeze(["rm", "paths", "stepsDrafts"]),
    async preview(body, ctx) {
      const { questionId, generation, again: asked } = body ?? {};
      const got = await ctx.a.rm.readOpenTodo({ url: ctx.a.paths.valkeyUrl, id: questionId, generation, now: ctx.now });
      if (got.refusal) return { refusal: got.refusal };
      const terms = stepsTermsOf({ env: ctx.a.env ?? {}, overlay: ctx.reserveInputs().overlay ?? {} });
      const plan = planStepsDraft({ record: got.record, again: asked, terms });
      if (plan.refusal) return plan;
      const { fields, again, wanted, of } = plan;
      const model = `${fields.provider}/${fields.model}`;
      if (modelKnown(ctx, fields.provider, fields.model) === false) return { refusal: `no price is known here for ${model}, the deployment's model, and this needs one: pick another on Settings. Nothing was asked` };
      const same = await ctx.a.stepsDrafts.sameAs(fields);
      if (same?.unreadable) return { refusal: "the deployment's Valkey did not answer, so whether pi was asked already is not known. Nothing was asked", status: 503, state: "valkey" };
      if (same?.id && same.id !== again) return { refusal: "pi was asked for these steps already: reload the page to see where that stands. Nothing was asked" };
      const held = await draftLoginLive(ctx, terms);
      if (held) return held;
      const needs = ctx.a.draftNeeds?.(fields, plan.weighed) ?? null;
      if (draftShort(fields, needs) && draftShort(fields, needs, (await ctx.reserveInputsLive()).notional)) return { refusal: `${draftShortSaid(terms, needs).join(" ")} Nothing was asked` };
      const reserve = ctx.a.rm.estimateReserve?.({ kind: "local", taskDraft: {}, provider: fields.provider, model: fields.model, models: [model], maxCostUsd: formatMicros(fields.capMicros) }, ctx.reserveInputs()) ?? null;
      if (reserve?.invalid) return { refusal: `${reserve.invalid}. Nothing was asked` };
      const [kind, repo] = [fields.member.slice(0, fields.member.indexOf(":")), fields.member.slice(fields.member.indexOf(":") + 1)];
      const lines = [
        `This request stays, and gets its steps: ${listed(wanted)} of its ${of} ${wanted.length === 1 ? "is" : "are"} written anew, the others stay as they are, and so do their ticks`,
        `One short run, ${usd(fields.capMicros)} at most, held before it starts. It counts on ${repo} as a run of its own does`,
        `${model} reads this request, the files of ${repo} that those steps name and, where they send you there, the text of its issue. It has no tool and changes nothing else`,
        `A machine takes it within ${STEPS_DRAFT_WAIT_MS / 60_000} minutes, or nothing is spent`,
        "Read what it wrote before you do it, as with every step pi writes",
      ].map(escapeInterpreted);
      return { target: fields.question, payload: { fields, again }, reserve, holds: [{ data: { kind, repo, provider: fields.provider, model: fields.model, models: [model] }, reserve }], summary: [`Ask pi for the steps, for up to ${usd(fields.capMicros)}`, ...lines] };
    },
    async apply(entry, ctx) {
      const { fields, again } = entry.payload;
      const out = await ctx.a.stepsDrafts.add({ ...fields, by: byOf(ctx) }, { again });
      if (out?.unreadable) return { invalid: "Valkey did not answer keeping this, so a run may or may not be on its way: reload the page and you see the one there is", partial: true };
      const kept = (id) => ({ ok: true, jobId: stepsDraftJobId(id) });
      // Pressed twice, in two tabs, or after an answer that was lost: the one there is, and nothing is bought for this one.
      if (out?.outcome === "same") return kept(out.id);
      if (Object.hasOwn(FULL, out?.outcome ?? "")) return { invalid: `${FULL[out.outcome]}. Nothing was asked` };
      if (out?.outcome !== "added") return { invalid: "this was not kept, so nothing was asked: try again" };
      const { id } = out.draft;
      const queued = await ctx.a.rm.enqueueStepsDraft(id, { url: ctx.a.paths.valkeyUrl });
      if (queued?.unreachable) {
        const ended = await ctx.a.stepsDrafts.unqueued(id);
        return ended?.unreadable ? { invalid: "Valkey stopped answering: no run is on its way, and nothing is spent. After 10 minutes the page lets you ask again", partial: true } : { unreachable: true };
      }
      // Queued, or perhaps queued: the page follows it either way, and one that never was expires there with nothing spent.
      return kept(id);
    },
  },
  {
    name: "steps-draft-stop",
    kind: "steps-draft-stop",
    paid: false,
    bulk: false,
    forgetsQuestions: true,
    needs: Object.freeze(["stepsDrafts", "fleet"]),
    async preview(body, ctx) {
      const id = body?.draft;
      if (!isStepsDraftId(id)) return { refusal: "draft must be the id of an ask" };
      const got = await ctx.a.stepsDrafts.read(id);
      if (got?.unreadable) return { refusal: "the deployment's Valkey did not answer, so where it stands is not known", status: 503, state: "valkey" };
      if (got?.draft?.state !== "pending" && got?.draft?.state !== "running") return { refusal: "this is over already: reload the page to see it" };
      return {
        target: stepsDraftJobId(id), payload: { id },
        summary: ["Stop pi writing these steps", got.draft.state === "running" ? "pi is at it: its machine is asked to stop it, and what it used until then is spent" : "It has not begun, so it never will, and nothing is spent", "The request stays as it is"],
      };
    },
    async apply(entry, ctx) {
      const { id } = entry.payload;
      const got = await ctx.a.stepsDrafts.stop(id);
      if (got?.unreadable) return writeUnanswered(got, { what: "It", done: "stopped", asked: "the stop", next: "Reload the page to see where it stands." });
      if (got?.stopped === "stopped") return { ok: true, jobId: stepsDraftJobId(id) };
      if (got?.stopped !== "running") return { invalid: "this was over by then: reload the page to see it" };
      const res = await ctx.a.fleet.cancelActive({ jobId: stepsDraftJobId(id) });
      if (res?.note) return { invalid: res.note };
      if (res?.ack !== undefined) return { ok: true, jobId: stepsDraftJobId(id) };
      return { invalid: "its machine did not answer, so it may still be at it: the page says how it ends" };
    },
  },
];

/** Their write rules; `paidLabel` is the table's own, so this paid confirm names its cost as every other one does. */
export const stepsDraftWriteRules = (paidLabel) => ({
  "steps-draft": {
    fields: ["questionId", "generation", "again"], danger: false,
    undo: () => "What it spent is spent. It writes the steps and nothing else, and the request stays yours to answer.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Ask pi", out.reserve),
    done: () => "Asked pi for the steps of a To do",
  },
  "steps-draft-stop": {
    fields: ["draft"], danger: false,
    undo: () => "Ask for the steps again on the same To do.",
    inverse: () => null,
    confirmLabel: () => "Stop it",
    done: () => "Stopped pi writing the steps of a To do",
  },
});
