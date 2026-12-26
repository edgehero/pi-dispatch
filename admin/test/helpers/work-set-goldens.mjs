/** A change that spans repositories (issue #1319) as the board, a task's page and Projects draw it, from the console's own read over what a worker stores. */
import { SET_V } from "@edgehero/pi-dispatch/work-sets";
import { workSetKey } from "@edgehero/pi-dispatch/work-set-store";
import { makeWorkSetService } from "../../src/work-set-view.mjs";
import { TASKS_NOW, drawTasks, tasksSnapshot } from "./task-goldens.mjs";
import { drawTask, gh, recordOf, taskFleet } from "./task-page-goldens.mjs";
import { drawProjectPage, projectDeps } from "./project-page-goldens.mjs";

const MIN = 60_000;
export const PARENT = gh("api", 160);
export const MEMBERS = Object.freeze(["github:acme/api", "github:acme/web"]);
const PROJECTS = Object.freeze([{ id: "api", members: MEMBERS }, { id: "docs", members: ["github:acme/docs"] }]);
const checks = (state, passed, failed, pending) => ({ state, unit: "check", passed, failed, pending });
const facts = (n, repo, prNumber, over = {}) => ({ v: 1, item: gh(repo, n), type: "issue", project: "api", pr: { number: prNumber, state: "open", draft: false, ours: true, closedAt: null, movedAt: TASKS_NOW - 60 * MIN }, checks: checks("passed", 9, 0, 0), review: "none", mergeable: "clean", measured: true, gate: null, itemState: "open", closedAt: null, look: null, runs: 1, lastRunAt: TASKS_NOW - 60 * MIN, last: null, spentMicros: 1_940_000, since: TASKS_NOW - 60 * MIN, lookedAt: TASKS_NOW - 6 * MIN, ...over });
/** The two parts: the API's ready, the page's with its checks running; `web` and `api` set either otherwise. */
export const PARTS = ({ api = {}, web = {} } = {}) => [facts(168, "api", 172, { review: "approved", ...api }), facts(527, "web", 531, { checks: checks("pending", 4, 0, 5), spentMicros: 640_000, ...web })];
const link = (ref, over = {}) => ({ ref, parent: null, children: [], blockedBy: [], ...over });
/** The project's last read of its items: a parent and its two children, the page's blocked by the API's. */
export const ITEMS = Object.freeze([link(PARENT, { children: [gh("web", 527), gh("api", 168)] }), link(gh("api", 168), { parent: PARENT }), link(gh("web", 527), { parent: PARENT, blockedBy: [gh("api", 168)] })]);
/** What the merge gate keeps of it. */
export const recordAs = (over = {}) => ({ v: SET_V, id: PARENT, parent: PARENT, plan: null, why: null, parts: [{ ref: gh("api", 168), needs: [] }, { ref: gh("web", 527), needs: [gh("api", 168)] }], state: "open", since: TASKS_NOW - 40 * MIN, readAt: TASKS_NOW - 5 * MIN, at: TASKS_NOW - 5 * MIN, marks: {}, merged: {}, stopped: null, ...over });
export const markAt = (n, over = {}) => ({ runId: `gh-${n}`, pr: n + 4, head: "a".repeat(40), merges: true, at: TASKS_NOW - 5 * MIN, since: TASKS_NOW - 30 * MIN, jobId: null, ...over });
export const PARTLY = Object.freeze(recordAs({ state: "partly", merged: { [gh("api", 168)]: { pr: 172, at: TASKS_NOW - 20 * MIN, by: "gate" } }, stopped: { ref: gh("web", 527), reason: "checks-failed", runId: "gh-527", at: TASKS_NOW - 10 * MIN } }));

