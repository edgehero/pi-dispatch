/**
 * Let pi propose parts (issue #1668, the WorkProgressCalm card): `parts-draft`, which buys one proposal, and `parts-draft-stop`, entries of the
 * console's one action table. Adding what was proposed is a write of projects.json like any other (`parts-add`, project-part-actions.mjs).
 *
 * IT SPENDS MONEY ON A PRESS, so it is previewed and confirmed as every paid action is: the preview names the model, the most it can cost and what
 * the job reads. Policy `person`: no agent token, no tool, no fleet chat card and no kept page asks for one. A proposal is kept once per project as
 * it is, so a second press, a second tab and a lost answer lead to the one there is, and only a person who saw it end buys another (`again`).
 *
 * IT NAMES NOTHING. What pi hands back fills a form a person changes, looks at and confirms.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { PARTS_DRAFTS_DAY, PARTS_DRAFTS_IN_HAND, PARTS_DRAFT_WAIT_MS, isPartsDraftId, partsDraftJobId } from "@edgehero/pi-dispatch/parts-draft";
import { PARTS_MAX, partsOf } from "@edgehero/pi-dispatch/project-parts";
import { writeUnanswered } from "../job-actions.mjs";
import { escapeInterpreted } from "../panel.mjs";
import { partsDraftWeighed, planPartsDraft } from "../parts-draft-view.mjs";
import { draftShort, draftShortSaid, draftTermsOf } from "../task-draft-view.mjs";
import { projectAt } from "../write-plans.mjs";
import { draftLoginLive } from "./draft-login-live.mjs";
import { modelKnown } from "./new-task-actions.mjs";
import { byOf } from "./roadmap-actions.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const FULL = Object.freeze({
  busy: `${PARTS_DRAFTS_IN_HAND} proposals wait or run at this moment, which is the most at once: try again when one is done, or name the parts yourself`,
  day: `${PARTS_DRAFTS_DAY} proposals were asked for today, which is the most in a day (UTC): name the parts yourself, which is free`,
  full: "no room is left to keep another proposal: try again in a moment",
});
const listed = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
export const PARTS_DRAFT_ACTION_NAMES = Object.freeze(["parts-draft", "parts-draft-stop"]);

export const PARTS_DRAFT_ACTIONS = [
  {
    name: "parts-draft",
    kind: "parts-draft",
    paid: true,
    bulk: false,
    needs: Object.freeze(["rm", "paths", "partsDrafts"]),
    async preview(body, ctx) {
      const { project, again: asked } = body ?? {};
      if (typeof project !== "string") return { refusal: "say which project this is for. Nothing was asked" };
      const at = projectAt(ctx.a.paths, project, ctx.fs);
      if (at.refusal) return { refusal: at.refusal };
      const { cur } = at;
      const plan = planPartsDraft({ project: cur, again: asked, terms: draftTermsOf({ env: ctx.a.env ?? {}, overlay: ctx.reserveInputs().overlay ?? {} }) });
      if (plan.refusal) return plan;
      const { fields, again } = plan;
      const model = `${fields.provider}/${fields.model}`;
      if (modelKnown(ctx, fields.provider, fields.model) === false) return { refusal: `no price is known here for ${model}, the deployment's model, and a proposal needs one: pick another on Settings, or name the parts yourself. Nothing was asked` };
      const same = await ctx.a.partsDrafts.sameAs(fields);
      if (same?.unreadable) return { refusal: "the deployment's Valkey did not answer, so whether pi has proposed parts already is not known. Nothing was asked", status: 503, state: "valkey" };
      if (same?.id && same.id !== again) return { refusal: `pi was asked this for ${cur.id} already: reload the page to see where it stands. Nothing was asked` };
      const held = await draftLoginLive(ctx, fields);
      if (held) return held;
      const needs = ctx.a.draftNeeds?.(fields, partsDraftWeighed(cur)) ?? null;
      if (draftShort(fields, needs) && draftShort(fields, needs, (await ctx.reserveInputsLive()).notional)) return { refusal: `${draftShortSaid(fields, needs).join(" ")} Nothing was asked` };
      const reserve = ctx.a.rm.estimateReserve?.({ kind: "local", taskDraft: {}, provider: fields.provider, model: fields.model, models: [model], maxCostUsd: formatMicros(fields.capMicros) }, ctx.reserveInputs()) ?? null;
      if (reserve?.invalid) return { refusal: `${reserve.invalid}. Nothing was asked` };
      const [first] = fields.members;
      const repos = fields.members.map((m) => m.slice(m.indexOf(":") + 1));
      const unread = cur.members.length - fields.members.length;
      const lines = [
        `Model: ${model}`,
        `It reads the names of the folders, the labels and the start of the README of ${listed(repos)}, and no other file${unread > 0 ? `. ${unread === 1 ? "One member" : `${unread} members`} of the project ${unread === 1 ? "is" : "are"} left out: pi reads five repositories at most, and no folder` : ""}`,
        `It proposes at most ${PARTS_MAX - partsOf(cur).length} parts, which fill a form. Nothing is added until you confirm it there`,
        `It stops at ${usd(fields.capMicros)} at most, held before it starts, and counts on ${cur.id} and ${repos[0]} as a run of theirs does`,
        `A machine takes it within ${PARTS_DRAFT_WAIT_MS / 60_000} minutes, or nothing is spent`,
      ].map(escapeInterpreted);
      return {
        target: cur.id, payload: { fields, again }, reserve,
        // Counted by the worker as its first repository's, whose project it is of.
        holds: [{ data: { kind: first.slice(0, first.indexOf(":")), repo: repos[0], provider: fields.provider, model: fields.model, models: [model] }, reserve }],
        summary: [`Let pi propose the parts of ${cur.id}, for up to ${usd(fields.capMicros)}`, ...lines],
      };
    },
    async apply(entry, ctx) {
      const { fields, again } = entry.payload;
      const out = await ctx.a.partsDrafts.add({ ...fields, by: byOf(ctx) }, { again });
      if (out?.unreadable) return { invalid: "Valkey did not answer, so pi may or may not be asked: reload the page, which shows where it stands", partial: true };
      // Pressed twice, in two tabs, or after an answer that was lost: the one there is, and nothing is bought for this one.
      if (out?.outcome === "same") return { ok: true, jobId: partsDraftJobId(out.id) };
      if (Object.hasOwn(FULL, out?.outcome ?? "")) return { invalid: `${FULL[out.outcome]}. Nothing was asked` };
      if (out?.outcome !== "added") return { invalid: "what you asked was not kept, so nothing was asked: try again" };
      const { id } = out.draft;
      const queued = await ctx.a.rm.enqueuePartsDraft(id, { url: ctx.a.paths.valkeyUrl });
      if (queued?.unreachable) {
        const ended = await ctx.a.partsDrafts.unqueued(id);
        return ended?.unreadable ? { invalid: "Valkey stopped answering: no proposal is on its way, and nothing is spent. After 10 minutes the page lets you ask again", partial: true } : { unreachable: true };
      }
      // Queued, or perhaps queued: the page follows it either way, and one that never was expires there with nothing spent.
      return { ok: true, jobId: partsDraftJobId(id) };
    },
  },
  {
    name: "parts-draft-stop",
    kind: "parts-draft-stop",
    paid: false,
    bulk: false,
    needs: Object.freeze(["partsDrafts", "fleet"]),
    async preview(body, ctx) {
      const id = body?.draft;
      if (!isPartsDraftId(id)) return { refusal: "draft must be the id of a proposal" };
      const got = await ctx.a.partsDrafts.read(id);
      if (got?.unreadable) return { refusal: "the deployment's Valkey did not answer, so where the proposal stands is not known", status: 503, state: "valkey" };
      if (got?.draft?.state !== "pending" && got?.draft?.state !== "running") return { refusal: "this proposal is over already: reload the page to see it" };
      return {
        target: partsDraftJobId(id), payload: { id },
        summary: ["Stop pi's proposal", got.draft.state === "running" ? "pi is at it: its machine is asked to stop it, and what it used until then is spent" : "It has not begun, so it never will, and nothing is spent"],
      };
    },
    async apply(entry, ctx) {
      const { id } = entry.payload;
      const got = await ctx.a.partsDrafts.stop(id);
      if (got?.unreadable) return writeUnanswered(got, { what: "The proposal", done: "stopped", asked: "the stop", next: "Reload the page to see where it stands." });
      if (got?.stopped === "stopped") return { ok: true, jobId: partsDraftJobId(id) };
      if (got?.stopped !== "running") return { invalid: "this proposal was over by then: reload the page to see it" };
      const res = await ctx.a.fleet.cancelActive({ jobId: partsDraftJobId(id) });
      if (res?.note) return { invalid: res.note };
      if (res?.ack !== undefined) return { ok: true, jobId: partsDraftJobId(id) };
      return { invalid: "its machine did not answer, so it may still be at it: the page says how it ends" };
    },
  },
];

/** Their write rules; `paidLabel` is the table's own, so this paid confirm names its cost as every other one does. */
export const partsDraftWriteRules = (paidLabel) => ({
  "parts-draft": {
    fields: ["project", "again"], danger: false,
    undo: () => "What it spent is spent. It names no part, and it goes from here after a day.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Ask pi", out.reserve),
    done: (out) => `Asked pi to propose the parts of ${out.target}`,
  },
  "parts-draft-stop": {
    fields: ["draft"], danger: false,
    undo: () => "Ask again on the project's Progress.",
    inverse: () => null,
    confirmLabel: () => "Stop it",
    done: () => "Stopped pi's proposal",
  },
});
