import { PAGES } from "../../src/console/pages.mjs";
import { taskPanel } from "../../src/console/panels/tasks.mjs";
import { workItemOfRun } from "../../src/work-view.mjs";

/**
 * Parked rows on one item as a person meets them (issue #1357): the task open beside the board, whose panel draws each
 * request whole with every way to answer it. No lane is handed over, so the panel finds the rows by their item, as it does
 * where the lanes were not read. `data` adds what the load read for them (`parkedChecks`, `requestTexts`, `answerer`).
 */
export function openRequest(rows, { role = "operator", readOnly = false, now, env = {}, data = {} } = {}) {
  return String(taskPanel({ pages: PAGES, page: "tasks", role, readOnly, now, env, query: { open: workItemOfRun(rows[0]) }, data: { snapshot: { parked: rows }, env, ...data } }));
}
