/**
 * A project's opt-out of follow-ups (issue #1309 part 3, the WorkProjectSettings card's `p-wps-defaults`), a person's switch in
 * its Settings: `project-follow-ups`, `{ project, on }`, written through the projects file's one funnel like any edit of a
 * project and audited as `project-edit`. No tool and no agent has it (`action-policy.mjs`).
 *
 * OFF APPLIES AT ONCE, ON NEEDS A CONFIRM. Off only stops paid runs, so the switch confirms its own preview (`atOnce`). On may
 * start paid runs nobody asks for one by one, so its preview names the automations that would send them and what each may cost.
 *
 * AN OPT-OUT ENDS ANOTHER WAY TOO: a project that loses a member, or is deleted, no longer keeps follow-ups off there, also where
 * the member goes to a project that has them, and where the change is an Undo. Those are `project-edit` and `project-delete`, whose
 * previews then say the same, paid, and are a person's alone (`optOutEndAction`; the funnel refuses any writer that says nothing,
 * `writeProjects`).
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { EGRESS_MOVES_REASON, LOGIN_MOVES_REASON, OPT_OUT_END_REASON, SHADOW_FREED_REASON } from "../action-policy.mjs";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { deploymentCapOf, eachRose, followUpSettingsOf, followUpsStart } from "../follow-up-view.mjs";
import { FOLLOW_UP_COST_MOVED, followUpCostText, followUpTriesText } from "../follow-up-words.mjs";
import { escapeInterpreted } from "../panel.mjs";
import { workItemOfRun } from "../work-view.mjs";
import { eachCostLabel, goesOn } from "./file-form-actions.mjs";

export const PROJECT_FOLLOW_UPS_ACTION = "project-follow-ups";

/**
 * The automations whose follow-ups would go for a project of `members`: every one that sends them on a forge of a member, each
 * `{ index, settings }`, the one that may cost most first. Null where the triggers file could not be read or does not load.
 */
export function followUpTriggersOf(view, members, deployment) {
  if (!Array.isArray(view?.triggers) || view.doesNotLoad) return null;
  const forges = new Set((Array.isArray(members) ? members : []).map((m) => String(m).split(":")[0]).filter(isForgeKind));
  const cost = (s) => s.each.micros ?? Number.POSITIVE_INFINITY;
  return view.triggers.filter((t) => forges.has(t.forge)).map((t) => ({ index: t.index, ...(typeof t.name === "string" && { name: t.name }), settings: followUpSettingsOf(t, { deployment }) })).filter(({ settings }) => followUpsStart(settings)).sort((a, b) => cost(b.settings) - cost(a.settings) || a.index - b.index);
}

const SHOWN = 5;
/** The lines that name them, for the preview. */
function triggerLines(found) {
  if (found === null) return ["Which automations send them is not known: the triggers file could not be read"];
  if (found.length === 0) return ["No automation sends follow-ups on its forges now, so none starts until one does"];
  const said = found.slice(0, SHOWN).map(({ index, name, settings: s }) => `${automationName({ name }, index, () => `row ${index + 1}`)} (${followUpTriesText(s.maxTries)}, ${s.each.unread ? "at a cost not known" : s.each.micros === null ? "no limit" : `up to $${formatMicros(s.each.micros)} each`})`);
  return [`${found.length === 1 ? "1 automation sends" : `${found.length} automations send`} them: ${said.join("; ")}${found.length > SHOWN ? `; and ${found.length - SHOWN} more` : ""}`];
}

const LOOKS = "For pull requests looked at from now on, one look every 5 to 30 minutes";

