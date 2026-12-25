/**
 * A project's goal, its name and its date (issue #1363, `INT-PROJECTS-FILE-CONTRACT` `goal`), planned as every other change
 * of projects.json is: judged by the worker's own loader before the confirm, and everything else the project holds kept.
 * The console's action alone calls it (`console/project-goal-actions.mjs`): no tool sets a goal.
 */
import * as nodeFs from "node:fs";
import { goalKeyOf, sharedGoals } from "@edgehero/pi-dispatch/project-goal";
import { escapeInterpreted } from "./panel.mjs";
import { projectAt, projectPlan, projectsPlanned } from "./write-plans.mjs";
import { readProjects } from "./read-model.mjs";

const said = (goal) => (goal === null ? "no goal" : `${escapeInterpreted(goal.name)}, ${goal.date}`);

/** The lines that say who else shares the goal, and where the dates differ: a goal has one name and, for each project, its own date. */
function sharedLines(goal, id, projects) {
  const shared = sharedGoals(projects).find((g) => g.key === goalKeyOf(goal.name));
  const others = (shared?.projects ?? []).filter((p) => p !== id);
  if (others.length === 0) return [];
  const dates = [...new Set(projects.filter((p) => others.includes(p.id)).map((p) => p.goal.date))].filter((date) => date !== goal.date);
  return [
    `Shared with ${others.join(", ")}, whose goal has the same name`,
    ...(dates.length > 0 ? [`${dates.length === 1 && others.length === 1 ? `${others[0]} says` : "They say"} ${dates.sort().join(" and ")}: until the dates are the same, every page that draws the goal says both and picks none`] : []),
  ];
}

/**
 * Plan project `id`'s goal: `goal` `{ name, date }`, or null to clear it. `{ plan: { project, before, after, ... } }`,
 * `{ unchanged }`, or `{ refusal }`, whose words never quote the name.
 */
export function planProjectGoal({ params, paths, env, fs = nodeFs }) {
  const at = projectAt(paths, params.id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const { goal: before = null, ...kept } = at.cur;
  const merged = params.goal === null ? kept : { ...kept, goal: params.goal };
  const mutate = (list) => list.map((p) => (p.id === kept.id ? merged : p));
  const judged = projectsPlanned(paths, env, mutate, fs);
  if (judged.refusal) return judged;
  const after = judged.planned.projects.find((p) => p.id === kept.id).goal ?? null;
  if (before?.name === after?.name && before?.date === after?.date) return { unchanged: after === null ? `${kept.id} has no goal; nothing was changed` : `${kept.id}'s goal says this already; nothing was changed` };
  const others = readProjects({ projectsPath: paths.projectsFile, fs }).projects ?? [];
  const lines = [
    `${said(before)} to ${said(after)}`,
    ...(after === null ? [] : sharedLines(after, kept.id, others)),
    "It starts nothing: the pages draw it, and the roadmap's flow reads it from its next update, beside the goals it steers by",
  ];
  return projectPlan({ paths, env, mutate, planned: judged.planned, title: after === null ? `Clear ${kept.id}'s goal` : `${before === null ? "Set" : "Change"} ${kept.id}'s goal`, message: lines.join("\n"), extra: { project: kept.id, before, after }, fs });
}
