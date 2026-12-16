import { publicQuestion, questionTodoOf } from "@edgehero/pi-dispatch/question-record";
import { questionViewOf } from "../../src/read-model.mjs";
import { drawNeeds } from "./needs-goldens.mjs";
import { TASKS_NOW, drawTasks, tasksSnapshot } from "./task-goldens.mjs";
import { drawTask, gh, taskFleet } from "./task-page-goldens.mjs";

// A To do where today's pages stand one (issue #1470), with its own mark (issue #1325): due, come back on the day a person gave, and
// held until one, which asks nobody before it. Needs you's list for an operator and a viewer, the board, and the task of each. What a
// To do does (its planners, what each role may read) is `console-todo.test.mjs`'s; these are what it looks like.

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const UNTIL = Date.parse("2026-10-20T00:00:00Z");

/** The record of one To do as the store hands it out: `n` tells it from another. */
const recordOf = (n, over = {}) => ({
  version: 3, id: String(n).repeat(64), state: "open", mode: "fresh", kind: "github", repo: "acme/ops", target: { type: "issue", number: 15 + n }, flow: "triage", key: `todo-${n}`, cue: "action", options: "todo", generation: 1, askCount: 1, askedRunId: `gh-ups${n}`,
  askedAt: TASKS_NOW - 70 * MIN, openedAt: TASKS_NOW - 70 * MIN, expiresAt: (over.hold?.until ?? TASKS_NOW - 70 * MIN) + 30 * DAY, runs: [`gh-ups${n}`],
  text: "The UPS battery is worn out: it holds mini1 for 4 minutes. Buy a new one and swap it.",
  todo: { steps: ["Order the battery the manual names", "Swap it with mini1 switched off"], neededBy: { date: "2026-10-30", why: "a longer outage stops every job on mini1" }, outsideCost: { amount: "38.50", currency: "EUR", basis: "estimate" }, effects: { done: "I read the battery's date again and close the issue.", cannot: "I look for one to rent." }, report: { reference: "the order number" }, for: "sam" },
  ticks: [{ step: 1, at: TASKS_NOW - 20 * MIN, by: "sam" }], ...over,
});
const rowOf = (r) => ({ kind: "github", target: `${r.repo}#${r.target.number}`, project: "ops", jobId: r.askedRunId, parkedAt: r.askedAt, waitingSince: r.askedAt, ageMs: 70 * MIN, answered: false, answering: false, chainCount: null, question: questionViewOf(publicQuestion(r)) });

const DUE = recordOf(1);
/** Ordered on 6 Oct for the 8th, so its day came this morning and it asks again. */
const BACK = recordOf(2, { text: "The label printer is out of rolls. Buy ten.", todo: { steps: ["Order ten rolls"], report: { note: true }, for: "ops" }, ticks: [{ step: 1, at: TASKS_NOW - 2 * DAY, by: "ops" }], hold: { kind: "ordered", until: Date.parse("2026-10-08T00:00:00Z"), at: TASKS_NOW - 2 * DAY, by: "ops" } });
const HELD = recordOf(3, { text: "The licence of the screen recorder ends. Renew it.", hold: { kind: "remind", until: UNTIL, at: TASKS_NOW - 5 * MIN, by: "ops", note: "the new budget starts then" } });
const ALL = [DUE, BACK, HELD];
const TITLES = Object.freeze({ [gh("ops", 16)]: "Find out why the UPS beeps", [gh("ops", 17)]: "Print the new shelf labels", [gh("ops", 18)]: "Keep the screen recorder" });
const snapshot = (records) => tasksSnapshot({ parked: records.map(rowOf) });
const fleetOf = (records) => (s) => taskFleet(s, { titles: TITLES, texts: Object.fromEntries(records.map((r) => [r.id, { text: r.text, todo: questionTodoOf(r) }])) });
const list = async (role) => { const s = await snapshot(ALL); return drawNeeds({ snapshot: s, role, fleet: fleetOf(ALL)(s) }); };
const task = async (record) => drawTask(gh("ops", record.target.number), { snapshot: await snapshot([record]), fleet: fleetOf([record]) });

export const TODO_DRAW = Object.freeze({
  "todo-needs.operator": () => list("operator"),
  "todo-needs.viewer": () => list("viewer"),
  "todo-board.operator": async () => { const s = await snapshot(ALL); return drawTasks({ snapshot: s, fleet: fleetOf(ALL)(s) }); },
  "todo-due.operator": () => task(DUE),
  "todo-held.operator": () => task(HELD),
});
export const TODO_PANEL_STATES = Object.freeze(Object.keys(TODO_DRAW));
