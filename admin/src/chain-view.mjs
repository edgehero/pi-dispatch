/**
 * An automation's chain, counted (issue #1310, the WorkAutomation card's `p-wa1-chain`): over the last 30 days, how many passed each
 * stage, how many went to a person there and what was paid, from the work records of the items its runs worked on
 * (`INT-WORK-RECORD`), the same records its follow-ups are summed from (`follow-up-view.mjs`). Counts, closed words and money: no
 * title and no text, so every role reads them.
 *
 *   checks   its pull requests, and those whose checks passed with no follow-up sent for them (passed first time);
 *   review   the reviews of its pull requests' heads, its grant's or its own (`run.review`), from the verdicts on the records (issue
 *            #1310): how many, how many rejected, how many the same findings twice sent to a person, and what the review runs paid
 *            (a job that names no trigger, so matched by the item this automation's run worked on). A record from before the
 *            verdicts counts its review runs;
 *   repair   its follow-ups as `sumFollowUps` counts them, those that turned their pull request green, those handed to a person, and their cost;
 *   land     its pull requests that merged.
 * Build is counted from the automation's own history on its page (`chainBuildOf`), since a run on no item (a schedule's) makes no
 * work record, and Plan from its project's plans.
 *
 * A record that was not read, a history cut short, or more items than one read takes, is `partial`, and the page says the counts are
 * at least that; Valkey not answering is `{ unread: true }`, never zero.
 */
import { followUpsOf } from "@edgehero/pi-dispatch/follow-up";
import { WORK_RECORDS_READ, makeWorkStore } from "@edgehero/pi-dispatch/work-record";
import { FOLLOW_UP_SUM_DAYS, sumFollowUps } from "./follow-up-view.mjs";
import { workAskedWord, workItemOfRun } from "./work-view.mjs";

const DAY = 86_400_000;
const zero = () => ({ checks: { prs: 0, passedFirst: 0 }, review: { reviewed: 0, rejected: 0, toPerson: 0, paidMicros: 0 }, repair: { sent: 0, green: 0, toPerson: 0, paidMicros: 0 }, land: { merged: 0 } });

/**
 * Build, from the automation's own runs over 30 days (its history as its page reads it, run records): how many started work, how many
 * asked a person, and what they paid. A follow-up is Repair's, and a run that is no start of its own (a continuation) is still Build's.
 * `costOf(record)` the page's cost of a run (`runCost`), `{ usd }` or null for one not metered.
 */
export function chainBuildOf(history, { now, costOf }) {
  const since = now - FOLLOW_UP_SUM_DAYS * DAY;
  const runs = (Array.isArray(history) ? history : []).filter((r) => r?.followUp === undefined && Date.parse(r?.endedAt ?? r?.startedAt ?? "") >= since);
  const paid = runs.map((r) => costOf(r)).filter((c) => c && Number.isFinite(c.usd)).reduce((sum, c) => sum + Math.round(c.usd * 1e6), 0);
  return { started: runs.length, asked: runs.filter((r) => workAskedWord(r) !== null).length, paidMicros: paid };
}

/** The chain's sums over `records`, the items' whole records, for the trigger at `index`, at `now`. */
export function sumChain(records, { index, now }) {
  const out = zero();
  const since = now - FOLLOW_UP_SUM_DAYS * DAY;
  for (const record of records) {
    const recent = (Array.isArray(record?.runs) ? record.runs : []).filter((r) => Number.isFinite(r?.endedAt) && r.endedAt >= since);
    const mine = recent.filter((r) => r.triggerIndex === index);
    // An item this automation's run worked on: a merge review of its pull request names no trigger, and is this automation's review.
    if (mine.length === 0) continue;
    const verdicts = (Array.isArray(record.verdicts) ? record.verdicts : []).filter((v) => Number.isFinite(v?.at) && v.at >= since);
    for (const run of recent) {
      const paid = Number.isSafeInteger(run.settledMicros) ? run.settledMicros : 0;
      if (run.cause === "review") {
        if (!Array.isArray(record.verdicts)) out.review.reviewed += 1;
        out.review.paidMicros += paid;
      } else if (run.cause === "follow-up" && run.triggerIndex === index) out.repair.paidMicros += paid;
    }
    out.review.reviewed += verdicts.filter((v) => v.verdict === "approve" || v.verdict === "reject").length;
    out.review.rejected += verdicts.filter((v) => v.verdict === "reject" && v.reason !== "person").length;
    // The same findings twice: the follow-ups stopped at a repeat of a review's, and the task is a person's.
    const state = record.followUps?.state;
    if (state?.word === "stopped" && state.cause === "review" && Number.isFinite(state.at) && state.at >= since) out.review.toPerson += 1;
    if (record.pr === null || typeof record.pr !== "object") continue;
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
