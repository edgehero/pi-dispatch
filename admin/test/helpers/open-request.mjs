import { PAGES } from "../../src/console/pages.mjs";
import { needInFull, needKeyOf, queueOf } from "../../src/console/panels/needs.mjs";
import { taskAsk } from "../../src/console/panels/task.mjs";
import { workItemOfRun } from "../../src/work-view.mjs";

/**
 * Parked rows as a person meets them (issue #1706): the first of them open in Needs you, whole, with every way to answer
 * it; one that is being answered is no longer there, and stands on its task's own page. `data` adds what the load read for them (`parkedChecks`, `requestTexts`, `answerer`).
 */
export function openRequest(rows, { role = "operator", readOnly = false, now, env = {}, data = {} } = {}) {
  const view = { pages: PAGES, page: "tasks", role, readOnly, now, env, query: {}, data: { now, snapshot: { parked: rows }, env, ...data } };
  const it = queueOf(view).items.find((x) => x.request?.jobId === rows[0].jobId);
  if (it === undefined) return String(taskAsk({ ...view, page: "task", query: { item: workItemOfRun(rows[0]) } }));
  return String(needInFull({ ...view, query: { pick: needKeyOf(it) } }, it));
}
