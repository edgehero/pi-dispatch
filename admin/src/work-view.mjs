/**
 * An item's work record as the console reads it (issue #1309, `INT-WORK-RECORD`): the run page's This work panel, and the
 * read the agent tools give (`dispatch_work`). Read only; the worker writes the record.
 *
 * What it leaves out, on every page and for every role: the checks' names (whoever wrote the workflow chose them, a
 * fork's author or the agent on a job's own branch: the record keeps them for the host's own `status --target` alone)
 * and the look's ETags. Everything else is references, run ids, numbers, closed words and times, which a viewer may read
 * as an operator does.
 */
import { folderTaskFacts } from "@edgehero/pi-dispatch/folder-tasks";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { recordedAgent, sumPlanUsed } from "@edgehero/pi-dispatch/run-history";
import { LOCAL_ITEM_RE } from "@edgehero/pi-dispatch/local-item";
import { WORK_CAUSES, WORK_FORGE_ITEM_RE, WORK_ITEM_RE, YOURS_UNASKED, makeWorkStore, parseWorkDueMember, workAliasKey, workDueKey, workFactsKey } from "@edgehero/pi-dispatch/work-record";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { isTodo, TODO_HOLD_KINDS, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { WORK_LANES, laneOf } from "@edgehero/pi-dispatch/work-lanes";
import { FOLLOW_UPS_KEPT, FOLLOW_UP_JOB_CAUSES, TASK_ENDS, followUpNumbers, taskEndFacts, taskRounds } from "@edgehero/pi-dispatch/follow-up";

/** The panel's words (the WorkRunCalm card's This work, `p-wr-work`). */
export const WORK_TITLE = "This work";
export const WORK_SUB = "the task, every run on it";
export const WORK_RUNS_HEADING = "Every run on this task";
export const WORK_THIS_ATTEMPT = "(this attempt)";
/** A run's cause in plain words, the record's `cause` word to the card's (WorkRunCalm's README lists them). */
export const WORK_CAUSE_WORDS = Object.freeze({ start: "the first run", answer: "an answer", expiry: "an approval's deadline", comment: "a comment", "follow-up": "a follow-up", review: "a review", drive: "the roadmap's drive", council: "the project's council", dispatcher: "a learning automation", "sent-back": "its change, sent back" });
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

/**
 * Since when parked row `p` (`readParkedRuns`) has waited for a person, or null: a question's `waitingSince`, when it opened
 * under its key, which a run asking it again does not move (issue #1461); else when its run parked, an approval's time. Needs
 * you's order and its Asked time, a lane's time, a task's requests and a roadmap's waits read it. What checks the run itself
 * (the lookup of a run gone from the history, the story's line of when it asked) reads `parkedAt`, the run's own time.
 */
export const waitingSinceOf = (p) => (Number.isFinite(p?.waitingSince) ? p.waitingSince : Number.isFinite(p?.parkedAt) ? p.parkedAt : null);

/**
 * When parked row `p`'s question was last asked, where it was asked again since it opened, else null (issue #1461). The Asked
 * line then says both, "<opened>, again <this> by <run>", since the run it names asked at this time and not when the
 * question opened. Asked again is the record's own count since it opened (`askCount`, back to 1 at a reopen), never the
 * row's times: a run's row is timed by when the run ended, always a moment after it asked, so a question asked once would
 * read as asked again. The time is the record's `askedAt` where the run named is the one that asked last, else the row's.
 */
export function askedAgainAt(p) {
  const q = p?.question;
  if (!Number.isFinite(p?.waitingSince) || !(Number.isSafeInteger(q?.askCount) && q.askCount > 1)) return null;
  const at = q.askedRunId === p.jobId && Number.isFinite(q.askedAt) ? q.askedAt : Number.isFinite(p.parkedAt) ? p.parkedAt : null;
  return at !== null && at > p.waitingSince ? at : null;
}

/** The item a run record is on, as the work record names it, or null (a cron run, a local run, a merge review). */
export function workItemOfRun(record) {
  if (record === null || typeof record !== "object" || typeof record.target !== "string") return null;
  // Issue #1358: a run of a task pi-dispatch keeps itself is on that task, by its own reference. A run in a folder itself is on none.
  if (record.kind === "local") return LOCAL_ITEM_RE.test(record.target) ? record.target : null;
  if (!FORGE_KINDS.has(record.kind)) return null;
  if (!/[#!][1-9][0-9]{0,9}$/.test(record.target)) return null;
  const item = `${record.kind}:${record.target}`.toLowerCase();
  return WORK_ITEM_RE.test(item) ? item : null;
}

/**
 * The record as every page and tool shows it: the look's own notes (its ETags, the base commit, what it waits to settle)
 * and the checks' names left out, the failed ones' among them, and who a task was opened for, which names an operator (issue
 * #1358); its follow-ups as `workFollowUps` says them. Null for
 * anything that is not a record.
 */
export function workShown(record) {
  if (record === null || typeof record !== "object" || typeof record.item !== "string") return null;
  const { etags, gen, checks, baseTip, refusedSeen, openedFor, followUps, verdicts, personTests, ...rest } = record;
  return { ...rest, followUps: workFollowUps(followUps, record), rounds: workRounds(record), ...(Array.isArray(verdicts) && { verdicts: workVerdicts(verdicts) }), checks: checks && typeof checks === "object" ? { state: checks.state ?? null, unit: checks.unit ?? null, passed: checks.passed ?? null, failed: checks.failed ?? null, pending: checks.pending ?? null } : null };
}

/**
 * A review's verdicts on the item (issue #1310), as every role reads them: the word, why there is none, how many findings, the head,
 * the pull request, the run whose head it read and the review's own run, its kind and when. Never the signature, nor a key or a line:
 * what the reviewer wrote is read apart, by an operator's page alone (`findingsOf`).
 */
export const VERDICT_REASON_WORDS = Object.freeze({ "no-verdict": "it ended without calling its verdict", "not-completed": "it stopped before it gave a verdict", "timed-out": "it never came back within 6 hours", "machine-away": "the machine it was placed on was not running, 6 hours later", refused: "it was refused before it ran", stopped: "merging was stopped", "grant-changed": "the automation changed before it ran" });
export function workVerdicts(verdicts) {
  return (Array.isArray(verdicts) ? verdicts : []).slice(-6).filter((v) => v !== null && typeof v === "object").map((v) => ({
    head: /^[0-9a-f]{40}$/.test(v.head ?? "") ? v.head : null,
    pr: int(v.pr),
    of: RUN_ID_RE.test(v.of ?? "") ? v.of : null,
    runId: RUN_ID_RE.test(v.runId ?? "") ? v.runId : null,
    verdict: word(v.verdict, ["approve", "reject"]),
    reason: WORD_RE.test(v.reason ?? "") ? v.reason : null,
    count: int(v.count),
    // Issue #1573: how many of them are a test the pipeline can run, how many more only a person can do, and whether a To do asked for those, or why nobody was asked.
    ...(int(v.missing) > 0 && { missing: v.missing }),
    ...(int(v.yours) > 0 && { yours: v.yours, asked: v.asked === true, ...(YOURS_UNASKED.includes(v.unasked) && { unasked: v.unasked }) }),
    by: word(v.by, ["grant", "automation"]),
    at: int(v.at),
  }));
}

const FOLLOW_UP_WORDS = Object.freeze(["held", "would", "would-stop", "stopped", "unable"]);
/**
 * Where an item's follow-ups stand (issue #1309 part 3), the same for every role: `{ word, why, cause, try, of, since, sent,
 * wouldSend }`, `word` null where nothing is wrong now; or null for an item none was ever due on. Closed words, numbers and
 * a time, rebuilt one by one: the signatures, the commits, the label and the checks stay in the worker's record.
 */
export function workFollowUps(followUps, record = null) {
  if (followUps === null || typeof followUps !== "object") return null;
  const state = followUps.state !== null && typeof followUps.state === "object" ? followUps.state : {};
  return followUpsSaid({ ...state, since: state.at, sent: followUps.sent?.length, wouldSend: followUps.shadow?.length, ...followUpNumbers(followUps), asked: followUps.again?.at, end: record === null ? null : taskEndFacts(record) });
}
/**
 * The rounds a task had (issue #1568), oldest first, for every role: what each went back for and how many of them, its run and what that
 * cost, null while its run is not on the record. The checks' names and the findings stay where they are.
 */
export function workRounds(record) {
  if ((record?.followUps ?? null) === null) return [];
  const runs = Array.isArray(record.runs) ? record.runs : [];
  return taskRounds(record).map((s) => ({ cause: word(s.cause, FOLLOW_UP_JOB_CAUSES), n: int(s.n), at: int(s.at), runId: RUN_ID_RE.test(s.jobId ?? "") ? s.jobId : null, micros: int(runs.find((r) => r.runId === s.jobId)?.settledMicros), ...(TASK_ENDS.includes(s.end) && { end: s.end }) }));
}
/** The same held to its shape, for a copy handed on. */
const roundsSaid = (rounds) => (Array.isArray(rounds) ? rounds : []).slice(-FOLLOW_UPS_KEPT).filter((r) => r !== null && typeof r === "object").map((r) => ({ cause: word(r.cause, FOLLOW_UP_JOB_CAUSES), n: int(r.n), at: int(r.at), runId: RUN_ID_RE.test(r.runId ?? "") ? r.runId : null, micros: int(r.micros), ...(TASK_ENDS.includes(r.end) && { end: r.end }) }));
/** How a person said the task ends, rebuilt from its closed words, or nothing. */
const endSaid = (end) => (end === null || typeof end !== "object" || !TASK_ENDS.includes(end.choice) ? {} : { end: { choice: end.choice, at: int(end.at), ...(end.sent === true && { sent: true }), ...(end.done === true && { done: true }), ...(int(end.refused) !== null && { refused: end.refused }) } });
/** What stands beside the state only where there is something to say: the machine it waits for or that never ran it (issue #1321), what one task may cost, how many went, that no more may, since when one more is asked for, and how a person said the task ends. */
const followUpExtras = (f) => ({ ...(WORKER_NAME_RE.test(f.machine ?? "") && { machine: f.machine }), ...(int(f.limit) !== null && { limit: f.limit }), ...(int(f.ran) !== null && { ran: f.ran }), ...(f.full === true && { full: true }), ...(int(f.asked) !== null && { asked: f.asked }), ...endSaid(f.end) });
/** The shown form held to its own shape, for a copy handed on (an agent's). */
function followUpsSaid(f) {
  if (f === null || typeof f !== "object") return null;
  const known = FOLLOW_UP_WORDS.includes(f.word);
  return { word: known ? f.word : null, why: known && WORD_RE.test(f.why ?? "") ? f.why : null, cause: known ? word(f.cause, FOLLOW_UP_JOB_CAUSES) : null, try: known ? int(f.try) : null, of: known ? int(f.of) : null, since: known ? int(f.since) : null, sent: int(f.sent) ?? 0, wouldSend: int(f.wouldSend) ?? 0, ...followUpExtras(f) };
}

/**
 * `makeWorkService({ redis })`: `ofRun(record)` and `ofItem(item)`, each `{ record }` (shown), `{ none: true, item }` when
 * no record exists, `{ newer: true }`, `{ unread: true }` when Valkey did not answer, or null when the run is on no item.
 * A pull request joined to its issue reads as the issue's record, where its runs went. A task pi-dispatch keeps itself (issue #1358)
 * has beside it where it `stands`, from the task itself (`folderTask(item)`): closed words, numbers and times, for every role.
 */
export function makeWorkService({ redis, folderTask = async () => null }) {
  const store = makeWorkStore({ redis });
  async function ofItem(item) {
    if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return null;
    try {
      const joined = await store.aliasOf(item);
      const got = await store.read(joined ?? item);
      if (got.error !== undefined) return { unread: true };
      if (got.newer) return { newer: true };
      const own = LOCAL_ITEM_RE.test(item) ? await folderTask(item) : null;
      const stands = own === null ? {} : { stands: folderTaskFacts(own) };
      return got.record === null ? { none: true, item, ...stands } : { record: workShown(got.record), ...stands };
    } catch {
      return { unread: true };
    }
  }
  return {
    ofItem,
    /**
     * What the reviews of `item` found (issue #1310), `{ reviews: [{ runId, head, pr, at, findings }] }` or `{ unread: true }`: a
     * second agent's own words, for an operator's page alone, scrubbed by the worker and escaped wherever drawn.
     */
    async findingsOf(item) {
      if (typeof item !== "string" || !WORK_ITEM_RE.test(item)) return { reviews: [] };
      try {
        const joined = await store.aliasOf(item);
        const got = await store.findingsOf([joined ?? item]);
        return got.error !== undefined ? { unread: true } : { reviews: got.findings[joined ?? item] ?? [] };
      } catch {
        return { unread: true };
      }
    },
    /** The same for the cards of a board, `{ byItem: { [item]: reviews } }` or `{ unread: true }`: at most one read of each. */
    async findingsMany(items) {
      try {
        const got = await store.findingsOf(Array.isArray(items) ? items : []);
        return got.error !== undefined ? { unread: true } : { byItem: got.findings };
      } catch {
        return { unread: true };
      }
    },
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

/** What the credit that comes with a plan paid (issue #1606), of a run or of an item, or no field where it paid nothing. */
const creditPart = (of) => (Number.isSafeInteger(of?.creditMicros) && of.creditMicros > 0 ? { creditMicros: of.creditMicros } : {});

/** ` across 2 runs`: what follows the amount in `$0.89 across 2 runs`, which the page draws with its exact amount on hover. */
export function workSpentTail(record) {
  const runs = Array.isArray(record.runs) ? record.runs.length : 0;
  const earlier = Number.isSafeInteger(record.spentEarlierMicros) && record.spentEarlierMicros > 0;
  return ` across ${runs} run${runs === 1 ? "" : "s"}${earlier ? " and earlier ones" : ""}`;
}

/** `$0.89 across 2 runs`, the amount written with `usdText`, for a reader that has no hover (an agent, the chat). */
export function workSpentText(record, usdText) {
  const credit = record.creditMicros > 0 ? ` and ${usdText(record.creditMicros)} of included credit` : "";
  return `${usdText(record.spentMicros)}${credit}${workSpentTail(record)}`;
}

/** What the look line says instead of "Looked at", or null when it says when it last looked. */
export function workLookState(record) {
  if (record.look === "capped") return WORK_LOOK_WORDS.capped;
  if (record.look === "stopped") return WORK_LOOK_WORDS.stopped;
  if (record.unreadable === true) return WORK_LOOK_WORDS.unreadable;
  if (!Number.isSafeInteger(record.lookedAt)) return WORK_LOOK_WORDS.never;
  return null;
}

/** A run that ended by asking a person, said as that ("completed" would read as work that is done), or null. */
export const workAskedWord = (run) => (run?.outcome !== "completed" ? null : run.reason === "awaiting-approval" ? "asked for an approval" : run.reason === "awaiting-input" ? "asked a person" : null);

/** How a run on a task ended, in its words: it asked, it left its branch as it was (`noChange`, #1308), or its outcome's own. */
export const workEndedWord = (run) => workAskedWord(run) ?? (run?.outcome === "completed" && run.noChange === true ? "completed, no change" : WORK_OUTCOME_WORDS[run?.outcome]) ?? "ended";

/** Whether a run that was simply started is not the first of `runs`, a record's in whatever order: its label put on again, or Run it again. */
export const startedAgain = (run, runs) => run.cause === "start" && [...runs].sort((a, b) => (a.endedAt ?? Infinity) - (b.endedAt ?? Infinity)).find((r) => r.cause === "start")?.runId !== run.runId;

/** One run's line: its cause and how it ended, and whether it is the attempt the page is about. `runs` the ones of its record. */
export function workRunText(run, runId, runs = [run]) {
  const cause = startedAgain(run, runs) ? "another run" : WORK_CAUSE_WORDS[run.cause] ?? "a run";
  const ended = run.final === true ? workEndedWord(run) : WORK_OUTCOME_WORDS.open;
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
/** A question record's id (`question-record.mjs`): 64 hex. */
const QUESTION_ID_RE = /^[a-f0-9]{64}$/;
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
      ...creditPart(run),
      endedAt: int(run?.endedAt),
      ...(int(run?.startedAt) === null ? {} : { startedAt: int(run.startedAt) }), ...(int(run?.workedMs) === null ? {} : { workedMs: int(run.workedMs) }), ...(int(run?.pausedMs) === null ? {} : { pausedMs: int(run.pausedMs) }),
      ...(typeof run?.provider === "string" && typeof run?.model === "string" && splitModelEntry(`${run.provider}/${run.model}`) !== null
        ? { provider: run.provider, model: run.model, ...(run.notional === true ? { notional: true } : {}) }
        : {}),
      // Issue #1843: who worked on it where that was not pi, and what it took of its own plan.
      ...(recordedAgent(run?.agent) === null ? {} : { agent: run.agent, ...(int(run.agentMs) === null ? {} : { agentMs: int(run.agentMs) }), ...(sumPlanUsed([run.planUsed]) ? { planUsed: sumPlanUsed([run.planUsed]) } : {}) }),
    })),
    spentMicros: int(r.spentMicros),
    ...creditPart(r),
    spentEarlierMicros: int(r.spentEarlierMicros),
    pr,
    prs: (Array.isArray(r.prs) ? r.prs : []).filter(Number.isSafeInteger).slice(0, 10),
    checks,
    review: word(r.review, ["approved", "changes-requested", "none", "unknown"]),
    mergeable: word(r.mergeable, ["clean", "conflict", "unknown"]),
    measured: r.measured !== false,
    gate,
    // Issue #1310: a review's verdicts, as their words and how many findings, never a key or a line.
    verdicts: workVerdicts(r.verdicts),
    followUps: followUpsSaid(r.followUps),
    // Issue #1568: the rounds it had, what each went back for in numbers and what it cost.
    rounds: roundsSaid(r.rounds),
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
  // The snapshot's lanes block (`/api/state`, a page that reads the lanes) under the same key.
  if ("lanes" in got) return agentWorkLanes(got);
  if (got.unread) return { unread: true };
  if (got.newer) return { newer: true };
  const stands = got.stands === undefined ? {} : { stands: standsForAgent(got.stands) };
  if (got.none) return WORK_ITEM_RE.test(got.item ?? "") ? { none: true, item: got.item, ...stands } : { none: true };
  const record = agentWorkRecord(got.record);
  return record === null ? undefined : { record, ...stands, ...(RUN_ID_RE.test(got.runId ?? "") ? { runId: got.runId } : {}) };
}

/** Where a task pi-dispatch keeps itself stands (issue #1358), in a sentence that names nothing of the person's, of pi's or of the folder. */
export const STANDS_WORDS = Object.freeze({
  asked: "It waits for the machine that has its folder.", queued: "Its run is in line or at work.", change: "What its run changed waits for a person to apply it to the folder or to drop it.",
  question: "Its run asked something, and a person answers it or withdraws it before anything goes on.",
  unchanged: "Its run ended and changed nothing. A person says what to do next.", stopped: "Its run did not start or did not finish. A person says what to do next.", closed: "It is done: a person applied its change or dropped it.",
});
/** What is said of one whose files a person had put back after its Apply. */
const PUT_BACK_WORDS = "It is done: a person applied its change, and then had their files put back as they were before it.";
/** The same facts rebuilt for an agent, closed words, numbers and times, or null. */
function standsForAgent(f) {
  if (f === null || typeof f !== "object" || !Object.hasOwn(STANDS_WORDS, f.state)) return null;
  return {
    state: f.state, since: int(f.since), at: int(f.at), run: int(f.n), why: WORD_RE.test(f.why ?? "") ? f.why : null,
    change: f.change === null || typeof f.change !== "object" ? null : { state: word(f.change.state, ["waiting", "asked", "applying", "applied", "dropped"]), blocked: f.change.blocked === true, partial: f.change.partial === true },
    closed: f.closed === null || typeof f.closed !== "object" ? null : { how: word(f.closed.how, ["applied", "dropped"]), at: int(f.closed.at) },
    ...(f.back !== null && typeof f.back === "object" && { back: { files: int(f.back.files), at: int(f.back.at) } }),
  };
}

/**
 * The record for an agent or the fleet chat (`dispatch_work`): rebuilt (`agentWorkRecord`), with the panel's words
 * beside its closed ones, so a model reads the same sentence a person does. It rebuilds its own answer, so the pi
 * extension hands it over as it is, as its other typed readers are.
 */
export function workForAgent(got) {
  if (got === null) return { work: null, why: "not on an item" };
  if (got.unread) return { work: null, unread: true };
  if (got.stands || LOCAL_ITEM_RE.test(got.item ?? got.record?.item ?? "")) {
    const stands = standsForAgent(got.stands);
    const record = got.none || got.newer ? null : agentWorkRecord(got.record);
    return { work: record, ...(got.newer && { newer: true }), ...(record === null && stands === null && { none: true }), stands, says: { stands: stands === null ? null : stands.back ? PUT_BACK_WORDS : STANDS_WORDS[stands.state] } };
  }
  if (got.newer) return { work: null, newer: true };
  if (got.none) return { work: null, item: got.item, none: true };
  const r = agentWorkRecord(got.record);
  if (r === null) return { work: null, unread: true };
  const open = r.pr?.state === "open";
  return { work: r, says: { pullRequest: workPullRequestText(r.pr), checks: open ? workChecksText(r.checks)?.text ?? null : null, review: r.pr ? workReviewText(r) : null, merges: workMergeText(r), look: workLookState(r) } };
}

// ---- lanes (issue #1309 part 2) ---------------------------------------------------------------------------------------

/** A lane's spend: the sum of its items' settled spend where any is known, null where none is (never a made-up $0). */
const laneSpent = (entries) => {
  const known = entries.map((e) => e.facts?.spentMicros).filter((v) => Number.isSafeInteger(v) && v >= 0);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
};
/** How many references a lane shows, oldest first, and how many Working and Needs you items the read carries. */
export const WORK_LANE_REFS = 3;
export const WORK_LANE_ITEMS_MAX = 40;
/** The most items a read places: the ones the looks follow (the worker's own bound, 500) and those running or waiting beside them. */
export const WORK_LANES_ITEMS_READ = 800;
const DUE_KINDS = Object.freeze(["github", "gitlab", "forgejo", "azure"]);

/** `github:acme/web#12` as the run target the fleet's rows carry (`acme/web#12`) and its forge. */
function targetOfItem(item) {
  const at = item.indexOf(":");
  return { kind: item.slice(0, at), target: item.slice(at + 1) };
}

/**
 * The lanes of work in flight: every item the looks follow (the worker's due sets), every item running now, every item
 * a job waits on and every item a question or an approval waits on, each in its lane (`laneOf`, the worker's one rule),
 * from its lane facts and what the fleet's own rows say runs, waits and asks. `{ read, lanes, items, projects, byItem,
 * cards }`: `read` is `whole`, `partial` (a part was not read: the waiting jobs, or a lane fact), or `unreadable`;
 * `lanes` each lane's `{ count, refs, oldestSince }`, its references oldest first; `items` the Working and Needs you
 * items with their facts, for Home's "pi is working on"; `cards` each lane's items whole, for the Tasks board alone
 * (issue #1357). References, numbers, closed words and times: no title, no check name, whoever reads it.
 *
 * `active` and `parked` are the snapshot's rows, `activeUnread` and `parkedUnread` whether either was not read whole;
 * `pending(targets)` answers the jobs queued on targets (the snapshot's `readPendingOnTargets`, `{ byKey, complete }`),
 * or is null when the queues were not read. A merge review's job is a local one, whose row names no item: it is in no
 * lane of its own, and its item stays where its pull request puts it.
 *
 * `folder` is the tasks pi-dispatch keeps itself (issue #1358, folder-tasks.mjs `rows`), null where they were not read, which leaves the
 * lanes partial.
 *
 * `waiting` is the snapshot's waiting jobs (`readWaiting`), each naming its item where it has one: a first run still in
 * line has no record, so no look follows its item and only its own job says it is there. It also says since when a job
 * waits, which the scan of the queues does not. One not read whole leaves the lanes partial; left out (a caller that has
 * none), the read is judged without it.
 *
 * `questions` (issue #1461) is the open questions of automations that are always on that name an item on a forge
 * (read-model.mjs `residentAsksOf`, `[{ id, item, since, project }]`): each asks on its item as a park does, so the item is in
 * Needs you with or without a work record, once however many ask on it, and its card names them by id (`questions`) beside
 * the runs. An item with no record is drawn from them alone: its reference, the project its repository is in, since when it
 * waits. Nothing of a question but its id reaches the card: its words stay its page's.
 */
export async function readWorkLanes({ redis, active = [], parked = [], pending = null, waiting = undefined, folder = undefined, questions = [], now = Date.now(), prefix, activeUnread = false, parkedUnread = false } = {}) {
  try {
    const keyOpts = prefix === undefined ? [] : [prefix];
    const members = await Promise.all(DUE_KINDS.map((kind) => redis.zrange(workDueKey(kind, ...keyOpts), 0, -1)));
    const items = new Set(members.flat().map(parseWorkDueMember).filter((m) => m !== null).map((m) => m.item));
    // What runs and what asks, by the item each row names. A job's own pull request joined to its issue (`work:pr:`)
    // counts for its issue, so the issue and its pull request are one card, as they are one record.
    const activeRows = (Array.isArray(active) ? active : []).map((row) => ({ row, item: workItemOfRun(row) })).filter((r) => r.item !== null);
    // A park whose answer is being worked (`answering`, the job that took it) asks nobody: that job runs or waits.
    const parkedRows = (Array.isArray(parked) ? parked : []).filter((row) => row && row.answered !== true && typeof row.answering !== "string").map((row) => ({ row, item: workItemOfRun(row) })).filter((r) => r.item !== null);
    const waitingRows = (Array.isArray(waiting?.rows) ? waiting.rows : []).filter((row) => row && typeof row.item === "string" && WORK_ITEM_RE.test(row.item) && RUN_ID_RE.test(row.jobId ?? "")).map((row) => ({ row, item: row.item }));
    // Issue #1470: a request that waits on its record may be answered after its item's window (45 days is an order's everyday
    // length), by a job whose row names no item, on an item no look follows any more. The request it answers names it, so its task is
    // in line and on the board.
    const placed = new Set([...activeRows, ...waitingRows].map(({ row }) => row.jobId));
    for (const row of Array.isArray(parked) ? parked : []) {
      const item = row && row.answered !== true && (row.question?.mode === "fresh" || isTodo(row.question)) && typeof row.answering === "string" && RUN_ID_RE.test(row.answering) && !placed.has(row.answering) ? workItemOfRun(row) : null;
      if (item !== null) waitingRows.push({ row: { ...((Array.isArray(waiting?.rows) ? waiting.rows : []).find((w) => w?.jobId === row.answering) ?? { jobId: row.answering }), project: row.project ?? null }, item });
    }
    const askedRows = (Array.isArray(questions) ? questions : []).filter((q) => q && QUESTION_ID_RE.test(q.id ?? "") && typeof q.item === "string" && WORK_FORGE_ITEM_RE.test(q.item)).map((q) => ({ row: q, item: q.item }));
    const rowItems = [...new Set([...activeRows, ...parkedRows, ...waitingRows, ...askedRows].map((r) => r.item))];
    const aliases = rowItems.length > 0 ? await redis.mget(...rowItems.map((item) => workAliasKey(item, ...keyOpts))) : [];
    const joined = new Map(rowItems.map((item, i) => [item, typeof aliases[i] === "string" && WORK_ITEM_RE.test(aliases[i]) ? aliases[i] : item]));
    const live = new Map();
    const liveOf = (item) => (live.has(item) ? live.get(item) : (live.set(item, { jobs: [], waits: [], asked: [], holds: [], questions: [], project: null }), live.get(item)));
    for (const { row, item: own } of activeRows) {
      const item = joined.get(own);
      items.add(item);
      const l = liveOf(item);
      l.running = true;
      l.jobs.push(row);
      l.project ??= row.project ?? null;
      if (Number.isSafeInteger(row.startedAt) && (l.runningSince === undefined || row.startedAt < l.runningSince)) l.runningSince = row.startedAt;
    }
    // What asks puts its item there too: a question can wait longer than the looks follow an item that does not move.
    for (const { row, item: own } of parkedRows) {
      const item = joined.get(own);
      items.add(item);
      const l = liveOf(item);
      // Issue #1470: a To do a person holds until a day asks nobody before it. Its task waits for that day, the first of them
      // where it has more, judged against this read's own clock: nothing is written when the day comes.
      const hold = todoHeld(row.question, now);
      if (hold !== null) {
        l.held = true;
        l.holds.push({ jobId: row.jobId, kind: hold.kind, until: hold.until });
        l.project ??= row.project ?? null;
        if (l.heldUntil === undefined || hold.until < l.heldUntil) l.heldUntil = hold.until;
        if (Number.isSafeInteger(hold.at) && (l.heldSince === undefined || hold.at < l.heldSince)) l.heldSince = hold.at;
        continue;
      }
      l.asks = true;
      l.asked.push(row);
      l.project ??= row.project ?? null;
      // Since its question opened (issue #1461), however often a run asked it again since; an approval since its run parked.
      const since = waitingSinceOf(row);
      if (Number.isSafeInteger(since) && (l.askedSince === undefined || since < l.askedSince)) l.askedSince = since;
    }
    // Issue #1461: and an always-on automation's question that names an item, which is one task however many ask on it.
    for (const { row, item: own } of askedRows) {
      const item = joined.get(own);
      items.add(item);
      const l = liveOf(item);
      l.asks = true;
      if (!l.questions.some((q) => q.id === row.id)) l.questions.push(row);
      l.project ??= typeof row.project === "string" && row.project !== "" ? row.project : null;
      if (Number.isSafeInteger(row.since) && (l.askedSince === undefined || row.since < l.askedSince)) l.askedSince = row.since;
    }
    // A job in line puts its item there, known or not. An item another job of which runs is in Working all the same
    // (`laneOf` asks that first), and its card says what runs, not what waits behind it.
    for (const { row, item: own } of waitingRows) {
      const item = joined.get(own);
      items.add(item);
      const l = liveOf(item);
      l.queued = true;
      l.waits.push(row);
      l.project ??= row.project ?? null;
      if (Number.isSafeInteger(row.queuedAt) && (l.queuedSince === undefined || row.queuedAt < l.queuedSince)) l.queuedSince = row.queuedAt;
    }
    // Issue #1358: a task pi-dispatch keeps itself is on the board from its first second, and its own record says where it stands:
    // no look follows it, and no pull request is there to look at.
    const own = new Map((folder ?? []).filter((row) => row?.task).map(({ item, task }) => [item, { project: task.project, folder: folderTaskFacts(task) }]));
    for (const [item, { project }] of own) {
      items.add(item);
      liveOf(item).project ??= project;
    }
    const list = [...items].slice(0, WORK_LANES_ITEMS_READ);
    const waitingShort = waiting !== undefined && (waiting === null || waiting.unreachable === true || waiting.truncated === true || waiting.queuesShort === true);
    let complete = items.size <= WORK_LANES_ITEMS_READ && activeUnread !== true && parkedUnread !== true && !waitingShort && folder !== null;
    const raw = list.length > 0 ? await redis.mget(...list.map((item) => workFactsKey(item, ...keyOpts))) : [];
    const facts = new Map();
    list.forEach((item, i) => {
      if (raw[i] === null || raw[i] === undefined) return;
      try {
        const f = JSON.parse(raw[i]);
        if (f !== null && typeof f === "object" && f.item === item && (f.v ?? 0) <= 1) facts.set(item, f);
        else complete = false;
      } catch {
        complete = false;
      }
    });
    // In line: the jobs queued on the items that do not run, from the queues themselves, on the item and on its own
    // pull request (a review trigger's job waits on the pull request).
    if (pending !== null) {
      const scan = [];
      for (const item of list) {
        if (live.get(item)?.running === true || live.get(item)?.queued === true || LOCAL_ITEM_RE.test(item)) continue;
        const own = targetOfItem(item);
        scan.push({ ...own, item });
        const pr = facts.get(item)?.pr;
        if (pr?.ours === true && Number.isSafeInteger(pr.number) && facts.get(item)?.type !== "pull_request") scan.push({ kind: own.kind, target: `${own.target.replace(/[#!][0-9]+$/, "")}${own.kind === "gitlab" || own.kind === "azure" ? "!" : "#"}${pr.number}`, item });
      }
      const got = scan.length > 0 ? await pending(scan.map(({ kind, target }) => ({ kind, target }))) : { byKey: new Map(), complete: true };
      if (got?.complete !== true) complete = false;
      // The job it found by its data, which its own row (the waiting jobs', by id) says more of: since when, and why. A
      // follow-up's is always found here, since its row names no item.
      const rows = new Map((Array.isArray(waiting?.rows) ? waiting.rows : []).map((row) => [row?.jobId, row]));
      for (const { kind, target, item } of scan) {
        const id = got?.byKey?.get?.(`${kind}\u0000${target}`);
        if (id === undefined) continue;
        const l = liveOf(item);
        l.queued = true;
        const row = rows.get(id) ?? { jobId: id };
        if (typeof id !== "string") continue;
        l.waits.push(row);
        if (Number.isSafeInteger(row.queuedAt) && (l.queuedSince === undefined || row.queuedAt < l.queuedSince)) l.queuedSince = row.queuedAt;
      }
    } else complete = false;
    for (const [item, { project, folder: stands }] of own) facts.set(item, { item, project, ...facts.get(item), folder: stands });
    const lanes = Object.fromEntries(WORK_LANES.map((lane) => [lane, []]));
    for (const item of list) {
      const placed = laneOf(facts.get(item) ?? null, live.get(item) ?? {}, now);
      if (placed !== null) lanes[placed.lane].push({ item, since: placed.since, facts: facts.get(item) ?? null, live: live.get(item) ?? null });
    }
    const byAge = (a, b) => (a.since ?? Infinity) - (b.since ?? Infinity);
    for (const lane of WORK_LANES) lanes[lane].sort(byAge);
    const workItems = [...lanes.you.map((e) => ({ ...e, lane: "you" })), ...lanes.work.map((e) => ({ ...e, lane: "work" }))].slice(0, WORK_LANE_ITEMS_MAX).map(({ item, since, facts: f, lane }) => ({
      item, lane, since,
      pr: f?.pr ? { number: f.pr.number, state: f.pr.state, draft: f.pr.draft } : null,
      checks: f?.checks ?? null, review: f?.review ?? null, mergeable: f?.mergeable ?? null, spentMicros: f?.spentMicros ?? null, ...creditPart(f), runs: f?.runs ?? null,
    }));
    return {
      read: complete ? "whole" : "partial",
      lanes: Object.fromEntries(WORK_LANES.map((lane) => [lane, { count: lanes[lane].length, refs: lanes[lane].slice(0, WORK_LANE_REFS).map(({ item, since }) => ({ item, since })), oldestSince: lanes[lane][0]?.since ?? null, spentMicros: laneSpent(lanes[lane]) }])),
      items: workItems,
      // Issue #1356: how many projects the laned items are in (Home's "in 5 projects"), and each laned item's lane, so a
      // page that lists items another way (Coming up's Now) says each one's state by this one rule.
      projects: new Set(WORK_LANES.flatMap((lane) => lanes[lane].map((e) => e.facts?.project ?? e.live?.project)).filter((p) => typeof p === "string" && p !== "")).size,
      byItem: Object.fromEntries(WORK_LANES.flatMap((lane) => lanes[lane].map((e) => [e.item, lane]))),
      cards: Object.fromEntries(WORK_LANES.map((lane) => [lane, lanes[lane].map((e) => workCardOf(lane, e))])),
    };
  } catch {
    return { read: "unreadable", lanes: null, items: [] };
  }
}

/** The oldest first, by the instant each row gives; one that gives none last. */
const oldestFirst = (rows, at) => [...rows].sort((a, b) => (at(a) ?? Infinity) - (at(b) ?? Infinity));

/**
 * One item as a card on the board (issue #1357): its facts with the runs that hold it there, by their ids, so a page finds
 * each in the snapshot it was drawn from (a running job's progress, a waiting job's reason, a request's words) rather than
 * in this read, which is kept 15 seconds. `jobs` runs now, `waits` waits, `asks` asked a person, each the oldest first;
 * `questions` the questions of automations that are always on that ask on it (issue #1461), by their record's id; `holds` the
 * To dos a person holds until a day (issue #1470), `{ jobId, kind, until }`, the first day first.
 */
function workCardOf(lane, { item, since, facts: f, live }) {
  const ids = (rows, at) => oldestFirst(rows ?? [], at).map((row) => row.jobId).filter((id) => typeof id === "string" && RUN_ID_RE.test(id)).slice(0, 10);
  return {
    item, lane, since,
    project: f?.project ?? live?.project ?? null,
    type: f?.type ?? null,
    pr: f?.pr ?? null,
    checks: f?.checks ?? null,
    review: f?.review ?? null,
    mergeable: f?.mergeable ?? null,
    measured: f?.measured !== false,
    gate: f?.gate ?? null,
    followUp: f?.followUp ?? null,
    // Issue #1310: the newest review's word and how many it found.
    verdict: f?.verdict ?? null,
    itemState: f?.itemState ?? null,
    closedAt: f?.closedAt ?? null,
    spentMicros: f?.spentMicros ?? null,
    ...creditPart(f),
    runs: f?.runs ?? null,
    lastRunAt: f?.lastRunAt ?? null,
    last: f?.last ?? null,
    jobs: ids(live?.jobs, (r) => r.startedAt),
    // Issue #1514: when its running jobs were asked for, which the board compares with the item's close (`runAskedOf`).
    runAsked: runAskedOf(live?.jobs),
    waits: ids(live?.waits, (r) => r.queuedAt),
    asks: ids(live?.asked, waitingSinceOf),
    holds: oldestFirst(live?.holds ?? [], (h) => h.until).filter((h) => typeof h.jobId === "string" && RUN_ID_RE.test(h.jobId)).slice(0, 10),
    // Issue #1461: the questions of automations that are always on that ask on it, by id, the oldest first.
    questions: oldestFirst(live?.questions ?? [], (q) => q.since).map((q) => q.id).filter((id) => QUESTION_ID_RE.test(id ?? "")).slice(0, 10),
    // Issue #1358: where a task pi-dispatch keeps itself stands, in closed words, numbers and times.
    folder: f?.folder ?? null,
  };
}

/**
 * Issue #1514: when a task's running jobs were asked for, `{ at, resumed, forClose }`, or null when none runs. `at` is the
 * earliest ask time of those a close did not start (a retry's first queue time, a recovery's base run's), null when one of
 * them has none; `resumed` that one goes on with work asked for before whatever its time says (the continuation of a run
 * answered in the console, a recovery with no base run's time: the read model's `answer` and `started`); `forClose` that a
 * close trigger started every one. Never the attempt's start: `startedAt` is BullMQ's `processedOn`, which every retry
 * moves past a close that happened mid-run.
 */
export function runAskedOf(rows) {
  const list = Array.isArray(rows) ? rows.filter((r) => r !== null && typeof r === "object") : [];
  if (list.length === 0) return null;
  const asked = list.filter((r) => r.closeExempt !== "close");
  const times = asked.map((r) => r.askedAt);
  return {
    at: asked.length > 0 && times.every((t) => Number.isSafeInteger(t)) ? Math.min(...times) : null,
    resumed: list.some((r) => r.closeExempt === "started" || r.closeExempt === "answer"),
    forClose: asked.length === 0,
  };
}

/** A card's `runAsked`, rebuilt field by field for a copy. */
const runAskedCopy = (a) => (a === null || typeof a !== "object" ? null : { at: int(a.at), resumed: a.resumed === true, forClose: a.forClose === true });

/** Whether a card's work is a person's: its pull request is one pi-dispatch did not open. Anything else is pi's. */
export const workIsPeoples = (card) => card?.pr?.ours === false;

/** A card for an agent's copy of the board, rebuilt field by field as a record is (`agentWorkRecord`), its run ids checked. */
function agentWorkCard(card, lane) {
  if (card === null || typeof card !== "object" || !WORK_ITEM_RE.test(card.item ?? "")) return null;
  const r = agentWorkRecord({ ...card, checks: card.checks ?? null, pr: card.pr ?? null, gate: card.gate ?? null, followUps: card.followUp ?? null, runs: card.last ? [card.last] : [] });
  const followUp = r.followUps === null || r.followUps.word === null ? null : { word: r.followUps.word, why: r.followUps.why, cause: r.followUps.cause, try: r.followUps.try, of: r.followUps.of, ...followUpExtras(r.followUps) };
  const ids = (list) => (Array.isArray(list) ? list : []).filter((id) => RUN_ID_RE.test(id ?? "")).slice(0, 10);
  // Issue #1461: the always-on automations' questions on it by id alone, as an agent reads every question.
  const questions = (Array.isArray(card.questions) ? card.questions : []).filter((id) => QUESTION_ID_RE.test(id ?? "")).slice(0, 10);
  return { item: r.item, lane, since: int(card.since), project: r.project, type: r.type, pr: r.pr, checks: r.checks, review: r.review, mergeable: r.mergeable, measured: r.measured, gate: r.gate, followUp, itemState: r.itemState, closedAt: r.closedAt, spentMicros: r.spentMicros, ...creditPart(r), runs: int(card.runs), last: r.runs[0] ?? null, jobs: ids(card.jobs), runAsked: runAskedCopy(card.runAsked), waits: ids(card.waits), asks: ids(card.asks), holds: (Array.isArray(card.holds) ? card.holds : []).filter((h) => RUN_ID_RE.test(h?.jobId ?? "") && TODO_HOLD_KINDS.includes(h.kind) && int(h.until) !== null).slice(0, 10).map(({ jobId, kind, until }) => ({ jobId, kind, until })), questions };
}

/** The lanes block for an agent or `/api/state`'s agent copy: references, lane words, numbers and times, rebuilt. */
export function agentWorkLanes(block) {
  if (block === null || typeof block !== "object") return undefined;
  const read = ["whole", "partial", "unreadable"].includes(block.read) ? block.read : "unreadable";
  if (block.lanes === null || typeof block.lanes !== "object") return { read, lanes: null, items: [] };
  const lanes = Object.fromEntries(WORK_LANES.map((lane) => {
    const l = block.lanes[lane] ?? {};
    return [lane, { count: Number.isSafeInteger(l.count) ? l.count : 0, refs: (Array.isArray(l.refs) ? l.refs : []).filter((r) => WORK_ITEM_RE.test(r?.item ?? "")).slice(0, WORK_LANE_REFS).map((r) => ({ item: r.item, since: Number.isSafeInteger(r.since) ? r.since : null })), oldestSince: Number.isSafeInteger(l.oldestSince) ? l.oldestSince : null, spentMicros: Number.isSafeInteger(l.spentMicros) && l.spentMicros >= 0 ? l.spentMicros : null }];
  }));
  const items = (Array.isArray(block.items) ? block.items : []).filter((i) => WORK_ITEM_RE.test(i?.item ?? "")).slice(0, WORK_LANE_ITEMS_MAX).map((i) => {
    const r = agentWorkRecord({ item: i.item, pr: i.pr, checks: i.checks, review: i.review, mergeable: i.mergeable, runs: [], spentMicros: i.spentMicros, creditMicros: i.creditMicros });
    return { item: i.item, lane: ["you", "work"].includes(i.lane) ? i.lane : null, since: Number.isSafeInteger(i.since) ? i.since : null, pr: r.pr, checks: r.checks, review: r.review, mergeable: r.mergeable, spentMicros: r.spentMicros, ...creditPart(r), runs: Number.isSafeInteger(i.runs) ? i.runs : null };
  });
  const projects = Number.isSafeInteger(block.projects) && block.projects >= 0 ? block.projects : null;
  const byItem = block.byItem !== null && typeof block.byItem === "object" ? Object.fromEntries(Object.entries(block.byItem).filter(([item, lane]) => WORK_ITEM_RE.test(item) && WORK_LANES.includes(lane)).slice(0, WORK_LANES_ITEMS_READ)) : {};
  // The board's cards only where the block carries them: the Tasks page's own read (issue #1357), never `/api/state`'s.
  const cards = block.cards !== null && typeof block.cards === "object" ? Object.fromEntries(WORK_LANES.map((lane) => [lane, (Array.isArray(block.cards[lane]) ? block.cards[lane] : []).slice(0, WORK_LANES_ITEMS_READ).map((card) => agentWorkCard(card, lane)).filter((card) => card !== null)])) : null;
  return { read, lanes, items, projects, byItem, ...(cards === null ? {} : { cards }) };
}

/** The reasons a run ends with when it stopped to ask a person. */
const ASKED = new Set(["awaiting-input", "awaiting-approval"]);
/**
 * How long pi worked on a task and how long the task waited for a person, in milliseconds (issue #1706), from its kept runs: the time each
 * run worked (`workedMs`, none on a run kept before it was, and without what it waited in its own sandbox, `pausedMs`), and from the end of each that asked to the start of the next. `started` is the
 * start of the run at work now and `asked` when each request that is still open was first asked (`waitingSinceOf`), which has all the time since in it. What is not known is left out, so each is "at least":
 * a question that starts its flow over once it is answered (`awaitInput` without `resume`) leaves no word of its wait on its run.
 */
export function workedAndWaited(record, { now, started = null, asked = [] }) {
  const runs = [...(Array.isArray(record?.runs) ? record.runs : [])].sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0));
  const open = asked.filter(Number.isSafeInteger);
  const working = Number.isSafeInteger(started) && now > started ? now - started : 0;
  const workedMs = runs.reduce((sum, r) => sum + (Number.isSafeInteger(r.workedMs) ? r.workedMs : 0), working);
  // What is still open was waited for since it was first asked, in its sandbox and after it closed, so of the runs only what came before counts.
  const first = Math.min(...open);
  let waitedMs = open.length === 0 ? 0 : Math.max(0, now - first);
  runs.forEach((r, i) => {
    // A run that waited in its own sandbox asked and went on as the same run.
    if (Number.isSafeInteger(r.pausedMs)) waitedMs += Math.max(0, r.pausedMs - (Number.isSafeInteger(r.endedAt) ? Math.max(0, r.endedAt - first) : 0));
    if (!ASKED.has(r.reason) || !Number.isSafeInteger(r.endedAt)) return;
    const next = runs[i + 1] === undefined ? (open.length === 0 ? started : null) : runs[i + 1].startedAt ?? null;
    if (Number.isSafeInteger(next)) waitedMs += Math.max(0, Math.min(next, first) - r.endedAt);
  });
  return { workedMs, waitedMs };
}
