/**
 * A project's opt-out of follow-ups (issue #1309 part 3, the WorkProjectSettings card's `p-wps-defaults`), a person's switch in
 * its Settings: `project-follow-ups`, `{ project, on }`, written through the projects file's one funnel like any edit of a
 * project and audited as `project-edit`. No tool and no agent has it (`action-policy.mjs`).
 *
 * OFF APPLIES AT ONCE, ON NEEDS A CONFIRM. Off only stops paid runs, so the switch confirms its own preview (`atOnce`). On may
 * start paid runs nobody asks for one by one, so its preview names the automations that would send them and what each may cost.
 */
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { deploymentCapOf, followUpSettingsOf } from "../follow-up-view.mjs";
import { followUpCostText, followUpTriesText } from "../follow-up-words.mjs";
import { eachCostLabel } from "./file-form-actions.mjs";

export const PROJECT_FOLLOW_UPS_ACTION = "project-follow-ups";

/**
 * The automations whose follow-ups would go for a project of `members`: every one that sends them on a forge of a member, each
 * `{ index, settings }`, the one that may cost most first. Null where the triggers file could not be read or does not load.
 */
export function followUpTriggersOf(view, members, deployment) {
  if (!Array.isArray(view?.triggers) || view.doesNotLoad) return null;
  const forges = new Set((Array.isArray(members) ? members : []).map((m) => String(m).split(":")[0]).filter(isForgeKind));
  const cost = (s) => s.each.micros ?? Number.POSITIVE_INFINITY;
  return view.triggers.filter((t) => forges.has(t.forge)).map((t) => ({ index: t.index, settings: followUpSettingsOf(t, { deployment }) })).filter(({ settings }) => settings?.mode === "on").sort((a, b) => cost(b.settings) - cost(a.settings) || a.index - b.index);
}

const SHOWN = 5;
/** The lines that name them, for the preview. */
function triggerLines(found) {
  if (found === null) return ["Which automations send them is not known: the triggers file could not be read"];
  if (found.length === 0) return ["No automation sends follow-ups on its forges now, so none starts until one does"];
  const said = found.slice(0, SHOWN).map(({ index, settings: s }) => `row ${index + 1} (${followUpTriesText(s.maxTries)}, ${s.each.unread ? "at a cost not known" : s.each.micros === null ? "no limit" : `up to $${formatMicros(s.each.micros)} each`})`);
  return [`${found.length === 1 ? "1 automation sends" : `${found.length} automations send`} them: ${said.join("; ")}${found.length > SHOWN ? `; and ${found.length - SHOWN} more` : ""}`];
}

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
      if (!on) return { ...out, free: true, extra: { atOnce: true }, summary: [...out.summary, reach] };
      const deployment = deploymentCapOf({ rm: ctx.a.rm, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
      const found = followUpTriggersOf(ctx.a.rm.readTriggers({ triggersPath: ctx.a.paths.triggersPath, fs: ctx.fs }), members, deployment);
      const most = found?.[0]?.settings ?? null;
      return {
        ...out,
        free: found !== null && most === null,
        extra: { atOnce: false },
        costNote: most === null ? null : followUpCostText(most),
        plan: { ...out.plan, each: found === null ? { micros: null, from: null, unread: true } : most?.each ?? null },
        summary: [...out.summary, ...triggerLines(found), "For pull requests looked at from now on, one look every 5 to 30 minutes", reach],
      };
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