/** What follow-ups on for `members` starts and may cost: a preview's fields, and the lines that name the automations. */
function startsFor(members, ctx) {
  const deployment = deploymentCapOf({ rm: ctx.a.rm, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
  const found = followUpTriggersOf(ctx.a.rm.readTriggers({ triggersPath: ctx.a.paths.triggersPath, fs: ctx.fs }), members, deployment);
  const most = found?.[0]?.settings ?? null;
  return {
    free: found !== null && most === null,
    costNote: most === null ? null : followUpCostText(most),
    each: found === null ? { micros: null, from: null, unread: true } : most?.each ?? null,
    lines: [...triggerLines(found), LOOKS],
  };
}

/** Whether the cost a preview of `members` named still holds at its Confirm, judged again over this deployment's limit (`eachRose`). */
const costHolds = (kept, ctx) => kept === undefined || !eachRose(kept.each, startsFor(kept.members, ctx).each);
const keeping = (base, kept) => ({ ...base, cost: kept });

const MEMBERS_SHOWN = 6;
/**
 * `project-edit` or `project-delete` as the table has it, and where it ends an opt-out (the plan's `optOutEnds`) also what that
 * starts: the members, the automations, the cost, and a paid Confirm. Asked by a kept page or the fleet chat it is refused; a tool
 * is refused by its policy. `danger` is the action's own, for a change that starts nothing.
 */
export function optOutEndAction(base, { danger = false } = {}) {
  return {
    ...base,
    paid: true,
    mayBeFree: true,
    async preview(body, ctx) {
      const out = await base.preview(body, ctx);
      if (!out.plan) return out;
      // Issue #1416: as the opt-out below, a change of what its jobs reach is asked from the console's own page alone.
      if (out.plan.egressMoves === true && ctx.asked !== null && ctx.asked !== undefined) return { refusal: `${EGRESS_MOVES_REASON.replace(/\.$/, "")}; nothing was changed`, status: 403 };
      if ((out.plan.shadowFreed ?? []).length > 0 && ctx.asked !== null && ctx.asked !== undefined) return { refusal: `${SHADOW_FREED_REASON.replace(/\.$/, "")}; nothing was changed`, status: 403 };
      if (out.plan.loginMoves === true && ctx.asked !== null && ctx.asked !== undefined) return { refusal: `${LOGIN_MOVES_REASON.replace(/\.$/, "")}; nothing was changed`, status: 403 };
      const ends = out.plan.optOutEnds ?? [];
      if (ends.length === 0) return { ...out, free: true, danger };
      if (ctx.asked !== null && ctx.asked !== undefined) return { refusal: `${OPT_OUT_END_REASON.replace(/\.$/, "")}; nothing was changed`, status: 403 };
      const { free, costNote, each, lines } = startsFor(ends, ctx);
      const named = ends.slice(0, MEMBERS_SHOWN).map((m) => escapeInterpreted(m)).join(", ");
      return {
        ...out,
        free,
        danger: free && danger,
        costNote,
        plan: { ...out.plan, each },
        payload: keeping(out.payload, { members: ends, each }),
        summary: [...out.summary, `Follow-ups are on again for ${named}${ends.length > MEMBERS_SHOWN ? ` and ${ends.length - MEMBERS_SHOWN} more` : ""}: the project opted out of them`, ...lines],
      };
    },
    apply: async (entry, ctx) => (costHolds(entry?.payload?.cost, ctx) ? base.apply(entry, ctx) : { invalid: FOLLOW_UP_COST_MOVED }),
  };
}
/** The Confirm of such a change: `word` where it starts nothing, else with what each may cost. */
export const optOutEndLabel = (word, act) => (out) => (out.free === true || !out.plan?.each ? word(out) : `${act}, follow-ups on ${eachCostLabel(out.plan.each)}`);

/** The action, from the table's own file action (`fileAction`), whose preview and write it keeps. */
export function projectFollowUpsAction({ fileAction, write, text, BadRequest }) {
  const base = fileAction({
    name: PROJECT_FOLLOW_UPS_ACTION,
    kind: "project-edit",
    build: (body, ctx) => {
      const id = text(body, "project", { required: true, max: 64 });
      if (typeof body.on !== "boolean") throw new BadRequest("on must be true or false");
      return ctx.a.plans.planProjectFollowUps({ params: { id, on: body.on }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
    },
    target: (ctx) => ctx.a.paths.projectsFile,
    write,
  });
  return {
    ...base,
    paid: true,
    mayBeFree: true,
    async preview(body, ctx) {
      const out = await base.preview(body, ctx);
      if (!out.plan) return out;
      const { on, members } = out.plan;
      const reach = "It applies from the next read of the file, on each host whose worker reads this projects file; a fleet whose hosts keep their own copies needs it on each";
      if (!on) return { ...out, free: true, extra: { atOnce: true }, payload: { ...out.payload, members }, summary: [...out.summary, reach] };
      const { free, costNote, each, lines } = startsFor(members, ctx);
      return { ...out, free, extra: { atOnce: false }, costNote, plan: { ...out.plan, each }, payload: keeping(out.payload, { members, each }), summary: [...out.summary, ...lines, reach] };
    },
    async apply(entry, ctx) {
      if (!costHolds(entry?.payload?.cost, ctx)) return { invalid: FOLLOW_UP_COST_MOVED };
      const res = await base.apply(entry, ctx);
      // Off applied at once showed no preview, so what it leaves running is said once it is made.
      if (!res?.ok || entry.payload.cost !== undefined) return res;
      const members = new Set((entry.payload.members ?? []).map((m) => m.toLowerCase()));
      return { ...res, says: await goesOn(ctx, (row) => members.has(String(workItemOfRun(row) ?? "").replace(/[#!]\d+$/, "").toLowerCase())) };
    },
  };
}

export const PROJECT_FOLLOW_UPS_WRITE_RULE = Object.freeze({
  fields: ["project", "on"], danger: false,
  undo: (out) => (out.plan.on ? "Turn them off again" : `Turn follow-ups on again for ${out.plan.project}`),
  inverse: (out) => ({ action: PROJECT_FOLLOW_UPS_ACTION, body: { project: out.plan.project, on: !out.plan.on } }),
  confirmLabel: (out) => (!out.plan.on ? "Turn follow-ups off" : out.plan.each ? `Turn on ${eachCostLabel(out.plan.each)}` : "Turn follow-ups on"),
  done: (out) => `Follow-ups are ${out.plan.on ? "on" : "off"} for ${out.plan.project}`,
});
