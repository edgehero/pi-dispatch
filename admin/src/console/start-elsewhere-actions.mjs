/**
 * Start again on another machine (issue #1734; the WorkHostCalm and WorkTaskCalm cards): a run whose machine does not answer waits in that machine's own
 * line. A person may take it out of there and start it anew, from its start, on any machine that can run it. A signed-in operator's alone, and paid.
 *
 * Its preview is planned as a re-run is (`planRerun`, with the machine it leaves), and the confirm plans it once more: a run that its machine took up
 * again meanwhile is left alone. The recovery leaves its line before the new run is queued, so the queue never runs both, and an attempt that
 * still works on a machine that is only cut off stops once that machine is back (`startElsewhere`).
 */
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { targetFor } from "@edgehero/pi-dispatch/run-history";
import { workItemOfRun } from "../work-view.mjs";
import { shortRef } from "../words.mjs";
import { START_ELSEWHERE_ACTION } from "./start-elsewhere-name.mjs";

export { START_ELSEWHERE_ACTION };

/** `kit` is what actions.mjs already has for a re-run: `{ jobIdOf, text, planned, funnelResult, reserveInputsLive, holdsOf, authority }`. */
export const makeStartElsewhereActions = ({ jobIdOf, text, planned, funnelResult, reserveInputsLive, holdsOf, authority }) => {
  const plan = async (jobId, leaving, ctx, extra = {}) => ctx.a.rm.planRerun({ url: ctx.a.paths.valkeyUrl, logsDir: ctx.a.paths.logsDir, jobId, leaving, triggersPath: ctx.a.paths.triggersPath ?? null, ...(await reserveInputsLive(ctx)), fs: ctx.fs, now: ctx.now, ...extra });
  return Object.freeze([{
    name: START_ELSEWHERE_ACTION, kind: START_ELSEWHERE_ACTION, paid: true, bulk: false, movesTask: true, needs: Object.freeze(["rm", "paths"]),
    async preview(body, ctx) {
      const jobId = jobIdOf(body), host = text(body, "host", { required: true, max: 64 });
      if (!WORKER_NAME_RE.test(host)) return { refusal: "host must be the name of a machine. Nothing was changed", status: 400 };
      const got = planned(await plan(jobId, host, ctx));
      if (!got.plan) return got;
      const p = got.plan;
      const at = targetFor(p.job?.kind ?? p.forge, p.job ?? {});
      const item = workItemOfRun({ jobId, kind: p.job?.kind ?? p.forge, ...(typeof at === "string" && { target: at }) });
      return {
        target: jobId, on: item, expect: { rerunAuthority: authority(p) }, payload: { plan: p, host }, plan: { host, kept: p.leaves.kept, item }, reserve: p.reserve ?? null, holds: holdsOf(p),
        summary: [
          `Start ${item === null ? jobId : shortRef(item)} again on another machine`,
          `It leaves the line of ${host}, where it waits`,
          ...(p.leaves.kept ? [`What it had done on ${host} is not used: it begins from the start`] : ["It begins from the start"]),
          `Any machine that can run it takes it, from queue ${p.queue}`,
          `If ${host} is only cut off, it may still be at work on it. That is paid too, and stops once ${host} is back`,
        ],
      };
    },
    async apply(entry, ctx) {
      const id = /^console-([a-f0-9]{16})$/.exec(entry.payload.plan.deliveryId ?? "");
      if (!id) return { invalid: "The new run's own id is not valid any more; look at it again." };
      // The new run's id is part of how it is routed, so the fresh plan is made with the confirmed one's.
      const random = (n) => { if (n !== 8) throw new Error("unexpected re-run identity size"); return Buffer.from(id[1], "hex"); };
      const fresh = await plan(entry.target, entry.payload.host, ctx, { random, lookAlready: false });
      if (fresh?.unread === true) return { unreachable: true };
      if (typeof fresh?.refusal === "string") return { invalid: fresh.refusal };
      if (!fresh?.plan || authority(fresh.plan) !== entry.expect?.rerunAuthority) return { invalid: "The run or its automation changed since you looked; look at it again. Nothing was changed." };
      const res = await ctx.a.rm.startElsewhere({ ...entry.payload.plan, leaves: fresh.plan.leaves }, { url: ctx.a.paths.valkeyUrl, now: ctx.now });
      return funnelResult(res, { jobId: res?.jobId ?? null, queue: res?.queue ?? null });
    },
  }]);
};

export const startElsewhereWriteRules = (paidLabel) => Object.freeze({
  [START_ELSEWHERE_ACTION]: {
    fields: ["jobId", "host"], danger: false,
    undo: () => "What it had done there is let go; cancel the new run on its task.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Start again", out.reserve),
    done: (out) => `Started ${out.plan?.item ? shortRef(out.plan.item) : out.target} again, away from ${out.payload.host}`,
  },
});
