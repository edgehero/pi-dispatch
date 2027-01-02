/**
 * `GET /api/run` (issue #647, INT-CONSOLE-STATE-API): one run, looked up by its id or by its issue, pull request or merge
 * request URL, with the chat it can have now (`chatModeOf`, the one rule `pi-dispatch chat`, this route and the run
 * page's Chat panel share). The terminal chat asks it which mode to open, and polls it every few seconds for the live
 * view's status line.
 *
 * NO TEXT, SO EVERY ROLE (REQ-CONSOLE-SECURITY clause l). The answer is built field by field from closed vocabularies,
 * charset-checked ids, integers and booleans: never a record's free text (`why`, a failure reason), never a Job's
 * `.data`, never a transcript entry, never a session key (the key names a directory of UNREDACTED transcript, and a
 * host-local fork re-derives it on its own host, `sessionKeyOfRecord`). A viewer gets the same shape as an operator,
 * which is why the route is a viewer's, with one name taken out: `run.mainCredential`'s `variable` (issue #998), a
 * declared secret's name, since a viewer's run page shows no secret name and this route names no other. `says` is one
 * of `chatModeOf`'s fixed sentences.
 *
 * `?url=` RESOLVES THROUGH `forgeTargetOf`, the inverse of the link the console draws (`forgeLinkOf`), then through the
 * run history: the newest run on that target is the run. An Azure work item's URL names no repository, so its target is
 * whichever runs' records say; several repositories is a 409 with the candidates, never a guess. "The same target" is
 * `targetKeyOf`'s: a repository path compared case-insensitively and a number without leading zeros, as the forges
 * look them up. A running job has no
 * record until it ends, so a URL whose only run is still running is a 404 that says to give the run's id.
 *
 * EVERY READ IS THE FLEET READER'S, injected (`pageDeps.fleet`), and none of them throws; a queue that cannot be read is
 * a 503 with a fixed sentence (the mode would otherwise be judged on half the facts, and a wrong mode is worse than
 * none).
 */
