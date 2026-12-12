/**
 * An item's work record as the console reads it (issue #1309, `INT-WORK-RECORD`): the run page's This work panel, and the
 * read the agent tools give (`dispatch_work`). Read only; the worker writes the record.
 *
 * What it leaves out, on every page and for every role: the checks' names (whoever wrote the workflow chose them, a
 * fork's author or the agent on a job's own branch: the record keeps them for the host's own `status --target` alone)
 * and the look's ETags. Everything else is references, run ids, numbers, closed words and times, which a viewer may read
 * as an operator does.
 */
import { WORK_CAUSES, WORK_ITEM_RE, makeWorkStore } from "@edgehero/pi-dispatch/work-record";

/** The panel's words (the WorkRun card's This work, `p-wr-work`). */
export const WORK_TITLE = "This work";
export const WORK_SUB = "the task, every run on it";
export const WORK_RUNS_HEADING = "Every run on this task";
export const WORK_THIS_ATTEMPT = "(this attempt)";
/** A run's cause in plain words, the record's `cause` word to the card's (WorkRun's README lists them). */
export const WORK_CAUSE_WORDS = Object.freeze({ start: "the first run", answer: "an answer", comment: "a comment", "follow-up": "a follow-up", review: "a merge review", drive: "the roadmap's drive" });
/** How a run ended, or that it has not: an attempt the queue retries or a recovery continues is not final. */
export const WORK_OUTCOME_WORDS = Object.freeze({ completed: "completed", policy: "refused", failed: "failed", open: "not ended yet" });
export const WORK_REVIEW_WORDS = Object.freeze({ approved: "approved", "changes-requested": "changes requested", none: "none", unknown: "not known" });
export const WORK_MERGE_WORDS = Object.freeze({ clean: "cleanly", conflict: "a conflict", unknown: "not known yet" });
/** Review and merging on a forge whose reads were not measured yet (`measured: false`): not a read that failed. */
export const WORK_NOT_MEASURED = "not known on this forge yet";
/** What stands where "Looked at" would. */
export const WORK_LOOK_WORDS = Object.freeze({
  never: "Not looked at yet.",
  unreadable: "Its forge refused the last look. Check that the jobs' credentials can reach this repository.",
  capped: "Not followed: as many tasks are followed as the bounds allow. A new run on it is followed once there is room.",
  stopped: "No longer followed: nothing moved on it for 7 days. A new run on it is followed again.",
});
export const WORK_UNREAD = "The work record could not be read, so this task's other runs are not known. Reload to try again.";
export const WORK_NEWER = "The work record was written by a newer release of pi-dispatch, so this console could not read it and this task's other runs are not known. Upgrade the console to read it.";

const FORGE_KINDS = new Set(["github", "gitlab", "forgejo", "azure"]);

