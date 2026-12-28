/**
 * Pass a request to someone (issue #1706, the WorkTaskCalm card's "Pass it to someone"): a person's alone, one name beside a request that
 * waits, kept by `needs-passed.mjs`. It gives no rights, tells nobody and writes nothing to the forge; its Undo puts the name of before back.
 * The audit row names the request's id and its target, as an answer's does, and never a word of the request.
 */
import { TOKEN_NAME_RE } from "@edgehero/pi-dispatch/console-tokens";
import { HELD_ID_RE } from "../needs-passed.mjs";
import { holdIdOf } from "./needs-you.mjs";

export const PASS_ACTION = "request-pass";
export const PASS_WORDS = Object.freeze({
  unread: "Who has this request could not be read, so nothing was changed. Try again in a moment.",
  unreadList: "What waits for a person could not be read, so nothing was changed. Try again in a moment.",
  over: "This request waits for nobody any more, so there is nothing to pass on.",
  changed: "Someone passed this request on since the preview. Look at who has it, then try again.",
});
const refuse = (refusal, status = 409) => ({ refusal, status });
const byOf = (ctx) => (TOKEN_NAME_RE.test(ctx.session?.name ?? "") ? ctx.session.name : "console");

export function makePassActions({ snapshotOf }) {
  return [{
    name: PASS_ACTION, kind: PASS_ACTION, paid: false, bulk: false, needs: Object.freeze(["passed", "fleet"]),
    async preview(body, ctx) {
      const { id, to = "" } = body ?? {};
      if (typeof id !== "string" || !HELD_ID_RE.test(id)) return refuse("id must name a request that waits for a person", 400);
      if (typeof to !== "string" || (to !== "" && !TOKEN_NAME_RE.test(to))) return refuse("to must be the name of a person of this console, or nobody", 400);
      const [got, fleet] = await Promise.all([ctx.a.passed.read(), snapshotOf(ctx)]);
      if (got.unread) return { ...refuse(PASS_WORDS.unread, 503), state: "valkey" };
      if (fleet.refusal) return fleet;
      // Unread is not answered: the ones that wait could not be looked at.
      if (fleet.snapshot.parkedUnreachable) return { ...refuse(PASS_WORDS.unreadList, 503), state: "valkey" };
      const row = (Array.isArray(fleet.snapshot.parked) ? fleet.snapshot.parked : []).find((p) => holdIdOf(p) === id);
      if (row === undefined) return refuse(PASS_WORDS.over, 404);
      if (to !== "" && !got.people.includes(to)) return refuse(`${to} can't sign in here as an operator, so they could not answer it. Nothing was changed.`, 400);
      const was = got.rows[id] ?? null;
      if ((was?.to ?? "") === to) return { unchanged: to === "" ? "Nobody has this request, so there is nothing to take back." : `${to} has this request already.` };
      const target = typeof row.target === "string" ? row.target : id;
      const own = to !== "" && to === byOf(ctx);
      return {
        target,
        payload: { id, to: to === "" ? null : to, was },
        plan: { to: to === "" ? null : to, before: was?.to ?? null, own },
        summary: [
          to === "" ? "Take this request back" : own ? "Take this request yourself" : `Pass this request to ${to}`,
          ...(was === null ? [] : [`${was.to} has it now, from ${was.by}`]),
          "Every operator reads the name beside it, and any of them can still answer it",
          "Nobody gets a message, and nothing changes on the forge",
        ],
      };
    },
    async apply(entry, ctx) {
      const { id, to, was } = entry.payload;
      // It may have been answered since the preview: a name would then stay beside nothing. Where that can't be read, the write goes on.
      const fleet = await snapshotOf(ctx);
      if (Array.isArray(fleet.snapshot?.parked) && !fleet.snapshot.parkedUnreachable && !fleet.snapshot.parked.some((p) => holdIdOf(p) === id)) return { invalid: PASS_WORDS.over };
      const answer = await ctx.a.passed.pass(id, { to, by: byOf(ctx), was });
      return answer === "ok" ? { ok: true } : { invalid: PASS_WORDS.changed };
    },
  }];
}

export const PASS_WRITE_RULES = Object.freeze({
  [PASS_ACTION]: {
    fields: ["id", "to"], danger: false,
    undo: (out) => (out.plan.before === null ? "Take it back from them" : `Pass it back to ${out.plan.before}`),
    inverse: (out) => ({ action: PASS_ACTION, body: { id: out.payload.id, to: out.plan.before ?? "" } }),
    confirmLabel: (out) => (out.plan.to === null ? "Take it back" : out.plan.own ? "Take it" : `Pass it to ${out.plan.to}`),
    done: (out) => (out.plan.to === null ? "Nobody has the request by name any more" : out.plan.own ? "The request is yours" : `Passed the request to ${out.plan.to}`),
  },
});
