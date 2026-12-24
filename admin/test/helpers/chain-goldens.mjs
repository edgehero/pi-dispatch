import { TASKS_NOW, REVIEWED, REVIEWED_FINDINGS, active, tasksSnapshot } from "./task-goldens.mjs";
import { drawTask, gh, recordOf, run, taskFleet } from "./task-page-goldens.mjs";

// Where a task is (issue #1568, the WorkChain card): the card's own two stories, a second agent that reads the change again after one
// round, and a change to a protected file; and a round under way for a check that failed.

const MIN = 60_000;
const ago = (ms) => TASKS_NOW - ms;
export const CHAIN_ITEM = gh("web", 721);
const FACT = REVIEWED.find((f) => f.item === CHAIN_ITEM);
const HEAD = FACT.pr.head ?? "c".repeat(40);
export const FOUND = Object.freeze(REVIEWED_FINDINGS.byItem[gh("web", 723)][0].findings.map((f) => f.line));
const GRANT = Object.freeze({ triggers: [{ type: "cron", id: "nightly-tidy", folder: "/srv/site", index: 0 }, { type: "label", any: ["pi:frontend"], forge: "github", index: 1, review: { flow: "review" }, mergeGrant: { mode: "merge", from: ["label"], paths: ["src/**"], maxFiles: 5, maxLines: 200 } }] });
const REVIEWS = Object.freeze({ triggers: GRANT.triggers.map(({ mergeGrant: _, ...t }) => t) });

/** The task with its facts changed by `over`, after the `rounds` it had, with what runs and which automation it came from. */
export function chainTask(over = {}, { rounds = [], running = [], triggers = REVIEWS, findings = null, ...opts } = {}) {
  const fact = { ...FACT, ...over, pr: { ...FACT.pr, head: HEAD, ...over.pr } };
  const id = (i) => `gh-follow-up-${String(i + 1).padStart(32, "0")}`;
  const at = (i) => ago((30 + (rounds.length - i) * 25) * MIN);
  const runs = [...rounds.map((r, i) => run(id(i), { flow: "frontend-fix", cause: "follow-up", reason: null, settledMicros: r.micros, endedAt: at(i) })).toReversed(), run("gh-f721", { flow: "frontend-fix", reason: null, settledMicros: 600_000, endedAt: ago(4 * 60 * MIN) })];
  const record = recordOf(CHAIN_ITEM, "web", { runs, rounds: rounds.map((r, i) => ({ ...r, at: at(i), runId: id(i) })), spentMicros: fact.spentMicros, pr: fact.pr, checks: fact.checks, mergeable: fact.mergeable, followUps: fact.followUp ?? null });
  return tasksSnapshot({ list: [fact], running, waiting: [], parked: [], over: { triggers } }).then((snapshot) => drawTask(CHAIN_ITEM, { snapshot, records: { [CHAIN_ITEM]: record }, findings: typeof findings === "function" ? findings : { byItem: { [CHAIN_ITEM]: findings ?? [] } }, fleet: (s) => taskFleet(s), ...opts }));
}
const ROUND = Object.freeze({ cause: "review", n: 3, micros: 420_000 });
/** What the review before its first round kept, and the review that runs now: its job names no task, and ends with the commit it reads. */
const KEPT = Object.freeze([{ runId: "gh-a721", head: "b".repeat(40), pr: 821, at: ago(80 * MIN), findings: REVIEWED_FINDINGS.byItem[gh("web", 723)][0].findings }]);
const READING = active(`merge-review-${"5".repeat(32)}-${HEAD.slice(0, 12)}`, "acme/web", "web", ago(3 * MIN), { kind: "local", flow: "review" });
const read = (opts = {}) => chainTask({ spentMicros: 1_020_000 }, { rounds: [ROUND], running: [READING], findings: KEPT, ...opts });

export const CHAIN_DRAW = Object.freeze({
  "task-chain.operator": (opts) => read(opts),
  "task-chain.viewer": () => read({ role: "viewer" }),
  "task-chain-protected.operator": () => chainTask({ gate: { outcome: "left", reason: "floor", mode: "merge", at: ago(4 * MIN) }, verdict: { head: HEAD, pr: 821, by: "gate", reason: null, verdict: "approve", count: 0, at: ago(5 * MIN) }, spentMicros: 710_000 }, { triggers: GRANT }),
  "task-chain-round.operator": () => chainTask({ checks: { state: "failed", unit: "check", passed: 7, failed: 2, pending: 0 }, followUp: { word: "held", why: "in-flight", cause: "checks", try: 1, of: 3, limit: 6_000_000, ran: 1 }, spentMicros: 710_000 }, { rounds: [{ cause: "checks", n: 2, micros: null }], running: [active("gh-b721", "acme/web#721", "web", ago(4 * MIN), { followUp: { cause: "checks", try: 1, of: 3, checks: 2 } })] }),
});
export const CHAIN_PANEL_STATES = Object.freeze(Object.keys(CHAIN_DRAW));
