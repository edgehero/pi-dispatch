/** A task whose follow-ups stopped (issue #1309 part 3), and a person's three asks over it in memory, by the worker's own operations. */
import { checksSignature } from "@edgehero/pi-dispatch/follow-up";
import { makeFollowUpAsks } from "@edgehero/pi-dispatch/follow-up-asks";
import { emptyWorkRecord } from "@edgehero/pi-dispatch/work-record";
import { NOW } from "../../../launch/fixture-deployment.mjs";

export const ITEM = "github:acme/web#538";
export const HEAD = "4f2a1c0".padEnd(40, "0");
const FAILING = [{ name: "test", conclusion: "failure" }];
export const SIG = checksSignature(FAILING);
export const sentOne = (i, over = {}) => ({ sig: `${i}`.repeat(64), cause: "checks", pr: 540, head: `${i}`.repeat(40), try: i, jobId: `gh-follow-up-${i}`, at: NOW - (10 - i) * 3_600_000, queued: true, passed: true, ...over });

/** A task whose job's own pull request is red after its 3 tries: `follow-up-cap`, handed to a person. */
export function stopped(over = {}, followUps = {}) {
  return {
    ...emptyWorkRecord(ITEM, NOW - 86_400_000), lookedAt: NOW - 30_000, type: "issue", project: "web", itemState: "open", spentMicros: 3_000_000,
    pr: { number: 540, state: "open", head: HEAD, ours: true, draft: false, movedAt: NOW - 3_600_000 },
    checks: { state: "failed", unit: "check", passed: 7, failed: 1, pending: 0, names: ["test"], failing: FAILING, fixable: true, signature: SIG }, mergeable: "clean",
    ...over,
    followUps: {
      made: { runId: "gh-1", repo: "acme/web", flow: "fix", matched: { index: 0, type: "label", label: "pi:fix" } }, pushed: { head: HEAD, runId: "gh-1", at: NOW - 3_600_000 },
      sent: [sentOne(1), sentOne(2), sentOne(3)], shadow: [], stopped: { why: "follow-up-cap", pr: 540, at: NOW - 60_000 }, again: null, off: null,
      state: { word: "stopped", why: "follow-up-cap", cause: "checks", try: 4, of: 3, at: NOW - 60_000 }, ...followUps,
    },
  };
}

/** What the fleet reader hands the console, over `record` alone: `held.record` as it is now, `held.looks` the looks asked for; `over` replaces the store's own answers. */
export function memoryAsks(record, over = {}) {
  const held = { record, looks: 0 };
  const store = {
    async read() { return { record: held.record }; },
    async update(_item, change) { if (held.record === null) return "gone"; const next = change(held.record); if (next === held.record) return "unchanged"; held.record = next; return "ok"; },
    async schedule() { held.looks += 1; return "ok"; },
    ...over,
  };
  const { again, stop, resume } = makeFollowUpAsks({ store, now: () => NOW });
  // As the fleet reader says it: no follow-up of the task waits or runs, unless `last` says so.
  return { held, asks: { read: async () => ({ record: held.record }), last: async () => over.last ?? { state: "gone" }, again, stop, resume } };
}