import { recordedMissingHelpers } from "@edgehero/pi-dispatch/optional-helpers";
import { WATCH_ID_RE as WATCH_RULE_ID_RE } from "@edgehero/pi-dispatch/watch-contract";
import { MODEL_WHY, providerFailureOf } from "@edgehero/pi-dispatch/model-failover-protocol";
import { LIVE_OUTCOMES } from "@edgehero/pi-dispatch/live-transcript";
import { FORGE_KINDS, RUN_KINDS, isForgeKind } from "@edgehero/pi-dispatch/forges";
import { SKILL_NAME_RE } from "@edgehero/pi-dispatch/flow-gate";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { SESSION_NOT_SAVED } from "@edgehero/pi-dispatch/record-reason";
import { countedCredentials, recordedCredentials } from "@edgehero/pi-dispatch/job-credentials-record";
import { FORGE_TOKEN_ENDS } from "@edgehero/pi-dispatch/forge-token-end";
import { relayOfRecord } from "@edgehero/pi-dispatch/model-relay-record";
import { modelRolesTelemetryOf, roleChoiceOf, approvalRecordOf, questionRecordOf, recordedEgressProxy, recordedLogins, recordedMainCredential, recordedProgress } from "@edgehero/pi-dispatch/run-history";
import { QUESTION_TODO_CUE, QUESTION_TODO_OPTIONS } from "@edgehero/pi-dispatch/question-contract";
import { questionStateForRun } from "@edgehero/pi-dispatch/question-record";
import { todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { chatModeOf, pendingFactsOf, runStateOf } from "@edgehero/pi-dispatch/chat-mode";
import { repoOfTarget } from "../costs.mjs";
import { activeProgressOf, FAILED_READ_KEEP_MS, FORGE_URL_MAX, forgeLinkOf, forgeTargetOf, isProgressSnapshot, PENDING_STATES, pendingScanFor, recordRecovery, RUN_RECORD_UNREAD, RUNS_PAGE_EXAMINE_MAX, runAbsent, runPlaces, runPlacesText, targetKeyOf } from "../read-model.mjs";
import { recordReason } from "../words.mjs";
import { loadedOf, outcomeNote } from "../loaded-words.mjs";
import { coreRecordOf, fromNewerRelease, NEWER_RECORD_SENTENCE } from "../newer-release.mjs";
import { agentReadProjection } from "../agent-read.mjs";
import { outcomeFactOf } from "../outcome-view.mjs";
import { RUN_MODEL_RE, RUN_PROVIDER_RE } from "../run-filter.mjs";
import { RUN_ID_RE } from "./panels.mjs";
import { mirrorUnread } from "../mirror-words.mjs";

/** The document's version: a client checks it before it reads a field, and a breaking change bumps it. */
export const RUN_API_VERSION = 1;

/**
 * How many runs on one target the URL lookup and the newer-run search take: one runs page, newest first, counted AFTER
 * the exact-target match (`targetKeyOf`), over at most `RUNS_PAGE_EXAMINE_MAX` records of the kind.
 */
export const TARGET_RUNS_MAX = 100;

/** How long the run page's live loop reuses a parked record's newer-run search (a runs-page read), per run id. */
export const NEWER_CACHE_MS = 30_000;

/**
 * How long the run page's live loop reuses a park's pending-answer scan (`fleet.pendingAnswer`, a queue listing) and its
 * planner check (`fleet.parkedAnswerCheck`, a job read and the triggers file), per run id (review round 2: both ran on
 * every 2 s tick). The parked inbox's own refresh of the same scan (the snapshot's DOLLAR_RECORDS_TTL_MS), so the two
 * screens see a newly queued answer within one window; the planner reads both afresh before anything is queued. An
 * answer that could not be read, and a planner's refusal, are kept `FAILED_READ_KEEP_MS` alone (issue #1073).
 */
export const PARK_CHECK_CACHE_MS = 15_000;

/** The most candidates a 409 lists. */
export const CANDIDATES_MAX = 10;

/**
 * What `/api/run` answers, 503, for a run some place shows (its record, a transcript, a progress snapshot) whose queue
 * state could not be read: a fixed sentence, never the error's text, and no cause it cannot know. A run no place shows
 * is answered by `runPlaces`' rule instead (`runNotTold`, the queues among the places it names).
 */
export const RUN_UNREADABLE = "the queue could not be read, so this run's chat cannot be judged; try again";

const NOT_FOUND = "no run with that id is in this host's history, the fleet's run mirror or the queue";

/**
 * What `/api/run` answers, 503, for an id no place shows a run for while one could not be read (`runPlaces`' `unread`,
 * its record, every queue, the live transcript or its progress, named in `RUN_PLACES`' words): not "no run", which is a
 * claim that every place was read. It names the places and no cause: one is a file on this host, the others Valkey's.
 */
export function runNotTold(unread) {
  return `whether a run with that id exists could not be told: this console could not read ${runPlacesText(unread)}; try again`;
}

// Each record field's shape: the worker's own where it exports one, the runs filter's otherwise (run-filter.mjs). The
// reason is the one every surface shows (words.mjs `recordReason`: a token, else null).
const OUTCOME_RE = /^[a-z][a-z-]{0,31}$/;
const TRIGGER_TYPE_RE = /^[a-z][a-z_]{0,39}$/;
const BACKEND_RE = /^[a-z][a-z-]{0,31}$/;
// A run target as the worker writes one: a repository path (GitLab subgroups, an Azure project with inner spaces) and
// `#`/`!` with a number, or `local:<basename>` for a local run.
const TARGET_RE = /^[A-Za-z0-9._:/#! -]{1,300}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

const str = (v, re) => (typeof v === "string" && re.test(v) ? v : null);
const int = (v) => (Number.isSafeInteger(v) ? v : null);
const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
/** A record instant, re-serialized from the parsed millis so no byte of the source string rides along. */
const iso = (v) => {
  if (typeof v !== "string" || !ISO_RE.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const runAt = (r) => {
  const t = Date.parse(r?.endedAt ?? r?.startedAt ?? "");
  return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
};

/**
 * The record's fields `/api/run` may carry, each rebuilt by name against its shape (null when it fails): ids, closed
 * words, instants and integers. Never `why`, never a token count's neighbour that is text, never anything a forge payload
 * could fill with words.
 *
 * A record a NEWER pi-dispatch wrote (issue #761) is read as its stable core alone (`coreRecordOf`: id, attempt,
 * outcome, times, host, kind, project), so every other field is null, and it carries `newer: true` and the one sentence
 * that says so (`note`, `NEWER_RECORD_SENTENCE`). The shape is the same, so a client that reads a field finds null.
 */
export function safeRunOf(id, record) {
  return fromNewerRelease(record) ? { ...safeRunFields(id, coreRecordOf(record)), newer: true, note: NEWER_RECORD_SENTENCE } : safeRunFields(id, record);
}

/** `safeRunOf`'s field-by-field rebuild of one record. */
function safeRunFields(id, record) {
  const r = record ?? {};
  // Issue #800: what the run loaded, rebuilt, and the word its row reads. Names, versions, counts and states, for an
  // operator and a viewer alike. `agentReadProjection` takes the list out for an agent, so a model reads no extension's name, and hands on the word as `note`.
  const loaded = loadedOf(record);
  const note = outcomeNote(record);
  const watchTarget = r.kind === "watch" && typeof r.target === "string" && r.target.startsWith("watch:") && WATCH_RULE_ID_RE.test(r.target.slice(6));
  const target = r.kind === "watch" ? (watchTarget ? r.target : null) : str(r.target, TARGET_RE);
  const repo = target !== null && !watchTarget ? repoOfTarget(target) : null;
  const rec = record ? recordRecovery(record) : null;
  return {
    id,
    jobId: str(r.jobId, RUN_ID_RE),
    kind: RUN_KINDS.includes(r.kind) || watchTarget ? r.kind : null,
    repo: typeof repo === "string" && TARGET_RE.test(repo) ? repo : null,
    target,
    triggerType: str(r.triggerType, TRIGGER_TYPE_RE),
    triggerIndex: count(r.triggerIndex),
    flow: str(r.flow, SKILL_NAME_RE),
    outcome: str(r.outcome, OUTCOME_RE),
    reason: recordReason(r),
    ...(approvalRecordOf(r.approval) ? { approval: approvalRecordOf(r.approval) } : {}),
    startedAt: iso(r.startedAt),
    finishedAt: iso(r.endedAt),
    provider: str(r.provider, RUN_PROVIDER_RE),
    model: str(r.model, RUN_MODEL_RE),
    ...(typeof r.modelRole === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(r.modelRole) ? { modelRole: r.modelRole } : {}),
    ...(modelRolesTelemetryOf(r.modelRoles) ? { modelRoles: modelRolesTelemetryOf(r.modelRoles) } : {}),
    // Issue #1233: which candidate each role took, rebuilt.
    ...(roleChoiceOf(r.roleChoice) ? { roleChoice: roleChoiceOf(r.roleChoice) } : {}),
    ...(MODEL_WHY.includes(r.modelWhy) ? { modelWhy: r.modelWhy } : {}),
    ...(providerFailureOf(r.providerFailure) ? { providerFailure: providerFailureOf(r.providerFailure) } : {}),
    // Issue #998: where the main model's credential came from, the worker's closed word and, for a declared key, its
    // variable's name (never a value), rebuilt by the worker's own rule. A viewer's copy keeps the word alone (`getRun`),
    // and so does an agent's (`agentReadProjection`).
    // Issue #1311: what its container was handed, the relay's counts and how its forge token ended, each rebuilt by the worker's own rule.
    // The names in `credentials` are an operator's; everyone else gets how many (`getRun`, `agentReadProjection`).
    ...(recordedCredentials(r.credentials) ? { credentials: recordedCredentials(r.credentials) } : {}),
    ...(relayOfRecord(r.relay) ? { relay: relayOfRecord(r.relay) } : {}),
    ...(FORGE_TOKEN_ENDS.includes(r.forgeTokenEnd) ? { forgeTokenEnd: r.forgeTokenEnd } : {}),
    ...(recordedMainCredential(r.mainCredential) ? { mainCredential: recordedMainCredential(r.mainCredential) } : {}),
    // Issue #1147: what the running job's egress check did, a count and a closed word with its instant, rebuilt by the
    // worker's own rule, for every reader alike.
    ...(recordedEgressProxy(r.egressProxy) ? { egressProxy: recordedEgressProxy(r.egressProxy) } : {}),
    // Issue #1605: the logins it ran on, an id and who chose it each, rebuilt by the worker's own rule. An id is all any reader of this
    // route gets: a login's name is in no record.
    ...(recordedLogins(r.logins) ? { logins: recordedLogins(r.logins) } : {}),
    ...(recordedMissingHelpers(r.helpersMissing) ? { helpersMissing: recordedMissingHelpers(r.helpersMissing) } : {}),
    host: str(r.host, WORKER_NAME_RE),
    backend: str(r.backend, BACKEND_RE),
    project: str(r.project, PROJECT_ID_RE),
    attempt: count(r.attempt),
    exitCode: int(r.exitCode),
    turns: count(r.turns),
    // A whole number, or the word for a run that had no turn limit (issue #1456).
    maxTurns: isNoLimit(r.maxTurns) ? r.maxTurns : count(r.maxTurns),
    parentJobId: str(r.parentJobId, RUN_ID_RE),
    recoveryOf: rec?.recoveryOf ?? null,
    // Whether the run kept a session (its trigger armed run.resume), and whether this run resumed one: two booleans, so
    // a terminal can say "this run keeps no session" before it looks for a directory. Never the key.
    session: { kept: r.session !== null && typeof r.session === "object", resumed: r.session?.resumed === true },
    loaded,
    outcomeNote: note,
  };
}

/** A session object is kept unless its reason explicitly records a failed save; `absent` is a fresh start. */
export function sessionSavedOf(record) {
  return record?.session !== null && typeof record?.session === "object" && !Array.isArray(record.session) && !SESSION_NOT_SAVED.includes(record.session.reason);
}

/**
 * A run's progress as integers (and two booleans): the live snapshot's (`activeProgressOf`, no phase name, no note, no
 * tool name) while the key is the run's own, else the record's (`recordedProgress`). Null when there is neither.
 */
export function progressFactsOf(progress, record, { continues = false } = {}) {
  if (!continues && isProgressSnapshot(progress)) {
    const p = activeProgressOf(progress);
    return {
      live: true,
      turns: count(p.turn),
      steps: count(p.steps),
      failed: count(p.failed),
      interrupted: count(progress.interrupted),
      phase: p.phase ? { index: count(p.phase.index), count: count(p.phase.count), done: count(p.phase.done), total: count(p.phase.total) } : null,
      ended: p.ended === true,
      updatedAt: count(p.updatedAt),
    };
  }
  const r = recordedProgress(record?.progress);
  if (r === undefined) return null;
  const z = (v) => (Number.isSafeInteger(v) ? v : 0);
  return {
    live: false,
    turns: z(r.turns),
    steps: z(r.steps),
    failed: z(r.failed),
    interrupted: z(r.interrupted),
    phase: Number.isSafeInteger(r.lastPhaseIndex) ? { index: r.lastPhaseIndex, count: z(r.phasesDeclared), done: null, total: null } : null,
    ended: true,
    updatedAt: null,
  };
}

/**
 * The runs on `kind` whose target passes `match`, newest first: one runs page filtered by kind, with `match` handed to
 * the reader (`readRunsPage`'s predicate), so its `limit` counts runs on THAT target over a bounded scan of the kind's
 * newest records. Never the filter's `q`: a substring, which let `#120`, `#121`... fill the page and crowd out `#12`,
 * and which, for a target outside its charset, fell back to the kind's newest 100 alone. The match is applied again
 * here, so a reader that ignores the predicate still answers exactly. `{ runs, truncated, floor }` (`floor` the instant
 * at and below which a truncated scan did not look, else null), or `{ unreadable: true }`, also for a page whose own
 * history or run mirror could not be read (a partial history is not a known absence).
 *
 * `kind` null (issue #882, a short link, which names no forge) is every forge's runs, unfiltered by kind, `match` then
 * handed each record's own kind beside its target.
 */
async function runsOnTarget(fleet, kind, match) {
  if (typeof fleet?.runsPage !== "function") return { unreadable: true };
  const pred = (r) => Boolean(r) && r.purpose !== "answer-draft" && (kind === null ? isForgeKind(r.kind) : r.kind === kind) && typeof r.target === "string" && match(r.target, r.kind);
  let page;
  try {
    page = await fleet.runsPage({ before: null, limit: TARGET_RUNS_MAX, filter: kind === null ? null : { kind }, match: pred });
  } catch {
    return { unreadable: true };
  }
  if (!Array.isArray(page?.runs) || page.unreachable || mirrorUnread(page.mirror)) return { unreadable: true };
  const truncated = page.truncated === true;
  return { runs: page.runs.filter(pred), truncated, floor: truncated ? (Number.isSafeInteger(page.next) ? page.next - 1 : Number.POSITIVE_INFINITY) : null };
}

/** An exact-target matcher for `runsOnTarget`: `targetKeyOf`'s comparison (repository case, a number's zeros). */
const sameTarget = (kind, target) => {
  const key = targetKeyOf(kind, target);
  return (t) => key !== null && targetKeyOf(kind, t) === key;
};

/**
 * An Azure work item's matcher: `<project>/<repo>#<n>` with the project compared case-insensitively, any one repository
 * (no further `/`), and the number without its zeros.
 */
const workItemOf = (project, number) => {
  const p = project.toLowerCase();
  const n = String(number).replace(/^0+(?=\d)/, "");
  return (t) => {
    const m = /^([^/]+)\/([^/]+)#(\d{1,30})$/.exec(t);
    return m !== null && m[1].toLowerCase() === p && m[3].replace(/^0+(?=\d)/, "") === n;
  };
};

/**
 * The newest run on the record's target that is LATER than the record (`readParkedRuns`'s "answered" rule): `{ known:
 * true, jobId }` (null when there is none) or `{ known: false }` when the record names no target or the history could
 * not be searched.
 */
async function newerRunOf(fleet, record) {
  if (!record || !RUN_KINDS.includes(record.kind) || typeof record.target !== "string" || !TARGET_RE.test(record.target)) return { known: false, jobId: null };
  const got = await runsOnTarget(fleet, record.kind, sameTarget(record.kind, record.target));
  if (got.unreadable) return { known: false, jobId: null };
  const at = runAt(record);
  const newer = got.runs.filter((r) => r.purpose !== "answer-draft" && runAt(r) > at && r.jobId !== record.jobId).sort((a, b) => runAt(b) - runAt(a))[0] ?? null;
  // A truncated scan that never reached the record's own instant has not seen every run after it.
  if (!newer && got.truncated && !(at > got.floor)) return { known: false, jobId: null };
  return { known: true, jobId: newer ? str(newer.jobId, RUN_ID_RE) : null };
}

// The run page loop's newer-run answers (issue #647), per fleet reader, then per run id: `{ at, recordKey, newer }`.
const newerCache = new WeakMap();

/** The identity a per-run cache entry is kept for: the record's id, end and target, so a new record reads afresh. */
const recordKeyOf = (record) => `${record?.jobId}\u0000${record?.endedAt}\u0000${record?.target}`;

/** `newerRunOf`, reused for `NEWER_CACHE_MS` while the record is the same one (its id, end and target). */
async function newerRunCached(fleet, id, record, now) {
  const at = typeof now === "function" ? now() : Date.now();
  const recordKey = recordKeyOf(record);
  let byId = newerCache.get(fleet);
  if (!byId) newerCache.set(fleet, (byId = new Map()));
  const hit = byId.get(id);
  if (hit && hit.recordKey === recordKey && at >= hit.at && at - hit.at < NEWER_CACHE_MS) return hit.newer;
  const newer = await newerRunOf(fleet, record);
  // An unknown answer is not kept: the next refresh tries the search again.
  if (newer.known) {
    if (byId.size >= 256) byId.delete(byId.keys().next().value);
    byId.set(id, { at, recordKey, newer });
  } else byId.delete(id);
  return newer;
}

// The run page loop's pending-answer scans and planner checks (review round 2), per fleet reader, then per run id:
// `{ at, recordKey, got, reuse, sawJobId }`. `sawJobId` outlives an entry that is not reused, so an answer seen running
// and then gone is noticed even across an unreadable tick.
const pendingCache = new WeakMap();
const answerCheckCache = new WeakMap();

/**
 * `read()`, reused for `PARK_CHECK_CACHE_MS` while the record is the same one: `{ got, answerLeft }`, `answerLeft` true
 * when an earlier read of this run saw a job id (`got.jobId`) and this fresh one reads none (`jobId: null`), which is
 * the moment the answer run has ended. A good answer is kept for the window. An unreadable one, and a planner's
 * refusal, are kept for the short floor from when they came (`FAILED_READ_KEEP_MS`, issue #1073), never the window:
 * a refusal such as "the triggers file does not load" or "does not exist" is an operator's to fix, and was said under a
 * Live pill for up to 15 s after the fix. Not dropped at once (issue #737): one read again on every tick sent a Valkey
 * that was already failing a queue lookup per run per tick, and Needs you has twenty runs. A request retries an
 * unreadable answer: the live load may have asked an incomplete set of queues (#747).
 */
async function parkCheckCached(cache, fleet, id, record, now, read, { reuseUnreachable = true } = {}) {
  const clock = typeof now === "function" ? now : Date.now;
  const at = clock();
  const recordKey = recordKeyOf(record);
  let byId = cache.get(fleet);
  if (!byId) cache.set(fleet, (byId = new Map()));
  const hit = byId.get(id);
  if (hit && (reuseUnreachable || hit.got?.unreachable !== true) && hit.recordKey === recordKey && at >= hit.at && at < hit.until) return { got: hit.got, answerLeft: false };
  const got = await read();
  const seen = str(got?.jobId, RUN_ID_RE);
  const answerLeft = typeof hit?.sawJobId === "string" && got !== null && typeof got === "object" && Object.hasOwn(got, "jobId") && got.jobId === null;
  const floored = got?.unreachable === true || typeof got?.refusal === "string";
  const until = floored ? Math.min(at + PARK_CHECK_CACHE_MS, clock() + FAILED_READ_KEEP_MS) : at + PARK_CHECK_CACHE_MS;
  if (!hit && byId.size >= 256) byId.delete(byId.keys().next().value);
  byId.set(id, { at, until, recordKey, got, sawJobId: seen ?? (answerLeft ? null : (hit?.sawJobId ?? null)) });
  return { got, answerLeft };
}

/** A park's pending-answer scan through `fleet.pendingAnswer`, never throwing (an error reads as unreachable). */
async function pendingRead(fleet, id, record) {
  try {
    return await fleet.pendingAnswer({ kind: record.kind, target: record.target, runId: id });
  } catch {
    return { unreachable: true };
  }
}

/**
 * The planner's own check on whether parked run `id` can take a console answer (`fleet.parkedAnswerCheck`: `{ refusal }`,
 * `{ ok: true }` or `{ unreachable: true }`), reused by the run page loop and Needs you for `PARK_CHECK_CACHE_MS`
 * per run id while `record` is the same one (`now` the clock), an unreadable answer and a refusal for the short floor
 * alone (`parkCheckCached`, issue #1073). `lookup` is
 * the load's question for the reader's by-id lookup (`{ live }` or `{ asked }`, pages.mjs `loadPageData`); whether the run
 * asked for an approval is the record's `reason`, and `unlisted` a request no run the load listed asked, with when (`endedAt`), whose run the check reads by its id (issue #1309). Null without the reader.
 */
export async function parkedAnswerCheckOf(fleet, id, record, { now = Date.now, lookup = {} } = {}) {
  if (typeof fleet?.parkedAnswerCheck !== "function") return null;
  const read = async () => {
    try {
      return await fleet.parkedAnswerCheck(id, typeof record?.reason === "string" ? { ...lookup, approval: record.reason === "awaiting-approval", requestId: record.approval?.requestId ?? null, ...(record.unlisted === true ? { unlisted: true, askedAt: Date.parse(record.endedAt) } : {}) } : lookup);
    } catch {
      return { unreachable: true };
    }
  };
  return (await parkCheckCached(answerCheckCache, fleet, id, record, now, read, { reuseUnreachable: lookup.live === true })).got;
}

// The run page's action checks (issue #710), per fleet reader, then per run id, `parkCheckCached`'s entries.
const todoCheckCache = new WeakMap();
const rerunCheckCache = new WeakMap();
const sandboxCheckCache = new WeakMap();

/** A fleet check of run `id`, never throwing (an error reads as unreachable), reused as the parked answer's is. */
async function actionCheckOf(cache, fleet, method, id, record, now, lookup = {}) {
  if (typeof fleet?.[method] !== "function") return null;
  const read = async () => {
    try {
      return await fleet[method](id, record, lookup);
    } catch {
      return { unreachable: true };
    }
  };
  return (await parkCheckCached(cache, fleet, id, record, now, read, { reuseUnreachable: lookup.live === true })).got;
}

/**
 * Whether a report of the open To do `question` (its public shape) would start a run, and what that may hold (issue #1470):
 * `fleet.todoCheck`, kept as the parked answer's is, by the question's id for as long as it is the same ask.
 */
export async function todoCheckOf(fleet, question, { now = Date.now, lookup = {} } = {}) {
  return actionCheckOf(todoCheckCache, fleet, "todoCheck", question.id, { jobId: question.askedRunId, endedAt: String(question.generation) }, now, lookup);
}

/**
 * Whether run `id` (with `record`) can be run again and forked now (issues #710 and #1360): `fleet.rerunCheck`, the planners'
 * own judgements (`judgeRerun`, `judgeFork`), reused by the run page's live loop for
 * `PARK_CHECK_CACHE_MS` per run id while `record` is the same one, as `parkedAnswerCheckOf` is (an unreadable answer
 * and a refusal for the short floor), and asked with the load's `lookup` as it is. `{ refusal }`, `{ ok: true, ... }`, `{ unreachable: true }`, or null
 * without the reader.
 */
export async function rerunCheckOf(fleet, id, record, { now = Date.now, lookup = {} } = {}) {
  return actionCheckOf(rerunCheckCache, fleet, "rerunCheck", id, record, now, lookup);
}

/**
 * Whether run `id`'s workspace is still re-openable on this host (issue #710): `fleet.sandboxCheck`, the panel's
 * manifest verdict (`sandboxRetentionOf`), reused like `rerunCheckOf`. `{ retained, why }`, `{ elsewhere: true }`,
 * `{ unreachable: true }`, or null without the reader.
 */
export async function sandboxCheckOf(fleet, id, record, { now = Date.now } = {}) {
  return actionCheckOf(sandboxCheckCache, fleet, "sandboxCheck", id, record, now);
}

/**
 * The chat facts of run `id` with `record` (its run record or null), read through `fleet`: `{ unreachable: true }` when
 * the queue cannot be read, else `{ found, jobState, activeJobId, queuedJobId, newer, answeringJobId, state, mode,
 * says }` (`found` true, false, or null for a lookup whose set of queues was not whole). A run with no record asks
 * the lookup to tell an absence (`tellAbsent`), and so does one whose record says that it waits for its machine (`hostWait`), which a
 * removed job no longer does: any other record shows the run whatever the queue says, so `found` is then null for a miss over a set
 * read before the question. `lookup` is the question the lookup is asked with (`{ live }` or
 * `{ asked }`, pages.mjs `loadPageData`; none for `/api/run`, a request asked now): a request's miss costs at most one
 * keyspace scan, shared by its load's other lookups, and a live load's costs none (the reader's `lookUp`).
 * The newer-run search is a runs-page read, so the run page's live loop asks for it only when the mode depends on it
 * (`searchNewer: "saved"`, a parked record or finished saved session; "parked" for a parked record alone) and reuses its answer for `NEWER_CACHE_MS` per run id (`now` the clock);
 * `/api/run` always searches afresh. A parked record that no later record answered is then looked for in the queue
 * (`fleet.pendingAnswer`, read through chat-mode's `pendingFactsOf`): a job queued or running on its target takes the
 * answer (`answeringJobId`), and a scan that could not tell makes the park unknown, never a reply. The live loop reuses
 * that scan for `PARK_CHECK_CACHE_MS` per run id; when a scan finds the answer it saw before gone (the answer run ended,
 * and its record is now the newer run), the cached newer-run search is dropped and made again, so the page does not offer
 * a reply to an answered park for the rest of `NEWER_CACHE_MS` (review round 2). Without a `jobStatus` reader (an older
 * fleet double) this answers null; without a `pendingAnswer` reader the queue is not looked in.
 */
export async function chatFactsOf(fleet, id, record, { searchNewer = "always", now = Date.now, lookup = {} } = {}) {
  if (typeof fleet?.jobStatus !== "function") return null;
  let status;
  try {
    status = await fleet.jobStatus(id, { ...lookup, tellAbsent: !record || record.hostWait !== undefined });
  } catch {
    status = { unreachable: true };
  }
  if (!status || status.unreachable || status.invalid) return { unreachable: true };
  const jobState = typeof status.state === "string" ? status.state : null;
  const activeJobId = jobState === "active" ? id : str(status.continuesAs, RUN_ID_RE);
  const queuedJobId = activeJobId === null ? str(status.queuedAs, RUN_ID_RE) : null;
  const parkedRecord = record?.outcome === "completed" && ["awaiting-input", "awaiting-approval"].includes(record?.reason);
  const cached = searchNewer === "parked" || searchNewer === "saved";
  let newer = searchNewer === "always" ? await newerRunOf(fleet, record) : cached && (parkedRecord || (searchNewer === "saved" && sessionSavedOf(record) && chatModeOf({ state: jobState, record, activeJobId, queuedJobId }).mode === "fork")) ? await newerRunCached(fleet, id, record, now) : { known: false, jobId: null };
  let parked = null;
  let answeringJobId = null;
  // Issue #917 (DES-QUESTION-RECORD-IS-THE-TRUTH): a park whose record names a question is answered exactly when its
  // question record is no longer open, or its current ask is a later run's (`questionStateForRun`: the chain asked again),
  // whatever unrelated later run there is; a store that cannot be read leaves the park unknown.
  const asked = parkedRecord && record.reason === "awaiting-input" ? questionRecordOf(record.question) : null;
  if (asked !== null) {
    const got = typeof fleet.question === "function" ? await fleet.question(asked.id).catch(() => ({ unreachable: true })) : { unreachable: true };
    const state = got?.question ? questionStateForRun(got.question, asked) : null;
    if (got?.unreachable || got?.newer) newer = { known: false, jobId: null };
    else if (state === "open") newer = { known: true, jobId: null };
    else {
      // The run that continued this one: the answer's continuation, or, asked again, the ask after this run's in the
      // record's newest-first list of runs (in resume mode that later run resumed this one's transcript).
      const runs = Array.isArray(got?.question?.runs) ? got.question.runs : [];
      const at = runs.indexOf(id);
      const later = state === "asked-again" && at > 0 ? str(runs[at - 1], RUN_ID_RE) : null;
      newer = { known: true, jobId: str(got?.question?.answer?.continuation, RUN_ID_RE) ?? later };
      parked = { answered: true };
    }
  }
  // Issue #1470: no job on its item takes a To do's report, whatever is queued there: it waits until a person reports it.
  const onRecord = asked !== null && asked.cue === QUESTION_TODO_CUE;
  if (parked === null && parkedRecord && onRecord && newer.known) parked = { answered: false, pending: false };
  if (parked === null && parkedRecord && newer.known && newer.jobId === null && activeJobId === null && typeof fleet.pendingAnswer === "function") {
    const read = cached ? await parkCheckCached(pendingCache, fleet, id, record, now, () => pendingRead(fleet, id, record)) : { got: await pendingRead(fleet, id, record), answerLeft: false };
    if (read.answerLeft) {
      newerCache.get(fleet)?.delete(id);
      newer = await newerRunCached(fleet, id, record, now);
    }
    if (newer.known && newer.jobId === null) {
      const facts = pendingFactsOf(read.got);
      answeringJobId = facts.pendingJobId;
      parked = { answered: false, pending: facts.pending, pendingTooMany: facts.pendingTooMany };
    }
  }
  if (parked === null && parkedRecord && newer.known) parked = { answered: newer.jobId !== null };
  const facts = { state: jobState, record: record ?? null, activeJobId, queuedJobId, parked };
  const { mode, says } = chatModeOf(facts);
  // `found` is the lookup's own: true, false (no queue holds the job, every queue asked), or null (none of the queues
  // read holds it, and they were not all of them), so a run-not-found answer is drawn from a whole lookup alone.
  return { found: status.found === true ? true : status.found === false ? false : null, jobState, ...(["waits", "cancelled", "none", "unread"].includes(status.machineWait) ? { machineWait: status.machineWait } : {}), activeJobId, queuedJobId, newer, answeringJobId, state: runStateOf(facts), mode, says };
}

/** Issue #917: `{ question }` for a record that names a question, read from the question store; `{}` for every other run. */
async function questionFactOf(fleet, record) {
  const asked = questionRecordOf(record?.question);
  if (asked === null) return {};
  const got = typeof fleet?.question === "function" ? await fleet.question(asked.id).catch(() => ({ unreachable: true })) : { unreachable: true };
  const q = got?.question ?? null;
  if (q === null) return { question: { id: asked.id, role: asked.role, mode: asked.mode, cue: asked.cue, state: got?.unreachable ? "unreachable" : got?.newer ? "newer" : "unknown" } };
  // Issue #1470: a To do's counts, its day and its hold, and what came of it once reported (`done` or `cannot`), for every role; its
  // words are an operator's (`todoOf`). `returned` is an answer whose run did not start.
  // Issue #1165: a choice question's keys (never its labels), so the panel's reply view names what `/choose` takes.
  return { question: { id: q.id, role: asked.role, mode: q.mode, cue: q.cue, options: q.options, ...(Array.isArray(q.choiceKeys) ? { choiceKeys: [...q.choiceKeys] } : {}), state: questionStateForRun(q, asked), generation: q.generation, askCount: q.askCount, ...(q.todo ? { todo: { ...q.todo } } : {}), ...(q.returned ? { returned: { ...q.returned } } : {}), ...(q.answer?.outcome ? { answer: { outcome: q.answer.outcome, at: q.answer.at, ...(q.answer.photo ? { photo: true } : {}) } } : {}) } };
}

/** The query: `{ id }`, `{ url }` or `{ refusal }`. Exactly one of the two, once, and nothing else. */
export function parseRunQuery(searchParams) {
  const keys = new Set(searchParams.keys());
  for (const key of keys) if (key !== "id" && key !== "url") return { refusal: "the run lookup takes only id or url" };
  if (keys.size !== 1) return { refusal: keys.size === 0 ? "the run lookup needs ?id= with a run's job id, or ?url= with an issue, pull request or merge request link" : "give id or url, not both" };
  const [key] = keys;
  const values = searchParams.getAll(key);
  if (values.length !== 1) return { refusal: `${key} is given more than once` };
  const value = values[0];
  if (key === "id") return RUN_ID_RE.test(value) ? { id: value } : { refusal: "id must be a run id (letters, digits and . _ : -, at most 200 characters)" };
  if (value === "" || value.length > FORGE_URL_MAX) return { refusal: `url must be a forge link of at most ${FORGE_URL_MAX} characters` };
  return { url: value };
}

/**
 * Issue #1470: the run whose open To do waits on a target, or null: the comment that asked names the item's address, which is all
 * its reader has, and a run that came after on the same item is not the one that asked. One that asks now before one that is held,
 * then the one asked last. Where the store did not answer, the newest run is opened, as on any item. Items of two repositories (an Azure work item) are the person's to pick between, below.
 */
async function todoOnTarget(fleet, kind, matches, now = Date.now()) {
  const got = typeof fleet.openTodos === "function" ? await fleet.openTodos().catch(() => null) : null;
  const mine = (got?.todos ?? []).filter((q) => q.kind === kind && matches(q.target) && RUN_ID_RE.test(String(q.askedRunId ?? "")));
  if (new Set(mine.map((q) => q.target)).size !== 1) return null;
  const asks = (q) => (todoHeld(q, now) === null ? 0 : 1);
  return mine.sort((a, b) => asks(a) - asks(b) || b.askedAt - a.askedAt)[0].askedRunId;
}

/**
 * The run a URL names: that of the item's open To do first (`todoOnTarget`), else the newest on it: `{ id }`, or `{ status, body }` to answer with (400 for a URL that names no target on a forge
 * this deployment knows, 404 for a target with no run, 409 for an Azure work item in several repositories, 503 for a
 * history that could not be searched).
 */
async function resolveUrl(fleet, url, env) {
  const t = forgeTargetOf(url, env);
  if (t === null) return { status: 400, body: { error: "url must be an issue, pull request or merge request link on github.com or on a forge instance this deployment names (GITLAB_URL, FORGEJO_URL, AZURE_ORG_URL)" } };
  const onTarget = t.ambiguous ? workItemOf(t.project, t.number) : sameTarget(t.kind, t.target);
  const todo = await todoOnTarget(fleet, t.kind, onTarget);
  if (todo !== null) return { id: todo };
  const got = await runsOnTarget(fleet, t.kind, onTarget);
  if (got.unreadable) return { status: 503, body: { error: "the run history could not be searched for that link; try again" } };
  const runs = [...got.runs].sort((a, b) => runAt(b) - runAt(a)).filter((r) => RUN_ID_RE.test(String(r.jobId ?? "")));
  if (runs.length === 0) {
    const where = got.truncated ? `among the newest ${RUNS_PAGE_EXAMINE_MAX} runs this lookup searches` : "in this host's history or the fleet's run mirror";
    return { status: 404, body: { error: `no run on that target is ${where} (a running job's record is written at its end: give its run id instead)` } };
  }
  const targets = [...new Set(runs.map((r) => r.target))];
  if (targets.length > 1) {
    // The newest run per repository, so the person picks one by its id.
    const candidates = targets.slice(0, CANDIDATES_MAX).map((target) => ({ target, jobId: runs.find((r) => r.target === target).jobId }));
    return { status: 409, body: { error: "that work item has runs in more than one repository of its project; give one of these run ids", candidates } };
  }
  return { id: runs[0].jobId };
}

/**
 * The queue states a short link's scan reads, in order (issue #882): `active` first, so a run running now on the issue
 * is the one its link opens rather than a follow-up that waits behind it, then every state `readPendingOnTargets`
 * reads, in its own order, `active` again among them. Reading `active` twice is what keeps that order's guarantee: a
 * job that moves from waiting to active while the scan pages is met in the second read, never lost between two.
 */
export const RUN_PATH_STATES = Object.freeze(["active", ...PENDING_STATES]);

/**
 * The run a short link names (issue #882, `run-path.mjs`): the newest run on `target` on any forge, which the route
 * redirects to. `{ id }`; `{ several: true }` when runs on more than one forge match (two forges serving one repository
 * path: the person picks, never a guess); `{ absent: true, truncated }` when every place was read and none holds one
 * (`truncated` when the history scan stopped at its bound first, `RUNS_PAGE_EXAMINE_MAX`); `{ untold: true }` when none
 * was found while the run history or the queue could not be read, which is not a known absence.
 *
 * THE QUEUE FIRST. A run's record is written when it ends, so a run queued or running on the issue has none, and a
 * history search alone would open the run before it, or answer 404 for an issue's first run. So the queue is scanned
 * (`fleet.pendingOnTargets`, `readPendingOnTargets` over every forge kind at once, one scan within its budget, a
 * running job before a waiting one: `RUN_PATH_STATES`), and a job it finds is the newest run; else the newest record on
 * the target (`runsOnTarget`, every forge's, the exact-target rule `targetKeyOf`, so `#120` never answers `#12`). A
 * queue that cannot be read does not stop a record from opening: the run page it opens reads the queue itself and says
 * so. Never throws.
 */
export async function resolveRunPath(fleet, target) {
  const sameAs = (t, kind) => {
    const key = targetKeyOf(kind, target);
    return key !== null && targetKeyOf(kind, t) === key;
  };
  let queue;
  if (typeof fleet?.pendingOnTargets === "function") {
    try {
      queue = await fleet.pendingOnTargets(FORGE_KINDS.map((kind) => ({ kind, target, runId: null })), { states: RUN_PATH_STATES });
    } catch {
      queue = { unreachable: true };
    }
  } else queue = { unreachable: true };
  const scans = FORGE_KINDS.map((kind) => ({ kind, got: pendingScanFor(queue, targetKeyOf(kind, target)) }));
  const queued = scans.filter((s) => typeof s.got.jobId === "string" && RUN_ID_RE.test(s.got.jobId));
  // Every forge's answer is a job or a known none (a whole scan), so a miss is one.
  const queueWhole = scans.every((s) => Object.hasOwn(s.got, "jobId"));
  const got = await runsOnTarget(fleet, null, sameAs);
  const runs = got.unreadable ? [] : [...got.runs].sort((a, b) => runAt(b) - runAt(a)).filter((r) => RUN_ID_RE.test(String(r.jobId ?? "")));
  const kinds = new Set([...queued.map((s) => s.kind), ...runs.map((r) => r.kind)]);
  if (kinds.size > 1) return { several: true };
  if (queued.length > 0) return { id: queued[0].got.jobId };
  if (runs.length > 0) return { id: runs[0].jobId };
  if (got.unreadable || !queueWhole) return { untold: true };
  return { absent: true, truncated: got.truncated === true };
}

/**
 * One run's chat, looked up by `{ id }` or `{ url }` through `fleet`: `{ id, doc, record }` (the document `/api/run`
 * answers, and the full record the fleet read, for a caller on the deployment's own host), or `{ status, body }` to
 * answer with (`body.error` a sentence, `body.candidates` for an Azure work item in several repositories). THE ONE
 * RESOLUTION: `/api/run` and the panel's `/dispatch chat` (issue #647, part 2) both call it, so a link or an id names the
 * same run, and gets the same mode (`chatFactsOf`, `chatModeOf`), in a browser, a terminal and pi.
 */
export async function resolveRunChat(fleet, query, env = {}) {
  let id = query?.id;
  if (query?.url !== undefined) {
    const got = await resolveUrl(fleet, query.url, env);
    if (!got.id) return { status: got.status, body: got.body };
    id = got.id;
  }
  const body = await runDocument(fleet, id, env);
  if (body.status) return { status: body.status, body: { error: body.error } };
  return { id, doc: body.doc, record: body.record };
}

/** `/api/run`'s handler. `ctx` is the console dispatcher's (`server.mjs`). */
export async function getRun(ctx) {
  const { deps } = ctx;
  const fleet = deps.pageDeps?.fleet;
  if (!fleet) return ctx.json(503, { error: "this console has no fleet reader; see its log" });
  const parsed = parseRunQuery(ctx.searchParams);
  if (parsed.refusal) return ctx.json(400, { error: parsed.refusal });
  const got = await resolveRunChat(fleet, parsed, deps.pageDeps?.env ?? {});
  if (!got.doc) return ctx.json(got.status, ctx.session?.role === "agent" ? { error: got.status === 404 ? "run-not-found" : "run-unavailable", ...(got.body?.candidates ? { candidates: agentReadProjection(got.body.candidates) } : {}) } : got.body);
  if (ctx.session?.role === "agent") {
    // This API's transcript/progress objects are already text-free metadata. Preserve those useful
    // facts while applying the same closed reason and identifier projection as pages and state.
    const projected = agentReadProjection({ ...got.doc, transcriptMeta: got.doc.transcript, runProgress: got.doc.progress });
    projected.transcript = projected.transcriptMeta;
    projected.progress = projected.runProgress;
    delete projected.transcriptMeta; delete projected.runProgress;
    // Issue #1308: rebuilt from its closed contract already, as every role reads it; the rules above drop words they do not know.
    if ("outcome" in got.doc) projected.outcome = got.doc.outcome;
    return ctx.json(200, projected);
  }
  // Issue #998: the declared variable's name is an operator's, as every secret name a run page shows; a viewer keeps the word.
  const { mainCredential: credential, credentials: handed } = got.doc.run ?? {};
  if (ctx.session?.role !== "operator" && (credential?.variable !== undefined || handed !== undefined)) {
    return ctx.json(200, { ...got.doc, run: { ...got.doc.run, ...(credential === undefined ? {} : { mainCredential: { source: credential.source } }), ...(handed === undefined ? {} : { credentials: countedCredentials(handed) }) } });
  }
  // Issue #1201: the run's last failed tool calls, an operator's alone (the model's and its tools' words).
  // Issue #1470: and the words of the To do it asked, which `pi-dispatch chat` draws and reports.
  // Issue #1566: and the questions of an open set it asked, which `pi-dispatch chat` answers one by one and sends together.
  if (ctx.session?.role === "operator") return ctx.json(200, { ...got.doc, ...(await todoOf(fleet, got.doc.question)), ...(await setOf(fleet, got.doc.question)), toolLog: await toolLogOf(fleet, got.doc.run?.id ?? null, got.record ?? null) });
  return ctx.json(200, got.doc);
}

/**
 * Issue #1201 (`INT-CONSOLE-STATE-API`, `/api/run`): a run's tool log as the operator's document carries it,
 * `{ failed, calls: [{ tool, line, error, at }], skills: [{ name, tier, count }], skillsReported, continues }`, the lists
 * empty when the key keeps none, `continues` true (and the lists empty) for an attempt whose run went on as a recovery,
 * whose log is the recovery's; or null when it could not be read or this fleet reader has none. Never throws.
 */
async function toolLogOf(fleet, id, record = null) {
  if (typeof fleet?.toolLog !== "function" || typeof id !== "string" || !RUN_ID_RE.test(id)) return null;
  const none = (continues) => ({ failed: 0, calls: [], skills: [], skillsReported: false, continues });
  try {
    const got = await fleet.toolLog(id, record);
    if (Array.isArray(got?.calls)) return { failed: got.failed, calls: got.calls.map((c) => ({ tool: c.tool, line: c.line, error: c.error, at: c.at })), skills: (Array.isArray(got.skills) ? got.skills : []).map((k) => ({ name: k.name, tier: k.tier, count: k.count })), skillsReported: got.skillsReported === true, continues: false };
    return got?.absent === true ? none(false) : got?.continues === true ? none(true) : null;
  } catch {
    return null;
  }
}

/**
 * Issue #1470 (`INT-CONSOLE-STATE-API`, `/api/run`): an open To do's words for an operator's document, `{ todo: { text, ...what
 * was asked, ticked and held } }`, or `{}` for a run that asked none, one that is settled, and one that could not be read.
 */
async function todoOf(fleet, question) {
  if (question?.options !== QUESTION_TODO_OPTIONS || question.state !== "open" || typeof fleet?.question !== "function") return {};
  const got = await fleet.question(question.id, { withText: true }).catch(() => null);
  const q = got?.question ?? null;
  return q?.todoWords ? { todo: { text: typeof q.text === "string" ? q.text : null, ...q.todoWords } } : {};
}

/**
 * Issue #1566 (`INT-CONSOLE-STATE-API`, `/api/run`): an open set's questions for an operator's document, `{ set: [{ key, name,
 * question, text?, choices?, suggested? }] }`, or `{}` for a run that asked none, one that is answered, and one that could not be
 * read. Their details stay on the task's page, whose images a terminal does not draw.
 */
async function setOf(fleet, question) {
  if (question?.options !== "free-text" || question.state !== "open" || typeof fleet?.question !== "function") return {};
  const got = await fleet.question(question.id, { withText: true }).catch(() => null);
  const set = Array.isArray(got?.question?.set) ? got.question.set : null;
  return set === null ? {} : { set: set.map(({ details: _details, ...q }) => q) };
}

/** What `/api/run` says of a run only whose open To do is left: the run's id, that nothing else of it is kept, and the To do's facts. */
function todoDocument(id, q, env) {
  return {
    version: RUN_API_VERSION, run: safeRunOf(id, null), state: "unknown", mode: null, says: "This run has left the run history; the To do it asked is still open, for a person to report.", activeJobId: null,
    steer: { armed: false, open: false }, transcript: { exists: false, ended: false, outcome: null }, progress: null, forgeLink: forgeLinkOf({ kind: q.kind, target: q.target }, env), newerRunOnTarget: null, pendingRunOnTarget: null,
    question: { id: q.id, role: "ask", mode: q.mode, cue: q.cue, options: q.options, state: q.state, generation: q.generation, askCount: q.askCount, todo: { ...q.todo }, ...(q.returned ? { returned: { ...q.returned } } : {}) },
  };
}

/**
 * The document for run `id`: `{ doc, record }` (`record` the run record the fleet read, or null; never in `doc`), or
 * `{ status, error }`, by `runPlaces`' rule, the run page's too: 404 when no place a run is kept shows one and every
 * one said it holds none (`runAbsent`), 503 when no place shows a run while one of them could not be read
 * (`runNotTold`, naming them: a queue lookup that failed is "every queue"), and 503 for a run a place shows whose queue
 * state could not be read (`RUN_UNREADABLE`).
 */
export async function runDocument(fleet, id, env = {}) {
  let got;
  try {
    got = await fleet.runById(id);
  } catch {
    got = { unreadable: RUN_RECORD_UNREAD };
  }
  const record = got?.record ?? null;
  const facts = await chatFactsOf(fleet, id, record);
  const told = facts !== null && !facts.unreachable;
  // The live job's transcript and inbox (a recovery's, when the run goes on under another id), else this job's own.
  const attachId = (told ? facts.activeJobId : null) ?? id;
  const [meta, box, prog] = await Promise.all([
    typeof fleet.transcriptMeta === "function" ? fleet.transcriptMeta(attachId).catch(() => null) : null,
    typeof fleet.inbox === "function" ? fleet.inbox(attachId).catch(() => null) : null,
    typeof fleet.progressOfRun === "function" ? fleet.progressOfRun(id, record).catch(() => null) : typeof fleet.progress === "function" ? fleet.progress(id).then((p) => ({ progress: p, continues: false }), () => null) : null,
  ]);
  const transcriptExists = meta?.exists === true;
  const boxRead = box !== null && typeof box === "object" && !box.unreachable && !box.invalid;
  const places = { run: got, lookup: facts, transcript: meta, progress: prog?.progress };
  if (runAbsent(places)) {
    // Issue #1470: a To do a person held for weeks is still theirs to report once its run's record, its job and its transcript
    // are gone, so the run it names is answered from the To do alone.
    const kept = typeof fleet.todoOfRun === "function" ? (await fleet.todoOfRun(id).catch(() => null))?.question ?? null : null;
    return kept === null ? { status: 404, error: NOT_FOUND } : { doc: todoDocument(id, kept, env), record: null };
  }
  const { shown, unread } = runPlaces(places);
  if (!shown) return { status: 503, error: runNotTold(unread) };
  if (!told) return { status: 503, error: RUN_UNREADABLE };
  const doc = {
    version: RUN_API_VERSION,
    run: safeRunOf(id, record),
    state: facts.state,
    mode: facts.mode,
    says: facts.says,
    activeJobId: facts.activeJobId,
    // `armed` is true, false, or null when the inbox could not be read (never a guessed false: the terminal would say
    // "not steer-armed" about a run that is); `open` the same, and false for a job read as not armed.
    steer: boxRead ? { armed: box.found === true && box.steer === true, open: box.found === true && box.steer === true ? (box.open === true ? true : box.open === false ? false : null) : false } : { armed: null, open: null },
    transcript: { exists: transcriptExists, ended: transcriptExists && meta.ended === true, outcome: transcriptExists && meta.ended === true ? (LIVE_OUTCOMES.includes(meta.outcome) ? meta.outcome : "unknown") : null },
    progress: progressFactsOf(prog?.progress, record, { continues: prog?.continues === true }),
    forgeLink: record ? forgeLinkOf(record, env) : null,
    newerRunOnTarget: facts.newer.known ? facts.newer.jobId : null,
    // The job queued or running on a parked run's target that takes its answer (no record yet), or null.
    pendingRunOnTarget: facts.answeringJobId,
    // Issue #917: the question this run asked, answered or continued, from its record (closed words, a digest id and
    // integers, never its text), only on a run whose record names one: `pi-dispatch chat` answers an open fresh
    // question through the console's `question-answer` with it. Read once, with the record's own bound.
    ...(await questionFactOf(fleet, record)),
    // Issue #1308: what became of the run's work, as a worker followed it on the forge (`outcomeFactOf`).
    ...(typeof fleet.outcome?.run === "function" ? { outcome: outcomeFactOf(await fleet.outcome.run(id).catch(() => null)) } : {}),
  };
  return { doc, record };
}
