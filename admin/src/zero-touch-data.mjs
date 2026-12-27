/** Page-specific reads and console-only writes. Private question input has no path through this service. */
import { candidateInstructions } from "@edgehero/pi-dispatch/canary-instructions";
import { trialCapUsd, trialCommand, trialEnvOf, trialOf, trialStop } from "./fix-trial-view.mjs";
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { makeRedisClient, parseConnection } from "@edgehero/pi-dispatch/connection";
import { makeQueue, closeWithin, enqueueQuestionGroupJob } from "@edgehero/pi-dispatch/queue";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { makeQuestionGroupStore } from "@edgehero/pi-dispatch/question-groups";
import { fixIdOf, fixVerdictOf, makeZeroTouchFixStore } from "@edgehero/pi-dispatch/zero-touch-fixes";
import { FIX_DRAFTS_DAY, FIX_DRAFTS_IN_HAND, FIX_DRAFT_WAIT_MS, fixDraftJobId, isFixDraftId, makeFixDrafts } from "@edgehero/pi-dispatch/fix-draft";
import { makeZeroTouchOutcomes, ZERO_TOUCH_OUTCOMES_DIR } from "@edgehero/pi-dispatch/zero-touch-outcomes";
import { makeTouchStore } from "@edgehero/pi-dispatch/touch-state";
import { makeTouchOutbox } from "@edgehero/pi-dispatch/touch-outbox";
import { readZeroTouch, ZERO_TOUCH_NO_PROJECT, zeroTouchProjectMatches } from "@edgehero/pi-dispatch/zero-touch";
import { LOG_RETENTION_DAYS_DEFAULT, logRetentionDaysOf, runMirrorMaxRunsOf } from "@edgehero/pi-dispatch/retention";
import { QUEUE_CLOSE_TIMEOUT_MS, readProjects, readRunById, RUN_MIRROR_UNREAD } from "./read-model.mjs";
import { addNeverLeft, boundedClient, dropDeadQueue, checkTriggerFixSource, connectedQueue, CONFIRM_READ_TIMEOUT_MS, refusedByValkey, STORE_TIMEOUTS, TRIGGER_FIX_UNCHECKED, unconfirmedWrite, valkeyRead, within } from "./job-actions.mjs";
import { runMatches } from "./run-filter.mjs";
import { planZeroTouchGroup, planZeroTouchName, planZeroTouchInstruction, planZeroTouchInstructionUndo, planZeroTouchSettings, zeroTouchSettings, applyZeroTouchFilePlan } from "./zero-touch-actions.mjs";
import { fileCaseOfError } from "./file-case.mjs";
import { FIX_DRAFT_NOT, FIX_DRAFT_RUNS, fixDraftAsk, groupDraft } from "./fix-draft-view.mjs";
import { enqueueFixDraft } from "./task-draft-data.mjs";
const hash = (text) => createHash("sha256").update(text).digest("hex");

/**
 * How long the Zero touch page's read may take in all (issue #961), the fleet snapshot's ten seconds: it folds the
 * window's records and the stores, each read with a bound of its own, and one after another those add up without end
 * on a Valkey that stopped answering.
 */
export const ZERO_TOUCH_READ_TIMEOUT_MS = 10_000;

/**
 * The bound one command of the report's stores has by itself (the question groups', the touch index's and the run
 * records' own defaults), named here (issue #988) for a page's deadline: the page's read hands each of them this or
 * what the deadline has left, whichever is sooner. The fix store takes no bound and keeps its own, the same two seconds.
 */
export const ZERO_TOUCH_STORE_MS = 2_000;

/** What a configuration fix says when its accounting could not be begun or staged: the file was not touched. */
const ACCOUNTING_UNPREPARED = "Fix accounting could not be prepared. Nothing was changed; try again when Valkey is available.";
/**
 * What it says when the staging itself was asked for and not answered (issue #987). The fix store ends each command by
 * a timer of its own, 2 seconds, with an error that cannot say whether it was sent, and the first command of a stage is
 * its write: a row that lands when Valkey answers again stays `pending` (no change ever proves it applied), and the
 * Zero touch page then reads its fixes as partial until that row expires. "Nothing was changed" was said of that.
 */
export const FIX_STAGE_UNCONFIRMED = unconfirmedWrite({ what: "The fix's accounting row", done: "staged", asked: "it", next: "The configuration was not changed; preview the change again once Valkey answers." });
/**
 * What it says when Valkey ANSWERED the staging's transaction and one of its commands with an error (the store's
 * "fix metadata unavailable"): a transaction is not rolled back, so the commands that did not fail were made. The row
 * can be there with no entry in the list of fixes, which no page then reads, or be listed with a part missing, which
 * the page reads as fixes that are partial. It said "Nothing was changed" of that as well.
 */
export const FIX_STAGE_IN_PART = "The fix's accounting row may have been staged in part: Valkey answered its staging with an error. The configuration was not changed; preview the change again once Valkey is well.";
/**
 * A stage that threw. Valkey's own refusal of the whole transaction staged nothing; a transaction it answered with one
 * command's error staged the rest; anything else (the store's timer, a lost answer) may land when Valkey answers again.
 */
const stageRefusal = (err) => {
  if (refusedByValkey(err)) return { invalid: ACCOUNTING_UNPREPARED };
  return { invalid: err?.message === "fix metadata unavailable" ? FIX_STAGE_IN_PART : FIX_STAGE_UNCONFIRMED, partial: true };
};
/**
 * Whether a stage that threw may have left its row behind (issue #1072): everything but Valkey's own refusal of the
 * whole transaction. The change is not made after such a stage, so its outcome is known, and a row that lands later
 * is one a settle refuses (`outcomes`), never one it commits by its bytes.
 */
const stageMayLand = (err) => !refusedByValkey(err);
/**
 * What an Undo says when its instruction was put back in the triggers file and its fix could not then be marked undone
 * (issue #987): a change that landed in part, said as one, in the bar and in the audit row. The file is changed by
 * then, whatever became of the mark: thrown on, the store's timer made the confirm say the change could not be made
 * and that nothing was changed. Nothing repairs the mark, so the sentence says what stays so: the fix is still shown
 * as applied until its row expires, and a second Undo finds the instructions already as it would write them
 * (`planZeroTouchInstructionUndo` says that).
 */
