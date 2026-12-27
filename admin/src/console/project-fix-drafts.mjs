/**
 * A project's opt-out of drafted fixes (issue #1314, the WorkProjectSettings card's `p-wps-defaults`), a person's switch in its
 * Settings beside its follow-ups' (`project-follow-ups.mjs`): `project-fix-drafts`, `{ project, on }`, written through the projects
 * file's one funnel and audited as `project-edit`. No tool and no agent has it (`action-policy.mjs`).
 *
 * OFF APPLIES AT ONCE, ON NEEDS A CONFIRM, as the panel says of each. Neither starts a run: every draft is its own paid press.
 */
export const PROJECT_FIX_DRAFTS_ACTION = "project-fix-drafts";

/** The action, from the table's own file action (`fileAction`), whose preview and write it keeps. */
export function projectFixDraftsAction({ fileAction, write, text, BadRequest }) {
  const base = fileAction({
    name: PROJECT_FIX_DRAFTS_ACTION,
    kind: "project-edit",
    build: (body, ctx) => {
      const id = text(body, "project", { required: true, max: 64 });
      if (typeof body.on !== "boolean") throw new BadRequest("on must be true or false");
      return ctx.a.plans.planProjectFixDrafts({ params: { id, on: body.on }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
    },
    target: (ctx) => ctx.a.paths.projectsFile,
    write,
  });
  return {
    ...base,
    async preview(body, ctx) {
      const out = await base.preview(body, ctx);
      return out.plan ? { ...out, extra: { atOnce: !out.plan.on } } : out;
    },
  };
}

export const PROJECT_FIX_DRAFTS_WRITE_RULE = Object.freeze({
  fields: ["project", "on"], danger: false,
  undo: (out) => `Turn drafted fixes ${out.plan.on ? "off" : "on"} again for ${out.plan.project}`,
  inverse: (out) => ({ action: PROJECT_FIX_DRAFTS_ACTION, body: { project: out.plan.project, on: !out.plan.on } }),
  confirmLabel: (out) => `Turn drafted fixes ${out.plan.on ? "on" : "off"}`,
  done: (out) => `Drafted fixes are ${out.plan.on ? "on" : "off"} for ${out.plan.project}`,
});
