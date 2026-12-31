import { makeStates, mainCheckOver } from "./main-check-states.mjs";
import { FINISH, FINISH_ITEM, finishGot } from "./finish-goldens.mjs";
import { API_ROW } from "./main-check-goldens.mjs";
import { TASKS_NOW, tasksSnapshot } from "./task-goldens.mjs";
import { drawTask, gh, recordOf, run, taskFleet } from "./task-page-goldens.mjs";

// A task that is done (issue #1699, the WorkTaskCalm card's `p-wkc-end`): the card's own task with its three lines, each with what proves it;
// the same for a viewer; one that main was tested with; one no review looked at; and one a job image of before this judged, with a line still open.

const MIN = 60_000, HOUR = 60 * MIN;
const ago = (ms) => TASKS_NOW - ms;
export const OVER_AT = ago(26 * HOUR);
export const OVER_HEAD = "3fa91c2".padEnd(40, "0");
export const PROOF = Object.freeze([
  { line: 1, how: "test", what: "limits.test.ts, 4 tests" }, { line: 2, how: "read", what: "the answer the server gives" }, { line: 3, how: "test", what: "limits.test.ts, two keys of one account" },
]);
export const JUDGED = Object.freeze({ runId: "gh-review-3", head: OVER_HEAD, verdict: "approve", at: OVER_AT - 20 * MIN, open: [], proof: PROOF });
/** The list as its last review left it, `judged` in the place of that review's word, or null for none. */
export const overFinish = (judged = JUDGED, over = {}) => { const { judged: _, ...rest } = FINISH; return { ...rest, lines: ["A key gets 60 exports a minute", "At the limit it says when to try again", "A test covers two keys of one account"], ...(judged === null ? {} : { judged }), ...over }; };
export const OVER_PR = Object.freeze({ number: 534, state: "merged", draft: false, ours: true, closedAt: OVER_AT, movedAt: OVER_AT, head: OVER_HEAD });
export const overRecord = (over = {}) => recordOf(FINISH_ITEM, "api", {
  runs: [run("gh-131-2", { flow: "fix", reason: null, settledMicros: 420_000, endedAt: OVER_AT - HOUR }), run("gh-2f6a", { settledMicros: 600_000, endedAt: OVER_AT - 4 * HOUR })], spentMicros: 1_020_000, since: OVER_AT, itemState: "closed", closedAt: OVER_AT, closedAs: "completed",
  pr: OVER_PR, checks: { state: "passed", unit: "check", passed: 9, failed: 0, pending: 0 }, review: "approved", rounds: [{ cause: "review", n: 3, micros: 420_000, at: OVER_AT - HOUR, runId: "gh-131-2" }], ...over,
});
const ANSWERED = Object.freeze({ settled: [{ id: "a".repeat(16), at: OVER_AT - 3 * HOUR, by: "operator", question: "Per API key, or per account?", answer: "Per API key" }] });

/** The task's page once it is over: `record` over the story's record, `judged` and `finish` as `overFinish` takes them, and what its other keys hold. */
export async function drawOver({ record = {}, judged = JUDGED, finish = {}, answers = ANSWERED, merger = { pr: 534, by: "ops" }, said = undefined, fleet = {}, main = undefined, triggers = undefined, item = FINISH_ITEM, board = {}, ...opts } = {}) {
  const snapshot = await tasksSnapshot({ running: [], waiting: [], parked: [], ...(triggers !== undefined && { over: { triggers } }), ...board });
  return drawTask(item, {
    snapshot, records: { [item]: overRecord({ item, ...record }) },
    fleet: (s) => taskFleet(s, { over: { finishLine: { read: async () => finishGot(overFinish(judged, finish)) }, settledAnswers: { read: async () => answers }, itemMerger: async () => merger, ...(said !== undefined && { itemSaid: async () => said }), ...fleet } }),
    ...(main && { beside: { mainCheck: main } }), ...opts,
  });
}

const MAIN = makeStates({ now: TASKS_NOW, repo: "acme/api", id: "api-works" });
/** The same where main was tested with it: `works` is when it did. */
export const drawOverMain = (state, opts = {}) => drawOver({ main: mainCheckOver({ "api-works": state }), triggers: { triggers: [API_ROW] }, ...opts });
export const mainWorked = (over = {}) => { const s = MAIN.works(); return { ...s, merges: [{ ...s.merges[0], number: 534, test: "passed", worksAt: OVER_AT + 18 * MIN, ...over }] }; };

export const OVER_DRAW = Object.freeze({
  "task-over.operator": () => drawOver(),
  "task-over.viewer": () => drawOver({ role: "viewer" }),
  "task-over-main.operator": () => drawOverMain(mainWorked()),
  "task-over-unjudged.operator": () => drawOver({ judged: null, merger: null, answers: { settled: [] }, finish: { found: [] }, record: { rounds: [] } }),
  "task-over-older-image.operator": () => drawOver({ judged: { ...JUDGED, verdict: "reject", open: [3], proof: undefined }, answers: { settled: [] } }),
});
export const OVER_PANEL_STATES = Object.freeze(Object.keys(OVER_DRAW));
