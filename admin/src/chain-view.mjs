/**
 * An automation's chain, counted (issue #1310, the WorkAutomation card's `p-wa1-chain`): over the last 30 days, how many passed each
 * stage, how many went to a person there and what was paid, from the work records of the items its runs worked on
 * (`INT-WORK-RECORD`), the same records its follow-ups are summed from (`follow-up-view.mjs`). Counts, closed words and money: no
 * title and no text, so every role reads them.
 *
 *   build    its runs that started work on an item (`start`, `drive`, an answer's or a comment's), those that asked a person, and their cost;
 *   checks   its pull requests, and those whose checks passed with no follow-up sent for them (passed first time);
 *   review   the merge review's runs on them (`review`) and their cost; a review of its own on any automation is #1310's next part;
 *   repair   its follow-ups as `sumFollowUps` counts them, those that turned their pull request green, those handed to a person, and their cost;
 *   land     its pull requests that merged.
 *
 * A record that was not read, a history cut short, or more items than one read takes, is `partial`, and the page says the counts are
 * at least that; Valkey not answering is `{ unread: true }`, never zero.
 */
import { followUpsOf } from "@edgehero/pi-dispatch/follow-up";
import { WORK_RECORDS_READ, makeWorkStore } from "@edgehero/pi-dispatch/work-record";
import { FOLLOW_UP_SUM_DAYS, sumFollowUps } from "./follow-up-view.mjs";
import { workAskedWord, workItemOfRun } from "./work-view.mjs";

const DAY = 86_400_000;
/** The causes of a run that is the build: its own start, drive's, and the runs that go on after a person answered or commented. */
export const CHAIN_BUILD_CAUSES = Object.freeze(["start", "drive", "answer", "expiry", "comment"]);

const zero = () => ({ build: { started: 0, asked: 0, paidMicros: 0 }, checks: { prs: 0, passedFirst: 0 }, review: { reviewed: 0, paidMicros: 0 }, repair: { sent: 0, green: 0, toPerson: 0, paidMicros: 0 }, land: { merged: 0 } });

/** The chain's sums over `records`, the items' whole records, for the trigger at `index`, at `now`. */
export function sumChain(records, { index, now }) {
  const out = zero();
  const since = now - FOLLOW_UP_SUM_DAYS * DAY;
  for (const record of records) {
    const runs = (Array.isArray(record?.runs) ? record.runs : []).filter((r) => r?.triggerIndex === index && Number.isFinite(r.endedAt) && r.endedAt >= since);
    for (const run of runs) {
      const paid = Number.isSafeInteger(run.settledMicros) ? run.settledMicros : 0;
      if (CHAIN_BUILD_CAUSES.includes(run.cause)) {
        out.build.started += 1;
        out.build.paidMicros += paid;
        if (workAskedWord(run) !== null) out.build.asked += 1;
      } else if (run.cause === "review") {
        out.review.reviewed += 1;
        out.review.paidMicros += paid;
      } else if (run.cause === "follow-up") out.repair.paidMicros += paid;
    }
    if (runs.length === 0 || record.pr === null || typeof record.pr !== "object") continue;
    out.checks.prs += 1;
    const checked = followUpsOf(record).sent.some((s) => s.cause === "checks");
    if (!checked && (record.checks?.state === "passed" || record.pr.state === "merged")) out.checks.passedFirst += 1;
    if (record.pr.state === "merged" && (!Number.isFinite(record.pr.closedAt) || record.pr.closedAt >= since)) out.land.merged += 1;
  }
  const follow = sumFollowUps(records, { index, now });
  out.repair.sent = follow.sent;
  out.repair.green = follow.green;
  out.repair.toPerson = Object.values(follow.stopped).reduce((a, b) => a + b, 0);
  return out;
}

/**
 * `{ ofRuns({ runs, whole, index, now }) }`: the chain's sums over the items `runs` worked on (the trigger's own run records, newest
 * first), with `partial` where the history or the records were not read whole, or `{ unread: true }` where Valkey did not answer.
 */
export function makeChainTotals({ redis }) {
  const store = makeWorkStore({ redis });
  return {
    async ofRuns({ runs, whole, index, now }) {
      const recent = (Array.isArray(runs) ? runs : []).filter((r) => Date.parse(r?.endedAt ?? r?.startedAt ?? "") >= now - FOLLOW_UP_SUM_DAYS * DAY);
      const items = [...new Set(recent.map(workItemOfRun).filter((item) => item !== null))];
      const got = await store.readMany(items);
      if (got.error !== undefined) return { unread: true };
      return { ...sumChain(Object.values(got.records), { index, now }), ...(whole !== true || got.unread > 0 || items.length > WORK_RECORDS_READ ? { partial: true } : {}) };
    },
  };
}