/** The item a run record is on, as the work record names it, or null (a cron run, a local run, a merge review). */
export function workItemOfRun(record) {
  if (record === null || typeof record !== "object" || !FORGE_KINDS.has(record.kind) || typeof record.target !== "string") return null;
  if (!/[#!][1-9][0-9]{0,9}$/.test(record.target)) return null;
  const item = `${record.kind}:${record.target}`.toLowerCase();
  return WORK_ITEM_RE.test(item) ? item : null;
}

/**
 * The record as every page and tool shows it: the look's ETags and the checks' names left out, and nothing added. Null
 * for anything that is not a record.
 */
export function workShown(record) {
  if (record === null || typeof record !== "object" || typeof record.item !== "string") return null;
  const { etags, gen, checks, ...rest } = record;
  return { ...rest, checks: checks && typeof checks === "object" ? { state: checks.state ?? null, unit: checks.unit ?? null, passed: checks.passed ?? null, failed: checks.failed ?? null, pending: checks.pending ?? null } : null };
}

/**
 * `makeWorkService({ redis })`: `ofRun(record)` and `ofItem(item)`, each `{ record }` (shown), `{ none: true, item }` when
 * no record exists, `{ newer: true }`, `{ unread: true }` when Valkey did not answer, or null when the run is on no item.
 * A pull request joined to its issue reads as the issue's record, where its runs went.
 */
export function makeWorkService({ redis }) {
  const store = makeWorkStore({ redis });
  async function ofItem(item) {
    if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return null;
    try {
      const joined = await store.aliasOf(item);
      const got = await store.read(joined ?? item);
      if (got.error !== undefined) return { unread: true };
      if (got.newer) return { newer: true };
      return got.record === null ? { none: true, item } : { record: workShown(got.record) };
    } catch {
      return { unread: true };
    }
  }
  return {
    ofItem,
    ofRun: async (record) => {
      const item = workItemOfRun(record);
      return item === null ? null : ofItem(item);
    },
  };
}

/** `9 of 9 passed at the head`, and the mark kind (`ready`, `fix` or null), from the record's checks. */
export function workChecksText(checks) {
  if (checks === null || typeof checks !== "object") return null;
  const counted = [checks.passed, checks.failed, checks.pending].every(Number.isSafeInteger);
  const total = counted ? checks.passed + checks.failed + checks.pending : null;
  const text = {
    passed: counted ? `${checks.passed} of ${total} passed at the head` : "passed at the head",
    failed: counted ? `${checks.failed} of ${total} failed at the head` : "failed at the head",
    pending: counted ? `${checks.pending} of ${total} still running` : "still running",
    none: "none reported at the head",
    unreadable: "could not be read",
  }[checks.state] ?? "not known";
  return { text, mark: checks.state === "passed" ? "ready" : checks.state === "failed" ? "fix" : null };
}

/** `open, the job's own`: the pull request's state and whether it is the job's own, after its number. */
export function workPullRequestText(pr) {
  if (pr === null || typeof pr !== "object" || !Number.isSafeInteger(pr.number)) return null;
  const state = pr.state === "open" ? (pr.draft === true ? "a draft" : "open") : pr.state === "merged" ? "merged" : pr.state === "closed" ? "closed" : "not known";
  const ours = pr.ours === true ? ", the job's own" : pr.ours === false ? ", not the job's own" : "";
  return `${state}${ours}`;
}

/** ` across 2 runs`: what follows the amount in `$0.89 across 2 runs`, which the page draws with its exact amount on hover. */
export function workSpentTail(record) {
  const runs = Array.isArray(record.runs) ? record.runs.length : 0;
  const earlier = Number.isSafeInteger(record.spentEarlierMicros) && record.spentEarlierMicros > 0;
  return ` across ${runs} run${runs === 1 ? "" : "s"}${earlier ? " and earlier ones" : ""}`;
}

/** `$0.89 across 2 runs`, the amount written with `usdText`, for a reader that has no hover (an agent, the chat). */
export function workSpentText(record, usdText) {
  return `${usdText(record.spentMicros)}${workSpentTail(record)}`;
}

/** What the look line says instead of "Looked at", or null when it says when it last looked. */
export function workLookState(record) {
  if (record.look === "capped") return WORK_LOOK_WORDS.capped;
  if (record.look === "stopped") return WORK_LOOK_WORDS.stopped;
  if (record.unreadable === true) return WORK_LOOK_WORDS.unreadable;
  if (!Number.isSafeInteger(record.lookedAt)) return WORK_LOOK_WORDS.never;
  return null;
}

/** One run's line: its cause and how it ended, and whether it is the attempt the page is about. */
export function workRunText(run, runId) {
  const cause = WORK_CAUSE_WORDS[run.cause] ?? "a run";
  const ended = run.final === true ? WORK_OUTCOME_WORDS[run.outcome] ?? "ended" : WORK_OUTCOME_WORDS.open;
  return `${cause}: ${ended}${run.runId === runId ? ` ${WORK_THIS_ATTEMPT}` : ""}`;
}

/** Review and merging, with a forge not measured saying so rather than a word it never read. */
export function workReviewText(record) {
  if (record.measured === false) return WORK_NOT_MEASURED;
  return WORK_REVIEW_WORDS[record.review] ?? WORK_REVIEW_WORDS.unknown;
}
export function workMergeText(record) {
  if (record.mergeable === null || record.mergeable === undefined) return null;
  if (record.measured === false) return WORK_NOT_MEASURED;
  return WORK_MERGE_WORDS[record.mergeable] ?? WORK_MERGE_WORDS.unknown;
}

const RUN_ID_RE = /^[A-Za-z0-9._:@-]{1,200}$/;
const FLOW_RE = /^[A-Za-z0-9._-]{1,64}$/;
const WORD_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const int = (v) => (Number.isSafeInteger(v) ? v : null);
const word = (v, words) => (words.includes(v) ? v : null);

/**
 * The record rebuilt field by field from what each field may hold: references, ids, integers, closed words and times.
 * Anything else is dropped, whatever the stored record held, so an agent's copy is safe by construction and not only
 * because the worker wrote it so. No check name, no ETag.
 */
export function agentWorkRecord(r) {
  if (r === null || typeof r !== "object" || typeof r.item !== "string" || !WORK_ITEM_RE.test(r.item)) return null;
  const pr = r.pr !== null && typeof r.pr === "object" && Number.isSafeInteger(r.pr.number)
    ? { number: r.pr.number, state: word(r.pr.state, ["open", "merged", "closed"]), draft: r.pr.draft === true, ours: typeof r.pr.ours === "boolean" ? r.pr.ours : null, closedAt: int(r.pr.closedAt) }
    : null;
  const checks = r.checks !== null && typeof r.checks === "object"
    ? { state: word(r.checks.state, ["passed", "pending", "failed", "none", "unreadable"]), unit: word(r.checks.unit, ["check", "pipeline", "policy"]), passed: int(r.checks.passed), failed: int(r.checks.failed), pending: int(r.checks.pending) }
    : null;
  const gate = r.gate !== null && typeof r.gate === "object"
    ? { outcome: WORD_RE.test(r.gate.outcome ?? "") ? r.gate.outcome : null, reason: WORD_RE.test(r.gate.reason ?? "") ? r.gate.reason : null, mode: word(r.gate.mode, ["shadow", "merge"]), at: int(r.gate.at) }
    : null;
  return {
    item: r.item,
    type: word(r.type, ["issue", "pull_request"]),
    project: PROJECT_RE.test(r.project ?? "") ? r.project : null,
    runs: (Array.isArray(r.runs) ? r.runs : []).slice(0, 50).map((run) => ({
      runId: RUN_ID_RE.test(run?.runId ?? "") ? run.runId : null,
      flow: FLOW_RE.test(run?.flow ?? "") ? run.flow : null,
      triggerIndex: int(run?.triggerIndex),
      cause: word(run?.cause, WORK_CAUSES),
      outcome: word(run?.outcome, ["completed", "policy", "failed"]),
      reason: WORD_RE.test(run?.reason ?? "") ? run.reason : null,
      final: run?.final === true,
      settledMicros: int(run?.settledMicros),
      endedAt: int(run?.endedAt),
    })),
    spentMicros: int(r.spentMicros),
    spentEarlierMicros: int(r.spentEarlierMicros),
    pr,
    prs: (Array.isArray(r.prs) ? r.prs : []).filter(Number.isSafeInteger).slice(0, 10),
    checks,
    review: word(r.review, ["approved", "changes-requested", "none", "unknown"]),
    mergeable: word(r.mergeable, ["clean", "conflict", "unknown"]),
    measured: r.measured !== false,
    gate,
    itemState: word(r.itemState, ["open", "closed"]),
    look: word(r.look, ["capped", "stopped"]),
    unreadable: r.unreadable === true,
    since: int(r.since),
    lookedAt: int(r.lookedAt),
    closedAt: int(r.closedAt),
  };
}

/** A run page's work read for an agent token's copy of the page (`agentReadProjection`'s `work`): rebuilt, never passed. */
export function agentWork(got) {
  if (got === null || typeof got !== "object") return undefined;
  if (got.unread) return { unread: true };
  if (got.newer) return { newer: true };
  if (got.none) return WORK_ITEM_RE.test(got.item ?? "") ? { none: true, item: got.item } : { none: true };
  const record = agentWorkRecord(got.record);
  return record === null ? undefined : { record, ...(RUN_ID_RE.test(got.runId ?? "") ? { runId: got.runId } : {}) };
}

/**
 * The record for an agent or the fleet chat (`dispatch_work`): rebuilt (`agentWorkRecord`), with the panel's words
 * beside its closed ones, so a model reads the same sentence a person does. It rebuilds its own answer, so the pi
 * extension hands it over as it is, as its other typed readers are.
 */
export function workForAgent(got) {
  if (got === null) return { work: null, why: "not on an item" };
  if (got.unread) return { work: null, unread: true };
  if (got.newer) return { work: null, newer: true };
  if (got.none) return { work: null, item: got.item, none: true };
  const r = agentWorkRecord(got.record);
  if (r === null) return { work: null, unread: true };
  const open = r.pr?.state === "open";
  return { work: r, says: { pullRequest: workPullRequestText(r.pr), checks: open ? workChecksText(r.checks)?.text ?? null : null, review: r.pr ? workReviewText(r) : null, merges: workMergeText(r), look: workLookState(r) } };
}
