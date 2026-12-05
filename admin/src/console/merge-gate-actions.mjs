/**
 * The stop that reaches every worker (issue #1228, `INT-MERGE-GATE-STATE` "merge-gate:stop"): two entries of the console's
 * one action table, previewed and confirmed through its one pipeline (`actions.mjs`), each confirm through
 * `auditedWrite`, so a stop or resume that cannot be audited does not happen.
 *
 *   merge-gate-stop    stores `merge-gate:stop`. From the next look on, on every worker, the merge gate merges nothing and
 *                      asks for no review; a look already past the stop reads it again right before its merge. Stopping
 *                      only prevents harm, so an operator or an agent token may stop (policy unattended, as the fleet
 *                      pause is), and it spends nothing.
 *   merge-gate-resume  clears that key alone. Merging resumes on every worker whose own boot switch (`PI_MERGE_GATE`)
 *                      allows it. A person's alone.
 *
 * Neither writes a grant: a grant's mode is the trigger page's switch (`merge-grant-on`, `merge-grant-shadow`).
 */
import { utcText } from "./panels/common.mjs";

/** A preview whose read of the stop Valkey did not answer: nothing is written at a preview, so nothing was changed. */
export const MERGE_GATE_STOP_UNREAD = "the deployment's Valkey did not answer the read of the merge stop, so this could not be previewed; nothing was changed; try again";

const NEEDS = Object.freeze(["mergeGate"]);
const codeOf = (e) => (typeof e === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(e) ? e : "error");

/** Who the console says did it: the session's name, or the console's word. */
function byOf(ctx) {
  const name = typeof ctx.session?.name === "string" ? ctx.session.name : "";
  return name !== "" && name.length <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(name) ? name : "console";
}

export const MERGE_GATE_ACTIONS = [
  {
    name: "merge-gate-stop",
    kind: "merge-gate-stop",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(_body, ctx) {
      const stored = await ctx.a.mergeGate.stopOf();
      if (stored.unreadable) return { refusal: MERGE_GATE_STOP_UNREAD, status: 503, state: "valkey" };
      if (stored.row) return { unchanged: `merging is already stopped, by ${stored.row.by}${stored.row.at ? ` at ${utcText(stored.row.at)}` : ""}; nothing was changed` };
      return {
        target: "merge-gate:stop",
        payload: {},
        summary: [
          "Stop all merging: on every worker, the merge gate merges nothing and asks for no review from its next look",
          "A look already under way reads the stop again right before its merge; a pull request already merged stays merged",
          "Grants keep their mode, and shadow decisions record the stop as their reason",
          "Only a person resumes merging",
          "Audited as merge-gate-stop",
        ],
      };
    },
    async apply(_entry, ctx) {
      const out = await ctx.a.mergeGate.setStop(byOf(ctx), Date.now());
      if (out?.ok) return { ok: true };
      return { invalid: `Valkey did not answer the stop (${codeOf(out?.unreadable)}), so merging may or may not be stopped: look at a trigger's Merge grant card before trying again`, partial: true };
    },
  },
  {
    name: "merge-gate-resume",
    kind: "merge-gate-resume",
    paid: false,
    bulk: false,
    needs: NEEDS,
    async preview(_body, ctx) {
      const stored = await ctx.a.mergeGate.stopOf();
      if (stored.unreadable) return { refusal: MERGE_GATE_STOP_UNREAD, status: 503, state: "valkey" };
      if (!stored.row) return { unchanged: "merging is not stopped; nothing was changed" };
      return {
        target: "merge-gate:stop",
        // The stop this preview read: a confirm clears that one alone, never one set again since.
        payload: { by: stored.row.by, at: stored.row.at },
        summary: [
          `Resume merging, stopped by ${stored.row.by}${stored.row.at ? ` at ${utcText(stored.row.at)}` : ""}`,
          "Every grant in merge mode merges again from its next look, on every worker whose own PI_MERGE_GATE allows it",
          "Audited as merge-gate-resume",
        ],
      };
    },
    async apply(entry, ctx) {
      const now = await ctx.a.mergeGate.stopOf();
      if (now.unreadable) return { invalid: `Valkey did not answer the read of the stop (${codeOf(now.unreadable)}); nothing was changed: try again` };
      if (!now.row) return { ok: true };
      if (now.row.by !== entry.payload?.by || now.row.at !== entry.payload?.at) return { invalid: `merging was stopped again since this preview, by ${now.row.by}; nothing was changed: preview the resume again` };
      const out = await ctx.a.mergeGate.clearStop();
      if (out?.unreadable) return { invalid: `Valkey did not answer the resume (${codeOf(out.unreadable)}), so merging may or may not be resumed: look at a trigger's Merge grant card before trying again`, partial: true };
      return { ok: true };
    },
  },
];

export const MERGE_GATE_WRITE_RULES = {
  "merge-gate-stop": {
    fields: [],
    danger: false,
    undo: () => "Resume merging, a person's alone",
    inverse: () => ({ action: "merge-gate-resume", body: {} }),
    confirmLabel: () => "Stop all merging",
    done: () => "Stopped all merging, on every worker",
  },
  "merge-gate-resume": {
    fields: [],
    danger: false,
    undo: () => "Stop all merging again",
    inverse: () => ({ action: "merge-gate-stop", body: {} }),
    confirmLabel: () => "Resume merging",
    done: () => "Resumed merging, on every worker whose own switch allows it",
  },
};
