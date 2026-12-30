/**
 * Start it on another model (issue #1734; the WorkTaskCalm card's `p-wkc-plan` and `p-wkc-out`): a task that waits for a plan with room or for a
 * sign-in goes on now, on a model that a key pays. A signed-in operator's alone, behind a preview with the most it may cost. It is for this one job:
 * its automation keeps its models. Every other limit it has still counts when a machine picks it up (`startOnOtherModel`).
 */
import { allowedModelsFrom } from "@edgehero/pi-dispatch/config";
import { workItemOfRun } from "../work-view.mjs";
import { shortRef } from "../words.mjs";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { MODELS_MAX, OTHER_MODEL_ACTION, providersOnPlans } from "../other-model.mjs";

export { OTHER_MODEL_ACTION };

const unread = (what) => ({ refusal: `${what} could not be read, so what this would cost is not known. Nothing was changed`, status: 503 });

/** What the rule needs of this deployment: the providers a login pays, and the models it allows. Null where either cannot be read, which is never "none". */
async function bounds(ctx) {
  let allowed;
  const asked = (fn) => Promise.resolve().then(fn).catch(() => null);
  const [auth, registry] = await Promise.all([asked(() => ctx.a.readSubscriptionStatus?.()), asked(() => ctx.a.rm.readHosts({ url: ctx.a.paths.valkeyUrl, prune: false }))]);
  const onPlans = providersOnPlans(auth, registry?.incomplete ? null : registry?.hosts);
  if (onPlans === null) return { refused: unread("The logins of your plans") };
  try { allowed = allowedModelsFrom(ctx.a.env ?? {}); } catch { return { refused: unread("The list of models that may be used") }; }
  return { onPlans, allowed };
}

const UNREAD_TASK = Object.freeze({ refusal: "the waiting task could not be read (is Valkey reachable?). Nothing was changed", status: 503 });
/** How many of the models a page offers one preview looks at: as many as a page may offer, so many at a time. */
const LOOKED_AT = MODELS_MAX, AT_ONCE = 8;
/** The models a page offered, in its order, with `ref`, the one it asks for. */
const offered = (others, ref) => { const all = [...new Set([...(others ?? "").split(",").map((one) => one.trim()), ref])].filter((one) => one === ref || typeof splitModelEntry(one)?.provider === "string"); return all.filter((one, i) => i < LOOKED_AT || one === ref); };
/** The models to pick from in the preview, where more than one of those its page offered may run this job: `ref` is the one looked at now. */
function choicesOf(refs, ref) {
  return refs.length < 2 ? null : { name: "model", title: "Which model", picked: ref, rows: refs.map((one) => ({ value: one, label: one.slice(one.indexOf("/") + 1), small: `paid with the key of ${one.slice(0, one.indexOf("/"))}` })) };
}

/** `kit` is what actions.mjs already has: `{ jobIdOf, text, funnelResult, reserveInputsLive }`. */
export const makeOtherModelActions = ({ jobIdOf, text, funnelResult, reserveInputsLive }) => Object.freeze([{
  name: OTHER_MODEL_ACTION, kind: OTHER_MODEL_ACTION, paid: true, bulk: false, movesTask: true, needs: Object.freeze(["rm", "paths"]),
  async preview(body, ctx) {
    const jobId = jobIdOf(body), asked = text(body, "model", { required: true, max: 200 }), others = text(body, "others", { max: 4200 });
    const got = await bounds(ctx);
    if (got.refused) return got.refused;
    const plan = (one) => ctx.a.rm.planOtherModel({ url: ctx.a.paths.valkeyUrl, jobId, ref: one, ...got, now: ctx.now });
    // The page offers by its automation, and the job may allow less: each is judged here, so one that may not run is in no list, and where the first may not the next stands
    // in its place, named in what the preview says.
    const refs = offered(others, asked);
    const plans = [];
    for (let i = 0; i < refs.length; i += AT_ONCE) {
      const some = await Promise.all(refs.slice(i, i + AT_ONCE).map(plan));
      // Not read is not refused: no other model stands in for one that nobody knows of, and none is left out of a list unsaid.
      if (some.some((one) => one?.unreachable !== undefined)) return UNREAD_TASK;
      plans.push(...some);
    }
    const runs = refs.filter((one, i) => typeof plans[i]?.plan?.queue === "string" && !got.onPlans.includes(splitModelEntry(one)?.provider));
    const ref = runs.includes(asked) || runs.length === 0 ? asked : runs[0];
    const res = plans[Math.max(0, refs.indexOf(ref))];
    if (typeof res?.refusal === "string") return { refusal: res.refusal, ...(Number.isSafeInteger(res.status) ? { status: res.status } : {}) };
    const p = res?.plan;
    if (typeof p?.queue !== "string") return { refusal: "the change could not be planned" };
    let reserve;
    try { reserve = ctx.a.rm.estimateReserve(p.data, await reserveInputsLive(ctx)); } catch { reserve = { unknown: true }; }
    if (reserve?.invalid) return { refusal: `${reserve.invalid}. Nothing was changed` };
    const item = workItemOfRun({ jobId, kind: p.data?.kind, ...(typeof p.target === "string" && { target: p.target }) });
    const on = item === null ? jobId : shortRef(item);
    return {
      target: jobId, on: item, payload: { jobId, model: ref }, expect: { queue: p.queue, digest: p.digest }, reserve, holds: [{ data: p.data, reserve }],
      choices: choicesOf(runs, ref),
      plan: { model: ref, item, ...(p.was ? { was: p.was } : {}) },
      summary: [
        `Start ${on} on ${ref}, this one time`,
        "It leaves its wait at once, and a key pays for it instead of the plan",
        "Its automation keeps its own model, and so does its next task",
        "Every other limit it has still counts. A machine without a key for this model ends the task, free of charge, and says so",
      ],
    };
  },
  async apply(entry, ctx) {
    const got = await bounds(ctx);
    if (got.refused) return { invalid: got.refused.refusal };
    const res = await ctx.a.rm.startOnOtherModel({ url: ctx.a.paths.valkeyUrl, jobId: entry.payload.jobId, ref: entry.payload.model, ...got, expect: entry.expect, now: ctx.now });
    return funnelResult(res, { jobId: entry.payload.jobId, queue: res?.queue ?? entry.expect.queue, ...(res?.woken === false ? { note: "a machine looks at it at its own time, within minutes" } : {}) });
  },
}]);

export const otherModelWriteRules = (paidLabel) => Object.freeze({
  [OTHER_MODEL_ACTION]: {
    fields: ["jobId", "model", "others"], danger: false,
    undo: () => "Cancel it on its task once it runs.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Start it", out.reserve),
    done: (out) => `Started ${out.plan?.item ? shortRef(out.plan.item) : out.target} on ${out.payload.model}`,
  },
});
