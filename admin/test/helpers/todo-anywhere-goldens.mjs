import { publicQuestion, questionRequestOf, questionTodoOf } from "@edgehero/pi-dispatch/question-record";
import { questionViewOf } from "../../src/read-model.mjs";
import { needKeyOf } from "../../src/console/panels/needs.mjs";
import { drawNeeds, needsFleet } from "./needs-goldens.mjs";
import { drawTask, gh, taskFleet } from "./task-page-goldens.mjs";
import { TASKS_NOW, drawTasks, tasksFleet, tasksSnapshot } from "./task-goldens.mjs";
import { CARRIER, TODO_TITLES, todoRow, todoTexts } from "./todo-acts-goldens.mjs";

// Issue #1872: a To do of an always-on automation in the three places a person meets it beside its own page: Needs you, Tasks with it
// open, and the page of the task it is about. Two of them stand on one task, since an address names which one a press was on.

const MIN = 60_000;
/** The automation that asks, and the task both are about. */
export const KEEPER = "parcel-desk";
export const ABOUT = gh("web", 556);
const asked = (over) => {
  const { repo, target, flow, askedRunId, runs, kind, ...rest } = CARRIER();
  return Object.freeze({ ...rest, mode: "page", resident: KEEPER, item: ABOUT, scope: "acme/web", askedRunId: "7a".repeat(32), runs: [], sessionUntil: undefined, ...over });
};
export const MAIL = asked({ id: "a1".repeat(32), key: "carrier-days" });
export const PRINT = asked({ id: "b2".repeat(32), key: "print-label", askedAt: TASKS_NOW - 9 * MIN, openedAt: TASKS_NOW - 9 * MIN, text: "The label printer is out of paper. Can you put a new roll in?", closedSites: undefined, todo: { steps: ["Open the lid", "Put the new roll in"] } });

const rowOf = (record) => ({ target: null, kind: null, jobId: null, resident: KEEPER, questionId: record.id, project: null, parkedAt: record.askedAt, ageMs: TASKS_NOW - record.askedAt, answered: false, answering: false, chainCount: null, question: questionViewOf(publicQuestion(record)) });
const wordsOf = (records, unread) => async (ids) => (unread ? { unreachable: true } : { choices: {}, words: Object.fromEntries(records.filter((r) => ids.includes(r.id)).map((r) => [r.id, { text: r.text, item: r.item, todo: questionTodoOf(r), ...(questionRequestOf(r) === null ? {} : { request: questionRequestOf(r) }) }])) });
export const keyOf = (record) => needKeyOf({ request: { question: { id: record.id } } });

/** A run's own To do beside theirs, where a test puts one. */
export const A_RUNS = CARRIER();
const isRuns = (r) => r.mode !== "page";
const snapshotOf = (records) => tasksSnapshot({ parked: records.map((r) => (isRuns(r) ? todoRow(r) : rowOf(r))), waiting: [], questions: records.filter((r) => !isRuns(r)).map((r) => ({ id: r.id, item: r.item, since: r.askedAt })) });
const over = (records, unread) => ({ questionChoices: wordsOf(records.filter((r) => !isRuns(r)), unread), requestTexts: async () => ({ texts: Object.assign({}, ...records.filter(isRuns).map((r) => todoTexts(r, null))) }) });

export const inNeeds = async (records, { query = "", unread = false, ...opts } = {}) => { const snapshot = await snapshotOf(records); return drawNeeds({ snapshot, query, fleet: needsFleet(snapshot, { over: over(records, unread) }), ...opts }); };
export const onTasks = async (records, { query = "", unread = false, ...opts } = {}) => { const snapshot = await snapshotOf(records); return drawTasks({ snapshot, query, fleet: { ...tasksFleet(snapshot, { titles: TODO_TITLES }), ...over(records, unread) }, ...opts }); };
export const onItsTask = async (records, { query = "", unread = false, ...opts } = {}) => { const snapshot = await snapshotOf(records); return drawTask(ABOUT, { snapshot, query, fleet: (s) => taskFleet(s, { titles: TODO_TITLES, over: over(records, unread) }), ...opts }); };

/** The pages for the goldens. */
export const TODO_ANYWHERE_DRAW = Object.freeze({
  "needs-todo-always-on.operator": () => inNeeds([MAIL, PRINT], { query: `pick=${keyOf(MAIL)}` }),
  "needs-todo-always-on.viewer": () => inNeeds([MAIL, PRINT], { query: `pick=${keyOf(MAIL)}`, role: "viewer" }),
  "task-todo-always-on.operator": () => onItsTask([MAIL, PRINT]),
  "task-todo-always-on-no.operator": () => onItsTask([MAIL, PRINT], { query: `do=no&question=${MAIL.id}` }),
});
export const TODO_ANYWHERE_PANEL_STATES = Object.freeze(Object.keys(TODO_ANYWHERE_DRAW));
