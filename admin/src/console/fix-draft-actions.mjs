/**
 * Draft a fix (issue #1314, the WorkZeroTouchCalm card): `zero-touch-draft`, which buys one sentence from pi for a question its runs keep
 * asking, and `zero-touch-draft-stop`, entries of the console's one action table.
 *
 * IT SPENDS MONEY ON A PRESS, so it is previewed and confirmed as every paid action is: the preview names the model, the most it can
 * cost and what the job reads. Policy `person`: no agent token, no tool, no fleet chat card and no kept page asks for one. A draft is
 * kept once per group and trigger as it stands (`makeFixDrafts`), so a second press, a second tab and a lost answer lead to the draft
 * there is, and only a person who saw one end buys another (`again`).
 *
 * IT WRITES NO INSTRUCTION. The draft fills a field of the Zero touch page; the write is `zero-touch-instruction`'s own preview and
 * Confirm, of the exact bytes (`CONST-ISSUE-TEXT-IS-DATA`, its #60 clause).
 */
import { FIX_DRAFT_WAIT_MS, fixDraftJobId, isFixDraftId, roomLeft } from "@edgehero/pi-dispatch/fix-draft";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { fixDraftModel } from "../fix-draft-view.mjs";
import { draftTermsOf } from "../task-draft-view.mjs";
import { draftLoginLive } from "./draft-login-live.mjs";
import { modelKnown } from "./new-task-actions.mjs";
import { byOf } from "./roadmap-actions.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const GROUP_RE = /^[a-f0-9]{32}$/;
const UNREAD = "the deployment's Valkey did not answer, so where the draft stands is not known";

export const FIX_DRAFT_ACTIONS = [
  {
    name: "zero-touch-draft",
    kind: "zero-touch-draft",
    paid: true,
    bulk: false,
    needs: Object.freeze(["rm", "zeroTouch"]),
    async preview(body, ctx) {
      const { groupId, again } = body ?? {};
      if (!GROUP_RE.test(groupId ?? "")) return { refusal: "groupId must be the id of a question group" };
      if (again !== undefined && !isFixDraftId(again)) return { refusal: "again must be the id of a draft" };
      const params = { groupId, ...(again !== undefined && { again }) };
      const got = await ctx.a.zeroTouch.preview("zero-touch-draft", params);
      if (!got.plan) return got;
      const { fields, terms, modelRoles, name, entry } = got.plan;
      const own = draftTermsOf({ env: ctx.a.env ?? {}, overlay: ctx.reserveInputs().overlay ?? {} });
      const picked = fixDraftModel({ terms, modelRoles, project: fields.project, fallback: `${own.provider}/${own.model}` });
      if (picked.unknown) return { refusal: `the role ${picked.unknown}, which drafted fixes are set to run on, names no model here: choose one on Models, or another model under Questions and drafts. Nothing was asked` };
      const slash = picked.ref.indexOf("/");
      const [provider, model] = [picked.ref.slice(0, slash), picked.ref.slice(slash + 1)];
      if (modelKnown(ctx, provider, model) === false) return { refusal: `no price is known here for ${picked.ref}, and a draft needs one: choose another model under Questions and drafts. Nothing was asked` };
      const held = await draftLoginLive(ctx, { provider });
      if (held) return held;
      const reserve = ctx.a.rm.estimateReserve?.({ kind: "local", fixDraft: {}, provider, model, models: [picked.ref], maxCostUsd: formatMicros(fields.capMicros) }, ctx.reserveInputs()) ?? null;
      if (reserve?.invalid) return { refusal: `${reserve.invalid}. Nothing was asked` };
      const n = fields.runs.length;
      const called = name ?? "this group of questions";
      const flow = typeof entry?.run?.flow === "string" ? `, and the ${entry.run.flow} skill where a run's folder is still kept` : "";
      const lines = [
        `Model: ${picked.ref}${picked.role === null ? "" : `, the ${picked.role} role`}`,
        `It reads ${n === 1 ? "1 kept question" : `the ${n} newest kept questions`} of ${called}, trigger ${fields.index + 1}'s instructions as they are${flow}. It is told none of Zero touch's numbers`,
        `It writes one sentence of at most ${roomLeft(entry?.run?.instructions).toLocaleString("en-US")} characters, and why. Nothing is added to the instructions until you confirm it there`,
        `It stops at ${usd(fields.capMicros)} at most, held before it starts, and counts on ${fields.project ?? "no project"} and its repository as a run of theirs does`,
        `A machine takes it within ${FIX_DRAFT_WAIT_MS / 60_000} minutes, or nothing is spent`,
      ];
      const at = fields.member.indexOf(":");
      return {
        target: called,
        payload: { params, fields },
        reserve,
        holds: [{ data: { kind: fields.member.slice(0, at), repo: fields.member.slice(at + 1), provider, model, models: [picked.ref] }, reserve }],
        summary: [`Let pi draft a fix for ${called}, for up to ${usd(fields.capMicros)}`, ...lines],
      };
    },
    apply: (entry, ctx) => ctx.a.zeroTouch.apply("zero-touch-draft", entry, { by: byOf(ctx) }),
  },
  {
    name: "zero-touch-draft-stop",
    kind: "zero-touch-draft-stop",
    paid: false,
    bulk: false,
    needs: Object.freeze(["zeroTouch", "fleet"]),
    async preview(body, ctx) {
      const id = body?.draft;
      if (!isFixDraftId(id)) return { refusal: "draft must be the id of a draft" };
      const got = await ctx.a.zeroTouch.readDraft(id);
      if (got.unreadable) return { refusal: UNREAD, status: 503, state: "valkey" };
      if (got.draft?.state !== "pending" && got.draft?.state !== "running") return { refusal: "this draft is over already: reload the page to see it" };
      return {
        target: fixDraftJobId(id),
        payload: { id },
        summary: ["Stop pi's draft", got.draft.state === "running" ? "pi is at it: its machine is asked to stop it, and what it used until then is spent" : "It has not begun, so it never will, and nothing is spent"],
      };
    },
    async apply(entry, ctx) {
      const { id } = entry.payload;
      const got = await ctx.a.zeroTouch.stopDraft(id);
      if (got.unreadable) return { unreachable: true };
      if (got.unsure) return { invalid: "Valkey did not answer the stop, so the draft may or may not be stopped: reload the page to see where it stands", partial: true };
      if (got.stopped === "stopped") return { ok: true, jobId: fixDraftJobId(id) };
      if (got.stopped !== "running") return { invalid: "this draft was over by then: reload the page to see it" };
      const res = await ctx.a.fleet.cancelActive({ jobId: fixDraftJobId(id) });
      if (res?.note) return { invalid: res.note };
      if (res?.ack !== undefined) return { ok: true, jobId: fixDraftJobId(id) };
      return { invalid: "its machine did not answer, so it may still be at it: the page says how it ends" };
    },
  },
];

/** Their write rules; `paidLabel` is the table's own, so this paid confirm names its cost as every other one does. */
export const fixDraftWriteRules = (paidLabel) => ({
  "zero-touch-draft": {
    fields: ["groupId", "again"],
    danger: false,
    undo: () => "What a draft spent is spent. It changes no instruction, and it goes from here after a week.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Draft it", out.reserve),
    done: (out) => `Asked pi to draft a fix for ${out.target}`,
  },
  "zero-touch-draft-stop": {
    fields: ["draft"],
    danger: false,
    undo: () => "Ask for another draft on Zero touch.",
    inverse: () => null,
    confirmLabel: () => "Stop the draft",
    done: () => "Stopped pi's draft",
  },
});
