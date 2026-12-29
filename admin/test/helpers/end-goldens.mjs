import { FINISH, finishGot } from "./finish-goldens.mjs";
import { REVIEWED, REVIEWED_FINDINGS, TASKS_NOW, tasksSnapshot } from "./task-goldens.mjs";
import { drawTask, followedTask, gh, recordOf, run, taskFleet } from "./task-page-goldens.mjs";

// How a task ends (issue #1568, the WorkQuestionsCalm card's `p-wqc-end`): the card's own story, a review that found the same three things
// again; three rounds for failed checks; what is offered at the task's limit, on a conflict and beside a security finding; and what each
// answer leaves: asked for, under way, over with something left, ready to merge as it is, closing, and refused by the forge.

const MIN = 60_000;
const ago = (ms) => TASKS_NOW - ms;
export const END_ITEM = gh("web", 723);
const FACT = REVIEWED.find((f) => f.item === END_ITEM);
const FOUND = REVIEWED_FINDINGS.byItem[END_ITEM][0];

/** The card's task, its facts and its review's holds changed by `over` and `holds`. */
export const END_VERDICT = FACT.verdict;
export async function endTask(over = {}, { holds = null, rounds = null, finish = null, ...opts } = {}) {
  const fact = { ...FACT, ...over, followUp: { ...FACT.followUp, ...over.followUp } };
  const snapshot = await tasksSnapshot({ list: [fact], running: opts.running ?? [], waiting: [], parked: [] });
  const went = rounds ?? [{ cause: "review", n: 3, micros: 420_000 }];
  const runs = [...went.map((r, i) => run(`gh-follow-up-${String(i + 1).padStart(32, "0")}`, { flow: "fix", cause: "follow-up", reason: null, settledMicros: r.micros, endedAt: ago((30 + (went.length - i) * 25) * MIN) })).toReversed(), run("gh-723", { flow: "fix", reason: null, settledMicros: 600_000, endedAt: ago(140 * MIN) })];
  const record = recordOf(END_ITEM, "web", { runs, rounds: went.map((r, i) => ({ n: null, at: ago(60 * MIN), runId: `gh-follow-up-${String(i + 1).padStart(32, "0")}`, ...r })), spentMicros: fact.spentMicros, pr: fact.pr, checks: fact.checks, mergeable: fact.mergeable, followUps: fact.followUp, since: ago(150 * MIN) });
  const findings = { byItem: { [END_ITEM]: [{ ...FOUND, ...(holds !== null && { holds }) }] } };
  return drawTask(END_ITEM, { snapshot, records: { [END_ITEM]: record }, findings, fleet: (s) => taskFleet(s, { over: { finishLine: { read: async () => finishGot(finish) } } }), ...opts });
}
/** What stands once a person said how it ends: `end` theirs, and what the worker's judge then says of it. */
const ended = (end, over = {}) => ({ followUp: { why: "ended", end: { at: ago(4 * MIN), ...end } }, ...over });
const CAP = Object.freeze({ followUp: { why: "follow-up-cap", try: 4, ran: 3 } });
const THREE = Object.freeze([{ cause: "checks", n: 2, micros: 310_000 }, { cause: "conflict", micros: 180_000 }, { cause: "review", n: 3, micros: 420_000 }]);

export const END_DRAW = Object.freeze({
  "task-end.operator": () => endTask(),
  "task-end.viewer": () => endTask({}, { role: "viewer" }),
  "task-end-read-only.operator": () => endTask({}, { readOnly: true }),
  // Three rounds, each for something else; one of what is left is about security, and the task has a finish line to start from.
  "task-end-rounds.operator": () => endTask({ ...CAP, spentMicros: 1_510_000 }, { rounds: THREE, holds: { "wrong-text-with-filter": "security" }, finish: FINISH }),
  "task-end-limit.operator": () => endTask({ followUp: { why: "follow-up-item-spend", try: 3, ran: 2, limit: 1_500_000 }, spentMicros: 1_330_000 }, { rounds: THREE.slice(1) }),
  "task-end-conflict.operator": () => followedTask(704, { followUp: { word: "stopped", why: "follow-up-cap", cause: "conflict", try: 4, of: 3, limit: 6_000_000, ran: 3 }, checks: { state: "passed", unit: "check", passed: 9, failed: 0, pending: 0 }, mergeable: "conflict" }),
  "task-end-asked.operator": () => endTask({ followUp: { end: { choice: "smaller", at: ago(MIN) }, asked: ago(MIN) } }),
  "task-end-left.operator": () => endTask(ended({ choice: "last", sent: true })),
  "task-end-left.viewer": () => endTask(ended({ choice: "last", sent: true }), { role: "viewer" }),
  "task-end-merge.operator": () => endTask(ended({ choice: "merge", done: true }), { finish: { ...FINISH, lines: [], judged: undefined, found: FINISH.found } }),
  "task-end-close.operator": () => endTask(ended({ choice: "close" })),
  "task-end-refused.operator": () => endTask(ended({ choice: "close", refused: 403 })),
});
export const END_PANEL_STATES = Object.freeze(Object.keys(END_DRAW));
