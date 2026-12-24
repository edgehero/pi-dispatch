/**
 * A project's goal, its name and its date (issue #1363, the WorkRoadmap card's `p-wrm-goal`): `project-goal`, `{ project, name,
 * date }`, or `{ project, clear: true }`, written through the projects file's one funnel like any edit of a project and audited
 * as `project-edit`. A person's alone: no tool, no agent token, no fleet chat and no kept page sets a goal (`action-policy.mjs`,
 * `PAGE_UNASKABLE`), since the date is what the pages measure pi's work against.
 *
 * THE FORM IS ITS OWN PART (`projectGoalForm`), so every page that shows a goal draws the same one: the Roadmap tab's Goal panel
 * now, a project's Settings and the Projects list when they are drawn.
 */
import { planProjectGoal } from "../project-goal-plan.mjs";
import { GOAL_NAME_MAX } from "@edgehero/pi-dispatch/project-goal";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";

export const PROJECT_GOAL_ACTION = "project-goal";

/** The action, from the table's own file action (`fileAction`), whose preview and write it keeps. */
export function projectGoalAction({ fileAction, write, text, BadRequest }) {
  return fileAction({
    name: PROJECT_GOAL_ACTION,
    kind: "project-edit",
    build: (body, ctx) => {
      // Every field read once, first, so the refusals judge the body as it was sent.
      const { name, date, clear } = body;
      const id = text(body, "project", { required: true, max: 64 });
      if (clear === true) {
        if (name !== undefined || date !== undefined) throw new BadRequest("clear takes the goal away, alone: send it without a name or a date");
        return planProjectGoal({ params: { id, goal: null }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
      }
      if (typeof name !== "string" || name.trim() === "" || typeof date !== "string" || date === "") throw new BadRequest("a goal needs a name and a date; Clear takes one away");
      return planProjectGoal({ params: { id, goal: { name: name.trim(), date } }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
    },
    target: (ctx) => ctx.a.paths.projectsFile,
    write,
  });
}

export const PROJECT_GOAL_WRITE_RULE = Object.freeze({
  fields: ["project", "name", "date", "clear"], danger: false,
  undo: (out) => (out.plan.before === null ? `Clear ${out.plan.project}'s goal again` : `Set ${out.plan.project}'s goal back to what it was`),
  inverse: (out) => ({ action: PROJECT_GOAL_ACTION, body: out.plan.before === null ? { project: out.plan.project, clear: true } : { project: out.plan.project, name: out.plan.before.name, date: out.plan.before.date } }),
  confirmLabel: (out) => (out.plan.after === null ? "Clear the goal" : "Set the goal"),
  done: (out) => (out.plan.after === null ? `${out.plan.project} has no goal now` : `Set ${out.plan.project}'s goal`),
});

/**
 * The form that sets project `id`'s goal (`goal` as it stands, or null), and the one that clears it. `prefix` names its fields
 * apart from another project's on the same page. An operator's, on a console that takes changes: the page that draws it asks.
 */
export function projectGoalForm({ id, goal, prefix = "pgl" }) {
  const nameId = `${prefix}-goal-name`;
  const dateId = `${prefix}-goal-date`;
  const set = html`<form class="act wf-cardform" data-action="${PROJECT_GOAL_ACTION}" autocomplete="off"><input type="hidden" name="project" value="${id}"><div class="form-grid">${ui.field({ label: "Goal", id: nameId, control: ui.input({ id: nameId, name: "name", value: goal?.name ?? "", maxlength: GOAL_NAME_MAX, required: true }), hint: "Projects whose goals have the same name share it." })}${ui.field({ label: "By", id: dateId, control: ui.input({ id: dateId, name: "date", type: "date", value: goal?.date ?? "", required: true }), hint: "Its day. Work that ends on it is in time." })}</div><div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm"], label: goal === null ? "Set the goal" : "Change the goal", icon: "flag" })}</div></form>`;
  return html`${set}${goal === null ? null : ui.actForm({ action: PROJECT_GOAL_ACTION, hidden: [["project", id], ["clear", "true", "json"]], label: "Clear the goal", kind: ["sm", "ghost"] })}`;
}
