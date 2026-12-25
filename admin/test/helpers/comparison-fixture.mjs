/**
 * Followed runs for the comparison of issue #1313, small enough to count by hand and built with the worker's own records and
 * `computeOutcomes`, so a test reads what a deployment would. The clock is handed in.
 */
import { instantOf, newOutcome } from "@edgehero/pi-dispatch/outcome-record";
import { computeOutcomes } from "@edgehero/pi-dispatch/outcomes";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const head = (n) => n.toString(16).padStart(40, "0");
export const POOL_A = "anthropic/claude-haiku-4-5", POOL_B = "openai/gpt-5";
export const OPUS = "anthropic/claude-opus-5-5", SONNET = "anthropic/claude-sonnet-4-5";

/**
 * The pool's 60 runs, as `[model, how it ended, how many, the model of its follow-up]`:
 *
 *   A drew 30: 21 merged at their first push, 4 merged after one follow-up (3 drew B, 1 drew A), 2 closed, 1 open, 2 changed nothing
 *   B drew 23: 10 merged at their first push, 3 merged after one follow-up (all drew A), 8 closed, 1 open, 1 changed nothing
 *
 * A run on A costs $0.20 and one on B $0.60. By hand: A has 30 + 1 + 3 = 34 runs and B 23 + 3 = 26. A merged 25 of 27, first pass 21
 * of 25, sent back 4 of 28; its merged ones cost 21 x 0.20 + 3 x (0.20 + 0.60) + 1 x (0.20 + 0.20) = 7.00, over 25 = $0.28. B merged
 * 13 of 21, first pass 10 of 13, sent back 3 of 22; 10 x 0.60 + 3 x (0.60 + 0.20) = 8.40, over 13 = $0.646154.
 */
export const POOL_WORK = Object.freeze([
  [POOL_A, "first", 21], [POOL_A, "again", 3, POOL_B], [POOL_A, "again", 1, POOL_A], [POOL_A, "closed", 2], [POOL_A, "open", 1], [POOL_A, "none", 2],
  [POOL_B, "first", 10], [POOL_B, "again", 3, POOL_A], [POOL_B, "closed", 8], [POOL_B, "open", 1], [POOL_B, "none", 1],
]);
/** One role and skill: its own model merged 24 of 30 at $0.71, the other 23 of 29 at $0.38. */
export const ROLE_WORK = Object.freeze([[OPUS, "first", 24], [OPUS, "closed", 6], [SONNET, "first", 23], [SONNET, "closed", 6], [POOL_B, "first", 3], [POOL_B, "closed", 1]]);
export const PRICES = Object.freeze({ [POOL_A]: 0.2, [POOL_B]: 0.6, [OPUS]: 0.71, [SONNET]: 0.38 });

/** `{ records, outcomes }` of `work`, its runs spread over `spreadDays` before `now`; `over` is laid on each run record. */
export function followed(work, { now, over = {}, from = 1, spreadDays = 20, prices = PRICES, plan = [] } = {}) {
  const records = [], outcomes = [];
  let n = from;
  const total = work.reduce((sum, [, , count]) => sum + count, 0);
  const run = (ref, at, { pr = null, change = "pushed", delivery = "none", firstPass = null, merged = false, opened = at - 5 * 60_000 } = {}) => {
    const id = `gh-${String(n).padStart(4, "0")}`, cut = ref.indexOf("/"), usd = prices[ref];
    const notional = plan.includes(ref) ? usd : 0;
    records.push({
      jobId: id, kind: "github", target: `acme/web#${1000 + n}`, flow: "triage", project: "web", outcome: change === "none" ? "completed" : delivery === "closed" ? "failed" : "completed", exitCode: 0, provider: ref.slice(0, cut), model: ref.slice(cut + 1), host: "mini1",
      triggerIndex: 2, triggerType: "label", jobCreatedAt: instantOf(at - 12 * 60_000), startedAt: instantOf(at - 9 * 60_000), endedAt: instantOf(at), turns: 10 + (n % 7),
      tokens: { cost: usd, ...(notional ? { costNotional: notional } : {}) }, dollars: { reservedMicros: 0, settledMicros: Math.round((usd - notional) * 1e6) }, ...over,
    });
    outcomes.push({
      ...newOutcome({ runId: id, kind: "github", repo: "acme/web", branch: "issue", endedAt: at, head: head(n), requests: 3 }), change, pullRequest: pr, openedAt: pr === null ? null : instantOf(opened), delivery,
      ...(merged ? { mergedAt: instantOf(opened + 4 * HOUR), mergeSeenAt: instantOf(Math.min(now, at + DAY)), mergeCommit: head(90_000 + pr), mergedBy: "other", firstPass, after: pr % 9 === 0 ? "reverted" : "stable" } : {}),
      looks: [{ step: "look-0", at: instantOf(at), read: true }, { step: "delivery-1d", at: instantOf(Math.min(now, at + HOUR)), read: true }],
    });
    n++;
  };
  let i = 0;
  for (const [ref, end, count, next] of work) for (let k = 0; k < count; k++, i++) {
    const at = now - 2 * DAY - Math.floor((i * spreadDays * DAY) / total);
    const pr = 5000 + n;
    if (end === "none") run(ref, at, { change: "none" });
    else if (end === "first") run(ref, at, { pr, delivery: "merged", merged: true, firstPass: true });
    else if (end === "again") {
      const opened = at - 5 * 60_000;
      run(ref, at, { pr, delivery: "moved", merged: true, firstPass: false, opened });
      run(next, at + HOUR, { pr, delivery: "merged", merged: true, firstPass: true, opened });
    } else run(ref, at, { pr, delivery: end });
  }
  return { records, outcomes };
}

/** What the console's reader hands the comparison: the runs, their report, and which automation each is of. */
export function comparisonWorld(now, { pool = POOL_WORK, role = ROLE_WORK, plan = [], others = [], weights = null } = {}) {
  const selection = { strategy: "random", candidates: [POOL_A, POOL_B, ...others], ...(weights === null ? {} : { weights }) };
  const drawn = followed(pool, { now, plan, over: { modelWhy: "random", modelSelection: selection } });
  const filled = followed(role, { now, from: 2001, over: { triggerIndex: 0, flow: "fix", project: "api", modelRole: "editor", modelWhy: "primary" } });
  const records = [...drawn.records, ...filled.records], outcomes = [...drawn.outcomes, ...filled.outcomes];
  return {
    records, outcomes, report: { ...computeOutcomes({ outcomes, records, nowMs: now, windowDays: 90, coverage: { fromMs: now - 90 * DAY, touchFromMs: now - 90 * DAY } }), state: "ready" },
    pools: [{ index: 2, flow: "triage", selection }], roles: [{ scope: "default", role: "editor", model: OPUS }],
    join: Object.fromEntries(records.map((r) => [r.jobId, { index: r.triggerIndex }])),
  };
}