export const UNDO_UNMARKED = "The instruction was put back as it was before this fix, but the fix could not be marked undone: Zero touch may still show it as applied until its row expires. Do not undo it again.";

/** What a settle's preview and confirm say when nothing waits (issue #1076): another settle, or the worker's daily sweep, came first. */
export const SETTLE_NOTHING = "Nothing is waiting to be settled. Reload the Zero touch page.";
/**
 * What a settle says when the fix store did not answer it after the touches were settled (issue #1076): some fixes may
 * have been committed. Settling again is safe, since a committed fix is no longer pending.
 */
export const SETTLE_IN_PART = "The pending accounting may have been settled in part: Valkey did not answer. Preview the settle again once Valkey answers; settling twice records nothing twice.";
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a draft's confirm says where Valkey did not answer keeping it: one ask is one draft, so asking again shows it. */
export const DRAFT_ASK_UNCONFIRMED = "Valkey did not answer keeping this ask, so a draft may or may not be on its way. Reload the page: it shows the draft if there is one. Asking again never buys a second one.";
const DRAFTS_FULL = Object.freeze({
  busy: `${FIX_DRAFTS_IN_HAND} drafts wait or run at this moment, the most at once. Try again when one is done, or write the sentence yourself.`,
  day: `${FIX_DRAFTS_DAY} drafts were asked for today (UTC), the most in a day. Write the sentence yourself, which is free.`,
  full: "No room is left to keep another draft. Try again in a moment.",
});

/** The most runs of a group a draft's press looks up in the queue for one that proves the trigger. */
const DRAFT_SOURCES_ASKED = 3;

/** How often the question was asked before a fix and after it, over which span, as an Undo's preview says it. */
export function undoRates(fix) {
  if (fix?.spanMs === 0) return "The fix was made just now, so there is nothing to compare yet.";
  if (!(fix?.spanMs > 0) || [fix.beforeRuns, fix.beforeCount, fix.subsequentRuns, fix.afterCount].some((n) => !Number.isFinite(n))) return "How often it was asked before and after this fix could not be read.";
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const rate = (count, runs) => (runs === 0 ? "no run of this trigger" : `${count} of ${plural(runs, "run")} (${Math.round(count / runs * 100)}%)`);
  return `Before the fix, ${day(fix.at - fix.spanMs)} to ${day(fix.at)}: asked in ${rate(fix.beforeCount, fix.beforeRuns)}. After it, ${day(fix.at)} to ${day(fix.at + fix.spanMs)}: ${rate(fix.afterCount, fix.subsequentRuns)}.${fix.partial ? " A part of those days is not covered." : ""}`;
}

/** What a grouping confirm says of an add that was started and not confirmed, and of a status write that was not answered. */
export const GROUP_UNCONFIRMED = "The grouping job may or may not have been queued: the queue did not confirm it. Preview it again first: the preview says when a grouping is pending. A second one is paid again.";
// How long it may read as pending is said too (issue #987): only a grouping's own status write replaces the mark (one
// the worker refuses before it starts writes none), or the record's expiry ends it, and the confirm that follows such
// a mark pays again.
export const GROUP_STATUS_UNANSWERED = "Nothing was queued: the question's grouping status write was not answered, so it may read as pending until a grouping records a result or its record expires.";

/** This project's own fixed sentences an error may carry into a log line: the stores' timer words, and the fix store's word for a transaction Valkey answered with an error. */
const LOGGED_SENTENCES = Object.freeze([...STORE_TIMEOUTS, "fix metadata unavailable"]);
/**
 * What a log line says of an error (issue #987): its name and its code always, the mark this project set on it, and
 * its message ONLY when that is one of this project's own fixed sentences (`LOGGED_SENTENCES`). A log names keys,
 * never values, and that is a guarantee here and not a habit of the errors that happen to come by: any other message
 * can quote what was stored (a row that did not parse, a reply that repeats a value), so it is left out whole.
 */
export const causeOf = (err) => {
  const name = typeof err?.name === "string" && /^[A-Za-z]{1,40}$/.test(err.name) ? err.name : "Error";
  const code = typeof err?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(err.code) ? ` ${err.code}` : "";
  const mark = err?.valkeyMayStillRun === true ? " (may still run)" : err?.valkeyNotSent === true ? " (not sent)" : "";
  return `${name}${code}${mark}${LOGGED_SENTENCES.includes(err?.message) ? `: ${err.message}` : ""}`;
};

export { trialEnvOf };
/** What a page or a preview says of trying a sentence: `{ trialArgv, trialStop, trial }`, the command or null, what stands in its way or null, and what was seen of it or null. */
export function trialFor(records, { entry, index, groupId, sentence, config, env }) {
  const compareUsd = config?.capture === true && Number(config.maxCostUsd) > 0 ? Number(config.maxCostUsd) : 0;
  const { digest = null } = candidateInstructions(entry, sentence);
  const stop = trialStop({ entry, env });
  return { trialArgv: stop === "limits" ? null : trialCommand({ entry, index, groupId, sentence, capUsd: trialCapUsd(records, index, { compareUsd }) }), trialStop: stop, trial: trialOf(records, { digest, index }) };
}

/** The runs of `group` that `records` (by job id) holds and the questions they asked, the newest run first. */
export function askedIn(group, records) {
  const runs = [...new Set(group.runIds ?? [])].filter((id) => records.has(id)).map((id) => records.get(id)).sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt) || a.jobId.localeCompare(b.jobId));
  const asked = (r) => (Number.isSafeInteger(r.request?.questions) && r.request.questions > 0 ? r.request.questions : 1);
  return { runs: runs.length, questions: runs.reduce((n, r) => n + asked(r), 0), runIds: runs.slice(0, 5).map((r) => r.jobId) };
}

/**
 * The fixes of a report whose question groups were read in part: a count that may miss a question is compared with nothing, so a group's fix is
 * observed while its runs are few and not known after that (issue #1314), by the one rule every verdict has. Pure.
 */