/** The console's own read over a stand-in for Valkey: `records` the gate's, `parts` the work records' facts, `items` the roadmap's last read. */
export function setsService({ records = [], parts = PARTS(), items = ITEMS, plans = [], down = false, corrupt = false, now = () => TASKS_NOW, seen = [] } = {}) {
  const at = new Map(parts.map((f) => [`work:f:${f.item}`, JSON.stringify(f)]));
  const answer = (name, v) => { seen.push(name); if (down) throw new Error("ECONNREFUSED"); return v; };
  return makeWorkSetService({
    now,
    redis: { hgetall: async (key) => answer("records", key === workSetKey("api") ? Object.fromEntries(records.map((r) => [r.id, JSON.stringify(r)])) : {}), mget: async (...keys) => answer("facts", keys.map((k) => at.get(k) ?? null)) },
    roadmap: { plansOf: async () => (down ? { unreadable: "timeout" } : { plans }), store: { items: async (id) => (corrupt ? { corrupt: true, items: [] } : id === "api" ? { items } : null) } },
  });
}
const others = () => facts(521, "web", 529, { checks: checks("pending", 4, 0, 5) });
export const setSnapshot = async (parts = PARTS(), over = {}) => tasksSnapshot({ list: [...parts, others()], running: [], waiting: [], parked: [], over: { projects: { projects: PROJECTS } }, ...over });
export async function drawBoard({ sets = {}, parts = PARTS(sets.about), ...opts } = {}) {
  return drawTasks({ snapshot: await setSnapshot(parts), beside: { workSets: setsService({ parts, ...sets }) }, ...opts });
}
export async function drawPart(item, { sets = {}, parts = PARTS(), ...opts } = {}) {
  const records = Object.fromEntries(parts.map((f) => [f.item, recordOf(f.item, "api", { pr: f.pr, checks: f.checks, review: f.review, mergeable: f.mergeable, spentMicros: f.spentMicros })]));
  return drawTask(item, { snapshot: await setSnapshot(parts), fleet: (s) => taskFleet(s), records, beside: { workSets: setsService({ parts, ...sets }) }, ...opts });
}
export async function drawAcross({ sets = {}, parts = PARTS(), role = "operator" } = {}) {
  const deps = { ...(await projectDeps({ projects: PROJECTS, tasks: { list: [...parts, others()], running: [], waiting: [], parked: [] } })), workSets: setsService({ parts, ...sets }) };
  return (await drawProjectPage("projects", { deps, role })).html;
}

const READY = Object.freeze({ web: { checks: checks("passed", 9, 0, 0), review: "approved" } });
/** The page's part has a red check nobody goes after: a request of its own, on its own card. */
const FAILED = Object.freeze({ web: { checks: checks("failed", 7, 2, 0) } });
const HALF = Object.freeze({ api: { pr: { number: 172, state: "merged", draft: false, ours: true, closedAt: TASKS_NOW - 20 * MIN, movedAt: null }, itemState: "closed", closedAt: TASKS_NOW - 20 * MIN }, web: { checks: checks("failed", 7, 2, 0), gate: { outcome: "left", reason: "set-partly-merged", mode: "merge", at: TASKS_NOW - 10 * MIN } } });
export const WORK_SET_DRAW = Object.freeze({
  "tasks-across.operator": () => drawBoard(),
  "tasks-across.viewer": () => drawBoard({ role: "viewer" }),
  "tasks-across-ready.operator": () => drawBoard({ parts: PARTS(READY) }),
  "tasks-across-partly.operator": () => drawBoard({ parts: PARTS(HALF), sets: { records: [PARTLY] } }),
  "tasks-across-partly.viewer": () => drawBoard({ parts: PARTS(HALF), sets: { records: [PARTLY] }, role: "viewer" }),
  "tasks-across-asks.operator": () => drawBoard({ parts: PARTS(FAILED) }),
  "tasks-across-asks.viewer": () => drawBoard({ parts: PARTS(FAILED), role: "viewer" }),
  "tasks-across-unread.operator": () => drawBoard({ sets: { down: true } }),
  "task-across.operator": () => drawPart(gh("web", 527)),
  "task-across.viewer": () => drawPart(gh("web", 527), { role: "viewer" }),
  "projects-across.operator": () => drawAcross(),
  "projects-across-partly.viewer": () => drawAcross({ parts: PARTS(HALF), sets: { records: [PARTLY] }, role: "viewer" }),
});
export const WORK_SET_PANEL_STATES = Object.freeze(Object.keys(WORK_SET_DRAW));
