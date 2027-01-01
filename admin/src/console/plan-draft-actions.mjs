/**
 * pi's draft of a goal's tasks (issue #1707, the WorkGoalTasksCalm card): `plan-draft`, which buys one, and `plan-draft-stop`, entries of the console's one action table. Making the tasks is
 * the person's own confirm (`plan-create`), as of tasks written by hand.
 *
 * IT SPENDS MONEY ON A PRESS, so it is previewed and confirmed as every paid action is: the preview names the model the goal goes to, the most it can cost and what the job reads. Policy
 * `person`: no agent token, no tool, no fleet chat card and no kept page asks for one. A draft is kept once per goal on its project as it is, so a second press, a second tab and a lost answer
 * lead to the one there is, and only a person who saw it end buys another (`again`).
 */
import { PLAN_TASKS_MAX } from "@edgehero/pi-dispatch/goal-plan";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { PLAN_DRAFTS_DAY, PLAN_DRAFTS_IN_HAND, PLAN_DRAFT_WAIT_MS, isPlanDraftId, planDraftJobId } from "@edgehero/pi-dispatch/plan-draft";
import { writeUnanswered } from "../job-actions.mjs";
import { escapeInterpreted } from "../panel.mjs";
import { planDraftWeighed, planPlanDraft } from "../plan-draft-view.mjs";
import { draftShort, draftShortSaid, draftTermsOf } from "../task-draft-view.mjs";
import { projectAt } from "../write-plans.mjs";
import { draftLoginLive } from "./draft-login-live.mjs";
import { textHtml } from "./confirm-view.mjs";
import { html } from "./html.mjs";
import { modelKnown } from "./new-task-actions.mjs";
import { byOf } from "./roadmap-actions.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const FULL = Object.freeze({
  busy: `${PLAN_DRAFTS_IN_HAND} such drafts wait or run at this moment, which is the most at once: try again when one is done, or write the tasks yourself`,
  day: `${PLAN_DRAFTS_DAY} such drafts were asked for today, which is the most in a day (UTC): write the tasks yourself, which is free`,
  full: "no room is left to keep another draft: try again in a moment",
});
const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
/** Where a draft of a goal's tasks is followed and opened: the goal's own form. */
export const planDraftHref = (project, id) => `/tasks/new?goal=1&project=${encodeURIComponent(project)}&draft=${id}`;
export const PLAN_DRAFT_ACTION_NAMES = Object.freeze(["plan-draft", "plan-draft-stop"]);

