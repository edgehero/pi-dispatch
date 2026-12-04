/**
 * A dispatcher's pause and resume (issue #1097, `INT-CONSOLE-AUDIT-LOG` "Dispatchers", `REQ-OPERATOR-CONSOLE-ACTIONS`):
 * two entries of the console's one action table, previewed and confirmed through its one pipeline (`actions.mjs`), each
 * confirm through `auditedWrite`, so a pause or resume that cannot be audited does not happen. Both are a person's
 * (`action-policy.mjs`): an agent token is refused.
 *
 *   dispatcher-pause   stores `dispatcher:pause:<id>` (`INT-DISPATCHER-STATE`). From then on a new event is journaled
 *                      as paused and a queued decision is refused at pickup, before its hold; a decision already
 *                      running finishes. It spends nothing.
 *   dispatcher-resume  clears that key alone. The dispatcher decides again as the triggers file reads then; one removed
 *                      from the file stays removed, and nothing broader (a fleet pause, a deployment's pause window)
 *                      is cleared.
 *
 * Neither writes the `dispatchers` block, which only a person changes, in the triggers file.
 */
import { dispatcherIdRefusal } from "../dispatchers-view.mjs";
import { utcText } from "./panels/common.mjs";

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
        summary: [
          `Pause dispatcher ${id}: a new event its watch rules admit is journaled as paused, and a decision already queued is refused before it holds anything`,
          "A decision already running finishes and is journaled; a pause spends nothing",
          `Its watch rules (${found.entry.inputs.map((input) => input.watchRule).join(", ")}) keep running as they do`,
          "Resume clears this pause alone",
          "Audited as dispatcher-pause",
        ],
      };
    },
    async apply(entry, ctx) {
      const { id } = entry.payload;
      const out = await ctx.a.dispatchers.setPause(id, byOf(ctx));
      if (out?.ok) return { ok: true };
      return { invalid: `Valkey did not answer the pause (${codeOf(out?.unreadable)}), so ${id} may or may not be paused: look at its page before trying again`, partial: true };
    },
  },
  {
    name: "dispatcher-resume",
    kind: "dispatcher-resume",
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
      if (!stored.row) return { unchanged: `${id} has no stored pause; nothing was changed` };
      const { entry } = found;
      return {
        target: id,
        payload: { id },
        summary: [
          `Resume dispatcher ${id}, paused by ${stored.row.by} at ${utcText(stored.row.at)}`,
          `It decides again each event its watch rules admit, as the triggers file reads then: at most ${entry.limits.decisionsPerDay} decisions and $${entry.limits.maxUsdPerDay} a day, each at most $${entry.decide.maxCostUsd}`,
          "Events journaled while it was paused stay paused; it decides only what its rules admit from now on",
          "Clears only this dispatcher's pause; a fleet pause or a pause window is unchanged",
          "Audited as dispatcher-resume",
        ],
      };
    },
    async apply(entry, ctx) {
      const { id } = entry.payload;
      const out = await ctx.a.dispatchers.clearPause(id);
      if (out?.unreadable) return { invalid: `Valkey did not answer the resume (${codeOf(out.unreadable)}), so ${id} may or may not be resumed: look at its page before trying again`, partial: true };
      return { ok: true };
    },
  },
];

export const DISPATCHER_WRITE_RULES = {
  "dispatcher-pause": {
    fields: ["id"],
    danger: false,
    undo: (out) => `Resume ${out.payload.id}`,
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
};
