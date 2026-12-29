import { TASKS_NOW } from "./task-goldens.mjs";
import { SET, drawSet } from "./question-set-goldens.mjs";
import { ASK, drawTask, gh, taskFleet } from "./task-page-goldens.mjs";

// The line under a question (issue #1567, the WorkQuestionsCalm card's `p-wqc-place`): the card's three questions on its own task, with the
// sandbox that asked in every state the card draws and in the ones it leaves out, and the run that went on, on a task pi works on.

const MIN = 60_000;
const HOUR = 60 * MIN;
export const PAUSE_Q = ASK.question.id;
export const PAUSE_WORKING = gh("web", 520);
/** A sandbox that waits as its worker says it (`pauseViewOf`'s). */
export const paused = (over = {}) => ({ generation: 1, state: "paused", live: true, runId: "gh-2f6a", host: "mini1", since: TASKS_NOW - 26 * MIN, until: TASKS_NOW + 23 * HOUR + 34 * MIN, most: TASKS_NOW + 47 * HOUR + 34 * MIN, keep: true, ...over });
export const ended = (state, why, over = {}) => ({ generation: 1, state, live: false, runId: "gh-2f6a", since: TASKS_NOW - 26 * MIN, ...(why === null ? {} : { why }), ...over });
/** What the fleet's reader says of the question, or of the run, whichever the page asks for. */
export const pauseReads = (pause) => ({ questionPause: { read: async (id) => ({ pause: id === PAUSE_Q ? pause : null }), ofRun: async () => ({ pause }) } });
export const drawPause = (pause, { questions = SET, ...opts } = {}) => drawSet(questions, { asked: { mode: "fresh" }, over: pauseReads(pause), ...opts });
const working = (pause, opts = {}) => drawTask(PAUSE_WORKING, { fleet: (s) => taskFleet(s, { over: pauseReads(pause) }), ...opts });

export const PAUSE_DRAW = Object.freeze({
  "task-pause.operator": () => drawPause(paused()),
  "task-pause.viewer": () => drawPause(paused(), { role: "viewer" }),
  "task-pause-read-only.operator": () => drawPause(paused(), { readOnly: true }),
  "task-pause-turn.operator": () => drawPause(paused({ state: "turn" })),
  "task-pause-fleet.operator": () => drawPause(paused({ state: "turn", hold: "fleet" })),
  "task-pause-lock.operator": () => drawPause(paused({ state: "lock", keep: false, until: TASKS_NOW + 12 * MIN, lock: { name: "staging-stack", waiting: 2 } })),
  "task-pause-most.operator": () => drawPause(paused({ since: TASKS_NOW - 44 * HOUR - 48 * MIN, until: TASKS_NOW + 3 * HOUR + 12 * MIN, most: TASKS_NOW + 3 * HOUR + 12 * MIN, keep: false })),
  "task-pause-asleep.operator": () => drawPause(paused({ state: "asleep", until: TASKS_NOW + 19 * HOUR })),
  "task-pause-over.operator": () => drawPause(ended("closed", "time")),
  "task-pause-stopped.operator": () => drawPause(ended("closed", "stopped"), { questions: [SET[0]] }),
  "task-pause-none.operator": () => drawPause(ended("none", "image")),
  "task-pause-working.operator": () => working(ended("woken", null, { runId: "gh-5200", moved: 4 })),
});
export const PAUSE_PANEL_STATES = Object.freeze(Object.keys(PAUSE_DRAW));