export const PLAN_DRAFT_ACTIONS = [
  {
    name: "plan-draft",
    kind: "plan-draft",
    paid: true,
    bulk: false,
    needs: Object.freeze(["rm", "paths", "planDrafts"]),
    async preview(body, ctx) {
      const { project, goal, by, again: asked } = body ?? {};
      if (typeof project !== "string") return { refusal: "say which project this goal is for. Nothing was asked" };
      const at = projectAt(ctx.a.paths, project, ctx.fs);
      if (at.refusal) return { refusal: at.refusal };
      const { cur } = at;
      const plan = planPlanDraft({ project: cur, goal, by, again: asked, terms: draftTermsOf({ env: ctx.a.env ?? {}, overlay: ctx.reserveInputs().overlay ?? {} }), env: ctx.a.env ?? {} });
      if (plan.refusal) return plan;
      const { fields, again } = plan;
      const model = `${fields.provider}/${fields.model}`;
      if (modelKnown(ctx, fields.provider, fields.model) === false) return { refusal: `no price is known here for ${model}, the deployment's model, and a draft needs one: pick another on Settings, or write the tasks yourself. Nothing was asked` };
      const same = await ctx.a.planDrafts.sameAs(fields);
      if (same?.unreadable) return { refusal: "the deployment's Valkey did not answer, so whether this goal has a draft already is not known. Nothing was asked", status: 503, state: "valkey" };
      if (same?.id && same.id !== again) {
        const href = planDraftHref(cur.id, same.id);
        return { refusal: `this goal has a draft already: see it at ${href}, or change the goal. Nothing was asked`, refusalHtml: html`This goal has a draft already: <a class="link" href="${href}">see it</a>, or change the goal. Nothing was asked.` };
      }
      const held = await draftLoginLive(ctx, fields);
      if (held) return held;
      const needs = ctx.a.draftNeeds?.(fields, planDraftWeighed(cur, fields.goal)) ?? null;
      if (draftShort(fields, needs) && draftShort(fields, needs, (await ctx.reserveInputsLive()).notional)) return { refusal: `${draftShortSaid(fields, needs).join(" ")} Nothing was asked` };
      const reserve = ctx.a.rm.estimateReserve?.({ kind: "local", taskDraft: {}, provider: fields.provider, model: fields.model, models: [model], maxCostUsd: formatMicros(fields.capMicros) }, ctx.reserveInputs()) ?? null;
      if (reserve?.invalid) return { refusal: `${reserve.invalid}. Nothing was asked` };
      const [first] = fields.members;
      const repos = fields.members.map((m) => m.slice(m.indexOf(":") + 1));
      const unread = cur.members.length - fields.members.length;
      const lines = [
        `Your goal goes to ${model}, with the names of the folders and the start of the README of ${listed(repos)}, and no other file${unread > 0 ? `. ${unread === 1 ? "One member" : `${unread} members`} of the project ${unread === 1 ? "is" : "are"} left out: pi reads five repositories at most, and no folder` : ""}`,
        `pi proposes at most ${PLAN_TASKS_MAX} tasks with their texts and their order, which fill the form. Nothing is opened, started or written on the forge`,
        `It stops at ${usd(fields.capMicros)} at most, held before it starts, and counts on ${cur.id} and ${repos[0]} as a run of theirs does`,
        `A machine takes it within ${PLAN_DRAFT_WAIT_MS / 60_000} minutes, or nothing is spent`,
        "You read the tasks, change what you like, and create them yourself",
      ].map(escapeInterpreted);
      return {
        target: cur.id, payload: { fields, again }, reserve,
        // Counted by the worker as its first repository's, whose project it is of.
        holds: [{ data: { kind: first.slice(0, first.indexOf(":")), repo: repos[0], provider: fields.provider, model: fields.model, models: [model] }, reserve }],
        summary: [`Let pi draft the tasks of this goal, for up to ${usd(fields.capMicros)}`, ...lines],
        diff: textHtml(fields.goal),
      };
    },
    async apply(entry, ctx) {
      const { fields, again } = entry.payload;
      const out = await ctx.a.planDrafts.add({ ...fields, by: byOf(ctx) }, { again });
      if (out?.unreadable) return { invalid: "Valkey did not answer keeping this goal, so a draft may or may not be on its way: ask again and you are shown the one there is", partial: true };
      const kept = (id) => ({ ok: true, planDraft: { id, project: fields.project }, jobId: planDraftJobId(id) });
      // Pressed twice, in two tabs, or after an answer that was lost: the one there is, and nothing is bought for this one.
      if (out?.outcome === "same") return kept(out.id);
      if (Object.hasOwn(FULL, out?.outcome ?? "")) return { invalid: `${FULL[out.outcome]}. Nothing was asked` };
      if (out?.outcome !== "added") return { invalid: "your goal was not kept, so nothing was asked: try again" };
      const { id } = out.draft;
      const queued = await ctx.a.rm.enqueuePlanDraft(id, { url: ctx.a.paths.valkeyUrl });
      if (queued?.unreachable) {
        const ended = await ctx.a.planDrafts.unqueued(id);
        return ended?.unreadable ? { invalid: "Valkey stopped answering: no draft is on its way, and nothing is spent. Ask with the same goal and you are shown where it stands: after 10 minutes its page lets you ask again", partial: true } : { unreachable: true };
      }
      // Queued, or perhaps queued: the page follows it either way, and one that never was expires there with nothing spent.
      return kept(id);
    },
  },
  {
    name: "plan-draft-stop",
    kind: "plan-draft-stop",
    paid: false,
    bulk: false,
    needs: Object.freeze(["planDrafts", "fleet"]),
    async preview(body, ctx) {
      const id = body?.draft;
      if (!isPlanDraftId(id)) return { refusal: "draft must be the id of a draft" };
      const got = await ctx.a.planDrafts.read(id);
      if (got?.unreadable) return { refusal: "the deployment's Valkey did not answer, so where the draft stands is not known", status: 503, state: "valkey" };
      if (got?.draft?.state !== "pending" && got?.draft?.state !== "running") return { refusal: "this draft is over already: reload the page to see it" };
      return {
        target: planDraftJobId(id), payload: { id },
        summary: ["Stop pi's draft", got.draft.state === "running" ? "pi is at it: its machine is asked to stop it, and what it used until then is spent" : "It has not begun, so it never will, and nothing is spent", "Your goal stays where it is"],
      };
    },
    async apply(entry, ctx) {
      const { id } = entry.payload;
      const got = await ctx.a.planDrafts.stop(id);
      if (got?.unreadable) return writeUnanswered(got, { what: "The draft", done: "stopped", asked: "the stop", next: "Reload the page to see where it stands." });
      if (got?.stopped === "stopped") return { ok: true, jobId: planDraftJobId(id) };
      if (got?.stopped !== "running") return { invalid: "this draft was over by then: reload the page to see it" };
      const res = await ctx.a.fleet.cancelActive({ jobId: planDraftJobId(id) });
      if (res?.note) return { invalid: res.note };
      if (res?.ack !== undefined) return { ok: true, jobId: planDraftJobId(id) };
      return { invalid: "its machine did not answer, so it may still be at it: the page says how it ends" };
    },
  },
];

/** Their write rules; `paidLabel` is the table's own, so this paid confirm names its cost as every other one does. */
export const planDraftWriteRules = (paidLabel) => ({
  "plan-draft": {
    fields: ["project", "goal", "by", "again"], danger: false,
    undo: () => "What a draft spent is spent. It opens nothing and starts nothing, and it goes from here after a day.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Draft its tasks", out.reserve),
    done: (out) => `Asked pi to draft a goal's tasks for ${out.target}`,
  },
  "plan-draft-stop": {
    fields: ["draft"], danger: false,
    undo: () => "Ask for another draft on the goal's form.",
    inverse: () => null,
    confirmLabel: () => "Stop the draft",
    done: () => "Stopped pi's draft",
  },
});