export const fixesInPart = (fixes, partial) => (!partial ? fixes : fixes.map((f) => (!f.groupId ? f : { ...f, partial: true, worked: false, status: fixVerdictOf({ before: f.beforeCount, beforeRuns: f.beforeRuns, after: f.afterCount, afterRuns: f.subsequentRuns, partial: true, undone: typeof f.undoneAt === "number" }) })));

/** What a read that ran out of time throws: its page says unavailable, its preview that it failed; nothing was written for it. */
const READ_LATE = Symbol("read-late");

export function makeZeroTouchService({ paths, env = {}, trialEnv = () => env, fs = nodeFs, now = Date.now, redisFn = makeRedisClient, queueFn = makeQueue, parseConnectionFn = parseConnection, triggerBindingFn = checkTriggerFixSource, log = () => {}, readTimeoutMs = ZERO_TOUCH_READ_TIMEOUT_MS, stepTimeoutMs = CONFIRM_READ_TIMEOUT_MS } = {}) {
  const retentionDays = logRetentionDaysOf(env.PI_LOG_RETENTION_DAYS) ?? LOG_RETENTION_DAYS_DEFAULT;
  // The mirror's cap (PI_RUN_MIRROR_MAX_RUNS, issue #761), read as the capacity report reads it, so an index the workers
  // were allowed to grow past the built-in cap does not read as a history a trim cut short.
  const indexMax = runMirrorMaxRunsOf(env.PI_RUN_MIRROR_MAX_RUNS).value;
  // The triggers file as it is loaded, with its entries as they are written: a trigger is known by the digest of its own bytes.
  const document = () => { const text = fs.readFileSync(paths.triggersPath, "utf8"); return { ...parseTriggersDocument(text, paths.triggersPath), entries: JSON.parse(text).triggers }; };
  const config = () => document().zeroTouch;
  /** The projects of this host's file, [] where it has none, or null where it could not be read. */
  const projectsNow = () => { const read = readProjects({ projectsPath: paths.projectsFile ?? null, fs }); return Array.isArray(read.projects) ? read.projects : read.unset || read.missing ? [] : null; };
  const repairFiles = new Set(Object.entries(paths).filter(([key, value]) => /(?:File|Path)$/.test(key) && typeof value === "string").map(([, value]) => value));
  // What proves a pending fix landed: the triggers file's entry, and a configuration file only on the console's own
  // allowlist (a path a peer wrote into the row never chooses a read). The page's read and the settle use the same two.
  const proof = { readTrigger: (index) => JSON.parse(fs.readFileSync(paths.triggersPath, "utf8")).triggers?.[index], readFile: (path) => repairFiles.has(path) ? fs.readFileSync(path, "utf8") : null };
  // How each change ended, where the console knew it and its mark may not have landed (issue #1072): written before the
  // commit or the refusal, removed once that is answered, read by the proof before the bytes. A failure to write it is
  // logged, and the row keeps the byte rule, as before the file existed.
  const outcomes = makeZeroTouchOutcomes({ dir: join(paths.logsDir, ZERO_TOUCH_OUTCOMES_DIR), fs, now, log });
  // The proof with what this host's folder holds, read once per call, and the settle's removal of a settled row's file.
  const proved = () => { const known = outcomes.inspect().outcomes; return { ...proof, outcomeOf: (id) => known.get(id) ?? null }; };
  const forget = (id) => outcomes.remove(id);
  /**
   * The row's mark, with its outcome recorded first (issue #1072). The file goes once the mark is answered, true or
   * false: a false is a row that is gone or no longer pending, which the file cannot help. One that throws keeps the
   * file for a settle, and throws on.
   */
  const marked = async (id, outcome, mark) => {
    outcomes.record(id, outcome);
    const answer = await mark();
    outcomes.remove(id);
    return answer;
  };
  // Every path on the console's bounded client (issue #961): a command a Valkey took and never answered ends at the
  // bound, with `valkeyMayStillRun`. `timeoutMs` is for a path that only READS for its answer (the page, a preview): it
  // ends there whatever is still waiting, its client dropped so nothing more is sent. NEVER for a path that carries a
  // person's write (`withWriters`, `trackConfiguration`, `apply`): a timer that fired first would answer for a write
  // it knows nothing about, where the client's own error says whether it was sent.
  // `reads` (issue #987) is for a timed path that writes nothing at all (a preview, a fix's context, and since issue
  // #1076 the page's read): its timer's error is marked `valkeyNotSent`, which the console's preview answers as Valkey
  // unreachable with Try again. The page's read repaired what an earlier write left behind before it read, so its
  // timer could not say that; it now only counts what a settle would do (`zero-touch-settle`).
  const using = async (fn, { timeoutMs = null, reads = false } = {}) => {
    const redis = boundedClient(redisFn, paths.valkeyUrl);
    const groups = makeQuestionGroupStore({ redis, now, retentionDays });
    const fixes = makeZeroTouchFixStore({ redis, now, retentionDays });
    const touches = makeTouchStore({ redis, now, retentionDays });
    const outbox = makeTouchOutbox({ dir: join(paths.logsDir, "touch-outbox"), store: touches, fs, log });
    // The stores that take a bound, made again with `ms` for each of their commands (issue #988): a page's read makes
    // them step by step, each with what is left of its deadline.
    const boundedBy = (ms) => ({ groups: makeQuestionGroupStore({ redis, now, retentionDays, timeoutMs: ms }) });
    const release = () => {
      try { redis.disconnect(); } catch { /* already closed */ }
    };
    const drafts = makeFixDrafts({ redis });
    const work = Promise.resolve().then(() => fn({ redis, groups, fixes, touches, outbox, drafts, boundedBy }));
    if (timeoutMs === null) {
      try { return await work; }
      finally { release(); }
    }
    try {
      const got = await within(work, timeoutMs, () => READ_LATE);
      if (got === READ_LATE) throw Object.assign(new Error(`Valkey did not answer within ${timeoutMs / 1000} seconds`), reads ? { valkeyNotSent: true } : {});
      return got;
    } finally {
      release();
      work.catch(() => {});
    }
  };
  // The two store reads that throw when Valkey does not answer are asked through `valkeyRead` (issue #987): the store's
  // own timer ends each after 2 seconds, before the client's bound, with an error that names no Valkey, and the preview
  // then said it had failed. The confirm's re-plan catches whatever this throws as nothing sent, as before.
  /**
   * Take back the accounting of a change that was not made (issue #987): the staged row is refused and the touch
   * intent aborted. NEVER throws and never answers, so the change's own answer goes on as it is: a failure here is
   * logged with its cause, since the operator is told nothing of it and the row then stays pending. The fix store
   * throws what it could not do; the touch store ANSWERS an error and never throws, so its answer is read too. The
   * abort is reached whether or not the refusal could be written, and it comes last, since the intent's file is what
   * a later read of the page would begin again.
   *
   * `landed` is for a change whose answer says it may have been made (`partial`, or a throw marked
   * `valkeyMayStillRun`): its row is left pending, for a settle (`zero-touch-settle`) to commit by the file's digest,
   * never refused. NO action reaches that today: every action that can be made because of a refusal changes a file alone,
   * and none of them answers `partial` or throws the mark. It is for one that would write Valkey beside its file, and
   * the tests reach it through `trackConfiguration` itself.
   */
  async function untrack({ fixes, outbox }, fixId, intent, landed) {
    if (!landed) {
      try { await marked(fixId, "refused", () => fixes.reject(fixId)); }
      catch (err) { log("zero_touch_fix_reject_pending", { cause: causeOf(err) }); }
    }
    try {
      const aborted = await outbox.abort(intent);
      if (typeof aborted?.error === "string") log("zero_touch_touch_abort_pending", { cause: /^[a-z-]{1,60}$/.test(aborted.error) ? aborted.error : "error" });
    } catch (err) { log("zero_touch_touch_abort_pending", { cause: causeOf(err) }); }
  }
  async function plan(name, params, stores) {
    if (name === "zero-touch-group") return planZeroTouchGroup({ params, config: config(), meta: await valkeyRead(stores.groups.readMeta(params.runId)), surface: "console" });
    if (name === "zero-touch-name") {
      const snapshot = await stores.groups.publicSnapshot();
      if (!snapshot.groups.some((g) => g.id === params.groupId)) return { refusal: "This group is no longer retained. Reload the Zero touch page." };
      return planZeroTouchName({ params, paths, fs, surface: "console" });
    }
    if (name === "zero-touch-instruction") {
      const source = await readRunById(stores.redis, { logsDir: paths.logsDir, jobId: params.runId, fs });
      // A run record that could not be read is not one that names another trigger (issue #844): only `missing` says both
      // places were read. A mirror that did not answer may answer on a reload; a file here that is not a record will not.
      if (source.unreadable === RUN_MIRROR_UNREAD) return { refusal: TRIGGER_FIX_UNCHECKED };
      if (!source.record && !source.missing) return { refusal: "This host's record of the source run cannot be read as a record, so its trigger cannot be checked. Nothing was changed." };
      const snapshot = await stores.groups.publicSnapshot();
      // A draft (issue #1314) was bought only for a trigger proven to be the one its questions came from, and names it by its bytes: it
      // proves the same here for as long as it is kept, though the queue may have let the run go by then.
      const draft = params.draft === undefined ? null : await valkeyRead(stores.drafts.read(params.draft));
      const binding = draft === null ? await triggerBindingFn({ url: paths.valkeyUrl, jobId: params.runId, index: params.index, triggersPath: paths.triggersPath, fs, redisFn, queueFn }) : { ok: true, runId: params.runId, index: draft.index, triggerDigest: draft.triggerDigest };
      if (!binding.ok) return { refusal: binding.refusal };
      // Nor is a group the store could not list one that is gone.
      if (snapshot.state !== "ok" && typeof params.groupId === "string" && !snapshot.groups.some((g) => g.id === params.groupId)) return { refusal: TRIGGER_FIX_UNCHECKED };
      return planZeroTouchInstruction({ params, paths, sourceRecord: source.record, group: snapshot.groups.find((g) => g.id === params.groupId), binding, draft, fs, surface: "console" });
    }
    if (name === "zero-touch-undo") return planZeroTouchInstructionUndo({ params, paths, fix: await valkeyRead(stores.fixes.read(params.fixId, { includeUndo: true })), fs, surface: "console" });
    if (name === "zero-touch-settle") return planSettle(stores);
    if (name === "zero-touch-draft") return planDraft(params, stores);
    if (name === "zero-touch-settings") return planZeroTouchSettings({ params, paths, fs, surface: "console" });
    return { refusal: "This Zero touch action is not available." };
  }
  /**
   * A draft for a group (issue #1314), read only: what it would be asked with, and that it has none yet. `again` is the draft the person
   * saw end, the one thing that lets a second be bought for the same group on the same trigger.
   */
  async function planDraft({ groupId, again = null }, stores) {
    const snapshot = await stores.groups.publicSnapshot();
    if (snapshot.state !== "ok") return { refusal: "The question groups could not be read. Nothing was asked.", status: 503, state: "valkey" };
    const group = snapshot.groups.find((g) => g.id === groupId);
    if (!group) return { refusal: "This group is no longer retained. Reload the Zero touch page." };
    let doc;
    try { doc = document(); } catch { return { refusal: "The triggers file could not be read and validated. Nothing was asked." }; }
    const ask = fixDraftAsk({ group, config: doc.zeroTouch, entries: doc.entries, projects: projectsNow() });
    if (ask.not) return { refusal: `${FIX_DRAFT_NOT[ask.not]} Nothing was asked.` };
    const runs = await valkeyRead(stores.groups.keptRuns({ groupId, scopeId: group.scopeId, runIds: group.runIds, most: FIX_DRAFT_RUNS }));
    if (runs.length === 0) return { refusal: "None of this group's questions is kept any more, so there is nothing to draft from. Nothing was asked." };
    const same = await valkeyRead(stores.drafts.sameAs(ask.fields));
    if (same !== null && same !== again) return { refusal: "This group has a draft for its trigger as it stands. Reload the page to see it. Nothing was asked." };
    // Before anything is spent: the entry at that index is the one a question came from, by a run the queue still holds. A group names a
    // place in the file, and an entry moved into it would get a sentence made from another's questions.
    const unproven = await sourceOf(runs, group.triggerIndex);
    if (unproven !== null) return { refusal: unproven };
    return { plan: { fields: { ...ask.fields, runs }, again: same === null ? null : again, terms: ask.terms, modelRoles: doc.modelRoles ?? null, name: doc.zeroTouch.names?.[groupId] ?? null, entry: doc.entries[group.triggerIndex] } };
  }
  /** Null where one of a group's newest runs proves its trigger is still the entry at `index`, else what the newest said. */
  async function sourceOf(runs, index) {
    let first = null;
    for (const jobId of runs.slice(0, DRAFT_SOURCES_ASKED)) {
      const binding = await triggerBindingFn({ url: paths.valkeyUrl, jobId, index, triggersPath: paths.triggersPath, fs, redisFn, queueFn });
      if (binding.ok) return null;
      first ??= binding.refusal;
    }
    return first;
  }
  /** Keep the ask and queue its one job. Whatever is not confirmed is said: the page then shows the one draft there is. */
  async function askDraft({ fields, again }, by, stores) {
    let out;
    try { out = await stores.drafts.add({ ...fields, by }, { again }); }
    catch (error) {
      if (refusedByValkey(error) || error?.valkeyNotSent === true) return { unreachable: true };
      return { invalid: DRAFT_ASK_UNCONFIRMED, partial: true };
    }
    if (out.outcome === "same") return { ok: true, draftId: out.id };
    if (out.outcome !== "added") return { invalid: DRAFTS_FULL[out.outcome] ?? "The ask was not kept, so nothing was queued. Try again." };
    const { id } = out.draft;
    const queued = await enqueueFixDraft(id, { url: paths.valkeyUrl, queueFn, parseConnectionFn, connectTimeoutMs: stepTimeoutMs });
    if (!queued.unreachable) return { ok: true, draftId: id, jobId: fixDraftJobId(id) };
    try { await stores.drafts.end(id, { state: "failed", why: "stopped", costMicros: 0 }); }
    catch { return { invalid: `The queue did not take the draft's job, so nothing is spent. The ask stays shown as waiting for up to ${FIX_DRAFT_WAIT_MS / 3_600_000} hour, and then it can be asked again.`, partial: true }; }
    return { unreachable: true };
  }
  /**
   * What a settle would do (issue #1076), read only: the touch intents this host's outbox holds as applied (actions that
   * ran and whose accounting did not finish), the ones it holds as pending (interrupted before they said whether they
   * ran, which a settle only begins again), and the pending fixes whose file or trigger proves the change landed.
   * Nothing waiting is a refusal, so a confirm a settle elsewhere overtook says so rather than settling nothing.
   */
  async function planSettle(stores) {
    const touches = stores.outbox.inspect();
    const { ready, refused } = await valkeyRead(stores.fixes.settleable(proved()));
    if (touches.applied === 0 && ready.length === 0 && refused.length === 0) return { refusal: SETTLE_NOTHING };
    const lines = [
      ...(touches.applied > 0 ? [`${plural(touches.applied, "action")} that ran and whose touch was not recorded: each is recorded once, and none runs again.`] : []),
      ...(ready.length > 0 ? [`${plural(ready.length, "fix", "fixes")} whose change landed and whose accounting did not finish: each is listed under Fixes that worked.`] : []),
      // Issue #1072: a change this console knows was not made, whose refusal Valkey did not take. Closed, never a fix.
      ...(refused.length > 0 ? [`${plural(refused.length, "change")} that ${refused.length === 1 ? "was" : "were"} not made and whose accounting did not finish: each is closed, and none is listed as a fix.`] : []),
      ...(touches.pending > 0 ? [touches.pending === 1 ? "1 action interrupted before it said whether it ran stays unknown: a settle begins it again and cannot prove it." : `${touches.pending} actions interrupted before they said whether they ran stay unknown: a settle begins them again and cannot prove them.`] : []),
    ];
    return { plan: { title: "Settle pending Zero touch accounting", summary: lines, target: "Zero touch accounting", settle: { touches: touches.applied, fixes: ready.length, refused: refused.length } } };
  }
  /**
   * The settle itself: the outbox's repair, then the fix store's. Each is idempotent (an intent is published once by
   * its id, a committed fix is no longer pending), so a settle repeated, or one the worker's daily sweep overtook,
   * changes nothing twice. The fix store ends each command by a timer of its own: a throw after the outbox's repair is
   * a settle that may have landed in part, said as one.
   */
  async function settle(stores) {
    const touches = await stores.outbox.repair();
    let fixes;
    try { fixes = await stores.fixes.repair({ ...proved(), forget }); }
    catch (err) { log("zero_touch_fix_settle_pending", { cause: causeOf(err) }); return { invalid: SETTLE_IN_PART, partial: true }; }
    const left = stores.outbox.inspect().applied;
    return { ok: true, settled: { touches: touches.repaired, fixes: fixes.settled, refused: fixes.refused }, ...(left > 0 ? { note: `${plural(left, "touch")} could not be recorded: Valkey did not take ${left === 1 ? "it" : "them"}. Settle again once Valkey answers` } : {}) };
  }
  return {
    // `within` (issue #988) is a page's deadline: a read's own bound, or what the deadline has left when that is
    // sooner. The report's steps follow one another (the fix proof, the two snapshots, the fold of the window), each with
    // a bound of two seconds, so on a Valkey that stopped answering they end together with a six second deadline, and
    // a page that cut the read there drew "could not be read" where this read was about to say what it could not
    // read: a window that is partial, this host's runs, the mirror not reached. With `within` each step that takes a
    // bound is made with what is left, so the report ends by the deadline in its own words whatever came before it.
    async read({ days = 30, windowDays = days, project = null, scope = null, scopeId = scope, role = null, includeRecords = false, within: deadline = null } = {}) {
      return using(async ({ redis, groups: ownGroups, fixes, outbox: ownOutbox, drafts, boundedBy }) => {
        const left = typeof deadline === "function" ? () => deadline(ZERO_TOUCH_STORE_MS) : null;
        const step = () => (left ? boundedBy(left()) : { groups: ownGroups });
        // What a settle would do, and nothing done (issue #1076): a page view is a read. The outbox is counted from this
        // host's files; the fixes are proved against their files and triggers. A proof the store did not answer leaves
        // `fixesOpen` unsaid, since a row that still reads pending may then be one a settle commits.
        const touches = ownOutbox.inspect();
        let inspected = true;
        let settleable = 0;
        let refusedWaiting = 0;
        try { const found = await fixes.settleable(proved()); settleable = found.ready.length; refusedWaiting = found.refused.length; }
        catch (err) { inspected = false; log("zero_touch_fix_inspect_failed", { cause: causeOf(err) }); }
        // One word per case (issue #988): a triggers file that does not exist configures no grouping, which is an
        // answer; one nobody could read is unread; one that was read and is refused does not load.
        let cfg; let entries = null; let configUnavailable = false; let configuration = null;
        try { const doc = document(); cfg = doc.zeroTouch; entries = doc.entries; } catch (error) {
          const fileCase = fileCaseOfError(error);
          if (fileCase !== "absent") { configUnavailable = true; configuration = fileCase === "unreadable" ? "unreadable" : "invalid"; }
        }
        const { groups } = step();
        // The drafts are an operator's alone (issue #1314), and one read of them: a page that has none to show says so of them only.
        const draftsRead = role === "operator" ? within(drafts.all(), left ? left() : ZERO_TOUCH_STORE_MS, () => null).catch(() => null) : null;
        const [questions, changes, drafted] = await Promise.all([groups.publicSnapshot({ names: cfg?.names ?? {} }), fixes.publicSnapshot(), draftsRead]);
        const selectedGroups = questions.groups.filter((g) => zeroTouchProjectMatches(g.project, project) && (!scopeId || g.scopeId === scopeId));
        const selectedSources = questions.rows.filter((r) => zeroTouchProjectMatches(r.project, project) && (!scopeId || r.scopeId === scopeId));
        const report = await readZeroTouch({ redis, logsDir: paths.logsDir, retentionDays, indexMax, localHost: env.PI_WORKER_NAME ?? null, now, windowDays, project, scopeId, groups: selectedGroups, fixes: changes.fixes, fs, includeRecords: true, ...(left ? { timeoutMs: left() } : {}) });
        const knownSources = new Set(questions.rows.map((r) => r.runId));
        const missingSources = cfg?.capture && questions.state === "ok" ? report.records.filter((r) => r.reason === "awaiting-input" && zeroTouchProjectMatches(r.project, project) && (!scopeId || r.touchScopeId === scopeId) && !knownSources.has(r.jobId)).map((r) => ({ runId: r.jobId, status: "source-unavailable" })) : [];
        report.grouping = { enabled: cfg?.capture === true, state: configUnavailable ? "configuration-unavailable" : questions.state, ...(configuration === null ? {} : { configuration }), partial: questions.partial, pending: selectedSources.filter((r) => r.status === "pending").length, unassigned: selectedSources.filter((r) => !r.groupId).length };
        report.ungroupedRunIds = selectedSources.filter((r) => !r.groupId).map((r) => r.runId);
        report.groupingStatuses = [...selectedSources.filter((r) => !r.groupId).map((r) => ({ runId: r.runId, status: r.status })), ...missingSources];
        report.grouping.partial = questions.partial || missingSources.length > 0;
        report.fixes = fixesInPart(report.fixes, report.grouping.partial);
        report.fixesPartial = changes.partial;
        // What waits for a settle (issue #1076): touches this host's outbox holds as applied, ones it holds as pending
        // (unknown, which a settle cannot prove), and fixes whose change is proved landed.
        // Issue #1072: and the changes this host knows were not made, whose refusal a settle records.
        report.waiting = { touches: touches.applied, unknown: touches.pending, fixes: settleable, refused: refusedWaiting };
        // The changes whose accounting is open and that no settle can commit, since their file does not show them, and for
        // how many days such a row lives at most: its record's retention, by the fix store's own rule.
        report.fixesOpen = inspected && changes.state === "ok" && Number.isSafeInteger(changes.pendingCount) ? Math.max(0, changes.pendingCount - settleable - refusedWaiting) : 0;
        report.fixesOpenDays = Math.min(retentionDays > 0 ? retentionDays : 365, 365);
        // Issue #1360: how often each group's question was asked in this window, by the records the report read: the runs, and the
        // questions they asked, each of a set's by itself (a run's record holds how many it asked together, issue #1566). The
        // group's own `count` is every run it still holds, whatever the window.
        const windowFrom = report.nowMs - windowDays * 86_400_000;
        const inWindow = new Map(report.records.filter((r) => Date.parse(r.endedAt) >= windowFrom).map((r) => [r.jobId, r]));
        report.groups = report.groups.map((group) => ({ ...group, asked: askedIn(group, inWindow) })).map((group) => {
          const fix = report.fixes.filter((f) => f.groupId === group.id && !f.undoneAt).sort((a, b) => b.at - a.at)[0];
          return fix ? { ...group, status: "fixed", fixedAt: fix.at } : group;
        });
        if (role === "operator") {
          const projects = projectsNow();
          const trial = ({ draft, id }) => (draft?.state !== "drafted" || draft.unusable !== null ? {} : trialFor(report.records, { entry: entries?.[draft.index] ?? null, index: draft.index, groupId: id, sentence: draft.sentence, config: cfg, env: trialEnv() }));
          report.groups = report.groups.map((group) => (group.id && group.status !== "fixed" ? { ...group, ...groupDraft({ group, drafts: drafted, config: cfg, entries, projects }) } : group)).map((group) => ({ ...group, ...trial(group) }));
          report.grouping.draftsUnread = drafted === null;
          report.grouping.settings = zeroTouchSettings(cfg);
        }
        return report;
      }, { timeoutMs: readTimeoutMs, reads: true });
    },
    async runs({ before = null, limit = 50, filter = {}, windowDays = 30, scopeId = null, within: deadline = null } = {}) {
      const report = await this.read({ windowDays, project: filter.project ?? null, scopeId, includeRecords: true, within: deadline });
      const touched = new Set(report.touchedRunIds);
      const runFilter = filter.project === ZERO_TOUCH_NO_PROJECT ? { ...filter, project: undefined } : filter;
      const records = report.records.filter((r) => touched.has(r.jobId) && runMatches(r, runFilter) && (before === null || Date.parse(r.endedAt) < before)).sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt) || a.jobId.localeCompare(b.jobId));
      let take = Math.min(limit, records.length);
      while (take < records.length && records[take].endedAt === records[take - 1].endedAt) take++;
      return { runs: records.slice(0, take), next: take < records.length ? Date.parse(records[take - 1].endedAt) : null, mirror: report.recordMirror ?? "off", truncated: report.coverage.partial, examined: report.records.length, touchCoverage: report.coverage, touchTotal: report.state !== "ready" ? null : report.totals.touched };
    },
    async preview(name, params) {
      const got = await using((stores) => plan(name, params, stores), { timeoutMs: stepTimeoutMs, reads: true });
      if (name === "zero-touch-instruction" && got.plan) {
        // How the sentence would do, beside what it changes (issue #1314): the command that tries it, and what its trials said.
        const report = await this.read({ role: "viewer" }).catch(() => null);
        let entry = null, cfg = null;
        try { const doc = document(); entry = doc.entries[got.plan.index]; cfg = doc.zeroTouch; } catch { /* the confirm reads the file again and says so */ }
        return { plan: { ...got.plan, ...trialFor(report?.records ?? [], { entry, index: got.plan.index, groupId: got.plan.groupId, sentence: got.plan.sentence, config: cfg, env: trialEnv() }), trialsUnread: report === null || report.state === "unavailable" } };
      }
      if (name !== "zero-touch-undo" || !got.plan) return got;
      // What the fix did, beside what taking it out does (issue #1314): said again here, or that it could not be read. Never a refusal.
      const report = await this.read({ windowDays: params.days ?? 30 }).catch(() => null);
      return { plan: { ...got.plan, summary: [...got.plan.summary, undoRates(report?.fixes?.find((f) => f.id === params.fixId))] } };
    },
    /** One draft as it stands, or null: for a stop. Its answer is `{ unreadable }` where Valkey gave none. */
    async readDraft(id) {
      if (!isFixDraftId(id)) return { draft: null };
      try { return await using(async ({ drafts }) => ({ draft: await drafts.read(id) }), { timeoutMs: stepTimeoutMs, reads: true }); } catch { return { unreadable: true }; }
    },
    /** A person's stop: "stopped", "running" (its run has to be stopped), or null; `{ unsure }` where it may have been written. */
    async stopDraft(id) {
      try { return await using(async ({ drafts }) => ({ stopped: await drafts.stop(id) })); }
      catch (error) { return refusedByValkey(error) || error?.valkeyNotSent === true ? { unreadable: true } : { unsure: true }; }
    },
    async withWriters(fn) { return using(({ touches, outbox }) => fn({ touchStore: touches, touchOutbox: outbox, now })); },
    async configurationContext(runId) {
      return using(async ({ redis }) => {
        const { record } = await readRunById(redis, { logsDir: paths.logsDir, jobId: runId, fs });
        if (record?.outcome !== "policy" || !/^[a-f0-9]{64}$/.test(record.touchScopeId ?? "") || typeof record.reason !== "string") return null;
        return { runId, scopeId: record.touchScopeId, project: record.project ?? null, reason: record.reason, groupId: null, triggerIndex: record.triggerIndex ?? null };
      }, { timeoutMs: stepTimeoutMs, reads: true });
    },
    async trackConfiguration(entry, apply) {
      return using(async ({ fixes, outbox }) => {
        const cause = entry.payload.touchContext;
        const intent = await outbox.begin({ ...cause, cause: "config-fix", at: now(), nonce: entry.ticketDigest ?? entry.afterDigest });
        let staged;
        const value = { ...cause, kind: "config" };
        const identity = entry.ticketDigest ?? entry.afterDigest;
        try { staged = await fixes.stage(value, { identity, privateUndo: entry.target && entry.afterDigest ? { file: entry.target, afterDigest: entry.afterDigest } : null }); }
        catch (err) { if (stageMayLand(err)) outcomes.record(fixIdOf(value, identity), "refused"); await outbox.abort(intent).catch(() => {}); return stageRefusal(err); }
        if (!staged.ok) { await outbox.abort(intent); return { invalid: staged.invalid ?? "The source refusal is not available; nothing was changed." }; }
        // The change itself. Its own answer is the answer, whatever the tracking does after it (issue #987): the
        // staged row's refusal went through the fix store, whose timer threw in place of an answer that said what had
        // happened, and the intent's abort behind it was then never reached.
        let result;
        try { result = await apply(); }
        catch (error) { await untrack({ fixes, outbox }, staged.fix.id, intent, error?.valkeyMayStillRun === true); throw error; }
        if (!result?.ok) { await untrack({ fixes, outbox }, staged.fix.id, intent, result?.partial === true); return result; }
        let pending = false;
        try { pending = !await marked(staged.fix.id, "applied", () => fixes.commit(staged.fix.id)); } catch (err) { pending = true; log("zero_touch_fix_pending", { cause: causeOf(err) }); }
        const tracked = await outbox.applied(intent);
        return { ...result, ...(pending || !tracked.ok ? { warning: "The configuration was changed; its accounting is waiting to be settled on the Zero touch page. Do not repeat the change." } : {}) };
      });
    },
    async apply(name, entry, { by = "console" } = {}) {
      return using(async (stores) => {
        const params = entry.payload.params;
        // A re-plan whose read was not answered sent nothing (issue #961): Valkey is why, not a change, and its error
        // carries a read's mark, which the confirm would word as a change that may have been made.
        let planned;
        try { planned = await plan(name, params, stores); }
        catch { return { unreachable: true }; }
        if (!planned.plan) return { invalid: planned.refusal ?? "The change no longer applies; preview it again." };
        const p = planned.plan;
        if (p.afterText && hash(p.afterText) !== entry.afterDigest) return { invalid: "The file changed since the preview. Reload and preview it again." };
        if (name === "zero-touch-settle") return settle(stores);
        if (name === "zero-touch-draft") {
          if (JSON.stringify(p.fields) !== JSON.stringify(entry.payload.fields)) return { invalid: "The group, its trigger or the draft's settings changed since the preview. Preview it again." };
          return askDraft(p, by, stores);
        }
        if (name === "zero-touch-group") {
          if (p.configDigest !== entry.payload.configDigest || p.digest !== entry.payload.digest) return { invalid: "The question or grouping configuration changed since the preview." };
          // A paid enqueue in two phases (issue #961, `connectedQueue`): a connected queue under a bound, past which
          // nothing was sent; then the add under its client's bound alone. The job's id comes from the confirm's
          // ticket, so one confirm is one job however often its add is sent, where a random id made each send a paid
          // job of its own. An entry without a ticket (a caller that is not the console) keeps a random id.
          const connected = await connectedQueue({ url: paths.valkeyUrl, queueFn, parseConnectionFn, connectTimeoutMs: stepTimeoutMs });
          if (!connected.queue) return { unreachable: connected.unreachable };
          const { queue } = connected;
          // The status is written `pending` BEFORE the add, and put back only where the add provably queued nothing:
          // an add whose answer was lost leaves it, so the next preview says a grouping is marked pending and that
          // confirming can pay for another (`GROUP_PENDING_LINE`). A pending that never resolves (the job did not
          // land, or the worker refused it before it started, which writes no status) stays until a grouping records
          // a result or the question's record expires; it refuses nothing, and a later confirm writes it again.
          let prior;
          let marked;
          let writing = false;
          try {
            prior = (await stores.groups.readMeta(p.runId))?.status ?? null;
            writing = true;
            marked = await stores.groups.setStatus(p.runId, "pending");
          } catch {
            void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
            // Nothing was queued. A status write that was not answered may still land (the store's own timer ends it
            // before the client's bound does, with an error that cannot say whether it was sent), and then the
            // question reads as pending with no job: said, never "nothing was changed".
            return writing ? { invalid: GROUP_STATUS_UNANSWERED, partial: true } : { unreachable: true };
          }
          const putBack = async () => {
            if (marked !== true || typeof prior !== "string" || prior === "pending") return;
            try { await stores.groups.setStatus(p.runId, prior); } catch { /* it reads as pending, which the preview says */ }
          };
          let jobId;
          try {
            jobId = await enqueueQuestionGroupJob(queue, p, /^[a-f0-9]{64}$/.test(entry.ticketDigest ?? "") ? { nonce: () => entry.ticketDigest } : {});
          } catch (err) {
            // Issue #1072: an add its client refused before it left (a connection that died after the connect) queued
            // nothing, as one Valkey refused did not.
            if (refusedByValkey(err) || err?.message === "invalid question grouping reference" || addNeverLeft(err)) {
              if (addNeverLeft(err)) dropDeadQueue(queue);
              await putBack();
              return { unreachable: true };
            }
            return { invalid: GROUP_UNCONFIRMED, partial: true };
          } finally { void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS); }
          return marked === true ? { ok: true, jobId } : { ok: true, jobId, warning: "The grouping job was queued; its status could not be updated. Do not queue it again." };
        }
        const intent = name === "zero-touch-instruction" ? await stores.outbox.begin({ runId: p.runId, cause: "config-fix", at: now(), nonce: entry.ticketDigest ?? entry.afterDigest, scopeId: p.scopeId, project: p.project ?? null }) : null;
        let staged;
        if (intent) {
          try { staged = await stores.fixes.stage(p, { privateUndo: p.privateUndo, identity: entry.ticketDigest ?? entry.afterDigest }); }
          catch (err) { if (stageMayLand(err)) outcomes.record(fixIdOf(p, entry.ticketDigest ?? entry.afterDigest), "refused"); await stores.outbox.abort(intent).catch(() => {}); return stageRefusal(err); }
          if (!staged.ok) { await stores.outbox.abort(intent); return { invalid: staged.invalid ?? "The fix could not be recorded; nothing was changed." }; }
        }
        // The file's write. Refused or thrown, the accounting staged for it is taken back (issue #987): a write that
        // THREW (a trigger edited between this confirm's look at it and its write) left the row pending and the
        // intent's file for every later read of the page to begin again, where one that answered a refusal took both back.
        let result;
        try { result = applyZeroTouchFilePlan({ plan: { ...p, expect: entry.expect }, paths, fs }); }
        catch (error) { if (intent) await untrack(stores, staged.fix.id, intent, false); throw error; }
        if (result.invalid || result.ok === false) { if (intent) await untrack(stores, staged.fix.id, intent, false); return result; }
        if (name === "zero-touch-instruction") {
          let fixPending = false;
          try { fixPending = !await marked(staged.fix.id, "applied", () => stores.fixes.commit(staged.fix.id)); }
          catch (err) { fixPending = true; log("zero_touch_fix_pending", { cause: causeOf(err) }); }
          const tracked = await stores.outbox.applied(intent);
          return { ok: true, fixId: staged.fix.id, ...(p.draftRun === undefined ? {} : { auditNote: `the sentence was drafted by run ${p.draftRun}` }), ...(tracked.ok && !fixPending ? {} : { warning: "The instruction was saved; its accounting is waiting to be settled on the Zero touch page. Do not repeat the edit." }) };
        }
        // The Undo's file is written by now. Its mark goes through the fix store, whose read and write each end by the
        // store's own timer: whatever it throws, the instruction is put back in the file, so the answer is a change
        // that landed in part, with what did and what did not, never a throw (issue #987).
        if (name === "zero-touch-undo") {
          try { await stores.fixes.markUndone(params.fixId); }
          catch { return { invalid: UNDO_UNMARKED, partial: true }; }
        }
        return { ok: true };
      });
    },
  };
}
