/**
 * pi's draft of a goal's tasks, as the console reads and asks for it (issue #1707, `REQ-NEW-TASK`, `INT-PLAN-DRAFTS`): the drafts over the held client and a press held against
 * projects.json and the settings as they are. The console keeps the person's goal and queues one job that names it; a worker does the rest (`@edgehero/pi-dispatch/plan-draft`, whose
 * rules these are).
 */
import { publishRedactor, secretValuesIn } from "@edgehero/pi-dispatch/doctor-results";
import { goalWordsOf } from "@edgehero/pi-dispatch/goal-plan";
import { isPlanDraftId, makePlanDrafts, planDraftAsk, planDraftMembers } from "@edgehero/pi-dispatch/plan-draft";
import { holdsTokenShape } from "@edgehero/pi-dispatch/redact-secrets";
import { redactAsRead } from "@edgehero/pi-dispatch/task-draft";
import { planDraftRequestBytes } from "@edgehero/pi-dispatch/task-draft-cost";
import { makeTaskDraftService } from "./task-draft-view.mjs";

/** The drafts over the console's held client, answered as a task's drafts are. */
export const makePlanDraftService = ({ redis, drafts = makePlanDrafts({ redis }), draftsOver = redis ? (client) => makePlanDrafts({ redis: client }) : () => drafts }) => makeTaskDraftService({ redis, drafts, draftsOver });

/** What `makeDraftNeeds` weighs for a draft of `project`'s goal: the least request its runner can make, with `goal` the person's words where they are known. */
export const planDraftWeighed = (project, goal) => ({ request: planDraftRequestBytes({ project: project.name ?? project.id, repositories: planDraftMembers(project).map((m) => m.slice(m.indexOf(":") + 1)), ...(goal === undefined ? {} : { goal }) }) });

/**
 * A press of Draft its tasks, `{ fields, again }`, `fields` what is kept for the worker, or `{ refusal }`. `project` is the entry of projects.json as it is now and `terms` what a draft is
 * made with here (`draftTermsOf`).
 */
export function planPlanDraft({ project, goal, by, again, terms, env = {} }) {
  if (again !== undefined && !isPlanDraftId(again)) return { refusal: "again must be the id of a draft. Nothing was asked" };
  if (terms.capMicros === 0) return { refusal: "drafts by pi are turned off here (PI_TASK_DRAFT_COST_USD is 0): write the tasks yourself, which is free. Nothing was asked" };
  if (terms.capMicros === null) return { refusal: "what a draft may spend (PI_TASK_DRAFT_COST_USD) does not read, so none is asked for. Nothing was asked" };
  if (planDraftMembers(project).length === 0) return { refusal: `${project.id} has no repository on a forge, and a goal's tasks are issues there. Nothing was asked` };
  // Before they leave this machine for a provider, as a task's words are held (`planTaskDraft`).
  if (typeof goal === "string" && (holdsTokenShape(goal) || redactAsRead(goal, publishRedactor(secretValuesIn(env))) !== goal)) return { refusal: "the goal holds what looks like a key or a token, and it would go to a model: take it out, or write the tasks yourself. Nothing was asked" };
  const said = goalWordsOf({ goal, by: by === undefined || by === "" ? null : by });
  if (said.refusal) return { refusal: `${said.refusal}. Nothing was asked` };
  return { fields: { ...planDraftAsk(project, said), provider: terms.provider, model: terms.model, capMicros: terms.capMicros }, again: again ?? null };
}
